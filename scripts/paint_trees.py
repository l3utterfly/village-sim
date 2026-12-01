"""Register painted trees in concept coordinates and bake three rooted sway poses.

The neutral pose uses visible pixels from the painting. The species drawings
complete portions hidden behind nearer trees or beyond the edge of the map.
"""
import json
from pathlib import Path
from typing import NamedTuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "art/trees"
RUNTIME = ROOT / "src/art"
SPECIES = ["oak", "broad", "young", "cedar", "spruce", "cypress", "willow", "apple", "round"]
PAD = 10


FOREGROUND = [
    [(612,0),(639,0),(639,1253),(612,1253)],
    [(110,227),(154,177),(155,151),(188,157),(181,167),(159,165),(161,177),(194,219),(191,244),(110,255)],
    [(243,190),(278,188),(278,200),(270,201),(270,252),(261,252),(261,201),(242,201)],
    [(315,345),(337,345),(337,606),(315,606)],
    [(655,551),(662,529),(708,541),(718,549),(715,593),(650,593)],
    [(449,706),(484,706),(486,730),(449,730)],
    [(415,715),(420,710),(429,711),(432,716),(428,729),(415,729)],
    [(478,657),(540,637),(550,662),(543,708),(484,708)],
    [(665,299),(665,282),(669,277),(676,279),(679,284),(679,300)],
    [(688,292),(688,276),(695,271),(702,275),(703,293)],
    [(776,291),(776,280),(780,274),(786,274),(791,280),(791,293)],
    [(650,268),(654,268),(655,315),(650,315)],
    [(801,277),(806,275),(806,331),(801,331)],
]


class Tree(NamedTuple):
    matte_id: int
    species: str
    x: int
    top: int
    width: int
    root: int
    feature: str

    @property
    def box(self):
        left = self.x - self.width // 2
        return left - PAD, self.top - PAD, left + self.width + PAD, self.root + PAD


def load_instances():
    instances = []
    for line in (ART / "layout.txt").read_text().splitlines():
        if line and not line.startswith("#"):
            matte_id, kind, x, top, width, root, *name = line.split()
            instances.append(Tree(int(matte_id), kind, int(x), int(top), int(width), int(root), " ".join(name)))
    return sorted(instances, key=lambda tree: (tree.root, tree.matte_id))


def load_species():
    sheet = Image.open(ART / "species.webp").convert("RGBA")
    result = {}
    for i, kind in enumerate(SPECIES):
        x, y = i % 3 * 160, i // 3 * 160
        cell = sheet.crop((x, y, x + 160, y + 160))
        result[kind] = cell.crop(cell.getbbox())
    return result


