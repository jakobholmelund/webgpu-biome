// 3D Hemispherical Sky & Environment Grid (`SkyGrid`) for Cambium.
//
// Models 13-direction sky light propagation through foliage, neighboring trees,
// stand horizon enclosure, and spatial obstacles (`block`, `deflect`, `attract`).
// Pure typed arrays + Math (no `three` dependency).

import { type Slope, type Stand, standShare } from "../stand.ts";
import { type TreeSize } from "../tree.ts";

export interface EnvironmentObstacle {
  kind: "block" | "deflect" | "attract";
  shape: "sphere" | "box";
  center: readonly [number, number, number];
  /** Half-extents (for box) or `[radius, radius, radius]` (for sphere). */
  halfSize: readonly [number, number, number];
  strength?: number;
}

export interface SkyLightingSnapshot {
  nx: number;
  ny: number;
  nz: number;
  minX: number;
  minY: number;
  minZ: number;
  cell: number;
  maxDirtyJ: number;
  sigma: Float32Array;
  sky: Float32Array;
}

export interface CambiumLightVolume {
  /** RGBA8 2D tiled 3D volume atlas (`atlasWidth * atlasHeight * 4` bytes).
   * Top half (`v in [0, 0.5]`): 8x2 tiles of 32x32 XZ slices -> `[sunSW, sunNW, sunNE, sunSE]`.
   * Bottom half (`v in [0.5, 1.0]`): 8x2 tiles of 32x32 XZ slices -> `[skyAo, crownDepth, multiScatter, localDensity]`.
   */
  data: Uint8Array;
  atlasWidth: number;
  atlasHeight: number;
  nx: number;
  ny: number;
  nz: number;
  /** Tree-local minimum corner `[minX - originX, minY - originY, minZ - originZ]`. */
  min: readonly [number, number, number];
  /** World/local span `[spanX, spanY, spanZ]` in meters. */
  size: readonly [number, number, number];
}

export interface SkySample {
  /** Ambient unobstructed sky fraction `0..1`. */
  sky: number;
  /** Mean unobstructed light direction (unit vector). */
  dx: number;
  dy: number;
  dz: number;
}

/** Four canonical sun directions (SW, NW, NE, SE at ~40° elevation) used for directional `sunVis4`. */
export const CAMBIUM_SUN_CARDINALS: readonly (readonly [number, number, number])[] = [
  [0.58, 0.64, 0.50],
  [-0.50, 0.64, 0.58],
  [-0.58, 0.64, -0.50],
  [0.50, 0.64, -0.58],
];
const SUN_UNIT_DIRS: readonly [number, number, number][] = CAMBIUM_SUN_CARDINALS.map(([x, y, z]) => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, Math.max(0.1, y / l), z / l];
});

// 9 cosine-weighted sky directions: zenith, 4 at 36 deg, 4 at 66 deg (fast O(N) sweep).
const DEG = Math.PI / 180;
const SKY_DIRS: readonly [number, number, number, number][] = (() => {
  const dirs: [number, number, number, number][] = [[0, 1, 0, 0.12]];
  const rings: [number, number, number, number][] = [
    [36, 4, 0, 0.42],
    [66, 4, 0.5, 0.46],
  ];
  for (const [thetaDeg, count, phase, ringWeight] of rings) {
    const th = thetaDeg * DEG;
    const s = Math.sin(th);
    const c = Math.cos(th);
    const w = ringWeight / count;
    for (let i = 0; i < count; i++) {
      const phi = ((i + phase) / count) * Math.PI * 2;
      dirs.push([s * Math.cos(phi), c, s * Math.sin(phi), w]);
    }
  }
  return dirs;
})();
const SKY_SUM_WY = SKY_DIRS.reduce((s, d) => s + d[1] * d[3], 0);

/** A direction's height over the hill's own plane at which none of its share of the sky is seen, and from which all is. */
const HILL_HIDES = [-0.25, 0.4] as const;

/**
 * The sky over a slope: the hill stands in the low sky on its own side, so less light comes from there. The shares are
 * put back to a whole, as a tree's shape follows where its light comes from and not how much there is (`standShare`).
 */
function skyOver([x, z]: Slope): readonly [number, number, number, number][] {
  const tall = Math.hypot(1, x, z);
  const seen = SKY_DIRS.map(([dx, dy, dz, w]) => {
    const t = Math.min(1, Math.max(0, ((dy - x * dx - z * dz) / tall - HILL_HIDES[0]) / (HILL_HIDES[1] - HILL_HIDES[0])));
    return [dx, dy, dz, w * t * t * (3 - 2 * t)] as [number, number, number, number];
  });
  const whole = seen.reduce((s, d) => s + d[3], 0);
  return seen.map(([dx, dy, dz, w]) => [dx, dy, dz, w / whole]);
}

const COLONIZE_LEN = 13;
const COL_DX = new Float64Array(COLONIZE_LEN);
const COL_DY = new Float64Array(COLONIZE_LEN);
const COL_DZ = new Float64Array(COLONIZE_LEN);
(() => {
  let idx = 0;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const x = Math.cos(a);
    const y = 0.16;
    const z = Math.sin(a);
    const l = Math.sqrt(x * x + y * y + z * z);
    COL_DX[idx] = x / l;
    COL_DY[idx] = y / l;
    COL_DZ[idx] = z / l;
    idx++;
  }
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const x = Math.cos(a);
    const y = 0.68;
    const z = Math.sin(a);
    const l = Math.sqrt(x * x + y * y + z * z);
    COL_DX[idx] = x / l;
    COL_DY[idx] = y / l;
    COL_DZ[idx] = z / l;
    idx++;
  }
  COL_DX[idx] = 0;
  COL_DY[idx] = 1;
  COL_DZ[idx] = 0;
})();

export class SkyGrid {
  nx: number;
  ny: number;
  nz: number;
  minX: number;
  minY: number;
  minZ: number;
  cell: number;
  invCell: number;
  cellVolume: number;

  private capTotal: number;
  private capLayer: number;
  private capNx: number;
  private capNz: number;

  sigma: Float32Array;
  blocked: Uint8Array;
  sky: Float32Array;
  dirX: Float32Array;
  dirY: Float32Array;
  dirZ: Float32Array;

  private sliceA: Float32Array;
  private sliceB: Float32Array;
  private sigA: Float32Array;
  private sigB: Float32Array;
  private dirAccumX: Float32Array;
  private dirAccumY: Float32Array;
  private dirAccumZ: Float32Array;

  private i0s: Int32Array;
  private tis: Float32Array;
  private iIn: Uint8Array;
  private k0s: Int32Array;
  private tks: Float32Array;
  private kIn: Uint8Array;

  private obstacles: readonly EnvironmentObstacle[] = [];
  /** Shape queries for continuous clearance along proposed growth. */
  get obstacleShapes(): readonly EnvironmentObstacle[] { return this.obstacles; }
  hasObstacles = false;
  private maxDirtyJ = -1;
  private standCache: { key: string; share: Float32Array; ox: Float32Array; oz: Float32Array } | null = null;

  private shadowColTau = new Float32Array(0);
  private shadowLowTau = new Float32Array(0);
  private sunSweep4 = new Float32Array(0);
  private encDepth = new Float32Array(0);
  private volIx0 = new Int32Array(32);
  private volTx = new Float32Array(32);
  private volJy0 = new Int32Array(16);
  private volTy = new Float32Array(16);
  private volKz0 = new Int32Array(32);
  private volTz = new Float32Array(32);

  constructor(
    min: readonly [number, number, number],
    max: readonly [number, number, number],
    targetCell: number,
    maxVoxels = 7200,
  ) {
    let cell = Math.max(0.12, targetCell);
    const spanX = Math.max(1.5, max[0] - min[0]);
    const spanY = Math.max(1.5, max[1] - min[1]);
    const spanZ = Math.max(1.5, max[2] - min[2]);
    while ((Math.ceil(spanX / cell) + 2) * (Math.ceil(spanY / cell) + 2) * (Math.ceil(spanZ / cell) + 2) > maxVoxels) {
      cell *= 1.08;
    }
    this.cell = cell;
    this.invCell = 1 / cell;
    this.cellVolume = cell * cell * cell;
    this.nx = Math.max(4, Math.ceil(spanX / cell) + 2);
    this.ny = Math.max(4, Math.ceil(spanY / cell) + 2);
    this.nz = Math.max(4, Math.ceil(spanZ / cell) + 2);
    this.minX = min[0] - cell;
    this.minY = min[1];
    this.minZ = min[2] - cell;

    const total = this.nx * this.ny * this.nz;
    const layer = this.nx * this.nz;
    this.capTotal = total;
    this.capLayer = layer;
    this.capNx = this.nx;
    this.capNz = this.nz;
    this.sigma = new Float32Array(total);
    this.blocked = new Uint8Array(total);
    this.sky = new Float32Array(total).fill(1);
    this.dirX = new Float32Array(total);
    this.dirY = new Float32Array(total).fill(1);
    this.dirZ = new Float32Array(total);

    this.sliceA = new Float32Array(layer);
    this.sliceB = new Float32Array(layer);
    this.sigA = new Float32Array(layer);
    this.sigB = new Float32Array(layer);
    this.dirAccumX = new Float32Array(total);
    this.dirAccumY = new Float32Array(total);
    this.dirAccumZ = new Float32Array(total);

    this.i0s = new Int32Array(this.nx);
    this.tis = new Float32Array(this.nx);
    this.iIn = new Uint8Array(this.nx);
    this.k0s = new Int32Array(this.nz);
    this.tks = new Float32Array(this.nz);
    this.kIn = new Uint8Array(this.nz);
  }

