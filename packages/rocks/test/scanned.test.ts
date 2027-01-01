import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { COVER, SHEETS } from "../src/scanned/catalogue.ts";
import { CLIFFS_SHEETS } from "../src/scanned/cliffs.ts";
import { COAST_SHEETS } from "../src/scanned/coast.ts";
import { DESERT_SHEETS } from "../src/scanned/desert.ts";
import {
  MAX_SCANNED_ASSETS, SCANNED, SCANNED_CLIFFS, SCANNED_COAST, SCANNED_DESERT, SCANNED_STRIDE, type ScannedAsset, type ScannedPlacement, createScannedCollider, createScannedRocks, dice, packScannedRocks, scannedCover, scannedGroup, strewScanned,
} from "../src/scanned/index.ts";
import { inflate, readScannedMesh } from "../src/scanned/mesh.ts";

/** The woodland's, and every group's. */
const ALL = Object.values(SCANNED) as ScannedAsset[], EVERY = [SCANNED, SCANNED_DESERT, SCANNED_COAST, SCANNED_CLIFFS].flatMap((g) => Object.values(g) as ScannedAsset[]), file = (url: string) => fileURLToPath(url);
const flat = () => 0;
const lie = (asset: ScannedAsset, more: Partial<ScannedPlacement> = {}, ground: (x: number, z: number) => number = flat) => packScannedRocks([{ x: 0, z: 0, asset, yaw: 0, seed: 0.5, ...more }], ALL, ground);

test("every thing's files are there, and none takes more than 700 KB", () => {
  for (const a of EVERY) {
    const files = [a.mesh, a.sheet.colour, a.sheet.normal, a.sheet.more];
    for (const f of files) assert.ok(existsSync(file(f)), f);
    assert.ok(files.reduce((s, f) => s + statSync(file(f)).size, 0) < 700_000, a.name);
    assert.ok(a.credit.length > 10, a.name);
  }
  for (const f of COVER.layers.flat()) assert.ok(existsSync(file(f)), f);
  for (const g of [SHEETS, DESERT_SHEETS, COAST_SHEETS, CLIFFS_SHEETS]) assert.ok(Object.keys(g).length <= 12);
  // (Each group fits in one set of rocks, and no two groups give a thing or a sheet the same name.)
  for (const g of [SCANNED, SCANNED_DESERT, SCANNED_COAST, SCANNED_CLIFFS]) assert.ok(Object.keys(g).length <= MAX_SCANNED_ASSETS);
  assert.equal(new Set(EVERY.map((a) => a.name)).size, EVERY.length);
  const sheets = [SHEETS, DESERT_SHEETS, COAST_SHEETS, CLIFFS_SHEETS].flatMap((g) => Object.keys(g));
  assert.equal(new Set(sheets).size, sheets.length);
});

test("a mesh reads back whole: four levels, each coarser and further off, inside its bounds", async () => {
  for (const a of EVERY) {
    const m = readScannedMesh(await inflate(readFileSync(file(a.mesh))), a);
    assert.equal(m.levels.length, 4, a.name);
    let last = { corners: Infinity, off: 0 };
    a.levels.forEach((l, i) => {
      assert.ok(l.corners < last.corners, `${a.name} level ${i}`);
      assert.ok(l.off >= last.off * 0.9, `${a.name} level ${i} is nearer the scan than the finer one`);
      last = l;
      const v = m.levels[i];
      for (let k = v.firstCorner; k < v.firstCorner + v.corners; k++) assert.ok(m.index[k] < l.vertices, a.name);
    });
    let top = -Infinity, wide = 0;
    for (let k = 0; k < a.levels[0].vertices; k++) {
      const [x, y, z] = [0, 1, 2].map((c) => (m.place[k * 4 + c] / 32767) * a.size);
      top = Math.max(top, y); wide = Math.max(wide, Math.hypot(x, z));
    }
    // (Far off a small stone can be one triangle seen from both sides, whose ways cancel out in the file.)
    for (let k = 0; k < m.normal.length; k += 4) assert.ok(Math.abs(Math.hypot(m.normal[k], m.normal[k + 1], m.normal[k + 2]) / 127 - 1) < 0.02, `${a.name}'s corner ${k / 4} faces no way`);
    assert.ok(Math.abs(top - a.bounds.top) < 0.05 && wide < a.bounds.radius * 1.05 + 0.03, `${a.name}: ${top} ${wide}`);
  }
});

