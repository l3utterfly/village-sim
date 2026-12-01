/**
 * A villager's own decision loop.
 *
 * Each round starts from the villager's needs and is a short chain of small
 * questions to the decision model:
 *
 *   1. What matters most?   Asked only when two or more needs are equally bad.
 *   2. What to do about it? A choice of two to four responses to that one need.
 *   3. What here?           Asked on arriving somewhere while exploring.
 *
 * Code does everything else: it keeps the meters, decides which responses are
 * possible, measures distances and puts them into words, finds the way and
 * walks it. The model only ever judges between options spelled out for it.
 *
 * Nothing here is left to chance. The villager always goes with the option the
 * model rates highest, so the same situation always gives the same choice, and
 * variety comes from the situation: what is put into the state line and which
 * options are on offer.
 *
 * How bad a need is, is also code's business. In testing the model answered
 * much the same for "a bit hungry" as for "desperately hungry", so it is never
 * asked to weigh one level against another: the worst need goes first, and
 * putting up with a need is only on offer while that need is mild.
 */
import { ask } from "../decide";
import {
  ITEMS,
  MEAL_FOOD,
  MEAL_PRICE,
  POCKET_SIZE,
  SELL_PRICE,
  kindsInWords,
  type ItemId,
} from "../world/items";
import type { Feature } from "../world/map";
import { findPath, type Tile } from "../world/path";
import { PLACES, findPlace, placeById, type Place } from "../world/places";
import { FORTUNE_PRICE, POT_GOLD, nearWords, type Poi } from "../world/poi";
import {
  RUMOUR_WEIGHT,
  opinionOf,
  opinionWords,
  remember,
  rumourText,
  shiftOpinion,
  type EventKind,
  type Rumour,
  type Telling,
} from "./gossip";
import {
  NEEDS,
  SLEEP_SECONDS,
  WAKING_HUNGER,
  band,
  ease,
  feeling,
  type Need,
} from "./needs";
import {
  MAX_THOUGHTS,
  traitWords,
  type Impression,
  type Thought,
  type Villager,
} from "./villager";

/** What the simulation lets a villager's loop do. */
export type Body = {
  /** Say that the villager changed, so the interface redraws. */
  changed: () => void;
  /** Walk to a tile. Resolves true on arriving, false when there is no way there. */
  walkTo: (tile: Tile) => Promise<boolean>;
  /** Let time pass. Ends early if the simulation stops. */
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Of these crops or mushrooms, the ones that are there to be picked right now. */
  ripe: (features: Feature[]) => Feature[];
  /** Pick one. False if it has already gone. */
  pick: (feature: Feature) => boolean;
  /** The other living villagers. */
  others: () => Villager[];
  isAlive: (other: Villager) => boolean;
  /** Make another villager stand still, and let them go again. */
  hold: (other: Villager) => void;
  release: (other: Villager) => void;
  /** Say that something worth talking about just happened to this villager. */
  happened: (kind: EventKind, detail: string) => void;
  rumour: (id: string) => Rumour | null;
  /** A point of interest by its id, or null if the id is an ordinary place. */
  poi: (id: string) => Poi | null;
  /** Take what a point of interest holds, so that it is gone. False if someone got there first. */
  takePoi: (id: string) => boolean;
  /** Record that a rumour was passed on. */
  told: (telling: Telling) => void;
};

/** Everything a step of the loop needs. */
type Turn = { villager: Villager; body: Body; signal: AbortSignal };

/** A villager is not offered a place they stopped at this recently. */
const RECENT_STOPS = 3;
/** After this many stops away, going home is offered to a bored villager. */
const HOMESICK_AFTER_STOPS = 3;
/** How long a need that was put up with stays out of mind. */
const PUT_OFF_MS = 30_000;
/** How long a villager with nothing pressing stays content before looking again. */
const CONTENT_MS = 3000;
/** How long to wait before asking again when a decision fails. */
const RETRY_MS = 3000;
/** How long picking one crop or mushroom takes. */
const PICK_MS = 900;
/** Within this many tiles, two villagers have seen each other and one waits for the other. */
const HAIL_TILES = 12;
/** How many times a villager walks towards someone who keeps moving before giving up. */
const APPROACHES = 3;
/** How long a chat lasts once the news has been told. */
const CHAT_MS = 2000;
/** Villagers within this many tiles of each other are in the same place. */
const NEARBY_TILES = 4;
/** How many places a bored villager is offered to go to. */
const PLACES_OFFERED = 6;
/** How much boredom goes when a villager sees a place for the first time. */
const NEW_PLACE_BOREDOM = 55;
/** How much tiredness goes when a villager sits down to rest at a place. A sleep at home takes it all. */
const REST_TIREDNESS = 15;
/** How much less a villager thinks of someone whose news sent them to find nothing. */
const FOOLS_ERRAND = 0.5;
/** How much boredom goes when a villager is told news they had not heard. */
const NEWS_BOREDOM = 40;
/** A villager with this much gold after a sale is worth gossiping about. */
const RICH_GOLD = 6;

let nextThoughtId = 1;

// --- Putting the world into words -------------------------------------------

const here = (villager: Villager): Tile => ({
  x: Math.round(villager.x),
  y: Math.round(villager.y),
});

/** How far a walk is, by the number of tiles in it. */
function distanceWords(steps: number): string {
  if (steps === 0) return "Right here";
  if (steps <= 10) return "A few steps away";
  if (steps <= 28) return "A short walk away";
  if (steps <= 60) return "A long walk away";
  return "Very far away";
}

/** How far it is to walk to a tile, in words, or null when there is no way there. */
function howFar(villager: Villager, tile: Tile): string | null {
  const route = findPath(here(villager), tile);
  return route ? distanceWords(route.length) : null;
}

/** What the villager remembers of a place, as a sentence. */
function memoryWords(villager: Villager, place: Place): string {
  const memory = villager.memory[place.id];
  if (!memory) return `${villager.name} has never been there.`;
  const felt: Record<Impression, string> = {
    interesting: "found it interesting",
    restful: "felt at ease there",
    uneasy: "felt uneasy there",
    empty: "found nothing there",
  };
  return `${villager.name} has been there before and ${felt[memory.impression]}.`;
}

