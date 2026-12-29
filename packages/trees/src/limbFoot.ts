// The foot of a limb: where its tube leaves thicker wood, its first rings are laid on that wood's own surface and rise
// off it in a hollow curve, so the two read as one piece of wood. (A swelling round the limb's own axis, which it was,
// fits only the side of a long straight stem: where a trunk ends in its limbs, or two leave it together, it stood out
// of the trunk as a lump.) The realistic look's: the drawn looks keep that swelling (geometry.ts `tierShapesOf`).
// Plain arithmetic, no `three`: runs in workers and on the page alike.

import { LINE_STRIDE, type WoodLines } from "./geometry.ts";
import { barkGrain, type FootHold, GRAIN_FULL } from "./joinedForks.ts";
import type { GrownTree, Skeleton } from "./tree.ts";

/** A Cambium limb at least this thick (m) stands on a foot, a thinner one on a collar. */
export const FITTED_FROM = 0.03;

/** The hollow between a limb and the wood it leaves: how far its two ends lie from where the two surfaces would cross, in the limb's radii, where they meet at a right angle. */
const HOLLOW = 0.8;
/** The most of that, in the crotch, where the two part slowly; and how it falls off where one runs out of the other: slowly, so a slight bend is spread over a long sweep. */
const HOLLOW_MOST = 1.4;
const HOLLOW_SLIGHT = 0.3;
/** How much more of it there is under a limb, for how little the two part there: a limb's weight is carried on a long haunch. */
const HAUNCH = 1.8;
/** How much farther up a limb one side of its foot may lie than the next, by where the two come out of the wood (times the limb's radius); and how far apart they are brought where it is more. */
const BESIDE_MOST = 2.2;
const BESIDE = 0.6;
/** Where along that curve its rings lie: 1 on the wood the limb leaves, 0 on the limb. A thinner limb's (under `FINE_FOOT` m) are fewer. */
const RINGS = [1, 0.8, 0.62, 0.45, 0.28, 0];
const RINGS_FINE = [1, 0.66, 0.33, 0];
const FINE_FOOT = 0.06;

/**
 * How far out of its round form a stem is drawn (geometry.ts: the ribs under its limbs, and the buttresses at its foot):
 * by the angle round it and how high its middle is; and how much that changes with the one and the other.
 */
export type StemSwell = (theta: number, y: number) => readonly [out: number, byAngle: number, byHeight: number];

/** How many numbers `WoodAround` keeps of a piece. */
const PIECE = 11;

/** Drawn wood as rounded cones, end to end: how far a point is from its surface (under 0 inside it), and which way that surface faces there. */
export class WoodAround {
  /** A piece's start (3), the way to its end (3), one over its length squared, its radius there and how much that changes, and how fast its ends say it does (2: what the wood is shaded by, from ring to ring). */
  private readonly pieces: number[] = [];
  /** The pieces of a stem that is drawn wider than round, and how; and over the dome a stem ends in, how round that is there at either end (1: not yet closing). */
  private readonly swells: ([StemSwell, number, number] | undefined)[] = [];
  /** Which tube each piece is of; and of each tube, how far off its middle line is (squared) where `distance` is asked, and which of its pieces is nearest there. */
  private readonly tubes: number[] = [];
  private readonly off: number[] = [];
  private readonly nearest: number[] = [];
  /** How near wood's flat sides, as drawn, lie to its middle, as a share of its radius: a foot is laid on those, or its edge would stand off them. */
  private readonly flat: (r: number, widened: boolean) => number;

  constructor(flat: (r: number, widened: boolean) => number = () => 1) {
    this.flat = flat;
  }

  /** Which way the surface faces where `distance` was last asked, the middle of that wood there, and its radius. */
  readonly facing = [0, 1, 0];
  readonly middle = [0, 0, 0];
  radius = 0;

  get empty(): boolean {
    return this.pieces.length === 0;
  }

