// A host can hold the leaves while flowering still follows the day (`TreeEnvironment.leafDay`): a game sets
// `day` from a round's real date so gorse flowers in season, while its colliders and baked shade assume full
// crowns. Left out, the leaves follow `day` as before.
//
//   node --test test/leafDay.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_SPECIES, createTrees, evalTreeSpeciesPhenology, leafDayOf } from "../src/index.ts";

const NOV_30 = 334;
const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;

test("leafDayOf: left out follows day; null holds summer leaf; a number pins the leaves to that day", () => {
  assert.equal(leafDayOf({ day: NOV_30 }), NOV_30);
  assert.equal(leafDayOf({ day: null }), null);
  assert.equal(leafDayOf({ day: NOV_30, leafDay: undefined }), NOV_30);
  assert.equal(leafDayOf({ day: NOV_30, leafDay: null }), null);
  assert.equal(leafDayOf({ day: NOV_30, leafDay: 180 }), 180);
  assert.equal(leafDayOf({ day: NOV_30, leafDay: Number.NaN }), null, "a day that is no number is no day");
  // The premise: on 30 November an oak is bare by the day, and in full leaf held.
  assert.ok(evalTreeSpeciesPhenology(oak, NOV_30).retention < 0.05);
  assert.equal(evalTreeSpeciesPhenology(oak, leafDayOf({ day: NOV_30, leafDay: null })).retention, 1);
});

/** The mean light the trees let through to the ground, over a patch around them, as `bakeShade` bakes it. */
function meanLight(environment: { day: number | null; leafDay?: number | null }): number {
  const trees = createTrees({
    trees: Array.from({ length: 9 }, (_, i) => ({ x: (i % 3) * 7 - 7, y: 0, z: Math.floor(i / 3) * 7 - 7, species: 0 })),
    species: [oak],
    look: "real",
    scans: false,
  });
  try {
    trees.environment.sun.set(0.3, 0.8, 0.2).normalize();
    trees.environment.day = environment.day;
    if ("leafDay" in environment) trees.environment.leafDay = environment.leafDay;
    trees.bakeShade({ x0: -16, z0: -16, width: 32, depth: 32, cell: 1 });
    const data = trees.shadeTexture.image.data as Uint8Array;
    let sum = 0;
    for (let k = 0; k < data.length; k += 4) sum += data[k];
    return sum / (data.length / 4) / 255;
  } finally {
    trees.dispose();
  }
}

test("baked shade: bare oaks on 30 November by default, full crowns with leafDay null", () => {
  const summer = meanLight({ day: null });
  const winter = meanLight({ day: NOV_30 });
  const held = meanLight({ day: NOV_30, leafDay: null });
  assert.ok(winter > summer + 0.02, `bare crowns let more light through: ${winter.toFixed(3)} vs ${summer.toFixed(3)}`);
  assert.equal(held, summer, "held leaves shade as summer crowns do");
  assert.equal(meanLight({ day: null, leafDay: NOV_30 }), winter, "a leafDay alone sets the leaves' season");
});

test("baked shade: open ground beside a tree is not darkened at all, however wide the tree's box", () => {
  const trees = createTrees({ trees: [{ x: 0, y: 0, z: 0, species: 0 }], species: [oak], look: "real", scans: false });
  try {
    trees.environment.sun.set(0.3, 0.8, 0.2).normalize();
    trees.bakeShade({ x0: -40, z0: -40, width: 80, depth: 80, cell: 1 });
    const data = trees.shadeTexture.image.data as Uint8Array;
    const cells = new Map<number, number>();
    for (let k = 0; k < data.length; k += 4) cells.set(data[k], (cells.get(data[k]) ?? 0) + 1);
    // (Its box once lay on the ground as a square, every cell of it at 246.)
    const [light, count] = [...cells].filter(([v]) => v > 0 && v < 255).sort((a, b) => b[1] - a[1])[0];
    assert.ok(count < (0.02 * data.length) / 4, `${count} cells share the light ${light}/255`);
  } finally {
    trees.dispose();
  }
});

test("leafDay is part of the environment the trees are made with, left out by default", () => {
  const trees = createTrees({ trees: [{ x: 0, y: 0, z: 0, species: 0 }], species: [oak], look: "real", scans: false });
  assert.equal(trees.environment.leafDay, undefined);
  trees.dispose();
});