function whereabouts(villager: Villager): string {
  if (villager.at === "home") return `${villager.name} is at home.`;
  if (villager.at) return `${villager.name} is at ${placeById(villager.at).name}.`;
  return `${villager.name} is out walking.`;
}

const personality = (villager: Villager) => `${villager.name} is ${traitWords(villager)}.`;

/** What the villager can afford, without saying how many coins. */
function purseWords(villager: Villager): string {
  if (villager.gold >= MEAL_PRICE) return `${villager.name} has enough gold for a meal.`;
  if (villager.gold > 0) return `${villager.name} has a little gold, not enough for a meal.`;
  return `${villager.name} has no gold.`;
}

/** What the villager is carrying, by kind. */
function pocketWords(villager: Villager): string {
  return villager.pockets.length === 0
    ? `${villager.name} is carrying nothing.`
    : `${villager.name} is carrying ${kindsInWords(villager.pockets)}.`;
}

/** The carried things that some shop buys. */
const goods = (villager: Villager): ItemId[] =>
  villager.pockets.filter((item) => ITEMS[item].buyer !== null);

const hasRoom = (villager: Villager) => villager.pockets.length < POCKET_SIZE;

/** Places nearest first, as the crow flies. */
function nearest(villager: Villager, places: Place[]): Place[] {
  const from = here(villager);
  const crow = (place: Place) => Math.hypot(place.tile.x - from.x, place.tile.y - from.y);
  return [...places].sort((a, b) => crow(a) - crow(b));
}

// --- Asking -----------------------------------------------------------------

/** Keep an answer on the villager, so it can be shown. */
function remember_(
  villager: Villager,
  body: Body,
  thought: Omit<Thought, "id" | "at">,
): void {
  villager.thoughts = [{ ...thought, id: nextThoughtId++, at: Date.now() }, ...villager.thoughts].slice(
    0,
    MAX_THOUGHTS,
  );
  villager.decisions++;
  villager.decisionMs += thought.ms;
  body.changed();
}

/**
 * Ask a villager one choice question and return the option they go with: the
 * one the model rates highest. The answer is kept in their thoughts.
 */
async function choose(
  { villager: self, body, signal }: Turn,
  about: string,
  state: string,
  question: string,
  options: Record<string, string>,
  /** Who is deciding. In a chat, one loop asks for both villagers. */
  villager: Villager = self,
): Promise<string> {
  // Someone in a chat stays shown as chatting while they think.
  if (!villager.chattingWith) villager.activity = { kind: "thinking", about };
  body.changed();

  const { answer, ms, remembered } = await ask(
    state,
    { type: "choice", instructions: question, criteria: options },
    signal,
  );
  signal.throwIfAborted();

  remember_(villager, body, {
    about,
    state,
    question,
    options: Object.entries(options).map(([key, text]) => ({
      key,
      text,
      probability: answer.probabilities[key] ?? 0,
    })),
    picked: answer.choice,
    ms,
    remembered,
  });
  return answer.choice;
}

/**
 * Ask a villager one yes/no question. It is yes when the model rates yes at
 * least as likely as no. The answer is kept in their thoughts.
 */
async function judge(
  { villager: self, body, signal }: Turn,
  about: string,
  state: string,
  question: string,
  yes: string,
  no: string,
  villager: Villager = self,
): Promise<boolean> {
  if (!villager.chattingWith) villager.activity = { kind: "thinking", about };
  body.changed();

  const { answer, ms, remembered } = await ask(
    state,
    { type: "noul", instructions: question, criteria: { true: yes, false: no } },
    signal,
  );
  signal.throwIfAborted();

  const isYes = answer.noul >= 0.5;
  remember_(villager, body, {
    about,
    state,
    question,
    options: [
      { key: "yes", text: yes, probability: answer.noul },
      { key: "no", text: no, probability: 1 - answer.noul },
    ],
    picked: isYes ? "yes" : "no",
    ms,
    remembered,
  });
  return isYes;
}

// --- Acting -----------------------------------------------------------------

/** Walk to a place (or "home"). Resolves false when there is no way there. */
async function travel({ villager, body, signal }: Turn, key: string, tile: Tile): Promise<boolean> {
  if (villager.at === key) return true;
  villager.at = null;
  villager.activity = { kind: "walking", to: key };
  body.changed();
  const arrived = await body.walkTo(tile);
  signal.throwIfAborted();
  if (!arrived) return false;
  villager.at = key;
  villager.stops++;
  villager.trail = [...villager.trail, key].slice(-6);
  return true;
}

/** Spend a while doing something on the spot. */
async function spend(
  { villager, body, signal }: Turn,
  doing: string,
  emoji: string,
  ms: number,
): Promise<void> {
  villager.activity = { kind: "lingering", doing, emoji };
  body.changed();
  await body.wait(ms, signal);
  signal.throwIfAborted();
}

/** Decide to live with a need for now, so it is not asked about again straight away. */
function putOff(villager: Villager, need: Need): void {
  villager.putOff[need] = performance.now() + PUT_OFF_MS;
}

/** A need can only be put up with while it is mild ("a bit"). */
const isMild = (villager: Villager, need: Need) => band(villager.needs[need]) <= 1;

/**
 * One way of answering a need: the words the model reads, and what happens if
 * the villager goes with it.
 */
type Response = { key: string; text: string; run: () => Promise<void> };

/**
 * Ask which response to a need the villager takes, and carry it out. With only
 * one response possible there is nothing to ask, so it is simply done.
 */
async function respond(
  turn: Turn,
  need: Need,
  about: string,
  question: string,
  responses: Response[],
  /** More of the situation that bears on this need, as sentences. */
  alsoTrue = "",
  /** What the villager is after, to finish "Pip is a bit bored and …". */
  wanting = "",
): Promise<void> {
  const { villager } = turn;
  if (responses.length === 0) return putOff(villager, need);
  if (responses.length === 1) return responses[0].run();
  const state = [
    `${villager.name} is ${feeling(need, villager.needs[need]) ?? "fine"}${wanting ? ` and ${wanting}` : ""}.`,
    whereabouts(villager),
    alsoTrue,
  ]
    .filter(Boolean)
    .join(" ");
  const picked = await choose(
    turn,
    about,
    state,
    `${personality(villager)} ${question}`,
    Object.fromEntries(responses.map((response) => [response.key, response.text])),
  );
  await (responses.find((response) => response.key === picked) ?? responses[0]).run();
}

