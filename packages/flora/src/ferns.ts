// Ferns, built frond by frond. A plant is first a plan (how many fronds, how old each is, how it rises, arches and
// hangs), and the three levels of detail are three ways to dress the same fronds: every leaflet its own fitted card on
// a modelled stalk (close by), one cupped strip a frond with the whole frond's picture (from about 9 m), and the same
// strip in a few wide steps (far off). Nothing moves when one takes over from the other. Sizes here are metres; the
// finished vertices are divided by the species' height and radius, as the engine multiplies them back.

import * as THREE from "three/webgpu";
import { FERN_OUTLINES, type FernOutline } from "./fernOutline.ts";
import {
  BRACKEN_TIP, FERN_CELL_PAD, FERN_SHEETS, FERN_SHEET_IDS, LADY_TIP, LEAFLET_TIP, ROYAL_TIP, SWORD_TIP,
  brackenLeaflets, brackenSpots, ladySpots, royalSpots, swordSpots, type FernSheetId, type FernSpot,
} from "./fernSheet.ts";
import type { FloraQualityTier } from "./presets.ts";

/** `aFloraPart.x` of a fern's blade is this plus its sheet's place in `FERN_SHEET_IDS`; its stalks have `FERN_STALK_KIND`. */
export const FERN_BLADE_KIND = 10;
export const FERN_STALK_KIND = 20;

/** Rosette forms (`floraFormIndex`) that are ferns, and the species size their plan is drawn for (height, radius in m). */
export const FERN_FORMS: Readonly<Record<number, { sheet: FernSheetId; h: number; r: number }>> = {
  0: { sheet: "lady", h: 0.74, r: 0.68 },
  1: { sheet: "bracken", h: 1.05, r: 0.92 },
  3: { sheet: "hart", h: 0.42, r: 0.44 },
  4: { sheet: "sword", h: 0.52, r: 0.56 },
  5: { sheet: "royal", h: 1.18, r: 0.96 },
};

type V3 = [number, number, number];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mixV = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const DEG = Math.PI / 180;

