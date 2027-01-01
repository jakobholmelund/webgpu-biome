// The tropics: how the plants of rainforest floors, and warm gardens grow (see ../herbs.ts for what a grower is, and
// ../herbPen.ts for what it draws with). Their pictures are laid out in packages/biome/tools/scans/herbs/tropic.mjs.
//
// What they share is the big leaf: one heavy waxy blade on a stalk, that hangs from the place where the two meet.
//
// A plant's three shapes must throw the same dice in the same order, for what they leave out too: one throw that only
// the near shape makes moves every leaf after it, and the plant turns into another one as you walk away from it.

import type { HerbCellName } from "../herbCells.ts";
import { type Grower, HERB_SETUP, HERB_SHADE, type Pen, TAU, UP, type V3, add, along, chord, course, cross, fork, squared, thinned, toward, turned, unit } from "../herbPen.ts";
import type { TROPIC_HABITS } from "./tropicSpecies.ts";

const scaled = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];

interface Blade {
  long: number; wide: number; cell: HerbCellName; seg: number; cols: number;
  /** Where on the picture's height the stalk joins. */
  joint?: number;
  /** How far the midrib bends down from the joint to the tip, and behind the joint (radians). */
  sag?: number; back?: number;
  /** The halves lifted like a trough at the midrib, and how far they bend down again on the way to the edge (radians). */
  fold?: number; droop?: number;
  /**
   * The leaf's relief: low lines (sunk veins, or the slits between lobes) that start on the midrib at these heights of the
   * picture and run out toward the tip, `slant` higher at the edge for the last of them; between them it swells by `ripple` half widths.
   */
  folds?: readonly number[]; slant?: number; ripple?: number;
  twist?: number; flip?: boolean;
}

/** One big leaf: a bent surface through the joint `at`, its midrib along `way` toward the tip, its upper side toward `up`. */
function blade(pen: Pen, at: V3, way: V3, up: V3, o: Blade) {
  const W = unit(way), N = squared(W, up), half = o.wide / 2, joint = o.joint ?? 0, sag = o.sag ?? 0, back = o.back ?? sag, fold = o.fold ?? 0, droop = Math.abs(o.droop ?? 0) < 1e-3 ? 1e-3 : o.droop!, slant = o.slant ?? 0, folds = o.folds ?? [];
  // A row of the surface follows the veins: at the midrib it is at `w` of the leaf's height, at the edge higher (behind the joint lower).
  const high = (w: number, a: number) => Math.min(1, Math.max(0, w + a * (w >= joint ? slant * Math.sqrt((w - joint) / (1 - joint)) : (-0.45 * slant * (joint - w)) / joint)));
  const fold0 = (w: number) => { let k = 0; while (k < folds.length - 2 && w > folds[k + 1]) k++; return k + (w - folds[k]) / (folds[k + 1] - folds[k]); };
  const spot = (u: number, v: number, w: number): V3 => {
    const c = u * 2 - 1, a = Math.abs(c), s = (v - joint) * o.long, bend = (s < 0 ? back : sag) / o.long || 1e-4, q = bend * s, run = Math.sin(q) / bend, down = (1 - Math.cos(q)) / bend;
    const l = add(scaled(W, Math.cos(q)), N, -Math.sin(q)), n = turned(add(scaled(N, Math.cos(q)), W, Math.sin(q)), l, ((o.twist ?? 0) * s) / o.long), b = cross(l, n);
    const out = (Math.sin(fold) - Math.sin(fold - droop * a)) / droop, lift = (Math.cos(fold - droop * a) - Math.cos(fold)) / droop, swell = o.ripple && folds.length > 1 ? o.ripple * a ** 1.2 * (0.5 - 0.5 * Math.cos(TAU * fold0(w))) : 0;
    return add(add(add(add(at, W, run), N, -down), b, Math.sign(c) * out * half), n, (lift + swell) * half);
  };
  const place = (u: number, w: number): V3 => spot(u, high(w, Math.abs(u * 2 - 1)), w);
  // Whole: a row on every low line and one between each two. Plainer: evenly spaced.
  const rows = o.ripple && folds.length > 1 ? [0, joint * 0.55, ...(folds[0] - joint > 0.03 ? [joint] : []), ...folds.flatMap((f, k) => (k + 1 < folds.length ? [f, (f + folds[k + 1]) / 2] : [f])), 1] : Array.from({ length: o.seg + 1 }, (_, i) => i / o.seg);
  const e = 2e-3;
  let was: number[] = [];
  rows.forEach((w, i) => {
    const row: number[] = [];
    for (let k = 0; k <= o.cols; k++) {
      const u = k / o.cols, v = high(w, Math.abs(u * 2 - 1));
      let along = add(place(u, Math.min(1, w + e)), place(u, Math.max(0, w - e)), -1);
      // (Where slanting rows run into the leaf's end they lie one on the next, and the way up it has to be asked of the leaf.)
      if (Math.hypot(...along) < 1e-7) along = add(spot(u, Math.min(1, v + e), w), spot(u, Math.max(0, v - e), w), -1);
      const n = unit(cross(add(place(u + e, w), place(u - e, w), -1), along));
      row.push(pen.point(place(u, w), n, o.cell, o.flip ? 1 - u : u, v, HERB_SETUP.plain, 0, pen.sway * Math.abs(v - joint)));
    }
    if (i) for (let k = 0; k < o.cols; k++) pen.face(was[k], was[k + 1], row[k], was[k + 1], row[k + 1], row[k]);
    was = row;
  });
}

/** A surface through `rows` of points, each row across it: its light follows its own shape. `uv` says where on the picture a point is (row i, k across it), else the rows go up it. */
function cloth(pen: Pen, rows: readonly (readonly V3[])[], cell: HerbCellName, sway: (t: number) => number = () => 0, uv?: (i: number, k: number) => readonly [number, number]) {
  let was: number[] = [];
  const most = rows.length - 1;
  rows.forEach((r, i) => {
    const row = r.map((p, k) => {
      const n = unit(cross(add(r[Math.min(r.length - 1, k + 1)], r[Math.max(0, k - 1)], -1), add(rows[Math.min(most, i + 1)][k], rows[Math.max(0, i - 1)][k], -1))), [u, v] = uv ? uv(i, k) : [k / (r.length - 1), i / most];
      return pen.point(p, n, cell, u, v, HERB_SETUP.plain, 0, sway(i / most));
    });
    if (i) for (let k = 0; k + 1 < r.length; k++) pen.face(was[k], was[k + 1], row[k], was[k + 1], row[k + 1], row[k]);
    was = row;
  });
}

/** A stem in a skin that keeps its size: `per` metres of stem to one height of the picture, turned over at each end of it so that no seam shows. */
function skin(pen: Pen, path: readonly V3[], half: (t: number) => number, cell: HerbCellName, o: { per: number; sides: number; steps: number; from?: number; knobs?: number }) {
  let long = 0;
  for (let i = 1; i < path.length; i++) long += Math.hypot(...add(path[i], path[i - 1], -1));
  let side: V3 = squared(unit(add(path[1], path[0], -1)), [1, 0, 0]), was: number[] = [];
  for (let i = 0; i <= o.steps; i++) {
    const t = i / o.steps, { at, way } = along(path, t), r = half(t), x = (o.from ?? 0) + (t * long) / o.per, v = 1 - Math.abs((((x % 2) + 2) % 2) - 1);
    side = squared(way, side);
    const other = cross(way, side), ring: number[] = [];
    for (let k = 0; k <= o.sides; k++) {
      const a = (k / o.sides) * TAU, n = add(scaled(side, Math.cos(a)), other, Math.sin(a)), bump = o.knobs ? 1 + o.knobs * Math.sin(i * 2.7 + (k % o.sides) * 2.1 + pen.phase) : 1;
      ring.push(pen.point(add(t >= 0.9999 ? path[path.length - 1] : at, n, r * bump), n, cell, 0.1 + 0.8 * (1 - Math.abs(2 * (k / o.sides) - 1)), v, HERB_SETUP.plain, r, 0));
    }
    if (i) for (let k = 0; k < o.sides; k++) pen.face(was[k], was[k + 1], ring[k], was[k + 1], ring[k + 1], ring[k]);
    was = ring;
  }
}

/** How steeply a leaf may hang (radians, less than 0) for its tip to stay above the ground: `long` from its joint, which is at `high`, and bending `sag` further down. */
function clear(high: number, long: number, wanted: number, sag: number): number {
  let up = wanted;
  while (up < 0.4 && high + long * Math.sin(up - sag * 0.5) < 0.03) up += 0.05;
  return up;
}

/** The slits of each of the pictures, and where its stalk joins. */
const MONSTERA = {
  leafMonsteraA: { joint: 0.208, folds: [0.25, 0.36, 0.5, 0.63, 0.78] },
  leafMonsteraB: { joint: 0.173, folds: [0.25, 0.385, 0.53, 0.65, 0.79] },
  leafMonsteraYoung: { joint: 0.152, folds: [0.22, 0.36, 0.52, 0.68, 0.84] },
  leafMonsteraTorn: { joint: 0.188, folds: [0.26, 0.38, 0.52, 0.65, 0.8] },
  leafMonsteraOld: { joint: 0.176, folds: [0.25, 0.37, 0.51, 0.64, 0.79] },
} as const;

/**
 * Swiss cheese plant: a few thick stems that lean out of one place and prop themselves on roots let down from the joints,
 * and big slit leaves in two rows on long stalks, each held square to the light with its tip hanging.
 */
