// Wild flowers: how the plants of meadows, mountains, coasts and wet ground grow (see ../herbs.ts for the way it is done, ../herbPen.ts for what
// they are drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/wild.mjs.

import type { HerbCellName } from "../herbCells.ts";
import { type Grower, HERB_SETUP, HERB_SHADE, type HerbTier, type Pen, TAU, UP, type V3, add, along, chord, course, cross, fork, mixed, squared, thinned, toward, turned, unit } from "../herbPen.ts";
import type { WILD_HABITS } from "./wildSpecies.ts";

const { stem: STEM, leaf: LEAF, flower: FLOWER, heart: HEART, fruit: FRUIT, water: GLOSSY, seed: SEED } = HERB_SHADE;

/** The next part's own number, and with it how it moves in the wind (m) and what it is. */
export const part = (pen: Pen, shade: number, tone: number, sway: number) => { pen.shade = shade; pen.tone = tone; pen.phase = tone * 40; pen.sway = sway; };

/** A thin stem. (Farther off it is at least a dot wide by itself, see ../herbLayer.ts. `more`: of how many it is the only one left there.) */
export const stalk = (pen: Pen, path: readonly V3[], r0: number, r1: number, cell: HerbCellName, tier: HerbTier, more = 1) => {
  const k = tier === 2 ? more : 1, n = path.length - 1;
  part(pen, STEM, 0.5, 0);
  pen.band(tier === 2 ? (n > 3 ? [path[0], path[n >> 1], path[n]] : [path[0], path[n]]) : tier ? thinned(path, 2) : path, (t) => (r0 + (r1 - r0) * t) * k, cell);
};

/** A stem up to the share `t` of it: the picture of a whole spire stands on its end, and has a stem of its own. */
const upTo = (path: readonly V3[], t: number): V3[] => [...path.slice(0, Math.ceil(t * (path.length - 1))), along(path, t).at];
/**
 * Such a picture, laid along the stem's end from the share `t` of it: it leans and curves as the near spire does, or the two
 * would not cover each other where one hands over to the other. Each piece runs from `low` to `high` (0 at `t`, 1 at the
 * tip), shows its picture from `v0` to `v1` and is `wide` across (m).
 */
const spireOf = (pen: Pen, path: readonly V3[], t: number, cell: HerbCellName, pieces: readonly (readonly [low: number, high: number, v0: number, v1: number, wide: number])[]) => {
  const end = along(path, 1), on = (f: number): V3 => { const s = t + (1 - t) * f; return s > 1 ? add(end.at, end.way, (s - 1) * path[path.length - 1][1]) : along(path, s).at; };
  // (A band leaves out the outer twentieth of its picture on either side.)
  for (const [low, high, v0, v1, wide] of pieces) pen.band([on(low), on(high)], () => wide * 0.44, cell, 0, v0, v1);
};

/**
 * A body of turned rings from `at` along `way`: `profile` is [share of the length, half width]. `skin` says where on the
 * picture a place lies, from its share and how far round to the side it is (-1 to 1). `bend` carries its far end down (m).
 * `sides` is a multiple of four: the picture turns back on itself at both sides, and does so on a corner.
 */
export const body = (pen: Pen, at: V3, way: V3, long: number, profile: readonly (readonly [number, number])[], cell: HerbCellName, sides: number, skin: (t: number, c: number) => [number, number], bend = 0) => {
  const w = unit(way), down = squared(w, [0, -1, 0]), side = cross(w, down);
  let was: number[] = [];
  profile.forEach(([t, r], j) => {
    const a = profile[Math.max(0, j - 1)], b = profile[Math.min(profile.length - 1, j + 1)], slope = (b[1] - a[1]) / Math.max(1e-5, (b[0] - a[0]) * long), mid = add(add(at, w, t * long), down, bend * t * t), row: number[] = [];
    for (let q = 0; q <= sides; q++) {
      const out = add(add([0, 0, 0], down, Math.cos((q / sides) * TAU)), side, Math.sin((q / sides) * TAU));
      // (Evenly round, or the picture is drawn out long where it turns back.)
      row.push(pen.point(add(mid, out, r), unit(add(out, w, -slope)), cell, ...skin(t, Math.abs((((q / sides) * 4 + 3) % 4) - 2) - 1)));
    }
    if (j) for (let q = 0; q < sides; q++) pen.face(was[q], was[q + 1], row[q], was[q + 1], row[q + 1], row[q]);
    was = row;
  });
};

/**
 * A head seen from above: rings about `at`, facing `n`. Each ring is [how far out, how high over `at`, how far its light
 * leans outward, how far out on the picture: 0 its middle, 1 its edge]. `ripple` lifts it more here than there, by the angle.
 */
export const rings = (pen: Pen, at: V3, n: V3, spin: number, sides: number, list: readonly (readonly [number, number, number, number])[], cell: HerbCellName, ripple?: (angle: number, q: number) => number) => {
  const a = squared(n, [Math.cos(spin), 0, Math.sin(spin)]), b = cross(n, a);
  let was: number[] = [];
  list.forEach(([r, high, lean, q], j) => {
    const row: number[] = [];
    for (let k = 0; k <= (r ? sides : 0); k++) {
      // (The outermost ring reaches into the picture's corners, or its sides would cut the outline short.)
      const c = Math.cos((k / sides) * TAU), d = Math.sin((k / sides) * TAU), wide = q > 0.95 ? Math.min(1.12, 1 / Math.max(Math.abs(c), Math.abs(d))) : 1, out = add(add([0, 0, 0], a, c), b, d);
      row.push(pen.point(add(add(at, out, r * wide), n, high + (ripple ? ripple((k / sides) * TAU, q) : 0)), unit(add(n, out, lean)), cell, 0.5 + 0.49 * c * q * wide, 0.5 + 0.49 * d * q * wide));
    }
    if (j) for (let k = 0; k < sides; k++) { if (was.length === 1) pen.face(was[0], row[k], row[k + 1]); else pen.face(was[k], row[k], was[k + 1], was[k + 1], row[k], row[k + 1]); }
    was = row;
  });
};

/** Where on the picture a body's outline runs: `list` is [share of its length, height on the picture, half its width there], from its foot. */
export const outline = (list: readonly (readonly [number, number, number])[]) => (t: number, c: number): [number, number] => {
  let i = 1;
  while (i < list.length - 1 && list[i][0] < t) i++;
  const [a, va, wa] = list[i - 1], [b, vb, wb] = list[i], k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return [0.5 + (wa + (wb - wa) * k) * c, va + (vb - va) * k];
};

/** A narrow leaf cut from a stem's skin: its own shape draws it to a point. */
export const strap = (pen: Pen, at: V3, dir: V3, up: V3, o: { long: number; wide: number; cell: HerbCellName; seg: number; sag?: number; fold?: number; twist?: number; tip?: number }) => {
  const step = o.long / o.seg, tip = o.tip ?? 0.6, fold = o.fold ?? 0;
  let way = unit(dir), n = squared(way, up), p = at, was: number[] = [];
  // (One that comes out of the ground comes out of it, not off it: see `rooted` in ../herbPen.ts.)
  if (at[1] > -1e-4 && at[1] < 0.0065 && way[1] > 0.2) p = add(at, way, -Math.min(0.02, (at[1] + 0.012) / way[1]));
  for (let i = 0; i <= o.seg; i++) {
    const t = i / o.seg, half = o.wide * 0.5 * Math.min(1, 0.7 + t * 1.5) * (t > tip ? Math.max(0.05, Math.sqrt(1 - ((t - tip) / (1 - tip)) ** 2)) : 1), b = cross(way, n), row: number[] = [];
    for (const c of fold ? [-1, 0, 1] : [-1, 1]) row.push(pen.point(add(add(p, b, c * Math.cos(fold) * half), n, Math.abs(c) * Math.sin(fold) * half), unit(add(n, b, -c * Math.sin(fold))), o.cell, 0.5 + 0.42 * c, 0.03 + 0.94 * t, 0, 0, pen.sway * t));
    if (i) for (let k = 0; k + 1 < row.length; k++) pen.face(was[k], was[k + 1], row[k], was[k + 1], row[k + 1], row[k]);
    was = row;
    p = add(p, way, step);
    const next = unit(add(way, [0, -1, 0], ((o.sag ?? 0) / o.seg) * (0.3 + 0.7 * Math.hypot(way[0], way[2]))));
    n = squared(next, n); way = next;
    if (o.twist) n = turned(n, way, o.twist / o.seg);
  }
};

/** A leaf with a number over this is there only until its plant flowers; one that stays has a number well under it. */
const SPROUT = 0.98, lasting = (own: number) => Math.min(own, 0.96);

/** A leaf on a tall stem. The middle shape has every other one: flat, from its foot to where its tip hangs, and wider for the one left out. */
const bear = (pen: Pen, tier: HerbTier, at: V3, dir: V3, up: V3, o: { long: number; wide: number; cell: HerbCellName; cols: number; sag: number; fold?: number; seg?: number }) =>
  pen.leaf(at, tier ? unit(add(dir, UP, -0.2)) : dir, up, tier ? { long: o.long, wide: o.wide * 1.8, cell: o.cell, seg: 1, cols: 1 } : { seg: 2, ...o });

/**
 * What such a stem bears besides its large leaves: `many` between those, up to the share `start` of it, and until it flowers
 * `more` from there to a tuft at its tip, closer and steeper the higher they sit. No dice: the flowers' are thrown after these, and would fall otherwise.
 */
const foliage = (pen: Pen, tier: HerbTier, path: readonly V3[], start: number, yaw: number, seed: number, o: { many: number; more: number; long: number; young: number; slim: number; seg?: number; cell: HerbCellName; tuft: HerbCellName; crown: number }) => {
  for (let i = 0; i < o.many + o.more; i += tier ? 2 : 1) {
    const young = i >= o.many, f = young ? (i - o.many + 0.5) / o.more : (i + 0.5) / o.many, own = (i * 0.618 + seed) % 1, e = along(path, young ? start + (0.99 - start) * f ** 0.85 : 0.1 + (start - 0.1) * f), long = (young ? o.young * (1 - 0.68 * f) : o.long * (1 - 0.4 * f)) * (0.85 + 0.3 * own);
    part(pen, LEAF, young ? SPROUT + (1 - SPROUT) * own : 0.95 * own, 0.005);
    bear(pen, tier, e.at, unit(add(e.way, toward(yaw + 1.1 + i * 2.4 + own, 0), young ? 1.25 - 0.85 * f : 1.15 + 0.4 * own)), unit(add(UP, toward(own * 40, 0), 0.8)), { long, wide: long * o.slim, cell: o.cell, cols: 1, seg: o.seg ?? 2, sag: young ? 0.7 * (1 - f) : 0.9 });
  }
  const end = along(path, 0.96);
  part(pen, LEAF, SPROUT, 0.004);
  for (let k = 0; k < 2; k++) pen.leaf(end.at, end.way, toward(yaw + 0.5 + k * 1.57, 0), { long: o.crown, wide: o.crown * 0.85, cell: o.tuft, seg: 1, cols: tier ? 1 : 2, fold: tier ? 0 : 0.15 });
};

/** Petals, florets or rays about the way `n`: the direction of one at `yaw` round it, raised `up` radians toward `n`. */
export const about = (n: V3, yaw: number, up: number): V3 => {
  const a = squared(n, [1, 0, 0]), out = turned(a, n, yaw);
  return unit(add([out[0] * Math.cos(up), out[1] * Math.cos(up), out[2] * Math.cos(up)], n, Math.sin(up)));
};

