// A grown tree made ideal: its crown drawn into a clean outline and gathered into leaf masses, each lit as one form.
// For games and pictures that want the specimen a painter would draw. Off unless asked for (`CambiumGrowthOptions.ideal`).
import { Random, hashSeed } from "../random.ts";
import type { Skeleton, TwigInstances } from "../tree.ts";
import { type CambiumDna, hasBroadShoots } from "./dna.ts";

/** A mass of leaves: a flattened ball, `r` wide and `h` high from its middle. */
interface Mass { x: number; y: number; z: number; r: number; h: number }
type Vec = [number, number, number];

/** How one kind of crown is made ideal. */
interface Recipe {
  /** How far the crown's outline is drawn to the ideal dome's, 0..1. */
  dome: number;
  /** The dome's roundness: the power of its superellipse (2 an ellipse, more a fuller shoulder). */
  round: number;
  /** Masses in rings over the dome (times the usual count), or laid where the tree's own foliage is thickest, at most `pads`. */
  masses: number;
  pads: number;
  /** A mass's height, beside a full ball's. */
  flat: number;
  /** How uneven a mass's face is, 0 smooth. */
  rough: number;
  /** How closely a mass's face is covered with sprays. */
  fill: number;
}

const DOME: Recipe = { dome: 1, round: 2.05, masses: 1.35, pads: 0, flat: 0.82, rough: 1, fill: 1 };
/** An old pine's flat pads, with sky between them. The dome's recipe made a round broadleaf of it. */
const PADS: Recipe = { dome: 0.35, round: 2.15, masses: 0, pads: 16, flat: 0.8, rough: 0.35, fill: 0.9 };

/** The recipe a tree's own form asks for. None for the forms none was drawn for: spires, hanging strands, palms, shrubs. */
export function idealRecipe(dna: CambiumDna): Recipe | undefined {
  if (dna.isMonocotPalm || dna.basalStems > 1 || (dna.crownEnvelope ?? 0) > 0 || (dna.appressedHabit ?? 0) > 0) return undefined;
  if (dna.twigForm === "pine-tuft") return PADS;
  return hasBroadShoots(dna) ? DOME : undefined;
}

/** `gnarl` above which a broadleaf's limbs are too crooked for an ideal one (an oak's 1, a sweet chestnut's 0.64). A beech's (0.3) are not. */
const CROOKED = 0.6;

