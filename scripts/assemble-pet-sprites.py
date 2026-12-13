"""Pack generated RGBA pet frames into native mini-program animation strips."""
import argparse
import json
import os
import subprocess
from functools import lru_cache
from pathlib import Path
from statistics import median
from collections import deque
from PIL import Image, ImageChops

ACTIONS = ("idle", "happy", "eat", "sleep", "walk")


@lru_cache(maxsize=None)
def playback_durations(species: str) -> dict[str, int]:
    """Read playback from the actual component, including catalog overrides."""
    root = Path(__file__).resolve().parents[1]
    script = """
const fs = require('node:fs'), vm = require('node:vm');
let component;
vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), { Component: value => component = value });
const catalog = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const sprite = (catalog.species.find(item => item.id === process.argv[3]) || {}).sprite || { basePath: '/images/pets', frames: 8 };
const durations = {};
for (const action of JSON.parse(process.argv[4])) {
  let data;
  component.observers['pet, action, size'].call({ setData: value => data = value }, { sprite }, action, 64);
  durations[action] = data.duration;
}
process.stdout.write(JSON.stringify(durations));
"""
    result = subprocess.run(["node", "-e", script,
                             str(root / "miniprogram/components/pet-sprite/index.js"),
                             str(root / "cloudfunctions/labApi/pets-catalog.json"), species, json.dumps(ACTIONS)],
                            check=True, capture_output=True, text=True, encoding="utf-8")
    durations = json.loads(result.stdout)
    if set(durations) != set(ACTIONS) or any(not isinstance(value, int) or value < 80 for value in durations.values()):
        raise ValueError("Component durations must allow eight GIF frames of at least 10ms each")
    return durations


def character_boxes(image: Image.Image) -> list[list[tuple[int, int, int, int]]]:
    """Locate whole characters before splitting the generated 8 x 5 layout."""
    width, height = image.size
    mask = bytearray(value >= 128 for value in image.getchannel("A").tobytes())
    components = []
    for start in range(width * height):
        if not mask[start]:
            continue
        queue = deque([start])
        mask[start] = 0
        area, left, top, right, bottom = 0, width, height, 0, 0
        while queue:
            point = queue.popleft()
            x, y = point % width, point // width
            area += 1
            left, top, right, bottom = min(left, x), min(top, y), max(right, x + 1), max(bottom, y + 1)
            for ny in range(max(0, y - 1), min(height, y + 2)):
                for nx in range(max(0, x - 1), min(width, x + 2)):
                    neighbour = ny * width + nx
                    if mask[neighbour]:
                        mask[neighbour] = 0
                        queue.append(neighbour)
        components.append((area, (left, top, right, bottom)))
    expected = len(ACTIONS) * 8
    largest = sorted(components, reverse=True)[:expected]
    if len(largest) < expected:
        raise ValueError("Sprite sheet is missing complete characters")
    threshold = median(area for area, _ in largest) / 10
    bodies = [box for area, box in components if area >= threshold]
    if len(bodies) != expected:
        raise ValueError(f"Expected {expected} separate characters, found {len(bodies)}")
    bodies.sort(key=lambda box: (box[1] + box[3]) / 2)
    rows = [sorted(bodies[index:index + 8], key=lambda box: box[0]) for index in range(0, expected, 8)]
    for row in rows:
        if any(first[2] >= second[0] for first, second in zip(row, row[1:])):
            raise ValueError("Adjacent character bounds overlap; correct the source sheet")
    if any(max(box[3] for box in first) >= min(box[1] for box in second) for first, second in zip(rows, rows[1:])):
        raise ValueError("Character rows overlap; correct the source sheet")
    return rows


def frame_crops(image_size: tuple[int, int], boxes: list[list[tuple[int, int, int, int]]]) -> list[list[tuple[int, int, int, int]]]:
    """Limit padding before it enters neighbouring character bounds."""
    width, height = image_size
    crops = []
    for row_index, row in enumerate(boxes):
        top_limit = max(box[3] for box in boxes[row_index - 1]) if row_index else 0
        bottom_limit = min(box[1] for box in boxes[row_index + 1]) if row_index + 1 < len(boxes) else height
        row_crops = []
        for col, (left, top, right, bottom) in enumerate(row):
            left_limit = row[col - 1][2] if col else 0
            right_limit = row[col + 1][0] if col + 1 < len(row) else width
            row_crops.append((max(left_limit, left - 4), max(top_limit, top - 4),
                              min(right_limit, right + 4), min(bottom_limit, bottom + 4)))
        crops.append(row_crops)
    return crops


