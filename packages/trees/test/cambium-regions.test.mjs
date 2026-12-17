import test from "node:test";
import assert from "node:assert/strict";
import { bounds } from "../tools/benchmark/masks.mjs";
import { regionalBranching } from "../tools/benchmark/regions.mjs";

function stem(diameter, scale = 1, shift = 0) {
  const w = 80 * scale, a = new Uint8Array(w * 620 * scale);
  for (let y = 10 * scale; y < 610 * scale; y++) {
    const first = y*w + (20 + shift)*scale;
    a.fill(1, first, first + diameter*scale);
  }
  return regionalBranching(a, w, bounds(a, w));
}

test("a straight stem has unit local slope, independent of placement and resolution", () => {
  const r = stem(9);
  assert.deepEqual(stem(9, 2, 20), r);
  for (const band of r) {
    assert.equal(band.cells.length, 15);
    for (const [i, tile] of band.cells.entries()) {
      if (i % 5 === 2) assert.ok(Math.abs(tile.slope - 1) < .09);
      else assert.deepEqual(tile, { boxes: 0, pixels: 0, slope: null });
    }
  }
});

test("apparent width thresholds use the mask before thinning", () => {
  const counts = width => stem(width).map(b => b.cells[7].pixels);
  assert.deepEqual(counts(1), [156, 0, 0]);
  assert.deepEqual(counts(5), [156, 156, 0]);
  assert.deepEqual(counts(9), [156, 156, 156]);
});

test("an unmeasurable, clipped or unanchored view has no branch profile", () => {
  const blank = new Uint8Array(600*40);
  assert.equal(regionalBranching(blank, 40, null), null);
  const box = { height: 500, width: 20, x0: 10, y0: 10 };
  assert.equal(regionalBranching(blank, 40, box), null);
  blank.fill(1);
  assert.equal(regionalBranching(blank, 40, { ...box, clipped: true }), null);
  assert.equal(regionalBranching(blank, 40, { ...box, height: 50 }), null);
});