  /** Adds a line's pieces, from its end back or from its start on, as far as `reach` of it; what is left of that. `swell`: how that wood is drawn wider, `closing` its radius where it begins to close, `tube` which tube it is of (`tube()`): without one each piece is one of its own, as over a dome, which closes too fast to go by its middle line. */
  add(line: Float64Array, reach: number, fromEnd = false, swell?: StemSwell, closing = 0, tube?: number): number {
    const n = line.length / LINE_STRIDE;
    for (let q = 1; q < n && reach > 0; q++) {
      const o = (fromEnd ? n - 1 - q : q - 1) * LINE_STRIDE;
      const dx = line[o + LINE_STRIDE] - line[o];
      const dy = line[o + LINE_STRIDE + 1] - line[o + 1];
      const dz = line[o + LINE_STRIDE + 2] - line[o + 2];
      const l2 = dx * dx + dy * dy + dz * dz;
      if (l2 < 1e-12) continue;
      const [r0, r1] = [line[o + 6], line[o + LINE_STRIDE + 6]];
      const flat = this.flat(Math.max(r0, r1), swell !== undefined);
      this.pieces.push(line[o], line[o + 1], line[o + 2], dx, dy, dz, 1 / l2, r0 * flat, (r1 - r0) * flat, line[o + 7], line[o + LINE_STRIDE + 7]);
      this.swells.push(swell && [swell, closing ? Math.min(1, r0 / closing) : 1, closing ? Math.min(1, r1 / closing) : 1]);
      this.tubes.push(tube ?? this.tube());
      reach -= Math.sqrt(l2);
    }
    return reach;
  }

  /** Begins a tube: wood that runs on from piece to piece. */
  tube(): number {
    this.nearest.push(0);
    return this.off.push(Infinity) - 1;
  }

  distance(x: number, y: number, z: number): number {
    const P = this.pieces;
    let best = Infinity;
    let bx = 0;
    let by = 1;
    let bz = 0;
    let wide: readonly [number, number, number] | undefined;
    let narrows = 0;
    let along = 0;
    // (Of each tube the piece whose middle is nearest: its surface is that piece's there. A stem widens from piece to piece
    // under its limbs, and the round end of the wider one, next to it, stood out of it and faced another way.)
    const { tubes, off, nearest } = this;
    off.fill(Infinity);
    for (let o = 0, k = 0; o < P.length; o += PIECE, k++) {
      const px = x - P[o], py = y - P[o + 1], pz = z - P[o + 2];
      const t = Math.min(1, Math.max(0, (px * P[o + 3] + py * P[o + 4] + pz * P[o + 5]) * P[o + 6]));
      const l2 = (px - t * P[o + 3]) ** 2 + (py - t * P[o + 4]) ** 2 + (pz - t * P[o + 5]) ** 2;
      if (l2 < off[tubes[k]]) (off[tubes[k]] = l2), (nearest[tubes[k]] = k);
    }
    for (let tube = 0; tube < off.length; tube++) {
      if (off[tube] === Infinity) continue;
      const k = nearest[tube], o = k * PIECE;
      const px = x - P[o];
      const py = y - P[o + 1];
      const pz = z - P[o + 2];
      const t = Math.min(1, Math.max(0, (px * P[o + 3] + py * P[o + 4] + pz * P[o + 5]) * P[o + 6]));
      const qx = px - t * P[o + 3];
      const qy = py - t * P[o + 4];
      const qz = pz - t * P[o + 5];
      let d = Math.sqrt(qx * qx + qy * qy + qz * qz) - P[o + 7] - t * P[o + 8];
      let r = P[o + 7] + t * P[o + 8];
      let out: typeof wide;
      const swell = this.swells[k];
      if (swell) {
        // (As it is drawn: straight from the ring at the one end to the ring at the other, and so is the way it faces. Its
        // surface runs aslant where it widens: as far off that as it is out from it, less by the slant.)
        const theta = Math.atan2(qz, qx), [out0, angle0, height0] = swell[0](theta, P[o + 1]), [out1, angle1, height1] = swell[0](theta, P[o + 1] + P[o + 4]);
        const [s0, s1] = [(1 - t) * swell[1], t * swell[2]], more = s0 * out0 + s1 * out1;
        const a = (s0 * angle0 + s1 * angle1) / Math.max(0.5 * r, Math.hypot(qx, qz)), h = (swell[2] * out1 - swell[1] * out0) * Math.sqrt(P[o + 6]);
        d = (d - more) / Math.sqrt(1 + a * a + h * h);
        r += more;
        out = [a, s0 * height0 + s1 * height1, 1];
      }
      if (d < best) {
        best = d;
        bx = qx;
        by = qy;
        bz = qz;
        this.radius = r;
        wide = out;
        narrows = (P[o + 9] + t * (P[o + 10] - P[o + 9])) * Math.sqrt(P[o + 6]);
        along = o;
      }
    }
    this.middle[0] = x - bx;
    this.middle[1] = y - by;
    this.middle[2] = z - bz;
    const l = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
    this.facing[0] = bx / l;
    this.facing[1] = by / l;
    this.facing[2] = bz / l;
    if (narrows) {
      for (let k = 0; k < 3; k++) this.facing[k] -= narrows * P[along + 3 + k];
      const n = Math.hypot(this.facing[0], this.facing[1], this.facing[2]) || 1;
      for (let k = 0; k < 3; k++) this.facing[k] /= n;
    }
    if (wide) {
      const [a, h] = wide, flat = Math.hypot(bx, bz) || 1;
      const [x, y, z] = [this.facing[0] + (a * bz) / flat, this.facing[1] - h, this.facing[2] - (a * bx) / flat], n = Math.hypot(x, y, z) || 1;
      this.facing[0] = x / n;
      this.facing[1] = y / n;
      this.facing[2] = z / n;
    }
    return best;
  }
}

