// QSM / Reference Profile -> `CDNA1` inverse fitter and 3D skeleton morphometry.
//
// Pure TypeScript + Math (zero `node:*`, zero `three`) so Node tests, workers,
// and browser tooling share one deterministic measurement and fitting pipeline.

import {
  CAMBIUM_ARCHETYPES,
  type CambiumDna,
  clampDna,
  encodeCambiumDna,
} from "./dna.ts";
import { type CambiumTree, simulateCambiumTree } from "./simulate.ts";
import { Random, hashSeed } from "../random.ts";
import { type ReferenceProfile } from "../referenceCalibration.ts";
import { type Clumps, type GrownTree, type Skeleton, type TreeSize } from "../tree.ts";

/** Quantitative Structural Model (QSM) morphometry extracted from a 3D tree skeleton & foliage clumps. */
export interface CambiumQsmMetrics {
  height: number;
  crownRadius: number;
  crownBase: number;
  trunkRadius: number;
  rOverH: number;
  baseOverH: number;
  trunkGirthOverH: number;
  /** Lowest major order-1 fork height / tree height (`[0, 1]`). */
  crownBreakFrac: number;
  /** Mean insertion angle between parent order-0 vector and child order-1 vector, in degrees. */
  order1AngleDeg: number;
  /** Mean insertion angle at order 1 -> 2 forks, in degrees. */
  order2AngleDeg: number;
  /** Mean insertion angle of the lowest 35% of order-1 limbs, in degrees. */
  lowerLimbAngleDeg: number;
  /** Estimated pipe-model exponent across parent -> children `radius^p` sums at forks, clamped `[1.85, 2.7]`. */
  pipeExponent: number;
  /** Fraction of empty background cells within the projected crown hull (`[0, 1]`). */
  skyPorosity: number;
  /** Fraction of distal leaf-bearing / `order >= 2` twig segments pointing downward (`dy < -0.25 * len`, `[0, 1]`). */
  pendulousShare: number;
  /** Integer count of `parent === -1` root-collar stems. */
  basalStems: number;
  /** Overall stem lower-bole lean angle from vertical `+Y`, in degrees. */
  trunkLeanDeg: number;
}

export interface FitCambiumDnaOptions {
  baseDna?: CambiumDna;
  iterations?: number;
  seed?: number;
  years?: number;
}

export interface FitCambiumDnaResult {
  dna: CambiumDna;
  code: string;
  initialLoss: number;
  finalLoss: number;
  measured: CambiumQsmMetrics;
  history: number[];
}

const RAD2DEG = 180 / Math.PI;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function cloneDna(dna: CambiumDna): CambiumDna {
  return {
    ...dna,
    throughTint: [dna.throughTint[0], dna.throughTint[1], dna.throughTint[2]],
  };
}

function unitVec(dx: number, dy: number, dz: number): [number, number, number] | null {
  const len = Math.hypot(dx, dy, dz);
  if (len <= 1e-6) return null;
  const inv = 1 / len;
  return [dx * inv, dy * inv, dz * inv];
}

function angleBetweenDeg(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
  return Math.acos(dot) * RAD2DEG;
}

