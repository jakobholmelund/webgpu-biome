// Shared terrain, hydrology, and edaphic (soil) substrate for webgpu-biome.
//
// Computes surface normals, slope, aspect, multi-scale topographic concavity,
// Topographic Wetness Index (moisture), soil pH, fertility, and wind exposure.
// Implements `webgpu-grass`'s `HeightSource` using a single read-only SSBO (`vec4`)
// plus one RGBA8 `edaphicTex` so terrain height/normals cost zero sampled texture slots.

import * as THREE from "three/webgpu";
import { clamp, float, floor, fract, int, min, mix, normalize, storage, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { HeightSource } from "webgpu-grass";

type Vec2 = THREE.Node<"vec2">;
type Float = THREE.Node<"float">;

export interface SubstrateBounds {
  x0: number;
  z0: number;
  width: number;
  depth: number;
}

export const TERRAIN_SHAPES = [
  "woodland-meadow",
  "coastal-dunes",
  "montane-ridge",
  "karst-gorge",
  "glacial-tarn",
  "palm-lagoon",
  "redwood-ravine",
] as const;
export type TerrainShape = (typeof TERRAIN_SHAPES)[number];

export interface EdaphicSample {
  height: number;
  normal: [number, number, number];
  slopeDeg: number;
  aspectRad: number;
  concavity: number;
  moisture: number;
  soilPh: number;
  fertility: number;
  exposure: number;
}

export interface SubstrateGrid {
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  cell: number;
  width: number;
  depth: number;
  heights: Float32Array;
  /** Packed `[nx, ny, nz]` per post. */
  normals: Float32Array;
  slopeDeg: Float32Array;
  concavity: Float32Array;
  /** Topographic Wetness Index / moisture in `[0, 1]`. */
  moisture: Float32Array;
  /** Soil reaction mapped `[0, 1]` (~pH 3.5..8.5). */
  soilPh: Float32Array;
  /** Nutrient / humus fertility in `[0, 1]`. */
  fertility: Float32Array;
  /** Wind/coastal exposure in `[0, 1]`. */
  exposure: Float32Array;
}

export interface GeomorphologyOptions {
  seed?: number;
  erosionStrength?: number;
  channelIncise?: number;
  talusDeg?: number;
  bankScarpAmp?: number;
  terracetteAmp?: number;
  hummockAmp?: number;
}

export interface BakeSubstrateOptions {
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  cell: number;
  heightAt: (x: number, z: number) => number;
  basePhAt?: (x: number, z: number, h: number) => number;
  baseFertilityAt?: (x: number, z: number, h: number) => number;
  exposureAt?: (x: number, z: number, h: number, slopeDeg: number) => number;
  moistureBias?: (x: number, z: number, h: number, conc: number, slopeDeg: number) => number;
  waterTableY?: number;
  geomorphology?: GeomorphologyOptions;
}

export interface LitterSoil {
  soilPh: Float32Array;
  fertility: Float32Array;
}

export interface BiomeSubstrate extends HeightSource {
  readonly grid: SubstrateGrid;
  readonly bounds: SubstrateBounds;
  readonly edaphicTex: THREE.DataTexture;
  /** Filterable `RGBA16F` heightmap texture (`r = world height m`, `gb = normal.xz`) for zero-SSBO sampling. */
  readonly heightTex: THREE.DataTexture;
  sampleCpu(x: number, z: number): EdaphicSample;
  sampleHeightTex(xz: Vec2): Float;
  sampleNormalXZTex(xz: Vec2): Vec2;
  sampleEdaphic(xz: Vec2): {
    moisture: Float;
    soilPh: Float;
    fertility: Float;
    exposure: Float;
  };
  /**
   * Make `soilOverride` (a solve's `soil`) the current soil: the texture is refreshed from it, and `grid`
   * and `sampleCpu` read it from now on. Without one, refresh the texture from the current soil.
   */
  refreshEdaphicTexture(soilOverride?: LitterSoil): void;
  dispose(): void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Deterministic integer-grid multiple-flow-direction (MFD) runoff accumulation across `heights`. */
function computeMfdFlowAccumulation(heights: Float32Array, nx: number, nz: number, cell: number): Float32Array {
  const n = nx * nz;
  const flow = new Float32Array(n);
  flow.fill(1);
  if (nx < 3 || nz < 3) return flow;

  const order = new Int32Array(n);
  for (let k = 0; k < n; k++) order[k] = k;
  order.sort((a, b) => heights[b] - heights[a]);

  const diagDist = cell * Math.SQRT2;
  const dxOff = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dzOff = [-1, -1, -1, 0, 0, 1, 1, 1];
  const dists = [diagDist, cell, diagDist, cell, cell, diagDist, cell, diagDist];
  const wArr = new Float64Array(8);
  const idxArr = new Int32Array(8);

  for (let oi = 0; oi < n; oi++) {
    const k = order[oi];
    const i = k % nx;
    const j = (k - i) / nx;
    if (i === 0 || i === nx - 1 || j === 0 || j === nz - 1) continue;

    const h0 = heights[k];
    let wSum = 0;
    let count = 0;
    for (let d = 0; d < 8; d++) {
      const ni = i + dxOff[d];
      const nj = j + dzOff[d];
      const nk = nj * nx + ni;
      const drop = h0 - heights[nk];
      if (drop > 1e-4) {
        const slope = drop / dists[d];
        const w = slope * slope;
        idxArr[count] = nk;
        wArr[count] = w;
        wSum += w;
        count++;
      }
    }
    if (wSum > 0) {
      const fk = flow[k];
      for (let c = 0; c < count; c++) {
        flow[idxArr[c]] += fk * (wArr[c] / wSum);
      }
    }
  }
  return flow;
}

/** Deterministic CPU hydraulic droplet erosion, alluvial deposition, MFD channel incision, thermal talus, and micro-topography. */
function erodeAndSculptHeightfield(
  heights: Float32Array,
  nx: number,
  nz: number,
  x0: number,
  z0: number,
  cell: number,
  waterY: number,
  geo: GeomorphologyOptions,
): void {
  const n = nx * nz;
  if (nx < 16 || nz < 16) return;
  const width = (nx - 1) * cell;
  const depth = (nz - 1) * cell;
  const raw = heights.slice();

  const bilerpAt = (fx: number, fz: number): { h: number; gx: number; gz: number } => {
    const cx = Math.min(nx - 1.002, Math.max(0.001, fx));
    const cz = Math.min(nz - 1.002, Math.max(0.001, fz));
    const i0 = Math.floor(cx);
    const j0 = Math.floor(cz);
    const u = cx - i0;
    const v = cz - j0;
    const k00 = j0 * nx + i0;
    const h00 = heights[k00];
    const h10 = heights[k00 + 1];
    const h01 = heights[k00 + nx];
    const h11 = heights[k00 + nx + 1];
    const gx = ((h10 - h00) * (1 - v) + (h11 - h01) * v) / cell;
    const gz = ((h01 - h00) * (1 - u) + (h11 - h10) * u) / cell;
    const h = (h00 + (h10 - h00) * u) * (1 - v) + (h01 + (h11 - h01) * u) * v;
    return { h, gx, gz };
  };

  // Pass A: Lagrangian hydraulic droplets carving upslope rills & depositing alluvial slope-toe fans.
  let rngState = ((geo.seed ?? 1337) ^ 0x9e3779b9) >>> 0;
  const nextRand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const erosionStrength = geo.erosionStrength ?? 1.0;
  const numDroplets = Math.min(3400, Math.round(n * 0.032));
  const inertia = 0.22;
  const sedimentCapacityFactor = 2.6 * erosionStrength;
  const minSlope = 0.014;
  const erodeSpeed = 0.24;
  const depositSpeed = 0.32;
  const evaporate = 0.025;
  const gravity = 4.0;
  const borderCells = Math.max(2, Math.ceil(6 / cell));

  if (erosionStrength > 0.01 && nx > borderCells * 2 + 2 && nz > borderCells * 2 + 2) {
    for (let d = 0; d < numDroplets; d++) {
      let px = borderCells + nextRand() * (nx - 1 - borderCells * 2);
      let pz = borderCells + nextRand() * (nz - 1 - borderCells * 2);
      let dirX = 0;
      let dirZ = 0;
      let speed = 1;
      let water = 1;
      let sediment = 0;

      for (let step = 0; step < 34; step++) {
        const cur = bilerpAt(px, pz);
        if (cur.h < waterY - 0.1) break;

        dirX = dirX * inertia - cur.gx * (1 - inertia);
        dirZ = dirZ * inertia - cur.gz * (1 - inertia);
        const len = Math.hypot(dirX, dirZ);
        if (len < 1e-5) break;
        dirX /= len;
        dirZ /= len;

        const nxPos = px + dirX;
        const nzPos = pz + dirZ;
        if (nxPos < borderCells || nxPos > nx - 1 - borderCells || nzPos < borderCells || nzPos > nz - 1 - borderCells) break;

        const next = bilerpAt(nxPos, nzPos);
        const deltaH = next.h - cur.h;
        const capacity = Math.max(-deltaH, minSlope) * speed * water * sedimentCapacityFactor;

        const i0 = Math.floor(px);
        const j0 = Math.floor(pz);
        const u = px - i0;
        const v = pz - j0;
        const k00 = j0 * nx + i0;

        if (sediment > capacity || deltaH > 0) {
          const amount = deltaH > 0 ? Math.min(deltaH, sediment) : (sediment - capacity) * depositSpeed;
          sediment -= amount;
          heights[k00] += amount * (1 - u) * (1 - v);
          heights[k00 + 1] += amount * u * (1 - v);
          heights[k00 + nx] += amount * (1 - u) * v;
          heights[k00 + nx + 1] += amount * u * v;
        } else {
          const rawAmount = Math.min((capacity - sediment) * erodeSpeed, -deltaH * 0.85 + 0.025, 0.14);
          // Clamp cumulative local scour so steep features never carve unrealistic pits.
          const centerDiff = raw[k00] - heights[k00];
          const amount = centerDiff < 0.34 ? rawAmount : rawAmount * 0.15;
          sediment += amount;
          heights[k00] -= amount * 0.44;
          heights[k00 - 1] -= amount * 0.14;
          heights[k00 + 1] -= amount * 0.14;
          heights[k00 - nx] -= amount * 0.14;
          heights[k00 + nx] -= amount * 0.14;
        }

        speed = Math.sqrt(Math.max(0.05, speed * speed + Math.max(-deltaH, -2) * gravity));
        water *= 1 - evaporate;
        px = nxPos;
        pz = nzPos;
      }
    }
  }

  // Pass B: D-infinity/MFD runoff channel incision carving continuous dendritic valley/gully flushes.
  const channelIncise = geo.channelIncise ?? 0.095;
  if (channelIncise > 0) {
    const flow = computeMfdFlowAccumulation(heights, nx, nz, cell);
    const inciseBuf = new Float32Array(n);
    for (let j = 2; j < nz - 2; j++) {
      for (let i = 2; i < nx - 2; i++) {
        const k = j * nx + i;
        if (heights[k] <= waterY + 0.06) continue;
        const f = flow[k];
        if (f <= 12) continue;
        const dx = (heights[k + 1] - heights[k - 1]) / (2 * cell);
        const dz = (heights[k + nx] - heights[k - nx]) / (2 * cell);
        const sl = Math.hypot(dx, dz);
        const slopeGate = smoothstepNum(0.04, 0.22, sl);
        inciseBuf[k] = Math.min(0.42, channelIncise * slopeGate * Math.log1p((f - 12) * 0.09));
      }
    }
    // Slight lateral cross-diffusion gives natural U/V flush shoulder transitions.
    for (let j = 2; j < nz - 2; j++) {
      for (let i = 2; i < nx - 2; i++) {
        const k = j * nx + i;
        const avg = (inciseBuf[k] * 4 + inciseBuf[k - 1] + inciseBuf[k + 1] + inciseBuf[k - nx] + inciseBuf[k + nx]) * 0.125;
        heights[k] -= avg;
      }
    }
  }

  // Pass C: 3-pass thermal talus relaxation building smooth angle-of-repose scree aprons without erasing sheer cliffs.
  const talusTan = Math.tan(((geo.talusDeg ?? 36) * Math.PI) / 180) * cell;
  const cliffPreserveTan = Math.tan((48 * Math.PI) / 180) * cell;
  const dx4 = [-1, 1, 0, 0];
  const dz4 = [0, 0, -1, 1];
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 2; j < nz - 2; j++) {
      for (let i = 2; i < nx - 2; i++) {
        const k = j * nx + i;
        const h = heights[k];
        let maxDiff = 0;
        let targetK = -1;
        for (let d = 0; d < 4; d++) {
          const nk = (j + dz4[d]) * nx + (i + dx4[d]);
          const diff = h - heights[nk];
          if (diff > maxDiff) {
            maxDiff = diff;
            targetK = nk;
          }
        }
        if (targetK >= 0 && maxDiff > talusTan && maxDiff < cliffPreserveTan) {
          const shift = (maxDiff - talusTan) * 0.18;
          heights[k] -= shift;
          heights[targetK] += shift;
        }
      }
    }
  }

  // Pass D: Sub-meter geomorphic micro-topography (undercut shoreline bank scarps, slope terracettes, tussock/frost hummocks).
  const scarpAmp = geo.bankScarpAmp ?? 0;
  const terrAmp = geo.terracetteAmp ?? 0;
  const humAmp = geo.hummockAmp ?? 0;
  for (let j = 1; j < nz - 1; j++) {
    const z = z0 + j * cell;
    for (let i = 1; i < nx - 1; i++) {
      const x = x0 + i * cell;
      const k = j * nx + i;
      const h = heights[k];
      let delta = 0;

      if (scarpAmp > 0 && h > waterY - 0.14 && h < waterY + 0.72) {
        const along = 0.5 + 0.30 * Math.sin(x * 0.085 + z * 0.068) + 0.20 * Math.cos(x * 0.21 - z * 0.17);
        const scarpSection = smoothstepNum(0.56, 0.76, along);
        if (scarpSection > 0.01) {
          // Replace uniform bank ramp with crisp turf/peat bank cutback shelf (~0.3 m step above waterY).
          const rel = h - waterY;
          const shelfLift = smoothstepNum(0.06, 0.38, rel) * (1 - smoothstepNum(0.45, 0.72, rel));
          const undercutToe = smoothstepNum(-0.12, 0.02, rel) * (1 - smoothstepNum(0.02, 0.14, rel));
          delta += scarpAmp * scarpSection * (shelfLift * 0.95 - undercutToe * 0.52);
        }
      }

      if (terrAmp > 0 || humAmp > 0) {
        const dx = (raw[k + 1] - raw[k - 1]) / (2 * cell);
        const dz = (raw[k + nx] - raw[k - nx]) / (2 * cell);
        const sl = Math.hypot(dx, dz);
        const sDeg = (Math.atan(sl) * 180) / Math.PI;
        if (terrAmp > 0 && sDeg > 8.5 && sDeg < 29 && h > waterY + 0.35) {
          const terrWeight = smoothstepNum(8.5, 13, sDeg) * (1 - smoothstepNum(24, 30, sDeg));
          delta += terrAmp * terrWeight * Math.sin(h * 4.2 + 0.55 * Math.sin(x * 0.13 + z * 0.11));
        }
        if (humAmp > 0 && sDeg < 13 && h > waterY + 0.1) {
          const flatGate = 1 - smoothstepNum(6, 13, sDeg);
          const mound =
            0.5 +
            0.5 * Math.sin(x * 1.45 + 0.7 * Math.cos(z * 0.6)) * Math.cos(z * 1.35 + 0.6 * Math.sin(x * 0.5));
          delta += humAmp * flatGate * (mound - 0.35);
        }
      }

      heights[k] = h + delta;
    }
  }

  // Smoothly taper all terrain deltas to zero over 14 m from perimeter to guarantee exact C0 horizon continuity.
  const fadeMargin = Math.min(14, Math.min(width, depth) * 0.14);
  for (let j = 0; j < nz; j++) {
    const zDist = Math.min(j, nz - 1 - j) * cell;
    for (let i = 0; i < nx; i++) {
      const xDist = Math.min(i, nx - 1 - i) * cell;
      const edgeFade = smoothstepNum(0, fadeMargin, Math.min(xDist, zDist));
      const k = j * nx + i;
      heights[k] = raw[k] + (heights[k] - raw[k]) * edgeFade;
    }
  }
}

