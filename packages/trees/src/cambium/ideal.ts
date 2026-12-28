// A grown tree made ideal: its crown drawn into a clean outline and gathered into leaf masses, each lit as one form.
// For games and pictures that want the specimen a painter would draw. Off unless asked for (`CambiumGrowthOptions.ideal`).
import { Random, hashSeed } from "../random.ts";
import type { Skeleton, TwigInstances } from "../tree.ts";
import { type Slope } from "../stand.ts";
import { type CambiumDna, hasBroadShoots } from "./dna.ts";
import { riseAt } from "./slope.ts";

/** A mass of leaves: a flattened ball, `r` wide, `h` high from its middle and `b` deep below it. */
interface Mass { x: number; y: number; z: number; r: number; h: number; b: number }
type Vec = [number, number, number];

/** How one kind of crown is made ideal. */
interface Recipe {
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
  /** Its masses are flat pads over an umbrella, each over wood of the tree's own. */
  pads: boolean;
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

const DOME: Recipe = { dome: 1, round: 2.05, masses: 1.35, hung: false, spire: false, pads: false, apart: 1, flat: 0.82, rough: 1, fill: 1, rise: 0 };
/** An old pine's flat pads, with sky between them. The dome's recipe made a round broadleaf of it. */
const PADS: Recipe = { dome: 0.7, round: 2.15, masses: 1, hung: false, spire: false, pads: true, apart: 1.5, flat: 0.8, rough: 0.35, fill: 1.9, rise: 0.45 };

/** A spruce's cone, its boughs in tiers with a dark line between them. */
const SPIRE: Recipe = { dome: 1, round: 2, masses: 1, hung: false, spire: true, pads: false, apart: 1, flat: 1, rough: 0.5, fill: 0.8, rise: -0.12 };

/** A weeping willow's or a birch's fountain. */
const HUNG: Recipe = { dome: 0.9, round: 2, masses: 0.55, hung: true, spire: false, pads: false, apart: 1, flat: 1, rough: 0, fill: 1, rise: 0 };

/** A white or a crack willow's billows, its long-leaved shoots nodding out of them. */
const NODDING: Recipe = { ...DOME, masses: 0.8, flat: 0.95, rough: 0.35, fill: 1.5, rise: -0.3 };
/** A gum's round clouds of hanging leaves at the ends of its bare limbs, with sky between them. */
const CLOUDS: Recipe = { ...DOME, masses: 1.1, apart: 1.45, flat: 1.05, rough: 0.35, fill: 2, rise: -0.45 };

/** A broad crown whose boughs keep well apart (a madrone's, a bigleaf maple's): each carries its own leaves, its limbs seen between them. */
const AIRY: Recipe = { ...DOME, dome: 0.7, masses: 1.5, apart: 1.35, flat: 1, rough: 0.6, fill: 1.6, rise: 0.1 };
/** `boughShyness` from which a broad crown is drawn airy. No closed-crowned kind comes near it (a plane's is 0.88). */
const APART = 0.93;

/** The recipe a tree's own form asks for. None for the forms none was drawn for: columns, palms, shrubs, leaves that hang on limbs that do not. */
export function idealRecipe(dna: CambiumDna): Recipe | undefined {
  if (dna.isMonocotPalm || dna.basalStems > 1) return undefined;
  // (A gum's limbs rise close to its stem, as a column's do; its leaves hang all the same.)
  if (dna.twigForm === "pendulous-lance" && dna.leafDroop > 0.7 && dna.curtainLength < 0.6) return CLOUDS;
  if ((dna.appressedHabit ?? 0) > 0) return undefined;
  if ((dna.crownEnvelope ?? 0) > 0) return SPIRE;
  if (dna.curtainOrder <= 4 && dna.curtainLength > 0.6) return HUNG;
  if (dna.twigForm === "pine-tuft") return PADS;
  if (dna.twigForm === "pendulous-lance") return NODDING;
  return hasBroadShoots(dna) ? ((dna.boughShyness ?? 0) >= APART ? AIRY : DOME) : undefined;
}

/** `gnarl` above which a broadleaf's limbs are too crooked for an ideal one (an oak's 1, a sweet chestnut's 0.64). A beech's (0.3) are not. */
const CROOKED = 0.6;

/** The genes that change on the way to an ideal tree. A willow's or a gum's: an upright stem. A crooked broadleaf's: longer, calmer lines, limbs that rise, a clear stem. `k` how far, 0..1. */
export function idealGenes(dna: CambiumDna, k: number): Partial<CambiumDna> {
  const most = (v: number | undefined, goal: number) => (v ?? 0) + (Math.min(v ?? 0, goal) - (v ?? 0)) * k, r = idealRecipe(dna);
  // (A dome stands over its stem: a willow's lean left one side of it to thin wands.)
  if (r === NODDING || r === CLOUDS) return { trunkLeanDeg: most(dna.trunkLeanDeg, 2), woodCrook: most(dna.woodCrook, 0.4) };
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

/** How near the hill the wood of a drawn crown comes (m). */
const HILL_ROOM = 0.35;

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
  cx *= 0.35 / n;
  cz *= 0.35 / n;
  if (slope) {
    // (As far down the hill as the crown has grown: that is its shape there, and no chance of one tree's.)
    const down = -riseAt(slope, cx, cz) / (slope[0] ** 2 + slope[1] ** 2);
    if (down > 0) [cx, cz] = [cx - (0.65 / 0.35) * down * slope[0], cz - (0.65 / 0.35) * down * slope[1]];
  }
  // (A curtain hangs a little inside the billows' faces, and few sprays stand at the very edge of a pad.)
  const wide = (r.hung || r.apart > 1 || r === NODDING ? 1.12 : 1) * Float32Array.from({ length: n }, (_, i) => Math.hypot(t.x[i] - cx, t.z[i] - cz)).sort()[Math.floor(0.95 * n)];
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

/** A cone round the stem, wherever it leans, a little drawn in at its foot. As wide as the tree's own boughs reach. */
function coneRoundStem(sk: Skeleton, t: TwigInstances, height: number, base: number): Outline {
  const stem: Vec[] = [];
  for (let i = 0; i < sk.count; i++) if (!sk.order[i]) stem.push([sk.x[i], sk.y[i], sk.z[i]]);
  stem.sort((a, b) => a[1] - b[1]);
  const from = (y: number): Vec => {
    let i = 1;
    while (i < stem.length - 1 && stem[i][1] < y) i++;
    const a = stem[i - 1], b = stem[i], f = clamp((y - a[1]) / Math.max(1e-6, b[1] - a[1]), 0, 1);
    return [a[0] + (b[0] - a[0]) * f, y, a[2] + (b[2] - a[2]) * f];
  };
  const shape = (up: number) => { const f = clamp(up / UP, 0, 1); return Math.max(0.03, (1 - f) ** 0.92 * (0.8 + 0.2 * smooth(0, 0.09, f))); };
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
  line.wide = reach[reach.length >> 1] ?? 1;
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
  const open = r.apart > 1, line = r.spire ? coneRoundStem(sk, t, height, base) : domeOver(t, height, base, r, slope), clear = slope && clearOfHill(slope, line);
  const { cx, cz, wide, mid, ideal, bearing } = line;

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
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i]) continue;
    const x = sk.x[i], y = sk.y[i], z = sk.z[i], [d, a, b] = bearing(x, y, z), now = own(a, b);
    if (now < 0.5 || d < 1e-3) continue;
    const f = d / now, far = f <= 0.92 ? f : 0.92 + 0.12 * (1 - Math.exp(-(f - 0.92) / 0.12));
    // (Where the crown hardly reaches a way at all, the wood there is not thrown out while its neighbour stays.)
    const w = k * r.dome * smooth(0.25, 0.95, f) * smooth(0.5, 1.5, now) * (r.spire ? 1 : Math.max(smooth(0.08 * wide, 0.3 * wide, Math.hypot(x - cx, z - cz)), smooth(0.3, 0.8, (y - mid) / (height - mid))));
    const s = 1 + w * ((far * ideal(b)) / d - 1), [ox, oy, oz] = line.from(y);
    sk.x[i] = ox + (x - ox) * s;
    sk.y[i] = oy + (y - oy) * s;
    sk.z[i] = oz + (z - oz) * s;
    if (clear) [sk.x[i], , sk.z[i]] = clear(sk.x[i], sk.y[i], sk.z[i], HILL_ROOM);
  }
  for (let i = 0; i < n; i++) { const j = t.nodeIndex[i]; t.x[i] = sk.x[j] + off[i][0]; t.y[i] = sk.y[j] + off[i][1]; t.z[i] = sk.z[j] + off[i][2]; }

  let masses = r.spire ? tierMasses(line, height, base, median, rng) : r.pads ? padMasses(t, wide, cx, cz, base, height, r, rng) : domeMasses((up) => ideal((up / Math.PI + 0.5) * UP), wide, cx, mid, cz, median, r, rng);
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
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i] || sk.radius[i] > 0.05) continue;
    const [l, v] = nearestMass(masses, sk.x[i], sk.y[i], sk.z[i]), f = outer(i), m = masses[l];
    if (v <= 0.92 || f < (open ? 0.35 : 0.6)) continue;
    const s = 1 - k * (open ? smooth(0.35, 0.6, f) : smooth(0.6, 0.85, f)) * (1 - smooth(0.03, 0.05, sk.radius[i])) * (1 - 0.92 / v) * Math.min(1, 1.6 / Math.max(0.01, (v - 0.92) * m.r));
    sk.x[i] = m.x + (sk.x[i] - m.x) * s;
    sk.y[i] = m.y + (sk.y[i] - m.y) * s;
    sk.z[i] = m.z + (sk.z[i] - m.z) * s;
  }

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
    else if (v < 0.72 && rng.next() < (open ? 0.3 : 0.75) * k) t.scale[i] = 0;
    if (t.scale[i] > 0.08) stay.push(i);
  }

  // Each mass closed with sprays over its face, where it has none of its own.
  const faces = new Cubes(0.6), points: { mass: number; at: Vec; way: Vec; node: number }[] = [];
  for (const i of stay) if (out[i] > 0.75) { const e = 0.5 * t.scale[i]; faces.put(i, t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]); }
  const step = 0.78 / Math.sqrt(Math.max(0.05, r.fill * k));
  masses.forEach((m, mass) => {
    const count = Math.round((4 * Math.PI * m.r * m.r * 0.85) / (step * step));
    for (let i = 0; i < count; i++) {
      const u = 1 - (2 * (i + 0.5)) / count, a = i * 2.399963 + rng.range(-0.3, 0.3), h = Math.sqrt(1 - u * u);
      const bump = 0.09 * r.rough * (Math.sin(a * 3.1 + mass) + Math.sin(u * 7.3 + a * 1.7 + 2 * mass)), f = rng.range(0.92 - 0.16 * r.rough, 0.99 + 0.1 * r.rough) + bump;
      if (u < (r.pads ? -0.2 : -0.55)) continue;
      const x = m.x + Math.cos(a) * h * m.r * f, y = m.y + u * m.h * f, z = m.z + Math.sin(a) * h * m.r * f;
      if (faces.count(x, y, z) >= 2 || masses.some((o, j) => j !== mass && outOf(o, x, y, z) < 0.82)) continue;
      faces.put(-1, x, y, z);
      points.push({ mass, at: [x, y, z], way: facing(m, x, y, z), node: -1 });
    }
  });

  const { from, twigs, first } = branchOut(sk, t, stay, points, r.spire ? boughsFor(sk, masses, line) : [], 1.1 * median, open ? 0.9 * masses[0].r : Infinity, rng, open ? leafy(sk, stay.map((i) => t.nodeIndex[i])) : undefined);
  if (open) drawTaut(sk, twigs, masses, k);
  for (let i = 0; i < points.length; i++) dress(twigs, first + i, points[i].at, points[i].way, r.rise, median, sk, rng);
  for (let i = 0; i < twigs.count; i++) {
    const old = i < first ? stay[i] : -1;
    light(twigs, i, masses, old < 0 ? points[i - first].mass : inMass[old], old < 0 ? 1 : out[old], k);
  }
  if (open || r.spire) {
    const held = dropHung(sk, twigs, masses, r.spire ? sk.count - from.length : 0, k);
    return { twigs: r.pads ? dropWires(sk, held, k) : held, from };
  }
  return { twigs, from };
}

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

