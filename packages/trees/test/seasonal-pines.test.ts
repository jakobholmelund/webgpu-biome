import assert from "node:assert/strict";
import { test } from "node:test";
import { lifeStageSizes } from "../src/age.ts";
import { growSeasonalSkeleton, growSeasonalTree } from "../src/seasonal.ts";
import { ALL_SPECIES, checkSpecies } from "../src/species.ts";

const seeds = [2, 7, 19, 53];
const stone = ALL_SPECIES.find(sp => sp.name === "Stone pine")!;
const pines = ALL_SPECIES.filter(sp => sp.architecture === "broadleaf" && sp.leafKind === "pine");

test("a young stone pine keeps the stem that divides into scaffold arms in a mature tree", () => {
  const young = lifeStageSizes(stone)[0].size;
  for (const seed of seeds) {
    for (const [size, juvenile] of [[young, true], [stone, false]] as const) {
      const { nodes } = growSeasonalSkeleton(stone, size, seed);
      const height = Math.max(...nodes.map(n => n.y));
      const stem = Math.max(...nodes.filter(n => n.order === 0).map(n => n.y));
      assert.ok(juvenile ? stem > 0.85 * height : stem < 0.65 * height, `seed ${seed}, stem ends at ${stem / height}`);
    }
  }
});

test("open-grown spreading pines carry living outer sprays around the crown", () => {
  for (const sp of pines) {
    let occupied = 0;
    for (const seed of seeds) {
      const { clumps } = growSeasonalTree(sp, sp, seed);
      const sides = new Set<number>();
      for (let i = 0; i < clumps.count; i++) {
        if (clumps.y[i] < sp.crownBase + 0.25 * (sp.height - sp.crownBase)) continue;
        if (Math.hypot(clumps.x[i], clumps.z[i]) < 0.35 * sp.crownRadius) continue;
        const azimuth = Math.atan2(clumps.z[i], clumps.x[i]);
        sides.add(Math.floor((Math.PI + azimuth) * 4 / Math.PI) % 8);
      }
      occupied += sides.size;
    }
    assert.ok(occupied / seeds.length >= 7, `${sp.name} occupies ${occupied / seeds.length} outer sectors`);
  }
});


test("repeated Aleppo flushes fill the lower outer boughs and leave the inner fork exposed", () => {
  const aleppo = ALL_SPECIES.find(sp => sp.name === "Aleppo pine")!;
  const single = { ...aleppo, shootFlushes: "single" as const };
  assert.equal(aleppo.shootFlushes, "multiple");
  assert.deepEqual(checkSpecies(single), []);
  for (const seed of seeds) {
    const areas = [single, aleppo].map(sp => {
      const { clumps: cl } = growSeasonalTree(sp, sp, seed);
      let outer = 0, inner = 0;
      for (let i = 0; i < cl.count; i++) {
        if (cl.y[i] > sp.crownBase + 0.60 * (sp.height - sp.crownBase)) continue;
        const radius = Math.hypot(cl.x[i], cl.z[i]) / sp.crownRadius;
        if (radius > 0.40) outer += cl.radius[i] ** 2;
        if (radius < 0.28) inner += cl.radius[i] ** 2;
      }
      return { outer, inner };
    });
    assert.ok(areas[1].outer > 1.35 * areas[0].outer, `seed ${seed} lower bough area`);
    assert.ok(areas[1].inner < 0.10 * areas[1].outer, `seed ${seed} inner fork coverage`);
  }
});