function recomputeLocalTerrainDerivatives(grid: SubstrateGrid, iMin: number, iMax: number, jMin: number, jMax: number): void {
  const { nx, nz, cell, heights, normals, slopeDeg } = grid;
  const at = (i: number, j: number): number => {
    const ci = Math.min(nx - 1, Math.max(0, i));
    const cj = Math.min(nz - 1, Math.max(0, j));
    return heights[cj * nx + ci];
  };
  const j0 = Math.max(0, jMin);
  const j1 = Math.min(nz - 1, jMax);
  const i0 = Math.max(0, iMin);
  const i1 = Math.min(nx - 1, iMax);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * nx + i;
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell);
      const dz = (at(i, j + 1) - at(i, j - 1)) / (2 * cell);
      const len = Math.hypot(dx, 1, dz);
      const ny = 1 / len;
      normals[k * 3] = -dx / len;
      normals[k * 3 + 1] = ny;
      normals[k * 3 + 2] = -dz / len;
      slopeDeg[k] = (Math.acos(Math.min(1, Math.max(-1, ny))) * 180) / Math.PI;
    }
  }
}

/**
 * Stamp subtle veteran tree root-plate heave mounds (`trunkRadius >= 0.18 m`) into terrain heights,
 * refresh local normals/slope, and lift trees + nearby terrestrial flora so bases ride naturally on the heave.
 */