const monstera: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, stems = 3, leaves = 9;
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), yaw = heading + (s / stems) * TAU + (rnd() - 0.5) * 0.6, long = 0.36 + 0.22 * rnd() + (s === 0 ? 0.26 : 0), foot = add([0, -0.03, 0], toward(yaw, 0), 0.04 + 0.08 * rnd());
    const stem = course(foot, toward(yaw, (s ? 0.7 : 1.2) + 0.25 * rnd()), long, 8, 0.7, rnd, 0.12), r = (t: number) => 0.029 - 0.007 * t;
    pen.shade = HERB_SHADE.stem; pen.tone = 0.35 + 0.2 * rnd(); pen.sway = 0; pen.phase = s * 2; pen.gloss = 0;
    const bark = rnd();
    if (tier === 0) skin(pen, stem, r, "stemMonstera", { per: 0.66, sides: 7, steps: 6, from: bark });
    else pen.band(tier === 1 ? thinned(stem, 4) : [stem[0], stem[8]], r, "stemMonstera");
    // Roots from the joints: out, then down to the ground.
    for (let k = 0; k < 3; k++) {
      const dig = fork(rnd);
      if (tier === 2) continue;
      const from = along(stem, 0.3 + 0.22 * k + 0.1 * dig()), out = toward(yaw + (k % 2 ? 1.3 : -1.3) + (dig() - 0.5), 0), reach = 0.08 + 0.16 * dig(), root: V3[] = [];
      for (let i = 0; i <= 6; i++) { const t = i / 6, wob = (dig() - 0.5) * 0.02 * Math.sin(t * Math.PI); root.push([from.at[0] + out[0] * reach * Math.sqrt(t) + wob, from.at[1] * (1 - t ** 1.7) - 0.015 * t, from.at[2] + out[2] * reach * Math.sqrt(t) - wob]); }
      pen.tone = 0.3 + 0.4 * dig();
      if (tier === 0) pen.tube(root, (t) => 0.007 - 0.002 * t, "rootAir", 4); else pen.band(thinned(root, 3), () => 0.0065, "rootAir");
    }
    for (let i = 0; i < leaves; i++) {
      const own = fork(rnd), age = 1 - i / (leaves - 1), from = along(stem, 0.12 + 0.88 * (i / (leaves - 1)));
      // Two rows, left and right of the way the stem leans; the old ones have sunk to the sides, the last stands straight on. (The upright stem's go all round it.)
      const out = s ? yaw + (i % 2 ? 1 : -1) * (0.2 + 1.35 * age) + (own() - 0.5) * 0.7 : yaw + i * 2.2 + (own() - 0.5) * 0.7, rise = 1.36 - 0.86 * age + 0.2 * (own() - 0.5);
      let size = (0.5 + 0.2 * own()) * (0.86 + 0.2 * Math.min(1, age * 2));
      const stalk = course(from.at, toward(out, rise), (0.56 + 0.32 * own()) * (1 - 0.12 * age), 6, -0.36, own, 0.05);
      pen.shade = HERB_SHADE.stem; pen.tone = 0.55; pen.sway = 0; pen.gloss = 0.5;
      // (A stalk clasps the stem with a wide sheath.)
      const r1 = (t: number) => 0.0098 - 0.0045 * t + 0.009 * Math.max(0, 1 - t * 3.2);
      if (tier === 0) pen.tube(thinned(stalk, 2), r1, "stalkTaro", 5); else if (tier === 1) pen.band(thinned(stalk, 2), r1, "stalkTaro");
      // (Far off only the leaves at the top still have theirs: they would else hang in the air.)
      else if (i > leaves - 4) pen.band([stalk[0], stalk[6]], () => 0.0065, "stalkTaro");
      pen.shade = HERB_SHADE.leaf; pen.tone = 0.28 + 0.42 * own(); pen.phase = own() * TAU; pen.sway = 0.05; pen.gloss = 0.9;
      const look = out + (own() - 0.5) * 0.5, tip = toward(look, clear(stalk[6][1], size * 0.8, -0.3 - 0.65 * age + 0.3 * (own() - 0.5), 0.5)), up = unit(add(add(UP, toward(look, 0), 0.6), toward(look + Math.PI / 2, 0), (own() - 0.5) * 0.6));
      // (The last leaf of a stem is a young one, whole but for a slit or two; one of the oldest turns yellow, one is torn.)
      const pick = own(), cell = i === leaves - 1 ? "leafMonsteraYoung" : i === 0 && s === 1 ? "leafMonsteraOld" : i < 3 && pick > 0.72 ? "leafMonsteraTorn" : pick < 0.4 ? "leafMonsteraA" : "leafMonsteraB", shape = MONSTERA[cell], flip = own() < 0.5, sag = 0.4 + 0.4 * own();
      if (i === leaves - 1) size *= 0.72;
      blade(pen, stalk[6], tip, up, { long: size, wide: size * 0.86, cell, joint: shape.joint, seg: [8, 4, 1][tier], cols: [age > 0.7 ? 4 : 6, 4, i < 3 ? 1 : 2][tier], sag, back: 0.7, fold: 0.24, droop: 0.7 + 0.4 * own(), folds: shape.folds, slant: tier ? 0 : 1.3, ripple: tier ? 0 : 0.09 + 0.04 * own(), flip });
    }
  }
};

/** A long leaf's midrib: from `at` in the direction `yaw`, starting `rise` steep and ending `end` steep, most of the bend in its outer part. What reaches the ground lies on it. */
function arch(at: V3, yaw: number, long: number, rise: number, end: number, steps: number, late: number, drift: number): V3[] {
  const out: V3[] = [at];
  for (let i = 0; i < steps; i++) { const t = (i + 0.5) / steps, p = add(out[i], toward(yaw + drift * t * t, rise + (end - rise) * t ** late), long / steps); out.push([p[0], Math.max(p[1], Math.min(out[i][1], 0.02)), p[2]]); }
  return out;
}

interface Strap {
  /** Rows along it, and points across (2 or 4 spaces). */
  seg: number; cols: number;
  /** How far its halves stand up beside the midrib (radians, less than 0: hang down), at each place along it. */
  lift: (t: number) => number;
  /** Swells along its edges (share of the half width), and how many. */
  wave?: number; waves?: number;
  twist?: number; sway?: number; flip?: boolean;
  /** The part of the path it stands on, the rest is stalk; and how narrow its first row is (far off, the stalk is part of the leaf). */
  from?: number; neck?: number;
  /** Where the midrib runs in a crooked leaf's picture (-1 its left side, 1 its right), at each place along it: that line lies on the path. */
  mid?: (t: number) => number;
  /** How much of the foot of the picture is left out (0 to 1): what is hidden between the other leaves. */
  low?: number;
}

/** A long leaf on its midrib `path`, which goes the way `yaw`. */
function strap(pen: Pen, path: readonly V3[], yaw: number, half: number, cell: HerbCellName, o: Strap) {
  const side: V3 = [-Math.sin(yaw), 0, Math.cos(yaw)], from = o.from ?? 0, rows: V3[][] = [];
  for (let i = 0; i <= o.seg; i++) {
    const t = i / o.seg, { at, way } = along(path, from + (1 - from) * t), b = turned(squared(way, side), way, (o.twist ?? 0) * t), n = cross(b, way), w = half * (i || o.neck === undefined ? 1 : o.neck), l = o.lift(t), m = o.mid?.(t) ?? 0;
    rows.push(Array.from({ length: o.cols + 1 }, (_, k) => {
      const e = (k / o.cols) * 2 - 1, c = e * (1 - m * Math.sign(e)), a = Math.abs(c), up = l * (1.2 - 0.4 * a), ruffle = o.wave ? o.wave * a ** 1.5 * Math.sin(TAU * (o.waves ?? 5) * t + pen.phase + (c < 0 ? 1.9 : 0)) : 0;
      return add(add(at, b, c * w * Math.cos(up)), n, a * w * Math.sin(up) + ruffle * w);
    }));
  }
  cloth(pen, rows, cell, (t) => (o.sway ?? 0) * t, (i, k) => { const e = (k / o.cols) * 2 - 1, m = o.mid?.(i / o.seg) ?? 0, u = (e + m * (1 - Math.abs(e)) + 1) / 2; return [o.flip ? 1 - u : u, (o.low ?? 0) + (1 - (o.low ?? 0)) * (i / o.seg)]; });
}

/** A leaf's stalk and midrib: round, along `path`, and just under the leaf (whose picture shows its upper side); it ends at `to`, short of the tip. */
function rib(pen: Pen, path: readonly V3[], yaw: number, half: (t: number) => number, cell: HerbCellName, sides: number, steps: number, to = 0.95) {
  const side: V3 = [-Math.sin(yaw), 0, Math.cos(yaw)], pts: V3[] = [];
  for (let i = 0; i <= steps; i++) { const t = (to * i) / steps, { at, way } = along(path, t); pts.push(add(at, cross(squared(way, side), way), -0.95 * half(t))); }
  pen.tube(pts, (t) => half(t * to), cell, sides);
}

/** A line through points [t, value], straight between them. */
const through = (points: readonly (readonly [number, number])[]) => (t: number) => {
  let k = 1;
  while (k < points.length - 1 && t > points[k][0]) k++;
  const [a, x] = points[k - 1], [b, y] = points[k];
  return x + (y - x) * Math.min(1, Math.max(0, (t - a) / (b - a)));
};
/** The crooked midrib of the dead banana leaf's picture. */
const deadMid = through([[0, -0.68], [0.1, -0.35], [0.18, -0.08], [0.3, 0.1], [0.45, 0.26], [0.6, 0.42], [0.8, 0.5], [1, 0.2]]);

/** How wide a banana leaf is at `s` of its blade, as a share of its widest. */
const bananaWidth = (s: number) => (0.38 + 0.62 * Math.sin((Math.min(1, s / 0.24) * Math.PI) / 2)) * (s > 0.72 ? Math.sqrt(Math.max(0.02, 1 - 0.94 * ((s - 0.72) / 0.28) ** 2.4)) : 1);

