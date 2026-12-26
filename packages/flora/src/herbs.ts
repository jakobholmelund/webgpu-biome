// The tall herbs, water plants and brambles as meshes: real stems that branch, leaves that fold and hang, flowers set
// where the kind sets them, in photographs cut out by tools/scans/herbs.mjs. Every shape is worked out once from its seed
// and drawn three ways: whole within arm's reach, plain across a clearing, a few cards beyond (`HerbTier`). All in metres,
// for a plant of the kind's own size; the ground is y = 0. Pure arithmetic: herbLayer.ts gives it to the graphics card.

import { HERB_CELLS, type HerbCellName } from "./herbCells.ts";
import type { FloraHabit } from "./species.ts";

export type HerbTier = 0 | 1 | 2;
type V3 = [number, number, number];

/** What a vertex is part of. Its light, its colour and when in the year it is there follow from this. */
export const HERB_SHADE = { stem: 0, leaf: 1, flower: 2, heart: 3, fruit: 4, water: 5 } as const;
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
  /** Setup * 8 + shade, the part's own number 0 to 1, how much sky it sees 0 to 1, half width for a stem or band (m; a band's other side less than 0). */
  part: number[];
  /** How far wind moves it beyond the plant's own bend (m), and its place in that swing (radians). */
  sway: number[];
  index: number[];
}

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mixed = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** `v` turned about the unit axis `k` by `a` radians. */
const turned = (v: V3, k: V3, a: number): V3 => { const c = Math.cos(a), s = Math.sin(a), x = cross(k, v), d = dot(k, v) * (1 - c); return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d]; };
/** A heading (radians about the vertical) raised by `up` radians. */
const toward = (yaw: number, up: number): V3 => [Math.cos(yaw) * Math.cos(up), Math.sin(up), Math.sin(yaw) * Math.cos(up)];
/** A unit vector square to `a`, as near the wanted one as can be. */
const squared = (a: V3, want: V3): V3 => { const v = add(want, a, -dot(a, want)); return Math.hypot(...v) < 1e-4 ? unit(cross(a, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1])) : unit(v); };
const UP: V3 = [0, 1, 0];

