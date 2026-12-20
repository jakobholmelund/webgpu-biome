// Frontier Stage 1 — Concurrent Binary Trees (CBT / Longest-Edge Bisection) Compute
// Micropolygon Terrain & Persistent Sliding 3D Sand/Mud/Snow Deformation Clipmap.
//
// Architecture invariants:
//   - Every WGSL compute, vertex, and fragment stage stays strictly within <= 8
//     `var<storage,>` bindings and <= 16 sampled textures.
//   - Single consolidated `CbtHeap` SSBO (6.0 MiB at D=24, well below 16 MiB) plus a
//     10.24 MiB toroidal `DeformationClipmap` SSBO (4 cm cells covering 32 m x 32 m).
//   - Tier A (`subgroups`): register-only `subgroupShuffleXor` binary tree reduction.
//   - Tier B (fallback / `forceTierB`): workgroup shared-memory tree reduction + single
//     `drawIndirect` hardware rasterization with bit-identical results.
//   - Pure-TypeScript CPU mirrors (`CbtCpuTree`, `DeformationClipmapCpu`) match the GPU
//     bitfield, sum-reduction tree, LEB 3x3 affine vertex decoding, crack-free split/merge,
//     toroidal wrap clearing, and discrete volume-conserving deformation kernels.

import * as THREE from "three/webgpu";
import {
  clamp,
  float,
  floor,
  int,
  ivec2,
  positionLocal,
  screenCoordinate,
  select,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import { type Species as GrassSpecies, NO_GRASS } from "webgpu-grass";
import {
  type BiomeCbtDetail,
  type CbtDebugMode,
  DEFAULT_CBT_DETAIL,
} from "./detail.ts";
import { type BiomeCanopy } from "./canopy.ts";
import { type BiomeFloorScanArrays, WOODLAND_FLOOR_LAYER, acquireBiomeFloorScans } from "./floor-scans.ts";
import { type RockScanArrays, MOSS_SCAN_LAYER, acquireRockScanArrays } from "webgpu-rocks";
import { type BiomeShadows } from "./shadows.ts";
import { type BiomeSubstrate, type SubstrateGrid } from "./substrate.ts";

// ---------------------------------------------------------------------------
// Public Constants & Types
// ---------------------------------------------------------------------------

/** Allocated CBT maximum subdivision depth (`2^24` bitfield bits, `6.0 MiB` consolidated heap). */
export const CBT_MAX_DEPTH_ALLOC = 24;
/** Minimum interior subdivision depth (`16` base triangles). */
export const CBT_MIN_DEPTH = 4;
/** Default CBT terrain patch side length in metres (`64 m x 64 m`, `handoffRadius = 32 m`). */
export const CBT_DEFAULT_PATCH_SIZE = 64;
/** Hysteresis merge threshold ratio (`mergeEdgePx = 0.45 * targetEdgePx`). */
export const CBT_MERGE_HYSTERESIS = 0.45;

/** Sliding `DeformationClipmap` grid cell size in metres (`4 cm`). */
export const DEFORM_CELL_M = 0.04;
/** Sliding `DeformationClipmap` grid resolution per side (`800 x 0.04 m = 32.0 m`). */
export const DEFORM_SIDE = 800;
/** Total world coverage per side of `DeformationClipmap` (`32.0 m`). */
export const DEFORM_WORLD_SIZE_M = DEFORM_CELL_M * DEFORM_SIDE;
/** Maximum queued deformation stamps applied in a single frame. */
export const DEFORM_MAX_STAMPS_PER_FRAME = 32;

export const DEFORMATION_KINDS = ["sand", "mud", "loam", "snow"] as const;
export type DeformationKind = (typeof DEFORMATION_KINDS)[number];

export interface DeformationStampInput {
  /** World X center in metres. */
  x: number;
  /** World Z center in metres. */
  z: number;
  /** Inner crater/pit radius in metres (outer ejecta rim reaches `~1.9 * radius`). */
  radius: number;
  /** Peak crater/pit depression depth in metres (`> 0`). */
  depth: number;
  /** Optional directional ejecta / motion X component. */
  dirX?: number;
  /** Optional directional ejecta / motion Z component. */
  dirZ?: number;
  /** Substrate deformation behavior (`"sand" | "mud" | "loam" | "snow"`). */
  kind?: DeformationKind;
}

export interface CalibratedDeformStamp {
  x: number;
  z: number;
  radius: number;
  depth: number;
  dirX: number;
  dirZ: number;
  dirStrength: number;
  kindIndex: number; // 0=sand, 1=mud, 2=loam, 3=snow
  rimScale: number;
  angCoeff: number;
  timeS: number;
  compactionGain: number;
}

export interface CbtFrameStats {
  activeLeafCount: number;
  cbtSplitMergeMs: number;
  cbtReduceMs: number;
  cbtRenderMs: number;
  totalGpuMs: number;
  patchOriginX: number;
  patchOriginZ: number;
  patchSize: number;
  deformOriginX: number;
  deformOriginZ: number;
  tier: "A" | "B";
  maxDepth: number;
  targetEdgePx: number;
  debugMode: CbtDebugMode;
}

export interface CbtGpuResourceCounts {
  buffers: number;
  textures: number;
  querySets: number;
}

export interface CbtTerrainEnv {
  sunDir: readonly [number, number, number];
  sunTint: readonly [number, number, number];
  shadeTint: readonly [number, number, number];
  wetness: number;
  snow: number;
  autumnTurn: number;
  foliageRetention: number;
  waterLevel: number;
  cloudOffX: number;
  cloudOffZ: number;
  cloudCover: number;
  windDirX: number;
  windDirZ: number;
  windSpeed: number;
  windHeadingRad: number;
  hazeScaleHeight: number;
  groundElevation: number;
  aerialStrength: number;
  sunIntensity: number;
  betaExt: readonly [number, number, number];
  mieAnisotropy: number;
  timeS: number;
}

export interface BiomeCbtBridgeOptions {
  grid: SubstrateGrid;
  substrate: BiomeSubstrate;
  canopy: BiomeCanopy;
  shadows: BiomeShadows;
  noiseTex: THREE.DataTexture;
  skyLut: THREE.Texture;
  grassMap: { x0: number; z0: number; nx: number; nz: number; cell: number; ids: Uint8Array };
  grassSpecies: readonly GrassSpecies[];
  recipeId?: string;
  bedrockLayer?: number;
  scans?: boolean;
}

export interface BiomeCbtBridge {
  readonly mesh: THREE.Mesh;
  readonly ready: Promise<boolean>;
  readonly grassTintTex: THREE.DataTexture;
  readonly grassMapBounds: readonly [number, number, number, number];
  setEnabled(enabled: boolean): void;
  getEnabled(): boolean;
  stampDeformation(stamp: DeformationStampInput, timeS?: number): void;
  clearDeformations(): void;
  refreshGrassMap(grassMap: { x0: number; z0: number; nx: number; nz: number; cell: number; ids: Uint8Array }): void;
  getStats(): CbtFrameStats | null;
  getGpuResourceCounts(): CbtGpuResourceCounts;
  getActiveBounds(): { cx: number; cz: number; half: number; active: boolean };
  consumeShadowDirty(): boolean;
  renderShadowCascade(
    renderer: THREE.WebGPURenderer,
    shadows: BiomeShadows,
    detail: BiomeCbtDetail,
    camera?: THREE.PerspectiveCamera,
    timeS?: number,
  ): void;
  renderShadowBatch(
    renderer: THREE.WebGPURenderer,
    targetDepthTex: THREE.DepthTexture,
    batchViewProj: ArrayLike<number>,
    reversedDepth: boolean,
    detail: BiomeCbtDetail,
    camera?: THREE.PerspectiveCamera,
    timeS?: number,
  ): void;
  renderMainAndFoldHiZ(
    renderer: THREE.WebGPURenderer,
    camera: THREE.PerspectiveCamera,
    env: CbtTerrainEnv,
    detail: BiomeCbtDetail,
    depthTexForTrees: THREE.DepthTexture | null,
    vsmStateBuf?: GPUBuffer | null,
  ): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Pure-TypeScript CPU Mirror: CBT + Longest-Edge Bisection (LEB)
// ---------------------------------------------------------------------------

export interface LebNeighbors {
  left: number;
  right: number;
  edge: number;
  node: number;
}

export interface LebTriangle2D {
  /** Apex (90-degree right-angle corner) in `[0, 1]^2`. */
  v0: [number, number];
  /** First acute (45-degree) corner in `[0, 1]^2`. */
  v1: [number, number];
  /** Second acute (45-degree) corner in `[0, 1]^2`. */
  v2: [number, number];
  /** Exact 2x2 affine Jacobian `[v1 - v0, v2 - v0]`. */
  jacobian2x2: [number, number, number, number];
  /** Exact 3x3 homogeneous splitting matrix columns `[v0, v1, v2]` (row-major 9 floats). */
  matrix3x3: [number, number, number, number, number, number, number, number, number];
  /** Heap depth `d >= 1`. */
  depth: number;
}

/** Exact `countOneBits` for an unsigned 32-bit integer. */
export function popcount32(x: number): number {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
}

/** Heap depth `floor(log2(node))` for `node >= 1`. */
export function cbtNodeDepth(node: number): number {
  return 31 - Math.clz32(node >>> 0);
}

/**
 * Exact 3x3 homogeneous LEB splitting matrix product `M = M_root * S_{b1} * ... * S_{bd}`
 * returning bit-exact `[v0, v1, v2]` in `[0, 1]^2` and the 2x2 affine Jacobian `[v1 - v0 | v2 - v0]`.
 *
 * Root depth-1 triangles (upward `+Y` CCW winding in world XZ):
 *   - `id = 2` (bit 0): `v0=(0,0), v1=(0,1), v2=(1,0)`
 *   - `id = 3` (bit 1): `v0=(1,1), v1=(1,0), v2=(0,1)`
 * Child bisection of `T = (v0, v1, v2)` with hypotenuse midpoint `m = 0.5*(v1 + v2)`:
 *   - bit 0 (`2n`):   `(m, v2, v0)` (`M * S_0`)
 *   - bit 1 (`2n+1`): `(m, v0, v1)` (`M * S_1`)
 */
export function decodeLebTriangle(node: number): LebTriangle2D {
  const id = node >>> 0;
  const depth = cbtNodeDepth(id);
  if (depth < 1) {
    throw new RangeError(`decodeLebTriangle requires node >= 2 (depth >= 1), got ${node}`);
  }

  // Root triangle from top bit below the leading 1.
  const rootBit = (id >>> (depth - 1)) & 1;
  // Columns of M = [v0 | v1 | v2]
  let x0 = rootBit === 0 ? 0 : 1;
  let z0 = rootBit === 0 ? 0 : 1;
  let x1 = rootBit === 0 ? 0 : 1;
  let z1 = rootBit === 0 ? 1 : 0;
  let x2 = rootBit === 0 ? 1 : 0;
  let z2 = rootBit === 0 ? 0 : 1;

  for (let shift = depth - 2; shift >= 0; shift--) {
    const bit = (id >>> shift) & 1;
    const mx = 0.5 * (x1 + x2);
    const mz = 0.5 * (z1 + z2);
    if (bit === 0) {
      // M * S_0 = [m | v2 | v0]
      const nx1 = x2;
      const nz1 = z2;
      const nx2 = x0;
      const nz2 = z0;
      x0 = mx;
      z0 = mz;
      x1 = nx1;
      z1 = nz1;
      x2 = nx2;
      z2 = nz2;
    } else {
      // M * S_1 = [m | v0 | v1]
      const nx2 = x1;
      const nz2 = z1;
      const nx1 = x0;
      const nz1 = z0;
      x0 = mx;
      z0 = mz;
      x1 = nx1;
      z1 = nz1;
      x2 = nx2;
      z2 = nz2;
    }
  }

  return {
    v0: [x0, z0],
    v1: [x1, z1],
    v2: [x2, z2],
    jacobian2x2: [x1 - x0, x2 - x0, z1 - z0, z2 - z0],
    matrix3x3: [x0, x1, x2, z0, z1, z2, 1, 1, 1],
    depth,
  };
}

/**
 * Exact same-depth LEB neighbor automaton `(left, right, edge, node)` for `node >= 2`.
 *   - `edge`: neighbor sharing hypotenuse `(v1, v2)` (`0` on domain boundary)
 *   - `left`: neighbor sharing leg `(v2, v0)` (`0` on domain boundary)
 *   - `right`: neighbor sharing leg `(v0, v1)` (`0` on domain boundary)
 */
export function lebNeighbors(node: number): LebNeighbors {
  const id = node >>> 0;
  const depth = cbtNodeDepth(id);
  if (depth < 1) {
    return { left: 0, right: 0, edge: 0, node: id };
  }
  const rootBit = (id >>> (depth - 1)) & 1;
  let l = 0;
  let r = 0;
  let e = rootBit === 0 ? 3 : 2;
  let n = rootBit === 0 ? 2 : 3;

  for (let shift = depth - 2; shift >= 0; shift--) {
    const bit = (id >>> shift) & 1;
    if (bit === 0) {
      const nextL = (n << 1) | 1;
      const nextR = e !== 0 ? (e << 1) | 1 : 0;
      const nextE = l !== 0 ? (l << 1) | 1 : 0;
      n = n << 1;
      l = nextL;
      r = nextR;
      e = nextE;
    } else {
      const nextL = e !== 0 ? e << 1 : 0;
      const nextR = n << 1;
      const nextE = r !== 0 ? r << 1 : 0;
      n = (n << 1) | 1;
      l = nextL;
      r = nextR;
      e = nextE;
    }
  }
  return { left: l, right: r, edge: e, node: n };
}

/** Check whether a decoded LEB triangle has an edge lying on the outer boundary of `[0, 1]^2`. */
export function isLebBoundaryTriangle(tri: LebTriangle2D): boolean {
  const [x0, z0] = tri.v0;
  const [x1, z1] = tri.v1;
  const [x2, z2] = tri.v2;
  return (
    (x0 === 0 && x1 === 0) ||
    (x1 === 0 && x2 === 0) ||
    (x2 === 0 && x0 === 0) ||
    (x0 === 1 && x1 === 1) ||
    (x1 === 1 && x2 === 1) ||
    (x2 === 1 && x0 === 1) ||
    (z0 === 0 && z1 === 0) ||
    (z1 === 0 && z2 === 0) ||
    (z2 === 0 && z0 === 0) ||
    (z0 === 1 && z1 === 1) ||
    (z1 === 1 && z2 === 1) ||
    (z2 === 1 && z0 === 1)
  );
}

/**
 * Pure-TypeScript CPU mirror of the GPU Concurrent Binary Tree (`CbtHeap`).
 * Supports arbitrary `maxDepth` in `[6 .. 24]` with exact bitfield + sum-reduction parity.
 */
export class CbtCpuTree {
  readonly maxDepth: number;
  readonly wordDepth: number; // maxDepth - 5
  readonly sumTreeWords: number; // 1 << (maxDepth - 5)
  readonly bitfieldWords: number; // 1 << (maxDepth - 5)
  readonly sumTree: Uint32Array;
  readonly bitfieldRead: Uint32Array;
  readonly bitfieldWrite: Uint32Array;

  constructor(maxDepth = 16) {
    if (!Number.isInteger(maxDepth) || maxDepth < 6 || maxDepth > CBT_MAX_DEPTH_ALLOC) {
      throw new RangeError(`CbtCpuTree maxDepth must be an integer in [6..${CBT_MAX_DEPTH_ALLOC}], got ${maxDepth}`);
    }
    this.maxDepth = maxDepth;
    this.wordDepth = maxDepth - 5;
    this.sumTreeWords = 1 << this.wordDepth;
    this.bitfieldWords = 1 << this.wordDepth;
    this.sumTree = new Uint32Array(this.sumTreeWords);
    this.bitfieldRead = new Uint32Array(this.bitfieldWords);
    this.bitfieldWrite = new Uint32Array(this.bitfieldWords);
    this.reset(1);
  }

  /** Reset CBT to uniform subdivision at `initDepth` (`1 <= initDepth <= maxDepth`). */
  reset(initDepth = 1): void {
    const d = Math.max(1, Math.min(this.maxDepth, Math.floor(initDepth)));
    this.bitfieldWrite.fill(0);
    const leafCount = 1 << d;
    const stride = 1 << (this.maxDepth - d);
    for (let i = 0; i < leafCount; i++) {
      const bitPos = i * stride;
      this.bitfieldWrite[bitPos >>> 5] |= 1 << (bitPos & 31);
    }
    this.reduce();
  }

  /** Mirror `bitfieldWrite -> bitfieldRead` and rebuild binary sum-reduction tree (`sumTree[1..2^(D-5)-1]`). */
  reduce(): number {
    this.bitfieldRead.set(this.bitfieldWrite);
    const bottomLvl = this.maxDepth - 6;
    const bottomBase = 1 << bottomLvl;
    const bottomCount = 1 << bottomLvl;
    for (let i = 0; i < bottomCount; i++) {
      this.sumTree[bottomBase + i] =
        popcount32(this.bitfieldRead[i << 1]) + popcount32(this.bitfieldRead[(i << 1) | 1]);
    }
    for (let lvl = bottomLvl - 1; lvl >= 0; lvl--) {
      const base = 1 << lvl;
      const count = 1 << lvl;
      for (let i = 0; i < count; i++) {
        const node = base + i;
        this.sumTree[node] = this.sumTree[node << 1] + this.sumTree[(node << 1) | 1];
      }
    }
    return this.sumTree[1];
  }

  /** Total active leaves stored at root `sumTree[1]`. */
  get leafCount(): number {
    return this.sumTree[1];
  }

  /** Exact brute-force count of 1-bits across the bitfield (for verification tests). */
  countBitfieldOnes(): number {
    let total = 0;
    for (let i = 0; i < this.bitfieldRead.length; i++) {
      total += popcount32(this.bitfieldRead[i]);
    }
    return total;
  }

  /** O(1) sum of active leaves in `node`'s subtree from `sumTree` + `bitfieldRead`. */
  nodeValue(node: number): number {
    const id = node >>> 0;
    if (id === 0) return 0;
    const d = cbtNodeDepth(id);
    if (d <= this.maxDepth - 6) {
      return this.sumTree[id];
    }
    const shift = this.maxDepth - d;
    const span = 1 << shift;
    const bitPos = ((id << shift) - (1 << this.maxDepth)) >>> 0;
    const word = this.bitfieldRead[bitPos >>> 5];
    const bitInWord = bitPos & 31;
    const mask = span === 32 ? 0xffffffff : ((1 << span) - 1) >>> 0;
    return popcount32((word >>> bitInWord) & mask);
  }

  /** O(D) exact binary-search decode of the `leafIdx`-th active leaf heap ID (`0 <= leafIdx < leafCount`). */
  decodeLeaf(leafIdx: number): number {
    let node = 1;
    let idx = leafIdx >>> 0;
    let curVal = this.sumTree[1];
    let d = 0;
    const bottomSumLvl = this.maxDepth - 6;

    while (curVal > 1 && d < bottomSumLvl) {
      const leftChild = node << 1;
      const leftVal = this.sumTree[leftChild];
      if (idx < leftVal) {
        node = leftChild;
        curVal = leftVal;
      } else {
        idx -= leftVal;
        node = leftChild | 1;
        curVal -= leftVal;
      }
      d++;
    }
    if (curVal <= 1) return node;

    const word0 = (node - (1 << bottomSumLvl)) << 1;
    const w0 = this.bitfieldRead[word0];
    const leftValWord = popcount32(w0);
    let w: number;
    if (idx < leftValWord) {
      node = node << 1;
      curVal = leftValWord;
      w = w0;
    } else {
      idx -= leftValWord;
      node = (node << 1) | 1;
      curVal -= leftValWord;
      w = this.bitfieldRead[word0 + 1];
    }

    let halfSpan = 16;
    while (curVal > 1 && halfSpan > 0) {
      const loMask = ((1 << halfSpan) - 1) >>> 0;
      const loBits = (w & loMask) >>> 0;
      const leftVal = popcount32(loBits);
      if (idx < leftVal) {
        node = node << 1;
        curVal = leftVal;
        w = loBits;
      } else {
        idx -= leftVal;
        node = (node << 1) | 1;
        curVal -= leftVal;
        w = w >>> halfSpan;
      }
      halfSpan >>>= 1;
    }
    return node;
  }

  /** Set the bit for `node`'s right child `2*node + 1` in `bitfieldWrite`. */
  private setSplitBit(node: number): void {
    const id = node >>> 0;
    const d = cbtNodeDepth(id);
    if (d >= this.maxDepth) return;
    const bitPos = (((id << (this.maxDepth - d)) - (1 << this.maxDepth)) + (1 << (this.maxDepth - d - 1))) >>> 0;
    this.bitfieldWrite[bitPos >>> 5] |= 1 << (bitPos & 31);
  }

  /** Clear the bit for `base`'s right child `2*base + 1` in `bitfieldWrite`. */
  private clearMergeBit(base: number): void {
    const id = base >>> 0;
    const d = cbtNodeDepth(id);
    if (d >= this.maxDepth) return;
    const bitPos = (((id << (this.maxDepth - d)) - (1 << this.maxDepth)) + (1 << (this.maxDepth - d - 1))) >>> 0;
    this.bitfieldWrite[bitPos >>> 5] &= ~(1 << (bitPos & 31));
  }

  /**
   * Concurrent crack-free LEB split of leaf `node` into `bitfieldWrite`.
   * Propagates along the edge-neighbor compatibility chain so any batch of concurrent
   * splits followed by `reduce()` produces 0 T-junction cracks.
   */
  splitNode(node: number): void {
    const id = node >>> 0;
    const d = cbtNodeDepth(id);
    if (d < 1 || d >= this.maxDepth) return;
    this.setSplitBit(id);
    let e = lebNeighbors(id).edge;
    while (e > 1) {
      this.setSplitBit(e);
      const p = e >>> 1;
      if (p <= 1) break;
      this.setSplitBit(p);
      e = lebNeighbors(p).edge;
    }
  }

  /**
   * Concurrent crack-free LEB diamond merge test for leaf `node` (reads immutable snapshot
   * `sumTree`/`bitfieldRead`, writes `bitfieldWrite`).
   * Only merges when `base = node >> 1` and its twin `top = edge(base)` are both valid
   * leaf pairs (`nodeValue == 2`) and `shouldMergeParent(parentNode)` approves both.
   */
  tryMergeDiamond(
    node: number,
    shouldMergeParent: (parentNode: number) => boolean,
    minDepth = 1,
  ): boolean {
    const id = node >>> 0;
    if ((id & 1) !== 0) return false; // only even child initiates merge
    const d = cbtNodeDepth(id);
    if (d <= Math.max(1, minDepth)) return false;
    const base = id >>> 1;
    if (this.nodeValue(base) !== 2) return false;
    const top = lebNeighbors(base).edge;
    if (top !== 0) {
      if (this.nodeValue(top) !== 2) return false;
      if (base > top) return false; // canonical diamond owner avoids duplicate writes
      if (!shouldMergeParent(base) || !shouldMergeParent(top)) return false;
      this.clearMergeBit(base);
      this.clearMergeBit(top);
      return true;
    }
    if (!shouldMergeParent(base)) return false;
    this.clearMergeBit(base);
    return true;
  }

  /** Decode all active leaf heap IDs currently in the tree. */
  collectLeaves(): Uint32Array {
    const n = this.leafCount;
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) out[i] = this.decodeLeaf(i);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Pure-TypeScript CPU Mirror: Sliding Toroidal `DeformationClipmap`
// ---------------------------------------------------------------------------

const RIM_U_IN = 0.8;
const RIM_U_OUT = 1.9;
const RIM_SPAN = RIM_U_OUT - RIM_U_IN;
const ANALYTIC_RIM_SCALE = 2 / (3 * (RIM_U_OUT * RIM_U_OUT - RIM_U_IN * RIM_U_IN));

const KIND_INDEX: Record<DeformationKind, number> = {
  sand: 0,
  mud: 1,
  loam: 2,
  snow: 3,
};

const KIND_ANG_COEFF: readonly number[] = [0.55, 0.62, 0.45, 0.25];
const KIND_COMPACTION_GAIN: readonly number[] = [0.42, 0.72, 0.55, 0.92];

function posMod(n: number, m: number): number {
  const r = n % m;
  return r < 0 ? r + m : r;
}

/** Exact integer world-tile key invalidating toroidal wrap slots across ±1,000 km. */
export function deformCellKey(cx: number, cz: number, side = DEFORM_SIDE): number {
  const tx = Math.floor(cx / side) + 32768;
  const tz = Math.floor(cz / side) + 32768;
  return (((tx & 0xffff) << 16) | (tz & 0xffff)) >>> 0;
}

/**
 * Evaluate crater depression bowl (`fDep`) and directional annular ejecta rim (`fRim`)
 * at world offset `(dx, dz)` from stamp center. Identical between CPU and WGSL.
 */
export function evalDeformStampKernel(
  dx: number,
  dz: number,
  radius: number,
  dirX: number,
  dirZ: number,
  dirStrength: number,
  angCoeff: number,
): { fDep: number; fRim: number } {
  const r = Math.hypot(dx, dz);
  const u = r / Math.max(1e-4, radius);
  let fDep = 0;
  if (u < 1.0) {
    const q = 1.0 - u * u;
    fDep = q * q;
  }
  let fRim = 0;
  if (u > RIM_U_IN && u < RIM_U_OUT) {
    const t = (u - RIM_U_IN) / RIM_SPAN;
    const s = Math.sin(Math.PI * t);
    let ang = 1.0;
    if (dirStrength > 1e-4 && r > 1e-5) {
      const cosT = (dx * dirX + dz * dirZ) / r;
      ang = 1.0 + angCoeff * dirStrength * cosT;
    }
    fRim = s * s * ang;
  }
  return { fDep, fRim };
}

/**
 * Precompute exact discrete volume-conserving `rimScale` over the `4 cm` cell grid
 * so `"sand"`, `"mud"`, and `"loam"` craters satisfy `|integral(deltaHeight)| < 0.01%`
 * of displaced volume regardless of radius or sub-cell alignment, while `"snow"` produces
 * a compressible depression (`integral < 0`).
 */
export function calibrateDeformationStamp(
  input: DeformationStampInput,
  timeS = 0,
  cellM = DEFORM_CELL_M,
): CalibratedDeformStamp {
  const kind: DeformationKind = input.kind && input.kind in KIND_INDEX ? input.kind : "loam";
  const kindIndex = KIND_INDEX[kind];
  const radius = Math.max(0.08, Math.min(4.0, Number.isFinite(input.radius) ? input.radius : 0.45));
  const depth = Math.max(0.004, Math.min(1.2, Number.isFinite(input.depth) ? input.depth : 0.1));
  const rawDx = Number.isFinite(input.dirX) ? (input.dirX as number) : 0;
  const rawDz = Number.isFinite(input.dirZ) ? (input.dirZ as number) : 0;
  const dLen = Math.hypot(rawDx, rawDz);
  const dirX = dLen > 1e-4 ? rawDx / dLen : 0;
  const dirZ = dLen > 1e-4 ? rawDz / dLen : 0;
  const dirStrength = dLen > 1e-4 ? Math.min(1.0, dLen) : 0;
  const angCoeff = KIND_ANG_COEFF[kindIndex];
  const compactionGain = KIND_COMPACTION_GAIN[kindIndex];

  if (kind === "snow") {
    // Snow compresses downward (net volume strongly negative) with a tiny soft powder collar.
    return {
      x: input.x,
      z: input.z,
      radius,
      depth,
      dirX,
      dirZ,
      dirStrength,
      kindIndex,
      rimScale: ANALYTIC_RIM_SCALE * 0.06,
      angCoeff,
      timeS,
      compactionGain,
    };
  }

  // Exact discrete calibration over stamp support `[x - R_out, x + R_out] x [z - R_out, z + R_out]`.
  const rOut = radius * RIM_U_OUT + cellM;
  const ix0 = Math.floor((input.x - rOut) / cellM);
  const ix1 = Math.ceil((input.x + rOut) / cellM);
  const iz0 = Math.floor((input.z - rOut) / cellM);
  const iz1 = Math.ceil((input.z + rOut) / cellM);

  let depSum = 0;
  let rimSum = 0;
  for (let cz = iz0; cz <= iz1; cz++) {
    const wz = (cz + 0.5) * cellM;
    const dz = wz - input.z;
    for (let cx = ix0; cx <= ix1; cx++) {
      const wx = (cx + 0.5) * cellM;
      const dx = wx - input.x;
      const { fDep, fRim } = evalDeformStampKernel(dx, dz, radius, dirX, dirZ, dirStrength, angCoeff);
      depSum += fDep;
      rimSum += fRim;
    }
  }
  const rimScale = rimSum > 1e-6 ? depSum / rimSum : ANALYTIC_RIM_SCALE;

  return {
    x: input.x,
    z: input.z,
    radius,
    depth,
    dirX,
    dirZ,
    dirStrength,
    kindIndex,
    rimScale,
    angCoeff,
    timeS,
    compactionGain,
  };
}

/**
 * Pure-TypeScript CPU mirror of the toroidal sliding world-space `DeformationClipmap` SSBO.
 * Uses identical cell size (`4 cm`), side (`800` -> `32 m x 32 m`), tile keys, scroll clearing,
 * volume-conserving sand/mud/loam kernels, and compressible snow recovery metadata.
 */
export class DeformationClipmapCpu {
  readonly side: number;
  readonly cellM: number;
  readonly snowRecoveryRate: number;
  originX = 0;
  originZ = 0;
  private initialized = false;
  readonly deltaHeight: Float32Array;
  readonly compaction: Float32Array;
  readonly decayMeta: Float32Array;
  readonly cellKeys: Uint32Array;

  constructor(side = DEFORM_SIDE, cellM = DEFORM_CELL_M, snowRecoveryRate = 0.004) {
    this.side = side;
    this.cellM = cellM;
    this.snowRecoveryRate = snowRecoveryRate;
    const n = side * side;
    this.deltaHeight = new Float32Array(n);
    this.compaction = new Float32Array(n);
    this.decayMeta = new Float32Array(n);
    this.cellKeys = new Uint32Array(n);
  }

  clear(): void {
    this.deltaHeight.fill(0);
    this.compaction.fill(0);
    this.decayMeta.fill(0);
    this.cellKeys.fill(0);
    this.initialized = false;
  }

  /** Center the sliding window on `(focusX, focusZ)`, clearing newly scrolled rows/columns. */
  recenter(focusX: number, focusZ: number): { scrolledX: number; scrolledZ: number; clearedCells: number } {
    const nextOriginX = Math.floor(focusX / this.cellM) - (this.side >> 1);
    const nextOriginZ = Math.floor(focusZ / this.cellM) - (this.side >> 1);
    if (!this.initialized) {
      this.originX = nextOriginX;
      this.originZ = nextOriginZ;
      this.initialized = true;
      let cleared = 0;
      for (let dz = 0; dz < this.side; dz++) {
        const cz = nextOriginZ + dz;
        const sz = posMod(cz, this.side);
        for (let dx = 0; dx < this.side; dx++) {
          const cx = nextOriginX + dx;
          const sx = posMod(cx, this.side);
          const slot = sz * this.side + sx;
          this.deltaHeight[slot] = 0;
          this.compaction[slot] = 0;
          this.decayMeta[slot] = 0;
          this.cellKeys[slot] = deformCellKey(cx, cz, this.side);
          cleared++;
        }
      }
      return { scrolledX: this.side, scrolledZ: this.side, clearedCells: cleared };
    }

    const dxMove = nextOriginX - this.originX;
    const dzMove = nextOriginZ - this.originZ;
    if (dxMove === 0 && dzMove === 0) {
      return { scrolledX: 0, scrolledZ: 0, clearedCells: 0 };
    }

    this.originX = nextOriginX;
    this.originZ = nextOriginZ;

    let cleared = 0;
    if (Math.abs(dxMove) >= this.side || Math.abs(dzMove) >= this.side) {
      for (let j = 0; j < this.side; j++) {
        const cz = nextOriginZ + j;
        const sz = posMod(cz, this.side);
        for (let i = 0; i < this.side; i++) {
          const cx = nextOriginX + i;
          const sx = posMod(cx, this.side);
          const slot = sz * this.side + sx;
          this.deltaHeight[slot] = 0;
          this.compaction[slot] = 0;
          this.decayMeta[slot] = 0;
          this.cellKeys[slot] = deformCellKey(cx, cz, this.side);
          cleared++;
        }
      }
      return { scrolledX: dxMove, scrolledZ: dzMove, clearedCells: cleared };
    }

    // Clear newly scrolled X columns across all rows in the new window.
    if (dxMove !== 0) {
      const colStart = dxMove > 0 ? nextOriginX + this.side - dxMove : nextOriginX;
      const colEnd = dxMove > 0 ? nextOriginX + this.side : nextOriginX - dxMove;
      for (let cz = nextOriginZ; cz < nextOriginZ + this.side; cz++) {
        const sz = posMod(cz, this.side);
        for (let cx = colStart; cx < colEnd; cx++) {
          const sx = posMod(cx, this.side);
          const slot = sz * this.side + sx;
          this.deltaHeight[slot] = 0;
          this.compaction[slot] = 0;
          this.decayMeta[slot] = 0;
          this.cellKeys[slot] = deformCellKey(cx, cz, this.side);
          cleared++;
        }
      }
    }

    // Clear newly scrolled Z rows across only the remaining (non-overlapping) columns to match GPU DEFORM_CLEAR_WGSL.
    if (dzMove !== 0) {
      const rowStart = dzMove > 0 ? nextOriginZ + this.side - dzMove : nextOriginZ;
      const rowEnd = dzMove > 0 ? nextOriginZ + this.side : nextOriginZ - dzMove;
      const remColStart = dxMove >= 0 ? nextOriginX : nextOriginX - dxMove;
      const remColEnd = dxMove >= 0 ? nextOriginX + this.side - dxMove : nextOriginX + this.side;
      for (let cz = rowStart; cz < rowEnd; cz++) {
        const sz = posMod(cz, this.side);
        for (let cx = remColStart; cx < remColEnd; cx++) {
          const sx = posMod(cx, this.side);
          const slot = sz * this.side + sx;
          this.deltaHeight[slot] = 0;
          this.compaction[slot] = 0;
          this.decayMeta[slot] = 0;
          this.cellKeys[slot] = deformCellKey(cx, cz, this.side);
          cleared++;
        }
      }
    }

    return { scrolledX: dxMove, scrolledZ: dzMove, clearedCells: cleared };
  }

  /** Stamp a sand/mud/loam or snow deformation into the active toroidal window. */
  stamp(input: DeformationStampInput, timeS = 0): CalibratedDeformStamp {
    if (!this.initialized) this.recenter(input.x, input.z);
    const cal = calibrateDeformationStamp(input, timeS, this.cellM);
    const rOut = cal.radius * RIM_U_OUT + this.cellM;
    const minX = Math.max(this.originX, Math.floor((cal.x - rOut) / this.cellM));
    const maxX = Math.min(this.originX + this.side - 1, Math.ceil((cal.x + rOut) / this.cellM));
    const minZ = Math.max(this.originZ, Math.floor((cal.z - rOut) / this.cellM));
    const maxZ = Math.min(this.originZ + this.side - 1, Math.ceil((cal.z + rOut) / this.cellM));
    const isSnow = cal.kindIndex === 3;
    const depthComp = Math.min(1.0, Math.max(0.25, cal.depth / 0.12));

    for (let cz = minZ; cz <= maxZ; cz++) {
      const wz = (cz + 0.5) * this.cellM;
      const dz = wz - cal.z;
      const sz = posMod(cz, this.side);
      for (let cx = minX; cx <= maxX; cx++) {
        const wx = (cx + 0.5) * this.cellM;
        const dx = wx - cal.x;
        const { fDep, fRim } = evalDeformStampKernel(
          dx,
          dz,
          cal.radius,
          cal.dirX,
          cal.dirZ,
          cal.dirStrength,
          cal.angCoeff,
        );
        if (fDep === 0 && fRim === 0) continue;

        const sx = posMod(cx, this.side);
        const slot = sz * this.side + sx;
        const key = deformCellKey(cx, cz, this.side);
        let curH = 0;
        let curComp = 0;
        let curMeta = 0;
        if (this.cellKeys[slot] === key) {
          curH = this.deltaHeight[slot];
          curComp = this.compaction[slot];
          curMeta = this.decayMeta[slot];
          if (curMeta > 0) {
            const age = Math.max(0, timeS - (curMeta - 1.0));
            const decay = Math.exp(-this.snowRecoveryRate * age);
            curH *= decay;
            curComp *= decay;
          }
        }
        const addH = cal.depth * (-fDep + cal.rimScale * fRim);
        const addComp = (0.85 * fDep + 0.2 * fRim) * cal.compactionGain * depthComp;
        this.deltaHeight[slot] = Math.max(-2.0, Math.min(2.0, curH + addH));
        this.compaction[slot] = Math.max(0, Math.min(1, curComp + addComp));
        this.decayMeta[slot] = isSnow ? timeS + 1.0 : 0.0;
        this.cellKeys[slot] = key;
      }
    }
    return cal;
  }

  /** Bilinearly sample `(deltaHeight, compaction)` at world `(x, z)` and time `timeS`. */
  sample(x: number, z: number, timeS = 0): { deltaHeight: number; compaction: number } {
    if (!this.initialized) return { deltaHeight: 0, compaction: 0 };
    const fx = x / this.cellM - 0.5;
    const fz = z / this.cellM - 0.5;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;

    const readCell = (cx: number, cz: number): [number, number] => {
      if (cx < this.originX || cx >= this.originX + this.side || cz < this.originZ || cz >= this.originZ + this.side) {
        return [0, 0];
      }
      const slot = posMod(cz, this.side) * this.side + posMod(cx, this.side);
      if (this.cellKeys[slot] !== deformCellKey(cx, cz, this.side)) return [0, 0];
      let h = this.deltaHeight[slot];
      let c = this.compaction[slot];
      const meta = this.decayMeta[slot];
      if (meta > 0) {
        const age = Math.max(0, timeS - (meta - 1.0));
        const decay = Math.exp(-this.snowRecoveryRate * age);
        h *= decay;
        c *= decay;
      }
      return [h, c];
    };

    const [h00, c00] = readCell(ix, iz);
    const [h10, c10] = readCell(ix + 1, iz);
    const [h01, c01] = readCell(ix, iz + 1);
    const [h11, c11] = readCell(ix + 1, iz + 1);

    const h = (h00 + (h10 - h00) * tx) * (1 - tz) + (h01 + (h11 - h01) * tx) * tz;
    const c = (c00 + (c10 - c00) * tx) * (1 - tz) + (c01 + (c11 - c01) * tx) * tz;
    return { deltaHeight: h, compaction: c };
  }

  /** Integrate discrete volume across the active window (`m^3`) for conservation tests. */
  measureVolumes(timeS = 0): {
    netVolume: number;
    craterVolume: number;
    rimVolume: number;
    maxCompaction: number;
  } {
    const cellArea = this.cellM * this.cellM;
    let net = 0;
    let crater = 0;
    let rim = 0;
    let maxComp = 0;
    for (let j = 0; j < this.side; j++) {
      const cz = this.originZ + j;
      const sz = posMod(cz, this.side);
      for (let i = 0; i < this.side; i++) {
        const cx = this.originX + i;
        const sx = posMod(cx, this.side);
        const slot = sz * this.side + sx;
        if (this.cellKeys[slot] !== deformCellKey(cx, cz, this.side)) continue;
        let h = this.deltaHeight[slot];
        let c = this.compaction[slot];
        const meta = this.decayMeta[slot];
        if (meta > 0) {
          const age = Math.max(0, timeS - (meta - 1.0));
          const decay = Math.exp(-this.snowRecoveryRate * age);
          h *= decay;
          c *= decay;
        }
        const v = h * cellArea;
        net += v;
        if (v < 0) crater += -v;
        else rim += v;
        if (c > maxComp) maxComp = c;
      }
    }
    return { netVolume: net, craterVolume: crater, rimVolume: rim, maxCompaction: maxComp };
  }
}

// ---------------------------------------------------------------------------
// Raw WGSL Shaders (strictly <= 8 storage buffers & <= 16 sampled textures)
// ---------------------------------------------------------------------------

const CBT_WGSL_STRUCTS = /* wgsl */ `
const CBT_DEPTH: u32 = 24u;
const CBT_WORD_COUNT: u32 = 524288u; // 1 << 19
const SUM_TREE_BASE: u32 = 0u;
const BIT_READ_BASE: u32 = 524288u;
const BIT_WRITE_BASE: u32 = 1048576u;

const DEFORM_SIDE_I: i32 = 800;
const DEFORM_SIDE_U: u32 = 800u;
const DEFORM_CELL_F: f32 = 0.04;
const DEFORM_HALF_M: f32 = 16.0;
const RIM_U_IN_F: f32 = 0.80;
const RIM_U_OUT_F: f32 = 1.90;
const RIM_SPAN_F: f32 = 1.10;
const PI_F: f32 = 3.14159265;

const FLAG_UPDATE_MERGE: u32 = 1u;
const FLAG_ENABLE_HIZ: u32 = 2u;
const FLAG_HAS_PREV_HIZ: u32 = 4u;
const FLAG_FREEZE_SUBDIV: u32 = 8u;
const FLAG_REVERSED_DEPTH: u32 = 16u;
const FLAG_CASCADE_REV_Z: u32 = 32u;
const FLAG_HAS_DEFORM: u32 = 64u;
const FLAG_DEFORM_FULL_CLEAR: u32 = 128u;

struct CbtUniforms {
  viewProj: mat4x4f,
  viewMat: mat4x4f,
  prevViewMat: mat4x4f,
  cascadeViewProj: mat4x4f,
  frustumPlanes: array<vec4f, 6>,
  viewProjParams: vec4f,      // (p00, p11, p22, p32)
  prevProjParams: vec4f,      // (p00, p11, p22, p32)
  camPosAndNear: vec4f,       // (camX, camY, camZ, zNear)
  viewportAndEdge: vec4f,     // (vpW, vpH, projScale, targetEdgePx)
  patchBounds: vec4f,         // (originX, originZ, patchSize, handoffFadeM)
  substrateBounds: vec4f,     // (x0, z0, cell, invCell)
  substrateDims: vec4f,       // (nx, nz, invWidth, invDepth)
  canopyBounds: vec4f,        // (x0, z0, invWidth, invDepth)
  deformOriginAndMeta: vec4i, // (originX, originZ, prevOriginX, prevOriginZ)
  deformParams: vec4f,        // (cellM, invCellM, timeS, snowRecoveryRate)
  cbtParams: vec4u,           // (maxDepth, minBoundaryDepth, flags, debugMode)
  hizParams: vec4u,           // (hizW, hizH, hizMipCount, stampCount)
  sunDirAndIntensity: vec4f,  // (sunX, sunY, sunZ, sunIntensity)
  sunTintAndWet: vec4f,       // (sunR, sunG, sunB, wetness)
  shadeTintAndSnow: vec4f,    // (shadeR, shadeG, shadeB, snow)
  seasonAndDisp: vec4f,       // (autumnTurn, foliageRetention, dispScale, waterLevel)
  biomeFlags: vec4f,          // (isKarst, isLagoon, isHeath, isRedwood)
  scanAndBedrock: vec4f,      // (rockScanOn, floorScanOn, bedrockLayer, windRad)
  cloudAndShadow: vec4f,      // (cloudOffX, cloudOffZ, cloudCover, useCascade)
  shadowArea: vec4f,          // (x0, z0, invW, invD)
  cascadeInfo: vec4f,         // (cascadeRes, cascadeHalfM, cascadeRevZ, cascadeShadowBias)
  atmoExt: vec4f,             // (betaExtR, betaExtG, betaExtB, mieAnisotropy)
  atmoHaze: vec4f,            // (hazeScaleHeight, groundElevation, aerialStrength, useSkyLut)
  grassMapBounds: vec4f,      // (x0, z0, invW, invD)
  windAndExtra: vec4f,        // (windDirX, windDirZ, windSpeed, hasGrassTex)
  stampUnionBox: vec4i,       // (unionMinCx, unionMinCz, unionMaxCx, unionMaxCz)
  vsmBasisU: vec4f,           // (basisU.xyz, zAnchor + VSM_DEPTH_HALF)
  vsmBasisV: vec4f,           // (basisV.xyz, 1 / (2 * VSM_DEPTH_HALF))
  vsmModeAndDebug: vec4f,     // (vsmEnabled, canopyTransmitOn, vsmDebugMode, 0)
  vsmOrigins: array<vec4f, 5>, // (originU, originV, pageSize, invPageSize)
}

struct CbtIndirectArgs {
  drawVertexCount: u32,
  drawInstanceCount: u32,
  drawFirstVertex: u32,
  drawFirstInstance: u32,
  dispatchWgX: u32,
  dispatchWgY: u32,
  dispatchWgZ: u32,
  leafCount: u32,
  splitCount: u32,
  mergeCount: u32,
  maxDepthSeen: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
  pad3: u32,
  pad4: u32,
}

struct DeformCell {
  deltaHeight: f32,
  compaction: f32,
  decayMeta: f32,
  cellKey: u32,
}

struct DeformStampGpu {
  posRadDepth: vec4f,    // (x, z, radius, depth)
  dirRimAng: vec4f,      // (dirX, dirZ, dirStrength, rimScale)
  metaParams: vec4f,     // (angCoeff, timeS, compactionGain, f32(kindIndex))
  boxCells: vec4i,       // (minCx, minCz, maxCx, maxCz)
}

struct LebTri {
  v0: vec2f,
  v1: vec2f,
  v2: vec2f,
  depth: u32,
}

struct LebNb {
  left: u32,
  right: u32,
  edge: u32,
  node: u32,
}

fn cbtDepthOf(node: u32) -> u32 {
  return 31u - countLeadingZeros(node);
}

fn lebDecodeTri(node: u32) -> LebTri {
  let d = cbtDepthOf(node);
  let rootBit = (node >> (d - 1u)) & 1u;
  var p0 = select(vec2f(0.0, 0.0), vec2f(1.0, 1.0), rootBit != 0u);
  var p1 = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), rootBit != 0u);
  var p2 = select(vec2f(1.0, 0.0), vec2f(0.0, 1.0), rootBit != 0u);
  if (d >= 2u) {
    for (var s: i32 = i32(d) - 2; s >= 0; s = s - 1) {
      let bit = (node >> u32(s)) & 1u;
      let m = 0.5 * (p1 + p2);
      if (bit == 0u) {
        let n1 = p2;
        let n2 = p0;
        p0 = m;
        p1 = n1;
        p2 = n2;
      } else {
        let n2 = p1;
        let n1 = p0;
        p0 = m;
        p1 = n1;
        p2 = n2;
      }
    }
  }
  return LebTri(p0, p1, p2, d);
}

fn lebNeighborsWgsl(node: u32) -> LebNb {
  let d = cbtDepthOf(node);
  if (d < 1u) {
    return LebNb(0u, 0u, 0u, node);
  }
  let rootBit = (node >> (d - 1u)) & 1u;
  var l: u32 = 0u;
  var r: u32 = 0u;
  var e: u32 = select(3u, 2u, rootBit != 0u);
  var n: u32 = select(2u, 3u, rootBit != 0u);
  if (d >= 2u) {
    for (var s: i32 = i32(d) - 2; s >= 0; s = s - 1) {
      let bit = (node >> u32(s)) & 1u;
      if (bit == 0u) {
        let nl = (n << 1u) | 1u;
        let nr = select(0u, (e << 1u) | 1u, e != 0u);
        let ne = select(0u, (l << 1u) | 1u, l != 0u);
        n = n << 1u;
        l = nl;
        r = nr;
        e = ne;
      } else {
        let nl = select(0u, e << 1u, e != 0u);
        let nr = n << 1u;
        let ne = select(0u, r << 1u, r != 0u);
        n = (n << 1u) | 1u;
        l = nl;
        r = nr;
        e = ne;
      }
    }
  }
  return LebNb(l, r, e, n);
}

fn lebIsBoundaryTri(tri: LebTri) -> bool {
  let a = tri.v0;
  let b = tri.v1;
  let c = tri.v2;
  return (a.x == 0.0 && b.x == 0.0) || (b.x == 0.0 && c.x == 0.0) || (c.x == 0.0 && a.x == 0.0) ||
         (a.x == 1.0 && b.x == 1.0) || (b.x == 1.0 && c.x == 1.0) || (c.x == 1.0 && a.x == 1.0) ||
         (a.y == 0.0 && b.y == 0.0) || (b.y == 0.0 && c.y == 0.0) || (c.y == 0.0 && a.y == 0.0) ||
         (a.y == 1.0 && b.y == 1.0) || (b.y == 1.0 && c.y == 1.0) || (c.y == 1.0 && a.y == 1.0);
}

fn posModI32(n: i32, m: i32) -> u32 {
  let r = n % m;
  return u32(select(r, r + m, r < 0));
}

fn floorDivI32(n: i32, d: i32) -> i32 {
  let q = n / d;
  let r = n % d;
  return select(q, q - 1, r < 0);
}

fn deformKeyWgsl(cx: i32, cz: i32) -> u32 {
  let tx = u32(floorDivI32(cx, DEFORM_SIDE_I) + 32768) & 0xFFFFu;
  let tz = u32(floorDivI32(cz, DEFORM_SIDE_I) + 32768) & 0xFFFFu;
  return (tx << 16u) | tz;
}

fn deformSlotWgsl(cx: i32, cz: i32) -> u32 {
  return posModI32(cz, DEFORM_SIDE_I) * DEFORM_SIDE_U + posModI32(cx, DEFORM_SIDE_I);
}

fn sampleSubstrateUv(u: CbtUniforms, xz: vec2f) -> vec2f {
  let nx = u.substrateDims.x;
  let nz = u.substrateDims.y;
  let gx = (xz.x - u.substrateBounds.x) * u.substrateBounds.w;
  let gz = (xz.y - u.substrateBounds.y) * u.substrateBounds.w;
  let uu = clamp((gx + 0.5) / nx, 0.5 / nx, 1.0 - 0.5 / nx);
  let vv = clamp((gz + 0.5) / nz, 0.5 / nz, 1.0 - 0.5 / nz);
  return vec2f(uu, vv);
}

// Fast 4-tap cubic B-spline height interpolation blended to exact bilinear only in the outer handoff rim.
fn sampleSmoothHeight(
  heightTex: texture_2d<f32>,
  linClamp: sampler,
  u: CbtUniforms,
  xz: vec2f,
  smoothWeight: f32,
) -> vec4f {
  let uvLin = sampleSubstrateUv(u, xz);
  if (smoothWeight <= 0.001) {
    return textureSampleLevel(heightTex, linClamp, uvLin, 0.0);
  }
  let dims = vec2f(u.substrateDims.x, u.substrateDims.y);
  let invDims = 1.0 / dims;
  let tc = uvLin * dims - 0.5;
  let f = fract(tc);
  let f2 = f * f;
  let f3 = f2 * f;

  // Non-negative C2 cubic B-spline basis weights (strictly >= 0 so 4-tap bilinear offsets stay inside [0, 1]).
  let omf = vec2f(1.0) - f;
  let w0 = (omf * omf * omf) * (1.0 / 6.0);
  let w1 = (3.0 * f3 - 6.0 * f2 + 4.0) * (1.0 / 6.0);
  let w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) * (1.0 / 6.0);
  let w3 = f3 * (1.0 / 6.0);

  let s0 = w0 + w1;
  let s1 = w2 + w3;
  let f0 = w1 / max(s0, vec2f(1e-5));
  let f1 = w3 / max(s1, vec2f(1e-5));

  let t0 = clamp((tc - f - 0.5 + f0) * invDims, 0.5 * invDims, 1.0 - 0.5 * invDims);
  let t1 = clamp((tc - f + 1.5 + f1) * invDims, 0.5 * invDims, 1.0 - 0.5 * invDims);

  let h00 = textureSampleLevel(heightTex, linClamp, vec2f(t0.x, t0.y), 0.0);
  let h10 = textureSampleLevel(heightTex, linClamp, vec2f(t1.x, t0.y), 0.0);
  let h01 = textureSampleLevel(heightTex, linClamp, vec2f(t0.x, t1.y), 0.0);
  let h11 = textureSampleLevel(heightTex, linClamp, vec2f(t1.x, t1.y), 0.0);

  let bicubic = (h00 * s0.x + h10 * s1.x) * s0.y + (h01 * s0.x + h11 * s1.x) * s1.y;
  if (smoothWeight >= 0.999) {
    return bicubic;
  }
  let linSample = textureSampleLevel(heightTex, linClamp, uvLin, 0.0);
  return mix(linSample, bicubic, smoothWeight);
}
`;

/** Initialize CBT bitfield to uniform depth (`min(6, maxDepth)` -> 64 base triangles). */
export const CBT_INIT_WGSL = /* wgsl */ `
${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<uniform> u: CbtUniforms;
@group(0) @binding(1) var<storage, read_write> cbtHeap: array<u32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let wordIdx = gid.x;
  if (wordIdx >= CBT_WORD_COUNT) {
    return;
  }
  let initDepth = min(6u, clamp(u.cbtParams.x, 1u, CBT_DEPTH));
  let stride = 1u << (CBT_DEPTH - initDepth);
  var word: u32 = 0u;
  if (stride >= 32u) {
    let baseBit = wordIdx << 5u;
    if ((baseBit & (stride - 1u)) == 0u) {
      word = 1u;
    }
  } else {
    for (var b: u32 = 0u; b < 32u; b = b + stride) {
      word = word | (1u << b);
    }
  }
  cbtHeap[BIT_WRITE_BASE + wordIdx] = word;
  cbtHeap[BIT_READ_BASE + wordIdx] = word;
}
`;

function makeReduceLeafWgsl(useSubgroups: boolean): string {
  const enableLine = useSubgroups ? "enable subgroups;\n" : "";
  const sgBuiltins = useSubgroups ? ", @builtin(subgroup_size) sgSize: u32" : "";
  const reductionBody = useSubgroups
    ? /* wgsl */ `
  var cur: u32 = v;
  for (var s: u32 = 1u; s <= 8u; s = s + 1u) {
    let partnerOff = 1u << (s - 1u);
    if (partnerOff < sgSize) {
      cur = cur + subgroupShuffleXor(cur, partnerOff);
      let stepMask = (1u << s) - 1u;
      if ((lid & stepMask) == 0u) {
        let lvl = 18u - s;
        cbtHeap[SUM_TREE_BASE + (1u << lvl) + (wgIdx << (8u - s)) + (lid >> s)] = cur;
      }
    }
  }
  wgSum[lid] = cur;
  workgroupBarrier();
  for (var s: u32 = 1u; s <= 8u; s = s + 1u) {
    let partnerOff = 1u << (s - 1u);
    if (partnerOff >= sgSize) {
      let stepMask = (1u << s) - 1u;
      if ((lid & stepMask) == 0u) {
        let sumVal = wgSum[lid] + wgSum[lid + partnerOff];
        wgSum[lid] = sumVal;
        let lvl = 18u - s;
        cbtHeap[SUM_TREE_BASE + (1u << lvl) + (wgIdx << (8u - s)) + (lid >> s)] = sumVal;
      }
      workgroupBarrier();
    }
  }
`
    : /* wgsl */ `
  wgSum[lid] = v;
  workgroupBarrier();
  for (var s: u32 = 1u; s <= 8u; s = s + 1u) {
    let stepMask = (1u << s) - 1u;
    let partnerOff = 1u << (s - 1u);
    if ((lid & stepMask) == 0u) {
      let sumVal = wgSum[lid] + wgSum[lid + partnerOff];
      wgSum[lid] = sumVal;
      let lvl = 18u - s;
      cbtHeap[SUM_TREE_BASE + (1u << lvl) + (wgIdx << (8u - s)) + (lid >> s)] = sumVal;
    }
    workgroupBarrier();
  }
`;

  return /* wgsl */ `${enableLine}${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<storage, read_write> cbtHeap: array<u32>;

var<workgroup> wgSum: array<u32, 256>;

@compute @workgroup_size(256)
fn main(
  @builtin(global_invocation_id) gid3: vec3u,
  @builtin(local_invocation_id) lid3: vec3u,
  @builtin(workgroup_id) wg3: vec3u${sgBuiltins}
) {
  let gid = gid3.x;
  let lid = lid3.x;
  let wgIdx = wg3.x;
  let w0 = cbtHeap[BIT_WRITE_BASE + (gid << 1u)];
  let w1 = cbtHeap[BIT_WRITE_BASE + (gid << 1u) + 1u];
  cbtHeap[BIT_READ_BASE + (gid << 1u)] = w0;
  cbtHeap[BIT_READ_BASE + (gid << 1u) + 1u] = w1;
  let v = countOneBits(w0) + countOneBits(w1);
  cbtHeap[SUM_TREE_BASE + (1u << 18u) + gid] = v;
${reductionBody}
}
`;
}

function makeReduceTopWgsl(useSubgroups: boolean): string {
  const enableLine = useSubgroups ? "enable subgroups;\n" : "";
  const sgBuiltins = useSubgroups ? ", @builtin(subgroup_size) sgSize: u32" : "";
  const reductionBody = useSubgroups
    ? /* wgsl */ `
  var cur: u32 = s8;
  for (var s: u32 = 1u; s <= 8u; s = s + 1u) {
    let partnerOff = 1u << (s - 1u);
    if (partnerOff < sgSize) {
      cur = cur + subgroupShuffleXor(cur, partnerOff);
      let stepMask = (1u << s) - 1u;
      if ((lid & stepMask) == 0u) {
        let lvl = 8u - s;
        cbtHeap[SUM_TREE_BASE + (1u << lvl) + (lid >> s)] = cur;
      }
    }
  }
  wgSum[lid] = cur;
  workgroupBarrier();
  for (var s: u32 = 1u; s <= 8u; s = s + 1u) {
    let partnerOff = 1u << (s - 1u);
    if (partnerOff >= sgSize) {
      let stepMask = (1u << s) - 1u;
      if ((lid & stepMask) == 0u) {
        let sumVal = wgSum[lid] + wgSum[lid + partnerOff];
        wgSum[lid] = sumVal;
        let lvl = 8u - s;
        cbtHeap[SUM_TREE_BASE + (1u << lvl) + (lid >> s)] = sumVal;
      }
      workgroupBarrier();
    }
  }
`
    : /* wgsl */ `
  wgSum[lid] = s8;
  workgroupBarrier();
  for (var s: u32 = 1u; s <= 8u; s = s + 1u) {
    let stepMask = (1u << s) - 1u;
    let partnerOff = 1u << (s - 1u);
    if ((lid & stepMask) == 0u) {
      let sumVal = wgSum[lid] + wgSum[lid + partnerOff];
      wgSum[lid] = sumVal;
      let lvl = 8u - s;
      cbtHeap[SUM_TREE_BASE + (1u << lvl) + (lid >> s)] = sumVal;
    }
    workgroupBarrier();
  }
`;

  return /* wgsl */ `${enableLine}${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<storage, read_write> cbtHeap: array<u32>;
@group(0) @binding(1) var<storage, read_write> indirectArgs: CbtIndirectArgs;

var<workgroup> wgSum: array<u32, 256>;

@compute @workgroup_size(256)
fn main(
  @builtin(local_invocation_id) lid3: vec3u${sgBuiltins}
) {
  let lid = lid3.x;
  let base10 = SUM_TREE_BASE + 1024u + (lid << 2u);
  let a0 = cbtHeap[base10 + 0u];
  let a1 = cbtHeap[base10 + 1u];
  let a2 = cbtHeap[base10 + 2u];
  let a3 = cbtHeap[base10 + 3u];
  let s9a = a0 + a1;
  let s9b = a2 + a3;
  cbtHeap[SUM_TREE_BASE + 512u + (lid << 1u) + 0u] = s9a;
  cbtHeap[SUM_TREE_BASE + 512u + (lid << 1u) + 1u] = s9b;
  let s8 = s9a + s9b;
  cbtHeap[SUM_TREE_BASE + 256u + lid] = s8;
${reductionBody}
  if (lid == 0u) {
    let totalLeaves = cbtHeap[SUM_TREE_BASE + 1u];
    indirectArgs.drawVertexCount = totalLeaves * 3u;
    indirectArgs.drawInstanceCount = 1u;
    indirectArgs.drawFirstVertex = 0u;
    indirectArgs.drawFirstInstance = 0u;
    indirectArgs.dispatchWgX = clamp((totalLeaves + 63u) / 64u, 1u, 65535u);
    indirectArgs.dispatchWgY = 1u;
    indirectArgs.dispatchWgZ = 1u;
    indirectArgs.leafCount = totalLeaves;
  }
}
`;
}

export const CBT_REDUCE_LEAF_TIER_A_WGSL = makeReduceLeafWgsl(true);
export const CBT_REDUCE_LEAF_TIER_B_WGSL = makeReduceLeafWgsl(false);
export const CBT_REDUCE_TOP_TIER_A_WGSL = makeReduceTopWgsl(true);
export const CBT_REDUCE_TOP_TIER_B_WGSL = makeReduceTopWgsl(false);

/** Split & Merge compute pass (2 storage buffers, 2 sampled textures). */
export const CBT_UPDATE_WGSL = /* wgsl */ `
${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<uniform> u: CbtUniforms;
@group(0) @binding(1) var<storage, read_write> cbtHeap: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read> deformGrid: array<DeformCell>;
@group(0) @binding(3) var heightTex: texture_2d<f32>;
@group(0) @binding(4) var prevHiZTex: texture_2d<f32>;
@group(0) @binding(5) var linClamp: sampler;

fn readHeapAtomic(idx: u32) -> u32 {
  return atomicLoad(&cbtHeap[idx]);
}

fn cbtNodeValueAtomic(node: u32) -> u32 {
  if (node == 0u) { return 0u; }
  let d = cbtDepthOf(node);
  if (d <= 18u) {
    return readHeapAtomic(SUM_TREE_BASE + node);
  }
  let shift = CBT_DEPTH - d;
  let span = 1u << shift;
  let bitPos = (node << shift) - (1u << CBT_DEPTH);
  let word = readHeapAtomic(BIT_READ_BASE + (bitPos >> 5u));
  let bitInWord = bitPos & 31u;
  let mask = select((1u << min(span, 31u)) - 1u, 0xFFFFFFFFu, span >= 32u);
  return countOneBits((word >> bitInWord) & mask);
}

fn cbtDecodeNodeAtomic(leafIdx: u32) -> u32 {
  var node: u32 = 1u;
  var idx: u32 = leafIdx;
  var curVal: u32 = readHeapAtomic(SUM_TREE_BASE + 1u);
  var d: u32 = 0u;
  while (curVal > 1u && d < 18u) {
    let lc = node << 1u;
    let lv = readHeapAtomic(SUM_TREE_BASE + lc);
    if (idx < lv) {
      node = lc;
      curVal = lv;
    } else {
      idx = idx - lv;
      node = lc | 1u;
      curVal = curVal - lv;
    }
    d = d + 1u;
  }
  if (curVal <= 1u) {
    return node;
  }
  let word0 = (node - (1u << 18u)) << 1u;
  let w0 = readHeapAtomic(BIT_READ_BASE + word0);
  let lv19 = countOneBits(w0);
  var w: u32;
  if (idx < lv19) {
    node = node << 1u;
    curVal = lv19;
    w = w0;
  } else {
    idx = idx - lv19;
    node = (node << 1u) | 1u;
    curVal = curVal - lv19;
    w = readHeapAtomic(BIT_READ_BASE + word0 + 1u);
  }
  var halfSpan: u32 = 16u;
  while (curVal > 1u && halfSpan > 0u) {
    let loMask = (1u << halfSpan) - 1u;
    let loBits = w & loMask;
    let lv = countOneBits(loBits);
    if (idx < lv) {
      node = node << 1u;
      curVal = lv;
      w = loBits;
    } else {
      idx = idx - lv;
      node = (node << 1u) | 1u;
      curVal = curVal - lv;
      w = w >> halfSpan;
    }
    halfSpan = halfSpan >> 1u;
  }
  return node;
}

fn cbtSetSplitBit(node: u32) {
  let d = cbtDepthOf(node);
  if (d >= CBT_DEPTH) { return; }
  let bitPos = ((node << (CBT_DEPTH - d)) - (1u << CBT_DEPTH)) + (1u << (CBT_DEPTH - d - 1u));
  atomicOr(&cbtHeap[BIT_WRITE_BASE + (bitPos >> 5u)], 1u << (bitPos & 31u));
}

fn cbtClearMergeBit(base: u32) {
  let d = cbtDepthOf(base);
  if (d >= CBT_DEPTH) { return; }
  let bitPos = ((base << (CBT_DEPTH - d)) - (1u << CBT_DEPTH)) + (1u << (CBT_DEPTH - d - 1u));
  atomicAnd(&cbtHeap[BIT_WRITE_BASE + (bitPos >> 5u)], ~(1u << (bitPos & 31u)));
}

fn lebSplitNodeGpu(node: u32) {
  let d = cbtDepthOf(node);
  if (d < 1u || d >= CBT_DEPTH) { return; }
  cbtSetSplitBit(node);
  var e = lebNeighborsWgsl(node).edge;
  while (e > 1u) {
    cbtSetSplitBit(e);
    let p = e >> 1u;
    if (p <= 1u) { break; }
    cbtSetSplitBit(p);
    e = lebNeighborsWgsl(p).edge;
  }
}

fn sampleDeformFast(xz: vec2f) -> f32 {
  if ((u.cbtParams.z & FLAG_HAS_DEFORM) == 0u) {
    return 0.0;
  }
  let fx = xz.x * u.deformParams.y - 0.5;
  let fz = xz.y * u.deformParams.y - 0.5;
  let cx = i32(floor(fx));
  let cz = i32(floor(fz));
  let ox = u.deformOriginAndMeta.x;
  let oz = u.deformOriginAndMeta.y;
  if (cx < ox || cx >= ox + DEFORM_SIDE_I || cz < oz || cz >= oz + DEFORM_SIDE_I) {
    return 0.0;
  }
  let slot = deformSlotWgsl(cx, cz);
  let cell = deformGrid[slot];
  if (cell.cellKey != deformKeyWgsl(cx, cz)) {
    return 0.0;
  }
  var dh = cell.deltaHeight;
  if (cell.decayMeta > 0.0) {
    let age = max(0.0, u.deformParams.z - (cell.decayMeta - 1.0));
    dh = dh * exp(-u.deformParams.w * age);
  }
  return dh;
}

fn sphereInFrustumCbt(center: vec3f, radius: f32) -> bool {
  for (var i = 0u; i < 6u; i = i + 1u) {
    let p = u.frustumPlanes[i];
    if (dot(p.xyz, center) + p.w < -radius) {
      return false;
    }
  }
  return true;
}

fn isOccludedHiZCbt(center: vec3f, radius: f32) -> bool {
  let mipCount = u.hizParams.z;
  if (mipCount == 0u || (u.cbtParams.z & FLAG_ENABLE_HIZ) == 0u || (u.cbtParams.z & FLAG_HAS_PREV_HIZ) == 0u) {
    return false;
  }
  let v = (u.prevViewMat * vec4f(center, 1.0)).xyz;
  let cx = v.x;
  let cy = v.y;
  let cz = -v.z;
  let zNear = u.camPosAndNear.w;
  if (cz - radius <= zNear) {
    return false;
  }
  let p00 = u.prevProjParams.x;
  let p11 = u.prevProjParams.y;
  let p22 = u.prevProjParams.z;
  let p32 = u.prevProjParams.w;

  let tx = sqrt(max(0.0, cx * cx + cz * cz - radius * radius));
  let lx = cx * tx - cz * radius;
  let lz = cz * tx + cx * radius;
  let rx = cx * tx + cz * radius;
  let rz = cz * tx - cx * radius;
  let ndcMinX = select(-2.0, (lx / lz) * p00, lz > 1e-6);
  let ndcMaxX = select(2.0, (rx / rz) * p00, rz > 1e-6);

  let ty = sqrt(max(0.0, cy * cy + cz * cz - radius * radius));
  let dy = cy * ty - cz * radius;
  let dz = cz * ty + cy * radius;
  let uy = cy * ty + cz * radius;
  let uz = cz * ty - cy * radius;
  let ndcMinY = select(-2.0, (dy / dz) * p11, dz > 1e-6);
  let ndcMaxY = select(2.0, (uy / uz) * p11, uz > 1e-6);

  if (ndcMaxX < -1.0 || ndcMinX > 1.0 || ndcMaxY < -1.0 || ndcMinY > 1.0) {
    return false;
  }

  let u0 = clamp(ndcMinX * 0.5 + 0.5, 0.0, 1.0);
  let u1 = clamp(ndcMaxX * 0.5 + 0.5, 0.0, 1.0);
  let v0 = clamp(0.5 - ndcMaxY * 0.5, 0.0, 1.0);
  let v1 = clamp(0.5 - ndcMinY * 0.5, 0.0, 1.0);

  let hizW = i32(u.hizParams.x);
  let hizH = i32(u.hizParams.y);
  let px0 = clamp(i32(floor(u0 * f32(hizW))), 0, hizW - 1);
  let px1 = clamp(i32(floor(u1 * f32(hizW))), 0, hizW - 1);
  let py0 = clamp(i32(floor(v0 * f32(hizH))), 0, hizH - 1);
  let py1 = clamp(i32(floor(v1 * f32(hizH))), 0, hizH - 1);

  let span = max(px1 - px0 + 1, py1 - py0 + 1);
  let rawMip = i32(ceil(log2(f32(max(1, span)))));
  let mip = u32(clamp(rawMip, 0, i32(mipCount) - 1));
  let mipDims = vec2i(textureDimensions(prevHiZTex, i32(mip)));
  let tx0 = min(mipDims.x - 1, px0 >> mip);
  let tx1 = min(mipDims.x - 1, px1 >> mip);
  let ty0 = min(mipDims.y - 1, py0 >> mip);
  let ty1 = min(mipDims.y - 1, py1 >> mip);

  let d00 = textureLoad(prevHiZTex, vec2i(tx0, ty0), i32(mip)).x;
  let d10 = textureLoad(prevHiZTex, vec2i(tx1, ty0), i32(mip)).x;
  let d01 = textureLoad(prevHiZTex, vec2i(tx0, ty1), i32(mip)).x;
  let d11 = textureLoad(prevHiZTex, vec2i(tx1, ty1), i32(mip)).x;
  let occMin = min(min(d00, d10), min(d01, d11));

  let dNear = cz - radius;
  let nearDepth = clamp((p32 - p22 * dNear) / dNear, 0.0, 1.0);
  return nearDepth + 2e-4 < occMin;
}

fn evalTriangleEdgePx(tri: LebTri) -> f32 {
  let org = u.patchBounds.xy;
  let sz = u.patchBounds.z;
  let xz0 = org + tri.v0 * sz;
  let xz1 = org + tri.v1 * sz;
  let xz2 = org + tri.v2 * sz;

  let h0 = textureSampleLevel(heightTex, linClamp, sampleSubstrateUv(u, xz0), 0.0).r + sampleDeformFast(xz0);
  let h1 = textureSampleLevel(heightTex, linClamp, sampleSubstrateUv(u, xz1), 0.0).r + sampleDeformFast(xz1);
  let h2 = textureSampleLevel(heightTex, linClamp, sampleSubstrateUv(u, xz2), 0.0).r + sampleDeformFast(xz2);

  let p0 = vec3f(xz0.x, h0, xz0.y);
  let p1 = vec3f(xz1.x, h1, xz1.y);
  let p2 = vec3f(xz2.x, h2, xz2.y);

  let edgeLen = length(p2 - p1);
  let center = (p0 + p1 + p2) * (1.0 / 3.0);
  // Scale bounding-sphere vertical safety margin with triangle size so coarse triangles over tall ridges never falsely cull.
  let rad = max(length(p0 - center), max(length(p1 - center), length(p2 - center))) + max(0.65, edgeLen * 0.35);

  let hypMid = 0.5 * (p1 + p2);
  let dist = max(length(hypMid - u.camPosAndNear.xyz), u.camPosAndNear.w);
  let centerXz = (xz0 + xz1 + xz2) * (1.0 / 3.0);
  var hasDeform = false;
  var deformBoost: f32 = 1.0;
  if ((u.cbtParams.z & FLAG_HAS_DEFORM) != 0u) {
    let defMax = max(
      max(abs(sampleDeformFast(xz0)), max(abs(sampleDeformFast(xz1)), abs(sampleDeformFast(xz2)))),
      max(abs(sampleDeformFast(hypMid.xz)), abs(sampleDeformFast(centerXz))),
    );
    hasDeform = defMax > 0.008;
    deformBoost = select(1.0, 1.35, hasDeform);
  }

  // Keep off-frustum & Hi-Z-occluded nearby shadow-casters and deformation craters subdivided
  // so ridges (< 42 m) and divots/craters (< 44 m) behind or beside the view still cast crisp VSM/cascade shadows.
  if (!sphereInFrustumCbt(center, rad) || (tri.depth >= 8u && isOccludedHiZCbt(center, rad))) {
    let targetEdge = max(1.0, u.viewportAndEdge.w);
    let maxDepth = clamp(u.cbtParams.x, 6u, CBT_DEPTH);
    if (hasDeform && dist < 44.0) {
      return select(0.0, targetEdge * 1.25, tri.depth < min(maxDepth, 14u));
    }
    if (dist < 42.0) {
      return select(0.0, targetEdge * 1.25, tri.depth < min(maxDepth, 10u));
    }
    return 0.0;
  }

  return (edgeLen / dist) * u.viewportAndEdge.z * deformBoost;
}

fn wantsKeepSplit(parentNode: u32, maxDepth: u32, minBoundDepth: u32, mergeEdgePx: f32) -> bool {
  let tri = lebDecodeTri(parentNode);
  if (tri.depth >= maxDepth) {
    return false;
  }
  if (tri.depth < 4u) {
    return true;
  }
  if (lebIsBoundaryTri(tri) && tri.depth < minBoundDepth) {
    return true;
  }
  return evalTriangleEdgePx(tri) >= mergeEdgePx;
}

@compute @workgroup_size(64)
fn main(
  @builtin(global_invocation_id) gid3: vec3u,
  @builtin(num_workgroups) numWg: vec3u,
) {
  if ((u.cbtParams.z & FLAG_FREEZE_SUBDIV) != 0u) {
    return;
  }
  let leafCount = readHeapAtomic(SUM_TREE_BASE + 1u);
  let stride = max(1u, numWg.x) * 64u;
  let maxDepth = clamp(u.cbtParams.x, 6u, CBT_DEPTH);
  let minBoundDepth = min(maxDepth, u.cbtParams.y);
  let targetEdgePx = max(1.0, u.viewportAndEdge.w);
  let mergeEdgePx = targetEdgePx * 0.45;
  let isMerge = (u.cbtParams.z & FLAG_UPDATE_MERGE) != 0u;

  for (var leafIdx: u32 = gid3.x; leafIdx < leafCount; leafIdx = leafIdx + stride) {
    let node = cbtDecodeNodeAtomic(leafIdx);
    if (!isMerge) {
      // Split pass (atomicOr only -> 100% crack-free)
      let tri = lebDecodeTri(node);
      if (tri.depth >= maxDepth) {
        continue;
      }
      let forceMin = (tri.depth < 4u) || (lebIsBoundaryTri(tri) && tri.depth < minBoundDepth);
      if (forceMin || evalTriangleEdgePx(tri) > targetEdgePx) {
        lebSplitNodeGpu(node);
      }
    } else {
      // Merge pass (atomicAnd only on canonical diamond pairs -> 100% crack-free)
      if ((node & 1u) != 0u) {
        continue;
      }
      let d = cbtDepthOf(node);
      if (d <= 4u) {
        continue;
      }
      let base = node >> 1u;
      if (cbtNodeValueAtomic(base) != 2u) {
        continue;
      }
      let top = lebNeighborsWgsl(base).edge;
      if (top != 0u) {
        if (cbtNodeValueAtomic(top) != 2u || base > top) {
          continue;
        }
        if (!wantsKeepSplit(base, maxDepth, minBoundDepth, mergeEdgePx) &&
            !wantsKeepSplit(top, maxDepth, minBoundDepth, mergeEdgePx)) {
          cbtClearMergeBit(base);
          cbtClearMergeBit(top);
        }
      } else {
        if (!wantsKeepSplit(base, maxDepth, minBoundDepth, mergeEdgePx)) {
          cbtClearMergeBit(base);
        }
      }
    }
  }
}
`;

/** Toroidal `DeformationClipmap` disjoint row/column scroll clear & full reset compute shader (1 storage buffer). */
export const DEFORM_CLEAR_WGSL = /* wgsl */ `
${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<uniform> u: CbtUniforms;
@group(0) @binding(1) var<storage, read_write> deformGrid: array<DeformCell>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let ox = u.deformOriginAndMeta.x;
  let oz = u.deformOriginAndMeta.y;
  let dx = ox - u.deformOriginAndMeta.z;
  let dz = oz - u.deformOriginAndMeta.w;
  let absDx = abs(dx);
  let absDz = abs(dz);
  let fullClear = ((u.cbtParams.z & FLAG_DEFORM_FULL_CLEAR) != 0u) || (absDx >= DEFORM_SIDE_I) || (absDz >= DEFORM_SIDE_I);

  var cx: i32 = ox;
  var cz: i32 = oz;
  if (fullClear) {
    if (idx >= DEFORM_SIDE_U * DEFORM_SIDE_U) {
      return;
    }
    cx = ox + i32(idx % DEFORM_SIDE_U);
    cz = oz + i32(idx / DEFORM_SIDE_U);
  } else {
    let xCount = u32(absDx) * DEFORM_SIDE_U;
    let remX = DEFORM_SIDE_U - u32(absDx);
    let zCount = u32(absDz) * remX;
    if (idx >= xCount + zCount) {
      return;
    }
    if (idx < xCount) {
      let colOff = i32(idx / DEFORM_SIDE_U);
      let rowOff = i32(idx % DEFORM_SIDE_U);
      cx = select(ox + colOff, ox + DEFORM_SIDE_I - dx + colOff, dx > 0);
      cz = oz + rowOff;
    } else {
      let k = idx - xCount;
      let rowOff = i32(k / remX);
      let colOff = i32(k % remX);
      let xBase = select(ox + absDx, ox, dx >= 0);
      cx = xBase + colOff;
      cz = select(oz + rowOff, oz + DEFORM_SIDE_I - dz + rowOff, dz > 0);
    }
  }
  let slot = deformSlotWgsl(cx, cz);
  let key = deformKeyWgsl(cx, cz);
  deformGrid[slot] = DeformCell(0.0, 0.0, 0.0, key);
}
`;

/** Race-free `DeformationClipmap` stamp compute shader (2 storage buffers, sequential multi-stamp per cell). */
export const DEFORM_STAMP_WGSL = /* wgsl */ `
${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<uniform> u: CbtUniforms;
@group(0) @binding(1) var<storage, read_write> deformGrid: array<DeformCell>;
@group(0) @binding(2) var<storage, read> stamps: array<DeformStampGpu>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let stampCount = u.hizParams.w;
  if (stampCount == 0u) {
    return;
  }
  let cx = u.stampUnionBox.x + i32(gid.x);
  let cz = u.stampUnionBox.y + i32(gid.y);
  if (cx > u.stampUnionBox.z || cz > u.stampUnionBox.w) {
    return;
  }
  let ox = u.deformOriginAndMeta.x;
  let oz = u.deformOriginAndMeta.y;
  if (cx < ox || cx >= ox + DEFORM_SIDE_I || cz < oz || cz >= oz + DEFORM_SIDE_I) {
    return;
  }

  let wx = (f32(cx) + 0.5) * DEFORM_CELL_F;
  let wz = (f32(cz) + 0.5) * DEFORM_CELL_F;
  let slot = deformSlotWgsl(cx, cz);
  let key = deformKeyWgsl(cx, cz);
  let existing = deformGrid[slot];

  var curH: f32 = 0.0;
  var curComp: f32 = 0.0;
  var curMeta: f32 = 0.0;
  var validExisting = existing.cellKey == key;
  if (validExisting) {
    curH = existing.deltaHeight;
    curComp = existing.compaction;
    curMeta = existing.decayMeta;
  }
  var touched = false;

  for (var s: u32 = 0u; s < stampCount; s = s + 1u) {
    let st = stamps[s];
    if (cx < st.boxCells.x || cx > st.boxCells.z || cz < st.boxCells.y || cz > st.boxCells.w) {
      continue;
    }
    let dx = wx - st.posRadDepth.x;
    let dz = wz - st.posRadDepth.y;
    let rad = max(1e-4, st.posRadDepth.z);
    let depth = st.posRadDepth.w;
    let r = sqrt(dx * dx + dz * dz);
    let uu = r / rad;

    var fDep: f32 = 0.0;
    if (uu < 1.0) {
      let q = 1.0 - uu * uu;
      fDep = q * q;
    }
    var fRim: f32 = 0.0;
    if (uu > RIM_U_IN_F && uu < RIM_U_OUT_F) {
      let t = (uu - RIM_U_IN_F) / RIM_SPAN_F;
      let sv = sin(PI_F * t);
      var ang: f32 = 1.0;
      let dirStr = st.dirRimAng.z;
      if (dirStr > 1e-4 && r > 1e-5) {
        let cosT = (dx * st.dirRimAng.x + dz * st.dirRimAng.y) / r;
        ang = 1.0 + st.metaParams.x * dirStr * cosT;
      }
      fRim = sv * sv * ang;
    }
    if (fDep == 0.0 && fRim == 0.0) {
      continue;
    }

    if (curMeta > 0.0) {
      let age = max(0.0, st.metaParams.y - (curMeta - 1.0));
      let decay = exp(-u.deformParams.w * age);
      curH = curH * decay;
      curComp = curComp * decay;
    }

    let rimScale = st.dirRimAng.w;
    let depthComp = clamp(depth / 0.12, 0.25, 1.0);
    let addH = depth * (-fDep + rimScale * fRim);
    let addComp = (0.85 * fDep + 0.20 * fRim) * st.metaParams.z * depthComp;
    let isSnow = st.metaParams.w > 2.5;
    curH = clamp(curH + addH, -2.0, 2.0);
    curComp = clamp(curComp + addComp, 0.0, 1.0);
    curMeta = select(0.0, st.metaParams.y + 1.0, isSnow);
    touched = true;
  }

  if (touched) {
    deformGrid[slot] = DeformCell(curH, curComp, curMeta, key);
  }
}
`;

/** Conservative Hi-Z mip0 builder from depth texture (0 storage buffers, 1 sampled texture). */
export const CBT_HIZ_MIP0_WGSL = /* wgsl */ `
@group(0) @binding(0) var srcDepth: texture_2d<f32>;
@group(0) @binding(1) var dstMip0: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(dstMip0);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y) { return; }
  let srcDims = textureDimensions(srcDepth, 0);
  let dstW = max(1u, dstDims.x);
  let dstH = max(1u, dstDims.y);
  let x0 = min(srcDims.x - 1u, (gid.x * srcDims.x) / dstW);
  let x1 = min(srcDims.x - 1u, max(x0, ((gid.x + 1u) * srcDims.x - 1u) / dstW));
  let y0 = min(srcDims.y - 1u, (gid.y * srcDims.y) / dstH);
  let y1 = min(srcDims.y - 1u, max(y0, ((gid.y + 1u) * srcDims.y - 1u) / dstH));

  var minD: f32 = 1.0;
  for (var y: u32 = y0; y <= y1; y = y + 1u) {
    for (var x: u32 = x0; x <= x1; x = x + 1u) {
      minD = min(minD, textureLoad(srcDepth, vec2i(i32(x), i32(y)), 0).r);
    }
  }
  textureStore(dstMip0, vec2i(gid.xy), vec4f(minD, 0.0, 0.0, 1.0));
}
`;

/** Conservative reversed-Z min Hi-Z downsample (0 storage buffers, 1 sampled texture). */
export const CBT_HIZ_DOWN_WGSL = /* wgsl */ `
@group(0) @binding(0) var srcMip: texture_2d<f32>;
@group(0) @binding(1) var dstMip: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(dstMip);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y) { return; }
  let srcDims = vec2i(textureDimensions(srcMip, 0));
  let base = vec2i(gid.xy) * 2;
  let maxS = srcDims - vec2i(1);
  let d00 = textureLoad(srcMip, min(base + vec2i(0, 0), maxS), 0).r;
  let d10 = textureLoad(srcMip, min(base + vec2i(1, 0), maxS), 0).r;
  let d01 = textureLoad(srcMip, min(base + vec2i(0, 1), maxS), 0).r;
  let d11 = textureLoad(srcMip, min(base + vec2i(1, 1), maxS), 0).r;
  var m = min(min(d00, d10), min(d01, d11));
  if ((srcDims.x & 1) != 0 && i32(gid.x) == i32(dstDims.x) - 1) {
    let e0 = textureLoad(srcMip, min(base + vec2i(2, 0), maxS), 0).r;
    let e1 = textureLoad(srcMip, min(base + vec2i(2, 1), maxS), 0).r;
    m = min(m, min(e0, e1));
  }
  if ((srcDims.y & 1) != 0 && i32(gid.y) == i32(dstDims.y) - 1) {
    let f0 = textureLoad(srcMip, min(base + vec2i(0, 2), maxS), 0).r;
    let f1 = textureLoad(srcMip, min(base + vec2i(1, 2), maxS), 0).r;
    m = min(m, min(f0, f1));
    if ((srcDims.x & 1) != 0 && i32(gid.x) == i32(dstDims.x) - 1) {
      let fc = textureLoad(srcMip, min(base + vec2i(2, 2), maxS), 0).r;
      m = min(m, fc);
    }
  }
  textureStore(dstMip, vec2i(gid.xy), vec4f(m, 0.0, 0.0, 1.0));
}
`;

/** Shared vertex displacement helpers for both Main CBT Render & Shadow Cascade Render. */
const CBT_DISPLACEMENT_WGSL = /* wgsl */ `
fn readHeapNonAtomic(idx: u32) -> u32 {
  return cbtHeap[idx];
}

fn cbtDecodeNodeRead(leafIdx: u32) -> u32 {
  var node: u32 = 1u;
  var idx: u32 = leafIdx;
  var curVal: u32 = readHeapNonAtomic(SUM_TREE_BASE + 1u);
  var d: u32 = 0u;
  while (curVal > 1u && d < 18u) {
    let lc = node << 1u;
    let lv = readHeapNonAtomic(SUM_TREE_BASE + lc);
    if (idx < lv) {
      node = lc;
      curVal = lv;
    } else {
      idx = idx - lv;
      node = lc | 1u;
      curVal = curVal - lv;
    }
    d = d + 1u;
  }
  if (curVal <= 1u) {
    return node;
  }
  let word0 = (node - (1u << 18u)) << 1u;
  let w0 = readHeapNonAtomic(BIT_READ_BASE + word0);
  let lv19 = countOneBits(w0);
  var w: u32;
  if (idx < lv19) {
    node = node << 1u;
    curVal = lv19;
    w = w0;
  } else {
    idx = idx - lv19;
    node = (node << 1u) | 1u;
    curVal = curVal - lv19;
    w = readHeapNonAtomic(BIT_READ_BASE + word0 + 1u);
  }
  var halfSpan: u32 = 16u;
  while (curVal > 1u && halfSpan > 0u) {
    let loMask = (1u << halfSpan) - 1u;
    let loBits = w & loMask;
    let lv = countOneBits(loBits);
    if (idx < lv) {
      node = node << 1u;
      curVal = lv;
      w = loBits;
    } else {
      idx = idx - lv;
      node = (node << 1u) | 1u;
      curVal = curVal - lv;
      w = w >> halfSpan;
    }
    halfSpan = halfSpan >> 1u;
  }
  return node;
}

fn sampleDeformCell(cx: i32, cz: i32) -> vec2f {
  let ox = u.deformOriginAndMeta.x;
  let oz = u.deformOriginAndMeta.y;
  if (cx < ox || cx >= ox + DEFORM_SIDE_I || cz < oz || cz >= oz + DEFORM_SIDE_I) {
    return vec2f(0.0, 0.0);
  }
  let slot = deformSlotWgsl(cx, cz);
  let cell = deformGrid[slot];
  if (cell.cellKey != deformKeyWgsl(cx, cz)) {
    return vec2f(0.0, 0.0);
  }
  var dh = cell.deltaHeight;
  var comp = cell.compaction;
  if (cell.decayMeta > 0.0) {
    let age = max(0.0, u.deformParams.z - (cell.decayMeta - 1.0));
    let decay = exp(-u.deformParams.w * age);
    dh = dh * decay;
    comp = comp * decay;
  }
  return vec2f(dh, comp);
}

struct DeformBilinearSample {
  dh: f32,
  compaction: f32,
  gradX: f32,
  gradZ: f32,
}

fn sampleDeformWithGrad(xz: vec2f) -> DeformBilinearSample {
  if ((u.cbtParams.z & FLAG_HAS_DEFORM) == 0u) {
    return DeformBilinearSample(0.0, 0.0, 0.0, 0.0);
  }
  let center = (vec2f(f32(u.deformOriginAndMeta.x), f32(u.deformOriginAndMeta.y)) + vec2f(f32(DEFORM_SIDE_I) * 0.5)) * DEFORM_CELL_F;
  let dBox = max(abs(xz.x - center.x), abs(xz.y - center.y));
  if (dBox >= DEFORM_HALF_M) {
    return DeformBilinearSample(0.0, 0.0, 0.0, 0.0);
  }
  let fx = xz.x * u.deformParams.y - 0.5;
  let fz = xz.y * u.deformParams.y - 0.5;
  let ix = i32(floor(fx));
  let iz = i32(floor(fz));
  let tx = fx - f32(ix);
  let tz = fz - f32(iz);

  let c00 = sampleDeformCell(ix, iz);
  let c10 = sampleDeformCell(ix + 1, iz);
  let c01 = sampleDeformCell(ix, iz + 1);
  let c11 = sampleDeformCell(ix + 1, iz + 1);
  let raw = mix(mix(c00, c10, tx), mix(c01, c11, tx), tz);
  let gx = ((c10.x - c00.x) * (1.0 - tz) + (c11.x - c01.x) * tz) * u.deformParams.y;
  let gz = ((c01.x - c00.x) * (1.0 - tx) + (c11.x - c10.x) * tx) * u.deformParams.y;

  let fade = 1.0 - smoothstep(DEFORM_HALF_M - 1.5, DEFORM_HALF_M - 0.15, dBox);
  return DeformBilinearSample(raw.x * fade, raw.y * fade, gx * fade, gz * fade);
}

fn evalPatchEdgeFade(xz: vec2f) -> f32 {
  let halfSz = u.patchBounds.z * 0.5;
  let center = u.patchBounds.xy + vec2f(halfSz, halfSz);
  let dBox = max(abs(xz.x - center.x), abs(xz.y - center.y));
  let fadeSpan = max(1.5, u.patchBounds.w);
  // Reach 0.0 by halfSz - 0.35 (matching BiomeGround.mesh discard apron) so overlap strip is displacement-free.
  return 1.0 - smoothstep(halfSz - fadeSpan, halfSz - 0.35, dBox);
}

struct LocalSurfaceWeights {
  macroMask: f32,
  hummockAmp: f32,
  shelter: f32,
  sandy: f32,
  steep: f32,
}

fn evalMicroHeightWithWeights(xz: vec2f, w: LocalSurfaceWeights) -> f32 {
  if (w.macroMask <= 0.001) {
    return 0.0;
  }
  var trailDisp: f32 = 0.0;
  var trailCore: f32 = 0.0;
  if (u.biomeFlags.w > 0.5) {
    let cx = sin(xz.y * 0.048 + 0.35) * 3.5 + cos(xz.y * 0.11 - 0.4) * 1.4;
    let absD = abs(xz.x - cx);
    let hw = 1.45 + sin(xz.y * 0.21) * 0.22 + cos(xz.y * 0.47) * 0.12;
    let trailEdge = smoothstep(148.0, 126.0, max(abs(xz.x), abs(xz.y)));
    let rutTrack = exp(-pow((absD - 0.56) / 0.26, 2.0));
    let centerCrown = exp(-pow(absD / 0.26, 2.0));
    let vergeBerm = exp(-pow((absD - hw * 1.02) / 0.48, 2.0));
    let nTrail = textureSampleLevel(noiseTex, linRepeat, xz * 0.18 + vec2f(0.13, 0.29), 0.0).r;
    trailDisp = (centerCrown * 0.020 - rutTrack * 0.068 + vergeBerm * 0.038) * (0.78 + nTrail * 0.44) * trailEdge;
    trailCore = smoothstep(hw * 0.95, hw * 0.30, absD) * trailEdge;
  }

  let nH1 = textureSampleLevel(noiseTex, linRepeat, xz / 5.2 + vec2f(0.11, 0.37), 0.0);
  let nH2 = textureSampleLevel(noiseTex, linRepeat, xz / 1.9 + vec2f(0.61, 0.23), 0.0);
  let floorMacro = (nH1.r * 0.62 + nH2.g * 0.38 - 0.5) * w.hummockAmp * (1.0 - trailCore * 0.65);

  let rockScanOn = u.scanAndBedrock.x;
  let floorScanOn = u.scanAndBedrock.y;
  var scanRelief: f32 = 0.0;
  if (max(rockScanOn, floorScanOn) > 0.5) {
    let floorMix = floorScanOn * max(w.shelter, u.biomeFlags.w);
    let sandMix = w.sandy * (1.0 - w.shelter * 0.65);
    var organicScan: f32 = 0.0;
    if (w.steep < 0.99 && sandMix < 0.99) {
      let mossH = select(0.5, textureSampleLevel(rockNormalArray, linRepeat, xz * 1.15, 5, 1.6).b, rockScanOn > 0.5 && floorMix < 0.99);
      let floorH = select(0.32, textureSampleLevel(floorNormalArray, linRepeat, xz * 0.68, 0, 1.6).b, floorMix > 0.01);
      organicScan = mix(mossH - 0.5, floorH - 0.32, floorMix);
    }
    var mineralScan = organicScan;
    if (w.steep < 0.99 && sandMix > 0.01 && rockScanOn > 0.5) {
      let sandH = textureSampleLevel(rockNormalArray, linRepeat, xz * 0.75, 3, 1.6).b;
      mineralScan = mix(organicScan, sandH - 0.5, sandMix);
    }
    var screeMicro: f32 = 0.0;
    if (w.steep > 0.01 && rockScanOn > 0.5) {
      let bedLayer = i32(round(u.scanAndBedrock.z));
      let screeH = textureSampleLevel(rockNormalArray, linRepeat, xz * 0.85, bedLayer, 1.6).b;
      screeMicro = (screeH - 0.5) * 1.45;
    }
    scanRelief = mix(mineralScan, screeMicro, w.steep) * 0.058;
  }

  let pebRelief = (nH2.b - 0.5) * mix(0.016, 0.032, w.steep) * (1.0 - w.sandy * 0.5);
  return (trailDisp + floorMacro + (scanRelief + pebRelief) * (1.0 - trailCore * 0.55)) * w.macroMask;
}

struct TotalHeightEval {
  y: f32,
  microDisp: f32,
  baseNormal: vec3f,
  deformDelta: f32,
  compaction: f32,
  deformGradX: f32,
  deformGradZ: f32,
  edgeFade: f32,
  weights: LocalSurfaceWeights,
}

fn evalTotalDisplacedHeight(xz: vec2f) -> TotalHeightEval {
  let edgeFade = evalPatchEdgeFade(xz);
  let sub = sampleSmoothHeight(heightTex, linClamp, u, xz, edgeFade);
  let baseH = sub.r;
  let baseNxz = sub.gb;
  let baseNy = sqrt(max(0.05, 1.0 - dot(baseNxz, baseNxz)));
  let baseN = normalize(vec3f(baseNxz.x, baseNy, baseNxz.y));

  let dispScale = u.seasonAndDisp.z * edgeFade;
  let def = sampleDeformWithGrad(xz);
  let defH = def.dh * edgeFade;
  let defComp = def.compaction * edgeFade;
  let defGx = def.gradX * edgeFade;
  let defGz = def.gradZ * edgeFade;

  if (dispScale <= 0.001) {
    let zw = LocalSurfaceWeights(0.0, 0.0, 0.0, 0.0, 0.0);
    return TotalHeightEval(baseH + defH, 0.0, baseN, defH, defComp, defGx, defGz, edgeFade, zw);
  }

  let subUv = sampleSubstrateUv(u, xz);
  let ed = textureSampleLevel(edaphicTex, linClamp, subUv, 0.0);
  let canUv = clamp(vec2f((xz.x - u.canopyBounds.x) * u.canopyBounds.z, (xz.y - u.canopyBounds.y) * u.canopyBounds.w), vec2f(0.001), vec2f(0.999));
  let shelter = textureSampleLevel(canopyTex, linClamp, canUv, 0.0).r;

  let hasWater = step(-900.0, u.seasonAndDisp.w);
  let dryOk = select(1.0, smoothstep(0.08, 0.45, baseH - u.seasonAndDisp.w), hasWater > 0.5);
  let slopeOk = smoothstep(0.70, 0.90, baseN.y);
  let macroMask = dryOk * slopeOk * dispScale;
  let woodlandW = clamp(shelter * 0.75 + ed.r * 0.25 + u.biomeFlags.w * 0.35, 0.0, 1.0);
  let hummockAmp = mix(0.024, 0.062, woodlandW);
  let steep = smoothstep(0.90, 0.78, baseN.y);
  let sandy = clamp(smoothstep(0.46, 0.14, ed.b) * smoothstep(0.26, 0.68, ed.a) + u.biomeFlags.y * smoothstep(0.76, 0.32, ed.r) + u.biomeFlags.z * smoothstep(0.40, 0.76, ed.a), 0.0, 1.0);

  let weights = LocalSurfaceWeights(macroMask, hummockAmp, shelter, sandy, steep);
  let microDisp = evalMicroHeightWithWeights(xz, weights);
  return TotalHeightEval(baseH + microDisp + defH, microDisp, baseN, defH, defComp, defGx, defGz, edgeFade, weights);
}
`;

/** Main CBT Micropolygon Terrain render shader (single `drawIndirect`, 2 storage buffers in VS / 1 in FS, 6 tex in VS / 11 tex in FS). */
export const CBT_RENDER_WGSL = /* wgsl */ `
${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<uniform> u: CbtUniforms;
@group(0) @binding(1) var<storage, read> cbtHeap: array<u32>;
@group(0) @binding(2) var<storage, read> deformGrid: array<DeformCell>;
@group(0) @binding(3) var heightTex: texture_2d<f32>;
@group(0) @binding(4) var edaphicTex: texture_2d<f32>;
@group(0) @binding(5) var canopyTex: texture_2d<f32>;
@group(0) @binding(6) var noiseTex: texture_2d<f32>;
@group(0) @binding(7) var rockNormalArray: texture_2d_array<f32>;
@group(0) @binding(8) var floorNormalArray: texture_2d_array<f32>;
@group(0) @binding(9) var linClamp: sampler;
@group(0) @binding(10) var linRepeat: sampler;

@group(1) @binding(0) var rockAlbedoArray: texture_2d_array<f32>;
@group(1) @binding(1) var floorAlbedoArray: texture_2d_array<f32>;
@group(1) @binding(2) var shadowTex: texture_2d<f32>;
@group(1) @binding(3) var cascadeDepthTex: texture_depth_2d;
@group(1) @binding(4) var skyLut: texture_2d<f32>;
@group(1) @binding(5) var grassTintTex: texture_2d<f32>;
@group(1) @binding(6) var<storage, read> vsmState: array<u32>;

${CBT_DISPLACEMENT_WGSL}

struct VsOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) microNormal: vec3f,
  @location(2) bary: vec3f,
  @location(3) deformInfo: vec4f, // (macroNy, compaction, edgePx, edgeFade)
}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex: u32) -> VsOut {
  let leafIdx = vertexIndex / 3u;
  let corner = vertexIndex % 3u;
  let node = cbtDecodeNodeRead(leafIdx);
  let tri = lebDecodeTri(node);

  let org = u.patchBounds.xy;
  let sz = u.patchBounds.z;
  let xz0 = org + tri.v0 * sz;
  let xz1 = org + tri.v1 * sz;
  let xz2 = org + tri.v2 * sz;

  var vXZ = xz0;
  var bary = vec3f(1.0, 0.0, 0.0);
  if (corner == 1u) {
    vXZ = xz1;
    bary = vec3f(0.0, 1.0, 0.0);
  } else if (corner == 2u) {
    vXZ = xz2;
    bary = vec3f(0.0, 0.0, 1.0);
  }

  let hC = evalTotalDisplacedHeight(vXZ);

  // Compute screen-space projected longest edge for cbtEdgePx debug mode & finite-difference eps.
  let hypLen = length(xz2 - xz1);
  let hypMidXZ = 0.5 * (xz1 + xz2);
  let hypDist = max(length(vec3f(hypMidXZ.x, hC.y, hypMidXZ.y) - u.camPosAndNear.xyz), u.camPosAndNear.w);
  let edgePx = (hypLen / hypDist) * u.viewportAndEdge.z;

  // Analytic displaced micro-normal combining macro terrain slope + band-limited micro-relief finite differences.
  var microGx: f32 = 0.0;
  var microGz: f32 = 0.0;
  if (hC.weights.macroMask > 0.005 && hypDist < 28.0) {
    let eps = clamp(hypLen * 0.65, 0.08, 0.22);
    let mX = evalMicroHeightWithWeights(vXZ + vec2f(eps, 0.0), hC.weights);
    let mZ = evalMicroHeightWithWeights(vXZ + vec2f(0.0, eps), hC.weights);
    let closeFade = 1.0 - smoothstep(18.0, 28.0, hypDist);
    microGx = clamp(((mX - hC.microDisp) / eps) * closeFade, -0.55, 0.55);
    microGz = clamp(((mZ - hC.microDisp) / eps) * closeFade, -0.55, 0.55);
  }
  let invBaseNy = 1.0 / max(0.18, hC.baseNormal.y);
  let slopeX = -hC.baseNormal.x * invBaseNy + microGx;
  let slopeZ = -hC.baseNormal.z * invBaseNy + microGz;
  let dispNormal = normalize(vec3f(-slopeX, 1.0, -slopeZ));
  let finalNormal = normalize(mix(hC.baseNormal, dispNormal, smoothstep(0.0, 0.2, hC.edgeFade)));

  let wp = vec3f(vXZ.x, hC.y, vXZ.y);
  let clip = u.viewProj * vec4f(wp, 1.0);
  return VsOut(clip, wp, finalNormal, bary, vec4f(hC.baseNormal.y, hC.compaction, edgePx, hC.edgeFade));
}

struct FsOut {
  @location(0) color: vec4f,
  @location(1) depthOut: f32,
}

fn evalCloudSun(xz: vec2f) -> f32 {
  let p = xz - u.cloudAndShadow.xy;
  let fbm = (sin(p.x * 0.032 + p.y * 0.017) + sin(p.y * 0.041 - p.x * 0.013) + sin((p.x + p.y) * 0.021) * 0.75) * 0.24 + 0.5;
  let cov = clamp(u.cloudAndShadow.z, 0.0, 1.0);
  let shade = smoothstep(0.66 - cov * 0.45, 0.95 - cov * 0.28, fbm) * 0.68;
  return mix(1.0, 1.0 - shade, smoothstep(0.01, 0.14, cov));
}

fn evalCanopyDapple(xz: vec2f, shelter: f32) -> f32 {
  let gate = smoothstep(0.18, 0.58, shelter);
  let p = xz - u.cloudAndShadow.xy * 0.08;
  let raw = 0.56 + sin(p.x * 0.34 + p.y * 0.29) * 0.26 + cos(p.x * 0.71 - p.y * 0.63) * 0.20;
  let dapple = mix(0.56, 1.08, smoothstep(0.24, 0.76, raw));
  return mix(1.0, dapple, gate);
}

fn sampleVsmShadow(worldPos: vec3f) -> vec2f {
  let distV = length(worldPos - u.camPosAndNear.xyz);
  let c0 = clamp(i32(floor(log2(max(distV * 0.2, 1.0)))), 0, 4);
  var found: bool = false;
  var winC: i32 = c0;
  var winWord: u32 = 0u;
  var lu: f32 = 0.0;
  var lv: f32 = 0.0;
  var pageSize: f32 = 1.0;

  for (var stepIdx: i32 = 0; stepIdx <= 2; stepIdx = stepIdx + 1) {
    let c = min(c0 + stepIdx, 4);
    let org = u.vsmOrigins[c];
    let pu = dot(worldPos, u.vsmBasisU.xyz) * org.w;
    let pv = dot(worldPos, u.vsmBasisV.xyz) * org.w;
    let wu = floor(pu);
    let wv = floor(pv);
    if (wu >= org.x && wu < org.x + 128.0 && wv >= org.y && wv < org.y + 128.0) {
      let wrapU = u32(i32(wu)) & 127u;
      let wrapV = u32(i32(wv)) & 127u;
      let idx = u32(c) * 16384u + wrapV * 128u + wrapU;
      let w = vsmState[idx];
      if ((w & 512u) != 0u) {
        found = true;
        winC = c;
        winWord = w;
        lu = clamp(pu - wu, 0.0, 1.0);
        lv = clamp(pv - wv, 0.0, 1.0);
        pageSize = org.z;
        break;
      }
    }
  }
  if (!found) {
    return vec2f(1.0, 0.0);
  }

  let physX = winWord & 31u;
  let physY = (winWord >> 5u) & 15u;
  let minPx = vec2f(f32(physX * 128u), f32(physY * 128u));
  let maxPx = minPx + vec2f(127.0, 127.0);
  let st = minPx + vec2f(1.0) + vec2f(lu, lv) * 126.0;

  let sunDir = normalize(u.sunDirAndIntensity.xyz);
  let sunY = clamp(u.sunDirAndIntensity.y, 0.15, 1.0);
  let zStd = (u.vsmBasisU.w - dot(worldPos, sunDir)) * u.vsmBasisV.w;
  let rev = u.cascadeInfo.z > 0.5;
  let zRec = select(zStd, 1.0 - zStd, rev);
  let inRange = step(0.002, zRec) * step(zRec, 0.998);
  if (inRange <= 0.0) {
    return vec2f(1.0, 0.0);
  }
  let bias = u.cascadeInfo.w * 0.28 + 0.00018 * pageSize * (2.0 - sunY);

  let ic = floor(st);
  let f = fract(st);
  let wx0 = (1.0 - f.x) * (1.0 - f.x) * 0.5;
  let wx1 = 0.5 + f.x * (1.0 - f.x);
  let wx2 = f.x * f.x * 0.5;
  let wy0 = (1.0 - f.y) * (1.0 - f.y) * 0.5;
  let wy1 = 0.5 + f.y * (1.0 - f.y);
  let wy2 = f.y * f.y * 0.5;
  let minPi = vec2i(minPx);
  let maxPi = vec2i(maxPx);

  var pcf: f32 = 0.0;
  for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
    let wy = select(select(wy2, wy1, oy == 0), wy0, oy == -1);
    var row: f32 = 0.0;
    for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
      let wx = select(select(wx2, wx1, ox == 0), wx0, ox == -1);
      let px = clamp(vec2i(ic) + vec2i(ox, oy), minPi, maxPi);
      let zTex = textureLoad(cascadeDepthTex, px, 0);
      let lit = select(step(zRec - bias, zTex), step(zTex, zRec + bias), rev);
      row = row + lit * wx;
    }
    pcf = pcf + row * wy;
  }

  var vis = pcf;
  if (u.vsmModeAndDebug.y > 0.5) {
    let physSlot = physY * 32u + physX;
    let tx = min(63u, u32(floor(lu * 64.0)));
    let ty = min(63u, u32(floor(lv * 64.0)));
    let tw = vsmState[81920u + physSlot * 1024u + ty * 16u + (tx >> 2u)];
    let canT = f32((tw >> ((tx & 3u) * 8u)) & 255u) / 255.0;
    vis = pcf + (1.0 - pcf) * canT;
  }
  return vec2f(vis, 1.0);
}

fn evalVsmDebugColor(worldPos: vec3f, dbgIdx: u32) -> vec3f {
  let distV = length(worldPos - u.camPosAndNear.xyz);
  let c0 = clamp(i32(floor(log2(max(distV * 0.2, 1.0)))), 0, 4);
  let org = u.vsmOrigins[c0];
  let pu = dot(worldPos, u.vsmBasisU.xyz) * org.w;
  let pv = dot(worldPos, u.vsmBasisV.xyz) * org.w;
  let wuF = floor(pu);
  let wvF = floor(pv);
  let lu = pu - wuF;
  let lv = pv - wvF;
  let inWin = wuF >= org.x && wuF < org.x + 128.0 && wvF >= org.y && wvF < org.y + 128.0;
  var word: u32 = 0u;
  if (inWin) {
    let wrapU = u32(i32(wuF)) & 127u;
    let wrapV = u32(i32(wvF)) & 127u;
    word = vsmState[u32(c0) * 16384u + wrapV * 128u + wrapU];
  }
  let res = inWin && ((word & 512u) != 0u);
  let borderDist = min(min(lu, 1.0 - lu), min(lv, 1.0 - lv));
  let gridLine = 1.0 - smoothstep(0.0, 0.025, borderDist);

  if (dbgIdx == 1u) {
    let clipPalette = array<vec3f, 5>(
      vec3f(0.15, 0.85, 0.95),
      vec3f(0.22, 0.92, 0.34),
      vec3f(0.96, 0.84, 0.16),
      vec3f(0.98, 0.44, 0.14),
      vec3f(0.86, 0.22, 0.92),
    );
    return mix(clipPalette[c0], vec3f(0.05), gridLine * 0.35);
  }
  if (dbgIdx == 2u) {
    if (!res) { return vec3f(0.16, 0.06, 0.08); }
    let h = (u32(i32(wuF)) * 73856093u) ^ ((u32(i32(wvF)) * 19349663u) ^ (u32(c0) * 83492791u));
    let h2 = (h ^ (h >> 15u)) * 0x7feb352du;
    let pCol = vec3f(
      f32(h2 & 255u) / 255.0 * 0.75 + 0.18,
      f32((h2 >> 8u) & 255u) / 255.0 * 0.75 + 0.18,
      f32((h2 >> 16u) & 255u) / 255.0 * 0.75 + 0.18,
    );
    return mix(pCol, vec3f(0.04, 0.04, 0.05), gridLine * 0.7);
  }
  if (dbgIdx == 3u) {
    if (!res) { return vec3f(0.08, 0.08, 0.10); }
    if ((word & 1024u) != 0u) { return vec3f(1.0, 0.25, 0.12); }
    let heat = f32((word >> 12u) & 255u) / 255.0;
    return mix(vec3f(0.08, 0.22, 0.65), vec3f(0.15, 0.92, 0.45), heat);
  }
  if (!res) { return vec3f(0.06, 0.08, 0.18); }
  let physSlot = ((word >> 5u) & 15u) * 32u + (word & 31u);
  let tx = min(63u, u32(floor(clamp(lu, 0.0, 0.999) * 64.0)));
  let ty = min(63u, u32(floor(clamp(lv, 0.0, 0.999) * 64.0)));
  let tw = vsmState[81920u + physSlot * 1024u + ty * 16u + (tx >> 2u)];
  let canT = f32((tw >> ((tx & 3u) * 8u)) & 255u) / 255.0;
  return mix(vec3f(0.06, 0.08, 0.18), vec3f(0.95, 0.92, 0.25), canT);
}

fn sampleCascadeShadow(worldPos: vec3f) -> vec2f {
  if (u.vsmModeAndDebug.x > 0.5) {
    return sampleVsmShadow(worldPos);
  }
  if (u.cloudAndShadow.w < 0.5) {
    return vec2f(1.0, 0.0);
  }
  let clip = u.cascadeViewProj * vec4f(worldPos, 1.0);
  let uvC = vec2f(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  let zRec = clip.z;
  let boxDist = max(abs(clip.x), abs(clip.y)) * u.cascadeInfo.y;
  let inRange = (1.0 - smoothstep(38.0, 46.5, boxDist)) * step(0.002, zRec) * step(zRec, 0.998);
  let sunY = clamp(u.sunDirAndIntensity.y, 0.1, 1.0);
  let bias = u.cascadeInfo.w + 0.00095 * (1.0 - sunY);
  let res = u.cascadeInfo.x;
  let st = uvC * res;
  let ic = floor(st);
  let f = fract(st);
  let wx0 = (1.0 - f.x) * (1.0 - f.x) * 0.5;
  let wx1 = 0.5 + f.x * (1.0 - f.x);
  let wx2 = f.x * f.x * 0.5;
  let wy0 = (1.0 - f.y) * (1.0 - f.y) * 0.5;
  let wy1 = 0.5 + f.y * (1.0 - f.y);
  let wy2 = f.y * f.y * 0.5;
  let rev = u.cascadeInfo.z > 0.5;
  let maxI = i32(res) - 1;

  var pcf: f32 = 0.0;
  for (var oy: i32 = -1; oy <= 1; oy = oy + 1) {
    let wy = select(select(wy2, wy1, oy == 0), wy0, oy == -1);
    var row: f32 = 0.0;
    for (var ox: i32 = -1; ox <= 1; ox = ox + 1) {
      let wx = select(select(wx2, wx1, ox == 0), wx0, ox == -1);
      let px = clamp(vec2i(ic) + vec2i(ox, oy), vec2i(0), vec2i(maxI));
      let zTex = textureLoad(cascadeDepthTex, px, 0);
      let lit = select(step(zRec - bias, zTex), step(zTex, zRec + bias), rev);
      row = row + lit * wx;
    }
    pcf = pcf + row * wy;
  }
  return vec2f(pcf, inRange);
}

fn sampleDeformHeightOnly(xz: vec2f) -> f32 {
  let center = (vec2f(f32(u.deformOriginAndMeta.x), f32(u.deformOriginAndMeta.y)) + vec2f(f32(DEFORM_SIDE_I) * 0.5)) * DEFORM_CELL_F;
  let dBox = max(abs(xz.x - center.x), abs(xz.y - center.y));
  if (dBox >= DEFORM_HALF_M) {
    return 0.0;
  }
  let fx = xz.x * u.deformParams.y - 0.5;
  let fz = xz.y * u.deformParams.y - 0.5;
  let ix = i32(floor(fx));
  let iz = i32(floor(fz));
  let tx = fx - f32(ix);
  let tz = fz - f32(iz);
  let h00 = sampleDeformCell(ix, iz).x;
  let h10 = sampleDeformCell(ix + 1, iz).x;
  let h01 = sampleDeformCell(ix, iz + 1).x;
  let h11 = sampleDeformCell(ix + 1, iz + 1).x;
  let raw = mix(mix(h00, h10, tx), mix(h01, h11, tx), tz);
  let fade = 1.0 - smoothstep(DEFORM_HALF_M - 1.5, DEFORM_HALF_M - 0.15, dBox);
  return raw * fade;
}

fn evalDeformMicroShadow(xz: vec2f, curDh: f32, edgeFade: f32, sunDir: vec3f) -> f32 {
  if ((u.cbtParams.z & FLAG_HAS_DEFORM) == 0u || edgeFade <= 0.01) {
    return 1.0;
  }
  let center = (vec2f(f32(u.deformOriginAndMeta.x), f32(u.deformOriginAndMeta.y)) + vec2f(f32(DEFORM_SIDE_I) * 0.5)) * DEFORM_CELL_F;
  let dBox = max(abs(xz.x - center.x), abs(xz.y - center.y));
  if (dBox >= DEFORM_HALF_M) {
    return 1.0;
  }
  let horiz = sunDir.xz;
  let hLen = length(horiz);
  if (hLen < 1e-4 || sunDir.y <= 0.02) {
    return 1.0;
  }
  let stepDir = horiz / hLen;
  let tanElev = sunDir.y / hLen;
  var maxOcc: f32 = 0.0;
  let dists = array<f32, 4>(0.06, 0.14, 0.26, 0.42);
  for (var i = 0; i < 4; i = i + 1) {
    let dist = dists[i];
    let tapDh = sampleDeformHeightOnly(xz + stepDir * dist) * edgeFade;
    let rayH = curDh + dist * tanElev;
    let excess = tapDh - rayH;
    maxOcc = max(maxOcc, excess / max(0.025, dist * 0.28));
  }
  return 1.0 - clamp(maxOcc * 0.85, 0.0, 0.78) * smoothstep(0.02, 0.14, sunDir.y);
}

fn evalAtmosphereAir(color: vec3f, worldPos: vec3f) -> vec3f {
  let dVec = worldPos - u.camPosAndNear.xyz;
  let dist = length(dVec);
  if (dist < 1e-3 || u.atmoHaze.z <= 0.001) {
    return color;
  }
  let dir = dVec / dist;
  let H = max(10.0, u.atmoHaze.x);
  let gElev = u.atmoHaze.y;
  let h0 = max(-2.0, (u.camPosAndNear.y - gElev) / H);
  let h1 = max(-2.0, (worldPos.y - gElev) / H);
  let dh = h1 - h0;
  let hf = (exp(-h0) - exp(-h1)) / (select(-1.0, 1.0, dh >= 0.0) * max(abs(dh), 1e-4));
  let hfFlat = exp(-h0);
  let heightFactor = clamp(mix(hfFlat, hf, smoothstep(1e-4, 1e-3, abs(dh))), 0.05, 4.0);
  let effDist = dist * heightFactor * u.atmoHaze.z;
  let trans = exp(-u.atmoExt.xyz * effDist);

  var inscatter = u.shadeTintAndSnow.xyz * 0.55;
  if (u.atmoHaze.w > 0.5) {
    let skyDir = normalize(vec3f(dir.x, max(dir.y, 0.02), dir.z));
    let az = atan2(skyDir.z, skyDir.x);
    let uSky = fract(az * 0.15915494 + 1.0);
    let sSky = select(-1.0, 1.0, skyDir.y >= 0.0) * sqrt(max(0.0, abs(skyDir.y)));
    let vSky = clamp(sSky * 0.5 + 0.5, 0.008, 0.992);
    let enc = textureSampleLevel(skyLut, linRepeat, vec2f(uSky, vSky), 0.0).rgb;
    inscatter = enc / max(vec3f(1.0) - enc, vec3f(0.01));
  }
  return color * trans + inscatter * (vec3f(1.0) - trans);
}

fn heatRampEdgePx(edgePx: f32) -> vec3f {
  // Blue (<1.5 px) -> Cyan (~2 px) -> Green (~3.5 px) -> Yellow (~8 px) -> Red (>16 px)
  let t = clamp(log2(max(edgePx, 0.5)) / 4.5, 0.0, 1.0);
  let c0 = vec3f(0.05, 0.16, 0.72);
  let c1 = vec3f(0.04, 0.72, 0.85);
  let c2 = vec3f(0.14, 0.78, 0.28);
  let c3 = vec3f(0.95, 0.84, 0.14);
  let c4 = vec3f(0.92, 0.14, 0.08);
  if (t < 0.25) { return mix(c0, c1, t * 4.0); }
  if (t < 0.50) { return mix(c1, c2, (t - 0.25) * 4.0); }
  if (t < 0.75) { return mix(c2, c3, (t - 0.50) * 4.0); }
  return mix(c3, c4, (t - 0.75) * 4.0);
}

fn heatRampDeformation(dh: f32, comp: f32) -> vec3f {
  let neg = clamp(-dh / 0.16, 0.0, 1.0);
  let pos = clamp(dh / 0.08, 0.0, 1.0);
  let base = vec3f(0.14, 0.15, 0.16);
  let depCol = mix(vec3f(0.06, 0.42, 0.85), vec3f(0.02, 0.92, 0.98), neg);
  let rimCol = mix(vec3f(0.92, 0.48, 0.06), vec3f(1.0, 0.12, 0.05), pos);
  var col = mix(base, depCol, smoothstep(0.02, 1.0, neg));
  col = mix(col, rimCol, smoothstep(0.02, 1.0, pos));
  col = mix(col, vec3f(0.72, 0.24, 0.95), comp * 0.35 * (1.0 - pos));
  return col;
}

fn floorUvRotB(p: vec2f) -> vec2f {
  return vec2f(p.x * 0.7986 - p.y * 0.6018, p.x * 0.6018 + p.y * 0.7986) * 0.28;
}

fn evalRedwoodTrailMaskFs(p: vec2f) -> f32 {
  if (u.biomeFlags.w < 0.5) {
    return 0.0;
  }
  let cx = sin(p.y * 0.048 + 0.35) * 3.5 + cos(p.y * 0.11 - 0.4) * 1.4;
  let absD = abs(p.x - cx);
  let hw = 1.45 + sin(p.y * 0.21) * 0.22 + cos(p.y * 0.47) * 0.12;
  let edgeFade = smoothstep(148.0, 126.0, max(abs(p.x), abs(p.y)));
  return smoothstep(hw + 0.28, hw * 0.40, absD) * edgeFade;
}

@fragment
fn fsMain(in: VsOut) -> FsOut {
  let xz = in.worldPos.xz;
  let edgeFade = in.deformInfo.w;
  // Sub-millimeter reversed-Z nudge inside the 35 cm handoff overlap apron prevents coplanar Z-fighting with BiomeGround.mesh.
  let depthOut = min(1.0, in.clipPos.z + select(0.0, 2.0e-7, edgeFade < 0.05));

  // Exact analytic per-pixel deformation height & gradient from 4-cell SSBO lookup (0 reads when undeformed).
  let defPx = sampleDeformWithGrad(xz);
  let dH = defPx.dh * edgeFade;
  let defComp = defPx.compaction * edgeFade;

  let debugMode = u.cbtParams.w;
  if (debugMode == 2u) {
    // cbtEdgePx heatmap
    let c = heatRampEdgePx(in.deformInfo.z);
    return FsOut(vec4f(c, 1.0), depthOut);
  }
  if (debugMode == 3u) {
    // deformationHeatmap
    let c = heatRampDeformation(dH, defComp);
    return FsOut(vec4f(c, 1.0), depthOut);
  }

  let ddxP = dpdx(in.worldPos);
  let ddyP = dpdy(in.worldPos);
  let ddxXZ = ddxP.xz;
  let ddyXZ = ddyP.xz;

  let subUv = sampleSubstrateUv(u, xz);
  let ed = textureSample(edaphicTex, linClamp, subUv);
  let canUv = clamp(vec2f((xz.x - u.canopyBounds.x) * u.canopyBounds.z, (xz.y - u.canopyBounds.y) * u.canopyBounds.w), vec2f(0.001), vec2f(0.999));
  let can = textureSample(canopyTex, linClamp, canUv);
  let shelter = can.r;
  let skyVis = can.g;
  let litter = can.b;
  let coniferShare = can.a;

  let nBroad = textureSample(noiseTex, linRepeat, xz / 23.0);
  let nFine = textureSample(noiseTex, linRepeat, xz / 3.4 + vec2f(0.17, 0.53));
  let micro = nFine.r * 0.6 + nFine.g * 0.4;
  let macroN = nBroad.b * 0.65 + nBroad.a * 0.35;
  let tileMix = smoothstep(0.28, 0.72, nBroad.a);

  let nTerr = normalize(in.microNormal);
  let invTerrNy = 1.0 / max(0.18, nTerr.y);
  let nBase = normalize(vec3f(
    nTerr.x * invTerrNy - defPx.gradX * edgeFade,
    1.0,
    nTerr.z * invTerrNy - defPx.gradZ * edgeFade,
  ));
  let camDist = length(u.camPosAndNear.xyz - in.worldPos);
  let rockScanOn = u.scanAndBedrock.x;
  let floorScanOn = u.scanAndBedrock.y;
  let bedLayer = i32(round(u.scanAndBedrock.z));
  let microFade = (1.0 - smoothstep(45.0, 95.0, camDist)) * max(rockScanOn, floorScanOn);
  let trailM = evalRedwoodTrailMaskFs(xz);

  let lagoonDrySand = u.biomeFlags.y * smoothstep(0.76, 0.32, ed.r);
  let heathBlowSand = u.biomeFlags.z * smoothstep(0.40, 0.76, ed.a) * smoothstep(0.32, 0.52, ed.g);
  let sandyShare = clamp(smoothstep(0.46, 0.14, ed.b) * smoothstep(0.26, 0.68, ed.a) + lagoonDrySand + heathBlowSand, 0.0, 1.0);
  let peatyShare = clamp(smoothstep(0.42, 0.16, ed.g) * (smoothstep(0.40, 0.82, ed.r) + u.biomeFlags.z * 0.28), 0.0, 1.0) * (1.0 - lagoonDrySand) * (1.0 - heathBlowSand);
  let limestoneExpo = u.biomeFlags.x * smoothstep(0.55, 0.24, ed.b) * smoothstep(0.35, 0.80, ed.a);

  let shUv = clamp(vec2f((xz.x - u.shadowArea.x) * u.shadowArea.z, (xz.y - u.shadowArea.y) * u.shadowArea.w), vec2f(0.001), vec2f(0.999));
  let shSample = textureSample(shadowTex, linClamp, shUv);
  let obs = shSample.a;
  let driftBoost = clamp(obs * 0.75, 0.0, 0.55);
  let duffNoise = (nFine.g * 0.6 + nBroad.b * 0.4 - 0.5) * 0.32;
  let duffGate = smoothstep(0.32, 0.62, clamp(shelter + driftBoost, 0.0, 1.0));
  let sandyDuffSupp = mix(1.0, smoothstep(0.62, 0.86, shelter) * smoothstep(0.46, 0.74, ed.r), sandyShare);
  let duffMask = smoothstep(0.16, 0.62, clamp(litter + duffNoise + driftBoost * 0.5, 0.0, 1.0)) * duffGate * sandyDuffSupp;

  let mossSuit = clamp(
    smoothstep(0.34, 0.82, ed.r) * smoothstep(0.25, 0.72, shelter) * smoothstep(0.35, 0.75, macroN) +
    smoothstep(0.52, 0.82, litter) * smoothstep(0.28, 0.68, nFine.r) * 0.62 +
    u.biomeFlags.w * smoothstep(0.22, 0.65, shelter) * smoothstep(0.26, 0.62, macroN) * 0.55,
    0.0,
    1.0,
  ) * (1.0 - trailM * 0.92);
  let macroNy = clamp(in.deformInfo.x, 0.0, 1.0);
  let steep = smoothstep(0.87, 0.77, macroNy);
  let screeBand = smoothstep(0.905, 0.86, macroNy) * smoothstep(0.81, 0.855, macroNy);

  // Feathered grass stand alpha (standAvg 0.6 m + standWide 1.55 m) evaluated BEFORE bare-soil scans
  // so 100%-covered grass pixels skip heavy PBR scan array fetches.
  var standAvg: f32 = 0.0;
  var standWide: f32 = 0.0;
  var gRgb = vec3f(0.0);
  if (u.windAndExtra.w > 0.5) {
    let gUv = clamp(vec2f((xz.x - u.grassMapBounds.x) * u.grassMapBounds.z, (xz.y - u.grassMapBounds.y) * u.grassMapBounds.w), vec2f(0.001), vec2f(0.999));
    let gTap = textureSampleLevel(grassTintTex, linClamp, gUv, 0.0);
    gRgb = gTap.rgb;
    let off06 = vec2f(0.6 * u.grassMapBounds.z, 0.6 * u.grassMapBounds.w);
    let aE = textureSampleLevel(grassTintTex, linClamp, clamp(gUv + vec2f(off06.x, 0.0), vec2f(0.001), vec2f(0.999)), 0.0).a;
    let aW = textureSampleLevel(grassTintTex, linClamp, clamp(gUv - vec2f(off06.x, 0.0), vec2f(0.001), vec2f(0.999)), 0.0).a;
    let aN = textureSampleLevel(grassTintTex, linClamp, clamp(gUv + vec2f(0.0, off06.y), vec2f(0.001), vec2f(0.999)), 0.0).a;
    let aS = textureSampleLevel(grassTintTex, linClamp, clamp(gUv - vec2f(0.0, off06.y), vec2f(0.001), vec2f(0.999)), 0.0).a;
    standAvg = gTap.a * 0.40 + (aE + aW + aN + aS) * 0.15;
    standWide = standAvg;
    if (sandyShare > 0.09) {
      let off155 = vec2f(1.55 * u.grassMapBounds.z, 1.55 * u.grassMapBounds.w);
      let wE = textureSampleLevel(grassTintTex, linClamp, clamp(gUv + vec2f(off155.x, 0.0), vec2f(0.001), vec2f(0.999)), 0.0).a;
      let wW = textureSampleLevel(grassTintTex, linClamp, clamp(gUv - vec2f(off155.x, 0.0), vec2f(0.001), vec2f(0.999)), 0.0).a;
      let wN = textureSampleLevel(grassTintTex, linClamp, clamp(gUv + vec2f(0.0, off155.y), vec2f(0.001), vec2f(0.999)), 0.0).a;
      let wS = textureSampleLevel(grassTintTex, linClamp, clamp(gUv - vec2f(0.0, off155.y), vec2f(0.001), vec2f(0.999)), 0.0).a;
      standWide = standAvg * 0.40 + (wE + wW + wN + wS) * 0.15;
    }
  }
  let inStand = smoothstep(0.18, 0.82, standAvg + (micro - 0.5) * 0.28) * (1.0 - smoothstep(0.86, 0.78, macroNy));
  let turfMask = select(0.0, inStand * (1.0 - clamp(defComp * 1.15, 0.0, 0.95)), u.windAndExtra.w > 0.5);
  let needBareScans = turfMask < 0.995;

  // Sample PBR scan arrays (sand=3, moss=5, bedrock=bedLayer, woodland_floor=0), gated by turfMask + textureSampleGrad.
  var sandLin = vec3f(0.36, 0.31, 0.22);
  var sandNrm = vec4f(0.5, 0.5, 0.5, 1.0);
  if (rockScanOn > 0.5 && (needBareScans || sandyShare > 0.09)) {
    let sandUvA = xz * 0.75;
    let sandUvB = vec2f(sandUvA.y, -sandUvA.x) + vec2f(0.37, 0.71);
    let sandDdxA = ddxXZ * 0.75;
    let sandDdyA = ddyXZ * 0.75;
    let sandDdxB = vec2f(sandDdxA.y, -sandDdxA.x);
    let sandDdyB = vec2f(sandDdyA.y, -sandDdyA.x);
    let sandSrgb = mix(
      textureSampleGrad(rockAlbedoArray, linRepeat, sandUvA, 3, sandDdxA, sandDdyA).rgb,
      textureSampleGrad(rockAlbedoArray, linRepeat, sandUvB, 3, sandDdxB, sandDdyB).rgb,
      tileMix,
    );
    sandLin = pow(max(sandSrgb, vec3f(0.01)), vec3f(2.2));
    sandNrm = mix(
      textureSampleGrad(rockNormalArray, linRepeat, sandUvA, 3, sandDdxA, sandDdyA),
      textureSampleGrad(rockNormalArray, linRepeat, sandUvB, 3, sandDdxB, sandDdyB),
      tileMix,
    );
  }
  let sandTarget = mix(mix(vec3f(0.36, 0.31, 0.22), vec3f(0.48, 0.43, 0.32), u.biomeFlags.y), vec3f(0.41, 0.40, 0.36), u.biomeFlags.z);
  let sandLum = max(dot(sandLin, vec3f(0.2126, 0.7152, 0.0722)), 0.08);
  let sandCol = mix(sandTarget * (0.9 + micro * 0.2), mix(sandLin, sandTarget * clamp(0.76 + sandLum * 1.15, 0.72, 1.26), 0.9) * (0.92 + macroN * 0.18), rockScanOn);

  var flAlb = vec3f(0.14, 0.10, 0.072);
  var flNrmRaw = vec2f(0.5, 0.5);
  if (floorScanOn > 0.5 && needBareScans && (duffMask > 0.01 || u.biomeFlags.w > 0.5)) {
    let fDdxA = ddxXZ * 0.68;
    let fDdyA = ddyXZ * 0.68;
    flAlb = textureSampleGrad(floorAlbedoArray, linRepeat, xz * 0.68, 0, fDdxA, fDdyA).rgb;
    flNrmRaw = textureSampleGrad(floorNormalArray, linRepeat, xz * 0.68, 0, fDdxA, fDdyA).xy;
    let fBlend = smoothstep(-0.5, 0.5, sin(xz.x * 0.45) * cos(xz.y * 0.41));
    let fUvB = floorUvRotB(xz);
    let fDdxB = floorUvRotB(ddxXZ);
    let fDdyB = floorUvRotB(ddyXZ);
    flAlb = mix(flAlb, textureSampleGrad(floorAlbedoArray, linRepeat, fUvB, 0, fDdxB, fDdyB).rgb, fBlend);
    flNrmRaw = mix(flNrmRaw, textureSampleGrad(floorNormalArray, linRepeat, fUvB, 0, fDdxB, fDdyB).xy, fBlend);
  }
  let flLin = pow(max(flAlb, vec3f(0.004)), vec3f(2.2));
  let flNrm = flNrmRaw * 2.0 - 1.0;

  var mossAlb = vec3f(0.095, 0.165, 0.045);
  var mossNrm = vec4f(0.5, 0.5, 0.5, 1.0);
  if (rockScanOn > 0.5 && needBareScans) {
    mossAlb = textureSampleGrad(rockAlbedoArray, linRepeat, xz * 1.15, 5, ddxXZ * 1.15, ddyXZ * 1.15).rgb;
    mossNrm = textureSampleGrad(rockNormalArray, linRepeat, xz * 1.15, 5, ddxXZ * 1.15, ddyXZ * 1.15);
  }
  let mossLin = pow(max(mossAlb, vec3f(0.01)), vec3f(2.2));

  let peatCol = mix(vec3f(0.065, 0.048, 0.036), vec3f(0.048, 0.032, 0.021), u.biomeFlags.z) * (0.82 + micro * 0.35);
  let redwoodFloorScan = mix(flLin * vec3f(0.62, 0.44, 0.30), flLin * vec3f(1.48, 0.88, 0.52), trailM);
  let redwoodTrailProc = mix(vec3f(0.088, 0.052, 0.030), vec3f(0.20, 0.105, 0.056), trailM) * (0.82 + macroN * 0.36);
  let redwoodTrailCol = mix(redwoodTrailProc, redwoodFloorScan, floorScanOn);
  let loamBase = mix(vec3f(0.14, 0.10, 0.072) * (0.84 + macroN * 0.32), redwoodTrailCol, u.biomeFlags.w);
  let terraRossa = vec3f(0.32, 0.145, 0.082) * (0.82 + micro * 0.36);
  let loamCol = mix(loamBase, terraRossa, u.biomeFlags.x * smoothstep(0.22, 0.62, ed.b + ed.r * 0.5));
  let karstCol = vec3f(0.48, 0.45, 0.39) * (0.84 + micro * 0.28);
  let mineral = mix(mix(mix(loamCol, peatCol, peatyShare), sandCol, sandyShare), karstCol, limestoneExpo * 0.78);

  let floorCavity = mix(1.0, 0.72 + mossNrm.a * 0.42, rockScanOn);
  let leafBase = mix(vec3f(0.15, 0.082, 0.042), vec3f(0.26, 0.145, 0.048), smoothstep(0.35, 0.78, nFine.b) * (0.45 + u.seasonAndDisp.x * 0.55));
  let needleBaseStd = mix(vec3f(0.11, 0.068, 0.036), vec3f(0.23, 0.14, 0.052), smoothstep(0.38, 0.82, nFine.a) * (0.45 + u.seasonAndDisp.x * 0.55 + u.biomeFlags.x * 0.35));
  let redwoodNeedles = mix(vec3f(0.068, 0.040, 0.022), vec3f(0.155, 0.088, 0.044), smoothstep(0.34, 0.82, nFine.a));
  let pineNeedles = mix(needleBaseStd, redwoodNeedles, u.biomeFlags.w);
  let palmChaff = vec3f(0.41, 0.35, 0.23) * (0.86 + micro * 0.28) * floorCavity;
  let needleDuff = mix(pineNeedles * floorCavity, palmChaff, u.biomeFlags.y);
  let duffProc = mix(leafBase * (0.76 + micro * 0.44) * floorCavity, needleDuff, clamp(coniferShare + u.biomeFlags.y, 0.0, 1.0));
  let stdScannedDuff = flLin * mix(vec3f(0.88, 0.72, 0.52), vec3f(1.18, 0.78, 0.36), u.seasonAndDisp.x * 0.75) * (0.72 + macroN * 0.46);
  let duffColScanned = mix(
    mix(duffProc, stdScannedDuff, floorScanOn * (1.0 - u.biomeFlags.y) * 0.72),
    redwoodFloorScan,
    u.biomeFlags.w * floorScanOn,
  );
  let duffCol = mix(duffProc, duffColScanned, floorScanOn);
  let withDuff = mix(mineral, duffCol, duffMask * (1.0 - trailM * 0.85) * 0.94);

  let mossColBase = mix(vec3f(0.095, 0.165, 0.045) * (0.82 + micro * 0.35), mossLin * (0.85 + macroN * 0.28), rockScanOn);
  let mossCol = mix(mossColBase, mossColBase * vec3f(0.82, 1.04, 0.62), u.biomeFlags.w);
  let organicFloor = mix(withDuff, mossCol, mossSuit * 0.82);

  // Scree apron & triplanar bedrock projection (branched via textureSampleGrad so flat pixels pay 0 cliff fetches).
  var screeCol = vec3f(0.19, 0.185, 0.17) * (0.76 + micro * 0.42);
  if (screeBand > 0.005 || (step(-900.0, u.seasonAndDisp.w) > 0.5 && in.worldPos.y - u.seasonAndDisp.w < 1.0)) {
    if (rockScanOn > 0.5) {
      let scScan = pow(max(textureSampleGrad(rockAlbedoArray, linRepeat, xz * 0.85, bedLayer, ddxXZ * 0.85, ddyXZ * 0.85).rgb, vec3f(0.01)), vec3f(2.2));
      screeCol = scScan * (0.78 + micro * 0.36);
    }
  }
  let withScree = mix(organicFloor, screeCol, screeBand * 0.84);

  var rockCol = vec3f(0.18, 0.175, 0.17) * (0.78 + micro * 0.35);
  var bumpRock = vec3f(0.0);
  if (steep > 0.005) {
    let triAbs = pow(abs(nTerr), vec3f(4.0)) + vec3f(1e-4);
    let triW = triAbs / (triAbs.x + triAbs.y + triAbs.z);
    let nCliffYZ = textureSampleGrad(noiseTex, linRepeat, vec2f(in.worldPos.z, in.worldPos.y) / 4.2, vec2f(ddxP.z, ddxP.y) / 4.2, vec2f(ddyP.z, ddyP.y) / 4.2);
    let nCliffXY = textureSampleGrad(noiseTex, linRepeat, vec2f(in.worldPos.x, in.worldPos.y) / 4.2, vec2f(ddxP.x, ddxP.y) / 4.2, vec2f(ddyP.x, ddyP.y) / 4.2);
    let nTri = nCliffYZ * triW.x + nFine * triW.y + nCliffXY * triW.z;
    let triGrain = nTri.r * 0.58 + nTri.g * 0.42;

    let pTri = in.worldPos * 0.28;
    let rUvX = vec2f(pTri.z, pTri.y);
    let rUvY = xz * 0.28;
    let rUvZ = vec2f(pTri.x, pTri.y);
    let rAlbX = textureSampleGrad(rockAlbedoArray, linRepeat, rUvX, bedLayer, vec2f(ddxP.z, ddxP.y) * 0.28, vec2f(ddyP.z, ddyP.y) * 0.28);
    let rAlbY = textureSampleGrad(rockAlbedoArray, linRepeat, rUvY, bedLayer, ddxXZ * 0.28, ddyXZ * 0.28);
    let rAlbZ = textureSampleGrad(rockAlbedoArray, linRepeat, rUvZ, bedLayer, vec2f(ddxP.x, ddxP.y) * 0.28, vec2f(ddyP.x, ddyP.y) * 0.28);
    let rockScanLin = pow(max(rAlbX.rgb * triW.x + rAlbY.rgb * triW.y + rAlbZ.rgb * triW.z, vec3f(0.01)), vec3f(2.2));

    let rNrmX = textureSampleGrad(rockNormalArray, linRepeat, rUvX, bedLayer, vec2f(ddxP.z, ddxP.y) * 0.28, vec2f(ddyP.z, ddyP.y) * 0.28);
    let rNrmY = textureSampleGrad(rockNormalArray, linRepeat, rUvY, bedLayer, ddxXZ * 0.28, ddyXZ * 0.28);
    let rNrmZ = textureSampleGrad(rockNormalArray, linRepeat, rUvZ, bedLayer, vec2f(ddxP.x, ddxP.y) * 0.28, vec2f(ddyP.x, ddyP.y) * 0.28);
    let rockCavity = rNrmX.a * triW.x + rNrmY.a * triW.y + rNrmZ.a * triW.z;

    let rxOff = rNrmX.rg * 2.0 - 1.0;
    let ryOff = rNrmY.rg * 2.0 - 1.0;
    let rzOff = rNrmZ.rg * 2.0 - 1.0;
    bumpRock = (vec3f(0.0, rxOff.y, rxOff.x) * triW.x + vec3f(ryOff.x, 0.0, ryOff.y) * triW.y + vec3f(rzOff.x, rzOff.y, 0.0) * triW.z) * 1.15;

    let tiltedY = in.worldPos.y * 1.85 + in.worldPos.x * 0.14 + in.worldPos.z * 0.11 + nBroad.r * 1.9;
    let strataWave = sin(tiltedY * 6.283) * 0.5 + 0.5;
    let cleftShadow = 1.0 - smoothstep(0.28, 0.08, abs(nTri.b - 0.5)) * 0.28;
    let rockTarget = vec3f(0.18, 0.175, 0.17);
    let rockScanLum = max(dot(rockScanLin, vec3f(0.2126, 0.7152, 0.0722)), 0.08);
    let rockScanMatched = rockScanLin * mix(vec3f(1.0), rockTarget / rockScanLum, 0.45);
    let rockBaseProc = rockTarget * (0.72 + strataWave * 0.28 + triGrain * 0.24) * cleftShadow;
    let rockBaseScan = rockScanMatched * (0.78 + strataWave * 0.24) * (0.68 + rockCavity * 0.44) * cleftShadow;
    let rockBase = mix(rockBaseProc, rockBaseScan, rockScanOn);
    let lichPatch = smoothstep(0.56, 0.78, nTri.a) * 0.42;
    rockCol = mix(rockBase, vec3f(0.29, 0.28, 0.19), lichPatch);
  }
  let rockAndFloor = mix(withScree, rockCol, steep);

  // Shoreline beach/shingle/underwater wash, capillary wet margin, wrack strandline & snow compaction darkening.
  let hasWater = step(-900.0, u.seasonAndDisp.w);
  let aboveWater = in.worldPos.y - u.seasonAndDisp.w;
  let shoreNoise = macroN * 0.62 + micro * 0.38;
  let shorePocket = smoothstep(0.25, 0.75, shoreNoise);
  let wetReach = mix(0.14, 0.46, shorePocket);
  let wetShore = smoothstep(wetReach, -0.04, aboveWater) * hasWater;
  let capDark = smoothstep(0.18, -0.03, aboveWater) * hasWater;
  let wrackBand = smoothstep(0.08, 0.18, aboveWater) * smoothstep(0.32, 0.20, aboveWater) * smoothstep(0.45, 0.75, nFine.g) * hasWater;
  let slopeGentle = smoothstep(0.82, 0.96, macroNy);
  let beachBand = smoothstep(mix(0.32, 0.95, shorePocket), 0.06, aboveWater) * slopeGentle * smoothstep(0.90, 0.30, ed.r) * hasWater;
  let underwaterWash = smoothstep(0.12, -0.35, aboveWater) * hasWater * 0.68;
  let shoreSandMix = clamp(max(beachBand * 0.85, underwaterWash), 0.0, 0.92);

  var shoreWashed = rockAndFloor;
  var pebbleBump = vec3f(0.0);
  if (shoreSandMix > 0.005) {
    let pebbleA = textureSampleGrad(noiseTex, linRepeat, xz * 2.4, ddxXZ * 2.4, ddyXZ * 2.4).r;
    let pebBUv = vec2f(xz.y * 4.9, xz.x * -5.3);
    let pebbleB = textureSampleGrad(noiseTex, linRepeat, pebBUv, vec2f(ddxXZ.y * 4.9, ddxXZ.x * -5.3), vec2f(ddyXZ.y * 4.9, ddyXZ.x * -5.3)).g;
    let shingleCell = smoothstep(0.42, 0.88, pebbleA * 0.6 + pebbleB * 0.4);
    let shingleCol = mix(screeCol * 0.76, screeCol * 1.28, shingleCell);
    let bankMaterial = mix(
      sandCol * (0.88 + shingleCell * 0.2),
      mix(shingleCol, peatCol, peatyShare * 0.72),
      (1.0 - sandyShare) * (0.55 + shorePocket * 0.35),
    );
    shoreWashed = mix(
      rockAndFloor,
      mix(bankMaterial, vec3f(0.055, 0.042, 0.028), wrackBand * 0.55) * mix(1.0, 0.82, smoothstep(0.18, -0.30, aboveWater)),
      shoreSandMix,
    );
    pebbleBump = vec3f(pebbleA - 0.5, 0.0, pebbleB - 0.5) * 0.28 * shoreSandMix * (1.0 - capDark * 0.5) * microFade;
  }

  let snowAmt = clamp(u.shadeTintAndSnow.w, 0.0, 1.0);
  let elevSnowBoost = clamp((in.worldPos.y + 2.0) / 22.0, 0.0, 0.22);
  let cliffShed = smoothstep(0.58, 0.76, macroNy);
  let patchThresh = 0.72 - snowAmt * 0.72 - elevSnowBoost * clamp(snowAmt * 3.0, 0.0, 1.0);
  let patchSnow = smoothstep(patchThresh - 0.22, patchThresh + 0.16, macroN * 0.7 + micro * 0.3);
  let snowMask = clamp(patchSnow * smoothstep(0.01, 0.18, snowAmt) * cliffShed, 0.0, 0.96);

  // Compaction darkens disturbed craters (wet damp soil/sand) and shifts compressed snow slightly cooler/darker.
  let snowAlbBase = vec3f(0.86, 0.89, 0.95) * (0.95 + micro * 0.10);
  let snowAlb = mix(snowAlbBase, vec3f(0.54, 0.62, 0.76), clamp(defComp * 0.68, 0.0, 0.72));
  let soilDisturbDark = mix(1.0, 0.70, clamp(defComp * 0.72 * smoothstep(0.01, -0.04, dH), 0.0, 0.75));
  let bareAlbedo = mix(shoreWashed * soilDisturbDark, snowAlb, snowMask)
    * (1.0 - u.sunTintAndWet.w * (1.0 - snowMask) * 0.28)
    * (1.0 - wetShore * (1.0 - snowMask) * 0.26)
    * (1.0 - capDark * (1.0 - snowMask) * 0.34);

  // Grass shading uses standAvg, standWide, inStand, gRgb computed above.

  // Micro-normal perturbation combining displaced geometric micro-normal + PBR scan normals + sand ripples.
  let floorNrmOff = mix(mossNrm.rg * 2.0 - 1.0, sandNrm.rg * 2.0 - 1.0, sandyShare * (1.0 - duffMask));
  let floorNrmFinal = mix(floorNrmOff, flNrm, floorScanOn * max(duffMask, u.biomeFlags.w) * (1.0 - mossSuit * 0.55) * (1.0 - sandyShare));
  let bumpFloor = vec3f(floorNrmFinal.x, 0.0, floorNrmFinal.y) * mix(0.70, 0.95, max(max(duffMask, mossSuit), u.biomeFlags.w));
  let scanBump = mix(bumpFloor, bumpRock, steep) * microFade;
  let mesoBump = vec3f(nBroad.r - 0.5, 0.0, nBroad.g - 0.5) * 0.14 * (1.0 - steep);

  let wDir = vec2f(sin(u.scanAndBedrock.w), cos(u.scanAndBedrock.w));
  let crossWind = xz.x * (-wDir.y) + xz.y * wDir.x;
  let windWarp = sin(crossWind * 1.4 + nBroad.r * 5.2) * 3.6 + nFine.r * 4.2;
  let windPhase = dot(xz, wDir) * 32.0 + windWarp;
  let closeSandFade = 1.0 - smoothstep(2.2, 8.0, camDist);
  let sandRippleMask = clamp(
    sandyShare * (1.0 - inStand) * smoothstep(0.12, 0.55, aboveWater) * (1.0 - duffMask) * (u.biomeFlags.y + u.biomeFlags.z * 0.75),
    0.0,
    1.0,
  ) * microFade * closeSandFade;
  let rippleSlope = sin(windPhase) * 0.055 * sandRippleMask;
  let sandRippleBump = vec3f(wDir.x * rippleSlope, 0.0, wDir.y * rippleSlope);
  let nPerturbed = normalize(nBase + scanBump + mesoBump + pebbleBump + sandRippleBump);

  // Lighting: sun shadow cascade (with crater rim self-shadowing!) + canopy bounce + cloud gobos.
  let sunDir = normalize(u.sunDirAndIntensity.xyz);
  let ndl = max(dot(nPerturbed, sunDir), 0.0);
  let farSun = shSample.r * shSample.g;
  let casc = sampleCascadeShadow(in.worldPos + nBase * 0.018);
  let deformSelfSh = evalDeformMicroShadow(xz, dH, edgeFade, sunDir);
  let sunVis = mix(farSun, casc.x * shSample.g, casc.y) * deformSelfSh * evalCloudSun(xz) * evalCanopyDapple(xz, shelter);

  // Canopy tint matching canopy.ts.
  let broadBounce = mix(vec3f(1.0), mix(vec3f(0.89, 1.04, 0.80), vec3f(1.08, 0.90, 0.68), u.seasonAndDisp.x), u.seasonAndDisp.y);
  let canopyTint = mix(vec3f(1.0), mix(broadBounce, vec3f(0.88, 0.96, 0.89), coniferShare), shelter * 0.5)
    * (1.0 + snowAmt * 0.2) * (1.0 - u.sunTintAndWet.w * 0.2);

  let dayLight = mix(u.shadeTintAndSnow.xyz * skyVis, u.sunTintAndWet.xyz, ndl * sunVis);
  let viewDir = normalize(u.camPosAndNear.xyz - in.worldPos);
  let halfVec = normalize(sunDir + viewDir);
  let wetAmt = clamp(u.sunTintAndWet.w + wetShore * 0.7 + defComp * 0.35 * smoothstep(0.0, -0.03, dH), 0.0, 1.0);
  let wetSheen = pow(max(dot(nPerturbed, halfVec), 0.0), 36.0) * wetAmt * sunVis * (1.0 - duffMask * 0.68) * 0.16;

  // Underwater dual-layer solar caustics on shallow submerged beds (aboveWater < 0), branched via textureSampleGrad.
  var causticLight = vec3f(0.0);
  if (hasWater > 0.5 && aboveWater < 0.0) {
    let subDepth = max(-aboveWater, 0.0);
    let tS = u.deformParams.z;
    let cUvA = xz * 0.065 + vec2f(tS * 0.022, tS * -0.017) + (nFine.rg - 0.5) * 0.08;
    let cUvB = vec2f(xz.y * 0.072, -xz.x * 0.068) + vec2f(tS * -0.019, tS * 0.024);
    let cWaveA = abs(textureSampleGrad(noiseTex, linRepeat, cUvA, ddxXZ * 0.065, ddyXZ * 0.065).r - 0.5) * 2.0;
    let cWaveB = abs(textureSampleGrad(noiseTex, linRepeat, cUvB, vec2f(ddxXZ.y * 0.072, -ddxXZ.x * 0.068), vec2f(ddyXZ.y * 0.072, -ddyXZ.x * 0.068)).g - 0.5) * 2.0;
    let causticCell = pow(clamp(1.0 - min(cWaveA, cWaveB), 0.0, 1.0), 5.0);
    let sunHigh = smoothstep(0.18, 0.65, sunDir.y);
    let causticMask = smoothstep(-0.03, -0.16, aboveWater) * exp(-subDepth * 1.8) * sunVis * ndl * sunHigh * (1.0 - snowMask);
    causticLight = bareAlbedo * u.sunTintAndWet.xyz * (causticCell * causticMask * 0.55);
  }

  // Crater cavity ambient occlusion for grounded visual depth.
  let craterAo = mix(1.0, 0.68, clamp(-dH / 0.18, 0.0, 1.0) * (1.0 - snowMask * 0.35));
  let bareLit = bareAlbedo * craterAo * canopyTint * dayLight + u.sunTintAndWet.xyz * wetSheen + causticLight;

  // Grass turf ground-color blend matching BiomeGround.mesh (grass.groundColor * grass.light + sandFloorMix).
  var finalCol = bareLit;
  if (u.windAndExtra.w > 0.5) {
    // turfMask already incorporates inStand & deformation compaction bare exposure.
    let grassBase = pow(max(gRgb, vec3f(0.002)), vec3f(2.2));
    // Match edaphicFoliarTint from engine.ts (0 extra textures).
    let wetLush = smoothstep(0.48, 0.86, ed.r) * (0.45 + ed.b * 0.55);
    let drySun = smoothstep(0.44, 0.12, ed.r) * (0.40 + ed.a * 0.60);
    let acidic = smoothstep(0.40, 0.16, ed.g);
    let foliarTint = mix(
      mix(mix(vec3f(1.0), vec3f(0.84, 1.09, 0.92), wetLush), vec3f(1.16, 1.02, 0.74), drySun),
      vec3f(1.05, 0.95, 0.86),
      acidic * 0.55,
    );
    let grassSnowTint = mix(vec3f(1.0), vec3f(2.15, 0.88, 2.35), clamp(snowAmt * 0.85, 0.0, 0.75));
    // Match grass.light(nGrass) * mix(inShade, 1, sunVis) * skyVis from webgpu-grass.
    let nGrass = normalize(nBase + mesoBump * 0.42);
    let steepG = normalize(vec3f(nGrass.x * 2.6, nGrass.y, nGrass.z * 2.6));
    let grassLitFac = clamp(0.62 + (dot(steepG, sunDir) - sunDir.y) * 1.25, 0.0, 1.0);
    let grassLight = mix(u.shadeTintAndSnow.xyz, u.sunTintAndWet.xyz, grassLitFac);
    let flatLight = mix(u.shadeTintAndSnow.xyz, u.sunTintAndWet.xyz, 0.62);
    let inShadeCol = u.shadeTintAndSnow.xyz / max(flatLight, vec3f(0.01));
    let grassTone = grassBase * canopyTint * foliarTint * grassSnowTint * (0.93 + macroN * 0.14);
    let grassColRaw = grassTone * grassLight * mix(inShadeCol, vec3f(1.0), sunVis) * skyVis;
    // Match sandFloorMix in ground.ts so sandy dunes/heaths have zero handoff seam.
    let drySandUnderTurf = clamp(smoothstep(0.12, 0.42, sandyShare) * smoothstep(0.74, 0.30, ed.r), 0.0, 1.0);
    let borderSand = 1.0 - smoothstep(0.18, 0.92, standWide);
    let sandFloorMix = clamp(max(drySandUnderTurf * 0.95, smoothstep(0.10, 0.34, sandyShare) * borderSand * 0.97), 0.0, 0.97);
    let sandSurfaceLit = sandCol * canopyTint * dayLight * (1.0 - wetShore * 0.24);
    let grassMixedSand = mix(grassColRaw, sandSurfaceLit, sandFloorMix);
    let grassLit = mix(grassMixedSand, snowAlb * dayLight, clamp(snowMask * smoothstep(0.25, 0.78, snowMask), 0.0, 0.92));
    finalCol = mix(bareLit, grassLit, clamp(turfMask, 0.0, 1.0));
  }

  let groundContactAo = mix(1.0, 0.46, clamp(obs * 0.9, 0.0, 0.85));
  var shaded = evalAtmosphereAir(finalCol * groundContactAo, in.worldPos);

  if (debugMode == 1u) {
    // cbtWireframe overlay using screen-space barycentric derivatives.
    let fw = fwidth(in.bary);
    let aa = smoothstep(vec3f(0.0), fw * 1.35, in.bary);
    let edgeFactor = 1.0 - min(aa.x, min(aa.y, aa.z));
    let wireCol = mix(vec3f(0.12, 0.95, 0.72), vec3f(1.0, 0.38, 0.14), clamp(abs(dH) * 14.0, 0.0, 1.0));
    shaded = mix(shaded * 0.72, wireCol, edgeFactor * 0.88);
  }
  let vsmDbg = u32(round(u.vsmModeAndDebug.z));
  if (u.vsmModeAndDebug.x > 0.5 && vsmDbg > 0u) {
    let dbgCol = evalVsmDebugColor(in.worldPos, vsmDbg);
    shaded = mix(shaded, dbgCol, 0.88);
  }

  return FsOut(vec4f(shaded, 1.0), depthOut);
}
`;

/** Shadow cascade depth pass for displaced CBT terrain (2 storage buffers, 6 textures in VS, 0 in FS). */
export const CBT_SHADOW_WGSL = /* wgsl */ `
${CBT_WGSL_STRUCTS}

@group(0) @binding(0) var<uniform> u: CbtUniforms;
@group(0) @binding(1) var<storage, read> cbtHeap: array<u32>;
@group(0) @binding(2) var<storage, read> deformGrid: array<DeformCell>;
@group(0) @binding(3) var heightTex: texture_2d<f32>;
@group(0) @binding(4) var edaphicTex: texture_2d<f32>;
@group(0) @binding(5) var canopyTex: texture_2d<f32>;
@group(0) @binding(6) var noiseTex: texture_2d<f32>;
@group(0) @binding(7) var rockNormalArray: texture_2d_array<f32>;
@group(0) @binding(8) var floorNormalArray: texture_2d_array<f32>;
@group(0) @binding(9) var linClamp: sampler;
@group(0) @binding(10) var linRepeat: sampler;

${CBT_DISPLACEMENT_WGSL}

@vertex
fn vsShadow(@builtin(vertex_index) vertexIndex: u32) -> @builtin(position) vec4f {
  let leafIdx = vertexIndex / 3u;
  let corner = vertexIndex % 3u;
  let node = cbtDecodeNodeRead(leafIdx);
  let tri = lebDecodeTri(node);
  let org = u.patchBounds.xy;
  let sz = u.patchBounds.z;
  var vXZ = org + tri.v0 * sz;
  if (corner == 1u) { vXZ = org + tri.v1 * sz; }
  else if (corner == 2u) { vXZ = org + tri.v2 * sz; }

  let hC = evalTotalDisplacedHeight(vXZ);
  // Subtle shadow-caster sink eliminates flat-terrain acne while letting crater rims & scarps cast crisp shadows.
  let wp = vec3f(vXZ.x, hC.y - 0.014, vXZ.y);
  return u.cascadeViewProj * vec4f(wp, 1.0);
}
`;

/** Fullscreen depth fold from CBT `r32float` depth into 256x128 tree Hi-Z `depth32float` (0 storage, 1 texture). */
export const CBT_DEPTH_FOLD_WGSL = /* wgsl */ `
struct FoldUniforms {
  srcDims: vec4u, // (srcW, srcH, dstW, dstH)
  flags: vec4u,   // (reversedDepth, 0, 0, 0)
}

@group(0) @binding(0) var<uniform> fu: FoldUniforms;
@group(0) @binding(1) var cbtDepthTex: texture_2d<f32>;

@vertex
fn vsFold(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pos[min(vi, 2u)], 0.0, 1.0);
}

@fragment
fn fsFold(@builtin(position) fragPos: vec4f) -> @builtin(frag_depth) f32 {
  let dstW = max(1u, fu.srcDims.z);
  let dstH = max(1u, fu.srcDims.w);
  let srcW = max(1u, fu.srcDims.x);
  let srcH = max(1u, fu.srcDims.y);
  let dx = u32(fragPos.x);
  let dy = u32(fragPos.y);
  let x0 = min(srcW - 1u, (dx * srcW) / dstW);
  let x1 = min(srcW - 1u, max(x0, ((dx + 1u) * srcW - 1u) / dstW));
  let y0 = min(srcH - 1u, (dy * srcH) / dstH);
  let y1 = min(srcH - 1u, max(y0, ((dy + 1u) * srcH - 1u) / dstH));

  var minRev: f32 = 1.0;
  for (var y: u32 = y0; y <= y1; y = y + 1u) {
    for (var x: u32 = x0; x <= x1; x = x + 1u) {
      minRev = min(minRev, textureLoad(cbtDepthTex, vec2i(i32(x), i32(y)), 0).r);
    }
  }
  if (minRev <= 0.0) {
    discard;
  }
  return select(1.0 - minRev, minRev, fu.flags.x != 0u);
}
`;

// ---------------------------------------------------------------------------
// Raw WebGPU `CbtTerrainRenderer` (Tier-A Subgroups & Tier-B Shared-Memory)
// ---------------------------------------------------------------------------

const GPU_BUF = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  INDIRECT: 0x0100,
  QUERY_RESOLVE: 0x0200,
} as const;

const GPU_TEX = {
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  STORAGE_BINDING: 0x08,
  RENDER_ATTACHMENT: 0x10,
} as const;

const GPU_STAGE_VERTEX = 0x1;
const GPU_STAGE_FRAGMENT = 0x2;
const GPU_STAGE_COMPUTE = 0x4;
const GPU_MAP_READ = 0x0001;

const UNIFORM_SLICE_BYTES = 896;
const UNIFORM_STRIDE_BYTES = 1024;
const UNIFORM_TOTAL_BYTES = UNIFORM_STRIDE_BYTES * 2; // Slice 0 = Split, Slice 1 = Merge
const CBT_WORD_COUNT = 1 << (CBT_MAX_DEPTH_ALLOC - 5); // 524,288
const CBT_HEAP_BYTES = CBT_WORD_COUNT * 3 * 4; // 6.0 MiB (<= 16 MiB)
const CBT_INDIRECT_BYTES = 64;
const DEFORM_GRID_BYTES = DEFORM_SIDE * DEFORM_SIDE * 16; // 10.24 MiB
const DEFORM_STAMP_STRIDE_BYTES = 64;
const DEFORM_STAMP_BUF_BYTES = DEFORM_MAX_STAMPS_PER_FRAME * DEFORM_STAMP_STRIDE_BYTES;
const HIZ_W = 256;
const HIZ_H = 128;
const HIZ_MIPS = 9; // 256 -> 128 -> 64 -> 32 -> 16 -> 8 -> 4 -> 2 -> 1
const TIMESTAMP_COUNT = 10; // [split0,1, reduce1_2,3, merge4,5, reduce2_6,7, render8,9]

const DEBUG_MODE_ID: Record<CbtDebugMode, number> = {
  shaded: 0,
  cbtWireframe: 1,
  cbtEdgePx: 2,
  deformationHeatmap: 3,
};

function extractWebGpuFrustumPlanes(vp: ArrayLike<number>, out: Float32Array, offset: number): void {
  const m = vp;
  const writePlane = (idx: number, a: number, b: number, c: number, d: number) => {
    const len = Math.hypot(a, b, c) || 1;
    out[offset + idx * 4 + 0] = a / len;
    out[offset + idx * 4 + 1] = b / len;
    out[offset + idx * 4 + 2] = c / len;
    out[offset + idx * 4 + 3] = d / len;
  };
  writePlane(0, m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]); // Left
  writePlane(1, m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]); // Right
  writePlane(2, m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]); // Bottom
  writePlane(3, m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]); // Top
  writePlane(4, m[2], m[6], m[10], m[14]); // Far (z >= 0)
  writePlane(5, m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]); // Near (z <= w)
}