/**
 * The wood limb `j` leaves: its parent's tube, as far as `reach` either way from where it leaves it, and the limbs that
 * leave that tube there and are thicker than it (or as thick and before it): each limb's foot lies over those laid before it.
 */
export function woodAround(sk: Skeleton, wood: WoodLines, kids: readonly number[][], j: number, reach: number, flat?: (r: number, widened: boolean) => number, swellOf?: (node: number) => StemSwell | undefined): WoodAround {
  const around = new WoodAround(flat);
  const p = sk.parent[j];
  const beside = (q: number) => {
    for (const k of kids[q]) {
      if (k === j || k === wood.main[q] || !wood.line[k] || !(sk.radius[k] > sk.radius[j] || (sk.radius[k] === sk.radius[j] && k < j))) continue;
      const tube = around.tube();
      let left = reach;
      for (let i = k; i >= 0 && wood.line[i] && left > 0; i = wood.main[i]) left = around.add(wood.line[i]!, left, false, undefined, 0, tube);
    }
  };
  beside(p);
  const own = around.tube();
  const tip = wood.tips?.get(p);
  if (tip) around.add(tip, reach, false, swellOf?.(p), wood.line[p]?.at(6 - LINE_STRIDE));
  for (let q = p, left = reach, tube = own; wood.line[q] && left > 0; q = sk.parent[q]) {
    left = around.add(wood.line[q]!, left, true, swellOf?.(q), 0, tube);
    if (left > 0 && sk.parent[q] >= 0) beside(sk.parent[q]);
    if (sk.parent[q] >= 0 && wood.main[sk.parent[q]] !== q) tube = around.tube();
  }
  for (let q = wood.main[p], left = reach; q >= 0 && wood.line[q] && left > 0; q = wood.main[q]) {
    left = around.add(wood.line[q]!, left, false, swellOf?.(q), 0, own);
    if (left > 0) beside(q);
  }
  return around;
}

/** A place on a tube's centre line. */
export interface Station {
  c: number[];
  d: number[];
  r: number;
  along: number;
}

/**
 * A ring of a limb's foot: for each of its points, the middle of the wood it is on (3; the limb's, and down over the foot
 * more and more the wood's it leaves, so that where a tree is drawn thicker or wider than it was grown the foot goes with
 * both), which way the limb runs (3), its ring's first direction (3), how far along; out from there to the surface, the way
 * (3), how far, and which way that faces (3); and how its bark is laid (`aWood`'s last number).
 */
export interface FootRing {
  sides: number;
  /** `FOOT_STRIDE` numbers to a point. */
  at: Float64Array;
}
export const FOOT_STRIDE = 18;

export interface LimbFoot {
  rings: FootRing[];
  /** The first of the tube's own rings to go on from the foot: which of the path's, and how far along. */
  from: number;
  along: number;
  /** That ring's first direction, carried along the tube from its start. */
  u: number[];
}