function random(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A stream of its own for one leaf or stem, so that leaving one out at a distance moves no other. */
const fork = (dice: () => number) => random(Math.floor(dice() * 2147483647));

const emptyMesh = (): HerbMesh => ({ position: [], normal: [], uv: [], sheet: [], part: [], sway: [], index: [] });

class Pen {
  readonly mesh: HerbMesh = emptyMesh();
  /** The part's own number: one leaf, one flower. */
  tone = 0.5;
  shade: number = HERB_SHADE.leaf;
  sway = 0;
  phase = 0;

  point(p: V3, n: V3, cell: HerbCellName, u: number, v: number, setup = 0, half = 0, sway = this.sway): number {
    const m = this.mesh, c = HERB_CELLS[cell];
    if (cell === "stemUmbel") u = 0.4 + 0.55 * u; // (its other side is purple)
    if (this.shade === HERB_SHADE.stem && cell.startsWith("blade")) { u = 0.32 + 0.36 * u; v = 0.25 + 0.35 * v; } // (a stem in a blade's skin: off its middle, clear of its edges and tip)
    m.position.push(...p);
    m.normal.push(...n);
    m.uv.push((c.x + (0.02 + 0.96 * u) * c.w) / 512, (c.y + (0.006 + 0.988 * v) * c.h) / 512);
    m.sheet.push(c.sheet);
    m.part.push(setup * 8 + this.shade, this.tone, 1, half);
    m.sway.push(sway, this.phase);
    return m.position.length / 3 - 1;
  }
  face(...i: number[]) { this.mesh.index.push(...i); }

  /** A round stem along `path`. */
  tube(path: readonly V3[], half: (t: number) => number, cell: HerbCellName, sides = 6, swayEnd = 0) {
    let side = squared(unit(add(path[1], path[0], -1)), [1, 0, 0]), was: number[] = [];
    for (let i = 0; i < path.length; i++) {
      const way = unit(add(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)], -1)), t = i / (path.length - 1), r = half(t);
      side = squared(way, side);
      const other = cross(way, side), ring: number[] = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2, n = add([side[0] * Math.cos(a), side[1] * Math.cos(a), side[2] * Math.cos(a)], other, Math.sin(a));
        const u = 0.1 + 0.8 * (1 - Math.abs(2 * (k / sides) - 1));
        ring.push(this.point(add(path[i], n, r), n, cell, u, i % 2 ? 0.98 : 0.02, HERB_SETUP.plain, r, swayEnd * t * t));
      }
      if (i) for (let k = 0; k < sides; k++) this.face(was[k], was[k + 1], ring[k], was[k + 1], ring[k + 1], ring[k]);
      was = ring;
    }
  }

  /** The same stem as a flat band that turns to the eye: two triangles a step. */
  band(path: readonly V3[], half: (t: number) => number, cell: HerbCellName, swayEnd = 0, v0 = 0.02, v1 = 0.98) {
    let was: number[] = [];
    for (let i = 0; i < path.length; i++) {
      const way = unit(add(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)], -1)), t = i / (path.length - 1), r = Math.max(2e-4, half(t));
      const v = path.length > 2 ? (i % 2 ? v1 : v0) : i ? v1 : v0;
      const pair = [this.point(path[i], way, cell, 0.06, v, HERB_SETUP.band, -r, swayEnd * t * t), this.point(path[i], way, cell, 0.94, v, HERB_SETUP.band, r, swayEnd * t * t)];
      if (i) this.face(was[0], was[1], pair[0], was[1], pair[1], pair[0]);
      was = pair;
    }
  }

  /** A card standing on `foot` that turns about the vertical to the eye. */
  card(foot: V3, width: number, height: number, cell: HerbCellName, low = 0) {
    const q = [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]].map(([x, y]) => this.point(foot, [x * width, low + y * height, 0], cell, x + 0.5, y, HERB_SETUP.card, 0, this.sway * y));
    this.face(q[0], q[1], q[2], q[1], q[3], q[2]);
  }

  /**
   * A leaf or petal: from `at`, growing along `dir` with its upper side toward `up`. `sag` pulls it down as it goes,
   * `curl` bends it back (up is less than 0), `fold` lifts its sides like a trough, `wave` ruffles its edge.
   */
  leaf(at: V3, dir: V3, up: V3, o: { long: number; wide: number; cell: HerbCellName; seg?: number; cols?: number; sag?: number; curl?: number; fold?: number; twist?: number; wave?: number; v0?: number; v1?: number; swayBase?: number }): V3 {
    const seg = o.seg ?? 3, cols = o.cols ?? 2, step = o.long / seg, sag = (o.sag ?? 0) / seg, curl = (o.curl ?? 0) / seg, twist = (o.twist ?? 0) / seg, v0 = o.v0 ?? 0, v1 = o.v1 ?? 1;
    let way = unit(dir), n = squared(way, up), p = at, was: number[] = [];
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
      const next = unit(add(turned(way, b, -curl), [0, -1, 0], sag * (0.35 + 0.65 * level)));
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
function course(at: V3, dir: V3, long: number, steps: number, rise: number, rnd: () => number, wander = 0.06): V3[] {
  const out: V3[] = [at];
  let way = unit(dir);
  for (let i = 0; i < steps; i++) {
    way = unit(add(way, [(rnd() - 0.5) * wander * 2, rise / steps, (rnd() - 0.5) * wander * 2]));
    out.push(add(out[i], way, long / steps));
  }
  return out;
}
/** The place and the way on a course, `t` from 0 to 1. */
function along(path: readonly V3[], t: number): { at: V3; way: V3 } {
  const s = Math.min(0.9999, Math.max(0, t)) * (path.length - 1), i = Math.floor(s);
  return { at: mixed(path[i], path[i + 1], s - i), way: unit(add(path[i + 1], path[i], -1)) };
}
/** Fewer steps of the same course. */
const thinned = (path: readonly V3[], every: number): V3[] => path.filter((_, i) => i % every === 0 || i === path.length - 1);
const TAU = Math.PI * 2;

type Grower = (pen: Pen, rnd: () => number, tier: HerbTier) => void;

/** Cow parsley: hollow stems that fork at every joint, each fork ending in a flat head of small white clusters; feathery leaves low down. */
const umbel: Grower = (pen, rnd, tier) => {
  interface Head { at: V3; n: V3; r: number; tone: number; spin: number; rays: number }
  const stems: { path: V3[]; r0: number; r1: number }[] = [], heads: Head[] = [], leaves: { at: V3; dir: V3; long: number; tone: number; stalk: V3[]; up: V3 }[] = [], tilted = () => add(UP, toward(rnd() * TAU, 0), 0.25 + 0.45 * rnd());
  const count = 3 + (rnd() < 0.5 ? 1 : 0), turn = rnd() * TAU;
  const head = (path: V3[], r: number) => { const e = along(path, 1); heads.push({ at: path[path.length - 1], n: unit(add(e.way, UP, 1.6)), r, tone: rnd(), spin: rnd() * TAU, rays: 9 + Math.floor(rnd() * 4) }); };
  for (let s = 0; s < count; s++) {
    const yaw = turn + (s / count) * TAU + rnd() * 0.8, tall = (s === 0 ? 1 : 0.7 + 0.22 * rnd()) * 1.0;
    const main = course([Math.cos(yaw) * 0.03, 0, Math.sin(yaw) * 0.03], toward(yaw, 1.32 + 0.12 * rnd()), tall, 8, 0.25, rnd, 0.05);
    stems.push({ path: main, r0: 0.0055, r1: 0.0022 });
    head(main, 0.049 + 0.012 * rnd());
    let side = rnd() * TAU;
    for (const t of [0.4, 0.58, 0.72, 0.85]) {
      side += 2.4 + rnd() * 0.6;
      const from = along(main, t + 0.04 * rnd()), long = tall * (1.02 - t) * (0.78 + 0.3 * rnd());
      const arm = course(from.at, unit(add(from.way, toward(side, 0.2), 0.85)), long, 4, 0.75, rnd, 0.06);
      stems.push({ path: arm, r0: 0.0034, r1: 0.0015 });
      head(arm, 0.038 + 0.014 * rnd());
      if (t < 0.7 || rnd() < 0.7) {
        const fork = along(arm, 0.45), twig = course(fork.at, unit(add(fork.way, toward(side + (rnd() < 0.5 ? 1.5 : -1.5), 0.3), 0.8)), long * 0.5, 3, 0.7, rnd, 0.06);
        stems.push({ path: twig, r0: 0.0022, r1: 0.0012 });
        head(twig, 0.028 + 0.012 * rnd());
      }
      // (The leaf that sheathes the joint.)
      leaves.push({ at: from.at, dir: toward(side + 0.3, 0.45), long: 0.3 * (1.2 - t) + 0.05, tone: rnd(), stalk: [], up: tilted() });
    }
  }
  const low = 10 + Math.floor(rnd() * 3);
  for (let i = 0; i < low; i++) {
    const yaw = turn + i * 2.4 + rnd() * 0.5, long = 0.26 + 0.14 * rnd();
    const stalk = course([Math.cos(yaw) * 0.02, 0, Math.sin(yaw) * 0.02], toward(yaw, 0.7 + 0.65 * rnd()), 0.12 + 0.3 * rnd(), 3, -0.5, rnd, 0.05), e = along(stalk, 1);
    leaves.push({ at: stalk[3], dir: unit(add(e.way, toward(yaw, 0), 0.5)), long, tone: rnd(), stalk, up: tilted() });
  }
  pen.shade = HERB_SHADE.stem;
  stems.forEach((s, i) => {
    if (tier === 2 && i > 8) return;
    pen.tone = 0.4;
    const r = (t: number) => s.r0 + (s.r1 - s.r0) * t;
    if (tier === 0 && s.r0 > 0.003) pen.tube(thinned(s.path, s.path.length > 6 ? 2 : 1), r, "stemUmbel", 5);
    else pen.band(tier === 2 ? [s.path[0], s.path[s.path.length - 1]] : thinned(s.path, 2), r, "stemUmbel");
  });
  leaves.forEach((l, i) => {
    if (tier === 2 && i % 2) return;
    pen.tone = l.tone; pen.phase = l.tone * 40; pen.sway = 0.012;
    if (l.stalk.length && tier < 2) { pen.shade = HERB_SHADE.stem; pen.band(tier ? [l.stalk[0], l.stalk[3]] : l.stalk, () => 0.0018, "stemUmbel"); }
    pen.shade = HERB_SHADE.leaf;
    if (tier === 2) pen.leaf(l.at, l.dir, l.up, { long: l.long * 1.15, wide: l.long * 1.05, cell: "leafUmbel", seg: 1, cols: 1 });
    else pen.leaf(l.at, l.dir, l.up, { long: l.long, wide: l.long * 0.86, cell: "leafUmbel", seg: tier ? 2 : 4, cols: tier ? 1 : 2, sag: 0.9, fold: 0.16, wave: tier ? 0 : 0.05 });
  });
  for (const h of heads) {
    pen.tone = h.tone; pen.phase = h.tone * 50; pen.sway = 0.004;
    if (tier === 0) {
      const a = squared(h.n, [1, 0, 0]), b = cross(h.n, a);
      for (let k = 0; k < h.rays; k++) {
        const q = h.spin + k * 2.4, out = Math.sqrt((k + 0.35) / h.rays) * (0.94 + 0.12 * Math.sin(k * 5.1 + h.spin)), high = h.r * (0.86 - 0.3 * out * out);
        const end = add(add(add(h.at, a, Math.cos(q) * out * h.r), b, Math.sin(q) * out * h.r), h.n, high), n = unit(add(h.n, add([0, 0, 0], unit(add(end, h.at, -1))), 0.8));
        pen.shade = HERB_SHADE.stem;
        pen.band([h.at, end], () => 0.0006, "stemUmbel");
        pen.shade = HERB_SHADE.flower; pen.tone = 0.5 + 0.5 * Math.sin(k * 7.3 + h.spin);
        pen.dome(end, n, h.r * (0.3 + 0.05 * Math.sin(k * 3.7)), 0, "umbellet", q, 1, 0.85);
        pen.tone = h.tone;
      }
    } else {
      pen.shade = HERB_SHADE.flower;
      if (tier === 1) pen.dome(add(h.at, h.n, h.r * 0.75), h.n, h.r * 1.2, h.r * 0.4, "umbelTop", h.spin);
      pen.card(h.at, h.r * 2.1, h.r * 1.05, "umbelSide", -h.r * 0.06);
    }
  }
};

/** Yellow flag: flat fans of sword leaves out of one creeping root, and a stem or two with yellow flowers above them. */
const iris: Grower = (pen, dice, tier) => {
  const blades = ["bladeIrisA", "bladeIrisB", "bladeIrisC", "bladeIrisD"] as const, fans = 4 + (dice() < 0.5 ? 1 : 0), heading = dice() * TAU;
  pen.shade = HERB_SHADE.leaf;
  for (let f = 0; f < fans; f++) {
    const yaw = heading + f * 2.2 + dice(), foot: V3 = [Math.cos(yaw * 1.3) * 0.13 * (f ? 1 : 0.2), 0, Math.sin(yaw * 1.3) * 0.13 * (f ? 1 : 0.2)], n = 4 + Math.floor(dice() * 2), flat = toward(yaw + Math.PI / 2, 0);
    for (let i = 0; i < n; i++) {
      const rnd = fork(dice), c = (i / (n - 1)) * 2 - 1, long = (0.96 - 0.24 * Math.abs(c) ** 1.4) * (0.82 + 0.2 * rnd()), wide = 0.03 + 0.009 * rnd(), limp = rnd();
      pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.02;
      const at = add(foot, toward(yaw, 0), c * 0.028), dir = add(add(UP, toward(yaw, 0), c * 0.3), flat, (rnd() - 0.5) * 0.12);
      if (tier === 2 && i % 2) continue;
      const cell = limp > 0.86 ? "bladeIrisD" : blades[Math.floor(rnd() * 3)];
      pen.leaf(at, dir, flat, { long, wide: tier === 2 ? wide * 1.7 : wide, cell, seg: tier === 0 ? 7 : tier === 1 ? 3 : 1, cols: tier === 0 ? 2 : 1, sag: tier === 2 ? 0 : limp > 0.72 ? 1.3 : 0.16 + 0.3 * limp, curl: tier === 2 ? 0 : (rnd() - 0.4) * 0.35, fold: 0.18, twist: tier === 2 ? 0 : (rnd() - 0.5) * 0.9 });
    }
  }
  const stems = dice() < 0.75 ? 1 + (dice() < 0.4 ? 1 : 0) : 0;
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), yaw = heading + s * 2.6 + 1, path = course([Math.cos(yaw) * 0.04, 0, Math.sin(yaw) * 0.04], toward(yaw, 1.44), 0.86 + 0.12 * rnd(), 6, 0.1, rnd, 0.04);
    pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0052 - 0.002 * t, "bladeIrisB", 6); else pen.band(tier === 2 ? [path[0], path[6]] : thinned(path, 3), () => 0.0042, "bladeIrisB");
    const flowers = 1 + Math.floor(rnd() * 2.4);
    for (let k = 0; k < flowers; k++) {
      const e = along(path, 1 - k * 0.13), out = rnd() * TAU, stalk = add(e.at, add(e.way, toward(out, 0.2), k ? 0.9 : 0.1), k ? 0.07 : 0.03), open = rnd(), up = unit(add(UP, toward(out, 0), k ? 0.35 : 0.12));
      pen.tone = open * 0.6; pen.phase = open * 30; pen.sway = 0.004;
      pen.shade = HERB_SHADE.stem;
      if (tier < 2) { pen.band([e.at, stalk], () => 0.0028, "bladeIrisB"); pen.shade = HERB_SHADE.leaf; pen.leaf(add(e.at, toward(out, 0), -0.003), add(stalk, e.at, -1), toward(out + Math.PI, 0), { long: 0.075, wide: 0.017, cell: "bladeIrisC", seg: 3, cols: 2, fold: 0.6, v0: 0.55 }); }
      pen.shade = HERB_SHADE.flower;
      if (tier > 0) { pen.card(stalk, 0.105, 0.1, "irisFlower", -0.03); continue; }
      const at = add(stalk, up, 0.012);
      for (let q = 0; q < 3; q++) {
        const y = out + (q / 3) * TAU, y2 = y + Math.PI / 3;
        pen.leaf(at, unit(add(toward(y, 0.6), up, 0.4)), up, { long: 0.08, wide: 0.052, cell: "irisFall", seg: 5, cols: 2, curl: 2.7, fold: -0.22, wave: 0.035 });
        pen.leaf(add(at, up, 0.004), unit(add(toward(y, 0.55), up, 0.5)), up, { long: 0.036, wide: 0.014, cell: "irisFall", seg: 3, cols: 2, curl: 0.5, fold: -0.5, v0: 0.4 });
        pen.leaf(at, unit(add(toward(y2, 0.9), up, 0.8)), toward(y2, 0), { long: 0.026, wide: 0.009, cell: "irisFall", seg: 2, cols: 1, curl: -0.4, v0: 0.4 });
      }
    }
  }
};

