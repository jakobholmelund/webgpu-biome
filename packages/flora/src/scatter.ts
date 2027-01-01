// Thomas-cluster & ecological scatterer for `webgpu-flora`.
// Produces packed `FLORA_STRIDE` (`8`) Float32Arrays and an optional `1 m` turf-suppression mask.

import { type FloraSpecies } from "./species.ts";

/** `[x, y, z, speciesIdx, height, radius, yaw, seed]`. */
export const FLORA_STRIDE = 8;

export interface FloraSiteSample {
  x: number;
  z: number;
  height: number;
  slopeDeg: number;
  moisture: number;
  soilPh: number;
  fertility: number;
  exposure: number;
  shelter: number;
  litter: number;
  coniferShare: number;
  mycorrhiza: number;
}

export interface FloraScatterRule {
  speciesIndex: number;
  spacing: number;
  colonyRadius: number;
  suitability: (site: FloraSiteSample) => number;
  /** How evenly it stands there, 0 to 1: at 0 (usual) only in its colonies with bare ground between them, at 1 as a sown field. Not for `clonal`. */
  even?: (site: FloraSiteSample) => number;
  scaleRange?: readonly [number, number];
  suppressesTurf?: boolean;
  /** Where its foot stands, if not on the ground: a water-lily's pads at the water's own height. */
  standsAt?: (site: FloraSiteSample) => number;
  /** Coalescing `8–25 m` clonal vegetative carpet mode with sharp edge fronts and zero stray dots. */
  clonal?: boolean;
}

export interface ScatterFloraOptions {
  x0: number;
  z0: number;
  width: number;
  depth: number;
  maxInstances: number;
  seed?: number;
  species: readonly FloraSpecies[];
  rules: readonly FloraScatterRule[];
  sampleAt: (x: number, z: number) => FloraSiteSample;
}

export interface ScatterFloraResult {
  instances: Float32Array;
  count: number;
  /** Per instance: `1` if it keeps turf off the ground under it (stamped into `turfSuppressGrid`). */
  suppressesTurf: Uint8Array;
  turfSuppressGrid: Uint8Array;
  gridNx: number;
  gridNz: number;
  gridCell: number;
}

function hash01(idx: number, seed: number): number {
  let h = Math.imul(idx ^ seed, 0x9e3779b1) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function hashCell2(ix: number, iz: number, seed: number): number {
  const h = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663) ^ Math.imul(seed, 83492791)) >>> 0;
  return hash01(h, seed);
}

/**
 * Multi-centre Thomas-cluster colony envelope in `[0, 1]` around `(x, z)`.
 */
function colonyEnvelope(x: number, z: number, colonyRadius: number, seed: number): number {
  if (colonyRadius <= 0.1) return 1;
  const cellM = colonyRadius * 2.3;
  const cx0 = Math.floor(x / cellM);
  const cz0 = Math.floor(z / cellM);
  let best = 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const ix = cx0 + dx;
      const iz = cz0 + dz;
      // ~55% of colony squares hold an active mother colony.
      if (hashCell2(ix, iz, seed + 17) > 0.58) continue;
      const mx = (ix + 0.18 + 0.64 * hashCell2(ix, iz, seed + 41)) * cellM;
      const mz = (iz + 0.18 + 0.64 * hashCell2(ix, iz, seed + 73)) * cellM;
      const rScale = 0.62 + 0.72 * hashCell2(ix, iz, seed + 109);
      const dist = Math.hypot(x - mx, z - mz);
      const reach = colonyRadius * rScale;
      if (dist < reach * 1.45) {
        const val = Math.exp(-Math.pow(dist / reach, 2) * 1.35);
        if (val > best) best = val;
      }
    }
  }
  // Allow sparse satellite strays outside core colonies.
  return Math.min(1, best + 0.08);
}