// --- Earning and spending --------------------------------------------------

/** The nearest place with something to pick right now: crops to sell, or mushrooms to eat. */
function nearestHarvest({ villager, body }: Turn, food: boolean): Place | null {
  const growing = PLACES.filter(
    (place) => place.growsFood === food && body.ripe(place.harvest).length > 0,
  );
  return nearest(villager, growing)[0] ?? null;
}

/** Go to a field or a stretch of woods and pick until the pockets are full. */
async function gather(turn: Turn, place: Place): Promise<void> {
  const { villager, body, signal } = turn;
  if (!(await travel(turn, place.id, place.tile))) return;

  while (hasRoom(villager)) {
    const from = here(villager);
    const crow = (f: Feature) => Math.hypot(f.x - from.x, f.y - from.y);
    const spot = body.ripe(place.harvest).sort((a, b) => crow(a) - crow(b))[0];
    if (!spot?.item) break;

    const item = ITEMS[spot.item];
    villager.activity = { kind: "lingering", doing: `picking ${item.many}`, emoji: item.emoji };
    body.changed();
    const reached = await body.walkTo(spot.workTile ?? { x: spot.x, y: spot.y });
    signal.throwIfAborted();
    if (!reached) break;
    // Someone else may have picked it on the way over.
    if (!body.pick(spot)) continue;
    villager.pockets.push(spot.item);
    body.changed();
    await body.wait(PICK_MS, signal);
    signal.throwIfAborted();
  }
  // Full pockets of crops is a good day's work, and people notice.
  if (!place.growsFood && !hasRoom(villager)) body.happened("work", place.grows);
}

/** Take everything that can be sold to the shops that buy it, nearest shop first. */
async function sellGoods(turn: Turn): Promise<void> {
  const { villager } = turn;
  const buyers = [...new Set(goods(villager).map((item) => ITEMS[item].buyer as string))];
  for (const shop of nearest(villager, buyers.map(placeById))) {
    if (!(await travel(turn, shop.id, shop.tile))) continue;
    const sold = villager.pockets.filter((item) => ITEMS[item].buyer === shop.id);
    villager.pockets = villager.pockets.filter((item) => ITEMS[item].buyer !== shop.id);
    villager.gold += sold.length * SELL_PRICE;
    await spend(turn, `selling ${kindsInWords(sold)}`, "🪙", 1500);
    if (villager.gold >= RICH_GOLD) turn.body.happened("rich", "");
  }
}

/** How far it is to the nearest shop that buys something the villager carries. */
function howFarToSell(villager: Villager): string | null {
  const buyers = [...new Set(goods(villager).map((item) => ITEMS[item].buyer as string))];
  const shop = nearest(villager, buyers.map(placeById))[0];
  return shop ? howFar(villager, shop.tile) : null;
}

/** Buy a meal and a drink at the tavern, if there is gold enough on arriving. */
async function buyMeal(turn: Turn): Promise<void> {
  const { villager } = turn;
  const tavern = placeById("tavern");
  if (!(await travel(turn, tavern.id, tavern.tile))) return;
  if (villager.gold < MEAL_PRICE) return;
  villager.gold -= MEAL_PRICE;
  // Food counts from the first bite, so nobody starves halfway through a meal.
  ease(villager.needs, "hunger", MEAL_FOOD);
  ease(villager.needs, "loneliness", 20);
  await spend(turn, "eating at the tavern", "🍲", 6000);
}

async function eatMushroom(turn: Turn): Promise<void> {
  const { villager } = turn;
  const index = villager.pockets.indexOf("mushroom");
  if (index < 0) return;
  villager.pockets.splice(index, 1);
  ease(villager.needs, "hunger", ITEMS.mushroom.food);
  await spend(turn, "eating a mushroom", "🍄", 2000);
}

// --- Hunger -----------------------------------------------------------------

/**
 * Food is a meal at the tavern, which costs gold, or mushrooms from the woods,
 * which are free but small. Crops cannot be eaten: they are picked and sold.
 * Code works out which of these is possible; the model chooses between them.
 */
async function dealWithHunger(turn: Turn): Promise<void> {
  const { villager } = turn;
  const responses: Response[] = [];
  const canAfford = villager.gold >= MEAL_PRICE;
  const carried = goods(villager);

  if (canAfford) {
    const far = howFar(villager, placeById("tavern").tile);
    if (far) {
      responses.push({
        key: "tavern",
        text: `buy a hot meal and a drink at the tavern. ${far}.`,
        run: () => buyMeal(turn),
      });
    }
  }

  if (villager.pockets.includes("mushroom")) {
    responses.push({
      key: "eat",
      text: `eat a mushroom ${villager.name} is carrying. Only a small snack.`,
      run: () => eatMushroom(turn),
    });
  }

  if (!canAfford) {
    const sellFar = howFarToSell(villager);
    if (sellFar && villager.gold + carried.length * SELL_PRICE >= MEAL_PRICE) {
      responses.push({
        key: "sell",
        text: `sell the ${kindsInWords(carried)} ${villager.name} is carrying, then buy a meal with the gold. ${sellFar}.`,
        run: async () => {
          await sellGoods(turn);
          await buyMeal(turn);
        },
      });
    } else if (hasRoom(villager)) {
      const field = nearestHarvest(turn, false);
      const far = field && howFar(villager, field.tile);
      if (field && far) {
        responses.push({
          key: "work",
          text: `pick ${field.grows} at ${field.name}, sell it all, then buy a meal with the gold. ${far}.`,
          run: async () => {
            await gather(turn, field);
            await sellGoods(turn);
            await buyMeal(turn);
          },
        });
      }
    }

    if (hasRoom(villager) && !villager.pockets.includes("mushroom")) {
      const woods = nearestHarvest(turn, true);
      const far = woods && howFar(villager, woods.tile);
      if (woods && far) {
        responses.push({
          key: "mushrooms",
          text: `look for mushrooms to eat near ${woods.name}. ${far}. Free, but only a small snack.`,
          run: async () => {
            await gather(turn, woods);
            await eatMushroom(turn);
          },
        });
      }
    }
  }

  if (isMild(villager, "hunger")) {
    responses.push({
      key: "ignore",
      text: "put up with the hunger and carry on",
      run: async () => putOff(villager, "hunger"),
    });
  }

  await respond(
    turn,
    "hunger",
    "Hungry: what now?",
    `What does ${villager.name} do about being hungry?`,
    responses,
    `${purseWords(villager)} ${pocketWords(villager)}`,
  );
}

