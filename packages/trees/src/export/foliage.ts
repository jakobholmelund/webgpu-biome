// A baked tree's leaves for a file. Cambium's crown is thousands of sprays, each an instance of one of three small
// models of a few hundred triangles; written out leaf by leaf that is millions of triangles. So each model is drawn once
// into a picture, from above, from the side and end on, and each spray becomes two or three crossed cards with those
// pictures: what games have grown crowns from for twenty years, here with the tree's own leaves on them. Or, for a film
// or an engine that takes any number of triangles, the leaves themselves.

import { type TwigPrototype } from "../cambium/twigs.ts";
import { type Pixels } from "../mips.ts";
import { type CambiumNativeTwigData } from "../tree.ts";
import { hash01 } from "../variants.ts";
import { type Drawing, type V3, type View, boundsIn, drawCell } from "./draw.ts";
import { type GlbPrimitive } from "./glb.ts";
import { flowerOf } from "../sprays.ts";
import { alphaAt, bleed, linearOf, readAt } from "./picture.ts";
import { type TreeWind } from "./wind.ts";

/** A spray's own frame: x to its side, y up out of it, z on along it from its stalk. Its pictures: from above, from the side, end on. */
export const VIEWS: readonly View[] = [
  { right: [0, 0, 1], up: [1, 0, 0], out: [0, 1, 0] },
  { right: [0, 0, 1], up: [0, -1, 0], out: [1, 0, 0] },
  { right: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1] },
];

export interface LeafStyle {
  /** The leaves' sheet: colour with coverage in alpha; which way they face in x and y, and flowers in alpha. */
  albedo: Pixels;
  normal: Pixels;
  /** What the sheet's colour is multiplied by, and a spray's own wood's colour (linear). */
  gain: [number, number, number];
  wood: [number, number, number];
  /** Where its pictures show flowers or berries: the share of its leaves that keep them. */
  flowers?: number;
}

/** One spray model's picture from one side. */
export interface Card {
  /** Its corners in the spray's frame, going round, seen from its front: from its lower left. */
  corners: V3[];
  /** Its place in the picture: left, top, right, bottom, 0..1. */
  uv: [number, number, number, number];
  out: V3;
  /** How far each corner is out along the spray, 0 at its stalk to 1 at its tip. */
  share: number[];
  /** The share of its rectangle that is leaf, times its area: how much crown it makes. */
  leaf: number;
}

export interface LeafAtlas {
  color: Pixels;
  normal: Pixels;
  /** By model, then view (`VIEWS`). */
  cards: Card[][];
}

/** What is drawn on a card: a spray, or a bough of several. */
export type LeafModel = Pick<TwigPrototype, "position" | "normal" | "uv" | "aLeafMeta"> & { index: ArrayLike<number> };

const LEAF_CUT = 0.3;

