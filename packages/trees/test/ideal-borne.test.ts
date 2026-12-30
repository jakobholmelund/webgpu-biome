import assert from "node:assert/strict";
import test from "node:test";
import { leafReachAndBase } from "../src/cambium.ts";
import { ALL_SPECIES, growCambiumTree, type GrownTree } from "../src/index.ts";

/** A tree's sprays: the middle of each, and its leaf area as the square of its length (m2). */
const sprays = (tree: GrownTree) => {
  const t = tree.cambium!.twigs;
  return Array.from({ length: t.count }, (_, i) => {
    const e = 0.45 * t.scale[i];
    return { x: t.x[i] + e * t.dx[i], y: t.y[i] + e * t.dy[i], z: t.z[i] + e * t.dz[i], long: t.scale[i], area: t.scale[i] ** 2 };
  });
};
const total = (all: { area: number }[]) => all.reduce((sum, q) => sum + q.area, 0);

/** The largest hole one sees through a crown from any of four sides, as a share of it: sky with leaves over it, under it and to both sides. */
function largestHole(all: ReturnType<typeof sprays>, height: number): number {
  const cell = height / 90, n = 180;
  let worst = 0;
  for (let side = 0; side < 4; side++) {
    const c = Math.cos(side * Math.PI / 4), s = Math.sin(side * Math.PI / 4), leaf = new Uint8Array(n * n);
    for (const q of all) {
      const u = n / 2 + (q.x * c + q.z * s) / cell, v = q.y / cell, r = Math.max(0.7, 0.35 * q.long / cell);
      for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(n - 1, v + r); j++) for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(n - 1, u + r); i++) if ((i - u) ** 2 + (j - v) ** 2 <= r * r) leaf[j * n + i] = 1;
    }
    // Which cells have leaves on all four sides.
    const sides = new Uint8Array(n * n);
    for (let a = 0; a < n; a++) for (const [from, step, bit] of [[a * n, 1, 1], [a * n + n - 1, -1, 2], [a, n, 4], [(n - 1) * n + a, -n, 8]]) {
      for (let k = 0, at = from, met = false; k < n; k++, at += step) {
        met ||= leaf[at] === 1;
        if (met) sides[at] |= bit;
      }
    }
    const crown = sides.reduce((sum, b) => sum + (b === 15 ? 1 : 0), 0);
    for (let i = 0; i < n * n; i++) {
      let size = 0;
      for (const next = [i]; next.length; ) {
        const at = next.pop()!;
        if (sides[at] !== 15 || leaf[at]) continue;
        leaf[at] = 1;
        size++;
        next.push(at - 1, at + 1, at - n, at + n);
      }
      worst = Math.max(worst, size / crown);
    }
  }
  return worst;
}

