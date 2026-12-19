// Raw WebGPU Phase 3 Cluster-LOD renderer:
//   Pass 0: ResetArgs
//   Pass 1: InstanceCull (Frustum + Prev-HiZ -> BvhQueue[0] or RetryInstances)
//   Pass 2: Indirect BVH4/DAG Cut (Leaf Clusters + Prev-HiZ -> HW/SW slots or RetryClusters)
//   Pass 3a: Pass-1 HW VisBuffer (single drawIndirect -> r32uint + depth32float reversed-Z)
//   Pass 3b: Pass-1 SW Raster (Tier A `atomic<vec2u>` `atomicStoreMax`, 128 threads/cluster)
//   Pass 4: Intermediate Reversed-Z Hi-Z Pyramid Rebuild (currHiZTex from Pass-1 HW+SW)
//   Pass 5: Disocclusion Retry (InstanceRetry + Pass-2 BVH4 + RetryClusters + Pass-2 HW/SW)
//   Pass 6: Final Hi-Z Pyramid Update (prevHiZTex for next frame)
//   Pass 8: Unified VisBuffer Merge + Analytic Barycentric Derivative Resolve (@builtin(frag_depth))

import {
  BVH4_NODE_BYTES,
  BVH_EMPTY_CHILD,
  BVH_LEAF_BIT,
  CLUSTER_DESC_BYTES,
  CLUSTER_FLAG_VOXEL,
  PACKED_VERTEX_BYTES,
  type ParsedCmesh,
  VOXEL_BRICK_BYTES,
  align4,
  decodeBvhLeafRef,
  encodeBvhLeafRef,
} from "./format.ts";
import {
  BONE_TRANSFORM_BYTES,
  type ClusterAssemblyInstance,
  type ClusterInstanceTransform,
  type ClusterOrthoCameraLike,
  type ClusterOrthoCameraSnapshot,
  type HiZMipLevel,
  INSTANCE_GPU_DESC_BYTES,
  captureClusterOrthoCamera,
  computeHiZMipLevels,
  expandClusterAssemblies,
  extractWebGpuFrustumPlanes,
  invertMat4ColMajor,
  multiplyMat4ColMajor,
  packClusterInstancesGpu,
} from "./math.ts";
import {
  BVH_TRAVERSE_WGSL,
  CLAMP_DRAW_ARGS_WGSL,
  CLEAR_QUEUE_WGSL,
  HIZ_BUILD_MIP0_WGSL,
  HIZ_DOWNSAMPLE_WGSL,
  HIZ_TO_DEPTH_WGSL,
  HW_VISBUFFER_WGSL,
  INSTANCE_CULL_WGSL,
  INSTANCE_RETRY_WGSL,
  RESET_FRAME_WGSL,
  RESOLVE_VISBUFFER_OFFSCREEN_WGSL,
  RESOLVE_VISBUFFER_WGSL,
  RETRY_CLUSTERS_WGSL,
  SHADOW_DEPTH_WGSL,
  SHADOW_VOXEL_DEPTH_WGSL,
  SW_RASTER_WGSL,
  VOXEL_HW_VISBUFFER_WGSL,
  VOXEL_RASTER_WGSL,
} from "./shaders.ts";

export type ClusterDebugMode =
  | "shaded"
  | "clusters"
  | "triangles"
  | "dagLevel"
  | "screenError"
  | "hwVsSw"
  | "voxels";

export const CLUSTER_DEBUG_MODES: readonly ClusterDebugMode[] = [
  "shaded",
  "clusters",
  "triangles",
  "dagLevel",
  "screenError",
  "hwVsSw",
  "voxels",
];

const DEBUG_MODE_INDEX: Record<ClusterDebugMode, number> = {
  shaded: 0,
  clusters: 1,
  triangles: 2,
  dagLevel: 3,
  screenError: 4,
  hwVsSw: 5,
  voxels: 6,
};

/**
 * Camera interface compatible with `THREE.PerspectiveCamera`.
 * `projectionMatrix` must use WebGPU reversed-Z clip depth (`z in [0, w]`, near = 1, far = 0).
 */
export interface ClusterCameraLike {
  position: { x: number; y: number; z: number };
  matrixWorldInverse: { elements: ArrayLike<number> };
  projectionMatrix: { elements: ArrayLike<number> };
  near: number;
  fov: number;
  zoom?: number;
  coordinateSystem?: number;
}

export interface ClusterCameraSnapshot {
  viewProj: Float32Array; // 16 floats, column-major WebGPU reversed-Z
  viewMatrix: Float32Array; // 16 floats, column-major world -> view
  projParams: [number, number, number, number]; // [p00, p11, p22, p32]
  frustumPlanes: Float32Array; // 24 floats (6 x vec4)
  position: [number, number, number];
  near: number;
  projScale: number; // viewportHeight / (2 * tan(effectiveFovY / 2))
}

export interface ClusterRenderTarget {
  colorView: GPUTextureView;
  colorFormat: GPUTextureFormat;
  depthView?: GPUTextureView | null;
  depthFormat?: GPUTextureFormat;
  width: number;
  height: number;
  /** When true (default), preserves existing color attachment contents (`loadOp: "load"`). */
  loadColor?: boolean;
  /** When true (default when `depthView` is provided), preserves existing depth (`loadOp: "load"`). */
  loadDepth?: boolean;
  clearColor?: GPUColorDict;
}

export interface ClusterFrameOptions {
  /** Target screen-space geometric error threshold in pixels (default `1.0`). */
  tau?: number;
  debugMode?: ClusterDebugMode;
  enableConeCull?: boolean;
  enableFrustumCull?: boolean;
  /** Enable 2-pass reversed-Z Hi-Z occlusion culling + disocclusion retry (default `true`). */
  enableHiZ?: boolean;
  /** Projected cluster diameter threshold in pixels for routing to Tier-A SW rasterizer (default `32`). */
  swThresholdPx?: number;
  /** Force Tier-B HW-only path even when device supports `'atomic-vec2u-min-max'` (default `false`). */
  forceHwOnly?: boolean;
  sunDir?: readonly [number, number, number];
  sunIntensity?: number;
  skyColor?: readonly [number, number, number];
  fogDensity?: number;
  /** `"srgb"` (default, for direct `bgra8unorm`/`rgba8unorm` canvas) or `"linear"` (for HDR `rgba16float` RenderTarget). */
  outputColorSpace?: "srgb" | "linear";
  /** Near-Cambium -> far-Nanite-Voxel screen-door handoff parameters (matches `webgpu-trees` `setVoxelHandoff`). */
  voxelHandoff?: { start: number; end: number; active: boolean; distanceDriven?: boolean; farStart?: number; farEnd?: number };
}

export interface ClusterFrameStats {
  visibleInstances: number;
  visitedBvhNodes: number;
  testedClusters: number;
  visibleClusters: number;
  visibleTriangles: number;
  hwClusters: number;
  swClusters: number;
  voxelClusters: number;
  visibleVoxels: number;
  occludedInstances: number;
  disoccludedInstances: number;
  occludedClusters: number;
  disoccludedClusters: number;
  queueOverflow: number;
  clusterOverflow: number;
  retryOverflow: number;
  cullGpuMs: number;
  hwVisGpuMs: number;
  swRasterGpuMs: number;
  voxelRasterGpuMs: number;
  hizGpuMs: number;
  resolveGpuMs: number;
  totalGpuMs: number;
  tier: "A" | "B";
}

export interface ClusterGpuResourceCounts {
  buffers: number;
  textures: number;
  querySets: number;
}

export interface ClusterRendererOptions {
  maxQueueItems?: number;
  maxVisibleClusters?: number;
  maxSwClusters?: number;
  maxVoxelClusters?: number;
  maxRetryClusters?: number;
  enableTimestamps?: boolean;
}

export interface ClusterRockMaterial {
  baseColor: readonly [number, number, number];
  veinColor: readonly [number, number, number];
  lichenColor: readonly [number, number, number];
  roughness: number;
  strataFreq: number;
  strataTilt: number;
  mossAffinity: number;
  lichenAffinity: number;
  scanLayer: number;
  texScale: number;
}

export interface ClusterTreeMaterial {
  leafColor: readonly [number, number, number];
  barkColor: readonly [number, number, number];
  throughTint: readonly [number, number, number];
  sigmaVert: number;
  undersideFlash: number;
  transmittance: number;
}

export type ClusterShadowFilter = "all" | "static" | "dynamic";

export interface ClusterBiomeEnvironment {
  useBiomePbr?: boolean;
  useScans?: boolean;
  useSkyLut?: boolean;
  skyLutLinearHdr?: boolean;
  skyLutGain?: number;
  useShadowMap?: boolean;
  useCascade?: boolean;
  cascadeReversedDepth?: boolean;
  sunTint?: readonly [number, number, number];
  shadeTint?: readonly [number, number, number];
  waterLevel?: number;
  moss?: number;
  lichen?: number;
  wetness?: number;
  snow?: number;
  hazeScaleHeight?: number;
  groundElevation?: number;
  aerialStrength?: number;
  sunIntensity?: number;
  betaExt?: readonly [number, number, number];
  mieAnisotropy?: number;
  scanMeans?: ArrayLike<number>;
  lodDistance?: number;
  cascadeViewProj?: ArrayLike<number>;
  cascadeResolution?: number;
  cascadeHalfMeters?: number;
  shadowArea?: readonly [number, number, number, number];
  useVsm?: boolean;
  vsmCanopyTransmittance?: boolean;
  vsmBasisU?: readonly [number, number, number];
  vsmBasisV?: readonly [number, number, number];
  vsmDepthX?: number;
  vsmDepthY?: number;
  vsmOrigins?: readonly (readonly [number, number, number, number])[];
}

export interface ClusterBiomeTextures {
  rockAlbedoArray?: GPUTexture | null;
  rockNormalArray?: GPUTexture | null;
  skyLut?: GPUTexture | null;
  shadowMap?: GPUTexture | null;
  cascadeDepth?: GPUTexture | null;
  vsmPageTable?: GPUTexture | null;
}

export interface ClusterShadowCutOptions {
  errorTexels?: number;
  enableFrustumCull?: boolean;
  /** Filter shadow cut to all instances (`"all"`), static rocks only (`"static"`), or dynamic tree assemblies only (`"dynamic"`). */
  shadowFilter?: ClusterShadowFilter;
  /** When true, tree assemblies honor GPU handoff weights packed in `BoneTransform.transAndGust.w` (`impEff <= 0.5`). */
  voxelHandoffActive?: boolean;
}

export interface ClusterShadowCutTarget {
  depthView: GPUTextureView;
  depthFormat?: GPUTextureFormat;
  width: number;
  height: number;
  loadDepth?: boolean;
  clearDepth?: number;
  reversedDepth?: boolean;
}

export interface ClusterOffscreenResult {
  colorTex: GPUTexture;
  depthTex: GPUTexture;
  width: number;
  height: number;
}

interface MergedMeshMeta {
  aabbMin: readonly [number, number, number];
  extentScale: number;
  rootSphere: readonly [number, number, number, number];
  rootBvhNode: number;
  dagLevelCount: number;
  headerFlags: number;
  voxelBrickBase: number;
  maxBvhDepth: number;
}

const MAX_MESH_PROTOTYPES = 16;
const FRAME_UNIFORM_SLICE_BYTES = 1344; // 576 B base + 16 * 48 B MeshDesc
const FRAME_UNIFORM_STRIDE = 1536; // 256-byte aligned slice 0 (Pass 1) & slice 1 (Pass 2)
const FRAME_UNIFORM_TOTAL_BYTES = 3072;
const BIOME_ENV_UNIFORM_BYTES = 384;
const BIOME_ENV_STRUCT_BYTES = 352;
const BIOME_MATERIALS_UNIFORM_BYTES = 1024;
const BIOME_TREE_MATERIALS_UNIFORM_BYTES = 32 * 48; // 32 * TreeMaterialDesc (1536 B)
const HIZ_FOLD_UNIFORM_BYTES = 32;
const FLAG_ORTHO_CUT = 128;
const FLAG_SHADOW_REV_Z = 256;
const DRAW_AND_STATS_BYTES = 256; // 64 x u32
const QUEUE_HEADER_BYTES = 16;
const QUEUE_ITEM_BYTES = 8;
const VISIBLE_SLOT_BYTES = 8;
const HIZ_UNIFORM_STRIDE = 256;
const HIZ_MAX_MIPS = 16;
const TIMESTAMP_COUNT = 26; // 13 timed passes x (begin, end)

// Standard W3C WebGPU bitflags (avoids requiring @webgpu/types in downstream consumers).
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

/** Capture a camera snapshot for rendering and/or culling (compatible with Three.js `PerspectiveCamera`). */
export function captureClusterCamera(
  camera: ClusterCameraLike,
  viewportHeight: number,
): ClusterCameraSnapshot {
  const viewProj = new Float32Array(16);
  const viewMatrix = new Float32Array(16);
  const vm = camera.matrixWorldInverse.elements;
  for (let i = 0; i < 16; i++) viewMatrix[i] = vm[i];
  const rawP = camera.projectionMatrix.elements;
  let p: ArrayLike<number> = rawP;
  if (rawP[10] < 0) {
    // Convert plain WebGL [-w, w] (coordinateSystem === 2000 -> zScale = 0.5) or WebGPU [0, w] (zScale = 1.0)
    // perspective projection into WebGPU reversed-Z [1, 0], matching `cbtTerrain.ts` and Three.js WebGPURenderer.
    const zScale = camera.coordinateSystem === 2000 ? 0.5 : 1.0;
    const pRev = new Float32Array(16);
    for (let i = 0; i < 16; i++) pRev[i] = rawP[i];
    pRev[2] = (rawP[3] - rawP[2]) * zScale;
    pRev[6] = (rawP[7] - rawP[6]) * zScale;
    pRev[10] = (rawP[11] - rawP[10]) * zScale;
    pRev[14] = (rawP[15] - rawP[14]) * zScale;
    p = pRev;
  }
  multiplyMat4ColMajor(p, vm, viewProj);
  const frustumPlanes = extractWebGpuFrustumPlanes(viewProj);
  const proj11 = Math.abs(p[5]);
  const projScale = proj11 > 1e-6
    ? 0.5 * viewportHeight * proj11
    : viewportHeight / (2 * Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom ?? 1));
  return {
    viewProj,
    viewMatrix,
    projParams: [p[0], p[5], p[10], p[14]],
    frustumPlanes,
    position: [camera.position.x, camera.position.y, camera.position.z],
    near: Math.max(1e-4, camera.near),
    projScale,
  };
}

function buildProceduralRockMipChain(size = 256): { data: Uint8Array; width: number; height: number }[] {
  const mips: { data: Uint8Array; width: number; height: number }[] = [];
  const base = new Uint8Array(size * size * 4);

  const hash2 = (x: number, y: number, seed: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  const tileNoise = (u: number, v: number, period: number, seed: number) => {
    const fx = u * period;
    const fy = v * period;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const x0 = ((ix % period) + period) % period;
    const y0 = ((iy % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const a = hash2(x0, y0, seed);
    const b = hash2(x1, y0, seed);
    const c = hash2(x0, y1, seed);
    const d = hash2(x1, y1, seed);
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = tileNoise(u, v, 8, 11);
      const n2 = tileNoise(u, v, 16, 29);
      const n3 = tileNoise(u, v, 32, 67);
      const n4 = tileNoise(u, v, 64, 131);
      const grain = n1 * 0.42 + n2 * 0.28 + n3 * 0.18 + n4 * 0.12;
      const crack = Math.abs(tileNoise(u, v, 12, 211) - 0.5) * 2.0;
      const moss = tileNoise(u, v, 6, 307) * 0.65 + n3 * 0.35;
      const bump = 0.5 + (n3 - n2) * 0.65 + (n4 - 0.5) * 0.35;
      const ao = Math.min(1, Math.max(0, 0.35 + crack * 0.65));

      const o = (y * size + x) * 4;
      base[o + 0] = Math.round(Math.min(1, Math.max(0, grain)) * 255);
      base[o + 1] = Math.round(Math.min(1, Math.max(0, moss)) * 255);
      base[o + 2] = Math.round(Math.min(1, Math.max(0, bump)) * 255);
      base[o + 3] = Math.round(ao * 255);
    }
  }
  mips.push({ data: base, width: size, height: size });

  let prev = base;
  let w = size;
  let h = size;
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const next = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.min(h - 1, y * 2);
      const y1 = Math.min(h - 1, y * 2 + 1);
      for (let x = 0; x < nw; x++) {
        const x0 = Math.min(w - 1, x * 2);
        const x1 = Math.min(w - 1, x * 2 + 1);
        const o00 = (y0 * w + x0) * 4;
        const o10 = (y0 * w + x1) * 4;
        const o01 = (y1 * w + x0) * 4;
        const o11 = (y1 * w + x1) * 4;
        const dst = (y * nw + x) * 4;
        for (let c = 0; c < 4; c++) {
          next[dst + c] = (prev[o00 + c] + prev[o10 + c] + prev[o01 + c] + prev[o11 + c] + 2) >> 2;
        }
      }
    }
    mips.push({ data: next, width: nw, height: nh });
    prev = next;
    w = nw;
    h = nh;
  }
  return mips;
}

export class ClusterRenderer {
  readonly device: GPUDevice;
  readonly hasAtomicVec2uMinMax: boolean;
  readonly maxQueueItems: number;
  readonly maxVisibleClusters: number;
  readonly maxSwClusters: number;
  readonly maxVoxelClusters: number;
  readonly maxRetryClusters: number;
  readonly hasTimestamps: boolean;

