import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES } from "../src/species.ts";
import { fitSeasonalSkeleton, growSeasonalSkeleton } from "../src/seasonal.ts";
import { OPEN_STAND } from "../src/stand.ts";

const stone = ALL_SPECIES.find(s => s.latin === "Pinus pinea")!;
const aleppo = ALL_SPECIES.find(s => s.latin === "Pinus halepensis")!;
const oak = ALL_SPECIES.find(s => s.latin === "Quercus robur")!;
const treatment = { pineBuds: "competing" as const, flushes: 14 };

function secondFlushes(tree: ReturnType<typeof growSeasonalSkeleton>) {
  return tree.nodes.filter(n => {
    const parent = tree.nodes[n.parent];
    return parent && parent.axis === n.axis && parent.born === n.born;
  }).length;
}

test("competing pine buds extend an existing Aleppo shoot twice in one year when the species permits it", () => {
  const tree = growSeasonalSkeleton(aleppo, aleppo, 17, OPEN_STAND, treatment);
  assert.ok(secondFlushes(tree) > 0);
  assert.ok(tree.nodes.every((n, i) => n.parent < i && Number.isFinite(n.x + n.y + n.z)));
  assert.deepEqual(tree, growSeasonalSkeleton(aleppo, aleppo, 17, OPEN_STAND, treatment));
  const single = { ...aleppo, shootFlushes: undefined };
  for (const sp of [stone, single]) {
    assert.equal(secondFlushes(growSeasonalSkeleton(sp, sp, 17, OPEN_STAND, treatment)), 0);
  }
  assert.equal(secondFlushes(growSeasonalSkeleton(aleppo, aleppo, 17, OPEN_STAND, { flushes: 14 })), 0);
});

test("the opt-in leaves hardwood growth alone and frees stone pine from its prescribed fork count", () => {
  assert.deepEqual(growSeasonalSkeleton(oak, oak, 17, OPEN_STAND, treatment),
    growSeasonalSkeleton(oak, oak, 17, OPEN_STAND, { flushes: 14 }));
  const reference = growSeasonalSkeleton(stone, stone, 17, OPEN_STAND, treatment);
  const changed = { ...stone, forkStems: 4, forkStemsMost: 4 };
  assert.deepEqual(reference, growSeasonalSkeleton(changed, stone, 17, OPEN_STAND, treatment));
  assert.ok(reference.nodes.some(n => n.order > 1));
});

test("stone pine branchlets stay attached to the surveyed skeleton and carry bounded foliage", () => {
  const graph = growSeasonalSkeleton(stone, stone, 17, OPEN_STAND, { pineBuds: "competing" });
  const original = fitSeasonalSkeleton(stone, stone, 17, graph, OPEN_STAND);
  const revised = fitSeasonalSkeleton(stone, stone, 17, graph, OPEN_STAND, { pineFoliage: "boughs" });
  const sk = revised.skeleton, count = original.skeleton.count;
  for (const key of ["x", "y", "z", "parent", "limb"] as const) {
    assert.deepEqual(sk[key].subarray(0, count), original.skeleton[key]);
  }
  for (let i = 0; i < count; i++) {
    if (original.skeleton.radius[i] > 0.045) assert.equal(sk.radius[i], original.skeleton.radius[i]);
  }
  assert.ok(sk.count > count && revised.clumps.count > original.clumps.count && revised.clumps.count <= 330);
  for (let i = count; i < sk.count; i++) {
    assert.ok(sk.parent[i] >= 0 && sk.parent[i] < i);
    assert.ok(sk.radius[i] > 0 && sk.radius[i] <= sk.radius[sk.parent[i]]);
  }
  assert.ok(revised.clumps.node.some(i => i >= count));
  for (const [i, node] of revised.clumps.node.entries()) {
    assert.equal(revised.clumps.x[i], sk.x[node]);
    assert.equal(revised.clumps.y[i], sk.y[node]);
    assert.equal(revised.clumps.z[i], sk.z[node]);
  }
});

