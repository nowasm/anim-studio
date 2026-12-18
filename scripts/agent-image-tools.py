"""Inspect PNG geometry, crop transparent parts, and create render packages."""
import json
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED


def image_info(source, output):
    from PIL import Image

    with Image.open(source) as image:
        if image.format != "PNG":
            raise ValueError(f"{source.name} 必须是 PNG")
        rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A")
    bbox = alpha.point(lambda value: 255 if value >= 16 else 0).getbbox()
    min_alpha, _ = alpha.getextrema()
    if output:
        if not bbox or min_alpha >= 16:
            raise ValueError(f"{source.name} 需要非空且包含透明像素的部件")
        rgba.crop(bbox).save(output)
    return {"width": rgba.width, "height": rgba.height, "bounds": bbox, "transparent": min_alpha < 16}


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command == "image":
        print(json.dumps(image_info(Path(args[0]), Path(args[1]) if len(args) > 1 else None)))
    elif command == "clean-alpha":
        from PIL import Image

        with Image.open(args[0]) as image:
            rgba = image.convert("RGBA")
        visible = rgba.getchannel("A").point(lambda alpha: 255 if alpha else 0)
        clean = Image.new("RGBA", rgba.size)
        clean.paste(rgba, (0, 0), visible)
        clean.save(args[1], optimize=True)
    else:
        destination, source = map(Path, args)
        with ZipFile(destination, "w", ZIP_DEFLATED) as archive:
            for artifact in sorted(source.iterdir()):
                if artifact.is_file():
                    archive.write(artifact, artifact.name)
