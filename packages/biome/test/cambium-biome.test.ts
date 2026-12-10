import assert from "node:assert/strict";
import { test } from "node:test";
import { type BiomeRecipeId, createBiome } from "../src/index.ts";

const RECIPES: readonly BiomeRecipeId[] = [
  "woodlandMeadow",
  "danishCoastalHeath",
  "montaneValley",
  "mediterraneanKarst",
  "borealTaiga",
  "palmLagoon",
];

test("createBiome defaults to Cambium growthModel, native 3D twigs, and CambiumGrowthOptions across all 6 recipes", () => {
  for (const recipe of RECIPES) {
    const biome = createBiome({
      recipe,
      side: 120,
      cambium: { joinedForks: true },
      scans: { bakedPineShoots: { cell: 128 } },
    });
    try {
      assert.ok(biome.stats.treeCount > 0, `${recipe} should scatter trees`);
      assert.equal(biome.trees.plan.placements.length, biome.stats.treeCount);

      assert.ok(biome.trees.grown.length > 0, `${recipe} should grow variants`);
      const hasWoodyCambium = biome.trees.grown.some((g) => !g.palm && Boolean(g.cambium && g.cambium.twigs.count > 0));
      const hasCambiumTwigMeshes = biome.trees.object.children.some((c) => c.name.startsWith("trees-cambium-twig-"));
      assert.equal(hasCambiumTwigMeshes, hasWoodyCambium, `${recipe} should expose native Cambium 3D twig meshes whenever non-palm species exist`);
      assert.equal(biome.trees.bakedPineStats(), null, `${recipe} Cambium real renders native 3D pine twigs instead of bakedPineShoots`);
    } finally {
      biome.dispose();
    }
  }
});

test("createBiome forwards cambium options when rebuilding through the sandbox", () => {
  const biome = createBiome({
    recipe: "woodlandMeadow",
    side: 100,
    growthModel: "cambium",
    cambium: { joinedForks: false },
    scans: false,
  });
  try {
    const oakBefore = biome.trees.grown.find((g) => g.skeleton.count > 10 && g.size.height > 4);
    if (oakBefore) assert.equal(oakBefore.joinedForks, undefined);

    const planted = biome.sandbox.plantTree({ x: 8, z: 12, species: "Oak", stage: "mature" });
    assert.equal(planted.ok, true, planted.note);

    for (const g of biome.trees.grown) {
      assert.equal(g.joinedForks, undefined, "cambium.joinedForks=false should survive sandbox tree rebuild");
    }
  } finally {
    biome.dispose();
  }
});
