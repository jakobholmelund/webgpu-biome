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

/** Flat SOA view of a `Mass[]` with per-instance scratch fields (zero tuple allocations, 100% reentrant). */
class MassPack {
  readonly count: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly r: Float64Array;
  readonly r2: Float64Array;
  readonly h: Float64Array;
  readonly b: Float64Array;
  readonly midY: Float64Array;
  readonly midH: Float64Array;
  readonly maxR2: Float64Array;
  private sunVx: Float64Array | null = null;
  private sunVy: Float64Array | null = null;
  private sunVz: Float64Array | null = null;
  private sunA: Float64Array | null = null;
  nearIdx = 0;
  nearDist = Infinity;
  fx = 0;
  fy = 0;
  fz = 0;

  constructor(masses: readonly Mass[]) {
    const n = masses.length;
    this.count = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.z = new Float64Array(n);
    this.r = new Float64Array(n);
    this.r2 = new Float64Array(n);
    this.h = new Float64Array(n);
    this.b = new Float64Array(n);
    this.midY = new Float64Array(n);
    this.midH = new Float64Array(n);
    this.maxR2 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const m = masses[i];
      this.x[i] = m.x; this.y[i] = m.y; this.z[i] = m.z;
      this.r[i] = m.r; this.r2[i] = m.r * m.r; this.h[i] = m.h; this.b[i] = m.b;
      const mh = 0.5 * (m.h + m.b);
      this.midH[i] = mh;
      this.midY[i] = m.y + 0.5 * (m.h - m.b);
      const mr = m.r > mh ? m.r : mh;
      this.maxR2[i] = mr * mr * (1 + 1e-7) + 1e-12;
    }
  }

  /** Nearest mass index -> `this.nearIdx`, distance -> `this.nearDist` (and returned). */
  nearest(x: number, y: number, z: number): number {
    const n = this.count, mx = this.x, my = this.y, mz = this.z, mr = this.r, mr2 = this.r2, mh = this.h, mb = this.b;
    let best = 0, least = Infinity, most = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = x - mx[i], dz = z - mz[i];
      if (dx * dx + dz * dz > most * mr2[i]) continue;
      const r = mr[i], a = dx / r, myi = my[i], b = (y - myi) / (y < myi ? mb[i] : mh[i]), c = dz / r;
      if (a * a + b * b + c * c > most) continue;
      const v = Math.hypot(a, b, c);
      if (v < least) { least = v; best = i; most = v * v * (1 + 1e-12); }
    }
    this.nearIdx = best;
    this.nearDist = least;
    return least;
  }

  /** Check whether any mass other than `own` has `outOf < limit`. */
  anyOtherInside(own: number, x: number, y: number, z: number, limit: number): boolean {
    const n = this.count, mx = this.x, my = this.y, mz = this.z, mr = this.r, mr2 = this.r2, mh = this.h, mb = this.b;
    const limSq = limit * limit;
    const lim2Lo = limSq * (1 - 1e-11);
    const lim2Hi = limSq * (1 + 1e-11);
    for (let i = 0; i < n; i++) {
      if (i === own) continue;
      const dx = x - mx[i], dz = z - mz[i];
      if (dx * dx + dz * dz > lim2Hi * mr2[i]) continue;
      const r = mr[i], a = dx / r, myi = my[i], b = (y - myi) / (y < myi ? mb[i] : mh[i]), c = dz / r;
      const d2 = a * a + b * b + c * c;
      if (d2 > lim2Hi) continue;
      if (d2 < lim2Lo || Math.hypot(a, b, c) < limit) return true;
    }
    return false;
  }

  /** Write outward unit normal of mass `i` at `(x, y, z)` into `this.fx, this.fy, this.fz`. */
  facingInto(i: number, x: number, y: number, z: number): void {
    const r = this.r[i], rr = r * r, myi = this.y[i], high = y < myi ? this.b[i] : this.h[i];
    const a = (x - this.x[i]) / rr, b = (y - myi) / (high * high), c = (z - this.z[i]) / rr;
    const d = Math.hypot(a, b, c) || 1;
    this.fx = a / d; this.fy = b / d; this.fz = c / d;
  }

  /** Precompute `vx, vy, vz, a` for the 4 fixed sun directions once per `MassPack`. */
  private ensureSunPrecomp(): void {
    if (this.sunVx) return;
    const n = this.count, mr = this.r, mh = this.midH;
    const svx = new Float64Array(4 * n), svy = new Float64Array(4 * n), svz = new Float64Array(4 * n), sa = new Float64Array(4 * n);
    for (let c = 0; c < 4; c++) {
      const dx = SUN_X[c], dy = SUN_Y[c], dz = SUN_Z[c], off = c * n;
      for (let i = 0; i < n; i++) {
        const vx = dx / mr[i], vy = dy / mh[i], vz = dz / mr[i];
        svx[off + i] = vx; svy[off + i] = vy; svz[off + i] = vz;
        sa[off + i] = vx * vx + vy * vy + vz * vz;
      }
    }
    this.sunVx = svx; this.sunVy = svy; this.sunVz = svz; this.sunA = sa;
  }

  /** Specialized `through` for fixed sun direction `c` (`0..3`) with bounding-sphere reject and precomputed `vx/vy/vz/a`. */
  throughSun(own: number, x: number, y: number, z: number, c: number): number {
    this.ensureSunPrecomp();
    const n = this.count, mx = this.x, my = this.midY, mz = this.z, mr = this.r, mh = this.midH, maxR2 = this.maxR2;
    const dx = SUN_X[c], dy = SUN_Y[c], dz = SUN_Z[c];
    const invD2 = 1 / (dx * dx + dy * dy + dz * dz);
    const posX = dx >= 0, posZ = dz >= 0;
    const off = c * n, svx = this.sunVx!, svy = this.sunVy!, svz = this.sunVz!, sa = this.sunA!;
    let thick = 0;
    for (let i = 0; i < n; i++) {
      if (i === own) continue;
      const high = mh[i], ry = y - my[i];
      if (ry > high + 1e-9) continue;
      const r = mr[i], rx = x - mx[i];
      if (posX ? rx > r + 1e-9 : rx < -r - 1e-9) continue;
      const rz = z - mz[i];
      if (posZ ? rz > r + 1e-9 : rz < -r - 1e-9) continue;
      // Exact ray-bounding-sphere reject (zero divisions for ~90% of masses).
      const d2 = rx * rx + ry * ry + rz * rz;
      const proj = rx * dx + ry * dy + rz * dz;
      const mR2 = maxR2[i];
      if (proj >= 0 ? d2 > mR2 : d2 - proj * proj * invD2 > mR2) continue;
      const ox = rx / r, oy = ry / high, oz = rz / r;
      const idx = off + i;
      const a = sa[idx], b = ox * svx[idx] + oy * svy[idx] + oz * svz[idx], cc = ox * ox + oy * oy + oz * oz - 1;
      const disc = b * b - a * cc;
      if (disc <= 0) continue;
      const root = Math.sqrt(disc);
      const t0 = (-root - b) / a;
      const span = (root - b) / a - (t0 > 0 ? t0 : 0);
      if (span > 0) thick += span;
    }
    return Math.exp(-0.95 * thick);
  }

  /** What of the light from direction `(dx, dy, dz)` comes to `(x, y, z)` through the other masses, 1 all of it. */
  through(own: number, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    const n = this.count, mx = this.x, my = this.midY, mz = this.z, mr = this.r, mh = this.midH, maxR2 = this.maxR2;
    let thick = 0;
    if (dx === 0 && dz === 0 && dy > 0) {
      for (let i = 0; i < n; i++) {
        if (i === own) continue;
        const r = mr[i], rx = x - mx[i];
        if (rx > r + 1e-9 || rx < -r - 1e-9) continue;
        const rz = z - mz[i];
        if (rz > r + 1e-9 || rz < -r - 1e-9) continue;
        if (rx * rx + rz * rz > r * r * (1 + 1e-7) + 1e-12) continue;
        const high = mh[i], ry = y - my[i];
        if (ry > high + 1e-9) continue;
        const ox = rx / r, oy = ry / high, oz = rz / r;
        const vy = dy / high;
        const a = vy * vy, b = oy * vy, c = ox * ox + oy * oy + oz * oz - 1;
        const disc = b * b - a * c;
        if (disc <= 0) continue;
        const root = Math.sqrt(disc);
        const t0 = (-root - b) / a;
        const span = (root - b) / a - (t0 > 0 ? t0 : 0);
        if (span > 0) thick += span;
      }
      return Math.exp(-0.95 * thick);
    }
    const posX = dx >= 0, posY = dy >= 0, posZ = dz >= 0;
    const invD2 = 1 / (dx * dx + dy * dy + dz * dz);
    for (let i = 0; i < n; i++) {
      if (i === own) continue;
      const high = mh[i], ry = y - my[i];
      if (posY ? ry > high + 1e-9 : ry < -high - 1e-9) continue;
      const r = mr[i], rx = x - mx[i];
      if (posX ? rx > r + 1e-9 : rx < -r - 1e-9) continue;
      const rz = z - mz[i];
      if (posZ ? rz > r + 1e-9 : rz < -r - 1e-9) continue;
      const d2 = rx * rx + ry * ry + rz * rz;
      const proj = rx * dx + ry * dy + rz * dz;
      const mR2 = maxR2[i];
      if (proj >= 0 ? d2 > mR2 : d2 - proj * proj * invD2 > mR2) continue;
      const ox = rx / r, oy = ry / high, oz = rz / r;
      const vx = dx / r, vy = dy / high, vz = dz / r;
      const a = vx * vx + vy * vy + vz * vz, b = ox * vx + oy * vy + oz * vz, c = ox * ox + oy * oy + oz * oz - 1;
      const disc = b * b - a * c;
      if (disc <= 0) continue;
      const root = Math.sqrt(disc);
      const t0 = (-root - b) / a;
      const span = (root - b) / a - (t0 > 0 ? t0 : 0);
      if (span > 0) thick += span;
    }
    return Math.exp(-0.95 * thick);
  }
}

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

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** The four quarters `TwigInstances.sunVis4` keeps the sun for, unit length near enough. */
const SUN_X = [-0.55, -0.55, 0.55, 0.55] as const;
const SUN_Y = [0.62, 0.62, 0.62, 0.62] as const;
const SUN_Z = [0.55, -0.55, -0.55, 0.55] as const;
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

