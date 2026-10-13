"""Pack generated RGBA pet frames into native mini-program animation strips."""
import argparse
import json
from pathlib import Path
from statistics import median
from collections import deque
from PIL import Image

ACTIONS = ("idle", "happy", "eat", "sleep", "walk")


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


def pack(source: Path, target: Path, preview_dir: Path | None = None) -> dict:
    image = Image.open(source).convert("RGBA")
    if abs(image.width / image.height - 8 / 5) > 0.04:
        raise ValueError(f"Sprite sheet aspect is not 8 x 5: {source}")
    boxes = character_boxes(image)
    crops = [[(max(0, left - 4), max(0, top - 4), min(image.width, right + 4), min(image.height, bottom + 4))
              for left, top, right, bottom in row] for row in boxes]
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
        strip.save(target / f"{action}.png", optimize=True)
        if row == 0:
            frames[0].save(target / "poster.png", optimize=True)
        # GIF previews are review artifacts; runtime consumes the RGBA PNG strips.
        preview = preview_dir if preview_dir is not None else source.parent / "previews" / target.name
        preview.mkdir(parents=True, exist_ok=True)
        frames[0].save(preview / f"{action}.gif", save_all=True, append_images=frames[1:],
                       duration=140, loop=0, disposal=2, optimize=False)
    return {"frameSize": 64, "frames": 8, "actions": list(ACTIONS), "sourceSize": list(image.size),
            "packing": "whole-character-bounds", "horizontalAnchor": 32, "safeMargin": 2}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-dir", type=Path, default=Path("design/pets"))
    parser.add_argument("--output-dir", type=Path, default=Path("miniprogram/images/pets"))
    args = parser.parse_args()
    metadata = {}
    for source in sorted(args.source_dir.glob("*-master.png")):
        species = source.name.removesuffix("-master.png")
        metadata[species] = pack(source, args.output_dir / species)
    if not metadata:
        raise ValueError("No generated pet master sheets")
    (args.source_dir / "sprite-manifest.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(json.dumps({"species": len(metadata), "animations": len(metadata) * 5, "frames": len(metadata) * 40}))


if __name__ == "__main__":
    main()
