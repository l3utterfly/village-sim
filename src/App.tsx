import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { getDecisionStats, layla, subscribeDecisionStats } from "./decide";
import { sim, type Grave } from "./sim/sim";
import { activityWords, bubbleWords } from "./sim/words";
import Inspector from "./ui/Inspector";
import VillageMap, {
  type Actor,
  type Highlight,
  type Tap,
} from "./ui/VillageMap";
import { TERRAIN, TERRAIN_INFO, featureAt, HOMES, type Feature } from "./world/map";
import { POI_KINDS, POT_GOLD, type Poi, type PoiKindId } from "./world/poi";
import type { Tile } from "./world/path";
import { featureSprite, poiSprites, villagerSprites } from "./ui/worldArt";
import SpriteIcon from "./ui/SpriteIcon";
import "./App.css";

/** The decision model's name once known, or why there is none. */
type ModelStatus = "checking" | "missing" | { name: string };

type Selection =
  | { kind: "tile"; tile: Tile; feature?: Feature }
  | { kind: "villager"; id: string }
  | { kind: "grave"; id: string }
  | { kind: "poi"; id: string }
  | null;

type Info = { icon: ReactNode; title: string; note: string; area: Highlight };

function PoiIcon({ kind, size = 24 }: { kind: PoiKindId; size?: number }) {
  return <SpriteIcon sprite={poiSprites[kind]} size={size} />;
}

/** What the info bar says about a tombstone. */
function epitaph(grave: Grave): Info {
  return {
    icon: <SpriteIcon sprite="grave" size={32} />,
    title: `Here lies ${grave.name}`,
    note: `${grave.cause[0].toUpperCase()}${grave.cause.slice(1)} ${grave.where}.`,
    area: { x: grave.x, y: grave.y, w: 1, h: 1 },
  };
}