/**
 * Flat pads in rings over an umbrella, rounded above and nearly level below. A tall crown's stand apart, with sky between
 * them; a low wide one's (a stone pine's) close to one roof. Each ring is turned, and each pad moved a little, to lie
 * over foliage the tree has there, so that limbs of its own carry it.
 */
function padMasses(t: TwigInstances, wide: number, cx: number, cz: number, base: number, height: number, r: Recipe, rng: Random): Mass[] {
  const span = height - base, unit = 0.38 * Math.min(wide, 0.9 * span), rim = base + 0.52 * unit, tall = height - rim;
  const open = smooth(0.7, 1.05, span / wide), apart = unit * (1.15 + 0.4 * open), masses: Mass[] = [];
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

/** A bough to grow: from a node of the stem to a place. */
interface Bough { stem: number; to: Vec }

/** A bough for each mass that no limb of the tree's own reaches, from the stem a little over it. */
function boughsFor(sk: Skeleton, masses: readonly Mass[], line: Outline): Bough[] {
  const held = new Uint8Array(masses.length), stem: number[] = [];
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i]) stem.push(i);
    else if (sk.radius[i] > 0.007) masses.forEach((m, l) => { if (outOf(m, sk.x[i], sk.y[i], sk.z[i]) < 0.45) held[l] = 1; });
  }
  return masses.flatMap((m, l) => {
    if (held[l] || !stem.length) return [];
    const [ox, , oz] = line.from(m.y), far = Math.hypot(m.x - ox, m.z - oz), high = m.y + 0.1 * far;
    if (far < 0.4) return [];
    const at = stem.reduce((a, b) => (Math.abs(sk.y[b] - high) < Math.abs(sk.y[a] - high) ? b : a)), out = 1 + (0.45 * m.r) / far;
    return [{ stem: at, to: [ox + (m.x - ox) * out, m.y - 0.1 * m.b, oz + (m.z - oz) * out] as Vec }];
  });
}

