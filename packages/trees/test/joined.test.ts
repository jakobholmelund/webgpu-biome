// A variant's pieces built alone, in a worker (work.ts), and laid after the others' (`joinPieces`), are the
// pieces one build of every variant makes, number for number: what lets the page hand its wood to workers.
//
//   node --test test/joined.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Pieces, TIER_SHAPES, aloneAt, joinPieces, splitNearWoodPieces, woodPieces } from "../src/geometry.ts";
import { growTree } from "../src/grow.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { type GrownTree } from "../src/tree.ts";

/** A broadleaf, a conifer, a palm and a shrub, two seeds each: every kind of wood a builder lays. */
function variants(): GrownTree[] {
  const kinds = ["broadleaf", "conifer", "palm", "shrub"].map((a) => ALL_SPECIES.find((s) => s.architecture === a)!);
  return kinds.flatMap((sp) => [1, 2].map((seed) => growTree(sp, { height: sp.height * 0.8, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed)));
}

function same(a: Pieces, b: Pieces, what: string): void {
  assert.deepEqual(Object.keys(a.attributes), Object.keys(b.attributes), what);
  for (const k of Object.keys(a.attributes)) assert.deepEqual(a.attributes[k], b.attributes[k], `${what} ${k}`);
  assert.deepEqual(a.index, b.index, `${what} index`);
  assert.deepEqual(a.ranges, b.ranges, `${what} ranges`);
  assert.deepEqual(a.vertexNodes, b.vertexNodes, `${what} vertexNodes`);
}

test("the wood built a variant at a time and joined is the wood built at once", () => {
  const grown = variants();
  for (const own of [true, false]) {
    const whole = splitNearWoodPieces(grown, TIER_SHAPES[0], own);
    const apart = grown.map((g, v) => splitNearWoodPieces(aloneAt(g, v), TIER_SHAPES[0], own));
    for (const part of ["upper", "footClose", "footFar"] as const) same(joinPieces(apart.map((a) => a[part])), whole[part], `near ${part} (own roots ${own})`);
    for (const t of [1, 2]) same(joinPieces(grown.map((g, v) => woodPieces(aloneAt(g, v), TIER_SHAPES[t], own, false))), woodPieces(grown, TIER_SHAPES[t], own, false), `tier ${t} (own roots ${own})`);
  }
});