  /** Reconfigure bounds and reuse underlying voxel buffers across single-tree runs. */
  reset(
    min: readonly [number, number, number],
    max: readonly [number, number, number],
    targetCell: number,
    maxVoxels = 7200,
  ): void {
    let cell = Math.max(0.12, targetCell);
    const spanX = Math.max(1.5, max[0] - min[0]);
    const spanY = Math.max(1.5, max[1] - min[1]);
    const spanZ = Math.max(1.5, max[2] - min[2]);
    while ((Math.ceil(spanX / cell) + 2) * (Math.ceil(spanY / cell) + 2) * (Math.ceil(spanZ / cell) + 2) > maxVoxels) {
      cell *= 1.08;
    }
    this.cell = cell;
    this.invCell = 1 / cell;
    this.cellVolume = cell * cell * cell;
    this.nx = Math.max(4, Math.ceil(spanX / cell) + 2);
    this.ny = Math.max(4, Math.ceil(spanY / cell) + 2);
    this.nz = Math.max(4, Math.ceil(spanZ / cell) + 2);
    this.minX = min[0] - cell;
    this.minY = min[1];
    this.minZ = min[2] - cell;
    this.obstacles = [];
    this.hasObstacles = false;
    this.maxDirtyJ = -1;
    this.standCache = null;

    const total = this.nx * this.ny * this.nz;
    const layer = this.nx * this.nz;
    if (total > this.capTotal) {
      this.capTotal = total;
      this.sigma = new Float32Array(total);
      this.blocked = new Uint8Array(total);
      this.sky = new Float32Array(total);
      this.dirX = new Float32Array(total);
      this.dirY = new Float32Array(total);
      this.dirZ = new Float32Array(total);
      this.dirAccumX = new Float32Array(total);
      this.dirAccumY = new Float32Array(total);
      this.dirAccumZ = new Float32Array(total);
    } else {
      this.sigma.fill(0, 0, total);
      this.blocked.fill(0, 0, total);
    }
    this.sky.fill(1, 0, total);
    this.dirX.fill(0, 0, total);
    this.dirY.fill(1, 0, total);
    this.dirZ.fill(0, 0, total);

    if (layer > this.capLayer) {
      this.capLayer = layer;
      this.sliceA = new Float32Array(layer);
      this.sliceB = new Float32Array(layer);
      this.sigA = new Float32Array(layer);
      this.sigB = new Float32Array(layer);
    }
    if (this.nx > this.capNx) {
      this.capNx = this.nx;
      this.i0s = new Int32Array(this.nx);
      this.tis = new Float32Array(this.nx);
      this.iIn = new Uint8Array(this.nx);
    }
    if (this.nz > this.capNz) {
      this.capNz = this.nz;
      this.k0s = new Int32Array(this.nz);
      this.tks = new Float32Array(this.nz);
      this.kIn = new Uint8Array(this.nz);
    }
  }

  /** Snapshot the baked scalar fields (`sigma`, `sky`, bounds) needed to run `bakeCanopyLightVolume` + `sampleSunSweep4Into` later. */
  captureLightingSnapshot(): SkyLightingSnapshot {
    const total = this.nx * this.ny * this.nz;
    return {
      nx: this.nx,
      ny: this.ny,
      nz: this.nz,
      minX: this.minX,
      minY: this.minY,
      minZ: this.minZ,
      cell: this.cell,
      maxDirtyJ: this.maxDirtyJ,
      sigma: this.sigma.slice(0, total),
      sky: this.sky.slice(0, total),
    };
  }

  /** Restore a `SkyLightingSnapshot` into this grid's reusable scratch buffers (bit-identical input to `bakeCanopyLightVolume`). */
  restoreLightingSnapshot(snap: SkyLightingSnapshot): void {
    this.nx = snap.nx;
    this.ny = snap.ny;
    this.nz = snap.nz;
    this.minX = snap.minX;
    this.minY = snap.minY;
    this.minZ = snap.minZ;
    this.cell = snap.cell;
    this.invCell = 1 / snap.cell;
    this.cellVolume = snap.cell * snap.cell * snap.cell;
    this.maxDirtyJ = snap.maxDirtyJ;
    this.standCache = null;
    this.obstacles = [];
    this.hasObstacles = false;
    const total = this.nx * this.ny * this.nz;
    const layer = this.nx * this.nz;
    if (total > this.capTotal) {
      this.capTotal = total;
      this.sigma = new Float32Array(total);
      this.blocked = new Uint8Array(total);
      this.sky = new Float32Array(total);
      this.dirX = new Float32Array(total);
      this.dirY = new Float32Array(total);
      this.dirZ = new Float32Array(total);
      this.dirAccumX = new Float32Array(total);
      this.dirAccumY = new Float32Array(total);
      this.dirAccumZ = new Float32Array(total);
    }
    if (layer > this.capLayer) {
      this.capLayer = layer;
      this.sliceA = new Float32Array(layer);
      this.sliceB = new Float32Array(layer);
      this.sigA = new Float32Array(layer);
      this.sigB = new Float32Array(layer);
    }
    if (this.nx > this.capNx) {
      this.capNx = this.nx;
      this.i0s = new Int32Array(this.nx);
      this.tis = new Float32Array(this.nx);
      this.iIn = new Uint8Array(this.nx);
    }
    if (this.nz > this.capNz) {
      this.capNz = this.nz;
      this.k0s = new Int32Array(this.nz);
      this.tks = new Float32Array(this.nz);
      this.kIn = new Uint8Array(this.nz);
    }
    this.sigma.set(snap.sigma);
    this.sky.set(snap.sky);
  }

  setObstacles(obstacles: readonly EnvironmentObstacle[]): void {
    this.obstacles = obstacles;
    this.hasObstacles = obstacles.length > 0;
    this.blocked.fill(0);
    if (obstacles.length === 0) return;
    const { nx, ny, nz, minX, minY, minZ, cell } = this;
    for (let j = 0; j < ny; j++) {
      const y = minY + (j + 0.5) * cell;
      for (let k = 0; k < nz; k++) {
        const z = minZ + (k + 0.5) * cell;
        for (let i = 0; i < nx; i++) {
          const x = minX + (i + 0.5) * cell;
          if (x * x + z * z < 0.45 * 0.45 && y < 2.2) continue;
          for (const ob of obstacles) {
            if (ob.kind !== "block") continue;
            if (isInsideObstacle(x, y, z, ob, 0)) {
              this.blocked[(j * nz + k) * nx + i] = 1;
              break;
            }
          }
        }
      }
    }
  }

  clear(): void {
    const total = this.nx * this.ny * this.nz;
    this.sigma.fill(0, 0, total);
    this.maxDirtyJ = -1;
    if (this.obstacles.length > 0) {
      for (let i = 0; i < total; i++) {
        if (this.blocked[i]) this.sigma[i] = 14;
      }
      this.maxDirtyJ = this.ny - 1;
    }
  }

  /** Splat one-sided leaf area (m^2) into the extinction field (G = 0.5 isotropic leaf projection). */
  splatLeaf(x: number, y: number, z: number, leafArea: number): void {
    const invCell = this.invCell;
    const fx = (x - this.minX) * invCell - 0.5;
    const fy = (y - this.minY) * invCell - 0.5;
    const fz = (z - this.minZ) * invCell - 0.5;
    const cx = Math.min(this.nx - 1, Math.max(0, fx));
    const cy = Math.min(this.ny - 1, Math.max(0, fy));
    const cz = Math.min(this.nz - 1, Math.max(0, fz));
    const i0 = Math.min(this.nx - 2, Math.floor(cx));
    const j0 = Math.min(this.ny - 2, Math.floor(cy));
    const k0 = Math.min(this.nz - 2, Math.floor(cz));
    if (j0 + 1 > this.maxDirtyJ) this.maxDirtyJ = j0 + 1;
    const tx = cx - i0;
    const ty = cy - j0;
    const tz = cz - k0;
    const omtx = 1 - tx;
    const omty = 1 - ty;
    const omtz = 1 - tz;
    const per = (0.5 * leafArea) / this.cellVolume;
    const { nx, nz, sigma } = this;
    const layer = nx * nz;
    const r00 = (j0 * nz + k0) * nx + i0;
    const r01 = r00 + nx;
    const r10 = r00 + layer;
    const r11 = r10 + nx;
    const p00 = per * omty * omtz;
    const p01 = per * omty * tz;
    const p10 = per * ty * omtz;
    const p11 = per * ty * tz;
    sigma[r00] += p00 * omtx;
    sigma[r00 + 1] += p00 * tx;
    sigma[r01] += p01 * omtx;
    sigma[r01 + 1] += p01 * tx;
    sigma[r10] += p10 * omtx;
    sigma[r10 + 1] += p10 * tx;
    sigma[r11] += p11 * omtx;
    sigma[r11 + 1] += p11 * tx;
  }

