/** Geometry traced on the 1254 px concept. Only explicitly marked ground admits travel. */
import type { ItemId } from "./items";

export const COLS = 100;
export const ROWS = 100;
export const PIXELS_PER_TILE = 1254 / COLS;
export const VILLAGE = { x: 25, y: 27, w: 50, h: 43 };
export type Point = readonly [number, number];
export type Bounds = { x: number; y: number; w: number; h: number };
type Tile = { x: number; y: number };
export const tileAtPixel = (x: number, y: number): Tile => ({
  x: Math.floor(x / PIXELS_PER_TILE), y: Math.floor(y / PIXELS_PER_TILE),
});

export const TERRAIN_INFO = {
  grass: { name: "Meadow" }, forest: { name: "Woodland" }, rock: { name: "Mountain foothills" },
  path: { name: "Village lane" }, plaza: { name: "Village square" }, water: { name: "Water" },
  bridge: { name: "Timber bridge" }, wall: { name: "Village wall" }, soil: { name: "Tilled field" },
};
export type Terrain = keyof typeof TERRAIN_INFO;
export const TERRAIN: Terrain[][] = Array.from({ length: ROWS }, () => Array<Terrain>(COLS).fill("grass"));
const walking = new Uint8Array(COLS * ROWS);
export function inBounds(x: number, y: number) {
  return x >= 0 && x < COLS && y >= 0 && y < ROWS;
}
export function isWalkable(x: number, y: number) {
  return inBounds(x, y) && walking[y * COLS + x] === 1;
}

function mark(x: number, y: number, terrain: Terrain, open: boolean) {
  if (!inBounds(x, y)) return;
  TERRAIN[y][x] = terrain;
  walking[y * COLS + x] = Number(open);
}

function area(terrain: Terrain, open: boolean, left: number, top: number, right: number, bottom: number) {
  const start = tileAtPixel(left, top), end = tileAtPixel(right, bottom);
  for (let y = start.y; y <= end.y; y++) {
    for (let x = start.x; x <= end.x; x++) mark(x, y, terrain, open);
  }
}

/** Snap a surveyed trail to cardinal steps so even a one-cell bend stays connected. */
function trail(terrain: Terrain, ...points: Point[]) {
  let { x, y } = tileAtPixel(...points[0]);
  mark(x, y, terrain, true);
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 3);
    for (let n = 1; n <= steps; n++) {
      const next = tileAtPixel(ax + (bx - ax) * n / steps, ay + (by - ay) * n / steps);
      x = next.x;
      mark(x, y, terrain, true);
      y = next.y;
      mark(x, y, terrain, true);
    }
  }
}

