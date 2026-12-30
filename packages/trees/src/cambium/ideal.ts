// A grown tree made ideal: its crown drawn into a clean outline and gathered into leaf masses, each lit as one form.
// For games and pictures that want the specimen a painter would draw. Off unless asked for (`CambiumGrowthOptions.ideal`).
import { Random, hashSeed } from "../random.ts";
import type { GrownTree, Skeleton, TwigInstances } from "../tree.ts";
import { type Slope } from "../stand.ts";
import { type CambiumDna, hasBroadShoots } from "./dna.ts";
import { closest, Near } from "./ramify.ts";
import { riseAt } from "./slope.ts";

/** A mass of leaves: a flattened ball, `r` wide, `h` high from its middle and `b` deep below it. One of a whorl's plate knows how high on the stem that whorl is (`whorl`). */
interface Mass { x: number; y: number; z: number; r: number; h: number; b: number; whorl?: number }
type Vec = [number, number, number];

/** How one kind of crown is made ideal. */
interface Recipe {
  /** The width asked for (m): the outline goes no wider. For a trunk that leans and forks low, whose dome stands over its crown and not its foot (over its foot it came out a quarter too wide), and for a cone with limbs between its whorls. */
  widest?: number;
  /** How far the crown's outline is drawn to the ideal dome's, 0..1. */
  dome: number;
  /** The dome's roundness: the power of its superellipse (2 an ellipse, more a fuller shoulder). */
  round: number;
  /** Masses in rings over the dome, times the usual count. */
  masses: number;
  /** Its strands fall from billows on the dome, those at its foot to a hem. */
  hung: boolean;
  /** Drawn to a cone round its own stem, its masses boughs in tiers. */
  spire: boolean;
  /** The tiers of its cone are the plates on its own whorls, air and open stem between them. */
  whorled?: boolean;
  /** Its masses are flat pads over an umbrella, each over wood of the tree's own. */
  pads: boolean;
  /** Its masses are the clumps its own leaves stand in, each on the limbs that bear them (`limbMasses`). */
  borne: boolean;
  /** How far its masses stand apart, times what closes the crown; over 1 there is sky between them. */
  apart: number;
  /** A mass's height, beside a full ball's. */
  flat: number;
  /** How uneven a mass's face is, 0 smooth. */
  rough: number;
  /** How closely a mass's face is covered with sprays. */
  fill: number;
  /** How far its new sprays are turned up (a pine's shoots stand) or down (a willow's nod), 0 not at all. */
  rise: number;
}

const DOME: Recipe = { dome: 1, round: 2.05, masses: 1.35, hung: false, spire: false, pads: false, borne: false, apart: 1, flat: 0.82, rough: 1, fill: 1, rise: 0 };
/** An old pine's flat pads, with sky between them. The dome's recipe made a round broadleaf of it. */
const PADS: Recipe = { dome: 0.7, round: 2.15, masses: 1, hung: false, spire: false, pads: true, borne: false, apart: 1.5, flat: 0.8, rough: 0.35, fill: 1.9, rise: 0.45 };

/** A spruce's cone, its boughs in tiers with a dark line between them. */
const SPIRE: Recipe = { dome: 1, round: 2, masses: 1, hung: false, spire: true, pads: false, borne: false, apart: 1, flat: 1, rough: 0.5, fill: 0.8, rise: -0.12 };

/** A pine's cone (a white, a Corsican or a Canary Island pine's): few stout limbs in true whorls, a plate of leaves on each whorl. */
const WHORLED: Recipe = { ...SPIRE, whorled: true, fill: 1.35 };

/** A weeping willow's or a birch's fountain. */
const HUNG: Recipe = { dome: 0.9, round: 2, masses: 0.55, hung: true, spire: false, pads: false, borne: false, apart: 1, flat: 1, rough: 0, fill: 1, rise: 0 };

/** A white or a crack willow's billows, its long-leaved shoots nodding out of them. */
const NODDING: Recipe = { ...DOME, masses: 0.8, flat: 0.95, rough: 0.35, fill: 1.5, rise: -0.3 };
/** A gum's round clouds of hanging leaves at the ends of its bare limbs, with sky between them. */
const CLOUDS: Recipe = { ...DOME, masses: 1.1, apart: 1.45, flat: 1.05, rough: 0.35, fill: 2, rise: -0.45 };

/**
 * A broad crown whose boughs keep well apart (a madrone's, a bigleaf maple's): each carries its own leaves in full round
 * clumps, sky and limbs seen between them. Of masses set evenly over the dome, wherever the limbs were, a third of its
 * leaves lay outside and went, and most new ones hung on wires.
 */
const AIRY: Recipe = { ...DOME, borne: true, dome: 0.7, masses: 1, apart: 1.35, flat: 1, rough: 0.6, fill: 1.3, rise: 0.1 };
/** `boughShyness` from which a broad crown is drawn airy. No closed-crowned kind comes near it (a plane's is 0.88). */
const APART = 0.93;
/**
 * A crown at least so deep, over its width, is drawn closed even if its kind's is airy, its boughs no further apart than
 * CLOSED. Drawn airy, all its limbs stood in one steep sheaf with their clumps at the ends: a tuft over a gap on the
 * maple's, a skirt and a top with bare wood between them on the madrone's.
 */
const DEEP = 0.8, CLOSED = 0.88;

/** The recipe a tree's own form asks for. None for the forms none was drawn for: columns, palms, shrubs, leaves that hang on limbs that do not. */
export function idealRecipe(dna: CambiumDna): Recipe | undefined {
  if (dna.isMonocotPalm || dna.basalStems > 1) return undefined;
  // (A gum's limbs rise close to its stem, as a column's do; its leaves hang all the same.)
  if (dna.twigForm === "pendulous-lance" && dna.leafDroop > 0.7 && dna.curtainLength < 0.6) return CLOUDS;
  if ((dna.appressedHabit ?? 0) > 0) return undefined;
  if ((dna.crownEnvelope ?? 0) > 0) return dna.twigForm === "pine-tuft" ? WHORLED : SPIRE;
  if (dna.curtainOrder <= 4 && dna.curtainLength > 0.6) return HUNG;
  if (dna.twigForm === "pine-tuft") return PADS;
  if (dna.twigForm === "pendulous-lance") return NODDING;
  return hasBroadShoots(dna) ? ((dna.boughShyness ?? 0) >= APART ? AIRY : DOME) : undefined;
}

/** The genes that change with the size a tree is asked for before it is drawn to its ideal: an airy crown's, where it is deep for its width. */
export function deepCrown(dna: CambiumDna, { height, crownBase, crownRadius }: { height: number; crownBase: number; crownRadius: number }): Partial<CambiumDna> {
  return idealRecipe(dna) === AIRY && height - crownBase >= 2 * DEEP * crownRadius ? { boughShyness: CLOSED } : {};
}

/** `gnarl` above which a broadleaf's limbs are too crooked for an ideal one (an oak's 1, a sweet chestnut's 0.64). A beech's (0.3) are not. */
const CROOKED = 0.6;

/** The genes that change on the way to an ideal tree. A willow's or a gum's: an upright stem. One that weeps only with age (`weepHeight`) is drawn by its genes alone: a straight stem, calm limbs of even lengths. A crooked broadleaf's: longer, calmer lines, limbs that rise, a clear stem. `k` how far, 0..1. */
export function idealGenes(dna: CambiumDna, k: number): Partial<CambiumDna> {
  const most = (v: number | undefined, goal: number) => (v ?? 0) + (Math.min(v ?? 0, goal) - (v ?? 0)) * k, r = idealRecipe(dna);
  // (A dome stands over its stem: a willow's lean left one side of it to thin wands.)
  if (r === NODDING || r === CLOUDS) return { trunkLeanDeg: most(dna.trunkLeanDeg, 2), woodCrook: most(dna.woodCrook, 0.4) };
  if (dna.weeps !== undefined && !r) return {
    gnarl: most(dna.gnarl, 0.15), woodCrook: most(dna.woodCrook, 0.15), fineBend: most(dna.fineBend, 0.3), stemDrift: most(dna.stemDrift, 0.15),
    boughIrregularity: most(dna.boughIrregularity, 0.1 + 0.3 * Math.min(1, dna.weeps)), branchAngleSpread: most(dna.branchAngleSpread, 5),
  };
  if (dna.gnarl <= CROOKED || r !== DOME) return {};
  const least = (v: number | undefined, goal: number) => (v ?? 0) + (Math.max(v ?? 0, goal) - (v ?? 0)) * k;
  return {
    gnarl: most(dna.gnarl, 0.45),
    woodCrook: most(dna.woodCrook, 0.6),
    fineBend: most(dna.fineBend, 0.35),
    stemDrift: most(dna.stemDrift, 0.05),
    forkFlow: least(dna.forkFlow, 0.8),
    forkAsymmetry: most(dna.forkAsymmetry, 0.4),
    leaderSuccession: most(dna.leaderSuccession, 0.5),
    crownLobing: least(dna.crownLobing, 0.8),
    boughCoordination: least(dna.boughCoordination, 0.8),
    clearStemFraction: least(dna.clearStemFraction, 0.17),
    lowerLimbAngleDeg: most(dna.lowerLimbAngleDeg, 68),
    branchAngleDeg: most(dna.branchAngleDeg, 46),
    scaffoldSweep: most(dna.scaffoldSweep, 0.45),
    // (Its bends long, and its crown full: a mass needs wood under it.)
    bendScale: least(dna.bendScale, 0.4),
    foliageDensity: least(dna.foliageDensity, 2.4),
    foliageLobeDensity: least(dna.foliageLobeDensity, 0.6),
    secondaryBranching: least(dna.secondaryBranching, 1),
    innerShootReduction: most(dna.innerShootReduction, 0),
    ...(dna.scaffoldPlanForks ? { scaffoldPlanForks: Math.round(dna.scaffoldPlanForks * (1 + 0.69 * k)) } : {}),
  };
}

/** How far a limb may stand out past the mean outline of its crown, the least it is drawn in to, the slices and bearings that is measured in, and the most the crown is widened again for it. */
const OUT_MOST = 1.12, DRAWN_LEAST = 0.65, SLICES = 6, BEARINGS = 8, WIDENED_MOST = 1.25;

/**
 * Where the wood of a crown that is not drawn anew goes when its outline is tidied: each limb that stands out past what the
 * crown is on the mean at that height is drawn in toward the stem, whole, as far as that, and then all limbs are let out
 * alike until the leaves reach as far as they did. Gives how far each node moves sideways (x and z), `k` of the way.
 */
