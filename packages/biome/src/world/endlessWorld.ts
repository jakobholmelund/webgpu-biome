// Phase 6: Endless World Orchestrator (`createEndlessWorld`).
// Streams Layer 0-3 geological, hydrological, and ecological tiles around a quantized FloatingOrigin
// into preallocated `webgpu-trees`, `webgpu-grass`, `webgpu-rocks`, and `webgpu-flora` GPU pools,
// paired with the 4-ring TerrainClipmap, Multi-Elevation RiverWater, Tripmosphere VolumetricSky,
// and Potential-Field FlightDirector.

import * as THREE from "three/webgpu";
import { ALL_FLORA_SPECIES, FLORA_STRIDE, type Flora, createFlora } from "webgpu-flora";
import { ALL_ROCK_SPECIES, ROCK_STRIDE, type Rocks, createRocks } from "webgpu-rocks";
import { DEFAULT_LAYERS, type Grass, createGrass } from "webgpu-grass";
import {
  ALL_SPECIES,
  TREE_STRIDE,
  type TreeGrowthModel,
  type TreeLook,
  type TreeSpecies,
  type Trees,
  createAtmosphere,
  createTrees,
} from "webgpu-trees";
import { type BiomePostShadowView } from "../post.ts";
import { type BiomeParticles, createBiomeParticles } from "../particles.ts";
import { makeSharedNoiseTexture } from "../ground.ts";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { type EndlessVsmShadows, createEndlessVsmShadows } from "./vsmWorldShadows.ts";
import { type EndlessMicroDetail, createEndlessMicroDetail } from "./microDetail.ts";
import { type EndlessRain, createEndlessRain } from "./weatherRain.ts";
import { FLOATING_ORIGIN_STEP_M, FloatingOrigin } from "./floatingOrigin.ts";
import { FlightDirector, type FlightManualInput, type FlightTelemetry } from "./flightDirector.ts";
import {
  type Layer3GroundCouplingTile,
  bakeLayer3GroundCoupling,
  createEndlessGrassSources,
} from "./groundCoupling.ts";
import { type MacroWorldConfig } from "./macro.ts";
import {
  ENDLESS_GPU_TREE_SPECIES,
  PROVINCES,
  type ProvinceAnchor,
  type ProvinceId,
  buildEndlessGrassSpecies,
  dominantProvince,
  mapTreeSpeciesToPalette,
} from "./provinces.ts";
import { type EndlessWaterSystem, createEndlessWaterSystem } from "./riverWater.ts";
import { LruTileCache, tileKey } from "./scheduler.ts";
import {
  LAYER2_TILE_M,
  LAYER3_TILE_M,
  type SolvedLayer3Tile,
  type WorldEnvSampler,
  makeWorldEnvSampler,
  solveLayer3Tile,
} from "./standSolver.ts";
import {
  type EndlessTerrainClipmap,
  FAR_CANOPY_SLOTS_PER_SIDE,
  createEndlessTerrainClipmap,
} from "./terrainClipmap.ts";
import { type EndlessDistantForest, createEndlessDistantForest } from "./distantForest.ts";
import { ATLAS_DEFAULT_SLOTS_PER_SIDE, Layer1TileAtlas } from "./tileAtlas.ts";
import {
  type CloudFormationId,
  SKY_PRESETS,
  type SkyPresetId,
  computeSunDirection,
  createEndlessVolumetricSky,
  type EndlessVolumetricSky,
  selectBiomeCloudState,
} from "./volumetricSky.ts";
import { createWorldWorkerClient } from "./worldWorkerClient.ts";

export interface EndlessWorldOptions {
  /** World seed (default `202612`). */
  seed?: number;
  /** Characteristic ecoregion radius in metres (default `2800`). */
  ecoregionScaleM?: number;
  /** Peak alpine relief in metres above sea level (default `220`). */
  maxReliefM?: number;
  /** Target fraction of ocean coverage in `[0.05, 0.65]` (default `0.24`). */
  seaCoverage?: number;
  /** Prevailing wind heading degrees clockwise from `+z` (default `255`). */
  windHeadingDeg?: number;
  /** Toroidal Layer 1 atlas slots per side (default `16` = 16 km x 16 km; `8` = lightweight). */
  atlasSlotsPerSide?: number;
  /** Tree look (`"real" | "painterly" | "sculpted" | "stylized"`, default `"real"`). */
  look?: TreeLook;
  /** Tree growth model (`"seasonal"` fast boot by default, or `"cambium"`). */
  growthModel?: TreeGrowthModel;
  /** Enable async `.avif` bark/leaf/rock/flora PBR scan loading (default `true` in browser, `false` in Node). */
  scans?: boolean;
  /** Volumetric cloud raymarch quality steps (`48..128`, default `52`). */
  cloudSteps?: number;
  /** Initial world camera `(x, z)` and AGL altitude. */
  startX?: number;
  startZ?: number;
  startAglM?: number;
  startProvince?: ProvinceId;
  /** Initial cruise speed (m/s, default `28`). */
  speedMps?: number;
}

export interface EndlessWorldTelemetry extends FlightTelemetry {
  provinceLabel: string;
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
}

export interface EndlessWorldGpuResourceCounts extends Layer1GpuResourceCounts {
  subsystems: {
    atlas: Layer1GpuResourceCounts;
    clipmap: Layer1GpuResourceCounts;
    distantForest: Layer1GpuResourceCounts;
    water: Layer1GpuResourceCounts;
    sky: Layer1GpuResourceCounts;
    weather: Layer1GpuResourceCounts;
    vsm: Layer1GpuResourceCounts;
    microDetail: Layer1GpuResourceCounts;
  };
}

export interface EndlessWorldPostParams {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  sunElevDeg: number;
  shelterAtCam: number;
  snow: number;
  haze: number;
  shadows: BiomePostShadowView;
}

export interface EndlessWorld {
  readonly object: THREE.Group;
  readonly config: MacroWorldConfig;
  readonly origin: FloatingOrigin;
  readonly atlas: Layer1TileAtlas;
  readonly clipmap: EndlessTerrainClipmap;
  readonly distantForest: EndlessDistantForest;
  readonly water: EndlessWaterSystem;
  readonly sky: EndlessVolumetricSky;
  readonly vsmShadows: EndlessVsmShadows;
  readonly microDetail: EndlessMicroDetail;
  readonly flight: FlightDirector;
  readonly trees: Trees;
  readonly rocks: Rocks;
  readonly flora: Flora;
  readonly grass: Grass;
  readonly scansReady: Promise<boolean>;
  prewarmCurrentLocation(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera): Promise<void>;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, dtS: number): EndlessWorldTelemetry;
  jumpToProvince(provinceId: ProvinceId, aglM?: number): ProvinceAnchor;
  setCameraPose(worldX: number, worldZ: number, aglM: number, headingRad?: number, pitchRad?: number): void;
  setManualInput(input: FlightManualInput): void;
  setAutopilot(enabled: boolean): void;
  setSkyPreset(presetId: SkyPresetId): void;
  setFormation(formationId: CloudFormationId): void;
  setAutoWeather(enabled: boolean): void;
  setAltitudeBias(bias: number): void;
  setSpeed(mps: number): void;
  setPaused(paused: boolean): void;
  getPostParams(): EndlessWorldPostParams;
  getTelemetry(): EndlessWorldTelemetry;
  getGpuResourceCounts(): EndlessWorldGpuResourceCounts;
  dispose(): void;
}

const MAX_TREE_CAPACITY = 3200;
const MAX_ROCK_CAPACITY = 1400;
const MAX_FLORA_CAPACITY = 4200;

function getHandoffBand(canopyCoverScale: number): { r: number; s: number; e: number } {
  if (canopyCoverScale <= 0.38) return { r: 4, s: 390, e: 475 };
  if (canopyCoverScale <= 0.55) return { r: 3, s: 275, e: 345 };
  return { r: 2, s: 195, e: 255 };
}

/**
 * Create a self-contained endless multi-biome WebGPU world ready for orbital/aerial flythrough.
 */
