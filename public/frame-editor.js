"use strict";

const frameEditor = (() => {
  const dialog = document.querySelector("#frame-editor");
  const video = dialog.querySelector("video");
  const canvas = dialog.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const ui = Object.fromEntries([...dialog.querySelectorAll("[data-edit]")].map(node => [node.dataset.edit, node]));
  let session;
  let drawing;

  const frameKey = () => session.anchored && session.frame === session.count - 1 ? 0 : session.frame;

  function message(text) {
    ui.error.textContent = text;
    ui.error.hidden = !text;
  }

  function sync() {
    const ready = session.count > 0;
    ui.counter.textContent = ready ? `第 ${session.frame + 1} / ${session.count} 帧` : "正在读取视频…";
    ui.timeline.disabled = !ready || session.saving;
    ui.previous.disabled = !ready || session.frame === 0 || session.saving;
    ui.next.disabled = !ready || session.frame === session.count - 1 || session.saving;
    ui.undo.disabled = !ready || !session.edits.has(frameKey()) || session.saving || session.loading;
    ui.save.disabled = !session.edits.size || session.saving || session.loading;
    ui.close.disabled = session.saving;
  }

  function paint([radius, ...points]) {
    ctx.fillStyle = "#00ff00";
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = radius * 2;
    ctx.beginPath();
    ctx.arc(points[0], points[1], radius, 0, Math.PI * 2);
    ctx.fill();
    if (points.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.stroke();
  }

  function renderFrame() {
    if (!session?.image || session.loading) return;
    ctx.drawImage(session.image, 0, 0, canvas.width, canvas.height);
    for (const stroke of session.edits.get(frameKey()) || []) paint(stroke);
    canvas.hidden = false;
    sync();
  }

  async function seek(frame) {
    if (!session?.count || session.saving) return;
    const current = session;
    drawing = null;
    current.frame = Math.min(current.count - 1, Math.max(0, frame));
    ui.timeline.value = String(current.frame + 1);
    const image = new Image();
    current.image = image;
    current.loading = true;
    canvas.setAttribute("aria-busy", "true");
    message("");
    sync();
    image.src = current.frameUrl(current.frame);
    try { await image.decode(); }
    catch {
      if (session === current && current.image === image) message("当前帧读取失败，请重选该帧或重新打开编辑器。");
      return;
    }
    if (session !== current || current.image !== image) return;
    current.loading = false;
    canvas.removeAttribute("aria-busy");
    renderFrame();
  }

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return [Math.min(canvas.width - 1, Math.max(0, Math.round((event.clientX - rect.left) * canvas.width / rect.width))),
      Math.min(canvas.height - 1, Math.max(0, Math.round((event.clientY - rect.top) * canvas.height / rect.height)))];
  }

  function confirmClose() {
    return !session?.saving && (!session?.edits.size || window.confirm("放弃这次未保存的擦除吗？"));
  }

  video.addEventListener("loadedmetadata", () => {
    if (!session) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    session.count = Math.round(video.duration * session.fps);
    ui.timeline.max = String(session.count);
    seek(0);
  });
  video.addEventListener("error", () => { if (session) message("视频读取失败，请关闭后重试。"); });
  canvas.addEventListener("pointerdown", event => {
    if (!session?.count || session.saving || session.loading || drawing || event.button !== 0) return;
    const key = frameKey();
    const stroke = [Number(ui.size.value), ...point(event)];
    if (!session.edits.has(key)) session.edits.set(key, []);
    session.edits.get(key).push(stroke);
    drawing = { stroke, pointer: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
    paint(stroke);
    sync();
  });
  canvas.addEventListener("pointermove", event => {
    if (!drawing || drawing.pointer !== event.pointerId) return;
    const { stroke } = drawing;
    const [x, y] = point(event);
    const [previousX, previousY] = stroke.slice(-2);
    if (stroke.length >= 1201 || Math.hypot(x - previousX, y - previousY) < 1.5) return;
    stroke.push(x, y);
    paint([stroke[0], previousX, previousY, x, y]);
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(event, () => { drawing = null; });
  }
  ui.previous.addEventListener("click", () => seek(session.frame - 1));
  ui.next.addEventListener("click", () => seek(session.frame + 1));
  ui.timeline.addEventListener("change", () => seek(ui.timeline.valueAsNumber - 1));
  ui.undo.addEventListener("click", () => {
    const key = frameKey();
    const strokes = session.edits.get(key);
    strokes.pop();
    if (!strokes.length) session.edits.delete(key);
    renderFrame();
  });
  ui.close.addEventListener("click", () => { if (confirmClose()) dialog.close(); });
  dialog.addEventListener("cancel", event => { if (!confirmClose()) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    session = null;
    drawing = null;
    video.removeAttribute("src");
    video.load();
  });
  ui.save.addEventListener("click", async () => {
    const edits = [...session.edits].map(([frame, strokes]) => ({ frame, strokes }));
    message("");
    session.saving = true;
    sync();
    try {
      await session.save(edits);
      dialog.close();
    } catch (error) {
      message(error.message);
    } finally {
      if (session) {
        session.saving = false;
        sync();
      }
    }
  });

  return {
    open({ title, url, fps, anchored, save, frameUrl }) {
      session = { fps, anchored, save, frameUrl, frame: 0, count: 0, saving: false, edits: new Map() };
      dialog.querySelector("h2").textContent = title;
      canvas.hidden = true;
      message("");
      ui.help.textContent = anchored ? "拖动擦除像素。循环首尾帧会同步修改，保存后需确认新视频。"
        : "拖动擦除像素。保存会生成一版待确认的视频。";
      ui.timeline.value = "1";
      sync();
      dialog.showModal();
      video.src = url;
    },
  };
})();
