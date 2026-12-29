// Trees grown for a slope (stand.ts `slopeX`, `slopeZ`; cambium/slope.ts): on level ground nothing changes; on a hill the
// trunk leans a little down it, the crown clears it, the base stands on it all round, the ball's trunk is the drawn one, and a shape grown with its way
// down along +x is set on the ground turned as the hill falls.

import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { cookTrees, packCookedTrees, unpackCookedTrees } from "../src/index.ts";
import { stemAnswer } from "../src/cambium/slope.ts";
import { cambiumFootOf, evalStemCenter, evalStemRadiusAndGrad } from "../src/foot.ts";
import { TIER_SHAPES, woodPieces } from "../src/geometry.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { OPEN_STAND, type Stand, slopeClassOf, slopeOf } from "../src/stand.ts";
import { type GrownTree, type TreeSize } from "../src/tree.ts";
import { DEFAULT_VARIANT_OPTIONS, packTrees, planVariants, resolvePlacementTransform, type TreeInstance } from "../src/variants.ts";

const STEEP = Math.tan(Math.PI / 6);
const speciesOf = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const grow = (name: string, seed: number, stand?: Partial<Stand>, ideal = 0): GrownTree => {
  const sp = speciesOf(name), size: TreeSize = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
  return growCambiumTree(sp, size, seed, stand && { ...OPEN_STAND, ...stand }, { ideal });
};
/** The mean place of its sprays along x. */
const middle = (t: GrownTree) => t.clumps.x.slice(0, t.clumps.count).reduce((a, b) => a + b, 0) / t.clumps.count;

test("a slope is read from three degrees, held to one in one, and has three classes", () => {
  assert.equal(slopeOf(undefined), undefined);
  assert.equal(slopeOf({ ...OPEN_STAND, slopeX: 0.03, slopeZ: 0.03 }), undefined);
  assert.deepEqual(slopeOf({ slopeX: -0.3 }), [-0.3, 0]);
  assert.ok(Math.abs(Math.hypot(...slopeOf({ slopeX: 3, slopeZ: 4 })!) - 1) < 1e-12);
  assert.deepEqual([5, 12, 30].map((deg) => slopeClassOf({ slopeZ: Math.tan((deg * Math.PI) / 180) })), [0, 1, 2]);
});

test("on ground too flat to be a slope a tree is the one it always was", () => {
  assert.deepEqual(grow("Silver birch", 7, { slopeX: 0.02, slopeZ: 0 }).skeleton, grow("Silver birch", 7).skeleton);
});

test("a crown clears the hill it grows on, keeps its height, and is the same every time", () => {
  for (const [name, ideal] of [["Hawthorn", 0], ["Silver birch", 0], ["Spruce", 1]] as const) {
    const level = grow(name, 7, undefined, ideal), tree = grow(name, 7, { slopeX: -STEEP, slopeZ: 0 }, ideal), s = tree.skeleton;
    let under = 0, top = 0, was = 0;
    for (let i = 0; i < s.count; i++) {
      if (s.order[i] > 0 && s.y[i] + STEEP * s.x[i] < 0) under++;
      top = Math.max(top, s.y[i]);
    }
    for (let i = 0; i < level.skeleton.count; i++) was = Math.max(was, level.skeleton.y[i]);
    assert.equal(under, 0, `${name}: wood in the hill`);
    assert.ok(Math.abs(top / was - 1) < 0.06, `${name}: ${top.toFixed(2)} m tall, ${was.toFixed(2)} m on level ground`);
    if (name === "Hawthorn") assert.deepEqual(grow(name, 7, { slopeX: -STEEP, slopeZ: 0 }, ideal).skeleton, s);
  }
});

