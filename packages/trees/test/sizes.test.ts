// What a host is told of a size: before a tree is grown, whether its species has it; after, whether it came out at it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, checkGrownSize, checkTreeSize, cookTrees, grownSizeOf, leastCrownRadius, packCookedTrees, unpackCookedTrees } from "../src/index.ts";
import { TREE_STRIDE, believableCrowns, packTrees, resolveInstanceSize } from "../src/variants.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

test("a size its species does not have is told of, with the nearest it has", () => {
  const pine = species("Monterey pine");
  const thin = checkTreeSize(pine, { height: 15, crownRadius: 1.1, crownBase: 11.8 });
  assert.equal(thin.fits, false);
  assert.deepEqual(thin.warnings.map((w) => w.measure), ["crownRadius"]);
  assert.ok(Math.abs(thin.nearest.crownRadius - 1.8) < 1e-9);
  assert.equal(thin.nearest.height, 15);
  assert.equal(thin.nearest.crownBase, 11.8);
  assert.equal(thin.warnings[0].says, "Monterey pine, 15 m tall: crown radius 1.1 m is under the least it has, 1.8 m");
  // Too tall: its crown is judged at the height asked for, and the nearest is a whole tree of the most it grows to.
  const tall = checkTreeSize(species("Weeping willow"), { height: 30, crownRadius: 12, crownBase: 3 });
  assert.deepEqual(tall.warnings.map((w) => w.measure), ["height"]);
  assert.equal(tall.nearest.height, 23);
});

test("every species' own tree fits, and the nearest of any size fits", () => {
  for (const sp of ALL_SPECIES) {
    assert.deepEqual(checkTreeSize(sp, sp).warnings, [], sp.name);
    assert.deepEqual(checkTreeSize(sp, {}).warnings, [], sp.name);
    for (const height of [0.5, 6, 25, 140]) {
      for (const wide of [0.01, 0.3, 3]) {
        for (const base of [0, 0.4, 1.2]) {
          const got = checkTreeSize(sp, { height, crownRadius: wide * height, crownBase: base * height });
          const again = checkTreeSize(sp, got.nearest);
          assert.ok(again.fits, `${sp.name} ${height} ${wide} ${base}: ${again.warnings[0]?.says}`);
          assert.ok(got.nearest.crownBase < got.nearest.height);
          assert.equal(got.fits, got.warnings.length === 0);
        }
      }
    }
  }
});

test("a measure left out, or not a number, is not judged", () => {
  const oak = species("Oak");
  assert.ok(checkTreeSize(oak, { height: 12 }).fits);
  assert.ok(checkTreeSize(oak, { height: NaN, crownRadius: NaN, crownBase: NaN }).fits);
  assert.ok(checkTreeSize(oak, { height: 12 }).nearest.crownRadius > 0);
});

test("a baked shape's card has the size it came out at, and what is too far off is told of", () => {
  const list = [species("Silver birch")];
  const shape = { species: 0, height: 8, crownRadius: 2.2, crownBase: 2.4, seed: 4 };
  const cooked = cookTrees({ species: list, growthModel: "cambium", look: "painterly", scans: false, trees: [], shapes: [shape], cambium: { targetWoodNodes: 300 } });
  const card = unpackCookedTrees(packCookedTrees(cooked)).variants[0].card!;
  assert.deepEqual(card.grownSize, grownSizeOf(cooked.variants[0].grown));
  const { grownSize: got, size } = card;
  assert.equal(size.height, 8);
  assert.ok(got!.height > 6 && got!.height < 10 && got!.crownRadius > 1.2 && got!.crownRadius < 4 && got!.crownBase >= 0 && got!.crownBase < 6, JSON.stringify(got));
  // Judged on numbers of our own: at the limits, and past each of them.
  const say = (grownSize: typeof size) => checkGrownSize({ species: "Birch", size, grownSize }).map((w) => w.measure);
  assert.deepEqual(say(size), []);
  assert.deepEqual(say({ ...size, height: 8.7, crownRadius: size.crownRadius * 1.14, crownBase: size.crownBase + 0.7 }), []);
  assert.deepEqual(say({ ...size, height: 9, crownRadius: size.crownRadius * 0.8, crownBase: size.crownBase + 1 }), ["height", "crownRadius", "crownBase"]);
  const [wide] = checkGrownSize({ species: "Birch", size, grownSize: { ...size, crownRadius: 3 } });
  assert.equal(wide.says, "Birch, 8.0 m tall: crown radius came out at 3.0 m, asked for 2.2 m");
  // A pack baked before it was measured says nothing.
  assert.deepEqual(checkGrownSize({ species: "Birch", size }), []);
});

