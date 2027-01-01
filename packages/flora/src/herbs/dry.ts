// Dry lands: how the plants of deserts, steppes and the Mediterranean grow (see ../herbs.ts for the way it is done, ../herbPen.ts for what
// they are drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/dry.mjs.
//
// A plant's three shapes throw the same dice in the same order, for what they leave out too, and count its leaves alike: a plainer
// shape draws some of the near one's leaves, larger. Else the plant turns into another one as you walk up to it.

import { HERB_CELLS, type HerbCellName } from "../herbCells.ts";
import { BAND_TIP, type Grower, HERB_SETUP, HERB_SHADE, type Pen, TAU, UP, type V3, add, along, course, cross, dot, fork, mixed, squared, toward, turned, unit } from "../herbPen.ts";
import type { DRY_HABITS } from "./drySpecies.ts";

const { flower: FLOWER, fruit: FRUIT, flesh: WAXY, spine: SPINE, skin: SKIN, wool: WOOL } = HERB_SHADE;
type Roll = () => number;
const between = (r: number, a: number, b: number) => a + (b - a) * r;
const eased = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/**
 * Does a shape that draws only `share` of a plant's leaves still draw number `i`? Always the same ones, the far shape's all among the middle
 * one's, and as even as they all stood: up the plant, round it (every second or third would leave arms), and by the pictures they wear.
 */
const stays = (i: number, share: number) => (i * 0.5794 + 0.5) % 1 < share;

/** The middle line of a stem, and which way its sides face there, `s` metres from its foot. */
interface Axis { long: number; at(s: number): { p: V3; way: V3; side: V3; other: V3 } }
/** An axis through `points` (drawn round between them), whose sides turn no more than it does itself. */
function axisOf(points: readonly V3[], turn = 0): Axis {
  const fine: V3[] = [], P = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))];
  for (let i = 0; i < points.length - 1; i++) for (let k = 0; k < 8; k++) {
    const t = k / 8, [a, b, c, d] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    fine.push([0, 1, 2].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t)) as V3);
  }
  fine.push(points[points.length - 1]);
  const far = [0]; for (let i = 1; i < fine.length; i++) far.push(far[i - 1] + Math.hypot(...add(fine[i], fine[i - 1], -1)));
  let side = squared(unit(add(fine[1], fine[0], -1)), [Math.cos(turn), 0, Math.sin(turn)]);
  const ways = fine.map((_, i) => unit(add(fine[Math.min(fine.length - 1, i + 1)], fine[Math.max(0, i - 1)], -1))), sides = ways.map((w) => (side = squared(w, side)));
  const long = far[far.length - 1];
  return { long, at(s) {
    let i = 0; while (i < far.length - 2 && far[i + 1] < s) i++;
    const t = (s - far[i]) / Math.max(1e-6, far[i + 1] - far[i]), way = unit(mixed(ways[i], ways[i + 1], Math.min(1, Math.max(0, t)))), z = squared(way, mixed(sides[i], sides[i + 1], Math.min(1, Math.max(0, t))));
    return { p: add(fine[i], add(fine[i + 1], fine[i], -1), t), way, side: z, other: cross(way, z) };
  } };
}

interface Ribbed {
  axis: Axis; count: number;
  /** Half its width to the crests, and how deep the grooves lie (share of that), `s` metres up. */
  half: (s: number) => number; deep: (s: number) => number;
  /** Where its rows lie (m), and what each rib wears between a row and the next: [picture, turned over, from, to]. */
  rows: readonly number[]; skin: (rib: number, step: number) => readonly [HerbCellName, boolean, number, number];
  /** Where the points across a rib lie, 0 and 1 its grooves, 0.5 its crest; and how far up a rib is moved along itself (m). */
  cut: (step: number) => readonly number[]; slip?: (rib: number, s: number) => number;
}
const share = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
/** A vector no longer than about `k`, any way. */
const any = (d: Roll, k: number): V3 => [(d() - 0.5) * 2 * k, (d() - 0.5) * 2 * k, (d() - 0.5) * 2 * k];

/**
 * A round thing that wears a side view of itself, seen the same from all sides: `rows` say how far along it (0 to 1), how
 * wide it is there, as a share of the picture's half width, and where in the picture that is (as far up as along, if not told). A flower gets its face from above as well, `lid`: [picture, how far up, how wide].
 */
function rounded(pen: Pen, at: V3, way: V3, long: number, rows: readonly (readonly [number, number, number?])[], cell: HerbCellName, sides: number, spin = 0, lid?: readonly [HerbCellName, number, number]) {
  const w = unit(way), a = squared(w, [Math.cos(spin), 0.01, Math.sin(spin)]), b = cross(w, a), wide = (long * HERB_CELLS[cell].aspect) / 2;
  let was: number[] = [];
  rows.forEach(([v, r, at2 = v], j) => {
    const p = rows[Math.max(0, j - 1)], q = rows[Math.min(rows.length - 1, j + 1)], slope = ((q[1] - p[1]) * wide) / Math.max(1e-5, (q[0] - p[0]) * long), ring: number[] = [];
    for (let k = 0; k <= sides; k++) {
      const t = (k / sides) * TAU, out = add(share(a, Math.cos(t)), b, Math.sin(t));
      ring.push(pen.point(add(add(at, w, v * long), out, r * wide), unit(add(out, w, -slope)), cell, 0.5 + 0.5 * r * Math.cos(t), at2));
    }
    if (j) for (let k = 0; k < sides; k++) pen.face(was[k], was[k + 1], ring[k], was[k + 1], ring[k + 1], ring[k]);
    was = ring;
  });
  if (lid) pen.dome(add(at, w, long * lid[1]), w, wide * lid[2], -wide * 0.22, lid[0], spin, sides > 5 ? 2 : 1, 0.5);
}

/** A round cap: rings of a picture's middle over a stem's end, `rise` metres high in the middle, or with a hollow there, `dip` deep. */
function cap(pen: Pen, at: V3, way: V3, half: number, rise: number, cell: HerbCellName, sides: number, rings: number, dip = 0) {
  const a = squared(way, [1, 0, 0]), b = cross(way, a), mid = pen.point(add(at, way, rise - dip), way, cell, 0.5, 0.5);
  let was: number[] = [];
  for (let j = 1; j <= rings; j++) {
    const r = j / rings, high = rise * (1 - r * r) - dip * Math.max(0, 1 - (r / 0.6) ** 2), ring = Array.from({ length: sides }, (_, k) => { const t = (k / sides) * TAU, out = add(share(a, Math.cos(t)), b, Math.sin(t)); return pen.point(add(add(at, out, half * r), way, high), unit(add(way, out, (r * rise * 2) / half)), cell, 0.5 + 0.48 * r * Math.cos(t), 0.5 + 0.48 * r * Math.sin(t)); });
    for (let k = 0; k < sides; k++) { const q = (k + 1) % sides; if (j === 1) pen.face(mid, ring[k], ring[q]); else pen.face(was[k], ring[k], was[q], was[q], ring[k], ring[q]); }
    was = ring;
  }
}
/** A round stem in its bark: the picture goes `turns` times round it, `per` rows to a length of it, there and back. */
function pole(pen: Pen, axis: Axis, half: (s: number) => number, cell: HerbCellName, sides: number, turns: number, rows: number, per: number) {
  for (let t = 0; t < turns; t++) {
    let was: number[] = [];
    for (let j = 0; j <= rows; j++) {
      const s = (axis.long * j) / rows, f = axis.at(s), r = half(s), q = (j / per) % 2;
      const row = Array.from({ length: sides + 1 }, (_, k) => { const a = ((t + k / sides) / turns) * TAU, n = add(share(f.side, Math.cos(a)), f.other, Math.sin(a)); return pen.point(add(f.p, n, r), n, cell, k / sides, q > 1 ? 2 - q : q); });
      if (j) for (let k = 0; k < sides; k++) pen.face(was[k], was[k + 1], row[k], was[k + 1], row[k + 1], row[k]);
      was = row;
    }
  }
}

/** How far out a rib is, from its groove (0) over its crest (1). */
const ribRound = (u: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.62;
/** A column with ribs that stand out of it: each rib a strip of its own, so that the grooves stay sharp. */
function ribbed(pen: Pen, b: Ribbed) {
  const P = (s: number, k: number, u: number): V3 => {
    const f = b.axis.at(s), a = ((k + u) / b.count) * TAU, r = b.half(s) * (1 - b.deep(s) * (1 - ribRound(u)));
    return add(add(f.p, f.side, Math.cos(a) * r), f.other, Math.sin(a) * r);
  };
  for (let k = 0; k < b.count; k++) for (let j = 0; j < b.rows.length - 1; j++) {
    const [cell, over, v0, v1] = b.skin(k, j), cut = b.cut(j), row: number[][] = [];
    for (const [q, v] of [[j, v0], [j + 1, v1]] as const) {
      const s0 = b.rows[q], s = s0 + (b.slip?.(k, s0) ?? 0);
      row.push(cut.map((u) => {
        const near = 0.05, u0 = Math.max(0.004, u - near), u1 = Math.min(0.996, u + near), end = Math.min(b.axis.long, s + 0.03), low = Math.max(-0.2, s - 0.03);
        const n = unit(cross(add(P(end, k, u), P(low, k, u), -1), add(P(s, k, u1), P(s, k, u0), -1))), p = P(s, k, u), out = add(p, b.axis.at(s).p, -1);
        return pen.point(p, dot(n, out) < 0 ? [-n[0], -n[1], -n[2]] : n, cell, over ? 1 - u : u, v);
      }));
    }
    for (let i = 0; i < cut.length - 1; i++) pen.face(row[0][i], row[0][i + 1], row[1][i], row[0][i + 1], row[1][i + 1], row[1][i]);
  }
}
/** A band that turns to the eye and wears its picture (from its left side to its right) once from its foot to its end. */
function ribbon(pen: Pen, path: readonly V3[], half: (t: number) => number, cell: HerbCellName, v0 = 0, v1 = 1, sides: readonly [number, number] = [0, 1]) {
  let was: number[] = [];
  path.forEach((p, i) => {
    const way = unit(add(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)], -1)), t = i / (path.length - 1), r = Math.max(2e-4, half(t)), v = v0 + (v1 - v0) * t;
    const pair = [pen.point(p, way, cell, sides[0], v, HERB_SETUP.band, -r), pen.point(p, way, cell, sides[1], v, HERB_SETUP.band, r)];
    if (i) pen.face(was[0], was[1], pair[0], was[1], pair[1], pair[0]);
    was = pair;
  });
}
/**
 * A spine: a band that turns to the eye and runs out in a point at the path's end. It takes its colour from the middle of its picture
 * alone: read right across, one finer than a pixel has the colour of whatever lies beside it on the sheet as well.
 */
