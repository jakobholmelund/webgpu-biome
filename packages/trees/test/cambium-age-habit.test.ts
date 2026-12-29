// A tree whose habit goes with its age (`weepHeight`): the silver birch, upright while it is young, weeping when it is old.
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type TreeSize } from "../src/index.ts";
import { leafReachAndBase } from "../src/cambium.ts";
import { decodeCambiumDna, encodeCambiumDna, speciesToCambiumDna } from "../src/cambium/dna.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;

/** A birch that stands in the open, as wide and as stout as they are at that height. */
const open = (height: number): TreeSize => ({ height, crownRadius: height * 0.3, crownBase: height * 0.154, trunkRadius: height * 0.0062 + Math.max(0, height - 6) ** 1.5 * 0.0024 });

const grow = (size: TreeSize, seed: number, ideal: number) => growCambiumTree(birch, size, seed, undefined, { ideal });

/** How many of its shoots point down (over 20 degrees below level) and up, how much of its wood hangs, and what its leaves fill. */
const habit = (tree: ReturnType<typeof grow>) => {
  const t = tree.cambium!.twigs, s = tree.skeleton, ends = new Float64Array(3 * t.count);
  let down = 0, up = 0, hung = 0, wood = 0;
  for (let k = 0; k < t.count; k++) {
    const long = 0.9 * t.scale[k], dy = t.dy[k] / Math.hypot(t.dx[k], t.dy[k], t.dz[k]);
    if (dy < -0.35) down++;
    if (dy > 0.2) up++;
    ends.set([t.x[k] + long * t.dx[k], t.y[k] + long * t.dy[k], t.z[k] + long * t.dz[k]], 3 * k);
  }
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || !s.order[i]) continue;
    const long = Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]);
    wood += long;
    if (s.y[i] - s.y[p] < -0.5 * long) hung += long;
  }
  return { down: down / t.count, up: up / t.count, hung: hung / wood, sprays: t.count, ...leafReachAndBase(ends) };
};

test("a young birch hangs nothing: its limbs and its shoots rise, whether it is tidied or not", () => {
  for (const height of [5, 7, 9, 11]) for (const ideal of [0, 1]) for (const seed of [7, 23]) {
    const got = habit(grow(open(height), seed, ideal)), label = `${height} m, seed ${seed}${ideal ? ", perfected" : ""}`;
    // Nine in ten pointed down at every one of these sizes, and up to half of the wood hung: a small weeping willow.
    assert.ok(got.down < 0.05, `${label}: ${got.down.toFixed(2)} of its shoots point down`);
    assert.ok(got.up > 0.85, `${label}: ${got.up.toFixed(2)} of its shoots rise`);
    assert.ok(got.hung < 0.03, `${label}: ${got.hung.toFixed(2)} of its wood hangs`);
  }
});

test("a young birch is slimmer the higher up: a cone, no dome", () => {
  for (const height of [7, 10]) for (const ideal of [0, 1]) {
    const size = open(height), tree = grow(size, 7, ideal), t = tree.cambium!.twigs, from = size.crownBase, span = height - from;
    const wide = (lo: number, hi: number) => {
      const r = Array.from({ length: t.count }, (_, k) => k).filter((k) => t.y[k] >= from + lo * span && t.y[k] < from + hi * span).map((k) => Math.hypot(t.x[k], t.z[k])).sort((a, b) => a - b);
      return r[Math.floor(0.9 * r.length)] ?? 0;
    };
    // (Its top fifth was 0.45 to 0.65 as wide as its lower half.)
    assert.ok(wide(0.8, 1) < 0.45 * wide(0.2, 0.5), `${height} m${ideal ? " perfected" : ""}: ${wide(0.8, 1).toFixed(2)} m wide at its top, ${wide(0.2, 0.5).toFixed(2)} m lower down`);
  }
});

test("an old birch still weeps", () => {
  for (const height of [18, 20]) for (const ideal of [0, 1]) {
    const got = habit(grow(open(height), 7, ideal)), label = `${height} m${ideal ? " perfected" : ""}`;
    assert.ok(got.down > 0.6, `${label}: ${got.down.toFixed(2)} of its shoots point down`);
    assert.ok(got.hung > 0.3, `${label}: ${got.hung.toFixed(2)} of its wood hangs`);
  }
});

test("it comes to that little by little, with no jump from one metre to the next", () => {
  for (const seed of [7, 3]) {
    const down = [11, 12, 13, 14, 15, 16, 17].map((height) => habit(grow(open(height), seed, 0)).down), said = down.map((d) => d.toFixed(2)).join(", ");
    for (let k = 1; k < down.length; k++) {
      assert.ok(down[k] - down[k - 1] < 0.35, `seed ${seed}: ${said}`);
      assert.ok(down[k] > down[k - 1] - 0.08, `seed ${seed}: ${said}`);
    }
  }
});

// (Height, crown radius, crown base and trunk radius in metres: narrow ones with a high crown, as they stand in a wood, and one on several stems.)
const STAND = [[7, 1.49, 4.5, 0.069], [6.04, 2.61, 3.94, 0.09], [10.2, 2.06, 5.53, 0.09], [12.03, 2.87, 5.97, 0.11], [16.71, 3.95, 7.56, 0.15]];