export function drawIn(sk: Skeleton, tw: TwigInstances, k: number): { x: Float32Array; z: Float32Array } {
  const x = new Float32Array(sk.count), z = new Float32Array(sk.count), limb = new Int32Array(sk.count).fill(-1);
  for (let i = 1; i < sk.count; i++) if (sk.order[i] && sk.parent[i] >= 0) limb[i] = sk.order[sk.parent[i]] ? limb[sk.parent[i]] : i;
  let low = Infinity, high = -Infinity;
  for (let j = 0; j < tw.count; j++) { low = Math.min(low, tw.y[j]); high = Math.max(high, tw.y[j]); }
  const step = Math.max(0.1, high - low) / SLICES, slice = (j: number): number => clamp(Math.floor((tw.y[j] - low) / step), 0, SLICES - 1);
  const out = new Float64Array(tw.count);
  /** The farthest a spray ends in each slice and bearing, with the wood where it is moved to. */
  const reach = (slices: boolean): Float64Array => {
    const far = new Float64Array(slices ? SLICES * BEARINGS : 16), round = slices ? BEARINGS : 16;
    for (let j = 0; j < tw.count; j++) {
      const n = tw.nodeIndex[j], u = tw.x[j] + x[n] + tw.dx[j] * tw.scale[j], w = tw.z[j] + z[n] + tw.dz[j] * tw.scale[j];
      const at = (slices ? slice(j) * BEARINGS : 0) + (Math.floor((Math.atan2(w, u) / (2 * Math.PI) + 1) * round) % round);
      out[j] = Math.hypot(u, w);
      far[at] = Math.max(far[at], out[j]);
    }
    return far;
  };
  const whole = (): number => reach(false).reduce((a, b) => a + b, 0) / 16, was = whole(), far = reach(true);
  const wide = Array.from({ length: SLICES }, (_, s) => {
    const met = far.subarray(s * BEARINGS, (s + 1) * BEARINGS).filter((v) => v > 0);
    return met.reduce((a, b) => a + b, 0) / Math.max(1, met.length);
  });
  const past = new Map<number, number>();
  for (let j = 0; j < tw.count; j++) {
    const l = limb[tw.nodeIndex[j]];
    if (l >= 0) past.set(l, Math.max(past.get(l) ?? 0, out[j] / Math.max(0.1, OUT_MOST * wide[slice(j)])));
  }
  const move = (all: number): void => {
    for (let i = 1; i < sk.count; i++) {
      if (limb[i] < 0) continue;
      const foot = sk.parent[limb[i]], by = (all * clamp(1 / Math.max(0.1, past.get(limb[i]) ?? 0), DRAWN_LEAST, 1) - 1) * k;
      x[i] = (sk.x[i] - sk.x[foot]) * by;
      z[i] = (sk.z[i] - sk.z[foot]) * by;
    }
  };
  let all = 1;
  for (let pass = 0; pass < 3; pass++) {
    move(all);
    all = clamp((all * was) / Math.max(0.05, whole()), 1, WIDENED_MOST);
  }
  move(all);
  return { x, z };
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** The four quarters `TwigInstances.sunVis4` keeps the sun for, unit length near enough. */
const SUNS: readonly Vec[] = [[-0.55, 0.62, 0.55], [-0.55, 0.62, -0.55], [0.55, 0.62, -0.55], [0.55, 0.62, 0.55]];
/** Bearings and heights the crown's own outline is measured in. */
const AROUND = 48, UP = 24;

/** As deep below its middle as it is high above it. */
const even = (h: number) => ({ h, b: h });

/** How far out a mass a point is: 1 on its face. */
const outOf = (m: Mass, x: number, y: number, z: number) => Math.hypot((x - m.x) / m.r, (y - m.y) / (y < m.y ? m.b : m.h), (z - m.z) / m.r);

/** Which way a mass faces at a point. */
function facing(m: Mass, x: number, y: number, z: number): Vec {
  const high = y < m.y ? m.b : m.h, a = (x - m.x) / (m.r * m.r), b = (y - m.y) / (high * high), c = (z - m.z) / (m.r * m.r), d = Math.hypot(a, b, c) || 1;
  return [a / d, b / d, c / d];
}

function nearestMass(masses: readonly Mass[], x: number, y: number, z: number): [number, number] {
  let best = 0, least = Infinity, most = Infinity;
  for (let i = 0; i < masses.length; i++) {
    const m = masses[i], a = (x - m.x) / m.r, b = (y - m.y) / (y < m.y ? m.b : m.h), c = (z - m.z) / m.r;
    // (Its square first, with room for rounding: the root is only taken of what may be nearer.)
    if (a * a + b * b + c * c > most) continue;
    const v = Math.hypot(a, b, c);
    if (v < least) { least = v; best = i; most = v * v * (1 + 1e-12); }
  }
  return [best, least];
}

/** What of the light from one way comes to a point through the other masses, 1 all of it. */
function through(masses: readonly Mass[], own: number, x: number, y: number, z: number, d: Vec): number {
  let thick = 0;
  for (let i = 0; i < masses.length; i++) {
    if (i === own) continue;
    const m = masses[i], high = 0.5 * (m.h + m.b), my = m.y + 0.5 * (m.h - m.b);
    const ox = (x - m.x) / m.r, oy = (y - my) / high, oz = (z - m.z) / m.r, vx = d[0] / m.r, vy = d[1] / high, vz = d[2] / m.r;
    const a = vx * vx + vy * vy + vz * vz, b = ox * vx + oy * vy + oz * vz, c = ox * ox + oy * oy + oz * oz - 1, disc = b * b - a * c;
    if (disc <= 0) continue;
    const root = Math.sqrt(disc);
    thick += Math.max(0, (root - b) / a - Math.max(0, (-root - b) / a));
  }
  return Math.exp(-0.95 * thick);
}

/** Points by the cube they are in, to look round one without looking at all. */
class Cubes {
  readonly at = new Map<number, number[]>();
  readonly size: number;
  constructor(size: number) {
    this.size = size;
  }
  key(x: number, y: number, z: number): number {
    const s = this.size;
    return ((Math.floor(x / s) + 512) * 1024 + Math.floor(y / s) + 512) * 1024 + Math.floor(z / s) + 512;
  }
  put(i: number, x: number, y: number, z: number): void {
    const k = this.key(x, y, z), at = this.at.get(k);
    if (at) at.push(i);
    else this.at.set(k, [i]);
  }
  count(x: number, y: number, z: number): number {
    return this.at.get(this.key(x, y, z))?.length ?? 0;
  }
}

/** The outline a crown is drawn to. A place in it is how far out it is, its bearing (0..AROUND) and how far up (0..UP). */
interface Outline {
  cx: number;
  cz: number;
  wide: number;
  mid: number;
  /** How far out the ideal reaches, that far up. */
  ideal(up: number): number;
  bearing(x: number, y: number, z: number): Vec;
  /** The point wood at a height is moved from or toward. */
  from(y: number): Vec;
}

/** Wood moves with its neighbours over this many times its own radius along the limb, but over no less and no more than so far (m). */
const STIFF = 60, STIFF_LEAST = 0.25, STIFF_MOST = 5;

/**
 * Move the wood of a crown, each node by near what `move` asks for it (three numbers a node, m). The stem stays. A limb
 * goes as one piece, over a longer way the thicker it is: what is asked of one node is shared with those before and after
 * it. So a limb swings out from where it leaves the stem, and two places on it that are asked to go apart put no bend in it.
 * What `hangs` asks for nothing, and goes with what it hangs from.
 */
function moveWood(sk: Skeleton, move: Float64Array, hangs: (i: number) => boolean = () => false): void {
  const { count: n, x, y, z, parent, order, radius } = sk, sum = new Float64Array(3 * n), weight = new Float64Array(n), tie = new Float64Array(n);
  // (The least squares of two wishes, to go where asked and as the node before it goes. From the tips in, then from the stem out.)
  for (let i = n - 1; i >= 0; i--) {
    const p = parent[i];
    if (p < 0 || !order[i]) continue;
    const l = Math.max(1e-3, Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p])), b = (tie[i] = clamp(STIFF * radius[i], STIFF_LEAST, STIFF_MOST) ** 2 / l);
    if (!hangs(i)) {
      weight[i] += l;
      for (let c = 0; c < 3; c++) sum[3 * i + c] += l * move[3 * i + c];
    }
    const passed = b / (b + weight[i]);
    weight[p] += passed * weight[i];
    for (let c = 0; c < 3; c++) sum[3 * p + c] += passed * sum[3 * i + c];
  }
  for (let i = 0; i < n; i++) {
    const p = parent[i], stays = p < 0 || !order[i];
    for (let c = 0; c < 3; c++) move[3 * i + c] = stays ? 0 : (sum[3 * i + c] + tie[i] * move[3 * p + c]) / (weight[i] + tie[i]);
    x[i] += move[3 * i];
    y[i] += move[3 * i + 1];
    z[i] += move[3 * i + 2];
  }
}

/** How near the hill the wood of a drawn crown comes (m). */
const HILL_ROOM = 0.35;

/** How far up a cone is widest, a share of its depth: under that it is drawn in. */
const CONE_FOOT = 0.09;

/**
 * What keeps a drawn crown clear of the hill it stands on: a point nearer to it than `spare` is drawn in level toward the
 * crown's middle, the more the nearer, so that what is up the hill is shorter and nothing is cut off along the ground.
 */
function clearOfHill(slope: Slope, line: Outline): (x: number, y: number, z: number, spare: number) => Vec {
  return (x, y, z, spare) => {
    const [ox, , oz] = line.from(y), up = riseAt(slope, x - ox, z - oz);
    if (up <= 0) return [x, y, z];
    const f = up / Math.max(0.05, y - spare - riseAt(slope, ox, oz));
    if (f <= 0.8) return [x, y, z];
    const s = (1 - 0.2 * Math.exp(-(f - 0.8) / 0.2)) / f;
    return [ox + (x - ox) * s, y, oz + (z - oz) * s];
  };
}

/** The masses of a crown on a slope, clear of the hill (`clearOfHill`); one with no room at its height is left out. */
function massesClear(masses: Mass[], slope: Slope, line: Outline): Mass[] {
  const clear = clearOfHill(slope, line), steep = Math.hypot(...slope);
  return masses.flatMap((m) => {
    const spare = 0.2 + 0.9 * Math.hypot(m.r * steep, m.b), [ox, , oz] = line.from(m.y);
    if (m.y - spare - riseAt(slope, ox, oz) < 0.2 * m.r) return riseAt(slope, m.x, m.z) > m.y - spare ? [] : [m];
    const [x, , z] = clear(m.x, m.y, m.z, spare);
    return [{ ...m, x, z }];
  });
}

/** A dome seen from the middle of the crown, at the height its widest part is at. */
function domeOver(t: TwigInstances, height: number, base: number, r: Recipe, slope?: Slope): Outline {
  const n = t.count, mid = base + 0.24 * (height - base);
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += t.x[i]; cz += t.z[i]; }
  const own = r.widest ? 0.8 : 0.35;
  cx *= own / n;
  cz *= own / n;
  if (slope) {
    // (As far down the hill as the crown has grown: that is its shape there, and no chance of one tree's.)
    const down = -riseAt(slope, cx, cz) / (slope[0] ** 2 + slope[1] ** 2);
    if (down > 0) [cx, cz] = [cx - ((1 - own) / own) * down * slope[0], cz - ((1 - own) / own) * down * slope[1]];
  }
  // (A curtain hangs a little inside the billows' faces, and few sprays stand at the very edge of a pad.)
  const wide = Math.min(1.04 * (r.widest ?? Infinity), (r.hung || r.apart > 1 || r === NODDING ? 1.12 : 1) * Float32Array.from({ length: n }, (_, i) => Math.hypot(t.x[i] - cx, t.z[i] - cz)).sort()[Math.floor(0.95 * n)]);
  return {
    cx, cz, wide, mid,
    ideal(up) {
      const a = (up / UP - 0.5) * Math.PI, c = Math.cos(a), s = Math.sin(a), tall = s >= 0 ? height + 0.3 - mid : mid - base + 0.3, p = s >= 0 ? r.round : 2;
      return ((Math.abs(c) / wide) ** p + (Math.abs(s) / tall) ** p) ** (-1 / p);
    },
    bearing(x, y, z) {
      const flat = Math.hypot(x - cx, z - cz);
      return [Math.hypot(flat, y - mid), ((Math.atan2(z - cz, x - cx) / (2 * Math.PI) + 1) % 1) * AROUND, (Math.atan2(y - mid, flat) / Math.PI + 0.5) * UP];
    },
    from: () => [cx, mid, cz],
  };
}

/**
 * A cone round the stem, wherever it leans, a little drawn in at its foot. As wide as the tree's own boughs reach, and no
 * wider than `widest`: a crown that is full half way up has boughs there that a cone reaches only from a wider foot.
 */