/**
 * Give every point a node to stand on: the nearest, or the end of a fine branch grown toward it where the nearest is
 * more than a spray (`long`) away. The `boughs` are grown first. A point with no wood within `longest` of it is left out, and
 * so is wood that is not `leafy`: a dead stub would send wires to a mass. The new sprays have room after the kept.
 */
function branchOut(sk: Skeleton, t: TwigInstances, stay: readonly number[], points: { at: Vec; node: number }[], boughs: readonly Bough[], long: number, longest: number, rng: Random, leafy?: Uint8Array) {
  const w = new Growth(sk, (i) => sk.order[i] > 0 && (!leafy || leafy[i] > 0));
  for (const { stem, to } of boughs) {
    const { x, y, z } = w, len = Math.hypot(to[0] - x[stem], to[1] - y[stem], to[2] - z[stem]), steps = Math.max(2, Math.ceil(len / 0.45)), bend = rng.range(-0.05, 0.05) * len;
    const across: Vec = [-(to[2] - z[stem]) / len, 0, (to[0] - x[stem]) / len];
    let p = stem;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps, bow = 4 * f * (1 - f);
      p = w.add(p, x[stem] + (to[0] - x[stem]) * f + across[0] * bow * bend, y[stem] + (to[1] - y[stem]) * f + 0.05 * len * bow, z[stem] + (to[2] - z[stem]) * f + across[2] * bow * bend, (0.007 + 0.0055 * len) * (1 - 0.8 * f) + 0.002);
    }
  }
  // (The nearest to wood first, so that a branch grown for one carries those past it.)
  const inTurn = points.map((p) => ({ p, d: w.closest(p.at)[1] })).sort((a, b) => a.d - b.d);
  points.length = 0;
  for (const { p } of inTurn) {
    const [j, d] = w.closest(p.at);
    if (j < 0 || d > longest) continue;
    p.node = w.toward(j, p.at, long, 0.55, rng);
    points.push(p);
  }
  return { ...w.settle(t, stay, points.map((p) => p.node)), from: w.from, first: stay.length };
}

