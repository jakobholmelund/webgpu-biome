// Pass 1 (UE 5.9-inspired Hero Arena): Pacific Cathedral River Gorge World.
//
// 100% GPU-resident 2,400 m x 2,400 m arena:
//   - Pass 1: 2048x2048 (~1.17 m/texel) GPU-eroded DEM (64 iterations) + 128-cell sliding
//     CBT micropolygon near-terrain + ~2,500 wall-to-wall 3D Nanite cliff & ledge assemblies.
//   - Pass 2+: Cambium 3D twig forest + per-variant SGGX Nanite voxel assemblies + SO(3) wind.
//   - Pass 3+: Obstacle-aware whitewater river, submerged 3D boulders, reflections & gorge mist.
//   - Pass 4+: Halton-jittered TAA & curated Pacific Gorge lighting moods.
//   - Pass 5+: C2-continuous 3.2 km wingsuit autopilot loop & 60 Hz Retina soak.

import * as THREE from "three/webgpu";
import { vec3 } from "three/tsl";
import { ROCK_SPECIES } from "webgpu-rocks";
import { createAtmosphere } from "webgpu-trees";
import { type BiomeCanopy, bakeCanopyCpu, createCanopyMap } from "../canopy.ts";
import { type BiomeCbtBridge, createBiomeCbtBridge } from "../cbtTerrain.ts";
import { type BiomeClusterBridge, createBiomeClusterBridge } from "../cluster-bridge.ts";
import { type BiomeCbtDetail, type BiomeClusterDetail, DEFAULT_CLUSTER_DETAIL, cbtDetailForTier } from "../detail.ts";
import { makeSharedNoiseTexture } from "../ground.ts";
import type { BiomePostShadowView } from "../post.ts";
import type { BiomeShadows } from "../shadows.ts";
import { createEndlessVsmShadows, type EndlessVsmShadows } from "./vsmWorldShadows.ts";
import {
  type CloudFormationId,
  SKY_HDR_GAIN,
  SKY_PRESETS,
  type SkyPresetId,
  computeSunDirection,
  createEndlessVolumetricSky,
  type EndlessVolumetricSky,
} from "./volumetricSky.ts";
import {
  type HeroGorgeForestSystem,
  createHeroGorgeForest,
} from "./heroGorgeForest.ts";
import {
  type HeroGorgeWaterSystem,
  createHeroGorgeWater,
} from "./heroGorgeWater.ts";
import {
  type HeroGorgeFlightController,
  type HeroGorgeFlightState,
  createHeroGorgeFlightController,
} from "./heroGorgeFlight.ts";
export type { HeroGorgeFlightState };
import {
  HERO_GORGE_CHAPTERS,
  type HeroGorgeChapterId,
  type HeroGorgeChapterSpec,
  type HeroGorgeDem,
  HERO_GORGE_GPU_RES,
  HERO_GORGE_HALF_M,
  HERO_GORGE_SIZE_M,
  bakeHeroGorgeDemGpu,
  buildHeroGorgeCliffAssemblies,
  buildHeroGorgePhotogrammetryAssemblies,
  createHeroGorgeTerrainSystem,
  type HeroGorgeTerrainSystem,
  getHeroGorgeRiverNetwork,
  queryHeroGorgeRiver,
  solveHeroGorgeDemCpu,
} from "./heroGorgeTerrain.ts";
import {
  type HeroGorgePhotogrammetryKit,
  loadHeroGorgePhotogrammetryKit,
} from "./heroGorgePhotogrammetry.ts";
import {
  type HeroGorgeWorldShadows,
  createHeroGorgeWorldShadows,
} from "./heroGorgeShadows.ts";

export type HeroGorgeMoodId = "cathedral-morning" | "golden-gorge" | "pacific-mist";

export interface HeroGorgeWorldOptions {
  seed?: number;
  startChapter?: HeroGorgeChapterId;
  startAglM?: number;
  scans?: boolean;
  cloudSteps?: number;
  mood?: HeroGorgeMoodId;
  gpuRes?: number;
  erosionIterations?: number;
  enableCbt?: boolean;
}

export interface HeroGorgeTelemetry {
  provinceId: HeroGorgeChapterId;
  provinceLabel: string;
  chapterId: HeroGorgeChapterId;
  chapterLabel: string;
  worldX: number;
  worldY: number;
  worldZ: number;
  aglM: number;
  speedMps: number;
  headingDeg: number;
  pitchDeg: number;
  distanceFlownM: number;
  autopilotWeight: number;
  originWorldX: number;
  originWorldZ: number;
  originRecenterCount: number;
  activeTrees: number;
  activeRocks: number;
  activeFlora: number;
  skyPreset: SkyPresetId;
  cloudFormation: CloudFormationId;
  autoWeather: boolean;
  paused: boolean;
  timeS: number;
  atlasResidentTiles: number;
  atlasPendingTiles: number;
  atlasGpuTier: "A" | "B" | "cpu";
  riverSegments: number;
  lakes: number;
  vsmTier: "A" | "B" | "off";
  vsmResidentPages: number;
  demRes: number;
  demGpuEroded: boolean;
  demBakeMs: number;
  mood: HeroGorgeMoodId;
  cbtActive: boolean;
}

export interface HeroGorgeGpuResourceCounts {
  buffers: number;
  textures: number;
  subsystems: {
    terrain: { buffers: number; textures: number };
    cbt: { buffers: number; textures: number };
    clusters: { buffers: number; textures: number };
    sky: { buffers: number; textures: number };
    vsm: { buffers: number; textures: number };
    water?: { buffers: number; textures: number };
    photogrammetry?: { buffers: number; textures: number };
    worldShadows?: { buffers: number; textures: number };
  };
}

export interface HeroGorgePostParams {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  sunElevDeg: number;
  shelterAtCam: number;
  snow: number;
  haze: number;
  shadows: BiomePostShadowView;
}