function dice(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Age of a frond: its cohort number goes to the shader (tens of `aFloraPart.y`). */
const FRESH = 0, YOUNG = 1, DEAD = 2;

/** One frond as planned: where it stands, how it leaves the ground and how it bends on its way. */
interface Frond {
  az: number; foot: V3; len: number;
  /** Elevation at the foot, how much it has turned over at the tip (rad), and where along it the turning sits. */
  rise: number; hang: number; late: number;
  /** Sideways curl (rad at the tip), roll about its own axis (rad at the tip). */
  curl: number; roll: number;
  /** 0..1 along it where it is broken, or 0. */
  snap: number;
  age: number; which: number; wide: number; luck: number;
}

interface Path { p: V3[]; t: V3[]; n: V3[]; b: V3[] }
const STEPS = 28;

function walk(f: Frond): Path {
  const out: Path = { p: [], t: [], n: [], b: [] };
  let at: V3 = [...f.foot];
  for (let i = 0; i <= STEPS; i++) {
    const s = i / STEPS;
    let e = f.rise - f.hang * s ** f.late;
    if (f.snap && s > f.snap) e = Math.min(e, -62 * DEG + (s - f.snap) * 0.6);
    const az = f.az + f.curl * s * s, ce = Math.cos(e), se = Math.sin(e);
    const t: V3 = [Math.cos(az) * ce, se, Math.sin(az) * ce], n0: V3 = [-Math.cos(az) * se, ce, -Math.sin(az) * se], b0 = cross(n0, t);
    const r = f.roll * s, n = unit(add(mixV([0, 0, 0], n0, Math.cos(r)), b0, Math.sin(r)));
    if (i) at = add(at, t, f.len / STEPS);
    // Old fronds come to rest on the ground, not in it.
    if (at[1] < 0.012 + 0.02 * f.luck) at = [at[0], 0.012 + 0.02 * f.luck, at[2]];
    out.p.push(at); out.t.push(t); out.n.push(n); out.b.push(cross(n, t));
  }
  return out;
}

function along(w: Path, s: number): { p: V3; t: V3; n: V3; b: V3 } {
  const x = clamp01(s) * STEPS, i = Math.min(STEPS - 1, Math.floor(x)), k = x - i;
  return { p: mixV(w.p[i], w.p[i + 1], k), t: unit(mixV(w.t[i], w.t[i + 1], k)), n: unit(mixV(w.n[i], w.n[i + 1], k)), b: unit(mixV(w.b[i], w.b[i + 1], k)) };
}

/**
 * How much blade stands where in a plant: a coarse grid that every leaflet is laid into, by area. From it comes how much
 * of the sky each vertex sees past the fronds above it. All three tiers ask the same grid, so none is lighter.
 */
class Veil {
  static readonly N = 22;
  cells = new Float32Array(Veil.N ** 3); half: number; size: number;
  /** What was worked out at the grid's corners: open sky (-1: not yet) and the way most of it lies. */
  known = new Float32Array((Veil.N + 2) ** 3 * 4).fill(-1);
  got = new Float32Array(4);
  constructor(reachOut: number) { this.half = reachOut; this.size = (2 * reachOut) / Veil.N; }
  /** Blade of `area` m² at `p`. */
  lay(p: V3, area: number): void {
    const N = Veil.N, x = Math.floor((p[0] + this.half) / this.size), y = Math.floor(p[1] / this.size), z = Math.floor((p[2] + this.half) / this.size);
    if (x >= 0 && y >= 0 && z >= 0 && x < N && y < N && z < N) this.cells[(z * N + y) * N + x] += area / (this.size * this.size);
  }
  /** Open sky over `p` (0..1) and the way most of it lies (x, y, z): worked out at the grid's corners, once each, and mixed. */
  sky(p: V3): Float32Array {
    // (Asked for every vertex of every plant: plain numbers, nothing made on the way.)
    const N = Veil.N + 2, out = this.got, k = this.known;
    const x = Math.min(N - 2, Math.max(0, (p[0] + this.half) / this.size)), y = Math.min(N - 2, Math.max(0, p[1] / this.size)), z = Math.min(N - 2, Math.max(0, (p[2] + this.half) / this.size));
    const i = Math.floor(x), j = Math.floor(y), l = Math.floor(z), fx = x - i, fy = y - j, fz = z - l;
    out[0] = out[1] = out[2] = out[3] = 0;
    for (let c = 0; c < 8; c++) {
      const a = c & 1, b = (c >> 1) & 1, d = c >> 2, w = (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (d ? fz : 1 - fz);
      if (w < 1e-4) continue;
      const at = (((l + d) * N + j + b) * N + i + a) * 4;
      if (k[at] < 0) this.look(i + a, j + b, l + d, at);
      for (let q = 0; q < 4; q++) out[q] += k[at + q] * w;
    }
    return out;
  }
  private look(cx: number, cy: number, cz: number, to: number): void {
    const N = Veil.N;
    let sum = 0, all = 0, wx = 0, wy = 0.02, wz = 0;
    for (const [dx, dy, dz] of SKY) {
      let past = 0, x = cx + dx * 1.3, y = cy + dy * 1.3, z = cz + dz * 1.3;
      for (let i = 0; i < 16; i++) {
        const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z);
        if (a < 0 || b < 0 || c < 0 || a >= N || b >= N || c >= N) break;
        past += this.cells[(c * N + b) * N + a]; x += dx; y += dy; z += dz;
      }
      const got = dy * Math.exp(-0.95 * past);
      sum += got; all += dy; wx += dx * got; wy += dy * got; wz += dz * got;
    }
    const l = Math.hypot(wx, wy, wz);
    this.known[to] = sum / all; this.known[to + 1] = wx / l; this.known[to + 2] = wy / l; this.known[to + 3] = wz / l;
  }
}
const SKY: V3[] = [[0, 1, 0], ...[[0.72, 6, 0], [0.34, 8, 0.4]].flatMap(([y, n, o]) => Array.from({ length: n }, (_, i): V3 => { const a = ((i + o) / n) * Math.PI * 2, r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r]; }))];

class Weave {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; part: number[] = []; pivot: number[] = []; skin: number[] = []; ao: number[] = []; idx: number[] = [];
  h: number; r: number; veil: Veil;
  // The frond being drawn.
  root: V3 = [0, 0, 0]; chain = 0; kind = 0; tag = 0;
  constructor(h: number, r: number) { this.h = h; this.r = r; this.veil = new Veil(Math.max(h, r) * 1.35); }
  v(p: V3, n: V3, u: number, v: number, s: number, edge: number, shade = 1): number {
    const { h, r } = this, i = this.pos.length / 3;
    this.pos.push(p[0] / r, p[1] / h, p[2] / r);
    const q = unit([n[0] * r, n[1] * h, n[2] * r]);
    this.nor.push(q[0], q[1], q[2]);
    this.uv.push(u, v); this.part.push(this.kind, this.tag);
    this.pivot.push(this.root[0] / r, this.root[1] / h, this.root[2] / r);
    this.skin.push(this.chain, clamp01(s), clamp01(edge), 0);
    const o = this.veil.sky(p), sq = unit([(o[1] + n[0] * 0.2) * r, (o[2] + n[1] * 0.2) * h, (o[3] + n[2] * 0.2) * r]);
    this.ao.push(Math.max(0.1, (0.14 + 0.92 * o[0] ** 0.8) * shade), sq[0], sq[1], sq[2]);
    return i;
  }
  /** A triangle, turned so that its front is the side its normals look to. */
  tri(a: number, b: number, c: number): void {
    const P = (i: number): V3 => [this.pos[i * 3] * this.r, this.pos[i * 3 + 1] * this.h, this.pos[i * 3 + 2] * this.r], pa = P(a);
    const g = cross(add(P(b), pa, -1), add(P(c), pa, -1));
    if (g[0] === 0 && g[1] === 0 && g[2] === 0) return;
    let k = 0; for (const i of [a, b, c]) k += dot(g, [this.nor[i * 3] / this.r, this.nor[i * 3 + 1] / this.h, this.nor[i * 3 + 2] / this.r]);
    if (k < 0) this.idx.push(a, c, b); else this.idx.push(a, b, c);
  }
  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), put = (name: string, a: number[], n: number) => g.setAttribute(name, new THREE.Float32BufferAttribute(a, n));
    put("position", this.pos, 3); put("normal", this.nor, 3); put("uv", this.uv, 2); put("aFloraPart", this.part, 2);
    put("aFloraPivot", this.pivot, 3); put("aFloraSkin", this.skin, 4); put("aFloraAo", this.ao, 4);
    g.setIndex(this.idx);
    return g;
  }
}