export function applyRootHeaveMounds(
  grid: SubstrateGrid,
  trees: Float32Array,
  treeCount: number,
  flora?: Float32Array,
  groundFloraCount = 0,
  waterLevel?: number,
): void {
  if (treeCount <= 0) return;
  const TREE_STRIDE = 10;
  const FLORA_STRIDE = 8;
  const { nx, nz, x0, z0, cell, width, depth, heights } = grid;
  const margin = Math.min(12, Math.min(width, depth) * 0.12);

  // Save pre-heave heights to look up delta for terrestrial flora.
  const preHeights = flora && groundFloraCount > 0 ? heights.slice() : null;
  const bilerpFrom = (arr: Float32Array, x: number, z: number): number => {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - x0) / cell));
    const fz = Math.min(nz - 1.001, Math.max(0, (z - z0) / cell));
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fz);
    const i1 = Math.min(nx - 1, i0 + 1);
    const j1 = Math.min(nz - 1, j0 + 1);
    const tx = fx - i0;
    const tz = fz - j0;
    return (
      (arr[j0 * nx + i0] + (arr[j0 * nx + i1] - arr[j0 * nx + i0]) * tx) * (1 - tz) +
      (arr[j1 * nx + i0] + (arr[j1 * nx + i1] - arr[j1 * nx + i0]) * tx) * tz
    );
  };

  for (let t = 0; t < treeCount; t++) {
    const o = t * TREE_STRIDE;
    const tx = trees[o];
    const tz = trees[o + 2];
    const treeH = trees[o + 4];
    const trunkR = trees[o + 7];
    if (!Number.isFinite(trunkR) || trunkR < 0.18 || (Number.isFinite(treeH) && treeH < 6.5)) continue;

    const dEdge = Math.min(tx - x0, x0 + width - tx, tz - z0, z0 + depth - tz);
    const edgeFade = smoothstepNum(0, margin, dEdge);
    if (edgeFade <= 0.01) continue;

    const heaveR = Math.max(3.6, trunkR * 6.5 + 1.8);
    const amp = Math.min(0.115, trunkR * 0.24) * edgeFade;
    const flatCoreR = Math.max(1.35, trunkR * 2.8);

    const iMin = Math.max(1, Math.floor((tx - heaveR - x0) / cell));
    const iMax = Math.min(nx - 2, Math.ceil((tx + heaveR - x0) / cell));
    const jMin = Math.max(1, Math.floor((tz - heaveR - z0) / cell));
    const jMax = Math.min(nz - 2, Math.ceil((tz + heaveR - z0) / cell));

    for (let j = jMin; j <= jMax; j++) {
      const gz = z0 + j * cell;
      for (let i = iMin; i <= iMax; i++) {
        const gx = x0 + i * cell;
        const dx = gx - tx;
        const dz = gz - tz;
        const r = Math.hypot(dx, dz);
        if (r >= heaveR) continue;
        // Flat-topped gentle collar plateau inside `flatCoreR` so 1 m ground triangles stay planar beneath trunks.
        const tFall = r <= flatCoreR ? 0 : (r - flatCoreR) / Math.max(1e-4, heaveR - flatCoreR);
        const hAdd = amp * (0.5 + 0.5 * Math.cos(Math.PI * tFall));
        heights[j * nx + i] += hAdd;
      }
    }
    recomputeLocalTerrainDerivatives(grid, iMin - 1, iMax + 1, jMin - 1, jMax + 1);
    trees[o + 1] = bilerpFrom(heights, tx, tz);
  }

  if (flora && preHeights && groundFloraCount > 0) {
    for (let f = 0; f < groundFloraCount; f++) {
      const fo = f * FLORA_STRIDE;
      const fx = flora[fo];
      const fy = flora[fo + 1];
      const fz = flora[fo + 2];
      // Skip aquatic/emergent flora standing in water.
      if (waterLevel !== undefined && fy < waterLevel + 0.03) continue;
      const dh = bilerpFrom(heights, fx, fz) - bilerpFrom(preHeights, fx, fz);
      if (Math.abs(dh) > 1e-4) {
        flora[fo + 1] = fy + dh;
      }
    }
  }
}