/**
 * Banana: a false stem of leaf bases wrapped round each other, and out of its top enormous leaves that rise, arch and
 * hang. The wind tears their halves along the side veins, so an old leaf is two rows of strips on a midrib, each strip
 * hanging by itself. The dead ones droop down the stem; young plants come up beside it.
 */
const banana: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, tall = 1.75 + 0.35 * dice(), stem = course([0, -0.05, 0], unit(add(UP, toward(dice() * TAU, 0), 0.07)), tall, 8, 0, dice, 0.025), girth = (t: number) => 0.108 - 0.046 * t + 0.02 * Math.max(0, 0.12 - t) * 8;
  pen.shade = HERB_SHADE.stem; pen.tone = 0.45; pen.gloss = 0.25;
  const bark = dice();
  if (tier === 0) skin(pen, stem, girth, "trunkBanana", { per: 1.1, sides: 9, steps: 9, from: bark }); else pen.band(tier === 1 ? thinned(stem, 4) : [stem[0], stem[8]], girth, "trunkBanana");
  const leaves = 9;
  for (let i = 0; i < leaves; i++) {
    const rnd = fork(dice), age = 1 - i / (leaves - 1), yaw = heading + i * 2.55 + (rnd() - 0.5) * 0.5, from = along(stem, 0.82 + 0.18 * (i / (leaves - 1))), long = (2.25 + 0.4 * rnd()) * (i === leaves - 1 ? 0.8 : 1), petiole = 0.17;
    const path = arch(add(from.at, toward(yaw, 0), 0.03), yaw, long, 1.5 - 0.42 * age, 1.12 - 2.35 * age ** 0.75 + 0.3 * (rnd() - 0.5), 12, 1.5, (rnd() - 0.5) * 0.6), side: V3 = [-Math.sin(yaw), 0, Math.cos(yaw)], half = 0.27 + 0.06 * rnd();
    const thick = (t: number) => (t < petiole ? 0.03 - 0.06 * t : 0.0198 * (1 - (t - petiole) / (1 - petiole)) ** 0.8 + 0.002);
    pen.shade = HERB_SHADE.stem; pen.tone = 0.5 + 0.2 * rnd(); pen.gloss = 0.3; pen.sway = 0;
    if (tier === 0) rib(pen, path, yaw, thick, "stalkTaro", 4, 11); else if (tier === 1) pen.band(thinned(path, 3), thick, "stalkTaro");
    const tone = 0.25 + 0.5 * rnd(), yellow = i === 0 || (i === 1 && rnd() < 0.3), flip = rnd() < 0.5;
    pen.shade = HERB_SHADE.leaf; pen.gloss = 0.42; pen.tone = tone; pen.phase = tone * TAU;
    if (tier === 2) { strap(pen, path, yaw, half, yellow ? "stripBananaOld" : "leafBanana", { seg: age < 0.2 ? 2 : 3, cols: age ? 2 : 1, lift: () => (age ? 0.3 - 0.9 * age : 0), neck: 0.1 }); continue; }
    // (The young ones are still in one piece, or nearly.)
    if (age < 0.3) { strap(pen, path, yaw, half * 1.04, "leafBanana", { seg: tier ? 4 : 10, cols: tier ? 2 : 4, lift: () => 0.42 - 0.9 * age, wave: tier ? 0 : 0.07, waves: 4, from: petiole, sway: 0.02, flip }); continue; }
    for (const hand of [-1, 1]) {
      const strips = 4 + Math.round(8 * age * (0.8 + 0.4 * rnd())), cuts = [0];
      for (let k = 0; k < strips; k++) cuts.push(cuts[k] + 0.25 + 1.5 * rnd() ** 1.6);
      for (let k = 0; k < strips; k++) {
        const own = fork(rnd), s0 = cuts[k] / cuts[strips], s1 = cuts[k + 1] / cuts[strips], a = along(path, petiole + (1 - petiole) * s0).at, b = along(path, petiole + (1 - petiole) * s1).at, way = unit(add(b, a, -1)), n = cross(side, way), seg = tier === 0 ? 5 : 2;
        // (The side veins run out toward the tip, the more the nearer they are to it, and the tears with them.)
        const slant = 0.02 + 0.13 * s0, lift = 0.42 - 1.0 * age + (own() - 0.5) * (0.12 + 0.6 * age), limp = (0.3 + 1.0 * age) * (0.6 + 0.8 * own()), turn = (own() - 0.5) * (0.1 + 1.0 * age), rows: V3[][] = [], span = scaled(add(b, a, -1), 0.5);
        let d = unit(add(add(scaled(side, hand * Math.cos(lift)), n, Math.sin(lift)), way, (slant * long * (1 - petiole)) / half)), mid = scaled(add(a, b), 0.5);
        for (let q = 0; q <= seg; q++) {
          const t = q / seg, h = scaled(turned(span, d, turn * t * t), 1 - 0.1 * t * age), w = yellow ? half * bananaWidth((s0 + s1) / 2) : half * 1.12;
          rows.push(hand > 0 ? [add(mid, h), add(mid, h, -1)] : [add(mid, h, -1), add(mid, h)]);
          mid = add(mid, d, w / seg);
          d = unit(add(d, [0, -1, 0], limp / seg));
        }
        pen.tone = Math.min(1, Math.max(0, tone + (own() - 0.5) * 0.2)); pen.phase = own() * TAU;
        const sway = (t: number) => (0.012 + 0.03 * age) * t;
        if (yellow) { pen.gloss = -0.5; cloth(pen, rows, "stripBananaOld", sway); }
        else cloth(pen, rows, "leafBanana", sway, (q, c) => { const t = q / seg, s = (c === 0) === hand > 0 ? s1 : s0; return [0.5 + 0.5 * t * hand * (flip ? -1 : 1), Math.min(1, s + slant * t)]; });
      }
    }
  }
  // The leaf to come, still rolled.
  pen.shade = HERB_SHADE.stem; pen.tone = 0.75; pen.sway = 0; pen.gloss = 0.4;
  const spear = course(stem[8], unit(add(UP, toward(heading, 0), 0.1)), 1.1 + 0.4 * dice(), 4, 0, dice, 0.03);
  if (tier === 0) pen.tube(spear, (t) => 0.03 * (1 - t) ** 0.6 + 0.004, "stalkTaro", 5); else if (tier === 1) pen.band([spear[0], spear[2], spear[4]], (t) => 0.03 * (1 - t) ** 0.6 + 0.004, "stalkTaro");
  // Dead leaves: their stalks have given way at the stem, and they hang from there clear of it.
  for (let i = 0; i < 5; i++) {
    const rnd = fork(dice), yaw = heading + 1.1 + i * 1.45 + rnd() * 0.7, from = along(stem, 0.72 + 0.24 * rnd()), long = Math.min(from.at[1] - 0.05, 1.3 + 0.55 * rnd());
    pen.shade = HERB_SHADE.leaf; pen.gloss = -1; pen.tone = 0.15 + 0.6 * rnd(); pen.phase = rnd() * TAU;
    const path = arch(add(from.at, toward(yaw, 0), 0.03), yaw, long, 0.75, -1.5 - 0.05 * rnd(), 14, 0.24 + 0.1 * rnd(), (rnd() - 0.5) * 0.8), half = long * (0.2 + 0.05 * rnd()), twist = (rnd() - 0.5) * 1.8;
    if (tier === 2) { strap(pen, path, yaw, half * 0.8, "leafBananaDead", { seg: i === 2 || i === 4 ? 1 : 2, cols: 1, lift: () => 0, sway: 0.03 }); continue; }
    strap(pen, path, yaw, half, "leafBananaDead", { seg: tier ? 5 : 11, cols: tier ? 2 : 4, lift: (t) => -0.55 - 0.6 * t, wave: tier ? 0 : 0.22, waves: 2.6, twist, sway: 0.03, mid: deadMid });
  }
  // Dry sheaths that come away from the foot.
  for (let i = 0; i < 5; i++) {
    const rnd = fork(dice);
    if (tier === 2) continue;
    const yaw = heading + i * 1.3 + rnd() * 0.5, up = 0.05 + 0.5 * rnd() * rnd();
    pen.tone = 0.1 + 0.5 * rnd(); pen.sway = 0;
    blade(pen, add(along(stem, up).at, toward(yaw, 0), girth(up) + 0.004), unit(add(UP, toward(yaw, 0), 0.1 + 0.2 * rnd())), toward(yaw, 0), { long: 0.42 + 0.35 * rnd(), wide: 0.13 + 0.05 * rnd(), cell: rnd() < 0.5 ? "stripBananaDeadA" : "stripBananaDeadB", seg: tier ? 2 : 4, cols: 2, sag: 0.35 + 0.8 * rnd(), fold: -0.55, droop: 0.2 });
  }
  // Young plants from the same root.
  for (let i = 0; i < 2; i++) {
    const rnd = fork(dice), yaw = heading + 0.8 + i * 2.7 + rnd(), foot = scaled(toward(yaw, 0), 0.3 + 0.14 * rnd()), high = 0.35 + 0.4 * rnd(), shoot = course(add(foot, [0, -0.03, 0]), unit(add(UP, toward(yaw, 0), 0.18)), high, 3, 0.1, rnd, 0.03);
    if (tier === 2) { pen.shade = HERB_SHADE.leaf; pen.tone = 0.5; pen.gloss = 0.4; pen.sway = 0.02; card(pen, add(shoot[0], toward(yaw, 0), 0.1), 0.31, high + 0.6, "leafBanana", 0.05); continue; }
    pen.shade = HERB_SHADE.stem; pen.tone = 0.6; pen.gloss = 0.3;
    if (tier === 0) pen.tube(shoot, (t) => 0.036 - 0.014 * t, "trunkBanana", 6); else pen.band([shoot[0], shoot[3]], () => 0.03, "trunkBanana");
    for (let k = 0; k < 4; k++) {
      const own = fork(rnd), y = yaw + k * 2.5 + own() * 0.5, path = arch(shoot[3], y, (0.75 + 0.35 * own()) * (0.8 + high * 0.5), 1.42 - 0.12 * k, 0.75 - 0.5 * k * 0.5, 6, 1.4, 0);
      pen.shade = HERB_SHADE.stem; pen.tone = 0.55;
      pen.band(tier ? [path[0], path[2]] : path, (t) => 0.008 * (1 - t) + 0.001, "stalkTaro");
      pen.shade = HERB_SHADE.leaf; pen.tone = 0.35 + 0.5 * own(); pen.gloss = 0.55;
      strap(pen, path, y, 0.13 + 0.04 * own(), "leafBanana", { seg: tier ? 3 : 6, cols: tier ? 2 : 4, lift: () => 0.35, wave: tier ? 0 : 0.06, from: 0.1, sway: 0.015, flip: k % 2 > 0 });
    }
  }
};

