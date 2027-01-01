// Compute-driven visibility-buffer far-tree leaf renderer (`farMode: "leaves"`).
//
// Pipeline per main-camera frame:
//   1. `enc0` (`tileClear` + `treePrep`, GPU WGSL): clears ONLY previous frame's active 32×32 tiles
//      in the visibility buffer (1 coalesced 64-thread workgroup per active tile, avoiding a full-screen
//      29.5 MB blit at 1440p), scans active trees via `treesR` + `treeFrameR` skipping frustum-culled,
//      hidden, Hi-Z occluded (`f1.z <= 0.001`), leafless, palm, and out-of-band trees, emits compact
//      128-twig work chunks, writes `place` indirect args, and resets `lightDrawArgs`.
//   2. `place` (TSL compute, <= 8 storage buffers): evaluates per-twig bone wind, world fit Jacobian,
//      frustum cull, and crown-volume lighting (`fastPlace` skips 2nd volume lookup when `u0 < 0.5`),
//      writing compact 80-byte twig records, leaf work batches, and raster indirect count `state[8]`.
//   3. `enc1` (single GPU compute pass: raster + `tileCompact` + `light`, zero `workArgs` pass):
//      - Rasterization (`@workgroup_size(64)` linear dispatch):
//        * 64-bit fast path (`atomic-vec2u-min-max`): 1-pass `atomicStoreMax(&vis[idx], vec2u(who, dBits))`
//        * 32-bit portable fallback (all WebGPU devices): 2-pass `atomicMax` on `visDepth` + winner `visWho`
//        Both paths mark touched 32×32 screen tiles via fire-and-forget `atomicStore(&tileHit[tid], 1u)`
//        (zero RMW atomics, zero `atomicLoad` read-stall, zero WGSL data races; 14.4 KB at 1440p).
//      - `tileCompact`: vectorized `vec4u` scan self-clears `tileHit`, compacts `activeTiles`, and
//        writes `light` indirect dispatch args (`[activeTiles, 16, 1]` -> 16 × 8×8 sub-tiles/tile),
//        resolve `drawIndexedIndirect` args (`[6, activeTiles, 0, 0, 0]`), and next-frame `tileClear`
//        indirect dispatch args (`[activeTiles, 1, 1]`).
//      - `light` (`@workgroup_size(8, 8)`): shades ONLY active 32×32 tiles as sixteen 8×8 sub-tiles
//        (`mean = 1` default) for `"real"` and `"painterly"`/`"sculpted"`/`"stylized"` looks.
//   4. Resolve overlay mesh (TSL `MeshBasicNodeMaterial`): indirect instanced draw of ONLY active 32×32
//      screen-tile quads reading winning colours + hardware depth, applying optional post-shade colour
//      grading (`gradeFarLeaves`) and host `world.air` in the render pass where `cameraPosition` is live.

import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  Discard,
  atomicAdd,
  atomicLoad,
  atomicMax,
  clamp,
  computeKernel,
  cross,
  dot,
  float,
  floatBitsToUint,
  floor,
  fract,
  instanceIndex,
  localId,
  max,
  min,
  mix,
  mod,
  normalize,
  positionGeometry,
  pow,
  screenUV,
  select,
  smoothstep,
  sqrt,
  step,
  storage,
  texture3D,
  uint,
  uintBitsToFloat,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
  workgroupId,
} from "three/tsl";
import { packDirection, packHalves, packTens, unpackTens } from "./packets.ts";
import {
  type FarLeavesDetail,
  type LeafTable,
  LEAF_STRIDE_FLOATS,
  buildTwigPermutation,
  computeVariantMeanTwigSizeSq,
} from "./leafTable.ts";
import type { TreeWorld } from "./engine.ts";
import type { TreeLook } from "./styles.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
type UInt = THREE.Node<"uint">;
type Vec4ReadStorage = { element(idx: UInt): Vec4 };
type UIntReadStorage = { element(idx: UInt): UInt };
type UVec2ReadStorage = { element(idx: UInt): THREE.Node<"uvec2"> };

// WebGPU spec bitflags (avoid requiring ambient GPUBufferUsage / GPUMapMode values in Node builds).
const GPU_BUF_MAP_READ = 0x0001;
const GPU_BUF_COPY_SRC = 0x0004;
const GPU_BUF_COPY_DST = 0x0008;
const GPU_BUF_VERTEX = 0x0020;
const GPU_BUF_UNIFORM = 0x0040;
const GPU_BUF_STORAGE = 0x0080;
const GPU_STORAGE_USAGE = GPU_BUF_STORAGE | GPU_BUF_VERTEX | GPU_BUF_COPY_SRC | GPU_BUF_COPY_DST;
const GPU_MAP_READ = 0x0001;

const asFloat = (n: unknown): Float => n as unknown as Float;
const asUInt = (n: unknown): UInt => n as unknown as UInt;
const asVec4 = (n: unknown): Vec4 => n as unknown as Vec4;

/** Number of `u32` words stored per placed twig record (20 * 4 = 80 bytes). */
export const FAR_LEAVES_REC = 20;
const BATCH_SIZE = 2;
const RASTER_WG_SIZE = 64;
const CHUNK_SIZE = 128;
const TILE_SHIFT = 5;
const TILE_SIZE = 1 << TILE_SHIFT; // 32×32 screen tiles (<= 8,160 at 4K; shaded as 16 × 8×8 sub-tiles)
const TILE_MASK = TILE_SIZE - 1;
const SUBTILES_PER_TILE = (TILE_SIZE >> 3) * (TILE_SIZE >> 3);
const MAX_SCREEN_W = 3840;
const MAX_SCREEN_H = 2160;
const PREP_UNIFORM_BYTES = 64;
const RASTER_UNIFORM_OFFSET = 256;
const RASTER_UNIFORM_BYTES = 256;
const COMBINED_UNIFORM_BYTES = RASTER_UNIFORM_OFFSET + RASTER_UNIFORM_BYTES;

export interface FarLeavesTreeRows {
  id: UInt;
  r0: Vec4;
  r1: Vec4;
  r2: Vec4;
  r3: Vec4;
  vrow0: Vec4;
  vrow1: Vec4;
  srow(k: number): Vec4;
  early?: THREE.Node[];
}

export interface FarLeavesFit {
  across: Float;
  point(p: Vec3): Vec3;
  normal(n: Vec3): Vec3;
  crownUp: Float;
}

export interface FarLeavesBoneWind {
  dispVar: Vec3;
  omegaHere: Vec3;
  early: THREE.Node;
}

/**
 * Optional post-shade colour-grading hook for `farMode: "leaves"`, evaluated per winning leaf pixel
 * in the resolve pass before host `world.air` aerial perspective. Zero overhead when omitted.
 */
export type FarLeavesGradeFn = (colour: Vec3, at: Vec3) => Vec3;

export interface FarLeavesContext<TTree extends FarLeavesTreeRows = FarLeavesTreeRows> {
  renderer: THREE.WebGPURenderer;
  group: THREE.Group;
  look: TreeLook;
  cambiumMode: boolean;
  cap: number;
  variantCount: number;
  speciesCount: number;
  treeRows: number;
  speciesRows: number;
  variantSizes: readonly { height: number; crownRadius: number; isPalm: boolean }[];
  world: TreeWorld;
  intoAir: (col: Vec3, at: Vec3) => Vec3;
  treesAttr: THREE.StorageBufferAttribute;
  treeFrameAttr: THREE.StorageBufferAttribute;
  speciesAttr: THREE.StorageBufferAttribute;
  treeFrameR: Vec4ReadStorage;
  cambiumTwigsR: Vec4ReadStorage;
  twigsArray: Float32Array;
  varTwigsArray: Float32Array;
  volBoxArray: Float32Array | null;
  volSunTex: THREE.Data3DTexture | null;
  volMetaTex: THREE.Data3DTexture | null;
  uCambiumVolPack: Vec4 | null;
  treeById: (tier: number, id: UInt) => TTree;
  fitOf: (T: TTree) => FarLeavesFit;
  boneWindVariant: (T: TTree, p: Vec3, bone: Vec2) => FarLeavesBoneWind;
  toWorld: (T: TTree, p: Vec3) => Vec3;
  dirToWorld: (T: TTree, d: Vec3) => Vec3;
  dirToTree: (T: TTree, d: Vec3) => Vec3;
  cbSunWeightsNode: (d: Vec3) => Vec4;
  makeRotVec3Gpu: (omega: Vec3) => (v: Vec3) => Vec3;
  uSun: Vec3 & { value: THREE.Vector3 };
  uSunTint: Vec3 & { value: THREE.Vector3 };
  uShadeTint: Vec3 & { value: THREE.Vector3 };
  uWeather: Vec4 & { value: THREE.Vector4 };
  uStyle: Vec4 & { value: THREE.Vector4 };
  uStyle2: Vec4 & { value: THREE.Vector4 };
  uStyle3: Vec4 & { value: THREE.Vector4 };
  uStyle4: Vec4 & { value: THREE.Vector4 };
  uStyle5: Vec4 & { value: THREE.Vector4 };
  uThrough: Vec4 & { value: THREE.Vector4 };
  uWind: Vec3 & { value: THREE.Vector3 };
  uTime: Float & { value: number };
  uDrawLeaves: Float & { value: number };
  table: LeafTable;
  /** Optional post-shade colour-grading hook applied to winning leaf pixels before `world.air`. */
  grade?: FarLeavesGradeFn | null;
  /** Optional per-variant leaf growth multiplier (used by non-Cambium clump trees to match clump dab coverage). */
  variantGrowBoost?: Float32Array;
  /** Optional cleanup callback for lazily created clump-twig resources owned by `farLeaves`. */
  disposeOwned?: () => void;
  /** Optional hook to release Three.js material node cache entries on dispose. */
  letGoOfMaterial?: (mat: THREE.Material) => void;
  /** Optional initial mode/mean requested on first activation (avoids compiling unused default pipelines). */
  initialMode?: FarLeavesDetail["mode"];
  initialMean?: number;
}

export interface FarLeavesDrawParams {
  camera: THREE.Camera;
  activeN: number;
  width: number;
  height: number;
  pxPerM: number;
  reversedDepth: boolean;
  detail: FarLeavesDetail;
  twigReach: number;
  drawLeaves: boolean;
}

export interface FarLeavesStats {
  batches: number;
  twigs: number;
  jobs: number;
  chunks: number;
  activeTiles: number;
  totalTiles: number;
  maxTwigs: number;
  maxWorks: number;
  tableSize: number;
  leafCount: number;
  mode: "64bit" | "32bit";
  width: number;
  height: number;
}

export interface FarLeavesController {
  readonly mesh: THREE.Mesh;
  readonly faults: string[];
  readonly resolvedMode: "64bit" | "32bit";
  readonly ready: boolean;
  readonly canBatch: boolean;
  readonly width: number;
  readonly height: number;
  readonly placeCompute: THREE.ComputeNode;
  readyFor(detail: FarLeavesDetail): boolean;
  setVisible(visible: boolean): void;
  setGrade(grade: FarLeavesGradeFn | null): void;
  rebuildTable(table: LeafTable): void;
  /** Prepare frame state and arm single-pass batching inside the host's `renderer.compute(computeGroup)` call. */
  beginBatch(computeGroup: unknown, params: FarLeavesDrawParams): boolean;
  /** Disarm single-pass batching after `renderer.compute(computeGroup)`; returns true if all passes executed in-batch. */
  endBatch(): boolean;
  draw(params: FarLeavesDrawParams): void;
  stats(): Promise<FarLeavesStats>;
  dispose(): void;
}

/** Read back RGBA8 bytes of a WebGPU 2D-array texture (used only as a late-toggle fallback when CPU bytes were freed). */
export async function readTextureArrayLayers(
  renderer: THREE.WebGPURenderer,
  tex: THREE.DataArrayTexture,
  level = 0,
): Promise<{ data: Uint8Array; S: number; L: number } | null> {
  const backend = renderer.backend as unknown as {
    device?: GPUDevice;
    get?: (obj: unknown) => { texture?: GPUTexture } | undefined;
  } | undefined;
  const dev = backend?.device;
  const src = backend?.get?.(tex)?.texture;
  if (!dev || !src) return null;
  const S = Math.max(1, src.width >> level);
  const L = src.depthOrArrayLayers;
  const row = Math.ceil((S * 4) / 256) * 256;
  const buf = dev.createBuffer({ size: row * S * L, usage: GPU_BUF_COPY_DST | GPU_BUF_MAP_READ });
  const enc = dev.createCommandEncoder({ label: "far-leaves-readback" });
  enc.copyTextureToBuffer(
    { texture: src, mipLevel: level },
    { buffer: buf, bytesPerRow: row, rowsPerImage: S },
    [S, S, L],
  );
  dev.queue.submit([enc.finish()]);
  await buf.mapAsync(GPU_MAP_READ);
  const all = new Uint8Array(buf.getMappedRange());
  const out = new Uint8Array(S * S * 4 * L);
  for (let l = 0; l < L; l++) {
    for (let y = 0; y < S; y++) {
      out.set(all.subarray((l * S + y) * row, (l * S + y) * row + S * 4), (l * S + y) * S * 4);
    }
  }
  buf.unmap();
  buf.destroy();
  return { data: out, S, L };
}