function coneRoundStem(sk: Skeleton, t: TwigInstances, height: number, base: number, widest = Infinity): Outline {
  const stem: Vec[] = [];
  for (let i = 0; i < sk.count; i++) if (!sk.order[i]) stem.push([sk.x[i], sk.y[i], sk.z[i]]);
  stem.sort((a, b) => a[1] - b[1]);
  const from = (y: number): Vec => {
    let i = 1;
    while (i < stem.length - 1 && stem[i][1] < y) i++;
    const a = stem[i - 1], b = stem[i], f = clamp((y - a[1]) / Math.max(1e-6, b[1] - a[1]), 0, 1);
    return [a[0] + (b[0] - a[0]) * f, y, a[2] + (b[2] - a[2]) * f];
  };
  const shape = (up: number) => { const f = clamp(up / UP, 0, 1); return Math.max(0.03, (1 - f) ** 0.92 * (0.8 + 0.2 * smooth(0, CONE_FOOT, f))); };
  const line: Outline = {
    cx: 0, cz: 0, wide: 1, mid: base, from,
    ideal: (up) => line.wide * shape(up),
    bearing(x, y, z) {
      const [ox, , oz] = from(y);
      return [Math.hypot(x - ox, z - oz), ((Math.atan2(z - oz, x - ox) / (2 * Math.PI) + 1) % 1) * AROUND, clamp((y - base) / (height - base), 0, 1) * UP];
    },
  };
  const at: number[][] = Array.from({ length: UP }, () => []);
  for (let i = 0; i < t.count; i++) {
    const e = 0.6 * t.scale[i], [d, , up] = line.bearing(t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
    at[Math.min(UP - 1, Math.floor(up))].push(d);
  }
  const reach = at.flatMap((d, up) => (d.length > 5 && up < 0.8 * UP ? [d.sort((a, b) => a - b)[Math.floor(0.93 * d.length)] / shape(up + 0.5)] : [])).sort((a, b) => a - b);
  line.wide = Math.min(reach[reach.length >> 1] ?? 1, widest / shape(CONE_FOOT * UP));
  return line;
}

/**
 * Draw a grown crown to its ideal, `k` of the way (0..1). Wood and sprays move together: the wood is moved in place, and
 * gets fine branches of its own out to the masses' faces where it had none, each spray standing on a node. Gives the
 * new sprays, and for each new node the old one it grew from (its state and light are that one's). Trunk (order 0) and
 * the size asked for are left alone. On a `slope` the crown keeps clear of the hill.
 */
export function idealizeCrown(sk: Skeleton, t: TwigInstances, height: number, base: number, seed: number, r: Recipe, k: number, slope?: Slope): { twigs: TwigInstances; from: number[] } {
  const n = t.count, rng = new Random(hashSeed(seed) ^ 0x1dea1), median = Float32Array.from(t.scale).sort()[n >> 1];
  if (r.hung) return idealizeCurtain(sk, t, height, base, rng, r, k, slope);
  const open = r.apart > 1, line = r.spire ? coneRoundStem(sk, t, height, base, r.widest) : domeOver(t, height, base, r, slope), clear = slope && clearOfHill(slope, line);
  const { cx, cz, wide, mid, ideal, bearing } = line;

  // The kinks of its growing come out of the limbs first: drawn to an outline, a short bend becomes a hook.
  if (!open && !r.spire) drawTaut(sk, t, CALM * (height - base), k, true);
  // Its own outline: how far its sprays reach each way, smoothed.
  const bins: number[][] = Array.from({ length: AROUND * UP }, () => []);
  for (let i = 0; i < n; i++) {
    const e = 0.6 * t.scale[i], [d, a, b] = bearing(t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
    bins[(Math.floor(a) % AROUND) + AROUND * Math.min(UP - 1, Math.floor(b))].push(d);
  }
  let reach = new Float64Array(AROUND * UP), weight = new Float64Array(AROUND * UP);
  bins.forEach((b, i) => {
    if (b.length < 3) return;
    b.sort((p, q) => p - q);
    reach[i] = b[Math.floor(0.92 * (b.length - 1))];
    weight[i] = Math.min(20, b.length);
  });
  for (let pass = 0; pass < 6; pass++) {
    const r2 = new Float64Array(AROUND * UP), w2 = new Float64Array(AROUND * UP);
    for (let e = 0; e < UP; e++) for (let a = 0; a < AROUND; a++) {
      let sum = 0, w = 0;
      for (let de = -1; de <= 1; de++) for (let da = -1; da <= 1; da++) {
        if (e + de < 0 || e + de >= UP) continue;
        const j = ((a + da + AROUND) % AROUND) + AROUND * (e + de), g = weight[j] * (de || da ? 0.6 : 1);
        sum += reach[j] * g;
        w += g;
      }
      r2[a + AROUND * e] = w ? sum / w : 0;
      w2[a + AROUND * e] = w / 5;
    }
    [reach, weight] = [r2, w2];
  }
  const own = (a: number, b: number): number => {
    const a0 = Math.floor(a), e0 = clamp(Math.floor(b - 0.5), 0, UP - 2), fa = a - a0, fe = clamp(b - 0.5 - e0, 0, 1);
    const g = (p: number, q: number) => reach[(p % AROUND) + AROUND * q];
    return (g(a0, e0) * (1 - fa) + g(a0 + 1, e0) * fa) * (1 - fe) + (g(a0, e0 + 1) * (1 - fa) + g(a0 + 1, e0 + 1) * fa) * fe;
  };

  // The wood drawn to the ideal outline, more the farther out it is; a spray keeps its place on its wood.
  const off = Array.from({ length: n }, (_, i): Vec => { const j = t.nodeIndex[i]; return [t.x[i] - sk.x[j], t.y[i] - sk.y[j], t.z[i] - sk.z[j]]; });
  const move = new Float64Array(3 * sk.count);
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i]) continue;
    const x = sk.x[i], y = sk.y[i], z = sk.z[i], [d, a, b] = bearing(x, y, z), now = own(a, b);
    if (now < 0.5 || d < 1e-3) continue;
    const f = d / now, far = f <= 0.92 ? f : 0.92 + 0.12 * (1 - Math.exp(-(f - 0.92) / 0.12));
    // (Where the crown hardly reaches a way at all, the wood there is not thrown out while its neighbour stays.)
    const w = k * r.dome * smooth(0.25, 0.95, f) * smooth(0.5, 1.5, now) * (r.spire ? 1 : Math.max(smooth(0.08 * wide, 0.3 * wide, Math.hypot(x - cx, z - cz)), smooth(0.3, 0.8, (y - mid) / (height - mid))));
    const s = 1 + w * ((far * ideal(b)) / d - 1), [ox, oy, oz] = line.from(y);
    const px = ox + (x - ox) * s, py = oy + (y - oy) * s, pz = oz + (z - oz) * s, [tx, , tz] = clear ? clear(px, py, pz, HILL_ROOM) : [px, py, pz];
    move.set([tx - x, py - y, tz - z], 3 * i);
  }
  moveWood(sk, move);
  if (r.whorled) liftLimbs(sk, line, height, base, k, rng);
  for (let i = 0; i < n; i++) { const j = t.nodeIndex[i]; t.x[i] = sk.x[j] + off[i][0]; t.y[i] = sk.y[j] + off[i][1]; t.z[i] = sk.z[j] + off[i][2]; }

  let masses = r.whorled ? plateMasses(sk, line, height, base, median, rng) : r.spire ? tierMasses(line, height, base, median, rng) : r.borne ? limbMasses(t, line, height, base, r, rng) : r.pads ? padMasses(t, wide, cx, cz, base, height, r, rng) : domeMasses((up) => ideal((up / Math.PI + 0.5) * UP), wide, cx, mid, cz, median, r, rng);
  if (slope) masses = massesClear(masses, slope, line);
  const outer = (i: number) => { const [d, , b] = bearing(sk.x[i], sk.y[i], sk.z[i]); return d / ideal(b); };
  if (!open && !r.spire) {
    // Wood left bare at the crown's edge gets a mass of its own.
    const size = 0.135 * wide, edge: number[] = [];
    for (let i = 0; i < sk.count; i++) if (sk.order[i] && sk.radius[i] < 0.06 && sk.y[i] > base + 0.5 && outer(i) > 0.68) edge.push(i);
    for (let round = 0; round < 16; round++) {
      const bare = edge.filter((i) => nearestMass(masses, sk.x[i], sk.y[i], sk.z[i])[1] > 1.02);
      let best = -1, most = 3;
      for (let c = 0; c < bare.length; c += Math.max(1, Math.floor(bare.length / 160))) {
        const i = bare[c];
        let near = 0;
        for (const j of bare) if (Math.hypot(sk.x[j] - sk.x[i], (sk.y[j] - sk.y[i]) / 0.7, sk.z[j] - sk.z[i]) < size) near++;
        if (near > most) [most, best] = [near, i];
      }
      if (best < 0) break;
      masses.push({ x: cx + (sk.x[best] - cx) * 0.96, y: mid + (sk.y[best] - mid) * 0.96, z: cz + (sk.z[best] - cz) * 0.96, r: size * rng.range(0.95, 1.25), ...even(size * rng.range(0.6, 0.78)) });
    }
  }
  if (slope) masses = massesClear(masses, slope, line);
  if (!masses.length) return { twigs: t, from: [] };
  // Thin wood that still stands out of the masses is drawn in.
  move.fill(0);
  if (r.borne) gather(sk, masses, outer, move, k);
  else for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i] || sk.radius[i] > 0.05) continue;
    const [l, v] = nearestMass(masses, sk.x[i], sk.y[i], sk.z[i]), f = outer(i), m = masses[l];
    if (v <= 0.92 || f < (open ? 0.35 : 0.6)) continue;
    const s = 1 - k * (open ? smooth(0.35, 0.6, f) : smooth(0.6, 0.85, f)) * (1 - smooth(0.03, 0.05, sk.radius[i])) * (1 - 0.92 / v) * Math.min(1, 1.6 / Math.max(0.01, (v - 0.92) * m.r));
    move.set([(sk.x[i] - m.x) * (s - 1), (sk.y[i] - m.y) * (s - 1), (sk.z[i] - m.z) * (s - 1)], 3 * i);
  }
  moveWood(sk, move);

  // A spray that ends outside every mass is shortened to end at its face, or dropped; most hidden inside go too.
  const out = new Float32Array(n), inMass = new Int32Array(n), stay: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    t.x[i] = sk.x[j] + off[i][0];
    t.y[i] = sk.y[j] + off[i][1];
    t.z[i] = sk.z[j] + off[i][2];
    const full = t.scale[i];
    let l = 0, v = 0;
    for (let go = 0; go < 6; go++) {
      const e = 0.8 * t.scale[i];
      [l, v] = nearestMass(masses, t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
      if (v <= 1.06 || t.scale[i] < (open ? 0.6 * median : 0.3)) break;
      t.scale[i] *= 0.8;
    }
    t.scale[i] = full + (t.scale[i] - full) * k;
    [out[i], inMass[i]] = [v, l];
    // (A spire's inner boughs stay: they are the dark its tiers stand against.)
    if (r.spire && outer(j) < 0.6) t.scale[i] = full;
    else if (v > (open ? (r.pads && t.y[i] < masses[l].y ? 0.98 : 1.07) : 1.12)) t.scale[i] *= 1 - k;
    else if (!r.borne && v < 0.72 && rng.next() < (open ? 0.3 : 0.75) * k) t.scale[i] = 0;
    if (t.scale[i] > 0.08) stay.push(i);
  }

  // Each mass closed with sprays over its face, where it has none of its own.
  const faces = new Cubes(0.6), points: { mass: number; at: Vec; way: Vec; node: number; within?: number }[] = [];
  for (const i of stay) if (r.borne || out[i] > 0.75) { const e = 0.5 * t.scale[i]; faces.put(i, t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]); }
  const step = 0.78 / Math.sqrt(Math.max(0.05, r.fill * k));
  // (One roof is closed below as well, over its bare limbs; pads that stand apart are thin there.)
  const low = r.pads ? -0.95 + 0.75 * standApart(height - base, wide) : -0.55;
  masses.forEach((m, mass) => {
    const count = Math.round((4 * Math.PI * m.r * m.r * 0.85) / (step * step));
    for (let i = 0; i < count; i++) {
      const u = 1 - (2 * (i + 0.5)) / count, a = i * 2.399963 + rng.range(-0.3, 0.3), h = Math.sqrt(1 - u * u);
      const bump = 0.09 * r.rough * (Math.sin(a * 3.1 + mass) + Math.sin(u * 7.3 + a * 1.7 + 2 * mass)), f = rng.range(0.92 - 0.16 * r.rough, 0.99 + 0.1 * r.rough) + bump;
      if (u < low) continue;
      const x = m.x + Math.cos(a) * h * m.r * f, y = m.y + u * m.h * f, z = m.z + Math.sin(a) * h * m.r * f;
      if (faces.count(x, y, z) >= 2 || masses.some((o, j) => j !== mass && outOf(o, x, y, z) < 0.82)) continue;
      faces.put(-1, x, y, z);
      points.push({ mass, at: [x, y, z], way: facing(m, x, y, z), node: -1, ...(r.borne && u < UNDERSIDE ? { within: UNDER_WOOD * median } : {}) });
    }
  });

  const { from, twigs, first } = branchOut(sk, t, stay, points, r.spire ? boughsFor(sk, masses, line, height, base) : [], 1.1 * median, open ? 1.15 * (r.borne ? masses.reduce((a, m) => a + m.r, 0) / masses.length : masses[0].r) : r.whorled ? PLATE_SPAN * median : Infinity, rng, open ? leafy(sk, stay.map((i) => t.nodeIndex[i])) : undefined);
  if (open) drawTaut(sk, twigs, CALM_IN_AIR * (height - base), k, false, (i) => nearestMass(masses, sk.x[i], sk.y[i], sk.z[i])[1] > 1);
  for (let i = 0; i < points.length; i++) dress(twigs, first + i, points[i].at, points[i].way, r.rise, median, sk, rng, r.borne ? 0.85 : undefined);
  for (let i = 0; i < twigs.count; i++) {
    const old = i < first ? stay[i] : -1;
    light(twigs, i, masses, old < 0 ? points[i - first].mass : inMass[old], old < 0 ? 1 : out[old], k);
  }
  // (Windows were found over the top of a small tree and under the ground, in masses larger than itself, and wood grown out to close them.)
  if (!open && !r.spire && height < SPRAYS_HIGH * median) return { twigs, from };
  if (!open && !r.spire) return shutWindows(sk, twigs, from, masses, wide, median, r.rise, k, rng, height < 2 * SPRAYS_HIGH * median ? [0.5 * base, height + 0.3 * median] : undefined);
  // (Pads and clumps keep theirs: which of them hang on wires is seen on the wood they get, `withoutWires`.)
  return { twigs: r.pads || r.borne ? twigs : dropHung(sk, twigs, masses, r.spire ? sk.count - from.length : 0, k), from };
}

/** A tree less high than so many of its sprays has masses that stand far out of it (`domeMasses` makes none too small to close), and is not looked through for windows; one up to twice as high gets no spray out of its own height for them. */
const SPRAYS_HIGH = 6;

/**
 * Rings of masses over the dome, uneven in place and size, evenly spaced along its outline: a tall crown has more rings
 * and rounder masses than a wide one. No mass is smaller than its sprays (`median` long) can close.
 */
function domeMasses(ideal: (up: number) => number, wide: number, cx: number, mid: number, cz: number, median: number, r: Recipe, rng: Random): Mass[] {
  const masses: Mass[] = [], unit = Math.max(wide, 7 * median) / Math.sqrt(r.masses), apart = 0.4 * r.apart * unit;
  const flat = 0.7 * r.flat * clamp(ideal(Math.PI / 2) / wide, 1, 1.5);
  const ring = (up: number, turn: number, top: boolean) => {
    const size = (0.215 + 0.055 * Math.sin(up)) * unit, inside = (e: number, w: number) => ideal(e) - Math.hypot(Math.cos(e) * w, Math.sin(e) * w * flat);
    const count = top ? 1 : Math.max(3, Math.round((2 * Math.PI * Math.cos(up) * inside(up, size)) / apart));
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + rng.range(-0.22, 0.22)) / count) * 2 * Math.PI, e = top ? 1.5 : up + rng.range(-0.07, 0.07);
      const w = size * (top ? 1.15 : Math.exp(rng.range(-0.34, 0.3))), d = inside(e, w) * (top ? 1 : rng.range(0.88, 1.04) - (up <= 0 ? 0.08 : 0));
      masses.push({ x: cx + Math.cos(a) * Math.cos(e) * d, z: cz + Math.sin(a) * Math.cos(e) * d, y: mid + Math.sin(e) * d, r: w, ...even(w * flat * rng.range(0.9, 1.1)) });
    }
  };
  // The lowest ring rests on the crown's base; from there up the outline to its top, closer together where it is steep.
  const under = ideal(-Math.PI / 2) - 2 * 0.215 * unit * flat;
  let from = 0;
  while (from > -1.2 && -Math.sin(from) * ideal(from) < under) from -= 0.02;
  const steps: [number, number][] = [[from, 0]];
  for (let e = from + 0.01, along = 0; e < Math.PI / 2; e += 0.01) {
    const p = ideal(e - 0.01), q = ideal(e), across = Math.cos(e) * q - Math.cos(e - 0.01) * p, rise = Math.sin(e) * q - Math.sin(e - 0.01) * p;
    along += Math.hypot(across, rise / 0.75);
    steps.push([e, along]);
  }
  const whole = steps[steps.length - 1][1], rings = Math.max(2, Math.round(whole / apart));
  for (let i = 0; i <= rings; i++) ring(steps.find(([, s]) => s >= (whole * i) / rings - 1e-9)![0], 0.37 * i, i === rings);
  return masses;
}

/** Boughs in tiers round the stem, each tier turned to stand over the gaps of the one below, closer and smaller toward the top. */
function tierMasses(line: Outline, height: number, base: number, median: number, rng: Random): Mass[] {
  const masses: Mass[] = [], up = (y: number) => clamp((y - base) / (height - base), 0, 1) * UP;
  let turn = 0;
  for (let y = base + 0.3; ; ) {
    const reach = line.ideal(up(y)), gap = Math.max(0.55 * median, Math.min(0.3 * reach + 0.3, 0.17 * reach + 0.62)), w = Math.max(0.45 * median, 0.3 * reach + 0.12);
    if (y + gap > height - 0.5) break;
    const count = Math.max(4, Math.round((2 * Math.PI * (reach - w)) / (1.3 * w))), [ox, , oz] = line.from(y);
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + rng.range(-0.12, 0.12)) / count) * 2 * Math.PI, size = w * rng.range(0.9, 1.12), d = Math.max(0, reach - size) * rng.range(0.95, 1.03);
      masses.push({ x: ox + Math.cos(a) * d, y: y + (0.3 + (i % 2 ? 0.16 : -0.16) + rng.range(-0.1, 0.1)) * gap, z: oz + Math.sin(a) * d, r: size, h: 0.46 * gap, b: 0.5 * gap });
    }
    turn += 0.5;
    y += gap;
  }
  const [ox, , oz] = line.from(height);
  masses.push({ x: ox, y: height - 0.6, z: oz, r: Math.max(0.3, line.ideal(up(height - 0.8))), ...even(0.75) });
  return masses;
}

/** A limb that leaves the stem at a height: how far it reaches along its way (m), and where its thickest wood runs. */
interface Limb { y: number; long: number; radius: number; way: number[] }