/** Field poppy: a tuft of cut leaves, long hairy stalks each with one flower, buds that hang from a crook until they open, and the pepper-pot that is left. */
const poppy: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, stems = 6, first = Math.floor(dice() * 6);
  for (let i = 0; i < 9; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.5, long = 0.09 + 0.07 * rnd();
    if (tier === 2 && i % 3) continue;
    part(pen, LEAF, rnd(), 0.005);
    pen.leaf([Math.cos(yaw) * 0.012, 0.004, Math.sin(yaw) * 0.012], toward(yaw, 0.35 + 0.75 * rnd()), UP, { long, wide: long * (tier === 2 ? 0.8 : 0.62), cell: i % 3 ? "poppyLeafA" : "poppyLeafB", seg: tier ? 1 : 3, cols: tier ? 1 : 2, sag: 1, fold: 0.25, wave: tier ? 0 : 0.05 });
  }
  for (let s = 0; s < stems; s++) {
    // (Of six: three or four in flower, one or two buds, one done.)
    const rnd = fork(dice), kind = [0, 1, 0, 2, 0, rnd() < 0.5 ? 0 : 1][(s + first) % 6], yaw = turn + s * 2.4 + rnd(), r = 0.035 * Math.sqrt(s / stems), high = (kind === 1 ? 0.4 : 0.47) + 0.12 * rnd();
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.22 + 0.2 * rnd()), high, 8, 0.3, rnd, 0.1), lean = rnd() * TAU, tone = rnd();
    if (kind === 1) { const e = along(path, 1), top = path[8], out = toward(lean, 0); for (const [far, up] of [[0.0035, 0.0075], [0.0095, 0.012], [0.0165, 0.0115], [0.022, 0.006], [0.0245, -0.002], [0.025, -0.011]]) path.push(add(add(top, out, far), e.way, up)); }
    if (tier < 2 || s % 2 === 0) stalk(pen, path, 0.0016, 0.0011, "stemPoppy", tier, 2);
    for (let k = 0; k < 3; k++) {
      const e = along(path, 0.1 + 0.16 * k + 0.05 * rnd()), long = 0.1 - 0.022 * k, own = rnd();
      if (tier === 2) continue;
      part(pen, LEAF, own, 0.004);
      pen.leaf(e.at, unit(add(toward(yaw + 1.2 + k * 2.4, 0.4), e.way, 0.5)), UP, { long, wide: long * 0.5, cell: k ? "poppyLeafB" : "poppyLeafA", seg: tier ? 1 : 2, cols: tier ? 1 : 2, sag: 0.9, fold: 0.25 });
    }
    const top = path[path.length - 1], n = unit(add(along(path, 1).way, toward(lean, 0), 0.15 + 0.55 * rnd())), size = 0.88 + 0.26 * rnd(), spin = rnd() * TAU;
    if (kind === 1) {
      part(pen, HEART, tone * 0.5, 0.003);
      if (tier) pen.band([add(top, UP, 0.003), add(top, UP, -0.022)], () => 0.0088, "poppyBud", 0, 0.42, 1);
      else for (let k = 0; k < 3; k++) pen.leaf(add(top, UP, 0.002), unit([Math.cos(lean) * 0.12, -1, Math.sin(lean) * 0.12]), toward(lean + k * 1.05, 0), { long: 0.024, wide: 0.0195, cell: "poppyBud", seg: 1, cols: 2, fold: 0.3, v0: 0.42 });
      continue;
    }
    // The pepper-pot, there from the day it flowers until winter.
    const old = kind === 2, tall = old ? 0.017 : 0.0115, foot = old ? top : add(top, n, 0.0022);
    part(pen, FRUIT, old ? 0.05 : tone, 0.002);
    if (tier === 0) {
      const pod: HerbCellName = old && spin > 2 ? "poppyPodDry" : "poppyPod";
      body(pen, foot, n, tall, [[0, 0.0013], [0.3, tall * 0.33], [0.78, tall * 0.42], [0.86, tall * 0.4], [0.88, tall * 0.5], [1, tall * 0.42]], pod, 8, outline([[0, 0.51, 0.1], [0.3, 0.62, 0.28], [0.78, 0.82, 0.33], [0.88, 0.88, 0.3], [1, 0.92, 0.26]]));
      rings(pen, add(foot, n, tall), n, spin, 7, [[0, 0.0004, 0, 0], [tall * 0.44, -0.0002, 0.4, 0.34]], "poppyHeart");
    } else if (old) pen.card(top, 0.016, 0.034, "poppyPod", -0.016);
    if (old) continue;
    if (tier === 2) { part(pen, FLOWER, tone, 0.003); pen.card(top, 0.064 * size, 0.036 * size, "poppyFlower", -0.007); continue; }
    part(pen, HEART, tone, 0.002);
    if (tier === 0) rings(pen, add(top, n, 0.002), n, spin, 8, [[0.0036, 0.0045, 0, 0.34], [0.0132, 0.0092, -0.5, 1]], "poppyHeart");
    part(pen, FLOWER, tone, 0.0035);
    // Four petals, two and two: a bowl of crumpled silk, some of them opened nearly flat.
    const open = rnd();
    if (tier) { rings(pen, top, n, spin, 6, [[0, 0.001, 0, 0], [(0.0165 + 0.0035 * open) * size, 0.0105 - 0.0065 * open, -0.5, 0.6], [(0.0305 + 0.0065 * open) * size, 0.026 - 0.017 * open, -0.9, 1]], "poppyFlower"); continue; }
    for (let k = 0; k < 4; k++) {
      const inner = k % 2, yaw2 = spin + (k * Math.PI) / 2 + (rnd() - 0.5) * 0.2, long = (inner ? 0.035 : 0.04) * size;
      pen.phase = tone * 40 + k * 1.7;
      pen.leaf(add(top, n, inner ? 0.0018 : 0.0004), about(n, yaw2, (inner ? 0.62 : 0.42) - 0.34 * open), n, { long, wide: long * (inner ? 1.24 : 1.36), cell: k === 1 || k === 2 ? "poppyPetalA" : "poppyPetalB", seg: 3, cols: 4, curl: -0.95 + 0.75 * open + (rnd() - 0.5) * 0.3, fold: 0.22 - 0.16 * open, wave: 0.055 });
    }
  }
};

/** Cornflower: one thin grey stem that forks near the top, narrow leaves held close, and at each end a scaly green egg with ragged blue trumpets round it. */
const cornflower: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, main = course([0, 0, 0], toward(turn, 1.38 + 0.12 * dice()), 0.66, 10, 0.15, fork(dice), 0.08), arms: { path: V3[]; kind: number; tone: number }[] = [], leaves: { at: V3; dir: V3; long: number; tone: number }[] = [];
  arms.push({ path: main, kind: 0, tone: 0.2 * dice() });
  for (let k = 0; k < 6; k++) {
    const rnd = fork(dice), t = 0.3 + 0.1 * k + 0.04 * rnd(), from = along(main, t), yaw = turn + 1 + k * 2.4 + rnd() * 0.6, long = (1.02 - t) * 0.66 * (0.72 + 0.34 * rnd());
    const path = course(from.at, unit(add(from.way, toward(yaw, 0.1), 0.6)), long, 6, 0.8, rnd, 0.12);
    arms.push({ path, kind: [0, 1, 0, 0, 1, 0][(k + Math.floor(turn)) % 6], tone: 0.15 + 0.8 * rnd() });
    leaves.push({ at: from.at, dir: unit(add(from.way, toward(yaw + 0.3, 0.1), 0.9)), long: 0.1 - 0.05 * t, tone: rnd() });
    for (const s of [0.34, 0.66]) { const e = along(path, s); leaves.push({ at: e.at, dir: unit(add(e.way, toward(yaw + s * 9, 0.1), 0.7)), long: 0.058 - 0.03 * s, tone: rnd() }); }
  }
  for (let k = 0; k < 14; k++) { const rnd = fork(dice), e = along(main, 0.02 + 0.045 * k), yaw = turn + k * 2.4; leaves.push({ at: e.at, dir: unit(add(e.way, toward(yaw, 0), 0.7 + 0.5 * rnd())), long: 0.16 - 0.007 * k, tone: rnd() }); }
  leaves.forEach((l, i) => {
    if (tier === 2 && i % 5) return;
    part(pen, LEAF, l.tone, 0.006);
    pen.leaf(l.at, l.dir, UP, { long: l.long, wide: l.long * (tier === 2 ? 0.2 : 0.11), cell: "cornflowerLeaf", seg: tier ? 1 : 3, cols: tier ? 1 : 2, sag: 1.0, fold: 0.35, twist: (l.tone - 0.5) * 1.2 });
  });
  arms.forEach((arm, i) => {
    const { path, kind, tone } = arm, n0 = path.length - 1, top = path[n0], rnd = fork(dice), n = unit(add(along(path, 1).way, toward(rnd() * TAU, 0.2), 0.35 * rnd())), size = (i ? 0.88 : 1) + 0.14 * rnd(), spin = rnd() * TAU;
    if (tier < 2 || i < 3) stalk(pen, path, i ? 0.0013 : 0.0021, 0.0011, "stemCornflower", tier, i ? 3 : 1);
    if (kind) {
      part(pen, HEART, tone * 0.6, 0.002);
      if (tier) pen.card(top, 0.012, 0.029, "cornflowerBud", -0.011);
      else body(pen, top, n, 0.018, [[0, 0.0016], [0.2, 0.005], [0.45, 0.0062], [0.75, 0.0044], [1, 0.0026]], "cornflowerBud", 8, outline([[0, 0.47, 0.1], [0.2, 0.55, 0.34], [0.45, 0.69, 0.42], [0.75, 0.86, 0.25], [1, 0.985, 0.17]]));
      return;
    }
    if (tier) {
      part(pen, FLOWER, tone, 0.002);
      if (tier === 2) { pen.card(top, 0.042 * size, 0.046 * size, "cornflowerSide", -0.012); return; }
      pen.card(top, 0.036 * size, 0.041 * size, "cornflowerSide", -0.01);
      rings(pen, add(top, n, 0.018), n, spin, 6, [[0, 0, 0, 0], [0.02 * size, 0.004, -0.3, 1]], "cornflowerTop");
      return;
    }
    part(pen, HEART, 0.01, 0.002);
    body(pen, top, n, 0.0165, [[0, 0.0017], [0.24, 0.0056], [0.55, 0.0068], [0.86, 0.0047], [1, 0.0044]], "cornflowerEgg", 8, outline([[0, 0.02, 0.12], [0.24, 0.2, 0.36], [0.55, 0.45, 0.44], [0.86, 0.72, 0.34], [1, 0.8, 0.3]]));
    part(pen, HEART, tone, 0.002);
    rings(pen, add(top, n, 0.0155), n, spin, 7, [[0, 0.0085, 0, 0], [0.0062, 0.0075, 0.5, 0.26], [0.0088, 0.001, 1.6, 0.42]], "cornflowerTop");
    part(pen, FLOWER, tone, 0.002);
    const trumpets = 9;
    for (let k = 0; k < trumpets; k++) {
      const long = (0.0205 + 0.003 * rnd()) * size, up = 0.3 + 0.32 * rnd();
      pen.phase = tone * 40 + k;
      pen.leaf(add(top, n, 0.0145), about(n, spin + ((k + (rnd() - 0.5) * 0.4) / trumpets) * TAU, up), n, { long, wide: long * 0.72, cell: "cornflowerFloret", seg: 2, cols: 2, curl: 0.35, fold: 0.6, twist: (rnd() - 0.5) * 0.8 });
    }
  });
};

/** The turn from one leaf to the next that never comes round again. */
const TURN = 2.39996;

/** A pea flower as its picture from the side has it: what it is there, in dots, and here (m a dot): its stalk's foot, the outline of its two wings, and where the standard stands. */
const PEA = { dot: 0.0000665, box: [361, 619, 687, 919], foot: [371, 910], wings: [[479, 842], [556, 736], [650, 712], [691, 776], [620, 906]], cheek: [592, 806], standard: { low: 806, high: 617, front: 551, back: 455, half: 101 } } as const;

/**
 * One flower of a lupin, from `at` on the stem, held out along `ahead`: its picture from the side, with stalk and calyx, down its middle; to both sides of that the
 * wings, swollen like cheeks, that hold the keel; and behind them the standard, seen from in front, its two sides folded back. `m` is its size, `up` the way it stands up;
 * `open`: how far it is, from 0, where the standard still lies folded over the wings, to 1.
 */
const pea = (pen: Pen, at: V3, ahead: V3, up: V3, m: number, open: number) => {
  const side = cross(up, ahead), k = PEA.dot * m, [x0, y0, x1, y1] = PEA.box, on = (x: number, y: number, out = 0): V3 => add(add(add(at, ahead, (x - PEA.foot[0]) * k), up, (PEA.foot[1] - y) * k), side, out * k), u = (x: number) => (x - x0) / (x1 - x0), v = (y: number) => (y1 - y) / (y1 - y0);
  const flat = [[x0, y1], [x1, y1], [x0, y0], [x1, y0]].map(([x, y]) => pen.point(on(x, y), side, "lupinFlowerSide", u(x), v(y)));
  pen.face(flat[0], flat[1], flat[2], flat[1], flat[3], flat[2]);
  const [cx, cy] = PEA.cheek;
  for (const hand of [-1, 1]) {
    const mid = pen.point(on(cx, cy, 52 * hand), unit(add(side, up, 0.25 * hand)).map((c) => c * hand) as V3, "lupinFlowerSide", u(cx), v(cy));
    const rim = PEA.wings.map(([x, y]) => pen.point(on(x, y), unit(add(add(add([0, 0, 0], ahead, (x - cx) / 90), up, (cy - y) / 90), side, 0.75 * hand)), "lupinFlowerSide", u(x), v(y)));
    rim.forEach((a, i) => pen.face(mid, a, rim[(i + 1) % rim.length]));
  }
  const { low, high, front, back, half } = PEA.standard, rows = [low, high].map((y, j) => [-1, 0, 1].map((c) => pen.point(on((c ? back + 18 * j : front - 14 * j) + 60 * (1 - open), y, c * half * (0.42 + 0.58 * open)), unit(add(add(ahead, up, 0.2), side, c * 0.9)), "lupinFlowerFront", 0.5 + 0.5 * c, j ? 0.995 : 0.42)));
  for (const c of [0, 1]) pen.face(rows[0][c], rows[0][c + 1], rows[1][c], rows[0][c + 1], rows[1][c + 1], rows[1][c]);
};

