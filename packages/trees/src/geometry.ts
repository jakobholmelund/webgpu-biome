// What is drawn of a grown tree, at each distance: its wood as tubes and its
// clumps of leaves as dabs, many and small close to, few and broad far off.
//
// Every variant's pieces at one distance go into one buffer, one after
// another, so one mesh draws them all: the graphics card draws each
// variant's range once for every tree of it that it found in view (see
// engine.ts). Positions are the variant's own, in metres from its foot; the
// shaders fit them to each tree.
//
// A dab's corners all carry the dab's centre: it is turned to face the eye
// in the shader, and lit as one thing, the way a brush lays a dab.

import { SWELL_TOP, groundUnder, widening } from "./cambium/slope.ts";
import { FOOT_MID_SIDES, FOOT_NEAR_SIDES, FOOT_SHRUB_SIDES, TREE_FOOT_HEIGHT, flareHeight } from "./grow.ts";
import { joinForkSurface, planJoinedForks } from "./joinedForks.ts";
import { forkRing, forkSections, steerForks, type ForkRing } from "./forkSection.ts";
import { closeShoot, graftShoot, type ShootDetail } from "./closeShoots.ts";
import { FITTED_FROM, FOOT_STRIDE, type FootRing, type LimbFeet, limbFeet, type StemSwell } from "./limbFoot.ts";
import { palmStemInto, palmStemSplitInto } from "./palmGeometry.ts";
import { hash01 } from "./variants.ts";
import { shootAtClump } from "./canopy.ts";
import { type CambiumNativeData, type GrownTree, type TreeGrafts } from "./tree.ts";

/** How each distance draws a tree. */
export interface TierShape {
  /** Dabs to a clump of leaves (0: the clumps are gathered into `gather` broad dabs instead). */
  dabsPerClump: number;
  /** How big a dab is beside its clump. */
  dabSize: number;
  /** With dabsPerClump 0: how many broad dabs the whole crown is gathered into. */
  gather: number;
  /** Wood thinner than this share of the trunk is not drawn. 1 or more: no wood, only a stroke for the trunk. */
  woodFrom: number;
  /** Sides to a tube of wood: the trunk's, and the thinnest's (between, by its radius to the trunk's to the 3/4). */
  sides: [number, number];
  /** The most a tube of thick wood turns between two of its rings (degrees); thin wood a little further. */
  turn: number;
  /** The most rings a piece of wood between two nodes is cut into: thick wood's, and thin's. */
  rings: [number, number];
  /**
   * A twig's (wood thinner than `TWIG`): its sides (2: a ribbon turned to the eye, `woodPieces`), the most rings
   * to a piece of it, and the most it turns between two (degrees). Most of a near tree's wood is twigs, a pixel
   * or two across even close to: near, a ribbon of two vertices a ring where its tube had four, and its rings
   * every 20 degrees of its turning where they were every 14.
   */
  twig: { sides: number; rings: number; turn: number };
  /** Rounded wood: a collar where a limb leaves its parent, buttresses round a stem's foot. */
  round: boolean;
  /**
   * A Cambium tree's thick limbs grow out of the wood they leave: each stands on a foot fitted to it (`limbFoot.ts`)
   * instead of a collar, and a trunk that ends in its limbs opens into them. The realistic look's (`tierShapesOf`).
   */
  fitted?: boolean;
  /** Thick wood's lines as they come, not evened out (`evenOut`): what a tree's growth looks at to find limbs that cross. */
  uneven?: boolean;
  /**
   * How a Cambium tree's wood is made light further off (`leanRings`, `woodPieces`); not given, or another grower's
   * tree: every ring of it is drawn. As shares of the tree's height, so each is so many pixels on a tree drawn so many
   * tall: how far its sides may stray from where all its rings would put them, and the most between two rings; the
   * radius under which it is a ribbon and not a tube, and over which a tube has `sides[0]` sides and not five.
   */
  lean?: { stray: number; piece: number; ribbon: number; stout: number };
}

// (Near, all the wood: every leaf grows from a twig, and a twig left out leaves its leaves in the air and the
// branch it grew on ending bare. A twig thinner than a pixel is shrunk away in the shader (engine.ts
// `keepThin`). Mid, the branches that are still a pixel or so across where a tree is handed to it, reaching
// up into the leaves; its twigs would be under a pixel there, and only cost.)
export const TIER_SHAPES: readonly TierShape[] = [
  { dabsPerClump: 3, dabSize: 1.0, gather: 0, woodFrom: 0, sides: [16, 4], turn: 9, rings: [8, 3], twig: { sides: 2, rings: 3, turn: 20 }, round: true },
  { dabsPerClump: 0, dabSize: 1, gather: 56, woodFrom: 0.1, sides: [7, 3], turn: 18, rings: [3, 1], twig: { sides: 3, rings: 1, turn: 28.8 }, round: false, lean: { stray: 0.0014, piece: 0.2, ribbon: 0.006, stout: 0.014 } },
  { dabsPerClump: 0, dabSize: 1, gather: 16, woodFrom: 9, sides: [3, 3], turn: 30, rings: [1, 1], twig: { sides: 3, rings: 1, turn: 48 }, round: false },
];

/** The same for the realistic look (`fitted`). */
export const FITTED_SHAPES: readonly TierShape[] = TIER_SHAPES.map((s) => ({ ...s, fitted: true }));

/**
 * The shapes a look's trees are drawn with. (The drawn looks paint a limb's bark along it, right to its end, and are
 * made for a collar, which flares into the wood it leaves: close by, a foot's edge cut those strokes off, and the limb
 * looked blunt.)
 */
export const tierShapesOf = (real: boolean): readonly TierShape[] => (real ? FITTED_SHAPES : TIER_SHAPES);

/** Side subdivisions round the trunk foot when `stump` is active (`R * (1 - cos(pi / 40))` = 1.9 mm at R = 0.63 m). */
export const STUMP_FOOT_SIDES = 40;

/** Raile (1982, USDA FS NC-224 eq. 2) breast height (4.5 ft in metres). */
export const RAILE_BH = 1.3716;

/** A run of one variant's pieces in a buffer: what one indirect draw draws. */
export interface Range {
  firstIndex: number;
  indexCount: number;
  baseVertex: number;
  /**
   * Wood's bands (`WOOD_BANDS`; a lean tier's, `LEAN_THIN`), thickest first: for each, the indices and the vertices from the
   * run's first up to and with that band (the last band's are the run's own).
   */
  bands?: { indexCount: number; vertexCount: number }[];
  /** Cards occupy the prefix, physical shoots the suffix. Bounds enclose their attachment points in tree space. */
  close?: { cardIndexCount: number; radius: number; minY: number; maxY: number };
}

/** Plain arrays for a buffer of pieces, and where each variant's run of them is. */
export interface Pieces {
  attributes: Record<string, { array: Float32Array; size: number; halfBits?: Uint16Array }>;
  index: Uint32Array | Uint16Array;
  ranges: Range[];
  /** Optional CPU-only skeleton node index per vertex (`-1` none, `-2` procedural root) for exact bone binding. */
  vertexNodes?: Int32Array;
}

export class Builder {
  /**
   * Each attribute's numbers so far, in typed arrays that grow as they fill: the near wood lays some millions of
   * numbers a course, and as arrays of numbers, each vertex an object of arrays, laying them was half its time.
   * `filled[k]` is how many of `floats[k]` are laid. As 32-bit floats, each number rounded as it is laid, as `done`
   * would round it; as doubles (`exact`), rounded only by `done`, for a builder that reads its numbers back as it
   * goes (the sheets', `coverEnds`): half the memory where they are not.
   */
  readonly floats: Record<string, Float64Array | Float32Array> = {};
  readonly filled: Record<string, number> = {};
  readonly index: number[] = [];
  readonly ranges: Range[] = [];
  vertices = 0;
  /** Where the variant being built starts: its first index and vertex. */
  start = { index: 0, vertex: 0 };
  // (Not a parameter property: node runs this file's tests by stripping its types, which those are not.)
  readonly sizes: Record<string, number>;
  /** The attributes by number (`slot`), for laying numbers without looking them up by name. */
  private readonly names: string[];
  private readonly data: (Float64Array | Float32Array)[];
  private readonly Store: Float64ArrayConstructor | Float32ArrayConstructor;
  private readonly at: number[];
  private nodeBuf = new Int32Array(1024).fill(-1);
  private curNode = -1;
  constructor(sizes: Record<string, number>, how: { exact?: boolean } = {}) {
    this.sizes = sizes;
    this.names = Object.keys(sizes);
    this.Store = how.exact ? Float64Array : Float32Array;
    this.data = this.names.map((k) => new this.Store(1024 * sizes[k]));
    this.at = this.names.map(() => 0);
    this.names.forEach((k, i) => {
      Object.defineProperty(this.floats, k, { get: () => this.data[i], enumerable: true });
      Object.defineProperty(this.filled, k, { get: () => this.at[i], enumerable: true });
    });
  }
  /** Set the active skeleton node index recorded for subsequently emitted vertices. */
  setNode(node: number): void {
    this.curNode = node;
  }
  /** Skeleton node recorded for a vertex numbered from the current variant's first. */
  nodeOf(localVertex: number): number {
    return this.nodeBuf[this.start.vertex + localVertex];
  }
  private putNode(vertexIndex: number): void {
    if (vertexIndex >= this.nodeBuf.length) {
      const next = new Int32Array(Math.max(vertexIndex + 1, 2 * this.nodeBuf.length));
      next.fill(-1);
      next.set(this.nodeBuf);
      this.nodeBuf = next;
    }
    this.nodeBuf[vertexIndex] = this.curNode;
  }
  /** An attribute's number, for `putAt`. */
  slot(k: string): number {
    return this.names.indexOf(k);
  }
  /** Room in an attribute's numbers for `more` of them. */
  private room(i: number, more: number): Float64Array | Float32Array {
    let a = this.data[i];
    const need = this.at[i] + more;
    if (need > a.length) {
      const b = new this.Store(Math.max(need, 2 * a.length));
      b.set(a.subarray(0, this.at[i]));
      this.data[i] = a = b;
    }
    return a;
  }
  begin(): void {
    this.start = { index: this.index.length, vertex: this.vertices };
  }
  end(): void {
    this.ranges.push({ firstIndex: this.start.index, indexCount: this.index.length - this.start.index, baseVertex: this.start.vertex });
  }
  /**
   * End a variant whose triangles were put in bands (`bands[k]`, indices numbered from its first vertex) rather
   * than in `index`: laid out band by band, and its vertices renumbered in the order they are first used, so a
   * run of its first bands uses only the vertices at the start of its run.
   */
  endBands(bands: number[][]): void {
    const from = this.start.vertex;
    const count = this.vertices - from;
    const order = new Int32Array(count).fill(-1);
    let next = 0;
    const cumulative: { indexCount: number; vertexCount: number }[] = [];
    const index = this.index;
    const first = index.length;
    for (const band of bands) {
      for (let j = 0; j < band.length; j++) {
        const k = band[j];
        if (order[k] < 0) order[k] = next++;
        index.push(order[k]);
      }
      cumulative.push({ indexCount: index.length - first, vertexCount: next });
    }
    // (Any vertex no triangle uses goes last.)
    for (let k = 0; k < count; k++) if (order[k] < 0) order[k] = next++;
    this.names.forEach((_, i) => {
      const size = this.sizes[this.names[i]];
      const a = this.data[i];
      const old = a.slice(from * size, (from + count) * size);
      for (let k = 0; k < count; k++) {
        const to = (from + order[k]) * size;
        const at = k * size;
        for (let j = 0; j < size; j++) a[to + j] = old[at + j];
      }
    });
    const oldNodes = this.nodeBuf.slice(from, from + count);
    for (let k = 0; k < count; k++) this.nodeBuf[from + order[k]] = oldNodes[k];
    this.ranges.push({ firstIndex: this.start.index, indexCount: index.length - first, baseVertex: from, bands: cumulative });
  }
  /** A vertex, numbered from the variant's first. */
  vertex(values: Record<string, ArrayLike<number>>): number {
    for (const k in values) {
      const i = this.names.indexOf(k);
      const from = values[k];
      const to = this.room(i, from.length);
      let n = this.at[i];
      for (let j = 0; j < from.length; j++) to[n++] = from[j];
      this.at[i] = n;
    }
    this.putNode(this.vertices);
    return this.vertices++ - this.start.vertex;
  }
  /** One attribute's numbers (by its `slot`) for the vertex being laid (then `next`): as `vertex` lays them, without an object of arrays. */
  putAt(i: number, x: number, y: number, z: number, w?: number): void {
    const to = this.room(i, 4);
    let n = this.at[i];
    to[n++] = x;
    to[n++] = y;
    to[n++] = z;
    if (w !== undefined) to[n++] = w;
    this.at[i] = n;
  }
  /** The vertex whose attributes were `putAt`, numbered from the variant's first. */
  next(): number {
    this.putNode(this.vertices);
    return this.vertices++ - this.start.vertex;
  }
  done(): Pieces {
    const attributes: Pieces["attributes"] = {};
    this.names.forEach((k, i) => {
      const a = this.data[i];
      attributes[k] = { array: a instanceof Float32Array ? a.slice(0, this.at[i]) : Float32Array.from(a.subarray(0, this.at[i])), size: this.sizes[k] };
    });
    return {
      attributes,
      index: new Uint32Array(this.index),
      ranges: this.ranges,
      vertexNodes: Int32Array.from(this.nodeBuf.subarray(0, this.vertices)),
    };
  }
}

/**
 * Variants' pieces built apart (each variant alone, at its own number: a builder handed a sparse list holding only
 * it) laid one after another, as one build of them all lays them: each variant's indices are numbered from its
 * first vertex, so only where each run starts moves. In order of their variants, each with its one range.
 */
export function joinPieces(parts: readonly Pieces[]): Pieces {
  if (parts.length === 0) return { attributes: {}, index: new Uint32Array(0), ranges: [] };
  const attributes: Pieces["attributes"] = {};
  for (const [k, a] of Object.entries(parts[0].attributes)) {
    const array = new Float32Array(parts.reduce((n, p) => n + p.attributes[k].array.length, 0));
    let at = 0;
    for (const p of parts) {
      array.set(p.attributes[k].array, at);
      at += p.attributes[k].array.length;
    }
    attributes[k] = { array, size: a.size };
  }
  const index = new Uint32Array(parts.reduce((n, p) => n + p.index.length, 0));
  const nodes = parts.every((p) => p.vertexNodes) ? new Int32Array(parts.reduce((n, p) => n + p.vertexNodes!.length, 0)) : null;
  const ranges: Range[] = [];
  let indexAt = 0;
  let vertexAt = 0;
  for (const p of parts) {
    index.set(p.index, indexAt);
    nodes?.set(p.vertexNodes!, vertexAt);
    for (const r of p.ranges) ranges.push({ ...r, firstIndex: r.firstIndex + indexAt, baseVertex: r.baseVertex + vertexAt });
    indexAt += p.index.length;
    vertexAt += p.attributes.position.array.length / p.attributes.position.size;
  }
  return { attributes, index, ranges, ...(nodes ? { vertexNodes: nodes } : {}) };
}

/** A list holding only `tree`, at `v`: what a builder builds one variant alone from, numbered as among them all. */
export function aloneAt<T>(tree: T, v: number): T[] {
  const sparse: T[] = [];
  sparse[v] = tree;
  return sparse;
}

const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

const CAMBER_CORNERS = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/**
 * The dabs of every variant at one distance. Each dab: `position` its centre; `aDab` its corner (x, y),
 * its size (m, across half of it) and a number of its own; `aNormal` its clump's outward normal and how
 * deep in the crown it is; `aOffset` which way it lies from its clump's centre and what it is (0 leaves,
 * 1 a stroke for the trunk, whose half-width is in `aNormal.x`); `aLimb` the foot of the limb it is on, and
 * its variant. A variant `skip` says is left without leaves (its range is empty).
 */
export function dabPieces(trees: readonly GrownTree[], shape: TierShape, part: "leaves" | "stroke" = "leaves", skip?: readonly boolean[]): Pieces {
  const b = new Builder({ position: 3, aDab: 4, aNormal: 4, aOffset: 4, aLimb: 4 });
  const [P, DAB, NORMAL, OFFSET, LIMB] = ["position", "aDab", "aNormal", "aOffset", "aLimb"].map((k) => b.slot(k));
  const quad = (c: number[], size: number, own: number, n: number[], depth: number, off: number[], kind: number, limb: number[], variant: number) => {
    let f = -1;
    for (const [cx, cy] of CORNERS) {
      b.putAt(P, c[0], c[1], c[2]);
      b.putAt(DAB, cx, cy, size, own);
      b.putAt(NORMAL, n[0], n[1], n[2], depth);
      b.putAt(OFFSET, off[0], off[1], off[2], kind);
      b.putAt(LIMB, limb[0], limb[1], limb[2], variant);
      const k = b.next();
      if (f < 0) f = k;
    }
    b.index.push(f, f + 1, f + 2, f, f + 2, f + 3);
  };
  trees.forEach((tree, v) => {
    b.begin();
    const { clumps: cl, skeleton: sk } = tree;
    const limbOf = windLimbs(sk).foot;
    if (part === "stroke") {
      // (The trunk, far off: one upright stroke from the ground into the crown.)
      if (shape.woodFrom >= 1) {
        // (From its lowest leaves: a crown kept to the top of its size's, a stone pine's or one its stand has
        // lifted, has its trunk bare up to it.)
        let low = tree.size.height;
        for (let c = 0; c < cl.count; c++) low = Math.min(low, cl.y[c] - cl.radius[c]);
        const from = Math.max(tree.size.crownBase, low < tree.size.height ? low : tree.size.crownBase);
        const top = from + (tree.size.height - from) * 0.25;
        b.setNode(-1);
        quad([0, top / 2, 0], top / 2, 0.5, [trunkHalfWidth(tree), 0, 0], 0, [0, 0, 0], 1, [0, -1, 0], v);
      }
    } else if (skip?.[v]) {
      // (Its leaves are drawn otherwise: a conifer's near boughs as sheets, `sheetPieces`.)
    } else if (shape.dabsPerClump > 0) {
      const twigs = clumpTwigs(tree);
      for (let c = 0; c < cl.count; c++) {
        const centre = [cl.x[c], cl.y[c], cl.z[c]];
        const n = [cl.nx[c], cl.ny[c], cl.nz[c]];
        const r = cl.radius[c];
        // (A clump deep in the crown is mostly hidden by those outside it: one dab is all of it that shows.)
        // (And a finer clump than its kind's, fewer: as many dabs over the crown as its kind's clumps would lay.)
        const dabs = cl.depth[c] > 0.65 ? 1 : dabsOf(shape.dabsPerClump, tree.clumpShare ?? 1, hash01(c * 31, v * 977 + 5));
        const laid: number[][] = [];
        b.setNode(cl.node[c]);
        for (let d = 0; d < dabs; d++) {
          const own = hash01(c * 31 + d, v * 977 + 3);
          let off = [0, 0, 0];
          if (dabs > 1) {
            // (Spread over the clump, more on its outer side: the leaves face the light.)
            const u = hash01(c * 31 + d, 11) * 2 - 1;
            const a = hash01(c * 31 + d, 12) * Math.PI * 2;
            const s = Math.sqrt(1 - u * u);
            off = [s * Math.cos(a) + n[0] * 0.6, u + n[1] * 0.6, s * Math.sin(a) + n[2] * 0.6];
            const l = Math.hypot(off[0], off[1], off[2]) || 1;
            off = off.map((q) => q / l);
          }
          const reach = dabs > 1 ? r * 0.5 : 0;
          const size = dabs >= shape.dabsPerClump ? shape.dabSize : dabs > 1 ? DAB_TWO : 1.45;
          const at = [centre[0] + off[0] * reach, centre[1] + off[1] * reach, centre[2] + off[2] * reach];
          laid.push([...at, r * size * (0.85 + own * 0.3)]);
          quad(at, laid[d][3], own, n, cl.depth[c], off, 0, limbOf(cl.node[c]), v);
        }
        // (And one more over each of its twigs' ends that none of those covers, half way in to its centre:
        // no twig of a clump pokes out of it bare.)
        twigs[c].forEach((t, j) => {
          if (laid.some((q) => Math.hypot(sk.x[t] - q[0], sk.y[t] - q[1], sk.z[t] - q[2]) < q[3])) return;
          const own = hash01(c * 31 + dabs + j, v * 977 + 3);
          const at = [(sk.x[t] + centre[0]) / 2, (sk.y[t] + centre[1]) / 2, (sk.z[t] + centre[2]) / 2];
          const off = norm([sk.x[t] - centre[0], sk.y[t] - centre[1], sk.z[t] - centre[2]]);
          b.setNode(t);
          quad(at, r * shape.dabSize * (0.85 + own * 0.3), own, n, cl.depth[c], off, 0, limbOf(t), v);
        });
      }
    } else {
      for (const g of gatherClumps(tree, shape.gather)) {
        b.setNode(g.node);
        quad(g.centre, g.size * shape.dabSize, g.own, g.normal, g.depth, [0, 0, 0], 0, g.limb, v);
      }
    }
    b.end();
  });
  return b.done();
}

/** Two dabs to a clump: each this big beside it, between three's (`TierShape.dabSize`) and one's (1.45). */
const DAB_TWO = 1.2;

/**
 * How many dabs a clump takes, of `most`, its clump this share of its kind's size (`GrownTree.clumpShare`):
 * as many as cover the same share of the crown, `most` times its area, at least one; a fraction made up by
 * the clump's own number `u`.
 */
export function dabsOf(most: number, share: number, u: number): number {
  const want = Math.max(1, most * Math.min(1, share) ** 2);
  const n = Math.floor(want);
  return Math.min(most, n + (u < want - n ? 1 : 0));
}

function trunkHalfWidth(tree: GrownTree): number {
  return tree.size.trunkRadius * 1.15;
}

/** A crown's clumps gathered into a few broad ones: where each lies, how big it is, which way it faces, and its limb's foot. */
export function gatherClumps(tree: GrownTree, count: number): { centre: number[]; size: number; normal: number[]; depth: number; own: number; limb: [number, number, number]; node: number }[] {
  const cl = tree.clumps;
  const n = cl.count;
  if (n === 0) return [];
  const wl = windLimbs(tree.skeleton);
  const k = Math.min(count, n);
  // (k-means over the clumps' centres, from clumps at even steps through them.)
  const cx: number[] = [];
  const cy: number[] = [];
  const cz: number[] = [];
  for (let g = 0; g < k; g++) {
    const i = Math.floor(((g + 0.5) * n) / k);
    cx.push(cl.x[i]);
    cy.push(cl.y[i]);
    cz.push(cl.z[i]);
  }
  const of = new Int32Array(n);
  for (let round = 0; round < 10; round++) {
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let g = 0; g < k; g++) {
        const d = (cl.x[i] - cx[g]) ** 2 + (cl.y[i] - cy[g]) ** 2 + (cl.z[i] - cz[g]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = g;
        }
      }
      of[i] = best;
    }
    const sum = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const s = sum[of[i]];
      const w = cl.radius[i] ** 2;
      s[0] += cl.x[i] * w;
      s[1] += cl.y[i] * w;
      s[2] += cl.z[i] * w;
      s[3] += w;
    }
    for (let g = 0; g < k; g++) {
      if (sum[g][3] > 0) {
        cx[g] = sum[g][0] / sum[g][3];
        cy[g] = sum[g][1] / sum[g][3];
        cz[g] = sum[g][2] / sum[g][3];
      }
    }
  }
  const out: { centre: number[]; size: number; normal: number[]; depth: number; own: number; limb: [number, number, number]; node: number }[] = [];
  for (let g = 0; g < k; g++) {
    let reach = 0;
    let area = 0;
    const nn = [0, 0, 0];
    let depth = 0;
    let m = 0;
    let bestI = -1;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      if (of[i] !== g) continue;
      const d2 = (cl.x[i] - cx[g]) ** 2 + (cl.y[i] - cy[g]) ** 2 + (cl.z[i] - cz[g]) ** 2;
      if (d2 < bestD) {
        bestD = d2;
        bestI = i;
      }
      const d = Math.sqrt(d2) + cl.radius[i];
      reach = Math.max(reach, d);
      area += cl.radius[i] ** 2;
      nn[0] += cl.nx[i];
      nn[1] += cl.ny[i];
      nn[2] += cl.nz[i];
      depth += cl.depth[i];
      m++;
    }
    if (m === 0) continue;
    const l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
    // (Big enough to cover what it gathers, seen from any side, short of its farthest edge: a group of
    // clumps is not a ball of them.)
    // (And never past it: a dab reaching out of the crown shows, as a tree passes from tier to tier and each
    // draws in the other's pixels, as specks of leaves floating round its top.)
    out.push({ centre: [cx[g], cy[g], cz[g]], size: Math.min(reach, Math.max(Math.sqrt(area) * 1.1, reach * 0.8)), normal: nn.map((q) => q / l), depth: depth / m, own: hash01(g, 41), limb: wl.foot(cl.node[bestI]), node: cl.node[bestI] });
  }
  return out;
}