/** Estimate pipe-model exponent `p in [1.85, 2.7]` for one fork `parentR` -> `childRs`. */
function solveForkPipeExponent(parentR: number, childRs: readonly number[]): number | null {
  if (parentR <= 1e-5 || childRs.length < 2) return null;
  let significant = 0;
  let sumRatio = 0;
  const ratios: number[] = [];
  for (let i = 0; i < childRs.length; i++) {
    const u = childRs[i] / parentR;
    if (u <= 0.02 || u >= 0.985) continue;
    ratios.push(u);
    sumRatio += u;
    if (u >= 0.22) significant++;
  }
  if (ratios.length < 2 || significant < 2 || sumRatio <= 1.03) return null;

  const evalSum = (p: number): number => {
    let s = 0;
    for (let i = 0; i < ratios.length; i++) s += Math.pow(ratios[i], p);
    return s;
  };

  let lo = 1.85;
  let hi = 2.7;
  if (evalSum(lo) <= 1.0) return lo;
  if (evalSum(hi) >= 1.0) return hi;

  for (let it = 0; it < 16; it++) {
    const mid = 0.5 * (lo + hi);
    if (evalSum(mid) > 1.0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Rasterize a 2D projected side view (XY or ZY) of crown wood + clumps and measure empty band-hull porosity. */
function measureProjectedPorosity(
  sk: Skeleton,
  clumps: Clumps,
  baseY: number,
  crownBase: number,
  height: number,
  useZ: boolean,
): number {
  const crownDepth = Math.max(0.25, height - crownBase);
  let minH = Infinity;
  let maxH = -Infinity;

  for (let i = 0; i < sk.count; i++) {
    const yRel = sk.y[i] - baseY;
    if (yRel < crownBase && sk.order[i] === 0) continue;
    const h = useZ ? sk.z[i] : sk.x[i];
    const r = sk.radius[i];
    if (h - r < minH) minH = h - r;
    if (h + r > maxH) maxH = h + r;
  }
  for (let k = 0; k < clumps.count; k++) {
    const h = useZ ? clumps.z[k] : clumps.x[k];
    const r = clumps.radius[k];
    if (h - r < minH) minH = h - r;
    if (h + r > maxH) maxH = h + r;
  }

  if (!Number.isFinite(minH) || maxH <= minH + 0.05) return 0.5;

  const N = 40;
  const spanH = maxH - minH;
  const padH = Math.max(0.1, spanH * 0.05);
  const h0 = minH - padH;
  const hSpan = spanH + 2 * padH;
  const cellW = hSpan / N;
  const cellH = crownDepth / N;
  const occ = new Uint8Array(N * N);

  const stampDisc = (hc: number, yc: number, r: number): void => {
    const rx = Math.max(0.5, r / cellW);
    const ry = Math.max(0.5, r / cellH);
    const cx = ((hc - h0) / hSpan) * N;
    const cy = ((yc - crownBase) / crownDepth) * N;
    const xMin = Math.max(0, Math.floor(cx - rx));
    const xMax = Math.min(N - 1, Math.ceil(cx + rx));
    const yMin = Math.max(0, Math.floor(cy - ry));
    const yMax = Math.min(N - 1, Math.ceil(cy + ry));
    for (let gy = yMin; gy <= yMax; gy++) {
      const dy = (gy + 0.5 - cy) / ry;
      for (let gx = xMin; gx <= xMax; gx++) {
        const dx = (gx + 0.5 - cx) / rx;
        if (dx * dx + dy * dy <= 1.0) occ[gy * N + gx] = 1;
      }
    }
  };

  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0) continue;
    const y0 = sk.y[p] - baseY;
    const y1 = sk.y[i] - baseY;
    if (y0 < crownBase && y1 < crownBase && sk.order[i] === 0) continue;
    const hA = useZ ? sk.z[p] : sk.x[p];
    const hB = useZ ? sk.z[i] : sk.x[i];
    const segLen = Math.hypot(hB - hA, y1 - y0);
    const steps = Math.max(1, Math.min(24, Math.ceil(segLen / Math.min(cellW, cellH))));
    const rad = Math.max(Math.min(cellW, cellH) * 0.42, 0.5 * (sk.radius[p] + sk.radius[i]));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const hs = hA + (hB - hA) * t;
      const ys = y0 + (y1 - y0) * t;
      if (ys < crownBase - rad || ys > height + rad) continue;
      stampDisc(hs, ys, rad);
    }
  }

  for (let k = 0; k < clumps.count; k++) {
    const yc = clumps.y[k] - baseY;
    const hc = useZ ? clumps.z[k] : clumps.x[k];
    const rc = Math.max(Math.min(cellW, cellH) * 0.55, clumps.radius[k] * 0.85);
    stampDisc(hc, yc, rc);
  }

  let hullCells = 0;
  let emptyCells = 0;
  for (let row = 0; row < N; row++) {
    let left = N;
    let right = -1;
    let filled = 0;
    const off = row * N;
    for (let col = 0; col < N; col++) {
      if (occ[off + col]) {
        if (col < left) left = col;
        if (col > right) right = col;
        filled++;
      }
    }
    if (right > left) {
      const span = right - left + 1;
      hullCells += span;
      emptyCells += span - filled;
    }
  }

  return hullCells > 0 ? clamp(emptyCells / hullCells, 0, 1) : 0.4;
}

/**
 * Pure deterministic QSM morphometry measured directly from any 3D `Skeleton` + `Clumps` + `TreeSize`.
 * Works on external QSM trees as well as Cambium, Classic, and Seasonal `GrownTree` outputs.
 */