function nearestMass(masses: readonly Mass[], x: number, y: number, z: number): number {
  let least = Infinity, most = Infinity;
  for (let i = 0; i < masses.length; i++) {
    const m = masses[i], a = (x - m.x) / m.r, b = (y - m.y) / (y < m.y ? m.b : m.h), c = (z - m.z) / m.r;
    if (a * a + b * b + c * c > most) continue;
    const v = Math.hypot(a, b, c);
    if (v < least) { least = v; most = v * v * (1 + 1e-12); }
  }
  return least;
}

/** Points by the cube they are in, backed by an exact collision-free Int32 open-addressed hash table. */
class Cubes {
  readonly size: number;
  private tableSize = 1024;
  tableMask = 1023;
  private cellCount = 0;
  cellUsed = new Uint8Array(1024);
  cellA = new Int32Array(1024);
  cellB = new Int32Array(1024);
  cellC = new Int32Array(1024);
  cellHead = new Int32Array(1024);
  private cellTail = new Int32Array(1024);
  private cellLen = new Int32Array(1024);
  entryId = new Int32Array(1024);
  entryNext = new Int32Array(1024);
  private entryCount = 0;

  constructor(size: number) {
    this.size = size;
  }

  private rehash(): void {
    const oldSize = this.tableSize, oldUsed = this.cellUsed;
    const oldA = this.cellA, oldB = this.cellB, oldC = this.cellC;
    const oldHead = this.cellHead, oldTail = this.cellTail, oldLen = this.cellLen;
    const newSize = oldSize << 1, mask = newSize - 1;
    const nUsed = new Uint8Array(newSize);
    const nA = new Int32Array(newSize), nB = new Int32Array(newSize), nC = new Int32Array(newSize);
    const nHead = new Int32Array(newSize), nTail = new Int32Array(newSize), nLen = new Int32Array(newSize);
    for (let i = 0; i < oldSize; i++) {
      if (!oldUsed[i]) continue;
      const a = oldA[i], b = oldB[i], c = oldC[i];
      let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
      while (nUsed[slot]) slot = (slot + 1) & mask;
      nUsed[slot] = 1; nA[slot] = a; nB[slot] = b; nC[slot] = c;
      nHead[slot] = oldHead[i]; nTail[slot] = oldTail[i]; nLen[slot] = oldLen[i];
    }
    this.tableSize = newSize; this.tableMask = mask;
    this.cellUsed = nUsed; this.cellA = nA; this.cellB = nB; this.cellC = nC;
    this.cellHead = nHead; this.cellTail = nTail; this.cellLen = nLen;
  }

  put(i: number, x: number, y: number, z: number): void {
    const s = this.size;
    const a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s);
    if ((this.cellCount + 1) * 2 >= this.tableSize) this.rehash();
    const mask = this.tableMask, used = this.cellUsed;
    const cA = this.cellA, cB = this.cellB, cC = this.cellC;
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    while (used[slot] && (cA[slot] !== a || cB[slot] !== b || cC[slot] !== c)) slot = (slot + 1) & mask;
    const e = this.entryCount++;
    if (e >= this.entryId.length) {
      const next = this.entryId.length << 1;
      const nId = new Int32Array(next), nNext = new Int32Array(next);
      nId.set(this.entryId); nNext.set(this.entryNext);
      this.entryId = nId; this.entryNext = nNext;
    }
    this.entryId[e] = i;
    this.entryNext[e] = -1;
    if (!used[slot]) {
      used[slot] = 1; cA[slot] = a; cB[slot] = b; cC[slot] = c;
      this.cellHead[slot] = e; this.cellTail[slot] = e; this.cellLen[slot] = 1;
      this.cellCount++;
    } else {
      this.entryNext[this.cellTail[slot]] = e;
      this.cellTail[slot] = e;
      this.cellLen[slot]++;
    }
  }

  count(x: number, y: number, z: number): number {
    const s = this.size;
    const a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s);
    const mask = this.tableMask, used = this.cellUsed;
    const cA = this.cellA, cB = this.cellB, cC = this.cellC;
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    while (used[slot]) {
      if (cA[slot] === a && cB[slot] === b && cC[slot] === c) return this.cellLen[slot];
      slot = (slot + 1) & mask;
    }
    return 0;
  }

  headAt(x: number, y: number, z: number): number {
    const s = this.size;
    const a = Math.floor(x / s), b = Math.floor(y / s), c = Math.floor(z / s);
    const mask = this.tableMask, used = this.cellUsed;
    const cA = this.cellA, cB = this.cellB, cC = this.cellC;
    let slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    while (used[slot]) {
      if (cA[slot] === a && cB[slot] === b && cC[slot] === c) return this.cellHead[slot];
      slot = (slot + 1) & mask;
    }
    return -1;
  }
}

/** The outline a crown is drawn to. A place in it is how far out it is, its bearing (0..AROUND) and how far up (0..UP). */
interface Outline {
  cx: number;
  cz: number;
  wide: number;
  mid: number;
  /** Per-instance scratch written by `bearingInto` and `fromInto`. */
  bd: number;
  ba: number;
  bb: number;
  fx: number;
  fy: number;
  fz: number;
  /** How far out the ideal reaches, that far up. */
  ideal(up: number): number;
  bearingInto(x: number, y: number, z: number): void;
  /** The point wood at a height is moved from or toward. */
  fromInto(y: number): void;
}

/** How near the hill the wood of a drawn crown comes (m). */
const HILL_ROOM = 0.35;

/**
 * Keep a point clear of the hill: a point nearer to it than `spare` is drawn in level toward the crown's middle.
 * Writes result into `out[0], out[1]` (x, z).
 */
function clearOfHillInto(slope: Slope, line: Outline, x: number, y: number, z: number, spare: number, out: Float64Array): void {
  line.fromInto(y);
  const ox = line.fx, oz = line.fz, up = riseAt(slope, x - ox, z - oz);
  if (up <= 0) { out[0] = x; out[1] = z; return; }
  const f = up / Math.max(0.05, y - spare - riseAt(slope, ox, oz));
  if (f <= 0.8) { out[0] = x; out[1] = z; return; }
  const s = (1 - 0.2 * Math.exp(-(f - 0.8) / 0.2)) / f;
  out[0] = ox + (x - ox) * s;
  out[1] = oz + (z - oz) * s;
}

/** The masses of a crown on a slope, clear of the hill; one with no room at its height is left out. */
function massesClear(masses: Mass[], slope: Slope, line: Outline): Mass[] {
  const steep = Math.hypot(slope[0], slope[1]);
  const tmp = new Float64Array(2);
  const res: Mass[] = [];
  for (let i = 0; i < masses.length; i++) {
    const m = masses[i];
    const spare = 0.2 + 0.9 * Math.hypot(m.r * steep, m.b);
    line.fromInto(m.y);
    const ox = line.fx, oz = line.fz;
    if (m.y - spare - riseAt(slope, ox, oz) < 0.2 * m.r) {
      if (riseAt(slope, m.x, m.z) <= m.y - spare) res.push(m);
      continue;
    }
    clearOfHillInto(slope, line, m.x, m.y, m.z, spare, tmp);
    res.push({ x: tmp[0], y: m.y, z: tmp[1], r: m.r, h: m.h, b: m.b });
  }
  return res;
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
    if (down > 0) { cx = cx - (0.65 / 0.35) * down * slope[0]; cz = cz - (0.65 / 0.35) * down * slope[1]; }
  }
  // (A curtain hangs a little inside the billows' faces, and few sprays stand at the very edge of a pad.)
  const rads = new Float32Array(n);
  for (let i = 0; i < n; i++) rads[i] = Math.hypot(t.x[i] - cx, t.z[i] - cz);
  rads.sort();
  const wide = (r.hung || r.apart > 1 || r === NODDING ? 1.12 : 1) * rads[Math.floor(0.95 * n)];
  const line: Outline = {
    cx, cz, wide, mid, bd: 0, ba: 0, bb: 0, fx: cx, fy: mid, fz: cz,
    ideal(up) {
      const a = (up / UP - 0.5) * Math.PI, c = Math.cos(a), s = Math.sin(a), tall = s >= 0 ? height + 0.3 - mid : mid - base + 0.3, p = s >= 0 ? r.round : 2;
      return ((Math.abs(c) / wide) ** p + (Math.abs(s) / tall) ** p) ** (-1 / p);
    },
    bearingInto(x, y, z) {
      const dx = x - cx, dz = z - cz, flat = Math.hypot(dx, dz);
      line.bd = Math.hypot(flat, y - mid);
      line.ba = ((Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1) * AROUND;
      line.bb = (Math.atan2(y - mid, flat) / Math.PI + 0.5) * UP;
    },
    fromInto() {
      line.fx = cx; line.fy = mid; line.fz = cz;
    },
  };
  return line;
}

