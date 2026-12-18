// Toroidal Layer 1 GPU/CPU Tile Atlas (default 16x16 slots @ 1,024 m = 16.384 km x 16.384 km window).
// Maintains amortized asynchronous/queued baking ahead of camera plus synchronous CPU mirror queries
// for Layer 2 stand territories, Layer 3 ecology solvers, water ribbons, and Flight Director.

import * as THREE from "three/webgpu";
import {
  type Layer1GpuResourceCounts,
  Layer1GpuErosionPipeline,
  type Layer1InitJob,
  type Layer1Sample,
  type Layer1SolveOptions,
  type Layer1TileData,
  LAYER1_CELL_M,
  LAYER1_EVAL_RES,
  LAYER1_GPU_DEFAULT_ITERATIONS,
  LAYER1_INTERIOR_RES,
  LAYER1_NO_WATER_Y,
  LAYER1_TILE_M,
  buildProvisionalTileFromInitJob,
  createLayer1InitJob,
  solveLayer1TileCpu,
  stepLayer1InitJob,
  unpackCroppedBufferToTileData,
} from "./erosionGpu.ts";
import { LITHOLOGY_SPECS, type LithologyId, type MacroWorldConfig, sampleMacroField } from "./macro.ts";
import { computeProvinceWeights } from "./provinces.ts";
import { clamp01, lerp, smoothstep } from "./noise.ts";
import { type BasinHydrology } from "./riverGraph.ts";
import { LruTileCache, tileKey } from "./scheduler.ts";

export const ATLAS_DEFAULT_SLOTS_PER_SIDE = 16;
export const LAYER1_BIOME_SURFACE_RES = 64; // 16 m texels per 1,024 m tile

const LITHOLOGY_MINERAL_PROPS: Record<LithologyId, { warmth: number; lum: number }> = {
  granite: { warmth: 0.42, lum: 0.48 },
  limestoneKarst: { warmth: 0.52, lum: 0.90 },
  basalt: { warmth: 0.08, lum: 0.16 },
  redSandstone: { warmth: 0.96, lum: 0.56 },
  glacialSlate: { warmth: 0.14, lum: 0.28 },
  alluvialSand: { warmth: 0.72, lum: 0.76 },
};

export interface Layer1AtlasOptions extends Layer1SolveOptions {
  /** Number of toroidal tile slots per axis (`16` = 16 km x 16 km @ 4 m; `8` = 8 km x 8 km lightweight). */
  slotsPerSide?: number;
  /** Maximum tiles baked per `stepQueue()` frame (default `1`). */
  maxBakesPerFrame?: number;
  /** Async WebGPU erosion iteration count (default `48`). */
  gpuIterations?: number;
  /** Allocate Three.js GPU DataTextures for shader sampling (default `true`). */
  allocateTextures?: boolean;
}

export function toroidalSlotCoord(t: number, slotsPerSide: number): number {
  const m = t % slotsPerSide;
  return m < 0 ? m + slotsPerSide : m;
}

export interface Layer1AtlasStats {
  slotsPerSide: number;
  totalSlots: number;
  residentCount: number;
  pendingCount: number;
  totalBakes: number;
  evictions: number;
}

/**
 * Toroidal Layer 1 tile atlas storing `terrainRGBA16F` (`height`, `soilDepth`, `talusDepth`, `waterY`)
 * and `hydroRGBA8` (`flowAccum`, `riverDist`, `insolation`, `windExposure`) in GPU textures while
 * keeping CPU tile mirrors indexed in a toroidal slot table + LRU cache for fast world queries.
 */
export class Layer1TileAtlas {
  readonly config: MacroWorldConfig;
  readonly slotsPerSide: number;
  readonly atlasPxPerSide: number;
  readonly surfacePxPerSide: number;
  readonly worldSpanM: number;
  readonly terrainTex: THREE.DataTexture | null;
  readonly hydroTex: THREE.DataTexture | null;
  readonly biomeSurfaceTex: THREE.DataTexture | null;

