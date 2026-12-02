import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, OPEN_STAND, buildTreeBoneRig, createTrees, growSeasonalSkeleton, growSeasonalTree, growTree } from "../src/index.ts";
import { type SeasonalNode } from "../src/seasonal/types.ts";
import { type Stand } from "../src/stand.ts";

const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
const closed: Stand = { enclosure: 0.94, lopsided: 0, openX: 1, openZ: 0, canopy: 1.15, gap: 0.2 };
const edge: Stand = { ...closed, enclosure: 0.53, lopsided: 0.53 };
const identity = (n: SeasonalNode) => [n.parent, n.axis, n.order, n.born];

test("a site change affects only subsequent flushes and a replay keeps earlier shoot identities", () => {
  const options = { siteHistory: [{ fromFlush: 9, stand: OPEN_STAND }] };
  const before = growSeasonalSkeleton(oak, oak, 14, closed, { flushes: 8, ...options });
  assert.deepEqual(before, growSeasonalSkeleton(oak, oak, 14, closed, { flushes: 8 }));
  const mature = growSeasonalSkeleton(oak, oak, 14, closed, { flushes: 20, ...options });
  assert.deepEqual(mature.nodes.slice(0, before.nodes.length).map(identity), before.nodes.map(identity));
  assert.ok(mature.nodes.length > before.nodes.length);
  assert.deepEqual(mature, growSeasonalSkeleton(oak, oak, 14, closed, { flushes: 20, ...options }));
  assert.notDeepEqual(mature.nodes, growSeasonalSkeleton(oak, oak, 14, closed, { flushes: 20 }).nodes);
  assert.notDeepEqual(mature.nodes, growSeasonalSkeleton(oak, oak, 14, OPEN_STAND, { flushes: 20 }).nodes);
});

test("reversing a woodland edge moves the crown toward the new opening", () => {
  const centre = (seed: number, sign: number) => {
    const { clumps } = growSeasonalTree(oak, oak, seed, { ...edge, openX: sign });
    let sum = 0, weight = 0;
    for (let i = 0; i < clumps.count; i++) {
      const area = clumps.radius[i] ** 2;
      sum += clumps.x[i] * area;
      weight += area;
    }
    return sum / weight;
  };
  const seeds = [2, 7, 19, 32];
  const shift = seeds.reduce((total, seed) => total + centre(seed, 1) - centre(seed, -1), 0) / seeds.length;
  assert.ok(shift > 0.12 * oak.crownRadius, `mean crown displacement ${shift} m`);
});

test("an open-grown oak scaffold continues through its crown without doubling back into a gap", () => {
  // These are the variant seeds of the single-stem gallery oaks 7, 19 and 43.
  for (const seed of [82423816, 3291555540, 1119884396]) {
    const { nodes } = growSeasonalSkeleton(oak, oak, seed, undefined, { footStems: 1 });
    let measured = 0;
    for (const tip of nodes) {
      if (!tip.alive || tip.order > 2) continue;
      const p = nodes[tip.parent];
      const q = p && nodes[p.parent];
      const r = q && nodes[q.parent];
      const start = r && nodes[r.parent];
      if (!start || start.axis !== tip.axis) continue;
      // Compare the tip direction with three extensions earlier on the same piece of wood.
      const dx = tip.x - p.x, dy = tip.y - p.y, dz = tip.z - p.z;
      const ex = r.x - start.x, ey = r.y - start.y, ez = r.z - start.z;
      const dot = dx * ex + dy * ey + dz * ez;
      assert.ok(dot >= -0.15 * Math.hypot(dx, dy, dz) * Math.hypot(ex, ey, ez), `seed ${seed}, scaffold ${tip.axis}`);
      measured++;
    }
    assert.ok(measured > 20, `seed ${seed} should retain several extended scaffolds`);
  }
});

test("several established oak limbs can carry later flushes of upright wood", () => {
  const { nodes } = growSeasonalSkeleton(oak, oak, 82423816, undefined, { footStems: 1 });
  const supports = new Set<number>();
  for (const n of nodes) {
    const parent = nodes[n.parent];
    if (!parent || !n.alive || parent.order === 0 || parent.axis === n.axis) continue;
    if (n.born - parent.born >= 4 && n.y > parent.y) supports.add(parent.axis);
  }
  assert.ok(supports.size >= 3, `found later upright shoots on ${supports.size} established limbs`);
});

