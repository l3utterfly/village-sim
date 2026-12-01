/**
 * Finding a way across the map.
 *
 * Roads are cheaper to walk than grass, and grass cheaper than woods or
 * fields, so villagers keep to the roads when it is not much longer.
 */
import { COLS, ROWS, TERRAIN, inBounds, isWalkable, type Terrain } from "./map.ts";

export type Tile = { x: number; y: number };

const STEP_COST: Record<Terrain, number> = {
  path: 1,
  plaza: 1,
  bridge: 1,
  grass: 1.7,
  forest: 2.4,
  rock: 2.4,
  soil: 2.6,
  water: Infinity,
  wall: Infinity,
};

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** The walkable tile nearest to `tile`, which may be `tile` itself. */
export function nearestWalkable(tile: Tile): Tile {
  for (let radius = 0; radius < Math.max(COLS, ROWS); radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        if (isWalkable(tile.x + dx, tile.y + dy)) return { x: tile.x + dx, y: tile.y + dy };
      }
    }
  }
  throw new Error("The map has no walkable tile");
}

/** A small binary heap of [cost, tile index] pairs, cheapest first. */
class Heap {
  private items: [number, number][] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: [number, number]): void {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent][0] <= items[i][0]) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }

  pop(): [number, number] {
    const items = this.items;
    const first = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let least = i;
        if (left < items.length && items[left][0] < items[least][0]) least = left;
        if (right < items.length && items[right][0] < items[least][0]) least = right;
        if (least === i) break;
        [items[least], items[i]] = [items[i], items[least]];
        i = least;
      }
    }
    return first;
  }
}

/**
 * The cheapest way from `from` to `to`, as the tiles to step on in order. It
 * leaves out `from` and ends with `to`; it is empty when they are the same
 * tile, and null when there is no way through.
 */
export function findPath(from: Tile, to: Tile): Tile[] | null {
  if (!isWalkable(from.x, from.y) || !isWalkable(to.x, to.y)) return null;
  const start = from.y * COLS + from.x;
  const goal = to.y * COLS + to.x;
  if (start === goal) return [];

  // Doubles, to match the costs in the heap exactly: a rounded copy would make live entries look stale.
  const cost = new Float64Array(COLS * ROWS).fill(Infinity);
  const cameFrom = new Int32Array(COLS * ROWS).fill(-1);
  const open = new Heap();
  cost[start] = 0;
  open.push([0, start]);

  while (open.size > 0) {
    const [spent, index] = open.pop();
    if (index === goal) break;
    if (spent > cost[index]) continue;
    const x = index % COLS;
    const y = (index - x) / COLS;
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny) || !isWalkable(nx, ny)) continue;
      const next = ny * COLS + nx;
      const total = spent + STEP_COST[TERRAIN[ny][nx]];
      if (total < cost[next]) {
        cost[next] = total;
        cameFrom[next] = index;
        open.push([total, next]);
      }
    }
  }

  if (cameFrom[goal] === -1) return null;
  const path: Tile[] = [];
  for (let index = goal; index !== start; index = cameFrom[index]) {
    path.push({ x: index % COLS, y: Math.floor(index / COLS) });
  }
  return path.reverse();
}