interface Pic { sheet: FernSheetId; cell: string; o: FernOutline }
const pic = (sheet: FernSheetId, cell: string): Pic => ({ sheet, cell, o: FERN_OUTLINES[sheet][cell] });
const UP: V3 = [0, 1, 0];

/** How far the picture reaches from its midrib between `u0` and `u1` (its widest there), on the upper (1) or lower (-1) side. */
function reach(o: FernOutline, u0: number, u1: number, side: 1 | -1): number {
  const a = side > 0 ? o.up : o.down, n = a.length - 1;
  let m = 0;
  for (let i = Math.floor(clamp01(u0) * n + 0.01); i <= Math.ceil(clamp01(u1) * n - 0.01); i++) m = Math.max(m, a[i]);
  return m;
}

/**
 * A picture laid as a strip: `at(u)` says where its midrib runs and which way the blade lies there. `cuts` are the
 * places along it with a row of vertices; `fold` gives each row a vertex on the midrib too, so that the blade is cupped.
 */
function strip(
  g: Weave, c: Pic, len: number, cuts: readonly number[], fold: boolean,
  at: (u: number) => { p: V3; n: V3; l: V3; s: number; shade: number }, wide: number, cup: number, flap: number,
): void {
  const cell = FERN_SHEETS[c.sheet].cells[c.cell], u0 = cell.x + FERN_CELL_PAD, v0 = cell.y + cell.h / 2, run = c.o.run;
  const rows: { m: number; a: number; b: number }[] = [];
  for (let i = 0; i < cuts.length; i++) {
    const u = cuts[i], q = at(u), last = i === cuts.length - 1, first = i === 0;
    // The row must hold the widest of the outline on both its sides, or the card would cut the picture.
    const from = first ? u : (cuts[i - 1] + u) / 2, to = last ? u : (cuts[i + 1] + u) / 2;
    const hi = reach(c.o, from, to, 1), lo = reach(c.o, from, to, -1), W = len * wide;
    const drop = (w: number): V3 => add(add(q.p, q.l, w * W), q.n, -cup * Math.abs(w) * W);
    const nA = unit(add(q.n, q.l, cup * 0.9)), nB = unit(add(q.n, q.l, -cup * 0.9)), edge = flap * (0.35 + 0.65 * u);
    const a = g.v(drop(hi), nA, u0 + u * run, v0 + hi * run, q.s, edge, q.shade);
    const b = g.v(drop(-lo), nB, u0 + u * run, v0 - lo * run, q.s, edge, q.shade);
    const m = fold ? g.v(q.p, q.n, u0 + u * run, v0, q.s, edge * 0.8, q.shade * 0.92) : -1;
    rows.push({ m, a, b });
    if (!i) continue;
    const p = rows[i - 1], r = rows[i];
    if (fold) { g.tri(p.m, p.a, r.a); g.tri(p.m, r.a, r.m); g.tri(p.m, r.m, r.b); g.tri(p.m, r.b, p.b); }
    else { g.tri(p.b, p.a, r.a); g.tri(p.b, r.a, r.b); }
  }
}

/** A stalk with `sides` faces (2: a flat band), tapering from `r0` to `r1`. `green`: how far up it stops being brown and scaly. */
function stalk(g: Weave, at: (s: number) => { p: V3; n: V3; b: V3 }, s0: number, s1: number, segs: number, r0: number, r1: number, sides: number, sOf = (s: number) => s): void {
  const kind = g.kind; g.kind = FERN_STALK_KIND;
  let prev: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const s = mix(s0, s1, i / segs), q = at(s), r = mix(r0, r1, i / segs), row: number[] = [];
    for (let k = 0; k < sides; k++) {
      const a = sides === 2 ? k * Math.PI : (k / sides) * Math.PI * 2 + Math.PI / 6;
      const d = unit(add(mixV([0, 0, 0], q.b, Math.cos(a)), q.n, Math.sin(a)));
      row.push(g.v(add(q.p, d, r), sides === 2 ? unit(add(q.n, d, 0.5)) : d, k / sides, sOf(s), sOf(s), 0));
    }
    if (i) for (let k = 0; k < (sides === 2 ? 1 : sides); k++) { const j = (k + 1) % sides; g.tri(prev[k], prev[j], row[j]); g.tri(prev[k], row[j], row[k]); }
    prev = row;
  }
  g.kind = kind;
}

