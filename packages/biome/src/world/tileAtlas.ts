// Toroidal Layer 1 GPU/CPU Tile Atlas (default 16x16 slots @ 1,024 m = 16.384 km x 16.384 km window).
// Maintains amortized asynchronous/queued baking ahead of camera plus synchronous CPU mirror queries
// for Layer 2 stand territories, Layer 3 ecology solvers, water ribbons, and Flight Director.

import * as THREE from "three/webgpu";
import {
  LAYER1_CELL_M,
  LAYER1_INTERIOR_RES,
  LAYER1_NO_WATER_Y,
  LAYER1_TILE_M,
  type Layer1GpuResourceCounts,
  type Layer1Sample,
  type Layer1SolveOptions,
  type Layer1TileData,
  solveLayer1TileCpu,
} from "./erosionGpu.ts";
import { LITHOLOGY_SPECS, type LithologyId, type MacroWorldConfig, sampleMacroField } from "./macro.ts";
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
  private readonly hydroCache: LruTileCache<BasinHydrology>;
  private readonly slotTiles: (Layer1TileData | null)[];
  private readonly slotKeys: (string | null)[];
  private readonly residentMap = new Map<string, Layer1TileData>();
  private readonly pendingQueue: Array<{ tx: number; tz: number; key: string; priority: number }> = [];
  private readonly pendingSet = new Set<string>();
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
  commitTile(tile: Layer1TileData): void {
    const key = tileKey(tile.tx, tile.tz);
    const sIdx = this.slotIndex(tile.tx, tile.tz);
    const prevKey = this.slotKeys[sIdx];
    if (prevKey && prevKey !== key) {
      this.residentMap.delete(prevKey);
      this.evictions++;
    }
    this.slotKeys[sIdx] = key;
    this.slotTiles[sIdx] = tile;
    this.residentMap.set(key, tile);
    this.totalBakes++;

    if (this.terrainTex && this.hydroTex) {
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

    this.bakeBiomeSurfaceSlot(tile.tx, tile.tz);
  }

  /** Pack 64x64 lithology warmth/luminance, aridity, and rock-layer hints into `biomeSurfaceTex` for tile `(tx, tz)`. */
  bakeBiomeSurfaceSlot(tx: number, tz: number): void {
    if (!this.biomeSurfaceTex) return;
    const sx = toroidalSlotCoord(tx, this.slotsPerSide);
    const sz = toroidalSlotCoord(tz, this.slotsPerSide);
    const xStart = sx * LAYER1_BIOME_SURFACE_RES;
    const zStart = sz * LAYER1_BIOME_SURFACE_RES;
    const atlasW = this.surfacePxPerSide;
    const dst = this.biomeSurfaceTex.image.data as Uint8Array;
    const cellM = LAYER1_TILE_M / LAYER1_BIOME_SURFACE_RES;

    for (let iz = 0; iz < LAYER1_BIOME_SURFACE_RES; iz++) {
      const wz = tz * LAYER1_TILE_M + (iz + 0.5) * cellM;
      for (let ix = 0; ix < LAYER1_BIOME_SURFACE_RES; ix++) {
        const wx = tx * LAYER1_TILE_M + (ix + 0.5) * cellM;
        const m = sampleMacroField(wx, wz, this.config);
        const p0 = LITHOLOGY_MINERAL_PROPS[m.lithology];
        const p1 = LITHOLOGY_MINERAL_PROPS[m.secondaryLithology];
        const warmth = lerp(p0.warmth, p1.warmth, m.lithologyBlend);
        const lum = lerp(p0.lum, p1.lum, m.lithologyBlend);
        const baseDry = 1 - smoothstep(0.08, 0.56, m.precipitation);
        const tempDryBoost = 0.72 + 0.35 * smoothstep(8, 25, m.tempC);
        const lithDryBoost = m.lithology === "redSandstone" ? 1.15 : m.lithology === "limestoneKarst" ? 1.08 : 1.0;
        const aridity = clamp01(baseDry * tempDryBoost * lithDryBoost);
        const layerHint = clamp01(LITHOLOGY_SPECS[m.lithology].bedrockLayerIndex / 4);

        const o = ((zStart + iz) * atlasW + (xStart + ix)) * 4;
        dst[o] = Math.round(clamp01(warmth) * 255);
        dst[o + 1] = Math.round(clamp01(lum) * 255);
        dst[o + 2] = Math.round(aridity * 255);
        dst[o + 3] = Math.round(layerHint * 255);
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
    const textures = (this.terrainTex ? 1 : 0) + (this.hydroTex ? 1 : 0) + (this.biomeSurfaceTex ? 1 : 0);
    return { buffers: 0, textures };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.terrainTex?.dispose();
    this.hydroTex?.dispose();
    this.biomeSurfaceTex?.dispose();
    this.residentMap.clear();
    this.pendingQueue.length = 0;
    this.pendingSet.clear();
    this.hydroCache.clear();
  }
}
