import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  HERO_GORGE_HANDOFF_END_M,
  HERO_GORGE_HANDOFF_START_M,
  HERO_GORGE_TREE_SPECIES_NAMES,
  planHeroGorgeForest,
  solveHeroGorgeDemCpu,
  unpackHeroGorgeVoxelBundle,
} from "../src/index.ts";

describe("Pass 2: Hero Gorge Zero-Warping Cambium Forest & SGGX Voxel Bundle", () => {
  it("loads the pre-baked HGV1 bundle with 2 trunks + 27 per-variant Cambium SGGX crowns", () => {
    const binPath = resolve(import.meta.dirname, "../src/world/assets/hero-gorge-trees.cmesh.bin");
    const raw = readFileSync(binPath);
    const meshes = unpackHeroGorgeVoxelBundle(raw);
    assert.equal(meshes.length, 2 + HERO_GORGE_TREE_SPECIES_NAMES.length * 3, "expected 29 packed .cmesh slices");
    // Trunks are triangle meshlets; crowns 2..28 are SGGX voxel brick DAGs!
    for (let i = 2; i < meshes.length; i++) {
      assert.ok(meshes[i].clusterBytes.byteLength > 0, `crown ${i} missing clusters`);
      assert.ok(meshes[i].hasVoxels && meshes[i].voxelBrickCount > 0, `crown ${i} missing SGGX voxel bricks`);
    }
  });

  it("places ~3,000-4,200 ecologically zoned trees with zero trunks in the wet river channel", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 8);
    const plan = planHeroGorgeForest(dem, 202612, 4200);
    assert.ok(plan.treeInstances.length >= 2500, `expected >= 2500 trees, got ${plan.treeInstances.length}`);
    assert.equal(plan.species.length, 9);
    assert.ok(plan.floraCount >= 400, `expected rich PCG flora understory, got ${plan.floraCount}`);
    assert.ok(plan.rockCount >= 300, `expected bench mossy boulders, got ${plan.rockCount}`);
    assert.ok(plan.grassSpecies.length <= 16, "grass species cap violated");

    for (let i = 0; i < plan.treeInstances.length; i++) {
      const t = plan.treeInstances[i];
      const wy = dem.sampleWaterY(t.x, t.z);
      assert.ok(wy < -500, `tree ${i} placed inside river water at (${t.x.toFixed(1)}, ${t.z.toFixed(1)})`);
    }
    assert.ok(HERO_GORGE_HANDOFF_START_M === 220 && HERO_GORGE_HANDOFF_END_M === 275);
  });
});
