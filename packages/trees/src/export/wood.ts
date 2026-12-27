// A baked tree's wood as an ordinary mesh: the near wood the engine draws (geometry.ts `woodPieces`), its points worked
// out, thinned to a number of triangles, and its bark laid in plain picture coordinates. The engine lays bark pixel by
// pixel from each point's place round and along the wood; a file has one place in the picture to a vertex, so here the
// picture goes a whole number of times round each piece of wood and runs along it at the same scale.

import { type TierShape, woodPieces } from "../geometry.ts";
import { type Pixels } from "../mips.ts";
import { type BarkSet, type ScanLook } from "../scans.ts";
import { type GrownTree } from "../tree.ts";
import { hash01 } from "../variants.ts";
import { type GlbPrimitive } from "./glb.ts";
import { simplify } from "./simplify.ts";
import { type TreeWind } from "./wind.ts";

/** The near wood, every twig a tube of three sides: ribbons turned to the eye are the engine's alone. */
const SHAPE: TierShape = { dabsPerClump: 0, dabSize: 1, gather: 0, woodFrom: 0, sides: [18, 3], turn: 10, rings: [6, 2], twig: { sides: 3, rings: 1, turn: 35 }, round: true, fitted: true };
const TAU = Math.PI * 2;
/** A piece of wood thinner than this share of where its bark was last fitted has it fitted anew. */
const REFIT = 0.35;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / Math.max(1e-9, b - a)));
  return t * t * (3 - 2 * t);
};

export interface WoodStyle {
  look: ScanLook;
  bark: BarkSet;
  /** The bark further up, where it has one. */
  upper?: BarkSet;
  /** Slender wood's colour over each bark's (linear, 0..1): all of it up to a radius of `from` (m), none by `to` (scans.ts `twigOf`). */
  twig: { from: number; to: number; lower: [number, number, number]; upper: [number, number, number] };
  /** Dead stubs' colour over the bark's. */
  dead: [number, number, number];
}

/** The wood's points, before its bark is laid. */
export interface WoodPoints {
  position: Float32Array;
  normal: Float32Array;
  /** Its triangles as the engine has them, and those that are left when what cannot be seen from beside it goes. */
  index: Uint32Array;
  close: Uint32Array;
  /** Each point's centre on the wood, the way the wood runs there and the first direction round it; the wood's radius. */
  centre: Float32Array;
  axis: Float32Array;
  frame: Float32Array;
  radius: Float32Array;
  /** How far along the wood from the ground (m), the radius its bark is laid round, and its node. */
  along: Float32Array;
  barkRadius: Float32Array;
  node: Int32Array;
  dead: Uint8Array;
  /** Which piece of wood each point is on (-1: in a fork's own surface, or on a limb's foot), and how many there are. */
  piece: Int32Array;
  pieces: number;
  /** 1 on a limb's foot, and on the wood where its edge goes under it: the two are fitted to each other to the centimetre. */
  fitted: Uint8Array;
}

class Sets {
  private readonly up: Int32Array;
  constructor(n: number) {
    this.up = Int32Array.from({ length: n }, (_, i) => i);
  }
  of(i: number): number {
    while (this.up[i] !== i) i = this.up[i] = this.up[this.up[i]];
    return i;
  }
  join(a: number, b: number): void {
    this.up[this.of(a)] = this.of(b);
  }
}

