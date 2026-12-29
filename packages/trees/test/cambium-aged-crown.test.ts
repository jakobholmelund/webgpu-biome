// The crown of a tree whose habit goes with its age (`weepHeight`), close to: a few heavy limbs and smooth, uneven curtains
// on an old silver birch, limbs alike on a young one, and a top to one asked for wider than deep.
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type TreeSize } from "../src/index.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
const open = (height: number): TreeSize => ({ height, crownRadius: height * 0.3, crownBase: height * 0.154, trunkRadius: height * 0.0062 + Math.max(0, height - 6) ** 1.5 * 0.0024 });
const grow = (size: TreeSize, seed: number, ideal: number) => growCambiumTree(birch, size, seed, undefined, { ideal });
type Grown = ReturnType<typeof grow>;
const sorted = (v: number[]): number[] => v.sort((a, b) => a - b);

/** The thickness of each limb where it leaves the stem, the thickest first (cm). */
const limbs = ({ skeleton: s }: Grown): number[] => {
  const out: number[] = [];
  for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0 && s.order[i] > 0 && s.order[s.parent[i]] === 0) out.push(200 * s.radius[i]);
  return sorted(out).reverse();
};

/** What hangs: for each shoot that ends pointing down, how sharp its sharpest corner is (radians) and how high it ends. */
const pendants = ({ skeleton: s }: Grown) => {
  const kids = new Int32Array(s.count), way = (i: number): number[] => {
    const p = s.parent[i], d = [s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]], l = Math.hypot(...d) || 1;
    return d.map((v) => v / l);
  };
  for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0) kids[s.parent[i]]++;
  const out: { corner: number; end: number; x: number; z: number }[] = [];
  for (let i = 1; i < s.count; i++) {
    if (kids[i] || s.parent[i] < 1 || way(i)[1] > -0.8) continue;
    let corner = 0;
    for (let j = i; kids[s.parent[j]] === 1 && s.parent[s.parent[j]] >= 0; j = s.parent[j]) {
      const a = way(j), b = way(s.parent[j]);
      corner = Math.max(corner, Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    }
    out.push({ corner, end: s.y[i], x: s.x[i], z: s.z[i] });
  }
  return out;
};

test("what hangs from an old birch bends over in one arc", () => {
  for (const [height, seed] of [[16, 7], [16, 23], [20, 7], [20, 23]]) for (const ideal of [0, 1]) {
    const corners = sorted(pendants(grow(open(height), seed, ideal)).map((p) => p.corner)), label = `${height} m, seed ${seed}${ideal ? ", perfected" : ""}`;
    assert.ok(corners.length > 200, `${label}: ${corners.length} shoots hang`);
    // (One in ten had a corner of two radians, and half of them one: the start of its bend was laid anew without it, and it hung from the end of a twig that rose.)
    const sharp = corners[Math.floor(0.9 * corners.length)];
    assert.ok(sharp < 1.2, `${label}: corners of ${sharp.toFixed(2)} radians`);
  }
});

test("an old birch's shoots hang all round it, and end at many heights", () => {
  for (const height of [16, 20]) for (const seed of [7, 23]) for (const ideal of [0, 1]) {
    const all = pendants(grow(open(height), seed, ideal)), label = `${height} m, seed ${seed}${ideal ? ", perfected" : ""}`, round = [0, 0, 0, 0, 0, 0];
    for (const p of all) round[Math.floor(((Math.atan2(p.z, p.x) / Math.PI + 1) * 3) % 6)]++;
    assert.ok(Math.min(...round) > 0.05 * all.length, `${label}: ${round.join(", ")} shoots in the sixths round it`);
    // (Many ended at the same height, just over the crown's foot: the hem of a skirt.)
    const foot = all.filter((p) => p.end < 0.2 * height).length / all.length;
    assert.ok(foot < 0.1, `${label}: ${foot.toFixed(2)} of its shoots end at the crown's foot`);
  }
});

test("an old birch in the open has a few heavy limbs among its thin ones, and a young one limbs alike", () => {
  const heavy = (height: number, seed: number, ideal: number): number => {
    const l = limbs(grow(open(height), seed, ideal));
    return (l[0] + l[1] + l[2]) / 3 / l[l.length >> 1];
  };
  for (const ideal of [0, 1]) for (const seed of [7, 23]) {
    const young = heavy(8, seed, ideal), old = heavy(18, seed, ideal);
    assert.ok(young < 1.75, `seed ${seed}: the heaviest limbs of a young one ${young.toFixed(2)} times as thick as the rest`);
    assert.ok(old > 1.8 && old < 3.2, `seed ${seed}: the heaviest limbs of an old one ${old.toFixed(2)} times as thick as the rest`);
  }
});

test("a birch asked for wider than deep still comes to a top", () => {
  for (const size of [{ height: 6.04, crownRadius: 2.61, crownBase: 3.94, trunkRadius: 0.09 }, { height: 9.2, crownRadius: 3.6, crownBase: 7.1, trunkRadius: 0.12 }]) for (const seed of [7, 11, 23]) {
    const w = grow(size, seed, 1).cambium!.twigs, ends = Array.from({ length: w.count }, (_, k) => {
      const long = 0.9 * w.scale[k];
      return [Math.hypot(w.x[k] + long * w.dx[k], w.z[k] + long * w.dz[k]), w.y[k] + long * w.dy[k]];
    });
    const high = sorted(ends.map((e) => e[1])), low = high[Math.floor(0.02 * w.count)], span = high[Math.floor(0.995 * w.count)] - low;
    const wide = (from: number, to: number): number => {
      const r = sorted(ends.filter((e) => e[1] >= low + from * span && e[1] <= low + to * span).map((e) => e[0]));
      return r[Math.floor(0.9 * r.length)];
    };
    // (Its top fifth was up to 0.97 as wide as all below it: a table.)
    const top = wide(0.8, 1) / wide(0, 0.7);
    assert.ok(top < 0.7, `${size.height} m, seed ${seed}: its top is ${top.toFixed(2)} as wide as the rest`);
  }
});
