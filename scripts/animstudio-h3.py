import argparse
import json
import os
from pathlib import Path, PurePosixPath
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


COMFY_ROOT = Path(os.environ.get("ANIMSTUDIO_COMFY_ROOT", str(Path.home() / "ComfyUI")))
WORKFLOW = Path(os.environ.get(
    "ANIMSTUDIO_COMFY_WORKFLOW",
    str(COMFY_ROOT / "user/default/workflows/monster_h3_api_template.json"),
))
BASE_URL = os.environ.get("ANIMSTUDIO_COMFY_URL", "http://127.0.0.1:6006").rstrip("/")
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))
MAX_VIDEO_BYTES = 256 * 1024 * 1024
ACTION_LENGTHS = {"idle": 56, "move": 56, "attack": 56, "hit": 39}


def request(endpoint, data=None, content_type="application/json"):
    req = urllib.request.Request(
        BASE_URL + endpoint, data=data,
        headers={"Content-Type": content_type} if data is not None else {},
    )
    try:
        return HTTP.open(req, timeout=30)
    except urllib.error.HTTPError as error:
        detail = error.read(1600).decode("utf-8", errors="replace")
        raise RuntimeError(f"ComfyUI {endpoint.split('?')[0]} returned HTTP {error.code}: {detail}") from error


def json_request(endpoint, data=None):
    payload = json.dumps(data, ensure_ascii=False).encode("utf-8") if data is not None else None
    with request(endpoint, payload) as response:
        return json.load(response)


def load_workflow():
    graph = json.loads(WORKFLOW.read_text(encoding="utf-8"))
    expected = {
        "9": "LoadImage", "10": "MiniMaxH3ReferenceToVideo",
        "14": "SamplerCustom", "16": "VHS_VideoCombine",
    }
    for node, node_type in expected.items():
        if graph.get(node, {}).get("class_type") != node_type or not isinstance(graph[node].get("inputs"), dict):
            raise ValueError(f"Unsupported H3 workflow node {node}; expected {node_type}.")
    return graph


def check_workflow(graph):
    stats = json_request("/system_stats")
    info = json_request("/object_info")
    missing_nodes = sorted({node["class_type"] for node in graph.values()} - info.keys())
    if missing_nodes:
        raise RuntimeError("Missing ComfyUI nodes: " + ", ".join(missing_nodes))
    for node in graph.values():
        available = info[node["class_type"]]["input"]
        fields = {**available.get("required", {}), **available.get("optional", {})}
        for name, value in node["inputs"].items():
            if not isinstance(value, str) or not value.endswith(".safetensors"):
                continue
            options = fields.get(name, [])
            if options and isinstance(options[0], list) and value not in options[0]:
                raise RuntimeError(f"ComfyUI model is unavailable: {value}")
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg is required on the remote host to prepare the H3 input.")
    version = stats.get("system", {}).get("comfyui_version", "unknown")
    print(f"ComfyUI {version}: H3 workflow, model options and FFmpeg are ready.", flush=True)


def prepare_matte(source, target):
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-filter_complex_threads", "1",
        "-f", "lavfi", "-i", "color=c=0x00FF00:s=640x640,format=rgb24", "-i", str(source),
        "-filter_complex",
        "[1:v]format=rgba,scale=576:576:force_original_aspect_ratio=decrease[art];"
        "[0:v][art]overlay=(W-w)/2:(H-h)/2:format=rgb[v]",
        "-map", "[v]", "-frames:v", "1", "-update", "1", "-threads:v", "1", "-pix_fmt", "rgb24", str(target),
    ], check=True, timeout=60)


def upload_image(matte, name):
    boundary = uuid.uuid4().hex
    payload = bytearray()
    for key, value in (("subfolder", "animstudio"), ("type", "input"), ("overwrite", "false")):
        payload.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    payload.extend(
        f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\n'
        'Content-Type: image/png\r\n\r\n'.encode()
    )
    payload.extend(matte.read_bytes())
    payload.extend(f"\r\n--{boundary}--\r\n".encode())
    with request("/upload/image", bytes(payload), f"multipart/form-data; boundary={boundary}") as response:
        uploaded = json.load(response)
    if uploaded.get("name") != name or uploaded.get("subfolder") != "animstudio":
        raise RuntimeError("ComfyUI returned an unexpected upload path.")
    return f"animstudio/{name}"