/** A frond still rolled up: a stalk that ends in a coil. */
function crozier(g: Weave, foot: V3, az: number, tall: number, coil: number, thick: number, segs: number, sides: number): void {
  const pts: { p: V3; n: V3; b: V3 }[] = [], out: V3 = [Math.cos(az), 0, Math.sin(az)], b: V3 = [-Math.sin(az), 0, Math.cos(az)], N = 40;
  let p: V3 = [...foot], a = 84 * DEG;
  const stem = tall, roll = coil * 2 * Math.PI * 1.55, total = stem + roll;
  for (let i = 0; i <= N; i++) {
    const d = (i / N) * total, step = total / N, k = d < stem ? 0.35 : 1 / Math.max(coil * (1 - 0.78 * ((d - stem) / roll)), 0.004);
    const t: V3 = [out[0] * Math.cos(a), Math.sin(a), out[2] * Math.cos(a)];
    pts.push({ p, n: unit(cross(t, b)), b });
    p = add(p, t, step); a -= (d < stem ? 0.35 : k) * step;
  }
  const at = (s: number) => pts[Math.min(N, Math.round(s * N))];
  stalk(g, at, 0, 1, segs, thick, thick * 0.55, sides);
}

/** How a leaflet of length `L` leaves a frond: along `d`, lifted a little, its tip hanging, turned toward the light. */
function leafletPath(q: { p: V3; t: V3; n: V3; b: V3 }, sp: FernSpot, L: number, lift: number, sag: number, face: number, s: number, shade: number) {
  const d = unit(add(mixV([0, 0, 0], q.t, Math.cos(sp.turn)), q.b, sp.side * Math.sin(sp.turn)));
  // (It looks to the sky more than its frond does: where a frond stands steep its leaflets lie flatter.)
  const sky = add(UP, d, -dot(UP, d)), want = unit(mixV(q.n, unit(sky), face * clamp01(1.15 - dot(q.n, UP)) * (dot(q.n, UP) > -0.2 ? 1 : 0)));
  const n = unit(add(want, d, -dot(want, d))), l0 = cross(n, d), k = -sp.side;
  const l: V3 = [l0[0] * k, l0[1] * k, l0[2] * k], tilt = (sp.luck - 0.5) * 0.5;
  const n1 = unit(add(n, l0, tilt)), l1 = unit(add(l, n, -tilt * k));
  return (u: number) => {
    const p = add(add(add(q.p, d, L * u * (1 - 0.06 * u)), n, L * lift * u), UP, -L * sag * u * u * (0.75 + 0.5 * sp.luck));
    const bend = Math.atan2(2 * sag * u - lift, 1);
    return { p, n: unit(add(n1, d, Math.sin(bend) * 0.8)), l: l1, s, shade };
  };
}

const LEAF_CUTS: Record<string, readonly number[]> = { quad: [0, 1], three: [0, 0.45, 1], four: [0, 0.3, 0.66, 1], five: [0, 0.2, 0.44, 0.72, 1] };

interface Dress {
  spots: FernSpot[]; tip: { from: number; len: number; cell: string; wide: number }; sheet: FernSheetId; whole: string;
  lift: number; sag: number; face: number; cup: number; flap: number;
  /** Leaflets longer than this share of the longest get a fold and two spans; the others are one flat card. */
  big: number; cuts: readonly number[]; r0: number; r1: number;
}

