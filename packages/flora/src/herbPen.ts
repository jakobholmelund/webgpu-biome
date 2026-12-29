// What the plants with a habit are drawn with (`herbs.ts` and the groups in `herbs/`): stems, bands, leaves, petals, flower
// heads and turned bodies, laid out of vertices that know which picture they wear. All in metres, y up, the ground at 0.

import { HERB_CELLS, type HerbCellName } from "./herbCells.ts";

export type HerbTier = 0 | 1 | 2;
export type V3 = [number, number, number];

/**
 * What a vertex is part of. Its light, its colour and when in the year it is there follow from this.
 * From `spine` to `flesh` they are for plants of open dry land, to which the bare ground round them throws the sun back:
 * `spine`: thorns and bristles, cut out of a picture; always there, lit as the thin round things they are, aglow with the sun behind them.
 * `skin`: a thick body, a cactus or a trunk: as a stem, but it sees half the sky.
 * `wool`: a woolly or a dead leaf, there all year: what light comes through it keeps its own grey or straw, not a green leaf's yellow.
 * `flesh`: a thick waxy leaf or pad, as `water`.
 * `seed`: like fruit, but only once the plant is turning.
 */
export const HERB_SHADE = { stem: 0, leaf: 1, flower: 2, heart: 3, fruit: 4, water: 5, spine: 6, skin: 7, wool: 8, flesh: 9, seed: 10 } as const;
/** A vertex carries its setup and its shade in one number: setup * this + shade. */
export const HERB_SHADES = 16;
/** How the card is set up from a vertex: as it stands, as a band that turns to the eye, as a card that turns about the vertical. */
export const HERB_SETUP = { plain: 0, band: 1, card: 2 } as const;

export interface HerbMesh {
  position: number[];
  /** The normal; a band's way along; a card's place from its foot (m right, m up). */
  normal: number[];
  /** On the sheet, 0 to 1. */
  uv: number[];
  /** Which sheet each vertex reads. */
  sheet: string[];
  /** Setup * HERB_SHADES + shade, the part's own number 0 to 1, how much sky it sees 0 to 1, half width for a stem or band (m; a band's other side less than 0), or `Pen.gloss` (waxy: less than 0; dead: 1 to 2), or `SPRAY`. */
  part: number[];
  /** How far wind moves it beyond the plant's own bend (m), and its place in that swing (radians). */
  sway: number[];
  index: number[];
}

export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mixed = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** `v` turned about the unit axis `k` by `a` radians. */
export const turned = (v: V3, k: V3, a: number): V3 => { const c = Math.cos(a), s = Math.sin(a), x = cross(k, v), d = dot(k, v) * (1 - c); return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d]; };
/** A heading (radians about the vertical) raised by `up` radians. */
export const toward = (yaw: number, up: number): V3 => [Math.cos(yaw) * Math.cos(up), Math.sin(up), Math.sin(yaw) * Math.cos(up)];
/** A unit vector square to `a`, as near the wanted one as can be. */
export const squared = (a: V3, want: V3): V3 => { const v = add(want, a, -dot(a, want)); return Math.hypot(...v) < 1e-4 ? unit(cross(a, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1])) : unit(v); };
export const UP: V3 = [0, 1, 0];