/** The photographed spire is this long (m) at the size these flowers have; its open flowers from the share `open[0]` of it to `open[1]`, under two rings that are about to open (`half`). */
const SPIRE = { long: 0.232, wide: 0.052, open: [0.075, 0.61], half: [0.665, 0.775] } as const;
/** A ring of flowers put together out of their pictures (`ring` in packages/biome/tools/scans/herbs/wild.mjs): how wide and high it is (m) at that size, and where up it they leave the stem. */
const RING = { wide: 0.0466, high: 0.023, foot: 0.1, cells: ["lupinRingA", "lupinRingB"] } as const;

/**
 * Lupin: long-stalked leaves like open umbrellas, from the ground up to right under the flowers, and above them the spires: ring over ring of pea flowers,
 * with air between the lowest, closer toward the tip and there still in bud, pale and green. The lowest open first: they are the first to redden, and to be a pod.
 * No two spires are equally far on: one has just begun, another has pods under its last flowers.
 */
const lupin: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, spires = 2 + (dice() < 0.6 ? 1 : 0);
  /** One leaf: leaflets spread from the stalk's end about the way `n`, a little raised and arching over. */
  const umbrella = (at: V3, n: V3, size: number, rnd: () => number, low = false) => {
    const tone = rnd(), spin = rnd() * TAU, count = 9 + Math.floor(rnd() * 3);
    part(pen, LEAF, lasting(tone), 0.004);
    if (tier) { if (tier === 1) rings(pen, at, n, spin, 6, [[0, 0, 0, 0], [size * 1.02, size * 0.2, -0.2, 1]], "lupinLeaf"); else pen.dome(at, n, size * 1.05, 0, "lupinLeaf", spin, 1); return; }
    for (let k = 0; k < count; k++) {
      // (The leaflets toward the stalk are shorter, and one is missing where it joins.)
      const q = ((k + 0.5) / count) * TAU, long = size * (0.86 + 0.18 * Math.cos(q - Math.PI)) * (0.92 + 0.16 * rnd());
      pen.leaf(at, about(n, spin + q, 0.26 + 0.26 * rnd()), n, { long, wide: long * 0.25, cell: "lupinLeaflet", seg: low ? 1 : 2, cols: 2, sag: 0.35, curl: 0.4, fold: 0.42 });
    }
  };
  for (let i = 0; i < 9; i++) {
    // (Every third is a short one, that fills the foot.)
    const rnd = fork(dice), yaw = turn + i * TURN + rnd() * 0.5, low = i % 3 === 2, long = (low ? 0.1 : 0.2) + (low ? 0.08 : 0.24) * rnd(), path = course([Math.cos(yaw) * 0.02, 0, Math.sin(yaw) * 0.02], toward(yaw, (low ? 0.55 : 0.8) + 0.5 * rnd()), long, 4, 0.1, rnd, 0.08), size = 0.078 + 0.03 * rnd();
    if (tier === 2 && i % 2) continue;
    if (tier < 2) stalk(pen, path, 0.0019, 0.0014, "stemPoppy", tier);
    umbrella(path[4], unit(add(UP, toward(yaw, 0), 0.25 + 0.45 * rnd())), size, rnd, true);
  }
  for (let s = 0; s < spires; s++) {
    // (No two of a plant alike: the first is the tallest and the furthest on, the others are younger. They bow outward and stand up again. `gone`: how far up it the flowers are over.)
    const rnd = fork(dice), yaw = turn + 0.7 + s * 1.9 + 0.5 * rnd(), tall = s ? 0.64 + 0.2 * rnd() : 0.88 + 0.05 * rnd(), long = tall * (0.36 + 0.09 * rnd()), start = 1 - long / tall, aged = s ? 0.62 * rnd() : 0.45 + 0.55 * rnd(), gone = 0.3 * Math.max(0, aged - 0.4);
    const path = course([Math.cos(yaw) * 0.03, 0, Math.sin(yaw) * 0.03], toward(yaw, (s ? 1.12 : 1.22) + 0.16 * rnd()), tall, 9, 0.7 + 0.6 * rnd(), rnd, 0.09), bare = Math.ceil(start * 9), on = (f: number) => along(path, start + (1 - start) * f);
    stalk(pen, tier ? upTo(path, start + (1 - start) * gone + 0.03) : path.slice(0, bare + 1), 0.0044, 0.0028, "stemPoppy", tier);
    for (let k = 0; k < 5; k++) {
      // (In tiers up the stem, smaller and on shorter stalks the higher: the last is right under the flowers.)
      const own = fork(rnd), up = 0.2 + 0.74 * (k / 4) ** 0.85, e = along(path, start * up), y = yaw + 1 + k * TURN + own() * 0.5, arm = course(e.at, unit(add(e.way, toward(y, 0.15), 1.1)), 0.115 - 0.062 * up, 2, 0, own, 0.05);
      if (tier === 2 && k % 2) continue;
      if (!tier) stalk(pen, arm, 0.0014, 0.0011, "stemPoppy", tier);
      umbrella(arm[2], unit(add(UP, toward(y, 0), 0.35 + 0.4 * own())), 0.088 - 0.034 * up, own, k < 3);
    }
    part(pen, LEAF, SPROUT, 0.003);
    // (In green bud until they open: the upper part of the picture, for the lower is of open flowers and dark.)
    if (tier) spireOf(pen, path, start, "lupinBuds", [[-0.02, 1.02, 0.3, 1, 0.042]]);
    else for (let q = 0; q < 6; q++) { const f = 0.33 * (q >> 1), a = on(f); pen.leaf(a.at, a.way, toward(yaw + q * 1.57 + (q >> 1), 0), { long: long * 0.33, wide: 0.036, cell: "lupinBuds", seg: 1, cols: 2, fold: 0.15, v0: 0.3 + 0.7 * f, v1: 0.53 + 0.7 * f }); }
    // From where on it is all buds, and how far its oldest flowers are from reddening.
    const tip = 1 - 0.043 / long, shut = Math.min(tip - 0.07, 0.68 + 0.18 * aged), fresh = 0.3 * (1 - aged);
    /** From one ring of flowers to the next, as a share of the spire. */
    const step = (f: number) => (f < shut ? 0.0254 - 0.0099 * (f / shut) : 0.0098 - 0.0028 * ((f - shut) / (tip - shut))) / long;
    /** How far a flower at `f` is open. */
    const openAt = (f: number) => Math.min(1, Math.max(0, (shut - f) / 0.11));
    if (tier) {
      const k = SPIRE.long / long, [v0, v1] = SPIRE.open, [h0, h1] = SPIRE.half, green = (h1 - h0) * k;
      // The green tip, and under it down to where it is open the buds: green ones from the tip's own picture, and lower the photographed spire's two rings that are about to open.
      part(pen, FLOWER, 0.96, 0.003);
      spireOf(pen, path, start, "lupinTip", [[tip - 0.01, 1.01, 0.03, 1, tier === 1 ? 0.03 : 0.024]]);
      const steps = tier === 1 ? Math.max(2, Math.round((tip - shut) / (0.8 * green))) : 2;
      for (let q = 0; q < steps; q++) {
        const g = (q + 0.5) / steps, low = shut + ((tip - shut) * q) / steps - 0.012, high = low + (tip - shut) / steps + 0.024;
        part(pen, FLOWER, 0.9 + 0.05 * g, 0.003);
        if (g < 0.45) spireOf(pen, path, start, "lupinSpire", [[low, high, h0, h1, SPIRE.wide * (1.14 - 0.28 * g)]]);
        else spireOf(pen, path, start, "lupinTip", [[low, high, 0.02, 0.42, 0.042 - 0.008 * g]]);
      }
      if (tier === 1) {
        // Under them the near spire's rings, each where it is there: no two next to each other alike, or as wide, or quite level.
        for (let f = 0.012, q = 0; f < shut; f += step(f), q++) {
          const own = (yaw + q * 0.618) % 1, late = f - gone, m = (1.3 - 0.32 * f) * (0.93 + 0.14 * own), e = on(f), aside = toward(yaw + q * TURN, 0), off = 0.0024 * (own - 0.5);
          if (late < 0) {
            if (q % 2) continue;
            part(pen, FLOWER, 0.36, 0.002);
            for (const hand of [0, 1]) pen.band([e.at, add(e.at, unit(add(toward(yaw + q * TURN + hand * 2.6, 0), e.way, 0.8)), 0.026)], () => 0.0046, "lupinPod");
            continue;
          }
          const open = openAt(f), wide = 0.5 * RING.wide * m * (0.6 + 0.4 * open), high = RING.high * m, hand = q % 4 < 2 ? 1 : -1;
          part(pen, FLOWER, Math.min(0.9, fresh + 0.05 + 1.05 * late + 0.1 * own), 0.003);
          // (A band as the pen draws it, every other pair the other way round.)
          const c = [0, 1].flatMap((v) => [-1, 1].map((u) => pen.point(add(add(e.at, e.way, (v - RING.foot) * high), aside, off * (1 - 2 * v)), e.way, RING.cells[q % 2], 0.5 + 0.44 * u * hand, v, HERB_SETUP.band, u * wide)));
          pen.face(c[0], c[1], c[2], c[1], c[3], c[2]);
        }
        continue;
      }
      // Far off its open flowers, as often as there is stem left, the older ones apart.
      for (let top = shut + 0.02; top > gone + 0.01;) {
        const low = Math.max(top > gone + 0.17 ? gone + 0.13 : gone, top - (v1 - v0) * k);
        part(pen, FLOWER, Math.min(0.9, fresh + 0.07 + 1.05 * ((low + top) / 2 - gone)), 0.003);
        spireOf(pen, path, start, "lupinSpire", [[low, top, v1 - (top - low) / k, v1, SPIRE.wide * (1.66 - 0.4 * top)]]);
        top = low;
      }
      continue;
    }
    // (The stem goes on to the tip, thinner among the flowers: what is left before and after them.)
    stalk(pen, [path[bare], ...path.slice(bare + 1, 9), along(path, 0.955).at], 0.0023, 0.0011, "stemPoppy", tier);
    // The rings of flowers, closer together and smaller toward the tip. Each stands in the gaps of the one below it, or the stem would show through them all in one line.
    for (let f = 0.012, q = 0, ring = rnd() * TAU; f < tip + 0.02; q++) {
      const e = on(f), size = (1.3 - 0.32 * f) * (0.95 + 0.1 * rnd()), many = f < 0.3 ? 6 : 7;
      ring += (0.5 + 0.16 * (rnd() - 0.5)) * (TAU / many);
      for (let i = 0; i < many; i++) {
        const own = fork(rnd), y = ring + ((i + (own() - 0.5) * 0.4) / many) * TAU, out = squared(e.way, toward(y, 0)), at = add(add(e.at, e.way, (own() - 0.5) * 0.009), out, 0.0015), late = f - gone + (own() - 0.5) * 0.02, open = openAt(f + (own() - 0.5) * 0.05);
        if (late < 0) {
          // (Its flowers are over: a green pod, silky, that stands up as it swells. One in six came to nothing.)
          if (own() < 0.16) continue;
          const pod = 0.021 + 0.011 * own();
          part(pen, FLOWER, 0.36, 0.002);
          pen.leaf(at, unit(add(out, e.way, 0.35 + 0.5 * own())), e.way, { long: pod, wide: pod * 0.36, cell: "lupinPod", seg: 1, cols: 2, fold: -0.9 });
          continue;
        }
        if (open > 0) {
          // (The oldest droop and shrink a little, the youngest still stand up along the stem, half folded.)
          const old = Math.max(0, 1 - (late + fresh) * 6), lift = -0.12 - 0.35 * old + 0.75 * (f / shut) ** 2 + 0.5 * (1 - open) + (own() - 0.5) * 0.35, ahead = unit(add(out, e.way, lift));
          part(pen, FLOWER, Math.min(0.89, Math.max(0.03, fresh + 0.05 + 1.05 * late + (own() - 0.5) * 0.22)), 0.0014);
          pea(pen, at, ahead, squared(ahead, e.way), size * (0.93 + 0.14 * own()) * (1 - 0.12 * old) * (0.72 + 0.28 * open), open);
        } else {
          const near = Math.max(0, (f - shut) / (tip - shut)), bud = (0.0192 - 0.0076 * near) * (0.9 + 0.2 * own()), ahead = unit(add(out, e.way, 0.5 + 1.3 * near));
          part(pen, FLOWER, 0.9 + 0.1 * own(), 0.0012);
          pen.leaf(add(at, out, 0.003), ahead, squared(ahead, out), { long: bud, wide: bud * 0.8, cell: near + 0.3 * (own() - 0.5) > 0.42 ? "lupinBudGreen" : "lupinBud", seg: 1, cols: 2, fold: -0.75 });
        }
      }
      f += step(f);
    }
    // (The tip: buds pressed to the stem, green yet.)
    const e = on(tip - 0.01);
    part(pen, FLOWER, 0.97, 0.002);
    for (let k = 0; k < 3; k++) pen.leaf(e.at, e.way, toward(k * 1.047 + yaw, 0), { long: 0.0445, wide: 0.026, cell: "lupinTip", seg: 2, cols: 2, fold: 0.15 });
    // (Once the flowers are over: pods along all of it.)
    for (let k = 0; k < 20; k++) {
      const own = fork(rnd), g = on(gone + 0.03 + 0.036 * k), y = k * TURN + own(), out = squared(g.way, toward(y, 0)), pod = 0.038 - 0.0009 * k;
      part(pen, SEED, 0.02 + 0.3 * own() * (1 - k / 20), 0.002);
      pen.leaf(g.at, unit(add(out, g.way, 0.5 + 0.5 * own())), g.way, { long: pod, wide: pod * 0.36, cell: "lupinPod", seg: 1, cols: 2, fold: -0.9 });
    }
  }
};