/** The nodes with a spray on them or farther out, from the nodes the sprays stand on. */
function leafy(sk: Skeleton, nodes: Iterable<number>): Uint8Array {
  const is = new Uint8Array(sk.count);
  for (const j of nodes) is[j] = 1;
  for (let i = sk.count - 1; i > 0; i--) if (is[i] && sk.parent[i] >= 0) is[sk.parent[i]] = 1;
  return is;
}

/** The sprays that `stay`, with room for `more` after them. */
function pick(t: TwigInstances, stay: readonly number[], more = 0): TwigInstances {
  const count = stay.length + more, twigs = { count } as unknown as Record<string, unknown>;
  for (const [name, a] of Object.entries(t) as [string, unknown][]) {
    if (!ArrayBuffer.isView(a)) continue;
    const was = a as Float32Array, w = was.length / t.count, b = new (was.constructor as new (n: number) => Float32Array)(count * w);
    stay.forEach((i, at) => b.set(was.subarray(i * w, (i + 1) * w), at * w));
    twigs[name] = b;
  }
  return twigs as unknown as TwigInstances;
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
  /** The nearest node to a place, and how far it is. */
  closest([px, py, pz]: Vec): [number, number] {
    const { x, y, z, wood } = this;
    let node = -1, least = Infinity;
    for (let out = 1; out <= 4 && node < 0; out++) for (let a = -out; a <= out; a++) for (let b = -out; b <= out; b++) for (let c = -out; c <= out; c++) {
      for (const j of wood.at.get(wood.key(px + a, py + b, pz + c)) ?? []) {
        const d = Math.hypot(x[j] - px, y[j] - py, z[j] - pz);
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
      sk.limb[i] = sk.order[p] ? sk.limb[p] : i;
      sk.along[i] = sk.along[p] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
    }
    const made = pick(t, stay, nodes.length);
    nodes.forEach((node, i) => { made.nodeIndex[stay.length + i] = node; });
    return { twigs: made };
  }
}

/**
 * Draw the limbs taut between the stem and the masses: wood in open air that sags, hooks or loops comes in to the line it
 * runs along, and a fork up to what it bears. Its sprays go with it.
 */
function drawTaut(sk: Skeleton, t: TwigInstances, masses: readonly Mass[], k: number): void {
  const n = sk.count, { x, y, z, parent } = sk, was = [x.slice(0, n), y.slice(0, n), z.slice(0, n)], on: number[][] = Array.from({ length: n }, () => []);
  // (A stub without a leaf comes off the finished tree: it holds nothing.)
  const is = leafy(sk, t.nodeIndex);
  for (let i = 0; i < n; i++) if (is[i] && parent[i] >= 0) on[parent[i]].push(i);
  const open = on.flatMap((c, i) => (sk.order[i] && c.length && nearestMass(masses, x[i], y[i], z[i])[1] > 1 ? [i] : []));
  // (From the tips in, then from the stem out: a pull runs the whole limb in one sweep.)
  for (let sweep = 0; sweep < 80; sweep++) {
    for (const i of open.reverse()) for (const a of [x, y, z]) {
      let sum = a[parent[i]];
      for (const c of on[i]) sum += a[c];
      a[i] += k * (sum / (1 + on[i].length) - a[i]);
    }
  }
  for (let i = 0; i < t.count; i++) { const j = t.nodeIndex[i]; t.x[i] += x[j] - was[0][j]; t.y[i] += y[j] - was[1][j]; t.z[i] += z[j] - was[2][j]; }
}

/** How far wood may run through open air to its mass, in times its own radius: past it it is a wire, or a hook, and its sprays go. */
const OPEN_AIR = 70;
/** Drop the sprays that hang so, on the wood from node `first` on. (A spruce's own shoots cross from tier to tier.) */
function dropHung(sk: Skeleton, t: TwigInstances, masses: readonly Mass[], first: number, k: number): TwigInstances {
  const air = new Float32Array(sk.count);
  for (let i = first; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.radius[i] > 0.04) continue;
    const open = nearestMass(masses, sk.x[i], sk.y[i], sk.z[i])[1] > 1.1;
    air[i] = air[p] + (open ? Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) / (OPEN_AIR * sk.radius[i]) : 0);
  }
  for (let i = 0; i < t.count; i++) if (air[t.nodeIndex[i]] > 1) t.scale[i] *= 1 - k;
  return pick(t, Array.from(t.scale.keys()).filter((i) => t.scale[i] > 0.08));
}