def complete_tree(tree, template, source, ground, owners, order, foreground):
    box = tree.box
    original = source.crop(box).convert("RGBA")
    local = np.asarray(owners.crop(box))
    original.putalpha(Image.fromarray(local == tree.matte_id).convert("L"))
    if original.getbbox() is None:
        raise ValueError(f"Tree {tree.matte_id} has no painted pixels at its registration")

    form = Image.new("RGBA", original.size)
    form.paste(template.resize((tree.width, tree.root - tree.top), Image.Resampling.LANCZOS), (PAD, PAD))
    form.alpha_composite(original)

    # Join adjoining painted and reconstructed branches inside occluded crowns.
    # Extend edge colors into the small gaps between the two drawings.
    pixels = np.array(form)
    alpha = pixels[:, :, 3]
    inside = np.asarray(form.getchannel("A").filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))) >= 128
    for _ in range(5):
        missing = inside & (alpha == 0)
        if not missing.any():
            break
        for dy, dx in [(0, 1), (0, -1), (-1, 0), (1, 0)]:
            neighbor = np.roll(pixels, (dy, dx), axis=(0, 1))
            fill = missing & (neighbor[:, :, 3] > 0)
            pixels[fill] = neighbor[fill]
            missing[fill] = False

    yy, xx = np.indices(local.shape)
    hidden = order[local] > order[tree.matte_id]
    # In dense stands the nearer trees can hide an entire side of a crown.
    # Complete its interior even where small holes separate neighboring leaves.
    # Where an earlier tree is already visible, sample the registered painting
    # so adding that branch preserves the neutral composition.
    interior = np.asarray(form.getchannel("A").filter(ImageFilter.MinFilter(5))) > 128
    if np.count_nonzero(hidden & interior) > .07 * np.count_nonzero(interior):
        earlier = interior & (local != 0) & (order[local] < order[tree.matte_id])
        pixels[earlier] = np.asarray(source.crop(box))[earlier]
        hidden |= interior
    hidden |= (xx + box[0] < 0) | (xx + box[0] >= source.width)
    hidden |= (yy + box[1] < 0) | (yy + box[1] >= source.height)
    hidden |= np.asarray(foreground.crop(box)) > 0
    pixels[~hidden] = 0
    full = Image.fromarray(pixels)
    full.alpha_composite(original)

    # Recover the contact shadow as translucent shade, without copying a patch
    # of grass onto the sprite. Its rows sit in the stationary part of the pose.
    x = (xx + box[0] - tree.x + tree.width * .07) / (tree.width * .44)
    y = (yy + box[1] - tree.root + 2) / (tree.width * .105)
    footprint = np.clip((1 - x*x - y*y) * 2, 0, 1)
    floor_light = np.asarray(ground.crop(box).convert("L"), dtype=float)
    painted_light = np.asarray(source.crop(box).convert("L"), dtype=float)
    opacity = np.clip((floor_light - painted_light) / np.maximum(floor_light - 42, 1), 0, .65)
    shade = Image.new("RGBA", full.size, (46, 56, 32))
    shade.putalpha(Image.fromarray((255 * footprint * opacity * (local == 0)).astype("uint8"))
                   .filter(ImageFilter.GaussianBlur(.7)))
    shade.alpha_composite(full)
    return shade


def sway(sprite, direction):
    if direction == 0:
        return sprite
    pixels = np.asarray(sprite)
    out = np.zeros_like(pixels)
    height = sprite.height - 2 * PAD
    for y in range(sprite.height):
        weight = np.clip((.83 - (y - PAD) / height) / .78, 0, 1)
        shift = round(direction * weight * (2 if height >= 82 else 1))
        if shift > 0:
            out[y, shift:] = pixels[y, :-shift]
        elif shift < 0:
            out[y, :shift] = pixels[y, -shift:]
        else:
            out[y] = pixels[y]
    return Image.fromarray(out)


def bake_trees(source):
    source = source.convert("RGBA")
    repairs = Image.open(ART / "repair.webp").convert("RGBA")
    ground = Image.alpha_composite(source, repairs).convert("RGB")
    species = load_species()
    instances = load_instances()
    owners = Image.open(ART / "visible.png").convert("L")
    if owners.size != source.size or set(np.unique(owners)) != {0, *(tree.matte_id for tree in instances)}:
        raise ValueError("Tree layout and visibility matte do not match.")
    order = np.zeros(256, dtype=int)
    for depth, tree in enumerate(instances, 1):
        order[tree.matte_id] = depth

    foreground = Image.new("L", source.size)
    for path in FOREGROUND:
        ImageDraw.Draw(foreground).polygon(path, fill=255)

    rows, strips, clipped = [], [], []
    landmarks = {}
    sheet_width = 1536
    cursor_x = cursor_y = row_height = 0
    for index, tree in enumerate(instances):
        full = complete_tree(tree, species[tree.species], source, ground, owners, order, foreground)
        w, h = full.size
        if cursor_x + 3 * w > sheet_width:
            cursor_x = 0
            cursor_y += row_height
            row_height = 0
        for frame, direction in enumerate((0, 1, -1)):
            strips.append((sway(full, direction), (cursor_x + frame * w, cursor_y)))
        rows.append([cursor_x, cursor_y, w, h, *tree.box[:2], tree.root])
        if tree.feature:
            landmarks[tree.feature] = index
        if foreground.crop(tree.box).getbbox():
            clipped.append(index)
        cursor_x += 3 * w
        row_height = max(h, row_height)

    sheet = Image.new("RGBA", (sheet_width, cursor_y + row_height))
    for frame, position in strips:
        sheet.paste(frame, position)
    sheet.save(RUNTIME / "trees.webp", lossless=True, method=6)
    data = {"frames": rows, "landmarks": landmarks, "foreground": FOREGROUND, "clipped": clipped}
    (RUNTIME / "trees.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    return ground