/** Fireweed: straight red stems thick with narrow leaves; above them the loose spire, long pods below, open flowers, then hanging buds; before it flowers, leaves to the tip. In autumn the pods split and let go their silk. */
const fireweed: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  for (let s = 0; s < 3; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, tall = [1.34, 1.14, 0.95][s] * (0.94 + 0.08 * rnd()), r = s ? 0.07 + 0.06 * rnd() : 0.01, start = 0.63 + 0.04 * rnd(), span = (1 - start) * tall;
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.45 + 0.08 * rnd()), tall, 10, 0.1, rnd, 0.04);
    const thick = (t: number) => (t < start ? 0.0042 - 0.0014 * (t / start) : 0.0028 - 0.0019 * ((t - start) / (1 - start)));
    if (tier === 2) {
      // (The picture of a whole leafy stem, with the stem in it, twice; the top of it until there are flowers.)
      part(pen, LEAF, 0.8, 0.006);
      spireOf(pen, path, 0, "fireweedShoot", [[0.02, start * 0.52, 0.02, 0.6, 0.16], [start * 0.52, start + 0.02, 0.08, 0.6, 0.15]]);
      part(pen, LEAF, SPROUT, 0.005);
      spireOf(pen, path, 0, "fireweedShoot", [[start + 0.02, 1.02, 0.55, 1, 0.095]]);
    } else { part(pen, STEM, 0.5, 0); if (tier) pen.tube(thinned(path, 3), (t) => thick(t) * 0.55, "stemFireweed", 3); else pen.band(path, thick, "stemFireweed"); }
    const many = 36, blade = tier ? "fireweedLeafAfar" : "fireweedLeaf";
    for (let i = 0; i < many; i++) {
      const own = fork(rnd), e = along(path, 0.06 + (start - 0.05) * (i / many)), y = yaw + i * 2.4 + own() * 0.5, long = 0.07 + 0.085 * Math.sin(Math.PI * ((i + 2) / (many + 4))) + 0.02 * own();
      if (tier === 2) continue;
      // (The middle shape has all of them: half as many, twice as wide, would be another plant's.)
      part(pen, LEAF, lasting(own()), 0.006);
      bear(pen, tier, e.at, unit(add(e.way, toward(y, 0), 1.3 + 0.9 * own())), unit(add(UP, toward(own() * TAU, 0), 0.3)), { long, wide: long * (tier ? 0.115 : 0.17), cell: blade, cols: 2, sag: 0.5 + 0.7 * own(), fold: 0.3, seg: 3 });
    }
    if (tier < 2) foliage(pen, tier, path, start, yaw, 0.3, { many: 24, more: 24, long: 0.13, young: 0.115, slim: 0.19, seg: 3, cell: blade, tuft: "fireweedTuft", crown: 0.075 });
    if (tier) {
      // (No dice here: the near spire has thrown none for this, and theirs would no longer be the same plant.)
      part(pen, FLOWER, 0.3, 0.004);
      spireOf(pen, path, start, "fireweedSpire", [[0.68, 1.01, 0.66, 1, span * 0.28]]);
      if (tier === 2) {
        // (The photographed spire has few flowers open and long pods below them: its open ones are there again and again, every other time head down, as often as the stem is long.)
        const open = Math.max(3, Math.round((span * 0.53) / 0.055)), step = 0.53 / open;
        spireOf(pen, path, start, "fireweedSpire", [[0, 0.17, 0.05, 0.3, 0.115], ...Array.from({ length: open }, (_, k) => [0.16 + step * k, 0.165 + step * (k + 1), k % 2 ? 0.655 : 0.41, k % 2 ? 0.41 : 0.655, 0.09 - 0.026 * ((k + 0.5) / open)] as const)]);
      }
      for (let k = 0; k < (tier === 1 ? 5 : 2); k++) { const e = along(path, start + (1 - start) * (0.1 + k * (tier === 1 ? 0.16 : 0.36))); part(pen, SEED, 0.1 + 0.6 * ((yaw + k * 0.618) % 1), 0.004); pen.card(e.at, span * 0.24, span * 0.24, "fireweedSilk", -span * 0.03); }
      if (tier === 2) continue;
    }
    const on = (f: number) => along(path, start + (1 - start) * f), flowers = 30, buds = 26;
    for (let k = 0; k < 13; k++) { // (the first to flower: long pods, held out and up, a little bent, the lowest the reddest; no two at one angle)
      const e = on(0.26 * ((k + 0.6 * rnd()) / 13)), y = yaw + k * TURN + rnd(), long = (0.072 - 0.0024 * k) * (0.72 + 0.45 * rnd()), out = toward(y, 0), dir = unit(add(e.way, out, 0.5 + 0.9 * rnd())), foot = add(e.at, unit(add(out, e.way, 0.5)), 0.012), bent = long * (0.16 * rnd() - 0.04);
      part(pen, FRUIT, rnd() * 0.5, 0.003);
      if (tier) { pen.band([e.at, add(foot, dir, long)], () => 0.0016, "fireweedPod"); continue; }
      pen.band([e.at, foot], () => 0.0006, "fireweedPod", 0, 0.1, 0.2);
      pen.band([foot, add(add(foot, dir, long * 0.35), out, bent * 0.7), add(add(foot, dir, long * 0.7), out, bent), add(foot, dir, long)], (t) => 0.0007 + 0.0009 * Math.sin(Math.PI * (0.1 + 0.8 * t)), "fireweedPod", 0, 0.03, 0.97, true);
    }
    for (let k = 0; k < flowers; k++) {
      // (Set round the stem without a gap, but by no rule. The lowest are going over: they close, and hang.)
      const f = 0.16 + 0.53 * ((k + 0.7 * rnd()) / flowers), e = on(f), y = yaw + 1.1 + k * TURN + (rnd() - 0.5) * 0.9, over = Math.max(0, 1 - k / 4.5) * (0.5 + 0.5 * rnd()), out = toward(y, 0.3 - 0.75 * over - 0.3 * rnd()), reach = (0.034 - 0.013 * f) * (0.85 + 0.3 * rnd()), size = (0.0192 - 0.0046 * f) * (0.86 + 0.26 * rnd()) * (1 - 0.25 * over), tone = 0.08 + 0.75 * rnd(), at = add(e.at, out, reach);
      const n = unit(add(add(out, UP, 0.25 * rnd() - 0.1), toward(y + 1.57, 0), (rnd() - 0.5) * 0.7)), cup = 0.1 + 0.3 * rnd() + 1.1 * over, spin = (rnd() - 0.5) * 0.9;
      if (tier) {
        // (The same flowers, each one flat picture, a petal to a corner.)
        const up = turned(squared(n, UP), n, spin), side = cross(up, n), half = size * (1 - 0.3 * over), mid = add(at, n, size * cup * 0.6);
        part(pen, FLOWER, tone, 0.003);
        const c = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([u, v]) => pen.point(add(add(mid, side, u * half), up, v * half), unit(add(add(n, side, u * 0.35), up, v * 0.35)), "fireweedFlower", 0.5 + 0.5 * u, 0.5 + 0.5 * v));
        pen.face(c[0], c[1], c[2], c[1], c[3], c[2]);
        continue;
      }
      part(pen, FRUIT, tone * 0.6, 0.002);
      pen.band([e.at, add(add(e.at, out, reach * 0.35), UP, 0.0026), add(add(e.at, out, reach * 0.7), UP, 0.0024), at], (t) => 0.0007 + 0.0005 * t, "fireweedPod", 0, 0.1, 0.9, true);
      part(pen, FLOWER, tone, 0.003);
      // (The four broad petals stand forward, the narrow sepals between them back.)
      rings(pen, at, n, Math.PI / 2 + spin, 8, [[0, 0, 0, 0], [size * 0.5, size * 0.1, -0.2, 0.5], [size * (1 - 0.4 * over), size * cup, -0.4, 1]], "fireweedFlower", (a, q) => (q > 0.4 ? -0.16 * size * q * Math.cos(4 * a) : 0));
    }
    if (tier) continue;
    // (The buds, each on its stalk, smaller and closer up the stem, hang; at the tip they are too small and close for that, and are the picture of a whole spire's.)
    for (let k = 0; k < buds; k++) {
      const g = k / buds, f = 0.655 + 0.16 * g, e = on(f), y = yaw + k * TURN + rnd() * 0.4, small = 1 - 0.36 * g, long = 0.041 * small * (0.9 + 0.2 * rnd());
      part(pen, HEART, 0.05 + 0.6 * rnd(), 0.002);
      for (const up of [toward(y + 1.57, 0), UP]) pen.leaf(e.at, unit(add(toward(y, 0), e.way, 0.25 + 0.35 * g)), up, { long, wide: long * 0.27, cell: "fireweedBud", seg: 2, cols: 1, sag: 1.1 + 1.5 * g });
    }
    const e0 = on(0.79);
    part(pen, HEART, 0.03, 0.002);
    for (let k = 0; k < 3; k++) pen.leaf(e0.at, unit(add(e0.way, on(0.95).way)), toward(k * 1.047 + yaw, 0), { long: span * 0.215, wide: span * 0.31, cell: "fireweedSpire", seg: 1, cols: 2, fold: 0.15, v0: 0.785 });
    for (let k = 0; k < 11; k++) {
      const e = on(0.03 + 0.062 * k), y = yaw + 0.6 + k * 2.4 + rnd(), long = 0.085 * (1 - 0.045 * k) * (0.85 + 0.3 * rnd()), dir = unit(add(e.way, toward(y, 0), 0.7 + 0.4 * rnd()));
      part(pen, SEED, 0.05 + 0.75 * rnd(), 0.004);
      for (const up of [toward(y + 1.57, 0), toward(y, 0)]) pen.leaf(e.at, dir, up, { long, wide: long * 0.6, cell: "fireweedSilk", seg: 1, cols: 1 });
    }
  }
};