  /** Splat small woody branch shadow so shaded interior limbs don't stay falsely bright. */
  splatWood(x: number, y: number, z: number, radius: number, length: number): void {
    const shadowArea = 0.5 * Math.PI * radius * length;
    if (shadowArea > 1e-4) this.splatLeaf(x, y, z, shadowArea);
  }

  /** Sweep hemispherical sky directions top-down to compute ambient sky fraction and phototropic vector. */
  bake(stand?: Stand, standSize?: TreeSize, slope?: Slope): void {
    const { nx, ny, nz, cell, sigma, sky, dirAccumX, dirAccumY, dirAccumZ } = this;
    const layer = nx * nz;
    const total = nx * ny * nz;
    const topJ = Math.min(ny - 1, this.maxDirtyJ);
    const activeLen = (topJ + 1) * layer;

    if (activeLen > 0) {
      sky.fill(0, 0, activeLen);
      dirAccumX.fill(0, 0, activeLen);
      dirAccumY.fill(0, 0, activeLen);
      dirAccumZ.fill(0, 0, activeLen);
    }
    const useStand = Boolean(stand && standSize && (stand.enclosure > 0.02 || stand.lopsided > 0.02));
    const dirs = slope ? skyOver(slope) : SKY_DIRS;
    if (activeLen < total) {
      sky.fill(1, activeLen, total);
      if (useStand || slope) {
        const mean = (axis: number) => dirs.reduce((s, d) => s + d[axis] * d[3], 0);
        dirAccumX.fill(slope ? mean(0) : 0, activeLen, total);
        dirAccumY.fill(slope ? mean(1) : SKY_SUM_WY, activeLen, total);
        dirAccumZ.fill(slope ? mean(2) : 0, activeLen, total);
      }
    }

    const { i0s, tis, iIn, k0s, tks, kIn } = this;
    const place = (f: number, n: number, at: Int32Array, t: Float32Array, inside: Uint8Array, q: number) => {
      inside[q] = f < -0.5 || f > n - 0.5 ? 0 : 1;
      const c = Math.min(n - 1, Math.max(0, f));
      at[q] = Math.min(n - 2, Math.floor(c));
      t[q] = c - at[q];
    };

    let above = this.sliceA;
    let here = this.sliceB;
    let sigAbove = this.sigA;
    let sigHere = this.sigB;

    if (topJ >= 0) {
      for (const [dx, dy, dz, w] of dirs) {
        const run = cell / dy;
        const halfRun = 0.5 * run;
        const si = dx * run * this.invCell;
        const sk = dz * run * this.invCell;
        const wdx = w * dx;
        const wdy = w * dy;
        const wdz = w * dz;
        for (let i = 0; i < nx; i++) place(i + si, nx, i0s, tis, iIn, i);
        for (let k = 0; k < nz; k++) place(k + sk, nz, k0s, tks, kIn, k);

        if (topJ < ny - 1) {
          above.fill(0);
          sigAbove.fill(0);
        }

        for (let j = topJ; j >= 0; j--) {
          const jOff = j * layer;
          if (j === ny - 1) {
            const topScale = run * 0.45;
            for (let q = 0; q < layer; q++) {
              const s = sigma[jOff + q];
              sigHere[q] = s;
              const h = s * topScale;
              here[q] = h;
              const idx = jOff + q;
              if (h <= 1e-6) {
                sky[idx] += w;
                dirAccumX[idx] += wdx;
                dirAccumY[idx] += wdy;
                dirAccumZ[idx] += wdz;
              } else if (h < 12) {
                const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
                const eh2 = eh * eh;
                const trans = w / (eh2 * eh2);
                sky[idx] += trans;
                dirAccumX[idx] += trans * dx;
                dirAccumY[idx] += trans * dy;
                dirAccumZ[idx] += trans * dz;
              }
            }
          } else if (dx === 0 && dz === 0) {
            for (let q = 0; q < layer; q++) {
              const s = sigma[jOff + q];
              sigHere[q] = s;
              const h = above[q] + (s + sigAbove[q]) * halfRun;
              here[q] = h;
              const idx = jOff + q;
              if (h <= 1e-6) {
                sky[idx] += w;
                dirAccumY[idx] += wdy;
              } else if (h < 12) {
                const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
                const eh2 = eh * eh;
                const trans = w / (eh2 * eh2);
                sky[idx] += trans;
                dirAccumY[idx] += trans * dy;
              }
            }
          } else {
            for (let k = 0; k < nz; k++) {
              const row = k * nx;
              if (!kIn[k]) {
                for (let i = 0; i < nx; i++) {
                  const q = row + i;
                  const s = sigma[jOff + q];
                  sigHere[q] = s;
                  const h = s * halfRun;
                  here[q] = h;
                  const idx = jOff + q;
                  if (h <= 1e-6) {
                    sky[idx] += w;
                    dirAccumX[idx] += wdx;
                    dirAccumY[idx] += wdy;
                    dirAccumZ[idx] += wdz;
                  } else if (h < 12) {
                    const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
                    const eh2 = eh * eh;
                    const trans = w / (eh2 * eh2);
                    sky[idx] += trans;
                    dirAccumX[idx] += trans * dx;
                    dirAccumY[idx] += trans * dy;
                    dirAccumZ[idx] += trans * dz;
                  }
                }
                continue;
              }
              const r0 = k0s[k] * nx;
              const r1 = r0 + nx;
              const tk = tks[k];
              const omtk = 1 - tk;
              for (let i = 0; i < nx; i++) {
                const q = row + i;
                const s = sigma[jOff + q];
                sigHere[q] = s;
                let h: number;
                if (!iIn[i]) {
                  h = s * halfRun;
                } else {
                  const i0 = i0s[i];
                  const o0 = r0 + i0;
                  const o1 = r1 + i0;
                  const ti = tis[i];
                  const omti = 1 - ti;
                  const ab = (above[o0] * omti + above[o0 + 1] * ti) * omtk + (above[o1] * omti + above[o1 + 1] * ti) * tk;
                  const sg = (sigAbove[o0] * omti + sigAbove[o0 + 1] * ti) * omtk + (sigAbove[o1] * omti + sigAbove[o1 + 1] * ti) * tk;
                  h = ab + (s + sg) * halfRun;
                }
                here[q] = h;
                const idx = jOff + q;
                if (h <= 1e-6) {
                  sky[idx] += w;
                  dirAccumX[idx] += wdx;
                  dirAccumY[idx] += wdy;
                  dirAccumZ[idx] += wdz;
                } else if (h < 12) {
                  const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
                  const eh2 = eh * eh;
                  const trans = w / (eh2 * eh2);
                  sky[idx] += trans;
                  dirAccumX[idx] += trans * dx;
                  dirAccumY[idx] += trans * dy;
                  dirAccumZ[idx] += trans * dz;
                }
              }
            }
          }
          [above, here] = [here, above];
          [sigAbove, sigHere] = [sigHere, sigAbove];
        }
      }
    }

    // Optional stand-level horizon occlusion (cached per grid+stand).
    if (useStand && stand && standSize) {
      const key = `${stand.enclosure.toFixed(3)},${stand.lopsided.toFixed(3)},${stand.openX.toFixed(3)},${stand.openZ.toFixed(3)},${stand.canopy.toFixed(3)},${stand.gap.toFixed(3)},${standSize.height.toFixed(2)},${standSize.crownRadius.toFixed(2)},${standSize.crownBase.toFixed(2)}${slope ? `,${slope[0].toFixed(3)},${slope[1].toFixed(3)}` : ""}`;
      if (!this.standCache || this.standCache.key !== key) {
        const share = new Float32Array(this.sky.length);
        const ox = new Float32Array(this.sky.length);
        const oz = new Float32Array(this.sky.length);
        const shell = Math.max(0.4, 0.35 * standSize.crownRadius);
        for (let j = 0; j < ny; j++) {
          const y = this.minY + (j + 0.5) * cell;
          for (let k = 0; k < nz; k++) {
            const z = this.minZ + (k + 0.5) * cell;
            for (let i = 0; i < nx; i++) {
              const x = this.minX + (i + 0.5) * cell;
              const idx = (j * nz + k) * nx + i;
              share[idx] = standShare(stand, standSize, 0.65, shell, x, y, z, slope);
              ox[idx] = stand.openX * stand.lopsided * 0.48;
              oz[idx] = stand.openZ * stand.lopsided * 0.48;
            }
          }
        }
        this.standCache = { key, share, ox, oz };
      }
      const sc = this.standCache;
      for (let i = 0; i < this.sky.length; i++) {
        this.sky[i] *= sc.share[i];
        this.dirAccumX[i] += sc.ox[i];
        this.dirAccumZ[i] += sc.oz[i];
      }
    }

    const normEnd = useStand || slope ? total : activeLen;
    for (let i = 0; i < normEnd; i++) {
      const ax = this.dirAccumX[i];
      const ay = this.dirAccumY[i];
      const az = this.dirAccumZ[i];
      const l = Math.sqrt(ax * ax + ay * ay + az * az);
      if (l > 1e-6) {
        const inv = 1 / l;
        this.dirX[i] = ax * inv;
        this.dirY[i] = ay * inv;
        this.dirZ[i] = az * inv;
      } else {
        this.dirX[i] = 0;
        this.dirY[i] = 1;
        this.dirZ[i] = 0;
      }
    }
  }

