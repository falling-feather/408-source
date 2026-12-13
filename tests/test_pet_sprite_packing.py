"""Regression checks for sprites that cross an assumed equal-cell grid."""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
TEMP_ROOT = ROOT / ".codex/tmp"
spec = importlib.util.spec_from_file_location("pet_sprite_packer", ROOT / "scripts/assemble-pet-sprites.py")
packer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packer)


class SpritePackingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        TEMP_ROOT.mkdir(parents=True, exist_ok=True)

    def test_gif_conversion_keeps_nearly_transparent_matte_invisible(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as folder:
            folder = Path(folder)
            source = folder / "fixture-master.png"
            image = Image.new("RGBA", (824, 520))
            draw = ImageDraw.Draw(image)
            for row in range(5):
                for col in range(8):
                    draw.rectangle((col * 100 + 65, row * 100 + 22, col * 100 + 105, row * 100 + 111),
                                   fill=(20, 80, 190, 255))
                    draw.rectangle((col * 100 + 61, row * 100 + 22, col * 100 + 64, row * 100 + 111),
                                   fill=(255, 0, 0, 1))
            image.save(source)
            packer.pack(source, folder / "runtime", preview_dir=folder / "previews")
            with Image.open(folder / "previews/idle.gif") as animation:
                pixels = list(animation.convert("RGBA").getdata())
                self.assertFalse(any(red > 200 and green < 20 and blue < 20 and alpha > 0
                                     for red, green, blue, alpha in pixels))

    def test_preview_timing_matches_runtime_component(self):
        expected = {"idle": 1120, "happy": 800, "eat": 1120, "sleep": 1600, "walk": 800}
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as folder:
            folder = Path(folder)
            packer.pack(ROOT / "design/pets/cloudcat-master.png", folder / "runtime", preview_dir=folder / "previews")
            for action, duration in expected.items():
                with Image.open(folder / "previews" / f"{action}.gif") as animation:
                    total = 0
                    for index in range(animation.n_frames):
                        animation.seek(index)
                        total += animation.info["duration"]
                    self.assertEqual(total, duration, action)

    def test_offset_grid_preserves_each_complete_character_without_neighbour_pixels(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as folder:
            folder = Path(folder)
            source = folder / "fixture-master.png"
            image = Image.new("RGBA", (824, 520))
            draw = ImageDraw.Draw(image)
            for row in range(5):
                for col in range(8):
                    draw.rectangle((col * 100 + 65, row * 100 + 22, col * 100 + 105, row * 100 + 111),
                                   fill=(10 + col * 25, 10 + row * 40, 200, 255))
            image.save(source)
            output = folder / "runtime"
            packer.pack(source, output)
            for row, action in enumerate(packer.ACTIONS):
                strip = Image.open(output / f"{action}.png").convert("RGBA")
                for col in range(8):
                    frame = strip.crop((col * 64, 0, (col + 1) * 64, 64))
                    colors = {pixel[:3] for pixel in frame.getdata() if pixel[3]}
                    self.assertEqual(colors, {(10 + col * 25, 10 + row * 40, 200)})
                    box = frame.getchannel("A").getbbox()
                    self.assertIsNotNone(box)
                    self.assertLessEqual(abs((box[0] + box[2]) / 2 - 32), 1)
                    self.assertGreaterEqual(box[0], 2)
                    self.assertLessEqual(box[2], 62)

    def test_padding_does_not_import_nearby_rows_or_columns(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as folder:
            folder = Path(folder)
            source = folder / "fixture-master.png"
            image = Image.new("RGBA", (824, 520))
            draw = ImageDraw.Draw(image)
            for row in range(5):
                for col in range(8):
                    # Two transparent pixels separate bodies; a fixed 4px pad crosses them.
                    draw.rectangle((col * 100 + 4, row * 100 + 4, col * 100 + 101, row * 100 + 101),
                                   fill=(10 + col * 25, 10 + row * 40, 200, 255))
            image.save(source)
            output = folder / "runtime"
            packer.pack(source, output, preview_dir=folder / "previews")
            for row, action in enumerate(packer.ACTIONS):
                with Image.open(output / f"{action}.png") as strip:
                    for col in range(8):
                        with self.subTest(action=action, frame=col):
                            frame = strip.crop((col * 64, 0, (col + 1) * 64, 64))
                            colors = {pixel[:3] for pixel in frame.getdata() if pixel[3]}
                            self.assertEqual(colors, {(10 + col * 25, 10 + row * 40, 200)})

    def test_preview_labels_use_current_catalog_names(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as folder:
            folder = Path(folder)
            (folder / "source-prompts-old.json").write_text(json.dumps({"subjects": [
                {"id": "tealbuddy", "label": "蓝绿伙伴"}]}), encoding="utf-8")
            packer.write_preview_page(folder, folder / "runtime", {"tealbuddy": {
                "actions": ["idle"], "frames": 8, "durations": {"idle": 1120}}})
            page = (folder / "previews/index.html").read_text(encoding="utf-8")
            self.assertTrue('"label": "青眠兽"' in page, "当前目录名称应覆盖旧讨论称呼")
            self.assertFalse('"label": "蓝绿伙伴"' in page, "预览不应继续使用已改名的称呼")

    def test_generated_sheets_have_forty_complete_centred_runtime_frames(self):
        with tempfile.TemporaryDirectory(dir=TEMP_ROOT) as folder:
            folder = Path(folder)
            base = ROOT / "design/pets"
            catalog = json.loads((ROOT / "cloudfunctions/labApi/pets-catalog.json").read_text(encoding="utf-8"))
            registered = {item["id"]: item for item in catalog["species"]}
            source_dirs = [base, *sorted(path for path in (base / "collections").glob("*") if path.is_dir())]
            sources = []
            for source_dir in source_dirs:
                group = sorted(source_dir.glob("*-master.png"))
                recipes = sorted(source_dir.glob("source-prompts-*.json"))
                if not group and not recipes:
                    continue
                manifest = json.loads((source_dir / "sprite-manifest.json").read_text(encoding="utf-8"))
                self.assertEqual(set(manifest), {source.name.removesuffix("-master.png") for source in group})
                for recipe_path in recipes:
                    recipe = json.loads(recipe_path.read_text(encoding="utf-8"))
                    self.assertTrue({item["id"] for item in recipe["subjects"]} <= set(manifest), recipe_path.name)
                sources.extend(group)
            for source in sources:
                species = source.name.removesuffix("-master.png")
                group_path = source.parent.relative_to(base)
                output = folder / group_path / species
                preview_dir = folder / "previews" / group_path / species
                info = packer.pack(source, output, preview_dir=preview_dir, indexed=True)
                for action in packer.ACTIONS:
                    strip = Image.open(output / f"{action}.png").convert("RGBA")
                    self.assertEqual(strip.size, (512, 64))
                    if species in registered:
                        runtime_dir = ROOT / "miniprogram" / registered[species]["sprite"]["basePath"].lstrip("/")
                        with Image.open(runtime_dir / f"{action}.png") as installed:
                            self.assertTrue(installed.convert("RGBA").tobytes() == strip.tobytes(),
                                            f"{species} {action} 本地运行素材未与原图同步")
                    gif_frames = []
                    with Image.open(preview_dir / f"{action}.gif") as animation:
                        elapsed = 0
                        for index in range(animation.n_frames):
                            animation.seek(index)
                            elapsed += animation.info["duration"]
                            gif_frames.append((elapsed, animation.convert("RGBA").getchannel("A")))
                        self.assertEqual(elapsed, info["durations"][action])
                    for col in range(8):
                        frame = strip.crop((col * 64, 0, (col + 1) * 64, 64))
                        box = frame.getchannel("A").getbbox()
                        self.assertIsNotNone(box)
                        self.assertLessEqual(abs((box[0] + box[2]) / 2 - 32), 2)
                        self.assertTrue(2 <= box[0] < box[2] <= 62, (species, action, col, box))
                        self.assertTrue(2 <= box[1] < box[3] <= 62, (species, action, col, box))
                        self.assertFalse(any(frame.crop((0, 0, 2, 64)).getchannel("A").getdata()))
                        self.assertFalse(any(frame.crop((62, 0, 64, 64)).getchannel("A").getdata()))
                        expected_alpha = frame.resize((128, 128), Image.Resampling.NEAREST).getchannel("A").point(
                            lambda value: 255 if value >= 128 else 0)
                        sample_time = info["durations"][action] * (col + 0.5) / 8
                        gif_alpha = next(alpha for end, alpha in gif_frames if sample_time < end)
                        self.assertEqual(gif_alpha.tobytes(), expected_alpha.tobytes(), (species, action, col))
                    self.assertGreater(len({strip.crop((col * 64, 0, (col + 1) * 64, 64)).tobytes() for col in range(8)}), 1,
                                       (species, action, "动画不能全部为同一帧"))


if __name__ == "__main__":
    unittest.main()
