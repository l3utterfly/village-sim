import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { COLS, ROWS, VILLAGE, inBounds, isWalkable, type Feature } from "../world/map";
import {
  anchored, campfireEffect, campFlagEffect, createPondSwimmers, fountainEffect, loadArt, overlaps, paintedFeatures,
  paintCampfire, paintCampFlag, paintChimneySmoke, paintFountain,
  paintPortrait, paintSprite, paintTree, pickSprite,
  type Bounds, type PaintedObject, type Sprite, type WorldArt,
} from "./worldArt";
import type { Tile } from "../world/path";
import SpriteIcon from "./SpriteIcon";
import "./VillageMap.css";

/** Something that moves on the map: a villager, for now. Positions are in tiles. */
export type Actor = {
  id: string;
  x: number;
  y: number;
  sprite: Sprite;
  /** Display width in tiles. */
  width?: number;
  name: string;
  /** A few words shown above them, or null for none. */
  bubble: string | null;
  /**
   * Set for someone who is indoors: they are drawn as a portrait over the
   * building, and their bubble sits above it. `top` is the building's top
   * edge, in tiles.
   */
  indoors?: { top: number };
  occupiedPlace?: string | null;
  /** Draw a ring this many tiles out, to show how far away it can be seen from. */
  ring?: number;
  selected: boolean;
};

/** What was tapped: the tile, and the actor standing there if there is one. */
export type Tap = { tile: Tile | null; actorId: string | null; feature?: Feature };

/** The outline drawn around whatever is selected, in tiles. */
export type Highlight = { x: number; y: number; w: number; h: number };

/** The opening view shows the walled village, at a tile size within these bounds. */
const OPEN_MIN_TILE = 14;
const OPEN_MAX_TILE = 40;
const MAX_TILE = 80;
/** A press that moves less than this many pixels counts as a tap, not a drag. */
const TAP_SLOP = 6;

const UI_FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const NAME_FONT = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const BACKGROUND = "#283930";

// The walkable ground is fixed. Reuse this path at every camera scale.
const dropCells = new Path2D();
for (let y = 0; y < ROWS; y++) {
  for (let x = 0; x < COLS; x++) {
    if (isWalkable(x, y)) dropCells.rect(x + 0.06, y + 0.06, 0.88, 0.88);
  }
}

type Props = {
  placingPoi: boolean;
  highlight: Highlight | null;
  onTap: (tap: Tap) => void;
  /** The actors to draw, read afresh on every frame. */
  getActors: () => Actor[];
  /** Subscribes to the frames of the simulation, so the map redraws as actors move. */
  subscribeFrame: (listener: () => void) => () => void;
  /** Whether a feature is not there at the moment: a crop that has been picked. */
  isGone: (featureId: string) => boolean;
  /** Where to keep the view centred, in tiles, or null to leave it where it is. */
  getFollow: () => Tile | null;
  /** Called when the user drags the map themselves. */
  onUserMove: () => void;
  /** More buttons for the stack in the corner, above the zoom buttons. */
  tools?: ReactNode;
  /** A message across the top of the map, or nothing. */
  banner?: ReactNode;
};

/**
 * The village, drawn on a canvas that can be dragged and zoomed.
 *
 * One finger or the mouse drags; two fingers pinch; the wheel zooms. Only the
 * tiles and features in view are drawn, so the size of the map does not matter.
 */