test("a birch that stood among others has its leaves where they are asked for, and keeps its width", () => {
  for (const [height, crownRadius, crownBase, trunkRadius] of STAND) for (const ideal of [0, 1]) {
    const got = habit(grow({ height, crownRadius, crownBase, trunkRadius }, 11, ideal)), label = `${height} m${ideal ? " perfected" : ""}`;
    assert.ok(Math.abs(got.base - crownBase) < 0.14 * height, `${label}: leaves from ${got.base.toFixed(1)} m, ${crownBase} asked for`);
    assert.ok(got.reach > 0.85 * crownRadius && got.reach < 1.15 * crownRadius, `${label}: reaches ${got.reach.toFixed(2)} m, ${crownRadius} asked for`);
    assert.ok(got.sprays > 200, `${label}: ${got.sprays} sprays`);
  }
});

test("a birch on several stems has limbs that go up from each, and none that hang down between them", () => {
  const size = { height: 10.56, crownRadius: 4.5, crownBase: 7.03, trunkRadius: 0.177 };
  for (const ideal of [0, 1]) {
    const tree = growCambiumTree(birch, size, 7, undefined, { ideal, footStems: 2 }), s = tree.skeleton, got = habit(tree);
    let stems = 0;
    for (let i = 1; i < s.count; i++) if (s.order[i] === 0 && s.y[i] > 1.3 && s.y[s.parent[i]] <= 1.3) stems++;
    assert.equal(stems, 2);
    // (Its lowest leaves came down to 0.44 of its height, and over a third of its wood hung.)
    assert.ok(got.base > 0.6 * size.height, `leaves from ${got.base.toFixed(1)} m`);
    assert.ok(got.hung < 0.03, `${got.hung.toFixed(2)} of its wood hangs`);
  }
});

test("its branches hold the share of wood that felled birches have, on a slender stem and on a stout one", () => {
  /** The wood of its limbs over that of its stem, which goes on in the thicker wood to the tip. A limb is as thick where it leaves the stem as it is a little further out. */
  const share = (size: TreeSize, seed: number) => {
    const s = grow(size, seed, 1).skeleton, r = s.radius, high = Float64Array.from(s.y), most = new Float64Array(s.count), next = new Int32Array(s.count).fill(-1), stem = new Uint8Array(s.count);
    for (let i = s.count - 1; i > 0; i--) {
      const p = s.parent[i];
      if (p < 0) continue;
      high[p] = Math.max(high[p], high[i]);
      most[p] = Math.max(most[p], r[i]);
    }
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (p >= 0 && r[i] >= 0.4 * most[p] && (next[p] < 0 || high[i] > high[next[p]])) next[p] = i;
    }
    for (let i = 0; i >= 0; i = next[i]) stem[i] = 1;
    let limbs = 0, trunk = 0;
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (p < 0) continue;
      const long = Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]), wood = long * (r[i] ** 2 + r[i] * r[p] + r[p] ** 2) / 3;
      if (stem[i]) trunk += wood; else limbs += stem[p] ? long * r[i] ** 2 : wood;
    }
    return limbs / trunk;
  };
  // What 127 felled birches give for a stem so thick and tall (Repola 2008, model 2): 12 cm through at breast height, and 26 cm.
  const measured: readonly (readonly [TreeSize, number])[] = [[{ height: 12, crownRadius: 1.6, crownBase: 6.6, trunkRadius: 0.06 }, 0.14], [{ height: 12, crownRadius: 3.6, crownBase: 1.9, trunkRadius: 0.13 }, 0.462]];
  // (It went by how wide the crown was: 0.07 on the first and 0.92 on the second.)
  for (const [size, real] of measured) for (const seed of [7, 11, 23]) {
    const got = share(size, seed);
    assert.ok(got > 0.75 * real && got < 1.3 * real, `${size.trunkRadius} m stem, seed ${seed}: ${got.toFixed(3)} of its wood, ${real} measured`);
  }
});

test("a limb that gets the wood it should is still thinner than its stem, and no twig is a stump", () => {
  for (const height of [6, 12, 20]) for (const ideal of [0, 1]) {
    const s = grow(open(height), 23, ideal).skeleton, ends = new Uint8Array(s.count).fill(1), label = `${height} m${ideal ? " perfected" : ""}`;
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (p < 0) continue;
      ends[p] = 0;
      assert.ok(s.radius[i] <= s.radius[p] + 1e-6, `${label}: thicker than what carries it at ${s.y[i].toFixed(1)} m`);
      if (s.order[p] === 0 && s.order[i] > 0 && s.radius[i] > 0.005 && s.y[p] < 0.9 * height) assert.ok(s.radius[i] < 0.62 * s.radius[p], `${label}: a limb ${(s.radius[i] / s.radius[p]).toFixed(2)} of its stem at ${s.y[i].toFixed(1)} m`);
    }
    for (let i = 1; i < s.count; i++) if (ends[i] && s.order[i] > 1) assert.ok(s.radius[i] < 0.006, `${label}: a twig ends ${(2000 * s.radius[i]).toFixed(0)} mm thick`);
  }
});

test("weepHeight and limbWood survive their code, are the birch's alone, and ask nothing of a tree of no size", () => {
  for (const gene of ["weepHeight", "limbWood"] as const) {
    assert.deepEqual(ALL_SPECIES.filter((s) => s.dna && decodeCambiumDna(s.dna)[gene]).map((s) => s.name), ["Silver birch"]);
    const dna = speciesToCambiumDna(birch);
    assert.equal(decodeCambiumDna(encodeCambiumDna(dna))[gene], dna[gene]);
  }
  // The habit that is written down is the old tree's; a size says how much of it a tree has come to.
  assert.equal(speciesToCambiumDna(birch).weeps, undefined);
  const at = (height: number) => speciesToCambiumDna(birch, open(height));
  assert.equal(at(9).weeps, 0);
  assert.ok(at(14).weeps! > 0 && at(14).weeps! < at(18).weeps!);
  assert.ok(at(9).leaderLimbs! > at(20).leaderLimbs!);
});