/** Sunflower: one thick rough stem, big heart-shaped leaves on long stalks, and the heavy head that nods: a domed plate of florets, two rows of golden rays, green bracts behind. */
const sunflower: Grower = (pen, dice, tier) => {
  const face = 0.7 * (dice() - 0.5), tall = 1.84 + 0.12 * dice(), path = course([0, 0, 0], toward(face + 2.6, 1.5), tall, 10, 0.05, fork(dice), 0.03), size = 0.92 + 0.2 * dice();
  // The neck, over toward the light and a little past level.
  let way = along(path, 1).way;
  for (let k = 0; k < 6; k++) { way = unit(add(way, unit([Math.cos(face), -0.35, Math.sin(face)]), 0.2 + 0.07 * k)); path.push(add(path[path.length - 1], way, 0.03 - 0.0025 * k)); }
  const n = unit(add([Math.cos(face), 0, Math.sin(face)], UP, -0.12 - 0.22 * dice())), top = path[path.length - 1], at = add(top, n, 0.02), trunk = (t: number) => 0.0145 * (1 - 0.5 * t + 0.42 * Math.max(0, (t - 0.72) / 0.28) ** 2);
  part(pen, STEM, 0.5, 0);
  if (tier) pen.band(tier === 1 ? thinned(path, 2) : thinned(path, 5), (t) => trunk(t) * (tier === 1 ? 1 : 1.2), "stemSunflower"); else pen.tube(path, trunk, "stemSunflower", 7);
  for (let i = 0; i < 16; i++) {
    const rnd = fork(dice), t = 0.12 + 0.84 * (i / 16), e = along(path, t * (10 / 16) + 0.01), y = face + 0.8 + i * 2.4 + rnd() * 0.5, long = 0.42 * (0.52 + 0.56 * Math.sin(Math.PI * Math.min(1, 0.22 + 0.76 * (i / 16)))) * (0.9 + 0.2 * rnd()), arm = course(e.at, toward(y, 0.62 + 0.25 * rnd()), 0.07 + 0.06 * rnd(), 2, 0, rnd, 0.05);
    if (tier === 2 && i % 2) continue;
    const dir = unit(add(arm[2], arm[1], -1));
    if (tier < 2) stalk(pen, [...arm, add(arm[2], dir, long * 0.2)], 0.0046, 0.0028, "stemSunflower", tier); // (on over the one in the leaf's picture, to where the blade begins)
    part(pen, LEAF, rnd(), 0.012);
    pen.leaf(tier === 2 ? e.at : arm[2], dir, UP, { long, wide: long * (tier === 2 ? 0.95 : 0.84), cell: "sunflowerLeaf", seg: [4, 2, 1][tier], cols: [4, 2, 1][tier], sag: 1.5 + 0.7 * rnd(), fold: 0.26, wave: tier ? 0 : 0.025 });
  }
  const spin = dice() * TAU, back: V3 = [-n[0], -n[1], -n[2]], rnd = fork(dice);
  part(pen, LEAF, 0.45, 0.002);
  if (tier === 2) pen.dome(add(at, n, -0.012), back, 0.085 * size, 0, "sunflowerBack", spin, 1);
  else rings(pen, add(at, n, -0.004), back, spin, tier ? 6 : 11, [[0, 0.012, 0, 0], [0.045 * size, 0.008, 0.5, 0.5], [0.088 * size, -0.012, 1, 1]], "sunflowerBack");
  if (tier === 0) rings(pen, add(at, n, 0.003), n, spin, 8, [[0, 0.006, 0, 0.3], [0.055 * size, 0.002, 0.3, 0.55]], "sunflowerBack"); // (green still, before it opens)
  if (tier === 2) {
    part(pen, FLOWER, 0.05, 0.002);
    pen.dome(add(at, n, 0.008), n, 0.145 * size, 0, "sunflowerHead", spin, 1);
    part(pen, FRUIT, 0.02, 0.002);
    pen.dome(add(at, n, 0.011), n, 0.066 * size, 0, "sunflowerDisc", spin, 1);
    return;
  }
  part(pen, FRUIT, 0.02, 0.001);
  if (tier) rings(pen, add(at, n, 0.002), n, spin, 8, [[0, 0.016, 0, 0], [0.064 * size, 0.008, 0.6, 0.97]], "sunflowerDisc");
  else rings(pen, at, n, spin, 16, [[0, 0.0125, 0, 0], [0.022 * size, 0.016, -0.05, 0.34], [0.046 * size, 0.0145, 0.35, 0.7], [0.06 * size, 0.008, 0.9, 0.9], [0.066 * size, 0.0, 1.4, 1]], "sunflowerDisc");
  for (let row = 0; row < 2; row++) {
    const count = row ? 15 : 18;
    for (let k = 0; k < count; k++) {
      const q = spin + ((k + row * 0.5 + (rnd() - 0.5) * 0.35) / count) * TAU, rise = (row ? 0.34 : 0.1) + 0.24 * rnd(), dir = about(n, q, rise), long = (0.092 + 0.018 * rnd()) * size * (row ? 0.92 : 1);
      part(pen, FLOWER, 0.06 + 0.7 * rnd(), 0.003); pen.phase = spin + k;
      const curl = -0.35 + 0.9 * rnd(), twist = (rnd() - 0.5) * 0.7, root = add(add(at, dir, 0.054 * size), n, row ? 0.003 : -0.002), cell: HerbCellName = k % 3 ? "sunflowerRayA" : "sunflowerRayB";
      // (Farther off the same rays, flat: the picture of a whole head has a smooth round edge.)
      if (tier) pen.leaf(root, about(n, q, rise - curl * 0.5), n, { long: long * 0.98, wide: long * 0.35, cell, seg: 1, cols: 1, v0: 0.11 });
      else pen.leaf(root, dir, n, { long, wide: long * 0.36, cell, seg: 3, cols: 2, curl, fold: 0.3, twist, v0: 0.11 });
    }
  }
};

/**
 * No flower stands in another: bends `path`, whose flower is at `head`, away from those of `heads`, more and more up to its point `bend`, until they are `room` apart.
 * Gives back where the flower is then, and counts it among them.
 */
export const clearOf = (heads: V3[], path: V3[], head: () => V3, room: number, bend = path.length - 1): V3 => {
  for (let turns = 0; turns < 8; turns++) for (const other of heads) {
    const off = add(head(), other, -1), far = Math.hypot(...off), push = unit([off[0], off[1] * 0.4, off[2]]);
    if (far < room) path.forEach((p, i) => { path[i] = add(p, push, (room * 1.03 - far) * 0.6 * Math.min(1, i / bend) ** 1.6); });
  }
  heads.push(head());
  return head();
};

/**
 * Daffodil (Narcissus pseudonarcissus): bulb beside bulb, 25 to 35 cm high. Each has a pale sheath at the ground, three blue-green straps 1 to 1.5 cm
 * wide that stand up out of it side by side, and one straight stem that bends only at its neck. There a dry brown skin, 3 to 4 cm long, still
 * hangs from the bud it wrapped; the flower looks out level, 7 to 8 cm across, a trumpet of 3 cm in six paler petals.
 */
const daffodil: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, bulbs = 6, heads: V3[] = [];
  for (let b = 0; b < bulbs; b++) {
    const rnd = fork(dice), yaw = turn + b * 2.4 + 0.5 * rnd(), r = 0.056 * Math.sqrt((b + 0.25) / bulbs), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], fan = rnd() * TAU, leaves = 3, look = turn + (rnd() - 0.5) * 2.8, tall = 0.27 + 0.075 * rnd(), size = 0.92 + 0.18 * rnd(), tone = 0.04 + 0.8 * rnd(), leafy = fork(rnd);
    for (let i = 0; i < leaves; i++) {
      // (Two back to back and one between them, all in one plane as they come out of the bulb; then each leans its own way.)
      const own = fork(leafy), hand = i - 1, long = (0.27 + 0.1 * own()) * (hand ? 1 : 0.86), dir = unit(add(add(add(UP, toward(fan, 0), hand * (0.14 + 0.24 * own())), toward(yaw, 0), 0.1 + 0.16 * own()), toward(fan + 1.57, 0), (own() - 0.5) * 0.26)), limp = own();
      if ((tier === 1 && i === 1) || (tier === 2 && i)) continue;
      part(pen, LEAF, own(), 0.004);
      strap(pen, add(foot, toward(fan, 0), hand * 0.0036), dir, toward(fan, 0.2), { long, wide: [0.0125, 0.0165, 0.034][tier], cell: "stemDaffodil", seg: [6, 2, 1][tier], sag: limp > 0.8 ? 1.5 : 0.12 + 0.6 * limp, fold: tier ? 0 : 0.35, twist: (own() - 0.5) * 1.9, tip: 0.8 });
    }
    // (The sheath: the ground's end of the bulb's own dry coat.)
    if (tier === 0) { part(pen, LEAF, 0.2, 0); pen.gloss = -0.8; for (const q of [0, Math.PI]) strap(pen, add(foot, toward(fan + 1.57 + q, 0), 0.0042), unit(add(UP, toward(fan + 1.57 + q, 0), 0.12)), toward(fan + 1.57 + q, 0), { long: 0.034 + 0.012 * leafy(), wide: 0.013, cell: "bulbSheath", seg: 2, fold: 0.7, tip: 0.55 }); pen.gloss = 0; }
    const path = course(foot, unit(add(UP, toward(yaw, 0), 0.05 + 0.13 * rnd())), tall, 4, 0.02, rnd, 0.012);
    let way = along(path, 1).way; const out = toward(look, -0.1);
    for (let k = 0; k < 4; k++) { way = unit(add(way, out, 0.5)); path.push(add(path[path.length - 1], way, 0.0068)); }
    clearOf(heads, path, () => add(path[8], out, 0.02), 0.09, 4);
    stalk(pen, tier === 2 ? path.slice(0, 5) : path, 0.0031, 0.0023, "stemDaffodil", tier);
    const n = unit(add(toward(look, -0.14 + 0.24 * rnd()), way, 0.25)), top = path[path.length - 1], spin = rnd() * TAU, mouth = add(top, n, 0.004);
    part(pen, FLOWER, tone, 0.003);
    if (tier === 2) { pen.dome(add(mouth, n, 0.01), n, 0.042 * size, 0, "daffodilFront", spin, 1); continue; }
    const trumpet = outline([[0, 0.05, 0.08], [0.28, 0.22, 0.16], [0.62, 0.5, 0.215], [0.84, 0.7, 0.265], [0.94, 0.83, 0.42], [1, 0.94, 0.38]]);
    for (let k = 0; k < 6; k++) {
      const inner = k % 2, long = (0.036 + 0.003 * rnd()) * size, round = spin + (k / 6) * TAU + (rnd() - 0.5) * 0.12, rise = 0.05 + 0.3 * rnd(), curl = -0.3 + 0.8 * rnd(), twist = (rnd() - 0.5) * 0.7;
      pen.phase = tone * 40 + k;
      // (Farther off the same six, flat: a picture of the whole front would show its trumpet from behind as well.)
      pen.leaf(add(mouth, n, inner ? 0.0015 : 0), about(n, round, tier ? rise - curl / 3 : rise), n, { long, wide: long * 0.63, cell: "daffodilTepal", ...(tier ? { seg: 1, cols: 1 } : { seg: 3, cols: 2, curl, fold: 0.28, twist }) });
    }
    if (!tier) {
      // (Behind them the green of the ovary, where the stem comes in, and at the crook the dry skin.)
      part(pen, HEART, tone, 0.003);
      body(pen, add(top, n, -0.011), n, 0.0155, [[0, 0.0022], [0.45, 0.0046], [1, 0.0036]], "stemDaffodil", 8, (t, c) => [0.5 + 0.4 * c, 0.4 + 0.1 * t]);
      part(pen, HEART, tone, 0.004); pen.gloss = -0.9;
      const crook = path[path.length - 4], back = unit(add(UP, out, 0.3));
      for (const [lift, wide] of [[0.12, 0.013], [0.42, 0.009]]) strap(pen, crook, unit(add(back, out, lift)), unit(add(UP, out, -1)), { long: 0.034 + 0.008 * rnd(), wide, cell: "bulbSheath", seg: 3, sag: 1.1, fold: 0.8, twist: (rnd() - 0.5) * 1.2, tip: 0.06 });
      pen.gloss = 0;
    }
    part(pen, FLOWER, tone, 0.003);
    body(pen, mouth, n, 0.031 * size, tier ? [[0, 0.007], [0.7, 0.0088], [1, 0.0162]] : [[0, 0.006], [0.28, 0.0072], [0.62, 0.0084], [0.84, 0.0104], [0.94, 0.0138], [1, 0.0168]], "daffodilTrumpet", tier ? 6 : 12, trumpet);
    part(pen, HEART, tone, 0.003);
    rings(pen, add(mouth, n, 0.013 * size), n, spin, 6, [[0, 0.003, 0, 0], [0.0074, 0, 0.3, 0.17]], "daffodilFront"); // (down in the throat)
  }
};

/**
 * Snowdrop (Galanthus nivalis): a tight bunch of bulbs, 10 to 15 cm high. Out of one sheath each sends two narrow grey-green straps, 5 to 6 mm wide and
 * blunt at the tip, and one stem; from the crook of a green spathe hangs one bell, three long white petals round a small green-marked cup.
 */
