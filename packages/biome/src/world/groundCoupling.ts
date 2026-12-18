// Layer 3 continuous ground coupling: WebGPU grass window adapters + re-exported pure baker.

import * as THREE from "three/webgpu";
import { float, max, mix, mul, normalize, smoothstep, sub, texture, uniform, vec2, vec3, add } from "three/tsl";
import { type HeightSource, type MapSource } from "webgpu-grass";
import { clamp01, lerp } from "./noise.ts";
import { LAYER3_TILE_M, type WorldEnvSampler } from "./standSolver.ts";
import {
  LAYER3_GRASS_CELL_M,
  LAYER3_GRASS_RES,
  type Layer3GroundCouplingTile,
} from "./groundCouplingBake.ts";

export {
  LAYER3_CANOPY_CELL_M,
  LAYER3_CANOPY_RES,
  LAYER3_GRASS_CELL_M,
  LAYER3_GRASS_RES,
  type Layer3GroundCouplingTile,
  bakeLayer3GroundCoupling,
} from "./groundCouplingBake.ts";

export interface EndlessGrassWindowSources {
  readonly heightSource: HeightSource;
  readonly mapSource: MapSource;
  /** Shift floating-origin uniforms without re-baking texels when only origin steps. */
  recenterOrigin(originWorldX: number, originWorldZ: number): void;
  /** Begin a row-sliced background grass window rebuild anchored at `(centerWorldX, centerWorldZ)`. */
  beginWindow(centerWorldX: number, centerWorldZ: number): void;
  /** Advance a started window rebuild by up to `maxRows`; returns `true` when complete & uploaded. */
  stepWindow(
    maxRows: number,
    originWorldX: number,
    originWorldZ: number,
    sampler: WorldEnvSampler,
    tileProvider: (tx: number, tz: number) => Layer3GroundCouplingTile,
  ): boolean;
  /** Synchronously upload active local terrain & grass window (`sideM` centered at current camera). */
  updateWindow(
    centerWorldX: number,
    centerWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    sampler: WorldEnvSampler,
    tileProvider: (tx: number, tz: number) => Layer3GroundCouplingTile,
  ): void;
  dispose(): void;
}

/**
 * Create paired floating-origin-compatible `HeightSource` & `MapSource` adapters for `webgpu-grass`
 * driven smoothly by Layer 1 heights + Layer 3 continuous `density` and `vigor` textures.
 */