def gif_frame(frame: Image.Image) -> Image.Image:
    """Encode GIF's one-bit alpha explicitly, without exposing invisible RGB."""
    visible = frame.getchannel("A").point(lambda value: 255 if value >= 128 else 0)
    rgb = Image.new("RGB", frame.size)
    rgb.paste(frame.convert("RGB"), mask=visible)
    indexed = rgb.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    palette = indexed.getpalette()
    indexed.putpalette((palette + [0] * 768)[:765] + [0, 0, 0])
    indexed.paste(255, mask=visible.point(lambda value: 255 - value))
    indexed.info["transparency"] = 255
    return indexed


def save_png(image: Image.Image, path: Path, indexed: bool) -> None:
    if indexed:
        encoded = image.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
        visible = image.getchannel("A").point(lambda value: 255 if value >= 128 else 0)
        encoded_visible = encoded.convert("RGBA").getchannel("A").point(lambda value: 255 if value >= 128 else 0)
        if ImageChops.difference(visible, encoded_visible).getbbox():
            raise ValueError(f"Indexed export changed the character silhouette: {path.name}")
        encoded.save(path, optimize=True)
    else:
        image.save(path, optimize=True)


def pack(source: Path, target: Path, preview_dir: Path | None = None, indexed: bool = False) -> dict:
    image = Image.open(source).convert("RGBA")
    if abs(image.width / image.height - 8 / 5) > 0.04:
        raise ValueError(f"Sprite sheet aspect is not 8 x 5: {source}")
    boxes = character_boxes(image)
    durations = playback_durations(source.name.removesuffix("-master.png"))
    crops = frame_crops(image.size, boxes)
    width = max(right - left for row in crops for left, _, right, _ in row)
    height = max(max(box[3] for box in row) - min(box[1] for box in row) for row in crops)
    scale = min(54 / width, 52 / height)
    target.mkdir(parents=True, exist_ok=True)
    for row, action in enumerate(ACTIONS):
        row_bottom = max(box[3] for box in crops[row])
        frames = []
        strip = Image.new("RGBA", (64 * 8, 64))
        for col, crop in enumerate(crops[row]):
            cell = image.crop(crop)
            size = (round(cell.width * scale), round(cell.height * scale))
            body = boxes[row][col]
            anchor_x = round(32 - ((body[0] + body[2]) / 2 - crop[0]) * scale)
            anchor_y = round(58 - (row_bottom - crop[1]) * scale)
            canvas = Image.new("RGBA", (64, 64))
            canvas.alpha_composite(cell.resize(size, Image.Resampling.NEAREST), (anchor_x, anchor_y))
            bounds = canvas.getchannel("A").getbbox()
            if not bounds or not (2 <= bounds[0] < bounds[2] <= 62 and 2 <= bounds[1] < bounds[3] <= 62):
                raise ValueError(f"Frame exceeds safe bounds: {source.name} {action} {col}")
            frames.append(canvas)
            strip.alpha_composite(canvas, (col * 64, 0))
        save_png(strip, target / f"{action}.png", indexed)
        if row == 0:
            save_png(frames[0], target / "poster.png", indexed)
        # GIF previews are review artifacts; runtime consumes the RGBA PNG strips.
        preview = preview_dir if preview_dir is not None else source.parent / "previews" / target.name
        preview.mkdir(parents=True, exist_ok=True)
        preview_frames = [gif_frame(frame.resize((128, 128), Image.Resampling.NEAREST)) for frame in frames]
        duration = durations[action]
        # GIF uses 10ms units; cumulative rounding preserves the loop duration.
        frame_durations = [round((index + 1) * duration / 80) * 10 - round(index * duration / 80) * 10
                           for index in range(8)]
        preview_frames[0].save(preview / f"{action}.gif", save_all=True, append_images=preview_frames[1:],
                               duration=frame_durations, loop=0, disposal=2, optimize=False,
                               transparency=255, background=255)
    return {"frameSize": 64, "frames": 8, "actions": list(ACTIONS), "sourceSize": list(image.size),
            "packing": "whole-character-bounds", "horizontalAnchor": 32, "safeMargin": 2,
            "durations": durations}


def write_preview_page(source_dir: Path, output_dir: Path, metadata: dict) -> None:
    preview_dir = source_dir / "previews"
    root = Path(__file__).resolve().parents[1]
    catalog = json.loads((root / "cloudfunctions/labApi/pets-catalog.json").read_text(encoding="utf-8"))
    labels = {}
    for recipe in sorted(source_dir.glob("source-prompts-*.json")):
        labels.update({item["id"]: item["label"] for item in json.loads(recipe.read_text(encoding="utf-8"))["subjects"]})
    labels.update({item["id"]: item["name"] for item in catalog["species"]})
    data = {"runtimePath": os.path.relpath(output_dir.resolve(), preview_dir.resolve()).replace(os.sep, "/"),
            "pets": [{"id": species, "label": labels.get(species, species), **info} for species, info in metadata.items()]}
    payload = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    document = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>宠物动画预览</title>
