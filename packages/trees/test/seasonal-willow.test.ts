import assert from "node:assert/strict";
import { test } from "node:test";
import { growSeasonalTree } from "../src/seasonal.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { OPEN_STAND } from "../src/stand.ts";
import type { Skeleton } from "../src/tree.ts";

const willow = ALL_SPECIES.find((s) => s.name === "Weeping willow")!;
const options = { pendulousShoots: true };

test("a willow's hanging shoots are continuous, leaf-bearing extensions of the seasonal scaffold", () => {
  for (const seed of [9, 17, 51]) {
    const tree = growSeasonalTree(willow, willow, seed, OPEN_STAND, options);
    const sk = tree.skeleton, c = tree.clumps;
    assert.ok(sk.count < 5000);
    for (let i = 1; i < sk.count; i++) {
      const p = sk.parent[i];
      assert.ok(p >= 0 && p < i && sk.along[i] > sk.along[p]);
      assert.ok(sk.radius[i] > 0 && Number.isFinite(sk.radius[i]));
    }
    let longRuns = 0, low = 0;
    for (const [j, n] of c.node.entries()) {
      assert.deepEqual([c.x[j], c.y[j], c.z[j]], [sk.x[n], sk.y[n], sk.z[n]]);
      assert.ok(c.radius[j] > 0 && c.y[j] + c.radius[j] <= willow.height + 1e-5);
      assert.ok(c.y[j] - 0.5 * c.radius[j] >= willow.crownBase - 1e-5);
      assert.ok(Math.hypot(c.x[j], c.z[j]) + c.radius[j] <= willow.crownRadius + 1e-5);
      let a = n;
      while (sk.parent[a] >= 0 && sk.y[sk.parent[a]] > sk.y[a]) a = sk.parent[a];
      if (sk.y[a] - sk.y[n] > 1.5) longRuns++;
      if (c.y[j] < 3.3) low++;
    }
    assert.ok(longRuns > 0.18 * c.count && low > 0.025 * c.count);
  }
});

test("the willow study is repeatable and the option leaves an upright species alone", () => {
  assert.deepEqual(
    growSeasonalTree(willow, willow, 17, OPEN_STAND, options),
    growSeasonalTree(willow, willow, 17, OPEN_STAND, options),
  );
  const row = ALL_SPECIES.find((s) => s.latin === "Quercus robur")!;
  assert.deepEqual(
    growSeasonalTree(row, row, 17, OPEN_STAND, options),
    growSeasonalTree(row, row, 17, OPEN_STAND),
  );
});

test("a shaded willow preserves each root collar requested by the host", () => {
  const sheltered = { ...OPEN_STAND, enclosure: 0.9, gap: 0.35 };
  const tree = growSeasonalTree(willow, willow, 51, sheltered, { ...options, footStems: 3 });
  assert.equal(tree.skeleton.parent.filter((p) => p < 0).length, 3);
});

// Follow wood backwards from an actual terminal bud. A long unbranched whip
// can contain many nodes, but contributes no forks to this measurement.
function closelyForkedTipShare(sk: Skeleton, distance: number) {
  const children = new Uint32Array(sk.count);
  for (const parent of sk.parent) if (parent >= 0) children[parent]++;
  let tips = 0, forked = 0;
  for (let i = 0; i < sk.count; i++) {
    if (children[i]) continue;
    tips++;
    let forks = 0;
    for (let p = sk.parent[i]; p >= 0 && sk.along[i] - sk.along[p] <= distance; p = sk.parent[p]) {
      if (children[p] > 1) forks++;
    }
    if (forks >= 2) forked++;
  }
  return forked / tips;
}

test("layered willow fans fork repeatedly within the outer shoots and keep foliage on living wood", () => {
  const size = { ...willow, crownBase: 0.35 };
  for (const seed of [9, 17, 51]) {
    const prev = growSeasonalTree(willow, size, seed, OPEN_STAND, options);
    const tree = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "layered" });
    const sk = tree.skeleton, c = tree.clumps;
    assert.ok(closelyForkedTipShare(sk, 2.5) > closelyForkedTipShare(prev.skeleton, 2.5) + 0.07);
    for (let i = 1; i < sk.count; i++) {
      assert.ok(sk.parent[i] >= 0 && sk.parent[i] < i && sk.along[i] > sk.along[sk.parent[i]]);
      assert.ok(sk.radius[i] > 0 && Number.isFinite(sk.radius[i]));
    }
    for (const [i, n] of c.node.entries()) {
      assert.deepEqual([c.x[i], c.y[i], c.z[i]], [sk.x[n], sk.y[n], sk.z[n]]);
      assert.ok(c.radius[i] > 0 && c.y[i] + c.radius[i] <= size.height + 1e-5);
      assert.ok(c.y[i] - 0.5 * c.radius[i] >= size.crownBase - 1e-5);
      assert.ok(Math.hypot(c.x[i], c.z[i]) + c.radius[i] <= size.crownRadius + 1e-5);
    }
  }
});

