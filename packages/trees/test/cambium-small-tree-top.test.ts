import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { ALL_SPECIES } from "../src/species.ts";

const sized = (sp: (typeof ALL_SPECIES)[number], f: number) => ({ height: sp.height * f, crownRadius: sp.crownRadius * f, crownBase: sp.crownBase * f, trunkRadius: sp.trunkRadius * f });

test("a tree's plan is finished within the years it is grown for, however small it is asked for", () => {
  for (const sp of ALL_SPECIES) {
    if (sp.architecture === "palm") continue;
    for (const f of [0.3, 0.5, 0.8]) {
      const dna = speciesToCambiumDna(sp, sized(sp, f)), years = Math.round(5 + (dna.matureYears - 5) * f ** 0.72);
      const plan = planScaffold(dna, 7, sp.crownBase * f, 0, 0, 9600, sp.architecture === "shrub" ? 5 : 1, years, undefined, years);
      const latest = plan.reduce((y, n) => Math.max(y, n.year), 0);
      assert.ok(latest <= Math.max(8, years), `${sp.name} at ${f}: planned to year ${latest}, grown for ${years}`);
    }
  }
});

test("a half-grown tree's stem runs out to a shoot, not to a stump", () => {
  for (const name of ["Spruce", "European larch", "Subalpine fir", "Western red cedar", "White spruce", "Canary Island pine", "Aspen"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    for (const seed of [1, 12, 27]) for (const ideal of [0, 1]) {
      const { count, y, radius } = growCambiumTree(sp, sized(sp, 0.5), seed, undefined, { ideal }).skeleton;
      let top = 0;
      for (let i = 1; i < count; i++) if (y[i] > y[top]) top = i;
      assert.ok(radius[top] < 0.02, `${name} seed ${seed}${ideal ? " perfected" : ""}: ${(200 * radius[top]).toFixed(1)} cm thick at its top`);
    }
  }
});