const bristle = (pen: Pen, path: readonly V3[], half: (t: number) => number, cell: HerbCellName) => {
  const last = path.length - 1;
  let was: number[] = [];
  path.forEach((p, i) => {
    const way = unit(add(path[Math.min(last, i + 1)], path[Math.max(0, i - 1)], -1)), t = i / last, r = Math.max(2e-4, half(t)), v = 0.04 + 0.92 * t;
    if (i === last) { pen.face(was[0], was[1], pen.point(p, way, cell, 0.5, v, HERB_SETUP.band, BAND_TIP)); return; }
    const pair = [pen.point(p, way, cell, 0.5, v, HERB_SETUP.band, -r), pen.point(p, way, cell, 0.5, v, HERB_SETUP.band, r)];
    if (i) pen.face(was[0], was[1], pair[0], was[1], pair[1], pair[0]);
    was = pair;
  });
};
/** Fringes of spines standing on the crests: `out` metres at a place, less than 3 mm is none. (The spines are the left half of their picture.) */
function fringes(pen: Pen, b: Ribbed, cell: HerbCellName, out: (s: number) => number) {
  const root = (s: number, k: number) => { const f = b.axis.at(s), a = ((k + 0.5) / b.count) * TAU, n = add([f.side[0] * Math.cos(a), f.side[1] * Math.cos(a), f.side[2] * Math.cos(a)] as V3, f.other, Math.sin(a)); return { p: add(f.p, n, b.half(s) - 0.003), n }; };
  for (let k = 0; k < b.count; k++) for (let j = 0; j < b.rows.length - 1; j++) {
    const [, , v0, v1] = b.skin(k, j), q: number[] = [], a = b.rows[j] + (b.slip?.(k, b.rows[j]) ?? 0), c = b.rows[j + 1] + (b.slip?.(k, b.rows[j + 1]) ?? 0);
    if (Math.max(out(a), out(c)) < 0.003) continue;
    for (const [s, v] of [[a, v0], [c, v1]] as const) { const { p, n } = root(s, k); q.push(pen.point(p, n, cell, 0, v), pen.point(add(p, n, Math.max(0.003, out(s)) * 1.04), n, cell, 0.52, v)); }
    pen.face(q[0], q[1], q[2], q[1], q[3], q[2]);
  }
}

const saguaro: Grower = (pen, rnd, tier) => {
  // From a spear that has no arms yet (they come at about 70 years) to an old one with five.
  const age = rnd(), kind = age < 0.3 ? 0 : age < 0.6 ? 1 : age < 0.8 ? 2 : 3, high = [4.7, 6.3, 7.1, 7.7][kind] * between(rnd(), 0.96, 1.05), R = [0.17, 0.2, 0.22, 0.235][kind];
  const lean = toward(rnd() * TAU, 0), bow = toward(rnd() * TAU, 0), off = between(rnd(), 0.05, 0.22);
  const trunk = axisOf([-0.16, 0.25, 0.5, 0.75, 1].map((t) => add(add([0, t < 0 ? t : high * t, 0], lean, off * Math.max(0, t) ** 1.4), bow, 0.05 * Math.sin(Math.PI * Math.max(0, t) * 1.6)) as V3), rnd() * TAU);
  const wob = rnd() * TAU, L = trunk.long, dome = R * 1.25;
  // A saguaro is a club: narrower at the foot, widest a third of the way up, with waists where years were dry.
  const round = (s: number, long: number, d: number) => { const t = (s - (long - d)) / d; return t <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - t * t)) * 0.985 + 0.015; };
  const half = (s: number) => { const t = s / L; return R * (0.86 + 0.14 * eased(t / 0.3) + 0.13 * eased(1 - s / 0.4) - 0.17 * eased((t - 0.42) / 0.58) + 0.018 * Math.sin(s * 2.9 + wob) + 0.012 * Math.sin(s * 6.7 + wob * 2)) * round(s, L, dome); };
  const arms: { axis: Axis; half: (s: number) => number; dome: number }[] = [], dice = fork(rnd), many = [0, 2, 3, 5][kind], start = dice() * TAU;
  for (let i = 0; i < many; i++) {
    const d = fork(dice), yaw = start + (i * TAU) / Math.max(2, many) + (d() - 0.5) * 0.9, from = between(d(), 0.34, 0.5) * high + (i % 2) * 0.35, reach = between(d(), 0.42, 0.68), dip = between(d(), -0.06, 0.16), r = between(d(), 0.115, 0.15), stub = d() < 0.2 ? 0.86 : 1;
    const full = Math.max(from + 0.85, Math.min(high * between(d(), 0.72, 0.98), from + between(d(), 1.3, 3.3)) * stub), out = toward(yaw, 0), hold = trunk.at(from + 0.16), sway = toward(d() * TAU, 0);
    const A = (x: number, y: number, w = 0): V3 => add(add([hold.p[0], y, hold.p[2]], out, x), sway, w), h = from + 0.5;
    const axis = axisOf([A(R * 0.35, from + dip * 0.4), A(R + reach * 0.36, from - dip * 0.35), A(R + reach * 0.86, from + 0.16), A(R + reach, h), A(R + reach * 0.97, (h + full) / 2, 0.03), A(R + reach * 0.93, full, 0.05)], d() * TAU);
    arms.push({ axis, dome: r * 1.25, half: (s) => r * (0.6 + 0.4 * eased((s - 0.12) / 0.55) - 0.1 * eased((s - axis.long * 0.5) / (axis.long * 0.5))) * round(s, axis.long, r * 1.25) });
  }
  pen.shade = SKIN; pen.tone = 0.5; pen.sway = 0;
  if (tier === 2) {
    const places = (axis: Axis, at: readonly number[]) => at.map((t) => axis.at(t * axis.long).p);
    const up = [0, 0.25, 0.5, 0.75, 1 - (0.8 * R) / L, 1 - (0.3 * R) / L, 1];
    ribbon(pen, places(trunk, up), (t) => half(up[Math.round(t * 6)] * L) + 0.012, "columnSaguaro", 0, 1, [0.06, 0.94]);
    for (const a of arms) { const l = a.axis.long, at = [0.1 / l, 0.42 / l, 0.78 / l, 0.6, 1 - 0.12 / l, 1 - 0.04 / l, 1]; ribbon(pen, places(a.axis, at), (t) => a.half(at[Math.round(t * 6)] * l) + 0.012, "columnSaguaro", 0.3, 0.8, [0.06, 0.94]); }
  }
  // Its crown, on every top: buds and white flowers in a ring round the end of the column, more on the side of the morning sun; then red fruit.
  const crown = fork(rnd);
  for (const { axis, half: w, dome: d0 } of [{ axis: trunk, half, dome }, ...arms]) {
    const d = fork(crown), many = tier === 0 ? 15 : tier === 1 ? 8 : 1, spin = d() * TAU;
    for (let i = 0; i < many; i++) {
      const q = fork(d), a = spin + i * 2.39996, low = q() ** 1.6, s = axis.long - d0 * (tier === 2 ? 0 : between(low, 0.02, 0.34)), f = axis.at(s), out = add(share(f.side, Math.cos(a)), f.other, Math.sin(a)), way = unit(add(add(share(out, tier === 2 ? 0 : 0.5 + low), f.way), any(q, 0.18))), foot = add(add(f.p, out, tier === 2 ? 0 : w(s) - 0.012), f.way, tier === 2 ? -0.04 : 0), size = between(q(), 0.85, 1.12) * [1, 1.25, 2][tier], shut = q() < 0.34, bud = tier === 0 && shut;
      pen.tone = q(); pen.shade = FLOWER; const l = 0.105 * size;
      ribbon(pen, [foot, add(foot, way, l)], () => (l * (bud ? 0.4 : tier === 2 ? 1.5 : 0.92)) / 2, bud ? "saguaroBud" : "saguaroSide");
      pen.tone = q(); pen.shade = FRUIT; const m = 0.075 * size;
      ribbon(pen, [foot, add(foot, way, m)], () => (m * (tier === 2 ? 1.5 : 0.82)) / 2, "saguaroFruit");
    }
  }
  if (tier === 2) return;
  pen.shade = SKIN; pen.tone = 0.5;

  const near = tier === 0, die = fork(rnd), pick = Array.from({ length: 997 }, () => die()), ribs = [13, 15, 17, 18][kind];
  /** A column's rows: near the ground lengths of skin as long as they are, higher up drawn out. */
  const column = (axis: Axis, count: number, w: (s: number) => number, deep: (s: number) => number, dome: number, id: number) => {
    // (`one`: as long as a length of skin is on the near shape's ribs, or the cork would end higher up on the middle one's fewer, wider ones.)
    const wear = (k: number, j: number) => pick[(k * 31 + j * 7 + id * 101) % 997], one = (TAU * w(axis.long / 2) / (id ? 10 : ribs)) * 5.2, side = axis.long - dome, rows: number[] = [], v: [number, number, number][] = [];
    const to = (s: number, a: number, b: number, length: number) => { rows.push(s); v.push([a, b, length]); };
    if (id === 0) {
      rows.push(0);
      // (The old ones are cork to the knee and higher.)
      if (kind > 1) to(one * 0.8, 0.52, 1, -1);
      const cork = rows[rows.length - 1]; to(cork + one * 1.18, 0, 1, -1);
      for (let s = rows[rows.length - 1], n = 0; s < side - 1e-3; n++) { const step = near ? (s < 2.6 ? one : one * 1.7) : one * 0.38 * ribs, left = side - s, q = left / Math.max(1, Math.round(left / step)); s = Math.min(side, s + q); to(s, 0, 1, n); }
    } else {
      rows.push(0.1);
      // (Most of its rows are at the elbow; the straight part needs few.)
      const bends = near ? [0.24, 0.4, 0.56, 0.73, 0.92] : [0.3, 0.55, 0.84], rest = Math.max(1, Math.round((side - bends[bends.length - 1]) / (near ? 1.15 : 2.4)));
      bends.forEach((s, i) => to(s, (i % 2) * 0.5, (i % 2) * 0.5 + 0.5, i >> 1));
      for (let i = 1; i <= rest; i++) to(bends[bends.length - 1] + ((side - bends[bends.length - 1]) * i) / rest, 0, 1, 2 + i);
    }
    let at = 0; for (const [t, q] of near && id === 0 ? [[0.45, 0.3], [0.8, 0.26], [1, 0.2]] : [[0.6, 0.4], [1, 0.3]]) { to(side + dome * t, at, at + q, 99); at += q; }
    const b: Ribbed = {
      axis, count, half: w, deep, rows,
      skin: (k, j) => [v[j][2] < 0 ? "footSaguaro" : wear(k, v[j][2]) < 0.5 ? "ribSaguaroA" : "ribSaguaroB", wear(k, 5) < 0.5, 1 - v[j][1], 1 - v[j][0]],
      cut: (j) => (near && id === 0 && rows[j] < 2.4 ? [0, 0.15, 0.5, 0.85, 1] : [0, 0.5, 1]),
      slip: (k, s) => (id || s < 0.01 ? 0 : (wear(k, 3) - 0.5) * one * 0.7 * (1 - eased((s - (side - 0.7)) / 0.7))),
    };
    ribbed(pen, b);
    { pen.shade = SPINE; fringes(pen, b, "spinesSaguaro", (s) => 0.058 * (id ? eased(s / 0.3) : eased((s - rows[kind > 1 ? 1 : 0] - one * 0.4) / 0.35))); pen.shade = SKIN; }
  };
  column(trunk, near ? ribs : 10, half, (s) => between(eased((s - 0.1) / 1.1), 0.06, 0.2), dome, 0);
  arms.forEach((a, i) => column(a.axis, near ? 10 : 6, a.half, () => 0.19, a.dome, i + 1));
};