/** What a spray model draws at a point: its leaves cut out of their sheet, and its wood plain. */
function drawingOf(model: LeafModel, style: LeafStyle): Drawing {
  const { position: P, normal: N, uv: UV, aLeafMeta: M, index } = model;
  const { albedo, normal: relief, gain, wood, flowers } = style;
  const texel = new Float64Array(4);
  let low = Infinity, high = -Infinity;
  for (let i = 1; i < P.length; i += 3) low = Math.min(low, P[i]), high = Math.max(high, P[i]);
  // (Which way the sheet runs over each leaf: along its breadth and down its length, unit vectors, for its relief.)
  const T = index.length / 3, across = new Float32Array(T * 3), down = new Float32Array(T * 3);
  for (let t = 0; t < T; t++) {
    const i = index[t * 3], j = index[t * 3 + 1], k = index[t * 3 + 2];
    const du1 = UV[j * 2] - UV[i * 2], dv1 = UV[j * 2 + 1] - UV[i * 2 + 1], du2 = UV[k * 2] - UV[i * 2], dv2 = UV[k * 2 + 1] - UV[i * 2 + 1];
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-12) continue;
    const a: number[] = [], b: number[] = [];
    for (let q = 0; q < 3; q++) {
      const e = P[j * 3 + q] - P[i * 3 + q], f = P[k * 3 + q] - P[i * 3 + q];
      a.push((e * dv2 - f * dv1) / det), b.push((f * du1 - e * du2) / det);
    }
    const la = Math.hypot(...a) || 1, lb = Math.hypot(...b) || 1;
    for (let q = 0; q < 3; q++) across[t * 3 + q] = a[q] / la, down[t * 3 + q] = b[q] / lb;
  }
  const uvAt = new Float64Array(2);
  const place = (t: number, b: number, c: number) => {
    const i = index[t * 3] * 2, j = index[t * 3 + 1] * 2, k = index[t * 3 + 2] * 2, a = 1 - b - c;
    uvAt[0] = UV[i] * a + UV[j] * b + UV[k] * c, uvAt[1] = UV[i + 1] * a + UV[j + 1] * b + UV[k + 1] * c;
  };
  const isBlossom = () => flowerOf(texel[0] / 255, texel[1] / 255, texel[2] / 255) > 0.5;
  return {
    position: P,
    index,
    bothSides: true,
    open(t, b, c) {
      const m = index[t * 3] * 4;
      if (M[m] < 0.5) return true;
      place(t, b, c);
      if (alphaAt(albedo, uvAt[0], uvAt[1]) < LEAF_CUT * 255) return false;
      if (flowers === undefined || M[m + 2] <= flowers) return true;
      readAt(albedo, uvAt[0], uvAt[1], texel, true);
      return !isBlossom();
    },
    shade(t, b, c, color, normal) {
      const i = index[t * 3], j = index[t * 3 + 1], k = index[t * 3 + 2], a = 1 - b - c;
      for (let q = 0; q < 3; q++) normal[q] = N[i * 3 + q] * a + N[j * 3 + q] * b + N[k * 3 + q] * c;
      if (M[i * 4] < 0.5) {
        for (let q = 0; q < 3; q++) color[q] = wood[q];
      } else {
        place(t, b, c);
        readAt(albedo, uvAt[0], uvAt[1], texel, true);
        // (Each leaf a little its own colour, and those under others a little darker, as the crown's light has them; a
        // flower keeps its photograph's.)
        const own = (M[i * 4 + 2] - 0.5) * 0.18, y = P[i * 3 + 1] * a + P[j * 3 + 1] * b + P[k * 3 + 1] * c;
        const deep = 0.78 + 0.22 * Math.min(1, Math.max(0, (y - low) / Math.max(1e-3, high - low)) * 1.4);
        const plain = flowers !== undefined && isBlossom();
        for (let q = 0; q < 3; q++) color[q] = linearOf(Math.round(texel[q])) * (plain ? 1 : gain[q] * (1 + own * (q === 0 ? 0.45 : q === 1 ? 0.85 : -0.35))) * deep;
        readAt(relief, uvAt[0], uvAt[1], texel);
        const x = ((texel[0] / 255) * 2 - 1) * 0.6, d = ((texel[1] / 255) * 2 - 1) * 0.6;
        for (let q = 0; q < 3; q++) normal[q] += across[t * 3 + q] * x - down[t * 3 + q] * d;
      }
      const l = Math.hypot(normal[0], normal[1], normal[2]) || 1;
      normal[0] /= l, normal[1] /= l, normal[2] /= l;
    },
  };
}

/** Rectangles (metres) laid in rows into a square of `size` texels, as large as they go: each one's left and top, and texels to a metre. */
function lay(sizes: readonly [number, number][], size: number, gap: number): { scale: number; at: [number, number][] } {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1]);
  const tried = (scale: number): [number, number][] | null => {
    const at: [number, number][] = new Array(sizes.length);
    // (A shelf's room is filled by whatever still fits it, not only by the next in turn.)
    const left = [...order];
    let y = gap;
    while (left.length) {
      let x = gap, tall = 0;
      for (let k = 0; k < left.length; ) {
        const i = left[k], w = Math.ceil(sizes[i][0] * scale), h = Math.ceil(sizes[i][1] * scale);
        if (x + w + gap <= size && (tall === 0 || h <= tall)) {
          at[i] = [x, y];
          x += w + gap;
          tall = Math.max(tall, h);
          left.splice(k, 1);
        } else k++;
      }
      if (tall === 0) return null;
      y += tall + gap;
      if (y > size) return null;
    }
    return at;
  };
  let lo = 1, hi = 20000;
  for (let k = 0; k < 40; k++) {
    const m = (lo + hi) / 2;
    if (tried(m)) lo = m;
    else hi = m;
  }
  return { scale: lo, at: tried(lo)! };
}

