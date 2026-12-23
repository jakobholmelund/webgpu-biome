import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { carriedLength } from "../src/cambium/support.ts";

const species = (name: string) => ALL_SPECIES.find(s => s.name === name)!;

test("a planned side branch, its end fan included, stays clear of the length at which its wood buckles", () => {
  // Green wood buckles at about twice the carried length. Measured along the wood, from the collar to the farthest tip.
  let branches = 0;
  for (const name of ["Beech", "Red oak", "Small-leaved lime", "Ash"]) for (const seed of [2, 6, 10, 13]) {
    const nodes = planScaffold(speciesToCambiumDna(species(name)), seed, 0, 0, 0);
    const collar = new Int32Array(nodes.length).fill(-1), run = new Float64Array(nodes.length);
    const reach = new Map<number, number>();
    nodes.forEach((n, i) => {
      if (!n.sideShoot) return;
      const from = nodes[n.parent];
      collar[i] = from.sideShoot ? collar[n.parent] : i;
      run[i] = (from.sideShoot ? run[n.parent] : 0) + Math.hypot(...n.point.map((v, k) => v - from.point[k]));
      reach.set(collar[i], Math.max(reach.get(collar[i]) ?? 0, run[i]));
    });
    const over = [...reach].map(([i, length]) => length / carriedLength(nodes[i].radius)).sort((a, b) => a - b);
    branches += over.length;
    assert.ok(over[Math.floor(0.95 * over.length)] < 1.7, `${name} ${seed}: one in twenty reaches ${over[Math.floor(0.95 * over.length)].toFixed(2)} times`);
    assert.ok(over[over.length - 1] < 2, `${name} ${seed}: the longest reaches ${over[over.length - 1].toFixed(2)} times`);
  }
  assert.ok(branches > 2000);
});

test("no side shoot hangs to the foot of the trunk", () => {
  // Without the length rules these two red oaks have a thin branch down at the ground.
  const s = species("Red oak");
  const size = { height: s.height, crownRadius: 0.638 * s.height, crownBase: 0.1303 * s.height, trunkRadius: s.trunkRadius };
  for (const seed of [6, 14]) {
    const { skeleton: k } = growCambiumTree(s, size, seed);
    let lowest = Infinity, tip = Infinity;
    for (let i = 1; i < k.count; i++) {
      if (!k.order[i]) continue;
      tip = Math.min(tip, k.y[i]);
      if (k.order[k.parent[i]] === 0 && k.radius[i] > 0.002 * s.height) lowest = Math.min(lowest, k.y[k.parent[i]]);
    }
    assert.ok(tip > 0.5 * lowest, `${seed}: wood at ${tip.toFixed(1)} m under a lowest limb at ${lowest.toFixed(1)} m`);
  }
});
