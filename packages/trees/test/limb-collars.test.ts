// How far a limb's joint stands out of the wood it leaves: a thin limb on a thick trunk has a small collar of its own, a
// trunk is drawn neither in nor out where it forks, and it narrows past a fork without a ring.
//
//   node --test test/limb-collars.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { drawnRadii, LINE_STRIDE, TIER_SHAPES, tierShapesOf, woodLines, woodPieces } from "../src/geometry.ts";
import { TREE_FOOT_HEIGHT } from "../src/grow.ts";
import { planJoinedForks } from "../src/joinedForks.ts";
import { FOOT_STRIDE, limbFeet } from "../src/limbFoot.ts";
import type { GrownTree } from "../src/tree.ts";

const LOOKS = { realistic: tierShapesOf(true)[0], drawn: TIER_SHAPES[0] };

/** A tree of these nodes: x, y, z, radius and the node each comes from; the first `trunk` of them its stem. */
function made(nodes: readonly number[][], trunk: number): GrownTree {
  const of = (k: number) => Float32Array.from(nodes, (a) => a[k]);
  const parent = Int32Array.from(nodes, (a) => a[4]);
  const along = new Float32Array(nodes.length);
  const limb = new Int32Array(nodes.length);
  nodes.forEach(([x, y, z], i) => {
    const p = parent[i];
    if (p < 0) return;
    along[i] = along[p] + Math.hypot(x - nodes[p][0], y - nodes[p][1], z - nodes[p][2]);
    limb[i] = i < trunk ? 0 : p < trunk ? i : limb[p];
  });
  const none = new Float32Array();
  return {
    size: { height: 10, crownBase: 3, crownRadius: 3, trunkRadius: 0.3 },
    skeleton: { count: nodes.length, x: of(0), y: of(1), z: of(2), radius: of(3), parent, along, limb, order: Uint8Array.from(nodes, (_, i) => (i < trunk ? 0 : 1)) },
    clumps: { count: 0, node: new Int32Array(), x: none, y: none, z: none, radius: none, depth: none, nx: none, ny: none, nz: none, tx: none, ty: none, tz: none },
    cambium: { buttLobes: [], flareH: 0.3, buttSigma: 0.3, rootFlare: 0 } as unknown as GrownTree["cambium"],
    joinedForks: true,
  };
}

/** A limb of `r` from node `p` on the upright through 0, leaning `lean` degrees out of it toward `turn`, in half-metre pieces. */
function limbOf(nodes: number[][], p: number, r: number, lean: number, turn: number): void {
  const [a, b] = [(lean * Math.PI) / 180, (turn * Math.PI) / 180];
  for (let k = 1, from = p; k <= 6; k++, from = nodes.length - 1) {
    nodes.push([0.5 * k * Math.sin(a) * Math.sin(b), nodes[p][1] + 0.5 * k * Math.cos(a), 0.5 * k * Math.sin(a) * Math.cos(b), r, from]);
  }
}

/** Where the drawn wood's surface has its corners. */
function surface(tree: GrownTree, look: (typeof LOOKS)["drawn"]): number[][] {
  const { position: P, aRadial: R } = woodPieces([tree], look).attributes;
  return Array.from({ length: P.array.length / 3 }, (_, i) => [0, 1, 2].map((x) => P.array[i * 3 + x] + R.array[i * 4 + x] * R.array[i * 4 + 3]));
}

test("a whorl of thin limbs going down stands on small collars, not on cones of bark", () => {
  // (Joined into one surface with the trunk, limbs a tenth as thick as it stood out of it by three times their own radius.)
  const nodes = Array.from({ length: 17 }, (_, k) => [0, 0.5 * k, 0, 0.5, k - 1]);
  const R = 0.5, r = 0.05, lean = 118;
  for (let q = 0; q < 5; q++) limbOf(nodes, 9, r, lean, 72 * q);
  const tree = made(nodes, 17);
  for (const [name, look] of Object.entries(LOOKS)) {
    const a = (lean * Math.PI) / 180;
    let most = 0, on = 0;
    for (const [x, y, z] of surface(tree, look)) {
      const out = Math.hypot(x, z);
      if (Math.abs(y - 4.5) > 2.5) continue;
      // (Of the nearest limb: how far off its middle line.)
      const off = Math.min(...[0, 1, 2, 3, 4].map((q) => {
        const b = (72 * q * Math.PI) / 180, d = [Math.sin(a) * Math.sin(b), Math.cos(a), Math.sin(a) * Math.cos(b)];
        const s = Math.max(0, x * d[0] + (y - 4.5) * d[1] + z * d[2]);
        return Math.hypot(x - s * d[0], y - 4.5 - s * d[1], z - s * d[2]);
      }));
      on++;
      most = Math.max(most, Math.min(out - R, off - r) / r);
    }
    assert.ok(on > 100, `${name}: ${on} corners`);
    assert.ok(most < 0.8, `${name}: bark stands ${most.toFixed(2)} limb radii out of the trunk and off the limb`);
  }
});

