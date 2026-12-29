// How a Cambium tree divides between its main limbs and its leaves (src/cambium/ramify.ts), held to what winter
// photographs of bare trees show: branches leave leaning the way their limb grows, no limb folds back on itself, and
// joints lie all along the wood, not many in one spot. The tree as it grew stands beside it, so that what the step
// must leave alone (the stem, the leaves, a spruce's boughs, a birch's strands) is held to it.
//
//   node --test test/cambium-ramify.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { cambiumTreeAsGrown, growCambiumTree, leafReachAndBase } from "../src/cambium.ts";
import { ramify } from "../src/cambium/ramify.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

const SEED = 7;
const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const sizeOf = (name: string) => {
  const { height, crownRadius, crownBase, trunkRadius } = species(name);
  return { height, crownRadius, crownBase, trunkRadius };
};
/** A tree as it grew, and with its wood laid. (Grown once: that is most of the time a tree takes.) */
const made = new Map<string, { grown: GrownTree; laid: GrownTree }>();
function both(name: string, ideal = 0): { grown: GrownTree; laid: GrownTree } {
  const key = `${name} ${ideal}`;
  if (!made.has(key)) {
    const { tree, dna } = cambiumTreeAsGrown(species(name), sizeOf(name), SEED, undefined, { ideal });
    made.set(key, { grown: tree, laid: ramify(tree, dna, SEED) });
  }
  return made.get(key)!;
}
const grown = (name: string) => both(name).grown, laid = (name: string) => both(name).laid;

type Vec = [number, number, number];
const deg = (a: Vec, b: Vec): number =>
  (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1)))) * 180) / Math.PI;

/** What each node bears, what goes on from it, and the ways between nodes. */
function wood(t: GrownTree) {
  const s = t.skeleton, n = s.count, bears = new Float64Array(n), kids: number[][] = Array.from({ length: n }, () => []);
  for (const j of t.cambium!.twigs.nodeIndex) bears[j]++;
  for (let i = n - 1; i >= 0; i--) {
    if (s.parent[i] < 0) continue;
    bears[s.parent[i]] += bears[i];
    kids[s.parent[i]].push(i);
  }
  const main = kids.map((l) => l.reduce((a, b) => (a < 0 || s.radius[b] > s.radius[a] ? b : a), -1));
  const way = (a: number, b: number): Vec => [s.x[b] - s.x[a], s.y[b] - s.y[a], s.z[b] - s.z[a]];
  return { s, bears, kids, main, way };
}

/** Of the side branches, the share that leaves back past the level across their limb; and of the limbs' nodes, the share with a corner over 50 degrees. */
function habit(t: GrownTree) {
  const { s, kids, main, way } = wood(t);
  let sides = 0, back = 0, corners = 0;
  for (let i = 0; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || s.order[i] === 0) continue;
    for (const c of kids[i]) {
      const turn = deg(way(p, i), way(i, c));
      if (c === main[i]) corners += turn > 50 ? 1 : 0;
      else {
        sides++;
        back += turn > 90 ? 1 : 0;
      }
    }
  }
  return { sides, back: back / Math.max(1, sides), corners: corners / s.count };
}

/**
 * How many times a limb over `least` (of the tree's height) in radius turns by more than `most` degrees: the way over
 * `reach` metres to a place, for its radius there, against the way over as much from it.
 */
