// Where a limb leaves its tree (limbFoot.ts): its foot lies on the wood it leaves and rises off it in one hollow sweep, a
// trunk that ends in its limbs closes over between them, and bark says which way it runs in a number 16 bits hold.
//
//   node --test test/limb-foot.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { scansSigOf } from "../src/cooked.ts";
import { drawnRadii, LINE_STRIDE, splitNearWoodPieces, TIER_SHAPES, tierShapesOf, type WoodLines, woodLines, woodPieces } from "../src/geometry.ts";
import { fromHalf, toHalf } from "../src/half.ts";
import { barkGrain, GRAIN_BEARINGS, GRAIN_FULL, GRAIN_TILTS } from "../src/joinedForks.ts";
import { FITTED_FROM, FOOT_STRIDE, type FootRing, limbFeet, WoodAround } from "../src/limbFoot.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";
import { variantWoodOf } from "../src/work.ts";

/** Near wood in the realistic look: the one whose limbs have feet. */
const NEAR = tierShapesOf(true)[0];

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
    cambium: {} as GrownTree["cambium"],
  };
}

/** A limb of `r` from node `p` at (0, y, 0), leaning `lean` degrees out of the upright toward `turn`, in half-metre pieces. */
function limbOf(nodes: number[][], p: number, r: number, lean: number, turn: number): void {
  const [a, b] = [(lean * Math.PI) / 180, (turn * Math.PI) / 180];
  for (let k = 1, from = p; k <= 6; k++, from = nodes.length - 1) {
    nodes.push([0.5 * k * Math.sin(a) * Math.sin(b), nodes[p][1] + 0.5 * k * Math.cos(a), 0.5 * k * Math.sin(a) * Math.cos(b), r, from]);
  }
}

const sides = (r: number) => Math.max(5, Math.min(NEAR.sides[0], Math.round(60 * r)));
const feetOf = (tree: GrownTree, wood: WoodLines) => limbFeet(tree, wood, sides, NEAR.sides[0]);
/** Where a foot's ring has its surface on side `m`. */
const at = (ring: FootRing, m: number) => [0, 1, 2].map((x) => ring.at[m * FOOT_STRIDE + x] + ring.at[m * FOOT_STRIDE + 10 + x] * ring.at[m * FOOT_STRIDE + 13]);
const sub = (a: number[], b: number[]) => a.map((v, x) => v - b[x]);
const dot = (a: number[], b: number[]) => a.reduce((t, v, x) => t + v * b[x], 0);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

test("a limb's foot lies on the wood it leaves, and rises off it in a hollow: nowhere does it stand out of the two", () => {
  const nodes = Array.from({ length: 13 }, (_, k) => [0, 0.5 * k, 0, 0.3, k - 1]);
  const limbs: number[] = [];
  for (const [node, r, lean, turn] of [[4, 0.12, 50, 0], [6, 0.05, 85, 120], [8, 0.2, 35, 240], [10, 0.035, 60, 40]]) {
    limbs.push(nodes.length);
    limbOf(nodes, node, r, lean, turn);
  }
  const tree = made(nodes, 13);
  const wood = woodLines(tree, NEAR);
  const feet = feetOf(tree, wood);
  assert.deepEqual([...feet.of.keys()].sort((a, b) => a - b), limbs);
  const trunk = new WoodAround((r) => Math.cos(Math.PI / sides(r)));
  for (let i = 1; i < 13; i++) trunk.add(wood.line[i]!, Infinity);
  for (const [j, { rings }] of feet.of) {
    const r = tree.skeleton.radius[j];
    const on = (ring: FootRing) => Array.from({ length: ring.sides }, (_, m) => trunk.distance(...(at(ring, m) as [number, number, number])));
    assert.ok(Math.max(...on(rings[0])) < 0, `limb ${j}: its edge comes ${Math.max(...on(rings[0]))} m out of the trunk`);
    for (const d of on(rings[1])) assert.ok(Math.abs(d) < 0.002, `limb ${j}: its foot starts ${d} m off the trunk`);
    let turned = 0;
    for (let m = 0; m < rings[1].sides; m++) {
      const line = rings.slice(1).map((ring) => at(ring, m)).filter((q, k, all) => !k || Math.hypot(...sub(q, all[k - 1])) > 1e-4);
      trunk.distance(...(line[0] as [number, number, number]));
      // (From along the trunk to along the limb it turns the one way, out and over: a turn back, but for the trunk's own round, is a lump.)
      const over = cross(sub(line[1], line[0]), trunk.facing);
      for (let k = 1; k + 1 < line.length; k++) {
        const on = [sub(line[k], line[k - 1]), sub(line[k + 1], line[k])];
        const [a, b] = on.map((v) => v.map((x) => x / Math.hypot(...v)));
        const turn = Math.acos(Math.min(1, dot(a, b)));
        turned = Math.max(turned, turn);
        const round = (Math.hypot(...on[0]) + Math.hypot(...on[1])) / 2 / 0.3;
        if (dot(cross(a, b), over) < 0) assert.ok(turn < 0.1 + round, `limb ${j}, side ${m}: its foot turns back by ${turn} at ring ${k}`);
      }
    }
    assert.ok(turned < 1, `limb ${j}: a corner of ${turned} in its foot`);
    // (Its last ring is the limb's own.)
    for (let m = 0; m < rings[1].sides; m++) assert.ok(Math.abs(rings.at(-1)!.at[m * FOOT_STRIDE + 13] - r) < 0.05 * r + 1e-3);
  }
});