const snowdrop: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, bulbs = 13, heads: V3[] = [];
  for (let s = 0; s < bulbs; s++) {
    const rnd = fork(dice), yaw = turn + 0.9 + s * 2.4 + 0.5 * rnd(), f = Math.sqrt((s + 0.3) / bulbs), r = 0.031 * f, foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], fan = rnd() * TAU, look = yaw + (rnd() - 0.5) * 2.4, tall = 0.098 + 0.04 * rnd(), tone = 0.04 + 0.85 * rnd(), size = 0.9 + 0.2 * rnd(), leafy = fork(rnd);
    for (const hand of [-1, 1]) {
      const own = fork(leafy), long = 0.066 + 0.045 * own(), dir = unit(add(add(add(UP, toward(fan, 0), hand * (0.16 + 0.3 * own())), toward(yaw, 0), 0.16 + 0.42 * f * own()), toward(fan + 1.57, 0), (own() - 0.5) * 0.3));
      if ((tier === 1 && hand > 0 && s % 2) || (tier === 2 && (hand > 0 || s % 3))) continue;
      part(pen, LEAF, own(), 0.002);
      strap(pen, add(foot, toward(fan, 0), hand * 0.0016), dir, toward(fan, 0.2), { long, wide: [0.0058, 0.0088, 0.017][tier], cell: "stemDaffodil", seg: [4, 2, 1][tier], sag: 0.2 + 0.8 * own(), fold: tier ? 0 : 0.3, twist: (own() - 0.5) * 1.1, tip: 0.86 });
    }
    // (The pale sheath they all come out of.)
    if (tier === 0) { part(pen, LEAF, 0.3, 0); pen.gloss = -0.7; strap(pen, add(foot, toward(fan + 1.57, 0), 0.0024), unit(add(UP, toward(fan + 1.57, 0), 0.1)), toward(fan + 1.57, 0), { long: 0.02 + 0.008 * leafy(), wide: 0.0082, cell: "bulbSheath", seg: 1, fold: 0.7, tip: 0.5 }); pen.gloss = 0; }
    const path = course(foot, unit(add(add(UP, toward(yaw, 0), 0.3 * f), toward(look, 0), 0.08)), tall, 4, 0.06, rnd, 0.02), tip = path[4], out = toward(look, 0);
    for (const [far, up] of [[0.004, 0.0085], [0.0095, 0.0115], [0.015, 0.0085], [0.0175, 0.002]]) path.push(add(add(tip, out, far), UP, up));
    clearOf(heads, path, () => add(path[8], UP, -0.012), 0.022, 4);
    if (tier === 2 && s % 2) continue;
    stalk(pen, tier === 2 ? path.slice(0, 5) : path, 0.0014, 0.0006, "stemDaffodil", tier);
    const top = path[path.length - 1], n = unit(add([0, -1, 0], out, 0.1 + 0.35 * rnd())), spin = rnd() * TAU;
    if (tier === 2) { part(pen, FLOWER, tone, 0.002); const w = 0.027 * size; pen.card(top, w, w * 1.25, "snowdropFlower", -w * 1.2); continue; }
    const open = 0.72 + 0.45 * rnd(), cup = 1.62 - 0.92 * open; // (the wider its petals stand, the more is seen of the cup in them)
    if (tier) {
      // (The same three petals, flat: a picture of one flower would have them all alike.)
      part(pen, HEART, tone, 0.002); pen.band([add(top, n, -0.001), add(top, n, 0.0062)], () => 0.0021, "stemDaffodil", 0, 0.4, 0.5);
      part(pen, FLOWER, tone, 0.002);
      for (let k = 0; k < 3; k++) pen.leaf(add(top, n, 0.0052), about(n, spin + (k / 3) * TAU, open + 0.3), n, { long: 0.0235 * size, wide: 0.011 * size, cell: "snowdropPetal", seg: 1, cols: 1 });
      continue;
    }
    part(pen, LEAF, 0.35, 0.001);
    strap(pen, tip, unit(add(UP, out, 0.25)), out, { long: 0.026, wide: 0.0042, cell: "stemDaffodil", seg: 2, sag: 0.6 }); // (the sheath it came out of)
    part(pen, HEART, tone, 0.002);
    body(pen, add(top, n, -0.0012), n, 0.007, [[0, 0.0007], [0.5, 0.0023], [1, 0.0019]], "stemDaffodil", 4, (t, c) => [0.5 + 0.4 * c, 0.4 + 0.1 * t]);
    body(pen, add(top, n, 0.0055), n, 0.0105 * size, [[0, 0.0018 * cup], [0.5, 0.0042 * cup], [1, 0.0052 * cup]], "snowdropCup", 8, outline([[0, 0.95, 0.13], [0.5, 0.5, 0.37], [1, 0.06, 0.43]]));
    part(pen, FLOWER, tone, 0.002);
    for (let k = 0; k < 3; k++) { const dir = about(n, spin + (k / 3) * TAU, open), long = 0.0235 * size; pen.leaf(add(top, n, 0.0052), dir, n, { long, wide: long * 0.5, cell: "snowdropPetal", seg: 3, cols: 2, curl: -0.75, fold: 0.5 }); }
  }
};

/** A jointed stem's strip: its picture, and where on it lie the ring under a sheath, the tips of that sheath's teeth and the ring under the next. */
type Joints = readonly [HerbCellName, number, number, number];
/**
 * A horsetail's stem: jointed, a toothed sheath on every joint, and from under each a whorl of fine green rods, longest a third of the way up; the
 * joints closer together toward the tip.
 */
const jointed = (pen: Pen, tier: HerbTier, foot: V3, dir: V3, o: { tall: number; joints: number; bare: number; girth: number; rods: number; reach: number; rise: number; droop: number; thick: number; skin: Joints; sheath: number; lean: number }, rnd: () => number): V3[] => {
  const line = course(foot, dir, o.tall, 6, 0.1, rnd, o.lean), path = Array.from({ length: o.joints + 1 }, (_, j) => along(line, 1 - (1 - j / o.joints) ** 1.45).at), half = (t: number) => o.girth * (1 - 0.74 * t ** 1.4), [cell, ring, teeth, end] = o.skin;
  part(pen, STEM, 0.5, 0);
  if (tier) pen.band(tier === 2 ? [path[0], path[o.joints >> 1], path[o.joints]] : thinned(path, 4), (t) => half(t) * (tier === 2 ? 1.6 : 1), cell, 0, teeth, end);
  // (Joint by joint: each sheath a little wider than the bare stem over it, which is grooved and the same all the way.)
  else for (let j = 0; j < o.joints; j++) {
    const r = half(j / o.joints), a = path[j], b = path[j + 1], long = Math.hypot(...add(b, a, -1)), top = mixed(a, b, Math.min(0.75, (o.sheath * r * 2) / long));
    pen.band([a, top], (t) => r * (1.12 + 0.14 * t), cell, 0, ring, teeth);
    pen.band([top, b], () => r, cell, 0, teeth, end);
  }
  // Farther off fewer rods stand for all of them, as much thicker (a cut-out of rods this fine clots into leaves far off).
  for (let j = o.bare; j < o.joints; j++) {
    const t = Math.hypot(...add(path[j], foot, -1)) / o.tall, at = path[j], up = chord(path, j / o.joints).way, own = fork(rnd), first = own() * TAU, long = o.reach * Math.min(1, 0.5 + 1.9 * Math.max(0, t - 0.1)) * Math.max(0.07, 1 - Math.max(0, (t - 0.32) / 0.74) ** 1.7), brush = o.rods > 14, count = tier === 0 ? o.rods : tier === 1 ? (brush ? 9 : 4) : 2;
    if (tier === 2 && j % (brush ? 2 : Math.ceil(o.joints / 7))) continue;
    part(pen, STEM, own(), 0);
    for (let k = 0; k < count; k++) {
      const yaw = first + ((k + own() * 0.45) / count) * TAU, out = squared(up, toward(yaw, 0)), l = long * (0.82 + 0.26 * own()), rise = o.rise + 0.22 * (own() - 0.5), a = add(at, out, half(j / o.joints) * 0.7);
      // (Up from under its sheath and out in one even bow; the long ones hang a little at their tips.)
      const mid = add(add(a, out, l * 0.5 * Math.cos(rise)), up, l * 0.5 * Math.sin(rise)), tip = add(add(add(mid, out, l * 0.5 * Math.cos(rise + 0.12)), up, l * 0.5 * Math.sin(rise + 0.12)), UP, -o.droop * l * (0.6 + 0.8 * own()));
      pen.band(tier || (brush && k % 3) ? [a, tip] : [a, mid, tip], (q) => (tier ? o.thick * 1.3 : o.thick * (1 - 0.62 * q * q)) * [1, brush ? 1.8 : 2.4, 7][tier], "stemHorsetail", 0.003, 0.17, 0.47);
    }
  }
  return path;
};

/** Field horsetail (Equisetum arvense): 30 to 50 cm. A green stem 3 to 5 mm thick, 8 to 12 rods a whorl; a cone at the tip of some. */
const horsetail: Grower = (pen, dice, tier) => {
  // (Sixty whorls: their rods are bowed by the places they are given.)
  pen.supple = false;
  const turn = dice() * TAU;
  for (let s = 0; s < 3; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.3, tall = [0.49, 0.41, 0.33][s] * (0.94 + 0.1 * rnd()), r = s ? 0.03 + 0.03 * rnd() : 0.004, tone = rnd();
    const path = jointed(pen, tier, [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.4 + 0.12 * rnd()), { tall, joints: Math.round(tall / 0.026), bare: 2, girth: 0.0024, rods: 11, reach: 0.118 * (tall / 0.49), rise: 0.72, droop: 0.05, thick: 0.00062, skin: ["stemHorsetail", 0.016, 0.17, 0.47], sheath: 1.7, lean: 0.03 }, rnd);
    if (s === 0) { part(pen, HEART, tone * 0.5, 0.002); const e = along(path, 1); if (tier) pen.card(e.at, 0.009, 0.022, "horsetailCone", -0.002); else body(pen, e.at, e.way, 0.022, [[0, 0.0028], [0.25, 0.0042], [0.65, 0.0038], [1, 0.0008]], "horsetailCone", 8, outline([[0, 0.05, 0.24], [0.25, 0.25, 0.29], [0.65, 0.65, 0.28], [1, 0.94, 0.06]])); }
  }
};

/**
 * Great horsetail (Equisetum telmateia): 0.9 to 1.5 m, and nothing like the small one. A stem a finger thick, ivory white, with a long dark-toothed sheath
 * on each joint, and whorls of twenty to forty thin green rods, 12 to 18 cm long, that spread nearly level and hang at their ends: a bottle brush.
 */
const giantHorsetail: Grower = (pen, dice, tier) => {
  pen.supple = false;
  const turn = dice() * TAU;
  for (let s = 0; s < 2; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.6, tall = [1.3, 0.92][s] * (0.94 + 0.1 * rnd()), r = s ? 0.1 + 0.05 * rnd() : 0.004;
    jointed(pen, tier, [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.46 + 0.08 * rnd()), { tall, joints: [28, 21][s], bare: 3, girth: [0.0062, 0.0048][s], rods: 36, reach: 0.185 * (0.6 + 0.4 * (tall / 1.3)), rise: 0.3, droop: 0.16, thick: 0.0011, skin: ["stemHorsetailPale", 0.25, 0.755, 0.98], sheath: 2.2, lean: 0.02 }, rnd);
  }
};

/** Lotus: y = 0 is the water. Round leaves like shallow bowls on prickly stalks above it, the youngest flat upon it; over them the flowers, and the shower-head pods that follow. */
const lotus: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, bed = -0.35;
  for (let i = 0; i < 9; i++) {
    const rnd = fork(dice), flat = i > 5, yaw = turn + i * 2.4 + rnd() * 0.6, r = flat ? 0.55 + 0.25 * rnd() : 0.1 + 0.42 * Math.sqrt(i / 6) * (0.8 + 0.4 * rnd()), high = flat ? 0.012 : 0.36 + 0.42 * rnd(), size = (flat ? 0.13 : 0.2) + 0.075 * rnd();
    const at: V3 = [Math.cos(yaw) * r, high, Math.sin(yaw) * r], n = flat ? UP : unit(add(UP, toward(rnd() * TAU, 0), 0.12 + 0.42 * rnd())), foot: V3 = [at[0] * 0.75, bed, at[2] * 0.75], spin = rnd() * TAU, tone = rnd();
    if (!flat) { part(pen, STEM, 0.5, 0); const bow = add([(foot[0] + at[0]) / 2, (bed + high) / 2, (foot[2] + at[2]) / 2], toward(yaw + 1.3, 0), 0.02); pen.band(tier === 2 ? [foot, at] : [foot, bow, add(at, n, -0.02 * (tier ? 0 : 1) - size * 0.12), add(at, n, -size * 0.13)], (t) => 0.0052 - 0.0012 * t, "stemLotus"); }
    part(pen, LEAF, tone, flat ? 0 : 0.008);
    if (tier === 2) { pen.dome(at, n, size * 1.02, 0, "lotusLeaf", spin, 1); continue; }
    const deep = flat ? 0.01 : 0.13 + 0.12 * rnd(), wave = flat ? 0.01 : 0.05 + 0.05 * rnd();
    rings(pen, at, n, spin, tier ? 8 : 16, tier ? [[0, -size * deep, 0, 0], [size, 0, -deep, 1]] : [[0, -size * deep, 0, 0], [size * 0.3, -size * deep * 0.55, -deep * 1.6, 0.3], [size * 0.68, -size * deep * 0.08, -deep * 0.8, 0.68], [size, size * deep * 0.1, 0.05, 1]], "lotusLeaf", tier ? undefined : (a, q) => size * wave * q * q * (Math.sin(a * 3 + tone * 9) + 0.6 * Math.sin(a * 5 + tone * 23)));
  }
  for (let f = 0; f < 5; f++) {
    // Two open, one in bud, two pods.
    const rnd = fork(dice), kind = [0, 2, 0, 1, 2][f], yaw = turn + 0.9 + f * 2.4 + rnd() * 0.5, r = 0.12 + 0.32 * rnd(), high = (kind === 1 ? 0.72 : 0.84) + 0.17 * rnd(), foot: V3 = [Math.cos(yaw) * r * 0.7, bed, Math.sin(yaw) * r * 0.7], top: V3 = [Math.cos(yaw) * r, high, Math.sin(yaw) * r], mid = add([(foot[0] + top[0]) / 2, (bed + high) / 2, (foot[2] + top[2]) / 2], toward(yaw + 0.8, 0), 0.035);
    const n = unit(add(unit(add(top, mid, -1)), toward(rnd() * TAU, 0), 0.1 + (kind === 2 ? 0.35 : 0.15) * rnd())), spin = rnd() * TAU, tone = kind === 2 ? 0.1 * rnd() : 0.1 + 0.6 * rnd();
    part(pen, STEM, 0.5, 0);
    pen.band(tier === 2 ? [foot, top] : [foot, mid, top], (t) => 0.0056 - 0.0014 * t, "stemLotus");
    if (kind === 2) {
      part(pen, FRUIT, tone, 0.003);
      if (tier) { pen.card(top, 0.088, 0.09, "lotusPodSide", -0.03); continue; }
      body(pen, top, n, 0.052, [[0, 0.007], [0.2, 0.02], [0.55, 0.035], [0.92, 0.0425], [1, 0.0425]], "lotusPodSide", 12, outline([[0, 0.4, 0.06], [0.2, 0.5, 0.22], [0.55, 0.66, 0.36], [0.92, 0.83, 0.43], [1, 0.87, 0.42]]));
      rings(pen, add(top, n, 0.052), n, spin, 11, [[0, 0.003, 0, 0], [0.0445, 0, 0.1, 1]], "lotusPodTop");
      continue;
    }
    if (kind === 1) {
      part(pen, HEART, tone * 0.5, 0.003);
      if (tier) { pen.band([top, add(top, n, 0.095)], () => 0.025, "lotusPetal", 0, 0, 1); continue; }
      for (let k = 0; k < 5; k++) pen.leaf(top, about(n, spin + (k / 5) * TAU, 1.12), n, { long: 0.098, wide: 0.062, cell: "lotusPetal", seg: 3, cols: 2, curl: -0.62, fold: 0.7 });
      continue;
    }
    if (tier === 2) { part(pen, FLOWER, tone, 0.003); pen.card(top, 0.17, 0.105, "lotusFlower", -0.022); continue; }
    part(pen, HEART, tone, 0.003);
    rings(pen, add(top, n, 0.028), n, spin, tier ? 5 : 8, [[0, 0.001, 0, 0], [0.0145, 0, 0.4, 0.98]], "lotusPodTop");
    for (let k = 0; k < 12; k++) { // (its yellow threads)
      const lean = 0.95 + 0.2 * rnd();
      if (!tier) pen.leaf(add(top, n, 0.006), about(n, spin + (k / 12) * TAU, lean), n, { long: 0.034, wide: 0.006, cell: "daffodilTrumpet", seg: 1, cols: 1, v0: 0.3, v1: 0.6 });
    }
    for (let row = 0; row < 3; row++) {
      const count = [6, 7, 5][row], up = [0.22, 0.62, 1.0][row];
      for (let k = 0; k < count; k++) {
        const long = (0.108 - 0.012 * row) * (0.93 + 0.14 * rnd());
        part(pen, FLOWER, Math.min(0.95, tone + 0.25 * rnd()), 0.003); pen.phase = spin + k + row * 2;
        const round = spin + ((k + row * 0.45 + (rnd() - 0.5) * 0.25) / count) * TAU, rise = up + 0.16 * (rnd() - 0.5), curl = -0.5 - 0.35 * rnd();
        // (Farther off a petal is straight, from its foot to where the curled one's tip is; but still a trough, or those to either side would be seen on edge.)
        pen.leaf(add(top, n, 0.004 * row), about(n, round, tier ? rise - curl / 3 : rise), n, { long, wide: long * 0.72, cell: "lotusPetal", seg: tier ? 1 : 3, cols: 2, curl: tier ? 0 : curl, fold: 0.55 });
      }
    }
  }
};