function smoothstep01(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / Math.max(1e-5, e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Coalescing `8–25 m` clonal vegetative carpet envelope (`cover` with sharp fronts + `vigor` center density).
 */
function clonalCarpetEnvelope(x: number, z: number, colonyRadius: number, seed: number): { cover: number; vigor: number } {
  if (colonyRadius <= 0.1) return { cover: 1, vigor: 1 };
  // Domain warp clones organically along micro-contours.
  const wx = x + 3.2 * Math.sin(z * 0.11 + x * 0.07 + seed * 0.01) + 1.3 * Math.cos(z * 0.27 - x * 0.19);
  const wz = z + 3.2 * Math.cos(x * 0.12 - z * 0.08 + seed * 0.01) + 1.3 * Math.sin(x * 0.25 + z * 0.21);
  const cellM = Math.min(28, Math.max(9.5, colonyRadius * 1.68));
  const cx0 = Math.floor(wx / cellM);
  const cz0 = Math.floor(wz / cellM);
  let fieldSum = 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const ix = cx0 + dx;
      const iz = cz0 + dz;
      if (hashCell2(ix, iz, seed + 23) > 0.64) continue;
      const mx = (ix + 0.15 + 0.7 * hashCell2(ix, iz, seed + 47)) * cellM;
      const mz = (iz + 0.15 + 0.7 * hashCell2(ix, iz, seed + 83)) * cellM;
      const reach = Math.min(24, Math.max(7.5, colonyRadius * (0.85 + 0.65 * hashCell2(ix, iz, seed + 113))));
      const d = Math.hypot(wx - mx, wz - mz);
      if (d < reach * 1.35) {
        fieldSum += Math.exp(-Math.pow(d / reach, 2) * 1.15);
      }
    }
  }
  const cover = smoothstep01(0.42, 0.62, fieldSum);
  const vigor = 0.72 + 0.42 * smoothstep01(0.42, 0.96, fieldSum);
  return { cover, vigor };
}

/**
 * Fair multi-species quota allocation via iterative `sqrt(count)` water-filling.
 * Rules whose total candidates fit inside their share keep all candidates; the
 * remainder is shared smoothly across abundant species so no single rule starves others.
 */
function computeWaterfillQuotas(counts: readonly number[], maxInstances: number): number[] {
  const n = counts.length;
  const quotas = new Array<number>(n).fill(0);
  if (n === 0 || maxInstances <= 0) return quotas;

  let total = 0;
  for (let i = 0; i < n; i++) total += counts[i];
  if (total <= maxInstances) {
    for (let i = 0; i < n; i++) quotas[i] = counts[i];
    return quotas;
  }

  const unlocked = new Set<number>();
  for (let i = 0; i < n; i++) {
    if (counts[i] > 0) unlocked.add(i);
  }
  let remaining = maxInstances;

  while (unlocked.size > 0 && remaining > 0) {
    let wSum = 0;
    const weights = new Map<number, number>();
    for (const i of unlocked) {
      const w = Math.sqrt(counts[i]);
      weights.set(i, w);
      wSum += w;
    }
    if (wSum <= 0) break;

    let frozeAny = false;
    for (const i of [...unlocked]) {
      const share = (remaining * weights.get(i)!) / wSum;
      if (counts[i] <= share) {
        quotas[i] = counts[i];
        remaining -= counts[i];
        unlocked.delete(i);
        frozeAny = true;
      }
    }
    if (frozeAny) continue;

    let assigned = 0;
    const rems: { i: number; frac: number }[] = [];
    for (const i of unlocked) {
      const exact = (remaining * weights.get(i)!) / wSum;
      const whole = Math.floor(exact);
      quotas[i] = whole;
      assigned += whole;
      rems.push({ i, frac: exact - whole });
    }
    rems.sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.i - b.i));
    let leftover = remaining - assigned;
    for (let k = 0; k < rems.length && leftover > 0; k++) {
      const idx = rems[k].i;
      if (quotas[idx] < counts[idx]) {
        quotas[idx]++;
        leftover--;
      }
    }
    break;
  }

  return quotas;
}

interface FloraCandidate {
  x: number;
  y: number;
  z: number;
  speciesIndex: number;
  h: number;
  rad: number;
  yaw: number;
  pSeed: number;
  prob: number;
  suppressesTurf: boolean;
  clonal: boolean;
  isSolidGuard: boolean;
  prio: number;
  cellId: number;
}