function mulMat4(a: ArrayLike<number>, b: ArrayLike<number>, out: Float32Array, offset = 0): void {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4 + 0];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    for (let r = 0; r < 4; r++) {
      out[offset + c * 4 + r] =
        a[0 * 4 + r] * b0 + a[1 * 4 + r] * b1 + a[2 * 4 + r] * b2 + a[3 * 4 + r] * b3;
    }
  }
}

export interface CbtExternalTextures {
  heightTex: GPUTexture | null;
  edaphicTex: GPUTexture | null;
  canopyTex: GPUTexture | null;
  noiseTex: GPUTexture | null;
  rockAlbedoArray: GPUTexture | null;
  rockNormalArray: GPUTexture | null;
  floorAlbedoArray: GPUTexture | null;
  floorNormalArray: GPUTexture | null;
  shadowTex: GPUTexture | null;
  cascadeDepthTex: GPUTexture | null;
  skyLut: GPUTexture | null;
  grassTintTex: GPUTexture | null;
  vsmStateBuf?: GPUBuffer | null;
}

interface CbtPipelineCache {
  initPipeline: GPUComputePipeline;
  updateBGL: GPUBindGroupLayout;
  updatePipeline: GPUComputePipeline;
  reduceLeafBGL: GPUBindGroupLayout;
  reduceTopBGL: GPUBindGroupLayout;
  reduceLeafTierAPipeline: GPUComputePipeline | null;
  reduceTopTierAPipeline: GPUComputePipeline | null;
  reduceLeafTierBPipeline: GPUComputePipeline;
  reduceTopTierBPipeline: GPUComputePipeline;
  deformClearPipeline: GPUComputePipeline;
  deformStampPipeline: GPUComputePipeline;
  hizBGL: GPUBindGroupLayout;
  hizMip0Pipeline: GPUComputePipeline;
  hizDownPipeline: GPUComputePipeline;
  renderBGL0: GPUBindGroupLayout;
  renderBGL1: GPUBindGroupLayout;
  renderPipeline: GPURenderPipeline;
  shadowBGL: GPUBindGroupLayout;
  shadowModule: GPUShaderModule;
  shadowPipelines: Map<string, GPURenderPipeline>;
  depthFoldBGL: GPUBindGroupLayout;
  depthFoldModule: GPUShaderModule;
  depthFoldPipelines: Map<string, GPURenderPipeline>;
}