/** The genes of a crooked broadleaf that change on its way to an ideal one: longer, calmer lines, limbs that rise, a clear stem. `k` how far, 0..1. */
export function idealGenes(dna: CambiumDna, k: number): Partial<CambiumDna> {
  if (dna.gnarl <= CROOKED || idealRecipe(dna) !== DOME) return {};
  const most = (v: number | undefined, goal: number) => (v ?? 0) + (Math.min(v ?? 0, goal) - (v ?? 0)) * k;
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

/** How far out a mass a point is: 1 on its face. */
const outOf = (m: Mass, x: number, y: number, z: number) => Math.hypot((x - m.x) / m.r, (y - m.y) / m.h, (z - m.z) / m.r);

/** Which way a mass faces at a point. */
function facing(m: Mass, x: number, y: number, z: number): Vec {
  const a = (x - m.x) / (m.r * m.r), b = (y - m.y) / (m.h * m.h), c = (z - m.z) / (m.r * m.r), d = Math.hypot(a, b, c) || 1;
  return [a / d, b / d, c / d];
}

function nearestMass(masses: readonly Mass[], x: number, y: number, z: number): [number, number] {
  let best = 0, least = Infinity;
  for (let i = 0; i < masses.length; i++) {
    const v = outOf(masses[i], x, y, z);
    if (v < least) [least, best] = [v, i];
  }
  return [best, least];
}

/** What of the light from one way comes to a point through the other masses, 1 all of it. */
function through(masses: readonly Mass[], own: number, x: number, y: number, z: number, d: Vec): number {
  let thick = 0;
  for (let i = 0; i < masses.length; i++) {
    if (i === own) continue;
    const m = masses[i];
    const ox = (x - m.x) / m.r, oy = (y - m.y) / m.h, oz = (z - m.z) / m.r, vx = d[0] / m.r, vy = d[1] / m.h, vz = d[2] / m.r;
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

/**
 * Draw a grown crown to its ideal, `k` of the way (0..1). Wood and sprays move together: the wood is moved in place, and
 * gets fine branches of its own out to the masses' faces where it had none, each spray standing on a node. Gives the
 * new sprays, and for each new node the old one it grew from (its state and light are that one's). Trunk (order 0) and
 * the size asked for are left alone.
 */
export function idealizeCrown(sk: Skeleton, t: TwigInstances, height: number, base: number, seed: number, r: Recipe, k: number): { twigs: TwigInstances; from: number[] } {
  const n = t.count, rng = new Random(hashSeed(seed) ^ 0x1dea1), median = Float32Array.from(t.scale).sort()[n >> 1];
  // The crown's middle, how wide it is, and the height its widest part is at.
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += t.x[i]; cz += t.z[i]; }
  cx *= 0.35 / n;
  cz *= 0.35 / n;
  const wide = Float32Array.from({ length: n }, (_, i) => Math.hypot(t.x[i] - cx, t.z[i] - cz)).sort()[Math.floor(0.95 * n)];
  const mid = base + 0.24 * (height - base);
  const ideal = (up: number): number => {
    const c = Math.cos(up), s = Math.sin(up), tall = s >= 0 ? height + 0.3 - mid : mid - base + 0.3, p = s >= 0 ? r.round : 2;
    return ((Math.abs(c) / wide) ** p + (Math.abs(s) / tall) ** p) ** (-1 / p);
  };
  const bearing = (x: number, y: number, z: number): Vec => {
    const flat = Math.hypot(x - cx, z - cz);
    return [Math.hypot(flat, y - mid), ((Math.atan2(z - cz, x - cx) / (2 * Math.PI) + 1) % 1) * AROUND, (Math.atan2(y - mid, flat) / Math.PI + 0.5) * UP];
  };
  const angle = (up: number) => (up / UP - 0.5) * Math.PI;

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
    const w = k * r.dome * smooth(0.25, 0.95, f) * Math.max(smooth(0.08 * wide, 0.3 * wide, Math.hypot(x - cx, z - cz)), smooth(0.3, 0.8, (y - mid) / (height - mid)));
    const s = 1 + w * ((far * ideal(angle(b))) / d - 1);
    sk.x[i] = cx + (x - cx) * s;
    sk.y[i] = mid + (y - mid) * s;
    sk.z[i] = cz + (z - cz) * s;
  }
  for (let i = 0; i < n; i++) { const j = t.nodeIndex[i]; t.x[i] = sk.x[j] + off[i][0]; t.y[i] = sk.y[j] + off[i][1]; t.z[i] = sk.z[j] + off[i][2]; }

  const masses = r.pads ? padMasses(t, wide, r, rng) : domeMasses(ideal, wide, cx, mid, cz, median, r, rng);
  const outer = (i: number) => { const [d, , b] = bearing(sk.x[i], sk.y[i], sk.z[i]); return d / ideal(angle(b)); };
  if (!r.pads) {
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
      masses.push({ x: cx + (sk.x[best] - cx) * 0.96, y: mid + (sk.y[best] - mid) * 0.96, z: cz + (sk.z[best] - cz) * 0.96, r: size * rng.range(0.95, 1.25), h: size * rng.range(0.6, 0.78) });
    }
  }
  if (!masses.length) return { twigs: t, from: [] };
  // Thin wood that still stands out of the masses is drawn in.
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i] || sk.radius[i] > 0.05) continue;
    const [l, v] = nearestMass(masses, sk.x[i], sk.y[i], sk.z[i]), f = outer(i), m = masses[l];
    if (v <= 0.92 || f < 0.6) continue;
    const s = 1 - k * smooth(0.6, 0.85, f) * (1 - smooth(0.03, 0.05, sk.radius[i])) * (1 - 0.92 / v) * Math.min(1, 1.6 / Math.max(0.01, (v - 0.92) * m.r));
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
      if (v <= 1.06 || t.scale[i] < 0.3) break;
      t.scale[i] *= 0.8;
    }
    t.scale[i] = full + (t.scale[i] - full) * k;
    [out[i], inMass[i]] = [v, l];
    if (v > 1.12) t.scale[i] *= 1 - k;
    else if (v < 0.72 && rng.next() < 0.75 * k) t.scale[i] = 0;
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
      if (u < -0.55) continue;
      const x = m.x + Math.cos(a) * h * m.r * f, y = m.y + u * m.h * f, z = m.z + Math.sin(a) * h * m.r * f;
      if (faces.count(x, y, z) >= 2 || masses.some((o, j) => j !== mass && outOf(o, x, y, z) < 0.82)) continue;
      faces.put(-1, x, y, z);
      points.push({ mass, at: [x, y, z], way: facing(m, x, y, z), node: -1 });
    }
  });

  const { from, twigs, first } = branchOut(sk, t, stay, points, 1.1 * median, rng);
  for (let i = 0; i < points.length; i++) dress(twigs, first + i, points[i].at, points[i].way, median, sk, rng);
  for (let i = 0; i < twigs.count; i++) {
    const old = i < first ? stay[i] : -1;
    light(twigs, i, masses, old < 0 ? points[i - first].mass : inMass[old], old < 0 ? 1 : out[old], k);
  }
  return { twigs, from };
}