/** The limbs of a tree, from the lowest up. */
function limbsOf(sk: Skeleton): Limb[] {
  const { count: n, x, y, z, parent, order, radius } = sk, reach = new Float64Array(n), on = new Int32Array(n).fill(-1), limbs: Limb[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const p = parent[i];
    if (p < 0 || !order[i]) continue;
    const to = reach[i] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
    if (order[p]) {
      if (to > reach[p]) [reach[p], on[p]] = [to, i];
      continue;
    }
    const way = [i];
    for (let j = on[i]; j >= 0; j = on[j]) way.push(j);
    limbs.push({ y: y[p], long: to, radius: radius[i], way });
  }
  return limbs.sort((a, b) => a.y - b.y);
}

/** Limbs that leave the stem within so much of each other's height are of one whorl (m). */
const ONE_WHORL = 0.35;
/** How far apart whorls stand where the cone is so wide, that its plates close (m, and m a metre of reach); a gap much over that gets a whorl of new limbs. */
const WHORLS_APART = [0.8, 0.45];

interface Whorl { y: number; limbs: Limb[] }

/** The sturdy limbs of a pine by the whorl they leave at, from the lowest up. (A thin one makes no plate; one alone may stand in a long gap.) */
function whorlsOf(sk: Skeleton, line: Outline, height: number, base: number): Whorl[] {
  const whorls: Whorl[] = [];
  for (const l of limbsOf(sk)) {
    if (l.y > height - 0.9 || l.long < 0.55 * line.ideal(clamp((l.y - base) / (height - base), 0, 1) * UP)) continue;
    const last = whorls[whorls.length - 1];
    if (last && l.y - last.y < ONE_WHORL) last.limbs.push(l);
    else whorls.push({ y: l.y, limbs: [l] });
  }
  return whorls;
}

/** How far the limbs of a whorl rise to their ends, the least and the most, of the way to the next whorl, and no more than so far for how far out they go. */
const LIFTS = [0.03, 0.38], LIFT_STEEP = 0.4;
/**
 * The limbs of one whorl rise unevenly, as a pine's do, and more the higher in the crown: so their plates lie at heights
 * of their own and fill the way to the next whorl, where level ones make a stack of discs.
 */
function liftLimbs(sk: Skeleton, line: Outline, height: number, base: number, k: number, rng: Random): void {
  const { count: n, x, y, z, parent, order } = sk, whorls = whorlsOf(sk, line, height, base).filter((w) => w.limbs.length > 1), lift = new Float64Array(n), wide = new Float64Array(n);
  const out = (i: number) => { const [ox, , oz] = line.from(y[i]); return Math.hypot(x[i] - ox, z[i] - oz); };
  whorls.forEach((w, g) => {
    const gap = (whorls[g + 1]?.y ?? height - 0.5) - w.y, turn = rng.next(), high = (w.y - base) / (height - base);
    [...w.limbs].sort((a, b) => b.long - a.long).forEach((l, i) => {
      const far = Math.max(...l.way.map(out)), share = LIFTS[0] + 0.2 * high * high + (LIFTS[1] - LIFTS[0]) * ((i * 0.62 + turn) % 1);
      [lift[l.way[0]], wide[l.way[0]]] = [k * Math.min(share * Math.min(gap, 4), LIFT_STEEP * far), far];
    });
  });
  // (Evenly along the whole of a limb, what it bears with it: it curves up and has no corner.)
  const was = y.slice(0, n);
  for (let i = 0; i < n; i++) {
    const p = parent[i];
    if (p < 0 || !order[i]) continue;
    if (order[p]) [lift[i], wide[i]] = [lift[p], wide[p]];
    if (lift[i]) { const f = out(i) / wide[i]; was[i] += lift[i] * Math.min(f, 1.2) ** 1.4; }
  }
  y.set(was);
}

/**
 * The plates of a whorled pine: masses on the outer halves of each whorl's limbs and between them, a little above them, as
 * deep as the way to the next whorl allows and closing toward the top. The cone is what they reach to.
 */
function plateMasses(sk: Skeleton, line: Outline, height: number, base: number, median: number, rng: Random): Mass[] {
  const up = (y: number) => clamp((y - base) / (height - base), 0, 1) * UP, whorls = whorlsOf(sk, line, height, base), top = height - 0.9;
  const own = whorls.filter((w) => w.limbs.length > 1), tiers: Whorl[] = [];
  own.forEach((w, i) => {
    tiers.push(w);
    // (Where the tree left a long way of its stem bare: by a limb that stands alone there, if there is one.)
    const next = own[i + 1]?.y ?? top + 0.3, gap = next - w.y, more = Math.floor(gap / (WHORLS_APART[0] + WHORLS_APART[1] * line.ideal(up((w.y + next) / 2))) + 0.35) - 1;
    for (let k = 1; k <= more; k++) {
      const y = w.y + (gap * k) / (more + 1), alone = whorls.filter((a) => a.limbs.length === 1 && Math.abs(a.y - y) < (0.3 * gap) / (more + 1));
      tiers.push(alone[0] ?? { y, limbs: [] });
    }
  });
  const masses: Mass[] = [];
  let turn = 0;
  tiers.forEach(({ y, limbs }, g) => {
    const reach = line.ideal(up(y)), w = Math.max(0.45 * median, 0.3 * reach + 0.12), out = Math.max(0.1, reach - w), [ox, , oz] = line.from(y);
    const gap = (tiers[g + 1]?.y ?? height - 0.5) - y, high = (y - base) / (height - base), deep = Math.max(0.6 * median, Math.min((0.86 + 0.14 * high) * gap, 0.25 * reach + 2));
    const count = Math.max(4, Math.round((2 * Math.PI * out) / (1.3 * w))), step = (2 * Math.PI) / count;
    // Each limb's bearing and height out where its mass is.
    const at = limbs.map((l) => {
      const j = l.way.find((i) => Math.hypot(sk.x[i] - ox, sk.z[i] - oz) >= out) ?? l.way[l.way.length - 1];
      return { a: Math.atan2(sk.z[j] - oz, sk.x[j] - ox), y: sk.y[j] };
    }).sort((p, q) => p.a - q.a).filter((p, i, s) => !i || p.a - s[i - 1].a > 0.5 * step);
    if (!at.length) at.push({ a: turn, y: y + 0.12 * reach * high });
    at.forEach((p, i) => {
      const q = at[(i + 1) % at.length], wide = i + 1 < at.length ? q.a - p.a : q.a + 2 * Math.PI - p.a, n = Math.max(1, Math.round(wide / step));
      for (let k = 0; k < n; k++) {
        const f = k / n, a = p.a + f * wide + (k ? rng.range(-0.12, 0.12) * step : 0), size = w * rng.range(0.92, 1.1), d = Math.max(0, reach - size) * (k ? rng.range(0.92, 1) : rng.range(0.98, 1.03));
        masses.push({ x: ox + Math.cos(a) * d, y: p.y + f * (q.y - p.y) + (0.18 + rng.range(-0.05, 0.05)) * deep, z: oz + Math.sin(a) * d, r: size, h: 0.6 * deep, b: 0.4 * deep, whorl: y });
      }
    });
    turn = at[0].a + Math.PI / 3;
  });
  const [ox, , oz] = line.from(height);
  masses.push({ x: ox, y: height - 0.6, z: oz, r: Math.max(0.3, line.ideal(up(height - 0.8))), ...even(0.75) });
  return masses;
}

/** How far the pads of a crown so tall (`span`) and wide stand apart: 0 one roof, 1 with sky between them. */
const standApart = (span: number, wide: number) => smooth(0.7, 1.05, span / wide);

/**
 * Flat pads in rings over an umbrella, rounded above and nearly level below. A tall crown's stand apart, with sky between
 * them; a low wide one's (a stone pine's) close to one roof. Each ring is turned, and each pad moved a little, to lie
 * over foliage the tree has there, so that limbs of its own carry it.
 */
function padMasses(t: TwigInstances, wide: number, cx: number, cz: number, base: number, height: number, r: Recipe, rng: Random): Mass[] {
  const span = height - base, unit = 0.38 * Math.min(wide, 0.9 * span), rim = base + 0.52 * unit, tall = height - rim;
  const open = standApart(span, wide), apart = unit * (1.15 + 0.4 * open), masses: Mass[] = [];
  const near = (x: number, y: number, z: number, w: number): [number, number, number, number] => {
    let n = 0, sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < t.count; i++) {
      if (((t.x[i] - x) / w) ** 2 + ((t.y[i] - y) / (0.7 * w)) ** 2 + ((t.z[i] - z) / w) ** 2 > 1) continue;
      n++;
      sx += t.x[i];
      sy += t.y[i];
      sz += t.z[i];
    }
    return n ? [n, sx / n, sy / n, sz / n] : [0, x, y, z];
  };
  // Along the umbrella from its top to its rim.
  const steps: [number, number][] = [[Math.PI / 2, 0]];
  for (let e = Math.PI / 2 - 0.01, along = 0; e >= 0; e -= 0.01) {
    along += Math.hypot(wide * (Math.cos(e) - Math.cos(e + 0.01)), (tall * (Math.sin(e + 0.01) - Math.sin(e))) / 0.6);
    steps.push([e, along]);
  }
  const whole = steps[steps.length - 1][1] - 0.6 * unit, rings = Math.max(1, Math.round(whole / apart));
  for (let g = 0; g <= rings; g++) {
    const e = steps.find(([, s]) => s >= (whole * g) / rings - 1e-9)![0], size = unit * (g ? 1 : 1.12), high = 0.46 * size * r.flat;
    const out = Math.max(0, wide * Math.cos(e) - size * Math.cos(e)), y = rim + tall * Math.sin(e) - high * Math.sin(e);
    const count = g ? Math.max(3, Math.round((2 * Math.PI * out) / (1.32 * apart))) : 1;
    let turn = 0, most = -1;
    for (let c = 0; g && c < 10; c++) {
      let sum = 0;
      for (let i = 0; i < count; i++) { const a = ((i + c / 10) / count) * 2 * Math.PI; sum += Math.sqrt(near(cx + out * Math.cos(a), y, cz + out * Math.sin(a), size)[0]); }
      if (sum > most) [most, turn] = [sum, c / 10];
    }
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + rng.range(-0.1, 0.1)) / count) * 2 * Math.PI, w = size * rng.range(0.88, 1.14), x = cx + out * Math.cos(a), z = cz + out * Math.sin(a);
      const [n, mx, my, mz] = g ? near(x, y, z, 1.2 * w) : [0, x, y, z], pull = n > 4 ? 0.55 : 0, h = 0.46 * w * r.flat;
      // (Sideways and up or down, not in: the crown keeps its width.)
      const px = x + pull * (mx - x), pz = z + pull * (mz - z), s = Math.max(1, (0.98 * out) / (Math.hypot(px - cx, pz - cz) || 1));
      masses.push({ x: cx + (px - cx) * s, y: y + pull * clamp(my - y, -h, h) + (g ? rng.range(-0.25, 0.25) * h : 0), z: cz + (pz - cz) * s, r: w, h, b: 0.42 * h });
    }
  }
  return masses;
}

/** How wide a clump is: so much of the crown's own size (m, radius; the cube root of its half width twice by its half depth); and how high for its width. */
const CLUMP = 0.3, CLUMP_HIGH = 0.82;
/** The middles of two clumps are no nearer than this, in their two radii, times the recipe's `apart`. */
const CLUMPS_APART = 0.5;
/** A clump takes in no less than this of what a full one does. */
const LEAST_CLUMP = 0.25;
/** So many places on the dome count as leaves too, all of them for this much of its own: a side its leaves hardly reach gets a clump as well. */
const ON_DOME = 500, DOME_COUNTS = 0.3;

/**
 * The clumps a crown's own leaves stand in: where most of them are together first, and each moved to the middle of what
 * it takes in, clear of those before it; then where most are of what is left, till only a sprinkle is. All stay inside
 * the outline, a little out of it or short of it, and the first is the top of the tree.
 */
function limbMasses(t: TwigInstances, line: Outline, height: number, base: number, r: Recipe, rng: Random): Mass[] {
  const { cx, cz, wide, mid } = line, size = (CLUMP * Math.cbrt((wide * wide * (height - base)) / 2)) / Math.sqrt(r.masses), flat = CLUMP_HIGH * r.flat, masses: Mass[] = [], taken: number[] = [];
  let leaves: { x: number; y: number; z: number; w: number }[] = [], all = 0;
  for (let i = 0; i < t.count; i++) {
    const e = 0.45 * t.scale[i], w = t.scale[i] ** 2;
    leaves.push({ x: t.x[i] + e * t.dx[i], y: t.y[i] + e * t.dy[i], z: t.z[i] + e * t.dz[i], w });
    all += w;
  }
  for (let i = 0; i < ON_DOME; i++) {
    const up = Math.asin(1 - (1.55 * (i + 0.5)) / ON_DOME), a = i * 2.399963, d = 0.82 * line.ideal((up / Math.PI + 0.5) * UP);
    leaves.push({ x: cx + Math.cos(a) * Math.cos(up) * d, y: mid + Math.sin(up) * d, z: cz + Math.sin(a) * Math.cos(up) * d, w: (DOME_COUNTS * all) / ON_DOME });
  }
  // A clump drawn in till it is inside the outline, times `far`.
  const inside = (m: Mass, far: number) => {
    const x = m.x - cx, y = m.y - mid, z = m.z - cz, level = Math.hypot(x, z), d = Math.hypot(level, y) || 1e-3, up = Math.atan2(y, level);
    const s = Math.min(1, Math.max(0, far * line.ideal((up / Math.PI + 0.5) * UP) - Math.hypot(Math.cos(up) * m.r, Math.sin(up) * m.h)) / d);
    [m.x, m.y, m.z] = [cx + x * s, mid + y * s, cz + z * s];
  };
  // How far it is from another, 1 as near as they may be.
  const from = (m: Mass, o: Mass) => Math.hypot(m.x - o.x, (m.y - o.y) / flat, m.z - o.z) / (CLUMPS_APART * r.apart * (m.r + o.r));
  // What it takes in, the middle of it for more than its rim; and its place moved to the middle of that.
  const takes = (m: Mass, room = 1, move = false): number => {
    const a = 1 / (room * m.r), b = 1 / (room * m.h);
    let sum = 0, x = 0, y = 0, z = 0;
    for (const l of leaves) {
      const v = ((l.x - m.x) * a) ** 2 + ((l.y - m.y) * b) ** 2 + ((l.z - m.z) * a) ** 2;
      if (v >= 1) continue;
      const w = l.w * (1 - v);
      sum += w;
      x += w * l.x;
      y += w * l.y;
      z += w * l.z;
    }
    if (move && sum) [m.x, m.y, m.z] = [x / sum, y / sum, z / sum];
    return sum;
  };
  for (;;) {
    const top = !masses.length, w = size * Math.exp(rng.range(-0.25, 0.22)), h = w * flat * rng.range(0.9, 1.1), far = top ? 1 : rng.range(0.95, 1.07);
    const clear = (m: Mass) => masses.every((o) => from(m, o) > 0.98);
    let best = null as Mass | null, most = 0;
    for (let i = Math.floor(rng.next() * 12); i < leaves.length; i += 12) {
      const l = leaves[i], m: Mass = { x: l.x, y: top ? height : l.y, z: l.z, r: w, ...even(h) };
      if (top && l.y < height - 2 * h) continue;
      inside(m, far);
      if (!clear(m)) continue;
      const sum = takes(m);
      if (sum > most) [most, best] = [sum, m];
    }
    if (!best) break;
    for (let i = 0; i < 6; i++) {
      const m: Mass = { ...best };
      takes(m, 1.15, true);
      if (top) m.y = height;
      for (const o of masses) {
        const s = 1 / from(m, o);
        if (s > 1) [m.x, m.y, m.z] = [o.x + (m.x - o.x) * s, o.y + (m.y - o.y) * s, o.z + (m.z - o.z) * s];
      }
      inside(m, far);
      if (!clear(m)) break;
      best = m;
    }
    // (A full one is the sixth fullest: before there are six, one crowded top would end the search at itself.)
    const sum = takes(best), full = [...taken].sort((a, b) => b - a)[5] ?? 0;
    if (sum < LEAST_CLUMP * full) break;
    const m = best;
    taken.push(sum);
    masses.push(m);
    leaves = leaves.filter((l) => outOf(m, l.x, l.y, l.z) >= 1.1);
  }
  return masses;
}