function buildTreePrepWgsl(): string {
  return /* wgsl */ `
struct PrepU {
  activeN: u32,
  maxJobs: u32,
  maxChunks: u32,
  flags: u32,
  bandStart: f32,
  bandEnd: f32,
  toDist: f32,
  pxPerM: f32,
  leafPx: f32,
  leafFrom: f32,
  leafMost: f32,
  least: f32,
  chunksOff: u32,
  speciesRows: u32,
  treeRows: u32,
  invReachM1: f32,
};

@group(0) @binding(0) var<uniform> uPrep: PrepU;
@group(0) @binding(1) var<storage, read> treesR: array<vec4f>;
@group(0) @binding(2) var<storage, read> treeFrameR: array<vec4f>;
@group(0) @binding(3) var<storage, read> speciesR: array<vec4f>;
@group(0) @binding(4) var<storage, read> varMetaR: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> jobsChunksW: array<u32>;
@group(0) @binding(6) var<storage, read_write> state: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> placeArgs: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read_write> lightDrawArgs: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id == 0u) {
    lightDrawArgs[0] = 0u;
    lightDrawArgs[1] = ${SUBTILES_PER_TILE}u;
    lightDrawArgs[2] = 1u;
    lightDrawArgs[3] = 0u;
    lightDrawArgs[4] = 6u;
    lightDrawArgs[5] = 0u;
    lightDrawArgs[6] = 0u;
    lightDrawArgs[7] = 0u;
    lightDrawArgs[8] = 0u;
    lightDrawArgs[9] = 0u;
    lightDrawArgs[10] = 1u;
    lightDrawArgs[11] = 1u;
  }
  if (id >= uPrep.activeN || (uPrep.flags & 2u) == 0u) { return; }

  let f1 = treeFrameR[id * 3u + 1u];
  let stay = 1.0 - f1.w;
  if (f1.z * stay <= 0.001) { return; }

  let f0 = treeFrameR[id * 3u];
  let dist = f0.w;
  if (dist > uPrep.toDist) { return; }

  let isCambium = (uPrep.flags & 1u) != 0u;
  var come = 1.0;
  if (isCambium) {
    let distStretched = dist + max(dist - 12.0, 0.0) * uPrep.invReachM1;
    if (distStretched < uPrep.bandStart) { return; }
    come = clamp((distStretched - uPrep.bandStart) / max(uPrep.bandEnd - uPrep.bandStart, 1e-3), 0.0, 1.0);
  } else {
    come = clamp(1.0 - f1.y, 0.0, 1.0);
  }
  if ((uPrep.flags & 4u) != 0u) {
    come *= smoothstep(uPrep.toDist, uPrep.toDist * 0.9, dist);
  }
  if (come <= 0.001) { return; }

  let r1 = treesR[id * uPrep.treeRows + 1u];
  let r3 = treesR[id * uPrep.treeRows + 3u];
  let v = u32(max(r3.w, 0.0) + 0.5);
  let vm0 = varMetaR[v * 3u];
  let vm1 = varMetaR[v * 3u + 1u];
  let vm2 = varMetaR[v * 3u + 2u];
  if (vm0.y < 0.5 || vm1.x < 0.5 || vm2.w > 0.5) { return; }

  let sp = u32(max(vm0.z, 0.0) + 0.5);
  let retention = speciesR[sp * uPrep.speciesRows + 9u].z;
  if (retention < 0.001) { return; }

  let scale = clamp(r1.x / max(vm2.x, 0.5), 0.15, 4.0);
  let k = uPrep.pxPerM / max(dist, 0.1);
  let leafAreaPx = vm1.y * vm0.w * scale * scale * k * k * 0.5;
  let leafTarget = uPrep.leafPx * clamp(uPrep.leafFrom / max(k, 1e-4), 1.0, uPrep.leafMost);
  let shareU0 = clamp(leafAreaPx / max(leafTarget, 1e-5), 0.002, 1.0);

  let uSqrt = sqrt(shareU0);
  // Physical 3-point mip-dilation curve in log2(leafAreaPx):
  //   nearGrow (>= 2.8 px²) -> peakGrow (~0.20 px², hardware mip 3/4 alpha dilation)
  //   -> farGrow (<= 0.015 px², thinned oversized leaves have less self-overlap).
  let logLp = log2(max(leafAreaPx, 1e-4));
  let nearToPeak = clamp((1.5 - logLp) / 3.8, 0.0, 1.0);
  let peakToFar = clamp((-2.3 - logLp) / 4.2, 0.0, 1.0);
  let netGrow = mix(mix(vm1.z, vm1.w, nearToPeak), vm2.y, peakToFar);
  let grow = netGrow / max(uSqrt, 0.045);
  let gain = vm2.z;

  let nTwigs = u32(vm0.y + 0.5);
  let leafCount = vm1.x;
  let kRatio = (shareU0 * leafCount) / max(uPrep.least, 1.0);
  let keepThreads = select(
    min(nTwigs, u32(ceil(f32(nTwigs) * kRatio * 1.1)) + 1u),
    nTwigs,
    kRatio >= 1.0 || shareU0 >= 1.0
  );
  let nChunks = (keepThreads + ${CHUNK_SIZE - 1}u) / ${CHUNK_SIZE}u;
  if (nChunks == 0u) { return; }

  let jobSlot = atomicAdd(&state[2], 1u);
  if (jobSlot >= uPrep.maxJobs) { return; }

  let jb = jobSlot * 12u;
  jobsChunksW[jb + 0u] = bitcast<u32>(f32(id));
  jobsChunksW[jb + 1u] = bitcast<u32>(vm0.x);
  jobsChunksW[jb + 2u] = bitcast<u32>(f32(keepThreads));
  jobsChunksW[jb + 3u] = bitcast<u32>(shareU0);
  jobsChunksW[jb + 4u] = bitcast<u32>(grow);
  jobsChunksW[jb + 5u] = bitcast<u32>(0.1);
  jobsChunksW[jb + 6u] = bitcast<u32>(0.0);
  jobsChunksW[jb + 7u] = bitcast<u32>(gain);
  jobsChunksW[jb + 8u] = bitcast<u32>(come);
  jobsChunksW[jb + 9u] = bitcast<u32>(vm0.y);
  jobsChunksW[jb + 10u] = 0u;
  jobsChunksW[jb + 11u] = 0u;

  let cBase = atomicAdd(&state[3], nChunks);
  atomicMax(&placeArgs[0], min(cBase + nChunks, uPrep.maxChunks));
  for (var c = 0u; c < nChunks; c++) {
    let dst = cBase + c;
    if (dst < uPrep.maxChunks) {
      jobsChunksW[uPrep.chunksOff + dst] = (jobSlot & 0xffffu) | (c << 16u);
    }
  }
}
`;
}

function buildTileCompactWgsl(): string {
  return /* wgsl */ `
struct CompactU {
  _pad0: mat4x4f,
  _pad1: vec4f,
  _pad2: vec4f,
  _pad3: vec4f,
  _pad4: vec4f,
  _pad5: vec4f,
  size: vec4u,
};
@group(0) @binding(0) var<uniform> g: CompactU;
@group(0) @binding(1) var<storage, read_write> tileHit4: array<vec4u>;
@group(0) @binding(2) var<storage, read_write> activeTiles: array<u32>;
@group(0) @binding(3) var<storage, read_write> state: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> lightDrawArgs: array<atomic<u32>>;
var<workgroup> wgCount: atomic<u32>;
var<workgroup> wgBase: u32;
var<workgroup> wgTiles: array<u32, 512>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  if (li == 0u) { atomicStore(&wgCount, 0u); }
  workgroupBarrier();
  let tilesX = (g.size.x + ${TILE_MASK}u) >> ${TILE_SHIFT}u;
  let tilesY = (g.size.y + ${TILE_MASK}u) >> ${TILE_SHIFT}u;
  let numTiles = tilesX * tilesY;
  let numVec4 = (numTiles + 3u) >> 2u;
  let vid = gid.x;
  if (vid < numVec4) {
    let v = tileHit4[vid];
    if (any(v != vec4u(0u))) {
      tileHit4[vid] = vec4u(0u);
      let baseTid = vid << 2u;
      if (v.x != 0u && baseTid < numTiles) {
        let slot = atomicAdd(&wgCount, 1u);
        let ty = baseTid / tilesX;
        wgTiles[slot] = (baseTid - ty * tilesX) | (ty << 16u);
      }
      if (v.y != 0u && baseTid + 1u < numTiles) {
        let slot = atomicAdd(&wgCount, 1u);
        let tid = baseTid + 1u;
        let ty = tid / tilesX;
        wgTiles[slot] = (tid - ty * tilesX) | (ty << 16u);
      }
      if (v.z != 0u && baseTid + 2u < numTiles) {
        let slot = atomicAdd(&wgCount, 1u);
        let tid = baseTid + 2u;
        let ty = tid / tilesX;
        wgTiles[slot] = (tid - ty * tilesX) | (ty << 16u);
      }
      if (v.w != 0u && baseTid + 3u < numTiles) {
        let slot = atomicAdd(&wgCount, 1u);
        let tid = baseTid + 3u;
        let ty = tid / tilesX;
        wgTiles[slot] = (tid - ty * tilesX) | (ty << 16u);
      }
    }
  }
  workgroupBarrier();
  let n = atomicLoad(&wgCount);
  if (li == 0u && n > 0u) {
    let base = atomicAdd(&state[4], n);
    wgBase = base;
    let total = min(base + n, numTiles);
    atomicMax(&lightDrawArgs[0], total);
    atomicMax(&lightDrawArgs[5], total);
    atomicMax(&lightDrawArgs[9], total);
  }
  workgroupBarrier();
  for (var i = li; i < n; i += 128u) {
    let dst = wgBase + i;
    if (dst < numTiles) {
      activeTiles[dst] = wgTiles[i];
    }
  }
}
`;
}

function buildShadeHelpersWgsl(batch: number, isPainterly: boolean): string {
  const realFn = /* wgsl */ `
fn shadeLeaf(
  R: u32, p: vec3f, off: vec3f, nm: vec3f, trans: f32, id: f32,
  l5: vec4f, seed: f32, scatter: f32, along: f32
) -> vec3f {
  let toEye = -normalize(p);
  let sun = g.sun.xyz;
  let nf = normalize(select(-nm, nm, dot(nm, toEye) >= 0.0));
  let lobe = dir(outBuf[R + 9u]);
  let f15 = unpack2x16float(outBuf[R + 15u]);
  let f17 = unpack2x16float(outBuf[R + 17u]);
  let f18 = unpack2x16float(outBuf[R + 18u]);
  let g0 = unpack2x16float(outBuf[R + 12u]);
  let g1 = unpack2x16float(outBuf[R + 13u]);
  let light = mix(unpack2x16float(outBuf[R + 10u]), vec2f(g1.y, f15.x), clamp(along / max(f18.y, 1e-3), 0.0, 1.3));
  let skyAo = clamp(light.x, 0.02, 1.0);
  let sunVis = clamp(light.y, 0.001, 1.0);
  let broad = normalize(mix(nf, lobe, 0.68));
  let clump = clamp(off.y * f18.x * 2.35 + 0.74, 0.32, 1.14);
  let shift = (seed - 0.5) * 0.16 + (id - 0.5) * 0.18;
  let aux = pow(tens(outBuf[R + 14u]), vec3f(2.0)) * 4.0;
  let snow = clamp(smoothstep(0.22, 0.78, nf.y) * g.more.y * 0.82, 0.0, 0.88);
  let albedo = mix(
    l5.xyz * vec3f(g0, g1.x) * vec3f(1.0 + shift * 0.45, 1.0 + shift * 0.85, 1.0 - shift * 0.35),
    vec3f(0.86, 0.9, 0.96),
    snow
  );
  let sunTint = g.sunTint.xyz;
  let shadeTint = g.shadeTint.xyz;
  let wood = pow(skyAo, 1.6) * clump;
  let blade = mix(skyAo * mix(1.0, clump, 0.48), wood, skyAo);
  let skyF = mix(0.055, 1.02, clamp(blade, 0.0, 1.0));
  let lobeNdl = clamp(dot(lobe, sun) * 0.5 + 0.5, 0.0, 1.0);
  let ns = dot(nf, sun);
  let ndl = clamp((dot(broad, sun) * 0.68 + ns * 0.32) * 0.92 + 0.08, 0.0, 1.0);
  let direct = ndl * mix(0.02, 1.2, pow(sunVis, 1.14)) * clump;
  let ground = clamp(-broad.y * 0.45 + 0.35, 0.0, 1.0) * 0.12 * vec3f(0.46, 0.56, 0.34) * mix(0.65, 1.0, skyAo);
  let cool = mix(vec3f(0.76, 0.90, 1.12), vec3f(1.0), smoothstep(0.16, 0.72, skyAo));
  let leafSky = cool * skyF * mix(0.74, 1.0, smoothstep(0.06, 0.70, skyAo));
  let pop = mix(0.92, 1.32, pow(lobeNdl, 1.25) * pow(sunVis, 0.8));
  var col = albedo * (mix(shadeTint * leafSky, sunTint * pop, clamp(direct, 0.0, 1.0)) + ground);
  col += albedo * clamp(broad.y * 0.65 + 0.35, 0.0, 1.0) * 0.08 * skyAo * shadeTint;
  let damp = clamp(1.12 - dot(albedo, vec3f(0.299, 0.587, 0.114)) * 0.82, 0.24, 1.0);
  let rich = mix(albedo, albedo * albedo * 1.55, 0.2);
  col += rich * aux * sunTint * pow(sunVis, 0.85) * scatter * damp;
  let back = pow(clamp(dot(-toEye, sun), 0.0, 1.0), 2.6);
  let thru = max(-ns, 0.0) * 0.42 + back * 0.95;
  let tf = mix(trans, clamp(l5.w * 1.15, 0.1, 1.0), 0.72);
  let hemi = clamp(0.5 - nf.y * 0.5, 0.0, 1.0);
  let through = sqrt(skyAo) * hemi * hemi * (0.55 + tf * 1.56) * (1.0 - skyAo * 0.7) * (1.0 - snow) * g.more.z * mix(0.68, 1.0, skyAo);
  col += albedo * aux * shadeTint * cool * through * damp;
  col += rich * aux * sunTint * thru * tf * mix(0.15, 1.0, sunVis) * damp * 0.56 * (f32(outBuf[R + 3u] >> 26u) / 63.0);
  let gloss = (0.12 + g.more.x * 0.14) * (1.0 - snow * 0.85);
  col += sunTint * pow(max(dot(nf, normalize(sun + toEye)), 0.0), 20.0) * gloss * sunVis;
  return col * f17.x;
}`;
  const painterlyFn = /* wgsl */ `
fn lum(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn hueOf(albedo: vec3f, hue: vec3f, by: f32) -> vec3f {
  return mix(albedo, hue * (lum(albedo) / max(lum(hue), 1e-4)), by);
}

fn shadeLeaf(
  R: u32, p: vec3f, off: vec3f, nm: vec3f, trans: f32, id: f32,
  l5: vec4f, seed: f32, _scatter: f32, along: f32
) -> vec3f {
  let toEye = -normalize(p);
  let sun = g.sun.xyz;
  let nf = normalize(select(-nm, nm, dot(nm, toEye) >= 0.0));
  let lobe = dir(outBuf[R + 9u]);
  let f15 = unpack2x16float(outBuf[R + 15u]);
  let f17 = unpack2x16float(outBuf[R + 17u]);
  let f18 = unpack2x16float(outBuf[R + 18u]);
  let g0 = unpack2x16float(outBuf[R + 12u]);
  let g1 = unpack2x16float(outBuf[R + 13u]);
  let light = mix(unpack2x16float(outBuf[R + 10u]), vec2f(g1.y, f15.x), clamp(along / max(f18.y, 1e-3), 0.0, 1.3));
  let skyAo = clamp(light.x, 0.04, 1.0);
  let sunVis = clamp(light.y, 0.001, 1.0);
  let cloud = f32(outBuf[R + 3u] >> 26u) / 63.0;
  let clump = clamp(off.y * f18.x * 2.35 + 0.74, 0.35, 1.12);

  let jit = (seed - 0.5) * g.style0.w;
  let tone = 1.0 + jit * f17.y * 0.6;
  var albedo = l5.xyz * vec3f(g0, g1.x) * tone * vec3f(1.0 + jit * 0.06, 1.0, 1.0 - jit * 0.1);
  let snow = clamp(smoothstep(0.22, 0.78, nf.y) * g.more.y * 0.82, 0.0, 0.88);
  albedo = mix(albedo, vec3f(0.86, 0.9, 0.96), snow);
  let grey = lum(albedo);
  albedo = max(mix(vec3f(grey), albedo, g.style2.y), vec3f(0.0));

  let n = normalize(mix(nf, lobe, clamp(g.style1.z, 0.0, 1.0) * 0.82));
  let sky = clamp(skyAo * mix(1.0, clump, 0.28), 0.14, 1.0);
  let shadeCol = hueOf(albedo, vec3f(0.07, 0.4, 0.62), g.style2.x * 0.8) * g.shadeTint.xyz * sky;
  let litCol = hueOf(albedo, vec3f(0.6, 0.85, 0.12), g.style1.w * 0.7) * g.sunTint.xyz * g.style2.w;

  let ownLeaf = (id - 0.5) * g.style0.w * 0.45;
  let wrap = g.style1.x;
  let fullLight = max(g.style1.y, 0.1);
  let ndl = smoothstep(-wrap, fullLight, dot(n, sun));
  let raw = clamp(ndl * mix(0.06, 1.0, sunVis) + jit * 0.28 + ownLeaf, 0.0, 1.0);
  let bands = max(g.style0.y, 1.0);
  let litK = mix(raw, floor(raw * bands + 0.5) / bands, g.style0.x);

  let aux = pow(tens(outBuf[R + 14u]), vec3f(2.0)) * 4.0;
  let against = 0.3 + smoothstep(-0.3, 0.9, dot(-toEye, sun)) * 0.9;
  let edge = pow(1.0 - max(dot(n, toEye), 0.0), 2.0);
  let rimCol = (albedo * aux * g.sunTint.xyz * (against * cloud * sqrt(sunVis))
    + albedo * g.shadeTint.xyz * f15.y * 0.35) * g.style2.z * 2.2;

  let bent = normalize(sun + n * g.throughP.y);
  let backView = pow(clamp(dot(toEye, -bent), 0.0, 1.0), g.throughP.x);
  let thru = albedo * aux * g.sunTint.xyz * (g.more.z * 0.75 * cloud * sunVis) * backView * mix(0.4, 1.0, trans);

  var col = mix(shadeCol, litCol, litK) + rimCol * edge + thru;
  col *= mix(1.0, 0.92 + id * 0.18, g.throughP.w * 0.5);
  return col * f17.x;
}`;
  return /* wgsl */ `
struct G {
  m: mat4x4f,
  eye: vec4f,
  sun: vec4f,
  sunTint: vec4f,
  shadeTint: vec4f,
  more: vec4f,
  size: vec4u,
  wind: vec4f,
  style0: vec4f,
  style1: vec4f,
  style2: vec4f,
  throughP: vec4f,
};
const B = ${batch}u;

fn dir(v: u32) -> vec3f {
  let p = unpack2x16snorm(v);
  let z = 1.0 - abs(p.x) - abs(p.y);
  let s = select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
  return normalize(vec3f(p - s * max(-z, 0.0), z));
}

fn tens(v: u32) -> vec3f {
  return vec3f(f32(v & 1023u), f32((v >> 10u) & 1023u), f32((v >> 20u) & 1023u)) / 1023.0;
}

fn tensUp(c: vec3f) -> u32 {
  let n = vec3u(clamp(sqrt(max(c, vec3f(0.0)) / 4.0), vec3f(0.0), vec3f(1.0)) * 1023.0 + 0.5);
  return n.x | (n.y << 10u) | (n.z << 20u) | (1u << 30u);
}
${isPainterly ? painterlyFn : realFn}
`;
}