/**
 * Elephant ear: a sheaf of thick stalks out of the ground, each wrapped round the next at its foot, each with one huge
 * arrow of a leaf that nods from the top of it, its veins sunk and the skin between them swollen.
 */
const elephantEar: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, leaves = 10, folds = [0.312, 0.375, 0.48, 0.597, 0.735, 0.87];
  for (let i = 0; i < leaves; i++) {
    const rnd = fork(dice), age = 1 - i / (leaves - 1), old = i === 0, yaw = heading + i * 2.4 + (rnd() - 0.5) * 0.5, long = old ? 0.7 : (1.0 + 0.46 * rnd()) * (1.08 - 0.34 * age), size = (0.68 + 0.24 * rnd()) * (i === leaves - 1 ? 0.72 : 1);
    const stalk = course(add([0, -0.03, 0], toward(yaw, 0), 0.03 + 0.05 * age), toward(yaw, 1.46 - 0.46 * age), long, 8, (old ? -1.25 : -0.3 - 0.45 * age) + 0.2 * (rnd() - 0.5), rnd, 0.05), foot = 0.03 + 0.006 * rnd(), r = (t: number) => foot * (1 - t) ** 1.6 + 0.0105;
    pen.shade = HERB_SHADE.stem; pen.tone = old ? 0.3 : 0.4 + 0.3 * rnd(); pen.sway = 0; pen.gloss = 0.45;
    if (tier === 0) skin(pen, stalk, r, "stalkTaro", { per: 1.7, sides: 7, steps: old ? 6 : 8, from: 0.04 }); else pen.band(tier === 1 ? thinned(stalk, 2) : [stalk[0], stalk[4], stalk[8]], r, "stalkTaro");
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.2 + 0.55 * rnd(); pen.phase = rnd() * TAU; pen.sway = 0.06; pen.gloss = old ? 0.2 : 0.7;
    const look = yaw + (rnd() - 0.5) * 0.6, sag = 0.35 + 0.45 * rnd() * (0.5 + age), up = unit(add(add(UP, toward(look, 0), 0.55), toward(look + Math.PI / 2, 0), (rnd() - 0.5) * 0.7));
    const cell = old ? "leafTaroOld" : rnd() < 0.62 - 0.4 * age ? "leafTaroA" : age > 0.35 ? "leafTaroB" : "leafTaroA";
    blade(pen, stalk[8], toward(look, clear(stalk[8][1], size * 0.71, -0.35 - 0.6 * age + 0.4 * (rnd() - 0.5), sag)), up, { long: size, wide: size * (0.6 + 0.06 * rnd()), cell, joint: 0.291, seg: [10, 4, 1][tier], cols: [8, 4, 2][tier], sag, back: 0.5, fold: 0.34, droop: 0.75 + 0.45 * rnd(), folds, slant: tier ? 0 : 0.58, ripple: (tier ? 0 : 1) * (0.1 + 0.05 * rnd()), twist: (rnd() - 0.5) * 0.4, flip: rnd() < 0.5 });
  }
  // The next leaf, rolled up on its stalk.
  const yaw = heading + leaves * 2.4, stalk = course([0, 0, 0], toward(yaw, 1.5), 0.66 + 0.2 * dice(), 4, -0.05, dice, 0.05), roll = course(stalk[4], unit(add(UP, toward(yaw, 0), 0.25)), 0.36, 4, 0, dice, 0.05);
  pen.shade = HERB_SHADE.stem; pen.tone = 0.7; pen.sway = 0; pen.gloss = 0.5;
  if (tier === 0) { pen.tube(stalk, (t) => 0.017 - 0.008 * t, "stalkTaro", 6); pen.tube(roll, (t) => 0.021 * Math.sin(Math.PI * (0.1 + 0.88 * t)) + 0.001, "stalkTaro", 6); }
  else if (tier === 1) { pen.band([stalk[0], stalk[4]], () => 0.012, "stalkTaro"); pen.band([roll[0], roll[2], roll[4]], (t) => 0.02 * Math.sin(Math.PI * (0.1 + 0.88 * t)) + 0.001, "stalkTaro"); }
};

/** How long a tree fern's leaflets are at `s` of the leafy part of the frond, as a share of its longest. */
const pinnaLong = (s: number) => (s < 0.35 ? 0.6 + 0.4 * Math.sin((s / 0.35) * 1.57) : Math.max(0.06, 1 - 0.94 * ((s - 0.35) / 0.65) ** 1.25));

/**
 * Tree fern: a trunk of old frond bases matted over with black roots, and on top of it a wide crown of long arching
 * fronds, the new ones still rolled up in the middle, the dead ones hanging round the trunk.
 */
const treeFern: Grower = (pen, dice, tier) => {
  pen.supple = false;
  const heading = dice() * TAU, tall = 1.95 + 0.75 * dice(), lean = toward(dice() * TAU, 0), trunk = course([0, -0.05, 0], unit(add(UP, lean, 0.12)), tall, 8, 0.12, dice, 0.05), girth = (t: number) => 0.078 + 0.06 * Math.max(0, 1 - t * 3.2) ** 2 + 0.018 * Math.max(0, t - 0.6) / 0.4, top = trunk[8];
  pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.phase = heading;
  const bark = dice();
  if (tier === 0) skin(pen, trunk, girth, "trunkFern", { per: 1.1, sides: 9, steps: 11, from: bark, knobs: 0.09 }); else if (tier === 1) pen.band(thinned(trunk, 2), girth, "trunkFern"); else pen.band([trunk[0], trunk[8]], (t) => 0.1 - 0.018 * t, "trunkFern");
  // Stubs of the fronds that have gone.
  for (let i = 0; i < 9; i++) { const rnd = fork(dice); if (tier) continue; const yaw = heading + i * 2.4, from = chord(trunk, 0.66 + 0.33 * (i / 9)), out = add(from.at, toward(yaw, 0), 0.07); pen.tone = 0.3 + 0.5 * rnd(); pen.tube([out, add(out, toward(yaw, 0.9 + 0.3 * rnd()), 0.07 + 0.07 * rnd())], (t) => 0.017 - 0.006 * t, "trunkFern", 4); }
  const fronds = 18;
  for (let i = 0; i < fronds; i++) {
    const rnd = fork(dice), age = 1 - i / (fronds - 1), yaw = heading + i * 2.4 + (rnd() - 0.5) * 0.4, long = (2.0 + 0.45 * rnd()) * (i > fronds - 3 ? 0.72 : 1), bare = 0.13;
    // (Far off four of the older ones are left out, one on each side; the young ones make the outline.)
    if (tier === 2 && i % 2 && i > 2 && i < 10) continue;
    const path = arch(add(add(top, toward(yaw, 0), 0.05), UP, -0.16 * age), yaw, long, 1.32 - 0.72 * age + 0.16 * (rnd() - 0.5), -0.25 - 0.75 * age + 0.35 * (rnd() - 0.5), 10, 1.15, (rnd() - 0.5) * 0.7), tone = 0.15 + 0.6 * rnd() * (1.1 - 0.5 * age), reach = long * 0.21 * (0.92 + 0.16 * rnd()), hang = 0.25 + 0.5 * age * rnd();
    pen.shade = HERB_SHADE.stem; pen.tone = 0.35; pen.sway = 0;
    if (tier === 0) pen.band(path.filter((_, k) => k !== 7 && k !== 9), (t) => 0.0105 * (1 - 0.94 * t) ** 0.8 + 0.001, "rootAir");
    pen.shade = HERB_SHADE.leaf; pen.tone = tone; pen.phase = rnd() * TAU;
    const yawAt = (way: V3): V3 => unit([-way[2], 0, way[0]]);
    if (tier === 0) {
      const pairs = 22, last = 10;
      for (let k = 0; k < pairs + last; k++) {
        // (Closer together towards the tip, as they grow shorter there; the last ones are too small to bend.)
        const small = k >= pairs, s = small ? 0.84 + 0.16 * ((k - pairs + 0.4) / last) : 0.84 * ((k + 0.5) / pairs) ** 0.84, { at, way } = chord(path, bare + (1 - bare) * s), side = yawAt(way), n = cross(side, way), l = reach * pinnaLong(s), on = -0.22 + 0.42 * Math.min(1, s * 2.6) + 0.75 * Math.max(0, s - 0.5);
        for (const hand of [-1, 1]) {
          const wild = rnd();
          pen.tone = Math.min(1, tone + 0.16 * (wild - 0.5)); pen.sway = 0.012;
          pen.leaf(at, unit(add(add(scaled(side, hand * Math.cos(on)), way, Math.sin(on)), n, 0.16 - hang * 0.4 + 0.18 * (wild - 0.5))), n, { long: l * (0.94 + 0.1 * wild), wide: Math.max(l * 0.215, 0.02), cell: "pinnaFern", seg: small ? 1 : 2, cols: 1, sag: hang + 0.3 * wild });
        }
      }
      const { at, way } = chord(path, 0.99);
      pen.tone = tone;
      pen.leaf(at, way, cross(yawAt(way), way), { long: 0.06, wide: 0.02, cell: "pinnaFern", seg: 1, cols: 1 });
      continue;
    }
    // Farther off the whole frond is one bent picture (a flat one for those that stand upright in the middle).
    const seg = tier === 1 ? 6 : 2, cols = tier === 1 ? 4 : i < fronds - 2 ? 2 : 1, rows: V3[][] = [];
    for (let q = 0; q <= seg; q++) { const { at, way } = chord(path, q / seg), side = yawAt(way), n = cross(side, way); rows.push(Array.from({ length: cols + 1 }, (_, k) => { const c = (k / cols) * 2 - 1; return add(add(at, side, c * reach * 1.02), n, 0.1 * reach * Math.abs(c) - (hang + 0.1) * reach * c * c * 0.7); })); }
    cloth(pen, rows, "frondFern", (t) => 0.02 * t);
  }
  // The next ones, rolled up in brown wool.
  for (let i = 0; i < 4; i++) { const rnd = fork(dice), yaw = heading + 1 + i * 1.7; if (tier === 2) continue; pen.shade = HERB_SHADE.stem; pen.tone = 0.35 + 0.4 * rnd(); pen.sway = 0; crozier(pen, add(add(top, toward(yaw, 0), 0.035), UP, -0.03), yaw, 0.16 + 0.32 * rnd(), 0.036 + 0.014 * rnd(), 0.0125, "rootAir", tier); }
  // The dead ones, folded down against the trunk.
  for (let i = 0; i < 7; i++) {
    const rnd = fork(dice), yaw = heading + 0.5 + i * 0.95 + (rnd() - 0.5) * 0.7, long = Math.min(tall - 0.12, 0.8 + 0.95 * rnd()), wide = 0.13 + 0.08 * rnd(), rise = 0.35 * rnd() - 0.2, drift = (rnd() - 0.5) * 0.9, turn = (rnd() - 0.5) * 1.2;
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.15 + 0.6 * rnd(); pen.phase = rnd() * TAU; pen.gloss = -1;
    const path = arch(add(add(top, toward(yaw, 0), 0.08), UP, -0.1), yaw, long, rise, -1.62, 7, 0.32, drift);
    // (Far off each is one flat piece from the trunk to its tip: together they still make a skirt round it.)
    if (tier === 2) { strap(pen, path, yaw, wide, "frondFernDead", { seg: 1, cols: 1, lift: () => 0 }); continue; }
    const side: V3 = [-Math.sin(yaw), 0, Math.cos(yaw)], seg = tier ? 3 : 7, rows: V3[][] = [];
    for (let q = 0; q <= seg; q++) { const { at, way } = chord(path, q / seg), b = turned(side, way, turn * (q / seg)), n = cross(b, way); rows.push([-1, 0, 1].map((c) => add(add(at, b, c * wide), n, -0.35 * wide * Math.abs(c)))); }
    cloth(pen, rows, "frondFernDead", (t) => 0.03 * t);
  }
};