test("repeated Aleppo flushes add needle-bearing forks in the upper crown", () => {
  for (const seed of [9, 17, 31]) {
    const graph = growSeasonalSkeleton(aleppo, aleppo, seed, OPEN_STAND, { pineBuds: "competing", flushes: 24 });
    const before = fitSeasonalSkeleton(aleppo, aleppo, seed, graph, OPEN_STAND);
    const after = fitSeasonalSkeleton(aleppo, aleppo, seed, graph, OPEN_STAND, { pineFoliage: "boughs" });
    const crownMid = (aleppo.height + aleppo.crownBase) / 2;
    const counts = (tree: typeof after) => {
      const s = tree.skeleton, children = new Uint16Array(s.count);
      for (const parent of s.parent) if (parent >= 0) children[parent]++;
      return {
        forks: children.filter((n, i) => n >= 2 && s.order[i] >= 2 && s.y[i] >= crownMid).length,
        green: tree.clumps.y.filter(y => y >= crownMid).length,
      };
    };
    const a = counts(before), b = counts(after);
    assert.ok(b.forks > 2 * a.forks && b.green > 2 * a.green);
    assert.ok(after.clumps.count <= 560);
    assert.deepEqual(after.skeleton.parent.subarray(0, before.skeleton.count), before.skeleton.parent);
    assert.ok(after.clumps.node.some(i => i >= before.skeleton.count && after.skeleton.y[i] >= crownMid));
  }
});

test("the lower edge of the seed 17 stone crown retains living foliage on the two long limbs", () => {
  const graph = growSeasonalSkeleton(stone, stone, 17, OPEN_STAND, { pineBuds: "competing", flushes: 24 });
  const tree = fitSeasonalSkeleton(stone, stone, 17, graph, OPEN_STAND, { pineFoliage: "boughs" });
  const sk = tree.skeleton, supported = new Uint8Array(sk.count);
  for (const site of tree.clumps.node) {
    for (let i = site; i >= 0 && !supported[i]; i = sk.parent[i]) supported[i] = 1;
  }
  const bareRun = new Float32Array(sk.count);
  for (let i = 1; i < sk.count; i++) {
    const parent = sk.parent[i];
    if (!supported[i]) bareRun[i] = bareRun[parent] + sk.along[i] - sk.along[parent];
  }
  assert.ok(Math.max(...bareRun) < 2.5, "this specimen previously had a 12 m run with no distal foliage");
  assert.ok(tree.clumps.count <= 330);
  const unavailable = fitSeasonalSkeleton(stone, stone, 17, graph, OPEN_STAND, { pineFoliage: "nested" });
  assert.deepEqual(unavailable, fitSeasonalSkeleton(stone, stone, 17, graph, OPEN_STAND));
});

test("nested Aleppo boughs carry successive live forks on connected, tapering wood", () => {
  for (const seed of [9, 17, 31]) {
    const graph = growSeasonalSkeleton(aleppo, aleppo, seed, OPEN_STAND, { pineBuds: "competing", flushes: 24 });
    const tree = fitSeasonalSkeleton(aleppo, aleppo, seed, graph, OPEN_STAND, { pineFoliage: "nested" });
    const sk = tree.skeleton, supported = new Uint8Array(sk.count), liveChildren = new Uint16Array(sk.count);
    for (const site of tree.clumps.node) supported[site] = 1;
    for (let i = sk.count - 1; i > 0; i--) {
      const p = sk.parent[i];
      assert.ok(p >= 0 && p < i && sk.along[i] > sk.along[p]);
      assert.ok(sk.radius[i] > 0 && sk.radius[i] <= sk.radius[p] + 1e-6);
      if (supported[i]) {
        liveChildren[p]++;
        supported[p] = 1;
      }
    }
    const forks = new Uint16Array(sk.count);
    for (let i = 1; i < sk.count; i++) {
      const p = sk.parent[i];
      forks[i] = forks[p] + Number(liveChildren[p] >= 2);
    }
    assert.ok(tree.clumps.count > 0 && tree.clumps.count <= 560);
    for (const [j, node] of tree.clumps.node.entries()) {
      const radius = tree.clumps.radius[j];
      assert.ok(radius > 0 && sk.y[node] + radius <= tree.size.height + 1e-5);
      assert.ok(Math.hypot(sk.x[node], sk.z[node]) + radius <= tree.size.crownRadius + 1e-5);
      assert.ok(sk.y[node] - 0.5 * radius >= tree.size.crownBase - 1e-5);
    }
    const depths = Array.from(tree.clumps.node, node => forks[node]).sort((a, b) => a - b);
    assert.ok(depths[Math.floor(depths.length / 2)] >= 8);
  }
});
