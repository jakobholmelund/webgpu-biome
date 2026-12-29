import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";

const NAMES = ["Spruce", "White spruce", "Sitka spruce", "Douglas fir", "European larch"];
const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const grow = (name: string, seed: number, ideal: number, dna?: Record<string, number>) => {
  const sp = species(name);
  return growCambiumTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed, undefined, { ideal, ...(dna ? { dna } : {}) });
};

/** The limbs in the order they leave the stem: how high, how far each reaches, and how many sprays it bears. */
const limbsOf = (tree: ReturnType<typeof grow>) => {
  const s = tree.skeleton, found = new Map<number, { y: number; reach: number; sprays: number }>();
  const of = (i: number) => {
    const root = s.limb[i], from = s.parent[root];
    if (s.order[i] === 0 || s.order[from] !== 0) return undefined;
    if (!found.has(root)) found.set(root, { y: s.y[from], reach: 0, sprays: 0 });
    const limb = found.get(root)!;
    limb.reach = Math.max(limb.reach, Math.hypot(s.x[i] - s.x[from], s.z[i] - s.z[from]));
    return limb;
  };
  for (let i = 1; i < s.count; i++) of(i);
  for (const j of tree.cambium!.twigs.nodeIndex) { const limb = of(j); if (limb) limb.sprays++; }
  return [...found.values()].sort((a, b) => a.y - b.y);
};
const bareStem = (limbs: { y: number }[], H: number) => {
  const crown = limbs.filter((l) => l.y < 0.85 * H);
  return Math.max(...crown.slice(1).map((l, i) => l.y - crown[i].y));
};

test("a spruce, a Douglas fir and a larch bear smaller limbs between their whorls, natural and perfected", () => {
  for (const name of NAMES) for (const seed of [4, 19]) for (const ideal of [0, 1]) {
    const H = species(name).height, label = `${name} seed ${seed} ideal ${ideal}`, limbs = limbsOf(grow(name, seed, ideal));
    // They stood in 13 whorls, with 8 to 11 % of the height of bare stem between two. Now it is 2 to 3 %.
    const bare = bareStem(limbs, H);
    assert.ok(bare < 0.04 * H, `${label}: ${bare.toFixed(2)} m of bare stem between two limbs`);
    // Of ten limbs that follow each other some are much shorter than the longest: a quarter to a half of a natural tree's.
    // (A perfected crown draws its small limbs out towards its cone, so there their number says little.)
    const middle = limbs.filter((l) => l.y > 0.25 * H && l.y < 0.7 * H), short: typeof limbs = [];
    for (let i = 0; i + 10 <= middle.length; i += 10) { const ten = middle.slice(i, i + 10), most = Math.max(...ten.map((l) => l.reach)); short.push(...ten.filter((l) => l.reach < 0.7 * most)); }
    if (!ideal) assert.ok(short.length > 0.2 * middle.length, `${label}: ${short.length} of ${middle.length} limbs are smaller ones`);
    // They are leafy, no bare wires: all of a natural tree's, and five in six or more of a perfected one's. (Of a perfected
    // white spruce's short limbs one in eight was.)
    const leafy = short.filter((l) => l.sprays >= 3).length;
    assert.ok(leafy > 0.8 * short.length, `${label}: ${leafy} of ${short.length} smaller limbs bear sprays`);
  }
});

test("without the gene the stem is bare from one whorl to the next", () => {
  const H = species("Douglas fir").height, bare = bareStem(limbsOf(grow("Douglas fir", 4, 0, { limbsBetween: 0, limbScatter: 0 })), H);
  assert.ok(bare > 0.06 * H, `${bare.toFixed(2)} m of bare stem between two whorls`);
});

test("a perfected cone with limbs between its whorls is no wider than asked", () => {
  for (const name of NAMES) for (const seed of [4, 19]) {
    const { twigs } = grow(name, seed, 1).cambium!, R = species(name).crownRadius;
    const out = Float64Array.from({ length: twigs.count }, (_, i) => Math.hypot(twigs.x[i], twigs.z[i])).sort(), reach = out[Math.floor(0.99 * twigs.count)];
    // (A larch's came out a sixth too wide.)
    assert.ok(reach > 0.8 * R && reach < 1.06 * R, `${name} seed ${seed}: ${reach.toFixed(2)} m, asked ${R} m`);
  }
});
