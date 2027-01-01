// The stones of a made place as they are drawn (lab/places/stones.ts): one tower of slabs at most, told by what one sees,
// and none that changes because another was taken away.

import assert from "node:assert/strict";
import { test } from "node:test";
import { bedOf, bouldersOf, compose, groundOf } from "../lab/places/made/compose.ts";
import { dressed, putStones } from "../lab/places/stones.ts";

const dealt = Array.from({ length: 24 }, (_, i) => compose({ seed: i + 1 }));

test("of the towers of slabs that were strewn one stands in a place, and without it no other becomes one", () => {
  let towers = 0;
  for (const p of dealt) {
    const ground = groundOf(p), all = bouldersOf(p, ground), stacks = all.filter((s) => s.kind === "stack");
    assert.ok(stacks.length <= 1, `seed ${p.seed} has ${stacks.length} towers`);
    if (!stacks.length) continue;
    towers++;
    const left = bouldersOf({ ...p, taken: [stacks[0].name] }, ground);
    assert.deepEqual(left, all.filter((s) => s !== stacks[0]), `seed ${p.seed}: the others stay as they were`);
  }
  assert.ok(towers > 3, `only ${towers} of 24 places have a tower`);
});

test("a stone asked for by its shape is drawn as that shape, however many there are", () => {
  const p = dealt[6], bed = bedOf(p, groundOf(p)), nameOf = (s: { asset: unknown }) => (s.asset as { name: string }).name, stones = [0, 6, 12].map((x) => ({ x, z: 60, scale: 1, kind: "stack" as const }));
  const placed = putStones(stones, 1), own = placed.filter((s) => stones.some((t) => t.x === s.x && t.z === s.z));
  assert.deepEqual(own.map(nameOf), ["limestoneStack", "limestoneStack", "limestoneStack"]);
  assert.deepEqual(dressed({ ...bed, stones }, null, own, () => 0), own);
  assert.ok(dressed(bed, null, own, () => 0).every((s) => nameOf(s) !== "limestoneStack"), "strewn ones are boulders");
});
