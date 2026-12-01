/**
 * The running simulation: the villagers, the clock that moves their bodies,
 * and the decision loop each one runs for themselves.
 *
 * There is no central turn order. Each villager's loop asks the decision model
 * when it needs to and waits for its own answer, so villagers act on their own
 * time.
 */
import { REGROW_SECONDS } from "../world/items";
import { HOMES, isWalkable, type Feature } from "../world/map";
import { findPath, type Tile } from "../world/path";
import { PLACES, addPlace, clearAddedPlaces, placeById } from "../world/places";
import {
  POI_KINDS,
  TENT_STAYS_SECONDS,
  WOLF_FEAR,
  WOLF_FEAR_BRAVE,
  WOLF_REST_SECONDS,
  WOLF_SCARE_SECONDS,
  WOLF_SPEED,
  WOLF_STOPS,
  nearWords,
  type Poi,
  type PoiKind,
  type PoiKindId,
} from "../world/poi";
import { live, type Body } from "./brain";
import {
  eventRumour,
  remember,
  type EventKind,
  type Rumour,
  type Telling,
} from "./gossip";
import { drift, ease, hasStarved, walkingPace } from "./needs";
import { createVillager, type Villager } from "./villager";

/** Walking speed when fully rested, in tiles per second. */
const WALK_SPEED = 3.5;
/** The longest step of time the clock takes at once, so a paused tab does not jump. */
const MAX_TICK_SECONDS = 0.1;
/** How often the interface is told that needs have moved, in seconds. */
const NEEDS_REFRESH_SECONDS = 1;
/** A villager who dies within this many tiles of a place died "near" it. */
const NEAR_TILES = 8;
/** Villagers this close to something that happens see it, and can tell others. */
const WITNESS_TILES = 10;
/** A villager who comes this close to a tombstone learns who lies there. */
const GRAVE_TILES = 4;
/** The same kind of thing about the same villager is not news again for this long. */
const NEWS_COOLDOWN_MS = 90_000;

type Listener = () => void;

/** Where a villager died. It stays on the map as a tombstone. */
export type Grave = {
  id: string;
  name: string;
  x: number;
  y: number;
  /** "at the bakery", "near the lake", "on the road". */
  where: string;
  /** What they died of, as a word: "starved". */
  cause: string;
  /** The news of their death, which anyone who finds the tombstone learns. */
  rumourId: string;
};

/**
 * The villagers the simulation starts with. They have homes in the village,
 * a different pair of traits, and different needs to begin with, so they do not
 * all want the same thing at the same moment.
 */
function firstVillagers(): Villager[] {
  return [
    createVillager({
      id: "pip",
      name: "Pip",
      emoji: "🧑",
      traits: ["curious", "timid"],
      needs: { hunger: 25, tiredness: 10, boredom: 45, loneliness: 20 },
      gold: 2,
      home: HOMES.pip.door,
    }),
    createVillager({
      id: "mo",
      name: "Mo",
      emoji: "👵",
      traits: ["hard-working", "honest"],
      needs: { hunger: 40, tiredness: 30, boredom: 20, loneliness: 10 },
      gold: 3,
      home: HOMES.mo.door,
    }),
    createVillager({
      id: "tam",
      name: "Tam",
      emoji: "🧔",
      traits: ["brave", "lazy"],
      needs: { hunger: 15, tiredness: 45, boredom: 55, loneliness: 5 },
      gold: 1,
      home: HOMES.tam.door,
    }),
    createVillager({
      id: "bea",
      name: "Bea",
      emoji: "👩",
      traits: ["chatty", "generous"],
      needs: { hunger: 30, tiredness: 5, boredom: 30, loneliness: 50 },
      gold: 4,
      home: HOMES.bea.door,
    }),
    createVillager({
      id: "odo",
      name: "Odo",
      emoji: "👴",
      traits: ["greedy", "sly"],
      needs: { hunger: 50, tiredness: 20, boredom: 35, loneliness: 0 },
      gold: 0,
      home: HOMES.odo.door,
    }),
    createVillager({
      id: "nell",
      name: "Nell",
      emoji: "👧",
      traits: ["shy", "hard-working"],
      needs: { hunger: 20, tiredness: 15, boredom: 25, loneliness: 40 },
      gold: 2,
      home: HOMES.nell.door,
    }),
    createVillager({
      id: "gus",
      name: "Gus",
      emoji: "👨",
      traits: ["brave", "greedy"],
      needs: { hunger: 45, tiredness: 10, boredom: 40, loneliness: 15 },
      gold: 1,
      home: HOMES.gus.door,
    }),
    createVillager({
      id: "ida",
      name: "Ida",
      emoji: "👱",
      traits: ["chatty", "sly"],
      needs: { hunger: 10, tiredness: 25, boredom: 50, loneliness: 30 },
      gold: 3,
      home: HOMES.ida.door,
    }),
    createVillager({
      id: "wim",
      name: "Wim",
      emoji: "👦",
      traits: ["lazy", "generous"],
      needs: { hunger: 35, tiredness: 40, boredom: 15, loneliness: 25 },
      gold: 2,
      home: HOMES.wim.door,
    }),
    createVillager({
      id: "fen",
      name: "Fen",
      emoji: "🧓",
      traits: ["timid", "honest"],
      needs: { hunger: 20, tiredness: 35, boredom: 35, loneliness: 45 },
      gold: 5,
      home: HOMES.fen.door,
    }),
  ];
}

