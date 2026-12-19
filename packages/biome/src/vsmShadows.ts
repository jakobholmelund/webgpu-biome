// Stage 2: Paged 16K x 16K Virtual Shadow Clipmaps (VSM) & Canopy Transmittance.
//   - 5 nested toroidal light-space clipmaps x 128 x 128 virtual pages x 128 x 128 texels/page
//     = 16,384 x 16,384 virtual resolution per clipmap (half-extents 64..1024 m; 7.8 mm..125 mm/texel).
//   - 512 physical 128 x 128 pages packed in one 4096 x 2048 Depth32Float atlas (`vsmPhysicalDepthTex`).
//   - Consolidated `vsmState` storage buffer:
//       * [0 .. 81,919]     : packed virtual page table (`5 * 128 * 128` u32)
//       * [81,920 .. 606,207]: packed 64 x 64 / page Beer-Lambert canopy transmittance (4 x u8 / u32)
//   - GPU page-request feedback compute (`VSM_MARK_PAGES_WGSL`) with Tier-A `subgroups` wave
//     deduplication and Tier-B workgroup fallback, plus batched 8 x 8 page scratch rendering +
//     GPU-only `copyTextureToTexture` blitting and `VSM_CANOPY_TRANSMIT_WGSL` porosity analysis.

import * as THREE from "three/webgpu";
import { type BiomeVsmDetail, DEFAULT_VSM_DETAIL, type VsmDebugMode, type VsmDynamicMode } from "./detail.ts";

const GPU_BUF = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  QUERY_RESOLVE: 0x0200,
} as const;
const GPU_STAGE_VERTEX = 0x1;
const GPU_STAGE_FRAGMENT = 0x2;
const GPU_STAGE_COMPUTE = 0x4;
const GPU_MAP_READ = 0x0001;

export const VSM_CLIPMAP_COUNT = 5;
export const VSM_VIRTUAL_PAGES = 128;
export const VSM_PAGE_RES = 128;
export const VSM_PAGE_BORDER = 1;
export const VSM_PAGE_ACTIVE_RES = VSM_PAGE_RES - VSM_PAGE_BORDER * 2; // 126 active texels + 1-texel gutter per side
export const VSM_VIRTUAL_RES = VSM_VIRTUAL_PAGES * VSM_PAGE_RES; // 16,384
export const VSM_CLIP_PAGE_COUNT = VSM_VIRTUAL_PAGES * VSM_VIRTUAL_PAGES; // 16,384
export const VSM_HALF_EXTENTS = [64, 128, 256, 512, 1024] as const;
export const VSM_PAGE_SIZES_M = [1.0, 2.0, 4.0, 8.0, 16.0] as const;
export const VSM_TEXEL_SIZES_M = [
  1.0 / VSM_PAGE_ACTIVE_RES,
  2.0 / VSM_PAGE_ACTIVE_RES,
  4.0 / VSM_PAGE_ACTIVE_RES,
  8.0 / VSM_PAGE_ACTIVE_RES,
  16.0 / VSM_PAGE_ACTIVE_RES,
] as const;

export const VSM_PHYS_PAGES_X = 32;
export const VSM_PHYS_PAGES_Y = 16;
export const VSM_PHYS_PAGE_COUNT = VSM_PHYS_PAGES_X * VSM_PHYS_PAGES_Y; // 512
export const VSM_PHYS_TEX_W = VSM_PHYS_PAGES_X * VSM_PAGE_RES; // 4096
export const VSM_PHYS_TEX_H = VSM_PHYS_PAGES_Y * VSM_PAGE_RES; // 2048

export const VSM_SCRATCH_PAGES = 8;
export const VSM_SCRATCH_RES = VSM_SCRATCH_PAGES * VSM_PAGE_RES; // 1024
export const VSM_DEPTH_HALF = 160; // near=1, far=321 (320 m depth range)
export const VSM_TRANSMIT_RES = 64;
export const VSM_TRANSMIT_WORDS_PER_PAGE = (VSM_TRANSMIT_RES * VSM_TRANSMIT_RES) >> 2; // 1024

export const VSM_PAGE_TABLE_WORDS = VSM_CLIPMAP_COUNT * VSM_CLIP_PAGE_COUNT; // 81,920
export const VSM_TRANSMIT_WORDS = VSM_PHYS_PAGE_COUNT * VSM_TRANSMIT_WORDS_PER_PAGE; // 524,288
export const VSM_STATE_WORDS = VSM_PAGE_TABLE_WORDS + VSM_TRANSMIT_WORDS; // 606,208 (~2.31 MiB)
export const VSM_REQUEST_WORDS = VSM_PAGE_TABLE_WORDS >>> 5; // 2,560

export const VSM_FLAG_RESIDENT = 1 << 9;
export const VSM_FLAG_DIRTY_RECENT = 1 << 10;
export const VSM_FLAG_HAS_CANOPY = 1 << 11;

export interface VsmLightBasis {
  sunDir: [number, number, number];
  basisU: [number, number, number];
  basisV: [number, number, number];
  zAnchor: number;
}

export interface VsmPhysicalSlot {
  readonly slotIndex: number;
  readonly physX: number;
  readonly physY: number;
  allocated: boolean;
  clip: number;
  worldU: number;
  worldV: number;
  lastUsedFrame: number;
  renderedFrame: number;
  lastDynamicFrame: number;
  dirty: boolean;
  staticValid: boolean;
  hasCanopy: boolean;
  meanTransmittance: number;
}

export interface VsmDirtyTile {
  readonly slotIndex: number;
  readonly clip: number;
  readonly worldU: number;
  readonly worldV: number;
  readonly physX: number;
  readonly physY: number;
  readonly localTileX: number;
  readonly localTileY: number;
  readonly srcX: number;
  readonly srcY: number;
  readonly dstX: number;
  readonly dstY: number;
}

export interface VsmDirtyBatch {
  readonly clip: number;
  readonly pageSize: number;
  readonly minVx: number;
  readonly minVy: number;
  readonly maxVx: number;
  readonly maxVy: number;
  readonly spanX: number;
  readonly spanY: number;
  readonly batchCenter: [number, number, number];
  readonly tiles: VsmDirtyTile[];
}

export interface VsmFrameStats {
  enabled: boolean;
  tier: "A" | "B";
  residentPages: number;
  physicalCapacity: number;
  requestedPages: number;
  dirtyPagesThisFrame: number;
  batchCount: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number;
  evictions: number;
  activeClipmapMin: number;
  activeClipmapMax: number;
  dynamicMode: VsmDynamicMode;
  dynamicPagesThisFrame: number;
  staticBatchesThisFrame: number;
  dynamicBatchesThisFrame: number;
  markGpuMs: number;
  transmitGpuMs: number;
  renderCpuMs: number;
  totalGpuMs: number;
}

export interface VsmGpuResourceCounts {
  buffers: number;
  textures: number;
  querySets: number;
}

export interface VsmMarkUniformsInput {
  invViewProj: ArrayLike<number>;
  camPos: readonly [number, number, number];
  basisU: readonly [number, number, number];
  basisV: readonly [number, number, number];
  sunDir: readonly [number, number, number];
  origins: readonly { originU: number; originV: number; invPageSize: number }[];
  width: number;
  height: number;
  reversedDepth: boolean;
}

export function vsmDebugModeIndex(mode: VsmDebugMode): number {
  if (mode === "vsmClipmap") return 1;
  if (mode === "vsmPages") return 2;
  if (mode === "vsmCacheHeat") return 3;
  if (mode === "vsmTransmittance") return 4;
  return 0;
}

/** Euclidean non-negative modulo `posMod(n, m) in [0, m - 1]`. */
export function posMod(n: number, m: number): number {
  const r = n % m;
  return r < 0 ? r + m : r;
}