/**
 * Rings of masses over the dome, uneven in place and size, evenly spaced along its outline: a tall crown has more rings
 * and rounder masses than a wide one. No mass is smaller than its sprays (`median` long) can close.
 */
function domeMasses(ideal: (up: number) => number, wide: number, cx: number, mid: number, cz: number, median: number, r: Recipe, rng: Random): Mass[] {
  const masses: Mass[] = [], unit = Math.max(wide, 7 * median) / Math.sqrt(r.masses), apart = 0.4 * unit;
  const flat = 0.7 * r.flat * clamp(ideal(Math.PI / 2) / wide, 1, 1.5);
  const ring = (up: number, turn: number, top: boolean) => {
    const size = (0.215 + 0.055 * Math.sin(up)) * unit, inside = (e: number, w: number) => ideal(e) - Math.hypot(Math.cos(e) * w, Math.sin(e) * w * flat);
    const count = top ? 1 : Math.max(3, Math.round((2 * Math.PI * Math.cos(up) * inside(up, size)) / apart));
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + rng.range(-0.22, 0.22)) / count) * 2 * Math.PI, e = top ? 1.5 : up + rng.range(-0.07, 0.07);
      const w = size * (top ? 1.15 : Math.exp(rng.range(-0.34, 0.3))), d = inside(e, w) * (top ? 1 : rng.range(0.88, 1.04) - (up <= 0 ? 0.08 : 0));
      masses.push({ x: cx + Math.cos(a) * Math.cos(e) * d, z: cz + Math.sin(a) * Math.cos(e) * d, y: mid + Math.sin(e) * d, r: w, h: w * flat * rng.range(0.9, 1.1) });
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

/** Wide flat pads where the tree's own foliage is thickest. */
function padMasses(t: TwigInstances, wide: number, r: Recipe, rng: Random): Mass[] {
  const masses: Mass[] = [];
  let rest = Array.from({ length: t.count }, (_, i): Vec => [t.x[i], t.y[i], t.z[i]]);
  while (masses.length < r.pads) {
    const w = wide * rng.range(0.3, 0.42), h = 0.4 * w * r.flat;
    const far = (p: Vec, c: Vec) => ((p[0] - c[0]) / w) ** 2 + ((p[1] - c[1]) / h) ** 2 + ((p[2] - c[2]) / w) ** 2;
    let best: Vec | undefined, most = Math.max(6, 0.008 * t.count);
    for (let c = 0; c < rest.length; c += Math.max(1, Math.floor(rest.length / 220))) {
      let near = 0;
      for (const p of rest) if (far(p, rest[c]) < 1) near++;
      if (near > most) [most, best] = [near, rest[c]];
    }
    if (!best) break;
    const at = best, inside = rest.filter((p) => far(p, at) < 1), mean = (i: number) => inside.reduce((s, p) => s + p[i], 0) / inside.length;
    masses.push({ x: mean(0), y: mean(1), z: mean(2), r: w, h });
    rest = rest.filter((p) => far(p, at) >= 1.25);
  }
  return masses;
}

