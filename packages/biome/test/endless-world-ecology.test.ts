import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import { ROCK_SPECIES, ROCK_STRIDE } from "webgpu-rocks";
import { ALL_SPECIES, TREE_STRIDE } from "webgpu-trees";
import { MAX_SPECIES as MAX_GRASS_SPECIES } from "webgpu-grass";
import {
  CURATED_ENDLESS_GRASS_KEYS,
  type EcologicalEnv,
  LAYER3_TILE_M,
  Layer1TileAtlas,
  type MacroWorldConfig,
  PROVINCE_IDS,
  PROVINCES,
  bakeLayer3GroundCoupling,
  buildEndlessGrassSpecies,
  evalEcologicalFitness,
  makeWorldEnvSampler,
  solveLayer2Stands,
  solveLayer3Tile,
} from "../src/world/index.ts";

const WORLD_CFG: MacroWorldConfig = {
  seed: 202612,
  ecoregionScaleM: 2800,
  maxReliefM: 220,
  seaCoverage: 0.24,
  windHeadingDeg: 255,
};

test("all 9 provinces reference valid tree, rock, flora, and <= 16 grass species IDs", () => {
  const treeNames = new Set(ALL_SPECIES.map((s) => s.name));
  const floraIds = new Set(ALL_FLORA_SPECIES.map((f) => f.id));
  const rockIds = new Set(Object.keys(ROCK_SPECIES));

  assert.equal(PROVINCE_IDS.length, 9);
  assert.ok(CURATED_ENDLESS_GRASS_KEYS.length <= MAX_GRASS_SPECIES, "must stay within MAX_SPECIES = 16");
  const grassList = buildEndlessGrassSpecies();
  assert.equal(grassList.length, CURATED_ENDLESS_GRASS_KEYS.length);

  for (const id of PROVINCE_IDS) {
    const p = PROVINCES[id];
    assert.ok(p.trees.length >= 4, `${id} needs >= 4 tree guilds`);
    for (const t of p.trees) {
      assert.ok(treeNames.has(t.speciesName), `${id} references unknown tree '${t.speciesName}'`);
    }
    for (const r of p.rocks) {
      assert.ok(rockIds.has(r), `${id} references unknown rock '${String(r)}'`);
    }
    for (const f of p.flora) {
      assert.ok(floraIds.has(f.speciesId), `${id} references unknown flora '${f.speciesId}'`);
    }
    assert.ok(CURATED_ENDLESS_GRASS_KEYS.includes(p.grass.primary));
    assert.ok(CURATED_ENDLESS_GRASS_KEYS.includes(p.grass.secondary));
    assert.ok(CURATED_ENDLESS_GRASS_KEYS.includes(p.grass.wet));
  }
  assert.ok(
    PROVINCES.pacificCathedralGorge.canopyCoverScale > PROVINCES.mediterraneanLimestoneKarst.canopyCoverScale * 2 &&
      PROVINCES.mediterraneanLimestoneKarst.canopyCoverScale > PROVINCES.redRockSandstoneCanyon.canopyCoverScale * 2,
    "Province canopyCoverScale must strongly separate dense rainforest, open karst woodland, and sparse canyon scrub",
  );
  assert.ok(
    PROVINCES.redRockSandstoneCanyon.riparianBoost > PROVINCES.redRockSandstoneCanyon.canopyCoverScale * 5,
    "Arid canyon trees should concentrate tightly into riparian oases",
  );
});

test("11-axis evalEcologicalFitness separates cool north vs warm south montane slopes", () => {
  const northEnv: EcologicalEnv = {
    tempC: 3.5,
    precip: 0.65,
    continentalness: 0.55,
    insolation: 0.16,
    soilDepth: 0.6,
    moisture: 0.65,
    soilPh: 0.4,
    fertility: 0.5,
    exposure: 0.35,
    slopeDeg: 22,
    light: 0.85,
    height: 110,
    riverDist: 90,
    saltSpray: 0,
    lithology: "granite",
  };
  const southEnv: EcologicalEnv = { ...northEnv, insolation: 0.88, moisture: 0.38 };

  const fir = PROVINCES.montaneLarchAlpine.trees.find((t) => t.speciesName === "Subalpine fir")!;
  const pine = PROVINCES.montaneLarchAlpine.trees.find((t) => t.speciesName === "Scots pine")!;
  const larch = PROVINCES.montaneLarchAlpine.trees.find((t) => t.speciesName === "European larch")!;

  assert.ok(
    evalEcologicalFitness(northEnv, fir.niche) > evalEcologicalFitness(southEnv, fir.niche) * 1.4,
    "Subalpine fir must strongly favor shaded cool north slopes",
  );
  assert.ok(
    evalEcologicalFitness(southEnv, pine.niche) > evalEcologicalFitness(northEnv, pine.niche) * 1.4,
    "Scots pine must favor sunlit warm south slopes",
  );
  assert.ok(
    evalEcologicalFitness(southEnv, larch.niche) > evalEcologicalFitness(northEnv, larch.niche),
    "European larch must favor sunnier montane faces",
  );
});