test("a limb that leaves nearly the way its trunk goes on, and runs in it for long, stands on a foot as well", () => {
  // (The trunk in long pieces and in short ones: these end at once where the wood a foot is laid on is followed no farther,
  // and past there the limb looked clear of a trunk that goes on.)
  for (const [piece, from] of [[0.5, 4], [0.1, 20]]) {
    const n = 6 / piece + 1, nodes = Array.from({ length: n }, (_, k) => [0, piece * k, 0, 0.14, k - 1]);
    limbOf(nodes, from, 0.08, 9, 0);
    const tree = made(nodes, n), foot = feetOf(tree, woodLines(tree, NEAR)).of.get(n), clear = foot && foot.along - tree.skeleton.along[from];
    assert.ok(clear && clear > 1.2, `pieces of ${piece} m: it comes clear of the trunk ${clear} m on`);
  }
});

test("a trunk that ends in its limbs opens into them: none stands out under its top, and it closes over between them", () => {
  const nodes = Array.from({ length: 7 }, (_, k) => [0, 0.5 * k, 0, 0.42, k - 1]);
  for (let q = 0; q < 6; q++) limbOf(nodes, 6, 0.17, 38 + 4 * (q % 2), 60 * q);
  const tree = made(nodes, 7);
  const wood = woodLines(tree, NEAR);
  assert.equal(wood.main[6], -1, "one of six like limbs is drawn as the trunk going on");
  const tip = wood.tips!.get(6)!;
  const radii = Array.from({ length: tip.length / LINE_STRIDE }, (_, q) => tip[q * LINE_STRIDE + 6]);
  assert.ok(radii.every((r, q) => !q || r < radii[q - 1]) && radii.at(-1)! < 0.1 * 0.42, `it closes to ${radii.at(-1)} m`);
  const feet = feetOf(tree, wood);
  assert.equal(feet.of.size, 6);
  for (const [j, { rings }] of feet.of) {
    const line = wood.line[j]!;
    assert.ok(Math.hypot(line[0], line[2]) + line[6] <= 0.42 + 1e-6, `limb ${j} starts outside the trunk`);
    for (const ring of rings) {
      for (let m = 0; m < ring.sides; m++) {
        const [x, y, z] = at(ring, m);
        // (The trunk's own side, and out from it over the top with the limbs, which lean out by 38 degrees and more.)
        const most = 0.42 + Math.max(0, y - (3 - 1.2 * 0.42)) * 0.9 + 0.012;
        assert.ok(Math.hypot(x, z) <= most, `limb ${j}: its foot stands ${Math.hypot(x, z) - 0.42} m out of the trunk at ${y} m`);
      }
    }
  }
});

test("the way bark runs over a fork, and how much of it, come through as 16-bit numbers", () => {
  const cos = Math.cos(0.6 * (Math.PI / GRAIN_TILTS + Math.PI / GRAIN_BEARINGS));
  for (let k = 0; k < 2000; k++) {
    const y = 1 - (2 * (k + 0.5)) / 2000;
    const a = k * 2.399963;
    const way = [Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a)];
    for (const share of [0, 0.1, 0.5, 0.9, 1]) {
      const held = -fromHalf(toHalf(-(barkGrain(way[0], way[1], way[2]) + GRAIN_FULL * share)));
      const code = Math.floor(held) - 1;
      const [yaw, tilt] = [((code % GRAIN_BEARINGS) * 2 * Math.PI) / GRAIN_BEARINGS, (Math.floor(code / GRAIN_BEARINGS) * Math.PI) / GRAIN_TILTS];
      const told = [Math.sin(tilt) * Math.cos(yaw), Math.cos(tilt), Math.sin(tilt) * Math.sin(yaw)];
      assert.ok(dot(way, told) > cos, `${way} is told as ${told}`);
      assert.ok(Math.abs((held - Math.floor(held)) / GRAIN_FULL - share) <= 0.18, `a share of ${share} is told as ${(held - Math.floor(held)) / GRAIN_FULL}`);
    }
  }
});

