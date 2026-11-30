import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, STARTER_SPECIES, TREE_STRIDE, createTrees, scatterTrees } from "../src/index.ts";
import { hillHeight, hills, makeHillTerrainTexture } from "../lab/world.ts";

test("scatterTrees is deterministic, respects slope/elevation/allow masks, and feeds createTrees", () => {
  const opts = {
    x0: -100,
    z0: -100,
    width: 200,
    depth: 200,
    spacing: 20,
    seed: 77,
    species: STARTER_SPECIES,
    biomes: [
      { species: 0, weight: 2, minElevation: 0, maxElevation: 50, maxSlopeDeg: 25, scaleRange: [0.8, 1.2] as [number, number] },
      { species: 1, weight: 1, minElevation: 10, maxElevation: 80, maxSlopeDeg: 30 },
    ],
    // Gentle hill on the west, vertical cliff wall on the east (x > 40).
    heightAt: (x: number) => (x > 40 ? (x - 40) * 5 : Math.max(0, 15 - Math.abs(x) * 0.2)),
    allowAt: (x: number, z: number) => Math.hypot(x, z) >= 25, // clearing in the center
  };

  const a = scatterTrees(opts);
  const b = scatterTrees(opts);
  assert.equal(a.length % TREE_STRIDE, 0);
  assert.ok(a.length > 0, "emits trees");
  assert.deepEqual(a, b, "deterministic for fixed seed");

  for (let i = 0; i < a.length; i += TREE_STRIDE) {
    const x = a[i];
    const z = a[i + 2];
    assert.ok(Math.hypot(x, z) >= 25, "respects allowAt clearing");
    assert.ok(x <= 40, `steep cliff at x=${x} should be excluded`);
  }

  const made = createTrees({ trees: a, species: STARTER_SPECIES, scans: false });
  assert.equal(made.plan.placements.length, a.length / TREE_STRIDE);
  made.dispose();
});

test("lab Hills biome scatter places trees onto terrain heightfield and prepares GPU terrain texture", () => {
  const packed = hills(ALL_SPECIES, { side: 400, spacing: 20, maxSlopeDeg: 28, seed: 7 });
  assert.equal(packed.length % TREE_STRIDE, 0);
  assert.ok(packed.length > 0, "hills emits trees");

  const eps = 1;
  for (let i = 0; i < packed.length; i += TREE_STRIDE) {
    const x = packed[i];
    const y = packed[i + 1];
    const z = packed[i + 2];
    const expectedY = hillHeight(x, z);
    assert.ok(Math.abs(y - expectedY) < 1e-4, `tree y=${y} matches hillHeight=${expectedY}`);
    const dhx = (hillHeight(x + eps, z) - hillHeight(x - eps, z)) / (2 * eps);
    const dhz = (hillHeight(x, z + eps) - hillHeight(x, z - eps)) / (2 * eps);
    const slopeDeg = (Math.atan(Math.hypot(dhx, dhz)) * 180) / Math.PI;
    assert.ok(slopeDeg <= 28.5, `slope ${slopeDeg} exceeds maxSlopeDeg`);
  }

  const singleSpecies = hills(ALL_SPECIES, { side: 300, spacing: 25, seed: 7 }, 2);
  for (let i = 0; i < singleSpecies.length; i += TREE_STRIDE) {
    assert.equal(singleSpecies[i + 3], 2);
  }

  const tex = makeHillTerrainTexture(400, 32);
  assert.equal(tex.image.width, 32);
  assert.equal(tex.image.height, 32);
  assert.ok(tex.image.data instanceof Float32Array);
  tex.dispose();
});
