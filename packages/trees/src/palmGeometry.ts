// What is drawn of a palm (palm.ts), at each distance: its fronds as leaves laid along them, its fans as
// pleated fans on their stalks, its skirt of dead leaves as shingles round its stem, and its stem as wood.
//
// A feather frond is a ribbon along its rachis, folded up along it in a V (each half a strip of its own, lit
// as it faces), its picture the whole frond from foot to tip; a queen palm's carries a second, drooping pair
// of strips under it, its leaflets in several planes. A fan is a fan of rays round its stalk's end, pleated
// ridge and valley, folded up along its costa, its split tips drooping; its picture laid flat on it. Near,
// all of that; mid, a frond in a few pieces (two crossed planes, the V's two halves); far, in two, a star of
// fronds round the stem. Positions are the variant's own (metres from its foot), as all pieces are: the
// shaders fit, blow and light them.
//
// Plain arithmetic, no three.

import { Builder, FOOT_FAR_SIDES, FOOT_SPLIT_Y, type Pieces, type TierShape } from "./geometry.ts";
import { FOOT_MID_SIDES, FOOT_NEAR_SIDES } from "./grow.ts";
import { FAN_SPREAD, type Frond, PALM_CELL, STEM_BARK, fanPoint, leafletProfile, skirtOut, skirtWeathered } from "./palm.ts";
import { FAN_CENTRE_V, FAN_RADIUS_UV, FAN_STALK_V, cellUv } from "./palmAtlas.ts";
import { STUMP_FOOT_SIDES } from "./roots.ts";
import { type GrownTree } from "./tree.ts";
import { hash01 } from "./variants.ts";

/** How finely a palm is laid at each distance. */
interface PalmTier {
  /** Pieces along a feather frond. */
  segs: number;
  /** A fan's rays (odd: one runs on along its stalk) and rings out from its middle; its stalk's pieces. */
  rays: number;
  rings: number;
  stalk: number;
  /** Panels round a skirt, and whether a queen palm's second rank of leaflets is drawn. */
  panels: number;
  plumose: boolean;
  /** Whether its spears are drawn. */
  spears: boolean;
  /**
   * Whether a fan is drawn as a starburst of its segments (`PALM_CELL.fanFar`) rather than its photograph: a
   * few pixels across, a fan's picture blurs into a disc; its outline should stay a burst of segment tips.
   */
  starburst: boolean;
  /** Whether a skirt is laid in overlapping rows (near), or as one continuous thatch from its top to its foot. */
  shingles: boolean;
}

export const PALM_TIERS: readonly PalmTier[] = [
  { segs: 12, rays: 19, rings: 3, stalk: 3, panels: 9, plumose: true, spears: true, starburst: false, shingles: true },
  { segs: 5, rays: 9, rings: 2, stalk: 1, panels: 7, plumose: true, spears: true, starburst: true, shingles: false },
  { segs: 2, rays: 5, rings: 1, stalk: 1, panels: 5, plumose: false, spears: false, starburst: true, shingles: false },
];

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: number[], b: number[]) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: number[], k: number) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v: number[]): number[] => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const lerp3 = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A frond's frame at a share `s` of its length, between its laid points. */
function frameAt(f: Frond, s: number) {
  const last = f.points.length - 1;
  const x = Math.min(last, Math.max(0, s * last));
  const i = Math.min(last - 1, Math.floor(x));
  const t = x - i;
  return { p: lerp3(f.points[i], f.points[i + 1], t), t: norm(lerp3(f.tangent[i], f.tangent[i + 1], t)), a: norm(lerp3(f.across[i], f.across[i + 1], t)), n: norm(lerp3(f.up[i], f.up[i + 1], t)) };
}

/** The attributes every palm piece carries (see `palmPieces`). */
const SIZES = { position: 3, aNormal: 4, aUv: 4, aLimb: 4, aFrond: 4, aAxis: 4 };

/**
 * The palms' leaves at one distance (`tier`: 0 near, 1 mid, 2 far): every frond, fan and skirt of every palm
 * variant, one run a variant (empty for a tree that is not a palm). Each vertex: `position` where it is;
 * `aNormal` its leaf's facing and the share of the way along its frond; `aUv` where in the palms' atlas, its
 * picture (`PALM_CELL`) and how far it lies across its leaf from the rachis (m, signed); `aLimb` its frond's
 * foot and the variant; `aFrond` the frond's own number, how dead, how light, how freely it moves; `aAxis`
 * which way the frond runs there, and its length.
 */
