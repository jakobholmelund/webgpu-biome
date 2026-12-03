import assert from "node:assert/strict";
import { test } from "node:test";
import { BLADE, NEEDLE, SHOOT_WOOD, closeShoot } from "../src/closeShoots.ts";
import { Builder, SPRAY_FOOT, cardPieces } from "../src/geometry.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { growSeasonalTree } from "../src/seasonal.ts";
import { SCAN_LOOKS, type ScanLook, checkScanLook } from "../src/scans.ts";
import { NEAR_CARDS, SPRAY_COLS, drawCloseOrgans } from "../src/sprays.ts";

const root = [2, 3, 4];

function shoot(needles: boolean, seed = 4711, needlesPerFascicle?: ScanLook["needlesPerFascicle"]) {
  const b = new Builder({ position: 3, aDab: 4, aNormal: 4, aOffset: 4, aTangent: 4, aLimb: 4 });
  b.begin();
  b.setNode(5);
  closeShoot(b, { needles, needlesPerFascicle, paired: false, length: 0.1, hang: 0 }, root, [1, 0, 0], [1, 0, 0], 0.2, [0, 1, 0], 2, seed);
  b.end();
  return b.done();
}

test("an invalid host fascicle count falls back to paired needles", () => {
  const invalid: Partial<ScanLook> = JSON.parse('{"needlesPerFascicle":0}');
  assert.match(checkScanLook(invalid).join(" "), /needlesPerFascicle/);
  assert.deepEqual(shoot(true, 817, invalid.needlesPerFascicle), shoot(true, 817, 2));
});

test("every organ on a close shoot shares one woody attachment through wind and LOD", () => {
  for (const needles of [false, true]) {
    const { attributes: a, index, vertexNodes } = shoot(needles);
    const points = a.position.array;
    const materials = new Set<number>();
    for (let i = 0; i < points.length / 3; i++) {
      assert.equal(vertexNodes![i], 5);
      assert.deepEqual(Array.from(a.aTangent.array.subarray(4 * i, 4 * i + 3)), root);
      assert.equal(a.aLimb.array[4 * i + 3], 2);
      assert.equal(a.aDab.array[4 * i + 2], 0);
      assert.equal(a.aDab.array[4 * i + 3], a.aDab.array[3]);
      const distance = Math.hypot(...root.map((r, k) => points[3 * i + k] - r));
      assert.ok(Number.isFinite(distance) && distance < 0.55);
      materials.add(a.aOffset.array[4 * i + 3]);
    }
    assert.deepEqual(materials, new Set(needles ? [SHOOT_WOOD, BLADE, NEEDLE] : [SHOOT_WOOD, BLADE]));
    assert.ok(index.every(i => i < points.length / 3));
    assert.ok(index.length / 3 < 200, "bounded triangles per shoot");
    assert.deepEqual(shoot(needles).attributes.position.array, points);
    assert.notDeepEqual(shoot(needles, 4712).attributes.position.array, points);
  }
});

test("actual pine needles grow around the twig and both needles of a fascicle share their base", () => {
  const a = shoot(true).attributes;
  const pos = a.position.array, tag = a.aOffset.array;
  const needles: number[] = [];
  for (let i = 0; i < pos.length / 3; i++) if (tag[i * 4 + 3] === NEEDLE) needles.push(i);
  assert.equal(needles.length % 12, 0);
  const sides = new Set<number>();
  for (let i = 0; i < needles.length; i += 12) {
    const foot = needles[i] * 3, partner = needles[i + 6] * 3, tip = needles[i + 5] * 3;
    assert.deepEqual(pos.subarray(foot, foot + 3), pos.subarray(partner, partner + 3));
    const dy = pos[tip + 1] - pos[foot + 1], dz = pos[tip + 2] - pos[foot + 2];
    const length = Math.hypot(pos[tip] - pos[foot], dy, dz);
    assert.ok(length > 0.055 && length < 0.14);
    sides.add(Math.floor((Math.atan2(dz, dy) + Math.PI) * 2 / Math.PI) % 4);
  }
  assert.ok(sides.size >= 3);
});