test("Layer 2 stands, Layer 3 competition halo, riparian corridors, soil-gated rocks, and continuous grass work cohesively", () => {
  const atlas = new Layer1TileAtlas(WORLD_CFG, { slotsPerSide: 6, iterations: 10, allocateTextures: false });
  try {
    const sampler = makeWorldEnvSampler(atlas);
    const l2 = solveLayer2Stands(0, 0, sampler, WORLD_CFG);
    assert.equal(l2.farCanopyData.length, 128 * 128 * 4);
    assert.ok(l2.standMap.size >= 3, "512 m tile should contain multiple warped Voronoi stands");

    // Solve two adjacent 128 m tiles sharing edge x = 128 m
    const t0 = solveLayer3Tile(0, 0, sampler, WORLD_CFG);
    const t1 = solveLayer3Tile(1, 0, sampler, WORLD_CFG);

    assert.equal(t0.trees.length, t0.treeCount * TREE_STRIDE);
    assert.equal(t0.rocks.length, t0.rockCount * ROCK_STRIDE);
    assert.equal(t0.flora.length, t0.floraCount * FLORA_STRIDE);

    // Check zero overlapping tree trunks across the 128 m border (halo competition guarantees min spacing)
    for (let i = 0; i < t0.treeCount; i++) {
      const ax = t0.trees[i * TREE_STRIDE];
      const az = t0.trees[i * TREE_STRIDE + 2];
      if (ax < LAYER3_TILE_M - 8) continue;
      for (let j = 0; j < t1.treeCount; j++) {
        const bx = t1.trees[j * TREE_STRIDE];
        const bz = t1.trees[j * TREE_STRIDE + 2];
        if (bx > LAYER3_TILE_M + 8) continue;
        const dist = Math.hypot(ax - bx, az - bz);
        assert.ok(dist >= 2.0, `seam tree overlap detected across x=128 m boundary: dist=${dist.toFixed(2)}`);
      }
    }

    // Verify soil/talus/cobble rock placement discipline
    for (let i = 0; i < t0.rockCount; i++) {
      const rx = t0.rocks[i * ROCK_STRIDE];
      const rz = t0.rocks[i * ROCK_STRIDE + 2];
      const l1 = sampler.sampleLayer1(rx, rz)!;
      assert.ok(
        l1.soilDepth < 0.25 || l1.talusDepth > 0.2 || l1.slopeDeg > 24 || l1.riverDist < 15,
        `rock placed at (${rx.toFixed(1)}, ${rz.toFixed(1)}) unexpectedly has deep gentle soil`,
      );
    }

    // Verify continuous ground coupling yields intermediate non-binary grass density gradients
    const gc0 = bakeLayer3GroundCoupling(t0, sampler, WORLD_CFG.seed);
    let intermediateDensityCount = 0;
    for (let i = 0; i < gc0.grassDensity.length; i++) {
      const d = gc0.grassDensity[i];
      assert.ok(d >= 0 && d <= 1, "grass density must stay in [0, 1]");
      if (d > 0.05 && d < 0.95) intermediateDensityCount++;
    }
    assert.ok(
      intermediateDensityCount > 20,
      `continuous grass coupling should produce smooth gradients, got only ${intermediateDensityCount} intermediate cells`,
    );

    // Check riparian affinity: trees within 20 m of a river spline have a much higher share of riparian species
    const riparianSpeciesNames = new Set(["Black alder", "Crack willow", "Red alder", "California sycamore", "California fan palm"]);
    const ripIndices = new Set(
      ALL_SPECIES.map((s, idx) => (riparianSpeciesNames.has(s.name) ? idx : -1)).filter((x) => x >= 0),
    );
    let nearRiverTotal = 0;
    let nearRiverRip = 0;
    let uplandTotal = 0;
    let uplandRip = 0;
    for (const tile of [t0, t1, solveLayer3Tile(2, 0, sampler, WORLD_CFG), solveLayer3Tile(0, 1, sampler, WORLD_CFG)]) {
      for (let i = 0; i < tile.treeCount; i++) {
        const tx = tile.trees[i * TREE_STRIDE];
        const tz = tile.trees[i * TREE_STRIDE + 2];
        const spIdx = Math.round(tile.trees[i * TREE_STRIDE + 3]);
        const l1 = sampler.sampleLayer1(tx, tz);
        if (!l1) continue;
        const isRip = ripIndices.has(spIdx);
        if (l1.riverDist < 22) {
          nearRiverTotal++;
          if (isRip) nearRiverRip++;
        } else if (l1.riverDist > 60) {
          uplandTotal++;
          if (isRip) uplandRip++;
        }
      }
    }
    if (nearRiverTotal >= 4 && uplandTotal >= 10) {
      assert.ok(
        nearRiverRip / nearRiverTotal > uplandRip / uplandTotal,
        `riparian share near river (${nearRiverRip}/${nearRiverTotal}) must exceed upland (${uplandRip}/${uplandTotal})`,
      );
    }
  } finally {
    atlas.dispose();
  }
});
