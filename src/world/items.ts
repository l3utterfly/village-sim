/**
 * The things a villager can carry.
 *
 * Crops are picked in the fields and sold; they cannot be eaten. Mushrooms are
 * picked in the woods and eaten; they cannot be sold. Prices are fixed.
 */

export type ItemId = "wheat" | "corn" | "cabbage" | "carrot" | "pumpkin" | "mushroom";

export type Item = {
  /** "a carrot" */
  one: string;
  /** "carrots" */
  many: string;
  emoji: string;
  /** The place that buys it, by id, or null if nobody does. */
  buyer: string | null;
  /** How much hunger eating one takes away, or 0 if it cannot be eaten. */
  food: number;
};

export const ITEMS: Record<ItemId, Item> = {
  wheat: { one: "a sheaf of wheat", many: "wheat", emoji: "🌾", buyer: "bakery", food: 0 },
  corn: { one: "an ear of corn", many: "corn", emoji: "🌽", buyer: "bakery", food: 0 },
  cabbage: { one: "a cabbage", many: "cabbages", emoji: "🥬", buyer: "market", food: 0 },
  carrot: { one: "a carrot", many: "carrots", emoji: "🥕", buyer: "market", food: 0 },
  pumpkin: { one: "a pumpkin", many: "pumpkins", emoji: "🎃", buyer: "market", food: 0 },
  mushroom: { one: "a mushroom", many: "mushrooms", emoji: "🍄", buyer: null, food: 30 },
};

/** What a shop pays for anything it buys, in gold. */
export const SELL_PRICE = 1;
/** What a meal and a drink cost at the tavern, in gold. */
export const MEAL_PRICE = 2;
/** How much hunger a tavern meal takes away. */
export const MEAL_FOOD = 85;
/** How many things a villager can carry at once. */
export const POCKET_SIZE = 4;

/**
 * Crops take half an hour to grow back, so the fields near the village are
 * soon picked bare and villagers have to go further out for more.
 */
const CROP_REGROW_SECONDS = 30 * 60;

/** How long a picked crop or mushroom takes to grow back, in seconds. */
export const REGROW_SECONDS: Record<ItemId, number> = {
  wheat: CROP_REGROW_SECONDS,
  corn: CROP_REGROW_SECONDS,
  cabbage: CROP_REGROW_SECONDS,
  carrot: CROP_REGROW_SECONDS,
  pumpkin: CROP_REGROW_SECONDS,
  mushroom: 120,
};

/** "carrots", "carrots and wheat", "carrots, wheat and mushrooms": the kinds, without counts. */
export function kindsInWords(items: readonly ItemId[]): string {
  const kinds = [...new Set(items)].map((id) => ITEMS[id].many);
  if (kinds.length <= 1) return kinds[0] ?? "nothing";
  return `${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}`;
}