/** A young fern frond still rolled up: a stalk from `foot` with a coil at its head, bent over toward `yaw`. */
function crozier(pen: Pen, foot: V3, yaw: number, high: number, coil: number, thick: number, cell: HerbCellName, tier: number) {
  const side = toward(yaw, 0), mid = add(add(foot, UP, high), side, thick * 2 + coil), path: V3[] = [foot, add(add(foot, UP, high * 0.5), side, thick * 1.4)];
  for (let k = 0; k <= 14; k++) { const a = Math.PI - k * 0.62, r = coil * (1 - 0.055 * k); path.push(add(add(mid, side, Math.cos(a) * r), UP, Math.sin(a) * r)); }
  if (tier === 0) pen.tube(path, (t) => thick * (1 - 0.5 * t), cell, 5); else pen.band([path[0], path[1], path[3], path[6]], () => thick, cell);
}

/** Bird's-nest fern: whole, wavy, shining fronds in a funnel round a brown woolly heart, the oldest dead and hanging outside. */
const birdsNestFern: Grower = (pen, dice, tier) => {
  pen.supple = false;
  const heading = dice() * TAU, fronds = 29;
  pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.phase = heading;
  if (tier < 2) pen.turnedBody([0, -0.03, 0], UP, 0.17, [[0, 0.12], [0.45, 0.125], [0.8, 0.085], [1, 0.03]], "trunkFern", tier ? 5 : 9, (t) => 0.1 + 0.25 * t, toward(heading, 0));
  else pen.band([[0, -0.03, 0], [0, 0.13, 0]], () => 0.115, "trunkFern");
  for (let i = 0; i < fronds; i++) {
    const rnd = fork(dice), age = 1 - i / (fronds - 1), yaw = heading + i * 2.4 + (rnd() - 0.5) * 0.5, long = (0.74 + 0.36 * rnd()) * (i > fronds - 5 ? 0.7 : 1), rise = 1.42 - 0.72 * age + 0.22 * (rnd() - 0.5), end = 0.85 - 1.5 * age + 0.5 * (rnd() - 0.5);
    if (tier === 2 && (i % 2 || i > 25)) continue;
    const path = arch([Math.cos(yaw) * (0.03 + 0.05 * age), 0.1 - 0.05 * age, Math.sin(yaw) * (0.03 + 0.05 * age)], yaw, long, rise, end, 16, 1.4, (rnd() - 0.5) * 0.5), pick = rnd();
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.2 + 0.65 * rnd() * (1.1 - 0.5 * age); pen.phase = rnd() * TAU; pen.gloss = 0.75;
    strap(pen, path, yaw, long * (0.088 + 0.02 * rnd()) * (tier === 2 ? 1.3 : 1), pick < 0.4 ? "frondNestA" : pick < 0.75 ? "frondNestB" : "frondNestC", { seg: [16, 5, 2][tier], cols: tier ? 2 : 4, lift: (t) => 0.75 * (1 - t) ** 1.5 + 0.12 - 0.2 * age, wave: tier ? 0 : 0.2, waves: 4.5, twist: (rnd() - 0.5) * 0.9, sway: 0.03, flip: rnd() < 0.5 });
  }
  for (let i = 0; i < 6; i++) {
    const rnd = fork(dice), yaw = heading + 0.7 + i * 1.05 + (rnd() - 0.5) * 0.8, long = 0.5 + 0.35 * rnd();
    if (tier === 2 && i % 3) continue;
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.1 + 0.6 * rnd(); pen.phase = rnd() * TAU; pen.gloss = -1;
    strap(pen, arch([Math.cos(yaw) * 0.09, 0.09, Math.sin(yaw) * 0.09], yaw, long, 0.55 + 0.4 * rnd(), -0.75 - 0.35 * rnd(), 10, 0.55, (rnd() - 0.5) * 0.9), yaw, long * 0.095, "frondNestDead", { seg: [9, 4, 1][tier], cols: 2, lift: () => 0.35, wave: tier ? 0 : 0.35, waves: 3, twist: (rnd() - 0.5) * 2, sway: 0.01 });
  }
  if (tier < 2) for (let i = 0; i < 4; i++) { const rnd = fork(dice), yaw = heading + 2 + i * 1.7; pen.shade = HERB_SHADE.stem; pen.tone = 0.55 + 0.4 * rnd(); pen.gloss = 0.3; crozier(pen, [Math.cos(yaw) * 0.03, 0.1, Math.sin(yaw) * 0.03], yaw, 0.06 + 0.16 * rnd(), 0.017 + 0.008 * rnd(), 0.0065, "stalkTaro", tier); }
};

/** The outline of a boat-shaped bract's picture, [height, keel, rim]: how far to the right (0 to 1) its closed and its open edge are. */
type Boat = readonly (readonly [number, number, number])[];
const BEAK: Boat = [[0, 0.97, 0.5], [0.15, 0.82, 0.15], [0.42, 0.82, 0.08], [0.72, 0.72, 0.3], [1, 0.56, 0.53]];
const CLAW: Boat = [[0, 0.32, 0.72], [0.24, 0.12, 0.96], [0.5, 0.03, 0.8], [0.76, 0.13, 0.46], [1, 0.36, 0.39]];

/**
 * A bract like a small boat: two walls that meet in the keel and stand open along the rim, from `at` the way `way`, the
 * keel toward `keel`. `wide` is its width in the picture, `thick` how far its walls stand apart (share of the length).
 */
function boat(pen: Pen, at: V3, way: V3, keel: V3, long: number, wide: number, thick: number, cell: HerbCellName, shape: Boat, plain: boolean) {
  const W = unit(way), K = squared(W, keel), S = cross(W, K), base = (shape[0][1] + shape[0][2]) / 2, over = shape[1][1] < shape[1][2] ? 1 : -1, rows = plain ? shape.filter((_, i) => i !== shape.length - 2) : shape;
  for (const hand of [-1, 1]) {
    const uvs: [number, number][][] = [], places = rows.map(([v, l, r]) => {
      const body = Math.sin(Math.PI * Math.min(1, 0.16 + 0.86 * v)) ** 0.8, row = [0, 0.45, 1].map((h) => ({ u: l + (r - l) * h, out: thick * body * [0, 1, 0.42][h === 0 ? 0 : h === 1 ? 2 : 1] }));
      if (hand > 0) row.reverse();
      uvs.push(row.map((p) => [p.u, v]));
      return row.map((p) => add(add(add(at, W, v * long), K, over * (base - p.u) * wide), S, hand * p.out * long));
    });
    cloth(pen, places, cell, undefined, (i, k) => uvs[i][k]);
  }
}

