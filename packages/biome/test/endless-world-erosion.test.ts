import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LAYER1_CELL_M,
  LAYER1_EROSION_STEP_TIER_A_WGSL,
  LAYER1_EROSION_STEP_TIER_B_WGSL,
  LAYER1_INSOLATION_CROP_WGSL,
  LAYER1_INTERIOR_RES,
  LAYER1_PACK_ATLAS_WGSL,
  LAYER1_TILE_M,
  Layer1TileAtlas,
  type MacroWorldConfig,
  sampleLayer1TileLocal,
  solveLayer1TileCpu,
  toroidalSlotCoord,
} from "../src/world/index.ts";

const WORLD_CFG: MacroWorldConfig = {
  seed: 202612,
  ecoregionScaleM: 2800,
  maxReliefM: 220,
  seaCoverage: 0.24,
  windHeadingDeg: 255,
};

function checkWgsl(name: string, code: string, expectSubgroups: boolean) {
  const stor = (code.match(/var<storage/g) || []).length;
  const tex = (code.match(/:\s*texture_(?:2d_array|2d|3d|depth_2d|storage_2d|storage_3d)/g) || []).length;
  assert.ok(stor <= 8, `${name} storage=${stor} (> 8)`);
  assert.ok(tex <= 16, `${name} textures=${tex} (> 16)`);
  const opens = (code.match(/\{/g) || []).length;
  const closes = (code.match(/\}/g) || []).length;
  assert.equal(opens, closes, `${name} must have balanced braces`);
  assert.equal(code.includes("enable subgroups;"), expectSubgroups, `${name} subgroups directive mismatch`);
}

test("Layer 1 erosion WGSL modules obey <= 8 storage, <= 16 texture limits and Tier-A/B paths", () => {
  checkWgsl("LAYER1_EROSION_STEP_TIER_A_WGSL", LAYER1_EROSION_STEP_TIER_A_WGSL, true);
  checkWgsl("LAYER1_EROSION_STEP_TIER_B_WGSL", LAYER1_EROSION_STEP_TIER_B_WGSL, false);
  checkWgsl("LAYER1_INSOLATION_CROP_WGSL", LAYER1_INSOLATION_CROP_WGSL, false);
  checkWgsl("LAYER1_PACK_ATLAS_WGSL", LAYER1_PACK_ATLAS_WGSL, false);
  assert.ok(LAYER1_EROSION_STEP_TIER_B_WGSL.includes("var<workgroup>"), "Tier-B must use workgroup shared memory");
});

test("Layer 1 256 m halo guarantees C0 seam continuity across adjacent 1,024 m tiles", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 4, iterations: 12, allocateTextures: false });
  try {
    const t0 = atlas.ensureTileSync(0, 0);
    const t1 = atlas.ensureTileSync(1, 0);

    let maxHeightJump = 0;
    let maxSoilJump = 0;
    let maxInsolJump = 0;
    let maxSlopeRatio = 0;

    for (let z = 34; z < LAYER1_TILE_M - 34; z += 32) {
      const a = atlas.sampleAt(LAYER1_TILE_M - 0.02, z)!;
      const b = atlas.sampleAt(LAYER1_TILE_M + 0.02, z)!;
      const left = sampleLayer1TileLocal(t0, LAYER1_TILE_M - 2, z);
      const right = sampleLayer1TileLocal(t1, 2, z);
      const slopeAcrossSeam = (right.height - left.height) / LAYER1_CELL_M;
      // Subtract the expected elevation delta across the 0.04 m sample gap so steep 50-75 deg cliffs aren't flagged as seams.
      maxHeightJump = Math.max(maxHeightJump, Math.abs(b.height - a.height - slopeAcrossSeam * 0.04));
      maxSoilJump = Math.max(maxSoilJump, Math.abs(a.soilDepth - b.soilDepth));
      maxInsolJump = Math.max(maxInsolJump, Math.abs(a.insolation - b.insolation));

      // Also check raw texel step across tile boundary (1022 m vs 1026 m) matches neighboring interior slope.
      const prev = sampleLayer1TileLocal(t0, LAYER1_TILE_M - 6, z);
      const diffSeam = Math.abs(right.height - left.height);
      const diffInterior = Math.abs(left.height - prev.height);
      maxSlopeRatio = Math.max(maxSlopeRatio, diffSeam - diffInterior);
    }

    assert.ok(maxHeightJump < 0.04, `expected C0 height jump < 0.04 m, got ${maxHeightJump.toFixed(4)}`);
    assert.ok(maxSoilJump < 0.02, `expected C0 soil jump < 0.02 m, got ${maxSoilJump.toFixed(4)}`);
    assert.ok(maxInsolJump < 0.01, `expected C0 insol jump < 0.01, got ${maxInsolJump.toFixed(4)}`);
    assert.ok(maxSlopeRatio < 0.85, `expected bounded curvature across tile border, got ${maxSlopeRatio.toFixed(4)}`);
  } finally {
    atlas.dispose();
  }
});