/** A cone round the stem, wherever it leans, a little drawn in at its foot. As wide as the tree's own boughs reach. */
function coneRoundStem(sk: Skeleton, t: TwigInstances, height: number, base: number): Outline {
  const stem: Vec[] = [];
  for (let i = 0; i < sk.count; i++) if (!sk.order[i]) stem.push([sk.x[i], sk.y[i], sk.z[i]]);
  stem.sort((a, b) => a[1] - b[1]);
  const sLen = stem.length;
  const sx = new Float64Array(sLen), sy = new Float64Array(sLen), sz = new Float64Array(sLen);
  for (let i = 0; i < sLen; i++) { sx[i] = stem[i][0]; sy[i] = stem[i][1]; sz[i] = stem[i][2]; }
  const shape = (up: number) => { const f = clamp(up / UP, 0, 1); return Math.max(0.03, (1 - f) ** 0.92 * (0.8 + 0.2 * smooth(0, 0.09, f))); };
  const line: Outline = {
    cx: 0, cz: 0, wide: 1, mid: base, bd: 0, ba: 0, bb: 0, fx: 0, fy: 0, fz: 0,
    ideal: (up) => line.wide * shape(up),
    fromInto(y: number) {
      let i = 1;
      while (i < sLen - 1 && sy[i] < y) i++;
      const aY = sy[i - 1], f = clamp((y - aY) / Math.max(1e-6, sy[i] - aY), 0, 1);
      line.fx = sx[i - 1] + (sx[i] - sx[i - 1]) * f;
      line.fy = y;
      line.fz = sz[i - 1] + (sz[i] - sz[i - 1]) * f;
    },
    bearingInto(x, y, z) {
      line.fromInto(y);
      const dx = x - line.fx, dz = z - line.fz;
      line.bd = Math.hypot(dx, dz);
      line.ba = ((Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1) * AROUND;
      line.bb = clamp((y - base) / (height - base), 0, 1) * UP;
    },
  };
  const at: number[][] = Array.from({ length: UP }, () => []);
  for (let i = 0; i < t.count; i++) {
    const e = 0.6 * t.scale[i];
    line.bearingInto(t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
    at[Math.min(UP - 1, Math.floor(line.bb))].push(line.bd);
  }
  const reach: number[] = [];
  for (let up = 0; up < UP; up++) {
    const d = at[up];
    if (d.length > 5 && up < 0.8 * UP) {
      d.sort((a, b) => a - b);
      reach.push(d[Math.floor(0.93 * d.length)] / shape(up + 0.5));
    }
  }
  reach.sort((a, b) => a - b);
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
  const n = t.count, rng = new Random(hashSeed(seed) ^ 0x1dea1);
  const sortedScale = Float32Array.from(t.scale);
  sortedScale.sort();
  const median = sortedScale[n >> 1];
  if (r.hung) return idealizeCurtain(sk, t, height, base, rng, r, k, slope);
  const open = r.apart > 1, line = r.spire ? coneRoundStem(sk, t, height, base) : domeOver(t, height, base, r, slope);
  const { cx, cz, wide, mid } = line;
  const clearTmp = slope ? new Float64Array(2) : undefined;

  // Its own outline: how far its sprays reach each way, smoothed.
  const bins: number[][] = new Array(AROUND * UP);
  for (let i = 0; i < AROUND * UP; i++) bins[i] = [];
  for (let i = 0; i < n; i++) {
    const e = 0.6 * t.scale[i];
    line.bearingInto(t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
    bins[(Math.floor(line.ba) % AROUND) + AROUND * Math.min(UP - 1, Math.floor(line.bb))].push(line.bd);
  }
  let reach = new Float64Array(AROUND * UP), weight = new Float64Array(AROUND * UP);
  for (let i = 0; i < AROUND * UP; i++) {
    const b = bins[i];
    if (b.length < 3) continue;
    b.sort((p, q) => p - q);
    reach[i] = b[Math.floor(0.92 * (b.length - 1))];
    weight[i] = Math.min(20, b.length);
  }
  let r2 = new Float64Array(AROUND * UP), w2 = new Float64Array(AROUND * UP);
  for (let pass = 0; pass < 6; pass++) {
    for (let e = 0; e < UP; e++) for (let a = 0; a < AROUND; a++) {
      let sum = 0, w = 0;
      for (let de = -1; de <= 1; de++) {
        const ee = e + de;
        if (ee < 0 || ee >= UP) continue;
        const rowOff = AROUND * ee;
        for (let da = -1; da <= 1; da++) {
          const j = ((a + da + AROUND) % AROUND) + rowOff;
          const g = weight[j] * (de || da ? 0.6 : 1);
          sum += reach[j] * g;
          w += g;
        }
      }
      r2[a + AROUND * e] = w ? sum / w : 0;
      w2[a + AROUND * e] = w / 5;
    }
    const tr = reach; reach = r2; r2 = tr;
    const tw = weight; weight = w2; w2 = tw;
  }
  const own = (a: number, b: number): number => {
    const a0 = Math.floor(a), e0 = clamp(Math.floor(b - 0.5), 0, UP - 2), fa = a - a0, fe = clamp(b - 0.5 - e0, 0, 1);
    const a0m = a0 % AROUND, a1m = (a0 + 1) % AROUND, row0 = AROUND * e0, row1 = row0 + AROUND;
    return (reach[a0m + row0] * (1 - fa) + reach[a1m + row0] * fa) * (1 - fe) + (reach[a0m + row1] * (1 - fa) + reach[a1m + row1] * fa) * fe;
  };

  // The wood drawn to the ideal outline, more the farther out it is; a spray keeps its place on its wood.
  const offX = new Float64Array(n), offY = new Float64Array(n), offZ = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    offX[i] = t.x[i] - sk.x[j];
    offY[i] = t.y[i] - sk.y[j];
    offZ[i] = t.z[i] - sk.z[j];
  }
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i]) continue;
    const x = sk.x[i], y = sk.y[i], z = sk.z[i];
    line.bearingInto(x, y, z);
    const d = line.bd, a = line.ba, b = line.bb, now = own(a, b);
    if (now < 0.5 || d < 1e-3) continue;
    const f = d / now, far = f <= 0.92 ? f : 0.92 + 0.12 * (1 - Math.exp(-(f - 0.92) / 0.12));
    // (Where the crown hardly reaches a way at all, the wood there is not thrown out while its neighbour stays.)
    const w = k * r.dome * smooth(0.25, 0.95, f) * smooth(0.5, 1.5, now) * (r.spire ? 1 : Math.max(smooth(0.08 * wide, 0.3 * wide, Math.hypot(x - cx, z - cz)), smooth(0.3, 0.8, (y - mid) / (height - mid))));
    const s = 1 + w * ((far * line.ideal(b)) / d - 1);
    line.fromInto(y);
    sk.x[i] = line.fx + (x - line.fx) * s;
    sk.y[i] = line.fy + (y - line.fy) * s;
    sk.z[i] = line.fz + (z - line.fz) * s;
    if (slope) {
      clearOfHillInto(slope, line, sk.x[i], sk.y[i], sk.z[i], HILL_ROOM, clearTmp!);
      sk.x[i] = clearTmp![0]; sk.z[i] = clearTmp![1];
    }
  }
  for (let i = 0; i < n; i++) { const j = t.nodeIndex[i]; t.x[i] = sk.x[j] + offX[i]; t.y[i] = sk.y[j] + offY[i]; t.z[i] = sk.z[j] + offZ[i]; }

  let masses = r.spire ? tierMasses(line, height, base, median, rng) : r.pads ? padMasses(t, wide, cx, cz, base, height, r, rng) : domeMasses((up) => line.ideal((up / Math.PI + 0.5) * UP), wide, cx, mid, cz, median, r, rng);
  if (slope) masses = massesClear(masses, slope, line);
  const outer = (i: number) => { line.bearingInto(sk.x[i], sk.y[i], sk.z[i]); return line.bd / line.ideal(line.bb); };
  if (!open && !r.spire) {
    // Wood left bare at the crown's edge gets a mass of its own.
    const size = 0.135 * wide, sizeSq = size * size, size2Lo = sizeSq * (1 - 1e-11), size2Hi = sizeSq * (1 + 1e-11);
    const bareLim = 1.02, bareLimSq = bareLim * bareLim, bareLo = bareLimSq * (1 - 1e-11), bareHi = bareLimSq * (1 + 1e-11);
    const bare: number[] = [];
    const skX = sk.x, skY = sk.y, skZ = sk.z, skO = sk.order, skR = sk.radius;
    for (let i = 0; i < sk.count; i++) {
      if (!skO[i] || skR[i] >= 0.06 || skY[i] <= base + 0.5 || outer(i) <= 0.68) continue;
      if (nearestMass(masses, skX[i], skY[i], skZ[i]) > bareLim) bare.push(i);
    }
    for (let round = 0; round < 16; round++) {
      if (round > 0) {
        // Adding a new mass can only shrink nearestMass; filter surviving `bare` nodes against just the new mass.
        const nm = masses[masses.length - 1];
        const nmx = nm.x, nmy = nm.y, nmz = nm.z, nmr = nm.r, nmh = nm.h, nmb = nm.b;
        let w = 0;
        for (let bi = 0; bi < bare.length; bi++) {
          const i = bare[bi];
          const a = (skX[i] - nmx) / nmr, yi = skY[i], b = (yi - nmy) / (yi < nmy ? nmb : nmh), c = (skZ[i] - nmz) / nmr;
          const d2 = a * a + b * b + c * c;
          if (d2 > bareHi || (d2 >= bareLo && Math.hypot(a, b, c) > bareLim)) bare[w++] = i;
        }
        bare.length = w;
      }
      let best = -1, most = 3;
      const bLen = bare.length;
      const stepB = Math.max(1, Math.floor(bLen / 160));
      for (let c = 0; c < bLen; c += stepB) {
        const i = bare[c], xi = skX[i], yi = skY[i], zi = skZ[i];
        let near = 0;
        for (let bi = 0; bi < bLen; bi++) {
          const j = bare[bi];
          const dx = skX[j] - xi;
          if (dx >= size || dx <= -size) continue;
          const dz = skZ[j] - zi;
          if (dz >= size || dz <= -size) continue;
          const dy = (skY[j] - yi) / 0.7;
          if (dy >= size || dy <= -size) continue;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < size2Lo || (d2 <= size2Hi && Math.hypot(dx, dy, dz) < size)) near++;
        }
        if (near > most) { most = near; best = i; }
      }
      if (best < 0) break;
      masses.push({ x: cx + (skX[best] - cx) * 0.96, y: mid + (skY[best] - mid) * 0.96, z: cz + (skZ[best] - cz) * 0.96, r: size * rng.range(0.95, 1.25), ...even(size * rng.range(0.6, 0.78)) });
    }
  }
  if (slope) masses = massesClear(masses, slope, line);
  if (!masses.length) return { twigs: t, from: [] };

  const mp = new MassPack(masses);
  const mx = mp.x, my = mp.y, mz = mp.z, mr = mp.r;

  // Thin wood that still stands out of the masses is drawn in.
  for (let i = 0; i < sk.count; i++) {
    if (!sk.order[i] || sk.radius[i] > 0.05) continue;
    const v = mp.nearest(sk.x[i], sk.y[i], sk.z[i]), l = mp.nearIdx, f = outer(i);
    if (v <= 0.92 || f < (open ? 0.35 : 0.6)) continue;
    const s = 1 - k * (open ? smooth(0.35, 0.6, f) : smooth(0.6, 0.85, f)) * (1 - smooth(0.03, 0.05, sk.radius[i])) * (1 - 0.92 / v) * Math.min(1, 1.6 / Math.max(0.01, (v - 0.92) * mr[l]));
    sk.x[i] = mx[l] + (sk.x[i] - mx[l]) * s;
    sk.y[i] = my[l] + (sk.y[i] - my[l]) * s;
    sk.z[i] = mz[l] + (sk.z[i] - mz[l]) * s;
  }

  // A spray that ends outside every mass is shortened to end at its face, or dropped; most hidden inside go too.
  const out = new Float32Array(n), inMass = new Int32Array(n), stay: number[] = [];
  const minSc = open ? 0.6 * median : 0.3;
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    t.x[i] = sk.x[j] + offX[i]; t.y[i] = sk.y[j] + offY[i]; t.z[i] = sk.z[j] + offZ[i];
    const txi = t.x[i], tyi = t.y[i], tzi = t.z[i];
    const full = t.scale[i];
    const tdx = t.dx[i], tdy = t.dy[i], tdz = t.dz[i];
    let l = 0, v = 0;
    for (let go = 0; go < 6; go++) {
      const e = 0.8 * t.scale[i];
      v = mp.nearest(txi + e * tdx, tyi + e * tdy, tzi + e * tdz);
      l = mp.nearIdx;
      if (v <= 1.06 || t.scale[i] < minSc) break;
      t.scale[i] *= 0.8;
    }
    t.scale[i] = full + (t.scale[i] - full) * k;
    out[i] = v; inMass[i] = l;
    // (A spire's inner boughs stay: they are the dark its tiers stand against.)
    if (r.spire && outer(j) < 0.6) t.scale[i] = full;
    else if (v > (open ? (r.pads && t.y[i] < my[l] ? 0.98 : 1.07) : 1.12)) t.scale[i] *= 1 - k;
    else if (v < 0.72 && rng.next() < (open ? 0.3 : 0.75) * k) t.scale[i] = 0;
    if (t.scale[i] > 0.08) stay.push(i);
  }

  // Each mass closed with sprays over its face, where it has none of its own.
  const faces = new Cubes(0.6);
  const points: { mass: number; x: number; y: number; z: number; wx: number; wy: number; wz: number; node: number }[] = [];
  for (let si = 0; si < stay.length; si++) {
    const i = stay[si];
    if (out[i] > 0.75) {
      const e = 0.5 * t.scale[i];
      faces.put(i, t.x[i] + e * t.dx[i], t.y[i] + e * t.dy[i], t.z[i] + e * t.dz[i]);
    }
  }
  const step = 0.78 / Math.sqrt(Math.max(0.05, r.fill * k)), step2 = step * step;
  const uMin = r.pads ? -0.2 : -0.55;
  const rough = r.rough;
  for (let mass = 0; mass < mp.count; mass++) {
    const mxi = mx[mass], myi = my[mass], mzi = mz[mass], mri = mr[mass], mhi = mp.h[mass];
    const count = Math.round((4 * Math.PI * mri * mri * 0.85) / step2);
    for (let i = 0; i < count; i++) {
      const u = 1 - (2 * (i + 0.5)) / count, a = i * 2.399963 + rng.range(-0.3, 0.3), h = Math.sqrt(1 - u * u);
      const bump = 0.09 * rough * (Math.sin(a * 3.1 + mass) + Math.sin(u * 7.3 + a * 1.7 + 2 * mass));
      const f = rng.range(0.92 - 0.16 * rough, 0.99 + 0.1 * rough) + bump;
      if (u < uMin) continue;
      const x = mxi + Math.cos(a) * h * mri * f, y = myi + u * mhi * f, z = mzi + Math.sin(a) * h * mri * f;
      if (faces.count(x, y, z) >= 2 || mp.anyOtherInside(mass, x, y, z, 0.82)) continue;
      faces.put(-1, x, y, z);
      mp.facingInto(mass, x, y, z);
      points.push({ mass, x, y, z, wx: mp.fx, wy: mp.fy, wz: mp.fz, node: -1 });
    }
  }

  let leafyArr: Uint8Array | undefined;
  if (open) {
    const stayNodes = new Int32Array(stay.length);
    for (let i = 0; i < stay.length; i++) stayNodes[i] = t.nodeIndex[stay[i]];
    leafyArr = leafy(sk, stayNodes);
  }
  const { from, twigs, first } = branchOut(sk, t, stay, points, r.spire ? boughsFor(sk, masses, line) : [], 1.1 * median, open ? 0.9 * mr[0] : Infinity, rng, leafyArr);
  if (open) drawTaut(sk, twigs, mp, k);
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    dress(twigs, first + i, pt.x, pt.y, pt.z, pt.wx, pt.wy, pt.wz, r.rise, median, sk, rng);
  }
  for (let i = 0; i < twigs.count; i++) {
    const old = i < first ? stay[i] : -1;
    light(twigs, i, mp, old < 0 ? points[i - first].mass : inMass[old], old < 0 ? 1 : out[old], k);
  }
  if (open || r.spire) {
    const held = dropHung(sk, twigs, mp, r.spire ? sk.count - from.length : 0, k);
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
    const count = Math.max(4, Math.round((2 * Math.PI * (reach - w)) / (1.3 * w)));
    line.fromInto(y);
    const ox = line.fx, oz = line.fz;
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + rng.range(-0.12, 0.12)) / count) * 2 * Math.PI, size = w * rng.range(0.9, 1.12), d = Math.max(0, reach - size) * rng.range(0.95, 1.03);
      masses.push({ x: ox + Math.cos(a) * d, y: y + (0.3 + (i % 2 ? 0.16 : -0.16) + rng.range(-0.1, 0.1)) * gap, z: oz + Math.sin(a) * d, r: size, h: 0.46 * gap, b: 0.5 * gap });
    }
    turn += 0.5;
    y += gap;
  }
  line.fromInto(height);
  masses.push({ x: line.fx, y: height - 0.6, z: line.fz, r: Math.max(0.3, line.ideal(up(height - 0.8))), ...even(0.75) });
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
  const tx = t.x, ty = t.y, tz = t.z, tc = t.count;
  let nearN = 0, nearX = 0, nearY = 0, nearZ = 0;
  const near = (x: number, y: number, z: number, w: number): void => {
    let n = 0, sx = 0, sy = 0, sz = 0;
    const hw = 0.7 * w;
    for (let i = 0; i < tc; i++) {
      const dx = (tx[i] - x) / w;
      if (dx > 1 || dx < -1) continue;
      const dy = (ty[i] - y) / hw;
      if (dy > 1 || dy < -1) continue;
      const dz = (tz[i] - z) / w;
      if (dx * dx + dy * dy + dz * dz > 1) continue;
      n++;
      sx += tx[i];
      sy += ty[i];
      sz += tz[i];
    }
    nearN = n;
    if (n) { nearX = sx / n; nearY = sy / n; nearZ = sz / n; }
    else { nearX = x; nearY = y; nearZ = z; }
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
      for (let i = 0; i < count; i++) {
        const a = ((i + c / 10) / count) * 2 * Math.PI;
        near(cx + out * Math.cos(a), y, cz + out * Math.sin(a), size);
        sum += Math.sqrt(nearN);
      }
      if (sum > most) { most = sum; turn = c / 10; }
    }
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + rng.range(-0.1, 0.1)) / count) * 2 * Math.PI, w = size * rng.range(0.88, 1.14), x = cx + out * Math.cos(a), z = cz + out * Math.sin(a);
      if (g) near(x, y, z, 1.2 * w);
      else { nearN = 0; nearX = x; nearY = y; nearZ = z; }
      const pull = nearN > 4 ? 0.55 : 0, h = 0.46 * w * r.flat;
      // (Sideways and up or down, not in: the crown keeps its width.)
      const px = x + pull * (nearX - x), pz = z + pull * (nearZ - z), s = Math.max(1, (0.98 * out) / (Math.hypot(px - cx, pz - cz) || 1));
      masses.push({ x: cx + (px - cx) * s, y: y + pull * clamp(nearY - y, -h, h) + (g ? rng.range(-0.25, 0.25) * h : 0), z: cz + (pz - cz) * s, r: w, h, b: 0.42 * h });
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
    else if (sk.radius[i] > 0.007) {
      const xi = sk.x[i], yi = sk.y[i], zi = sk.z[i];
      for (let l = 0; l < masses.length; l++) if (outOf(masses[l], xi, yi, zi) < 0.45) held[l] = 1;
    }
  }
  const outB: Bough[] = [];
  if (!stem.length) return outB;
  for (let l = 0; l < masses.length; l++) {
    if (held[l]) continue;
    const m = masses[l];
    line.fromInto(m.y);
    const ox = line.fx, oz = line.fz, far = Math.hypot(m.x - ox, m.z - oz), high = m.y + 0.1 * far;
    if (far < 0.4) continue;
    let at = stem[0], bestDiff = Math.abs(sk.y[at] - high);
    for (let si = 1; si < stem.length; si++) {
      const b = stem[si], diff = Math.abs(sk.y[b] - high);
      if (diff < bestDiff) { bestDiff = diff; at = b; }
    }
    const out = 1 + (0.45 * m.r) / far;
    outB.push({ stem: at, to: [ox + (m.x - ox) * out, m.y - 0.1 * m.b, oz + (m.z - oz) * out] });
  }
  return outB;
}

