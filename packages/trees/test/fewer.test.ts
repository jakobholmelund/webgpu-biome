// `variants: { mostVariants }` (fewer.ts): a set that asks for more trees to be grown than a host wants gives up the
// shapes that are missed least, and its trees wear the nearest one left.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCooked, cookTrees, packCookedTrees } from "../src/index.ts";
import { instancesSigOf } from "../src/cooked.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { OPEN_STAND, type Stand, slopeClassOf, slopeOf } from "../src/stand.ts";
import { DEFAULT_VARIANT_OPTIONS, type Plan, packTrees, planVariants, type TreeInstance, type VariantOptions } from "../src/variants.ts";

const speciesOf = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const part = (i: number, by: number) => (i * by) % 1;
/** Ground that is level at one end and falls away more and more to the other, as steep as 40 degrees, one way and another. */
const hills = (i: number, n: number): Partial<Stand> | undefined => {
  const steep = Math.max(0, (1.25 * i) / n - 0.4), way = 0.4 + 2 * part(i, 0.31);
  return steep > 0 ? { slopeX: steep * Math.cos(way), slopeZ: steep * Math.sin(way) } : undefined;
};
/** Trees of these species, of many sizes, in clumps and alone, on level ground and on hills. */
function onHills(names: string[], n: number): { trees: TreeInstance[]; species: ReturnType<typeof speciesOf>[]; stands: (Partial<Stand> | undefined)[] } {
  const species = names.map(speciesOf);
  const trees = Array.from({ length: n }, (_, i) => {
    const sp = species[i % species.length], f = 0.35 + 0.9 * part(i, 0.618), wide = 0.75 + 0.5 * part(i, 0.37), clump = Math.floor(i / 12);
    return { x: 70 * (clump % 12) + 34 * part(i, 0.713), y: 0, z: 70 * Math.floor(clump / 12) + 34 * part(i, 0.437), species: i % species.length, height: sp.height * f, crownRadius: sp.crownRadius * f * wide, crownBase: sp.crownBase * f * (0.6 + 0.8 * part(i, 0.71)), trunkRadius: sp.trunkRadius * f };
  });
  return { trees, species, stands: trees.map((_, i) => hills(i, n)) };
}
const LIST = onHills(["Oak", "Douglas fir", "Gorse", "Silver birch"], 900);
const planOf = ({ trees, species, stands }: typeof LIST, options: Partial<VariantOptions> = {}): Plan => planVariants(packTrees(trees), species, { ...DEFAULT_VARIANT_OPTIONS, mostShapes: 4, ...options }, stands);
/** How far a tree is stretched from its variant: its crown's depth over its width, its height, its width (each a ratio of 1 or more). */
const stretched = (plan: Plan) => plan.placements.map(({ size: a, variant }) => {
  const b = plan.variants[variant].size, times = (x: number, y: number) => Math.exp(Math.abs(Math.log(x / y)));
  return { form: times((a.height - a.crownBase) / a.crownRadius, (b.height - b.crownBase) / b.crownRadius), height: times(a.height, b.height), width: times(a.crownRadius, b.crownRadius) };
});
const middle = (of: number[], share = 0.5) => [...of].sort((a, b) => a - b)[Math.floor(share * (of.length - 1))];
/** What share of the trees have one of the same variant as their nearest neighbour of their kind. */
const besideTheirTwin = ({ trees }: typeof LIST, plan: Plan) => {
  let same = 0;
  trees.forEach((t, i) => {
    let near = -1, least = Infinity;
    trees.forEach((o, j) => { const d = Math.hypot(o.x - t.x, o.z - t.z); if (j !== i && o.species === t.species && d < least) [least, near] = [d, j]; });
    if (plan.placements[near].variant === plan.placements[i].variant) same++;
  });
  return same / trees.length;
};

test("a set grows no more trees than it may, and those it grows are the plan's own", () => {
  const all = planOf(LIST), most = Math.floor(0.55 * all.variants.length), few = planOf(LIST, { mostVariants: most });
  assert.equal(few.variants.length, most);
  assert.ok(few.variants.every((v) => v.trees > 0), "each of them stands somewhere");
  assert.equal(few.variants.reduce((sum, v) => sum + v.trees, 0), LIST.trees.length);
  const shape = ({ species, size, stand }: Plan["variants"][number]) => JSON.stringify([species, size, stand]), of = new Set(all.variants.map(shape));
  assert.ok(few.variants.every((v) => of.has(shape(v))));
  few.placements.forEach((p, i) => {
    assert.equal(few.variants[p.variant].species, LIST.trees[i].species);
    assert.deepEqual(p.size, all.placements[i].size, "a tree is as large as it was");
    assert.ok(slopeClassOf(LIST.stands[i] ?? {}) || !slopeOf(few.variants[p.variant].stand), "no tree on level ground wears a shape grown for a hill");
  });
});

test("its trees are stretched no further for it, and stand less beside their twins", () => {
  const all = planOf(LIST), few = planOf(LIST, { mostVariants: Math.floor(0.6 * all.variants.length) }), [a, b] = [stretched(all), stretched(few)];
  for (const key of ["form", "height", "width"] as const) for (const share of [0.5, 0.9]) {
    const [was, is] = [a, b].map((l) => middle(l.map((s) => s[key]), share));
    assert.ok(is < 1.03 * was, `${key}, ${share}: ${was.toFixed(3)} to ${is.toFixed(3)}`);
  }
  const [was, is] = [besideTheirTwin(LIST, all), besideTheirTwin(LIST, few)];
  assert.ok(is < was, `beside a twin: ${was.toFixed(3)} to ${is.toFixed(3)}`);
});