/** Every spray model's pictures in one, `size` texels square. */
export function leafAtlas(models: readonly LeafModel[], style: LeafStyle, size: number): LeafAtlas {
  const color: Pixels = { data: new Uint8Array(size * size * 4), width: size, height: size };
  const normal: Pixels = { data: new Uint8Array(size * size * 4), width: size, height: size };
  for (let i = 0; i < size * size; i++) normal.data.set([128, 128, 255, 255], i * 4);
  const boxes = models.flatMap((m) => VIEWS.map((view) => boundsIn(view, m.position)));
  const laid = lay(boxes.map((b) => [Math.max(0.02, b[2] - b[0]), Math.max(0.02, b[3] - b[1])]), size, Math.max(4, size >> 8));
  const cards = models.map((model, m) => {
    const drawing = drawingOf(model, style);
    const middle: V3 = [0, 0, 0];
    let near = Infinity, far = -Infinity;
    for (let i = 0; i < model.position.length; i++) middle[i % 3] += model.position[i] / (model.position.length / 3);
    for (let i = 2; i < model.position.length; i += 3) near = Math.min(near, model.position[i]), far = Math.max(far, model.position[i]);
    return VIEWS.map((view, v): Card => {
      const box = boxes[m * VIEWS.length + v], [x, y] = laid.at[m * VIEWS.length + v];
      const w = Math.max(2, Math.floor((box[2] - box[0]) * laid.scale)), h = Math.max(2, Math.floor((box[3] - box[1]) * laid.scale));
      const share = drawCell(view, box, [drawing], color, normal, x, y, w, h);
      const depth = middle[0] * view.out[0] + middle[1] * view.out[1] + middle[2] * view.out[2];
      const corner = (a: number, b: number): V3 => [0, 1, 2].map((k) => view.right[k] * a + view.up[k] * b + view.out[k] * depth) as V3;
      const corners = [corner(box[0], box[1]), corner(box[2], box[1]), corner(box[2], box[3]), corner(box[0], box[3])];
      return {
        corners,
        share: corners.map((c) => (c[2] - near) / Math.max(1e-6, far - near)),
        uv: [x / size, y / size, (x + w) / size, (y + h) / size],
        out: view.out,
        leaf: share * (box[2] - box[0]) * (box[3] - box[1]),
      };
    });
  });
  // (A card's thin edges are averaged away as it shrinks; a little more of them is kept to begin with.)
  for (let i = 3; i < color.data.length; i += 4) color.data[i] = Math.min(255, Math.round(color.data[i] * 1.25));
  bleed(color);
  return { color, normal, cards };
}

/** A spray's own frame in the tree's: to its side, up out of it, on along it. */
function frameOf(tw: CambiumNativeTwigData, i: number): [V3, V3, V3] {
  const unit = (x: number, y: number, z: number): V3 => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  const f = unit(tw.dx[i], tw.dy[i], tw.dz[i]);
  const s = unit(tw.upy[i] * f[2] - tw.upz[i] * f[1] + 1e-5, tw.upz[i] * f[0] - tw.upx[i] * f[2], tw.upx[i] * f[1] - tw.upy[i] * f[0]);
  return [s, [f[1] * s[2] - f[2] * s[1], f[2] * s[0] - f[0] * s[2], f[0] * s[1] - f[1] * s[0]], f];
}

/** A leaf's share of the open sky, as a colour: the crown's inside is darker, whatever an engine's own shadows do. */
function lightOf(tw: CambiumNativeTwigData, i: number): [number, number, number] {
  const open = Math.min(1, Math.max(0, 0.45 * (tw.sky[i] || 0) + 0.65 * (tw.crownShell[i] || 0)));
  const l = 0.62 + 0.38 * open, own = (hash01(i, 401) - 0.5) * 0.22;
  return [l * (0.95 + own * 0.45), l * (0.95 + own * 0.2), l * (0.95 - own * 0.35)];
}