/**
 * Give every point a node to stand on: the nearest, or the end of a fine branch grown toward it where the nearest is
 * more than a spray (`long`) away. The `boughs` are grown first. A point with no wood within `longest` of it is left out, and
 * so is wood that is not `leafy`: a dead stub would send wires to a mass. The new sprays have room after the kept.
 */
function branchOut<P extends { x: number; y: number; z: number; node: number }>(
  sk: Skeleton, t: TwigInstances, stay: readonly number[], points: P[], boughs: readonly Bough[], long: number, longest: number, rng: Random, leafyArr?: Uint8Array,
) {
  const w = new Growth(sk, (i) => sk.order[i] > 0 && (!leafyArr || leafyArr[i] > 0));
  for (let bi = 0; bi < boughs.length; bi++) {
    const { stem, to } = boughs[bi];
    const sx = w.x[stem], sy = w.y[stem], sz = w.z[stem];
    const dx = to[0] - sx, dy = to[1] - sy, dz = to[2] - sz;
    const len = Math.hypot(dx, dy, dz), steps = Math.max(2, Math.ceil(len / 0.45)), bend = rng.range(-0.05, 0.05) * len;
    const ax = -dz / len, az = dx / len;
    let p = stem;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps, bow = 4 * f * (1 - f);
      p = w.add(p, sx + dx * f + ax * bow * bend, sy + dy * f + 0.05 * len * bow, sz + dz * f + az * bow * bend, (0.007 + 0.0055 * len) * (1 - 0.8 * f) + 0.002);
    }
  }
  // (The nearest to wood first, so that a branch grown for one carries those past it.)
  const pLen = points.length;
  const dists = new Float64Array(pLen);
  const order = new Int32Array(pLen);
  for (let i = 0; i < pLen; i++) {
    const pt = points[i];
    w.closestInto(pt.x, pt.y, pt.z);
    dists[i] = w.cDist;
    order[i] = i;
  }
  order.sort((a, b) => dists[a] - dists[b]);
  const copy = points.slice();
  points.length = 0;
  const nodes: number[] = [];
  for (let oi = 0; oi < pLen; oi++) {
    const pt = copy[order[oi]];
    w.closestInto(pt.x, pt.y, pt.z);
    const j = w.cNode, d = w.cDist;
    if (j < 0 || d > longest) continue;
    pt.node = w.toward(j, pt.x, pt.y, pt.z, long, 0.55, rng);
    points.push(pt);
    nodes.push(pt.node);
  }
  return { ...w.settle(t, stay, nodes), from: w.from, first: stay.length };
}