/** From so far down its face (1 its top, -1 its foot) a clump is closed only where wood is within so many sprays: under its own leaves new ones hung alone, on threads. */
const UNDERSIDE = 0, UNDER_WOOD = 1.2;
/** Wood is drawn into its clump from so far out in it (1 its face), to no farther than this, by at most this much of its radius. */
const GATHERS = [0.55, 0.93], GATHERS_BY = 0.6;
/**
 * What `move` asks of the thin wood round a crown's clumps, all that is not deep in one: to come in to the nearest, that its
 * leaves stand close and the air is between the clumps. What is by the stem (`outer`: how far out in the crown) stays.
 */
function gather(sk: Skeleton, masses: readonly Mass[], outer: (i: number) => number, move: Float64Array, k: number): void {
  const [deep, face] = GATHERS;
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i] || sk.radius[i] > 0.06) continue;
    const [l, v] = nearestMass(masses, sk.x[i], sk.y[i], sk.z[i]), m = masses[l];
    if (v <= deep) continue;
    const to = deep + (face - deep) * (1 - Math.exp(-(v - deep) / (face - deep)));
    const s = k * smooth(0.2, 0.45, outer(i)) * (1 - smooth(0.03, 0.06, sk.radius[i])) * (1 - to / v) * Math.min(1, GATHERS_BY / Math.max(0.01, v - to));
    move.set([(m.x - sk.x[i]) * s, (m.y - sk.y[i]) * s, (m.z - sk.z[i]) * s], 3 * i);
  }
}

/** A limb to grow, or a side one of a limb: from a node of the stem or the limb to a place, so thick where it leaves (m, radius). */
interface Bough { on: number; to: Vec; radius: number }

/** How far from its middle a limb may pass a mass and still carry it with branches of its own, of the mass's radius; over or under it, so many times less far. */
const CARRIES = 1.25, UPRIGHT = 2;
/** So many limbs a whorl takes at most, and so far apart round the stem at the least (radians). */
const WHORL = 5, ASIDE = 0.9;
/** How steeply a new limb goes up to its mass at the top of the crown (m a metre out): low in it they are level. */
const TOP_RISE = 0.6;
/** How far out toward its mass a new limb is one limb: past that it has divided. */
const ENDS = 0.8;

/**
 * Limbs for the masses that none of the tree's own passes near enough to carry, few and each to several: the farthest out
 * first, and what one passes is carried. One leaves at a whorl that has room there, or by itself clear of them, and is as
 * thick for its length as the tree's own, or a little less.
 */