/** Bulrush: tall strap leaves, twisted a little, some broken over, round a stem or two with the brown head. */
const reed: Grower = (pen, dice, tier) => {
  const heading = dice() * TAU, n = 15 + Math.floor(dice() * 5), cells = ["bladeReedA", "bladeReedB", "bladeReedD"] as const;
  pen.shade = HERB_SHADE.leaf;
  for (let i = 0; i < n; i++) {
    const rnd = fork(dice), yaw = heading + i * 2.4 + rnd() * 0.6, r = 0.02 + 0.13 * Math.sqrt(rnd()), long = 1.15 + 0.7 * rnd(), wide = 0.017 + 0.007 * rnd(), limp = rnd(), old = rnd();
    pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.05;
    const at: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], dir = toward(yaw, 1.5 - 0.1 * rnd()), up = toward(yaw + Math.PI + (rnd() - 0.5) * 1.6, 0.2);
    if (tier === 2 && i % 2) continue;
    pen.leaf(at, dir, up, { long, wide: tier === 2 ? wide * 1.8 : wide * (tier ? 1.25 : 1), cell: old > 0.93 ? "bladeReedC" : cells[Math.floor(rnd() * 3)], seg: tier === 0 ? 10 : tier === 1 ? 4 : 2, cols: tier === 0 ? 2 : 1, sag: limp > 0.82 ? 1.4 : 0.1 + 0.35 * limp, curl: 0.1, fold: 0.2, twist: tier === 2 ? 0 : 1.2 + rnd() });
  }
  const stems = dice() < 0.7 ? 1 + (dice() < 0.45 ? 1 : 0) : 0;
  for (let s = 0; s < stems; s++) {
    const rnd = fork(dice), yaw = heading + 1.7 + s * 2.8, path = course([Math.cos(yaw) * 0.05, 0, Math.sin(yaw) * 0.05], toward(yaw, 1.5), 1.45 + 0.25 * rnd(), 6, 0.05, rnd, 0.03), e = along(path, 1), long = 0.15 + 0.05 * rnd(), top = path[6];
    pen.shade = HERB_SHADE.stem; pen.tone = 0.55; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0055 - 0.002 * t, "bladeReedB", 6); else pen.band(tier === 2 ? [path[0], top] : thinned(path, 3), () => 0.0045, "bladeReedB");
    pen.shade = HERB_SHADE.fruit; pen.tone = rnd();
    const tip = add(top, e.way, long), high = add(tip, e.way, 0.1 + 0.04 * rnd()), brown = (t: number) => REED_HEAD[0] + (REED_HEAD[1] - REED_HEAD[0]) * t;
    if (tier === 0) pen.turnedBody(top, e.way, long, [[0, 0.004], [0.02, 0.0098], [0.1, 0.0122], [0.5, 0.0128], [0.9, 0.0122], [0.98, 0.0098], [1, 0.003]], "reedHead", 9, brown);
    else pen.band([top, tip], () => 0.0125, "reedHead", 0, brown(0), brown(1));
    pen.band([tip, high], (t) => 0.0032 - 0.002 * t, "reedHead", 0, REED_HEAD[2], 0.97);
  }
};
/** Where on the bulrush's picture the brown head starts and ends, and the spike above it starts. */
const REED_HEAD = [0.235, 0.69, 0.72] as const;

/** Stinging nettle: a stand of straight stems, crosswise pairs of toothed hanging leaves, green tassels where the upper ones join. */
const nettle: Grower = (pen, dice, tier) => {
  const n = 4 + Math.floor(dice() * 2), turn = dice() * TAU;
  for (let s = 0; s < n; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, r = s ? 0.05 + 0.13 * Math.sqrt(rnd()) : 0.02, tall = (s ? 0.62 + 0.3 * rnd() : 0.92) * 1.0, foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r];
    const path = course(foot, toward(yaw, 1.4 + 0.1 * rnd()), tall, 8, 0.12, rnd, 0.045), nodes = 11, tone = rnd();
    if (tier === 2) {
      pen.shade = HERB_SHADE.leaf; pen.tone = tone; pen.phase = tone * 30; pen.sway = 0.015;
      pen.card(foot, tall * 0.3, tall * 1.04, "nettleSide");
      continue;
    }
    pen.shade = HERB_SHADE.stem; pen.tone = tone; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0034 - 0.0018 * t, "stemNettle", 5); else pen.band(thinned(path, 4), (t) => 0.0034 - 0.0018 * t, "stemNettle");
    let q = rnd() * TAU;
    for (let k = 0; k < nodes; k++) {
      const t = 0.16 + 0.82 * (k / (nodes - 1)) ** 0.92, e = along(path, t), size = Math.sin(Math.min(1, 0.32 + t * 0.86) * Math.PI * 0.93) ** 0.8;
      q += Math.PI / 2 + (rnd() - 0.5) * 0.3;
      for (let j = 0; j < 2; j++) {
        const y = q + j * Math.PI + (rnd() - 0.5) * 0.25, long = (0.034 + 0.106 * size) * (0.85 + 0.3 * rnd()), young = t > 0.9;
        const out = unit(add(toward(y, 0.15), e.way, young ? 1.1 : 0.45)), joint = add(e.at, out, 0.012 + 0.018 * size);
        pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.008;
        if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([e.at, joint], () => 0.0011, "stemNettle"); }
        pen.shade = HERB_SHADE.leaf;
        pen.leaf(joint, out, UP, { long, wide: long * 0.66, cell: rnd() < 0.5 ? "leafNettleA" : "leafNettleB", seg: tier ? 2 : 4, cols: 2, sag: young ? 0.3 : 1.0 + 0.6 * rnd(), fold: 0.3, wave: tier ? 0 : 0.03, v0: 0.06 });
        if (k === nodes - 1) for (const a of [0.8, 2.4]) { pen.tone = rnd(); pen.leaf(e.at, unit(add(toward(y + a, 0.5), e.way, 0.9)), UP, { long: long * 0.8, wide: long * 0.42, cell: "leafNettleA", seg: tier ? 1 : 2, cols: 2, sag: 0.4, fold: 0.3 }); }
        if (t > 0.42 && t < 0.92 && (j === 0 || rnd() < 0.6)) {
          pen.shade = HERB_SHADE.fruit;
          const drop = 0.038 + 0.034 * rnd() * size;
          pen.leaf(add(e.at, UP, 0.004), add(toward(y + 0.5, -0.5), [0, -1, 0], 0.8), toward(y + 0.5, 0.5), { long: drop, wide: drop * 0.3, cell: "nettleTassel", seg: 1, cols: 1, v0: 1, v1: 0 });
        }
      }
    }
  }
};