  sample(x: number, y: number, z: number): SkySample {
    const cx = Math.min(this.nx - 1, Math.max(0, (x - this.minX) / this.cell - 0.5));
    const cy = Math.min(this.ny - 1, Math.max(0, (y - this.minY) / this.cell - 0.5));
    const cz = Math.min(this.nz - 1, Math.max(0, (z - this.minZ) / this.cell - 0.5));
    const i0 = Math.min(this.nx - 2, Math.floor(cx));
    const j0 = Math.min(this.ny - 2, Math.floor(cy));
    const k0 = Math.min(this.nz - 2, Math.floor(cz));
    const tx = cx - i0;
    const ty = cy - j0;
    const tz = cz - k0;
    const omtx = 1 - tx;
    const omty = 1 - ty;
    const omtz = 1 - tz;
    const w000 = omty * omtz * omtx;
    const w001 = omty * omtz * tx;
    const w010 = omty * tz * omtx;
    const w011 = omty * tz * tx;
    const w100 = ty * omtz * omtx;
    const w101 = ty * omtz * tx;
    const w110 = ty * tz * omtx;
    const w111 = ty * tz * tx;

    const { nx, nz, sky: skyArr, dirX, dirY, dirZ } = this;
    const r00 = (j0 * nz + k0) * nx + i0;
    const r01 = r00 + nx;
    const r10 = r00 + nx * nz;
    const r11 = r10 + nx;

    const sky =
      skyArr[r00] * w000 + skyArr[r00 + 1] * w001 +
      skyArr[r01] * w010 + skyArr[r01 + 1] * w011 +
      skyArr[r10] * w100 + skyArr[r10 + 1] * w101 +
      skyArr[r11] * w110 + skyArr[r11 + 1] * w111;
    let dx =
      dirX[r00] * w000 + dirX[r00 + 1] * w001 +
      dirX[r01] * w010 + dirX[r01 + 1] * w011 +
      dirX[r10] * w100 + dirX[r10 + 1] * w101 +
      dirX[r11] * w110 + dirX[r11 + 1] * w111;
    let dy =
      dirY[r00] * w000 + dirY[r00 + 1] * w001 +
      dirY[r01] * w010 + dirY[r01 + 1] * w011 +
      dirY[r10] * w100 + dirY[r10 + 1] * w101 +
      dirY[r11] * w110 + dirY[r11 + 1] * w111;
    let dz =
      dirZ[r00] * w000 + dirZ[r00 + 1] * w001 +
      dirZ[r01] * w010 + dirZ[r01 + 1] * w011 +
      dirZ[r10] * w100 + dirZ[r10 + 1] * w101 +
      dirZ[r11] * w110 + dirZ[r11 + 1] * w111;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len > 1e-6) {
      dx /= len;
      dy /= len;
      dz /= len;
    } else {
      dx = 0;
      dy = 1;
      dz = 0;
    }
    return { sky, dx, dy, dz };
  }

  /** Scalar-only trilinear lookup of sky fraction `0..1` at `(x, y, z)`. */
  sampleSky(x: number, y: number, z: number): number {
    const invCell = this.invCell;
    const cx = Math.min(this.nx - 1, Math.max(0, (x - this.minX) * invCell - 0.5));
    const cy = Math.min(this.ny - 1, Math.max(0, (y - this.minY) * invCell - 0.5));
    const cz = Math.min(this.nz - 1, Math.max(0, (z - this.minZ) * invCell - 0.5));
    const i0 = Math.min(this.nx - 2, Math.floor(cx));
    const j0 = Math.min(this.ny - 2, Math.floor(cy));
    const k0 = Math.min(this.nz - 2, Math.floor(cz));
    const tx = cx - i0;
    const ty = cy - j0;
    const tz = cz - k0;
    const omt = 1 - tx;
    const { nx, nz, sky: skyArr } = this;
    const r00 = (j0 * nz + k0) * nx + i0;
    const r01 = r00 + nx;
    const r10 = r00 + nz * nx;
    const r11 = r10 + nx;
    const s0 = (skyArr[r00] * omt + skyArr[r00 + 1] * tx) * (1 - tz) + (skyArr[r01] * omt + skyArr[r01 + 1] * tx) * tz;
    const s1 = (skyArr[r10] * omt + skyArr[r10 + 1] * tx) * (1 - tz) + (skyArr[r11] * omt + skyArr[r11 + 1] * tx) * tz;
    return s0 * (1 - ty) + s1 * ty;
  }

  /** Allocation-free variant of `sample` writing `[sky, dx, dy, dz]` into `out`. */
  sampleInto(x: number, y: number, z: number, out: Float64Array): void {
    const invCell = this.invCell;
    const cx = Math.min(this.nx - 1, Math.max(0, (x - this.minX) * invCell - 0.5));
    const cy = Math.min(this.ny - 1, Math.max(0, (y - this.minY) * invCell - 0.5));
    const cz = Math.min(this.nz - 1, Math.max(0, (z - this.minZ) * invCell - 0.5));
    const i0 = Math.min(this.nx - 2, Math.floor(cx));
    const j0 = Math.min(this.ny - 2, Math.floor(cy));
    const k0 = Math.min(this.nz - 2, Math.floor(cz));
    const tx = cx - i0;
    const ty = cy - j0;
    const tz = cz - k0;
    const omtx = 1 - tx;
    const omty = 1 - ty;
    const omtz = 1 - tz;
    const w000 = omty * omtz * omtx;
    const w001 = omty * omtz * tx;
    const w010 = omty * tz * omtx;
    const w011 = omty * tz * tx;
    const w100 = ty * omtz * omtx;
    const w101 = ty * omtz * tx;
    const w110 = ty * tz * omtx;
    const w111 = ty * tz * tx;

    const { nx, nz, sky: skyArr, dirX, dirY, dirZ } = this;
    const r00 = (j0 * nz + k0) * nx + i0;
    const r01 = r00 + nx;
    const r10 = r00 + nx * nz;
    const r11 = r10 + nx;

    const sky =
      skyArr[r00] * w000 + skyArr[r00 + 1] * w001 +
      skyArr[r01] * w010 + skyArr[r01 + 1] * w011 +
      skyArr[r10] * w100 + skyArr[r10 + 1] * w101 +
      skyArr[r11] * w110 + skyArr[r11 + 1] * w111;
    const dx =
      dirX[r00] * w000 + dirX[r00 + 1] * w001 +
      dirX[r01] * w010 + dirX[r01 + 1] * w011 +
      dirX[r10] * w100 + dirX[r10 + 1] * w101 +
      dirX[r11] * w110 + dirX[r11 + 1] * w111;
    const dy =
      dirY[r00] * w000 + dirY[r00 + 1] * w001 +
      dirY[r01] * w010 + dirY[r01 + 1] * w011 +
      dirY[r10] * w100 + dirY[r10 + 1] * w101 +
      dirY[r11] * w110 + dirY[r11 + 1] * w111;
    const dz =
      dirZ[r00] * w000 + dirZ[r00 + 1] * w001 +
      dirZ[r01] * w010 + dirZ[r01 + 1] * w011 +
      dirZ[r10] * w100 + dirZ[r10 + 1] * w101 +
      dirZ[r11] * w110 + dirZ[r11 + 1] * w111;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    out[0] = sky;
    if (len > 1e-6) {
      const inv = 1 / len;
      out[1] = dx * inv;
      out[2] = dy * inv;
      out[3] = dz * inv;
    } else {
      out[1] = 0;
      out[2] = 1;
      out[3] = 0;
    }
  }

  /**
   * 3D Space Colonization probe: finds adjacent open high-`sky`, low-`sigma` crown gaps around `(x, y, z)`
   * so mid-limb lateral buds and Order 1-4 shoots fill empty sky wedges instead of clustering in isolated balls.
   */
  sampleColonization(
    x: number,
    y: number,
    z: number,
    reachM: number,
  ): { dx: number; dy: number; dz: number; pull: number } {
    const buf = new Float64Array(4);
    this.sampleColonizationInto(x, y, z, reachM, buf);
    return { dx: buf[0], dy: buf[1], dz: buf[2], pull: buf[3] };
  }

  /** Allocation-free 3D Space Colonization probe writing `[dx, dy, dz, pull]` into `out`. */
  sampleColonizationInto(x: number, y: number, z: number, reachM: number, out: Float64Array): void {
    const { nx, ny, nz, minX, minY, minZ, cell, invCell, sigma, sky } = this;
    const layer = nx * nz;
    const rFar = Math.min(4.2, Math.max(cell * 1.4, reachM));
    const rFarC = rFar * invCell;
    const rMidC = rFarC * 0.56;
    const fx0 = (x - minX) * invCell;
    const fy0 = (y - minY) * invCell;
    const fz0 = (z - minZ) * invCell;
    const fyFloor = 0.6 * invCell;

    let ax = 0;
    let ay = 0;
    let az = 0;
    let sumAttr = 0;

    for (let k = 0; k < COLONIZE_LEN; k++) {
      const d0 = COL_DX[k];
      const d1 = COL_DY[k];
      const d2 = COL_DZ[k];
      const fyM = fy0 + d1 * rMidC;
      if (fyM <= fyFloor) continue;
      const ixM = Math.floor(fx0 + d0 * rMidC);
      const iyM = Math.floor(fyM);
      const izM = Math.floor(fz0 + d2 * rMidC);
      if ((ixM >>> 0) >= nx || (iyM >>> 0) >= ny || (izM >>> 0) >= nz) continue;
      const idxM = iyM * layer + izM * nx + ixM;
      const sigM = sigma[idxM];
      const wMid = sky[idxM] / (1 + 2.8 * sigM + 2.8 * sigM * sigM);

      let wFar = wMid * 0.55;
      const fyF = fy0 + d1 * rFarC;
      if (fyF > fyFloor) {
        const ixF = Math.floor(fx0 + d0 * rFarC);
        const iyF = Math.floor(fyF);
        const izF = Math.floor(fz0 + d2 * rFarC);
        if ((ixF >>> 0) < nx && (izF >>> 0) < nz) {
          if (iyF >= ny) {
            wFar = 1.0;
          } else if (iyF >= 0) {
            const idxF = iyF * layer + izF * nx + ixF;
            const sigF = sigma[idxF];
            wFar = sky[idxF] / (1 + 2.8 * sigF + 2.8 * sigF * sigF);
          }
        }
      }

      const los = 0.25 + 0.75 * Math.min(1, wMid * 2.0);
      const w = 0.42 * wMid + 0.58 * wFar * los;
      if (w <= 0.08) continue;
      ax += d0 * w;
      ay += d1 * w;
      az += d2 * w;
      sumAttr += w;
    }

    const len = Math.sqrt(ax * ax + ay * ay + az * az);
    out[3] = Math.min(1, Math.max(0, sumAttr / 3.8));
    if (len > 1e-6) {
      const inv = 1 / len;
      out[0] = ax * inv;
      out[1] = ay * inv;
      out[2] = az * inv;
    } else {
      out[0] = 0;
      out[1] = 1;
      out[2] = 0;
    }
  }

  /**
   * Computes lateral negative extinction gradient (`-nabla sigma`) for far-red (`R:FR`) shade-avoidance
   * and neighbor-shoot repulsion. Writes `[rx, ry, rz, strength]` into `out`.
   */
  sampleRepulsionInto(x: number, y: number, z: number, out: Float64Array): void {
    const { nx, ny, nz, minX, minY, minZ, cell, sigma } = this;
    const invCell = 1 / cell;
    const ix = Math.max(1, Math.min(nx - 2, Math.floor((x - minX) * invCell)));
    const iy = Math.max(1, Math.min(ny - 2, Math.floor((y - minY) * invCell)));
    const iz = Math.max(1, Math.min(nz - 2, Math.floor((z - minZ) * invCell)));
    const layer = nx * nz;
    const idx = iy * layer + iz * nx + ix;
    const sigC = sigma[idx];
    if (sigC <= 0.28) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return;
    }

    // Move down the voxel extinction gradient toward open neighbor gaps (primarily lateral R:FR escape)
    const gx = sigma[idx - 1] - sigma[idx + 1];
    const gy = (sigma[idx - layer] - sigma[idx + layer]) * 0.34;
    const gz = sigma[idx - nx] - sigma[idx + nx];
    const gLen = Math.sqrt(gx * gx + gy * gy + gz * gz);
    const crowd = Math.min(1, Math.max(0, (sigC - 0.28) / 1.25));
    out[3] = crowd * Math.min(1, gLen * 1.45 + sigC * 0.25);
    if (gLen > 1e-6) {
      const inv = 1 / gLen;
      out[0] = gx * inv;
      out[1] = gy * inv;
      out[2] = gz * inv;
    } else {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
    }
  }

  /** Fast trilinear lookup of canopy extinction density `sigma` at world `(x, y, z)`. */
  sampleSigma(x: number, y: number, z: number): number {
    const cx = (x - this.minX) / this.cell - 0.5;
    const cy = (y - this.minY) / this.cell - 0.5;
    const cz = (z - this.minZ) / this.cell - 0.5;
    if (cx < -0.5 || cy < -0.5 || cz < -0.5 || cx > this.nx - 0.5 || cy > this.ny - 0.5 || cz > this.nz - 0.5) {
      return 0;
    }
    const cxc = Math.min(this.nx - 1, Math.max(0, cx));
    const cyc = Math.min(this.ny - 1, Math.max(0, cy));
    const czc = Math.min(this.nz - 1, Math.max(0, cz));
    const i0 = Math.min(this.nx - 2, Math.floor(cxc));
    const j0 = Math.min(this.ny - 2, Math.floor(cyc));
    const k0 = Math.min(this.nz - 2, Math.floor(czc));
    const tx = cxc - i0;
    const ty = cyc - j0;
    const tz = czc - k0;

    let sig = 0;
    const { nx, nz } = this;
    for (let dj = 0; dj < 2; dj++) {
      const wy = dj ? ty : 1 - ty;
      const baseJ = (j0 + dj) * nz;
      for (let dk = 0; dk < 2; dk++) {
        const wyz = wy * (dk ? tz : 1 - tz);
        const row = (baseJ + k0 + dk) * nx + i0;
        sig += (this.sigma[row] * (1 - tx) + this.sigma[row + 1] * tx) * wyz;
      }
    }
    return sig;
  }

  /** Directional Beer-Lambert transmittance `0..1` along a unit ray `sunDir` from `(x, y, z)`. */
  sampleSun(x: number, y: number, z: number, sunDir: readonly [number, number, number]): number {
    const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
    return this.sampleSunUnit(x, y, z, sunDir[0] / len, Math.max(0.1, sunDir[1] / len), sunDir[2] / len);
  }

  private sampleSunUnit(x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    const invCell = 1 / this.cell;
    const step = this.cell * 1.12;
    const maxX = this.minX + this.nx * this.cell;
    const activeMaxY = Math.min(this.minY + this.ny * this.cell, this.minY + (this.maxDirtyJ + 1) * this.cell);
    const maxZ = this.minZ + this.nz * this.cell;
    const { nx, ny, nz, sigma, minX, minY, minZ } = this;

    let tau = 0;
    let rx = x + dx * step * 0.6;
    let ry = y + dy * step * 0.6;
    let rz = z + dz * step * 0.6;
    if (ry > activeMaxY) return 1;
    const maxSteps = Math.ceil((activeMaxY - ry) / (dy * step)) + 2;
    const kMul = step * 1.12;

    for (let s = 0; s < maxSteps; s++) {
      if (ry > activeMaxY || rx < minX || rx > maxX || rz < minZ || rz > maxZ) break;
      const ix = Math.floor((rx - minX) * invCell);
      const iy = Math.floor((ry - minY) * invCell);
      const iz = Math.floor((rz - minZ) * invCell);
      if (ix >= 0 && ix < nx && iy >= 0 && iy < ny && iz >= 0 && iz < nz) {
        tau += sigma[(iy * nz + iz) * nx + ix] * kMul;
        if (tau > 5.5) return 0.004;
      }
      rx += dx * step;
      ry += dy * step;
      rz += dz * step;
    }
    const eh = 1 + tau * (0.25 + tau * (0.03125 + tau * 0.002604));
    const eh2 = eh * eh;
    return 1 / (eh2 * eh2);
  }

  /** Four-azimuth solar transmittance vector aligned with `CAMBIUM_SUN_CARDINALS`. */
  sampleSun4(x: number, y: number, z: number): [number, number, number, number] {
    return [
      this.sampleSunUnit(x, y, z, SUN_UNIT_DIRS[0][0], SUN_UNIT_DIRS[0][1], SUN_UNIT_DIRS[0][2]),
      this.sampleSunUnit(x, y, z, SUN_UNIT_DIRS[1][0], SUN_UNIT_DIRS[1][1], SUN_UNIT_DIRS[1][2]),
      this.sampleSunUnit(x, y, z, SUN_UNIT_DIRS[2][0], SUN_UNIT_DIRS[2][1], SUN_UNIT_DIRS[2][2]),
      this.sampleSunUnit(x, y, z, SUN_UNIT_DIRS[3][0], SUN_UNIT_DIRS[3][1], SUN_UNIT_DIRS[3][2]),
    ];
  }

  /** Allocation-free write of 4-azimuth `sunVis4` directly into `out[offset..offset+3]`. */
  sampleSun4Into(x: number, y: number, z: number, out: Float32Array, offset: number): void {
    const invCell = this.invCell;
    const stepC = 1.42;
    const { nx, ny, nz, sigma, minX, minY, minZ } = this;
    const activeTopJ = Math.min(ny - 1, this.maxDirtyJ);
    const fyMax = Math.min(ny, activeTopJ + 1);
    const kMul = this.cell * stepC * 1.12;
    const layer = nx * nz;
    const fx0 = (x - minX) * invCell;
    const fy0 = (y - minY) * invCell;
    const fz0 = (z - minZ) * invCell;
    if (fy0 + SUN_UNIT_DIRS[0][1] * stepC * 0.6 > fyMax) {
      out[offset] = 1;
      out[offset + 1] = 1;
      out[offset + 2] = 1;
      out[offset + 3] = 1;
      return;
    }
    for (let u = 0; u < 4; u++) {
      const sd = SUN_UNIT_DIRS[u];
      const dx = sd[0] * stepC;
      const dy = sd[1] * stepC;
      const dz = sd[2] * stepC;
      let tau = 0;
      let rx = fx0 + dx * 0.6;
      let ry = fy0 + dy * 0.6;
      let rz = fz0 + dz * 0.6;
      const maxSteps = Math.ceil((fyMax - ry) / dy) + 2;
      let blocked = false;
      for (let s = 0; s < maxSteps; s++) {
        if (ry > fyMax || rx < 0 || rx >= nx || rz < 0 || rz >= nz) break;
        const ix = Math.floor(rx);
        const iy = Math.floor(ry);
        const iz = Math.floor(rz);
        if ((ix >>> 0) < nx && (iy >>> 0) < ny && (iz >>> 0) < nz) {
          tau += sigma[iy * layer + iz * nx + ix] * kMul;
          if (tau > 5.5) {
            out[offset + u] = 0.004;
            blocked = true;
            break;
          }
        }
        rx += dx;
        ry += dy;
        rz += dz;
      }
      if (!blocked) {
        const eh = 1 + tau * (0.25 + tau * (0.03125 + tau * 0.002604));
        const eh2 = eh * eh;
        out[offset + u] = 1 / (eh2 * eh2);
      }
    }
  }

  /**
   * Bake an `RGBA8` ground contact + canopy shadow disc texture centered at `(centerX, centerZ)` spanning `[-radiusM, radiusM]`.
   * `.r` = unshifted overhead canopy opacity, `.g` = root-collar & low-crown contact umbra,
   * `.a` = combined sun-projected shadow + contact occlusion (`0` = full sun, `255` = deep umbra).
   */
  bakeCanopyShadowMap(
    radiusM: number,
    size = 128,
    sunDir: readonly [number, number, number] = [0.58, 0.64, 0.50],
    centerX = 0,
    centerZ = 0,
  ): Uint8Array {
    const out = new Uint8Array(size * size * 4);
    const { nx, ny, nz, cell, sigma, minX, minY, minZ } = this;
    const inv = 1 / Math.max(1, size - 1);
    const rOuter = radiusM * 0.92;
    const invCell = 1 / cell;

    // Precompute O(N) 2D vertical optical depth columns (total canopy + low skirt)
    const layer = nx * nz;
    if (this.shadowColTau.length < layer) {
      this.shadowColTau = new Float32Array(layer);
      this.shadowLowTau = new Float32Array(layer);
    }
    const colTau = this.shadowColTau;
    const lowTau = this.shadowLowTau;
    colTau.fill(0, 0, layer);
    lowTau.fill(0, 0, layer);
    const lowMaxJ = Math.min(ny - 1, Math.floor(3.2 * invCell));
    let weightedY = 0;
    let totalSig = 0;
    const topActive = Math.min(ny - 1, Math.max(0, this.maxDirtyJ));
    for (let jy = 0; jy <= topActive; jy++) {
      const yCell = minY + (jy + 0.5) * cell;
      const jOff = jy * nx * nz;
      const isLow = jy <= lowMaxJ;
      for (let q = 0; q < nx * nz; q++) {
        const sig = sigma[jOff + q];
        if (sig <= 1e-5) continue;
        const dt = sig * cell;
        colTau[q] += dt;
        if (isLow) lowTau[q] += dt;
        weightedY += yCell * sig;
        totalSig += sig;
      }
    }

    const sampleCol = (arr: Float32Array, wx: number, wz: number): number => {
      const fx = (wx - minX) * invCell - 0.5;
      const fz = (wz - minZ) * invCell - 0.5;
      if (fx < -0.5 || fz < -0.5 || fx > nx - 0.5 || fz > nz - 0.5) return 0;
      const cx = Math.min(nx - 1, Math.max(0, fx));
      const cz = Math.min(nz - 1, Math.max(0, fz));
      const i0 = Math.min(nx - 2, Math.floor(cx));
      const k0 = Math.min(nz - 2, Math.floor(cz));
      const tx = cx - i0;
      const tz = cz - k0;
      const r0 = k0 * nx + i0;
      const r1 = r0 + nx;
      return (arr[r0] * (1 - tx) + arr[r0 + 1] * tx) * (1 - tz) + (arr[r1] * (1 - tx) + arr[r1 + 1] * tx) * tz;
    };

    const sLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
    const sDy = Math.max(0.28, sunDir[1] / sLen);
    const hMean = totalSig > 1e-4 ? Math.max(1.5, weightedY / totalSig - minY) : 5.0;
    const shiftX = ((sunDir[0] / sLen) / sDy) * hMean * 0.72;
    const shiftZ = ((sunDir[2] / sLen) / sDy) * hMean * 0.72;

    for (let j = 0; j < size; j++) {
      const dz = (j * inv * 2 - 1) * radiusM;
      for (let i = 0; i < size; i++) {
        const dx = (i * inv * 2 - 1) * radiusM;
        const dist = Math.sqrt(dx * dx + dz * dz);
        let overheadOcc = 0;
        let contactAo = 0;
        let projOcc = 0;
        if (dist < rOuter) {
          const u = Math.max(0, 1 - dist / rOuter);
          const radialFade = u * u * (3 - 2 * u);
          const wx = centerX + dx;
          const wz = centerZ + dz;
          const tauOv = sampleCol(colTau, wx, wz);
          const tauLow = sampleCol(lowTau, wx, wz);
          const tauShift = sampleCol(colTau, wx + shiftX, wz + shiftZ);
          overheadOcc = tauOv > 1e-5 ? Math.min(1, (1 - Math.exp(-tauOv * 0.92)) * radialFade) : 0;
          const collar = dist < 4.5 ? Math.exp(-Math.max(0, dist - 0.14) * 1.25) * 0.58 : 0;
          const lowExp = tauLow > 1e-5 ? (1 - Math.exp(-tauLow * 0.70)) * 0.35 : 0;
          contactAo = Math.min(1, (collar + lowExp) * radialFade);
          const crownProj = tauShift > 1e-5 ? 1 - Math.exp(-tauShift * 0.88) : 0;
          projOcc = Math.min(1, Math.max(contactAo, crownProj * 0.86 + contactAo * 0.38) * radialFade);
        }
        const p = (j * size + i) * 4;
        out[p] = Math.round(overheadOcc * 255);
        out[p + 1] = Math.round(contactAo * 255);
        out[p + 2] = Math.round((1 - projOcc) * 255);
        out[p + 3] = Math.round(projOcc * 255);
      }
    }
    return out;
  }

  /**
   * Bake a `32 x 16 x 32` 3D volumetric canopy radiance & extinction atlas packed into `256 x 128` RGBA8.
   */
  bakeCanopyLightVolume(originX = 0, originY = 0, originZ = 0, active = true): CambiumLightVolume {
    const { nx, ny, nz, cell, sigma, sky } = this;
    const minLocal: readonly [number, number, number] = [this.minX - originX, this.minY - originY, this.minZ - originZ];
    const sizeLocal: readonly [number, number, number] = [nx * cell, ny * cell, nz * cell];
    if (!active) {
      const data = new Uint8Array(16 * 8 * 4).fill(220);
      return {
        data,
        atlasWidth: 16,
        atlasHeight: 8,
        nx: 4,
        ny: 2,
        nz: 4,
        min: minLocal,
        size: sizeLocal,
      };
    }

    const layer = nx * nz;
    const total = nx * ny * nz;
    if (this.sunSweep4.length < total * 4) this.sunSweep4 = new Float32Array(total * 4);
    if (this.encDepth.length < total) this.encDepth = new Float32Array(total);
    const sunArr = this.sunSweep4;
    const depthArr = this.encDepth;

    const topJ = Math.min(ny - 1, Math.max(0, this.maxDirtyJ));
    const activeLen = (topJ + 1) * layer;
    if (activeLen < total) {
      sunArr.fill(1, activeLen * 4, total * 4);
      depthArr.fill(0, activeLen, total);
    }

    const { i0s, tis, iIn, k0s, tks, kIn } = this;
    const place = (f: number, n: number, at: Int32Array, t: Float32Array, inside: Uint8Array, q: number) => {
      inside[q] = f < -0.5 || f > n - 0.5 ? 0 : 1;
      const c = Math.min(n - 1, Math.max(0, f));
      at[q] = Math.min(n - 2, Math.floor(c));
      t[q] = c - at[q];
    };

    let above = this.sliceA;
    let here = this.sliceB;
    let sigAbove = this.sigA;
    let sigHere = this.sigB;

    // 4-direction Beer-Lambert top-down sun sweep on coarse SkyGrid (< 0.2 ms)
    for (let u = 0; u < 4; u++) {
      const sd = SUN_UNIT_DIRS[u];
      const run = cell / sd[1];
      const halfRun = 0.5 * run;
      const si = sd[0] * run * this.invCell;
      const sk = sd[2] * run * this.invCell;
      for (let i = 0; i < nx; i++) place(i + si, nx, i0s, tis, iIn, i);
      for (let k = 0; k < nz; k++) place(k + sk, nz, k0s, tks, kIn, k);

      if (topJ < ny - 1) {
        above.fill(0);
        sigAbove.fill(0);
      }

      for (let j = topJ; j >= 0; j--) {
        const jOff = j * layer;
        if (j === ny - 1) {
          const topScale = run * 0.45;
          for (let q = 0; q < layer; q++) {
            const s = sigma[jOff + q];
            sigHere[q] = s;
            const h = s * topScale;
            here[q] = h;
            let trans = 0.004;
            if (h <= 1e-6) trans = 1;
            else if (h < 12) {
              const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
              const eh2 = eh * eh;
              trans = 1 / (eh2 * eh2);
            }
            sunArr[(jOff + q) * 4 + u] = trans;
          }
        } else {
          for (let k = 0; k < nz; k++) {
            const row = k * nx;
            if (!kIn[k]) {
              for (let i = 0; i < nx; i++) {
                const q = row + i;
                const s = sigma[jOff + q];
                sigHere[q] = s;
                const h = s * halfRun;
                here[q] = h;
                let trans = 0.004;
                if (h <= 1e-6) trans = 1;
                else if (h < 12) {
                  const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
                  const eh2 = eh * eh;
                  trans = 1 / (eh2 * eh2);
                }
                sunArr[(jOff + q) * 4 + u] = trans;
              }
              continue;
            }
            const r0 = k0s[k] * nx;
            const r1 = r0 + nx;
            const tk = tks[k];
            const omtk = 1 - tk;
            for (let i = 0; i < nx; i++) {
              const q = row + i;
              const s = sigma[jOff + q];
              sigHere[q] = s;
              let h: number;
              if (!iIn[i]) {
                h = s * halfRun;
              } else {
                const i0 = i0s[i];
                const o0 = r0 + i0;
                const o1 = r1 + i0;
                const ti = tis[i];
                const omti = 1 - ti;
                const ab = (above[o0] * omti + above[o0 + 1] * ti) * omtk + (above[o1] * omti + above[o1 + 1] * ti) * tk;
                const sg = (sigAbove[o0] * omti + sigAbove[o0 + 1] * ti) * omtk + (sigAbove[o1] * omti + sigAbove[o1 + 1] * ti) * tk;
                h = ab + (s + sg) * halfRun;
              }
              here[q] = h;
              let trans = 0.004;
              if (h <= 1e-6) trans = 1;
              else if (h < 12) {
                const eh = 1 + h * (0.25 + h * (0.03125 + h * 0.002604));
                const eh2 = eh * eh;
                trans = 1 / (eh2 * eh2);
              }
              sunArr[(jOff + q) * 4 + u] = trans;
            }
          }
        }
        [above, here] = [here, above];
        [sigAbove, sigHere] = [sigHere, sigAbove];
      }
    }

    // Volumetric canopy depth (`crownDepth`: separates shaded sub-trunk air from deep foliated crown umbra)
    for (let j = 0; j <= topJ; j++) {
      const jOff = j * layer;
      for (let k = 0; k < nz; k++) {
        const kOff = jOff + k * nx;
        for (let i = 0; i < nx; i++) {
          const idx = kOff + i;
          const sc = Math.min(2.8, sigma[idx]);
          const sx = (i > 0 ? Math.min(2.2, sigma[idx - 1]) : 0) + (i + 1 < nx ? Math.min(2.2, sigma[idx + 1]) : 0);
          const sy = (j > 0 ? Math.min(2.2, sigma[idx - layer]) : 0) + (j + 1 < ny ? Math.min(2.2, sigma[idx + layer]) : 0);
          const sz = (k > 0 ? Math.min(2.2, sigma[idx - nx]) : 0) + (k + 1 < nz ? Math.min(2.2, sigma[idx + nx]) : 0);
          const sigLocal = 0.5 * sc + (1 / 12) * (sx + sy + sz);
          const d = (1 - sky[idx]) * 0.82 + (1 - Math.exp(-sigLocal * cell * 0.85)) * 0.45;
          depthArr[idx] = d <= 0 ? 0 : d >= 1 ? 1 : d;
        }
      }
    }

    // Separable trilinear resample into 32 x 16 x 32 atlas (256 x 128 RGBA8: 8x2 slices top & bottom)
    const vx = 32;
    const vy = 16;
    const vz = 32;
    const atlasW = 256;
    const atlasH = 128;
    const { volIx0, volTx, volJy0, volTy, volKz0, volTz } = this;
    for (let i = 0; i < vx; i++) {
      const c = Math.min(nx - 1, Math.max(0, ((i + 0.5) / vx) * nx - 0.5));
      const i0 = Math.min(nx - 2, Math.floor(c));
      volIx0[i] = i0;
      volTx[i] = c - i0;
    }
    for (let j = 0; j < vy; j++) {
      const c = Math.min(ny - 1, Math.max(0, ((j + 0.5) / vy) * ny - 0.5));
      const j0 = Math.min(ny - 2, Math.floor(c));
      volJy0[j] = j0;
      volTy[j] = c - j0;
    }
    for (let k = 0; k < vz; k++) {
      const c = Math.min(nz - 1, Math.max(0, ((k + 0.5) / vz) * nz - 0.5));
      const k0 = Math.min(nz - 2, Math.floor(c));
      volKz0[k] = k0;
      volTz[k] = c - k0;
    }

    const out = new Uint8Array(atlasW * atlasH * 4);
    for (let sy = 0; sy < vy; sy++) {
      const j0 = volJy0[sy];
      const ty = volTy[sy];
      const omty = 1 - ty;
      const baseJ = j0 * layer;
      const tileColX = (sy & 7) * 32;
      const tileRowY = (sy >> 3) * 32;

      for (let sz = 0; sz < vz; sz++) {
        const k0 = volKz0[sz];
        const tz = volTz[sz];
        const omtz = 1 - tz;
        const w00y = omty * omtz;
        const w01y = omty * tz;
        const w10y = ty * omtz;
        const w11y = ty * tz;
        const r00Base = baseJ + k0 * nx;
        const r01Base = r00Base + nx;
        const r10Base = r00Base + layer;
        const r11Base = r10Base + nx;

        const rowSun = ((tileRowY + sz) * atlasW + tileColX) * 4;
        const rowMeta = ((64 + tileRowY + sz) * atlasW + tileColX) * 4;

        for (let sx = 0; sx < vx; sx++) {
          const i0 = volIx0[sx];
          const tx = volTx[sx];
          const omtx = 1 - tx;

          const w000 = w00y * omtx;
          const w001 = w00y * tx;
          const w010 = w01y * omtx;
          const w011 = w01y * tx;
          const w100 = w10y * omtx;
          const w101 = w10y * tx;
          const w110 = w11y * omtx;
          const w111 = w11y * tx;

          const a00 = r00Base + i0;
          const a01 = r01Base + i0;
          const a10 = r10Base + i0;
          const a11 = r11Base + i0;

          const b00 = a00 * 4;
          const b01 = a01 * 4;
          const b10 = a10 * 4;
          const b11 = a11 * 4;

          const s0 =
            sunArr[b00] * w000 + sunArr[b00 + 4] * w001 +
            sunArr[b01] * w010 + sunArr[b01 + 4] * w011 +
            sunArr[b10] * w100 + sunArr[b10 + 4] * w101 +
            sunArr[b11] * w110 + sunArr[b11 + 4] * w111;
          const s1 =
            sunArr[b00 + 1] * w000 + sunArr[b00 + 5] * w001 +
            sunArr[b01 + 1] * w010 + sunArr[b01 + 5] * w011 +
            sunArr[b10 + 1] * w100 + sunArr[b10 + 5] * w101 +
            sunArr[b11 + 1] * w110 + sunArr[b11 + 5] * w111;
          const s2 =
            sunArr[b00 + 2] * w000 + sunArr[b00 + 6] * w001 +
            sunArr[b01 + 2] * w010 + sunArr[b01 + 6] * w011 +
            sunArr[b10 + 2] * w100 + sunArr[b10 + 6] * w101 +
            sunArr[b11 + 2] * w110 + sunArr[b11 + 6] * w111;
          const s3 =
            sunArr[b00 + 3] * w000 + sunArr[b00 + 7] * w001 +
            sunArr[b01 + 3] * w010 + sunArr[b01 + 7] * w011 +
            sunArr[b10 + 3] * w100 + sunArr[b10 + 7] * w101 +
            sunArr[b11 + 3] * w110 + sunArr[b11 + 7] * w111;

          const skyVal =
            sky[a00] * w000 + sky[a00 + 1] * w001 +
            sky[a01] * w010 + sky[a01 + 1] * w011 +
            sky[a10] * w100 + sky[a10 + 1] * w101 +
            sky[a11] * w110 + sky[a11 + 1] * w111;
          const depthVal =
            depthArr[a00] * w000 + depthArr[a00 + 1] * w001 +
            depthArr[a01] * w010 + depthArr[a01 + 1] * w011 +
            depthArr[a10] * w100 + depthArr[a10 + 1] * w101 +
            depthArr[a11] * w110 + depthArr[a11 + 1] * w111;
          const sigVal =
            sigma[a00] * w000 + sigma[a00 + 1] * w001 +
            sigma[a01] * w010 + sigma[a01 + 1] * w011 +
            sigma[a10] * w100 + sigma[a10 + 1] * w101 +
            sigma[a11] * w110 + sigma[a11 + 1] * w111;

          const sunMean = 0.25 * (s0 + s1 + s2 + s3);
          const scatterRaw = sunMean * (1 - Math.exp(-sigVal * 1.35)) * (0.35 + 0.65 * Math.sqrt(Math.max(0, skyVal)));
          const scatterVal = scatterRaw <= 0 ? 0 : scatterRaw >= 1 ? 1 : scatterRaw;
          const densVal = sigVal >= 2.2 ? 1 : sigVal <= 0 ? 0 : sigVal / 2.2;

          const oSun = rowSun + sx * 4;
          out[oSun] = Math.round(Math.min(1, Math.max(0, s0)) * 255);
          out[oSun + 1] = Math.round(Math.min(1, Math.max(0, s1)) * 255);
          out[oSun + 2] = Math.round(Math.min(1, Math.max(0, s2)) * 255);
          out[oSun + 3] = Math.round(Math.min(1, Math.max(0, s3)) * 255);

          const oMeta = rowMeta + sx * 4;
          out[oMeta] = Math.round(Math.min(1, Math.max(0, skyVal)) * 255);
          out[oMeta + 1] = Math.round(depthVal * 255);
          out[oMeta + 2] = Math.round(scatterVal * 255);
          out[oMeta + 3] = Math.round(densVal * 255);
        }
      }
    }

    return {
      data: out,
      atlasWidth: atlasW,
      atlasHeight: atlasH,
      nx: vx,
      ny: vy,
      nz: vz,
      min: minLocal,
      size: sizeLocal,
    };
  }

  /** Fast trilinear lookup from the last `bakeCanopyLightVolume` 4-cardinal solar sweep. */
  sampleSunSweep4Into(x: number, y: number, z: number, out: Float32Array, offset: number): void {
    const { nx, ny, nz, invCell, sunSweep4 } = this;
    const total = nx * ny * nz;
    if (sunSweep4.length < total * 4) {
      out[offset] = out[offset + 1] = out[offset + 2] = out[offset + 3] = 1;
      return;
    }
    const cx = Math.min(nx - 1, Math.max(0, (x - this.minX) * invCell - 0.5));
    const cy = Math.min(ny - 1, Math.max(0, (y - this.minY) * invCell - 0.5));
    const cz = Math.min(nz - 1, Math.max(0, (z - this.minZ) * invCell - 0.5));
    const i0 = Math.min(nx - 2, Math.floor(cx));
    const j0 = Math.min(ny - 2, Math.floor(cy));
    const k0 = Math.min(nz - 2, Math.floor(cz));
    const tx = cx - i0;
    const ty = cy - j0;
    const tz = cz - k0;
    const omtx = 1 - tx;
    const omty = 1 - ty;
    const omtz = 1 - tz;
    const w000 = omty * omtz * omtx;
    const w001 = omty * omtz * tx;
    const w010 = omty * tz * omtx;
    const w011 = omty * tz * tx;
    const w100 = ty * omtz * omtx;
    const w101 = ty * omtz * tx;
    const w110 = ty * tz * omtx;
    const w111 = ty * tz * tx;

    const layer = nx * nz;
    const b00 = ((j0 * nz + k0) * nx + i0) * 4;
    const b01 = b00 + nx * 4;
    const b10 = b00 + layer * 4;
    const b11 = b10 + nx * 4;
    for (let c = 0; c < 4; c++) {
      out[offset + c] =
        sunSweep4[b00 + c] * w000 + sunSweep4[b00 + 4 + c] * w001 +
        sunSweep4[b01 + c] * w010 + sunSweep4[b01 + 4 + c] * w011 +
        sunSweep4[b10 + c] * w100 + sunSweep4[b10 + 4 + c] * w101 +
        sunSweep4[b11 + c] * w110 + sunSweep4[b11 + 4 + c] * w111;
    }
  }

  /** Evaluate obstacle blocking, deflection, and topiary attraction at `(x, y, z)`. */
  obstacleForce(x: number, y: number, z: number): { blocked: boolean; fx: number; fy: number; fz: number } {
    if (this.obstacles.length === 0) return { blocked: false, fx: 0, fy: 0, fz: 0 };
    let fx = 0;
    let fy = 0;
    let fz = 0;
    for (const ob of this.obstacles) {
      if (ob.kind === "block") {
        if (isInsideObstacle(x, y, z, ob, 0.08)) {
          if (x * x + z * z < 0.45 * 0.45 && y < 2.2) {
            const ux = x - ob.center[0];
            const uz = z - ob.center[2];
            const l = Math.hypot(ux, uz) || 1;
            fx += (ux / l) * 1.4;
            fz += (uz / l) * 1.4;
            continue;
          }
          return { blocked: true, fx: 0, fy: 0, fz: 0 };
        }
        if (isInsideObstacle(x, y, z, ob, 0.65)) {
          const ux = x - ob.center[0];
          const uy = y - ob.center[1];
          const uz = z - ob.center[2];
          const l = Math.hypot(ux, uy, uz) || 1;
          const str = (ob.strength ?? 1.0) * 0.55;
          fx += (ux / l) * str;
          fy += (uy / l) * str * 0.35;
          fz += (uz / l) * str;
        }
        continue;
      }
      if (ob.kind === "deflect") {
        const margin = 0.75;
        if (isInsideObstacle(x, y, z, ob, margin)) {
          const ux = x - ob.center[0];
          const uy = y - ob.center[1];
          const uz = z - ob.center[2];
          const l = Math.hypot(ux, uy, uz) || 1;
          const str = ob.strength ?? 1.2;
          fx += (ux / l) * str;
          fy += (uy / l) * str * 0.5;
          fz += (uz / l) * str;
        }
      } else if (ob.kind === "attract") {
        const str = ob.strength ?? 0.65;
        if (isInsideObstacle(x, y, z, ob, 0)) {
          const ux = ob.center[0] - x;
          const uy = ob.center[1] - y;
          const uz = ob.center[2] - z;
          const l = Math.hypot(ux, uy, uz) || 1;
          fx += (ux / l) * str * 0.25;
          fy += (uy / l) * str * 0.25;
          fz += (uz / l) * str * 0.25;
        } else {
          const ux = ob.center[0] - x;
          const uy = ob.center[1] - y;
          const uz = ob.center[2] - z;
          const l = Math.hypot(ux, uy, uz) || 1;
          fx += (ux / l) * str;
          fy += (uy / l) * str;
          fz += (uz / l) * str;
        }
      }
    }
    return { blocked: false, fx, fy, fz };
  }
}

function isInsideObstacle(x: number, y: number, z: number, ob: EnvironmentObstacle, pad: number): boolean {
  const dx = Math.abs(x - ob.center[0]);
  const dy = Math.abs(y - ob.center[1]);
  const dz = Math.abs(z - ob.center[2]);
  if (ob.shape === "box") {
    return dx <= ob.halfSize[0] + pad && dy <= ob.halfSize[1] + pad && dz <= ob.halfSize[2] + pad;
  }
  const rx = Math.max(0.1, ob.halfSize[0] + pad);
  const ry = Math.max(0.1, ob.halfSize[1] + pad);
  const rz = Math.max(0.1, ob.halfSize[2] + pad);
  return (dx / rx) ** 2 + (dy / ry) ** 2 + (dz / rz) ** 2 <= 1;
}