/** A sample of a drawn centre line, in a line's array: where it is (3), which way the wood runs (3), its radius, how fast that changes along it (per m), and how far along the wood from the ground it is. */
export const LINE_STRIDE = 9;

const DEG = Math.PI / 180;
/** Wood at least this thick (m) is thick: it turns by a tier's `turn` between rings, and thinner wood by `THIN_TURN` times that. */
const THICK = 0.035;
const THIN_TURN = 1.6;
/** Wood thinner than this (m) is a twig, with a tier's twig's sides and rings. */
export const TWIG = 0.02;
/** A twig's ribbon's half width, in its radii: as wide as the four-sided tube it was, on average over the ways that was turned (2 sqrt(2) / pi). */
export const RIBBON_WIDE = (2 * Math.SQRT2) / Math.PI;
/**
 * The near tier's wood in bands by how thick it is (m, as grown): the trunk and wood at least the first, then
 * wood thinner than each. Each variant's triangles are laid out band by band, thickest first, and its
 * vertices in the order they are first used, so drawing a variant's first few bands draws only their
 * vertices: the engine draws, for each tree, the bands that are a pixel's fraction or more across where it
 * stands (engine.ts `WOOD_DEPTHS`); wood thinner than that the shader would shrink to nothing anyway.
 */
export const WOOD_BANDS: readonly number[] = [0.016, 0.006];
/**
 * A lean tier's wood in two: its thin wood, under this share of how large its tree stands in the picture (`drawnSize`), is laid
 * last (its variant's `bands[0]` ends before it). Where the tree stands under about 70 px tall all of that is thinner than a
 * quarter of a pixel, which the shader draws at no width at all, so the engine draws it only for the trees nearer than that.
 */
export const LEAN_THIN = 0.0018;
/** How large a tree is for its distance's sake (m): what its projected size is of (engine.ts `tierSize`; a palm has no such wood). */
export const drawnSize = ({ height, crownRadius }: GrownTree["size"]): number => Math.max(Math.min(height, 3.6 * crownRadius), 2.4 * crownRadius);
/** How far a limb's tube, where it leaves its parent's, is turned towards the way its parent runs: it leaves in a curve, not at an angle. */
const LEAVE = 0.35;
/**
 * A fork: a limb nearly as thick as its parent there (from the first share of its radius to the second) is
 * the parent dividing, not a limb put out of its side. Its tube starts back inside the parent's, up to a
 * parent's radius back, running the parent's way, and bends out of it.
 */
const FORK: [number, number] = [0.35, 0.85];
/** Wood at least this thick (m) ends where the thickest of the limbs it divides into is under this share of it: they are what it divides into, and none is it going on. (In the realistic look it closes over there in a round top.) */
const ENDS_FROM = 0.08;
const ENDS_UNDER = 0.62;
/**
 * The limbs such wood divides into each start in their own part of it, a radius back from its end, their outer side
 * just under its own (this share of its radius) and running its way, so its side runs on into theirs in one sweep; all
 * of that for a limb at least the second of these shares of it thick, nothing of it under the first (a bough on it).
 */
const ENDS_IN = 0.05;
const ENDS_LIMB: [number, number] = [0.18, 0.32];
/** How much more they start its way than their own. */
const ENDS_WAY = 5;
/** And in the realistic look it closes over between them in a dome, from this many of its radii before its end to this many past it, drawn in so many rings. */
const ENDS_DOME: [number, number] = [0.8, 0.8];
const ENDS_RINGS = 5;
/** A limb's collar: how much thicker it is where it leaves its parent (at most), in how many of its radii past its parent's surface the swelling falls by e (a trumpet's flare, not a bulb), and the thinnest that has one (m). */
const COLLAR = 0.5;
const COLLAR_FALL = 0.9;
const COLLAR_FROM = 0.02;
/**
 * The collar's foot. The trumpet alone left a limb standing on its parent as a peg with a knob, and, as bark is
 * coloured by the wood's radius, a thin bough was twig-dark right down to a grey trunk. A second, tight flare at the
 * foot makes it a fillet: this much thicker again where the limb leaves its parent, falling by e in this many of the
 * limb's radii, so that the foot widens into the parent and takes its bark there. Only where the parent is thick
 * enough to carry one: nothing where it is under the first of these times the limb's radius (there the two are nearly
 * a fork, and a collar is a lump on a thin stem, as on a pine's upper limbs), all of it from the second.
 */
const COLLAR_FOOT = 1.2;
const COLLAR_FOOT_FALL = 0.3;
const COLLAR_FOOT_PARENT: [number, number] = [1.6, 3.2];
/** A limb thinner than this (m) has a collar only where it has a foot. Where a foot's rings lie past the collar's start, in the limb's radii: a thicker limb's, and a thinner one's. */
const COLLAR_FOOTLESS_FROM = 0.025;
const COLLAR_FOOT_RINGS = [0, 0.25, 0.7, 1.8];
const COLLAR_FOOT_RINGS_THIN = [0, 0.35, 1.1];
/** A stem's buttresses: how much they swell it at the ground, over how much of its flare's height they ease away, and how far the foot goes on under the ground (m, and its radii). */
const BUTTRESS = 0.75;
const BUTTRESS_RISE = 0.55;
/** How wide a buttress is round the stem, in its share of the spacing between them; more sides go round a stem's foot to draw them. */
const BUTTRESS_WIDTH = 0.22;
const BUTTRESS_SIDES = 16;
const UNDERGROUND = 0.25;
const UNDERGROUND_RADII = 0.75;
/** A cap closing a tube's end: a ring this far round from its side towards its tip (rad), on wood with at least `CAP_RING_SIDES` sides. */
const CAP_RING = 55 * DEG;
const CAP_RING_SIDES = 6;

/**
 * The wood's centre lines as a tier draws them. Each node drawn has a line from its parent's node to it,
 * both ends included (`LINE_STRIDE` numbers to a sample): a curve through the nodes, as a cubic Hermite
 * piece whose ends run the way the wood runs through each node, so a tube bends through a node and does not
 * kink there; a limb leaves its parent at the parent's centre line, bending out of it, its collar thickening
 * it where it leaves. Cut into as many samples as it needs to turn no more than the tier's `turn` between
 * two. `main` is the child each node's tube runs on into (its thickest); a node's line is null if the tier
 * does not draw it (or it is a stem's foot).
 */
export interface WoodLines {
  line: (Float64Array | null)[];
  main: Int32Array;
  /**
   * Where each limb's line starts on its parent's: the parent's sample just before it (the line's start lies
   * on the piece from it to the next), or -1 if it starts at the parent's node itself.
   */
  from: Int32Array;
  /** Optional local elliptical sections aligned with a major fork, in centre-line sample order. */
  forkRings?: Map<number, (ForkRing | undefined)[]>;
  /** Where thick wood ends in the limbs it divides into: the rest of its line, past its last node, to where it closes over. */
  tips?: Map<number, Float64Array>;
}

/** Each grown tree's wood lines, by tier: the near cards, the near wood and the clumps' shoots all ask for the same ones. */
const LINES = new WeakMap<GrownTree, Map<TierShape, WoodLines>>();

export function woodLines(tree: GrownTree, shape: TierShape): WoodLines {
  let byShape = LINES.get(tree);
  if (!byShape) LINES.set(tree, (byShape = new Map()));
  let lines = byShape.get(shape);
  if (!lines) byShape.set(shape, (lines = linesOf(tree, shape)));
  return lines;
}

/**
 * How fast wood narrows past a fork, at most (its radius, over its length). A stem has less wood above a limb than
 * under it, and grown, the one gives way to the other at the next node: drawn so, an old oak's barrel ended in a
 * shoulder, 81 cm to 63 in a hand's breadth, and its limbs stood on a neck. Wood runs on into both arms and thins along them.
 */
const FORK_TAPER = 0.2;

/** The wood's radii as they are drawn: a node's own, but past a fork no thinner than `FORK_TAPER` lets it be yet. */
export function drawnRadii(sk: GrownTree["skeleton"], main: Int32Array): Float32Array {
  const out = Float32Array.from(sk.radius), eased = new Uint8Array(sk.count), arms = new Uint8Array(sk.count);
  for (let i = 0; i < sk.count; i++) if (sk.parent[i] >= 0 && sk.radius[i] >= 0.3 * sk.radius[sk.parent[i]]) arms[sk.parent[i]] = Math.min(2, arms[sk.parent[i]] + 1);
  // (Parents come first.)
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || main[p] !== i || !(eased[p] || (arms[p] > 1 && sk.parent[p] >= 0))) continue;
    const least = out[p] - FORK_TAPER * Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
    if (least > out[i]) (out[i] = least), (eased[i] = 1);
  }
  return out;
}

/** How far a spray's leaves stand from its own twig (metres), and how far clear of them a branch may end (of the height). */
const LEAF_REACH = 0.15;
const END_CLEAR = 0.005;
/** The side of the cells the sprays are looked up in (metres): about as long as a spray. */
const LEAF_CELL = 1.5;

/**
 * Which pieces to draw past where a tree's thin wood is left off at middle distance, so that no branch is seen to
 * end in the open: one whose last piece kept (`kept`) stands clear of every spray goes on, along its longest way
 * (`support`), until it is among leaves. (Leaves mostly hide such an end; a gum's hang away from it.) With `open`, no
 * spray is seen to stand off in the air either: of a side of wood at least that long (metres), what has no leaves
 * about it is drawn, and all from there in to the trunk.
 */
function outToLeaves(tree: GrownTree, sprays: Pick<TreeGrafts, "count" | "x" | "y" | "z" | "dx" | "dy" | "dz" | "scale">, support: Float32Array, kept: (i: number) => boolean, open = Infinity): Uint8Array {
  const sk = tree.skeleton;
  const n = sk.count;
  const goesOn = new Uint8Array(n);
  const next = new Int32Array(n).fill(-1);
  for (let i = 1; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0) continue;
    if (kept(i)) goesOn[p] = 1;
    else if (tree.nodeState?.[i] !== 2 && (next[p] < 0 || support[i] > support[next[p]])) next[p] = i;
  }
  // (Each spray in every cell its leaves reach, so that an end asks only the sprays of its own cell.)
  const clear = LEAF_REACH + END_CLEAR * tree.size.height;
  const cellOf = (v: number) => Math.floor(v / LEAF_CELL) + 512;
  const cells = new Map<number, number[]>();
  for (let k = 0; k < sprays.count; k++) {
    const L = sprays.scale[k];
    const [x0, y0, z0] = [sprays.x[k], sprays.y[k], sprays.z[k]];
    const [x1, y1, z1] = [x0 + L * sprays.dx[k], y0 + L * sprays.dy[k], z0 + L * sprays.dz[k]];
    for (let x = cellOf(Math.min(x0, x1) - clear); x <= cellOf(Math.max(x0, x1) + clear); x++) {
      for (let y = cellOf(Math.min(y0, y1) - clear); y <= cellOf(Math.max(y0, y1) + clear); y++) {
        for (let z = cellOf(Math.min(z0, z1) - clear); z <= cellOf(Math.max(z0, z1) + clear); z++) {
          const key = (x * 1024 + y) * 1024 + z;
          const cell = cells.get(key);
          if (cell) cell.push(k);
          else cells.set(key, [k]);
        }
      }
    }
  }
  const leavesAt = (px: number, py: number, pz: number) => {
    for (const k of cells.get((cellOf(px) * 1024 + cellOf(py)) * 1024 + cellOf(pz)) ?? []) {
      const x = px - sprays.x[k];
      const y = py - sprays.y[k];
      const z = pz - sprays.z[k];
      const f = Math.min(sprays.scale[k], Math.max(0, x * sprays.dx[k] + y * sprays.dy[k] + z * sprays.dz[k]));
      if (Math.hypot(x - f * sprays.dx[k], y - f * sprays.dy[k], z - f * sprays.dz[k]) <= clear) return true;
    }
    return false;
  };
  const amongLeaves = (i: number) => leavesAt(sk.x[i], sk.y[i], sk.z[i]);
  const on = new Uint8Array(n);
  for (let end = 1; end < n; end++) {
    if (!kept(end) || goesOn[end]) continue;
    for (let i = end; next[i] >= 0 && !amongLeaves(i); i = next[i]) on[next[i]] = 1;
  }
  if (open < Infinity) for (let i = 1; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0 || support[i] < open || on[i] || kept(i) || tree.nodeState?.[i] === 2) continue;
    if (leavesAt((sk.x[i] + sk.x[p]) / 2, (sk.y[i] + sk.y[p]) / 2, (sk.z[i] + sk.z[p]) / 2)) continue;
    for (let j = i; j > 0 && !on[j] && !kept(j); j = sk.parent[j]) on[j] = 1;
  }
  return on;
}

/** A strand is thinner than this (m, its radius), a twig than that, and either is among a clump's leaves within so much of its radius. */
const STRAND = 0.006, SLIGHT = 0.02, STRAND_IN = 1.1;

/**
 * The strands of a tree that has them (`habit.strands`) from where they leave its clumps, and all they bear, and its twigs
 * from where they leave the last clump on their way: hung with leaves they are a birch's curtain, and where the clumps are
 * its leaves, and not the sprays, a bare thread in the air.
 */
function strandsInAir({ skeleton: sk, clumps: cl }: GrownTree): Uint8Array {
  const out = new Uint8Array(sk.count), leads = new Uint8Array(sk.count);
  for (let i = sk.count - 1; i > 0; i--) {
    const p = sk.parent[i];
    if (p < 0) continue;
    const x = (sk.x[i] + sk.x[p]) / 2, y = (sk.y[i] + sk.y[p]) / 2, z = (sk.z[i] + sk.z[p]) / 2;
    let among = false;
    for (let c = 0; c < cl.count && !among; c++) among = Math.hypot(x - cl.x[c], y - cl.y[c], z - cl.z[c]) < STRAND_IN * cl.radius[c];
    // (On to leaves by wood that is drawn: a strand in the air leads nowhere.)
    if (among || (leads[i] && sk.radius[i] >= STRAND)) leads[i] = leads[p] = 1;
    else leads[i] = 0;
  }
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p >= 0 && sk.order[i] > 0 && (out[p] || (sk.radius[i] < SLIGHT && !leads[i]))) out[i] = 1;
  }
  return out;
}