const BARREL_FLOWER = [[0.1, 0.24], [0.5, 0.46], [1, 1]] as const, BARREL_FRUIT = [[0.04, 0.6], [0.36, 0.9], [0.6, 0.6], [0.99, 0.34]] as const;
const barrelCactus: Grower = (pen, rnd, tier) => {
  // From a ball to a short column; the old ones lean south, to the sun.
  const age = rnd(), high = between(age, 0.4, 0.95), R = between(rnd(), 0.17, 0.2) * (0.84 + 0.36 * age), lean = between(rnd(), 0.02, 0.2) * age, yaw = rnd() * TAU, near = tier === 0, die = fork(rnd), pick = Array.from({ length: 499 }, () => die());
  const out = toward(yaw, 0), axis = axisOf([-0.06, 0.3, 0.65, 1].map((t) => add([0, t < 0 ? t : t * high, 0], out, lean * Math.max(0, t) ** 1.5) as V3), rnd() * TAU), L = axis.long, dome = Math.min(L * 0.62, R * 1.25);
  const half = (s: number) => { const t = (s - (L - dome)) / dome; return R * (0.84 + 0.16 * eased(s / (L * 0.45))) * (t <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - t * t)) * 0.97 + 0.03) * (tier === 2 ? 1.2 : 1); };
  pen.tone = tier === 1 ? 1 : 0.5; pen.sway = 0; pen.shade = SKIN;
  const count = near ? Math.round(between(age, 15, 21)) : tier === 1 ? 14 : 8, side = L - dome, rich = age < 0.5, step = rich ? 0.043 : 0.057;
  // The cushions sit 4 to 6 cm apart along a rib's crest, closer where it narrows to the top. The skin's picture has five of them, one every 0.195 of its height, and is
  // laid on so that each cushion in it lies where the shape's spines come out.
  const FIRST = 0.142, EACH = 0.195, sums = [0], fine = 80;
  for (let i = 0; i < fine; i++) { const s = ((i + 0.5) / fine) * L, e = 0.004, slope = (half(Math.min(L, s + e)) - half(s - e)) / (2 * e); sums.push(sums[i] + ((L / fine) * Math.min(3, Math.hypot(1, slope))) / (step * (0.62 + 0.38 * Math.min(1, half(s) / R)))); }
  const nth = (s: number) => { const q = (Math.min(1, Math.max(0, s / L)) * fine) * 0.99999, i = Math.floor(q); return sums[i] + (sums[i + 1] - sums[i]) * (q - i); }, first = (k: number) => pick[(k * 13 + 5) % 499];
  const rows = [0], n = tier === 2 ? 1 : Math.max(1, Math.ceil(nth(side) / 3.2));
  for (let i = 1; i <= n; i++) rows.push((side * i) / n);
  for (const t of tier === 0 ? [0.34, 0.62, 0.84, 0.97] : tier === 1 ? [0.5, 0.82, 0.97] : [0.62, 1]) rows.push(side + dome * t);
  const skin = (k: number, j: number): [HerbCellName, boolean, number, number] => {
    // (From afar its picture still has the spines on it.)
    const cell = tier ? "ribBarrelFar" : "ribBarrel", much = Math.min(4, nth(rows[j + 1]) - nth(rows[j])) * EACH, from = FIRST + EACH * ((((nth(rows[j]) - first(k)) % 1) + 1) % 1);
    if (tier === 2) return [cell, k % 2 === 0, 0.05 + 0.4 * (j % 2), 0.45 + 0.4 * (j % 2)];
    const low = Math.ceil((0.004 - from) / EACH), many = Math.max(1, Math.floor((0.996 - much - from) / EACH) - low + 1), v = from + EACH * (low + Math.floor(pick[(k * 7 + j * 31) % 499] * many));
    return [cell, pick[k * 7 % 499] < 0.5, v, Math.min(1, v + much)];
  };
  // (Rounded over its crest, sharp in the groove.)
  const b: Ribbed = { axis, count, half, deep: (s) => (tier ? 0.08 : 0.2 + 0.03 * eased(s / 0.2)), rows, skin, cut: () => (near ? [0, 0.15, 0.36, 0.64, 0.85, 1] : [0, 0.5, 1]) };
  ribbed(pen, b);
  // Its top is felt, with the flowers in a ring round it; the yellow fruit stays there until the next ones come.
  const tip = axis.at(L), ring = between(rnd(), 0, TAU), many = Math.round(between(age, 7, 13)), felt = fork(rnd);
  if (tier < 2) {
    cap(pen, add(tip.p, tip.way, -R * 0.09), tip.way, R * 0.36, R * 0.12, "woolBarrel", near ? 10 : 6, near ? 3 : 1, near ? R * 0.07 : 0);
    // (Young spines, red and straw, stand so close in it that hardly any felt shows, and lean out over its edge.)
    pen.shade = SPINE;
    for (let i = 0; i < 84; i++) {
      const a = i * 2.39996, r = Math.sqrt((i + 0.5) / 84) * R * 0.37, out = add(share(tip.side, Math.cos(a)), tip.other, Math.sin(a)), foot = add(add(tip.p, out, r), tip.way, -R * (0.05 + 0.06 * (r / (R * 0.37)) ** 2));
      pen.tone = felt(); const way = unit(add(add(tip.way, out, (2.1 * r) / R - 0.12), any(felt, 0.45))), long = between(felt(), 0.018, 0.034) * (near ? 0.8 + (0.6 * r) / (R * 0.37) : 1.5);
      if (stays(i, near ? 1 : 0.12)) bristle(pen, [foot, add(foot, way, long)], () => near ? 0.0011 : 0.0024, i % 5 > 1 ? "needleRed" : "needlePale");
    }
    pen.tone = 0.5;
  }
  for (let i = 0; i < many; i++) {
    const d = fork(rnd), a = ring + (i / many) * TAU + (d() - 0.5) * 0.4, s = L - dome * between(d(), 0.045, 0.12), f = axis.at(s), out = add(share(f.side, Math.cos(a)), f.other, Math.sin(a)), way = unit(add(out, f.way, between(d(), 0.9, 1.7))), foot = add(add(f.p, out, half(s) * 0.92), f.way, -0.012), first = d(), ripe = d();
    if (tier === 2 && i % 2) continue;
    pen.tone = first; pen.shade = FLOWER;
    if (tier === 2) pen.card(foot, 0.06, 0.05, "barrelSide"); else rounded(pen, foot, way, 0.062, near ? BARREL_FLOWER : [[0.05, 0.3], [1, 1]], "barrelSide", near ? 5 : 4, a, ["barrelTop", 0.72, 0.86]);
    pen.tone = ripe * 0.7; pen.shade = FRUIT;
    if (tier === 2) pen.card(foot, 0.034, 0.05, "barrelFruit"); else rounded(pen, foot, way, 0.056, near ? BARREL_FRUIT : [[0, 0.5], [0.55, 0.8], [0.99, 0.34]], "barrelFruit", near ? 5 : 4, a);
  }
  if (tier === 2) return;
  // The spines: from each cushion a stout hook, straight ones round it.
  pen.shade = SPINE; pen.tone = 0.5;
  const arc = (count * L) / step > 230 ? 3 : 4;
  for (let k = 0; k < count; k++) {
    const d = fork(rnd);
    for (let i = 0; i < 60; i++) {
      // (The place of its next cushion: `nth` read backwards.)
      const want = i + first(k); let q = 0; while (q < fine && sums[q + 1] < want) q++;
      const s = ((q + (want - sums[q]) / Math.max(1e-6, sums[Math.min(fine, q + 1)] - sums[q])) / fine) * L;
      if (q >= fine || s > L - dome * 0.05) break;
      if (tier && i % 2) continue;
      if (s < 0.015) continue;
      const f = axis.at(s), a = ((k + 0.5) / count) * TAU, r = half(s), e = 0.01, slope = (half(Math.min(L, s + e)) - half(s - e)) / (2 * e), flat = add([f.side[0] * Math.cos(a), f.side[1] * Math.cos(a), f.side[2] * Math.cos(a)] as V3, f.other, Math.sin(a));
      const n = unit(add(flat, f.way, -slope)), up = unit(add(f.way, flat, slope)), across = cross(n, up), foot = add(add(f.p, flat, r), n, -0.004), size = between(d(), 0.85, 1.12) * (0.75 + 0.25 * Math.min(1, r / R)) * (near ? 1 : 1.5);
      const spine = (x: number, y: number, z: number, long: number, wide: number, cell: HerbCellName, hook = 0) => {
        const way = unit(add(add([n[0] * z, n[1] * z, n[2] * z] as V3, up, y), across, x)), end = add(foot, way, long);
        // (A hook is bent like a fishhook's end: an arc of 7 mm across over the top, in even steps; one step fewer on the tallest, which have the most of them.)
        const on = (far: number, high: number) => add(add(foot, way, long * far), up, hook * high);
        bristle(pen, !hook ? [foot, end] : [foot, ...Array.from({ length: arc + 1 }, (_, i) => { const turn = (2.85 * i) / arc; return on(0.78 + 0.16 * Math.sin(turn), 0.5 * Math.cos(turn) - 0.5); })], (t) => wide * (1 - 0.45 * t), cell);
      };
      const w = [d(), d(), d(), d(), d(), d()];
      spine((w[0] - 0.5) * 0.3, 0.1 + (w[1] - 0.5) * 0.3, 1, 0.05 * size, 0.0017, "needleRed", near ? 0.015 : 0);
      if (near) for (const [x, y, q] of [[0.9, 0.62, 2], [-0.9, 0.62, 3], [0.8, -0.75, 4], [-0.8, -0.75, 5]].slice(0, rich ? 4 : 2)) spine(x + (w[q] - 0.5) * 0.4, y + (w[(q + 1) % 6] - 0.5) * 0.4, 0.62, 0.038 * size * (0.85 + 0.3 * w[q]), 0.0009, q % 2 ? "needleRed" : "needlePale");
      else spine(i % 4 ? 0.9 : -0.9, (w[2] - 0.5) * 1.5, 0.62, 0.04 * size, 0.0013, "needlePale");
    }
  }
};

