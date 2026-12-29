// A Cambium tree's wood at middle distance is made light (geometry.ts `TierShape.lean`): fewer rings, thin limbs as
// ribbons. Held here to what that may not cost: every branch is still there, no side of it further from where all its
// rings put it than the setting says, and no other tier's and no other grower's wood is any different for it.
//
//   node --test test/lean-wood.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { createTrees } from "../src/engine.ts";
import { type Pieces, TIER_SHAPES, type TierShape, leanRings, woodLines, woodPieces } from "../src/geometry.ts";
import { growTree } from "../src/grow.ts";
import { growCambiumTree } from "../src/cambium.ts";
import { decodeCambiumDna, encodeCambiumDna } from "../src/cambium/dna.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { type GrownTree } from "../src/tree.ts";

const MID = TIER_SHAPES[1];
const LEAN = MID.lean!;
/** The middle tier with every ring drawn. */
const FULL: TierShape = { ...MID, lean: undefined };
const named = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
/** A young one, half its species' size or less: grown in a second or so. */
const sizeOf = (sp: (typeof ALL_SPECIES)[number]) => {
  const k = Math.min(0.5, 9 / sp.height);
  return { height: sp.height * k, crownRadius: sp.crownRadius * k, crownBase: sp.crownBase * k, trunkRadius: sp.trunkRadius * k };
};

type Ring = Parameters<typeof leanRings>[0][number];
const ring = (x: number, y: number, r: number, more: Partial<Ring> = {}): Ring => ({ c: [x, y, 0], r, along: y, breakBefore: false, dead: false, ...more });

/** How far the wood drawn with only the rings kept strays, at a ring left out: its centre line and its radius together. */
function strayOf(rings: readonly Ring[], kept: readonly Ring[]): number {
  let worst = 0;
  for (let k = 0; k + 1 < kept.length; k++) {
    const a = kept[k];
    const b = kept[k + 1];
    const d = [0, 1, 2].map((j) => b.c[j] - a.c[j]);
    const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    for (let i = rings.indexOf(a) + 1; i < rings.indexOf(b); i++) {
      const t = Math.min(1, Math.max(0, d.reduce((s, x, j) => s + x * (rings[i].c[j] - a.c[j]), 0) / l2));
      worst = Math.max(worst, Math.hypot(...d.map((x, j) => rings[i].c[j] - a.c[j] - x * t)) + Math.abs(rings[i].r - a.r - (b.r - a.r) * t));
    }
  }
  return worst;
}

test("a limb keeps its two ends, and only the rings it bends or tapers at", () => {
  const straight = Array.from({ length: 41 }, (_, i) => ring(0, i * 0.1, 0.2 - i * 0.004));
  assert.deepEqual(leanRings(straight, 0.01, 10), [straight[0], straight[40]]);
  // (No piece longer than asked for, or it would not bend in the wind.)
  assert.deepEqual(leanRings(straight, 0.01, 1).map((r) => straight.indexOf(r)), [0, 10, 20, 30, 40]);
  for (const stray of [0.005, 0.02, 0.08]) {
    const bent = Array.from({ length: 200 }, (_, i) => ring(Math.sin(i / 14) * 0.6, i * 0.05, 0.1 + 0.05 * Math.cos(i / 9)));
    const kept = leanRings(bent, stray, 5);
    assert.ok(kept[0] === bent[0] && kept.at(-1) === bent[199]);
    assert.ok(kept.length < 100, `${kept.length} of 200 rings kept`);
    assert.ok(strayOf(bent, kept) <= stray + 1e-12, `${strayOf(bent, kept)} m astray, ${stray} m allowed`);
  }
  for (const n of [0, 1, 2]) assert.deepEqual(leanRings(straight.slice(0, n), 1, 100), straight.slice(0, n));
});

test("a break in a limb and the place it turns dead keep the rings on both their sides", () => {
  const rings = Array.from({ length: 30 }, (_, i) => ring(0, i, 0.1, { breakBefore: i === 11, dead: i >= 20 }));
  assert.deepEqual(leanRings(rings, 1, 100).map((r) => rings.indexOf(r)), [0, 10, 11, 19, 20, 29]);
});

/** The centres of a mesh's rings, and the straight pieces between them (its triangles' edges from one ring to another). */
function centreLines(p: Pieces): { points: number[][]; lines: [number[], number[]][] } {
  const P = p.attributes.position.array;
  const at = (v: number) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
  const seen = new Set<string>();
  const lines: [number[], number[]][] = [];
  for (let i = 0; i < p.index.length; i += 3) {
    for (const [u, v] of [[0, 1], [1, 2], [2, 0]]) {
      const a = at(p.index[i + u]);
      const b = at(p.index[i + v]);
      const key = [a, b].map(String).sort().join("|");
      if (String(a) === String(b) || seen.has(key)) continue;
      seen.add(key);
      lines.push([a, b]);
    }
  }
  return { points: [...new Map(Array.from({ length: P.length / 3 }, (_, v) => [String(at(v)), at(v)])).values()], lines };
}