  private disposed = false;
  private liveBuffers = new Set<GPUBuffer>();
  private liveTextures = new Set<GPUTexture>();
  private liveQuerySets = new Set<GPUQuerySet>();

  // Pipelines
  private resetPipeline: GPUComputePipeline;
  private clearQueuePipeline: GPUComputePipeline;
  private instanceCullPipeline: GPUComputePipeline;
  private instanceRetryPipeline: GPUComputePipeline;
  private bvhTraversePipeline: GPUComputePipeline;
  private retryClustersPipeline: GPUComputePipeline;
  private clampDrawArgsPipeline: GPUComputePipeline;
  private hwVisPipeline: GPURenderPipeline;
  private swRasterPipeline: GPUComputePipeline | null = null;
  private voxelRasterPipeline: GPUComputePipeline | null = null;
  private voxelHwVisPipeline: GPURenderPipeline;
  private hizMip0BGL: GPUBindGroupLayout;
  private hizMip0Pipeline: GPUComputePipeline;
  private hizDownBGL: GPUBindGroupLayout;
  private hizDownPipeline: GPUComputePipeline;
  private resolveModule: GPUShaderModule;
  private resolveOffscreenModule: GPUShaderModule;
  private resolveBGL: GPUBindGroupLayout;
  private biomeEnvBGL: GPUBindGroupLayout;
  private resolvePipelineLayout: GPUPipelineLayout;
  private resolvePipelines = new Map<string, GPURenderPipeline>();
  private resolveOffscreenPipeline: GPURenderPipeline;
  private shadowDepthModule: GPUShaderModule;
  private shadowDepthBGL: GPUBindGroupLayout;
  private shadowDepthPipelineLayout: GPUPipelineLayout;
  private shadowDepthPipelines = new Map<string, GPURenderPipeline>();
  private shadowVoxelDepthModule: GPUShaderModule;
  private shadowVoxelDepthBGL: GPUBindGroupLayout;
  private shadowVoxelDepthPipelineLayout: GPUPipelineLayout;
  private shadowVoxelDepthPipelines = new Map<string, GPURenderPipeline>();
  private hizFoldModule: GPUShaderModule;
  private hizFoldBGL: GPUBindGroupLayout;
  private hizFoldPipelines = new Map<string, GPURenderPipeline>();

  // Core runtime buffers
  private frameUniformBuf: GPUBuffer;
  private frameUniformData = new ArrayBuffer(FRAME_UNIFORM_TOTAL_BYTES);
  private frameUniformF32 = new Float32Array(this.frameUniformData);
  private frameUniformU32 = new Uint32Array(this.frameUniformData);
  private shadowFrameUniformBuf: GPUBuffer;
  private shadowFrameUniformData = new ArrayBuffer(FRAME_UNIFORM_SLICE_BYTES);
  private shadowFrameUniformF32 = new Float32Array(this.shadowFrameUniformData);
  private shadowFrameUniformU32 = new Uint32Array(this.shadowFrameUniformData);
  private biomeEnvBuf: GPUBuffer;
  private biomeEnvData = new ArrayBuffer(BIOME_ENV_UNIFORM_BYTES);
  private biomeEnvF32 = new Float32Array(this.biomeEnvData);
  private biomeEnvU32 = new Uint32Array(this.biomeEnvData);
  private biomeMaterialsBuf: GPUBuffer;
  private biomeMaterialsF32 = new Float32Array(BIOME_MATERIALS_UNIFORM_BYTES / 4);
  private biomeTreeMaterialsBuf: GPUBuffer;
  private biomeTreeMaterialsF32 = new Float32Array(BIOME_TREE_MATERIALS_UNIFORM_BYTES / 4);
  private hasTreeMaterials = false;
  private hizFoldUniformBuf: GPUBuffer;
  private queueBufA: GPUBuffer;
  private queueBufB: GPUBuffer;
  private retryInstancesBuf: GPUBuffer;
  private retryClusterIndirectBuf: GPUBuffer;
  private visibleClustersBuf: GPUBuffer;
  private drawAndStatsBuf: GPUBuffer;
  private statsReadbackBuf: GPUBuffer;
  private statsReadPending = false;
  private hizUniformBuf: GPUBuffer;
  private hizUniformCachedKey = "";

  // Optional timestamp profiling
  private timestampQuerySet: GPUQuerySet | null = null;
  private timestampResolveBuf: GPUBuffer | null = null;
  private timestampReadbackBuf: GPUBuffer | null = null;
  private timestampReadPending = false;
  private pendingTsMeta = { useSw: false, runPass2: false, hasVoxels: false };

  // Mesh, voxel brick, skeletal bone & instance buffers
  private mesh: ParsedCmesh | null = null;
  private meshes: ParsedCmesh[] = [];
  private mergedMeshMetas: MergedMeshMeta[] = [];
  private maxBvhDepth = 0;
  private maxDagLevelCount = 1;
  private hasAnyVoxels = false;
  private bvhBuf: GPUBuffer | null = null;
  private clusterBuf: GPUBuffer | null = null;
  private vertexBuf: GPUBuffer | null = null;
  private indexBuf: GPUBuffer | null = null;
  private voxelBrickBuf: GPUBuffer;
  private boneTransformsBuf: GPUBuffer;
  private externalBoneBuf: GPUBuffer | null = null;
  private boneTransformCount = 0;
  private instanceBuf: GPUBuffer | null = null;
  private instanceCount = 0;

  // VisBuffer, SW atomic<vec2u> buffer, Hi-Z textures & detail textures
  private visWidth = 0;
  private visHeight = 0;
  private visHwTex: GPUTexture | null = null;
  private visHwView: GPUTextureView | null = null;
  private depthHwTex: GPUTexture | null = null;
  private depthHwView: GPUTextureView | null = null;
  private swVisBuf: GPUBuffer;
  private swVisBufCapacityBytes = 0;
  private currHiZTex: GPUTexture | null = null;
  private currHiZAllView: GPUTextureView | null = null;
  private currHiZMipReadViews: GPUTextureView[] = [];
  private currHiZMipWriteViews: GPUTextureView[] = [];
  private prevHiZTex: GPUTexture | null = null;
  private prevHiZAllView: GPUTextureView | null = null;
  private prevHiZMipReadViews: GPUTextureView[] = [];
  private prevHiZMipWriteViews: GPUTextureView[] = [];
  private hizLevels: HiZMipLevel[] = [];
  private internalResolveDepthTex: GPUTexture | null = null;
  private internalResolveDepthView: GPUTextureView | null = null;
  private offscreenWidth = 0;
  private offscreenHeight = 0;
  private offscreenColorTex: GPUTexture | null = null;
  private offscreenColorView: GPUTextureView | null = null;
  private offscreenDepthTex: GPUTexture | null = null;
  private offscreenDepthView: GPUTextureView | null = null;
  private rockDetailTex: GPUTexture;
  private rockDetailView: GPUTextureView;
  private rockSampler: GPUSampler;
  private clampSampler: GPUSampler;
  private placeholderArrayTex: GPUTexture;
  private placeholderArrayView: GPUTextureView;
  private placeholderFloat2dTex: GPUTexture;
  private placeholderFloat2dView: GPUTextureView;
  private placeholderDepth2dTex: GPUTexture;
  private placeholderDepth2dView: GPUTextureView;
  private boundBiomeTexRefs: {
    rockAlbedoArray: GPUTexture | null;
    rockNormalArray: GPUTexture | null;
    skyLut: GPUTexture | null;
    shadowMap: GPUTexture | null;
    cascadeDepth: GPUTexture | null;
    vsmPageTable: GPUTexture | null;
  } = {
    rockAlbedoArray: null,
    rockNormalArray: null,
    skyLut: null,
    shadowMap: null,
    cascadeDepth: null,
    vsmPageTable: null,
  };

  // Cached bind groups
  private resetBG: GPUBindGroup;
  private clearQueueABG: GPUBindGroup;
  private clearQueueBBG: GPUBindGroup;
  private clampDrawArgsP1BG: GPUBindGroup;
  private clampDrawArgsP2BG: GPUBindGroup;
  private shadowClampDrawArgsBG: GPUBindGroup;
  private instanceCullBG: GPUBindGroup | null = null;
  private instanceRetryBG: GPUBindGroup | null = null;
  private bvhP1AtoBBG: GPUBindGroup | null = null;
  private bvhP1BtoABG: GPUBindGroup | null = null;
  private bvhP2AtoBBG: GPUBindGroup | null = null;
  private bvhP2BtoABG: GPUBindGroup | null = null;
  private shadowInstanceCullBG: GPUBindGroup | null = null;
  private shadowBvhAtoBBG: GPUBindGroup | null = null;
  private shadowBvhBtoABG: GPUBindGroup | null = null;
  private shadowDepthBG: GPUBindGroup | null = null;
  private shadowVoxelDepthBG: GPUBindGroup | null = null;
  private retryClustersBG: GPUBindGroup | null = null;
  private hwVisP1BG: GPUBindGroup | null = null;
  private hwVisP2BG: GPUBindGroup | null = null;
  private swRasterP1BG: GPUBindGroup | null = null;
  private swRasterP2BG: GPUBindGroup | null = null;
  private voxelRasterP1BG: GPUBindGroup | null = null;
  private voxelRasterP2BG: GPUBindGroup | null = null;
  private voxelHwVisP1BG: GPUBindGroup | null = null;
  private voxelHwVisP2BG: GPUBindGroup | null = null;
  private hizCurrMip0BG: GPUBindGroup | null = null;
  private hizCurrDownBGs: GPUBindGroup[] = [];
  private hizPrevMip0BG: GPUBindGroup | null = null;
  private hizPrevDownBGs: GPUBindGroup[] = [];
  private hizPrevFoldBGs: GPUBindGroup[] = [];
  private extOccluderTex: GPUTexture | null = null;
  private extOccluderView: GPUTextureView | null = null;
  private extOccluderW = 0;
  private extOccluderH = 0;
  private extOccluderRevZ = true;
  private resolveBG: GPUBindGroup | null = null;
  private biomeEnvBG: GPUBindGroup;

  // Culling camera freeze & previous-frame Hi-Z camera state
  private freezeCullingCamera = false;
  private frozenCullCamera: ClusterCameraSnapshot | null = null;
  private lastViewCamera: ClusterCameraSnapshot | null = null;
  private hasPrevHiZ = false;
  private prevViewMat = new Float32Array(16);
  private prevProjParams: [number, number, number, number] = [1, 1, 0, 0.2];
  private prevNear = 0.2;

  // Latest read-back stats
  private stats: ClusterFrameStats = {
    visibleInstances: 0,
    visitedBvhNodes: 0,
    testedClusters: 0,
    visibleClusters: 0,
    visibleTriangles: 0,
    hwClusters: 0,
    swClusters: 0,
    voxelClusters: 0,
    visibleVoxels: 0,
    occludedInstances: 0,
    disoccludedInstances: 0,
    occludedClusters: 0,
    disoccludedClusters: 0,
    queueOverflow: 0,
    clusterOverflow: 0,
    retryOverflow: 0,
    cullGpuMs: 0,
    hwVisGpuMs: 0,
    swRasterGpuMs: 0,
    voxelRasterGpuMs: 0,
    hizGpuMs: 0,
    resolveGpuMs: 0,
    totalGpuMs: 0,
    tier: "B",
  };

  constructor(device: GPUDevice, options: ClusterRendererOptions = {}) {
    this.device = device;
    const features = device.features as ReadonlySet<string>;
    this.hasAtomicVec2uMinMax = features.has("atomic-vec2u-min-max");
    this.stats.tier = this.hasAtomicVec2uMinMax ? "A" : "B";

    const maxWg = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
    const maxSafeQueue = Math.max(64, maxWg * 64);
    this.maxQueueItems = Math.max(1, Math.min(maxSafeQueue, Math.floor(options.maxQueueItems ?? 262_144)));
    this.maxVisibleClusters = Math.max(1, Math.floor(options.maxVisibleClusters ?? 262_144));
    this.maxSwClusters = Math.max(1, Math.floor(options.maxSwClusters ?? this.maxVisibleClusters));
    this.maxVoxelClusters = Math.max(1, Math.floor(options.maxVoxelClusters ?? this.maxVisibleClusters));
    this.maxRetryClusters = Math.max(1, Math.min(maxSafeQueue, Math.floor(options.maxRetryClusters ?? 262_144)));
    this.hasTimestamps = (options.enableTimestamps ?? true) && features.has("timestamp-query");

    // Compile shader modules & pipelines
    this.resetPipeline = device.createComputePipeline({
      label: "clusters-reset",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-reset", code: RESET_FRAME_WGSL }), entryPoint: "main" },
    });
    this.clearQueuePipeline = device.createComputePipeline({
      label: "clusters-clear-queue",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-clear-queue", code: CLEAR_QUEUE_WGSL }), entryPoint: "main" },
    });
    this.instanceCullPipeline = device.createComputePipeline({
      label: "clusters-instance-cull",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-instance-cull", code: INSTANCE_CULL_WGSL }), entryPoint: "main" },
    });
    this.instanceRetryPipeline = device.createComputePipeline({
      label: "clusters-instance-retry",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-instance-retry", code: INSTANCE_RETRY_WGSL }), entryPoint: "main" },
    });
    this.bvhTraversePipeline = device.createComputePipeline({
      label: "clusters-bvh-traverse",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-bvh-traverse", code: BVH_TRAVERSE_WGSL }), entryPoint: "main" },
    });
    this.retryClustersPipeline = device.createComputePipeline({
      label: "clusters-retry-clusters",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-retry-clusters", code: RETRY_CLUSTERS_WGSL }), entryPoint: "main" },
    });
    this.clampDrawArgsPipeline = device.createComputePipeline({
      label: "clusters-clamp-draw-args",
      layout: "auto",
      compute: { module: device.createShaderModule({ label: "clusters-clamp-draw-args", code: CLAMP_DRAW_ARGS_WGSL }), entryPoint: "main" },
    });

    const hwVisMod = device.createShaderModule({ label: "clusters-hw-visbuffer", code: HW_VISBUFFER_WGSL });
    this.hwVisPipeline = device.createRenderPipeline({
      label: "clusters-hw-visbuffer",
      layout: "auto",
      vertex: { module: hwVisMod, entryPoint: "vsMain" },
      fragment: {
        module: hwVisMod,
        entryPoint: "fsMain",
        targets: [{ format: "r32uint" }],
      },
      primitive: {
        topology: "triangle-list",
        frontFace: "ccw",
        cullMode: "back",
      },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "greater-equal",
      },
    });

    // Only compile `enable atomic_vec2u_min_max;` SW & Voxel compute shaders on Tier-A devices
    if (this.hasAtomicVec2uMinMax) {
      this.swRasterPipeline = device.createComputePipeline({
        label: "clusters-sw-raster",
        layout: "auto",
        compute: { module: device.createShaderModule({ label: "clusters-sw-raster", code: SW_RASTER_WGSL }), entryPoint: "main" },
      });
      this.voxelRasterPipeline = device.createComputePipeline({
        label: "clusters-voxel-raster",
        layout: "auto",
        compute: { module: device.createShaderModule({ label: "clusters-voxel-raster", code: VOXEL_RASTER_WGSL }), entryPoint: "main" },
      });
    }