export default function VillageMap(props: Props) {
  const { highlight, placingPoi, subscribeFrame } = props;
  // The latest props, for the drawing and pointer code that outlives a render.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** `tile` is the tile size in CSS pixels; `x` and `y` are where the map's corner sits. */
  const view = useRef({ tile: 0, x: 0, y: 0 });
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const highlightRef = useRef(highlight);
  const frame = useRef(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const press = useRef({ moved: 0, multi: false });

  const artRef = useRef<WorldArt | null>(null);
  const painted = useRef<PaintedObject[]>([]);
  const [swimmingDucks] = useState(createPondSwimmers);
  const [artFailed, setArtFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  /** Keep the map on screen. */
  function clamp() {
    const v = view.current;
    const { w, h } = size.current;
    const clampAxis = (offset: number, extent: number, room: number) =>
      extent <= room ? (room - extent) / 2 : Math.min(0, Math.max(room - extent, offset));
    v.x = clampAxis(v.x, COLS * v.tile, w);
    v.y = clampAxis(v.y, ROWS * v.tile, h);
  }

  /** The tile size at which the whole map just fits. */
  const fitTile = () => Math.min(size.current.w / COLS, size.current.h / ROWS);

  const draw = (time: number) => {
    frame.current = 0;
    const canvas = canvasRef.current;
    const { w, h, dpr } = size.current;
    if (!canvas || !view.current.tile) return;
    const following = latest.current.getFollow();
    if (following) {
      view.current.x = w / 2 - (following.x + 0.5) * view.current.tile;
      view.current.y = h / 2 - (following.y + 0.5) * view.current.tile;
      clamp();
    }
    const { tile, x: ox, y: oy } = view.current;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, w, h);

    const art = artRef.current;
    if (!art) return;
    const visible: Bounds = { x: -ox / tile, y: -oy / tile, w: w / tile, h: h / tile };
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(tile, tile);
    ctx.imageSmoothingEnabled = tile < 24;
    ctx.drawImage(art.ground, 0, 0, COLS, ROWS);

    const objects: PaintedObject[] = [];
    const overview = tile <= fitTile() * 1.05;
    for (const scenery of paintedFeatures) {
      const { bounds, feature } = scenery;
      if (!overlaps(bounds, visible)) continue;
      if (feature?.item && latest.current.isGone(feature.id)) continue;
      objects.push(scenery);
    }
    for (const bird of swimmingDucks(time)) {
      if (overlaps(bird.bounds, visible)) objects.push(bird);
    }
    const portraits: PaintedObject[] = [];
    const labels: { actor: Actor; bounds: Bounds }[] = [];
    const occupiedPlaces = new Set<string>();
    for (const actor of latest.current.getActors()) {
      if (actor.occupiedPlace) occupiedPlaces.add(actor.occupiedPlace);
      const x = actor.x + 0.5;
      if (overview && actor.indoors && !actor.selected) continue;
      const feet = actor.y + 0.5;
      const width = actor.width ?? 1.55;
      const bounds = actor.indoors
        ? { x: x - width / 2, y: feet - width, w: width, h: width }
        : anchored(actor.sprite, x, feet, width);
      const object = { sprite: actor.sprite, bounds, depth: feet, actorId: actor.id, portrait: !!actor.indoors };
      if (actor.ring) {
        ctx.beginPath();
        ctx.arc(x, actor.y + 0.5, actor.ring, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 246, 201, 0.08)";
        ctx.fill();
        ctx.setLineDash([6 / tile, 6 / tile]);
        ctx.strokeStyle = "rgba(255, 246, 201, 0.85)";
        ctx.lineWidth = 1.5 / tile;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (actor.indoors) portraits.push(object);
      else objects.push(object);
      labels.push({ actor, bounds });
    }
    objects.sort((a, b) => a.depth - b.depth);
    // At-home portraits float over the roof regardless of the household's depth.
    objects.push(...portraits);
    for (const object of objects) {
      const { sprite, tree, bounds, portrait, feature, outline, depth } = object;
      if (object === campfireEffect) {
        paintCampfire(ctx, art, time);
      } else if (object === fountainEffect) {
        paintFountain(ctx, art, time);
      } else if (object === campFlagEffect) {
        paintCampFlag(ctx, art, time);
      } else if (tree !== undefined) {
        paintTree(ctx, art, tree, bounds, time);
      } else if (sprite) {
        if (portrait) paintPortrait(ctx, art, sprite, bounds);
        else paintSprite(ctx, art, sprite, bounds, object.flipX);
      } else if (feature?.foreground && outline && labels.some(({ actor, bounds: actorBox }) =>
        !actor.indoors && actor.y + 0.5 < depth && overlaps(actorBox, bounds))) {
        // Restore only the foreground silhouette over a walker behind the landmark.
        ctx.save();
        ctx.clip(outline);
        ctx.drawImage(art.ground, 0, 0, COLS, ROWS);
        ctx.restore();
      }
    }
    paintChimneySmoke(ctx, art, time, occupiedPlaces);
    painted.current = objects;
    if (latest.current.placingPoi) {
      ctx.fillStyle = "rgba(12, 29, 32, 0.36)";
      ctx.fillRect(0, 0, COLS, ROWS);
      ctx.fillStyle = "rgba(71, 224, 199, 0.48)";
      ctx.fill(dropCells);
      ctx.strokeStyle = "#cbfff0";
      ctx.lineWidth = Math.min(1.25 / tile, 0.10);
      ctx.stroke(dropCells);
      ctx.restore();
      return;
    }
    ctx.restore();

    const bubbleBoxes: Bounds[] = [];
    // Give the selected speaker first choice of space in a crowded street.
    labels.sort((a, b) => Number(b.actor.selected) - Number(a.actor.selected));
    for (const { actor, bounds } of labels) {
      const cx = ox + (bounds.x + bounds.w / 2) * tile;
      const topOfSprite = oy + bounds.y * tile;
      const bottom = oy + (bounds.y + bounds.h) * tile;
      if (actor.selected) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#fff6c9";
        ctx.beginPath();
        ctx.ellipse(cx, bottom, bounds.w * tile * 0.56, 0.17 * tile, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (actor.bubble && tile >= 9 && (!overview || actor.selected)) {
        ctx.font = `600 12px ${UI_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const width = ctx.measureText(actor.bubble).width + 14;
        // Above the building for someone indoors, above their head otherwise.
        const top = actor.indoors
          ? Math.min(oy + actor.indoors.top * tile, topOfSprite) - 25
          : topOfSprite - 25;
        const box = { x: cx - width / 2 - 2, y: top, w: width + 4, h: 24 };
        if (!bubbleBoxes.some((other) => overlaps(other, box))) {
          bubbleBoxes.push(box);
          // Parchment with a timber edge, like the side panel, and a tail to the speaker.
          ctx.beginPath();
          ctx.roundRect(cx - width / 2, top, width, 19, 6);
          ctx.moveTo(cx - 4, top + 18.5);
          ctx.lineTo(cx, top + 23);
          ctx.lineTo(cx + 4, top + 18.5);
          ctx.fillStyle = "rgba(36, 22, 12, 0.3)";
          ctx.save();
          ctx.translate(0, 2);
          ctx.fill();
          ctx.restore();
          ctx.fillStyle = "#f8edcf";
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "#5c3a21";
          ctx.stroke();
          ctx.fillStyle = "#f8edcf";
          ctx.fillRect(cx - 3.2, top + 17, 6.4, 2.6);
          ctx.lineWidth = 1;
          ctx.fillStyle = "#3b2a1c";
          ctx.fillText(actor.bubble, cx, top + 10);
        }
      }
      // Names show at any zoom where the bubbles do: several villagers look much alike.
      if (tile >= 9 && (!overview || actor.selected)) {
        ctx.font = `700 12px ${NAME_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.lineWidth = 3;
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(36, 22, 12, 0.85)";
        ctx.strokeText(actor.name, cx, bottom + 2);
        ctx.fillStyle = "#fff4d6";
        ctx.fillText(actor.name, cx, bottom + 2);
        ctx.lineWidth = 1;
        ctx.lineJoin = "miter";
      }
    }

    const mark = highlightRef.current;
    if (mark) {
      const left = Math.round(ox + mark.x * tile);
      const top = Math.round(oy + mark.y * tile);
      const width = Math.round(mark.w * tile);
      const height = Math.round(mark.h * tile);
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.strokeRect(left, top, width, height);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff6c9";
      ctx.strokeRect(left, top, width, height);
      ctx.lineWidth = 1;
    }
  };

  const requestDraw = () => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  };

  useEffect(() => {
    let active = true;
    loadArt().then((art) => {
      if (!active) return;
      artRef.current = art;
      requestDraw();
    }).catch(() => {
      if (active) setArtFailed(true);
    });
    return () => { active = false; };
    // The draw callback reads the current camera and simulation from refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAttempt]);

  const apply = () => {
    clamp();
    requestDraw();
  };

  /** Zoom by `factor`, keeping the map point under (cx, cy) where it is. */
  const zoomAt = (factor: number, cx: number, cy: number) => {
    const v = view.current;
    const tile = Math.min(MAX_TILE, Math.max(fitTile(), v.tile * factor));
    v.x = cx - ((cx - v.x) / v.tile) * tile;
    v.y = cy - ((cy - v.y) / v.tile) * tile;
    v.tile = tile;
    apply();
  };

  const zoomCentre = (factor: number) => zoomAt(factor, size.current.w / 2, size.current.h / 2);

  /** Frame the walled village. */
  const showVillage = () => {
    const { w, h } = size.current;
    const v = view.current;
    const framed = Math.min(w / (VILLAGE.w + 4), h / (VILLAGE.h + 4));
    v.tile = Math.min(OPEN_MAX_TILE, Math.max(OPEN_MIN_TILE, framed));
    v.x = w / 2 - (VILLAGE.x + VILLAGE.w / 2) * v.tile;
    v.y = h / 2 - (VILLAGE.y + VILLAGE.h / 2) * v.tile;
    apply();
  };

  const showAll = () => {
    view.current.tile = fitTile();
    apply();
  };

  useEffect(() => {
    highlightRef.current = highlight;
    requestDraw();
    // `requestDraw` only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, placingPoi]);

  // Redraw on every simulation frame, so actors are seen to move.
  useEffect(
    () => subscribeFrame(requestDraw),
    // `requestDraw` only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subscribeFrame],
  );

  useEffect(() => {
    const viewport = viewportRef.current!;
    const canvas = canvasRef.current!;

    const observer = new ResizeObserver(() => {
      const w = viewport.clientWidth;
      const h = viewport.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (view.current.tile === 0) showAll();
      else apply();
    });
    observer.observe(viewport);

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      observer.disconnect();
      viewport.removeEventListener("wheel", onWheel);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
    // The helpers only read refs, so this runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const local = (event: ReactPointerEvent) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size === 0) press.current = { moved: 0, multi: false };
    else press.current.multi = true;
    pointers.current.set(event.pointerId, local(event));
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = local(event);
    const v = view.current;

    if (pointers.current.size === 1) {
      v.x += now.x - before.x;
      v.y += now.y - before.y;
      const wasTap = press.current.moved <= TAP_SLOP;
      press.current.moved += Math.hypot(now.x - before.x, now.y - before.y);
      if (wasTap && press.current.moved > TAP_SLOP) latest.current.onUserMove();
      pointers.current.set(event.pointerId, now);
      apply();
      return;
    }

    // Two fingers: zoom by how the gap changed, and follow the midpoint.
    const other = [...pointers.current.entries()].find(([id]) => id !== event.pointerId)![1];
    const gapBefore = Math.hypot(before.x - other.x, before.y - other.y) || 1;
    const gapNow = Math.hypot(now.x - other.x, now.y - other.y) || 1;
    const midBefore = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
    const midNow = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    v.x += midNow.x - midBefore.x;
    v.y += midNow.y - midBefore.y;
    pointers.current.set(event.pointerId, now);
    zoomAt(gapNow / gapBefore, midNow.x, midNow.y);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const at = pointers.current.get(event.pointerId);
    pointers.current.delete(event.pointerId);
    if (!at || event.type === "pointercancel") return;
    if (pointers.current.size > 0 || press.current.multi || press.current.moved > TAP_SLOP) return;
    const v = view.current;
    const x = Math.floor((at.x - v.x) / v.tile);
    const y = Math.floor((at.y - v.y) / v.tile);
    const art = artRef.current;
    const hit = art && pickSprite(painted.current, art, (at.x - v.x) / v.tile, (at.y - v.y) / v.tile);
    latest.current.onTap({
      tile: inBounds(x, y) ? { x, y } : null,
      actorId: hit?.actorId ?? null,
      feature: hit?.feature,
    });
  };

  return (
    <div className="vm">
      <div
        ref={viewportRef}
        className={placingPoi ? "vm-viewport vm-placing" : "vm-viewport"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={canvasRef} className="vm-canvas" />
      </div>

      {artFailed && (
        <div className="vm-banner" role="alert">
          Village artwork could not load.
          <button onClick={() => { setArtFailed(false); setLoadAttempt(loadAttempt + 1); }}>Retry</button>
        </div>
      )}
      {props.banner && <div className="vm-banner">{props.banner}</div>}

      <div className="vm-zoom">
        {props.tools}
        <button type="button" aria-label="Zoom in" onClick={() => zoomCentre(1.4)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomCentre(1 / 1.4)}>
          −
        </button>
        <button
          type="button"
          aria-label="Go to the village"
          onClick={() => {
            latest.current.onUserMove();
            showVillage();
          }}
        >
          <SpriteIcon sprite="cottage" size={26} />
        </button>
        <button type="button" aria-label="Show the whole map" onClick={showAll}>
          ⤢
        </button>
      </div>
    </div>
  );
}
