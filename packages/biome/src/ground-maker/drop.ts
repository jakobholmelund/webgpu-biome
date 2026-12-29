// How a thing comes to lie on the ground: it falls on what is there, tips until it rests on three points of it, sags
// between them as far as it is soft, and is then a part of the ground the next thing falls on. No thing goes through
// another, what is under a leaf is dark because the leaf is over it, and nothing is drawn that is not there.

import { GROUND_KINDS, clamp01, smooth, softened, speckAt, wrapped, type GroundField, type GroundKind, type Rgb } from "./field.ts";
import type { CutLevel, GroundCut, GroundTile } from "./cuts.ts";
import type { StoneShape } from "./shapes.ts";

/** What a leaf looks like by the time it lies there. */
export interface LeafLook {
  /** The colour it has turned (linear), and how much of its picture's own is kept (0..1). */
  tone: Rgb; own: number;
  /** Brown from its edges in, and in spots: 0 to 1. */
  spots: number; brown: Rgb;
  /** How far it has gone back to mould: 0 whole, 1 a rag. */
  rot: number; mould: Rgb;
  rough: number;
  /** Its side veins, if they run from its middle one to its edge in pairs: how many pairs. The leaf bulges between them as it dries. */
  veins?: number;
  /** A piece of a leaf: how much of it is gone (0 to 1), torn across. */
  torn?: number;
}
interface Lies { x: number; y: number; /** Which way it lies (radians). */ turn: number; /** How long it is (m). */ long: number; seed: number }
export interface SheetLies extends Lies {
  /** It lies on its face. */
  over: boolean;
  /** How it has dried: its sides up (or down), its ends up (or down), its edge in waves. In halves of its width or length. */
  curl: number; bend: number; wave: number;
  /** How far it lies down on what is under it: 0 a dry leaf, 1 a wet rag. */
  limp: number;
  /** How thick it is (m). */
  thick: number;
}
export interface BodyLies extends Lies {
  /** How high it is for its width: 1 round, 0.2 a flake. */
  high: number;
  /** How deep it sits in what is under it, in heights. */
  sink: number;
  /** How strong its picture's own relief is. */
  relief: number;
  /** It is long and thin, so round at each point along it. */
  slender?: boolean;
}
export interface StoneLies extends Lies { sink: number; /** How many places near by it may roll to before it lies still. */ rolls: number }
export interface StoneLook {
  tone: Rgb;
  /** Its face from a picture, how wide that lies (m) and how much of it shows. */
  tile?: GroundTile; tileWide?: number; own?: number;
  /** Flecks and bands in it: 0 to 1. */
  /** The picture is read along the ground's own ways instead of the stone's. */
  tileStill?: boolean;
  flecks: number; bands: number;
  /** Bubbles the gas left in it, as in a cinder: how much of its skin they take (0..1). */
  pits?: number;
  /** The soil on its foot. */
  dust: number; dustTone: Rgb;
  rough: number;
}
export interface RodLies {
  /** Its line over the ground (m), and how thick it is there (its half width, m). */
  path: readonly (readonly [number, number])[];
  radius(t: number): number;
  /** A blade, not a stalk: how high it is for its half width. */
  high: number; sink: number; limp: number;
  tone: Rgb; tip?: Rgb;
  /** Bark: how rough it is. */
  bark: number; rough: number; seed: number;
  /** A stick's own picture laid round it and along it, and how much of the picture's colour is kept (the rest is `tone`). */
  skin?: GroundCut; own?: number;
  /** Its ends go down into the ground, this far (in half widths of its thick end); and earth lies against its sides, this high up them (0 none, 1 to its top). */
  dive?: number; bank?: number;
}

const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export interface Dropper {
  sheet(cut: GroundCut, lies: SheetLies, look: LeafLook, kind: GroundKind): void;
  body(cut: GroundCut, lies: BodyLies, tint: Rgb, rough: number, kind: GroundKind): void;
  stone(shape: StoneShape, lies: StoneLies, look: StoneLook, kind: GroundKind): void;
  rod(lies: RodLies, kind: GroundKind): void;
  /** How much of the ground a kind covers now (0..1). */
  shareOf(kind: GroundKind): number;
}