    const voxelHwMod = device.createShaderModule({ label: "clusters-voxel-hw-visbuffer", code: VOXEL_HW_VISBUFFER_WGSL });
    this.voxelHwVisPipeline = device.createRenderPipeline({
      label: "clusters-voxel-hw-visbuffer",
      layout: "auto",
      vertex: { module: voxelHwMod, entryPoint: "vsVoxelHw" },
      fragment: {
        module: voxelHwMod,
        entryPoint: "fsVoxelHw",
        targets: [{ format: "r32uint" }],
      },
      primitive: {
        topology: "triangle-list",
        frontFace: "ccw",
        cullMode: "front", // Render back faces of the 4x4x4 bounding cube so camera-inside-brick works cleanly
      },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "greater-equal",
      },
    });

    this.hizMip0BGL = device.createBindGroupLayout({
      label: "clusters-hiz-mip0-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true } },
        { binding: 1, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "depth" } },
        { binding: 2, visibility: GPU_STAGE_COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPU_STAGE_COMPUTE, storageTexture: { access: "write-only", format: "r32float" } },
        { binding: 4, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "depth" } },
      ],
    });
    this.hizMip0Pipeline = device.createComputePipeline({
      label: "clusters-hiz-mip0",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.hizMip0BGL] }),
      compute: { module: device.createShaderModule({ label: "clusters-hiz-mip0", code: HIZ_BUILD_MIP0_WGSL }), entryPoint: "main" },
    });

    this.hizDownBGL = device.createBindGroupLayout({
      label: "clusters-hiz-down-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true } },
        { binding: 1, visibility: GPU_STAGE_COMPUTE, texture: { sampleType: "unfilterable-float" } },
        { binding: 2, visibility: GPU_STAGE_COMPUTE, storageTexture: { access: "write-only", format: "r32float" } },
      ],
    });
    this.hizDownPipeline = device.createComputePipeline({
      label: "clusters-hiz-down",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.hizDownBGL] }),
      compute: { module: device.createShaderModule({ label: "clusters-hiz-down", code: HIZ_DOWNSAMPLE_WGSL }), entryPoint: "main" },
    });

    this.resolveModule = device.createShaderModule({ label: "clusters-resolve", code: RESOLVE_VISBUFFER_WGSL });
    this.resolveOffscreenModule = device.createShaderModule({ label: "clusters-resolve-offscreen", code: RESOLVE_VISBUFFER_OFFSCREEN_WGSL });
    this.resolveBGL = device.createBindGroupLayout({
      label: "clusters-resolve-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 4, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 5, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 6, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "uint" } },
        { binding: 7, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 8, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
        { binding: 9, visibility: GPU_STAGE_FRAGMENT, sampler: { type: "filtering" } },
        { binding: 10, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 11, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
        { binding: 12, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "read-only-storage" } },
      ],
    });
    this.biomeEnvBGL = device.createBindGroupLayout({
      label: "clusters-biome-env-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
        { binding: 2, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
        { binding: 3, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
        { binding: 4, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
        { binding: 5, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
        { binding: 6, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 7, visibility: GPU_STAGE_FRAGMENT, sampler: { type: "filtering" } },
        { binding: 8, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "float" } },
        { binding: 9, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
      ],
    });
    this.resolvePipelineLayout = device.createPipelineLayout({
      label: "clusters-resolve-layout",
      bindGroupLayouts: [this.resolveBGL, this.biomeEnvBGL],
    });
    this.resolveOffscreenPipeline = device.createRenderPipeline({
      label: "clusters-resolve-offscreen",
      layout: this.resolvePipelineLayout,
      vertex: { module: this.resolveOffscreenModule, entryPoint: "vsFullscreen" },
      fragment: {
        module: this.resolveOffscreenModule,
        entryPoint: "fsResolve",
        targets: [{ format: "rgba16float" }, { format: "r32float" }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.shadowDepthModule = device.createShaderModule({ label: "clusters-shadow-depth", code: SHADOW_DEPTH_WGSL });
    this.shadowDepthBGL = device.createBindGroupLayout({
      label: "clusters-shadow-depth-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_VERTEX, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 4, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 5, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 6, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
      ],
    });
    this.shadowDepthPipelineLayout = device.createPipelineLayout({
      label: "clusters-shadow-depth-layout",
      bindGroupLayouts: [this.shadowDepthBGL],
    });

    this.shadowVoxelDepthModule = device.createShaderModule({
      label: "clusters-shadow-voxel-depth",
      code: SHADOW_VOXEL_DEPTH_WGSL,
    });
    const shadowVoxVis = GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT;
    this.shadowVoxelDepthBGL = device.createBindGroupLayout({
      label: "clusters-shadow-voxel-depth-bgl",
      entries: [
        { binding: 0, visibility: shadowVoxVis, buffer: { type: "uniform" } },
        { binding: 1, visibility: shadowVoxVis, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: shadowVoxVis, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: shadowVoxVis, buffer: { type: "read-only-storage" } },
        { binding: 4, visibility: shadowVoxVis, buffer: { type: "read-only-storage" } },
        { binding: 5, visibility: shadowVoxVis, buffer: { type: "read-only-storage" } },
      ],
    });
    this.shadowVoxelDepthPipelineLayout = device.createPipelineLayout({
      label: "clusters-shadow-voxel-depth-layout",
      bindGroupLayouts: [this.shadowVoxelDepthBGL],
    });
    this.hizFoldModule = device.createShaderModule({ label: "clusters-hiz-fold", code: HIZ_TO_DEPTH_WGSL });
    this.hizFoldBGL = device.createBindGroupLayout({
      label: "clusters-hiz-fold-bgl",
      entries: [
        { binding: 0, visibility: GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPU_STAGE_FRAGMENT, texture: { sampleType: "unfilterable-float" } },
      ],
    });

    // Allocate persistent runtime GPU buffers
    this.frameUniformBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-frame-uniforms",
        size: FRAME_UNIFORM_TOTAL_BYTES,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );
    this.shadowFrameUniformBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-shadow-frame-uniforms",
        size: FRAME_UNIFORM_STRIDE,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );
    this.biomeEnvBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-biome-env",
        size: BIOME_ENV_UNIFORM_BYTES,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );
    this.biomeMaterialsBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-biome-materials",
        size: BIOME_MATERIALS_UNIFORM_BYTES,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );
    this.biomeTreeMaterialsBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-biome-tree-materials",
        size: BIOME_TREE_MATERIALS_UNIFORM_BYTES,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );
    this.hizFoldUniformBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-hiz-fold-uniform",
        size: HIZ_FOLD_UNIFORM_BYTES,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );

    const queueByteSize = QUEUE_HEADER_BYTES + this.maxQueueItems * QUEUE_ITEM_BYTES;
    this.queueBufA = this.trackBuffer(
      device.createBuffer({
        label: "clusters-bvh-queue-a",
        size: queueByteSize,
        usage: GPU_BUF.STORAGE | GPU_BUF.INDIRECT | GPU_BUF.COPY_DST,
      }),
    );
    this.queueBufB = this.trackBuffer(
      device.createBuffer({
        label: "clusters-bvh-queue-b",
        size: queueByteSize,
        usage: GPU_BUF.STORAGE | GPU_BUF.INDIRECT | GPU_BUF.COPY_DST,
      }),
    );
    this.retryInstancesBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-retry-instances",
        size: queueByteSize,
        usage: GPU_BUF.STORAGE | GPU_BUF.INDIRECT | GPU_BUF.COPY_DST,
      }),
    );

    this.retryClusterIndirectBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-retry-cluster-indirect",
        size: 16,
        usage: GPU_BUF.INDIRECT | GPU_BUF.COPY_DST,
      }),
    );

    const totalVisibleSlots =
      this.maxVisibleClusters +
      this.maxSwClusters +
      this.maxVoxelClusters * 2 +
      this.maxRetryClusters;
    this.visibleClustersBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-visible-slots",
        size: totalVisibleSlots * VISIBLE_SLOT_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );

    this.voxelBrickBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-voxel-bricks",
        size: VOXEL_BRICK_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );

    this.boneTransformsBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-bone-transforms",
        size: BONE_TRANSFORM_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );
    device.queue.writeBuffer(this.boneTransformsBuf, 0, new Float32Array([0, 0, 0, 1, 0, 0, 0, 0]));

    this.drawAndStatsBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-draw-and-stats",
        size: DRAW_AND_STATS_BYTES,
        usage: GPU_BUF.STORAGE | GPU_BUF.INDIRECT | GPU_BUF.COPY_SRC | GPU_BUF.COPY_DST,
      }),
    );

    this.statsReadbackBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-stats-readback",
        size: DRAW_AND_STATS_BYTES,
        usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
      }),
    );

    this.hizUniformBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-hiz-uniforms",
        size: HIZ_MAX_MIPS * HIZ_UNIFORM_STRIDE,
        usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST,
      }),
    );

    // Dummy 8-byte swVisBuf initially (resized to W*H*8 on Tier A when viewport is known)
    this.swVisBufCapacityBytes = 8;
    this.swVisBuf = this.trackBuffer(
      device.createBuffer({
        label: "clusters-sw-visbuf",
        size: 8,
        usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
      }),
    );

    if (this.hasTimestamps) {
      this.timestampQuerySet = device.createQuerySet({
        label: "clusters-timestamps",
        type: "timestamp",
        count: TIMESTAMP_COUNT,
      });
      this.liveQuerySets.add(this.timestampQuerySet);
      this.timestampResolveBuf = this.trackBuffer(
        device.createBuffer({
          label: "clusters-ts-resolve",
          size: TIMESTAMP_COUNT * 8,
          usage: GPU_BUF.QUERY_RESOLVE | GPU_BUF.COPY_SRC,
        }),
      );
      this.timestampReadbackBuf = this.trackBuffer(
        device.createBuffer({
          label: "clusters-ts-readback",
          size: TIMESTAMP_COUNT * 8,
          usage: GPU_BUF.MAP_READ | GPU_BUF.COPY_DST,
        }),
      );
    }

    // Mipmapped procedural rock detail texture for analytic textureSampleGrad in Pass 8
    const mips = buildProceduralRockMipChain(256);
    this.rockDetailTex = this.trackTexture(
      device.createTexture({
        label: "clusters-rock-detail",
        size: { width: 256, height: 256 },
        mipLevelCount: mips.length,
        format: "rgba8unorm",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
      }),
    );
    for (let level = 0; level < mips.length; level++) {
      const m = mips[level];
      device.queue.writeTexture(
        { texture: this.rockDetailTex, mipLevel: level },
        m.data as Uint8Array<ArrayBuffer>,
        { bytesPerRow: m.width * 4, rowsPerImage: m.height },
        { width: m.width, height: m.height },
      );
    }
    this.rockDetailView = this.rockDetailTex.createView();
    this.rockSampler = device.createSampler({
      label: "clusters-rock-sampler",
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
      maxAnisotropy: 4,
    });
    this.clampSampler = device.createSampler({
      label: "clusters-clamp-sampler",
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });

    this.placeholderArrayTex = this.trackTexture(
      device.createTexture({
        label: "clusters-placeholder-array",
        size: { width: 1, height: 1, depthOrArrayLayers: 6 },
        format: "rgba8unorm",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
      }),
    );
    const placeholderArrayBytes = new Uint8Array(6 * 4);
    for (let layer = 0; layer < 6; layer++) {
      placeholderArrayBytes[layer * 4 + 0] = 128;
      placeholderArrayBytes[layer * 4 + 1] = 128;
      placeholderArrayBytes[layer * 4 + 2] = 255;
      placeholderArrayBytes[layer * 4 + 3] = 255;
    }
    device.queue.writeTexture(
      { texture: this.placeholderArrayTex },
      placeholderArrayBytes,
      { bytesPerRow: 4, rowsPerImage: 1 },
      { width: 1, height: 1, depthOrArrayLayers: 6 },
    );
    this.placeholderArrayView = this.placeholderArrayTex.createView({ dimension: "2d-array" });

    this.placeholderFloat2dTex = this.trackTexture(
      device.createTexture({
        label: "clusters-placeholder-2d",
        size: { width: 1, height: 1 },
        format: "rgba8unorm",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST,
      }),
    );
    device.queue.writeTexture(
      { texture: this.placeholderFloat2dTex },
      new Uint8Array([255, 255, 128, 0]),
      { bytesPerRow: 4, rowsPerImage: 1 },
      { width: 1, height: 1 },
    );
    this.placeholderFloat2dView = this.placeholderFloat2dTex.createView();

    this.placeholderDepth2dTex = this.trackTexture(
      device.createTexture({
        label: "clusters-placeholder-depth",
        size: { width: 1, height: 1 },
        format: "depth32float",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.RENDER_ATTACHMENT,
      }),
    );
    this.placeholderDepth2dView = this.placeholderDepth2dTex.createView();
    this.biomeEnvBG = this.buildBiomeEnvBindGroup();

    // Static bind groups
    this.resetBG = device.createBindGroup({
      layout: this.resetPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.queueBufA } },
        { binding: 1, resource: { buffer: this.queueBufB } },
        { binding: 2, resource: { buffer: this.drawAndStatsBuf } },
        { binding: 3, resource: { buffer: this.retryInstancesBuf } },
      ],
    });
    this.clearQueueABG = device.createBindGroup({
      layout: this.clearQueuePipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.queueBufA } }],
    });
    this.clearQueueBBG = device.createBindGroup({
      layout: this.clearQueuePipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.queueBufB } }],
    });
    this.clampDrawArgsP1BG = device.createBindGroup({
      layout: this.clampDrawArgsPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.frameUniformBuf, offset: 0, size: FRAME_UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.drawAndStatsBuf } },
      ],
    });
    this.clampDrawArgsP2BG = device.createBindGroup({
      layout: this.clampDrawArgsPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.frameUniformBuf, offset: FRAME_UNIFORM_STRIDE, size: FRAME_UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.drawAndStatsBuf } },
      ],
    });
    this.shadowClampDrawArgsBG = device.createBindGroup({
      layout: this.clampDrawArgsPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.shadowFrameUniformBuf, offset: 0, size: FRAME_UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.drawAndStatsBuf } },
      ],
    });
  }

  private trackBuffer(buf: GPUBuffer): GPUBuffer {
    this.liveBuffers.add(buf);
    return buf;
  }

  private releaseBuffer(buf: GPUBuffer | null): null {
    if (buf) {
      this.liveBuffers.delete(buf);
      buf.destroy();
    }
    return null;
  }

  private trackTexture(tex: GPUTexture): GPUTexture {
    this.liveTextures.add(tex);
    return tex;
  }

  private releaseTexture(tex: GPUTexture | null): null {
    if (tex) {
      this.liveTextures.delete(tex);
      tex.destroy();
    }
    return null;
  }

  /**
   * Upload 1..16 parsed `.cmesh` prototypes into the unified GPU mega-pool (supporting mixed triangle
   * clusters, `4x4x4` SGGX `VoxelBrick` clusters, and hierarchical sub-mesh assemblies via `meshId`).
   */
  uploadMeshes(meshes: readonly ParsedCmesh[]): void {
    if (this.disposed) throw new Error("ClusterRenderer is disposed");
    if (meshes.length === 0 || meshes.length > MAX_MESH_PROTOTYPES) {
      throw new Error(`ClusterRenderer.uploadMeshes expects 1..${MAX_MESH_PROTOTYPES} meshes (got ${meshes.length})`);
    }

    this.bvhBuf = this.releaseBuffer(this.bvhBuf);
    this.clusterBuf = this.releaseBuffer(this.clusterBuf);
    this.vertexBuf = this.releaseBuffer(this.vertexBuf);
    this.indexBuf = this.releaseBuffer(this.indexBuf);
    this.releaseBuffer(this.voxelBrickBuf);

    let totalBvhNodes = 0;
    let totalClusters = 0;
    let totalVertices = 0;
    let totalIndexBytes = 0;
    let totalVoxelBricks = 0;

    for (const m of meshes) {
      totalBvhNodes += m.header.bvhNodeCount;
      totalClusters += m.header.clusterCount;
      totalVertices += m.header.vertexCount;
      totalIndexBytes += align4(m.indexBytes.byteLength);
      totalVoxelBricks += m.voxelBrickCount;
    }

    const bvhMerged = new Uint8Array(Math.max(16, totalBvhNodes * BVH4_NODE_BYTES));
    const clusterMerged = new Uint8Array(Math.max(16, totalClusters * CLUSTER_DESC_BYTES));
    const vertexMerged = new Uint8Array(Math.max(16, totalVertices * PACKED_VERTEX_BYTES));
    const indexMerged = new Uint8Array(Math.max(16, totalIndexBytes));
    const voxelMerged = new Uint8Array(Math.max(VOXEL_BRICK_BYTES, totalVoxelBricks * VOXEL_BRICK_BYTES));

    const bvhDv = new DataView(bvhMerged.buffer);
    const clusterDv = new DataView(clusterMerged.buffer);

    const metas: MergedMeshMeta[] = [];
    let bvhBase = 0;
    let clusterBase = 0;
    let vertexBase = 0;
    let indexByteBase = 0;
    let voxelBrickBase = 0;
    let maxBvhDepth = 0;
    let maxDagLevelCount = 1;

    for (const m of meshes) {
      // Copy & fix up BVH4 childRefs
      bvhMerged.set(m.bvhBytes, bvhBase * BVH4_NODE_BYTES);
      if (bvhBase !== 0 || clusterBase !== 0) {
        for (let n = 0; n < m.header.bvhNodeCount; n++) {
          const refsOff = (bvhBase + n) * BVH4_NODE_BYTES + 96;
          for (let c = 0; c < 4; c++) {
            const ref = bvhDv.getUint32(refsOff + c * 4, true);
            if (ref === BVH_EMPTY_CHILD) continue;
            if ((ref & BVH_LEAF_BIT) !== 0) {
              const { firstCluster, clusterCount } = decodeBvhLeafRef(ref);
              bvhDv.setUint32(refsOff + c * 4, encodeBvhLeafRef(firstCluster + clusterBase, clusterCount), true);
            } else {
              bvhDv.setUint32(refsOff + c * 4, (ref + bvhBase) >>> 0, true);
            }
          }
        }
      }

      // Copy & fix up ClusterDesc vertexOffset / triByteOffset (or voxel brick index)
      clusterMerged.set(m.clusterBytes, clusterBase * CLUSTER_DESC_BYTES);
      if (vertexBase !== 0 || indexByteBase !== 0 || voxelBrickBase !== 0) {
        for (let c = 0; c < m.header.clusterCount; c++) {
          const off = (clusterBase + c) * CLUSTER_DESC_BYTES;
          const primFlagsAndBone = clusterDv.getUint32(off + 76, true);
          if ((primFlagsAndBone & CLUSTER_FLAG_VOXEL) !== 0) {
            const brickIdx = clusterDv.getUint32(off + 56, true);
            clusterDv.setUint32(off + 56, (brickIdx + voxelBrickBase) >>> 0, true);
          } else {
            const vOff = clusterDv.getUint32(off + 56, true);
            const iOff = clusterDv.getUint32(off + 60, true);
            clusterDv.setUint32(off + 56, (vOff + vertexBase) >>> 0, true);
            clusterDv.setUint32(off + 60, (iOff + indexByteBase) >>> 0, true);
          }
        }
      }

      if (m.vertexBytes.byteLength > 0) {
        vertexMerged.set(m.vertexBytes, vertexBase * PACKED_VERTEX_BYTES);
      }
      if (m.indexBytes.byteLength > 0) {
        indexMerged.set(m.indexBytes, indexByteBase);
      }
      if (m.voxelBytes.byteLength > 0) {
        voxelMerged.set(m.voxelBytes, voxelBrickBase * VOXEL_BRICK_BYTES);
      }

      metas.push({
        aabbMin: m.header.aabbMin,
        extentScale: m.header.extentScale,
        rootSphere: m.rootSphere,
        rootBvhNode: bvhBase,
        dagLevelCount: Math.max(1, m.dagLevelCount),
        headerFlags: m.header.flags >>> 0,
        voxelBrickBase,
        maxBvhDepth: m.header.maxBvhDepth,
      });

      bvhBase += m.header.bvhNodeCount;
      clusterBase += m.header.clusterCount;
      vertexBase += m.header.vertexCount;
      indexByteBase += align4(m.indexBytes.byteLength);
      voxelBrickBase += m.voxelBrickCount;
      if (m.header.maxBvhDepth > maxBvhDepth) maxBvhDepth = m.header.maxBvhDepth;
      if (m.dagLevelCount > maxDagLevelCount) maxDagLevelCount = m.dagLevelCount;
    }

    const makeStorage = (label: string, src: Uint8Array) => {
      const byteLength = Math.max(16, align4(src.byteLength));
      const buf = this.trackBuffer(
        this.device.createBuffer({
          label,
          size: byteLength,
          usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
        }),
      );
      this.device.queue.writeBuffer(buf, 0, src.buffer, src.byteOffset, src.byteLength);
      return buf;
    };

    this.meshes = [...meshes];
    this.mesh = meshes[0];
    this.mergedMeshMetas = metas;
    this.maxBvhDepth = maxBvhDepth;
    this.maxDagLevelCount = maxDagLevelCount;
    this.hasAnyVoxels = totalVoxelBricks > 0;

    this.bvhBuf = makeStorage("clusters-bvh4", bvhMerged);
    this.clusterBuf = makeStorage("clusters-descs", clusterMerged);
    this.vertexBuf = makeStorage("clusters-vertices", vertexMerged);
    this.indexBuf = makeStorage("clusters-indices", indexMerged);
    this.voxelBrickBuf = makeStorage("clusters-voxel-bricks", voxelMerged);
    this.hasPrevHiZ = false;
    this.rebuildShadowBindGroups();
    this.rebuildDynamicBindGroups();
  }

  /** Upload a single parsed `.cmesh` binary mesh (delegates to `uploadMeshes([cmesh])`). */
  uploadMesh(cmesh: ParsedCmesh): void {
    this.uploadMeshes([cmesh]);
  }

  /** Alias for `uploadMesh`. */
  setMesh(cmesh: ParsedCmesh): void {
    this.uploadMesh(cmesh);
  }

  getMeshes(): readonly ParsedCmesh[] {
    return this.meshes;
  }

  /** Upload per-species PBR & scan material descriptors (`uMaterials`, up to 16 entries). */
  setMaterials(materials: readonly ClusterRockMaterial[]): void {
    if (this.disposed) return;
    this.biomeMaterialsF32.fill(0);
    const count = Math.min(16, materials.length);
    for (let i = 0; i < count; i++) {
      const m = materials[i];
      const o = i * 16;
      this.biomeMaterialsF32[o + 0] = m.baseColor[0];
      this.biomeMaterialsF32[o + 1] = m.baseColor[1];
      this.biomeMaterialsF32[o + 2] = m.baseColor[2];
      this.biomeMaterialsF32[o + 3] = m.roughness;

      this.biomeMaterialsF32[o + 4] = m.veinColor[0];
      this.biomeMaterialsF32[o + 5] = m.veinColor[1];
      this.biomeMaterialsF32[o + 6] = m.veinColor[2];
      this.biomeMaterialsF32[o + 7] = m.strataFreq;

      this.biomeMaterialsF32[o + 8] = m.lichenColor[0];
      this.biomeMaterialsF32[o + 9] = m.lichenColor[1];
      this.biomeMaterialsF32[o + 10] = m.lichenColor[2];
      this.biomeMaterialsF32[o + 11] = m.strataTilt;

      this.biomeMaterialsF32[o + 12] = m.mossAffinity;
      this.biomeMaterialsF32[o + 13] = m.lichenAffinity;
      this.biomeMaterialsF32[o + 14] = m.scanLayer;
      this.biomeMaterialsF32[o + 15] = m.texScale;
    }
    this.device.queue.writeBuffer(this.biomeMaterialsBuf, 0, this.biomeMaterialsF32);
  }

  /** Upload per-species seasonal foliage/bark SGGX material descriptors (`uTreeMaterials`, up to 32 entries). */
  setTreeMaterials(materials: readonly ClusterTreeMaterial[]): void {
    if (this.disposed) return;
    this.biomeTreeMaterialsF32.fill(0);
    const count = Math.min(32, materials.length);
    for (let i = 0; i < count; i++) {
      const m = materials[i];
      const o = i * 12;
      this.biomeTreeMaterialsF32[o + 0] = m.leafColor[0];
      this.biomeTreeMaterialsF32[o + 1] = m.leafColor[1];
      this.biomeTreeMaterialsF32[o + 2] = m.leafColor[2];
      this.biomeTreeMaterialsF32[o + 3] = m.sigmaVert;

      this.biomeTreeMaterialsF32[o + 4] = m.barkColor[0];
      this.biomeTreeMaterialsF32[o + 5] = m.barkColor[1];
      this.biomeTreeMaterialsF32[o + 6] = m.barkColor[2];
      this.biomeTreeMaterialsF32[o + 7] = m.undersideFlash;

      this.biomeTreeMaterialsF32[o + 8] = m.throughTint[0];
      this.biomeTreeMaterialsF32[o + 9] = m.throughTint[1];
      this.biomeTreeMaterialsF32[o + 10] = m.throughTint[2];
      this.biomeTreeMaterialsF32[o + 11] = m.transmittance;
    }
    const prevHasTree = this.hasTreeMaterials;
    this.hasTreeMaterials = count > 0;
    this.device.queue.writeBuffer(this.biomeTreeMaterialsBuf, 0, this.biomeTreeMaterialsF32);
    if (this.hasTreeMaterials !== prevHasTree) {
      this.biomeEnvU32[52] = this.hasTreeMaterials
        ? (this.biomeEnvU32[52] | 256) >>> 0
        : (this.biomeEnvU32[52] & ~256) >>> 0;
      this.device.queue.writeBuffer(this.biomeEnvBuf, 52 * 4, this.biomeEnvData, 52 * 4, 4);
    }
  }

  /** Update Biome PBR lighting, atmosphere, weather, and shadow cascade uniforms (`uBiomeEnv`). */
  setBiomeEnvironment(env: ClusterBiomeEnvironment): void {
    if (this.disposed) return;
    const f = this.biomeEnvF32;
    const u = this.biomeEnvU32;
    f.fill(0);

    const sunTint = env.sunTint ?? [1.1, 1.0, 0.85];
    const shadeTint = env.shadeTint ?? [0.22, 0.3, 0.42];
    const beta = env.betaExt ?? [1.2e-5, 2.8e-5, 6.2e-5];
    f[0] = sunTint[0]; f[1] = sunTint[1]; f[2] = sunTint[2]; f[3] = 0;
    f[4] = shadeTint[0]; f[5] = shadeTint[1]; f[6] = shadeTint[2]; f[7] = env.waterLevel ?? -999;
    f[8] = env.moss ?? 0.5; f[9] = env.lichen ?? 0.35; f[10] = env.wetness ?? 0; f[11] = env.snow ?? 0;
    f[12] = env.hazeScaleHeight ?? 1200; f[13] = env.groundElevation ?? 0; f[14] = env.aerialStrength ?? 1; f[15] = env.sunIntensity ?? 1;
    f[16] = beta[0]; f[17] = beta[1]; f[18] = beta[2]; f[19] = env.mieAnisotropy ?? 0.76;

    const means = env.scanMeans;
    f[20] = means && means.length > 0 ? means[0] : 0.35;
    f[21] = means && means.length > 1 ? means[1] : 0.35;
    f[22] = means && means.length > 2 ? means[2] : 0.35;
    f[23] = means && means.length > 3 ? means[3] : 0.35;
    f[24] = means && means.length > 4 ? means[4] : 0.35;
    f[25] = means && means.length > 5 ? means[5] : 0.35;
    f[26] = env.lodDistance ?? 38;
    f[27] = 0;

    if (env.cascadeViewProj && env.cascadeViewProj.length >= 16) {
      for (let i = 0; i < 16; i++) f[28 + i] = env.cascadeViewProj[i];
    } else {
      f[28] = 1; f[33] = 1; f[38] = 1; f[43] = 1;
    }

    const cascRes = Math.max(1, env.cascadeResolution ?? 1536);
    f[44] = env.useCascade ? 1 : 0;
    f[45] = env.cascadeReversedDepth ? 1 : 0;
    f[46] = 1 / cascRes;
    f[47] = env.cascadeHalfMeters ?? 48;

    const area = env.shadowArea ?? [-160, -160, 1 / 320, 1 / 320];
    f[48] = area[0]; f[49] = area[1]; f[50] = area[2]; f[51] = area[3];

    const flags =
      ((env.useBiomePbr ?? true) ? 1 : 0) |
      (env.useScans ? 2 : 0) |
      (env.useSkyLut ? 4 : 0) |
      (env.useShadowMap ? 8 : 0) |
      (env.useCascade ? 16 : 0) |
      (env.cascadeReversedDepth ? 32 : 0) |
      (env.useVsm ? 64 : 0) |
      (env.vsmCanopyTransmittance ? 128 : 0) |
      (this.hasTreeMaterials ? 256 : 0) |
      (env.skyLutLinearHdr ? 512 : 0);
    u[52] = flags >>> 0;
    f[53] = env.skyLutLinearHdr ? (env.skyLutGain ?? 0.24) : 0;
    u[54] = 0; u[55] = 0;

    if (env.useVsm && env.vsmBasisU && env.vsmBasisV) {
      f[56] = env.vsmBasisU[0]; f[57] = env.vsmBasisU[1]; f[58] = env.vsmBasisU[2]; f[59] = env.vsmDepthX ?? 160;
      f[60] = env.vsmBasisV[0]; f[61] = env.vsmBasisV[1]; f[62] = env.vsmBasisV[2]; f[63] = env.vsmDepthY ?? 1 / 320;
      for (let c = 0; c < 5; c++) {
        const o = env.vsmOrigins?.[c];
        f[64 + c * 4 + 0] = o ? o[0] : 0;
        f[64 + c * 4 + 1] = o ? o[1] : 0;
        f[64 + c * 4 + 2] = o ? o[2] : 1;
        f[64 + c * 4 + 3] = o ? o[3] : 1;
      }
    } else {
      f.fill(0, 56, 84);
    }

    this.device.queue.writeBuffer(this.biomeEnvBuf, 0, this.biomeEnvData, 0, BIOME_ENV_STRUCT_BYTES);
  }

  private buildBiomeEnvBindGroup(): GPUBindGroup {
    const refs = this.boundBiomeTexRefs;
    return this.device.createBindGroup({
      layout: this.biomeEnvBGL,
      entries: [
        { binding: 0, resource: { buffer: this.biomeEnvBuf, offset: 0, size: BIOME_ENV_STRUCT_BYTES } },
        { binding: 1, resource: { buffer: this.biomeMaterialsBuf, offset: 0, size: BIOME_MATERIALS_UNIFORM_BYTES } },
        { binding: 2, resource: refs.rockAlbedoArray ? refs.rockAlbedoArray.createView({ dimension: "2d-array" }) : this.placeholderArrayView },
        { binding: 3, resource: refs.rockNormalArray ? refs.rockNormalArray.createView({ dimension: "2d-array" }) : this.placeholderArrayView },
        { binding: 4, resource: refs.skyLut ? refs.skyLut.createView() : this.placeholderFloat2dView },
        { binding: 5, resource: refs.shadowMap ? refs.shadowMap.createView() : this.placeholderFloat2dView },
        { binding: 6, resource: refs.cascadeDepth ? refs.cascadeDepth.createView() : this.placeholderDepth2dView },
        { binding: 7, resource: this.clampSampler },
        { binding: 8, resource: refs.vsmPageTable ? refs.vsmPageTable.createView() : this.placeholderFloat2dView },
        { binding: 9, resource: { buffer: this.biomeTreeMaterialsBuf, offset: 0, size: BIOME_TREE_MATERIALS_UNIFORM_BYTES } },
      ],
    });
  }

  /** Bind Biome scan arrays, sky LUT, far shadow map, and near shadow cascade/VSM textures for Group 1 resolve. */
  setBiomeTextures(textures: ClusterBiomeTextures): void {
    if (this.disposed) return;
    const nextAlbedo = textures.rockAlbedoArray ?? null;
    const nextNormal = textures.rockNormalArray ?? null;
    const nextSky = textures.skyLut ?? null;
    const nextShadow = textures.shadowMap ?? null;
    const nextCascade = textures.cascadeDepth ?? null;
    const nextVsmPt = textures.vsmPageTable ?? null;
    const prev = this.boundBiomeTexRefs;
    if (
      nextAlbedo === prev.rockAlbedoArray &&
      nextNormal === prev.rockNormalArray &&
      nextSky === prev.skyLut &&
      nextShadow === prev.shadowMap &&
      nextCascade === prev.cascadeDepth &&
      nextVsmPt === prev.vsmPageTable
    ) {
      return;
    }
    prev.rockAlbedoArray = nextAlbedo;
    prev.rockNormalArray = nextNormal;
    prev.skyLut = nextSky;
    prev.shadowMap = nextShadow;
    prev.cascadeDepth = nextCascade;
    prev.vsmPageTable = nextVsmPt;
    this.biomeEnvBG = this.buildBiomeEnvBindGroup();
  }

  /**
   * Bind an optional external opaque depth texture (e.g. a coarse terrain depth prepass) to be
   * conservatively folded into Hi-Z mip 0 so distant rocks and voxel trees hidden behind ridges
   * are occluded in Pass 1 & Pass 2. Pass `null` to disable.
   */
  setExternalOccluderDepth(
    tex: GPUTexture | null,
    width = 0,
    height = 0,
    reversedDepth = true,
  ): void {
    if (this.disposed) return;
    const nextW = tex ? Math.max(1, Math.floor(width || tex.width)) : 0;
    const nextH = tex ? Math.max(1, Math.floor(height || tex.height)) : 0;
    const nextRev = Boolean(reversedDepth);
    if (
      tex === this.extOccluderTex &&
      nextW === this.extOccluderW &&
      nextH === this.extOccluderH &&
      nextRev === this.extOccluderRevZ
    ) {
      return;
    }
    const texChanged = tex !== this.extOccluderTex;
    this.extOccluderTex = tex;
    this.extOccluderView = tex ? tex.createView() : null;
    this.extOccluderW = nextW;
    this.extOccluderH = nextH;
    this.extOccluderRevZ = nextRev;
    this.hizUniformCachedKey = "";
    if (texChanged && this.hizLevels.length > 0 && this.depthHwView) {
      this.rebuildHiZBindGroups();
    }
  }

  getOffscreenTextures(): ClusterOffscreenResult | null {
    if (!this.offscreenColorTex || !this.offscreenDepthTex) return null;
    return {
      colorTex: this.offscreenColorTex,
      depthTex: this.offscreenDepthTex,
      width: this.offscreenWidth,
      height: this.offscreenHeight,
    };
  }

  private ensureOffscreenTextures(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.offscreenWidth && h === this.offscreenHeight && this.offscreenColorTex && this.offscreenDepthTex) {
      return;
    }
    this.offscreenColorTex = this.releaseTexture(this.offscreenColorTex);
    this.offscreenDepthTex = this.releaseTexture(this.offscreenDepthTex);
    this.offscreenColorTex = this.trackTexture(
      this.device.createTexture({
        label: "clusters-offscreen-color",
        size: { width: w, height: h },
        format: "rgba16float",
        usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING,
      }),
    );
    this.offscreenDepthTex = this.trackTexture(
      this.device.createTexture({
        label: "clusters-offscreen-depth",
        size: { width: w, height: h },
        format: "r32float",
        usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING,
      }),
    );
    this.offscreenColorView = this.offscreenColorTex.createView();
    this.offscreenDepthView = this.offscreenDepthTex.createView();
    this.offscreenWidth = w;
    this.offscreenHeight = h;
  }

  /** Upload instance world transforms & assembly bindings (`InstanceDesc[]`, 80 bytes per instance). */
  setInstances(transforms: readonly ClusterInstanceTransform[]): void {
    if (this.disposed) throw new Error("ClusterRenderer is disposed");
    const packed = packClusterInstancesGpu(transforms);
    this.instanceCount = transforms.length;
    this.hasPrevHiZ = false;
    if (this.instanceCount === 0) {
      this.stats.visibleInstances = 0;
      this.stats.visitedBvhNodes = 0;
      this.stats.testedClusters = 0;
      this.stats.visibleClusters = 0;
      this.stats.visibleTriangles = 0;
      this.stats.hwClusters = 0;
      this.stats.swClusters = 0;
      this.stats.voxelClusters = 0;
      this.stats.visibleVoxels = 0;
      this.stats.occludedInstances = 0;
      this.stats.disoccludedInstances = 0;
      this.stats.occludedClusters = 0;
      this.stats.disoccludedClusters = 0;
      this.stats.queueOverflow = 0;
      this.stats.clusterOverflow = 0;
      this.stats.retryOverflow = 0;
    }
    const neededBytes = Math.max(INSTANCE_GPU_DESC_BYTES, packed.byteLength);
    if (!this.instanceBuf || this.instanceBuf.size < neededBytes) {
      this.instanceBuf = this.releaseBuffer(this.instanceBuf);
      this.instanceBuf = this.trackBuffer(
        this.device.createBuffer({
          label: "clusters-instances",
          size: neededBytes,
          usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
        }),
      );
    }
    if (packed.byteLength > 0) {
      this.device.queue.writeBuffer(this.instanceBuf, 0, packed.buffer, packed.byteOffset, packed.byteLength);
    }
    this.rebuildShadowBindGroups();
    this.rebuildDynamicBindGroups();
  }

  /**
   * Expand hierarchical sub-mesh assemblies (e.g. skinned tree trunk + socket-mounted modular
   * 3D shoot / broadleaf bough `.cmesh` prototypes) into flat GPU `InstanceDesc[]` records.
   */
  setAssemblies(assemblies: readonly ClusterAssemblyInstance[]): void {
    this.setInstances(expandClusterAssemblies(assemblies));
  }

  /**
   * Upload world-space rigid `SO(3)` bone transforms (`BoneTransform[]`, 32 bytes per bone:
   * `quat(x,y,z,w)`, `trans(x,y,z)`, `gustActivity`). Zero allocations per frame once capacity is reached.
   */
  setBoneTransforms(data: Float32Array, boneCount?: number): void {
    if (this.disposed) throw new Error("ClusterRenderer is disposed");
    const maxCount = Math.floor(data.length / 8);
    const count = Math.max(0, Math.min(maxCount, Math.floor(boneCount ?? maxCount)));
    const neededBytes = Math.max(BONE_TRANSFORM_BYTES, count * BONE_TRANSFORM_BYTES);
    let needRebind = this.externalBoneBuf !== null;
    this.externalBoneBuf = null;

    if (this.boneTransformsBuf.size < neededBytes) {
      this.releaseBuffer(this.boneTransformsBuf);
      this.boneTransformsBuf = this.trackBuffer(
        this.device.createBuffer({
          label: "clusters-bone-transforms",
          size: neededBytes,
          usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
        }),
      );
      needRebind = true;
    }
    this.boneTransformCount = count;
    if (count > 0 && data.byteLength >= count * BONE_TRANSFORM_BYTES) {
      this.device.queue.writeBuffer(
        this.boneTransformsBuf,
        0,
        data.buffer,
        data.byteOffset,
        count * BONE_TRANSFORM_BYTES,
      );
    }
    if (needRebind) {
      this.rebuildShadowBindGroups();
      this.rebuildDynamicBindGroups();
    }
  }

  /**
   * Bind an external GPU storage buffer holding `BoneTransform[]` (e.g. written directly by a GPU wind solver).
   * Pass `null` to revert to the internal `setBoneTransforms(...)` buffer. The renderer does not destroy external buffers.
   */
  setBoneTransformsBuffer(buffer: GPUBuffer | null, boneCount: number): void {
    if (this.disposed) throw new Error("ClusterRenderer is disposed");
    const changed = this.externalBoneBuf !== buffer;
    this.externalBoneBuf = buffer;
    this.boneTransformCount = buffer ? Math.max(0, Math.floor(boneCount)) : 0;
    if (changed) {
      this.rebuildShadowBindGroups();
      this.rebuildDynamicBindGroups();
    }
  }

  getBoneTransformCount(): number {
    return this.boneTransformCount;
  }

  private getActiveBoneBuffer(): GPUBuffer {
    return this.externalBoneBuf ?? this.boneTransformsBuf;
  }

  /** Toggle freezing the culling camera & prev-frame Hi-Z (for inspecting the frozen frustum/occlusion cut). */
  setFreezeCullingCamera(frozen: boolean): void {
    const next = Boolean(frozen);
    if (next === this.freezeCullingCamera) return;
    this.freezeCullingCamera = next;
    if (next) {
      if (!this.frozenCullCamera && this.lastViewCamera) {
        this.frozenCullCamera = {
          viewProj: this.lastViewCamera.viewProj.slice(),
          viewMatrix: this.lastViewCamera.viewMatrix.slice(),
          projParams: [...this.lastViewCamera.projParams],
          frustumPlanes: this.lastViewCamera.frustumPlanes.slice(),
          position: [...this.lastViewCamera.position],
          near: this.lastViewCamera.near,
          projScale: this.lastViewCamera.projScale,
        };
      }
    } else {
      this.frozenCullCamera = null;
      this.hasPrevHiZ = false;
    }
  }

  isCullingCameraFrozen(): boolean {
    return this.freezeCullingCamera;
  }

  getMesh(): ParsedCmesh | null {
    return this.mesh;
  }

  getInstanceCount(): number {
    return this.instanceCount;
  }

  getHiZTexture(): GPUTexture | null {
    return this.prevHiZTex;
  }

  getStats(): ClusterFrameStats {
    return { ...this.stats };
  }

  getGpuResourceCounts(): ClusterGpuResourceCounts {
    return {
      buffers: this.liveBuffers.size,
      textures: this.liveTextures.size,
      querySets: this.liveQuerySets.size,
    };
  }

  private ensureVisTextures(width: number, height: number, needInternalDepth: boolean): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const sizeChanged =
      w !== this.visWidth ||
      h !== this.visHeight ||
      !this.visHwTex ||
      !this.depthHwTex ||
      !this.currHiZTex ||
      !this.prevHiZTex;

    if (sizeChanged) {
      this.visHwTex = this.releaseTexture(this.visHwTex);
      this.depthHwTex = this.releaseTexture(this.depthHwTex);
      this.currHiZTex = this.releaseTexture(this.currHiZTex);
      this.prevHiZTex = this.releaseTexture(this.prevHiZTex);
      this.internalResolveDepthTex = this.releaseTexture(this.internalResolveDepthTex);
      this.internalResolveDepthView = null;
      this.hasPrevHiZ = false;
      this.hizUniformCachedKey = "";

      this.visHwTex = this.trackTexture(
        this.device.createTexture({
          label: "clusters-vis-hw",
          size: { width: w, height: h },
          format: "r32uint",
          usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING,
        }),
      );
      this.visHwView = this.visHwTex.createView();

      this.depthHwTex = this.trackTexture(
        this.device.createTexture({
          label: "clusters-depth-hw",
          size: { width: w, height: h },
          format: "depth32float",
          usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING,
        }),
      );
      this.depthHwView = this.depthHwTex.createView();

      const swBytes = this.hasAtomicVec2uMinMax ? w * h * 8 : 8;
      if (swBytes !== this.swVisBufCapacityBytes) {
        this.releaseBuffer(this.swVisBuf);
        this.swVisBufCapacityBytes = swBytes;
        this.swVisBuf = this.trackBuffer(
          this.device.createBuffer({
            label: "clusters-sw-visbuf",
            size: swBytes,
            usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST,
          }),
        );
      }

      const hizW = Math.max(1, w >> 1);
      const hizH = Math.max(1, h >> 1);
      this.hizLevels = computeHiZMipLevels(hizW, hizH);
      if (this.hizLevels.length > HIZ_MAX_MIPS) {
        this.hizLevels = this.hizLevels.slice(0, HIZ_MAX_MIPS);
      }
      const mipCount = this.hizLevels.length;

      this.currHiZTex = this.trackTexture(
        this.device.createTexture({
          label: "clusters-hiz-curr",
          size: { width: hizW, height: hizH },
          mipLevelCount: mipCount,
          format: "r32float",
          usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.STORAGE_BINDING,
        }),
      );
      this.prevHiZTex = this.trackTexture(
        this.device.createTexture({
          label: "clusters-hiz-prev",
          size: { width: hizW, height: hizH },
          mipLevelCount: mipCount,
          format: "r32float",
          usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.STORAGE_BINDING,
        }),
      );

      this.currHiZAllView = this.currHiZTex.createView();
      this.prevHiZAllView = this.prevHiZTex.createView();
      this.currHiZMipReadViews = [];
      this.currHiZMipWriteViews = [];
      this.prevHiZMipReadViews = [];
      this.prevHiZMipWriteViews = [];
      for (let m = 0; m < mipCount; m++) {
        this.currHiZMipReadViews.push(this.currHiZTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
        this.currHiZMipWriteViews.push(this.currHiZTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
        this.prevHiZMipReadViews.push(this.prevHiZTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
        this.prevHiZMipWriteViews.push(this.prevHiZTex.createView({ baseMipLevel: m, mipLevelCount: 1 }));
      }

      this.visWidth = w;
      this.visHeight = h;
      this.rebuildHiZBindGroups();
      this.rebuildDynamicBindGroups();
    }

    if (needInternalDepth && !this.internalResolveDepthTex) {
      this.internalResolveDepthTex = this.trackTexture(
        this.device.createTexture({
          label: "clusters-resolve-depth-internal",
          size: { width: w, height: h },
          format: "depth32float",
          usage: GPU_TEX.RENDER_ATTACHMENT,
        }),
      );
      this.internalResolveDepthView = this.internalResolveDepthTex.createView();
    }
  }

  private ensureHiZUniforms(useSw: boolean): void {
    const key = `${this.visWidth}x${this.visHeight}:${useSw ? 1 : 0}:${this.extOccluderW}x${this.extOccluderH}:${this.extOccluderRevZ ? 1 : 0}`;
    if (key === this.hizUniformCachedKey || this.hizLevels.length === 0) return;
    this.hizUniformCachedKey = key;

    const data = new Uint32Array((HIZ_MAX_MIPS * HIZ_UNIFORM_STRIDE) / 4);
    for (let m = 0; m < this.hizLevels.length; m++) {
      const dst = this.hizLevels[m];
      const srcW = m === 0 ? this.visWidth : this.hizLevels[m - 1].width;
      const srcH = m === 0 ? this.visHeight : this.hizLevels[m - 1].height;
      const o = (m * HIZ_UNIFORM_STRIDE) / 4;
      data[o + 0] = srcW;
      data[o + 1] = srcH;
      data[o + 2] = dst.width;
      data[o + 3] = dst.height;
      data[o + 4] = useSw ? 1 : 0;
      data[o + 5] = m === 0 ? this.extOccluderW : 0;
      data[o + 6] = m === 0 ? this.extOccluderH : 0;
      data[o + 7] = m === 0 && this.extOccluderRevZ ? 1 : 0;
    }
    this.device.queue.writeBuffer(
      this.hizUniformBuf,
      0,
      data.buffer,
      data.byteOffset,
      this.hizLevels.length * HIZ_UNIFORM_STRIDE,
    );
  }

  private rebuildHiZBindGroups(): void {
    if (!this.depthHwView || this.hizLevels.length === 0) {
      this.hizCurrMip0BG = null;
      this.hizPrevMip0BG = null;
      this.hizCurrDownBGs = [];
      this.hizPrevDownBGs = [];
      this.hizPrevFoldBGs = [];
      return;
    }

    const extView = this.extOccluderView ?? this.placeholderDepth2dView;
    this.hizCurrMip0BG = this.device.createBindGroup({
      layout: this.hizMip0BGL,
      entries: [
        { binding: 0, resource: { buffer: this.hizUniformBuf, offset: 0, size: 32 } },
        { binding: 1, resource: this.depthHwView },
        { binding: 2, resource: { buffer: this.swVisBuf } },
        { binding: 3, resource: this.currHiZMipWriteViews[0] },
        { binding: 4, resource: extView },
      ],
    });
    this.hizPrevMip0BG = this.device.createBindGroup({
      layout: this.hizMip0BGL,
      entries: [
        { binding: 0, resource: { buffer: this.hizUniformBuf, offset: 0, size: 32 } },
        { binding: 1, resource: this.depthHwView },
        { binding: 2, resource: { buffer: this.swVisBuf } },
        { binding: 3, resource: this.prevHiZMipWriteViews[0] },
        { binding: 4, resource: extView },
      ],
    });

    this.hizCurrDownBGs = [];
    this.hizPrevDownBGs = [];
    this.hizPrevFoldBGs = [];
    for (let m = 0; m < this.hizLevels.length; m++) {
      this.hizPrevFoldBGs.push(
        this.device.createBindGroup({
          layout: this.hizFoldBGL,
          entries: [
            { binding: 0, resource: { buffer: this.hizFoldUniformBuf, offset: 0, size: HIZ_FOLD_UNIFORM_BYTES } },
            { binding: 1, resource: this.prevHiZMipReadViews[m] },
          ],
        }),
      );
    }
    for (let m = 1; m < this.hizLevels.length; m++) {
      this.hizCurrDownBGs.push(
        this.device.createBindGroup({
          layout: this.hizDownBGL,
          entries: [
            { binding: 0, resource: { buffer: this.hizUniformBuf, offset: 0, size: 32 } },
            { binding: 1, resource: this.currHiZMipReadViews[m - 1] },
            { binding: 2, resource: this.currHiZMipWriteViews[m] },
          ],
        }),
      );
      this.hizPrevDownBGs.push(
        this.device.createBindGroup({
          layout: this.hizDownBGL,
          entries: [
            { binding: 0, resource: { buffer: this.hizUniformBuf, offset: 0, size: 32 } },
            { binding: 1, resource: this.prevHiZMipReadViews[m - 1] },
            { binding: 2, resource: this.prevHiZMipWriteViews[m] },
          ],
        }),
      );
    }
  }

  private getShadowDepthPipeline(depthFormat: GPUTextureFormat, reversedDepth: boolean): GPURenderPipeline {
    const key = `${depthFormat}:${reversedDepth ? 1 : 0}`;
    let pipe = this.shadowDepthPipelines.get(key);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        label: `clusters-shadow-depth-${key}`,
        layout: this.shadowDepthPipelineLayout,
        vertex: { module: this.shadowDepthModule, entryPoint: "vsShadow" },
        primitive: { topology: "triangle-list", frontFace: "ccw", cullMode: "back" },
        depthStencil: {
          format: depthFormat,
          depthWriteEnabled: true,
          depthCompare: reversedDepth ? "greater-equal" : "less-equal",
        },
      });
      this.shadowDepthPipelines.set(key, pipe);
    }
    return pipe;
  }

  private getShadowVoxelDepthPipeline(depthFormat: GPUTextureFormat, reversedDepth: boolean): GPURenderPipeline {
    const key = `${depthFormat}:${reversedDepth ? 1 : 0}`;
    let pipe = this.shadowVoxelDepthPipelines.get(key);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        label: `clusters-shadow-voxel-depth-${key}`,
        layout: this.shadowVoxelDepthPipelineLayout,
        vertex: { module: this.shadowVoxelDepthModule, entryPoint: "vsShadowVoxel" },
        fragment: { module: this.shadowVoxelDepthModule, entryPoint: "fsShadowVoxel", targets: [] },
        primitive: { topology: "triangle-list", frontFace: "ccw", cullMode: "front" },
        depthStencil: {
          format: depthFormat,
          depthWriteEnabled: true,
          depthCompare: reversedDepth ? "greater-equal" : "less-equal",
        },
      });
      this.shadowVoxelDepthPipelines.set(key, pipe);
    }
    return pipe;
  }

  private getHiZFoldPipeline(depthFormat: GPUTextureFormat, reversedDepth: boolean): GPURenderPipeline {
    const key = `${depthFormat}:${reversedDepth ? 1 : 0}`;
    let pipe = this.hizFoldPipelines.get(key);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        label: `clusters-hiz-fold-${key}`,
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.hizFoldBGL] }),
        vertex: { module: this.hizFoldModule, entryPoint: "vsFold" },
        fragment: { module: this.hizFoldModule, entryPoint: "fsFold", targets: [] },
        primitive: { topology: "triangle-list" },
        depthStencil: {
          format: depthFormat,
          depthWriteEnabled: true,
          depthCompare: reversedDepth ? "greater-equal" : "less-equal",
        },
      });
      this.hizFoldPipelines.set(key, pipe);
    }
    return pipe;
  }

  private rebuildShadowBindGroups(): void {
    if (!this.mesh || !this.bvhBuf || !this.clusterBuf || !this.vertexBuf || !this.indexBuf || !this.instanceBuf) {
      this.shadowInstanceCullBG = null;
      this.shadowBvhAtoBBG = null;
      this.shadowBvhBtoABG = null;
      this.shadowDepthBG = null;
      this.shadowVoxelDepthBG = null;
      return;
    }

    const sSlice = { buffer: this.shadowFrameUniformBuf, offset: 0, size: FRAME_UNIFORM_SLICE_BYTES };
    const boneBuf = this.getActiveBoneBuffer();

    this.shadowInstanceCullBG = this.device.createBindGroup({
      layout: this.instanceCullPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sSlice },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.queueBufA } },
        { binding: 3, resource: { buffer: this.retryInstancesBuf } },
        { binding: 4, resource: { buffer: this.drawAndStatsBuf } },
        { binding: 5, resource: this.placeholderFloat2dView },
        { binding: 6, resource: { buffer: boneBuf } },
      ],
    });

    const bvhLayout = this.bvhTraversePipeline.getBindGroupLayout(0);
    const makeShadowBvh = (qIn: GPUBuffer, qOut: GPUBuffer) =>
      this.device.createBindGroup({
        layout: bvhLayout,
        entries: [
          { binding: 0, resource: sSlice },
          { binding: 1, resource: { buffer: this.instanceBuf! } },
          { binding: 2, resource: { buffer: this.bvhBuf! } },
          { binding: 3, resource: { buffer: this.clusterBuf! } },
          { binding: 4, resource: { buffer: qIn } },
          { binding: 5, resource: { buffer: qOut } },
          { binding: 6, resource: { buffer: this.visibleClustersBuf } },
          { binding: 7, resource: { buffer: this.drawAndStatsBuf } },
          { binding: 8, resource: { buffer: boneBuf } },
          { binding: 9, resource: this.placeholderFloat2dView },
        ],
      });
    this.shadowBvhAtoBBG = makeShadowBvh(this.queueBufA, this.queueBufB);
    this.shadowBvhBtoABG = makeShadowBvh(this.queueBufB, this.queueBufA);

    this.shadowDepthBG = this.device.createBindGroup({
      layout: this.shadowDepthBGL,
      entries: [
        { binding: 0, resource: sSlice },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.clusterBuf } },
        { binding: 3, resource: { buffer: this.vertexBuf } },
        { binding: 4, resource: { buffer: this.indexBuf } },
        { binding: 5, resource: { buffer: this.visibleClustersBuf } },
        { binding: 6, resource: { buffer: boneBuf } },
      ],
    });

    this.shadowVoxelDepthBG = this.device.createBindGroup({
      layout: this.shadowVoxelDepthBGL,
      entries: [
        { binding: 0, resource: sSlice },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.clusterBuf } },
        { binding: 3, resource: { buffer: this.voxelBrickBuf } },
        { binding: 4, resource: { buffer: this.visibleClustersBuf } },
        { binding: 5, resource: { buffer: boneBuf } },
      ],
    });
  }

  private getResolvePipeline(colorFormat: GPUTextureFormat, depthFormat: GPUTextureFormat): GPURenderPipeline {
    const key = `${colorFormat}:${depthFormat}`;
    let pipe = this.resolvePipelines.get(key);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        label: `clusters-resolve-${key}`,
        layout: this.resolvePipelineLayout,
        vertex: { module: this.resolveModule, entryPoint: "vsFullscreen" },
        fragment: {
          module: this.resolveModule,
          entryPoint: "fsResolve",
          targets: [{ format: colorFormat }],
        },
        primitive: { topology: "triangle-list" },
        depthStencil: {
          format: depthFormat,
          depthWriteEnabled: true,
          depthCompare: "greater-equal",
        },
      });
      this.resolvePipelines.set(key, pipe);
    }
    return pipe;
  }

  private rebuildDynamicBindGroups(): void {
    if (
      !this.mesh ||
      !this.bvhBuf ||
      !this.clusterBuf ||
      !this.vertexBuf ||
      !this.indexBuf ||
      !this.instanceBuf ||
      !this.prevHiZAllView ||
      !this.currHiZAllView
    ) {
      this.instanceCullBG = null;
      this.instanceRetryBG = null;
      this.bvhP1AtoBBG = null;
      this.bvhP1BtoABG = null;
      this.bvhP2AtoBBG = null;
      this.bvhP2BtoABG = null;
      this.retryClustersBG = null;
      this.hwVisP1BG = null;
      this.hwVisP2BG = null;
      this.swRasterP1BG = null;
      this.swRasterP2BG = null;
      this.voxelRasterP1BG = null;
      this.voxelRasterP2BG = null;
      this.voxelHwVisP1BG = null;
      this.voxelHwVisP2BG = null;
      this.resolveBG = null;
      return;
    }

    const p1Slice = { buffer: this.frameUniformBuf, offset: 0, size: FRAME_UNIFORM_SLICE_BYTES };
    const p2Slice = { buffer: this.frameUniformBuf, offset: FRAME_UNIFORM_STRIDE, size: FRAME_UNIFORM_SLICE_BYTES };
    const boneBuf = this.getActiveBoneBuffer();

    this.instanceCullBG = this.device.createBindGroup({
      layout: this.instanceCullPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: p1Slice },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.queueBufA } },
        { binding: 3, resource: { buffer: this.retryInstancesBuf } },
        { binding: 4, resource: { buffer: this.drawAndStatsBuf } },
        { binding: 5, resource: this.prevHiZAllView },
        { binding: 6, resource: { buffer: boneBuf } },
      ],
    });

    this.instanceRetryBG = this.device.createBindGroup({
      layout: this.instanceRetryPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: p2Slice },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.retryInstancesBuf } },
        { binding: 3, resource: { buffer: this.queueBufA } },
        { binding: 4, resource: { buffer: this.drawAndStatsBuf } },
        { binding: 5, resource: this.currHiZAllView },
        { binding: 6, resource: { buffer: boneBuf } },
      ],
    });

    const bvhLayout = this.bvhTraversePipeline.getBindGroupLayout(0);
    const makeBvhBG = (slice: GPUBufferBinding, qIn: GPUBuffer, qOut: GPUBuffer, hizView: GPUTextureView) =>
      this.device.createBindGroup({
        layout: bvhLayout,
        entries: [
          { binding: 0, resource: slice },
          { binding: 1, resource: { buffer: this.instanceBuf! } },
          { binding: 2, resource: { buffer: this.bvhBuf! } },
          { binding: 3, resource: { buffer: this.clusterBuf! } },
          { binding: 4, resource: { buffer: qIn } },
          { binding: 5, resource: { buffer: qOut } },
          { binding: 6, resource: { buffer: this.visibleClustersBuf } },
          { binding: 7, resource: { buffer: this.drawAndStatsBuf } },
          { binding: 8, resource: { buffer: boneBuf } },
          { binding: 9, resource: hizView },
        ],
      });

    this.bvhP1AtoBBG = makeBvhBG(p1Slice, this.queueBufA, this.queueBufB, this.prevHiZAllView);
    this.bvhP1BtoABG = makeBvhBG(p1Slice, this.queueBufB, this.queueBufA, this.prevHiZAllView);
    this.bvhP2AtoBBG = makeBvhBG(p2Slice, this.queueBufA, this.queueBufB, this.currHiZAllView);
    this.bvhP2BtoABG = makeBvhBG(p2Slice, this.queueBufB, this.queueBufA, this.currHiZAllView);

    this.retryClustersBG = this.device.createBindGroup({
      layout: this.retryClustersPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: p2Slice },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.clusterBuf } },
        { binding: 3, resource: { buffer: this.visibleClustersBuf } },
        { binding: 4, resource: { buffer: this.drawAndStatsBuf } },
        { binding: 5, resource: { buffer: boneBuf } },
        { binding: 6, resource: this.currHiZAllView },
      ],
    });

    const makeHwBG = (slice: GPUBufferBinding) =>
      this.device.createBindGroup({
        layout: this.hwVisPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: slice },
          { binding: 1, resource: { buffer: this.instanceBuf! } },
          { binding: 2, resource: { buffer: this.clusterBuf! } },
          { binding: 3, resource: { buffer: this.vertexBuf! } },
          { binding: 4, resource: { buffer: this.indexBuf! } },
          { binding: 5, resource: { buffer: this.visibleClustersBuf } },
          { binding: 6, resource: { buffer: this.drawAndStatsBuf } },
          { binding: 7, resource: { buffer: boneBuf } },
        ],
      });
    this.hwVisP1BG = makeHwBG(p1Slice);
    this.hwVisP2BG = makeHwBG(p2Slice);

    if (this.swRasterPipeline) {
      const swLayout = this.swRasterPipeline.getBindGroupLayout(0);
      const makeSwBG = (slice: GPUBufferBinding) =>
        this.device.createBindGroup({
          layout: swLayout,
          entries: [
            { binding: 0, resource: slice },
            { binding: 1, resource: { buffer: this.instanceBuf! } },
            { binding: 2, resource: { buffer: this.clusterBuf! } },
            { binding: 3, resource: { buffer: this.vertexBuf! } },
            { binding: 4, resource: { buffer: this.indexBuf! } },
            { binding: 5, resource: { buffer: this.visibleClustersBuf } },
            { binding: 6, resource: { buffer: this.drawAndStatsBuf } },
            { binding: 7, resource: { buffer: this.swVisBuf } },
            { binding: 8, resource: { buffer: boneBuf } },
          ],
        });
      this.swRasterP1BG = makeSwBG(p1Slice);
      this.swRasterP2BG = makeSwBG(p2Slice);
    }

    if (this.voxelRasterPipeline) {
      const voxLayout = this.voxelRasterPipeline.getBindGroupLayout(0);
      const makeVoxBG = (slice: GPUBufferBinding) =>
        this.device.createBindGroup({
          layout: voxLayout,
          entries: [
            { binding: 0, resource: slice },
            { binding: 1, resource: { buffer: this.instanceBuf! } },
            { binding: 2, resource: { buffer: this.clusterBuf! } },
            { binding: 3, resource: { buffer: this.voxelBrickBuf } },
            { binding: 4, resource: { buffer: this.visibleClustersBuf } },
            { binding: 5, resource: { buffer: this.drawAndStatsBuf } },
            { binding: 6, resource: { buffer: this.swVisBuf } },
            { binding: 7, resource: { buffer: boneBuf } },
          ],
        });
      this.voxelRasterP1BG = makeVoxBG(p1Slice);
      this.voxelRasterP2BG = makeVoxBG(p2Slice);
    }

    const voxHwLayout = this.voxelHwVisPipeline.getBindGroupLayout(0);
    const makeVoxHwBG = (slice: GPUBufferBinding) =>
      this.device.createBindGroup({
        layout: voxHwLayout,
        entries: [
          { binding: 0, resource: slice },
          { binding: 1, resource: { buffer: this.instanceBuf! } },
          { binding: 2, resource: { buffer: this.clusterBuf! } },
          { binding: 3, resource: { buffer: this.voxelBrickBuf } },
          { binding: 4, resource: { buffer: this.visibleClustersBuf } },
          { binding: 5, resource: { buffer: this.drawAndStatsBuf } },
          { binding: 6, resource: { buffer: boneBuf } },
        ],
      });
    this.voxelHwVisP1BG = makeVoxHwBG(p1Slice);
    this.voxelHwVisP2BG = makeVoxHwBG(p2Slice);

    this.rebuildResolveBindGroup();
  }

  private rebuildResolveBindGroup(): void {
    if (
      !this.resolveBGL ||
      !this.mesh ||
      !this.instanceBuf ||
      !this.clusterBuf ||
      !this.vertexBuf ||
      !this.indexBuf ||
      !this.visHwView ||
      !this.depthHwView
    ) {
      this.resolveBG = null;
      return;
    }

    const boneBuf = this.getActiveBoneBuffer();
    this.resolveBG = this.device.createBindGroup({
      layout: this.resolveBGL,
      entries: [
        { binding: 0, resource: { buffer: this.frameUniformBuf, offset: 0, size: FRAME_UNIFORM_SLICE_BYTES } },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.clusterBuf } },
        { binding: 3, resource: { buffer: this.vertexBuf } },
        { binding: 4, resource: { buffer: this.indexBuf } },
        { binding: 5, resource: { buffer: this.visibleClustersBuf } },
        { binding: 6, resource: this.visHwView },
        { binding: 7, resource: this.depthHwView },
        { binding: 8, resource: this.rockDetailView },
        { binding: 9, resource: this.rockSampler },
        { binding: 10, resource: { buffer: this.swVisBuf } },
        { binding: 11, resource: { buffer: this.voxelBrickBuf } },
        { binding: 12, resource: { buffer: boneBuf } },
      ],
    });
  }

  private writeUniformSlice(
    f: Float32Array,
    u: Uint32Array,
    floatOffset: number,
    viewSnap: { viewProj: Float32Array; invViewProj?: Float32Array; viewMatrix: Float32Array; projParams: readonly [number, number, number, number]; position: readonly [number, number, number]; near: number; projScale: number },
    cullSnap: { frustumPlanes: Float32Array; position: readonly [number, number, number]; near: number; projScale: number },
    prevViewMat: Float32Array,
    prevProjParams: readonly [number, number, number, number],
    prevNear: number,
    viewportWidth: number,
    viewportHeight: number,
    options: ClusterFrameOptions,
    flags: number,
    swThresholdPx: number,
    shadowFilter: ClusterShadowFilter = "all",
  ): void {
    const mesh = this.mesh!;
    const hizBase = this.hizLevels[0] ?? { width: 1, height: 1, offset: 0 };
    const invVp = viewSnap.invViewProj ?? invertMat4ColMajor(viewSnap.viewProj);

    f.set(viewSnap.viewProj, floatOffset + 0); // 0..16
    f.set(invVp, floatOffset + 16); // 16..32
    f.set(viewSnap.viewMatrix, floatOffset + 32); // 32..48
    f.set(prevViewMat, floatOffset + 48); // 48..64
    f.set(cullSnap.frustumPlanes, floatOffset + 64); // 64..88

    f[floatOffset + 88] = viewSnap.projParams[0];
    f[floatOffset + 89] = viewSnap.projParams[1];
    f[floatOffset + 90] = viewSnap.projParams[2];
    f[floatOffset + 91] = viewSnap.projParams[3];

    f[floatOffset + 92] = prevProjParams[0];
    f[floatOffset + 93] = prevProjParams[1];
    f[floatOffset + 94] = prevProjParams[2];
    f[floatOffset + 95] = prevProjParams[3];

    f[floatOffset + 96] = cullSnap.position[0];
    f[floatOffset + 97] = cullSnap.position[1];
    f[floatOffset + 98] = cullSnap.position[2];
    f[floatOffset + 99] = cullSnap.near;

    f[floatOffset + 100] = viewSnap.position[0];
    f[floatOffset + 101] = viewSnap.position[1];
    f[floatOffset + 102] = viewSnap.position[2];
    f[floatOffset + 103] = cullSnap.projScale;

    f[floatOffset + 104] = mesh.header.aabbMin[0];
    f[floatOffset + 105] = mesh.header.aabbMin[1];
    f[floatOffset + 106] = mesh.header.aabbMin[2];
    f[floatOffset + 107] = mesh.header.extentScale;

    f[floatOffset + 108] = mesh.rootSphere[0];
    f[floatOffset + 109] = mesh.rootSphere[1];
    f[floatOffset + 110] = mesh.rootSphere[2];
    f[floatOffset + 111] = mesh.rootSphere[3];

    f[floatOffset + 112] = viewportWidth;
    f[floatOffset + 113] = viewportHeight;
    f[floatOffset + 114] = Math.max(0.05, options.tau ?? 1.0);
    f[floatOffset + 115] = Math.max(1, this.maxDagLevelCount);

    u[floatOffset + 116] = this.instanceCount;
    u[floatOffset + 117] = this.maxQueueItems;
    u[floatOffset + 118] = this.maxVisibleClusters;
    u[floatOffset + 119] = flags >>> 0;

    const sun = options.sunDir ?? [0.55, 0.62, 0.56];
    f[floatOffset + 120] = sun[0];
    f[floatOffset + 121] = sun[1];
    f[floatOffset + 122] = sun[2];
    f[floatOffset + 123] = options.sunIntensity ?? 1.15;

    const sky = options.skyColor ?? [0.64, 0.75, 0.88];
    f[floatOffset + 124] = sky[0];
    f[floatOffset + 125] = sky[1];
    f[floatOffset + 126] = sky[2];
    f[floatOffset + 127] = options.fogDensity ?? 0.0018;

    f[floatOffset + 128] = swThresholdPx;
    f[floatOffset + 129] = prevNear;
    f[floatOffset + 130] = viewSnap.near;
    f[floatOffset + 131] = this.hizLevels.length;

    u[floatOffset + 132] = this.maxSwClusters;
    u[floatOffset + 133] = this.maxRetryClusters;
    u[floatOffset + 134] = hizBase.width;
    u[floatOffset + 135] = hizBase.height;

    const voxSwBase = this.maxVisibleClusters + this.maxSwClusters;
    const voxHwBase = voxSwBase + this.maxVoxelClusters;
    u[floatOffset + 136] = this.maxVoxelClusters;
    u[floatOffset + 137] = voxSwBase;
    u[floatOffset + 138] = voxHwBase;
    u[floatOffset + 139] = this.boneTransformCount;

    const vh = options.voxelHandoff;
    f[floatOffset + 140] = vh ? vh.start : 0;
    f[floatOffset + 141] = vh ? vh.end : 0;
    if (vh?.active && vh.distanceDriven) {
      const fs = Math.max(2, Math.round(vh.farStart ?? 1200));
      const span = Math.max(0, Math.min(1900, (vh.farEnd ?? 1540) - fs));
      f[floatOffset + 142] = fs + span / 2000;
    } else {
      f[floatOffset + 142] = vh?.active ? 1 : 0;
    }
    f[floatOffset + 143] = shadowFilter === "static" ? 1 : shadowFilter === "dynamic" ? 2 : 0;

    const fallbackMeta = this.mergedMeshMetas[0];
    for (let m = 0; m < MAX_MESH_PROTOTYPES; m++) {
      const meta = this.mergedMeshMetas[m] ?? fallbackMeta;
      const base = floatOffset + 144 + m * 12;
      if (meta) {
        f[base + 0] = meta.aabbMin[0];
        f[base + 1] = meta.aabbMin[1];
        f[base + 2] = meta.aabbMin[2];
        f[base + 3] = meta.extentScale;
        f[base + 4] = meta.rootSphere[0];
        f[base + 5] = meta.rootSphere[1];
        f[base + 6] = meta.rootSphere[2];
        f[base + 7] = meta.rootSphere[3];
        u[base + 8] = meta.rootBvhNode >>> 0;
        u[base + 9] = meta.dagLevelCount >>> 0;
        u[base + 10] = meta.headerFlags >>> 0;
        u[base + 11] = meta.voxelBrickBase >>> 0;
      } else {
        for (let k = 0; k < 12; k++) u[base + k] = 0;
      }
    }
  }

  private encodeHiZRebuild(
    enc: GPUCommandEncoder,
    mip0BG: GPUBindGroup,
    downBGs: readonly GPUBindGroup[],
    tsBeginIdx: number | null,
    tsEndIdx: number | null,
  ): void {
    const mips = this.hizLevels.length;
    if (mips === 0) return;

    const pass0 = enc.beginComputePass({
      label: "clusters-hiz-mip0",
      ...(tsBeginIdx !== null && this.timestampQuerySet
        ? {
            timestampWrites: {
              querySet: this.timestampQuerySet,
              beginningOfPassWriteIndex: tsBeginIdx,
              ...(mips === 1 && tsEndIdx !== null ? { endOfPassWriteIndex: tsEndIdx } : {}),
            },
          }
        : {}),
    });
    pass0.setPipeline(this.hizMip0Pipeline);
    pass0.setBindGroup(0, mip0BG, [0]);
    pass0.dispatchWorkgroups(Math.ceil(this.hizLevels[0].width / 8), Math.ceil(this.hizLevels[0].height / 8));
    pass0.end();

    for (let m = 1; m < mips; m++) {
      const isLast = m === mips - 1;
      const pass = enc.beginComputePass({
        label: `clusters-hiz-mip${m}`,
        ...(isLast && tsEndIdx !== null && this.timestampQuerySet
          ? { timestampWrites: { querySet: this.timestampQuerySet, endOfPassWriteIndex: tsEndIdx } }
          : {}),
      });
      pass.setPipeline(this.hizDownPipeline);
      pass.setBindGroup(0, downBGs[m - 1], [m * HIZ_UNIFORM_STRIDE]);
      pass.dispatchWorkgroups(Math.ceil(this.hizLevels[m].width / 8), Math.ceil(this.hizLevels[m].height / 8));
      pass.end();
    }
  }

  private executeVisBufferPasses(
    viewCamera: ClusterCameraLike | ClusterCameraSnapshot,
    width: number,
    height: number,
    needInternalDepth: boolean,
    options: ClusterFrameOptions,
    forceBuildHiZ: boolean,
    encodeResolve: (
      enc: GPUCommandEncoder,
      recordTs: boolean,
    ) => void,
  ): boolean {
    if (this.disposed || !this.mesh || this.instanceCount === 0) return false;
    if (width <= 0 || height <= 0) return false;

    const viewSnap: ClusterCameraSnapshot =
      "viewProj" in viewCamera ? viewCamera : captureClusterCamera(viewCamera, height);
    this.lastViewCamera = viewSnap;

    if (this.freezeCullingCamera && !this.frozenCullCamera) {
      this.frozenCullCamera = {
        viewProj: viewSnap.viewProj.slice(),
        viewMatrix: viewSnap.viewMatrix.slice(),
        projParams: [...viewSnap.projParams],
        frustumPlanes: viewSnap.frustumPlanes.slice(),
        position: [...viewSnap.position],
        near: viewSnap.near,
        projScale: viewSnap.projScale,
      };
    }
    const isFrozen = this.freezeCullingCamera && this.frozenCullCamera !== null;
    const cullSnap = isFrozen ? this.frozenCullCamera! : viewSnap;

    this.ensureVisTextures(width, height, needInternalDepth);
    if (!this.resolveBG) this.rebuildResolveBindGroup();
    if (
      !this.instanceCullBG ||
      !this.instanceRetryBG ||
      !this.bvhP1AtoBBG ||
      !this.bvhP1BtoABG ||
      !this.bvhP2AtoBBG ||
      !this.bvhP2BtoABG ||
      !this.retryClustersBG ||
      !this.hwVisP1BG ||
      !this.hwVisP2BG ||
      !this.hizCurrMip0BG ||
      !this.hizPrevMip0BG ||
      !this.resolveBG
    ) {
      return false;
    }

    const swThresholdPx = Math.max(0, options.swThresholdPx ?? 32);
    const useSw = Boolean(
      this.hasAtomicVec2uMinMax &&
      this.swRasterPipeline &&
      this.swRasterP1BG &&
      this.swRasterP2BG &&
      !(options.forceHwOnly ?? false) &&
      swThresholdPx > 0,
    );
    this.stats.tier = useSw ? "A" : "B";
    this.ensureHiZUniforms(useSw);

    const enableHiZ = options.enableHiZ ?? true;
    const runPass2 = enableHiZ && !isFrozen;
    const hasVoxels = this.hasAnyVoxels && Boolean(this.voxelHwVisP1BG && this.voxelHwVisP2BG);
    const useVoxSw = Boolean(
      hasVoxels &&
      useSw &&
      this.voxelRasterPipeline &&
      this.voxelRasterP1BG &&
      this.voxelRasterP2BG,
    );
    const debugIdx = DEBUG_MODE_INDEX[options.debugMode ?? "shaded"];

    const baseFlags =
      ((options.enableConeCull ?? true) ? 1 : 0) |
      ((options.enableFrustumCull ?? true) ? 2 : 0) |
      (options.outputColorSpace === "linear" ? 4 : 0) |
      (useSw ? 8 : 0) |
      (enableHiZ ? 16 : 0) |
      (enableHiZ && this.hasPrevHiZ ? 32 : 0) |
      ((debugIdx & 0xff) << 8);

    const p1PrevView = this.hasPrevHiZ ? this.prevViewMat : cullSnap.viewMatrix;
    const p1PrevProj = this.hasPrevHiZ ? this.prevProjParams : cullSnap.projParams;
    const p1PrevNear = this.hasPrevHiZ ? this.prevNear : cullSnap.near;
    const viewSnapWithInv = { ...viewSnap, invViewProj: invertMat4ColMajor(viewSnap.viewProj) };

    this.writeUniformSlice(
      this.frameUniformF32,
      this.frameUniformU32,
      0,
      viewSnapWithInv,
      cullSnap,
      p1PrevView,
      p1PrevProj,
      p1PrevNear,
      width,
      height,
      options,
      baseFlags,
      swThresholdPx,
    );
    this.writeUniformSlice(
      this.frameUniformF32,
      this.frameUniformU32,
      FRAME_UNIFORM_STRIDE / 4,
      viewSnapWithInv,
      cullSnap,
      p1PrevView,
      p1PrevProj,
      p1PrevNear,
      width,
      height,
      options,
      baseFlags | 64, // isPass2 = 1
      swThresholdPx,
    );
    this.device.queue.writeBuffer(this.frameUniformBuf, 0, this.frameUniformData);

    const enc = this.device.createCommandEncoder({ label: "clusters-frame" });
    if (useSw) {
      enc.clearBuffer(this.swVisBuf);
    }

    const recordTs = Boolean(this.timestampQuerySet && !this.timestampReadPending);
    const maxDepth = this.maxBvhDepth;

    // --- Pass 0 + 1 + 2: Reset + Instance Cull (Prev Hi-Z) + Indirect BVH4/DAG Cut ---
    {
      const pass = enc.beginComputePass({
        label: "clusters-p1-cull-bvh4",
        ...(recordTs && this.timestampQuerySet
          ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } }
          : {}),
      });
      pass.setPipeline(this.resetPipeline);
      pass.setBindGroup(0, this.resetBG);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this.instanceCullPipeline);
      pass.setBindGroup(0, this.instanceCullBG);
      pass.dispatchWorkgroups(Math.ceil(this.instanceCount / 64));

      for (let d = 0; d < maxDepth; d++) {
        const even = (d & 1) === 0;
        pass.setPipeline(this.clearQueuePipeline);
        pass.setBindGroup(0, even ? this.clearQueueBBG : this.clearQueueABG);
        pass.dispatchWorkgroups(1);

        pass.setPipeline(this.bvhTraversePipeline);
        pass.setBindGroup(0, even ? this.bvhP1AtoBBG : this.bvhP1BtoABG);
        pass.dispatchWorkgroupsIndirect(even ? this.queueBufA : this.queueBufB, 0);
      }

      pass.setPipeline(this.clampDrawArgsPipeline);
      pass.setBindGroup(0, this.clampDrawArgsP1BG);
      pass.dispatchWorkgroups(1);
      pass.end();
    }

    // --- Pass 3a: Pass-1 HW VisBuffer (triangles -> r32uint + depth32float reversed-Z) ---
    {
      const pass = enc.beginRenderPass({
        label: "clusters-p1-hw-visbuffer",
        colorAttachments: [
          {
            view: this.visHwView!,
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
        depthStencilAttachment: {
          view: this.depthHwView!,
          depthLoadOp: "clear",
          depthStoreOp: "store",
          depthClearValue: 0.0,
        },
        ...(recordTs && this.timestampQuerySet
          ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } }
          : {}),
      });
      pass.setPipeline(this.hwVisPipeline);
      pass.setBindGroup(0, this.hwVisP1BG);
      pass.drawIndirect(this.drawAndStatsBuf, 0);
      pass.end();
    }

    // --- Pass 3b: Pass-1 SW Triangle Raster (`atomic<vec2u>`) ---
    if (useSw) {
      const pass = enc.beginComputePass({
        label: "clusters-p1-sw-raster",
        ...(recordTs && this.timestampQuerySet
          ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 4, endOfPassWriteIndex: 5 } }
          : {}),
      });
      pass.setPipeline(this.swRasterPipeline!);
      pass.setBindGroup(0, this.swRasterP1BG!);
      pass.dispatchWorkgroupsIndirect(this.drawAndStatsBuf, 16);
      pass.end();
    }

    // --- Pass 3c: Pass-1 Tier-A Compute 4x4x4 VoxelBrick DDA Raster (`atomic<vec2u>`) ---
    if (useVoxSw) {
      const pass = enc.beginComputePass({
        label: "clusters-p1-voxel-sw-raster",
        ...(recordTs && this.timestampQuerySet
          ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 6, endOfPassWriteIndex: 7 } }
          : {}),
      });
      pass.setPipeline(this.voxelRasterPipeline!);
      pass.setBindGroup(0, this.voxelRasterP1BG!);
      pass.dispatchWorkgroupsIndirect(this.drawAndStatsBuf, 64);
      pass.end();
    }

    // --- Pass 3d: Pass-1 HW Voxel VisBuffer (Tier B fallback & large/near-crossing bricks) ---
    if (hasVoxels) {
      const pass = enc.beginRenderPass({
        label: "clusters-p1-voxel-hw-visbuffer",
        colorAttachments: [
          {
            view: this.visHwView!,
            loadOp: "load",
            storeOp: "store",
          },
        ],
        depthStencilAttachment: {
          view: this.depthHwView!,
          depthLoadOp: "load",
          depthStoreOp: "store",
        },
        ...(recordTs && this.timestampQuerySet
          ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 8, endOfPassWriteIndex: 9 } }
          : {}),
      });
      pass.setPipeline(this.voxelHwVisPipeline);
      pass.setBindGroup(0, this.voxelHwVisP1BG!);
      pass.drawIndirect(this.drawAndStatsBuf, 96);
      pass.end();
    }

    // --- Pass 4 + 5 + 6: Intermediate Hi-Z -> Disocclusion Retry -> Final Hi-Z ---
    if (runPass2) {
      // Pass 4: Build currHiZTex from Pass-1 HW+SW+Voxel depth
      this.encodeHiZRebuild(
        enc,
        this.hizCurrMip0BG,
        this.hizCurrDownBGs,
        recordTs ? 10 : null,
        recordTs ? 11 : null,
      );

      // Copy Pass-1 retryCluster indirect args (bytes 128..144) to a dedicated INDIRECT buffer
      // so `retryClustersPipeline` does not alias `drawAndStatsBuf` as both INDIRECT and STORAGE(read_write).
      enc.copyBufferToBuffer(this.drawAndStatsBuf, 128, this.retryClusterIndirectBuf, 0, 16);

      // Pass 5a-c: RetryInstances -> Pass-2 BVH4 -> RetryClusters -> Clamp Pass-2 DrawArgs
      {
        const pass = enc.beginComputePass({
          label: "clusters-p2-disocclusion-retry",
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 12, endOfPassWriteIndex: 13 } }
            : {}),
        });
        pass.setPipeline(this.clearQueuePipeline);
        pass.setBindGroup(0, this.clearQueueABG);
        pass.dispatchWorkgroups(1);

        pass.setPipeline(this.instanceRetryPipeline);
        pass.setBindGroup(0, this.instanceRetryBG);
        pass.dispatchWorkgroupsIndirect(this.retryInstancesBuf, 0);

        for (let d = 0; d < maxDepth; d++) {
          const even = (d & 1) === 0;
          pass.setPipeline(this.clearQueuePipeline);
          pass.setBindGroup(0, even ? this.clearQueueBBG : this.clearQueueABG);
          pass.dispatchWorkgroups(1);

          pass.setPipeline(this.bvhTraversePipeline);
          pass.setBindGroup(0, even ? this.bvhP2AtoBBG : this.bvhP2BtoABG);
          pass.dispatchWorkgroupsIndirect(even ? this.queueBufA : this.queueBufB, 0);
        }

        pass.setPipeline(this.retryClustersPipeline);
        pass.setBindGroup(0, this.retryClustersBG);
        pass.dispatchWorkgroupsIndirect(this.retryClusterIndirectBuf, 0);

        pass.setPipeline(this.clampDrawArgsPipeline);
        pass.setBindGroup(0, this.clampDrawArgsP2BG);
        pass.dispatchWorkgroups(1);
        pass.end();
      }

      // Pass 5d: Pass-2 HW Triangle VisBuffer (appends onto visHwTex & depthHwTex)
      {
        const pass = enc.beginRenderPass({
          label: "clusters-p2-hw-visbuffer",
          colorAttachments: [
            {
              view: this.visHwView!,
              loadOp: "load",
              storeOp: "store",
            },
          ],
          depthStencilAttachment: {
            view: this.depthHwView!,
            depthLoadOp: "load",
            depthStoreOp: "store",
          },
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 14, endOfPassWriteIndex: 15 } }
            : {}),
        });
        pass.setPipeline(this.hwVisPipeline);
        pass.setBindGroup(0, this.hwVisP2BG);
        pass.drawIndirect(this.drawAndStatsBuf, 32);
        pass.end();
      }

      // Pass 5e: Pass-2 SW Triangle Raster (appends onto swVisBuf)
      if (useSw) {
        const pass = enc.beginComputePass({
          label: "clusters-p2-sw-raster",
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 16, endOfPassWriteIndex: 17 } }
            : {}),
        });
        pass.setPipeline(this.swRasterPipeline!);
        pass.setBindGroup(0, this.swRasterP2BG!);
        pass.dispatchWorkgroupsIndirect(this.drawAndStatsBuf, 48);
        pass.end();
      }

      // Pass 5f: Pass-2 Tier-A Compute Voxel Raster (appends onto swVisBuf)
      if (useVoxSw) {
        const pass = enc.beginComputePass({
          label: "clusters-p2-voxel-sw-raster",
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 18, endOfPassWriteIndex: 19 } }
            : {}),
        });
        pass.setPipeline(this.voxelRasterPipeline!);
        pass.setBindGroup(0, this.voxelRasterP2BG!);
        pass.dispatchWorkgroupsIndirect(this.drawAndStatsBuf, 80);
        pass.end();
      }

      // Pass 5g: Pass-2 HW Voxel VisBuffer (appends onto visHwTex & depthHwTex)
      if (hasVoxels) {
        const pass = enc.beginRenderPass({
          label: "clusters-p2-voxel-hw-visbuffer",
          colorAttachments: [
            {
              view: this.visHwView!,
              loadOp: "load",
              storeOp: "store",
            },
          ],
          depthStencilAttachment: {
            view: this.depthHwView!,
            depthLoadOp: "load",
            depthStoreOp: "store",
          },
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 20, endOfPassWriteIndex: 21 } }
            : {}),
        });
        pass.setPipeline(this.voxelHwVisPipeline);
        pass.setBindGroup(0, this.voxelHwVisP2BG!);
        pass.drawIndirect(this.drawAndStatsBuf, 112);
        pass.end();
      }

      // Pass 6: Final Hi-Z update -> prevHiZTex for next frame / external consumer folding
      this.encodeHiZRebuild(
        enc,
        this.hizPrevMip0BG,
        this.hizPrevDownBGs,
        recordTs ? 22 : null,
        recordTs ? 23 : null,
      );

      this.prevViewMat.set(viewSnap.viewMatrix);
      this.prevProjParams = [...viewSnap.projParams];
      this.prevNear = viewSnap.near;
      this.hasPrevHiZ = true;
    } else {
      if (forceBuildHiZ) {
        this.encodeHiZRebuild(
          enc,
          this.hizPrevMip0BG,
          this.hizPrevDownBGs,
          null,
          null,
        );
      }
      if (!enableHiZ) {
        this.hasPrevHiZ = false;
      }
    }

    // --- Pass 8: Unified HW + SW + Voxel Merge & Analytic Barycentric + SGGX Resolve ---
    encodeResolve(enc, recordTs);

    const copyStats = !this.statsReadPending;
    if (copyStats) {
      enc.copyBufferToBuffer(this.drawAndStatsBuf, 0, this.statsReadbackBuf, 0, DRAW_AND_STATS_BYTES);
    }
    if (recordTs && this.timestampQuerySet && this.timestampResolveBuf && this.timestampReadbackBuf) {
      this.pendingTsMeta = { useSw, runPass2, hasVoxels };
      enc.resolveQuerySet(this.timestampQuerySet, 0, TIMESTAMP_COUNT, this.timestampResolveBuf, 0);
      enc.copyBufferToBuffer(this.timestampResolveBuf, 0, this.timestampReadbackBuf, 0, TIMESTAMP_COUNT * 8);
    }

    this.device.queue.submit([enc.finish()]);

    if (copyStats) {
      this.statsReadPending = true;
      void this.statsReadbackBuf.mapAsync(GPU_MAP_READ).then(
        () => {
          if (this.disposed) return;
          const m = new Uint32Array(this.statsReadbackBuf.getMappedRange());
          this.stats.visibleInstances = m[36];
          this.stats.visitedBvhNodes = m[37];
          this.stats.testedClusters = m[38];
          this.stats.visibleClusters = m[39];
          this.stats.visibleTriangles = m[40];
          this.stats.hwClusters = m[41];
          this.stats.swClusters = m[42];
          this.stats.voxelClusters = m[43];
          this.stats.visibleVoxels = m[44];
          this.stats.occludedInstances = m[45];
          this.stats.disoccludedInstances = m[46];
          this.stats.occludedClusters = m[47];
          this.stats.disoccludedClusters = m[48];
          this.stats.queueOverflow = m[53];
          this.stats.clusterOverflow = m[54];
          this.stats.retryOverflow = m[55];
          this.statsReadbackBuf.unmap();
          this.statsReadPending = false;
        },
        () => {
          this.statsReadPending = false;
        },
      );
    }

    if (recordTs && this.timestampReadbackBuf) {
      this.timestampReadPending = true;
      const meta = this.pendingTsMeta;
      void this.timestampReadbackBuf.mapAsync(GPU_MAP_READ).then(
        () => {
          if (this.disposed || !this.timestampReadbackBuf) return;
          const ts = new BigUint64Array(this.timestampReadbackBuf.getMappedRange());
          const ms = (a: bigint, b: bigint) => (b >= a ? Number(b - a) * 1e-6 : 0);
          const cull = ms(ts[0], ts[1]) + (meta.runPass2 ? ms(ts[12], ts[13]) : 0);
          const hw = ms(ts[2], ts[3]) + (meta.runPass2 ? ms(ts[14], ts[15]) : 0);
          const sw = (meta.useSw ? ms(ts[4], ts[5]) : 0) + (meta.runPass2 && meta.useSw ? ms(ts[16], ts[17]) : 0);
          const vox =
            (meta.hasVoxels ? (meta.useSw ? ms(ts[6], ts[7]) : 0) + ms(ts[8], ts[9]) : 0) +
            (meta.runPass2 && meta.hasVoxels ? (meta.useSw ? ms(ts[18], ts[19]) : 0) + ms(ts[20], ts[21]) : 0);
          const hiz = meta.runPass2 ? ms(ts[10], ts[11]) + ms(ts[22], ts[23]) : 0;
          const res = ms(ts[24], ts[25]);
          this.stats.cullGpuMs = cull;
          this.stats.hwVisGpuMs = hw;
          this.stats.swRasterGpuMs = sw;
          this.stats.voxelRasterGpuMs = vox;
          this.stats.hizGpuMs = hiz;
          this.stats.resolveGpuMs = res;
          this.stats.totalGpuMs = cull + hw + sw + vox + hiz + res;
          this.timestampReadbackBuf.unmap();
          this.timestampReadPending = false;
        },
        () => {
          this.timestampReadPending = false;
        },
      );
    }
    return true;
  }

  /**
   * Execute the full Phase 3 2-pass Hi-Z + Dual-Tier HW/SW VisBuffer pipeline:
   *   Pass 0-2 -> Pass 3a (HW VisBuffer) -> Pass 3b (Tier-A SW Raster) -> Pass 4 (currHiZ)
   *   -> Pass 5 (Retry + Pass-2 HW/SW) -> Pass 6 (prevHiZ) -> Pass 8 (Resolve + `@builtin(frag_depth)`).
   */
  render(
    viewCamera: ClusterCameraLike | ClusterCameraSnapshot,
    target: ClusterRenderTarget,
    options: ClusterFrameOptions = {},
  ): void {
    const needInternalDepth = !target.depthView;
    const depthFormat: GPUTextureFormat = target.depthView
      ? (target.depthFormat ?? "depth32float")
      : "depth32float";
    const resolvePipe = this.getResolvePipeline(target.colorFormat, depthFormat);
    this.executeVisBufferPasses(
      viewCamera,
      target.width,
      target.height,
      needInternalDepth,
      options,
      false,
      (enc, recordTs) => {
        const depthView = target.depthView ?? this.internalResolveDepthView!;
        const loadColor = target.loadColor ?? true;
        const loadDepth = target.depthView ? (target.loadDepth ?? true) : false;
        const pass = enc.beginRenderPass({
          label: "clusters-resolve",
          colorAttachments: [
            {
              view: target.colorView,
              loadOp: loadColor ? "load" : "clear",
              storeOp: "store",
              clearValue: target.clearColor ?? { r: 0.64, g: 0.75, b: 0.88, a: 1.0 },
            },
          ],
          depthStencilAttachment: {
            view: depthView,
            depthLoadOp: loadDepth ? "load" : "clear",
            depthStoreOp: "store",
            depthClearValue: 0.0,
          },
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 24, endOfPassWriteIndex: 25 } }
            : {}),
        });
        pass.setPipeline(resolvePipe);
        pass.setBindGroup(0, this.resolveBG!);
        pass.setBindGroup(1, this.biomeEnvBG);
        pass.draw(3);
        pass.end();
      },
    );
  }

  /**
   * Render into dedicated offscreen linear-HDR color (`rgba16float`) + reversed-Z depth (`r32float`) targets
   * so downstream hosts (`webgpu-biome` MSAA=4 `scenePass`) can composite via `THREE.ExternalTexture`.
   */
  renderOffscreen(
    viewCamera: ClusterCameraLike | ClusterCameraSnapshot,
    width: number,
    height: number,
    options: ClusterFrameOptions & { buildHiZ?: boolean } = {},
  ): ClusterOffscreenResult | null {
    if (this.disposed || !this.mesh || this.instanceCount === 0) return null;
    if (width <= 0 || height <= 0) return null;
    this.ensureOffscreenTextures(width, height);
    const ok = this.executeVisBufferPasses(
      viewCamera,
      width,
      height,
      false,
      { ...options, outputColorSpace: "linear" },
      options.buildHiZ ?? true,
      (enc, recordTs) => {
        const pass = enc.beginRenderPass({
          label: "clusters-resolve-offscreen",
          colorAttachments: [
            {
              view: this.offscreenColorView!,
              loadOp: "clear",
              storeOp: "store",
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
            },
            {
              view: this.offscreenDepthView!,
              loadOp: "clear",
              storeOp: "store",
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
            },
          ],
          ...(recordTs && this.timestampQuerySet
            ? { timestampWrites: { querySet: this.timestampQuerySet, beginningOfPassWriteIndex: 24, endOfPassWriteIndex: 25 } }
            : {}),
        });
        pass.setPipeline(this.resolveOffscreenPipeline);
        pass.setBindGroup(0, this.resolveBG!);
        pass.setBindGroup(1, this.biomeEnvBG);
        pass.draw(3);
        pass.end();
      },
    );
    return ok ? this.getOffscreenTextures() : null;
  }

  /**
   * Execute an orthographic sun-shadow DAG cut (`errorTexels = g.error * maxScale / worldPerTexel <= tau`)
   * and rasterize clusters directly into a shadow cascade `DepthTexture`.
   */
  renderShadowCut(
    orthoCamera: ClusterOrthoCameraLike | ClusterOrthoCameraSnapshot,
    target: ClusterShadowCutTarget,
    options: ClusterShadowCutOptions = {},
  ): void {
    if (this.disposed || !this.mesh || this.instanceCount === 0) return;
    if (target.width <= 0 || target.height <= 0) return;
    if (
      !this.shadowInstanceCullBG ||
      !this.shadowBvhAtoBBG ||
      !this.shadowBvhBtoABG ||
      !this.shadowDepthBG
    ) {
      return;
    }

    const snap: ClusterOrthoCameraSnapshot =
      "worldPerTexel" in orthoCamera
        ? orthoCamera
        : captureClusterOrthoCamera(orthoCamera, target.width, target.height, target.reversedDepth);
    const reversedDepth = target.reversedDepth ?? snap.reversedDepth;
    const depthFormat: GPUTextureFormat = target.depthFormat ?? "depth32float";
    const shadowPipe = this.getShadowDepthPipeline(depthFormat, reversedDepth);

    const invWorldPerTexel = 1 / Math.max(1e-6, snap.worldPerTexel);
    const identityMat = new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]);
    const shadowFilter: ClusterShadowFilter = options.shadowFilter ?? "all";
    const flags =
      FLAG_ORTHO_CUT |
      ((options.enableFrustumCull ?? true) ? 2 : 0) |
      (reversedDepth ? FLAG_SHADOW_REV_Z : 0);
    this.writeUniformSlice(
      this.shadowFrameUniformF32,
      this.shadowFrameUniformU32,
      0,
      {
        viewProj: snap.viewProj,
        invViewProj: invertMat4ColMajor(snap.viewProj),
        viewMatrix: identityMat,
        projParams: [1, 1, 0, 1],
        position: [0, 0, 0],
        near: 1,
        projScale: invWorldPerTexel,
      },
      {
        frustumPlanes: snap.frustumPlanes,
        position: [0, 0, 0],
        near: 1,
        projScale: invWorldPerTexel,
      },
      identityMat,
      [1, 1, 0, 1],
      1,
      target.width,
      target.height,
      {
        tau: Math.max(0.1, options.errorTexels ?? 1.5),
        voxelHandoff: options.voxelHandoffActive ? { start: 0, end: 0, active: true } : undefined,
      },
      flags,
      0,
      shadowFilter,
    );
    this.device.queue.writeBuffer(this.shadowFrameUniformBuf, 0, this.shadowFrameUniformData, 0, FRAME_UNIFORM_SLICE_BYTES);

    const enc = this.device.createCommandEncoder({ label: "clusters-shadow-cut" });
    const maxDepth = this.maxBvhDepth;
    {
      const pass = enc.beginComputePass({ label: "clusters-shadow-bvh4" });
      pass.setPipeline(this.resetPipeline);
      pass.setBindGroup(0, this.resetBG);
      pass.dispatchWorkgroups(1);

      pass.setPipeline(this.instanceCullPipeline);
      pass.setBindGroup(0, this.shadowInstanceCullBG);
      pass.dispatchWorkgroups(Math.ceil(this.instanceCount / 64));

      for (let d = 0; d < maxDepth; d++) {
        const even = (d & 1) === 0;
        pass.setPipeline(this.clearQueuePipeline);
        pass.setBindGroup(0, even ? this.clearQueueBBG : this.clearQueueABG);
        pass.dispatchWorkgroups(1);

        pass.setPipeline(this.bvhTraversePipeline);
        pass.setBindGroup(0, even ? this.shadowBvhAtoBBG : this.shadowBvhBtoABG);
        pass.dispatchWorkgroupsIndirect(even ? this.queueBufA : this.queueBufB, 0);
      }

      pass.setPipeline(this.clampDrawArgsPipeline);
      pass.setBindGroup(0, this.shadowClampDrawArgsBG);
      pass.dispatchWorkgroups(1);
      pass.end();
    }

    {
      const loadDepth = target.loadDepth ?? true;
      const pass = enc.beginRenderPass({
        label: "clusters-shadow-depth",
        colorAttachments: [],
        depthStencilAttachment: {
          view: target.depthView,
          depthLoadOp: loadDepth ? "load" : "clear",
          depthStoreOp: "store",
          depthClearValue: target.clearDepth ?? (reversedDepth ? 0.0 : 1.0),
        },
      });
      pass.setPipeline(shadowPipe);
      pass.setBindGroup(0, this.shadowDepthBG);
      pass.drawIndirect(this.drawAndStatsBuf, 0);
      if (this.hasAnyVoxels && this.shadowVoxelDepthBG && shadowFilter !== "static") {
        const shadowVoxPipe = this.getShadowVoxelDepthPipeline(depthFormat, reversedDepth);
        pass.setPipeline(shadowVoxPipe);
        pass.setBindGroup(0, this.shadowVoxelDepthBG);
        pass.drawIndirect(this.drawAndStatsBuf, 96);
      }
      pass.end();
    }

    this.device.queue.submit([enc.finish()]);
  }

  /**
   * Conservatively fold the latest cluster Hi-Z pyramid into a low-res depth target (e.g. `webgpu-biome`'s
   * `256x128` terrain `depthRt` feeding `trees.setDepthTexture(...)`) using min-reversed-Z reduction.
   */
  compositeHiZIntoDepth(
    depthView: GPUTextureView,
    width: number,
    height: number,
    options: { depthFormat?: GPUTextureFormat; reversedDepth?: boolean } = {},
  ): void {
    if (this.disposed || !this.prevHiZTex || this.hizLevels.length === 0 || this.hizPrevFoldBGs.length === 0) {
      return;
    }
    const dstW = Math.max(1, Math.floor(width));
    const dstH = Math.max(1, Math.floor(height));
    let mip = 0;
    while (
      mip + 1 < this.hizLevels.length &&
      (this.hizLevels[mip].width > dstW * 2 || this.hizLevels[mip].height > dstH * 2)
    ) {
      mip++;
    }
    const lvl = this.hizLevels[mip];
    const reversedDepth = options.reversedDepth ?? true;
    const depthFormat: GPUTextureFormat = options.depthFormat ?? "depth32float";
    const foldData = new Uint32Array([
      lvl.width,
      lvl.height,
      dstW,
      dstH,
      mip,
      reversedDepth ? 1 : 0,
      0,
      0,
    ]);
    this.device.queue.writeBuffer(this.hizFoldUniformBuf, 0, foldData);

    const enc = this.device.createCommandEncoder({ label: "clusters-hiz-fold" });
    const pass = enc.beginRenderPass({
      label: "clusters-hiz-fold",
      colorAttachments: [],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "load",
        depthStoreOp: "store",
      },
    });
    pass.setPipeline(this.getHiZFoldPipeline(depthFormat, reversedDepth));
    pass.setBindGroup(0, this.hizPrevFoldBGs[mip]);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  /** Destroy every GPU buffer, texture, and query set owned by this renderer. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const buf of [...this.liveBuffers]) {
      try {
        buf.destroy();
      } catch {
        // Ignore already-destroyed buffers.
      }
    }
    this.liveBuffers.clear();

    for (const tex of [...this.liveTextures]) {
      try {
        tex.destroy();
      } catch {
        // Ignore already-destroyed textures.
      }
    }
    this.liveTextures.clear();

    for (const qs of [...this.liveQuerySets]) {
      try {
        qs.destroy();
      } catch {
        // Ignore already-destroyed query sets.
      }
    }
    this.liveQuerySets.clear();

    this.bvhBuf = null;
    this.clusterBuf = null;
    this.vertexBuf = null;
    this.indexBuf = null;
    this.instanceBuf = null;
    this.externalBoneBuf = null;
    this.meshes = [];
    this.mergedMeshMetas = [];
    this.visHwTex = null;
    this.visHwView = null;
    this.depthHwTex = null;
    this.depthHwView = null;
    this.currHiZTex = null;
    this.currHiZAllView = null;
    this.currHiZMipReadViews = [];
    this.currHiZMipWriteViews = [];
    this.prevHiZTex = null;
    this.prevHiZAllView = null;
    this.prevHiZMipReadViews = [];
    this.prevHiZMipWriteViews = [];
    this.internalResolveDepthTex = null;
    this.internalResolveDepthView = null;
    this.offscreenColorTex = null;
    this.offscreenColorView = null;
    this.offscreenDepthTex = null;
    this.offscreenDepthView = null;
    this.timestampQuerySet = null;
    this.timestampResolveBuf = null;
    this.timestampReadbackBuf = null;
    this.instanceCullBG = null;
    this.instanceRetryBG = null;
    this.bvhP1AtoBBG = null;
    this.bvhP1BtoABG = null;
    this.bvhP2AtoBBG = null;
    this.bvhP2BtoABG = null;
    this.shadowInstanceCullBG = null;
    this.shadowBvhAtoBBG = null;
    this.shadowBvhBtoABG = null;
    this.shadowDepthBG = null;
    this.shadowVoxelDepthBG = null;
    this.retryClustersBG = null;
    this.hwVisP1BG = null;
    this.hwVisP2BG = null;
    this.swRasterP1BG = null;
    this.swRasterP2BG = null;
    this.voxelRasterP1BG = null;
    this.voxelRasterP2BG = null;
    this.voxelHwVisP1BG = null;
    this.voxelHwVisP2BG = null;
    this.hizCurrMip0BG = null;
    this.hizPrevMip0BG = null;
    this.hizCurrDownBGs = [];
    this.hizPrevDownBGs = [];
    this.hizPrevFoldBGs = [];
    this.extOccluderTex = null;
    this.extOccluderView = null;
    this.extOccluderW = 0;
    this.extOccluderH = 0;
    this.boundBiomeTexRefs.rockAlbedoArray = null;
    this.boundBiomeTexRefs.rockNormalArray = null;
    this.boundBiomeTexRefs.skyLut = null;
    this.boundBiomeTexRefs.shadowMap = null;
    this.boundBiomeTexRefs.cascadeDepth = null;
    this.boundBiomeTexRefs.vsmPageTable = null;
    this.resolveBG = null;
    this.resolvePipelines.clear();
    this.shadowDepthPipelines.clear();
    this.shadowVoxelDepthPipelines.clear();
    this.hizFoldPipelines.clear();
  }
}
