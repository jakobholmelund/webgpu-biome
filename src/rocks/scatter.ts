// Geological scatterer for `webgpu-rocks` (`outcrop`, `cliff-contour`, `talus-foot`, `streambed`).
// Produces packed `ROCK_STRIDE` (`8`) Float32Arrays, a `1 m` solid rock footprint mask
// (`rockCoverGrid`), and a `1 m` boulder/cliff micro-habitat moisture/shelter halo (`haloGrid`).

import { type RockSpecies } from "./species.ts";

/** `[x, y, z, speciesIdx, height, radius, yaw, seed]`. */
export const ROCK_STRIDE = 8;

export type RockPlacementMode = "outcrop" | "cliff-contour" | "talus-foot" | "streambed";

export interface RockSiteSample {
  x: number;
  z: number;
  height: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  slopeDeg: number;
  concavity: number;
  moisture: number;
  soilPh: number;
  fertility: number;
  exposure: number;
}

export interface RockScatterRule {
  speciesIndex: number;
  mode: RockPlacementMode;
  spacing: number;
  colonyRadius?: number;
  suitability: (site: RockSiteSample) => number;
  scaleRange?: readonly [number, number];
  suppressesTurf?: boolean;
}

export interface ScatterRocksOptions {
  x0: number;
  z0: number;
  width: number;
  depth: number;
  maxInstances: number;
  seed?: number;
  species: readonly RockSpecies[];
  rules: readonly RockScatterRule[];
  sampleAt: (x: number, z: number) => RockSiteSample;
}

export interface ScatterRocksResult {
  instances: Float32Array;
  count: number;
  /** `1` where solid rock covers terrain (blocks tree trunks and stamps bare soil/rock). */
  rockCoverGrid: Uint8Array;
  /** `[0, 1]` micro-habitat moisture & shelter halo around erratic boulders & cliffs. */
  haloGrid: Float32Array;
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

function colonyEnvelope(x: number, z: number, colonyRadius: number, seed: number): number {
  if (colonyRadius <= 0.1) return 1;
  const cellM = colonyRadius * 2.4;
  const cx0 = Math.floor(x / cellM);
  const cz0 = Math.floor(z / cellM);
  let best = 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const ix = cx0 + dx;
      const iz = cz0 + dz;
      if (hashCell2(ix, iz, seed + 17) > 0.56) continue;
      const mx = (ix + 0.18 + 0.64 * hashCell2(ix, iz, seed + 41)) * cellM;
      const mz = (iz + 0.18 + 0.64 * hashCell2(ix, iz, seed + 73)) * cellM;
      const rScale = 0.65 + 0.7 * hashCell2(ix, iz, seed + 109);
      const dist = Math.hypot(x - mx, z - mz);
      const reach = colonyRadius * rScale;
      if (dist < reach * 1.45) {
        const val = Math.exp(-Math.pow(dist / reach, 2) * 1.35);
        if (val > best) best = val;
      }
    }
  }
  return Math.min(1, best + 0.12);
}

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

interface RockCandidate {
  x: number;
  y: number;
  z: number;
  speciesIndex: number;
  hEff: number;
  rEff: number;
  yaw: number;
  rSeed: number;
  isSolidGuard: boolean;
  stampHalo: boolean;
  coverRad: number;
  prio: number;
  cellId: number;
}