/** `count` of the sprays, spread evenly and more of them from the crown's outside, always the same ones. */
function chosen(tw: CambiumNativeTwigData, all: readonly number[], count: number): number[] {
  if (count >= all.length) return [...all];
  const key = (i: number) => Math.max(1e-9, hash01(i, 173)) ** (1 / (0.35 + (tw.crownShell[i] || 0)));
  return all.map((i) => [key(i), i]).sort((a, b) => b[0] - a[0]).slice(0, count).map(([, i]) => i).sort((a, b) => a - b);
}

class Leaves {
  position: number[] = [];
  normal: number[] = [];
  uv: number[] = [];
  color: number[] = [];
  uv1: number[] = [];
  uv2: number[] = [];
  index: number[] = [];
  private readonly w = [0, 0, 0, 0];
  private readonly wind: TreeWind;
  constructor(wind: TreeWind) {
    this.wind = wind;
  }
  get count(): number {
    return this.position.length / 3;
  }
  point(at: readonly number[], n: readonly number[], u: number, v: number, c: readonly number[], node: number, on: number, share: number): number {
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    this.position.push(at[0], at[1], at[2]);
    this.normal.push(n[0] / l, n[1] / l, n[2] / l);
    this.uv.push(u, v);
    this.color.push(c[0], c[1], c[2]);
    this.wind.spray(node, at[1], on, share, this.w);
    this.uv1.push(this.w[0], this.w[1]);
    this.uv2.push(this.w[2], this.w[3]);
    return this.count - 1;
  }
  done(material: number): GlbPrimitive {
    return { material, position: Float32Array.from(this.position), normal: Float32Array.from(this.normal), uv: Float32Array.from(this.uv), color: Float32Array.from(this.color), uv1: Float32Array.from(this.uv1), uv2: Float32Array.from(this.uv2), index: Uint32Array.from(this.index) };
  }
}

/** How far a crown of fewer sprays grows each, at most: past this they show as single leaves of a giant. */
const MOST_GROWN = 1.6;

/** Where a card stands, and the light and the wind there. */
export interface Place {
  at: V3;
  /** Its own frame: to its side, up out of it, on along it. */
  frame: [V3, V3, V3];
  scale: number;
  /** Which way the crown faces there, and how much of the light it has. */
  lobe: number[];
  light: number[];
  node: number;
  /** Which of the atlas's models. */
  model: number;
}

/** A frame turned about its own length by `angle`. */
const rolled = ([s, u, f]: [V3, V3, V3], angle: number): [V3, V3, V3] => {
  const c = Math.cos(angle), d = Math.sin(angle);
  return [[0, 1, 2].map((q) => s[q] * c + u[q] * d) as V3, [0, 1, 2].map((q) => u[q] * c - s[q] * d) as V3, f];
};

/**
 * The sprays that stand for the crown on `count` places: all of them, or the fewer grown to cover for the rest. `roll`
 * turns each about its own length, by up to so much to either side (radians): a sprig with leaves all round it is no
 * flat thing, and drawn on a card that lies as it does, a bush's level sprigs stood over each other like shelves.
 */
export function sprayPlaces(tw: CambiumNativeTwigData, sprays: readonly number[], count: number, models: number, roll = 0): Place[] {
  const kept = chosen(tw, sprays, Math.max(1, count));
  const grow = Math.min(MOST_GROWN, Math.sqrt(sprays.length / Math.max(1, kept.length)));
  return kept.map((i) => {
    const frame = rolled(frameOf(tw, i), (hash01(i, 827) * 2 - 1) * roll), f = frame[2];
    // (Grown about its middle, not from its stalk, or the crown's outline grows with it.)
    const back = tw.scale[i] * (grow - 1) * 0.5;
    return { at: [tw.x[i] - f[0] * back, tw.y[i] - f[1] * back, tw.z[i] - f[2] * back], frame, scale: tw.scale[i] * grow, lobe: [tw.lobeNx[i], tw.lobeNy[i], tw.lobeNz[i]], light: lightOf(tw, i), node: tw.nodeIndex[i], model: tw.variant[i] % models };
  });
}

/** Whether a crown of `sprays` on `count` places is better drawn as boughs, several sprays to a card with their leaves their own size. */
export const asBoughs = (sprays: number, count: number): boolean => sprays > count * MOST_GROWN ** 2;