function frondChainNodes(tree: GrownTree, f: Frond): number[] {
  const sk = tree.skeleton;
  if (f.points.length < 2) return [];
  const p1 = f.points[1];
  let foot = -1;
  let bestD = 1e-4;
  for (let i = 0; i < sk.count; i++) {
    if (sk.order[i] !== 1 || sk.limb[i] !== i) continue;
    const d = Math.hypot(sk.x[i] - p1[0], sk.y[i] - p1[1], sk.z[i] - p1[2]);
    if (d < bestD) {
      bestD = d;
      foot = i;
    }
  }
  if (foot < 0) return [];
  const chain: number[] = [];
  for (let i = foot; i < sk.count && sk.limb[i] === foot; i++) chain.push(i);
  return chain;
}

function nodeAlongChain(chain: readonly number[], s: number, bare = 1): number {
  if (chain.length === 0) return -1;
  const u = Math.min(1, Math.max(0, s / Math.max(bare, 1e-4)));
  return chain[Math.min(chain.length - 1, Math.floor(u * (chain.length - 1) + 0.5))];
}

export function palmPieces(trees: readonly GrownTree[], tier: number): Pieces {
  const b = new Builder(SIZES);
  const T = PALM_TIERS[tier];
  trees.forEach((tree, v) => {
    b.begin();
    const palm = tree.palm;
    if (palm) {
      for (const f of palm.fronds) {
        if (f.cls === "spear" && !T.spears) continue;
        const chain = frondChainNodes(tree, f);
        if (f.hastula) fan(b, f, T, v, chain);
        else feather(b, f, T, v, chain);
      }
      if (palm.skirt) {
        b.setNode(-1);
        skirt(b, tree, T, v);
      }
    }
    b.end();
  });
  return b.done();
}

type Vert = { p: number[]; n: number[]; s: number; uv: number[]; cell: number; lateral: number; foot: number[]; t: number[] };

function put(b: Builder, f: { own: number; dead: number; tone: number; flex: number; length: number }, q: Vert, v: number): number {
  return b.vertex({ position: q.p, aNormal: [...q.n, q.s], aUv: [q.uv[0], q.uv[1], q.cell, q.lateral], aLimb: [...q.foot, v], aFrond: [f.own, f.dead, f.tone, f.flex], aAxis: [...q.t, f.length] });
}

/** A strip of quads between rows of vertices (each row's indices), wound one way. */
function strip(b: Builder, rows: number[][]): void {
  for (let r = 0; r + 1 < rows.length; r++) {
    const A = rows[r];
    const B = rows[r + 1];
    for (let c = 0; c + 1 < A.length; c++) b.index.push(A[c], B[c], B[c + 1], A[c], B[c + 1], A[c + 1]);
  }
}

/** A feather frond: the V of its two ranks of leaflets, each half a strip, and a queen palm's drooping second rank. */
function feather(b: Builder, f: Frond, T: PalmTier, v: number, chain: readonly number[]): void {
  const foot = f.points[0];
  const segs = f.cls === "spear" ? Math.max(2, Math.round(T.segs / 2)) : T.segs;
  const layers: { fold: number; width: number; flip: boolean }[] = [{ fold: f.fold, width: f.width, flip: false }];
  if (f.plumose > 0 && T.plumose) layers.push({ fold: -0.6 * f.fold - 0.44, width: f.width * 0.9 * f.plumose, flip: true });
  for (const layer of layers) {
    for (const side of [-1, 1]) {
      const rows: number[][] = [];
      for (let k = 0; k <= segs; k++) {
        const s = k / segs;
        b.setNode(nodeAlongChain(chain, s));
        const { p, t, a, n } = frameAt(f, s);
        const prof = leafletProfile(s);
        const w = layer.width * prof;
        // (This half's leaflets run out from the rachis, up by the fold; it faces square to them and the rachis.)
        const out = add(scale(a, side * Math.cos(layer.fold)), scale(n, Math.sin(layer.fold)));
        let nn = norm(cross(t, out));
        if (dot(nn, n) < 0) nn = scale(nn, -1);
        const edge = add(p, scale(out, w));
        const vCell = 0.01 + 0.98 * s;
        const uEdge = 0.5 + 0.5 * prof * side * (layer.flip ? -1 : 1);
        const centre = put(b, f, { p, n: nn, s, uv: cellUv(f.cell, 0.5, vCell), cell: f.cell, lateral: 0, foot, t }, v);
        const rim = put(b, f, { p: edge, n: nn, s, uv: cellUv(f.cell, uEdge, vCell), cell: f.cell, lateral: side * w, foot, t }, v);
        rows.push(side < 0 ? [rim, centre] : [centre, rim]);
      }
      strip(b, rows);
    }
  }
}