// --- Tiredness --------------------------------------------------------------

/**
 * A tired villager goes home and sleeps. There is nothing to choose, so the
 * model is not asked, and for the whole of the sleep the villager's loop does
 * nothing but wait: no questions, no walking.
 *
 * Tiredness falls evenly to nothing over the sleep. A sleeper who becomes
 * desperately hungry wakes early to eat.
 */
async function dealWithTiredness(turn: Turn): Promise<void> {
  const { villager, body, signal } = turn;
  if (!(await travel(turn, "home", villager.home))) return putOff(villager, "tiredness");

  const perSecond = villager.needs.tiredness / SLEEP_SECONDS;
  villager.activity = { kind: "sleeping", wakesAt: performance.now() + SLEEP_SECONDS * 1000 };
  body.changed();
  for (let second = 0; second < SLEEP_SECONDS; second++) {
    await body.wait(1000, signal);
    signal.throwIfAborted();
    ease(villager.needs, "tiredness", perSecond);
    if (villager.needs.hunger >= WAKING_HUNGER) break;
  }
  // Ready for the next round: the loop sets the next activity itself.
  villager.activity = { kind: "idle" };
  body.changed();
}

// --- Loneliness: chatting ---------------------------------------------------

const apart = (a: Villager, b: Villager) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Someone can be talked to if they are alive, awake, not already talking, and
 * not on their way to talk to somebody themselves. Without that last rule two
 * villagers who set off towards each other would each stop the other and wait
 * for ever.
 */
const canChat = ({ body }: Turn, other: Villager) =>
  body.isAlive(other) &&
  other.activity.kind !== "sleeping" &&
  other.activity.kind !== "seeking" &&
  !other.chattingWith;

/** Another villager as an option to go and talk to: who they are, what is thought of them, and where. */
function describePerson(villager: Villager, other: Villager): string {
  const far = howFar(villager, here(other)) ?? "Out of reach";
  const where =
    other.at === "home" ? ", at home" : other.at ? `, at ${placeById(other.at).name}` : "";
  const opinion = opinionWords(opinionOf(villager.opinions, other.id));
  return `${other.name}, who is ${traitWords(other)}. ${villager.name} ${opinion} ${other.name}. ${far}${where}.`;
}

/**
 * The news a teller could pass on to a listener, newest first as the teller
 * remembers it: what the teller believes, the listener has not heard, and is
 * not about the listener. Nobody is told a rumour about themselves to their face.
 */
function newsFor(body: Body, teller: Villager, listener: Villager) {
  const known = new Set(listener.rumours.map((heard) => heard.rumourId));
  return teller.rumours
    .filter((heard) => heard.believed && !known.has(heard.rumourId))
    .map((heard) => ({ heard, rumour: body.rumour(heard.rumourId) }))
    .filter((entry): entry is { heard: typeof entry.heard; rumour: Rumour } =>
      Boolean(entry.rumour && entry.rumour.subject !== listener.id),
    );
}

/**
 * Who to go and talk to. The model chooses between everyone who is free,
 * nearest first. The last person talked to is left out when there is anyone
 * else, so a villager does not keep going back to the same one.
 */
async function pickPartner(turn: Turn): Promise<Villager | null> {
  const { villager, body } = turn;
  let free = body
    .others()
    .filter((other) => canChat(turn, other))
    .sort((a, b) => apart(villager, a) - apart(villager, b));
  if (free.length > 1) free = free.filter((other) => other.id !== villager.lastChat);
  if (free.length <= 1) return free[0] ?? null;

  const picked = await choose(
    turn,
    "Who to talk to?",
    `${villager.name} is ${feeling("loneliness", villager.needs.loneliness) ?? "in the mood for company"} and wants someone to talk to. ${whereabouts(villager)}`,
    `${personality(villager)} Who does ${villager.name} go and talk to?`,
    Object.fromEntries(free.map((other) => [other.id, describePerson(villager, other)])),
  );
  return free.find((other) => other.id === picked) ?? free[0];
}

/**
 * One villager tells the other a piece of news, if they have any the other
 * has not heard. Up to three questions go to the model: which news to tell
 * (when there is more than one), which way to tell it (when there is a taller
 * version), and whether the listener believes it.
 */
async function tell(turn: Turn, teller: Villager, listener: Villager): Promise<void> {
  const { body } = turn;
  const fresh = newsFor(body, teller, listener).slice(0, 3);
  if (fresh.length === 0) return;

  // Which news. With one piece there is nothing to choose.
  let told = fresh[0];
  if (fresh.length > 1) {
    const picked = await choose(
      turn,
      `What to tell ${listener.name}?`,
      `${teller.name} has stopped to talk with ${listener.name}.`,
      `${personality(teller)} What does ${teller.name} tell ${listener.name} about?`,
      Object.fromEntries(
        fresh.map((entry, i) => [`news${i + 1}`, rumourText(entry.rumour, entry.heard.level)]),
      ),
      teller,
    );
    told = fresh[Number(picked.replace("news", "")) - 1] ?? fresh[0];
  }

  // Which way to tell it: as heard, or the taller version, if there is one.
  let level = told.heard.level;
  if (level + 1 < told.rumour.texts.length) {
    const way = await choose(
      turn,
      "How to tell it?",
      `${personality(teller)} ${teller.name} is passing on some news to ${listener.name}.`,
      `Which way does ${teller.name} tell it?`,
      { plain: rumourText(told.rumour, level), tall: rumourText(told.rumour, level + 1) },
      teller,
    );
    if (way === "tall") level++;
  }

  // Whether the listener believes it.
  const opinion = opinionWords(opinionOf(listener.opinions, teller.id));
  const believed =
    (await choose(
      turn,
      `Believe ${teller.name}?`,
      `${listener.name} ${opinion} ${teller.name}. ${teller.name} tells ${listener.name}: "${rumourText(told.rumour, level)}"`,
      `How does ${listener.name} take what ${teller.name} says?`,
      {
        believe: `${listener.name} believes it: there is no reason to doubt ${teller.name}`,
        doubt: `${listener.name} doubts it: ${teller.name} is not to be trusted`,
      },
      listener,
    )) === "believe";

  listener.rumours = remember(listener.rumours, {
    rumourId: told.rumour.id,
    from: teller.id,
    level,
    believed,
    at: Date.now(),
  });
  // News is diverting whether or not it is believed. Only news not heard before is told.
  ease(listener.needs, "boredom", NEWS_BOREDOM);
  // Believing news of a point of interest is how a villager who has not seen it
  // comes to know of it. One who doubts the news is none the wiser.
  const poi = told.rumour.poi;
  if (believed && poi && findPlace(poi) && !listener.knows[poi]) {
    listener.knows[poi] = { how: "heard", from: teller.id, at: Date.now() };
  }
  if (believed && told.rumour.subject) {
    // A taller story counts for more.
    shiftOpinion(
      listener.opinions,
      told.rumour.subject,
      told.rumour.tone * RUMOUR_WEIGHT * (1 + level),
    );
  }
  body.told({
    rumourId: told.rumour.id,
    from: teller.id,
    to: listener.id,
    level,
    believed,
    at: Date.now(),
  });
  body.changed();
}