/** Every point of a grown tree's wood, at rest. */
export function woodPoints(grown: GrownTree): WoodPoints {
  const wood = woodPieces([grown], SHAPE, true, false);
  const { position: P, aRadial: R, aNormal: N, aWood: W, aFrame: F, aAxis: A } = wood.attributes;
  const n = P.array.length / 3;
  const position = new Float32Array(n * 3), radius = new Float32Array(n), along = new Float32Array(n), barkRadius = new Float32Array(n), dead = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = R.array[i * 4 + 3], share = W.array[i * 4 + 3];
    for (let k = 0; k < 3; k++) position[i * 3 + k] = P.array[i * 3 + k] + R.array[i * 4 + k] * r;
    radius[i] = r;
    along[i] = W.array[i * 4];
    barkRadius[i] = r * (share > 0.001 && share < 1.001 ? share : 1);
    dead[i] = share > 2 ? 1 : 0;
  }
  // (The engine draws its wood from both sides; a file's triangles go round one way, seen from outside.)
  const index = Uint32Array.from(wood.index);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const m = N.array;
    if (x * (m[a] + m[b] + m[c]) + y * (m[a + 1] + m[b + 1] + m[c + 1]) + z * (m[a + 2] + m[b + 2] + m[c + 2]) < 0) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  }
  // (A fork's own surface and a limb's foot have their points' last number under 0, and so have the rims they are sewn to: those are on a piece.)
  const own = (i: number) => W.array[i * 4 + 3] >= 0;
  const sets = new Sets(n);
  const onPiece = new Uint8Array(n);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    if (!own(a) && !own(b) && !own(c)) continue;
    sets.join(a, b), sets.join(b, c);
    onPiece[a] = onPiece[b] = onPiece[c] = 1;
  }
  const piece = new Int32Array(n).fill(-1), number = new Map<number, number>();
  for (let i = 0; i < n; i++) if (onPiece[i]) {
    const s = sets.of(i);
    if (!number.has(s)) number.set(s, number.size);
    piece[i] = number.get(s)!;
  }
  // (Down a limb's foot, limbFoot.ts, a point's radius grows to that of the wood the limb leaves: a file thins and tints it as the limb.)
  const thick = new Map<number, number>();
  const around = new Sets(n);
  for (let t = 0; t < index.length; t += 3) if (piece[index[t]] < 0 || piece[index[t + 1]] < 0 || piece[index[t + 2]] < 0) around.join(index[t], index[t + 1]), around.join(index[t + 1], index[t + 2]);
  /** Which piece each such surface is sewn to: a foot to its limb alone, a fork to several (-1). */
  const sewn = new Map<number, number>();
  for (let i = 0; i < n; i++) if (piece[i] >= 0) {
    const s = around.of(i), to = sewn.get(s);
    thick.set(s, Math.max(thick.get(s) ?? 0, radius[i]));
    if (to !== piece[i]) sewn.set(s, to === undefined ? piece[i] : -1);
  }
  const fitted = new Uint8Array(n), under: number[] = [];
  for (let i = 0; i < n; i++) if (piece[i] < 0) {
    const s = around.of(i), r = thick.get(s) ?? Infinity;
    if ((sewn.get(s) ?? -1) >= 0) {
      fitted[i] = 1;
      if (radius[i] > r) under.push(i);
    }
    radius[i] = Math.min(radius[i], r);
  }
  // (The wood it goes under, by boxes a hand wide.)
  const boxes = new Set<number>(), box = (x: number, y: number, z: number) => (Math.floor(x / 0.12) + 512) * 1048576 + (Math.floor(y / 0.12) + 512) * 1024 + Math.floor(z / 0.12) + 512;
  for (const i of under) for (let k = 0; k < 27; k++) boxes.add(box(position[i * 3] + 0.12 * ((k % 3) - 1), position[i * 3 + 1] + 0.12 * ((Math.floor(k / 3) % 3) - 1), position[i * 3 + 2] + 0.12 * (Math.floor(k / 9) - 1)));
  for (let i = 0; i < n; i++) if (piece[i] >= 0 && boxes.has(box(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]))) fitted[i] = 1;
  const close = simplify(position, index, 0, radius.map((r, i) => (fitted[i] ? Math.min(0.004, 0.025 * r) : 0.025 * r)));
  return { position, normal: N.array, index, close, centre: P.array, axis: A.array, frame: F.array, radius, along, barkRadius, node: wood.vertexNodes ?? new Int32Array(n).fill(-1), dead, piece, pieces: number.size, fitted };
}

/** The wood no thinner than `thinnest` (radius, m), each branch drawn out to a point over its last stretch before it is cut. */
function cut(points: WoodPoints, thinnest: number): { position: Float32Array; index: Uint32Array } {
  if (thinnest <= 0) return { position: points.position, index: points.close };
  const { radius, close: index, centre } = points;
  const position = points.position.slice();
  const kept: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    if (radius[a] < thinnest && radius[b] < thinnest && radius[c] < thinnest) continue;
    kept.push(a, b, c);
  }
  for (let i = 0; i < radius.length; i++) {
    const r = radius[i], keep = Math.min(1, Math.max(0, (r - thinnest) / (0.8 * thinnest)));
    if (keep < 1) for (let k = 0; k < 3; k++) position[i * 3 + k] = centre[i * 3 + k] + (position[i * 3 + k] - centre[i * 3 + k]) * keep;
  }
  return { position, index: Uint32Array.from(kept) };
}

/** How a piece of wood's bark is laid: how many pictures go round it, and how far along the picture each place on it is. */
interface Chart {
  /** Where along the wood each run of one fit starts, and how many times the picture goes round in it. */
  runs: { from: number; round: number }[];
  at: Float64Array;
  /** The picture's rows, from its foot, at each of `at`. */
  rows: Float64Array;
  shift: number;
}