export function createEndlessWorld(options: EndlessWorldOptions = {}): EndlessWorld {
  const config: MacroWorldConfig = {
    seed: ((options.seed ?? 202612) | 0) || 202612,
    ecoregionScaleM: options.ecoregionScaleM ?? 5400,
    maxReliefM: options.maxReliefM ?? 240,
    seaCoverage: options.seaCoverage ?? 0.24,
    windHeadingDeg: options.windHeadingDeg ?? 255,
  };

  const scansEnabled = options.scans ?? typeof window !== "undefined";
  const look: TreeLook = options.look ?? "real";
  const growthModel: TreeGrowthModel = options.growthModel ?? "seasonal";

  const atlas = new Layer1TileAtlas(config, {
    slotsPerSide: options.atlasSlotsPerSide ?? ATLAS_DEFAULT_SLOTS_PER_SIDE,
    maxBakesPerFrame: 2,
    iterations: 14,
    gpuIterations: 24,
    allocateTextures: true,
  });
  const sampler: WorldEnvSampler = makeWorldEnvSampler(atlas);
  const nonBlockingSampler: WorldEnvSampler = {
    sampleLayer1: (x, z) => atlas.sampleAt(x, z, false),
    sampleMacro: (x, z) => sampler.sampleMacro(x, z),
  };

  const flight = new FlightDirector(config, {
    startX: options.startX ?? 240,
    startZ: options.startZ ?? 240,
    startAglM: options.startAglM ?? 18,
    speedMps: options.speedMps ?? 28,
    altitudeBias: 0.42,
  });
  if (options.startProvince) {
    flight.jumpToProvince(options.startProvince, sampler, options.startAglM);
  } else {
    flight.jumpTo(flight.worldX, flight.worldZ, options.startAglM ?? 18, sampler);
  }

  const origin = new FloatingOrigin(flight.worldX, flight.worldZ, FLOATING_ORIGIN_STEP_M, 384);
  const noiseTex = makeSharedNoiseTexture(128);
  const vsmShadows = createEndlessVsmShadows();
  const workerClient = createWorldWorkerClient(config);
  atlas.setWorkerClient(workerClient);
  const clipmap = createEndlessTerrainClipmap(atlas, { scans: scansEnabled, noiseTex, vsmShadows, workerClient });
  const distantForest = createEndlessDistantForest({
    capacity: 6400,
    atlas,
    farCanopyTex: clipmap.farCanopyTex,
    farCanopySpanM: FAR_CANOPY_SLOTS_PER_SIDE * LAYER2_TILE_M,
    noiseTex,
    vsmShadows,
    scans: scansEnabled,
  });
  const water = createEndlessWaterSystem(atlas, 2600, { vsmShadows });
  const sky = createEndlessVolumetricSky({ qualitySteps: options.cloudSteps ?? 40 });
  const microDetail = createEndlessMicroDetail({ noiseTex, vsmShadows, scans: scansEnabled });

  // Build curated active GPU tree species palette & remap table from global ALL_SPECIES indices
  const loadedNameSet = new Set(ENDLESS_GPU_TREE_SPECIES);
  const paletteSpecies: TreeSpecies[] = [];
  const paletteIdxByName = new Map<string, number>();
  for (const name of ENDLESS_GPU_TREE_SPECIES) {
    const found = ALL_SPECIES.find((s) => s.name === name);
    if (found) {
      paletteIdxByName.set(name, paletteSpecies.length);
      paletteSpecies.push(found);
    }
  }
  const speciesIsConifer = Uint8Array.from(paletteSpecies, (sp) =>
    /fir|cedar|larch|spruce|pine|juniper|cypress/i.test(sp.name) ? 1 : 0,
  );
  const remapGlobalTreeSpeciesIdx = new Uint8Array(ALL_SPECIES.length);
  for (let i = 0; i < ALL_SPECIES.length; i++) {
    const resolved = mapTreeSpeciesToPalette(ALL_SPECIES[i].name, loadedNameSet);
    remapGlobalTreeSpeciesIdx[i] = paletteIdxByName.get(resolved) ?? 0;
  }

  // Seed 1 instance per palette species so every GPU variant mesh/slab pre-grows once at startup
  const seedTrees = new Float32Array(paletteSpecies.length * TREE_STRIDE);
  for (let i = 0; i < paletteSpecies.length; i++) {
    const o = i * TREE_STRIDE;
    seedTrees[o] = (i - paletteSpecies.length * 0.5) * 18;
    seedTrees[o + 1] = -200; // hidden underground until first Layer 3 stream upload
    seedTrees[o + 2] = 0;
    seedTrees[o + 3] = i;
    seedTrees[o + 4] = NaN;
    seedTrees[o + 5] = NaN;
    seedTrees[o + 6] = NaN;
    seedTrees[o + 7] = NaN;
    seedTrees[o + 8] = 0;
    seedTrees[o + 9] = 100 + i;
  }

  const atmosphere = createAtmosphere();
  const sunVec = new THREE.Vector3(0.4, 0.7, 0.3);
  const trees = createTrees({
    trees: seedTrees,
    species: paletteSpecies,
    capacity: MAX_TREE_CAPACITY,
    look,
    growthModel,
    variants: { shapes: 1, seeds: 1, stands: false },
    scans: scansEnabled ? {} : false,
    world: { air: (col, at) => atmosphere.air(col, at) },
  });
  trees.detail.farMode = "voxels";
  trees.detail.range = 420;
  trees.detail.occlusion = "canopy";
  trees.detail.nearPx = 250;
  trees.detail.farPx = 76;
  trees.detail.impostorPx = 32;
  trees.detail.windMode = "sway";
  trees.detail.footDetailDist = 26;

  const seedRocks = new Float32Array(ALL_ROCK_SPECIES.length * ROCK_STRIDE);
  for (let i = 0; i < ALL_ROCK_SPECIES.length; i++) {
    seedRocks[i * ROCK_STRIDE] = i * 8;
    seedRocks[i * ROCK_STRIDE + 1] = -200;
    seedRocks[i * ROCK_STRIDE + 2] = 0;
    seedRocks[i * ROCK_STRIDE + 3] = i;
    seedRocks[i * ROCK_STRIDE + 4] = 1.2;
    seedRocks[i * ROCK_STRIDE + 5] = 1.4;
    seedRocks[i * ROCK_STRIDE + 6] = 0;
    seedRocks[i * ROCK_STRIDE + 7] = 10 + i;
  }
  const rocks = createRocks({
    instances: seedRocks,
    species: ALL_ROCK_SPECIES,
    capacity: MAX_ROCK_CAPACITY,
    look: "real",
    scans: scansEnabled,
    detail: { rangeScale: 1.4 },
    variants: 2,
    world: {
      sun: vsmShadows.sunAtRock,
      air: (col, at) => atmosphere.air(col, at),
    },
  });

  const seedFlora = new Float32Array(ALL_FLORA_SPECIES.length * FLORA_STRIDE);
  for (let i = 0; i < ALL_FLORA_SPECIES.length; i++) {
    seedFlora[i * FLORA_STRIDE] = i * 4;
    seedFlora[i * FLORA_STRIDE + 1] = -200;
    seedFlora[i * FLORA_STRIDE + 2] = 0;
    seedFlora[i * FLORA_STRIDE + 3] = i;
    seedFlora[i * FLORA_STRIDE + 4] = 0.5;
    seedFlora[i * FLORA_STRIDE + 5] = 0.6;
    seedFlora[i * FLORA_STRIDE + 6] = 0;
    seedFlora[i * FLORA_STRIDE + 7] = 20 + i;
  }
  const flora = createFlora({
    photographed: true,
    instances: seedFlora,
    species: ALL_FLORA_SPECIES,
    capacity: MAX_FLORA_CAPACITY,
    quality: "medium",
    variants: 2,
    scans: scansEnabled,
    detail: { rangeScale: 1.2 },
    world: {
      sun3d: vsmShadows.sunAt3d,
      air: (col, at) => atmosphere.air(col, at),
    },
  });

  const grassSources = createEndlessGrassSources(320, 160);
  const grassSpecies = buildEndlessGrassSpecies();
  const grass = createGrass({
    height: grassSources.heightSource,
    map: grassSources.mapSource,
    species: grassSpecies,
    noise: noiseTex,
    livingFields: true,
    layers: {
      ...DEFAULT_LAYERS,
      wide: { count: 288, spacing: 0.15, blades: 4, range: 24 },
      far: { count: 272, spacing: 0.48, blades: 8, range: 82 },
      farAhead: 36,
    },
    transitions: {
      heightThinFrom: 34,
      heightThinLeast: 0.65,
      tuftWidthScale: 1.75,
      tuftMinWidth: 0.009,
      tuftWidenMax: 3.5,
      tuftsToGroundStart: 0.76,
      tuftsToGroundEnd: 0.99,
      horizonStart: 56,
      horizonEnd: 84,
    },
  });

  const particles: BiomeParticles = createBiomeParticles({ recipeId: "woodlandMeadow" });
  const rain: EndlessRain = createEndlessRain();

  const sunLight = new THREE.DirectionalLight(0xfff1d6, 3.05);
  sunLight.castShadow = false;
  const hemiLight = new THREE.HemisphereLight(0x88b4e6, 0x3b3528, 0.56);

  const object = new THREE.Group();
  object.name = "endless-biome-world";
  object.add(
    sky.skyMesh,
    clipmap.group,
    distantForest.mesh,
    water.group,
    trees.object,
    rocks.object,
    flora.object,
    grass.object,
    particles.object,
    rain.mesh,
    microDetail.group,
    sunLight,
    hemiLight,
  );

  // Layer 2/3 LRU tile caches for smooth streaming (160 supports 7x7 dense & 9x9 open rings)
  const l3Cache = new LruTileCache<SolvedLayer3Tile>(160);
  const gcCache = new LruTileCache<Layer3GroundCouplingTile>(128);

  const fallbackGcGrass = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < 128 * 128; i++) {
    fallbackGcGrass[i * 4] = 0;
    fallbackGcGrass[i * 4 + 1] = 1;
    fallbackGcGrass[i * 4 + 2] = 128;
    fallbackGcGrass[i * 4 + 3] = 140;
  }
  const fallbackGcTile: Layer3GroundCouplingTile = {
    tx: 0,
    tz: 0,
    x0: 0,
    z0: 0,
    canopyRgba8: new Uint8Array(64 * 64 * 4),
    grassRgba8: fallbackGcGrass,
    grassDensity: new Float32Array(128 * 128).fill(0.5),
    grassVigor: new Float32Array(128 * 128).fill(0.55),
    grassSpeciesIds: new Uint8Array(128 * 128),
    grassNeighbourIds: new Uint8Array(128 * 128).fill(1),
  };

  const getGroundCoupling = (tx: number, tz: number): Layer3GroundCouplingTile => {
    const k = tileKey(tx, tz);
    return gcCache.getOrCreate(k, () => {
      const l3 = l3Cache.getOrCreate(k, () => solveLayer3Tile(tx, tz, sampler, config));
      return bakeLayer3GroundCoupling(l3, sampler, config.seed);
    });
  };

  const peekOrFallbackGroundCoupling = (tx: number, tz: number): Layer3GroundCouplingTile => {
    const k = tileKey(tx, tz);
    const cached = gcCache.get(k);
    if (cached) return cached;
    if (workerClient.isAvailable()) {
      const [l1tx, l1tz] = [Math.floor(tx / 8), Math.floor(tz / 8)];
      if (atlas.getResidentTile(l1tx, l1tz)) workerClient.requestLayer3AndGc(tx, tz);
      return fallbackGcTile;
    }
    return getGroundCoupling(tx, tz);
  };

  const initProvId: ProvinceId = options.startProvince ?? "temperateBroadleafValley";
  const initProvSpec = PROVINCES[initProvId];
  const initBand = getHandoffBand(initProvSpec.canopyCoverScale);

  let activeSkyPreset: SkyPresetId = initProvSpec.clouds.skyPreset;
  let activeFormation: CloudFormationId = initProvSpec.clouds.formation;
  let stableProvince: ProvinceId = initProvId;
  let pendingCandidateProv: ProvinceId = initProvId;
  let pendingCandidateTimeS = 0;
  let currentL3Radius = initBand.r;
  let smoothHandoffHorizStartM = initBand.s;
  let smoothHandoffHorizEndM = initBand.e;
  const initPreset = SKY_PRESETS[activeSkyPreset];
  const initSunDir = computeSunDirection(initPreset.sunElevationDeg, initPreset.sunAzimuthDeg);
  const smoothSunDir: [number, number, number] = [initSunDir[0], initSunDir[1], initSunDir[2]];
  const smoothSunTint: [number, number, number] = [initPreset.sunColor[0], initPreset.sunColor[1], initPreset.sunColor[2]];
  const smoothShadeTint: [number, number, number] = [
    Math.max(0.22, initPreset.skyTint[0] * 3.5 + 0.2),
    Math.max(0.26, initPreset.skyTint[1] * 2.1 + 0.22),
    Math.max(0.36, initPreset.skyTint[2] * 0.8 + 0.28),
  ];
  const smoothHorizonTint: [number, number, number] = [
    Math.min(1.2, initPreset.horizonTint[0] * 0.65),
    Math.min(1.2, initPreset.horizonTint[1] * 0.72),
    Math.min(1.2, initPreset.horizonTint[2] * 0.82),
  ];
  let smoothSunIntensity = initPreset.isNight ? 0.65 : initPreset.sunIntensity * 1.88;
  let smoothHemiIntensity = initPreset.isNight ? 0.30 : activeSkyPreset === "golden-cumulus" ? 0.54 : 0.58;
  let smoothHaze = initProvSpec.clouds.valleyMist;
  let l3Version = 0;
  let autoWeather = true;
  let paused = false;
  let timeS = 0;
  let disposed = false;

  let lastTreeTileKey = "";
  let lastGrassCenterX = Infinity;
  let lastGrassCenterZ = Infinity;
  let lastGrassOriginX = Infinity;
  let lastGrassOriginZ = Infinity;
  let activeTreeCount = 0;
  let activeRockCount = 0;
  let activeFloraCount = 0;
  let grassBakedDone = false;
  let shadowsDirty = true;
  let microDirty = true;
  let l3RingDirty = false;
  let treesRepackedThisFrame = false;
  let gpuAttachAttempted = false;
  let lastShadowSunX = 0;
  let lastShadowSunZ = 0;
  const postSunVec = new THREE.Vector3(0.4, 0.7, 0.3).normalize();
  const postSunTint = new THREE.Vector3(1.18, 1.06, 0.88);
  const postPartSun = new THREE.Vector3();
  const postPartSunTint = new THREE.Vector3();
  const postPartShadeTint = new THREE.Vector3();
  let postSunElevDeg = 35;
  let postShelterAtCam = 0;
  let postSnow = 0;
  let postHaze = 0.25;
  let particlesDisposed = false;

  const packBufTrees = new Float32Array(MAX_TREE_CAPACITY * TREE_STRIDE);
  const packBufLeans = new Float32Array(MAX_TREE_CAPACITY * 2);
  const packBufTints = new Float32Array(MAX_TREE_CAPACITY * 3);
  const packBufRocks = new Float32Array(MAX_ROCK_CAPACITY * ROCK_STRIDE);
  const packBufFlora = new Float32Array(MAX_FLORA_CAPACITY * FLORA_STRIDE);

  // Wire low-altitude 3D tree-crown/trunk obstacle avoidance into FlightDirector
  flight.setObstacleQuery((wx, wz, wy, fwdX, fwdZ) => {
    if (activeTreeCount <= 0) return { steerYaw: 0, liftY: 0 };
    const lx = wx - origin.worldOriginX;
    const lz = wz - origin.worldOriginZ;
    let steerYaw = 0;
    let liftY = 0;
    for (let i = 0; i < activeTreeCount; i++) {
      const o = i * TREE_STRIDE;
      const dx = packBufTrees[o] - lx;
      const dz = packBufTrees[o + 2] - lz;
      const along = dx * fwdX + dz * fwdZ;
      if (along <= 1.0 || along > 44.0) continue;
      const ty = packBufTrees[o + 1];
      if (ty < -100) continue;
      const h = Number.isFinite(packBufTrees[o + 4]) ? packBufTrees[o + 4] : 14;
      const cr = Number.isFinite(packBufTrees[o + 5]) ? packBufTrees[o + 5] : 4.5;
      const topY = ty + h + 3.0;
      if (wy > topY) continue;
      const perpSigned = dx * fwdZ - dz * fwdX;
      const clearance = cr + 4.2;
      if (Math.abs(perpSigned) >= clearance) continue;
      const prox = 1 - along / 44.0;
      const latFrac = 1 - Math.abs(perpSigned) / clearance;
      // Steer away from trunk center; lift gently if surrounded by closed canopy
      steerYaw += (perpSigned >= 0 ? -1 : 1) * prox * latFrac * 0.42;
      liftY = Math.max(liftY, Math.min(16, (topY - wy) * prox * 0.85));
    }
    return { steerYaw, liftY };
  });

  const l1CoordsForL3 = (tx: number, tz: number): [number, number] => [Math.floor(tx / 8), Math.floor(tz / 8)];

  const streamInstancesAroundCamera = (
    camWX: number,
    camWZ: number,
    ox: number,
    oz: number,
    force = false,
    reanchorOnly = false,
  ) => {
    const ctx = Math.floor(camWX / LAYER3_TILE_M);
    const ctz = Math.floor(camWZ / LAYER3_TILE_M);
    const ringR = currentL3Radius;
    const tileSig = `${ctx},${ctz},r${ringR}@${ox},${oz}`;

    // Sort adaptive L3 ring tiles (5x5 dense forests, 9x9 open biomes) nearest to camera first
    const offsets: Array<{ tx: number; tz: number; dx: number; dz: number; d2: number; k: string }> = [];
    for (let dz = -ringR; dz <= ringR; dz++) {
      for (let dx = -ringR; dx <= ringR; dx++) {
        const tx = ctx + dx;
        const tz = ctz + dz;
        const cx = (tx + 0.5) * LAYER3_TILE_M;
        const cz = (tz + 0.5) * LAYER3_TILE_M;
        offsets.push({ tx, tz, dx, dz, d2: (cx - camWX) ** 2 + (cz - camWZ) ** 2, k: tileKey(tx, tz) });
      }
    }
    offsets.sort((a, b) => a.d2 - b.d2);

    treesRepackedThisFrame = false;
    let solvedAnyL3 = false;
    let solvedNearL3 = false;
    let warmedGc = false;
    if (force) {
      for (const o of offsets) {
        if (!l3Cache.has(o.k)) {
          l3Cache.getOrCreate(o.k, () => solveLayer3Tile(o.tx, o.tz, sampler, config));
          solvedAnyL3 = true;
        }
      }
    } else if (!reanchorOnly) {
      if (workerClient.isAvailable()) {
        const completed = workerClient.consumeLayer3AndGc(2);
        for (const item of completed) {
          const ck = tileKey(item.l3.tx, item.l3.tz);
          const hadL3 = l3Cache.has(ck);
          l3Cache.set(ck, item.l3);
          gcCache.set(ck, item.gc);
          if (!hadL3) {
            l3Version++;
            solvedAnyL3 = true;
            if (Math.abs(item.l3.tx - ctx) <= 1 && Math.abs(item.l3.tz - ctz) <= 1) solvedNearL3 = true;
          }
        }
        let reqBudget = 4;
        for (const o of offsets) {
          if (reqBudget <= 0) break;
          const needGc = Math.max(Math.abs(o.dx), Math.abs(o.dz)) <= 2;
          if (l3Cache.has(o.k) && (!needGc || gcCache.has(o.k))) continue;
          const [l1tx, l1tz] = l1CoordsForL3(o.tx, o.tz);
          if (!atlas.getResidentTile(l1tx, l1tz)) continue;
          workerClient.requestLayer3AndGc(o.tx, o.tz);
          reqBudget--;
        }
      } else {
        // Synchronous Node fallback: amortize at most 1 missing Layer 3 tile per frame
        let solvedBudget = 1;
        for (const o of offsets) {
          if (solvedBudget <= 0) break;
          if (l3Cache.has(o.k)) continue;
          const [l1tx, l1tz] = l1CoordsForL3(o.tx, o.tz);
          if (!atlas.getResidentTile(l1tx, l1tz)) continue;
          l3Cache.getOrCreate(o.k, () => solveLayer3Tile(o.tx, o.tz, sampler, config));
          l3Version++;
          solvedBudget--;
          solvedAnyL3 = true;
          if (Math.max(Math.abs(o.dx), Math.abs(o.dz)) <= 1) solvedNearL3 = true;
        }
        if (!solvedAnyL3) {
          for (const o of offsets) {
            if (Math.max(Math.abs(o.dx), Math.abs(o.dz)) > 1) continue;
            if (!l3Cache.has(o.k) || gcCache.has(o.k)) continue;
            const [l1tx, l1tz] = l1CoordsForL3(o.tx, o.tz);
            if (!atlas.getResidentTile(l1tx, l1tz)) continue;
            getGroundCoupling(o.tx, o.tz);
            warmedGc = true;
            break;
          }
        }
      }
    }

    const anyRemainingMissing = offsets.some((o) => !l3Cache.has(o.k));
    const resolvedFinal = solvedAnyL3 && !anyRemainingMissing;
    const fullTileRepack = force || reanchorOnly || tileSig !== lastTreeTileKey || l3RingDirty || solvedNearL3 || resolvedFinal;

    if (fullTileRepack) {
      treesRepackedThisFrame = true;
      lastTreeTileKey = tileSig;
      l3RingDirty = false;

      let tCount = 0;
      let rCount = 0;
      let fCount = 0;
      const maxPackHorizSq = (smoothHandoffHorizEndM + 140) ** 2;

      for (const { tx, tz, k } of offsets) {
        const l3 = force
          ? l3Cache.getOrCreate(k, () => solveLayer3Tile(tx, tz, sampler, config))
          : l3Cache.get(k);
        if (!l3) continue;

        for (let i = 0; i < l3.treeCount && tCount < MAX_TREE_CAPACITY; i++) {
          const srcO = i * TREE_STRIDE;
          const tdx = l3.trees[srcO] - camWX;
          const tdz = l3.trees[srcO + 2] - camWZ;
          if (tdx * tdx + tdz * tdz > maxPackHorizSq) continue;
          const dstO = tCount * TREE_STRIDE;
          packBufTrees[dstO] = l3.trees[srcO] - ox;
          packBufTrees[dstO + 1] = l3.trees[srcO + 1];
          packBufTrees[dstO + 2] = l3.trees[srcO + 2] - oz;
          const gSp = Math.round(l3.trees[srcO + 3]);
          packBufTrees[dstO + 3] = remapGlobalTreeSpeciesIdx[gSp] ?? 0;
          packBufTrees[dstO + 4] = l3.trees[srcO + 4];
          packBufTrees[dstO + 5] = l3.trees[srcO + 5];
          packBufTrees[dstO + 6] = l3.trees[srcO + 6];
          packBufTrees[dstO + 7] = l3.trees[srcO + 7];
          packBufTrees[dstO + 8] = l3.trees[srcO + 8];
          packBufTrees[dstO + 9] = l3.trees[srcO + 9];
          packBufLeans[tCount * 2] = l3.treeLeans[i * 2];
          packBufLeans[tCount * 2 + 1] = l3.treeLeans[i * 2 + 1];
          packBufTints[tCount * 3] = l3.treeTints[i * 3];
          packBufTints[tCount * 3 + 1] = l3.treeTints[i * 3 + 1];
          packBufTints[tCount * 3 + 2] = l3.treeTints[i * 3 + 2];
          tCount++;
        }

        for (let i = 0; i < l3.rockCount && rCount < MAX_ROCK_CAPACITY; i++) {
          const srcO = i * ROCK_STRIDE;
          const dstO = rCount * ROCK_STRIDE;
          packBufRocks[dstO] = l3.rocks[srcO] - ox;
          packBufRocks[dstO + 1] = l3.rocks[srcO + 1];
          packBufRocks[dstO + 2] = l3.rocks[srcO + 2] - oz;
          packBufRocks[dstO + 3] = l3.rocks[srcO + 3];
          packBufRocks[dstO + 4] = l3.rocks[srcO + 4];
          packBufRocks[dstO + 5] = l3.rocks[srcO + 5];
          packBufRocks[dstO + 6] = l3.rocks[srcO + 6];
          packBufRocks[dstO + 7] = l3.rocks[srcO + 7];
          rCount++;
        }

        for (let i = 0; i < l3.floraCount && fCount < MAX_FLORA_CAPACITY; i++) {
          const srcO = i * FLORA_STRIDE;
          const dstO = fCount * FLORA_STRIDE;
          packBufFlora[dstO] = l3.flora[srcO] - ox;
          packBufFlora[dstO + 1] = l3.flora[srcO + 1];
          packBufFlora[dstO + 2] = l3.flora[srcO + 2] - oz;
          packBufFlora[dstO + 3] = l3.flora[srcO + 3];
          packBufFlora[dstO + 4] = l3.flora[srcO + 4];
          packBufFlora[dstO + 5] = l3.flora[srcO + 5];
          packBufFlora[dstO + 6] = l3.flora[srcO + 6];
          packBufFlora[dstO + 7] = l3.flora[srcO + 7];
          fCount++;
        }
      }

      activeTreeCount = tCount;
      activeRockCount = rCount;
      activeFloraCount = fCount;
      shadowsDirty = true;
      microDirty = true;

      trees.setTrees(packBufTrees.subarray(0, tCount * TREE_STRIDE), {
        leans: packBufLeans.subarray(0, tCount * 2),
        tints: packBufTints.subarray(0, tCount * 3),
      });
      vsmShadows.setDynamicCasters(packBufTrees.subarray(0, tCount * TREE_STRIDE), TREE_STRIDE);
      rocks.setInstances(packBufRocks.subarray(0, rCount * ROCK_STRIDE), ALL_ROCK_SPECIES);
      rocks.moved();
      flora.setInstances(packBufFlora.subarray(0, fCount * FLORA_STRIDE), ALL_FLORA_SPECIES);
      if (force) vsmShadows.invalidateAll();
    }

    const grassMovedDist = Math.hypot(camWX - lastGrassCenterX, camWZ - lastGrassCenterZ);
    const grassOriginChanged = ox !== lastGrassOriginX || oz !== lastGrassOriginZ;
    if (force) {
      lastGrassCenterX = camWX;
      lastGrassCenterZ = camWZ;
      lastGrassOriginX = ox;
      lastGrassOriginZ = oz;
      grassSources.updateWindow(camWX, camWZ, ox, oz, sampler, getGroundCoupling);
      grass.moved();
    } else if (grassOriginChanged) {
      lastGrassOriginX = ox;
      lastGrassOriginZ = oz;
      grassSources.recenterOrigin(ox, oz);
      grass.moved();
    } else if (!reanchorOnly && !solvedAnyL3 && !warmedGc && grassMovedDist > 48) {
      const innerGcWarm = offsets.every(
        (o) => Math.max(Math.abs(o.dx), Math.abs(o.dz)) > 1 || gcCache.has(o.k),
      );
      if (innerGcWarm) {
        lastGrassCenterX = camWX;
        lastGrassCenterZ = camWZ;
        grassSources.beginWindow(camWX, camWZ);
      }
    }
    if (!force && grassSources.stepWindow(40, ox, oz, nonBlockingSampler, peekOrFallbackGroundCoupling)) {
      grass.moved();
    }
  };

  const syncUpgradedGpuTiles = (forceReseatNow: boolean): void => {
    const upgraded = atlas.consumeUpgradedTiles();
    if (upgraded.length === 0) return;
    const ctx = Math.floor(flight.worldX / LAYER3_TILE_M);
    const ctz = Math.floor(flight.worldZ / LAYER3_TILE_M);
    let touchedVisibleRing = false;
    for (const { tx: utx, tz: utz } of upgraded) {
      const xMin = utx * 8;
      const zMin = utz * 8;
      for (let dz = 0; dz < 8; dz++) {
        for (let dx = 0; dx < 8; dx++) {
          const lx = xMin + dx;
          const lz = zMin + dz;
          const k = tileKey(lx, lz);
          gcCache.delete(k);
          const l3 = l3Cache.get(k);
          if (l3) {
            // Re-seat resident instances in-place (zero blink-out / zero random reshuffling on GPU erosion finish).
            for (let i = 0; i < l3.treeCount; i++) {
              const o = i * TREE_STRIDE;
              const s = atlas.sampleAt(l3.trees[o], l3.trees[o + 2], false);
              if (s) l3.trees[o + 1] = s.height;
            }
            for (let i = 0; i < l3.rockCount; i++) {
              const o = i * ROCK_STRIDE;
              const s = atlas.sampleAt(l3.rocks[o], l3.rocks[o + 2], false);
              if (s) {
                const hScale = Number.isFinite(l3.rocks[o + 4]) ? l3.rocks[o + 4] : 1.0;
                l3.rocks[o + 1] = s.height - Math.max(0.18, hScale * 0.32);
              }
            }
            for (let i = 0; i < l3.floraCount; i++) {
              const o = i * FLORA_STRIDE;
              const s = atlas.sampleAt(l3.flora[o], l3.flora[o + 2], false);
              if (s) l3.flora[o + 1] = s.height;
            }
            l3Version++;
            if (Math.abs(lx - ctx) <= currentL3Radius && Math.abs(lz - ctz) <= currentL3Radius) {
              touchedVisibleRing = true;
            }
          }
        }
      }
    }
    if (touchedVisibleRing) {
      l3RingDirty = true;
      lastGrassCenterX = Infinity;
      grassSources.beginWindow(flight.worldX, flight.worldZ);
      if (forceReseatNow) {
        streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
        water.rebuildIfNeeded(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      }
    }
  };

  const adjustPoseForClearCorridor = (
    anchorX: number,
    anchorZ: number,
    baseHeading: number,
    aglM: number,
  ): boolean => {
    if (aglM >= 28) return false;
    const isCorridorClear = (wx: number, wz: number, headingRad: number): boolean => {
      const lx = wx - origin.worldOriginX;
      const lz = wz - origin.worldOriginZ;
      const fx = Math.sin(headingRad);
      const fz = Math.cos(headingRad);
      const baseL1 = nonBlockingSampler.sampleLayer1(wx, wz);
      const baseGround = baseL1 ? Math.max(0, Math.max(baseL1.height, baseL1.waterY)) : 0;
      const eyeY = baseGround + aglM;
      for (const d of [14, 28, 44, 52]) {
        const fl1 = nonBlockingSampler.sampleLayer1(wx + fx * d, wz + fz * d);
        if (fl1 && fl1.height > eyeY - 2.5) return false;
      }
      for (let i = 0; i < activeTreeCount; i++) {
        const o = i * TREE_STRIDE;
        const dx = packBufTrees[o] - lx;
        const dz = packBufTrees[o + 2] - lz;
        const th = Number.isFinite(packBufTrees[o + 4]) ? packBufTrees[o + 4] : 18;
        const cr = Number.isFinite(packBufTrees[o + 5]) ? packBufTrees[o + 5] : 5;
        const ty = Number.isFinite(packBufTrees[o + 1]) ? packBufTrees[o + 1] : baseGround;
        if (eyeY > ty + th + 2.5) continue;
        const minR = 15 + cr;
        const d2 = dx * dx + dz * dz;
        if (d2 < minR * minR) return false;
        const along = dx * fx + dz * fz;
        if (along > -3 && along < 46) {
          const perp = Math.abs(dx * fz - dz * fx);
          if (perp < Math.max(12, along * 1.15) + cr + 3) return false;
        }
      }
      return true;
    };

    const headingOffsets = [0, 1, -1, 2, -2, 3, -3, 4];
    for (const rad of [0, 24, 48, 80, 115]) {
      const angles = rad === 0 ? [0] : [0, 1, 2, 3, 4, 5, 6, 7];
      for (const k of angles) {
        const ang = (k / 8) * Math.PI * 2;
        const cx = anchorX + Math.cos(ang) * rad;
        const cz = anchorZ + Math.sin(ang) * rad;
        for (const hOff of headingOffsets) {
          const h = baseHeading + (hOff / 8) * Math.PI * 2;
          if (isCorridorClear(cx, cz, h)) {
            flight.jumpTo(cx, cz, aglM, sampler, h);
            return true;
          }
        }
      }
    }
    // Unbroken tall canopy around anchor: skim cleanly ~5 m above the local 90th-percentile tree tops
    const alx = anchorX - origin.worldOriginX;
    const alz = anchorZ - origin.worldOriginZ;
    const nearHeights: number[] = [];
    for (let i = 0; i < activeTreeCount; i++) {
      const o = i * TREE_STRIDE;
      const dx = packBufTrees[o] - alx;
      const dz = packBufTrees[o + 2] - alz;
      if (dx * dx + dz * dz <= 72 * 72 && Number.isFinite(packBufTrees[o + 4])) {
        nearHeights.push(packBufTrees[o + 4]);
      }
    }
    nearHeights.sort((a, b) => a - b);
    const topH = nearHeights.length > 0 ? nearHeights[Math.min(nearHeights.length - 1, Math.floor(nearHeights.length * 0.9))] : 26;
    flight.jumpTo(anchorX, anchorZ, Math.min(44, Math.max(aglM, topH + 5)), sampler, baseHeading);
    return true;
  };

  // Pre-seed initial resident atlas + Layer 2 far-canopy ring + initial instances around start coordinates
  atlas.enqueueAround(flight.worldX, flight.worldZ, 2);
  atlas.stepQueue(9);
  clipmap.prewarmLayer2Around(flight.worldX, flight.worldZ, 3);
  streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
  water.rebuildIfNeeded(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
  distantForest.update(
    flight.worldX,
    flight.worldZ,
    origin.worldOriginX,
    origin.worldOriginZ,
    atlas,
    sampler,
    (tx, tz) => clipmap.peekLayer2Tile(tx, tz),
    clipmap.getLayer2CommitVersion(),
    {
      sunDir: sky.getSunDirection(activeSkyPreset),
      sunTint: SKY_PRESETS[activeSkyPreset].sunColor,
      shadeTint: [0.48, 0.6, 0.82],
      minTreeRadiusM: smoothHandoffHorizStartM,
      handoffHorizEndM: smoothHandoffHorizEndM,
      getLayer3Tile: (tx, tz) => l3Cache.get(tileKey(tx, tz)),
      l3Version,
    },
    true,
  );

  return {
    object,
    config,
    origin,
    atlas,
    clipmap,
    distantForest,
    water,
    sky,
    vsmShadows,
    microDetail,
    flight,
    trees,
    rocks,
    flora,
    grass,
    scansReady: Promise.all([clipmap.scansReady, distantForest.ready]).then(() => true),
    async prewarmCurrentLocation(renderer, camera) {
      if (disposed) return;
      await Promise.all([clipmap.scansReady, distantForest.ready]);
      if (disposed) return;
      if (!gpuAttachAttempted) {
        gpuAttachAttempted = true;
        const dev = (renderer as unknown as { backend?: { device?: GPUDevice } }).backend?.device;
        if (dev && atlas.attachGpuDevice(dev)) {
          const activeTex = atlas.getActiveTextures();
          if (activeTex.terrain && activeTex.hydro) {
            clipmap.setAtlasTextures(activeTex.terrain, activeTex.hydro);
            distantForest.setAtlasTerrainTexture(activeTex.terrain);
            water.setAtlasTerrainTexture(activeTex.terrain);
          }
        }
      }
      if (atlas.hasGpuDevice()) {
        await atlas.prewarmGpuAround(flight.worldX, flight.worldZ, 2);
        syncUpgradedGpuTiles(true);
      } else {
        atlas.enqueueAround(flight.worldX, flight.worldZ, 2);
        atlas.stepQueue(25);
      }
      if (disposed) return;
      const curTel = flight.getTelemetry();
      flight.jumpTo(flight.worldX, flight.worldZ, curTel.aglM, sampler, flight.headingRad);
      origin.recenterIfNeeded(flight.worldX, flight.worldZ);
      flight.applyToCamera(camera, origin);
      clipmap.prewarmLayer2Around(flight.worldX, flight.worldZ, 4);
      streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      if (adjustPoseForClearCorridor(flight.worldX, flight.worldZ, flight.headingRad, curTel.aglM)) {
        origin.recenterIfNeeded(flight.worldX, flight.worldZ);
        flight.applyToCamera(camera, origin);
        streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      }
      const pwAgl = Math.max(0, flight.getTelemetry().aglM);
      const pwStart3D = Math.hypot(smoothHandoffHorizStartM, pwAgl);
      const pwEnd3D = Math.hypot(smoothHandoffHorizEndM, pwAgl);
      trees.setVoxelHandoff(pwStart3D, pwEnd3D);
      trees.detail.range = Math.round(pwEnd3D * 1.18) + 16;
      distantForest.update(
        flight.worldX,
        flight.worldZ,
        origin.worldOriginX,
        origin.worldOriginZ,
        atlas,
        sampler,
        (tx, tz) => clipmap.peekLayer2Tile(tx, tz),
        clipmap.getLayer2CommitVersion(),
        {
          sunDir: sky.getSunDirection(activeSkyPreset),
          sunTint: SKY_PRESETS[activeSkyPreset].sunColor,
          shadeTint: [0.48, 0.6, 0.82],
          minTreeRadiusM: smoothHandoffHorizStartM,
          handoffHorizEndM: smoothHandoffHorizEndM,
          handoffStart3D: pwStart3D,
          handoffEnd3D: pwEnd3D,
          farFadeStart3D: Math.hypot(1050, pwAgl),
          farFadeEnd3D: Math.hypot(1400, pwAgl),
          getLayer3Tile: (tx, tz) => l3Cache.get(tileKey(tx, tz)),
          l3Version,
        },
        true,
      );
      water.rebuildIfNeeded(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      vsmShadows.invalidateAll();
      const prevPaused = paused;
      paused = true;
      for (let w = 0; w < 2; w++) {
        this.update(renderer, camera, 1 / 60);
      }
      paused = prevPaused;
    },
    update(renderer, camera, dtS) {
      if (disposed) return this.getTelemetry();
      const safeDt = Math.max(0.001, Math.min(0.1, dtS));
      if (!paused) {
        timeS += safeDt;
        const camTx = Math.floor(flight.worldX / 1024);
        const camTz = Math.floor(flight.worldZ / 1024);
        if (!atlas.getResidentTile(camTx, camTz)) {
          if (atlas.hasGpuDevice()) atlas.dispatchImmediateGpuAround(flight.worldX, flight.worldZ, 1);
          else atlas.sampleAt(flight.worldX, flight.worldZ, true);
        }
        flight.step(safeDt, nonBlockingSampler);
      }

      const shift = origin.recenterIfNeeded(flight.worldX, flight.worldZ);
      if (shift.shifted) {
        vsmShadows.invalidateAll();
      }
      flight.applyToCamera(camera, origin);

      if (!gpuAttachAttempted) {
        gpuAttachAttempted = true;
        const dev = (renderer as unknown as { backend?: { device?: GPUDevice } }).backend?.device;
        if (dev && atlas.attachGpuDevice(dev)) {
          const activeTex = atlas.getActiveTextures();
          if (activeTex.terrain && activeTex.hydro) {
            clipmap.setAtlasTextures(activeTex.terrain, activeTex.hydro);
            distantForest.setAtlasTerrainTexture(activeTex.terrain);
            water.setAtlasTerrainTexture(activeTex.terrain);
          }
          atlas.dispatchImmediateGpuAround(flight.worldX, flight.worldZ, 1);
        }
      }

      const fwdX = Math.sin(flight.headingRad);
      const fwdZ = Math.cos(flight.headingRad);
      atlas.enqueueAround(flight.worldX, flight.worldZ, 2, fwdX, fwdZ);
      atlas.stepQueueGpu(24);
      if (workerClient.isAvailable()) {
        const surfs = workerClient.consumeBiomeSurfaces(2);
        for (const s of surfs) atlas.applyBiomeSurfaceRgba8(s.tx, s.tz, s.rgba8);
      }
      syncUpgradedGpuTiles(paused);

      const macroNow = sampler.sampleMacro(flight.worldX, flight.worldZ);
      const l1Now = nonBlockingSampler.sampleLayer1(flight.worldX, flight.worldZ);
      const provSample = dominantProvince({
        tempC: macroNow.tempC,
        precip: macroNow.precipitation,
        continentalness: macroNow.continentalness,
        insolation: 0.55,
        saltSpray: macroNow.saltSpray,
        lithology: macroNow.lithology,
      });
      if (provSample.id === stableProvince) {
        pendingCandidateProv = stableProvince;
        pendingCandidateTimeS = 0;
      } else {
        if (provSample.id === pendingCandidateProv) {
          pendingCandidateTimeS += safeDt;
        } else {
          pendingCandidateProv = provSample.id;
          pendingCandidateTimeS = safeDt;
        }
        const curWeight = provSample.weights[stableProvince] ?? 0;
        if (provSample.weight > curWeight + 0.16 || pendingCandidateTimeS >= 4.0) {
          stableProvince = provSample.id;
          pendingCandidateTimeS = 0;
        }
      }
      const provNow = stableProvince;
      const provSpec = PROVINCES[provNow];
      const targetBand = getHandoffBand(provSpec.canopyCoverScale);
      const envAlpha = 1 - Math.exp(-safeDt * 1.4);
      currentL3Radius = targetBand.r;
      smoothHandoffHorizStartM += (targetBand.s - smoothHandoffHorizStartM) * envAlpha;
      smoothHandoffHorizEndM += (targetBand.e - smoothHandoffHorizEndM) * envAlpha;
      const mood = selectBiomeCloudState(provNow, macroNow.uplift, macroNow.precipitation);

      if (autoWeather) {
        activeSkyPreset = mood.presetId;
        activeFormation = mood.formationId;
      }

      sky.update(renderer, camera, {
        timeS,
        camWorldX: flight.worldX,
        camWorldY: flight.worldY,
        camWorldZ: flight.worldZ,
        presetId: activeSkyPreset,
        formationId: activeFormation,
        coverage: autoWeather ? mood.coverage : undefined,
        valleyMist: mood.valleyMist,
        windAngleDeg: config.windHeadingDeg,
        seed: config.seed,
      });

      const preset = SKY_PRESETS[activeSkyPreset];
      const targetSunDir = computeSunDirection(preset.sunElevationDeg, preset.sunAzimuthDeg);
      const targetSunTint: [number, number, number] = [preset.sunColor[0], preset.sunColor[1], preset.sunColor[2]];
      const targetShadeTint: [number, number, number] = [
        Math.max(0.22, preset.skyTint[0] * 3.5 + 0.2),
        Math.max(0.26, preset.skyTint[1] * 2.1 + 0.22),
        Math.max(0.36, preset.skyTint[2] * 0.8 + 0.28),
      ];
      const targetHorizonTint: [number, number, number] = [
        Math.min(1.2, preset.horizonTint[0] * 0.65),
        Math.min(1.2, preset.horizonTint[1] * 0.72),
        Math.min(1.2, preset.horizonTint[2] * 0.82),
      ];
      const targetSunInt = preset.isNight ? 0.65 : preset.sunIntensity * 1.88;
      const targetHemiInt = preset.isNight ? 0.30 : activeSkyPreset === "golden-cumulus" ? 0.54 : 0.58;

      smoothSunDir[0] = targetSunDir[0];
      smoothSunDir[1] = targetSunDir[1];
      smoothSunDir[2] = targetSunDir[2];
      for (let i = 0; i < 3; i++) {
        smoothSunTint[i] += (targetSunTint[i] - smoothSunTint[i]) * envAlpha;
        smoothShadeTint[i] += (targetShadeTint[i] - smoothShadeTint[i]) * envAlpha;
        smoothHorizonTint[i] += (targetHorizonTint[i] - smoothHorizonTint[i]) * envAlpha;
      }
      const sunDir: [number, number, number] = targetSunDir;
      const sunTint: [number, number, number] = smoothSunTint;
      const shadeTint: [number, number, number] = smoothShadeTint;
      const horizonTint: [number, number, number] = smoothHorizonTint;
      smoothSunIntensity += (targetSunInt - smoothSunIntensity) * envAlpha;
      smoothHemiIntensity += (targetHemiInt - smoothHemiIntensity) * envAlpha;
      smoothHaze += (mood.valleyMist - smoothHaze) * envAlpha;

      atmosphere.update(sunVec.set(sunDir[0], sunDir[1], sunDir[2]));
      sunLight.position.set(sunDir[0] * 200, sunDir[1] * 200, sunDir[2] * 200);
      sunLight.color.setRGB(sunTint[0], sunTint[1], sunTint[2]);
      sunLight.intensity = smoothSunIntensity;
      hemiLight.color.setRGB(shadeTint[0] * 1.38, shadeTint[1] * 1.42, shadeTint[2] * 1.48);
      hemiLight.groundColor.setRGB(preset.groundAlbedo[0] * 1.25, preset.groundAlbedo[1] * 1.18, preset.groundAlbedo[2] * 1.08);
      hemiLight.intensity = smoothHemiIntensity;

      const bsmBasis = sky.getBeerShadowBasis(activeSkyPreset);
      if (sky.beerShadowTex instanceof THREE.ExternalTexture) {
        clipmap.setBeerShadowTexture(sky.beerShadowTex);
        distantForest.setBeerShadowTexture(sky.beerShadowTex);
      }
      if (sky.skyViewTex instanceof THREE.ExternalTexture) {
        clipmap.setSkyViewTexture(sky.skyViewTex);
        distantForest.setSkyViewTexture(sky.skyViewTex);
        water.setSkyViewTexture(sky.skyViewTex);
      }

      const snowAmt = Math.max(0, Math.min(1, (1.5 - macroNow.tempC) / 5.5));
      const aglNow = Math.max(0, flight.worldY - (l1Now?.height ?? macroNow.baseElevationM));
      const start3D = Math.hypot(smoothHandoffHorizStartM, aglNow);
      const end3D = Math.hypot(smoothHandoffHorizEndM, aglNow);
      const farStart3D = Math.hypot(1050, aglNow);
      const farEnd3D = Math.hypot(1400, aglNow);
      trees.setVoxelHandoff(start3D, end3D);
      trees.detail.range = Math.round(end3D * 1.18) + 16;
      const nearCanopyFactor = aglNow < 92 ? (1 - aglNow / 92) : 0;
      const rainActive =
        (activeFormation === "towering-thunderhead" ||
          activeFormation === "supercell-meso" ||
          activeFormation === "mammatus-canopy") &&
        macroNow.precipitation > 0.60 &&
        macroNow.tempC > 0.8;
      const rainRateMmH = rainActive && aglNow < 160 ? 3.2 + (macroNow.precipitation - 0.60) * 9.5 : 0;
      const moteDensity =
        aglNow < 92
          ? nearCanopyFactor * Math.min(0.85, 0.20 + provSpec.canopyCoverScale * 0.28 + snowAmt * 0.45)
          : 0;

      postSunVec.set(sunDir[0], sunDir[1], sunDir[2]).normalize();
      postSunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      postSunElevDeg = preset.sunElevationDeg;
      const surfaceWetness = Math.max(
        rainRateMmH > 0.1 ? 0.72 : 0,
        Math.min(0.85, macroNow.precipitation * 0.55 - Math.max(0, macroNow.tempC - 20) * 0.03),
      );
      postShelterAtCam =
        aglNow < 48
          ? Math.min(0.82, (provSpec.canopyCoverScale * 0.72 + (rainActive ? 0.18 : 0)) * (1 - aglNow / 48))
          : 0;
      postSnow = snowAmt;
      postHaze = smoothHaze;

      postPartSun.copy(postSunVec);
      postPartSunTint.copy(postSunTint);
      postPartShadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      particles.update(
        camera,
        postPartSun,
        postPartSunTint,
        postPartShadeTint,
        [macroNow.windDirX, 0, macroNow.windDirZ],
        timeS,
        snowAmt,
        moteDensity,
      );
      rain.setRate(rainRateMmH);
      rain.update(macroNow.windDirX, macroNow.windDirZ, 4.2, timeS, sunTint);

      clipmap.update(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, sampler, {
        sunDir,
        sunTint,
        shadeTint,
        horizonTint,
        valleyMistStrength: mood.valleyMist,
        wetness: surfaceWetness,
        bsmRight: bsmBasis.right,
        bsmUp: bsmBasis.up,
        bsmHalfExtentU: bsmBasis.halfExtent,
        bsmHalfExtentV: bsmBasis.halfExtentV,
        bsmCloudMid: 3600,
      });

      // Lightweight vertex-only Ring 0-2 terrain depth prepass (256x128) feeding BOTH VSM page marking
      // (capped to 340 m) and ClusterRenderer Hi-Z ridge occlusion in the same current frame.
      vsmShadows.markVisiblePages({
        renderer,
        worldObject: object,
        depthScene: clipmap.depthScene,
        camera,
        sunDir,
        hiddenObjects: [],
        trees,
        flora,
      });

      water.update(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, {
        timeS,
        sunDir,
        sunTint,
        skyZenithTint: shadeTint,
        skyHorizonTint: horizonTint,
        waterTint: provSpec.waterTint,
        waterAbsorb: provSpec.waterAbsorb,
        getLayer2Tile: (tx, tz) => clipmap.peekLayer2Tile(tx, tz),
      });

      // Stream trees, rocks, flora, and grass onto local floating-origin coordinates BEFORE distantForest
      // so deferHeavyRebuild prevents webgpu-trees repacks and SGGX rebuilds from colliding on the same frame.
      streamInstancesAroundCamera(
        flight.worldX,
        flight.worldZ,
        origin.worldOriginX,
        origin.worldOriginZ,
        false,
        shift.shifted,
      );

      distantForest.update(
        flight.worldX,
        flight.worldZ,
        origin.worldOriginX,
        origin.worldOriginZ,
        atlas,
        sampler,
        (tx, tz) => clipmap.peekLayer2Tile(tx, tz),
        clipmap.getLayer2CommitVersion(),
        {
          sunDir,
          sunTint,
          shadeTint,
          horizonTint,
          wetness: Math.min(1, macroNow.precipitation * 0.65),
          snow: snowAmt,
          bsmRight: bsmBasis.right,
          bsmUp: bsmBasis.up,
          bsmHalfExtentU: bsmBasis.halfExtent,
          bsmHalfExtentV: bsmBasis.halfExtentV,
          bsmCloudMid: 3600,
          minTreeRadiusM: smoothHandoffHorizStartM,
          handoffHorizEndM: smoothHandoffHorizEndM,
          handoffStart3D: start3D,
          handoffEnd3D: end3D,
          farFadeStart3D: farStart3D,
          farFadeEnd3D: farEnd3D,
          getLayer3Tile: (tx, tz) => l3Cache.get(tileKey(tx, tz)),
          l3Version,
          deferHeavyRebuild: treesRepackedThisFrame,
        },
        shift.shifted,
        {
          renderer,
          camera,
          timeS,
          windDirX: macroNow.windDirX,
          windDirZ: macroNow.windDirZ,
          windSpeed: 2.8,
        },
      );
      const sunDelta = Math.hypot(sunDir[0] - lastShadowSunX, sunDir[2] - lastShadowSunZ) > 0.08;
      let updatedShadowsThisFrame = false;
      if ((shadowsDirty && (!treesRepackedThisFrame || paused || shift.shifted)) || sunDelta) {
        shadowsDirty = false;
        updatedShadowsThisFrame = true;
        lastShadowSunX = sunDir[0];
        lastShadowSunZ = sunDir[2];
        clipmap.updateLocalShadows(
          flight.worldX,
          flight.worldZ,
          origin.worldOriginX,
          origin.worldOriginZ,
          sunDir,
          packBufTrees,
          activeTreeCount,
          packBufRocks,
          activeRockCount,
          speciesIsConifer,
        );
      }

      const microTrigger = (microDirty && !treesRepackedThisFrame && !updatedShadowsThisFrame) || shift.shifted || (microDirty && paused);
      microDetail.update(
        flight.worldX,
        flight.worldZ,
        origin.worldOriginX,
        origin.worldOriginZ,
        nonBlockingSampler,
        packBufTrees,
        activeTreeCount,
        packBufRocks,
        activeRockCount,
        {
          sunDir,
          sunTint,
          shadeTint,
          aridity: Math.max(0, Math.min(1, 1 - macroNow.precipitation * 0.72 + Math.max(0, macroNow.tempC - 18) * 0.025)),
          moss: Math.max(
            0,
            Math.min(1, provSpec.canopyCoverScale * 0.65 + macroNow.precipitation * 0.45 - Math.max(0, macroNow.tempC - 22) * 0.03),
          ),
          lithWarmth:
            macroNow.lithology === "redSandstone"
              ? 0.92
              : macroNow.lithology === "alluvialSand"
                ? 0.62
                : macroNow.lithology === "limestoneKarst"
                  ? 0.30
                  : macroNow.lithology === "basalt"
                    ? 0.06
                    : 0.14,
          lithLum:
            macroNow.lithology === "limestoneKarst"
              ? 0.86
              : macroNow.lithology === "alluvialSand"
                ? 0.58
                : macroNow.lithology === "redSandstone"
                  ? 0.48
                  : macroNow.lithology === "basalt"
                    ? 0.08
                    : 0.28,
        },
        microTrigger,
      );
      if (microTrigger) microDirty = false;

      vsmShadows.renderShadowPass({
        renderer,
        worldObject: object,
        camera,
        sunDir,
        windDirX: macroNow.windDirX,
        windDirZ: macroNow.windDirZ,
        windSpeed: 2.8,
        timeS,
        originWorldX: origin.worldOriginX,
        originWorldZ: origin.worldOriginZ,
        canopyTex: clipmap.canopyShelterTex,
        canopyBoundsLocal: clipmap.getCanopyBoundsLocal(origin.worldOriginX, origin.worldOriginZ),
        sampleCanopyShelterLocal: (lx, lz) =>
          clipmap.sampleCanopyShelterLocal(lx, lz, origin.worldOriginX, origin.worldOriginZ),
        sampleGroundYLocal: (lx, lz) =>
          nonBlockingSampler.sampleLayer1(lx + origin.worldOriginX, lz + origin.worldOriginZ)?.height ??
          nonBlockingSampler.sampleMacro(lx + origin.worldOriginX, lz + origin.worldOriginZ).baseElevationM,
        hiddenObjects: [
          sky.skyMesh,
          clipmap.group,
          distantForest.mesh,
          water.group,
          grass.object,
          particles.object,
          rain.mesh,
          microDetail.group,
        ],
        trees,
        rocks,
        flora,
      });

      trees.environment.sun.set(sunDir[0], sunDir[1], sunDir[2]);
      trees.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      trees.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      trees.environment.wind.set(macroNow.windDirX, macroNow.windDirZ, 2.8);

      rocks.environment.sun.set(sunDir[0], sunDir[1], sunDir[2]);
      rocks.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      rocks.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);

      flora.environment.sun.set(sunDir[0], sunDir[1], sunDir[2]);
      flora.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      flora.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      flora.environment.wind.set(macroNow.windDirX, macroNow.windDirZ, 2.8);

      grass.environment.sun.set(sunDir[0], sunDir[1], sunDir[2]);
      grass.environment.sunTint.set(sunTint[0], sunTint[1], sunTint[2]);
      grass.environment.shadeTint.set(shadeTint[0], shadeTint[1], shadeTint[2]);
      grass.environment.wind.set(macroNow.windDirX, macroNow.windDirZ, 2.8);

      if (!grassBakedDone) {
        grassBakedDone = true;
        for (let r = 0; r < grassSpecies.length; r++) {
          void grass.bakeGround(renderer, r);
        }
      }

      trees.update(renderer, camera, timeS);
      rocks.update(renderer, camera);
      flora.update(renderer, camera, timeS);
      grass.update(renderer, camera, timeS);

      return this.getTelemetry();
    },
    jumpToProvince(provinceId, aglM) {
      const anchor = flight.jumpToProvince(provinceId, sampler, aglM);
      const pSpec = PROVINCES[provinceId];
      const band = getHandoffBand(pSpec.canopyCoverScale);
      stableProvince = provinceId;
      pendingCandidateProv = provinceId;
      pendingCandidateTimeS = 0;
      currentL3Radius = band.r;
      smoothHandoffHorizStartM = band.s;
      smoothHandoffHorizEndM = band.e;
      if (autoWeather) {
        activeSkyPreset = pSpec.clouds.skyPreset;
        activeFormation = pSpec.clouds.formation;
      }
      const pSky = SKY_PRESETS[activeSkyPreset];
      const pSun = computeSunDirection(pSky.sunElevationDeg, pSky.sunAzimuthDeg);
      smoothSunDir[0] = pSun[0]; smoothSunDir[1] = pSun[1]; smoothSunDir[2] = pSun[2];
      smoothSunTint[0] = pSky.sunColor[0]; smoothSunTint[1] = pSky.sunColor[1]; smoothSunTint[2] = pSky.sunColor[2];
      smoothShadeTint[0] = Math.max(0.22, pSky.skyTint[0] * 3.5 + 0.2);
      smoothShadeTint[1] = Math.max(0.26, pSky.skyTint[1] * 2.1 + 0.22);
      smoothShadeTint[2] = Math.max(0.36, pSky.skyTint[2] * 0.8 + 0.28);
      smoothHorizonTint[0] = Math.min(1.2, pSky.horizonTint[0] * 0.65);
      smoothHorizonTint[1] = Math.min(1.2, pSky.horizonTint[1] * 0.72);
      smoothHorizonTint[2] = Math.min(1.2, pSky.horizonTint[2] * 0.82);
      smoothSunIntensity = pSky.isNight ? 0.65 : pSky.sunIntensity * 1.88;
      smoothHemiIntensity = pSky.isNight ? 0.30 : activeSkyPreset === "golden-cumulus" ? 0.54 : 0.58;
      smoothHaze = pSpec.clouds.valleyMist;
      origin.recenterIfNeeded(flight.worldX, flight.worldZ);
      if (atlas.hasGpuDevice()) {
        atlas.dispatchImmediateGpuAround(flight.worldX, flight.worldZ, 1);
        atlas.enqueueAround(flight.worldX, flight.worldZ, 2);
      } else {
        atlas.enqueueAround(flight.worldX, flight.worldZ, 2);
        atlas.stepQueue(9);
        streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
        if (aglM !== undefined && aglM < 28 && activeTreeCount > 0) {
          if (adjustPoseForClearCorridor(anchor.x, anchor.z, anchor.headingRad ?? 0, aglM)) {
            origin.recenterIfNeeded(flight.worldX, flight.worldZ);
            streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
          }
        }
      }

      clipmap.prewarmLayer2Around(flight.worldX, flight.worldZ, atlas.hasGpuDevice() ? 5 : 3);
      vsmShadows.invalidateAll();
      water.rebuildIfNeeded(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      const jumpAgl = Math.max(0, flight.getTelemetry().aglM);
      const jumpStart3D = Math.hypot(smoothHandoffHorizStartM, jumpAgl);
      const jumpEnd3D = Math.hypot(smoothHandoffHorizEndM, jumpAgl);
      trees.setVoxelHandoff(jumpStart3D, jumpEnd3D);
      trees.detail.range = Math.round(jumpEnd3D * 1.18) + 16;
      distantForest.update(
        flight.worldX,
        flight.worldZ,
        origin.worldOriginX,
        origin.worldOriginZ,
        atlas,
        sampler,
        (tx, tz) => clipmap.peekLayer2Tile(tx, tz),
        clipmap.getLayer2CommitVersion(),
        {
          sunDir: sky.getSunDirection(activeSkyPreset),
          sunTint: SKY_PRESETS[activeSkyPreset].sunColor,
          shadeTint: [0.48, 0.6, 0.82],
          minTreeRadiusM: smoothHandoffHorizStartM,
          handoffHorizEndM: smoothHandoffHorizEndM,
          handoffStart3D: jumpStart3D,
          handoffEnd3D: jumpEnd3D,
          farFadeStart3D: Math.hypot(1050, jumpAgl),
          farFadeEnd3D: Math.hypot(1400, jumpAgl),
          getLayer3Tile: (tx, tz) => l3Cache.get(tileKey(tx, tz)),
          l3Version,
        },
        true,
      );
      return anchor;
    },
    setCameraPose(worldX, worldZ, aglM, headingRad, pitchRad) {
      flight.jumpTo(worldX, worldZ, aglM, sampler, headingRad);
      if (pitchRad !== undefined) flight.pitchRad = pitchRad;
      origin.recenterIfNeeded(flight.worldX, flight.worldZ);
      if (atlas.hasGpuDevice()) {
        atlas.dispatchImmediateGpuAround(flight.worldX, flight.worldZ, 1);
        atlas.enqueueAround(flight.worldX, flight.worldZ, 2);
      } else {
        atlas.enqueueAround(flight.worldX, flight.worldZ, 2);
        atlas.stepQueue(9);
        streamInstancesAroundCamera(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      }
      clipmap.prewarmLayer2Around(flight.worldX, flight.worldZ, atlas.hasGpuDevice() ? 5 : 3);
      vsmShadows.invalidateAll();
      water.rebuildIfNeeded(flight.worldX, flight.worldZ, origin.worldOriginX, origin.worldOriginZ, true);
      const poseAgl = Math.max(0, flight.getTelemetry().aglM);
      const poseStart3D = Math.hypot(smoothHandoffHorizStartM, poseAgl);
      const poseEnd3D = Math.hypot(smoothHandoffHorizEndM, poseAgl);
      trees.setVoxelHandoff(poseStart3D, poseEnd3D);
      trees.detail.range = Math.round(poseEnd3D * 1.18) + 16;
      distantForest.update(
        flight.worldX,
        flight.worldZ,
        origin.worldOriginX,
        origin.worldOriginZ,
        atlas,
        sampler,
        (tx, tz) => clipmap.peekLayer2Tile(tx, tz),
        clipmap.getLayer2CommitVersion(),
        {
          sunDir: sky.getSunDirection(activeSkyPreset),
          sunTint: SKY_PRESETS[activeSkyPreset].sunColor,
          shadeTint: [0.48, 0.6, 0.82],
          minTreeRadiusM: smoothHandoffHorizStartM,
          handoffHorizEndM: smoothHandoffHorizEndM,
          handoffStart3D: poseStart3D,
          handoffEnd3D: poseEnd3D,
          farFadeStart3D: Math.hypot(1050, poseAgl),
          farFadeEnd3D: Math.hypot(1400, poseAgl),
          getLayer3Tile: (tx, tz) => l3Cache.get(tileKey(tx, tz)),
          l3Version,
        },
        true,
      );
    },
    setManualInput(input) {
      flight.setManualInput(input);
    },
    setAutopilot(enabled) {
      flight.setAutopilot(enabled);
    },
    setSkyPreset(presetId) {
      activeSkyPreset = presetId;
    },
    setFormation(formationId) {
      activeFormation = formationId;
    },
    setAutoWeather(enabled) {
      autoWeather = enabled;
    },
    setAltitudeBias(bias) {
      flight.setAltitudeBias(bias);
    },
    setSpeed(mps) {
      flight.setSpeed(mps);
    },
    setPaused(p) {
      paused = p;
    },
    getPostParams() {
      return {
        sun: postSunVec,
        sunTint: postSunTint,
        sunElevDeg: postSunElevDeg,
        shelterAtCam: postShelterAtCam,
        snow: postSnow,
        haze: postHaze,
        shadows: vsmShadows.postShadowView,
      };
    },
    getTelemetry() {
      const ft = flight.getTelemetry();
      const aStats = atlas.stats();
      const wStats = water.getStats();
      const vsmStats = vsmShadows.getStats();
      return {
        ...ft,
        provinceLabel: PROVINCES[ft.provinceId].label,
        originWorldX: origin.worldOriginX,
        originWorldZ: origin.worldOriginZ,
        originRecenterCount: origin.recenterCount,
        activeTrees: activeTreeCount,
        activeRocks: activeRockCount,
        activeFlora: activeFloraCount,
        skyPreset: activeSkyPreset,
        cloudFormation: activeFormation,
        autoWeather,
        paused,
        timeS,
        atlasResidentTiles: aStats.residentCount,
        atlasPendingTiles: aStats.pendingCount,
        atlasGpuTier: atlas.getGpuTier(),
        riverSegments: wStats.riverSegments,
        lakes: wStats.lakes,
        vsmTier: vsmStats && vsmStats.enabled ? vsmStats.tier : "off",
        vsmResidentPages: vsmStats?.residentPages ?? 0,
      };
    },
    getGpuResourceCounts() {
      if (disposed) {
        return {
          buffers: 0,
          textures: 0,
          subsystems: {
            atlas: { buffers: 0, textures: 0 },
            clipmap: { buffers: 0, textures: 0 },
            distantForest: { buffers: 0, textures: 0 },
            water: { buffers: 0, textures: 0 },
            sky: { buffers: 0, textures: 0 },
            weather: { buffers: 0, textures: 0 },
            vsm: { buffers: 0, textures: 0 },
            microDetail: { buffers: 0, textures: 0 },
          },
        };
      }
      const a = atlas.getGpuResourceCounts();
      const c = clipmap.getGpuResourceCounts();
      const df = distantForest.getGpuResourceCounts();
      const w = water.getGpuResourceCounts();
      const s = sky.getGpuResourceCounts();
      const rCounts = rain.getGpuResourceCounts();
      const wtr = { buffers: rCounts.buffers + (particlesDisposed ? 0 : 2), textures: rCounts.textures };
      const vsm = vsmShadows.getGpuResourceCounts();
      const md = microDetail.getGpuResourceCounts();
      return {
        buffers: a.buffers + c.buffers + df.buffers + w.buffers + s.buffers + wtr.buffers + vsm.buffers + md.buffers,
        textures: a.textures + c.textures + df.textures + w.textures + s.textures + wtr.textures + vsm.textures + md.textures,
        subsystems: { atlas: a, clipmap: c, distantForest: df, water: w, sky: s, weather: wtr, vsm, microDetail: md },
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      l3Cache.clear();
      gcCache.clear();
      trees.dispose();
      rocks.dispose();
      flora.dispose();
      grass.dispose();
      grassSources.dispose();
      noiseTex.dispose();
      atmosphere.dispose();
      particles.dispose();
      particlesDisposed = true;
      rain.dispose();
      microDetail.dispose();
      vsmShadows.dispose();
      clipmap.dispose();
      distantForest.dispose();
      water.dispose();
      sky.dispose();
      atlas.dispose();
      workerClient.dispose();
    },
  };
}
