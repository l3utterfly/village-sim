/**
 * Points of interest: things the player drops on the map.
 *
 * Nobody knows of one when it appears. A villager learns of it by coming
 * within sight of it, or by being told about it and believing what they were
 * told. Only a villager who knows of it is offered it as somewhere to go.
 *
 * Once known, it is a place like any other: it has a name, a spot to stand and
 * a few words on what it is like, and those words go into the questions the
 * decision model is asked.
 */
import { PLACES } from "./places";
import type { Tile } from "./path";

export type PoiKind = {
  /** For the button that places one: "Fallen star". */
  label: string;
  emoji: string;
  /** How it reads in a sentence: "the fallen star". */
  name: string;
  /** What it is like there, as a sentence without its full stop. */
  feel: string;
  /**
   * From how many tiles away a villager sees it. Small things are only seen
   * from close by; big or bright ones from across a field.
   */
  sight: number;
  /** The news of it, plainly and then as an embellisher would put it. `where` is "near the lake". */
  news: (where: string) => [string, string];
  /**
   * What it does, beyond being somewhere new to see:
   * - "nothing": it only sits there.
   * - "treasure": the first villager to reach it takes the gold, and it is gone.
   * - "fortune": a villager with a coin may pay to have a fortune told. It leaves after a while.
   * - "prowls": it walks a round of nearby places, and frightens anyone who sees it.
   */
  does: "nothing" | "treasure" | "fortune" | "prowls";
  /**
   * Set for something frightening, to what it is in a sentence: "a wolf". The
   * sight of it adds fear, and a villager is asked whether they dare before it
   * is offered to them as somewhere to go.
   */
  frightening?: string;
};

/** How much gold is in the pot. */
export const POT_GOLD = 5;
/** What a fortune costs. */
export const FORTUNE_PRICE = 1;
/** How long the fortune-teller stays before packing up, in seconds. */
export const TENT_STAYS_SECONDS = 300;
/** How fast the wolf walks, in tiles per second, and how long it rests at each stop. */
export const WOLF_SPEED = 2.5;
export const WOLF_REST_SECONDS = 15;
/** How much fear the sight of the wolf adds, and how much for a brave villager. */
export const WOLF_FEAR = 60;
export const WOLF_FEAR_BRAVE = 30;
/** The wolf does not frighten the same villager again for this long, in seconds. */
export const WOLF_SCARE_SECONDS = 30;
/** How many places the wolf prowls between, besides where it was dropped. */
export const WOLF_STOPS = 3;

export const POI_KINDS = {
  star: {
    label: "Fallen star",
    emoji: "🌠",
    name: "the fallen star",
    feel: "A glowing rock in a scorched hollow, still warm",
    sight: 14,
    does: "nothing",
    news: (where) => [
      `A star has fallen ${where}.`,
      `A star as big as a house has fallen ${where} and is still burning.`,
    ],
  },
  campfire: {
    label: "Campfire",
    emoji: "🔥",
    name: "the abandoned campfire",
    feel: "A ring of stones with the embers still glowing, and nobody about",
    sight: 8,
    does: "nothing",
    news: (where) => [
      `Somebody has been camping ${where}.`,
      `A band of strangers is camped ${where}.`,
    ],
  },
  boot: {
    label: "Lost boot",
    emoji: "🥾",
    name: "the lost boot",
    feel: "A single muddy boot, far too big for anyone in the village",
    sight: 4,
    does: "nothing",
    news: (where) => [
      `There is a huge boot lying ${where}.`,
      `A giant has left a boot ${where}.`,
    ],
  },
  gold: {
    label: "Pot of gold",
    emoji: "💰",
    name: "the pot of gold",
    feel: "A clay pot half-buried in the ground, full of gold coins",
    sight: 4,
    does: "treasure",
    news: (where) => [
      `There is a pot of gold ${where}.`,
      `There is enough gold ${where} to buy the whole village.`,
    ],
  },
  tent: {
    label: "Fortune-teller",
    emoji: "🔮",
    name: "the fortune-teller's tent",
    feel: "A small striped tent with a lamp burning inside, where a stranger tells fortunes for a coin",
    sight: 8,
    does: "fortune",
    news: (where) => [
      `A fortune-teller has set up a tent ${where}.`,
      `A witch ${where} can tell anyone the day they will die.`,
    ],
  },
  wolf: {
    label: "Wolf",
    emoji: "🐺",
    name: "the wolf",
    feel: "A big grey wolf, watching from the long grass",
    sight: 8,
    does: "prowls",
    frightening: "a wolf",
    news: (where) => [
      `There is a wolf ${where}.`,
      `A pack of wolves is prowling ${where}.`,
    ],
  },
} satisfies Record<string, PoiKind>;

export type PoiKindId = keyof typeof POI_KINDS;

/** One point of interest on the map. */
export type Poi = {
  /** Also the id of its place, and the name of its option in a question. */
  id: string;
  kind: PoiKindId;
  emoji: string;
  name: string;
  /** Where it was dropped, and where a villager walks to in order to see it. */
  tile: Tile;
  /** Where it is right now, in tiles. Only the wolf strays from where it was dropped. */
  x: number;
  y: number;
  /** The tiles it still has to walk, next first. */
  route: Tile[];
  /** "near the lake": where it was dropped. */
  where: string;
  sight: number;
  /** The news of it, which anyone who sees it learns. */
  rumourId: string;
  does: PoiKind["does"];
  /** What it is in a sentence ("a wolf") if it is frightening, or null. */
  frightening: string | null;
  /**
   * Why it is no longer there ("was taken by Pip", "has packed up and left"),
   * or null while it is. Villagers who know of it are not told: they find out
   * by walking there and finding nothing.
   */
  gone: string | null;
  /** When it leaves of its own accord (a `performance.now()` time), if it does. */
  leavesAt: number | null;
  /** The round it walks, as tiles, and the names of the places on it. Empty unless it prowls. */
  patrol: Tile[];
  patrolNames: string[];
  /** Which stop of the round it goes to next, and until when it rests where it is. */
  nextStop: number;
  restsUntil: number;
};

/** How a villager came to know of a point of interest. */
export type Knowing = {
  how: "saw" | "heard";
  /** Who told them, by id, or null if they saw it themselves. */
  from: string | null;
  at: number;
};

/** Where a tile is, by the nearest built-in place: "at the well", "near the lake". */
export function nearWords(tile: Tile): string {
  let nearest = PLACES[0];
  let best = Infinity;
  for (const place of PLACES) {
    const distance = Math.hypot(place.tile.x - tile.x, place.tile.y - tile.y);
    if (distance < best) {
      best = distance;
      nearest = place;
    }
  }
  return `${best <= 2 ? "at" : best <= 14 ? "near" : "out beyond"} ${nearest.name}`;
}