/** Where a villager is, for an epitaph. */
function whereabouts(villager: Villager): string {
  if (villager.at === "home") return "at home";
  if (villager.at) return `at ${placeById(villager.at).name}`;
  let nearest = PLACES[0];
  let best = Infinity;
  for (const place of PLACES) {
    const distance = Math.hypot(place.tile.x - villager.x, place.tile.y - villager.y);
    if (distance < best) {
      best = distance;
      nearest = place;
    }
  }
  return best <= NEAR_TILES ? `near ${nearest.name}` : "on the road";
}

class Simulation {
  villagers: Villager[] = firstVillagers();
  graves: Grave[] = [];
  /** The points of interest the player has dropped on the map. */
  pois: Poi[] = [];
  /** Every time a rumour was passed on, oldest first. */
  tellings: Telling[] = [];
  /** Crops and mushrooms that have been picked, by feature id, and when each grows back. */
  private picked = new Map<string, number>();
  private rumours = new Map<string, Rumour>();
  private nextRumour = 1;
  /** When each kind of news about each villager was last made, to space it out. */
  private lastNews = new Map<string, number>();
  /** When the wolf last frightened each villager, by id. */
  private scares = new Map<string, number>();
  /** Villagers standing still because someone is coming over to talk to them. */
  private held = new Set<string>();
  /** Everyone who has ever lived here, by id, so the dead can still be named. */
  private names = new Map(this.villagers.map((v) => [v.id, v.name]));

  private version = 0;
  private changeListeners = new Set<Listener>();
  private frameListeners = new Set<Listener>();
  private arrivals = new Map<string, () => void>();
  /** One per living villager while running. Aborting it ends that villager's loop. */
  private lives = new Map<string, AbortController>();
  private running = false;
  private frame = 0;
  private lastTime = 0;
  private sinceRefresh = 0;

  // --- For the interface ---

  /** Called when something worth re-rendering changed: an activity, a new thought. */
  subscribe = (listener: Listener): (() => void) => {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  };

  /** A number that goes up with every change, for `useSyncExternalStore`. */
  getVersion = (): number => this.version;

  /** Called every animation frame while the simulation runs, for drawing. */
  onFrame(listener: Listener): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  villager(id: string): Villager | null {
    return this.villagers.find((v) => v.id === id) ?? null;
  }

  grave(id: string): Grave | null {
    return this.graves.find((g) => g.id === id) ?? null;
  }

  poi(id: string): Poi | null {
    return this.pois.find((p) => p.id === id) ?? null;
  }