function buildLightBodyWgsl(strideVec4: number, mean: number, colTarget: string): string {
  if (mean <= 1) {
    return /* wgsl */ `
  let L = ((info & 0x3ffffu) + (j + u32(fract(seed * 41.3) * f32(many))) % many) * ${strideVec4}u;
  let l0 = leaf[L]; let l1 = leaf[L + 1u]; let l2 = leaf[L + 2u]; let l4 = leaf[L + 4u]; let l5 = leaf[L + 5u];
  let off = M * leaf[L + 6u].xyz;
  let nm = normalize(M * l4.xyz);
  ${colTarget} = tensUp(shadeLeaf(R, root + off, off, nm, l1.w, l2.w, l5, seed, sp.x, l0.z));`;
  }
  return /* wgsl */ `
  let stands = clamp(bitcast<f32>(outBuf[R + 19u]), 1.0, ${mean}.0);
  var sum = vec3f(0.0);
  var all = 0.0;
  for (var t = 0u; f32(t) < stands; t++) {
    let w = min(stands - f32(t), 1.0);
    let L = ((info & 0x3ffffu) + (j + t * 7u + u32(fract(seed * 41.3) * f32(many))) % many) * ${strideVec4}u;
    let l0 = leaf[L]; let l1 = leaf[L + 1u]; let l2 = leaf[L + 2u]; let l4 = leaf[L + 4u]; let l5 = leaf[L + 5u];
    let off = M * leaf[L + 6u].xyz;
    let nm = normalize(M * l4.xyz);
    sum += w * shadeLeaf(R, root + off, off, nm, l1.w, l2.w, l5, seed, sp.x, l0.z);
    all += w;
  }
  ${colTarget} = tensUp(sum / all);`;
}

function buildProjectLoopWgsl(
  workOff: number,
  maxWorks: number,
  strideVec4: number,
  writeExpr: string,
  trackTiles: boolean,
): string {
  const tileMark = trackTiles
    ? `
  {
    let tx0 = u32(lo.x) >> ${TILE_SHIFT}u;
    let tx1 = u32(hi.x) >> ${TILE_SHIFT}u;
    let ty0 = u32(lo.y) >> ${TILE_SHIFT}u;
    let ty1 = u32(hi.y) >> ${TILE_SHIFT}u;
    let tilesX = (g.size.x + ${TILE_MASK}u) >> ${TILE_SHIFT}u;
    if (tx0 == tx1 && ty0 == ty1) {
      atomicStore(&tileHit[ty0 * tilesX + tx0], 1u);
    } else {
      for (var ty = ty0; ty <= ty1; ty++) {
        let row = ty * tilesX;
        for (var tx = tx0; tx <= tx1; tx++) {
          atomicStore(&tileHit[row + tx], 1u);
        }
      }
    }
  }`
    : "";
  return /* wgsl */ `
  let at = (wg.x + wg.y * nwg.x) * (${RASTER_WG_SIZE}u / B) + li / B;
  let totalBatches = min(state[0], ${maxWorks}u);
  if (at >= totalBatches) { return; }
  let item = outBuf[${workOff}u + at];
  let R = (item & 0xffffffu) * ${FAR_LEAVES_REC}u;
  let j = (item >> 24u) * B + li % B;
  let h8 = unpack2x16float(outBuf[R + 8u]);
  let fd = unpack2x16float(outBuf[R + 16u]);
  let left = h8.y - f32(j);
  if (left <= 0.0) { return; }
  let info = outBuf[R + 3u];
  let many = (info >> 18u) & 0xffu;
  if (j >= many || many == 0u) { return; }
  let sp = unpack2x16float(outBuf[R + 11u]);
  let seed = sp.y;
  let L = ((info & 0x3ffffu) + (j + u32(fract(seed * 41.3) * f32(many))) % many) * ${strideVec4}u;
  let grow = clamp(left / fd.y, 0.0, 1.0);
  let k = fd.x * sqrt(grow);
  let c0 = unpack2x16float(outBuf[R + 4u]);
  let c1 = unpack2x16float(outBuf[R + 5u]);
  let c2 = unpack2x16float(outBuf[R + 6u]);
  let c3 = unpack2x16float(outBuf[R + 7u]);
  let M = mat3x3f(vec3f(c0, c1.x), vec3f(c1.y, c2), vec3f(c3, h8.x));
  let l0 = leaf[L];
  let l2 = leaf[L + 2u];
  let l4 = leaf[L + 4u];
  let off = M * leaf[L + 6u].xyz;
  let nm = normalize(M * l4.xyz);
  let root = bitcast<vec3f>(vec3u(outBuf[R], outBuf[R + 1u], outBuf[R + 2u]));
  let flut = sin(g.wind.y * 6.4 + dot(root.xz + off.xz + g.eye.xz, vec2f(4.3, 5.9)) + seed * 23.0 + l2.w * 11.0) * g.wind.x * l0.w * 0.022;
  let p = root + off + nm * flut;
  let A = M * leaf[L + 7u].xyz * k;
  let C = M * leaf[L + 8u].xyz * k;
  let q = g.m * vec4f(p, 1.0);
  if (q.w < 0.5) { return; }
  let qa = g.m * vec4f(A, 0.0);
  let qb = g.m * vec4f(C, 0.0);
  let S = vec2f(g.size.xy) * vec2f(0.5, -0.5);
  let iw = 1.0 / q.w;
  let n = q.xyz * iw;
  let c = n.xy * S + abs(S);
  let a = (qa.xy - n.xy * qa.w) * iw * S;
  let b = (qb.xy - n.xy * qb.w) * iw * S;
  let det = a.x * b.y - a.y * b.x;
  if (abs(det) < 1e-7) { return; }
  let e = abs(a) + abs(b);
  let W = i32(g.size.x);
  let H = i32(g.size.y);
  let lo = max(vec2i(ceil(c - e - 0.5)), vec2i(0));
  let hi = min(vec2i(floor(c + e - 0.5)), vec2i(W - 1, H - 1));
  if (lo.x > hi.x || lo.y > hi.y || hi.x - lo.x > 200 || hi.y - lo.y > 200) { return; }
  let invDet = 1.0 / det;
  let sb = vec2f(b.y, -b.x) * invDet;
  let sa = vec2f(-a.y, a.x) * invDet;
  let az = (qa.z - n.z * qa.w) * iw;
  let bz = (qb.z - n.z * qb.w) * iw;
  let who = (item & 0xffffffu) | (j << 24u);
  let rev = g.size.w != 0u;${tileMark}
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let d = vec2f(f32(x), f32(y)) + 0.5 - c;
      let s = dot(d, sb);
      let t = dot(d, sa);
      if (abs(s) > 1.0 || abs(t) > 1.0) { continue; }
      let zNdc = n.z + s * az + t * bz;
      if (rev) {
        if (zNdc <= 0.0 || zNdc > 1.0) { continue; }
      } else {
        if (zNdc < 0.0 || zNdc >= 1.0) { continue; }
      }
      let dBits = select(
        bitcast<u32>(max(1.0 - zNdc, 1e-9)),
        bitcast<u32>(max(zNdc, 1e-9)),
        rev
      );
      let idx = y * W + x;
      ${writeExpr}
    }
  }`;
}

function buildRaster64Wgsl(
  workOff: number,
  maxWorks: number,
  batch: number,
  strideVec4: number,
  mean: number,
  isPainterly: boolean,
): string {
  return /* wgsl */ `enable atomic_vec2u_min_max;
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var<storage, read> outBuf: array<u32>;
@group(0) @binding(2) var<storage, read> leaf: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> vis: array<atomic<vec2u>>;
@group(0) @binding(4) var<storage, read> state: array<u32>;
@group(0) @binding(5) var<storage, read_write> visRW: array<vec2u>;
@group(0) @binding(7) var<storage, read> activeTilesR: array<u32>;
@group(0) @binding(8) var<storage, read_write> tileHit: array<atomic<u32>>;
${buildShadeHelpersWgsl(batch, isPainterly)}
@compute @workgroup_size(64)
fn clear(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let packed = activeTilesR[wg.x];
  let px = ((packed & 0xffffu) << ${TILE_SHIFT}u) + (li & 31u);
  if (px >= g.size.x) { return; }
  let tileY = (packed >> 16u) << ${TILE_SHIFT}u;
  let maxY = min(tileY + ${TILE_SIZE}u, g.size.y);
  let stride = g.size.x;
  for (var py = tileY + (li >> 5u); py < maxY; py += 2u) {
    visRW[py * stride + px] = vec2u(0u);
  }
}
@compute @workgroup_size(${RASTER_WG_SIZE})
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nwg: vec3u, @builtin(local_invocation_index) li: u32) {
${buildProjectLoopWgsl(workOff, maxWorks, strideVec4, "atomicStoreMax(&vis[idx], vec2u(who, dBits));", true)}
}
@compute @workgroup_size(8, 8)
fn light(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  let tileIdx = wg.x;
  let maxTiles = ((g.size.x + ${TILE_MASK}u) >> ${TILE_SHIFT}u) * ((g.size.y + ${TILE_MASK}u) >> ${TILE_SHIFT}u);
  if (tileIdx >= min(state[4], maxTiles)) { return; }
  let packed = activeTilesR[tileIdx];
  let px = ((packed & 0xffffu) << ${TILE_SHIFT}u) + ((wg.y & 3u) << 3u) + lid.x;
  let py = ((packed >> 16u) << ${TILE_SHIFT}u) + ((wg.y >> 2u) << 3u) + lid.y;
  if (px >= g.size.x || py >= g.size.y) { return; }
  let at = py * g.size.x + px;
  let v = visRW[at];
  if (v.y == 0u) { return; }
  let R = (v.x & 0xffffffu) * ${FAR_LEAVES_REC}u;
  let j = v.x >> 24u;
  let info = outBuf[R + 3u];
  let many = (info >> 18u) & 0xffu;
  if (many == 0u) { return; }
  let sp = unpack2x16float(outBuf[R + 11u]);
  let seed = sp.y;
  let h8 = unpack2x16float(outBuf[R + 8u]);
  let c0 = unpack2x16float(outBuf[R + 4u]);
  let c1 = unpack2x16float(outBuf[R + 5u]);
  let c2 = unpack2x16float(outBuf[R + 6u]);
  let c3 = unpack2x16float(outBuf[R + 7u]);
  let M = mat3x3f(vec3f(c0, c1.x), vec3f(c1.y, c2), vec3f(c3, h8.x));
  let root = bitcast<vec3f>(vec3u(outBuf[R], outBuf[R + 1u], outBuf[R + 2u]));
${buildLightBodyWgsl(strideVec4, mean, "visRW[at].x")}
}
`;
}