test("a tree with no trunk of its own gets one its crown would feed", () => {
  const beech = ALL_SPECIES.find((s) => s.name === "Beech")!;
  const own = { height: beech.height, crownRadius: beech.crownRadius };
  assert.equal(resolveInstanceSize(own, beech).trunkRadius, beech.trunkRadius);
  assert.equal(resolveInstanceSize({ height: beech.height / 2, crownRadius: beech.crownRadius / 2 }, beech).trunkRadius, beech.trunkRadius / 2);
  const narrow = resolveInstanceSize({ height: 14, crownRadius: 2.3 }, beech).trunkRadius;
  assert.ok(narrow > 0.1 && narrow < 0.2, `a narrow beech 14 m tall has a trunk ${2 * narrow} m thick`);
  assert.equal(resolveInstanceSize({ height: 14, crownRadius: 2.3, trunkRadius: 0.4 }, beech).trunkRadius, 0.4);
});

test("no broadleaf's crown is grown a post: at most 1.4 times as deep as wide", () => {
  for (const sp of ALL_SPECIES) {
    // (Every kind's own tree is grown at its own width.)
    assert.ok(leastCrownRadius(sp, sp.height, sp.crownBase) <= sp.crownRadius + 1e-9, sp.name);
  }
  for (const slim of ["Lombardy poplar", "Monterey pine", "Scots pine", "Douglas fir"]) assert.equal(leastCrownRadius(species(slim), 20, 2), 0, slim);
  const beech = species("Beech"), least = 8.5 / 2.8;
  assert.ok(Math.abs(leastCrownRadius(beech, 14, 5.5) - least) < 1e-9);

  const told = checkTreeSize(beech, { height: 14, crownRadius: 2.3, crownBase: 5.5 });
  assert.deepEqual(told.warnings.map((w) => w.measure), ["crownRadius"]);
  assert.ok(Math.abs(told.nearest.crownRadius - least) < 1e-9);
  assert.equal(checkTreeSize(beech, told.nearest).fits, true);
});

test("a crown too thin is drawn as wide as it is grown, and a host's own numbers are left alone", () => {
  const beech = ALL_SPECIES.indexOf(species("Beech")), poplar = ALL_SPECIES.indexOf(species("Lombardy poplar"));
  const tree = { y: 0, z: 0, height: 14, crownBase: 5.5 };
  const packed = packTrees([{ ...tree, x: 0, species: beech, crownRadius: 2.3 }, { ...tree, x: 30, species: beech, crownRadius: 5 }, { ...tree, x: 60, species: poplar, crownRadius: 1 }]);
  const was = packed.slice(), wide = believableCrowns(packed, ALL_SPECIES);
  assert.deepEqual(packed, was);
  assert.ok(Math.abs(wide[5] - 8.5 / 2.8) < 1e-5);
  assert.equal(wide[TREE_STRIDE + 5], 5);
  assert.equal(wide[2 * TREE_STRIDE + 5], 1);
  assert.equal(believableCrowns(wide, ALL_SPECIES), wide);
});

test("a set's shape asked for too thin is baked, and written down, at the width it is grown to", () => {
  const birch = species("Silver birch");
  const shape = { species: 0, height: 8, crownRadius: 1, crownBase: 2.4, seed: 4 };
  const cooked = cookTrees({ species: [birch], growthModel: "cambium", look: "painterly", scans: false, trees: [], shapes: [shape], cambium: { targetWoodNodes: 300 } });
  const least = leastCrownRadius(birch, 8, 2.4);
  assert.ok(Math.abs(cooked.variants[0].grown.size.crownRadius - least) < 1e-6);
  assert.ok(Math.abs(unpackCookedTrees(packCookedTrees(cooked)).variants[0].card!.size.crownRadius - least) < 1e-5);
});