  private readonly solveOpts: Layer1SolveOptions;
  private readonly maxBakesPerFrame: number;
  private readonly gpuIterations: number;
  private readonly hydroCache: LruTileCache<BasinHydrology>;
  private readonly slotTiles: (Layer1TileData | null)[];
  private readonly slotKeys: (string | null)[];
  private readonly residentMap = new Map<string, Layer1TileData>();
  private readonly pendingQueue: Array<{ tx: number; tz: number; key: string; priority: number }> = [];
  private readonly pendingSet = new Set<string>();
  private readonly gpuErodedKeys = new Set<string>();
  private readonly gpuUpgradedTiles: Array<{ tx: number; tz: number }> = [];
  private gpuDevice: GPUDevice | null = null;
  private gpuPipeline: Layer1GpuErosionPipeline | null = null;
  private gpuTerrainTex: GPUTexture | null = null;
  private gpuHydroTex: GPUTexture | null = null;
  private gpuTerrainView: GPUTextureView | null = null;
  private gpuHydroView: GPUTextureView | null = null;
  private gpuTerrainExternal: THREE.ExternalTexture | null = null;
  private gpuHydroExternal: THREE.ExternalTexture | null = null;
  private activeInitJob: { tx: number; tz: number; key: string; job: Layer1InitJob } | null = null;
  private totalBakes = 0;
  private evictions = 0;
  private disposed = false;