/** Foxglove: a rosette of soft leaves and a leaning spire, its bells all to the light side, open below, green buds at the tip. */
const spire: Grower = (pen, dice, tier) => {
  const turn = dice() * TAU, low = 8 + Math.floor(dice() * 3), n = dice() < 0.42 ? 2 : 1;
  for (let i = 0; i < low; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.3, long = 0.17 + 0.1 * rnd();
    if (tier === 2 && i % 3) continue;
    pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.006;
    pen.leaf([Math.cos(yaw) * 0.015, 0.01, Math.sin(yaw) * 0.015], toward(yaw, 0.5 + 0.5 * rnd()), UP, { long, wide: long * 0.42, cell: "leafFoxglove", seg: tier === 0 ? 5 : tier === 1 ? 2 : 1, cols: tier === 0 ? 4 : tier === 1 ? 2 : 1, sag: 1.2, fold: 0.24, wave: tier ? 0 : 0.05 });
  }
  for (let s = 0; s < n; s++) {
    const rnd = fork(dice), face = turn + 0.8 + (s ? 0.7 : 0), tall = s ? 0.66 + 0.14 * rnd() : 0.96, from: V3 = s ? [Math.cos(face + 2) * 0.05, 0, Math.sin(face + 2) * 0.05] : [0, 0, 0];
    const path = course(from, toward(face + Math.PI * 0.9 + rnd(), 1.36 + 0.12 * rnd()), tall, 10, 0.16, rnd, 0.045), start = 0.36 + 0.06 * rnd();
    // (The tip nods the way the bells hang.)
    for (let i = 8; i <= 10; i++) path[i] = add(path[i], toward(face, 0), 0.008 * (i - 7) ** 1.5);
    pen.shade = HERB_SHADE.stem; pen.tone = 0.45; pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => 0.0062 - 0.0046 * t, "stemUmbel", 6); else pen.band(tier === 2 ? [path[0], path[5]] : thinned(path, 2), (t) => 0.006 - 0.004 * t, "stemUmbel");
    for (let i = 0; i < 6; i++) {
      const t = 0.07 + 0.055 * i, e = along(path, t), y = face + i * 2.4 + rnd() * 0.4, long = 0.17 - 0.021 * i;
      if (tier === 2) break;
      pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.005;
      pen.leaf(e.at, toward(y, 0.75), UP, { long, wide: long * 0.38, cell: "leafFoxglove", seg: tier ? 2 : 4, cols: 2, sag: 1.3, fold: 0.3 });
    }
    if (tier === 2) {
      const a = along(path, start - 0.03).at, b = path[10];
      pen.shade = HERB_SHADE.heart; pen.tone = rnd(); pen.sway = 0.004;
      pen.card([(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2], (b[1] - a[1]) * 0.24, b[1] - a[1] + 0.02, "foxgloveSpire", a[1]);
      continue;
    }
    const bells = 40;
    for (let k = 0; k < bells; k++) {
      const f = k / (bells - 1), t = start + (1 - start) * (1 - (1 - f) ** 1.3), e = along(path, t), swing = Math.sin(k * 2.4 + s) * (1.05 + 1.3 * Math.max(0, f - 0.6)) + (rnd() - 0.5) * 0.35, y = face + swing;
      // Open to seven tenths of the way up; then closed bells, paler and smaller; then green buds.
      const open = f < 0.6, bud = f > 0.76, size = open ? 1 - 0.3 * f : 0.74 - 0.5 * ((f - 0.6) / 0.4) ** 0.8;
      const hang = open ? -0.55 - 0.25 * rnd() : -0.4 + 2.2 * (f - 0.6), out = toward(y, hang), at = add(e.at, add(toward(y, 0.35), [0, 0, 0]), 0.007 * size + 0.002);
      pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.0022 * size;
      pen.shade = HERB_SHADE.stem;
      if (tier === 0) {
        pen.band([e.at, at], () => 0.0009, "stemUmbel");
        // (The green cup: a few pointed leaves over the bell's top.)
        for (let q = 0; q < 3; q++) pen.leaf(at, unit(add(out, turned(squared(out, UP), out, q * 2.1), 0.75)), turned(squared(out, UP), out, q * 2.1), { long: 0.014 * (0.5 + 0.5 * size), wide: 0.008, cell: "leafFoxglove", seg: 1, cols: 2, fold: -0.4, v0: 0.3 });
      }
      const long = 0.047 * size, r = 0.0105 * size;
      if (bud) { pen.shade = HERB_SHADE.leaf; pen.turnedBody(at, out, 0.009 + 0.022 * size, [[0, 0.0016 + r * 0.4], [0.5, 0.0022 + r * 0.6], [1, 0.0006]], "leafFoxglove", tier ? 3 : 4, (t2) => 0.35 + 0.3 * t2, UP); continue; }
      pen.shade = HERB_SHADE.flower;
      const bell: [number, number][] = open ? [[0, r * 0.42], [0.18, r * 0.66], [0.45, r * 1], [0.84, r * 1.1], [1, r * 1.42]] : [[0, r * 0.42], [0.35, r * 0.8], [0.75, r * 0.86], [1, r * 0.2]];
      pen.turnedBody(at, out, long, tier ? [bell[0], bell[2] ?? bell[1], bell[bell.length - 1]] : bell, "foxgloveBell", tier ? 4 : 6, (t2) => 0.9 - (open ? 0.88 : 0.6) * t2, UP);
      if (open) {
        // (The mouth, looked into: a dish set in it, its long lip below.)
        pen.shade = HERB_SHADE.heart;
        const lip = add(at, out, long * 0.985), down = squared(out, [0, -1, 0]), across = cross(out, down);
        const m = pen.point(add(lip, out, -long * 0.42), out, "foxgloveMouth", 0.5, 0.52), rim: number[] = [], sides = tier ? 4 : 6;
        for (let q = 0; q <= sides; q++) { const a = (q / sides) * TAU, c = Math.cos(a), d = Math.sin(a), big = r * 1.44 * (1 + 0.24 * Math.max(0, c) ** 2); rim.push(pen.point(add(add(add(lip, down, c * big), across, d * big), out, r * 0.35 * Math.max(0, c)), unit(add(out, add([0, 0, 0], down, -c * 0.4), 1)), "foxgloveMouth", 0.5 + 0.46 * d, 0.5 - 0.47 * c)); }
        for (let q = 0; q < sides; q++) pen.face(m, rim[q], rim[q + 1]);
      }
    }
  }
};