/** A fan palm's leaf: its stalk, a narrow strip, and its blade, a pleated fan of rays round the stalk's end. */
function fan(b: Builder, f: Frond, T: PalmTier, v: number, chain: readonly number[]): void {
  const foot = f.points[0];
  const cell = T.starburst ? PALM_CELL.fanFar : f.cell;
  // (The stalk: a strip facing up, from its foot to the blade, the picture's own stalk along it.)
  const stalkW = Math.max(0.02, 0.022 * f.length);
  const rows: number[][] = [];
  for (let k = 0; k <= T.stalk; k++) {
    const s = (k / T.stalk) * f.bare;
    b.setNode(nodeAlongChain(chain, s, f.bare));
    const { p, t, a, n } = frameAt(f, s);
    const vC = FAN_STALK_V + (FAN_CENTRE_V - FAN_STALK_V) * (k / T.stalk);
    const row: number[] = [];
    for (const side of [-1, 1]) row.push(put(b, f, { p: add(p, scale(a, side * stalkW)), n, s, uv: cellUv(cell, 0.5 + side * 0.022, vC), cell, lateral: side * stalkW, foot, t }, v));
    rows.push(row);
  }
  strip(b, rows);
  // The blade: rays round the stalk's end, rings out to its rim.
  b.setNode(chain.length > 0 ? chain[chain.length - 1] : -1);
  const d = f.bladeDir!;
  const up = f.bladeUp!;
  const across = norm(cross(up, d));
  const point = (th: number, r: number, pleat: number) => fanPoint(f, th, r, across, pleat);
  const grid: number[][] = [];
  for (let j = 0; j <= T.rings; j++) {
    const r = j === 0 ? 0.03 : j / T.rings;
    const row: number[] = [];
    for (let i = 0; i < T.rays; i++) {
      const th = -FAN_SPREAD + (2 * FAN_SPREAD * i) / (T.rays - 1);
      // (Ridge and valley in turn, as its segments fold; none at its middle, where they meet.)
      const pleat = T.rays >= 9 && j > 0 ? (i % 2 === 0 ? 1 : -1) : 0;
      const p = point(th, r, pleat);
      const dt = 0.02;
      const dr = 0.02;
      const pt = sub(point(th + dt, r, pleat), point(th - dt, r, pleat));
      const pr = sub(point(th, Math.min(1, r + dr), pleat), point(th, Math.max(0, r - dr), pleat));
      let n = norm(cross(pr, pt));
      if (dot(n, up) < 0) n = scale(n, -1);
      const radial = [Math.sin(th), Math.cos(th)];
      const uv = cellUv(cell, 0.5 + FAN_RADIUS_UV * r * radial[0], FAN_CENTRE_V + FAN_RADIUS_UV * r * radial[1]);
      const lateral = dot(sub(p, f.hastula!), across);
      row.push(put(b, f, { p, n, s: f.bare + (1 - f.bare) * r, uv, cell, lateral, foot, t: r < 0.05 ? d : norm(sub(p, f.hastula!)) }, v));
    }
    grid.push(row);
  }
  strip(b, grid);
}


/**
 * A skirt of dead leaves, hanging round the stem from under the green crown: shingles of panels in rows, each
 * row overlapping the one below, each panel the picture of dead leaves hanging side by side, the rows turned
 * against each other so their joins do not line up.
 */