/** One frond, dressed for `tier`. */
function dress(g: Weave, f: Frond, w: Path, d: Dress, tier: number, q: number): void {
  const at = (s: number) => along(w, s), most = Math.max(...d.spots.map((s) => s.len));
  if (tier === 0) {
    // Broken fronds have lost some leaflets, dead ones more.
    const lose = f.age === DEAD ? 0.24 : f.snap ? 0.14 : 0.012;
    stalk(g, at, 0, 0.955, q > 1 ? 9 : 6, d.r0, d.r1, q > 0 ? 3 : 2);
    const spots = q === 0 ? d.spots.filter((_, i) => i % 4 < 2 || i > d.spots.length * 0.5) : d.spots;
    const tag = g.tag;
    spots.forEach((sp) => {
      if (((sp.luck * 97.31 + f.luck * 13.7) % 1) < lose) return;
      const L = sp.len * f.len * f.wide, here = at(sp.t), big = sp.len > most * d.big;
      g.tag = Math.floor(tag) + 0.9 * ((sp.luck * 7.13 + f.luck) % 1);
      const shade = 0.94 + 0.06 * sp.luck, path = leafletPath(here, sp, L, d.lift, d.sag * (f.age === DEAD ? 2.6 : 1) * (0.7 + 0.6 * f.luck), d.face, sp.t, shade);
      const cuts = q === 0 ? LEAF_CUTS.quad : big ? (q === 3 ? LEAF_CUTS.four : d.cuts) : q === 3 ? LEAF_CUTS.three : LEAF_CUTS.quad;
      strip(g, pic(d.sheet, sp.cell), L, cuts, big && (q === 3 || (q === 2 && sp.len > most * 0.8)), path, sp.wide, big ? d.cup : 0.04, d.flap);
    });
    g.tag = tag;
    const tl = d.tip.len * f.len, last = at(d.tip.from), end = at(1);
    strip(g, pic(d.sheet, d.tip.cell), tl, LEAF_CUTS.quad, false, (u) => { const p = u ? end : last; return { p: u ? add(last.p, unit(add(end.p, last.p, -1)), tl) : p.p, n: p.n, l: p.b, s: d.tip.from, shade: 1 }; }, d.tip.wide, 0.05, d.flap);
    return;
  }
  // The whole frond in one strip. Its rows sit closer where the frond bends most.
  const near = tier === 1, cuts = near ? (q === 0 ? [0.13, 0.45, 0.75, 1] : [0.1, 0.3, 0.48, 0.66, 0.84, 1]) : [0.08, 0.36, 0.68, 1];
  const c = pic(d.sheet, d.whole), droop = d.sag * 0.9 - d.lift, first = cuts[0];
  if (near) stalk(g, at, 0, first + 0.03, 1, d.r0 * 1.25, d.r0, 2);
  strip(g, c, f.len * f.wide, cuts, near, (u) => {
    const here = at(u), n = unit(mixV(here.n, UP, d.face * 0.45 * clamp01(1 - dot(here.n, UP)) * (here.n[1] > -0.2 ? 1 : 0)));
    return { p: here.p, n, l: here.b, s: u, shade: 0.9 };
    // (A dead frond's leaflets hang: from the side and from above it is a narrow thing.)
  }, f.age === DEAD ? 0.6 : 1, droop, d.flap * 0.6);
}

/** Lays a frond's leaflets in the plant's veil. */
function veilFrond(g: Weave, f: Frond, w: Path, d: Dress): void {
  for (const sp of d.spots) {
    const L = sp.len * f.len * f.wide, path = leafletPath(along(w, sp.t), sp, L, d.lift, d.sag, d.face, 0, 1);
    for (const u of [0.12, 0.37, 0.62, 0.87]) g.veil.lay(path(u).p, (L / 4) * L * sp.wide * 1.5 * (1.1 - 0.75 * u));
  }
}

// ---------------------------------------------------------------- plants

interface Plan { fronds: Frond[]; croziers: { foot: V3; az: number; tall: number; coil: number; thick: number }[] }
const GOLD = 2.399963;

function crown(rnd: () => number, n: number, o: {
  len: number; rise: [number, number]; hang: [number, number]; late: number; ring: number; dead: number; coils: number; young: number; roll: number; curl: number; coil: number; spread?: number;
}): Plan {
  const fronds: Frond[] = [], croziers: Plan["croziers"] = [], turn = rnd() * 6.283, lop = rnd() * 6.283, lopBy = 0.1 + 0.16 * rnd();
  for (let i = 0; i < n; i++) {
    // From the youngest in the middle to the oldest at the rim.
    const a = n > 1 ? i / (n - 1) : 0.5, az = turn + i * GOLD + (rnd() - 0.5) * 0.55, luck = rnd(), dead = i >= n - o.dead;
    // A plant leans to where the light is: longer and lower fronds on that side.
    const side = 1 + lopBy * Math.cos(az - lop), grown = a < 0.12 ? 0.62 + 0.2 * rnd() : 0.8 + 0.2 * Math.sin(Math.PI * Math.min(1, a * 0.75 + 0.18));
    const rise = mix(o.rise[0], o.rise[1], a ** 0.85) * DEG + (rnd() - 0.5) * 11 * DEG, hang = mix(o.hang[0], o.hang[1], a) * DEG * (0.82 + 0.4 * rnd());
    fronds.push({
      az, foot: [Math.cos(az) * o.ring * (0.35 + 0.65 * a), 0.02 * rnd() + 0.012, Math.sin(az) * o.ring * (0.35 + 0.65 * a)],
      len: o.len * grown * side * (0.88 + 0.22 * rnd()) * (dead ? 0.8 : 1), rise: dead ? (24 + 26 * rnd()) * DEG : rise / (0.75 + 0.25 * side), hang: dead ? (60 + 25 * rnd()) * DEG : hang,
      late: dead ? 0.7 : o.late * (0.85 + 0.35 * rnd()), curl: (rnd() - 0.5) * o.curl, roll: (rnd() - 0.5) * o.roll,
      snap: !dead && a > 0.35 && rnd() < 0.09 ? 0.42 + 0.3 * rnd() : 0, age: dead ? DEAD : a < o.young ? YOUNG : FRESH, which: i % 2, wide: 0.92 + 0.18 * rnd(), luck,
    });
  }
  for (let i = 0; i < o.coils; i++) { const az = rnd() * 6.283; croziers.push({ foot: [Math.cos(az) * 0.02, 0.01, Math.sin(az) * 0.02], az, tall: o.coil * (0.7 + 0.8 * rnd()), coil: 0.02 + 0.012 * rnd(), thick: 0.0042 }); }
  return { fronds, croziers };
}