/** Bake terrain heights, normals, concavity, TWI moisture, soil pH, fertility, and exposure. */
export function bakeSubstrateGrid(opts: BakeSubstrateOptions): SubstrateGrid {
  const { x0, z0, nx, nz, cell, heightAt } = opts;
  const n = nx * nz;
  const width = (nx - 1) * cell;
  const depth = (nz - 1) * cell;

  const heights = new Float32Array(n);
  const normals = new Float32Array(n * 3);
  const slopeDeg = new Float32Array(n);
  const concavity = new Float32Array(n);
  const moisture = new Float32Array(n);
  const soilPh = new Float32Array(n);
  const fertility = new Float32Array(n);
  const exposure = new Float32Array(n);

  for (let j = 0; j < nz; j++) {
    const z = z0 + j * cell;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      heights[j * nx + i] = heightAt(x, z);
    }
  }

  const at = (i: number, j: number): number => {
    const ci = Math.min(nx - 1, Math.max(0, i));
    const cj = Math.min(nz - 1, Math.max(0, j));
    return heights[cj * nx + ci];
  };

  // Ring offsets for 3 m (micro-hollow) and 11 m (macro-valley) concavity.
  const rSmall = Math.max(1, Math.round(3 / cell));
  const rLarge = Math.max(rSmall + 1, Math.round(11 / cell));
  const ringAvg = (i: number, j: number, r: number): number => {
    const d = Math.max(1, Math.round(r * 0.7071));
    return (
      (at(i - r, j) +
        at(i + r, j) +
        at(i, j - r) +
        at(i, j + r) +
        at(i - d, j - d) +
        at(i + d, j - d) +
        at(i - d, j + d) +
        at(i + d, j + d)) *
      0.125
    );
  };

  // Find baseline height range when waterTableY is omitted.
  let minH = Infinity;
  let maxH = -Infinity;
  for (let k = 0; k < n; k++) {
    const h = heights[k];
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }
  const waterY = opts.waterTableY ?? minH - 0.5;

  if (opts.geomorphology) {
    erodeAndSculptHeightfield(heights, nx, nz, x0, z0, cell, waterY, opts.geomorphology);
    minH = Infinity;
    maxH = -Infinity;
    for (let k = 0; k < n; k++) {
      const h = heights[k];
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }
  const spanH = Math.max(1, maxH - minH);
  const flowAcc = computeMfdFlowAccumulation(heights, nx, nz, cell);

  for (let j = 0; j < nz; j++) {
    const z = z0 + j * cell;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      const k = j * nx + i;
      const h = heights[k];

      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell);
      const dz = (at(i, j + 1) - at(i, j - 1)) / (2 * cell);
      const len = Math.hypot(dx, 1, dz);
      const ny = 1 / len;
      normals[k * 3] = -dx / len;
      normals[k * 3 + 1] = ny;
      normals[k * 3 + 2] = -dz / len;

      const sDeg = (Math.acos(Math.min(1, Math.max(-1, ny))) * 180) / Math.PI;
      slopeDeg[k] = sDeg;

      // Positive concavity = hollow / valley (neighbours higher than point).
      const cSmall = ringAvg(i, j, rSmall) - h;
      const cLarge = ringAvg(i, j, rLarge) - h;
      const conc = 0.45 * cSmall + 0.55 * cLarge;
      concavity[k] = conc;

      // Topographic Wetness Index: multi-flow runoff accumulation + concavity + gentle slopes + water-table proximity.
      const slopeDrain = Math.pow(Math.max(0, ny), 2.5);
      const concTerm = 0.5 + 0.5 * Math.tanh(conc * 0.45);
      const flowTerm = clamp01(Math.log1p(flowAcc[k] * cell) / 5.4);
      const elevAboveWater = Math.max(0, h - waterY);
      const elevFactor = 1 - clamp01(elevAboveWater / (spanH * 0.85));
      const bias = opts.moistureBias ? opts.moistureBias(x, z, h, conc, sDeg) : 0;
      const twi = clamp01(0.32 * concTerm + 0.24 * flowTerm + 0.28 * elevFactor + 0.16 * slopeDrain - Math.max(0, (sDeg - 22) * 0.015) + bias);
      moisture[k] = twi;

      soilPh[k] = clamp01(opts.basePhAt ? opts.basePhAt(x, z, h) : 0.55 + 0.15 * concTerm - 0.12 * clamp01((h - minH) / spanH));
      fertility[k] = clamp01(opts.baseFertilityAt ? opts.baseFertilityAt(x, z, h) : 0.35 + 0.45 * twi - Math.max(0, (sDeg - 20) * 0.018));
      exposure[k] = clamp01(opts.exposureAt ? opts.exposureAt(x, z, h, sDeg) : 0.25 + 0.45 * clamp01((h - minH) / spanH) + 0.3 * (1 - concTerm));
    }
  }

  return {
    nx,
    nz,
    x0,
    z0,
    cell,
    width,
    depth,
    heights,
    normals,
    slopeDeg,
    concavity,
    moisture,
    soilPh,
    fertility,
    exposure,
  };
}

function smoothstepNum(e0: number, e1: number, x: number): number {
  const span = e1 - e0;
  const t = Math.abs(span) < 1e-6 ? (x >= e1 ? 1 : 0) : clamp01((x - e0) / span);
  return t * t * (3 - 2 * t);
}

export interface FootpathSpec {
  centerXAt: (z: number) => number;
  halfWidth?: number;
  rutDepth?: number;
  rutSpacing?: number;
  shoulderHeight?: number;
  fadeHalf?: number;
}

export interface FootpathSample {
  /** Signed lateral distance from trail centerline (`x - centerXAt(z)`). */
  lateralDist: number;
  /** True inside the compacted bare tread (`|lateralDist| <= hw`). */
  inTread: boolean;
  /** Smooth `[0..1]` compacted tread factor (`1` at ruts, `0` outside tread). */
  treadFactor: number;
  /** Vertical terrain carving delta in metres (`< 0` in ruts, `> 0` on mossy shoulders). */
  heightDelta: number;
}

export const REDWOOD_TRAIL_SPEC: FootpathSpec = {
  centerXAt: (z) => 3.5 * Math.sin(z * 0.048 + 0.35) + 1.4 * Math.cos(z * 0.11 - 0.4),
  halfWidth: 1.45,
  rutDepth: 0.075,
  rutSpacing: 0.48,
  shoulderHeight: 0.045,
  fadeHalf: 148,
};

/**
 * Evaluate a continuous curving forest footpath / double-rut wheel & boot trail profile at `(x, z)`.
 */
export function evalFootpathProfile(x: number, z: number, spec: FootpathSpec = REDWOOD_TRAIL_SPEC): FootpathSample {
  const halfWidth = spec.halfWidth ?? 1.45;
  const rutDepth = spec.rutDepth ?? 0.075;
  const rutSpacing = spec.rutSpacing ?? 0.48;
  const shoulderHeight = spec.shoulderHeight ?? 0.045;
  const fadeHalf = spec.fadeHalf ?? 148;

  const lateralDist = x - spec.centerXAt(z);
  const absD = Math.abs(lateralDist);
  const hw = halfWidth + 0.22 * Math.sin(z * 0.21) + 0.12 * Math.cos(z * 0.47);
  const edgeFade = smoothstepNum(fadeHalf, fadeHalf - 22, Math.max(Math.abs(x), Math.abs(z)));
  const treadRaw = smoothstepNum(hw + 0.24, hw * 0.42, absD);
  const treadFactor = treadRaw * edgeFade;
  const inTread = absD <= hw * 0.85 && edgeFade > 0.15;

  const rutL = Math.exp(-Math.pow((lateralDist + rutSpacing) / 0.26, 2));
  const rutR = Math.exp(-Math.pow((lateralDist - rutSpacing) / 0.26, 2));
  const dish = Math.exp(-Math.pow(absD / Math.max(0.25, hw * 0.85), 2.4)) * 0.28;
  const shoulder = Math.exp(-Math.pow((absD - hw * 1.15) / 0.55, 2));
  const heightDelta = (-rutDepth * (rutL + rutR + dish) + shoulderHeight * shoulder) * edgeFade;

  return { lateralDist, inTread, treadFactor, heightDelta };
}