export interface HeroGorgeWorld {
  readonly object: THREE.Group;
  readonly flight: HeroGorgeFlightState;
  readonly scansReady: Promise<boolean>;
  readonly dem: HeroGorgeDem;
  readonly chapterId: HeroGorgeChapterId;
  prewarmCurrentLocation(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera): Promise<void>;
  update(
    renderer: THREE.WebGPURenderer,
    camera: THREE.PerspectiveCamera,
    dtS: number,
    beforeMainViewRender?: () => void,
  ): HeroGorgeTelemetry;
  jumpToProvince(id: string, aglM?: number): HeroGorgeChapterSpec;
  jumpToChapter(id: HeroGorgeChapterId, aglM?: number): HeroGorgeChapterSpec;
  setCameraPose(worldX: number, worldZ: number, aglM: number, headingRad?: number, pitchRad?: number): void;
  setManualInput(input: { yawRate?: number; pitchRate?: number; verticalDelta?: number; active?: boolean }): void;
  setAutopilot(enabled: boolean): void;
  setSkyPreset(presetId: SkyPresetId): void;
  setFormation(formationId: CloudFormationId): void;
  setAutoWeather(enabled: boolean): void;
  setAltitudeBias(bias: number): void;
  setSpeed(mps: number): void;
  setPaused(paused: boolean): void;
  setMood(mood: HeroGorgeMoodId): void;
  cycleMood(): HeroGorgeMoodId;
  getPostParams(): HeroGorgePostParams;
  getTelemetry(): HeroGorgeTelemetry;
  getGpuResourceCounts(): HeroGorgeGpuResourceCounts;
  dispose(): void;
}

const HERO_GORGE_ROCK_SPECIES = [
  ROCK_SPECIES.alpineSchistCrag,
  ROCK_SPECIES.basaltColumnCrag,
  ROCK_SPECIES.basaltColumnCrag,
  ROCK_SPECIES.basaltColumnCrag,
] as const;

export const HERO_GORGE_MOODS: Readonly<
  Record<
    HeroGorgeMoodId,
    {
      label: string;
      sky: SkyPresetId;
      formation: CloudFormationId;
      wetness: number;
      mist: number;
      coverage: number;
      sunElevDeg: number;
      sunAzDeg: number;
    }
  >
> = {
  "cathedral-morning": {
    label: "Cathedral Morning",
    sky: "daylight-summer",
    formation: "fair-cumulus",
    wetness: 0.26,
    mist: 0.28,
    coverage: 0.50,
    sunElevDeg: 26,
    sunAzDeg: 205,
  },
  "golden-gorge": {
    label: "Golden Gorge",
    sky: "golden-cumulus",
    formation: "fair-cumulus",
    wetness: 0.18,
    mist: 0.34,
    coverage: 0.46,
    sunElevDeg: 13.5,
    sunAzDeg: 226,
  },
  "pacific-mist": {
    label: "Pacific Mist",
    sky: "silver-lining",
    formation: "stratocumulus-sea",
    wetness: 0.78,
    mist: 0.72,
    coverage: 0.70,
    sunElevDeg: 17.5,
    sunAzDeg: 214,
  },
};

export const HERO_GORGE_MOOD_ORDER: readonly HeroGorgeMoodId[] = [
  "cathedral-morning",
  "golden-gorge",
  "pacific-mist",
];

function chapterOf(id: string | undefined): HeroGorgeChapterSpec {
  return HERO_GORGE_CHAPTERS.find((c) => c.id === id) ?? HERO_GORGE_CHAPTERS[0];
}

function makeEmptyShadowAdapter(
  vsm: EndlessVsmShadows,
  getWorldShadows: () => HeroGorgeWorldShadows,
): { adapter: BiomeShadows; dispose(): void } {
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  dummyTex.minFilter = dummyTex.magFilter = THREE.LinearFilter;
  dummyTex.needsUpdate = true;
  const dummyDepth = new THREE.DepthTexture(1, 1);
  dummyDepth.type = THREE.FloatType;
  const dummyRt = new THREE.RenderTarget(1, 1, { depthBuffer: true, depthTexture: dummyDepth });
  const psv = vsm.postShadowView;
  const dummyState = new Uint32Array(16);
  const dummyStateAttr = new THREE.StorageBufferAttribute(dummyState, 1);
  const adapter: BiomeShadows = {
    shadowTex: dummyTex,
    cascadeRt: dummyRt,
    cascadeSampleRt: dummyRt,
    cascadeRenderDepthTex: dummyDepth,
    cascadeSampleDepthTex: dummyDepth,
    cascadeCamera: new THREE.OrthographicCamera(),
    cascadeCullCamera: new THREE.PerspectiveCamera(),
    cascadeViewProj: new THREE.Matrix4(),
    cascadeResolution: 1,
    cascadeEnabled: false,
    cascadeReversedDepth: true,
    vsmEnabled: true,
    vsmPhysicalDepthTex: vsm.vsmPhysicalDepthTex,
    vsmPhysicalRt: dummyRt,
    vsmStateAttr: dummyStateAttr,
    vsmStateData: dummyState,
    vsmPageTableTex: vsm.vsmPageTableTex,
    vsmBasisU: psv.vsmBasisU,
    vsmBasisV: psv.vsmBasisV,
    vsmOrigins: psv.vsmOrigins,
    vsmDepthInfo: psv.vsmDepthInfo,
    vsmCamPos: new THREE.Vector3(),
    vsmCanopyTransmittance: true,
    vsmDebugMode: 0,
    bounds: { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, width: HERO_GORGE_SIZE_M, depth: HERO_GORGE_SIZE_M },
    resolution: 1,
    groundSunAt: (xz, yWorld) => getWorldShadows().sampleGroundAt(xz, yWorld),
    treeSunAt3d: (at) => getWorldShadows().sampleSun3d(at, vec3(0, 1, 0)),
    floraSunAt3d: (at, n) => getWorldShadows().sampleSun3d(at, n ?? vec3(0, 1, 0)),
    woodSunAt3d: (at, n) => getWorldShadows().sampleSun3d(at, n ?? vec3(0, 1, 0)),
    vsmDebugColorAt: () => new THREE.Vector4(0, 0, 0, 0) as unknown as THREE.Node<"vec4">,
    obstacleAt: () => 0 as unknown as THREE.Node<"float">,
    updateCascadeCamera: () => {},
    disableCascade: () => {},
    setObjects: () => {},
    update: () => {},
    setVsmActive: () => {},
    dispose: () => {},
  };
  return {
    adapter,
    dispose: () => {
      dummyTex.dispose();
      dummyDepth.dispose();
      dummyRt.dispose();
      dummyStateAttr.dispose();
    },
  };
}