function shuttlecock(g: Weave, plan: Plan, dressFor: (f: Frond) => Dress, tier: number, q: number): void {
  const paths = plan.fronds.map(walk);
  plan.fronds.forEach((f, i) => veilFrond(g, f, paths[i], dressFor(f)));
  plan.fronds.forEach((f, i) => {
    g.root = f.foot; g.chain = i; g.tag = f.age * 10 + (i % 8);
    dress(g, f, paths[i], dressFor(f), tier, q);
  });
  if (tier < 2) plan.croziers.forEach((c, i) => {
    g.root = c.foot; g.chain = 20 + i; g.tag = YOUNG * 10;
    crozier(g, c.foot, c.az, c.tall, c.coil, c.thick, tier ? 7 : q > 1 ? 20 : 12, tier ? 2 : 3);
  });
}

function lady(g: Weave, v: number, tier: number, q: number): void {
  const rnd = dice(101 + v * 17), n = [14, 10, 17, 12, 15, 9, 13, 18][v % 8];
  const plan = crown(rnd, n, {
    len: [0.9, 0.8, 0.94, 0.86, 0.98, 0.74, 0.88, 0.92][v % 8], rise: [84, 54], hang: [48, 112], late: 1.75, ring: 0.045, dead: [1, 1, 3, 2, 1, 0, 2, 2][v % 8], coils: [2, 1, 2, 0, 1, 2, 1, 2][v % 8],
    young: 0.2, roll: 0.75, curl: 0.85, coil: 0.16,
  });
  const base = { tip: LADY_TIP, sheet: "lady" as const, lift: 0.16, sag: 0.32, face: 0.2, cup: 0.2, flap: 0.75, big: 0.46, cuts: LEAF_CUTS.three, r0: 0.0042, r1: 0.0009 };
  // (Every other plant is a male fern: coarser leaflets, broader fronds. One plant is one or the other.)
  shuttlecock(g, plan, () => ({ ...base, spots: ladySpots(v % 2), whole: `frond${v % 2}` }), tier, q);
}

function sword(g: Weave, v: number, tier: number, q: number): void {
  const rnd = dice(301 + v * 19), n = [17, 13, 20, 15, 18, 12, 16, 19][v % 8];
  const plan = crown(rnd, n, { len: [0.66, 0.6, 0.7, 0.63][v % 4], rise: [74, 34], hang: [38, 74], late: 1.5, ring: 0.05, dead: 2 + (v % 2), coils: v % 3, young: 0.14, roll: 0.5, curl: 0.5, coil: 0.1 });
  const base = { tip: SWORD_TIP, sheet: "sword" as const, lift: 0.12, sag: 0.2, face: 0.2, cup: 0.12, flap: 0.3, big: 2, cuts: LEAF_CUTS.quad, r0: 0.0038, r1: 0.0012 };
  shuttlecock(g, plan, (f) => ({ ...base, spots: swordSpots(f.which), whole: `frond${f.which}` }), tier, q);
}

function royal(g: Weave, v: number, tier: number, q: number): void {
  const rnd = dice(501 + v * 23), n = [9, 7, 11, 8, 10, 6, 9, 8][v % 8];
  const plan = crown(rnd, n, { len: [1.28, 1.12, 1.34, 1.2][v % 4], rise: [86, 62], hang: [26, 72], late: 1.9, ring: 0.09, dead: v % 2, coils: v % 2, young: 0.12, roll: 0.5, curl: 0.4, coil: 0.3 });
  const base = { tip: ROYAL_TIP, sheet: "royal" as const, lift: 0.14, sag: 0.24, face: 0.35, cup: 0.14, flap: 0.6, big: 0.3, cuts: LEAF_CUTS.four, r0: 0.0062, r1: 0.0018 };
  shuttlecock(g, plan, (f) => ({ ...base, spots: royalSpots(f.which), whole: `frond${f.which}` }), tier, q);
  // Two or three of the inner fronds end in a brown, seed-like spike.
  plan.fronds.slice(1, 3 + (v % 2)).forEach((f, i) => {
    const e = 78 * DEG - i * 0.1, len = f.len * 0.42, az = f.az + 0.5, d: V3 = [Math.cos(az) * Math.cos(e), Math.sin(e), Math.sin(az) * Math.cos(e)];
    const foot = f.foot, top = add(foot, d, f.len * 0.62), b = unit(cross(d, UP)), n = cross(b, d);
    g.root = foot; g.chain = 12 + i; g.tag = i;
    stalk(g, (s) => ({ p: add(foot, d, f.len * 0.62 * s), n, b }), 0, 1, 2, 0.0045, 0.003, tier ? 2 : 3);
    g.kind = FERN_BLADE_KIND + FERN_SHEET_IDS.indexOf("royal");
    for (let k = 0; k < (tier === 2 ? 1 : 2); k++) strip(g, pic("royal", "fertile"), len, tier ? [0, 1] : [0, 0.5, 1], false, (u) => ({ p: add(top, d, len * u), n: k ? b : n, l: k ? n : b, s: 0.62 + 0.38 * u, shade: 1 }), 1, 0, 0.3);
  });
}