function skirt(b: Builder, tree: GrownTree, T: PalmTier, v: number): void {
  const palm = tree.palm!;
  const sk = palm.skirt!;
  const st = palm.stem;
  const radiusAt = (y: number) => {
    let k = 0;
    while (k + 1 < st.y.length && st.y[k + 1] < y) k++;
    const t = k + 1 < st.y.length ? Math.min(1, Math.max(0, (y - st.y[k]) / Math.max(1e-6, st.y[k + 1] - st.y[k]))) : 0;
    const r = st.radius[k] + (st.radius[Math.min(k + 1, st.y.length - 1)] - st.radius[k]) * t;
    return { r, x: st.x[k], z: st.z[k] };
  };
  const tall = sk.top - sk.bottom;
  const cell = PALM_CELL.skirt;
  // (A skirt's colour: its top's freshly dead leaves tan, the older below weathered to a pale silver-grey:
  // `aFrond.y` from 1 (fresh) to 2 (weathered), engine.ts.)
  if (!T.shingles) {
    // Mid and far, one thatch from its top to its foot: two rings of panels, the outer turned against the inner,
    // its picture's hanging leaves run the whole length (its stalks left out), its foot their ragged tips.
    for (let layer = 0; layer < 2; layer++) {
      const P = T.panels;
      const turn = hash01(layer, v * 13 + 5) * Math.PI * 2 + (layer * Math.PI) / P;
      for (let q = 0; q < P; q++) {
        const a0 = turn + (q / P) * Math.PI * 2;
        const span = ((Math.PI * 2) / P) * 1.45;
        const cols = 2;
        // (Its shoulder in its top tenth, finely; below, as it tapers.)
        const steps = Math.max(2, Math.min(5, Math.round(tall / 2)));
        const ks = [0, 0.04, 0.1, ...Array.from({ length: steps }, (_, j) => 0.1 + (0.9 * (j + 1)) / steps)];
        const grid: number[][] = [];
        const shade = 0.85 + 0.25 * hash01(q + layer * 31, v * 7 + 1);
        const u0 = 0.04 + 0.3 * hash01(q + layer * 7, v + 3);
        for (const fj of ks) {
          const y = sk.top - tall * fj;
          const out = skirtOut(sk, fj) * (layer === 0 ? 1 : 0.8);
          const { r, x: cx, z: cz } = radiusAt(Math.max(0, y));
          const rr = r + out;
          const line: number[] = [];
          for (let i = 0; i <= cols; i++) {
            const a = a0 - span / 2 + (span * i) / cols;
            const p = [cx + Math.cos(a) * rr, Math.max(0.05, y), cz + Math.sin(a) * rr];
            const n = norm([Math.cos(a), 0.3, Math.sin(a)]);
            const uv = cellUv(cell, u0 + (0.62 * i) / cols, 0.66 - 0.65 * fj);
            line.push(put(b, { own: hash01(q, layer * 17 + v), dead: 1 + skirtWeathered(fj, tall), tone: shade, flex: 0.3 + 0.4 * fj, length: tall }, { p, n, s: fj, uv, cell, lateral: 0, foot: [cx, sk.top, cz], t: [0, -1, 0] }, v));
          }
          grid.push(line);
        }
        strip(b, grid);
      }
    }
    return;
  }
  // (Rows of shingles each half over the one below, the upper's foot outside the lower's head, so the skirt
  // reads as one thatch; each row's head tucked in against the stem.)
  const rowH = Math.min(3, Math.max(1.2, tall));
  const rows = Math.max(1, Math.ceil((tall - rowH) / (0.5 * rowH)) + 1);
  for (let row = 0; row < rows; row++) {
    const top = rows === 1 ? sk.top : sk.top - (row * (tall - rowH)) / (rows - 1);
    const k0 = (sk.top - top) / Math.max(tall, 1e-3);
    const turn = hash01(row, v * 13 + 5) * Math.PI * 2;
    const P = T.panels;
    for (let q = 0; q < P; q++) {
      const a0 = turn + (q / P) * Math.PI * 2;
      const span = ((Math.PI * 2) / P) * 1.5;
      const cols = 3;
      const vr = 3;
      const grid: number[][] = [];
      const shade = 0.88 + 0.24 * hash01(q + row * 31, v * 7 + 1);
      // (Each panel its own piece of the picture across, so neighbours do not repeat.)
      const u0 = 0.04 + 0.3 * hash01(q + row * 7, v + 3);
      for (let j = 0; j <= vr; j++) {
        const fj = j / vr;
        const y = top - rowH * fj;
        const kk = Math.min(1, k0 + (rowH / Math.max(tall, 1e-3)) * fj);
        const out = skirtOut(sk, kk);
        const { r, x: cx, z: cz } = radiusAt(Math.max(0, y));
        const rr = r + out * (0.72 + 0.28 * fj);
        const line: number[] = [];
        for (let i = 0; i <= cols; i++) {
          const a = a0 - span / 2 + (span * i) / cols;
          const p = [cx + Math.cos(a) * rr, Math.max(0.05, y), cz + Math.sin(a) * rr];
          const n = norm([Math.cos(a), 0.3, Math.sin(a)]);
          // (The picture's leaves, not their stalks: those are under the row above.)
          const uv = cellUv(cell, u0 + (0.62 * i) / cols, 0.7 - 0.69 * fj);
          // (Older, lower down, greyer and darker.)
          line.push(put(b, { own: hash01(q, row * 17 + v), dead: 1 + skirtWeathered(kk, tall), tone: shade, flex: 0.3 + 0.4 * fj, length: rowH }, { p, n, s: fj, uv, cell, lateral: 0, foot: [cx, top, cz], t: [0, -1, 0] }, v));
        }
        grid.push(line);
      }
      strip(b, grid);
    }
  }
}