export function random(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A stream of its own for one leaf or stem, so that leaving one out at a distance moves no other. */
export const fork = (dice: () => number) => random(Math.floor(dice() * 2147483647));

export const emptyMesh = (): HerbMesh => ({ position: [], normal: [], uv: [], sheet: [], part: [], sway: [], index: [] });

const step = (path: readonly V3[], i: number): V3 => unit(add(path[i + 1], path[i], -1));
/** Which way a course runs at a place of its own: nearer to that of the shorter step beside it, or a long step would swing out before a tight crook. */
const heading = (path: readonly V3[], i: number): V3 => {
  if (i < 1 || i > path.length - 2) return step(path, i < 1 ? 0 : path.length - 2);
  const a = Math.hypot(...add(path[i], path[i - 1], -1)) || 1e-6, b = Math.hypot(...add(path[i + 1], path[i], -1)) || 1e-6;
  return mixed(step(path, i - 1), step(path, i), a / (a + b));
};
/** How many straight pieces step `i` of a course is drawn in, so that no two of them meet at much more than `elbow` (radians). */
const pieces = (path: readonly V3[], i: number, elbow: number): number => {
  const bend = (k: number) => (k < 1 || k > path.length - 2 ? 0 : Math.acos(Math.min(1, Math.max(-1, dot(step(path, k - 1), step(path, k))))));
  return Math.min(4, Math.max(1, Math.ceil(Math.max(bend(i), bend(i + 1)) / elbow - 0.25)));
};
/** The place at the share `t` of step `i` of a course, on a round line through all its own places. */
const round = (path: readonly V3[], i: number, t: number): V3 => {
  const u = 1 - t, long = Math.hypot(...add(path[i + 1], path[i], -1));
  return t < 1e-6 ? path[i] : add(add(mixed(path[i], path[i + 1], t * t * (3 - 2 * t)), heading(path, i), long * t * u * u), heading(path, i + 1), -long * t * t * u);
};
/** A course and how far along its steps each place of it lies (0 to its last step), with more places wherever it bends. */
function smoothed(path: readonly V3[], elbow: number): { p: V3; s: number }[] {
  const last = path.length - 1, out: { p: V3; s: number }[] = [];
  for (let i = 0; i < last; i++) for (let k = 0, n = pieces(path, i, elbow); k < n; k++) out.push({ s: i + k / n, p: round(path, i, k / n) });
  out.push({ p: path[last], s: last });
  return out;
}
/** How sharply two pieces of a band meet, and of a tube (radians). */
const BENDS = [0.27, 0.36] as const;
/** How far up its picture a stem is at `s` steps along: up it and down again, step by step, so that the picture never jumps. */
const upAndDown = (s: number, low: number, high: number) => { const r = s % 2; return low + (high - low) * (r > 1 ? 2 - r : r); };
/** What tells a flat picture of a whole twig (in the same place as `Pen.gloss`): seen along its face it is a comb of green lines, and is left out there. How dead it is (or how grey: no green light comes through felt) is added to it. */
export const SPRAY = 4;
const SPRAYS: ReadonlySet<HerbCellName> = new Set<HerbCellName>(["bilberryTwig", "crowberryTwig", "crowberryTip", "cistusShootA", "cistusShootB", "heatherShootA", "heatherShootB", "heatherShootC", "heatherShootD", "heatherTip", "heatherSpikeA", "heatherSpikeB", "heatherDry", "heatherCrown", "heatherCrownDry", "ericaSpray", "ericaDry", "ericaShoot", "ericaSprig", "leafRose", "roseSpray", "hazelSpray", "brambleSpray"]);
/** How far a part that starts on the ground goes on below it (m): the ground cuts it off, wherever its own end is, and on a slope too. */
const ROOTED = 0.014;
/** A course that starts on the ground, from below it. */
const rooted = (path: readonly V3[]): readonly V3[] => {
  if (path[0][1] < -1e-4 || path[0][1] > 0.0065 || path[1][1] < path[0][1] + 0.004) return path;
  const way = unit(add(path[1], path[0], -1));
  return [add(path[0], way, -ROOTED / Math.max(0.5, way[1])), ...path.slice(1)];
};
/** What tells the last point of a band, where both its sides meet, from a band that is merely thin (half its width, m). */
export const BAND_TIP = 1e-5;

export class Pen {
  readonly mesh: HerbMesh = emptyMesh();
  /** `near`: the shape that is seen within arm's reach. Its stems bend round and end closed. */
  readonly near: boolean;
  /** Off for a plant with so many stems and ribs that none of them is looked at by itself: they keep the steps they were given, and a band, whose end is inside a leaf, no point. */
  supple: boolean;
  constructor(near = false) { this.near = this.supple = near; }
  /** The part's own number: one leaf, one flower. */
  tone = 0.5;
  shade: number = HERB_SHADE.leaf;
  sway = 0;
  phase = 0;
  /** How waxy the part is, 0 to 1: a waxy leaf or cane throws back the sky and the sun. Less than 0, to -1: how dead a leaf is (the light that comes through it is brown, not green). Not on bands and cards. */
  gloss = 0;

  point(p: V3, n: V3, cell: HerbCellName, u: number, v: number, setup = 0, half = 0, sway = this.sway): number {
    const m = this.mesh, c = HERB_CELLS[cell];
    if (cell === "stemUmbel") u = 0.4 + 0.55 * u; // (its other side is purple)
    if (this.shade === HERB_SHADE.stem && cell.startsWith("blade")) { u = 0.12 + 0.32 * u; v = 0.25 + 0.35 * v; } // (a stem in a blade's skin: one side of it, clear of its midrib, its edge and its tip)
    m.position.push(...p);
    m.normal.push(...n);
    m.uv.push((c.x + (0.02 + 0.96 * u) * c.w) / 512, (c.y + (0.006 + 0.988 * v) * c.h) / 512);
    m.sheet.push(c.sheet);
    m.part.push(setup * HERB_SHADES + this.shade, this.tone, 1, setup !== HERB_SETUP.plain ? half : SPRAYS.has(cell) ? SPRAY + Math.max(0, -this.gloss) : this.gloss ? (this.gloss > 0 ? -this.gloss : 1 - this.gloss) : half);
    m.sway.push(sway, this.phase);
    return m.position.length / 3 - 1;
  }
  face(...i: number[]) { this.mesh.index.push(...i); }

  /** A round stem along `path`. Near by it is drawn rounder, and its end is closed. */
  tube(path: readonly V3[], half: (t: number) => number, cell: HerbCellName, sides = 6, swayEnd = 0) {
    path = rooted(path);
    const line = this.supple ? smoothed(path, BENDS[1]) : path.map((p, s) => ({ p, s })), last = line.length - 1, steps = path.length - 1;
    let side = squared(unit(add(path[1], path[0], -1)), [1, 0, 0]), was: number[] = [];
    const ring = (at: V3, r: number, lean: number, way: V3, v: number, t: number) => {
      const other = cross(way, side), now: number[] = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2, n = add([side[0] * Math.cos(a), side[1] * Math.cos(a), side[2] * Math.cos(a)], other, Math.sin(a));
        now.push(this.point(add(at, n, r), lean ? unit(add(n, way, lean)) : n, cell, 0.1 + 0.8 * (1 - Math.abs(2 * (k / sides) - 1)), v, HERB_SETUP.plain, r, swayEnd * t * t));
      }
      if (was.length) for (let k = 0; k < sides; k++) this.face(was[k], was[k + 1], now[k], was[k + 1], now[k + 1], now[k]);
      was = now;
    };
    line.forEach(({ p, s }, i) => {
      const way = unit(add(line[Math.min(last, i + 1)].p, line[Math.max(0, i - 1)].p, -1)), t = s / steps, r = half(t), v = upAndDown(s, 0.02, 0.98);
      side = squared(way, side);
      ring(p, r, 0, way, v, t);
      if (i < last || !this.near) return;
      if (r > 0.003 && sides > 5) ring(add(p, way, r * 0.45), r * 0.76, 0.9, way, v, t);
      const tip = this.point(add(p, way, r * 0.75), way, cell, 0.5, v, HERB_SETUP.plain, r, swayEnd);
      for (let k = 0; k < sides; k++) this.face(was[k], was[k + 1], tip);
    });
  }

  /** The same stem as a flat band that turns to the eye: two triangles a step. Near by it bends round and runs out in a point. `once`: its picture is of one whole thing, from end to end of it. */
  band(path: readonly V3[], half: (t: number) => number, cell: HerbCellName, swayEnd = 0, v0 = 0.02, v1 = 0.98, once = false) {
    path = rooted(path);
    const line = this.supple ? smoothed(path, BENDS[0]) : path.map((p, s) => ({ p, s })), last = line.length - 1, steps = path.length - 1;
    let was: number[] = [];
    line.forEach(({ p, s }, i) => {
      const way = unit(add(line[Math.min(last, i + 1)].p, line[Math.max(0, i - 1)].p, -1)), t = s / steps, r = Math.max(2e-4, half(t)), v = once ? v0 + (v1 - v0) * t : upAndDown(s, v0, v1);
      const pair = [this.point(p, way, cell, 0.06, v, HERB_SETUP.band, -r, swayEnd * t * t), this.point(p, way, cell, 0.94, v, HERB_SETUP.band, r, swayEnd * t * t)];
      if (i) this.face(was[0], was[1], pair[0], was[1], pair[1], pair[0]);
      was = pair;
      if (i === last && this.supple) this.face(was[0], was[1], this.point(add(p, way, r * 1.3), way, cell, 0.5, v, HERB_SETUP.band, BAND_TIP, swayEnd));
    });
  }

  /** A card standing on `foot` that turns about the vertical to the eye. */
  card(foot: V3, width: number, height: number, cell: HerbCellName, low = 0) {
    const q = [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]].map(([x, y]) => this.point(foot, [x * width, low + y * height, 0], cell, x + 0.5, y, HERB_SETUP.card, 0, this.sway * y));
    this.face(q[0], q[1], q[2], q[1], q[3], q[2]);
  }

  /**
   * A leaf or petal: from `at`, growing along `dir` with its upper side toward `up`. `sag` pulls it down as it goes,
   * `curl` bends it back (up is less than 0), `fold` lifts its sides like a trough, `wave` ruffles its edge. One that `lies` and comes down on the ground
   * goes on along it.
   */
  leaf(at: V3, dir: V3, up: V3, o: { long: number; wide: number; cell: HerbCellName; seg?: number; cols?: number; sag?: number; curl?: number; fold?: number; twist?: number; wave?: number; v0?: number; v1?: number; swayBase?: number; lies?: boolean }): V3 {
    const seg = o.seg ?? 3, cols = o.cols ?? 2, step = o.long / seg, sag = (o.sag ?? 0) / seg, curl = (o.curl ?? 0) / seg, twist = (o.twist ?? 0) / seg, v0 = o.v0 ?? 0, v1 = o.v1 ?? 1;
    let way = unit(dir), n = squared(way, up), p = way[1] > 0.12 && at[1] < 0.0065 && at[1] > -1e-4 ? add(at, way, -Math.min(o.long * 0.12, ROOTED)) : at, was: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg, b = cross(way, n), row: number[] = [], fold = o.fold ?? 0;
      for (let k = 0; k <= cols; k++) {
        const c = (k / cols) * 2 - 1, side = Math.abs(c) < 0.01 ? 0 : Math.sign(c);
        const lift = Math.abs(c) * Math.sin(fold) * o.wide * 0.5 + (o.wave ? Math.sin(i * 2.3 + this.phase * 3 + c * 1.7) * o.wave * o.wide * Math.abs(c) : 0);
        const at3 = add(add(p, b, c * Math.cos(fold) * o.wide * 0.5), n, lift);
        // (A folded leaf is round over its midrib, not creased like paper: the middle keeps the leaf's own normal.)
        const face = unit(add(n, b, -side * Math.sin(fold) * Math.abs(c)));
        row.push(this.point(at3, face, o.cell, k / cols, v0 + (v1 - v0) * t, HERB_SETUP.plain, 0, (o.swayBase ?? 0) + this.sway * t));
      }
      if (i) for (let k = 0; k < cols; k++) this.face(was[k], was[k + 1], row[k], was[k + 1], row[k + 1], row[k]);
      was = row;
      if (i === seg) break;
      p = add(p, way, step);
      const level = Math.hypot(way[0], way[2]);
      let next = unit(add(turned(way, b, -curl), [0, -1, 0], sag * (0.35 + 0.65 * level)));
      if (o.lies && p[1] + next[1] * step < 0.006) next = unit([next[0], Math.max(-0.4, (0.006 - p[1]) / step), next[2]]);
      n = squared(next, turned(n, b, -curl));
      way = next;
      if (twist) n = turned(n, way, twist);
    }
    return p;
  }

  /** A flower head seen from above: a small sheet over `at` facing `n`, its middle `rise` higher than its rim. `round` lights it as the ball of small flowers it is, however flat the sheet. */
  dome(at: V3, n: V3, half: number, rise: number, cell: HerbCellName, spin = 0, grid = 2, round = rise / half) {
    const a = squared(n, [Math.cos(spin), 0, Math.sin(spin)]), b = cross(n, a), rows: number[][] = [];
    for (let j = 0; j <= grid; j++) {
      const row: number[] = [];
      for (let i = 0; i <= grid; i++) {
        const x = (i / grid) * 2 - 1, y = (j / grid) * 2 - 1, d = Math.min(1, (x * x + y * y) / 1.4);
        row.push(this.point(add(add(add(at, a, x * half), b, -y * half), n, rise * (1 - d) - rise * 0.5), unit(add(add(n, a, x * round), b, -y * round)), cell, (x + 1) / 2, (y + 1) / 2));
      }
      if (j) for (let i = 0; i < grid; i++) this.face(rows[j - 1][i], row[i], rows[j - 1][i + 1], rows[j - 1][i + 1], row[i], row[i + 1]);
      rows.push(row);
    }
  }

  /** A body of turned sections along `way`: a bell, a seed head. `profile` is [share of the length, half width]. */
  turnedBody(at: V3, way: V3, long: number, profile: readonly (readonly [number, number])[], cell: HerbCellName, sides: number, vOf: (t: number) => number, ref: V3 = [1, 0, 0]) {
    const w = unit(way), a = squared(w, ref), b = cross(w, a);
    let was: number[] = [];
    for (let j = 0; j < profile.length; j++) {
      const [t, r] = profile[j], before = profile[Math.max(0, j - 1)], after = profile[Math.min(profile.length - 1, j + 1)];
      const slope = (after[1] - before[1]) / Math.max(1e-5, (after[0] - before[0]) * long), ring: number[] = [];
      for (let k = 0; k <= sides; k++) {
        const q = (k / sides) * Math.PI * 2, out = add([a[0] * Math.cos(q), a[1] * Math.cos(q), a[2] * Math.cos(q)], b, Math.sin(q));
        ring.push(this.point(add(add(at, w, t * long), out, r), unit(add(out, w, -slope)), cell, 0.5 + 0.46 * Math.cos(q), vOf(t)));
      }
      if (j) for (let k = 0; k < sides; k++) this.face(was[k], was[k + 1], ring[k], was[k + 1], ring[k + 1], ring[k]);
      was = ring;
    }
  }
}