/** Thrift: a tight cushion of needle leaves, and over it on thin bare stalks the many round pink heads. */
const thrift: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, tufts = tier === 2 ? 5 : 46, wide = 0.125;
  for (let i = 0; i < 46; i++) {
    const rnd = fork(dice), q = Math.sqrt((i + 0.4) / 46), yaw = turn + i * 2.4, dir = unit(add(UP, toward(yaw, 0), 1.25 * q * q)), r = wide * q * (0.92 + 0.16 * rnd()), at: V3 = [Math.cos(yaw) * r, 0.03 * (1 - q * q) - 0.006, Math.sin(yaw) * r], long = 0.05 * (0.8 + 0.4 * rnd()) * (tier === 2 ? 2 : 1);
    if (i % Math.floor(46 / tufts)) continue;
    part(pen, LEAF, rnd(), 0.001);
    if (tier === 2) { pen.card([at[0], 0, at[2]], long * 1.5, long, "thriftTuft", -0.006); continue; }
    if (tier) { pen.band([at, add(at, dir, long)], () => long * 0.56, "thriftTuft", 0, 0, 1); continue; } // (all of them, turned to the eye: with fewer the cushion comes apart)
    const spin = rnd() * TAU;
    for (let k = 0; k < 2; k++) pen.leaf(at, dir, toward(spin + k * 1.57, 0), { long, wide: long * 1.28, cell: "thriftTuft", seg: 1, cols: 2, fold: 0.3 });
  }
  for (let s = 0; s < 20; s++) {
    const rnd = fork(dice), q = Math.sqrt((s + 0.5) / 20), yaw = turn + 0.8 + s * 2.4, r = wide * 0.8 * q, tall = 0.1 + 0.085 * rnd(), path = course([Math.cos(yaw) * r, 0.02, Math.sin(yaw) * r], toward(yaw, 1.5 - 0.42 * q * rnd()), tall, 4, 0.1, rnd, 0.07), tone = 0.02 + 0.93 * rnd(), size = 0.0118 * (0.86 + 0.28 * rnd()), top = path[4], n = unit(add(along(path, 1).way, toward(rnd() * TAU, 0), 0.25 * rnd()));
    if (tier === 2 && s % 2) continue;
    part(pen, HEART, tone, 0.001);
    pen.band(tier === 2 ? [path[0], path[4]] : tier ? [path[0], path[2], path[4]] : path, () => 0.0009 * [1, 1.1, 1.5][tier], "stemThrift");
    part(pen, tier ? FLOWER : HEART, tone, 0.002);
    if (tier) { const w = size * (tier === 1 ? 2.15 : 2.8); pen.card(top, w, w * 1.26, "thriftSide", -w * 0.62); continue; }
    // (From the side its picture on two crossing leaves, with the brown sheath below; over them a low cap of what is seen from above.)
    const spin = rnd() * TAU, w = size * 2.2, h = w * 1.26;
    part(pen, FLOWER, tone, 0.002);
    for (let k = 0; k < 2; k++) pen.leaf(add(top, n, -0.42 * h), n, toward(spin + k * 1.57, 0), { long: h * 0.8, wide: w, cell: "thriftSide", seg: 1, cols: 2, fold: 0.12, v0: 0.2 });
    pen.dome(add(top, n, h * 0.2), n, size * 0.95, h * 0.24, "thriftTop", spin, 3, 0.8);
  }
};

/** Marsh marigold: a low clump of glossy kidney-shaped leaves, and over them on forking stalks the golden cups. */
const marshMarigold: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const blade = (at: V3, dir: V3, size: number, rnd: () => number) => {
    part(pen, GLOSSY, rnd(), 0.002);
    const n = squared(unit(dir), UP), from = add(at, unit(dir), -size * 0.32);
    pen.leaf(from, dir, n, { long: size * 0.98, wide: size, cell: "marigoldLeaf", seg: [3, 2, 1][tier], cols: [4, 2, 1][tier], fold: 0.32, sag: 0.4, wave: tier ? 0 : 0.03 });
  };
  for (let i = 0; i < 15; i++) {
    // (The outer ones lie low, on long stalks.)
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.5, low = i % 3 === 0, long = (low ? 0.1 : 0.06) + 0.09 * rnd(), foot = 0.015 + 0.03 * rnd(), path = course([Math.cos(yaw) * foot, 0, Math.sin(yaw) * foot], toward(yaw, low ? 0.18 + 0.2 * rnd() : 0.5 + 0.55 * rnd()), long, 3, low ? 0.1 : 0.5, rnd, 0.1), size = 0.072 + 0.036 * rnd();
    if (tier === 2 && i % 2) continue;
    if (tier < 2) stalk(pen, path, 0.0022, 0.0016, "stemDaffodil", tier);
    blade(path[3], toward(yaw + (rnd() - 0.5), 0.05 + 0.35 * rnd()), size * (tier === 2 ? 1.35 : 1), rnd);
  }
  for (let s = 0; s < 5; s++) {
    const rnd = fork(dice), yaw = turn + 0.5 + s * 1.26, foot = 0.01 + 0.035 * rnd(), path = course([Math.cos(yaw) * foot, 0, Math.sin(yaw) * foot], toward(yaw, 0.7 + 0.5 * rnd()), 0.17 + 0.07 * rnd(), 5, 0.75, rnd, 0.12), ends: V3[][] = [path];
    for (const t of [0.5, 0.72]) { const e = along(path, t), y = yaw + (t < 0.6 ? 1.2 : -1.1) + rnd() * 0.5; ends.push(course(e.at, unit(add(e.way, toward(y, 0.3), 0.8)), 0.055 + 0.04 * rnd(), 3, 0.35, rnd, 0.08)); const own = fork(rnd); if (tier < 2) blade(add(e.at, e.way, 0.004), toward(y + 0.5, 0.3), 0.045, own); }
    stalk(pen, tier === 2 ? [path[0], path[5]] : path, 0.0024, 0.0014, "stemDaffodil", tier);
    ends.forEach((end, k) => {
      const own = fork(rnd), top = end[end.length - 1], n = unit(add(add(UP, along(end, 1).way, 0.4), toward(own() * TAU, 0), 0.5 * own())), size = 0.0215 * (0.85 + 0.3 * own()), tone = 0.02 + 0.8 * own(), spin = own() * TAU, open = own();
      if (tier === 2 && k === 2) return;
      if (k && tier < 2) stalk(pen, end, 0.0014, 0.0012, "stemDaffodil", tier);
      part(pen, FLOWER, tone, 0.002);
      if (tier === 2) { pen.card(top, size * 2.2, size * 2, "marigoldSide", -size * 0.75); return; }
      rings(pen, top, n, spin, tier ? 6 : 10, tier ? [[0, 0, 0, 0], [size, size * 0.5, -0.5, 1]] : [[0, 0, 0, 0], [size * 0.42, size * 0.13, -0.5, 0.42], [size * (0.98 - 0.18 * open), size * (0.42 + 0.42 * open), -1, 1]], "marigoldFlower");
      if (tier) return;
      part(pen, HEART, tone, 0.002);
      rings(pen, add(top, n, size * 0.12), n, spin, 6, [[0, size * 0.2, 0, 0], [size * 0.4, size * 0.16, 0.6, 0.42]], "marigoldFlower");
    });
  }
};

/**
 * Yarrow (Achillea millefolium): stiff ribbed stems, 30 to 50 cm, out of a mat of leaves cut two and three times over, fine as feathers, 10 to 17 cm long
 * below and 3 to 7 cm on the stem. On top one flat plate, 5 to 8 cm across, of a hundred and more heads of 4 to 5 mm, in clusters on
 * arms that fork from the stem's last fifth and all end at the same height.
 */
