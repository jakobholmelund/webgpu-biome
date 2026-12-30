// Which trees are grown, and how each tree on the ground is fitted to one.
//
// A course has tens of thousands of trees, each of its own measured size;
// growing each would take minutes and hold gigabytes. So a few trees of each
// species are grown (its variants), one for each shape its trees come in
// (how wide for their height, how high their crown starts) and a seed or
// two each, and every tree on the ground is one of them, fitted to its own
// size exactly:
//
//   up the tree, in two stretches: the trunk to the tree's own crown base,
//   the crown from there to its own top;
//   across it, to its own crown radius;
//   the wood, thickened or thinned to its own trunk radius (positions and
//   thickness scale apart: a tree's wood is drawn from its centre lines).
//
// So a drawn tree fills the space its numbers give, which is what a ball
// meets. Then it is turned (yaw), maybe mirrored, leant a little and tinted,
// so the same variant twice does not look twice.
//
// Where a tree stands is part of its shape (stand.ts): alone in the open, at
// a wood's edge, or inside a wood, each grown in the light its neighbours
// leave it. An edge tree's variant is grown with its open side along +x and
// turned so that side faces the way the tree's own wood is open; it leans
// that way, as far as a lean may go.

import { leastCrownRadius } from "./age.ts";
import { type PlannedShape, type PlannedTree, fewerShapes } from "./fewer.ts";
import { formDraw, formsVary } from "./grow.ts";
import { type Pruning, palmGirth } from "./palm.ts";
import { type TreeSpecies } from "./species.ts";
import { OPEN_STAND, type Stand, type Standing, slopeClassOf, slopeOf, standingOf, standsOf, withoutSlope } from "./stand.ts";
import { type TreeSize } from "./tree.ts";
import type { TreeFoot } from "./foot.ts";

/** One tree on the ground. Its size, left out, is its species'. */
export interface TreeInstance {
  x: number;
  /** The ground's height at its foot. */
  y: number;
  z: number;
  /** Its species, by row in the list of species. */
  species: number;
  height?: number;
  crownRadius?: number;
  crownBase?: number;
  trunkRadius?: number;
  /** Which way it faces (radians). Left out, it is chosen from its place. */
  yaw?: number;
  /** Its own number, for whatever is chosen of it at random. Left out, it is made from its place. */
  seed?: number;
  /** Where it stands among the others, over what is worked out from its neighbours (stand.ts): any part of it. */
  stand?: Partial<Stand>;
  /** A palm's: how it is kept (palm.ts), over its species' `pruning`. */
  pruning?: Pruning;
  /** Library-generated procedural surface roots on this tree (default `true`, matching 0.2.0). */
  ownRoots?: boolean;
  /** Raile (1982, eq. 2) stump flare parameter `B` below 1.3716 m (omit or `NaN` for 0.2.0 foot). */
  stump?: number;
  /** Explicit plain-number trunk/clump foot shape below 1.4 m (`footOf`). Drawn as stored rather than regenerated. */
  foot?: TreeFoot;
  /**
   * The shape it is, by its key (`Trees.shapeKeys`; a cooked pack's `variants[i].key`, on its `card`): that shape is
   * drawn, by `createTrees` and `setTrees` alike, whatever its size and seed would have chosen, and a size left out
   * is the shape's own. One the set has not is as none named (`checkCooked` tells). A tree naming one makes a set
   * with a `cooked` pack of the pack's shapes (`TreesOptions.shapes`).
   */
  shape?: string;
}

/** A shape to grow (`TreesOptions.shapes`): its size, left out, is its species'. */
export interface TreeShape extends Partial<TreeSize> {
  /** Its species, by row in the list of species. */
  species: number;
  seed?: number;
  /** Where it is grown as standing (its open side along +x); left out, alone in the open. */
  stand?: Partial<Stand>;
  pruning?: Pruning;
}

/**
 * A course's trees from its holes' (each a list of trees, as `createTrees` takes them): every tree once (a tree
 * in more than one hole's list, at the same place and of the same species, is the first hole's), and each hole's
 * trees by their numbers in that list, for `Trees.showTrees`. One set of trees made of them grows and lays out
 * the course's variants once; a hole is then shown by its numbers.
 */
export function courseTrees(holes: readonly (readonly TreeInstance[])[]): { trees: TreeInstance[]; holes: Uint32Array[] } {
  const trees: TreeInstance[] = [];
  const at = new Map<string, number>();
  const out = holes.map((list) => {
    const ids = new Uint32Array(list.length);
    list.forEach((t, k) => {
      const key = `${t.x}|${t.y}|${t.z}|${t.species}`;
      let i = at.get(key);
      if (i === undefined) {
        i = trees.push(t) - 1;
        at.set(key, i);
      }
      ids[k] = i;
    });
    return ids;
  });
  return { trees, holes: out };
}

/** Trees packed as numbers, `TREE_STRIDE` to a tree, in the order of `TREE_FIELDS`: what a host with many trees hands over. NaN for a size, yaw or seed is "left out". */
export const TREE_FIELDS = ["x", "y", "z", "species", "height", "crownRadius", "crownBase", "trunkRadius", "yaw", "seed"] as const;
export const TREE_STRIDE = TREE_FIELDS.length;

export function packTrees(list: readonly TreeInstance[]): Float32Array {
  const out = new Float32Array(list.length * TREE_STRIDE);
  list.forEach((t, i) => {
    const o = i * TREE_STRIDE;
    out[o] = t.x;
    out[o + 1] = t.y;
    out[o + 2] = t.z;
    out[o + 3] = t.species;
    out[o + 4] = t.height ?? NaN;
    out[o + 5] = t.crownRadius ?? NaN;
    out[o + 6] = t.crownBase ?? NaN;
    out[o + 7] = t.trunkRadius ?? NaN;
    out[o + 8] = t.yaw ?? NaN;
    out[o + 9] = t.seed ?? NaN;
  });
  return out;
}