export function contains(points: readonly Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

// The river and pond are inspection regions only. Banks and untraced land
// are closed by default; the bridge below is the sole cross-river connection.
const river: Point[] = [
  [1040, 0], [1095, 70], [1106, 125], [1080, 188], [1051, 219], [1046, 306], [1021, 379],
  [994, 450], [982, 501], [1008, 563], [1012, 650], [996, 701], [1016, 770], [1071, 813],
  [1100, 877], [1084, 934], [1044, 991], [1048, 1055], [1019, 1105], [993, 1171], [974, 1254],
  [1058, 1254], [1074, 1192], [1102, 1160], [1110, 1096], [1125, 1024], [1115, 997],
  [1151, 947], [1180, 883], [1172, 833], [1141, 786], [1088, 743], [1071, 708], [1091, 652],
  [1090, 596], [1064, 547], [1038, 488], [1059, 437], [1097, 386], [1122, 308], [1129, 235],
  [1164, 178], [1180, 118], [1163, 57], [1102, 0],
];
for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
  const px = (x + 0.5) * PIXELS_PER_TILE, py = (y + 0.5) * PIXELS_PER_TILE;
  if (contains(river, px, py) || ((px - 141) / 105) ** 2 + ((py - 967) / 73) ** 2 < 1) TERRAIN[y][x] = "water";
  else if (py < 100 && px > 700) TERRAIN[y][x] = "rock";
  else if (px < 285 && py < 865 || py < 145 && px < 610) TERRAIN[y][x] = "forest";
}
// Clearings support free movement and player-placed discoveries. Their edges
// stay well inside the grass, leaving the woods, shore and boulder clusters closed.
const clearings: Point[][] = [
  [[345, 215], [397, 188], [469, 164], [525, 187], [564, 178], [601, 191], [611, 224], [610, 344], [366, 344], [347, 311]],
  [[641, 159], [756, 164], [812, 154], [851, 163], [885, 186], [896, 217], [840, 240], [813, 262], [797, 233], [752, 207], [689, 215], [643, 205]],
  [[815, 330], [841, 264], [889, 255], [924, 281], [981, 322], [995, 347], [943, 345]],
  [[630, 866], [899, 867], [908, 884], [636, 884]],
  [[274, 1008], [357, 1008], [370, 1025], [358, 1157], [316, 1183], [280, 1171], [271, 1111], [237, 1062]],
  [[219, 1080], [248, 1069], [280, 1113], [281, 1175], [226, 1213], [150, 1202], [146, 1151], [178, 1131]],
  [[379, 1174], [893, 1174], [907, 1195], [856, 1225], [677, 1217], [577, 1218], [436, 1208]],
];
for (const shape of clearings) {
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (TERRAIN[y][x] === "grass" && contains(shape, (x + 0.5) * PIXELS_PER_TILE, (y + 0.5) * PIXELS_PER_TILE)) {
      mark(x, y, "grass", true);
    }
  }
}
trail("grass", [627, 215], [590, 225]);
trail("grass", [627, 191], [654, 187]);
trail("grass", [820, 336], [788, 343], [735, 339]);
area("wall", false, 318, 356, 937, 368);
area("wall", false, 318, 840, 937, 858);
area("wall", false, 318, 356, 329, 858);
area("wall", false, 925, 356, 936, 858);
area("path", true, 619, 0, 633, 1253);
area("path", true, 0, 620, 1253, 635);
area("bridge", true, 1015, 620, 1088, 635);
area("plaza", true, 530, 551, 720, 716);
area("path", true, 384, 490, 870, 499);
area("path", true, 384, 750, 870, 758);
trail("path", [384, 495], [384, 752]);
trail("path", [870, 495], [870, 752]);

// Exterior trails, including the exact landing on each end of the timber bridge.
trail("path", [156, 628], [156, 373], [146, 309], [146, 282], [162, 258], [209, 259]);
trail("forest", [146, 307], [160, 321]);
trail("forest", [156, 593], [175, 584]);
trail("path", [1230, 628], [1230, 826], [1215, 879], [1215, 1086], [1185, 1094]);
trail("grass", [1230, 733], [1176, 737]);
trail("grass", [1230, 808], [1184, 808]);
trail("forest", [1213, 1055], [1196, 1050]);
trail("grass", [627, 339], [691, 344], [735, 339], [735, 322]);
trail("grass", [627, 202], [701, 197], [764, 180], [829, 153]);
trail("grass", [352, 1013], [344, 1034]);
trail("grass", [627, 1008], [605, 1013], [357, 1013], [309, 1013], [309, 982], [257, 982]);
trail("grass", [627, 878], [699, 879], [894, 879]);
trail("grass", [627, 1177], [875, 1178], [899, 1193]);
trail("grass", [627, 1008], [887, 1011]);
trail("grass", [627, 879], [478, 879]);
trail("grass", [627, 1177], [485, 1177]);

export type Feature = Tile & {
  id: string; name: string; emoji: string; note: string; item?: ItemId;
  bounds: Bounds; outline: Point[]; foreground: boolean; workTile?: Tile;
};
export const FEATURES: Feature[] = [];
const cover = new Map<number, Feature>();
type Rect = readonly [number, number, number, number];
function rectangle([l, t, r, b]: Rect): Point[] { return [[l, t], [r, t], [r, b], [l, b]]; }

function feature(name: string, emoji: string, note: string, pixels: Point[], foreground = true, item?: ItemId): Feature {
  const outline: Point[] = pixels.map(([x, y]) => [x / PIXELS_PER_TILE, y / PIXELS_PER_TILE]);
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  const f = {
    id: `f${FEATURES.length}`, x: Math.floor(x + w / 2), y: Math.floor(y + h / 2),
    bounds: { x, y, w, h }, outline, name, emoji, note, foreground, item
  };
  FEATURES.push(f);
  for (let ty = Math.floor(y); ty < y + h; ty++) for (let tx = Math.floor(x); tx < x + w; tx++) {
    if (contains(outline, tx + 0.5, ty + 0.5)) cover.set(ty * COLS + tx, f);
  }
  return f;
}
export function featureAt(x: number, y: number) {
  const f = cover.get(y * COLS + x);
  // The pond birds can only be picked at their current sprite positions.
  return f === POND_DUCKS ? null : f ?? null;
}