export function createDropper(field: GroundField): Dropper {
  const { n, size, height, color, rough, lean, kind } = field, m = size / n;
  // The square round a thing, in points of the ground: grown as needed, used again. A thing that is long and thin fills
  // little of its square: `from` and `to` are the first and last points of each row that it has anything in.
  let room = 0, x0 = 0, y0 = 0, bw = 0, bh = 0, dirty = 0;
  let cols = new Int32Array(0), rows = new Int32Array(0), from = new Int32Array(0), to = new Int32Array(0);
  let coarse = new Float32Array(0), coarse2 = coarse;
  let top = new Float32Array(0), under = top, cover = top, cr = top, cg = top, cb = top, lx = top, ly = top, rg = top, soft = top, soft2 = top;
  const square = (x: number, y: number, reachX: number, reachY = reachX) => {
    x0 = Math.floor((x - reachX) / m) - 1; y0 = Math.floor((y - reachY) / m) - 1;
    bw = Math.min(n, Math.ceil((2 * reachX) / m) + 3); bh = Math.min(n, Math.ceil((2 * reachY) / m) + 3);
    const need = bw * bh;
    if (need > room) {
      room = Math.ceil(need * 1.5); dirty = 0;
      [top, under, cover, cr, cg, cb, lx, ly, rg, soft, soft2] = Array.from({ length: 11 }, () => new Float32Array(room));
    }
    if (cols.length < bw) cols = new Int32Array(bw * 2);
    if (rows.length < bh) { rows = new Int32Array(bh * 2); from = new Int32Array(bh * 2); to = new Int32Array(bh * 2); }
    for (let i = 0; i < bw; i++) cols[i] = wrapped(x0 + i, n);
    for (let j = 0; j < bh; j++) rows[j] = wrapped(y0 + j, n) * n;
    if (dirty) cover.fill(0, 0, Math.min(dirty, room));
    dirty = need;
    from.fill(0, 0, bh); to.fill(bw - 1, 0, bh);
  };

  // The points a thing is tried at: where they are from its middle, and how far the ground stands over its underside there.
  const MOST = 140, px = new Float64Array(MOST), py = new Float64Array(MOST), pg = new Float64Array(MOST);
  let points = 0;
  const take = (x: number, y: number) => {
    points = 0;
    let all = 0;
    for (let i = 0, e = bw * bh; i < e; i++) if (cover[i] > 0.5) all++;
    const step = Math.max(1, Math.floor(all / (MOST - 8)));
    for (let j = 0, o = 0, k = step >> 1; j < bh; j++) for (let i = 0; i < bw; i++, o++) {
      if (cover[o] <= 0.5) continue;
      if (++k < step || points >= MOST) continue;
      k = 0;
      px[points] = (x0 + i + 0.5) * m - x; py[points] = (y0 + j + 0.5) * m - y; pg[points] = height[rows[j] + cols[i]] - under[o];
      points++;
    }
  };
  /** Lets it down until it touches, and tips it until it can go no lower: [lean along x, along y, height of its middle]. */
  const settle = (steepest: number, reach: number): [number, number, number] => {
    let a = 0, b = 0, best = Infinity, ba = 0, bb = 0;
    const turns = steepest > 0 ? 34 : 1;
    for (let k = 0; k < turns; k++) {
      let high = -Infinity, at = 0;
      for (let i = 0; i < points; i++) { const g = pg[i] - a * px[i] - b * py[i]; if (g > high) { high = g; at = i; } }
      if (high < best) { best = high; ba = a; bb = b; }
      const d = Math.hypot(px[at], py[at]) || 1e-9, step = (0.5 * steepest * reach) / (reach + 4e-3) / (1 + k * 0.45);
      a += (px[at] / d) * step; b += (py[at] / d) * step;
      const steep = Math.hypot(a, b);
      if (steep > steepest) { a *= steepest / steep; b *= steepest / steep; }
    }
    return points ? [ba, bb, best] : [0, 0, height[wrapped(Math.floor(0), n)]];
  };
  /** The ground under it as a soft thing feels it. */
  const softUnder = (radius: number) => {
    // (Worked out on every `k`th point and drawn between them: it is smooth anyway.)
    const k = radius > 3 ? 3 : radius > 1.5 ? 2 : 1, r = Math.max(1, Math.round(radius / k)), w = Math.ceil((bw - 1) / k) + 1, h = Math.ceil((bh - 1) / k) + 1;
    let a = coarse, b = coarse2;
    if (a.length < w * h) { a = coarse = new Float32Array(w * h * 2); b = coarse2 = new Float32Array(w * h * 2); }
    for (let j = 0; j < h; j++) { const row = rows[Math.min(bh - 1, j * k)]; for (let i = 0; i < w; i++) a[j * w + i] = height[row + cols[Math.min(bw - 1, i * k)]]; }
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < h; j++) {
        const o = j * w;
        let s = 0, c = 0;
        for (let q = 0; q <= Math.min(r, w - 1); q++) { s += a[o + q]; c++; }
        for (let i = 0; i < w; i++) { b[o + i] = s / c; if (i + r + 1 < w) { s += a[o + i + r + 1]; c++; } if (i - r >= 0) { s -= a[o + i - r]; c--; } }
      }
      for (let i = 0; i < w; i++) {
        let s = 0, c = 0;
        for (let q = 0; q <= Math.min(r, h - 1); q++) { s += b[q * w + i]; c++; }
        for (let j = 0; j < h; j++) { a[j * w + i] = s / c; if (j + r + 1 < h) { s += b[(j + r + 1) * w + i]; c++; } if (j - r >= 0) { s -= b[(j - r) * w + i]; c--; } }
      }
    }
    for (let j = 0, o = 0; j < bh; j++) {
      const jy = Math.min(h - 2, Math.floor(j / k)), ty = h > 1 ? j / k - jy : 0, p = Math.max(0, jy) * w, q = h > 1 ? p + w : p;
      for (let i = 0; i < bw; i++, o++) {
        if (cover[o] < 0.02) continue;
        const ix = Math.max(0, Math.min(w - 2, Math.floor(i / k))), tx = i / k - ix, up = a[p + ix] + (a[p + ix + 1] - a[p + ix]) * tx;
        soft[o] = up + (a[q + ix] + (a[q + ix + 1] - a[q + ix]) * tx - up) * ty;
      }
    }
  };
  /** The same for a thin thing: how high the ground is along its line says it for all its width. `tries` places on it, from end to end, in `px`, `py`. */
  const line = new Float64Array(MOST);
  const softAlong = (x: number, y: number, tries: number, wide: number) => {
    const w = Math.max(1, Math.round(wide / m));
    for (let q = 0; q < tries; q++) {
      const cx = Math.floor((x + px[q]) / m), cy = Math.floor((y + py[q]) / m), row = wrapped(cy, n) * n, col = wrapped(cx, n);
      line[q] = (height[row + col] + height[row + wrapped(cx - w, n)] + height[row + wrapped(cx + w, n)] + height[wrapped(cy - w, n) * n + col] + height[wrapped(cy + w, n) * n + col]) / 5;
    }
    // (It is stiff from one of them to the next: each lies as those beside it let it.)
    for (let pass = 0, last = line[0]; pass < 2; pass++, last = line[0]) for (let q = 0; q < tries; q++) { const here = line[q]; line[q] = (last + 2 * here + line[Math.min(tries - 1, q + 1)]) / 4; last = here; }
    for (let j = 0; j < bh; j++) for (let i = from[j], o = j * bw + i; i <= to[j]; i++, o++) if (cover[o] >= 0.02) { const f = soft2[o] * (tries - 1), k = Math.min(tries - 2, Math.floor(f)); soft[o] = line[k] + (line[k + 1] - line[k]) * (f - k); }
  };
  /** Makes it part of the ground. `limp` as in `SheetLies`; `free`: how far it is kept off what is under it (m). */
  const lay = (x: number, y: number, [a, b, c]: readonly [number, number, number], limp: number, free: number, what: number, grown = false) => {
    for (let j = 0; j < bh; j++) for (let i = from[j], o = j * bw + i; i <= to[j]; i++, o++) {
      const w = cover[o];
      if (w < 0.02) continue;
      const at = rows[j] + cols[i], was = height[at];
      let z = c + a * ((x0 + i + 0.5) * m - x) + b * ((y0 + j + 0.5) * m - y) + top[o];
      // (What has grown there follows the ground's lie, and shows only where it comes out of it.)
      if (grown) { z = soft[o] + free + top[o]; if (z < was) continue; }
      else if (limp > 0) z += (soft[o] + free + Math.max(0, top[o]) * 0.35 - z) * limp;
      if (!grown && z < was + free) { if (limp > 0 || z > was - free) z = was + free; else continue; }
      const c3 = at * 3, keep = 1 - w;
      color[c3] = color[c3] * keep + cr[o] * w; color[c3 + 1] = color[c3 + 1] * keep + cg[o] * w; color[c3 + 2] = color[c3 + 2] * keep + cb[o] * w;
      rough[at] = rough[at] * keep + rg[o] * w;
      if (w > 0.45) { height[at] = z; lean[at * 2] = lx[o]; lean[at * 2 + 1] = ly[o]; kind[at] = what; }
    }
  };

  /** Which of a picture's sizes to take for a thing `long` metres. */
  const levelFor = (cut: GroundCut, long: number): CutLevel => {
    const want = (long / m) * 1.1;
    let l = cut.levels[0];
    for (const q of cut.levels) if (q.h >= want) l = q;
    return l;
  };
  const got = new Float64Array(6);
  /** The picture's colour (times cover), cover and lean at (u, v), 0..1 each. */
  const look = (l: CutLevel, u: number, v: number) => {
    // (The nearest: the ground is made at twice the size, so every finished point is the mean of four of these.)
    const x = Math.floor(u * l.w), y = Math.floor(v * l.h);
    if (x < 0 || y < 0 || x >= l.w || y >= l.h) { got[3] = 0; return; }
    const k = (y * l.w + x) * 2, i = k * 2;
    got[0] = l.rgba[i]; got[1] = l.rgba[i + 1]; got[2] = l.rgba[i + 2]; got[3] = l.rgba[i + 3]; got[4] = l.lean[k]; got[5] = l.lean[k + 1];
  };
  const depthAt = (cut: GroundCut, u: number, v: number): number => {
    const fx = u * (cut.dw - 2) + 0.5, fy = v * (cut.dh - 2) + 0.5, ix = Math.max(0, Math.min(cut.dw - 2, Math.floor(fx))), iy = Math.max(0, Math.min(cut.dh - 2, Math.floor(fy))), tx = clamp01(fx - ix), ty = clamp01(fy - iy), i = iy * cut.dw + ix;
    return (cut.depth[i] * (1 - tx) + cut.depth[i + 1] * tx) * (1 - ty) + (cut.depth[i + cut.dw] * (1 - tx) + cut.depth[i + cut.dw + 1] * tx) * ty;
  };

  const sheet: Dropper["sheet"] = (cut, p, leaf, what) => {
    const W = p.long * cut.wide, L = p.long, co = Math.cos(p.turn), si = Math.sin(p.turn), rx = (Math.abs(co) * W + Math.abs(si) * L) / 2, ry = (Math.abs(si) * W + Math.abs(co) * L) / 2;
    square(p.x, p.y, rx, ry);
    const l = levelFor(cut, L), mirror = p.over ? -1 : 1, vein = cut.real ? 1.5 : 2.9 / Math.max(1, l.h * (m / L)), pale = p.over ? 1.12 : 1;
    const s1 = p.seed * 7.13, s2 = p.seed * 3.71, holes = Math.max(0, leaf.rot - 0.62) * 1.7, ragged = leaf.spots > 0 || holes > 0;
    const veins = leaf.veins ?? 0, fold = veins ? (L / veins) * 0.075 * (0.6 + 0.8 * p.seed) : 0, torn = leaf.torn ?? 0, tearX = Math.cos(s1 * 9), tearY = Math.sin(s1 * 9), sharp = 1 + (1 - leaf.own) * 0.7;
    for (let j = 0, o = 0; j < bh; j++) {
      const dy = (y0 + j + 0.5) * m - p.y;
      for (let i = 0; i < bw; i++, o++) {
        const dx = (x0 + i + 0.5) * m - p.x, q = ((dx * co + dy * si) / W) * mirror + 0.5, v = (dy * co - dx * si) / L + 0.5;
        if (q < -0.01 || v < -0.01 || q > 1.01 || v > 1.01) continue;
        look(l, q, v);
        let a = got[3];
        if (a < 0.03) continue;
        let r = got[0] / a, g = got[1] / a, b = got[2] / a;
        const U = q * 2 - 1, V = v * 2 - 1;
        if (torn > 0) { a *= clamp01((U * tearX + V * tearY + 1 - torn * 2 + speckAt(q * 6 + s2, v * 6 + s1) * 0.35) * 18); if (a < 0.03) continue; }
        // (Side veins leave the middle one at half a right angle and bend up to the tip.)
        const pair = veins ? (v * 1.05 + Math.abs(U) * cut.wide * (0.5 - 0.14 * Math.abs(U))) * veins : 0, bulge = veins ? Math.abs(Math.sin(pair * Math.PI)) : 0;
        const li0 = lightOf(r, g, b) / cut.light, li = Math.min(2.2, li0 ** sharp * (veins ? 0.84 + 0.22 * bulge : 1)), k = li * pale, own = leaf.own;
        r = leaf.tone[0] * k * (1 - own) + r * own * pale; g = leaf.tone[1] * k * (1 - own) + g * own * pale; b = leaf.tone[2] * k * (1 - own) + b * own * pale;
        if (ragged) {
          const spot = speckAt(q * 5 + s1, v * 5 / cut.wide * 0.6 + s2) * 0.6 + speckAt(q * 13 + s2, v * 13 + s1) * 0.4, edge = 1 - Math.min(1, depthAt(cut, q, v) / (cut.deepest * 0.7));
          const t = clamp01((spot + edge * 0.75 - 1.15 + leaf.spots * 1.35) * 3.2) * Math.min(1, leaf.spots * 2);
          const kk = Math.min(1.8, 0.25 + 0.75 * li);
          r += (leaf.brown[0] * kk - r) * t; g += (leaf.brown[1] * kk - g) * t; b += (leaf.brown[2] * kk - b) * t;
          if (holes > 0) { const h = clamp01((spot * 1.2 + 0.72 - holes - edge * holes * 0.8) * 9); a *= Math.max(h, clamp01((li - 1.12) * 5)); }
        }
        const rot = leaf.rot * 0.85, km = 0.35 + 0.65 * Math.min(1.6, li);
        r += (leaf.mould[0] * km - r) * rot; g += (leaf.mould[1] * km - g) * rot; b += (leaf.mould[2] * km - b) * rot;
        cover[o] = a > 0.97 ? 1 : a; cr[o] = r; cg[o] = g; cb[o] = b; rg[o] = leaf.rough;
        const z = p.curl * W * 0.5 * U * U + p.bend * L * 0.5 * V * V + p.wave * L * 0.045 * (Math.sin(V * 5.1 + s1) * U + 0.7 * Math.sin(U * 4.3 + V * 3 + s2) + 0.5 * Math.sin(V * 9 - U * 7 + s1 * 2) * U * U);
        top[o] = z + fold * bulge * (0.35 + Math.min(1, Math.abs(U) * 3) * 0.65) * (p.over ? -1 : 1); under[o] = z - p.thick;
        // (Its veins, turned as it lies; from beneath they stand out the other way about.)
        const ex = got[4] * mirror * vein, ey = got[5] * vein;
        lx[o] = ex * co - ey * si; ly[o] = ex * si + ey * co;
      }
    }
    take(p.x, p.y);
    if (!points) return;
    const pose = settle(0.55, L * 0.5);
    if (p.limp > 0) softUnder((W / m) * 0.1);
    lay(p.x, p.y, pose, p.limp, p.thick, GROUND_KINDS.indexOf(what));
  };

  const body: Dropper["body"] = (cut, p, tint, roughness, what) => {
    const W = p.long * cut.wide, L = p.long, co = Math.cos(p.turn), si = Math.sin(p.turn), rx = (Math.abs(co) * W + Math.abs(si) * L) / 2, ry = (Math.abs(si) * W + Math.abs(co) * L) / 2;
    square(p.x, p.y, rx, ry);
    const l = levelFor(cut, L), grain = 1 / Math.max(1, l.h * (m / L));
    for (let j = 0, o = 0; j < bh; j++) {
      const dy = (y0 + j + 0.5) * m - p.y;
      for (let i = 0; i < bw; i++, o++) {
        const dx = (x0 + i + 0.5) * m - p.x, u = (dx * co + dy * si) / W + 0.5, v = (dy * co - dx * si) / L + 0.5;
        if (u < -0.01 || v < -0.01 || u > 1.01 || v > 1.01) continue;
        look(l, u, v);
        const a = got[3];
        if (a < 0.03) continue;
        const r = got[0] / a, g = got[1] / a, b = got[2] / a, e = depthAt(cut, u, v) * W;
        const most = (p.slender ? Math.max(1e-6, cut.along[Math.max(0, Math.min(cut.dh - 1, Math.round(v * (cut.dh - 2) + 0.5)))]) : cut.deepest) * W, z = Math.sqrt(Math.max(0, (2 * most - Math.min(e, most)) * Math.min(e, most))) * p.high;
        cover[o] = a > 0.97 ? 1 : a; cr[o] = r * tint[0]; cg[o] = g * tint[1]; cb[o] = b * tint[2]; rg[o] = roughness;
        top[o] = z + (Math.cbrt(lightOf(r, g, b) / cut.light) - 1) * most * 0.22 * p.relief; under[o] = -z;
        const ex = got[4] * grain * 5 * p.relief, ey = got[5] * grain * 5 * p.relief;
        lx[o] = ex * co - ey * si; ly[o] = ex * si + ey * co;
      }
    }
    take(p.x, p.y);
    if (!points) return;
    const pose = settle(p.slender ? 0.35 : 0.2, L * 0.5);
    pose[2] -= p.sink * cut.deepest * W * p.high * 2;
    lay(p.x, p.y, pose, 0, 0, GROUND_KINDS.indexOf(what));
  };

  const stone: Dropper["stone"] = (shape, p, look, what) => {
    const R = p.long / 2, co = Math.cos(p.turn), si = Math.sin(p.turn), N = shape.n, step = 1 / R;
    // It rolls to the lowest place it finds near by.
    let x = p.x, y = p.y, best = Infinity;
    for (let k = 0, s = p.seed; k <= p.rolls; k++) {
      s = (s * 0.7548776662 + 0.569840291) % 1;
      const a = k * 2.4 + s * 6.28, r = k ? R * (0.5 + 1.5 * s) : 0, qx = p.x + Math.cos(a) * r, qy = p.y + Math.sin(a) * r;
      let high = -Infinity;
      for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
        const u = -0.72 + 0.36 * i, v = -0.72 + 0.36 * j, o = Math.floor((v * 0.5 + 0.5) * N) * N + Math.floor((u * 0.5 + 0.5) * N);
        if (shape.top[o] <= shape.bottom[o]) continue;
        const wx = qx + (u * co - v * si) * R, wy = qy + (u * si + v * co) * R, h = height[wrapped(Math.floor(wy / m), n) * n + wrapped(Math.floor(wx / m), n)] - shape.bottom[o] * R;
        if (h > high) high = h;
      }
      if (high < best) { best = high; x = qx; y = qy; }
    }
    square(x, y, R);
    const sx = p.seed * 911.7, sy = p.seed * 577.3, tile = look.tile, tileStep = tile ? tile.n / (look.tileWide ?? 0.3) : 0, own = tile ? look.own ?? 0.8 : 0, tiny = R / m < 5, pits = tiny ? 0 : look.pits ?? 0, chip = Math.min(0.005, R * 0.09) * own, tc = look.tileStill ? 1 : co, ts = look.tileStill ? 0 : si;
    for (let j = 0, o = 0; j < bh; j++) {
      const dy = (y0 + j + 0.5) * m - y;
      for (let i = 0; i < bw; i++, o++) {
        const dx = (x0 + i + 0.5) * m - x, u = (dx * co + dy * si) * step, v = (dy * co - dx * si) * step;
        if (u <= -1 || v <= -1 || u >= 1 || v >= 1) continue;
        const fx = (u * 0.5 + 0.5) * N - 0.5, fy = (v * 0.5 + 0.5) * N - 0.5, ix = Math.max(0, Math.min(N - 2, Math.floor(fx))), iy = Math.max(0, Math.min(N - 2, Math.floor(fy))), tx = clamp01(fx - ix), ty = clamp01(fy - iy);
        const q = iy * N + ix;
        let w = 0, t = 0, b = 0;
        for (let e = 0; e < 4; e++) { const at = q + (e & 1) + (e >> 1) * N; if (shape.top[at] > shape.bottom[at]) { const k = (e & 1 ? tx : 1 - tx) * (e >> 1 ? ty : 1 - ty); w += k; t += shape.top[at] * k; b += shape.bottom[at] * k; } }
        if (w < 0.03) continue;
        t /= w; b /= w;
        let k = 1, r = look.tone[0], g = look.tone[1], bl = look.tone[2], ex = 0, ey = 0, out = 0;
        if (tile) {
          // (The rock's picture lies as the stone lies: read along the ground's own ways, the beds of all of them ran one way, like sawn wood.)
          const at = (wrapped(Math.floor((dy * tc - dx * ts) * tileStep + sy), tile.n) * tile.n + wrapped(Math.floor((dx * tc + dy * ts) * tileStep + sx), tile.n)), li = lightOf(tile.rgb[at * 3], tile.rgb[at * 3 + 1], tile.rgb[at * 3 + 2]) / tile.light, f = own;
          r *= 1 + (tile.rgb[at * 3] / tile.mean[0] - 1) * f; g *= 1 + (tile.rgb[at * 3 + 1] / tile.mean[1] - 1) * f; bl *= 1 + (tile.rgb[at * 3 + 2] / tile.mean[2] - 1) * f;
          const lu = tile.lean[at * 2] * f, lv = tile.lean[at * 2 + 1] * f; ex = lu * tc - lv * ts; ey = lu * ts + lv * tc; out = (Math.cbrt(li) - 1) * chip;
        }
        if (!tiny) {
          if (look.flecks > 0) k *= 1 + look.flecks * 0.7 * speckAt(dx * 900 + sx, dy * 900 + sy) * Math.min(1, 0.0025 / m);
          if (look.bands > 0) k *= 1 + look.bands * 0.45 * speckAt((u * 0.3 + v * 1.7 + t * 2.4) * 4 + sx, u * 0.6 + sy);
          k *= 1 + 0.16 * speckAt(u * 1.6 + sx, v * 1.6 + sy);
          if (pits > 0) {
            const a = smooth(0.42 - pits * 0.4, 0.62 - pits * 0.4, speckAt(dx * 330 + sx, dy * 330 + sy)), b = smooth(0.4 - pits * 0.4, 0.55 - pits * 0.4, speckAt(dx * 760 + sy, dy * 760 + sx)), hole = Math.max(a, b * 0.6);
            k *= 1.06 - 0.62 * hole; out -= hole * Math.min(0.0024, R * 0.13);
          }
        }
        // Its foot wears the soil it stands in.
        const foot = look.dust * clamp01(1 - (t + shape.c * 0.1) / (shape.c * 0.95));
        r = r * k + (look.dustTone[0] - r * k) * foot; g = g * k + (look.dustTone[1] - g * k) * foot; bl = bl * k + (look.dustTone[2] - bl * k) * foot;
        cover[o] = w > 0.97 ? 1 : w; cr[o] = r; cg[o] = g; cb[o] = bl; rg[o] = look.rough + (0.95 - look.rough) * foot;
        top[o] = t * R + out; under[o] = b * R; lx[o] = ex; ly[o] = ey;
      }
    }
    // (A stone is too heavy to be tipped by a crumb: it goes down on the ground as it fell, and a little into it.)
    let high = -Infinity;
    for (let j = 0, o = 0; j < bh; j++) for (let i = 0; i < bw; i++, o++) if (cover[o] > 0.5) { const g = height[rows[j] + cols[i]] - under[o]; if (g > high) high = g; }
    if (high === -Infinity) return;
    lay(x, y, [0, 0, high - p.sink * shape.c * R * 2], 0, 0, GROUND_KINDS.indexOf(what));
  };

  const rod: Dropper["rod"] = (p, what) => {
    let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity, most = 0;
    const ends = p.path.length - 1;
    for (let i = 0; i <= ends; i++) { const [x, y] = p.path[i]; most = Math.max(most, p.radius(i / ends)); l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    const mx = (l + r) / 2, my = (t + b) / 2;
    square(mx, my, (r - l) / 2 + most + m, (b - t) / 2 + most + m);
    from.fill(bw, 0, bh); to.fill(-1, 0, bh);
    // How far each point near it is from its line, and where along it: segment by segment, and in each row only where the line passes.
    for (let s = 0; s < ends; s++) {
      const [ax, ay] = p.path[s], [ex, ey] = p.path[s + 1], ux = ex - ax, uy = ey - ay, ll = ux * ux + uy * uy || 1e-12, wide = most + m, l1 = 1 / Math.sqrt(ll);
      const i0 = Math.max(0, Math.floor((Math.min(ax, ex) - wide) / m) - x0), i1 = Math.min(bw - 1, Math.ceil((Math.max(ax, ex) + wide) / m) - x0), j0 = Math.max(0, Math.floor((Math.min(ay, ey) - wide) / m) - y0), j1 = Math.min(bh - 1, Math.ceil((Math.max(ay, ey) + wide) / m) - y0);
      const sine = Math.abs(uy) * l1, half = sine > 0.05 ? wide / sine : Infinity, lean = half < Infinity ? ux / uy : 0;
      for (let j = j0; j <= j1; j++) {
        const Y = (y0 + j + 0.5) * m - ay, mid = ax + Y * lean, a = half < Infinity ? Math.max(i0, Math.floor((mid - half) / m) - x0) : i0, e = half < Infinity ? Math.min(i1, Math.ceil((mid + half) / m) - x0) : i1;
        for (let i = a; i <= e; i++) {
          const X = (x0 + i + 0.5) * m - ax, k = clamp01((X * ux + Y * uy) / ll), dx = X - ux * k, dy = Y - uy * k, d = Math.sqrt(dx * dx + dy * dy), along = (s + k) / ends, rad = p.radius(along), w = clamp01((rad - d) / m + 0.5) * Math.min(1, (rad * 2) / m), o = j * bw + i;
          if (w <= 0.02 || w < cover[o]) continue;
          const side = d / Math.max(rad, 1e-6), z = side < 1 ? rad * p.high * Math.sqrt(1 - side * side) : 0;
          cover[o] = w; top[o] = z; under[o] = -z; soft2[o] = along; lx[o] = Math.max(-1, Math.min(1, ((Y * ux - X * uy) * l1) / Math.max(rad, 1e-6)));
          if (i < from[j]) from[j] = i;
          if (i > to[j]) to[j] = i;
        }
      }
    }
    const skin = p.skin, skinLevel = skin ? levelFor(skin, Math.max(1e-4, ends * Math.hypot(p.path[1][0] - p.path[0][0], p.path[1][1] - p.path[0][1]))) : null, own = p.own ?? 0.6, rows2 = skin ? skin.sides.length / 2 : 0, dive = p.dive ?? 0, dip = p.radius(0) * p.high;
    for (let j = 0; j < bh; j++) for (let i = from[j], o = j * bw + i; i <= to[j]; i++, o++) {
      if (cover[o] < 0.02) continue;
      const along = soft2[o], X = (x0 + i + 0.5) * m, Y = (y0 + j + 0.5) * m;
      let k = 1 + 0.18 * speckAt(along * 9 + p.seed * 77, p.seed * 31);
      if (p.bark > 0) { const g = speckAt(X * 420, Y * 420) * 0.6 + speckAt(X * 1100, Y * 1100) * 0.4; k *= 1 + g * 0.55 * p.bark; top[o] += g * p.bark * most * 0.14; }
      if (skin && skinLevel) {
        const row = Math.min(rows2 - 1, Math.floor((1 - along) * rows2)), a = skin.sides[row * 2], b = skin.sides[row * 2 + 1], side = lx[o];
        look(skinLevel, a + (b - a) * (0.5 + 0.42 * side), 0.02 + 0.96 * (1 - along));
        if (got[3] > 0.4) {
          const r = got[0] / got[3], g = got[1] / got[3], bl = got[2] / got[3], li = lightOf(r, g, bl) / skin.light, rel = (Math.cbrt(li) - 1) * most * 0.5 * Math.min(1, most / (m * 2));
          cr[o] = (p.tone[0] * li + (r - p.tone[0] * li) * own) * k; cg[o] = (p.tone[1] * li + (g - p.tone[1] * li) * own) * k; cb[o] = (p.tone[2] * li + (bl - p.tone[2] * li) * own) * k;
          top[o] += rel; rg[o] = p.rough; lx[o] = 0; ly[o] = 0;
          if (dive > 0) { const down = dive * dip * (smooth(0.62, 1, along) + 0.9 * smooth(0.14, 0, along)); top[o] -= down; under[o] -= down; }
          continue;
        }
      }
      if (dive > 0) { const down = dive * dip * (smooth(0.62, 1, along) + 0.9 * smooth(0.14, 0, along)); top[o] -= down; under[o] -= down; }
      const T = p.tip ? along * along : 0;
      cr[o] = (p.tone[0] + ((p.tip?.[0] ?? 0) - p.tone[0]) * T) * k; cg[o] = (p.tone[1] + ((p.tip?.[1] ?? 0) - p.tone[1]) * T) * k; cb[o] = (p.tone[2] + ((p.tip?.[2] ?? 0) - p.tone[2]) * T) * k;
      rg[o] = p.rough; lx[o] = 0; ly[o] = 0;
    }
    points = 0;
    const tries = Math.min(MOST, Math.max(6, ends * 5));
    for (let q = 0; q < tries; q++) {
      const f = (q / (tries - 1)) * ends, s = Math.min(ends - 1, Math.floor(f)), k = f - s, x = p.path[s][0] + (p.path[s + 1][0] - p.path[s][0]) * k, y = p.path[s][1] + (p.path[s + 1][1] - p.path[s][1]) * k;
      px[points] = x - mx; py[points] = y - my; pg[points] = height[wrapped(Math.floor(y / m), n) * n + wrapped(Math.floor(x / m), n)] + p.radius(q / (tries - 1)) * p.high; points++;
    }
    if (p.bank || p.dive) {
      softUnder((most / m) * 2 + 1);
      lay(mx, my, [0, 0, 0], 0, (1 - 2 * p.sink) * most * p.high, GROUND_KINDS.indexOf(what), true);
      bankUp(p, p.bank ?? 0, what);
      return;
    }
    const pose = settle(0.5, Math.hypot(r - l, b - t) / 2);
    pose[2] -= p.sink * most * p.high * 2;
    if (p.limp > 0) softAlong(mx, my, points, most * 1.5);
    lay(mx, my, pose, p.limp, p.limp > 0 ? most * p.high : 0, GROUND_KINDS.indexOf(what));
    // (What it touched is wiped here, row by row: the next need not wipe the whole square.)
    for (let j = 0; j < bh; j++) if (to[j] >= from[j]) cover.fill(0, j * bw + from[j], j * bw + to[j] + 1);
    dirty = 0;
  };
  /** Earth lies against what is grown into it: the ground beside a root rises to it. */
  const bankUp = (p: RodLies, high: number, what: GroundKind) => {
    const ends = p.path.length - 1, mine = GROUND_KINDS.indexOf(what), up = new Map<number, number>();
    for (let s = 0; s < ends; s++) {
      const [ax, ay] = p.path[s], [ex, ey] = p.path[s + 1], ux = ex - ax, uy = ey - ay, ll = ux * ux + uy * uy || 1e-12, r0 = p.radius(s / ends), wide = r0 * 2.6 + 0.006;
      const i0 = Math.floor((Math.min(ax, ex) - wide) / m), i1 = Math.ceil((Math.max(ax, ex) + wide) / m), j0 = Math.floor((Math.min(ay, ey) - wide) / m), j1 = Math.ceil((Math.max(ay, ey) + wide) / m);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const o = wrapped(j, n) * n + wrapped(i, n);
        if (kind[o] === mine) continue;
        const X = (i + 0.5) * m - ax, Y = (j + 0.5) * m - ay, k = clamp01((X * ux + Y * uy) / ll), qx = ax + ux * k, qy = ay + uy * k, d = Math.hypot(X - ux * k, Y - uy * k), rad = p.radius((s + k) / ends);
        const t = clamp01((d - rad * 0.8) / (rad * 1.6 + 0.004)), axis = height[wrapped(Math.floor(qy / m), n) * n + wrapped(Math.floor(qx / m), n)];
        const lift = (axis - height[o]) * high * (1 - t) ** 2;
        if (lift > (up.get(o) ?? 0)) up.set(o, lift);
      }
    }
    for (const [o, lift] of up) height[o] += lift;
  };

  const shareOf = (what: GroundKind): number => {
    const k = GROUND_KINDS.indexOf(what), step = Math.max(1, Math.floor((n * n) / 9973));
    let hit = 0, all = 0;
    for (let i = step >> 1; i < n * n; i += step) { if (kind[i] === k) hit++; all++; }
    return hit / all;
  };
  return { sheet, body, stone, rod, shareOf };
}

export { softened };
