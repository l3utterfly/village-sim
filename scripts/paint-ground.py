"""Bake the runtime ground and animated tree atlas from the registered artwork."""
from pathlib import Path
from PIL import Image, ImageChops
from paint_trees import bake_trees

ROOT = Path(__file__).resolve().parents[1]
source = Image.open(ROOT / "art/concepts/pastoral-pixel.png").convert("RGBA")
if source.size != (1254, 1254):
    raise ValueError("The map annotations use the 1254 × 1254 concept coordinates.")
output = ROOT / "src/art/ground.webp"
repairs = Image.open(ROOT / "art/chimney-cleanup.png").convert("RGBA")
ground = bake_trees(Image.alpha_composite(source, repairs))
# This registered patch removes the original plume from the flattened forest floor.
campfire = Image.open(ROOT / "art/campfire-cleanup.png").convert("RGBA")
ground.paste(campfire, (189, 133), campfire)
# Soil and fence repairs for the six harvestable beds. The planted sprites are
# independent of this layer, including the pumpkin formerly hidden by a farmer.
beds = Image.open(ROOT / "art/crop-beds.webp").convert("RGBA")
if beds.size != ground.size:
    raise ValueError("The crop bed repairs must match the concept coordinates.")
ground.paste(beds, (0, 0), beds)
pond = Image.open(ROOT / "art/pond-cleanup.png").convert("RGBA")
ground.paste(pond, (102, 915), pond)
ground.save(output, lossless=True, method=6)
if ImageChops.difference(ground, Image.open(output).convert("RGB")).getbbox():
    raise ValueError("Packed map differs from the repaired background.")
