// A Cambium tree is given its size: what the fit to that size must not do to the tree.
//
//   node --test test/cambium-fit.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { cambiumTreeAsGrown, growCambiumTree } from "../src/cambium.ts";
import { variantShapeKeyOf } from "../src/cooked.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { CAMBIUM_GROWTH_RECIPE, type GrownTree } from "../src/tree.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const sizeOf = (name: string) => {
  const { height, crownRadius, crownBase, trunkRadius } = species(name);
  return { height, crownRadius, crownBase, trunkRadius };
};

/** Height of the first place where the thickest way up the tree divides. */
function firstFork({ skeleton: sk }: GrownTree): number {
  const kids = Array.from({ length: sk.count }, (): number[] => []);
  for (let i = 1; i < sk.count; i++) if (sk.parent[i] >= 0) kids[sk.parent[i]].push(i);
  for (let at = 0; ; ) {
    if (!kids[at].length) return sk.y[at];
    if (sk.y[at] > 0.5 && kids[at].filter((i) => sk.radius[i] > 0.35 * sk.radius[at]).length > 1) return sk.y[at];
    at = kids[at].reduce((a, b) => (sk.radius[b] > sk.radius[a] ? b : a));
  }
}

test("a slightly wider crown does not move the first fork", () => {
  const forks = [12.4, 12.8, 13.6].map((crownRadius) =>
    firstFork(cambiumTreeAsGrown(species("California sycamore"), { ...sizeOf("California sycamore"), height: 25, crownBase: 3, crownRadius }, 1).tree));
  assert.ok(Math.max(...forks) - Math.min(...forks) < 1, `first forks at ${forks.map((y) => y.toFixed(2)).join(", ")} m`);
});

test("a shrub left at its natural size keeps the stems it grew", () => {
  const { skeleton: sk } = growCambiumTree(species("Elder"), sizeOf("Elder"), 1, undefined, { naturalSize: true });
  const at = 0.1 * species("Elder").height;
  const stems: number[] = [];
  for (let i = 1; i < sk.count; i++) if (sk.order[i] === 0 && sk.y[sk.parent[i]] < at && sk.y[i] >= at) stems.push(sk.radius[i]);
  assert.ok(stems.length >= 3 && Math.min(...stems) > 0.03, `stem radii ${stems.map((r) => r.toFixed(3)).join(", ")}`);
});

test("a cooked Cambium tree's key names the growth recipe, and a classic tree's does not", () => {
  const args = { species: species("Oak"), size: sizeOf("Oak"), seed: 3, opts: {} };
  assert.ok(CAMBIUM_GROWTH_RECIPE >= 2);
  // (A classic pack cooked before the recipe was named must go on matching.)
  assert.equal(variantShapeKeyOf(args, 4), variantShapeKeyOf({ ...args, growthModel: "classic" }, 4));
  assert.notEqual(variantShapeKeyOf(args, 4), variantShapeKeyOf({ ...args, growthModel: "cambium" }, 4));
});
