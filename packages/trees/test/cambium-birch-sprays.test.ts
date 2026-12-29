// The silver birch: a slim spire when young, a dome when old, and no more sprays than show.
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type TreeSize, type TwigInstances } from "../src/index.ts";
import { spraysThatShow } from "../src/cambium/overlap.ts";
import { cambiumTreeAsGrown } from "../src/cambium.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
const open = (height: number): TreeSize => ({ height, crownRadius: height * 0.27, crownBase: height * 0.18, trunkRadius: height * 0.0062 + Math.max(0, height - 6) ** 1.5 * 0.0024 });
const grow = (height: number, seed: number, ideal = 0) => growCambiumTree(birch, open(height), seed, undefined, { ideal });

/** How many squares of 5 cm a crown's leaves lie in, seen level from `sides` sides that the thinning does not look from. */
function covered(t: TwigInstances, sides = 5): number {
  let n = 0;
  for (let v = 0; v < sides; v++) {
    const a = (Math.PI * (v + 0.31)) / sides, seen = new Set<number>();
    for (let k = 0; k < t.count; k++) {
      const r = t.scale[k], sx = t.upy[k] * t.dz[k] - t.upz[k] * t.dy[k], sz = t.upx[k] * t.dy[k] - t.upy[k] * t.dx[k], sy = t.upz[k] * t.dx[k] - t.upx[k] * t.dz[k];
      for (let i = 0; i < 24; i++) {
        const f = (i + 0.5) / 24, side = i % 3 - 1, across = side * 0.27 * Math.min(1, 1.5 * f), under = -0.3 * f * f, on = side ? 0.17 + 0.66 * f : 1.05 * f;
        const x = t.x[k] + r * (across * sx + under * t.upx[k] + on * t.dx[k]), y = t.y[k] + r * (across * sy + under * t.upy[k] + on * t.dy[k]), z = t.z[k] + r * (across * sz + under * t.upz[k] + on * t.dz[k]);
        seen.add(Math.floor((x * Math.cos(a) + z * Math.sin(a)) / 0.05 + 2000) * 10000 + Math.floor(y / 0.05 + 2000));
      }
    }
    n += seen.size;
  }
  return n / sides;
}

test("a birch without the sprays no one sees is as full as with them", () => {
  for (const [height, least] of [[9, 0.03], [14, 0.055], [20, 0.06]]) {
    const { tree } = cambiumTreeAsGrown(birch, open(height), 7), t = tree.cambium!.twigs, stay = spraysThatShow(t, least);
    const some = Object.fromEntries(Object.entries(t).map(([name, a]) => [name, ArrayBuffer.isView(a) ? stay.map((k) => (a as Float32Array)[k]) : a])) as unknown as TwigInstances;
    const left = covered({ ...some, count: stay.length }) / covered(t);
    assert.ok(stay.length < 0.92 * t.count, `${height} m: ${stay.length} of ${t.count} sprays stay`);
    assert.ok(left > 0.955, `${height} m: its leaves cover ${left.toFixed(3)} of what they did`);
    assert.deepEqual(spraysThatShow(t, least), stay);
  }
});

test("what hides wholly behind others goes, and what stands alone stays", () => {
  // (Four sprays in one place, and one by itself.)
  const at = (v: number[]) => Float32Array.from(v), t = {
    count: 5, x: at([0, 0, 0, 0, 3]), y: at([2, 2, 2, 2, 2]), z: at([0, 0, 0, 0, 0]), dx: at([1, 1, 1, 1, 1]), dy: at([0, 0, 0, 0, 0]), dz: at([0, 0, 0, 0, 0]),
    upx: at([0, 0, 0, 0, 0]), upy: at([1, 1, 1, 1, 1]), upz: at([0, 0, 0, 0, 0]), scale: at([0.5, 0.5, 0.5, 0.5, 0.5]),
  } as unknown as TwigInstances;
  const stay = spraysThatShow(t, 0.05);
  assert.equal(stay.length, 2);
  assert.ok(stay.includes(4));
});

