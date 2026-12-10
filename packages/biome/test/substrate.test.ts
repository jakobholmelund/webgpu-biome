import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REDWOOD_TRAIL_SPEC,
  TERRAIN_SHAPES,
  applyLitterEdaphics,
  applyRootHeaveMounds,
  bakeSubstrateGrid,
  evalFootpathProfile,
  evalTerrainShapeHeight,
  makePresetTerrain,
  sampleSubstrateCpu,
} from "../src/substrate.ts";

test("substrate computes accurate slope, normal, concavity, and TWI moisture ordering", () => {
  // Bowl at (-20, 0), dome/ridge at (+20, 0).
  const grid = bakeSubstrateGrid({
    x0: -48,
    z0: -48,
    nx: 97,
    nz: 97,
    cell: 1,
    waterTableY: -3,
    heightAt(x, z) {
      const bowl = -3.0 * Math.exp(-((x + 20) ** 2 + z ** 2) / 90);
      const ridge = 4.5 * Math.exp(-((x - 20) ** 2 + z ** 2) / 90);
      return bowl + ridge;
    },
  });

  const hollow = sampleSubstrateCpu(grid, -20, 0);
  const flat = sampleSubstrateCpu(grid, 0, 32);
  const ridge = sampleSubstrateCpu(grid, 20, 0);

  assert.ok(hollow.concavity > 0.4, `expected positive concavity in hollow, got ${hollow.concavity}`);
  assert.ok(ridge.concavity < -0.5, `expected negative concavity on ridge, got ${ridge.concavity}`);
  assert.ok(hollow.moisture > flat.moisture, `hollow moisture (${hollow.moisture}) > flat (${flat.moisture})`);
  assert.ok(flat.moisture > ridge.moisture, `flat moisture (${flat.moisture}) > ridge (${ridge.moisture})`);
  assert.ok(hollow.slopeDeg < 2, `center of hollow should be nearly flat, got ${hollow.slopeDeg}`);
  assert.ok(Math.hypot(...hollow.normal) - 1 < 1e-5);
});

test("applyLitterEdaphics acidifies conifer ground and enriches broadleaf humus", () => {
  const grid = bakeSubstrateGrid({
    x0: -20,
    z0: -20,
    nx: 41,
    nz: 41,
    cell: 1,
    heightAt: () => 0,
    basePhAt: () => 0.6,
    baseFertilityAt: () => 0.4,
  });

  const cnx = 21;
  const cnz = 21;
  const litter = new Float32Array(cnx * cnz);
  const conifer = new Float32Array(cnx * cnz);

  // Left half (i < 10): heavy conifer needle litter; right half (i > 12): broadleaf leaf duff.
  for (let j = 0; j < cnz; j++) {
    for (let i = 0; i < cnx; i++) {
      const k = j * cnx + i;
      if (i <= 8) {
        litter[k] = 0.9;
        conifer[k] = 1.0;
      } else if (i >= 12) {
        litter[k] = 0.9;
        conifer[k] = 0.0;
      }
    }
  }

  applyLitterEdaphics(grid, litter, conifer, cnx, cnz);

  const underPine = sampleSubstrateCpu(grid, -12, 0);
  const underOak = sampleSubstrateCpu(grid, 12, 0);
  assert.ok(underPine.soilPh < 0.45, `conifer litter should acidify pH, got ${underPine.soilPh}`);
  assert.ok(underOak.soilPh > underPine.soilPh + 0.15, "broadleaf soil should stay less acidic than pine");
  assert.ok(underOak.fertility > 0.5, `broadleaf litter should raise fertility, got ${underOak.fertility}`);
});

test("preset terrains stay finite and cover expected elevation relief", () => {
  assert.equal(TERRAIN_SHAPES.length, 7);
  for (const shape of TERRAIN_SHAPES) {
    const g = makePresetTerrain(shape, 120, 2);
    let minH = Infinity;
    let maxH = -Infinity;
    for (let k = 0; k < g.heights.length; k++) {
      const h = g.heights[k];
      assert.ok(Number.isFinite(h));
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
    assert.ok(maxH - minH > 2, `${shape} should have > 2 m elevation relief`);
  }

  // Footpath spline profile depresses twin ruts, raises mossy shoulders, and fades to 0 on perimeter.
  const zMid = 12;
  const cx = REDWOOD_TRAIL_SPEC.centerXAt(zMid);
  const rutSample = evalFootpathProfile(cx - (REDWOOD_TRAIL_SPEC.rutSpacing ?? 0.48), zMid, REDWOOD_TRAIL_SPEC);
  const hw = REDWOOD_TRAIL_SPEC.halfWidth ?? 1.45;
  const shoulderSample = evalFootpathProfile(cx + hw * 1.15, zMid, REDWOOD_TRAIL_SPEC);
  const rimSample = evalFootpathProfile(158, 158, REDWOOD_TRAIL_SPEC);
  assert.equal(rutSample.inTread, true);
  assert.ok(rutSample.heightDelta < -0.04, `expected depressed rut delta < -0.04, got ${rutSample.heightDelta}`);
  assert.ok(shoulderSample.heightDelta > 0.01, `expected raised shoulder delta > 0.01, got ${shoulderSample.heightDelta}`);
  assert.equal(rimSample.inTread, false);
  assert.equal(rimSample.heightDelta, 0);
});

test("preset erosion preserves exact C0 perimeter heights and applyRootHeaveMounds lifts veteran tree plates", () => {
  const g = makePresetTerrain("montane-ridge", 320, 2);
  const { nx, nz, x0, z0, cell, heights } = g;
  for (let i = 0; i < nx; i++) {
    const x = x0 + i * cell;
    assert.ok(Math.abs(heights[i] - evalTerrainShapeHeight("montane-ridge", x, z0)) < 1e-5);
    assert.ok(Math.abs(heights[(nz - 1) * nx + i] - evalTerrainShapeHeight("montane-ridge", x, z0 + (nz - 1) * cell)) < 1e-5);
  }
  for (let j = 0; j < nz; j++) {
    const z = z0 + j * cell;
    assert.ok(Math.abs(heights[j * nx] - evalTerrainShapeHeight("montane-ridge", x0, z)) < 1e-5);
    assert.ok(Math.abs(heights[j * nx + nx - 1] - evalTerrainShapeHeight("montane-ridge", x0 + (nx - 1) * cell, z)) < 1e-5);
  }

  const baseH = sampleSubstrateCpu(g, 0, 0).height;
  const trees = new Float32Array([0, baseH, 0, 0, 18, 5, 3, 0.45, 0, 42]);
  const flora = new Float32Array([0.9, baseH, 0.4, 0, 0.5, 0.5, 0, 12]);
  applyRootHeaveMounds(g, trees, 1, flora, 1);
  assert.ok(sampleSubstrateCpu(g, 0, 0).height > baseH + 0.08, "expected root-plate heave lift under veteran trunk");
  assert.ok(trees[1] > baseH + 0.06, "expected veteran tree base seated on heave crest");
  assert.ok(flora[1] > baseH + 0.03, "expected root-collar flora lifted onto heave mound");
});