function linesOf(tree: GrownTree, shape: TierShape, onlyNodes?: Int32Array): WoodLines {
  const sk = tree.skeleton;
  const n = sk.count;
  const R = sk.radius;
  const trunk = R[0] || tree.size.trunkRadius;
  const thinnest = trunk * shape.woodFrom;
  const line: (Float64Array | null)[] = new Array(n).fill(null);
  const main = mainChildren(sk);
  const fitted = Boolean(tree.cambium && shape.fitted);
  // (Where wood ends in the limbs it divides into. In the drawn looks its tube runs on into the thickest of them all the same, and
  // the others start inside it as they do in the realistic one: their collars, round one place, stood out of its sides as lumps.)
  const ended = new Uint8Array(n);
  if (tree.cambium) for (let i = 0; i < n; i++) {
    if (main[i] < 0 || sk.parent[i] < 0 || R[i] < ENDS_FROM || R[main[i]] >= ENDS_UNDER * R[i]) continue;
    ended[i] = 1;
    if (fitted) main[i] = -1;
  }
  const from = new Int32Array(n).fill(-1);
  if (shape.woodFrom >= 1) return { line, main, from };
  const D = tree.cambium ? drawnRadii(sk, main) : R;
  // A heavy trunk can make even a long supporting arm fall below the
  // middle tier's relative cut. Keep its path until only the last spray's
  // worth of extension is left. The skeleton also exists in cooked trees
  // whose per-twig CPU arrays have already been released.
  let support: Float32Array | undefined;
  const reach = tree.size.height * 0.05;
  if (tree.cambium?.scaffold && thinnest > 0) {
    support = new Float32Array(n);
    for (let i = n - 1; i > 0; i--) {
      const p = sk.parent[i];
      if (p < 0) continue;
      // Include the segment crossing the cutoff, especially long
      // internodes that would otherwise strand the whole terminal fan.
      support[i] += Math.max(0, sk.along[i] - sk.along[p]);
      support[p] = Math.max(support[p], support[i]);
    }
  }
  // (The stem right to its top, thin as it is there: without its last metre a conifer's top shoots stood in the air over it.)
  const kept = (i: number) => i >= 0 && sk.parent[i] >= 0 &&
    (R[i] >= thinnest || (support !== undefined && (support[i] >= reach || (fitted && sk.order[i] === 0 && tree.nodeState?.[i] !== 2))));
  // (By the sprays themselves in the look that draws them: they have their full size there, and are all its leaves.)
  const leaves = fitted && tree.cambium?.twigs?.count ? tree.cambium.twigs : tree.grafts;
  const on = support && leaves?.count ? outToLeaves(tree, leaves, support, kept, fitted ? 0.6 * reach : Infinity) : undefined;
  const bare = !fitted && tree.cambium && tree.habit?.strands ? strandsInAir(tree) : undefined;
  const drawn = (i: number) => (kept(i) || (i >= 0 && on?.[i] === 1)) && !bare?.[i];
  const len = new Float64Array(n);
  const dirIn: number[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0) {
      const c = main[i];
      dirIn[i] = c >= 0 ? norm([sk.x[c] - sk.x[i], sk.y[c] - sk.y[i], sk.z[c] - sk.z[i]]) : [0, 1, 0];
      continue;
    }
    const d = [sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]];
    len[i] = Math.hypot(d[0], d[1], d[2]);
    dirIn[i] = len[i] > 1e-6 ? [d[0] / len[i], d[1] / len[i], d[2] / len[i]] : dirIn[p];
  }
  const forks = tree.forkSections === "areaWeighted" && shape.round ? forkSections(sk, main, dirIn) : undefined;
  // (The way a tube runs through each node: halfway between the pieces either side, if it runs on.)
  const tan: number[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const c = main[i];
    tan[i] = sk.parent[i] >= 0 && drawn(c) ? norm(add(dirIn[i], dirIn[c])) : dirIn[i];
  }
  if (forks?.size) steerForks(forks, sk, main, dirIn, len, tan);
  // (A limb's foot, `limbFoot`, stands on round wood: made oval at the fork, the trunk drew in under it on the two sides across.)
  const forkRings = forks?.size && !fitted ? new Map<number, (ForkRing | undefined)[]>() : undefined;
  // (How fast its radius falls along it there: between the pieces either side, flat where it swells.)
  const slope = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    const c = main[i];
    if (p < 0) {
      slope[i] = c >= 0 && len[c] > 1e-6 ? (D[c] - D[i]) / len[c] : 0;
      continue;
    }
    const before = main[p] === i ? D[p] : D[i];
    if (drawn(c)) {
      const g = (D[c] - before) / Math.max(1e-6, len[i] + len[c]);
      slope[i] = (before - D[i]) * (D[i] - D[c]) >= 0 ? g : 0;
    } else slope[i] = (D[i] - before) / Math.max(1e-6, len[i]);
  }
  const hf = flareHeight(tree.size, tree.buttress ?? 0);
  // (Wood that ends in the limbs it divides into: those of them that take their part of it.)
  const tips = fitted && shape.round ? new Map<number, Float64Array>() : undefined;
  const divides = new Uint8Array(n);
  if (shape.round) for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    if (p >= 0 && ended[p] && R[i] > ENDS_LIMB[0] * R[p] && tree.nodeState?.[i] !== 2 && drawn(i)) divides[p] = 1;
  }
  let wantLine: Uint8Array | undefined;
  if (onlyNodes && !fitted) {
    wantLine = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (onlyNodes[i] >= 0) wantLine[i] = 1;
      if (sk.parent[i] < 0 && main[i] >= 0) wantLine[main[i]] = 1;
    }
    // Preserve every potential joined-fork candidate and its +/-5-step extension neighborhood for `planJoinedForks`.
    if (tree.joinedForks && shape.round) {
      for (let i = 1; i < n; i++) {
        const p = sk.parent[i];
        if (p < 0 || tree.nodeState?.[i] === 2 || tree.nodeState?.[p] === 2 || R[i] < 0.044 || R[p] < 0.085 || sk.parent[p] < 0 || sk.y[p] < 2.8) continue;
        wantLine[p] = 1;
        wantLine[i] = 1;
        for (let u = sk.parent[p], step = 0; u >= 0 && step < 5; u = sk.parent[u], step++) wantLine[u] = 1;
        for (let d = main[i], step = 0; d >= 0 && step < 5; d = main[d], step++) wantLine[d] = 1;
      }
    }
    // Close under ancestors (for chain frames & `parentLines`) and `main` continuations (so every emitted chain is complete).
    for (let i = n - 1; i >= 1; i--) {
      if (!wantLine[i]) continue;
      const p = sk.parent[i];
      if (p >= 0) {
        wantLine[p] = 1;
        if (main[p] >= 0) wantLine[main[p]] = 1;
      }
    }
    for (let i = 0; i < n; i++) {
      if (wantLine[i] && main[i] >= 0) wantLine[main[i]] = 1;
    }
  }
  for (let i = 0; i < n; i++) {
    if (!drawn(i) || (wantLine && !wantLine[i])) continue;
    const p = sk.parent[i];
    const lateral = main[p] !== i;
    const b = [sk.x[i], sk.y[i], sk.z[i]];
    let a = [sk.x[p], sk.y[p], sk.z[p]];
    let ta = tan[p];
    let back = 0;
    let fork = 0;
    if (lateral) {
      // (A fork's tube starts back inside its parent's, so the two part as one divides; a limb's at its parent's centre.)
      const ends = divides[p] === 1 && tree.nodeState?.[i] !== 2;
      const [least, most] = ends ? ENDS_LIMB : FORK;
      const u = Math.min(1, Math.max(0, (R[i] / R[p] - least) / (most - least)));
      fork = u * u * (3 - 2 * u);
      back = fork * Math.min(R[p], sk.parent[p] >= 0 ? 0.8 * len[p] : R[p]);
      // (Back along the parent's own line as drawn, so it starts on the parent's wood.)
      let way = tan[p];
      const pl = line[p];
      if (back > 0 && pl) {
        let left = back;
        let o = pl.length - LINE_STRIDE;
        while (o > 0) {
          const q = o - LINE_STRIDE;
          const piece = Math.hypot(pl[o] - pl[q], pl[o + 1] - pl[q + 1], pl[o + 2] - pl[q + 2]);
          if (left <= piece || q === 0) {
            const f = Math.min(1, left / Math.max(piece, 1e-9));
            a = [pl[o] + (pl[q] - pl[o]) * f, pl[o + 1] + (pl[q + 1] - pl[o + 1]) * f, pl[o + 2] + (pl[q + 2] - pl[o + 2]) * f];
            way = [pl[q + 3], pl[q + 4], pl[q + 5]];
            from[i] = q / LINE_STRIDE;
            break;
          }
          left -= piece;
          o = q;
        }
      } else if (back > 0) a = sub(a, scale(tan[p], back));
      if (ends && fork > 0) {
        // (As far out as its way takes it: one going straight on starts in the middle.)
        const away = sub(b, a);
        const aside = sub(away, scale(way, dot(away, way)));
        const far = Math.hypot(aside[0], aside[1], aside[2]);
        const room = fork * Math.max(0, (1 - ENDS_IN) * R[p] - R[i]);
        if (far > 1e-6) a = add(a, scale(aside, Math.min(room, 0.85 * far) / far));
        // (And bends out of its way over the pieces either side of its first node, not all at once before it.)
        if (drawn(main[i])) tan[i] = norm(add(tan[i], scale(add(norm(sub(b, a)), dirIn[main[i]]), 4 * fork)));
      }
      const chord = norm(sub(b, a));
      ta = norm(add(chord, scale(way, LEAVE + (ends ? ENDS_WAY : 1.5) * fork)));
      if (dot(ta, chord) < 0.3) ta = chord;
    }
    const L = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 1e-6);
    const tb = tan[i];
    const a0 = a[0], a1 = a[1], a2 = a[2], b0 = b[0], b1 = b[1], b2 = b[2];
    const ta0 = ta[0], ta1 = ta[1], ta2 = ta[2], tb0 = tb[0], tb1 = tb[1], tb2 = tb[2];
    const r0 = lateral ? D[i] : D[p];
    const g0 = lateral ? 0 : slope[p];
    const r1 = D[i];
    const g1 = slope[i];
    const thick = Math.max(r0, r1) >= THICK;
    const twig = Math.max(r0, r1) < TWIG;
    // (How far it turns along its length, and where: rings go at even steps of its turning, so where it bends
    // hardest, near a node it leaves at an angle, they come closest.)
    const FINE = 24;
    const turned = new Float64Array(FINE + 1);
    let bf0 = ta0, bf1 = ta1, bf2 = ta2;
    for (let q = 1; q <= FINE; q++) {
      const t = q / FINE;
      const t2 = t * t;
      const w0 = 6 * t2 - 6 * t;
      const w1 = (3 * t2 - 4 * t + 1) * L;
      const w2 = -6 * t2 + 6 * t;
      const w3 = (3 * t2 - 2 * t) * L;
      const wx = w0 * a0 + w1 * ta0 + w2 * b0 + w3 * tb0;
      const wy = w0 * a1 + w1 * ta1 + w2 * b1 + w3 * tb1;
      const wz = w0 * a2 + w1 * ta2 + w2 * b2 + w3 * tb2;
      const wl = Math.hypot(wx, wy, wz) || 1;
      const way0 = wx / wl, way1 = wy / wl, way2 = wz / wl;
      const dp = bf0 * way0 + bf1 * way1 + bf2 * way2;
      turned[q] = turned[q - 1] + Math.acos(dp > 1 ? 1 : dp < -1 ? -1 : dp);
      bf0 = way0; bf1 = way1; bf2 = way2;
    }
    const turn = turned[FINE];
    let k = Math.ceil(turn / ((thick ? shape.turn : twig ? shape.twig.turn : shape.turn * THIN_TURN) * DEG) - 1e-9);
    k = Math.min(Math.max(k, 1), thick ? shape.rings[0] : twig ? Math.min(shape.rings[1], shape.twig.rings) : shape.rings[1]);
    const ts: number[] = [0];
    for (let q = 1, j = 1; q < k; q++) {
      const want = (turn * q) / k;
      while (j < FINE && turned[j] < want) j++;
      const f = (want - turned[j - 1]) / Math.max(1e-9, turned[j] - turned[j - 1]);
      ts.push((j - 1 + Math.min(1, Math.max(0, f))) / FINE);
    }
    ts.push(1);
    const upperFork = forks?.get(i);
    const parentFork = forks?.get(p);
    const lowerFork = parentFork?.limbs.includes(i) ? parentFork : undefined;
    // Give both shoulders rings even on a perfectly straight internode.
    if (forkRings && (upperFork || lowerFork)) {
      for (const f of [0, 0.5, 1]) {
        if (upperFork) ts.push(1 - f * Math.min(0.47, upperFork.reach / L));
        if (lowerFork) ts.push((back + f * Math.min(0.47 * L, lowerFork.reach)) / L);
      }
    }
    // (The dome it ends in: where it starts, and how far on it closes.)
    const dome = tips && divides[i] ? [Math.min(ENDS_DOME[0] * r1, 0.7 * L), ENDS_DOME[1] * r1] : undefined;
    if (dome) for (const f of [1, 0.6, 0.3]) ts.push(1 - (f * dome[0]) / L);
    // (A stem's foot in finer rings, where its buttresses ease away.)
    if (shape.round && sk.order[i] === 0 && sk.y[p] - sk.y[sk.limb[i]] < 2 * hf) {
      const m = Math.min(6, Math.ceil(L / (0.3 * hf)));
      for (let q = 1; q < m; q++) ts.push(q / m);
    }
    // (And on up to its limbs, where it is ribbed under them: `limbRibs`.)
    else if (shape.round && tree.cambium && !lateral && sk.order[i] <= 1 && r0 >= 0.12 && r1 > 0.35 * trunk) {
      const m = Math.min(5, Math.ceil(L / (0.7 * r0)));
      for (let q = 1; q < m; q++) ts.push(q / m);
    }
    // (A limb's collar: swollen inside its parent and where it leaves its surface, falling away fast out of
    // it and then slowly, as a trumpet flares, to nothing by the next node.)
    let collar = { from: 0, C: 0, fall: 1, gone: 1, C2: 0, fall2: 1, gone2: 1 };
    if (lateral && shape.round && r1 >= COLLAR_FROM && !(fitted && r1 >= FITTED_FROM && tree.nodeState?.[i] !== 2)) {
      const rp = D[p];
      const c = dot(norm(sub(b, a)), tan[p]);
      const sinA = Math.sqrt(Math.max(0, 1 - c * c));
      const from = Math.min(back + rp / Math.max(sinA, 0.25) - 0.5 * r1, 0.6 * L);
      // (None on a fork: its two tubes run on together inside the parent's, and one swollen would show round the other.)
      const C = Math.min(COLLAR * (1 - fork), Math.max(0, (rp * 0.97) / r1 - 1));
      const fall = COLLAR_FALL * r1;
      const thick = Math.min(1, Math.max(0, (rp / r1 - COLLAR_FOOT_PARENT[0]) / (COLLAR_FOOT_PARENT[1] - COLLAR_FOOT_PARENT[0])));
      const fall2 = COLLAR_FOOT_FALL * r1;
      const C2 = Math.min(COLLAR_FOOT * (1 - fork) * thick * thick * (3 - 2 * thick), Math.max(0, (rp * 0.97) / r1 - 1 - C));
      const footed = C2 > 0.02;
      // (A limb under `COLLAR_FOOTLESS_FROM` has a collar only where it has a foot, and fewer rings to draw it with.)
      if (C > 0.02 && L - from > 0.5 * fall && (footed || r1 >= COLLAR_FOOTLESS_FROM)) {
        collar = { from, C, fall, gone: Math.exp(-(L - from) / fall), C2: 0, fall2: 1, gone2: 1 };
        if (footed) {
          collar.C2 = C2;
          collar.fall2 = fall2;
          collar.gone2 = Math.exp(-(L - from) / fall2);
          for (const f of r1 >= COLLAR_FOOTLESS_FROM ? COLLAR_FOOT_RINGS : COLLAR_FOOT_RINGS_THIN) if (from + f * r1 < L) ts.push((from + f * r1) / L);
        } else for (const f of [0, 0.7, 1.6, 3]) if (from + f * fall < L) ts.push((from + f * fall) / L);
      }
    }
    ts.sort((a, b) => a - b);
    const kept = ts.filter((t, j) => t <= 1 && (j === 0 || t - ts[j - 1] > 0.02 || t === 1));
    for (let j = kept.length - 2; j > 0; j--) if (kept[j + 1] - kept[j] <= 0.02) kept.splice(j, 1);
    const out = new Float64Array(kept.length * LINE_STRIDE);
    const lo = Math.min(r0, r1);
    const hi = Math.max(r0, r1);
    const alongP = sk.along[p];
    for (let q = 0, qLen = kept.length; q < qLen; q++) {
      const t = kept[q];
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      const d00 = 6 * t2 - 6 * t;
      const d10 = 3 * t2 - 4 * t + 1;
      const d01 = -6 * t2 + 6 * t;
      const d11 = 3 * t2 - 2 * t;
      const o = q * LINE_STRIDE;
      out[o] = h00 * a0 + h10 * L * ta0 + h01 * b0 + h11 * L * tb0;
      out[o + 1] = h00 * a1 + h10 * L * ta1 + h01 * b1 + h11 * L * tb1;
      out[o + 2] = h00 * a2 + h10 * L * ta2 + h01 * b2 + h11 * L * tb2;
      const dv0 = d00 * a0 + d10 * L * ta0 + d01 * b0 + d11 * L * tb0;
      const dv1 = d00 * a1 + d10 * L * ta1 + d01 * b1 + d11 * L * tb1;
      const dv2 = d00 * a2 + d10 * L * ta2 + d01 * b2 + d11 * L * tb2;
      const dl = Math.hypot(dv0, dv1, dv2) || 1;
      out[o + 3] = dv0 / dl;
      out[o + 4] = dv1 / dl;
      out[o + 5] = dv2 / dl;
      let r = h00 * r0 + h10 * L * g0 + h01 * r1 + h11 * L * g1;
      let g = (d00 * r0 + d10 * L * g0 + d01 * r1 + d11 * L * g1) / L;
      if (r < lo || r > hi) {
        r = Math.min(hi, Math.max(lo, r));
        g = 0;
      }
      const s = t * L;
      if (collar.C > 0) {
        const x = Math.exp(-Math.max(0, s - collar.from) / collar.fall);
        const x2 = collar.C2 > 0 ? Math.exp(-Math.max(0, s - collar.from) / collar.fall2) : 0;
        const f = 1 + (collar.C * (x - collar.gone)) / (1 - collar.gone) + (collar.C2 > 0 ? (collar.C2 * (x2 - collar.gone2)) / (1 - collar.gone2) : 0);
        const df = s > collar.from ? (-collar.C * x) / collar.fall / (1 - collar.gone) + (collar.C2 > 0 ? (-collar.C2 * x2) / collar.fall2 / (1 - collar.gone2) : 0) : 0;
        g = g * f + r * df;
        r *= f;
      }
      if (dome && s > L - dome[0]) {
        const x = (s - L + dome[0]) / (dome[0] + dome[1]);
        const f = Math.sqrt(1 - x * x);
        g = g * f - (r * x) / (f * (dome[0] + dome[1]));
        r *= f;
      }
      out[o + 6] = r;
      out[o + 7] = g;
      out[o + 8] = alongP + s - back;
    }
    if (dome) {
      const tip = new Float64Array(ENDS_RINGS * LINE_STRIDE);
      const first = Math.asin(dome[0] / (dome[0] + dome[1]));
      for (let q = 0; q < ENDS_RINGS; q++) {
        const way = first + ((q + 1) / ENDS_RINGS) * (1.5 - first);
        const x = Math.sin(way);
        const f = Math.cos(way);
        const on = x * (dome[0] + dome[1]) - dome[0];
        // (Its bark goes on over it by how far its surface runs, not how far up it is.)
        tip.set([b[0] + on * tb[0], b[1] + on * tb[1], b[2] + on * tb[2], tb[0], tb[1], tb[2], r1 * f, (-r1 * x) / (f * (dome[0] + dome[1])), sk.along[i] + r1 * (way - first)], q * LINE_STRIDE);
      }
      tips!.set(i, tip);
    }
    line[i] = out;
    if (forkRings && (lowerFork || upperFork)) forkRings.set(i, kept.map(t =>
      forkRing(lowerFork, t * L - back, L) ?? forkRing(upperFork, (t - 1) * L, L)));
  }
  if (fitted || (tree.cambium && shape.round && !shape.uneven)) evenOut(tree, line, main, !fitted, tips);
  return { line, main, from, ...(forkRings ? { forkRings } : {}), ...(tips?.size ? { tips } : {}) };
}

/** Wood is evened out over so many of its radii either way (`evenOut`), a tube at least this thick (m) at its start, as far as it is this thick. */
const EVEN = 1;
const EVEN_FROM = 0.03;
const EVEN_TO = 0.015;
/** How far up a trunk its thickness is left as it is (m along it), and how much thicker the rest may get (m). */
const EVEN_ABOVE = TREE_FOOT_HEIGHT;
const EVEN_THICKER = 0.004;

/**
 * Thick wood's lines, evened out over their own thickness: each place moved to the middle of its line as far as its
 * radius either way, its ring square to how the line runs from the one end of that to the other. (Between two limbs
 * close together a trunk's line may step aside by a hand within half its own width: rings tilted into each other there
 * drew folds on the one side of it, and its bark dragged out in streaks on the other.) A tube's two ends stay.
 * And so is how thick it is: past a fork wood starts to narrow at once (`FORK_TAPER`), and that stood on a trunk under
 * its crown as a ring. It gets hardly thicker for it (`EVEN_THICKER`). A trunk stays as thick as it is up to where it is
 * measured (`EVEN_ABOVE`), and so does the dome a tube ends in (`tips`). A limb's collar (`collars`), which ends at the
 * limb's first node, only gets thinner: spread out along the limb it stood on past there.
 */
function evenOut(tree: GrownTree, line: readonly (Float64Array | null)[], main: Int32Array, collars: boolean, tips?: ReadonlyMap<number, Float64Array>): void {
  const sk = tree.skeleton;
  for (let j = 0; j < sk.count; j++) {
    const p = sk.parent[j];
    const first = p < 0 ? main[j] : line[j] && main[p] !== j ? j : -1;
    if (first < 0 || sk.radius[first] < EVEN_FROM) continue;
    // (The tube's places, each once, where they are written, how far along it they are, and the sum of its places up to there.)
    const at: number[][] = [];
    const written: [Float64Array, number][][] = [];
    const S: number[] = [];
    const sum: number[][] = [];
    let last = first, collar = 0;
    for (let i = first; i >= 0 && line[i] && tree.nodeState?.[i] !== 2; i = main[i]) {
      const l = line[i]!;
      last = i;
      for (let o = 0; o < l.length; o += LINE_STRIDE) {
        const was = at[at.length - 1];
        const step = was ? Math.hypot(l[o] - was[0], l[o + 1] - was[1], l[o + 2] - was[2]) : 0;
        if (was && step < 1e-6) {
          written[written.length - 1].push([l, o]);
          continue;
        }
        const q = [l[o], l[o + 1], l[o + 2], l[o + 6]];
        S.push(was ? S[S.length - 1] + step : 0);
        sum.push(was ? sum[sum.length - 1].map((v, x) => v + 0.5 * step * (was[x] + q[x])) : [0, 0, 0, 0]);
        at.push(q);
        written.push([[l, o]]);
      }
      if (i === first) collar = S[S.length - 1];
    }
    const end = S[S.length - 1];
    const upTo = tips?.has(last) ? end - ENDS_DOME[0] * sk.radius[last] : end;
    let k = 1;
    // (The line's place at `s`, and how thick it is there, and the sums of both up to there.)
    const to = (s: number): [number[], number[]] => {
      while (k < S.length - 1 && S[k] < s) k++;
      while (k > 1 && S[k - 1] > s) k--;
      const step = S[k] - S[k - 1];
      const f = Math.min(1, Math.max(0, (s - S[k - 1]) / step));
      const [a, b] = [at[k - 1], at[k]];
      return [a.map((v, x) => v + (b[x] - v) * f), sum[k - 1].map((v, x) => v + step * f * (a[x] + 0.5 * f * (b[x] - a[x])))];
    };
    for (let q = 1; q < S.length - 1; q++) {
      const [l, o] = written[q][0];
      const h = Math.min(EVEN * l[o + 6], S[q], end - S[q]);
      if (l[o + 6] < EVEN_TO || h < 1e-4) continue;
      const [a, sa] = to(S[q] - h);
      const [b, sb] = to(S[q] + h);
      const d = norm(sub(b, a));
      for (const [m, w] of written[q]) for (let x = 0; x < 3; x++) [m[w + x], m[w + 3 + x]] = [(sb[x] - sa[x]) / (2 * h), d[x]];
      const collared = p >= 0 && collars && S[q] <= collar;
      const from = p < 0 ? EVEN_ABOVE : collars && !collared ? collar : 0;
      const wide = Math.min(EVEN * at[q][3], S[q] - from, upTo - S[q]);
      if (wide < 1e-4) continue;
      const [[, , , ra], [, , , before]] = to(S[q] - wide), [[, , , rb], [, , , after]] = to(S[q] + wide);
      const r = Math.min((after - before) / (2 * wide), at[q][3] + (collared ? 0 : EVEN_THICKER));
      for (const [m, w] of written[q]) [m[w + 6], m[w + 7]] = [r, (rb - ra) / (2 * wide)];
    }
  }
}

/**
 * The child each node's wood runs on into: the thickest, as it is the one going straightest on (a leader a
 * little thinner than a limb leaving at an angle carries the stem on; the limb leaves it).
 */
function mainChildren(sk: GrownTree["skeleton"]): Int32Array {
  const n = sk.count;
  const main = new Int32Array(n).fill(-1);
  const score = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0) continue;
    const g = sk.parent[p];
    const into = g < 0 ? [0, 1, 0] : norm([sk.x[p] - sk.x[g], sk.y[p] - sk.y[g], sk.z[p] - sk.z[g]]);
    const out = norm([sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]]);
    score[i] = sk.radius[i] * (0.5 + 0.5 * dot(into, out));
    if (main[p] < 0 || score[i] > score[main[p]]) main[p] = i;
  }
  return main;
}

/**
 * How many sides a tier gives wood of radius `r` on a tree whose trunk's is `trunk`: a twig the least (most of
 * the wood is twigs, and a twig is a few pixels across even close to), wood thicker than that more, the more
 * of the trunk's radius it has, up to the most on the trunk itself.
 */
function sidesFor(shape: TierShape, r: number, trunk: number): number {
  const [most, least] = shape.sides;
  // (A tube: a twig drawn as a ribbon is not one.)
  if (r < TWIG) return Math.max(3, Math.min(least, shape.twig.sides));
  return Math.max(least, Math.min(most, Math.round(least + 1 + (most - least - 1) * Math.min(1, r / trunk) ** 0.75)));
}

/**
 * A stem's buttresses: lobes round its foot where its roots run off, each its own size and a little off even
 * spacing. Gives `swell` — how much they widen the stem at an angle round it (1 none) and a height above
 * its foot, and how fast that changes round it (per radian) and up it (per m) — plus the `lobes` themselves so
 * radiating surface roots follow the same ridges.
 */
function buttresses(seed: number, hf: number, foot = 0): {
  swell: (angle: number, h: number) => [number, number, number];
  lobes: { angle: number; size: number }[];
} {
  // (A buttressed species' foot has more of them, and they stand out further: a cedar's fluted foot.)
  const count = 4 + Math.floor(hash01(seed, 17) * 3) + Math.round(3 * foot);
  const step = (Math.PI * 2) / count;
  const lobes: { angle: number; size: number }[] = [];
  for (let k = 0; k < count; k++) {
    lobes.push({
      angle: step * (k + (hash01(seed + k, 18) - 0.5) * 0.7),
      size: 0.35 + 0.65 * hash01(seed + k, 19),
    });
  }
  const sigma = step * BUTTRESS_WIDTH;
  const rise = BUTTRESS_RISE * hf;
  const swell = (angle: number, h: number): [number, number, number] => {
    let lobe = 0;
    let dLobe = 0;
    for (let k = 0; k < count; k++) {
      let d = angle - lobes[k].angle;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      const g = lobes[k].size * Math.exp(-0.5 * (d / sigma) ** 2);
      lobe += g;
      dLobe += (-g * d) / (sigma * sigma);
    }
    const A = BUTTRESS * (1 + 0.6 * foot) * Math.exp(-Math.max(0, h) / rise);
    const dA = h > 0 ? -A / rise : 0;
    const shape = Math.max(-0.04, lobe - 0.06);
    return [1 + A * shape, A * dLobe, dA * shape];
  };
  return { swell, lobes };
}

/**
 * Cambium vascular root-collar buttress evaluator in variant XZ azimuth `theta = atan2(z, x)` (m delta
 * relative to local centerline radius `r`). Matches the exact quadratic falloff & Gaussian lobe basis
 * of `evalStemRadiusAndGrad` (`foot.ts`) so natural Cambium trunks match `cambiumFootOf` within < 1 mm.
 */
function cambiumButtresses(cb: CambiumNativeData, rBase0: number, radiusAt?: (h: number) => number): {
  /** `moved`: how much of `rDelta` is the widening itself, moved to the ground on that side of a slope (0 on level ground). */
  evalDeltaTheta: (theta: number, h: number) => [rDelta: number, drDth: number, drDh: number, moved: number];
  lobes: { angle: number; size: number }[];
  hf: number;
  /** How far under the tree's foot the hill is at the lowest of it, on a slope. */
  under: number;
} {
  const hol = rBase0 * (0.02 + 0.05 * cb.rootFlare);
  const hHol = cb.flareH * 1.25;
  const sig = Math.max(0.22, cb.buttSigma);
  const ridges = cb.buttLobes.map((lb) => ({
    angle: lb.angle,
    out: rBase0 * (0.10 + 0.24 * cb.rootFlare) * lb.amp,
    height: cb.flareH * 2.1 * (0.82 + 0.28 * lb.amp),
    amp: lb.amp,
  }));
  const { slope } = cb, swell = slope && radiusAt ? widening(radiusAt, SWELL_TOP * cb.flareH) : undefined;
  /** (On a slope: as on level ground, at the height over the ground on that side.) */
  const evalOnSlope = (theta: number, h: number): [number, number, number, number] => {
    const [most] = swell!(0), [here, hereDh] = swell!(h);
    const [ground, byAngle, byHeight] = groundUnder(slope!, theta, h, (up) => {
      const [more, moreDh] = swell!(up), [delta, drDth, drDh] = evalLevel(theta, up);
      return [rBase0 - most + more + delta, up > 0 ? moreDh + drDh : 0, drDth];
    });
    const [more, moreDh] = swell!(h - ground), [delta, drDth, drDh] = evalLevel(theta, h - ground), up = h > ground ? moreDh + drDh : 0;
    return [delta + more - here, drDth - up * byAngle, up * (1 - byHeight) - hereDh, more - here];
  };
  const evalLevel = (theta: number, h: number): [number, number, number, number] => {
    const hc = Math.max(0, h);
    let holVal = 0;
    let dholDh = 0;
    if (hc < hHol && hHol > 1e-4) {
      const uH = 1 - hc / hHol;
      holVal = hol * uH * uH;
      dholDh = (-2 * hol * uH) / hHol;
    }
    let rSum = 0;
    let drDhSum = 0;
    let drDthSum = 0;
    for (let k = 0; k < ridges.length; k++) {
      const rd = ridges[k];
      if (hc >= rd.height || rd.height <= 1e-4 || rd.out <= 0) continue;
      const u = 1 - hc / rd.height;
      const v = u * u;
      const dvDh = (-2 * u) / rd.height;
      let dth = theta - rd.angle;
      dth -= Math.round(dth / (Math.PI * 2)) * Math.PI * 2;
      const z = dth / sig;
      const g = Math.exp(-0.5 * z * z);
      rSum += rd.out * v * g;
      drDhSum += rd.out * dvDh * g;
      drDthSum += (rd.out * v * -g * dth) / (sig * sig);
    }
    return [rSum - holVal, drDthSum, drDhSum - dholDh, 0];
  };
  return {
    evalDeltaTheta: swell ? evalOnSlope : evalLevel,
    lobes: ridges.map((r) => ({ angle: r.angle, size: r.amp })),
    hf: cb.flareH,
    under: cb.slope ? Math.hypot(...cb.slope) * rBase0 * (1.1 + 0.24 * cb.rootFlare) : 0,
  };
}

/** A stem's radius by the height over `y0`, from its centre line's samples (their lowest metres; under them, as at the first). */
function radiusUp(lines: readonly Float64Array[], y0: number): (h: number) => number {
  const at: [h: number, r: number][] = [];
  for (const l of lines) for (let o = 0; o < l.length && (at.length < 2 || at[at.length - 1][0] < 4); o += LINE_STRIDE) if (!at.length || l[o + 1] - y0 > at[at.length - 1][0]) at.push([l[o + 1] - y0, l[o + 6]]);
  return (h) => {
    let k = 1;
    while (k < at.length - 1 && at[k][0] < h) k++;
    if (at.length < 2) return at[0]?.[1] ?? 0;
    const [a, b] = [at[k - 1], at[k]];
    return a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (h - a[0]) / (b[0] - a[0])));
  };
}