/** A branch this many times its own radius long with no needles by it (`dropHung` counts a pad's empty underside as in it) is a wire if it bears few sprays, and at so many times that whatever it bears. */
const WIRE = 60, WIRE_BEARS = 20, WIRE_ANYWAY = 3;
/** How near a spray's middle stands to wood it clothes (m). */
const CLOTHES = 0.5;
/** Drop the sprays at the ends of a flat-padded crown's wires: a thin branch seen bare under it against the sky. */
function dropWires(sk: Skeleton, t: TwigInstances, k: number): TwigInstances {
  const near = new Cubes(CLOTHES), at: Vec[] = [], bears = new Int32Array(sk.count), air = new Float32Array(sk.count), cut = new Uint8Array(sk.count);
  for (let i = 0; i < t.count; i++) {
    const e = 0.4 * t.scale[i], p: Vec = [t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]];
    at.push(p);
    near.put(i, ...p);
    bears[t.nodeIndex[i]]++;
  }
  for (let i = sk.count - 1; i >= 0; i--) if (sk.parent[i] >= 0) bears[sk.parent[i]] += bears[i];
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
    if (cut[i] || sk.radius[i] > 0.03 || clothed(sk.x[i], sk.y[i], sk.z[i])) continue;
    air[i] = air[p] + Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) / (WIRE * sk.radius[i]);
    if (air[i] > (bears[i] < WIRE_BEARS ? 1 : WIRE_ANYWAY)) cut[i] = 1;
  }
  for (let i = 0; i < t.count; i++) if (cut[t.nodeIndex[i]]) t.scale[i] *= 1 - k;
  return pick(t, Array.from(t.scale.keys()).filter((i) => t.scale[i] > 0.08));
}