/** A stem's course: from `at` along `dir`, `long` metres, drawn upward by `rise` (or down, less than 0), bending a little on the way. */
export function course(at: V3, dir: V3, long: number, steps: number, rise: number, rnd: () => number, wander = 0.06): V3[] {
  const out: V3[] = [at];
  let way = unit(dir);
  for (let i = 0; i < steps; i++) {
    way = unit(add(way, [(rnd() - 0.5) * wander * 2, rise / steps, (rnd() - 0.5) * wander * 2]));
    out.push(add(out[i], way, long / steps));
  }
  return out;
}
/** The place and the way on a course, `t` from 0 to 1, on the round line a stem is drawn along near by: what grows there sits on it. */
export function along(path: readonly V3[], t: number): { at: V3; way: V3 } {
  const s = Math.min(0.9999, Math.max(0, t)) * (path.length - 1), i = Math.floor(s), n = pieces(path, i, BENDS[0]), k = Math.floor((s - i) * n), a = round(path, i, k / n), b = k + 1 < n ? round(path, i, (k + 1) / n) : path[i + 1];
  return { at: mixed(a, b, (s - i) * n - k), way: unit(add(b, a, -1)) };
}
/** The same on a course that is drawn in its own straight steps (see `Pen.supple`). */
export function chord(path: readonly V3[], t: number): { at: V3; way: V3 } {
  const s = Math.min(0.9999, Math.max(0, t)) * (path.length - 1), i = Math.floor(s);
  return { at: mixed(path[i], path[i + 1], s - i), way: unit(add(path[i + 1], path[i], -1)) };
}
/** Fewer steps of the same course. */
export const thinned = (path: readonly V3[], every: number): V3[] => path.filter((_, i) => i % every === 0 || i === path.length - 1);
export const TAU = Math.PI * 2;

/** Draws one plant of a kind with `pen`, for a distance; `rnd` gives the same numbers for the same plant every time. */
export type Grower = (pen: Pen, rnd: () => number, tier: HerbTier) => void;