/**
 * The wood under a stem's great limbs. The wood that feeds a limb runs down the stem beneath it, and an old trunk
 * is ribbed there: it widens into each limb it bears, more on the one side than on the other, and is no round post.
 */
const RIB = 0.55;
const RIB_LONG = 3;
const RIB_WIDTH = 0.42;

/**
 * The ribs a cambium stem has under the limbs of its first forks (`cambiumButtresses`' measures: by angle, and height
 * over its foot), or null. A joined fork (joinedForks.ts) is a surface of its own that flows into its arms already: no
 * rib under its limbs, and the stem is round again where one takes over.
 */
function limbRibs(sk: GrownTree["skeleton"], main: Int32Array, foot: number, joins?: ReturnType<typeof planJoinedForks>): { at: (theta: number, h: number) => [number, number, number]; top: number; /** Which they are, to tell one set from another. */ key: string } | null {
  const base = sk.radius[foot];
  if (!(base >= 0.12)) return null;
  const joined = new Set(joins?.junctions.map((k) => k.node)), seams: number[] = [];
  const on = new Set<number>(), ribs: { angle: number; out: number; h: number; long: number }[] = [];
  for (let i = main[foot]; i >= 0 && sk.y[i] - sk.y[foot] < 16 * base; i = main[i]) {
    on.add(i);
    const cut = joins?.cuts.get(i);
    for (const port of [cut?.start, cut?.end]) if (port) seams.push(port.row[1] - sk.y[foot]);
  }
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || !on.has(p) || on.has(i) || joined.has(p) || joins?.hidden.has(p) || sk.radius[i] < 0.3 * sk.radius[p]) continue;
    const x = sk.x[i] - sk.x[p], z = sk.z[i] - sk.z[p];
    const flat = Math.hypot(x, z), long = Math.hypot(flat, sk.y[i] - sk.y[p]), rise = Math.max(0, sk.y[i] - sk.y[p]) / Math.max(1e-6, flat);
    if (flat < 0.2 * long) continue;
    // (Widest where the limb's under side comes out of the stem, and what is over that lies inside the limb.)
    const out = sk.radius[p] * rise - (0.5 * sk.radius[i] * long) / flat;
    ribs.push({ angle: Math.atan2(z, x), out: RIB * sk.radius[i] * (0.8 + 0.4 * hash01(i, 71)), h: sk.y[p] - sk.y[foot] + Math.min(1.5 * sk.radius[p], Math.max(0, out)), long: RIB_LONG * sk.radius[p] * (0.8 + 0.5 * hash01(i, 73)) });
  }
  if (!ribs.length) return null;
  return {
    key: [...ribs.map((k) => k.angle), ...seams].map((x) => x.toFixed(3)).join(" "),
    top: Math.max(...ribs.map((k) => k.h + 0.35 * k.long)),
    at: (theta, h) => {
      let r = 0, dTheta = 0, dH = 0;
      for (const k of ribs) {
        // (Up from nothing to the limb, and soon gone above it.)
        const under = h <= k.h, over = under ? k.long : 0.35 * k.long, u = 1 - Math.abs(k.h - h) / over;
        if (u <= 0) continue;
        const v = under ? u * u : u * u * (3 - 2 * u), dv = (under ? 2 * u : -6 * u * (1 - u)) / over;
        let d = theta - k.angle;
        d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
        const g = k.out * Math.exp(-0.5 * (d / RIB_WIDTH) ** 2);
        r += g * v;
        dTheta -= (g * v * d) / (RIB_WIDTH * RIB_WIDTH);
        dH += g * dv;
      }
      for (const seam of seams) {
        const x = Math.abs(h - seam) / base;
        if (x >= 1) continue;
        const f = x * x * (3 - 2 * x);
        dH = dH * f + (r * 6 * x * (1 - x) * Math.sign(h - seam)) / base;
        r *= f;
        dTheta *= f;
      }
      return [r, dTheta, dH];
    },
  };
}

/**
 * How a stem's bark is laid over its root flare, from its centre lines (its first pieces, from its foot at
 * `y0`), the flare's height `hf` and its buttresses (`swell`, as `buttresses`): `along(a, angle)`, how far along
 * the wood a point is over its surface (not up its centre line: where the flare widens, and more on a
 * buttress, the surface runs out as well as up, and bark laid up the centre line was drawn out along it in
 * long smears); and `radius`, the stem's radius over its flare, which the bark is laid round there as round the
 * stem above (the shader's `aWood.w`, as a share of the radius), so its furrows run on down the flare and
 * spread out, as a real stem's do, and do not turn aside, crossing in chevrons where the bark's two sides
 * meet. Above twice the flare's height it is the centre line's own.
 */
export function flareBark(lines: readonly Float64Array[], y0: number, hf: number, swell?: (angle: number, h: number) => [number, number, number]): { along: (a: number, angle: number) => number; radius: number } {
  // (The centre line's samples up to twice the flare's height: how far along, how high, and the radius.)
  const as: number[] = [];
  const hs: number[] = [];
  const rs: number[] = [];
  let radius = 0;
  outer: for (const l of lines) {
    for (let o = 0; o < l.length; o += LINE_STRIDE) {
      if (as.length > 0 && l[o + 8] <= as[as.length - 1]) continue;
      const h = l[o + 1] - y0;
      as.push(l[o + 8]);
      hs.push(h);
      rs.push(l[o + 6]);
      if (h >= hf && radius === 0) radius = l[o + 6];
      if (h >= 2 * hf) break outer;
    }
  }
  if (radius === 0) radius = rs[rs.length - 1] ?? 0;
  const top = as[as.length - 1] ?? 0;
  /** The centre line's height and radius at `a` along it (on at the first piece's slope under its first sample). */
  const at = (a: number): [number, number] => {
    if (as.length < 2) return [a, rs[0] ?? 0];
    let k = 0;
    while (k + 1 < as.length - 1 && as[k + 1] <= a) k++;
    const f = (a - as[k]) / Math.max(1e-9, as[k + 1] - as[k]);
    return [hs[k] + (hs[k + 1] - hs[k]) * f, Math.max(0, rs[k] + (rs[k + 1] - rs[k]) * Math.max(0, f))];
  };
  /** The surface's distance out from the centre line at `a`, round at `angle`. */
  const out = (a: number, angle: number): number => {
    const [h, r] = at(a);
    return r * (swell ? swell(angle, h)[0] : 1);
  };
  const STEPS = 16;
  const along = (a: number, angle: number): number => {
    if (as.length < 2 || a >= top) return a;
    // (The surface's length from here up to the top of the flare, over its length up the centre line.)
    let extra = 0;
    let prev = out(a, angle);
    for (let k = 1; k <= STEPS; k++) {
      const da = (top - a) / STEPS;
      const next = out(a + da * k, angle);
      extra += Math.hypot(da, next - prev) - da;
      prev = next;
    }
    return a - extra;
  };
  return { along, radius };
}

/** Height (m, variant space) where near-tier trunk feet split cleanly from upper wood (`> stem.top + blendSpan`). */
export const FOOT_SPLIT_Y = 2.55;
/** Circumferential sides for far-near (`> footDetailDist`) and shrub feet below `FOOT_SPLIT_Y`. */
export const FOOT_FAR_SIDES = 20;
export const FOOT_FAR_SHRUB_SIDES = 12;

/**
 * Where a foot is thinner than this (m, its radius: a bush's stem, a sapling's), a ring of it has as many sides as it is
 * thick (`footSides`), and only the rings it needs are drawn. Thicker wood keeps the full count: `FOOT_NEAR_SIDES`.
 */
export const SLIM_STEM = 0.09;
/** How far its outline may stray from round for it (m): as far as a trunk half a metre in radius does over its 80 sides, two thirds of a pixel at a metre and a half. */
export const SLIM_STRAY = 0.0004;
/** How far its sides may stray for the rings left out (m), and the most between two rings (m). */
const SLIM_RINGS = 0.001;
const SLIM_PIECE = 0.28;
/** The fewest sides it has: under that a tube is seen to be one of flats. */
const SLIM_LEAST = 6;

/**
 * The fewest sides to a ring that keep its outline within `stray` of what it stands for, `out(angle)` metres from its
 * middle: a round one by its radius, one with ridges as a round one that turns as sharply as they do.
 */
export function footSides(out: (angle: number) => number, stray = SLIM_STRAY): number {
  const STEPS = 64, step = (2 * Math.PI) / STEPS, at = Array.from({ length: STEPS }, (_, k) => out(k * step));
  let bend = 0;
  for (let k = 0; k < STEPS; k++) {
    const [a, b, c] = [at[(k + STEPS - 1) % STEPS], at[k], at[(k + 1) % STEPS]], d = (c - a) / (2 * step);
    bend = Math.max(bend, Math.abs(b + (2 * d * d) / Math.max(b, 1e-6) - (a + c - 2 * b) / (step * step)));
  }
  return Math.max(SLIM_LEAST, Math.ceil(Math.PI / Math.acos(Math.max(0, 1 - stray / Math.max(bend, 1e-9))) - 1e-9));
}

export interface SplitNearWood {
  upper: Pieces;
  footClose: Pieces;
  footFar: Pieces;
}

/**
 * Split near-tier wood into `upper` (branches, twigs, proc roots, and stems above `FOOT_SPLIT_Y`),
 * `footClose` (`<= 128`-sided `TreeFoot` stems for close trees, a thin stem's as its thickness asks: `footSides`), and `footFar` (lean `20`-sided
 * `<= FOOT_SPLIT_Y` foot stems for mid-near trees), meeting vertex-for-vertex at `FOOT_SPLIT_Y`.
 */
export function splitNearWoodPieces(trees: readonly GrownTree[], shape: TierShape, ownRoots = true, onlyNodes?: Int32Array): SplitNearWood {
  return buildWoodPieces(trees, shape, ownRoots, true, true, onlyNodes);
}

/**
 * The wood of every variant at one distance, as tubes along the curves `woodLines` draws: one tube from each
 * stem's foot, and from where each limb leaves its parent, on through each node's thickest child, its rings
 * as many-sided as the wood is thick there (a ring with fewer sides than the one before it is stitched to
 * it), each tube's end closed in a rounded cap. Each vertex: `position` a point on the centre line;
 * `aRadial` which way the surface lies from it (as long as the surface swells there: buttresses), and the
 * radius there; `aNormal` which way the surface faces; `aLimb` the foot of the limb it is on (a stem's:
 * below its foot), and its variant; `aWood` how far along the wood from the ground (m, over the surface of
 * a stem's root flare: `flareBark`), its order, a number of its own (its tube's), and how much of its radius
 * the bark is laid round (under 1 on a root flare: `flareBark`); `aFrame` the ring's
 * own first direction out from the centre line (carried along the tube without twisting) and `aAxis` the
 * way the wood runs there, so a picture of bark can be wrapped round it (engine.ts).
 */
export function woodPieces(trees: readonly GrownTree[], shape: TierShape, ownRoots = true, footMesh = false): Pieces {
  return buildWoodPieces(trees, shape, ownRoots, footMesh, false).upper;
}

/** Sides to a lean tier's thinner tubes: an odd count, whose width hardly changes as it is walked round (four sides': by 1.4). */
const LEAN_SIDES = 5;
/** Half a ribbon's width, over its radius, where it stands for a limb that is a tube of six to nine sides near (a twig's, a ribbon near too: `RIBBON_WIDE`). */
const LIMB_RIBBON_WIDE = 0.97;

/**
 * The fewest of a tube's rings that keep both its sides within `stray` of where all of them put it, and no two further
 * apart along it than `piece`. A grown limb has a ring at every node, some of them a pixel or two apart further off.
 * Each ring kept is one of its own, so what is tied to it (its node, its bone in the wind) stays true.
 */
export function leanRings<T extends { c: number[]; r: number; along: number; breakBefore: boolean; dead: boolean }>(rings: readonly T[], stray: number, piece: number): T[] {
  const kept: T[] = [];
  for (let i = 0; i < rings.length; ) {
    const a = rings[i];
    kept.push(a);
    let next = i + 1;
    // (On from this ring as far as one straight piece will do, up to a break in the tube or where it turns dead.)
    for (let j = i + 2; j < rings.length; j++) {
      const b = rings[j];
      if (rings[j - 1].breakBefore || b.breakBefore || rings[j - 1].dead !== a.dead || b.dead !== a.dead || b.along - a.along > piece) break;
      const x = b.c[0] - a.c[0], y = b.c[1] - a.c[1], z = b.c[2] - a.c[2], l2 = Math.max(1e-12, x * x + y * y + z * z);
      let off = 0;
      for (let k = i + 1; k < j && off <= stray; k++) {
        const { c, r } = rings[k];
        const u = c[0] - a.c[0], v = c[1] - a.c[1], w = c[2] - a.c[2], t = Math.min(1, Math.max(0, (u * x + v * y + w * z) / l2));
        off = Math.hypot(u - x * t, v - y * t, w - z * t) + Math.abs(r - a.r - (b.r - a.r) * t);
      }
      if (off > stray) break;
      next = j;
    }
    i = next;
  }
  return kept;
}

/** A Cambium stem as it is drawn: its tube's nodes, its buttresses, and the ribs under its limbs. */
interface StemShape {
  chain: number[];
  buttresses: ReturnType<typeof cambiumButtresses>;
  ribs: ReturnType<typeof limbRibs>;
}

/**
 * A tree's wood where its limbs leave its stems, for the near trees: each stem's shape, the forks drawn as one surface,
 * and the limbs' feet, laid on the stems as they are drawn. (Laid on the round stem under its ribs, a limb's foot lay
 * inside the wood the rib adds there, up to a hand deep, and the bare limb came out of the trunk like a pipe.) Each
 * turns on the others: a foot holds a length of wood that a fork then leaves it, and a joined fork has no ribs.
 */
function jointsOf(tree: GrownTree, W: WoodLines, shape: TierShape): { stems: Map<number, StemShape>; feet?: LimbFeet; joins?: ReturnType<typeof planJoinedForks> } {
  const sk = tree.skeleton, trunk = sk.radius[0] || tree.size.trunkRadius;
  const stems = new Map<number, StemShape>(), stemOf = new Map<number, StemShape>();
  for (let j = 0; j < sk.count; j++) {
    if (sk.parent[j] >= 0 || !tree.cambium || tree.singleStem || !shape.round || sk.radius[j] < 0.04) continue;
    const chain: number[] = [];
    for (let at = W.main[j]; at >= 0 && W.line[at]; at = W.main[at]) chain.push(at);
    if (!chain.length) continue;
    const radiusAt = tree.cambium.slope ? radiusUp(chain.map((i) => W.line[i]!), sk.y[j]) : undefined;
    const stem: StemShape = { chain, buttresses: cambiumButtresses(tree.cambium, Math.max(sk.radius[j], 0.04), radiusAt), ribs: limbRibs(sk, W.main, j) };
    stems.set(j, stem);
    for (const i of chain) stemOf.set(i, stem);
  }
  const plan = (held?: LimbFeet["held"]) => (tree.joinedForks && shape.round ? planJoinedForks(sk, W, tree.nodeState, held) : undefined);
  const rib = (joins: ReturnType<typeof plan>) => { for (const [j, stem] of stems) stem.ribs = limbRibs(sk, W.main, j, joins); };
  if (!tree.cambium || !shape.fitted || !shape.round) {
    const joins = plan();
    rib(joins);
    return { stems, joins };
  }
  const swellOf = (node: number): StemSwell | undefined => {
    const stem = stemOf.get(node), ribs = stem?.ribs;
    if (!stem || !ribs) return undefined;
    const y0 = sk.y[sk.parent[stem.chain[0]]];
    return (theta, y) => {
      const h = y - y0;
      if (h <= 0 || h >= ribs.top) return [0, 0, 0];
      const [out, th, up] = ribs.at(theta, h), [b, bTh, bUp] = stem.buttresses.evalDeltaTheta(theta, h);
      return [out + b, th + bTh, up + bUp];
    };
  };
  const lay = () => limbFeet(tree, W, (r, widened) => sidesFor(shape, r, trunk) + (widened ? BUTTRESS_SIDES : 0), shape.sides[0], swellOf);
  let feet = lay(), joins = plan(feet.held);
  // (Until the ribs the feet were laid on are the ribs the forks leave: twice as a rule.)
  const said = () => [...stems.values()].map(({ ribs }) => ribs?.key ?? "").join();
  for (let pass = 0, was = said(); pass < 3; pass++, was = said()) {
    rib(joins);
    if (said() === was) break;
    feet = lay();
    joins = plan(feet.held);
  }
  return { stems, feet, joins };
}

