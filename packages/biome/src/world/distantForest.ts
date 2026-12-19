// Pass 3: Volumetric Horizon Forest (`webgpu-clusters` SGGX Trees 230 m -> 1,800 m
// + 6-Layer Wind-Swayed TSL Volumetric Canopy Shells 920 m -> 4,100 m).

import {
  Discard,
  Fn,
  add,
  attribute,
  cameraPosition,
  clamp,
  div,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  mul,
  normalize,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  step,
  sub,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import {
  BONE_UNSKINNED,
  type ClusterInstanceTransform,
  type ClusterTreeMaterial,
  TREE_CROWN_REF_ASPECTS,
} from "webgpu-clusters";
import { ALL_ROCK_SPECIES } from "webgpu-rocks";
import { createBiomeClusterBridge } from "../cluster-bridge.ts";
import { rockArchetypeMeshId } from "../cluster-rocks.ts";
import {
  TREE_CROWN_BROADLEAF_DOME_SLOT,
  TREE_CROWN_CONIFER_SPIRE_SLOT,
  TREE_CROWN_LARCH_OPEN_SLOT,
  TREE_CROWN_PINE_UMBRELLA_SLOT,
  TREE_CROWN_SHRUB_MANTLE_SLOT,
  TREE_CROWN_WEEPING_BIRCH_SLOT,
  TREE_TRUNK_FORK_SLOT,
  TREE_TRUNK_SPIRE_SLOT,
  packTreeMaterialWord,
} from "../cluster-trees.ts";
import { DEFAULT_CLUSTER_DETAIL } from "../detail.ts";
import { makeSharedNoiseTexture } from "../ground.ts";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { SEA_LEVEL_M, sampleMacroField } from "./macro.ts";
import { hash2Vec, hash2f } from "./noise.ts";
import { type Layer2StandTile, type WorldEnvSampler } from "./standSolver.ts";
import { type Layer1TileAtlas } from "./tileAtlas.ts";
import { SKY_HDR_GAIN, sampleSkyViewLutTsl } from "./volumetricSky.ts";
import { type EndlessVsmShadows } from "./vsmWorldShadows.ts";

export interface DistantForestEnv {
  sunDir: readonly [number, number, number];
  sunTint: readonly [number, number, number];
  shadeTint: readonly [number, number, number];
  horizonTint?: readonly [number, number, number];
  wetness?: number;
  snow?: number;
  bsmRight?: readonly [number, number, number];
  bsmUp?: readonly [number, number, number];
  bsmHalfExtentU?: number;
  bsmHalfExtentV?: number;
  bsmCloudMid?: number;
  minTreeRadiusM?: number;
}

export interface DistantForestGpuFrame {
  renderer: THREE.WebGPURenderer;
  camera: THREE.PerspectiveCamera;
  timeS: number;
  windDirX: number;
  windDirZ: number;
  windSpeed?: number;
}

export interface EndlessDistantForestOptions {
  capacity?: number;
  atlas?: Layer1TileAtlas;
  farCanopyTex?: THREE.DataTexture;
  farCanopySpanM?: number;
  noiseTex?: THREE.Texture;
  vsmShadows?: EndlessVsmShadows;
  scans?: boolean;
}

export interface EndlessDistantForest {
  readonly group: THREE.Group;
  readonly mesh: THREE.Object3D;
  readonly shellMesh: THREE.Mesh;
  readonly capacity: number;
  readonly ready: Promise<boolean>;
  readonly activeCount: () => number;
  setAtlasTerrainTexture(tex: THREE.Texture | null): void;
  setSkyViewTexture(tex: THREE.Texture | null): void;
  setBeerShadowTexture(tex: THREE.Texture | null): void;
  renderShadowBatch(
    renderer: THREE.WebGPURenderer,
    targetDepthTex: THREE.DepthTexture,
    orthoCamera: THREE.OrthographicCamera,
    reversedDepth: boolean,
    resolution?: number,
  ): void;
  update(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    atlas: Layer1TileAtlas,
    sampler: WorldEnvSampler,
    getLayer2Tile: (tx: number, tz: number) => Layer2StandTile | null,
    l2CommitVersion: number,
    env: DistantForestEnv,
    force?: boolean,
    gpuFrame?: DistantForestGpuFrame,
  ): void;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

const DEFAULT_CAPACITY = 6400;
const INNER_STEP_M = 16;
const OUTER_STEP_M = 28;
const MIN_RADIUS_M = 170;
const INNER_BAND_MAX_M = 760;
const MAX_CLUSTER_RADIUS_M = 1600;
const MAX_TRUNK_RADIUS_M = 680;
const TILE_SPAN_M = 512;
const MESH_OFFSET_TREES = 4;

const INNER_SHELL_SPEC = { innerHalfM: 576, outerHalfM: 2048, stepM: 32, snapM: 64, skirtDropM: 6 } as const;
const OUTER_SHELL_SPEC = { innerHalfM: 2048, outerHalfM: 4096, stepM: 64, snapM: 128, skirtDropM: 12 } as const;
const SHELL_HEIGHTS = new Float32Array([0.16, 0.32, 0.49, 0.66, 0.83, 1.0]);

const WIND_COHORTS = 8;
const BONES_PER_TREE = 4;
const TOTAL_WIND_BONES = WIND_COHORTS * BONES_PER_TREE;
const BONE_BUFFER_BYTES = TOTAL_WIND_BONES * 32;
const GPU_BUF_STORAGE_DST = 0x0080 | 0x0008;

const ENDLESS_CLUSTER_TREE_MATERIALS: readonly ClusterTreeMaterial[] = [
  // 0: Pacific/montane deep conifer (calibrated to linear webgpu-trees Douglas fir / cedar)
  { leafColor: [0.036, 0.084, 0.024], barkColor: [0.12, 0.08, 0.055], throughTint: [0.12, 0.20, 0.045], sigmaVert: 1.05, undersideFlash: 0.06, transmittance: 0.34 },
  // 1: Alpine open larch (warm olive-emerald needle)
  { leafColor: [0.070, 0.116, 0.028], barkColor: [0.14, 0.10, 0.07], throughTint: [0.20, 0.25, 0.05], sigmaVert: 0.92, undersideFlash: 0.08, transmittance: 0.42 },
  // 2: Warm Mediterranean/canyon pine
  { leafColor: [0.052, 0.094, 0.030], barkColor: [0.17, 0.11, 0.075], throughTint: [0.15, 0.21, 0.05], sigmaVert: 0.88, undersideFlash: 0.08, transmittance: 0.38 },
  // 3: Temperate broadleaf (oak / beech / maple matched to near webgpu-trees foliage)
  { leafColor: [0.074, 0.134, 0.032], barkColor: [0.13, 0.10, 0.07], throughTint: [0.18, 0.28, 0.055], sigmaVert: 0.78, undersideFlash: 0.10, transmittance: 0.46 },
  // 4: Occasional warm russet accent broadleaf
  { leafColor: [0.145, 0.088, 0.026], barkColor: [0.14, 0.10, 0.07], throughTint: [0.25, 0.16, 0.04], sigmaVert: 0.80, undersideFlash: 0.08, transmittance: 0.44 },
  // 5: Pale birch / willow (warm twig undertone so sky fill never turns crowns cyan)
  { leafColor: [0.082, 0.136, 0.034], barkColor: [0.16, 0.15, 0.11], throughTint: [0.20, 0.28, 0.06], sigmaVert: 0.76, undersideFlash: 0.12, transmittance: 0.48 },
  // 6: Mediterranean holm oak / olive maquis
  { leafColor: [0.056, 0.084, 0.032], barkColor: [0.16, 0.12, 0.08], throughTint: [0.12, 0.18, 0.05], sigmaVert: 0.84, undersideFlash: 0.12, transmittance: 0.40 },
  // 7: Riparian cottonwood / canyon shrub
  { leafColor: [0.088, 0.122, 0.036], barkColor: [0.20, 0.16, 0.12], throughTint: [0.19, 0.24, 0.055], sigmaVert: 0.82, undersideFlash: 0.10, transmittance: 0.44 },
];

function buildAnnulusShellGeometry(
  innerHalfM: number,
  outerHalfM: number,
  stepM: number,
  skirtDropM: number,
): {
  geometry: THREE.InstancedBufferGeometry;
  vertexCount: number;
  triangleCount: number;
} {
  const cellsPerHalf = Math.round(outerHalfM / stepM);
  const nPerSide = cellsPerHalf * 2 + 1;
  const innerCells = Math.round(innerHalfM / stepM);
  const minInner = cellsPerHalf - innerCells;
  const maxInner = cellsPerHalf + innerCells;

  const positions: number[] = [];
  const skirts: number[] = [];
  const vertIndex = new Int32Array(nPerSide * nPerSide).fill(-1);

  for (let gz = 0; gz < nPerSide; gz++) {
    const lz = (gz - cellsPerHalf) * stepM;
    for (let gx = 0; gx < nPerSide; gx++) {
      const lx = (gx - cellsPerHalf) * stepM;
      if (innerCells > 0 && gx > minInner && gx < maxInner && gz > minInner && gz < maxInner) {
        continue;
      }
      const isOuter = gx === 0 || gx === nPerSide - 1 || gz === 0 || gz === nPerSide - 1;
      const vid = positions.length / 3;
      vertIndex[gz * nPerSide + gx] = vid;
      positions.push(lx, 0, lz);
      skirts.push(isOuter ? -skirtDropM : 0);
    }
  }

  const indices: number[] = [];
  for (let gz = 0; gz < nPerSide - 1; gz++) {
    for (let gx = 0; gx < nPerSide - 1; gx++) {
      if (innerCells > 0 && gx >= minInner && gx < maxInner && gz >= minInner && gz < maxInner) continue;
      const a = vertIndex[gz * nPerSide + gx];
      const b = vertIndex[gz * nPerSide + (gx + 1)];
      const c = vertIndex[(gz + 1) * nPerSide + gx];
      const d = vertIndex[(gz + 1) * nPerSide + (gx + 1)];
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aSkirt", new THREE.BufferAttribute(Float32Array.from(skirts), 1));
  const shellAttr = new THREE.InstancedBufferAttribute(SHELL_HEIGHTS, 1);
  geo.setAttribute("aShell", shellAttr);
  geo.setIndex(indices);
  geo.instanceCount = SHELL_HEIGHTS.length;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), outerHalfM * 1.5);

  return { geometry: geo, vertexCount: positions.length / 3, triangleCount: indices.length / 3 };
}

/**
 * Create the volumetric horizon forest bridging foreground `webgpu-trees` (0-650 m)
 * out to 4+ km using `webgpu-clusters` SGGX voxel trees (230-1,800 m) and
 * 6-layer wind-swayed TSL volumetric canopy shells (920-4,100 m).
 */
export function createEndlessDistantForest(opts: EndlessDistantForestOptions = {}): EndlessDistantForest {
  const capacity = Math.max(256, opts.capacity ?? DEFAULT_CAPACITY);
  const ownedNoise = !opts.noiseTex;
  const noiseTex = opts.noiseTex ?? makeSharedNoiseTexture(128);

  const placeholderTerrain = new THREE.DataTexture(new Float32Array([10, 0.2, 0.1, 0]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  placeholderTerrain.minFilter = THREE.LinearFilter;
  placeholderTerrain.magFilter = THREE.LinearFilter;
  placeholderTerrain.generateMipmaps = false;
  placeholderTerrain.needsUpdate = true;

  const placeholderFar = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  placeholderFar.minFilter = THREE.LinearFilter;
  placeholderFar.magFilter = THREE.LinearFilter;
  placeholderFar.generateMipmaps = false;
  placeholderFar.needsUpdate = true;

  const placeholderShadow = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  placeholderShadow.minFilter = THREE.LinearFilter;
  placeholderShadow.magFilter = THREE.LinearFilter;
  placeholderShadow.generateMipmaps = false;
  placeholderShadow.needsUpdate = true;

  const placeholderSkyView = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderSkyView.minFilter = THREE.LinearFilter;
  placeholderSkyView.magFilter = THREE.LinearFilter;
  placeholderSkyView.wrapS = THREE.RepeatWrapping;
  placeholderSkyView.wrapT = THREE.ClampToEdgeWrapping;
  placeholderSkyView.generateMipmaps = false;
  placeholderSkyView.needsUpdate = true;

  const placeholderBsm = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderBsm.minFilter = THREE.LinearFilter;
  placeholderBsm.magFilter = THREE.LinearFilter;
  placeholderBsm.wrapS = THREE.ClampToEdgeWrapping;
  placeholderBsm.wrapT = THREE.ClampToEdgeWrapping;
  placeholderBsm.generateMipmaps = false;
  placeholderBsm.needsUpdate = true;

  // 4x4 Reinhard-encoded SkyLUT for `ClusterRenderer` (`enc = lin / (1 + lin)`)
  const clusterSkyData = new Uint8Array(4 * 4 * 4);
  const clusterSkyLutTex = new THREE.DataTexture(clusterSkyData, 4, 4, THREE.RGBAFormat, THREE.UnsignedByteType);
  clusterSkyLutTex.minFilter = THREE.LinearFilter;
  clusterSkyLutTex.magFilter = THREE.LinearFilter;
  clusterSkyLutTex.wrapS = THREE.RepeatWrapping;
  clusterSkyLutTex.wrapT = THREE.ClampToEdgeWrapping;
  clusterSkyLutTex.generateMipmaps = false;
  clusterSkyLutTex.needsUpdate = true;

  const syncClusterSkyLut = (horizLin: readonly [number, number, number], shadeLin: readonly [number, number, number]) => {
    const rows = 4;
    for (let y = 0; y < rows; y++) {
      const t = y / (rows - 1);
      const rLin = Math.max(0.01, Math.min(1.4, (horizLin[0] * (1 - t) + shadeLin[0] * t) * 0.38));
      const gLin = Math.max(0.01, Math.min(1.4, (horizLin[1] * (1 - t) + shadeLin[1] * t) * 0.38));
      const bLin = Math.max(0.01, Math.min(1.4, (horizLin[2] * (1 - t) + shadeLin[2] * t) * 0.38));
      const rEnc = Math.round(Math.min(0.95, rLin / (1 + rLin)) * 255);
      const gEnc = Math.round(Math.min(0.95, gLin / (1 + gLin)) * 255);
      const bEnc = Math.round(Math.min(0.95, bLin / (1 + bLin)) * 255);
      for (let x = 0; x < 4; x++) {
        const p = (y * 4 + x) * 4;
        clusterSkyData[p] = rEnc;
        clusterSkyData[p + 1] = gEnc;
        clusterSkyData[p + 2] = bEnc;
        clusterSkyData[p + 3] = 255;
      }
    }
    clusterSkyLutTex.needsUpdate = true;
  };
  syncClusterSkyLut([0.55, 0.68, 0.88], [0.48, 0.6, 0.82]);

  const rockSpecies = ALL_ROCK_SPECIES.map((sp) => {
    if (sp.id === "redSandstoneLedge") {
      return {
        ...sp,
        baseColor: "#c88660",
        veinColor: "#dfa37d",
        lichenColor: "#ad7252",
        roughness: 0.90,
        mossAffinity: 0,
        lichenAffinity: 0.08,
      };
    }
    if (sp.id === "limestoneKarstLedge") return { ...sp, baseColor: "#c4bca8", veinColor: "#ddd6c5", roughness: 0.76 };
    if (sp.id === "basaltColumnCrag") return { ...sp, baseColor: "#787670", veinColor: "#97948c", roughness: 0.82 };
    if (sp.id === "alpineSchistCrag") return { ...sp, baseColor: "#86847d", veinColor: "#a8a59c", roughness: 0.80 };
    if (sp.id === "coastalGraniteOutcrop") return { ...sp, baseColor: "#989288", veinColor: "#b8b1a4", roughness: 0.78 };
    return sp;
  });
  const clusterBridge = createBiomeClusterBridge({
    species: rockSpecies,
    instances: [],
    treeInstances: [],
    treeMaterials: [...ENDLESS_CLUSTER_TREE_MATERIALS],
    voxelTreesEnabled: true,
    lodDistance: 160,
    scans: false,
  });
  clusterBridge.setEnabled(true);
  clusterBridge.setVoxelTreesEnabled(true);
  clusterBridge.setVoxelHandoff(165, 250, false);

  const findRockSp = (re: RegExp, fallback = 0): number => {
    const idx = ALL_ROCK_SPECIES.findIndex((s) => re.test(s.name));
    return idx >= 0 ? idx : fallback;
  };
  const spSandstoneCliff = findRockSp(/red sandstone/i, 0);
  const spKarstCliff = findRockSp(/limestone karst/i, 0);
  const spBasaltCliff = findRockSp(/columnar basalt/i, 0);
  const spSchistCliff = findRockSp(/alpine schist/i, 0);
  const spCoastalStack = findRockSp(/coastal granite/i, 0);
  const rockMeshIds = ALL_ROCK_SPECIES.map((sp) => rockArchetypeMeshId(sp));

  const clusterDetail = {
    ...DEFAULT_CLUSTER_DETAIL,
    enabled: true,
    voxelTrees: true,
    tau: 1.4,
    shadowErrorTexels: 2.0,
    enableHiZ: true,
    swThresholdPx: 28,
  };

  let activeTerrainTex: THREE.Texture = opts.atlas?.terrainTex ?? placeholderTerrain;
  const activeFarCanopyTex: THREE.Texture = opts.farCanopyTex ?? placeholderFar;
  const atlasSpanM = opts.atlas?.worldSpanM ?? 16384;
  const farSpanM = opts.farCanopySpanM ?? 8192;

  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uCamWorldXZ = uniform(new THREE.Vector2(0, 0));
  const uInnerShellOffset = uniform(new THREE.Vector2(0, 0));
  const uOuterShellOffset = uniform(new THREE.Vector2(0, 0));
  const uSunDirXZ = uniform(new THREE.Vector2(0.55, 0.55));
  const uSunTint = uniform(new THREE.Vector3(1.18, 1.06, 0.88));
  const uShadeTint = uniform(new THREE.Vector3(0.48, 0.6, 0.82));
  const uHorizTint = uniform(new THREE.Vector3(0.55, 0.68, 0.88));
  const uWind = uniform(new THREE.Vector3(1, 0, 2.5));
  const uTime = uniform(0);
  const uInvAtlasSpan = uniform(1 / Math.max(1, atlasSpanM));
  const uInvFarSpan = uniform(1 / Math.max(1, farSpanM));
  const uSkyViewOn = uniform(0);
  const uBsmRight = uniform(new THREE.Vector3(1, 0, 0));
  const uBsmUp = uniform(new THREE.Vector3(0, 1, 0));
  const uBsmParams = uniform(new THREE.Vector4(22000, 22000, 3600, 0));

  let activeSkyViewTex: THREE.Texture = placeholderSkyView;
  let activeBsmTex: THREE.Texture = placeholderBsm;
  const vertexTerrainNodes: THREE.TextureNode[] = [];
  const skyViewTexNodes: THREE.TextureNode[] = [];
  const bsmTexNodes: THREE.TextureNode[] = [];

  const createShellMaterial = (uShellOffset: THREE.Node<"vec2">) => {
    const mat = new THREE.MeshBasicNodeMaterial({
      side: THREE.DoubleSide,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });

    const aShell = attribute("aShell", "float");
    const aSkirt = attribute("aSkirt", "float");
    const shellXZ = add(positionLocal.xz, uShellOffset);
    const wx = add(shellXZ.x, uOrigin.x);
    const wz = add(shellXZ.y, uOrigin.y);
    const uvAtlasV = vec2(mul(wx, uInvAtlasSpan), mul(wz, uInvAtlasSpan));
    const uvFarV = vec2(mul(wx, uInvFarSpan), mul(wz, uInvFarSpan));

    const tSampleV = texture(activeTerrainTex, uvAtlasV);
    vertexTerrainNodes.push(tSampleV);
    const elevV = tSampleV.level(float(0)).r;

    const farSampleV = texture(activeFarCanopyTex, uvFarV).level(float(0));
    const coverV = farSampleV.g;
    const canopyHV = clamp(mul(div(farSampleV.r, max(coverV, float(0.15))), float(45.0)), float(5.0), float(34.0));
    const hasVegV = step(float(0.08), coverV);
    const waveV = add(float(0.96), mul(float(0.04), sin(add(mul(wx, float(0.017)), mul(wz, float(0.013))))));
    const windSpdV = clamp(uWind.z, float(0.2), float(4.5));
    const gustV = add(
      float(0.5),
      mul(
        float(0.5),
        sin(sub(mul(uTime, add(float(0.85), mul(float(0.22), windSpdV))), mul(dot(vec2(wx, wz), uWind.xy), float(0.12)))),
      ),
    );
    const swayV = mul(uWind.xy, mul(mul(add(float(0.04), mul(float(0.06), gustV)), mul(aShell, aShell)), mul(canopyHV, hasVegV)));
    const liftY = mix(float(-6.0), add(mul(mul(canopyHV, aShell), waveV), float(-0.35)), hasVegV);
    mat.positionNode = vec3(add(shellXZ.x, swayV.x), add(elevV, add(liftY, aSkirt)), add(shellXZ.y, swayV.y));

    mat.colorNode = Fn(() => {
      const fragWX = add(positionWorld.x, uOrigin.x);
      const fragWZ = add(positionWorld.z, uOrigin.y);
      const pXZ = vec2(fragWX, fragWZ);
      const fc = texture(activeFarCanopyTex, vec2(mul(fragWX, uInvFarSpan), mul(fragWZ, uInvFarSpan))).level(float(0));
      const cover = fc.g;
      const conif = fc.b;
      const aut = fc.a;

      Discard(cover.lessThan(float(0.08)));

      const fDist = length(sub(pXZ, uCamWorldXZ));
      const fadeIn = smoothstep(float(640), float(980), fDist);
      const fadeOut = sub(float(1), smoothstep(float(3450), float(4050), fDist));
      const envVis = mul(fadeIn, fadeOut);
      Discard(envVis.lessThan(float(0.02)));

      // Non-axis-aligned prime-period rotated sampling eliminates diagonal grid stripes
      const pRotA = vec2(sub(mul(fragWX, float(0.80)), mul(fragWZ, float(0.60))), add(mul(fragWX, float(0.60)), mul(fragWZ, float(0.80))));
      const pRotB = vec2(add(mul(fragWX, float(0.48)), mul(fragWZ, float(0.88))), add(mul(fragWX, float(-0.88)), mul(fragWZ, float(0.48))));
      const mrMacro = texture(noiseTex, div(pRotA, float(173.0))).level(float(0));
      const mrMid = texture(noiseTex, add(div(pRotB, float(47.0)), vec2(0.61, 0.27))).level(float(0));
      const mrFine = texture(noiseTex, add(div(pXZ, float(19.0)), vec2(0.29, 0.73))).level(float(0));
      const stand = add(mul(mrMacro.r, float(0.45)), add(mul(mrMacro.g, float(0.35)), mul(mrMacro.a, float(0.20))));
      const mound = add(mul(mrMid.r, float(0.55)), add(mul(mrMid.g, float(0.30)), mul(mrMid.a, float(0.15))));
      const spire = mul(sub(add(mul(mrFine.r, float(0.52)), mul(mrFine.g, float(0.48))), float(0.5)), float(0.34));
      const maskIn = smoothstep(float(0.08), float(0.52), cover);
      const hField = mul(
        clamp(add(mul(add(mul(stand, float(0.42)), mul(mound, float(0.58))), float(1.22)), spire), float(0), float(1.06)),
        mul(maskIn, envVis),
      );
      Discard(hField.lessThan(mul(aShell, float(0.84))));

      const pRotBSun = vec2(
        add(mul(add(fragWX, mul(uSunDirXZ.x, float(10.0))), float(0.48)), mul(add(fragWZ, mul(uSunDirXZ.y, float(10.0))), float(0.88))),
        add(mul(add(fragWX, mul(uSunDirXZ.x, float(10.0))), float(-0.88)), mul(add(fragWZ, mul(uSunDirXZ.y, float(10.0))), float(0.48))),
      );
      const mrMidSun = texture(noiseTex, add(div(pRotBSun, float(47.0)), vec2(0.61, 0.27))).level(float(0));
      const moundSun = add(mul(mrMidSun.r, float(0.55)), add(mul(mrMidSun.g, float(0.30)), mul(mrMidSun.a, float(0.15))));
      const relief = clamp(mul(sub(mound, moundSun), float(2.8)), float(-1), float(1));

      const conifCol = vec3(0.032, 0.072, 0.034);
      const leafCol = vec3(0.058, 0.112, 0.038);
      const autumnCol = vec3(0.145, 0.092, 0.034);
      const baseCol = mix(mix(leafCol, conifCol, conif), autumnCol, mul(mul(aut, float(0.32)), sub(float(1), conif)));
      const shellCol = mix(mul(baseCol, float(0.48)), mul(baseCol, float(1.16)), smoothstep(float(0.10), float(0.72), aShell));

      // BeerShadowMap cloud shadow sweep across distant shells
      const relBsm = sub(positionWorld, vec3(float(0), uBsmParams.z, float(0)));
      const su = add(mul(dot(relBsm, uBsmRight), div(float(0.5), max(uBsmParams.x, float(1)))), float(0.5));
      const sv = add(mul(dot(relBsm, uBsmUp), div(float(0.5), max(uBsmParams.y, float(1)))), float(0.5));
      const bsmNode = texture(activeBsmTex, clamp(vec2(su, sv), vec2(0.01, 0.01), vec2(0.99, 0.99)));
      bsmTexNodes.push(bsmNode);
      const bsmRaw = bsmNode.level(float(0));
      const cloudShadow = mix(float(1), mix(float(0.50), float(1.0), exp(mul(bsmRaw.z, float(-0.36)))), uBsmParams.w);

      // Upper-crown wind shimmer wave (matching canopyshells.ts)
      const windWave = add(float(0.5), mul(float(0.5), sin(sub(mul(dot(pXZ, uWind.xy), float(0.09)), add(mul(uTime, float(1.1)), mul(mrMacro.r, float(5.0)))))));
      const windMod = add(float(1), mul(sub(windWave, float(0.5)), mul(float(0.14), smoothstep(float(0.45), float(1.0), aShell))));

      const shellAo = mix(float(0.46), float(1.08), aShell);
      const dirRelief = mix(float(0.68), float(1.24), add(mul(relief, float(0.5)), float(0.5)));
      const lit = mul(clamp(add(float(0.58), mul(relief, mul(float(0.30), length(uSunDirXZ)))), float(0), float(1)), cloudShadow);
      const safeSun = clamp(uSunTint, vec3(0.2, 0.2, 0.2), vec3(1.35, 1.25, 1.15));
      const lightCol = mix(mul(uShadeTint, float(0.44)), mul(safeSun, float(0.46)), lit);
      let shaded = mul(mul(shellCol, mul(shellAo, mul(dirRelief, windMod))), lightCol);
      shaded = mix(
        shaded,
        mul(shaded, add(vec3(1.0), mul(safeSun, float(0.16)))),
        mul(max(relief, float(0.0)), mul(float(0.36), mul(cloudShadow, smoothstep(float(0.40), float(1.0), aShell)))),
      );

      const viewVec = sub(positionWorld, cameraPosition);
      const viewDist = length(viewVec);
      const viewDir = viewVec.div(max(viewDist, float(0.001)));
      const skyRayDir = normalize(vec3(viewDir.x, max(viewDir.y, float(0.018)), viewDir.z));
      const skyLutNode = texture(activeSkyViewTex, vec2(0.5, 0.5));
      skyViewTexNodes.push(skyLutNode);
      const lutSkyCol = clamp(sampleSkyViewLutTsl(skyLutNode, skyRayDir), vec3(0.02), vec3(1.6));
      const fogFactor = clamp(sub(float(1), exp(mul(max(float(0), sub(viewDist, float(320))), float(-0.00012)))), float(0), float(0.86));
      const hazeCol = mix(mul(uHorizTint, float(0.46)), lutSkyCol, uSkyViewOn);
      shaded = mix(shaded, hazeCol, fogFactor);
      return shaded;
    })();

    return mat;
  };

  // Build 2 concentric 6-layer volumetric canopy shell meshes (640 m -> 4,096 m)
  const innerShellBuilt = buildAnnulusShellGeometry(
    INNER_SHELL_SPEC.innerHalfM,
    INNER_SHELL_SPEC.outerHalfM,
    INNER_SHELL_SPEC.stepM,
    INNER_SHELL_SPEC.skirtDropM,
  );
  const outerShellBuilt = buildAnnulusShellGeometry(
    OUTER_SHELL_SPEC.innerHalfM,
    OUTER_SHELL_SPEC.outerHalfM,
    OUTER_SHELL_SPEC.stepM,
    OUTER_SHELL_SPEC.skirtDropM,
  );
  const innerShellMat = createShellMaterial(uInnerShellOffset);
  const outerShellMat = createShellMaterial(uOuterShellOffset);

  const shellMesh = new THREE.Mesh(innerShellBuilt.geometry, innerShellMat);
  shellMesh.name = "endless-canopy-shells-inner";
  shellMesh.frustumCulled = false;

  const outerShellMesh = new THREE.Mesh(outerShellBuilt.geometry, outerShellMat);
  outerShellMesh.name = "endless-canopy-shells-outer";
  outerShellMesh.frustumCulled = false;

  const group = new THREE.Group();
  group.name = "endless-distant-forest";
  group.add(clusterBridge.mesh, shellMesh, outerShellMesh);

  let windBoneBuf: GPUBuffer | null = null;
  let windBoneDevice: GPUDevice | null = null;
  const windBoneData = new Float32Array(TOTAL_WIND_BONES * 8);
  const TIER_SWAY = [0.0, 0.14, 0.34, 0.58];

  const ensureAndUploadWindBones = (renderer: THREE.WebGPURenderer, windDirX: number, windDirZ: number, windSpeed: number, timeS: number) => {
    const dev = (renderer.backend as unknown as { device?: GPUDevice } | undefined)?.device;
    if (!dev) return;
    if (!windBoneBuf) {
      windBoneBuf = dev.createBuffer({
        label: "endless-cluster-wind-bones",
        size: BONE_BUFFER_BYTES,
        usage: GPU_BUF_STORAGE_DST,
      });
      windBoneDevice = dev;
      clusterBridge.setBoneTransformsBuffer(windBoneBuf, TOTAL_WIND_BONES);
    }

    const wLen = Math.hypot(windDirX, windDirZ) || 1;
    const wx = windDirX / wLen;
    const wz = windDirZ / wLen;
    const amp = Math.min(1.5, Math.max(0.2, windSpeed / 2.6));

    for (let c = 0; c < WIND_COHORTS; c++) {
      const phase = timeS * (0.75 + 0.18 * amp) + c * 0.7854;
      const gust = 0.5 + 0.5 * Math.sin(phase);
      const swayMag = (0.35 + 0.65 * gust) * Math.sin(phase * 1.15) * amp;
      for (let t = 0; t < BONES_PER_TREE; t++) {
        const o = (c * BONES_PER_TREE + t) * 8;
        windBoneData[o + 0] = 0;
        windBoneData[o + 1] = 0;
        windBoneData[o + 2] = 0;
        windBoneData[o + 3] = 1; // strict identity quaternion (never rotate around world origin)
        windBoneData[o + 4] = wx * swayMag * TIER_SWAY[t];
        windBoneData[o + 5] = 0;
        windBoneData[o + 6] = wz * swayMag * TIER_SWAY[t];
        windBoneData[o + 7] = gust;
      }
    }
    windBoneDevice!.queue.writeBuffer(windBoneBuf, 0, windBoneData);
  };

  let activeCount = 0;
  let lastRockCount = -1;
  let lastCenterX = Infinity;
  let lastCenterZ = Infinity;
  let lastRockCenterX = Infinity;
  let lastRockCenterZ = Infinity;
  let lastOriginX = Infinity;
  let lastOriginZ = Infinity;
  let lastL2CommitVersion = -1;
  let lastMinTreeRadiusM = MIN_RADIUS_M;
  let lastSkyLutKey = "";
  let disposed = false;

  const candidates: Array<{ d2: number; lx: number; gy: number; lz: number; h: number; cr: number; con: number; aut: number; seed: number; cohort: number }> = [];
  const rockCandidates: Array<{ d2: number; lx: number; y: number; lz: number; r: number; h: number; yaw: number; meshId: number; materialId: number }> = [];
  const treeInstancesPool: ClusterInstanceTransform[] = [];
  const rockInstancesPool: ClusterInstanceTransform[] = [];

  return {
    group,
    mesh: group,
    shellMesh,
    capacity,
    ready: clusterBridge.ready,
    activeCount: () => activeCount,
    setAtlasTerrainTexture(tex) {
      if (disposed) return;
      const next = tex ?? placeholderTerrain;
      activeTerrainTex = next;
      for (const n of vertexTerrainNodes) n.value = next;
    },
    setSkyViewTexture(tex) {
      if (disposed) return;
      activeSkyViewTex = tex ?? placeholderSkyView;
      for (const n of skyViewTexNodes) n.value = activeSkyViewTex;
      uSkyViewOn.value = tex ? 1 : 0;
    },
    setBeerShadowTexture(tex) {
      if (disposed) return;
      activeBsmTex = tex ?? placeholderBsm;
      for (const n of bsmTexNodes) n.value = activeBsmTex;
      uBsmParams.value.w = tex ? 1 : 0;
    },
    renderShadowBatch(renderer, targetDepthTex, orthoCamera, reversedDepth, resolution = 1024) {
      if (disposed || activeCount === 0) return;
      clusterBridge.renderShadowBatch(
        renderer,
        targetDepthTex,
        orthoCamera,
        reversedDepth,
        clusterDetail,
        resolution,
        "dynamic",
      );
    },
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, atlas, _sampler, getLayer2Tile, l2CommitVersion, env, force = false, gpuFrame) {
      if (disposed) return;

      uOrigin.value.set(originWorldX, originWorldZ);
      uCamWorldXZ.value.set(camWorldX, camWorldZ);
      const snapInnerWX = Math.round(camWorldX / INNER_SHELL_SPEC.snapM) * INNER_SHELL_SPEC.snapM;
      const snapInnerWZ = Math.round(camWorldZ / INNER_SHELL_SPEC.snapM) * INNER_SHELL_SPEC.snapM;
      uInnerShellOffset.value.set(snapInnerWX - originWorldX, snapInnerWZ - originWorldZ);
      const snapOuterWX = Math.round(camWorldX / OUTER_SHELL_SPEC.snapM) * OUTER_SHELL_SPEC.snapM;
      const snapOuterWZ = Math.round(camWorldZ / OUTER_SHELL_SPEC.snapM) * OUTER_SHELL_SPEC.snapM;
      uOuterShellOffset.value.set(snapOuterWX - originWorldX, snapOuterWZ - originWorldZ);

      const sLen = Math.hypot(env.sunDir[0], env.sunDir[2]) || 1;
      uSunDirXZ.value.set(env.sunDir[0] / sLen, env.sunDir[2] / sLen);
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uShadeTint.value.set(env.shadeTint[0], env.shadeTint[1], env.shadeTint[2]);
      const horiz = env.horizonTint ?? [0.55, 0.68, 0.88];
      uHorizTint.value.set(horiz[0], horiz[1], horiz[2]);
      if (env.bsmRight && env.bsmUp) {
        uBsmRight.value.set(env.bsmRight[0], env.bsmRight[1], env.bsmRight[2]);
        uBsmUp.value.set(env.bsmUp[0], env.bsmUp[1], env.bsmUp[2]);
        uBsmParams.value.x = env.bsmHalfExtentU ?? 22000;
        uBsmParams.value.y = env.bsmHalfExtentV ?? 22000;
        uBsmParams.value.z = env.bsmCloudMid ?? 3600;
      }
      if (gpuFrame) {
        uWind.value.set(gpuFrame.windDirX, gpuFrame.windDirZ, gpuFrame.windSpeed ?? 2.8);
        uTime.value = gpuFrame.timeS;
      }

      const skyKey = `${horiz[0].toFixed(2)},${horiz[1].toFixed(2)},${horiz[2].toFixed(2)}:${env.shadeTint[0].toFixed(2)},${env.shadeTint[1].toFixed(2)}`;
      if (skyKey !== lastSkyLutKey) {
        lastSkyLutKey = skyKey;
        syncClusterSkyLut(horiz, env.shadeTint);
      }

      const moved = Math.hypot(camWorldX - lastCenterX, camWorldZ - lastCenterZ);
      const originChanged = originWorldX !== lastOriginX || originWorldZ !== lastOriginZ;
      const effMinRadius = env.minTreeRadiusM ?? MIN_RADIUS_M;
      const effInnerMax = Math.max(INNER_BAND_MAX_M, effMinRadius + 260);
      const minRadiusChanged = Math.abs(effMinRadius - lastMinTreeRadiusM) >= 24;
      let rebuiltTreesThisFrame = false;
      if (force || originChanged || moved >= 96 || l2CommitVersion !== lastL2CommitVersion || minRadiusChanged) {
        rebuiltTreesThisFrame = true;
        lastCenterX = camWorldX;
        lastCenterZ = camWorldZ;
        lastOriginX = originWorldX;
        lastOriginZ = originWorldZ;
        lastL2CommitVersion = l2CommitVersion;
        lastMinTreeRadiusM = effMinRadius;

        const seed = (atlas.config.seed | 0) || 1337;
        candidates.length = 0;

        const sampleBand = (stepM: number, minRM: number, maxRM: number, crownScaleMult: number, probMult: number, seedSalt: number) => {
          const gxMin = Math.floor((camWorldX - maxRM) / stepM);
          const gxMax = Math.ceil((camWorldX + maxRM) / stepM);
          const gzMin = Math.floor((camWorldZ - maxRM) / stepM);
          const gzMax = Math.ceil((camWorldZ + maxRM) / stepM);
          const rMinSq = minRM * minRM;
          const rMaxSq = maxRM * maxRM;

          for (let gz = gzMin; gz <= gzMax; gz++) {
            for (let gx = gxMin; gx <= gxMax; gx++) {
              const [jx, jz] = hash2Vec(gx, gz, seed + seedSalt);
              const wxCell = (gx + 0.12 + jx * 0.76) * stepM;
              const wzCell = (gz + 0.12 + jz * 0.76) * stepM;
              const dx = wxCell - camWorldX;
              const dz = wzCell - camWorldZ;
              const d2 = dx * dx + dz * dz;
              if (d2 < rMinSq || d2 >= rMaxSq) continue;

              const tx = Math.floor(wxCell / TILE_SPAN_M);
              const tz = Math.floor(wzCell / TILE_SPAN_M);
              const l2 = getLayer2Tile(tx, tz);
              if (!l2) continue;
              const ix = Math.max(0, Math.min(l2.res - 1, Math.floor((wxCell - l2.x0) / l2.cellM)));
              const iz = Math.max(0, Math.min(l2.res - 1, Math.floor((wzCell - l2.z0) / l2.cellM)));
              const k4 = (iz * l2.res + ix) * 4;
              const density = l2.farCanopyData[k4 + 1] / 255;
              if (density < 0.10) continue;

              const prob = hash2f(gx, gz, seed + seedSalt + 37);
              if (prob > density * probMult) continue;

              const l1 = atlas.sampleAt(wxCell, wzCell, false);
              const gy = l1 ? l1.height : l2.groundHeights[iz * l2.res + ix];
              if (gy <= SEA_LEVEL_M + 0.4) continue;

              const rawH = (l2.farCanopyData[k4] / Math.max(0.15, density) / 255) * 45;
              const h = Math.max(7, Math.min(34, rawH * (0.82 + 0.36 * hash2f(gx + 3, gz - 2, seed + 14177))));
              const con = l2.farCanopyData[k4 + 2] / 255;
              const aut = l2.farCanopyData[k4 + 3] / 255;
              const cr = h * (crownScaleMult + (crownScaleMult * 0.39) * (1 - con));

              candidates.push({
                d2,
                lx: wxCell - originWorldX,
                gy: gy - 0.55,
                lz: wzCell - originWorldZ,
                h,
                cr,
                con,
                aut,
                seed: hash2f(gx + 7, gz + 11, seed + 14207),
                cohort: ((gx * 73856093) ^ (gz * 19349663)) & (WIND_COHORTS - 1),
              });
            }
          }
        };

        sampleBand(INNER_STEP_M, effMinRadius, effInnerMax, 0.36, 0.96, 14107);
        sampleBand(OUTER_STEP_M, effInnerMax, MAX_CLUSTER_RADIUS_M + 1, 0.46, 0.92, 14503);

        if (candidates.length > capacity) {
          candidates.sort((a, b) => a.d2 - b.d2);
          candidates.length = capacity;
        }

        const instances = treeInstancesPool;
        instances.length = 0;
        const maxTrunkSq = MAX_TRUNK_RADIUS_M * MAX_TRUNK_RADIUS_M;

        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          let crownSlot = TREE_CROWN_BROADLEAF_DOME_SLOT;
          let trunkSlot = TREE_TRUNK_FORK_SLOT;
          let matSlot = 3;

          if (c.con >= 0.55) {
            if (c.aut >= 0.55) {
              crownSlot = TREE_CROWN_LARCH_OPEN_SLOT;
              trunkSlot = TREE_TRUNK_SPIRE_SLOT;
              matSlot = 1;
            } else if (c.h < 18 && c.seed > 0.45) {
              crownSlot = TREE_CROWN_PINE_UMBRELLA_SLOT;
              trunkSlot = TREE_TRUNK_FORK_SLOT;
              matSlot = 2;
            } else {
              crownSlot = TREE_CROWN_CONIFER_SPIRE_SLOT;
              trunkSlot = TREE_TRUNK_SPIRE_SLOT;
              matSlot = 0;
            }
          } else if (c.h < 10.5) {
            crownSlot = TREE_CROWN_SHRUB_MANTLE_SLOT;
            trunkSlot = TREE_TRUNK_FORK_SLOT;
            matSlot = c.seed > 0.5 ? 6 : 7;
          } else if (c.aut >= 0.72 && c.seed > 0.62) {
            crownSlot = TREE_CROWN_BROADLEAF_DOME_SLOT;
            trunkSlot = TREE_TRUNK_FORK_SLOT;
            matSlot = 4;
          } else if (c.seed > 0.72) {
            crownSlot = TREE_CROWN_WEEPING_BIRCH_SLOT;
            trunkSlot = TREE_TRUNK_FORK_SLOT;
            matSlot = 5;
          } else {
            crownSlot = TREE_CROWN_BROADLEAF_DOME_SLOT;
            trunkSlot = TREE_TRUNK_FORK_SLOT;
            matSlot = 3;
          }

          const tintVar = 0.80 + c.seed * 0.28;
          const matWord = packTreeMaterialWord(matSlot, tintVar, tintVar * (c.aut > 0.25 ? 0.96 : 1.0), tintVar * 0.94);
          const boneBase = c.cohort * BONES_PER_TREE;
          const yaw = c.seed * Math.PI * 2;
          const crownBase = c.h * (c.con >= 0.55 ? 0.22 : 0.34);
          const crownH = Math.max(2.0, c.h - crownBase);
          const refAspect = TREE_CROWN_REF_ASPECTS[crownSlot - 3] ?? 1.25;

          if (c.d2 <= maxTrunkSq && c.h >= 9.0) {
            const trunkH = c.con >= 0.55 ? c.h * 0.86 : c.h * 0.72;
            const trunkR = Math.max(0.14, c.h * 0.022);
            instances.push({
              x: c.lx,
              y: c.gy,
              z: c.lz,
              scale: [trunkR, trunkH, trunkR],
              yaw,
              meshId: MESH_OFFSET_TREES + trunkSlot,
              boneBase,
              socketBoneIdx: 0,
              maxBoneDisp: c.h * 0.08,
              materialId: matWord,
            });
          }

          instances.push({
            x: c.lx,
            y: c.gy + crownBase,
            z: c.lz,
            scale: [c.cr, crownH / refAspect, c.cr],
            yaw,
            meshId: MESH_OFFSET_TREES + crownSlot,
            boneBase,
            socketBoneIdx: BONE_UNSKINNED,
            maxBoneDisp: c.h * 0.08,
            materialId: matWord,
          });
        }

        activeCount = candidates.length;
        clusterBridge.setTreeInstances(instances);
      }

      const movedRock = Math.hypot(camWorldX - lastRockCenterX, camWorldZ - lastRockCenterZ);
      if (force || originChanged || (!rebuiltTreesThisFrame && movedRock >= 192)) {
        lastRockCenterX = camWorldX;
        lastRockCenterZ = camWorldZ;
        const rockSeed = (atlas.config.seed | 0) || 1337;

          // Stream deeply-embedded province-keyed 3D webgpu-clusters cliff ledges & sea-stacks strictly onto steep scarps
          rockCandidates.length = 0;
          const ROCK_STEP_M = 48;
          const ROCK_MIN_R_SQ = 110 * 110;
          const ROCK_MAX_R_M = 1250;
          const ROCK_MAX_R_SQ = ROCK_MAX_R_M * ROCK_MAX_R_M;
          const rgxMin = Math.floor((camWorldX - ROCK_MAX_R_M) / ROCK_STEP_M);
          const rgxMax = Math.ceil((camWorldX + ROCK_MAX_R_M) / ROCK_STEP_M);
          const rgzMin = Math.floor((camWorldZ - ROCK_MAX_R_M) / ROCK_STEP_M);
          const rgzMax = Math.ceil((camWorldZ + ROCK_MAX_R_M) / ROCK_STEP_M);

          for (let gz = rgzMin; gz <= rgzMax; gz++) {
            for (let gx = rgxMin; gx <= rgxMax; gx++) {
              const [rjx, rjz] = hash2Vec(gx, gz, rockSeed + 16217);
              const wxCell = (gx + 0.14 + rjx * 0.72) * ROCK_STEP_M;
              const wzCell = (gz + 0.14 + rjz * 0.72) * ROCK_STEP_M;
              const dx = wxCell - camWorldX;
              const dz = wzCell - camWorldZ;
              const d2 = dx * dx + dz * dz;
              if (d2 < ROCK_MIN_R_SQ || d2 > ROCK_MAX_R_SQ) continue;

              const c0 = atlas.sampleAt(wxCell, wzCell, false);
              if (!c0) continue;
              const cpx = atlas.sampleAt(wxCell + 10, wzCell, false);
              const cpz = atlas.sampleAt(wxCell, wzCell + 10, false);
              const dhdx = ((cpx?.height ?? c0.height) - c0.height) * 0.1;
              const dhdz = ((cpz?.height ?? c0.height) - c0.height) * 0.1;
              const slope = Math.hypot(dhdx, dhdz);

              const isSeaStack = c0.height >= SEA_LEVEL_M - 3.2 && c0.height <= SEA_LEVEL_M + 10.5 && slope >= 0.30;
              const isCliff = c0.height > SEA_LEVEL_M + 3.0 && slope >= 0.96;
              if (!isSeaStack && !isCliff) continue;

              const invS = 1 / Math.max(0.01, slope);
              const strikeX = -dhdz * invS;
              const strikeZ = dhdx * invS;
              if (isCliff && !isSeaStack) {
                const sampleSlopeAt = (sx: number, sz: number): number => {
                  const s0 = atlas.sampleAt(sx, sz, false);
                  if (!s0) return 0;
                  const spx = atlas.sampleAt(sx + 10, sz, false);
                  const spz = atlas.sampleAt(sx, sz + 10, false);
                  return Math.hypot(((spx?.height ?? s0.height) - s0.height) * 0.1, ((spz?.height ?? s0.height) - s0.height) * 0.1);
                };
                if (
                  sampleSlopeAt(wxCell + strikeX * 18, wzCell + strikeZ * 18) < 0.72 ||
                  sampleSlopeAt(wxCell - strikeX * 18, wzCell - strikeZ * 18) < 0.72
                ) {
                  continue;
                }
              }

              const pKeep = hash2f(gx, gz, rockSeed + 16301);
              const slopeKeep = isSeaStack ? 0.50 : 0.42 + 0.45 * Math.min(1, Math.max(0, (slope - 0.96) / 0.52));
              if (pKeep > slopeKeep) continue;

              const macro = sampleMacroField(wxCell, wzCell, atlas.config);
              const seed01 = hash2f(gx + 13, gz - 7, rockSeed + 16411);
              let spIdx = spSchistCliff;
              let rockH = 7.5 + seed01 * 5.5;
              let rockR = 13 + seed01 * 9;

              if (isSeaStack && macro.lithology !== "redSandstone") {
                spIdx = macro.lithology === "limestoneKarst" ? spKarstCliff : spCoastalStack;
                rockH = 7 + seed01 * 6;
                rockR = 9 + seed01 * 6;
              } else if (macro.lithology === "redSandstone") {
                spIdx = spSandstoneCliff;
                rockH = 6.0 + seed01 * 4.2;
                rockR = 14 + seed01 * 8;
              } else if (macro.lithology === "limestoneKarst" || (macro.tempC > 11.5 && macro.precipitation < 0.32)) {
                spIdx = spKarstCliff;
                rockH = 6.5 + seed01 * 4.5;
                rockR = 12 + seed01 * 8;
              } else if (macro.lithology === "basalt" && macro.precipitation > 0.45) {
                spIdx = spBasaltCliff;
                rockH = 8 + seed01 * 5.5;
                rockR = 13 + seed01 * 8;
              } else if (macro.lithology === "glacialSlate" || macro.tempC < 8.5 || c0.height > 120) {
                spIdx = spSchistCliff;
                rockH = 8 + seed01 * 6;
                rockR = 13 + seed01 * 9;
              } else {
                // Avoid dropping lone slabs onto temperate broadleaf valley slopes
                continue;
              }

              // Deeply embed staggered overlapping strike-aligned strata ledges into continuous scarp faces
              const strikeOffsets = isSeaStack ? [0] : [-9, 0, 9];
              for (let si = 0; si < strikeOffsets.length; si++) {
                const sOff = strikeOffsets[si];
                const segX = wxCell + strikeX * sOff;
                const segZ = wzCell + strikeZ * sOff;
                const segC = sOff === 0 ? c0 : atlas.sampleAt(segX, segZ, false);
                if (!segC) continue;
                const segSeed = hash2f(gx + 13 + si * 7, gz - 7 - si * 5, rockSeed + 16411);
                const segH = rockH * (0.78 + segSeed * 0.42);
                const segR = rockR * (0.80 + segSeed * 0.34);
                const perim = segR * 0.65;
                const hpX = atlas.sampleAt(segX + perim, segZ, false)?.height ?? segC.height;
                const hmX = atlas.sampleAt(segX - perim, segZ, false)?.height ?? segC.height;
                const hpZ = atlas.sampleAt(segX, segZ + perim, false)?.height ?? segC.height;
                const hmZ = atlas.sampleAt(segX, segZ - perim, false)?.height ?? segC.height;
                const hMinPerim = Math.min(segC.height, hpX, hmX, hpZ, hmZ);
                const gyEmbed = hMinPerim - segH * (isSeaStack ? 0.52 : 0.72) + (si === 1 ? 0 : (segSeed - 0.5) * 2.2);
                const yaw = Math.atan2(dhdx, dhdz) + Math.PI * 0.5 + (segSeed - 0.5) * 0.45;
                const seedByte = Math.min(255, Math.max(0, Math.round(segSeed * 255)));

                rockCandidates.push({
                  d2,
                  lx: segX - originWorldX,
                  y: gyEmbed,
                  lz: segZ - originWorldZ,
                  r: segR,
                  h: segH,
                  yaw,
                  meshId: rockMeshIds[spIdx] ?? 0,
                  materialId: ((spIdx & 0xff) | (seedByte << 8)) >>> 0,
                });
              }
            }
          }

          if (rockCandidates.length > 72) {
            rockCandidates.sort((a, b) => a.d2 - b.d2);
            rockCandidates.length = 72;
          }
          if (rockCandidates.length > 0 || lastRockCount !== 0) {
            const rockInstances = rockInstancesPool;
            rockInstances.length = 0;
            for (let i = 0; i < rockCandidates.length; i++) {
              const rc = rockCandidates[i];
              rockInstances.push({
                x: rc.lx,
                y: rc.y,
                z: rc.lz,
                scale: [rc.r, rc.h, rc.r * 0.86],
                yaw: rc.yaw,
                meshId: rc.meshId,
                materialId: rc.materialId,
              });
            }
            lastRockCount = rockInstances.length;
            clusterBridge.setInstances(rockInstances);
          }
      }

      if (gpuFrame) {
        ensureAndUploadWindBones(
          gpuFrame.renderer,
          gpuFrame.windDirX,
          gpuFrame.windDirZ,
          gpuFrame.windSpeed ?? 2.8,
          gpuFrame.timeS,
        );
        const vsmView = opts.vsmShadows?.postShadowView;
        const useVsm = Boolean(vsmView?.vsmEnabled);
        const liveSkyReady =
          uSkyViewOn.value > 0.5 &&
          Boolean((activeSkyViewTex as unknown as { sourceTexture?: unknown }).sourceTexture);
        clusterBridge.renderMainAndFoldHiZ(
          gpuFrame.renderer,
          gpuFrame.camera,
          {
            sunDir: env.sunDir,
            skyLut: liveSkyReady ? activeSkyViewTex : clusterSkyLutTex,
            // White placeholderShadow keeps sampleBiomeMacroSun() at 1.0 (avoiding near-camera shelter darkening far stands)
            shadowMap: placeholderShadow,
            cascadeDepthTex: useVsm && vsmView ? (vsmView.vsmPhysicalDepthTex as THREE.DepthTexture) : null,
            vsmPageTableTex: useVsm && vsmView ? vsmView.vsmPageTableTex : null,
            biomeEnv: {
              sunTint: env.sunTint,
              shadeTint: [env.shadeTint[0] * 0.34, env.shadeTint[1] * 0.38, env.shadeTint[2] * 0.34],
              wetness: env.wetness ?? 0.2,
              snow: 0,
              hazeScaleHeight: 1600,
              groundElevation: 0,
              aerialStrength: 0.92,
              skyLutLinearHdr: liveSkyReady,
              skyLutGain: SKY_HDR_GAIN,
              sunIntensity: 1.48,
              betaExt: [0.00017, 0.00018, 0.00020],
              mieAnisotropy: 0.72,
              cascadeReversedDepth: useVsm && vsmView ? vsmView.cascadeReversedDepth : Boolean(gpuFrame.renderer.reversedDepthBuffer),
              useCascade: false,
              useVsm,
              vsmCanopyTransmittance: useVsm,
              vsmBasisU: vsmView ? [vsmView.vsmBasisU.x, vsmView.vsmBasisU.y, vsmView.vsmBasisU.z] : [1, 0, 0],
              vsmBasisV: vsmView ? [vsmView.vsmBasisV.x, vsmView.vsmBasisV.y, vsmView.vsmBasisV.z] : [0, 0, 1],
              vsmDepthX: vsmView ? vsmView.vsmDepthInfo.x : 160,
              vsmDepthY: vsmView ? vsmView.vsmDepthInfo.y : 1 / 320,
              vsmOrigins: vsmView
                ? vsmView.vsmOrigins.map((v) => [v.x, v.y, v.z, v.w] as const)
                : [[0, 0, 1, 1], [0, 0, 2, 0.5], [0, 0, 4, 0.25], [0, 0, 8, 0.125], [0, 0, 16, 0.0625]],
            },
          },
          clusterDetail,
          null,
          null,
        );
      }
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      const crCounts = clusterBridge.getGpuResourceCounts();
      return {
        buffers: 8 + crCounts.buffers + (windBoneBuf ? 1 : 0),
        textures: 6 + (ownedNoise ? 1 : 0) + crCounts.textures,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      windBoneBuf?.destroy();
      windBoneBuf = null;
      windBoneDevice = null;
      clusterBridge.dispose();
      innerShellBuilt.geometry.dispose();
      outerShellBuilt.geometry.dispose();
      innerShellMat.dispose();
      outerShellMat.dispose();
      clusterSkyLutTex.dispose();
      placeholderSkyView.dispose();
      placeholderBsm.dispose();
      placeholderTerrain.dispose();
      placeholderFar.dispose();
      placeholderShadow.dispose();
      if (ownedNoise) noiseTex.dispose();
    },
  };
}