for (const name of ["Oak", "Silver birch", "Spruce", "Shrub"]) {
  test(`${name}: thinned, it has every branch it had, where it was, for less than half the triangles`, () => {
    const sp = named(name);
    const g = growCambiumTree(sp, sizeOf(sp), 7);
    const full = woodPieces([g], FULL, false, false);
    const lean = woodPieces([g], MID, false, false);
    const { lines } = centreLines(lean);
    let worst = 0;
    for (const x of centreLines(full).points) {
      let best = Infinity;
      for (const [a, b] of lines) {
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const t = Math.min(1, Math.max(0, ((x[0] - a[0]) * d[0] + (x[1] - a[1]) * d[1] + (x[2] - a[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
        best = Math.min(best, Math.hypot(x[0] - a[0] - d[0] * t, x[1] - a[1] - d[1] * t, x[2] - a[2] - d[2] * t));
      }
      worst = Math.max(worst, best);
    }
    const share = lean.index.length / full.index.length;
    console.log(`lean ${name}: ${full.index.length / 3} triangles, thinned ${lean.index.length / 3} (${(100 * share).toFixed(0)} %); its centre line ${((1000 * worst) / g.size.height).toFixed(2)} thousandths of its height astray at most`);
    assert.ok(worst <= LEAN.stray * g.size.height * 1.001 + 1e-5, `a branch ${worst} m from where it was`);
    assert.ok(share < 0.5, `${(100 * share).toFixed(0)} % of the triangles left`);
    // (And drawn whole near, as before: the near shape has nothing of this.)
    assert.equal(TIER_SHAPES[0].lean, undefined);
  });
}

test("no branch is seen to end in the open: where its thin end is left off, it goes on until it is among leaves", () => {
  /** Of the wood drawn at middle distance, the live ends further from every spray than its leaves reach. */
  const open = (g: GrownTree, sprays: NonNullable<GrownTree["grafts"]>) => {
    const sk = g.skeleton;
    const { line } = woodLines(g, MID);
    const goesOn = new Set(line.flatMap((l, i) => (l ? [sk.parent[i]] : [])));
    let ends = 0;
    let bare = 0;
    line.forEach((l, i) => {
      if (!l || goesOn.has(i) || g.nodeState?.[i] === 2) return;
      ends++;
      let near = Infinity;
      for (let k = 0; k < sprays.count; k++) {
        const x = [sk.x[i] - sprays.x[k], sk.y[i] - sprays.y[k], sk.z[i] - sprays.z[k]];
        const d = [sprays.dx[k], sprays.dy[k], sprays.dz[k]];
        const f = Math.min(sprays.scale[k], Math.max(0, x[0] * d[0] + x[1] * d[1] + x[2] * d[2]));
        near = Math.min(near, Math.hypot(x[0] - f * d[0], x[1] - f * d[1], x[2] - f * d[2]));
      }
      if (near > 0.15 + 0.005 * g.size.height + 1e-6) bare++;
    });
    return { ends, bare };
  };
  for (const name of ["Eucalyptus", "Oak"]) {
    const sp = named(name);
    const g = growCambiumTree(sp, sizeOf(sp), 7);
    // (Without its sprays to go by, it is drawn as far as its size alone says.)
    const blind = { ...g, grafts: undefined };
    const [was, is] = [open(blind, g.grafts!), open(g, g.grafts!)];
    const [less, more] = [blind, g].map((x) => woodPieces([x], MID, false, false).index.length / 3);
    console.log(`open ends ${name}: ${was.bare} of ${was.ends} by its size alone, ${is.bare} now, for ${more - less} triangles over ${less}`);
    assert.ok(was.bare > 0);
    assert.equal(is.bare, 0);
    assert.ok(more < less * 1.25);
  }
});

test("another grower's tree and a palm are drawn at middle distance with every ring, as tubes", () => {
  const others: GrownTree[] = ["Oak", "Spruce", ALL_SPECIES.find((s) => s.architecture === "palm")!.name].map((n) => growTree(named(n), sizeOf(named(n)), 3));
  for (const g of others) {
    const a = woodPieces([g], MID, true, false);
    const b = woodPieces([g], FULL, true, false);
    assert.deepEqual(a.index, b.index);
    for (const k of Object.keys(a.attributes)) assert.deepEqual(a.attributes[k], b.attributes[k], k);
  }
});

test("ribbons at middle distance are drawn from both sides: any set with a Cambium tree in it, planned crown or none", () => {
  const shrub = named("Shrub"), unplanned = { ...shrub, dna: encodeCambiumDna({ ...decodeCambiumDna(shrub.dna!), scaffoldPlanForks: 0, scaffoldPlanBoughs: 0, stoolShoots: 0 }) };
  const sides = (species: (typeof ALL_SPECIES)[number], growthModel?: "cambium") => {
    const made = createTrees({ trees: [{ x: 0, y: 0, z: 0, species: 0, ...sizeOf(species) }], species: [species], variants: { mostShapes: 1 }, scans: false, ...(growthModel ? { growthModel } : {}) });
    const g = made.grown[0];
    let side: number | undefined;
    made.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m?.name === "trees-wood-1") side = m.side;
    });
    made.dispose();
    return { side, planned: !!g.cambium?.scaffold, cambium: !!g.cambium };
  };
  assert.deepEqual(sides(shrub, "cambium"), { side: THREE.DoubleSide, planned: true, cambium: true });
  assert.deepEqual(sides(unplanned, "cambium"), { side: THREE.DoubleSide, planned: false, cambium: true });
  assert.deepEqual(sides(shrub), { side: THREE.FrontSide, planned: false, cambium: false });
});