/**
 * A palm's stem as wood (geometry.ts `woodPieces` lays it so, for a palm): rings up it as palm.ts set them,
 * its crown shaft swelling round the leaves' feet and closing over at the heart; each ring says what its
 * surface is (`aWood.w`: its bark, a pineapple cut's trimmed leaf bases, or old leaf bases).
 */
export function palmStemInto(b: Builder, tree: GrownTree, shape: TierShape, v: number, footMesh = false): void {
  palmStemEmit(b, b, b, tree, shape, v, footMesh, false);
}

/**
 * Split a palm stem into `bUpper` (`y >= FOOT_SPLIT_Y`), `bFootClose` (128-sided `TreeFoot` range),
 * and `bFootFar` (sparse 20-sided `TreeFoot` range) meeting seamlessly at the first ring `>= FOOT_SPLIT_Y`.
 */
export function palmStemSplitInto(
  bUpper: Builder,
  bFootClose: Builder,
  bFootFar: Builder,
  tree: GrownTree,
  shape: TierShape,
  v: number,
): void {
  palmStemEmit(bUpper, bFootClose, bFootFar, tree, shape, v, true, true);
}

function palmStemEmit(
  bUpper: Builder,
  bFootClose: Builder,
  bFootFar: Builder,
  tree: GrownTree,
  shape: TierShape,
  v: number,
  footMesh: boolean,
  split: boolean,
): void {
  const st = tree.palm!.stem;
  if (shape.woodFrom >= 1) return;
  const baseSides = tree.singleStem && shape.round ? Math.max(shape.sides[0], STUMP_FOOT_SIDES) : shape.sides[0];
  const footSidesLow =
    footMesh && shape.round ? (shape.twig.sides === 2 ? FOOT_NEAR_SIDES : Math.max(baseSides, FOOT_MID_SIDES)) : baseSides;
  const footSidesBlend = footMesh && shape.round && shape.twig.sides === 2 ? 80 : footSidesLow;
  const farFootSides = shape.round ? FOOT_FAR_SIDES : baseSides;
  const n = st.y.length;
  const own = hash01(v, 131);

  const stitchInto = (b: Builder, a: number, na: number, c: number, nc: number) => {
    let i = 0;
    let j = 0;
    while (i < na || j < nc) {
      if (j >= nc || (i < na && (i + 1) / na <= (j + 1) / nc)) {
        b.index.push(a + (i % na), c + (j % nc), a + ((i + 1) % na));
        i++;
      } else {
        b.index.push(a + (i % na), c + (j % nc), c + ((j + 1) % nc));
        j++;
      }
    }
  };

  interface Track {
    b: Builder;
    u: number[];
    last: number;
    lastSides: number;
  }
  const initTrack = (b: Builder): Track => ({ b, u: [1, 0, 0], last: -1, lastSides: 0 });
  const pushRingTo = (
    tr: Track,
    c: number[],
    d: number[],
    r: number,
    slope: number,
    along: number,
    surface: number,
    sides: number,
  ) => {
    tr.u = norm(sub(tr.u, scale(d, dot(tr.u, d))));
    const w = cross(d, tr.u);
    let first = -1;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const e = add(scale(tr.u, Math.cos(a)), scale(w, Math.sin(a)));
      const nrm = norm(sub(e, scale(d, slope)));
      const k = tr.b.vertex({
        position: c,
        aRadial: [...e, r],
        aNormal: nrm,
        aLimb: [0, -1, 0, v],
        aWood: [along, 0, own, surface],
        aFrame: tr.u,
        aAxis: d,
      });
      if (first < 0) first = k;
    }
    if (tr.last >= 0) stitchInto(tr.b, tr.last, tr.lastSides, first, sides);
    tr.last = first;
    tr.lastSides = sides;
  };
  const capTrack = (tr: Track) => {
    if (tr.last < 0) return;
    const k = n - 1;
    const tip = tr.b.vertex({
      position: [st.x[k], st.y[k] + st.radius[k] * 0.3, st.z[k]],
      aRadial: [0, 1, 0, 0],
      aNormal: [0, 1, 0],
      aLimb: [0, -1, 0, v],
      aWood: [st.y[k], 0, own, st.surface[k]],
      aFrame: tr.u,
      aAxis: [0, 1, 0],
    });
    for (let s = 0; s < tr.lastSides; s++) tr.b.index.push(tr.last + s, tip, tr.last + ((s + 1) % tr.lastSides));
  };

  const dirAt = (k: number) =>
    norm(
      sub(
        [st.x[Math.min(n - 1, k + 1)], st.y[Math.min(n - 1, k + 1)], st.z[Math.min(n - 1, k + 1)]],
        [st.x[Math.max(0, k - 1)], st.y[Math.max(0, k - 1)], st.z[Math.max(0, k - 1)]],
      ),
    );

  const rings: { c: number[]; d: number[]; r: number; slope: number; along: number; surface: number }[] = [
    { c: [st.x[0], -0.15, st.z[0]], d: [0, 1, 0], r: st.radius[0] * (footMesh || tree.singleStem ? 1 : 1.05), slope: 0, along: -0.15, surface: STEM_BARK },
  ];
  for (let k = 0; k < n; k++) {
    const d = dirAt(k);
    const dy = st.y[Math.min(n - 1, k + 1)] - st.y[Math.max(0, k - 1)];
    const slope = dy > 1e-4 ? (st.radius[Math.min(n - 1, k + 1)] - st.radius[Math.max(0, k - 1)]) / dy : 0;
    rings.push({ c: [st.x[k], st.y[k], st.z[k]], d, r: st.radius[k], slope: Math.max(-3, Math.min(3, slope)), along: st.y[k], surface: st.surface[k] });
  }

  if (!split) {
    const tr = initTrack(bUpper);
    for (const rg of rings) {
      const sides = footMesh && shape.round && rg.c[1] <= 2.65 ? (rg.c[1] <= 1.65 ? footSidesLow : footSidesBlend) : baseSides;
      pushRingTo(tr, rg.c, rg.d, rg.r, rg.slope, rg.along, rg.surface, sides);
    }
    capTrack(tr);
    return;
  }

  const trUp = initTrack(bUpper);
  const trClose = initTrack(bFootClose);
  const trFar = initTrack(bFootFar);
  const seamIdx = rings.findIndex((rg) => rg.c[1] >= FOOT_SPLIT_Y);
  const footEnd = seamIdx >= 0 ? seamIdx : rings.length - 1;
  let lastFarY = -1e9;
  for (let i = 0; i <= footEnd; i++) {
    const rg = rings[i];
    const isSeam = i === seamIdx;
    const closeSides = isSeam ? baseSides : rg.c[1] <= 2.65 ? (rg.c[1] <= 1.65 ? footSidesLow : footSidesBlend) : baseSides;
    pushRingTo(trClose, rg.c, rg.d, rg.r, rg.slope, rg.along, rg.surface, closeSides);
    const keepFar =
      i === 0 ||
      i === 1 ||
      i === footEnd ||
      Math.abs(rg.c[1] - 1.4) < 0.06 ||
      rg.c[1] - lastFarY >= 0.28;
    if (keepFar) {
      pushRingTo(trFar, rg.c, rg.d, rg.r, rg.slope, rg.along, rg.surface, isSeam ? baseSides : farFootSides);
      lastFarY = rg.c[1];
    }
  }
  if (seamIdx < 0) {
    capTrack(trClose);
    capTrack(trFar);
    return;
  }
  for (let i = seamIdx; i < rings.length; i++) {
    const rg = rings[i];
    pushRingTo(trUp, rg.c, rg.d, rg.r, rg.slope, rg.along, rg.surface, baseSides);
  }
  capTrack(trUp);
}
