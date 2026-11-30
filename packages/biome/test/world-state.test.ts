// Biome world state stays the same through export, import, and edits (LIBRARY_MASTERPLAN.md phase 3,
// PROJECT_REVIEW.md findings 2 and 4). These use the review's plots: 120 m, seed 1337.

import assert from "node:assert/strict";
import { test } from "node:test";
import { BIOME_ECOLOGY_SPECS, type BiomeSandboxSnapshot, createBiomeSandbox, solveRecipeBiome } from "../src/index.ts";

const SIDE = 120;
const SEED = 1337;

function sandboxFor(id: "woodlandMeadow" | "palmLagoon") {
  const spec = BIOME_ECOLOGY_SPECS[id];
  const { grid, solved, phenology } = solveRecipeBiome(spec, { side: SIDE, seed: SEED });
  const sb = createBiomeSandbox({
    baseSubstrate: grid,
    rules: spec.rules,
    initialSolved: solved,
    foliageRetention: phenology.foliageRetention,
    seed: SEED,
  });
  return { sb, solved };
}

const roundTrip = (snap: BiomeSandboxSnapshot): BiomeSandboxSnapshot => JSON.parse(JSON.stringify(snap));

for (const id of ["woodlandMeadow", "palmLagoon"] as const) {
  test(`${id}: exporting and importing an untouched sandbox changes no turf cell`, () => {
    const { sb, solved } = sandboxFor(id);
    const res = sb.importSnapshot(roundTrip(sb.exportSnapshot(id)));
    assert.equal(res.ok, true, res.note);
    const before = solved.grassMap.ids;
    const after = sb.solved.grassMap.ids;
    assert.equal(after.length, before.length);
    let changed = 0;
    for (let k = 0; k < before.length; k++) if (before[k] !== after[k]) changed++;
    assert.equal(changed, 0, `${changed} of ${before.length} turf cells changed`);
    assert.deepEqual(after, before);
    // The rest of the ground and stand come back too.
    assert.deepEqual(sb.solved.trees, solved.trees);
    assert.deepEqual(sb.solved.treeLeans, solved.treeLeans);
    assert.deepEqual(sb.solved.flora, solved.flora);
    assert.deepEqual(sb.solved.canopy.shelter, solved.canopy.shelter);
    assert.deepEqual(sb.solved.soil.fertility, solved.soil.fertility);
  });
}

test("palmLagoon: felling the first tree leaves every survivor's lean as it was", () => {
  const { sb, solved } = sandboxFor("palmLagoon");
  const n = solved.treeCount;
  assert.ok(n > 10);
  // A tree is where it stands (two palms here share a seed).
  const key = (trees: Float32Array, t: number) => `${trees[t * 10]},${trees[t * 10 + 2]}`;
  const leanOf = new Map<string, [number, number]>();
  for (let t = 0; t < n; t++) leanOf.set(key(solved.trees, t), [solved.treeLeans[t * 2], solved.treeLeans[t * 2 + 1]]);
  assert.equal(leanOf.size, n, "positions identify the trees");

  const first = { x: solved.trees[0], z: solved.trees[2] };
  const res = sb.fellTree({ x: first.x, z: first.z, radius: 0.01 });
  assert.equal(res.ok, true, res.note);
  assert.equal(sb.solved.treeCount, n - 1);
  let moved = 0;
  for (let t = 0; t < n - 1; t++) {
    const was = leanOf.get(key(sb.solved.trees, t))!;
    if (was[0] !== sb.solved.treeLeans[t * 2] || was[1] !== sb.solved.treeLeans[t * 2 + 1]) moved++;
  }
  assert.equal(moved, 0, `${moved} of ${n - 1} survivors changed lean`);
});

test("palmLagoon: reordering a snapshot's trees keeps each tree's lean", () => {
  const { sb, solved } = sandboxFor("palmLagoon");
  const snap = roundTrip(sb.exportSnapshot("palmLagoon"));
  snap.trees.reverse();
  const res = sb.importSnapshot(snap);
  assert.equal(res.ok, true, res.note);
  const n = solved.treeCount;
  for (let t = 0; t < n; t++) {
    const r = n - 1 - t;
    assert.equal(sb.solved.trees[r * 10], solved.trees[t * 10], "the reversed order holds");
    assert.equal(sb.solved.treeLeans[r * 2], solved.treeLeans[t * 2]);
    assert.equal(sb.solved.treeLeans[r * 2 + 1], solved.treeLeans[t * 2 + 1]);
  }
});

test("a version 1 snapshot (no per-tree lean or collar) still opens and keeps the solved leans", () => {
  const { sb, solved } = sandboxFor("palmLagoon");
  const v2 = roundTrip(sb.exportSnapshot("palmLagoon"));
  // What version 1 saved: the same records without the fields version 2 added.
  const v1 = {
    ...v2,
    version: 1,
    trees: v2.trees.map((t) => {
      const { leanX: _x, leanZ: _z, collar: _c, ...rest } = t as typeof t & { leanX?: number; leanZ?: number; collar?: boolean };
      return rest;
    }),
  } as unknown as BiomeSandboxSnapshot;
  const res = sb.importSnapshot(v1);
  assert.equal(res.ok, true, res.note);
  assert.deepEqual(sb.solved.treeLeans, solved.treeLeans);
  assert.deepEqual(sb.solved.grassMap.ids, solved.grassMap.ids);
});
