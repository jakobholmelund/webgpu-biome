// An edit reaches every public view of the stand, however many callers listen (PROJECT_REVIEW.md finding
// 3), and the CPU soil sampler agrees with the current solve and its texture after an edit (the soil
// finding). Through createBiome, so the sandbox and the rendered model are both covered.

import assert from "node:assert/strict";
import { test } from "node:test";
import { BIOME_ECOLOGY_SPECS, type SandboxActionResult, createBiome, sampleSubstrateCpu, solveRecipeBiome } from "../src/index.ts";

function biomeOf(side: number) {
  const pre = solveRecipeBiome(BIOME_ECOLOGY_SPECS.woodlandMeadow, { side, seed: 1337 });
  return createBiome({ recipe: "woodlandMeadow", preSolved: { baseGrid: pre.grid, solved: pre.solved }, scans: false });
}

/** Plant an oak in the open and check the sandbox, the public stats, and the rendered trees all saw it. */
function plantAndCheck(biome: ReturnType<typeof biomeOf>, at: { x: number; z: number }) {
  const before = { sandbox: biome.sandbox.solved.treeCount, stats: biome.stats.treeCount, drawn: biome.trees.plan.placements.length };
  assert.equal(before.stats, before.sandbox);
  assert.equal(before.drawn, before.sandbox);
  const res = biome.sandbox.plantTree({ x: at.x, z: at.z, species: "Oak", stage: "young" });
  assert.equal(res.ok, true, res.note);
  assert.equal(biome.sandbox.solved.treeCount, before.sandbox + 1, "sandbox count");
  assert.equal(biome.stats.treeCount, before.sandbox + 1, "biome.stats.treeCount");
  assert.equal(biome.trees.plan.placements.length, before.sandbox + 1, "rendered trees");
}

test("edits reach the sandbox, stats, and renderer with zero, one, and several subscribers", () => {
  const biome = biomeOf(80);
  try {
    plantAndCheck(biome, { x: 4, z: 30 });

    const calls: string[] = [];
    const offA = biome.sandbox.subscribe((res: SandboxActionResult) => calls.push(`a:${res.action}`));
    plantAndCheck(biome, { x: -26, z: 30 });
    assert.deepEqual(calls, ["a:plantTree"]);

    const offB = biome.sandbox.subscribe((res: SandboxActionResult) => calls.push(`b:${res.action}`));
    // The older single-handler API still works, and still leaves the renderer connected.
    biome.sandbox.setOnChange((res) => calls.push(`legacy:${res.action}`));
    calls.length = 0;
    plantAndCheck(biome, { x: 26, z: -30 });
    assert.deepEqual(calls.sort(), ["a:plantTree", "b:plantTree", "legacy:plantTree"]);

    // Removing one subscriber leaves the others, and the renderer, listening.
    offA();
    calls.length = 0;
    plantAndCheck(biome, { x: -26, z: -30 });
    assert.deepEqual(calls.sort(), ["b:plantTree", "legacy:plantTree"]);

    offB();
    biome.sandbox.setOnChange(undefined);
    calls.length = 0;
    plantAndCheck(biome, { x: 0, z: -34 });
    assert.deepEqual(calls, []);
  } finally {
    biome.dispose();
  }
});

test("after a fell, CPU soil samples match the current solve and the soil texture", () => {
  const biome = biomeOf(80);
  try {
    const initial = Float32Array.from(biome.sandbox.solved.soil.fertility);
    // Fell the largest tree: its litter goes, and the soil under it changes.
    const t = biome.sandbox.solved.trees;
    let big = 0;
    for (let i = 1; i < biome.sandbox.solved.treeCount; i++) if (t[i * 10 + 5] > t[big * 10 + 5]) big = i;
    const res = biome.sandbox.fellTree({ x: t[big * 10], z: t[big * 10 + 2], radius: 0.01 });
    assert.equal(res.ok, true, res.note);

    const soil = biome.sandbox.solved.soil;
    const grid = biome.substrate.grid;
    let changedPosts = 0;
    const tex = biome.substrate.edaphicTex.image.data as Uint8Array;
    for (let k = 0; k < soil.fertility.length; k++) {
      if (Math.abs(soil.fertility[k] - initial[k]) < 0.005) continue;
      changedPosts++;
      const x = grid.x0 + (k % grid.nx) * grid.cell;
      const z = grid.z0 + Math.floor(k / grid.nx) * grid.cell;
      const sample = biome.substrate.sampleCpu(x, z);
      const expected = sampleSubstrateCpu({ ...grid, soilPh: soil.soilPh, fertility: soil.fertility }, x, z);
      assert.equal(sample.fertility, expected.fertility, `CPU fertility at post ${k}`);
      assert.equal(sample.soilPh, expected.soilPh, `CPU soil pH at post ${k}`);
      assert.ok(Math.abs(tex[k * 4 + 2] / 255 - soil.fertility[k]) <= 0.5 / 255 + 1e-6, `texture fertility at post ${k}`);
      assert.ok(Math.abs(tex[k * 4 + 1] / 255 - soil.soilPh[k]) <= 0.5 / 255 + 1e-6, `texture soil pH at post ${k}`);
    }
    assert.ok(changedPosts > 0, "felling the largest tree changes the soil somewhere");
  } finally {
    biome.dispose();
  }
});