test("every thick limb of a grown tree stands on a foot, and its wood is drawn where and as thick as it grew", () => {
  for (const [name, seed] of [["Hornbeam", 7], ["Oak", 3], ["Rowan", 5]] as const) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const k = 0.55;
    const tree = growCambiumTree(sp, { height: sp.height * k, crownRadius: sp.crownRadius * k, crownBase: sp.crownBase * k, trunkRadius: sp.trunkRadius * k }, seed);
    const sk = tree.skeleton;
    const wood = woodLines(tree, NEAR);
    // (Feet are laid on round wood: none of it is drawn oval under a fork.)
    assert.equal(wood.forkRings, undefined);
    // (As thick as it grew, but past a fork, where it narrows no faster than wood does.)
    const thick = drawnRadii(sk, wood.main);
    const feet = feetOf(tree, wood);
    const limbs = Array.from({ length: sk.count }, (_, i) => i).filter((i) => sk.parent[i] >= 0 && sk.radius[i] >= FITTED_FROM && wood.line[i] && wood.main[sk.parent[i]] !== i && tree.nodeState?.[i] !== 2);
    assert.ok(limbs.length >= 5, `${name}: ${limbs.length} thick limbs`);
    assert.deepEqual(limbs.filter((i) => !feet.of.has(i)), [], `${name}: limbs with no foot`);
    for (let i = 1; i < sk.count; i++) {
      const line = wood.line[i];
      if (!line || sk.radius[i] < 0.05 || sk.parent[i] < 0 || wood.tips?.has(i)) continue;
      const o = line.length - LINE_STRIDE;
      assert.ok(line[o + 6] < thick[i] + 0.005, `${name}: node ${i} is ${thick[i]} m thick and drawn ${line[o + 6]}`);
      const off = Math.hypot(line[o] - sk.x[i], line[o + 1] - sk.y[i], line[o + 2] - sk.z[i]);
      assert.ok(off < 0.03 + 0.25 * sk.radius[i], `${name}: node ${i} is drawn ${off} m from where it grew`);
    }
    const mesh = woodPieces([tree], NEAR, false);
    for (const [key, a] of Object.entries(mesh.attributes)) assert.ok(a.array.every(Number.isFinite), `${name}: ${key} holds a number that is none`);
  }
});

test("the drawn looks keep the collar their bark is painted for, but not where a trunk ends in its limbs: those start inside it", () => {
  assert.equal(tierShapesOf(false), TIER_SHAPES);
  const nodes = Array.from({ length: 7 }, (_, k) => [0, 0.5 * k, 0, 0.42, k - 1]);
  for (let q = 0; q < 6; q++) limbOf(nodes, 6, 0.17, 38 + 4 * (q % 2), 60 * q);
  const side = nodes.length;
  limbOf(nodes, 3, 0.1, 60, 30);
  const tree = made(nodes, 7);
  const [drawn, real] = [TIER_SHAPES[0], NEAR].map((shape) => woodLines(tree, shape));
  assert.ok(drawn.main[6] > 6 && !drawn.tips && real.main[6] < 0, "one of the limbs is the trunk going on in the drawn looks alone");
  const rings = (wood: WoodLines, i: number) => Array.from({ length: wood.line[i]!.length / LINE_STRIDE }, (_, k) => [...wood.line[i]!.subarray(k * LINE_STRIDE, (k + 1) * LINE_STRIDE)]);
  const swell = (wood: WoodLines, i: number) => Math.max(...rings(wood, i).map((a) => a[6])) / tree.skeleton.radius[i];
  assert.ok(swell(drawn, side) > 1.3 && swell(real, side) < 1.001, `the limb on its side swells ${swell(drawn, side)} times, and ${swell(real, side)} on its foot`);
  // (Under its end none comes out of the trunk's sides: that was the lumps.)
  for (let i = 7; i < side; i += 6) {
    if (i === drawn.main[6]) continue;
    assert.ok(swell(drawn, i) < 1.001, `limb ${i} swells ${swell(drawn, i)} times`);
    for (const [x, y, z, dx, dy, dz, r] of rings(drawn, i)) {
      const out = Math.hypot(x, z) + (r * dy) / Math.hypot(dx, dy, dz);
      if (y - r * Math.hypot(dx, dz) < 3) assert.ok(out < 0.42 * 1.12, `limb ${i} is ${out} m out at ${y} m, where the trunk is 0.42`);
    }
  }
  // (Built in a worker as on the page.)
  const plain = { ...tree, singleStem: true };
  const wood = [false, true].map((look) => {
    const { upper } = variantWoodOf(plain, { v: 0, ownRoots: false, real: look });
    assert.deepEqual(upper.attributes.position.array, splitNearWoodPieces([plain], tierShapesOf(look)[0], false).upper.attributes.position.array);
    return upper.attributes.position.array;
  });
  assert.notDeepEqual(wood[0], wood[1]);
  // (A pack's older meshes of such wood are built again, whatever the look.)
  for (const look of ["stylized", "painterly", "sculpted"] as const) {
    assert.equal(scansSigOf(undefined, look, "cambium"), `${look}:wood-2`);
    assert.equal(scansSigOf(undefined, look, "classic"), look);
  }
  assert.ok(JSON.parse(scansSigOf({}, "real", "cambium")).wood >= 2);
});