/** The pads' pictures (an old one, a young one, two grown) and how far their rims lie from the middle, sixteen headings round from the right, in the picture's own measure. */
const PADS: readonly (readonly [HerbCellName, readonly number[]])[] = [
  ["padOld", [0.467, 0.497, 0.491, 0.463, 0.461, 0.453, 0.457, 0.465, 0.437, 0.411, 0.397, 0.425, 0.497, 0.441, 0.413, 0.429]],
  ["padYoung", [0.473, 0.483, 0.471, 0.453, 0.449, 0.449, 0.467, 0.481, 0.457, 0.429, 0.425, 0.461, 0.497, 0.451, 0.417, 0.429]],
  ["padBlue", [0.465, 0.457, 0.445, 0.437, 0.433, 0.431, 0.445, 0.455, 0.441, 0.423, 0.411, 0.451, 0.489, 0.445, 0.419, 0.429]],
  ["padDust", [0.469, 0.469, 0.479, 0.455, 0.457, 0.469, 0.471, 0.487, 0.469, 0.433, 0.421, 0.457, 0.489, 0.439, 0.419, 0.433]],
];
/** Where the cushions lie on each of them, across and up its picture in hundredths: out of these its spines come. */
const CUSHIONS: readonly (readonly number[])[] = [
  [50, 14, 73, 19, 57, 19, 42, 21, 70, 24, 51, 28, 29, 29, 85, 31, 66, 34, 17, 36, 40, 37, 86, 39, 56, 43, 26, 46, 95, 46, 8, 48, 77, 48, 44, 52, 95, 54, 14, 56, 65, 57, 31, 61, 86, 65, 52, 66, 9, 69, 17, 71, 22, 75, 72, 75, 42, 78, 87, 80, 22, 86, 57, 86, 73, 90, 42, 93, 61, 96, 52, 96],
  [57, 13, 70, 14, 44, 14, 30, 19, 70, 22, 52, 23, 19, 23, 34, 27, 85, 29, 14, 32, 66, 32, 44, 35, 85, 38, 19, 39, 58, 43, 94, 43, 6, 44, 30, 46, 81, 47, 8, 52, 45, 52, 96, 53, 70, 54, 4, 57, 18, 58, 97, 60, 59, 60, 90, 62, 32, 63, 5, 65, 96, 68, 47, 69, 78, 70, 7, 70, 13, 73, 91, 74, 63, 76, 27, 78, 11, 78, 90, 79, 43, 82, 83, 83, 18, 85, 55, 88, 80, 88, 70, 88, 24, 89, 32, 91, 72, 92, 31, 93, 46, 94, 61, 95, 42, 96],
  [52, 10, 31, 13, 43, 13, 64, 14, 50, 18, 76, 19, 35, 20, 22, 21, 62, 22, 78, 26, 43, 26, 23, 28, 57, 31, 32, 34, 74, 35, 12, 36, 90, 39, 48, 39, 18, 42, 66, 42, 7, 44, 36, 46, 87, 47, 54, 49, 8, 50, 23, 53, 95, 53, 76, 53, 42, 55, 6, 58, 92, 60, 63, 59, 11, 62, 30, 63, 50, 65, 81, 67, 93, 67, 10, 70, 67, 72, 21, 74, 38, 73, 88, 75, 55, 78, 14, 79, 86, 80, 78, 83, 21, 84, 33, 85, 46, 85, 65, 87, 73, 90, 28, 91, 53, 92, 63, 94, 54, 95],
  [64, 10, 53, 13, 39, 15, 27, 16, 65, 18, 48, 21, 29, 22, 79, 23, 61, 27, 16, 30, 38, 30, 80, 32, 53, 36, 24, 38, 91, 38, 8, 39, 73, 40, 39, 43, 92, 45, 9, 45, 61, 48, 24, 51, 95, 53, 4, 54, 86, 54, 47, 54, 7, 61, 72, 60, 33, 61, 95, 61, 56, 65, 91, 69, 19, 69, 6, 71, 41, 71, 78, 74, 13, 79, 89, 78, 62, 79, 30, 82, 82, 85, 19, 86, 49, 86, 73, 89, 29, 91, 71, 93, 59, 94, 33, 95, 61, 96],
];
const PAD_MID = 0.52;
interface Pad { at: V3; way: V3; face: V3; long: number; thick: number; kind: number; bend: number; level: number; tone: number }
/** The rim's distance at a heading (radians). */
const padRim = (p: Pad, a: number) => { const r = PADS[p.kind][1], q = (((a / TAU) % 1) + 1) % 1 * 16, i = Math.floor(q); return r[i % 16] + (r[(i + 1) % 16] - r[i % 16]) * (q - i); };
/** A place on a pad: across and up its picture, `z` metres from its middle. */
function onPad(p: Pad, u: number, v: number, z = 0): V3 {
  const wide = HERB_CELLS[PADS[p.kind][0]].aspect * p.long, y = (v - 0.03) * p.long;
  return add(add(add(p.at, p.way, y), cross(p.way, p.face), (u - 0.5) * wide), p.face, z + p.bend * y * (y / p.long));
}
/** Half its thickness, up its picture: it narrows to the foot. */
const padThick = (p: Pad, v: number) => p.thick * (0.62 + 0.38 * eased(v / 0.35)) * 0.5;
/** Where the rim is at a heading, and which way is out there. */
function padEdge(p: Pad, a: number, f = 1): { at: V3; out: V3 } {
  const r = padRim(p, a) * f, wide = HERB_CELLS[PADS[p.kind][0]].aspect;
  return { at: onPad(p, 0.5 + Math.cos(a) * r, PAD_MID + Math.sin(a) * r), out: unit(add([p.way[0] * Math.sin(a), p.way[1] * Math.sin(a), p.way[2] * Math.sin(a)], cross(p.way, p.face), Math.cos(a) * (0.6 + 0.4 * wide))) };
}
/** A pad: two swollen faces that meet in a round rim, which has twice as many corners as they have inside, for it is what is seen against the sky. */
function pad(pen: Pen, p: Pad, sides: number, plain: boolean) {
  const cell = PADS[p.kind][0], thick = (v: number) => padThick(p, v);
  for (const s of [1, -1]) {
    const n: V3 = [p.face[0] * s, p.face[1] * s, p.face[2] * s], ring = (many: number, f: number, z: number, tilt: number) => Array.from({ length: many }, (_, k) => {
      const a = (k / many) * TAU, r = padRim(p, a) * f, u = 0.5 + Math.cos(a) * r, v = PAD_MID + Math.sin(a) * r;
      return pen.point(onPad(p, u, v, s * thick(v) * z), unit(add(n, padEdge(p, a).out, tilt)), cell, 0.5 + (u - 0.5) * 0.985, PAD_MID + (v - PAD_MID) * 0.985);
    });
    const mid = pen.point(onPad(p, 0.5, PAD_MID, s * thick(PAD_MID)), n, cell, 0.5, PAD_MID);
    if (plain) { const rim = ring(sides, 1, 0, 2.4); for (let k = 0; k < sides; k++) pen.face(rim[k], rim[(k + 1) % sides], mid); continue; }
    const rim = ring(sides * 2, 1, 0, 2.2), shoulder = ring(sides, 0.9, 0.8, 0.5);
    for (let k = 0; k < sides; k++) {
      const q = (k + 1) % sides, a = k * 2, b = a + 1, c = (a + 2) % (sides * 2);
      pen.face(rim[a], rim[b], shoulder[k]); pen.face(rim[b], shoulder[q], shoulder[k]); pen.face(rim[b], rim[c], shoulder[q]);
      pen.face(shoulder[k], shoulder[q], mid);
    }
  }
}

const PEAR_FLOWER = [[0.02, 0.22], [0.5, 0.46], [1, 1]] as const, PEAR_FRUIT = [[0, 0.3], [0.35, 0.78], [0.72, 0.94], [0.99, 0.6]] as const;
const pricklyPear: Grower = (pen, rnd, tier) => {
  const want = Math.round(between(rnd(), 32, 37)), big = between(rnd(), 0.94, 1.06), dice = fork(rnd), pads: (Pad & { taken: number[]; from?: V3 })[] = [], spin = dice() * TAU, feet = 5;
  for (let i = 0; i < feet; i++) {
    const d = fork(dice), yaw = spin + i * 2.39996, r = 0.3 * Math.sqrt((i + 0.3 * d()) / feet), way = unit(add(toward(yaw + (d() - 0.5) * 1.2, between(d(), 1.0, 1.45) - r), UP, 0.1)), long = between(d(), 0.29, 0.36) * big;
    pads.push({ at: add([0, -0.07, 0], toward(yaw, 0), r), way, face: turned(squared(way, toward(yaw, 0.2)), way, (d() - 0.5) * 2.4), long, thick: 0.05, kind: i % 5 === 1 || i % 5 === 3 ? 0 : i % 2 ? 2 : 3, bend: (d() - 0.5) * 0.2, level: 0, tone: between(d(), 0.36, 0.5), taken: [] });
  }
  // Pads grow from the upper rims of pads, two or three to each, turned out of its plane; those that would lie on the ground or in another are left out.
  for (let i = 0; i < pads.length && pads.length < want; i++) {
    const p = pads[i], e0 = fork(dice), many = p.level === 0 ? 3 : p.level === 1 ? 2 + Math.floor(e0() * 1.6) : p.level < 4 ? 1 + Math.floor(e0() * 2) : 0, side = cross(p.way, p.face), top = Math.PI / 2 + (Math.atan2(p.way[1], side[1]) - Math.PI / 2) * 0.55;
    for (let k = 0; k < many; k++) for (let go = 0; go < 5; go++) {
      const d = fork(e0), a = top + ((k + 0.5) / many - 0.5) * (many === 1 ? 0 : 2.3) + (d() - 0.5) * (0.5 + go * 0.3), e = padEdge(p, a, 0.985), from: V3 = [p.at[0], 0, p.at[2]];
      const way = unit(add(add(add(e.out, UP, between(d(), 0.35, 1.0)), from, i % 3 ? 0.3 : -0.25), any(d, 0.26))), long = Math.min(0.35, Math.max(0.2, p.long * between(d(), 0.84, 1.02)));
      const next = { at: e.at, way, face: turned(squared(way, p.face), way, (d() < 0.5 ? -1 : 1) * between(d(), 0.3, 1.4)), long, thick: Math.max(0.026, p.thick * 0.82), kind: 1, bend: (d() - 0.5) * 0.36, level: p.level + 1, tone: between(d(), 0.38, 0.62), taken: [], from: padEdge(p, a, 0.93).at };
      const mid = onPad(next, 0.5, 0.55), tip = onPad(next, 0.5, 0.95), kind = d();
      if (pads.length >= want || p.taken.some((q) => Math.abs(q - a) < 0.5) || tip[1] < 0.16 || mid[1] < 0.12 || Math.hypot(mid[0], mid[2]) > 0.68 || pads.some((o) => Math.hypot(...add(onPad(o, 0.5, 0.55), mid, -1)) < 0.42 * long)) continue;
      next.kind = p.level === 0 && kind < 0.2 ? 0 : p.level < 2 ? (kind < 0.65 ? 3 : 2) : kind < 0.5 ? 2 : 1;
      p.taken.push(a); pads.push(next); break;
    }
  }
  const near = tier === 0;
  let blooms = 0;
  for (const p of pads) {
    const d = fork(dice), e = fork(d);
    pen.tone = p.tone;
    if (tier === 2) {
      pen.shade = WAXY;
      const q = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => pen.point(onPad(p, u, v), p.face, PADS[p.kind][0], u, v));
      pen.face(q[0], q[1], q[2], q[1], q[3], q[2]);
    } else {
      pen.shade = SKIN; pad(pen, p, near ? 10 : 8, !near);
      // Where it grows out of another pad there is a short thick neck, corky and brown, that runs into both.
      if (near && p.from) { pen.tone = 0.5; const r = 0.6 * p.thick, foot = onPad(p, 0.5, 0.03); pen.tube([p.from, foot, onPad(p, 0.5, 0.1)], (t) => r * (1 - 0.55 * Math.abs(2 * t - 1)), "barkSage", 5); pen.tone = p.tone; }
      pen.shade = SPINE;
      const needle = (at: V3, way: V3, long: number) => bristle(pen, [at, add(at, unit(way), long)], () => 0.001, "needlePale"), at = CUSHIONS[p.kind];
      // One to three pale spines of 2 to 4 cm to a cushion, from those that its picture has: on the rim straight out, on its two faces outward and a little down, each its own way.
      for (let k = 0; k < at.length; k += 2) {
        const u = at[k] / 100, v = at[k + 1] / 100, a = Math.atan2(v - PAD_MID, u - 0.5), f = Math.hypot(v - PAD_MID, u - 0.5) / padRim(p, a), long = between(d(), 0.017, 0.038), w = any(d, 0.6), side = d() < 0.5 ? 1 : -1, bare = d();
        if (!near && k % 6) continue;
        if (f > 0.9) { if (v > 0.25 && bare < 0.72) { const g = padEdge(p, a); needle(add(g.at, g.out, -0.003), add(g.out, w, 0.7), long); } }
        else if (near && bare < (p.level ? 0.37 : 0.2)) { const z = padThick(p, v) * (1 - f ** 4) * side; needle(onPad(p, u, v, z), add(add(share(p.face, side), p.way, -0.35), w), long); }
      }
    }
    // Flowers along the upper rims of the outer pads, and where they stood the fruit.
    const some = p.level > 1 && p.taken.length < 2 && e() < 0.62 ? 1 + Math.floor(e() * 3.4) : 0;
    for (let k = 0; k < some && blooms < 13; k++) {
      const a = Math.PI / 2 + ((k + 0.5) / some - 0.5) * 1.7 + (e() - 0.5) * 0.3, g = padEdge(p, a, 0.98), way = unit(add(g.out, any(e, 0.2))), size = between(e(), 0.88, 1.1), spinAt = e() * TAU, first = e(), ripe = e();
      if (p.taken.some((q) => Math.abs(q - a) < 0.42)) continue;
      blooms++;
      if (tier === 2 && blooms > 6) continue;
      pen.tone = first; pen.shade = FLOWER;
      if (tier === 2) pen.card(add(g.at, way, 0.02), 0.085, 0.06, "pearTop"); else rounded(pen, g.at, way, 0.082 * size, near ? PEAR_FLOWER : [[0.05, 0.3], [1, 1]], "pearSide", near ? 5 : 4, spinAt, ["pearTop", 0.74, 0.84]);
      pen.tone = ripe; pen.shade = FRUIT;
      if (tier === 2) pen.card(g.at, 0.045, 0.062, "pearFruit"); else rounded(pen, add(g.at, way, -0.004), way, 0.066 * size, near ? PEAR_FRUIT : [[0, 0.4], [0.6, 0.95], [0.99, 0.6]], "pearFruit", near ? 5 : 4, spinAt);
    }
  }
};

