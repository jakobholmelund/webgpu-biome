// A limb that loses its leaders (the gene `leaderLoss`, used by Hawthorn, Holm oak and Coast live oak): it turns where one died and the turn is
// still there when the tree is finished, in the perfected mode too; no branch curls; and the leaves are as many as they were.
//
//   node --test test/cambium-leader-loss.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

const oak = ALL_SPECIES.find((s) => s.name === "Oak")!, size = { height: 17, crownRadius: 11, crownBase: 2.8, trunkRadius: 0.85 };
const grow = (ideal: number, leaderLoss: number, seed: number): GrownTree => growCambiumTree(oak, size, seed, undefined, { ideal, targetWoodNodes: 3000, dna: { leaderLoss } });

/** Every metre and a half of the branches: how thick, and how much longer than the straight way. */
function stretches(t: GrownTree): { thick: number; round: number }[] {
  const s = t.skeleton, main = new Int32Array(s.count).fill(-1), all: { thick: number; round: number }[] = [];
  for (let i = 0; i < s.count; i++) { const p = s.parent[i]; if (p >= 0 && (main[p] < 0 || s.radius[i] > s.radius[main[p]])) main[p] = i; }
  const gap = (a: number, b: number): number => Math.hypot(s.x[a] - s.x[b], s.y[a] - s.y[b], s.z[a] - s.z[b]);
  for (let i = 0; i < s.count; i++) {
    if (s.order[i] === 0) continue;
    let j = i, long = 0;
    while (main[j] >= 0 && long < 1.5) { long += gap(j, main[j]); j = main[j]; }
    if (long >= 1.5) all.push({ thick: 2 * s.radius[i], round: long / gap(i, j) });
  }
  return all;
}
const middle = (a: number[]): number => a.sort((x, y) => x - y)[a.length >> 1];

for (const ideal of [0, 1]) test(`an oak whose limbs lose their leaders is crooked when it is finished (${ideal ? "perfected" : "natural"})`, () => {
  for (const seed of [7, 11]) {
    const was = grow(ideal, 0, seed), now = grow(ideal, 1, seed), a = stretches(was), b = stretches(now);
    const limbs = (l: { thick: number; round: number }[]) => middle(l.filter((o) => o.thick > 0.05).map((o) => o.round - 1));
    assert.ok(limbs(b) > 2 * limbs(a), `seed ${seed}: its limbs go ${(100 * limbs(b)).toFixed(1)}% round, ${(100 * limbs(a)).toFixed(1)}% without`);
    const curls = b.filter((o) => o.round > 1.35).length / b.length;
    assert.ok(curls < 0.005, `seed ${seed}: ${(100 * curls).toFixed(2)}% of its stretches curl`);
    const leaves = now.cambium!.twigs.count / was.cambium!.twigs.count;
    assert.ok(leaves > 0.85 && leaves < 1.2, `seed ${seed}: ${leaves.toFixed(2)} times the twigs`);
    for (const v of [now.skeleton.x, now.skeleton.y, now.skeleton.z, now.skeleton.radius]) assert.ok(v.every(Number.isFinite));
  }
});