/** How thick the leaves stand in a crown's masses: the leaf area in a cubic metre round a spray (within 0.045 of the height), that a quarter of them have or more. */
function inMasses(all: ReturnType<typeof sprays>, height: number): number {
  const r = 0.045 * height, round = (4 / 3) * Math.PI * r ** 3;
  const thick = all.filter((_, i) => i % 5 === 0).map((p) => total(all.filter((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2 < r * r)) / round).sort((a, b) => a - b);
  return thick[Math.floor(0.75 * thick.length)];
}

for (const [name, thick] of [["Pacific madrone", 7.5], ["Bigleaf maple", 4.2]] as const) test(`a perfected ${name} carries its leaves in full clumps, and is as broad as it is asked to be`, () => {
  const sp = ALL_SPECIES.find((s) => s.name === name)!, natural = total(sprays(growCambiumTree(sp, sp, 31)));
  for (const seed of [7, 31]) {
    const tree = growCambiumTree(sp, sp, seed, undefined, { ideal: 1 }), all = sprays(tree), t = tree.cambium!.twigs;
    const hole = largestHole(all, sp.height), dense = inMasses(all, sp.height), leaves = total(all) / natural;
    const { reach, base } = leafReachAndBase(Float64Array.from({ length: 3 * t.count }, (_, k) => {
      const i = Math.floor(k / 3);
      return [t.x[i] + t.scale[i] * t.dx[i], t.y[i] + t.scale[i] * t.dy[i], t.z[i] + t.scale[i] * t.dz[i]][k % 3];
    }));
    const got = `${name} seed ${seed}: hole ${hole.toFixed(3)}, ${dense.toFixed(1)} m2 in a m3, ${leaves.toFixed(2)} of the leaves, reach ${(reach / sp.crownRadius).toFixed(2)}, base ${(base / sp.height).toFixed(2)}`;
    // (Of masses set evenly over the dome, wherever the limbs were: holes of 0.02 to 0.13; 4.8 to 5.9 m2 for the madrone
    // and 2.7 to 2.9 for the maple; 0.50 to 0.76 of the leaves it grows as a natural tree.)
    assert.ok(hole < 0.02, got);
    assert.ok(dense > thick, got);
    assert.ok(leaves > 0.85 && leaves < 1.3, got);
    assert.ok(reach > 0.9 * sp.crownRadius && reach < 1.05 * sp.crownRadius && 2 * reach > 1.1 * sp.height, got);
    assert.ok(base < 0.3 * sp.height, got);
  }
});

test("one crowded top does not end the search for a crown's clumps", () => {
  const sp = ALL_SPECIES.find((s) => s.name === "Pacific madrone")!;
  // (A tree of a golf course, 24 m high and 14 m wide. Its second clump took in 23 % of what the first did, and there the
  // search ended: a tuft on a bare pole, a fifth of the sprays it has as a natural tree.)
  const size = { height: 23.766448634410857, crownRadius: 6.990473114088855, crownBase: 4.193123914962061, trunkRadius: 0.27711487956292635 };
  const stand = { enclosure: 0.5754478666569808, lopsided: 0.3634723912783314, openX: 1, openZ: 0, canopy: 0.9000043610172017, gap: -0.3 };
  const [natural, perfected] = [0, 1].map((ideal) => sprays(growCambiumTree(sp, size, 2657579232, stand, { ideal })));
  const lowest = (all: ReturnType<typeof sprays>) => all.map((q) => q.y).sort((a, b) => a - b)[Math.floor(0.03 * all.length)];
  assert.ok(perfected.length > 0.85 * natural.length, `${perfected.length} sprays of ${natural.length}`);
  assert.ok(lowest(perfected) < lowest(natural) + 0.05 * size.height, `leaves from ${lowest(perfected).toFixed(1)} m, not ${lowest(natural).toFixed(1)}`);
});

/** How much sky is seen through a crown, of any of four sides: the share of it with leaves to its left and to its right, and none there. */
function skyThrough(all: ReturnType<typeof sprays>, height: number): number {
  const cell = height / 90, n = 180;
  let most = 0;
  for (let side = 0; side < 4; side++) {
    const c = Math.cos(side * Math.PI / 4), s = Math.sin(side * Math.PI / 4), leaf = new Uint8Array(n * n);
    for (const q of all) {
      const u = n / 2 + (q.x * c + q.z * s) / cell, v = q.y / cell, r = Math.max(0.7, 0.35 * q.long / cell);
      for (let j = Math.max(0, Math.ceil(v - r)); j <= Math.min(n - 1, v + r); j++) for (let i = Math.max(0, Math.ceil(u - r)); i <= Math.min(n - 1, u + r); i++) if ((i - u) ** 2 + (j - v) ** 2 <= r * r) leaf[j * n + i] = 1;
    }
    let sky = 0, within = 0;
    for (let j = 0; j < n; j++) {
      const row = leaf.subarray(j * n, (j + 1) * n), from = row.indexOf(1), to = row.lastIndexOf(1);
      for (let i = from; from >= 0 && i <= to; i++) [sky, within] = [sky + 1 - row[i], within + 1];
    }
    most = Math.max(most, sky / within);
  }
  return most;
}

test("a perfected maple or madrone as deep as it is wide is closed: no tuft over a gap, no skirt under one", () => {
  for (const [name, height, crownRadius, crownBase] of [
    ["Bigleaf maple", 15.3, 5.5, 2.7], ["Bigleaf maple", 7.5, 3.5, 1.4], ["Pacific madrone", 16.6, 6.9, 3.4], ["Pacific madrone", 13.9, 4.6, 2.2], ["Pacific madrone", 7.9, 3.4, 1],
  ] as const) for (const seed of [7, 31]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!, size = { height, crownRadius, crownBase, trunkRadius: sp.trunkRadius * height / sp.height };
    const sky = skyThrough(sprays(growCambiumTree(sp, size, seed, undefined, { ideal: 1 })), height);
    // (Drawn airy, as their own wide crowns are, 0.074 to 0.174 of them was sky.)
    assert.ok(sky < 0.073, `${name} ${height} m high, seed ${seed}: ${sky.toFixed(3)} of it is sky`);
  }
});
