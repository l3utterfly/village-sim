/**
 * A villager's needs: five meters from 0 to 100, where higher is worse.
 *
 * Code keeps the numbers and moves them with time. The decision model never
 * sees a number: a meter is put into words by the band it is in ("a bit
 * hungry", "very hungry"), and a need in the lowest band is not mentioned.
 */

export const NEEDS = ["hunger", "tiredness", "boredom", "loneliness", "fear"] as const;
export type Need = (typeof NEEDS)[number];
export type Needs = Record<Need, number>;

/** 0 is fine, 1 is "a bit", 2 is "very", 3 is "desperately". */
export type Band = 0 | 1 | 2 | 3;

/** Where each band above "fine" starts. */
const BAND_STARTS = [35, 60, 85] as const;

export const NEED_LABEL: Record<Need, string> = {
  hunger: "Hunger",
  tiredness: "Tiredness",
  boredom: "Boredom",
  loneliness: "Loneliness",
  fear: "Fear",
};

/** How a villager in each band above "fine" is described. */
const FEELING: Record<Need, [string, string, string]> = {
  hunger: ["a bit hungry", "very hungry", "desperately hungry"],
  tiredness: ["a bit tired", "very tired", "exhausted"],
  boredom: ["a bit bored", "very bored", "desperately bored"],
  loneliness: ["a bit lonely", "very lonely", "desperately lonely"],
  fear: ["a bit uneasy", "frightened", "terrified"],
};

/**
 * How fast each meter moves on its own, in points per second. Fear is the odd
 * one out: it only rises when something happens, and fades by itself.
 */
const DRIFT: Record<Need, number> = {
  hunger: 0.3,
  tiredness: 0.2,
  boredom: 0.55,
  loneliness: 0.25,
  fear: -1.2,
};
/** Walking is tiring: extra tiredness per second on the move. */
const WALKING_TIREDNESS = 0.12;
/** A sleeper gets hungry at this share of the usual rate. */
const ASLEEP_HUNGER = 0.5;

/** How long a night's sleep lasts, in seconds. */
export const SLEEP_SECONDS = 60;
/** A sleeper this hungry wakes up early to eat. */
export const WAKING_HUNGER = BAND_STARTS[2];

const clamp = (value: number) => Math.min(100, Math.max(0, value));

export function band(value: number): Band {
  if (value >= BAND_STARTS[2]) return 3;
  if (value >= BAND_STARTS[1]) return 2;
  if (value >= BAND_STARTS[0]) return 1;
  return 0;
}

/** "very hungry", or null when the need is not worth mentioning. */
export function feeling(need: Need, value: number): string | null {
  const b = band(value);
  return b === 0 ? null : FEELING[need][b - 1];
}

/** The band as a word on its own, for the interface. */
export function bandWord(value: number): string {
  return ["fine", "a bit", "very", "extreme"][band(value)];
}

/**
 * Let `seconds` of time pass. `doing` says what the villager is up to, which
 * changes how the meters move:
 *
 * - walking adds tiredness;
 * - asleep, hunger rises at half speed, fear still fades, and nothing else
 *   moves. Tiredness is taken away by the sleep itself, not here.
 */
export function drift(needs: Needs, seconds: number, doing: "walking" | "asleep" | "other"): void {
  if (doing === "asleep") {
    needs.hunger = clamp(needs.hunger + DRIFT.hunger * ASLEEP_HUNGER * seconds);
    needs.fear = clamp(needs.fear + DRIFT.fear * seconds);
    return;
  }
  for (const need of NEEDS) needs[need] = clamp(needs[need] + DRIFT[need] * seconds);
  if (doing === "walking") needs.tiredness = clamp(needs.tiredness + WALKING_TIREDNESS * seconds);
}

/** A villager whose hunger reaches the top of the meter starves. */
export function hasStarved(needs: Needs): boolean {
  return needs.hunger >= 100;
}

/** At full tiredness a villager walks this much slower. */
const MAX_TIRED_SLOWDOWN = 0.5;

/**
 * How fast a villager walks for how tired they are, as a share of full speed:
 * 1 when rested, falling evenly to 0.5 when tiredness is at 100.
 */
export function walkingPace(needs: Needs): number {
  return 1 - MAX_TIRED_SLOWDOWN * (needs.tiredness / 100);
}

/** Lower a need by `amount`, or raise it with a negative amount. */
export function ease(needs: Needs, need: Need, amount: number): void {
  needs[need] = clamp(needs[need] - amount);
}