<style>
:root{--size:128px;--frame:0}*{box-sizing:border-box}body{margin:0;padding:24px;background:#f4f7fb;color:#20324a;font-family:system-ui,sans-serif}main{max-width:1280px;margin:auto}h1{font-size:26px}p{line-height:1.6}header{position:sticky;top:0;z-index:2;background:#f4f7bfef;padding:12px 0}header label{display:inline-flex;gap:10px;align-items:center;margin:0 18px 12px 0}input[type=range]{width:220px;max-width:60vw}section{margin:24px 0;padding:20px;border:1px solid #d9e4f0;border-radius:20px;background:white}.actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px}.card{min-width:0;padding:12px;text-align:center;border-radius:12px;background:#f7faff}.viewport{overflow:hidden;width:var(--size);height:var(--size);margin:0 auto 10px;background:repeating-conic-gradient(#e7edf4 0% 25%,#fff 0% 50%) 0/16px 16px}.strip{display:block;width:calc(var(--size)*8);height:var(--size);max-width:none;image-rendering:pixelated;animation:frames var(--duration) steps(8,end) infinite}.paused .strip{animation-play-state:paused}.scrubbing .strip{animation:none;transform:translateX(calc(var(--frame)*-12.5%))}.meta{display:block;color:#5e748d;font-size:12px;margin-top:5px}@keyframes frames{from{transform:translateX(0)}to{transform:translateX(-100%)}}@media(max-width:400px){body{padding:12px}section{padding:12px}}
</style>
<main><header><h1>宠物动画预览</h1><label><input id="paused" type="checkbox">暂停播放</label><label>显示大小<select id="size"><option>64</option><option selected>128</option></select>px</label><label>逐帧检查<input id="frame" type="range" min="0" max="7" value="0"><output id="frameLabel">1 / 8</output></label><p>拖动滑块可检查八帧；取消“暂停播放”恢复动画。棋盘格用于检查真实透明边缘。时长读取自小程序组件。</p></header><div id="pets"></div></main>
<script>const data=__PET_DATA__;
const labels={idle:'待机',happy:'开心',eat:'进食',sleep:'睡觉',walk:'散步'};
for(const pet of data.pets){const section=document.createElement('section');const title=document.createElement('h2');title.textContent=pet.label+' · '+pet.id;section.append(title);const actions=document.createElement('div');actions.className='actions';for(const action of pet.actions){const card=document.createElement('div');card.className='card';const viewport=document.createElement('div');viewport.className='viewport';const strip=new Image();strip.className='strip';strip.src=data.runtimePath+'/'+encodeURIComponent(pet.id)+'/'+action+'.png';strip.alt=pet.label+' '+labels[action];strip.style.setProperty('--duration',pet.durations[action]+'ms');viewport.append(strip);card.append(viewport,document.createTextNode(labels[action]));const meta=document.createElement('span');meta.className='meta';meta.textContent=pet.frames+' 帧 · '+pet.durations[action]+' ms';card.append(meta);actions.append(card);}section.append(actions);document.getElementById('pets').append(section);}
document.getElementById('paused').onchange=event=>{document.body.classList.remove('scrubbing');document.body.classList.toggle('paused',event.target.checked);};document.getElementById('size').onchange=event=>document.documentElement.style.setProperty('--size',event.target.value+'px');document.getElementById('frame').oninput=event=>{document.getElementById('paused').checked=true;document.body.classList.add('scrubbing');document.documentElement.style.setProperty('--frame',event.target.value);document.getElementById('frameLabel').textContent=(Number(event.target.value)+1)+' / 8';};
</script></html>"""
    preview_dir.mkdir(parents=True, exist_ok=True)
    (preview_dir / "index.html").write_text(document.replace("__PET_DATA__", payload), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-dir", type=Path, default=Path("design/pets"))
    parser.add_argument("--output-dir", type=Path, default=Path("design/pets/runtime"))
    args = parser.parse_args()
    metadata = {}
    for source in sorted(args.source_dir.glob("*-master.png")):
        species = source.name.removesuffix("-master.png")
        metadata[species] = pack(source, args.output_dir / species)
    if not metadata:
        raise ValueError("No generated pet master sheets")
    (args.source_dir / "sprite-manifest.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    write_preview_page(args.source_dir, args.output_dir, metadata)
    print(json.dumps({"species": len(metadata), "animations": len(metadata) * 5, "frames": len(metadata) * 40}))


if __name__ == "__main__":
    main()