/**
 * Walk over to another villager and talk. This villager's loop runs the whole
 * chat for both of them: the other is made to stand still once the two are in
 * sight of each other, and is let go at the end.
 */
async function chatWith(turn: Turn, partner: Villager): Promise<"chatted" | "brushed" | "missed"> {
  const { villager, body, signal } = turn;
  let holding = false;
  try {
    for (let attempt = 0; ; attempt++) {
      if (!holding && !canChat(turn, partner)) return "missed";
      if (!holding && apart(villager, partner) <= HAIL_TILES) {
        body.hold(partner);
        holding = true;
        partner.chattingWith = { id: villager.id, name: villager.name };
        body.changed();
      }
      if (holding && apart(villager, partner) <= 1.5) break;
      if (attempt > APPROACHES) return "missed";

      villager.at = null;
      villager.activity = { kind: "seeking", who: partner.name };
      body.changed();
      const reached = await body.walkTo({ x: Math.round(partner.x), y: Math.round(partner.y) });
      signal.throwIfAborted();
      if (!reached) return "missed";
    }
    if (!body.isAlive(partner)) return "missed";
    villager.at = partner.at;

    // Whether the other stops to talk is theirs to decide.
    const opinion = opinionWords(opinionOf(partner.opinions, villager.id));
    const stops = await judge(
      turn,
      `Talk to ${villager.name}?`,
      `${partner.name} ${opinion} ${villager.name}. ${villager.name} walks up to ${partner.name} to talk.`,
      `Does ${partner.name} stop and talk with ${villager.name}?`,
      `yes, ${partner.name} is glad to stop and talk`,
      `no, ${partner.name} turns away and will not talk to ${villager.name}`,
      partner,
    );
    if (!stops) {
      partner.chattingWith = null;
      shiftOpinion(villager.opinions, partner.id, -0.3);
      await spend(turn, `brushed off by ${partner.name}`, "😒", 1500);
      return "brushed";
    }

    villager.chattingWith = { id: partner.id, name: partner.name };
    body.changed();
    await tell(turn, villager, partner);
    await tell(turn, partner, villager);
    await body.wait(CHAT_MS, signal);
    signal.throwIfAborted();

    for (const [one, other] of [
      [villager, partner],
      [partner, villager],
    ]) {
      ease(one.needs, "loneliness", 55);
      shiftOpinion(one.opinions, other.id, 0.3);
      one.lastChat = other.id;
    }
    return "chatted";
  } finally {
    if (holding) body.release(partner);
    if (partner.chattingWith?.id === villager.id) partner.chattingWith = null;
    villager.chattingWith = null;
    body.changed();
  }
}

/** With nobody free to talk to, a busy place is the next best thing. */
async function seekCompany(turn: Turn): Promise<void> {
  const { villager } = turn;
  const place = nearest(villager, PLACES.filter((p) => p.social))[0];
  if (!place || !(await travel(turn, place.id, place.tile))) return putOff(villager, "loneliness");
  await spend(turn, "being among people", "👥", 6000);
  ease(villager.needs, "loneliness", 35);
}

/** A lonely villager goes and talks to someone. There is nothing here for the model to choose. */
async function dealWithLoneliness(turn: Turn): Promise<void> {
  const { villager, body } = turn;
  // If someone is already on their way over, wait for them.
  const coming = body
    .others()
    .find((other) => other.activity.kind === "seeking" && other.activity.who === villager.name);
  if (coming) {
    await spend(turn, `waiting for ${coming.name}`, "👋", 3000);
    return;
  }
  const partner = await pickPartner(turn);
  const outcome = partner ? await chatWith(turn, partner) : "missed";
  if (outcome === "missed") await seekCompany(turn);
  if (outcome === "brushed") putOff(turn.villager, "loneliness");
}

// --- Fear -------------------------------------------------------------------

async function dealWithFear(turn: Turn): Promise<void> {
  const { villager } = turn;
  const responses: Response[] = [];

  const homeFar = howFar(villager, villager.home);
  if (homeFar && villager.at !== "home") {
    responses.push({
      key: "home",
      text: `run home and shut the door. ${homeFar}.`,
      run: async () => {
        if (!(await travel(turn, "home", villager.home))) return;
        await spend(turn, "hiding at home", "🏠", 5000);
        ease(villager.needs, "fear", 80);
      },
    });
  }
  const square = placeById("square");
  const squareFar = howFar(villager, square.tile);
  if (squareFar && villager.at !== "square") {
    responses.push({
      key: "square",
      text: `go to the village square, where there are people. ${squareFar}.`,
      run: async () => {
        if (!(await travel(turn, "square", square.tile))) return;
        await spend(turn, "calming down among people", "😮‍💨", 5000);
        ease(villager.needs, "fear", 55);
      },
    });
  }
  if (isMild(villager, "fear")) {
    responses.push({
      key: "ignore",
      text: "take a deep breath and carry on",
      run: async () => {
        ease(villager.needs, "fear", 20);
        putOff(villager, "fear");
      },
    });
  }

  await respond(
    turn,
    "fear",
    "Afraid: what now?",
    `What does ${villager.name} do about being afraid?`,
    responses,
  );
}