test("among others a tree leans out over the hill, further than one alone: from its light only", () => {
  const wood = { enclosure: 0.8, gap: 0.4 }, down = { slopeX: -STEEP, slopeZ: 0 };
  let alone = 0, among = 0;
  // (A crown of boughs that divide. Where limbs leave a leader on every side, an aspen's or a birch's, each answers for itself and the whole moves less.)
  for (const seed of [7, 8]) {
    alone += middle(grow("Beech", seed, down)) - middle(grow("Beech", seed));
    among += middle(grow("Beech", seed, { ...wood, ...down })) - middle(grow("Beech", seed, wood));
  }
  assert.ok(among > 1 && among > 2 * alone, `${(among / 2).toFixed(2)} m down the hill in a wood, ${(alone / 2).toFixed(2)} m alone`);
});

test("an aspen among others moves further down the hill than one alone, and a birch moves down it both ways", () => {
  // (A birch's limbs each answer the light for themselves, round an upright leader: among others its crown moves less than it did when it forked, and no less than this.)
  const wood = { enclosure: 0.8, gap: 0.4 }, down = { slopeX: -STEEP, slopeZ: 0 }, moves = (name: string, seed: number, stand: Partial<Stand>) => middle(grow(name, seed, { ...stand, ...down })) - middle(grow(name, seed, stand));
  let alone = 0, among = 0;
  for (const seed of [7, 8]) {
    alone += moves("Aspen", seed, {});
    among += moves("Aspen", seed, wood);
    for (const stand of [{}, wood]) assert.ok(moves("Silver birch", seed, stand) > 0.3, `a birch, seed ${seed}: ${moves("Silver birch", seed, stand).toFixed(2)} m`);
  }
  assert.ok(among > alone && alone > 0, `an aspen ${(among / 2).toFixed(2)} m in a wood, ${(alone / 2).toFixed(2)} m alone`);
});

test("low on a hill a bush's sprays and an old birch's hanging shoots end over the ground", () => {
  // (A birch's shoots stopped at a level height, and a bush's lowest sprays were laid along level ground.)
  for (const [name, height, slopeX] of [["Silver birch", 18, 0.6], ["Sea buckthorn", 4, 0.3], ["Blackthorn", 4, 0.6]] as const) for (const ideal of name === "Silver birch" ? [0, 1] : [0]) {
    const tree = growCambiumTree(speciesOf(name), { height, crownBase: 0.1 * height, crownRadius: (name === "Silver birch" ? 0.3 : 0.4) * height, trunkRadius: 0.01 * height }, 7, { ...OPEN_STAND, slopeX }, { ideal });
    const s = tree.skeleton, t = tree.cambium!.twigs;
    for (let i = 0; i < s.count; i++) assert.ok(s.order[i] === 0 || s.y[i] >= slopeX * s.x[i], `${name}: wood ${(slopeX * s.x[i] - s.y[i]).toFixed(2)} m under the hill`);
    for (let i = 0; i < t.count; i++) {
      const e = 0.9 * t.scale[i], over = t.y[i] + e * t.dy[i] - slopeX * (t.x[i] + e * t.dx[i]);
      assert.ok(over > -1e-3, `${name}: a spray ends ${(-over).toFixed(2)} m under the hill`);
      assert.ok(Math.abs(Math.hypot(t.dx[i], t.dy[i], t.dz[i]) - 1) < 1e-3 && Math.abs(t.dx[i] * t.upx[i] + t.dy[i] * t.upy[i] + t.dz[i] * t.upz[i]) < 0.02, `${name}: its way and its upper side are square`);
    }
  }
});

/** Where its trunk's middle line is at a height, along x. */
const stemAt = ({ skeleton: s }: GrownTree, y: number) => {
  let a = -1;
  for (let b = 0; b < s.count; b++) {
    if (s.order[b] !== 0) continue;
    if (a >= 0 && s.y[a] <= y && s.y[b] >= y) return s.x[a] + ((y - s.y[a]) / (s.y[b] - s.y[a])) * (s.x[b] - s.x[a]);
    a = b;
  }
  throw new Error(`no trunk at ${y} m`);
};