function boughsFor(sk: Skeleton, masses: readonly Mass[], line: Outline, height: number, base: number): Bough[] {
  const { x, y, z, parent, order, radius } = sk, stem: number[] = [], limbs: { y: number; way: number; own: boolean }[] = [], wood: Vec[] = [], reach = new Float64Array(sk.count), sturdy: number[] = [];
  const out = (px: number, py: number, pz: number) => { const [ox, , oz] = line.from(py); return Math.hypot(px - ox, pz - oz); };
  for (let i = sk.count - 1; i >= 0; i--) {
    const p = parent[i];
    // (The stem under the crown stays clear.)
    if (!order[i]) { if (y[i] > base - 0.2) stem.push(i); }
    else if (p >= 0) {
      if (radius[i] > 0.007) wood.push([x[i], y[i], z[i]]);
      const to = reach[i] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
      if (order[p]) reach[p] = Math.max(reach[p], to);
      else if (radius[i] > 0.007 || to > 0.8) {
        limbs.push({ y: y[p], way: Math.atan2(z[i] - z[p], x[i] - x[p]), own: true });
        sturdy.push(radius[i] / Math.max(0.5, to));
      }
    }
  }
  if (!stem.length) return [];
  const thick = 0.8 * (sturdy.sort((a, b) => a - b)[sturdy.length >> 1] ?? 0.01), boughs: Bough[] = [], own = limbsOf(sk);
  const whorls = [...new Set(limbs.map((l) => l.y))].sort((a, b) => a - b), apart = whorls.length > 1 ? (whorls[whorls.length - 1] - whorls[0]) / (whorls.length - 1) : 1;
  for (const m of [...masses].sort((a, b) => out(b.x, b.y, b.z) - out(a.x, a.y, a.z))) {
    const far = out(m.x, m.y, m.z), carries = CARRIES * m.r;
    if (m.whorl !== undefined) {
      const side = sideOf(sk, own, m, m.whorl);
      if (side && !wood.some(([a, b, c]) => Math.hypot(a - side.to[0], UPRIGHT * (b - side.to[1]), c - side.to[2]) < HOLDS * m.r)) {
        const f = Math.hypot(side.to[0] - x[side.on], side.to[1] - y[side.on], side.to[2] - z[side.on]);
        boughs.push({ ...side, radius: Math.min(0.7 * radius[side.on], thick * f) });
        for (let q = 0.3; q <= 1; q += 0.1) wood.push([x[side.on] + (side.to[0] - x[side.on]) * q, y[side.on] + (side.to[1] - y[side.on]) * q, z[side.on] + (side.to[2] - z[side.on]) * q]);
      }
      if (side) continue;
    }
    if (far < 0.4 || wood.some(([a, b, c]) => Math.hypot(a - m.x, UPRIGHT * (b - m.y), c - m.z) < carries && out(a, b, c) > 0.4 * far)) continue;
    const [ox, , oz] = line.from(m.y), way = Math.atan2(m.z - oz, m.x - ox), up = smooth(0.3, 0.95, (m.y - base) / (height - base)), high = m.y - TOP_RISE * up * far;
    const cost = (j: number) => {
      // (None goes down to its mass from high in the crown, and none stands steep low in it.)
      let c = Math.abs(y[j] - high) + 8 * Math.max(0, y[j] - m.y - 0.15 * (1 - up) * far, high - y[j] - 0.2 * far), at = 0, own = false, near = Infinity;
      for (const l of limbs) {
        const off = Math.abs(l.y - y[j]);
        near = Math.min(near, l.own ? off : Infinity);
        if (off > 0.12) continue;
        at++;
        own ||= l.own;
        const turn = Math.abs(((l.way - way + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        if (turn < ASIDE) c += apart * (1 - turn / ASIDE);
      }
      // (A few at a whorl, one alone elsewhere, and none just off a whorl.)
      return c + (own ? (at >= WHORL ? 2 * apart : 0) : 0.4 * apart * at + (near < 0.25 * apart ? 0.3 * apart : 0));
    };
    const at = m.whorl === undefined ? stem.reduce((a, b) => (cost(b) < cost(a) ? b : a)) : stem.reduce((a, b) => (Math.abs(y[b] - m.whorl!) < Math.abs(y[a] - m.whorl!) ? b : a)), to: Vec = [ox + (m.x - ox) * ENDS, m.y, oz + (m.z - oz) * ENDS];
    const len = Math.hypot(to[0] - x[at], to[1] - y[at], to[2] - z[at]);
    boughs.push({ on: at, to, radius: Math.min(0.7 * radius[at], thick * len) });
    limbs.push({ y: y[at], way, own: false });
    for (let f = 0.1; f <= 1; f += 0.1) wood.push([x[at] + (to[0] - x[at]) * f, y[at] + (to[1] - y[at]) * f, z[at] + (to[2] - z[at]) * f]);
  }
  return boughs;
}

/** A side limb leaves its limb at near this angle (radians), on wood no thinner than this (m, radius), for a mass no farther round the stem than this (radians) and up and out into it, so much of its height and radius; not much steeper than this (a sine). */
const SIDE_ANGLE = 0.75, SIDE_FROM = 0.01, SIDE_ROUND = 1.2, SIDE_UP = 0.35, SIDE_OUT = 0.35, SIDE_STEEP = 0.5;
/** How far from the wood of the plates a new spray of theirs may be, in sprays: one farther off would hang from a wire. */
const PLATE_SPAN = 1.7;
/** How near its place a mass of a plate has wood that holds it up there, of its radius. */
const HOLDS = 0.35;
/** The side limb that carries a mass of a whorl's plate: from a limb of that whorl, forward and up. None where they are all too far round. */
function sideOf(sk: Skeleton, limbs: readonly Limb[], m: Mass, whorl: number): Omit<Bough, "radius"> | undefined {
  const { x, y, z, parent, radius } = sk, near = limbs.filter((l) => Math.abs(l.y - whorl) <= ONE_WHORL);
  if (!near.length) return undefined;
  const foot = parent[near[0].way[0]], away = Math.hypot(m.x - x[foot], m.z - z[foot]) || 1, past = 1 + (SIDE_OUT * m.r) / away;
  const to: Vec = [x[foot] + (m.x - x[foot]) * past, m.y + SIDE_UP * m.h, z[foot] + (m.z - z[foot]) * past];
  let on = -1, least = Infinity;
  for (const l of near) {
    for (const j of l.way) {
      const p = parent[j], u: Vec = [x[j] - x[p], y[j] - y[p], z[j] - z[p]], v: Vec = [to[0] - x[j], to[1] - y[j], to[2] - z[j]], far = Math.hypot(...v), ul = Math.hypot(...u);
      if (radius[j] < SIDE_FROM || ul < 1e-4 || far < 0.3) continue;
      const round = Math.atan2(z[j] - z[foot], x[j] - x[foot]) - Math.atan2(to[2] - z[foot], to[0] - x[foot]);
      if (Math.cos(round) < Math.cos(SIDE_ROUND)) continue;
      const angle = Math.acos(clamp((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (ul * far), -1, 1)), c = far * (1 + 2 * Math.abs(angle - SIDE_ANGLE) + 4 * Math.max(0, v[1] / far - SIDE_STEEP));
      if (c < least) [least, on] = [c, j];
    }
  }
  return on < 0 ? undefined : { on, to };
}

/**
 * Give every point a node to stand on: the nearest, or the end of a fine branch grown toward it where the nearest is
 * more than a spray (`long`) away. The `boughs` are grown first. A point with no wood within `longest` of it is left out, and
 * so is wood that is not `leafy`: a dead stub would send wires to a mass. The new sprays have room after the kept.
 */
function branchOut(sk: Skeleton, t: TwigInstances, stay: readonly number[], points: { at: Vec; node: number; within?: number }[], boughs: readonly Bough[], long: number, longest: number, rng: Random, leafy?: Uint8Array) {
  const w = new Growth(sk, (i) => sk.order[i] > 0 && (!leafy || leafy[i] > 0));
  for (const { on, to, radius } of boughs) {
    const { x, y, z } = w, len = Math.hypot(to[0] - x[on], to[1] - y[on], to[2] - z[on]), steps = Math.max(2, Math.ceil(len / 0.45)), bend = rng.range(-0.05, 0.05) * len;
    const across: Vec = [-(to[2] - z[on]) / len, 0, (to[0] - x[on]) / len];
    let p = on;
    // (It sags a little under its own weight, and its end turns up.)
    for (let i = 1; i <= steps; i++) {
      const f = i / steps, bow = 4 * f * (1 - f);
      p = w.add(p, x[on] + (to[0] - x[on]) * f + across[0] * bow * bend, y[on] + (to[1] - y[on]) * f - 0.04 * len * bow, z[on] + (to[2] - z[on]) * f + across[2] * bow * bend, radius * (1 - 0.75 * f) + 0.002);
    }
  }
  // (The nearest to wood first, so that a branch grown for one carries those past it. A plate's go no farther than its limbs hold them.)
  const inTurn = points.map((p) => ({ p, d: w.closest(p.at)[1] })).sort((a, b) => a.d - b.d).filter(({ d }) => leafy || d <= longest);
  points.length = 0;
  for (const { p } of inTurn) {
    const [j, d] = w.closest(p.at);
    if (j < 0 || d > (p.within ?? longest)) continue;
    p.node = w.toward(j, p.at, long, 0.55, rng);
    points.push(p);
  }
  return { ...w.settle(t, stay, points.map((p) => p.node)), from: w.from, first: stay.length };
}

/** The nodes with a spray on them or farther out, from the nodes the sprays stand on. */
export function leafy(sk: Skeleton, nodes: Iterable<number>): Uint8Array {
  const is = new Uint8Array(sk.count);
  for (const j of nodes) is[j] = 1;
  for (let i = sk.count - 1; i > 0; i--) if (is[i] && sk.parent[i] >= 0) is[sk.parent[i]] = 1;
  return is;
}

/** The sprays that `stay`, with room for `more` after them. */
export function withSprays(t: TwigInstances, stay: readonly number[], more = 0): TwigInstances {
  const count = stay.length + more, twigs = { count } as unknown as Record<string, unknown>;
  for (const [name, a] of Object.entries(t) as [string, unknown][]) {
    if (!ArrayBuffer.isView(a)) continue;
    const was = a as Float32Array, w = was.length / t.count, b = new (was.constructor as new (n: number) => Float32Array)(count * w);
    stay.forEach((i, at) => b.set(was.subarray(i * w, (i + 1) * w), at * w));
    twigs[name] = b;
  }
  return twigs as unknown as TwigInstances;
}

/** A tree with only the sprays that `stay`, and of its shoots (`grafts`) only those that are theirs: by the shoots a tree is told where its leaves are when the sprays themselves are not kept. */
export function onlySprays(tree: GrownTree, stay: readonly number[]): GrownTree {
  const native = tree.cambium!, t = native.twigs, g = tree.grafts, out = { ...tree, cambium: { ...native, twigs: withSprays(t, stay) } };
  if (!g?.count || stay.length === t.count) return out;
  const near = new Near(0.6), stays = new Uint8Array(t.count);
  for (const k of stay) stays[k] = 1;
  // (Where each lies at the spray of its own number, as they are grown, there is no need to look for it.)
  let paired = g.count === t.count;
  for (let k = 0; k < t.count && paired; k++) paired = Math.abs(g.x[k] - t.x[k]) + Math.abs(g.y[k] - t.y[k]) + Math.abs(g.z[k] - t.z[k]) < 1e-3;
  if (!paired) for (let k = 0; k < t.count; k++) near.put(k, t.x[k], t.y[k], t.z[k]);
  const own = Array.from({ length: g.count }, (_, i) => i).filter((i) => stays[paired ? i : closest(near, t, g.x[i], g.y[i], g.z[i], (k) => 0.05 * (1 - g.dx[i] * t.dx[k] - g.dy[i] * t.dy[k] - g.dz[i] * t.dz[k]))]);
  const theirs = Object.entries(g).map(([name, a]) => [name, ArrayBuffer.isView(a) ? (a.constructor as Float32ArrayConstructor).from(own, (i) => (a as Float32Array)[i]) : own.length]);
  return { ...out, grafts: Object.fromEntries(theirs) as typeof g };
}

/** Wood added to a finished skeleton, node by node. */
class Growth {
  readonly sk: Skeleton;
  readonly old: number;
  readonly x: number[];
  readonly y: number[];
  readonly z: number[];
  readonly parent: number[];
  /** The old node each new one grew from. */
  readonly from: number[] = [];
  readonly least = new Map<number, number>();
  readonly wood = new Cubes(1);
  /** `on` says which of the old nodes may bear new wood; every one but the stem's, left out. */
  constructor(sk: Skeleton, on: (i: number) => boolean = (i) => sk.order[i] > 0) {
    this.sk = sk;
    this.old = sk.count;
    const list = (a: Float32Array | Int32Array) => Array.from(a.subarray(0, sk.count));
    [this.x, this.y, this.z, this.parent] = [list(sk.x), list(sk.y), list(sk.z), list(sk.parent)];
    for (let j = 0; j < this.old; j++) if (on(j)) this.wood.put(j, this.x[j], this.y[j], this.z[j]);
  }
  /** A node on `p`, `radius` thick at the least. */
  add(p: number, x: number, y: number, z: number, radius = 0, bears = true): number {
    const id = this.x.length;
    this.x.push(x);
    this.y.push(y);
    this.z.push(z);
    this.parent.push(p);
    this.from.push(p < this.old ? p : this.from[p - this.old]);
    if (radius) this.least.set(id, radius);
    if (bears) this.wood.put(id, x, y, z);
    return id;
  }
  /** The nearest node to a place, and how far it is; `off`: how much farther a node counts than it is. */
  closest([px, py, pz]: Vec, off: (i: number) => number = () => 0): [number, number] {
    const { x, y, z, wood } = this;
    let node = -1, least = Infinity;
    for (let out = 1; out <= 4 && node < 0; out++) for (let a = -out; a <= out; a++) for (let b = -out; b <= out; b++) for (let c = -out; c <= out; c++) {
      for (const j of wood.at.get(wood.key(px + a, py + b, pz + c)) ?? []) {
        const d = Math.hypot(x[j] - px, y[j] - py, z[j] - pz) + off(j);
        if (d < least) [least, node] = [d, j];
      }
    }
    return [node, least];
  }
  /** Grow from a node toward a place, by `step`, until it is no more than `near` away. Gives the last node. */
  toward(j: number, at: Vec, near: number, step: number, rng: Random): number {
    const { x, y, z } = this, far = (i: number) => Math.hypot(x[i] - at[0], y[i] - at[1], z[i] - at[2]);
    for (let d = far(j); d > near; ) {
      const s = step / d;
      j = this.add(j, x[j] + (at[0] - x[j]) * s + rng.range(-0.07, 0.07), y[j] + (at[1] - y[j]) * s + rng.range(-0.05, 0.08), z[j] + (at[2] - z[j]) * s + rng.range(-0.07, 0.07));
      const now = far(j);
      if (now >= d) break;
      d = now;
    }
    return j;
  }
  /** Grow from a node to a place in one arch, by `step`: it rises from the wood it leaves and comes to the place from over it. Gives the last node. */
  arch(j: number, [px, py, pz]: Vec, step: number): number {
    const [ax, ay, az] = [this.x[j], this.y[j], this.z[j]], far = Math.hypot(px - ax, py - ay, pz - az), steps = Math.max(1, Math.ceil(far / step));
    const [cx, cy, cz] = [ax + 0.4 * (px - ax), Math.max(ay, py) + 0.1 * far, az + 0.4 * (pz - az)];
    for (let i = 1; i <= steps; i++) {
      const f = i / steps, a = (1 - f) ** 2, c = 2 * f * (1 - f), b = f * f;
      j = this.add(j, a * ax + c * cx + b * px, a * ay + c * cy + b * py, a * az + c * cz + b * pz);
    }
    return j;
  }
  /** Write the new wood to the skeleton, as thick as what it bears asks, and the sprays: those that `stay`, then one on each of `nodes`. */
  settle(t: TwigInstances, stay: readonly number[], nodes: readonly number[]): { twigs: TwigInstances } {
    const { sk, old, x, y, z, parent } = this, all = x.length, carried = new Float64Array(all);
    for (const node of nodes) for (let j = node; j >= old; j = parent[j]) carried[j]++;
    const longer = <A extends Float32Array | Int32Array | Uint8Array>(a: A): A => { const b = new (a.constructor as new (n: number) => A)(all); b.set(a.subarray(0, old)); return b; };
    sk.count = all;
    sk.x = Float32Array.from(x);
    sk.y = Float32Array.from(y);
    sk.z = Float32Array.from(z);
    sk.parent = Int32Array.from(parent);
    sk.radius = longer(sk.radius);
    sk.order = longer(sk.order);
    sk.limb = longer(sk.limb);
    sk.along = longer(sk.along);
    // (A new branch is one branch along what bears most of it, as a grown one is.)
    const on = new Int32Array(all).fill(-1);
    for (let i = old; i < all; i++) if (parent[i] >= old && (on[parent[i]] < 0 || carried[i] > carried[on[parent[i]]])) on[parent[i]] = i;
    for (let i = old; i < all; i++) {
      const p = parent[i];
      sk.radius[i] = Math.min(sk.radius[p], Math.max(this.least.get(i) ?? 0, 0.0022 * Math.sqrt(1 + carried[i]) + 0.0008));
      sk.order[i] = on[p] === i ? sk.order[p] : Math.min(9, sk.order[p] + 1);
      // (What grows on a new limb is no limb: how it divides is laid when the tree is finished.)
      if (this.least.size && !this.least.has(i)) sk.order[i] = Math.max(3, sk.order[i]);
      sk.limb[i] = sk.order[p] ? sk.limb[p] : i;
      sk.along[i] = sk.along[p] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
    }
    const made = withSprays(t, stay, nodes.length);
    nodes.forEach((node, i) => { made.nodeIndex[stay.length + i] = node; });
    return { twigs: made };
  }
}

/** A closed crown's limbs are calm over so much of its depth, an open one's in the sky between its pads over so much: a longer bend is the limb's own. */
const CALM = 0.1, CALM_IN_AIR = 0.25;
/**
 * Draw wood taut between what it leaves and what it bears, where it is `free` to move: a limb that sags, hooks or loops
 * comes in to the line it runs along, and a bend longer than `over` (m) stays, as the limb's own sweep. Its sprays go with it.
 */
function drawTaut(sk: Skeleton, t: TwigInstances, over: number, k: number, even: boolean, free: (i: number) => boolean = () => true): void {
  const n = sk.count, { x, y, z, parent } = sk, was = [x.slice(0, n), y.slice(0, n), z.slice(0, n)], on: number[][] = Array.from({ length: n }, () => []);
  // (A stub without a leaf comes off the finished tree: it holds nothing.)
  const is = leafy(sk, t.nodeIndex);
  for (let i = 0; i < n; i++) if (is[i] && parent[i] >= 0) on[parent[i]].push(i);
  const open = on.flatMap((c, i) => (sk.order[i] && c.length && free(i) ? [i] : []));
  // (Each piece pulls as its thickness: a thin branch does not draw the limb it leaves into a corner. And each is held a little where
  // it was. `even`: the wood before a place pulls it only as hard as all that goes on from there, so that a limb gets thinner over
  // the way it grew to, where its thick end would draw that way in.)
  const pull = new Float64Array(n), hold = new Float64Array(n), share = new Float64Array(n), thick = (i: number) => Math.max(1e-4, sk.radius[i]) ** 2;
  for (let i = 0; i < n; i++) {
    const p = parent[i], l = p < 0 ? 1 : Math.max(0.02, Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p])), w = even ? 1 : thick(i);
    [pull[i], hold[i]] = [w / l, (w * l) / over ** 2];
    const all = on[i].reduce((a, j) => a + thick(j), 0);
    for (const j of on[i]) share[j] = even ? thick(j) / all : 1;
  }
  // (From the tips in, then from the stem out: a pull runs the whole limb in one sweep.)
  for (let sweep = 0; sweep < 80; sweep++) {
    for (const i of open.reverse()) for (const [c, a] of [x, y, z].entries()) {
      let sum = pull[i] * a[parent[i]] + hold[i] * was[c][i], all = pull[i] + hold[i];
      for (const j of on[i]) {
        sum += share[j] * pull[j] * a[j];
        all += share[j] * pull[j];
      }
      a[i] += k * (sum / all - a[i]);
    }
  }
  for (let i = 0; i < t.count; i++) { const j = t.nodeIndex[i]; t.x[i] += x[j] - was[0][j]; t.y[i] += y[j] - was[1][j]; t.z[i] += z[j] - was[2][j]; }
}

/** How far wood may run through open air to its mass, in times its own radius: past it it is a wire, or a hook, and its sprays go. A branch to so many sprays (`WIRE_BEARS`) is no wire: it may run `WIRE_ANYWAY` times as far. */
const OPEN_AIR = 70, WIRE_BEARS = 20, WIRE_ANYWAY = 3;
/** Drop the sprays that hang so, on the wood from node `first` on. (A spruce's own shoots cross from tier to tier.) */
function dropHung(sk: Skeleton, t: TwigInstances, masses: readonly Mass[], first: number, k: number): TwigInstances {
  const air = new Float32Array(sk.count), alone = new Float32Array(sk.count), bears = sprayCount(sk, t);
  for (let i = first; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.radius[i] > 0.04) continue;
    const open = nearestMass(masses, sk.x[i], sk.y[i], sk.z[i])[1] > 1.1, far = open ? Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) / (OPEN_AIR * sk.radius[i]) : 0;
    air[i] = air[p] + far;
    alone[i] = bears[i] < WIRE_BEARS ? alone[p] + far : 0;
  }
  for (let i = 0; i < t.count; i++) if (alone[t.nodeIndex[i]] > 1 || air[t.nodeIndex[i]] > WIRE_ANYWAY) t.scale[i] *= 1 - k;
  return withSprays(t, Array.from(t.scale.keys()).filter((i) => t.scale[i] > 0.08));
}

/** How many sprays each node bears, on it and farther out. */
function sprayCount(sk: Skeleton, t: TwigInstances): Int32Array {
  const bears = new Int32Array(sk.count);
  for (let i = 0; i < t.count; i++) bears[t.nodeIndex[i]]++;
  for (let i = sk.count - 1; i >= 0; i--) if (sk.parent[i] >= 0) bears[sk.parent[i]] += bears[i];
  return bears;
}

/** Wood no thicker than this (m, radius) that runs so many times its own radius with no needles by it is a wire, if it bears fewer sprays than `WIRE_BEARS`. */
const WIRE_THIN = 0.03, WIRE = 90;
/** Below the leaves, against the sky, a wire is seen so many times as well: it may be that much shorter, and must bear that much more. */
const UNDER = 2;
/** How often the wood is laid and looked at: most trees are clean after three. */
const ROUNDS = 8;
/** And how often a broad crown's of clumps: later rounds take a few sprays each. */
export const BROAD_ROUNDS = 3;
/** How near a spray's middle stands to wood it clothes (m). */
const CLOTHES = 0.5;
/** The sprays at the ends of a tree's wires: thin branches seen bare against the sky under a flat-padded crown. */
function onWires({ skeleton: sk, cambium }: GrownTree): Set<number> {
  const t = cambium!.twigs, near = new Cubes(CLOTHES), at: Vec[] = [], bears = sprayCount(sk, t), bare = new Float32Array(sk.count), cut = new Uint8Array(sk.count);
  /** How low the leaves hang within a metre or so of a place. */
  const floor = new Map<string, number>(), column = (x: number, z: number) => `${Math.floor(x)},${Math.floor(z)}`;
  for (let i = 0; i < t.count; i++) {
    const e = 0.4 * t.scale[i], p: Vec = [t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]];
    at.push(p);
    near.put(i, ...p);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const c = column(p[0] + a, p[2] + b);
      floor.set(c, Math.min(floor.get(c) ?? Infinity, p[1]));
    }
  }
  const clothed = (x: number, y: number, z: number) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++)
      for (const i of near.at.get(near.key(x + a * CLOTHES, y + b * CLOTHES, z + c * CLOTHES)) ?? [])
        if (Math.hypot(at[i][0] - x, at[i][1] - y, at[i][2] - z) < CLOTHES) return true;
    return false;
  };
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || !sk.order[i]) continue;
    cut[i] = cut[p];
    const seen = sk.y[i] < (floor.get(column(sk.x[i], sk.z[i])) ?? Infinity) ? UNDER : 1;
    if (cut[i] || sk.radius[i] > WIRE_THIN || bears[i] >= WIRE_BEARS * seen || clothed(sk.x[i], sk.y[i], sk.z[i])) continue;
    bare[i] = bare[p] + (seen * Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p])) / (WIRE * sk.radius[i]);
    if (bare[i] > 1) cut[i] = 1;
  }
  return new Set(Array.from({ length: t.count }, (_, i) => i).filter((i) => cut[t.nodeIndex[i]]));
}

