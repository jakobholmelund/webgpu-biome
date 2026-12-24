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
  createLayer1InitJob,
  solveLayer1TileCpu,
  stepLayer1InitJob,
  unpackCroppedBufferToTileData,
} from "./erosionGpu.ts";
import { type MacroWorldConfig } from "./macro.ts";
import { clamp01, lerp } from "./noise.ts";
import { type BasinHydrology } from "./riverGraph.ts";
import { LruTileCache, tileKey } from "./scheduler.ts";
import { LAYER1_BIOME_SURFACE_RES, computeBiomeSurfaceRgba8 } from "./biomeSurfaceBake.ts";
import { type WorldWorkerClient } from "./worldWorkerClient.ts";

export const ATLAS_DEFAULT_SLOTS_PER_SIDE = 16;
export { LAYER1_BIOME_SURFACE_RES };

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
  private readonly inFlightGpuKeys = new Set<string>();
  private readonly gpuErodedKeys = new Set<string>();
  private readonly gpuUpgradedTiles: Array<{ tx: number; tz: number }> = [];
  private workerClient: WorldWorkerClient | null = null;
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
        if (
          this.pendingSet.has(k) ||
          this.inFlightGpuKeys.has(k) ||
          (this.residentMap.has(k) && (!this.gpuPipeline || this.gpuErodedKeys.has(k)))
        ) {
          continue;
        }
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

  setWorkerClient(client: WorldWorkerClient | null): void {
    this.workerClient = client;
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

  private dispatchJobToGpu(
    job: Layer1InitJob,
    syncBiomeSurface = false,
  ): Promise<Layer1TileData | null> | null {
    if (this.disposed || !this.gpuPipeline || !this.gpuTerrainView || !this.gpuHydroView) return null;
    const tx = job.tx;
    const tz = job.tz;
    const key = tileKey(tx, tz);
    if (this.inFlightGpuKeys.has(key)) return null;
    const sx = toroidalSlotCoord(tx, this.slotsPerSide);
    const sz = toroidalSlotCoord(tz, this.slotsPerSide);

    const readbackPromise = this.gpuPipeline.dispatchErosionReadback(job.initialCells, {
      iterations: this.gpuIterations,
      erodibility: this.solveOpts.erodibility ?? 0.052,
      talusGain: this.solveOpts.talusGain ?? 0.28,
      windDir: [job.macroLat.windDirX, job.macroLat.windDirZ],
    });
    if (!readbackPromise) return null;

    this.inFlightGpuKeys.add(key);
    return readbackPromise.then((croppedF32) => {
      this.inFlightGpuKeys.delete(key);
      if (!croppedF32 || this.disposed || !this.gpuPipeline || !this.gpuTerrainView || !this.gpuHydroView) {
        return null;
      }
      const hadPriorCpuFallback = this.residentMap.has(key) && !this.gpuErodedKeys.has(key);
      const tile = unpackCroppedBufferToTileData(tx, tz, croppedF32, false);
      // Atomic parity commit: pack eroded GPU heights and publish CPU mirror on the exact same tick.
      this.gpuPipeline.packCroppedToAtlasSlot(croppedF32, this.gpuTerrainView, this.gpuHydroView, sx, sz);
      this.commitTile(tile, { skipCpuTex: true, fromGpu: true, skipBiomeSurface: syncBiomeSurface });
      this.gpuErodedKeys.add(key);
      if (syncBiomeSurface) {
        this.bakeBiomeSurfaceSlot(tx, tz);
      }
      this.gpuUpgradedTiles.push({ tx, tz });
      if (hadPriorCpuFallback) {
        this.workerClient?.invalidateForLayer1(tx, tz);
      }
      return tile;
    });
  }

  /**
   * Amortized GPU Layer 1 streamer: advances Pass-0 initial cell building (`rowsPerFrame` rows/frame, ~2-4 ms)
   * and dispatches async erosion + readback, committing GPU atlas & CPU mirror atomically on completion.
   */
  stepQueueGpu(rowsPerFrame = 64): number {
    if (this.disposed) return 0;
    if (!this.gpuPipeline) return this.stepQueue(1);

    if (!this.activeInitJob) {
      if (!this.gpuPipeline.hasFreeReadbackSlot()) return 0;
      while (this.pendingQueue.length > 0) {
        const next = this.pendingQueue.shift()!;
        this.pendingSet.delete(next.key);
        if (this.inFlightGpuKeys.has(next.key)) continue;
        if (this.residentMap.has(next.key) && this.gpuErodedKeys.has(next.key)) continue;
        this.activeInitJob = {
          tx: next.tx,
          tz: next.tz,
          key: next.key,
          job: createLayer1InitJob(next.tx, next.tz, this.config, this.hydroCache),
        };
        return 0; // Amortize hydrology graph setup away from Pass-0 row stepping.
      }
    }

    if (!this.activeInitJob) return 0;
    const finished = stepLayer1InitJob(this.activeInitJob.job, rowsPerFrame);
    if (!finished) return 0;

    if (!this.gpuPipeline.hasFreeReadbackSlot()) return 0;
    const job = this.activeInitJob.job;
    this.activeInitJob = null;
    void this.dispatchJobToGpu(job, false);
    return 1;
  }

  /**
   * Pre-warm and await GPU-eroded Layer-1 tiles (atomically packed into both GPU atlas and CPU mirror)
   * across `(2 * radiusTiles + 1)^2` around `(camX, camZ)` before flight starts or after teleport.
   */
  async prewarmGpuAround(camX: number, camZ: number, radiusTiles = 2): Promise<number> {
    if (this.disposed) return 0;
    const rMax = Math.min(Math.floor(this.slotsPerSide / 2) - 1, Math.max(1, radiusTiles));
    if (!this.gpuPipeline) {
      this.enqueueAround(camX, camZ, rMax);
      return this.stepQueue((rMax * 2 + 1) ** 2);
    }

    const ctx = Math.floor(camX / LAYER1_TILE_M);
    const ctz = Math.floor(camZ / LAYER1_TILE_M);
    const coords: Array<{ tx: number; tz: number; d2: number; k: string }> = [];
    for (let dz = -rMax; dz <= rMax; dz++) {
      for (let dx = -rMax; dx <= rMax; dx++) {
        const tx = ctx + dx;
        const tz = ctz + dz;
        const k = tileKey(tx, tz);
        if (this.residentMap.has(k) && this.gpuErodedKeys.has(k)) continue;
        if (this.inFlightGpuKeys.has(k)) continue;
        const cx = (tx + 0.5) * LAYER1_TILE_M;
        const cz = (tz + 0.5) * LAYER1_TILE_M;
        coords.push({ tx, tz, d2: (cx - camX) ** 2 + (cz - camZ) ** 2, k });
      }
    }
    coords.sort((a, b) => a.d2 - b.d2);

    const chunkSize = Math.max(1, this.gpuPipeline.getStagingCapacity());
    let warmed = 0;
    for (let i = 0; i < coords.length; i += chunkSize) {
      if (this.disposed) break;
      const chunk = coords.slice(i, i + chunkSize);
      const promises: Array<Promise<Layer1TileData | null>> = [];
      for (const { tx, tz, k } of chunk) {
        this.pendingSet.delete(k);
        for (let q = this.pendingQueue.length - 1; q >= 0; q--) {
          if (this.pendingQueue[q].key === k) this.pendingQueue.splice(q, 1);
        }
        const job = createLayer1InitJob(tx, tz, this.config, this.hydroCache);
        stepLayer1InitJob(job, LAYER1_EVAL_RES);
        const p = this.dispatchJobToGpu(job, true);
        if (p) {
          promises.push(p);
          warmed++;
        }
      }
      if (promises.length > 0) {
        await Promise.all(promises);
      }
    }
    return warmed;
  }

  /** Build Pass 0 + dispatch atomic GPU erosion around `(camX, camZ)` within staging capacity, queuing remainder. */
  dispatchImmediateGpuAround(camX: number, camZ: number, radiusTiles = 1): number {
    if (this.disposed) return 0;
    const rMax = Math.max(1, Math.min(2, radiusTiles));
    if (!this.gpuPipeline) {
      this.enqueueAround(camX, camZ, rMax);
      return this.stepQueue((rMax * 2 + 1) ** 2);
    }

    const ctx = Math.floor(camX / LAYER1_TILE_M);
    const ctz = Math.floor(camZ / LAYER1_TILE_M);
    const coords: Array<{ tx: number; tz: number; d2: number; k: string }> = [];
    for (let dz = -rMax; dz <= rMax; dz++) {
      for (let dx = -rMax; dx <= rMax; dx++) {
        const tx = ctx + dx;
        const tz = ctz + dz;
        const cx = (tx + 0.5) * LAYER1_TILE_M;
        const cz = (tz + 0.5) * LAYER1_TILE_M;
        coords.push({ tx, tz, d2: (cx - camX) ** 2 + (cz - camZ) ** 2, k: tileKey(tx, tz) });
      }
    }
    coords.sort((a, b) => a.d2 - b.d2);

    let dispatched = 0;
    for (const { tx, tz, k } of coords) {
      if (this.inFlightGpuKeys.has(k)) continue;
      if (this.residentMap.has(k) && this.gpuErodedKeys.has(k)) continue;
      if (!this.gpuPipeline.hasFreeReadbackSlot()) {
        if (!this.pendingSet.has(k)) {
          this.pendingSet.add(k);
          this.pendingQueue.push({ tx, tz, key: k, priority: Math.sqrt(Math.max(0, (tx - ctx) ** 2 + (tz - ctz) ** 2)) * LAYER1_TILE_M });
        }
        continue;
      }
      this.pendingSet.delete(k);
      const job = createLayer1InitJob(tx, tz, this.config, this.hydroCache);
      stepLayer1InitJob(job, LAYER1_EVAL_RES);
      const p = this.dispatchJobToGpu(job, true);
      if (p) dispatched++;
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
      if (!opts.fromGpu || !this.workerClient?.isAvailable()) {
        this.bakeBiomeSurfaceSlot(tile.tx, tile.tz);
      } else {
        this.workerClient.requestBiomeSurface(tile.tx, tile.tz);
      }
    }
    this.workerClient?.pushLayer1Tile(tile, Boolean(opts.fromGpu));
  }

  /** Apply precomputed `64x64` RGBA8 texels into `biomeSurfaceTex` at slot `(tx, tz)`. */
  applyBiomeSurfaceRgba8(tx: number, tz: number, rgba8: Uint8Array): void {
    if (!this.biomeSurfaceTex || this.disposed) return;
    const sx = toroidalSlotCoord(tx, this.slotsPerSide);
    const sz = toroidalSlotCoord(tz, this.slotsPerSide);
    const xStart = sx * LAYER1_BIOME_SURFACE_RES;
    const zStart = sz * LAYER1_BIOME_SURFACE_RES;
    const atlasW = this.surfacePxPerSide;
    const dst = this.biomeSurfaceTex.image.data as Uint8Array;
    const rowBytes = LAYER1_BIOME_SURFACE_RES * 4;
    for (let iz = 0; iz < LAYER1_BIOME_SURFACE_RES; iz++) {
      const dstOff = ((zStart + iz) * atlasW + xStart) * 4;
      const srcOff = iz * rowBytes;
      dst.set(rgba8.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    this.biomeSurfaceTex.needsUpdate = true;
  }

  /** Pack 64x64 lithology warmth/luminance, aridity, and rock-layer hints into `biomeSurfaceTex` via a fast 33x33 grid. */
  bakeBiomeSurfaceSlot(tx: number, tz: number): void {
    if (!this.biomeSurfaceTex) return;
    const rgba8 = computeBiomeSurfaceRgba8(tx, tz, this.config);
    this.applyBiomeSurfaceRgba8(tx, tz, rgba8);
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
    this.inFlightGpuKeys.clear();
    this.gpuErodedKeys.clear();
    this.gpuUpgradedTiles.length = 0;
    this.hydroCache.clear();
  }
}
