"""Regression checks for sprites that cross an assumed equal-cell grid."""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("pet_sprite_packer", ROOT / "scripts/assemble-pet-sprites.py")
packer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packer)


class SpritePackingTests(unittest.TestCase):
    def test_offset_grid_preserves_each_complete_character_without_neighbour_pixels(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".codex/tmp") as folder:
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

    def test_generated_sheets_have_forty_complete_centred_runtime_frames(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".codex/tmp") as folder:
            folder = Path(folder)
            for species in ("cloudcat", "emberfox", "leafowl"):
                source = ROOT / "design/pets" / f"{species}-master.png"
                output = folder / species
                packer.pack(source, output, preview_dir=folder / "previews" / species)
                for action in packer.ACTIONS:
                    strip = Image.open(output / f"{action}.png").convert("RGBA")
                    self.assertEqual(strip.size, (512, 64))
                    for col in range(8):
                        frame = strip.crop((col * 64, 0, (col + 1) * 64, 64))
                        box = frame.getchannel("A").getbbox()
                        self.assertIsNotNone(box)
                        self.assertLessEqual(abs((box[0] + box[2]) / 2 - 32), 2)
                        self.assertTrue(2 <= box[0] < box[2] <= 62, (species, action, col, box))
                        self.assertTrue(2 <= box[1] < box[3] <= 62, (species, action, col, box))
                        self.assertFalse(any(frame.crop((0, 0, 2, 64)).getchannel("A").getdata()))
                        self.assertFalse(any(frame.crop((62, 0, 64, 64)).getchannel("A").getdata()))


if __name__ == "__main__":
    unittest.main()