export function measureSkeletonQsm(tree: Pick<GrownTree, "size" | "skeleton" | "clumps">): CambiumQsmMetrics {
  const { skeleton: sk, clumps, size } = tree;
  const n = sk.count;

  if (n === 0 && clumps.count === 0) {
    const h = Math.max(0.2, size.height);
    return {
      height: h,
      crownRadius: Math.max(0.05, size.crownRadius),
      crownBase: clamp(size.crownBase, 0, h * 0.95),
      trunkRadius: Math.max(0.002, size.trunkRadius),
      rOverH: size.crownRadius / h,
      baseOverH: clamp(size.crownBase / h, 0, 0.95),
      trunkGirthOverH: size.trunkRadius / h,
      crownBreakFrac: clamp(size.crownBase / h, 0, 1),
      order1AngleDeg: 45,
      order2AngleDeg: 45,
      lowerLimbAngleDeg: 55,
      pipeExponent: 2.15,
      skyPorosity: 0.35,
      pendulousShare: 0,
      basalStems: 1,
      trunkLeanDeg: 0,
    };
  }

  // Build adjacency with flat intrusive linked lists and find root collars (`parent === -1`).
  const roots: number[] = [];
  const firstChild = new Int32Array(n).fill(-1);
  const nextSibling = new Int32Array(n).fill(-1);
  const hasChild = new Uint8Array(n);
  let baseY = Infinity;

  for (let i = n - 1; i >= 0; i--) {
    const p = sk.parent[i];
    if (p < 0) {
      roots.push(i);
      if (sk.y[i] < baseY) baseY = sk.y[i];
    } else if (p < n) {
      nextSibling[i] = firstChild[p];
      firstChild[p] = i;
      hasChild[p] = 1;
    }
  }
  roots.reverse();
  if (!Number.isFinite(baseY)) baseY = 0;
  const basalStems = roots.length > 0 ? roots.length : n > 0 ? 1 : 0;

  // Height, crown horizontal extent, and crown base directly from 3D wood + clumps.
  let maxY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minOrder1Y = Infinity;

  for (let i = 0; i < n; i++) {
    const yRel = sk.y[i] - baseY;
    if (yRel > maxY) maxY = yRel;
    if (sk.x[i] < minX) minX = sk.x[i];
    if (sk.x[i] > maxX) maxX = sk.x[i];
    if (sk.z[i] < minZ) minZ = sk.z[i];
    if (sk.z[i] > maxZ) maxZ = sk.z[i];
    if (sk.order[i] >= 1 && yRel < minOrder1Y) minOrder1Y = yRel;
  }

  let minClumpY = Infinity;
  for (let k = 0; k < clumps.count; k++) {
    const yRel = clumps.y[k] - baseY;
    const rPad = Math.min(0.35, clumps.radius[k] * 0.4);
    if (yRel + Math.min(0.25, clumps.radius[k] * 0.35) > maxY) {
      maxY = yRel + Math.min(0.25, clumps.radius[k] * 0.35);
    }
    if (yRel < minClumpY) minClumpY = yRel;
    if (clumps.x[k] - rPad < minX) minX = clumps.x[k] - rPad;
    if (clumps.x[k] + rPad > maxX) maxX = clumps.x[k] + rPad;
    if (clumps.z[k] - rPad < minZ) minZ = clumps.z[k] - rPad;
    if (clumps.z[k] + rPad > maxZ) maxZ = clumps.z[k] + rPad;
  }

  const height = Math.max(0.2, maxY > 0.05 ? maxY : size.height);
  const spanHalfX = Number.isFinite(minX) ? 0.5 * (maxX - minX) : size.crownRadius;
  const spanHalfZ = Number.isFinite(minZ) ? 0.5 * (maxZ - minZ) : size.crownRadius;
  const crownRadius = Math.max(0.05, 0.5 * (spanHalfX + spanHalfZ));
  const rawCrownBase = Number.isFinite(minClumpY)
    ? minClumpY
    : Number.isFinite(minOrder1Y)
      ? minOrder1Y
      : size.crownBase;
  const crownBase = clamp(rawCrownBase, 0, height * 0.95);

  // Trunk radius at breast height `min(1.3, 0.1 * height)` (equivalent area across stems).
  const bh = Math.min(1.3, 0.1 * height);
  let trunkAreaSum = 0;
  if (roots.length > 0) {
    for (let rIdx = 0; rIdx < roots.length; rIdx++) {
      let cur = roots[rIdx];
      let stemR = sk.radius[cur];
      while (cur >= 0) {
        const yCur = sk.y[cur] - baseY;
        let nextOrder0 = -1;
        for (let c = firstChild[cur]; c !== -1; c = nextSibling[c]) {
          if (sk.order[c] === 0 && (nextOrder0 < 0 || sk.radius[c] > sk.radius[nextOrder0])) {
            nextOrder0 = c;
          }
        }
        if (yCur >= bh || nextOrder0 < 0) {
          stemR = sk.radius[cur];
          break;
        }
        const yNext = sk.y[nextOrder0] - baseY;
        if (yNext >= bh && yNext > yCur + 1e-5) {
          const f = (bh - yCur) / (yNext - yCur);
          stemR = sk.radius[cur] + (sk.radius[nextOrder0] - sk.radius[cur]) * f;
          break;
        }
        cur = nextOrder0;
      }
      trunkAreaSum += stemR * stemR;
    }
  }
  const trunkRadius = trunkAreaSum > 0 ? Math.sqrt(trunkAreaSum) : Math.max(0.002, n > 0 ? sk.radius[0] : size.trunkRadius);

  // Order 0 -> 1 forks (angles, lowest 35%, and lowest major fork height).
  const o1Forks: Array<{ y: number; r: number; angleDeg: number }> = [];
  const o2Angles: number[] = [];
  const pipeSamples: number[] = [];
  const childRs: number[] = [];

  for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    if (p >= 0 && p < n) {
      const ordI = sk.order[i];
      const ordP = sk.order[p];
      if (ordI === 1 && ordP === 0) {
        let pVec: [number, number, number] | null = null;
        const pp = sk.parent[p];
        if (pp >= 0 && pp < n) {
          pVec = unitVec(sk.x[p] - sk.x[pp], sk.y[p] - sk.y[pp], sk.z[p] - sk.z[pp]);
        } else {
          // Root node: look for order-0 continuation child.
          for (let c = firstChild[p]; c !== -1; c = nextSibling[c]) {
            if (sk.order[c] === 0) {
              pVec = unitVec(sk.x[c] - sk.x[p], sk.y[c] - sk.y[p], sk.z[c] - sk.z[p]);
              if (pVec) break;
            }
          }
        }
        if (!pVec) pVec = [0, 1, 0];
        const cVec = unitVec(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
        if (cVec) {
          o1Forks.push({ y: sk.y[p] - baseY, r: sk.radius[i], angleDeg: angleBetweenDeg(pVec, cVec) });
        }
      } else if (ordI === 2 && ordP === 1) {
        const pp = sk.parent[p];
        if (pp >= 0 && pp < n) {
          const pVec = unitVec(sk.x[p] - sk.x[pp], sk.y[p] - sk.y[pp], sk.z[p] - sk.z[pp]);
          const cVec = unitVec(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
          if (pVec && cVec) o2Angles.push(angleBetweenDeg(pVec, cVec));
        }
      }
    }

    const fc = firstChild[i];
    if (fc !== -1 && nextSibling[fc] !== -1) {
      childRs.length = 0;
      for (let c = fc; c !== -1; c = nextSibling[c]) childRs.push(sk.radius[c]);
      const pEst = solveForkPipeExponent(sk.radius[i], childRs);
      if (pEst !== null) pipeSamples.push(pEst);
    }
  }

  let order1AngleDeg = 45;
  let lowerLimbAngleDeg = 55;
  let crownBreakFrac = clamp(crownBase / height, 0, 1);

  if (o1Forks.length > 0) {
    let angSum = 0;
    let maxO1R = 0;
    for (let i = 0; i < o1Forks.length; i++) {
      angSum += o1Forks[i].angleDeg;
      if (o1Forks[i].r > maxO1R) maxO1R = o1Forks[i].r;
    }
    order1AngleDeg = angSum / o1Forks.length;

    const sortedByY = [...o1Forks].sort((a, b) => a.y - b.y);
    const lowCount = Math.max(1, Math.ceil(sortedByY.length * 0.35));
    let lowSum = 0;
    for (let i = 0; i < lowCount; i++) lowSum += sortedByY[i].angleDeg;
    lowerLimbAngleDeg = lowSum / lowCount;

    const minMajorR = maxO1R * 0.25;
    let lowMajorY = Infinity;
    for (let i = 0; i < sortedByY.length; i++) {
      if (sortedByY[i].r >= minMajorR) {
        lowMajorY = sortedByY[i].y;
        break;
      }
    }
    if (!Number.isFinite(lowMajorY)) lowMajorY = sortedByY[0].y;
    crownBreakFrac = clamp(lowMajorY / height, 0, 1);
  }

  const order2AngleDeg =
    o2Angles.length > 0 ? o2Angles.reduce((s, a) => s + a, 0) / o2Angles.length : order1AngleDeg;

  const pipeExponent = clamp(pipeSamples.length > 0 ? median(pipeSamples) : 2.15, 1.85, 2.7);

  // Sky porosity averaged across orthogonal XY and ZY side projections.
  const poroX = measureProjectedPorosity(sk, clumps, baseY, crownBase, height, false);
  const poroZ = measureProjectedPorosity(sk, clumps, baseY, crownBase, height, true);
  const skyPorosity = clamp(0.5 * (poroX + poroZ), 0, 1);

  // Pendulous share on distal leaf-bearing / order >= 2 twig segments (`dy < -0.25 * len`).
  const hasClump = new Uint8Array(n);
  for (let k = 0; k < clumps.count; k++) {
    const nd = clumps.node[k];
    if (nd >= 0 && nd < n) hasClump[nd] = 1;
  }

  let pendTotal = 0;
  let pendDown = 0;
  for (let i = 0; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0 || p >= n) continue;
    if (sk.order[i] >= 2 && (!hasChild[i] || hasClump[i])) {
      const dx = sk.x[i] - sk.x[p];
      const dy = sk.y[i] - sk.y[p];
      const dz = sk.z[i] - sk.z[p];
      const segLen = Math.hypot(dx, dy, dz);
      if (segLen > 1e-5) {
        pendTotal++;
        if (dy < -0.25 * segLen) pendDown++;
      }
    }
  }
  for (let k = 0; k < clumps.count; k++) {
    const tLen = Math.hypot(clumps.tx[k], clumps.ty[k], clumps.tz[k]);
    if (tLen > 1e-5) {
      pendTotal++;
      if (clumps.ty[k] < -0.25 * tLen) pendDown++;
    }
  }
  if (pendTotal === 0) {
    for (let i = 0; i < n; i++) {
      const p = sk.parent[i];
      if (p < 0 || p >= n) continue;
      if (sk.order[i] >= 1 && !hasChild[i]) {
        const dy = sk.y[i] - sk.y[p];
        const segLen = Math.hypot(sk.x[i] - sk.x[p], dy, sk.z[i] - sk.z[p]);
        if (segLen > 1e-5) {
          pendTotal++;
          if (dy < -0.25 * segLen) pendDown++;
        }
      }
    }
  }
  const pendulousShare = pendTotal > 0 ? clamp(pendDown / pendTotal, 0, 1) : 0;

  // Lower-bole / overall stem lean angle from vertical `+Y`.
  const leanTargetY = Math.max(Math.min(height * 0.48, Math.max(1.2, crownBase * 0.95)), height * 0.18);
  let leanSum = 0;
  let leanCount = 0;
  for (let rIdx = 0; rIdx < roots.length; rIdx++) {
    const root = roots[rIdx];
    let cur = root;
    let tip = root;
    while (cur >= 0) {
      tip = cur;
      if (sk.y[cur] - baseY >= leanTargetY) break;
      let next0 = -1;
      for (let c = firstChild[cur]; c !== -1; c = nextSibling[c]) {
        if (sk.order[c] === 0 && (next0 < 0 || sk.radius[c] > sk.radius[next0])) {
          next0 = c;
        }
      }
      if (next0 < 0) break;
      cur = next0;
    }
    const dx = sk.x[tip] - sk.x[root];
    const dy = sk.y[tip] - sk.y[root];
    const dz = sk.z[tip] - sk.z[root];
    if (dy > 0.05) {
      leanSum += Math.atan2(Math.hypot(dx, dz), dy) * RAD2DEG;
      leanCount++;
    }
  }
  const trunkLeanDeg = leanCount > 0 ? clamp(leanSum / leanCount, 0, 65) : 0;

  return {
    height,
    crownRadius,
    crownBase,
    trunkRadius,
    rOverH: crownRadius / height,
    baseOverH: crownBase / height,
    trunkGirthOverH: trunkRadius / height,
    crownBreakFrac,
    order1AngleDeg,
    order2AngleDeg,
    lowerLimbAngleDeg,
    pipeExponent,
    skyPorosity,
    pendulousShare,
    basalStems,
    trunkLeanDeg,
  };
}