/** A flower spike of the lobster claw hanging from `path`: claws left and right of a red stalk, big above and small below, tips down. */
function claws(pen: Pen, rnd: () => number, path: readonly V3[], yaw: number, tier: number) {
  const S: V3 = [Math.cos(yaw), 0, Math.sin(yaw)], first = 0.36, many = 12, tone = 0.3 + 0.4 * rnd(), rod: V3[] = [];
  pen.phase = rnd() * TAU; pen.sway = 0;
  if (tier) {
    const a = along(path, first).at, b = along(path, 0.72).at, c = add(path[path.length - 1], UP, -0.04), side = (p: V3, w: number): V3[] => [add(p, S, -w), add(p, S, w)];
    pen.shade = HERB_SHADE.flower; pen.tone = tone; pen.gloss = 0;
    cloth(pen, tier === 1 ? [side(a, 0.115), side(b, 0.115), side(c, 0.115)] : [side(a, 0.13), side(c, 0.13)], "spikeHeliconia");
    // (Seen from its narrow side it is still as thick as its claws.)
    const T: V3 = [-S[2], 0, S[0]], thin = (p: V3): V3[] => [add(p, T, -0.055), add(p, T, 0.055)];
    cloth(pen, [thin(a), thin(c)], "spikeHeliconia");
    pen.shade = HERB_SHADE.stem; pen.tone = 0.5;
    pen.band(tier === 1 ? [path[0], path[3], path[path.length - 1]] : [path[0], path[path.length - 1]], () => (tier === 1 ? 0.011 : 0.016), "bractHeliconiaB", 0, 0.1, 0.28);
    return;
  }
  for (let j = 0; j < many; j++) {
    const own = fork(rnd), t = j / (many - 1), hand = j % 2 ? 1 : -1, last = j === many - 1, { at, way } = along(path, first + (1 - first) * (1 - (1 - t) ** 1.25)), place = add(at, S, hand * 0.007), open = last ? 0.12 : 1.28 - 0.72 * t + 0.12 * (own() - 0.5), long = 0.182 - 0.118 * t;
    rod.push(place);
    pen.shade = HERB_SHADE.flower; pen.tone = Math.min(1, Math.max(0, tone + 0.3 * (own() - 0.5))); pen.gloss = 0.45;
    const out = add(add(scaled(way, Math.cos(open)), S, hand * Math.sin(open)), cross(way, S), 0.25 * (own() - 0.5)), keel = add(scaled(way, -Math.sin(open)), S, hand * Math.cos(open));
    boat(pen, place, out, keel, long, long * 0.36, 0.105, own() < 0.65 ? "bractHeliconiaA" : "bractHeliconiaB", CLAW, t > 0.6);
  }
  pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.gloss = 0;
  pen.band([path[0], path[1], path[2], path[3], ...rod.filter((_, j) => j % 2 === 0)], (t) => 0.0075 - 0.003 * t, "bractHeliconiaB", 0, 0.1, 0.28);
}

/**
 * Lobster claw: a loose clump of slender false stems, each with its paddle leaves in two rows, upright and arching at
 * the tips; from the tops of some hang the flower spikes, boat-shaped scarlet and yellow bracts left and right on a zigzag stalk.
 */
const heliconia: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, shoots = 11, bloom = fork(dice);
  for (let s = 0; s < shoots; s++) {
    const rnd = fork(dice), turn = heading + s * 2.4, far = 0.34 * Math.sqrt((s + 0.4) / shoots), foot: V3 = [Math.cos(turn) * far, -0.03, Math.sin(turn) * far], young = s % 4 === 3, high = (0.95 + 0.5 * rnd()) * (1.12 - 0.5 * far) * (young ? 0.36 : 1), stem = course(foot, unit(add(UP, toward(turn, 0), 0.05 + 0.5 * far)), high, 5, 0, rnd, 0.03), row = rnd() * TAU, leaves = young ? 3 : 4;
    pen.shade = HERB_SHADE.stem; pen.tone = 0.35 + 0.4 * rnd(); pen.sway = 0; pen.gloss = 0.3;
    const r = (t: number) => 0.0145 - 0.005 * t;
    if (tier === 0) skin(pen, stem, r, "stalkTaro", { per: 1.5, sides: 6, steps: 4, from: 0.1 }); else if (tier === 1 || !young) pen.band(tier === 1 ? [stem[0], stem[2], stem[5]] : [stem[0], stem[5]], r, "stalkTaro");
    for (let i = 0; i < leaves; i++) {
      const own = fork(rnd), age = 1 - i / (leaves - 1), yaw = row + (i % 2) * Math.PI + (own() - 0.5) * 0.7, from = along(stem, 0.62 + 0.38 * (i / (leaves - 1))), blade = (0.78 + 0.3 * own()) * (i === leaves - 1 ? 0.9 : 1) * (young ? 0.68 : 1), stalk = 0.16 + 0.16 * age, long = blade + stalk;
      if (tier === 2 && (i % 2 || young)) continue;
      const path = arch(from.at, yaw, long, 1.46 - 0.42 * age + 0.14 * (own() - 0.5), 1.1 - 1.25 * age + 0.45 * (own() - 0.5), 12, 1.7, (own() - 0.5) * 0.5), old = i === 0 && own() < 0.22;
      pen.shade = HERB_SHADE.stem; pen.tone = 0.45 + 0.3 * own(); pen.gloss = 0.3;
      if (tier === 0) rib(pen, path, yaw, (t) => 0.0075 * (1 - t) ** 0.8 + 0.0008, "stalkTaro", 3, 5, 0.68); else if (tier === 1) pen.band([path[0], path[5]], () => 0.006, "stalkTaro");
      pen.shade = HERB_SHADE.leaf; pen.tone = 0.2 + 0.6 * own() * (1 - 0.4 * age); pen.phase = own() * TAU; pen.gloss = old ? -1 : 0.6;
      strap(pen, path, yaw, blade * (0.135 + 0.025 * own()) * (tier === 2 ? 1.3 : 1), old ? "leafPaddleDead" : own() < 0.6 - 0.3 * age ? "leafHeliconiaA" : "leafHeliconiaB", { seg: [7, 4, 2][tier], cols: [4, 2, 1][tier], lift: (t) => (0.5 - 0.35 * age) * (1 - 0.6 * t) + (old ? 0.5 : 0), wave: tier ? 0 : 0.11, waves: 3.5, twist: (own() - 0.5) * 0.8, from: tier === 2 ? 0 : stalk / long, neck: tier === 2 ? 0.12 : undefined, sway: 0.03, flip: own() < 0.5 });
    }
    // Every third shoot is old enough to flower: the spike bends out over the leaves' stalks and hangs from there.
    if (s % 4 === 1) {
      const own = fork(bloom), out = turn + (own() - 0.5) * 0.8;
      claws(pen, own, arch(stem[5], out, 0.64 + 0.12 * own(), 1.1, -1.6, 9, 0.4, 0), out + 1.57 + (own() - 0.5) * 1.4, tier);
    }
  }
};

/** The bird of paradise's flower: a stiff stalk along `path`, on its end a beak that points the way `yaw`, and out of the beak a crest of orange with a blue arrow in it. */
function bird(pen: Pen, rnd: () => number, path: readonly V3[], yaw: number, tier: number) {
  const top = path[path.length - 1], ahead = toward(yaw, 0.16 + 0.3 * rnd()), over = squared(ahead, UP), side = cross(ahead, over), long = 0.17 + 0.03 * rnd(), nape = add(add(top, ahead, 0.035), over, 0.004);
  pen.shade = HERB_SHADE.stem; pen.tone = 0.4 + 0.2 * rnd(); pen.sway = 0; pen.gloss = 0.3;
  if (tier === 0) pen.tube([...path, nape], (t) => 0.0085 - 0.0015 * t, "stalkTaro", 5); else pen.band(tier === 1 ? [path[0], path[3], nape] : [path[0], nape], () => 0.0075, "stalkTaro");
  pen.shade = HERB_SHADE.flower; pen.phase = rnd() * TAU; pen.tone = 0.5; pen.gloss = 0.35;
  const from = add(top, ahead, -0.012);
  if (tier === 0) boat(pen, from, ahead, scaled(over, -1), long, long * 0.2, 0.05, "beakStrelitzia", BEAK, false);
  else if (tier === 1) cloth(pen, [0, 1].map((t) => [0, 1].map((k) => add(add(from, ahead, t * long), over, (0.55 - k) * long * 0.2))), "beakStrelitzia");
  // One flower after another comes out of the beak: each three orange sepals and a blue arrow.
  const third = rnd() < 0.2, flowers = tier === 2 ? 1 : third ? 3 : 2;
  for (let f = 0; f < 3; f++) {
    const own = fork(rnd), base = add(add(from, ahead, long * (0.13 + 0.09 * f)), over, long * 0.05), tip = 0.55 - 0.55 * f + 0.25 * (own() - 0.5);
    if (f >= flowers) continue;
    for (let k = 0; k < 3; k++) {
      const go = tip - 0.46 * k + 0.2 * (own() - 0.5), out = (k === 1 ? 0.16 : -0.14) + 0.36 * (own() - 0.5), dir = unit(add(add(scaled(over, Math.cos(go)), ahead, Math.sin(go)), side, out)), big = (0.095 + 0.02 * own()) * (f === 2 ? 0.8 : 1);
      pen.tone = 0.3 + 0.4 * own();
      const curl = 0.35 * (own() - 0.3);
      if (tier === 2 && k !== 1) continue;
      pen.leaf(base, dir, add(scaled(side, k % 2 ? 1 : -1), ahead, 0.5), { long: tier === 2 ? 0.13 : big, wide: tier === 2 ? 0.075 : big * 0.25, cell: k === 1 ? "sepalStrelitziaB" : "sepalStrelitziaA", seg: tier ? 1 : 3, cols: tier ? 1 : 2, fold: tier ? 0 : 0.55, curl: tier ? 0 : curl });
    }
    if (tier === 2) continue;
    const go = tip + 0.42, dir = unit(add(add(scaled(over, Math.cos(go)), ahead, Math.sin(go)), side, 0.1 * (own() - 0.5)));
    pen.tone = 0.5;
    pen.leaf(base, dir, tier ? side : add(scaled(over, 1), ahead, -0.4), { long: 0.085, wide: 0.0165, cell: "petalStrelitzia", seg: tier ? 1 : 2, cols: tier ? 1 : 2, fold: tier ? 0 : 0.6 });
  }
}