/** A number from 0 to 1 that depends on an integer and a salt and nothing else (an integer hash: the same on every machine). */
export function hash01(n: number, salt: number): number {
  let h = (Math.imul(n | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A hex colour (sRGB) as linear red, green and blue. */
export function linearRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
}

/** An integer seed from a place on the ground: stable between loads, to the centimetre. */
export function seedOfPlace(x: number, z: number): number {
  return (Math.imul(Math.round(x * 100), 73856093) ^ Math.imul(Math.round(z * 100), 19349663)) >>> 0;
}

export interface VariantOptions {
  /**
   * How many shapes each species' trees are sorted into, at the fewest (each grown once a seed): more fit closer
   * and cost more to hold. More are made where its trees' shapes spread further than `stretch` lets one variant
   * be fitted to them all.
   */
  shapes: number;
  /**
   * How far a tree's crown may be stretched from its variant's, one way more than the other (its depth beside its
   * width: 1.3, a crown grown as deep as it is wide fitted to one 1.3 times as deep as wide); a variant may be
   * scaled as a whole by this to the 2.5, and its trunk beside its crown to the 3. Left out, `FIT_STRETCH`.
   */
  stretch?: number;
  /** The most shapes a species' trees are sorted into for one way of standing, whatever their spread (`MOST_SHAPES` left out). */
  mostShapes?: number;
  /**
   * The most trees grown for the whole set. Where its trees ask for more, the shapes that are missed least are given up
   * one at a time, and their trees wear the nearest one left (fewer.ts): for a set on hills, which asks for up to three
   * times as many as it would on level ground. Left out, as many as they ask for.
   */
  mostVariants?: number;
  /** How many trees are grown for each shape, from different seeds. */
  seeds: number;
  /** How far a tree may lean from upright (degrees), at most. */
  lean: number;
  /** Whether a tree may be its variant mirrored. */
  mirror: boolean;
  /** Whether trees are grown for where they stand (stand.ts): edge and interior trees as well as open ones. */
  stands: boolean;
  /**
   * A number mixed into every variant's seed: another set of trees of the same shapes (0 or left out: the
   * set as it has always been).
   */
  seed?: number;
  /**
   * Optional per-tree world-space trunk lean `[leanX, leanZ]` (`2 * N` floats, as `sin(angle)` in world XZ)
   * applied atop gentle random jitter so phototropic, shoreline, or wind-flagged leans point accurately in world space.
   */
  leans?: Float32Array;
  /**
   * Optional per-tree linear leaf tint multiplier `[r, g, b]` (`3 * N` floats) for host edaphic moisture/fertility/exposure gradients.
   */
  tints?: Float32Array;
}

/**
 * How many seeds a shape is grown from, at least, for a species whose trees differ in their form at the foot
 * (`formsVary`: some forked, some clumps, some one stem), so that a stand of them shows the mix.
 */
export const FORM_SEEDS = 3;

/**
 * A variant's seed, for a species whose trees differ in form: the first of a run of seeds from `base` whose
 * form's draw (`formDraw`) falls in the `k`th of `m` even shares of 0..1, offset a little for the `c`th of
 * `shapes` shapes. So a shape's few variants are spread over the species' forms by their shares, and not left
 * to chance (two seeds might both be one stem).
 */
function spreadSeed(base: number, k: number, m: number, c: number, shapes: number): number {
  const lo = (k + c / shapes) / m;
  const hi = lo + 1 / (m * shapes);
  for (let j = 0; j < 4000; j++) {
    const seed = (base + Math.imul(j, 0x9e3779b1)) >>> 0;
    const u = formDraw(seed);
    if (u >= lo && u < hi) return seed;
  }
  return base;
}

export const DEFAULT_VARIANT_OPTIONS: VariantOptions = { shapes: 2, seeds: 2, lean: 3, mirror: true, stands: true };

/**
 * How far a tree's crown may be stretched from the variant it is fitted from (see `VariantOptions.stretch`).
 * Every tree is a variant stretched to its own size, up its trunk, up its crown and across it, and the stretch is
 * not the tree's: its clumps keep their size ((across + up) / 2: engine.ts `fitOf`) while the spaces between them
 * and the wood under them stretch. Sorted into two shapes by k-means, one surveyed Californian park's eucalyptus of 4.7 to 26 m on crowns
 * of 1 to 5.3 m were fitted from variants grown 7.8 and 8 m tall, some crowns stretched six times as far up as
 * across: a Monterey cypress's pads drawn apart up its crown, each on a bare spike of stretched twig with the
 * top of its crown floating over them; a stone pine of 33 m a tower of its 12 m variant's cushions stacked; a
 * blue gum's crown squashed into a thin lid, its limbs pressed into loops; a sycamore's crown a ball on poles.
 */
export const FIT_STRETCH = 1.3;
/**
 * How much further (as a power of `stretch`) a variant may be scaled as a whole, and its trunk beside its crown,
 * than its crown one way beside the other: a tree scaled whole is still its shape (its twigs and clumps a little
 * bigger or smaller), and a trunk is bare.
 */
const WHOLE_STRETCH = 2.5;
const TRUNK_STRETCH = 3;
/** A shape is grown from a seed more for every this many of its trees, up to `VariantOptions.seeds`. */
export const SEED_TREES = 8;
/** ... and for every this many, of a species whose trees differ in form at the foot (`formsVary`). */
export const FORM_TREES = 3;
/** The most shapes a species' trees are sorted into for one way of standing (see `VariantOptions.mostShapes`). */
export const MOST_SHAPES = 12;
/** A crown base is reckoned this much higher (m) when its share is set beside its crown's: a crown on the ground is not infinitely low. */
const BASE_FLOOR = 0.5;

/** A tree to grow. */
export interface Variant {
  species: number;
  size: TreeSize;
  seed: number;
  /** How many trees on the ground are this one. */
  trees: number;
  /** Where it is grown as standing; and its stand, in its own frame (open along +x): its trees' on the whole. */
  standing: Standing;
  stand: Stand;
  /** A palm's pruning, where its trees are kept otherwise than their species says (palm.ts); left out, its species'. */
  pruning?: Pruning;
  /** Grown as a single upright lower bole (`growTree` / `growPalm`), for trees with a host Raile `stump` collider. */
  singleStem?: boolean;
  /** Number of root stems at ground level when grown for `TreeFoot` matching. */
  stemCount?: number;
  /** The key it has in the cooked pack it is taken from (`TreesOptions.shapes` `"pack"`): never grown again. */
  key?: string;
}

/** Where one tree on the ground stands and how its variant is fitted to it. */
export interface Placement {
  variant: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Its own size. */
  size: TreeSize;
  /** How far it leans, along x and z (as the sine of the angle). */
  leanX: number;
  leanZ: number;
  /** 1, or -1 for its variant mirrored. */
  mirror: number;
  /** A tint for the tree's leaves, about 1 in each of r, g and b (its bark takes only how light it is). */
  tint: [number, number, number];
  /** A number of its own, 0..1. */
  own: number;
  /** Where it stands (its own, on the ground: stand.ts), and the class of variant that makes it. */
  stand: Stand;
  standing: Standing;
}

export interface Plan {
  variants: Variant[];
  placements: Placement[];
}

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The order `groups` takes its starts in: the points sorted by their first number, then by their second. */
function startOrder(points: number[][]): number[] {
  return points.map((_, i) => i).sort((a, b) => points[a][0] - points[b][0] || points[a][1] - points[b][1]);
}

/**
 * Sorts points into `k` groups by nearness (k-means, from spread-out starts, a fixed number of rounds: the same every time).
 * (A round that moves no point leaves the centres where they were, and every round after it too: the rounds stop
 * there, with the same groups the twelve would give. `order` is `startOrder(points)`, where the caller has it.)
 */
function groups(points: number[][], k: number, starts?: number[][], order?: number[]): { centres: number[][]; of: number[] } {
  const n = points.length;
  const dims = n > 0 ? points[0].length : 0;
  k = Math.max(1, Math.min(k, n));
  // (Starts: those given, or the points at even steps through them sorted by the first number, then by the second.)
  const sorted = order ?? startOrder(points);
  const centres: number[][] = starts ? starts.slice(0, k).map((c) => [...c]) : [];
  for (let c = centres.length; c < k; c++) centres.push([...points[sorted[Math.floor(((c + 0.5) * n) / k)]]]);
  const of = new Array<number>(n).fill(0);
  const sums = new Float64Array(k * dims);
  const members = new Int32Array(k);
  for (let round = 0; round < 12; round++) {
    let moved = round === 0;
    for (let i = 0; i < n; i++) {
      const p = points[i];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const ctr = centres[c];
        let d = 0;
        for (let q = 0; q < dims; q++) d += (p[q] - ctr[q]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (of[i] !== best) moved = true;
      of[i] = best;
    }
    if (!moved) break;
    // (Each centre the mean of its points, summed in the points' order: one pass over them, not one a centre.)
    sums.fill(0);
    members.fill(0);
    for (let i = 0; i < n; i++) {
      const c = of[i];
      const p = points[i];
      for (let q = 0; q < dims; q++) sums[c * dims + q] += p[q];
      members[c]++;
    }
    for (let c = 0; c < k; c++) {
      const m = members[c];
      if (m > 0) {
        const ctr = new Array<number>(dims);
        for (let q = 0; q < dims; q++) ctr[q] = sums[c * dims + q] / m;
        centres[c] = ctr;
      }
    }
  }
  return { centres, of };
}

/**
 * A palm's trees sorted into shapes, each within a band of heights: no tree more than PALM_BAND times as tall
 * as the shortest of its band. A palm's head and the collar of boots under it are its kind's size in metres at
 * any height (palm.ts), and a variant fitted to a tree is stretched up its trunk and its crown by the tree's
 * height over its own (`fitPoint`): a 10 m variant drawn as a 28 m palm made its 2 m collar of boots a carrot of
 * 6–9 m. So a palm is grown near its trees' heights (stretched a sixth either way in that park, a third at most), and a band of
 * fewer than PALM_BAND_SHAPED palms in one shape: a course has few palms, so the few more variants cost little.
 */
export const PALM_BAND = 1.4;
const PALM_BAND_SHAPED = 8;
function palmGroups(heights: number[], points: number[][], k: number): { centres: number[][]; of: number[] } {
  const order = heights.map((_, i) => i).sort((a, b) => heights[a] - heights[b]);
  const centres: number[][] = [];
  const of = new Array<number>(heights.length).fill(0);
  for (let at = 0; at < order.length; ) {
    let end = at;
    while (end < order.length && heights[order[end]] <= heights[order[at]] * PALM_BAND) end++;
    const band = order.slice(at, end);
    // (A band of few palms one shape: its head's shape tells less than its height.)
    const g = groups(
      band.map((i) => points[i]),
      band.length >= PALM_BAND_SHAPED ? k : 1,
    );
    band.forEach((i, j) => (of[i] = centres.length + g.of[j]));
    centres.push(...g.centres);
    at = end;
  }
  return { centres, of };
}

/**
 * The size a palm is drawn at from its variant: its own height and crown radius, and its variant's crown base
 * and trunk for that height. So it is stretched evenly up its height (the fit's trunk and crown stretches one:
 * `fitPoint`), its head and its collar its variant's shape a little taller or shorter, and its stem its kind's
 * girth (palm.ts `palmGirth`). Its survey's crown base would stretch its head and its collar apart from its
 * stem: a 24 m palm drawn from a 24 m variant whose head started 6 m higher had its collar of boots 4 m deep.
 */
function palmFitted(own: TreeSize, grown: TreeSize, keepTrunk = false, sp?: TreeSpecies, footMode = false): TreeSize {
  const k = own.height / grown.height;
  const trunkRadius = keepTrunk ? own.trunkRadius : footMode && sp ? palmGirth(sp, own.trunkRadius) : grown.trunkRadius;
  return { height: own.height, crownRadius: own.crownRadius, crownBase: grown.crownBase * k, trunkRadius };
}

/**
 * The trunk of a tree that has none of its own: its species' for its height, and thinner where its crown is narrower
 * for its height than its species'. A trunk is as thick as the crown it feeds: across 108,000 measured trees it goes
 * with height times crown width to the power 0.809 (Jucker and others, 2017). A beech drawn up in a wood, 14 m tall
 * and 4.6 m across, has a trunk of some 0.3 m, where its height alone gave it an open-grown beech's 1.1 m.
 */
export function trunkFor(species: Pick<TreeSize, "height" | "crownRadius" | "trunkRadius">, height: number, crownRadius: number): number {
  const narrow = Math.min(1, crownRadius / height / (species.crownRadius / species.height));
  return species.trunkRadius * (height / species.height) * narrow ** 0.809;
}

/** Resolve one tree's own size (`height`, `crownRadius`, `crownBase`, `trunkRadius`) from a `TreeInstance` and species defaults. */
export function resolveInstanceSize(inst: Pick<Partial<TreeInstance>, "height" | "crownRadius" | "crownBase" | "trunkRadius"> | undefined, species: TreeSpecies): TreeSize {
  const pick = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) && v > 0 ? v : d);
  const height = pick(inst?.height, species.height);
  const crownRadius = pick(inst?.crownRadius, species.crownRadius * (height / species.height));
  const cb = inst?.crownBase;
  const crownBase = Math.min(height * 0.92, cb !== undefined && Number.isFinite(cb) && cb >= 0 ? cb : species.crownBase * (height / species.height));
  const trunkRadius = pick(inst?.trunkRadius, trunkFor(species, height, crownRadius));
  return { height, crownRadius: Math.max(0.15, crownRadius), crownBase, trunkRadius: Math.max(0.01, trunkRadius) };
}

/** Resolve one tree's seed, stand, standing class, yaw, mirror, tree-frame lean, and own hash deterministically. */
export function resolvePlacementTransform(
  sp: TreeSpecies,
  x: number,
  z: number,
  rawYaw: number | undefined,
  rawSeed: number | undefined,
  standIn: Stand,
  options: Pick<VariantOptions, "lean" | "mirror" | "stands"> = DEFAULT_VARIANT_OPTIONS,
  hostLeanWorld?: readonly [number, number],
): {
  seed: number;
  yaw: number;
  mirror: number;
  leanX: number;
  leanZ: number;
  own: number;
  stand: Stand;
  standing: Standing;
} {
  const shaped = options.stands !== false && (sp.architecture === "broadleaf" || sp.architecture === "conifer");
  const standing: Standing = shaped ? standingOf(standIn) : "open";
  const seed = rawSeed !== undefined && Number.isFinite(rawSeed) ? rawSeed >>> 0 : seedOfPlace(x, z);
  // (On a slope it is turned as the hill falls: a shape grown for one has its way down along +x.)
  const slope = sp.architecture !== "palm" && slopeClassOf(standIn) ? slopeOf(standIn) : undefined, steep = slope ? Math.hypot(...slope) : 1;
  const down = slope ? [-slope[0] / steep, -slope[1] / steep] : [1, 0], openAcross = standIn.openZ * down[0] - standIn.openX * down[1];
  // (And mirrored as its open side is to the left or the right of that.)
  const mirror = options.mirror === false ? 1 : slope && standing === "edge" ? (openAcross < 0 ? -1 : 1) : hash01(seed, 7) < 0.5 ? -1 : 1;
  const leanMax = Math.sin(((options.lean ?? DEFAULT_VARIANT_OPTIONS.lean) * Math.PI) / 180);
  let yaw = rawYaw !== undefined && Number.isFinite(rawYaw) ? rawYaw : hash01(seed, 2) * Math.PI * 2;
  let leanA = hash01(seed, 3) * Math.PI * 2;
  let leanR = leanMax * Math.sqrt(hash01(seed, 4));
  if (standing !== "open") {
    yaw = Math.atan2(-standIn.openZ, standIn.openX) + (hash01(seed, 10) - 0.5) * 0.6 + (mirror < 0 ? Math.PI : 0);
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    leanA = Math.atan2(standIn.openZ * c + standIn.openX * sn, standIn.openX * c - standIn.openZ * sn);
    leanR = leanMax * Math.min(1, 0.35 + standIn.lopsided) * (0.7 + 0.3 * hash01(seed, 4));
  }
  if (slope) {
    const turned = Math.atan2(-down[1], down[0]) + (mirror < 0 ? Math.PI : 0);
    leanA += standing === "open" ? 0 : turned - yaw;
    yaw = turned;
  }
  let leanX = Math.cos(leanA) * leanR;
  let leanZ = Math.sin(leanA) * leanR;
  if (hostLeanWorld) {
    const [wx, wz] = hostLeanWorld;
    if (Number.isFinite(wx) && Number.isFinite(wz) && Math.hypot(wx, wz) > 1e-4) {
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const treeWx = wx * cy - wz * sy;
      const treeWz = wz * cy + wx * sy;
      leanX = leanX * 0.35 + treeWx;
      leanZ = leanZ * 0.35 + treeWz;
    }
  }
  const leanMag = Math.hypot(leanX, leanZ);
  if (leanMag > 0.48) {
    const kLean = 0.48 / leanMag;
    leanX *= kLean;
    leanZ *= kLean;
  }
  return { seed, yaw, mirror, leanX, leanZ, own: hash01(seed, 8), stand: standIn, standing };
}

/** How far apart (in its enclosure) two trees in a wood may stand and be grown as one shape. */
const ENCLOSURE_SPREAD = 0.25;

/**
 * A tree's shape, as a variant is stretched to fit it (`fitPoint`): its crown's depth beside its width, its
 * crown's size (the root of the two multiplied), and its crown's base beside that, each a logarithm, so a
 * difference between two trees is how far one is stretched to the other: `aspect` its crown's depth beside its
 * width, `whole` all of it, `trunk` its trunk beside its crown.
 */
function featuresOf(z: TreeSize): [aspect: number, whole: number, trunk: number] {
  const depth = Math.max(0.05, z.height - z.crownBase);
  const r = Math.max(0.05, z.crownRadius);
  const whole = 0.5 * Math.log(depth * r);
  return [Math.log(depth / r), whole, Math.log((z.crownBase + BASE_FLOOR) / Math.sqrt(depth * r))];
}

/** The size whose shape is these features (`featuresOf` undone). */
function sizeOfFeatures(f: readonly number[]): { height: number; crownRadius: number; crownBase: number } {
  const depth = Math.exp(f[1] + 0.5 * f[0]);
  const crownRadius = Math.exp(f[1] - 0.5 * f[0]);
  const crownBase = Math.max(0, Math.exp(f[2] + f[1]) - BASE_FLOOR);
  return { height: crownBase + depth, crownRadius, crownBase };
}

/**
 * Sorts points into groups so that every point is within 1 of its group's centre in every number (the
 * centre the middle of its group's extent), with as few groups as k-means finds that for: from `k` (`groups`),
 * a group more at a time started at the point furthest from its centre, up to `most` (then as near as `most`
 * groups come). The same every time.
 */
function coveringGroups(points: number[][], k: number, most: number): { centres: number[][]; of: number[] } {
  const n = points.length;
  if (n === 0) return { centres: [], of: [] };
  const dims = points[0].length;
  const far = (p: number[], c: number[]) => {
    let d = 0;
    for (let q = 0; q < dims; q++) d = Math.max(d, Math.abs(p[q] - c[q]));
    return d;
  };
  // (Each group's centre the middle of its extent, and each point to the centre it is least far from, a few rounds.)
  const settle = (centres: number[][], of: number[]) => {
    const k = centres.length;
    const lo = new Float64Array(k * dims);
    const hi = new Float64Array(k * dims);
    for (let round = 0; round < 4; round++) {
      // (Each group's extent, in one pass over the points.)
      lo.fill(Infinity);
      hi.fill(-Infinity);
      for (let i = 0; i < n; i++) {
        const c = of[i];
        const p = points[i];
        for (let q = 0; q < dims; q++) {
          lo[c * dims + q] = Math.min(lo[c * dims + q], p[q]);
          hi[c * dims + q] = Math.max(hi[c * dims + q], p[q]);
        }
      }
      for (let c = 0; c < k; c++) {
        if (!Number.isFinite(lo[c * dims])) continue;
        const ctr = new Array<number>(dims);
        for (let q = 0; q < dims; q++) ctr[q] = 0.5 * (lo[c * dims + q] + hi[c * dims + q]);
        centres[c] = ctr;
      }
      // (A round that moves no point leaves the next as it was: done.)
      let moved = false;
      for (let i = 0; i < n; i++) {
        let best = of[i];
        let bestD = far(points[i], centres[best]);
        for (let c = 0; c < k; c++) {
          const d = far(points[i], centres[c]);
          if (d < bestD - 1e-12) {
            bestD = d;
            best = c;
          }
        }
        if (best !== of[i]) moved = true;
        of[i] = best;
      }
      if (!moved) break;
    }
  };
  const order = startOrder(points);
  let { centres, of } = groups(points, k, undefined, order);
  settle(centres, of);
  while (centres.length < Math.min(most, n)) {
    let worst = -1;
    let worstD = 1;
    for (let i = 0; i < n; i++) {
      const d = far(points[i], centres[of[i]]);
      if (d > worstD + 1e-9) {
        worstD = d;
        worst = i;
      }
    }
    if (worst < 0) break;
    ({ centres, of } = groups(points, centres.length + 1, [...centres, [...points[worst]]], order));
    settle(centres, of);
  }
  // (Groups no point is left in are dropped.)
  const used = [...new Set(of)].sort((a, b) => a - b);
  const to = new Map(used.map((c, j) => [c, j]));
  return { centres: used.map((c) => centres[c]), of: of.map((c) => to.get(c)!) };
}

/** A tree's own size: its own numbers where it has them, its species' where not, and never one that cannot be grown. */
export function sizeOf(packed: Float32Array, i: number, species: TreeSize): TreeSize {
  const o = i * TREE_STRIDE;
  const pick = (v: number, d: number) => (Number.isFinite(v) && v > 0 ? v : d);
  const height = pick(packed[o + 4], species.height);
  const crownRadius = pick(packed[o + 5], species.crownRadius * (height / species.height));
  // (A crown base of 0 is a measured one: leaves to the ground.)
  const cb = packed[o + 6];
  const crownBase = Math.min(height * 0.92, Number.isFinite(cb) && cb >= 0 ? cb : species.crownBase * (height / species.height));
  const trunkRadius = pick(packed[o + 7], trunkFor(species, height, crownRadius));
  return { height, crownRadius: Math.max(0.15, crownRadius), crownBase, trunkRadius: Math.max(0.01, trunkRadius) };
}

/** A tree's own number: the one it is given, or its place's. */
function seedIn(packed: Float32Array, i: number): number {
  const o = i * TREE_STRIDE, given = packed[o + 9];
  return Number.isFinite(given) ? given >>> 0 : seedOfPlace(packed[o], packed[o + 2]);
}

/** The classes of variant, in the order they are grown, and how many shapes each takes of `shapes`. */
const STANDINGS: { standing: Standing; shapes: (n: number) => number }[] = [
  { standing: "open", shapes: (n) => n },
  { standing: "edge", shapes: (n) => n },
  // (Seen from outside only between the edge's trees: one shape fewer, sorted by how closed in it stands as
  // much as by its crown's shape.)
  { standing: "interior", shapes: (n) => Math.max(1, n - 1) },
];

/** A stand with a host's parts over it, kept to what can be grown. */
export function standOver(s: Stand, over: Partial<Stand> | null | undefined): Stand {
  if (!over) return s;
  const pick = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v : d);
  const ox = pick(over.openX, s.openX);
  const oz = pick(over.openZ, s.openZ);
  const k = Math.hypot(ox, oz);
  return {
    enclosure: Math.min(1, Math.max(0, pick(over.enclosure, s.enclosure))),
    lopsided: Math.min(1, Math.max(0, pick(over.lopsided, s.lopsided))),
    openX: k > 1e-6 ? ox / k : 1,
    openZ: k > 1e-6 ? oz / k : 0,
    canopy: Math.min(3, Math.max(0, pick(over.canopy, s.canopy))),
    gap: Math.min(3, Math.max(-0.3, pick(over.gap, s.gap))),
    ...(over.slopeX !== undefined || over.slopeZ !== undefined || slopeOf(s) ? { slopeX: pick(over.slopeX, s.slopeX ?? 0), slopeZ: pick(over.slopeZ, s.slopeZ ?? 0) } : {}),
  };
}