const CBT_PIPELINE_CACHE = new WeakMap<GPUDevice, CbtPipelineCache>();

function getCbtPipelineCache(device: GPUDevice, hasSubgroups: boolean): CbtPipelineCache {
  const existing = CBT_PIPELINE_CACHE.get(device);
  if (existing) return existing;

  const initPipeline = device.createComputePipeline({
    label: "cbt-init",
    layout: "auto",
    compute: { module: device.createShaderModule({ label: "cbt-init", code: CBT_INIT_WGSL }), entryPoint: "main" },
  });
  const updateBGL = device.createBindGroupLayout({
    label: "cbt-update-bgl",
    entries: [
      { binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPU_STAGE_COMPUTE, buffer: { type: "storage" } },
      { binding: 2, visibility: GPU_STAGE_COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "float" } },
      { binding: 4, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "unfilterable-float" } },
      { binding: 5, visibility: GPU_STAGE_COMPUTE, sampler: { type: "filtering" } },
    ],
  });
  const updatePipeline = device.createComputePipeline({
    label: "cbt-update",
    layout: device.createPipelineLayout({ bindGroupLayouts: [updateBGL] }),
    compute: { module: device.createShaderModule({ label: "cbt-update", code: CBT_UPDATE_WGSL }), entryPoint: "main" },
  });
  const reduceLeafBGL = device.createBindGroupLayout({
    label: "cbt-reduce-leaf-bgl",
    entries: [{ binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "storage" } }],
  });
  const reduceTopBGL = device.createBindGroupLayout({
    label: "cbt-reduce-top-bgl",
    entries: [
      { binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "storage" } },
      { binding: 1, visibility: GPU_STAGE_COMPUTE, buffer: { type: "storage" } },
    ],
  });
  const reduceLeafLayout = device.createPipelineLayout({ bindGroupLayouts: [reduceLeafBGL] });
  const reduceTopLayout = device.createPipelineLayout({ bindGroupLayouts: [reduceTopBGL] });
  const reduceLeafTierBPipeline = device.createComputePipeline({
    label: "cbt-reduce-leaf-tier-b",
    layout: reduceLeafLayout,
    compute: {
      module: device.createShaderModule({ label: "cbt-reduce-leaf-tier-b", code: CBT_REDUCE_LEAF_TIER_B_WGSL }),
      entryPoint: "main",
    },
  });
  const reduceTopTierBPipeline = device.createComputePipeline({
    label: "cbt-reduce-top-tier-b",
    layout: reduceTopLayout,
    compute: {
      module: device.createShaderModule({ label: "cbt-reduce-top-tier-b", code: CBT_REDUCE_TOP_TIER_B_WGSL }),
      entryPoint: "main",
    },
  });
  let reduceLeafTierAPipeline: GPUComputePipeline | null = null;
  let reduceTopTierAPipeline: GPUComputePipeline | null = null;
  if (hasSubgroups) {
    reduceLeafTierAPipeline = device.createComputePipeline({
      label: "cbt-reduce-leaf-tier-a",
      layout: reduceLeafLayout,
      compute: {
        module: device.createShaderModule({ label: "cbt-reduce-leaf-tier-a", code: CBT_REDUCE_LEAF_TIER_A_WGSL }),
        entryPoint: "main",
      },
    });
    reduceTopTierAPipeline = device.createComputePipeline({
      label: "cbt-reduce-top-tier-a",
      layout: reduceTopLayout,
      compute: {
        module: device.createShaderModule({ label: "cbt-reduce-top-tier-a", code: CBT_REDUCE_TOP_TIER_A_WGSL }),
        entryPoint: "main",
      },
    });
  }
  const deformClearPipeline = device.createComputePipeline({
    label: "cbt-deform-clear",
    layout: "auto",
    compute: {
      module: device.createShaderModule({ label: "cbt-deform-clear", code: DEFORM_CLEAR_WGSL }),
      entryPoint: "main",
    },
  });
  const deformStampPipeline = device.createComputePipeline({
    label: "cbt-deform-stamp",
    layout: "auto",
    compute: {
      module: device.createShaderModule({ label: "cbt-deform-stamp", code: DEFORM_STAMP_WGSL }),
      entryPoint: "main",
    },
  });
  const hizBGL = device.createBindGroupLayout({
    label: "cbt-hiz-bgl",
    entries: [
      { binding: 0, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "unfilterable-float" } },
      { binding: 1, visibility: GPU_STAGE_COMPUTE, storageTexture: { access: "write-only", format: "r32float" } },
    ],
  });
  const hizLayout = device.createPipelineLayout({ bindGroupLayouts: [hizBGL] });
  const hizMip0Pipeline = device.createComputePipeline({
    label: "cbt-hiz-mip0",
    layout: hizLayout,
    compute: {
      module: device.createShaderModule({ label: "cbt-hiz-mip0", code: CBT_HIZ_MIP0_WGSL }),
      entryPoint: "main",
    },
  });
  const hizDownPipeline = device.createComputePipeline({
    label: "cbt-hiz-down",
    layout: hizLayout,
    compute: {
      module: device.createShaderModule({ label: "cbt-hiz-down", code: CBT_HIZ_DOWN_WGSL }),
      entryPoint: "main",
    },
  });

  const renderBGL0 = device.createBindGroupLayout({
    label: "cbt-render-bgl0",
    entries: [
      { binding: 0, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float" } },
      { binding: 4, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
      { binding: 5, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
      { binding: 6, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
      { binding: 7, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 8, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 9, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, sampler: { type: "filtering" } },
      { binding: 10, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const renderBGL1 = device.createBindGroupLayout({
    label: "cbt-render-bgl1",
    entries: [
      { binding: 0, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 1, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 2, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
      { binding: 3, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "depth" } },
      { binding: 4, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
      { binding: 5, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
      { binding: 6, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
    ],
  });
  const renderMod = device.createShaderModule({ label: "cbt-render", code: CBT_RENDER_WGSL });
  const renderPipeline = device.createRenderPipeline({
    label: "cbt-render",
    layout: device.createPipelineLayout({ bindGroupLayouts: [renderBGL0, renderBGL1] }),
    vertex: { module: renderMod, entryPoint: "vsMain" },
    fragment: {
      module: renderMod,
      entryPoint: "fsMain",
      targets: [{ format: "rgba16float" }, { format: "r32float" }],
    },
    primitive: { topology: "triangle-list", frontFace: "ccw", cullMode: "back" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater-equal" },
  });

  const shadowBGL = device.createBindGroupLayout({
    label: "cbt-shadow-bgl",
    entries: [
      { binding: 0, visibility: GPU_STAGE_VERTEX, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float" } },
      { binding: 4, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float" } },
      { binding: 5, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float" } },
      { binding: 6, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float" } },
      { binding: 7, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 8, visibility: GPU_STAGE_VERTEX, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 9, visibility: GPU_STAGE_VERTEX, sampler: { type: "filtering" } },
      { binding: 10, visibility: GPU_STAGE_VERTEX, sampler: { type: "filtering" } },
    ],
  });
  const shadowModule = device.createShaderModule({ label: "cbt-shadow", code: CBT_SHADOW_WGSL });

  const depthFoldBGL = device.createBindGroupLayout({
    label: "cbt-depth-fold-bgl",
    entries: [
      { binding: 0, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "unfilterable-float" } },
    ],
  });
  const depthFoldModule = device.createShaderModule({ label: "cbt-depth-fold", code: CBT_DEPTH_FOLD_WGSL });

  const cache: CbtPipelineCache = {
    initPipeline,
    updateBGL,
    updatePipeline,
    reduceLeafBGL,
    reduceTopBGL,
    reduceLeafTierAPipeline,
    reduceTopTierAPipeline,
    reduceLeafTierBPipeline,
    reduceTopTierBPipeline,
    deformClearPipeline,
    deformStampPipeline,
    hizBGL,
    hizMip0Pipeline,
    hizDownPipeline,
    renderBGL0,
    renderBGL1,
    renderPipeline,
    shadowBGL,
    shadowModule,
    shadowPipelines: new Map(),
    depthFoldBGL,
    depthFoldModule,
    depthFoldPipelines: new Map(),
  };
  CBT_PIPELINE_CACHE.set(device, cache);
  return cache;
}

export class CbtTerrainRenderer {
  readonly device: GPUDevice;
  readonly hasSubgroups: boolean;
  readonly hasTimestamps: boolean;

  private disposed = false;
  private liveBuffers = new Set<GPUBuffer>();
  private liveTextures = new Set<GPUTexture>();
  private liveQuerySets = new Set<GPUQuerySet>();

  // Pipelines
  private initPipeline: GPUComputePipeline;
  private updateBGL: GPUBindGroupLayout;
  private updatePipeline: GPUComputePipeline;
  private reduceLeafBGL: GPUBindGroupLayout;
  private reduceTopBGL: GPUBindGroupLayout;
  private reduceLeafTierAPipeline: GPUComputePipeline | null = null;
  private reduceTopTierAPipeline: GPUComputePipeline | null = null;
  private reduceLeafTierBPipeline: GPUComputePipeline;
  private reduceTopTierBPipeline: GPUComputePipeline;
  private deformClearPipeline: GPUComputePipeline;
  private deformStampPipeline: GPUComputePipeline;
  private hizBGL: GPUBindGroupLayout;
  private hizMip0Pipeline: GPUComputePipeline;
  private hizDownPipeline: GPUComputePipeline;
  private renderBGL0: GPUBindGroupLayout;
  private renderBGL1: GPUBindGroupLayout;
  private renderPipeline: GPURenderPipeline;
  private shadowBGL: GPUBindGroupLayout;
  private shadowPipelines = new Map<string, GPURenderPipeline>();
  private shadowModule: GPUShaderModule;
  private depthFoldBGL: GPUBindGroupLayout;
  private depthFoldPipelines = new Map<string, GPURenderPipeline>();
  private depthFoldModule: GPUShaderModule;

  // Consolidated buffers
  private uniformBuf: GPUBuffer;
  private uniformData = new ArrayBuffer(UNIFORM_TOTAL_BYTES);
  private uniformF32 = new Float32Array(this.uniformData);
  private uniformU32 = new Uint32Array(this.uniformData);
  private uniformI32 = new Int32Array(this.uniformData);
  private cbtHeapBuf: GPUBuffer;
  private indirectBuf: GPUBuffer;
  private statsReadbackBuf: GPUBuffer;
  private statsReadPending = false;
  private deformGridBuf: GPUBuffer;
  private phVsmStateBuf: GPUBuffer;
  private deformStampBuf: GPUBuffer;
  private deformStampData = new ArrayBuffer(DEFORM_STAMP_BUF_BYTES);
  private deformStampF32 = new Float32Array(this.deformStampData);
  private deformStampI32 = new Int32Array(this.deformStampData);
  private foldUniformBuf: GPUBuffer;

  // Timestamps
  private tsQuerySet: GPUQuerySet | null = null;
  private tsResolveBuf: GPUBuffer | null = null;
  private tsReadbackBuf: GPUBuffer | null = null;
  private tsReadPending = false;

  // Samplers & Placeholders
  private linClamp: GPUSampler;
  private linRepeat: GPUSampler;
  private ph2dTex: GPUTexture;
  private ph2dView: GPUTextureView;
  private phDepthTex: GPUTexture;
  private phDepthView: GPUTextureView;
  private phRockArrTex: GPUTexture;
  private phRockArrView: GPUTextureView;
  private phFloorArrTex: GPUTexture;
  private phFloorArrView: GPUTextureView;

  // Offscreen render targets & Hi-Z pyramid
  private rtWidth = 0;
  private rtHeight = 0;
  private colorTex: GPUTexture | null = null;
  private colorView: GPUTextureView | null = null;
  private depthR32Tex: GPUTexture | null = null;
  private depthR32View: GPUTextureView | null = null;
  private hwDepthTex: GPUTexture | null = null;
  private hwDepthView: GPUTextureView | null = null;
  private hizTex: GPUTexture;
  private hizAllView: GPUTextureView;
  private hizReadViews: GPUTextureView[] = [];
  private hizWriteViews: GPUTextureView[] = [];
  private hizDownBGs: GPUBindGroup[] = [];
  private hizMip0BG: GPUBindGroup | null = null;
  private depthFoldBG: GPUBindGroup | null = null;

  // Static bind groups
  private initBG: GPUBindGroup;
  private reduceLeafBG: GPUBindGroup;
  private reduceTopBG: GPUBindGroup;
  private deformClearBG: GPUBindGroup;
  private deformStampBG: GPUBindGroup;

  // Dynamic texture-dependent bind groups
  private updateSplitBG: GPUBindGroup | null = null;
  private updateMergeBG: GPUBindGroup | null = null;
  private renderBG0: GPUBindGroup | null = null;
  private renderBG1: GPUBindGroup | null = null;
  private shadowBG: GPUBindGroup | null = null;
  private cachedTexKey: CbtExternalTextures = {
    heightTex: null,
    edaphicTex: null,
    canopyTex: null,
    noiseTex: null,
    rockAlbedoArray: null,
    rockNormalArray: null,
    floorAlbedoArray: null,
    floorNormalArray: null,
    shadowTex: null,
    cascadeDepthTex: null,
    skyLut: null,
    grassTintTex: null,
  };

  // Frame state
  private cbtInitialized = false;
  private recenterWarmupRemaining = 0;
  private patchOriginX = 0;
  private patchOriginZ = 0;
  private patchSize = CBT_DEFAULT_PATCH_SIZE;
  private deformInitialized = false;
  private deformOriginX = 0;
  private deformOriginZ = 0;
  private hasActiveDeformations = false;
  private pendingStamps: CalibratedDeformStamp[] = [];
  private pendingClearDeform = false;
  private hasPrevHiZ = false;
  private prevViewMat = new Float32Array(16);
  private prevProjParams: [number, number, number, number] = [1, 1, 0, 0.05];
  private hasRenderedMain = false;
  private frameCounter = 0;
  private settledFrames = 0;
  private readonly _camPos = new THREE.Vector3();
  private readonly _camQuat = new THREE.Quaternion();
  private readonly _pRev = new Float32Array(16);
  private readonly _vp = new Float32Array(16);
  private readonly _shadowCascadeVpTmp = new Float32Array(16);
  private readonly _foldUniformU32 = new Uint32Array(8);
  private lastCamX = 1e9;
  private lastCamY = 1e9;
  private lastCamZ = 1e9;
  private lastCamQx = 0;
  private lastCamQy = 0;
  private lastCamQz = 0;
  private lastCamQw = 1;
  private lastTargetEdgePx = -1;
  private lastMaxDepth = -1;
  private lastEnableHiZ = true;
  private pendingTsMeta: { ranSplit: boolean; ranMerge: boolean; ranReduce1: boolean; ranReduce2: boolean } = {
    ranSplit: true,
    ranMerge: true,
    ranReduce1: true,
    ranReduce2: true,
  };

  private stats: CbtFrameStats = {
    activeLeafCount: 0,
    cbtSplitMergeMs: 0,
    cbtReduceMs: 0,
    cbtRenderMs: 0,
    totalGpuMs: 0,
    patchOriginX: 0,
    patchOriginZ: 0,
    patchSize: CBT_DEFAULT_PATCH_SIZE,
    deformOriginX: 0,
    deformOriginZ: 0,
    tier: "B",
    maxDepth: DEFAULT_CBT_DETAIL.maxDepth,
    targetEdgePx: DEFAULT_CBT_DETAIL.targetEdgePx,
    debugMode: "shaded",
  };

  constructor(device: GPUDevice, enableTimestamps = true) {
    this.device = device;
    const features = device.features as ReadonlySet<string>;
    this.hasSubgroups = features.has("subgroups");
    this.hasTimestamps = enableTimestamps && features.has("timestamp-query");
    this.stats.tier = this.hasSubgroups ? "A" : "B";

    // Buffers
    this.uniformBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-uniforms",
        size: UNIFORM_TOTAL_BYTES,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );
    this.cbtHeapBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-heap-6mb",
        size: CBT_HEAP_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST | GPU_BUF.COPY_SRC,
      }),
    );
    this.indirectBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-indirect-args",
        size: CBT_INDIRECT_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.INDIRECT | GPU_BUF.COPY_SRC | GPU_BUF.COPY_DST,
      }),
    );
    this.statsReadbackBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-stats-readback",
        size: CBT_INDIRECT_BYTES,
        usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
      }),
    );
    this.deformGridBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-deform-clipmap-10mb",
        size: DEFORM_GRID_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );
    this.phVsmStateBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-vsm-ph",
        size: 16,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );
    this.deformStampBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-deform-stamps",
        size: DEFORM_STAMP_BUF_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );
    this.foldUniformBuf = this.trackBuf(
      device.createBuffer({
        label: "cbt-depth-fold-uniforms",
        size: 32,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );

    if (this.hasTimestamps) {
      this.tsQuerySet = this.trackQuerySet(
        device.createQuerySet({ label: "cbt-timestamps", type: "timestamp", count: TIMESTAMP_COUNT }),
      );
      this.tsResolveBuf = this.trackBuf(
        device.createBuffer({
          label: "cbt-ts-resolve",
          size: TIMESTAMP_COUNT * 8,
          usage: GPU_BUF.QUERY_RESOLVE | GPU_BUF.COPY_SRC,
        }),
      );
      this.tsReadbackBuf = this.trackBuf(
        device.createBuffer({
          label: "cbt-ts-readback",
          size: TIMESTAMP_COUNT * 8,
          usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
        }),
      );
    }

    // Samplers & placeholder textures
    this.linClamp = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });
    this.linRepeat = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
    });

    this.ph2dTex = this.trackTex(
      device.createTexture({
        label: "cbt-ph-2d",
        size: [2, 2, 1],
        format: "rgba8unorm",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
      }),
    );
    device.queue.writeTexture(
      { texture: this.ph2dTex },
      new Uint8Array(16).fill(128),
      { bytesPerRow: 8 },
      [2, 2, 1],
    );
    this.ph2dView = this.ph2dTex.createView();

    this.phDepthTex = this.trackTex(
      device.createTexture({
        label: "cbt-ph-depth",
        size: [1, 1, 1],
        format: "depth32float",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.RENDER_ATTACHMENT,
      }),
    );
    this.phDepthView = this.phDepthTex.createView();

    this.phRockArrTex = this.trackTex(
      device.createTexture({
        label: "cbt-ph-rock-arr",
        size: [2, 2, 6],
        format: "rgba8unorm",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
      }),
    );
    device.queue.writeTexture(
      { texture: this.phRockArrTex },
      new Uint8Array(2 * 2 * 6 * 4).fill(128),
      { bytesPerRow: 8, rowsPerImage: 2 },
      [2, 2, 6],
    );
    this.phRockArrView = this.phRockArrTex.createView({ dimension: "2d-array" });

    this.phFloorArrTex = this.trackTex(
      device.createTexture({
        label: "cbt-ph-floor-arr",
        size: [2, 2, 2],
        format: "rgba8unorm",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
      }),
    );
    device.queue.writeTexture(
      { texture: this.phFloorArrTex },
      new Uint8Array(2 * 2 * 2 * 4).fill(128),
      { bytesPerRow: 8, rowsPerImage: 2 },
      [2, 2, 2],
    );
    this.phFloorArrView = this.phFloorArrTex.createView({ dimension: "2d-array" });

    // Hi-Z pyramid (256x128, 9 mips, r32float)
    this.hizTex = this.trackTex(
      device.createTexture({
        label: "cbt-hiz",
        size: [HIZ_W, HIZ_H, 1],
        mipLevelCount: HIZ_MIPS,
        format: "r32float",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.STORAGE_BINDING,
      }),
    );
    this.hizAllView = this.hizTex.createView({ baseMipLevel: 0, mipLevelCount: HIZ_MIPS });
    for (let m = 0; m < HIZ_MIPS; m++) {
      this.hizReadViews.push(this.hizTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
      this.hizWriteViews.push(this.hizTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
    }

    // Reuse compiled immutable pipelines & BGLs per GPUDevice (WeakMap -> 0 leaks across biome create/dispose cycles).
    const pipes = getCbtPipelineCache(device, this.hasSubgroups);
    this.initPipeline = pipes.initPipeline;
    this.updateBGL = pipes.updateBGL;
    this.updatePipeline = pipes.updatePipeline;
    this.reduceLeafBGL = pipes.reduceLeafBGL;
    this.reduceTopBGL = pipes.reduceTopBGL;
    this.reduceLeafTierAPipeline = pipes.reduceLeafTierAPipeline;
    this.reduceTopTierAPipeline = pipes.reduceTopTierAPipeline;
    this.reduceLeafTierBPipeline = pipes.reduceLeafTierBPipeline;
    this.reduceTopTierBPipeline = pipes.reduceTopTierBPipeline;
    this.deformClearPipeline = pipes.deformClearPipeline;
    this.deformStampPipeline = pipes.deformStampPipeline;
    this.hizBGL = pipes.hizBGL;
    this.hizMip0Pipeline = pipes.hizMip0Pipeline;
    this.hizDownPipeline = pipes.hizDownPipeline;
    this.renderBGL0 = pipes.renderBGL0;
    this.renderBGL1 = pipes.renderBGL1;
    this.renderPipeline = pipes.renderPipeline;
    this.shadowBGL = pipes.shadowBGL;
    this.shadowModule = pipes.shadowModule;
    this.shadowPipelines = pipes.shadowPipelines;
    this.depthFoldBGL = pipes.depthFoldBGL;
    this.depthFoldModule = pipes.depthFoldModule;
    this.depthFoldPipelines = pipes.depthFoldPipelines;

    // Static bind groups
    this.initBG = device.createBindGroup({
      layout: this.initPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: 0, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.cbtHeapBuf } },
      ],
    });
    this.reduceLeafBG = device.createBindGroup({
      layout: this.reduceLeafBGL,
      entries: [{ binding: 0, resource: { buffer: this.cbtHeapBuf } }],
    });
    this.reduceTopBG = device.createBindGroup({
      layout: this.reduceTopBGL,
      entries: [
        { binding: 0, resource: { buffer: this.cbtHeapBuf } },
        { binding: 1, resource: { buffer: this.indirectBuf } },
      ],
    });
    this.deformClearBG = device.createBindGroup({
      layout: this.deformClearPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: 0, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.deformGridBuf } },
      ],
    });
    this.deformStampBG = device.createBindGroup({
      layout: this.deformStampPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: 0, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.deformGridBuf } },
        { binding: 2, resource: { buffer: this.deformStampBuf } },
      ],
    });

    for (let m = 1; m < HIZ_MIPS; m++) {
      this.hizDownBGs.push(
        device.createBindGroup({
          layout: this.hizBGL,
          entries: [
            { binding: 0, resource: this.hizReadViews[m - 1] },
            { binding: 1, resource: this.hizWriteViews[m] },
          ],
        }),
      );
    }
  }

  private trackBuf(buf: GPUBuffer): GPUBuffer {
    this.liveBuffers.add(buf);
    return buf;
  }

  private trackTex(tex: GPUTexture): GPUTexture {
    this.liveTextures.add(tex);
    return tex;
  }

  private trackQuerySet(qs: GPUQuerySet): GPUQuerySet {
    this.liveQuerySets.add(qs);
    return qs;
  }

  private destroyTex(tex: GPUTexture | null): void {
    if (!tex) return;
    this.liveTextures.delete(tex);
    tex.destroy();
  }

  private ensureTargets(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.rtWidth === w && this.rtHeight === h && this.colorTex && this.depthR32Tex && this.hwDepthTex) {
      return;
    }
    this.destroyTex(this.colorTex);
    this.destroyTex(this.depthR32Tex);
    this.destroyTex(this.hwDepthTex);
    this.rtWidth = w;
    this.rtHeight = h;

    this.colorTex = this.trackTex(
      this.device.createTexture({
        label: "cbt-offscreen-color",
        size: [w, h, 1],
        format: "rgba16float",
        usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING,
      }),
    );
    this.colorView = this.colorTex.createView();

    this.depthR32Tex = this.trackTex(
      this.device.createTexture({
        label: "cbt-offscreen-depth-r32",
        size: [w, h, 1],
        format: "r32float",
        usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING,
      }),
    );
    this.depthR32View = this.depthR32Tex.createView();

    this.hwDepthTex = this.trackTex(
      this.device.createTexture({
        label: "cbt-hw-depth",
        size: [w, h, 1],
        format: "depth32float",
        usage: GPU_TEX.RENDER_ATTACHMENT,
      }),
    );
    this.hwDepthView = this.hwDepthTex.createView();

    this.hizMip0BG = this.device.createBindGroup({
      layout: this.hizBGL,
      entries: [
        { binding: 0, resource: this.depthR32View },
        { binding: 1, resource: this.hizWriteViews[0] },
      ],
    });
    this.depthFoldBG = this.device.createBindGroup({
      layout: this.depthFoldBGL,
      entries: [
        { binding: 0, resource: { buffer: this.foldUniformBuf } },
        { binding: 1, resource: this.depthR32View },
      ],
    });
    this.hasPrevHiZ = false;
  }

  private syncExternalBindGroups(tex: CbtExternalTextures): void {
    const c = this.cachedTexKey;
    if (
      this.renderBG0 &&
      this.renderBG1 &&
      this.updateSplitBG &&
      this.updateMergeBG &&
      this.shadowBG &&
      c.heightTex === tex.heightTex &&
      c.edaphicTex === tex.edaphicTex &&
      c.canopyTex === tex.canopyTex &&
      c.noiseTex === tex.noiseTex &&
      c.rockAlbedoArray === tex.rockAlbedoArray &&
      c.rockNormalArray === tex.rockNormalArray &&
      c.floorAlbedoArray === tex.floorAlbedoArray &&
      c.floorNormalArray === tex.floorNormalArray &&
      c.shadowTex === tex.shadowTex &&
      c.cascadeDepthTex === tex.cascadeDepthTex &&
      c.skyLut === tex.skyLut &&
      c.grassTintTex === tex.grassTintTex &&
      c.vsmStateBuf === (tex.vsmStateBuf ?? null)
    ) {
      return;
    }
    this.cachedTexKey = { ...tex, vsmStateBuf: tex.vsmStateBuf ?? null };

    const hView = tex.heightTex?.createView() ?? this.ph2dView;
    const edView = tex.edaphicTex?.createView() ?? this.ph2dView;
    const canView = tex.canopyTex?.createView() ?? this.ph2dView;
    const noiseView = tex.noiseTex?.createView() ?? this.ph2dView;
    const rockAlbView = tex.rockAlbedoArray?.createView({ dimension: "2d-array" }) ?? this.phRockArrView;
    const rockNrmView = tex.rockNormalArray?.createView({ dimension: "2d-array" }) ?? this.phRockArrView;
    const floorAlbView = tex.floorAlbedoArray?.createView({ dimension: "2d-array" }) ?? this.phFloorArrView;
    const floorNrmView = tex.floorNormalArray?.createView({ dimension: "2d-array" }) ?? this.phFloorArrView;
    const shadowView = tex.shadowTex?.createView() ?? this.ph2dView;
    const cascadeView = tex.cascadeDepthTex?.createView() ?? this.phDepthView;
    const skyView = tex.skyLut?.createView() ?? this.ph2dView;
    const grassView = tex.grassTintTex?.createView() ?? this.ph2dView;

    const updateLayout = this.updateBGL;
    this.updateSplitBG = this.device.createBindGroup({
      layout: updateLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: 0, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.cbtHeapBuf } },
        { binding: 2, resource: { buffer: this.deformGridBuf } },
        { binding: 3, resource: hView },
        { binding: 4, resource: this.hizAllView },
        { binding: 5, resource: this.linClamp },
      ],
    });
    this.updateMergeBG = this.device.createBindGroup({
      layout: updateLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: UNIFORM_STRIDE_BYTES, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.cbtHeapBuf } },
        { binding: 2, resource: { buffer: this.deformGridBuf } },
        { binding: 3, resource: hView },
        { binding: 4, resource: this.hizAllView },
        { binding: 5, resource: this.linClamp },
      ],
    });

    this.renderBG0 = this.device.createBindGroup({
      layout: this.renderBGL0,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: 0, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.cbtHeapBuf } },
        { binding: 2, resource: { buffer: this.deformGridBuf } },
        { binding: 3, resource: hView },
        { binding: 4, resource: edView },
        { binding: 5, resource: canView },
        { binding: 6, resource: noiseView },
        { binding: 7, resource: rockNrmView },
        { binding: 8, resource: floorNrmView },
        { binding: 9, resource: this.linClamp },
        { binding: 10, resource: this.linRepeat },
      ],
    });
    this.renderBG1 = this.device.createBindGroup({
      layout: this.renderBGL1,
      entries: [
        { binding: 0, resource: rockAlbView },
        { binding: 1, resource: floorAlbView },
        { binding: 2, resource: shadowView },
        { binding: 3, resource: cascadeView },
        { binding: 4, resource: skyView },
        { binding: 5, resource: grassView },
        { binding: 6, resource: { buffer: tex.vsmStateBuf ?? this.phVsmStateBuf } },
      ],
    });
    this.shadowBG = this.device.createBindGroup({
      layout: this.shadowBGL,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf, offset: 0, size: UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.cbtHeapBuf } },
        { binding: 2, resource: { buffer: this.deformGridBuf } },
        { binding: 3, resource: hView },
        { binding: 4, resource: edView },
        { binding: 5, resource: canView },
        { binding: 6, resource: noiseView },
        { binding: 7, resource: rockNrmView },
        { binding: 8, resource: floorNrmView },
        { binding: 9, resource: this.linClamp },
        { binding: 10, resource: this.linRepeat },
      ],
    });
  }

  enqueueStamp(stamp: CalibratedDeformStamp): void {
    if (this.pendingStamps.length >= DEFORM_MAX_STAMPS_PER_FRAME) {
      this.pendingStamps.shift();
    }
    this.pendingStamps.push(stamp);
    this.hasActiveDeformations = true;
    this.settledFrames = 0;
  }

  requestClearDeformations(): void {
    this.pendingStamps.length = 0;
    this.pendingClearDeform = true;
    this.hasActiveDeformations = false;
    this.settledFrames = 0;
  }

  getStats(): CbtFrameStats {
    return { ...this.stats };
  }

  getGpuResourceCounts(): CbtGpuResourceCounts {
    return {
      buffers: this.liveBuffers.size,
      textures: this.liveTextures.size,
      querySets: this.liveQuerySets.size,
    };
  }

  private getShadowPipeline(depthFormat: GPUTextureFormat, reversedDepth: boolean): GPURenderPipeline {
    const key = `${depthFormat}:${reversedDepth ? "rev" : "std"}`;
    let p = this.shadowPipelines.get(key);
    if (!p) {
      p = this.device.createRenderPipeline({
        label: `cbt-shadow-${key}`,
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.shadowBGL] }),
        vertex: { module: this.shadowModule, entryPoint: "vsShadow" },
        primitive: { topology: "triangle-list", frontFace: "ccw", cullMode: "none" },
        depthStencil: {
          format: depthFormat,
          depthWriteEnabled: true,
          depthCompare: reversedDepth ? "greater-equal" : "less-equal",
          depthBias: reversedDepth ? -2 : 2,
          depthBiasSlopeScale: reversedDepth ? -1.5 : 1.5,
        },
      });
      this.shadowPipelines.set(key, p);
    }
    return p;
  }

  private getDepthFoldPipeline(depthFormat: GPUTextureFormat, reversedDepth: boolean): GPURenderPipeline {
    const key = `${depthFormat}:${reversedDepth ? "rev" : "std"}`;
    let p = this.depthFoldPipelines.get(key);
    if (!p) {
      p = this.device.createRenderPipeline({
        label: `cbt-depth-fold-${key}`,
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.depthFoldBGL] }),
        vertex: { module: this.depthFoldModule, entryPoint: "vsFold" },
        fragment: { module: this.depthFoldModule, entryPoint: "fsFold", targets: [] },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: {
          format: depthFormat,
          depthWriteEnabled: true,
          depthCompare: reversedDepth ? "greater-equal" : "less-equal",
        },
      });
      this.depthFoldPipelines.set(key, p);
    }
    return p;
  }

  /**
   * Run CBT deformation update, split/merge, sum-reduction, and single `drawIndirect` offscreen render.
   */
  renderFrame(params: {
    camera: THREE.PerspectiveCamera;
    width: number;
    height: number;
    grid: SubstrateGrid;
    canopyBounds: { x0: number; z0: number; width: number; depth: number };
    shadowBounds: { x0: number; z0: number; width: number; depth: number };
    grassMapBounds: { x0: number; z0: number; width: number; depth: number };
    cascadeViewProj: ArrayLike<number>;
    cascadeResolution: number;
    cascadeEnabled: boolean;
    cascadeReversedDepth: boolean;
    recipeFlags: readonly [number, number, number, number];
    bedrockLayer: number;
    rockScanOn: boolean;
    floorScanOn: boolean;
    hasGrassTex: boolean;
    vsm?: {
      enabled: boolean;
      basisU: readonly [number, number, number];
      basisV: readonly [number, number, number];
      depthX: number;
      depthY: number;
      canopyTransmittance: boolean;
      debugMode: number;
      origins: readonly THREE.Vector4[];
    };
    env: CbtTerrainEnv;
    detail: BiomeCbtDetail;
    textures: CbtExternalTextures;
  }): { colorTex: GPUTexture; depthTex: GPUTexture; width: number; height: number; patchCx: number; patchCz: number; patchHalf: number } | null {
    if (this.disposed) return null;
    const { camera, width, height, grid, env, detail, textures } = params;
    this.ensureTargets(width, height);
    this.syncExternalBindGroups(textures);
    if (!this.colorTex || !this.depthR32Tex || !this.colorView || !this.depthR32View || !this.hwDepthView) {
      return null;
    }
    if (!this.updateSplitBG || !this.updateMergeBG || !this.renderBG0 || !this.renderBG1) {
      return null;
    }

    // Choose power-of-two patch size in grid.cell units (64 m on 120..320 m grids; optional 128 for large arenas).
    const maxCells = Math.floor(Math.min(grid.width, grid.depth) / grid.cell) - 2;
    let patchCells = detail.patchCells !== undefined && detail.patchCells >= 96 ? 128 : 64;
    while (patchCells > maxCells && patchCells > 16) patchCells >>= 1;
    const patchSize = patchCells * grid.cell;
    const patchHalf = patchSize * 0.5;
    const minBoundaryDepth = Math.min(detail.maxDepth, 2 * Math.round(Math.log2(patchCells)) + 1);

    // Snap patch center to 8 * grid.cell increments inside substrate bounds.
    const camPos = this._camPos;
    const camQuat = this._camQuat;
    camera.getWorldPosition(camPos);
    camera.getWorldQuaternion(camQuat);
    const snapStep = Math.max(grid.cell, Math.min(8 * grid.cell, patchSize * 0.125));
    const minCx = grid.x0 + patchHalf;
    const maxCx = grid.x0 + grid.width - patchHalf;
    const minCz = grid.z0 + patchHalf;
    const maxCz = grid.z0 + grid.depth - patchHalf;
    const snappedCx = Math.max(minCx, Math.min(maxCx, grid.x0 + Math.round((camPos.x - grid.x0) / snapStep) * snapStep));
    const snappedCz = Math.max(minCz, Math.min(maxCz, grid.z0 + Math.round((camPos.z - grid.z0) / snapStep) * snapStep));
    const nextOriginX = snappedCx - patchHalf;
    const nextOriginZ = snappedCz - patchHalf;

    const patchShifted =
      !this.cbtInitialized ||
      Math.abs(nextOriginX - this.patchOriginX) > 1e-3 ||
      Math.abs(nextOriginZ - this.patchOriginZ) > 1e-3 ||
      Math.abs(patchSize - this.patchSize) > 1e-3;

    const wasInitialized = this.cbtInitialized;

    if (patchShifted) {
      this.patchOriginX = nextOriginX;
      this.patchOriginZ = nextOriginZ;
      this.patchSize = patchSize;
    }

    // Sliding DeformationClipmap window (4 cm cells, 32 m x 32 m centered on camera).
    const deformPlan = this.planDeformationUpdate(camPos.x, camPos.z);

    const posSq =
      (camPos.x - this.lastCamX) * (camPos.x - this.lastCamX) +
      (camPos.y - this.lastCamY) * (camPos.y - this.lastCamY) +
      (camPos.z - this.lastCamZ) * (camPos.z - this.lastCamZ);
    const quatDot = Math.abs(
      camQuat.x * this.lastCamQx +
        camQuat.y * this.lastCamQy +
        camQuat.z * this.lastCamQz +
        camQuat.w * this.lastCamQw,
    );
    const camMoved = posSq > 1e-6 || 1 - quatDot > 1e-6;
    const settingsChanged =
      Math.abs(detail.targetEdgePx - this.lastTargetEdgePx) > 1e-3 ||
      detail.maxDepth !== this.lastMaxDepth ||
      detail.enableHiZ !== this.lastEnableHiZ;
    const deformChanged = deformPlan.needDeformClear || deformPlan.stampCount > 0;

    if (patchShifted || camMoved || settingsChanged || deformChanged) {
      this.settledFrames = 0;
    } else if (!detail.freezeSubdivision) {
      this.settledFrames++;
    }
    this.lastCamX = camPos.x;
    this.lastCamY = camPos.y;
    this.lastCamZ = camPos.z;
    this.lastCamQx = camQuat.x;
    this.lastCamQy = camQuat.y;
    this.lastCamQz = camQuat.z;
    this.lastCamQw = camQuat.w;
    this.lastTargetEdgePx = detail.targetEdgePx;
    this.lastMaxDepth = detail.maxDepth;
    this.lastEnableHiZ = detail.enableHiZ;
    this.frameCounter++;

    // Build WebGPU reversed-Z ViewProj matrix (handles both WebGL [-1, 1] and WebGPU [0, 1] projections).
    const rawP = camera.projectionMatrix.elements;
    const pRev = this._pRev;
    for (let i = 0; i < 16; i++) pRev[i] = rawP[i];
    if (rawP[10] < 0) {
      const zScale = camera.coordinateSystem === THREE.WebGLCoordinateSystem ? 0.5 : 1.0;
      pRev[2] = (rawP[3] - rawP[2]) * zScale;
      pRev[6] = (rawP[7] - rawP[6]) * zScale;
      pRev[10] = (rawP[11] - rawP[10]) * zScale;
      pRev[14] = (rawP[15] - rawP[14]) * zScale;
    }
    const vm = camera.matrixWorldInverse.elements;
    const vp = this._vp;
    mulMat4(pRev, vm, vp);
    const proj11 = Math.abs(pRev[5]);
    const projScale =
      proj11 > 1e-6
        ? 0.5 * this.rtHeight * proj11
        : this.rtHeight / (2 * Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom ?? 1));

    // Populate Uniform Slice 0 (Split + Render + Shadow)
    const f = this.uniformF32;
    const u32 = this.uniformU32;
    const i32 = this.uniformI32;
    f.set(vp, 0); // 0..15 viewProj
    for (let i = 0; i < 16; i++) f[16 + i] = vm[i]; // 16..31 viewMat
    if (this.hasPrevHiZ) {
      f.set(this.prevViewMat, 32); // 32..47 prevViewMat
    } else {
      for (let i = 0; i < 16; i++) f[32 + i] = vm[i];
    }
    for (let i = 0; i < 16; i++) f[48 + i] = params.cascadeViewProj[i]; // 48..63 cascadeViewProj
    extractWebGpuFrustumPlanes(vp, f, 64); // 64..87 frustumPlanes
    f[88] = pRev[0];
    f[89] = pRev[5];
    f[90] = pRev[10];
    f[91] = pRev[14];
    f[92] = this.hasPrevHiZ ? this.prevProjParams[0] : pRev[0];
    f[93] = this.hasPrevHiZ ? this.prevProjParams[1] : pRev[5];
    f[94] = this.hasPrevHiZ ? this.prevProjParams[2] : pRev[10];
    f[95] = this.hasPrevHiZ ? this.prevProjParams[3] : pRev[14];
    f[96] = camPos.x;
    f[97] = camPos.y;
    f[98] = camPos.z;
    f[99] = Math.max(0.02, camera.near);
    f[100] = this.rtWidth;
    f[101] = this.rtHeight;
    f[102] = projScale;
    f[103] = detail.targetEdgePx;
    f[104] = this.patchOriginX;
    f[105] = this.patchOriginZ;
    f[106] = this.patchSize;
    f[107] = Math.min(4.0, this.patchSize * 0.125); // smooth 4 m displacement fade-out at handoff
    f[108] = grid.x0;
    f[109] = grid.z0;
    f[110] = grid.cell;
    f[111] = 1 / Math.max(1e-4, grid.cell);
    f[112] = grid.nx;
    f[113] = grid.nz;
    f[114] = 1 / Math.max(1e-4, grid.width);
    f[115] = 1 / Math.max(1e-4, grid.depth);
    f[116] = params.canopyBounds.x0;
    f[117] = params.canopyBounds.z0;
    f[118] = 1 / Math.max(1e-4, params.canopyBounds.width);
    f[119] = 1 / Math.max(1e-4, params.canopyBounds.depth);
    i32[120] = this.deformOriginX;
    i32[121] = this.deformOriginZ;
    i32[122] = deformPlan.prevOriginX;
    i32[123] = deformPlan.prevOriginZ;
    f[124] = DEFORM_CELL_M;
    f[125] = 1 / DEFORM_CELL_M;
    f[126] = env.timeS;
    f[127] = 0.004; // snowRecoveryRate

    const baseFlags =
      (detail.enableHiZ ? 2 : 0) |
      (this.hasPrevHiZ ? 4 : 0) |
      (detail.freezeSubdivision ? 8 : 0) |
      16 |
      (params.cascadeReversedDepth ? 32 : 0) |
      (this.hasActiveDeformations ? 64 : 0) |
      (deformPlan.fullClear ? 128 : 0);

    u32[128] = Math.max(6, Math.min(CBT_MAX_DEPTH_ALLOC, detail.maxDepth));
    u32[129] = minBoundaryDepth;
    u32[130] = baseFlags; // Slice 0: Split (FLAG_UPDATE_MERGE = 0)
    u32[131] = DEBUG_MODE_ID[detail.debugMode];
    u32[132] = HIZ_W;
    u32[133] = HIZ_H;
    u32[134] = HIZ_MIPS;
    u32[135] = deformPlan.stampCount;

    f[136] = env.sunDir[0];
    f[137] = env.sunDir[1];
    f[138] = env.sunDir[2];
    f[139] = env.sunIntensity;
    f[140] = env.sunTint[0];
    f[141] = env.sunTint[1];
    f[142] = env.sunTint[2];
    f[143] = env.wetness;
    f[144] = env.shadeTint[0];
    f[145] = env.shadeTint[1];
    f[146] = env.shadeTint[2];
    f[147] = env.snow;
    f[148] = env.autumnTurn;
    f[149] = env.foliageRetention;
    f[150] = detail.displacementScale;
    f[151] = env.waterLevel;
    f[152] = params.recipeFlags[0];
    f[153] = params.recipeFlags[1];
    f[154] = params.recipeFlags[2];
    f[155] = params.recipeFlags[3];
    f[156] = params.rockScanOn ? 1 : 0;
    f[157] = params.floorScanOn ? 1 : 0;
    f[158] = params.bedrockLayer;
    f[159] = env.windHeadingRad;
    f[160] = env.cloudOffX;
    f[161] = env.cloudOffZ;
    f[162] = env.cloudCover;
    f[163] = params.cascadeEnabled ? 1 : 0;
    f[164] = params.shadowBounds.x0;
    f[165] = params.shadowBounds.z0;
    f[166] = 1 / Math.max(1e-4, params.shadowBounds.width);
    f[167] = 1 / Math.max(1e-4, params.shadowBounds.depth);
    f[168] = params.cascadeResolution;
    f[169] = 48.0;
    f[170] = params.cascadeReversedDepth ? 1 : 0;
    f[171] = 0.00065;
    f[172] = env.betaExt[0];
    f[173] = env.betaExt[1];
    f[174] = env.betaExt[2];
    f[175] = env.mieAnisotropy;
    f[176] = env.hazeScaleHeight;
    f[177] = env.groundElevation;
    f[178] = env.aerialStrength;
    f[179] = textures.skyLut ? 1 : 0;
    f[180] = params.grassMapBounds.x0;
    f[181] = params.grassMapBounds.z0;
    f[182] = 1 / Math.max(1e-4, params.grassMapBounds.width);
    f[183] = 1 / Math.max(1e-4, params.grassMapBounds.depth);
    f[184] = env.windDirX;
    f[185] = env.windDirZ;
    f[186] = env.windSpeed;
    f[187] = params.hasGrassTex ? 1 : 0;
    i32[188] = deformPlan.hasValidStampBox ? deformPlan.unionMinCx : 0;
    i32[189] = deformPlan.hasValidStampBox ? deformPlan.unionMinCz : 0;
    i32[190] = deformPlan.hasValidStampBox ? deformPlan.unionMaxCx : -1;
    i32[191] = deformPlan.hasValidStampBox ? deformPlan.unionMaxCz : -1;
    const vsmP = params.vsm;
    if (vsmP && vsmP.enabled) {
      f[192] = vsmP.basisU[0];
      f[193] = vsmP.basisU[1];
      f[194] = vsmP.basisU[2];
      f[195] = vsmP.depthX;
      f[196] = vsmP.basisV[0];
      f[197] = vsmP.basisV[1];
      f[198] = vsmP.basisV[2];
      f[199] = vsmP.depthY;
      f[200] = 1;
      f[201] = vsmP.canopyTransmittance ? 1 : 0;
      f[202] = vsmP.debugMode;
      f[203] = 0;
      for (let c = 0; c < 5; c++) {
        const o = vsmP.origins[c];
        f[204 + c * 4 + 0] = o ? o.x : 0;
        f[204 + c * 4 + 1] = o ? o.y : 0;
        f[204 + c * 4 + 2] = o ? o.z : 1;
        f[204 + c * 4 + 3] = o ? o.w : 1;
      }
    } else {
      f.fill(0, 192, 224);
    }

    // Copy Slice 0 -> Slice 1 and set FLAG_UPDATE_MERGE = 1 on Slice 1.
    const slice1WordOff = UNIFORM_STRIDE_BYTES / 4;
    for (let k = 0; k < UNIFORM_SLICE_BYTES / 4; k++) {
      u32[slice1WordOff + k] = u32[k];
    }
    u32[slice1WordOff + 130] = (baseFlags & ~128) | 1; // FLAG_UPDATE_MERGE

    const useTierA = this.hasSubgroups && !detail.forceTierB && Boolean(this.reduceLeafTierAPipeline && this.reduceTopTierAPipeline);
    const reduceLeafPipe = useTierA ? this.reduceLeafTierAPipeline! : this.reduceLeafTierBPipeline;
    const reduceTopPipe = useTierA ? this.reduceTopTierAPipeline! : this.reduceTopTierBPipeline;

    const enc = this.device.createCommandEncoder({ label: "cbt-terrain-frame" });

    // 1. DeformationClipmap disjoint scroll clear / reset + race-free sequential stamp application over union box.
    this.device.queue.writeBuffer(this.uniformBuf, 0, this.uniformData);
    this.encodeDeformationPasses(enc, deformPlan);

    const ts = this.hasTimestamps && this.tsQuerySet && !this.tsReadPending ? this.tsQuerySet : null;

    // 2. Initialize CBT heap on frame 0 (full warm-up) or patch recenter (amortized across subsequent frames).
    const totalWarmupIters = Math.min(16, Math.max(4, detail.maxDepth - 6));
    if (patchShifted) {
      const pInit = enc.beginComputePass({ label: "cbt-init" });
      pInit.setPipeline(this.initPipeline);
      pInit.setBindGroup(0, this.initBG);
      pInit.dispatchWorkgroups(CBT_WORD_COUNT / 256, 1, 1);
      pInit.end();

      const pRed0 = enc.beginComputePass({ label: "cbt-init-reduce" });
      pRed0.setPipeline(reduceLeafPipe);
      pRed0.setBindGroup(0, this.reduceLeafBG);
      pRed0.dispatchWorkgroups(1024, 1, 1);
      pRed0.setPipeline(reduceTopPipe);
      pRed0.setBindGroup(0, this.reduceTopBG);
      pRed0.dispatchWorkgroups(1, 1, 1);
      pRed0.end();

      const immediateIters = !wasInitialized
        ? totalWarmupIters
        : Math.min(totalWarmupIters, Math.max(4, minBoundaryDepth - 6));
      for (let w = 0; w < immediateIters; w++) {
        const pW = enc.beginComputePass({ label: `cbt-warmup-${w}` });
        pW.setPipeline(this.updatePipeline);
        pW.setBindGroup(0, this.updateSplitBG);
        pW.dispatchWorkgroupsIndirect(this.indirectBuf, 16);
        pW.setPipeline(reduceLeafPipe);
        pW.setBindGroup(0, this.reduceLeafBG);
        pW.dispatchWorkgroups(1024, 1, 1);
        pW.setPipeline(reduceTopPipe);
        pW.setBindGroup(0, this.reduceTopBG);
        pW.dispatchWorkgroups(1, 1, 1);
        pW.end();
      }
      this.cbtInitialized = true;
      this.recenterWarmupRemaining = Math.max(0, totalWarmupIters - immediateIters);
    }

    if (detail.freezeSubdivision) {
      this.recenterWarmupRemaining = 0;
    } else if (this.recenterWarmupRemaining > 0) {
      this.settledFrames = 0;
    }

    // 3. Steady-state alternating Split / Merge (or amortized recenter refinement, max 2 passes/frame); skip when static >= 20 frames.
    const skipSubdiv = Boolean(detail.freezeSubdivision) || (this.settledFrames >= 20 && this.recenterWarmupRemaining === 0);
    const warmupBurst = !patchShifted && !skipSubdiv && this.recenterWarmupRemaining > 0 ? Math.min(2, this.recenterWarmupRemaining) : 0;
    if (warmupBurst > 0) {
      this.recenterWarmupRemaining -= warmupBurst;
    }
    const runSplit = !skipSubdiv && warmupBurst === 0 && (patchShifted || (this.frameCounter & 1) === 0);
    const runMerge = !skipSubdiv && warmupBurst === 0 && !patchShifted && (this.frameCounter & 1) === 1;
    if (ts) {
      this.pendingTsMeta = {
        ranSplit: runSplit || warmupBurst > 0,
        ranReduce1: runSplit || warmupBurst > 0,
        ranMerge: runMerge,
        ranReduce2: runMerge,
      };
    }

    if (warmupBurst > 0) {
      for (let w = 0; w < warmupBurst; w++) {
        const isLast = w === warmupBurst - 1;
        const pSplitW = enc.beginComputePass({
          label: `cbt-recenter-split-${w}`,
          ...(isLast && ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {}),
        });
        pSplitW.setPipeline(this.updatePipeline);
        pSplitW.setBindGroup(0, this.updateSplitBG);
        pSplitW.dispatchWorkgroupsIndirect(this.indirectBuf, 16);
        pSplitW.end();

        const pReduceW = enc.beginComputePass({
          label: `cbt-recenter-reduce-${w}`,
          ...(isLast && ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } } : {}),
        });
        pReduceW.setPipeline(reduceLeafPipe);
        pReduceW.setBindGroup(0, this.reduceLeafBG);
        pReduceW.dispatchWorkgroups(1024, 1, 1);
        pReduceW.setPipeline(reduceTopPipe);
        pReduceW.setBindGroup(0, this.reduceTopBG);
        pReduceW.dispatchWorkgroups(1, 1, 1);
        pReduceW.end();
      }
    }

    if (runSplit) {
      const pSplit = enc.beginComputePass({
        label: "cbt-split",
        ...(ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {}),
      });
      pSplit.setPipeline(this.updatePipeline);
      pSplit.setBindGroup(0, this.updateSplitBG);
      pSplit.dispatchWorkgroupsIndirect(this.indirectBuf, 16);
      pSplit.end();

      const pReduce1 = enc.beginComputePass({
        label: "cbt-reduce-1",
        ...(ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } } : {}),
      });
      pReduce1.setPipeline(reduceLeafPipe);
      pReduce1.setBindGroup(0, this.reduceLeafBG);
      pReduce1.dispatchWorkgroups(1024, 1, 1);
      pReduce1.setPipeline(reduceTopPipe);
      pReduce1.setBindGroup(0, this.reduceTopBG);
      pReduce1.dispatchWorkgroups(1, 1, 1);
      pReduce1.end();
    }

    if (runMerge) {
      const pMerge = enc.beginComputePass({
        label: "cbt-merge",
        ...(ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 4, endOfPassWriteIndex: 5 } } : {}),
      });
      pMerge.setPipeline(this.updatePipeline);
      pMerge.setBindGroup(0, this.updateMergeBG);
      pMerge.dispatchWorkgroupsIndirect(this.indirectBuf, 16);
      pMerge.end();

      const pReduce2 = enc.beginComputePass({
        label: "cbt-reduce-2",
        ...(ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 6, endOfPassWriteIndex: 7 } } : {}),
      });
      pReduce2.setPipeline(reduceLeafPipe);
      pReduce2.setBindGroup(0, this.reduceLeafBG);
      pReduce2.dispatchWorkgroups(1024, 1, 1);
      pReduce2.setPipeline(reduceTopPipe);
      pReduce2.setBindGroup(0, this.reduceTopBG);
      pReduce2.dispatchWorkgroups(1, 1, 1);
      pReduce2.end();
    }

    // 4. Single `drawIndirect` Hardware Rasterization Render Pass (timed via GPUQuerySet!)
    const rPass = enc.beginRenderPass({
      label: "cbt-render",
      colorAttachments: [
        {
          view: this.colorView,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
        {
          view: this.depthR32View,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: this.hwDepthView,
        depthClearValue: 0.0, // Reversed-Z far = 0.0
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
      ...(ts ? { timestampWrites: { querySet: ts, beginningOfPassWriteIndex: 8, endOfPassWriteIndex: 9 } } : {}),
    });
    rPass.setPipeline(this.renderPipeline);
    rPass.setBindGroup(0, this.renderBG0);
    rPass.setBindGroup(1, this.renderBG1);
    rPass.drawIndirect(this.indirectBuf, 0);
    rPass.end();

    // 5. Build next-frame compact reversed-Z Hi-Z pyramid from `depthR32Tex` for CBT occlusion pruning (skip when static).
    if (detail.enableHiZ && this.hizMip0BG && (!skipSubdiv || !this.hasPrevHiZ)) {
      const pHiz = enc.beginComputePass({ label: "cbt-hiz-build" });
      pHiz.setPipeline(this.hizMip0Pipeline);
      pHiz.setBindGroup(0, this.hizMip0BG);
      pHiz.dispatchWorkgroups(Math.ceil(HIZ_W / 8), Math.ceil(HIZ_H / 8), 1);
      pHiz.setPipeline(this.hizDownPipeline);
      let mw = HIZ_W;
      let mh = HIZ_H;
      for (let m = 1; m < HIZ_MIPS; m++) {
        mw = Math.max(1, mw >> 1);
        mh = Math.max(1, mh >> 1);
        pHiz.setBindGroup(0, this.hizDownBGs[m - 1]);
        pHiz.dispatchWorkgroups(Math.ceil(mw / 8), Math.ceil(mh / 8), 1);
      }
      pHiz.end();
      this.hasPrevHiZ = true;
      for (let i = 0; i < 16; i++) this.prevViewMat[i] = vm[i];
      this.prevProjParams = [pRev[0], pRev[5], pRev[10], pRev[14]];
    }

    // 6. Async non-stalling stats & timestamp readbacks.
    let copiedStats = false;
    if (!this.statsReadPending) {
      enc.copyBufferToBuffer(this.indirectBuf, 0, this.statsReadbackBuf, 0, CBT_INDIRECT_BYTES);
      copiedStats = true;
    }
    let copiedTs = false;
    if (ts && this.tsResolveBuf && this.tsReadbackBuf) {
      enc.resolveQuerySet(ts, 0, TIMESTAMP_COUNT, this.tsResolveBuf, 0);
      enc.copyBufferToBuffer(this.tsResolveBuf, 0, this.tsReadbackBuf, 0, TIMESTAMP_COUNT * 8);
      copiedTs = true;
    }

    this.device.queue.submit([enc.finish()]);
    this.hasRenderedMain = true;

    // Update immediate metadata
    this.stats.patchOriginX = this.patchOriginX;
    this.stats.patchOriginZ = this.patchOriginZ;
    this.stats.patchSize = this.patchSize;
    this.stats.deformOriginX = this.deformOriginX;
    this.stats.deformOriginZ = this.deformOriginZ;
    this.stats.tier = useTierA ? "A" : "B";
    this.stats.maxDepth = detail.maxDepth;
    this.stats.targetEdgePx = detail.targetEdgePx;
    this.stats.debugMode = detail.debugMode;

    if (copiedStats) {
      this.statsReadPending = true;
      const buf = this.statsReadbackBuf;
      void buf
        .mapAsync(GPU_MAP_READ)
        .then(() => {
          if (this.disposed) {
            try {
              buf.unmap();
            } catch {
              // ignore
            }
            return;
          }
          const view = new Uint32Array(buf.getMappedRange().slice(0));
          buf.unmap();
          this.stats.activeLeafCount = view[7] ?? 0;
          this.statsReadPending = false;
        })
        .catch(() => {
          this.statsReadPending = false;
        });
    }

    if (copiedTs && this.tsReadbackBuf) {
      this.tsReadPending = true;
      const buf = this.tsReadbackBuf;
      const meta = { ...this.pendingTsMeta };
      void buf
        .mapAsync(GPU_MAP_READ)
        .then(() => {
          if (this.disposed) {
            try {
              buf.unmap();
            } catch {
              // ignore
            }
            return;
          }
          const raw = new BigUint64Array(buf.getMappedRange().slice(0));
          buf.unmap();
          const dtMs = (a: bigint, b: bigint) => (b >= a ? Number(b - a) * 1e-6 : 0);
          const splitMs = meta.ranSplit ? dtMs(raw[0], raw[1]) : 0;
          const reduce1Ms = meta.ranReduce1 ? dtMs(raw[2], raw[3]) : 0;
          const mergeMs = meta.ranMerge ? dtMs(raw[4], raw[5]) : 0;
          const reduce2Ms = meta.ranReduce2 ? dtMs(raw[6], raw[7]) : 0;
          const renderMs = dtMs(raw[8], raw[9]);
          this.stats.cbtSplitMergeMs = splitMs + mergeMs;
          this.stats.cbtReduceMs = reduce1Ms + reduce2Ms;
          this.stats.cbtRenderMs = renderMs;
          this.stats.totalGpuMs = this.stats.cbtSplitMergeMs + this.stats.cbtReduceMs + this.stats.cbtRenderMs;
          this.tsReadPending = false;
        })
        .catch(() => {
          this.tsReadPending = false;
        });
    }

    return {
      colorTex: this.colorTex,
      depthTex: this.depthR32Tex,
      width: this.rtWidth,
      height: this.rtHeight,
      patchCx: this.patchOriginX + patchHalf,
      patchCz: this.patchOriginZ + patchHalf,
      patchHalf,
    };
  }

  private planDeformationUpdate(focusX: number, focusZ: number): {
    prevOriginX: number;
    prevOriginZ: number;
    needDeformClear: boolean;
    forceClearAll: boolean;
    fullClear: boolean;
    clearCellCount: number;
    stampCount: number;
    hasValidStampBox: boolean;
    unionMinCx: number;
    unionMinCz: number;
    unionMaxCx: number;
    unionMaxCz: number;
  } {
    const nextDefOx = Math.floor(focusX / DEFORM_CELL_M) - (DEFORM_SIDE >> 1);
    const nextDefOz = Math.floor(focusZ / DEFORM_CELL_M) - (DEFORM_SIDE >> 1);
    const prevDefOx = this.deformOriginX;
    const prevDefOz = this.deformOriginZ;
    const dxDef = nextDefOx - prevDefOx;
    const dzDef = nextDefOz - prevDefOz;
    const forceClearAll = !this.deformInitialized || this.pendingClearDeform;
    const needDeformClear = forceClearAll || dxDef !== 0 || dzDef !== 0;
    const absDx = Math.abs(dxDef);
    const absDz = Math.abs(dzDef);
    const fullClear = forceClearAll || absDx >= DEFORM_SIDE || absDz >= DEFORM_SIDE;
    const clearCellCount = !needDeformClear
      ? 0
      : fullClear
        ? DEFORM_SIDE * DEFORM_SIDE
        : absDx * DEFORM_SIDE + absDz * (DEFORM_SIDE - absDx);

    this.deformOriginX = nextDefOx;
    this.deformOriginZ = nextDefOz;
    this.deformInitialized = true;
    this.pendingClearDeform = false;

    const stampCount = this.pendingStamps.length;
    let unionMinCx = 0x7fffffff;
    let unionMinCz = 0x7fffffff;
    let unionMaxCx = -0x7fffffff;
    let unionMaxCz = -0x7fffffff;
    let hasValidStampBox = false;
    if (stampCount > 0) {
      for (let s = 0; s < stampCount; s++) {
        const st = this.pendingStamps[s];
        const rOut = st.radius * RIM_U_OUT + DEFORM_CELL_M;
        const minCx = Math.max(this.deformOriginX, Math.floor((st.x - rOut) / DEFORM_CELL_M));
        const maxCx = Math.min(this.deformOriginX + DEFORM_SIDE - 1, Math.ceil((st.x + rOut) / DEFORM_CELL_M));
        const minCz = Math.max(this.deformOriginZ, Math.floor((st.z - rOut) / DEFORM_CELL_M));
        const maxCz = Math.min(this.deformOriginZ + DEFORM_SIDE - 1, Math.ceil((st.z + rOut) / DEFORM_CELL_M));
        if (minCx <= maxCx && minCz <= maxCz) {
          if (minCx < unionMinCx) unionMinCx = minCx;
          if (minCz < unionMinCz) unionMinCz = minCz;
          if (maxCx > unionMaxCx) unionMaxCx = maxCx;
          if (maxCz > unionMaxCz) unionMaxCz = maxCz;
          hasValidStampBox = true;
        }
        const o = s * 16;
        this.deformStampF32[o + 0] = st.x;
        this.deformStampF32[o + 1] = st.z;
        this.deformStampF32[o + 2] = st.radius;
        this.deformStampF32[o + 3] = st.depth;
        this.deformStampF32[o + 4] = st.dirX;
        this.deformStampF32[o + 5] = st.dirZ;
        this.deformStampF32[o + 6] = st.dirStrength;
        this.deformStampF32[o + 7] = st.rimScale;
        this.deformStampF32[o + 8] = st.angCoeff;
        this.deformStampF32[o + 9] = st.timeS;
        this.deformStampF32[o + 10] = st.compactionGain;
        this.deformStampF32[o + 11] = st.kindIndex;
        this.deformStampI32[o + 12] = minCx;
        this.deformStampI32[o + 13] = minCz;
        this.deformStampI32[o + 14] = maxCx;
        this.deformStampI32[o + 15] = maxCz;
      }
      this.device.queue.writeBuffer(this.deformStampBuf, 0, this.deformStampData, 0, stampCount * DEFORM_STAMP_STRIDE_BYTES);
      this.pendingStamps.length = 0;
    }

    return {
      prevOriginX: prevDefOx,
      prevOriginZ: prevDefOz,
      needDeformClear,
      forceClearAll,
      fullClear,
      clearCellCount,
      stampCount,
      hasValidStampBox,
      unionMinCx,
      unionMinCz,
      unionMaxCx,
      unionMaxCz,
    };
  }

  private encodeDeformationPasses(
    enc: GPUCommandEncoder,
    plan: ReturnType<CbtTerrainRenderer["planDeformationUpdate"]>,
  ): void {
    // Full clear sets all cells to 0 (cellKey=0 invalidates prior cells identically to DEFORM_CLEAR_WGSL).
    if (plan.forceClearAll || plan.fullClear) {
      enc.clearBuffer(this.deformGridBuf);
    } else if (plan.needDeformClear && plan.clearCellCount > 0) {
      const pClear = enc.beginComputePass({ label: "cbt-deform-clear" });
      pClear.setPipeline(this.deformClearPipeline);
      pClear.setBindGroup(0, this.deformClearBG);
      pClear.dispatchWorkgroups(Math.ceil(plan.clearCellCount / 256), 1, 1);
      pClear.end();
    }
    if (plan.stampCount > 0 && plan.hasValidStampBox) {
      const unionW = plan.unionMaxCx - plan.unionMinCx + 1;
      const unionH = plan.unionMaxCz - plan.unionMinCz + 1;
      const pStamp = enc.beginComputePass({ label: "cbt-deform-stamp" });
      pStamp.setPipeline(this.deformStampPipeline);
      pStamp.setBindGroup(0, this.deformStampBG);
      pStamp.dispatchWorkgroups(Math.ceil(unionW / 8), Math.ceil(unionH / 8), 1);
      pStamp.end();
    }
  }

  /**
   * Render displaced CBT micropolygon terrain into `BiomeShadows`'s near shadow cascade
   * so crater rims, cobbles, and bank scarps cast real shadows onto the terrain and props.
   * Flushes any pending deformation clears/stamps first so newly stamped craters shadow on frame 1.
   */
  renderShadowCascade(
    depthView: GPUTextureView,
    cascadeViewProj: ArrayLike<number>,
    reversedDepth: boolean,
    depthFormat: GPUTextureFormat = "depth32float",
    camera?: THREE.PerspectiveCamera,
    timeS?: number,
  ): void {
    if (this.disposed || !this.cbtInitialized || !this.hasRenderedMain || !this.shadowBG) {
      return;
    }
    const enc = this.device.createCommandEncoder({ label: "cbt-shadow-cascade" });
    const needPreFlush = Boolean(camera && (this.pendingClearDeform || this.pendingStamps.length > 0));
    if (needPreFlush && camera) {
      this.settledFrames = 0;
      const camPos = this._camPos;
      camera.getWorldPosition(camPos);
      const plan = this.planDeformationUpdate(camPos.x, camPos.z);
      const f = this.uniformF32;
      const u32 = this.uniformU32;
      const i32 = this.uniformI32;
      for (let i = 0; i < 16; i++) f[48 + i] = cascadeViewProj[i];
      i32[120] = this.deformOriginX;
      i32[121] = this.deformOriginZ;
      i32[122] = plan.prevOriginX;
      i32[123] = plan.prevOriginZ;
      if (timeS !== undefined) f[126] = timeS;
      const curFlags = u32[130] & ~(64 | 128);
      u32[130] = curFlags | (this.hasActiveDeformations ? 64 : 0) | (plan.fullClear ? 128 : 0);
      u32[135] = plan.stampCount;
      i32[188] = plan.hasValidStampBox ? plan.unionMinCx : 0;
      i32[189] = plan.hasValidStampBox ? plan.unionMinCz : 0;
      i32[190] = plan.hasValidStampBox ? plan.unionMaxCx : -1;
      i32[191] = plan.hasValidStampBox ? plan.unionMaxCz : -1;
      this.device.queue.writeBuffer(this.uniformBuf, 0, this.uniformData, 0, UNIFORM_SLICE_BYTES);
      this.encodeDeformationPasses(enc, plan);
    } else {
      // Update cascadeViewProj in uniform slice 0 (bytes 192..255) before shadow draw.
      const tmp = this._shadowCascadeVpTmp;
      for (let i = 0; i < 16; i++) tmp[i] = cascadeViewProj[i];
      this.device.queue.writeBuffer(this.uniformBuf, 192, tmp);
    }

    const pass = enc.beginRenderPass({
      label: "cbt-shadow-pass",
      colorAttachments: [],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "load",
        depthStoreOp: "store",
      },
    });
    pass.setPipeline(this.getShadowPipeline(depthFormat, reversedDepth));
    pass.setBindGroup(0, this.shadowBG);
    pass.drawIndirect(this.indirectBuf, 0);
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  /** Fold CBT terrain depth into `depthTex` (256x128) for tree Hi-Z occlusion. */
  foldDepthInto(
    dstDepthView: GPUTextureView,
    dstWidth: number,
    dstHeight: number,
    reversedDepth: boolean,
    depthFormat: GPUTextureFormat = "depth32float",
  ): void {
    if (this.disposed || !this.hasRenderedMain || !this.depthFoldBG) {
      return;
    }
    const fu = this._foldUniformU32;
    fu[0] = this.rtWidth;
    fu[1] = this.rtHeight;
    fu[2] = dstWidth;
    fu[3] = dstHeight;
    fu[4] = reversedDepth ? 1 : 0;
    fu[5] = 0;
    fu[6] = 0;
    fu[7] = 0;
    this.device.queue.writeBuffer(this.foldUniformBuf, 0, fu);
    const enc = this.device.createCommandEncoder({ label: "cbt-depth-fold" });
    const pass = enc.beginRenderPass({
      label: "cbt-depth-fold-pass",
      colorAttachments: [],
      depthStencilAttachment: {
        view: dstDepthView,
        depthLoadOp: "load",
        depthStoreOp: "store",
      },
    });
    pass.setPipeline(this.getDepthFoldPipeline(depthFormat, reversedDepth));
    pass.setBindGroup(0, this.depthFoldBG);
    pass.draw(3, 1, 0, 0);
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const buf of this.liveBuffers) {
      try {
        buf.destroy();
      } catch {
        // ignore
      }
    }
    this.liveBuffers.clear();
    for (const tex of this.liveTextures) {
      try {
        tex.destroy();
      } catch {
        // ignore
      }
    }
    this.liveTextures.clear();
    for (const qs of this.liveQuerySets) {
      try {
        qs.destroy();
      } catch {
        // ignore
      }
    }
    this.liveQuerySets.clear();
    this.colorTex = null;
    this.colorView = null;
    this.depthR32Tex = null;
    this.depthR32View = null;
    this.hwDepthTex = null;
    this.hwDepthView = null;
    this.hizReadViews.length = 0;
    this.hizWriteViews.length = 0;
    this.hizDownBGs.length = 0;
    this.hizMip0BG = null;
    this.depthFoldBG = null;
    this.updateSplitBG = null;
    this.updateMergeBG = null;
    this.renderBG0 = null;
    this.renderBG1 = null;
    this.shadowBG = null;
    this.cachedTexKey = {
      heightTex: null,
      edaphicTex: null,
      canopyTex: null,
      noiseTex: null,
      rockAlbedoArray: null,
      rockNormalArray: null,
      floorAlbedoArray: null,
      floorNormalArray: null,
      shadowTex: null,
      cascadeDepthTex: null,
      skyLut: null,
      grassTintTex: null,
      vsmStateBuf: null,
    };
    this.tsQuerySet = null;
    this.tsResolveBuf = null;
    this.tsReadbackBuf = null;
  }
}