/** Bird of paradise: fans of stiff grey-green paddles on round stalks straight out of the ground, close together, and among them the beaked flowers. */
const birdOfParadise: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, fans = 5, each = 7;
  for (let s = 0; s < fans; s++) {
    const shoot = fork(dice), turn = heading + s * 2.4 + shoot() * 0.6, far = s ? 0.13 + 0.09 * shoot() : 0, plane = shoot() * TAU, tilt = 0.3 * far * 3;
    for (let i = 0; i < each; i++) {
      const rnd = fork(shoot), age = 1 - i / (each - 1), side = i % 2 ? 1 : -1, old = s === 1 && i === 0, blade = (0.38 + 0.12 * rnd()) * (i === each - 1 ? 0.8 : 1), stalk = (0.42 + 0.3 * rnd()) * (1.05 - 0.2 * age), long = stalk + blade;
      if (tier === 2 && (i + s) % 2) continue;
      // Left and right in the fan, the older ones lower down and further out.
      const lean = 0.05 + 0.62 * age + 0.12 * (rnd() - 0.5), yaw = plane + (side < 0 ? Math.PI : 0) + (rnd() - 0.5) * 0.7, dir = unit(add(add(scaled(toward(yaw, 0), Math.sin(lean)), UP, Math.cos(lean)), toward(turn, 0), tilt)), go = Math.atan2(dir[2], dir[0]), rise = Math.asin(dir[1]);
      const at: V3 = [Math.cos(turn) * far + Math.cos(yaw) * 0.03 * age, -0.03, Math.sin(turn) * far + Math.sin(yaw) * 0.03 * age], path = arch(at, go, long, Math.min(1.5, rise + 0.1), rise - 0.1 - 0.45 * age * rnd() - (old ? 1.1 : 0), 10, 1.6, (rnd() - 0.5) * 0.3);
      pen.shade = HERB_SHADE.stem; pen.tone = (old ? 0.2 : 0.25 + 0.4 * rnd()) * (tier ? 0.4 : 1); pen.sway = 0; pen.gloss = 0.25;
      const r = (t: number) => 0.0105 - 0.0035 * t - 0.0068 * Math.max(0, (t - stalk / long) / (1 - stalk / long)) ** 0.6, look = go + (rnd() - 0.5) * 1.6;
      if (tier === 0) rib(pen, path, look, r, "stalkTaro", 4, 5); else if (tier === 1) pen.band([path[0], path[6]], r, "stalkTaro"); else if (i < 4) pen.band([path[0], path[4]], () => 0.009, "stalkTaro");
      pen.shade = HERB_SHADE.leaf; pen.tone = 0.2 + 0.6 * rnd(); pen.phase = rnd() * TAU; pen.gloss = old ? -1 : 0.5;
      strap(pen, path, look, blade * (0.185 + 0.025 * rnd()) * (tier === 2 ? 1.25 : 1), old ? "leafPaddleDead" : "leafStrelitzia", { seg: [6, 3, 2][tier], cols: [4, 2, 1][tier], lift: (t) => 0.7 - 0.35 * t, wave: tier ? 0 : 0.09, waves: 2.5, twist: (rnd() - 0.5) * 0.5, from: tier === 2 ? 0.3 : stalk / long, neck: tier === 2 ? 0.12 : undefined, sway: 0.012, flip: rnd() < 0.5 });
    }
  }
  // The flowers stand a little above the leaves, their beaks pointing out of the clump.
  for (let i = 0; i < 6; i++) {
    const rnd = fork(dice), turn = heading + 0.6 + i * 2.4, yaw = turn + (rnd() - 0.5) * 1.4, foot: V3 = [Math.cos(turn) * 0.12, -0.03, Math.sin(turn) * 0.12];
    bird(pen, rnd, course(foot, unit(add(UP, toward(turn, 0), 0.1 + 0.28 * rnd())), 1.02 + 0.3 * rnd(), 5, 0, rnd, 0.03), yaw, tier);
  }
};

/** A card as the pen's own, but mirrored where asked, and `low` above its foot. (It reads a little inside its cell: from far off a picture beside it on the sheet would else show as a line along its edge.) */
function card(pen: Pen, foot: V3, width: number, height: number, cell: HerbCellName, low = 0, mirrored = false) {
  const q = [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]].map(([x, y]) => pen.point(foot, [x * width, low + y * height, 0], cell, 0.5 + 0.94 * (mirrored ? -x : x), 0.5 + 0.94 * (y - 0.5), HERB_SETUP.card, 0, pen.sway * y));
  pen.face(q[0], q[1], q[2], q[1], q[3], q[2]);
}

/** A cane as a band that turns to the eye, `half` as thick at so many metres up, its joints as far apart as `per` metres to one height of the picture makes them. */
function cane(pen: Pen, path: readonly V3[], half: (at: number) => number, cell: HerbCellName, per: number, from: number) {
  let was: number[] = [], long = 0;
  path.forEach((p, i) => {
    if (i) long += Math.hypot(...add(p, path[i - 1], -1));
    const way = unit(add(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)], -1)), v = 1 - Math.abs(((from + long / per) % 2) - 1), r = half(long);
    const pair = [pen.point(p, way, cell, 0.06, v, HERB_SETUP.band, -r), pen.point(p, way, cell, 0.94, v, HERB_SETUP.band, r)];
    if (i) pen.face(was[0], was[1], pair[0], was[1], pair[1], pair[0]);
    was = pair;
  });
}

/**
 * Bamboo: a dense foot of jointed canes, straight up and then arching over with their own weight, green when young and
 * yellow when old; from the joints of the upper part thin branches with hanging sprays of narrow leaves. Dry sheaths and
 * new shoots stand at the foot.
 */
