import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, isBakedPineSpecies, scanLookOf } from "webgpu-trees";
import { BIOME_RECIPES, type BiomeRecipeId, createBiome } from "../src/index.ts";

const RECIPES: readonly BiomeRecipeId[] = [
  "woodlandMeadow",
  "danishCoastalHeath",
  "montaneValley",
  "mediterraneanKarst",
  "borealTaiga",
  "palmLagoon",
];

test("createBiome supports Seasonal growthModel, bakedPineShoots, and SeasonalGrowthOptions across all 6 recipes", () => {
  for (const recipe of RECIPES) {
    const biome = createBiome({
      recipe,
      side: 120,
      growthModel: "seasonal",
      seasonal: { whorledConifers: true, joinedForks: true },
      scans: { bakedPineShoots: { cell: 128 } },
    });
    try {
      assert.ok(biome.stats.treeCount > 0, `${recipe} should scatter trees`);
      assert.equal(biome.trees.plan.placements.length, biome.stats.treeCount);

      const usedPineSpecies = new Set<number>();
      for (const v of biome.trees.plan.variants) {
        const sp = ALL_SPECIES[v.species];
        if (sp && isBakedPineSpecies(sp, scanLookOf(sp))) usedPineSpecies.add(v.species);
      }

      const bp = biome.trees.bakedPineStats();
      if (usedPineSpecies.size > 0) {
        assert.ok(bp !== null && bp.trees > 0 && bp.shoots > 0, `${recipe} with pine species should initialize baked pine shoots`);
      } else {
        assert.equal(bp, null, `${recipe} without pine species should not allocate baked pine batch`);
      }
    } finally {
      biome.dispose();
    }
  }
});

test("createBiome forwards seasonal options when rebuilding through the sandbox", () => {
  const biome = createBiome({
    recipe: "woodlandMeadow",
    side: 100,
    growthModel: "seasonal",
    seasonal: { joinedForks: false },
    scans: false,
  });
  try {
    const oakBefore = biome.trees.grown.find((g) => g.skeleton.count > 10 && g.size.height > 4);
    if (oakBefore) assert.equal(oakBefore.joinedForks, undefined);

    const planted = biome.sandbox.plantTree({ x: 8, z: 12, species: "Oak", stage: "mature" });
    assert.equal(planted.ok, true, planted.note);

    for (const g of biome.trees.grown) {
      assert.equal(g.joinedForks, undefined, "seasonal.joinedForks=false should survive sandbox tree rebuild");
    }
  } finally {
    biome.dispose();
  }
});
