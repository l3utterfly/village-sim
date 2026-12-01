import frames from "../art/frames.json";
import groundUrl from "../art/ground.webp";
import spritesUrl from "../art/sprites.webp";
import smokeUrl from "../art/chimney-smoke.png";
import campfireUrl from "../art/campfire.webp";
import treesUrl from "../art/trees.webp";
import trees from "../art/trees.json";
import { FEATURES, FIELDS, FOUNTAIN, HOMES, PIXELS_PER_TILE, POND_DUCKS, contains, type Feature, type Bounds, type Point } from "../world/map";
import type { PoiKindId } from "../world/poi";
import type { ItemId } from "../world/items";
import { fountainArt, prepareFountain } from "./fountain";
import { campFlagArt, prepareCampFlag } from "./campFlag";

export type Sprite = keyof typeof frames;
export type { Bounds };

export const poiSprites: Record<PoiKindId, Sprite> = {
  star: "star", campfire: "fire", boot: "boot", gold: "gold", tent: "fortune", wolf: "wolf",
};

export const villagerSprites: Record<string, Sprite> = {
  pip: "pip", mo: "mo", tam: "tam", bea: "bea", odo: "odo",
  nell: "nell", gus: "gus", ida: "ida", wim: "wim", fen: "fen",
};

/** The sprite drawn for each item a villager can carry. */
export const itemSprites: Record<ItemId, Sprite> = {
  wheat: "wheat", corn: "corn", cabbage: "cabbage", carrot: "carrot", pumpkin: "pumpkin", mushroom: "mushroom",
};

/** The sprite that stands for each named place on the map, so the info bar matches the painting. */
const featureSprites: Record<string, Sprite> = {
  Chapel: "chapel", Well: "well", "Woodcutters' camp": "camp", "Old oak": "oak", "Flower box": "tulips",
  Barn: "barn", Tavern: "tavern", "Fishing hut": "hut", Cottage: "cottage", Storehouse: "storehouse",
  Campfire: "fire", "Old statue": "statue", "Standing stone": "statue", Bakery: "bakery", Ducks: "duck",
  "Market stall": "market", Bench: "bench", Graveyard: "grave",
};

export function featureSprite(feature: Feature): Sprite | undefined {
  return feature.item ? itemSprites[feature.item] : featureSprites[feature.name];
}

export type PaintedObject = {
  sprite?: Sprite;
  flipX?: boolean;
  tree?: number;
  bounds: Bounds;
  depth: number;
  feature?: Feature;
  outline?: Path2D;
  actorId?: string;
  portrait?: boolean;
};

function polygon(points: Point[]) {
  const path = new Path2D();
  path.moveTo(...points[0]);
  for (const point of points.slice(1)) path.lineTo(...point);
  path.closePath();
  return path;
}

export function anchored(sprite: Sprite, x: number, feet: number, width: number): Bounds {
  const [, , w, h] = frames[sprite];
  const height = width * h / w;
  return { x: x - width / 2, y: feet - height, w: width, h: height };
}

const treeFeatures = new Map(Object.entries(trees.landmarks).map(([name, index]) =>
  [index, FEATURES.find(feature => feature.name === name)]));

const paintedTrees: PaintedObject[] = trees.frames.map(([, , w, h, x, y, root], tree) => ({
  tree, feature: treeFeatures.get(tree), depth: root / PIXELS_PER_TILE,
  bounds: { x: x / PIXELS_PER_TILE, y: y / PIXELS_PER_TILE, w: w / PIXELS_PER_TILE, h: h / PIXELS_PER_TILE },
}));

const cropSprites: Record<Exclude<ItemId, "mushroom">, readonly Sprite[]> = {
  wheat: ["plantedWheat1", "plantedWheat2", "plantedWheat3"],
  cabbage: ["plantedCabbage1", "plantedCabbage2", "plantedCabbage3"],
  corn: ["plantedCorn1", "plantedCorn2", "plantedCorn3"],
  pumpkin: ["plantedPumpkin1", "plantedPumpkin2", "plantedPumpkin3"],
  carrot: ["plantedCarrot1", "plantedCarrot2", "plantedCarrot3"],
};