test("a thing on a slope leans with it, and no side of its foot stands clear", () => {
  const a = SCANNED.boulderErratic, hill = (x: number) => 0.4 * x, row = lie(a, {}, hill);
  assert.equal(row.length, SCANNED_STRIDE);
  assert.ok(Math.abs(Math.hypot(row[4], row[5], row[6], row[7]) - 1) < 1e-5);
  // Up, turned as it is, leans down the slope.
  const up = [2 * (row[4] * row[5] - row[7] * row[6]), 1 - 2 * (row[4] ** 2 + row[6] ** 2)];
  assert.ok(up[0] < -0.1 && up[0] > -0.4 && up[1] > 0.9, String(up));
  assert.ok(row[1] < 0 && row[1] > -(a.bounds.under + a.bounds.top * 0.3));
  assert.ok(Math.abs(lie(a)[1]) < 1e-6);
  // Something small on rough ground is not let down out of sight.
  const small = lie(SCANNED.pebbles, {}, (x, z) => 0.1 * Math.sin(x * 9) * Math.cos(z * 7));
  assert.ok(small[1] > -SCANNED.pebbles.bounds.top * 0.6);
});

test("what cannot be placed is said, not drawn wrong", () => {
  assert.throws(() => packScannedRocks([{ x: 0, z: 0, asset: "marble" }], ALL), /marble/);
  assert.throws(() => packScannedRocks([{ x: 0, z: 0, asset: 0, scale: 0 }], ALL), /scale/);
  assert.throws(() => createScannedRocks({ instances: new Float32Array(7), assets: ALL }), /rows of 12/);
  assert.throws(() => createScannedRocks({ instances: lie(ALL[ALL.length - 1]), assets: ALL.slice(0, 1) }), /there are 1/);
});

test("a walker goes round a boulder and over a pebble", () => {
  const a = SCANNED.boulderErratic, c = createScannedCollider(lie(a, { x: 5 }), ALL);
  assert.ok(Math.abs(c.topAt(5, 0) - a.bounds.top) < a.bounds.top * 0.5);
  assert.equal(c.topAt(9, 0), -Infinity);
  const [x, z] = c.push(5.2, 0.1, 0.3, 0);
  assert.ok(Math.hypot(x - 5, z) > 0.7, `${x} ${z}`);
  for (let k = 0; k < 12; k++) assert.ok(!(c.topAt(x + 0.3 * Math.cos((k / 6) * Math.PI), z + 0.3 * Math.sin((k / 6) * Math.PI)) > 0.4));
  assert.deepEqual(c.push(8.5, 0, 0.3, 0), [8.5, 0]);
  assert.deepEqual(createScannedCollider(lie(SCANNED.pebbles), ALL).push(0, 0, 0.3, 0), [0, 0]);
});

test("the ground under a thing is taken, and the ground beside it is sheltered", () => {
  const g = scannedCover(lie(SCANNED.boulderErratic), ALL, { x0: -5, z0: -5, width: 10, depth: 10, cell: 0.5 });
  const at = (x: number, z: number) => Math.floor((z + 5) / 0.5) * g.nx + Math.floor((x + 5) / 0.5);
  assert.equal(g.under[at(0.1, 0.1)], 1);
  assert.equal(g.under[at(4, 4)], 0);
  assert.ok(g.halo[at(0.1, 0.1)] > 0.9 && g.halo[at(4, 4)] === 0 && g.halo.some((h) => h > 0.2 && h < 0.8));
});

test("the same seed strews the same stones", () => {
  const go = () => strewScanned({ x0: -20, z0: -20, width: 40, depth: 40, spacing: 5, seed: 4, at: (x, z, roll) => (roll() < 0.4 ? scannedGroup({ x, z, main: SCANNED.boulderRugged, beside: [SCANNED.stoneAngular], crumbs: [SCANNED.cobbles], roll }) : null) });
  const a = go();
  assert.deepEqual(a, go());
  assert.ok(a.length > 40 && a.length < 300, String(a.length));
  const roll = dice(3), many = Array.from({ length: 4000 }, roll), mean = many.reduce((s, v) => s + v, 0) / 4000;
  assert.ok(Math.abs(mean - 0.5) < 0.03 && Math.min(...many) >= 0 && Math.max(...many) <= 1, String(mean));
});

test("without pictures it says so, stands empty, and lets go", async () => {
  const r = createScannedRocks({ instances: lie(SCANNED.stump), assets: ALL });
  assert.equal(r.count, 1);
  assert.equal(await r.ready, false);
  r.setInstances(packScannedRocks([{ x: 0, z: 0, asset: 0 }, { x: 1, z: 0, asset: 1 }], ALL));
  assert.equal(r.count, 2);
  r.dispose();
  r.dispose();
});