function turns(t: GrownTree, least: number, reach: (radius: number) => number, most: number): number {
  const { s, main, way } = wood(t), at: number[] = [];
  const walk = (i: number, reach: number, next: (i: number) => number): number => {
    let j = i;
    for (let L = 0; L < reach; ) {
      const k = next(j);
      if (k < 0) return L > 0.4 * reach ? j : -1;
      L += Math.hypot(...way(j, k));
      j = k;
    }
    return j;
  };
  for (let i = 0; i < s.count; i++) {
    if (s.order[i] === 0 || s.radius[i] < least * t.size.height) continue;
    const over = reach(s.radius[i]), b = walk(i, over, (j) => main[j]);
    const a = walk(i, over, (j) => (s.parent[j] >= 0 && s.order[s.parent[j]] > 0 && main[s.parent[j]] === j ? s.parent[j] : -1));
    if (a >= 0 && b >= 0 && deg(way(a, i), way(i, b)) > most && at.every((j) => Math.hypot(...way(i, j)) > over)) at.push(i);
  }
  return at.length;
}
/** Folds: turns within a few steps, a twentieth of the tree's height either way. Elbows: turns of thick wood, within two of its own thicknesses either way. */
const folds = (t: GrownTree, most: number): number => turns(t, 0.0015, () => Math.min(1.2, 0.05 * t.size.height), most);
const elbows = (t: GrownTree, most: number): number => turns(t, 0.007, (radius) => 4 * radius, most);

/** Where a branch, along its limb or off it, heads more than 100 degrees away from the way its limb came, both over 13 % of the tree's height. */
function swings(t: GrownTree): number {
  const { s, kids, main, way } = wood(t), H = t.size.height, reach = 0.13 * H, at: number[] = [];
  const goes = (from: number, next: (i: number) => number): number => {
    let j = from;
    for (let L = 0, k = next(j); L < reach; k = next(j)) {
      if (k < 0) return L > 0.5 * reach ? j : -1;
      L += Math.hypot(...way(j, k));
      j = k;
    }
    return j;
  };
  for (let i = 0; i < s.count; i++) for (const c of s.order[i] ? kids[i] : []) {
    if (s.radius[c] < 0.0007 * H) continue;
    const a = goes(i, (j) => (s.parent[j] >= 0 && s.order[s.parent[j]] > 0 ? s.parent[j] : -1)), b = goes(i, (j) => (j === i ? c : main[j]));
    if (a >= 0 && b >= 0 && deg(way(a, i), way(i, b)) > 100 && at.every((j) => Math.hypot(...way(i, j)) > 0.02 * H)) at.push(i);
  }
  return at.length;
}

/** Where wood comes to head more than 110 degrees off a heading it had within a fifth of the tree's height before, over forks as well, however little it turned at each. (Hanging strands left out.) */
function curls(t: GrownTree): number {
  const { s, way } = wood(t), H = t.size.height, off = (i: number): boolean => i >= 0 && s.parent[i] >= 0 && s.order[i] > 0, curled = new Uint8Array(s.count);
  // (Each heading is taken over a thirtieth of the height.)
  const from = Int32Array.from({ length: s.count }, (_, i) => {
    let a = i, L = 0;
    for (; off(a) && L < 0.03 * H; a = s.parent[a]) L += Math.hypot(...way(s.parent[a], a));
    return L < 0.03 * H ? -1 : a;
  });
  let count = 0;
  for (let i = 0; i < s.count; i++) {
    if (!off(i) || from[i] < 0 || s.radius[i] < 0.0003 * H) continue;
    const now = way(from[i], i);
    if (s.radius[i] < 0.02 && now[1] < -0.6 * Math.hypot(...now)) continue;
    for (let a = from[i], L = 0; off(a) && L < 0.17 * H && !curled[i]; a = s.parent[a]) {
      if (from[a] >= 0 && deg(way(from[a], a), now) > 110) curled[i] = 1;
      L += Math.hypot(...way(s.parent[a], a));
    }
    count += curled[i] && !curled[s.parent[i]] ? 1 : 0;
  }
  return count;
}

/** Of the wood under 6 cm across, the share that falls more steeply than 30 degrees; and how many branches do that over more than 1.2 m with nothing on them. */
function falls(t: GrownTree) {
  const { s, bears, kids, way } = wood(t), runsOn = (i: number): boolean => kids[i].length === 1 && bears[i] === bears[kids[i][0]];
  let all = 0, steep = 0, bare = 0;
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || s.order[i] === 0 || s.radius[i] > 0.03 || t.nodeState?.[i] === 2) continue;
    const step = way(p, i), l = Math.hypot(...step);
    all += l;
    steep += step[1] < -0.5 * l ? l : 0;
    if (s.parent[p] >= 0 && runsOn(p)) continue;
    let end = i;
    while (runsOn(end)) end = kids[end][0];
    const run = way(p, end), L = Math.hypot(...run);
    bare += L > 1.2 && run[1] < -0.5 * L ? 1 : 0;
  }
  return { share: steep / all, bare };
}