/** Bramble: long canes that rise, arch over and come down to root again, side shoots along them, leaves of three to five leaflets, flowers and berries where the shoots end. */
const bramble: Grower = (pen, dice, tier) => {
  const n = 7 + Math.floor(dice() * 2), turn = dice() * TAU, leaflets = ["leafletBrambleA", "leafletBrambleB", "leafletBrambleC"] as const;
  for (let c = 0; c < n; c++) {
    const stream = fork(dice), rnd = stream, yaw = turn + (c / n) * TAU + (rnd() - 0.5) * 0.7, r = 0.3 * Math.sqrt(rnd()), long = 1.0 + 0.75 * rnd(), green = rnd() < 0.45;
    const path = course([Math.cos(yaw + 2) * r, 0, Math.sin(yaw + 2) * r], toward(yaw, 0.7 + 0.5 * rnd()), long, 10, -2.0 - 0.6 * rnd(), rnd, 0.12), cane = green ? "stemNettle" as const : "stemCane" as const;
    for (const p of path) if (p[1] < 0.03) p[1] = 0.03 + 0.02 * rnd();
    pen.shade = HERB_SHADE.stem; pen.tone = rnd(); pen.sway = 0;
    const thick = (t: number) => 0.0042 - 0.0026 * t;
    if (tier === 0) pen.tube(path, thick, cane, 4); else pen.band(tier === 1 ? thinned(path, 2) : [path[0], path[5], path[10]], thick, cane);
    if (tier === 0) for (let k = 0; k < 22; k++) {
      const e = along(path, 0.03 + 0.04 * k), side = turned(squared(e.way, UP), e.way, k * 2.4), root = add(e.at, side, 0.0032), w = squared(side, e.way);
      const a = pen.point(add(root, w, 0.0022), w, "stemCane", 0.5, 0.2), b = pen.point(add(root, w, -0.0022), w, "stemCane", 0.6, 0.2), t = pen.point(add(add(root, side, 0.0055), w, -0.003), w, "stemCane", 0.55, 0.3);
      pen.face(a, b, t);
    }
    /** One leaf of three to five leaflets from `at`, held toward `y`. */
    const leaf = (at: V3, way: V3, y: number, size: number, rnd: () => number, far: boolean, plain = tier > 0) => {
      const five = rnd() < 0.3 && !plain, tone = rnd(), stalk = unit(add(toward(y, 0.5 + 0.5 * rnd()), way, 0.35)), joint = add(at, stalk, 0.05 * size);
      pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.01;
      if (far) { pen.shade = HERB_SHADE.leaf; pen.leaf(at, unit(add(stalk, UP, -0.25)), UP, { long: 0.34 * size, wide: 0.34 * size, cell: "brambleSpray", seg: tier ? 1 : 2, cols: 1, sag: tier ? 0 : 0.5 }); return; }
      if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([at, joint], () => 0.0011, cane); }
      pen.shade = HERB_SHADE.leaf;
      const flat = squared(stalk, add(UP, toward(rnd() * TAU, 0), 0.4)), cell = leaflets[tone > 0.86 ? 2 : Math.floor(rnd() * 2)];
      for (const [a, s] of five ? [[0, 1], [1.05, 0.92], [-1.05, 0.92], [2.0, 0.66], [-2.0, 0.66]] : [[0, 1], [1.3, 0.88], [-1.3, 0.88]]) {
        const dir = turned(stalk, flat, a), l = 0.083 * size * s;
        pen.leaf(add(joint, dir, a ? 0.004 : 0.014 * size), dir, flat, { long: l, wide: l * 0.72, cell, seg: plain ? 1 : 2, cols: tier ? 1 : 2, sag: 0.55, fold: 0.24, wave: tier ? 0 : 0.04 });
      }
    };
    const count = Math.floor(long / 0.09);
    for (let k = 0; k < count; k++) {
      const rnd = fork(stream), t = 0.06 + 0.93 * (k / (count - 1)), e = along(path, t), y = yaw + (k % 2 ? 1.15 : -1.15) + (rnd() - 0.5) * 0.9, size = (0.8 + 0.4 * rnd()) * (t > 0.9 ? 0.6 : 1);
      if (tier < 2 || k % 5 === 2) leaf(e.at, e.way, y, size, rnd, tier === 2);
      // (Every third joint puts out a side shoot: three more leaves, and at its end the flowers or the fruit.)
      if (tier === 0 && k % 2) leaf(e.at, e.way, y + 2.6, 0.78 * size, fork(rnd), true);
      if (k % 3 !== 1 || t < 0.1) continue;
      const shoot = course(e.at, add(toward(y + 0.4, 0.75), e.way, 0.4), 0.14 + 0.16 * rnd(), 3, -0.2, rnd, 0.1), end = shoot[3], kind = rnd();
      if (tier < 2) { pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0; pen.band(tier ? [shoot[0], end] : shoot, () => 0.0016, cane); }
      for (let q = 0; q < 3; q++) { const f = along(shoot, 0.4 + 0.3 * q), rnd2 = fork(rnd); if (tier === 0 || (tier === 1 && q !== 1)) leaf(f.at, f.way, y + (q % 2 ? 1.2 : -1.2), size * (0.92 - 0.12 * q), rnd2, false, true); }
      for (let q = 0; q < 3; q++) {
        const at = add(end, toward(y + q * 2.1, 0.8), 0.03 + 0.02 * rnd());
        pen.tone = rnd(); pen.sway = 0.006;
        if (tier === 2) continue;
        if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([end, at], () => 0.0009, cane); }
        if (kind < 0.52) { pen.shade = HERB_SHADE.flower; pen.dome(at, unit(add(UP, toward(y + q * 2.1, 0), 0.5)), 0.0155, -0.004, "brambleFlower", q, tier ? 1 : 2); }
        else if (q === 0) { pen.shade = HERB_SHADE.fruit; pen.card(at, 0.05, 0.05, "brambleBerries", -0.04); }
      }
    }
  }
};

/** Water-lily: round slit pads lying on the water, a white flower or two among them. y = 0 is the water. */
const lily: Grower = (pen, rnd, tier) => {
  const pads: { x: number; z: number; r: number }[] = [], want = 9 + Math.floor(rnd() * 5);
  for (let tries = 0; tries < 160 && pads.length < want; tries++) {
    const a = rnd() * TAU, d = Math.sqrt(rnd()) * 0.62, r = 0.075 + 0.055 * rnd(), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (pads.some((p) => Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.86)) continue;
    pads.push({ x, z, r });
  }
  pads.forEach((p, i) => {
    pen.shade = HERB_SHADE.water; pen.tone = rnd(); pen.phase = pen.tone * 30; pen.sway = 0;
    const lift = 0.004 + 0.0014 * i, spin = rnd() * TAU, grid = tier === 0 ? 5 : tier === 1 ? 2 : 1, curl = rnd() < 0.3 ? 0.014 : 0.004;
    const c = Math.cos(spin), s = Math.sin(spin), rows: number[][] = [];
    for (let j = 0; j <= grid; j++) {
      const row: number[] = [];
      for (let q = 0; q <= grid; q++) {
        const x = (q / grid) * 2 - 1, y = (j / grid) * 2 - 1, d = Math.hypot(x, y), rim = tier === 0 ? curl * Math.max(0, d - 0.72) * (1 + Math.sin(Math.atan2(y, x) * 3 + spin)) : 0;
        row.push(pen.point([p.x + (x * c - y * s) * p.r, lift + rim, p.z + (x * s + y * c) * p.r], unit([-(x * c - y * s) * 0.05, 1, -(x * s + y * c) * 0.05]), "lilyPad", q / grid, 1 - j / grid));
      }
      if (j) for (let q = 0; q < grid; q++) pen.face(rows[j - 1][q], row[q], rows[j - 1][q + 1], rows[j - 1][q + 1], row[q], row[q + 1]);
      rows.push(row);
    }
  });
  const flowers = rnd() < 0.7 ? 1 + (rnd() < 0.4 ? 1 : 0) : 0;
  for (let f = 0; f < flowers; f++) {
    const a = rnd() * TAU, d = 0.12 + 0.36 * rnd(), at: V3 = [Math.cos(a) * d, 0.012, Math.sin(a) * d], tilt = unit([Math.cos(a) * 0.15, 1, Math.sin(a) * 0.15]);
    pen.tone = rnd() * 0.7; pen.phase = 0; pen.sway = 0; pen.shade = HERB_SHADE.flower;
    const rings = [[[8, 0.12, 0.062, 0.024], [8, 0.5, 0.057, 0.022], [7, 0.88, 0.048, 0.019], [5, 1.2, 0.036, 0.014]], [[7, 0.25, 0.062, 0.032], [6, 0.8, 0.054, 0.03]], [[5, 0.62, 0.064, 0.048]]][tier];
    for (const [count, up, long, wide] of rings) for (let q = 0; q < count; q++) {
      const y = a + (q / count) * TAU + up * 1.7;
      pen.leaf(add(at, toward(y, 0), 0.006), toward(y, up), add(UP, toward(y, 0), -0.6), { long, wide, cell: "lilyPetal", seg: tier ? 1 : 3, cols: tier ? 1 : 2, curl: -0.55, fold: 0.42 });
    }
    if (tier === 2) continue;
    pen.shade = HERB_SHADE.heart;
    pen.dome(add(at, UP, 0.024), tilt, 0.019, 0.012, "lilyHeart", 0, tier ? 1 : 2);
  }
};