function hart(g: Weave, v: number, tier: number, q: number): void {
  const rnd = dice(701 + v * 29), n = [12, 9, 14, 10, 13, 8, 11, 12][v % 8];
  const plan = crown(rnd, n, { len: [0.52, 0.44, 0.56, 0.48][v % 4], rise: [80, 30], hang: [46, 82], late: 1.35, ring: 0.03, dead: 1, coils: v % 2, young: 0.16, roll: 0.6, curl: 0.7, coil: 0.06 });
  const paths = plan.fronds.map(walk);
  plan.fronds.forEach((f, i) => { for (let k = 1; k < 12; k++) for (const e of [-0.03, 0, 0.03]) { const h = along(paths[i], k / 12); g.veil.lay(add(h.p, h.b, e * f.len), (f.len / 12) * f.len * 0.045); } });
  plan.fronds.forEach((f, i) => {
    const w = paths[i];
    g.root = f.foot; g.chain = i; g.tag = f.age * 10 + (i % 8) + 0.9 * f.luck;
    const steps = tier === 0 ? [6, 8, 10, 14][q] : tier === 1 ? (q ? 3 : 2) : 2, cuts = Array.from({ length: steps + 1 }, (_, k) => k / steps);
    // The strap's edges run in waves, one side a little behind the other.
    strip(g, pic("hart", f.which ? "a" : "b"), f.len, cuts, tier < 2, (u) => {
      const here = along(w, u), ripple = tier ? 0 : Math.sin(u * 21 + f.luck * 6) * 0.2 * smooth(0.05, 0.3, u);
      return { p: here.p, n: unit(add(here.n, here.b, ripple)), l: unit(add(here.b, here.n, -ripple)), s: u, shade: 0.98 };
    }, 0.9 * f.wide, -0.2, 0.25);
  });
}

/** How a side branch of bracken hangs: each lies nearly level, so that the blade is a stair of shelves. */
const BRACKEN_HOLD = { lift: 0.12, sag: 0.3, face: 0.72 };