/**
 * How a tree's wood goes out from its middle, seen from above, of what is 0.0004 of the height thick and more: how much
 * nearer it comes to be than the farthest it had been, how far on the other side from there (as shares of the crown's
 * radius), and by how much it turns round the middle once it is a seventh of that radius from it (degrees). The middle
 * goes up from the tree's foot through the mean place of its sprays, for a tree may lean.
 */
function outward(t: GrownTree): { back: number; across: number; round: number } {
  const { s } = wood(t), tw = t.cambium!.twigs, n = s.count, R = t.size.crownRadius, far = new Int32Array(n), turned = new Float64Array(n);
  let mx = 0, my = 0, mz = 0, back = 0, across = 0, round = 0;
  for (let k = 0; k < tw.count; k++) {
    mx += tw.x[k];
    my += tw.y[k];
    mz += tw.z[k];
  }
  const x = Float64Array.from({ length: n }, (_, i) => s.x[i] - (mx / my) * s.y[i]), z = Float64Array.from({ length: n }, (_, i) => s.z[i] - (mz / my) * s.y[i]);
  const off = x.map((v, i) => Math.hypot(v, z[i])), began = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = s.parent[i], f = p < 0 ? i : far[p];
    far[i] = off[i] > off[f] ? i : f;
    began[i] = (p >= 0 && began[p]) || off[i] > 0.15 * R ? 1 : 0;
    if (p >= 0 && began[p]) {
      const a = Math.atan2(x[p] * z[i] - z[p] * x[i], x[p] * x[i] + z[p] * z[i]);
      turned[i] = turned[p] + (Math.min(off[i], off[p]) > 0.05 * R ? (a * 180) / Math.PI : 0);
    }
    if (s.order[i] === 0 || s.radius[i] < 0.0004 * t.size.height) continue;
    back = Math.max(back, (off[f] - off[i]) / R);
    // (What has hardly gone out yet has no side.)
    if (off[f] > 0.15 * R) across = Math.max(across, -(x[i] * x[f] + z[i] * z[f]) / off[f] / R);
    if (off[i] > 0.15 * R) round = Math.max(round, Math.abs(turned[i]));
  }
  return { back, across, round };
}

test("a broadleaf's branches lean the way their limb grows, and turn no sharp corners", () => {
  for (const name of ["Beech", "Oak", "Ash", "Rowan"]) {
    const was = habit(grown(name)), now = habit(laid(name)), share = (v: number) => `${(100 * v).toFixed(2)} %`;
    assert.ok(now.sides > 300, `${name}: ${now.sides} side branches`);
    assert.ok(now.back < 0.02 && now.back < 0.5 * was.back, `${name}: ${share(now.back)} of its side branches leave backward, ${share(was.back)} as grown`);
    assert.ok(now.corners < 0.25 * was.corners, `${name}: a corner at ${share(now.corners)} of its nodes, ${share(was.corners)} as grown`);
  }
});

test("no thick limb folds back on itself, and few swing back", () => {
  // (The most crooked of them, and the gnarliest: seven of its limbs' folds were over 90 degrees.)
  for (const name of ["California sycamore", "Oak"]) {
    const was = folds(grown(name), 100), now = folds(laid(name), 100);
    assert.ok(was >= 2 && now === 0, `${name}: ${now} folds over 100 degrees, ${was} as grown`);
    const back = swings(grown(name)), left = swings(laid(name));
    assert.ok(back > 20 && left < 0.25 * back, `${name}: ${left} branches swing back, ${back} as grown`);
  }
});