const spots = (a: ArrayLike<number>, i: number): [number, number, number] => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Where one bark gives way to the other in tongues: under the first of these shares of the upper there is none of it, over the second only it. */
export const MEET = [0.06, 0.94] as const;

/**
 * A tree's wood in at most about `triangles`, none of it thinner than `thinnest`: its lower bark's, then its upper's where
 * it has one. A file has one bark to a triangle, so where the two meet the edge would go in steps, a triangle each. With
 * `materials.meet` the upper bark is there laid over the lower as a thin skin, cut to tongues by its picture's alpha times
 * its vertices' (`meetPicture`); without it, the steps are left, for a tree far enough off.
 */
export function woodMesh(points: WoodPoints, grown: GrownTree, style: WoodStyle, wind: TreeWind, triangles: number, thinnest: number, materials: { bark: number; upper: number; meet?: number }): GlbPrimitive[] {
  // Where so few cannot follow the wood that is asked for, the thinnest of it goes: a trunk is never spent on twigs. (Each
  // time from the whole wood again, which knows how far it has been moved, and down to as much of it as should do.)
  // How far its surface may move goes by the same measure: about as far as the thinnest wood left is thick, and where a
  // limb's foot is fitted to the wood it leaves, no further than that.
  const bound = (least: number) => points.radius.map((r, i) => Math.min(0.16 * r, 1.5 * least + 0.02 * r, points.fitted[i] ? least : Infinity));
  let { position, index } = cut(points, thinnest);
  let whole = index.length;
  index = simplify(position, index, triangles, bound(thinnest));
  for (let least = thinnest, tops: Float32Array | null = null; index.length / 3 > triangles * 1.03 && least < 0.3; ) {
    tops ??= Float32Array.from({ length: points.close.length / 3 }, (_, t) => -Math.max(...[0, 1, 2].map((k) => points.radius[points.close[t * 3 + k]]))).sort();
    least = Math.max(least * 1.05, -tops[Math.min(tops.length - 1, Math.floor((triangles * whole) / index.length))]);
    const less = cut(points, least);
    if (less.index.length === 0) break;
    position = less.position, whole = less.index.length;
    index = simplify(position, less.index, triangles, bound(least));
  }
  const { index: full, centre, axis, frame, radius, along, barkRadius, piece } = points;
  const trunk = grown.skeleton.radius[0] || grown.size.trunkRadius;
  const grow = 1 + (Math.max(1, style.look.barkGrow ?? 1) - 1) * smooth(0.12, 0.6, trunk);

  // ---- How each piece's bark is laid. ----
  const samples: Map<number, [number, number]>[] = Array.from({ length: points.pieces }, () => new Map());
  for (let i = 0; i < piece.length; i++) {
    if (piece[i] < 0) continue;
    const key = Math.round(along[i] * 200), had = samples[piece[i]].get(key);
    if (!had || barkRadius[i] > had[1]) samples[piece[i]].set(key, [along[i], barkRadius[i]]);
  }
  const chartOf = (p: number, set: BarkSet, scale: number): Chart => {
    const list = [...samples[p].values()].sort((a, b) => a[0] - b[0]);
    const runs: Chart["runs"] = [];
    const at = new Float64Array(list.length), rows = new Float64Array(list.length);
    let fitted = 0, round = 1, row = 0;
    list.forEach(([s, r], k) => {
      if (k === 0 || r < REFIT * fitted) {
        fitted = r;
        const wide = (set.tileCm[0] / 100) * scale * (r > 0.42 * trunk ? grow : 1);
        round = Math.max(1, Math.round((TAU * r * 0.85) / wide));
        runs.push({ from: k === 0 ? -Infinity : s, round });
      }
      if (k > 0) row += ((s - list[k - 1][0]) * round * set.tileCm[0]) / (TAU * Math.max(r, REFIT * fitted, 1e-4) * set.tileCm[1]);
      at[k] = s, rows[k] = row;
    });
    return { runs, at, rows, shift: hash01(p, 911) };
  };
  const rowAt = (c: Chart, s: number): number => {
    const n = c.at.length;
    if (n < 2) return 0;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (c.at[m] <= s) lo = m;
      else hi = m;
    }
    return c.rows[lo] + ((c.rows[hi] - c.rows[lo]) * (s - c.at[lo])) / Math.max(1e-6, c.at[hi] - c.at[lo]);
  };
  const charts = [new Map<number, Chart>(), new Map<number, Chart>()];
  const chart = (p: number, upper: boolean): Chart => {
    const map = charts[upper ? 1 : 0];
    let c = map.get(p);
    if (!c) map.set(p, (c = upper && style.upper ? chartOf(p, style.upper, style.look.upper?.scale ?? 1) : chartOf(p, style.bark, style.look.barkScale ?? 1)));
    return c;
  };

  // ---- The rims each fork's surface is sewn to, whose bark runs on over it. ----
  interface Rim {
    piece: number;
    centre: number[];
    axis: number[];
    frame: number[];
    radius: number;
    along: number;
  }
  const forks = new Sets(piece.length);
  const isFork = (t: number) => !(piece[full[t]] >= 0 && piece[full[t]] === piece[full[t + 1]] && piece[full[t]] === piece[full[t + 2]]);
  for (let t = 0; t < full.length; t += 3) if (isFork(t)) forks.join(full[t], full[t + 1]), forks.join(full[t + 1], full[t + 2]);
  const rims = new Map<number, Map<number, Rim>>();
  for (let t = 0; t < full.length; t += 3) if (isFork(t)) for (let k = 0; k < 3; k++) {
    const i = full[t + k];
    if (piece[i] < 0) continue;
    const f = forks.of(i);
    if (!rims.has(f)) rims.set(f, new Map());
    if (!rims.get(f)!.has(piece[i])) rims.get(f)!.set(piece[i], { piece: piece[i], centre: spots(centre, i), axis: spots(axis, i), frame: spots(frame, i), radius: Math.max(1e-4, radius[i]), along: along[i] });
  }
  /** The rim whose bark a fork's triangle takes: the one whose wood it lies nearest along. A limb's foot has but one, the limb's. */
  const rimOf = (t: number): Rim & { foot?: boolean } | undefined => {
    // (Thinned, a corner may have moved off the fork onto its wood: any corner still on it says which it is.)
    let around: Map<number, Rim> | undefined;
    for (let k = 0; k < 3 && !around; k++) around = rims.get(forks.of(index[t + k]));
    if (!around) return undefined;
    if (around.size === 1) return { ...[...around.values()][0], foot: true };
    const [a, b, c] = [spots(position, index[t]), spots(position, index[t + 1]), spots(position, index[t + 2])];
    const m = a.map((x, k) => (x + b[k] + c[k]) / 3);
    const n = cross(b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k]));
    const l = Math.hypot(...n) || 1;
    let best: Rim | undefined, least = Infinity;
    for (const rim of around.values()) {
      const q = m.map((x, k) => x - rim.centre[k]);
      const on = dot(q, rim.axis);
      const off = Math.sqrt(Math.max(0, dot(q, q) - on * on));
      const cost = Math.abs(off - rim.radius) / rim.radius + (0.9 * Math.abs(dot(n, rim.axis))) / l + (0.25 * Math.abs(on)) / rim.radius;
      if (cost < least) least = cost, best = rim;
    }
    return best;
  };

  // ---- Each triangle's corners, a vertex once for each place in the picture it has. ----
  const out = [0, 1, 2].map(() => ({ position: [] as number[], normal: [] as number[], uv: [] as number[], color: [] as number[], alpha: [] as number[], uv1: [] as number[], uv2: [] as number[], index: [] as number[], seen: new Map<string, number>() }));
  const high = style.upper && style.look.upper ? style.look.upper : null;
  const height = Math.max(0.01, grown.size.height);
  const upTo = (i: number) => (high ? smooth(high.from, high.to, position[i * 3 + 1] / height) : 0);
  const w = [0, 0, 0, 0];
  const lay = (t: number, ids: readonly number[], upper: boolean, skin: boolean) => {
    const same = piece[ids[0]] >= 0 && piece[ids[0]] === piece[ids[1]] && piece[ids[0]] === piece[ids[2]];
    const rim = same ? undefined : rimOf(t);
    const p = same ? piece[ids[0]] : (rim?.piece ?? Math.max(...ids.map((i) => piece[i])));
    const c = p >= 0 ? chart(p, upper) : undefined;
    // (Round the wood and along it, for each corner.)
    const turn = [0, 0, 0], far = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const i = ids[k];
      const d = rim ? rim.axis : spots(axis, i), u = rim ? rim.frame : spots(frame, i), from = rim ? rim.centre : spots(centre, i);
      // (From where it was before it was cut to a point.)
      const q = spots(points.position, i).map((x, j) => x - from[j]);
      const side = cross(d, u);
      turn[k] = Math.atan2(dot(q, side), dot(q, u)) / TAU;
      // (A foot spreads nearly square to its limb: along it goes by the way over its own surface, which its points know.)
      far[k] = rim && !(rim.foot && points.along[i] > 0) ? rim.along + dot(q, d) : along[i];
    }
    const mid = (far[0] + far[1] + far[2]) / 3;
    let round = 1;
    for (const run of c?.runs ?? []) if (run.from <= mid) round = run.round;
    // (A triangle over the place where the turn starts again goes on past it.)
    for (let k = 1; k < 3; k++) turn[k] -= Math.round(turn[k] - turn[0]);
    const base = Math.floor(Math.min(...turn));
    const o = out[skin ? 2 : upper ? 1 : 0];
    for (let k = 0; k < 3; k++) {
      const i = ids[k];
      const u = (turn[k] - base) * round + (c?.shift ?? 0), v = -(c ? rowAt(c, far[k]) : far[k]) - (c?.shift ?? 0);
      const key = `${i},${Math.round(u * 4096)},${Math.round(v * 4096)}`;
      let at = o.seen.get(key);
      if (at === undefined) {
        at = o.position.length / 3;
        o.seen.set(key, at);
        const out = skin ? Math.min(0.004, 0.0015 + 0.01 * radius[i]) : 0;
        for (let j = 0; j < 3; j++) o.position.push(position[i * 3 + j] + points.normal[i * 3 + j] * out);
        o.normal.push(points.normal[i * 3], points.normal[i * 3 + 1], points.normal[i * 3 + 2]);
        o.uv.push(u, v);
        if (skin) o.alpha.push(0.5 / (1 - upTo(i) / 2));
        const thin = points.dead[i] ? 0.85 : 1 - smooth(style.twig.from, style.twig.to, radius[i]);
        const tint = points.dead[i] ? style.dead : upper ? style.twig.upper : style.twig.lower;
        for (let j = 0; j < 3; j++) o.color.push(1 + (Math.min(1, tint[j]) - 1) * thin);
        wind.wood(points.node[i], centre[i * 3], centre[i * 3 + 1], centre[i * 3 + 2], w);
        o.uv1.push(w[0], w[1]);
        o.uv2.push(w[2], w[3]);
      }
      o.index.push(at);
    }
  };
  for (let t = 0; t < index.length; t += 3) {
    const ids = [index[t], index[t + 1], index[t + 2]];
    if (!high) {
      lay(t, ids, false, false);
      continue;
    }
    const share = ids.map(upTo), least = Math.min(...share), most = Math.max(...share);
    if (materials.meet !== undefined && Math.max(...ids.map((i) => radius[i])) > 0.05 && most > MEET[0] && least < MEET[1]) {
      lay(t, ids, false, false);
      lay(t, ids, true, true);
    } else lay(t, ids, (share[0] + share[1] + share[2]) / 3 > 0.35 + 0.3 * hash01(ids[0], 77), false);
  }
  return out.flatMap((o, k) =>
    o.index.length === 0 ? [] : [{ material: k === 2 ? materials.meet! : k ? materials.upper : materials.bark, position: Float32Array.from(o.position), normal: Float32Array.from(o.normal), uv: Float32Array.from(o.uv), color: Float32Array.from(o.color), ...(k === 2 ? { alpha: Float32Array.from(o.alpha) } : {}), uv1: Float32Array.from(o.uv1), uv2: Float32Array.from(o.uv2), index: Uint32Array.from(o.index) }],
  );
}

