// Which shoots flower, the list the graphics card reads, and which trees have flowers at all.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FLOWER_FLOATS, FLOWER_FULL_M, FLOWER_LAYOUT, FLOWER_REDUCED_M, FLOWER_VERTEX_FLOATS, FLOWER_VERTICES, flowerMeshBank, packFlowers, shootEnd } from "../src/flowers/pack.ts";
import { crownSurface, farFlower, floweringShoots } from "../src/flowers/shoots.ts";
import { ALL_SPECIES, type Trees, type TreesOptions, cookTrees, createTrees, packCookedTrees, unpackCookedTrees } from "../src/index.ts";
import { SCAN_LOOKS, checkScanLook } from "../src/scans.ts";
import { twigSeed } from "../src/twigAssets.ts";

const species = [ALL_SPECIES.find((s) => s.name === "Southern magnolia")!];
const opts: TreesOptions = { species, trees: [{ x: 0, y: 0, z: 0, species: 0, seed: 3, height: 9 }], growthModel: "cambium", look: "real", scans: false };
const pack = cookTrees(opts, { includeGeometry: false });
const tree = pack.variants[0].grown;
const twigs = tree.cambium!.twigs;
const PER_M2 = 0.3;
const picked = floweringShoots(tree, twigs, 3, PER_M2);

const flowerMeshes = (t: Trees) => t.object.children.filter((c) => c.name.startsWith("trees-flowers-")).length;
const meshesOf = (o: TreesOptions) => {
  const t = createTrees(o);
  try {
    return flowerMeshes(t);
  } finally {
    t.dispose();
  }
};

test("the shoots that flower end their axis, stand apart and above the lowest tenth of the crown", () => {
  // (0.3 to a square metre, and shoots enough for all of them.)
  assert.equal(SCAN_LOOKS["Southern magnolia"].shootFlowers?.perM2, PER_M2);
  assert.equal(picked.length, Math.round(crownSurface(tree.size) * PER_M2));
  assert.equal(new Set(picked.map((p) => p.twig)).size, picked.length);
  const parents = new Set(tree.skeleton.parent);
  const lowest = tree.size.crownBase + 0.1 * (tree.size.height - tree.size.crownBase);
  picked.forEach(({ twig: i }, k) => {
    assert.ok(!parents.has(twigs.nodeIndex[i]), `twig ${i} goes on`);
    assert.ok(twigs.y[i] >= lowest && twigs.dy[i] >= -0.2);
    for (const { twig: j } of picked.slice(0, k)) assert.ok(Math.hypot(twigs.x[i] - twigs.x[j], twigs.y[i] - twigs.y[j], twigs.z[i] - twigs.z[j]) >= 0.35);
  });
});

test("the pick is its seed's; ranks rise evenly from 0 to 1; more to a square metre keeps those there were", () => {
  assert.deepEqual(floweringShoots(tree, twigs, 3, PER_M2), picked);
  assert.notDeepEqual(floweringShoots(tree, twigs, 4, PER_M2), picked);
  picked.forEach((p, k) => assert.ok(Math.abs(p.rank - (k + 0.5) / picked.length) < 1e-9));
  assert.deepEqual(floweringShoots(tree, twigs, 3, PER_M2 / 2).map((p) => p.twig), picked.slice(0, Math.round((crownSurface(tree.size) * PER_M2) / 2)).map((p) => p.twig));
  assert.deepEqual(floweringShoots(tree, twigs, 3, 0), []);
});

test("the list holds each flower at its shoot's end, the first to open first, and nothing for a tree without", () => {
  const flowers = { form: "southern-magnolia", perM2: PER_M2, petal: "#ffffff" } as const;
  const one = { tree, twigs, seed: 3, flowers, petal: [1, 0.5, 0.25] as const, tips: [[0, 0, 0.8]] as const, nodeBone: new Int32Array(tree.skeleton.count) };
  const p = packFlowers([null, one, one]);
  const n = picked.length;
  assert.equal(p.total, 2 * n);
  assert.equal(p.most, n);
  assert.deepEqual([...p.ranges], [0, 0, 0, 0, 0, n, 0, 0, n, n, 0, 0]);
  assert.ok(p.flowers.every(Number.isFinite));
  picked.forEach(({ twig: i, rank }, k) => {
    const f = p.flowers.subarray(k * FLOWER_FLOATS, (k + 1) * FLOWER_FLOATS);
    assert.ok(Math.abs(Math.hypot(f[4], f[5], f[6]) - 1) < 1e-5, "a direction");
    assert.ok(Math.abs(Math.hypot(f[8], f[9], f[10]) - 0.8 * twigs.scale[i]) < 1e-5, "as far out as the shoot is long");
    assert.ok((f[8] * twigs.dx[i] + f[9] * twigs.dy[i] + f[10] * twigs.dz[i]) > 0.79 * twigs.scale[i], "along the shoot");
    assert.ok(Math.abs(f[11] - rank) < 1e-6);
    assert.deepEqual([...f.subarray(16, 19)], [1, 0.5, 0.25]);
    const size = Math.floor(f[19]) / 1000;
    assert.ok(size >= 0.87 && size <= 1.17, `size ${size}`);
    assert.ok(Math.abs((f[19] % 1) / 0.99 - twigSeed(twigs, i, 1)) < 1e-3, "its own shoot's number, which it goes in and out by");
  });
  // (Light read where the flower stands takes the place of its shoot's.)
  const lit = packFlowers([{ ...one, lightAt: () => [0.5, 1, 1, 1, 1] }]);
  assert.deepEqual([lit.flowers[7], ...lit.flowers.subarray(12, 16)], [0.5, 1, 1, 1, 1]);
});