test("no branch curls back on the way its wood came, a little more at each fork", () => {
  // (Each branch leaned the way of the short piece it left, so one on another on a third had turned right round: 32 places
  // on the stone pine, 8 on the beech, 15 on the live oak. A gum's nodding shoots were kept as they grew, 6 of them curled,
  // and so were the wires a perfected willow's new strands come by, which wander before they fall: 78.)
  for (const [name, ideal, most] of [["Stone pine", 0, 10], ["Beech", 0, 3], ["Coast live oak", 0, 8], ["Eucalyptus", 1, 2], ["Weeping willow", 1, 45]] as const) {
    const now = curls(both(name, ideal).laid), was = curls(both(name, ideal).grown);
    assert.ok(now <= most, `${name}${ideal ? ", perfected" : ""}: ${now} branches curl back, ${was} as grown`);
  }
});

test("nor on a tree whose limbs lose their leaders, whose branches get their corners once they are laid", () => {
  // (Laid with as much room to turn as any other tree's, 13 to 16 of them had curled back on each of these.)
  const oak = species("Coast live oak");
  for (const seed of [11, 23, 42]) {
    const { tree, dna } = cambiumTreeAsGrown(oak, sizeOf("Coast live oak"), seed, undefined, { ideal: 0 }), now = curls(ramify(tree, dna, seed));
    assert.ok(now <= 8, `Coast live oak, seed ${seed}: ${now} branches curl back`);
  }
});

test("a branch grows outward: not back in, not past the middle of the tree, and not round it", () => {
  // (Each spray joined the wood nearest to it, and one after another a branch had walked back in from a limb's end, 7.7 m
  // under the crown of a perfected oak; behind the trunk of a perfected magnolia to its other side; and round it in half a
  // circle. The sycamore has a leader that rises from the side to over the middle, as it grew.)
  for (const [name, ideal, most] of [["Oak", 0, 0.12], ["Beech", 0, 0.12], ["Ash", 0, 0.12], ["California sycamore", 0, 0.2], ["Rowan", 0, 0.3], ["Rowan", 1, 0.3]] as const) {
    const now = outward(both(name, ideal).laid), was = outward(both(name, ideal).grown), of = `${name}${ideal ? ", perfected" : ""}: a branch`, share = (v: number) => `${(100 * v).toFixed(0)} % of the crown's radius`;
    assert.ok(now.back < most, `${of} comes back by ${share(now.back)}, ${share(was.back)} as grown`);
    assert.ok(now.across < 0.08, `${of} goes ${share(now.across)} past the middle, ${share(was.across)} as grown`);
    assert.ok(now.round < 115, `${of} goes ${now.round.toFixed(0)} degrees round the middle, ${was.round.toFixed(0)} as grown`);
  }
});

test("no branch drops straight to leaves below it, on a tree that does not weep", () => {
  // (That was their shortest way: on this oak nine branches hung there bare as wires.)
  for (const name of ["Oak", "Beech", "Ash", "California sycamore"]) {
    const { share, bare } = falls(laid(name));
    assert.ok(share < 0.02 && bare <= 1, `${name}: ${(100 * share).toFixed(1)} % of its thin wood falls steeply, ${bare} branches of it bare`);
  }
  // (One that weeps still does.)
  const was = falls(grown("Weeping willow")).share, now = falls(laid("Weeping willow")).share;
  assert.ok(now > 0.95 * was, `a weeping willow: ${(100 * now).toFixed(1)} % of its thin wood falls steeply, ${(100 * was).toFixed(1)} % as grown`);
});

test("thick wood bends round, not square", () => {
  // (Where the thicker arm of an oak's fork went off level and the thinner one up, it stood there like the corner of a window.)
  for (const name of ["California sycamore", "Oak"]) {
    const was = elbows(grown(name), 60), now = elbows(laid(name), 60);
    assert.ok(was >= 5 && now <= 0.2 * was, `${name}: thick wood turns by over 60 degrees at ${now} places, ${was} as grown`);
  }
});