// The bakery roof projects into the last herb slot. Its exposed soil is smaller
// than the simulation cell, so register this plant just inside the roofline.
const herbByBakery = FIELDS.herbs[FIELDS.herbs.length - 1];

function paintFeature(feature: Feature): PaintedObject {
  const { item, bounds } = feature;
  // Sort the round basin at the centre of its ground footprint, between the two crossing lanes.
  const depth = feature === FOUNTAIN ? 633 / PIXELS_PER_TILE : bounds.y + bounds.h;
  if (!item) return { feature, bounds, depth, outline: polygon(feature.outline) };
  if (item === "mushroom") return { feature, bounds, depth, sprite: item };

  const variants = cropSprites[item];
  const sprite = variants[(feature.x + 2 * feature.y) % variants.length];
  if (feature === herbByBakery) {
    const feet = 533 / PIXELS_PER_TILE;
    return { feature, sprite, depth: feet, bounds: anchored(sprite, 471 / PIXELS_PER_TILE, feet, 11 / PIXELS_PER_TILE) };
  }
  const grain = item === "wheat" || item === "corn";
  const [, , sw, sh] = frames[sprite];
  const w = grain ? bounds.w * 1.04 : Math.min(bounds.w * 0.94, bounds.h * sw / sh);
  const h = grain ? bounds.h * 1.06 : w * sh / sw;
  return { feature, sprite, depth, bounds: { x: bounds.x + (bounds.w - w) / 2, y: depth - h, w, h } };
}

const staticFeatures = FEATURES.filter(feature => feature !== POND_DUCKS && !(feature.name in trees.landmarks)).map(paintFeature);

// Lane coordinates are sprite centres in the original painting. The ducklings
// follow the adult's turns with a short delay; the little white duck swims independently.
const pondLanes = [
  { sprite: "pondDuck", left: 89, right: 193, y: 956, offset: 0.24 },
  { sprite: "pondDuckling1", left: 87, right: 187, y: 974, offset: 0.19 },
  { sprite: "pondDuckling2", left: 80, right: 183, y: 984, offset: 0.14 },
  { sprite: "pondSmallDuck", left: 99, right: 171, y: 927, offset: 0.82 },
] as const;

export function createPondSwimmers() {
  const birds = pondLanes.map(({ sprite }) => {
    const [, , w, h] = frames[sprite];
    const bounds = { x: 0, y: 0, w: w / PIXELS_PER_TILE, h: h / PIXELS_PER_TILE };
    return { sprite, bounds, depth: 0, flipX: false, feature: { ...POND_DUCKS, bounds } };
  });
  return (time: number) => {
    pondLanes.forEach(({ left, right, y, offset }, i) => {
      const phase = (time / 28000 + offset) % 1;
      const progress = (1 - Math.cos(phase * 2 * Math.PI)) / 2;
      const bird = birds[i];
      bird.bounds.x = (left + progress * (right - left)) / PIXELS_PER_TILE - bird.bounds.w / 2;
      bird.bounds.y = (y + 2 * Math.sin(progress * Math.PI)) / PIXELS_PER_TILE - bird.bounds.h / 2;
      bird.depth = bird.bounds.y + bird.bounds.h;
      bird.flipX = phase >= 0.5;
    });
    return birds;
  };
}
// Register the entire plume for culling. The existing stone-ring landmark handles picking.
export const campfireEffect: PaintedObject = {
  bounds: { x: 189 / PIXELS_PER_TILE, y: 133 / PIXELS_PER_TILE, w: 55 / PIXELS_PER_TILE, h: 120 / PIXELS_PER_TILE },
  depth: staticFeatures.find(object => object.feature?.name === "Campfire")!.depth,
};
export const fountainEffect: PaintedObject = {
  bounds: { x: fountainArt.x / PIXELS_PER_TILE, y: fountainArt.y / PIXELS_PER_TILE,
    w: fountainArt.width / PIXELS_PER_TILE, h: fountainArt.height / PIXELS_PER_TILE },
  depth: staticFeatures.find(object => object.feature === FOUNTAIN)!.depth,
};
export const campFlagEffect: PaintedObject = {
  bounds: { x: campFlagArt.x / PIXELS_PER_TILE, y: campFlagArt.y / PIXELS_PER_TILE,
    w: campFlagArt.width / PIXELS_PER_TILE, h: campFlagArt.height / PIXELS_PER_TILE },
  depth: staticFeatures.find(object => object.feature?.name === "Woodcutters' camp")!.depth,
};
export const paintedFeatures = [...staticFeatures, ...paintedTrees, campfireEffect, fountainEffect, campFlagEffect]
  .sort((a, b) => a.depth - b.depth);