test("a flower stands past its shoot's last leaves, not at the end of its wood", () => {
  const tri = (...corners: [number, number, number][]) => corners;
  const shoot = (leaves: [number, number, number][][]) => {
    const all = [...tri([0, 0, 0], [0.01, 0, 0.7], [0, 0.01, 0.7]).map((c) => [...c, 0]), ...leaves.flat().map((c) => [...c, 1])];
    const v = new Float32Array(all.length * 12);
    all.forEach(([x, y, z, leaf], i) => v.set([x, y, z, 0, 0, 0, 0, 0, leaf], i * 12));
    return shootEnd(v, 0, all.length);
  };
  const close = (a: number, b: number, by = 0.02) => assert.ok(Math.abs(a - b) <= by, `${a}, not ${b}`);
  const over = (z: number) => tri([-0.1, -0.1, z], [0.1, -0.1, z], [0, 0.1, z]);
  close(shoot([]).tip[2], 0.7);
  // (A leaf over its middle holds it out; one wide of it, or a sliver, does not.)
  close(shoot([over(0.9), over(1.2)]).tip[2], 1.2);
  close(shoot([over(0.9), over(1.2).map(([x, y, z]) => [x + 0.5, y, z]) as [number, number, number][]]).tip[2], 0.9);
  close(shoot([over(0.9), tri([0, 0, 1.2], [0.01, 0, 1.2], [0, 0.01, 1.2])]).tip[2], 0.9);
  close(shoot([over(0.9)]).wood, 0.7);
});

test("a flower takes fewer triangles the further it stands, the full form only within a few metres", () => {
  const bank = flowerMeshBank();
  assert.deepEqual(bank.details.map((d) => d.index.length / 3), [950, 120, 18]);
  assert.ok(FLOWER_FULL_M[0] < FLOWER_FULL_M[1] && FLOWER_FULL_M[1] <= 5);
  assert.ok(FLOWER_FULL_M[1] < FLOWER_REDUCED_M[0] && FLOWER_REDUCED_M[0] < FLOWER_REDUCED_M[1]);
  assert.deepEqual(bank.details.map((d) => ({ indices: d.index.length, vertices: d.vertexCount, first: d.first })), [...FLOWER_LAYOUT]);
  assert.equal(bank.vertices.length, FLOWER_VERTICES * FLOWER_VERTEX_FLOATS);
  const end = bank.details.at(-1)!;
  assert.equal(bank.vertices.length / FLOWER_VERTEX_FLOATS, end.first + 4 * end.vertexCount);
});

test("far off a flower goes with its tree's crown: larger as its twigs grow, and within bounds in cards", () => {
  const { far, flat } = farFlower(tree.size, twigs, 2);
  const length = twigs.scale.reduce((a, b) => a + b, 0) / twigs.count;
  assert.ok(Math.abs(far.size - 1 - length / Math.sqrt(crownSurface(tree.size) / (4 * Math.PI))) < 1e-4, `${far.size}`);
  assert.deepEqual([flat.size, far.reach], [far.size, 1], "no step in size where the impostor takes over");
  // (The same twigs widen a large crown by less.)
  const grown = (by: number) => ({ height: tree.size.height * by, crownRadius: tree.size.crownRadius * by, crownBase: tree.size.crownBase * by, trunkRadius: tree.size.trunkRadius * by });
  assert.ok(farFlower(grown(3), twigs, 2).far.size < far.size);
  // (No further out than their shoots: the list has no room for more than 1.)
  for (const by of [0.3, 1, 3]) for (const crown of ["cards", "shoots"] as const) for (const f of Object.values(farFlower(grown(by), twigs, crown))) {
    assert.ok(f.size > 0.5 && f.size < 1.4 && f.reach >= 0 && f.reach <= 1, `${by}, ${crown}: ${f.size}, ${f.reach}`);
  }
});

test("flowers are on Cambium's real magnolias, not on the classic grower's or other species'", () => {
  assert.equal(meshesOf(opts), 3);
  assert.equal(meshesOf({ ...opts, foliage: "shared" }), 3);
  assert.equal(meshesOf({ ...opts, growthModel: "classic" }), 0);
  assert.equal(meshesOf({ ...opts, look: "stylized" }), 0);
  assert.equal(meshesOf({ ...opts, species: [ALL_SPECIES.find((s) => s.name === "Silver birch")!] }), 0);
});

test("a cooked pack needs nothing new stored: its trees flower on the same shoots", () => {
  const read = unpackCookedTrees(packCookedTrees(pack));
  const g = read.variants[0].grown;
  assert.deepEqual(floweringShoots(g, g.cambium!.twigs, 3, PER_M2), picked);
  assert.equal(meshesOf({ ...opts, cooked: read }), 3);
});

test("a look's flowers are checked", () => {
  const look = SCAN_LOOKS["Southern magnolia"];
  assert.deepEqual(checkScanLook(look), []);
  const bad = checkScanLook({ ...look, shootFlowers: { form: "southern-magnolia", perM2: -1, petal: "white" } });
  assert.equal(bad.length, 2, bad.join("; "));
});