test("layered fans grow repeatably and preserve even shaded host root collars", () => {
  const stand = { ...OPEN_STAND, enclosure: 0.9, gap: 0.35 };
  const opts = { pendulousShoots: "layered", footStems: 3 } as const;
  const tree = growSeasonalTree(willow, willow, 51, stand, opts);
  assert.equal(tree.skeleton.parent.filter((p) => p < 0).length, 3);
  assert.deepEqual(tree, growSeasonalTree(willow, willow, 51, stand, opts));
});

// Weight a fork by the tips it serves. Subdividing a straight line cannot
// change the result. The shorter arm is measured along the wood to a tip.
function forksPerTip(sk: Skeleton) {
  const children: number[][] = Array.from({ length: sk.count }, () => []);
  for (let i = 0; i < sk.count; i++) if (sk.parent[i] >= 0) children[sk.parent[i]].push(i);
  const tips = new Uint32Array(sk.count), reach = new Float64Array(sk.count);
  let fine = 0, intermediate = 0, terminals = 0;
  for (let i = sk.count - 1; i >= 0; i--) {
    const arms = children[i];
    if (!arms.length) {
      tips[i] = 1;
      terminals++;
      continue;
    }
    const lengths = arms.map(j => sk.along[j] - sk.along[i] + reach[j]).sort((a, b) => b - a);
    const weights = arms.map(j => tips[j]).sort((a, b) => b - a);
    reach[i] = lengths[0];
    tips[i] = weights.reduce((sum, n) => sum + n, 0);
    if (arms.length < 2 || weights[1] < 0.25 * weights[0]) continue;
    if (lengths[1] >= 0.2 && lengths[1] < 1) fine += tips[i];
    if (lengths[1] >= 1 && lengths[1] < 3) intermediate += tips[i];
  }
  return { fine: fine / terminals, intermediate: intermediate / terminals };
}

test("reiterated willow crowns carry additional fork levels at both twig and bough scales", () => {
  const size = { ...willow, crownBase: 0.35 };
  for (const seed of [9, 17, 51]) {
    const previous = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "layered" });
    const current = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "reiterated" });
    const before = forksPerTip(previous.skeleton), after = forksPerTip(current.skeleton);
    assert.ok(after.fine > before.fine && after.intermediate > before.intermediate);
  }
});

test("fitting the completed willow boughs preserves host collars and connected, bounded sprays", () => {
  const stand = { ...OPEN_STAND, enclosure: 0.6, gap: 0.45 };
  for (const size of [willow, { height: 2, crownRadius: 0.6, crownBase: 0.4, trunkRadius: 0.10 }]) {
    const opts = { pendulousShoots: "reiterated", footStems: 3 } as const;
    const tree = growSeasonalTree(willow, size, 17, stand, opts);
    assert.deepEqual(tree, growSeasonalTree(willow, size, 17, stand, opts));
    const sk = tree.skeleton, c = tree.clumps;
    assert.equal(sk.parent.filter(p => p < 0).length, 3);
    for (let i = 0; i < sk.count; i++) {
      const parent = sk.parent[i];
      if (parent >= 0) assert.ok(parent < i && sk.along[i] > sk.along[parent]);
      assert.ok(Number.isFinite(sk.radius[i]) && sk.radius[i] > 0);
    }
    for (const [i, n] of c.node.entries()) {
      assert.deepEqual([c.x[i], c.y[i], c.z[i]], [sk.x[n], sk.y[n], sk.z[n]]);
      assert.ok(c.radius[i] > 0 && c.y[i] + c.radius[i] <= size.height + 1e-5);
      assert.ok(c.y[i] - c.radius[i] * 0.5 >= size.crownBase - 1e-5);
      assert.ok(Math.hypot(c.x[i], c.z[i]) + c.radius[i] <= size.crownRadius + 1e-5);
    }
  }
});

test("overlapping willow boughs move attached sprays into the crown while retaining an outer fringe", () => {
  const size = { ...willow, crownBase: 0.35 };
  for (const seed of [9, 17, 51]) {
    const previous = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "reiterated" });
    const tree = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "overlapping" });
    const innerShare = (c: typeof tree.clumps) => c.node.reduce((sum, _, i) =>
      sum + Number(Math.hypot(c.x[i], c.z[i]) < 0.5 * size.crownRadius), 0) / c.count;
    assert.ok(innerShare(tree.clumps) > innerShare(previous.clumps) + 0.15);
    let outer = 0;
    const c = tree.clumps, sk = tree.skeleton;
    for (const [i, n] of c.node.entries()) {
      const reach = Math.hypot(c.x[i], c.z[i]);
      if (reach > 0.75 * size.crownRadius) outer++;
      assert.deepEqual([c.x[i], c.y[i], c.z[i]], [sk.x[n], sk.y[n], sk.z[n]]);
      assert.ok(sk.parent[n] >= 0 && c.radius[i] > 0);
      assert.ok(reach + c.radius[i] <= size.crownRadius + 1e-5);
    }
    assert.ok(outer > 0.05 * c.count);
  }
});