test("a long branch that bears little is slender but no wire, and the limbs carry the trunk on as they grew", () => {
  // (Its length alone made such a branch a thick bare horn: 11 m of it with 50 sprays was 28 cm across.)
  let long = 0;
  for (const name of ["Beech", "Oak", "Ash"]) {
    const t = laid(name), { s, bears, way } = wood(t), { planned } = t.cambium!, far = new Float64Array(s.count);
    for (let i = s.count - 1; i > 0; i--) if (s.parent[i] >= 0) far[s.parent[i]] = Math.max(far[s.parent[i]], far[i] + Math.hypot(...way(s.parent[i], i)));
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i], reach = p < 0 ? 0 : far[i] + Math.hypot(...way(p, i));
      if (planned![i] || !planned![p] || reach < 5 || bears[i] > 5 * reach) continue;
      long++;
      assert.ok(reach > 130 * s.radius[i] && reach < 350 * s.radius[i], `${name}: a branch of ${reach.toFixed(1)} m with ${bears[i]} sprays is ${(2000 * s.radius[i]).toFixed(0)} mm across`);
    }
    // (A metre on: a trunk that goes on as a limb comes down to that limb's thickness on the way there.)
    const limbs = (t: GrownTree) => {
      const { s, main } = wood(t);
      let all = 0;
      for (let i = 1; i < s.count; i++) {
        if (s.order[i] !== 1 || s.order[s.parent[i]] !== 0) continue;
        let j = i;
        while (main[j] >= 0 && s.along[j] - s.along[s.parent[i]] < 1) j = main[j];
        all += s.radius[j] ** 2;
      }
      return all;
    };
    const share = limbs(t) / limbs(grown(name));
    assert.ok(share > 0.9 && share < 1.25, `${name}: a metre out its limbs have ${share.toFixed(2)} times the wood they grew with`);
  }
  assert.ok(long > 10, `${long} such branches`);
  // (A perfected larch had a bough that reached 670 times its radius.)
  const { s, way } = wood(both("European larch", 1).laid), far = new Float64Array(s.count);
  for (let i = s.count - 1; i > 0; i--) {
    const p = s.parent[i];
    if (p < 0 || s.order[i] === 0) continue;
    if (far[i] > 1.5) assert.ok(far[i] < 510 * s.radius[i], `a bough that reaches ${far[i].toFixed(1)} m is ${(2000 * s.radius[i]).toFixed(1)} mm across`);
    far[p] = Math.max(far[p], far[i] + Math.hypot(...way(p, i)));
  }
});

test("a tree's main limbs leave its stem where they grew, and as thick", () => {
  let limbs = 0;
  for (const name of ["Beech", "Oak", "California sycamore", "Scots pine"]) {
    const from = ({ skeleton: s }: GrownTree) => Array.from({ length: s.count }, (_, i) => i).filter((i) => s.order[i] > 0 && s.parent[i] >= 0 && s.order[s.parent[i]] === 0)
      .map((i) => ({ y: s.y[s.parent[i]], r: s.radius[i], share: s.radius[i] / s.radius[s.parent[i]], to: [s.x[i] - s.x[s.parent[i]], s.y[i] - s.y[s.parent[i]], s.z[i] - s.z[s.parent[i]]] as Vec }));
    const was = from(grown(name)).filter((l) => l.share > 0.3), now = from(laid(name));
    for (const l of was) {
      limbs++;
      const same = now.filter((k) => Math.abs(k.y - l.y) < 0.15 && deg(k.to, l.to) < 45).reduce((a, k) => Math.max(a, k.r), 0);
      assert.ok(same > 0.75 * l.r, `${name}: of the limb ${l.y.toFixed(1)} m up, ${(200 * l.r).toFixed(0)} cm thick, ${(200 * same).toFixed(0)} cm are left`);
    }
  }
  assert.ok(limbs > 10, `${limbs} such limbs`);
});