test("crowded mature conifers keep live tips and archive shed wood without orphaning live branches", () => {
  for (const name of ["Eastern white pine", "Spruce", "Subalpine fir"]) {
    const sp = ALL_SPECIES.find(s => s.name === name)!;
    for (const seed of [11, 31]) {
      const { nodes } = growSeasonalSkeleton(sp, sp, seed, undefined, { flushes: 40 });
      assert.ok(nodes.some(n => n.alive && n.foliage > 0.1), name);
      for (const n of nodes) {
        if (n.shed) assert.ok(!n.alive && n.foliage === 0, name);
        if (!n.shed && n.parent >= 0) assert.ok(!nodes[n.parent].shed, name);
      }
    }
  }
});

test("fitting a mature stone pine leaves its first fork below its live crown", () => {
  const pine = ALL_SPECIES.find(s => s.name === "Stone pine")!;
  const { skeleton: s, clumps } = growSeasonalTree(pine, pine, 7);
  let fork = Infinity;
  for (let i = 0; i < s.count; i++) {
    const parent = s.parent[i];
    if (parent >= 0 && s.order[i] === 1 && s.order[parent] === 0) fork = Math.min(fork, s.y[parent]);
  }
  const lowestLeaf = Math.min(...clumps.y.map((y, i) => y - clumps.radius[i]));
  assert.ok(fork > 0 && fork < lowestLeaf - 0.5, `fork at ${fork}, live crown at ${lowestLeaf}`);
});

test("species produce finite renderer geometry, foliage attachments, wind bones and bounded survey dimensions", () => {
  for (const sp of ALL_SPECIES) {
    const result = growSeasonalTree(sp, sp, 11);
    const { skeleton: s, clumps: c } = result;
    assert.ok(s.count >= 2 && c.count > 0, sp.name);
    for (let i = 0; i < s.count; i++) {
      assert.ok(s.parent[i] >= -1 && s.parent[i] < i, sp.name);
      assert.ok(Number.isFinite(s.x[i] + s.y[i] + s.z[i] + s.radius[i] + s.along[i]) && s.radius[i] > 0, sp.name);
    }
    let reach = 0, top = Math.max(...s.y);
    for (let i = 0; i < c.count; i++) {
      assert.ok(c.node[i] >= 0 && c.node[i] < s.count && c.radius[i] > 0, sp.name);
      assert.ok(Number.isFinite(c.x[i] + c.y[i] + c.z[i] + c.radius[i] + c.depth[i]), sp.name);
      assert.ok(Math.abs(Math.hypot(c.tx[i], c.ty[i], c.tz[i]) - 1) < 0.001, sp.name);
      reach = Math.max(reach, Math.hypot(c.x[i], c.z[i]) + c.radius[i]);
      top = Math.max(top, c.y[i] + c.radius[i]);
    }
    if (!result.palm) {
      assert.ok(Math.abs(top / sp.height - 1) < 0.08, `${sp.name} height ${top}`);
      assert.ok(Math.abs(reach / sp.crownRadius - 1) < 0.12, `${sp.name} radius ${reach}`);
    }
    const rig = buildTreeBoneRig(result);
    assert.ok(rig.count > 0 && rig.clumpBone.every((bone) => bone >= 0 && bone < rig.count), sp.name);
  }
});

test("the normal renderer preserves classic by default, dispatches seasonal on request and respects custom callbacks", () => {
  const props = { trees: [{ species: 0, x: 0, y: 0, z: 0, seed: 10 }], species: [oak], scans: false as const };
  const implicit = createTrees(props);
  const classic = createTrees({ ...props, growthModel: "classic" });
  const seasonal = createTrees({ ...props, growthModel: "seasonal" });
  let calls = 0;
  const custom = createTrees({ ...props, growthModel: "seasonal", grow: (...args) => {
    calls++;
    return growTree(...args);
  } });
  try {
    assert.deepEqual(classic.grown, implicit.grown);
    assert.notDeepEqual(seasonal.grown[0].skeleton.parent, classic.grown[0].skeleton.parent);
    assert.equal(calls, custom.plan.variants.length);
    const v = seasonal.plan.variants[0];
    assert.deepEqual(seasonal.grown[0], growSeasonalTree(oak, v.size, v.seed, undefined, { footStems: v.stemCount }));
  } finally {
    for (const trees of [implicit, classic, seasonal, custom]) trees.dispose();
  }
});

test("palms preserve the existing frond and pruning model", () => {
  for (const species of ALL_SPECIES.filter((s) => s.architecture === "palm")) {
    assert.deepEqual(growSeasonalTree(species, species, 2), growTree(species, species, 2));
  }
});