/**
 * One tree on the ground, placed: which way it faces, its lean, its mirroring and tint, from its numbers alone (its
 * place, seed and yaw), so it is the same tree however it comes to be drawn (`createTrees`, `setTrees`). `fit`: its
 * variant, and its size as fitted to it, from its seed. `facing`: the stand it is turned and leant by (open side to
 * open side), where that is not the one it is lit by.
 */
export function placeTree(packed: Float32Array, i: number, sp: TreeSpecies, stand: Stand, options: VariantOptions, fit: (seed: number) => [variant: number, size: TreeSize], facing: Stand = stand): Placement {
  const o = i * TREE_STRIDE;
  const x = packed[o];
  const z = packed[o + 2];
  const rawSeed = Number.isFinite(packed[o + 9]) ? packed[o + 9] : undefined;
  const rawYaw = Number.isFinite(packed[o + 8]) ? packed[o + 8] : undefined;
  const hostLean: readonly [number, number] | undefined =
    options.leans && i * 2 + 1 < options.leans.length ? [options.leans[i * 2], options.leans[i * 2 + 1]] : undefined;
  const xf = resolvePlacementTransform(sp, x, z, rawYaw, rawSeed, facing, options, hostLean);
  const [variant, size] = fit(xf.seed);

  const tv = sp.treeVariation;
  const tone = 1 + (hash01(xf.seed, 5) - 0.5) * 0.3 * tv;
  const warm = (hash01(xf.seed, 6) - 0.5) * 0.2 * tv;
  const own = sp.leafColors && sp.leafColors.length > 0 ? sp.leafColors[Math.floor(hash01(xf.seed, 9) * sp.leafColors.length)] : sp.leafColor;
  const pick = linearRgb(own);
  const base = linearRgb(sp.leafColor);
  const ratio = pick.map((c, k) => c / Math.max(base[k], 1e-4));

  let tintR = ratio[0] * tone * (1 + warm);
  let tintG = ratio[1] * tone;
  let tintB = ratio[2] * tone * (1 - warm);
  if (options.tints && i * 3 + 2 < options.tints.length) {
    const hr = options.tints[i * 3];
    const hg = options.tints[i * 3 + 1];
    const hb = options.tints[i * 3 + 2];
    if (Number.isFinite(hr) && Number.isFinite(hg) && Number.isFinite(hb)) {
      tintR *= Math.min(1.8, Math.max(0.35, hr));
      tintG *= Math.min(1.8, Math.max(0.35, hg));
      tintB *= Math.min(1.8, Math.max(0.35, hb));
    }
  }
  return {
    variant,
    x,
    y: packed[o + 1],
    z,
    yaw: xf.yaw,
    size,
    leanX: xf.leanX,
    leanZ: xf.leanZ,
    mirror: xf.mirror,
    tint: [tintR, tintG, tintB],
    own: xf.own,
    stand: slopeOf(facing) ? stand : withoutSlope(stand),
    standing: xf.standing,
  };
}