test("past a limb, thick wood comes down over a way to what goes on: it does not step in", () => {
  // (An oak's trunk, 1.35 m thick, lost 22 cm of that within a quarter of a metre, opposite its lowest limb.)
  let places = 0, eased = 0;
  for (const name of ["Oak", "Beech"]) {
    const t = laid(name), { s, kids, main, way } = wood(t);
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (p < 0 || s.parent[p] < 0 || main[p] !== i || s.radius[p] < 0.05 || s.radius[i] < 0.7 * s.radius[p]) continue;
      if (!kids[p].some((k) => k !== i && t.nodeState?.[k] !== 2 && s.radius[k] > 0.25 * s.radius[p])) continue;
      const loses = (s.radius[p] - s.radius[i]) / Math.hypot(...way(p, i));
      places++;
      eased += loses > 0.199 ? 1 : 0;
      assert.ok(loses < 0.2005, `${name}: ${s.y[p].toFixed(1)} m up, wood ${(200 * s.radius[p]).toFixed(0)} cm thick comes down by ${(200 * loses).toFixed(0)} cm a metre`);
    }
  }
  assert.ok(places > 150 && eased >= 4, `${places} such places, ${eased} of them eased`);
});

test("the leaves stay where they grew, each spray on the wood it hangs from", () => {
  for (const name of ["Beech", "Spruce", "Silver birch", "Scots pine", "Gorse", "Sea buckthorn"]) {
    const was = grown(name).cambium!.twigs, { skeleton: s, cambium } = laid(name), now = cambium!.twigs;
    assert.equal(now.count, was.count, name);
    let off = 0;
    const moved: number[] = [];
    for (let k = 0; k < now.count; k++) {
      // (The middle of its leaves is some way along it. A birch's strands go with the place they hang from.)
      const e = 0.45 * now.scale[k], j = now.nodeIndex[k], p = Math.max(0, s.parent[j]), u = now.boneT[k];
      moved.push(Math.hypot(now.x[k] - was.x[k] + e * (now.dx[k] - was.dx[k]), now.y[k] - was.y[k] + e * (now.dy[k] - was.dy[k]), now.z[k] - was.z[k] + e * (now.dz[k] - was.dz[k])));
      off = Math.max(off, Math.hypot(now.x[k] - s.x[p] - u * (s.x[j] - s.x[p]), now.y[k] - s.y[p] - u * (s.y[j] - s.y[p]), now.z[k] - s.z[p] - u * (s.z[j] - s.z[p])));
    }
    assert.ok(off < 1e-3, `${name}: a spray stands ${off.toFixed(4)} m off its wood`);
    moved.sort((a, b) => a - b);
    const most = (share: number) => moved[Math.floor(share * moved.length)], tall = Math.max(0.3, Math.min(1, sizeOf(name).height / 12));
    assert.ok(most(0.5) < 0.07 * tall && most(0.9) < 0.22 * tall && most(0.98) < 0.45 * tall, `${name}: leaves moved ${[0.5, 0.9, 0.98].map((s) => (100 * most(s)).toFixed(0)).join(", ")} cm (half of them, nine in ten, 98 in 100)`);
    // (So its crown is as wide, and hangs as low. Wood that pulled its ends in took a hundredth of the width off.)
    const [a, b] = [was, now].map((t) => leafReachAndBase(Float64Array.from({ length: 3 * t.count }, (_, i) => [t.x, t.y, t.z][i % 3][(i / 3) | 0] + 0.9 * t.scale[(i / 3) | 0] * [t.dx, t.dy, t.dz][i % 3][(i / 3) | 0])));
    assert.ok(b.reach > 0.995 * a.reach && b.reach < 1.02 * a.reach, `${name}: its leaves reach ${b.reach.toFixed(2)} m, ${a.reach.toFixed(2)} as grown`);
    assert.ok(Math.abs(b.base - a.base) < 0.02 * sizeOf(name).height, `${name}: its lowest leaves hang at ${b.base.toFixed(2)} m, ${a.base.toFixed(2)} as grown`);
  }
});