test("a set that may grow as many as it asks for is the one it was, to its last tree", () => {
  const all = planOf(LIST);
  assert.deepEqual(planOf(LIST, { mostVariants: all.variants.length }), all);
  const level = { ...LIST, stands: LIST.stands.map(() => undefined) }, plain = planOf(level);
  assert.deepEqual(planOf(level, { mostVariants: 1000 }), plain);
});

test("it is the same every time, and a nearly equal set gives up the same shapes", () => {
  const most = 70, sizes = (p: Plan) => p.variants.map((v) => v.size);
  assert.deepEqual(planOf(LIST, { mostVariants: most }), planOf(LIST, { mostVariants: most }));
  // (Another machine's logarithm may differ in its last bit: as if each tree were a hair taller.)
  const hair = { ...LIST, trees: LIST.trees.map((t) => ({ ...t, height: t.height! * (1 + 1e-12) })) };
  assert.deepEqual(planOf(hair, { mostVariants: most }).variants.length, most);
  assert.deepEqual(sizes(planOf(hair, { mostVariants: most })).map((s) => s.height.toFixed(3)), sizes(planOf(LIST, { mostVariants: most })).map((s) => s.height.toFixed(3)));
});

test("wide crowns keep the shapes grown for hills, and narrow ones give theirs up first", () => {
  // (The same trees twice, but for how wide they are.)
  const oak = speciesOf("Oak"), narrow = { ...oak, name: "Narrow oak", crownRadius: 0.3 * oak.crownRadius };
  const trees: TreeInstance[] = Array.from({ length: 600 }, (_, i) => { const sp = i % 2 ? oak : narrow, k = i >> 1, f = 0.4 + 0.6 * part(k, 0.618); return { x: 90 * (i % 25), y: 0, z: 90 * Math.floor(i / 25), species: i % 2, height: sp.height * f, crownRadius: sp.crownRadius * f, crownBase: sp.crownBase * f, trunkRadius: sp.trunkRadius * f }; });
  const list = { trees, species: [narrow, oak], stands: trees.map((_, i) => hills(i >> 1, 300)) }, all = planOf(list), few = planOf(list, { mostVariants: Math.floor(0.4 * all.variants.length) });
  const onLevel = [0, 0], hill = [0, 0];
  few.placements.forEach((p, i) => { if (slopeClassOf(list.stands[i] ?? {})) hill[i % 2]++, (onLevel[i % 2] += slopeOf(few.variants[p.variant].stand) ? 0 : 1); });
  assert.ok(onLevel[1] / hill[1] < 0.2 && onLevel[0] / hill[0] > 2 * (onLevel[1] / hill[1]), `on level shapes: ${onLevel} of ${hill}`);
});

test("a tree is turned as the shape it wears was grown", () => {
  const few = planOf(LIST, { mostVariants: 40 });
  let lent = 0;
  few.placements.forEach((p, i) => {
    const own = LIST.stands[i] && slopeOf(LIST.stands[i]!), shape = slopeOf(few.variants[p.variant].stand);
    if (!own || !slopeClassOf(LIST.stands[i]!)) return;
    if (!shape) {
      lent++;
      // (Grown for level ground: it stands there as on level ground, and is drawn and met so.)
      assert.equal(slopeOf(p.stand), undefined);
      return;
    }
    const steep = Math.hypot(...own), x = p.mirror * Math.cos(p.yaw), z = -p.mirror * Math.sin(p.yaw);
    assert.ok(Math.hypot(x + own[0] / steep, z + own[1] / steep) < 1e-9, `tree ${i} faces down its hill`);
  });
  assert.ok(lent > 0);
  assert.ok(few.placements.every((p) => few.variants[p.variant].standing !== "open" || p.standing === "open"), "a shape grown in the open has no open side to turn");
});

test("palms keep to their heights", () => {
  const palm = speciesOf("Mexican fan palm"), trees: TreeInstance[] = Array.from({ length: 60 }, (_, i) => ({ x: 20 * i, y: 0, z: 0, species: 0, height: 10 + 0.05 * i }));
  const list = { trees, species: [palm], stands: [] }, all = planOf(list), few = planOf(list, { mostVariants: 1 });
  const heights = (p: Plan) => [...new Set(p.variants.map((v) => v.size.height))];
  assert.ok(all.variants.length > few.variants.length);
  assert.deepEqual(heights(few), heights(all), "each band of heights has a palm still");
  few.placements.forEach((p, i) => assert.equal(few.variants[p.variant].size.height, all.variants[all.placements[i].variant].size.height));
});

test("a pack baked with it is a page's that asks for the same, and no other's", () => {
  const list = onHills(["Gorse"], 80), trees = list.trees.map((t, i) => ({ ...t, stand: list.stands[i] }));
  const options = { species: list.species, trees, growthModel: "cambium" as const, look: "stylized" as const, variants: { mostShapes: 1, seeds: 1, mostVariants: 2 } };
  const cooked = packCookedTrees(cookTrees(options, { includeGeometry: false }));
  assert.equal(checkCooked({ ...options, cooked }).grows, 0);
  assert.ok(checkCooked({ ...options, cooked, variants: { mostShapes: 1, seeds: 1 } }).grows > 0);
  assert.notEqual(instancesSigOf(options).sig, instancesSigOf({ ...options, variants: { mostShapes: 1, seeds: 1 } }).sig);
});