function bracken(g: Weave, v: number, tier: number, q: number): void {
  const rnd = dice(901 + v * 31), n = [3, 2, 3, 4, 2, 3, 3, 2][v % 8], blade = brackenSpots(), sheet = "bracken" as const, { lift, sag, face } = BRACKEN_HOLD;
  // One tall stem, and smaller ones from the same root a hand's breadth or two off.
  const stems = Array.from({ length: n }, (_, i) => {
    const az = rnd() * 6.283, off = i ? 0.2 + 0.4 * rnd() : 0.05 * rnd(), big = i ? 0.6 + 0.32 * rnd() : 0.94 + 0.16 * rnd(), luck = rnd(), dead = i === 3;
    const tall = 0.6 * big * (dead ? 0.4 : 1), foot: V3 = [Math.cos(az + 0.6) * off, 0, Math.sin(az + 0.6) * off], len = 1.06 * big * (0.92 + 0.16 * rnd());
    const lean = (84 - 9 * rnd()) * DEG, stem: V3 = [Math.cos(az) * Math.cos(lean), Math.sin(lean), Math.sin(az) * Math.cos(lean)];
    // The blade goes on from the stem, steep at first, and arches over to a hanging tip.
    const f: Frond = { az, foot: add(foot, stem, tall), len, rise: (dead ? -14 : 66 - 16 * rnd()) * DEG, hang: (dead ? 40 : 78 + 26 * rnd()) * DEG, late: 0.95, curl: (rnd() - 0.5) * 0.7, roll: (rnd() - 0.5) * 0.5, snap: 0, age: dead ? DEAD : i ? YOUNG : FRESH, which: 0, wide: 1, luck };
    return { f, w: walk(f), tall, foot, stem, big, dead, az };
  });
  const branch = (w: Path, len: number, sp: FernSpot, dead: boolean, s: number) => leafletPath(along(w, sp.t), sp, sp.len * len, lift, sag + (dead ? 0.5 : 0), face, s, (tier ? 0.8 : 0.96) + 0.04 * sp.luck);
  for (const { f, w, dead } of stems) for (const sp of blade) {
    const L = sp.len * f.len, path = branch(w, f.len, sp, dead, 0);
    for (const u of [0.12, 0.37, 0.62, 0.87]) for (const e of [-0.3, 0.3]) { const h = path(u), half = L * sp.wide * 1.2 * (1.05 - 0.8 * u); g.veil.lay(add(h.p, h.l, e * half), (L / 4) * half * 1.05); }
  }
  stems.forEach(({ f, w, tall, foot, stem, big, dead, az }, i) => {
    const len = f.len, b0: V3 = [Math.sin(az), 0, -Math.cos(az)], share = tall / (tall + len), at = (s: number) => along(w, s), sOf = (s: number) => share + (1 - share) * s;
    g.root = foot; g.chain = i; g.tag = f.age * 10 + i; const tag = g.tag;
    stalk(g, (s) => ({ p: add(foot, stem, tall * s), n: unit(cross(b0, stem)), b: b0 }), 0, 1, tier === 0 ? 3 : 1, 0.0066 * big, 0.0048 * big, tier === 0 && q > 0 ? 4 : 2, (s) => s * share);
    stalk(g, at, 0, 0.95, tier === 2 ? 2 : tier ? 4 : 8, 0.0048 * big, 0.001, tier ? 2 : 3, sOf);
    for (const [k, sp] of blade.entries()) {
      if (dead && sp.luck < 0.3) continue;
      // (Far off the lower branches stay, and the small ones at the tip are one picture.)
      if (tier === 2 && k > 11) continue;
      const L = sp.len * len, path = branch(w, len, sp, dead, sOf(sp.t));
      const fine = tier === 0 && q > 1 && sp.len > blade[0].len * (q === 3 ? 0.16 : i ? 0.5 : 0.3), most = sp.len > blade[0].len * 0.3;
      g.tag = Math.floor(tag) + 0.9 * sp.luck;
      if (!fine) { strip(g, pic(sheet, "pinna"), L, tier === 0 ? LEAF_CUTS.four : tier === 1 && most ? LEAF_CUTS.three : LEAF_CUTS.quad, tier < 2 && (tier === 0 || most), path, sp.wide * (tier === 2 ? 0.88 : 1), 0.16, 0.6); continue; }
      // Close by, the big side branches are branches: a thin stalk with leaflets of their own.
      const twig = (u: number) => { const h = path(u); return { p: h.p, n: h.n, b: h.l, t: unit(cross(h.l, h.n)) }; };
      stalk(g, twig, 0, 0.9, 3, 0.0022 * big, 0.0007, 2, () => sOf(sp.t));
      const side = -sp.side;
      for (const lf of brackenLeaflets(15)) {
        const u = lf.t, h = path(u), t = unit(add(path(Math.min(1, u + 0.03)).p, path(Math.max(0, u - 0.03)).p, -1)), b: V3 = [h.l[0] * side, h.l[1] * side, h.l[2] * side], l2 = lf.len * L;
        strip(g, pic(sheet, lf.cell), l2, lf.len > 0.13 ? LEAF_CUTS.three : LEAF_CUTS.quad, false, leafletPath({ p: h.p, t, n: h.n, b }, { ...lf, luck: (lf.luck + sp.luck) % 1 }, l2, 0.1, 0.3, 0.25, sOf(sp.t), 0.97), lf.wide * sp.wide, 0.1, 0.7);
      }
      const e = path(LEAFLET_TIP.from), z = path(1);
      strip(g, pic(sheet, LEAFLET_TIP.cell), LEAFLET_TIP.len * L, LEAF_CUTS.quad, false, (u) => (u ? { ...z } : e), LEAFLET_TIP.wide, 0.05, 0.7);
    }
    g.tag = tag;
    if (tier === 2) { strip(g, pic(sheet, "pinna"), len * 0.52, LEAF_CUTS.quad, false, (u) => { const h = at(0.48 + 0.52 * u); return { p: h.p, n: h.n, l: h.b, s: sOf(0.48 + 0.52 * u), shade: 0.92 }; }, 0.84, 0.1, 0.5); return; }
    const from = at(BRACKEN_TIP.from), to = at(1);
    strip(g, pic(sheet, BRACKEN_TIP.cell), BRACKEN_TIP.len * len, LEAF_CUTS.quad, false, (u) => { const h = u ? to : from; return { p: h.p, n: h.n, l: h.b, s: sOf(u ? 1 : BRACKEN_TIP.from), shade: 1 }; }, BRACKEN_TIP.wide, 0.05, 0.7);
  });
}

const PLANTS: Record<FernSheetId, (g: Weave, v: number, tier: number, q: number) => void> = { lady, bracken, sword, royal, hart };

/** One of a fern species' standing plants. `form` is the rosette form; `tier` 0 leaflets, 1 frond strips, 2 far strips. */
export function makeFernGeometry(form: number, variant: number, tier: 0 | 1 | 2, quality: FloraQualityTier): THREE.BufferGeometry {
  const f = FERN_FORMS[form], g = new Weave(f.h, f.r);
  g.kind = FERN_BLADE_KIND + FERN_SHEET_IDS.indexOf(f.sheet);
  PLANTS[f.sheet](g, variant, tier, { low: 0, medium: 1, high: 2, hero: 3 }[quality]);
  return g.done();
}