function buildWoodPieces(
  trees: readonly GrownTree[],
  shape: TierShape,
  ownRoots: boolean,
  footMesh: boolean,
  split: boolean,
  onlyNodes?: Int32Array,
): SplitNearWood {
  const attrLayout = { position: 3, aRadial: 4, aNormal: 3, aLimb: 4, aWood: 4, aFrame: 3, aAxis: 3 };
  const bUpper = new Builder(attrLayout);
  const bFootClose = split ? new Builder(attrLayout) : bUpper;
  const bFootFar = split ? new Builder(attrLayout) : bUpper;
  const [P, RADIAL, NORMAL, LIMB, WOOD, FRAME, AXIS] = ["position", "aRadial", "aNormal", "aLimb", "aWood", "aFrame", "aAxis"].map((k) => bUpper.slot(k));
  trees.forEach((tree, v) => {
    bUpper.begin();
    if (split) {
      bFootClose.begin();
      bFootFar.begin();
    }
    if (tree.palm) {
      bUpper.setNode(-1);
      if (split) {
        bFootClose.setNode(-1);
        bFootFar.setNode(-1);
        palmStemSplitInto(bUpper, bFootClose, bFootFar, tree, shape, v);
        bFootClose.end();
        bFootFar.end();
      } else {
        palmStemInto(bUpper, tree, shape, v, footMesh);
      }
      const all = bUpper.index.splice(bUpper.start.index);
      bUpper.endBands([all, ...WOOD_BANDS.map(() => [])]);
      return;
    }

    const sk = tree.skeleton;
    const W = onlyNodes ? linesOf(tree, shape, onlyNodes) : woodLines(tree, shape);
    // The extra supporting runs at middle distance only need two
    // vertices per ring. Preserve the existing tubes on thick limbs.
    const lean = tree.cambium ? shape.lean : undefined;
    const thinnest = lean ? LEAN_THIN * drawnSize(tree.size) : 0;
    // (Never a tube where the near tier has a ribbon: on a bush of a metre and a half the share of its height is under a centimetre.)
    const ribbonBelow = shape.twig.sides === 2 ? TWIG : lean ? Math.max(TWIG, tree.size.height * lean.ribbon) : 0;
    // A middle ribbon represents the whole fine branch. Keep it about
    // one pixel wide at a projected height of 400 px. Otherwise the
    // subpixel fade removes it while its cluster is still plainly visible.
    const supportRadius = lean && tree.cambium?.scaffold ? Math.min(sk.radius[0] * shape.woodFrom, tree.size.height * 0.0012) : 0;
    const trunk = sk.radius[0] || tree.size.trunkRadius;
    const { stems, feet, joins } = jointsOf(tree, W, shape);
    const forkFrames = joins ? new Map<number, number[]>() : undefined;
    const upperBands: number[][] = [[], ...WOOD_BANDS.map(() => [])];
    const hf = flareHeight(tree.size, tree.buttress ?? 0);
    const ownOf = new Float64Array(sk.count).fill(0.5);
    const kidCount = new Uint16Array(sk.count);
    let rootStemIdx = 0;
    for (let i = 0; i < sk.count; i++) if (sk.parent[i] >= 0 && sk.radius[i] >= 0.3 * sk.radius[sk.parent[i]]) kidCount[sk.parent[i]]++;

    const stitchInto = (into: number[], a: number, na: number, c: number, nc: number) => {
      let i = 0;
      let j = 0;
      while (i < na || j < nc) {
        if (j >= nc || (i < na && (i + 1) / na <= (j + 1) / nc)) {
          into.push(a + (i % na), c + (j % nc), a + ((i + 1) % na));
          i++;
        } else {
          into.push(a + (i % na), c + (j % nc), c + ((j + 1) % nc));
          j++;
        }
      }
    };

    const wl = windLimbs(sk);

    // When only a subset of nodes is needed (e.g. pathReview contact check), skip chains whose wood cannot touch
    // any flagged node, touching fork junction port, or ancestor frame needed by a flagged descendant chain.
    let emitNode: Uint8Array | undefined;
    if (onlyNodes) {
      emitNode = new Uint8Array(sk.count);
      for (let i = 0; i < sk.count; i++) if (onlyNodes[i] >= 0) emitNode[i] = 1;
      if (joins) {
        for (const junction of joins.junctions) {
          let touch = junction.node >= 0 && onlyNodes[junction.node] >= 0;
          if (!touch) {
            for (let pi = 0; pi < junction.ports.length; pi++) {
              const pn = junction.ports[pi].node;
              if (pn >= 0 && onlyNodes[pn] >= 0) { touch = true; break; }
            }
          }
          if (touch) {
            if (junction.node >= 0) emitNode[junction.node] = 1;
            for (let pi = 0; pi < junction.ports.length; pi++) {
              const pn = junction.ports[pi].node;
              if (pn >= 0) emitNode[pn] = 1;
            }
          }
        }
      }
      for (let i = sk.count - 1; i >= 0; i--) {
        if (!emitNode[i]) continue;
        for (let anc = sk.parent[i]; anc >= 0 && !emitNode[anc]; anc = sk.parent[anc]) emitNode[anc] = 1;
      }
    }

    for (let j = 0; j < sk.count; j++) {
      const p = sk.parent[j];
      const chain: number[] = [];
      let at = p < 0 ? W.main[j] : W.line[j] && W.main[p] !== j ? j : -1;
      while (at >= 0 && W.line[at]) {
        chain.push(at);
        at = W.main[at];
      }
      if (chain.length === 0) continue;

      const foot = p < 0 ? j : -1;
      const stemOrderAttr = foot >= 0 && footMesh ? -rootStemIdx : 0;
      if (foot >= 0) rootStemIdx++;
      if (emitNode) {
        let needed = false;
        for (let ci = 0; ci < chain.length; ci++) if (emitNode[chain[ci]]) { needed = true; break; }
        if (!needed) continue;
      }

      const own = hash01(chain[0], v * 131 + 5);
      const ownFrom = p < 0 ? own : ownOf[p];
      const blend = p < 0 ? 1 : 4 * sk.radius[j] + 0.3;
      for (const i of chain) ownOf[i] = own;
      if (p < 0) ownOf[j] = own;
      // (A lean tier's stems are never its thin wood: a trunk fitted to a surveyed one has another width than its own.)
      const bandOf = lean ? (r: number) => (r < thinnest && foot < 0 ? WOOD_BANDS.length : 0) : (r: number) => WOOD_BANDS.reduce((k, e) => (r < e ? k + 1 : k), 0);
      const stemShape = foot >= 0 ? stems.get(foot) : undefined, cambiumCollar = stemShape !== undefined;
      const radiusAt = cambiumCollar && tree.cambium!.slope ? radiusUp(chain.map((i) => W.line[i]!), sk.y[foot]) : undefined;
      const cbSpec = stemShape?.buttresses ?? null;
      const flared = !cambiumCollar && foot >= 0 && shape.round && sk.radius[foot] > 0.06 && sk.radius[foot] > 1.02 * sk.radius[chain[0]];
      const buttSpec = flared ? buttresses(foot * 7 + v * 1013, hf, tree.buttress ?? 0) : null;
      const ribs = stemShape?.ribs ?? null;
      const collarHf = cbSpec ? cbSpec.hf : hf;
      // (On a slope its base ends lower, and the ridges up the hill end higher.)
      const slope = foot >= 0 && !tree.singleStem ? tree.cambium?.slope : undefined, under = cbSpec ? cbSpec.under : slope ? 1.3 * Math.hypot(...slope) * sk.radius[foot] : 0;
      const lobe = buttSpec ? buttSpec.swell : null;
      const startAlong = W.line[chain[0]]![8];
      const parts = flared || cambiumCollar ? chain.findIndex((i) => (kidCount[i] ?? 0) > 1) : -1;
      const cbBarkSwell = cbSpec
        ? (angle: number, h: number): [number, number, number] => {
            const [rd, dth, dh, moved] = cbSpec.evalDeltaTheta(angle, h);
            const rRef = Math.max(0.04, radiusAt ? radiusAt(h) : sk.radius[foot]);
            return [Math.max(0.84 * (1 + moved / rRef), 1 + rd / rRef), dth / rRef, dh / rRef];
          }
        : undefined;
      const bark = flared || cambiumCollar
        ? flareBark((parts >= 0 ? chain.slice(0, parts + 1) : chain).map((i) => W.line[i]!), sk.y[foot], collarHf + 0.5 * under, lobe ?? cbBarkSwell)
        : null;
      const slims = foot >= 0 && !tree.singleStem && shape.round;
      /** How much a slim stem's ridges stand out from it on one side, `h` over its foot (m). */
      const ridge = (angle: number, h: number, r: number) => (cbSpec ? cbSpec.evalDeltaTheta(angle, h)[0] : lobe ? r * (lobe(angle, h)[0] - 1) : 0);
      const ownAt = (along: number) => {
        const f = Math.min(1, Math.max(0, (along - startAlong) / blend));
        return ownFrom + (own - ownFrom) * f * f * (3 - 2 * f);
      };

      const parentLines = p >= 0 && shape.round ? [W.line[p], W.line[W.main[p]]].filter((l): l is Float64Array => !!l) : [];
      const leaving = (x: number[], rLimb: number): { n: number[]; w: number } | null => {
        let best = Infinity;
        let n: number[] = [];
        for (const l of parentLines) {
          for (let o = 0; o + LINE_STRIDE < l.length; o += LINE_STRIDE) {
            const a = [l[o], l[o + 1], l[o + 2]];
            const dd = [l[o + LINE_STRIDE] - a[0], l[o + LINE_STRIDE + 1] - a[1], l[o + LINE_STRIDE + 2] - a[2]];
            const l2 = dot(dd, dd);
            const f = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(x, a), dd) / l2)) : 0;
            const off = sub(x, add(a, scale(dd, f)));
            const out = Math.hypot(off[0], off[1], off[2]) - (l[o + 6] + (l[o + LINE_STRIDE + 6] - l[o + 6]) * f);
            if (out < best) {
              best = out;
              n = norm(off);
            }
          }
        }
        if (n.length === 0) return null;
        const t = Math.min(1, Math.max(0, best / (1.5 * rLimb)));
        return { n, w: 1 - t * t * (3 - 2 * t) };
      };

      interface ChainSample {
        node: number;
        breakBefore: boolean;
        c: number[];
        d: number[];
        r: number;
        g: number;
        limb: number[];
        order: number;
        along: number;
        doBlend: boolean;
        dead: boolean;
        fork?: ForkRing;
        boundary?: { first: number; sides: number };
        /** A ring of the limb's foot (`limbFoot`), laid as it stands. */
        foot?: FootRing;
        /** On the dome its wood ends in: how far that has closed (1: not yet), and what widens the stem with it. */
        closing?: number;
      }

      const emitChainTo = (
        b: Builder,
        bands: number[][],
        samplesList: readonly ChainSample[],
        precomputedU: readonly number[][] | null,
        useFootClose: boolean,
        useFootFar: boolean,
        forceSeamIdx: number,
        startIdx: number,
        endIdx: number,
        capEnd: boolean,
        initialU?: readonly number[],
      ) => {
        let u: number[] = initialU ? [...initialU] : [];
        let last = -1;
        let lastSides = 0;
        let lastR = 0;
        let end = { c: [0, 1, 0], d: [0, 1, 0], r: 0, attrs: { limb: [0, 0, 0], order: 0, along: 0 }, dead: false };
        let inRibbon = false;

        const emitRing = (idx: number, smp: ChainSample): number => {
          const { c, d, r, g, limb, order, along, doBlend, dead, fork, boundary, foot: laid, closing = 1 } = smp;
          if (laid) {
            const A = laid.at;
            let first = -1;
            for (let s = 0, o = 0; s < laid.sides; s++, o += FOOT_STRIDE) {
              b.putAt(P, A[o], A[o + 1], A[o + 2]);
              b.putAt(RADIAL, A[o + 10], A[o + 11], A[o + 12], A[o + 13]);
              b.putAt(NORMAL, A[o + 14], A[o + 15], A[o + 16]);
              b.putAt(LIMB, limb[0], limb[1], limb[2], v);
              b.putAt(WOOD, A[o + 9], order, ownAt(A[o + 9]), A[o + 17]);
              b.putAt(FRAME, A[o + 6], A[o + 7], A[o + 8]);
              b.putAt(AXIS, A[o + 3], A[o + 4], A[o + 5]);
              const k = b.next();
              if (first < 0) first = k;
            }
            if (last >= 0) stitchInto(bands[bands.length === 1 ? 0 : bandOf(Math.max(lastR, r))], last, lastSides, first, laid.sides);
            last = first;
            lastSides = laid.sides;
            lastR = r;
            u = smp.d;
            end = { c, d, r, attrs: { limb, order, along }, dead };
            return first;
          }
          if (precomputedU) {
            u = precomputedU[idx];
          } else {
            u = u.length ? norm(sub(u, scale(d, dot(u, d)))) : basis(d)[0];
            if (!Number.isFinite(u[0]) || Math.hypot(u[0], u[1], u[2]) < 0.5) u = basis(d)[0];
          }
          const w = cross(d, u);
          const h = foot >= 0 ? c[1] - sk.y[foot] : 0;
          const swells = (lobe !== null || cbSpec !== null) && h < (under ? SWELL_TOP : 2.5) * collarHf + under;
          const barkShare = bark ? Math.min(1, bark.radius / Math.max(r, 1e-4)) : 1;
          const ribbed = ribs !== null && h > 0 && h < ribs.top;
          const baseSides = (lean ? (r < lean.stout * tree.size.height ? LEAN_SIDES : shape.sides[0]) : sidesFor(shape, r, trunk)) + (swells || ribbed ? BUTTRESS_SIDES : 0);
          let footRingSides = baseSides;
          if (idx !== forceSeamIdx && shape.round && foot >= 0 && h <= 2.65) {
            if (useFootClose) {
              footRingSides =
                shape.twig.sides === 2
                  ? tree.size.trunkRadius < 0.045
                    ? FOOT_SHRUB_SIDES
                    : h <= 1.65
                      ? FOOT_NEAR_SIDES
                      : 80
                  : Math.max(baseSides, FOOT_MID_SIDES);
            } else if (useFootFar) {
              footRingSides = tree.size.trunkRadius < 0.045 ? FOOT_FAR_SHRUB_SIDES : FOOT_FAR_SIDES;
            }
            if (slims && r < SLIM_STEM && (useFootClose || useFootFar)) footRingSides = Math.min(footRingSides, footSides(swells ? (angle) => Math.max(0.84 * r, r + ridge(angle, h, r)) : () => r));
          }
          const sides =
            idx !== forceSeamIdx && tree.singleStem && shape.round && foot >= 0 && order <= 0 && h <= Math.max(2.5 * hf, 2.2)
              ? Math.max(footRingSides, STUMP_FOOT_SIDES)
              : footRingSides;
          let first = -1;
          const ownV = ownAt(along);
          // An ellipse with axes r*exp(k) and r*exp(-k) carries exactly the round section's area.
          const fu = fork ? dot(fork.across, u) : 0, fw = fork ? dot(fork.across, w) : 0;
          const projected = fork ? Math.hypot(fu, fw) : 0;
          const logStretch = fork ? fork.stretch * projected * projected : 0;
          const axisSquared = fork ? Math.exp(2 * logStretch) : 1;
          const levelCollar = Boolean(tree.cambium && !tree.singleStem && foot >= 0 && shape.round && h < 0.95);
          const tLvl = levelCollar ? Math.min(1, Math.max(0, (h - 0.30) / 0.65)) : 1;
          const levelW = levelCollar ? 1 - tLvl * tLvl * (3 - 2 * tLvl) : 0;
          // (Further off, a tube of few sides, its corners on the round wood, is thinner to look at than that wood: six
          // sides, by a twentieth. Drawn as wide across as the round one, or the trunk thins where it is handed over.)
          const asRound = shape.round ? 1 : Math.PI / sides / Math.sin(Math.PI / sides);
          for (let s = 0; s < sides; s++) {
            const a = (s / sides) * Math.PI * 2;
            const cs = Math.cos(a);
            const sn = Math.sin(a);
            let e0 = u[0] * cs + w[0] * sn;
            let e1 = u[1] * cs + w[1] * sn;
            let e2 = u[2] * cs + w[2] * sn;
            let r0 = -u[0] * sn + w[0] * cs;
            let r1 = -u[1] * sn + w[1] * cs;
            let r2 = -u[2] * sn + w[2] * cs;
            if (levelW > 0) {
              const ehL = Math.hypot(e0, e2) || 1;
              const eh0 = e0 / ehL;
              const eh2 = e2 / ehL;
              if (levelW >= 0.9999) {
                e0 = eh0;
                e1 = 0;
                e2 = eh2;
                r0 = -eh2;
                r1 = 0;
                r2 = eh0;
              } else {
                const bx = e0 + (eh0 - e0) * levelW;
                const by = e1 * (1 - levelW);
                const bz = e2 + (eh2 - e2) * levelW;
                const bl = Math.hypot(bx, by, bz) || 1;
                e0 = bx / bl;
                e1 = by / bl;
                e2 = bz / bl;
                const tx = r0 + (-eh2 - r0) * levelW;
                const ty = r1 * (1 - levelW);
                const tz = r2 + (eh0 - r2) * levelW;
                const tl = Math.hypot(tx, ty, tz) || 1;
                r0 = tx / tl;
                r1 = ty / tl;
                r2 = tz / tl;
              }
            }
            let m = 1;
            let mA = 0;
            let mH = 0;
            // (How many times its radius the trunk itself is on this side: on a slope its widening is lower down the hill.)
            let trunk = 1;
            if (swells || ribbed) {
              if (cbSpec) {
                const theta = Math.atan2(e2, e0);
                const h2 = e0 * e0 + e2 * e2;
                const dthetaDa = h2 > 1e-6 ? (e0 * r2 - e2 * r0) / h2 : 0;
                let [rDelta, drDth, drDh, moved] = cbSpec.evalDeltaTheta(theta, h);
                if (ribbed) {
                  const [r, th, up] = ribs.at(theta, h);
                  rDelta = (rDelta + r) * closing;
                  drDth = (drDth + th) * closing;
                  drDh = (drDh + up) * closing;
                }
                const rSafe = Math.max(1e-4, r);
                trunk = Math.max(0.1, 1 + moved / rSafe);
                const mRaw = 1 + rDelta / rSafe, least = 0.84 * trunk;
                if (mRaw >= least) {
                  m = mRaw;
                  mA = (drDth / rSafe) * dthetaDa;
                  mH = drDh / rSafe;
                } else {
                  m = least;
                }
              } else if (lobe) {
                [m, mA, mH] = lobe(a, h);
              }
            }
            let forkSlope = 0;
            if (fork && projected > 1e-5) {
              const ca = (fu * cs + fw * sn) / projected;
              const dca = (-fu * sn + fw * cs) / projected;
              const ca2 = ca * ca, sa2 = Math.max(0, 1 - ca2);
              const radial = 1 / Math.sqrt(ca2 / axisSquared + sa2 * axisSquared);
              const cube = radial ** 3;
              m = radial;
              mA = ca * dca * (axisSquared - 1 / axisSquared) * cube;
              forkSlope = (ca2 / axisSquared - sa2 * axisSquared) * cube * fork.slope * projected * projected;
            }
            const slopeAlong = fork ? g * m + r * forkSlope : g * m + r * mH * d[1];
            const q0 = e0 - r0 * (mA / m) - d[0] * slopeAlong;
            const q1 = e1 - r1 * (mA / m) - d[1] * slopeAlong;
            const q2 = e2 - r2 * (mA / m) - d[2] * slopeAlong;
            const ql = Math.hypot(q0, q1, q2) || 1;
            let n0 = q0 / ql;
            let n1 = q1 / ql;
            let n2 = q2 / ql;
            if (doBlend) {
              const drawR = fork ? r * m : r;
              const atPt = leaving([c[0] + e0 * drawR, c[1] + e1 * drawR, c[2] + e2 * drawR], r);
              if (atPt && atPt.w > 0) [n0, n1, n2] = norm(add(scale([n0, n1, n2], 1 - atPt.w), scale(atPt.n, atPt.w)));
            }
            const barkAlong = bark ? bark.along(along, a) : along;
            b.putAt(P, c[0], c[1], c[2]);
            if (trunk === 1) b.putAt(RADIAL, e0 * m, e1 * m, e2 * m, r * asRound);
            else b.putAt(RADIAL, (e0 * m) / trunk, (e1 * m) / trunk, (e2 * m) / trunk, r * trunk * asRound);
            b.putAt(NORMAL, n0, n1, n2);
            b.putAt(LIMB, limb[0], limb[1], limb[2], v);
            b.putAt(WOOD, barkAlong, order, ownV, dead ? 4 : trunk === 1 ? barkShare : Math.min(1, barkShare / trunk));
            b.putAt(FRAME, u[0], u[1], u[2]);
            b.putAt(AXIS, d[0], d[1], d[2]);
            const k = b.next();
            if (first < 0) first = k;
          }
          if (last >= 0) stitchInto(bands[bands.length === 1 ? 0 : bandOf(Math.max(lastR, r))], last, lastSides, first, sides);
          last = first;
          lastSides = sides;
          lastR = r;
          end = { c, d, r, attrs: { limb, order, along }, dead };
          if (boundary && b === bUpper) {
            boundary.first = first;
            boundary.sides = sides;
          }
          return first;
        };

        const capTube = () => {
          const { c, d, r, attrs } = end;
          const into = bands[bands.length === 1 ? 0 : bandOf(r)];
          const w = cross(d, u);
          let rim = last;
          let rimSides = lastSides;
          const deadEnd = end.dead;
          const capWoodW = deadEnd ? 4 : 1;
          if (lastSides >= CAP_RING_SIDES) {
            const cs = Math.cos(CAP_RING);
            const sn = Math.sin(CAP_RING);
            let first = -1;
            for (let s = 0; s < lastSides; s++) {
              const a = (s / lastSides) * Math.PI * 2;
              const e = [u[0] * Math.cos(a) + w[0] * Math.sin(a), u[1] * Math.cos(a) + w[1] * Math.sin(a), u[2] * Math.cos(a) + w[2] * Math.sin(a)];
              const dir = [e[0] * cs + d[0] * sn, e[1] * cs + d[1] * sn, e[2] * cs + d[2] * sn];
              const k = b.vertex({ position: c, aRadial: [...dir, r], aNormal: dir, aLimb: [...attrs.limb, v], aWood: [attrs.along, attrs.order, ownAt(attrs.along), capWoodW], aFrame: u, aAxis: d });
              if (first < 0) first = k;
            }
            stitchInto(into, rim, rimSides, first, lastSides);
            rim = first;
          }
          const tip = b.vertex({ position: c, aRadial: [...d, r], aNormal: d, aLimb: [...attrs.limb, v], aWood: [attrs.along, attrs.order, ownAt(attrs.along), capWoodW], aFrame: u, aAxis: d });
          for (let s = 0; s < rimSides; s++) into.push(rim + s, tip, rim + ((s + 1) % rimSides));
        };

        const ribbonRing = (c: number[], d: number[], r: number, limb: number[], order: number, along: number, dead: boolean) => {
          u = u.length ? norm(sub(u, scale(d, dot(u, d)))) : basis(d)[0];
          if (!Number.isFinite(u[0]) || Math.hypot(u[0], u[1], u[2]) < 0.5) u = basis(d)[0];
          const own = r;
          r = Math.max(r, supportRadius);
          // (How much of the radius is not the wood's own, for the material, which draws it as thin and as brown as it is: `MID_RIBBON_PX`.)
          const widened = shape.fitted ? 1 - own / r : 0;
          const ownV = ownAt(along);
          const woodW = dead ? 4 : 1;
          let k = -1;
          // (A stem's lowest wood is round near, however thin: its foot.)
          const wide = lean && (r >= TWIG || (foot >= 0 && c[1] - sk.y[foot] <= 2.65)) ? LIMB_RIBBON_WIDE : RIBBON_WIDE;
          for (const side of [-wide, wide]) {
            b.putAt(P, c[0], c[1], c[2]);
            b.putAt(RADIAL, side, widened, 0, r);
            b.putAt(NORMAL, 0, 0, 0);
            b.putAt(LIMB, limb[0], limb[1], limb[2], v);
            b.putAt(WOOD, along, order, ownV, woodW);
            b.putAt(FRAME, u[0], u[1], u[2]);
            b.putAt(AXIS, d[0], d[1], d[2]);
            const atIdx = b.next();
            if (k < 0) k = atIdx;
          }
          if (last >= 0) bands[bands.length === 1 ? 0 : bandOf(Math.max(lastR, r))].push(last, last + 1, k, last + 1, k + 1, k);
          last = k;
          lastSides = 2;
          lastR = r;
          end = { c, d, r, attrs: { limb, order, along }, dead };
        };

        const ribbonTip = () => {
          const { c, d, r, attrs, dead } = end;
          if (last < 0) return;
          const tip = b.vertex({ position: [c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r], aRadial: [0, 0, 0, r], aNormal: [0, 0, 0], aLimb: [...attrs.limb, v], aWood: [attrs.along + r, attrs.order, ownAt(attrs.along), dead ? 4 : 1], aFrame: u, aAxis: d });
          bands[bands.length === 1 ? 0 : bandOf(r)].push(last, last + 1, tip);
        };

        for (let idx = startIdx; idx <= endIdx; idx++) {
          const smp = samplesList[idx];
          b.setNode(smp.node);
          if (idx > startIdx && smp.breakBefore) last = -1;
          const h = foot >= 0 ? smp.c[1] - sk.y[foot] : 0;
          const keepRound = (useFootClose || useFootFar) && foot >= 0 && h <= 2.65;
          if (!keepRound && idx !== forceSeamIdx && !smp.boundary && ribbonBelow > 0 && (inRibbon || smp.r < ribbonBelow)) {
            if (!inRibbon) {
              inRibbon = true;
              if (last >= 0) {
                // (Lean, its open end is a few pixels across, and its ribbon runs on out of it.)
                if (!lean) capTube();
                last = -1;
                ribbonRing(end.c, end.d, lean ? end.r : smp.r, end.attrs.limb, end.attrs.order, end.attrs.along, end.dead);
              }
            }
            ribbonRing(smp.c, smp.d, smp.r, smp.limb, smp.order, smp.along, smp.dead);
          } else {
            emitRing(idx, smp);
          }
          if (forkFrames && kidCount[smp.node] > 1 && (idx === endIdx || samplesList[idx + 1].node !== smp.node)) {
            forkFrames.set(smp.node, u);
          }
        }
        if (capEnd) {
          if (!inRibbon) capTube();
          else if (!lean) ribbonTip();
        }
      };

      const chainSamples: ChainSample[] = [];
      let lastKey = "";
      let brokeChain = false;
      for (let q = 0; q < chain.length; q++) {
        const i = chain[q];
        const isDead = tree.nodeState?.[i] === 2;
        if (!isDead && joins?.hidden.has(i)) {
          brokeChain = true;
          lastKey = "";
          continue;
        }
        const cut = isDead ? undefined : joins?.cuts.get(i);
        const line = (isDead ? undefined : joins?.lines.get(i)) ?? W.line[i]!;
        const limbNode = wl.node[i];
        const limb = wl.foot(i);
        const woodOrder = foot >= 0 && sk.order[i] === 0 ? stemOrderAttr : sk.order[i];
        const key = `${limbNode},${sk.order[i]}`;
        const samples = line.length / LINE_STRIDE;
        const profiles = cut || isDead ? undefined : W.forkRings?.get(i);
        for (let s = 0; s < samples; s++) {
          const o = s * LINE_STRIDE;
          const fork = profiles?.[s];
          const c = [line[o], line[o + 1], line[o + 2]];
          const d = [line[o + 3], line[o + 4], line[o + 5]];
          if (s === 0) {
            if (q > 0 && key === lastKey && !cut?.start && !brokeChain) continue;
            if (q === 0 && foot >= 0) {
              const deep = UNDERGROUND + UNDERGROUND_RADII * line[o + 6] + under;
              const straightSkirt = Boolean(tree.cambium && !tree.singleStem);
              chainSamples.push({
                node: i,
                breakBefore: false,
                c: straightSkirt ? [c[0], c[1] - deep, c[2]] : [c[0] - d[0] * deep, c[1] - d[1] * deep, c[2] - d[2] * deep],
                d,
                r: tree.singleStem || footMesh ? line[o + 6] : line[o + 6] * 1.15,
                g: 0,
                limb,
                order: woodOrder,
                along: line[o + 8] - deep,
                doBlend: false,
                dead: false,
              });
              // (Down the hill its base shows as far as the ground there.)
              if (under > 0 && shape.round) {
                for (let n = Math.max(2, Math.ceil(under / 0.06)), k = n; k > 0; k--) {
                  const down = (under * k) / n;
                  chainSamples.push({ ...chainSamples[0], c: [c[0], c[1] - down, c[2]], r: line[o + 6], along: line[o + 8] - down });
                }
              }
            }
          }
          const boundary = s === 0 ? cut?.start : s === samples - 1 ? cut?.end : undefined;
          chainSamples.push({
            node: i,
            breakBefore: (s === 0 && q > 0) || brokeChain,
            c,
            d,
            r: line[o + 6],
            g: line[o + 7],
            limb,
            order: woodOrder,
            along: line[o + 8],
            doBlend: q === 0 && parentLines.length > 0 && !cut?.start,
            dead: isDead,
            fork,
            boundary,
          });
          brokeChain = false;
        }
        lastKey = key;
      }
      const tip = W.tips?.get(chain[chain.length - 1]);
      if (tip && chainSamples.length > 0 && !chainSamples[chainSamples.length - 1].boundary) {
        const at = chainSamples[chainSamples.length - 1];
        for (let o = 0; o < tip.length; o += LINE_STRIDE) {
          chainSamples.push({ ...at, breakBefore: false, c: [tip[o], tip[o + 1], tip[o + 2]], d: [tip[o + 3], tip[o + 4], tip[o + 5]], r: tip[o + 6], g: tip[o + 7], along: tip[o + 8], fork: undefined, closing: Math.min(1, tip[o + 6] / Math.max(at.r, 1e-6)) });
        }
      }

      const stands = p >= 0 && chainSamples.length > 1 && !chainSamples[0].boundary ? feet?.of.get(j) : undefined;
      if (stands) {
        // (On from the foot, the tube's own rings past it.)
        const from = chainSamples.findIndex((smp) => smp.along > stands.along - 1e-6);
        const { limb, order, node, along, r, c } = chainSamples[from];
        chainSamples.splice(0, from, ...stands.rings.map((foot): ChainSample => ({ node, breakBefore: false, c, d: stands.u, r, g: 0, limb, order, along, doBlend: false, dead: false, foot })));
      }

      if (split && foot >= 0 && chainSamples.length > 0) {
        // Compute exact parallel-transported frame `u` across the full stem once so close/far/upper agree at the seam.
        const preU: number[][] = new Array(chainSamples.length);
        let curU: number[] = [];
        for (let idx = 0; idx < chainSamples.length; idx++) {
          const d = chainSamples[idx].d;
          curU = curU.length ? norm(sub(curU, scale(d, dot(curU, d)))) : basis(d)[0];
          if (!Number.isFinite(curU[0]) || Math.hypot(curU[0], curU[1], curU[2]) < 0.5) curU = basis(d)[0];
          preU[idx] = curU;
        }
        const footY0 = sk.y[foot];
        const seamIdx = chainSamples.findIndex((smp) => smp.c[1] - footY0 >= FOOT_SPLIT_Y);
        if (!onlyNodes) {
          const footEnd = seamIdx >= 0 ? seamIdx : chainSamples.length - 1;
          const closeBands = [bFootClose.index];
          const farBands = [bFootFar.index];
          if (slims && chainSamples.slice(0, footEnd + 1).some((smp) => smp.r < SLIM_STEM)) {
            // (Where it is slim, its rings as few as its shape allows, ridges and all: a bush's stem has a node every few centimetres. All of them down a slope.)
            const as = chainSamples.slice(0, footEnd + 1).map((smp, at) => {
              const h = smp.c[1] - footY0;
              let out = 0;
              if (h < 2.5 * collarHf) for (let k = 0; k < 32; k++) out = Math.max(out, ridge((k * Math.PI) / 16, h, smp.r));
              return { c: smp.c, r: smp.r + out, along: smp.along, breakBefore: smp.breakBefore || at < 2 || smp.r >= SLIM_STEM || (under > 0 && h < SWELL_TOP * collarHf + under), dead: smp.dead, at };
            });
            const kept = leanRings(as, SLIM_RINGS, SLIM_PIECE).map((k) => k.at);
            emitChainTo(bFootClose, closeBands, kept.map((k) => chainSamples[k]), kept.map((k) => preU[k]), true, false, seamIdx >= 0 ? kept.length - 1 : -1, 0, kept.length - 1, seamIdx < 0);
            // (A limb takes its first direction from the ring it leaves at, drawn or not.)
            for (let k = 0; forkFrames && k <= footEnd; k++) if (kidCount[chainSamples[k].node] > 1) forkFrames.set(chainSamples[k].node, preU[k]);
          } else emitChainTo(bFootClose, closeBands, chainSamples, preU, true, false, seamIdx, 0, footEnd, seamIdx < 0);

          const farSamples: ChainSample[] = [];
          const farPreU: number[][] = [];
          let lastFarH = -1e9;
          let farSeamIdx = -1;
          for (let idx = 0; idx <= footEnd; idx++) {
            const h = chainSamples[idx].c[1] - footY0;
            const mustKeep =
              idx === 0 ||
              idx === 1 ||
              idx === footEnd ||
              chainSamples[idx].breakBefore ||
              // (The last before a break too: the next tube starts there, and the trunk stopped short of it.)
              chainSamples[idx + 1]?.breakBefore ||
              Math.abs(h - 1.4) < 0.06 ||
              h - lastFarH >= 0.28;
            if (mustKeep) {
              if (idx === seamIdx) farSeamIdx = farSamples.length;
              farSamples.push(chainSamples[idx]);
              farPreU.push(preU[idx]);
              lastFarH = h;
            }
          }
          emitChainTo(bFootFar, farBands, farSamples, farPreU, false, true, farSeamIdx, 0, farSamples.length - 1, seamIdx < 0);
        }

        if (seamIdx >= 0) {
          emitChainTo(bUpper, upperBands, chainSamples, preU, false, false, seamIdx, seamIdx, chainSamples.length - 1, true);
        }
      } else {
        const rings = lean ? leanRings(chainSamples, lean.stray * tree.size.height, lean.piece * tree.size.height) : chainSamples;
        emitChainTo(bUpper, upperBands, rings, null, footMesh && foot >= 0, false, -1, 0, rings.length - 1, true, forkFrames?.get(p));
      }

      // (Not Cambium's: its collar's ridges are its roots, and a tube laid through each came out the other side as a peg.)
      if (ownRoots && buttSpec && sk.radius[foot] >= 0.12) {
        bUpper.setNode(-2);
        const rFoot = sk.radius[foot];
        const butt = tree.buttress ?? 0.25;
        const sorted = [...buttSpec.lobes].sort((a, b) => b.size - a.size);
        const strong = sorted.filter((l) => l.size >= 0.48);
        const pool = strong.length >= 3 ? strong : sorted;
        const rootCount = Math.min(pool.length, Math.max(3, Math.round(3 + 3 * butt)));
        const rootLimb: [number, number, number] = [0, -2, 0];
        const cx0 = sk.x[foot];
        const cy0 = sk.y[foot];
        const cz0 = sk.z[foot];
        const ROOT_STATIONS = [0, 0.24, 0.52, 0.80, 1.0] as const;
        const ROOT_SIDES = 10;
        const rMaxCap = 0.44 * trunk;
        for (let ri = 0; ri < rootCount; ri++) {
          const lb = pool[ri];
          const rBase = Math.max(
            0.022,
            Math.min(rMaxCap, rFoot * (0.20 + 0.13 * lb.size) * (0.85 + 0.30 * butt)),
          );
          const rTip = Math.max(0.018, Math.min(0.35 * rBase, 0.045 * rFoot));
          const reach = rFoot * (1.35 + 1.55 * butt) * (0.78 + 0.42 * lb.size);
          const rStart = 0.22 * rFoot;
          const wiggle = (hash01(foot * 31 + v * 977 + ri, 71) - 0.5) * 0.28;
          const hook = (hash01(foot * 31 + v * 977 + ri, 72) - 0.5) * 0.16;
          const rads = ROOT_STATIONS.map((t) => (t >= 1 ? rTip : Math.max(rTip, Math.min(rMaxCap, rBase * (1 - 0.62 * t) ** 1.15))));
          const pts = ROOT_STATIONS.map((t, k) => {
            const dist = rStart + (reach - rStart) * t;
            const az = lb.angle + wiggle * Math.sin(Math.PI * t) + hook * t * t;
            const rk = rads[k];
            const yOff =
              k === 0
                ? Math.min(0.18 * collarHf, 0.28 * rFoot)
                : k === 1
                  ? 0.14 * rk
                  : k === 2
                    ? 0.02 * rk
                    : k === 3
                      ? -0.16 * rk
                      : -0.34 - 0.4 * rBase;
            return [cx0 + dist * Math.cos(az), cy0 + yOff, cz0 + dist * Math.sin(az)];
          });
          const dirs = pts.map((_, k) => {
            const a = pts[Math.max(0, k - 1)];
            const q = pts[Math.min(pts.length - 1, k + 1)];
            return norm([q[0] - a[0], q[1] - a[1], q[2] - a[2]]);
          });
          let ru = norm(sub([0, 1, 0], scale(dirs[0], dirs[0][1])));
          if (!Number.isFinite(ru[0]) || Math.hypot(ru[0], ru[1], ru[2]) < 0.5) ru = basis(dirs[0])[0];
          const ringIds: number[] = [];
          let rootAlong = startAlong;
          for (let k = 0; k < pts.length; k++) {
            const c = pts[k];
            const d = dirs[k];
            if (k > 0) rootAlong -= Math.hypot(c[0] - pts[k - 1][0], c[1] - pts[k - 1][1], c[2] - pts[k - 1][2]) * 0.7;
            ru = norm(sub(ru, scale(d, dot(ru, d))));
            if (!Number.isFinite(ru[0]) || Math.hypot(ru[0], ru[1], ru[2]) < 0.5) ru = basis(d)[0];
            const rw = cross(d, ru);
            const r = rads[k];
            const squash = k >= 1 && k <= 3 ? 0.72 : 0.85;
            const segBefore = k > 0 ? Math.hypot(c[0] - pts[k - 1][0], c[1] - pts[k - 1][1], c[2] - pts[k - 1][2]) : 0;
            const segAfter = k + 1 < pts.length ? Math.hypot(pts[k + 1][0] - c[0], pts[k + 1][1] - c[1], pts[k + 1][2] - c[2]) : 0;
            const slope =
              k === 0
                ? (rads[1] - r) / Math.max(segAfter, 1e-4)
                : k === pts.length - 1
                  ? (r - rads[k - 1]) / Math.max(segBefore, 1e-4)
                  : (rads[k + 1] - rads[k - 1]) / Math.max(segBefore + segAfter, 1e-4);
            let firstV = -1;
            for (let s = 0; s < ROOT_SIDES; s++) {
              const a = (s / ROOT_SIDES) * Math.PI * 2;
              const cs = Math.cos(a);
              const sn = Math.sin(a);
              const e0 = ru[0] * (cs * squash) + rw[0] * sn;
              const e1 = ru[1] * (cs * squash) + rw[1] * sn;
              const e2 = ru[2] * (cs * squash) + rw[2] * sn;
              const nu = cs / squash;
              const nw = sn;
              const q0 = ru[0] * nu + rw[0] * nw - d[0] * slope;
              const q1 = ru[1] * nu + rw[1] * nw - d[1] * slope;
              const q2 = ru[2] * nu + rw[2] * nw - d[2] * slope;
              const ql = Math.hypot(q0, q1, q2) || 1;
              bUpper.putAt(P, c[0], c[1], c[2]);
              bUpper.putAt(RADIAL, e0, e1, e2, r);
              bUpper.putAt(NORMAL, q0 / ql, q1 / ql, q2 / ql);
              bUpper.putAt(LIMB, rootLimb[0], rootLimb[1], rootLimb[2], v);
              bUpper.putAt(WOOD, rootAlong, 0, ownFrom, 0.75);
              bUpper.putAt(FRAME, ru[0], ru[1], ru[2]);
              bUpper.putAt(AXIS, d[0], d[1], d[2]);
              const idx = bUpper.next();
              if (firstV < 0) firstV = idx;
            }
            ringIds.push(firstV);
            if (k > 0) stitchInto(upperBands[0], ringIds[k - 1], ROOT_SIDES, firstV, ROOT_SIDES);
          }
          const dStart = dirs[0];
          const startApex = bUpper.vertex({
            position: pts[0],
            aRadial: [-dStart[0], -dStart[1], -dStart[2], 0.1 * rads[0]],
            aNormal: [-dStart[0], -dStart[1], -dStart[2]],
            aLimb: [...rootLimb, v],
            aWood: [startAlong, 0, ownFrom, 0.75],
            aFrame: ru,
            aAxis: dStart,
          });
          const r0 = ringIds[0];
          for (let s = 0; s < ROOT_SIDES; s++) upperBands[0].push(r0 + s, r0 + ((s + 1) % ROOT_SIDES), startApex);
          const dEnd = dirs[dirs.length - 1];
          const endApex = bUpper.vertex({
            position: pts[pts.length - 1],
            aRadial: [dEnd[0], dEnd[1], dEnd[2], rTip],
            aNormal: dEnd,
            aLimb: [...rootLimb, v],
            aWood: [rootAlong, 0, ownFrom, 0.75],
            aFrame: ru,
            aAxis: dEnd,
          });
          const rLast = ringIds[ringIds.length - 1];
          for (let s = 0; s < ROOT_SIDES; s++) upperBands[0].push(rLast + s, endApex, rLast + ((s + 1) % ROOT_SIDES));
        }
      }
    }
    if (joins) {
      for (const junction of joins.junctions) {
        if (onlyNodes) {
          let touch = junction.node >= 0 && onlyNodes[junction.node] >= 0;
          if (!touch) {
            for (let pi = 0; pi < junction.ports.length && !touch; pi++) {
              const port = junction.ports[pi];
              if (port.first < 0) continue;
              for (let s = 0; s < port.sides; s++) {
                const vn = bUpper.nodeOf(port.first + s);
                if (vn >= 0 && onlyNodes[vn] >= 0) {
                  touch = true;
                  break;
                }
              }
            }
          }
          if (!touch) continue;
        }
        joinForkSurface(bUpper, junction, upperBands[0]);
      }
    }
    bUpper.endBands(upperBands);
    if (split) {
      bFootClose.end();
      bFootFar.end();
    }
  });

  const upper = bUpper.done();
  return {
    upper,
    footClose: split ? bFootClose.done() : upper,
    footFar: split ? bFootFar.done() : upper,
  };
}