// ---------------------------------------------------------------------------
// Three.js / `webgpu-biome` Bridge (`createBiomeCbtBridge`)
// ---------------------------------------------------------------------------

type BackendAccess = {
  device?: GPUDevice;
  get?: (obj: unknown) => { texture?: GPUTexture } | undefined;
};

const _drawSize = new THREE.Vector2();

function gpuTexOf(renderer: THREE.WebGPURenderer, tex: THREE.Texture | null | undefined, init = false): GPUTexture | null {
  if (!tex) return null;
  if (init) {
    (renderer as unknown as { initTexture?: (t: THREE.Texture) => void }).initTexture?.(tex);
  }
  const backend = renderer.backend as unknown as BackendAccess | undefined;
  return backend?.get?.(tex)?.texture ?? null;
}

export function buildGrassTintData(
  grassMap: { nx: number; nz: number; ids: Uint8Array },
  species: readonly GrassSpecies[],
): Uint8Array {
  const { nx, nz, ids } = grassMap;
  const out = new Uint8Array(nx * nz * 4);
  const tmpCol = new THREE.Color();
  const palette: [number, number, number][] = species.map((sp) => {
    tmpCol.set(sp.color);
    // Match `webgpu-grass` `standTone` + `soil` multiplier + seed-head tint for seamless handoff at 32 m.
    const own = sp.rootShade ?? 0.35;
    const height = sp.height ?? 0.25;
    const density = Math.min(1.5, Math.max(0.3, sp.density ?? 0.8));
    const leafArea = Math.min(6, height * 60 + 0.75) * density * (1.55 - own);
    const reaches = Math.exp((-leafArea * 0.5) / 0.65) * 0.62 + Math.exp(-leafArea * 0.5) * 0.38;
    const rootDark = own + (Math.min(1, Math.max(0.06, reaches)) - own) * 0.5;
    const under = rootDark + (1 - rootDark) * 0.50;
    const soil = sp.soil ?? [1, 1, 1];
    const seedAmt = (sp.seedHead ?? 0) * (sp.seedShare ?? 1) * 0.5;
    const seedTint = sp.seedTint ?? [1, 1, 1];
    const r = tmpCol.r * under * soil[0] * (1 + (seedTint[0] - 1) * seedAmt);
    const g = tmpCol.g * under * soil[1] * (1 + (seedTint[1] - 1) * seedAmt);
    const b = tmpCol.b * under * soil[2] * (1 + (seedTint[2] - 1) * seedAmt);
    const toSrgb = (c: number) => Math.round(Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2) * 255);
    return [toSrgb(r), toSrgb(g), toSrgb(b)];
  });

  const hasColor = new Uint8Array(nx * nz);
  for (let k = 0; k < nx * nz; k++) {
    const id = ids[k];
    const o = k * 4;
    if (id === NO_GRASS || id >= palette.length) {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
    } else {
      const rgb = palette[id];
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
      out[o + 3] = 255;
      hasColor[k] = 1;
    }
  }

  // Dilate grass RGB into adjacent `NO_GRASS` cells (keeping alpha=0) so bilinear filtering never darkens turf borders.
  const nextColor = new Uint8Array(hasColor);
  for (let pass = 0; pass < 2; pass++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const k = z * nx + x;
        if (hasColor[k]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        if (x > 0 && hasColor[k - 1]) {
          const n = (k - 1) * 4;
          sr += out[n]; sg += out[n + 1]; sb += out[n + 2]; cnt++;
        }
        if (x + 1 < nx && hasColor[k + 1]) {
          const n = (k + 1) * 4;
          sr += out[n]; sg += out[n + 1]; sb += out[n + 2]; cnt++;
        }
        if (z > 0 && hasColor[k - nx]) {
          const n = (k - nx) * 4;
          sr += out[n]; sg += out[n + 1]; sb += out[n + 2]; cnt++;
        }
        if (z + 1 < nz && hasColor[k + nx]) {
          const n = (k + nx) * 4;
          sr += out[n]; sg += out[n + 1]; sb += out[n + 2]; cnt++;
        }
        if (cnt > 0) {
          const o = k * 4;
          out[o] = Math.round(sr / cnt);
          out[o + 1] = Math.round(sg / cnt);
          out[o + 2] = Math.round(sb / cnt);
          nextColor[k] = 1;
        }
      }
    }
    hasColor.set(nextColor);
  }
  return out;
}

