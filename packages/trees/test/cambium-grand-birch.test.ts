// An old silver birch in the open: a few great limbs on an upright stem, long thin shoots under each of them, nothing
// clear of the crown; and one asked for wider than deep, whose limbs rise before they spread.
import assert from "node:assert/strict";
import test from "node:test";
import { fullyWeeps, speciesToCambiumDna } from "../src/cambium/dna.ts";
import { ALL_SPECIES, growCambiumTree, type TreeSize } from "../src/index.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
const open = (height: number): TreeSize => ({ height, crownRadius: height * 0.3, crownBase: height * 0.154, trunkRadius: height * 0.0062 + Math.max(0, height - 6) ** 1.5 * 0.0024 });
const grow = (size: TreeSize, seed: number, ideal: number) => growCambiumTree(birch, size, seed, undefined, { ideal });
type Grown = ReturnType<typeof grow>;
const median = (v: number[], at = 0.5): number => v.sort((a, b) => a - b)[Math.floor(at * v.length)];
const each = (heights: number[], see: (tree: Grown, height: number, label: string) => void): void => {
  for (const height of heights) for (const seed of [7, 31]) for (const ideal of [0, 1]) see(grow(open(height), seed, ideal), height, `${height} m, seed ${seed}${ideal ? ", perfected" : ""}`);
};
/** The first node of each limb of a stem. */
const limbs = ({ skeleton: s }: Grown): number[] => Array.from({ length: s.count }, (_, i) => i).filter((i) => s.parent[i] >= 0 && s.order[i] > 0 && s.order[s.parent[i]] === 0);
const long = ({ skeleton: s }: Grown, i: number): number => { const p = s.parent[i]; return Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]); };

/** The node so far on from the first one of a limb, as its thickest wood goes. */
const along = (tree: Grown, i: number, far: number): number => {
  const s = tree.skeleton;
  for (let l = long(tree, i); l < far; ) {
    let c = -1;
    for (let k = i + 1; k < s.count; k++) if (s.parent[k] === i && (c < 0 || s.radius[k] > s.radius[c])) c = k;
    if (c < 0) break;
    l += long(tree, (i = c));
  }
  return i;
};

test("an old birch has great limbs from low down on, and stays upright under them", () => {
  each([16, 18, 20], (tree, height, label) => {
    const s = tree.skeleton, t = tree.cambium!.twigs, great = limbs(tree).filter((i) => {
      const p = s.parent[i], j = along(tree, i, 0.08 * height), lean = Math.acos((s.y[j] - s.y[p]) / Math.hypot(s.x[j] - s.x[p], s.y[j] - s.y[p], s.z[j] - s.z[p])) * 180 / Math.PI;
      return s.radius[i] >= 0.33 * s.radius[p] && s.y[p] > 0.1 * height && s.y[p] < 0.5 * height && lean < 60;
    });
    assert.ok(great.length >= 1 && great.length <= 6, `${label}: ${great.length} great limbs in its lower half`);
    // (A leader that gave way to each of them leaned, under a top that sloped: 0.2 to 0.34 of the crown's radius off.)
    let x = 0, z = 0, n = 0;
    for (let k = 0; k < t.count; k++) if (t.y[k] > 0.8 * height) { x += t.x[k]; z += t.z[k]; n++; }
    const off = Math.hypot(x, z) / n / tree.size.crownRadius;
    assert.ok(off < 0.2, `${label}: its top stands ${off.toFixed(2)} of the crown's radius beside its foot`);
  });
});