function add(a: number[], b: number[]): number[] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: number[], b: number[]): number[] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(a: number[], k: number): number[] {
  return [a[0] * k, a[1] * k, a[2] * k];
}

function dot(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(a: number[]): number[] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Two directions square to `d` and to each other, chosen the same way for every `d`, so rings along a branch do not twist. */
function basis(d: number[]): [number[], number[]] {
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm([ref[1] * d[2] - ref[2] * d[1], ref[2] * d[0] - ref[0] * d[2], ref[0] * d[1] - ref[1] * d[0]]);
  const w = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  return [u, w];
}

/** How far from a clump's centre (in its radii) a twig's end may be and still be one of the clump's twigs: a little past the grower's 0.8, which the fitting and the outline move. */
export const IN_CLUMP = 1.2;
/** How far back along the wood from a clump's twig end its cards' feet may be, in the clump's radii. */
const SHOOT = 1.1;
/** Where a spray's twig enters its card, from the card's centre, in its half-lengths (the sprays in leaves.ts start 0.7 to 0.97 below). */
export const SPRAY_FOOT = 0.8;
/** An upright cushion card's size about its kind's, from 1 - this / 2 to 1 + this / 2; and how far up or down its twig it stands, in its clump's radii. */
const CUSHION_VARY = 0.7;
const CUSHION_RISE = 0.55;

/**
 * Each clump's twigs: the node it hangs on, then the ends of the other twigs inside it. A clump is a spray of
 * leaves over the twigs where it hangs, and the grower keeps the twigs inside one for that (grow.ts
 * `leafy`); a twig's end that no clump hangs on goes to the clump it is deepest in, if it is in one.
 */
/** Each grown tree's clumps' twigs (`clumpTwigs`), worked out once: its dabs, near cards and mid cards each ask. */
const TWIGS = new WeakMap<GrownTree, number[][]>();

export function clumpTwigs(tree: GrownTree): number[][] {
  let twigs = TWIGS.get(tree);
  if (!twigs) TWIGS.set(tree, (twigs = twigsOf(tree)));
  return twigs;
}

function twigsOf(tree: GrownTree): number[][] {
  const { clumps: cl, skeleton: sk } = tree;
  const out: number[][] = [];
  const hung = new Uint8Array(sk.count);
  for (let c = 0; c < cl.count; c++) {
    out.push([cl.node[c]]);
    hung[cl.node[c]] = 1;
  }
  const kids = new Uint8Array(sk.count);
  for (let i = 0; i < sk.count; i++) if (sk.parent[i] >= 0) kids[sk.parent[i]] = 1;
  const invR2 = new Float64Array(cl.count);
  for (let c = 0; c < cl.count; c++) invR2[c] = 1 / (cl.radius[c] * cl.radius[c]);
  const inClump2 = IN_CLUMP * IN_CLUMP;
  for (let i = 0; i < sk.count; i++) {
    if (kids[i] || hung[i] || sk.parent[i] < 0) continue;
    let best = -1;
    let bestF2 = inClump2;
    const sx = sk.x[i], sy = sk.y[i], sz = sk.z[i];
    for (let c = 0; c < cl.count; c++) {
      const dx = sx - cl.x[c], dy = sy - cl.y[c], dz = sz - cl.z[c];
      const f2 = (dx * dx + dy * dy + dz * dz) * invR2[c];
      if (f2 < bestF2) {
        bestF2 = f2;
        best = c;
      }
    }
    if (best >= 0) out[best].push(i);
  }
  return out;
}

/**
 * The wood leading to a node, back from it along its parents for up to `most` metres (not down onto a stem,
 * unless the node is on one), along its centre line as drawn close to (`lines`): `at(s)` is the point `s`
 * metres back from the node, and which way the wood runs there (out, towards the node).
 */
function shootOf(sk: GrownTree["skeleton"], lines: WoodLines, node: number, most: number): { length: number; at(s: number): { p: number[]; d: number[]; node: number } } {
  const pts: number[][] = [[sk.x[node], sk.y[node], sk.z[node]]];
  const dirs: number[][] = [];
  const lens: number[] = [];
  const nodes: number[] = [];
  let length = 0;
  const back = (q: number[], nIdx: number) => {
    const a = pts[pts.length - 1];
    const seg = [a[0] - q[0], a[1] - q[1], a[2] - q[2]];
    const l = Math.hypot(seg[0], seg[1], seg[2]);
    if (l <= 1e-6) return;
    pts.push(q);
    dirs.push(seg.map((x) => x / l));
    lens.push(l);
    nodes.push(nIdx);
    length += l;
  };
  // (Down each line from where the wood came onto it: a node's own line from its end, its parent's from
  // where the node's line left it.)
  let at = -1;
  for (let i = node; length < most; ) {
    const p = sk.parent[i];
    if (p < 0 || (sk.order[i] === 0 && sk.order[node] > 0)) break;
    const line = lines.line[i];
    const top = at >= 0 ? at * LINE_STRIDE : line ? line.length - 2 * LINE_STRIDE : 0;
    if (line) for (let o = top; o >= 0 && length < most; o -= LINE_STRIDE) back([line[o], line[o + 1], line[o + 2]], i);
    else back([sk.x[p], sk.y[p], sk.z[p]], i);
    at = lines.from[i];
    i = p;
  }
  length = Math.min(length, most);
  return {
    length,
    at(s: number) {
      if (dirs.length === 0) return { p: pts[0], d: [0, 1, 0], node };
      let left = Math.min(Math.max(0, s), length);
      for (let j = 0; j < lens.length; j++) {
        if (left <= lens[j] || j === lens.length - 1) {
          const f = Math.min(1, left / lens[j]);
          const a = pts[j];
          const b = pts[j + 1];
          return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], d: dirs[j], node: nodes[j] };
        }
        left -= lens[j];
      }
      return { p: pts[0], d: dirs[0], node: nodes[0] };
    },
  };
}

/** How a conifer's sheet is shaped: rows along it, columns across it (a sheet is (ROWS-1) (COLS-1) quads). */
export const SHEET_ALONG = 4;
export const SHEET_ACROSS = 3;
/** The most sheets a clump of its own is laid with: one along its own twig, and one along another of its twigs that reaches out of the first. */
export const SHEETS_PER_CLUMP = 2;
/** A clump's own sheet: its length, and its half width, in the clump's radii; how far back along the wood its foot is. */
const SHEET_LENGTH = 3.6;
const SHEET_HALF = 1.4;
/** A spire's sheets round its leader: how many to a clump, and how long and wide, in its clump's radii. */
const SPIRE_SHEETS = 3;
const SPIRE_SHEET_LENGTH = 2.2;
const SPIRE_SHEET_HALF = 0.95;
const SHEET_BACK = 0.75;
/**
 * How far a sheet's edges fall away for a species whose side shoots hang in curtains (`habit.sprayHang` 1),
 * over its own arch, in its half widths: a Norway spruce's low boughs hang their combs of shoots, so from the
 * side a bough is a fringe the depth of the gap to the next, and the crown is closed. The highest boughs hang
 * this share of it.
 */
const CURTAIN = 1.4;
/** The most a sheet's edges fall for curtains, over its own arch (half widths): its top still faces up. */
const CURTAIN_MOST = 0.6;
const CURTAIN_TOP = 0.35;

/** How much a sheet's edges fall, over its own arch, for a tree's habit, its foot at height `y`. */
function curtainOf(tree: GrownTree, y: number): number {
  const hang = tree.habit?.sprayHang ?? 0;
  if (hang <= 0) return 0;
  const { crownBase, height } = tree.size;
  const up = Math.min(1, Math.max(0, (y - crownBase) / Math.max(0.01, height - crownBase)));
  return Math.min(CURTAIN_MOST, CURTAIN * hang * (CURTAIN_TOP + (1 - CURTAIN_TOP) * (1 - up)));
}

/** A bough's sheets: each this many of its clumps' radii long, the next starting this share of it on. */
const BOUGH_PIECE = 3.2;
const BOUGH_STEP = 0.62;

/**
 * A conifer's near foliage as sheets: curved strips lying along its boughs, a comb of needles (Koerye's
 * foliage-mass study found these read as tiered boughs from every side, where loose leaves gave spiky balls
 * and closed blocks cushions). Each bough is laid with a run of them along its own wood, from its first
 * clump to its tip, overlapping, each as wide as its clumps reach either side of it; a clump off its bough's
 * line, or on the leader, a sheet or two of its own along its twig. Each sheet's foot is on the wood. It is lifted there and droops to its tip, its edges falling
 * away either side of its middle, a little twisted, so seen from the side it is a bough hanging its fringe
 * and from below a bough's shade.
 *
 * `kinds[v]` says what kind of sheet each variant's clumps are laid with (an index into marks.ts
 * `SHEET_KINDS`: 0 fir, 1 cedar), or -1 for none (its clumps are dabs). Each vertex: `position` where
 * it is (its variant's frame); `aDab` where it is on the sheet's picture (x across, y along its length, each
 * -1..1), half the sheet's length (m), and a number of the sheet's own; `aNormal` its clump's outward normal
 * and depth; `aOffset` the sheet's own normal there (its top's side) and its kind; `aLimb` the foot of its
 * limb and its variant; `aSpine` from it to the sheet's middle line, across.
 */
export function sheetPieces(trees: readonly GrownTree[], kinds: readonly number[], coarse = false, near: TierShape = TIER_SHAPES[0]): Pieces {
  // (Doubles: `coverEnds` reads the sheets laid so far back, as they were worked out.)
  const b = new Builder({ position: 3, aDab: 4, aNormal: 4, aOffset: 4, aLimb: 4, aSpine: 3 }, { exact: true });
  trees.forEach((tree, v) => {
    b.begin();
    const kind = kinds[v] ?? -1;
    const { clumps: cl, skeleton: sk, grafts } = tree;
    const hasGrafts = Boolean(grafts && grafts.count > 0);
    if (kind >= 0) {
      const lines = woodLines(tree, near);
      const covered = new Uint8Array(cl.count);
      boughSheets(b, tree, lines, kind, v, covered, coarse);
      const twigs = clumpTwigs(tree);
      const spire: number[] = [];
      for (let c = 0; c < cl.count; c++) {
        if (covered[c]) continue;
        const r = cl.radius[c];
        const n = [cl.nx[c], cl.ny[c], cl.nz[c]];
        // (Along its own twig first, then along the twig of it that reaches farthest from that sheet's line.)
        const laid: { foot: number[]; dir: number[]; length: number }[] = [];
        // (Mid, only the leader's: a bough's own sheets, wider there, cover its side shoots' clumps well enough
        // from where a mid tree is seen.)
        if (coarse && sk.order[cl.node[c]] > 0) continue;
        if (sk.order[cl.node[c]] === 0 && coarse) {
          // (Mid, the spire is one: below.)
          spire.push(c);
          continue;
        }
        if (sk.order[cl.node[c]] === 0) {
          // (On the leader, its spire: short sheets round it, splayed out and up as a fir's top shoots are,
          // each turned from the last, so the leader is clothed in needles all round and ends in a point.)
          const node = cl.node[c];
          const foot = [sk.x[node], sk.y[node] - r * 0.35, sk.z[node]];
          const around = coarse ? 2 : SPIRE_SHEETS;
          const turn0 = c * 2.39996;
          for (let s = 0; s < around; s++) {
            const a = turn0 + (s * 2 * Math.PI) / around;
            const out = [Math.cos(a), 0, Math.sin(a)];
            const k = c * 53 + s;
            const dir = norm([out[0] * 0.85, 1, out[2] * 0.85]);
            const length = r * SPIRE_SHEET_LENGTH * (0.9 + 0.2 * hash01(k, 12));
            sheet(b, foot, dir, length, r * SPIRE_SHEET_HALF, { lift: 0.04, droop: 0.12 + 0.08 * hash01(k, 14), arch: 0.5 + 0.3 * hash01(k, 15), twist: (hash01(k, 16) - 0.5) * 0.4 }, hash01(k, v * 389 + 11), n, cl.depth[c], kind, limbOf(sk, node), v, coarse ? 2 : SHEET_ALONG, node);
          }
          continue;
        }
        const most = cl.depth[c] > (hasGrafts ? 0.48 : 0.65) || coarse ? 1 : hasGrafts ? Math.min(2, SHEETS_PER_CLUMP) : SHEETS_PER_CLUMP;
        const order = [...twigs[c]].sort((p, q) => (p === cl.node[c] ? -1 : q === cl.node[c] ? 1 : 0));
        for (const t of order) {
          if (laid.length >= most) break;
          const tip = [sk.x[t], sk.y[t], sk.z[t]];
          if (laid.some((s) => offLine(tip, s.foot, s.dir, s.length) < r * 0.7)) continue;
          const k = c * 53 + laid.length;
          const shoot = shootOf(sk, lines, t, r * SHEET_BACK * 1.5);
          const foot = shoot.at(Math.min(shoot.length, r * SHEET_BACK)).p;
          let dir: number[];
          let length: number;
          let half: number;
          if (hasGrafts && !coarse && grafts && grafts.count > 0) {
            let bestG = -1;
            let bestD2 = Infinity;
            for (let gi = 0; gi < grafts.count; gi++) {
              const d2 = (grafts.x[gi] - tip[0]) ** 2 + (grafts.y[gi] - tip[1]) ** 2 + (grafts.z[gi] - tip[2]) ** 2;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestG = gi;
              }
            }
            const gDir = bestG >= 0 ? [grafts.dx[bestG], grafts.dy[bestG] * 0.18 + 0.01, grafts.dz[bestG]] : [tip[0], 0.03, tip[2]];
            dir = norm(gDir);
            length = r * 1.92 * (0.9 + 0.2 * hash01(k, 12));
            half = r * 0.76 * (0.9 + 0.2 * hash01(k, 13));
          } else {
            // (Along its limb more than along its own twig, out from the trunk, and nearer level than either:
            // sprays lie flat and turn up only a little.)
            const d0 = shoot.at(0).d;
            const l = sk.limb[t];
            const limb = sk.order[t] === 0 ? d0 : norm([tip[0] - sk.x[l], tip[1] - sk.y[l], tip[2] - sk.z[l]]);
            const out = norm([tip[0], 0, tip[2]]);
            const run = add(add(scale(limb, 0.6), scale(d0, 0.4)), scale(out, 0.2));
            // (On the leader, upright: a conifer's top is a spire, not a flag.)
            dir = sk.order[t] === 0 ? norm([d0[0] * 0.3, 1, d0[2] * 0.3]) : norm([run[0], run[1] * 0.45 + 0.03, run[2]]);
            length = r * SHEET_LENGTH * (0.85 + 0.3 * hash01(k, 12)) * (coarse ? 1.2 : 1);
            half = r * SHEET_HALF * (0.85 + 0.3 * hash01(k, 13)) * (coarse ? 1.15 : 1) * (sk.order[t] === 0 ? 0.3 : 1);
          }
          laid.push({ foot, dir, length });
          const a = hash01(k, 14);
          sheet(b, foot, dir, length, half, { lift: 0.1 + 0.08 * a, droop: (0.26 + 0.22 * a) * (hasGrafts && !coarse ? 0.72 : 1), arch: (hasGrafts && !coarse ? 0.36 + 0.22 * hash01(k, 15) : 0.55 + 0.35 * hash01(k, 15)) + curtainOf(tree, foot[1]) * (hasGrafts && !coarse ? 0.55 : 1), twist: (hash01(k, 16) - 0.5) * 0.7 }, hash01(k, v * 389 + 11), n, cl.depth[c], kind, limbOf(sk, t), v, coarse ? 2 : SHEET_ALONG, t);
        }
      }
      // (Any twig's end the sheets leave out, a sheet of its own along that twig, over its end: a twig poking out
      // of a conifer's needles bare is a dead stick, which it is not.)
      coverEnds(b, tree, lines, kind, v, coarse);
      if (spire.length > 0) {
        // (Mid, a spire is two sheets crossed, from its lowest needles to its tip, widest at its foot: a
        // narrow point and not a string of beads, which a few small sheets each its own read as.)
        let lo = Infinity;
        let hi = -Infinity;
        let wide = 0;
        let lowest = spire[0];
        for (const c of spire) {
          const r = cl.radius[c];
          if (cl.y[c] - r * 0.6 < lo) {
            lo = cl.y[c] - r * 0.6;
            lowest = c;
          }
          hi = Math.max(hi, cl.y[c] + r * 0.9);
          wide = Math.max(wide, r);
        }
        const node = cl.node[lowest];
        const foot = [sk.x[node], lo, sk.z[node]];
        const n = [cl.nx[lowest], cl.ny[lowest], cl.nz[lowest]];
        for (let s = 0; s < 2; s++) {
          const a = lowest * 2.39996 + s * Math.PI * 0.5;
          const dir = norm([Math.cos(a) * 0.04, 1, Math.sin(a) * 0.04]);
          sheet(b, foot, dir, hi - lo, wide * 1.15, { lift: 0, droop: 0.02, arch: 0.25, twist: 0, point: true }, hash01(lowest * 53 + s, v * 389 + 11), n, cl.depth[lowest], kind, limbOf(sk, node), v, 2, node);
        }
      }
    }
    b.end();
  });
  return b.done();
}

