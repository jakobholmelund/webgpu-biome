// Procedural landscape & biome scattering (CPU and WebGPU compute) producing
// packed `TREE_STRIDE` arrays ready for `createTrees`.

import * as THREE from "three/webgpu";
import { Fn, If, atomicAdd, atomicStore, clamp, float, floor, instanceIndex, int, ivec2, max, min, mix, storage, textureLoad, uint, uniform, vec2 } from "three/tsl";
import { type TreeSpecies } from "./species.ts";
import { TREE_STRIDE, hash01 } from "./variants.ts";

export interface ScatterBiome {
  /** Species row index into `species`. */
  species: number;
  /** Relative selection weight when multiple biomes overlap. */
  weight: number;
  minElevation?: number;
  maxElevation?: number;
  /** Maximum terrain slope in degrees where this species grows. */
  maxSlopeDeg?: number;
  /** Moisture range in `[0, 1]`. */
  moistureRange?: [number, number];
  /** Optional random height/crown scale multiplier `[min, max]`. */
  scaleRange?: [number, number];
}

export interface ScatterOptions {
  x0: number;
  z0: number;
  width: number;
  depth: number;
  /** Nominal spacing between candidate grid cells (m). */
  spacing: number;
  seed?: number;
  /** Jitter within each cell, 0..1 (default 0.85). */
  jitter?: number;
  /** Cap on total emitted trees. */
  maxTrees?: number;
  biomes: readonly ScatterBiome[];
  heightAt?: (x: number, z: number) => number;
  moistureAt?: (x: number, z: number) => number;
  allowAt?: (x: number, z: number) => boolean;
  species: readonly TreeSpecies[];
}

/**
 * Deterministic jittered-grid biome scatterer. Emits a tight `Float32Array` with
 * `TREE_STRIDE` floats per tree ready to pass into `createTrees({ trees, species })`.
 */
export function scatterTrees(options: ScatterOptions): Float32Array {
  const spacing = Math.max(0.5, options.spacing);
  const jitter = Math.min(1, Math.max(0, options.jitter ?? 0.85));
  const seed = options.seed ?? 1337;
  const cols = Math.max(1, Math.floor(options.width / spacing));
  const rows = Math.max(1, Math.floor(options.depth / spacing));
  const cap = options.maxTrees ?? cols * rows;
  const heightAt = options.heightAt ?? (() => 0);
  const moistureAt = options.moistureAt ?? (() => 0.5);
  const eps = Math.min(1, spacing * 0.25);

  const raw: number[] = [];
  let emitted = 0;

  for (let r = 0; r < rows && emitted < cap; r++) {
    for (let c = 0; c < cols && emitted < cap; c++) {
      const cellId = r * cols + c;
      const jx = (hash01(cellId, seed + 11) - 0.5) * jitter;
      const jz = (hash01(cellId, seed + 23) - 0.5) * jitter;
      const x = options.x0 + (c + 0.5 + jx) * spacing;
      const z = options.z0 + (r + 0.5 + jz) * spacing;
      if (options.allowAt && !options.allowAt(x, z)) continue;

      const y = heightAt(x, z);
      const dhx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
      const dhz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
      const slopeDeg = (Math.atan(Math.hypot(dhx, dhz)) * 180) / Math.PI;
      const moisture = moistureAt(x, z);

      let totalWeight = 0;
      const eligible: { b: ScatterBiome; w: number }[] = [];
      for (const b of options.biomes) {
        if (b.weight <= 0 || b.species < 0 || b.species >= options.species.length) continue;
        if (b.minElevation !== undefined && y < b.minElevation) continue;
        if (b.maxElevation !== undefined && y > b.maxElevation) continue;
        if (b.maxSlopeDeg !== undefined && slopeDeg > b.maxSlopeDeg) continue;
        if (b.moistureRange && (moisture < b.moistureRange[0] || moisture > b.moistureRange[1])) continue;
        totalWeight += b.weight;
        eligible.push({ b, w: b.weight });
      }
      if (totalWeight <= 0) continue;

      let pick = hash01(cellId, seed + 37) * totalWeight;
      let chosen = eligible[eligible.length - 1].b;
      for (const e of eligible) {
        pick -= e.w;
        if (pick <= 0) {
          chosen = e.b;
          break;
        }
      }

      const sp = options.species[chosen.species];
      const sr = chosen.scaleRange;
      const scale = sr ? sr[0] + hash01(cellId, seed + 53) * (sr[1] - sr[0]) : NaN;
      const yaw = hash01(cellId, seed + 71) * Math.PI * 2;
      const treeSeed = Math.floor(hash01(cellId, seed + 97) * 1_000_000);

      raw.push(
        x,
        y,
        z,
        chosen.species,
        Number.isFinite(scale) ? sp.height * scale : NaN,
        Number.isFinite(scale) ? sp.crownRadius * scale : NaN,
        Number.isFinite(scale) ? sp.crownBase * scale : NaN,
        Number.isFinite(scale) ? sp.trunkRadius * scale : NaN,
        yaw,
        treeSeed,
      );
      emitted++;
    }
  }

  return Float32Array.from(raw);
}