const yarrow: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, heads: V3[] = [];
  // (Its threads stand every way about the rib: the picture of them twice, one lying, one folded up out of it.)
  const feather = (at: V3, dir: V3, long: number, tone: number, sag: number) => {
    part(pen, LEAF, tone, 0.004);
    const up = unit(add(UP, toward(tone * 40, 0), 0.35));
    pen.leaf(at, dir, up, { long, wide: long * [0.34, 0.42, 0.6][tier], cell: "yarrowLeaf", seg: [3, 1, 1][tier], cols: tier ? 1 : 2, sag, fold: -0.12, twist: tone - 0.5 });
    if (tier === 0) pen.leaf(at, dir, up, { long: long * 0.97, wide: long * 0.3, cell: "yarrowLeaf", seg: 3, cols: 2, sag, fold: 0.95, twist: tone - 0.5, v0: 0.03 });
  };
  for (let i = 0; i < 17; i++) { const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.5, r = 0.055 * Math.sqrt(i / 17); if (tier < 2 || i % 3 === 0) feather([Math.cos(yaw) * r, 0.002, Math.sin(yaw) * r], toward(yaw, 0.45 + 0.8 * rnd()), 0.095 + 0.075 * rnd(), rnd(), 1.1); }
  for (let s = 0; s < 4; s++) {
    const rnd = fork(dice), yaw = turn + 0.7 + s * 2.4, r = 0.045 * Math.sqrt(s / 4), tall = (s ? 0.35 + 0.1 * rnd() : 0.47), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.36 + 0.16 * rnd()), tall, 7, 0.2, rnd, 0.03), top = clearOf(heads, path, () => path[7], 0.076), n = unit(add(along(path, 1).way, toward(rnd() * TAU, 0), 0.16 * rnd())), wide = 0.034 * (0.8 + 0.4 * rnd()), tone = 0.02 + 0.6 * rnd(), spin = rnd() * TAU;
    stalk(pen, path, 0.0022, 0.0015, "stemCornflower", tier);
    if (tier < 2) for (let k = 0; k < 9; k++) { const own = fork(rnd), f = k / 8, e = along(path, 0.08 + 0.76 * f), y = yaw + 1 + k * 2.4 + own() * 0.5; if (tier && k % 2) continue; feather(e.at, unit(add(e.way, toward(y, 0), 0.7 + 0.5 * own())), (0.082 - 0.05 * f) * (0.85 + 0.3 * own()), own(), 1.2); }
    part(pen, FLOWER, tone, 0.002);
    if (tier === 2) { pen.card(top, wide * 2.15, wide * 1.8, "yarrowSide", -wide * 0.72); continue; }
    // (Under the plate the rest of its heads, small and in the shade of the upper ones: what shows between those.)
    const level = wide * 0.78;
    pen.dome(add(top, n, level - 0.0042), n, wide * 0.93, wide * 0.07, "yarrowTop", spin, tier ? 1 : 2, 0.35);
    const plates = 21;
    for (let k = 0; k < plates; k++) {
      const own = fork(rnd), f = Math.sqrt((k + 0.35) / plates), a = spin + k * 2.39996 + (own() - 0.5) * 0.4, out = about(n, a, 0), big = 0.0093 * (0.82 + 0.4 * own()) * (wide / 0.034), at = add(add(top, out, wide * f), n, level - wide * (0.13 * f * f + 0.09 * (own() - 0.5))), face = unit(add(n, out, 0.16 * f + 0.12 * (own() - 0.5))), foot = along(path, 0.985 - 0.09 * f * f - 0.05 * own()).at, turn = own() * TAU;
      if (tier && k % 2) continue;
      const end = add(at, face, -big * 1.15);
      if (tier === 0 || k % 6 === 0) {
        part(pen, STEM, 0.5, 0);
        pen.band(tier ? [foot, end] : [foot, add(add(mixed(foot, end, 0.55), out, wide * f * 0.12), n, -wide * 0.09), end], (t) => (0.0008 - 0.0003 * t) * (tier ? 1.6 : 1), "stemCornflower");
      }
      part(pen, FLOWER, tone + 0.06 * own(), 0.002);
      // (Its own fine stalks from the side, and over them its heads from above.)
      const more = tier ? 1.4 : 1;
      if (tier === 0) pen.leaf(add(at, face, -big * 1.5), face, toward(turn, 0), { long: big * 1.5, wide: big * 1.95, cell: "yarrowTuft", seg: 1, cols: 1 });
      pen.dome(add(at, face, big * 0.02), face, big * 1.06 * more, big * 0.24, "yarrowCluster", turn, tier ? 1 : 2, 0.5);
    }
  }
};

/**
 * Goldenrod: tall leafy stems, and at each top a pyramid of arching sprays, golden along their upper side. Until it flowers
 * the stem is leafy to a green tuft at its tip: leaves with a number over `SPROUT` go when the flowers come (see YEARS in ./wildSpecies.ts).
 */
const goldenrod: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  for (let s = 0; s < 4; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, tall = [1.02, 0.9, 0.8, 0.66][s] * (0.92 + 0.1 * rnd()), r = 0.055 * Math.sqrt(s / 4), start = 0.74 + 0.03 * rnd(), tone = 0.6 * rnd();
    const path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.4 + 0.12 * rnd()), tall, 9, 0.12, rnd, 0.04);
    if (tier === 2) {
      // (The picture of a whole leafy stem, with the stem in it; the top of it until there are flowers.)
      part(pen, LEAF, 0.8, 0.005);
      spireOf(pen, path, 0, "goldenrodShoot", [[0.01, start, 0.01, start, 0.085]]);
      part(pen, LEAF, SPROUT, 0.005);
      spireOf(pen, path, 0, "goldenrodShoot", [[start, 1.02, start, 1, 0.075]]);
    } else if (tier) { part(pen, STEM, 0.5, 0); pen.tube(thinned(path, 3), (t) => 0.0034 - 0.0023 * t, "stemSunflower", 3); } else stalk(pen, path, 0.0034, 0.0011, "stemSunflower", tier);
    const many = 26;
    for (let i = 0; i < many; i++) {
      const own = fork(rnd), f = i / many, e = along(path, 0.08 + (start - 0.04) * f), y = yaw + i * 2.4 + own() * 0.4, long = (0.11 - 0.055 * f) * (0.85 + 0.3 * own());
      if (tier && (tier === 2 || i % 2)) continue;
      part(pen, LEAF, lasting(own()), 0.005);
      bear(pen, tier, e.at, unit(add(e.way, toward(y, 0), 1.2 + 0.5 * own())), UP, { long, wide: long * 0.23, cell: "goldenrodLeaf", cols: 2, sag: 0.9, fold: 0.3 });
    }
    if (tier < 2) foliage(pen, tier, path, start, yaw, tone, { many: 28, more: 26, long: 0.105, young: 0.082, slim: 0.24, cell: "goldenrodLeaf", tuft: "goldenrodTuft", crown: 0.05 });
    if (tier) { part(pen, FLOWER, tone, 0.004); spireOf(pen, path, start, "goldenrodPlume", tier === 1 ? [[-0.05, 0.5, 0.36, 0.68, 0.19], [0.5, 1.03, 0.68, 1, 0.19]] : [[-0.05, 1.03, 0.36, 1, 0.19]]); continue; }
    // Each spray keeps the arc it has in its picture, on two leaves that lean apart; the longest at the foot of the plume.
    const sprays = 24;
    for (let k = 0; k < sprays; k++) {
      const own = fork(rnd), f = k / sprays, e = along(path, start + (1 - start) * (0.02 + 0.86 * f)), y = yaw + k * 2.4 + own() * 0.6, long = 0.098 * (1 - 0.68 * f) * (0.82 + 0.36 * own()), out = unit(add(toward(y, 0.05 + 0.3 * own()), e.way, 0.25 * f));
      part(pen, FLOWER, Math.min(0.95, tone + 0.35 * own()), 0.003);
      for (const lean of [-0.72, 0.68]) {
        const up = turned(squared(out, UP), out, lean + 0.2 * (own() - 0.5)), n = unit(add(cross(out, up), UP, lean < 0 ? 0.9 : -0.9)), at = add(add(e.at, out, -0.1 * long), up, -0.03 * long), light = lean < 0 ? n : add([0, 0, 0], n, -1);
        let was: number[] = [];
        for (let q = 0; q < 3; q++) {
          const u = q / 2, row = [0, 1].map((v) => pen.point(add(add(add(at, out, u * long), up, (v * long) / 1.07), [0, -1, 0], 0.16 * long * u * u), light, "goldenrodSpray", u, v));
          if (q) pen.face(was[0], row[0], was[1], was[1], row[0], row[1]);
          was = row;
        }
      }
    }
    // (Its tip, from the picture of the whole plume.)
    const e = along(path, 0.965), tip = 0.062;
    part(pen, FLOWER, tone, 0.004);
    for (let k = 0; k < 2; k++) pen.leaf(add(e.at, e.way, -tip * 0.3), e.way, toward(yaw + k * 1.57, 0), { long: tip, wide: tip * 1.15, cell: "goldenrodPlume", seg: 1, cols: 2, fold: 0.15, v0: 0.66 });
  }
};

/** Edelweiss: a few woolly stems out of a grey tuft, each with one star of white felt round its small yellow heads. */
const edelweiss: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  const felt = (at: V3, dir: V3, long: number, tone: number) => { part(pen, LEAF, tone, 0.002); pen.leaf(at, dir, UP, { long, wide: long * [0.24, 0.3, 0.45][tier], cell: "edelweissLeaf", seg: [3, 1, 1][tier], cols: tier ? 1 : 2, sag: 0.8, fold: 0.3 }); };
  for (let i = 0; i < 16; i++) { const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.5, r = 0.028 * Math.sqrt(i / 16); if (tier < 2 || i % 4 === 0) felt([Math.cos(yaw) * r, 0.001, Math.sin(yaw) * r], toward(yaw, 0.35 + 0.85 * rnd()), 0.038 + 0.026 * rnd(), rnd()); }
  for (let s = 0; s < 6; s++) {
    const rnd = fork(dice), yaw = turn + 0.8 + s * 2.4, r = 0.028 * Math.sqrt((s + 0.4) / 6), tall = 0.085 + 0.055 * rnd(), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.15 + 0.3 * rnd()), tall, 4, 0.35, rnd, 0.08), top = path[4], n = unit(add(unit(add(UP, along(path, 1).way, 0.6)), toward(yaw + rnd(), 0), 0.15 + 0.4 * rnd())), size = 0.0245 * (0.8 + 0.4 * rnd()), tone = 0.02 + 0.7 * rnd(), spin = rnd() * TAU;
    stalk(pen, path, 0.0016, 0.0013, "stemWool", tier);
    if (tier < 2) for (let k = 0; k < 6; k++) { const own = fork(rnd), e = along(path, 0.14 + 0.13 * k), y = yaw + k * 2.4 + own() * 0.5; felt(e.at, unit(add(e.way, toward(y, 0), 0.9)), 0.03 - 0.0015 * k, own()); }
    part(pen, FLOWER, tone, 0.001);
    if (tier === 2) { pen.dome(add(top, n, 0.002), n, size * 1.1, 0, "edelweissA", spin, 1); continue; }
    const droop = 0.05 + 0.3 * rnd();
    rings(pen, top, n, spin, tier ? 6 : 12, tier ? [[0, 0.003, 0, 0], [size, -size * droop, 0.5, 1]] : [[0, 0.004, 0, 0], [size * 0.42, 0.003, 0.2, 0.42], [size * 0.75, size * (0.12 - 0.35 * droop), 0.25, 0.75], [size, -size * droop, 0.5, 1]], "edelweissA", tier ? undefined : (a, q) => size * 0.16 * q * q * Math.sin(a * 3 + tone * 20));
    if (tier) continue;
    rings(pen, add(top, n, 0.0022), n, spin + 0.7, 9, [[0, 0.0035, 0, 0], [size * 0.3, 0.0025, 0.3, 0.42], [size * 0.7, size * 0.1, -0.15, 1]], "edelweissB");
  }
};

/** Gentian: hardly a stem; broad shining leaves flat on the turf, and out of them the big deep blue trumpets. */
const gentian: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU;
  for (let i = 0; i < 13; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.4, r = 0.03 * Math.sqrt(i / 13), long = (0.036 + 0.018 * rnd()) * (i < 4 ? 0.8 : 1);
    if (tier === 2 && i % 3) continue;
    part(pen, GLOSSY, rnd(), 0);
    pen.leaf([Math.cos(yaw) * r, 0.003, Math.sin(yaw) * r], toward(yaw, 0.2 + (i < 4 ? 0.7 : 0.4) * rnd()), UP, { long: long * (tier === 2 ? 1.5 : 1), wide: long * [0.56, 0.6, 1.1][tier], cell: "gentianLeaf", seg: [3, 1, 1][tier], cols: tier ? 1 : 2, sag: 0.35, fold: 0.3 });
  }
  for (let s = 0; s < 4; s++) {
    const rnd = fork(dice), yaw = turn + 0.6 + s * 2.1, r = 0.012 + 0.022 * rnd(), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], n = unit(add(UP, toward(yaw + (rnd() - 0.5), 0), 0.15 + 0.4 * rnd())), at = add(foot, n, 0.006 + 0.022 * rnd()), long = 0.042 * (0.88 + 0.24 * rnd()), tone = 0.02 + 0.75 * rnd(), spin = rnd() * TAU, wide = 0.0215 * (0.88 + 0.24 * rnd());
    if (tier < 2) stalk(pen, [foot, at], 0.0016, 0.0015, "stemPoppy", tier);
    part(pen, FLOWER, tone, 0.001);
    if (tier === 2) { pen.card(at, wide * 2, long * 1.12, "gentianSide", -0.002); continue; }
    const skin = outline([[0, 0.03, 0.07], [0.12, 0.14, 0.17], [0.34, 0.37, 0.28], [0.6, 0.63, 0.34], [0.85, 0.87, 0.38], [1, 0.97, 0.4]]);
    body(pen, at, n, long, tier ? [[0, 0.0022], [0.34, 0.0058], [1, 0.0104]] : [[0, 0.0014], [0.12, 0.0034], [0.34, 0.0058], [0.6, 0.0069], [0.85, 0.0084], [1, 0.0104]], "gentianTube", tier ? 8 : 12, skin);
    const mouth = add(at, n, long);
    rings(pen, mouth, n, spin, 10, tier ? [[0, -0.008, -0.3, 0], [wide, 0.002, -0.1, 1]] : [[0, -0.021, 0, 0.02], [0.0058, -0.013, -1.6, 0.2], [0.0104, 0, -0.9, 0.5], [wide * 0.75, 0.0042, -0.25, 0.78], [wide, 0.003, 0.15, 1]], "gentianTop", tier ? undefined : (a, q) => (q > 0.6 ? 0.0022 * (q - 0.5) * Math.sin(a * 5 + tone * 30) : 0));
  }
};

export const WILD_GROWERS: Record<keyof typeof WILD_HABITS, Grower> = {
  poppy, cornflower, lupin, fireweed, sunflower, daffodil, snowdrop, horsetail, giantHorsetail, lotus, thrift, marshMarigold, yarrow, goldenrod, edelweiss, gentian,
};