test("Layer 1 differential erosion preserves soil/talus differentiation and 8-azimuth aspect insolation split", () => {
  const tile = solveLayer1TileCpu(2, 1, WORLD_CFG, undefined, { iterations: 14 });
  assert.equal(tile.height.length, LAYER1_INTERIOR_RES * LAYER1_INTERIOR_RES);
  assert.equal(tile.terrainRgba16f.length, LAYER1_INTERIOR_RES * LAYER1_INTERIOR_RES * 4);
  assert.equal(tile.hydroRgba8.length, LAYER1_INTERIOR_RES * LAYER1_INTERIOR_RES * 4);

  let northInsolSum = 0;
  let northCount = 0;
  let southInsolSum = 0;
  let southCount = 0;
  let steepCount = 0;
  let thinSoilSteepCount = 0;

  for (let iz = 2; iz < tile.res - 2; iz += 2) {
    for (let ix = 2; ix < tile.res - 2; ix += 2) {
      const s = sampleLayer1TileLocal(tile, ix * LAYER1_CELL_M, iz * LAYER1_CELL_M);
      assert.ok(Number.isFinite(s.height) && Number.isFinite(s.insolation));
      if (s.height > 12 && s.slopeDeg > 10) {
        if (s.normalZ > 0.14) {
          southInsolSum += s.insolation;
          southCount++;
        } else if (s.normalZ < -0.14) {
          northInsolSum += s.insolation;
          northCount++;
        }
      }
      if (s.height > 18 && s.slopeDeg > 22) {
        steepCount++;
        if (s.soilDepth < 0.35) thinSoilSteepCount++;
      }
    }
  }

  if (southCount > 8 && northCount > 8) {
    const southMean = southInsolSum / southCount;
    const northMean = northInsolSum / northCount;
    assert.ok(
      southMean > northMean + 0.03,
      `south-facing slopes (${southMean.toFixed(3)}) must be warmer/brighter than north-facing (${northMean.toFixed(3)})`,
    );
  }
  if (steepCount > 10) {
    assert.ok(thinSoilSteepCount / steepCount > 0.5, "steep upland slopes should shed soil into thin regolith");
  }
});

test("Layer1TileAtlas handles toroidal slot wrapping, queued baking, and clean GPU disposal", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 4, iterations: 8, allocateTextures: true });
  try {
    assert.equal(toroidalSlotCoord(-1, 4), 3);
    assert.equal(toroidalSlotCoord(5, 4), 1);

    const before = atlas.getGpuResourceCounts();
    assert.equal(before.textures, 3);

    atlas.enqueueAround(500, 500, 1);
    assert.ok(atlas.stats().pendingCount > 0);
    const baked = atlas.stepQueue(4);
    assert.equal(baked, 4);

    // Trigger toroidal eviction by committing a tile sharing slot (0,0) -> (4,0).
    atlas.ensureTileSync(0, 0);
    atlas.ensureTileSync(4, 0);
    assert.equal(atlas.getResidentTile(0, 0), null);
    assert.ok(atlas.getResidentTile(4, 0) !== null);
    assert.ok(atlas.stats().evictions >= 1);

    const sample = atlas.sampleAt(4200, 120);
    assert.ok(sample !== null && Number.isFinite(sample.height));
  } finally {
    atlas.dispose();
  }
  assert.deepEqual(atlas.getGpuResourceCounts(), { buffers: 0, textures: 0 });
});