interface Fleshy {
  at: V3; dir: V3; up: V3; long: number; wide: number; cell: HerbCellName;
  /** The body's half width up the leaf, as a share of its picture's (the teeth stand outside it), at even steps from foot to tip. */
  body: readonly number[];
  /** How thick it is at the foot (m), how deep its trough (share of the half width), how it bends: back from up (less than 0) or up, over its length (radians). */
  fat: number; trough: number; curl: number; sag?: number; twist?: number;
  seg: number; v0?: number;
  /** A limp one that comes down on the ground lies along it. */
  lies?: boolean;
}
/** A thick leaf: a channelled upper face that carries the teeth of its picture, and a round belly under it. `plain`: the upper face alone. */
function fleshy(pen: Pen, o: Fleshy, plain: boolean) {
  const step = o.long / o.seg, v0 = o.v0 ?? 0, body = (v: number) => { const q = Math.min(0.999, Math.max(0, v)) * (o.body.length - 1), i = Math.floor(q); return o.body[i] + (o.body[i + 1] - o.body[i]) * (q - i); };
  let way = unit(o.dir), n = squared(way, o.up), p = o.at, top: number[] = [], belly: number[] = [];
  for (let i = 0; i <= o.seg; i++) {
    const t = i / o.seg, v = v0 + (1 - v0) * t, side = cross(way, n), W = o.wide / 2, w = Math.max(0.03, body(v)), deep = o.trough * w * W, fat = o.fat * (0.12 + 0.88 * (1 - t) ** 0.8) * Math.min(1, w / 0.5);
    const lift = (c: number) => deep * Math.min(1.4, (c / w) ** 2), row: number[] = [], under: number[] = [];
    for (const c of plain ? [-1, 0, 1] : [-1, -w * 0.62, 0, w * 0.62, 1]) {
      const slope = Math.abs(c) >= 1 ? 1.1 * o.trough : (2 * o.trough * Math.abs(c)) / w;
      row.push(pen.point(add(add(p, side, c * W), n, lift(c)), unit(add(n, side, -Math.sign(c) * Math.min(1, slope * 0.8))), o.cell, (c + 1) / 2, v));
    }
    if (!plain) for (const c of [-0.97, -0.55, 0.55, 0.97]) under.push(pen.point(add(add(p, side, c * w * W), n, lift(c * w) - fat * Math.sqrt(1 - c * c) - 0.0012), unit(add([-n[0], -n[1], -n[2]], side, c * 1.1)), o.cell, (c * w * 0.9 + 1) / 2, v));
    if (i) {
      for (let k = 0; k < row.length - 1; k++) pen.face(top[k], top[k + 1], row[k], top[k + 1], row[k + 1], row[k]);
      for (let k = 0; k < under.length - 1; k++) pen.face(belly[k + 1], belly[k], under[k], belly[k + 1], under[k], under[k + 1]);
    }
    top = row; belly = under;
    if (i === o.seg) break;
    p = add(p, way, step);
    let next = unit(add(turned(way, side, o.curl / o.seg), [0, -1, 0], ((o.sag ?? 0) / o.seg) * Math.hypot(way[0], way[2])));
    if (o.lies && p[1] + next[1] * step < 0.012) next = unit([next[0], Math.max(-0.4, (0.012 - p[1]) / step), next[2]]);
    n = squared(next, turned(n, side, o.curl / o.seg));
    if (o.twist) n = turned(n, next, o.twist / o.seg);
    way = next;
  }
}
const GOLDEN = 2.39996;

const AGAVE = { a: [0.6, 0.65, 0.59, 0.64, 0.77, 0.82, 0.67, 0.37, 0.12, 0.05], b: [0.6, 0.63, 0.58, 0.63, 0.74, 0.8, 0.66, 0.35, 0.11, 0.05], dead: [0.6, 0.64, 0.49, 0.58, 0.73, 0.77, 0.57, 0.27, 0.1, 0.05] };
/** The rosette: `gone` of its leaves are dead (lowest first), `limp` is how far it has all sunk down. */
function rosette(pen: Pen, rnd: Roll, tier: number, many: number, big: number, gone: number, limp: number) {
  const near = tier === 0, dice = fork(rnd), spin = rnd() * TAU, lean = toward(rnd() * TAU, 0), tilt = between(rnd(), 0, 0.12);
  pen.sway = 0;
  for (let i = 0; i < many; i++) {
    const d = fork(dice), out = i / (many - 1), yaw = spin + i * GOLDEN, dead = i >= many - gone, r = [d(), d(), d(), d(), d(), d()];
    // From the spear in the middle, whose leaves are still wrapped round each other, to the old ones along the ground. (It sits in the ground, not on it: the foot of its lowest leaves is out of sight.)
    const rise = (dead ? between(r[0], -0.08, 0.08) + (limp ? 0.5 * (1 - out) : 0) : limp ? 1.52 - 1.4 * out ** 0.72 + (r[0] - 0.5) * 0.14 : Math.max(0.03, 1.52 * (1 - (out / 0.86) ** 0.8) + (r[0] - 0.5) * 0.14)), dir = unit(add(toward(yaw, rise), lean, tilt * (1 - out))), long = big * between(eased(out / 0.45), limp ? 0.7 : 0.52, 0.84) * between(r[1], 0.92, 1.08) * (dead ? 0.9 : 1), wide = big * between(eased(out / 0.5), 0.15, 0.215) * between(r[2], 0.92, 1.08) * (dead ? 0.85 : 1);
    const at: V3 = add([0, dead && !limp ? 0.014 : big * (0.14 - 0.15 * out ** 0.8), 0], toward(yaw, 0), big * (0.012 + 0.085 * out)), pick = r[3] < 0.5, cell: HerbCellName = dead ? "leafAgaveDead" : pick ? "leafAgaveA" : "leafAgaveB", up: V3 = add([0, 1, 0], toward(yaw, 0), -0.9);
    pen.shade = dead ? WOOL : WAXY; pen.tone = dead ? between(r[4], 0.42, 0.6) : between(r[4], 0.36, 0.6) + (i < 6 ? 0.06 : 0);
    // (Far off each turns its face to the eye: a flat blade seen from its edge is nothing.)
    if (tier === 2) { if (!dead) pen.tone *= 0.1 + 0.5 * (1 - out); ribbon(pen, [at, add(at, dir, long)], () => wide * (dead ? 0.3 : 0.28), cell, 0.05); continue; }
    fleshy(pen, { at, dir, up, long, wide: wide * (near ? 1 : 1.1), cell, body: dead ? AGAVE.dead : pick ? AGAVE.a : AGAVE.b, fat: dead ? 0.012 : big * 0.052, trough: dead ? 0.3 : between(eased(out / 0.35), 1.1, 0.42), curl: dead ? (r[5] - 0.7) * 0.5 : between(out, 0.1, 0.42) * (r[5] < 0.18 ? -1.4 : 1) * (0.6 + r[5] * 0.7), sag: dead ? 0.35 + limp : 0.16 * out, twist: (r[1] - 0.5) * (dead ? 0.8 : 0.24), seg: near ? 6 : 3, v0: 0.1, lies: true }, !near || dead);
  }
}
const agave: Grower = (pen, rnd, tier) => { const many = Math.round(between(rnd(), 34, 44)), big = between(rnd(), 0.88, 1.08); rosette(pen, rnd, tier, many, big, 5 + Math.floor(rnd() * 3), 0); };

/** The same plant after its one flowering: the rosette dying round the foot of a dry mast as tall as a house's first floor. */
const agaveMast: Grower = (pen, rnd, tier) => {
  const near = tier === 0, high = between(rnd(), 4.5, 5.7), big = between(rnd(), 0.92, 1.05), many = 30;
  rosette(pen, rnd, tier, many, big, Math.round(many * between(rnd(), 0.62, 0.9)), 0.35);
  const lean = toward(rnd() * TAU, 0), off = between(rnd(), 0.05, 0.4), axis = axisOf([-0.02, 0.3, 0.6, 0.85, 1].map((t, i) => add(add([0, high * t, 0], lean, off * Math.max(0, t) ** 1.7), toward(i * 2.2, 0), 0.015) as V3), rnd() * TAU), L = axis.long, r = (s: number) => between(eased(s / L), 0.056, 0.02) * (1 + 0.25 * eased(1 - s / 0.3));
  pen.shade = SKIN; pen.tone = 0.5; pen.sway = 0;
  if (tier === 2) ribbon(pen, [0, 0.35, 0.7, 1].map((t) => axis.at(t * L).p), (t) => r(t * L) * 1.15, "mastAgave"); else pole(pen, axis, r, "mastAgave", near ? 4 : 3, 2, near ? 9 : 4, 1);
  const dice = fork(rnd), arms = Math.round(between(rnd(), 19, 26)), turn = rnd() * TAU;
  // Dry scales up the bare part, where the leaves of the mast sat.
  if (near) { const d = fork(rnd); pen.shade = WOOL; for (let i = 0; i < 15; i++) { const s = L * (0.09 + 0.032 * i + 0.01 * d()), f = axis.at(s), a = i * GOLDEN, out = add(share(f.side, Math.cos(a)), f.other, Math.sin(a)), long = between(d(), 0.12, 0.2) * (1 - 0.03 * i); pen.tone = d(); pen.leaf(add(f.p, out, r(s) - 0.004), unit(add(add(f.way, out, 0.22), any(d, 0.1))), out, { long, wide: long * 0.42, cell: "leafAgaveDead", seg: 1, cols: 2, fold: 0.7, v0: 0.62 }); } }
  for (let i = 0; i < arms; i++) {
    const d = fork(dice), t = i / (arms - 1), s = L * (0.56 + 0.43 * t ** 0.92), f = axis.at(s), a = turn + i * GOLDEN, yaw: V3 = add(share(f.side, Math.cos(a)), f.other, Math.sin(a)), reach = between(eased(t / 0.18), 0.4, 0.62) * (1 - 0.72 * t ** 1.5) * between(d(), 0.82, 1.15), size = between(t, 0.36, 0.2) * between(d(), 0.85, 1.12);
    // A branch leaves level and turns up at its end, where the pods stand in a flat crowd.
    const path = (near ? [0, 0.2, 0.4, 0.58, 0.74, 0.88, 1] : [0, 0.6, 1]).map((q) => add(add(f.p, yaw, r(s) * 0.6 + reach * q * (1 - 0.12 * q)), UP, reach * (0.1 * q + 0.42 * q * q))), end = path[path.length - 1];
    pen.shade = SKIN; pen.tone = 0.5;
    if (tier === 2) { const l = size * 0.52; pen.shade = WAXY; ribbon(pen, [add(end, UP, -0.35 * l), add(end, UP, 0.65 * l)], () => l * 0.95, "podsAgave"); continue; }
    pen.band(path, (q) => between(q, 0.015, 0.008) * (1 - 0.3 * t), "mastAgave", 0, 0.1, 0.3);
    pen.shade = WAXY;
    const n = near ? 5 : 2, turnAt = d() * TAU;
    for (let k = 0; k < n; k++) {
      const q = fork(d), y = turnAt + (k / n) * Math.PI * (near ? 2 : 1) + (q() - 0.5) * 0.4, way = unit(add(add(UP, yaw, 0.12), toward(y, 0), near ? 0.34 : 0)), l = size * (near ? 0.44 : 0.48) * between(q(), 0.9, 1.1), cell: HerbCellName = "podsAgave";
      pen.tone = q(); pen.leaf(add(add(end, UP, -0.35 * l), toward(y, 0), near ? size * 0.1 : 0), way, toward(y, 0.1), { long: l, wide: l * 1.8, cell, seg: 1, cols: near ? 2 : 1, fold: near ? -0.5 : 0 });
    }
  }
};

