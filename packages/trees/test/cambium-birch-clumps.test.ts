// The leaf clumps of a silver birch, for the looks that draw clumps and not sprays: they close the crown its sprays make,
// its stem is behind them, and no bough or twig ends in the air short of them.
//
//   node --test test/cambium-birch-clumps.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type GrownTree, type TreeSize } from "../src/index.ts";
import { clumpsOverCrown } from "../src/cambium/crownClumps.ts";
import { TIER_SHAPES, woodLines } from "../src/geometry.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
const open = (height: number): TreeSize => ({ height, crownRadius: height * 0.27, crownBase: height * 0.18, trunkRadius: height * 0.0062 + Math.max(0, height - 6) ** 1.5 * 0.0024 });
const TREES = ([[7, 43, 1], [9, 42, 0], [12, 44, 1], [14, 52, 1], [14, 51, 0], [18, 54, 1], [18, 53, 0], [18, 55, 1], [22, 57, 1]] as const).map(([height, seed, ideal]) => ({
  height, ideal, name: `${height} m, seed ${seed}`, tree: growCambiumTree(birch, open(height), seed, undefined, { ideal }),
}));
/** How far a place is from the middle of the nearest clump, over its radius. */
const clear = ({ clumps: c }: GrownTree, x: number, y: number, z: number): number => {
  let least = Infinity;
  for (let k = 0; k < c.count; k++) least = Math.min(least, Math.hypot(x - c.x[k], y - c.y[k], z - c.z[k]) / c.radius[k]);
  return least;
};

test("every bough of a birch ends among leaves, where the wood under two centimetres is left out too", () => {
  let boughs = 0;
  for (const { name, tree } of TREES) {
    const { skeleton: s } = tree, on = new Uint8Array(s.count);
    for (let i = s.count - 1; i > 0; i--) if (s.parent[i] >= 0 && s.radius[i] >= 0.02) on[s.parent[i]] = 1;
    for (let i = 1; i < s.count; i++) {
      if (s.order[i] === 0 || s.radius[i] < 0.02 || on[i]) continue;
      boughs++;
      const off = clear(tree, s.x[i], s.y[i], s.z[i]);
      assert.ok(off < 0.95, `${name}: a bough ends ${s.y[i].toFixed(1)} m up, ${off.toFixed(2)} radii from the nearest clump`);
    }
  }
  assert.ok(boughs > 100);
});

test("no wood that a birch is drawn with in a look of clumps ends outside them", () => {
  for (const { name, tree } of TREES) {
    const { skeleton: s } = tree, { line } = woodLines(tree, TIER_SHAPES[0]), on = new Uint8Array(s.count);
    for (let i = 1; i < s.count; i++) if (line[i]) on[s.parent[i]] = 1;
    let out = 0;
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (line[i] && !on[i] && s.order[i] > 0 && clear(tree, (s.x[i] + s.x[p]) / 2, (s.y[i] + s.y[p]) / 2, (s.z[i] + s.z[p]) / 2) > 1.15) out++;
    }
    assert.equal(out, 0, `${name}: ${out} ends of wood stand outside its clumps`);
  }
});

test("a birch's clumps close the crown its sprays make, and its stem is behind them", () => {
  for (const { height, name, tree } of TREES) {
    const { skeleton: s, clumps: c } = tree, t = tree.cambium!.twigs, dot = height / 80;
    // From eight sides, the dots with sprays on them and those of them with a clump on them.
    let sprays = 0, closed = 0;
    for (let v = 0; v < 8; v++) {
      const a = (v * Math.PI) / 8, cos = Math.cos(a), sin = Math.sin(a);
      const put = (on: Set<number>, x: number, y: number, z: number, r: number): void => {
        const u = x * cos + z * sin;
        for (let i = Math.ceil((u - r) / dot); i <= (u + r) / dot; i++) for (let j = Math.ceil((y - r) / dot); j <= (y + r) / dot; j++) if (Math.hypot(i * dot - u, j * dot - y) < r) on.add(i * 4096 + j);
      };
      const leaves = new Set<number>(), balls = new Set<number>();
      for (let k = 0; k < t.count; k++) for (const e of [0.2, 0.55, 0.9]) put(leaves, t.x[k] + e * t.scale[k] * t.dx[k], t.y[k] + e * t.scale[k] * t.dy[k], t.z[k] + e * t.scale[k] * t.dz[k], 0.012 * height);
      for (let k = 0; k < c.count; k++) put(balls, c.x[k], c.y[k], c.z[k], c.radius[k]);
      sprays += leaves.size;
      for (const d of leaves) if (balls.has(d)) closed++;
    }
    assert.ok(closed > 0.8 * sprays, `${name}: its clumps close ${((100 * closed) / sprays).toFixed(0)} % of its crown`);
    let foot = Infinity, top = 0, seen = 0, hidden = 0;
    for (let k = 0; k < t.count; k++) [foot, top] = [Math.min(foot, t.y[k]), Math.max(top, t.y[k])];
    for (let i = 1; i < s.count; i++) {
      if (s.order[i] > 0 || s.y[i] < foot + 0.15 * (top - foot)) continue;
      for (let q = 0; q < 16; q++) {
        const u = Math.cos((q * Math.PI) / 8), w = Math.sin((q * Math.PI) / 8);
        seen++;
        for (let k = 0; k < c.count; k++) {
          const x = c.x[k] - s.x[i], y = c.y[k] - s.y[i], z = c.z[k] - s.z[i], along = x * u + z * w;
          if (along > 0 && Math.hypot(x - along * u, y, z - along * w) < c.radius[k]) { hidden++; break; }
        }
      }
    }
    assert.ok(hidden > 0.72 * seen, `${name}: ${((100 * hidden) / seen).toFixed(0)} % of its stem is behind leaves`);
  }
});

test("as many clumps are laid as the tree grew, with the leaf that is asked for, over a gap between its leaves too", () => {
  const { tree } = TREES[3], c = tree.clumps, t = tree.cambium!.twigs, leaf = (r: Float32Array) => r.reduce((p, v) => p + v * v, 0);
  for (const fill of [0.85, 1.2]) {
    const laid = clumpsOverCrown(t, tree.skeleton, c, fill), share = leaf(laid.radius) / (fill * leaf(c.radius));
    assert.equal(laid.count, c.count);
    assert.ok(share > 0.8 && share < 1.2, `${share.toFixed(2)} of the leaf that was asked for`);
  }
  // (Its upper half carried up out of reach of the lower one.)
  const y = t.y.slice(), middle = y.slice().sort()[t.count >> 1];
  for (let k = 0; k < t.count; k++) if (y[k] > middle) y[k] += 6;
  const none = { ...tree.skeleton, radius: tree.skeleton.radius.map(() => 0) }, laid = clumpsOverCrown({ ...t, y }, none, c, 1);
  assert.equal(laid.count, c.count);
  const over = laid.y.filter((v) => v > middle + 6).length, under = laid.y.filter((v) => v < middle).length;
  assert.ok(over > 0.25 * laid.count && under > 0.25 * laid.count, `${under} under the gap, ${over} over it`);
});
