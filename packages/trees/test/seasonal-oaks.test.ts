import assert from "node:assert/strict";
import { test } from "node:test";
import { lifeStageSizes } from "../src/age.ts";
import { fitSeasonalSkeleton, growSeasonalSkeleton, growSeasonalTree } from "../src/seasonal.ts";
import type { SeasonalSkeleton } from "../src/seasonal/types.ts";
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

      // Follow the wood back from real render sites. A large spray needs both a
      // supporting twig and a fork in the small wood before reaching the scaffold.
      const children = new Uint16Array(skeleton.count);
      for (const parent of skeleton.parent) if (parent >= 0) children[parent]++;
      let large = 0, supported = 0;
      for (let j = 0; j < clumps.count; j++) {
        if (clumps.radius[j] < 0.7) continue;
        large++;
        const node = clumps.node[j];
        if (skeleton.radius[node] < 0.004) continue;
        for (let i = node; i >= 0 && skeleton.radius[i] < 0.05; i = skeleton.parent[i]) {
          if (children[i] < 2 || skeleton.radius[i] < 0.01) continue;
          supported++;
          break;
        }
      }
      assert.ok(large > 0 && supported > 0.50 * large, sp.name);
    }
  }
});

test("fitting the live crown preserves a low oak bough to its natural tip", () => {
  const sp = oaks.find(oak => oak.latin === "Quercus agrifolia")!;
  const positions = [
    // parent, order, x, height, radius, foliage
    [-1, 0, 0, 0, 0.6, 0], [0, 0, 0, 1, 0.5, 0], [1, 0, 0, 10, 0.1, 1],
    [1, 1, 1, 0.8, 0.16, 0], [3, 1, 2, 0.7, 0.08, 0], [4, 2, 3, 1, 0.02, 1],
  ];
  const growth: SeasonalSkeleton = { flushes: 1, nodes: positions.map(([parent, order, x, y, radius, foliage]) =>
    ({ parent, order, x, y, z: 0, radius, foliage, alive: true, axis: order, born: 1 })) };
  const { skeleton, clumps } = fitSeasonalSkeleton(sp, sp, 7, growth);
  const tip = skeleton.order.findIndex(order => order === 2);
  assert.ok(tip >= 0);
  assert.equal(skeleton.order[skeleton.parent[tip]], 1);
  assert.ok(skeleton.y[tip] < sp.crownBase);
  assert.ok(Array.from(clumps.y).every(y => y >= sp.crownBase));
});