const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** "the lake", "the lake and the barn", "the lake, the barn and the wheat field". */
function listWords(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What a point of interest is up to: what it holds, when it leaves, where it prowls, or why it has gone. */
function stateWords(poi: Poi): string {
  if (poi.gone) return `It ${poi.gone}. Villagers who know of it have not been told.`;
  if (poi.does === "treasure") return `${POT_GOLD} gold for the first villager to reach it.`;
  if (poi.does === "fortune" && poi.leavesAt !== null) {
    const seconds = Math.max(0, Math.ceil((poi.leavesAt - performance.now()) / 1000));
    return `A fortune costs a coin. Packs up and leaves in ${Math.floor(seconds / 60)} min ${seconds % 60} s.`;
  }
  if (poi.does === "prowls") {
    return `Prowls between here and ${listWords(poi.patrolNames)}, and frightens anyone who sees it.`;
  }
  return "";
}

/** Who knows of a point of interest, and how each came to: "Pip saw it. Mo heard of it from Pip." */
function knowersWords(poi: Poi): string {
  const knowers = sim.villagers.filter((villager) => villager.knows[poi.id]);
  if (knowers.length === 0) {
    return poi.gone
      ? "Nobody knew of it."
      : `Nobody knows of it yet. A villager who comes within ${poi.sight} tiles will see it.`;
  }
  return knowers
    .map((villager) => {
      const knowing = villager.knows[poi.id];
      const how =
        knowing.how === "saw" ? "saw it" : `heard of it from ${sim.nameOf(knowing.from ?? "")}`;
      const been = villager.memory[poi.id];
      const visit = !been
        ? ""
        : been.impression === "empty"
          ? " and found nothing there"
          : " and has been there";
      return `${villager.name} ${how}${visit}.`;
    })
    .join(" ");
}

/** What the info bar says about a tile, and what to outline on the map. */
function describe(tile: Tile, hit?: Feature): Info {
  const tileFeature = featureAt(tile.x, tile.y);
  // Only opaque pixels of a visible crop select that plant.
  const feature = hit ?? (tileFeature?.item ? null : tileFeature);
  if (feature && !(feature.item && sim.isPicked(feature.id))) {
    const sprite = featureSprite(feature);
    return {
      icon: sprite ? <SpriteIcon sprite={sprite} size={32} /> : feature.emoji,
      title: feature.name,
      note: feature.note ?? "",
      area: feature.bounds,
    };
  }
  return {
    icon: "",
    title: TERRAIN_INFO[TERRAIN[tile.y][tile.x]].name,
    note: "",
    area: { ...tile, w: 1, h: 1 },
  };
}

/** Where each villager is drawn within a tile they are standing on, so a crowd can be told apart. */
const STAND_APART: Record<string, { x: number; y: number }> = Object.fromEntries(
  sim.villagers.map((villager, i) => {
    const angle = (i / Math.max(1, sim.villagers.length)) * Math.PI * 2;
    return [villager.id, { x: Math.cos(angle) * 0.32, y: Math.sin(angle) * 0.32 }];
  }),
);

/** How busy the decision model is: requests made, and how many are waiting their turn. */
function DecisionStatsPanel() {
  const stats = useSyncExternalStore(subscribeDecisionStats, getDecisionStats);
  const figures: [string, number, string][] = [
    ["Requests", stats.requests, "Requests sent to the decision model"],
    ["From memory", stats.remembered, "Questions answered from memory, with no request"],
    ["Answering", Math.min(1, stats.waiting), "Requests being answered right now"],
    ["Queued", stats.queued, "Requests waiting their turn"],
  ];
  return (
    <section className="model-stats" aria-label="Decision model stats">
      <h2 className="panel-heading">Decision model</h2>
      <dl>
        {figures.map(([label, value, title]) => (
          <div key={label} title={title}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p title="Not counting the opening rush, when every villager asks at once">
        Most queued at once, after the start: {stats.mostQueued}
      </p>
    </section>
  );
}

const subscribeFrame = (listener: () => void) => sim.onFrame(listener);

/** Whether the side panel was hidden last time, so it stays as the user left it. */
const PANEL_KEY = "village-sim:panel-collapsed";
function readCollapsed() {
  try {
    return localStorage.getItem(PANEL_KEY) === "1";
  } catch {
    return false;
  }
}

export default function App() {
  const [model, setModel] = useState<ModelStatus>("checking");
  const [selection, setSelection] = useState<Selection>(null);
  const [following, setFollowing] = useState(false);
  /** The kind of point of interest the next tap on the map will place, if any. */
  const [placing, setPlacing] = useState<PoiKindId | null>(null);
  /** Whether the "Add to the map" menu is open. */
  const [adding, setAdding] = useState(false);
  /** Whether the side panel is hidden, leaving the whole window to the map. */
  const [collapsed, setCollapsed] = useState(readCollapsed);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(PANEL_KEY, next ? "1" : "0");
    } catch {
      // Not remembered, then.
    }
  };

  // Re-render whenever a villager's activity or thoughts change.
  useSyncExternalStore(sim.subscribe, sim.getVersion);

  useEffect(() => {
    layla.classifier.decision
      .getStatus()
      .then((status) =>
        setModel(status.available ? { name: status.provider } : "missing"),
      )
      .catch(() => setModel("missing"));
  }, []);

  useEffect(() => {
    sim.start();
    return () => sim.stop();
  }, []);

  const selectedId = selection?.kind === "villager" ? selection.id : null;
  const selectedVillager = selectedId ? sim.villager(selectedId) : null;
  const followId = following ? selectedId : null;
  // A villager who dies while selected leaves their tombstone selected instead.
  const selectedGrave =
    selection?.kind === "grave"
      ? sim.grave(selection.id)
      : selectedId && !selectedVillager
        ? sim.grave(`grave-${selectedId}`)
        : null;
  const selectedGraveId = selectedGrave?.id ?? null;
  const selectedPoi = selection?.kind === "poi" ? sim.poi(selection.id) : null;

  // The map reads these afresh on every frame, so they need not be stable.
  const getActors = (): Actor[] => [
    // Points of interest and tombstones first, so the living are drawn over them.
    // One that has gone is no longer drawn, unless it is selected: then it shows where it was.
    ...sim.pois
      .filter((poi) => !poi.gone || poi.id === selectedPoi?.id)
      .map((poi) => ({
      id: poi.id,
      x: poi.x,
      y: poi.y,
      sprite: poiSprites[poi.kind],
      width: 3.1,
      name: poi.name.replace(/^the /, ""),
      bubble: null,
      selected: poi.id === selectedPoi?.id,
      // How far away it can be seen from, while it is selected.
      ring: poi.id === selectedPoi?.id && !poi.gone ? poi.sight : undefined,
    })),
    ...sim.graves.map((grave) => ({
      id: grave.id,
      x: grave.x,
      y: grave.y,
      sprite: "grave" as const,
      name: grave.name,
      bubble: null,
      selected: grave.id === selectedGraveId,
    })),
    ...sim.villagers.map((villager) => {
      const standing = villager.route.length === 0;
      // At home, a villager is indoors: a portrait over their cottage.
      const atHome = standing && villager.at === "home";
      const residence = HOMES[villager.id];
      // A visitor can share their host's "home" location during a chat.
      const home = atHome && (villager.x === residence.door.x && villager.y === residence.door.y
        ? residence
        : Object.values(HOMES).find(({ door }) => door.x === villager.x && door.y === villager.y));
      const house = home ? home.house.bounds : undefined;
      return {
        id: villager.id,
        // Standing at a place, villagers share its tile, so each is drawn a little off-centre.
        x: home ? home.house.bounds.x + home.house.bounds.w / 2 - 0.5 + home.portraitOffset : villager.x + (standing ? (STAND_APART[villager.id]?.x ?? 0) : 0),
        y: house ? house.y + house.h / 2 - 0.5 : villager.y + (standing ? (STAND_APART[villager.id]?.y ?? 0) : 0),
        sprite: villagerSprites[villager.id],
        width: house ? 1.9 : 2.4,
        name: villager.name,
        bubble: bubbleWords(villager),
        selected: villager.id === selectedId,
        indoors: house && { top: house.y },
        occupiedPlace: home ? home.house.id : standing ? villager.at : null,
      };
    }),
  ];

  const getFollow = (): Tile | null => {
    const villager = followId ? sim.villager(followId) : null;
    return villager ? { x: villager.x, y: villager.y } : null;
  };

  const stopFollowing = useCallback(() => setFollowing(false), []);

  const selectVillager = (id: string) => {
    setSelection({ kind: "villager", id });
    setFollowing(true);
  };

  const onTap = useCallback((tap: Tap) => {
    setAdding(false);
    if (placing) {
      const placed = tap.tile ? sim.addPoi(placing, tap.tile) : null;
      if (!placed) return;
      setPlacing(null);
      setFollowing(false);
      setSelection({ kind: "poi", id: placed.id });
      return;
    }
    if (tap.actorId && sim.poi(tap.actorId)) {
      setSelection({ kind: "poi", id: tap.actorId });
      setFollowing(false);
    } else if (tap.actorId && sim.grave(tap.actorId)) {
      setSelection({ kind: "grave", id: tap.actorId });
      setFollowing(false);
    } else if (tap.actorId) {
      setSelection({ kind: "villager", id: tap.actorId });
      setFollowing(true);
    } else {
      setSelection(tap.tile ? { kind: "tile", tile: tap.tile, feature: tap.feature } : null);
      setFollowing(false);
    }
  }, [placing]);

  const info: Info | null = selectedGrave
    ? epitaph(selectedGrave)
    : selectedPoi
      ? {
          icon: <PoiIcon kind={selectedPoi.kind} size={32} />,
          title: capital(selectedPoi.name),
          note: capital(selectedPoi.where),
          area: { x: selectedPoi.tile.x, y: selectedPoi.tile.y, w: 1, h: 1 },
        }
      : selection?.kind === "tile"
        ? describe(selection.tile, selection.feature)
        : null;

  return (
    <div className="app">
      <header className="app-bar">
        <div className="app-title">
          <SpriteIcon sprite="well" size={30} />
          <h1>Village Sim</h1>
        </div>
        <span
          className={`model model-${typeof model === "string" ? model : "ready"}`}
        >
          {model === "checking"
            ? "Checking model…"
            : model === "missing"
              ? "No decision model"
              : model.name}
        </span>
      </header>

      <div className="app-main">
        <VillageMap
          placingPoi={placing !== null}
          highlight={selectedGrave || selectedPoi ? null : (info?.area ?? null)}
          onTap={onTap}
          getActors={getActors}
          subscribeFrame={subscribeFrame}
          isGone={sim.isPicked}
          getFollow={getFollow}
          onUserMove={stopFollowing}
          tools={
            <div className="vm-menu">
              <button
                type="button"
                aria-label="Add to the map"
                aria-haspopup="menu"
                aria-expanded={adding}
                onClick={() => {
                  setAdding(!adding);
                  setPlacing(null);
                }}
              >
                <SpriteIcon sprite="sign" size={26} />
              </button>
              {adding && (
                <div className="vm-menu-list" role="menu">
                  <h2>Add to the map</h2>
                  {(Object.keys(POI_KINDS) as PoiKindId[]).map((kind) => {
                    // There is one of each: a kind already on the map cannot be added again.
                    const placed = sim.pois.find((poi) => poi.kind === kind);
                    return (
                      <button
                        key={kind}
                        type="button"
                        role="menuitem"
                        disabled={Boolean(placed)}
                        title={`Seen from ${POI_KINDS[kind].sight} tiles away`}
                        onClick={() => {
                          setPlacing(kind);
                          setFollowing(false);
                          setAdding(false);
                        }}
                      >
                        <PoiIcon kind={kind} />
                        {POI_KINDS[kind].label}
                        {placed && <small>{placed.gone ? "gone" : "on the map"}</small>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          }
          banner={
            placing && (
              <>
                Tap a highlighted square to place {POI_KINDS[placing].name}.
                <button type="button" onClick={() => setPlacing(null)}>
                  Cancel
                </button>
              </>
            )
          }
        />

        <div className={collapsed ? "side collapsed" : "side"}>
          <button
            type="button"
            className="panel-toggle"
            aria-controls="side-panel"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Show the panel" : "Hide the panel"}
            title={collapsed ? "Show the panel" : "Hide the panel"}
            onClick={toggleCollapsed}
          >
            <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true">
              <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div id="side-panel" className="side-panel" hidden={collapsed}>
            {selectedVillager ? (
              <Inspector
                villager={selectedVillager}
                following={following}
                onFollow={setFollowing}
                onClose={() => {
                  setSelection(null);
                  setFollowing(false);
                }}
              />
            ) : (
              <footer className="info-bar panel">
                <div className="info-top">
                  <div className={info ? "info-tile" : "info-tile empty"}>
                    {info ? (
                      <>
                        {info.icon && <span className="info-icon">{info.icon}</span>}
                        <span className="info-text">
                          <span className="info-title">{info.title}</span>
                          {info.note && <span className="info-note">{info.note}</span>}
                        </span>
                      </>
                    ) : (
                      <span className="info-note">
                        Drag to look around. Tap anything to see what it is.
                      </span>
                    )}
                  </div>
                  {selectedPoi && (
                    <p className="info-detail">
                      {[stateWords(selectedPoi), knowersWords(selectedPoi)].filter(Boolean).join(" ")}
                    </p>
                  )}
                </div>
                <div className="info-scroll">
                  <h2 className="panel-heading">Villagers</h2>
                  <ul className="villager-list">
                    {sim.villagers.map((villager) => (
                      <li key={villager.id}>
                        <button type="button" onClick={() => selectVillager(villager.id)}>
                          <span className="portrait" style={{ width: 38, height: 38 }}>
                            <SpriteIcon sprite={villagerSprites[villager.id]} size={34} />
                          </span>
                          <span className="who">
                            <strong>{villager.name}</strong>
                            <span className="doing">{activityWords(villager)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                    {sim.graves.map((grave) => (
                      <li key={grave.id} className="grave-row">
                        <button
                          type="button"
                          onClick={() => {
                            setSelection({ kind: "grave", id: grave.id });
                            setFollowing(false);
                          }}
                        >
                          <span className="portrait" style={{ width: 38, height: 38 }}>
                            <SpriteIcon sprite="grave" size={28} />
                          </span>
                          <span className="who">
                            <strong>{grave.name}</strong>
                            <span className="doing">
                              {grave.cause} {grave.where}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                    {sim.villagers.length === 0 && (
                      <li>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => {
                            setSelection(null);
                            sim.restart();
                          }}
                        >
                          <strong>Start again</strong>
                        </button>
                      </li>
                    )}
                  </ul>
                  <DecisionStatsPanel />
                </div>
              </footer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