test("sunlit willow shoulders take foliage from sheltered shoots at a fixed number of living sites", () => {
  const size = { ...willow, crownBase: 0.35 };
  for (const seed of [9, 17, 51]) {
    const grow = (mode: "overlapping" | "sunlit") =>
      growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: mode });
    const before = grow("overlapping"), after = grow("sunlit");
    assert.deepEqual(after.skeleton, before.skeleton);
    assert.equal(after.clumps.count, before.clumps.count);
    const outer = (tree: typeof after) => tree.clumps.node.reduce((n, _, i) =>
      n + Number(Math.hypot(tree.clumps.x[i], tree.clumps.z[i]) > 0.65 * size.crownRadius), 0);
    assert.ok(outer(after) > outer(before) + 0.04 * after.clumps.count);
    const c0 = before.clumps, c1 = after.clumps;
    const interior = Array.from(c0.node.keys())
      .filter(i => Math.hypot(c0.x[i], c0.z[i]) < 0.5 * size.crownRadius)
      .sort((a, b) => c0.y[a] - c0.y[b]);
    const quarter = Math.floor(interior.length / 4);
    const moved = (sites: number[]) => sites.filter(i => c0.node[i] !== c1.node[i]).length;
    assert.ok(moved(interior.slice(0, quarter)) > moved(interior.slice(-quarter)) + 0.2 * quarter);
    for (const [i, node] of after.clumps.node.entries()) {
      const c = after.clumps, sk = after.skeleton;
      assert.deepEqual([c.x[i], c.y[i], c.z[i]], [sk.x[node], sk.y[node], sk.z[node]]);
      const room = Math.min(size.height - c.y[i], 2 * (c.y[i] - size.crownBase),
        size.crownRadius - Math.hypot(c.x[i], c.z[i]));
      assert.ok(c.radius[i] > 0 && c.radius[i] <= room + 1e-5);
    }
  }
});

test("long curtains form toward the outside while inner boughs keep a leafy roof", () => {
  const size = { ...willow, crownBase: 0.35 };
  function outerHangingShare(sk: Skeleton) {
    let hanging = 0, outer = 0;
    for (let i = 0; i < sk.count; i++) {
      const p = sk.parent[i];
      if (p < 0 || sk.radius[i] > 0.018) continue;
      const drop = sk.y[p] - sk.y[i];
      const length = Math.hypot(drop, sk.x[i] - sk.x[p], sk.z[i] - sk.z[p]);
      if (drop < length * 0.6) continue;
      hanging += length;
      const reach = Math.hypot((sk.x[i] + sk.x[p]) / 2, (sk.z[i] + sk.z[p]) / 2);
      if (reach > size.crownRadius * 0.65) outer += length;
    }
    return outer / hanging;
  }
  for (const seed of [9, 17, 51]) {
    const old = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "sunlit" });
    const tree = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "outer-whips" });
    assert.ok(outerHangingShare(tree.skeleton) > outerHangingShare(old.skeleton) + 0.075);
    const c = tree.clumps;
    const center = c.node.filter((_, i) => Math.hypot(c.x[i], c.z[i]) < 0.5 * size.crownRadius);
    assert.ok(center.length > c.count * 0.10);
  }
});

test("the mature outer-whip willow bears its fine lateral families away from the heavy inner forks", () => {
  const size = { ...willow, crownBase: 0.35 };
  for (const seed of [9, 17, 51]) {
    const tree = growSeasonalTree(willow, size, seed, OPEN_STAND, { pendulousShoots: "outer-whips" });
    const sk = tree.skeleton;
    const leafy = new Uint8Array(sk.count);
    for (const n of tree.clumps.node) leafy[n] = 1;
    for (let i = sk.count - 1; i >= 0; i--) {
      const p = sk.parent[i];
      if (p < 0 || !leafy[i]) continue;
      leafy[p] = 1;
      if (Math.hypot(sk.x[p], sk.z[p]) > 0.4 * size.crownRadius || sk.radius[p] < 0.11) continue;
      assert.ok(sk.radius[i] > 0.062 || sk.radius[i] > 0.27 * sk.radius[p],
        `seed ${seed}: thin spray-bearing branch at heavy fork ${p}, height ${sk.y[p]}`);
    }
  }
});