/**
 * Create the WebGPU bridge integrating `CbtTerrainRenderer` + `DeformationClipmap` into `webgpu-biome`.
 * Keeps `BiomeGround` at <= 16 textures by compositing CBT via a 2-texture `ExternalTexture` fullscreen quad.
 */
export function createBiomeCbtBridge(opts: BiomeCbtBridgeOptions): BiomeCbtBridge {
  const { grid, substrate, canopy, shadows, noiseTex, skyLut, grassSpecies } = opts;
  const useScans = opts.scans !== false;
  const bedrockLayer = opts.bedrockLayer ?? 0;
  const recipeFlags: [number, number, number, number] = [
    opts.recipeId === "mediterraneanKarst" ? 1 : 0,
    opts.recipeId === "palmLagoon" ? 1 : 0,
    opts.recipeId === "danishCoastalHeath" ? 1 : 0,
    opts.recipeId === "coastRedwood" ? 1 : 0,
  ];

  // Grass ground-tint texture for seamless visual continuity with `BiomeGround.mesh` at handoff radius.
  let currentGrassMap = opts.grassMap;
  const grassTintData = buildGrassTintData(currentGrassMap, grassSpecies);
  const grassTintTex = new THREE.DataTexture(
    grassTintData,
    currentGrassMap.nx,
    currentGrassMap.nz,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  grassTintTex.colorSpace = THREE.NoColorSpace;
  grassTintTex.minFilter = grassTintTex.magFilter = THREE.LinearFilter;
  grassTintTex.wrapS = grassTintTex.wrapT = THREE.ClampToEdgeWrapping;
  grassTintTex.generateMipmaps = false;
  grassTintTex.needsUpdate = true;

  // Placeholder 1x1 ExternalTexture inputs matching `rgba16float` color & `r32float` depth.
  const placeholderColor = new THREE.DataTexture(new Uint16Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderColor.minFilter = placeholderColor.magFilter = THREE.NearestFilter;
  placeholderColor.generateMipmaps = false;
  placeholderColor.needsUpdate = true;

  const placeholderDepth = new THREE.DataTexture(new Float32Array([0]), 1, 1, THREE.RedFormat, THREE.FloatType);
  placeholderDepth.minFilter = placeholderDepth.magFilter = THREE.NearestFilter;
  placeholderDepth.generateMipmaps = false;
  placeholderDepth.needsUpdate = true;

  const colorTexNode = texture(placeholderColor);
  const depthTexNode = texture(placeholderDepth);
  const uCbtSize = uniform(new THREE.Vector2(1, 1));
  const uReversedDepth = uniform(1);

  const compositeGeo = new THREE.BufferGeometry();
  compositeGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  compositeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const compositeMat = new THREE.MeshBasicNodeMaterial();
  compositeMat.side = THREE.DoubleSide;
  compositeMat.depthTest = true;
  compositeMat.depthWrite = true;
  compositeMat.toneMapped = true;
  compositeMat.vertexNode = vec4(positionLocal.xy, 0.0, 1.0);

  const pxNode = ivec2(clamp(floor(screenCoordinate.xy), vec2(0, 0), uCbtSize.sub(1)));
  const colSample = textureLoad(colorTexNode, pxNode, int(0));
  const revDepthSample = textureLoad(depthTexNode, pxNode, int(0)).r;
  compositeMat.colorNode = colSample.rgb;
  compositeMat.maskNode = colSample.a.greaterThanEqual(float(0.5)).and(revDepthSample.greaterThan(float(0.0)));
  compositeMat.depthNode = select(uReversedDepth.greaterThan(0.5), revDepthSample, float(1.0).sub(revDepthSample));

  const mesh = new THREE.Mesh(compositeGeo, compositeMat);
  mesh.name = "biome-cbt-terrain-composite";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.visible = false;

  let enabled = true;
  let disposed = false;
  let cbtRenderer: CbtTerrainRenderer | null = null;
  const queuedStampsBeforeGpu: CalibratedDeformStamp[] = [];
  let clearPendingBeforeGpu = false;
  let activeBounds = { cx: 0, cz: 0, half: 32, active: false };
  let shadowDirtyTicks = 0;
  let lastTimeS = 0;

  let rockScanHandle: { arrays: RockScanArrays; release(): void } | null = null;
  let floorScanHandle: { arrays: BiomeFloorScanArrays; release(): void } | null = null;
  let boundExtColorGpu: GPUTexture | null = null;
  let boundExtDepthGpu: GPUTexture | null = null;
  let extColorTex: THREE.ExternalTexture | null = null;
  let extDepthTex: THREE.ExternalTexture | null = null;
  let cachedCascGpu: GPUTexture | null = null;
  let cachedCascView: GPUTextureView | null = null;
  let cachedBatchGpu: GPUTexture | null = null;
  let cachedBatchView: GPUTextureView | null = null;
  let cachedTreeDepthGpu: GPUTexture | null = null;
  let cachedTreeDepthView: GPUTextureView | null = null;

  const texVersions = new WeakMap<THREE.Texture, number>();
  const syncThreeTex = (renderer: THREE.WebGPURenderer, t: THREE.Texture | null | undefined): GPUTexture | null => {
    if (!t) return null;
    const prevV = texVersions.get(t);
    const needInit = prevV === undefined || prevV !== t.version;
    if (needInit) texVersions.set(t, t.version);
    return gpuTexOf(renderer, t, needInit);
  };

  const rockScanPromise = useScans
    ? acquireRockScanArrays().then((h) => {
        if (disposed) {
          h?.release();
          return false;
        }
        rockScanHandle = h;
        return Boolean(h);
      })
    : Promise.resolve(false);

  const floorScanPromise = useScans
    ? acquireBiomeFloorScans().then((h) => {
        if (disposed) {
          h?.release();
          return false;
        }
        floorScanHandle = h;
        return Boolean(h);
      })
    : Promise.resolve(false);

  const ready = Promise.all([rockScanPromise, floorScanPromise]).then(([r, f]) => !disposed && Boolean(r || f));

  const canUseGrid = grid.width >= 32 * grid.cell && grid.depth >= 32 * grid.cell;

  const ensureGpu = (renderer: THREE.WebGPURenderer): CbtTerrainRenderer | null => {
    if (disposed || !enabled || !canUseGrid) return null;
    const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device;
    if (!dev) return null;
    if (!cbtRenderer) {
      cbtRenderer = new CbtTerrainRenderer(dev, true);
      if (clearPendingBeforeGpu) {
        cbtRenderer.requestClearDeformations();
        clearPendingBeforeGpu = false;
      }
      for (const st of queuedStampsBeforeGpu) {
        cbtRenderer.enqueueStamp(st);
      }
      queuedStampsBeforeGpu.length = 0;
    }
    return cbtRenderer;
  };

  return {
    mesh,
    ready,
    grassTintTex,
    get grassMapBounds(): readonly [number, number, number, number] {
      return [
        currentGrassMap.x0,
        currentGrassMap.z0,
        1 / Math.max(1e-4, currentGrassMap.nx * currentGrassMap.cell),
        1 / Math.max(1e-4, currentGrassMap.nz * currentGrassMap.cell),
      ];
    },

    setEnabled(next: boolean): void {
      enabled = Boolean(next);
      if (!enabled) {
        mesh.visible = false;
        activeBounds.active = false;
        colorTexNode.value = placeholderColor;
        depthTexNode.value = placeholderDepth;
        extColorTex?.dispose();
        extColorTex = null;
        extDepthTex?.dispose();
        extDepthTex = null;
        boundExtColorGpu = null;
        boundExtDepthGpu = null;
        cachedCascGpu = null;
        cachedCascView = null;
        cachedBatchGpu = null;
        cachedBatchView = null;
        cachedTreeDepthGpu = null;
        cachedTreeDepthView = null;
        cbtRenderer?.dispose();
        cbtRenderer = null;
      }
    },

    getEnabled(): boolean {
      return enabled;
    },

    stampDeformation(stamp: DeformationStampInput, timeS?: number): void {
      if (disposed) return;
      shadowDirtyTicks = 2;
      const t = timeS ?? lastTimeS;
      const cal = calibrateDeformationStamp(stamp, t, DEFORM_CELL_M);
      if (cbtRenderer) {
        cbtRenderer.enqueueStamp(cal);
      } else {
        if (queuedStampsBeforeGpu.length >= DEFORM_MAX_STAMPS_PER_FRAME) {
          queuedStampsBeforeGpu.shift();
        }
        queuedStampsBeforeGpu.push(cal);
      }
    },

    clearDeformations(): void {
      if (disposed) return;
      shadowDirtyTicks = 2;
      if (cbtRenderer) {
        cbtRenderer.requestClearDeformations();
      } else {
        queuedStampsBeforeGpu.length = 0;
        clearPendingBeforeGpu = true;
      }
    },

    refreshGrassMap(nextMap): void {
      if (disposed) return;
      const refreshed = buildGrassTintData(nextMap, grassSpecies);
      if (refreshed.length !== grassTintData.length || nextMap.nx !== currentGrassMap.nx || nextMap.nz !== currentGrassMap.nz) {
        return;
      }
      currentGrassMap = nextMap;
      grassTintData.set(refreshed);
      grassTintTex.needsUpdate = true;
    },

    getStats(): CbtFrameStats | null {
      return enabled && cbtRenderer ? cbtRenderer.getStats() : null;
    },

    getGpuResourceCounts(): CbtGpuResourceCounts {
      return cbtRenderer ? cbtRenderer.getGpuResourceCounts() : { buffers: 0, textures: 0, querySets: 0 };
    },

    getActiveBounds() {
      return { ...activeBounds };
    },

    consumeShadowDirty(): boolean {
      if (shadowDirtyTicks <= 0) return false;
      shadowDirtyTicks--;
      return true;
    },

    renderShadowCascade(renderer, shadowsObj, detail, camera, timeS): void {
      if (!enabled || !detail.enabled || !canUseGrid) return;
      const cr = ensureGpu(renderer);
      if (!cr) return;
      const cascGpu = gpuTexOf(renderer, shadowsObj.cascadeRenderDepthTex, false);
      if (!cascGpu) return;
      if (cachedCascGpu !== cascGpu || !cachedCascView) {
        cachedCascGpu = cascGpu;
        cachedCascView = cascGpu.createView();
      }
      cr.renderShadowCascade(
        cachedCascView,
        shadowsObj.cascadeViewProj.elements,
        shadowsObj.cascadeReversedDepth,
        "depth32float",
        camera,
        timeS ?? lastTimeS,
      );
    },

    renderShadowBatch(renderer, targetDepthTex, batchViewProj, reversedDepth, detail, camera, timeS): void {
      if (!enabled || !detail.enabled || !canUseGrid) return;
      const cr = ensureGpu(renderer);
      if (!cr) return;
      const tgtGpu = gpuTexOf(renderer, targetDepthTex, false);
      if (!tgtGpu) return;
      if (cachedBatchGpu !== tgtGpu || !cachedBatchView) {
        cachedBatchGpu = tgtGpu;
        cachedBatchView = tgtGpu.createView();
      }
      cr.renderShadowCascade(
        cachedBatchView,
        batchViewProj,
        reversedDepth,
        "depth32float",
        camera,
        timeS ?? lastTimeS,
      );
    },

    renderMainAndFoldHiZ(renderer, camera, env, detail, depthTexForTrees, vsmStateBuf): void {
      lastTimeS = env.timeS;
      if (!enabled || !detail.enabled || !canUseGrid) {
        mesh.visible = false;
        activeBounds.active = false;
        return;
      }
      const cr = ensureGpu(renderer);
      if (!cr) {
        mesh.visible = false;
        activeBounds.active = false;
        return;
      }

      renderer.getDrawingBufferSize(_drawSize);
      const drawW = Math.max(1, Math.round(_drawSize.x));
      const drawH = Math.max(1, Math.round(_drawSize.y));

      const heightGpu = syncThreeTex(renderer, substrate.heightTex);
      const edaphicGpu = syncThreeTex(renderer, substrate.edaphicTex);
      const canopyGpu = syncThreeTex(renderer, canopy.canopyTex);
      const noiseGpu = syncThreeTex(renderer, noiseTex);
      const shadowGpu = syncThreeTex(renderer, shadows.shadowTex);
      const skyGpu = syncThreeTex(renderer, skyLut);
      const grassGpu = syncThreeTex(renderer, grassTintTex);
      const cascadeGpu = shadows.vsmEnabled
        ? gpuTexOf(renderer, shadows.vsmPhysicalDepthTex, false)
        : shadows.cascadeEnabled
          ? gpuTexOf(renderer, shadows.cascadeSampleDepthTex, false)
          : null;

      const rockAlbGpu = rockScanHandle ? syncThreeTex(renderer, rockScanHandle.arrays.albedo) : null;
      const rockNrmGpu = rockScanHandle ? syncThreeTex(renderer, rockScanHandle.arrays.normal) : null;
      const floorAlbGpu = floorScanHandle ? syncThreeTex(renderer, floorScanHandle.arrays.albedo) : null;
      const floorNrmGpu = floorScanHandle ? syncThreeTex(renderer, floorScanHandle.arrays.normal) : null;

      if (!heightGpu || !edaphicGpu || !canopyGpu || !noiseGpu) {
        mesh.visible = false;
        activeBounds.active = false;
        return;
      }

      const out = cr.renderFrame({
        camera,
        width: drawW,
        height: drawH,
        grid,
        canopyBounds: {
          x0: canopy.fields.x0,
          z0: canopy.fields.z0,
          width: canopy.fields.width,
          depth: canopy.fields.depth,
        },
        shadowBounds: shadows.bounds,
        grassMapBounds: {
          x0: currentGrassMap.x0,
          z0: currentGrassMap.z0,
          width: Math.max(1e-4, currentGrassMap.nx * currentGrassMap.cell),
          depth: Math.max(1e-4, currentGrassMap.nz * currentGrassMap.cell),
        },
        cascadeViewProj: shadows.cascadeViewProj.elements,
        cascadeResolution: shadows.cascadeResolution,
        cascadeEnabled: Boolean(shadows.cascadeEnabled && cascadeGpu),
        cascadeReversedDepth: shadows.cascadeReversedDepth,
        recipeFlags,
        bedrockLayer,
        rockScanOn: Boolean(rockAlbGpu && rockNrmGpu),
        floorScanOn: Boolean(floorAlbGpu && floorNrmGpu),
        hasGrassTex: Boolean(grassGpu),
        vsm: shadows.vsmEnabled
          ? {
              enabled: true,
              basisU: [shadows.vsmBasisU.x, shadows.vsmBasisU.y, shadows.vsmBasisU.z],
              basisV: [shadows.vsmBasisV.x, shadows.vsmBasisV.y, shadows.vsmBasisV.z],
              depthX: shadows.vsmDepthInfo.x,
              depthY: shadows.vsmDepthInfo.y,
              canopyTransmittance: shadows.vsmCanopyTransmittance,
              debugMode: shadows.vsmDebugMode,
              origins: shadows.vsmOrigins,
            }
          : undefined,
        env,
        detail,
        textures: {
          heightTex: heightGpu,
          edaphicTex: edaphicGpu,
          canopyTex: canopyGpu,
          noiseTex: noiseGpu,
          rockAlbedoArray: rockAlbGpu,
          rockNormalArray: rockNrmGpu,
          floorAlbedoArray: floorAlbGpu,
          floorNormalArray: floorNrmGpu,
          shadowTex: shadowGpu,
          cascadeDepthTex: cascadeGpu,
          skyLut: skyGpu,
          grassTintTex: grassGpu,
          vsmStateBuf: vsmStateBuf ?? null,
        },
      });

      if (!out) {
        mesh.visible = false;
        activeBounds.active = false;
        return;
      }

      uReversedDepth.value = renderer.reversedDepthBuffer ? 1 : 0;
      uCbtSize.value.set(out.width, out.height);

      if (out.colorTex !== boundExtColorGpu) {
        extColorTex?.dispose();
        const nextCol = new THREE.ExternalTexture(out.colorTex);
        nextCol.format = THREE.RGBAFormat;
        nextCol.type = THREE.HalfFloatType;
        nextCol.minFilter = nextCol.magFilter = THREE.NearestFilter;
        nextCol.generateMipmaps = false;
        nextCol.needsUpdate = true;
        extColorTex = nextCol;
        boundExtColorGpu = out.colorTex;
        colorTexNode.value = nextCol;
      }

      if (out.depthTex !== boundExtDepthGpu) {
        extDepthTex?.dispose();
        const nextDep = new THREE.ExternalTexture(out.depthTex);
        nextDep.format = THREE.RedFormat;
        nextDep.type = THREE.FloatType;
        nextDep.minFilter = nextDep.magFilter = THREE.NearestFilter;
        nextDep.generateMipmaps = false;
        nextDep.needsUpdate = true;
        extDepthTex = nextDep;
        boundExtDepthGpu = out.depthTex;
        depthTexNode.value = nextDep;
      }

      const wasActive = activeBounds.active;
      mesh.visible = true;
      activeBounds = { cx: out.patchCx, cz: out.patchCz, half: out.patchHalf, active: true };
      if (!wasActive) {
        shadowDirtyTicks = Math.max(shadowDirtyTicks, 1);
      }

      if (depthTexForTrees) {
        const treeDepthGpu = gpuTexOf(renderer, depthTexForTrees, false);
        if (treeDepthGpu) {
          if (cachedTreeDepthGpu !== treeDepthGpu || !cachedTreeDepthView) {
            cachedTreeDepthGpu = treeDepthGpu;
            cachedTreeDepthView = treeDepthGpu.createView();
          }
          const dw = (depthTexForTrees.image as { width?: number })?.width ?? 256;
          const dh = (depthTexForTrees.image as { height?: number })?.height ?? 128;
          cr.foldDepthInto(
            cachedTreeDepthView,
            dw,
            dh,
            Boolean(renderer.reversedDepthBuffer),
            "depth32float",
          );
        }
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      mesh.visible = false;
      activeBounds.active = false;
      extColorTex?.dispose();
      extColorTex = null;
      extDepthTex?.dispose();
      extDepthTex = null;
      boundExtColorGpu = null;
      boundExtDepthGpu = null;
      cachedCascGpu = null;
      cachedCascView = null;
      cachedBatchGpu = null;
      cachedBatchView = null;
      cachedTreeDepthGpu = null;
      cachedTreeDepthView = null;
      placeholderColor.dispose();
      placeholderDepth.dispose();
      grassTintTex.dispose();
      compositeGeo.dispose();
      compositeMat.dispose();
      rockScanHandle?.release();
      rockScanHandle = null;
      floorScanHandle?.release();
      floorScanHandle = null;
      cbtRenderer?.dispose();
      cbtRenderer = null;
    },
  };
}

// Keep unused-import lints happy while preserving documented layer constants for WGSL parity.
void WOODLAND_FLOOR_LAYER;
void MOSS_SCAN_LAYER;
