"""Install the catalog's authored pets as compact, local animation strips."""
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("pet_sprite_packer", ROOT / "scripts/assemble-pet-sprites.py")
packer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packer)


def main():
    source_dir = ROOT / "design/pets"
    mini_root = ROOT / "miniprogram"
    catalog = json.loads((ROOT / "cloudfunctions/labApi/pets-catalog.json").read_text(encoding="utf-8"))
    sources = {}
    for source in sorted(source_dir.rglob("*-master.png")):
        species_id = source.name.removesuffix("-master.png")
        if species_id in sources:
            raise ValueError(f"Multiple source sheets for {species_id}")
        sources[species_id] = source
    metadata = {}
    for species in catalog["species"]:
        species_id = species["id"]
        if species_id not in sources:
            raise ValueError(f"Missing source sheet for {species_id}")
        target = (mini_root / species["sprite"]["basePath"].lstrip("/")).resolve()
        if not target.is_relative_to(mini_root):
            raise ValueError(f"Asset target escapes miniprogram: {species_id}")
        metadata[species_id] = packer.pack(sources[species_id], target, indexed=True)
    # This gallery previews the installed files, including their current names.
    packer.write_preview_page(source_dir, mini_root / "images/pets", metadata)
    runtime_bytes = sum(path.stat().st_size for path in (mini_root / "images/pets").glob("*/*.png"))
    package_bytes = sum(path.stat().st_size for path in mini_root.rglob("*") if path.is_file())
    if package_bytes >= 2 * 1024 * 1024:
        raise ValueError(f"Local package exceeds 2MiB budget: {package_bytes}")
    print(json.dumps({"species": len(metadata), "frames": len(metadata) * 40,
                      "runtimePNGs": len(metadata) * 6, "runtimeBytes": runtime_bytes, "packageBytes": package_bytes}))


if __name__ == "__main__":
    main()