test("the wood is one tree: in order, thinner outward, and none of it bare", () => {
  for (const name of ["Beech", "Oak", "Spruce", "Weeping willow", "Blackthorn", "Sea buckthorn", "Shrub"]) {
    const t = laid(name), { s, bears, way } = wood(t), shrub = species(name).architecture === "shrub";
    for (let i = 0; i < s.count; i++) {
      const p = s.parent[i];
      assert.ok(p < i, `${name}: node ${i} before its parent`);
      if (!bears[i]) assert.ok(s.order[i] === 0 ? !shrub : t.nodeState?.[i] === 2, `${name}: node ${i} bears nothing`);
      if (p < 0) continue;
      assert.ok(s.radius[i] <= s.radius[p] + 1e-6, `${name}: node ${i} is thicker than the wood it leaves`);
      assert.ok(Math.abs(s.along[i] - s.along[p] - Math.hypot(...way(p, i))) < 1e-3, `${name}: node ${i} is as far along its wood as the wood is long`);
    }
    assert.equal(t.cambium!.planned!.length, s.count);
    assert.equal(t.cambium!.nodeSunVis4.length, 4 * s.count);
    for (const a of [t.clumps, t.grafts!]) for (const j of a.node) assert.ok(j >= 0 && j < s.count, name);
    // (A leaf mass sways with wood that is in it, and stays where it was if there is any.)
    const c = t.clumps, was = grown(name).clumps, off = (i: number, x: number, y: number, z: number) => Math.hypot(c.x[i] - x, c.y[i] - y, c.z[i] - z);
    let moved = 0;
    for (let i = 0; i < c.count; i++) {
      const j = c.node[i];
      assert.ok(off(i, s.x[j], s.y[j], s.z[j]) <= c.radius[i], `${name}: leaf mass ${i} hangs on wood outside it`);
      if (off(i, was.x[i], was.y[i], was.z[i]) > 1e-6) moved++;
    }
    assert.ok(moved <= 0.02 * c.count, `${name}: ${moved} of ${c.count} leaf masses moved to their wood`);
  }
});

test("a tree's stem and a conifer's boughs stand as they grew", () => {
  const stem = (t: GrownTree) => {
    const { count, order, y, radius } = t.skeleton, l = Array.from({ length: count }, (_, i) => i).filter((i) => order[i] === 0).sort((a, b) => y[a] - y[b]);
    return { top: y[l[l.length - 1]], at: (h: number) => radius[l.find((i) => y[i] >= h) ?? l[l.length - 1]] };
  };
  for (const name of ["Beech", "Spruce", "Scots pine"]) {
    const was = stem(grown(name)), now = stem(laid(name)), { height } = sizeOf(name);
    assert.ok(Math.abs(was.top - now.top) < 0.02 * height, `${name}: its stem ends ${now.top.toFixed(2)} m up, ${was.top.toFixed(2)} as grown`);
    for (const share of [0.1, 0.3, 0.5, 0.7]) {
      const a = was.at(share * height), b = now.at(share * height);
      assert.ok(Math.abs(a - b) < 0.12 * a + 0.002, `${name}: its stem is ${b.toFixed(3)} m ${share} of the way up, ${a.toFixed(3)} as grown`);
    }
  }
  const boughs = ({ skeleton: s }: GrownTree) => Array.from(s.parent).filter((p, i) => p >= 0 && s.order[i] === 1 && s.order[p] === 0).length;
  assert.equal(boughs(laid("Spruce")), boughs(grown("Spruce")));
  // (Those the perfecting put on it too: a few to a whorl, where it had one for every mass of its leaves, over 60.)
  const pine = both("Corsican pine", 1), [was, now] = [boughs(pine.grown), boughs(pine.laid)];
  assert.ok(was > boughs(both("Corsican pine", 0).grown) && was < 60 && now >= was - 3, `a perfected pine has ${now} boughs, ${was} as grown`);
});

test("a perfected tree is laid the same way, and a tree is the same every time", () => {
  const perfected = both("Rowan", 1), was = habit(perfected.grown), now = habit(perfected.laid);
  assert.ok(now.back < 0.02 && now.back < 0.5 * was.back, `${(100 * now.back).toFixed(1)} % leave backward, ${(100 * was.back).toFixed(1)} % as grown`);
  // (Its sprays get their full size last, on the wood: that is all that differs.)
  const a = growCambiumTree(species("Rowan"), sizeOf("Rowan"), SEED), b = laid("Rowan"), { scale, ...sprays } = a.cambium!.twigs, { scale: size, ...rest } = b.cambium!.twigs;
  assert.deepEqual([a.skeleton, sprays, a.clumps], [b.skeleton, rest, b.clumps]);
  assert.ok(scale.some((v, i) => v > 1.05 * size[i]), "its sprays fill the room about them");
});

