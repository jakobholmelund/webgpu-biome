// Phase 4: 4-Ring Camera-Snapped Terrain Clipmap (0 -> 7.8 km inside 16 km toroidal Layer 1 atlas),
// Johansen Fast Local Dendritic Erosion Filter, and Ring 2-3 Procedural Far Canopy Carpet.

import * as THREE from "three/webgpu";
import {
  abs,
  add,
  attribute,
  cameraPosition,
  clamp,
  cos,
  div,
  dot,
  exp,
  float,
  fract,
  int,
  length,
  log2,
  max,
  mix,
  mul,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  round,
  sin,
  smoothstep,
  sub,
  texture,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { ROCK_STRIDE, acquireRockScanArrays, makePlaceholderRockArrays } from "webgpu-rocks";
import { TREE_STRIDE } from "webgpu-trees";
import { WOODLAND_FLOOR_LAYER, acquireBiomeFloorScans, makePlaceholderBiomeFloorScans } from "../floor-scans.ts";
import { makeSharedNoiseTexture } from "../ground.ts";
import { LAYER1_CELL_M, type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { sampleMacroField } from "./macro.ts";
import { fbm2, smoothstep as cpuSmoothstep } from "./noise.ts";
import { LAYER2_TEX_RES, LAYER2_TILE_M, type Layer2StandTile, solveLayer2Stands, type WorldEnvSampler } from "./standSolver.ts";
import { type WorldWorkerClient } from "./worldWorkerClient.ts";
import { LruTileCache, tileKey } from "./scheduler.ts";
import { type Layer1TileAtlas, toroidalSlotCoord } from "./tileAtlas.ts";
import { sampleSkyViewLutTsl } from "./volumetricSky.ts";
import { type EndlessVsmShadows } from "./vsmWorldShadows.ts";

export interface ClipmapRingSpec {
  id: number;
  innerHalfM: number;
  outerHalfM: number;
  stepM: number;
  snapM: number;
  skirtDropM: number;
}

export const CLIPMAP_RING_SPECS: readonly ClipmapRingSpec[] = [
  { id: 0, innerHalfM: 0, outerHalfM: 96, stepM: 1, snapM: 1, skirtDropM: 24.0 },
  { id: 1, innerHalfM: 96, outerHalfM: 448, stepM: 8, snapM: 8, skirtDropM: 40.0 },
  { id: 2, innerHalfM: 448, outerHalfM: 1856, stepM: 32, snapM: 32, skirtDropM: 64.0 },
  { id: 3, innerHalfM: 1856, outerHalfM: 7680, stepM: 192, snapM: 192, skirtDropM: 96.0 },
];

/**
 * Analytic multi-octave downslope-aligned dendritic gully & strata micro-erosion offset
 * (adapted from Rune Skovbo Johansen's Fast Erosion Filter).
 */
export function evalJohansenFastErosionCpu(
  wx: number,
  wz: number,
  dhdx: number,
  dhdz: number,
  soilDepth: number,
  elevM: number,
): number {
  const slopeMag = Math.hypot(dhdx, dhdz);
  if (slopeMag < 0.04 || elevM < 0.5) return 0;

  const invS = 1 / Math.max(0.05, slopeMag);
  const perpX = -dhdz * invS;
  const perpZ = dhdx * invS;
  const acrossSlope = wx * perpX + wz * perpZ;
  const downSlope = wx * (dhdx * invS) + wz * (dhdz * invS);

  // Dendritic branching rills on intermediate slopes
  const rill1 = Math.sin(acrossSlope * 0.42 + fbm2(wx * 0.06, wz * 0.06, 1301, 2) * 3.1);
  const rill2 = Math.sin(acrossSlope * 1.05 + downSlope * 0.22 + fbm2(wx * 0.14, wz * 0.14, 1307, 2) * 2.4);
  const gully = -(0.5 - 0.5 * rill1) * 0.28 - (0.5 - 0.5 * rill2) * 0.14;

  // Exposed bedrock fracture ledges where soil is stripped thin (< 0.18 m)
  const rockMask = 1 - cpuSmoothstep(0.05, 0.22, soilDepth);
  const slopeWindow = cpuSmoothstep(0.08, 0.28, slopeMag) * (1 - cpuSmoothstep(0.85, 1.6, slopeMag));
  const strataLedge = Math.tanh(Math.sin(elevM * 1.45 + downSlope * 0.18) * 2.4) * 0.22 * rockMask;

  return gully * slopeWindow * (0.4 + 0.6 * (1 - rockMask * 0.4)) + strataLedge;
}

export interface ClipmapRingGeometryData {
  spec: ClipmapRingSpec;
  geometry: THREE.BufferGeometry;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Build a crack-free camera-snapped clipmap ring (solid square for Ring 0, hollow square annulus for Rings 1-3)
 * with tiny downward edge skirts along outer borders to eliminate sub-pixel T-junction cracks.
 */
export function buildClipmapRingGeometry(spec: ClipmapRingSpec): ClipmapRingGeometryData {
  const { innerHalfM, outerHalfM, stepM, skirtDropM } = spec;
  const cellsPerHalf = Math.round(outerHalfM / stepM);
  const nPerSide = cellsPerHalf * 2 + 1;
  const innerCellsRaw = Math.round(innerHalfM / stepM);
  // Overlap outer rings inward by 1 grid cell (>= snapM/2) so differing snap alignments never open a horizontal gap.
  const innerCells = innerCellsRaw > 0 ? Math.max(1, innerCellsRaw - 1) : 0;
  const minInner = cellsPerHalf - innerCells;
  const maxInner = cellsPerHalf + innerCells;

  const positions: number[] = [];
  const uvs: number[] = [];
  const skirts: number[] = [];
  const vertIndex = new Int32Array(nPerSide * nPerSide).fill(-1);

  for (let gz = 0; gz < nPerSide; gz++) {
    const lz = (gz - cellsPerHalf) * stepM;
    for (let gx = 0; gx < nPerSide; gx++) {
      const lx = (gx - cellsPerHalf) * stepM;
      // Leave strict interior open in outer rings, keeping perimeter boundary vertices shared.
      if (innerCells > 0 && gx > minInner && gx < maxInner && gz > minInner && gz < maxInner) {
        continue;
      }
      const isInnerRim = innerCells > 0 && (gx === minInner || gx === maxInner || gz === minInner || gz === maxInner);
      const vid = positions.length / 3;
      vertIndex[gz * nPerSide + gx] = vid;
      positions.push(lx, 0, lz);
      uvs.push(gx / (nPerSide - 1), gz / (nPerSide - 1));
      skirts.push(isInnerRim ? -0.35 : 0);
    }
  }

  const indices: number[] = [];
  for (let gz = 0; gz < nPerSide - 1; gz++) {
    for (let gx = 0; gx < nPerSide - 1; gx++) {
      if (innerCells > 0 && gx >= minInner && gx < maxInner && gz >= minInner && gz < maxInner) {
        continue;
      }
      const a = vertIndex[gz * nPerSide + gx];
      const b = vertIndex[gz * nPerSide + gx + 1];
      const c = vertIndex[(gz + 1) * nPerSide + gx];
      const d = vertIndex[(gz + 1) * nPerSide + gx + 1];
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Add true vertical (zero-width) downward skirts along outer & inner borders so ring seams
  // never bend interior triangles downward or reveal sky cracks across steep cliffs/canyons.
  const addSkirtRun = (coords: readonly [number, number][], dropM: number, flipWinding: boolean) => {
    const droppedIds: number[] = [];
    for (const [gx, gz] of coords) {
      const topId = vertIndex[gz * nPerSide + gx];
      if (topId < 0) {
        droppedIds.push(-1);
        continue;
      }
      const lx = (gx - cellsPerHalf) * stepM;
      const lz = (gz - cellsPerHalf) * stepM;
      const botId = positions.length / 3;
      positions.push(lx, 0, lz);
      uvs.push(gx / (nPerSide - 1), gz / (nPerSide - 1));
      skirts.push(-dropM);
      droppedIds.push(botId);
    }
    for (let i = 0; i < coords.length - 1; i++) {
      const [gx0, gz0] = coords[i];
      const [gx1, gz1] = coords[i + 1];
      const t0 = vertIndex[gz0 * nPerSide + gx0];
      const t1 = vertIndex[gz1 * nPerSide + gx1];
      const b0 = droppedIds[i];
      const b1 = droppedIds[i + 1];
      if (t0 < 0 || t1 < 0 || b0 < 0 || b1 < 0) continue;
      if (flipWinding) {
        indices.push(t0, t1, b0, t1, b1, b0);
      } else {
        indices.push(t0, b0, t1, t1, b0, b1);
      }
    }
  };

  if (skirtDropM > 0) {
    const nLast = nPerSide - 1;
    const outerN: [number, number][] = [];
    const outerS: [number, number][] = [];
    const outerW: [number, number][] = [];
    const outerE: [number, number][] = [];
    for (let i = 0; i < nPerSide; i++) {
      outerN.push([i, 0]);
      outerS.push([i, nLast]);
      outerW.push([0, i]);
      outerE.push([nLast, i]);
    }
    addSkirtRun(outerN, skirtDropM, false);
    addSkirtRun(outerS, skirtDropM, true);
    addSkirtRun(outerW, skirtDropM, true);
    addSkirtRun(outerE, skirtDropM, false);

    if (innerCells > 0) {
      const innerN: [number, number][] = [];
      const innerS: [number, number][] = [];
      const innerW: [number, number][] = [];
      const innerE: [number, number][] = [];
      for (let i = minInner; i <= maxInner; i++) {
        innerN.push([i, minInner]);
        innerS.push([i, maxInner]);
        innerW.push([minInner, i]);
        innerE.push([maxInner, i]);
      }
      addSkirtRun(innerN, skirtDropM, true);
      addSkirtRun(innerS, skirtDropM, false);
      addSkirtRun(innerW, skirtDropM, false);
      addSkirtRun(innerE, skirtDropM, true);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(Float32Array.from(uvs), 2));
  geo.setAttribute("aSkirt", new THREE.BufferAttribute(Float32Array.from(skirts), 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    spec,
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

export interface TerrainClipmapEnv {
  sunDir: readonly [number, number, number];
  sunTint: readonly [number, number, number];
  shadeTint: readonly [number, number, number];
  horizonTint?: readonly [number, number, number];
  snowLineTempC?: number;
  autumnBoost?: number;
  valleyMistStrength?: number;
  wetness?: number;
  bsmRight?: readonly [number, number, number];
  bsmUp?: readonly [number, number, number];
  bsmHalfExtentU?: number;
  bsmHalfExtentV?: number;
  bsmCloudMid?: number;
}

export const FAR_CANOPY_SLOTS_PER_SIDE = 16; // 16 x 512 m = 8,192 m toroidal far-canopy carpet
export const FAR_CANOPY_TILE_PX = 32; // 32x32 @ 16 m texels -> 512x512 RGBA8 (~1 MiB VRAM)

export interface EndlessTerrainClipmap {
  readonly group: THREE.Group;
  readonly depthScene: THREE.Scene;
  readonly rings: readonly THREE.Mesh[];
  readonly farCanopyTex: THREE.DataTexture;
  readonly canopyShelterTex: THREE.DataTexture;
  readonly scansReady: Promise<boolean>;
  setBeerShadowTexture(tex: THREE.Texture | null): void;
  setAtlasTextures(terrainTex: THREE.Texture, hydroTex: THREE.Texture): void;
  setSkyViewTexture(tex: THREE.Texture | null): void;
  peekLayer2Tile(tx: number, tz: number): Layer2StandTile | null;
  getLayer2CommitVersion(): number;
  prewarmLayer2Around(camWorldX: number, camWorldZ: number, radiusTiles?: number): void;
  getLayer2Tile(tx: number, tz: number, sampler: WorldEnvSampler): Layer2StandTile;
  getCanopyBoundsLocal(originWorldX: number, originWorldZ: number): { x0: number; z0: number; width: number; depth: number };
  sampleCanopyShelterLocal(lx: number, lz: number, originWorldX: number, originWorldZ: number): number;
  updateLocalShadows(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    sunDir: readonly [number, number, number],
    treesPacked: Float32Array,
    treeCount: number,
    rocksPacked: Float32Array,
    rockCount: number,
    speciesIsConifer?: Uint8Array,
  ): void;
  update(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    sampler: WorldEnvSampler,
    env: TerrainClipmapEnv,
  ): void;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

const LOCAL_SHADOW_RES = 128;
const LOCAL_SHADOW_SPAN_M = 640; // 5 m texels covering +/- 320 m around camera

/**
 * Create the 4-ring GPU toroidal terrain clipmap + procedural Ring 2-3 canopy carpet +
 * triplanar PBR ground/rock scans + heightfield/VSM crown shadows.
 */
export function createEndlessTerrainClipmap(
  atlas: Layer1TileAtlas,
  opts: { scans?: boolean; noiseTex?: THREE.Texture; vsmShadows?: EndlessVsmShadows; workerClient?: WorldWorkerClient } = {},
): EndlessTerrainClipmap {
  const group = new THREE.Group();
  group.name = "endless-terrain-clipmap";
  const depthScene = new THREE.Scene();
  depthScene.name = "endless-terrain-depth-scene";
  const depthMaterials: THREE.MeshBasicNodeMaterial[] = [];

  const farPxPerSide = FAR_CANOPY_SLOTS_PER_SIDE * FAR_CANOPY_TILE_PX;
  const farSpanM = FAR_CANOPY_SLOTS_PER_SIDE * LAYER2_TILE_M;
  const farData = new Uint8Array(farPxPerSide * farPxPerSide * 4);
  const farCanopyTex = new THREE.DataTexture(farData, farPxPerSide, farPxPerSide, THREE.RGBAFormat, THREE.UnsignedByteType);
  farCanopyTex.minFilter = THREE.LinearFilter;
  farCanopyTex.magFilter = THREE.LinearFilter;
  farCanopyTex.wrapS = THREE.RepeatWrapping;
  farCanopyTex.wrapT = THREE.RepeatWrapping;
  farCanopyTex.generateMipmaps = false;
  farCanopyTex.needsUpdate = true;

  const placeholderBsm = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderBsm.needsUpdate = true;

  const placeholderSkyView = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderSkyView.minFilter = THREE.LinearFilter;
  placeholderSkyView.magFilter = THREE.LinearFilter;
  placeholderSkyView.wrapS = THREE.RepeatWrapping;
  placeholderSkyView.wrapT = THREE.ClampToEdgeWrapping;
  placeholderSkyView.generateMipmaps = false;
  placeholderSkyView.needsUpdate = true;

  const localShadowData = new Uint8Array(LOCAL_SHADOW_RES * LOCAL_SHADOW_RES * 4);
  for (let i = 0; i < LOCAL_SHADOW_RES * LOCAL_SHADOW_RES; i++) {
    const p = i * 4;
    localShadowData[p] = 0; // R = canopy shelter (for VSM_CANOPY_TRANSMIT_WGSL)
    localShadowData[p + 1] = 255; // G = contact AO
    localShadowData[p + 2] = 255; // B = fallback crown/rock sun
    localShadowData[p + 3] = 0; // A = conifer fraction (for VSM_CANOPY_TRANSMIT_WGSL)
  }
  let snapOriginXWorld = -LOCAL_SHADOW_SPAN_M * 0.5;
  let snapOriginZWorld = -LOCAL_SHADOW_SPAN_M * 0.5;
  const localShadowTex = new THREE.DataTexture(
    localShadowData,
    LOCAL_SHADOW_RES,
    LOCAL_SHADOW_RES,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  localShadowTex.minFilter = THREE.LinearFilter;
  localShadowTex.magFilter = THREE.LinearFilter;
  localShadowTex.wrapS = THREE.ClampToEdgeWrapping;
  localShadowTex.wrapT = THREE.ClampToEdgeWrapping;
  localShadowTex.generateMipmaps = false;
  localShadowTex.needsUpdate = true;

  const ownedNoise = !opts.noiseTex;
  const noiseTex = opts.noiseTex ?? makeSharedNoiseTexture(128);

  const rockPlaceholders = makePlaceholderRockArrays();
  const floorPlaceholders = makePlaceholderBiomeFloorScans();
  let activeRockAlbedo: THREE.DataArrayTexture = rockPlaceholders.albedo;
  let activeRockNormal: THREE.DataArrayTexture = rockPlaceholders.normal;
  let activeFloorAlbedo: THREE.DataArrayTexture = floorPlaceholders.albedo;
  let activeFloorNormal: THREE.DataArrayTexture = floorPlaceholders.normal;
  let rockPlaceholdersOwned = true;
  let floorPlaceholdersOwned = true;
  let rockScanLease: { release(): void } | null = null;
  let floorScanLease: { release(): void } | null = null;
  const uRockScanOn = uniform(0);
  const uFloorScanOn = uniform(0);
  const rockScanNodes: Array<{ node: ReturnType<typeof texture>; isNormal: boolean }> = [];
  const floorScanNodes: Array<{ node: ReturnType<typeof texture>; isNormal: boolean }> = [];

  let activeBsmTex: THREE.Texture = placeholderBsm;
  let activeSkyViewTex: THREE.Texture = placeholderSkyView;
  const uSkyViewOn = uniform(0);

  const terrainTex = atlas.terrainTex!;
  const hydroTex = atlas.hydroTex!;
  const biomeSurfaceTex = atlas.biomeSurfaceTex!;
  const atlasSpanM = atlas.worldSpanM;

  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uCamWorld = uniform(new THREE.Vector2(0, 0));
  const uLocalShadowOrigin = uniform(new THREE.Vector2(-LOCAL_SHADOW_SPAN_M * 0.5, -LOCAL_SHADOW_SPAN_M * 0.5));
  const uSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.18, 1.06, 0.88));
  const uShadeTint = uniform(new THREE.Vector3(0.48, 0.6, 0.82));
  const uHorizTint = uniform(new THREE.Vector3(0.55, 0.68, 0.88));
  const uBsmRight = uniform(new THREE.Vector3(1, 0, 0));
  const uBsmUp = uniform(new THREE.Vector3(0, 1, 0));
  const uBsmParams = uniform(new THREE.Vector4(22000, 22000, 3600, 0)); // halfU, halfV, cloudMid, enabled
  const uMist = uniform(0.45);
  const uRainWetness = uniform(0);
  const uInvAtlasSpan = uniform(1 / atlasSpanM);
  const uInvFarSpan = uniform(1 / farSpanM);
  const uAtlasTexelUv = uniform(LAYER1_CELL_M / atlasSpanM);
  const uAtlasSize = uniform(new THREE.Vector2(atlas.atlasPxPerSide, atlas.atlasPxPerSide));

  const cosRot = 0.8387;
  const sinRot = 0.5446;

  const ringMeshes: THREE.Mesh[] = [];
  const ringSnaps: Array<{ snapM: number; value: THREE.Vector2 }> = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const bsmTexNodes: THREE.TextureNode[] = [];
  const skyViewTexNodes: THREE.TextureNode[] = [];
  const terrainTexNodes: THREE.TextureNode[] = [];
  const hydroTexNodes: THREE.TextureNode[] = [];

  for (const spec of CLIPMAP_RING_SPECS) {
    const built = buildClipmapRingGeometry(spec);
    geometries.push(built.geometry);

    const ringOffsetVec = new THREE.Vector2(0, 0);
    const uRingOffset = uniform(ringOffsetVec);

    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.92,
      metalness: 0.0,
    });

    const ringXZ = add(positionLocal.xz, uRingOffset);
    const wx = add(ringXZ.x, uOrigin.x);
    const wz = add(ringXZ.y, uOrigin.y);
    const uvAtlas = vec2(mul(wx, uInvAtlasSpan), mul(wz, uInvAtlasSpan));
    const uvFar = vec2(mul(wx, uInvFarSpan), mul(wz, uInvFarSpan));

    const sampleTerrainBicubic = (uvNode: THREE.Node<"vec2">) => {
      const cubicW = (v: THREE.Node<"float">) => {
        const n = vec4(1, 2, 3, 4).sub(v).toConst();
        const s = n.mul(n).mul(n).toConst();
        const x = s.x;
        const y = s.y.sub(s.x.mul(4));
        const z = s.z.sub(s.y.mul(4)).add(s.x.mul(6));
        const w = float(6).sub(x).sub(y).sub(z);
        return vec4(x, y, z, w).div(6);
      };
      const st = uvNode.mul(uAtlasSize).sub(0.5);
      const f = fract(st);
      const base = st.sub(f);
      const xc = cubicW(f.x);
      const yc = cubicW(f.y);
      const c = vec4(base.x, base.x, base.y, base.y).add(vec4(-0.5, 1.5, -0.5, 1.5));
      const sum = vec4(xc.x.add(xc.y), xc.z.add(xc.w), yc.x.add(yc.y), yc.z.add(yc.w));
      const off = vec4(xc.y, xc.w, yc.y, yc.w).div(sum);
      const at = c.add(off).div(vec4(uAtlasSize.x, uAtlasSize.x, uAtlasSize.y, uAtlasSize.y));
      const nA = texture(terrainTex, vec2(at.x, at.z));
      const nB = texture(terrainTex, vec2(at.y, at.z));
      const nC = texture(terrainTex, vec2(at.x, at.w));
      const nD = texture(terrainTex, vec2(at.y, at.w));
      terrainTexNodes.push(nA, nB, nC, nD);
      const sx = sum.x.div(sum.x.add(sum.y));
      const sy = sum.z.div(sum.z.add(sum.w));
      return mix(mix(nD.level(float(0)), nC.level(float(0)), sx), mix(nB.level(float(0)), nA.level(float(0)), sx), sy);
    };

    const tSample = (() => {
      if (spec.id <= 1) return sampleTerrainBicubic(uvAtlas);
      const n = texture(terrainTex, uvAtlas);
      terrainTexNodes.push(n);
      return n.level(float(0));
    })();
    const fSample = texture(farCanopyTex, uvFar).level(float(0));

    const camDist = length(sub(vec2(wx, wz), uCamWorld));
    // Ring 2-3 procedural 3D forest canopy carpet extrusion (smooth low-frequency undulation avoids 192 m vertex aliasing)
    const canopyCarpetBlend = smoothstep(float(1550), float(2250), camDist);
    const waveA = sin(add(mul(wx, float(0.011)), mul(wz, float(0.008))));
    const waveB = sin(add(mul(wx, float(-0.007)), mul(wz, float(0.013))));
    const carpetRelief = add(float(0.76), mul(float(0.24), add(mul(waveA, float(0.6)), mul(waveB, float(0.4)))));
    const canopyExtrude = mul(mul(mul(fSample.r, float(10)), canopyCarpetBlend), carpetRelief);

    // Analytic Johansen local dendritic gully & strata micro-displacement on near rings
    const nearGullyFade = sub(float(1), smoothstep(float(160), float(420), camDist));
    const gullyWave = mul(
      sin(add(mul(wx, float(0.28)), mul(cos(mul(wz, float(0.11))), float(2.2)))),
      cos(mul(wz, float(0.25))),
    );
    const microDisp = mul(mul(gullyWave, float(0.18)), nearGullyFade);

    const skirtY = attribute("aSkirt", "float");

    // Combine base terrain + canopy carpet + Johansen micro-offset + edge skirt drop.
    const finalY = add(add(tSample.r, canopyExtrude), add(microDisp, add(skirtY, float(spec.id === 0 ? 0 : -0.05))));

    mat.positionNode = vec3(ringXZ.x, finalY, ringXZ.y);

    // Fragment shading: normal from finite differences + PBR scans + province mineral palettes + shadows + horizon mist
    const wFragX = add(positionWorld.x, uOrigin.x);
    const wFragZ = add(positionWorld.z, uOrigin.y);
    const fragXZ = vec2(wFragX, wFragZ);
    const fragUv = vec2(mul(wFragX, uInvAtlasSpan), mul(wFragZ, uInvAtlasSpan));
    const fragFarUv = vec2(mul(wFragX, uInvFarSpan), mul(wFragZ, uInvFarSpan));

    const cData = (() => {
      if (spec.id <= 2) return sampleTerrainBicubic(fragUv);
      const n = texture(terrainTex, fragUv);
      terrainTexNodes.push(n);
      return n.level(float(0));
    })();
    const hDataNode = texture(hydroTex, fragUv);
    hydroTexNodes.push(hDataNode);
    const hData = hDataNode.level(float(0));
    const bSurf = texture(biomeSurfaceTex, fragUv).level(float(0));
    const fcData = texture(farCanopyTex, fragFarUv).level(float(0));

    let hL: THREE.Node<"float">;
    let hR: THREE.Node<"float">;
    let hD: THREE.Node<"float">;
    let hU: THREE.Node<"float">;
    let gradSpanM: number;
    if (spec.id <= 2) {
      const qStepUv = mul(uAtlasTexelUv, float(spec.id === 0 ? 0.25 : spec.id === 1 ? 0.5 : 0.85));
      hL = sampleTerrainBicubic(sub(fragUv, vec2(qStepUv, float(0)))).r;
      hR = sampleTerrainBicubic(add(fragUv, vec2(qStepUv, float(0)))).r;
      hD = sampleTerrainBicubic(sub(fragUv, vec2(float(0), qStepUv))).r;
      hU = sampleTerrainBicubic(add(fragUv, vec2(float(0), qStepUv))).r;
      gradSpanM = LAYER1_CELL_M * (spec.id === 0 ? 0.5 : spec.id === 1 ? 1.0 : 1.7);
    } else {
      const wStepUv = mul(uAtlasTexelUv, float(1.15));
      const hLNode = texture(terrainTex, sub(fragUv, vec2(wStepUv, float(0))));
      const hRNode = texture(terrainTex, add(fragUv, vec2(wStepUv, float(0))));
      const hDNode = texture(terrainTex, sub(fragUv, vec2(float(0), wStepUv)));
      const hUNode = texture(terrainTex, add(fragUv, vec2(float(0), wStepUv)));
      terrainTexNodes.push(hLNode, hRNode, hDNode, hUNode);
      hL = hLNode.level(float(0)).r;
      hR = hRNode.level(float(0)).r;
      hD = hDNode.level(float(0)).r;
      hU = hUNode.level(float(0)).r;
      gradSpanM = LAYER1_CELL_M * 2.3;
    }
    const dhdx = divDiff(hR, hL, gradSpanM);
    const dhdz = divDiff(hU, hD, gradSpanM);
    const terrainNrm = normalize(vec3(dhdx.negate(), float(1), dhdz.negate()));

    const slope = sub(float(1), clamp(terrainNrm.y, float(0), float(1)));
    const fDist = length(sub(fragXZ, uCamWorld));
    const riverProx = sub(float(1), smoothstep(float(0.015), float(0.14), hData.g));
    const insol = hData.b;
    const soil = clamp(cData.g, float(0), float(2.5));
    const talus = clamp(cData.b, float(0), float(2.0));
    const elev = cData.r;

    // Seamless macro/micro noise modulation (breaks uniform clay color across mid-distance slopes)
    const nBroad = texture(noiseTex, mul(fragXZ, float(0.0085))).level(float(0));
    const nMid = texture(noiseTex, mul(fragXZ, float(0.052))).level(float(0));
    const nFine = texture(noiseTex, mul(fragXZ, float(0.24))).level(float(0));
    const macroPatch = add(mul(nBroad.r, float(0.6)), mul(nBroad.g, float(0.4)));
    const microPatch = add(mul(nMid.r, float(0.55)), mul(nMid.b, float(0.45)));
    const crevicePatch = add(mul(nFine.g, float(0.6)), mul(nFine.a, float(0.4)));
    const scanLod = clamp(log2(mul(max(fDist, float(1)), float(0.24))), float(0), float(5));

    // Continuous province mineral traits from `biomeSurfaceTex`
    const lithWarmth = bSurf.r;
    const lithLum = bSurf.g;
    const aridity = bSurf.b;
    const rockLayerNode = int(clamp(round(mul(bSurf.a, float(5))), float(0), float(4)));

    // Fixed-scale dual-octave domain-warped UVs for photographic PBR scans + steep triplanar cliff projection
    // (fixed spatial frequencies prevent radial concentric moire rings across mid-distance slopes)
    const rotFloorXZ = vec2(
      sub(mul(wFragX, float(cosRot)), mul(wFragZ, float(sinRot))),
      add(mul(wFragX, float(sinRot)), mul(wFragZ, float(cosRot))),
    );
    const floorUvNear = add(mul(rotFloorXZ, float(0.14)), mul(vec2(nBroad.b, nBroad.a), float(0.24)));
    const floorUvFar = add(mul(rotFloorXZ, float(0.026)), mul(vec2(nBroad.a, nBroad.b), float(0.32)));
    // Color-space triplanar blending between planar rock UVs and continuous vertical cliff UVs
    // (never mix incompatible UV coordinate spaces, which smears hundreds of barcode stripes across dunes)
    const rockPlanarNear = mul(fragXZ, float(0.11));
    const rockPlanarFar = mul(fragXZ, float(0.024));
    const cliffWallNear = vec2(mul(add(mul(wFragX, float(0.78)), mul(wFragZ, float(0.62))), float(0.095)), mul(elev, float(0.095)));
    const cliffWallFar = mul(cliffWallNear, float(0.24));
    const steepMix = smoothstep(float(0.24), float(0.58), slope);

    const floorAlbFarNode = texture(activeFloorAlbedo, floorUvFar);
    floorScanNodes.push({ node: floorAlbFarNode, isNormal: false });
    const floorAlbFar = floorAlbFarNode.depth(int(WOODLAND_FLOOR_LAYER)).level(scanLod);
    const floorNrmFarNode = texture(activeFloorNormal, floorUvFar);
    floorScanNodes.push({ node: floorNrmFarNode, isNormal: true });
    const floorNrmFar = floorNrmFarNode.depth(int(WOODLAND_FLOOR_LAYER)).level(scanLod);

    const rockAlbPlanarFarNode = texture(activeRockAlbedo, rockPlanarFar);
    rockScanNodes.push({ node: rockAlbPlanarFarNode, isNormal: false });
    const rockAlbPlanarFar = rockAlbPlanarFarNode.depth(rockLayerNode).level(scanLod);
    const rockNrmPlanarFarNode = texture(activeRockNormal, rockPlanarFar);
    rockScanNodes.push({ node: rockNrmPlanarFarNode, isNormal: true });
    const rockNrmPlanarFar = rockNrmPlanarFarNode.depth(rockLayerNode).level(scanLod);

    const rockAlbCliffFarNode = texture(activeRockAlbedo, cliffWallFar);
    rockScanNodes.push({ node: rockAlbCliffFarNode, isNormal: false });
    const rockAlbCliffFar = rockAlbCliffFarNode.depth(rockLayerNode).level(scanLod);
    const rockNrmCliffFarNode = texture(activeRockNormal, cliffWallFar);
    rockScanNodes.push({ node: rockNrmCliffFarNode, isNormal: true });
    const rockNrmCliffFar = rockNrmCliffFarNode.depth(rockLayerNode).level(scanLod);

    let floorAlbRaw: THREE.Node<"vec4"> = floorAlbFar;
    let floorNrmRaw: THREE.Node<"vec4"> = floorNrmFar;
    let rockAlbRaw = mix(rockAlbPlanarFar, rockAlbCliffFar, steepMix);
    let rockNrmRaw = mix(rockNrmPlanarFar, rockNrmCliffFar, steepMix);
    if (spec.id <= 1) {
      const octaveBlend = smoothstep(float(35), float(190), fDist);
      const floorAlbNearNode = texture(activeFloorAlbedo, floorUvNear);
      floorScanNodes.push({ node: floorAlbNearNode, isNormal: false });
      const floorAlbNear = floorAlbNearNode.depth(int(WOODLAND_FLOOR_LAYER)).level(scanLod);
      const floorNrmNearNode = texture(activeFloorNormal, floorUvNear);
      floorScanNodes.push({ node: floorNrmNearNode, isNormal: true });
      const floorNrmNear = floorNrmNearNode.depth(int(WOODLAND_FLOOR_LAYER)).level(scanLod);

      const rockAlbPlanarNearNode = texture(activeRockAlbedo, rockPlanarNear);
      rockScanNodes.push({ node: rockAlbPlanarNearNode, isNormal: false });
      const rockAlbPlanarNear = rockAlbPlanarNearNode.depth(rockLayerNode).level(scanLod);
      const rockNrmPlanarNearNode = texture(activeRockNormal, rockPlanarNear);
      rockScanNodes.push({ node: rockNrmPlanarNearNode, isNormal: true });
      const rockNrmPlanarNear = rockNrmPlanarNearNode.depth(rockLayerNode).level(scanLod);

      const rockAlbCliffNearNode = texture(activeRockAlbedo, cliffWallNear);
      rockScanNodes.push({ node: rockAlbCliffNearNode, isNormal: false });
      const rockAlbCliffNear = rockAlbCliffNearNode.depth(rockLayerNode).level(scanLod);
      const rockNrmCliffNearNode = texture(activeRockNormal, cliffWallNear);
      rockScanNodes.push({ node: rockNrmCliffNearNode, isNormal: true });
      const rockNrmCliffNear = rockNrmCliffNearNode.depth(rockLayerNode).level(scanLod);

      floorAlbRaw = mix(floorAlbNear, floorAlbFar, octaveBlend);
      floorNrmRaw = mix(floorNrmNear, floorNrmFar, octaveBlend);
      const rockAlbPlanar = mix(rockAlbPlanarNear, rockAlbPlanarFar, octaveBlend);
      const rockNrmPlanar = mix(rockNrmPlanarNear, rockNrmPlanarFar, octaveBlend);
      const rockAlbCliff = mix(rockAlbCliffNear, rockAlbCliffFar, octaveBlend);
      const rockNrmCliff = mix(rockNrmCliffNear, rockNrmCliffFar, octaveBlend);
      rockAlbRaw = mix(rockAlbPlanar, rockAlbCliff, steepMix);
      rockNrmRaw = mix(rockNrmPlanar, rockNrmCliff, steepMix);
    }

    const floorLin = pow(max(floorAlbRaw.rgb, vec3(0.015)), vec3(2.2));
    const rockLin = pow(max(rockAlbRaw.rgb, vec3(0.015)), vec3(2.2));
    const floorLumGrain = clamp(add(float(0.55), mul(dot(floorLin, vec3(0.2126, 0.7152, 0.0722)), float(1.4))), float(0.45), float(1.45));
    const minRockGrain = mix(float(0.38), float(0.72), smoothstep(float(0.66), float(0.86), lithLum));
    const rockLumGrain = clamp(add(float(0.48), mul(dot(rockLin, vec3(0.2126, 0.7152, 0.0722)), float(1.35))), minRockGrain, float(1.5));

    // Province lithology palettes: basalt/slate <-> granite <-> chalky karst <-> banded terracotta Navajo sandstone
    const strataWarp = add(mul(sub(macroPatch, float(0.5)), float(6.5)), mul(sub(microPatch, float(0.5)), float(2.6)));
    const strataPhase = add(mul(elev, float(0.32)), strataWarp);
    const strataBand = mul(float(0.5), add(float(1), sin(strataPhase)));
    const strataFine = mul(float(0.5), add(float(1), cos(mul(strataPhase, float(2.4)))));

    // Non-sedimentary basalt/slate/granite use mottled rock variation (no horizontal zebra stripes on gorge walls)
    const rockMottle = clamp(add(mul(macroPatch, float(0.62)), mul(crevicePatch, float(0.38))), float(0), float(1));
    const darkBasaltSlate = mix(vec3(0.16, 0.165, 0.178), vec3(0.28, 0.29, 0.31), rockMottle);
    const coolGranite = mix(vec3(0.30, 0.29, 0.28), vec3(0.46, 0.45, 0.42), rockMottle);
    const chalkyKarst = mix(vec3(0.56, 0.52, 0.44), vec3(0.82, 0.78, 0.68), add(mul(strataBand, float(0.45)), mul(strataFine, float(0.25))));
    const redSandstone = mix(vec3(0.56, 0.16, 0.055), vec3(0.84, 0.36, 0.13), add(mul(strataBand, float(0.58)), mul(strataFine, float(0.42))));

    const coolToMid = mix(darkBasaltSlate, coolGranite, smoothstep(float(0.15), float(0.42), lithLum));
    const midToKarst = mix(coolToMid, chalkyKarst, smoothstep(float(0.58), float(0.86), lithLum));
    const rockTarget = mix(midToKarst, redSandstone, smoothstep(float(0.55), float(0.90), lithWarmth));
    const rockScanLum = max(float(0.08), dot(rockLin, vec3(0.2126, 0.7152, 0.0722)));
    const rockChromaNorm = clamp(div(rockLin, vec3(rockScanLum)), vec3(0.68), vec3(1.36));
    const rockDetailCol = mul(rockTarget, mix(vec3(1, 1, 1), rockChromaNorm, mul(uRockScanOn, float(0.42))));
    const rockColRaw = mul(rockDetailCol, mix(add(float(0.76), mul(microPatch, float(0.48))), rockLumGrain, uRockScanOn));
    // Fractured Navajo sandstone vertical joints, recessed bedding ledges, and desert-varnish streaking (0 extra textures)
    const sandstoneCliff = mul(smoothstep(float(0.18), float(0.40), slope), smoothstep(float(0.68), float(0.88), lithWarmth));
    const jointCoordA = add(
      mul(sub(mul(wFragX, float(0.62)), mul(wFragZ, float(0.78))), float(0.58)),
      add(mul(nBroad.b, float(4.8)), mul(microPatch, float(2.8))),
    );
    const jointCoordB = add(
      mul(add(mul(wFragX, float(0.78)), mul(wFragZ, float(0.62))), float(0.36)),
      add(mul(nMid.a, float(3.2)), mul(macroPatch, float(3.4))),
    );
    const jointA = sin(jointCoordA);
    const jointB = cos(jointCoordB);
    const jointCrack = pow(sub(float(1), abs(jointA)), float(6.0));
    const jointCrackB = pow(sub(float(1), abs(jointB)), float(5.0));
    const beddingGroove = pow(sub(float(1), abs(sin(mul(strataPhase, float(1.8))))), float(5.0));
    const crackOcc = mix(float(1.0), float(0.78), mul(sandstoneCliff, clamp(add(mul(jointCrack, float(0.62)), add(mul(jointCrackB, float(0.38)), mul(beddingGroove, float(0.65)))), float(0), float(1))));
    const varnishBand = smoothstep(
      float(0.42),
      float(0.88),
      add(mul(sin(add(sub(mul(wFragX, float(0.34)), mul(wFragZ, float(0.29))), mul(nBroad.r, float(6.2)))), float(0.5)), float(0.5)),
    );
    const varnishCol = mix(rockColRaw, vec3(0.28, 0.13, 0.075), mul(mul(sandstoneCliff, varnishBand), float(0.30)));
    const rockCol = mul(varnishCol, crackOcc);
    const talusCol = mix(mul(rockCol, float(0.88)), mul(rockTarget, float(0.76)), float(0.32));

    // Province vegetative/soil floor palette smoothly keyed to aridity + lithology warmth/chalk + floor scan grain
    const humidDuff = mix(vec3(0.095, 0.075, 0.05), vec3(0.145, 0.21, 0.085), smoothstep(float(0.22), float(0.78), insol));
    const humidMeadow = mix(vec3(0.13, 0.21, 0.085), vec3(0.24, 0.29, 0.12), macroPatch);
    const humidFloor = mix(humidDuff, humidMeadow, smoothstep(float(0.2), float(0.85), microPatch));
    const maquisDry = mix(vec3(0.36, 0.32, 0.19), vec3(0.48, 0.41, 0.23), macroPatch);
    const desertOchre = mix(vec3(0.62, 0.24, 0.09), vec3(0.82, 0.38, 0.16), macroPatch);
    const paleKarstSoil = mix(vec3(0.54, 0.48, 0.36), vec3(0.70, 0.63, 0.48), macroPatch);

    let soilBase = mix(humidFloor, maquisDry, smoothstep(float(0.24), float(0.54), aridity));
    soilBase = mix(soilBase, paleKarstSoil, mul(smoothstep(float(0.58), float(0.86), lithLum), smoothstep(float(0.22), float(0.55), aridity)));
    const redDesertMask = max(
      smoothstep(float(0.72), float(0.90), lithWarmth),
      mul(smoothstep(float(0.52), float(0.84), aridity), sub(float(1), smoothstep(float(0.64), float(0.86), lithLum))),
    );
    soilBase = mix(soilBase, desertOchre, redDesertMask);
    const floorProcGrain = add(float(0.86), mul(crevicePatch, float(0.26)));
    const floorCol = mul(soilBase, mix(floorProcGrain, floorLumGrain, mul(uFloorScanOn, sub(float(1), mul(aridity, float(0.92))))));

    // Height-blended PBR material splatting along crisp scan + sub-meter crevice height channels
    // Gate bedrock exposure on steep slopes and thin-soil scarps (humid forests expose dark mossy earth banks first)
    const humidForest = mul(
      sub(float(1), smoothstep(float(0.18), float(0.38), aridity)),
      sub(float(1), smoothstep(float(138), float(178), elev)),
    );
    const slopeLo = mix(float(0.14), float(0.44), humidForest);
    const slopeHi = mix(float(0.32), float(0.66), humidForest);
    const slopeRock = smoothstep(slopeLo, slopeHi, slope);
    const thinSoilScarp = mul(
      mul(sub(float(1), smoothstep(float(0.03), float(0.14), soil)), smoothstep(float(0.08), float(0.22), slope)),
      sub(float(1), mul(humidForest, float(0.92))),
    );
    const cliffMask = clamp(max(slopeRock, mul(thinSoilScarp, float(0.75))), float(0), float(1));
    const floorLumH = add(mul(dot(floorLin, vec3(0.2126, 0.7152, 0.0722)), float(0.40)), add(mul(microPatch, float(0.28)), mul(crevicePatch, float(0.18))));
    const rockLumH = add(mul(dot(rockLin, vec3(0.2126, 0.7152, 0.0722)), float(0.48)), add(mul(strataBand, float(0.22)), add(mul(microPatch, float(0.16)), mul(crevicePatch, float(0.16)))));
    const blendDepth = float(0.16);
    const hFloorA = add(floorLumH, sub(float(1), cliffMask));
    const hRockB = add(rockLumH, cliffMask);
    const hMaxRock = sub(max(hFloorA, hRockB), blendDepth);
    const wFloorSpl = max(sub(hFloorA, hMaxRock), float(0.0));
    const wRockSpl = max(sub(hRockB, hMaxRock), float(0.0));
    const rockHeightBlend = div(wRockSpl, max(add(wFloorSpl, wRockSpl), float(0.001)));
    let albedo = mix(floorCol, rockCol, rockHeightBlend);
    // Humid moderate forest slopes with thin soil expose rich dark mossy loam instead of grey/pink bare ovals
    const earthBank = mul(humidForest, mul(smoothstep(float(0.08), float(0.22), slope), sub(float(1), slopeRock)));
    albedo = mix(albedo, mix(humidFloor, vec3(0.082, 0.112, 0.050), float(0.55)), mul(earthBank, float(0.68)));
    // Subtle flat thin-soil gravel/duff variation without painting dark rock puddles or pink ovals
    const flatThinSoil = mul(sub(float(1), smoothstep(float(0.03), float(0.22), soil)), sub(float(1), slopeRock));
    albedo = mul(albedo, mix(float(1.0), add(float(0.92), mul(crevicePatch, float(0.12))), flatThinSoil));

    const talusT = mul(
      smoothstep(float(0.26), float(0.76), talus),
      max(smoothstep(float(0.10), float(0.26), slope), smoothstep(float(0.32), float(0.68), aridity)),
    );
    const talusLumH = add(mul(rockLumGrain, float(0.38)), mul(crevicePatch, float(0.54)));
    const hBaseA = add(mix(floorLumH, rockLumH, rockHeightBlend), sub(float(1), talusT));
    const hTalusB = add(talusLumH, talusT);
    const hMaxTalus = sub(max(hBaseA, hTalusB), float(0.14));
    const wBaseSpl = max(sub(hBaseA, hMaxTalus), float(0.0));
    const wTalusSpl = max(sub(hTalusB, hMaxTalus), float(0.0));
    const talusHeightBlend = div(wTalusSpl, max(add(wBaseSpl, wTalusSpl), float(0.001)));
    albedo = mix(albedo, talusCol, talusHeightBlend);
    // Alluvial riverbed cobble/sand bed + tight 0..0.95 m wet shoreline rim darkening & specular sheen
    const valleyFlatMask = sub(float(1), smoothstep(float(0.08), float(0.18), slope));
    const channelMask = mul(valleyFlatMask, sub(float(1), smoothstep(float(0.014), float(0.046), hData.g)));
    const cobbleBed = mul(
      mix(vec3(0.42, 0.37, 0.29), rockCol, float(0.45)),
      add(float(0.86), mul(microPatch, float(0.28))),
    );
    // Decode water presence from uncontaminated bilinear center tap + hydro distance (never bicubic-blend -10000 sentinels!)
    const rawCenterTexNode = texture(terrainTex, fragUv);
    terrainTexNodes.push(rawCenterTexNode);
    const rawWaterA = rawCenterTexNode.level(float(0)).a;
    const waterCellValid = smoothstep(float(-25), float(-2), rawWaterA);
    const hasWaterHere = mul(channelMask, waterCellValid);
    albedo = mix(albedo, cobbleBed, mul(hasWaterHere, float(0.68)));
    const nearWaterLevel = mul(
      hasWaterHere,
      sub(float(1), smoothstep(float(-0.15), float(0.85), sub(elev, rawWaterA))),
    );
    const coastalWet = sub(float(1), smoothstep(float(0.0), float(1.15), abs(sub(elev, float(0.15)))));
    const wetBand = clamp(max(mul(nearWaterLevel, float(0.65)), mul(coastalWet, float(0.85))), float(0), float(1));
    const rainSurfaceWet = clamp(mul(uRainWetness, sub(float(1), smoothstep(float(148), float(185), elev))), float(0), float(1));
    const wetDarken = mix(float(0.68), float(0.80), aridity);
    albedo = mul(albedo, mul(mix(float(1.0), wetDarken, wetBand), mix(float(1.0), float(0.74), rainSurfaceWet)));
    const dryRough = mix(float(0.90), float(0.76), rockHeightBlend);
    mat.roughnessNode = mix(mix(dryRough, float(0.26), mul(rainSurfaceWet, float(0.85))), float(0.16), wetBand);

    // Ring 2-3 Canopy Carpet coloration (organic crown granulation + self-shadowing matched to 3D forest)
    const crownW1 = sin(add(mul(wFragX, float(0.143)), mul(wFragZ, float(0.097))));
    const crownW2 = sin(add(mul(wFragX, float(-0.089)), mul(wFragZ, float(0.167))));
    const crownW3 = cos(sub(mul(wFragX, float(0.231)), mul(wFragZ, float(0.193))));
    const crownDome = add(float(0.5), mul(float(0.5), add(mul(crownW1, float(0.5)), add(mul(crownW2, float(0.3)), mul(crownW3, float(0.2))))));
    const crownGapAo = mix(float(0.56), float(1.12), crownDome);
    const coniferCol = mul(vec3(0.036, 0.078, 0.038), crownGapAo);
    const leafCol = mul(vec3(0.068, 0.125, 0.044), crownGapAo);
    const autumnCol = mul(vec3(0.155, 0.095, 0.036), crownGapAo);
    const farBase = mix(leafCol, coniferCol, fcData.b);
    const farCanopyCol = mix(farBase, autumnCol, mul(mul(fcData.a, float(0.32)), sub(float(1), fcData.b)));
    const carpetVis = mul(fcData.g, smoothstep(float(620), float(1080), fDist));
    albedo = mix(albedo, farCanopyCol, clamp(mul(carpetVis, float(0.88)), float(0), float(0.88)));

    // Normal perturbation from photographic scan normals + far-canopy crown domes + near micro-relief
    const scanNrmXY = mix(
      mul(sub(floorNrmRaw.xy, vec2(0.5, 0.5)), mul(float(0.65), uFloorScanOn)),
      mul(sub(rockNrmRaw.xy, vec2(0.5, 0.5)), mul(float(0.82), uRockScanOn)),
      rockHeightBlend,
    );
    const detailFade = sub(float(1), smoothstep(float(140), float(750), fDist));
    const nearMicroFade = sub(float(1), smoothstep(float(140), float(380), fDist));
    const gullyPhase = add(mul(wFragX, float(0.28)), mul(cos(mul(wFragZ, float(0.11))), float(2.2)));
    const gullyCosZ = cos(mul(wFragZ, float(0.25)));
    const gullyDx = mul(mul(cos(gullyPhase), float(0.0616)), gullyCosZ);
    const gullyDz = sub(
      mul(mul(cos(gullyPhase), mul(sin(mul(wFragZ, float(0.11))), float(-0.0532))), gullyCosZ),
      mul(mul(sin(gullyPhase), sin(mul(wFragZ, float(0.25)))), float(0.055)),
    );
    const canopyBumpX = mul(mul(sub(crownW1, float(0.5)), float(0.32)), carpetVis);
    const canopyBumpZ = mul(mul(sub(crownW2, float(0.5)), float(0.32)), carpetVis);

    // Aeolian wind-rippled desert sand normals on open sandy flats + mid-field meadow grass turf waves
    const sandRippleFade = mul(
      mul(smoothstep(float(0.52), float(0.84), aridity), sub(float(1), smoothstep(float(65), float(155), fDist))),
      sub(float(1), max(rockHeightBlend, smoothstep(float(0.18), float(0.38), slope))),
    );
    const sandWaveCoord = add(mul(wFragX, float(3.4)), add(mul(wFragZ, float(1.75)), mul(microPatch, float(2.2))));
    const sandRippleX = mul(cos(sandWaveCoord), mul(sandRippleFade, float(0.13)));
    const sandRippleZ = mul(cos(sandWaveCoord), mul(sandRippleFade, float(0.068)));

    const meadowWaveFade = mul(
      mul(sub(float(1), smoothstep(float(0.18), float(0.46), aridity)), sub(float(1), rockHeightBlend)),
      mul(smoothstep(float(28), float(65), fDist), sub(float(1), smoothstep(float(175), float(260), fDist))),
    );
    const turfPhase = add(mul(wFragX, float(0.48)), add(mul(wFragZ, float(0.28)), mul(microPatch, float(1.6))));
    const turfWaveX = mul(sin(turfPhase), mul(meadowWaveFade, float(0.075)));
    const turfWaveZ = mul(cos(mul(turfPhase, float(0.82))), mul(meadowWaveFade, float(0.055)));

    const jointBumpX = mul(add(mul(cos(jointCoordA), float(0.18)), mul(sin(jointCoordB), float(-0.11))), sandstoneCliff);
    const jointBumpZ = mul(add(mul(cos(jointCoordA), float(-0.20)), mul(sin(jointCoordB), float(-0.09))), sandstoneCliff);
    const bumpX = add(
      mul(scanNrmXY.x, detailFade),
      add(canopyBumpX, add(mul(gullyDx, mul(nearMicroFade, float(0.14))), add(sandRippleX, add(turfWaveX, jointBumpX)))),
    );
    const bumpZ = add(
      mul(scanNrmXY.y, detailFade),
      add(canopyBumpZ, add(mul(gullyDz, mul(nearMicroFade, float(0.14))), add(sandRippleZ, add(turfWaveZ, jointBumpZ)))),
    );
    const pertNrm = vec3(add(terrainNrm.x, bumpX), max(float(0.28), terrainNrm.y), add(terrainNrm.z, bumpZ));
    mat.normalNode = normalize(transformNormalToView(normalize(pertNrm)));

    // High-peak alpine snowline with steep wind-scoured rock ribs protruding through snowfields
    const snowThresh = add(float(152), add(mul(insol, float(40)), mul(lithWarmth, float(115))));
    const snowShedSlope = smoothstep(float(0.12), float(0.30), add(slope, mul(sub(crevicePatch, float(0.5)), float(0.10))));
    const snowMask = mul(
      smoothstep(snowThresh, add(snowThresh, float(26)), elev),
      sub(float(1), snowShedSlope),
    );
    albedo = mix(albedo, vec3(0.86, 0.89, 0.94), clamp(snowMask, float(0), float(0.95)));

    // 6-step directional heightfield ray-march self-shadowing across ridges, canyons, and gorges
    const sunHorizLen = max(length(vec2(uSunDir.x, uSunDir.z)), float(0.08));
    const sunStepDir = vec2(uSunDir.x, uSunDir.z).div(sunHorizLen);
    const sunSlope = max(uSunDir.y, float(0.20)).div(sunHorizLen);
    const rayStepAt = (distM: number) => {
      const sTapNode = texture(terrainTex, add(fragUv, mul(sunStepDir, float(distM).mul(uInvAtlasSpan))));
      terrainTexNodes.push(sTapNode);
      const sTap = sTapNode.level(float(0)).r;
      return sub(sub(sTap, elev), mul(sunSlope, float(distM))).div(max(float(8), float(distM * 0.26)));
    };
    let maxHorizEx = rayStepAt(22);
    maxHorizEx = max(maxHorizEx, rayStepAt(46));
    maxHorizEx = max(maxHorizEx, rayStepAt(82));
    maxHorizEx = max(maxHorizEx, rayStepAt(134));
    maxHorizEx = max(maxHorizEx, rayStepAt(210));
    maxHorizEx = max(maxHorizEx, rayStepAt(315));
    const terrainSun = sub(float(1), mul(smoothstep(float(0.06), float(1.18), maxHorizEx), float(0.56)));

    // Local canopy shelter + contact AO + fallback shadow (`localShadowTex`, +/- 320 m) + real-time 16K VSM
    const localShadowUv = clamp(
      div(sub(fragXZ, uLocalShadowOrigin), float(LOCAL_SHADOW_SPAN_M)),
      vec2(0.01, 0.01),
      vec2(0.99, 0.99),
    );
    const lShadRaw = texture(localShadowTex, localShadowUv).level(float(0));
    const lShadFade = smoothstep(float(230), float(310), fDist);
    const fallbackCrownSun = mix(mix(float(0.45), float(1), lShadRaw.b), float(1), lShadFade);
    const vsmNdotL = clamp(dot(terrainNrm, uSunDir), float(0.18), float(1.0));
    const vsmNormOff = div(float(0.18), vsmNdotL);
    const vsmSample = opts.vsmShadows
      ? opts.vsmShadows.sampleVsmAt(add(positionWorld, add(mul(terrainNrm, vsmNormOff), mul(uSunDir, float(0.06)))), float(0.0032))
      : vec2(float(1), float(0));
    const vsmDistFade = sub(float(1), smoothstep(float(130), float(180), fDist));
    const localCrownSun = mix(fallbackCrownSun, vsmSample.x, mul(vsmSample.y, vsmDistFade));
    const localContactAo = mix(mix(float(0.62), float(1), lShadRaw.g), float(1), lShadFade);
    const farForestShade = mul(clamp(fcData.g, float(0), float(1)), smoothstep(float(105), float(250), fDist));
    const farCanopyGroundAo = mix(float(1), float(0.44), farForestShade);

    // Real-time BeerShadowMap cloud gobo attenuation
    const relBsm = sub(vec3(wFragX, elev, wFragZ), vec3(float(0), uBsmParams.z, float(0)));
    const su = add(mul(dot(relBsm, uBsmRight), divDiff(float(0.5), uBsmParams.x, 1)), float(0.5));
    const sv = add(mul(dot(relBsm, uBsmUp), divDiff(float(0.5), uBsmParams.y, 1)), float(0.5));
    const bsmNode = texture(activeBsmTex, clamp(vec2(su, sv), vec2(0.01, 0.01), vec2(0.99, 0.99)));
    bsmTexNodes.push(bsmNode);
    const bsmRaw = bsmNode.level(float(0));
    const cloudShadow = mix(float(1), mix(float(0.46), float(1.0), exp(mul(bsmRaw.z, float(-0.42)))), uBsmParams.w);

    // Three.js MeshStandardNodeMaterial applies DirectionalLight + HemisphereLight directly to `colorNode`.
    // Supply true linear albedo modulated only by terrain/cloud/crown shadow + contact AO (no double nDotL/shadeTint multiply).
    const directMask = mul(cloudShadow, mul(terrainSun, localCrownSun));
    const ambientOcclusion = mul(localContactAo, farCanopyGroundAo);
    const shadowFloor = mix(float(0.21), float(0.30), smoothstep(float(0.4), float(0.85), aridity));
    const shadowHue = mix(vec3(0.80, 0.89, 1.06), vec3(1.0), directMask);
    const visibility = mul(mix(shadowFloor, float(1.0), directMask), mix(float(0.70), float(1.0), ambientOcclusion));
    const shaded = mul(mul(albedo, visibility), shadowHue);

    // Physical Hillaire SkyViewLUT aerial perspective + delayed near clarity + low gorge valley mist
    const viewVec = sub(positionWorld, cameraPosition);
    const viewDist = length(viewVec);
    const viewDir = div(viewVec, max(viewDist, float(0.001)));
    const skyRayDir = normalize(vec3(viewDir.x, max(viewDir.y, float(0.018)), viewDir.z));
    const skyLutNode = texture(activeSkyViewTex, vec2(0.5, 0.5));
    skyViewTexNodes.push(skyLutNode);
    const lutSkyCol = clamp(sampleSkyViewLutTsl(skyLutNode, skyRayDir), vec3(0.02), vec3(1.6));
    const fallbackFogCol = mul(uHorizTint, float(0.46));
    const inScatterCol = mix(fallbackFogCol, lutSkyCol, uSkyViewOn);

    const fogDist = max(float(0), sub(viewDist, float(320)));
    const fogFactor = clamp(sub(float(1), exp(mul(fogDist, float(-0.000105)))), float(0), float(0.84));
    const gorgeMist = mul(riverProx, mul(smoothstep(float(60), float(420), viewDist), add(float(0.32), mul(uMist, float(0.62)))));
    const mistBand = max(
      mul(
        exp(mul(max(float(0), elev), float(-0.024))),
        mul(sub(float(1), exp(mul(max(float(0), sub(viewDist, float(260))), float(-0.00105)))), uMist),
      ),
      mul(gorgeMist, float(0.42)),
    );
    const envBlend = clamp(max(fogFactor, mul(mistBand, float(0.55))), float(0), float(0.88));

    mat.colorNode = mul(shaded, sub(float(1), mul(envBlend, float(0.82))));
    mat.emissiveNode = mul(inScatterCol, mul(envBlend, float(0.78)));

    const mesh = new THREE.Mesh(built.geometry, mat);
    mesh.name = `clipmap-ring-${spec.id}`;
    mesh.frustumCulled = false;
    mesh.receiveShadow = spec.id <= 1;
    mesh.castShadow = false;
    ringSnaps.push({ snapM: spec.snapM, value: ringOffsetVec });
    ringMeshes.push(mesh);
    materials.push(mat);
    group.add(mesh);

    if (spec.id <= 2) {
      const dMat = new THREE.MeshBasicNodeMaterial({ colorWrite: false });
      const dSampleNode = texture(terrainTex, uvAtlas);
      terrainTexNodes.push(dSampleNode);
      const dY = add(dSampleNode.level(float(0)).r, add(skirtY, float(spec.id === 0 ? 0 : -0.05)));
      dMat.positionNode = vec3(ringXZ.x, dY, ringXZ.y);
      const dMesh = new THREE.Mesh(built.geometry, dMat);
      dMesh.name = `clipmap-depth-ring-${spec.id}`;
      dMesh.frustumCulled = false;
      depthMaterials.push(dMat);
      depthScene.add(dMesh);
    }
  }

  const l2Cache = new LruTileCache<Layer2StandTile>(128);
  const committedFarSlots = new Map<number, string>();
  let l2CommitVersion = 0;
  let disposed = false;

  const nonBlockingSampler: WorldEnvSampler = {
    sampleLayer1: (x, z) => atlas.sampleAt(x, z, false),
    sampleMacro: (x, z) => sampleMacroField(x, z, atlas.config),
  };

  const commitFarTile = (l2Tile: Layer2StandTile) => {
    const sx = toroidalSlotCoord(l2Tile.tx, FAR_CANOPY_SLOTS_PER_SIDE);
    const sz = toroidalSlotCoord(l2Tile.tz, FAR_CANOPY_SLOTS_PER_SIDE);
    const slotIdx = sz * FAR_CANOPY_SLOTS_PER_SIDE + sx;
    const key = tileKey(l2Tile.tx, l2Tile.tz);
    if (committedFarSlots.get(slotIdx) === key) return;
    committedFarSlots.set(slotIdx, key);
    l2CommitVersion++;

    const xOff = sx * FAR_CANOPY_TILE_PX;
    const zOff = sz * FAR_CANOPY_TILE_PX;
    const ratio = LAYER2_TEX_RES / FAR_CANOPY_TILE_PX; // 128 / 32 = 4
    const src = l2Tile.farCanopyData;

    for (let y = 0; y < FAR_CANOPY_TILE_PX; y++) {
      const sy = Math.min(LAYER2_TEX_RES - 1, Math.floor((y + 0.5) * ratio));
      for (let x = 0; x < FAR_CANOPY_TILE_PX; x++) {
        const sxi = Math.min(LAYER2_TEX_RES - 1, Math.floor((x + 0.5) * ratio));
        const sOff = (sy * LAYER2_TEX_RES + sxi) * 4;
        const dOff = ((zOff + y) * farPxPerSide + (xOff + x)) * 4;
        farData[dOff] = src[sOff];
        farData[dOff + 1] = src[sOff + 1];
        farData[dOff + 2] = src[sOff + 2];
        farData[dOff + 3] = src[sOff + 3];
      }
    }
    farCanopyTex.needsUpdate = true;
  };

  const rockScanPromise: Promise<boolean> =
    opts.scans === false
      ? Promise.resolve(false)
      : acquireRockScanArrays().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          rockScanLease = lease;
          activeRockAlbedo = lease.arrays.albedo;
          activeRockNormal = lease.arrays.normal;
          for (const s of rockScanNodes) s.node.value = s.isNormal ? activeRockNormal : activeRockAlbedo;
          uRockScanOn.value = 1;
          rockPlaceholders.albedo.dispose();
          rockPlaceholders.normal.dispose();
          rockPlaceholdersOwned = false;
          return true;
        });

  const floorScanPromise: Promise<boolean> =
    opts.scans === false
      ? Promise.resolve(false)
      : acquireBiomeFloorScans().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          floorScanLease = lease;
          activeFloorAlbedo = lease.arrays.albedo;
          activeFloorNormal = lease.arrays.normal;
          for (const s of floorScanNodes) s.node.value = s.isNormal ? activeFloorNormal : activeFloorAlbedo;
          uFloorScanOn.value = 1;
          floorPlaceholders.albedo.dispose();
          floorPlaceholders.normal.dispose();
          floorPlaceholdersOwned = false;
          return true;
        });

  const scansReady = Promise.all([rockScanPromise, floorScanPromise]).then(([r, f]) => Boolean(r || f));

  return {
    group,
    depthScene,
    rings: ringMeshes,
    farCanopyTex,
    canopyShelterTex: localShadowTex,
    scansReady,
    getCanopyBoundsLocal(originWorldX, originWorldZ) {
      return {
        x0: snapOriginXWorld - originWorldX,
        z0: snapOriginZWorld - originWorldZ,
        width: LOCAL_SHADOW_SPAN_M,
        depth: LOCAL_SHADOW_SPAN_M,
      };
    },
    sampleCanopyShelterLocal(lx, lz, originWorldX, originWorldZ) {
      const wx = lx + originWorldX;
      const wz = lz + originWorldZ;
      const cellM = LOCAL_SHADOW_SPAN_M / LOCAL_SHADOW_RES;
      const ix = Math.max(0, Math.min(LOCAL_SHADOW_RES - 1, Math.floor((wx - snapOriginXWorld) / cellM)));
      const iz = Math.max(0, Math.min(LOCAL_SHADOW_RES - 1, Math.floor((wz - snapOriginZWorld) / cellM)));
      return localShadowData[(iz * LOCAL_SHADOW_RES + ix) * 4] / 255;
    },
    setBeerShadowTexture(tex) {
      activeBsmTex = tex ?? placeholderBsm;
      for (const n of bsmTexNodes) n.value = activeBsmTex;
      uBsmParams.value.w = tex ? 1 : 0;
    },
    setAtlasTextures(nextTerrainTex, nextHydroTex) {
      if (disposed) return;
      for (const n of terrainTexNodes) n.value = nextTerrainTex;
      for (const n of hydroTexNodes) n.value = nextHydroTex;
    },
    setSkyViewTexture(tex) {
      if (disposed) return;
      activeSkyViewTex = tex ?? placeholderSkyView;
      for (const n of skyViewTexNodes) n.value = activeSkyViewTex;
      uSkyViewOn.value = tex ? 1 : 0;
    },
    peekLayer2Tile(tx, tz) {
      return l2Cache.get(tileKey(tx, tz)) ?? null;
    },
    getLayer2CommitVersion() {
      return l2CommitVersion;
    },
    prewarmLayer2Around(camWorldX, camWorldZ, radiusTiles = 4) {
      if (disposed) return;
      const ctx2 = Math.floor(camWorldX / LAYER2_TILE_M);
      const ctz2 = Math.floor(camWorldZ / LAYER2_TILE_M);
      for (let dz = -radiusTiles; dz <= radiusTiles; dz++) {
        for (let dx = -radiusTiles; dx <= radiusTiles; dx++) {
          const tx = ctx2 + dx;
          const tz = ctz2 + dz;
          const k = tileKey(tx, tz);
          const tile = l2Cache.getOrCreate(k, () => solveLayer2Stands(tx, tz, nonBlockingSampler, atlas.config));
          commitFarTile(tile);
        }
      }
    },
    getLayer2Tile(tx, tz, sampler) {
      return l2Cache.getOrCreate(tileKey(tx, tz), () => solveLayer2Stands(tx, tz, sampler, atlas.config));
    },
    updateLocalShadows(
      camWorldX,
      camWorldZ,
      originWorldX,
      originWorldZ,
      sunDir,
      treesPacked,
      treeCount,
      rocksPacked,
      rockCount,
      speciesIsConifer,
    ) {
      if (disposed) return;
      const cellM = LOCAL_SHADOW_SPAN_M / LOCAL_SHADOW_RES;
      const snapOriginX = Math.round((camWorldX - LOCAL_SHADOW_SPAN_M * 0.5) / 16) * 16;
      const snapOriginZ = Math.round((camWorldZ - LOCAL_SHADOW_SPAN_M * 0.5) / 16) * 16;
      snapOriginXWorld = snapOriginX;
      snapOriginZWorld = snapOriginZ;
      uLocalShadowOrigin.value.set(snapOriginX, snapOriginZ);
      for (let i = 0; i < LOCAL_SHADOW_RES * LOCAL_SHADOW_RES; i++) {
        const p = i * 4;
        localShadowData[p] = 0;
        localShadowData[p + 1] = 255;
        localShadowData[p + 2] = 255;
        localShadowData[p + 3] = 0;
      }

      const sunY = Math.max(0.26, sunDir[1]);
      const shadowSlopeX = -sunDir[0] / sunY;
      const shadowSlopeZ = -sunDir[2] / sunY;

      const splatMin = (wx: number, wz: number, radM: number, minVal: number, channelOffset: number) => {
        const fx = (wx - snapOriginX) / cellM;
        const fz = (wz - snapOriginZ) / cellM;
        const rCells = Math.ceil(radM / cellM);
        const ix0 = Math.max(0, Math.floor(fx - rCells));
        const ix1 = Math.min(LOCAL_SHADOW_RES - 1, Math.ceil(fx + rCells));
        const iz0 = Math.max(0, Math.floor(fz - rCells));
        const iz1 = Math.min(LOCAL_SHADOW_RES - 1, Math.ceil(fz + rCells));
        const invR = 1 / Math.max(1.5, radM);
        for (let iz = iz0; iz <= iz1; iz++) {
          const dz = (iz + 0.5) * cellM + snapOriginZ - wz;
          for (let ix = ix0; ix <= ix1; ix++) {
            const dx = (ix + 0.5) * cellM + snapOriginX - wx;
            const d = Math.hypot(dx, dz) * invR;
            if (d >= 1) continue;
            const w = 1 - d * d * (3 - 2 * d);
            const target = Math.round((1 - (1 - minVal) * w) * 255);
            const p = (iz * LOCAL_SHADOW_RES + ix) * 4 + channelOffset;
            if (target < localShadowData[p]) localShadowData[p] = target;
          }
        }
      };

      const splatMax = (wx: number, wz: number, radM: number, peakVal: number, channelOffset: number) => {
        const fx = (wx - snapOriginX) / cellM;
        const fz = (wz - snapOriginZ) / cellM;
        const rCells = Math.ceil(radM / cellM);
        const ix0 = Math.max(0, Math.floor(fx - rCells));
        const ix1 = Math.min(LOCAL_SHADOW_RES - 1, Math.ceil(fx + rCells));
        const iz0 = Math.max(0, Math.floor(fz - rCells));
        const iz1 = Math.min(LOCAL_SHADOW_RES - 1, Math.ceil(fz + rCells));
        const invR = 1 / Math.max(1.5, radM);
        for (let iz = iz0; iz <= iz1; iz++) {
          const dz = (iz + 0.5) * cellM + snapOriginZ - wz;
          for (let ix = ix0; ix <= ix1; ix++) {
            const dx = (ix + 0.5) * cellM + snapOriginX - wx;
            const d = Math.hypot(dx, dz) * invR;
            if (d >= 1) continue;
            const w = 1 - d * d * (3 - 2 * d);
            const target = Math.round(peakVal * w * 255);
            const p = (iz * LOCAL_SHADOW_RES + ix) * 4 + channelOffset;
            if (target > localShadowData[p]) localShadowData[p] = target;
          }
        }
      };

      for (let i = 0; i < treeCount; i++) {
        const o = i * TREE_STRIDE;
        const ly = treesPacked[o + 1];
        if (ly < -100) continue;
        const wx = treesPacked[o] + originWorldX;
        const wz = treesPacked[o + 2] + originWorldZ;
        const spIdx = Math.round(treesPacked[o + 3]);
        const isConifer = speciesIsConifer ? (speciesIsConifer[spIdx] ?? 0) : 0;
        const h = Number.isFinite(treesPacked[o + 4]) ? treesPacked[o + 4] : 14;
        const cr = Number.isFinite(treesPacked[o + 5]) ? treesPacked[o + 5] : h * 0.28;
        splatMax(wx, wz, Math.max(5.0, cr * 1.35), 0.90, 0); // R = canopy shelter
        if (isConifer > 0) {
          splatMax(wx, wz, Math.max(5.0, cr * 1.25), 1.0, 3); // A = conifer fraction
        }
        splatMin(wx, wz, Math.max(4.5, cr * 1.1), 0.44, 1); // G = under-canopy contact AO
        splatMin(wx + shadowSlopeX * h * 0.48, wz + shadowSlopeZ * h * 0.48, Math.max(5.5, cr * 1.25), 0.28, 2); // B = fallback sun shadow
      }

      for (let i = 0; i < rockCount; i++) {
        const o = i * ROCK_STRIDE;
        const ly = rocksPacked[o + 1];
        if (ly < -100) continue;
        const wx = rocksPacked[o] + originWorldX;
        const wz = rocksPacked[o + 2] + originWorldZ;
        const hS = Number.isFinite(rocksPacked[o + 4]) ? rocksPacked[o + 4] : 1.5;
        const rS = Number.isFinite(rocksPacked[o + 5]) ? rocksPacked[o + 5] : 2.0;
        splatMin(wx, wz, Math.max(2.6, rS * 1.15), 0.30, 1); // tight recessed socket contact AO
        splatMin(wx, wz, Math.max(4.0, rS * 1.48), 0.56, 1); // softer surrounding rubble apron AO
        splatMin(wx + shadowSlopeX * hS * 0.9, wz + shadowSlopeZ * hS * 0.9, Math.max(4.0, rS * 1.5), 0.36, 2);
      }

      localShadowTex.needsUpdate = true;
    },
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, _sampler, env) {
      if (disposed) return;
      uOrigin.value.set(originWorldX, originWorldZ);
      uCamWorld.value.set(camWorldX, camWorldZ);
      uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uShadeTint.value.set(env.shadeTint[0], env.shadeTint[1], env.shadeTint[2]);
      if (env.horizonTint) {
        uHorizTint.value.set(env.horizonTint[0], env.horizonTint[1], env.horizonTint[2]);
      }
      if (env.bsmRight && env.bsmUp) {
        uBsmRight.value.set(env.bsmRight[0], env.bsmRight[1], env.bsmRight[2]);
        uBsmUp.value.set(env.bsmUp[0], env.bsmUp[1], env.bsmUp[2]);
        uBsmParams.value.set(
          env.bsmHalfExtentU ?? 22000,
          env.bsmHalfExtentV ?? 22000,
          env.bsmCloudMid ?? 3600,
          uBsmParams.value.w,
        );
      }
      uMist.value = env.valleyMistStrength ?? 0.45;
      uRainWetness.value = env.wetness ?? 0;

      // Snap each ring in world multiples of `snapM` to eliminate vertex swim
      for (const r of ringSnaps) {
        const snapWX = Math.round(camWorldX / r.snapM) * r.snapM;
        const snapWZ = Math.round(camWorldZ / r.snapM) * r.snapM;
        r.value.set(snapWX - originWorldX, snapWZ - originWorldZ);
      }

      // Drain up to 1 worker-solved Layer 2 tile per frame + queue nearby uncached 512 m tiles off-thread
      const worker = opts.workerClient;
      let budgeted = 1;
      if (worker?.isAvailable()) {
        const completed = worker.consumeLayer2(1);
        for (const l2Tile of completed) {
          const k = tileKey(l2Tile.tx, l2Tile.tz);
          l2Cache.set(k, l2Tile);
          commitFarTile(l2Tile);
          budgeted = 0;
        }
      }

      const ctx2 = Math.floor(camWorldX / LAYER2_TILE_M);
      const ctz2 = Math.floor(camWorldZ / LAYER2_TILE_M);
      let workerQueued = 0;
      for (let rad = 0; rad <= 5 && (budgeted > 0 || workerQueued < 2); rad++) {
        for (let dz = -rad; dz <= rad; dz++) {
          for (let dx = -rad; dx <= rad; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== rad) continue;
            const tx = ctx2 + dx;
            const tz = ctz2 + dz;
            const k = tileKey(tx, tz);
            if (!l2Cache.has(k)) {
              if (worker?.isAvailable()) {
                if (workerQueued < 2) {
                  worker.requestLayer2(tx, tz);
                  workerQueued++;
                }
              } else if (budgeted > 0) {
                const l2Tile = l2Cache.getOrCreate(k, () => solveLayer2Stands(tx, tz, nonBlockingSampler, atlas.config));
                commitFarTile(l2Tile);
                budgeted--;
              }
            } else {
              commitFarTile(l2Cache.get(k)!);
            }
          }
        }
      }
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: geometries.length * 2, textures: 5 }; // farCanopyTex + placeholderBsm + placeholderSkyView + localShadowTex + noise
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      farCanopyTex.dispose();
      placeholderBsm.dispose();
      placeholderSkyView.dispose();
      localShadowTex.dispose();
      if (ownedNoise) noiseTex.dispose();
      if (rockPlaceholdersOwned) {
        rockPlaceholders.albedo.dispose();
        rockPlaceholders.normal.dispose();
      }
      if (floorPlaceholdersOwned) {
        floorPlaceholders.albedo.dispose();
        floorPlaceholders.normal.dispose();
      }
      rockScanLease?.release();
      floorScanLease?.release();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const dm of depthMaterials) dm.dispose();
      l2Cache.clear();
      committedFarSlots.clear();
    },
  };
}

function divDiff(a: THREE.Node<"float">, b: THREE.Node<"float">, denom: number) {
  return mul(sub(a, b), float(1 / Math.max(1e-4, denom)));
}