/** Continuous analytical height function for all 7 preset terrain shapes (with slope-aligned micro-erosion). */
export function evalTerrainShapeHeight(shape: TerrainShape, x: number, z: number): number {
  if (shape === "redwood-ravine") {
    const cx = REDWOOD_TRAIL_SPEC.centerXAt(z);
    const lat = Math.abs(x - cx);
    const valleyFloor = 0.65 + 0.45 * Math.sin(z * 0.032 + 0.5) + 0.35 * Math.cos(x * 0.028 - 0.3);
    const ridgeFlanks = 8.4 * smoothstepNum(12, 84, lat) + 2.2 * Math.pow(clamp01((lat - 48) / 110), 1.4);
    const northSlope = 5.6 * smoothstepNum(18, -110, z) * smoothstepNum(6, 26, lat);
    const stepBenches = 0.72 * Math.sin(lat * 0.14 + z * 0.05) * smoothstepNum(10, 42, lat);
    const hummocks = 0.34 * Math.sin(x * 0.11 + z * 0.09) + 0.18 * Math.cos(x * 0.21 - z * 0.17);
    const trail = evalFootpathProfile(x, z, REDWOOD_TRAIL_SPEC).heightDelta;
    return valleyFloor + ridgeFlanks + northSlope + stepBenches + hummocks + trail;
  }
  if (shape === "coastal-dunes") {
    const coastSlope = Math.max(0, (z + 80) * 0.018);
    const ridge1 = 6.2 * Math.exp(-Math.pow((z + 32 - 18 * Math.sin(x / 46)) / 24, 2));
    const ridge2 = 8.8 * Math.exp(-Math.pow((z - 68 + 15 * Math.cos(x / 58)) / 32, 2));
    const hummocks = 1.6 * Math.sin(x / 19 + 0.4) * Math.cos(z / 17 - 0.2) + 0.55 * Math.sin((x - z) / 8.5);
    const slack = -2.1 * Math.exp(-Math.pow((z - 14 - 12 * Math.sin(x / 38)) / 18, 2));
    const crestRipple = 0.24 * Math.sin(z * 0.22 + 1.3 * Math.sin(x * 0.08)) * smoothstepNum(2.2, 6.2, ridge1 + ridge2);
    return coastSlope + ridge1 + ridge2 + hummocks + slack + crestRipple;
  }

  if (shape === "montane-ridge") {
    const valleyCoord = x - 24 * Math.sin(z / 72) + 3.6 * Math.sin(z / 17) + 1.8 * Math.cos(x / 11);
    const valley = -4.2 * Math.exp(-Math.pow(valleyCoord / 36, 2));
    const flankD = Math.abs(valleyCoord);
    const flank = 0.085 * flankD;
    const peak = 21 * Math.exp(-Math.pow((z + 52) / 62, 2)) * (0.72 + 0.28 * Math.cos(x / 54));
    const crag = 4.6 * Math.sin(x / 21 + z / 27) + 2.1 * Math.cos(x / 9.5 - z / 11.5);
    const rawH = valley + flank + peak + crag;
    // Hydraulic rill gullies running downslope perpendicular to valley strike + crisp bedrock strata benches on high crags.
    const rillMask = smoothstepNum(16, 48, flankD);
    const rill = -0.52 * rillMask * Math.pow(Math.sin(z * 0.145 + 0.65 * Math.sin(x * 0.045)), 2) * (0.7 + 0.3 * Math.cos(x * 0.08));
    const bench = 0.36 * Math.sin(rawH * 1.15) * smoothstepNum(5, 16, rawH);
    const endSill = 2.6 * smoothstepNum(130, 155, Math.abs(z));
    return rawH + rill + bench + endSill;
  }

  if (shape === "karst-gorge") {
    const gorgeDist = Math.abs(x + 22 * Math.sin(z / 48));
    const plateau = 2.6 + 11.5 * clamp01((gorgeDist - 14) / 68);
    const benches = 1.6 * Math.tanh(Math.sin(plateau * 0.95) * 2.2);
    const bluff = 3.2 * Math.exp(-Math.pow((z + 68) / 48, 2));
    const cove = -6.0 * Math.exp(-Math.pow(gorgeDist / 26, 2));
    const micro = 0.48 * Math.sin(x / 13 - z / 17) + 0.28 * Math.cos((x + z) / 8);
    const grike = -0.26 * smoothstepNum(16, 44, gorgeDist) * Math.pow(Math.sin(z * 0.18 + 0.4 * Math.sin(x * 0.07)), 2);
    return plateau + benches + bluff + cove + micro + grike;
  }

  if (shape === "glacial-tarn") {
    const r = Math.hypot(x * 0.95, z - 8);
    const basin = -4.2 * Math.exp(-Math.pow(r / 48, 2.4));
    const rim = 5.4 * (1 - Math.exp(-Math.pow(Math.max(0, r - 36) / 44, 1.8)));
    const esker = 4.2 * Math.exp(-Math.pow((z + 76 - 20 * Math.sin(x / 52)) / 30, 2));
    const hummock = 1.8 * Math.sin(x / 23 + 0.7) * Math.cos(z / 19 - 0.4) + 0.55 * Math.cos((x - z) / 10.5);
    // Natural outer moraine enclosure keeps tarn & winter ice cleanly inside terrain banks before +/-160 m perimeter.
    const outerRim = 3.2 * smoothstepNum(116, 150, Math.max(Math.abs(x), Math.abs(z)));
    return basin + rim + esker + hummock + outerRim;
  }

  if (shape === "palm-lagoon") {
    const chan = x - 28 * Math.sin(z / 54);
    const lagoon = -3.4 * Math.exp(-Math.pow(chan / 32, 2));
    const spits = 2.6 * Math.exp(-Math.pow((Math.abs(chan) - 44) / 22, 2));
    const bluff = 5.2 * Math.exp(-Math.pow((z + 78) / 42, 2)) * clamp01(Math.abs(chan) / 40);
    const swale = 0.75 * Math.sin(x / 25 + z / 29) + 0.3 * Math.cos(x / 11 - z / 13);
    return lagoon + spits + bluff + swale;
  }

  // "woodland-meadow"
  const woodRise = 4.4 * (1 / (1 + Math.exp((z + 8 - 14 * Math.sin(x / 44)) / 24)));
  const hollow = -1.6 * Math.exp(-Math.pow((z - 38) / 28, 2)) * Math.exp(-Math.pow((x + 18) / 56, 2));
  const roll = 1.4 * Math.sin(x / 27 + 0.5) * Math.cos(z / 31 - 0.3) + 0.38 * Math.sin((x + z) / 11);
  const outerBank = 1.8 * smoothstepNum(122, 152, Math.max(Math.abs(x), Math.abs(z)));
  return woodRise + hollow + roll + outerBank;
}

/**
 * Seamless 5.5 km distant-horizon extension beyond `half = side * 0.5`.
 * Exactly matches `evalTerrainShapeHeight` along the `|x|, |z| <= half` boundary (`C0` continuity).
 */