/** Which of a species' variants (`list`, by number) a tree of this height is drawn as, where it names none: the nearest in height, those near alike taken by its seed. */
export function nearestVariant(variants: readonly Variant[], list: readonly number[], height: number, seed: number): number {
  let best = list[0] ?? 0;
  let least = Infinity;
  const jitter = hash01(seed, 23);
  list.forEach((v, k) => {
    const grown = Math.max(0.5, variants[v].size.height);
    const off = Math.abs(grown - height) / Math.max(grown, height, 1);
    const score = off + 0.04 * hash01(seed + v * 31, 29) + 0.02 * Math.abs(jitter - k / Math.max(1, list.length));
    if (score < least) {
      least = score;
      best = v;
    }
  });
  return best;
}

/** Those of a species' variants (`list`) grown for the slope a tree stands on, or the nearest to it. */
function onItsSlope(variants: readonly Variant[], list: readonly number[], stand: Stand): readonly number[] {
  const off = list.map((v) => Math.abs(slopeClassOf(variants[v].stand) - slopeClassOf(stand))), least = Math.min(...off);
  return off.every((o) => o === least) ? list : list.filter((_, k) => off[k] === least);
}

/**
 * The stand a tree is turned and leant by in a shape grown for another way of standing or slope than its own. A shape
 * grown in the open has no open side to turn to one: it faces as its number says, though a neighbour come or gone. One
 * grown at a wood's edge is turned as its stand is open, and one grown for a hill to its hill.
 */