/**
 * A flat-padded tree without the few sprays that would hang on wires. The wood between its limbs and its leaves is laid
 * anew when it is finished (`lay`), and only there it shows which do: judged on the wood they grew on, a quarter of a
 * stone pine's leaves went, and its limbs stayed behind bare. What went leaves other wood to lay, so it is looked at again.
 */
export function withoutWires(tree: GrownTree, k: number, lay: (tree: GrownTree) => GrownTree, rounds = ROUNDS): GrownTree {
  for (let round = 0; round < rounds; round++) {
    const native = tree.cambium!, t = native.twigs, off = onWires(lay(tree));
    if (!off.size) break;
    const scale = t.scale.map((l, i) => (off.has(i) ? l * (1 - k) : l));
    tree = { ...tree, cambium: { ...native, twigs: withSprays({ ...t, scale }, Array.from(scale.keys()).filter((i) => scale[i] > 0.08)) } };
  }
  return tree;
}

/** Wood is a bare wire that goes so far without a fork (of the tree's height; less on one that is `wide` and not old) and bears fewer sprays than this (for that length; there, or than this share of all it has); what falls steeper than this from a limb hangs, and is none. */
const LONE_LIMB = 0.12, LONE_YOUNG = 0.1, LONE_SIDE = 0.14, LONE_BEARS = 12, LONE_SHARE = 0.026, LONE_FALL = -0.3;

/**
 * A tree that weeps with age without the few sprays for which a bare wire would leave its stem or go up from a limb of it: a
 * hoop or a rod clear of the crown. As on a flat-padded one, only the wood laid for them shows it. On a young one that was
 * asked to be `wide` its limbs reach far with little on them, and off a limb only what bears nothing all along goes. The
 * others are held to the stricter rule, a slim young one as well as an old one: on so few limbs each wire shows.
 */
export function withoutLoneLimbs(tree: GrownTree, laid: GrownTree, lay: (tree: GrownTree) => GrownTree, wide: boolean): GrownTree {
  for (let round = 0; round < ROUNDS; round++) {
    const sk = laid.skeleton, t = laid.cambium!.twigs, height = tree.size.height, bears = new Int32Array(sk.count), kids = new Int32Array(sk.count), run = new Float64Array(sk.count), lone = new Uint8Array(sk.count), off = new Uint8Array(sk.count), side = new Uint8Array(sk.count);
    for (let k = 0; k < t.count; k++) bears[t.nodeIndex[k]]++;
    const here = bears.slice();
    for (let i = sk.count - 1; i > 0; i--) if (sk.parent[i] >= 0) { bears[sk.parent[i]] += bears[i]; kids[sk.parent[i]]++; }
    // (A wire is found at its far end, and all it bears goes.)
    const wire = new Uint8Array(sk.count);
    for (let i = 1; i < sk.count; i++) {
      const p = sk.parent[i];
      if (p < 0 || sk.order[i] === 0) continue;
      const l = Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
      off[i] = sk.order[p] === 0 || (off[p] && kids[p] === 1) ? 1 : 0;
      // (Off a limb of a wide young tree, only wood that bears nothing all along is a wire.)
      side[i] = wide && sk.order[p] > 0 && (kids[p] > 1 || side[p]) ? 1 : 0;
      run[i] = (sk.order[p] === 0 || kids[p] > 1 || (side[i] && here[p]) ? 0 : run[p]) + (off[i] || sk.y[i] - sk.y[p] > LONE_FALL * l ? l : 0);
      if (run[i] > (!wide ? LONE_LIMB : side[i] ? LONE_SIDE : LONE_YOUNG) * height && bears[i] < (!wide ? (LONE_BEARS * run[i]) / (LONE_LIMB * height) : side[i] ? LONE_BEARS : Math.max(LONE_BEARS, LONE_SHARE * t.count))) for (let j = i; !wire[j]; j = sk.parent[j]) { wire[j] = 1; if (sk.order[sk.parent[j]] === 0 || kids[sk.parent[j]] > 1) break; }
    }
    for (let i = 1; i < sk.count; i++) lone[i] = wire[i] || (sk.parent[i] >= 0 && sk.order[i] > 0 && lone[sk.parent[i]]) ? 1 : 0;
    const stays = Array.from({ length: t.count }, (_, k) => k).filter((k) => !lone[t.nodeIndex[k]]);
    if (stays.length === t.count) break;
    tree = onlySprays(tree, stays);
    laid = lay(tree);
  }
  return laid;
}

/** The least window that is closed, beside the square of the crown's half width: a light crown keeps its many small ones. */
const HOLE = 0.0005;
/** The sides a closed crown is looked through from, over half a turn (level, one sees the same windows from behind). */
const SIDES = 12;
/** How steeply two looks in three go up (their rise by their run), one from each end: a crown is mostly seen from the ground. */
const UPWARD = 0.18;
/** How often it is looked through: a spray grows from the wood near its place, not quite where it was asked. */
const LOOKS = 3;
/** A gap this wide with no spray before or behind it is a window, and so far to each side of its line a spray's leaves close one, beside a middling spray's length. */
const WINDOW = 0.2, LEAFY = 0.1;
/** Wood so far below the highest place on its way out hangs, beside a middling spray's length, and a window there stays: with more sprays to bear, a thin branch that arched over became a thick hook (a Southern magnolia's low limbs). */
const HANGS = 0.8;
/**
 * Where one still sees right through a closed crown, a spray more on the face of the mass there. Each mass was closed by
 * itself, by how many sprays stand near a place on its face, and those are short and thin. Where their gaps fall behind
 * each other the sky shows. So it is looked through with its sprays in their places; what closed one side may do for the next.
 * `within`: the heights none is laid out of, for a tree smaller than its masses.
 */
function shutWindows(sk: Skeleton, t: TwigInstances, from: number[], masses: readonly Mass[], wide: number, median: number, rise: number, k: number, rng: Random, within: readonly [number, number] = [-Infinity, Infinity]): { twigs: TwigInstances; from: number[] } {
  const old = sk.count - from.length, cell = (WINDOW * median) / 3, half = Math.ceil((LEAFY * median) / cell), far = Math.max(...masses.map((m) => Math.hypot(m.x, m.z) + m.r));
  // (A picture of the crown for each side: `high` cells to a column, a border round it.)
  const foot = Math.min(...masses.map((m) => m.y - m.h)) - UPWARD * far, edge = half + 2, high = Math.ceil((Math.max(...masses.map((m) => m.y + m.h)) + UPWARD * far - foot) / cell) + 2 * edge, columns = Math.ceil((2 * far) / cell) + 2 * edge;
  const at = (u: number, y: number) => (Math.round((u + far) / cell) + edge) * high + Math.round((y - foot) / cell) + edge;
  const disc: number[] = [];
  for (let p = -half; p <= half; p++) for (let q = -half; q <= half; q++) if (Math.hypot(p, q) * cell <= LEAFY * median + 0.5 * cell) disc.push(p * high + q);
  for (let round = 0; round < LOOKS; round++) {
    const points: { mass: number; at: Vec; way: Vec; node: number }[] = [], wood = new Growth(sk), crest = new Float32Array(sk.count);
    for (let i = 0; i < sk.count; i++) { const p = sk.parent[i]; crest[i] = p >= 0 && sk.order[p] > 0 ? Math.max(crest[p], sk.y[i]) : sk.y[i]; }
    const hangs = (at: Vec) => { const [j] = wood.closest(at); return j < 0 || crest[j] - sk.y[j] > HANGS * median; };
    for (let side = 0; side < SIDES; side++) {
      // (`tilt`: how much a look climbs on its way, from the one end or the other.)
      const a = (side * Math.PI) / SIDES, ca = Math.cos(a), sa = Math.sin(a), tilt = [0, UPWARD, -UPWARD][side % 3], shut = new Uint8Array(columns * high);
      const cover = (x: number, y: number, z: number) => {
        const u = x * ca + z * sa, v = y + tilt * (z * ca - x * sa);
        if (Math.abs(u) > far || v < foot || v > foot + (high - 2 * edge) * cell) return;
        const o = at(u, v);
        for (const d of disc) shut[o + d] = 1;
      };
      for (let i = 0; i < t.count; i++) for (let f = 0.15; f < 0.95; f += 0.15) { const e = f * t.scale[i]; cover(t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]); }
      const closes = ({ at: [x, y, z], way }: { at: Vec; way: Vec }) => { for (let f = 0; f < 0.6; f += 0.15) cover(x - f * median * way[0], y - f * median * way[1], z - f * median * way[2]); };
      points.forEach(closes);
      const clear = (o: number) => { for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (shut[o + b * high + c]) return false; return true; };
      const gaps = new Map<number, { mass: number; u: number; up: number; ends: number[] }>();
      masses.forEach((m, mass) => {
        const mid = m.x * ca + m.z * sa, eye = m.y + tilt * (m.z * ca - m.x * sa), h2 = m.h * m.h, A = 1 / (m.r * m.r) + (tilt * tilt) / h2;
        const rows = Math.floor(Math.hypot(m.h, tilt * m.r) / cell), across = Math.floor(m.r / cell);
        for (let q = -rows; q <= rows; q++) for (let p = -across; p <= across; p++) {
          // (How near the look comes to the mass's middle, 1 its face, and where it goes in and out of it.)
          const u = p * cell, up = q * cell, B = (up * tilt) / h2, C = (u * u) / (m.r * m.r) + (up * up) / h2, f = Math.sqrt(Math.max(0, C - (B * B) / A)), o = at(mid + u, eye + up);
          if (f > 0.8 || gaps.has(o) || !clear(o)) continue;
          // (Under its lowest masses a crown is open: a spray there hangs below it on wood that sags.)
          if (up < -0.55 * m.h && !masses.some((n) => n.y < m.y - 0.3 * m.h && Math.abs(n.x * ca + n.z * sa - mid - u) < 0.8 * n.r)) continue;
          const deep = Math.sqrt((0.9 - f * f) / A);
          gaps.set(o, { mass, u, up, ends: [B / A + deep, B / A - deep] });
        }
      });
      const seen = new Set<number>();
      for (const first of gaps.keys()) {
        if (seen.has(first)) continue;
        const hole = [first];
        seen.add(first);
        for (let i = 0; i < hole.length; i++) for (const o of [hole[i] - high, hole[i] + high, hole[i] - 1, hole[i] + 1]) if (gaps.has(o) && !seen.has(o)) { seen.add(o); hole.push(o); }
        if (hole.length * cell * cell < HOLE * wide * wide) continue;
        for (const o of hole) {
          if (!clear(o)) continue;
          const { mass, u, up, ends } = gaps.get(o)!, m = masses[mass];
          for (const w of ends) {
            const x = m.x + u * ca - w * sa, y = m.y + up - w * tilt, z = m.z + u * sa + w * ca;
            if (y < within[0] || y > within[1] || masses.some((n, j) => j !== mass && outOf(n, x, y, z) < 0.82) || hangs([x, y, z])) continue;
            const point = { mass, at: [x, y, z] as Vec, way: facing(m, x, y, z), node: -1 };
            points.push(point);
            closes(point);
            break;
          }
        }
      }
    }
    if (!points.length) break;
    const more = branchOut(sk, t, Array.from({ length: t.count }, (_, i) => i), points, [], 1.1 * median, Infinity, rng);
    points.forEach((p, i) => {
      dress(more.twigs, more.first + i, p.at, p.way, rise, median, sk, rng);
      light(more.twigs, more.first + i, masses, p.mass, 1, k);
    });
    // (Where new wood stands on new wood, the wood of the tree's own under both.)
    for (const j of more.from) from.push(j < old ? j : from[j - old]);
    t = more.twigs;
  }
  return { twigs: t, from };
}

/** A new spray, from its node toward its point and a little out of its mass, its top side up; `rise` turns it upward, as a pine's shoots stand. */
function dress(t: TwigInstances, i: number, at: Vec, way: Vec, rise: number, median: number, sk: Skeleton, rng: Random, least = 0.62): void {
  const j = t.nodeIndex[i], len = Math.hypot(at[0] - sk.x[j], at[1] - sk.y[j], at[2] - sk.z[j]) || 1;
  const x = (at[0] - sk.x[j]) / len + 0.25 * way[0], y = (at[1] - sk.y[j]) / len + 0.25 * way[1] + rise + rng.range(-0.08, 0.12), z = (at[2] - sk.z[j]) / len + 0.25 * way[2], d = Math.hypot(x, y, z) || 1;
  [t.x[i], t.y[i], t.z[i]] = [sk.x[j], sk.y[j], sk.z[j]];
  [t.dx[i], t.dy[i], t.dz[i]] = [x / d, y / d, z / d];
  t.boneT[i] = 1;
  t.scale[i] = clamp(len * 1.02, least * median, 1.1 * median);
  const up: Vec = [0.4 * way[0], 0.4 * way[1] + 0.8, 0.4 * way[2]], along = up[0] * t.dx[i] + up[1] * t.dy[i] + up[2] * t.dz[i];
  const ux = up[0] - along * t.dx[i], uy = up[1] - along * t.dy[i], uz = up[2] - along * t.dz[i], ul = Math.hypot(ux, uy, uz) || 1;
  [t.upx[i], t.upy[i], t.upz[i]] = [ux / ul, uy / ul, uz / ul];
  t.variant[i] = Math.floor(rng.next() * 3);
  t.crownShell[i] = 0.9;
  // (Nothing of its own to be lit by before: `light` mixes from these.)
  t.sky[i] = 0.8;
  t.lobeNy[i] = 1;
  t.sunVis4.fill(0.8, 4 * i, 4 * i + 4);
}