test("a trunk leans down the hill: more on a steeper one, a broadleaf's more than a conifer's, and never square to it", () => {
  const lean = (name: string, slopeX: number) => (Math.atan((stemAt(grow(name, 7, { slopeX, slopeZ: 0 }), 2) - stemAt(grow(name, 7), 2)) / 2) * 180) / Math.PI;
  const [birch, spruce, gentle] = [lean("Silver birch", -STEEP), lean("Spruce", -STEEP), lean("Silver birch", -Math.tan(Math.PI / 12))];
  assert.ok(birch > 4 && birch < 9, `a birch ${birch.toFixed(1)} degrees`);
  assert.ok(spruce > 2 && spruce < 0.7 * birch, `a spruce ${spruce.toFixed(1)} degrees, a birch ${birch.toFixed(1)}`);
  assert.ok(Math.abs(gentle / birch - 0.5) < 0.1, `${gentle.toFixed(1)} degrees on half the slope`);
});

test("a stem stands between upright and its light, as its two pulls are, and straight down the hill", () => {
  const turn = (follows: number, upright: number) => { const a = stemAnswer([-STEEP, 0], follows, upright); return (Math.atan2(a.x, 1) * 180) / Math.PI; };
  assert.equal(turn(0, 1), 0);
  // (With nothing to hold it up it is turned as far as its light: half the hill's 30 degrees.)
  assert.ok(Math.abs((Math.atan(stemAnswer([-STEEP, 0], 1, 0).x) * 180) / Math.PI - 15) < 1e-9);
  assert.ok(turn(0.3, 1) < turn(0.6, 1) && turn(0.6, 1) < turn(0.6, 0.6));
  const { x, z } = stemAnswer([0.3, -0.4], 0.6, 0.7);
  assert.ok(x < 0 && Math.abs(z / x + 4 / 3) < 1e-12);
  assert.deepEqual(stemAnswer([0, 0], 0.6, 0.7), { reach: 1, x: 0, z: 0 });
});

test("a trunk's base stands on the hill all round, and the ball's trunk is the drawn one", () => {
  for (const name of ["Silver birch", "Hawthorn", "Scots pine"]) {
    const tree = grow(name, 7, { slopeX: -STEEP, slopeZ: 0 }), foot = cambiumFootOf(tree, { size: tree.size, yaw: 0, mirror: 1, leanX: 0, leanZ: 0 });
    const roots = tree.skeleton.parent.slice(0, tree.skeleton.count).filter((p) => p < 0).length;
    const stem = foot.stems[0], pieces = woodPieces([tree], TIER_SHAPES[0]), P = pieces.attributes.position.array, R = pieces.attributes.aRadial.array, deep = new Array(8).fill(Infinity);
    let worst = 0;
    for (let i = 0; i < P.length / 3; i++) {
      const r = R[4 * i + 3], x = P[3 * i] + R[4 * i] * r, y = P[3 * i + 1] + R[4 * i + 1] * r, z = P[3 * i + 2] + R[4 * i + 2] * r;
      if (y > 0.5 || Math.hypot(x, z) > 2) continue;
      const [cx, cz] = evalStemCenter(stem, y), angle = Math.atan2(z - cz, x - cx), over = y + STEEP * x;
      const side = ((Math.round((angle / Math.PI) * 4) % 8) + 8) % 8;
      deep[side] = Math.min(deep[side], over);
      if (roots === 1 && y > 0 && over > 0) worst = Math.max(worst, Math.abs(evalStemRadiusAndGrad(stem, undefined, y, angle).r - Math.hypot(x - cx, z - cz)));
    }
    assert.ok(deep.every((d) => d < 0), `${name}: its base ends ${deep.map((d) => d.toFixed(2)).join(" ")} m over the ground`);
    assert.ok(worst < 0.05, `${name}: the foot is ${(1000 * worst).toFixed(0)} mm off the wood`);
  }
});