/**
 * The crown gathered into `count` boughs, each the sprays nearest one another, and `kinds` of them as models to draw: the
 * others are close enough alike to wear one of those, at their own size.
 */
export function boughPlaces(tw: CambiumNativeTwigData, sprays: readonly number[], near: readonly TwigPrototype[], count: number, kinds = 4): { places: Place[]; models: LeafModel[] } {
  const seeds = chosen(tw, sprays, Math.max(1, count)), n = seeds.length;
  const cx = Float32Array.from(seeds, (i) => tw.x[i]), cy = Float32Array.from(seeds, (i) => tw.y[i]), cz = Float32Array.from(seeds, (i) => tw.z[i]);
  const home = new Int32Array(sprays.length);
  for (let round = 0; round < 4; round++) {
    const sum = new Float64Array(n * 4);
    sprays.forEach((i, k) => {
      let least = Infinity, best = 0;
      const x = tw.x[i], y = tw.y[i], z = tw.z[i];
      for (let c = 0; c < n; c++) {
        const d = (x - cx[c]) ** 2 + (y - cy[c]) ** 2 + (z - cz[c]) ** 2;
        if (d < least) least = d, best = c;
      }
      home[k] = best;
      sum[best * 4] += x, sum[best * 4 + 1] += y, sum[best * 4 + 2] += z, sum[best * 4 + 3]++;
    });
    for (let c = 0; c < n; c++) if (sum[c * 4 + 3] > 0) cx[c] = sum[c * 4] / sum[c * 4 + 3], cy[c] = sum[c * 4 + 1] / sum[c * 4 + 3], cz[c] = sum[c * 4 + 2] / sum[c * 4 + 3];
  }
  const members: number[][] = Array.from({ length: n }, () => []);
  sprays.forEach((i, k) => members[home[k]].push(i));
  // (How far a spray's own leaves reach.)
  const reach = near.map((m) => m.position.reduce((far, _, i, p) => (i % 3 ? far : Math.max(far, Math.hypot(p[i], p[i + 1], p[i + 2]))), 0));
  const boughs = members.filter((m) => m.length > 0).map((list) => {
    const mean = (f: (i: number) => number) => list.reduce((s, i) => s + f(i), 0) / list.length;
    const frames = list.map((i) => frameOf(tw, i));
    const sum = (k: number): V3 => [0, 1, 2].map((q) => frames.reduce((s, f) => s + f[k][q], 0)) as V3;
    const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    const f = unit(sum(2)), up = sum(1);
    const s = unit([up[1] * f[2] - up[2] * f[1] + 1e-5, up[2] * f[0] - up[0] * f[2], up[0] * f[1] - up[1] * f[0]]);
    const u: V3 = [f[1] * s[2] - f[2] * s[1], f[2] * s[0] - f[0] * s[2], f[0] * s[1] - f[1] * s[0]];
    // (Its middle is its leaves', not its stalks'.)
    const at = [0, 1, 2].map((q) => mean((i) => [tw.x, tw.y, tw.z][q][i]) + list.reduce((t, i, k) => t + frames[k][2][q] * tw.scale[i] * reach[tw.variant[i] % near.length] * 0.5, 0) / list.length) as V3;
    const size = Math.sqrt(mean((i) => (tw.x[i] - at[0]) ** 2 + (tw.y[i] - at[1]) ** 2 + (tw.z[i] - at[2]) ** 2)) + mean((i) => tw.scale[i] * reach[tw.variant[i] % near.length]) * 0.5;
    const middle = list.reduce((a, b) => (Math.hypot(tw.x[a] - at[0], tw.y[a] - at[1], tw.z[a] - at[2]) <= Math.hypot(tw.x[b] - at[0], tw.y[b] - at[1], tw.z[b] - at[2]) ? a : b));
    const light = [0, 1, 2].map((q) => mean((i) => lightOf(tw, i)[q]));
    return { list, frames, at, frame: [s, u, f] as [V3, V3, V3], size, lobe: [mean((i) => tw.lobeNx[i]), mean((i) => tw.lobeNy[i]), mean((i) => tw.lobeNz[i])], light, node: tw.nodeIndex[middle] };
  });
  // The ones to draw: fuller than most, and a little apart in size, so that none stands for one twice as large.
  const full = [...boughs].sort((a, b) => b.list.length / b.size ** 2 - a.list.length / a.size ** 2).slice(Math.floor(boughs.length * 0.08), Math.max(kinds, Math.ceil(boughs.length * 0.45))).sort((a, b) => a.size - b.size);
  const drawn = Array.from({ length: Math.min(kinds, full.length) }, (_, k) => full[Math.floor(((k + 0.5) * full.length) / Math.min(kinds, full.length))]);
  const models = drawn.map((b): LeafModel => {
    const parts = b.list.map((i) => near[tw.variant[i] % near.length]);
    const V = parts.reduce((s, p) => s + p.position.length / 3, 0), T = parts.reduce((s, p) => s + p.index.length, 0);
    const m = { position: new Float32Array(V * 3), normal: new Float32Array(V * 3), uv: new Float32Array(V * 2), aLeafMeta: new Float32Array(V * 4), index: new Uint32Array(T) };
    let v = 0, t = 0;
    parts.forEach((p, k) => {
      const i = b.list[k], own = b.frames[k], off = [tw.x[i] - b.at[0], tw.y[i] - b.at[1], tw.z[i] - b.at[2]];
      for (let j = 0; j < p.index.length; j++) m.index[t++] = p.index[j] + v;
      m.uv.set(p.uv, v * 2), m.aLeafMeta.set(p.aLeafMeta, v * 4);
      for (let j = 0; j < p.position.length; j += 3) for (const [from, to, place] of [[p.position, m.position, 1], [p.normal, m.normal, 0]] as const) {
        const w = [0, 1, 2].map((q) => (own[0][q] * from[j] + own[1][q] * from[j + 1] + own[2][q] * from[j + 2]) * (place ? tw.scale[i] : 1) + (place ? off[q] : 0));
        for (let q = 0; q < 3; q++) to[v * 3 + j + q] = w[0] * b.frame[q][0] + w[1] * b.frame[q][1] + w[2] * b.frame[q][2];
      }
      v += p.position.length / 3;
    });
    return m;
  });
  const places = boughs.map((b, k): Place => {
    // (One of the two nearest it in size, by turns.)
    const order = drawn.map((_, q) => q).sort((p, q) => Math.abs(drawn[p].size - b.size) - Math.abs(drawn[q].size - b.size));
    const model = order[Math.min(order.length - 1, hash01(k, 613) < 0.6 ? 0 : 1)];
    return { at: b.at, frame: b.frame, scale: Math.min(1.5, Math.max(0.6, b.size / drawn[model].size)), lobe: b.lobe, light: b.light, node: b.node, model };
  });
  return { places, models };
}