/** Scatter undergrowth species using ecological suitability, colony clustering, fair multi-species quotas, and overlap guards. */
export function scatterFlora(opts: ScatterFloraOptions): ScatterFloraResult {
  const seed = opts.seed ?? 4242;
  const gridCell = 1;
  const gridNx = Math.max(2, Math.ceil(opts.width / gridCell));
  const gridNz = Math.max(2, Math.ceil(opts.depth / gridCell));
  const turfSuppressGrid = new Uint8Array(gridNx * gridNz);

  // Spatial bucket guard for cushions & deadwood so hummocks don't stack on identical centers.
  const guardCell = 2;
  const guardBuckets = new Map<string, [number, number, number][]>();

  const perRule: FloraCandidate[][] = opts.rules.map(() => []);

  for (let rIdx = 0; rIdx < opts.rules.length; rIdx++) {
    const rule = opts.rules[rIdx];
    const sp = opts.species[rule.speciesIndex];
    if (!sp) continue;

    const spacing = Math.max(0.35, rule.spacing);
    const cols = Math.max(1, Math.floor(opts.width / spacing));
    const rows = Math.max(1, Math.floor(opts.depth / spacing));
    const ruleSeed = seed + rIdx * 997;
    const isSolidGuard = sp.archetype === "cushion" || sp.archetype === "deadwood";
    const list = perRule[rIdx];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cellId = r * cols + c;
        const jx = (hash01(cellId, ruleSeed + 13) - 0.5) * 0.88;
        const jz = (hash01(cellId, ruleSeed + 29) - 0.5) * 0.88;
        const x = opts.x0 + (c + 0.5 + jx) * spacing;
        const z = opts.z0 + (r + 0.5 + jz) * spacing;

        const site = opts.sampleAt(x, z);
        const suit = rule.suitability(site);
        if (suit <= 0.04) continue;

        let cluster = 1;
        let vigor = 1;
        if (rule.clonal) {
          const carpet = clonalCarpetEnvelope(x, z, rule.colonyRadius, ruleSeed + 51);
          if (carpet.cover <= 0.01) continue;
          cluster = carpet.cover;
          vigor = carpet.vigor;
        } else {
          cluster = colonyEnvelope(x, z, rule.colonyRadius, ruleSeed + 51);
          if (rule.even) cluster += (1 - cluster) * Math.min(1, Math.max(0, rule.even(site)));
        }
        const prob = suit * cluster;
        if (rule.clonal && prob < 0.34) continue;
        if (hash01(cellId, ruleSeed + 67) > prob) continue;

        const sr = rule.scaleRange ?? [0.78, 1.24];
        const scale = (sr[0] + hash01(cellId, ruleSeed + 83) * (sr[1] - sr[0])) * vigor;
        const h = sp.height * scale;
        const rad = sp.radius * scale;
        const yaw = hash01(cellId, ruleSeed + 101) * Math.PI * 2;
        const pSeed = Math.floor(hash01(cellId, ruleSeed + 131) * 1_000_000);
        const prio = hash01(cellId, ruleSeed + 199);

        list.push({
          x,
          y: rule.standsAt ? rule.standsAt(site) : site.height,
          z,
          speciesIndex: rule.speciesIndex,
          h,
          rad,
          yaw,
          pSeed,
          prob,
          suppressesTurf: Boolean(rule.suppressesTurf),
          clonal: Boolean(rule.clonal),
          isSolidGuard,
          prio,
          cellId,
        });
      }
    }
    list.sort((a, b) => {
      const ka = rule.clonal ? 1 - a.prob + a.prio * 0.16 : a.prio;
      const kb = rule.clonal ? 1 - b.prob + b.prio * 0.16 : b.prio;
      return ka !== kb ? ka - kb : a.cellId - b.cellId;
    });
  }

  const quotas = computeWaterfillQuotas(
    perRule.map((arr) => arr.length),
    opts.maxInstances,
  );

  const raw: number[] = [];
  const stamped: number[] = [];
  let count = 0;
  const suppression: TurfSuppressionGrid = { cells: turfSuppressGrid, nx: gridNx, nz: gridNz, x0: opts.x0, z0: opts.z0, cell: gridCell };

  const tryAccept = (cand: FloraCandidate): boolean => {
    if (cand.isSolidGuard) {
      const gx = Math.floor(cand.x / guardCell);
      const gz = Math.floor(cand.z / guardCell);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const list = guardBuckets.get(`${gx + dx},${gz + dz}`);
          if (!list) continue;
          for (const [ox, oz, or] of list) {
            if (Math.hypot(cand.x - ox, cand.z - oz) < (cand.clonal ? 0.38 : 0.58) * (cand.rad + or)) {
              return false;
            }
          }
        }
      }
      const bKey = `${gx},${gz}`;
      let bucket = guardBuckets.get(bKey);
      if (!bucket) guardBuckets.set(bKey, (bucket = []));
      bucket.push([cand.x, cand.z, cand.rad]);
    }

    raw.push(cand.x, cand.y, cand.z, cand.speciesIndex, cand.h, cand.rad, cand.yaw, cand.pSeed);
    count++;

    // Only a colony's core (not its stray outliers) keeps turf off the ground under it.
    const suppresses = cand.suppressesTurf && cand.prob > 0.56;
    stamped.push(suppresses ? 1 : 0);
    if (suppresses) {
      // Stamp from the values the packed row will hold, so a host can rebuild this grid from the rows.
      stampTurfSuppression(suppression, Math.fround(cand.x), Math.fround(cand.z), Math.fround(cand.rad));
    }
    return true;
  };

  const cursor = new Array<number>(perRule.length).fill(0);
  for (let rIdx = 0; rIdx < perRule.length && count < opts.maxInstances; rIdx++) {
    const cands = perRule[rIdx];
    const target = quotas[rIdx];
    let accepted = 0;
    let i = 0;
    while (i < cands.length && accepted < target && count < opts.maxInstances) {
      if (tryAccept(cands[i])) accepted++;
      i++;
    }
    cursor[rIdx] = i;
  }

  // Fill any leftover capacity freed by solid-guard rejections deterministically.
  if (count < opts.maxInstances) {
    const overflow: FloraCandidate[] = [];
    for (let rIdx = 0; rIdx < perRule.length; rIdx++) {
      const cands = perRule[rIdx];
      for (let i = cursor[rIdx]; i < cands.length; i++) overflow.push(cands[i]);
    }
    overflow.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.cellId - b.cellId));
    for (let i = 0; i < overflow.length && count < opts.maxInstances; i++) {
      tryAccept(overflow[i]);
    }
  }

  return {
    instances: new Float32Array(raw),
    count,
    suppressesTurf: Uint8Array.from(stamped),
    turfSuppressGrid,
    gridNx,
    gridNz,
    gridCell,
  };
}