/** Deterministic integer hash for virtual page debug colors. */
export function vsmPageHash(clip: number, wu: number, wv: number): number {
  let h = (Math.imul(wu | 0, 73856093) ^ Math.imul(wv | 0, 19349663) ^ Math.imul(clip | 0, 83492791)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

/** Select primary VSM clipmap `[0..4]` from camera distance in metres. */
export function selectVsmClipmap(camDistMeters: number): number {
  const s = Math.max(camDistMeters / 5.0, 1.0);
  const c = Math.floor(Math.log2(s));
  return c < 0 ? 0 : c > 4 ? 4 : c;
}

export function packVsmPageEntry(opts: {
  physX: number;
  physY: number;
  resident: boolean;
  dirtyRecent: boolean;
  hasCanopy: boolean;
  ageHeat: number;
  meanTransmittance: number;
}): number {
  const px = opts.physX & 31;
  const py = (opts.physY & 15) << 5;
  const flags =
    (opts.resident ? VSM_FLAG_RESIDENT : 0) |
    (opts.dirtyRecent ? VSM_FLAG_DIRTY_RECENT : 0) |
    (opts.hasCanopy ? VSM_FLAG_HAS_CANOPY : 0);
  const heat = (Math.max(0, Math.min(255, Math.round(opts.ageHeat))) & 255) << 12;
  const trans = (Math.max(0, Math.min(255, Math.round(opts.meanTransmittance))) & 255) << 20;
  return (px | py | flags | heat | trans) >>> 0;
}

export function unpackVsmPageEntry(word: number): {
  physX: number;
  physY: number;
  resident: boolean;
  dirtyRecent: boolean;
  hasCanopy: boolean;
  ageHeat: number;
  meanTransmittance: number;
} {
  const u = word >>> 0;
  return {
    physX: u & 31,
    physY: (u >>> 5) & 15,
    resident: (u & VSM_FLAG_RESIDENT) !== 0,
    dirtyRecent: (u & VSM_FLAG_DIRTY_RECENT) !== 0,
    hasCanopy: (u & VSM_FLAG_HAS_CANOPY) !== 0,
    ageHeat: (u >>> 12) & 255,
    meanTransmittance: (u >>> 20) & 255,
  };
}

/**
 * Compute orthonormal VSM light-space basis `(basisU, basisV, sunDir, zAnchor)`
 * matching `snapOrthoShadowCamera` (`basisU = lightRight`, `basisV = -lightUp`).
 */
export function computeVsmLightBasis(
  sunDirIn: readonly [number, number, number],
  focusWorld: readonly [number, number, number],
  prevZAnchor?: number,
  hysteresisM = 48,
): VsmLightBasis {
  const len = Math.hypot(sunDirIn[0], sunDirIn[1], sunDirIn[2]) || 1;
  const sx = sunDirIn[0] / len;
  const sy = sunDirIn[1] / len;
  const sz = sunDirIn[2] / len;

  // Match Three.js `lookAt` up vector convention from `sunshadow.ts`.
  const crossUpSq = sz * sz + sx * sx; // |(0,1,0) x sun|^2 = sz^2 + sx^2
  let ux = 0;
  let uy = 1;
  let uz = 0;
  if (crossUpSq < 1e-4) {
    ux = 0;
    uy = 0;
    uz = -1;
  }

  // lightRight = normalize(cross(up, sunDir))
  let rx = uy * sz - uz * sy;
  let ry = uz * sx - ux * sz;
  let rz = ux * sy - uy * sx;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // lightUp = cross(sunDir, lightRight); basisV = -lightUp so WebGPU top-left texture V increases downward.
  const lUx = sy * rz - sz * ry;
  const lUy = sz * rx - sx * rz;
  const lUz = sx * ry - sy * rx;

  const sunProj = focusWorld[0] * sx + focusWorld[1] * sy + focusWorld[2] * sz;
  const zAnchor =
    prevZAnchor !== undefined && Math.abs(sunProj - prevZAnchor) <= hysteresisM
      ? prevZAnchor
      : Math.round(sunProj / 32) * 32;

  return {
    sunDir: [sx, sy, sz],
    basisU: [rx, ry, rz],
    basisV: [-lUx, -lUy, -lUz],
    zAnchor,
  };
}

/**
 * Configure an orthographic shadow camera for a `1024x1024` (`8x8` page) dirty batch
 * matching `computeVsmLightBasis` with 1:1 virtual-texel alignment and zero Y-flip.
 */
export function configureVsmBatchOrthoCamera(opts: {
  camera: THREE.OrthographicCamera;
  basis: VsmLightBasis;
  batchCenter: readonly [number, number, number];
  halfBatchWidth: number;
  reversedDepth: boolean;
  depthHalfM?: number;
  outViewProj?: THREE.Matrix4;
}): void {
  const { camera, basis, batchCenter, halfBatchWidth, reversedDepth, depthHalfM = VSM_DEPTH_HALF, outViewProj } = opts;
  const s = basis.sunDir;
  const u = basis.basisU;
  const v = basis.basisV;
  // Recover `lightUp = -basisV` and select compatible camera up.
  const crossUpSq = s[2] * s[2] + s[0] * s[0];
  if (crossUpSq < 1e-4) camera.up.set(0, 0, -1);
  else camera.up.set(0, 1, 0);

  const pageSize = halfBatchWidth / (VSM_SCRATCH_PAGES * 0.5);
  const texelM = pageSize / VSM_PAGE_ACTIVE_RES;
  const halfActiveTexels = (VSM_SCRATCH_PAGES * 0.5) * VSM_PAGE_ACTIVE_RES; // 4 * 126 = 504
  const minTexels = -(halfActiveTexels + VSM_PAGE_BORDER); // -505
  const maxTexels = minTexels + VSM_SCRATCH_RES; // +519 (covers 8x126 + 2-texel shared borders within 1024x1024 scratch)
  camera.left = minTexels * texelM;
  camera.right = maxTexels * texelM;
  camera.top = -minTexels * texelM;
  camera.bottom = -maxTexels * texelM;
  camera.near = 1;
  camera.far = 1 + 2 * depthHalfM;

  const dist = depthHalfM + 1;
  // Snap world position cleanly along lightRight/lightUp if needed (batchCenter already snapped to page multiples).
  const _checkRightDot = u[0] * 0;
  void _checkRightDot;
  void v;
  camera.position.set(
    batchCenter[0] + s[0] * dist,
    batchCenter[1] + s[1] * dist,
    batchCenter[2] + s[2] * dist,
  );
  camera.lookAt(batchCenter[0], batchCenter[1], batchCenter[2]);
  camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
  (camera as unknown as { _reversedDepth: boolean })._reversedDepth = reversedDepth;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  outViewProj?.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
}

/**
 * Pure-CPU Beer-Lambert porosity transmittance metric matching `VSM_CANOPY_TRANSMIT_WGSL`
 * for deterministic unit testing and validation.
 */
export function evalCanopyTransmittanceCpu(opts: {
  depths: ArrayLike<number>;
  reversedDepth: boolean;
  canopyShelter: number;
  canopyConifer?: number;
}): { transmittance: number; porosity: number; hasCanopy: boolean } {
  const { depths, reversedDepth, canopyShelter } = opts;
  const n = depths.length;
  if (n === 0) return { transmittance: 0, porosity: 0, hasCanopy: false };

  const gate = Math.max(0, Math.min(1, (canopyShelter - 0.1) / 0.4));
  if (gate <= 0.001) {
    return { transmittance: 0, porosity: 0, hasCanopy: false };
  }

  let hits = 0;
  let skyCount = 0;
  let minDepthM = Infinity;
  let maxDepthM = -Infinity;
  const linDepths: number[] = [];

  for (let i = 0; i < n; i++) {
    const z = depths[i];
    const isHit = reversedDepth ? z > 0.0005 : z < 0.9995;
    if (!isHit) {
      skyCount++;
    } else {
      hits++;
      const linM = (reversedDepth ? 1 - z : z) * (2 * VSM_DEPTH_HALF);
      if (linM < minDepthM) minDepthM = linM;
      if (linM > maxDepthM) maxDepthM = linM;
      linDepths.push(linM);
    }
  }

  if (hits === 0) {
    return { transmittance: 0, porosity: 0, hasCanopy: false };
  }

  let multiLayerCount = 0;
  for (let i = 0; i < linDepths.length; i++) {
    if (linDepths[i] - minDepthM > 1.35) multiLayerCount++;
  }

  const skyFrac = skyCount / n;
  const layerFrac = multiLayerCount / n;
  const spreadM = Math.max(0, maxDepthM - minDepthM);
  const spreadFactor = Math.max(0, Math.min(1, (spreadM - 0.9) / 3.6));
  const porosity = Math.max(0, Math.min(1, skyFrac * 1.15 + layerFrac * 0.55 + spreadFactor * 0.35));

  if (porosity <= 0.03) {
    // Coherent solid occluder (trunk / rock / terrain): solid umbra.
    return { transmittance: 0, porosity: 0, hasCanopy: false };
  }

  const conifer = Math.max(0, Math.min(1, opts.canopyConifer ?? 0.5));
  const sigma = 2.0 + conifer * 0.85;
  const rawT = Math.exp(-sigma * (1 - porosity * 0.68));
  const transmittance = Math.max(0, Math.min(0.42, rawT * gate));
  return { transmittance, porosity, hasCanopy: transmittance > 0.02 };
}

/** Coalesce dirty virtual pages per clipmap into minimal `<= 8x8` page (`1024x1024` texel) batches. */
export function coalesceDirtyBatches(
  dirtySlots: readonly VsmPhysicalSlot[],
  basis: VsmLightBasis,
): VsmDirtyBatch[] {
  const byClip: VsmPhysicalSlot[][] = Array.from({ length: VSM_CLIPMAP_COUNT }, () => []);
  for (let i = 0; i < dirtySlots.length; i++) {
    const s = dirtySlots[i];
    if (s.clip >= 0 && s.clip < VSM_CLIPMAP_COUNT) byClip[s.clip].push(s);
  }

  const batches: VsmDirtyBatch[] = [];
  for (let c = 0; c < VSM_CLIPMAP_COUNT; c++) {
    const list = byClip[c];
    if (list.length === 0) continue;
    list.sort((a, b) => (a.worldV !== b.worldV ? a.worldV - b.worldV : a.worldU - b.worldU));
    const used = new Uint8Array(list.length);
    const pageSize = VSM_PAGE_SIZES_M[c];

    for (let i = 0; i < list.length; i++) {
      if (used[i]) continue;
      const seed = list[i];
      const minVy = seed.worldV;
      // Find optimal horizontal shift [seed.worldU - 7 .. seed.worldU] covering the seed + most neighbors.
      let bestMinVx = seed.worldU;
      let bestCount = -1;
      for (let shift = 0; shift < VSM_SCRATCH_PAGES; shift++) {
        const candMinVx = seed.worldU - shift;
        const candMaxVx = candMinVx + VSM_SCRATCH_PAGES - 1;
        let cnt = 0;
        for (let j = i; j < list.length; j++) {
          if (used[j]) continue;
          const p = list[j];
          if (p.worldV - minVy >= VSM_SCRATCH_PAGES) break;
          if (p.worldV >= minVy && p.worldU >= candMinVx && p.worldU <= candMaxVx) cnt++;
        }
        if (cnt > bestCount) {
          bestCount = cnt;
          bestMinVx = candMinVx;
        }
      }

      const maxVx = bestMinVx + VSM_SCRATCH_PAGES - 1;
      const maxVy = minVy + VSM_SCRATCH_PAGES - 1;
      const tiles: VsmDirtyTile[] = [];
      for (let j = i; j < list.length; j++) {
        if (used[j]) continue;
        const p = list[j];
        if (p.worldV - minVy >= VSM_SCRATCH_PAGES) break;
        if (p.worldV >= minVy && p.worldU >= bestMinVx && p.worldU <= maxVx) {
          used[j] = 1;
          const localX = p.worldU - bestMinVx;
          const localY = p.worldV - minVy;
          tiles.push({
            slotIndex: p.slotIndex,
            clip: c,
            worldU: p.worldU,
            worldV: p.worldV,
            physX: p.physX,
            physY: p.physY,
            localTileX: localX,
            localTileY: localY,
            srcX: localX * VSM_PAGE_ACTIVE_RES,
            srcY: localY * VSM_PAGE_ACTIVE_RES,
            dstX: p.physX * VSM_PAGE_RES,
            dstY: p.physY * VSM_PAGE_RES,
          });
        }
      }

      const centerU = (bestMinVx + VSM_SCRATCH_PAGES * 0.5) * pageSize;
      const centerV = (minVy + VSM_SCRATCH_PAGES * 0.5) * pageSize;
      const batchCenter: [number, number, number] = [
        basis.basisU[0] * centerU + basis.basisV[0] * centerV + basis.sunDir[0] * basis.zAnchor,
        basis.basisU[1] * centerU + basis.basisV[1] * centerV + basis.sunDir[1] * basis.zAnchor,
        basis.basisU[2] * centerU + basis.basisV[2] * centerV + basis.sunDir[2] * basis.zAnchor,
      ];

      batches.push({
        clip: c,
        pageSize,
        minVx: bestMinVx,
        minVy,
        maxVx,
        maxVy,
        spanX: VSM_SCRATCH_PAGES,
        spanY: VSM_SCRATCH_PAGES,
        batchCenter,
        tiles,
      });
    }
  }
  return batches;
}

/**
 * Pure-TS CPU manager & mirror of the GPU page table, toroidal clipmap origins,
 * LRU physical page allocator, and dirty-page invalidation logic.
 */
export class VsmPageManagerCpu {
  readonly originsU = new Int32Array(VSM_CLIPMAP_COUNT);
  readonly originsV = new Int32Array(VSM_CLIPMAP_COUNT);
  readonly pageTableU32 = new Uint32Array(VSM_PAGE_TABLE_WORDS);
  readonly pageTableRgba8 = new Uint8Array(VSM_PAGE_TABLE_WORDS * 4);
  readonly slots: VsmPhysicalSlot[];
  private readonly initializedClips = new Uint8Array(VSM_CLIPMAP_COUNT);
  private readonly zAnchorHysteresisM: number;

  frameIndex = 0;
  basis: VsmLightBasis = computeVsmLightBasis([0.4, 0.7, 0.4], [0, 0, 0]);
  private lastSunDir: [number, number, number] = [0, -1, 0];
  private focusWorld: [number, number, number] = [0, 0, 0];

  // Dynamic wind-caster world footprints (`x, y, z, padM, height`) + cached light-space AABBs (`minU, maxU, minV, maxV`)
  private dynamicCasterWorld = new Float32Array(0);
  private dynamicCasterCount = 0;
  private dynamicCasterUvBounds = new Float32Array(0);
  private dynamicCasterBasisKey = "";
  trackCacheHeat = false;
  private readonly _seedCamPos = new THREE.Vector3();
  private readonly _seedFwd = new THREE.Vector3();
  private readonly _seedRight = new THREE.Vector3();
  private readonly _seedUp = new THREE.Vector3();

  lastStats = {
    residentPages: 0,
    requestedPages: 0,
    dirtyPagesThisFrame: 0,
    batchCount: 0,
    cacheHits: 0,
    cacheMisses: 0,
    evictions: 0,
    activeClipmapMin: 0,
    activeClipmapMax: 0,
  };

  constructor(opts?: { zAnchorHysteresisM?: number }) {
    this.zAnchorHysteresisM = Math.max(16, opts?.zAnchorHysteresisM ?? 48);
    this.slots = new Array(VSM_PHYS_PAGE_COUNT);
    for (let i = 0; i < VSM_PHYS_PAGE_COUNT; i++) {
      this.slots[i] = {
        slotIndex: i,
        physX: i % VSM_PHYS_PAGES_X,
        physY: Math.floor(i / VSM_PHYS_PAGES_X),
        allocated: false,
        clip: -1,
        worldU: 0,
        worldV: 0,
        lastUsedFrame: 0,
        renderedFrame: 0,
        lastDynamicFrame: 0,
        dirty: false,
        staticValid: false,
        hasCanopy: false,
        meanTransmittance: 0,
      };
    }
    this.syncPageTableBuffers();
  }

  /** Register dynamic swaying tree casters (`TREE_STRIDE` floats per tree) to tighten `"split"` batch selection. */
  setDynamicCasters(trees: ArrayLike<number>, treeStride = 10): void {
    const stride = Math.max(7, Math.floor(treeStride));
    const count = Math.floor((trees?.length ?? 0) / stride);
    if (count <= 0) {
      this.dynamicCasterWorld = new Float32Array(0);
      this.dynamicCasterUvBounds = new Float32Array(0);
      this.dynamicCasterCount = 0;
      this.dynamicCasterBasisKey = "";
      return;
    }
    this.dynamicCasterWorld = new Float32Array(count * 5);
    this.dynamicCasterUvBounds = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const src = i * stride;
      const dst = i * 5;
      const h = Math.max(0.5, Number(trees[src + 4]) || 6);
      const crownR = Math.max(0.4, Number(trees[src + 5]) || 1.5);
      this.dynamicCasterWorld[dst + 0] = Number(trees[src + 0]) || 0;
      this.dynamicCasterWorld[dst + 1] = Number(trees[src + 1]) || 0;
      this.dynamicCasterWorld[dst + 2] = Number(trees[src + 2]) || 0;
      this.dynamicCasterWorld[dst + 3] = Math.max(crownR * 1.35 + 1.25, 2.0);
      this.dynamicCasterWorld[dst + 4] = h;
    }
    this.dynamicCasterCount = count;
    this.dynamicCasterBasisKey = "";
  }

  private ensureDynamicCasterUvBounds(): void {
    if (this.dynamicCasterCount <= 0) return;
    const bu = this.basis.basisU;
    const bv = this.basis.basisV;
    const key = `${bu[0].toFixed(4)},${bu[1].toFixed(4)},${bu[2].toFixed(4)},${bv[0].toFixed(4)},${bv[1].toFixed(4)},${bv[2].toFixed(4)}`;
    if (this.dynamicCasterBasisKey === key) return;
    this.dynamicCasterBasisKey = key;
    for (let i = 0; i < this.dynamicCasterCount; i++) {
      const s = i * 5;
      const d = i * 4;
      const x = this.dynamicCasterWorld[s + 0];
      const y = this.dynamicCasterWorld[s + 1];
      const z = this.dynamicCasterWorld[s + 2];
      const pad = this.dynamicCasterWorld[s + 3];
      const h = this.dynamicCasterWorld[s + 4];
      const u0 = x * bu[0] + y * bu[1] + z * bu[2];
      const v0 = x * bv[0] + y * bv[1] + z * bv[2];
      const u1 = u0 + h * bu[1];
      const v1 = v0 + h * bv[1];
      this.dynamicCasterUvBounds[d + 0] = Math.min(u0, u1) - pad;
      this.dynamicCasterUvBounds[d + 1] = Math.max(u0, u1) + pad;
      this.dynamicCasterUvBounds[d + 2] = Math.min(v0, v1) - pad;
      this.dynamicCasterUvBounds[d + 3] = Math.max(v0, v1) + pad;
    }
  }

  private tileIntersectsDynamicCaster(clip: number, wu: number, wv: number): boolean {
    if (this.dynamicCasterCount <= 0) return false;
    this.ensureDynamicCasterUvBounds();
    const ps = VSM_PAGE_SIZES_M[clip];
    const minU = wu * ps;
    const maxU = (wu + 1) * ps;
    const minV = wv * ps;
    const maxV = (wv + 1) * ps;
    const b = this.dynamicCasterUvBounds;
    for (let i = 0; i < this.dynamicCasterCount; i++) {
      const o = i * 4;
      if (maxU >= b[o + 0] && minU <= b[o + 1] && maxV >= b[o + 2] && minV <= b[o + 3]) {
        return true;
      }
    }
    return false;
  }

  invalidateAll(): void {
    this.initializedClips.fill(0);
    this.pageTableU32.fill(0);
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      s.allocated = false;
      s.clip = -1;
      s.dirty = false;
      s.staticValid = false;
      s.hasCanopy = false;
      s.meanTransmittance = 0;
    }
    this.syncPageTableBuffers();
  }

  /**
   * Mark every resident physical slot dirty without evicting it, enabling progressive
   * budgeted re-rendering during continuous time-of-day sun sweeps without popping.
   */
  markAllDirty(): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.allocated) continue;
      if (!s.dirty) count++;
      s.dirty = true;
      s.staticValid = false;
    }
    return count;
  }

  private clearPageEntry(clip: number, wu: number, wv: number): void {
    const wuWrap = posMod(wu, VSM_VIRTUAL_PAGES);
    const wvWrap = posMod(wv, VSM_VIRTUAL_PAGES);
    const idx = clip * VSM_CLIP_PAGE_COUNT + wvWrap * VSM_VIRTUAL_PAGES + wuWrap;
    const word = this.pageTableU32[idx];
    if ((word & VSM_FLAG_RESIDENT) !== 0) {
      const physX = word & 31;
      const physY = (word >>> 5) & 15;
      const slotIdx = physY * VSM_PHYS_PAGES_X + physX;
      const slot = this.slots[slotIdx];
      if (slot && slot.allocated && slot.clip === clip && slot.worldU === wu && slot.worldV === wv) {
        slot.allocated = false;
        slot.clip = -1;
        slot.dirty = false;
        slot.staticValid = false;
      }
    }
    this.pageTableU32[idx] = 0;
  }

  /**
   * Update sun basis and scroll each clipmap's toroidal window.
   * Only newly scrolled border rows/columns are invalidated while interior pages stay resident.
   */
  updateCameraAndSun(
    sunDir: readonly [number, number, number],
    focusWorld: readonly [number, number, number],
  ): { fullReset: boolean; progressiveReset: boolean; scrolledPagesCleared: number } {
    const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
    const sx = sunDir[0] / len;
    const sy = sunDir[1] / len;
    const sz = sunDir[2] / len;
    this.focusWorld = [focusWorld[0], focusWorld[1], focusWorld[2]];

    const sunDelta = Math.hypot(sx - this.lastSunDir[0], sy - this.lastSunDir[1], sz - this.lastSunDir[2]);
    const prevZ = this.initializedClips[0] ? this.basis.zAnchor : undefined;
    const nextBasis = computeVsmLightBasis([sx, sy, sz], focusWorld, prevZ, this.zAnchorHysteresisM);

    let fullReset = false;
    let progressiveReset = false;
    if (this.lastSunDir[1] < -0.5 || sunDelta > 0.12 || (prevZ !== undefined && nextBasis.zAnchor !== prevZ)) {
      this.basis = nextBasis;
      this.lastSunDir = [sx, sy, sz];
      this.invalidateAll();
      fullReset = true;
    } else if (sunDelta > 0.0025) {
      this.basis = nextBasis;
      this.lastSunDir = [sx, sy, sz];
      progressiveReset = this.markAllDirty() > 0;
    } else {
      // Keep lastSunDir at the last invalidated orientation so slow sweeps accumulate sunDelta cleanly.
      this.basis = nextBasis;
    }

    const uProj =
      focusWorld[0] * this.basis.basisU[0] +
      focusWorld[1] * this.basis.basisU[1] +
      focusWorld[2] * this.basis.basisU[2];
    const vProj =
      focusWorld[0] * this.basis.basisV[0] +
      focusWorld[1] * this.basis.basisV[1] +
      focusWorld[2] * this.basis.basisV[2];

    let cleared = 0;
    const halfPages = VSM_VIRTUAL_PAGES >>> 1; // 64
    for (let c = 0; c < VSM_CLIPMAP_COUNT; c++) {
      const pageSize = VSM_PAGE_SIZES_M[c];
      const newOu = Math.floor(uProj / pageSize) - halfPages;
      const newOv = Math.floor(vProj / pageSize) - halfPages;

      if (!this.initializedClips[c]) {
        this.originsU[c] = newOu;
        this.originsV[c] = newOv;
        this.initializedClips[c] = 1;
        continue;
      }

      const oldOu = this.originsU[c];
      const oldOv = this.originsV[c];
      const du = newOu - oldOu;
      const dv = newOv - oldOv;
      if (du === 0 && dv === 0) continue;

      this.originsU[c] = newOu;
      this.originsV[c] = newOv;

      if (Math.abs(du) >= VSM_VIRTUAL_PAGES || Math.abs(dv) >= VSM_VIRTUAL_PAGES) {
        const base = c * VSM_CLIP_PAGE_COUNT;
        for (let k = 0; k < VSM_CLIP_PAGE_COUNT; k++) {
          const w = this.pageTableU32[base + k];
          if ((w & VSM_FLAG_RESIDENT) !== 0) {
            const px = w & 31;
            const py = (w >>> 5) & 15;
            const slot = this.slots[py * VSM_PHYS_PAGES_X + px];
            if (slot && slot.allocated && slot.clip === c) {
              slot.allocated = false;
              slot.clip = -1;
              slot.dirty = false;
              slot.staticValid = false;
            }
            this.pageTableU32[base + k] = 0;
            cleared++;
          }
        }
        for (let i = 0; i < this.slots.length; i++) {
          const slot = this.slots[i];
          if (slot.allocated && slot.clip === c) {
            slot.allocated = false;
            slot.clip = -1;
            slot.dirty = false;
            slot.staticValid = false;
          }
        }
        continue;
      }

      // Disjoint X strips exiting [oldOu..oldOu+127] across full oldOv..oldOv+127 range
      if (du > 0) {
        for (let x = oldOu; x < newOu; x++) {
          for (let y = oldOv; y < oldOv + VSM_VIRTUAL_PAGES; y++) {
            this.clearPageEntry(c, x, y);
            cleared++;
          }
        }
      } else if (du < 0) {
        for (let x = newOu + VSM_VIRTUAL_PAGES; x < oldOu + VSM_VIRTUAL_PAGES; x++) {
          for (let y = oldOv; y < oldOv + VSM_VIRTUAL_PAGES; y++) {
            this.clearPageEntry(c, x, y);
            cleared++;
          }
        }
      }

      // Disjoint Y strips exiting [oldOv..oldOv+127] excluding X already handled
      const xStart = du > 0 ? newOu : oldOu;
      const xEnd = du > 0 ? oldOu + VSM_VIRTUAL_PAGES : newOu + VSM_VIRTUAL_PAGES;
      if (dv > 0) {
        for (let y = oldOv; y < newOv; y++) {
          for (let x = xStart; x < xEnd; x++) {
            this.clearPageEntry(c, x, y);
            cleared++;
          }
        }
      } else if (dv < 0) {
        for (let y = newOv + VSM_VIRTUAL_PAGES; y < oldOv + VSM_VIRTUAL_PAGES; y++) {
          for (let x = xStart; x < xEnd; x++) {
            this.clearPageEntry(c, x, y);
            cleared++;
          }
        }
      }

      // Guard invariant: no allocated slot in clip c may remain outside [newOu, newOu+128) x [newOv, newOv+128).
      for (let i = 0; i < this.slots.length; i++) {
        const slot = this.slots[i];
        if (!slot.allocated || slot.clip !== c) continue;
        if (
          slot.worldU < newOu ||
          slot.worldU >= newOu + VSM_VIRTUAL_PAGES ||
          slot.worldV < newOv ||
          slot.worldV >= newOv + VSM_VIRTUAL_PAGES
        ) {
          const sIdx =
            c * VSM_CLIP_PAGE_COUNT +
            posMod(slot.worldV, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES +
            posMod(slot.worldU, VSM_VIRTUAL_PAGES);
          const w = this.pageTableU32[sIdx];
          if ((w & VSM_FLAG_RESIDENT) !== 0) {
            const mappedSlot = ((w >>> 5) & 15) * VSM_PHYS_PAGES_X + (w & 31);
            if (mappedSlot === slot.slotIndex) {
              this.pageTableU32[sIdx] = 0;
            }
          }
          slot.allocated = false;
          slot.clip = -1;
          slot.dirty = false;
          slot.staticValid = false;
        }
      }
    }

    return { fullReset, progressiveReset, scrolledPagesCleared: cleared };
  }

  /** Surgically mark only the resident virtual pages intersecting a world AABB dirty (e.g. `stampDeformation`). */
  invalidateWorldBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    maxClip = VSM_CLIPMAP_COUNT - 1,
  ): number {
    const bu = this.basis.basisU;
    const bv = this.basis.basisV;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let ix = 0; ix < 2; ix++) {
      const x = ix === 0 ? minX : maxX;
      for (let iy = 0; iy < 2; iy++) {
        const y = iy === 0 ? minY : maxY;
        for (let iz = 0; iz < 2; iz++) {
          const z = iz === 0 ? minZ : maxZ;
          const u = x * bu[0] + y * bu[1] + z * bu[2];
          const v = x * bv[0] + y * bv[1] + z * bv[2];
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
    }

    let invalidated = 0;
    const endClip = Math.min(VSM_CLIPMAP_COUNT - 1, Math.max(0, maxClip));
    for (let c = 0; c <= endClip; c++) {
      const ps = VSM_PAGE_SIZES_M[c];
      const u0 = Math.floor(minU / ps);
      const u1 = Math.floor(maxU / ps);
      const v0 = Math.floor(minV / ps);
      const v1 = Math.floor(maxV / ps);
      const ou = this.originsU[c];
      const ov = this.originsV[c];
      for (let wv = v0; wv <= v1; wv++) {
        if (wv < ov || wv >= ov + VSM_VIRTUAL_PAGES) continue;
        for (let wu = u0; wu <= u1; wu++) {
          if (wu < ou || wu >= ou + VSM_VIRTUAL_PAGES) continue;
          const entryIdx = c * VSM_CLIP_PAGE_COUNT + posMod(wv, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(wu, VSM_VIRTUAL_PAGES);
          const w = this.pageTableU32[entryIdx];
          if ((w & VSM_FLAG_RESIDENT) !== 0) {
            const slotIdx = ((w >>> 5) & 15) * VSM_PHYS_PAGES_X + (w & 31);
            const slot = this.slots[slotIdx];
            if (slot && slot.allocated && slot.clip === c && slot.worldU === wu && slot.worldV === wv && !slot.dirty) {
              slot.dirty = true;
              slot.staticValid = false;
              invalidated++;
            }
          }
        }
      }
    }
    return invalidated;
  }

  /** Mark visible camera-frustum terrain & canopy pages on CPU so frame 0 has zero missing shadows. */
  collectFrustumSeedPages(
    camera: THREE.PerspectiveCamera,
    sampleGroundY: (x: number, z: number) => number,
    outBitmask: Uint32Array,
    maxDistM = 0,
  ): void {
    const camPos = this._seedCamPos;
    const fwd = this._seedFwd;
    const right = this._seedRight;
    const up = this._seedUp;
    camera.updateMatrixWorld(false);
    camera.matrixWorld.extractBasis(right, up, fwd);
    fwd.negate();
    camera.getWorldPosition(camPos);

    const tanHalfV = Math.tan(((camera.fov || 55) * Math.PI) / 360);
    const tanHalfH = tanHalfV * Math.max(0.5, camera.aspect || 1.33);
    const bu = this.basis.basisU;
    const bv = this.basis.basisV;

    const markPoint = (px: number, py: number, pz: number, clip: number) => {
      const ps = VSM_PAGE_SIZES_M[clip];
      const wu = Math.floor((px * bu[0] + py * bu[1] + pz * bu[2]) / ps);
      const wv = Math.floor((px * bv[0] + py * bv[1] + pz * bv[2]) / ps);
      const ou = this.originsU[clip];
      const ov = this.originsV[clip];
      if (wu < ou || wu >= ou + VSM_VIRTUAL_PAGES || wv < ov || wv >= ov + VSM_VIRTUAL_PAGES) return;
      const idx = clip * VSM_CLIP_PAGE_COUNT + posMod(wv, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES + posMod(wu, VSM_VIRTUAL_PAGES);
      outBitmask[idx >>> 5] |= 1 << (idx & 31);
    };

    // Always seed immediate foreground ring around camera at Clip 0
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = camPos.x + dx * 3.5;
        const pz = camPos.z + dz * 3.5;
        const gy = sampleGroundY(px, pz);
        markPoint(px, gy, pz, 0);
      }
    }

    const rings = [3, 8, 15, 28, 52, 95, 180, 340];
    for (let r = 0; r < rings.length; r++) {
      const d = rings[r];
      if (maxDistM > 0 && d > maxDistM) continue;
      const clip = selectVsmClipmap(d);
      const hSpan = d * tanHalfH * 1.05 + 3;
      for (let s = -1; s <= 1; s++) {
        const uFrac = s * 0.75;
        const wx = camPos.x + fwd.x * d + right.x * hSpan * uFrac;
        const wz = camPos.z + fwd.z * d + right.z * hSpan * uFrac;
        const gy = sampleGroundY(wx, wz);
        markPoint(wx, gy, wz, clip);
        if (d >= 70) markPoint(wx, gy, wz, 4);
      }
    }
  }

  /**
   * Process requested virtual pages bitmask + pre-dirty resident pages:
   * handles LRU eviction, physical slot allocation, budget limiting, and batch coalescing.
   */
  processRequests(
    requestBitmask: Uint32Array,
    maxDirtyPagesPerFrame: number,
    freezePages: boolean,
  ): {
    batches: VsmDirtyBatch[];
    dirtyTilesCount: number;
    requestedCount: number;
    residentCount: number;
    cacheHits: number;
    cacheMisses: number;
    evictions: number;
    activeClipmapMin: number;
    activeClipmapMax: number;
  } {
    this.frameIndex++;
    const frame = this.frameIndex;

    const reqPages: { clip: number; wu: number; wv: number; entryIdx: number; priority: number }[] = [];
    const reqSet = new Set<number>();
    let clipMin = 4;
    let clipMax = 0;

    for (let wIdx = 0; wIdx < VSM_REQUEST_WORDS; wIdx++) {
      let mask = requestBitmask[wIdx] >>> 0;
      if (mask === 0) continue;
      while (mask !== 0) {
        const bit = 31 - Math.clz32(mask & -mask);
        mask &= mask - 1;
        const entryIdx = (wIdx << 5) | bit;
        const clip = Math.floor(entryIdx / VSM_CLIP_PAGE_COUNT);
        const rem = entryIdx - clip * VSM_CLIP_PAGE_COUNT;
        const wrapV = Math.floor(rem / VSM_VIRTUAL_PAGES);
        const wrapU = rem - wrapV * VSM_VIRTUAL_PAGES;
        const ou = this.originsU[clip];
        const ov = this.originsV[clip];
        // Reconstruct unwrapped integer virtual coordinates within [ou..ou+127]
        const wu = ou + posMod(wrapU - ou, VSM_VIRTUAL_PAGES);
        const wv = ov + posMod(wrapV - ov, VSM_VIRTUAL_PAGES);
        if (clip < clipMin) clipMin = clip;
        if (clip > clipMax) clipMax = clip;
        // Prioritize coarse fallback clip 4 on cold frames slightly while keeping clip 0..3 balanced.
        const cu = wu + 0.5 - (ou + VSM_VIRTUAL_PAGES * 0.5);
        const cv = wv + 0.5 - (ov + VSM_VIRTUAL_PAGES * 0.5);
        const distSq = cu * cu + cv * cv;
        reqPages.push({ clip, wu, wv, entryIdx, priority: (clip === 4 ? -200 : clip * 250) + distSq });
        reqSet.add(entryIdx);
      }
    }

    if (reqPages.length === 0) {
      clipMin = 0;
      clipMax = 0;
    }

    let cacheHits = 0;
    let cacheMisses = 0;
    let evictions = 0;
    const dirtyCandidates: VsmPhysicalSlot[] = [];
    const misses: typeof reqPages = [];

    // First pass: touch resident pages & queue any invalidated/dirty resident pages.
    for (let i = 0; i < reqPages.length; i++) {
      const r = reqPages[i];
      const w = this.pageTableU32[r.entryIdx];
      if ((w & VSM_FLAG_RESIDENT) !== 0) {
        const slotIdx = ((w >>> 5) & 15) * VSM_PHYS_PAGES_X + (w & 31);
        const slot = this.slots[slotIdx];
        if (slot && slot.allocated && slot.clip === r.clip && slot.worldU === r.wu && slot.worldV === r.wv) {
          slot.lastUsedFrame = frame;
          if (slot.dirty) {
            dirtyCandidates.push(slot);
            cacheMisses++;
          } else {
            cacheHits++;
          }
          continue;
        }
      }
      cacheMisses++;
      misses.push(r);
    }

    // Allocate free or LRU-evicted physical slots for missing visible pages first up to budget.
    if (!freezePages && misses.length > 0) {
      misses.sort((a, b) => a.priority - b.priority);
      let budgetLeft = Math.max(0, maxDirtyPagesPerFrame - dirtyCandidates.length);
      for (let i = 0; i < misses.length && budgetLeft > 0; i++) {
        const m = misses[i];
        // Double-check still non-resident
        if ((this.pageTableU32[m.entryIdx] & VSM_FLAG_RESIDENT) !== 0) continue;

        let chosen: VsmPhysicalSlot | null = null;
        let oldestFrame = Infinity;
        for (let sIdx = 0; sIdx < this.slots.length; sIdx++) {
          const s = this.slots[sIdx];
          if (!s.allocated) {
            chosen = s;
            break;
          }
          // Never evict a page used in this frame
          if (s.lastUsedFrame < frame && s.lastUsedFrame < oldestFrame) {
            oldestFrame = s.lastUsedFrame;
            chosen = s;
          }
        }
        if (!chosen) break;

        if (chosen.allocated) {
          evictions++;
          const oldIdx =
            chosen.clip * VSM_CLIP_PAGE_COUNT +
            posMod(chosen.worldV, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES +
            posMod(chosen.worldU, VSM_VIRTUAL_PAGES);
          const oldWord = this.pageTableU32[oldIdx];
          if ((oldWord & VSM_FLAG_RESIDENT) !== 0) {
            const oldSlotIdx = ((oldWord >>> 5) & 15) * VSM_PHYS_PAGES_X + (oldWord & 31);
            if (oldSlotIdx === chosen.slotIndex) {
              this.pageTableU32[oldIdx] = 0;
            }
          }
        }

        chosen.allocated = true;
        chosen.clip = m.clip;
        chosen.worldU = m.wu;
        chosen.worldV = m.wv;
        chosen.lastUsedFrame = frame;
        chosen.renderedFrame = frame;
        chosen.lastDynamicFrame = frame;
        chosen.dirty = true;
        chosen.staticValid = false;
        chosen.hasCanopy = false;
        chosen.meanTransmittance = 0;

        this.pageTableU32[m.entryIdx] = packVsmPageEntry({
          physX: chosen.physX,
          physY: chosen.physY,
          resident: true,
          dirtyRecent: true,
          hasCanopy: false,
          ageHeat: this.trackCacheHeat ? 255 : 0,
          meanTransmittance: 0,
        });

        dirtyCandidates.push(chosen);
        budgetLeft--;
      }
    }

    // Prioritize near clips & oldest rendered slots first when requested dirty pages overflow budget.
    if (dirtyCandidates.length > maxDirtyPagesPerFrame) {
      dirtyCandidates.sort((a, b) =>
        a.clip !== b.clip ? a.clip - b.clip : a.renderedFrame - b.renderedFrame,
      );
    }

    // Only use remaining budget for unrequested dirty resident pages (e.g. after markAllDirty()) so visible requests are never starved.
    if (!freezePages && dirtyCandidates.length < maxDirtyPagesPerFrame) {
      const unrequestedDirty: VsmPhysicalSlot[] = [];
      for (let i = 0; i < this.slots.length; i++) {
        const s = this.slots[i];
        if (s.allocated && s.dirty) {
          const idx =
            s.clip * VSM_CLIP_PAGE_COUNT +
            posMod(s.worldV, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES +
            posMod(s.worldU, VSM_VIRTUAL_PAGES);
          if (!reqSet.has(idx)) {
            unrequestedDirty.push(s);
          }
        }
      }
      if (unrequestedDirty.length > 0) {
        unrequestedDirty.sort((a, b) =>
          a.clip !== b.clip ? a.clip - b.clip : a.renderedFrame - b.renderedFrame,
        );
        const rem = maxDirtyPagesPerFrame - dirtyCandidates.length;
        const take = Math.min(rem, unrequestedDirty.length);
        for (let i = 0; i < take; i++) {
          dirtyCandidates.push(unrequestedDirty[i]);
        }
      }
    }

    // Trim dirtyCandidates if pre-existing dirty pages exceeded budget
    const renderList =
      freezePages
        ? []
        : dirtyCandidates.length > maxDirtyPagesPerFrame
          ? dirtyCandidates.slice(0, maxDirtyPagesPerFrame)
          : dirtyCandidates;

    for (let i = 0; i < renderList.length; i++) {
      renderList[i].dirty = false;
      renderList[i].renderedFrame = frame;
    }

    const batches = renderList.length > 0 ? coalesceDirtyBatches(renderList, this.basis) : [];
    this.syncPageTableBuffers();

    let residentCount = 0;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].allocated) residentCount++;
    }

    this.lastStats = {
      residentPages: residentCount,
      requestedPages: reqPages.length,
      dirtyPagesThisFrame: renderList.length,
      batchCount: batches.length,
      cacheHits,
      cacheMisses,
      evictions,
      activeClipmapMin: clipMin,
      activeClipmapMax: clipMax,
    };

    return {
      batches,
      dirtyTilesCount: renderList.length,
      requestedCount: reqPages.length,
      residentCount,
      cacheHits,
      cacheMisses,
      evictions,
      activeClipmapMin: clipMin,
      activeClipmapMax: clipMax,
    };
  }

  /**
   * Select near-field (`Clip 0..1`) resident slots needing wind-animated foliage updates.
   * - `"static"`: returns `[]`.
   * - `"refresh"`: call BEFORE `processRequests`; dirties oldest visible `Clip 0` & canopy `Clip 1` slots.
   * - `"split"`: call AFTER `processRequests`; coalesces visible non-dirty `Clip 0` (every frame) +
   *   `Clip 1` (even frames) slots with valid cached static depth into `VsmDirtyBatch[]`.
   */
  collectDynamicWindPages(opts: {
    dynamicMode: VsmDynamicMode;
    windSpeed: number;
    freezePages: boolean;
    maxDirtyPagesPerFrame: number;
  }): { batches: VsmDirtyBatch[]; tileCount: number } {
    const { dynamicMode, windSpeed, freezePages, maxDirtyPagesPerFrame } = opts;
    if (dynamicMode === "static" || freezePages || windSpeed <= 0.15) {
      return { batches: [], tileCount: 0 };
    }

    const fNow = this.frameIndex;
    const recentCutoff = Math.max(0, fNow - 1);
    const selected: VsmPhysicalSlot[] = [];

    if (dynamicMode === "refresh") {
      for (let i = 0; i < this.slots.length; i++) {
        const s = this.slots[i];
        if (!s.allocated || s.dirty || s.lastUsedFrame < recentCutoff) continue;
        if (s.clip === 0 || (s.clip === 1 && s.hasCanopy)) {
          selected.push(s);
        }
      }
      if (selected.length === 0) return { batches: [], tileCount: 0 };
      selected.sort((a, b) =>
        a.clip !== b.clip ? a.clip - b.clip : a.lastDynamicFrame - b.lastDynamicFrame,
      );
      const cap = Math.min(16, Math.max(6, maxDirtyPagesPerFrame >>> 2));
      const picked = selected.length > cap ? selected.slice(0, cap) : selected;
      for (let i = 0; i < picked.length; i++) {
        picked[i].dirty = true;
        picked[i].lastDynamicFrame = fNow;
      }
      return { batches: [], tileCount: picked.length };
    }

    const includeClip1 = (fNow & 1) === 0;
    const hasTreeCasters = this.dynamicCasterCount > 0;
    const clip0Slots: VsmPhysicalSlot[] = [];
    const clip1Slots: VsmPhysicalSlot[] = [];
    const clip2Slots: VsmPhysicalSlot[] = [];
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.allocated || s.dirty || !s.staticValid || s.lastUsedFrame < recentCutoff) continue;
      if (s.clip === 0) {
        if (!hasTreeCasters || this.tileIntersectsDynamicCaster(0, s.worldU, s.worldV)) {
          clip0Slots.push(s);
        }
      } else if (includeClip1 && s.clip === 1) {
        if (!hasTreeCasters || this.tileIntersectsDynamicCaster(1, s.worldU, s.worldV)) {
          clip1Slots.push(s);
        }
      } else if (includeClip1 && s.clip === 2) {
        if (hasTreeCasters && this.tileIntersectsDynamicCaster(2, s.worldU, s.worldV)) {
          clip2Slots.push(s);
        }
      }
    }

    // Also include close foreground Clip 0 pages near focus for near swaying flora when trees didn't fill Clip 0.
    if (clip0Slots.length === 0 && hasTreeCasters) {
      const bu = this.basis.basisU;
      const bv = this.basis.basisV;
      const fu = this.focusWorld[0] * bu[0] + this.focusWorld[1] * bu[1] + this.focusWorld[2] * bu[2];
      const fv = this.focusWorld[0] * bv[0] + this.focusWorld[1] * bv[1] + this.focusWorld[2] * bv[2];
      for (let i = 0; i < this.slots.length; i++) {
        const s = this.slots[i];
        if (!s.allocated || s.dirty || !s.staticValid || s.lastUsedFrame < recentCutoff || s.clip !== 0) continue;
        const dx = s.worldU + 0.5 - fu;
        const dy = s.worldV + 0.5 - fv;
        if (dx * dx + dy * dy <= 100) {
          clip0Slots.push(s);
        }
      }
    }

    const batches: VsmDirtyBatch[] = [];
    const pickedTiles: VsmPhysicalSlot[] = [];
    const capPerClip = Math.min(64, Math.max(16, maxDirtyPagesPerFrame));

    const pickDensestBatch = (pool: VsmPhysicalSlot[]) => {
      if (pool.length === 0) return;
      const sorted =
        pool.length > capPerClip
          ? [...pool].sort((a, b) => a.lastDynamicFrame - b.lastDynamicFrame).slice(0, capPerClip)
          : pool;
      const coalesced = coalesceDirtyBatches(sorted, this.basis);
      if (coalesced.length === 0) return;
      coalesced.sort((a, b) => b.tiles.length - a.tiles.length);
      const best = coalesced[0];
      batches.push(best);
      for (let i = 0; i < best.tiles.length; i++) {
        const slot = this.slots[best.tiles[i].slotIndex];
        if (slot) {
          slot.lastDynamicFrame = fNow;
          slot.renderedFrame = fNow;
          pickedTiles.push(slot);
        }
      }
    };

    pickDensestBatch(clip0Slots);
    pickDensestBatch(clip1Slots);
    // Fallback to 1 Clip 2 batch on even frames only when neither Clip 0 nor Clip 1 hit any dynamic caster (e.g. overlook vista).
    if (batches.length === 0 && includeClip1 && clip2Slots.length > 0) {
      pickDensestBatch(clip2Slots);
    }

    if (batches.length === 0) return { batches: [], tileCount: 0 };
    return { batches, tileCount: pickedTiles.length };
  }

  /** Sync CPU slot state + optional ageHeat into `pageTableU32` and `pageTableRgba8` (`128x640`). Returns true if any entry changed. */
  syncPageTableBuffers(includeAgeHeat = this.trackCacheHeat): boolean {
    const frame = this.frameIndex;
    let changed = false;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.allocated) continue;
      const idx =
        s.clip * VSM_CLIP_PAGE_COUNT +
        posMod(s.worldV, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES +
        posMod(s.worldU, VSM_VIRTUAL_PAGES);
      const age = includeAgeHeat ? Math.max(0, frame - s.renderedFrame) : 0;
      const ageHeat = includeAgeHeat ? Math.max(0, 255 - age * 12) : 0;
      const dirtyRecent = includeAgeHeat ? age <= 1 || s.dirty : s.dirty;
      const word = packVsmPageEntry({
        physX: s.physX,
        physY: s.physY,
        resident: true,
        dirtyRecent,
        hasCanopy: s.hasCanopy,
        ageHeat,
        meanTransmittance: s.meanTransmittance,
      });
      if (this.pageTableU32[idx] !== word) {
        this.pageTableU32[idx] = word;
        changed = true;
      }
    }

    if (!changed) return false;
    for (let k = 0; k < VSM_PAGE_TABLE_WORDS; k++) {
      const w = this.pageTableU32[k];
      const o = k * 4;
      if ((w & VSM_FLAG_RESIDENT) === 0) {
        this.pageTableRgba8[o] = 255;
        this.pageTableRgba8[o + 1] = 255;
        this.pageTableRgba8[o + 2] = 0;
        this.pageTableRgba8[o + 3] = 0;
      } else {
        const physX = w & 31;
        const physY = (w >>> 5) & 15;
        const dirtyBit = (w & VSM_FLAG_DIRTY_RECENT) !== 0 ? 1 : 0;
        const canopyBit = (w & VSM_FLAG_HAS_CANOPY) !== 0 ? 2 : 0;
        const heat6 = ((w >>> 14) & 63) << 2;
        this.pageTableRgba8[o] = physX;
        this.pageTableRgba8[o + 1] = physY;
        this.pageTableRgba8[o + 2] = dirtyBit | canopyBit | heat6;
        this.pageTableRgba8[o + 3] = (w >>> 20) & 255;
      }
    }
    return true;
  }

  /**
   * Pure CPU lookup mirroring WGSL receiver clipmap selection + 1-level fallback.
   */
  lookupVsmPage(
    worldPos: readonly [number, number, number],
    camPos: readonly [number, number, number],
  ): {
    found: boolean;
    clip: number;
    physX: number;
    physY: number;
    localU: number;
    localV: number;
    texelX: number;
    texelY: number;
    worldU: number;
    worldV: number;
  } {
    const dist = Math.hypot(worldPos[0] - camPos[0], worldPos[1] - camPos[1], worldPos[2] - camPos[2]);
    const c0 = selectVsmClipmap(dist);
    const bu = this.basis.basisU;
    const bv = this.basis.basisV;
    const pu = worldPos[0] * bu[0] + worldPos[1] * bu[1] + worldPos[2] * bu[2];
    const pv = worldPos[0] * bv[0] + worldPos[1] * bv[1] + worldPos[2] * bv[2];

    for (let step = 0; step <= 4 - c0; step++) {
      const c = c0 + step;
      const ps = VSM_PAGE_SIZES_M[c];
      const fu = pu / ps;
      const fv = pv / ps;
      const wu = Math.floor(fu);
      const wv = Math.floor(fv);
      const ou = this.originsU[c];
      const ov = this.originsV[c];
      if (wu < ou || wu >= ou + VSM_VIRTUAL_PAGES || wv < ov || wv >= ov + VSM_VIRTUAL_PAGES) continue;
      const entryIdx =
        c * VSM_CLIP_PAGE_COUNT +
        posMod(wv, VSM_VIRTUAL_PAGES) * VSM_VIRTUAL_PAGES +
        posMod(wu, VSM_VIRTUAL_PAGES);
      const entry = unpackVsmPageEntry(this.pageTableU32[entryIdx]);
      if (!entry.resident) continue;
      const slot = this.slots[entry.physY * VSM_PHYS_PAGES_X + entry.physX];
      if (!slot || !slot.allocated || slot.worldU !== wu || slot.worldV !== wv) continue;
      const localU = fu - wu;
      const localV = fv - wv;
      return {
        found: true,
        clip: c,
        physX: entry.physX,
        physY: entry.physY,
        localU,
        localV,
        texelX: entry.physX * VSM_PAGE_RES + VSM_PAGE_BORDER + localU * VSM_PAGE_ACTIVE_RES,
        texelY: entry.physY * VSM_PAGE_RES + VSM_PAGE_BORDER + localV * VSM_PAGE_ACTIVE_RES,
        worldU: wu,
        worldV: wv,
      };
    }

    return {
      found: false,
      clip: c0,
      physX: 0,
      physY: 0,
      localU: 0,
      localV: 0,
      texelX: 0,
      texelY: 0,
      worldU: 0,
      worldV: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// WGSL Compute Shaders (all <= 2 storage buffers, <= 2 textures)
// ---------------------------------------------------------------------------

const VSM_MARK_SHARED_WGSL = /* wgsl */ `
struct VsmMarkUniforms {
  invViewProj: mat4x4f,
  camPosAndRev: vec4f, // xyz, w = reversedDepth (0|1)
  basisU: vec4f,
  basisV: vec4f,
  origins: array<vec4i, 5>, // xy = (originU, originV)
  invPageSizes: array<vec4f, 5>, // x = 1 / pageSize
  dims: vec4u, // x = width, y = height
}

@group(0) @binding(0) var<uniform> u: VsmMarkUniforms;
@group(0) @binding(1) var<storage, read_write> requestMask: array<atomic<u32>>;
@group(0) @binding(2) var depthTex: texture_depth_2d;

fn posModI32(n: i32, m: i32) -> i32 {
  let r = n % m;
  return select(r, r + m, r < 0);
}

fn computePageBit(worldPos: vec3f, useFallback: bool) -> i32 {
  let dist = length(worldPos - u.camPosAndRev.xyz);
  let maxDist = bitcast<f32>(u.dims.z);
  if (maxDist > 0.0 && dist > maxDist) {
    return -1;
  }
  let baseC = clamp(i32(floor(log2(max(dist * 0.2, 1.0)))), 0, 4);
  let c = select(baseC, min(baseC + 1, 4), useFallback);
  let pu = dot(worldPos, u.basisU.xyz) * u.invPageSizes[c].x;
  let pv = dot(worldPos, u.basisV.xyz) * u.invPageSizes[c].x;
  let wu = i32(floor(pu));
  let wv = i32(floor(pv));
  let ou = u.origins[c].x;
  let ov = u.origins[c].y;
  if (wu < ou || wu >= ou + 128 || wv < ov || wv >= ov + 128) {
    return -1;
  }
  let wrapU = posModI32(wu, 128);
  let wrapV = posModI32(wv, 128);
  return c * 16384 + wrapV * 128 + wrapU;
}
`;

export const VSM_MARK_PAGES_TIER_A_WGSL = /* wgsl */ `
enable subgroups;

${VSM_MARK_SHARED_WGSL}

fn firstSetLane(m: vec4u) -> u32 {
  if (m.x != 0u) { return countTrailingZeros(m.x); }
  if (m.y != 0u) { return 32u + countTrailingZeros(m.y); }
  if (m.z != 0u) { return 64u + countTrailingZeros(m.z); }
  if (m.w != 0u) { return 96u + countTrailingZeros(m.w); }
  return 0u;
}

fn emitBitSubgroup(bitIdx: i32, sgId: u32) {
  let valid = bitIdx >= 0;
  let mask0 = subgroupBallot(valid);
  let lane0 = firstSetLane(mask0);
  // Keep subgroupShuffle in strictly uniform top-level control flow for WGSL validation.
  let v0 = subgroupShuffle(bitIdx, lane0);
  if (any(mask0 != vec4u(0u))) {
    if (sgId == lane0) {
      let idx0 = u32(v0);
      atomicOr(&requestMask[idx0 >> 5u], 1u << (idx0 & 31u));
    }
    if (valid && bitIdx != v0) {
      let idxR = u32(bitIdx);
      atomicOr(&requestMask[idxR >> 5u], 1u << (idxR & 31u));
    }
  }
}

@compute @workgroup_size(8, 8, 1)
fn main(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(subgroup_invocation_id) sgId: u32,
) {
  var bit0: i32 = -1;
  if (gid.x < u.dims.x && gid.y < u.dims.y) {
    let d = textureLoad(depthTex, vec2i(gid.xy), 0);
    let rev = u.camPosAndRev.w > 0.5;
    let isSky = select(d >= 0.99999, d <= 1e-5, rev);
    if (!isSky) {
      let uv = (vec2f(gid.xy) + vec2f(0.5)) / vec2f(u.dims.xy);
      let ndcX = uv.x * 2.0 - 1.0;
      let ndcY = 1.0 - uv.y * 2.0;
      let clipP = vec4f(ndcX, ndcY, d, 1.0);
      let wp = u.invViewProj * clipP;
      let worldPos = wp.xyz / max(abs(wp.w), 1e-5) * sign(wp.w);
      bit0 = computePageBit(worldPos, false);
    }
  }
  emitBitSubgroup(bit0, sgId);
}
`;

export const VSM_MARK_PAGES_TIER_B_WGSL = /* wgsl */ `
${VSM_MARK_SHARED_WGSL}

var<workgroup> wgWordCache: array<u32, 64>;

@compute @workgroup_size(8, 8, 1)
fn main(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) lidx: u32,
) {
  let validPx = gid.x < u.dims.x && gid.y < u.dims.y;
  var bit0: i32 = -1;
  if (validPx) {
    let d = textureLoad(depthTex, vec2i(gid.xy), 0);
    let rev = u.camPosAndRev.w > 0.5;
    let isSky = select(d >= 0.99999, d <= 1e-5, rev);
    if (!isSky) {
      let uv = (vec2f(gid.xy) + vec2f(0.5)) / vec2f(u.dims.xy);
      let ndcX = uv.x * 2.0 - 1.0;
      let ndcY = 1.0 - uv.y * 2.0;
      let clipP = vec4f(ndcX, ndcY, d, 1.0);
      let wp = u.invViewProj * clipP;
      let worldPos = wp.xyz / max(abs(wp.w), 1e-5) * sign(wp.w);
      bit0 = computePageBit(worldPos, false);
    }
  }
  wgWordCache[lidx] = select(0xffffffffu, u32(bit0), bit0 >= 0);
  workgroupBarrier();
  let c0 = wgWordCache[lidx];
  if (c0 != 0xffffffffu) {
    // Only emit if no earlier thread in the workgroup carries the identical bit index.
    var dup = false;
    for (var k: u32 = 0u; k < lidx; k = k + 1u) {
      if (wgWordCache[k] == c0) {
        dup = true;
        break;
      }
    }
    if (!dup) {
      atomicOr(&requestMask[c0 >> 5u], 1u << (c0 & 31u));
    }
  }
}
`;

export const VSM_COPY_TILES_WGSL = /* wgsl */ `
struct CopyTileDesc {
  info: vec4u, // x = slotIndex, y = physX, z = physY, w = localTileY << 16 | localTileX
  worldUV: vec4f,
}

@group(0) @binding(0) var<storage, read> dirtyTiles: array<CopyTileDesc>;
@group(0) @binding(1) var scratchDepthTex: texture_depth_2d;

struct VsCopyOut {
  @builtin(position) clipPos: vec4f,
  @location(0) @interpolate(flat) tileDelta: vec2i,
}

@vertex
fn vsCopy(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VsCopyOut {
  let corners = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
    vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0),
  );
  let uv = corners[vid];
  let tile = dirtyTiles[iid];
  let dstX = f32(tile.info.y * 128u);
  let dstY = f32(tile.info.z * 128u);
  let srcX = i32((tile.info.w & 0xffffu) * 126u);
  let srcY = i32((tile.info.w >> 16u) * 126u);

  let px = dstX + uv.x * 128.0;
  let py = dstY + uv.y * 128.0;
  let ndcX = (px / 4096.0) * 2.0 - 1.0;
  let ndcY = 1.0 - (py / 2048.0) * 2.0;

  var out: VsCopyOut;
  out.clipPos = vec4f(ndcX, ndcY, 0.0, 1.0);
  out.tileDelta = vec2i(srcX - i32(tile.info.y * 128u), srcY - i32(tile.info.z * 128u));
  return out;
}

@fragment
fn fsCopy(in: VsCopyOut) -> @builtin(frag_depth) f32 {
  let srcPx = clamp(vec2i(in.clipPos.xy) + in.tileDelta, vec2i(0), vec2i(1023, 1023));
  return textureLoad(scratchDepthTex, srcPx, 0);
}
`;

export const VSM_LOAD_STATIC_TILES_WGSL = /* wgsl */ `
struct CopyTileDesc {
  info: vec4u, // x = slotIndex, y = physX, z = physY, w = localTileY << 16 | localTileX
  worldUV: vec4f,
}

@group(0) @binding(0) var<storage, read> dirtyTiles: array<CopyTileDesc>;
@group(0) @binding(1) var staticPhysDepthTex: texture_depth_2d;

struct VsLoadOut {
  @builtin(position) clipPos: vec4f,
  @location(0) @interpolate(flat) tileDelta: vec2i,
}

@vertex
fn vsLoadStatic(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VsLoadOut {
  let corners = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
    vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0),
  );
  let uv = corners[vid];
  let tile = dirtyTiles[iid];
  let srcX = i32((tile.info.w & 0xffffu) * 126u);
  let srcY = i32((tile.info.w >> 16u) * 126u);
  let dstX = i32(tile.info.y * 128u);
  let dstY = i32(tile.info.z * 128u);

  let px = f32(srcX) + uv.x * 128.0;
  let py = f32(srcY) + uv.y * 128.0;
  let ndcX = (px / 1024.0) * 2.0 - 1.0;
  let ndcY = 1.0 - (py / 1024.0) * 2.0;

  var out: VsLoadOut;
  out.clipPos = vec4f(ndcX, ndcY, 0.0, 1.0);
  out.tileDelta = vec2i(dstX - srcX, dstY - srcY);
  return out;
}

@fragment
fn fsLoadStatic(in: VsLoadOut) -> @builtin(frag_depth) f32 {
  let physPx = clamp(vec2i(in.clipPos.xy) + in.tileDelta, vec2i(0), vec2i(4095, 2047));
  return textureLoad(staticPhysDepthTex, physPx, 0);
}
`;

export const VSM_CANOPY_TRANSMIT_WGSL = /* wgsl */ `
struct VsmTransmitUniforms {
  basisU: vec4f,         // xyz = basisU, w = zAnchor
  basisV: vec4f,         // xyz = basisV, w = depthSpan (2 * VSM_DEPTH_HALF)
  sunAndFlags: vec4f,    // xyz = sunDir, w = reversedDepth (0|1)
  canopyBounds: vec4f,   // x0, z0, 1/width, 1/depth
  tileInfo: vec4u,       // x = tileCount, y = transmitOffsetWords, z = canopyEnabled (0|1), w = unused
  groundAndScale: vec4f, // x = anchorGroundY, y..w unused
}

struct DirtyTileDesc {
  info: vec4u,   // x = slotIndex, y = physX, z = physY, w = localTileY << 16 | localTileX
  worldUV: vec4f // x = worldU, y = worldV, z = pageSize, w = 0
}

@group(0) @binding(0) var<uniform> u: VsmTransmitUniforms;
@group(0) @binding(1) var<storage, read> dirtyTiles: array<DirtyTileDesc>;
@group(0) @binding(2) var<storage, read_write> vsmState: array<u32>;
@group(0) @binding(3) var vsmPhysicalDepth: texture_depth_2d;
@group(0) @binding(4) var canopyTex: texture_2d<f32>;
@group(0) @binding(5) var linClamp: sampler;

fn computeSingleTexelTransmittance(tile: DirtyTileDesc, tx: u32, ty: u32) -> u32 {
  if (u.tileInfo.z == 0u) {
    return 0u;
  }
  let basePx = vec2i(
    i32(tile.info.y * 128u + 1u + ((tx * 126u) >> 6u)),
    i32(tile.info.z * 128u + 1u + ((ty * 126u) >> 6u)),
  );
  let minPx = vec2i(i32(tile.info.y * 128u + 1u), i32(tile.info.z * 128u + 1u));
  let maxPx = minPx + vec2i(125, 125);
  let rev = u.sunAndFlags.w > 0.5;
  let depthSpan = u.basisV.w;

  // Approximate world XZ beneath sun ray at tile height for canopy shelter check.
  let lu = (f32(tx) + 0.5) / 64.0;
  let lv = (f32(ty) + 0.5) / 64.0;
  let uCoord = (tile.worldUV.x + lu) * tile.worldUV.z;
  let vCoord = (tile.worldUV.y + lv) * tile.worldUV.z;
  let lightPlaneP = u.basisU.xyz * uCoord + u.basisV.xyz * vCoord + u.sunAndFlags.xyz * u.basisU.w;
  let groundY = u.groundAndScale.x;
  let tGround = (groundY - lightPlaneP.y) / max(0.08, u.sunAndFlags.y);
  let groundXZ = lightPlaneP.xz + u.sunAndFlags.xz * tGround;
  let canUv = clamp(
    vec2f((groundXZ.x - u.canopyBounds.x) * u.canopyBounds.z, (groundXZ.y - u.canopyBounds.y) * u.canopyBounds.w),
    vec2f(0.001),
    vec2f(0.999),
  );
  let canSample = textureSampleLevel(canopyTex, linClamp, canUv, 0.0);
  let shelter = canSample.r;
  let conifer = canSample.a;
  let gate = smoothstep(0.10, 0.50, shelter);
  if (gate <= 0.001) {
    return 0u;
  }

  // 8 taps (2x2 center + 4 surrounding +/- 2 texels) inside same physical page.
  let offsets = array<vec2i, 8>(
    vec2i(0, 0), vec2i(1, 0), vec2i(0, 1), vec2i(1, 1),
    vec2i(-2, 0), vec2i(3, 0), vec2i(0, -2), vec2i(0, 3),
  );
  var depths: array<f32, 8>;
  var hits: u32 = 0u;
  var skyCount: u32 = 0u;
  var minDepthM: f32 = 1e9;
  var maxDepthM: f32 = -1e9;

  for (var i: u32 = 0u; i < 8u; i = i + 1u) {
    let px = clamp(basePx + offsets[i], minPx, maxPx);
    let z = textureLoad(vsmPhysicalDepth, px, 0);
    let isHit = select((z < 0.9995), (z > 0.0005), rev);
    if (!isHit) {
      depths[i] = -1.0;
      skyCount = skyCount + 1u;
    } else {
      let linM = select(z, 1.0 - z, rev) * depthSpan;
      depths[i] = linM;
      minDepthM = min(minDepthM, linM);
      maxDepthM = max(maxDepthM, linM);
      hits = hits + 1u;
    }
  }

  if (hits == 0u) {
    return 0u;
  }

  var multiLayer: u32 = 0u;
  for (var i: u32 = 0u; i < 8u; i = i + 1u) {
    if (depths[i] >= 0.0 && (depths[i] - minDepthM) > 1.35) {
      multiLayer = multiLayer + 1u;
    }
  }

  let skyFrac = f32(skyCount) * 0.125;
  let layerFrac = f32(multiLayer) * 0.125;
  let spreadFactor = clamp((max(0.0, maxDepthM - minDepthM) - 0.9) / 3.6, 0.0, 1.0);
  let porosity = clamp(skyFrac * 1.15 + layerFrac * 0.55 + spreadFactor * 0.35, 0.0, 1.0);
  if (porosity <= 0.03) {
    return 0u;
  }

  let sigma = 2.0 + conifer * 0.85;
  let rawT = exp(-sigma * (1.0 - porosity * 0.68));
  let trans = clamp(rawT * gate, 0.0, 0.42);
  return u32(round(trans * 255.0));
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let tileIdx = gid.z;
  if (tileIdx >= u.tileInfo.x || gid.x >= 16u || gid.y >= 64u) {
    return;
  }
  let tile = dirtyTiles[tileIdx];
  let tx0 = gid.x * 4u;
  let ty = gid.y;
  let b0 = computeSingleTexelTransmittance(tile, tx0 + 0u, ty);
  let b1 = computeSingleTexelTransmittance(tile, tx0 + 1u, ty);
  let b2 = computeSingleTexelTransmittance(tile, tx0 + 2u, ty);
  let b3 = computeSingleTexelTransmittance(tile, tx0 + 3u, ty);
  let packed = (b0 & 255u) | ((b1 & 255u) << 8u) | ((b2 & 255u) << 16u) | ((b3 & 255u) << 24u);
  let wordIdx = u.tileInfo.y + tile.info.x * 1024u + ty * 16u + gid.x;
  vsmState[wordIdx] = packed;
}
`;

// ---------------------------------------------------------------------------
// Raw WebGPU Compute & Atlas Transfer Engine (`BiomeVsmRenderer`)
// ---------------------------------------------------------------------------

export interface VsmBatchPrepResult {
  batches: VsmDirtyBatch[];
  dynamicBatches: VsmDirtyBatch[];
  dirtyTilesCount: number;
  dynamicTilesCount: number;
  maxPageSize: number;
}

export class BiomeVsmRenderer {
  readonly device: GPUDevice;
  readonly depthHalfM: number;
  readonly hasSubgroups: boolean;
  readonly hasTimestampQuery: boolean;
  readonly manager: VsmPageManagerCpu;

  readonly vsmScratchDepthTex: THREE.DepthTexture;
  readonly vsmScratchDepthRt: THREE.RenderTarget;
  readonly vsmMarkDepthTex: THREE.DepthTexture;
  readonly vsmMarkDepthRt: THREE.RenderTarget;
  vsmStaticPhysicalDepthTex: THREE.DepthTexture | null = null;
  vsmStaticPhysicalRt: THREE.RenderTarget | null = null;
  readonly vsmOrthoCamera: THREE.OrthographicCamera;
  readonly vsmCullCamera: THREE.PerspectiveCamera;

  private readonly stateGpuBuf: GPUBuffer;
  private readonly requestMaskBuf: GPUBuffer;
  private readonly dirtyTilesBuf: GPUBuffer;
  private readonly markUniformBuf: GPUBuffer;
  private readonly transmitUniformBuf: GPUBuffer;
  private readonly readbackRing: [GPUBuffer, GPUBuffer];
  private readonly readbackInFlight: [boolean, boolean] = [false, false];
  private readonly latestGpuRequestMask = new Uint32Array(VSM_REQUEST_WORDS);
  private readonly combinedRequestMask = new Uint32Array(VSM_REQUEST_WORDS);
  private readbackWriteIdx = 0;

  private readonly querySet: GPUQuerySet | null = null;
  private readonly queryResolveBuf: GPUBuffer | null = null;
  private readonly queryReadBuf: GPUBuffer | null = null;
  private queryReadInFlight = false;
  private hasMarkPassTs = false;
  private hasTransmitPassTs = false;
  private lastMarkGpuMs = 0;
  private lastTransmitGpuMs = 0;
  private lastRenderCpuMs = 0;
  private usedTier: "A" | "B" = "B";
  private pageTableDirty = true;

  private readonly markUniformData = new ArrayBuffer(320);
  private readonly markUniformF32 = new Float32Array(this.markUniformData);
  private readonly markUniformI32 = new Int32Array(this.markUniformData);
  private readonly markUniformU32 = new Uint32Array(this.markUniformData);

  private readonly transmitUniformData = new ArrayBuffer(128);
  private readonly transmitUniformF32 = new Float32Array(this.transmitUniformData);
  private readonly transmitUniformU32 = new Uint32Array(this.transmitUniformData);

  private readonly dirtyTilesStaging = new ArrayBuffer(VSM_PHYS_PAGE_COUNT * 32);
  private readonly dirtyTilesU32 = new Uint32Array(this.dirtyTilesStaging);
  private readonly dirtyTilesF32 = new Float32Array(this.dirtyTilesStaging);

  private readonly markBgl: GPUBindGroupLayout;
  private readonly markPipeTierA: GPUComputePipeline | null = null;
  private readonly markPipeTierB: GPUComputePipeline;
  private markDepthBound: GPUTextureView | null = null;
  private markDepthSrcTex: GPUTexture | null = null;
  private markBg: GPUBindGroup | null = null;

  private readonly transmitBgl: GPUBindGroupLayout;
  private readonly transmitPipe: GPUComputePipeline;
  private readonly copyTilesBgl: GPUBindGroupLayout;
  private readonly copyTilesPipe: GPURenderPipeline;
  private readonly loadStaticBgl: GPUBindGroupLayout;
  private readonly loadStaticPipe: GPURenderPipeline;
  private readonly linClampSampler: GPUSampler;
  private transmitPhysView: GPUTextureView | null = null;
  private transmitCanopyView: GPUTextureView | null = null;
  private transmitPhysTexRef: GPUTexture | null = null;
  private transmitCanopyTexRef: GPUTexture | null = null;
  private transmitBg: GPUBindGroup | null = null;
  private copyScratchTexRef: GPUTexture | null = null;
  private copyScratchView: GPUTextureView | null = null;
  private copyTilesBg: GPUBindGroup | null = null;
  private staticPhysTexRef: GPUTexture | null = null;
  private staticPhysView: GPUTextureView | null = null;
  private loadStaticBg: GPUBindGroup | null = null;
  private scratchTargetTexRef: GPUTexture | null = null;
  private scratchTargetView: GPUTextureView | null = null;

  private readonly _invVP = new THREE.Matrix4();
  private readonly _vpTmp = new THREE.Matrix4();
  private readonly _camPos = new THREE.Vector3();
  private readonly _sunTmp = new THREE.Vector3();
  private lastDebugMode: VsmDebugMode = DEFAULT_VSM_DETAIL.debugMode;
  private scratchInitialized = false;
  private markDepthInitialized = false;
  private physInitialized = false;
  private staticPhysInitialized = false;
  private activeDynamicMode: VsmDynamicMode = "static";
  private lastDynamicTilesCount = 0;
  private lastStaticBatchesCount = 0;
  private lastDynamicBatchesCount = 0;
  private disposed = false;

  constructor(device: GPUDevice, opts?: { depthHalfM?: number; zAnchorHysteresisM?: number }) {
    this.device = device;
    this.depthHalfM = Math.max(VSM_DEPTH_HALF, opts?.depthHalfM ?? VSM_DEPTH_HALF);
    this.manager = new VsmPageManagerCpu({ zAnchorHysteresisM: opts?.zAnchorHysteresisM ?? 48 });
    this.hasSubgroups = device.features.has("subgroups");
    this.hasTimestampQuery = device.features.has("timestamp-query");

    this.vsmScratchDepthTex = new THREE.DepthTexture(VSM_SCRATCH_RES, VSM_SCRATCH_RES);
    this.vsmScratchDepthTex.type = THREE.FloatType;
    this.vsmScratchDepthTex.generateMipmaps = false;
    this.vsmScratchDepthRt = new THREE.RenderTarget(VSM_SCRATCH_RES, VSM_SCRATCH_RES, {
      count: 0,
      samples: 0,
      depthBuffer: true,
      depthTexture: this.vsmScratchDepthTex,
    });
    this.vsmMarkDepthTex = new THREE.DepthTexture(256, 128);
    this.vsmMarkDepthTex.type = THREE.FloatType;
    this.vsmMarkDepthTex.generateMipmaps = false;
    this.vsmMarkDepthRt = new THREE.RenderTarget(256, 128, {
      count: 0,
      samples: 0,
      depthBuffer: true,
      depthTexture: this.vsmMarkDepthTex,
    });
    this.vsmOrthoCamera = new THREE.OrthographicCamera(-64, 64, 64, -64, 1, 1 + 2 * this.depthHalfM);
    this.vsmCullCamera = new THREE.PerspectiveCamera(78, 1, 1, 620);

    this.stateGpuBuf = device.createBuffer({
      label: "vsm-state-buf",
      size: VSM_STATE_WORDS * 4,
      usage: GPU_BUF.STORAGE | GPU_BUF.COPY_SRC | GPU_BUF.COPY_DST,
    });
    this.requestMaskBuf = device.createBuffer({
      label: "vsm-request-mask",
      size: VSM_REQUEST_WORDS * 4,
      usage: GPU_BUF.STORAGE | GPU_BUF.COPY_SRC | GPU_BUF.COPY_DST,
    });
    this.dirtyTilesBuf = device.createBuffer({
      label: "vsm-dirty-tiles",
      size: VSM_PHYS_PAGE_COUNT * 32,
      usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
    });
    this.markUniformBuf = device.createBuffer({
      label: "vsm-mark-uniform",
      size: 320,
      usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
    });
    this.transmitUniformBuf = device.createBuffer({
      label: "vsm-transmit-uniform",
      size: 128,
      usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
    });
    this.readbackRing = [
      device.createBuffer({
        label: "vsm-req-read0",
        size: VSM_REQUEST_WORDS * 4,
        usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
      }),
      device.createBuffer({
        label: "vsm-req-read1",
        size: VSM_REQUEST_WORDS * 4,
        usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
      }),
    ];

    if (this.hasTimestampQuery) {
      this.querySet = device.createQuerySet({ label: "vsm-ts", type: "timestamp", count: 4 });
      this.queryResolveBuf = device.createBuffer({
        label: "vsm-ts-resolve",
        size: 32,
        usage: GPU_BUF.QUERY_RESOLVE | GPU_BUF.COPY_SRC,
      });
      this.queryReadBuf = device.createBuffer({
        label: "vsm-ts-read",
        size: 32,
        usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
      });
    }

    this.linClampSampler = device.createSampler({
      label: "vsm-lin-clamp",
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });

    this.markBgl = device.createBindGroupLayout({
      label: "vsm-mark-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPU_STAGE_COMPUTE, buffer: { type: "storage" } },
        { binding: 2, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "depth" } },
      ],
    });
    if (this.hasSubgroups) {
      this.markPipeTierA = device.createComputePipeline({
        label: "vsm-mark-tierA",
        layout: device.createPipelineLayout({ bindGroupLayouts: [this.markBgl] }),
        compute: {
          module: device.createShaderModule({ label: "vsm-mark-tierA-mod", code: VSM_MARK_PAGES_TIER_A_WGSL }),
          entryPoint: "main",
        },
      });
    }
    this.markPipeTierB = device.createComputePipeline({
      label: "vsm-mark-tierB",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.markBgl] }),
      compute: {
        module: device.createShaderModule({ label: "vsm-mark-tierB-mod", code: VSM_MARK_PAGES_TIER_B_WGSL }),
        entryPoint: "main",
      },
    });

    this.transmitBgl = device.createBindGroupLayout({
      label: "vsm-transmit-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPU_STAGE_COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPU_STAGE_COMPUTE, buffer: { type: "storage" } },
        { binding: 3, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "depth" } },
        { binding: 4, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "float" } },
        { binding: 5, visibility: GPU_STAGE_COMPUTE, sampler: { type: "filtering" } },
      ],
    });
    this.transmitPipe = device.createComputePipeline({
      label: "vsm-transmit-pipe",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.transmitBgl] }),
      compute: {
        module: device.createShaderModule({ label: "vsm-transmit-mod", code: VSM_CANOPY_TRANSMIT_WGSL }),
        entryPoint: "main",
      },
    });

    this.copyTilesBgl = device.createBindGroupLayout({
      label: "vsm-copy-tiles-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "depth" } },
      ],
    });
    const copyMod = device.createShaderModule({ label: "vsm-copy-tiles-mod", code: VSM_COPY_TILES_WGSL });
    this.copyTilesPipe = device.createRenderPipeline({
      label: "vsm-copy-tiles-pipe",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.copyTilesBgl] }),
      vertex: { module: copyMod, entryPoint: "vsCopy" },
      fragment: { module: copyMod, entryPoint: "fsCopy", targets: [] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "always",
      },
    });

    this.loadStaticBgl = device.createBindGroupLayout({
      label: "vsm-load-static-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "depth" } },
      ],
    });
    const loadStaticMod = device.createShaderModule({ label: "vsm-load-static-mod", code: VSM_LOAD_STATIC_TILES_WGSL });
    this.loadStaticPipe = device.createRenderPipeline({
      label: "vsm-load-static-pipe",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.loadStaticBgl] }),
      vertex: { module: loadStaticMod, entryPoint: "vsLoadStatic" },
      fragment: { module: loadStaticMod, entryPoint: "fsLoadStatic", targets: [] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "always",
      },
    });
  }

  get needMarkDepthInit(): boolean {
    return !this.disposed && !this.markDepthInitialized;
  }

  markMarkDepthInitialized(): void {
    this.markDepthInitialized = true;
  }

  setDynamicCasters(trees: ArrayLike<number>, treeStride = 10): void {
    this.manager.setDynamicCasters(trees, treeStride);
  }

  get needStaticPhysInit(): boolean {
    return this.vsmStaticPhysicalRt !== null && !this.staticPhysInitialized;
  }

  markStaticPhysInitialized(): void {
    this.staticPhysInitialized = true;
  }

  private disposeStaticPool(): void {
    if (this.vsmStaticPhysicalRt) {
      this.vsmStaticPhysicalRt.dispose();
      this.vsmStaticPhysicalRt = null;
    }
    if (this.vsmStaticPhysicalDepthTex) {
      this.vsmStaticPhysicalDepthTex.dispose();
      this.vsmStaticPhysicalDepthTex = null;
    }
    this.staticPhysInitialized = false;
    this.staticPhysTexRef = null;
    this.staticPhysView = null;
    this.loadStaticBg = null;
    for (let i = 0; i < this.manager.slots.length; i++) {
      this.manager.slots[i].staticValid = false;
    }
  }

  /** Allocate or free the `+32 MiB` static-only physical pool when switching `VsmDynamicMode`. */
  syncDynamicMode(mode: VsmDynamicMode): { allocatedStatic: boolean; disposedStatic: boolean } {
    this.activeDynamicMode = mode;
    if (this.disposed) return { allocatedStatic: false, disposedStatic: false };
    if (mode === "split" && !this.vsmStaticPhysicalRt) {
      const tex = new THREE.DepthTexture(VSM_PHYS_TEX_W, VSM_PHYS_TEX_H);
      tex.type = THREE.FloatType;
      tex.generateMipmaps = false;
      const rt = new THREE.RenderTarget(VSM_PHYS_TEX_W, VSM_PHYS_TEX_H, {
        count: 0,
        samples: 0,
        depthBuffer: true,
        depthTexture: tex,
      });
      this.vsmStaticPhysicalDepthTex = tex;
      this.vsmStaticPhysicalRt = rt;
      this.staticPhysInitialized = false;
      this.staticPhysTexRef = null;
      this.staticPhysView = null;
      this.loadStaticBg = null;
      this.invalidateAll();
      return { allocatedStatic: true, disposedStatic: false };
    }
    if (mode !== "split" && this.vsmStaticPhysicalRt) {
      this.disposeStaticPool();
      return { allocatedStatic: false, disposedStatic: true };
    }
    return { allocatedStatic: false, disposedStatic: false };
  }

  get stateBuffer(): GPUBuffer {
    return this.stateGpuBuf;
  }

  get needScratchInit(): boolean {
    return !this.scratchInitialized;
  }

  markScratchInitialized(): void {
    this.scratchInitialized = true;
  }

  get needPhysInit(): boolean {
    return !this.physInitialized;
  }

  markPhysInitialized(): void {
    this.physInitialized = true;
  }

  invalidateAll(): void {
    this.manager.invalidateAll();
    this.pageTableDirty = true;
  }

  invalidateWorldBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    maxClip?: number,
  ): void {
    const n = this.manager.invalidateWorldBox(minX, minY, minZ, maxX, maxY, maxZ, maxClip);
    if (n > 0) this.pageTableDirty = true;
  }

  /** Schedule GPU page-marking compute from the current frame's scene depth texture (non-blocking). */
  dispatchMarkPages(
    depthGpuTex: GPUTexture | null,
    camera: THREE.PerspectiveCamera,
    reversedDepth: boolean,
    forceTierB: boolean,
    maxDistM = 0,
  ): void {
    if (this.disposed || !depthGpuTex) return;

    camera.updateMatrixWorld(false);
    camera.getWorldPosition(this._camPos);
    this._vpTmp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._invVP.copy(this._vpTmp).invert();

    const f = this.markUniformF32;
    const i32 = this.markUniformI32;
    const u32 = this.markUniformU32;
    for (let k = 0; k < 16; k++) f[k] = this._invVP.elements[k];
    f[16] = this._camPos.x;
    f[17] = this._camPos.y;
    f[18] = this._camPos.z;
    f[19] = reversedDepth ? 1 : 0;
    f[20] = this.manager.basis.basisU[0];
    f[21] = this.manager.basis.basisU[1];
    f[22] = this.manager.basis.basisU[2];
    f[23] = 0;
    f[24] = this.manager.basis.basisV[0];
    f[25] = this.manager.basis.basisV[1];
    f[26] = this.manager.basis.basisV[2];
    f[27] = 0;
    for (let c = 0; c < VSM_CLIPMAP_COUNT; c++) {
      i32[28 + c * 4] = this.manager.originsU[c];
      i32[28 + c * 4 + 1] = this.manager.originsV[c];
      i32[28 + c * 4 + 2] = 0;
      i32[28 + c * 4 + 3] = 0;
      f[48 + c * 4] = 1 / VSM_PAGE_SIZES_M[c];
    }
    const w = Math.max(1, depthGpuTex.width);
    const h = Math.max(1, depthGpuTex.height);
    u32[68] = w;
    u32[69] = h;
    f[70] = maxDistM > 0 ? maxDistM : 0;
    u32[71] = 0;
    this.device.queue.writeBuffer(this.markUniformBuf, 0, this.markUniformData);

    if (this.markDepthSrcTex !== depthGpuTex || !this.markBg) {
      this.markDepthSrcTex = depthGpuTex;
      this.markDepthBound = depthGpuTex.createView();
      this.markBg = this.device.createBindGroup({
        label: "vsm-mark-bg",
        layout: this.markBgl,
        entries: [
          { binding: 0, resource: { buffer: this.markUniformBuf } },
          { binding: 1, resource: { buffer: this.requestMaskBuf } },
          { binding: 2, resource: this.markDepthBound },
        ],
      });
    }

    const useTierA = this.hasSubgroups && !forceTierB && this.markPipeTierA !== null;
    this.usedTier = useTierA ? "A" : "B";
    const pipe = useTierA ? this.markPipeTierA! : this.markPipeTierB;

    const enc = this.device.createCommandEncoder({ label: "vsm-mark-enc" });
    enc.clearBuffer(this.requestMaskBuf);
    const passDesc: GPUComputePassDescriptor = { label: "vsm-mark-pass" };
    if (this.querySet) {
      passDesc.timestampWrites = {
        querySet: this.querySet,
        beginningOfPassWriteIndex: 0,
        endOfPassWriteIndex: 1,
      };
      this.hasMarkPassTs = true;
    }
    const pass = enc.beginComputePass(passDesc);
    pass.setPipeline(pipe);
    pass.setBindGroup(0, this.markBg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();

    const slot = this.readbackWriteIdx;
    if (!this.readbackInFlight[slot]) {
      enc.copyBufferToBuffer(this.requestMaskBuf, 0, this.readbackRing[slot], 0, VSM_REQUEST_WORDS * 4);
    }
    this.device.queue.submit([enc.finish()]);

    if (!this.readbackInFlight[slot]) {
      this.readbackInFlight[slot] = true;
      const buf = this.readbackRing[slot];
      this.readbackWriteIdx = (slot + 1) & 1;
      buf
        .mapAsync(GPU_MAP_READ)
        .then(() => {
          if (!this.disposed) {
            const view = new Uint32Array(buf.getMappedRange());
            this.latestGpuRequestMask.set(view);
          }
          try {
            buf.unmap();
          } catch {
            // ignore already unmapped during teardown
          }
          this.readbackInFlight[slot] = false;
        })
        .catch(() => {
          this.readbackInFlight[slot] = false;
        });
    }
  }

  /** Resolve any available hardware timestamp queries without stalling. */
  pollTimestamps(): void {
    if (
      this.disposed ||
      !this.querySet ||
      !this.queryResolveBuf ||
      !this.queryReadBuf ||
      this.queryReadInFlight ||
      (!this.hasMarkPassTs && !this.hasTransmitPassTs)
    ) {
      return;
    }
    const enc = this.device.createCommandEncoder({ label: "vsm-ts-resolve" });
    enc.resolveQuerySet(this.querySet, 0, 4, this.queryResolveBuf, 0);
    enc.copyBufferToBuffer(this.queryResolveBuf, 0, this.queryReadBuf, 0, 32);
    this.device.queue.submit([enc.finish()]);
    this.queryReadInFlight = true;
    const hadMark = this.hasMarkPassTs;
    const hadTransmit = this.hasTransmitPassTs;
    this.hasMarkPassTs = false;
    this.hasTransmitPassTs = false;
    this.queryReadBuf
      .mapAsync(GPU_MAP_READ)
      .then(() => {
        if (!this.disposed && this.queryReadBuf) {
          const ts = new BigUint64Array(this.queryReadBuf.getMappedRange());
          if (hadMark && ts[1] > ts[0]) {
            this.lastMarkGpuMs = Number(ts[1] - ts[0]) / 1e6;
          }
          if (hadTransmit && ts[3] > ts[2]) {
            this.lastTransmitGpuMs = Number(ts[3] - ts[2]) / 1e6;
          }
        }
        try {
          this.queryReadBuf?.unmap();
        } catch {
          // ignore
        }
        this.queryReadInFlight = false;
      })
      .catch(() => {
        this.queryReadInFlight = false;
      });
  }

  beginFrame(
    camera: THREE.PerspectiveCamera,
    sunVec: THREE.Vector3,
    sampleGroundY: (x: number, z: number) => number,
    detail: BiomeVsmDetail,
    windSpeed = 0,
    maxDistM = 0,
  ): VsmBatchPrepResult {
    this.pollTimestamps();
    this.activeDynamicMode = detail.dynamicMode;
    this.lastDebugMode = detail.debugMode;
    this.manager.trackCacheHeat = detail.debugMode === "vsmCacheHeat";
    camera.updateMatrixWorld(false);
    camera.getWorldPosition(this._camPos);
    this._sunTmp.copy(sunVec).normalize();

    const scrollRes = this.manager.updateCameraAndSun(
      [this._sunTmp.x, this._sunTmp.y, this._sunTmp.z],
      [this._camPos.x, this._camPos.y, this._camPos.z],
    );
    if (scrollRes.fullReset || scrollRes.progressiveReset || scrollRes.scrolledPagesCleared > 0) {
      this.pageTableDirty = true;
    }

    this.combinedRequestMask.set(this.latestGpuRequestMask);
    this.manager.collectFrustumSeedPages(camera, sampleGroundY, this.combinedRequestMask, maxDistM);

    let dynamicRefreshCount = 0;
    if (detail.dynamicMode === "refresh") {
      dynamicRefreshCount = this.manager.collectDynamicWindPages({
        dynamicMode: "refresh",
        windSpeed,
        freezePages: detail.freezePages,
        maxDirtyPagesPerFrame: detail.maxDirtyPagesPerFrame,
      }).tileCount;
    }

    const effectiveBudget =
      this.manager.lastStats.residentPages < 64
        ? Math.max(detail.maxDirtyPagesPerFrame, 192)
        : detail.maxDirtyPagesPerFrame;
    const res = this.manager.processRequests(
      this.combinedRequestMask,
      effectiveBudget,
      detail.freezePages,
    );
    if (res.dirtyTilesCount > 0 || res.evictions > 0) {
      this.pageTableDirty = true;
    }

    let dynamicBatches: VsmDirtyBatch[] = [];
    let dynamicTilesCount = dynamicRefreshCount;
    if (detail.dynamicMode === "split") {
      const dynRes = this.manager.collectDynamicWindPages({
        dynamicMode: "split",
        windSpeed,
        freezePages: detail.freezePages,
        maxDirtyPagesPerFrame: detail.maxDirtyPagesPerFrame,
      });
      dynamicBatches = dynRes.batches;
      dynamicTilesCount = dynRes.tileCount;
      if (dynamicTilesCount > 0) this.pageTableDirty = true;
    }

    this.lastDynamicTilesCount = dynamicTilesCount;
    this.lastStaticBatchesCount = res.batches.length;
    this.lastDynamicBatchesCount = dynamicBatches.length;

    let maxPageSize = 0.5;
    for (let i = 0; i < res.batches.length; i++) {
      if (res.batches[i].pageSize > maxPageSize) maxPageSize = res.batches[i].pageSize;
    }
    for (let i = 0; i < dynamicBatches.length; i++) {
      if (dynamicBatches[i].pageSize > maxPageSize) maxPageSize = dynamicBatches[i].pageSize;
    }

    return {
      batches: res.batches,
      dynamicBatches,
      dirtyTilesCount: res.dirtyTilesCount,
      dynamicTilesCount,
      maxPageSize,
    };
  }

  /** Save clean static depth tiles (`CBT` + `ClusterRenderer` + `rocks` + `litter`) from scratch into static physical pool. */
  commitStaticBatchTiles(opts: {
    scratchGpuTex: GPUTexture;
    staticPhysGpuTex: GPUTexture;
    batch: VsmDirtyBatch;
  }): void {
    const { scratchGpuTex, staticPhysGpuTex, batch } = opts;
    if (this.disposed || batch.tiles.length === 0) return;

    for (let i = 0; i < batch.tiles.length; i++) {
      const t = batch.tiles[i];
      const uBase = i * 8;
      this.dirtyTilesU32[uBase + 0] = t.slotIndex;
      this.dirtyTilesU32[uBase + 1] = t.physX;
      this.dirtyTilesU32[uBase + 2] = t.physY;
      this.dirtyTilesU32[uBase + 3] = ((t.localTileY & 0xffff) << 16) | (t.localTileX & 0xffff);
      this.dirtyTilesF32[uBase + 4] = t.worldU;
      this.dirtyTilesF32[uBase + 5] = t.worldV;
      this.dirtyTilesF32[uBase + 6] = batch.pageSize;
      this.dirtyTilesF32[uBase + 7] = 0;
    }
    this.device.queue.writeBuffer(this.dirtyTilesBuf, 0, this.dirtyTilesStaging, 0, batch.tiles.length * 32);

    if (this.copyScratchTexRef !== scratchGpuTex || !this.copyTilesBg) {
      this.copyScratchTexRef = scratchGpuTex;
      this.copyScratchView = scratchGpuTex.createView();
      this.copyTilesBg = this.device.createBindGroup({
        label: "vsm-copy-tiles-bg",
        layout: this.copyTilesBgl,
        entries: [
          { binding: 0, resource: { buffer: this.dirtyTilesBuf } },
          { binding: 1, resource: this.copyScratchView },
        ],
      });
    }
    if (this.staticPhysTexRef !== staticPhysGpuTex || !this.staticPhysView || !this.loadStaticBg) {
      this.staticPhysTexRef = staticPhysGpuTex;
      this.staticPhysView = staticPhysGpuTex.createView();
      this.loadStaticBg = this.device.createBindGroup({
        label: "vsm-load-static-bg",
        layout: this.loadStaticBgl,
        entries: [
          { binding: 0, resource: { buffer: this.dirtyTilesBuf } },
          { binding: 1, resource: this.staticPhysView },
        ],
      });
    }

    const enc = this.device.createCommandEncoder({ label: "vsm-commit-static" });
    const pass = enc.beginRenderPass({
      label: "vsm-copy-static-pass",
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.staticPhysView,
        depthLoadOp: "load",
        depthStoreOp: "store",
      },
    });
    pass.setPipeline(this.copyTilesPipe);
    pass.setBindGroup(0, this.copyTilesBg);
    pass.draw(6, batch.tiles.length, 0, 0);
    pass.end();
    this.device.queue.submit([enc.finish()]);

    for (let i = 0; i < batch.tiles.length; i++) {
      const slot = this.manager.slots[batch.tiles[i].slotIndex];
      if (slot) slot.staticValid = true;
    }
  }

  /** Pre-seed `1024x1024` scratch depth with cached static tiles before rendering dynamic wind-animated foliage on top. */
  loadStaticBatchToScratch(opts: {
    staticPhysGpuTex: GPUTexture;
    scratchGpuTex: GPUTexture;
    batch: VsmDirtyBatch;
    reversedDepth: boolean;
  }): void {
    const { staticPhysGpuTex, scratchGpuTex, batch, reversedDepth } = opts;
    if (this.disposed || batch.tiles.length === 0) return;

    for (let i = 0; i < batch.tiles.length; i++) {
      const t = batch.tiles[i];
      const uBase = i * 8;
      this.dirtyTilesU32[uBase + 0] = t.slotIndex;
      this.dirtyTilesU32[uBase + 1] = t.physX;
      this.dirtyTilesU32[uBase + 2] = t.physY;
      this.dirtyTilesU32[uBase + 3] = ((t.localTileY & 0xffff) << 16) | (t.localTileX & 0xffff);
      this.dirtyTilesF32[uBase + 4] = t.worldU;
      this.dirtyTilesF32[uBase + 5] = t.worldV;
      this.dirtyTilesF32[uBase + 6] = batch.pageSize;
      this.dirtyTilesF32[uBase + 7] = 0;
    }
    this.device.queue.writeBuffer(this.dirtyTilesBuf, 0, this.dirtyTilesStaging, 0, batch.tiles.length * 32);

    if (this.staticPhysTexRef !== staticPhysGpuTex || !this.staticPhysView || !this.loadStaticBg) {
      this.staticPhysTexRef = staticPhysGpuTex;
      this.staticPhysView = staticPhysGpuTex.createView();
      this.loadStaticBg = this.device.createBindGroup({
        label: "vsm-load-static-bg",
        layout: this.loadStaticBgl,
        entries: [
          { binding: 0, resource: { buffer: this.dirtyTilesBuf } },
          { binding: 1, resource: this.staticPhysView },
        ],
      });
    }
    if (this.scratchTargetTexRef !== scratchGpuTex || !this.scratchTargetView) {
      this.scratchTargetTexRef = scratchGpuTex;
      this.scratchTargetView = scratchGpuTex.createView();
    }

    const enc = this.device.createCommandEncoder({ label: "vsm-load-static-enc" });
    const pass = enc.beginRenderPass({
      label: "vsm-load-static-pass",
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.scratchTargetView,
        depthLoadOp: "clear",
        depthClearValue: reversedDepth ? 0.0 : 1.0,
        depthStoreOp: "store",
      },
    });
    pass.setPipeline(this.loadStaticPipe);
    pass.setBindGroup(0, this.loadStaticBg);
    pass.draw(6, batch.tiles.length, 0, 0);
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  /** Blit `128x128` tiles from `scratchGpu` to `physGpu` and compute porous canopy transmittance. */
  commitBatchTiles(opts: {
    scratchGpuTex: GPUTexture;
    physGpuTex: GPUTexture;
    canopyGpuTex: GPUTexture;
    batch: VsmDirtyBatch;
    reversedDepth: boolean;
    canopyBounds: { x0: number; z0: number; width: number; depth: number };
    anchorGroundY: number;
    canopyTransmittance: boolean;
    sampleCanopyShelter?: (x: number, z: number) => number;
  }): void {
    const {
      scratchGpuTex,
      physGpuTex,
      canopyGpuTex,
      batch,
      reversedDepth,
      canopyBounds,
      anchorGroundY,
      canopyTransmittance,
      sampleCanopyShelter,
    } = opts;
    if (this.disposed || batch.tiles.length === 0) return;

    const basisU = this.manager.basis.basisU;
    const basisV = this.manager.basis.basisV;
    const sunDir = this.manager.basis.sunDir;
    const zAnchor = this.manager.basis.zAnchor;

    const enc = this.device.createCommandEncoder({ label: "vsm-commit-batch" });
    for (let i = 0; i < batch.tiles.length; i++) {
      const t = batch.tiles[i];
      const uBase = i * 8;
      this.dirtyTilesU32[uBase + 0] = t.slotIndex;
      this.dirtyTilesU32[uBase + 1] = t.physX;
      this.dirtyTilesU32[uBase + 2] = t.physY;
      this.dirtyTilesU32[uBase + 3] = ((t.localTileY & 0xffff) << 16) | (t.localTileX & 0xffff);
      this.dirtyTilesF32[uBase + 4] = t.worldU;
      this.dirtyTilesF32[uBase + 5] = t.worldV;
      this.dirtyTilesF32[uBase + 6] = batch.pageSize;
      this.dirtyTilesF32[uBase + 7] = 0;

      const uCoord = (t.worldU + 0.5) * batch.pageSize;
      const vCoord = (t.worldV + 0.5) * batch.pageSize;
      const px = basisU[0] * uCoord + basisV[0] * vCoord + sunDir[0] * zAnchor;
      const py = basisU[1] * uCoord + basisV[1] * vCoord + sunDir[1] * zAnchor;
      const pz = basisU[2] * uCoord + basisV[2] * vCoord + sunDir[2] * zAnchor;
      const tRay = (anchorGroundY - py) / Math.max(0.08, sunDir[1]);
      const shelter = sampleCanopyShelter ? sampleCanopyShelter(px + sunDir[0] * tRay, pz + sunDir[2] * tRay) : 0;
      const slot = this.manager.slots[t.slotIndex];
      if (slot) {
        slot.hasCanopy = canopyTransmittance && shelter > 0.22;
        slot.meanTransmittance = slot.hasCanopy
          ? Math.round(Math.min(0.24, Math.max(0, shelter - 0.25) * 0.35) * 255)
          : 0;
      }
    }

    const tf = this.transmitUniformF32;
    const tu = this.transmitUniformU32;
    tf[0] = this.manager.basis.basisU[0];
    tf[1] = this.manager.basis.basisU[1];
    tf[2] = this.manager.basis.basisU[2];
    tf[3] = this.manager.basis.zAnchor;
    tf[4] = this.manager.basis.basisV[0];
    tf[5] = this.manager.basis.basisV[1];
    tf[6] = this.manager.basis.basisV[2];
    tf[7] = 2 * this.depthHalfM;
    tf[8] = this.manager.basis.sunDir[0];
    tf[9] = this.manager.basis.sunDir[1];
    tf[10] = this.manager.basis.sunDir[2];
    tf[11] = reversedDepth ? 1 : 0;
    tf[12] = canopyBounds.x0;
    tf[13] = canopyBounds.z0;
    tf[14] = 1 / Math.max(1e-4, canopyBounds.width);
    tf[15] = 1 / Math.max(1e-4, canopyBounds.depth);
    tu[16] = batch.tiles.length;
    tu[17] = VSM_PAGE_TABLE_WORDS;
    tu[18] = canopyTransmittance ? 1 : 0;
    tu[19] = 0;
    tf[20] = anchorGroundY;

    this.device.queue.writeBuffer(this.transmitUniformBuf, 0, this.transmitUniformData);
    this.device.queue.writeBuffer(this.dirtyTilesBuf, 0, this.dirtyTilesStaging, 0, batch.tiles.length * 32);

    if (this.copyScratchTexRef !== scratchGpuTex || !this.copyTilesBg) {
      this.copyScratchTexRef = scratchGpuTex;
      this.copyScratchView = scratchGpuTex.createView();
      this.copyTilesBg = this.device.createBindGroup({
        label: "vsm-copy-tiles-bg",
        layout: this.copyTilesBgl,
        entries: [
          { binding: 0, resource: { buffer: this.dirtyTilesBuf } },
          { binding: 1, resource: this.copyScratchView },
        ],
      });
    }

    if (
      this.transmitPhysTexRef !== physGpuTex ||
      this.transmitCanopyTexRef !== canopyGpuTex ||
      !this.transmitBg ||
      !this.transmitPhysView
    ) {
      this.transmitPhysTexRef = physGpuTex;
      this.transmitCanopyTexRef = canopyGpuTex;
      this.transmitPhysView = physGpuTex.createView();
      this.transmitCanopyView = canopyGpuTex.createView();
      this.transmitBg = this.device.createBindGroup({
        label: "vsm-transmit-bg",
        layout: this.transmitBgl,
        entries: [
          { binding: 0, resource: { buffer: this.transmitUniformBuf } },
          { binding: 1, resource: { buffer: this.dirtyTilesBuf } },
          { binding: 2, resource: { buffer: this.stateGpuBuf } },
          { binding: 3, resource: this.transmitPhysView },
          { binding: 4, resource: this.transmitCanopyView },
          { binding: 5, resource: this.linClampSampler },
        ],
      });
    }

    const physView = this.transmitPhysView;
    const copyBg = this.copyTilesBg;
    const transmitBg = this.transmitBg;
    if (!physView || !copyBg || !transmitBg) return;

    // Blit all dirty 128x128 tiles from 1024x1024 scratch depth into 4096x2048 physical pool via hardware depth render pass.
    const copyPass = enc.beginRenderPass({
      label: "vsm-copy-tiles-pass",
      colorAttachments: [],
      depthStencilAttachment: {
        view: physView,
        depthLoadOp: "load",
        depthStoreOp: "store",
      },
    });
    copyPass.setPipeline(this.copyTilesPipe);
    copyPass.setBindGroup(0, copyBg);
    copyPass.draw(6, batch.tiles.length, 0, 0);
    copyPass.end();

    const passDesc: GPUComputePassDescriptor = { label: "vsm-transmit-pass" };
    if (this.querySet) {
      passDesc.timestampWrites = {
        querySet: this.querySet,
        beginningOfPassWriteIndex: 2,
        endOfPassWriteIndex: 3,
      };
      this.hasTransmitPassTs = true;
    }
    const pass = enc.beginComputePass(passDesc);
    pass.setPipeline(this.transmitPipe);
    pass.setBindGroup(0, transmitBg);
    pass.dispatchWorkgroups(2, 8, batch.tiles.length);
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.pageTableDirty = true;
  }

  /**
   * Synchronize CPU page table into `vsmStateGpuBuf` and mirror `vsmStateGpuBuf` -> Three.js `vsmStateAttr` buffer
   * (plus compact `vsmPageTableTex` for ClusterRenderer & Post).
   */
  syncBuffersToThree(
    threeStateGpuBuf: GPUBuffer | null,
    threeStateCpuArray: Uint32Array,
    threeStateAttr: THREE.StorageBufferAttribute,
    pageTableTex: THREE.DataTexture,
    renderCpuMs: number,
    debugMode: VsmDebugMode = this.lastDebugMode,
  ): void {
    if (this.disposed) return;
    this.lastRenderCpuMs = renderCpuMs;
    this.lastDebugMode = debugMode;
    const trackHeat = debugMode === "vsmCacheHeat";
    this.manager.trackCacheHeat = trackHeat;
    const changed = this.manager.syncPageTableBuffers(trackHeat);
    if (!changed && !this.pageTableDirty) {
      return;
    }

    // Update compact RGBA8 page-table texture for ClusterRenderer & BiomePost.
    const texBytes = (pageTableTex.image as { data: Uint8Array }).data;
    texBytes.set(this.manager.pageTableRgba8);
    pageTableTex.needsUpdate = true;

    // Always keep GPU page table current for raw WebGPU consumers (CbtTerrain) on Frame 0+.
    this.device.queue.writeBuffer(this.stateGpuBuf, 0, this.manager.pageTableU32);

    if (threeStateGpuBuf) {
      const enc = this.device.createCommandEncoder({ label: "vsm-sync-state" });
      enc.copyBufferToBuffer(this.stateGpuBuf, 0, threeStateGpuBuf, 0, VSM_STATE_WORDS * 4);
      this.device.queue.submit([enc.finish()]);
      this.pageTableDirty = false;
    } else if (this.pageTableDirty) {
      // Three.js hasn't compiled the first material referencing vsmStateAttr yet; seed CPU backing array.
      threeStateCpuArray.set(this.manager.pageTableU32, 0);
      threeStateAttr.needsUpdate = true;
      this.pageTableDirty = false;
    }
  }

  getStats(enabled = true): VsmFrameStats {
    const s = this.manager.lastStats;
    const totalLookups = s.cacheHits + s.cacheMisses;
    const cacheHitRate = totalLookups > 0 ? s.cacheHits / totalLookups : 1;
    return {
      enabled,
      tier: this.usedTier,
      residentPages: s.residentPages,
      physicalCapacity: VSM_PHYS_PAGE_COUNT,
      requestedPages: s.requestedPages,
      dirtyPagesThisFrame: s.dirtyPagesThisFrame,
      batchCount: s.batchCount,
      cacheHits: s.cacheHits,
      cacheMisses: s.cacheMisses,
      cacheHitRate,
      evictions: s.evictions,
      activeClipmapMin: s.activeClipmapMin,
      activeClipmapMax: s.activeClipmapMax,
      dynamicMode: this.activeDynamicMode,
      dynamicPagesThisFrame: this.lastDynamicTilesCount,
      staticBatchesThisFrame: this.lastStaticBatchesCount,
      dynamicBatchesThisFrame: this.lastDynamicBatchesCount,
      markGpuMs: this.lastMarkGpuMs,
      transmitGpuMs: this.lastTransmitGpuMs,
      renderCpuMs: this.lastRenderCpuMs,
      totalGpuMs: this.lastMarkGpuMs + this.lastTransmitGpuMs,
    };
  }

  getGpuResourceCounts(): VsmGpuResourceCounts {
    if (this.disposed) return { buffers: 0, textures: 0, querySets: 0 };
    // Raw GPUBuffers: stateGpuBuf, requestMaskBuf, dirtyTilesBuf, markUniformBuf, transmitUniformBuf,
    // readbackRing[0..1], plus queryResolveBuf & queryReadBuf when timestamp-query enabled.
    const buffers = 7 + (this.querySet ? 2 : 0);
    // Raw GPUTexture wrappers: vsmScratchDepthTex + vsmMarkDepthTex + optional split-mode vsmStaticPhysicalDepthTex.
    const textures = 2 + (this.vsmStaticPhysicalRt ? 1 : 0);
    const querySets = this.querySet ? 1 : 0;
    return { buffers, textures, querySets };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeStaticPool();
    this.vsmScratchDepthRt.dispose();
    this.vsmScratchDepthTex.dispose();
    this.vsmMarkDepthRt.dispose();
    this.vsmMarkDepthTex.dispose();
    this.stateGpuBuf.destroy();
    this.requestMaskBuf.destroy();
    this.dirtyTilesBuf.destroy();
    this.markUniformBuf.destroy();
    this.transmitUniformBuf.destroy();
    this.readbackRing[0].destroy();
    this.readbackRing[1].destroy();
    this.queryResolveBuf?.destroy();
    this.queryReadBuf?.destroy();
    this.querySet?.destroy();
    this.markBg = null;
    this.markDepthBound = null;
    this.markDepthSrcTex = null;
    this.transmitBg = null;
    this.copyTilesBg = null;
    this.copyScratchView = null;
    this.copyScratchTexRef = null;
    this.loadStaticBg = null;
    this.staticPhysView = null;
    this.staticPhysTexRef = null;
    this.scratchTargetView = null;
    this.scratchTargetTexRef = null;
    this.transmitPhysView = null;
    this.transmitCanopyView = null;
    this.transmitPhysTexRef = null;
    this.transmitCanopyTexRef = null;
  }
}

export { DEFAULT_VSM_DETAIL };