/** Low leaves that close the floor. Each kind: how its leaves stand, and what flowers it has. */
const carpet = (kind: "ivy" | "mercury" | "clover"): Grower => (pen, dice, tier) => {
  const turn = dice() * TAU;
  if (kind === "ivy") {
    for (let c = 0; c < 7; c++) {
      const stream = fork(dice), rnd = stream, yaw = turn + (c / 7) * TAU + rnd() * 0.6, foot: V3 = [Math.cos(yaw + 1) * 0.12 * rnd(), 0.012, Math.sin(yaw + 1) * 0.12 * rnd()], path = course(foot, toward(yaw, 0), 0.4 + 0.2 * rnd(), 6, 0, rnd, 0.3);
      path.forEach((p, i) => { p[1] = 0.012 + 0.012 * Math.sin(i * 2 + c); });
      if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0; pen.band(path, () => 0.0013, "stemNettle"); }
      for (let k = 0; k < 14; k++) {
        const rnd = fork(stream), e = along(path, 0.04 + 0.074 * k), y = yaw + (k % 2 ? 1 : -1) * (0.8 + 0.5 * rnd()), size = 0.042 + 0.046 * rnd(), high = 0.02 + 0.05 * rnd(), tone = rnd(), tip = add(add(e.at, toward(y, 0), 0.03), UP, high);
        if (tier === 2 && k % 3) continue;
        pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.002; pen.shade = HERB_SHADE.leaf;
        const big = tier === 2 ? size * 1.9 : size;
        pen.leaf(tip, toward(y, 0.1 - 0.3 * rnd()), add(UP, toward(y, 0), 0.25), { long: big, wide: big * 0.98, cell: tone < 0.5 ? "leafIvyA" : "leafIvyB", seg: tier ? 1 : 2, cols: tier === 2 ? 1 : 2, sag: 0.3, fold: 0.18, v0: 0.26 });
      }
    }
  } else if (kind === "mercury") {
    const n = 10;
    for (let s = 0; s < n; s++) {
      const rnd = fork(dice), yaw = turn + s * 2.4, r = 0.24 * Math.sqrt((s + 0.4) / n), tall = 0.17 + 0.1 * rnd(), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.3), tall, 4, 0.1, rnd, 0.06);
      pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
      if (tier < 2) pen.band(tier ? [path[0], path[4]] : path, () => 0.0017, "stemNettle");
      let q = rnd() * TAU;
      for (let k = 0; k < 4; k++) {
        const e = along(path, 0.5 + 0.165 * k);
        q += Math.PI / 2;
        if (tier === 2 && k !== 2) continue;
        for (let j = 0; j < 2; j++) {
          const y = q + j * Math.PI + (rnd() - 0.5) * 0.3, long = (0.1 - 0.015 * Math.abs(k - 1.4)) * (0.85 + 0.3 * rnd()) * (tier === 2 ? 1.7 : 1);
          pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.004;
          pen.leaf(e.at, add(toward(y, 0.35), UP, k === 3 ? 0.5 : 0), UP, { long, wide: long * 0.46, cell: rnd() < 0.5 ? "leafMercuryA" : "leafMercuryB", seg: tier === 0 ? 3 : 1, cols: tier === 2 ? 1 : 2, sag: 0.8, fold: 0.22 });
        }
      }
    }
  } else {
    const n = 76;
    for (let s = 0; s < n; s++) {
      const rnd = fork(dice), yaw = turn + s * 2.4, r = 0.27 * Math.sqrt((s + 0.4) / n), high = 0.03 + 0.055 * rnd(), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], top = add(add(foot, UP, high), toward(rnd() * TAU, 0), 0.015), tone = rnd();
      if (tier === 2 && s % 3) continue;
      if (tier === 0) { pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0; pen.band([foot, top], () => 0.0005, "stemNettle"); }
      pen.shade = HERB_SHADE.leaf; pen.tone = tone; pen.phase = tone * 40; pen.sway = 0.002;
      pen.dome(top, unit(add(UP, toward(rnd() * TAU, 0), 0.3)), (tier === 2 ? 0.036 : 0.019) * (0.75 + 0.5 * rnd()), 0, "leafClover", rnd() * TAU, 1);
    }
    for (let f = 0; f < 4; f++) {
      const rnd = fork(dice), yaw = turn + f * 1.9 + rnd(), r = 0.06 + 0.18 * rnd(), foot: V3 = [Math.cos(yaw) * r, 0, Math.sin(yaw) * r], top = add(foot, UP, 0.09 + 0.05 * rnd());
      pen.tone = rnd(); pen.sway = 0.004; pen.phase = pen.tone * 20;
      pen.shade = HERB_SHADE.stem;
      if (tier < 2) pen.band([foot, top], () => 0.0007, "stemNettle");
      pen.shade = HERB_SHADE.flower;
      pen.card(top, 0.021, 0.023, "cloverFlower", -0.009);
    }
  }
};