/**
 * A fir's boughs: each limb's clumps that lie along its own wood, laid as a run of overlapping sheets on that
 * wood from its first clump to past its last, each as wide as those clumps reach either side of it. The
 * clumps it covers are marked in `covered`; one off its line is left to a sheet of its own.
 */
function boughSheets(b: Builder, tree: GrownTree, lines: WoodLines, kind: number, v: number, covered: Uint8Array, coarse: boolean): void {
  const { clumps: cl, skeleton: sk, grafts } = tree;
  const hasGrafts = Boolean(grafts && grafts.count > 0);
  const byLimb = new Map<number, number[]>();
  for (let c = 0; c < cl.count; c++) {
    const node = cl.node[c];
    if (sk.order[node] === 0) continue;
    const l = sk.limb[node];
    if (!byLimb.has(l)) byLimb.set(l, []);
    byLimb.get(l)!.push(c);
  }
  let piece = 0;
  for (const [l, list] of byLimb) {
    // (The bough's wood as drawn: its centre line from where it leaves the trunk, on through its thickest child.)
    const pts: number[][] = [];
    const ptNodes: number[] = [];
    let limbNode = l;
    for (let i = l; i >= 0 && lines.line[i]; i = lines.main[i]) {
      if (sk.order[i] === sk.order[l]) limbNode = i;
      const line = lines.line[i]!;
      for (let o = 0; o < line.length; o += LINE_STRIDE) {
        const p = [line[o], line[o + 1], line[o + 2]];
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) > 1e-4) {
          pts.push(p);
          ptNodes.push(limbNode);
        }
      }
    }
    if (pts.length < 2) continue;
    const along = [0];
    for (let q = 1; q < pts.length; q++) along.push(along[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1], pts[q][2] - pts[q - 1][2]));
    const total = along[along.length - 1];
    const at = (s: number): number[] => {
      const t = Math.min(total, Math.max(0, s));
      let q = 1;
      while (q < pts.length - 1 && along[q] < t) q++;
      const f = (t - along[q - 1]) / Math.max(1e-9, along[q] - along[q - 1]);
      return [pts[q - 1][0] + (pts[q][0] - pts[q - 1][0]) * f, pts[q - 1][1] + (pts[q][1] - pts[q - 1][1]) * f, pts[q - 1][2] + (pts[q][2] - pts[q - 1][2]) * f];
    };
    const nodeAt = (s: number): number => {
      const t = Math.min(total, Math.max(0, s));
      let q = 1;
      while (q < pts.length - 1 && along[q] < t) q++;
      return ptNodes[q];
    };
    // (Where each clump lies along the bough, and how far off it.)
    const on: { c: number; s: number; off: number }[] = [];
    for (const c of list) {
      const p = [cl.x[c], cl.y[c], cl.z[c]];
      let best = { s: 0, off: Infinity };
      for (let q = 1; q < pts.length; q++) {
        const a = pts[q - 1];
        const d = sub(pts[q], a);
        const l2 = dot(d, d);
        const f = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), d) / l2)) : 0;
        const off = Math.hypot(p[0] - a[0] - d[0] * f, p[1] - a[1] - d[1] * f, p[2] - a[2] - d[2] * f);
        if (off < best.off) best = { s: along[q - 1] + f * (along[q] - along[q - 1]), off };
      }
      on.push({ c, ...best });
    }
    const rMean = on.reduce((sum, o) => sum + cl.radius[o.c], 0) / on.length;
    // (A clump far off the bough's line is a side shoot of its own: its own sheet.)
    const near = on.filter((o) =>
      hasGrafts && !coarse ? o.off < cl.radius[o.c] * 1.25 + rMean * 0.35 : o.off < cl.radius[o.c] * 2.2 + rMean * (coarse ? 1.5 : 0.5),
    );
    if (near.length === 0) continue;
    // (From its first clump, or from a third of the way out if that is nearer the trunk: a bough is leafy
    // along most of its length, and the grower's clumps keep to its outer part.)
    const innerFrac = hasGrafts && !coarse ? 0.44 : 0.3;
    const s0 = Math.max(0, Math.min(total * innerFrac, ...near.map((o) => o.s - cl.radius[o.c] * (hasGrafts && !coarse ? 0.85 : 1.2))));
    const s1 = Math.min(total + rMean, Math.max(...near.map((o) => o.s + cl.radius[o.c] * 1.4)));
    // (Mid, longer pieces, fewer of them: a bough or two to a sheet.)
    const length = rMean * BOUGH_PIECE * (coarse ? 2.8 : 1);
    const count = Math.max(1, Math.ceil((s1 - s0 - length) / (length * BOUGH_STEP)) + 1);
    const step = count > 1 ? (s1 - s0 - length) / (count - 1) : 0;
    for (const o of near) covered[o.c] = 1;
    for (let k = 0; k < count; k++) {
      const sa = s0 + step * k;
      const sb = sa + length;
      const foot = at(sa);
      // (Its clumps: those it lies over, for how wide it is, which way they face, how deep they are.)
      const mine = near.filter((o) => o.s > sa - cl.radius[o.c] && o.s < sb + cl.radius[o.c]);
      const use = mine.length ? mine : near;
      const rawHalf = Math.max(rMean * 1.3, Math.max(...use.map((o) => o.off + cl.radius[o.c])) * 1.15) * (coarse ? 1.15 : 1);
      const half =
        hasGrafts && !coarse
          ? Math.min(rMean * 1.18, Math.max(rMean * 0.68, Math.max(...use.map((o) => o.off * 0.42 + cl.radius[o.c] * 0.76))))
          : rawHalf;
      const nn = norm(use.reduce((m, o) => [m[0] + cl.nx[o.c], m[1] + cl.ny[o.c], m[2] + cl.nz[o.c]], [0, 0, 0]));
      const depth = use.reduce((m, o) => m + cl.depth[o.c], 0) / use.length;
      // (Along the bough's chord over its length, nearer level: past the bough's tip, on as it ran.)
      const end = sb <= total ? at(sb) : add(at(total), scale(norm(sub(at(total), at(Math.max(0, total - length * 0.5)))), sb - total));
      const chord = norm(sub(end, foot));
      const dir = hasGrafts && !coarse ? norm([chord[0], chord[1] * 0.28 + 0.01, chord[2]]) : norm([chord[0], chord[1] * 0.5 + 0.02, chord[2]]);
      // (The last of a bough's sheets hangs most, as its tip does; those along it lie as the wood does.)
      const tipward = sb >= s1 - 1e-6 ? 1 : 0.35;
      const h = piece * 31 + v * 7;
      sheet(b, foot, dir, length * (0.95 + 0.1 * hash01(h, 21)), half, { lift: 0.06, droop: (0.12 + 0.12 * hash01(h, 22)) * (0.5 + tipward) * (coarse ? 0.7 : hasGrafts ? 0.5 : 1), arch: (hasGrafts && !coarse ? 0.22 + 0.14 * hash01(h, 23) + 0.42 * curtainOf(tree, foot[1]) : 0.55 + 0.3 * hash01(h, 23) + curtainOf(tree, foot[1])), twist: (hash01(h, 24) - 0.5) * 0.4 }, hash01(h, v * 389 + 11), nn, depth, kind, limbOf(sk, l), v, coarse ? 2 : SHEET_ALONG, (u) => nodeAt(sa + (sb - sa) * u));
      piece++;
    }
  }
}

/** How far past a sheet a twig's end may be (in its clump's radii, near and mid) before it is given a sheet of its own. */
const END_UNDER = [0.18, 0.4];

/**
 * Each twig's end in the crown that the variant's sheets so far (those since `b.begin()`) leave more than
 * `END_UNDER` of a clump's radius from them: a short sheet along its twig, over its end.
 */
function coverEnds(b: Builder, tree: GrownTree, lines: WoodLines, kind: number, v: number, coarse: boolean): void {
  const { clumps: cl, skeleton: sk, grafts } = tree;
  if (cl.count === 0) return;
  const hasGrafts = Boolean(grafts && grafts.count > 0);
  const pos = b.floats.position;
  // (This variant's triangles, as corner positions.)
  const start = b.start;
  const tris: number[] = [];
  // (And the room each run of `RUN` of them fills, its least and greatest x, y and z: a sheet's lie one after another, so most
  // runs are nowhere near a given end, and their triangles need not be asked.)
  const RUN = 12;
  const runs: number[] = [];
  // (`pos` is the builder's numbers as they were when this began. Where they outgrow their array meanwhile, the sheets laid
  // here after that are not in it, and every end from then on is given a sheet. Trees are drawn so, and so it is kept.)
  let lost = false;
  const pushTri = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
    if (!Number.isFinite(x0 + y0 + z0 + x1 + y1 + z1 + x2 + y2 + z2)) lost = true;
    if (tris.length % (9 * RUN) === 0) runs.push(Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity);
    tris.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
    const o = runs.length - 6;
    runs[o] = Math.min(runs[o], x0, x1, x2);
    runs[o + 1] = Math.max(runs[o + 1], x0, x1, x2);
    runs[o + 2] = Math.min(runs[o + 2], y0, y1, y2);
    runs[o + 3] = Math.max(runs[o + 3], y0, y1, y2);
    runs[o + 4] = Math.min(runs[o + 4], z0, z1, z2);
    runs[o + 5] = Math.max(runs[o + 5], z0, z1, z2);
  };
  for (let idx = start.index; idx + 2 < b.index.length; idx += 3) {
    const v0 = (b.index[idx] + start.vertex) * 3;
    const v1 = (b.index[idx + 1] + start.vertex) * 3;
    const v2 = (b.index[idx + 2] + start.vertex) * 3;
    pushTri(pos[v0], pos[v0 + 1], pos[v0 + 2], pos[v1], pos[v1 + 1], pos[v1 + 2], pos[v2], pos[v2 + 1], pos[v2 + 2]);
  }
  const has = new Uint8Array(sk.count);
  for (let i = 0; i < sk.count; i++) if (sk.parent[i] >= 0) has[sk.parent[i]] = 1;
  let rMean = 0;
  for (let c = 0; c < cl.count; c++) rMean += cl.radius[c] / cl.count;
  const reach = hasGrafts && !coarse ? 0.52 : END_UNDER[coarse ? 1 : 0];
  /** Whether a sheet lies within so much of a place. */
  const under = (p: number[], within: number): boolean => {
    if (lost) return false;
    // (A hair more than asked for, for the room: its sums are rounded otherwise than the distance's.)
    const px = p[0], py = p[1], pz = p[2], w = within + 1e-6;
    for (let o = 0, t = 0; o < runs.length; o += 6, t += 9 * RUN) {
      if (runs[o] - px > w || px - runs[o + 1] > w || runs[o + 2] - py > w || py - runs[o + 3] > w || runs[o + 4] - pz > w || pz - runs[o + 5] > w) continue;
      for (let k = t, end = Math.min(t + 9 * RUN, tris.length); k < end; k += 9) {
        if (tris[k] - px > w && tris[k + 3] - px > w && tris[k + 6] - px > w) continue;
        if (px - tris[k] > w && px - tris[k + 3] > w && px - tris[k + 6] > w) continue;
        if (tris[k + 1] - py > w && tris[k + 4] - py > w && tris[k + 7] - py > w) continue;
        if (py - tris[k + 1] > w && py - tris[k + 4] > w && py - tris[k + 7] > w) continue;
        if (tris[k + 2] - pz > w && tris[k + 5] - pz > w && tris[k + 8] - pz > w) continue;
        if (pz - tris[k + 2] > w && pz - tris[k + 5] > w && pz - tris[k + 8] > w) continue;
        if (triangleDistance(p, tris, k) <= within) return true;
      }
    }
    return false;
  };
  for (let i = 0; i < sk.count; i++) {
    if (has[i] || sk.parent[i] < 0 || sk.order[i] === 0 || sk.y[i] < tree.size.crownBase) continue;
    const tip = [sk.x[i], sk.y[i], sk.z[i]];
    let r = rMean;
    let nearest2 = Infinity;
    for (let c = 0; c < cl.count; c++) {
      const dx = cl.x[c] - tip[0], dy = cl.y[c] - tip[1], dz = cl.z[c] - tip[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < nearest2) {
        nearest2 = d2;
        r = cl.radius[c];
      }
    }
    // (Its clump: the nearest, for the size of what covers it.)
    r = Math.min(r, rMean);
    if (under(tip, reach * r)) continue;
    const shoot = shootOf(sk, lines, i, r * 1.2);
    const foot = shoot.at(Math.min(shoot.length, r * 0.9)).p;
    const along = norm(sub(tip, foot));
    const dir = hasGrafts && !coarse ? norm([along[0], along[1] * 0.35, along[2]]) : along;
    const k = i * 37 + 5;
    const length = hasGrafts && !coarse ? Math.max(r * 1.25, Math.hypot(...sub(tip, foot)) * 1.25) : Math.max(r * 1.7, Math.hypot(...sub(tip, foot)) * 1.6);
    sheet(b, foot, dir, length, r * (coarse ? 0.9 : hasGrafts ? 0.52 : 0.75), { lift: 0, droop: 0.02 + 0.04 * hash01(k, 22), arch: 0.35, twist: (hash01(k, 24) - 0.5) * 0.4 }, hash01(k, v * 389 + 11), norm([tip[0], 0.4, tip[2]]), 0.3, kind, limbOf(sk, i), v, coarse ? 2 : SHEET_ALONG, i);
    // (Its triangles count for the ends after it.)
    const vtx = b.vertices - (coarse ? 2 : SHEET_ALONG) * SHEET_ACROSS;
    const rows = coarse ? 2 : SHEET_ALONG;
    for (let j = 0; j + 1 < rows; j++)
      for (let q = 0; q + 1 < SHEET_ACROSS; q++) {
        const a = (vtx + j * SHEET_ACROSS + q) * 3;
        const c2 = (vtx + (j + 1) * SHEET_ACROSS + q) * 3;
        for (const [x, y, z] of [
          [a, a + 3, c2],
          [a + 3, c2 + 3, c2],
        ])
          pushTri(pos[x], pos[x + 1], pos[x + 2], pos[y], pos[y + 1], pos[y + 2], pos[z], pos[z + 1], pos[z + 2]);
      }
  }
}

/** How far a point is from the triangle at `t` in a flat list of corners. */
function triangleDistance(p: number[], tris: number[], t: number): number {
  const a = [tris[t], tris[t + 1], tris[t + 2]];
  const ab = [tris[t + 3] - a[0], tris[t + 4] - a[1], tris[t + 5] - a[2]];
  const ac = [tris[t + 6] - a[0], tris[t + 7] - a[1], tris[t + 8] - a[2]];
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  const d00 = dot(ab, ab);
  const d01 = dot(ab, ac);
  const d11 = dot(ac, ac);
  const den = d00 * d11 - d01 * d01;
  if (den > 1e-12) {
    const s = (d11 * d1 - d01 * d2) / den;
    const w = (d00 * d2 - d01 * d1) / den;
    if (s >= 0 && w >= 0 && s + w <= 1) return Math.hypot(ap[0] - ab[0] * s - ac[0] * w, ap[1] - ab[1] * s - ac[1] * w, ap[2] - ab[2] * s - ac[2] * w);
  }
  const seg = (u: number[], d: number[]) => {
    const f = Math.min(1, Math.max(0, dot(sub(p, u), d) / Math.max(1e-12, dot(d, d))));
    return Math.hypot(p[0] - u[0] - d[0] * f, p[1] - u[1] - d[1] * f, p[2] - u[2] - d[2] * f);
  };
  const b = [tris[t + 3], tris[t + 4], tris[t + 5]];
  return Math.min(seg(a, ab), seg(a, ac), seg(b, [tris[t + 6] - b[0], tris[t + 7] - b[1], tris[t + 8] - b[2]]));
}

/** How far a point lies from a sheet's line (its foot, the way it runs, its length): 0 on it. */
function offLine(p: number[], foot: number[], dir: number[], length: number): number {
  const d = sub(p, foot);
  const s = Math.min(length, Math.max(0, dot(d, dir)));
  return Math.hypot(d[0] - dir[0] * s, d[1] - dir[1] * s, d[2] - dir[2] * s);
}

interface WindLimbs {
  node: Int32Array;
  foot: (n: number) => [number, number, number];
}

const WIND_LIMBS = new WeakMap<GrownTree["skeleton"], WindLimbs>();

/**
 * Resolves each skeleton node's wind-limb anchor without mutating `sk.order` or `sk.limb`.
 * Keeps V-fork `k = 0` arms symmetric with their `order === 1` siblings (skipping vertical
 * `FORK_APART` crotch spacers) and places `foot(n)` on the parent stem's bark collar so
 * short whorl boughs keep their full first-internode lever arm and wood collars do not tear.
 */
function windLimbs(sk: GrownTree["skeleton"]): WindLimbs {
  const cached = WIND_LIMBS.get(sk);
  if (cached) return cached;
  const kids: number[][] = Array.from({ length: sk.count }, () => []);
  const queue: number[] = [];
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0) queue.push(i);
    else kids[p].push(i);
  }
  const wnode = new Int32Array(sk.count).fill(-1);
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    for (const c of kids[i]) queue.push(c);
    if (sk.order[i] !== 0) {
      wnode[i] = sk.limb[i];
      continue;
    }
    const p = sk.parent[i];
    if (p < 0) continue;
    if (wnode[p] >= 0) {
      wnode[i] = wnode[p];
      continue;
    }
    const hasForkSibling = kids[p].some((s) => s !== i && sk.order[s] === 1 && sk.radius[s] >= 0.4 * sk.radius[p]);
    if (hasForkSibling && Math.hypot(sk.x[i] - sk.x[p], sk.z[i] - sk.z[p]) > 0.08 * Math.max(0.1, sk.y[i] - sk.y[p])) {
      wnode[i] = i;
    }
  }
  const feet = new Map<number, [number, number, number]>();
  const foot = (n: number): [number, number, number] => {
    const l = wnode[n];
    if (l < 0) return [0, -1, 0];
    const hit = feet.get(l);
    if (hit) return hit;
    const p = sk.parent[l];
    let res: [number, number, number];
    if (p < 0) {
      res = [sk.x[l], Math.max(0, sk.y[l]), sk.z[l]];
    } else {
      const dx = sk.x[l] - sk.x[p];
      const dy = sk.y[l] - sk.y[p];
      const dz = sk.z[l] - sk.z[p];
      const segLen = Math.hypot(dx, dy, dz);
      if (segLen < 1e-6) {
        res = [sk.x[p], Math.max(0, sk.y[p]), sk.z[p]];
      } else {
        const step = Math.min(0.5 * segLen, Math.max(0.02, sk.radius[p]));
        res = [sk.x[p] + (dx / segLen) * step, Math.max(0, sk.y[p] + (dy / segLen) * step), sk.z[p] + (dz / segLen) * step];
      }
    }
    feet.set(l, res);
    return res;
  };
  const wl = { node: wnode, foot };
  WIND_LIMBS.set(sk, wl);
  return wl;
}

function limbOf(sk: GrownTree["skeleton"], node: number): number[] {
  return windLimbs(sk).foot(node);
}

/** How a sheet curves: lifted at its foot and drooping to its tip (shares of its length), its edges falling (a share of its half width), and twisted (rad). */
interface SheetShape {
  lift: number;
  droop: number;
  arch: number;
  twist: number;
  /** Widest at its foot and narrowing to a point at its tip (a spire's), not narrower at both ends. */
  point?: boolean;
}

/**
 * One sheet: `rows` rows of `SHEET_ACROSS` points from its foot along `dir`, `length` long and `half`
 * wide either side at its widest, curved as `shape` says.
 */