  /**
   * Drop a point of interest on the chosen walkable cell. Return null if the
   * cell is blocked or this kind has already been placed.
   */
  addPoi(kindId: PoiKindId, tile: Tile): Poi | null {
    if (!isWalkable(tile.x, tile.y) || this.pois.some((p) => p.kind === kindId)) return null;

    const kind: PoiKind = POI_KINDS[kindId];
    // The id is also the option's name in a question, so it is a plain word: "star".
    const id: string = kindId;

    // Something that prowls walks a round: out to each of the nearest places
    // in turn, coming back to where it was dropped in between.
    const stops =
      kind.does === "prowls"
        ? [...PLACES]
            .filter((place) => findPath(tile, place.tile))
            .sort(
              (a, b) =>
                Math.hypot(a.tile.x - tile.x, a.tile.y - tile.y) -
                Math.hypot(b.tile.x - tile.x, b.tile.y - tile.y),
            )
            .slice(0, WOLF_STOPS)
        : [];

    const where = nearWords(tile);
    const news: Rumour = {
      id: `r${this.nextRumour++}`,
      texts: kind.news(where),
      subject: null,
      tone: 0,
      at: Date.now(),
      poi: id,
    };
    this.rumours.set(news.id, news);
    addPlace(id, kind.name, kind.feel, tile);
    const poi: Poi = {
      id,
      kind: kindId,
      emoji: kind.emoji,
      name: kind.name,
      tile,
      x: tile.x,
      y: tile.y,
      route: [],
      where,
      sight: kind.sight,
      rumourId: news.id,
      does: kind.does,
      frightening: kind.frightening ?? null,
      gone: null,
      leavesAt:
        kind.does === "fortune" ? performance.now() + TENT_STAYS_SECONDS * 1000 : null,
      patrol: stops.flatMap((place) => [place.tile, tile]),
      patrolNames: stops.map((place) => place.name),
      nextStop: 0,
      restsUntil: performance.now() + WOLF_REST_SECONDS * 1000,
    };
    this.pois.push(poi);
    this.changed();
    return poi;
  }

  rumour = (id: string): Rumour | null => this.rumours.get(id) ?? null;

  /** A villager's name, living or dead. */
  nameOf = (id: string): string => this.names.get(id) ?? "someone";

  /** Whether a crop or mushroom has been picked and not yet grown back. */
  isPicked = (featureId: string): boolean => this.picked.has(featureId);

  // --- Running ---

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.frame = requestAnimationFrame(this.tick);