/** A sapling: a few thin upright stems from the ground, side twigs, broad leaves (hazel) or feathered ones with open flowers (dog rose). */
const shrub = (kind: "hazel" | "rose"): Grower => (pen, dice, tier) => {
  const rose = kind === "rose", turn = dice() * TAU, n = rose ? 9 : 7, bark: HerbCellName = rose ? "stemNettle" : "stemWood", r0 = rose ? 0.0055 : 0.0085;
  for (let s = 0; s < n; s++) {
    const stream = fork(dice), rnd = stream, yaw = turn + s * 2.4, inner = (s % 3) / 2;
    const path = course([Math.cos(yaw) * 0.07, 0, Math.sin(yaw) * 0.07], toward(yaw, rose ? 1.0 + 0.4 * inner : 1.08 + 0.34 * inner), (rose ? 1.75 : 1.6) * (0.72 + 0.4 * rnd()), 10, rose ? -1.35 + 0.6 * inner : -0.12, rnd, 0.1);
    pen.shade = HERB_SHADE.stem; pen.tone = rnd(); pen.sway = 0;
    if (tier === 0) pen.tube(path, (t) => r0 * (1 - 0.75 * t), bark, 5); else if (tier === 1 || s % 2 === 0) pen.band(tier === 2 ? [path[0], path[5], path[10]] : thinned(path, 2), (t) => r0 * (1 - 0.75 * t), bark);
    const twigs: V3[][] = [path.slice(6)], many = rose ? 8 : 9;
    for (let k = 0; k < many; k++) {
      const e = along(path, 0.16 + (0.78 * k) / many), y = yaw + k * 2.4 + rnd() * 0.5;
      twigs.push(course(e.at, add(toward(y, 0.35), e.way, 0.4), (rose ? 0.24 : 0.28) + 0.2 * rnd(), 4, rose ? -0.4 : 0.1, rnd, 0.12));
    }
    twigs.forEach((twig, w) => {
      const rnd = fork(stream), tip = twig[twig.length - 1], way = unit(add(tip, twig[0], -1));
      pen.shade = HERB_SHADE.stem; pen.tone = 0.5; pen.sway = 0;
      if (w && tier === 0) pen.band(twig, (t) => 0.0024 - 0.0014 * t, bark);
      pen.shade = HERB_SHADE.leaf; pen.sway = 0.009;
      // (A twig in the middle distance is one picture of a leafy twig, laid flat as the twig holds its leaves; so are a hazel's lower ones close by, and a rose has some between its leaves, to be as full as it is.)
      const spray = tier === 1 || (!rose && tier === 0 && w % 3 === 2);
      // (And no fuller than its own leaves, which two whole pictures would be.)
      const full = tier ? 0.7 : 1;
      if (tier === 2) { pen.tone = rnd(); pen.phase = pen.tone * 40; if ((w + s) % 2 === 0) pen.leaf(twig[0], add(way, UP, 0.1), add(UP, toward(pen.tone * TAU, 0), 0.5), { long: rose ? 0.44 : 0.5, wide: rose ? 0.38 : 0.48, cell: rose ? "roseSpray" : "hazelSpray", seg: 1, cols: 1 }); }
      else if (spray) for (let k = 0; k < 2; k++) {
        const t = rnd(); pen.tone = t; pen.phase = t * 40;
        pen.leaf(along(twig, 0.1 + 0.4 * k).at, unit(add(way, toward(rnd() * TAU, 0.1), 0.35 * k)), add(UP, toward(t * TAU, 0), 0.35), { long: rose ? 0.3 : full * 0.31, wide: rose ? 0.21 : full * 0.29, cell: rose ? "roseSpray" : "hazelSpray", seg: tier ? 1 : 2, cols: tier ? 1 : 2, sag: 0.4, fold: 0.15 });
      } else for (let k = 0, leaves = rose ? 5 : 7; k < leaves; k++) {
        const e = along(twig, 0.16 + (0.84 * k) / (leaves - 1)), y = Math.atan2(e.way[2], e.way[0]) + (k === leaves - 1 ? 0 : k % 2 ? 0.95 : -0.95) + (rnd() - 0.5) * 0.4, size = 0.8 + 0.4 * rnd(), tone = rnd(), roll = rnd() * TAU, rise = 0.15 + 0.3 * rnd();
        pen.tone = tone; pen.phase = tone * 40;
        const l = (rose ? 0.096 : 0.108) * size, out = toward(y, rise);
        pen.leaf(add(e.at, out, 0.008), out, add(UP, toward(roll, 0), rose ? 0.35 : 0.25), { long: l, wide: l * (rose ? 0.8 : 0.84), cell: rose ? "leafRose" : tone < 0.5 ? "leafHazelA" : "leafHazelB", seg: rose ? 1 : 2, cols: 2, sag: 0.75, fold: 0.22 });
      }
      if (rose && tier === 0) for (let k = 0; k < 2; k++) {
        const t = rnd(); pen.tone = t; pen.phase = t * 40;
        pen.leaf(along(twig, 0.05 + 0.4 * k).at, unit(add(way, toward(rnd() * TAU, 0.1), 0.6)), add(UP, toward(t * TAU, 0), 0.32), { long: 0.25, wide: 0.17, cell: "roseSpray", seg: 2, cols: 1, sag: 0.5 });
      }
      if (rose && w % 3 !== 0) for (let k = 0; k < 2; k++) {
        const y = yaw + w * 2.4 + k * 2, at = add(add(tip, UP, 0.045), toward(y, 0.3), 0.035 * k), up = unit(add(UP, toward(y, 0), 0.8));
        pen.shade = HERB_SHADE.flower; pen.tone = rnd(); pen.sway = 0.004;
        if (tier === 2) { if (!k && (w + s) % 2) pen.leaf(add(at, squared(up, UP), -0.035), squared(up, UP), up, { long: 0.075, wide: 0.075, cell: "roseFlower", seg: 1, cols: 1 }); }
        else pen.dome(at, up, 0.028, -0.01, "roseFlower", w + k, tier === 0 ? 2 : 1);
      }
    });
  }
};

/** Meadow herbs: a tuft of leaves at the foot, thin stems, and each kind's own flower or seed head on top. */
const tall = (kind: "daisy" | "campion" | "meadowsweet" | "thistle" | "dock"): Grower => (pen, dice, tier) => {
  const turn = dice() * TAU;
  const K = {
    daisy: { stems: 6, high: 0.55, spread: 0.1, leaf: "leafDaisyA", leaves: 14, long: 0.115, broad: 0.3, up: 8, stem: "bladeIrisB", r: 0.0016 },
    campion: { stems: 5, high: 0.66, spread: 0.09, leaf: "leafMercuryA", leaves: 7, long: 0.09, broad: 0.46, up: 8, stem: "stemNettle", r: 0.0018 },
    meadowsweet: { stems: 4, high: 1.02, spread: 0.12, leaf: "leafRose", leaves: 6, long: 0.24, broad: 0.62, up: 6, stem: "stemNettle", r: 0.0028 },
    thistle: { stems: 3, high: 1.05, spread: 0.07, leaf: "leafThistle", leaves: 9, long: 0.3, broad: 0.5, up: 13, stem: "stemUmbel", r: 0.0052 },
    dock: { stems: 3, high: 0.98, spread: 0.06, leaf: "leafDock", leaves: 9, long: 0.33, broad: 0.4, up: 4, stem: "stemCane", r: 0.0048 },
  }[kind] as { stems: number; high: number; spread: number; leaf: HerbCellName; leaves: number; long: number; broad: number; up: number; stem: HerbCellName; r: number };
  for (let i = 0; i < K.leaves; i++) {
    const rnd = fork(dice), yaw = turn + i * 2.4 + rnd() * 0.4, long = K.long * (0.75 + 0.4 * rnd());
    if (tier === 2 && i % 2) continue;
    pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.006;
    pen.leaf([Math.cos(yaw) * K.spread * 0.4, 0.005, Math.sin(yaw) * K.spread * 0.4], toward(yaw, 0.5 + 0.6 * rnd()), UP, { long, wide: long * K.broad, cell: K.leaf, seg: tier === 0 ? 4 : tier === 1 ? 2 : 1, cols: tier === 0 ? 2 : 1, sag: 1.1, fold: 0.2, wave: tier || kind === "daisy" ? 0 : 0.06 });
  }
  for (let s = 0; s < K.stems; s++) {
    const rnd = fork(dice), yaw = turn + s * 2.4, r = K.spread * Math.sqrt((s + 0.2) / K.stems), high = K.high * (s ? 0.68 + 0.3 * rnd() : 1), path = course([Math.cos(yaw) * r, 0, Math.sin(yaw) * r], toward(yaw, 1.3 + 0.15 * rnd()), high, 6, 0.1, rnd, 0.07);
    pen.shade = HERB_SHADE.stem; pen.tone = rnd(); pen.sway = 0;
    const half = (t: number) => K.r * (1 - 0.55 * t);
    if (tier === 0 && K.r > 0.003) pen.tube(path, half, K.stem, 5); else pen.band(tier === 2 ? [path[0], path[6]] : tier === 1 ? thinned(path, 2) : path, half, K.stem);
    if (tier < 2) for (let k = 0; k < K.up; k++) {
      const t = 0.12 + (0.72 * k) / K.up, e = along(path, t), pair = kind === "campion" ? Math.floor(k / 2) * 1.57 + (k % 2) * Math.PI : k * 2.4, e2 = kind === "campion" ? along(path, 0.2 + 0.18 * Math.floor(k / 2)) : e;
      const long = K.long * (kind === "daisy" ? 0.55 : 0.72) * (1 - 0.62 * t);
      pen.shade = HERB_SHADE.leaf; pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.005;
      pen.leaf(e2.at, toward(yaw + pair, 0.6), UP, { long, wide: long * K.broad, cell: K.leaf, seg: tier ? 1 : 3, cols: tier ? 1 : 2, sag: 0.9, fold: 0.25 });
    }
    const top = path[6], way = along(path, 1).way;
    pen.tone = rnd(); pen.phase = pen.tone * 40; pen.sway = 0.003;
    if (kind === "daisy") { pen.shade = HERB_SHADE.flower; pen.dome(top, unit(add(way, toward(rnd() * TAU, 0), 0.45)), 0.0235, 0.004, "daisyFlower", rnd() * TAU, tier === 0 ? 3 : 1); }
    else if (kind === "campion") for (let k = 0; k < 4; k++) {
      const y = yaw + k * 1.7, at = add(top, toward(y, k ? 0.5 : 1.4), 0.028 + 0.03 * rnd());
      pen.shade = HERB_SHADE.stem;
      if (tier === 0) { pen.band([top, at], () => 0.0011, K.stem); const d = unit(add(at, top, -1)); pen.turnedBody(at, d, 0.013, [[0, 0.0015], [0.4, 0.0036], [1, 0.0026]], "stemCane", 5, () => 0.5); }
      pen.shade = HERB_SHADE.flower; pen.tone = rnd();
      pen.dome(add(at, unit(add(at, top, -1)), 0.014), unit(add(toward(y, 0.6), way, 0.4)), 0.0125, 0.0015, "campionFlower", k, tier === 0 ? 2 : 1);
    } else if (kind === "meadowsweet") {
      pen.shade = HERB_SHADE.flower;
      // (One plume on the stem's end and smaller ones on shoots below it, at different heights: a loose froth, not a ball.)
      for (let q = 0; q < 5; q++) {
        const y = yaw + q * 2.4, size = (q ? 0.068 : 0.09) * (0.75 + 0.5 * rnd()), from = along(path, 1 - 0.05 * q), at = q ? add(from.at, unit(add(toward(y, 0.5), from.way, 0.7)), 0.06 + 0.05 * rnd()) : top, d = q ? unit(add(way, toward(y, 0), 0.5)) : way;
        if (q && tier === 0) { pen.shade = HERB_SHADE.stem; pen.band([from.at, at], () => 0.0014, K.stem); pen.shade = HERB_SHADE.flower; }
        if (tier === 0) for (let k = 0; k < 3; k++) pen.leaf(add(at, d, -size * 0.25), add(d, toward(y + k * 2.1, 0.2), 0.32), toward(y + k * 2.1 + 1.57, 0), { long: size, wide: size * 0.86, cell: "meadowsweet", seg: 2, cols: 2, fold: 0.35, curl: 0.3 });
        else if (tier === 1) pen.card(add(at, d, -size * 0.25), size * 1.05, size, "meadowsweet");
        else if (q < 2) pen.card(add(at, d, -size * 0.25), size * 1.5, size * 1.3, "meadowsweet");
      }
    } else if (kind === "thistle") for (let k = 0; k < 3; k++) {
      const y = yaw + k * 2.2, at = k ? add(along(path, 1 - 0.12 * k).at, toward(y, 0.7), 0.1) : top;
      pen.shade = HERB_SHADE.stem; pen.tone = 0.5;
      if (k) pen.band([along(path, 1 - 0.12 * k).at, at], () => 0.0022, K.stem);
      pen.shade = HERB_SHADE.heart; pen.tone = rnd();
      const d = unit(add(way, toward(y, 0), k ? 0.35 : 0.1)), size = 0.05;
      if (tier === 0) for (let q = 0; q < 3; q++) pen.leaf(add(at, d, -0.008), d, toward(q * 1.05, 0), { long: size, wide: size * 0.95, cell: "thistleHead", seg: 1, cols: 1 });
      else pen.card(at, size, size, "thistleHead", -0.008);
    } else {
      // (The dock's seeds: thick on the upper half of the stem and on short side shoots.)
      pen.shade = HERB_SHADE.fruit;
      const put = (at: V3, d: V3, long: number) => { if (tier === 0) for (let q = 0; q < 2; q++) pen.leaf(at, d, turned(squared(d, UP), d, q * 1.57), { long, wide: long * 0.25, cell: "dockSpike", seg: 2, cols: 1 }); else pen.card(at, long * 0.3, long, "dockSpike"); };
      put(along(path, 0.62).at, way, high * 0.42);
      if (tier < 2) for (let k = 0; k < 7; k++) { const e = along(path, 0.4 + 0.07 * k); put(e.at, unit(add(e.way, toward(yaw + k * 2.4, 0.3), 0.6)), high * (0.22 - 0.018 * k)); }
    }
  }
};

