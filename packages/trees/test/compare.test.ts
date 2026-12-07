import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  TREE_GROWTH_MODELS,
  growCambiumTree,
  growSeasonalTree,
  growTree,
  speciesToCambiumDna,
  type TreeSize,
} from "../src/index.ts";
import {
  COMPARE_LAYOUTS,
  DEFAULT_SEASONAL_LAB_CONFIG,
  LAB_OBSTACLE_PRESETS,
  buildCambiumGrowthOptions,
  buildLabObstacles,
  buildSeasonalGrowthOptions,
  formatCompactCount,
  planCompareLayout,
  summarizeModelStats,
} from "../lab/compare.ts";

function findSpecies(name: string) {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  assert.ok(sp, `Missing test species ${name}`);
  return sp;
}

function defaultSizeOf(sp: { height: number; crownRadius: number; crownBase: number; trunkRadius: number }): TreeSize {
  return {
    height: sp.height,
    crownRadius: sp.crownRadius,
    crownBase: sp.crownBase,
    trunkRadius: sp.trunkRadius,
  };
}

test("planCompareLayout orders Classic < Seasonal < Cambium across spatial modes and aligns Stack at origin", () => {
  const names = ["Oak", "Stone pine", "Mexican fan palm", "Gorse"];
  for (const name of names) {
    const sp = findSpecies(name);
    for (const [, layout] of COMPARE_LAYOUTS) {
      const plan = planCompareLayout(sp, { layout, seed: 7, gapScale: 1, standMode: "auto" });
      assert.equal(plan.layout, layout);

      if (layout === "stack") {
        assert.equal(plan.slotsPerModel, 1);
        for (const model of TREE_GROWTH_MODELS) {
          assert.equal(plan.perModel[model].anchor.x, 0);
          assert.equal(plan.perModel[model].anchor.z, 0);
          assert.equal(plan.perModel[model].slots[0].x, 0);
          assert.equal(plan.perModel[model].slots[0].z, 0);
        }
      } else {
        assert.ok(
          plan.perModel.classic.anchor.x < plan.perModel.seasonal.anchor.x &&
            plan.perModel.seasonal.anchor.x < plan.perModel.cambium.anchor.x,
          `${name} ${layout}: expected Classic < Seasonal < Cambium x anchors`,
        );
        // No two slots across the 3 algorithms may collide in XZ.
        const allSlots = TREE_GROWTH_MODELS.flatMap((m) => plan.perModel[m].slots);
        for (let i = 0; i < allSlots.length; i++) {
          for (let j = i + 1; j < allSlots.length; j++) {
            const dist = Math.hypot(allSlots[i].x - allSlots[j].x, allSlots[i].z - allSlots[j].z);
            assert.ok(dist > 1.5, `${name} ${layout}: overlapping compare slots (${dist.toFixed(2)} m)`);
          }
        }
      }

      // Identical slot seeds across Classic, Seasonal, and Cambium.
      for (let k = 0; k < plan.slotsPerModel; k++) {
        assert.equal(plan.perModel.classic.slots[k].seed, plan.perModel.seasonal.slots[k].seed);
        assert.equal(plan.perModel.seasonal.slots[k].seed, plan.perModel.cambium.slots[k].seed);
      }

      if (layout === "ages") {
        assert.equal(plan.slotsPerModel, 4);
        const slots = plan.perModel.cambium.slots;
        for (let k = 1; k < slots.length; k++) {
          assert.ok((slots[k].size?.height ?? 0) >= (slots[k - 1].size?.height ?? 0));
          assert.ok(slots[k].z < slots[k - 1].z, `${name} ages: taller life stage must stand further back`);
        }
      }

      if (layout === "stands") {
        assert.equal(plan.slotsPerModel, 3);
        const slots = plan.perModel.cambium.slots;
        assert.equal(slots[0].seed, slots[1].seed);
        assert.equal(slots[1].seed, slots[2].seed);
        assert.ok((slots[0].stand?.enclosure ?? 1) < (slots[1].stand?.enclosure ?? 0));
        assert.ok((slots[1].stand?.enclosure ?? 1) < (slots[2].stand?.enclosure ?? 0));
      }
    }
  }
});

test("summarizeModelStats measures Classic, Seasonal, and Cambium grown trees for broadleaf and palm", () => {
  for (const name of ["Oak", "Mexican fan palm"]) {
    const sp = findSpecies(name);
    const sz = defaultSizeOf(sp);
    const grownClassic = growTree(sp, sz, 1001);
    const grownSeasonal = growSeasonalTree(sp, sz, 1001);
    const grownCambium = growCambiumTree(sp, sz, 1001);

    const mockPieces = [{ dabs: 320, wood: 140, sheets: 16, fronds: sp.architecture === "palm" ? 36 : 0, closeTriangles: 480 }];
    const statsList = [
      summarizeModelStats("classic", [grownClassic], mockPieces, 4.2, "trio"),
      summarizeModelStats("seasonal", [grownSeasonal], mockPieces, 7.5, "trio"),
      summarizeModelStats("cambium", [grownCambium], mockPieces, 18.4, "trio"),
    ];

    for (const st of statsList) {
      assert.ok(st.height > sp.height * 0.5 && st.height < sp.height * 1.4, `${name} ${st.model} height ${st.height}`);
      assert.ok(st.crownRadius > 0.2, `${name} ${st.model} radius ${st.crownRadius}`);
      assert.ok(st.skeletonNodes >= 2, `${name} ${st.model} nodes ${st.skeletonNodes}`);
      assert.equal(st.foliageKind, sp.architecture === "palm" ? "fronds" : "clumps");
      assert.ok(st.foliageCount > 0, `${name} ${st.model} foliage ${st.foliageCount}`);
      assert.equal(st.nearWood, 140);
      assert.equal(st.closeTriangles, 480);
    }
  }

  assert.equal(formatCompactCount(42), "42");
  assert.equal(formatCompactCount(1460), "1.5k");
  assert.equal(formatCompactCount(112400), "112k");
});