test("its shoots hang long and as thin as hair", () => {
  each([18, 20], (tree, _, label) => {
    const s = tree.skeleton, kids = new Int32Array(s.count), lengths: number[] = [], thick: number[] = [];
    for (let i = 1; i < s.count; i++) if (s.parent[i] >= 0) kids[s.parent[i]]++;
    for (let i = 1; i < s.count; i++) {
      if (kids[i]) continue;
      const way: number[] = [];
      let l = 0;
      for (let j = i; s.parent[j] >= 0 && s.y[j] - s.y[s.parent[j]] < -0.5 * long(tree, j); j = s.parent[j]) { l += long(tree, j); way.push(2000 * s.radius[j]); }
      if (l >= 0.5) { lengths.push(l); thick.push(way[way.length >> 1]); }
    }
    // (They were 3.6 mm thick from end to end, and two metres long at the most common.)
    assert.ok(median(lengths, 0.9) > 3, `${label}: one in ten hangs over ${median(lengths, 0.9).toFixed(1)} m`);
    assert.ok(median(thick) < 3.2, `${label}: ${median(thick).toFixed(1)} mm thick`);
  });
});

test("no hoop or rod stands clear of an old birch", () => {
  each([13, 14, 16, 18, 20], (tree, height, label) => {
    const s = tree.skeleton, t = tree.cambium!.twigs, bears = new Int32Array(s.count), kids: number[][] = Array.from({ length: s.count }, () => []);
    for (let k = 0; k < t.count; k++) bears[t.nodeIndex[k]]++;
    for (let i = s.count - 1; i > 0; i--) if (s.parent[i] >= 0) { bears[s.parent[i]] += bears[i]; kids[s.parent[i]].push(i); }
    const off = limbs(tree);
    for (const i of off) {
      let l = long(tree, i);
      for (let j = i; kids[j].length === 1; l += long(tree, j)) j = kids[j][0];
      assert.ok(bears[i] >= 12 || l < 0.13 * height, `${label}: ${l.toFixed(1)} m of bare limb for ${bears[i]} sprays`);
    }
    // (Nor does one rise from a limb: what falls hangs, and may be long.)
    for (let i = 1; i < s.count; i++) {
      if (s.parent[i] < 0 || s.order[i] === 0 || kids[s.parent[i]].length < 2 || off.includes(i)) continue;
      let l = 0, j = i;
      for (;;) {
        if (s.y[j] - s.y[s.parent[j]] > -0.3 * long(tree, j)) l += long(tree, j);
        if (kids[j].length !== 1) break;
        j = kids[j][0];
      }
      assert.ok(bears[i] >= 12 || l < 0.13 * height, `${label}: a rod of ${l.toFixed(1)} m for ${bears[i]} sprays`);
    }
  });
});

test("a birch asked for wider than deep has limbs that rise before they spread", () => {
  for (const size of [{ height: 9.23, crownRadius: 3.65, crownBase: 7.09, trunkRadius: 0.12 }, { height: 6.04, crownRadius: 2.61, crownBase: 3.94, trunkRadius: 0.09 }]) for (const seed of [7, 11, 23]) {
    const tree = grow(size, seed, 1), s = tree.skeleton, rises: number[] = [];
    for (const i of limbs(tree)) {
      const p = s.parent[i];
      if (s.radius[i] < 0.2 * s.radius[p]) continue;
      // (Over its first third of a crown's radius.)
      const j = along(tree, i, size.crownRadius / 3);
      if (s.y[p] < size.crownBase + 0.3 * (size.height - size.crownBase)) rises.push(Math.atan2(s.y[j] - s.y[p], Math.hypot(s.x[j] - s.x[p], s.z[j] - s.z[p])) * 180 / Math.PI);
    }
    assert.ok(median(rises) > 28, `${size.height} m, seed ${seed}: its lower limbs rise at ${median(rises).toFixed(0)} degrees`);
  }
});

test("a birch under twelve metres has none of this unless its crown is wider than deep", () => {
  for (const height of [5, 8, 11, 11.9]) {
    const dna = speciesToCambiumDna(birch, open(height));
    assert.equal(fullyWeeps(dna), 0);
    assert.equal(dna.wideCrown ?? 0, 0);
    assert.ok((dna.headLimbs ?? 0) < 0.25);
  }
});