test("only a limb half as thick as the wood it leaves, or more, is one surface with it", () => {
  const joined = (r: number) => {
    const nodes = Array.from({ length: 17 }, (_, k) => [0, 0.5 * k, 0, 0.3, k - 1]);
    limbOf(nodes, 9, r, 50, 0);
    const tree = made(nodes, 17);
    return planJoinedForks(tree.skeleton, woodLines(tree, LOOKS.realistic)).junctions.length;
  };
  assert.deepEqual([0.05, 0.1, 0.14, 0.16, 0.25].map(joined), [0, 0, 0, 1, 1]);
});

test("a trunk runs on through a fork at its own thickness, on the side the limb is not", () => {
  // (Every arm began at the node at one thickness, 0.78 of the thickest: the trunk drew in there and stood out again in a ring.)
  const nodes = Array.from({ length: 17 }, (_, k) => [0, 0.5 * k, 0, 0.3, k - 1]);
  limbOf(nodes, 9, 0.2, 55, 0);
  const tree = made(nodes, 17);
  for (const [name, look] of Object.entries(LOOKS)) {
    const off = surface(tree, look).filter(([x, y, z]) => Math.abs(y - 4.5) < 1 && z < -0.1).map(([x, , z]) => Math.hypot(x, z) / 0.3 - 1);
    assert.ok(off.length > 40, `${name}: ${off.length} corners`);
    assert.ok(Math.max(...off.map(Math.abs)) < 0.03, `${name}: from ${Math.min(...off)} to ${Math.max(...off)} of its radius off its own round`);
  }
});

test("a trunk starts to narrow past a fork without a corner, and is as it was where it is measured", () => {
  const nodes = Array.from({ length: 6 }, (_, k) => [0, 0.5 * k, 0, 0.5, k - 1]);
  for (let k = 6; k < 17; k++) nodes.push([0, 0.5 * k, 0, 0.35, k - 1]);
  limbOf(nodes, 5, 0.3, 60, 0);
  const tree = made(nodes, 17), lines = woodLines(tree, LOOKS.realistic), rough = drawnRadii(tree.skeleton, lines.main);
  let was = 0, most = 0;
  for (let i = 1; i < 17; i++) {
    const l = lines.line[i]!;
    for (let o = 0; o < l.length; o += LINE_STRIDE) {
      const [y, r, slope] = [l[o + 1], l[o + 6], l[o + 7]];
      if (y <= TREE_FOOT_HEIGHT) assert.ok(Math.abs(r - 0.5) < 1e-6, `${r} m at ${y} m`);
      assert.ok(r <= rough[i - 1] + 0.0041, `${r} m at ${y} m, thicker than the wood is there`);
      most = Math.max(most, Math.abs(slope - was));
      was = slope;
    }
  }
  // (0.14 at the fork, which showed as a ring round the trunk.)
  assert.ok(most < 0.08, `from one ring to the next its sides lean in by ${most} more`);
});

test("no side of a limb's foot is lifted past its neighbours, up along the limb", () => {
  // (A side that comes out of the next limb late followed one that had been lifted, by as much again: it stood beside the limb as a stub.)
  const nodes = Array.from({ length: 9 }, (_, k) => [0, 0.5 * k, 0, 0.32, k - 1]);
  limbOf(nodes, 8, 0.19, 20, 0);
  const j = nodes.length, [a, b] = [(28 * Math.PI) / 180, (20 * Math.PI) / 180], r = 0.18;
  limbOf(nodes, 8, r, 28, 20);
  const tree = made(nodes, 9), look = LOOKS.realistic;
  const sides = (r: number) => Math.max(5, Math.min(look.sides[0], Math.round(60 * r)));
  const foot = limbFeet(tree, woodLines(tree, look), sides, look.sides[0]).of.get(j)!;
  const d = [Math.sin(a) * Math.sin(b), Math.cos(a), Math.sin(a) * Math.cos(b)];
  for (const { at, sides: n } of foot.rings) {
    const up = Array.from({ length: n }, (_, m) => m * FOOT_STRIDE).map((o) => [0, 1, 2].reduce((t, x) => t + (at[o + x] - (x === 1 ? 4 : 0) + at[o + 10 + x] * at[o + 13]) * d[x], 0));
    for (let m = 0; m < n; m++) {
      const over = (up[m] - Math.max(up[(m + 1) % n], up[(m + n - 1) % n])) / r;
      assert.ok(over < 0.4, `side ${m} stands ${over} limb radii over both beside it`);
    }
  }
});

