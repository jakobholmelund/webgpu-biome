import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { ALL_SPECIES } from "webgpu-trees";
import { BARE_GROUND, type EcotoneRules, solveBiomeStrata } from "../src/ecotone.ts";
import { ALL_FLORA_SPECIES, FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import { makePresetTerrain } from "../src/substrate.ts";

test("solveBiomeStrata scatters undergrowth deterministically and suppresses turf under heather cushions", () => {
  const substrate = makePresetTerrain("coastal-dunes", 120, 2);
  const rules: EcotoneRules = {
    treeSpacing: 9,
    maxTrees: 80,
    rockSlopeDeg: 30,
    maxCanopyShelterForGrass: 0.7,
    maxLitterForGrass: 0.75,
    overstory: [
      { speciesName: "Scots pine", weight: 1.5, role: "canopy", niche: { elevation: [2, 16], maxSlopeDeg: 28 } },
    ],
    flora: [
      { speciesId: FLORA_SPECIES.heather.id, spacing: 1.2, colonyRadius: 6, weight: 1.4, suppressesTurf: true, niche: { maxSlopeDeg: 28 } },
      { speciesId: FLORA_SPECIES.bracken.id, spacing: 2.0, colonyRadius: 4, weight: 1.1, niche: { maxSlopeDeg: 28 } },
      { speciesId: FLORA_SPECIES.flyAgaric.id, spacing: 3.0, colonyRadius: 3, weight: 1.0, minMycorrhiza: 0.25, niche: { maxSlopeDeg: 24 } },
    ],
    epiphytes: [
      { speciesId: FLORA_SPECIES.climbingIvy.id, hostSpecies: ["Scots pine"], attachment: "trunk-vine", chance: 1.0 },
      { speciesId: FLORA_SPECIES.tinderConk.id, hostSpecies: ["Scots pine"], attachment: "trunk-shelf", chance: 1.0 },
      { speciesId: FLORA_SPECIES.beardLichen.id, hostSpecies: ["Scots pine"], attachment: "bough-curtain", chance: 1.0 },
    ],
    turf: [
      { row: 0, weight: 1.2, niche: { maxSlopeDeg: 30 } },
    ],
  };

  const a = solveBiomeStrata({ substrate, rules, treeSpecies: ALL_SPECIES, mapCell: 1, canopyCell: 2, seed: 77 });
  const b = solveBiomeStrata({ substrate, rules, treeSpecies: ALL_SPECIES, mapCell: 1, canopyCell: 2, seed: 77 });

  assert.ok(a.floraCount > 50, `expected > 50 flora instances, got ${a.floraCount}`);
  assert.equal(a.flora.length, a.floraCount * FLORA_STRIDE);
  assert.deepEqual(a.flora, b.flora);

  // Confirm Stage 2.6 host-tree epiphytes (climbingIvy, tinderConk, beardLichen) attached cleanly.
  const epiphyteIndices = new Set([
    ALL_FLORA_SPECIES.findIndex((s) => s.id === "climbingIvy"),
    ALL_FLORA_SPECIES.findIndex((s) => s.id === "tinderConk"),
    ALL_FLORA_SPECIES.findIndex((s) => s.id === "beardLichen"),
  ]);
  let epiphyteCount = 0;
  for (let i = 0; i < a.floraCount; i++) {
    if (epiphyteIndices.has(Math.round(a.flora[i * FLORA_STRIDE + 3]))) epiphyteCount++;
  }
  assert.ok(epiphyteCount > 0, `expected attached epiphytes on Scots pine hosts, got ${epiphyteCount}`);

  // Confirm turf suppression stamped BARE_GROUND under dense heather cushions.
  let bareCount = 0;
  for (let k = 0; k < a.grassMap.ids.length; k++) {
    if (a.grassMap.ids[k] === BARE_GROUND) bareCount++;
  }
  assert.ok(bareCount > 0, "heather suppressesTurf should stamp BARE_GROUND cells");
});

test("all 28 flora species have valid reference plates in lab/references/flora/", () => {
  const refsDir = resolve(import.meta.dirname, "../lab/references/flora");
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  for (const sp of ALL_FLORA_SPECIES) {
    const p = resolve(refsDir, `${kebab(sp.id)}.jpg`);
    const st = statSync(p);
    assert.ok(st.size > 15_000, `${p} should exceed 15 KB, got ${st.size}`);
  }
});