function facingIn(open: boolean, sloping: boolean, stand: Stand): Stand {
  return open ? { ...OPEN_STAND, ...(sloping && slopeOf(stand) ? { slopeX: stand.slopeX, slopeZ: stand.slopeZ } : {}) } : sloping ? stand : withoutSlope(stand);
}

/** The variants by their species' rows. */
export function variantsBySpecies(variants: readonly Variant[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  variants.forEach((v, i) => {
    const list = out.get(v.species);
    if (list) list.push(i);
    else out.set(v.species, [i]);
  });
  return out;
}

/**
 * The trees as Cambium grows them: each crown as wide as its kind's must be for its depth (`leastCrownRadius`). Trees
 * are drawn fitted to their own size, so one grown wider than its survey has to be drawn wider too, or it would be
 * squeezed back. The same array where no crown is too thin, else a copy: a host's own is never written.
 */
export function believableCrowns(packed: Float32Array, species: readonly TreeSpecies[]): Float32Array {
  let out = packed;
  for (let i = 0; i < Math.floor(packed.length / TREE_STRIDE); i++) {
    const sp = species[Math.min(species.length - 1, Math.max(0, Math.round(packed[i * TREE_STRIDE + 3])))];
    if (!sp) continue;
    const size = sizeOf(packed, i, sp);
    const least = Math.fround(leastCrownRadius(sp, size.height, size.crownBase));
    if (size.crownRadius >= least) continue;
    if (out === packed) out = packed.slice();
    out[i * TREE_STRIDE + 5] = least;
  }
  return out;
}

/** A tree fitted to one of a set's variants: its size (what it leaves out, `own` its shape's own if it named it), and its placement. */
export function fitToVariant(
  packed: Float32Array,
  i: number,
  species: readonly TreeSpecies[],
  variants: readonly Variant[],
  bySpecies: ReadonlyMap<number, readonly number[]>,
  named: number | undefined,
  stand: Stand,
  options: VariantOptions,
  single = false,
  footMode = false,
): Placement {
  const s = Math.min(species.length - 1, Math.max(0, Math.round(packed[i * TREE_STRIDE + 3])));
  const sp = species[s];
  const shape = named !== undefined && variants[named]?.species === s ? named : undefined;
  const size = sizeOf(packed, i, shape === undefined ? sp : variants[shape].size);
  const among = shape === undefined ? onItsSlope(variants, bySpecies.get(s) ?? variants.map((_, k) => k), stand) : [shape];
  const grownOpen = among.every((v) => variants[v].standing === "open"), sloping = among.some((v) => slopeOf(variants[v].stand));
  const turned = facingIn(grownOpen, sloping, stand);
  return placeTree(
    packed, i, sp, stand, options,
    (seed) => {
      const v = shape ?? nearestVariant(variants, among, size.height, seed);
      return [v, sp.architecture === "palm" && variants[v] ? palmFitted(size, variants[v].size, single, sp, footMode) : size];
    },
    turned,
  );
}

/**
 * The plan of a set made of these shapes (`TreesOptions.shapes`), every one of them, whatever its trees: each tree
 * the one it names (`named`, by tree), else the nearest in height of its species (`nearestVariant`). A species with
 * trees and no shape here is given one, of its own size, after the rest.
 */
export function planShapes(
  packed: Float32Array,
  species: readonly TreeSpecies[],
  shapes: readonly Variant[],
  options: VariantOptions,
  named: (i: number) => number | undefined,
  stands?: readonly (Partial<Stand> | null | undefined)[],
  singleStems?: ArrayLike<boolean | number>,
  footMode = false,
  workedStands?: readonly Stand[],
): Plan {
  const count = Math.floor(packed.length / TREE_STRIDE);
  const variants: Variant[] = shapes.map((v) => ({ ...v, trees: 0 }));
  const has = new Set(variants.map((v) => v.species));
  for (let i = 0; i < count; i++) {
    const s = Math.min(species.length - 1, Math.max(0, Math.round(packed[i * TREE_STRIDE + 3])));
    if (has.has(s)) continue;
    has.add(s);
    variants.push(variantOfShape({ species: s }, species));
  }
  const bySpecies = variantsBySpecies(variants);
  const placements = Array.from({ length: count }, (_, i) => {
    const stand = standOver(workedStands ? workedStands[i] : { ...OPEN_STAND }, stands?.[i]);
    const p = fitToVariant(packed, i, species, variants, bySpecies, named(i), stand, options, Boolean(singleStems?.[i]), footMode);
    variants[p.variant].trees++;
    return p;
  });
  return { variants, placements };
}

/** A shape as a variant to grow. */
export function variantOfShape(shape: TreeShape, species: readonly TreeSpecies[]): Variant {
  const sp = species[shape.species];
  if (!sp) throw new Error(`webgpu-trees: a shape of species ${shape.species}, of ${species.length}`);
  const shaped = sp.architecture === "broadleaf" || sp.architecture === "conifer";
  const stand = shaped && shape.stand ? { ...standOver({ ...OPEN_STAND }, shape.stand), openX: 1, openZ: 0 } : { ...OPEN_STAND };
  const standing = standingOf(stand), slope = sp.architecture === "palm" ? undefined : slopeOf(shape.stand);
  const ground = slope ? { slopeX: slope[0], slopeZ: slope[1] } : {};
  return {
    species: shape.species,
    size: resolveInstanceSize(shape, sp),
    seed: (shape.seed ?? shape.species * 7919 + 17) >>> 0,
    trees: 0,
    standing,
    stand: { ...(standing === "open" ? OPEN_STAND : withoutSlope(stand)), ...ground },
    ...(sp.architecture === "palm" && shape.pruning && shape.pruning !== sp.pruning ? { pruning: shape.pruning } : {}),
  };
}

/**
 * What to grow for these trees, and how each is fitted to what is grown. Each tree's stand is worked out
 * from its neighbours (stand.ts) unless `options.stands` is off; `stands` (by tree) sets any part of it.
 */
export function planVariants(
  packed: Float32Array,
  species: readonly TreeSpecies[],
  options: VariantOptions = DEFAULT_VARIANT_OPTIONS,
  stands?: readonly (Partial<Stand> | null | undefined)[],
  prunings?: readonly (Pruning | null | undefined)[],
  singleStems?: ArrayLike<boolean | number>,
  stemCounts?: ArrayLike<number>,
  workedStands?: readonly Stand[],
): Plan {
  const count = Math.floor(packed.length / TREE_STRIDE);
  // (The shapes there are to be, each with what its variants are but their seeds; and each tree's.)
  const made: { species: number; shape: PlannedShape; standing: Standing; seed(k: number, seeds: number): number; rest: Partial<Variant> }[] = [];
  const planned: PlannedTree[] = new Array(count);
  const kinds = new Map<string, number>();
  const useFootStems = stemCounts !== undefined;
  // (By species, a palm's pruning, whether the tree has a single-stem stump collider, and optional foot stem count.)
  const bySpecies = new Map<string, { s: number; pruning?: Pruning; single: boolean; stemCount?: number; members: number[] }>();
  const speciesOf = (i: number) => Math.min(species.length - 1, Math.max(0, Math.round(packed[i * TREE_STRIDE + 3])));
  for (let i = 0; i < count; i++) {
    const s = speciesOf(i);
    const own = species[s].architecture === "palm" ? (prunings?.[i] ?? undefined) : undefined;
    const pruning = own && own !== species[s].pruning ? own : undefined;
    const single = Boolean(singleStems?.[i]) && species[s].architecture !== "shrub";
    const stemCount = useFootStems && stemCounts[i] > 0 ? Math.max(1, Math.round(stemCounts[i])) : undefined;
    const key = useFootStems ? `${s}|${pruning ?? ""}|${single ? 1 : 0}|${stemCount}` : `${s}|${pruning ?? ""}|${single ? 1 : 0}`;
    let g = bySpecies.get(key);
    if (!g) bySpecies.set(key, (g = { s, pruning, single, stemCount, members: [] }));
    g.members.push(i);
  }
  const allSizes: TreeSize[] = Array.from({ length: count }, (_, i) => sizeOf(packed, i, species[speciesOf(i)]));
  // Where each tree stands, from its neighbours; then whatever the host says of it.
  let worked = workedStands ?? null;
  if (!worked && options.stands !== false) {
    const xs = new Float64Array(count);
    const zs = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      xs[i] = packed[i * TREE_STRIDE];
      zs[i] = packed[i * TREE_STRIDE + 2];
    }
    worked = standsOf(xs, zs, allSizes);
  }
  const standOf = (i: number): Stand => standOver(worked ? worked[i] : { ...OPEN_STAND }, stands?.[i]);
  const stretch = Math.max(1.01, options.stretch ?? FIT_STRETCH);
  const mostShapes = options.mostShapes ?? MOST_SHAPES;
  for (const { s, pruning, single, stemCount, members } of [...bySpecies.values()].sort(
    (a, b) => a.s - b.s || (a.pruning ?? "").localeCompare(b.pruning ?? "") || Number(a.single) - Number(b.single) || (a.stemCount ?? 0) - (b.stemCount ?? 0),
  )) {
    const sp = species[s];
    // (A shrub or a palm is grown as it stands in the open wherever it is: it is not shaped by a wood.)
    const shaped = options.stands !== false && (sp.architecture === "broadleaf" || sp.architecture === "conifer");
    const ownStand = members.map(standOf);
    const classOf = ownStand.map((st) => (shaped ? standingOf(st) : "open"));
    const steepOf = ownStand.map((st) => (sp.architecture === "palm" ? 0 : slopeClassOf(st)));
    STANDINGS.flatMap((of) => [0, 1, 2].map((steep) => ({ ...of, steep }))).forEach(({ standing, shapes: shapesOf, steep }, at) => {
      // (One grown for a slope is the same tree as on level ground, by its seed.)
      const which = Math.floor(at / 3);
      const inClass = members.filter((_, j) => classOf[j] === standing && steepOf[j] === steep);
      if (inClass.length === 0) return;
      const stOf = ownStand.filter((_, j) => classOf[j] === standing && steepOf[j] === steep);
      const sizes = inClass.map((i) => allSizes[i]);
      const aspectLog = Math.log(stretch);
      const wholeLog = WHOLE_STRETCH * aspectLog;
      const trunkLog = TRUNK_STRETCH * aspectLog;
      const shapes = sizes.map((z, j) => {
        const f = featuresOf(z);
        const out = [f[0] / aspectLog, f[1] / wholeLog, f[2] / trunkLog];
        if (standing !== "open") out.push(stOf[j].enclosure / ENCLOSURE_SPREAD);
        return out;
      });
      const fewest = shapesOf(options.shapes);
      const { centres: scaled, of } = sp.architecture === "palm" ? palmGroups(sizes.map((z) => z.height), shapes, fewest) : coveringGroups(shapes, fewest, Math.max(fewest, mostShapes));
      const centres = scaled.map((c) => sizeOfFeatures([c[0] * aspectLog, c[1] * wholeLog, c[2] * trunkLog]));
      const first = made.length;
      // (Trees that stand on feet of their own keep to their way of standing: the feet are turned as it is.)
      const group = `${s}|${pruning ?? ""}|${single}|${stemCount}|${stemCount === undefined ? "" : standing}`, kind = kinds.get(group) ?? kinds.set(group, kinds.size).get(group)!;
      for (let c = 0; c < centres.length; c++) {
        const inShape = sizes.filter((_, j) => of[j] === c);
        const { height, crownRadius, crownBase } = centres[c];
        const trunkShare = median(inShape.map((z) => z.trunkRadius / z.height)) || sp.trunkRadius / sp.height;
        const st = stOf.filter((_, j) => of[j] === c);
        const mean = (f: (x: Stand) => number) => st.reduce((sum, x) => sum + f(x), 0) / Math.max(1, st.length);
        const stand: Stand = standing === "open" ? { ...OPEN_STAND } : { enclosure: mean((x) => x.enclosure), lopsided: mean((x) => x.lopsided), openX: 1, openZ: 0, canopy: mean((x) => x.canopy), gap: mean((x) => x.gap) };
        if (steep) {
          // (Its way down is along +x, and its open side where its trees' is from there; `resolvePlacementTransform` turns them so.)
          const fall = (x: Stand) => Math.hypot(x.slopeX!, x.slopeZ!);
          [stand.slopeX, stand.slopeZ] = [-mean((x) => Math.hypot(...slopeOf(x)!)), 0];
          if (standing !== "open") {
            const ahead = mean((x) => (-x.lopsided * (x.openX * x.slopeX! + x.openZ * x.slopeZ!)) / fall(x)), across = mean((x) => (x.lopsided * Math.abs(x.openX * x.slopeZ! - x.openZ * x.slopeX!)) / fall(x));
            const lopsided = Math.hypot(ahead, across);
            if (lopsided > 1e-6) [stand.lopsided, stand.openX, stand.openZ] = [lopsided, ahead / lopsided, across / lopsided];
          }
        }
        const varied = !single && (stemCount === undefined || stemCount === 1) && formsVary(sp);
        const nominal = varied ? Math.max(options.seeds, FORM_SEEDS) : options.seeds;
        const shared = Math.max(1, Math.ceil((fewest * nominal) / centres.length));
        const seeds = Math.max(1, Math.min(nominal, shared, Math.ceil(inShape.length / (varied ? FORM_TREES : SEED_TREES))));
        made.push({
          species: s,
          shape: { kind, size: { height, crownRadius, crownBase, trunkRadius: trunkShare * height }, fit: scaled[c], stand, seeds, alone: sp.architecture === "palm" },
          standing,
          seed: (k, seeds) => {
            const base = (s * 7919 + (c + 16 * which) * 104729 + k * 1299709 + 17 + Math.imul(Math.round(options.seed ?? 0), 0x2545f491)) >>> 0;
            return varied ? spreadSeed(base, k, seeds, c, centres.length) : base;
          },
          rest: { ...(pruning ? { pruning } : {}), ...(single ? { singleStem: true } : {}), ...(stemCount !== undefined ? { stemCount } : {}) },
        });
      }
      inClass.forEach((i, j) => (planned[i] = { shape: first + of[j], size: sizes[j], fit: shapes[j], stand: stOf[j], inside: standing === "interior", x: packed[i * TREE_STRIDE], z: packed[i * TREE_STRIDE + 2], own: hash01(seedIn(packed, i), 1) }));
    });
  }
  const most = options.mostVariants;
  const kept = most !== undefined && made.reduce((sum, { shape }) => sum + shape.seeds, 0) > most ? fewerShapes(made.map(({ shape }) => shape), planned, most) : undefined;
  const variants: Variant[] = [];
  const seedsOf = kept?.seeds ?? made.map(({ shape }) => shape.seeds);
  const firstOf = made.map(({ species, shape, standing, seed, rest }, m) => {
    const first = variants.length;
    for (let k = 0; k < seedsOf[m]; k++) variants.push({ species, size: { ...shape.size }, seed: seed(k, seedsOf[m]), trees: 0, standing, stand: shape.stand, ...rest });
    return first;
  });
  const placements = planned.map(({ shape: own, size, stand }, i) => {
    const m = kept ? kept.shape[i] : own, s = speciesOf(i), sp = species[s];
    const facing = m === own ? stand : facingIn(made[m].standing === "open", slopeOf(made[m].shape.stand) !== undefined, stand);
    return placeTree(packed, i, sp, stand, options, (seed) => {
      const v = firstOf[m] + (kept ? kept.seed[i] : Math.floor(hash01(seed, 1) * seedsOf[m]));
      variants[v].trees++;
      return [v, sp.architecture === "palm" ? palmFitted(size, variants[v].size, Boolean(singleStems?.[i]), sp, useFootStems) : size];
    }, facing);
  });
  return { variants, placements };
}

/**
 * Where a point of a variant (its own frame, metres from its foot) is on a tree fitted from it, in that
 * tree's frame before it is turned and leant: what the shaders do to every vertex (engine.ts, `fitOf`).
 */
export function fitPoint(grownSize: TreeSize, size: TreeSize, mirror: number, p: [number, number, number]): [number, number, number] {
  const across = size.crownRadius / grownSize.crownRadius;
  const trunkUp = size.crownBase / Math.max(grownSize.crownBase, 0.01);
  const crownUp = (size.height - size.crownBase) / Math.max(grownSize.height - grownSize.crownBase, 0.01);
  const y = p[1] < grownSize.crownBase ? p[1] * trunkUp : size.crownBase + (p[1] - grownSize.crownBase) * crownUp;
  return [p[0] * mirror * across, y, p[2] * across];
}