/** The nodes with a spray on them or farther out, from the nodes the sprays stand on. */
function leafy(sk: Skeleton, nodes: ArrayLike<number>): Uint8Array {
  const is = new Uint8Array(sk.count);
  for (let k = 0; k < nodes.length; k++) is[nodes[k]] = 1;
  for (let i = sk.count - 1; i > 0; i--) if (is[i] && sk.parent[i] >= 0) is[sk.parent[i]] = 1;
  return is;
}

/** The sprays that `stay`, with room for `more` after them. */
function pick(t: TwigInstances, stay: readonly number[], more = 0): TwigInstances {
  const stayLen = stay.length, count = stayLen + more;
  const copyF32 = (src: Float32Array): Float32Array => {
    const b = new Float32Array(count);
    for (let at = 0; at < stayLen; at++) b[at] = src[stay[at]];
    return b;
  };
  const copyI32 = (src: Int32Array): Int32Array => {
    const b = new Int32Array(count);
    for (let at = 0; at < stayLen; at++) b[at] = src[stay[at]];
    return b;
  };
  const copyU8 = (src: Uint8Array): Uint8Array => {
    const b = new Uint8Array(count);
    for (let at = 0; at < stayLen; at++) b[at] = src[stay[at]];
    return b;
  };
  const svSrc = t.sunVis4, svDst = new Float32Array(count * 4);
  for (let at = 0; at < stayLen; at++) {
    const s4 = stay[at] * 4, d4 = at * 4;
    svDst[d4] = svSrc[s4]; svDst[d4 + 1] = svSrc[s4 + 1]; svDst[d4 + 2] = svSrc[s4 + 2]; svDst[d4 + 3] = svSrc[s4 + 3];
  }
  const out: Record<string, unknown> = { count };
  for (const [name, a] of Object.entries(t) as [string, unknown][]) {
    if (!ArrayBuffer.isView(a)) continue;
    if (a === svSrc) { out[name] = svDst; continue; }
    const was = a as Float32Array | Int32Array | Uint8Array;
    if (was.length === t.count) {
      if (was instanceof Float32Array) out[name] = copyF32(was);
      else if (was instanceof Int32Array) out[name] = copyI32(was);
      else if (was instanceof Uint8Array) out[name] = copyU8(was);
      else {
        const anyArr = a as Float32Array;
        const b = new (anyArr.constructor as new (n: number) => Float32Array)(count);
        for (let at = 0; at < stayLen; at++) b[at] = anyArr[stay[at]];
        out[name] = b;
      }
    } else {
      const w = was.length / t.count;
      const b = new (was.constructor as new (n: number) => Float32Array)(count * w);
      for (let at = 0; at < stayLen; at++) {
        const srcOff = stay[at] * w, dstOff = at * w;
        for (let c = 0; c < w; c++) b[dstOff + c] = was[srcOff + c];
      }
      out[name] = b;
    }
  }
  return out as unknown as TwigInstances;
}

