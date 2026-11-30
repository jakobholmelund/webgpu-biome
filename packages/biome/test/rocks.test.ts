import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { ALL_SPECIES, TREE_STRIDE } from "webgpu-trees";
import { BARE_GROUND, type EcotoneRules, solveBiomeStrata } from "../src/ecotone.ts";
import { ALL_FLORA_SPECIES, FLORA_SPECIES, FLORA_STRIDE } from "../src/flora/index.ts";
import { ALL_ROCK_SPECIES, ROCK_SPECIES, ROCK_STRIDE } from "webgpu-rocks";
import { bakeSubstrateGrid, sampleSubstrateCpu } from "../src/substrate.ts";

test("solveBiomeStrata aligns cliff-contour slabs downslope, clears tree footprints, stamps BARE_GROUND, and boosts fern halos", () => {
  // East-facing ridge rising toward -X with a steep slope around x in [-18, +8] and flatter apron east of x > 12.
  const substrate = bakeSubstrateGrid({
    x0: -48,
    z0: -48,
    nx: 97,
    nz: 97,
    cell: 1,
    heightAt(x) {
      return 14 * (1 / (1 + Math.exp((x + 4) / 8)));
    },
  });

  const baseRules: EcotoneRules = {
    treeSpacing: 6,
    maxTrees: 120,
    rockSlopeDeg: 32,
    maxCanopyShelterForGrass: 0.8,
    maxLitterForGrass: 0.85,
    rocks: [
      {
        speciesId: ROCK_SPECIES.alpineSchistCrag.id,
        mode: "cliff-contour",
        spacing: 6.5,
        weight: 1.5,
        niche: { minSlopeDeg: 22, maxSlopeDeg: 70 },
        scaleRange: [0.9, 1.1],
      },
      {
        speciesId: ROCK_SPECIES.graniteErratic.id,
        mode: "outcrop",
        spacing: 7.5,
        colonyRadius: 10,
        weight: 1.4,
        niche: { elevation: [-2, 10], maxSlopeDeg: 22 },
        scaleRange: [1.0, 1.2],
      },
    ],
    overstory: [
      { speciesName: "Scots pine", weight: 1.6, role: "canopy", niche: { maxSlopeDeg: 30 } },
    ],
    flora: [
      // Dry edge fern that needs rock-halo moisture + shelter boost or moderate shelter to thrive cleanly.
      { speciesId: FLORA_SPECIES.ladyFern.id, spacing: 1.6, colonyRadius: 6, weight: 1.3, niche: { moisture: [0.48, 1.0], maxSlopeDeg: 26 } },
    ],
    turf: [
      { row: 0, weight: 1.4, niche: { maxSlopeDeg: 30 } },
    ],
  };

  const withRocks = solveBiomeStrata({
    substrate,
    rules: baseRules,
    treeSpecies: ALL_SPECIES,
    mapCell: 1,
    canopyCell: 2,
    seed: 91,
  });
  const withoutRocks = solveBiomeStrata({
    substrate,
    rules: { ...baseRules, rocks: [] },
    treeSpecies: ALL_SPECIES,
    mapCell: 1,
    canopyCell: 2,
    seed: 91,
  });

  assert.ok(withRocks.rockCount >= 8, `expected >= 8 rocks placed, got ${withRocks.rockCount}`);
  assert.equal(withRocks.rocks.length, withRocks.rockCount * ROCK_STRIDE);

  // Verify cliff-contour slabs face outward downslope (+X where normalX > 0).
  const cragIdx = ALL_ROCK_SPECIES.findIndex((s) => s.id === "alpineSchistCrag");
  let cragCount = 0;
  const rockCenters: [number, number, number][] = [];
  for (let i = 0; i < withRocks.rockCount; i++) {
    const o = i * ROCK_STRIDE;
    const rx = withRocks.rocks[o];
    const rz = withRocks.rocks[o + 2];
    const spIdx = Math.round(withRocks.rocks[o + 3]);
    const r = withRocks.rocks[o + 5];
    const yaw = withRocks.rocks[o + 6];
    rockCenters.push([rx, rz, r]);
    if (spIdx === cragIdx) {
      cragCount++;
      const sub = sampleSubstrateCpu(substrate, rx, rz);
      // Local +Z rotates to (-sin(yaw), cos(yaw)); dot with downslope XZ normal should be strongly positive.
      const fwdX = -Math.sin(yaw);
      const fwdZ = Math.cos(yaw);
      const nx = sub.normal[0];
      const nz = sub.normal[2];
      const nXZ = Math.hypot(nx, nz) || 1;
      const dotAlign = (fwdX * nx + fwdZ * nz) / nXZ;
      assert.ok(dotAlign > 0.8, `cliff-contour slab should face downslope (dot=${dotAlign.toFixed(3)})`);
    }
  }
  assert.ok(cragCount >= 3, `expected >= 3 cliff-contour crags on steep slope, got ${cragCount}`);

  // Confirm no tree center sits inside a solid rock footprint.
  for (let t = 0; t < withRocks.treeCount; t++) {
    const o = t * TREE_STRIDE;
    const tx = withRocks.trees[o];
    const tz = withRocks.trees[o + 2];
    for (const [rx, rz, rr] of rockCenters) {
      assert.ok(Math.hypot(tx - rx, tz - rz) >= rr * 0.5, `tree too close to rock center`);
    }
  }

  // Confirm BARE_GROUND is stamped at rock centers in grassMap.
  let bareAtRocks = 0;
  for (const [rx, rz] of rockCenters) {
    const gi = Math.floor((rx - withRocks.grassMap.x0) / withRocks.grassMap.cell);
    const gj = Math.floor((rz - withRocks.grassMap.z0) / withRocks.grassMap.cell);
    if (gi >= 0 && gi < withRocks.grassMap.nx && gj >= 0 && gj < withRocks.grassMap.nz) {
      if (withRocks.grassMap.ids[gj * withRocks.grassMap.nx + gi] === BARE_GROUND) bareAtRocks++;
    }
  }
  assert.ok(bareAtRocks >= Math.floor(rockCenters.length * 0.6), `expected BARE_GROUND under rocks (${bareAtRocks}/${rockCenters.length})`);

  // Confirm fern count benefits from boulder/cliff moisture+shelter halos.
  assert.ok(withRocks.floraCount >= withoutRocks.floraCount, `flora should match or increase with rock halos (${withRocks.floraCount} vs ${withoutRocks.floraCount})`);
  assert.equal(withRocks.flora.length, withRocks.floraCount * FLORA_STRIDE);
  assert.equal(ALL_FLORA_SPECIES.length, 28);
});

test("all 14 rock lithologies have valid reference plates in lab/references/rocks/", () => {
  const refsDir = resolve(import.meta.dirname, "../lab/references/rocks");
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  for (const sp of ALL_ROCK_SPECIES) {
    const p = resolve(refsDir, `${kebab(sp.id)}.jpg`);
    const st = statSync(p);
    assert.ok(st.size > 15_000, `${p} should exceed 15 KB, got ${st.size}`);
  }
});