/**
 * Convert a 4-view `ReferenceProfile` (`referenceCalibration.ts`) into `Partial<CambiumQsmMetrics>` targets.
 */
export function referenceProfileToQsmTargets(
  profile: ReferenceProfile,
  targetHeightM = 18,
): Partial<CambiumQsmMetrics> {
  const height = Math.max(0.8, targetHeightM);
  const rOverH = clamp(profile.rOverH, 0.05, 1.4);
  const baseOverH = clamp(profile.baseOverH, 0, 0.85);
  const trunkGirthOverH = clamp(profile.trunkGirthOverH, 0.004, 0.16);
  const trunkLeanDeg = clamp(profile.trunkLeanDeg, 0, 35);
  const skyPorosity = clamp(profile.skyPorosity, 0, 1);

  return {
    height,
    crownRadius: rOverH * height,
    crownBase: baseOverH * height,
    trunkRadius: trunkGirthOverH * height,
    rOverH,
    baseOverH,
    trunkGirthOverH,
    trunkLeanDeg,
    skyPorosity,
    ...(profile.lowForkOverH !== null && Number.isFinite(profile.lowForkOverH)
      ? { crownBreakFrac: clamp(profile.lowForkOverH, 0.05, 0.96) }
      : {}),
  };
}

/**
 * Wrap a raw `CambiumTree` simulation result into a lightweight `Pick<GrownTree, "size" | "skeleton" | "clumps">`
 * without extra pruning or light re-baking overhead, splitting multi-stem collar shoots into `parent = -1` roots.
 */