def wait_for_video(prompt_id, prefix):
    deadline = time.monotonic() + 25 * 60
    while time.monotonic() < deadline:
        history = json_request("/history/" + urllib.parse.quote(prompt_id, safe="")).get(prompt_id)
        if history:
            status = history.get("status", {})
            if status.get("status_str") != "success":
                details = []
                for event, info in status.get("messages", []):
                    if event == "execution_error":
                        details.append(f'{info.get("node_type", "node")}: {info.get("exception_message", "")}')
                raise RuntimeError("H3 inference failed. " + " ".join(details)[:1500])
            for item in history.get("outputs", {}).get("16", {}).get("gifs", []):
                name = item.get("filename", "")
                if name == PurePosixPath(name).name and name.startswith(prefix) and name.lower().endswith(".mp4"):
                    return item
            raise RuntimeError("The H3 workflow did not return an MP4.")
        time.sleep(2)
    raise TimeoutError("Timed out waiting for this ComfyUI prompt (25 minutes).")


def download_video(descriptor, output):
    query = urllib.parse.urlencode({
        key: descriptor.get(key, default)
        for key, default in (("filename", ""), ("subfolder", ""), ("type", "temp"))
    })
    staging = output.with_suffix(".downloading")
    try:
        with request("/view?" + query) as response, staging.open("xb") as target:
            total = 0
            while chunk := response.read(256 * 1024):
                total += len(chunk)
                if total > MAX_VIDEO_BYTES:
                    raise RuntimeError("ComfyUI video exceeds 256 MB.")
                target.write(chunk)
        if total == 0:
            raise RuntimeError("ComfyUI returned an empty MP4.")
        staging.replace(output)
    finally:
        staging.unlink(missing_ok=True)


def generate(graph, input_image, request_file, output):
    spec = json.loads(request_file.read_text(encoding="utf-8"))
    action = spec.get("action", {}).get("id")
    prompt = spec.get("prompt")
    if action not in ACTION_LENGTHS or not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("Expected a known action and a nonempty H3 prompt.")
    if output.suffix.lower() != ".mp4":
        raise ValueError("H3 output must use an .mp4 extension.")
    prefix = "animstudio_" + uuid.uuid4().hex
    name = prefix + ".png"
    local_input = COMFY_ROOT / "input" / "animstudio" / name
    descriptor = None
    with tempfile.TemporaryDirectory(prefix="matte-", dir=output.parent) as directory:
        matte = Path(directory) / "input.png"
        prepare_matte(input_image, matte)
        graph["9"]["inputs"]["image"] = upload_image(matte, name)
    try:
        graph["10"]["inputs"].update(prompt=prompt, width=640, height=640, length=ACTION_LENGTHS[action])
        graph["14"]["inputs"]["noise_seed"] = secrets.randbits(63)
        graph["16"]["inputs"].update(frame_rate=24, filename_prefix=prefix, save_output=False, save_metadata=False)
        queued = json_request("/prompt", {"prompt": graph, "client_id": uuid.uuid4().hex})
        prompt_id = queued.get("prompt_id")
        if not prompt_id:
            raise RuntimeError("ComfyUI did not queue the H3 workflow.")
        descriptor = wait_for_video(prompt_id, prefix)
        download_video(descriptor, output)
        print(f"H3 MP4 ready: {output.stat().st_size} bytes.", flush=True)
    finally:
        local_input.unlink(missing_ok=True)
        if descriptor and descriptor.get("type") == "temp" and not descriptor.get("subfolder"):
            (COMFY_ROOT / "temp" / descriptor["filename"]).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Run AnimStudio's MiniMax H3 workflow.")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--input", type=Path)
    parser.add_argument("--request", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    target = urllib.parse.urlsplit(BASE_URL)
    if target.scheme != "http" or target.hostname not in {"127.0.0.1", "::1", "localhost"}:
        raise ValueError("The ComfyUI URL must point to the remote host's own loopback service.")
    graph = load_workflow()
    if args.check:
        check_workflow(graph)
    else:
        if not (args.input and args.request and args.output):
            parser.error("--input, --request and --output are required")
        generate(graph, args.input, args.request, args.output)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(f"H3: {error}")