/** Light a spray as part of its mass: facing as the mass does there, in the shade the other masses throw on it. */
function light(t: TwigInstances, i: number, masses: readonly Mass[], own: number, out: number, k: number): void {
  const e = 0.4 * t.scale[i], x = t.x[i], y = t.y[i], z = t.z[i];
  const way = facing(masses[own], x + e * t.dx[i], y + e * t.dy[i], z + e * t.dz[i]);
  const deep = 0.5 + 0.5 * smooth(0.45, 0.95, out), mix = (a: number, b: number) => a + (b - a) * k;
  const open = 0.45 * through(masses, own, x, y, z, [0, 1, 0]) + 0.55 * through(masses, own, x, y, z, [0.8 * way[0], Math.max(0.25, way[1]), 0.8 * way[2]]);
  t.lobeNx[i] = mix(t.lobeNx[i], way[0]);
  t.lobeNy[i] = mix(t.lobeNy[i], way[1]);
  t.lobeNz[i] = mix(t.lobeNz[i], way[2]);
  t.sky[i] = mix(t.sky[i], clamp(0.1 + 0.9 * (0.12 + 0.88 * smooth(-0.5, 0.85, way[1])) * open * deep, 0.05, 1));
  // (Leaves on a mass's underside have the sun on their far side, and let some of it through.)
  const lit = 0.34 * (1 - smooth(-0.6, 0.25, way[1])) * smooth(0.4, 0.9, out);
  for (let c = 0; c < 4; c++) {
    const s = SUNS[c], sun = clamp(smooth(-0.35, 0.55, way[0] * s[0] + way[1] * s[1] + way[2] * s[2]) * through(masses, own, x, y, z, s as Vec) * deep, 0.02, 1);
    t.sunVis4[4 * i + c] = mix(t.sunVis4[4 * i + c], Math.max(sun, lit));
  }
}

/** Set a new spray on its node: which way it points, its top side, how long it is. Nothing of its own to be lit by before: `light` mixes from these. */
function lay(t: TwigInstances, i: number, sk: Skeleton, way: Vec, top: Vec, scale: number, rng: Random): void {
  const j = t.nodeIndex[i], d = Math.hypot(...way) || 1, dir: Vec = [way[0] / d, way[1] / d, way[2] / d];
  [t.x[i], t.y[i], t.z[i]] = [sk.x[j], sk.y[j], sk.z[j]];
  [t.dx[i], t.dy[i], t.dz[i]] = dir;
  const along = top[0] * dir[0] + top[1] * dir[1] + top[2] * dir[2], up: Vec = [top[0] - along * dir[0], top[1] - along * dir[1], top[2] - along * dir[2]], ul = Math.hypot(...up) || 1;
  [t.upx[i], t.upy[i], t.upz[i]] = [up[0] / ul, up[1] / ul, up[2] / ul];
  t.boneT[i] = 1;
  t.scale[i] = scale;
  t.variant[i] = Math.floor(rng.next() * 3);
  t.crownShell[i] = 0.9;
  t.sky[i] = 0.8;
  t.lobeNy[i] = 1;
  t.sunVis4.fill(0.8, 4 * i, 4 * i + 4);
}

/** Wood that falls steeper than this, and thinner than `STRAND_THIN` (m, radius), is a hanging strand, and all on it. */
const STRAND_FALL = -0.6, STRAND_THIN = 0.02;

/**
 * A weeping crown made ideal. The limbs are drawn to the dome and each strand goes with the branch it hangs from. Strands
 * that reach the crown's foot are let down or taken up to an even hem; where the dome is bare new ones are grown over it.
 * They fall from billows, each lit as one form with what hangs under it.
 */
function idealizeCurtain(sk: Skeleton, t: TwigInstances, height: number, base: number, rng: Random, r: Recipe, k: number, slope?: Slope): { twigs: TwigInstances; from: number[] } {
  const n = t.count, old = sk.count, median = Float32Array.from(t.scale).sort()[n >> 1], line = domeOver(t, height - 0.2, base, r, slope), { cx, cz, wide, mid } = line, clear = slope && clearOfHill(slope, line);
  const off = Array.from({ length: n }, (_, i): Vec => { const j = t.nodeIndex[i]; return [t.x[i] - sk.x[j], t.y[i] - sk.y[j], t.z[i] - sk.z[j]]; });
  /** The node each strand hangs from, for the nodes on one; -1 off them. */
  const root = new Int32Array(old).fill(-1);
  for (let i = 0; i < old; i++) {
    const p = sk.parent[i];
    if (p < 0 || !sk.order[i]) continue;
    if (root[p] >= 0) root[i] = root[p];
    else if (sk.radius[i] < STRAND_THIN && (sk.y[i] - sk.y[p]) / (Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) || 1) < STRAND_FALL) root[i] = p;
  }
  // The kinks of its growing come out of the limbs first, and the strands go with them.
  const grew = [sk.x.slice(0, old), sk.y.slice(0, old), sk.z.slice(0, old)];
  drawTaut(sk, t, CALM * (height - base), k, true, (i) => root[i] < 0);
  for (let i = 0; i < old; i++) if (root[i] >= 0) for (const [c, a] of [sk.x, sk.y, sk.z].entries()) a[i] = grew[c][i] + a[root[i]] - grew[c][root[i]];
  // How far its limbs reach each way, smoothed, and drawn to the dome from there.
  const reach = new Float64Array(AROUND).fill(0), at = [sk.x.slice(0, old), sk.y.slice(0, old), sk.z.slice(0, old)];
  const place = (i: number) => line.bearing(at[0][i], at[1][i], at[2][i]);
  for (let i = 0; i < old; i++) if (sk.order[i] && root[i] < 0) {
    const [d, a, b] = place(i), f = d / line.ideal(b);
    for (let q = -3; q <= 3; q++) { const c = (Math.floor(a) + q + AROUND) % AROUND; reach[c] = Math.max(reach[c], f * (1 - 0.05 * Math.abs(q))); }
  }
  const move = new Float64Array(3 * old);
  for (let i = 0; i < old; i++) {
    if (!sk.order[i] || root[i] >= 0) continue;
    const [d, a, b] = place(i), full = line.ideal(b);
    if (d < 1e-3) continue;
    const f = d / full, now = 0.5 * (reach[Math.floor(a) % AROUND] + 1), to = Math.min(0.9, f / Math.max(0.4, now)), w = k * r.dome * smooth(0.2, 0.8, f), s = 1 + w * (to / f - 1);
    const px = cx + (sk.x[i] - cx) * s, py = mid + (sk.y[i] - mid) * s, pz = cz + (sk.z[i] - cz) * s, [tx, , tz] = clear ? clear(px, py, pz, HILL_ROOM) : [px, py, pz];
    move.set([tx - sk.x[i], py - sk.y[i], tz - sk.z[i]], 3 * i);
  }
  moveWood(sk, move, (i) => root[i] >= 0);
  // The crown's billows, each with a fall of strands of its own.
  let billows = domeMasses((up) => line.ideal((up / Math.PI + 0.5) * UP), wide, cx, mid, cz, median, r, rng);
  if (slope) billows = massesClear(billows, slope, line);
  const under = (x: number, z: number): [Mass, number] => {
    let best = billows[0], least = Infinity;
    for (const m of billows) { const d = Math.hypot(x - m.x, z - m.z) / m.r; if (d < least) [least, best] = [d, m]; }
    return [best, least];
  };
  // Each strand's foot, its sprays counted.
  const foot = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    if (root[j] >= 0) foot.set(root[j], Math.min(foot.get(root[j]) ?? Infinity, sk.y[j] + off[i][1] + 0.9 * t.scale[i] * t.dy[i]));
  }
  const falls = [...foot].map(([j, y]) => sk.y[j] - y).sort((a, b) => a - b), fall = falls[Math.floor(0.7 * falls.length)] ?? 2;
  // (Longest under a billow's middle, so that each ends in a point.)
  const hem = (x: number, z: number) => riseAt(slope, x, z) + base + height * (0.015 + 0.09 * Math.min(1.3, under(x, z)[1]) ** 2);
  for (let i = 0; i < old; i++) {
    const j = root[i];
    if (j < 0 || sk.y[i] >= sk.y[j]) continue;
    const low = foot.get(j) ?? sk.y[j], to = hem(sk.x[j], sk.z[j]);
    // (Those that end well over the hem are the upper tiers of the fountain, and stay.)
    const near = 1 - smooth(0.16 * height, 0.3 * height, low - to), s = 1 + k * near * (clamp((sk.y[j] - to) / Math.max(0.3, sk.y[j] - low), 0.5, 1.5) - 1);
    sk.y[i] = sk.y[j] + (sk.y[i] - sk.y[j]) * s;
  }
  const stay: number[] = [], cover = new Cubes(0.7);
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    [t.x[i], t.y[i], t.z[i]] = [sk.x[j] + off[i][0], sk.y[j] + off[i][1], sk.z[j] + off[i][2]];
    // (A strand of its own that hangs clear of every billow is a stray.)
    if (root[j] >= 0 && under(t.x[i], t.z[i])[1] > 1.08) t.scale[i] *= 1 - k;
    else if (Math.hypot(t.x[i] - cx, t.z[i] - cz) < 0.55 * wide && t.y[i] < mid + 0.45 * (height - mid) && rng.next() < 0.6 * k) t.scale[i] = 0;
    if (t.scale[i] <= 0.08) continue;
    stay.push(i);
    const e = 0.4 * t.scale[i];
    cover.put(i, t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
  }

  // New strands from the bare places of the dome: out over it, then straight down.
  const w = new Growth(sk, (i) => sk.order[i] > 0 && root[i] < 0), nodes: number[] = [], ways: Vec[] = [];
  const apart = 0.62 / Math.sqrt(Math.max(0.05, k)), spots = Math.round((2 * Math.PI * wide * (0.5 * (height - mid) + 0.5 * wide)) / (apart * apart));
  for (let i = 0; i < spots; i++) {
    const u = 1 - (i + 0.5) / spots, a = i * 2.399963 + rng.range(-0.2, 0.2), way: Vec = [Math.cos(a) * Math.sqrt(1 - u * u), u, Math.sin(a) * Math.sqrt(1 - u * u)];
    // The farthest face of a billow that way; a cleft between two lies deeper.
    let d = 0, on = billows[0];
    for (const m of billows) { const e = leaves(m, cx, mid, cz, way); if (e > d) [d, on] = [e, m]; }
    if (d <= 0) continue;
    d *= rng.range(0.94, 1);
    const p: Vec = [cx + way[0] * d, mid + way[1] * d, cz + way[2] * d], face = facing(on, ...p), flat = Math.hypot(face[0], face[2]) || 1, out: Vec = [face[0] / flat, 0, face[2] / flat];
    if (cover.count(...p) >= 2) continue;
    // (From wood that lies in under it: a branch does not come back in, or down, to a strand.)
    const [j, far] = w.closest(p, (i) => Math.max(0, w.y[i] - p[1]) + Math.max(0, Math.hypot(w.x[i] - cx, w.z[i] - cz) - Math.hypot(p[0] - cx, p[2] - cz)));
    if (j < 0 || far > 0.4 * wide) continue;
    let node = w.arch(j, p, 0.4), [x, y, z] = [w.x[node], w.y[node], w.z[node]];
    // (The twig it hangs from is leafy too where it comes out of the crown.)
    for (let c = 0, q = node; c < 3 && q >= old; c++, q = w.parent[q]) {
      nodes.push(q);
      ways.push([0.6 * out[0] + rng.range(-0.4, 0.4), -1, 0.6 * out[2] + rng.range(-0.4, 0.4)]);
    }
    const end = Math.max(hem(x, z) + 0.8 * median, y - fall * rng.range(0.6, 1.1) * (1.15 - 0.35 * Math.min(1, under(x, z)[1]))), step = 0.32;
    for (let slope = clamp(1.1 * on.r - 0.6, 0.5, 2) * Math.max(0, face[1]); y > end; slope *= 0.7) {
      // (It lies on the billow while that is flat, and leaves it for the ground.)
      const c = step / Math.hypot(1, slope);
      [x, y, z] = [x + out[0] * slope * c + rng.range(-0.015, 0.015), y - c, z + out[2] * slope * c + rng.range(-0.015, 0.015)];
      node = w.add(node, x, y, z, 0.0016, false);
      nodes.push(node);
      ways.push([0.7 * out[0] * slope + rng.range(-0.1, 0.1), -1, 0.7 * out[2] * slope + rng.range(-0.1, 0.1)]);
      cover.put(-1, x, y - 0.4 * median, z);
    }
  }
  const { twigs } = w.settle(t, stay, nodes);
  nodes.forEach((_, i) => { const j = nodes[i]; lay(twigs, stay.length + i, sk, ways[i], [sk.x[j] - cx, 0.1, sk.z[j] - cz], median * rng.range(0.8, 1.05), rng); });

  // (On a steep hill a low one may have no billow that clears it: then its light is the one it grew in.)
  const tresses = columns(twigs, billows, under);
  if (!tresses.length) return { twigs, from: w.from };
  for (let i = 0; i < twigs.count; i++) {
    const e = 0.4 * twigs.scale[i], [l, v] = nearestMass(tresses, twigs.x[i] + e * twigs.dx[i], twigs.y[i] + e * twigs.dy[i], twigs.z[i] + e * twigs.dz[i]);
    light(twigs, i, tresses, l, clamp(v, 0, 1), k);
  }
  return { twigs, from: w.from };
}

/** The columns the billows and what falls from them fill. */
function columns(t: TwigInstances, billows: readonly Mass[], under: (x: number, z: number) => [Mass, number]): Mass[] {
  const span = new Map(billows.map((m) => [m, [m.y + m.h, m.y]] as [Mass, [number, number]]));
  for (let i = 0; i < t.count; i++) {
    const [m, d] = under(t.x[i], t.z[i]), s = span.get(m)!;
    if (d < 1) s[1] = Math.min(s[1], t.y[i] + 0.8 * t.scale[i] * t.dy[i]);
  }
  return [...span].map(([m, [high, low]]) => { const y = 0.7 * high + 0.3 * low; return { x: m.x, y, z: m.z, r: 1.05 * m.r, h: high - y, b: 1.15 * (y - low) }; });
}

/** How far from a place the way out of a mass is, 0 where the way does not meet it. */
function leaves(m: Mass, x: number, y: number, z: number, d: Vec): number {
  const high = 0.5 * (m.h + m.b), ox = (x - m.x) / m.r, oy = (y - m.y) / high, oz = (z - m.z) / m.r, vx = d[0] / m.r, vy = d[1] / high, vz = d[2] / m.r;
  const a = vx * vx + vy * vy + vz * vz, b = ox * vx + oy * vy + oz * vz, disc = b * b - a * (ox * ox + oy * oy + oz * oz - 1);
  return disc < 0 ? 0 : Math.max(0, (Math.sqrt(disc) - b) / a);
}