/** A new spray, from its node toward its point and a little out of its mass, its top side up; `rise` turns it upward, as a pine's shoots stand. */
function dress(t: TwigInstances, i: number, at: Vec, way: Vec, rise: number, median: number, sk: Skeleton, rng: Random): void {
  const j = t.nodeIndex[i], len = Math.hypot(at[0] - sk.x[j], at[1] - sk.y[j], at[2] - sk.z[j]) || 1;
  const x = (at[0] - sk.x[j]) / len + 0.25 * way[0], y = (at[1] - sk.y[j]) / len + 0.25 * way[1] + rise + rng.range(-0.08, 0.12), z = (at[2] - sk.z[j]) / len + 0.25 * way[2], d = Math.hypot(x, y, z) || 1;
  [t.x[i], t.y[i], t.z[i]] = [sk.x[j], sk.y[j], sk.z[j]];
  [t.dx[i], t.dy[i], t.dz[i]] = [x / d, y / d, z / d];
  t.boneT[i] = 1;
  t.scale[i] = clamp(len * 1.02, 0.62 * median, 1.1 * median);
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
  // How far its limbs reach each way, smoothed, and drawn to the dome from there.
  const reach = new Float64Array(AROUND).fill(0), at = [sk.x.slice(0, old), sk.y.slice(0, old), sk.z.slice(0, old)];
  const place = (i: number) => line.bearing(at[0][i], at[1][i], at[2][i]);
  for (let i = 0; i < old; i++) if (sk.order[i] && root[i] < 0) {
    const [d, a, b] = place(i), f = d / line.ideal(b);
    for (let q = -3; q <= 3; q++) { const c = (Math.floor(a) + q + AROUND) % AROUND; reach[c] = Math.max(reach[c], f * (1 - 0.05 * Math.abs(q))); }
  }
  for (let i = 0; i < old; i++) {
    if (!sk.order[i]) continue;
    if (root[i] >= 0) {
      const j = root[i];
      [sk.x[i], sk.y[i], sk.z[i]] = [at[0][i] + sk.x[j] - at[0][j], at[1][i] + sk.y[j] - at[1][j], at[2][i] + sk.z[j] - at[2][j]];
      continue;
    }
    const [d, a, b] = place(i), full = line.ideal(b);
    if (d < 1e-3) continue;
    const f = d / full, now = 0.5 * (reach[Math.floor(a) % AROUND] + 1), to = Math.min(0.9, f / Math.max(0.4, now)), w = k * r.dome * smooth(0.2, 0.8, f), s = 1 + w * (to / f - 1);
    sk.x[i] = cx + (sk.x[i] - cx) * s;
    sk.y[i] = mid + (sk.y[i] - mid) * s;
    sk.z[i] = cz + (sk.z[i] - cz) * s;
    if (clear) [sk.x[i], , sk.z[i]] = clear(sk.x[i], sk.y[i], sk.z[i], HILL_ROOM);
  }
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
    const [j, far] = w.closest(p);
    if (j < 0 || far > 0.4 * wide) continue;
    let node = w.toward(j, p, 0.3, 0.4, rng), [x, y, z] = [w.x[node], w.y[node], w.z[node]];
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

  const tresses = columns(twigs, billows, under);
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
