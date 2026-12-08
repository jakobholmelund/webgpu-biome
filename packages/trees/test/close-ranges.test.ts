import assert from "node:assert/strict";
import { test } from "node:test";
import { cardPieces, type FixedCards } from "../src/geometry.ts";
import { growSeasonalTree } from "../src/seasonal.ts";
import { ALL_SPECIES } from "../src/species.ts";

test("near draws share a card prefix and a separately bounded shoot suffix per variant", () => {
  const pine = ALL_SPECIES.find(sp => sp.name === "Stone pine")!;
  const variants = [7, 19, 23].map(seed => growSeasonalTree(pine, pine, seed));
  const card: FixedCards = { half: 0.25, fill: 1, most: 8, big: 1, bigSize: 0.7, hang: 0 };
  const close = { ...card, close: { needles: true, paired: false, length: 0.12, hang: 0 } };
  const { ranges, attributes: a, index } = cardPieces(variants, 3, 1, undefined, [close, card, close]);
  const tag = a.aOffset.array, anchor = a.aTangent.array;
  let firstIndex = 0;
  for (const [v, range] of ranges.entries()) {
    const bounds = range.close;
    assert.equal(!!bounds, v !== 1);
    const prefix = bounds?.cardIndexCount ?? range.indexCount;
    assert.equal(prefix % 3, 0);
    assert.ok(prefix > 0 && (!bounds || prefix < range.indexCount));
    assert.equal(range.firstIndex, firstIndex);
    for (let i = 0; i < range.indexCount; i++) {
      const off = 4 * (range.baseVertex + index[firstIndex + i]);
      assert.equal(tag[off + 3] < 0, i >= prefix);
      if (bounds && i >= prefix) {
        assert.ok(Math.hypot(anchor[off], anchor[off + 2]) <= bounds.radius + 1e-5);
        assert.ok(anchor[off + 1] >= bounds.minY - 1e-5 && anchor[off + 1] <= bounds.maxY + 1e-5);
      }
    }
    firstIndex += range.indexCount;
  }
  assert.equal(firstIndex, index.length);
});