test("a birch is not made of more sprays and wood than its crown asks for", () => {
  // (4495, 5209 and 5853 sprays on 5232, 6362 and 7757 nodes: two and three birches deep in a wood cost a sixth more to draw.)
  for (const [height, seed, trunkRadius, sprays, nodes] of [[14, 705, 0.222, 3300, 4100], [17, 707, 0.28, 4000, 5200], [20, 709, 0.34, 5300, 6600]]) {
    const tree = growCambiumTree(birch, { ...open(height), trunkRadius }, seed, undefined, { ideal: 0 });
    assert.ok(tree.cambium!.twigs.count < sprays, `${height} m: ${tree.cambium!.twigs.count} sprays`);
    assert.ok(tree.skeleton.count < nodes, `${height} m: ${tree.skeleton.count} nodes`);
  }
});

/** How wide a crown is, seen level, within `under` of its height from its top: the mean of eight sides, beside the width it was asked for. */
function wideUnder(tree: ReturnType<typeof grow>, height: number, under: number): number {
  const t = tree.cambium!.twigs, ends = Array.from({ length: t.count }, (_, k) => [t.x[k] + t.scale[k] * t.dx[k], Math.max(t.y[k], t.y[k] + t.scale[k] * t.dy[k]), t.z[k] + t.scale[k] * t.dz[k]]);
  const top = ends.map((e) => e[1]).sort((a, b) => b - a)[Math.floor(0.002 * t.count)], near = ends.filter((e) => e[1] > top - under * height);
  let sum = 0;
  for (let v = 0; v < 8; v++) {
    const a = (Math.PI * v) / 8, over = near.map((e) => e[0] * Math.cos(a) + e[2] * Math.sin(a));
    sum += Math.max(...over) - Math.min(...over);
  }
  return sum / 8 / (2 * open(height).crownRadius);
}

test("an old birch has a rounded top, no table", () => {
  // (0.51 of its width on the mean, and up to 0.59.)
  const wide = [7, 801, 42, 303, 11, 23].map((seed) => wideUnder(grow(18, seed), 18, 0.04)), mean = wide.reduce((a, b) => a + b, 0) / wide.length;
  assert.ok(mean < 0.475 && Math.max(...wide) < 0.52, `${wide.map((w) => w.toFixed(2)).join(", ")} of its width a twenty-fifth of its height under its top`);
});

test("no limb of a young birch stands out under its crown by itself", () => {
  // (Most went 1.2 to 1.5 times as far out as nineteen in twenty of its sprays.)
  for (const height of [6, 7.5, 9]) for (const seed of [7, 801, 42, 11, 23]) {
    const tree = grow(height, seed), t = tree.cambium!.twigs, s = tree.skeleton;
    const far = (k: number) => Math.hypot(t.x[k], t.z[k]), all = Array.from({ length: t.count }, (_, k) => k);
    const mid = all.map(far).sort((a, b) => a - b)[Math.floor(0.95 * t.count)];
    // The first limb up the stem that bears leaves.
    const limb = new Int32Array(s.count).fill(-1);
    let first = -1;
    for (let i = 1; i < s.count; i++) if (s.order[i]) limb[i] = s.order[s.parent[i]] ? limb[s.parent[i]] : i;
    for (const k of all) { const l = limb[t.nodeIndex[k]]; if (l >= 0 && (first < 0 || s.y[s.parent[l]] < s.y[s.parent[first]])) first = l; }
    const reach = Math.max(...all.filter((k) => limb[t.nodeIndex[k]] === first).map(far));
    assert.ok(reach < 1.2 * mid, `${height} m, seed ${seed}: its lowest limb goes ${reach.toFixed(2)} m out, its crown ${mid.toFixed(2)} m`);
  }
});