// (Bells hang: their picture's foot is their mouth.)
const YUCCA_BELL = [[0, 0.24, 0.72], [0.34, 0.86, 0.5], [1, 0.86, 0.06]] as const, ALOE_BELL = [[0, 0.5, 0.78], [0.42, 0.52, 0.46], [1, 0.72, 0.03]] as const, ALOE_BUD = [[0, 0.5, 0.78], [0.42, 0.52, 0.46], [1, 0.4, 0.12]] as const;
const yucca: Grower = (pen, rnd, tier) => {
  const near = tier === 0, kind = rnd(), heads = kind < 0.42 ? 1 : kind < 0.8 ? 2 : 3, high = between(rnd(), 0.75, 1.5), yaw = rnd() * TAU, dice = fork(rnd);
  const stem = (d: Roll, from: V3, dir: V3, long: number) => axisOf([0, 0.33, 0.66, 1].map((t) => add(add(add(from, dir, long * t), UP, 0.16 * long * t * t), toward(d() * TAU, 0), 0.035 * t)) as V3[], 0);
  const trunks: { axis: Axis; r: number; from: number }[] = [{ axis: stem(dice, [0, -0.06, 0], unit(add(UP, toward(yaw, 0), between(dice(), 0.03, 0.22))), high), r: 0.08, from: 0 }];
  for (let i = 1; i < heads; i++) { const d = fork(dice), s = between(d(), 0.12, 0.45) * trunks[0].axis.long, f = trunks[0].axis.at(s); trunks.push({ axis: stem(d, f.p, unit(add(toward(yaw + Math.PI * (i === 1 ? 1 : 0.35) + (d() - 0.5), 0.55), UP, 0.3)), between(d(), 0.45, 0.8)), r: 0.068, from: 0.05 }); }
  trunks.forEach(({ axis, r, from }, n) => {
    const L = axis.long, d = fork(dice), top = axis.at(L), size = n ? 0.88 : 1;
    // The trunk under its thatch of dead leaves, which hang down over one another from the head to the foot.
    pen.shade = SKIN; pen.tone = 0.42; pen.sway = 0;
    const skin = (s: number) => r * (1 + 0.25 * eased(1 - s / 0.2)) * (1 - 0.6 * eased((s - L + 0.1) / 0.1));
    if (tier === 2) { pen.tone = 0.95; ribbon(pen, [axis.at(0).p, axis.at(L / 2).p, axis.at(L * 0.96).p], () => r * 1.25, "thatchYucca", 0, Math.min(1, L / 1.3)); } else pole(pen, axis, skin, "thatchYucca", near ? 5 : 3, 2, Math.max(near ? 4 : 2, Math.round(L * (near ? 4 : 2))), near ? 2 : 1);
    pen.shade = WOOL;
    const hang = Math.round(118 * (heads > 2 ? 0.62 : heads > 1 ? 0.78 : 1) * (0.55 + 0.45 * Math.min(1, L / 1.1)));
    for (let i = 0; i < hang; i++) {
      const q = [d(), d(), d(), d(), d(), d()], t = ((i + q[0]) / hang) ** 0.72, s = from + 0.16 + (L - from - 0.15) * t, f = axis.at(s), a = q[1] * TAU, out = toward(a, 0), long = between(q[2], 0.3, 0.52) * (tier ? 1.15 : 1), fresh = eased((t - 0.86) / 0.14);
      if (!stays(i, [1, 0.34, 0.076][tier])) continue;
      // (Those just under the head have only begun to sink; the old ones lie against the trunk.)
      pen.tone = between(q[3], 0.28, 0.6) + 0.08 * fresh;
      pen.leaf(add(f.p, out, r * 0.75), unit(add(add(out, UP, -between(q[4], 1.5, 4.2) * (1 - 0.72 * fresh)), any(() => q[5], 0.1))), out, { long: Math.min(long, Math.max(0.16, f.p[1] - 0.01)), wide: long * between(q[5], 0.1, 0.135) * [1, 1.7, 3.2][tier], cell: i % 2 ? "leafYuccaDeadA" : "leafYuccaDeadB", seg: near ? 2 : 1, cols: 1, sag: 0.7, twist: (q[5] - 0.5) * 1.2, v0: 0.04 });
    }
    // The head: stiff swords all round, up from the middle and down to the level.
    const many = Math.round(118 * (heads > 2 ? 0.62 : heads > 1 ? 0.78 : 1)), spin = d() * TAU;
    for (let i = 0; i < many; i++) {
      const q = fork(d), out = i / (many - 1), a = spin + i * GOLDEN, rise = 1.52 - 1.95 * out ** 0.9 + (q() - 0.5) * 0.3, long = size * between(eased(out / 0.3), 0.46, 0.74) * between(q(), 0.86, 1.1) * (out > 0.86 ? 0.9 : 1), dry = out > 0.94;
      if (!stays(i, [1, 0.525, (heads > 1 ? 37 / heads : 30) / many][tier])) continue;
      pen.tone = between(q(), 0.34, 0.62) + (out < 0.15 ? 0.06 : 0); pen.shade = dry ? WOOL : WAXY; const cell: HerbCellName = dry ? "leafYuccaDeadA" : q() < 0.5 ? "leafYuccaA" : "leafYuccaB";
      const foot = add(add(top.p, top.way, 0.06 - 0.24 * out), toward(a, 0), 0.02 + 0.03 * out);
      // (A flat sword is nothing seen from its edge: far off they turn to the eye, half of them already in the middle distance.)
      if (tier === 2 || (tier === 1 && i % 2)) { ribbon(pen, [foot, add(foot, unit(add(toward(a, rise - (dry ? 0.35 : 0.03)), top.way, 0.14)), long)], () => size * 0.031 * (tier === 1 ? 1.1 : 1.9), cell, 0.03); continue; }
      pen.leaf(foot, unit(add(toward(a, rise), top.way, 0.14)), unit(add(UP, toward(a, 0), -0.6)), { long, wide: size * 0.062 * (near ? 1 : 1.4), cell, seg: near ? 2 : 1, cols: near ? 2 : 1, fold: near ? 0.55 : 0, curl: (q() - 0.35) * 0.24, sag: dry ? 0.9 : 0.06 * out, v0: 0.03 });
    }
    // In spring some heads carry a stout spike of cream-white bells.
    const g = fork(rnd), blooms = g() < (n ? 0.4 : 0.75), up = unit(add(add(top.way, UP, 0.6), any(g, 0.1))), long = size * between(g(), 0.72, 0.92), foot = add(top.p, top.way, 0.1);
    if (!blooms) return;
    pen.shade = FLOWER; pen.tone = 0.25; pen.sway = 0;
    if (tier === 2) { ribbon(pen, [foot, add(foot, up, long)], () => long * 0.17, "panicleYucca"); return; }
    const across = squared(up, toward(g() * TAU, 0));
    for (let k = 0; k < (near ? 2 : 3); k++) { const n0 = turned(across, up, (k * Math.PI) / (near ? 2 : 3)); pen.leaf(foot, up, n0, { long, wide: long * 0.31, cell: "panicleYucca", seg: near ? 2 : 1, cols: 1 }); }
    if (near) for (let k = 0; k < 34; k++) {
      const q = fork(g), t = 0.3 + 0.55 * (k / 33), a = k * GOLDEN, side = turned(across, up, a), reach = long * 0.17 * (1 - 0.55 * eased((t - 0.45) / 0.4)) * between(q(), 0.55, 1), at = add(add(foot, up, long * t), side, reach), l = between(q(), 0.045, 0.058);
      pen.tone = 0.2 + 0.2 * q(); pen.band([add(foot, up, long * (t - 0.04)), add(at, UP, l * 0.3)], () => 0.0022, "stalkGreen");
      rounded(pen, add(at, UP, l * 0.3), unit(add(add([0, -1, 0], side, 0.3), any(q, 0.2))), l, YUCCA_BELL, "bellYucca", 4, a);
    }
  });
};