test("a foot's change with height and round it is that of its surface, on a slope too", () => {
  const tree = grow("Scots pine", 7, { slopeX: -STEEP, slopeZ: 0 });
  const stem = cambiumFootOf(tree, { size: tree.size, yaw: 0.7, mirror: -1, leanX: 0, leanZ: 0 }).stems[0], at = (h: number, a: number) => evalStemRadiusAndGrad(stem, undefined, h, a), e = 1e-5;
  assert.ok(Math.abs(Math.hypot(...stem.slope!) - STEEP) < 1e-6);
  for (let k = 0; k < 48; k++) {
    const h = 0.03 + 1.2 * ((k * 0.618) % 1), a = k * 0.7 - Math.PI, r = at(h, a);
    const up = (at(h + e, a).r - at(h - e, a).r) / (2 * e), round = (at(h, a + e).r - at(h, a - e).r) / (2 * e);
    assert.ok(Math.abs(up - r.drDh) < 1e-3 && Math.abs(round - r.drDtheta) < 1e-3, `at ${h.toFixed(2)} m, ${a.toFixed(2)}: ${r.drDh} ${up}, ${r.drDtheta} ${round}`);
  }
});

test("a tree on a hill is turned so that its shape's way down is the hill's", () => {
  const sp = speciesOf("Oak");
  for (let k = 0; k < 24; k++) {
    const a = k * 0.55, stand = { ...OPEN_STAND, slopeX: -STEEP * Math.cos(a), slopeZ: -STEEP * Math.sin(a) };
    const { yaw, mirror } = resolvePlacementTransform(sp, k * 13, 5 - k, undefined, undefined, stand);
    // (+x of its own, mirrored, then turned as `fitPoint` turns it.)
    const x = mirror * Math.cos(yaw), z = -mirror * Math.sin(yaw);
    assert.ok(Math.hypot(x - Math.cos(a), z - Math.sin(a)) < 1e-9, `way down ${a.toFixed(2)}: ${x.toFixed(3)}, ${z.toFixed(3)}`);
  }
});

test("trees on a hill get shapes grown for it, and the others keep theirs", () => {
  const oak = speciesOf("Oak"), trees: TreeInstance[] = Array.from({ length: 24 }, (_, i) => ({ x: 60 * i, y: 0, z: 0, species: 0, height: oak.height, crownRadius: oak.crownRadius, crownBase: oak.crownBase, trunkRadius: oak.trunkRadius }));
  const packed = packTrees(trees), level = planVariants(packed, [oak], DEFAULT_VARIANT_OPTIONS);
  const stands = trees.map((_, i) => (i % 3 === 0 ? { slopeX: 0, slopeZ: 0.6 } : i % 3 === 1 ? { slopeX: 0.02, slopeZ: 0 } : undefined));
  const plan = planVariants(packed, [oak], DEFAULT_VARIANT_OPTIONS, stands);
  plan.placements.forEach((p, i) => assert.equal(slopeClassOf(plan.variants[p.variant].stand), i % 3 === 0 ? 2 : 0));
  for (const v of plan.variants) if (slopeOf(v.stand)) assert.deepEqual([v.stand.slopeX! < -0.59, v.stand.slopeZ], [true, 0]);
  plan.placements.forEach((p, i) => i % 3 && assert.deepEqual([p.yaw, p.mirror], [level.placements[i].yaw, level.placements[i].mirror]));
});

test("a cooked pack keeps the slope a tree was grown for", () => {
  const birch = speciesOf("Silver birch"), trees: TreeInstance[] = [{ x: 0, y: 0, z: 0, species: 0, seed: 3, stand: { slopeX: 0.5, slopeZ: 0 } }];
  const options = { species: [birch], trees, growthModel: "cambium" as const, look: "stylized" as const };
  const cooked = unpackCookedTrees(packCookedTrees(cookTrees(options)));
  const slope = cooked.variants[0].grown.cambium!.slope!;
  assert.ok(Math.abs(slope[0] + 0.5) < 1e-6 && slope[1] === 0, `${slope}`);
});