function sheet(b: Builder, foot: number[], dir: number[], length: number, half: number, shape: SheetShape, own: number, n: number[], depth: number, kind: number, limb: number[], v: number, rows = SHEET_ALONG, nodeOrAt?: number | ((u: number) => number)): void {
  const up = [0, 1, 0];
  let side = cross(up, dir);
  if (Math.hypot(side[0], side[1], side[2]) < 0.2) side = basis(dir)[0];
  side = norm(side);
  const top = norm(cross(dir, side));
  const { lift, droop, arch, twist } = shape;
  const point = (u: number, s: number): number[] => {
    // (Its middle line: on along the bough, up a little at first, then down to its tip as it hangs.)
    const h = length * (lift * u * (1 - u) * 2 - droop * u * u);
    const c = [foot[0] + dir[0] * length * u, foot[1] + dir[1] * length * u + h, foot[2] + dir[2] * length * u];
    // (Across it, turned about its length by its twist, more towards its tip; narrower at its foot and its tip.)
    const t = twist * u;
    const sd = add(scale(side, Math.cos(t)), scale(top, Math.sin(t)));
    const tp = sub(scale(top, Math.cos(t)), scale(side, Math.sin(t)));
    const wide = shape.point ? half * Math.max(0.03, 1 - u) ** 0.85 : half * (0.62 + 0.38 * Math.sin(Math.PI * Math.min(1, 0.15 + u * 0.95)));
    return add(add(c, scale(sd, s * wide)), scale(tp, -arch * wide * s * s));
  };
  let first = -1;
  for (let j = 0; j < rows; j++) {
    const u = j / (rows - 1);
    b.setNode(typeof nodeOrAt === "function" ? nodeOrAt(u) : (nodeOrAt ?? -1));
    for (let i = 0; i < SHEET_ACROSS; i++) {
      const s = (i / (SHEET_ACROSS - 1)) * 2 - 1;
      const p = point(u, s);
      // (Its normal, from the way it runs along and across here: its top's side.)
      const e = 1e-3;
      const du = sub(point(Math.min(1, u + e), s), point(Math.max(0, u - e), s));
      const ds = sub(point(u, Math.min(1, s + e)), point(u, Math.max(-1, s - e)));
      let nrm = norm(cross(du, ds));
      if (dot(nrm, top) < 0) nrm = scale(nrm, -1);
      // (And where its middle line is, from it: a sheet may be turned about it, as the painterly look does.)
      const mid = point(u, 0);
      const k = b.vertex({ position: p, aDab: [s, u * 2 - 1, length / 2, own], aNormal: [...n, depth], aOffset: [...nrm, kind], aLimb: [...limb, v], aSpine: sub(mid, p) });
      if (first < 0) first = k;
    }
  }
  for (let j = 0; j + 1 < rows; j++) {
    for (let i = 0; i + 1 < SHEET_ACROSS; i++) {
      const q = first + j * SHEET_ACROSS + i;
      // (Wound so its top faces the way its normal does.)
      b.index.push(q, q + SHEET_ACROSS, q + SHEET_ACROSS + 1, q, q + SHEET_ACROSS + 1, q + 1);
    }
  }
}

/**
 * The realistic look's near leaves: each clump as `perClump` cards (close to, at least one for each of its
 * twigs), each a spray of leaves growing from the tree's own wood, its foot on one of the clump's
 * twigs, set in the crown at angles of their own (not turned to the eye: a card's face shows as it is). They face
 * out of the crown and a little up, as leaves turn to the light, each its own way about that. Each card:
 * `position` its centre; `aDab` its corner, its size (m, across half of it), a number of its own;
 * `aNormal` its clump's outward normal and depth; `aOffset` its own facing (unit) and 0; `aTangent` the
 * way its twig runs (unit, square to its facing) and how high the corner is in its clump (its radii); `aLimb` the foot of its limb and its variant. A variant
 * `skip` says is left without cards.
 */
/**
 * A tree whose leaves lie in pads (`habit.pads` 1): its near sprays spread this much wider about their shoots
 * and this share less high, and lie this share nearer level, facing up by this much more, so a pad is a
 * shelf, flat-topped and thin.
 */
/** A clump faces up past this when its sprays hang less there (`FixedCards.hangTop`). */
const HANG_TOP_FROM = 0.3;
const PAD_WIDE = 0.5;
const PAD_FLAT = 0.75;
const PAD_LEVEL = 0.8;
const PAD_FACE_UP = 1.65;
/** How far back along the wood under a clump its clothing sprays reach (m, `FixedCards.clothe`), and how big they are beside its own. */
const CLOTHE_REACH = 3.5;
/** A crown this far in pads is shelves (a coastal cypress's), each laid on its wood and not hung below it. */
const PAD_SHELF = 0.8;
const CLOTHE_SIZE = 0.8;

/** Near cards of a size of their own (m, half across), as many to a clump as cover it, hanging as much as `hang` (0..1). */
export interface FixedCards {
  /** The primary spray shares its anchor with a close instanced twig. */
  instanced?: boolean;
  /** Individual sunlit leaves or needle fascicles attached to the nearest-tier shoots. */
  close?: ShootDetail;
  half: number;
  /** How much more of a card its spray fills than a whole clump's picture does (so how many fewer are needed). */
  fill: number;
  /** The most cards to a clump. */
  most: number;
  /** Big cards to a clump besides, `bigSize` of its radius from their middle (`aOffset.w` 1 on them). */
  big: number;
  bigSize: number;
  hang: number;
  /**
   * How much less its sprays hang on a clump facing straight up, over the top of its crown (a weeping willow's:
   * hung all below their twigs there, they left the wood over them a bare wire along the crown's top).
   */
  hangTop?: number;
  /** Whether its sprays spring from as high as their clump is hung over its wood (a weeping crown's clothed top: `clothed`). */
  lift?: boolean;
  /** How far its sprays turn up along their twigs, 0..1 (a pine's shoots turn up to the light, their tufts like brushes held up). */
  rise?: number;
  /**
   * How many short sprays to lay along the wood leading up into each clump, under it (`CLOTHE_REACH` metres of it, past
   * the clump's own): a coastal cypress's limbs are clothed in sprays below its shelves, not bare wavy sticks up to a
   * floating disc.
   */
  clothe?: number;
}

// The integer part selects a coarse card. Keep the handoff tag below the shader's half-unit cutoff.
export const BOUGH_HANDOFF = 7 / 16;
export const INSTANCED_HANDOFF = 5 / 16;
export const INSTANCED_NEIGHBOUR = 3 / 16;

export function cardPieces(
  trees: readonly GrownTree[], perClump: number, size: number, skip?: readonly boolean[],
  fixed?: readonly (FixedCards | null)[], rises?: readonly number[], upright?: readonly boolean[],
  sizes?: readonly number[], cambered = false, midPose?: readonly (FixedCards | null)[], near: TierShape = TIER_SHAPES[0],
): Pieces {
  const b = new Builder({ position: 3, aDab: 4, aNormal: 4, aOffset: 4, aTangent: 4, aLimb: 4 });
  const [P, DAB, NORMAL, OFFSET, TANGENT, LIMB] = ["position", "aDab", "aNormal", "aOffset", "aTangent", "aLimb"].map((k) => b.slot(k));
  trees.forEach((tree, v) => {
    b.begin();
    if (skip?.[v]) {
      // (Its leaves are drawn as sheets: `sheetPieces`.)
      b.end();
      return;
    }
    const { clumps: cl, skeleton: sk } = tree;
    const wl = windLimbs(sk);
    const twigs = clumpTwigs(tree);
    const lines = woodLines(tree, near);
    const pads = Math.min(1, Math.max(0, tree.habit?.pads ?? 0));
    const detail = fixed?.[v]?.close;
    const closeSites: { node: number; root: number[]; tangent: number[]; canopy: number[]; depth: number; limb: number[]; key: number }[] = [];
    const pickedGrafts: number[] = [];
    if (detail && tree.grafts && tree.grafts.count > 0) {
      const gr = tree.grafts;
      const budget = detail.needles ? 260 : 520;
      for (let i = 0; i < gr.count && pickedGrafts.length < budget; i++) {
        if (gr.kind[i] === 1 || gr.kind[i] === 2) pickedGrafts.push(i);
      }
      const rem = budget - pickedGrafts.length;
      if (rem > 0) {
        const step = Math.max(1, Math.ceil(gr.count / rem));
        for (let i = 0; i < gr.count && pickedGrafts.length < budget; i += step) {
          if (gr.kind[i] !== 1 && gr.kind[i] !== 2) pickedGrafts.push(i);
        }
      }
    }
    const useGrafts = pickedGrafts.length > 0;
    const directShootCards = Boolean(fixed?.[v] && perClump >= 8 && tree.grafts && tree.grafts.count > 0);
    const graftsByClump: number[][] | null = directShootCards && tree.grafts ? Array.from({ length: cl.count }, () => []) : null;
    if (graftsByClump && tree.grafts) {
      const gr = tree.grafts;
      const clInvR2 = new Float64Array(cl.count);
      for (let c = 0; c < cl.count; c++) {
        const cr = Math.max(0.08, cl.radius[c]);
        clInvR2[c] = 1 / (cr * cr);
      }
      for (let gi = 0; gi < gr.count; gi++) {
        let bestC = -1;
        let bestF2 = Infinity;
        const gx = gr.x[gi], gy = gr.y[gi], gz = gr.z[gi];
        for (let c = 0; c < cl.count; c++) {
          const dx = gx - cl.x[c], dy = gy - cl.y[c], dz = gz - cl.z[c];
          const f2 = (dx * dx + dy * dy + dz * dz) * clInvR2[c];
          if (f2 < bestF2) {
            bestF2 = f2;
            bestC = c;
          }
        }
        if (bestC >= 0) graftsByClump[bestC].push(gi);
      }
    }
    for (let c = 0; c < cl.count; c++) {
      const n = [cl.nx[c], cl.ny[c], cl.nz[c]];
      const r = cl.radius[c];
      // (Its twigs in turn, the one it hangs on first. Close to, a card for each at the least: no twig of it
      // is left bare. A few broad cards a clump (mid) cover it whole, and its twigs are under a pixel there.
      // Deep in the crown, fewer: little of it shows.)
      const shoots = twigs[c].map((t) => shootOf(sk, lines, t, r * SHOOT * 1.25));
      const fix = fixed?.[v] ?? null;
      // Mid cards follow the same shoots, without paying for near density or close geometry.
      const pose = fix ?? midPose?.[v];
      // Spend the camera-distance detail budget across the whole tree. Keep more
      // shoots on the lit exterior, where a walker can see between them.
      const quota = detail && !useGrafts ? Math.min(10, (detail.needles ? 260 : 610) / Math.max(1, cl.count)) * (1 - 0.55 * cl.depth[c]) : 0;
      const sampled = Math.floor(quota) + Number(hash01(c, 832) < quota % 1);
      const closeCount = detail?.replaceBough && cl.depth[c] <= 0.65 ? Math.max(1, sampled) : sampled;
      // (Cards of a fixed size: as many as cover the clump as the usual ones would, the leaves' spray a card
      // fills more of than a whole clump's; the deep ones fewer, as below.)
      const own = fix ? Math.round(Math.min(fix.most, Math.max(perClump, perClump * ((r * size) / fix.half) ** 2 * fix.fill))) : perClump;
      const base = cl.depth[c] > 0.65 ? Math.max(1, own >> 1) : own;
      const count = fix ? base : perClump >= 4 ? Math.max(base, Math.min(shoots.length, 4 * perClump)) : base;
      // (With small cards, a few big ones too, a clump wide, set a little into it: the mass of its leaves, which
      // the small ones at its surface lay their detail over.)
      const big = fix ? (cl.depth[c] > 0.65 ? Math.min(1, fix.big) : fix.big) : 0;
      // (Sprays clothing the wood under it (`clothe`): along its first twig's wood, back past its own reach.)
      const clothes = fix?.clothe && cl.depth[c] <= 0.65 ? fix.clothe : 0;
      const unders = clothes > 0 ? twigs[c].slice(0, 2).map((t) => shootOf(sk, lines, t, r * SHOOT + CLOTHE_REACH)) : [];
      const firstSite = closeSites.length;
      for (let d = 0; d < count + big + clothes; d++) {
        const clothing = d >= count + big;
        const filler = d >= count && !clothing;
        const clumpGrafts = graftsByClump?.[c];
        const useDirectShoot = Boolean(!filler && !clothing && clumpGrafts && clumpGrafts.length > 0);
        const gi = useDirectShoot ? clumpGrafts![d % clumpGrafts!.length] : -1;
        const twig = gi >= 0 && tree.grafts ? tree.grafts.node[gi] : twigs[c][d % shoots.length];
        const shoot = clothing && unders.length > 0 ? unders[d % unders.length] : shoots[d % shoots.length];
        const reach = shoot.length;
        const limb = wl.foot(twig);
        const k = c * 37 + d;
        const own = hash01(k, v * 613 + 7);
        const u = hash01(k, 21) * 2 - 1;
        const a = hash01(k, 22) * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        const off = [s * Math.cos(a), u, s * Math.sin(a)];
        // (Its foot is on the wood: on its twig, or on the last of the wood leading to it; each twig's
        // primary terminal spray roots right at the twig tip (`shoot.at(0)`), and additional sprays track the wood.)
        const near0 = Math.min(reach, r * SHOOT);
        const primaryTip = d < shoots.length && !clothing && !filler;
        const at0 = gi >= 0 && tree.grafts
          ? { p: [tree.grafts.x[gi], tree.grafts.y[gi], tree.grafts.z[gi]], d: norm([tree.grafts.dx[gi], tree.grafts.dy[gi], tree.grafts.dz[gi]]), node: tree.grafts.node[gi] }
          : clothing
            ? shoot.at(near0 + (reach - near0) * ((d - count - big + hash01(k, 25)) / clothes))
            : primaryTip
              ? shoot.at(0)
              : shoot.at(reach * hash01(k, 25) ** 1.6);
        if (detail && d < closeCount) {
          closeSites.push({ node: at0.node, root: at0.p, tangent: at0.d, canopy: n, depth: cl.depth[c], limb, key: k });
        }
        // (Small cards stay tightly bound to their shoots (`0.32 r`, or `0.48 r` on layered pads) so wind bends wood & foliage as one.)
        const spread =
          gi >= 0 && clumpGrafts
            ? d >= clumpGrafts.length && fix
              ? fix.half * 0.14 * Math.sqrt(hash01(k, 26))
              : 0
            : fix && !filler && !primaryTip
              ? r * (clothing ? 0.16 : pads > 0.5 ? 0.48 : 0.32) * Math.sqrt(hash01(k, 26))
              : 0;
        const pineShelf = fix && (fix.rise ?? 0) >= 0.7 ? 1 : 0;
        const wide = Math.max(1 + PAD_WIDE * pads, 1 + 0.28 * pineShelf);
        const flatV = Math.min(1 - PAD_FLAT * pads, 1 - 0.55 * pineShelf);
        // (A weeping tree's sprays, `lift`, spring from as high as their clump is hung over its wood: a
        // whip's arch, its crown's clothed top. Hung from the wood, they left it bare over them.)
        const lift = pose?.lift ? Math.max(0, cl.y[c] - at0.p[1]) : 0;
        // (A pine's tufts, held up off their shoots, make a layered bough shelf rather than hanging below the branch.)
        const offUp = fix && (fix.rise ?? 0) > 0.5 ? Math.abs(off[1]) : off[1];
        const from = fix && !filler ? { p: [at0.p[0] + off[0] * spread * wide, at0.p[1] + lift + offUp * spread * flatV, at0.p[2] + off[2] * spread * wide], d: at0.d } : lift > 0 ? { p: [at0.p[0], at0.p[1] + lift, at0.p[2]], d: at0.d } : at0;
        // At arm's length the full-size photograph should yield only where a
        // real shoot replaces it. Include extra sprites borne by that same
        // terminal, not all the foliage belonging to this clump.
        let backed = false;
        if (detail && !filler) {
          const radius = Math.max(0.08, detail.length * 1.25);
          const r2 = radius * radius;
          const fx = from.p[0], fy = from.p[1], fz = from.p[2];
          if (useGrafts && tree.grafts) {
            const gr = tree.grafts;
            for (const gi of pickedGrafts) {
              const dx = fx - gr.x[gi], dy = fy - gr.y[gi], dz = fz - gr.z[gi];
              if (dx * dx + dy * dy + dz * dz <= r2) {
                backed = true;
                break;
              }
            }
          } else {
            for (let j = firstSite; j < closeSites.length; j++) {
              const p = closeSites[j].root;
              const dx = fx - p[0], dy = fy - p[1], dz = fz - p[2];
              if (dx * dx + dy * dy + dz * dz <= r2) {
                backed = true;
                break;
              }
            }
          }
        }
        // (A hanging spray's twig turned down, as far as the species' sprays hang: a eucalyptus's, a willow's;
        // its big cards too, the clump's hanging mass.)
        // (Less on a clump facing the sky, as far as its kind says: `hangTop`.)
        const top = Math.max(0, (n[1] - HANG_TOP_FROM) / (1 - HANG_TOP_FROM));
        const hang = pose ? pose.hang * (filler ? 0.85 : 0.75 + 0.5 * hash01(k, 27)) * (1 - (pose.hangTop ?? 0) * top) : 0;
        // (Its facing: out of the crown and up, turned its own way by as much again; a hanging spray's no
        // more up than its leaves let it, as they hang edge to the sky: a card facing up has no way down
        // along it, and its leaves would lie flat.)
        // (So too a spray that rises along its twig, half as far.)
        // (Its big cards too, and a mid card of a variant `rises` says, as far: a pine's big card is a branch's
        // cushion of tufts held up off it, flat beneath and domed above; spun any way about its facing, a blot.)
        const rise = pose?.rise ?? rises?.[v] ?? 0;
        // (A pad's sprays face the sky, as a shelf's top does.)
        const face = norm([n[0] * 0.9 + off[0] * 0.8, (n[1] * 0.9 + off[1] * 0.8 + 0.5) * (1 - 0.85 * Math.min(1, hang)) * (1 - 0.5 * rise) + PAD_FACE_UP * pads, n[2] * 0.9 + off[2] * 0.8]);
        // (Its twig: on along the wood its foot is on, out of the crown a little, turned its own way (a
        // frond's leaves follow the frond, a whip's hang with the whip), and square to its facing.)
        const [e1, e2] = basis(face);
        const t = hash01(k, 23) * Math.PI * 2;
        const spin = [e1[0] * Math.cos(t) + e2[0] * Math.sin(t), e1[1] * Math.cos(t) + e2[1] * Math.sin(t), e1[2] * Math.cos(t) + e2[2] * Math.sin(t)];
        // (A rising spray's shoots point out of the crown as well as up: a pine's tufts bristle from its outline.)
        const out = 0.3 + 0.5 * rise;
        const along0 = [from.d[0] + spin[0] * 0.6 * (1 - 0.5 * rise) + n[0] * out, from.d[1] + spin[1] * 0.6 * (1 - 0.5 * rise) + n[1] * out + rise, from.d[2] + spin[2] * 0.6 * (1 - 0.5 * rise) + n[2] * out];
        const l0 = Math.hypot(along0[0], along0[1], along0[2]) || 1;
        // (A pad's sprays, its big cards too, lie level: from the side a pad is a band of them, not a ball.)
        const level = 1 - PAD_LEVEL * pads * (1 - Math.min(1, rise));
        const along = [(along0[0] / l0) * (1 - hang), ((along0[1] / l0) * (1 - hang) - hang) * level, (along0[2] / l0) * (1 - hang)];
        const dotF = along[0] * face[0] + along[1] * face[1] + along[2] * face[2];
        const flat = [along[0] - face[0] * dotF, along[1] - face[1] * dotF, along[2] - face[2] * dotF];
        // (A variant `upright` says stands its big cards (a near tree's, every one of a mid tree's) upright on
        // their twigs, facing out of the crown level: a pine's cushion picture, its flat base kept level, which the
        // shader turns to the eye about the vertical.)
        const stands = upright?.[v] === true && (!fix || filler);
        const tangent = stands ? [0, 1, 0] : Math.hypot(flat[0], flat[1], flat[2]) > 1e-3 ? norm(flat) : norm(spin);
        const facing = stands ? (Math.hypot(n[0], n[2]) > 1e-3 ? norm([n[0], 0, n[2]]) : norm([off[0] + 1e-3, 0, off[2]])) : face;
        // (A variant's own size for its cards where `sizes` gives one: a stone pine's mid cards, strips of its canopy.)
        // (Upright cushions vary more, and stand at heights of their own about their twigs, a half of the
        // clump's radius up or down: at one height, a crown of them seen from beneath was rings of plates.)
        const vary = stands ? CUSHION_VARY : 0.4;
        const half = (fix && !filler ? fix.half * (clothing ? CLOTHE_SIZE : 1) : fix ? r * fix.bigSize : r * (sizes?.[v] ?? size)) * (1 - vary / 2 + hash01(k, 24) * vary);
        // (The spray's own twig enters its picture near the bottom edge (leaves.ts): its centre is that far
        // on from its foot.)
        // (A shelf (a crown in pads, `pads` 0.8 or more) only up from its wood: dropped under it, it hung below its own
        // limb, the limb running on bare above it.)
        const upDown = pads >= PAD_SHELF ? 0.5 * hash01(k, 28) : hash01(k, 28) - 0.5;
        const on = half * SPRAY_FOOT + (stands ? upDown * r * CUSHION_RISE : 0);
        const at = [from.p[0] + tangent[0] * on, from.p[1] + tangent[1] * on, from.p[2] + tangent[2] * on];
        b.setNode(at0.node);
        const instanced = fix?.instanced && !filler && !clothing && shootAtClump(c, cl.count);
        const tag = instanced ? (d === 0 ? INSTANCED_HANDOFF : INSTANCED_NEIGHBOUR)
          : detail?.replaceBough && closeCount > 0 ? BOUGH_HANDOFF : backed ? 0.375 : detail ? 0.25 : 0;
        const corners = cambered && !filler ? CAMBER_CORNERS : CORNERS;
        let f = -1;
        for (const [cx, cy] of corners) {
          // (How high the corner is in its clump, in the clump's radii: along the twig, which the card keeps
          // however it is turned to the eye. A dense clump's needles low in it are in its own shade.)
          const inClump = Math.max(-1.5, Math.min(1.5, (at[1] + tangent[1] * cy * half - cl.y[c]) / Math.max(r, 1e-3)));
          b.putAt(P, at[0], at[1], at[2]);
          b.putAt(DAB, cx, cy, half, own);
          b.putAt(NORMAL, n[0], n[1], n[2], cl.depth[c]);
          b.putAt(OFFSET, facing[0], facing[1], facing[2], (filler ? 1 : 0) + tag);
          b.putAt(TANGENT, tangent[0], tangent[1], tangent[2], inClump);
          b.putAt(LIMB, limb[0], limb[1], limb[2], v);
          const i = b.next();
          if (f < 0) f = i;
        }
        if (cambered && !filler) b.index.push(f, f + 1, f + 4, f, f + 4, f + 3, f + 1, f + 2, f + 5, f + 1, f + 5, f + 4);
        else b.index.push(f, f + 1, f + 2, f, f + 2, f + 3);
      }
    }
    const cardIndexCount = b.index.length - b.start.index;
    let radius = 0, minY = Infinity, maxY = -Infinity;
    if (detail) {
      if (useGrafts && tree.grafts) {
        const gr = tree.grafts;
        for (const gi of pickedGrafts) {
          const node = gr.node[gi];
          const root = [gr.x[gi], gr.y[gi], gr.z[gi]];
          const canopy = norm([gr.x[gi], gr.y[gi] - 0.5 * (tree.size.crownBase + tree.size.height), gr.z[gi]]);
          const limb = wl.foot(node);
          b.setNode(node);
          graftShoot(
            b,
            detail,
            {
              node,
              root,
              axis: [gr.dx[gi], gr.dy[gi], gr.dz[gi]],
              up: [gr.ux[gi], gr.uy[gi], gr.uz[gi]],
              canopy,
              depth: 1 - gr.sunVis[gi],
              scale: gr.scale[gi],
              ethylene: gr.ethylene[gi],
              sunVis: gr.sunVis[gi],
              kind: gr.kind[gi],
            },
            limb,
            v,
            gi + v * 4099,
          );
          radius = Math.max(radius, Math.hypot(root[0], root[2]));
          minY = Math.min(minY, root[1]);
          maxY = Math.max(maxY, root[1]);
        }
      } else {
        for (const { node, root, tangent, canopy, depth, limb, key } of closeSites) {
          b.setNode(node);
          closeShoot(b, detail, root, tangent, canopy, depth, limb, v, key);
          radius = Math.max(radius, Math.hypot(root[0], root[2]));
          minY = Math.min(minY, root[1]);
          maxY = Math.max(maxY, root[1]);
        }
      }
    }
    b.end();
    if (useGrafts || closeSites.length) b.ranges[v].close = { cardIndexCount, radius, minY, maxY };
  });
  return b.done();
}