/** `bark` with an alpha that cuts it to tongues, where a vertex's own says how much of it there is (`woodMesh`). It runs on past its edges. */
export function meetPicture(bark: Pixels): Pixels {
  const { width: w, height: h } = bark;
  const data = Uint8Array.from(bark.data);
  const noise = (u: number, v: number, across: number, up: number, salt: number): number => {
    const x = u * across, y = v * up, x0 = Math.floor(x), y0 = Math.floor(y), a = smooth(0, 1, x - x0), b = smooth(0, 1, y - y0);
    const at = (i: number, j: number) => hash01((i % across) + (j % up) * across, salt);
    return (at(x0, y0) * (1 - a) + at(x0 + 1, y0) * a) * (1 - b) + (at(x0, y0 + 1) * (1 - a) + at(x0 + 1, y0 + 1) * a) * b;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / w, v = (y + 0.5) / h;
    // (Longer up the wood than across it, as bark splits.)
    const n = noise(u, v, 5, 2, 11) * 0.5 + noise(u, v, 13, 5, 12) * 0.3 + noise(u, v, 37, 17, 13) * 0.2;
    const tongue = Math.min(MEET[1], Math.max(MEET[0], 0.5 + (n - 0.5) * 1.7));
    data[(y * w + x) * 4 + 3] = Math.round(255 * (1 - tongue / 2));
  }
  return { data, width: w, height: h };
}