/** Wood added to a finished skeleton, node by node. */
class Growth {
  readonly sk: Skeleton;
  readonly old: number;
  count: number;
  private cap: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  parent: Int32Array;
  /** The old node each new one grew from. */
  readonly from: number[] = [];
  readonly least = new Map<number, number>();
  readonly wood = new Cubes(1);
  cNode = -1;
  cDist = Infinity;
  /** `on` says which of the old nodes may bear new wood; every one but the stem's, left out. */
  constructor(sk: Skeleton, on: (i: number) => boolean = (i) => sk.order[i] > 0) {
    this.sk = sk;
    this.old = sk.count;
    this.count = sk.count;
    this.cap = Math.max(1024, sk.count * 2);
    this.x = new Float64Array(this.cap);
    this.y = new Float64Array(this.cap);
    this.z = new Float64Array(this.cap);
    this.parent = new Int32Array(this.cap);
    this.x.set(sk.x.subarray(0, sk.count));
    this.y.set(sk.y.subarray(0, sk.count));
    this.z.set(sk.z.subarray(0, sk.count));
    this.parent.set(sk.parent.subarray(0, sk.count));
    for (let j = 0; j < this.old; j++) if (on(j)) this.wood.put(j, this.x[j], this.y[j], this.z[j]);
  }
  /** A node on `p`, `radius` thick at the least. */
  add(p: number, x: number, y: number, z: number, radius = 0, bears = true): number {
    const id = this.count++;
    if (id >= this.cap) {
      const next = this.cap << 1;
      this.cap = next;
      const nx = new Float64Array(next); nx.set(this.x); this.x = nx;
      const ny = new Float64Array(next); ny.set(this.y); this.y = ny;
      const nz = new Float64Array(next); nz.set(this.z); this.z = nz;
      const np = new Int32Array(next); np.set(this.parent); this.parent = np;
    }
    this.x[id] = x; this.y[id] = y; this.z[id] = z; this.parent[id] = p;
    this.from.push(p < this.old ? p : this.from[p - this.old]);
    if (radius) this.least.set(id, radius);
    if (bears) this.wood.put(id, x, y, z);
    return id;
  }
  /** The nearest node to a place -> `this.cNode`, distance -> `this.cDist`. */
  closestInto(px: number, py: number, pz: number): void {
    const { x, y, z, wood } = this;
    const entryId = wood.entryId, entryNext = wood.entryNext;
    const mask = wood.tableMask, used = wood.cellUsed;
    const cA = wood.cellA, cB = wood.cellB, cC = wood.cellC, head = wood.cellHead;
    const ga = Math.floor(px), gb = Math.floor(py), gc = Math.floor(pz);
    let node = -1, least = Infinity, least2 = Infinity;
    for (let out = 1; out <= 4 && node < 0; out++) {
      for (let a = -out; a <= out; a++) {
        const ca = ga + a, absA = a < 0 ? -a : a;
        const ha = Math.imul(ca, 73856093);
        for (let b = -out; b <= out; b++) {
          const cb = gb + b, absB = b < 0 ? -b : b;
          const hab = ha ^ Math.imul(cb, 19349663);
          // Skip interior cells already verified empty in earlier `out - 1` shells.
          const step = out === 1 || absA === out || absB === out ? 1 : 2 * out;
          for (let c = -out; c <= out; c += step) {
            const cc = gc + c;
            let slot = (hab ^ Math.imul(cc, 83492791)) & mask;
            while (used[slot]) {
              if (cA[slot] === ca && cB[slot] === cb && cC[slot] === cc) {
                for (let e = head[slot]; e >= 0; e = entryNext[e]) {
                  const j = entryId[e];
                  const dx = x[j] - px, dy = y[j] - py, dz = z[j] - pz;
                  if (dx * dx + dy * dy + dz * dz > least2) continue;
                  const d = Math.hypot(dx, dy, dz);
                  if (d < least) { least = d; least2 = d * d * (1 + 1e-12); node = j; }
                }
                break;
              }
              slot = (slot + 1) & mask;
            }
          }
        }
      }
    }
    this.cNode = node;
    this.cDist = least;
  }
  /** Grow from a node toward a place, by `step`, until it is no more than `near` away. Gives the last node. */
  toward(j: number, ax: number, ay: number, az: number, near: number, step: number, rng: Random): number {
    let d = Math.hypot(this.x[j] - ax, this.y[j] - ay, this.z[j] - az);
    while (d > near) {
      const s = step / d;
      const xj = this.x[j], yj = this.y[j], zj = this.z[j];
      j = this.add(j, xj + (ax - xj) * s + rng.range(-0.07, 0.07), yj + (ay - yj) * s + rng.range(-0.05, 0.08), zj + (az - zj) * s + rng.range(-0.07, 0.07));
      const now = Math.hypot(this.x[j] - ax, this.y[j] - ay, this.z[j] - az);
      if (now >= d) break;
      d = now;
    }
    return j;
  }
  /** Write the new wood to the skeleton, as thick as what it bears asks, and the sprays: those that `stay`, then one on each of `nodes`. */
  settle(t: TwigInstances, stay: readonly number[], nodes: readonly number[]): { twigs: TwigInstances } {
    const { sk, old, x, y, z, parent } = this, all = this.count, carried = new Float64Array(all);
    for (let k = 0; k < nodes.length; k++) for (let j = nodes[k]; j >= old; j = parent[j]) carried[j]++;
    const longer = <A extends Float32Array | Int32Array | Uint8Array>(a: A): A => { const b = new (a.constructor as new (n: number) => A)(all); b.set(a.subarray(0, old)); return b; };
    sk.count = all;
    const skX = new Float32Array(all), skY = new Float32Array(all), skZ = new Float32Array(all), skP = new Int32Array(all);
    for (let i = 0; i < all; i++) { skX[i] = x[i]; skY[i] = y[i]; skZ[i] = z[i]; skP[i] = parent[i]; }
    sk.x = skX; sk.y = skY; sk.z = skZ; sk.parent = skP;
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
    for (let i = 0; i < nodes.length; i++) made.nodeIndex[stay.length + i] = nodes[i];
    return { twigs: made };
  }
}

/**
 * Draw the limbs taut between the stem and the masses: wood in open air that sags, hooks or loops comes in to the line it
 * runs along, and a fork up to what it bears. Its sprays go with it.
 */
function drawTaut(sk: Skeleton, t: TwigInstances, mp: MassPack, k: number): void {
  const n = sk.count, { x, y, z, parent } = sk;
  const wasX = x.slice(0, n), wasY = y.slice(0, n), wasZ = z.slice(0, n);
  const on: number[][] = new Array(n);
  for (let i = 0; i < n; i++) on[i] = [];
  // (A stub without a leaf comes off the finished tree: it holds nothing.)
  const is = leafy(sk, t.nodeIndex);
  for (let i = 0; i < n; i++) if (is[i] && parent[i] >= 0) on[parent[i]].push(i);
  const open: number[] = [];
  for (let i = 0; i < n; i++) if (sk.order[i] && on[i].length && mp.nearest(x[i], y[i], z[i]) > 1) open.push(i);
  const openLen = open.length;
  // (From the tips in, then from the stem out: a pull runs the whole limb in one sweep.)
  for (let sweep = 0; sweep < 80; sweep++) {
    const rev = (sweep & 1) === 0;
    for (let q = 0; q < openLen; q++) {
      const i = rev ? open[openLen - 1 - q] : open[q];
      const pi = parent[i], oi = on[i], oLen = oi.length, denom = 1 + oLen;
      let sx = x[pi], sy = y[pi], sz = z[pi];
      for (let c = 0; c < oLen; c++) { const ch = oi[c]; sx += x[ch]; sy += y[ch]; sz += z[ch]; }
      x[i] += k * (sx / denom - x[i]);
      y[i] += k * (sy / denom - y[i]);
      z[i] += k * (sz / denom - z[i]);
    }
  }
  for (let i = 0; i < t.count; i++) { const j = t.nodeIndex[i]; t.x[i] += x[j] - wasX[j]; t.y[i] += y[j] - wasY[j]; t.z[i] += z[j] - wasZ[j]; }
}

/** How far wood may run through open air to its mass, in times its own radius: past it it is a wire, or a hook, and its sprays go. */
const OPEN_AIR = 70;
/** Drop the sprays that hang so, on the wood from node `first` on. (A spruce's own shoots cross from tier to tier.) */
function dropHung(sk: Skeleton, t: TwigInstances, mp: MassPack, first: number, k: number): TwigInstances {
  const air = new Float32Array(sk.count);
  for (let i = first; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.radius[i] > 0.04) continue;
    const open = mp.nearest(sk.x[i], sk.y[i], sk.z[i]) > 1.1;
    air[i] = air[p] + (open ? Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) / (OPEN_AIR * sk.radius[i]) : 0);
  }
  const stay: number[] = [];
  for (let i = 0; i < t.count; i++) {
    if (air[t.nodeIndex[i]] > 1) t.scale[i] *= 1 - k;
    if (t.scale[i] > 0.08) stay.push(i);
  }
  return pick(t, stay);
}

