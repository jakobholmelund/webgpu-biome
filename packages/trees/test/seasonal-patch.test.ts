import assert from "node:assert/strict";
import test from "node:test";
import { growSeasonalSkeleton } from "../src/seasonal.ts";
import { growSeasonalPatch, type SeasonalPatchTree } from "../src/seasonal/patch.ts";
import { ALL_SPECIES, STARTER_SPECIES } from "../src/species.ts";
import { OPEN_STAND } from "../src/stand.ts";

const oak: SeasonalPatchTree = { id: "oak", x: 0, z: 0, seed: 19, species: STARTER_SPECIES[0] };
const spruce: SeasonalPatchTree = { id: "spruce", x: 4, z: 0, seed: 20, species: STARTER_SPECIES[3] };
const edge = { enclosure: 0.62, lopsided: 0.6, openX: 1, openZ: 0, canopy: 1, gap: 0.45 };

test("one patch tree exactly replays isolated growth, including a change of site", () => {
  const growth = { siteHistory: [{ fromFlush: 9, stand: OPEN_STAND }] };
  const input = { ...oak, stand: edge, growth, size: { height: 8, crownRadius: 4, crownBase: 2, trunkRadius: 0.23 } };
  const individual = growSeasonalSkeleton(input.species, input.size, input.seed, edge, growth);
  assert.deepEqual(growSeasonalPatch([input]), [{ id: oak.id, x: 0, z: 0, y: 0, skeleton: individual }]);
});

test("distant trees stay independent and each retains its normal developmental age", () => {
  const distant = { ...spruce, x: 10000, z: 25000, y: -100 };
  const patch = growSeasonalPatch([oak, distant]);
  assert.deepEqual(patch[0], growSeasonalPatch([oak])[0]);
  assert.deepEqual(patch[1], growSeasonalPatch([distant])[0]);
});

test("neighbours share foliage from the preceding flush and both respond as crowns develop", () => {
  const near = [oak, spruce];
  const far = [oak, { ...spruce, x: 10000 }];
  const first = growSeasonalPatch(near, { flushes: 1 });
  const firstFar = growSeasonalPatch(far, { flushes: 1 });
  for (let i = 0; i < 2; i++) assert.deepEqual(first[i].skeleton, firstFar[i].skeleton);
  const grown = growSeasonalPatch(near, { flushes: 16 });
  const grownFar = growSeasonalPatch(far, { flushes: 16 });
  for (let i = 0; i < 2; i++) {
    assert.notEqual(grown[i].skeleton.nodes.length, grownFar[i].skeleton.nodes.length);
    for (const [n, young] of first[i].skeleton.nodes.entries()) {
      assert.equal(grown[i].skeleton.nodes[n].parent, young.parent);
      assert.equal(grown[i].skeleton.nodes[n].axis, young.axis);
    }
  }
});

test("patch order and world translation preserve each individual's local skeleton", () => {
  const extra = { ...oak, id: "third", seed: 33, x: -4, z: 2, y: 3 };
  const trees = [oak, spruce, extra];
  const reference = growSeasonalPatch(trees, { flushes: 17 });
  const moved = growSeasonalPatch([extra, oak, spruce].map(t => ({
    ...t, x: t.x - 50, y: (t.y ?? 0) + 300, z: t.z + 1600,
  })), { flushes: 17 });
  assert.deepEqual(moved.map(p => p.id), ["third", "oak", "spruce"]);
  for (const result of moved) assert.deepEqual(result.skeleton, reference.find(p => p.id === result.id)!.skeleton);
});

test("true soil elevation distinguishes a neighbour above a seedling from a distant lower canopy", () => {
  const seedling = { ...oak, size: { height: 5, crownRadius: 2.3, crownBase: 1, trunkRadius: 0.12 } };
  const below = growSeasonalPatch([seedling, { ...spruce, y: -100 }], { flushes: 18 })[0];
  const together = growSeasonalPatch([seedling, spruce], { flushes: 18 })[0];
  assert.deepEqual(below, growSeasonalPatch([seedling], { flushes: 18 })[0]);
  assert.notEqual(together.skeleton.nodes.length, below.skeleton.nodes.length);
});

test("patch handles no trees and reports invalid placements or unsupported populations", () => {
  assert.deepEqual(growSeasonalPatch([]), []);
  assert.throws(() => growSeasonalPatch([oak, oak]), /IDs/);
  assert.throws(() => growSeasonalPatch([{ ...oak, x: NaN }]), /finite/);
  assert.throws(() => growSeasonalPatch([{ ...oak, species: ALL_SPECIES.find(s => s.architecture === "palm")! }]), /Palms/);
  assert.throws(() => growSeasonalPatch(Array(25).fill(oak)), /24/);
});