/** A stem that bends a little at every piece, with a limb near its own thickness out of the middle of it. */
function bentFork(r: number, lean: number): GrownTree {
  const nodes = Array.from({ length: 33 }, (_, k) => [0.05 * Math.sin(1.9 * k), 0.25 * k, 0.05 * Math.cos(2.7 * k), 0.3 - 0.002 * k, k - 1]);
  const [x, , z] = nodes[18];
  const a = (lean * Math.PI) / 180;
  for (let k = 1, from = 18; k <= 12; k++, from = nodes.length - 1) nodes.push([x + 0.03 * Math.sin(2.3 * k), nodes[18][1] + 0.25 * k * Math.cos(a), z + 0.25 * k * Math.sin(a), r, from]);
  return made(nodes, 33);
}

test("the bark of a joined fork has no dots and no wrinkle: its light turns evenly from corner to corner", () => {
  // (How far along an arm a place was went by its nearest piece, and jumped at each bend: a row of dark dots round the stem.)
  let all = 0, off = 0;
  for (const look of Object.values(LOOKS)) for (const r of [0.17, 0.22, 0.27]) for (const lean of [35, 50, 65]) {
    const { attributes, index } = woodPieces([bentFork(r, lean)], look);
    const N = attributes.aNormal.array, W = attributes.aWood.array, n = N.length / 3, round = new Float64Array(n * 3);
    for (let k = 0; k < index.length; k += 3) for (let a = 0; a < 3; a++) for (let x = 0; x < 3; x++) round[index[k + a] * 3 + x] += N[index[k + ((a + 1) % 3)] * 3 + x] + N[index[k + ((a + 2) % 3)] * 3 + x];
    for (let i = 0; i < n; i++) {
      // (The corners a joined fork has of its own: its bark's way, and a share of it.)
      if (!(W[i * 4 + 3] < 0) || W[i * 4 + 3] % 1 === 0) continue;
      const m = [0, 1, 2].map((x) => round[i * 3 + x]);
      all++;
      if (m.reduce((t, v, x) => t + v * N[i * 3 + x], 0) < Math.cos((20 * Math.PI) / 180) * Math.hypot(...m)) off++;
    }
  }
  assert.ok(all > 3000, `${all} corners`);
  assert.ok(off / all < 0.006, `${off} of ${all} corners more than 20 degrees off those round them`);
});

test("where a trunk steps aside between two limbs its rings do not cross, in either look", () => {
  const nodes = Array.from({ length: 6 }, (_, k) => [0, 0.5 * k, 0, 0.6, k - 1]);
  nodes.push([0.12, 2.62, 0.08, 0.58, 5], [0.05, 2.8, -0.06, 0.57, 6]);
  for (let k = 8; k < 17; k++) nodes.push([0.05, 2.8 + 0.5 * (k - 7), -0.06, 0.5, k - 1]);
  const tree = made(nodes, 17);
  for (const [name, look] of Object.entries(LOOKS)) for (const l of woodLines(tree, look).line) {
    for (let o = LINE_STRIDE; l && o < l.length; o += LINE_STRIDE) {
      const [run, dot] = [Math.hypot(...[0, 1, 2].map((x) => l[o + x] - l[o - LINE_STRIDE + x])), [3, 4, 5].reduce((t, x) => t + l[o + x] * l[o - LINE_STRIDE + x], 0)];
      assert.ok(Math.acos(Math.min(1, dot)) * l[o + 6] < run + 1e-4, `${name}: two rings cross at ${l[o + 1].toFixed(2)} m`);
    }
  }
});

test("the bark a tree's growth is reviewed by is not evened out: every node's wood ends at the node", () => {
  // (Evened out, two limbs of a Stone pine no longer crossed in it, and the same seed grew another tree.)
  const tree = bentFork(0.22, 50), { x, y, z } = tree.skeleton;
  const off = (look: (typeof LOOKS)["drawn"]) => Math.max(...woodLines(tree, look).line.map((l, i) => (l ? Math.hypot(l[l.length - LINE_STRIDE] - x[i], l[l.length - LINE_STRIDE + 1] - y[i], l[l.length - LINE_STRIDE + 2] - z[i]) : 0)));
  assert.ok(off({ ...LOOKS.drawn, uneven: true }) < 1e-6);
  assert.ok(off(LOOKS.drawn) > 0.01, "and the drawn bark is");
  assert.match(readFileSync(new URL("../src/cambium/pathReview.ts", import.meta.url), "utf8"), /splitNearWoodPieces\(\[tree\], BARK(?:,|\))/);
});
