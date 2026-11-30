import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, TREE_STRIDE } from "webgpu-trees";
import { effectiveSnow, evalDaylightTints, evalPhenology, evalSolarDirection, seasonPresetForDay, windVectorFrom } from "../src/climate.ts";
import { BARE_GROUND, type EcotoneRules, nicheScore, solveBiomeStrata } from "../src/ecotone.ts";
import { bakeSubstrateGrid } from "../src/substrate.ts";

test("climate ephemeris, phenology, and daylight tints behave physically", () => {
  const noonSummer = evalSolarDirection(55, 172, 12);
  const dawnSummer = evalSolarDirection(55, 172, 5.5);
  const noonWinter = evalSolarDirection(55, 355, 12);

  assert.ok(noonSummer[1] > noonWinter[1] + 0.3, "summer noon sun higher than winter noon");
  assert.ok(noonSummer[1] > dawnSummer[1] + 0.3, "noon sun higher than dawn");
  assert.ok(dawnSummer[0] > 0.5, "dawn sun rises in the east (+x)");

  const summerTints = evalDaylightTints(noonSummer);
  const dawnTints = evalDaylightTints(dawnSummer);
  assert.ok(dawnTints.sunTint[0] > dawnTints.sunTint[2] * 1.6, "dawn sun should be warmer than noon");
  assert.ok(summerTints.shadeTint[2] > summerTints.shadeTint[0], "clear daylight shade stays cool blue");

  const winterP = evalPhenology(15);
  const summerP = evalPhenology(172);
  const lateSummerP = evalPhenology(225);
  const autumnP = evalPhenology(275);
  assert.equal(winterP.foliageRetention, 0);
  assert.equal(summerP.foliageRetention, 1);
  assert.ok(winterP.winterSnow > 0.7, `expected deep winter snow cover, got ${winterP.winterSnow}`);
  assert.equal(summerP.winterSnow, 0);
  assert.equal(effectiveSnow({ snow: 0 }, winterP), 0, "snow=0 stays snowless unless user enables snow");
  assert.equal(effectiveSnow({ snow: 0.78 }, winterP), 0.78);
  assert.equal(effectiveSnow({ snow: 0.9 }, summerP), 0.9);
  assert.equal(seasonPresetForDay(15), "Winter");
  assert.equal(seasonPresetForDay(112), "Spring");
  assert.equal(seasonPresetForDay(172), "Summer");
  assert.equal(seasonPresetForDay(225), "LateSummer");
  assert.equal(seasonPresetForDay(282), "Autumn");
  assert.ok(lateSummerP.heatherBloom > 0.7, "late August heather bloom peak");
  assert.ok(autumnP.fungiSeason > 0.7, "autumn fungi fruiting window");

  const w = windVectorFrom(90, 5);
  assert.ok(Math.abs(w[0] - 1) < 1e-6 && Math.abs(w[1]) < 1e-6 && w[2] === 5);
});

test("solveBiomeStrata is deterministic and enforces rock slope & closed-canopy bare ground", () => {
  // North half (z < -10): elevated moist wood plateau (8 m); south-east corner (x > 20, z > 15): steep cliff (> 35 deg).
  const substrate = bakeSubstrateGrid({
    x0: -60,
    z0: -60,
    nx: 61,
    nz: 61,
    cell: 2,
    heightAt(x, z) {
      if (x > 20 && z > 15) return (x - 20) * 1.1;
      return z < -10 ? 8 : 0;
    },
  });

  const rules: EcotoneRules = {
    treeSpacing: 6,
    maxTrees: 120,
    rockSlopeDeg: 28,
    maxCanopyShelterForGrass: 0.65,
    maxLitterForGrass: 0.72,
    overstory: [
      { speciesName: "Oak", weight: 2.5, role: "canopy", niche: { elevation: [5.5, 10], maxSlopeDeg: 25 } },
    ],
    turf: [
      { row: 0, weight: 1.5, niche: { light: [0.35, 1.0], maxSlopeDeg: 28 } },
    ],
  };

  const a = solveBiomeStrata({ substrate, rules, treeSpecies: ALL_SPECIES, mapCell: 2, canopyCell: 2, seed: 99 });
  const b = solveBiomeStrata({ substrate, rules, treeSpecies: ALL_SPECIES, mapCell: 2, canopyCell: 2, seed: 99 });

  assert.ok(a.treeCount > 5, `expected trees in woodland band, got ${a.treeCount}`);
  assert.equal(a.trees.length, a.treeCount * TREE_STRIDE);
  assert.deepEqual(a.trees, b.trees);
  assert.deepEqual(a.grassMap.ids, b.grassMap.ids);

  // Verify steep cliff cells are BARE_GROUND (255) and open flat cells have turf row 0.
  const idxAt = (x: number, z: number) => {
    const i = Math.floor((x - a.grassMap.x0) / a.grassMap.cell);
    const j = Math.floor((z - a.grassMap.z0) / a.grassMap.cell);
    return a.grassMap.ids[j * a.grassMap.nx + i];
  };
  assert.equal(idxAt(40, 36), BARE_GROUND, "steep cliff must suppress turf");
  assert.equal(idxAt(-30, 36), 0, "open flat meadow must carry turf row 0");

  // Every placed tree must sit in the z < -10 elevated zone.
  for (let t = 0; t < a.treeCount; t++) {
    const tz = a.trees[t * TREE_STRIDE + 2];
    assert.ok(tz < -4, `tree placed outside elevation niche at z=${tz}`);
  }

  assert.equal(nicheScore({ moisture: [0.3, 0.7], maxSlopeDeg: 30 }, { light: 1, moisture: 0.5, soilPh: 0.5, fertility: 0.5, elevation: 0, slopeDeg: 35, exposure: 0.2 }), 0);

  // Water level excludes submerged trees and stamps submerged turf cells BARE_GROUND.
  const lakeGrid = bakeSubstrateGrid({
    x0: -40,
    z0: -40,
    nx: 41,
    nz: 41,
    cell: 2,
    heightAt: (x, z) => (Math.hypot(x, z) < 16 ? -2.0 : 1.5),
  });
  const lakeSolved = solveBiomeStrata({
    substrate: lakeGrid,
    treeSpecies: ALL_SPECIES,
    mapCell: 2,
    canopyCell: 2,
    rules: {
      treeSpacing: 5,
      maxTrees: 80,
      rockSlopeDeg: 35,
      maxCanopyShelterForGrass: 0.8,
      maxLitterForGrass: 0.8,
      waterLevel: -0.5,
      overstory: [{ speciesName: "Oak", weight: 2.0, role: "canopy", niche: {} }],
      turf: [{ row: 0, weight: 1.5, niche: {} }],
    },
  });
  for (let t = 0; t < lakeSolved.treeCount; t++) {
    assert.ok(lakeSolved.trees[t * TREE_STRIDE + 1] >= -0.45, "no trees underwater");
  }
  const centerIdx = 20 * lakeSolved.grassMap.nx + 20;
  assert.equal(lakeSolved.grassMap.ids[centerIdx], BARE_GROUND, "submerged lake bed has BARE_GROUND");
});