/**
 * Give every point a node to stand on: the nearest, or the end of a fine branch grown toward it where the nearest is
 * more than a spray (`long`) away. A point with no wood near it is left out. The new sprays have room after the kept.
 */
function branchOut(sk: Skeleton, t: TwigInstances, stay: readonly number[], points: { at: Vec; node: number }[], long: number, rng: Random) {
  const old = sk.count, x = Array.from(sk.x.subarray(0, old)), y = Array.from(sk.y.subarray(0, old)), z = Array.from(sk.z.subarray(0, old)), parent = Array.from(sk.parent.subarray(0, old));
  const wood = new Cubes(1), from: number[] = [];
  for (let j = 0; j < old; j++) if (sk.order[j]) wood.put(j, x[j], y[j], z[j]);
  const closest = ([px, py, pz]: Vec): [number, number] => {
    let node = -1, least = Infinity;
    for (let out = 1; out <= 4 && node < 0; out++) for (let a = -out; a <= out; a++) for (let b = -out; b <= out; b++) for (let c = -out; c <= out; c++) {
      for (const j of wood.at.get(wood.key(px + a, py + b, pz + c)) ?? []) {
        const d = Math.hypot(x[j] - px, y[j] - py, z[j] - pz);
        if (d < least) [least, node] = [d, j];
      }
    }
    return [node, least];
  };
  // (The nearest to wood first, so that a branch grown for one carries those past it.)
  const inTurn = points.map((p) => ({ p, d: closest(p.at)[1] })).sort((a, b) => a.d - b.d);
  points.length = 0;
  for (const { p } of inTurn) {
    let [j, d] = closest(p.at);
    if (j < 0) continue;
    while (d > long) {
      const s = 0.55 / d, id = x.length;
      x.push(x[j] + (p.at[0] - x[j]) * s + rng.range(-0.07, 0.07));
      y.push(y[j] + (p.at[1] - y[j]) * s + rng.range(-0.05, 0.08));
      z.push(z[j] + (p.at[2] - z[j]) * s + rng.range(-0.07, 0.07));
      parent.push(j);
      from.push(j < old ? j : from[j - old]);
      wood.put(id, x[id], y[id], z[id]);
      j = id;
      const now = Math.hypot(x[j] - p.at[0], y[j] - p.at[1], z[j] - p.at[2]);
      if (now >= d) break;
      d = now;
    }
    p.node = j;
    points.push(p);
  }

  const all = x.length, carried = new Float64Array(all);
  for (const p of points) for (let j = p.node; j >= old; j = parent[j]) carried[j]++;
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
  for (let i = old; i < all; i++) {
    const p = parent[i];
    sk.radius[i] = Math.min(sk.radius[p], 0.0022 * Math.sqrt(1 + carried[i]) + 0.0008);
    sk.order[i] = Math.min(9, sk.order[p] + 1);
    sk.limb[i] = sk.limb[p];
    sk.along[i] = sk.along[p] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
  }

  const first = stay.length, count = first + points.length, twigs = { count } as unknown as Record<string, unknown>;
  for (const [name, a] of Object.entries(t) as [string, unknown][]) {
    if (!ArrayBuffer.isView(a)) continue;
    const was = a as Float32Array, w = was.length / t.count, b = new (was.constructor as new (n: number) => Float32Array)(count * w);
    stay.forEach((i, at) => b.set(was.subarray(i * w, (i + 1) * w), at * w));
    twigs[name] = b;
  }
  const made = twigs as unknown as TwigInstances;
  points.forEach((p, i) => { made.nodeIndex[first + i] = p.node; });
  return { from, twigs: made, first };
}

/** A new spray, from its node toward its point and a little out of its mass, its top side up. */
function dress(t: TwigInstances, i: number, at: Vec, way: Vec, median: number, sk: Skeleton, rng: Random): void {
  const j = t.nodeIndex[i], len = Math.hypot(at[0] - sk.x[j], at[1] - sk.y[j], at[2] - sk.z[j]) || 1;
  const x = (at[0] - sk.x[j]) / len + 0.25 * way[0], y = (at[1] - sk.y[j]) / len + 0.25 * way[1] + rng.range(-0.08, 0.12), z = (at[2] - sk.z[j]) / len + 0.25 * way[2], d = Math.hypot(x, y, z) || 1;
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