function simToLightweightGrownTree(sim: CambiumTree): Pick<GrownTree, "size" | "skeleton" | "clumps"> {
  const sk = sim.skeleton;
  const tw = sim.twigs;
  const n = sk.count;

  // Split secondary `order === 0` collar stems off root node 0 so `basalStems` matches `GrownTree` convention.
  let rootOrder0Count = 0;
  for (let i = 1; i < n; i++) {
    if (sk.parent[i] === 0 && sk.order[i] === 0) rootOrder0Count++;
  }
  let parent = sk.parent;
  if (rootOrder0Count >= 2) {
    parent = new Int32Array(sk.parent);
    let seenFirst = false;
    for (let i = 1; i < n; i++) {
      if (parent[i] === 0 && sk.order[i] === 0) {
        if (!seenFirst) {
          seenFirst = true;
        } else {
          parent[i] = -1;
        }
      }
    }
  }

  const skeleton: Skeleton = parent === sk.parent ? sk : { ...sk, parent };

  const tc = tw.count;
  const radius = new Float32Array(tc);
  const depth = new Float32Array(tc);
  const baseR = clamp(0.18 * Math.sqrt(Math.max(2, sim.dna.leafScaleCm) / 8), 0.14, 0.45);
  for (let k = 0; k < tc; k++) {
    radius[k] = clamp(baseR * tw.scale[k], 0.12, 0.52);
    depth[k] = clamp(1 - tw.sky[k], 0, 1);
  }

  const clumps: Clumps = {
    count: tc,
    x: tw.x,
    y: tw.y,
    z: tw.z,
    radius,
    nx: tw.lobeNx,
    ny: tw.lobeNy,
    nz: tw.lobeNz,
    node: tw.nodeIndex,
    depth,
    tx: tw.dx,
    ty: tw.dy,
    tz: tw.dz,
  };

  const size: TreeSize = {
    height: sim.height,
    crownRadius: sim.crownRadius,
    crownBase: sim.crownBase,
    trunkRadius: sim.trunkRadius,
  };

  return { size, skeleton, clumps };
}

