// A made place's meadow as it is seen from far off (lab/places/afar.ts): where its tussocks and its flowers stand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { groundOf, planFor } from "../lab/places/made/compose.ts";
import { layValley } from "../lab/places/made/mountain.ts";

test("tussocks and flowers afar stand on the meadow: not in the water, on the path or in the air", () => {
  const plan = planFor({ seed: 11 }), ground = groundOf(plan), { tufts, heads } = layValley(plan).afar!, rows = (all: Float32Array) => Array.from({ length: all.length / 8 }, (_, k) => all.subarray(k * 8, k * 8 + 8));
  assert.ok([...tufts, ...heads].every(Number.isFinite));
  assert.ok(tufts.length / 8 > 5000 && tufts.length / 8 < 60000, `${tufts.length / 8} tussocks`);
  for (const [x, y, z] of rows(tufts)) {
    assert.ok(ground.inland(x, z) > 0 && ground.pathAt(x, z) < -1, `a tussock at ${x}, ${z}`);
    assert.ok(Math.abs(y - ground.heightAt(x, z)) < 0.25, `a tussock ${y - ground.heightAt(x, z)} m over the land`);
  }
  // (How many of its kind are plants there: past the plants' own square none, so there all its heads are drawn from afar.)
  for (const [x, , z, , plants] of rows(heads)) assert.ok(plants >= 0 && plants <= (Math.max(Math.abs(x), Math.abs(z)) < 122 ? 1 : 0));
});