    for (const villager of this.villagers) {
      const life = new AbortController();
      this.lives.set(villager.id, life);
      void live(villager, this.bodyOf(villager), life.signal);
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.frame);
    for (const life of this.lives.values()) life.abort();
    this.lives.clear();
    // Let anyone waiting on a walk go; their loops see the stop and end.
    for (const arrive of this.arrivals.values()) arrive();
    this.arrivals.clear();
    this.held.clear();
    for (const villager of this.villagers) {
      villager.route = [];
      villager.activity = { kind: "idle" };
      villager.chattingWith = null;
    }
    this.changed();
  }

  /** Clear the graves and begin again with the first villagers. */
  restart(): void {
    this.stop();
    this.villagers = firstVillagers();
    this.graves = [];
    this.pois = [];
    this.scares.clear();
    clearAddedPlaces();
    this.picked.clear();
    this.rumours.clear();
    this.tellings = [];
    this.lastNews.clear();
    this.names = new Map(this.villagers.map((v) => [v.id, v.name]));
    this.start();
    this.changed();
  }

  private changed = (): void => {
    this.version++;
    for (const listener of this.changeListeners) listener();
  };

  /** What a villager's loop may do to the world: walk, wait, and say that something changed. */
  private bodyOf(villager: Villager): Body {
    return {
      changed: this.changed,
      others: () => this.villagers.filter((v) => v !== villager),
      isAlive: (other: Villager) => this.villagers.includes(other),
      hold: (other: Villager) => this.held.add(other.id),
      release: (other: Villager) => this.held.delete(other.id),
      happened: (kind: EventKind, detail: string) => {
        this.happened(kind, villager, detail);
      },
      rumour: this.rumour,
      poi: (id: string) => this.poi(id),
      takePoi: (id: string) => {
        const poi = this.poi(id);
        if (!poi || poi.gone) return false;
        poi.gone = `was taken by ${villager.name}`;
        this.changed();
        return true;
      },
      told: (telling: Telling) => this.tellings.push(telling),
      ripe: (features: Feature[]) => features.filter((f) => !this.picked.has(f.id)),
      pick: (feature: Feature) => {
        if (!feature.item || this.picked.has(feature.id)) return false;
        this.picked.set(feature.id, performance.now() + REGROW_SECONDS[feature.item] * 1000);
        return true;
      },
      walkTo: (tile: Tile) => {
        const from = { x: Math.round(villager.x), y: Math.round(villager.y) };
        const route = findPath(from, tile);
        if (!route) return Promise.resolve(false);
        if (route.length === 0) return Promise.resolve(true);
        villager.route = route;
        return new Promise<boolean>((resolve) => {
          this.arrivals.set(villager.id, () => resolve(true));
        });
      },
      wait: (ms: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          };
          const timer = setTimeout(done, ms);
          signal.addEventListener("abort", done);
        }),
    };
  }

  /**
   * Something worth talking about happened to a villager. Everyone awake and
   * near enough sees it and can pass it on. If nobody saw it, it is not news,
   * unless `keep` says to make the rumour anyway.
   */
  private happened(
    kind: EventKind,
    subject: Villager,
    detail: string,
    keep = false,
  ): Rumour | null {
    const now = performance.now();
    const key = `${kind}:${subject.id}`;
    if (!keep && now - (this.lastNews.get(key) ?? -Infinity) < NEWS_COOLDOWN_MS) return null;

    const witnesses = this.villagers.filter(
      (v) =>
        v !== subject &&
        v.activity.kind !== "sleeping" &&
        Math.hypot(v.x - subject.x, v.y - subject.y) <= WITNESS_TILES,
    );
    if (witnesses.length === 0 && !keep) return null;

    this.lastNews.set(key, now);
    const rumour: Rumour = {
      id: `r${this.nextRumour++}`,
      ...eventRumour(kind, subject.name, detail),
      subject: subject.id,
      at: Date.now(),
    };
    this.rumours.set(rumour.id, rumour);
    for (const witness of witnesses) this.sees(witness, rumour);
    return rumour;
  }

  /** A villager learns a rumour at first hand. */
  private sees(villager: Villager, rumour: Rumour): void {
    villager.rumours = remember(villager.rumours, {
      rumourId: rumour.id,
      from: null,
      level: 0,
      believed: true,
      at: Date.now(),
    });
  }

  /** A villager dies: their loop ends, they leave the village, and a tombstone marks the spot. */
  private bury(villager: Villager, cause: string): void {
    const where = whereabouts(villager);
    // A death is news even if nobody saw it: whoever finds the tombstone learns of it.
    const news = this.happened("death", villager, where, true) as Rumour;
    this.graves.push({
      id: `grave-${villager.id}`,
      name: villager.name,
      x: Math.round(villager.x),
      y: Math.round(villager.y),
      where,
      cause,
      rumourId: news.id,
    });
    this.held.delete(villager.id);
    for (const other of this.villagers) {
      if (other.chattingWith?.id === villager.id) other.chattingWith = null;
    }
    this.villagers = this.villagers.filter((v) => v !== villager);
    this.lives.get(villager.id)?.abort();
    this.lives.delete(villager.id);
    // Their loop may be waiting on a walk; let it go so it can see that it is over.
    this.arrivals.get(villager.id)?.();
    this.arrivals.delete(villager.id);
    this.changed();
  }

  /** Let the points of interest that do something on their own do it: leave, or walk their round. */
  private movePois(seconds: number, now: number): void {
    for (const poi of this.pois) {
      if (poi.gone) continue;
      if (poi.leavesAt !== null && now >= poi.leavesAt) {
        poi.gone = "has packed up and left";
        this.changed();
        continue;
      }
      if (poi.patrol.length === 0) continue;

      if (poi.route.length === 0) {
        if (now < poi.restsUntil) continue;
        const target = poi.patrol[poi.nextStop % poi.patrol.length];
        poi.nextStop++;
        poi.route = findPath({ x: Math.round(poi.x), y: Math.round(poi.y) }, target) ?? [];
      }
      let budget = WOLF_SPEED * seconds;
      while (budget > 0 && poi.route.length > 0) {
        const next = poi.route[0];
        const dx = next.x - poi.x;
        const dy = next.y - poi.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= budget) {
          poi.x = next.x;
          poi.y = next.y;
          poi.route.shift();
          budget -= distance;
        } else {
          poi.x += (dx / distance) * budget;
          poi.y += (dy / distance) * budget;
          budget = 0;
        }
      }
      if (poi.route.length === 0) poi.restsUntil = now + WOLF_REST_SECONDS * 1000;
    }
  }

  private tick = (now: number): void => {
    const seconds = Math.min(MAX_TICK_SECONDS, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this.movePois(seconds, now);

    // A copy, because a villager who starves is removed from the list as we go.
    for (const villager of [...this.villagers]) {
      drift(
        villager.needs,
        seconds,
        villager.activity.kind === "sleeping"
          ? "asleep"
          : villager.route.length > 0
            ? "walking"
            : "other",
      );
      if (hasStarved(villager.needs)) {
        this.bury(villager, "starved");
        continue;
      }

      // The more tired, the slower: down to half speed.
      // Someone being walked up to for a chat stands still until it is over.
      let budget = this.held.has(villager.id)
        ? 0
        : WALK_SPEED * walkingPace(villager.needs) * seconds;
      while (budget > 0 && villager.route.length > 0) {
        const next = villager.route[0];
        const dx = next.x - villager.x;
        const dy = next.y - villager.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= budget) {
          villager.x = next.x;
          villager.y = next.y;
          villager.route.shift();
          budget -= distance;
        } else {
          villager.x += (dx / distance) * budget;
          villager.y += (dy / distance) * budget;
          budget = 0;
        }
      }
      // Anyone awake who comes within sight of a point of interest knows of it
      // from then on, and has the news of it to tell.
      if (villager.activity.kind !== "sleeping") {
        for (const poi of this.pois) {
          if (poi.gone) continue;
          if (Math.hypot(villager.x - poi.x, villager.y - poi.y) > poi.sight) continue;
          // The sight of something frightening adds fear at once. The villager
          // acts on it when what they are doing is done.
          if (
            poi.frightening &&
            now - (this.scares.get(villager.id) ?? -Infinity) > WOLF_SCARE_SECONDS * 1000
          ) {
            this.scares.set(villager.id, now);
            ease(
              villager.needs,
              "fear",
              -(villager.traits.includes("brave") ? WOLF_FEAR_BRAVE : WOLF_FEAR),
            );
          }
          if (villager.knows[poi.id]) continue;
          villager.knows[poi.id] = { how: "saw", from: null, at: Date.now() };
          const news = this.rumours.get(poi.rumourId);
          if (news) this.sees(villager, news);
          this.changed();
        }
      }
      if (villager.route.length === 0) {
        const arrive = this.arrivals.get(villager.id);
        if (arrive) {
          this.arrivals.delete(villager.id);
          arrive();
        }
      }
    }

    this.sinceRefresh += seconds;
    if (this.sinceRefresh >= NEEDS_REFRESH_SECONDS) {
      this.sinceRefresh = 0;
      for (const [featureId, regrowsAt] of this.picked) {
        if (regrowsAt <= now) this.picked.delete(featureId);
      }
      // Anyone passing a tombstone learns who lies there.
      for (const grave of this.graves) {
        const news = this.rumours.get(grave.rumourId);
        if (!news) continue;
        for (const villager of this.villagers) {
          if (Math.hypot(villager.x - grave.x, villager.y - grave.y) <= GRAVE_TILES) {
            this.sees(villager, news);
          }
        }
      }
      this.changed();
    }

    for (const listener of this.frameListeners) listener();
    if (this.running) this.frame = requestAnimationFrame(this.tick);
  };
}

export const sim = new Simulation();
