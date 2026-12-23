import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

interface Wood {
  count: number;
  parent: (i: number) => number;
  radius: (i: number) => number;
  point: (i: number) => readonly number[];
}

/**
 * The first crotch up a piece of wood from `from`, following its thickest child: the node where two or more
 * children are each over a quarter as thick as it is, and those limbs, thickest first.
 */
function crotch(wood: Wood, kids: number[][], from: number): { at: number; limbs: number[] } {
  let at = from;
  for (;;) {
    const limbs = kids[at].filter((i) => wood.radius(i) > 0.25 * wood.radius(at)).sort((a, b) => wood.radius(b) - wood.radius(a));
    if (limbs.length >= 2 || !kids[at].length) return { at, limbs };
    at = kids[at].reduce((a, b) => (wood.radius(b) > wood.radius(a) ? b : a));
  }
}

function children(wood: Wood): number[][] {
  const kids = Array.from({ length: wood.count }, (): number[] => []);
  for (let i = 1; i < wood.count; i++) if (wood.parent(i) >= 0) kids[wood.parent(i)].push(i);
  return kids;
}

const planned = (nodes: ReturnType<typeof planScaffold>): Wood => ({
  count: nodes.length, parent: (i) => nodes[i].parent, radius: (i) => nodes[i].radius, point: (i) => nodes[i].point,
});

test("a stem whose limbs leave a distance apart parts in two, and each limb in two again", () => {
  const dna = speciesToCambiumDna(species("Stone pine"));
  const spacing = dna.scaffoldSpacing! * dna.matureHeight;
  assert.ok(spacing > 0.5);
  for (const seed of [1, 4, 5, 6, 19]) {
    const wood = planned(planScaffold(dna, seed, 0, 0, 0));
    const kids = children(wood);
    const first = crotch(wood, kids, 0);
    assert.equal(first.limbs.length, 2, `seed ${seed}: the stem parts into ${first.limbs.length}`);
    // Seven leaders part four and three: by the pipe model the two limbs are about 0.8 and 0.7 of the stem.
    const below = wood.radius(first.at);
    assert.ok(wood.radius(first.limbs[0]) > 0.7 * below, `seed ${seed}: thickest limb ${wood.radius(first.limbs[0]) / below} of the stem`);
    assert.ok(wood.radius(first.limbs[1]) > 0.6 * below, `seed ${seed}: second limb ${wood.radius(first.limbs[1]) / below} of the stem`);
    for (const limb of first.limbs) {
      const next = crotch(wood, kids, limb);
      assert.equal(next.limbs.length, 2, `seed ${seed}: a limb parts into ${next.limbs.length}`);
      // It runs its spacing, and no less than the stem is thick, before it parts (0.88: the least of its chance).
      const run = Math.hypot(...wood.point(next.at).map((v, k) => v - wood.point(first.at)[k]));
      assert.ok(run > 0.8 * 0.88 * Math.max(spacing, 2 * below), `seed ${seed}: a limb parts after ${run} m, the stem ${2 * below} m thick`);
    }
  }
});

test("with no spacing between its limbs a stem's leaders all leave the one crotch", () => {
  const dna = { ...speciesToCambiumDna(species("Stone pine")), scaffoldSpacing: 0 };
  for (const seed of [1, 4, 5]) {
    const wood = planned(planScaffold(dna, seed, 0, 0, 0));
    assert.equal(crotch(wood, children(wood), 0).limbs.length, Math.round(dna.scaffoldPlanBoughs!));
  }
});

test("a grown stone pine's trunk passes into limbs of nearly its own size, a fifth of the way up an open-grown one", () => {
  const sp = species("Stone pine");
  // (An open-grown tree's proportions: its crown's rim hangs to well under half its height.)
  const size = { height: sp.height, crownRadius: 0.86 * sp.height, crownBase: 0.28 * sp.height, trunkRadius: sp.trunkRadius };
  const sk = growCambiumTree(sp, size, 4).skeleton;
  const wood: Wood = { count: sk.count, parent: (i) => sk.parent[i], radius: (i) => sk.radius[i], point: (i) => [sk.x[i], sk.y[i], sk.z[i]] };
  const first = crotch(wood, children(wood), 0);
  assert.equal(first.limbs.length, 2);
  assert.ok(sk.radius[first.limbs[0]] > 0.65 * sk.radius[first.at], `thickest limb ${sk.radius[first.limbs[0]] / sk.radius[first.at]} of the trunk`);
  const forkAt = sk.y[first.at] / size.height;
  assert.ok(forkAt > 0.14 && forkAt < 0.26, `the trunk forks at ${forkAt} of its height`);
});

test("the fork keeps its share of a lowered crown base where a species forks below its lowest leaves", () => {
  const pine = species("Stone pine");
  const asked = (sp: typeof pine, base: number) => speciesToCambiumDna(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: base * sp.height, trunkRadius: sp.trunkRadius }).clearStemFraction!;
  const own = pine.crownBase / pine.height;
  // (At its own proportions, the fork it is stored with; with the rim at half that height, half the clear stem, where
  // metre for metre it would be 0.09; with the rim a third as high, a third, where it would be on the ground.)
  const stored = asked(pine, own);
  assert.ok(Math.abs(stored - 0.36) < 1e-6, `${stored}`);
  // (At its own proportions every species has the clear stem of before to the last bit: the sum, not the share.)
  for (const sp of ALL_SPECIES) {
    if (!sp.dna || sp.architecture === "palm") continue;
    const dna = speciesToCambiumDna(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius });
    const before = speciesToCambiumDna(sp).clearStemFraction ?? 0;
    if (before > 0) assert.equal(dna.clearStemFraction, Math.max(0.02, before + sp.crownBase / Math.max(0.1, sp.height) - sp.crownBase / Math.max(0.1, sp.height)), sp.name);
  }
  assert.ok(Math.abs(asked(pine, own / 2) - stored / 2) < 1e-6, `${asked(pine, own / 2)}`);
  assert.ok(Math.abs(asked(pine, own / 3) - stored / 3) < 1e-6, `${asked(pine, own / 3)}`);
  // A raised crown base lengthens the stem metre for metre, as before.
  assert.ok(Math.abs(asked(pine, own + 0.1) - (stored + 0.1)) < 1e-6);
  // A species that forks above its lowest leaves moves metre for metre both ways.
  const willow = species("Weeping willow"), willowOwn = willow.crownBase / willow.height, willowStored = asked(willow, willowOwn);
  assert.ok(willowStored > willowOwn);
  assert.ok(Math.abs(asked(willow, willowOwn - 0.05) - (willowStored - 0.05)) < 1e-6);
});

test("under a clear bole that a host asks for, the leaders leave the one crotch as with no spacing", () => {
  // (Such a crown is shallow: limbs that parted a metre or two up left its lowest metre empty.)
  const dna = speciesToCambiumDna(species("Stone pine"));
  for (const seed of [1, 4, 19]) {
    const asked = planScaffold(dna, seed, 0.5 * dna.matureHeight, 0, 0);
    const none = planScaffold({ ...dna, scaffoldSpacing: 0 }, seed, 0.5 * dna.matureHeight, 0, 0);
    assert.equal(asked.length, none.length, `seed ${seed}`);
    for (let i = 0; i < asked.length; i++) {
      assert.equal(asked[i].parent, none[i].parent, `seed ${seed}, node ${i}`);
      assert.deepEqual(asked[i].point, none[i].point, `seed ${seed}, node ${i}`);
    }
    assert.equal(crotch(planned(asked), children(planned(asked)), 0).limbs.length, 7, `seed ${seed}`);
  }
});