export function evalHorizonTerrainHeight(
  shape: TerrainShape,
  x: number,
  z: number,
  half: number,
  waterLevel?: number,
): number {
  const cx = Math.min(half, Math.max(-half, x));
  const cz = Math.min(half, Math.max(-half, z));
  const dOut = Math.hypot(x - cx, z - cz);
  const boundaryH = evalTerrainShapeHeight(shape, cx, cz);
  if (dOut <= 1e-6) return boundaryH;

  const t = smoothstepNum(0, 260, dOut);
  const macroNoise =
    0.55 * Math.sin(x * 0.0021 + z * 0.0017) +
    0.3 * Math.cos(x * 0.0049 - z * 0.0037) +
    0.15 * Math.sin((x - z) * 0.0095);
  const ridgeDetail = Math.abs(Math.sin(x * 0.0031 - z * 0.0027 + macroNoise * 0.9));

  let outerH = boundaryH;
  if (shape === "coastal-dunes") {
    const seaFloor = (waterLevel ?? -1.5) - 4.8;
    const seaMix = smoothstepNum(36, -62, z);
    const heathHills = 7 + 16 * (0.5 + 0.5 * macroNoise) + 6 * ridgeDetail;
    const farHeadland = 26 * Math.exp(-Math.pow((Math.abs(x) - 2100) / 720, 2)) * Math.exp(-Math.pow((z + 1700) / 900, 2));
    outerH = heathHills * (1 - seaMix) + (seaFloor + farHeadland * 1.1) * seaMix;
  } else if (shape === "palm-lagoon") {
    const seaFloor = (waterLevel ?? -0.85) - 5.2;
    const island1 = 44 * Math.exp(-Math.pow((x + 1650) / 560, 2) - Math.pow((z + 1950) / 480, 2));
    const island2 = 34 * Math.exp(-Math.pow((x - 1900) / 680, 2) - Math.pow((z + 1550) / 520, 2));
    const spit = 8 * Math.exp(-Math.pow((Math.hypot(x - 420, z + 820) - 920) / 140, 2));
    const inlandBluff = smoothstepNum(60, 420, z) * (10 + 18 * (0.5 + 0.5 * macroNoise));
    outerH = seaFloor + island1 * (0.75 + 0.25 * ridgeDetail) + island2 + spit + inlandBluff;
  } else if (shape === "montane-ridge") {
    const distKm = Math.hypot(x, z) * 0.001;
    const southGap = 1 - 0.55 * Math.exp(-Math.pow(x / 520, 2)) * smoothstepNum(120, 900, z);
    const rangeLift = (32 + 125 * smoothstepNum(0.25, 2.4, distKm)) * southGap;
    const massifNorth = 68 * Math.exp(-Math.pow((z + 1650) / 1150, 2));
    const massifEast = 48 * Math.exp(-Math.pow((x - 1550) / 980, 2));
    const massifWest = 54 * Math.exp(-Math.pow((x + 1600) / 1020, 2));
    const peaks = (rangeLift + massifNorth + massifEast + massifWest) * (0.52 + 0.48 * ridgeDetail);
    outerH = Math.max(-4, peaks + 12 * macroNoise);
  } else if (shape === "karst-gorge") {
    const seaFloor = (waterLevel ?? -1.1) - 6.0;
    const channelOpen = smoothstepNum(-80, -720, z) * smoothstepNum(360, 120, Math.abs(x));
    const karstMassif = 18 + 38 * (0.45 + 0.55 * ridgeDetail) + 12 * Math.tanh(Math.sin(macroNoise * 4));
    outerH = karstMassif * (1 - channelOpen) + seaFloor * channelOpen;
  } else if (shape === "glacial-tarn") {
    const shieldHills = 8 + 26 * (0.45 + 0.55 * macroNoise) + 8 * ridgeDetail;
    outerH = shieldHills;
  } else if (shape === "redwood-ravine") {
    const coastRidges = 14 + 34 * (0.45 + 0.55 * macroNoise) + 12 * ridgeDetail;
    const northBluff = smoothstepNum(-80, -950, z) * 14;
    outerH = coastRidges + northBluff;
  } else {
    // "woodland-meadow"
    const downs = 5 + 22 * (0.5 + 0.5 * macroNoise) + 6 * ridgeDetail;
    const woodNorth = smoothstepNum(-120, -900, z) * 10;
    outerH = downs + woodNorth;
  }

  return boundaryH + (outerH - boundaryH) * t;
}