  constructor(config: MacroWorldConfig, opts: Layer1AtlasOptions = {}) {
    this.config = { ...config };
    this.slotsPerSide = Math.max(4, Math.min(16, Math.floor(opts.slotsPerSide ?? ATLAS_DEFAULT_SLOTS_PER_SIDE)));
    this.atlasPxPerSide = this.slotsPerSide * LAYER1_INTERIOR_RES;
    this.surfacePxPerSide = this.slotsPerSide * LAYER1_BIOME_SURFACE_RES;
    this.worldSpanM = this.slotsPerSide * LAYER1_TILE_M;
    this.maxBakesPerFrame = Math.max(1, opts.maxBakesPerFrame ?? 1);
    this.gpuIterations = Math.max(4, Math.min(64, Math.floor(opts.gpuIterations ?? LAYER1_GPU_DEFAULT_ITERATIONS)));
    this.solveOpts = {
      iterations: opts.iterations,
      erodibility: opts.erodibility,
      talusGain: opts.talusGain,
    };
    this.hydroCache = new LruTileCache<BasinHydrology>(64);

    const totalSlots = this.slotsPerSide * this.slotsPerSide;
    this.slotTiles = new Array(totalSlots).fill(null);
    this.slotKeys = new Array(totalSlots).fill(null);

    if (opts.allocateTextures !== false) {
      const totalTexels = this.atlasPxPerSide * this.atlasPxPerSide;
      const terrainBuf = new Uint16Array(totalTexels * 4);
      this.terrainTex = new THREE.DataTexture(
        terrainBuf,
        this.atlasPxPerSide,
        this.atlasPxPerSide,
        THREE.RGBAFormat,
        THREE.HalfFloatType,
      );
      this.terrainTex.minFilter = THREE.LinearFilter;
      this.terrainTex.magFilter = THREE.LinearFilter;
      this.terrainTex.wrapS = THREE.RepeatWrapping;
      this.terrainTex.wrapT = THREE.RepeatWrapping;
      this.terrainTex.generateMipmaps = false;

      const hydroBuf = new Uint8Array(totalTexels * 4);
      this.hydroTex = new THREE.DataTexture(
        hydroBuf,
        this.atlasPxPerSide,
        this.atlasPxPerSide,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      this.hydroTex.minFilter = THREE.LinearFilter;
      this.hydroTex.magFilter = THREE.LinearFilter;
      this.hydroTex.wrapS = THREE.RepeatWrapping;
      this.hydroTex.wrapT = THREE.RepeatWrapping;
      this.hydroTex.generateMipmaps = false;

      const surfaceTotalTexels = this.surfacePxPerSide * this.surfacePxPerSide;
      const surfaceBuf = new Uint8Array(surfaceTotalTexels * 4);
      this.biomeSurfaceTex = new THREE.DataTexture(
        surfaceBuf,
        this.surfacePxPerSide,
        this.surfacePxPerSide,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      this.biomeSurfaceTex.minFilter = THREE.LinearFilter;
      this.biomeSurfaceTex.magFilter = THREE.LinearFilter;
      this.biomeSurfaceTex.wrapS = THREE.RepeatWrapping;
      this.biomeSurfaceTex.wrapT = THREE.RepeatWrapping;
      this.biomeSurfaceTex.generateMipmaps = false;
    } else {
      this.terrainTex = null;
      this.hydroTex = null;
      this.biomeSurfaceTex = null;
    }
  }

  getBasinCache(): LruTileCache<BasinHydrology> {
    return this.hydroCache;
  }

  slotIndex(tx: number, tz: number): number {
    const sx = toroidalSlotCoord(tx, this.slotsPerSide);
    const sz = toroidalSlotCoord(tz, this.slotsPerSide);
    return sz * this.slotsPerSide + sx;
  }

  getResidentTile(tx: number, tz: number): Layer1TileData | null {
    return this.residentMap.get(tileKey(tx, tz)) ?? null;
  }

  /** Synchronously get (or solve + commit) a Layer 1 tile at `(tx, tz)`. */
  ensureTileSync(tx: number, tz: number): Layer1TileData {
    if (this.disposed) throw new Error("Layer1TileAtlas is disposed");
    const key = tileKey(tx, tz);
    const existing = this.residentMap.get(key);
    if (existing) return existing;

    const tile = solveLayer1TileCpu(tx, tz, this.config, this.hydroCache, this.solveOpts);
    this.commitTile(tile);
    return tile;
  }

  /** Queue tiles within `radiusTiles` around `(camX, camZ)` sorted by forward distance. */
  enqueueAround(camX: number, camZ: number, radiusTiles = 2, forwardX = 0, forwardZ = 1): void {
    if (this.disposed) return;
    const ctx = Math.floor(camX / LAYER1_TILE_M);
    const ctz = Math.floor(camZ / LAYER1_TILE_M);
    const rMax = Math.min(Math.floor(this.slotsPerSide / 2) - 1, Math.max(1, radiusTiles));

    for (let dz = -rMax; dz <= rMax; dz++) {
      for (let dx = -rMax; dx <= rMax; dx++) {
        const tx = ctx + dx;
        const tz = ctz + dz;
        const k = tileKey(tx, tz);
        if (this.residentMap.has(k) || this.pendingSet.has(k)) continue;
        const cx = (tx + 0.5) * LAYER1_TILE_M;
        const cz = (tz + 0.5) * LAYER1_TILE_M;
        const ddx = cx - camX;
        const ddz = cz - camZ;
        const dist = Math.hypot(ddx, ddz);
        const dirDot = dist > 1 ? (ddx * forwardX + ddz * forwardZ) / dist : 1;
        // Prioritize tiles directly underfoot and along the flight heading.
        const priority = dist * (1.25 - 0.45 * dirDot);
        this.pendingQueue.push({ tx, tz, key: k, priority });
        this.pendingSet.add(k);
      }
    }
    this.pendingQueue.sort((a, b) => a.priority - b.priority);
  }

  /** Attach WebGPU device to enable non-blocking 52-iteration GPU erosion packing directly into toroidal textures. */
  attachGpuDevice(device: GPUDevice | null | undefined): boolean {
    if (this.disposed || this.gpuDevice || !device || typeof device.createTexture !== "function") return false;
    this.gpuDevice = device;
    this.gpuPipeline = new Layer1GpuErosionPipeline(device);

    const USAGE = 0x04 | 0x08 | 0x02; // TEXTURE_BINDING | STORAGE_BINDING | COPY_DST
    this.gpuTerrainTex = device.createTexture({
      label: "layer1-atlas-terrain-rgba16f",
      size: { width: this.atlasPxPerSide, height: this.atlasPxPerSide, depthOrArrayLayers: 1 },
      format: "rgba16float",
      usage: USAGE,
    });
    this.gpuHydroTex = device.createTexture({
      label: "layer1-atlas-hydro-rgba8unorm",
      size: { width: this.atlasPxPerSide, height: this.atlasPxPerSide, depthOrArrayLayers: 1 },
      format: "rgba8unorm",
      usage: USAGE,
    });
    this.gpuTerrainView = this.gpuTerrainTex.createView();
    this.gpuHydroView = this.gpuHydroTex.createView();

    if (this.terrainTex && this.hydroTex) {
      const tData = this.terrainTex.image.data as Uint16Array;
      const hData = this.hydroTex.image.data as Uint8Array;
      device.queue.writeTexture(
        { texture: this.gpuTerrainTex },
        tData.buffer,
        { offset: tData.byteOffset, bytesPerRow: this.atlasPxPerSide * 8, rowsPerImage: this.atlasPxPerSide },
        { width: this.atlasPxPerSide, height: this.atlasPxPerSide, depthOrArrayLayers: 1 },
      );
      device.queue.writeTexture(
        { texture: this.gpuHydroTex },
        hData.buffer,
        { offset: hData.byteOffset, bytesPerRow: this.atlasPxPerSide * 4, rowsPerImage: this.atlasPxPerSide },
        { width: this.atlasPxPerSide, height: this.atlasPxPerSide, depthOrArrayLayers: 1 },
      );
    }

    const wrap = (tex: GPUTexture): THREE.ExternalTexture => {
      const ext = new THREE.ExternalTexture(tex);
      ext.wrapS = THREE.RepeatWrapping;
      ext.wrapT = THREE.RepeatWrapping;
      ext.minFilter = THREE.LinearFilter;
      ext.magFilter = THREE.LinearFilter;
      ext.generateMipmaps = false;
      return ext;
    };
    this.gpuTerrainExternal = wrap(this.gpuTerrainTex);
    this.gpuHydroExternal = wrap(this.gpuHydroTex);
    return true;
  }

  hasGpuDevice(): boolean {
    return !this.disposed && this.gpuPipeline !== null;
  }

  getGpuTier(): "A" | "B" | "cpu" {
    return this.gpuPipeline ? this.gpuPipeline.getTier() : "cpu";
  }

  getActiveTextures(): { terrain: THREE.Texture | null; hydro: THREE.Texture | null } {
    return {
      terrain: this.gpuTerrainExternal ?? this.terrainTex,
      hydro: this.gpuHydroExternal ?? this.hydroTex,
    };
  }

  consumeUpgradedTiles(): Array<{ tx: number; tz: number }> {
    if (this.gpuUpgradedTiles.length === 0) return [];
    const copy = this.gpuUpgradedTiles.slice();
    this.gpuUpgradedTiles.length = 0;
    return copy;
  }

  private dispatchJobToGpu(job: Layer1InitJob, requestReadback = true): void {
    if (this.disposed || !this.gpuPipeline || !this.gpuTerrainView || !this.gpuHydroView) return;
    const tx = job.tx;
    const tz = job.tz;
    const key = tileKey(tx, tz);
    const sx = toroidalSlotCoord(tx, this.slotsPerSide);
    const sz = toroidalSlotCoord(tz, this.slotsPerSide);
    const sIdx = this.slotIndex(tx, tz);

    const provisional = buildProvisionalTileFromInitJob(job, false);
    this.commitTile(provisional, { skipCpuTex: true, fromGpu: true });
    this.gpuErodedKeys.add(key);

    const readbackPromise = this.gpuPipeline.dispatchToAtlasSlot(
      job.initialCells,
      this.gpuTerrainView,
      this.gpuHydroView,
      sx,
      sz,
      {
        iterations: this.gpuIterations,
        erodibility: this.solveOpts.erodibility ?? 0.052,
        talusGain: this.solveOpts.talusGain ?? 0.28,
        windDir: [job.macroLat.windDirX, job.macroLat.windDirZ],
        readback: requestReadback,
      },
    );

    if (readbackPromise) {
      void readbackPromise.then((croppedF32) => {
        if (!croppedF32 || this.disposed || this.slotKeys[sIdx] !== key) return;
        const tile = unpackCroppedBufferToTileData(tx, tz, croppedF32, false);
        this.commitTile(tile, { skipCpuTex: true, fromGpu: true, skipBiomeSurface: true });
        this.gpuUpgradedTiles.push({ tx, tz });
      });
    }
  }

  /**
   * Amortized GPU Layer 1 streamer: advances Pass-0 initial cell building (`rowsPerFrame` rows/frame, ~2-4 ms)
   * and dispatches 52-iteration GPU erosion + direct atlas packing without blocking the main thread.
   */
  stepQueueGpu(rowsPerFrame = 64): number {
    if (this.disposed) return 0;
    if (!this.gpuPipeline) return this.stepQueue(1);

    if (!this.activeInitJob) {
      if (!this.gpuPipeline.hasFreeReadbackSlot()) return 0;
      while (this.pendingQueue.length > 0) {
        const next = this.pendingQueue.shift()!;
        this.pendingSet.delete(next.key);
        if (this.residentMap.has(next.key) && this.gpuErodedKeys.has(next.key)) continue;
        this.activeInitJob = {
          tx: next.tx,
          tz: next.tz,
          key: next.key,
          job: createLayer1InitJob(next.tx, next.tz, this.config, this.hydroCache),
        };
        break;
      }
    }

    if (!this.activeInitJob) return 0;
    const finished = stepLayer1InitJob(this.activeInitJob.job, rowsPerFrame);
    if (!finished) return 0;

    const job = this.activeInitJob.job;
    this.activeInitJob = null;
    this.dispatchJobToGpu(job, true);
    return 1;
  }

  /** Synchronously build Pass 0 + immediately dispatch GPU 52-iter erosion around `(camX, camZ)` (used on boot & teleports). */
  dispatchImmediateGpuAround(camX: number, camZ: number, radiusTiles = 1): number {
    if (this.disposed) return 0;
    if (!this.gpuPipeline) {
      this.enqueueAround(camX, camZ, radiusTiles);
      return this.stepQueue((radiusTiles * 2 + 1) ** 2);
    }

    const ctx = Math.floor(camX / LAYER1_TILE_M);
    const ctz = Math.floor(camZ / LAYER1_TILE_M);
    const rMax = Math.max(1, Math.min(5, radiusTiles));
    const coords: Array<{ tx: number; tz: number; d2: number }> = [];
    for (let dz = -rMax; dz <= rMax; dz++) {
      for (let dx = -rMax; dx <= rMax; dx++) {
        const tx = ctx + dx;
        const tz = ctz + dz;
        const cx = (tx + 0.5) * LAYER1_TILE_M;
        const cz = (tz + 0.5) * LAYER1_TILE_M;
        coords.push({ tx, tz, d2: (cx - camX) ** 2 + (cz - camZ) ** 2 });
      }
    }
    coords.sort((a, b) => a.d2 - b.d2);

    let dispatched = 0;
    for (const { tx, tz } of coords) {
      const k = tileKey(tx, tz);
      if (this.residentMap.has(k) && this.gpuErodedKeys.has(k)) continue;
      this.pendingSet.delete(k);
      const job = createLayer1InitJob(tx, tz, this.config, this.hydroCache);
      stepLayer1InitJob(job, LAYER1_EVAL_RES);
      this.dispatchJobToGpu(job, dispatched < 4);
      dispatched++;
    }
    return dispatched;
  }

  /** Bake up to `maxBakesPerFrame` queued tiles into toroidal slots. */
  stepQueue(budget = this.maxBakesPerFrame): number {
    if (this.disposed || this.pendingQueue.length === 0) return 0;
    let done = 0;
    const count = Math.max(1, budget);
    while (done < count && this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift()!;
      this.pendingSet.delete(next.key);
      if (this.residentMap.has(next.key)) continue;
      this.ensureTileSync(next.tx, next.tz);
      done++;
    }
    return done;
  }

  /** Sample Layer 1 surface, soil, water, and insolation seamlessly across tile borders at world `(x, z)`. */
  sampleAt(x: number, z: number, autoSolve = true): Layer1Sample | null {
    const gx = x / LAYER1_CELL_M - 0.5;
    const gz = z / LAYER1_CELL_M - 0.5;
    const ix0 = Math.floor(gx);
    const iz0 = Math.floor(gz);
    const fx = gx - ix0;
    const fz = gz - iz0;

    const resolveTexel = (ix: number, iz: number): { tile: Layer1TileData; k: number } | null => {
      const tx = Math.floor(ix / LAYER1_INTERIOR_RES);
      const tz = Math.floor(iz / LAYER1_INTERIOR_RES);
      const k = tileKey(tx, tz);
      let tile = this.residentMap.get(k) ?? null;
      if (!tile) {
        if (!autoSolve) return null;
        tile = this.ensureTileSync(tx, tz);
      }
      const lx = ix - tx * LAYER1_INTERIOR_RES;
      const lz = iz - tz * LAYER1_INTERIOR_RES;
      return { tile, k: lz * LAYER1_INTERIOR_RES + lx };
    };

    const c00 = resolveTexel(ix0, iz0);
    const c10 = resolveTexel(ix0 + 1, iz0);
    const c01 = resolveTexel(ix0, iz0 + 1);
    const c11 = resolveTexel(ix0 + 1, iz0 + 1);
    if (!c00 || !c10 || !c01 || !c11) return null;

    const bilerp = (getter: (t: Layer1TileData) => Float32Array) =>
      lerp(
        lerp(getter(c00.tile)[c00.k], getter(c10.tile)[c10.k], fx),
        lerp(getter(c01.tile)[c01.k], getter(c11.tile)[c11.k], fx),
        fz,
      );

    const h = bilerp((t) => t.height);
    const soilDepth = bilerp((t) => t.soilDepth);
    const talusDepth = bilerp((t) => t.talusDepth);
    const wVals = [
      c00.tile.waterY[c00.k],
      c10.tile.waterY[c10.k],
      c01.tile.waterY[c01.k],
      c11.tile.waterY[c11.k],
    ];
    const wWeights = [(1 - fx) * (1 - fz), fx * (1 - fz), (1 - fx) * fz, fx * fz];
    let waterY = LAYER1_NO_WATER_Y;
    let wSum = 0;
    let wMass = 0;
    for (let i = 0; i < 4; i++) {
      if (wVals[i] > LAYER1_NO_WATER_Y + 100) {
        wSum += wVals[i] * wWeights[i];
        wMass += wWeights[i];
      }
    }
    if (wMass > 0.25) waterY = wSum / wMass;

    const hL = (resolveTexel(ix0 - 1, iz0) ?? c00);
    const hR = (resolveTexel(ix0 + 1, iz0) ?? c10);
    const hD = (resolveTexel(ix0, iz0 - 1) ?? c00);
    const hU = (resolveTexel(ix0, iz0 + 1) ?? c01);
    const dhdx = (hR.tile.height[hR.k] - hL.tile.height[hL.k]) / (2 * LAYER1_CELL_M);
    const dhdz = (hU.tile.height[hU.k] - hD.tile.height[hD.k]) / (2 * LAYER1_CELL_M);
    const slopeMag = Math.hypot(dhdx, dhdz);
    const slopeRad = Math.atan(slopeMag);
    const slopeDeg = (slopeRad * 180) / Math.PI;
    const aspectRad = Math.atan2(-dhdx, -dhdz);
    const nLen = Math.hypot(-dhdx, 1, -dhdz) || 1;

    return {
      x,
      z,
      height: h,
      soilDepth,
      talusDepth,
      waterY,
      flowAccum: bilerp((t) => t.flowAccum),
      riverDist: bilerp((t) => t.riverDist),
      insolation: bilerp((t) => t.insolation),
      windExposure: bilerp((t) => t.windExposure),
      twi: bilerp((t) => t.twi),
      slopeRad,
      slopeDeg,
      aspectRad,
      normalX: -dhdx / nLen,
      normalY: 1 / nLen,
      normalZ: -dhdz / nLen,
    };
  }

  /** Upload a single `256x256` tile into its toroidal slot inside `terrainTex` and `hydroTex`. */
  commitTile(
    tile: Layer1TileData,
    opts: { skipCpuTex?: boolean; fromGpu?: boolean; skipBiomeSurface?: boolean } = {},
  ): void {
    const key = tileKey(tile.tx, tile.tz);
    const sIdx = this.slotIndex(tile.tx, tile.tz);
    const prevKey = this.slotKeys[sIdx];
    if (prevKey && prevKey !== key) {
      this.residentMap.delete(prevKey);
      this.gpuErodedKeys.delete(prevKey);
      this.evictions++;
    }
    this.slotKeys[sIdx] = key;
    this.slotTiles[sIdx] = tile;
    this.residentMap.set(key, tile);
    if (!opts.fromGpu) {
      this.gpuErodedKeys.delete(key);
    }
    if (prevKey !== key || !opts.skipBiomeSurface) {
      this.totalBakes++;
    }

    if (!opts.skipCpuTex && this.terrainTex && this.hydroTex) {
      const sx = toroidalSlotCoord(tile.tx, this.slotsPerSide);
      const sz = toroidalSlotCoord(tile.tz, this.slotsPerSide);
      const xStart = sx * LAYER1_INTERIOR_RES;
      const zStart = sz * LAYER1_INTERIOR_RES;
      const atlasW = this.atlasPxPerSide;
      const tDst = this.terrainTex.image.data as Uint16Array;
      const hDst = this.hydroTex.image.data as Uint8Array;
      const tSrc = tile.terrainRgba16f;
      const hSrc = tile.hydroRgba8;
      const rowElems = LAYER1_INTERIOR_RES * 4;

      for (let row = 0; row < LAYER1_INTERIOR_RES; row++) {
        const dstOff = ((zStart + row) * atlasW + xStart) * 4;
        const srcOff = row * rowElems;
        tDst.set(tSrc.subarray(srcOff, srcOff + rowElems), dstOff);
        hDst.set(hSrc.subarray(srcOff, srcOff + rowElems), dstOff);
      }
      this.terrainTex.needsUpdate = true;
      this.hydroTex.needsUpdate = true;
    }

    if (!opts.skipBiomeSurface) {
      this.bakeBiomeSurfaceSlot(tile.tx, tile.tz);
    }
  }

  /** Pack 64x64 lithology warmth/luminance, aridity, and rock-layer hints into `biomeSurfaceTex` via a fast 33x33 grid. */
  bakeBiomeSurfaceSlot(tx: number, tz: number): void {
    if (!this.biomeSurfaceTex) return;
    const sx = toroidalSlotCoord(tx, this.slotsPerSide);
    const sz = toroidalSlotCoord(tz, this.slotsPerSide);
    const xStart = sx * LAYER1_BIOME_SURFACE_RES;
    const zStart = sz * LAYER1_BIOME_SURFACE_RES;
    const atlasW = this.surfacePxPerSide;
    const dst = this.biomeSurfaceTex.image.data as Uint8Array;

    const G = 33;
    const gStepM = LAYER1_TILE_M / (G - 1);
    const gWarmth = new Float32Array(G * G);
    const gLum = new Float32Array(G * G);
    const gArid = new Float32Array(G * G);
    const gHint = new Float32Array(G * G);

    for (let gz = 0; gz < G; gz++) {
      const wz = tz * LAYER1_TILE_M + gz * gStepM;
      for (let gx = 0; gx < G; gx++) {
        const wx = tx * LAYER1_TILE_M + gx * gStepM;
        const m = sampleMacroField(wx, wz, this.config);
        const pw = computeProvinceWeights({
          tempC: m.tempC,
          precip: m.precipitation,
          continentalness: m.continentalness,
          insolation: 0.5,
          saltSpray: m.saltSpray,
          lithology: m.lithology,
        });
        const p0 = LITHOLOGY_MINERAL_PROPS[m.lithology];
        const p1 = LITHOLOGY_MINERAL_PROPS[m.secondaryLithology];
        const rawWarmth = lerp(p0.warmth, p1.warmth, m.lithologyBlend);
        const rawLum = lerp(p0.lum, p1.lum, m.lithologyBlend);
        const baseDry = 1 - smoothstep(0.08, 0.56, m.precipitation);
        const tempDryBoost = 0.72 + 0.35 * smoothstep(8, 25, m.tempC);
        const lithDryBoost = m.lithology === "redSandstone" ? 1.15 : m.lithology === "limestoneKarst" ? 1.08 : 1.0;
        const rawArid = clamp01(baseDry * tempDryBoost * lithDryBoost);
        const rawHint = clamp01(LITHOLOGY_SPECS[m.lithology].bedrockLayerIndex / 4);

        // Anchor geological mineral palettes smoothly to each biogeographic province
        const wRed = pw.redRockSandstoneCanyon;
        const wKarst = pw.mediterraneanLimestoneKarst;
        const wAlp = pw.montaneLarchAlpine + pw.nordicBorealTaiga * 0.7;
        const wPac = pw.pacificCathedralGorge;
        const wTemp = pw.temperateBroadleafValley + pw.autumnContinentalRidge;
        const wProv = wRed + wKarst + wAlp + wPac + wTemp;
        const wBlend = clamp01(wProv * 1.15);

        const provWarmth =
          wProv > 1e-4
            ? (wRed * 0.96 + wKarst * 0.55 + wAlp * 0.14 + wPac * 0.14 + wTemp * 0.42) / wProv
            : rawWarmth;
        const provLum =
          wProv > 1e-4
            ? (wRed * 0.58 + wKarst * 0.92 + wAlp * 0.28 + wPac * 0.20 + wTemp * 0.44) / wProv
            : rawLum;
        const provArid =
          wProv > 1e-4
            ? (wRed * 0.90 + wKarst * 0.68 + wAlp * 0.22 + wPac * 0.04 + wTemp * 0.10) / wProv
            : rawArid;
        const provHint =
          wProv > 1e-4
            ? (wRed * 0.75 + wKarst * 0.25 + wAlp * 0.98 + wPac * 0.50 + wTemp * 0.0) / wProv
            : rawHint;

        const k = gz * G + gx;
        let warmthOut = lerp(rawWarmth, provWarmth, wBlend);
        let aridOut = clamp01(lerp(rawArid, provArid, wBlend * 0.85));
        if (m.lithology === "redSandstone" && m.precipitation < 0.38) {
          warmthOut = Math.max(warmthOut, 0.88 * (1 - m.lithologyBlend * 0.5));
          aridOut = Math.max(aridOut, 0.74);
        }
        gWarmth[k] = warmthOut;
        gLum[k] = lerp(rawLum, provLum, wBlend);
        gArid[k] = aridOut;
        gHint[k] = clamp01(lerp(rawHint, provHint, wBlend * 0.8));
      }
    }

    const scale = (G - 1) / LAYER1_BIOME_SURFACE_RES;
    for (let iz = 0; iz < LAYER1_BIOME_SURFACE_RES; iz++) {
      const fz = (iz + 0.5) * scale;
      const iz0 = Math.min(G - 2, Math.floor(fz));
      const tzF = fz - iz0;
      for (let ix = 0; ix < LAYER1_BIOME_SURFACE_RES; ix++) {
        const fx = (ix + 0.5) * scale;
        const ix0 = Math.min(G - 2, Math.floor(fx));
        const txF = fx - ix0;
        const k00 = iz0 * G + ix0;
        const bilerp = (arr: Float32Array) =>
          lerp(lerp(arr[k00], arr[k00 + 1], txF), lerp(arr[k00 + G], arr[k00 + G + 1], txF), tzF);

        const o = ((zStart + iz) * atlasW + (xStart + ix)) * 4;
        dst[o] = Math.round(clamp01(bilerp(gWarmth)) * 255);
        dst[o + 1] = Math.round(clamp01(bilerp(gLum)) * 255);
        dst[o + 2] = Math.round(clamp01(bilerp(gArid)) * 255);
        dst[o + 3] = Math.round(clamp01(bilerp(gHint)) * 255);
      }
    }
    this.biomeSurfaceTex.needsUpdate = true;
  }

  /** Convenience UV helper converting world `(x, z)` to toroidal normalized `[0, 1]^2` atlas UV. */
  worldToAtlasUv(x: number, z: number): [number, number] {
    const u = ((x / this.worldSpanM) % 1 + 1) % 1;
    const v = ((z / this.worldSpanM) % 1 + 1) % 1;
    return [clamp01(u), clamp01(v)];
  }

  stats(): Layer1AtlasStats {
    return {
      slotsPerSide: this.slotsPerSide,
      totalSlots: this.slotsPerSide * this.slotsPerSide,
      residentCount: this.residentMap.size,
      pendingCount: this.pendingQueue.length,
      totalBakes: this.totalBakes,
      evictions: this.evictions,
    };
  }

  getGpuResourceCounts(): Layer1GpuResourceCounts {
    if (this.disposed) return { buffers: 0, textures: 0 };
    const buffers = this.gpuPipeline?.getGpuResourceCounts().buffers ?? 0;
    const textures =
      (this.terrainTex ? 1 : 0) +
      (this.hydroTex ? 1 : 0) +
      (this.biomeSurfaceTex ? 1 : 0) +
      (this.gpuTerrainTex ? 1 : 0) +
      (this.gpuHydroTex ? 1 : 0);
    return { buffers, textures };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeInitJob = null;
    this.gpuPipeline?.dispose();
    this.gpuPipeline = null;
    this.gpuTerrainExternal?.dispose();
    this.gpuHydroExternal?.dispose();
    this.gpuTerrainExternal = null;
    this.gpuHydroExternal = null;
    this.gpuTerrainView = null;
    this.gpuHydroView = null;
    this.gpuTerrainTex?.destroy();
    this.gpuHydroTex?.destroy();
    this.gpuTerrainTex = null;
    this.gpuHydroTex = null;
    this.gpuDevice = null;
    this.terrainTex?.dispose();
    this.hydroTex?.dispose();
    this.biomeSurfaceTex?.dispose();
    this.residentMap.clear();
    this.pendingQueue.length = 0;
    this.pendingSet.clear();
    this.gpuErodedKeys.clear();
    this.gpuUpgradedTiles.length = 0;
    this.hydroCache.clear();
  }
}
