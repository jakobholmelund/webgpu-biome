// A tree that is a bush for as long as its lowest leaves begin at the ground (`bushShoots`): the hawthorn.
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { leafReachAndBase, type CambiumGrowthOptions } from "../src/cambium.ts";
import { decodeCambiumDna, encodeCambiumDna, speciesToCambiumDna } from "../src/cambium/dna.ts";

const thorn = ALL_SPECIES.find((s) => s.name === "Hawthorn")!;

const grow = ([height, crownRadius, crownBase, trunkRadius]: readonly number[], seed: number, options: CambiumGrowthOptions = {}) =>
  growCambiumTree(thorn, { height, crownRadius, crownBase, trunkRadius }, seed, undefined, { ideal: 1, ...options });

/** How many stems cross a twelfth of its height and the thickest of them at a fifth of it, and what its leaves fill. */
const shape = (tree: ReturnType<typeof grow>, height: number) => {
  const s = tree.skeleton, t = tree.cambium!.twigs, ends = new Float64Array(3 * t.count);
  let stems = 0, thick = 0;
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (s.y[p] <= height / 12 && s.y[i] > height / 12) stems++;
    if (s.y[p] <= height / 5 && s.y[i] > height / 5) thick = Math.max(thick, s.radius[i]);
  }
  for (let k = 0; k < t.count; k++) {
    const long = 0.9 * t.scale[k];
    ends.set([t.x[k] + long * t.dx[k], t.y[k] + long * t.dy[k], t.z[k] + long * t.dz[k]], 3 * k);
  }
  return { stems, thick, sprays: t.count, ...leafReachAndBase(ends) };
};

// (Height, crown radius, crown base and trunk radius in metres, as the courses ask for them, and the most sprays each may have.)
const BUSHES = [[0.97, 1.14, 0.05, 0.035, 1230], [1.43, 1.32, 0.05, 0.04, 1790], [2.06, 0.84, 0.05, 0.025, 2620], [2.56, 1.26, 0.05, 0.04, 3320]];

test("a hawthorn asked for with leaves to the ground is a bush of several stems, not a post with a tuft on it", () => {
  for (const [height, radius, base, trunk, most] of BUSHES) for (const seed of [7, 23, 42]) {
    const got = shape(grow([height, radius, base, trunk], seed), height), label = `${height} m, seed ${seed}`;
    // It stood on one trunk, bare for 0.17 to 0.5 of its height above the base asked for.
    assert.ok(got.stems >= 4, `${label}: ${got.stems} stems`);
    assert.ok(got.base < base + 0.13 * height, `${label}: leaves from ${got.base.toFixed(2)} m, ${base} asked for`);
    // Its trunk was as thick there as at its foot.
    assert.ok(got.thick < 0.9 * trunk, `${label}: a stem ${got.thick.toFixed(3)} m thick a fifth of the way up, for a trunk of ${trunk}`);
    assert.ok(got.reach > 0.9 * radius && got.reach < 1.35 * radius, `${label}: reaches ${got.reach.toFixed(2)} m, ${radius} asked for`);
    assert.ok(got.sprays < most, `${label}: ${got.sprays} sprays`);
  }
});

test("a hawthorn asked for with a clear trunk, or whose foot is a host's, is the tree it is without the gene", () => {
  const same = (size: readonly number[], options: CambiumGrowthOptions) =>
    assert.deepEqual(grow(size, 7, options), grow(size, 7, { ...options, dna: { bushShoots: 0 } }));
  same([thorn.height, thorn.crownRadius, thorn.crownBase, thorn.trunkRadius], {});
  same([4.5, 2, 1, 0.16], {});
  same([2.06, 0.84, 0.05, 0.025], { singleStem: true });
  same([2.06, 0.84, 0.05, 0.025], { footStems: 2 });
});

test("bushShoots survives its code, and is the hawthorn's alone", () => {
  assert.deepEqual(ALL_SPECIES.filter((s) => s.dna && decodeCambiumDna(s.dna).bushShoots).map((s) => s.name), ["Hawthorn"]);
  const dna = speciesToCambiumDna(thorn);
  assert.equal(decodeCambiumDna(encodeCambiumDna(dna)).bushShoots, dna.bushShoots);
  assert.equal(dna.stoolShoots, 0);
  assert.equal(encodeCambiumDna({ ...dna, bushShoots: 0 }).length < encodeCambiumDna(dna).length, true);
});