function buildRaster32Wgsl(
  workOff: number,
  maxWorks: number,
  batch: number,
  strideVec4: number,
  mean: number,
  isPainterly: boolean,
): string {
  return /* wgsl */ `
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var<storage, read> outBuf: array<u32>;
@group(0) @binding(2) var<storage, read> leaf: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> visDepth: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read> state: array<u32>;
@group(0) @binding(5) var<storage, read_write> visWho: array<u32>;
@group(0) @binding(7) var<storage, read> visDepthR: array<u32>;
@group(0) @binding(9) var<storage, read> activeTilesR: array<u32>;
@group(0) @binding(10) var<storage, read_write> tileHit: array<atomic<u32>>;
@group(0) @binding(11) var<storage, read_write> visDepthClear: array<u32>;
${buildShadeHelpersWgsl(batch, isPainterly)}
@compute @workgroup_size(64)
fn clear(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let packed = activeTilesR[wg.x];
  let px = ((packed & 0xffffu) << ${TILE_SHIFT}u) + (li & 31u);
  if (px >= g.size.x) { return; }
  let tileY = (packed >> 16u) << ${TILE_SHIFT}u;
  let maxY = min(tileY + ${TILE_SIZE}u, g.size.y);
  let stride = g.size.x;
  for (var py = tileY + (li >> 5u); py < maxY; py += 2u) {
    visDepthClear[py * stride + px] = 0u;
  }
}
@compute @workgroup_size(${RASTER_WG_SIZE})
fn mainDepth(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nwg: vec3u, @builtin(local_invocation_index) li: u32) {
${buildProjectLoopWgsl(workOff, maxWorks, strideVec4, "atomicMax(&visDepth[idx], dBits);", true)}
}
@compute @workgroup_size(${RASTER_WG_SIZE})
fn mainWho(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nwg: vec3u, @builtin(local_invocation_index) li: u32) {
${buildProjectLoopWgsl(workOff, maxWorks, strideVec4, "if (dBits == visDepthR[idx]) { visWho[idx] = who; }", false)}
}
@compute @workgroup_size(8, 8)
fn light(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  let tileIdx = wg.x;
  let maxTiles = ((g.size.x + ${TILE_MASK}u) >> ${TILE_SHIFT}u) * ((g.size.y + ${TILE_MASK}u) >> ${TILE_SHIFT}u);
  if (tileIdx >= min(state[4], maxTiles)) { return; }
  let packed = activeTilesR[tileIdx];
  let px = ((packed & 0xffffu) << ${TILE_SHIFT}u) + ((wg.y & 3u) << 3u) + lid.x;
  let py = ((packed >> 16u) << ${TILE_SHIFT}u) + ((wg.y >> 2u) << 3u) + lid.y;
  if (px >= g.size.x || py >= g.size.y) { return; }
  let at = py * g.size.x + px;
  if (visDepthR[at] == 0u) { return; }
  let who = visWho[at];
  let R = (who & 0xffffffu) * ${FAR_LEAVES_REC}u;
  let j = who >> 24u;
  let info = outBuf[R + 3u];
  let many = (info >> 18u) & 0xffu;
  if (many == 0u) { return; }
  let sp = unpack2x16float(outBuf[R + 11u]);
  let seed = sp.y;
  let h8 = unpack2x16float(outBuf[R + 8u]);
  let c0 = unpack2x16float(outBuf[R + 4u]);
  let c1 = unpack2x16float(outBuf[R + 5u]);
  let c2 = unpack2x16float(outBuf[R + 6u]);
  let c3 = unpack2x16float(outBuf[R + 7u]);
  let M = mat3x3f(vec3f(c0, c1.x), vec3f(c1.y, c2), vec3f(c3, h8.x));
  let root = bitcast<vec3f>(vec3u(outBuf[R], outBuf[R + 1u], outBuf[R + 2u]));
${buildLightBodyWgsl(strideVec4, mean, "visWho[at]")}
}
`;
}

/**
 * Create the modular compute-driven far-tree leaf visibility renderer.
 * Only instantiated lazily on first activation of `detail.farMode === "leaves"`.
 */
