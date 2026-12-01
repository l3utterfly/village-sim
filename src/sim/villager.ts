/**
 * A villager: who they are, where they are, and what is on their mind.
 *
 * It is plain data. The simulation moves the body, and the villager's own
 * decision loop (`brain.ts`) changes the mind.
 */
import type { ItemId } from "../world/items";
import type { Tile } from "../world/path";
import type { Knowing } from "../world/poi";
import type { Heard, Opinions } from "./gossip";
import type { Need, Needs } from "./needs";

/** What a villager is doing right now. */
export type Activity =
  | { kind: "idle" }
  /** Waiting on the decision model. `about` is the question in a few words. */
  | { kind: "thinking"; about: string }
  /** Walking to a place, by its id. */
  | { kind: "walking"; to: string }
  /** Walking over to another villager, by name, to talk to them. */
  | { kind: "seeking"; who: string }
  /** Spending time where they are. */
  | { kind: "lingering"; doing: string; emoji: string }
  /** Asleep at home until `wakesAt` (a `performance.now()` time). No decisions are made. */
  | { kind: "sleeping"; wakesAt: number }
  /** A decision failed; they will try again shortly. */
  | { kind: "stuck"; why: string };

/** How a place struck a villager the last time they were there. */
/** "empty" is for somewhere they were told of and found nothing at. */
export type Impression = "interesting" | "restful" | "uneasy" | "empty";

/** What a villager remembers about one place. */
export type PlaceMemory = {
  visits: number;
  /** The villager's stop count when they were last there. */
  lastStop: number;
  impression: Impression;
};

/** One answer from the decision model, kept so it can be shown. */
export type Thought = {
  id: number;
  /** When it was answered, as a timestamp. */
  at: number;
  /** The question in a few words: "Where next?". */
  about: string;
  /** The state line the model was given. */
  state: string;
  /** The question it was asked. */
  question: string;
  options: { key: string; text: string; probability: number }[];
  /** The option the villager went with. */
  picked: string;
  /** How long the answer took, queueing included. */
  ms: number;
  /** Whether it was remembered from an identical earlier question, not asked afresh. */
  remembered: boolean;
};

export type Villager = {
  // --- Who they are ---
  id: string;
  name: string;
  emoji: string;
  /** Personality, in words the decision model reads: "curious", "timid". */
  traits: string[];
  /** The tile outside their front door. */
  home: Tile;

  // --- Body ---
  /** Position in tiles. Fractional while walking. */
  x: number;
  y: number;
  /** The tiles still to walk, next first. */
  route: Tile[];

  // --- Needs ---
  /** Five meters from 0 to 100, where higher is worse. They move with time. */
  needs: Needs;
  /** Needs the villager has decided to put up with, and until when (a `performance.now()` time). */
  putOff: Partial<Record<Need, number>>;

  // --- Belongings ---
  /** Gold coins. */
  gold: number;
  /** What they are carrying, one entry per thing, up to `POCKET_SIZE`. */
  pockets: ItemId[];

  // --- Other people ---
  /** What they think of each other villager, by id, from -2 to +2. */
  opinions: Opinions;
  /** The news they have seen or heard, newest first. */
  rumours: Heard[];
  /** Who they are talking with right now, if anyone. It shows instead of their activity. */
  chattingWith: { id: string; name: string } | null;
  /** Who they last had a chat with, by id. They look for someone else next time. */
  lastChat: string | null;

  // --- Mind ---
  activity: Activity;
  /** The place they are standing at ("home" included), or null when between places. */
  at: string | null;
  /** How many places they have arrived at. Their clock for "recently". */
  stops: number;
  /** The last few places they stopped at, newest last. */
  trail: string[];
  /** What they remember of each place, by place id. */
  memory: Record<string, PlaceMemory>;
  /**
   * The points of interest they know of, by id, and how they came to. They
   * are only offered one of these as somewhere to go if it is listed here.
   * Unlike news, this is not forgotten.
   */
  knows: Record<string, Knowing>;
  /**
   * Whether they dare go to each frightening point of interest they know of,
   * by id. The model is asked once, and the answer is kept.
   */
  dares: Record<string, boolean>;
  /** Their recent decisions, newest first. */
  thoughts: Thought[];
  /** How many decisions they have made in all, and the time those took in total. */
  decisions: number;
  decisionMs: number;
};

/** How many thoughts a villager keeps. */
export const MAX_THOUGHTS = 12;

export function createVillager(
  who: Pick<Villager, "id" | "name" | "emoji" | "traits" | "home"> & {
    needs?: Partial<Needs>;
    gold?: number;
  },
): Villager {
  return {
    ...who,
    needs: { hunger: 0, tiredness: 0, boredom: 0, loneliness: 0, fear: 0, ...who.needs },
    putOff: {},
    gold: who.gold ?? 0,
    pockets: [],
    opinions: {},
    rumours: [],
    chattingWith: null,
    lastChat: null,
    x: who.home.x,
    y: who.home.y,
    route: [],
    activity: { kind: "idle" },
    at: "home",
    stops: 0,
    trail: [],
    memory: {},
    knows: {},
    dares: {},
    thoughts: [],
    decisions: 0,
    decisionMs: 0,
  };
}

/** "curious and timid", "brave, loud and lazy". */
export function traitWords(villager: Villager): string {
  const traits = villager.traits;
  if (traits.length <= 1) return traits[0] ?? "ordinary";
  return `${traits.slice(0, -1).join(", ")} and ${traits[traits.length - 1]}`;
}