function computeQsmLoss(measured: CambiumQsmMetrics, targets: Partial<CambiumQsmMetrics>): number {
  let sqSum = 0;
  let wSum = 0;

  const add = (mVal: number, tVal: number | undefined, scale: number, weight: number): void => {
    if (tVal === undefined || !Number.isFinite(tVal)) return;
    const d = (mVal - tVal) / Math.max(1e-5, scale);
    sqSum += weight * d * d;
    wSum += weight;
  };

  const hasROverH = targets.rOverH !== undefined && Number.isFinite(targets.rOverH);
  const hasBaseOverH = targets.baseOverH !== undefined && Number.isFinite(targets.baseOverH);
  const hasGirthOverH = targets.trunkGirthOverH !== undefined && Number.isFinite(targets.trunkGirthOverH);

  add(measured.rOverH, targets.rOverH, 0.12, 2.4);
  add(measured.baseOverH, targets.baseOverH, 0.12, 1.6);
  add(
    measured.trunkGirthOverH,
    targets.trunkGirthOverH,
    targets.trunkGirthOverH !== undefined ? Math.max(0.008, targets.trunkGirthOverH * 0.35) : 0.015,
    0.9,
  );
  add(measured.crownBreakFrac, targets.crownBreakFrac, 0.15, 1.3);
  add(measured.order1AngleDeg, targets.order1AngleDeg, 15, 1.4);
  add(measured.order2AngleDeg, targets.order2AngleDeg, 15, 0.9);
  add(measured.lowerLimbAngleDeg, targets.lowerLimbAngleDeg, 18, 1.1);
  add(measured.pipeExponent, targets.pipeExponent, 0.22, 0.8);
  add(measured.skyPorosity, targets.skyPorosity, 0.16, 1.1);
  add(measured.pendulousShare, targets.pendulousShare, 0.2, 1.3);
  add(
    measured.basalStems,
    targets.basalStems,
    targets.basalStems !== undefined ? Math.max(1, targets.basalStems * 0.4) : 1,
    1.6,
  );
  add(measured.trunkLeanDeg, targets.trunkLeanDeg, 6, 1.0);

  if (targets.height !== undefined && Number.isFinite(targets.height)) {
    add(measured.height, targets.height, Math.max(1.5, targets.height * 0.2), 1.4);
  }
  if (targets.crownRadius !== undefined && Number.isFinite(targets.crownRadius)) {
    add(measured.crownRadius, targets.crownRadius, Math.max(0.5, targets.crownRadius * 0.25), hasROverH ? 0.45 : 1.3);
  }
  if (targets.crownBase !== undefined && Number.isFinite(targets.crownBase)) {
    add(measured.crownBase, targets.crownBase, Math.max(0.5, (targets.height ?? measured.height) * 0.15), hasBaseOverH ? 0.35 : 1.2);
  }
  if (targets.trunkRadius !== undefined && Number.isFinite(targets.trunkRadius)) {
    add(measured.trunkRadius, targets.trunkRadius, Math.max(0.04, targets.trunkRadius * 0.35), hasGirthOverH ? 0.25 : 0.9);
  }

  return wSum > 0 ? Math.sqrt(sqSum / wSum) : 0;
}