function house(name: string, emoji: string, note: string, [l, t, r, b]: Rect) {
  const mid = (l + r) / 2;
  return feature(name, emoji, note, [[l, t + 22], [mid - 9, t + 2], [mid + 6, t], [r, t + 21], [r - 3, b], [l + 4, b]]);
}

export const HOMES: Record<string, { house: Feature; door: Tile; portraitOffset: number }> = {};
function cottage(rect: Rect, entry: Point, lane: Point, ...residents: string[]) {
  const building = house("Cottage", "🏠", "Home to " + residents.map(s => s[0].toUpperCase() + s.slice(1)).join(" and ") + ".", rect);
  trail("path", lane, entry);
  residents.forEach((id, index) => {
    HOMES[id] = {
      house: building,
      door: tileAtPixel(...entry),
      portraitOffset: (index - (residents.length - 1) / 2) * 2.15,
    };
  });
}
cottage([365, 406, 443, 481], [407, 484], [407, 495], "pip");
cottage([457, 409, 535, 480], [497, 484], [497, 495], "nell");
cottage([530, 406, 610, 481], [568, 484], [568, 495], "mo");
cottage([739, 411, 813, 481], [774, 484], [774, 495], "gus");
cottage([816, 408, 896, 481], [855, 484], [855, 495], "tam");
// The south-facing doors sit against the wall. Approach these homes by their side yards.
cottage([359, 766, 433, 838], [442, 823], [447, 755], "ida");
cottage([460, 765, 540, 837], [452, 822], [447, 755], "bea");
cottage([692, 766, 767, 836], [684, 821], [681, 754], "wim");
cottage([792, 765, 865, 836], [879, 821], [880, 755], "odo", "fen");

house("Bakery", "🥖", "Buys wheat and corn for one gold each.", [455, 529, 529, 604]);
house("Tavern", "🍺", "A meal and a drink for two gold.", [732, 526, 817, 605]);
feature("Chapel", "⛪", "The oldest building in the village.", [[651, 429], [680, 395], [690, 391], [690, 368], [700, 368], [704, 393], [733, 428], [728, 478], [654, 478]]);
feature("Market stall", "🧺", "Buys vegetables for one gold each.", [[535, 572], [596, 553], [599, 603], [582, 621], [536, 625]]);
feature("Market stall", "🧺", "Produce from the southern fields.", [[484, 656], [538, 640], [547, 665], [542, 702], [488, 707]]);
feature("Storehouse", "📦", "The covered supply stall beside the well.", [[656, 531], [714, 543], [712, 595], [649, 584]]);
export const FOUNTAIN = feature("Well", "⛲", "Cool water in the middle of the square.", [
  [625, 576], [629, 576], [630, 579], [629, 584], [632, 581], [633, 582], [630, 587],
  [630, 589], [635, 590], [637, 593], [636, 598], [632, 601], [632, 603],
  [640, 604], [643, 607], [643, 610], [651, 614], [656, 619], [659, 625],
  [659, 645], [655, 650], [647, 655], [638, 658], [619, 658], [607, 655],
  [600, 651], [596, 646], [595, 627], [596, 623], [600, 617], [606, 613],
  [611, 611], [611, 607], [615, 604], [622, 603], [622, 601], [618, 599],
  [617, 594], [618, 592], [622, 589], [625, 589], [625, 584], [623, 581], [625, 581],
]);
feature("Old oak", "🌳", "A shady seat by the market.", [[398, 682], [401, 653], [417, 635], [443, 630], [466, 638], [480, 660], [477, 687], [449, 701], [447, 724], [429, 724], [433, 699], [411, 697]]);
house("Barn", "🌾", "Where the field workers keep their tools.", [260, 890, 360, 977]);
house("Fishing hut", "🎣", "On the far bank of the river.", [1138, 649, 1215, 732]);
feature("Woodcutters' camp", "⛺", "The camp at the end of the forest trail.", [[118, 222], [152, 173], [163, 174], [190, 227], [187, 241], [117, 251]]);
feature("Campfire", "🔥", "The woodcutters' fire.", rectangle([196, 223, 228, 259]));
feature("Old statue", "🗿", "A carved marker at the end of the eastern trail.", rectangle([1163, 1071, 1185, 1111]));
feature("Standing stone", "🗿", "A weathered stone by the fishing hut.", rectangle([1154, 751, 1181, 808]));
feature("Graveyard", "🪦", "Headstones beneath the northern trees.", rectangle([659, 265, 808, 329]), false);
feature("Bench", "🪑", "A bench overlooking the square.", rectangle([544, 515, 592, 550]));
feature("Bench", "🪑", "A quiet seat under the old oak.", rectangle([443, 705, 489, 730]));
export const POND_DUCKS = feature("Ducks", "🦆", "Swimming in the farm pond.", rectangle([110, 943, 169, 979]), false);