// --- Boredom: exploring -----------------------------------------------------

const HERE_OUTCOME: Record<
  "explore" | "rest" | "leave",
  { impression: Impression; doing: string; emoji: string; ms: number }
> = {
  explore: { impression: "interesting", doing: "looking around", emoji: "👀", ms: 5000 },
  rest: { impression: "restful", doing: "resting", emoji: "😌", ms: 8000 },
  leave: { impression: "uneasy", doing: "feeling uneasy", emoji: "😟", ms: 1200 },
};

/** "Mo", "Mo and Tam", "Mo, Tam and Bea". */
function namesInWords(people: Villager[]): string {
  const names = people.map((person) => person.name);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * How tired the villager is, for the question of what to do on arriving
 * somewhere. It is always said, even when they are not tired, because resting
 * is one of the options. The wording was tested against the model: with the
 * usual "a bit tired" and "very tired" the answer hardly moved, and with these
 * a worn-out villager sits down nearly every time and a fresh one seldom does.
 */
function tiredWords(villager: Villager): string {
  const { name } = villager;
  return [
    `${name} is not tired at all.`,
    `${name} is a little tired from walking.`,
    `${name} is worn out from walking and needs a rest.`,
    `${name} is exhausted from walking and badly needs a rest.`,
  ][band(villager.needs.tiredness)];
}

/**
 * How the villager is feeling, from every need that is on their mind: "Pip is
 * a bit hungry and very bored." Tiredness is left out; `tiredWords` says it.
 */
function moodWords(villager: Villager): string {
  const feelings = NEEDS.filter((need) => need !== "tiredness")
    .map((need) => feeling(need, villager.needs[need]))
    .filter(
    (words): words is string => words !== null,
  );
  if (feelings.length === 0) return "";
  const list =
    feelings.length === 1
      ? feelings[0]
      : `${feelings.slice(0, -1).join(", ")} and ${feelings[feelings.length - 1]}`;
  return `${villager.name} is ${list}.`;
}

/**
 * Arrive somewhere as an explorer: react to it, and remember how it felt. The
 * state line says who else is there and how the villager is feeling, so the
 * same place can go differently on another day. With someone there who is free
 * to talk, going over to them is an option too.
 */
async function lookAround(turn: Turn, place: Place): Promise<void> {
  const { villager, body } = turn;
  const first = !villager.memory[place.id];
  // Only somewhere never seen before takes boredom away.
  if (first) ease(villager.needs, "boredom", NEW_PLACE_BOREDOM);

  const present = body
    .others()
    .filter((other) => apart(villager, other) <= NEARBY_TILES)
    .sort((a, b) => apart(villager, a) - apart(villager, b));
  const company = present.find((other) => canChat(turn, other));

  const options: Record<string, string> = {
    explore: "look around carefully and take it all in",
    rest: "sit down and rest tired legs",
    leave: "feel uneasy and leave again quickly",
  };
  if (company) options.talk = `go over and talk to ${company.name}`;

  const state = [
    `${villager.name} has just walked to ${place.name}. ${place.feel}.`,
    first
      ? `${villager.name} has never been here before.`
      : `${villager.name} has been here before.`,
    present.length > 0
      ? `${namesInWords(present)} ${present.length === 1 ? "is" : "are"} here too.`
      : "Nobody else is here.",
    moodWords(villager),
    tiredWords(villager),
  ]
    .filter(Boolean)
    .join(" ");

  const reaction = await choose(
    turn,
    "What to do here?",
    state,
    `${personality(villager)} What does ${villager.name} do here?`,
    options,
  );

  const outcome =
    reaction === "talk" || !(reaction in HERE_OUTCOME)
      ? HERE_OUTCOME.explore
      : HERE_OUTCOME[reaction as keyof typeof HERE_OUTCOME];
  villager.memory[place.id] = {
    visits: (villager.memory[place.id]?.visits ?? 0) + 1,
    lastStop: villager.stops,
    impression: outcome.impression,
  };
  if (reaction === "talk" && company) {
    await chatWith(turn, company);
    return;
  }
  // A place that felt wrong leaves the villager shaken.
  if (reaction === "leave") {
    ease(villager.needs, "fear", -40);
    turn.body.happened("fright", place.name);
  }
  await spend(turn, outcome.doing, outcome.emoji, outcome.ms);
  // Sitting down takes the edge off tiredness. Only a sleep at home clears it.
  if (reaction === "rest") ease(villager.needs, "tiredness", REST_TIREDNESS);
}

/**
 * Whether a villager dares go to something frightening they know of. The model
 * decides, once, and the answer is kept.
 *
 * It needs a question of its own. Offered the wolf as one more place to go,
 * every villager went, timid or not, in every wording of the option and the
 * state; and "does Pip go to look at the wolf?" came out near 0.9 for
 * everyone. What the model does judge is whether a villager's traits fit a
 * word: asked whether the villager "is brave or curious", brave came out at
 * 0.96 and curious at 0.82, against 0.35 for timid, 0.34 for shy and 0.25 for
 * lazy. Of the ten villagers, seven go and Ida, Wim and Fen stay away.
 */
async function dares(turn: Turn, poi: Poi): Promise<boolean> {
  const { villager } = turn;
  const thing = poi.frightening;
  if (!thing) return true;
  if (villager.dares[poi.id] === undefined) {
    const knows =
      villager.knows[poi.id]?.how === "saw"
        ? `${villager.name} has seen ${thing} ${poi.where} from a distance.`
        : `${villager.name} has heard there is ${thing} ${poi.where}.`;
    villager.dares[poi.id] = await judge(
      turn,
      `Dare to see ${poi.name}?`,
      `${personality(villager)} ${knows}`,
      `Going to look at ${thing} takes courage or curiosity. Does ${villager.name} go?`,
      `yes, ${villager.name} is brave or curious`,
      `no, ${villager.name} is neither brave nor curious`,
    );
  }
  return villager.dares[poi.id];
}

/**
 * Arrive at a point of interest. True if this dealt with the visit, false if
 * it is somewhere that only sits there, to be looked around like any place.
 *
 * - If it has gone, or has wandered off, the villager finds nothing. They stop
 *   believing the news of it, so they do not pass it on, and think less of
 *   whoever told them.
 * - A pot of gold goes to the first to reach it.
 * - A fortune costs a coin, and the model decides whether the villager pays.
 * - The wolf is watched from a distance. The fear came with the sight of it.
 */
async function visitPoi(turn: Turn, place: Place): Promise<boolean> {
  const { villager, body } = turn;
  const poi = body.poi(place.id);
  if (!poi) return false;

  const first = !villager.memory[place.id];
  const noted = (impression: Impression) => {
    villager.memory[place.id] = {
      visits: (villager.memory[place.id]?.visits ?? 0) + 1,
      lastStop: villager.stops,
      impression,
    };
  };

  const there = !poi.gone && Math.hypot(villager.x - poi.x, villager.y - poi.y) <= poi.sight;
  if (!there) {
    noted("empty");
    const heard = villager.rumours.find((h) => h.rumourId === poi.rumourId);
    if (heard) heard.believed = false;
    const from = villager.knows[poi.id]?.from;
    if (first && from) shiftOpinion(villager.opinions, from, -FOOLS_ERRAND);
    await spend(turn, "finding nothing there", "🤷", 3000);
    return true;
  }
  if (poi.does === "nothing") return false;

  if (first) ease(villager.needs, "boredom", NEW_PLACE_BOREDOM);
  noted("interesting");
  if (poi.does === "treasure") {
    if (body.takePoi(poi.id)) {
      villager.gold += POT_GOLD;
      body.happened("treasure", poi.where);
      await spend(turn, "counting the gold", "💰", 4000);
    }
  } else if (poi.does === "fortune") {
    const pays =
      villager.gold >= FORTUNE_PRICE &&
      (await judge(
        turn,
        "Pay for a fortune?",
        `${villager.name} is at ${poi.name}. A fortune costs a gold coin. ${purseWords(villager)}`,
        `${personality(villager)} Does ${villager.name} pay to have a fortune told?`,
        `yes, ${villager.name} pays a coin and hears the fortune`,
        `no, ${villager.name} keeps the coin and only looks`,
      ));
    if (pays) {
      villager.gold -= FORTUNE_PRICE;
      ease(villager.needs, "loneliness", 20);
      await spend(turn, "having a fortune told", "🔮", 6000);
    } else {
      await spend(turn, "peering into the tent", "👀", 3000);
    }
  } else {
    body.happened("bold", poi.where);
    await spend(turn, "watching the wolf", "🐺", 4000);
  }
  return true;
}

/**
 * The kind of place each trait is drawn to, to finish "Pip is timid and …".
 * These go into the state line when a bored villager chooses where to go.
 *
 * Tested against the model, naming the traits alone ("Pip is curious and
 * timid.") made no difference to the place picked: all five villagers chose
 * the same one. A liking, in the state, does: the pick suited the trait 69%
 * of the time for timid, 88% for curious, and 83 to 100% for the others. Two
 * rules came out of the testing:
 *
 * - Say what they like, never what they avoid. "Keeps away from eerie, lonely
 *   places" sent a timid villager to them 87% of the time.
 * - Use the words the places are described with (busy, quiet, eerie, peaceful).
 *
 * A trait with no entry has no say in where its villager goes. Likings tried
 * for hard-working, greedy, generous, honest and sly did not move the pick
 * enough to keep.
 */
const PLACE_LIKING: Record<string, string> = {
  timid: "likes warm, peaceful places in the village",
  brave: "likes wild, eerie places",
  chatty: "likes busy places full of people",
  shy: "likes quiet places with nobody about",
  lazy: "likes places only a few steps or a short walk away",
  curious: "likes strange, far-off places",
};

/** "Pip is curious and likes strange, far-off places. Pip is timid and likes …", or "" with nothing to say. */
function likingWords(villager: Villager): string {
  return villager.traits
    .filter((trait) => trait in PLACE_LIKING)
    .map((trait) => `${villager.name} is ${trait} and ${PLACE_LIKING[trait]}.`)
    .join(" ");
}

/**
 * A bored villager goes somewhere: one of the nearest fresh places, or home, or to work.
 *
 * The wording here was tested against the model on 240 situations, and what
 * the state line says turned out to decide most of the answer:
 *
 * - With the purse and the pockets in the state, the model took the one
 *   option that mentions gold (work or sell) 86% of the time, and least of all
 *   for villagers with no gold. So gold is only said when there is none, and
 *   the pockets are not said.
 * - A place never seen says that it would cure the boredom, and the state
 *   says the villager wants something new. Together these took the share of
 *   answers that do cure boredom from 11% to 86%.
 * - Options that do not help say nothing about boredom. Saying "would not
 *   help the boredom" made them more likely to be picked, not less.
 */
async function dealWithBoredom(turn: Turn): Promise<void> {
  const { villager } = turn;
  // The places everyone knows, and the points of interest this villager knows of.
  // Something frightening is only somewhere to go for a villager who dares,
  // which the model decides. The rest know of it and talk of it, and keep away.
  const known: Place[] = [];
  for (const id of Object.keys(villager.knows)) {
    const place = findPlace(id);
    if (!place) continue;
    const poi = turn.body.poi(id);
    if (poi?.frightening && !villager.memory[id] && !(await dares(turn, poi))) continue;
    known.push(place);
  }
  const fresh = nearest(
    villager,
    [...PLACES, ...known].filter((place) => {
      if (place.id === villager.at) return false;
      const memory = villager.memory[place.id];
      return !memory || villager.stops - memory.lastStop >= RECENT_STOPS;
    }),
  );
  let offered = fresh.slice(0, PLACES_OFFERED);
  // Only the nearest places are offered, and a point of interest may be a long
  // way off. One that the villager knows of and has not been to always gets a
  // place on the list, in the last slot.
  const unseen = fresh.find((place) => villager.knows[place.id] && !villager.memory[place.id]);
  if (unseen && !offered.includes(unseen)) {
    offered = [...offered.slice(0, PLACES_OFFERED - 1), unseen];
  }
  // The state has to say that the villager knows of it. Tested against the
  // model, a point of interest listed like any other new place was never
  // picked, 0 times in 540, whatever its words or the name of its option. With
  // one of these sentences in the state it was picked 68 to 100% of the time,
  // so a villager who learns of something new will usually go and look.
  const knownOf = unseen
    ? villager.knows[unseen.id].how === "saw"
      ? `${villager.name} has seen ${unseen.name} ${nearWords(unseen.tile)} from a distance.`
      : `${villager.name} has heard of ${unseen.name} ${nearWords(unseen.tile)}.`
    : "";

  const responses: Response[] = [];
  for (const place of offered) {
    const far = howFar(villager, place.tile);
    if (!far) continue;
    responses.push({
      key: place.id,
      text: villager.memory[place.id]
        ? `go back to ${place.name}. ${far}. ${place.feel}. ${memoryWords(villager, place)}`
        : `go and see ${place.name} for the first time. ${far}. ${place.feel}. Something new, which would cure the boredom.`,
      run: async () => {
        if (!(await travel(turn, place.id, place.tile))) return;
        if (!(await visitPoi(turn, place))) await lookAround(turn, place);
      },
    });
  }

  const sinceHome = villager.trail.length - 1 - villager.trail.lastIndexOf("home");
  const homeFar = howFar(villager, villager.home);
  if (homeFar && villager.at !== "home" && sinceHome >= HOMESICK_AFTER_STOPS) {
    responses.push({
      key: "home",
      text: `go home to ${villager.name}'s own cottage. ${homeFar}. Small, warm and safe.`,
      run: async () => {
        if (!(await travel(turn, "home", villager.home))) return;
        await spend(turn, "pottering about at home", "🏠", 6000);
      },
    });
  }
  // Hearing news is the other cure for boredom. It is offered when someone who
  // is free to talk has news this villager has not heard, and it means going
  // to the nearest of them.
  //
  // It is worded as one more place, and named "chat", because that is what
  // the model will pick. Named "news" it was never picked, whatever the text
  // said; as "go and find someone to hear the latest news from" it was never
  // picked under any name. Like this it is picked about one time in four:
  // most by a chatty villager, and more the nearer the other is.
  const teller = turn.body
    .others()
    .filter((other) => canChat(turn, other) && newsFor(turn.body, other, villager).length > 0)
    .sort((a, b) => apart(villager, a) - apart(villager, b))[0];
  const tellerFar = teller && howFar(villager, here(teller));
  if (teller && tellerFar) {
    responses.push({
      key: "chat",
      text: `go and gossip. ${tellerFar}. Something new, which would cure the boredom.`,
      run: async () => {
        await chatWith(turn, teller);
      },
    });
  }
  // Something useful to do: sell what is being carried, or go and pick something to sell.
  const carried = goods(villager);
  const sellFar = howFarToSell(villager);
  if (carried.length > 0 && sellFar) {
    responses.push({
      key: "sell",
      text: `sell the ${kindsInWords(carried)} ${villager.name} is carrying for gold. ${sellFar}.`,
      run: async () => {
        await sellGoods(turn);
      },
    });
  } else if (hasRoom(villager)) {
    const field = nearestHarvest(turn, false);
    const far = field && howFar(villager, field.tile);
    if (field && far) {
      responses.push({
        key: "work",
        text: `earn some gold by picking ${field.grows} at ${field.name} to sell. ${far}.`,
        run: async () => {
          await gather(turn, field);
        },
      });
    }
  }
  if (responses.length === 0) return;

  await respond(
    turn,
    "boredom",
    "Bored: what next?",
    `What does ${villager.name} do next?`,
    responses,
    [villager.gold === 0 ? purseWords(villager) : "", likingWords(villager), knownOf]
      .filter(Boolean)
      .join(" "),
    "wants something new",
  );
  // Only a new place or fresh news takes boredom away. A villager who is still
  // bored after this lets it rest for a while, so their other needs get a turn.
  if (band(villager.needs.boredom) > 0) putOff(villager, "boredom");
}

// --- The loop ---------------------------------------------------------------

const DEAL_WITH: Record<Need, (turn: Turn) => Promise<void>> = {
  hunger: dealWithHunger,
  tiredness: dealWithTiredness,
  boredom: dealWithBoredom,
  loneliness: dealWithLoneliness,
  fear: dealWithFear,
};

/** The needs that are on the villager's mind right now, the highest meter first. */
function pressing(villager: Villager): Need[] {
  const now = performance.now();
  return NEEDS.filter((need) => {
    const level = band(villager.needs[need]);
    // Tiredness is ignored until it is desperate: a villager stays up until exhausted.
    if (need === "tiredness") return level === 3;
    return level > 0 && (villager.putOff[need] ?? 0) <= now;
  }).sort((a, b) => villager.needs[b] - villager.needs[a]);
}

/**
 * One round: take the most pressing need, and do something about it.
 *
 * Which need is code's to say: the one with the highest meter. The model is
 * not asked. Tested, it could not weigh one need against another: offered
 * several in one question it picked loneliness about three times in four
 * whatever the levels, and asked to score each on its own it only read back
 * the order the meters already give. Its questions are kept for what to do
 * about the need.
 */
async function round(turn: Turn): Promise<void> {
  const { villager } = turn;
  // While someone else is running a chat with this villager, they decide nothing.
  if (villager.chattingWith) {
    await turn.body.wait(500, turn.signal);
    return;
  }
  const onMind = pressing(villager);
  if (onMind.length === 0) {
    await spend(turn, "feeling fine", "🙂", CONTENT_MS);
    return;
  }

  await DEAL_WITH[onMind[0]](turn);
}

/**
 * Run a villager's life until the simulation stops. A failed decision (the
 * model went away, say) is shown on the villager and tried again.
 */
export async function live(villager: Villager, body: Body, signal: AbortSignal): Promise<void> {
  if (villager.trail.length === 0) villager.trail = ["home"];
  const turn: Turn = { villager, body, signal };
  while (!signal.aborted) {
    try {
      await round(turn);
      signal.throwIfAborted();
    } catch (error) {
      if (signal.aborted) return;
      villager.activity = {
        kind: "stuck",
        why: error instanceof Error ? error.message : String(error),
      };
      body.changed();
      await body.wait(RETRY_MS, signal);
    }
  }
}
