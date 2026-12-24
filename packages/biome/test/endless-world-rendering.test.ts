import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import {
  CLIPMAP_RING_SPECS,
  FAR_CANOPY_SLOTS_PER_SIDE,
  FLOATING_ORIGIN_STEP_M,
  FLOATING_ORIGIN_THRESHOLD_M,
  FloatingOrigin,
  LAYER2_TILE_M,
  Layer1TileAtlas,
  type MacroWorldConfig,
  buildClipmapRingGeometry,
  buildLakeBasinGeometry,
  buildOceanSkirtGeometry,
  buildRiverRibbonGeometry,
  createEndlessDistantForest,
  createEndlessMicroDetail,
  createEndlessRain,
  createEndlessTerrainClipmap,
  createEndlessVsmShadows,
  createEndlessWaterSystem,
  evalJohansenFastErosionCpu,
  makeWorldEnvSampler,
  queryHydrologyForBounds,
  solveLayer3Tile,
} from "../src/world/index.ts";

const WORLD_CFG: MacroWorldConfig = {
  seed: 202612,
  ecoregionScaleM: 2800,
  maxReliefM: 220,
  seaCoverage: 0.24,
  windHeadingDeg: 255,
};

test("FloatingOrigin keeps local coordinates bounded within threshold across 50 km flight", () => {
  const origin = new FloatingOrigin(0, 0, FLOATING_ORIGIN_STEP_M, FLOATING_ORIGIN_THRESHOLD_M);
  let wx = 0;
  let wz = 0;
  let maxLocal = 0;

  for (let step = 0; step < 500; step++) {
    wx += 100;
    wz += 42;
    origin.recenterIfNeeded(wx, wz);
    const [lx, lz] = origin.worldToLocal(wx, wz);
    maxLocal = Math.max(maxLocal, Math.abs(lx), Math.abs(lz));
    assert.ok(
      Math.abs(lx) <= FLOATING_ORIGIN_THRESHOLD_M && Math.abs(lz) <= FLOATING_ORIGIN_THRESHOLD_M,
      `local coordinates (${lx}, ${lz}) exceeded threshold ${FLOATING_ORIGIN_THRESHOLD_M}`,
    );
    const [backX, backZ] = origin.localToWorld(lx, lz);
    assert.ok(Math.hypot(backX - wx, backZ - wz) < 1e-6);
  }
  assert.ok(origin.recenterCount > 50, "long flight should trigger clean quantized recenters");
});

test("4-ring clipmap geometries and Johansen fast erosion filter are finite and crack-free", () => {
  assert.equal(CLIPMAP_RING_SPECS[0].stepM, 1);
  for (let i = 0; i < CLIPMAP_RING_SPECS.length; i++) {
    const built = buildClipmapRingGeometry(CLIPMAP_RING_SPECS[i]);
    try {
      const pos = built.geometry.getAttribute("position")!;
      assert.ok(built.vertexCount > 100 && built.triangleCount > 100);
      for (let k = 0; k < pos.count; k++) {
        assert.ok(
          Number.isFinite(pos.getX(k)) && Number.isFinite(pos.getY(k)) && Number.isFinite(pos.getZ(k)),
          `ring ${i} vertex ${k} must be finite`,
        );
      }
      if (i > 0) {
        assert.equal(built.spec.innerHalfM, CLIPMAP_RING_SPECS[i - 1].outerHalfM);
      }
    } finally {
      built.geometry.dispose();
    }
  }

  const slopeGully = evalJohansenFastErosionCpu(123.4, -56.7, 0.32, -0.18, 0.25, 45);
  const rockGully = evalJohansenFastErosionCpu(123.4, -56.7, 0.32, -0.18, 0.04, 45);
  assert.ok(Number.isFinite(slopeGully) && Number.isFinite(rockGully));
  assert.ok(Math.abs(slopeGully) > 0.01 && Math.abs(rockGully) > 0.005);
});