const ALOE = { a: [0.8, 0.83, 0.84, 0.76, 0.6, 0.46, 0.29, 0.16, 0.06], b: [0.8, 0.86, 0.88, 0.81, 0.71, 0.58, 0.46, 0.31, 0.19, 0.08] };
const aloe: Grower = (pen, rnd, tier) => {
  const near = tier === 0, dice = fork(rnd), pups = rnd() < 0.35 ? 1 : 2, turn = rnd() * TAU;
  for (let h = 0; h <= pups; h++) {
    const d = fork(dice), size = h ? between(d(), 0.5, 0.68) : between(d(), 0.92, 1.08), away = h ? between(d(), 0.24, 0.3) : 0.02, c: V3 = add([0, 0, 0], toward(turn + h * 2.5 + d() * 0.6, 0), away), many = h ? 11 : 17, spin = d() * TAU;
    pen.shade = WAXY; pen.sway = 0;
    for (let i = 0; i < many; i++) {
      const q = fork(d), out = i / (many - 1), yaw = spin + i * GOLDEN, r = [q(), q(), q(), q(), q()], long = size * between(eased(out / 0.4), 0.2, 0.31) * between(r[0], 0.9, 1.1), pick = r[1] < 0.55;
      if (tier === 2 && h && i % 2) continue;
      pen.tone = between(r[2], 0.36, 0.62);
      const rise = 1.42 - 1.28 * out ** 0.8 + (r[3] - 0.5) * 0.16;
      if (tier === 2) { const foot = add(add(c, UP, size * 0.01), toward(yaw, 0), size * 0.03); ribbon(pen, [foot, add(foot, toward(yaw, rise), long)], () => size * 0.052, pick ? "leafAloeA" : "leafAloeB", 0.04); continue; }
      fleshy(pen, { at: add(add(c, UP, size * (0.036 - 0.036 * out)), toward(yaw, 0), size * (0.006 + 0.03 * out)), dir: toward(yaw, rise), up: add(UP, toward(yaw, 0), -0.8), long, wide: size * 0.098, cell: pick ? "leafAloeA" : "leafAloeB", body: pick ? ALOE.a : ALOE.b, fat: size * 0.024, trough: between(out, 0.75, 0.42), curl: -0.55 * out * r[4] + 0.12, sag: 0.1, twist: (r[0] - 0.5) * 0.4, seg: near ? 5 : 2, v0: 0.04, lies: true }, !near);
    }
    // The flower stalk: bare, forked under the top, each arm with a flat head of bells that hang once they are open.
    const g = fork(d), has = h === 0 || g() < 0.45, long = size * between(g(), 0.56, 0.72), stalk = course(add(c, UP, size * 0.06), unit(add(UP, toward(g() * TAU, 0), 0.16)), long, 4, 0.2, g, 0.07);
    if (!has) continue;
    const ends: [V3, V3, number][] = [[stalk[4], unit(add(stalk[4], stalk[3], -1)), 1]], arms = h ? 0 : 1 + Math.floor(g() * 1.7), turnAt = g() * TAU;
    pen.shade = FLOWER; pen.tone = 0.2; pen.sway = 0.004;
    pen.band(near ? stalk : [stalk[0], stalk[2], stalk[4]], (t) => size * between(t, 0.0062, 0.0042), "stalkAloe", 0.004);
    for (let k = 0; k < arms; k++) { const f = along(stalk, 0.66 + 0.1 * k), y = turnAt + k * 2.6, arm = course(f.at, unit(add(toward(y, 0.5), f.way, 0.35)), long * between(g(), 0.24, 0.32), 3, 1.5, g, 0.05); pen.band(near ? arm : [arm[0], arm[3]], () => size * 0.0036, "stalkAloe", 0.004); ends.push([arm[3], unit(add(arm[3], arm[2], -1)), 0.8]); }
    for (const [at, way, k] of ends) {
      const q0 = fork(g), wide = size * 0.13 * k;
      if (tier === 2) { ribbon(pen, [add(at, way, -wide * 0.5), add(at, way, wide * 0.44)], () => wide * 0.46, "headAloe"); continue; }
      if (tier === 1) { const a0 = squared(way, toward(turnAt, 0)); for (let j = 0; j < 3; j++) pen.leaf(add(at, way, -wide * 0.55), way, turned(a0, way, j * 1.05), { long: wide * 0.96, wide: wide * 0.78, cell: "headAloe", seg: 1, cols: 1 }); continue; }
      const bells = Math.round(30 * k + 4); pen.sway = 0;
      for (let j = 0; j < bells; j++) {
        const q = fork(q0), t = j / (bells - 1), side = turned(squared(way, [1, 0, 0.2]), way, j * GOLDEN), l = size * between(t, 0.046, 0.03) * between(q(), 0.9, 1.1), from = add(at, way, wide * (-0.1 + 0.36 * t)), tip = add(add(from, side, wide * between(t, 0.34, 0.07)), UP, wide * between(t, 0.16, 0.12));
        // (An umbrella: the open ones hang all round it, the last buds still point up.)
        pen.tone = 0.12 + 0.2 * q(); pen.band([from, tip], () => 0.0008, "stalkAloe");
        rounded(pen, tip, unit(add(add(side, UP, between(eased((t - 0.35) / 0.65), -2.6, 1.5)), any(q, 0.18))), l, t > 0.7 ? ALOE_BUD : ALOE_BELL, "bellAloe", 4, j);
      }
    }
  }
};

/** Big sagebrush: a few twisted trunks in shredding bark that lean apart and fork, and a grey crown in clumps, with holes the wood shows through. */
const sagebrush: Grower = (pen, rnd, tier) => {
  const near = tier === 0, trunks = 4 + Math.floor(rnd() * 3), turn = rnd() * TAU, big = between(rnd(), 0.92, 1.1), dice = fork(rnd), sprays = ["spraySageA", "spraySageB", "spraySageC"] as const;
  for (let i = 0; i < trunks; i++) {
    const d = fork(dice), yaw = turn + (i / trunks) * TAU + (d() - 0.5) * 0.7, inner = i % 3 === 0, long = big * between(d(), 0.38, 0.54), path = course(add([0, -0.04, 0], toward(yaw, 0), 0.05), toward(yaw, inner ? 1.2 : between(d(), 0.35, 0.75)), long, 5, 0.7, d, 0.36), axis = axisOf(path, d() * TAU), r = big * between(d(), 0.016, 0.027);
    pen.shade = SKIN; pen.tone = 0.42; pen.sway = 0;
    if (near) pole(pen, axis, (s) => r * (1 - 0.55 * (s / axis.long)) * (1 + 0.14 * Math.sin(s * 23 + i)), "barkSage", 3, 2, 7, 3); else pen.band(tier === 1 ? [path[0], path[2], path[4], path[5]] : [path[0], path[5]], (t) => r * (1 - 0.5 * t) * (tier === 2 ? 0.6 : 0.95), "barkSage", 0, 0.2, 0.6);
    for (let k = 0; k < 8; k++) {
      const e = fork(d), f = along(path, 0.26 + (0.74 * (k + 0.6)) / 8), y = yaw + k * GOLDEN + e(), bough = course(f.at, unit(add(add(toward(y, 0.3), f.way, 0.7), toward(yaw, 0), inner ? 0 : 0.2)), big * between(e(), 0.16, 0.28), 3, 0.5, e, 0.3);
      pen.shade = SKIN; pen.tone = 0.42; pen.sway = 0;
      if (tier < 2) pen.band(near ? bough : [bough[0], bough[3]], (t) => r * (0.42 - 0.24 * t), "barkSage", 0, 0.1, 0.4);
      // Each bough ends in a clump of leafy twigs, fanned out and up; some stand along it.
      const hub = bough[3], from = unit([hub[0], 0.35, hub[2]]);
      for (let j = 0; j < 11; j++) {
        const q = fork(e), a = q() * TAU, low = j > 7, at = low ? along(bough, 0.2 + 0.6 * q()).at : hub, way = unit(add(add(toward(a, between(q(), -0.1, 1.2)), unit(add(hub, f.at, -1)), 0.5), from, 0.65)), l = big * between(q(), 0.12, 0.19) * [1, 1.36, 2][tier], t = q(), own = sprays[Math.floor(q() * 2.6)], cell: HerbCellName = tier === 2 || (tier === 1 && j % 5 === 3) ? "spraySageFar" : own;
        if (!stays(j, [1, 5 / 11, 1 / 11][tier])) continue;
        pen.shade = WOOL; pen.tone = (tier === 1 ? 0.18 : 0.34) + 0.32 * t; pen.phase = t * 40; pen.sway = 0.006;
        // (Lit as the side of the crown it stands on, whichever way the twig itself is turned; a flat one stands as one half of a folded one does. The long ones of the far shapes reach back into the crown and no further out of it than the short ones.)
        pen.leaf(add(at, way, -l * [0.2, 0.42, 0.6][tier]), way, turned(unit(add(add(toward(a + 1.6, 0.3), any(q, 0.5)), from, 0.7)), way, tier === 1 ? (j % 2 ? 0.42 : -0.42) : 0), { long: l, wide: l * HERB_CELLS[cell].aspect * [1.04, 1.08, 1.2][tier], cell, seg: near ? 2 : 1, cols: near ? 2 : 1, fold: near ? 0.42 : 0, sag: 0.3, curl: (q() - 0.5) * 0.5 });
      }
      // Late in summer thin yellow-grey flower spikes stand out of the crown.
      if (k % 2 && tier < 2) { const q = fork(e), way = unit(add(add(UP, from, 0.35), any(q, 0.25))), l = big * between(q(), 0.2, 0.28); pen.shade = FLOWER; pen.tone = q(); pen.leaf(hub, way, toward(q() * TAU, 0), { long: l, wide: l * 0.685, cell: "spraySageFlower", seg: 1, cols: 1 }); }
    }
  }
};

const SPIKES = ["spikeLavenderA", "spikeLavenderB", "spikeLavenderC", "spikeLavenderD"] as const, SHOOTS = ["shootLavenderA", "shootLavenderB", "shootLavenderC"] as const;
/** Lavender: a round cushion of grey needle leaves, and in summer a sheaf of stiff bare stems out of it, each with its spike. */
const lavender: Grower = (pen, rnd, tier) => {
  const near = tier === 0, big = between(rnd(), 0.92, 1.08), dice = fork(rnd), spin = rnd() * TAU, R = 0.27 * big, H = 0.29 * big, squash = between(rnd(), 0, 0.14), squashAt = rnd() * TAU;
  const spread = (y: number) => 1 - squash * (0.5 + 0.5 * Math.cos(2 * (y - squashAt)));
  if (tier < 2) { pen.shade = SKIN; pen.sway = 0; const d = fork(rnd); for (let i = 0; i < 8; i++) { const y = spin + i * GOLDEN, path = course(add([0, -0.03, 0], toward(y, 0), 0.03), toward(y, between(d(), 0.5, 1.2)), 0.17 * big, 3, 0.6, d, 0.3); pen.tone = 0.36; pen.band(near ? path : [path[0], path[3]], (t) => 0.006 - 0.0035 * t, "barkSage", 0, 0.1, 0.4); } }
  const shoots = 236;
  for (let i = 0; i < shoots; i++) {
    // (Down to the ground all round, so that the cushion lies on it; one in seven is an old one low in its heart.)
    const d = fork(dice); if (!stays(i, [1, 0.415, 0.068][tier])) continue;
    const old = i % 7 === 6, u = (i + 0.5) / shoots, y = spin + i * GOLDEN, rise = old ? between(d(), 0.05, 0.5) : Math.asin(1 - 0.99 * u), way = unit(add(toward(y, Math.max(0.16, rise)), any(d, 0.3))), deep = old ? between(d(), 0.12, 0.45) : between(d(), 0.36, 0.72), dir = toward(y, rise), at: V3 = [dir[0] * R * deep * spread(y), Math.max(0.012, dir[1] * H * deep), dir[2] * R * deep * spread(y)], l = big * between(d(), 0.115, 0.165) * [1, 1.3, 2.1][tier], cell = SHOOTS[i % 3];
    pen.shade = WOOL; pen.tone = old ? 0.12 : d(); pen.phase = pen.tone * 40; pen.sway = 0.004;
    // (Far off there are too few stems to shade it.)
    if (tier === 2) pen.tone *= 0.45;
    // (The long ones of the plainer shapes start further in and end where the short ones do, or the cushion would swell.)
    const go = unit(add(way, UP, 0.35));
    pen.leaf(add(at, go, -l * [0, 0.21, 0.42][tier]), go, unit(add(add(toward(y + d() * 3, 0.2), any(d, 0.5)), dir, 0.5)), { long: l, wide: l * HERB_CELLS[cell].aspect * [1, 1.08, 1.7][tier], cell, seg: near ? 2 : 1, cols: near ? 2 : 1, fold: near ? 0.5 : 0, curl: 0.15 });
  }
  // The stems all come from the cushion and part like a sheaf, no two as long; the dry ones stay till they are cut.
  const stems = 250;
  for (let i = 0; i < stems; i++) {
    // (Every second one has dried. Of those the far shape takes eleven of its own choice, or they would stand to one side in autumn.)
    const d = fork(dice), fresh = stays(i, [1, 0.48, 0.08][tier]), dry = i % 2 === 0 && (tier < 2 ? fresh : (i * 0.3618 + 0.5) % 1 < 0.088); if (!fresh && !dry) continue;
    const u = (i + 0.5) / stems, y = spin + 1 + i * GOLDEN, rise = Math.asin(1 - 0.6 * u) + (d() - 0.5) * 0.14, dir = toward(y, rise), from: V3 = [dir[0] * R * 0.62 * spread(y), dir[1] * H * 0.7, dir[2] * R * 0.62 * spread(y)], long = big * between(d(), 0.25, 0.34) * (0.94 + 0.08 * Math.sin(y * 2 + spin)), way = unit(add(add(dir, UP, 0.25), any(d, 0.13))), end = add(add(from, way, long), UP, -0.012 * u), mid = add(add(from, way, long * 0.55), UP, 0.004), l = big * between(d(), 0.062, 0.092) * [1, 1.25, 2][tier], tone = 0.2 + 0.6 * d();
    pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.012;
    const stem = (cell: HerbCellName) => pen.band(near ? [from, mid, end] : [from, end], () => 0.0011 * (tier ? 1.5 : 1), cell, 0.012);
    const spike = (cell: HerbCellName) => ribbon(pen, [add(end, way, -l * [0.2, 0.34, 0.56][tier]), add(end, way, l * [0.8, 0.66, 0.44][tier])], () => (l * HERB_CELLS[cell].aspect * (tier === 2 ? 2.1 : 1.08)) / 2, cell, 0.12);
    // (Far off a few shoots drawn out thin stand for the whole sheaf, or one would see through between the cushion and the flowers; a dry stem and its spike are one there.)
    if (fresh) { pen.shade = FLOWER; if (tier < 2) stem("stalkGreen"); else if (stays(i, 0.048)) { pen.tone = 0.75; ribbon(pen, [from, end], (t) => 0.02 + 0.03 * t, SHOOTS[i % 3], 0.1); pen.tone = tone; } spike(SPIKES[i % 4]); }
    if (dry) { pen.shade = FRUIT; pen.tone = tone * 0.9; if (tier === 2) ribbon(pen, [from, add(end, way, l * 0.4)], (t) => 0.008 + 0.024 * t, "spikeLavenderDry"); else { stem("stalkDry"); spike("spikeLavenderDry"); } }
  }
};

