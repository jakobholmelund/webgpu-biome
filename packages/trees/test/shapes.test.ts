// A set made of a baked pack's shapes: what a tree names, stands on and is turned by is the same however it comes to
// be drawn, and nothing is grown again.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, type TreeInstance, type TreesOptions, cambiumFootOf, checkCooked, cookTrees, createTrees, createTreesAsync, extractNearWoodTrianglesCpu, footOf, packCookedTrees, unpackCookedTrees } from "../src/index.ts";

const species = ["Scots pine", "Silver birch"].map((name) => ALL_SPECIES.find((s) => s.name === name)!);
const [pine, birch] = species;
const base = { species, growthModel: "cambium", look: "painterly", scans: false, cambium: { targetWoodNodes: 300 } } as const satisfies Partial<TreesOptions>;
/** Three ages of a pine, and a birch: two of the pines of one height, which only a name tells apart. */
const shapes = [
  { species: 0, height: 4, crownRadius: 1.2, seed: 1 },
  { species: 0, height: 7, crownRadius: 1.8, seed: 2 },
  { species: 0, height: 7, crownRadius: 1.8, seed: 3 },
  { species: 1, height: 6, crownRadius: 1.5, seed: 4 },
];
const bytes = packCookedTrees(cookTrees({ ...base, trees: [], shapes }));
const pack = unpackCookedTrees(bytes);
const keys = pack.variants.map((v) => v.key);
const made = (trees: readonly TreeInstance[], more: Partial<TreesOptions> = {}) => createTrees({ ...base, trees, cooked: bytes, shapes: "pack", ...more });
const wood = (t: ReturnType<typeof createTrees>, i: number) => extractNearWoodTrianglesCpu(t, i).positions;

test("a grove is baked as the shapes asked for, in order, each with its card", () => {
  assert.equal(new Set(keys).size, 4);
  pack.variants.forEach((v, i) => {
    const card = v.card!;
    assert.equal(card.key, keys[i]);
    assert.equal(card.species, species[shapes[i].species].name);
    assert.equal(card.seed, shapes[i].seed);
    assert.ok(Math.abs(card.size.height - shapes[i].height) < 1e-6);
    assert.equal(card.ideal, 0);
    assert.equal(card.standing, "open");
    // (The two feet as a host would work them out for a tree of the shape's own size, alone and unturned.)
    const alone = { size: v.grown.size, yaw: 0, mirror: 1, leanX: 0, leanZ: 0 };
    assert.deepEqual(card.grownFoot, JSON.parse(JSON.stringify(cambiumFootOf(v.grown, alone))));
    assert.ok(card.foot.stems[0].radius > 0);
  });
});

test("a set of a pack's shapes is drawn from its meshes with no tree on the ground yet, and takes trees after", () => {
  const options = { ...base, trees: [], cooked: bytes, shapes: "pack", capacity: 20 } as const;
  assert.deepEqual(checkCooked(options), { use: "meshes", grows: 0, why: [], missing: [] });
  const t = createTrees(options);
  assert.deepEqual(t.shapeKeys, keys);
  assert.equal(t.count, 0);
  t.setTrees([{ x: 0, y: 0, z: 0, species: 0, shape: keys[2] }]);
  assert.equal(t.count, 1);
  assert.ok(wood(t, 0).length > 0);
  t.dispose();
});

test("a tree is the shape it names, and the same tree by createTrees and setTrees", () => {
  const foot = footOf(pine, { x: 9, y: 0, z: 0, height: 7.5, seed: 8 });
  const trees: TreeInstance[] = [
    { x: 0, y: 1, z: 0, species: 0, shape: keys[1], seed: 11 },
    { x: 9, y: 0, z: 0, species: 0, shape: keys[2], seed: 11, height: 7.5, foot },
    { x: 18, y: 0, z: 3, species: 0, shape: keys[0], height: 6.5 },
    { x: 27, y: 0, z: 0, species: 1, stump: 0.13 },
    { x: 36, y: 0, z: 0, species: 0, height: 6.8, crownRadius: 1.7, yaw: 1, ownRoots: false },
  ];
  // (`shapes` left out: a tree that names one, with a pack, is enough.)
  const a = made(trees, { shapes: undefined });
  const b = made([], { capacity: 8 });
  b.setTrees(trees);
  assert.deepEqual(a.plan.placements.map((p) => p.variant).slice(0, 4), [1, 2, 0, 3]);
  // (A size left out is its shape's own, not its species'.)
  assert.equal(a.plan.placements[0].size.height, 7);
  assert.deepEqual(a.feet[1], foot);
  assert.deepEqual(JSON.parse(JSON.stringify(b.feet)), JSON.parse(JSON.stringify(a.feet)));
  trees.forEach((_, i) => {
    const [p, q] = [wood(a, i), wood(b, i)];
    assert.ok(p.length > 0);
    assert.equal(q.length, p.length, `tree ${i}`);
    for (let k = 0; k < p.length; k++) assert.ok(Math.abs(p[k] - q[k]) < 1e-5, `tree ${i} moved: ${p[k]} and ${q[k]}`);
  });
  // The foot given is drawn: without it the trunk at the ground is another.
  const bare = made([], { capacity: 8 });
  bare.setTrees(trees.map((t) => ({ ...t, foot: undefined })));
  assert.notDeepEqual([...wood(bare, 1)], [...wood(b, 1)]);
  for (const t of [a, b, bare]) t.dispose();
});