export function createFarLeaves<TTree extends FarLeavesTreeRows = FarLeavesTreeRows>(ctx: FarLeavesContext<TTree>): FarLeavesController {
  // Destructure only live runtime handles so upload-once CPU arrays (`ctx.twigsArray`, `ctx.volBoxArray`,
  // `ctx.table.data`) are never retained by closures after GPU upload.
  const {
    renderer,
    group,
    look,
    cambiumMode: isCambium,
    cap,
    variantCount: V,
    speciesCount,
    treeRows,
    speciesRows,
    variantSizes,
    world,
    intoAir,
    treesAttr,
    treeFrameAttr,
    speciesAttr,
    treeFrameR,
    cambiumTwigsR,
    treeById,
    fitOf,
    boneWindVariant,
    toWorld,
    dirToWorld,
    dirToTree,
    cbSunWeightsNode,
    makeRotVec3Gpu,
    uSun,
    uSunTint,
    uShadeTint,
    uWeather,
    uStyle,
    uStyle2,
    uStyle3,
    uStyle4,
    uStyle5,
    uThrough,
    uWind,
    uTime,
    uDrawLeaves,
    variantGrowBoost,
    disposeOwned,
    letGoOfMaterial,
  } = ctx;
  const varTwigsCopy = ctx.varTwigsArray.slice(0, Math.max(1, V) * 4);
  const backend = renderer.backend as unknown as {
    device?: GPUDevice;
    createStorageAttribute?: (a: unknown) => void;
    createIndirectStorageAttribute?: (a: unknown) => void;
    destroyAttribute?: (a: unknown) => void;
    get?: (a: unknown) => { buffer?: GPUBuffer } | undefined;
  };
  const dev = backend?.device ?? null;
  const supports64 = Boolean(dev?.features?.has("atomic-vec2u-min-max" as GPUFeatureName));

  const gpuBuf = (attr: THREE.StorageBufferAttribute | THREE.IndirectStorageBufferAttribute): GPUBuffer => {
    let rec = backend.get?.(attr);
    if (!rec?.buffer) {
      if ((attr as unknown as { isIndirectStorageBufferAttribute?: boolean }).isIndirectStorageBufferAttribute) {
        backend.createIndirectStorageAttribute?.(attr);
      } else {
        backend.createStorageAttribute?.(attr);
      }
      rec = backend.get?.(attr);
    }
    return rec!.buffer!;
  };

  const freeAttr = (attr: THREE.BufferAttribute | null) => {
    if (!attr) return;
    attr.dispose();
    if (backend?.get?.(attr)?.buffer) backend.destroyAttribute?.(attr);
  };

  /** Allocate a StorageBufferAttribute backed ONLY on the GPU (zero JS TypedArray allocation). */
  const makeGpuOnlyAttr = (byteSize: number, itemSize: number, label: string): THREE.StorageBufferAttribute => {
    const attr = new THREE.StorageBufferAttribute(new Uint32Array(0), itemSize);
    attr.name = label;
    if (dev && backend.get) {
      const aligned = Math.max(4, Math.ceil(byteSize / 4) * 4);
      backend.get(attr)!.buffer = dev.createBuffer({ label, size: aligned, usage: GPU_STORAGE_USAGE });
    }
    return attr;
  };

  /** Resize a GPU-only StorageBufferAttribute in place so Three.js refreshes only its bind group (no pipeline recompile). */
  const resizeGpuOnlyAttr = (attr: THREE.StorageBufferAttribute, byteSize: number, label: string) => {
    freeAttr(attr);
    if (dev && backend.get) {
      const aligned = Math.max(4, Math.ceil(byteSize / 4) * 4);
      backend.get(attr)!.buffer = dev.createBuffer({ label, size: aligned, usage: GPU_STORAGE_USAGE });
    }
  };

  // Compute safe buffer capacities obeying WebGPU storage buffer binding limits.
  const totalVariantTwigs = Math.max(1, Math.floor(ctx.twigsArray.length / 20));
  let maxTwigsPerVar = 64;
  for (let v = 0; v < V; v++) {
    const n = Math.round(varTwigsCopy[v * 4 + 1] ?? 0);
    if (n > maxTwigsPerVar) maxTwigsPerVar = n;
  }
  const maxBindBytes = dev?.limits?.maxStorageBufferBindingSize ?? 134_217_728;
  // Cap at 65,534 so sentinel `0xffff` safely marks overflowed chunk slots.
  const maxJobs = Math.min(65534, Math.max(64, cap));
  // Size `outBuf = rec(maxTwigs * 80 B) + work(maxWorks * 4 B)` cleanly inside `maxBindBytes`.
  // In clump mode, scale budget by viewport pixel tier (`<= 1.2M px` phone/compact vs desktop) since
  // twig emission scales with `pxPerM²`, keeping >= 1.7× headroom above worst-case vistas while saving GPU RAM.
  const initSize = new THREE.Vector2();
  renderer.getDrawingBufferSize(initSize);
  const isCompactViewport = !isCambium && initSize.x * initSize.y > 0 && initSize.x * initSize.y <= 1_200_000;
  const budgetBytes = Math.min(maxBindBytes, isCambium ? 104_000_000 : isCompactViewport ? 12_800_000 : 16_000_000);
  const maxTwigsByLimit = Math.floor((budgetBytes * (isCambium ? 0.72 : 0.80)) / (FAR_LEAVES_REC * 4));
  const estTwigs = cap * maxTwigsPerVar;
  const maxTwigsCap = isCambium ? 930_000 : isCompactViewport ? 130_000 : 160_000;
  const minTwigsFloor = isCambium ? 32_768 : 16_384;
  const maxTwigs = Math.min(maxTwigsCap, Math.min(maxTwigsByLimit, Math.max(minTwigsFloor, estTwigs)));
  const maxWorksByLimit = Math.floor((budgetBytes - maxTwigs * FAR_LEAVES_REC * 4) / 4);
  const maxWorksCap = isCambium ? 7_200_000 : isCompactViewport ? 550_000 : 750_000;
  const maxWorks = Math.max(131_072, Math.min(maxWorksCap, Math.min(maxWorksByLimit, maxTwigs * 10)));
  const workOff = maxTwigs * FAR_LEAVES_REC;
  const maxChunks = Math.min(65_535, Math.max(512, Math.ceil((maxTwigs * 1.5) / CHUNK_SIZE)));
  // Raster indirect dispatch fits in 1D (`y = 1`, up to 2,097,120 batches) for compact courses and uses
  // fixed `y = 4` (up to 8,388,480 batches, linear in `wg.x`) for dense Cambium stands — zero `workArgs` pass.
  const maxWorks1D = Math.floor((65_535 * RASTER_WG_SIZE) / BATCH_SIZE);
  const rasterDispatchY = maxWorks <= maxWorks1D ? 1 : 4;
  const batchesPerWgRow = (rasterDispatchY * RASTER_WG_SIZE) / BATCH_SIZE;

  // Pack `jobs`, `chunks`, `perm`, and optional `volBox` into ONE GPU-only uint storage buffer (`jobsChunksAttr`)
  // so `place` stays strictly within WebGPU's 8-storage-buffer-per-stage limit with zero persistent CPU RAM.
  const hasVolTex = Boolean(ctx.volBoxArray && ctx.volSunTex && ctx.volMetaTex && ctx.uCambiumVolPack);
  const jobsU32 = maxJobs * 12;
  const chunksOff = jobsU32;
  const permOff = chunksOff + maxChunks;
  const volBoxOff = permOff + totalVariantTwigs;
  const volBoxU32 = hasVolTex ? Math.max(1, V) * 8 : 0;
  const jobsChunksTotal = volBoxOff + volBoxU32;

  const jobsChunksAttr = makeGpuOnlyAttr(jobsChunksTotal * 4, 1, "far-leaves-jobs-chunks");
  if (dev) {
    const jobsGpu = gpuBuf(jobsChunksAttr);
    const perm = buildTwigPermutation(varTwigsCopy, totalVariantTwigs, V);
    dev.queue.writeBuffer(jobsGpu, permOff * 4, perm);
    if (hasVolTex && ctx.volBoxArray && ctx.volBoxArray.length >= volBoxU32) {
      const vbU32 = new Uint32Array(ctx.volBoxArray.buffer, ctx.volBoxArray.byteOffset, volBoxU32);
      dev.queue.writeBuffer(jobsGpu, volBoxOff * 4, vbU32);
    }
  }
  const jobsChunksR = storage(jobsChunksAttr, "uint", jobsChunksTotal).toReadOnly();

  const outAttr = makeGpuOnlyAttr((workOff + maxWorks) * 4, 1, "far-leaves-out");
  const outW = storage(outAttr, "uint", workOff + maxWorks);

  // `state`: [0] workBatches, [1] recTwigs, [2] activeJobs, [3] activeChunks, [4] activeTiles,
  // [5..7] spare, [8..10] raster indirect dispatch (`[wgX, rasterDispatchY, 1]` at byte 32).
  const stateAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array(12), 1);
  const stateAtomic = storage(stateAttr, "uint", 12).toAtomic();

  const placeDispatchAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array([0, 1, 1]), 3);
  // Packed indirect args written by `tileCompact`:
  //   [0..2]  (byte 0):  `light` indirect dispatch `[activeTiles, 16, 1]` (sixteen 8×8 sub-tiles per 32×32 tile)
  //   [4..8]  (byte 16): resolve `drawIndexedIndirect` `[6, activeTiles, 0, 0, 0]`
  //   [9..11] (byte 36): next-frame `tileClear` indirect dispatch `[activeTiles, 1, 1]` (1 workgroup per 32×32 tile)
  const zeroLightDrawArgs = new Uint32Array([0, SUBTILES_PER_TILE, 1, 0, 6, 0, 0, 0, 0, 0, 1, 1]);
  const lightDrawArgsAttr = new THREE.IndirectStorageBufferAttribute(new Uint32Array(zeroLightDrawArgs), 1);

  // Per-variant static metadata for `treePrep` (`3 vec4f` per variant).
  const meanSizeSq = computeVariantMeanTwigSizeSq(varTwigsCopy, ctx.twigsArray, V);
  const varMetaArr = new Float32Array(Math.max(1, V) * 12);
  const fillVarMeta = (table: LeafTable) => {
    for (let v = 0; v < V; v++) {
      const f = varTwigsCopy[v * 4] ?? 0;
      const n = varTwigsCopy[v * 4 + 1] ?? 0;
      const sp = Math.round(varTwigsCopy[v * 4 + 3] ?? 0);
      const info0 = table.info[sp * 3] ?? [0, 0, 0.3, 0];
      const cal = table.calibration[sp] ?? [1.28, 1.0, 1.0, 1.15];
      const sz = variantSizes[v] ?? { height: 10, crownRadius: 4, isPalm: false };
      const growBoost = variantGrowBoost?.[v] ?? 1.0;
      const o = v * 12;
      varMetaArr[o] = f;
      varMetaArr[o + 1] = n;
      varMetaArr[o + 2] = sp;
      varMetaArr[o + 3] = meanSizeSq[v] ?? 0.25;
      varMetaArr[o + 4] = info0[1]; // L
      varMetaArr[o + 5] = info0[1] > 0 ? info0[3] / info0[1] : 0; // physical areaPerLeaf
      varMetaArr[o + 6] = cal[3] * growBoost; // nearGrow (>= ~2.8 px²)
      varMetaArr[o + 7] = cal[0] * growBoost; // peakGrow (~0.20 px²)
      varMetaArr[o + 8] = sz.height;
      varMetaArr[o + 9] = cal[1] * growBoost; // farGrow (<= ~0.015 px²)
      varMetaArr[o + 10] = cal[2]; // lightGain
      varMetaArr[o + 11] = sz.isPalm ? 1 : 0;
    }
  };
  fillVarMeta(ctx.table);

  // Uniforms shared by `place`.
  const uLeast = uniform(3);
  const uFastPlace = uniform(1);
  const uEye = uniform(new THREE.Vector3());
  const uPlanes = uniformArray(Array.from({ length: 6 }, () => new THREE.Vector4()), "vec4");
  // Plain loop (never an arrow closure) so `ctx` is never hoisted into `createFarLeaves`'s V8 context
  // and upload-once CPU arrays (`ctx.twigsArray`, `ctx.volBoxArray`, `ctx.table.data`) are GC'd immediately.
  const infoCount = Math.max(1, speciesCount * 3);
  const infoVecs: THREE.Vector4[] = new Array(infoCount);
  for (let k = 0; k < infoCount; k++) {
    const row = ctx.table.info[k] ?? [0, 0, 0.3, 0];
    infoVecs[k] = new THREE.Vector4(row[0], row[1], row[2], row[3]);
  }
  const uInfo = uniformArray(infoVecs, "vec4");

  // Local crown-volume sampler reading `volBox` from `jobsChunksR` (0 extra storage buffers!).
  const volSunTex = ctx.volSunTex;
  const volMetaTex = ctx.volMetaTex;
  const uCambiumVolPack = ctx.uCambiumVolPack;
  const sampleVolLocal = (vIdx: UInt, pGrown: Vec3, sunW: Vec4) => {
    if (!hasVolTex || !volSunTex || !volMetaTex || !uCambiumVolPack) {
      return { hasVol: float(0), volSun: float(1), volSky: float(1), crownDepth: float(0), volScatter: float(0) };
    }
    const vb = uint(volBoxOff).add(vIdx.mul(uint(8))).toConst();
    const lo = vec4(
      asFloat(uintBitsToFloat(jobsChunksR.element(vb))),
      asFloat(uintBitsToFloat(jobsChunksR.element(vb.add(uint(1))))),
      asFloat(uintBitsToFloat(jobsChunksR.element(vb.add(uint(2))))),
      asFloat(uintBitsToFloat(jobsChunksR.element(vb.add(uint(3))))),
    ).toConst();
    const span = vec3(
      asFloat(uintBitsToFloat(jobsChunksR.element(vb.add(uint(4))))),
      asFloat(uintBitsToFloat(jobsChunksR.element(vb.add(uint(5))))),
      asFloat(uintBitsToFloat(jobsChunksR.element(vb.add(uint(6))))),
    ).toConst();
    const pack = uCambiumVolPack as unknown as Vec4;
    const col = floor(float(vIdx).div(pack.x).add(1e-3));
    const offset = vec3(col.mul(16), 0, float(vIdx).sub(col.mul(pack.x)).mul(16));
    const dims = pack.yzw;
    const normP = pGrown.sub(lo.xyz).div(max(span, vec3(1e-3)));
    const inBoxY = smoothstep(float(-0.18), float(0.04), normP.y).mul(float(1).sub(smoothstep(float(0.98), float(1.18), normP.y)));
    const inBoxXZ = smoothstep(float(-0.22), float(0.02), min(normP.x, normP.z)).mul(float(1).sub(smoothstep(float(0.98), float(1.22), max(normP.x, normP.z))));
    const texel = clamp(normP.mul(vec3(16, 16, 16)), vec3(0.5), vec3(15.5, 15.5, 15.5)).add(offset);
    const uvw = texel.div(dims);
    const sunSample = texture3D(volSunTex, uvw, float(0));
    const metaSample = texture3D(volMetaTex, uvw, float(0));
    return {
      hasVol: lo.w.mul(inBoxY).mul(inBoxXZ),
      volSun: clamp(dot(sunSample, sunW), float(0.02), float(1.0)),
      volSky: metaSample.x,
      crownDepth: metaSample.y,
      volScatter: metaSample.z,
    };
  };

  // TSL `place` compute kernel: 8 storage buffers total (`treesR`, `variantsR`, `speciesR`,
  // `treeFrameR`, `cambiumTwigsR`, `jobsChunksR`, `outW`, `stateAtomic`), O(1) chunk lookup.
  const reach = 1.6;
  const placeCompute = computeKernel(
    Fn(() => {
      const chunkSlot = workgroupId.x.add(workgroupId.y.mul(uint(65535))).toConst();
      const totalChunks = atomicLoad(stateAtomic.element(uint(3))).toConst();
      If(chunkSlot.lessThan(totalChunks).and(chunkSlot.lessThan(uint(maxChunks))), () => {
        const packed = jobsChunksR.element(uint(chunksOff).add(chunkSlot)).toConst();
        const jobSlot = packed.bitAnd(uint(0xffff)).toConst();
        If(jobSlot.lessThan(uint(maxJobs)), () => {
        const rank = packed.shiftRight(uint(16)).mul(uint(CHUNK_SIZE)).add(localId.x).toConst();
        const jb = jobSlot.mul(uint(12)).toConst();
        const rd = (k: number): Float => asFloat(uintBitsToFloat(jobsChunksR.element(jb.add(uint(k)))));
        const keepThreads = uint(rd(2)).toConst();
        If(rank.lessThan(keepThreads), () => {
          const treeId = uint(rd(0)).toConst();
          const firstTwig = uint(rd(1)).toConst();
          const u0 = rd(3).toConst();
          const jGrow = rd(4).toConst();
          const jFade = rd(5).toConst();
          const jGain = rd(7).toConst();
          const jCome = rd(8).toConst();
          const nTwigsF = rd(9).toConst();

          const f1 = treeFrameR.element(treeId.mul(uint(3)).add(uint(1))).toConst();
          If(f1.z.greaterThan(0.001), () => {
            const T = treeById(1, treeId);
            if (T.early) for (const n of T.early) n.toStack();
            const at = jobsChunksR.element(uint(permOff).add(firstTwig.add(rank))).mul(uint(5)).toConst();
            const tw0 = asVec4(cambiumTwigsR.element(at)).toConst();
            const tw1 = asVec4(cambiumTwigsR.element(at.add(uint(1)))).toConst();
            const tw2 = asVec4(cambiumTwigsR.element(at.add(uint(2)))).toConst();
            const tw3 = asVec4(cambiumTwigsR.element(at.add(uint(3)))).toConst();
            const tw4 = asVec4(cambiumTwigsR.element(at.add(uint(4)))).toConst();
            const seed = tw2.w;

            const pv = min(floor(clamp(seed, 0, 0.9999).mul(3)), float(2));
            const info = uInfo.element(uint(T.vrow1.z.mul(3).add(pv))) as unknown as Vec4;
            const L = info.y.toConst();
            const whole = u0.mul(L).greaterThanEqual(uLeast).or(u0.greaterThanEqual(1)).toConst();
            const twigsKept = nTwigsF.mul(u0).mul(L).div(uLeast).toConst();
            const stays = select(whole, float(1), clamp(twigsKept.mul(1.1).sub(float(rank)).div(twigsKept.mul(0.1).add(1)), 0, 1)).toConst();
            const u = select(whole, u0, min(float(1), uLeast.div(max(L, float(1))))).toConst();
            const wants = select(u.greaterThanEqual(1), float(4096), u.mul(L).sub(fract(seed.mul(61.7)))).toConst();
            const n = min(wants.ceil(), L).toConst();
            const come = step(fract(seed.mul(29.7)).add(1e-6), jCome)
              .mul(step(fract(seed.mul(53.9)).add(1e-6), f1.z.mul(float(1).sub(f1.w))))
              .toConst();
            const S9 = T.srow(9);
            const retention = S9.z;
            const keep = step(float(0.5), smoothstep(float(1).sub(retention).sub(0.05), float(1).sub(retention).add(0.05), seed.mul(0.88).add(0.04)))
              .mul(uDrawLeaves);
            const size = tw0.w.mul(sqrt(come.mul(stays))).mul(keep).toConst();

            If(n.greaterThan(0).and(size.greaterThan(1e-4)), () => {
              const fit = fitOf(T);
              const fwd = normalize(tw1.xyz).toConst();
              const side = normalize(cross(tw2.xyz, fwd).add(vec3(1e-5, 0, 0))).toConst();
              const up = cross(fwd, side).toConst();
              const packedBone = floor(tw4.w);
              const shell = mod(packedBone, 256).div(255).toConst();
              const bw = boneWindVariant(T, tw0.xyz, vec2(floor(packedBone.div(256)), fract(tw4.w).div(0.99)));
              bw.early.toStack();
              const turn = makeRotVec3Gpu(bw.omegaHere);
              const foot = tw0.xyz.add(bw.dispVar).toConst();
              const worldPos = (q: Vec3) => toWorld(T, fit.point(q));
              const base = worldPos(foot).toConst();
              const H0 = 0.25;
              const colY = worldPos(foot.add(vec3(0, H0, 0))).sub(base).div(H0).toConst();
              const colX = dirToWorld(T, vec3(T.r3.z.mul(fit.across), float(0), float(0))).toConst();
              const colZ = dirToWorld(T, vec3(float(0), float(0), fit.across)).toConst();
              const col = (a: Vec3) => {
                const v = turn(a).toConst();
                return colX.mul(v.x).add(colY.mul(v.y)).add(colZ.mul(v.z)).toConst();
              };
              const colFwd = col(fwd);
              const mid = base.add(colFwd.mul(size.mul(info.z))).toConst();

              let leastP: Float = float(1e9);
              for (let p = 0; p < 6; p++) {
                const q = uPlanes.element(p) as unknown as Vec4;
                leastP = min(leastP, dot(q.xyz, mid).add(q.w));
              }
              If(leastP.greaterThan(size.mul(-reach)), () => {
                const slot = atomicAdd(stateAtomic.element(uint(1)), uint(1)).toConst();
                If(slot.lessThan(uint(maxTwigs)), () => {
                  const M0 = col(side).mul(size).toConst();
                  const M1 = col(up).mul(size).toConst();
                  const M2 = colFwd.mul(size).toConst();
                  const sunT = dirToTree(T, uSun as unknown as Vec3);
                  const sunW = cbSunWeightsNode(normalize(vec3(sunT.x.mul(T.r3.z), sunT.y, sunT.z))).toConst();
                  const cloud = (world.sun3d ? world.sun3d(mid) : world.sun ? world.sun(mid.xz) : float(1)).toConst();
                  const instSun = clamp(dot(tw3, sunW), 0.02, 1).toConst();
                  const core = mix(float(0.56), float(1.04), smoothstep(float(0.06), float(0.84), shell)).toConst();
                  const lit = (z: Float) => {
                    if (!isCambium && !hasVolTex) {
                      const clumpCore = mix(float(0.68), float(1.04), smoothstep(float(0.06), float(0.84), shell));
                      return {
                        sky: clamp(tw1.w.mul(clumpCore), 0.12, 1).toConst(),
                        sun: clamp(instSun, 0.04, 1).mul(cloud).toConst(),
                        scatter: tw1.w.mul(float(1).sub(tw1.w)).toConst(),
                      };
                    }
                    const vol = sampleVolLocal(uint(T.r3.w.add(0.5)), tw0.xyz.add(fwd.mul(tw0.w.mul(z))), sunW);
                    if (!isCambium) {
                      const clumpCore = mix(float(0.68), float(1.04), smoothstep(float(0.06), float(0.84), shell));
                      return {
                        sky: clamp(mix(tw1.w, vol.volSky, float(0.56)).mul(clumpCore), 0.12, 1).toConst(),
                        sun: clamp(mix(instSun, vol.volSun, float(0.66)), 0.04, 1).mul(cloud).toConst(),
                        scatter: float(vol.volScatter).toConst(),
                      };
                    }
                    return {
                      sky: clamp(mix(tw1.w, vol.volSky, float(0.56)).mul(core.mul(float(1).sub(vol.crownDepth.mul(0.22)))), 0.02, 1).toConst(),
                      sun: clamp(mix(instSun, vol.volSun, float(0.66)), 0.01, 1).mul(cloud).toConst(),
                      scatter: float(vol.volScatter).toConst(),
                    };
                  };
                  const singleLit = uFastPlace.greaterThanEqual(0.5).and(u0.lessThan(0.5)).toConst();
                  const l0 = lit(hasVolTex ? select(singleLit, info.z, float(0)) : float(0));
                  let l1Sky: Float = l0.sky;
                  let l1Sun: Float = l0.sun;
                  let l1Scat: Float = l0.scatter;
                  if (hasVolTex) {
                    const vSky = l0.sky.toVar();
                    const vSun = l0.sun.toVar();
                    const vScat = l0.scatter.toVar();
                    If(singleLit.not(), () => {
                      const l1r = lit(info.z.mul(2));
                      vSky.assign(l1r.sky);
                      vSun.assign(l1r.sun);
                      vScat.assign(l1r.scatter);
                    });
                    l1Sky = vSky;
                    l1Sun = vSun;
                    l1Scat = vScat;
                  }
                  const scatter = pow(shell, float(1.25)).mul(0.14).add(l0.scatter.add(l1Scat).mul(0.05));
                  const lift = colY.y;
                  const S0 = T.srow(0);
                  const S2 = T.srow(2);
                  const S12 = T.srow(12);
                  const S13 = T.srow(13);
                  const gain = isCambium
                    ? mix(vec3(1.14), S0.xyz.mul(T.r2.xyz).mul(1.12).div(max(S12.xyz, vec3(0.04))), max(S13.w, S9.w)).toConst()
                    : S0.xyz.mul(T.r2.xyz).toConst();
                  const auxCol = isCambium ? S13.xyz : S2.xyz;
                  const lobe = normalize(dirToWorld(T, fit.normal(turn(tw4.xyz)))).toConst();
                  const rel = base.sub(uEye).toConst();

                  const o = slot.mul(uint(FAR_LEAVES_REC)).toConst();
                  const put = (k: number, v: UInt) => outW.element(o.add(uint(k))).assign(v);
                  put(0, asUInt(floatBitsToUint(rel.x)));
                  put(1, asUInt(floatBitsToUint(rel.y)));
                  put(2, asUInt(floatBitsToUint(rel.z)));
                  put(3, uint(info.x).bitAnd(uint(0x3ffff))
                    .bitOr(uint(L).bitAnd(uint(0xff)).shiftLeft(uint(18)))
                    .bitOr(uint(clamp(cloud, 0, 1).mul(63).add(0.5)).bitAnd(uint(0x3f)).shiftLeft(uint(26))));
                  put(4, packHalves(M0.x, M0.y));
                  put(5, packHalves(M0.z, M1.x));
                  put(6, packHalves(M1.y, M1.z));
                  put(7, packHalves(M2.x, M2.y));
                  put(8, packHalves(M2.z, wants));
                  put(9, packDirection(lobe));
                  put(10, packHalves(l0.sky, l0.sun));
                  put(11, packHalves(scatter, seed));
                  put(12, packHalves(gain.x, gain.y));
                  put(13, packHalves(gain.z, l1Sky));
                  put(14, packTens(sqrt(auxCol.max(0).div(4)), uint(0)));
                  put(15, packHalves(l1Sun, l0.sky));
                  put(16, packHalves(jGrow, max(jFade.mul(u).mul(L), float(0.02))));
                  put(17, packHalves(jGain, S0.w));
                  put(18, packHalves(fit.crownUp.div(max(lift, float(1e-3))), info.z.mul(2)));
                  put(19, asUInt(floatBitsToUint(clamp(float(1).div(u0), 1, 4))));

                  const nb = uint(n).add(uint(BATCH_SIZE - 1)).div(uint(BATCH_SIZE)).toConst();
                  const w0 = atomicAdd(stateAtomic.element(uint(0)), nb).toConst();
                  const endRaw = w0.add(nb).toConst();
                  const endBatches = select(endRaw.lessThan(uint(maxWorks)), endRaw, uint(maxWorks)).toConst();
                  const prevWg = w0.add(uint(batchesPerWgRow - 1)).div(uint(batchesPerWgRow)).toConst();
                  const nextWg = endBatches.add(uint(batchesPerWgRow - 1)).div(uint(batchesPerWgRow)).toConst();
                  If(nextWg.greaterThan(prevWg), () => {
                    atomicMax(stateAtomic.element(uint(8)), nextWg);
                  });
                  Loop({ start: uint(0), end: nb, type: "uint", condition: "<" }, ({ i: kb }) => {
                    If(w0.add(kb).lessThan(uint(maxWorks)), () => {
                      outW.element(uint(workOff).add(w0.add(kb))).assign(slot.bitOr(kb.shiftLeft(uint(24))));
                    });
                  });
                });
              });
            });
          });
        });
        });
      });
    })(),
    [CHUNK_SIZE, 1, 1],
  );
  (placeCompute as unknown as { dispatchSize: THREE.IndirectStorageBufferAttribute }).dispatchSize = placeDispatchAttr;

  // Static raw WebGPU buffers & asynchronously compiled screen-independent compute pipelines.
  const faults: string[] = [];
  let disposed = false;
  let treePrepPipe: GPUComputePipeline | null = null;
  let tileCompactPipe: GPUComputePipeline | null = null;
  let uniformBuf: GPUBuffer | null = null;
  let varMetaB: GPUBuffer | null = null;
  let leafB: GPUBuffer | null = null;
  let zeroLightDrawArgsB: GPUBuffer | null = null;
  const zeroDispatch = new Uint32Array([0, 1, 1]);
  const zeroState = new Uint32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, rasterDispatchY, 1, 0]);
  const isPainterly = look !== "real";
  let curGrade: FarLeavesGradeFn | null = ctx.grade ?? null;
  let bindTreePrep: GPUBindGroup | null = null;
  let bindTreePrepSrc: { trees: GPUBuffer; frame: GPUBuffer; species: GPUBuffer; jobs: GPUBuffer; state: GPUBuffer; dispatch: GPUBuffer; lightDraw: GPUBuffer } | null = null;

  const trackShaderModule = (code: string, label: string): GPUShaderModule => {
    const mod = dev!.createShaderModule({ label, code });
    mod.getCompilationInfo?.().then((info) => {
      for (const m of info.messages) {
        if (m.type === "error") faults.push(`${label}:${m.lineNum}: ${m.message}`);
      }
    });
    return mod;
  };

  if (dev) {
    dev.pushErrorScope("validation");
    const prepMod = trackShaderModule(buildTreePrepWgsl(), "far-leaves-prep");
    const tileCompactMod = trackShaderModule(buildTileCompactWgsl(), "far-leaves-tile-compact");
    void Promise.all([
      dev.createComputePipelineAsync({ layout: "auto", compute: { module: prepMod, entryPoint: "main" } }),
      dev.createComputePipelineAsync({ layout: "auto", compute: { module: tileCompactMod, entryPoint: "main" } }),
    ]).then(
      ([pPrep, pCompact]) => {
        if (disposed) return;
        treePrepPipe = pPrep;
        tileCompactPipe = pCompact;
      },
      (err) => {
        if (!disposed) faults.push(String(err).slice(0, 1000));
      },
    );
    dev.popErrorScope().then((e) => { if (e) faults.push(e.message.slice(0, 1000)); });

    uniformBuf = dev.createBuffer({ size: COMBINED_UNIFORM_BYTES, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    varMetaB = dev.createBuffer({ size: varMetaArr.byteLength, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
    dev.queue.writeBuffer(varMetaB, 0, varMetaArr);
    leafB = dev.createBuffer({ size: Math.max(16, ctx.table.data.byteLength), usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
    dev.queue.writeBuffer(leafB, 0, ctx.table.data);
    zeroLightDrawArgsB = dev.createBuffer({ size: zeroLightDrawArgs.byteLength, usage: GPU_BUF_COPY_SRC | GPU_BUF_COPY_DST });
    dev.queue.writeBuffer(zeroLightDrawArgsB, 0, zeroLightDrawArgs);
  }

  // Screen-independent compute pipelines cached once per `(mode, mean)` — never recompiled on resize.
  interface ModePipes {
    ready: boolean;
    pipeClear: GPUComputePipeline | null;
    pipe64: GPUComputePipeline | null;
    pipe32d: GPUComputePipeline | null;
    pipe32w: GPUComputePipeline | null;
    pipeLight: GPUComputePipeline | null;
  }
  const pipeCache = new Map<string, ModePipes>();
  const getModePipes = (mode: "64bit" | "32bit", mean: number): ModePipes => {
    const key = `${mode}:${mean}`;
    let mp = pipeCache.get(key);
    if (mp) return mp;
    mp = { ready: !dev, pipeClear: null, pipe64: null, pipe32d: null, pipe32w: null, pipeLight: null };
    pipeCache.set(key, mp);
    if (dev) {
      const is32 = mode === "32bit";
      dev.pushErrorScope("validation");
      const strideVec4 = LEAF_STRIDE_FLOATS / 4;
      const code = is32
        ? buildRaster32Wgsl(workOff, maxWorks, BATCH_SIZE, strideVec4, mean, isPainterly)
        : buildRaster64Wgsl(workOff, maxWorks, BATCH_SIZE, strideVec4, mean, isPainterly);
      const mod = trackShaderModule(code, is32 ? "far-leaves-32" : "far-leaves-64");
      const target = mp;
      const compiling = is32
        ? Promise.all([
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "clear" } }),
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "mainDepth" } }),
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "mainWho" } }),
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "light" } }),
          ]).then(([pClr, pD, pW, pL]) => {
            if (disposed) return;
            target.pipeClear = pClr;
            target.pipe32d = pD;
            target.pipe32w = pW;
            target.pipeLight = pL;
            target.ready = true;
          })
        : Promise.all([
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "clear" } }),
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "main" } }),
            dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod, entryPoint: "light" } }),
          ]).then(([pClr, p64, pL]) => {
            if (disposed) return;
            target.pipeClear = pClr;
            target.pipe64 = p64;
            target.pipeLight = pL;
            target.ready = true;
          });
      void compiling.catch((err) => { if (!disposed) faults.push(String(err).slice(0, 1000)); });
      dev.popErrorScope().then((e) => { if (e) faults.push(e.message.slice(0, 1000)); });
    }
    return mp;
  };

  // Screen-resolution & mode-dependent state (`screenState`): resized in place on `(w, h)` changes
  // without recreating `mat`/`geo`/`mesh` or recompiling any render/compute pipelines.
  interface ScreenState {
    w: number;
    h: number;
    mode: "64bit" | "32bit";
    mean: number;
    pipes: ModePipes;
    visAttr: THREE.StorageBufferAttribute | null;
    visDepthAttr: THREE.StorageBufferAttribute | null;
    visWhoAttr: THREE.StorageBufferAttribute | null;
    activeTilesAttr: THREE.StorageBufferAttribute;
    visR: UVec2ReadStorage | null;
    visDepthR: UIntReadStorage | null;
    visWhoR: UIntReadStorage | null;
    activeTilesR: UIntReadStorage;
    tileHitB: GPUBuffer | null;
    numTiles: number;
    numTileVec4: number;
    hasDirtyTiles: boolean;
    bindClear: GPUBindGroup | null;
    bind64: GPUBindGroup | null;
    bind32d: GPUBindGroup | null;
    bind32w: GPUBindGroup | null;
    bindTileCompact: GPUBindGroup | null;
    bindLight: GPUBindGroup | null;
    mat: THREE.MeshBasicNodeMaterial;
    geo: THREE.BufferGeometry;
    mesh: THREE.Mesh;
  }

  const uBufSize = uniform(new THREE.Vector2(1, 1));
  const uReversed = uniform(1);
  const uInvRotProj = uniform(new THREE.Matrix4());
  const tmpDrawSize = new THREE.Vector2();
  let lastMainCamera: THREE.Camera | null = null;
  let lastPassedW = 0;
  let lastPassedH = 0;
  let observedRenderW = 0;
  let observedRenderH = 0;

  let screen: ScreenState | null = null;

  const disposeScreen = (st: ScreenState | null) => {
    if (!st) return;
    group.remove(st.mesh);
    letGoOfMaterial?.(st.mat);
    st.mat.dispose();
    st.geo.dispose();
    freeAttr(st.visAttr);
    freeAttr(st.visDepthAttr);
    freeAttr(st.visWhoAttr);
    freeAttr(st.activeTilesAttr);
    st.tileHitB?.destroy();
  };

  // Resolve overlay material: renders ONLY active 32×32 screen-tile quads via `drawIndexedIndirect`
  // reading packed colour + depth directly from the merged visibility buffer (`vis` in 64-bit,
  // `visDepth` + `visWho` in 32-bit; zero separate colour buffer). Applies optional `curGrade` + `world.air`.
  const buildResolveMaterial = (
    is32: boolean,
    visR: UVec2ReadStorage | null,
    visDepthR: UIntReadStorage | null,
    visWhoR: UIntReadStorage | null,
    activeTilesR: UIntReadStorage,
  ): THREE.MeshBasicNodeMaterial => {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: !world.air, depthTest: true, depthWrite: true });
    const packed = activeTilesR.element(instanceIndex).toConst();
    const tx = float(packed.bitAnd(uint(0xffff)));
    const ty = float(packed.shiftRight(uint(16)));
    const x0 = tx.mul(TILE_SIZE);
    const x1 = min(x0.add(TILE_SIZE), uBufSize.x);
    const y0 = ty.mul(TILE_SIZE);
    const y1 = min(y0.add(TILE_SIZE), uBufSize.y);
    const u = mix(x0, x1, positionGeometry.x).div(uBufSize.x);
    const v = mix(y0, y1, positionGeometry.y).div(uBufSize.y);
    mat.vertexNode = vec4(u.mul(2).sub(1), float(1).sub(v.mul(2)), float(0.5), float(1));
    const pxX = uint(clamp(floor(screenUV.x.mul(uBufSize.x)), float(0), uBufSize.x.sub(1))).toConst();
    const pxY = uint(clamp(floor(screenUV.y.mul(uBufSize.y)), float(0), uBufSize.y.sub(1))).toConst();
    const dotAt = pxY.mul(uint(uBufSize.x)).add(pxX).toConst();
    const visSample = is32 ? null : visR!.element(dotAt).toConst();
    const dNode = (is32 ? visDepthR!.element(dotAt) : visSample!.y).toConst();
    const colBits = is32 ? visWhoR!.element(dotAt) : visSample!.x;
    const dFloat = asFloat(uintBitsToFloat(dNode));
    const ndcZ = select(uReversed.greaterThan(0.5), dFloat, float(1).sub(dFloat));

    const grade = curGrade;
    const needsWorld = Boolean(world.air || grade);
    mat.fragmentNode = Fn(() => {
      Discard(dNode.equal(uint(0)));
      const rawCol = unpackTens(colBits).pow2().mul(4);
      if (!needsWorld) return vec4(rawCol, 1);
      const ndcX = screenUV.x.mul(2).sub(1);
      const ndcY = float(1).sub(screenUV.y.mul(2));
      const clipPos = vec4(ndcX, ndcY, ndcZ, 1);
      const relH = uInvRotProj.mul(clipPos);
      const worldPos = relH.xyz.div(relH.w).add(uEye);
      const graded = grade ? grade(rawCol, worldPos) : rawCol;
      return vec4(world.air ? intoAir(graded, worldPos) : graded, 1);
    })();
    mat.depthNode = ndcZ;
    mat.name = is32 ? "trees-far-leaves-32" : "trees-far-leaves-64";
    return mat;
  };

  const buildScreen = (w: number, h: number, mode: "64bit" | "32bit", mean: number): ScreenState => {
    const is32 = mode === "32bit";
    const pixels = Math.max(1, w * h);
    const numTiles = Math.max(1, Math.ceil(w / TILE_SIZE) * Math.ceil(h / TILE_SIZE));
    const numTileVec4 = Math.max(1, Math.ceil(numTiles / 4));
    const visAttr = is32 ? null : makeGpuOnlyAttr(pixels * 8, 2, "far-leaves-vis");
    const visR = visAttr ? storage(visAttr, "uvec2", 0).toReadOnly() : null;
    const visDepthAttr = is32 ? makeGpuOnlyAttr(pixels * 4, 1, "far-leaves-vis-depth") : null;
    const visDepthR = visDepthAttr ? storage(visDepthAttr, "uint", 0).toReadOnly() : null;
    const visWhoAttr = is32 ? makeGpuOnlyAttr(pixels * 4, 1, "far-leaves-vis-who") : null;
    const visWhoR = visWhoAttr ? storage(visWhoAttr, "uint", 0).toReadOnly() : null;
    const activeTilesAttr = makeGpuOnlyAttr(numTiles * 4, 1, "far-leaves-active-tiles");
    const activeTilesR = storage(activeTilesAttr, "uint", 0).toReadOnly();
    const tileHitB = dev ? dev.createBuffer({ size: Math.max(16, numTileVec4 * 16), usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST }) : null;
    const pipes = getModePipes(mode, mean);

    const mat = buildResolveMaterial(is32, visR, visDepthR, visWhoR, activeTilesR);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 2, 1, 0, 3, 2]), 1));
    geo.setIndirect(lightDrawArgsAttr, 16);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.name = mat.name;
    mesh.renderOrder = 0;
    mesh.visible = false;
    // Observe the actual scene render-target size (e.g. TAA half-res `share = 0.67` vs `1.0`)
    // so the visibility buffer tracks exact 1:1 viewport dimensions across dynamic resizes.
    mesh.onBeforeRender = (r, _sc, cam) => {
      if (!mesh.visible || cam !== lastMainCamera) return;
      const rt = r.getRenderTarget();
      r.getDrawingBufferSize(tmpDrawSize);
      if (rt && rt.width > 0 && rt.height > 0) {
        // Ignore small auxiliary/inset targets rendered with the main camera; only track scaled main targets (e.g. TAA).
        if (tmpDrawSize.x > 0 && tmpDrawSize.y > 0 && (rt.width < tmpDrawSize.x * 0.4 || rt.height < tmpDrawSize.y * 0.4)) return;
        observedRenderW = rt.width;
        observedRenderH = rt.height;
      } else if (tmpDrawSize.x > 0 && tmpDrawSize.y > 0) {
        observedRenderW = tmpDrawSize.x;
        observedRenderH = tmpDrawSize.y;
      }
    };
    group.add(mesh);

    return {
      w,
      h,
      mode,
      mean,
      pipes,
      visAttr,
      visDepthAttr,
      visWhoAttr,
      activeTilesAttr,
      visR,
      visDepthR,
      visWhoR,
      activeTilesR,
      tileHitB,
      numTiles,
      numTileVec4,
      hasDirtyTiles: false,
      bindClear: null,
      bind64: null,
      bind32d: null,
      bind32w: null,
      bindTileCompact: null,
      bindLight: null,
      mat,
      geo,
      mesh,
    };
  };

  const resolveMode = (requested: FarLeavesDetail["mode"]): "64bit" | "32bit" => {
    if (requested === "32bit") return "32bit";
    if (requested === "64bit") return supports64 ? "64bit" : "32bit";
    return supports64 ? "64bit" : "32bit";
  };

  const ensureScreen = (reqW: number, reqH: number, mode: "64bit" | "32bit", mean: number): ScreenState => {
    const scale = Math.min(1, MAX_SCREEN_W / Math.max(1, reqW), MAX_SCREEN_H / Math.max(1, reqH));
    const w = Math.max(1, Math.round(Math.max(1, reqW) * scale));
    const h = Math.max(1, Math.round(Math.max(1, reqH) * scale));
    const clampedMean = Math.max(1, Math.min(4, Math.round(mean)));
    if (screen && screen.mode === mode) {
      if (screen.w !== w || screen.h !== h) {
        const pixels = Math.max(1, w * h);
        const numTiles = Math.max(1, Math.ceil(w / TILE_SIZE) * Math.ceil(h / TILE_SIZE));
        const numTileVec4 = Math.max(1, Math.ceil(numTiles / 4));
        if (screen.visAttr) resizeGpuOnlyAttr(screen.visAttr, pixels * 8, "far-leaves-vis");
        if (screen.visDepthAttr) resizeGpuOnlyAttr(screen.visDepthAttr, pixels * 4, "far-leaves-vis-depth");
        if (screen.visWhoAttr) resizeGpuOnlyAttr(screen.visWhoAttr, pixels * 4, "far-leaves-vis-who");
        resizeGpuOnlyAttr(screen.activeTilesAttr, numTiles * 4, "far-leaves-active-tiles");
        screen.tileHitB?.destroy();
        screen.tileHitB = dev ? dev.createBuffer({ size: Math.max(16, numTileVec4 * 16), usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST }) : null;
        screen.w = w;
        screen.h = h;
        screen.numTiles = numTiles;
        screen.numTileVec4 = numTileVec4;
        screen.hasDirtyTiles = false;
        screen.bindClear = screen.bind64 = screen.bind32d = screen.bind32w = screen.bindTileCompact = screen.bindLight = null;
        uBufSize.value.set(w, h);
      }
      if (screen.mean !== clampedMean) {
        screen.mean = clampedMean;
        screen.pipes = getModePipes(mode, clampedMean);
        screen.bindClear = screen.bind64 = screen.bind32d = screen.bind32w = screen.bindLight = null;
      }
      return screen;
    }
    const wasVisible = screen?.mesh.visible ?? false;
    disposeScreen(screen);
    screen = buildScreen(w, h, mode, clampedMean);
    screen.mesh.visible = wasVisible;
    uBufSize.value.set(w, h);
    return screen;
  };

  // Start with a minimal 1x1 screen state (real dimensions allocated once pipelines settle & render target is observed).
  ensureScreen(1, 1, resolveMode(ctx.initialMode ?? "auto"), ctx.initialMean ?? 1);

  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const rotProj = new THREE.Matrix4();
  const uniformBytes = new ArrayBuffer(COMBINED_UNIFORM_BYTES);
  const prepU32 = new Uint32Array(uniformBytes, 0, PREP_UNIFORM_BYTES / 4);
  const prepF32 = new Float32Array(uniformBytes, 0, PREP_UNIFORM_BYTES / 4);
  const rasterF32 = new Float32Array(uniformBytes, RASTER_UNIFORM_OFFSET, RASTER_UNIFORM_BYTES / 4);
  const rasterU32 = new Uint32Array(uniformBytes, RASTER_UNIFORM_OFFSET, RASTER_UNIFORM_BYTES / 4);
  const lookModeCode = look === "real" ? 0 : look === "painterly" || look === "sculpted" ? 1 : 2;
  let curTableSize = ctx.table.texSize;
  let curLeafCount = ctx.table.count;

  // Single-pass batching hooks: record `clear` + `treePrep` before `placeCompute` and
  // `raster` + `tileCompact` + `light` after `placeCompute` inside the host's existing
  // `GPUComputePassEncoder` (collapsing 3 extra `queue.submit()` calls/frame to 0).
  let batchGroupKey: unknown = null;
  let batchSt: ScreenState | null = null;
  let batchActiveN = 0;
  let batchDidBefore = false;
  let batchDidAfter = false;

  const recordBeforePlace = (pass: GPUComputePassEncoder, st: ScreenState, activeN: number) => {
    if (st.hasDirtyTiles) {
      pass.setPipeline(st.pipes.pipeClear!);
      pass.setBindGroup(0, st.bindClear!);
      pass.dispatchWorkgroupsIndirect(gpuBuf(lightDrawArgsAttr), 36);
    }
    pass.setPipeline(treePrepPipe!);
    pass.setBindGroup(0, bindTreePrep!);
    pass.dispatchWorkgroups(Math.ceil(activeN / 64));
  };

  const recordAfterPlace = (pass: GPUComputePassEncoder, st: ScreenState) => {
    const stateGpu = gpuBuf(stateAttr);
    const lightDrawArgsGpu = gpuBuf(lightDrawArgsAttr);
    if (st.mode === "64bit") {
      pass.setPipeline(st.pipes.pipe64!);
      pass.setBindGroup(0, st.bind64!);
      pass.dispatchWorkgroupsIndirect(stateGpu, 32);
    } else {
      pass.setPipeline(st.pipes.pipe32d!);
      pass.setBindGroup(0, st.bind32d!);
      pass.dispatchWorkgroupsIndirect(stateGpu, 32);
      pass.setPipeline(st.pipes.pipe32w!);
      pass.setBindGroup(0, st.bind32w!);
      pass.dispatchWorkgroupsIndirect(stateGpu, 32);
    }
    pass.setPipeline(tileCompactPipe!);
    pass.setBindGroup(0, st.bindTileCompact!);
    pass.dispatchWorkgroups(Math.ceil(st.numTileVec4 / 128));
    pass.setPipeline(st.pipes.pipeLight!);
    pass.setBindGroup(0, st.bindLight!);
    pass.dispatchWorkgroupsIndirect(lightDrawArgsGpu, 0);
    st.hasDirtyTiles = true;
  };

  const placeNode = placeCompute as unknown as {
    updateBeforeType: THREE.NodeUpdateType;
    updateAfterType: THREE.NodeUpdateType;
    getUpdateBeforeType: () => THREE.NodeUpdateType;
    getUpdateAfterType: () => THREE.NodeUpdateType;
    updateBefore: () => void;
    updateAfter: () => void;
  };
  placeNode.updateBeforeType = THREE.NodeUpdateType.OBJECT;
  placeNode.updateAfterType = THREE.NodeUpdateType.OBJECT;
  // Override `ComputeNode.prototype.getUpdateBeforeType` which otherwise suppresses `updateBefore` when `frame.compute === this`.
  placeNode.getUpdateBeforeType = () => THREE.NodeUpdateType.OBJECT;
  placeNode.getUpdateAfterType = () => THREE.NodeUpdateType.OBJECT;
  placeNode.updateBefore = () => {
    if (!batchSt || !dev) return;
    const groupGPU = backend.get?.(batchGroupKey) as { passEncoderGPU?: GPUComputePassEncoder; currentPipeline?: unknown } | undefined;
    const pass = groupGPU?.passEncoderGPU;
    if (!pass) return;
    batchDidBefore = true;
    recordBeforePlace(pass, batchSt, batchActiveN);
    groupGPU.currentPipeline = null;
  };
  placeNode.updateAfter = () => {
    if (!batchSt || !batchDidBefore || !dev) return;
    const groupGPU = backend.get?.(batchGroupKey) as { passEncoderGPU?: GPUComputePassEncoder; currentPipeline?: unknown } | undefined;
    const pass = groupGPU?.passEncoderGPU;
    if (!pass) return;
    batchDidAfter = true;
    recordAfterPlace(pass, batchSt);
    groupGPU.currentPipeline = null;
  };

  const prepareFrame = ({ camera, activeN, width, height, pxPerM, reversedDepth, detail, twigReach, drawLeaves }: FarLeavesDrawParams): { st: ScreenState; mock: boolean } | null => {
    if (disposed) return null;
    lastMainCamera = camera;
    if (width !== lastPassedW || height !== lastPassedH) {
      lastPassedW = width;
      lastPassedH = height;
      observedRenderW = 0;
      observedRenderH = 0;
    }
    const reqMode = resolveMode(detail.mode);
    const reqMean = Math.max(1, Math.min(4, Math.round(detail.mean)));
    const reqPipes = getModePipes(reqMode, reqMean);
    // While async compute pipelines are still compiling:
    // - on initial startup (no ready screen yet), keep the minimal 1×1 target so dabs remain visible and
    //   no wasted full-res buffer is allocated before `onBeforeRender` observes the real render target;
    // - on runtime `mode`/`mean` switches, keep rendering seamlessly with the already-ready previous
    //   pipelines until the newly requested pipelines settle (zero frozen stale frame or vanishing trees).
    if (dev && (!treePrepPipe || !tileCompactPipe)) {
      if (!screen || screen.mode !== reqMode || screen.mean !== reqMean) ensureScreen(1, 1, reqMode, reqMean);
      return null;
    }
    let activeMode = reqMode;
    let activeMean = reqMean;
    if (dev && !reqPipes.ready) {
      if (screen && screen.pipes.ready) {
        activeMode = screen.mode;
        activeMean = screen.mean;
      } else {
        if (!screen || screen.mode !== reqMode || screen.mean !== reqMean) ensureScreen(1, 1, reqMode, reqMean);
        return null;
      }
    }

    const targetW = observedRenderW > 0 ? observedRenderW : width;
    const targetH = observedRenderH > 0 ? observedRenderH : height;
    const st = ensureScreen(targetW, targetH, activeMode, activeMean);
    uBufSize.value.set(st.w, st.h);
    uReversed.value = reversedDepth ? 1 : 0;

    uEye.value.setFromMatrixPosition(camera.matrixWorld);
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    rotProj.copy(camera.matrixWorldInverse).setPosition(0, 0, 0);
    rotProj.premultiply(camera.projectionMatrix);
    uInvRotProj.value.copy(rotProj).invert();
    frustum.setFromProjectionMatrix(pv, THREE.WebGPUCoordinateSystem, reversedDepth);
    for (let i = 0; i < 6; i++) {
      const p = frustum.planes[i];
      (uPlanes.array[i] as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant);
    }
    uLeast.value = Math.max(1, detail.least);
    uFastPlace.value = detail.fastPlace ? 1 : 0;

    if (!dev) return { st, mock: true };

    const pipes = st.pipes;
    const clearBuf = st.mode === "32bit" ? gpuBuf(st.visDepthAttr!) : gpuBuf(st.visAttr!);
    const stateGpu = gpuBuf(stateAttr);
    const lightDrawArgsGpu = gpuBuf(lightDrawArgsAttr);
    const activeTilesGpu = gpuBuf(st.activeTilesAttr);
    if (!st.bindClear) {
      st.bindClear = dev.createBindGroup({
        layout: pipes.pipeClear!.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
          { binding: st.mode === "32bit" ? 9 : 7, resource: { buffer: activeTilesGpu } },
          { binding: st.mode === "32bit" ? 11 : 5, resource: { buffer: clearBuf } },
        ],
      });
    }
    if (activeN <= 0 || !drawLeaves) {
      dev.queue.writeBuffer(stateGpu, 0, zeroState);
      if (st.hasDirtyTiles) {
        const enc = dev.createCommandEncoder({ label: "far-leaves-clear-empty" });
        const pClr = enc.beginComputePass({ label: "leaves clear" });
        pClr.setPipeline(pipes.pipeClear!);
        pClr.setBindGroup(0, st.bindClear);
        pClr.dispatchWorkgroupsIndirect(lightDrawArgsGpu, 36);
        pClr.end();
        enc.copyBufferToBuffer(zeroLightDrawArgsB!, 0, lightDrawArgsGpu, 0, zeroLightDrawArgs.byteLength);
        dev.queue.submit([enc.finish()]);
        st.hasDirtyTiles = false;
      } else {
        dev.queue.writeBuffer(lightDrawArgsGpu, 0, zeroLightDrawArgs);
      }
      return null;
    }

    // Upload `uPrep` uniform buffer (64 bytes).
    const reachClamped = Math.min(1, Math.max(0.05, twigReach));
    const invReachM1 = 1 / reachClamped - 1;
    const stretched = (d: number) => d + Math.max(d - 12, 0) * invReachM1;
    prepU32[0] = activeN;
    prepU32[1] = maxJobs;
    prepU32[2] = maxChunks;
    prepU32[3] = (isCambium ? 1 : 0) | (drawLeaves ? 2 : 0) | (detail.impostorPx <= 0 ? 4 : 0);
    prepF32[4] = isCambium ? stretched(detail.band[0]) : detail.band[0];
    prepF32[5] = isCambium ? stretched(detail.band[1]) : detail.band[1];
    prepF32[6] = detail.to;
    prepF32[7] = pxPerM;
    prepF32[8] = detail.leafPx;
    prepF32[9] = detail.leafFrom;
    prepF32[10] = detail.leafMost;
    prepF32[11] = detail.least;
    prepU32[12] = chunksOff;
    prepU32[13] = speciesRows;
    prepU32[14] = treeRows;
    prepF32[15] = invReachM1;

    // Pack raster/shading uniform block `G` (256 bytes at offset 256) and upload both in one call.
    rasterF32.set(rotProj.elements, 0);
    const setV3 = (o: number, v: THREE.Vector3, w: number) => {
      rasterF32[o] = v.x; rasterF32[o + 1] = v.y; rasterF32[o + 2] = v.z; rasterF32[o + 3] = w;
    };
    setV3(16, uEye.value, 0);
    setV3(20, uSun.value, 0);
    setV3(24, uSunTint.value, 0);
    setV3(28, uShadeTint.value, 0);
    rasterF32[32] = uWeather.value.x;
    rasterF32[33] = uWeather.value.y;
    rasterF32[34] = uStyle2.value.y;
    rasterF32[35] = lookModeCode;
    rasterU32[36] = st.w;
    rasterU32[37] = st.h;
    rasterU32[38] = 0; // own = true (solid covariance-fitted leaf pieces)
    rasterU32[39] = reversedDepth ? 1 : 0;
    rasterF32[40] = Math.min(1.3, Math.max(0.05, uWind.value.z / 9));
    rasterF32[41] = uTime.value;
    rasterF32[42] = 0;
    rasterF32[43] = 0;
    // Painterly / stylized style uniforms
    rasterF32[44] = uStyle.value.x;  // steps
    rasterF32[45] = uStyle.value.y;  // bands
    rasterF32[46] = uStyle.value.z;  // round
    rasterF32[47] = uStyle.value.w;  // jitter
    rasterF32[48] = uStyle2.value.z; // wrap
    rasterF32[49] = uStyle3.value.y; // fullLight
    rasterF32[50] = uStyle4.value.x; // lobe
    rasterF32[51] = uStyle4.value.z; // warm
    rasterF32[52] = uStyle4.value.w; // cool
    rasterF32[53] = uStyle5.value.x; // chroma
    rasterF32[54] = uStyle5.value.y; // rim
    rasterF32[55] = uStyle5.value.w; // bright
    rasterF32[56] = uThrough.value.x; // throughPower
    rasterF32[57] = uThrough.value.y; // throughWarp
    rasterF32[58] = uThrough.value.z; // throughVary
    rasterF32[59] = uStyle2.value.w;  // strokes
    dev.queue.writeBuffer(uniformBuf!, 0, uniformBytes);

    const jobsGpu = gpuBuf(jobsChunksAttr);
    const outGpu = gpuBuf(outAttr);
    const placeDispatchGpu = gpuBuf(placeDispatchAttr);
    const treesGpu = gpuBuf(treesAttr);
    const frameGpu = gpuBuf(treeFrameAttr);
    const speciesGpu = gpuBuf(speciesAttr);

    // Lazily create static bind groups and recreate if Three.js reallocated any underlying GPUBuffer.
    if (
      !bindTreePrep ||
      !bindTreePrepSrc ||
      bindTreePrepSrc.trees !== treesGpu ||
      bindTreePrepSrc.frame !== frameGpu ||
      bindTreePrepSrc.species !== speciesGpu ||
      bindTreePrepSrc.jobs !== jobsGpu ||
      bindTreePrepSrc.state !== stateGpu ||
      bindTreePrepSrc.dispatch !== placeDispatchGpu ||
      bindTreePrepSrc.lightDraw !== lightDrawArgsGpu
    ) {
      bindTreePrepSrc = { trees: treesGpu, frame: frameGpu, species: speciesGpu, jobs: jobsGpu, state: stateGpu, dispatch: placeDispatchGpu, lightDraw: lightDrawArgsGpu };
      bindTreePrep = dev.createBindGroup({
        layout: treePrepPipe!.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf!, offset: 0, size: PREP_UNIFORM_BYTES } },
          { binding: 1, resource: { buffer: treesGpu } },
          { binding: 2, resource: { buffer: frameGpu } },
          { binding: 3, resource: { buffer: speciesGpu } },
          { binding: 4, resource: { buffer: varMetaB! } },
          { binding: 5, resource: { buffer: jobsGpu } },
          { binding: 6, resource: { buffer: stateGpu } },
          { binding: 7, resource: { buffer: placeDispatchGpu } },
          { binding: 8, resource: { buffer: lightDrawArgsGpu } },
        ],
      });
    }
    if (!st.bindTileCompact) {
      st.bindTileCompact = dev.createBindGroup({
        layout: tileCompactPipe!.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
          { binding: 1, resource: { buffer: st.tileHitB! } },
          { binding: 2, resource: { buffer: activeTilesGpu } },
          { binding: 3, resource: { buffer: stateGpu } },
          { binding: 4, resource: { buffer: lightDrawArgsGpu } },
        ],
      });
    }
    if (st.mode === "64bit") {
      const visGpu = gpuBuf(st.visAttr!);
      if (!st.bind64) {
        st.bind64 = dev.createBindGroup({
          layout: pipes.pipe64!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
            { binding: 1, resource: { buffer: outGpu } },
            { binding: 2, resource: { buffer: leafB! } },
            { binding: 3, resource: { buffer: visGpu } },
            { binding: 4, resource: { buffer: stateGpu } },
            { binding: 8, resource: { buffer: st.tileHitB! } },
          ],
        });
      }
      if (!st.bindLight) {
        st.bindLight = dev.createBindGroup({
          layout: pipes.pipeLight!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
            { binding: 1, resource: { buffer: outGpu } },
            { binding: 2, resource: { buffer: leafB! } },
            { binding: 4, resource: { buffer: stateGpu } },
            { binding: 5, resource: { buffer: visGpu } },
            { binding: 7, resource: { buffer: activeTilesGpu } },
          ],
        });
      }
    } else {
      const depthGpu = gpuBuf(st.visDepthAttr!);
      const whoGpu = gpuBuf(st.visWhoAttr!);
      if (!st.bind32d) {
        st.bind32d = dev.createBindGroup({
          layout: pipes.pipe32d!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
            { binding: 1, resource: { buffer: outGpu } },
            { binding: 2, resource: { buffer: leafB! } },
            { binding: 3, resource: { buffer: depthGpu } },
            { binding: 4, resource: { buffer: stateGpu } },
            { binding: 10, resource: { buffer: st.tileHitB! } },
          ],
        });
      }
      if (!st.bind32w) {
        st.bind32w = dev.createBindGroup({
          layout: pipes.pipe32w!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
            { binding: 1, resource: { buffer: outGpu } },
            { binding: 2, resource: { buffer: leafB! } },
            { binding: 4, resource: { buffer: stateGpu } },
            { binding: 5, resource: { buffer: whoGpu } },
            { binding: 7, resource: { buffer: depthGpu } },
          ],
        });
      }
      if (!st.bindLight) {
        st.bindLight = dev.createBindGroup({
          layout: pipes.pipeLight!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuf!, offset: RASTER_UNIFORM_OFFSET, size: RASTER_UNIFORM_BYTES } },
            { binding: 1, resource: { buffer: outGpu } },
            { binding: 2, resource: { buffer: leafB! } },
            { binding: 4, resource: { buffer: stateGpu } },
            { binding: 5, resource: { buffer: whoGpu } },
            { binding: 7, resource: { buffer: depthGpu } },
            { binding: 9, resource: { buffer: activeTilesGpu } },
          ],
        });
      }
    }

    // Reset state counters + place indirect args (`lightDrawArgs` is reset in-pass by `treePrep` gid 0).
    dev.queue.writeBuffer(stateGpu, 0, zeroState);
    dev.queue.writeBuffer(placeDispatchGpu, 0, zeroDispatch);
    return { st, mock: false };
  };

  const runStandaloneFallback = (st: ScreenState, activeN: number) => {
    if (!dev) return;
    const prof = (globalThis as { __T?: { tag?: string } }).__T;
    const prevTag = prof?.tag;
    try {
      if (prof) prof.tag = "leaves-prep";
      const enc0 = dev.createCommandEncoder({ label: "leaves prep" });
      const pPrep = enc0.beginComputePass({ label: "leaves treePrep" });
      recordBeforePlace(pPrep, st, activeN);
      pPrep.end();
      dev.queue.submit([enc0.finish()]);

      if (prof) prof.tag = "leaves-place";
      renderer.compute(placeCompute);

      if (prof) prof.tag = "leaves-raster";
      const enc1 = dev.createCommandEncoder({ label: "leaves" });
      const c = enc1.beginComputePass({ label: st.mode === "64bit" ? "leaves write" : "leaves write32" });
      recordAfterPlace(c, st);
      c.end();
      dev.queue.submit([enc1.finish()]);
    } finally {
      if (prof) prof.tag = prevTag;
    }
  };

  return {
    get mesh() {
      return screen!.mesh;
    },
    faults,
    get resolvedMode() {
      return screen!.mode;
    },
    get ready() {
      return !dev || Boolean(treePrepPipe && tileCompactPipe && screen?.pipes.ready);
    },
    get canBatch() {
      return Boolean(dev);
    },
    readyFor(detail: FarLeavesDetail) {
      if (!dev) return true;
      if (!treePrepPipe || !tileCompactPipe) return false;
      const reqMode = resolveMode(detail.mode);
      const reqMean = Math.max(1, Math.min(4, Math.round(detail.mean)));
      const reqPipes = getModePipes(reqMode, reqMean);
      return Boolean(reqPipes.ready || screen?.pipes.ready);
    },
    get width() {
      return screen!.w;
    },
    get height() {
      return screen!.h;
    },
    placeCompute,
    setVisible(visible: boolean) {
      if (screen) screen.mesh.visible = visible;
    },
    setGrade(grade: FarLeavesGradeFn | null) {
      if (disposed || curGrade === grade) return;
      curGrade = grade;
      if (!screen) return;
      const prevMat = screen.mat;
      const nextMat = buildResolveMaterial(screen.mode === "32bit", screen.visR, screen.visDepthR, screen.visWhoR, screen.activeTilesR);
      screen.mat = nextMat;
      screen.mesh.material = nextMat;
      letGoOfMaterial?.(prevMat);
      prevMat.dispose();
    },
    rebuildTable(nextTable: LeafTable) {
      if (disposed) return;
      curTableSize = nextTable.texSize;
      curLeafCount = nextTable.count;
      for (let k = 0; k < infoVecs.length; k++) {
        const row = nextTable.info[k] ?? [0, 0, 0.3, 0];
        infoVecs[k].set(row[0], row[1], row[2], row[3]);
      }
      fillVarMeta(nextTable);
      if (dev && varMetaB) {
        dev.queue.writeBuffer(varMetaB, 0, varMetaArr);
      }
      if (dev) {
        const needBytes = Math.max(16, nextTable.data.byteLength);
        if (!leafB || leafB.size < needBytes) {
          leafB?.destroy();
          leafB = dev.createBuffer({ size: needBytes, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
          if (screen) {
            screen.bind64 = null;
            screen.bind32d = null;
            screen.bind32w = null;
            screen.bindLight = null;
          }
        }
        dev.queue.writeBuffer(leafB, 0, nextTable.data);
      }
    },
    beginBatch(computeGroup: unknown, params: FarLeavesDrawParams): boolean {
      if (!dev) return false;
      const prep = prepareFrame(params);
      if (!prep || prep.mock) return false;
      batchGroupKey = computeGroup;
      batchSt = prep.st;
      batchActiveN = params.activeN;
      batchDidBefore = false;
      batchDidAfter = false;
      return true;
    },
    endBatch(): boolean {
      const ok = batchDidBefore && batchDidAfter;
      const st = batchSt;
      const didBefore = batchDidBefore;
      batchGroupKey = null;
      batchSt = null;
      batchDidBefore = false;
      batchDidAfter = false;
      if (didBefore && !ok && st && dev) {
        // Rare fallback if `updateBefore` ran but `updateAfter` did not.
        const enc1 = dev.createCommandEncoder({ label: "leaves" });
        const c = enc1.beginComputePass({ label: st.mode === "64bit" ? "leaves write" : "leaves write32" });
        recordAfterPlace(c, st);
        c.end();
        dev.queue.submit([enc1.finish()]);
        return true;
      }
      return ok;
    },
    draw(params: FarLeavesDrawParams) {
      const prep = prepareFrame(params);
      if (!prep) return;
      if (prep.mock) {
        // Mock-renderer path (unit tests): execute TSL `place` so tests can inspect compiled WGSL.
        renderer.compute(placeCompute);
        return;
      }
      const { st } = prep;
      // Single-pass compute submission via `placeCompute`'s `updateBefore`/`updateAfter` hooks.
      batchGroupKey = placeCompute;
      batchSt = st;
      batchActiveN = params.activeN;
      batchDidBefore = false;
      batchDidAfter = false;
      try {
        renderer.compute(placeCompute);
      } finally {
        const ok = batchDidBefore && batchDidAfter;
        const didBefore = batchDidBefore;
        batchGroupKey = null;
        batchSt = null;
        batchDidBefore = false;
        batchDidAfter = false;
        if (!ok) {
          if (didBefore && dev) {
            const enc1 = dev.createCommandEncoder({ label: "leaves" });
            const c = enc1.beginComputePass({ label: st.mode === "64bit" ? "leaves write" : "leaves write32" });
            recordAfterPlace(c, st);
            c.end();
            dev.queue.submit([enc1.finish()]);
          } else {
            runStandaloneFallback(st, params.activeN);
          }
        }
      }
    },
    async stats(): Promise<FarLeavesStats> {
      const st = screen!;
      const totalTiles = Math.ceil(st.w / TILE_SIZE) * Math.ceil(st.h / TILE_SIZE);
      if (!dev) {
        return {
          batches: 0,
          twigs: 0,
          jobs: 0,
          chunks: 0,
          activeTiles: 0,
          totalTiles,
          maxTwigs,
          maxWorks,
          tableSize: curTableSize,
          leafCount: curLeafCount,
          mode: st.mode,
          width: st.w,
          height: st.h,
        };
      }
      const raw = await renderer.getArrayBufferAsync(stateAttr);
      const a = new Uint32Array(raw);
      return {
        batches: a[0],
        twigs: a[1],
        jobs: a[2],
        chunks: a[3],
        activeTiles: Math.min(a[4], totalTiles),
        totalTiles,
        maxTwigs,
        maxWorks,
        tableSize: curTableSize,
        leafCount: curLeafCount,
        mode: st.mode,
        width: st.w,
        height: st.h,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      batchGroupKey = null;
      batchSt = null;
      disposeScreen(screen);
      screen = null;
      pipeCache.clear();
      placeCompute.dispose();
      freeAttr(jobsChunksAttr);
      freeAttr(outAttr);
      freeAttr(stateAttr);
      freeAttr(placeDispatchAttr);
      freeAttr(lightDrawArgsAttr);
      for (const b of [uniformBuf, varMetaB, leafB, zeroLightDrawArgsB]) b?.destroy();
      uniformBuf = varMetaB = leafB = zeroLightDrawArgsB = null;
      disposeOwned?.();
    },
  };
}
