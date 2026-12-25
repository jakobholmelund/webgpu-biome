// The lab's grove (lab/grove/layout.ts): where its trees stand. It is planted by rule, so a change to the ground, the
// pond or the path can put a trunk where nobody wants one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SHAPES, SIDE, SPECIES, heightAt, pathAt, plant, shore } from "../lab/grove/layout.ts";

const stand = plant();

test("the grove's trees stand on dry ground, off the path, inside the drawn ground", () => {
  assert.ok(stand.length > 400, `${stand.length} trees`);
  for (const t of stand) {
    const what = `${SHAPES[t.shape].id} at ${t.x.toFixed(1)}, ${t.z.toFixed(1)}`;
    assert.ok(shore(t.x, t.z) > 1.05 && heightAt(t.x, t.z) > 0.2, `${what} stands in the pond`);
    assert.ok(pathAt(t.x, t.z) < -SHAPES[t.shape].trunkRadius * t.scale, `${what} stands on the path`);
    assert.ok(Math.max(Math.abs(t.x), Math.abs(t.z)) < SIDE / 2, `${what} stands past the edge`);
  }
});

test("no two of its trunks run into each other, and it is planted the same way each time", () => {
  for (const [i, a] of stand.entries()) for (const b of stand.slice(i + 1)) {
    const gap = Math.hypot(a.x - b.x, a.z - b.z) - SHAPES[a.shape].trunkRadius * a.scale - SHAPES[b.shape].trunkRadius * b.scale;
    assert.ok(gap > 0.5, `${SHAPES[a.shape].id} and ${SHAPES[b.shape].id} at ${a.x.toFixed(1)}, ${a.z.toFixed(1)}`);
  }
  assert.deepEqual(plant(), stand);
});

test("every shape is of a species it names, and has a seed of its own within it", () => {
  assert.ok(SHAPES.every((s) => SPECIES[s.species] !== undefined));
  assert.equal(new Set(SHAPES.map((s) => `${s.species}/${s.seed}`)).size, SHAPES.length);
});