function nearestChapterOf(x: number, z: number): HeroGorgeChapterSpec {
  let best = HERO_GORGE_CHAPTERS[0];
  let bestD = Infinity;
  for (const ch of HERO_GORGE_CHAPTERS) {
    const d = Math.hypot(x - ch.anchorX, z - ch.anchorZ);
    if (d < bestD) {
      bestD = d;
      best = ch;
    }
  }
  return best;
}

const _camFwd = new THREE.Vector3();
const _sunVec = new THREE.Vector3();
const _sunTint = new THREE.Vector3();
const _shadeTint = new THREE.Vector3();
const _skyZen = new THREE.Vector3();

type BackendAccess = {
  device?: GPUDevice;
  get?: (obj: unknown) => { buffer?: GPUBuffer } | undefined;
};

export function createHeroGorgeWorld(options: HeroGorgeWorldOptions = {}): HeroGorgeWorld {
  const seed = options.seed ?? 202612;
  const scansEnabled = options.scans !== false && typeof window !== "undefined";
  const enableCbt = options.enableCbt === true;
  let activeMood: HeroGorgeMoodId = options.mood ?? "cathedral-morning";
  let activeSkyPreset: SkyPresetId = HERO_GORGE_MOODS[activeMood].sky;
  let activeFormation: CloudFormationId = HERO_GORGE_MOODS[activeMood].formation;
  let autoWeather = true;
  let paused = false;
  let timeS = 0;
  let activeChapter = chapterOf(options.startChapter);
  let disposed = false;

  // Initial synchronous CPU DEM (512x512) so unit tests & frame 0 work before GPU prewarm upgrades to 2048x2048.
  let dem: HeroGorgeDem = solveHeroGorgeDemCpu(seed, 256, 8);
  let gpuDemReady = false;

  const noiseTex = makeSharedNoiseTexture(128);
  const atmosphere = createAtmosphere({
    turbidity: 1.45,
    mie: 0.40,
    mieAnisotropy: 0.64,
    hazeScaleHeight: 1400,
    groundElevation: 45,
    aerialStrength: 0.38,
    sunIntensity: 0.78,
  });
  const vsmShadows: EndlessVsmShadows = createEndlessVsmShadows({
    depthHalfM: 220,
    zHysteresisM: 120,
    maxDistM: 56,
    maxDirtyPagesPerFrame: 1,
    shadowTreeRangeM: 64,
  });
  let terrain!: HeroGorgeTerrainSystem;
  let worldShadows!: HeroGorgeWorldShadows;
  const shadowAdapter = makeEmptyShadowAdapter(vsmShadows, () => worldShadows);
  const sky: EndlessVolumetricSky = createEndlessVolumetricSky({ qualitySteps: options.cloudSteps ?? 34 });

  // Initial blank canopy field (populated cleanly in Pass 2 with real 4,900-tree Cambium stand!)
  const canopy: BiomeCanopy = createCanopyMap(
    bakeCanopyCpu({
      bounds: { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, width: HERO_GORGE_SIZE_M, depth: HERO_GORGE_SIZE_M },
      cell: 16,
      trees: new Float32Array(0),
      species: [],
    }),
  );

  terrain = createHeroGorgeTerrainSystem(dem, {
    noiseTex,
    vsmShadows,
    canopy,
    scans: scansEnabled,
  });
  worldShadows = createHeroGorgeWorldShadows({
    heightTex: terrain.heightTex,
    vsmShadows,
  });
  // Rebuild terrain with worldShadows attached so 4096^2 GPU world shadow cascades bind directly.
  terrain.dispose();
  terrain = createHeroGorgeTerrainSystem(dem, {
    noiseTex,
    vsmShadows,
    worldShadows,
    canopy,
    scans: scansEnabled,
  });
  worldShadows.setHeightTexture(terrain.heightTex);

  // Minimal 1x1 grassMap placeholder for CBT until Pass 2 wires Living Fields grass.
  const emptyGrassMap = { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, nx: 16, nz: 16, cell: HERO_GORGE_SIZE_M / 16, ids: new Uint8Array(16 * 16).fill(255) };
  let cbtBridge: BiomeCbtBridge = createBiomeCbtBridge({
    grid: terrain.substrateGrid,
    substrate: terrain.substrate,
    canopy,
    shadows: shadowAdapter.adapter,
    noiseTex,
    skyLut: atmosphere.skyLut,
    grassMap: emptyGrassMap,
    grassSpecies: [],
    recipeId: "woodlandMeadow",
    bedrockLayer: 4, // basalt!
    scans: scansEnabled,
  });
  cbtBridge.setEnabled(enableCbt);

  const cbtDetail: BiomeCbtDetail = {
    ...cbtDetailForTier("high"),
    enabled: enableCbt,
    targetEdgePx: 3.8,
    maxDepth: 22,
    patchCells: 128,
    displacementScale: 1.0,
  };

  let cliffInstances = buildHeroGorgeCliffAssemblies(dem, seed, 2400);
  let photoKit: HeroGorgePhotogrammetryKit | null = null;
  let forest: HeroGorgeForestSystem | null = null;
  let forestBuilt = false;
  let water: HeroGorgeWaterSystem | null = null;
  const riverNet = getHeroGorgeRiverNetwork();
  const clusterDetail: BiomeClusterDetail = {
    ...DEFAULT_CLUSTER_DETAIL,
    enabled: true,
    voxelTrees: false,
    tau: 1.0,
    enableHiZ: true,
    swThresholdPx: 40,
  };
  const clusterBridge: BiomeClusterBridge = createBiomeClusterBridge({
    species: HERO_GORGE_ROCK_SPECIES,
    instances: cliffInstances,
    voxelTreesEnabled: false,
    lodDistance: 90,
    scans: scansEnabled,
  });
  clusterBridge.setEnabled(true);

  const occluderRt = new THREE.RenderTarget(256, 128, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(256, 128, THREE.FloatType),
  });
  const occluderDepthTex = occluderRt.depthTexture!;
  occluderDepthTex.generateMipmaps = false;

  const sunLight = new THREE.DirectionalLight(0xfff1d6, 3.0);
  sunLight.castShadow = false;
  const hemiLight = new THREE.HemisphereLight(0x88b4e6, 0x3b3528, 0.56);

  const object = new THREE.Group();
  object.name = "hero-gorge-world";
  object.add(sky.skyMesh, terrain.group, cbtBridge.mesh, clusterBridge.mesh, clusterBridge.reflectionGroup, sunLight, hemiLight);

  // C2-continuous closed wingsuit flight loop threading all 5 gorge chapters.
  const flightCtrl: HeroGorgeFlightController = createHeroGorgeFlightController(
    () => dem,
    activeChapter,
    options.startAglM,
  );
  const flight: HeroGorgeFlightState = flightCtrl.state;

  const seatFlightAtChapter = (ch: HeroGorgeChapterSpec, aglOverride?: number) => {
    activeChapter = flightCtrl.jumpToChapter(ch.id, aglOverride);
  };

  const rebuildDemBackedSubsystems = (nextDem: HeroGorgeDem) => {
    dem = nextDem;
    const prevTerrain = terrain;
    const prevCbt = cbtBridge;
    object.remove(prevTerrain.group, prevCbt.mesh);
    prevCbt.dispose();
    prevTerrain.dispose();

    terrain = createHeroGorgeTerrainSystem(dem, {
      noiseTex,
      vsmShadows,
      worldShadows,
      canopy,
      scans: scansEnabled,
    });
    worldShadows.setHeightTexture(terrain.heightTex);
    cbtBridge = createBiomeCbtBridge({
      grid: terrain.substrateGrid,
      substrate: terrain.substrate,
      canopy,
      shadows: shadowAdapter.adapter,
      noiseTex,
      skyLut: atmosphere.skyLut,
      grassMap: emptyGrassMap,
      grassSpecies: [],
      recipeId: "woodlandMeadow",
      bedrockLayer: 4,
      scans: scansEnabled,
    });
    cbtBridge.setEnabled(enableCbt);
    object.add(terrain.group, cbtBridge.mesh);

    cliffInstances = photoKit
      ? buildHeroGorgePhotogrammetryAssemblies(dem, seed, photoKit.assets, 680)
      : buildHeroGorgeCliffAssemblies(dem, seed, 2400);
    clusterBridge.setInstances(cliffInstances);
    vsmShadows.invalidateAll();
    flightCtrl.rebuildForDem(nextDem);
    seatFlightAtChapter(activeChapter, options.startAglM);
  };

  const scansReady = Promise.all([terrain.scansReady, cbtBridge.ready, clusterBridge.ready]).then(
    ([t, c, cl]) => !disposed && Boolean(t || c || cl),
  );

  const getCurrentSunSpec = () => {
    const mood = HERO_GORGE_MOODS[activeMood];
    const preset = SKY_PRESETS[activeSkyPreset];
    const elev = autoWeather ? mood.sunElevDeg : preset.sunElevationDeg;
    const az = autoWeather ? mood.sunAzDeg : preset.sunAzimuthDeg;
    const sd = computeSunDirection(elev, az);
    _sunVec.set(sd[0], sd[1], sd[2]).normalize();
    _sunTint.set(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]);
    if (activeMood === "golden-gorge") {
      _sunTint.set(
        preset.sunColor[0] * 1.26,
        preset.sunColor[1] * 0.96,
        preset.sunColor[2] * 0.68,
      );
      _shadeTint.set(
        preset.skyTint[0] * 0.34 + 0.09,
        preset.skyTint[1] * 0.42 + 0.15,
        preset.skyTint[2] * 0.56 + 0.25,
      );
    } else if (activeMood === "cathedral-morning") {
      _sunTint.set(
        preset.sunColor[0] * 1.08,
        preset.sunColor[1] * 1.04,
        preset.sunColor[2] * 0.98,
      );
      _shadeTint.set(
        preset.skyTint[0] * 0.44 + 0.13,
        preset.skyTint[1] * 0.48 + 0.19,
        preset.skyTint[2] * 0.52 + 0.26,
      );
    } else {
      _shadeTint.set(
        preset.skyTint[0] * 0.48 + 0.16,
        preset.skyTint[1] * 0.50 + 0.22,
        preset.skyTint[2] * 0.52 + 0.27,
      );
    }
    _skyZen.set(preset.skyTint[0] + 0.08, preset.skyTint[1] + 0.14, preset.skyTint[2] + 0.22);
    return { elev, preset, mood };
  };

  const syncCamera = (camera: THREE.PerspectiveCamera) => {
    camera.position.set(flight.worldX, flight.worldY, flight.worldZ);
    camera.rotation.order = "YXZ";
    camera.rotation.set(flight.pitchRad, flight.headingRad, flight.rollRad);
    camera.updateMatrixWorld(true);
    camera.getWorldDirection(_camFwd);
  };

  const getTelemetry = (): HeroGorgeTelemetry => ({
    provinceId: activeChapter.id,
    provinceLabel: activeChapter.label,
    chapterId: activeChapter.id,
    chapterLabel: activeChapter.label,
    worldX: flight.worldX,
    worldY: flight.worldY,
    worldZ: flight.worldZ,
    aglM: flight.aglM,
    speedMps: flight.speedMps,
    headingDeg: ((flight.headingRad * 180) / Math.PI + 360) % 360,
    pitchDeg: (flight.pitchRad * 180) / Math.PI,
    distanceFlownM: flight.distanceFlownM,
    autopilotWeight: flight.autopilotEnabled ? 1 : 0,
    originWorldX: 0,
    originWorldZ: 0,
    originRecenterCount: 0,
    activeTrees: forest?.treeCount ?? 0,
    activeRocks: cliffInstances.length + (forest?.rockCount ?? 0),
    activeFlora: forest?.floraCount ?? 0,
    skyPreset: activeSkyPreset,
    cloudFormation: activeFormation,
    autoWeather,
    paused,
    timeS,
    atlasResidentTiles: 1,
    atlasPendingTiles: 0,
    atlasGpuTier: dem.erodedOnGpu ? "A" : "cpu",
    riverSegments: 1,
    lakes: 1,
    vsmTier: "A",
    vsmResidentPages: vsmShadows.getStats()?.residentPages ?? 0,
    demRes: dem.res,
    demGpuEroded: dem.erodedOnGpu,
    demBakeMs: dem.bakeMs,
    mood: activeMood,
    cbtActive: cbtBridge.getActiveBounds().active,
  });

  const noopTrees = {
    object: new THREE.Object3D(),
    detail: { occlusion: "off", farMode: "dabs", nearPx: 250, farPx: 76, impostorPx: 32, range: 400 },
    setShadowPass: () => {},
    update: () => {},
  };
  const noopRocks = {
    object: new THREE.Object3D(),
    detail: { rangeScale: 1, minScreenPx: 0, frustumCull: true },
    update: () => {},
  };
  const noopFlora = {
    object: new THREE.Object3D(),
    detail: { rangeScale: 1, minScreenPx: 0, frustumCull: true },
    setShadowPass: () => {},
    update: () => {},
  };

  return {
    object,
    flight,
    scansReady,
    get dem() {
      return dem;
    },
    get chapterId() {
      return activeChapter.id;
    },

    async prewarmCurrentLocation(renderer, camera) {
      if (disposed) return;
      const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device;
      if (dev && !gpuDemReady) {
        const [gpuDem, loadedPhotoKit] = await Promise.all([
          bakeHeroGorgeDemGpu(
            dev,
            seed,
            options.gpuRes ?? HERO_GORGE_GPU_RES,
            options.erosionIterations ?? 64,
          ),
          scansEnabled && !photoKit ? loadHeroGorgePhotogrammetryKit(dev) : Promise.resolve(photoKit),
        ]);
        if (disposed) {
          if (loadedPhotoKit && loadedPhotoKit !== photoKit) loadedPhotoKit.dispose();
          return;
        }
        if (loadedPhotoKit && loadedPhotoKit !== photoKit) {
          photoKit = loadedPhotoKit;
          clusterBridge.setCustomRockAssets({
            meshes: photoKit.meshes,
            materials: photoKit.materials,
            albedoArray: photoKit.albedoArray,
            normalArray: photoKit.normalArray,
          });
        }
        gpuDemReady = true;
        rebuildDemBackedSubsystems(gpuDem);
      } else if (dev && scansEnabled && !photoKit) {
        const loadedPhotoKit = await loadHeroGorgePhotogrammetryKit(dev);
        if (disposed) {
          loadedPhotoKit?.dispose();
          return;
        }
        if (loadedPhotoKit) {
          photoKit = loadedPhotoKit;
          clusterBridge.setCustomRockAssets({
            meshes: photoKit.meshes,
            materials: photoKit.materials,
            albedoArray: photoKit.albedoArray,
            normalArray: photoKit.normalArray,
          });
          cliffInstances = buildHeroGorgePhotogrammetryAssemblies(dem, seed, photoKit.assets, 680);
          clusterBridge.setInstances(cliffInstances);
          vsmShadows.invalidateAll();
        }
      }
      if (!forestBuilt) {
        forestBuilt = true;
        const builtForest = await createHeroGorgeForest({
          dem,
          seed,
          canopy,
          heightSource: terrain.substrate,
          groundSample: terrain.substrate.sample,
          groundHeightTex: terrain.substrate.sampleHeightTex,
          treeSunAt3d: shadowAdapter.adapter.treeSunAt3d,
          woodSunAt3d: shadowAdapter.adapter.woodSunAt3d,
          floraSunAt3d: shadowAdapter.adapter.floraSunAt3d,
          rockSunAt: shadowAdapter.adapter.groundSunAt,
          air: (col, at) => atmosphere.air(col, at),
          scans: scansEnabled,
          rockMeshOffset: photoKit ? photoKit.meshes.length : undefined,
        });
        if (disposed) {
          builtForest.dispose();
          return;
        }
        forest = builtForest;
        object.add(forest.group);

        // Rebuild CBT bridge with real Living Fields grassMap & species so foreground matches meadow/duff!
        const prevCbt = cbtBridge;
        object.remove(prevCbt.mesh);
        prevCbt.dispose();
        cbtBridge = createBiomeCbtBridge({
          grid: terrain.substrateGrid,
          substrate: terrain.substrate,
          canopy,
          shadows: shadowAdapter.adapter,
          noiseTex,
          skyLut: atmosphere.skyLut,
          grassMap: forest.plan.grassMap,
          grassSpecies: forest.plan.grassSpecies,
          recipeId: "coastRedwood",
          bedrockLayer: 4,
          scans: scansEnabled,
        });
        cbtBridge.setEnabled(enableCbt);
        object.add(cbtBridge.mesh);

        // Native Cambium -> Cambium-baked Hemi-Octahedral MRT Impostor (`farMode = "impostor"`):
        // disables SGGX voxel cluster trees and per-frame wind bone uploads for zero-warping continuity & 60 fps!
        clusterBridge.setVoxelTreesEnabled(false);
        clusterDetail.voxelTrees = false;
        vsmShadows.invalidateAll();
      }
      if (!water) {
        water = createHeroGorgeWater({
          dem,
          seed,
          noiseTex,
          heightTex: terrain.heightTex,
          macroShadowTex: terrain.macroShadowTex,
          vsmShadows,
          worldShadows,
          groundHeightTex: terrain.substrate.sampleHeightTex,
          skyAt: (xz) => canopy.skyAt(xz),
          tintAt: (xz) => canopy.tintAt(xz),
          sunAt: shadowAdapter.adapter.groundSunAt,
          air: (col, at) => atmosphere.air(col, at),
          scans: scansEnabled,
        });
        object.add(water.group);
      }
      getCurrentSunSpec();
      await Promise.all([
        terrain.scansReady,
        cbtBridge.ready,
        clusterBridge.ready,
        forest ? forest.trees.ready : Promise.resolve(true),
        forest ? forest.flora.ready : Promise.resolve(true),
        forest ? forest.rocks.ready : Promise.resolve(true),
      ]);
      syncCamera(camera);
      worldShadows.updateCameraPos(flight.worldX, flight.worldY, flight.worldZ);
      // Startup-baked 2048^2 16-azimuth GPU horizon sky-occlusion & bent-normal field!
      if (forest) {
        await worldShadows.bakeSkyOcclusion(dev, dem, forest.plan.canopyFields);
        const occBytes = worldShadows.skyOccBytes;
        const occRes = worldShadows.skyOccRes;
        if (occBytes && occRes > 1) {
          const cf = forest.plan.canopyFields;
          const modSky = new Float32Array(cf.sky.length);
          for (let iz = 0; iz < cf.nz; iz++) {
            const wz = cf.z0 + (iz + 0.5) * cf.cell;
            const oy = Math.max(0, Math.min(occRes - 1, Math.round(((wz + HERO_GORGE_HALF_M) / HERO_GORGE_SIZE_M) * (occRes - 1))));
            for (let ix = 0; ix < cf.nx; ix++) {
              const wx = cf.x0 + (ix + 0.5) * cf.cell;
              const ox = Math.max(0, Math.min(occRes - 1, Math.round(((wx + HERO_GORGE_HALF_M) / HERO_GORGE_SIZE_M) * (occRes - 1))));
              const svf = occBytes[(oy * occRes + ox) * 4] / 255;
              const k = iz * cf.nx + ix;
              modSky[k] = cf.sky[k] * (0.50 + 0.53 * svf);
            }
          }
          canopy.update({ ...cf, sky: modSky }, 0.24);
        }
      }
      // Bake static dual-cascade 4096^2 GPU world shadow map once real scans & impostors are ready!
      const baked = worldShadows.bakeIfNeeded(
        renderer,
        _sunVec,
        {
          trees: forest ? forest.trees : null,
          rocks: forest ? forest.rocks : null,
          clusterBridge,
          clusterDetail,
          rockCount: cliffInstances.length,
          demRes: dem.res,
          timeS,
        },
        true,
      );
      if (baked) {
        terrain.setGroundShadowTexture(worldShadows.resolvedGroundShadowTex);
        water?.setGroundShadowTexture(worldShadows.resolvedGroundShadowTex);
      }
    },

    update(renderer, camera, dtS, beforeMainViewRender) {
      if (disposed) return getTelemetry();
      const dt = Math.max(0.001, Math.min(0.05, dtS));

      if (!paused) {
        timeS += dt;
        flightCtrl.step(dt, false);
      }

      activeChapter = nearestChapterOf(flight.worldX, flight.worldZ);
      syncCamera(camera);
      terrain.updateCenter(flight.worldX, flight.worldZ, flight.worldY);

      const { elev, preset, mood } = getCurrentSunSpec();
      atmosphere.update(_sunVec);
      sunLight.position.copy(_sunVec).multiplyScalar(500);
      sunLight.color.setRGB(_sunTint.x, _sunTint.y, _sunTint.z);
      sunLight.intensity = preset.sunIntensity * 1.45;
      hemiLight.color.setRGB(_skyZen.x, _skyZen.y, _skyZen.z);

      sky.update(renderer, camera, {
        timeS,
        camWorldX: flight.worldX,
        camWorldY: flight.worldY,
        camWorldZ: flight.worldZ,
        presetId: activeSkyPreset,
        formationId: activeFormation,
        coverage: mood.coverage,
        valleyMist: mood.mist,
        seed,
      });

      const bsm = sky.getBeerShadowBasis(activeSkyPreset);
      terrain.setSkyViewTexture(sky.skyViewTex, preset.sunColor);
      terrain.setCloudShadowTexture(sky.beerShadowTex, {
        right: bsm.right,
        up: bsm.up,
        halfExtent: bsm.halfExtent,
        halfExtentV: bsm.halfExtentV,
        cloudMidM: 3600,
      });
      terrain.setLighting(_sunVec, _sunTint, _shadeTint, _skyZen, timeS, mood.wetness);
      worldShadows.updateCameraPos(flight.worldX, flight.worldY, flight.worldZ);
      const rebaked = worldShadows.bakeIfNeeded(renderer, _sunVec, {
        trees: forest ? forest.trees : null,
        rocks: forest ? forest.rocks : null,
        clusterBridge,
        clusterDetail,
        rockCount: cliffInstances.length,
        demRes: dem.res,
        timeS,
      });
      if (rebaked) {
        terrain.setGroundShadowTexture(worldShadows.resolvedGroundShadowTex);
        water?.setGroundShadowTexture(worldShadows.resolvedGroundShadowTex);
      } else if (!worldShadows.isBaked) {
        terrain.updateMacroShadow(_sunVec, forest ? forest.plan.packedTrees : null);
      }
      const localRiver = queryHeroGorgeRiver(flight.worldX, flight.worldZ, riverNet);
      terrain.setWaterInfo(localRiver.waterY);

      if (water) {
        water.setSkyViewTexture(sky.skyViewTex);
        water.setBeerShadowTexture(sky.beerShadowTex, {
          right: bsm.right,
          up: bsm.up,
          halfExtent: bsm.halfExtent,
          halfExtentV: bsm.halfExtentV,
          cloudMidM: 3600,
        });
      }

      // Sync environment onto live Cambium trees, flora, rocks, grass & motes.
      if (forest) {
        forest.setEnvironment({
          sunDir: _sunVec,
          sunTint: _sunTint,
          shadeTint: _shadeTint,
          timeS,
          wetness: mood.wetness,
          snow: 0,
        });
      }

      // 1) Mark visible VSM pages FIRST using its 256x128 FloatType terrain depth prepass, and reuse
      // that exact same depth texture for Cluster Hi-Z occlusion + near tree depth culling (zero duplicate prepass!).
      const activeTrees = forest ? forest.trees : noopTrees;
      const activeRocks = forest ? forest.rocks : noopRocks;
      const activeFlora = forest ? forest.flora : noopFlora;
      vsmShadows.markVisiblePages({
        renderer,
        worldObject: object,
        depthScene: terrain.depthScene,
        camera,
        sunDir: [_sunVec.x, _sunVec.y, _sunVec.z],
        hiddenObjects: [
          sky.skyMesh,
          cbtBridge.mesh,
          clusterBridge.mesh,
          clusterBridge.reflectionGroup,
          ...(water ? [water.waterMesh, water.mistMesh] : []),
          ...(forest ? [forest.grass.object, forest.particles.object] : []),
        ],
        trees: activeTrees,
        flora: activeFlora,
      });
      const sharedDepthTex = vsmShadows.getMarkDepthTexture();
      if (!sharedDepthTex) {
        const prevRt = renderer.getRenderTarget();
        renderer.setRenderTarget(occluderRt);
        renderer.clear();
        renderer.render(terrain.depthScene, camera);
        renderer.setRenderTarget(prevRt);
      }
      const activeOccluderDepth = sharedDepthTex ?? occluderDepthTex;

      // 2) Render VSM shadow clipmaps so CBT, trees, flora, rocks & 3D cliffs share live shadows!
      vsmShadows.renderShadowPass({
        renderer,
        worldObject: object,
        camera,
        sunDir: [_sunVec.x, _sunVec.y, _sunVec.z],
        windDirX: -0.96,
        windDirZ: -0.26,
        windSpeed: 3.5,
        timeS,
        originWorldX: 0,
        originWorldZ: 0,
        canopyTex: canopy.canopyTex,
        canopyBoundsLocal: { x0: -HERO_GORGE_HALF_M, z0: -HERO_GORGE_HALF_M, width: HERO_GORGE_SIZE_M, depth: HERO_GORGE_SIZE_M },
        sampleCanopyShelterLocal: (lx, lz) => canopy.sampleCpu(lx, lz).shelter,
        sampleGroundYLocal: (lx, lz) => Math.max(dem.sampleHeight(lx, lz), dem.sampleWaterY(lx, lz)),
        hiddenObjects: [
          sky.skyMesh,
          terrain.group,
          cbtBridge.mesh,
          clusterBridge.mesh,
          clusterBridge.reflectionGroup,
          ...(water ? [water.waterMesh, water.mistMesh] : []),
          ...(forest ? [forest.grass.object, forest.particles.object] : []),
        ],
        trees: activeTrees,
        rocks: activeRocks,
        flora: activeFlora,
        renderExtraShadowBatch: (scratchTex, orthoCam, rev, _clip) => {
          clusterBridge.renderShadowBatch(renderer, scratchTex, orthoCam, rev, { ...clusterDetail, shadowErrorTexels: 7.0 }, 1024);
        },
      });

      // Keep shadowAdapter VSM uniforms synced with live VSM clipmap state for CBT.
      const psv = vsmShadows.postShadowView;
      shadowAdapter.adapter.vsmBasisU.copy(psv.vsmBasisU);
      shadowAdapter.adapter.vsmBasisV.copy(psv.vsmBasisV);
      shadowAdapter.adapter.vsmDepthInfo.copy(psv.vsmDepthInfo);
      for (let ci = 0; ci < psv.vsmOrigins.length && ci < shadowAdapter.adapter.vsmOrigins.length; ci++) {
        shadowAdapter.adapter.vsmOrigins[ci].copy(psv.vsmOrigins[ci]);
      }

      const backend = renderer.backend as unknown as BackendAccess | undefined;
      const vsmStateGpuBuf = backend?.get?.(vsmShadows.vsmStateAttr)?.buffer ?? null;

      // 3) Update near Cambium 3D-twig trees, understory flora, mossy boulders, Living Fields grass & motes (UNJITTERED!).
      if (forest) {
        forest.trees.detail.occlusion = "depth";
        forest.trees.setDepthTexture(activeOccluderDepth);
        forest.trees.update(renderer, camera, timeS);
        forest.rocks.update(renderer, camera);
        forest.flora.update(renderer, camera, timeS);
        forest.grass.update(renderer, camera, timeS);
        forest.particles.update(camera, _sunVec, _sunTint, _shadeTint, [-2.4, 0, -0.7], timeS, 0, 0.25 + mood.mist * 0.45);
      }

      // 4) Update physical whitewater river, 3D submerged boulders, throttled planar reflection & gorge mist (UNJITTERED!).
      if (water) {
        water.updatePlanarReflection(
          renderer,
          camera,
          object,
          [
            water.waterMesh,
            water.mistMesh,
            water.riverRocks.object,
            cbtBridge.mesh,
            clusterBridge.mesh,
            ...(forest ? [forest.trees.object, forest.grass.object, forest.particles.object, forest.flora.object, forest.rocks.object] : []),
          ],
          (cy) => terrain.setReflectionClipY(cy),
          localRiver.waterY,
        );
        water.update(camera, _sunVec, _sunTint, _shadeTint, timeS, mood.mist, mood.wetness, renderer);
      }

      // Apply Halton TAA projection jitter strictly right before main-view CBT, clusters & post.render()
      // so sky clouds, VSM page marking, tree culling, and planar reflections remain 100% unjittered!
      beforeMainViewRender?.();

      // 5) Render sliding 128-cell GPU CBT micropolygon near-terrain & punch hole in outer skirt.
      const cbtEnv = {
        sunDir: [_sunVec.x, _sunVec.y, _sunVec.z] as const,
        sunTint: [_sunTint.x, _sunTint.y, _sunTint.z] as const,
        shadeTint: [_shadeTint.x, _shadeTint.y, _shadeTint.z] as const,
        wetness: mood.wetness,
        snow: 0,
        autumnTurn: 0,
        foliageRetention: 1,
        waterLevel: localRiver.edgeDist < 65 ? localRiver.waterY : -9999,
        cloudOffX: 0,
        cloudOffZ: 0,
        cloudCover: mood.coverage,
        windDirX: -0.96,
        windDirZ: -0.26,
        windSpeed: 3.5,
        windHeadingRad: 4.45,
        hazeScaleHeight: 1600,
        groundElevation: 45,
        aerialStrength: 0.45,
        sunIntensity: preset.sunIntensity,
        betaExt: [0.00028, 0.00034, 0.00046] as const,
        mieAnisotropy: 0.72,
        timeS,
      };
      cbtBridge.renderMainAndFoldHiZ(renderer, camera, cbtEnv, cbtDetail, null, vsmStateGpuBuf);
      const cb = cbtBridge.getActiveBounds();
      terrain.setCbtBounds(cb.cx, cb.cz, cb.half, cb.active);

      // 6) Render wall-to-wall 3D Nanite rock-basalt & crag cliff assemblies with VSM shadows + Hi-Z occlusion!
      const useVsmClusters = Boolean(psv.vsmEnabled);
      clusterBridge.renderMainAndFoldHiZ(
        renderer,
        camera,
        {
          biomeEnv: {
            useBiomePbr: true,
            useScans: scansEnabled,
            useSkyLut: true,
            skyLutLinearHdr: true,
            skyLutGain: SKY_HDR_GAIN,
            sunTint: [_sunTint.x, _sunTint.y, _sunTint.z],
            shadeTint: [_shadeTint.x, _shadeTint.y, _shadeTint.z],
            waterLevel: localRiver.edgeDist < 65 ? localRiver.waterY : -9999,
            moss: 0.92,
            lichen: 0.42,
            wetness: mood.wetness,
            snow: 0,
            hazeScaleHeight: 1600,
            groundElevation: 45,
            aerialStrength: 0.55,
            sunIntensity: preset.sunIntensity,
            betaExt: [0.00028, 0.00034, 0.00046],
            mieAnisotropy: 0.72,
            useShadowMap: true,
            shadowArea: [-HERO_GORGE_HALF_M, -HERO_GORGE_HALF_M, 1 / HERO_GORGE_SIZE_M, 1 / HERO_GORGE_SIZE_M],
            useCascade: false,
            cascadeReversedDepth: useVsmClusters ? psv.cascadeReversedDepth : Boolean((renderer as unknown as { reversedDepthBuffer?: boolean }).reversedDepthBuffer),
            useVsm: useVsmClusters,
            vsmCanopyTransmittance: useVsmClusters,
            vsmBasisU: [psv.vsmBasisU.x, psv.vsmBasisU.y, psv.vsmBasisU.z],
            vsmBasisV: [psv.vsmBasisV.x, psv.vsmBasisV.y, psv.vsmBasisV.z],
            vsmDepthX: psv.vsmDepthInfo.x,
            vsmDepthY: psv.vsmDepthInfo.y,
            vsmOrigins: psv.vsmOrigins.map((v) => [v.x, v.y, v.z, v.w] as const),
          },
          sunDir: [_sunVec.x, _sunVec.y, _sunVec.z],
          skyLut: sky.skyViewTex,
          shadowMap: worldShadows.isBaked ? worldShadows.resolvedGroundShadowTex : terrain.macroShadowTex,
          cascadeDepthTex: useVsmClusters ? (psv.vsmPhysicalDepthTex as THREE.DepthTexture) : null,
          vsmPageTableTex: useVsmClusters ? psv.vsmPageTableTex : null,
        },
        clusterDetail,
        null,
        activeOccluderDepth,
      );
      void elev;

      return getTelemetry();
    },

    jumpToProvince(id, aglM) {
      const ch = chapterOf(id);
      seatFlightAtChapter(ch, aglM);
      return ch;
    },

    jumpToChapter(id, aglM) {
      const ch = chapterOf(id);
      seatFlightAtChapter(ch, aglM);
      return ch;
    },

    setCameraPose(wx, wz, aglM, headingRad, pitchRad) {
      flightCtrl.setCameraPose(wx, wz, aglM, headingRad, pitchRad);
      activeChapter = nearestChapterOf(flight.worldX, flight.worldZ);
    },

    setManualInput(input) {
      flightCtrl.setManualInput(input);
    },

    setAutopilot(enabled) {
      flightCtrl.setAutopilot(enabled);
    },

    setSkyPreset(presetId) {
      activeSkyPreset = presetId;
    },

    setFormation(formationId) {
      activeFormation = formationId;
    },

    setAutoWeather(enabled) {
      autoWeather = Boolean(enabled);
    },

    setAltitudeBias(bias) {
      flightCtrl.setAltitudeBias(bias);
    },

    setSpeed(mps) {
      flightCtrl.setSpeed(mps);
    },

    setPaused(p) {
      paused = Boolean(p);
    },

    setMood(mood) {
      activeMood = mood;
      activeSkyPreset = HERO_GORGE_MOODS[mood].sky;
      activeFormation = HERO_GORGE_MOODS[mood].formation;
    },

    cycleMood() {
      const idx = HERO_GORGE_MOOD_ORDER.indexOf(activeMood);
      const next = HERO_GORGE_MOOD_ORDER[(idx + 1) % HERO_GORGE_MOOD_ORDER.length];
      this.setMood(next);
      return next;
    },

    getPostParams() {
      const { elev, preset, mood } = getCurrentSunSpec();
      const shelterAtCam = canopy.sampleCpu(flight.worldX, flight.worldZ).shelter;
      return {
        sun: _sunVec.clone(),
        sunTint: new THREE.Vector3(preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]),
        sunElevDeg: elev,
        shelterAtCam,
        snow: 0,
        haze: mood.mist,
        shadows: vsmShadows.postShadowView,
      };
    },

    getTelemetry,

    getGpuResourceCounts() {
      const t = terrain.getGpuResourceCounts();
      const c = cbtBridge.getGpuResourceCounts();
      const cl = clusterBridge.getGpuResourceCounts();
      const s = sky.getGpuResourceCounts();
      const v = vsmShadows.getGpuResourceCounts();
      const w = water ? water.getGpuResourceCounts() : { buffers: 0, textures: 0 };
      const p = photoKit ? photoKit.getGpuResourceCounts() : { buffers: 0, textures: 0 };
      const ws = worldShadows.getGpuResourceCounts();
      return {
        buffers: t.buffers + c.buffers + cl.buffers + s.buffers + v.buffers + w.buffers + p.buffers + ws.buffers,
        textures: t.textures + c.textures + cl.textures + s.textures + v.textures + w.textures + p.textures + ws.textures,
        subsystems: {
          terrain: t,
          cbt: { buffers: c.buffers, textures: c.textures },
          clusters: { buffers: cl.buffers, textures: cl.textures },
          sky: { buffers: s.buffers, textures: s.textures },
          vsm: v,
          water: w,
          photogrammetry: p,
          worldShadows: ws,
        },
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clusterBridge.setBoneTransformsBuffer(null, 0);
      if (water) {
        object.remove(water.group);
        water.dispose();
        water = null;
      }
      if (forest) {
        object.remove(forest.group);
        forest.dispose();
        forest = null;
      }
      cbtBridge.dispose();
      clusterBridge.setCustomRockAssets(null);
      clusterBridge.dispose();
      photoKit?.dispose();
      photoKit = null;
      terrain.dispose();
      worldShadows.dispose();
      canopy.dispose();
      sky.dispose();
      atmosphere.skyLut.dispose();
      vsmShadows.dispose();
      shadowAdapter.dispose();
      occluderRt.dispose();
      noiseTex.dispose();
    },
  };
}