/** How far a thick stem's bark, drawn in relief, may lie under its surface (m; engine.ts `dispAmp`): a foot's edge goes on under that. */
const relief = (r: number) => 0.5 * Math.min(0.095 * r, 0.052) * Math.min(1, Math.max(0, (r - 0.12) / 0.2));

/**
 * A limb's foot on the wood round it (`around`): its rings, from under that wood's surface up onto the limb, or
 * undefined where the limb has no room to come clear of that wood before `path` ends. `grain`: the code of the way
 * that wood's bark runs (`barkGrain`): the foot wears it, and it fades into the limb's own.
 */
export function limbFoot(around: WoodAround, path: readonly Station[], sides: number, grain: number): LimbFoot | undefined {
  const n = path.length;
  if (n < 2 || around.empty) return undefined;
  const S = new Float64Array(n);
  // (The tube's own first directions, as its rings will carry them, from any square to its start on.)
  const U: number[][] = [];
  let u = Math.abs(path[0].d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  for (let k = 0; k < n; k++) {
    S[k] = k ? S[k - 1] + Math.hypot(path[k].c[0] - path[k - 1].c[0], path[k].c[1] - path[k - 1].c[1], path[k].c[2] - path[k - 1].c[2]) : 0;
    const { d } = path[k];
    const f = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
    u = [u[0] - f * d[0], u[1] - f * d[1], u[2] - f * d[2]];
    const l = Math.hypot(u[0], u[1], u[2]) || 1;
    U.push((u = [u[0] / l, u[1] / l, u[2] / l]));
  }
  const end = S[n - 1];
  // The point `out` off the limb's surface on its side (`cs`, `sn`) at station `s`, and the limb's own numbers there.
  const Q = [0, 0, 0];
  const e = [0, 0, 0];
  const c = [0, 0, 0];
  const d = [0, 0, 0];
  const uh = [0, 0, 0];
  let r = 0;
  let along = 0;
  const point = (s: number, cs: number, sn: number, out: number) => {
    let k = 1;
    while (k < n - 1 && S[k] < s) k++;
    const a = path[k - 1];
    const b = path[k];
    const f = Math.min(1, Math.max(0, (s - S[k - 1]) / Math.max(1e-9, S[k] - S[k - 1])));
    for (let x = 0; x < 3; x++) {
      c[x] = a.c[x] + (b.c[x] - a.c[x]) * f;
      d[x] = a.d[x] + (b.d[x] - a.d[x]) * f;
      uh[x] = U[k - 1][x] + (U[k][x] - U[k - 1][x]) * f;
    }
    r = a.r + (b.r - a.r) * f;
    along = a.along + (b.along - a.along) * f;
    const dl = Math.hypot(d[0], d[1], d[2]) || 1;
    for (let x = 0; x < 3; x++) d[x] /= dl;
    const g = uh[0] * d[0] + uh[1] * d[1] + uh[2] * d[2];
    for (let x = 0; x < 3; x++) uh[x] -= g * d[x];
    const ul = Math.hypot(uh[0], uh[1], uh[2]) || 1;
    for (let x = 0; x < 3; x++) uh[x] /= ul;
    e[0] = uh[0] * cs + (d[1] * uh[2] - d[2] * uh[1]) * sn;
    e[1] = uh[1] * cs + (d[2] * uh[0] - d[0] * uh[2]) * sn;
    e[2] = uh[2] * cs + (d[0] * uh[1] - d[1] * uh[0]) * sn;
    for (let x = 0; x < 3; x++) Q[x] = c[x] + e[x] * (r + out);
  };
  const N = around.facing;
  // Where each side of the limb comes out of the wood round it, and how far its hollow reaches there: by the angle the two surfaces meet at, as an arc's of one radius does.
  const comes = new Float64Array(sides);
  const steep = new Float64Array(sides);
  const lean = new Float64Array(sides);
  const wide = new Float64Array(sides);
  const thick = path[0].r;
  for (let m = 0; m < sides; m++) {
    const cs = Math.cos((m / sides) * 2 * Math.PI);
    const sn = Math.sin((m / sides) * 2 * Math.PI);
    // (On by what is left of that wood over it, and by a step at least where it runs along just under its surface; then back to where it came through.)
    let s = 0;
    let under = 0;
    point(0, cs, sn, 0);
    let f = around.distance(Q[0], Q[1], Q[2]);
    while (f < -0.001) {
      under = s;
      s += Math.max(-f, 0.12 * thick);
      if (s >= end) return undefined;
      point(s, cs, sn, 0);
      f = around.distance(Q[0], Q[1], Q[2]);
    }
    for (let q = 0; q < 12 && f > 0.001 && s > 0; q++) {
      const half = 0.5 * (under + s);
      point(half, cs, sn, 0);
      const at = around.distance(Q[0], Q[1], Q[2]);
      if (at < 0) under = half;
      else [s, f] = [half, at];
    }
    point(s, cs, sn, 0);
    around.distance(Q[0], Q[1], Q[2]);
    comes[m] = s;
    steep[m] = Math.max(0.25, N[0] * d[0] + N[1] * d[1] + N[2] * d[2]);
    lean[m] = N[0] * e[0] + N[1] * e[1] + N[2] * e[2];
    const half = Math.sqrt(Math.max(0, 1 - lean[m]) / Math.max(0.02, 1 + lean[m]));
    wide[m] = HOLLOW * r * (half < 1 ? half ** HOLLOW_SLIGHT * (HAUNCH + (1 - HAUNCH) * half) : Math.min(HOLLOW_MOST, half));
  }
  for (let pass = 0; pass < 2; pass++) {
    const was = wide.slice();
    for (let m = 0; m < sides; m++) wide[m] = 0.5 * was[m] + 0.25 * (was[(m + 1) % sides] + was[(m + sides - 1) % sides]);
  }
  // (How far off either surface its middle lies: next to nothing where the one runs out of the other.)
  for (let m = 0; m < sides; m++) wide[m] *= Math.sqrt(Math.max(0, 1 - lean[m] * lean[m]));
  const rings: FootRing[] = [];
  // (`t`: how far down the foot it is, 1 on the wood the limb leaves: as thick as the one and the other, square under its surface.)
  const put = (ring: FootRing, m: number, qx: number, qy: number, qz: number, nx: number, ny: number, nz: number, t: number, bark: number) => {
    const l = r + t * (around.radius - r);
    const nl = Math.hypot(nx, ny, nz) || 1;
    const [x, y, z] = [nx / nl, ny / nl, nz / nl];
    ring.at.set([qx - l * x, qy - l * y, qz - l * z, d[0], d[1], d[2], uh[0], uh[1], uh[2], along, x, y, z, l, x, y, z, bark], m * FOOT_STRIDE);
  };
  const last = new Float64Array(sides);
  const went = new Float64Array(sides);
  const follows = new Uint8Array(sides);
  /** Where the side `m` of the ring at `t` lies (into `Q`): so far off that wood, and on it where it would stand farther off. */
  const lay = (m: number, t: number): number => {
    const s = Math.min(end, Math.max(0, comes[m] + went[m]));
    point(s, Math.cos((m / sides) * 2 * Math.PI), Math.sin((m / sides) * 2 * Math.PI), wide[m] * t * t);
    for (let q = 0; q < 4; q++) {
      const f = around.distance(Q[0], Q[1], Q[2]) - wide[m] * (1 - t) * (1 - t);
      if (f <= 0.001) break;
      for (let x = 0; x < 3; x++) Q[x] -= f * N[x];
    }
    return s;
  };
  const where = thick < FINE_FOOT ? RINGS_FINE : RINGS;
  for (const t of where) {
    const ring: FootRing = { sides, at: new Float64Array(sides * FOOT_STRIDE) };
    const under: FootRing | undefined = t === 1 ? { sides, at: new Float64Array(sides * FOOT_STRIDE) } : undefined;
    for (let m = 0; m < sides; m++) {
      const cs = Math.cos((m / sides) * 2 * Math.PI);
      const sn = Math.sin((m / sides) * 2 * Math.PI);
      const out = wide[m] * t * t;
      const off = wide[m] * (1 - t) * (1 - t);
      // (Where on the limb's way it lies so far off that wood: between the last place found too far in and the last too far out, once there are both.)
      let s = Math.max(0, comes[m] + (off - lean[m] * out) / steep[m]);
      let f = 0;
      let low = -1;
      let high = Infinity;
      let nearest = [Infinity, 0];
      for (let q = 0; q < 20; q++) {
        if (s > end) return undefined;
        point(s, cs, sn, out);
        f = around.distance(Q[0], Q[1], Q[2]) - off;
        if (Math.abs(f) < nearest[0]) nearest = [Math.abs(f), s];
        if (Math.abs(f) < 0.001 || (s === 0 && f > 0)) break;
        if (f < 0) low = s;
        else high = s;
        const to = Math.max(0, s - (0.9 * f) / steep[m]);
        s = low >= 0 && high < Infinity && (to <= Math.min(low, high) || to >= Math.max(low, high)) ? 0.5 * (low + high) : to;
      }
      went[m] = (Math.abs(f) > nearest[0] ? nearest[1] : s) - comes[m];
    }
    // (In the narrow place between two limbs one side can lie well up that wood and the next far down it, and the strip
    // from the one to the other stood out in the air as a spike: there the lower follows the higher, and so on round.)
    for (let pass = 0; pass < 2; pass++) for (let q = 0; q < 2 * sides; q++) {
      const m = (pass ? 2 * sides - 1 - q : q) % sides, beside = (pass ? m + 1 : m + sides - 1) % sides;
      // (Not past where the other lies: a side that comes out of that wood later is up there already, and lifted on from there it stood beside the limb as a stub.)
      const most = comes[beside] + went[beside] - comes[m];
      if (went[beside] - went[m] > (follows[m] || follows[beside] ? BESIDE : BESIDE_MOST) * thick && most > went[m]) {
        went[m] = Math.min(most, went[beside] - BESIDE * thick);
        follows[m] = 1;
      }
    }
    for (let m = 0; m < sides; m++) {
      const own = Math.min(1, t / 0.28);
      const bark = -(grain + GRAIN_FULL * own * own * (3 - 2 * own));
      const s = lay(m, t);
      if (t === 0) last[m] = s;
      // (It faces as that wood does till it is well off it: its edge comes out of the other's flat sides a little way up, and would be seen there as a line.)
      const share = Math.min(1, t / 0.8);
      const facing = share * share * (3 - 2 * share);
      const nx = (1 - facing) * e[0] + facing * N[0];
      const ny = (1 - facing) * e[1] + facing * N[1];
      const nz = (1 - facing) * e[2] + facing * N[2];
      if (under) {
        // (Its edge goes on under that wood's surface, which as drawn is flat between its own corners.)
        const deep = 0.2 * wide[m] + 0.08 * r + 0.004 + relief(around.radius);
        const g = lean[m];
        put(under, m, Q[0] + 0.1 * wide[m] * (e[0] - g * N[0]) - deep * N[0], Q[1] + 0.1 * wide[m] * (e[1] - g * N[1]) - deep * N[1], Q[2] + 0.1 * wide[m] * (e[2] - g * N[2]) - deep * N[2], nx, ny, nz, 1, bark);
      }
      put(ring, m, Q[0], Q[1], Q[2], nx, ny, nz, t, bark);
    }
    if (under) rings.push(under);
    rings.push(ring);
  }
  // (How far along: on down over the foot by how far its surface runs.)
  const reaches = (ring: FootRing, o: number, x: number) => ring.at[o + x] + ring.at[o + 10 + x] * ring.at[o + 13];
  for (let q = rings.length - 2; q >= 0; q--) {
    for (let m = 0, o = 0; m < sides; m++, o += FOOT_STRIDE) {
      const [a, b] = [rings[q], rings[q + 1]];
      a.at[o + 9] = b.at[o + 9] - Math.hypot(reaches(a, o, 0) - reaches(b, o, 0), reaches(a, o, 1) - reaches(b, o, 1), reaches(a, o, 2) - reaches(b, o, 2));
    }
  }
  // On from the foot: the tube's own rings, each held back on the sides where the foot has not yet come so far.
  const farthest = Math.max(...last);
  let from = 0;
  while (from < n && S[from] < farthest + 0.02 * thick) from++;
  if (from >= n) return undefined;
  const nearest = Math.min(...last);
  for (let k = 0; k < from; k++) {
    if (S[k] <= nearest + 0.25 * thick || (k > 0 && S[k] - S[k - 1] < 1e-6)) continue;
    const ring: FootRing = { sides, at: new Float64Array(sides * FOOT_STRIDE) };
    for (let m = 0; m < sides; m++) {
      point(Math.max(S[k], last[m]), Math.cos((m / sides) * 2 * Math.PI), Math.sin((m / sides) * 2 * Math.PI), 0);
      put(ring, m, Q[0], Q[1], Q[2], e[0], e[1], e[2], 0, 1);
    }
    rings.push(ring);
  }
  return { rings, from, along: path[from].along, u: U[from] };
}

/** A tree's limbs' feet, by the limb's first node; and the lengths of its wood they lie on, which its shared forks leave them (joinedForks.ts). */
export interface LimbFeet {
  of: Map<number, LimbFoot>;
  held: Map<number, FootHold>;
}

/** The feet of a tree's live limbs from `FITTED_FROM` on, `wood` its drawn lines, `sidesOf` how many sides a tube so thick has, `most` the most a foot may have, `swellOf` how a stem is drawn wider at a node of it. */
export function limbFeet(tree: GrownTree, wood: WoodLines, sidesOf: (r: number, widened: boolean) => number, most: number, swellOf?: (node: number) => StemSwell | undefined): LimbFeet {
  const sk = tree.skeleton;
  const feet: LimbFeet = { of: new Map(), held: new Map() };
  const live = (i: number) => tree.nodeState?.[i] !== 2;
  const limbs: number[] = [];
  const kids: number[][] = Array.from({ length: sk.count }, () => []);
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || !live(i)) continue;
    kids[p].push(i);
    if (sk.radius[i] >= FITTED_FROM && wood.line[i] && wood.main[p] !== i) limbs.push(i);
  }
  const flat = (r: number, widened: boolean) => Math.cos(Math.PI / sidesOf(r, widened));
  /**
   * The foot of limb `j` if it comes clear of the wood round it within so many of the two's radii; `sure`, only where it
   * does so before the wood it was laid on ends, past which it would lie over the end of wood that in truth goes on.
   */
  const footOf = (j: number, far: number, sure = false): boolean => {
    const p = sk.parent[j];
    const path: Station[] = [];
    const pieces: [number, number][] = [];
    let run = 0;
    for (let i = j; i >= 0 && wood.line[i] && live(i) && run < far * (4 * sk.radius[p] + 8 * sk.radius[j]); i = wood.main[i]) {
      const l = wood.line[i]!;
      const from = run;
      for (let o = i === j ? 0 : LINE_STRIDE; o < l.length; o += LINE_STRIDE) {
        const was = path[path.length - 1];
        if (was) run += Math.hypot(l[o] - was.c[0], l[o + 1] - was.c[1], l[o + 2] - was.c[2]);
        path.push({ c: [l[o], l[o + 1], l[o + 2]], d: [l[o + 3], l[o + 4], l[o + 5]], r: l[o + 6], along: l[o + 8] });
      }
      pieces.push([i, from]);
    }
    // (Its bark leaves the way the wood under it runs.)
    const under = wood.line[p];
    const o = under ? under.length - LINE_STRIDE : 0;
    const grain = under ? barkGrain(under[o + 3], under[o + 4], under[o + 5]) : barkGrain(0, 1, 0);
    const reach = far * (2.5 * sk.radius[p] + 5 * sk.radius[j]);
    const foot = limbFoot(woodAround(sk, wood, kids, j, reach, flat, swellOf), path, Math.min(most, sidesOf(1.8 * sk.radius[j], false) + 2), grain);
    if (!foot) return false;
    let to = 0;
    for (let k = 1; k <= foot.from; k++) to += Math.hypot(path[k].c[0] - path[k - 1].c[0], path[k].c[1] - path[k - 1].c[1], path[k].c[2] - path[k - 1].c[2]);
    if (sure && to > reach) return false;
    feet.of.set(j, foot);
    for (const [i, from] of pieces) if (from < to) feet.held.set(i, { limb: j, to: to - from });
    return true;
  };
  // (One that leaves nearly the way that wood goes on runs in it for long.)
  for (const j of limbs) footOf(j, 1, true) || footOf(j, 2.5) || footOf(j, 1);
  return feet;
}