test("Monterey, Torrey and eastern white pines have their species' needle count at every fascicle", () => {
  for (const [name, count] of [["Monterey pine", 3], ["Torrey pine", 5], ["Eastern white pine", 5]] as const) {
    const a = shoot(true, 417, SCAN_LOOKS[name].needlesPerFascicle).attributes;
    const pos = a.position.array;
    const roots = new Map<string, number>();
    for (let i = 0; i < pos.length / 3; i++) {
      if (a.aOffset.array[4 * i + 3] !== NEEDLE) continue;
      const key = pos.subarray(i * 3, i * 3 + 3).join(",");
      roots.set(key, (roots.get(key) ?? 0) + 1);
    }
    const fascicles = [...roots.values()].filter(n => n > 1);
    assert.ok(fascicles.length >= 3);
    assert.ok(fascicles.every(n => n === count));
  }
});

test("drawn needles and leaf fallback fill four registered subpictures and preserve adjoining spray cells", () => {
  const n = 128, width = SPRAY_COLS * n;
  for (const name of ["Stone pine", "Oak"]) {
    const out = { data: new Uint8Array(width * n * 4), width, height: n };
    drawCloseOrgans(out, 0, n, undefined, SCAN_LOOKS[name]);
    const left = (NEAR_CARDS - 1) * n;
    const counts = Array(4).fill(0);
    for (let y = 0; y < n; y++) for (let x = 0; x < width; x++) {
      const alpha = out.data[(width * y + x) * 4 + 3];
      if (!alpha) continue;
      assert.ok(x >= left && x < left + n);
      const tile = Number(x >= left + n / 2) + 2 * Number(y >= n / 2);
      if (alpha >= 64) counts[tile]++;
    }
    for (const count of counts) assert.ok(count > 100 && count < 0.8 * (n / 2) ** 2);
  }
});

test("only sprites at an actual replacement shoot yield at arm's length", () => {
  const sp = ALL_SPECIES.find(s => s.name === "Stone pine")!;
  const tree = growSeasonalTree(sp, sp, 37);
  const length = 0.14;
  const fixed = { half: 0.3, fill: 0.9, most: 28, big: 2, bigSize: 1.2, hang: 0, rise: 0.8,
    close: { length, needles: true, paired: false, hang: 0 } };
  const { attributes: a } = cardPieces([tree], 5, 0.8, undefined, [fixed]);
  const attachments = new Map<string, Float32Array>();
  const fading = new Map<string, number[]>();
  let untouched = 0;
  for (let i = 0; i < a.position.array.length / 3; i++) {
    const tag = a.aOffset.array[4 * i + 3];
    const tangent = a.aTangent.array.subarray(4 * i, 4 * i + 3);
    if (tag < 0) attachments.set(tangent.join(","), tangent);
    if (tag === 0.25) untouched++;
    if (tag !== 0.375) continue;
    const half = a.aDab.array[4 * i + 2];
    const foot = [0, 1, 2].map(k => a.position.array[3 * i + k] - tangent[k] * SPRAY_FOOT * half);
    fading.set(foot.join(","), foot);
  }
  assert.ok(untouched > 0 && fading.size > 0 && attachments.size > 0);
  const roots = [...attachments.values()];
  for (const p of fading.values()) {
    assert.ok(roots.some(q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= 1.25 * length + 1e-5));
  }
});

test("the thick oak midrib transmits less sky than the surrounding blade", () => {
  const n = 256, width = SPRAY_COLS * n;
  const out = { data: new Uint8Array(width * n * 4), width, height: n };
  drawCloseOrgans(out, 0, n, undefined, SCAN_LOOKS.Oak);
  const left = (NEAR_CARDS - 1) * n;
  for (let tile = 0; tile < 4; tile++) {
    const x = left + (tile % 2) * n / 2 + n / 4, y = Math.floor(tile / 2) * n / 2 + n / 4;
    const mid = (y * width + x) * 4;
    const side = mid + 12 * 4;
    assert.ok(out.data[mid + 3] > 200 && out.data[side + 3] > 200);
    assert.ok(out.data[side + 2] - out.data[mid + 2] > 65);
  }
});
