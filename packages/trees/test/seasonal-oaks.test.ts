import assert from "node:assert/strict";
import { test } from "node:test";
import { lifeStageSizes } from "../src/age.ts";
import { growSeasonalSkeleton, growSeasonalTree } from "../src/seasonal.ts";
import { ALL_SPECIES } from "../src/species.ts";

const oaks = ALL_SPECIES.filter(s => s.latin?.startsWith("Quercus "));
const seeds = [7, 19, 43];

test("oak saplings retain a dominant main shoot before their mature crown develops", () => {
  for (const sp of oaks) {
    const sapling = lifeStageSizes(sp)[0].size;
    for (const seed of seeds) {
      const young = growSeasonalSkeleton(sp, sapling, seed, undefined, { footStems: 1 });
      const grown = growSeasonalSkeleton(sp, sp, seed, undefined, { footStems: 1 });
      const leaderHeight = Math.max(...young.nodes.filter(n => n.order === 0).map(n => n.y));
      const height = Math.max(...young.nodes.map(n => n.y));
      assert.ok(leaderHeight > 0.85 * height, sp.name);
      assert.ok(young.flushes < grown.flushes && young.nodes.length < grown.nodes.length * 0.60, sp.name);
    }
  }
});

test("mature oaks retain short leafy shoots on established boughs and attach render foliage to twig ends", () => {
  for (const sp of oaks) {
    for (const seed of seeds) {
      const { nodes, flushes } = growSeasonalSkeleton(sp, sp, seed);
      const units = new Map<number, number>();
      for (const n of nodes) units.set(n.axis, (units.get(n.axis) ?? 0) + 1);
      const spurs = nodes.filter(n => {
        const p = nodes[n.parent];
        return p && p.order > 0 && n.alive && n.foliage > 0.1 && units.get(n.axis) === 1 &&
          n.born - p.born >= 2 && flushes - n.born >= 4;
      });
      assert.ok(spurs.length >= 10, sp.name);

      const { clumps, skeleton } = growSeasonalTree(sp, sp, seed);
      const tip = new Uint8Array(skeleton.count).fill(1);
      for (const p of skeleton.parent) if (p >= 0) tip[p] = 0;
      let leafyTips = 0;
      for (const node of clumps.node) leafyTips += tip[node];
      assert.ok(leafyTips > 0.30 * clumps.count, sp.name);
      assert.ok(clumps.count <= Math.round(180 + 60 * (1 - sp.openness)), sp.name);
    }
  }
});