/** Build an analytical warm-start `CambiumDna` directly from target QSM metrics. */
function buildWarmStartDna(baseDna: CambiumDna, targets: Partial<CambiumQsmMetrics>): CambiumDna {
  const dna = cloneDna(baseDna);

  const inferredH =
    targets.height !== undefined && Number.isFinite(targets.height)
      ? targets.height
      : targets.crownRadius !== undefined && targets.rOverH !== undefined && targets.rOverH > 0.05
        ? targets.crownRadius / targets.rOverH
        : undefined;
  if (inferredH !== undefined) {
    dna.matureHeight = clamp(inferredH * 1.16, 1.5, 48);
    if (inferredH < 8) {
      dna.internodeLen = clamp(0.14 + 0.025 * inferredH, 0.14, dna.internodeLen);
    }
  }

  const targetROverH =
    targets.rOverH !== undefined && Number.isFinite(targets.rOverH)
      ? targets.rOverH
      : targets.crownRadius !== undefined && inferredH !== undefined && inferredH > 0.2
        ? targets.crownRadius / inferredH
        : undefined;

  if (targets.order1AngleDeg !== undefined && Number.isFinite(targets.order1AngleDeg)) {
    dna.branchAngleDeg = clamp(targets.order1AngleDeg, 20, 100);
  }

  if (targets.lowerLimbAngleDeg !== undefined && Number.isFinite(targets.lowerLimbAngleDeg)) {
    dna.lowerLimbAngleDeg = clamp(targets.lowerLimbAngleDeg, 20, 114);
  } else if (targets.order1AngleDeg !== undefined && Number.isFinite(targets.order1AngleDeg)) {
    dna.lowerLimbAngleDeg = clamp(targets.order1AngleDeg + 12, 20, 114);
  }

  if (targetROverH !== undefined) {
    dna.lateralExtension = clamp(0.22 + targetROverH * 1.32, 0.2, 1.45);
    if (targetROverH < 0.24) {
      dna.apicalDominance = clamp(0.94 - targetROverH * 0.6, 0.72, 0.94);
      dna.juvenileApical = clamp(dna.apicalDominance + 0.06, 0.78, 0.98);
      dna.auxinDecay = 0.24;
      dna.sympodialRate = 0.12;
      dna.lateralPlagiotropism = 0.1;
      dna.hydraulicResistance = clamp(1.75 + (0.24 - targetROverH) * 2.2, 1.4, 2.5);
    } else if (targetROverH > 0.42) {
      dna.apicalDominance = clamp(0.64 - (targetROverH - 0.35) * 0.65, 0.28, 0.65);
      dna.sympodialRate = clamp(0.35 + (targetROverH - 0.35) * 0.6, 0.24, 0.7);
      dna.auxinDecay = clamp(0.55 + (targetROverH - 0.35) * 0.4, 0.45, 0.85);
    }
  }

  if (targets.crownBreakFrac !== undefined && Number.isFinite(targets.crownBreakFrac)) {
    if (targetROverH !== undefined && targetROverH < 0.24 && (targets.order1AngleDeg ?? 45) < 48) {
      dna.crownBreakFrac = clamp(0.76 + (0.24 - targetROverH), 0.72, 0.92);
    } else {
      dna.crownBreakFrac = clamp(targets.crownBreakFrac, 0.1, 0.92);
    }
  }

  if (targets.pipeExponent !== undefined && Number.isFinite(targets.pipeExponent)) {
    dna.pipeExponent = clamp(targets.pipeExponent, 1.94, 2.55);
  }

  if (targets.basalStems !== undefined && Number.isFinite(targets.basalStems)) {
    const stems = Math.round(clamp(targets.basalStems, 1, 16));
    dna.basalStems = stems;
    if (stems >= 2) {
      dna.basalShootRate = clamp(0.45 + 0.06 * stems, 0.5, 0.92);
      dna.basitony = clamp(0.24 + 0.08 * stems, 0.24, 0.9);
    } else {
      dna.basalShootRate = Math.min(dna.basalShootRate, 0.08);
      dna.basitony = 0;
    }
  }

  if (targets.trunkLeanDeg !== undefined && Number.isFinite(targets.trunkLeanDeg)) {
    dna.trunkLeanDeg = clamp(targets.trunkLeanDeg, 0, 35);
  }

  const hasBase = targets.baseOverH !== undefined && Number.isFinite(targets.baseOverH);
  const hasPoro = targets.skyPorosity !== undefined && Number.isFinite(targets.skyPorosity);
  if (hasBase || hasPoro) {
    const stBase = hasBase ? clamp(0.78 - targets.baseOverH! * 1.15, 0.1, 0.88) : dna.shadeTolerance;
    const stPoro = hasPoro ? clamp(0.76 - targets.skyPorosity! * 0.95, 0.1, 0.88) : dna.shadeTolerance;
    dna.shadeTolerance = hasBase && hasPoro ? 0.55 * stBase + 0.45 * stPoro : hasBase ? stBase : stPoro;
  }
  if (hasPoro) {
    dna.foliageDensity = clamp(1.45 - targets.skyPorosity! * 1.1, 0.5, 1.6);
    dna.favorBright = clamp(0.42 + targets.skyPorosity! * 0.65, 0.35, 0.88);
  }

  if (targets.pendulousShare !== undefined && Number.isFinite(targets.pendulousShare)) {
    const p = clamp(targets.pendulousShare, 0, 1);
    dna.leafDroop = clamp(0.12 + 0.78 * p, 0.08, 0.92);
    dna.sprayHang = clamp(0.06 + 0.86 * p, 0.04, 0.94);
    if (p >= 0.35) {
      dna.curtainOrder = p >= 0.55 ? 3 : 4;
      dna.curtainLength = clamp(0.5 + 1.4 * p, 0.5, 1.9);
      dna.orderStiffnessDecay = clamp(0.68 - 0.38 * p, 0.28, 0.72);
      dna.woodStiffness = clamp(dna.woodStiffness * (1 - 0.3 * p), 0.16, 0.75);
    } else {
      dna.curtainOrder = Math.max(dna.curtainOrder, 9);
      dna.curtainLength = p < 0.15 ? 0 : dna.curtainLength * 0.4;
    }
  }

  return clampDna(dna);
}

interface GeneSpec {
  key: keyof CambiumDna;
  lo: number;
  hi: number;
  sigma: number;
}

function activeGenesForTargets(targets: Partial<CambiumQsmMetrics>): GeneSpec[] {
  const genes: GeneSpec[] = [
    { key: "lateralExtension", lo: 0.18, hi: 1.45, sigma: 0.18 },
    { key: "apicalDominance", lo: 0.12, hi: 0.96, sigma: 0.15 },
    { key: "branchAngleDeg", lo: 20, hi: 102, sigma: 12 },
    { key: "lowerLimbAngleDeg", lo: 22, hi: 114, sigma: 14 },
    { key: "crownBreakFrac", lo: 0.1, hi: 0.94, sigma: 0.14 },
    { key: "shadeTolerance", lo: 0.08, hi: 0.92, sigma: 0.14 },
    { key: "woodStiffness", lo: 0.06, hi: 0.95, sigma: 0.14 },
    { key: "pipeExponent", lo: 1.94, hi: 2.52, sigma: 0.1 },
    { key: "reiterationRate", lo: 0.02, hi: 0.85, sigma: 0.12 },
    { key: "sympodialRate", lo: 0.02, hi: 0.78, sigma: 0.12 },
  ];
  if (targets.height !== undefined && Number.isFinite(targets.height)) {
    genes.push({ key: "matureHeight", lo: 1.5, hi: 48, sigma: Math.max(1.2, targets.height * 0.14) });
  }
  if (targets.trunkLeanDeg !== undefined && Number.isFinite(targets.trunkLeanDeg)) {
    genes.push({ key: "trunkLeanDeg", lo: 0, hi: 35, sigma: 5 });
  }
  if (targets.skyPorosity !== undefined && Number.isFinite(targets.skyPorosity)) {
    genes.push({ key: "foliageDensity", lo: 0.4, hi: 1.65, sigma: 0.18 });
  }
  if (targets.pendulousShare !== undefined && Number.isFinite(targets.pendulousShare)) {
    genes.push({ key: "leafDroop", lo: 0.05, hi: 0.95, sigma: 0.14 });
    genes.push({ key: "sprayHang", lo: 0.04, hi: 0.95, sigma: 0.14 });
    genes.push({ key: "orderStiffnessDecay", lo: 0.22, hi: 0.92, sigma: 0.12 });
  }
  return genes;
}