test("River ribbon, lake basin, ocean skirt, terrain clipmap, and water system dispose cleanly", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 8, iterations: 8, allocateTextures: true });
  atlas.ensureTileSync(0, 0);
  const sampler = makeWorldEnvSampler(atlas);
  const hydro = queryHydrologyForBounds(-2000, -2000, 2000, 2000, WORLD_CFG, atlas.getBasinCache());

  const riverBuilt = buildRiverRibbonGeometry(hydro.segments.slice(0, 24), 0, 0);
  try {
    const pos = riverBuilt.geometry.getAttribute("position")!;
    // Check monotonic downstream vertex elevations for every segment quad row (stride 8 vertices per segment)
    for (let s = 0; s * 8 + 7 < pos.count; s++) {
      const yUp = pos.getY(s * 8 + 1);
      const yDown = pos.getY(s * 8 + 5);
      assert.ok(yUp >= yDown - 1e-5, `river segment ${s} must flow downhill (${yUp} >= ${yDown})`);
      // Check bank skirt drops below channel surface
      const ySkirt = pos.getY(s * 8);
      assert.ok(ySkirt < yUp - 0.5, "river bank skirt must tuck below water surface");
    }
  } finally {
    riverBuilt.geometry.dispose();
  }

  const oceanBuilt = buildOceanSkirtGeometry(7680);
  assert.ok(oceanBuilt.triangleCount > 100);
  oceanBuilt.geometry.dispose();

  const lakeBuilt = buildLakeBasinGeometry(
    [{ id: "test-lake", basinKey: "0,0", centerX: 50, centerZ: 50, radiusX: 40, radiusZ: 30, waterY: 112.5, yaw: 0.4 }],
    0,
    0,
  );
  assert.equal(lakeBuilt.geometry.getAttribute("position")!.getY(0), 112.5);
  lakeBuilt.geometry.dispose();

  const clipmap = createEndlessTerrainClipmap(atlas);
  const distantForest = createEndlessDistantForest({
    capacity: 1200,
    atlas,
    farCanopyTex: clipmap.farCanopyTex,
    farCanopySpanM: FAR_CANOPY_SLOTS_PER_SIDE * LAYER2_TILE_M,
  });
  const water = createEndlessWaterSystem(atlas, 1600);
  const rain = createEndlessRain(512);
  const micro = createEndlessMicroDetail({ vsmShadows: undefined, scans: false });
  try {
    clipmap.setSkyViewTexture(null);
    distantForest.setSkyViewTexture(null);
    distantForest.setBeerShadowTexture(null);
    water.setSkyViewTexture(null);
    water.setAtlasTerrainTexture(null);
    rain.setRate(5.2);
    rain.update(0.8, 0.6, 4.0, 1.2, [1.1, 1.0, 0.9]);
    assert.ok(rain.getRate() > 5 && rain.mesh.visible);

    const microTrees = new Float32Array(20);
    microTrees[0] = 118; microTrees[1] = 12; microTrees[2] = 78; microTrees[4] = 14; microTrees[5] = 4; microTrees[6] = 4.5; microTrees[7] = 0.35;
    microTrees[10] = 124; microTrees[11] = 12; microTrees[12] = 84; microTrees[14] = 18; microTrees[15] = 5; microTrees[16] = 5.5; microTrees[17] = 0.42;
    const microRocks = new Float32Array(8);
    microRocks[0] = 116; microRocks[1] = 12; microRocks[2] = 82; microRocks[3] = 0; microRocks[4] = 1.6; microRocks[5] = 2.0;
    micro.update(
      120,
      80,
      0,
      0,
      sampler,
      microTrees,
      2,
      microRocks,
      1,
      { sunDir: [0.4, 0.7, 0.4], sunTint: [1.1, 1.0, 0.9], shadeTint: [0.5, 0.6, 0.8], aridity: 0.2, moss: 0.75 },
      true,
    );
    assert.ok(micro.counts.twigs > 0 && micro.counts.barkSlabs > 0 && micro.counts.pebbles > 0 && micro.counts.mossTufts > 0);
    assert.ok(micro.counts.chips === micro.counts.barkSlabs + micro.counts.pebbles);

    micro.update(
      120,
      80,
      0,
      0,
      sampler,
      microTrees,
      2,
      microRocks,
      1,
      { sunDir: [0.4, 0.7, 0.4], sunTint: [1.1, 1.0, 0.9], shadeTint: [0.5, 0.6, 0.8], aridity: 0.8, moss: 0.15 },
      true,
    );
    assert.equal(micro.counts.mossTufts, 0, "arid biomes must not place green moss tufts");

    const epiIds = new Set<number>();
    for (const id of ["tinderConk", "turkeyTail", "beardLichen", "swordFern", "woodSorrel"]) {
      const idx = ALL_FLORA_SPECIES.findIndex((f) => f.id === id);
      if (idx >= 0) epiIds.add(idx);
    }
    let foundEpiOrFlora = 0;
    for (let tx = 0; tx < 3 && foundEpiOrFlora === 0; tx++) {
      const l3 = solveLayer3Tile(tx, 0, sampler, WORLD_CFG);
      for (let i = 0; i < l3.floraCount; i++) {
        if (epiIds.has(Math.round(l3.flora[i * FLORA_STRIDE + 3]))) foundEpiOrFlora++;
      }
    }
    assert.ok(foundEpiOrFlora > 0, "solveLayer3Tile should place webgpu-flora epiphytes/ferns on humid forested tiles");
    clipmap.update(120, 80, 0, 0, sampler, {
      sunDir: [0.4, 0.7, 0.4],
      sunTint: [1.1, 1.0, 0.9],
      shadeTint: [0.5, 0.6, 0.8],
    });
    distantForest.update(
      120,
      80,
      0,
      0,
      atlas,
      sampler,
      (tx, tz) => (clipmap.getLayer2Tile(tx, tz, sampler)),
      clipmap.getLayer2CommitVersion(),
      {
        sunDir: [0.4, 0.7, 0.4],
        sunTint: [1.1, 1.0, 0.9],
        shadeTint: [0.5, 0.6, 0.8],
      },
      true,
    );
    water.update(120, 80, 0, 0, {
      timeS: 1.5,
      sunDir: [0.4, 0.7, 0.4],
      sunTint: [1.1, 1.0, 0.9],
      skyZenithTint: [0.14, 0.34, 0.68],
      skyHorizonTint: [0.55, 0.68, 0.85],
      waterTint: [0.06, 0.24, 0.26],
      waterAbsorb: [0.35, 0.14, 0.14],
    });
    assert.ok(clipmap.rings.length === 4);
    assert.ok(water.getStats().oceanVisible);
    assert.ok(distantForest.shellMesh.geometry.getAttribute("aShell")?.count === 6);
    assert.ok(distantForest.getGpuResourceCounts().buffers >= 4);
  } finally {
    micro.dispose();
    rain.dispose();
    water.dispose();
    distantForest.dispose();
    clipmap.dispose();
    atlas.dispose();
  }

  assert.deepEqual(micro.getGpuResourceCounts(), { buffers: 0, textures: 0 });
  assert.deepEqual(rain.getGpuResourceCounts(), { buffers: 0, textures: 0 });
  assert.deepEqual(water.getGpuResourceCounts(), { buffers: 0, textures: 0 });
  assert.deepEqual(distantForest.getGpuResourceCounts(), { buffers: 0, textures: 0 });
  assert.deepEqual(clipmap.getGpuResourceCounts(), { buffers: 0, textures: 0 });
});