test("growCambiumTree supports naturalSize age stepping and DNA basalStems / angle overrides", () => {
  const oak = findSpecies("Oak");
  const sz = defaultSizeOf(oak);
  const young = growCambiumTree(oak, sz, 1001, undefined, { years: 4, naturalSize: true });
  const mature = growCambiumTree(oak, sz, 1001, undefined, { years: 28, naturalSize: true });

  // Keeps GrownTree.size aligned with target so engine vertex fit stays 1.0 across axes.
  assert.equal(young.size.height, sz.height);
  assert.equal(mature.size.height, sz.height);

  const stYoung = summarizeModelStats("cambium", [young], [], 1, "trio");
  const stMature = summarizeModelStats("cambium", [mature], [], 1, "trio");
  assert.ok(stYoung.height < stMature.height * 0.65, `expected young ${stYoung.height} < mature ${stMature.height}`);

  // basalStems override produces multi-stem collars on single-stemmed oak.
  const multi = growCambiumTree(oak, sz, 1001, undefined, { dna: { basalStems: 4 } });
  let rootStems = 0;
  for (let i = 0; i < multi.skeleton.count; i++) {
    if (multi.skeleton.parent[i] === -1) rootStems++;
  }
  assert.equal(rootStems, 4, "basalStems: 4 should yield 4 root-collar stems");

  // Branch angle & apical dominance overrides visibly alter crown radius.
  const fastigiate = growCambiumTree(oak, sz, 1001, undefined, {
    naturalSize: true,
    dna: { apicalDominance: 0.94, branchAngleDeg: 24, lateralPlagiotropism: 0.05 },
  });
  const wide = growCambiumTree(oak, sz, 1001, undefined, {
    naturalSize: true,
    dna: { apicalDominance: 0.25, branchAngleDeg: 78, lateralPlagiotropism: 0.8 },
  });
  const stFast = summarizeModelStats("cambium", [fastigiate], [], 1, "trio");
  const stWide = summarizeModelStats("cambium", [wide], [], 1, "trio");
  assert.ok(stFast.crownRadius < stWide.crownRadius, `fastigiate r=${stFast.crownRadius} vs wide r=${stWide.crownRadius}`);
});

test("growSeasonalTree supports naturalSize flush stepping and siteHistory presets", () => {
  const oak = findSpecies("Oak");
  const sz = defaultSizeOf(oak);
  const flush4 = growSeasonalTree(oak, sz, 1001, undefined, { flushes: 4, naturalSize: true });
  const flush22 = growSeasonalTree(oak, sz, 1001, undefined, { flushes: 22, naturalSize: true });

  assert.equal(flush4.size.height, sz.height);
  assert.equal(flush22.size.height, sz.height);
  const st4 = summarizeModelStats("seasonal", [flush4], [], 1, "trio");
  const st22 = summarizeModelStats("seasonal", [flush22], [], 1, "trio");
  assert.ok(st4.height < st22.height * 0.65, `flush 4 ${st4.height} vs flush 22 ${st22.height}`);

  // Option builders stay undefined when pristine and encode overrides when set.
  assert.equal(
    buildSeasonalGrowthOptions(DEFAULT_SEASONAL_LAB_CONFIG, { sharedAgeStep: 0, naturalSize: false }),
    undefined,
  );
  const compiledDna = speciesToCambiumDna(oak);
  assert.equal(
    buildCambiumGrowthOptions(compiledDna, { customDna: false, years: 0, sharedAgeStep: 0, naturalSize: false, joinedForks: true }),
    undefined,
  );

  const builtSeasonal = buildSeasonalGrowthOptions(
    { ...DEFAULT_SEASONAL_LAB_CONFIG, siteHistoryPreset: "interior-to-open", releaseFlush: 8 },
    { sharedAgeStep: 18, naturalSize: true },
  );
  assert.ok(builtSeasonal?.flushes === 18 && builtSeasonal.naturalSize === true);
  assert.equal(builtSeasonal.siteHistory?.length, 2);
  assert.equal(builtSeasonal.siteHistory?.[1].fromFlush, 8);

  const builtCambium = buildCambiumGrowthOptions(compiledDna, {
    customDna: true,
    years: 12,
    sharedAgeStep: 0,
    naturalSize: true,
    joinedForks: false,
  });
  assert.equal(builtCambium?.years, 12);
  assert.equal(builtCambium?.naturalSize, true);
  assert.equal(builtCambium?.joinedForks, false);
  assert.ok(builtCambium?.dna);
});

test("buildLabObstacles constructs boulder/cliff obstacles and visual meshes cleanly", () => {
  const oak = findSpecies("Oak");
  assert.ok(LAB_OBSTACLE_PRESETS.length >= 4);
  const none = buildLabObstacles("none", oak);
  assert.equal(none.obstacles.length, 0);
  const boulder = buildLabObstacles("boulder", oak);
  assert.equal(boulder.obstacles.length, 1);
  assert.equal(boulder.boxes.length, 1);
  const cliff = buildLabObstacles("cliff", oak);
  assert.equal(cliff.obstacles[0].shape, "box");
  assert.equal(cliff.obstacles[0].kind, "block");
  const cambium = buildCambiumGrowthOptions(null, {
    customDna: false,
    years: 20,
    sharedAgeStep: 0,
    naturalSize: false,
    joinedForks: true,
    windBias: [0.7, 0],
    obstacles: boulder.obstacles,
  });
  assert.ok(cambium?.windBias && cambium.obstacles?.length === 1);
});