test("so it is of the older growers' trees too, close together, and in a set grown for its trees", () => {
  const plain = { species, look: "stylized", scans: false } as const satisfies Partial<TreesOptions>;
  const trees: TreeInstance[] = Array.from({ length: 6 }, (_, i) => ({ x: 2 * i, y: 0, z: (i % 2) * 2, species: i % 2, height: 6 + i / 4 }));
  for (const more of [{ shapes }, { variants: { shapes: 1, seeds: 1, mostShapes: 1, stands: false } }]) {
    const a = createTrees({ ...plain, ...more, trees });
    const b = createTrees({ ...plain, ...more, trees: trees.slice(0, 2), capacity: 8 });
    b.setTrees(trees);
    // (The shape nearest is chosen alike only where the set is made of given ones.)
    if ("shapes" in more) assert.deepEqual(JSON.parse(JSON.stringify(b.feet)), JSON.parse(JSON.stringify(a.feet)));
    trees.forEach((_, i) => {
      const [p, q] = [wood(a, i), wood(b, i)];
      if ("shapes" in more) assert.ok(p.length > 0 && p.length === q.length && p.every((v, k) => Math.abs(v - q[k]) < 1e-5), `tree ${i}`);
      assert.ok(q.length > 0);
    });
    a.dispose();
    b.dispose();
  }
});

test("a set of a pack's shapes grows none again, though this library would grow them otherwise", async () => {
  // (As a pack baked by an earlier version: its keys are not what this one makes.)
  const old = { ...pack, variants: pack.variants.map((v, i) => ({ ...v, key: `old${i}`, card: undefined })) };
  const trees = [{ x: 0, y: 0, z: 0, species: 0, shape: "old1" }, { x: 9, y: 0, z: 0, species: 1, shape: "old3" }];
  assert.deepEqual(checkCooked({ ...base, trees, cooked: old }), { use: "meshes", grows: 0, why: [], missing: [] });
  const t = await createTreesAsync({ ...base, trees, cooked: old }, { cache: false, workers: false });
  assert.deepEqual(t.plan.placements.map((p) => p.variant), [1, 3]);
  assert.equal(t.grown[1].skeleton, old.variants[1].grown.skeleton);
  t.dispose();
  // Worked out from its trees instead, the set would grow its own, and the check says so.
  const own = checkCooked({ ...base, trees: [{ x: 0, y: 0, z: 0, species: 0, height: 5 }], cooked: old });
  assert.equal(own.use, "grows");
  assert.ok(own.why.length > 0);
});

test("the check says what keeps a pack from being drawn as it is", () => {
  const trees = [{ x: 0, y: 0, z: 0, species: 0, shape: keys[0] }];
  const other = checkCooked({ ...base, trees, cooked: bytes, look: "stylized" });
  assert.equal(other.use, "shapes");
  assert.match(other.why.join("; "), /look: baked with "painterly", asked for "stylized"/);
  assert.deepEqual(checkCooked({ ...base, trees: [{ ...trees[0], shape: "gone" }], cooked: bytes }).missing, ["gone"]);
  assert.equal(checkCooked({ ...base, trees }).use, "grows");
  // A species the pack has no shape of is grown; one in another row is found by its name, its meshes made again.
  const more = { ...base, species: [birch, pine, ALL_SPECIES.find((s) => s.name === "Oak")!] };
  const swapped = checkCooked({ ...more, trees: [{ ...trees[0], species: 1 }], cooked: bytes });
  assert.equal(swapped.use, "shapes");
  assert.match(swapped.why.join("; "), /another order/);
  assert.equal(checkCooked({ ...more, trees: [{ ...trees[0], species: 1 }, { x: 9, y: 0, z: 0, species: 2 }], cooked: bytes }).grows, 1);
});

test("feet given to a set with no room for them are told of, and the trees stand on their shapes' own", () => {
  const t = made([{ x: 0, y: 0, z: 0, species: 0, shape: keys[0] }]);
  const warn = console.warn;
  let told = "";
  console.warn = (m: string) => (told += m);
  t.setTrees([{ x: 0, y: 0, z: 0, species: 0, shape: keys[0], foot: footOf(pine, { height: 4 }) }]);
  console.warn = warn;
  assert.match(told, /no room for 1 of the feet/);
  assert.ok(wood(t, 0).length > 0);
  t.dispose();
});