test("Endless VSM shadows and clipmap canopy shelter/conifer encoding dispose cleanly", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 8, iterations: 8, allocateTextures: true });
  atlas.ensureTileSync(0, 0);
  const vsm = createEndlessVsmShadows();
  const clipmap = createEndlessTerrainClipmap(atlas, { vsmShadows: vsm });
  try {
    assert.equal(vsm.postShadowView.vsmEnabled, false);
    assert.ok(vsm.postShadowView.vsmPhysicalDepthTex === vsm.vsmPhysicalDepthTex);
    assert.ok(vsm.postShadowView.vsmPageTableTex === vsm.vsmPageTableTex);
    assert.deepEqual(vsm.getGpuResourceCounts(), { buffers: 1, textures: 3 });

    // Place one conifer (species idx 1) at (20, 20) and check R (shelter) > 0, A (conifer) === 255, open cell R === 0
    const trees = new Float32Array(10);
    trees[0] = 20;
    trees[1] = 10;
    trees[2] = 20;
    trees[3] = 1;
    trees[4] = 18;
    trees[5] = 6;
    const rocks = new Float32Array(0);
    const coniferFlags = new Uint8Array([0, 1]);

    clipmap.updateLocalShadows(20, 20, 0, 0, [0.4, 0.7, 0.4], trees, 1, rocks, 0, coniferFlags);
    const img = clipmap.canopyShelterTex.image as { data: Uint8Array; width: number; height: number };
    const bounds = clipmap.getCanopyBoundsLocal(0, 0);
    const cx = Math.floor(((20 - bounds.x0) / bounds.width) * img.width);
    const cz = Math.floor(((20 - bounds.z0) / bounds.depth) * img.height);
    const centerIdx = (cz * img.width + cx) * 4;
    assert.ok(img.data[centerIdx] > 100, `expected canopy shelter R > 100, got ${img.data[centerIdx]}`);
    assert.ok(img.data[centerIdx + 3] > 200, `expected conifer fraction A > 200, got ${img.data[centerIdx + 3]}`);
    assert.equal(img.data[0], 0, "far open texel should have zero canopy shelter");
  } finally {
    clipmap.dispose();
    vsm.dispose();
    atlas.dispose();
  }
  assert.deepEqual(vsm.getGpuResourceCounts(), { buffers: 0, textures: 0 });
  assert.deepEqual(clipmap.getGpuResourceCounts(), { buffers: 0, textures: 0 });
});