/** Scatter rocks, cliffs, talus scree, and cobbles across a terrain region deterministically with fair multi-lithology quotas. */
export function scatterRocks(opts: ScatterRocksOptions): ScatterRocksResult {
  const seed = opts.seed ?? 6101;
  const gridCell = 1;
  const gridNx = Math.max(2, Math.ceil(opts.width / gridCell));
  const gridNz = Math.max(2, Math.ceil(opts.depth / gridCell));
  const rockCoverGrid = new Uint8Array(gridNx * gridNz);
  const haloGrid = new Float32Array(gridNx * gridNz);

  const guardCell = 5;
  const guardBuckets = new Map<string, [number, number, number][]>();

  const perRule: RockCandidate[][] = opts.rules.map(() => []);
  const isParentRule = opts.rules.map((rule) => {
    const sp = opts.species[rule.speciesIndex];
    if (!sp) return false;
    return rule.mode === "cliff-contour" || sp.archetype === "cliff" || (rule.mode === "outcrop" && sp.radius >= 1.65);
  });

  // Geomorphic 2 m downslope rock-train plume grid fed by Pass-1 emergent cliff & outcrop ribs.
  const plumeCell = 2;
  const plumeNx = Math.max(2, Math.ceil(opts.width / plumeCell));
  const plumeNz = Math.max(2, Math.ceil(opts.depth / plumeCell));
  const plumeWeightGrid = new Float32Array(plumeNx * plumeNz);
  let hasParentPlumes = false;

  const samplePlume = (x: number, z: number): number => {
    if (!hasParentPlumes) return 0;
    const pi = Math.min(plumeNx - 1, Math.max(0, Math.floor((x - opts.x0) / plumeCell)));
    const pj = Math.min(plumeNz - 1, Math.max(0, Math.floor((z - opts.z0) / plumeCell)));
    return plumeWeightGrid[pj * plumeNx + pi];
  };

  const stampDownslopePlume = (px: number, pz: number, rEff: number, nxVal: number, nzVal: number) => {
    const nLenXZ = Math.hypot(nxVal, nzVal);
    // Terrain normal points outward from cliff face (`(nx, nz)` is the downslope azimuth).
    const dx = nLenXZ > 0.04 ? nxVal / nLenXZ : Math.cos((px * 0.17 + pz * 0.13) * 1.5);
    const dz = nLenXZ > 0.04 ? nzVal / nLenXZ : Math.sin((px * 0.17 + pz * 0.13) * 1.5);
    const len = Math.min(32, rEff * 7.2 + 9);
    const halfW = rEff * 2.15 + 2.6;
    const reach = len + halfW;
    const i0 = Math.max(0, Math.floor((px - reach - opts.x0) / plumeCell));
    const i1 = Math.min(plumeNx - 1, Math.ceil((px + reach - opts.x0) / plumeCell));
    const j0 = Math.max(0, Math.floor((pz - reach - opts.z0) / plumeCell));
    const j1 = Math.min(plumeNz - 1, Math.ceil((pz + reach - opts.z0) / plumeCell));
    for (let gj = j0; gj <= j1; gj++) {
      const gz = opts.z0 + (gj + 0.5) * plumeCell;
      for (let gi = i0; gi <= i1; gi++) {
        const gx = opts.x0 + (gi + 0.5) * plumeCell;
        const rx = gx - px;
        const rz = gz - pz;
        const along = rx * dx + rz * dz;
        const perp = Math.abs(-rx * dz + rz * dx);
        if (along < -halfW * 0.65 || along > len) continue;
        // Plume widens gently downslope into a talus fan.
        const tAlong = Math.max(0, along) / len;
        const localW = halfW * (0.72 + 0.78 * tAlong);
        if (perp > localW) continue;
        const alongProfile = along < 0 ? 1 - (-along) / (halfW * 0.65) : 1 - tAlong * 0.72;
        const perpProfile = 1 - (perp / localW) ** 2;
        const w = alongProfile * perpProfile;
        const k = gj * plumeNx + gi;
        if (w > plumeWeightGrid[k]) plumeWeightGrid[k] = w;
      }
    }
    hasParentPlumes = true;
  };

  const evaluateRule = (rIdx: number) => {
    const rule = opts.rules[rIdx];
    const sp = opts.species[rule.speciesIndex];
    if (!sp) return;

    const spacing = Math.max(0.8, rule.spacing);
    const cols = Math.max(1, Math.floor(opts.width / spacing));
    const rows = Math.max(1, Math.floor(opts.depth / spacing));
    const ruleSeed = seed + rIdx * 1103;
    const isSolidGuard = sp.archetype === "cliff" || sp.archetype === "erratic";
    const stampHalo = isSolidGuard;
    const colRad = rule.colonyRadius ?? 6;
    const list = perRule[rIdx];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cellId = r * cols + c;
        const jx = (hash01(cellId, ruleSeed + 13) - 0.5) * 0.85;
        const jz = (hash01(cellId, ruleSeed + 29) - 0.5) * 0.85;
        const x = opts.x0 + (c + 0.5 + jx) * spacing;
        const z = opts.z0 + (r + 0.5 + jz) * spacing;

        const site = opts.sampleAt(x, z);
        const suit = rule.suitability(site);
        if (suit <= 0.04) continue;

        let plumeMul = 1;
        let shingleScale = 1;
        if (isParentRule[rIdx]) {
          plumeMul = rule.mode === "cliff-contour" ? 1 : colonyEnvelope(x, z, colRad, ruleSeed + 59);
        } else if (rule.mode === "talus-foot" || rule.mode === "outcrop") {
          const baseCol = colonyEnvelope(x, z, colRad, ruleSeed + 59);
          const pl = samplePlume(x, z);
          // When emergent cliff/outcrop ribs exist, funnel talus & erratic trains downslope from parents.
          plumeMul = hasParentPlumes ? baseCol * (0.14 + 3.25 * pl) : baseCol;
          shingleScale = hasParentPlumes ? 0.72 + 0.44 * pl : 1;
        } else if (rule.mode === "streambed") {
          // Focus streambed cobbles into real eroded concavity channels & shoreline shingle bars.
          const channelBoost = site.concavity > 0.03 ? 1.85 : 0.75;
          const barX = x * 0.35 + z * 0.15;
          const barZ = z * 0.95 - x * 0.15;
          plumeMul = colonyEnvelope(barX, barZ, colRad, ruleSeed + 59) * channelBoost;
        } else {
          plumeMul = colonyEnvelope(x, z, colRad, ruleSeed + 59);
        }

        const chance = Math.min(0.96, suit * plumeMul * 0.82);
        if (hash01(cellId, ruleSeed + 83) > chance) continue;

        const sr = rule.scaleRange ?? [0.75, 1.35];
        const scale = (sr[0] + hash01(cellId, ruleSeed + 101) * (sr[1] - sr[0])) * shingleScale;
        const hEff = sp.height * scale;
        const rEff = sp.radius * scale;

        let yaw: number;
        if (rule.mode === "cliff-contour" || rule.mode === "talus-foot") {
          // Local `+Z` juts outward downslope along terrain normal XZ (`atan2(-nx, nz)`).
          const nLenXZ = Math.hypot(site.normalX, site.normalZ);
          const downYaw = nLenXZ > 1e-3 ? Math.atan2(-site.normalX, site.normalZ) : hash01(cellId, ruleSeed + 127) * Math.PI * 2;
          yaw = downYaw + (hash01(cellId, ruleSeed + 127) - 0.5) * 0.35;
        } else {
          yaw = hash01(cellId, ruleSeed + 127) * Math.PI * 2;
        }

        const rSeed = Math.floor(hash01(cellId, ruleSeed + 149) * 1_000_000);
        const prio = hash01(cellId, ruleSeed + 199);

        // Slope-socket embedding: sink steep-slope boulders & cliff slabs down to their lowest perimeter
        // terrain contact so overhangs never float above steep valley banks.
        const rFoot = Math.max(0.25, rEff * 0.82);
        const xMin = opts.x0;
        const xMax = opts.x0 + opts.width;
        const zMin = opts.z0;
        const zMax = opts.z0 + opts.depth;
        const cx = (vx: number) => Math.min(xMax, Math.max(xMin, vx));
        const cz = (vz: number) => Math.min(zMax, Math.max(zMin, vz));
        const hE = opts.sampleAt(cx(x + rFoot), z).height;
        const hW = opts.sampleAt(cx(x - rFoot), z).height;
        const hN = opts.sampleAt(x, cz(z - rFoot)).height;
        const hS = opts.sampleAt(x, cz(z + rFoot)).height;
        const minPerimH = Math.min(site.height, hE, hW, hN, hS);
        const socketDrop = Math.min(hEff * 0.52, Math.max(0, site.height - minPerimH) * 0.82);

        list.push({
          x,
          y: site.height - socketDrop,
          z,
          speciesIndex: rule.speciesIndex,
          hEff: hEff + socketDrop * 0.38,
          rEff,
          yaw,
          rSeed,
          isSolidGuard,
          stampHalo,
          coverRad: rule.suppressesTurf !== false ? rEff * 0.48 : 0,
          prio,
          cellId,
        });
        if (isParentRule[rIdx]) {
          stampDownslopePlume(x, z, rEff, site.normalX, site.normalZ);
        }
      }
    }
    list.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.cellId - b.cellId));
  };

  // Pass 1: Evaluate emergent bedrock cliff & outcrop parents to build downslope rock-train plumes.
  for (let rIdx = 0; rIdx < opts.rules.length; rIdx++) {
    if (isParentRule[rIdx]) evaluateRule(rIdx);
  }
  // Pass 2: Evaluate child talus, erratic boulder trails, and channel-hugging streambed shingle bars.
  for (let rIdx = 0; rIdx < opts.rules.length; rIdx++) {
    if (!isParentRule[rIdx]) evaluateRule(rIdx);
  }

  const quotas = computeWaterfillQuotas(
    perRule.map((arr) => arr.length),
    opts.maxInstances,
  );

  const raw: number[] = [];
  let count = 0;

  const tryAccept = (cand: RockCandidate): boolean => {
    if (cand.isSolidGuard) {
      const minDist = cand.rEff * 0.9;
      const bx = Math.floor(cand.x / guardCell);
      const bz = Math.floor(cand.z / guardCell);
      const span = Math.ceil(minDist / guardCell) + 1;
      for (let dz = -span; dz <= span; dz++) {
        for (let dx = -span; dx <= span; dx++) {
          const bucket = guardBuckets.get(`${bx + dx},${bz + dz}`);
          if (!bucket) continue;
          for (const [px, pz, pr] of bucket) {
            const req = Math.max(minDist, pr * 0.78);
            if ((cand.x - px) ** 2 + (cand.z - pz) ** 2 < req * req) {
              return false;
            }
          }
        }
      }
      const key = `${bx},${bz}`;
      let list = guardBuckets.get(key);
      if (!list) guardBuckets.set(key, (list = []));
      list.push([cand.x, cand.z, cand.rEff]);
    }

    raw.push(cand.x, cand.y, cand.z, cand.speciesIndex, cand.hEff, cand.rEff, cand.yaw, cand.rSeed);
    count++;

    const maxStampR = Math.max(cand.coverRad, cand.stampHalo ? cand.rEff * 2.2 : 0);
    if (maxStampR > 0) {
      if (cand.coverRad > 0) {
        const ci = Math.min(gridNx - 1, Math.max(0, Math.floor((cand.x - opts.x0) / gridCell)));
        const cj = Math.min(gridNz - 1, Math.max(0, Math.floor((cand.z - opts.z0) / gridCell)));
        rockCoverGrid[cj * gridNx + ci] = 1;
      }
      const iMin = Math.max(0, Math.floor((cand.x - maxStampR - opts.x0) / gridCell));
      const iMax = Math.min(gridNx - 1, Math.ceil((cand.x + maxStampR - opts.x0) / gridCell));
      const jMin = Math.max(0, Math.floor((cand.z - maxStampR - opts.z0) / gridCell));
      const jMax = Math.min(gridNz - 1, Math.ceil((cand.z + maxStampR - opts.z0) / gridCell));
      const innerR = cand.rEff * 0.75;
      const outerR = cand.rEff * 2.2;

      for (let gj = jMin; gj <= jMax; gj++) {
        const gz = opts.z0 + (gj + 0.5) * gridCell;
        for (let gi = iMin; gi <= iMax; gi++) {
          const gx = opts.x0 + (gi + 0.5) * gridCell;
          const d = Math.hypot(gx - cand.x, gz - cand.z);
          const k = gj * gridNx + gi;
          if (d <= cand.coverRad) rockCoverGrid[k] = 1;
          if (cand.stampHalo && d >= innerR && d <= outerR) {
            const t = 1 - (d - innerR) / Math.max(0.1, outerR - innerR);
            const halo = t * t * (3 - 2 * t);
            if (halo > haloGrid[k]) haloGrid[k] = halo;
          }
        }
      }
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

  if (count < opts.maxInstances) {
    const overflow: RockCandidate[] = [];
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
    instances: Float32Array.from(raw),
    count,
    rockCoverGrid,
    haloGrid,
    gridNx,
    gridNz,
    gridCell,
  };
}
