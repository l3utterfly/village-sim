/**
 * What villagers think of each other, and the news that passes between them.
 *
 * Code keeps the scores and the records. Every decision about them (whom to
 * seek out, whether to stop and talk, which news to tell, how to tell it,
 * whether to believe it) is put to the model, with the opinion in words.
 */

// --- Opinions ---------------------------------------------------------------

/** From -2 (cannot stand) to +2 (trusts). Someone not listed is at 0. */
export type Opinions = Record<string, number>;

const OPINION_LIMIT = 2;

export function opinionOf(opinions: Opinions, id: string): number {
  return opinions[id] ?? 0;
}

/** Move an opinion by `by`, keeping it within its limits. */
export function shiftOpinion(opinions: Opinions, id: string, by: number): void {
  opinions[id] = Math.min(OPINION_LIMIT, Math.max(-OPINION_LIMIT, opinionOf(opinions, id) + by));
}

/** An opinion as a verb phrase: "Pip {likes} Mo". */
export function opinionWords(score: number): string {
  if (score <= -1.5) return "cannot stand";
  if (score <= -0.5) return "dislikes";
  if (score < 0.5) return "hardly knows";
  if (score < 1.5) return "likes";
  return "trusts";
}

// --- Rumours ----------------------------------------------------------------

/** A piece of news about something that happened. */
export type Rumour = {
  id: string;
  /**
   * How it is told, plainest first. A teller who embellishes uses the next one
   * along, so a rumour with one text cannot be embellished.
   */
  texts: string[];
  /** The villager it is about, by id, or null. */
  subject: string | null;
  /** Whether it makes its subject look bad (-1), good (1) or neither (0). */
  tone: -1 | 0 | 1;
  /**
   * The point of interest it tells of, by id, if any. A villager who believes
   * such a rumour knows of the place from then on.
   */
  poi?: string;
  /** A timestamp. */
  at: number;
};

/** One villager's copy of a rumour. */
export type Heard = {
  rumourId: string;
  /** Who told them, by id, or null if they saw it themselves. */
  from: string | null;
  /** Which of the rumour's texts they heard: 0 is the plain one. */
  level: number;
  believed: boolean;
  at: number;
};

/** One time a rumour was passed on, kept so its spread can be traced. */
export type Telling = {
  rumourId: string;
  from: string;
  to: string;
  level: number;
  believed: boolean;
  at: number;
};

/** How many rumours a villager keeps in mind. Older ones are forgotten. */
export const MAX_RUMOURS = 6;
/** How much a believed rumour moves the listener's opinion of its subject, before embellishment. */
export const RUMOUR_WEIGHT = 0.5;

/**
 * A villager's rumours with one more added, newest first. A rumour they have
 * already heard is left as it was, and the oldest are forgotten.
 */
export function remember(known: Heard[], heard: Heard): Heard[] {
  if (known.some((h) => h.rumourId === heard.rumourId)) return known;
  return [heard, ...known].slice(0, MAX_RUMOURS);
}

/** The text of a rumour as one villager heard it. */
export function rumourText(rumour: Rumour, level: number): string {
  return rumour.texts[Math.min(level, rumour.texts.length - 1)];
}

// --- Things worth talking about ---------------------------------------------

export type EventKind = "fright" | "work" | "rich" | "death" | "treasure" | "bold";

/** How an event is told: plainly, and then as an embellisher would put it. */
export function eventRumour(
  kind: EventKind,
  name: string,
  detail: string,
): Pick<Rumour, "texts" | "tone"> {
  switch (kind) {
    case "fright":
      return {
        texts: [
          `${name} hurried away from ${detail}, looking uneasy.`,
          `${name} ran screaming from ${detail}.`,
        ],
        tone: -1,
      };
    case "work":
      return {
        texts: [
          `${name} has been hard at work picking ${detail}.`,
          `${name} works harder than anyone in the village.`,
        ],
        tone: 1,
      };
    case "rich":
      return {
        texts: [`${name} has a full purse of gold.`, `${name} is the richest in the village.`],
        tone: 0,
      };
    case "death":
      return { texts: [`${name} starved to death ${detail}.`], tone: 0 };
    case "treasure":
      return {
        texts: [
          `${name} found a pot of gold ${detail} and took it home.`,
          `${name} dug up a fortune ${detail} and has told nobody.`,
        ],
        tone: 0,
      };
    case "bold":
      return {
        texts: [
          `${name} went right up to the wolf ${detail}.`,
          `${name} chased the wolf off single-handed.`,
        ],
        tone: 1,
      };
  }
}