/** How far each side of a card lies from the middle of it (m). */
export const APART = 0.001;

/** The cards that stand at one place, by model. */
const cardsAt = (atlas: LeafAtlas, views: number): Card[][] =>
  // (The pictures with most leaf in them first: a flat spray's edge says little.)
  atlas.cards.map((cards) => [...cards].sort((a, b) => b.leaf - a.leaf).slice(0, views).filter((c, k, l) => k === 0 || c.leaf > 0.12 * l[0].leaf));

/**
 * The crown as cards, `views` crossed ones at each place. Each side of a card is its own two triangles (`bothSides`), both
 * lit as the crown is there: a reader that draws one surface from both sides turns the light round on its back, and half
 * a crown goes dark. The two lie a hair apart (`APART`): in one place each would shade the other wherever light is
 * followed ray by ray, and in Blender's Cycles a crown came out black.
 */
export function leafCards(places: readonly Place[], atlas: LeafAtlas, wind: TreeWind, views: number, material: number, bothSides: boolean): GlbPrimitive {
  const best = cardsAt(atlas, views);
  const out = new Leaves(wind);
  for (const { at: from, frame: [s, u, f], scale: k, lobe, light, node, model } of places) {
    for (const card of best[model]) {
      const face = [0, 1, 2].map((q) => s[q] * card.out[0] + u[q] * card.out[1] + f[q] * card.out[2]);
      const at = card.corners.map((c) => from.map((x, q) => x + (s[q] * c[0] + u[q] * c[1] + f[q] * c[2]) * k));
      const mid = [0, 1, 2].map((q) => (at[0][q] + at[1][q] + at[2][q] + at[3][q]) / 4);
      const uv = [[card.uv[0], card.uv[3]], [card.uv[2], card.uv[3]], [card.uv[2], card.uv[1]], [card.uv[0], card.uv[1]]];
      const front = face[0] * lobe[0] + face[1] * lobe[1] + face[2] * lobe[2] >= 0;
      for (const side of bothSides ? [1, -1] : [front ? 1 : -1]) {
        const ids = at.map((middle, c) => {
          const p = bothSides ? middle.map((x, q) => x + face[q] * side * APART) : middle;
          // (Lit mostly as the bough it is on and as the sky above has it, a little as itself, and a little rounded, as a
          // tuft is: a crown passes light on, and one lit by its boughs alone is black on the side away from the sun.)
          const puff = p.map((x, q) => x - mid[q]), pl = Math.hypot(...puff) || 1;
          const n = [0, 1, 2].map((q) => lobe[q] * 0.65 + (q === 1 ? 0.7 : 0) + face[q] * side * 0.25 + (puff[q] / pl) * 0.35);
          return out.point(p, n, uv[c][0], uv[c][1], light, node, Math.max(0, card.corners[c][2] * k), card.share[c]);
        });
        if (side > 0) out.index.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
        else out.index.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
      }
    }
  }
  return out.done(material);
}