/** Brittlebush: a round grey-white bush, its leaves crowded at the ends of brittle stems, and well above it yellow daisies on bare forked stalks. */
const brittlebush: Grower = (pen, rnd, tier) => {
  const near = tier === 0, big = between(rnd(), 0.9, 1.08), dice = fork(rnd), spin = rnd() * TAU, R = 0.44 * big, H = 0.46 * big;
  if (tier < 2) { pen.shade = SKIN; pen.sway = 0; const d = fork(rnd); for (let i = 0; i < 13; i++) { const y = spin + i * GOLDEN, path = course(add([0, -0.03, 0], toward(y, 0), 0.03), toward(y, between(d(), 0.35, 1.35)), between(d(), 0.3, 0.42) * big, 4, 0.5, d, 0.24); pen.tone = 0.4; pen.band(near ? path : [path[0], path[2], path[4]], (t) => 0.0075 - 0.0045 * t, "barkSage", 0, 0.1, 0.4); } }
  const shoots = 235, stalks = 30;
  for (let i = 0; i < shoots; i++) {
    const d = fork(dice); if (!stays(i, [1, 0.443, 0.132][tier])) continue;
    const u = (i + 0.5) / shoots, y = spin + i * GOLDEN, rise = Math.asin(1 - 0.92 * u), dir = toward(y, rise), deep = d() < 0.3 ? between(d(), 0.4, 0.7) : between(d(), 0.74, 0.92), l = big * between(d(), 0.12, 0.18) * [1, 1.4, 2.3][tier], cell: HerbCellName = d() < 0.5 ? "leafBrittleA" : "leafBrittleB";
    // (It draws in toward its foot, the far shape more, as its tufts are so broad; and they stay clear of the ground.)
    const foot = tier === 2 ? 0.56 : 0.76, out = R * deep * (foot + (1 - foot) * eased(dir[1] / 0.4)), at: V3 = [dir[0] * out, Math.max(tier === 2 ? l * 0.45 : 0.035, dir[1] * H * deep + 0.03), dir[2] * out];
    pen.shade = WOOL; pen.tone = d(); pen.phase = pen.tone * 40; pen.sway = 0.006;
    const way = unit(add(add(dir, UP, 0.3), any(d, 0.5)));
    // (Far off they turn to the eye, or half the bush is seen from its edge, and the ones further in are darker, as there is no shade between so few.)
    if (tier === 2) { pen.tone = (0.12 + 0.55 * pen.tone) * deep; ribbon(pen, [add(at, way, -l * 0.72), add(at, way, l * 0.38)], () => l * HERB_CELLS[cell].aspect * 0.86, cell); continue; }
    // (Each tuft leans back so far that its leaves lie open to the sky. The long ones of the plainer shapes reach further in, not further out.)
    pen.leaf(add(at, way, -l * (near ? 0.3 : 0.46)), way, unit(add(add(dir, UP, 0.4), any(d, 0.8))), { long: l, wide: l * HERB_CELLS[cell].aspect, cell, seg: near ? 2 : 1, cols: near ? 2 : 1, fold: near ? 0.5 : 0, curl: -0.5, sag: 0.2 });
  }
  for (let i = 0; i < stalks; i++) {
    const d = fork(dice); if (!stays(i, [1, 0.8, 0.567][tier])) continue;
    const u = (i + 0.5) / stalks, y = spin + 2 + i * GOLDEN, rise = Math.asin(1 - 0.78 * u), dir = toward(y, rise), from: V3 = [dir[0] * R * 0.8, dir[1] * H * 0.85 + 0.05, dir[2] * R * 0.8], path = course(from, unit(add(add(dir, UP, 0.6), any(d, 0.2))), big * between(d(), 0.2, 0.33), 3, 0.35, d, 0.12), tone = d(), forks = 1 + Math.floor(d() * 2.6);
    pen.shade = FLOWER; pen.sway = 0.014; pen.phase = tone * 40;
    // (Far off every other one is drawn, broad enough for its neighbour too, or the flowers would hang in the air.)
    pen.tone = tone; if (tier < 2 || stays(i, 0.3)) pen.band(near ? path : [path[0], path[3]], () => 0.0014 * [1, 1.4, 4][tier], "stalkGreen", 0.014);
    for (let k = 0; k < (tier === 2 ? 1 : forks); k++) {
      const q = fork(d), f = along(path, 0.55), end = k ? add(add(f.at, toward(y + k * 2.4 + q(), 0.75), big * between(q(), 0.07, 0.12)), UP, 0.02) : path[3], face = unit(add(add(UP, dir, 0.55), any(q, 0.35))), half = between(q(), 0.019, 0.026) * [1, 1.15, 1.6][tier];
      if (tier === 2) { pen.card(add(end, UP, -half), half * 3, half * 2.3, "brittleSide"); continue; }
      if (k && tier < 2) pen.band([f.at, end], () => 0.001 * (tier ? 1.4 : 1), "stalkGreen", 0.012);
      pen.dome(end, face, half, near ? -half * 0.35 : -half * 0.2, "brittleTop", q() * TAU, near ? 2 : 1);
      if (near) ribbon(pen, [add(end, face, -half * 0.75), add(end, face, half * 0.2)], () => half * 0.62, "brittleSide", 0.35, 0.98);
    }
  }
};

/** Tumbleweed: broken off at the foot and blown along, a ball of dry twigs that all curve in to its outside. */
const tumbleweed: Grower = (pen, rnd, tier) => {
  const near = tier === 0, R = 0.33 * between(rnd(), 0.85, 1.12), dice = fork(rnd), flat = between(rnd(), 0.8, 0.95);
  // (It has come to rest somehow: its stump may point anywhere but straight down.)
  const up = toward(rnd() * TAU, between(rnd(), -0.25, 1.35)), a0 = squared(up, [0.3, 0, 1]), b0 = cross(up, a0), low = R * flat * 0.95, stump = add([0, low, 0], up, -R * 0.78);
  const lay = (p: V3): V3 => [p[0], low + (p[1] - low) * flat, p[2]], n = near ? 34 : tier === 1 ? 32 : 28;
  // (Its stump is a piece of a fan's own stem.)
  pen.shade = SKIN; pen.tone = 0.35; pen.sway = 0;
  if (tier < 2) ribbon(pen, [lay(add(stump, up, -R * 0.13)), lay(add(stump, up, R * 0.02)), lay(add(stump, up, R * 0.4))], (t) => 0.0085 - 0.005 * t, "fanTumbleA", 0.035, 0.085, [0.478, 0.498]);
  for (let i = 0; i < n; i++) {
    // Fans of twigs from the stump, some near its axis and some far out, and each bent round with the ball.
    const d = fork(dice), a = i * GOLDEN + (d() - 0.5) * 0.4, t0 = 0.08 + 1.25 * Math.sqrt((i + 0.5) / n) + (d() - 0.5) * 0.2, out = add(share(a0, Math.cos(a)), b0, Math.sin(a)), way = unit(add(share(up, Math.cos(t0)), out, Math.sin(t0))), cell: HerbCellName = d() < 0.5 ? "fanTumbleA" : "fanTumbleB";
    const bow = 0.55 + 0.75 * t0, long = R * between(d(), 1.75, 2.0) * (1 - 0.12 * t0), wide = long * HERB_CELLS[cell].aspect * [0.95, 1.05, 1.32][tier], s1 = turned(squared(way, cross(up, out)), way, (d() - 0.5) * 2.6);
    // (Its face the way it bends: in toward the ball's axis.)
    const n0 = cross(s1, way), inward = dot(n0, out) > 0 ? -1 : 1;
    pen.shade = WOOL; pen.tone = d(); pen.phase = pen.tone * 40; pen.tone *= [1, 0.6, 0.75][tier];
    const seg = near ? 4 : tier === 1 ? 2 : 1, cols = near ? 2 : 1, rows: number[][] = [];
    let p = stump, w = way, m = share(n0, inward);
    for (let j = 0; j <= seg; j++) {
      // (Drawn in where they start, or the stems of all of them make a thick knot there.)
      const v = j / seg, half = (wide / 2) * (0.42 + 0.58 * eased(v / 0.55)), cup = 0.42 * Math.sin(Math.PI * Math.min(1, v * 1.1));
      rows.push(Array.from({ length: cols + 1 }, (_, k) => {
        const c = (k / cols) * 2 - 1; let at = add(add(p, s1, c * half), m, cols > 1 ? cup * half * Math.abs(c) : 0);
        const off = add(at, [0, low, 0], -1), l = Math.hypot(...off); if (l > R) at = add([0, low, 0], off, (R + (l - R) * 0.25) / l);
        return pen.point(lay(at), unit(add(share(off, 1 / Math.max(l, 1e-3)), m, -0.5)), cell, k / cols, v);
      }));
      if (j) for (let k = 0; k < cols; k++) pen.face(rows[j - 1][k], rows[j - 1][k + 1], rows[j][k], rows[j - 1][k + 1], rows[j][k + 1], rows[j][k]);
      p = add(p, w, long / seg); const next = unit(add(w, m, bow / seg)); m = squared(next, m); w = next;
    }
  }
};

export const DRY_GROWERS: Record<keyof typeof DRY_HABITS, Grower> = {
  saguaro, pricklyPear, barrelCactus, agave, agaveMast, yucca, aloe, sagebrush, lavender, brittlebush, tumbleweed,
};