/** A branch this many times its own radius long with no needles by it (`dropHung` counts a pad's empty underside as in it) is a wire if it bears few sprays, and at so many times that whatever it bears. */
const WIRE = 60, WIRE_BEARS = 20, WIRE_ANYWAY = 3;
/** How near a spray's middle stands to wood it clothes (m). */
const CLOTHES = 0.5;
/** Drop the sprays at the ends of a flat-padded crown's wires: a thin branch seen bare under it against the sky. */
function dropWires(sk: Skeleton, t: TwigInstances, k: number): TwigInstances {
  const near = new Cubes(CLOTHES), n = t.count;
  const atX = new Float64Array(n), atY = new Float64Array(n), atZ = new Float64Array(n);
  const bears = new Int32Array(sk.count), air = new Float32Array(sk.count), cut = new Uint8Array(sk.count);
  for (let i = 0; i < n; i++) {
    const e = 0.4 * t.scale[i];
    const px = t.x[i] + e * t.dx[i], py = t.y[i] + e * t.dy[i], pz = t.z[i] + e * t.dz[i];
    atX[i] = px; atY[i] = py; atZ[i] = pz;
    near.put(i, px, py, pz);
    bears[t.nodeIndex[i]]++;
  }
  for (let i = sk.count - 1; i >= 0; i--) if (sk.parent[i] >= 0) bears[sk.parent[i]] += bears[i];
  const entryId = near.entryId, entryNext = near.entryNext;
  const clothed = (x: number, y: number, z: number): boolean => {
    for (let a = -1; a <= 1; a++) {
      const qx = x + a * CLOTHES;
      for (let b = -1; b <= 1; b++) {
        const qy = y + b * CLOTHES;
        for (let c = -1; c <= 1; c++) {
          for (let e = near.headAt(qx, qy, z + c * CLOTHES); e >= 0; e = entryNext[e]) {
            const i = entryId[e];
            if (Math.hypot(atX[i] - x, atY[i] - y, atZ[i] - z) < CLOTHES) return true;
          }
        }
      }
    }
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
  const stay: number[] = [];
  for (let i = 0; i < n; i++) {
    if (cut[t.nodeIndex[i]]) t.scale[i] *= 1 - k;
    if (t.scale[i] > 0.08) stay.push(i);
  }
  return pick(t, stay);
}

/** A new spray, from its node toward its point and a little out of its mass, its top side up; `rise` turns it upward, as a pine's shoots stand. */
function dress(t: TwigInstances, i: number, ax: number, ay: number, az: number, wx: number, wy: number, wz: number, rise: number, median: number, sk: Skeleton, rng: Random): void {
  const j = t.nodeIndex[i], sx = sk.x[j], sy = sk.y[j], sz = sk.z[j];
  const len = Math.hypot(ax - sx, ay - sy, az - sz) || 1;
  const x = (ax - sx) / len + 0.25 * wx, y = (ay - sy) / len + 0.25 * wy + rise + rng.range(-0.08, 0.12), z = (az - sz) / len + 0.25 * wz;
  const d = Math.hypot(x, y, z) || 1;
  t.x[i] = sx; t.y[i] = sy; t.z[i] = sz;
  t.dx[i] = x / d; t.dy[i] = y / d; t.dz[i] = z / d;
  t.boneT[i] = 1;
  t.scale[i] = clamp(len * 1.02, 0.62 * median, 1.1 * median);
  const up0 = 0.4 * wx, up1 = 0.4 * wy + 0.8, up2 = 0.4 * wz;
  const dx = t.dx[i], dy = t.dy[i], dz = t.dz[i];
  const along = up0 * dx + up1 * dy + up2 * dz;
  const ux = up0 - along * dx, uy = up1 - along * dy, uz = up2 - along * dz, ul = Math.hypot(ux, uy, uz) || 1;
  t.upx[i] = ux / ul; t.upy[i] = uy / ul; t.upz[i] = uz / ul;
  t.variant[i] = Math.floor(rng.next() * 3);
  t.crownShell[i] = 0.9;
  // (Nothing of its own to be lit by before: `light` mixes from these.)
  t.sky[i] = 0.8;
  t.lobeNy[i] = 1;
  const o4 = 4 * i;
  t.sunVis4[o4] = 0.8; t.sunVis4[o4 + 1] = 0.8; t.sunVis4[o4 + 2] = 0.8; t.sunVis4[o4 + 3] = 0.8;
}

/** Light a spray as part of its mass: facing as the mass does there, in the shade the other masses throw on it. */
function light(t: TwigInstances, i: number, mp: MassPack, own: number, out: number, k: number): void {
  const e = 0.4 * t.scale[i], x = t.x[i], y = t.y[i], z = t.z[i];
  mp.facingInto(own, x + e * t.dx[i], y + e * t.dy[i], z + e * t.dz[i]);
  const fx = mp.fx, fy = mp.fy, fz = mp.fz;
  const deep = 0.5 + 0.5 * smooth(0.45, 0.95, out);
  const open = 0.45 * mp.through(own, x, y, z, 0, 1, 0) + 0.55 * mp.through(own, x, y, z, 0.8 * fx, Math.max(0.25, fy), 0.8 * fz);
  t.lobeNx[i] = t.lobeNx[i] + (fx - t.lobeNx[i]) * k;
  t.lobeNy[i] = t.lobeNy[i] + (fy - t.lobeNy[i]) * k;
  t.lobeNz[i] = t.lobeNz[i] + (fz - t.lobeNz[i]) * k;
  const skyGoal = clamp(0.1 + 0.9 * (0.12 + 0.88 * smooth(-0.5, 0.85, fy)) * open * deep, 0.05, 1);
  t.sky[i] = t.sky[i] + (skyGoal - t.sky[i]) * k;
  // (Leaves on a mass's underside have the sun on their far side, and let some of it through.)
  const lit = 0.34 * (1 - smooth(-0.6, 0.25, fy)) * smooth(0.4, 0.9, out);
  const sv = t.sunVis4, o4 = 4 * i;
  const floorGoal = lit > 0.02 ? lit : 0.02;
  for (let c = 0; c < 4; c++) {
    const facingSun = smooth(-0.35, 0.55, fx * SUN_X[c] + fy * SUN_Y[c] + fz * SUN_Z[c]);
    // Since `throughSun <= 1`, if `facingSun * deep <= floorGoal`, `max(clamp(sun, 0.02, 1), lit) === floorGoal`.
    let goal: number;
    if (facingSun * deep <= floorGoal) {
      goal = floorGoal;
    } else {
      const sun = clamp(facingSun * mp.throughSun(own, x, y, z, c) * deep, 0.02, 1);
      goal = sun > lit ? sun : lit;
    }
    sv[o4 + c] = sv[o4 + c] + (goal - sv[o4 + c]) * k;
  }
}

/** Set a new spray on its node: which way it points, its top side, how long it is. Nothing of its own to be lit by before: `light` mixes from these. */
function lay(t: TwigInstances, i: number, sk: Skeleton, wx: number, wy: number, wz: number, tx: number, ty: number, tz: number, scale: number, rng: Random): void {
  const j = t.nodeIndex[i], d = Math.hypot(wx, wy, wz) || 1;
  const d0 = wx / d, d1 = wy / d, d2 = wz / d;
  t.x[i] = sk.x[j]; t.y[i] = sk.y[j]; t.z[i] = sk.z[j];
  t.dx[i] = d0; t.dy[i] = d1; t.dz[i] = d2;
  const along = tx * d0 + ty * d1 + tz * d2;
  const u0 = tx - along * d0, u1 = ty - along * d1, u2 = tz - along * d2, ul = Math.hypot(u0, u1, u2) || 1;
  t.upx[i] = u0 / ul; t.upy[i] = u1 / ul; t.upz[i] = u2 / ul;
  t.boneT[i] = 1;
  t.scale[i] = scale;
  t.variant[i] = Math.floor(rng.next() * 3);
  t.crownShell[i] = 0.9;
  t.sky[i] = 0.8;
  t.lobeNy[i] = 1;
  const o4 = 4 * i;
  t.sunVis4[o4] = 0.8; t.sunVis4[o4 + 1] = 0.8; t.sunVis4[o4 + 2] = 0.8; t.sunVis4[o4 + 3] = 0.8;
}

/** Wood that falls steeper than this, and thinner than `STRAND_THIN` (m, radius), is a hanging strand, and all on it. */
const STRAND_FALL = -0.6, STRAND_THIN = 0.02;

/**
 * A weeping crown made ideal. The limbs are drawn to the dome and each strand goes with the branch it hangs from. Strands
 * that reach the crown's foot are let down or taken up to an even hem; where the dome is bare new ones are grown over it.
 * They fall from billows, each lit as one form with what hangs under it.
 */
function idealizeCurtain(sk: Skeleton, t: TwigInstances, height: number, base: number, rng: Random, r: Recipe, k: number, slope?: Slope): { twigs: TwigInstances; from: number[] } {
  const n = t.count, old = sk.count;
  const sortedScale = Float32Array.from(t.scale);
  sortedScale.sort();
  const median = sortedScale[n >> 1];
  const line = domeOver(t, height - 0.2, base, r, slope), { cx, cz, wide, mid } = line;
  const clearTmp = slope ? new Float64Array(2) : undefined;
  const offX = new Float64Array(n), offY = new Float64Array(n), offZ = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    offX[i] = t.x[i] - sk.x[j]; offY[i] = t.y[i] - sk.y[j]; offZ[i] = t.z[i] - sk.z[j];
  }
  /** The node each strand hangs from, for the nodes on one; -1 off them. */
  const root = new Int32Array(old).fill(-1);
  for (let i = 0; i < old; i++) {
    const p = sk.parent[i];
    if (p < 0 || !sk.order[i]) continue;
    if (root[p] >= 0) root[i] = root[p];
    else if (sk.radius[i] < STRAND_THIN && (sk.y[i] - sk.y[p]) / (Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]) || 1) < STRAND_FALL) root[i] = p;
  }
  // How far its limbs reach each way, smoothed, and drawn to the dome from there.
  const reach = new Float64Array(AROUND).fill(0);
  const atX = sk.x.slice(0, old), atY = sk.y.slice(0, old), atZ = sk.z.slice(0, old);
  for (let i = 0; i < old; i++) if (sk.order[i] && root[i] < 0) {
    line.bearingInto(atX[i], atY[i], atZ[i]);
    const f = line.bd / line.ideal(line.bb), aFloor = Math.floor(line.ba);
    for (let q = -3; q <= 3; q++) {
      const c = (aFloor + q + AROUND) % AROUND;
      const v = f * (1 - 0.05 * Math.abs(q));
      if (v > reach[c]) reach[c] = v;
    }
  }
  for (let i = 0; i < old; i++) {
    if (!sk.order[i]) continue;
    if (root[i] >= 0) {
      const j = root[i];
      sk.x[i] = atX[i] + sk.x[j] - atX[j];
      sk.y[i] = atY[i] + sk.y[j] - atY[j];
      sk.z[i] = atZ[i] + sk.z[j] - atZ[j];
      continue;
    }
    line.bearingInto(atX[i], atY[i], atZ[i]);
    const d = line.bd, full = line.ideal(line.bb);
    if (d < 1e-3) continue;
    const f = d / full, now = 0.5 * (reach[Math.floor(line.ba) % AROUND] + 1), to = Math.min(0.9, f / Math.max(0.4, now)), w = k * r.dome * smooth(0.2, 0.8, f), s = 1 + w * (to / f - 1);
    sk.x[i] = cx + (sk.x[i] - cx) * s;
    sk.y[i] = mid + (sk.y[i] - mid) * s;
    sk.z[i] = cz + (sk.z[i] - cz) * s;
    if (slope) {
      clearOfHillInto(slope, line, sk.x[i], sk.y[i], sk.z[i], HILL_ROOM, clearTmp!);
      sk.x[i] = clearTmp![0]; sk.z[i] = clearTmp![1];
    }
  }
  // The crown's billows, each with a fall of strands of its own.
  let billows = domeMasses((up) => line.ideal((up / Math.PI + 0.5) * UP), wide, cx, mid, cz, median, r, rng);
  if (slope) billows = massesClear(billows, slope, line);
  const bLen = billows.length;
  const bx = new Float64Array(bLen), bz = new Float64Array(bLen), br = new Float64Array(bLen), br2 = new Float64Array(bLen);
  for (let i = 0; i < bLen; i++) { bx[i] = billows[i].x; bz[i] = billows[i].z; const r = billows[i].r; br[i] = r; br2[i] = r * r; }
  let uIdx = 0, uDist = Infinity;
  const underInto = (x: number, z: number): void => {
    let best = 0, least = Infinity, least2 = Infinity;
    for (let i = 0; i < bLen; i++) {
      const dx = x - bx[i], dz = z - bz[i];
      if (dx * dx + dz * dz > least2 * br2[i]) continue;
      const d = Math.hypot(dx, dz) / br[i];
      if (d < least) { least = d; least2 = d * d * (1 + 1e-12); best = i; }
    }
    uIdx = best; uDist = least;
  };
  // Each strand's foot, its sprays counted.
  const foot = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const j = t.nodeIndex[i];
    if (root[j] >= 0) {
      const rj = root[j], val = sk.y[j] + offY[i] + 0.9 * t.scale[i] * t.dy[i];
      const prev = foot.get(rj);
      if (prev === undefined || val < prev) foot.set(rj, val);
    }
  }
  const falls: number[] = [];
  for (const [j, y] of foot) falls.push(sk.y[j] - y);
  falls.sort((a, b) => a - b);
  const fall = falls[Math.floor(0.7 * falls.length)] ?? 2;
  // (Longest under a billow's middle, so that each ends in a point.)
  const hem = (x: number, z: number) => {
    underInto(x, z);
    return riseAt(slope, x, z) + base + height * (0.015 + 0.09 * Math.min(1.3, uDist) ** 2);
  };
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
    t.x[i] = sk.x[j] + offX[i]; t.y[i] = sk.y[j] + offY[i]; t.z[i] = sk.z[j] + offZ[i];
    const txi = t.x[i], tyi = t.y[i], tzi = t.z[i];
    // (A strand of its own that hangs clear of every billow is a stray.)
    if (root[j] >= 0) {
      underInto(txi, tzi);
      if (uDist > 1.08) t.scale[i] *= 1 - k;
      else if (Math.hypot(txi - cx, tzi - cz) < 0.55 * wide && tyi < mid + 0.45 * (height - mid) && rng.next() < 0.6 * k) t.scale[i] = 0;
    } else if (Math.hypot(txi - cx, tzi - cz) < 0.55 * wide && tyi < mid + 0.45 * (height - mid) && rng.next() < 0.6 * k) t.scale[i] = 0;
    if (t.scale[i] <= 0.08) continue;
    stay.push(i);
    const e = 0.4 * t.scale[i];
    cover.put(i, txi + e * t.dx[i], tyi + e * t.dy[i], tzi + e * t.dz[i]);
  }

  // New strands from the bare places of the dome: out over it, then straight down.
  const w = new Growth(sk, (i) => sk.order[i] > 0 && root[i] < 0), nodes: number[] = [];
  const wayX: number[] = [], wayY: number[] = [], wayZ: number[] = [];
  const apart = 0.62 / Math.sqrt(Math.max(0.05, k)), spots = Math.round((2 * Math.PI * wide * (0.5 * (height - mid) + 0.5 * wide)) / (apart * apart));
  for (let i = 0; i < spots; i++) {
    const u = 1 - (i + 0.5) / spots, a = i * 2.399963 + rng.range(-0.2, 0.2), h = Math.sqrt(1 - u * u);
    const wdx = Math.cos(a) * h, wdy = u, wdz = Math.sin(a) * h;
    // The farthest face of a billow that way; a cleft between two lies deeper.
    let d = 0, on = billows[0];
    for (let bi = 0; bi < bLen; bi++) {
      const m = billows[bi], e = leavesRaw(m, cx, mid, cz, wdx, wdy, wdz);
      if (e > d) { d = e; on = m; }
    }
    if (d <= 0) continue;
    d *= rng.range(0.94, 1);
    const px = cx + wdx * d, py = mid + wdy * d, pz = cz + wdz * d;
    const face = facing(on, px, py, pz), flat = Math.hypot(face[0], face[2]) || 1, outX = face[0] / flat, outZ = face[2] / flat;
    if (cover.count(px, py, pz) >= 2) continue;
    w.closestInto(px, py, pz);
    const j = w.cNode, far = w.cDist;
    if (j < 0 || far > 0.4 * wide) continue;
    let node = w.toward(j, px, py, pz, 0.3, 0.4, rng);
    let x = w.x[node], y = w.y[node], z = w.z[node];
    // (The twig it hangs from is leafy too where it comes out of the crown.)
    for (let c = 0, q = node; c < 3 && q >= old; c++, q = w.parent[q]) {
      nodes.push(q);
      wayX.push(0.6 * outX + rng.range(-0.4, 0.4));
      wayY.push(-1);
      wayZ.push(0.6 * outZ + rng.range(-0.4, 0.4));
    }
    const hemY = hem(x, z);
    const rngFall = rng.range(0.6, 1.1);
    underInto(x, z);
    const end = Math.max(hemY + 0.8 * median, y - fall * rngFall * (1.15 - 0.35 * Math.min(1, uDist))), step = 0.32;
    for (let sl = clamp(1.1 * on.r - 0.6, 0.5, 2) * Math.max(0, face[1]); y > end; sl *= 0.7) {
      // (It lies on the billow while that is flat, and leaves it for the ground.)
      const c = step / Math.hypot(1, sl);
      x = x + outX * sl * c + rng.range(-0.015, 0.015);
      y = y - c;
      z = z + outZ * sl * c + rng.range(-0.015, 0.015);
      node = w.add(node, x, y, z, 0.0016, false);
      nodes.push(node);
      wayX.push(0.7 * outX * sl + rng.range(-0.1, 0.1));
      wayY.push(-1);
      wayZ.push(0.7 * outZ * sl + rng.range(-0.1, 0.1));
      cover.put(-1, x, y - 0.4 * median, z);
    }
  }
  const { twigs } = w.settle(t, stay, nodes);
  for (let i = 0; i < nodes.length; i++) {
    const j = nodes[i];
    lay(twigs, stay.length + i, sk, wayX[i], wayY[i], wayZ[i], sk.x[j] - cx, 0.1, sk.z[j] - cz, median * rng.range(0.8, 1.05), rng);
  }

  const tresses = columns(twigs, billows, underInto, () => uIdx, () => uDist);
  const tressPack = new MassPack(tresses);
  for (let i = 0; i < twigs.count; i++) {
    const e = 0.4 * twigs.scale[i];
    const v = tressPack.nearest(twigs.x[i] + e * twigs.dx[i], twigs.y[i] + e * twigs.dy[i], twigs.z[i] + e * twigs.dz[i]);
    light(twigs, i, tressPack, tressPack.nearIdx, clamp(v, 0, 1), k);
  }
  return { twigs, from: w.from };
}