/** A grid of cells where flora keeps turf off the ground (`1`), as `scatterFlora` makes it. */
export interface TurfSuppressionGrid {
  cells: Uint8Array;
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  cell: number;
}

/** An empty suppression grid over an area, laid out as `scatterFlora` lays out its own (1 m cells). */
export function makeTurfSuppressionGrid(x0: number, z0: number, width: number, depth: number, cell = 1): TurfSuppressionGrid {
  const nx = Math.max(2, Math.ceil(width / cell));
  const nz = Math.max(2, Math.ceil(depth / cell));
  return { cells: new Uint8Array(nx * nz), nx, nz, x0, z0, cell };
}

/**
 * Mark the cells a plant of `radius` at `(x, z)` keeps turf off: those whose centres lie within
 * `0.82 * radius`. The one rule `scatterFlora` uses, so a host that adds, removes, or restores plants
 * can rebuild the same grid from packed rows and their `suppressesTurf` flags.
 */
export function stampTurfSuppression(grid: TurfSuppressionGrid, x: number, z: number, radius: number): void {
  const { cells, nx, nz, x0, z0, cell } = grid;
  const radCells = Math.ceil(radius / cell);
  const ci = Math.floor((x - x0) / cell);
  const cj = Math.floor((z - z0) / cell);
  const ci0 = Math.max(0, ci - radCells);
  const ci1 = Math.min(nx - 1, ci + radCells);
  const cj0 = Math.max(0, cj - radCells);
  const cj1 = Math.min(nz - 1, cj + radCells);
  for (let j = cj0; j <= cj1; j++) {
    const cz = z0 + (j + 0.5) * cell;
    for (let i = ci0; i <= ci1; i++) {
      const cx = x0 + (i + 0.5) * cell;
      if (Math.hypot(cx - x, cz - z) <= radius * 0.82) cells[j * nx + i] = 1;
    }
  }
}