/** Off the stem, the wood over a tenth of the trunk thick that points down by over 30 degrees: how far under the highest place on its way out from the stem the worst of it is (of the tree's height). */
function hangs(t: GrownTree): number {
  const { s, way } = wood(t), { height, trunkRadius } = t.size, crest = Float64Array.from(s.y);
  let worst = 0;
  for (let i = 0; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || s.order[i] === 0) continue;
    crest[i] = Math.max(crest[p], s.y[i]);
    if (s.radius[i] < 0.1 * trunkRadius) continue;
    let from = i;
    for (let L = 0; s.parent[from] >= 0 && L < 0.04 * height; from = s.parent[from]) L += Math.hypot(...way(s.parent[from], from));
    const [x, y, z] = way(from, i);
    if (y < -0.5 * Math.hypot(x, y, z)) worst = Math.max(worst, (crest[i] - s.y[i]) / height);
  }
  return worst;
}

/** Trees as a golf course grows them, each with a thick limb that arched over and hung like a walking stick. */
const CANES: [name: string, size: Parameters<typeof growCambiumTree>[1], seed: number, stand?: Parameters<typeof growCambiumTree>[3]][] = [
  ["Scots pine", { height: 9.569, crownRadius: 1.652, crownBase: 1.738, trunkRadius: 0.092 }, 3668484328, { enclosure: 0, lopsided: 0, openX: 1, openZ: 0, canopy: 1, gap: 1 }],
  ["Red oak", { height: 13.551, crownRadius: 4.054, crownBase: 7.423, trunkRadius: 0.176 }, 3673451, { enclosure: 0.689, lopsided: 0.151, openX: 1, openZ: 0, canopy: 1.272, gap: -0.285 }],
  ["Scots pine", { height: 11.712, crownRadius: 3.201, crownBase: 2.071, trunkRadius: 0.1 }, 3671730927, { enclosure: 0.704, lopsided: 0.133, openX: 1, openZ: 0, canopy: 1.034, gap: -0.183 }],
  ["Beech", { height: 6.759, crownRadius: 3.015, crownBase: 3.139, trunkRadius: 0.107 }, 2656111442, { enclosure: 0.387, lopsided: 0.333, openX: 1, openZ: 0, canopy: 1.418, gap: -0.209 }],
];

test("no thick limb of a perfected tree arches over and hangs, unless its species weeps", () => {
  for (const [name, size, seed, stand] of CANES) {
    const { tree, dna } = cambiumTreeAsGrown(species(name), size, seed, stand, { ideal: 1 }), was = hangs(ramify(tree, dna, seed)), laid = ramify(tree, dna, seed, true), now = hangs(laid);
    assert.ok(was > 0.1, `${name}: ${(100 * was).toFixed(1)} % of its height with nothing done about it`);
    assert.ok(now < 0.05, `${name}: thick wood hangs ${(100 * now).toFixed(1)} % of its height under the top of its limb`);
    // (Its leaves stay where they are, so the lowest get limbs of their own; and those leave as all others do.)
    assert.equal(laid.cambium!.twigs.count, tree.cambium!.twigs.count);
    const { back } = habit(laid);
    assert.ok(back < 0.02, `${name}: ${(100 * back).toFixed(1)} % of its branches leave backward`);
  }
  for (const name of ["Weeping willow", "Silver birch", "Spruce", "European larch"]) {
    const { tree, dna } = cambiumTreeAsGrown(species(name), sizeOf(name), SEED, undefined, { ideal: 1 });
    assert.deepEqual(ramify(tree, dna, SEED, true).skeleton, ramify(tree, dna, SEED).skeleton, `${name}: its limbs hang by habit`);
  }
});