/** The crown leaf by leaf, two flat triangles a leaf (`flat`), with the slender wood they sit on (`near`'s), in at most `triangles`. */
export function leafMesh(tw: CambiumNativeTwigData, sprays: readonly number[], near: readonly TwigPrototype[], flat: readonly TwigPrototype[], wind: TreeWind, triangles: number, materials: { leaves: number; wood: number }, woodTint: readonly number[]): GlbPrimitive[] {
  const trianglesOf = (m: TwigPrototype, leaf: boolean): number[] => {
    const list: number[] = [];
    // (A flat model's wood is ribbons that only the engine turns to the eye, told by a radius under 0.)
    for (let t = 0; t < m.index.length; t += 3) if (m.aLeafMeta[m.index[t] * 4] >= 0.5 === leaf) list.push(m.index[t], m.index[t + 1], m.index[t + 2]);
    return list;
  };
  const leaf = flat.map((m) => trianglesOf(m, true)), wood = near.map((m) => trianglesOf(m, false));
  const each = Math.max(...leaf.map((l, k) => (l.length + wood[k].length) / 3));
  const kept = chosen(tw, sprays, Math.max(1, Math.floor(triangles / each)));
  const grow = Math.min(MOST_GROWN, Math.sqrt(sprays.length / Math.max(1, kept.length)));
  const parts = [new Leaves(wind), new Leaves(wind)];
  for (const i of kept) {
    const [s, u, f] = frameOf(tw, i), k = tw.scale[i] * grow, light = lightOf(tw, i), kind = tw.variant[i] % near.length;
    const lobe = [tw.lobeNx[i], tw.lobeNy[i], tw.lobeNz[i]];
    [[flat[kind], leaf[kind]] as const, [near[kind], wood[kind]] as const].forEach(([m, list], part) => {
      const to = parts[part], seen = new Map<number, number>();
      for (const v of list) {
        let id = seen.get(v);
        if (id === undefined) {
          const p = [m.position[v * 3], m.position[v * 3 + 1], m.position[v * 3 + 2]], n = [m.normal[v * 3], m.normal[v * 3 + 1], m.normal[v * 3 + 2]];
          const at = [tw.x[i], tw.y[i], tw.z[i]].map((x, q) => x + (s[q] * p[0] + u[q] * p[1] + f[q] * p[2]) * k);
          const own = [0, 1, 2].map((q) => s[q] * n[0] + u[q] * n[1] + f[q] * n[2] + (part === 0 ? lobe[q] * 0.8 : 0));
          const tint = part === 0 ? light : light.map((c, q) => c * Math.min(1, woodTint[q]));
          id = to.point(at, own, m.uv[v * 2], m.uv[v * 2 + 1], tint, tw.nodeIndex[i], Math.max(0, p[2] * k), part === 0 ? p[2] : 0);
          seen.set(v, id);
        }
        to.index.push(id);
      }
    });
  }
  return [parts[0].done(materials.leaves), parts[1].done(materials.wood)].filter((p) => p.index.length > 0);
}