export const HERB_GROWERS: Record<FloraHabit, Grower> = {
  umbel, iris, reed, nettle, spire, bramble, lily,
  ivyCarpet: carpet("ivy"), mercury: carpet("mercury"), clover: carpet("clover"),
  hazel: shrub("hazel"), rose: shrub("rose"),
  daisy: tall("daisy"), campion: tall("campion"), meadowsweet: tall("meadowsweet"), thistle: tall("thistle"), dock: tall("dock"),
};

/** How full of leaf each small block of the plant is, to tell what sees the sky. */
function fullness(m: HerbMesh) {
  let lo: V3 = [1e9, 0, 1e9], hi: V3 = [-1e9, 0.02, -1e9];
  for (let i = 0; i < m.position.length; i += 3) { const p = m.position; lo = [Math.min(lo[0], p[i]), 0, Math.min(lo[2], p[i + 2])]; hi = [Math.max(hi[0], p[i]), Math.max(hi[1], p[i + 1]), Math.max(hi[2], p[i + 2])]; }
  const side = Math.max((hi[0] - lo[0]) / 14, (hi[1] - lo[1]) / 14, (hi[2] - lo[2]) / 14, 0.012), nx = Math.ceil((hi[0] - lo[0]) / side) + 1, ny = Math.ceil((hi[1] - lo[1]) / side) + 1, nz = Math.ceil((hi[2] - lo[2]) / side) + 1;
  const full = new Float32Array(nx * ny * nz);
  for (let t = 0; t < m.index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const i = m.index[t + k] * 3; return [m.position[i], m.position[i + 1], m.position[i + 2]] as V3; });
    const area = Math.hypot(...cross(add(b, a, -1), add(c, a, -1))) / 2, x = Math.floor(((a[0] + b[0] + c[0]) / 3 - lo[0]) / side), y = Math.floor(((a[1] + b[1] + c[1]) / 3) / side), z = Math.floor(((a[2] + b[2] + c[2]) / 3 - lo[2]) / side);
    const at = (Math.min(ny - 1, Math.max(0, y)) * nz + z) * nx + x;
    full[at] = Math.min(1.1, full[at] + area / (side * side));
  }
  const at = (x: number, y: number, z: number) => { const i = Math.floor((x - lo[0]) / side), j = Math.floor(y / side), k = Math.floor((z - lo[2]) / side); return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : full[(j * nz + k) * nx + i]; };
  const ways: V3[] = [UP, ...[0, 1, 2, 3, 4].map((k) => toward(k * 1.257 + 0.3, 0.72))];
  /** The share of the sky seen from a place, 0 to 1. */
  return (x: number, y: number, z: number): number => {
    let sum = 0;
    for (const w of ways) { let thick = 0; for (let s = 1.2; s < 7; s++) thick += at(x + w[0] * side * s, y + w[1] * side * s, z + w[2] * side * s); sum += Math.exp(-thick * 0.55); }
    return sum / ways.length;
  };
}

export interface HerbTierMesh extends HerbMesh { tier: HerbTier }

/** One shape of a kind at all three distances. The same `seed` gives the same plant every time. */
export function growHerb(habit: FloraHabit, seed: number): HerbTierMesh[] {
  let sky: ReturnType<typeof fullness> | null = null;
  return ([0, 1, 2] as const).map((tier) => {
    const pen = new Pen();
    HERB_GROWERS[habit](pen, random(seed * 131 + habit.length * 977 + habit.charCodeAt(0)), tier);
    const m = pen.mesh;
    sky ??= fullness(m);
    for (let i = 0; i < m.position.length / 3; i++) {
      const card = m.part[i * 4] >= HERB_SETUP.card * 8, raise = card ? m.normal[i * 3 + 1] : 0;
      m.part[i * 4 + 2] = (card ? 0.8 : 1) * Math.min(1, 0.2 + 0.9 * sky(m.position[i * 3], m.position[i * 3 + 1] + raise, m.position[i * 3 + 2]));
    }
    return { ...m, tier };
  });
}

/** The sheets a kind's pictures lie on. */
export function herbSheets(habit: FloraHabit): string[] {
  const out = new Set<string>();
  for (const m of growHerb(habit, 1)) for (const s of m.sheet) out.add(s);
  return [...out];
}