export function createEndlessGrassSources(windowSideM = 384, gridRes = 192): EndlessGrassWindowSources {
  const heightData = new Float32Array(gridRes * gridRes * 4);
  for (let i = 0; i < gridRes * gridRes; i++) {
    heightData[i * 4 + 2] = 1; // default up normal Y
  }
  const stagingHeightData = new Float32Array(gridRes * gridRes * 4);
  const heightTex = new THREE.DataTexture(heightData, gridRes, gridRes, THREE.RGBAFormat, THREE.FloatType);
  heightTex.minFilter = THREE.LinearFilter;
  heightTex.magFilter = THREE.LinearFilter;
  heightTex.wrapS = THREE.ClampToEdgeWrapping;
  heightTex.wrapT = THREE.ClampToEdgeWrapping;
  heightTex.generateMipmaps = false;

  const mapData = new Uint8Array(gridRes * gridRes * 4);
  const stagingMapData = new Uint8Array(gridRes * gridRes * 4);
  const mapTex = new THREE.DataTexture(mapData, gridRes, gridRes, THREE.RGBAFormat, THREE.UnsignedByteType);
  mapTex.minFilter = THREE.NearestFilter;
  mapTex.magFilter = THREE.NearestFilter;
  mapTex.wrapS = THREE.ClampToEdgeWrapping;
  mapTex.wrapT = THREE.ClampToEdgeWrapping;
  mapTex.generateMipmaps = false;

  const uOriginX = uniform(-windowSideM * 0.5);
  const uOriginZ = uniform(-windowSideM * 0.5);
  const uInvSide = uniform(1 / windowSideM);

  const cellSize = windowSideM / (gridRes - 1);
  let lastWorldX0 = -windowSideM * 0.5;
  let lastWorldZ0 = -windowSideM * 0.5;
  let lastLocalX0 = -windowSideM * 0.5;
  let lastLocalZ0 = -windowSideM * 0.5;

  let pendingWorldX0 = 0;
  let pendingWorldZ0 = 0;
  let pendingRow = gridRes; // idle when >= gridRes

  const fillRow = (
    j: number,
    worldX0: number,
    worldZ0: number,
    dstH: Float32Array,
    dstM: Uint8Array,
    sampler: WorldEnvSampler,
    tileProvider: (tx: number, tz: number) => Layer3GroundCouplingTile,
  ): void => {
    const wz = worldZ0 + j * cellSize;
    const l3tz = Math.floor(wz / LAYER3_TILE_M);
    const gz = Math.max(0, Math.min(LAYER3_GRASS_RES - 1, Math.floor((wz - l3tz * LAYER3_TILE_M) / LAYER3_GRASS_CELL_M)));
    for (let i = 0; i < gridRes; i++) {
      const wx = worldX0 + i * cellSize;
      const k4 = (j * gridRes + i) * 4;
      const l1 = sampler.sampleLayer1(wx, wz);
      if (l1) {
        dstH[k4] = l1.height;
        dstH[k4 + 1] = l1.normalX;
        dstH[k4 + 2] = l1.normalY;
        dstH[k4 + 3] = l1.normalZ;
      } else {
        dstH[k4] = 0;
        dstH[k4 + 1] = 0;
        dstH[k4 + 2] = 1;
        dstH[k4 + 3] = 0;
      }
      const l3tx = Math.floor(wx / LAYER3_TILE_M);
      const gx = Math.max(0, Math.min(LAYER3_GRASS_RES - 1, Math.floor((wx - l3tx * LAYER3_TILE_M) / LAYER3_GRASS_CELL_M)));
      const gTile = tileProvider(l3tx, l3tz);
      const gk4 = (gz * LAYER3_GRASS_RES + gx) * 4;
      dstM[k4] = gTile.grassRgba8[gk4];
      dstM[k4 + 1] = gTile.grassRgba8[gk4 + 1];
      dstM[k4 + 2] = gTile.grassRgba8[gk4 + 2];
      dstM[k4 + 3] = gTile.grassRgba8[gk4 + 3];
    }
  };

  const sampleHeightAtCpu = (lx: number, lz: number): number => {
    const fx = clamp01((lx - lastLocalX0) / windowSideM) * (gridRes - 1);
    const fz = clamp01((lz - lastLocalZ0) / windowSideM) * (gridRes - 1);
    const ix = Math.min(gridRes - 2, Math.floor(fx));
    const iz = Math.min(gridRes - 2, Math.floor(fz));
    const tx = fx - ix;
    const tz = fz - iz;
    const k00 = (iz * gridRes + ix) * 4;
    const k10 = k00 + 4;
    const k01 = k00 + gridRes * 4;
    const k11 = k01 + 4;
    return lerp(lerp(heightData[k00], heightData[k10], tx), lerp(heightData[k01], heightData[k11], tx), tz);
  };

  const heightSource: HeightSource = {
    sample(xz) {
      const uv = vec2(
        mul(sub(xz.x, uOriginX), uInvSide),
        mul(sub(xz.y, uOriginZ), uInvSide),
      );
      const texel = texture(heightTex, uv);
      const nrm = normalize(vec3(texel.g, max(float(0.05), texel.b), texel.a));
      return {
        height: texel.r,
        normal: nrm,
      };
    },
    heightAt: sampleHeightAtCpu,
    dispose() {
      heightTex.dispose();
    },
  };

  const mapSource: MapSource = {
    sample(xz) {
      const uv = vec2(
        mul(sub(xz.x, uOriginX), uInvSide),
        mul(sub(xz.y, uOriginZ), uInvSide),
      );
      const s = texture(mapTex, uv);
      const sp = mul(s.r, float(255)).round();
      const nb = mul(s.g, float(255)).round();
      const density = smoothstep(float(0.02), float(0.95), s.b);
      const vigor = s.a;
      const edge = add(float(0.4), mul(mix(float(0), float(4), s.b), float(1)));
      return {
        species: sp,
        neighbour: nb,
        edge,
        density,
        vigor,
      };
    },
    edgeReach: 4,
    dispose() {
      mapTex.dispose();
    },
  };

  return {
    heightSource,
    mapSource,
    recenterOrigin(originWorldX, originWorldZ) {
      lastLocalX0 = lastWorldX0 - originWorldX;
      lastLocalZ0 = lastWorldZ0 - originWorldZ;
      uOriginX.value = lastLocalX0;
      uOriginZ.value = lastLocalZ0;
    },
    beginWindow(centerWorldX, centerWorldZ) {
      pendingWorldX0 = centerWorldX - windowSideM * 0.5;
      pendingWorldZ0 = centerWorldZ - windowSideM * 0.5;
      pendingRow = 0;
    },
    stepWindow(maxRows, originWorldX, originWorldZ, sampler, tileProvider) {
      if (pendingRow >= gridRes) return false;
      const endRow = Math.min(gridRes, pendingRow + Math.max(1, maxRows));
      for (let j = pendingRow; j < endRow; j++) {
        fillRow(j, pendingWorldX0, pendingWorldZ0, stagingHeightData, stagingMapData, sampler, tileProvider);
      }
      pendingRow = endRow;
      if (pendingRow < gridRes) return false;

      heightData.set(stagingHeightData);
      mapData.set(stagingMapData);
      lastWorldX0 = pendingWorldX0;
      lastWorldZ0 = pendingWorldZ0;
      lastLocalX0 = lastWorldX0 - originWorldX;
      lastLocalZ0 = lastWorldZ0 - originWorldZ;
      uOriginX.value = lastLocalX0;
      uOriginZ.value = lastLocalZ0;
      heightTex.needsUpdate = true;
      mapTex.needsUpdate = true;
      return true;
    },
    updateWindow(centerWorldX, centerWorldZ, originWorldX, originWorldZ, sampler, tileProvider) {
      pendingRow = gridRes;
      lastWorldX0 = centerWorldX - windowSideM * 0.5;
      lastWorldZ0 = centerWorldZ - windowSideM * 0.5;
      lastLocalX0 = lastWorldX0 - originWorldX;
      lastLocalZ0 = lastWorldZ0 - originWorldZ;
      uOriginX.value = lastLocalX0;
      uOriginZ.value = lastLocalZ0;

      for (let j = 0; j < gridRes; j++) {
        fillRow(j, lastWorldX0, lastWorldZ0, heightData, mapData, sampler, tileProvider);
      }
      heightTex.needsUpdate = true;
      mapTex.needsUpdate = true;
    },
    dispose() {
      heightTex.dispose();
      mapTex.dispose();
    },
  };
}