/**
 * Inverse-fit a `CambiumDna` genotype to match target QSM metrics (from a real/external QSM tree or
 * `referenceProfileToQsmTargets`) using an analytical warm-start followed by seeded adaptive
 * coordinate + `(1 + 4)` evolutionary optimization.
 */
export function fitCambiumDnaToTargets(
  targets: Partial<CambiumQsmMetrics>,
  options?: FitCambiumDnaOptions,
): FitCambiumDnaResult {
  const baseDna = clampDna(cloneDna(options?.baseDna ?? CAMBIUM_ARCHETYPES[0]));
  const seed = options?.seed ?? 1337;
  const iterations = Math.max(0, Math.round(options?.iterations ?? 16));
  const finalYears = clamp(Math.round(options?.years ?? Math.min(baseDna.matureYears, 18)), 8, 34);
  const optYears = options?.years !== undefined ? Math.min(finalYears, 18) : finalYears;

  const evalCandidate = (
    cand: CambiumDna,
    years: number,
  ): { dna: CambiumDna; measured: CambiumQsmMetrics; loss: number } => {
    const clamped = clampDna(cand);
    const sim = simulateCambiumTree(clamped, seed, { years, computeShadows: false });
    const grown = simToLightweightGrownTree(sim);
    const measured = measureSkeletonQsm(grown);
    return { dna: clamped, measured, loss: computeQsmLoss(measured, targets) };
  };

  // Step 1: Measure baseline `initialLoss` and compare against analytical warm-start.
  const baseEvalOpt = evalCandidate(baseDna, optYears);
  const initialEvalFinal = optYears === finalYears ? baseEvalOpt : evalCandidate(baseDna, finalYears);
  const initialLoss = initialEvalFinal.loss;

  const warmDna = buildWarmStartDna(baseDna, targets);
  const warmEvalOpt = evalCandidate(warmDna, optYears);

  let bestDna = warmEvalOpt.loss < baseEvalOpt.loss ? warmEvalOpt.dna : baseEvalOpt.dna;
  let bestMeasured = warmEvalOpt.loss < baseEvalOpt.loss ? warmEvalOpt.measured : baseEvalOpt.measured;
  let bestLoss = Math.min(baseEvalOpt.loss, warmEvalOpt.loss);

  const history: number[] = [bestLoss];
  const genes = activeGenesForTargets(targets);
  const rng = new Random(hashSeed(seed) ^ 0x2c9b4f71);
  let adaptMul = 1.0;

  // Step 2: Deterministic seeded adaptive coordinate + local (1 + 4) evolution perturbations.
  for (let iter = 0; iter < iterations; iter++) {
    const progress = iter / Math.max(1, iterations - 1);
    const stepScale = 1.0 - 0.72 * progress;
    const coordIdx = iter % genes.length;
    const coordSpec = genes[coordIdx];
    const coordDelta = coordSpec.sigma * stepScale * adaptMul;

    const candidates: CambiumDna[] = [];

    // 2 compass coordinate candidates (+/-) on the active gene.
    for (const sign of [1, -1]) {
      const c = cloneDna(bestDna);
      const curVal = c[coordSpec.key] as number;
      (c as unknown as Record<string, number>)[coordSpec.key] = clamp(
        curVal + sign * coordDelta,
        coordSpec.lo,
        coordSpec.hi,
      );
      candidates.push(c);
    }

    // 2 local multi-gene Gaussian candidates.
    for (let m = 0; m < 2; m++) {
      const c = cloneDna(bestDna);
      let touched = 0;
      for (let g = 0; g < genes.length; g++) {
        if (!rng.chance(0.36)) continue;
        const spec = genes[g];
        const curVal = c[spec.key] as number;
        const delta = rng.gauss() * spec.sigma * stepScale * adaptMul;
        (c as unknown as Record<string, number>)[spec.key] = clamp(curVal + delta, spec.lo, spec.hi);
        touched++;
      }
      if (touched === 0) {
        const spec = genes[rng.int(genes.length)];
        const curVal = c[spec.key] as number;
        const delta = rng.gauss() * spec.sigma * stepScale * adaptMul;
        (c as unknown as Record<string, number>)[spec.key] = clamp(curVal + delta, spec.lo, spec.hi);
      }
      candidates.push(c);
    }

    let improved = false;
    for (let ci = 0; ci < candidates.length; ci++) {
      const res = evalCandidate(candidates[ci], optYears);
      if (res.loss < bestLoss) {
        bestDna = res.dna;
        bestMeasured = res.measured;
        bestLoss = res.loss;
        improved = true;
      }
    }

    adaptMul = improved ? Math.min(1.6, adaptMul * 1.15) : Math.max(0.45, adaptMul * 0.88);
    history.push(bestLoss);
  }

  const finalDna = clampDna(bestDna);
  const finalEval = optYears === finalYears ? { dna: finalDna, measured: bestMeasured, loss: bestLoss } : evalCandidate(finalDna, finalYears);

  return {
    dna: finalEval.dna,
    code: encodeCambiumDna(finalEval.dna),
    initialLoss,
    finalLoss: finalEval.loss,
    measured: finalEval.measured,
    history,
  };
}
