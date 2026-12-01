import assert from "node:assert/strict";
import test from "node:test";
import { COLS, FEATURES, HOMES, ROWS, TERRAIN, isWalkable, tileAtPixel } from "../src/world/map.ts";
import { PLACES, placeById } from "../src/world/places.ts";
import { findPath } from "../src/world/path.ts";

const start = placeById("square").tile;
function flood(allow) {
  const seen = new Set();
  const pending = [start];
  while (pending.length) {
    const { x, y } = pending.pop();
    const key = y * COLS + x;
    if (!isWalkable(x, y) || !allow(x, y) || seen.has(key)) continue;
    seen.add(key);
    pending.push({ x: x - 1, y }, { x: x + 1, y }, { x, y: y - 1 }, { x, y: y + 1 });
  }
  return seen;
}

test("all marked ground, home entrances, destinations and harvest positions are connected", () => {
  const reached = flood(() => true);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    assert.equal(isWalkable(x, y), reached.has(y * COLS + x));
  }
  for (const { id, tile } of PLACES) assert.ok(findPath(start, tile), id);
  const assigned = new Set(PLACES.flatMap(place => place.harvest));
  for (const [id, home] of Object.entries(HOMES)) assert.ok(findPath(start, home.door), id);
  for (const f of FEATURES.filter(feature => feature.item)) {
    assert.ok(assigned.has(f), f.id + " has no harvesting place");
    const work = f.workTile ?? f;
    assert.ok(reached.has(work.y * COLS + work.x), f.id);
    if (f.workTile) assert.equal(isWalkable(f.x, f.y), false, f.name);
  }
  for (const id of ["garden", "wheatfield", "cabbagefield", "cornfield", "pumpkinpatch", "forestroad", "camp", "statue"]) {
    assert.ok(placeById(id).harvest.length, id);
  }
});

test("the bridge is the only route to the far bank", () => {
  const hut = placeById("hut").tile;
  assert.ok(findPath(start, hut).some(({ x, y }) => TERRAIN[y][x] === "bridge"));
  const withoutBridge = flood((x, y) => TERRAIN[y][x] !== "bridge");
  assert.equal(withoutBridge.has(hut.y * COLS + hut.x), false);
  for (const [px, py] of [[1055,590], [1042,694], [1132,880], [140,968], [409,456], [695,445], [625,633]]) {
    const tile = tileAtPixel(px, py);
    assert.equal(findPath(start, tile), null);
    assert.equal(findPath(tile, start), null);
  }
});