/** The columns the billows and what falls from them fill. */
function columns(t: TwigInstances, billows: readonly Mass[], underInto: (x: number, z: number) => void, getIdx: () => number, getDist: () => number): Mass[] {
  const bLen = billows.length;
  const highArr = new Float64Array(bLen), lowArr = new Float64Array(bLen);
  for (let i = 0; i < bLen; i++) { highArr[i] = billows[i].y + billows[i].h; lowArr[i] = billows[i].y; }
  for (let i = 0; i < t.count; i++) {
    underInto(t.x[i], t.z[i]);
    if (getDist() < 1) {
      const idx = getIdx(), v = t.y[i] + 0.8 * t.scale[i] * t.dy[i];
      if (v < lowArr[idx]) lowArr[idx] = v;
    }
  }
  const out: Mass[] = new Array(bLen);
  for (let i = 0; i < bLen; i++) {
    const m = billows[i], high = highArr[i], low = lowArr[i], y = 0.7 * high + 0.3 * low;
    out[i] = { x: m.x, y, z: m.z, r: 1.05 * m.r, h: high - y, b: 1.15 * (y - low) };
  }
  return out;
}

/** How far from a place the way out of a mass is, 0 where the way does not meet it. */
function leavesRaw(m: Mass, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
  const high = 0.5 * (m.h + m.b), ox = (x - m.x) / m.r, oy = (y - m.y) / high, oz = (z - m.z) / m.r;
  const vx = dx / m.r, vy = dy / high, vz = dz / m.r;
  const a = vx * vx + vy * vy + vz * vz, b = ox * vx + oy * vy + oz * vz, disc = b * b - a * (ox * ox + oy * oy + oz * oz - 1);
  return disc < 0 ? 0 : Math.max(0, (Math.sqrt(disc) - b) / a);
}