const bamboo: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, canes = 24, sprays = ["sprayBambooA", "sprayBambooB", "sprayBambooC", "sprayBambooD"] as const;
  for (let i = 0; i < canes; i++) {
    const rnd = fork(dice), turn = heading + i * 2.4, far = 0.42 * Math.sqrt((i + 0.5) / canes), foot: V3 = [Math.cos(turn) * far, -0.05, Math.sin(turn) * far], yaw = turn + (rnd() - 0.5) * 2.2, long = (6.4 + 1.6 * rnd()) * (i % 6 === 5 ? 0.62 : 1), old = rnd(), r = 0.0165 + 0.009 * rnd();
    const path = arch(foot, yaw, long, 1.55 - 0.18 * rnd(), -0.15 - 1.15 * rnd(), 12, 3.6, (rnd() - 0.5) * 0.7), thick = (at: number) => r * (1 - 0.86 * Math.min(1, at / long) ** 1.3);
    pen.shade = HERB_SHADE.stem; pen.tone = 0.12 + 0.8 * old; pen.sway = 0;
    if (tier === 2) {
      // (What only this shape has throws dice of its own, made from the cane's number: `rnd` is for what all three have.)
      const own = fork(() => old);
      // Far off: the upper part of every other cane (the lower ones are one picture), and two boughs to every one, each a picture of several sprays.
      if (i % 2 === 0 && i) cane(pen, [path[4], path[10]], (at) => thick(at + long / 3), "caneBamboo", 1.15, 0);
      // (Spread evenly along the canes, one in the lower and one in the upper half, and at every height on all sides.)
      const share = ((i * 7) % canes) / canes;
      for (const t of [0.24 + 0.36 * share + 0.05 * own(), 0.63 + 0.33 * ((share + 0.5) % 1) + 0.04 * own()]) {
        // (Wider than high: the sprays lie flat, and from the side one sees them so.)
        const wide = (1.2 + 0.55 * own()) * (t < 0.45 ? 0.93 : 1), high = wide * (0.5 + 0.16 * own());
        pen.shade = HERB_SHADE.leaf; pen.tone = 0.55 + 0.3 * own() + 0.12 * old; pen.phase = own() * TAU; pen.sway = 0.05;
        card(pen, along(path, t).at, wide, high, "boughBamboo", -0.5 * high, own() < 0.5);
      }
      continue;
    }
    // (Farther off it ends short of its tip, which is thinner there than a pixel, and hidden by its leaves.)
    cane(pen, tier === 0 ? path : [0, 4, 7, 9, 11].map((k) => path[k]), thick, "caneBamboo", 1.15, rnd());
    // Branches from the joints, two or three sprays to each.
    const first = 0.22 + 0.16 * rnd(), joints = 12;
    for (let j = 0; j < joints; j++) {
      const own = fork(rnd), t = first + (0.99 - first) * ((j + 0.6 * own()) / joints), { at, way } = along(path, t), out = yaw + j * 2.4 + own() * 1.2, reach = (0.35 + 0.5 * own()) * (1.15 - 0.55 * t) * (t < 0.4 ? 0.7 : 1);
      const twig = arch(at, out, reach, 0.85 + 0.3 * way[1], -0.25, 4, 1, 0);
      pen.shade = HERB_SHADE.stem; pen.tone = 0.35;
      if (tier === 0) pen.band([twig[0], twig[4]], (k) => 0.0032 * (1 - 0.7 * k), "stalkTaro");
      const each = tier === 0 ? 2 : 1;
      for (let k = 0; k <= each; k++) {
        const leafy = fork(own), from = along(twig, k === 0 ? 0.98 : 0.35 + 0.3 * k), y = out + (k - 0.5) * 1.5 * (k ? 1 : 0.2) + (leafy() - 0.5) * 0.7, big = (0.52 + 0.26 * leafy()) * (tier === 1 ? 1.21 : 1);
        pen.shade = HERB_SHADE.leaf; pen.tone = (0.2 + 0.6 * leafy() + 0.15 * old) * (1.05 - 0.55 * t); pen.phase = leafy() * TAU; pen.sway = 0.035; pen.gloss = 0.15;
        pen.leaf(from.at, toward(y, 0.15 - 0.7 * leafy()), unit(add(UP, toward(y + 1.57, 0), (leafy() - 0.5) * 1.3)), { long: big, wide: big * 0.8, cell: sprays[Math.floor(leafy() * 4)], seg: tier === 0 ? 2 : 1, cols: 1, sag: 0.5 + 0.5 * leafy() });
      }
    }
    // Its lower joints still have their sheaths, dry and coming away.
    if (i % 2) continue;
    const own = fork(rnd), up = 0.045 + 0.13 * own(), { at, way } = along(path, up), y = own() * TAU, out = toward(y, 0);
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.3 + 0.4 * own(); pen.phase = own() * TAU; pen.sway = 0.01; pen.gloss = -1;
    blade(pen, add(at, out, r * 1.1), unit(add(way, out, 0.1 + 0.35 * own())), scaled(out, -1), { long: 0.2 + 0.12 * own(), wide: 0.085, cell: own() < 0.6 ? "sheathBambooA" : "sheathBambooB", seg: tier ? 1 : 2, cols: tier ? 1 : 2, sag: -0.5 * own(), fold: tier ? 0 : 0.7, droop: 0.2 });
  }
  if (tier === 2) { pen.shade = HERB_SHADE.leaf; pen.tone = 0.5; pen.sway = 0; card(pen, [0, -0.05, 0], 1.5, 2.69, "canesBamboo"); return; }
  // Round the foot: sheaths that have dropped off, the stumps of cut canes and the shoots of new ones.
  for (let i = 0; i < 12; i++) {
    const rnd = fork(dice), turn = i * 2.4 + heading, far = 0.2 + 0.75 * rnd(), y = rnd() * TAU;
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.2 + 0.5 * rnd(); pen.sway = 0; pen.gloss = -1;
    blade(pen, [Math.cos(turn) * far, 0.012 + 0.03 * rnd(), Math.sin(turn) * far], toward(y, 0.1 * (rnd() - 0.4)), unit(add(UP, toward(y + 1.57, 0), 0.5 * (rnd() - 0.5))), { long: 0.22 + 0.12 * rnd(), wide: 0.09, cell: rnd() < 0.5 ? "sheathBambooA" : "sheathBambooB", seg: tier ? 1 : 2, cols: tier ? 1 : 2, sag: 0.2 - 0.6 * rnd(), fold: tier ? 0 : 0.35, droop: 0.1 });
  }
  for (let i = 0; i < 9; i++) {
    const rnd = fork(dice), turn = i * 2.4 + heading + 1.2, far = 0.1 + 0.42 * Math.sqrt(rnd()), foot: V3 = [Math.cos(turn) * far, -0.03, Math.sin(turn) * far], shoot = i % 9 < 4, high = shoot ? 0.18 + 0.55 * rnd() : 0.06 + 0.16 * rnd(), path = [foot, add(foot, unit(add(UP, toward(turn, 0), shoot ? 0.12 : 0.18)), high)];
    pen.shade = HERB_SHADE.stem; pen.tone = 0.3 + 0.4 * rnd(); pen.sway = 0; pen.gloss = 0;
    const r = shoot ? (t: number) => 0.027 * (1 - t ** 1.7) + 0.003 : () => 0.019, cell = shoot ? "shootBamboo" : "stumpBamboo";
    if (tier === 0) skin(pen, path, r, cell, { per: shoot ? high : 0.2, sides: 6, steps: shoot ? 4 : 1 }); else pen.band(path, r, cell);
  }
};

/** Bromeliad: a wide funnel of stiff channelled straps, one closely over the next; when it flowers the inner ones turn scarlet from their base up, the shortest all over. */
const bromeliad: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, straps = 34;
  for (let i = 0; i < straps; i++) {
    const rnd = fork(dice), age = 1 - i / (straps - 1), red = age < 0.24, yaw = heading + i * 2.4 + (rnd() - 0.5) * 0.35, long = red ? 0.09 + 0.36 * age + 0.03 * rnd() : (0.33 + 0.09 * rnd()) * Math.min(1, 0.45 + 1.3 * age);
    if (tier === 2 && i % 3 === 1) continue;
    const out = 0.012 + 0.02 * age, path = arch([Math.cos(yaw) * out, 0.05 - 0.035 * age, Math.sin(yaw) * out], yaw, long, 1.32 - 0.62 * age + 0.14 * (rnd() - 0.5), (red ? 0.75 : 0.62) - 1.35 * age + 0.4 * (rnd() - 0.5), 8, 1.5, (rnd() - 0.5) * 0.3), pick = rnd();
    pen.shade = red ? HERB_SHADE.flower : HERB_SHADE.leaf; pen.tone = red ? 0.35 + 0.3 * rnd() : 0.2 + 0.6 * rnd(); pen.phase = rnd() * TAU; pen.gloss = 0.55;
    strap(pen, path, yaw, (red ? 0.02 + 0.03 * age : 0.031) + 0.005 * rnd(), red ? (pick < 0.5 ? "strapRedA" : "strapRedB") : age < 0.5 ? "strapHalf" : pick < 0.4 ? "strapGreenA" : pick < 0.75 ? "strapGreenB" : "strapGreenC", { seg: [8, 3, 1][tier], cols: tier === 0 ? 4 : 2, lift: (t) => 0.85 * (1 - t) ** 1.2 + 0.2, sway: 0.004, twist: (rnd() - 0.5) * 0.5, flip: rnd() < 0.5, low: red ? 0 : [0.12, 0.2, 0.25][tier] });
  }
  if (tier) return;
  // The cup in its middle holds water, dark and shining.
  pen.shade = HERB_SHADE.leaf; pen.tone = 0; pen.gloss = 1; pen.sway = 0;
  const place = (x: number, z: number) => pen.point([x * 0.034, 0.082, z * 0.034], UP, "strapGreenA", 0.5 + 0.2 * x, 0.55 + 0.02 * z), middle = place(0, 0), rim = [0, 1, 2, 3, 4, 5].map((k) => place(Math.cos(k * TAU / 6), Math.sin(k * TAU / 6)));
  rim.forEach((p, k) => pen.face(middle, rim[(k + 1) % 6], p));
};

/** Zebra plant: a tuft of velvety striped leaves on thin stalks, each held to the light that comes through the trees. */
const calathea: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, leaves = 42;
  for (let i = 0; i < leaves; i++) {
    const rnd = fork(dice), age = 1 - i / (leaves - 1), yaw = heading + i * 2.4 + (rnd() - 0.5) * 0.6, blade = (0.25 + 0.11 * rnd()) * (i > leaves - 5 ? 0.8 : 1), stalk = (0.12 + 0.3 * rnd()) * (1.25 - 0.5 * age), long = blade + stalk, old = i < 2;
    if (tier === 2 && i % 2) continue;
    const at: V3 = [Math.cos(yaw) * (0.02 + 0.13 * age), -0.01, Math.sin(yaw) * (0.02 + 0.13 * age)], path = arch(at, yaw, long, 1.45 - 0.55 * age + 0.2 * (rnd() - 0.5), 0.3 - 0.95 * age + 0.5 * (rnd() - 0.5) - (old ? 0.4 : 0), 10, 2, (rnd() - 0.5) * 0.6), pick = rnd();
    pen.shade = HERB_SHADE.stem; pen.tone = 0.12; pen.sway = 0;
    if (tier === 0 || (tier === 1 && i % 3 === 0)) pen.band([path[0], path[3], path[tier ? 5 : 6]], (t) => 0.0032 - 0.0012 * t, "caneBamboo", 0, 0.24, 0.45);
    else if (tier === 2 && i < leaves - 6) pen.band([path[0], path[3]], () => 0.0035, "caneBamboo", 0, 0.24, 0.45);
    pen.shade = HERB_SHADE.leaf; pen.tone = 0.2 + 0.6 * rnd() * (1.1 - 0.4 * age); pen.phase = rnd() * TAU; pen.gloss = 0.12;
    strap(pen, path, yaw + (rnd() - 0.5) * 0.8, blade * (0.245 + 0.03 * rnd()) * (tier === 2 ? 1.25 : 1), old ? "leafCalatheaOld" : i > leaves - 5 ? "leafCalatheaYoung" : pick < 0.55 ? "leafCalatheaA" : "leafCalatheaB", { seg: [7, 3, 2][tier], cols: [4, 2, 1][tier], lift: (t) => 0.4 - 0.45 * t, wave: tier ? 0 : 0.12, waves: 3, twist: (rnd() - 0.5) * 0.4, from: tier === 2 ? 0.25 : stalk / long, neck: tier === 2 ? 0.12 : undefined, sway: 0.01, flip: rnd() < 0.5 });
  }
};

export const TROPIC_GROWERS: Record<keyof typeof TROPIC_HABITS, Grower> = {
  monstera, banana, elephantEar, treeFern, birdsNestFern, heliconia, bamboo, bromeliad, calathea, birdOfParadise,
};
