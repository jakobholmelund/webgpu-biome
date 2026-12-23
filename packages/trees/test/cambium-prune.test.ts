import assert from "node:assert/strict";
import test from "node:test";
import { MORE_SPECIES, buildTreeBoneRig, growCambiumGrove, growCambiumTree, pruneCambiumTree } from "../src/index.ts";

const size = { height: 8.6, crownBase: 4.5, crownRadius: 5.27, trunkRadius: 0.1669 };
const pine = MORE_SPECIES.torreyPine;

test("mature wood budget changes neither the development nor the foliage distribution", () => {
  const full = growCambiumTree(pine, size, 39612, undefined, { footStems: 1 });
  const before = structuredClone(full);
  const result = pruneCambiumTree(full, 900);
  assert.deepEqual(full, before);
  assert.deepEqual(result, growCambiumTree(pine, size, 39612, undefined, { footStems: 1, targetWoodNodes: 900 }));
  assert.equal(pruneCambiumTree(full, full.skeleton.count), full);
  for (const n of [0, -1, NaN, Infinity, 1.5]) assert.throws(() => pruneCambiumTree(full, n), RangeError);

  const s = result.skeleton;
  assert.ok(s.count < full.skeleton.count * 0.75);
  const ids = [...s.x.keys()];
  const source = full.skeleton;
  const primary = (wood: typeof s) => [...wood.x.keys()].filter(i => wood.order[i] <= 1)
    .map(i => [wood.x[i], wood.y[i], wood.z[i], wood.radius[i]]);
  assert.deepEqual(primary(s), primary(source));
  assert.deepEqual({ ...result.clumps, node: full.clumps.node }, full.clumps);
  assert.equal(result.cambium!.nodeSunVis4.length, s.count * 4);
  assert.equal(result.nodeState!.length, s.count);
  for (const i of ids) {
    const p = s.parent[i];
    assert.ok(p === -1 || (p >= 0 && p < i && s.along[p] < s.along[i]));
    assert.ok(s.limb[i] >= 0 && s.limb[i] <= i);
  }
  const cl = result.clumps;
  for (let j = 0; j < cl.count; j++) {
    const i = cl.node[j];
    assert.ok(Math.hypot(cl.x[j] - s.x[i], cl.y[j] - s.y[i], cl.z[j] - s.z[i]) <= cl.radius[j]);
  }
  const twigs = result.cambium!.twigs;
  assert.equal(twigs.count, full.cambium!.twigs.count);
  assert.ok(twigs.nodeIndex.every(i => i >= 0 && i < s.count));
  assert.ok(twigs.boneT.every(t => t >= 0 && t <= 1));
  assert.ok(result.grafts!.node.every(i => i >= 0 && i < s.count));
  const rig = buildTreeBoneRig(result, { maxBones: 30 });
  assert.ok(rig.clumpBone.every(i => i >= 0 && i < 30));
});

test("a tight budget stops at required supports even with several stems", () => {
  const full = growCambiumTree(MORE_SPECIES.stonePine, size, 73, undefined, { footStems: 2, years: 10 });
  const tree = pruneCambiumTree(full, 1);
  assert.ok(tree.skeleton.count > 1);
  assert.equal(tree.skeleton.parent.filter(p => p === -1).length, full.skeleton.parent.filter(p => p === -1).length);
  assert.deepEqual(tree.clumps.x, full.clumps.x);
  assert.deepEqual(tree.clumps.y, full.clumps.y);
  assert.deepEqual(tree.clumps.z, full.clumps.z);
});

test("a grove member's wood budget leaves the shared growth and its neighbour intact", () => {
  const oak = { species: MORE_SPECIES.coastLiveOak, size, x: 0, z: 0, years: 12, seed: 67 };
  const neighbour = { species: pine, size, x: 3, z: 0, years: 12, seed: 33 };
  const [full, other] = growCambiumGrove([oak, neighbour]);
  const [thin, unchanged] = growCambiumGrove([{ ...oak, targetWoodNodes: 1 }, neighbour]);
  assert.ok(thin.skeleton.count < full.skeleton.count);
  assert.deepEqual(thin, pruneCambiumTree(full, 1));
  assert.deepEqual(unchanged, other);
});
