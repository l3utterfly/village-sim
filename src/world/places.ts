/**
 * The places a villager can know about and walk to.
 *
 * A place is a name, a spot to stand, and a few words on what it is like
 * there. Those words go into the questions the decision model is asked, so they
 * are written plainly and say what a villager would notice.
 *
 * Some places also do something: a field or a stretch of woods has things to
 * pick, and a shop buys certain items.
 */
import { ITEMS, kindsInWords, type ItemId } from "./items.ts";
import { FEATURES, FIELDS, tileAtPixel, type Feature } from "./map.ts";
import { findPath, nearestWalkable, type Tile } from "./path.ts";

export type Place = {
  id: string;
  /** How it reads in a sentence: "the bakery". */
  name: string;
  /** What it is like there, as a sentence without its full stop. */
  feel: string;
  /** Where a villager stands when they are there. */
  tile: Tile;
  /** Whether there are people about, for a villager who wants company. */
  social?: boolean;
  /** The crops or mushrooms that can be picked here. Empty for most places. */
  harvest: Feature[];
  /** What grows here, in words: "carrots and cabbages". */
  grows: string;
  /** Whether what grows here is picked to sell (crops) or to eat (mushrooms). */
  growsFood: boolean;
};

type Extra = {
  social?: boolean;
  /** Woods: every mushroom within this many tiles belongs to this place. */
  mushroomsWithin?: number;
};

function place(
  id: string,
  name: string,
  feel: string,
  x: number,
  y: number,
  extra: Extra = {},
): Place {
  // The tile asked for may have a tree or a prop on it, so stand as near as possible.
  const tile = nearestWalkable(tileAtPixel(x, y));

  let harvest: Feature[] = FIELDS[id] ?? [];
  if (extra.mushroomsWithin) {
    const reach = extra.mushroomsWithin;
    harvest = FEATURES.filter(
      (f) =>
        f.item === "mushroom" &&
        Math.hypot(f.x - tile.x, f.y - tile.y) <= reach &&
        // Many mushrooms are shut in by trees; keep the ones that can be walked to.
        findPath(tile, { x: f.x, y: f.y }) !== null,
    );
  }
  const kinds = harvest.map((f) => f.item as ItemId);

  return {
    id,
    name,
    feel,
    tile,
    social: extra.social,
    harvest,
    grows: kindsInWords(kinds),
    growsFood: kinds.some((kind) => ITEMS[kind].food > 0),
  };
}

export const PLACES: Place[] = [
  place("square", "the village square", "Open and busy, the middle of the village", 579, 678, { social: true }),
  place("well", "the well", "Cool stone and the sound of water", 627, 675),
  place("bakery", "the bakery", "Warm, and it smells of fresh bread", 493, 609, { social: true }),
  place("tavern", "the tavern", "Loud and crowded, full of talk and laughter", 773, 610, { social: true }),
  place("market", "the market stall", "Baskets of vegetables and a crowd of shoppers", 570, 636, { social: true }),
  place("chapel", "the chapel", "Silent, old and solemn", 694, 484),
  place("storehouse", "the supply stall", "Sacks and tools under a canvas awning", 684, 600),
  place("oak", "the old oak", "A huge shady tree, a peaceful place to sit", 454, 738),
  place("duckpond", "the duck pond", "Small and calm, with ducks paddling about", 257, 988),
  place("garden", "the kitchen garden", "Neat rows of vegetables and sunflowers", 716, 690),
  place("graveyard", "the graveyard", "Quiet outside the north wall", 735, 322),
  place("orchard", "the fruit trees", "Fruit trees beside the southern fields", 899, 1193),
  place("bridge", "the bridge", "Planks over the fast, deep river", 1050, 628),
  place("hut", "the fishing hut", "A lonely hut across the river", 1176, 737),
  place("wheatfield", "the wheat field", "Tall golden wheat, south of the walls", 487, 879),
  place("cabbagefield", "the cabbage field", "Rows of fat green cabbages", 766, 879),
  place("cornfield", "the corn field", "Corn taller than a villager", 479, 1177),
  place("pumpkinpatch", "the pumpkin patch", "Big orange pumpkins", 766, 1177),
  place("barn", "the barn", "Smells of hay, and is quiet in the day", 309, 982),
  place("lake", "the lakeshore", "Still water with ducks near the farm", 257, 988),
  place("forestroad", "the forest road", "The road into the dark western woods", 156, 593, { mushroomsWithin: 14 }),
  place("camp", "the woodcutters' camp", "Deep in the western woods", 162, 258, { mushroomsWithin: 12 }),
  place("mountains", "the foot of the mountains", "Steep, rocky and windy country", 829, 153),
  place("statue", "the old statue", "A carved stone at the end of the trail", 1185, 1094, { mushroomsWithin: 12 }),
];

const BY_ID = new Map(PLACES.map((p) => [p.id, p]));

/**
 * Places added while the village runs: the points of interest the player
 * drops. They are not in `PLACES`, which every villager knows; who knows of an
 * added place is kept on each villager.
 */
const ADDED = new Map<string, Place>();

/** Add a place with nothing to pick and nobody about. */
export function addPlace(id: string, name: string, feel: string, tile: Tile): Place {
  const added: Place = { id, name, feel, tile, harvest: [], grows: "", growsFood: false };
  ADDED.set(id, added);
  return added;
}

/** Forget every added place, for a fresh start. */
export function clearAddedPlaces(): void {
  ADDED.clear();
}

/** A place by its id, built-in or added, or null if there is none. */
export function findPlace(id: string): Place | null {
  return BY_ID.get(id) ?? ADDED.get(id) ?? null;
}

export function placeById(id: string): Place {
  const found = findPlace(id);
  if (!found) throw new Error(`Unknown place "${id}"`);
  return found;
}

if (import.meta.env?.DEV) {
  // Every place must be reachable on foot from the village square.
  const square = PLACES[0].tile;
  for (const p of PLACES) {
    if (!findPath(square, p.tile)) console.error(`No way to walk to ${p.name}`);
  }
  // Every buyer named by an item must be a place.
  for (const item of Object.values(ITEMS)) {
    if (item.buyer && !BY_ID.has(item.buyer)) console.error(`No place "${item.buyer}" to sell to`);
  }
}