/** Generate one of the six preset terrain substrates. */
export function makePresetTerrain(shape: TerrainShape, side = 320, cell = 1): SubstrateGrid {
  const nx = Math.round(side / cell) + 1;
  const nz = nx;
  const half = ((nx - 1) * cell) * 0.5;
  const heightAt = (x: number, z: number) => evalTerrainShapeHeight(shape, x, z);

  if (shape === "coastal-dunes") {
    return bakeSubstrateGrid({
      x0: -half,
      z0: -half,
      nx,
      nz,
      cell,
      waterTableY: -0.6,
      heightAt,
      geomorphology: {
        seed: 101,
        erosionStrength: 0.75,
        channelIncise: 0.06,
        talusDeg: 32,
        bankScarpAmp: 0.16,
        terracetteAmp: 0.045,
        hummockAmp: 0.11,
      },
      basePhAt(x, z, h) {
        // Acidic leached inland heath vs slightly shell-buffered foredunes.
        const inland = clamp01((z + 60) / 180);
        return clamp01(0.58 - 0.34 * inland - 0.08 * clamp01(h / 10) + 0.05 * Math.sin(x / 41));
      },
      baseFertilityAt(_x, z, h) {
        const slackBonus = clamp01(1 - (h + 1) / 5);
        const sheltered = clamp01((z + 40) / 180) * 0.22;
        return clamp01(0.14 + 0.42 * slackBonus + sheltered);
      },
      exposureAt(x, z, h, slopeDeg) {
        const seaward = clamp01(1 - (z + 100) / 220);
        return clamp01(0.28 + 0.42 * seaward + 0.25 * clamp01(h / 12) + 0.06 * Math.sin(x / 31) + Math.max(0, slopeDeg - 15) * 0.01);
      },
    });
  }

  if (shape === "montane-ridge") {
    return bakeSubstrateGrid({
      x0: -half,
      z0: -half,
      nx,
      nz,
      cell,
      waterTableY: -3.2,
      heightAt,
      geomorphology: {
        seed: 202,
        erosionStrength: 1.25,
        channelIncise: 0.15,
        talusDeg: 39,
        bankScarpAmp: 0.24,
        terracetteAmp: 0.06,
        hummockAmp: 0.06,
      },
      basePhAt(_x, _z, h) {
        return clamp01(0.62 - 0.26 * clamp01((h + 2) / 24));
      },
      baseFertilityAt(_x, _z, h) {
        return clamp01(0.76 - 0.56 * clamp01((h + 3) / 24));
      },
    });
  }

  if (shape === "karst-gorge") {
    return bakeSubstrateGrid({
      x0: -half,
      z0: -half,
      nx,
      nz,
      cell,
      waterTableY: -1.1,
      heightAt,
      geomorphology: {
        seed: 303,
        erosionStrength: 1.05,
        channelIncise: 0.11,
        talusDeg: 38,
        bankScarpAmp: 0.18,
        terracetteAmp: 0.04,
        hummockAmp: 0.02,
      },
      basePhAt(_x, _z, h) {
        return clamp01(0.68 + 0.18 * clamp01(h / 14));
      },
      baseFertilityAt(_x, _z, h) {
        return clamp01(0.42 - 0.28 * clamp01(h / 14));
      },
      moistureBias(_x, _z, h, conc) {
        // Fractured karst limestone drains rapidly on open plateaus, retaining moisture in concave grikes/valley floors.
        return -0.24 * smoothstepNum(1.2, 6.0, h) * (1 - clamp01(conc * 2.5));
      },
      exposureAt(x, z, h, slopeDeg) {
        const coveNear = clamp01(1 - Math.abs(x + 22 * Math.sin(z / 48)) / 70);
        return clamp01(0.38 + 0.32 * clamp01(h / 15) + 0.18 * coveNear + Math.max(0, slopeDeg - 18) * 0.01);
      },
    });
  }

  if (shape === "glacial-tarn") {
    return bakeSubstrateGrid({
      x0: -half,
      z0: -half,
      nx,
      nz,
      cell,
      waterTableY: -1.2,
      heightAt,
      geomorphology: {
        seed: 404,
        erosionStrength: 0.95,
        channelIncise: 0.09,
        talusDeg: 36,
        bankScarpAmp: 0.30,
        terracetteAmp: 0.04,
        hummockAmp: 0.14,
      },
      basePhAt(_x, _z, h) {
        return clamp01(0.22 + 0.18 * clamp01((4 - h) / 10));
      },
      baseFertilityAt(_x, _z, h) {
        return clamp01(0.56 - 0.3 * clamp01(h / 12));
      },
    });
  }

  if (shape === "palm-lagoon") {
    return bakeSubstrateGrid({
      x0: -half,
      z0: -half,
      nx,
      nz,
      cell,
      waterTableY: -0.85,
      heightAt,
      geomorphology: {
        seed: 505,
        erosionStrength: 0.65,
        channelIncise: 0.055,
        talusDeg: 31,
        bankScarpAmp: 0.18,
        terracetteAmp: 0.025,
        hummockAmp: 0.03,
      },
      basePhAt(_x, _z, h) {
        return clamp01(0.54 + 0.18 * clamp01((h + 2) / 9));
      },
      baseFertilityAt(_x, _z, h) {
        return clamp01(0.45 + 0.35 * clamp01((3 - h) / 6));
      },
      moistureBias(_x, _z, h, conc, slopeDeg) {
        // Porous coral sandspits drain dry above seep swales; concave brackish hollows stay moist.
        return -0.32 * smoothstepNum(0.35, 2.8, h + 0.85) * (1 - clamp01(conc * 3.0)) - Math.max(0, slopeDeg - 12) * 0.008;
      },
      exposureAt(x, _z, h) {
        return clamp01(0.34 + 0.32 * clamp01(h / 8) + 0.12 * Math.sin(x / 40));
      },
    });
  }

  if (shape === "redwood-ravine") {
    return bakeSubstrateGrid({
      x0: -half,
      z0: -half,
      nx,
      nz,
      cell,
      waterTableY: -2.2,
      heightAt,
      geomorphology: {
        seed: 707,
        erosionStrength: 0.85,
        channelIncise: 0.075,
        talusDeg: 32,
        bankScarpAmp: 0.18,
        terracetteAmp: 0.07,
        hummockAmp: 0.11,
      },
      basePhAt(x, z, h) {
        return clamp01(0.42 - 0.04 * clamp01(h / 12) + 0.06 * Math.sin(x * 0.035 + z * 0.04));
      },
      baseFertilityAt(x, z, h) {
        const ravineBoost = smoothstepNum(28, 6, Math.abs(x - REDWOOD_TRAIL_SPEC.centerXAt(z)));
        return clamp01(0.64 + 0.18 * ravineBoost + 0.06 * clamp01(1 - h / 14));
      },
      moistureBias(x, z, _h, conc, slopeDeg) {
        const ravineFloor = smoothstepNum(32, 8, Math.abs(x - REDWOOD_TRAIL_SPEC.centerXAt(z)));
        return 0.18 * ravineFloor + 0.06 * clamp01(conc * 2) - Math.max(0, slopeDeg - 18) * 0.01;
      },
      exposureAt(x, z, h) {
        const ridgeOpen = smoothstepNum(18, 85, Math.abs(x - REDWOOD_TRAIL_SPEC.centerXAt(z)));
        return clamp01(0.12 + 0.22 * ridgeOpen + 0.06 * clamp01(h / 14));
      },
    });
  }

  // Default: "woodland-meadow" — rolling woodland rise to the north (-z), meadow hollow in the centre/south.
  return bakeSubstrateGrid({
    x0: -half,
    z0: -half,
    nx,
    nz,
    cell,
    waterTableY: -1.6,
    heightAt,
    geomorphology: {
      seed: 606,
      erosionStrength: 0.9,
      channelIncise: 0.085,
      talusDeg: 33,
      bankScarpAmp: 0.22,
      terracetteAmp: 0.06,
      hummockAmp: 0.08,
    },
    basePhAt(x, z, _h) {
      const acidPatch = Math.exp(-Math.pow((x - 52) / 48, 2) - Math.pow((z + 44) / 42, 2));
      return clamp01(0.62 - 0.28 * acidPatch + 0.06 * Math.sin(x / 50 + z / 60));
    },
  });
}

/** Bilinear sample of all terrain & edaphic channels at world `(x, z)`. */
export function sampleSubstrateCpu(grid: SubstrateGrid, x: number, z: number): EdaphicSample {
  const fx = Math.min(grid.nx - 1.001, Math.max(0, (x - grid.x0) / grid.cell));
  const fz = Math.min(grid.nz - 1.001, Math.max(0, (z - grid.z0) / grid.cell));
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const i1 = Math.min(grid.nx - 1, i0 + 1);
  const j1 = Math.min(grid.nz - 1, j0 + 1);
  const tx = fx - i0;
  const tz = fz - j0;

  const bilerp = (arr: Float32Array): number => {
    const a = arr[j0 * grid.nx + i0];
    const b = arr[j0 * grid.nx + i1];
    const c = arr[j1 * grid.nx + i0];
    const d = arr[j1 * grid.nx + i1];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  };

  const bilerp3 = (arr: Float32Array, comp: number): number => {
    const a = arr[(j0 * grid.nx + i0) * 3 + comp];
    const b = arr[(j0 * grid.nx + i1) * 3 + comp];
    const c = arr[(j1 * grid.nx + i0) * 3 + comp];
    const d = arr[(j1 * grid.nx + i1) * 3 + comp];
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  };

  const nxVal = bilerp3(grid.normals, 0);
  const nyVal = bilerp3(grid.normals, 1);
  const nzVal = bilerp3(grid.normals, 2);
  const nLen = Math.hypot(nxVal, nyVal, nzVal) || 1;
  const nnx = nxVal / nLen;
  const nny = nyVal / nLen;
  const nnz = nzVal / nLen;

  return {
    height: bilerp(grid.heights),
    normal: [nnx, nny, nnz],
    slopeDeg: bilerp(grid.slopeDeg),
    aspectRad: Math.atan2(nnx, nnz),
    concavity: bilerp(grid.concavity),
    moisture: bilerp(grid.moisture),
    soilPh: bilerp(grid.soilPh),
    fertility: bilerp(grid.fertility),
    exposure: bilerp(grid.exposure),
  };
}

/**
 * Compute litter-adjusted topsoil pH and fertility without mutating `grid`.
 */
export function deriveLitterSoil(
  grid: SubstrateGrid,
  litter: Float32Array,
  coniferShare: Float32Array,
  cnx: number,
  cnz: number,
): LitterSoil {
  const { nx, nz, x0, z0, cell, width, depth } = grid;
  const soilPh = new Float32Array(grid.soilPh.length);
  const fertility = new Float32Array(grid.fertility.length);
  for (let j = 0; j < nz; j++) {
    const z = z0 + j * cell;
    const v = clamp01((z - z0) / Math.max(1e-4, depth)) * (cnz - 1);
    const cj0 = Math.floor(v);
    const cj1 = Math.min(cnz - 1, cj0 + 1);
    const tz = v - cj0;
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      const u = clamp01((x - x0) / Math.max(1e-4, width)) * (cnx - 1);
      const ci0 = Math.floor(u);
      const ci1 = Math.min(cnx - 1, ci0 + 1);
      const tx = u - ci0;

      const idx00 = cj0 * cnx + ci0;
      const idx10 = cj0 * cnx + ci1;
      const idx01 = cj1 * cnx + ci0;
      const idx11 = cj1 * cnx + ci1;

      const lit = (litter[idx00] + (litter[idx10] - litter[idx00]) * tx) * (1 - tz) + (litter[idx01] + (litter[idx11] - litter[idx01]) * tx) * tz;
      const con =
        (coniferShare[idx00] + (coniferShare[idx10] - coniferShare[idx00]) * tx) * (1 - tz) +
        (coniferShare[idx01] + (coniferShare[idx11] - coniferShare[idx01]) * tx) * tz;

      const k = j * nx + i;
      soilPh[k] = clamp01(grid.soilPh[k] - lit * con * 0.24);
      fertility[k] = clamp01(grid.fertility[k] + lit * (1 - con * 0.65) * 0.18);
    }
  }
  return { soilPh, fertility };
}

