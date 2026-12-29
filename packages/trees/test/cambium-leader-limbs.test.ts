import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { leafReachAndBase } from "../src/cambium.ts";
import { decodeCambiumDna, encodeCambiumDna } from "../src/cambium/dna.ts";

const NAMES = ["American sweetgum", "Aspen", "Black alder"], species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

/** A tree at its species' own size, or that share of it. */
const grow = (name: string, seed: number, ideal: number, share = 1) => {
  const { height, crownRadius, crownBase, trunkRadius } = species(name);
  return growCambiumTree(species(name), { height: height * share, crownRadius: crownRadius * share, crownBase: crownBase * share, trunkRadius: trunkRadius * share }, seed, undefined, { ideal });
};

/** The limbs that leave a tree's leader: how many there are, and the longest stretch of it that is bare on some side, a share of the height. */
const limbs = (tree: ReturnType<typeof grow>, height: number, crownBase: number) => {
  const s = tree.skeleton, main = new Int32Array(s.count).fill(-1), long = new Float64Array(s.count), stem = new Uint8Array(s.count);
  const from = (i: number) => Math.hypot(s.x[i] - s.x[s.parent[i]], s.y[i] - s.y[s.parent[i]], s.z[i] - s.z[s.parent[i]]);
  for (let i = s.count - 1; i > 0; i--) {
    const p = s.parent[i];
    if (p < 0) continue;
    long[p] = Math.max(long[p], long[i] + from(i));
    if (main[p] < 0 || s.radius[i] > s.radius[main[p]]) main[p] = i;
  }
  for (let i = 0; i >= 0; i = main[i]) stem[i] = 1;
  const all: { y: number; toward: number }[] = [];
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || stem[i] || !stem[p] || long[i] + from(i) < 0.08 * height || s.y[p] > 0.92 * height) continue;
    let k = i;
    while (main[k] >= 0 && Math.hypot(s.x[k] - s.x[p], s.z[k] - s.z[p]) < 0.05 * height) k = main[k];
    all.push({ y: s.y[p] / height, toward: Math.atan2(s.z[k] - s.z[p], s.x[k] - s.x[p]) });
  }
  let bare = 0;
  for (let q = 0; q < 24; q++) {
    const near = all.filter((l) => Math.cos(l.toward - q * Math.PI / 12) > Math.SQRT1_2).map((l) => l.y), ys = [crownBase / height, ...near, 0.92].sort((a, b) => a - b);
    for (let k = 1; k < ys.length; k++) bare = Math.max(bare, ys[k] - ys[k - 1]);
  }
  return { count: all.length, bare };
};

test("a leader that runs on bears limbs on every side all the way up, and does not fork at its top", () => {
  for (const name of NAMES) for (const ideal of [0, 1]) for (const seed of [7, 11, 23, 42]) {
    const { height, crownBase } = species(name), tree = grow(name, seed, ideal), s = tree.skeleton, got = limbs(tree, height, crownBase), label = `${name} seed ${seed}${ideal ? " perfected" : ""}`;
    // They had 14 to 20, and up to 0.66 of the height bare on one side: shelves of leaves with a hole beside the trunk.
    assert.ok(got.count >= 22, `${label}: ${got.count} limbs`);
    assert.ok(got.bare < 0.31, `${label}: ${got.bare.toFixed(2)} of its height bare on one side`);
    // The second thickest wood near the top was 0.8 to 1.0 of the thickest: a leader that ends in a fork, and a crown with a notch in it.
    for (const share of [0.75, 0.8, 0.85]) {
      const across: number[] = [];
      for (let i = 1; i < s.count; i++) if (s.y[i] >= share * height && s.y[s.parent[i]] < share * height) across.push(s.radius[i]);
      across.sort((a, b) => b - a);
      assert.ok(across[1] < 0.72 * across[0], `${label}: two of ${across.slice(0, 2).map((r) => (1000 * r).toFixed(0)).join(" and ")} mm at ${share} of its height`);
    }
  }
});

test("its limbs keep to the size asked for, on a small tree and a tall one", () => {
  for (const name of NAMES) for (const share of [0.35, 1, 1.4]) {
    const { height, crownRadius } = species(name), t = grow(name, 7, 0, share).cambium!.twigs, ends = new Float64Array(3 * t.count);
    let top = 0;
    for (let k = 0; k < t.count; k++) {
      const long = 0.9 * t.scale[k];
      ends.set([t.x[k] + long * t.dx[k], t.y[k] + long * t.dy[k], t.z[k] + long * t.dz[k]], 3 * k);
      top = Math.max(top, ends[3 * k + 1]);
    }
    const { reach } = leafReachAndBase(ends), label = `${name} at ${share} of its size`;
    assert.ok(Math.abs(top / (height * share) - 1) < 0.08, `${label}: ${top.toFixed(1)} m tall`);
    assert.ok(reach < 1.1 * crownRadius * share && reach > 0.7 * crownRadius * share, `${label}: reaches ${reach.toFixed(1)} m`);
  }
});

test("only the three and the silver birch are planned this way, and the gene survives the code", () => {
  // (The birch by its age, many thin limbs while it is young and few when it is old: test/cambium-age-habit.test.ts.)
  assert.deepEqual(ALL_SPECIES.filter((s) => s.dna && decodeCambiumDna(s.dna).leaderLimbs).map((s) => s.name).sort(), [...NAMES, "Silver birch"].sort());
  const own = decodeCambiumDna(species("Oak").dna!);
  assert.equal(encodeCambiumDna({ ...own, leaderLimbs: 0 }), encodeCambiumDna(own));
  assert.equal(decodeCambiumDna(encodeCambiumDna({ ...own, leaderLimbs: 30 })).leaderLimbs, 30);
});
