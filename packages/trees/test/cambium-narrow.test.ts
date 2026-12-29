import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, grownSizeOf, growCambiumTree, speciesToCambiumDna } from "../src/index.ts";
import { planScaffold, type ScaffoldNode } from "../src/cambium/scaffold.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

/** How far under the foot of its limb a plan's wood hangs at most. */
function deepestFall(nodes: ScaffoldNode[]): number {
  const foot = new Float64Array(nodes.length);
  let fall = 0;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    foot[i] = n.order === 0 || nodes[n.parent].order === 0 ? nodes[n.parent].point[1] : foot[n.parent];
    if (n.order > 0) fall = Math.max(fall, foot[i] - n.point[1]);
  }
  return fall;
}

test("a crown planned narrow does not hang its limbs beside its stem", () => {
  // (Kinds whose limbs arch over and down. Black alder was one, until its limbs kept the angle they leave at.)
  for (const name of ["Small-leaved lime", "Beech"]) {
    const dna = speciesToCambiumDna(species(name), { height: 18, crownRadius: 2.7, crownBase: 8, trunkRadius: 0.2 });
    const natural = deepestFall(planScaffold(dna, 3, 0, 0, 0)), narrow = deepestFall(planScaffold({ ...dna, spreadFit: 0.15 }, 3, 0, 0, 0));
    assert.ok(natural > 1.5, `${name}: its limbs fall ${natural} m at their full width`);
    assert.ok(narrow < 0.6 * natural, `${name}: planned at 0.15 of its width its limbs fall ${narrow} m, and at all of it ${natural} m`);
  }
});

test("none of a tree's stems bears a limb under its clear bole", () => {
  const dna = speciesToCambiumDna(species("Eucalyptus"), { height: 12, crownRadius: 3.5, crownBase: 5.6, trunkRadius: 0.15 });
  const lowest = (nodes: ScaffoldNode[]) => Math.min(...nodes.filter((n) => n.order > 0 && nodes[n.parent].order === 0).map((n) => nodes[n.parent].point[1]));
  for (const seed of [3, 7]) {
    assert.ok(lowest(planScaffold(dna, seed, 0, 0, 0, 9600, 2)) < 0.45 * dna.matureHeight, "a stem of two forks low by its genes");
    assert.ok(lowest(planScaffold({ ...dna, boleFloor: 0.5 }, seed, 0, 0, 0, 9600, 2)) > 0.47 * dna.matureHeight, "a stem kept clear forks above its bole");
  }
});

// Sizes from the golf courses' surveys. Before the second round of `crownAsAsked` these came out, in the order below,
// 1.40, 1.06 and 1.44 times as wide as asked for, with their leaves 2.7, 2.6 and 0.3 m under the base.
for (const [name, height, crownRadius, crownBase] of [["Beech", 14, 3.1, 5.5], ["Eucalyptus", 12, 3.5, 5.6], ["Torrey pine", 5, 2.2, 2.1]] as const) {
  test(`${name}: a narrow or high crown has the size asked for`, () => {
    const grown = grownSizeOf(growCambiumTree(species(name), { height, crownRadius, crownBase, trunkRadius: 0.012 * height }, 3))!;
    assert.ok(Math.abs(grown.crownRadius / crownRadius - 1) < 0.12, `${grown.crownRadius} m wide, asked for ${crownRadius}`);
    assert.ok(Math.abs(grown.crownBase - crownBase) < 0.1 * height, `leaves from ${grown.crownBase} m, asked for ${crownBase}`);
  });
}