/**
 * Feedback from tree litter onto topsoil chemistry: conifer needle mats acidify topsoil
 * while broadleaf litter boosts humus fertility in the upper soil horizon.
 */
export function applyLitterEdaphics(
  grid: SubstrateGrid,
  litter: Float32Array,
  coniferShare: Float32Array,
  cnx: number,
  cnz: number,
): void {
  const { soilPh, fertility } = deriveLitterSoil(grid, litter, coniferShare, cnx, cnz);
  grid.soilPh.set(soilPh);
  grid.fertility.set(fertility);
}

/** Create GPU buffers and TSL samplers for a baked `SubstrateGrid`. */
export function createSubstrate(grid: SubstrateGrid): BiomeSubstrate {
  const { nx, nz, x0, z0, cell, width, depth } = grid;
  const n = nx * nz;

  const heightData = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    heightData[k * 4] = grid.heights[k];
    heightData[k * 4 + 1] = grid.normals[k * 3];
    heightData[k * 4 + 2] = grid.normals[k * 3 + 1];
    heightData[k * 4 + 3] = grid.normals[k * 3 + 2];
  }
  const heightAttr = new THREE.StorageBufferAttribute(heightData, 4);
  const posts = storage(heightAttr, "vec4", n).toReadOnly();

  const edaphicData = new Uint8Array(n * 4);
  const edaphicTex = new THREE.DataTexture(edaphicData, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
  edaphicTex.colorSpace = THREE.NoColorSpace;
  edaphicTex.magFilter = edaphicTex.minFilter = THREE.LinearFilter;
  edaphicTex.wrapS = edaphicTex.wrapT = THREE.ClampToEdgeWrapping;
  edaphicTex.generateMipmaps = false;

  // Filterable HalfFloat heightmap (`r = height m`, `gb = normal.xz`) so `trees` `world.ground` and `windShelter` cost 0 storage buffers.
  const halfData = new Uint16Array(n * 4);
  for (let k = 0; k < n; k++) {
    halfData[k * 4] = THREE.DataUtils.toHalfFloat(grid.heights[k]);
    halfData[k * 4 + 1] = THREE.DataUtils.toHalfFloat(grid.normals[k * 3]);
    halfData[k * 4 + 2] = THREE.DataUtils.toHalfFloat(grid.normals[k * 3 + 2]);
    halfData[k * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const heightTex = new THREE.DataTexture(halfData, nx, nz, THREE.RGBAFormat, THREE.HalfFloatType);
  heightTex.colorSpace = THREE.NoColorSpace;
  heightTex.magFilter = heightTex.minFilter = THREE.LinearFilter;
  heightTex.wrapS = heightTex.wrapT = THREE.ClampToEdgeWrapping;
  heightTex.generateMipmaps = false;
  heightTex.needsUpdate = true;

  // The current soil: the grid's own until an edit hands over new arrays. The texture and the CPU sampler
  // both read it, so they agree after any number of edits.
  let current: SubstrateGrid = grid;
  const refreshEdaphicTexture = (soilOverride?: LitterSoil) => {
    if (soilOverride) current = { ...grid, soilPh: soilOverride.soilPh, fertility: soilOverride.fertility };
    const ph = current.soilPh;
    const fert = current.fertility;
    for (let k = 0; k < n; k++) {
      edaphicData[k * 4] = Math.round(clamp01(grid.moisture[k]) * 255);
      edaphicData[k * 4 + 1] = Math.round(clamp01(ph[k]) * 255);
      edaphicData[k * 4 + 2] = Math.round(clamp01(fert[k]) * 255);
      edaphicData[k * 4 + 3] = Math.round(clamp01(grid.exposure[k]) * 255);
    }
    edaphicTex.needsUpdate = true;
  };
  refreshEdaphicTexture();

  const uOrigin = uniform(vec4(x0, z0, cell, 1 / Math.max(1e-4, width)));

  return {
    get grid() {
      return current;
    },
    bounds: { x0, z0, width, depth },
    edaphicTex,
    heightTex,
    sampleCpu(x: number, z: number) {
      return sampleSubstrateCpu(current, x, z);
    },
    sampleHeightTex(xz: Vec2) {
      const u = clamp(xz.x.sub(uOrigin.x).div(uOrigin.z).add(0.5).div(nx), float(0.5 / nx), float(1 - 0.5 / nx));
      const v = clamp(xz.y.sub(uOrigin.y).div(uOrigin.z).add(0.5).div(nz), float(0.5 / nz), float(1 - 0.5 / nz));
      return texture(heightTex, vec2(u, v)).level(float(0)).r;
    },
    sampleNormalXZTex(xz: Vec2) {
      const u = clamp(xz.x.sub(uOrigin.x).div(uOrigin.z).add(0.5).div(nx), float(0.5 / nx), float(1 - 0.5 / nx));
      const v = clamp(xz.y.sub(uOrigin.y).div(uOrigin.z).add(0.5).div(nz), float(0.5 / nz), float(1 - 0.5 / nz));
      return texture(heightTex, vec2(u, v)).level(float(0)).gb;
    },
    sample(xz: Vec2) {
      const p = clamp(xz.sub(vec2(uOrigin.x, uOrigin.y)).div(uOrigin.z), vec2(0), vec2(nx - 1.001, nz - 1.001));
      const pi = floor(p);
      const pf = fract(p);
      const i0 = int(pi.x);
      const j0 = int(pi.y);
      const i1 = int(min(pi.x.add(1), float(nx - 1)));
      const j1 = int(min(pi.y.add(1), float(nz - 1)));
      const a = posts.element(j0.mul(nx).add(i0));
      const b = posts.element(j0.mul(nx).add(i1));
      const c = posts.element(j1.mul(nx).add(i0));
      const d = posts.element(j1.mul(nx).add(i1));
      const h = mix(mix(a.x, b.x, pf.x), mix(c.x, d.x, pf.x), pf.y);
      const norm = mix(mix(vec3(a.y, a.z, a.w), vec3(b.y, b.z, b.w), pf.x), mix(vec3(c.y, c.z, c.w), vec3(d.y, d.z, d.w), pf.x), pf.y);
      return { height: h, normal: normalize(norm) };
    },
    sampleEdaphic(xz: Vec2) {
      const u = clamp(xz.x.sub(uOrigin.x).div(uOrigin.z).add(0.5).div(nx), float(0.5 / nx), float(1 - 0.5 / nx));
      const v = clamp(xz.y.sub(uOrigin.y).div(uOrigin.z).add(0.5).div(nz), float(0.5 / nz), float(1 - 0.5 / nz));
      const s = texture(edaphicTex, vec2(u, v)).level(float(0));
      return { moisture: s.r, soilPh: s.g, fertility: s.b, exposure: s.a };
    },
    refreshEdaphicTexture,
    dispose() {
      heightAttr.dispose();
      edaphicTex.dispose();
      heightTex.dispose();
    },
  };
}
