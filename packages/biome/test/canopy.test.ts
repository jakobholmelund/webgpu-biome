import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, TREE_STRIDE, packTrees } from "webgpu-trees";
import { bakeCanopyCpu, createCanopyMap, sampleCanopyCpu } from "../src/canopy.ts";

test("bakeCanopyCpu separates open ground, oak wood, conifer litter, and winter defoliation", () => {
  const oakIdx = ALL_SPECIES.findIndex((s) => s.name === "Oak");
  const pineIdx = ALL_SPECIES.findIndex((s) => s.name === "Scots pine");
  assert.ok(oakIdx >= 0 && pineIdx >= 0);

  // Oak grove centered around (-20, 0), Scots pine cluster around (+20, 0), open clearing at (0, +35).
  const trees = packTrees([
    { x: -22, y: 0, z: -2, species: oakIdx, height: 18, crownRadius: 7, crownBase: 4, trunkRadius: 0.45 },
    { x: -16, y: 0, z: 3, species: oakIdx, height: 17, crownRadius: 6.5, crownBase: 4, trunkRadius: 0.4 },
    { x: 20, y: 0, z: 0, species: pineIdx, height: 20, crownRadius: 5.5, crownBase: 9, trunkRadius: 0.38 },
  ]);
  assert.equal(trees.length, 3 * TREE_STRIDE);

  const bounds = { x0: -50, z0: -50, width: 100, depth: 100 };
  const summer = bakeCanopyCpu({ bounds, cell: 1, trees, species: ALL_SPECIES, foliageRetention: 1 });
  const winter = bakeCanopyCpu({ bounds, cell: 1, trees, species: ALL_SPECIES, foliageRetention: 0 });

  const openSummer = sampleCanopyCpu(summer, 0, 38);
  const oakSummer = sampleCanopyCpu(summer, -19, 0);
  const oakWinter = sampleCanopyCpu(winter, -19, 0);
  const pineSummer = sampleCanopyCpu(summer, 20, 0);
  const pineWinter = sampleCanopyCpu(winter, 20, 0);
  const pineDrip = sampleCanopyCpu(summer, 23.2, 0);

  assert.equal(openSummer.shelter, 0);
  assert.equal(openSummer.sky, 1);
  assert.equal(openSummer.litter, 0);

  assert.ok(oakSummer.shelter > 0.5, `expected strong summer oak shelter, got ${oakSummer.shelter}`);
  assert.ok(oakSummer.sky < 0.65);
  assert.ok(oakSummer.litter > 0.4);
  assert.ok(oakSummer.coniferShare < 0.05);

  // Deciduous oak opens up in winter, while evergreen Scots pine keeps its canopy.
  assert.ok(oakWinter.shelter < oakSummer.shelter * 0.5, "winter oak should transmit far more sky light");
  assert.ok(Math.abs(pineWinter.shelter - pineSummer.shelter) < 0.01, "evergreen pine keeps winter canopy");
  assert.ok(pineSummer.coniferShare > 0.95);
  assert.ok(pineDrip.mycorrhiza > 0.4, "ectormycorrhizal root zone should peak around drip line");

  // Verify createCanopyMap accepts seasonal bounce parameters cleanly.
  const gpuCanopy = createCanopyMap(summer);
  gpuCanopy.update(summer, 0.25, { autumnTurn: 0.9, foliageRetention: 0.8, snow: 0 });
  gpuCanopy.update(winter, 0.05, { autumnTurn: 0, foliageRetention: 0, snow: 0.85 });
  gpuCanopy.dispose();
});