export interface GpuScatterOptions {
  x0: number;
  z0: number;
  width: number;
  depth: number;
  spacing: number;
  maxTrees: number;
  /** Texture storing elevation in `.r` (metres) and moisture `[0..1]` in `.g`. */
  terrainTex: THREE.DataTexture;
  minElevation?: number;
  maxElevation?: number;
  maxSlopeCos?: number;
  speciesCount: number;
  seed?: number;
}

export interface GpuScatter {
  readonly packedAttr: THREE.StorageBufferAttribute;
  readonly countAttr: THREE.StorageBufferAttribute;
  /** Dispatch compute scatter and return `{ count, packed }` read back on CPU. */
  run(renderer: THREE.WebGPURenderer): Promise<{ count: number; packed: Float32Array }>;
  dispose(): void;
}

/**
 * WebGPU compute scatterer sampling a terrain height/moisture texture in parallel,
 * filtering by elevation and slope, and compacting `TREE_STRIDE` instances via `atomicAdd`.
 */
export function createGpuScatter(options: GpuScatterOptions): GpuScatter {
  const spacing = Math.max(0.5, options.spacing);
  const cols = Math.max(1, Math.floor(options.width / spacing));
  const rows = Math.max(1, Math.floor(options.depth / spacing));
  const cells = cols * rows;
  const maxTrees = Math.max(1, options.maxTrees);
  const seed = options.seed ?? 42;

  const packedAttr = new THREE.StorageBufferAttribute(new Float32Array(maxTrees * TREE_STRIDE), 1);
  const countAttr = new THREE.StorageBufferAttribute(new Uint32Array(1), 1);
  const packedW = storage(packedAttr, "float", maxTrees * TREE_STRIDE);
  const countAtomic = storage(countAttr, "uint", 1).toAtomic();

  const uArea = uniform(new THREE.Vector4(options.x0, options.z0, options.width, options.depth));
  const uRules = uniform(new THREE.Vector4(
    options.minElevation ?? -1e6,
    options.maxElevation ?? 1e6,
    options.maxSlopeCos ?? 0.65,
    Math.max(1, options.speciesCount),
  ));

  const texW = Math.max(1, options.terrainTex.image?.width ?? 64);
  const texH = Math.max(1, options.terrainTex.image?.height ?? 64);

  const hashNode = (n: THREE.Node<"uint">, s: number) => {
    const h0 = n.bitXor(uint(s)).mul(uint(0x9e3779b1));
    const h1 = h0.bitXor(h0.shiftRight(uint(16))).mul(uint(0x7feb352d));
    const h2 = h1.bitXor(h1.shiftRight(uint(15))).mul(uint(0x846ca68b));
    return float(h2.bitXor(h2.shiftRight(uint(16))).bitAnd(uint(0xffff))).div(65536);
  };

  // Manual bilinear textureLoad avoids requiring optional `float32-filterable` on rgba32float terrain textures.
  const sampleTerrain = (uvCoord: THREE.Node<"vec2">) => {
    const fx = clamp(uvCoord.x, 0, 1).mul(texW - 1);
    const fy = clamp(uvCoord.y, 0, 1).mul(texH - 1);
    const x0 = int(floor(fx));
    const y0 = int(floor(fy));
    const x1 = int(min(floor(fx).add(1), float(texW - 1)));
    const y1 = int(min(floor(fy).add(1), float(texH - 1)));
    const tx = fx.fract();
    const ty = fy.fract();
    const s00 = textureLoad(options.terrainTex, ivec2(x0, y0), int(0)).rg;
    const s10 = textureLoad(options.terrainTex, ivec2(x1, y0), int(0)).rg;
    const s01 = textureLoad(options.terrainTex, ivec2(x0, y1), int(0)).rg;
    const s11 = textureLoad(options.terrainTex, ivec2(x1, y1), int(0)).rg;
    return mix(mix(s00, s10, tx), mix(s01, s11, tx), ty);
  };

  const clearPass = Fn(() => {
    If(instanceIndex.equal(uint(0)), () => {
      atomicStore(countAtomic.element(uint(0)), uint(0));
    });
  })().compute(1);

  const scatterPass = Fn(() => {
    const id = instanceIndex;
    If(id.lessThan(uint(cells)), () => {
      const r = id.div(uint(cols));
      const c = id.sub(r.mul(uint(cols)));
      const jx = hashNode(id, seed + 11).sub(0.5).mul(0.85);
      const jz = hashNode(id, seed + 23).sub(0.5).mul(0.85);
      const x = uArea.x.add(float(c).add(0.5).add(jx).mul(spacing));
      const z = uArea.y.add(float(r).add(0.5).add(jz).mul(spacing));
      const uv = clamp(vec2(x.sub(uArea.x).div(uArea.z), z.sub(uArea.y).div(uArea.w)), 0.002, 0.998);
      const sample = sampleTerrain(uv);
      const elev = sample.r;
      const du = float(1 / Math.max(texW - 1, 1));
      const dv = float(1 / Math.max(texH - 1, 1));
      const hx = sampleTerrain(uv.add(vec2(du, 0))).r.sub(elev).div(max(uArea.z.mul(du), float(0.1)));
      const hz = sampleTerrain(uv.add(vec2(0, dv))).r.sub(elev).div(max(uArea.w.mul(dv), float(0.1)));
      const slopeCos = float(1).div(hx.mul(hx).add(hz.mul(hz)).add(1).sqrt());
      const ok = elev.greaterThanEqual(uRules.x).and(elev.lessThanEqual(uRules.y)).and(slopeCos.greaterThanEqual(uRules.z));
      If(ok, () => {
        const slot = atomicAdd(countAtomic.element(uint(0)), uint(1));
        If(slot.lessThan(uint(maxTrees)), () => {
          const base = slot.mul(uint(TREE_STRIDE));
          const sp = floor(hashNode(id, seed + 37).mul(uRules.w.sub(0.001)));
          const yaw = hashNode(id, seed + 71).mul(Math.PI * 2);
          const tSeed = floor(hashNode(id, seed + 97).mul(1_000_000));
          // Negative sentinels in size slots are converted to NaN on readback (avoids WGSL compile-time 0/0).
          const unset = float(-1);
          packedW.element(base).assign(x);
          packedW.element(base.add(1)).assign(elev);
          packedW.element(base.add(2)).assign(z);
          packedW.element(base.add(3)).assign(sp);
          packedW.element(base.add(4)).assign(unset);
          packedW.element(base.add(5)).assign(unset);
          packedW.element(base.add(6)).assign(unset);
          packedW.element(base.add(7)).assign(unset);
          packedW.element(base.add(8)).assign(yaw);
          packedW.element(base.add(9)).assign(tSeed);
        });
      });
    });
  })().compute(cells);

  return {
    packedAttr,
    countAttr,
    async run(renderer) {
      await renderer.compute([clearPass, scatterPass]);
      const countBuf = new Uint32Array(await renderer.getArrayBufferAsync(countAttr));
      const count = Math.min(maxTrees, countBuf[0] ?? 0);
      const packedAll = new Float32Array(await renderer.getArrayBufferAsync(packedAttr));
      const packed = packedAll.slice(0, count * TREE_STRIDE);
      for (let i = 0; i < count; i++) {
        const o = i * TREE_STRIDE;
        for (let k = 4; k <= 7; k++) if (packed[o + k] <= 0) packed[o + k] = NaN;
      }
      return { count, packed };
    },
    dispose() {
      clearPass.dispose();
      scatterPass.dispose();
      packedAttr.dispose();
      countAttr.dispose();
    },
  };
}