test("a great limb's foot lies on its stem as that is drawn, ribbed under the limb: the rib does not cover it", () => {
  const nodes: number[][] = [[0, 0, 0, 0.55, -1]];
  for (let k = 1; k < 13; k++) nodes.push([0, 0.5 * k, 0, 0.55 - 0.02 * k, k - 1]);
  const limbs: number[] = [];
  for (const [node, r, lean, turn] of [[5, 0.24, 55, 0], [7, 0.2, 60, 200]]) {
    limbs.push(nodes.length);
    limbOf(nodes, node, r, lean, turn);
  }
  const tree = made(nodes, 13);
  tree.cambium = { ...tree.cambium, rootFlare: 0.2, flareH: 0.3, buttSigma: 0.3, buttLobes: [] } as unknown as GrownTree["cambium"];
  const { attributes, index, vertexNodes } = woodPieces([tree], NEAR);
  const [P, R, W] = [attributes.position, attributes.aRadial, attributes.aWood].map((a) => a.array);
  const on = (i: number) => [0, 1, 2].map((x) => P[i * 3 + x] + R[i * 4 + x] * R[i * 4 + 3]);
  const stem: number[][][] = [];
  for (let t = 0; t < index!.length; t += 3) {
    const corners = [index![t], index![t + 1], index![t + 2]];
    if (corners.every((i) => vertexNodes![i] < 13 && W[i * 4 + 3] >= 0)) stem.push(corners.map(on));
  }
  /** How far out the stem's own mesh is from its middle, toward `to` at that height. */
  const reach = (to: number[]): number => {
    const l = Math.hypot(to[0], to[2]), d = [to[0] / l, 0, to[2] / l], o = [0, to[1], 0];
    let far = -1;
    for (const [a, b, c] of stem) {
      const [e, f] = [sub(b, a), sub(c, a)], p = cross(d, f), det = dot(e, p);
      if (Math.abs(det) < 1e-12) continue;
      const q = sub(o, a), u = dot(q, p) / det, s = cross(q, e), v = dot(d, s) / det;
      if (u >= 0 && v >= 0 && u + v <= 1) far = Math.max(far, dot(f, s) / det);
    }
    return far;
  };
  for (const j of limbs) {
    // (A foot's points say so in their bark's last number.)
    const foot = [...vertexNodes!.keys()].filter((i) => vertexNodes![i] >= j && vertexNodes![i] < j + 6 && W[i * 4 + 3] < 0);
    assert.ok(foot.length > 0, `limb ${j} has no foot`);
    const deep = foot.map((i) => reach(on(i)) - Math.hypot(on(i)[0], on(i)[2]));
    // (Seven rings: one under the stem on purpose, then its edge, the two a point about.)
    assert.equal(foot.length % 7, 0);
    const edge = deep.slice(0, (2 * foot.length) / 7).filter((_, k) => k % 2);
    assert.ok(Math.max(...edge) < 0.03, `limb ${j}: its foot's edge is ${Math.max(...edge).toFixed(3)} m inside the stem`);
    assert.ok(Math.min(...edge) > -0.03, `limb ${j}: its foot's edge stands ${(-Math.min(...edge)).toFixed(3)} m off the stem`);
  }
});