trail("path", [493, 628], [493, 609]);
trail("path", [773, 628], [773, 610]);
trail("path", [694, 495], [694, 484]);
trail("path", [385, 754], [405, 741], [454, 738]);
trail("path", [627, 715], [605, 728], [582, 732]);
area("grass", false, 598, 615, 653, 651); // stone basin
area("grass", false, 537, 574, 593, 620); // vendor counter
area("grass", false, 651, 550, 713, 583);
area("grass", false, 485, 665, 542, 704);

export const FIELDS: Record<string, Feature[]> = {};
function field(id: string, rect: Rect, cols: number, rows: number, items: ItemId[], access: readonly [Point, Point]) {
  const [l, t, r, b] = rect;
  const cropInfo: Record<ItemId, [string, string]> = {
    wheat: ["Wheat", "🌾"], cabbage: ["Cabbages", "🥬"], corn: ["Corn", "🌽"], pumpkin: ["Pumpkins", "🎃"],
    carrot: ["Carrots", "🥕"], mushroom: ["Mushrooms", "🍄"],
  };
  area("soil", false, l, t, r, b);
  // The fences are continuous in the painting. Tend these plants from the
  // adjoining verge; harvesting changes the plant at its painted location.
  trail("path", ...access);
  const crops: Feature[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const item = items[(x + y) % items.length];
    const [name, emoji] = cropInfo[item];
    const crop = feature(name, emoji, "Can be picked and sold.", rectangle([
      l + (r - l) * x / cols, t + (b - t) * y / rows, l + (r - l) * (x + 1) / cols, t + (b - t) * (y + 1) / rows,
    ]), false, item);
    const fraction = access[0][0] === access[1][0] ? (y + 0.5) / rows : (x + 0.5) / cols;
    crop.workTile = tileAtPixel(
      access[0][0] + fraction * (access[1][0] - access[0][0]),
      access[0][1] + fraction * (access[1][1] - access[0][1]),
    );
    crops.push(crop);
  }
  FIELDS[id] = crops;
}
field("wheatfield", [386, 909, 587, 985], 14, 4, ["wheat"], [[382, 879], [589, 879]]);
field("cabbagefield", [667, 909, 873, 989], 10, 4, ["cabbage"], [[666, 879], [875, 879]]);
field("cornfield", [381, 1040, 585, 1148], 14, 5, ["corn"], [[380, 1177], [585, 1177]]);
field("pumpkinpatch", [668, 1040, 873, 1147], 6, 4, ["pumpkin"], [[668, 1177], [873, 1177]]);
field("garden", [738, 668, 815, 718], 4, 3, ["carrot", "cabbage"], [[716, 667], [716, 717]]);
field("herbs", [416, 508, 482, 541], 4, 2, ["carrot", "cabbage"], [[415, 495], [481, 495]]);
FIELDS.garden.push(...FIELDS.herbs);
feature("Flower box", "🌷", "Flowers beside the market.", rectangle([510, 697, 574, 739]));
for (const [px, py] of [[160, 321], [154, 360], [175, 584], [1196, 1050]]) {
  feature("Mushrooms", "🍄", "Can be picked and eaten.", rectangle([px - 6, py - 6, px + 6, py + 6]), false, "mushroom");
}