export function overlaps(a: Bounds, b: Bounds) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

async function loadImage(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

async function loadArt() {
  const [source, sheet, smoke, treeSheet, campfire] = await Promise.all([
    loadImage(groundUrl), loadImage(spritesUrl), loadImage(smokeUrl), loadImage(treesUrl),
    loadImage(campfireUrl),
  ]);
  const ground = document.createElement("canvas");
  ground.width = source.width;
  ground.height = source.height;
  const background = ground.getContext("2d")!;
  background.drawImage(source, 0, 0);
  // Reuse adjoining paving and grass under the three painted village walkers.
  function uncover(points: Point[], offsetX: number, offsetY: number) {
    background.save();
    background.clip(polygon(points));
    background.drawImage(source, offsetX, offsetY);
    background.restore();
  }
  uncover([[589,483],[606,480],[612,489],[608,499],[612,512],[610,521],[588,521],[589,509],[586,503],[591,496]], -55, 0);
  uncover([[690,597],[704,592],[713,599],[713,610],[709,614],[715,622],[713,635],[690,635],[690,621],[694,612]], 26, -30);
  uncover([[566,650],[576,644],[586,646],[594,652],[593,660],[588,664],[593,676],[589,688],[569,688],[566,678],[569,663],[564,659]], -39, -22);
  const fountain = prepareFountain(background);
  const campFlag = prepareCampFlag(background);
  const buffer = document.createElement("canvas");
  buffer.width = sheet.width;
  buffer.height = sheet.height;
  const ctx = buffer.getContext("2d")!;
  ctx.drawImage(sheet, 0, 0);
  const rgba = ctx.getImageData(0, 0, sheet.width, sheet.height).data;
  const alpha = new Uint8Array(sheet.width * sheet.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
  return { ground, sheet, smoke, treeSheet, campfire, fountain, campFlag, alpha };
}

export type WorldArt = Awaited<ReturnType<typeof loadArt>>;

function paintLoop(ctx: CanvasRenderingContext2D, sheet: HTMLImageElement | HTMLCanvasElement,
  box: Bounds, frames: number, frameMs: number, time: number) {
  const width = sheet.width / frames;
  const frame = Math.floor(time / frameMs) % frames;
  ctx.drawImage(sheet, frame * width, 0, width, sheet.height, box.x, box.y, box.w, box.h);
}

export function paintCampfire(ctx: CanvasRenderingContext2D, art: WorldArt, time: number) {
  paintLoop(ctx, art.campfire, campfireEffect.bounds, 16, 110, time);
}

export function paintFountain(ctx: CanvasRenderingContext2D, art: WorldArt, time: number) {
  paintLoop(ctx, art.fountain, fountainEffect.bounds, fountainArt.frames, 85, time);
}

export function paintCampFlag(ctx: CanvasRenderingContext2D, art: WorldArt, time: number) {
  paintLoop(ctx, art.campFlag, campFlagEffect.bounds, campFlagArt.frames, 105, time);
}

const treePoses = [0, 1, 0, 2];
const clippedTrees = new Set(trees.clipped);
const treeClip = new Path2D();
treeClip.rect(-100, -100, 300, 300);
for (const path of trees.foreground) {
  treeClip.addPath(polygon(path.map(([x, y]) => [x / PIXELS_PER_TILE, y / PIXELS_PER_TILE])));
}

export function paintTree(ctx: CanvasRenderingContext2D, art: WorldArt, tree: number, bounds: Bounds, time: number) {
  const [x, y, w, h, mapX, mapY] = trees.frames[tree];
  // A shared breeze reaches nearby crowns together. The root never moves.
  const phase = (mapX + mapY * 0.3 + tree * 2) * 2;
  const frame = treePoses[Math.floor((time + 4000 + phase) / 520) % treePoses.length];
  // Keep the full sprite in the atlas; mask it where a fixed prop stands in front.
  const clipped = clippedTrees.has(tree);
  if (clipped) {
    ctx.save();
    ctx.clip(treeClip, "evenodd");
  }
  ctx.drawImage(art.treeSheet, x + w * frame, y, w, h, bounds.x, bounds.y, bounds.w, bounds.h);
  if (clipped) ctx.restore();
}

// Occupied place, chimney mouth in concept pixels, and plume scale.
const chimneys: readonly [string, number, number, number][] = [
  [HOMES.pip.house.id, 423, 411, 0.85], [HOMES.mo.house.id, 547, 407, 1],
  [HOMES.gus.house.id, 794, 408, 0.94], [HOMES.tam.house.id, 876, 410, 0.82],
  ["bakery", 513, 532, 0.94], ["tavern", 797, 533, 0.74],
  [HOMES.ida.house.id, 418, 765, 1.04], [HOMES.wim.house.id, 751, 765, 0.98],
  ["hut", 1153, 658, 0.82],
];

export function paintChimneySmoke(ctx: CanvasRenderingContext2D, art: WorldArt, time: number, occupiedPlaces: ReadonlySet<string>) {
  const frameWidth = art.smoke.width / 3;
  const height = art.smoke.height;
  ctx.save();
  ctx.scale(1 / PIXELS_PER_TILE, 1 / PIXELS_PER_TILE);
  ctx.globalAlpha = 0.74;
  chimneys.forEach(([place, x, y, scale], i) => {
    if (!occupiedPlaces.has(place)) return;
    const frame = Math.floor(time / (360 + (i % 3) * 35) + i * 1.4) % 3;
    // All three frames emit from the same pixel (10, 42) in their 32 × 44 cell.
    ctx.drawImage(art.smoke, frame * frameWidth, 0, frameWidth, height,
      x - 10 * scale, y - 42 * scale, frameWidth * scale, height * scale);
  });
  ctx.restore();
}

export function paintSprite(ctx: CanvasRenderingContext2D, art: WorldArt, sprite: Sprite, box: Bounds, flipX = false) {
  const [x, y, w, h] = frames[sprite];
  if (flipX) {
    ctx.save();
    ctx.translate(box.x + box.w, box.y);
    ctx.scale(-1, 1);
    ctx.drawImage(art.sheet, x, y, w, h, 0, 0, box.w, box.h);
    ctx.restore();
  } else {
    ctx.drawImage(art.sheet, x, y, w, h, box.x, box.y, box.w, box.h);
  }
}

export function paintPortrait(ctx: CanvasRenderingContext2D, art: WorldArt, sprite: Sprite, box: Bounds) {
  const [x, y, w, h] = frames[sprite];
  ctx.save();
  ctx.beginPath();
  ctx.arc(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, 0, Math.PI * 2);
  ctx.fillStyle = "#fff4d3";
  ctx.fill();
  ctx.clip();
  const scale = 0.88 * Math.min(box.w / w, box.h / h);
  ctx.drawImage(art.sheet, x, y, w, h,
    box.x + (box.w - w * scale) / 2, box.y + (box.h - h * scale) / 2, w * scale, h * scale);
  ctx.strokeStyle = "#735b39";
  ctx.lineWidth = box.w * 0.12;
  ctx.stroke();
  ctx.restore();
}

/** Pick what was actually painted, passing through transparent roof and foliage corners. */
export function pickSprite(objects: PaintedObject[], art: WorldArt, x: number, y: number) {
  for (let i = objects.length - 1; i >= 0; i--) {
    const object = objects[i];
    const box = object.bounds;
    if (x < box.x || x >= box.x + box.w || y < box.y || y >= box.y + box.h) continue;
    if (object.portrait) {
      if (Math.hypot(x - box.x - box.w / 2, y - box.y - box.h / 2) <= box.w / 2) return object;
      continue;
    }
    if (!object.sprite) {
      if (object.feature && contains(object.feature.outline, x, y)) return object;
      continue;
    }
    const [sx, sy, sw, sh] = frames[object.sprite];
    const col = Math.floor((x - box.x) / box.w * sw);
    const u = sx + (object.flipX ? sw - 1 - col : col);
    const v = sy + Math.floor((y - box.y) / box.h * sh);
    if (art.alpha[v * art.sheet.width + u] >= 48) return object;
  }
}

export { loadArt };
