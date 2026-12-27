// Main `webgpu-biome` orchestrator: composes `Atmosphere`, `BiomeSubstrate`,
// `SolvedBiome`, `BiomeCanopy`, `Trees`, `Grass`, and `BiomeGround` under one API.

import * as THREE from "three/webgpu";
import { clamp, cos, float, mix, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { type Grass, type GrassThing, type MapSource, cloneSpecies, createGrass, mixedMap, mowStripes, speciesMap } from "webgpu-grass";
import { ALL_SPECIES, type Atmosphere, type OcclusionMode, TREE_STRIDE, type TreeGrowthModel, type TreeLook, type Trees, type TreesOptions, createAtmosphere, createTrees, leafDayOf } from "webgpu-trees";
import { type BiomeCanopy, bakeCanopyCpu, createCanopyMap } from "./canopy.ts";
import { type ClimateOptions, DEFAULT_CLIMATE, type PhenologyState, effectiveSnow, evalDaylightTints, evalPhenology, evalSolarDirection, windVectorFrom } from "./climate.ts";
import { type BiomeDetail, type BiomeDetailPatch, type BiomeQualityPreset, biomeDetailForPreset, biomeQualityLevel, resolveBiomeDetail } from "./detail.ts";
import { type SolvedBiome, solveBiomeStrata } from "./ecotone.ts";
import { ALL_FLORA_SPECIES, type Flora, createFlora, makeArtistConkGeometry } from "webgpu-flora";
import { type BiomeGround, createBiomeGround, makeSharedNoiseTexture } from "./ground.ts";
import { type BiomeHorizon, createBiomeHorizon } from "./horizon.ts";
import { type BiomeLitter, createBiomeLitter } from "./litter.ts";
import { type BiomeParticles, createBiomeParticles } from "./particles.ts";
import { DEFAULT_SOLVE_SETTINGS } from "./recipe-specs.ts";
import { BIOME_RECIPES, type BiomeRecipe, type BiomeRecipeId } from "./recipes.ts";
import { type ClusterFrameStats, type ClusterGpuResourceCounts } from "webgpu-clusters";
import { ALL_ROCK_SPECIES, ROCK_SPECIES, type Rocks, createRocks } from "webgpu-rocks";
import { VisibilityGuard } from "webgpu-stage";
import { type BiomeClusterBridge, type ClusterBridgeAssetMetrics, createBiomeClusterBridge } from "./cluster-bridge.ts";
import { partitionBiomeRocks } from "./cluster-rocks.ts";
import { buildClusterTreeAssemblies, buildClusterTreeMaterials } from "./cluster-trees.ts";
import {
  type BiomeCbtBridge,
  type CbtFrameStats,
  type CbtGpuResourceCounts,
  type DeformationStampInput,
  createBiomeCbtBridge,
} from "./cbtTerrain.ts";
import { type BiomeSandbox, type SandboxActionResult, createBiomeSandbox } from "./sandbox.ts";
import { type BiomeShadows, createBiomeShadows } from "./shadows.ts";
import {
  BiomeVsmRenderer,
  VSM_SCRATCH_RES,
  type VsmFrameStats,
  type VsmGpuResourceCounts,
  configureVsmBatchOrthoCamera,
  vsmDebugModeIndex,
} from "./vsmShadows.ts";
import { type BiomeSky, createBiomeSky } from "./sky.ts";
import { type BiomeSubstrate, type SubstrateGrid, createSubstrate, makePresetTerrain } from "./substrate.ts";
import { type BiomeWater, createBiomeWater } from "./water.ts";
import { type BiomeWind, type WindForce, createBiomeWind } from "./wind.ts";

export interface BiomeOptions {
  /** Starter recipe id or a custom `BiomeRecipe` object (default `"woodlandMeadow"`). */
  recipe?: BiomeRecipeId | BiomeRecipe;
  /** Square side length in metres when using the recipe's preset terrain (default `320`). */
  side?: number;
  /** Initial climate / ephemeris overrides. */
  climate?: Partial<ClimateOptions>;
  /** Tree look (`"real" | "painterly" | "sculpted" | "stylized"`, default `"real"`). */
  look?: TreeLook;
  /** Woody growth model for initial trees and subsequent sandbox rebuilds. Defaults to `"cambium"`. */
  growthModel?: TreeGrowthModel;
  /** Optional parameters forwarded to `growSeasonalTree` when `growthModel === "seasonal"`. */
  seasonal?: TreesOptions["seasonal"];
  /** Optional parameters forwarded to `growCambiumTree` when `growthModel === "cambium"`. */
  cambium?: TreesOptions["cambium"];
  /** Optional tree variant grower, also used when the sandbox rebuilds a stand. */
  grow?: TreesOptions["grow"];
  /** Unified LOD, culling & quality preset or per-library overrides across trees, grass, flora, and rocks. */
  detail?: BiomeQualityPreset | BiomeDetailPatch;
  /** Tree Hi-Z occlusion culling mode (`"depth" | "canopy" | "off"`, default `"depth"`). */
  occlusion?: OcclusionMode;
  /** Deterministic scatter seed (default `1337`). */
  seed?: number;
  /** Passed to `webgpu-trees` (`scans: false` disables AVIF photo loading). */
  scans?: TreesOptions["scans"];
  /** Optional worker-solved substrate + ecosystem payload to skip synchronous main-thread `solveBiomeStrata`. */
  preSolved?: { baseGrid: SubstrateGrid; solved: SolvedBiome };
}

export interface BiomeStats {
  recipeId: BiomeRecipeId;
  year: number;
  rockCount: number;
  treeCount: number;
  groundFloraCount: number;
  epiphyteCount: number;
  floraCount: number;
  grassSpeciesCount: number;
  meanShelter: number;
  maxGeneration: number;
  wildHybridCount: number;
  sunElevationDeg: number;
  snow: number;
  phenology: PhenologyState;
}

export interface BiomeClustersView {
  readonly enabled: boolean;
  readonly voxelTreesEnabled: boolean;
  readonly instanceCount: number;
  readonly stats: ClusterFrameStats | null;
  readonly assetMetrics: ClusterBridgeAssetMetrics;
  readonly mesh: THREE.Mesh;
  getGpuResourceCounts(): ClusterGpuResourceCounts;
}

export interface BiomeCbtView {
  readonly enabled: boolean;
  readonly stats: CbtFrameStats | null;
  readonly mesh: THREE.Mesh;
  getGpuResourceCounts(): CbtGpuResourceCounts;
}

export interface BiomeVsmView {
  readonly enabled: boolean;
  readonly stats: VsmFrameStats | null;
  getGpuResourceCounts(): VsmGpuResourceCounts;
  invalidateAll(): void;
}

export interface BiomeFrameTimings {
  updateCpuMs: number;
  shadowCpuMs: number;
  reflectionCpuMs: number;
  depthCpuMs: number;
  treesCpuMs: number;
  grassCpuMs: number;
  floraCpuMs: number;
  cbtGpuMs: number;
  clustersGpuMs: number;
  vsmGpuMs: number;
}

export interface Biome {
  readonly object: THREE.Group;
  readonly recipe: BiomeRecipe;
  readonly atmosphere: Atmosphere;
  readonly sky: BiomeSky;
  readonly horizon: BiomeHorizon;
  readonly particles: BiomeParticles;
  readonly shadows: BiomeShadows;
  readonly substrate: BiomeSubstrate;
  readonly canopy: BiomeCanopy;
  readonly rocks: Rocks;
  readonly clusters: BiomeClustersView;
  readonly cbt: BiomeCbtView;
  readonly vsm: BiomeVsmView;
  readonly trees: Trees;
  readonly flora: Flora;
  readonly grass: Grass;
  readonly ground: BiomeGround;
  readonly litter: BiomeLitter;
  readonly water: BiomeWater | null;
  readonly wind: BiomeWind;
  readonly sandbox: BiomeSandbox;
  readonly climate: ClimateOptions;
  readonly look: TreeLook;
  readonly detail: BiomeDetail;
  readonly occlusion: OcclusionMode;
  readonly ready: Promise<boolean>;
  /** Resolves once the frame-1 `grass.bakeGround` pass for all grass species has settled (or immediately if none). */
  readonly groundBaked: Promise<void>;
  readonly stats: BiomeStats;
  readonly timings: BiomeFrameTimings;
  setClimate(partial: Partial<ClimateOptions>): void;
  setDetail(patch: BiomeQualityPreset | BiomeDetailPatch): void;
  setOcclusion(mode: OcclusionMode): void;
  /** Inject up to 8 external radial/vortex/directional wind forces across trees, grass, and flora. */
  setForces(forces: readonly WindForce[]): void;
  /** Stamp a persistent 3D terrain deformation (volume-conserving sand/mud/loam crater or compressible snow pit). */
  stampDeformation(stamp: DeformationStampInput): void;
  /** Clear all active deformations in the sliding 32 m x 32 m clipmap. */
  clearDeformations(): void;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, timeS: number, lookAt?: { x: number; y?: number; z: number; focus?: boolean }): void;
  dispose(): void;
}

/**
 * Create a unified WebGPU ecosystem combining shared terrain hydrology/soil,
 * physical atmosphere, tree stands, canopy shelter & litter feedback, turf + meadow
 * flowers, and a seamless forest-floor ground mesh.
 */
export function createBiome(options: BiomeOptions = {}): Biome {
  const recipe: BiomeRecipe =
    typeof options.recipe === "string"
      ? BIOME_RECIPES[options.recipe]
      : options.recipe ?? BIOME_RECIPES.woodlandMeadow;

  const side = options.side ?? recipe.defaultSide;
  const look: TreeLook = options.look ?? "real";
  const climate: ClimateOptions = {
    ...DEFAULT_CLIMATE,
    ...recipe.climate,
    ...options.climate,
    atmosphere: {
      ...DEFAULT_CLIMATE.atmosphere,
      ...(recipe.climate.atmosphere ?? {}),
      ...(options.climate?.atmosphere ?? {}),
    },
  };

  const group = new THREE.Group();
  group.name = `biome-${recipe.id}`;

  const atmosphere = createAtmosphere(climate.atmosphere);
  const noiseTex = makeSharedNoiseTexture(128);
  const sky = createBiomeSky({ atmosphere, noiseTex, radius: 7400 });
  group.add(sky.mesh);

  let phenology = evalPhenology(climate.day);
  let lastBakedRetention = phenology.foliageRetention;

  const baseGrid =
    options.preSolved?.baseGrid ?? makePresetTerrain(recipe.terrain, side, DEFAULT_SOLVE_SETTINGS.terrainCell);
  const solved: SolvedBiome =
    options.preSolved?.solved ??
    solveBiomeStrata({
      substrate: baseGrid,
      rules: recipe.rules,
      treeSpecies: ALL_SPECIES,
      mapCell: DEFAULT_SOLVE_SETTINGS.mapCell,
      canopyCell: DEFAULT_SOLVE_SETTINGS.canopyCell,
      foliageRetention: phenology.foliageRetention,
      windHeading: climate.windHeading,
      seed: options.seed ?? DEFAULT_SOLVE_SETTINGS.seed,
      rootHeave: true,
    });
  let currentSolved: SolvedBiome = solved;
  const grid: SubstrateGrid = {
    ...baseGrid,
    soilPh: currentSolved.soil.soilPh,
    fertility: currentSolved.soil.fertility,
  };
  const substrate = createSubstrate(grid);
  const horizon = createBiomeHorizon({
    grid,
    shape: recipe.terrain,
    atmosphere,
    noiseTex,
    waterConfig: recipe.water,
  });
  group.add(horizon.object);

  const particles = createBiomeParticles({ recipeId: recipe.id });
  group.add(particles.object);

  const canopy = createCanopyMap(currentSolved.canopy);
  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const biomeWind = createBiomeWind({ canopy, substrate, windDirUniform: uWindDir, windDirNode: uWindDir });
  let activeForces: WindForce[] = [];

  // Shared analytic 2-octave drifting cloud shadows across trees, flora, grass, and ground (0 extra texture slots).
  const uCloud = uniform(new THREE.Vector4(0, 0, climate.cloudCover, 0));
  const uGrassSnow = uniform(0);
  const cloudSunAt = (xz: THREE.Node<"vec2">) => {
    const p = xz.sub(uCloud.xy);
    const fbm = sin(p.x.mul(0.032).add(p.y.mul(0.017)))
      .add(sin(p.y.mul(0.041).sub(p.x.mul(0.013))))
      .add(sin(p.x.add(p.y).mul(0.021)).mul(0.75))
      .mul(0.24)
      .add(0.5);
    const cov = clamp(uCloud.z, float(0), float(1));
    const shade = smoothstep(float(0.66).sub(cov.mul(0.45)), float(0.95).sub(cov.mul(0.28)), fbm).mul(0.68);
    return mix(float(1), float(1).sub(shade), smoothstep(float(0.01), float(0.14), cov));
  };
  // Shelter-gated organic canopy gobo dapple (`1.0` in open meadow/sky; dappled sun flecks under forest cover).
  const canopyDappleAt = (xz: THREE.Node<"vec2">) => {
    const sh = canopy.shelterAt(xz);
    const gate = smoothstep(float(0.18), float(0.58), sh);
    const p = xz.sub(uCloud.xy.mul(0.08));
    const raw = float(0.56)
      .add(sin(p.x.mul(0.34).add(p.y.mul(0.29))).mul(0.26))
      .add(cos(p.x.mul(0.71).sub(p.y.mul(0.63))).mul(0.20));
    const dapple = mix(float(0.56), float(1.08), smoothstep(float(0.24), float(0.76), raw));
    return mix(float(1.0), dapple, gate);
  };

  const sandbox = createBiomeSandbox({
    baseSubstrate: baseGrid,
    rules: recipe.rules,
    initialSolved: solved,
    treeSpecies: ALL_SPECIES,
    foliageRetention: phenology.foliageRetention,
    mapCell: DEFAULT_SOLVE_SETTINGS.mapCell,
    canopyCell: DEFAULT_SOLVE_SETTINGS.canopyCell,
    seed: options.seed ?? DEFAULT_SOLVE_SETTINGS.seed,
  });

  const rockSpecies =
    recipe.id === "coastRedwood"
      ? ALL_ROCK_SPECIES.map((sp) => {
          if (sp.id === "mossyWoodlandBoulder") {
            return { ...sp, scanLayer: 4, baseColor: "#3b3a35", veinColor: "#4f4d46", mossAffinity: 1.0, lichenAffinity: 0.12, roughness: 0.84 };
          }
          if (sp.id === "graniteErratic") {
            return { ...sp, scanLayer: 1, baseColor: "#3e3d38", veinColor: "#535048", mossAffinity: 1.0, lichenAffinity: 0.12, roughness: 0.82 };
          }
          return sp;
        })
      : ALL_ROCK_SPECIES;

  const floraSpecies =
    recipe.id === "coastRedwood"
      ? ALL_FLORA_SPECIES.map((sp) => {
          if (sp.id === "woodSorrel") {
            return {
              ...sp,
              season: "evergreen" as const,
              foliageColor: "#234a13",
              baseColor: "#0e1d08",
              accentShare: 0,
              maxRange: 54,
            };
          }
          if (sp.id === "swordFern") {
            return { ...sp, foliageColor: "#356124", baseColor: "#1f3a15", accentColor: "#855924", accentShare: 0.26, maxRange: 75 };
          }
          if (sp.id === "nurseLog") {
            return { ...sp, foliageColor: "#4a3322", baseColor: "#2a1b12", accentColor: "#3b6820", accentShare: 0.88, maxRange: 95 };
          }
          if (sp.id === "tinderConk") {
            return { ...sp, foliageColor: "#8c6742", baseColor: "#ecd6a8", accentColor: "#dfc184", accentShare: 0.9, maxRange: 44 };
          }
          if (sp.id === "turkeyTail") {
            return { ...sp, foliageColor: "#2c190c", baseColor: "#6d553b", accentColor: "#d6b884", accentShare: 0.92, maxRange: 44 };
          }
          return sp;
        })
      : ALL_FLORA_SPECIES;

  const artistConkSp = floraSpecies.find((sp) => sp.id === "turkeyTail") ?? ALL_FLORA_SPECIES[0];
  const artistConkGeos =
    recipe.id === "coastRedwood"
      ? [0, 1, 2].map((v) => ({
          tier0: makeArtistConkGeometry({ variant: v, tier: 0, quality: "high" }),
          tier1: makeArtistConkGeometry({ variant: v, tier: 1, quality: "high" }),
        }))
      : null;
  const artistConkPool = artistConkGeos
    ? {
        species: artistConkSp,
        variants: artistConkGeos.map((g, idx) => ({
          index: idx,
          code: `FDNA1-CONK-${idx}`,
          dna: null as never,
          ecophene: "shaded" as const,
          seed: 700 + idx,
          tier0: g.tier0,
          tier1: g.tier1,
          metrics: { vertexCount: 0, triangleCount: 0, lodTriangleCount: 0, maxHeight: 0.16, maxRadius: 0.32 },
        })),
        toRecipe: () => ({
          version: 1 as const,
          species: artistConkSp,
          picked: artistConkGeos.map((_, idx) => ({ index: idx, ecophene: "shaded" as const, seed: 700 + idx, dna: `FDNA1-CONK-${idx}` })),
        }),
        dispose: () => {
          for (const g of artistConkGeos) {
            g.tier0.dispose();
            g.tier1.dispose();
          }
        },
      }
    : null;

  const renderTreeSpecies = () =>
    recipe.id === "coastRedwood"
      ? sandbox.species.map((sp) => {
          if (sp.name === "Western red cedar") {
            return {
              ...sp,
              barkColor: "#5c3d2c",
              barkPale: 0.04,
              buttress: 0.3,
              sprayHang: 0.58,
              leafColor: "#22441c",
              leafColors: ["#21431e", "#2b5222", "#345e25", "#1c381a"],
              leafVariation: 0.24,
            };
          }
          if (sp.name === "Western hemlock") {
            return { ...sp, barkColor: "#51392b", barkPale: 0.04, leafColor: "#274c20" };
          }
          if (sp.name === "Douglas fir") {
            return { ...sp, barkColor: "#5a3d2d", barkPale: 0.04, leafColor: "#24471f" };
          }
          if (sp.name === "Elder") {
            return {
              ...sp,
              barkColor: "#3a2b20",
              barkPale: 0.02,
              leafColor: "#669e26",
              leafColors: ["#74af2c", "#598d21", "#82be32", "#4c7a1c"],
              throughTint: [1.42, 1.54, 0.45] as [number, number, number],
              leafVariation: 0.26,
            };
          }
          return sp;
        })
      : sandbox.species;

  const treeScans: TreesOptions["scans"] =
    options.scans === false || recipe.id !== "coastRedwood"
      ? options.scans
      : {
          ...(typeof options.scans === "object" && options.scans !== null ? options.scans : {}),
          looks: {
            "Western red cedar": { bark: "redCedar", barkScale: 1.55, leaves: "redCedarSpray", leafCm: 28, spray: "sprays", hang: 0.42 },
            Elder: { bark: "hornbeam", barkScale: 0.55, leaves: "sycMaple", leafCm: 7.0, spray: "opposite" },
            ...(typeof options.scans === "object" && options.scans !== null ? options.scans.looks : undefined),
          },
        };

  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: recipe.terrain,
    waterLevel: recipe.water?.level,
    trees: currentSolved.trees,
    treeSpecies: sandbox.species,
    rocks: currentSolved.rocks,
    rockSpecies,
  });

  const growthModel: TreeGrowthModel = options.growthModel ?? "cambium";
  const makeTreesInstance = () =>
    createTrees({
      trees: currentSolved.trees,
      species: renderTreeSpecies(),
      leans: currentSolved.treeLeans,
      tints: currentSolved.treeTints,
      growthModel,
      seasonal: options.seasonal,
      cambium: options.cambium,
      grow: options.grow,
      look,
      scans: treeScans,
      world: {
        sun: (xz) => cloudSunAt(xz),
        sun3d: (at) => shadows.treeSunAt3d(at).mul(cloudSunAt(vec2(at.x, at.z))),
        woodSun: (at, normal) => shadows.woodSunAt3d(at, normal),
        air: (colour, at) => atmosphere.air(colour, at),
        ground: (xz) => substrate.sampleHeightTex(xz),
        windShelter: (xz) => biomeWind.overstoryShelterAt(xz),
      },
    });

  let trees = makeTreesInstance();
  group.add(trees.object);

  const sunBelowCanopy = (xz: THREE.Node<"vec2">, yWorld?: THREE.Node<"float">) =>
    shadows.groundSunAt(xz, yWorld).mul(cloudSunAt(xz)).mul(canopyDappleAt(xz));

  const grassSpecies = cloneSpecies(recipe.grassSpecies);
  const baseMap = speciesMap(currentSolved.grassMap, grassSpecies.length);
  const finalMap: MapSource =
    recipe.grassMixes && recipe.grassMixes.length > 0 ? mixedMap(baseMap, recipe.grassMixes) : baseMap;
  const mow = recipe.mow ? mowStripes(recipe.mow) : undefined;

  const baseDetail = resolveBiomeDetail(biomeDetailForPreset("high"), options.detail);
  const detail = options.occlusion
    ? resolveBiomeDetail(baseDetail, { trees: { occlusion: options.occlusion } })
    : baseDetail;
  let occlusionMode: OcclusionMode = detail.trees.occlusion;

  const edaphicFoliarTint = (xz: THREE.Node<"vec2">) => {
    const ed = substrate.sampleEdaphic(xz);
    const wetLush = smoothstep(float(0.48), float(0.86), ed.moisture).mul(float(0.45).add(ed.fertility.mul(0.55)));
    const drySun = smoothstep(float(0.44), float(0.12), ed.moisture).mul(float(0.4).add(ed.exposure.mul(0.6)));
    const acidic = smoothstep(float(0.4), float(0.16), ed.soilPh);
    const wetShift = mix(vec3(1, 1, 1), vec3(0.84, 1.09, 0.92), wetLush);
    const dryShift = mix(wetShift, vec3(1.16, 1.02, 0.74), drySun);
    return mix(dryShift, vec3(1.05, 0.95, 0.86), acidic.mul(0.55));
  };

  const grass = createGrass({
    height: substrate,
    map: finalMap,
    mow,
    species: grassSpecies,
    noise: noiseTex,
    distance: detail.grass.distance,
    transitions: detail.grass.transitions,
    world: {
      sun: sunBelowCanopy,
      sky: (xz) => canopy.skyAt(xz),
      shelter: (xz) => canopy.shelterAt(xz),
      windShelter: (xz) => biomeWind.understoryShelterAt(xz),
      tint: (xz) =>
        canopy
          .tintAt(xz)
          .mul(edaphicFoliarTint(xz))
          .mul(mix(vec3(1, 1, 1), vec3(2.15, 0.88, 2.35), clamp(uGrassSnow.mul(0.85), float(0), float(0.75)))),
      light: (xz) => canopy.lightAt(xz),
      air: (colour, at) => atmosphere.air(colour, at),
    },
  });
  if (recipe.id === "palmLagoon") {
    grass.look.bare.setRGB(0.46, 0.41, 0.31);
  } else if (recipe.id === "mediterraneanKarst") {
    grass.look.bare.setRGB(0.3, 0.165, 0.105);
  } else if (recipe.id === "danishCoastalHeath") {
    grass.look.bare.setRGB(0.085, 0.06, 0.044);
  } else {
    grass.look.bare.setRGB(0.13, 0.095, 0.065);
  }
  group.add(grass.object);

  const makeFloraInstance = () =>
    createFlora({
      photographed: true,
      instances: currentSolved.flora,
      species: floraSpecies,
      ...(artistConkPool ? { variantPools: { turkeyTail: artistConkPool } } : {}),
      detail: detail.flora,
      scans: options.scans !== false,
      capacity: Math.max(2048, Math.floor(currentSolved.flora.length / 8) + 512),
      world: {
        height: (xz) => substrate.sample(xz),
        sun: (xz) => cloudSunAt(xz).mul(canopyDappleAt(xz)),
        sun3d: (at, normal) => shadows.floraSunAt3d(at, normal),
        sky: (xz) => canopy.skyAt(xz),
        tint: (xz) => canopy.tintAt(xz).mul(edaphicFoliarTint(xz)),
        windShelter: (xz) => biomeWind.understoryShelterAt(xz),
        air: (colour, at) => atmosphere.air(colour, at),
      },
    });

  let flora = makeFloraInstance();
  group.add(flora.object);

  const partitionedRocks = partitionBiomeRocks(currentSolved.rocks, rockSpecies);
  const makeRocksInstance = (rockInstances: Float32Array) =>
    createRocks({
      instances: rockInstances,
      species: rockSpecies,
      detail: detail.rocks,
      scans: options.scans !== false,
      world: {
        ground: (xz) => substrate.sampleHeightTex(xz),
        sun: sunBelowCanopy,
        sky: (xz) => canopy.skyAt(xz),
        tint: (xz) => canopy.tintAt(xz),
        air: (colour, at) => atmosphere.air(colour, at),
      },
    });

  let rocksUsingClusters = detail.clusters.enabled;
  let rocks = makeRocksInstance(rocksUsingClusters ? partitionedRocks.legacyRocks : currentSolved.rocks);
  group.add(rocks.object);

  let clusterTreeBuild = buildClusterTreeAssemblies(trees.plan, renderTreeSpecies(), 4);
  let lastClusterTreeLeafDay: number | null | undefined = undefined;
  const clusterBridge: BiomeClusterBridge = createBiomeClusterBridge({
    species: rockSpecies,
    instances: partitionedRocks.clusterInstances,
    treeInstances: clusterTreeBuild.instances,
    treeMaterials: buildClusterTreeMaterials(renderTreeSpecies(), clusterTreeBuild.usedSpecies, leafDayOf(trees.environment)),
    voxelTreesEnabled: detail.clusters.voxelTrees,
    lodDistance: detail.rocks.lodDistance,
    scans: options.scans !== false,
  });
  clusterBridge.setEnabled(detail.clusters.enabled);
  clusterBridge.setVoxelTreesEnabled(detail.clusters.voxelTrees);
  group.add(clusterBridge.mesh);
  group.add(clusterBridge.reflectionGroup);

  const primaryRockId = recipe.rules.rocks?.[0]?.speciesId;
  const bedrockLayer =
    recipe.id === "coastRedwood" ? 4 : primaryRockId ? (ROCK_SPECIES[primaryRockId]?.scanLayer ?? 0) : 0;

  const cbtBridge: BiomeCbtBridge = createBiomeCbtBridge({
    grid,
    substrate,
    canopy,
    shadows,
    noiseTex,
    skyLut: atmosphere.skyLut,
    grassMap: currentSolved.grassMap,
    grassSpecies,
    recipeId: recipe.id,
    bedrockLayer,
    scans: options.scans !== false,
  });
  cbtBridge.setEnabled(detail.cbt.enabled);

  const ground = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: finalMap,
    atmosphere,
    noiseTex,
    grassTintTex: cbtBridge.grassTintTex,
    grassMapBounds: cbtBridge.grassMapBounds,
    sunAt: sunBelowCanopy,
    vsmDebugAt: (posW) => shadows.vsmDebugColorAt(posW),
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    recipeId: recipe.id,
    windHeading: climate.windHeading,
    waterLevel: recipe.water?.level,
    bedrockLayer,
    scans: options.scans !== false,
  });
  group.add(ground.mesh);
  group.add(cbtBridge.mesh);

  const initialMoss =
    recipe.id === "mediterraneanKarst"
      ? 0.24
      : recipe.id === "montaneValley"
        ? 0.42
        : recipe.id === "palmLagoon"
          ? 0.45
          : recipe.id === "coastRedwood"
            ? Math.min(1.45, 1.25 + climate.wetness * 0.45)
            : Math.min(1, 0.55 + climate.wetness * 0.45);

  const litter = createBiomeLitter({
    grid,
    solved: currentSolved,
    canopy,
    atmosphere,
    noiseTex,
    sunAt: sunBelowCanopy,
    recipeId: recipe.id,
    waterLevel: recipe.water?.level,
    bedrockLayer,
    mossAmount: initialMoss,
    scans: options.scans !== false,
    seed: options.seed ?? DEFAULT_SOLVE_SETTINGS.seed,
    treeSpecies: sandbox.species,
    clustersEnabled: detail.clusters.enabled,
  });
  group.add(litter.object);

  const water = recipe.water
    ? createBiomeWater({
        grid,
        substrate,
        canopy,
        atmosphere,
        config: recipe.water,
        sunAt: sunBelowCanopy,
        obstacleAt: (xz) => shadows.obstacleAt(xz),
        inlandBasin:
          recipe.terrain !== "coastal-dunes" &&
          recipe.terrain !== "palm-lagoon" &&
          recipe.terrain !== "karst-gorge",
      })
    : null;
  if (water) group.add(water.mesh);

  // Terrain + cliff/erratic depth prepass (256x128) feeding `trees.setDepthTexture` for hardware-exact Hi-Z occlusion.
  const depthTex = new THREE.DepthTexture(256, 128);
  depthTex.type = THREE.FloatType;
  const depthRt = new THREE.RenderTarget(256, 128, { depthBuffer: true, depthTexture: depthTex });
  const depthScene = new THREE.Scene();
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });
  const depthMesh = new THREE.Mesh(ground.mesh.geometry, depthMat);
  depthScene.add(depthMesh);
  if (!rocksUsingClusters) depthScene.add(rocks.depthGroup);

  // Lazy 512x256 terrain + near Cambium tree occluder depth target for `ClusterRenderer` Hi-Z culling
  // when `voxelTrees` is active (allocated on demand and never shared with `trees.setDepthTexture`).
  let treeOccluderTex: THREE.DepthTexture | null = null;
  let treeOccluderRt: THREE.RenderTarget | null = null;
  const ensureTreeOccluderRt = (): THREE.RenderTarget => {
    if (!treeOccluderTex || !treeOccluderRt) {
      treeOccluderTex = new THREE.DepthTexture(512, 256);
      treeOccluderTex.type = THREE.FloatType;
      treeOccluderRt = new THREE.RenderTarget(512, 256, { depthBuffer: true, depthTexture: treeOccluderTex });
    }
    return treeOccluderRt;
  };

  // Half-resolution MSAA=4 planar reflection target for Water v3 (so alphaToCoverage tree foliage stays crisp).
  const reflRt = water
    ? new THREE.RenderTarget(512, 320, { samples: 4, type: THREE.HalfFloatType, depthBuffer: true })
    : null;
  const reflCam = new THREE.PerspectiveCamera();
  const reflVP = new THREE.Matrix4();
  const _camVP = new THREE.Matrix4();
  const _camFrustum = new THREE.Frustum();
  const _camFwd = new THREE.Vector3();
  const _drawSize = new THREE.Vector2();
  const _lastCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  const _lastCamQuat = new THREE.Quaternion();
  // The camera's world pose this frame: a host may put the camera inside a moving rig.
  const _camPos = new THREE.Vector3();
  const _camQuat = new THREE.Quaternion();
  const _camScale = new THREE.Vector3();
  const _lastAuxSun = new THREE.Vector3(0, -1, 0);
  const _vsmBatchVP = new THREE.Matrix4();
  const _vsmCamDistTmp = new THREE.Vector3();

  const sunVec = new THREE.Vector3();
  const sunTintVec = new THREE.Vector3();
  const shadeTintVec = new THREE.Vector3();
  let sunElevDeg = 30;
  let snowCover = 0;
  let lastTimeS = 0;
  let frameTick = 0;
  let reflValid = false;
  let clearActive = false;
  let lastClearCellX = 1e9;
  let lastClearCellZ = 1e9;
  let grassBaked = false;
  let resolveGroundBaked!: () => void;
  const groundBakedPromise = new Promise<void>((resolve) => {
    resolveGroundBaked = resolve;
  });
  if (grassSpecies.length === 0) resolveGroundBaked();
  let cascadeSampleInit = false;
  let vsmRenderer: BiomeVsmRenderer | null = null;
  let vsmSawCbtActive = false;
  let deformShadowTicks = 0;
  let disposed = false;

  const ensureVsmGpu = (renderer: THREE.WebGPURenderer): BiomeVsmRenderer | null => {
    if (disposed || detail.modes.shadows !== "vsm") return null;
    if (!vsmRenderer) {
      const backend = renderer.backend as unknown as { device?: GPUDevice } | undefined;
      if (!backend?.device) return null;
      vsmRenderer = new BiomeVsmRenderer(backend.device);
      vsmRenderer.setDynamicCasters(currentSolved.trees, TREE_STRIDE);
    }
    return vsmRenderer;
  };

  const frameTimings: BiomeFrameTimings = {
    updateCpuMs: 0,
    shadowCpuMs: 0,
    reflectionCpuMs: 0,
    depthCpuMs: 0,
    treesCpuMs: 0,
    grassCpuMs: 0,
    floraCpuMs: 0,
    cbtGpuMs: 0,
    clustersGpuMs: 0,
    vsmGpuMs: 0,
  };
  const smoothTiming = (prev: number, sample: number) => (prev === 0 ? sample : prev * 0.8 + sample * 0.2);

  const applyRocksClimate = (targetRocks: Rocks) => {
    targetRocks.environment.sun.copy(sunVec);
    targetRocks.environment.sunTint.copy(sunTintVec);
    targetRocks.environment.shadeTint.copy(shadeTintVec);
    targetRocks.environment.wetness = climate.wetness;
    targetRocks.environment.lichen = recipe.id === "coastRedwood" ? Math.min(climate.lichen, 0.14) : climate.lichen;
    targetRocks.environment.snow = snowCover;
    targetRocks.environment.moss =
      recipe.id === "mediterraneanKarst"
        ? 0.24
        : recipe.id === "montaneValley"
          ? 0.42
          : recipe.id === "palmLagoon"
            ? 0.45
            : recipe.id === "coastRedwood"
              ? Math.min(1.45, 1.25 + climate.wetness * 0.45)
              : Math.min(1, 0.55 + climate.wetness * 0.45);
    targetRocks.environment.waterLevel = recipe.water ? recipe.water.level : -999;
  };

  const syncClimate = () => {
    const dir = evalSolarDirection(climate.latitude, climate.day, climate.hour);
    sunVec.set(dir[0], dir[1], dir[2]).normalize();
    sunElevDeg = (Math.asin(Math.min(1, Math.max(-1, sunVec.y))) * 180) / Math.PI;

    Object.assign(atmosphere.options, climate.atmosphere);
    atmosphere.update(sunVec);

    const { sunTint, shadeTint } = evalDaylightTints(dir, climate.atmosphere);
    sunTintVec.set(sunTint[0], sunTint[1], sunTint[2]);
    shadeTintVec.set(shadeTint[0], shadeTint[1], shadeTint[2]);
    if (recipe.id === "coastRedwood") {
      sunTintVec.multiplyScalar(1.48);
      shadeTintVec.multiplyScalar(0.62);
    }

    const wind = windVectorFrom(climate.windHeading, climate.windSpeed);
    uWindDir.value.set(wind[0], wind[1]);
    phenology = evalPhenology(climate.day);
    snowCover = effectiveSnow(climate, phenology);
    sandbox.setFoliageRetention(phenology.foliageRetention);

    trees.environment.sun.copy(sunVec);
    trees.environment.sunTint.copy(sunTintVec);
    trees.environment.shadeTint.copy(shadeTintVec);
    trees.environment.wind.set(wind[0], wind[1], wind[2]);
    trees.environment.day = climate.day;
    trees.environment.wetness = climate.wetness;
    trees.environment.snow = snowCover;
    const nextTreeLeafDay = leafDayOf(trees.environment);
    if (nextTreeLeafDay !== lastClusterTreeLeafDay) {
      lastClusterTreeLeafDay = nextTreeLeafDay;
      clusterBridge.setTreeMaterials(
        buildClusterTreeMaterials(renderTreeSpecies(), clusterTreeBuild.usedSpecies, nextTreeLeafDay),
      );
    }
    trees.style.lichen = recipe.id === "coastRedwood" ? Math.min(climate.lichen, 0.14) : climate.lichen;
    trees.style.moss =
      recipe.id === "coastRedwood"
        ? Math.min(1, 0.45 + climate.wetness * 0.45)
        : Math.min(1, 0.36 + climate.wetness * 0.45);
    if (recipe.id === "coastRedwood") {
      trees.style.bark = 1.55;
      trees.style.through = 0.88;
      trees.style.throughPower = 2.2;
      trees.style.throughVary = 0.85;
      trees.style.selfShade = 0.86;
    }
    uCloud.value.z = climate.cloudCover;

    grass.environment.sun.copy(sunVec);
    grass.environment.sunTint.copy(sunTintVec);
    grass.environment.shadeTint.set(
      shadeTintVec.x + snowCover * 0.14,
      shadeTintVec.y + snowCover * 0.15,
      shadeTintVec.z + snowCover * 0.12,
    );
    grass.environment.wind.set(wind[0], wind[1], wind[2]);

    flora.environment.sun.copy(sunVec);
    flora.environment.sunTint.copy(sunTintVec);
    flora.environment.shadeTint.copy(shadeTintVec);
    flora.environment.wind.set(wind[0], wind[1], wind[2]);
    flora.environment.day = climate.day;
    flora.environment.wetness = climate.wetness;
    flora.environment.snow = snowCover;

    applyRocksClimate(rocks);

    uGrassSnow.value = snowCover;
    grass.look.wet = climate.wetness;
    grass.look.drought = Math.min(1, Math.max(climate.drought, snowCover * 0.78));
    grass.look.strains = phenology.strains;
    grass.look.mown = Boolean(mow);
    grass.look.amount = detail.grass.amount * (1 - snowCover * 0.45);

    const seasonArg = {
      autumnTurn: phenology.autumnTurn,
      foliageRetention: phenology.foliageRetention,
      snow: snowCover,
    };
    if (Math.abs(phenology.foliageRetention - lastBakedRetention) > 0.06) {
      lastBakedRetention = phenology.foliageRetention;
      const updated = bakeCanopyCpu({
        bounds: substrate.bounds,
        cell: 2,
        trees: currentSolved.trees,
        species: sandbox.species,
        foliageRetention: phenology.foliageRetention,
      });
      updated.mycorrhiza.set(currentSolved.canopy.mycorrhiza);
      canopy.update(updated, climate.wetness, seasonArg);
    } else {
      canopy.update(canopy.fields, climate.wetness, seasonArg);
    }

    ground.updateLights(sunVec, sunTintVec, shadeTintVec, climate.wetness, snowCover, phenology.autumnTurn, lastTimeS);
    litter.updateLights(sunVec, sunTintVec, shadeTintVec, climate.wetness, snowCover, rocks.environment.moss);
    horizon.update(sunVec, sunTintVec, shadeTintVec, snowCover, phenology.autumnTurn);
  };

  let lastSyncedVoxelTrees = detail.clusters.voxelTrees;
  let lastSyncedVoxelHandoff = detail.clusters.voxelHandoffDist;

  const syncDetail = () => {
    const resolved = resolveBiomeDetail(detail);
    detail.preset = resolved.preset;
    Object.assign(detail.trees, resolved.trees);
    Object.assign(detail.grass.distance, resolved.grass.distance);
    Object.assign(detail.grass.transitions, resolved.grass.transitions);
    detail.grass.amount = resolved.grass.amount;
    detail.grass.tufts = resolved.grass.tufts;
    detail.grass.fineLeaves = resolved.grass.fineLeaves;
    detail.grass.leafShadows = resolved.grass.leafShadows;
    Object.assign(detail.flora, resolved.flora);
    Object.assign(detail.rocks, resolved.rocks);
    Object.assign(detail.post, resolved.post);

    horizon.object.visible = detail.post.horizon;
    const level = biomeQualityLevel(detail.preset);
    ground.setPomStrength(detail.post.groundPom ? (level === "ultra" ? 1.0 : 0.85) : 0);
    litter.setQuality(level === "low" ? 0.35 : level === "medium" ? 0.6 : level === "ultra" ? 1.0 : 0.85);

    Object.assign(trees.detail, detail.trees);
    occlusionMode = detail.trees.occlusion;
    if (occlusionMode !== "depth") trees.setDepthTexture(null);

    Object.assign(flora.detail, detail.flora);
    Object.assign(detail.clusters, resolved.clusters);
    Object.assign(detail.cbt, resolved.cbt);
    Object.assign(detail.vsm, resolved.vsm);
    if (detail.modes.shadows !== "vsm" && vsmRenderer) {
      vsmRenderer.dispose();
      vsmRenderer = null;
      vsmSawCbtActive = false;
      shadows.setVsmActive({
        active: false,
        camPos: [0, 0, 0],
        basis: { sunDir: [0, 1, 0], basisU: [1, 0, 0], basisV: [0, 0, 1], zAnchor: 0 },
        originsU: new Int32Array(5),
        originsV: new Int32Array(5),
        reversedDepth: true,
        canopyTransmittance: false,
        debugMode: 0,
      });
    }

    if (detail.clusters.enabled !== rocksUsingClusters) {
      const prevShow = { ...rocks.show };
      group.remove(rocks.object);
      depthScene.remove(rocks.depthGroup);
      rocks.dispose();

      rocksUsingClusters = detail.clusters.enabled;
      rocks = makeRocksInstance(rocksUsingClusters ? partitionedRocks.legacyRocks : currentSolved.rocks);
      applyRocksClimate(rocks);
      Object.assign(rocks.show, prevShow);
      group.add(rocks.object);
      if (!rocksUsingClusters) depthScene.add(rocks.depthGroup);
    }

    Object.assign(rocks.detail, detail.rocks);
    const handoffMid = detail.clusters.voxelHandoffDist;
    const handoffStart = Math.max(24, handoffMid - 11);
    const handoffEnd = handoffMid + 11;
    trees.setVoxelHandoff(handoffStart, handoffEnd);
    clusterBridge.setEnabled(detail.clusters.enabled);
    litter.setClustersEnabled(detail.clusters.enabled);
    clusterBridge.setVoxelTreesEnabled(detail.clusters.voxelTrees);
    clusterBridge.setVoxelHandoff(handoffStart, handoffEnd, detail.clusters.voxelTrees);
    if (!detail.clusters.voxelTrees) {
      clusterBridge.setBoneTransformsBuffer(null, 0);
    }
    if (detail.clusters.voxelTrees !== lastSyncedVoxelTrees || handoffMid !== lastSyncedVoxelHandoff) {
      lastSyncedVoxelTrees = detail.clusters.voxelTrees;
      lastSyncedVoxelHandoff = handoffMid;
      vsmRenderer?.invalidateAll();
      cascadeSampleInit = false;
      reflValid = false;
    }
    cbtBridge.setEnabled(detail.cbt.enabled);
    if (!detail.cbt.enabled) {
      ground.setCbtBounds(0, 0, 32, false);
    }

    uGrassSnow.value = snowCover;
    grass.look.amount = detail.grass.amount * (1 - snowCover * 0.45);
    grass.look.leafShadows = detail.grass.leafShadows;
    grass.show.tufts = detail.grass.tufts;
    grass.show.leaves = detail.grass.fineLeaves;
    Object.assign(grass.distance, detail.grass.distance);
    Object.assign(grass.transitions, detail.grass.transitions);
  };

  syncClimate();
  syncDetail();

  // The engine's own subscription: a caller's `setOnChange` or `subscribe` cannot replace it.
  const unsubscribeSync = sandbox.subscribe((res: SandboxActionResult, nextSolved: SolvedBiome) => {
    if (!res.ok || disposed) return;
    currentSolved = nextSolved;
    substrate.refreshEdaphicTexture(currentSolved.soil);
    canopy.update(currentSolved.canopy, climate.wetness, {
      autumnTurn: phenology.autumnTurn,
      foliageRetention: phenology.foliageRetention,
      snow: snowCover,
    });
    baseMap.set(currentSolved.grassMap.ids);
    grass.mapChanged();
    cbtBridge.refreshGrassMap(currentSolved.grassMap);

    if (res.changedFlora) {
      const prevFloraShow = { ...flora.show };
      flora.setInstances(currentSolved.flora);
      flora.setForces(activeForces);
      Object.assign(flora.show, prevFloraShow);
    }

    if (res.changedTrees) {
      clusterBridge.setBoneTransformsBuffer(null, 0);
      group.remove(trees.object);
      trees.dispose();
      trees = makeTreesInstance();
      trees.setForces(activeForces);
      group.add(trees.object);
      clusterTreeBuild = buildClusterTreeAssemblies(trees.plan, renderTreeSpecies(), 4);
      clusterBridge.setTreeInstances(clusterTreeBuild.instances);
      lastClusterTreeLeafDay = undefined;
    }

    if (res.changedTrees || res.changedFlora) {
      litter.rebuild(currentSolved);
    }

    shadows.setObjects(currentSolved.trees, currentSolved.rocks);
    cascadeSampleInit = false;
    vsmRenderer?.setDynamicCasters(currentSolved.trees, TREE_STRIDE);
    vsmRenderer?.invalidateAll();
    reflValid = false;
    syncClimate();
    syncDetail();
  });

  return {
    object: group,
    recipe,
    atmosphere,
    sky,
    horizon,
    particles,
    shadows,
    substrate,
    canopy,
    get rocks() {
      return rocks;
    },
    clusters: {
      get enabled() {
        return detail.clusters.enabled;
      },
      get voxelTreesEnabled() {
        return detail.clusters.voxelTrees;
      },
      get instanceCount() {
        return clusterBridge.getInstanceCount();
      },
      get stats() {
        return clusterBridge.getStats();
      },
      get assetMetrics() {
        return clusterBridge.getAssetMetrics();
      },
      get mesh() {
        return clusterBridge.mesh;
      },
      getGpuResourceCounts() {
        return clusterBridge.getGpuResourceCounts();
      },
    },
    cbt: {
      get enabled() {
        return detail.cbt.enabled;
      },
      get stats() {
        return cbtBridge.getStats();
      },
      get mesh() {
        return cbtBridge.mesh;
      },
      getGpuResourceCounts() {
        return cbtBridge.getGpuResourceCounts();
      },
    },
    vsm: {
      get enabled() {
        return detail.modes.shadows === "vsm";
      },
      get stats() {
        return detail.modes.shadows === "vsm" && vsmRenderer ? vsmRenderer.getStats(true) : null;
      },
      getGpuResourceCounts() {
        return vsmRenderer ? vsmRenderer.getGpuResourceCounts() : { buffers: 0, textures: 0, querySets: 0 };
      },
      invalidateAll() {
        vsmRenderer?.invalidateAll();
      },
    },
    get trees() {
      return trees;
    },
    get flora() {
      return flora;
    },
    grass,
    ground,
    litter,
    water,
    wind: biomeWind,
    sandbox,
    climate,
    look,
    detail,
    get occlusion() {
      return occlusionMode;
    },
    get ready() {
      return Promise.all([trees.ready, rocks.ready, clusterBridge.ready, cbtBridge.ready, flora.ready, ground.ready, litter.ready]).then(
        ([t, r, c, cb, f, g, l]) => Boolean(t || r || c || cb || f || g || l),
      );
    },
    get groundBaked() {
      return groundBakedPromise;
    },
    get stats(): BiomeStats {
      return {
        recipeId: recipe.id,
        year: sandbox.year,
        rockCount: currentSolved.rockCount,
        treeCount: currentSolved.treeCount,
        groundFloraCount: currentSolved.groundFloraCount,
        epiphyteCount: currentSolved.epiphyteCount,
        floraCount: currentSolved.floraCount,
        grassSpeciesCount: grassSpecies.length,
        meanShelter: currentSolved.meanShelter,
        maxGeneration: sandbox.maxGeneration,
        wildHybridCount: sandbox.wildHybridCount,
        sunElevationDeg: sunElevDeg,
        snow: snowCover,
        phenology,
      };
    },
    get timings(): BiomeFrameTimings {
      return {
        ...frameTimings,
        cbtGpuMs: cbtBridge.getStats()?.totalGpuMs ?? 0,
        clustersGpuMs: clusterBridge.getStats()?.totalGpuMs ?? 0,
        vsmGpuMs: detail.modes.shadows === "vsm" && vsmRenderer ? vsmRenderer.getStats(true).totalGpuMs : 0,
      };
    },
    setClimate(partial) {
      if (partial.atmosphere) Object.assign(climate.atmosphere, partial.atmosphere);
      const { atmosphere: _atm, ...rest } = partial;
      Object.assign(climate, rest);
      syncClimate();
    },
    setDetail(patch) {
      const next = resolveBiomeDetail(detail, patch);
      detail.preset = next.preset;
      detail.modes = next.modes;
      Object.assign(detail.trees, next.trees);
      Object.assign(detail.grass.distance, next.grass.distance);
      Object.assign(detail.grass.transitions, next.grass.transitions);
      detail.grass.amount = next.grass.amount;
      detail.grass.tufts = next.grass.tufts;
      detail.grass.fineLeaves = next.grass.fineLeaves;
      detail.grass.leafShadows = next.grass.leafShadows;
      Object.assign(detail.flora, next.flora);
      Object.assign(detail.rocks, next.rocks);
      Object.assign(detail.clusters, next.clusters);
      Object.assign(detail.cbt, next.cbt);
      Object.assign(detail.vsm, next.vsm);
      Object.assign(detail.post, next.post);
      syncDetail();
    },
    setOcclusion(mode) {
      const next = resolveBiomeDetail(detail, { trees: { occlusion: mode } });
      detail.preset = next.preset;
      detail.modes = next.modes;
      Object.assign(detail.trees, next.trees);
      syncDetail();
    },
    setForces(forces) {
      activeForces = forces.map((f) => ({ ...f }));
      trees.setForces(activeForces);
      grass.setForces(activeForces);
      flora.setForces(activeForces);
    },
    stampDeformation(stamp) {
      cbtBridge.stampDeformation(stamp, lastTimeS);
      deformShadowTicks = 2;
      if (vsmRenderer) {
        const gy = substrate.sampleCpu(stamp.x, stamp.z).height;
        const r = stamp.radius * 2.15;
        vsmRenderer.invalidateWorldBox(stamp.x - r, gy - 1.5, stamp.z - r, stamp.x + r, gy + 1.5, stamp.z + r);
      }
    },
    clearDeformations() {
      cbtBridge.clearDeformations();
      deformShadowTicks = 2;
      vsmRenderer?.invalidateAll();
    },
    update(renderer, camera, timeS, lookAt) {
      if (disposed) return;
      const tUpdateStart = performance.now();
      let tShadowMs = 0;
      let tReflMs = 0;
      let tDepthMs = 0;
      lastTimeS = timeS;
      frameTick++;
      camera.updateWorldMatrix(true, false);
      camera.matrixWorld.decompose(_camPos, _camQuat, _camScale);
      litter.updateCamera(_camPos.x, _camPos.z);
      _camVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _camFrustum.setFromProjectionMatrix(_camVP, THREE.WebGPUCoordinateSystem);

      const camMoved =
        _lastCamPos.distanceToSquared(_camPos) > 4e-4 ||
        1 - Math.abs(_lastCamQuat.dot(_camQuat)) > 2e-5;
      const sunMoved = _lastAuxSun.distanceToSquared(sunVec) > 1e-6;

      // Scroll cloud shadow field slowly downwind and sync volumetric sky + horizon + ambient life.
      const cSpeed = Math.max(0.8, climate.windSpeed * 0.45);
      const wind = windVectorFrom(climate.windHeading, climate.windSpeed);
      uCloud.value.x = wind[0] * timeS * cSpeed;
      uCloud.value.y = wind[1] * timeS * cSpeed;

      shadows.update(sunVec, trees, phenology.foliageRetention, wind, timeS);
      ground.updateLights(sunVec, sunTintVec, shadeTintVec, climate.wetness, snowCover, phenology.autumnTurn, timeS);
      ground.updateCamera(_camPos.x, _camPos.y, _camPos.z);
      sky.update(sunVec, sunTintVec, shadeTintVec, uCloud.value.x, uCloud.value.y, climate.cloudCover, _camPos);
      horizon.update(sunVec, sunTintVec, shadeTintVec, snowCover, phenology.autumnTurn);
      particles.update(camera, sunVec, sunTintVec, shadeTintVec, wind, timeS, snowCover, detail.post.particles);

      if (!grassBaked) {
        grassBaked = true;
        if (grassSpecies.length === 0) {
          resolveGroundBaked();
        } else {
          const jobs: Promise<unknown>[] = [];
          for (let r = 0; r < grassSpecies.length; r++) {
            jobs.push(grass.bakeGround(renderer, r));
          }
          void Promise.all(jobs).then(
            () => resolveGroundBaked(),
            () => resolveGroundBaked(),
          );
        }
      }

      // Zero-readback GPU SO(3) skeletal wind handoff from `webgpu-trees` -> `webgpu-clusters`
      // before planar reflections, shadows, and main VisBuffer passes so main-camera wind & promoted
      // slots step once per frame and voxel crowns/shadows sway in exact lockstep with near Cambium trees.
      const voxelTreesActive =
        detail.clusters.voxelTrees && trees.detail.farMode === "voxels" && trees.object.visible;
      const voxelHandoffMid = detail.clusters.voxelHandoffDist;
      const voxelHandoffStart = Math.max(24, voxelHandoffMid - 11);
      const voxelHandoffEnd = voxelHandoffMid + 11;
      // Near shadow range keeps `0.9 * range >= voxelHandoffMid` so Cambium `gone` never creates a shadow gap.
      const voxelNearShadowRange = Math.round(voxelHandoffMid * 1.12) + 4;
      if (voxelTreesActive) {
        trees.setVoxelHandoff(voxelHandoffStart, voxelHandoffEnd);
        const windBridge = trees.syncClusterWind(renderer, camera, timeS);
        clusterBridge.setBoneTransformsBuffer(windBridge?.buffer ?? null, windBridge?.boneCount ?? 0);
        clusterBridge.setVoxelHandoff(voxelHandoffStart, voxelHandoffEnd, Boolean(windBridge));
      } else {
        clusterBridge.setVoxelHandoff(voxelHandoffStart, voxelHandoffEnd, false);
      }

      if (clusterBridge.consumeTreeAssetsDirty()) {
        vsmRenderer?.invalidateAll();
        cascadeSampleInit = false;
      }

      // Frustum-culled half-res MSAA=4 planar reflection pass across visible lakes, tarns, coves, and lagoons.
      const targetScene = (group.parent as THREE.Scene | null)?.isScene ? (group.parent as THREE.Scene) : null;
      const waterInView = Boolean(
        water &&
          water.hasSurface &&
          water.mesh.visible &&
          detail.post.planarReflections &&
          _camPos.y > water.level + 0.05 &&
          _camFrustum.intersectsBox(water.bounds),
      );
      if (water && waterInView && reflRt && targetScene) {
        if (camMoved || sunMoved || !reflValid || (frameTick & 3) === 0) {
          const tRefl0 = performance.now();
          renderer.getDrawingBufferSize(_drawSize);
          const rw = Math.min(640, Math.max(256, Math.round(_drawSize.x * 0.35)));
          const rh = Math.min(400, Math.max(144, Math.round(_drawSize.y * 0.35)));
          if (rw !== reflRt.width || rh !== reflRt.height) {
            reflRt.setSize(rw, rh);
          }
          reflCam.fov = camera.fov;
          reflCam.zoom = camera.zoom;
          reflCam.aspect = camera.aspect;
          reflCam.near = camera.near;
          reflCam.far = camera.far;
          reflCam.updateProjectionMatrix();
          reflCam.position.set(_camPos.x, 2 * water.level - _camPos.y, _camPos.z);
          camera.getWorldDirection(_camFwd);
          reflCam.up.set(0, 1, 0);
          reflCam.lookAt(
            reflCam.position.x + _camFwd.x,
            reflCam.position.y - _camFwd.y,
            reflCam.position.z + _camFwd.z,
          );
          reflCam.updateMatrixWorld();
          reflVP.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse);

          // Everything the pass changes is put back in `finally`, so a pass that throws leaves the host's
          // scene, render target, and detail settings as they were.
          const visGuard = new VisibilityGuard();
          const prevOcc = trees.detail.occlusion;
          const prevFarMode = trees.detail.farMode;
          const prevNearPx = trees.detail.nearPx;
          const prevFarPx = trees.detail.farPx;
          const prevImpPx = trees.detail.impostorPx;
          const prevTreeRange = trees.detail.range;
          const prevRockRange = rocks.detail.rangeScale;
          const prevRt = renderer.getRenderTarget();
          reflValid = false;
          try {
            visGuard.hideAll([water.mesh, grass.object, flora.object, litter.object, particles.object, clusterBridge.mesh, cbtBridge.mesh]);
            trees.detail.occlusion = "off";
            trees.detail.farMode = prevFarMode === "splat" || prevFarMode === "voxels" ? "impostor" : prevFarMode;
            trees.detail.nearPx = 680;
            trees.detail.farPx = 260;
            trees.detail.impostorPx = 200;
            trees.detail.range = 420;
            rocks.detail.rangeScale = 0.55;
            ground.setReflectionClipY(water.level - 0.05);
            clusterBridge.setReflectionClip(true, water.level - 0.05, sunVec, sunTintVec, shadeTintVec);

            rocks.update(renderer, reflCam);
            trees.update(renderer, reflCam, timeS, true);

            renderer.setRenderTarget(reflRt);
            renderer.clear();
            renderer.render(targetScene, reflCam);
            reflValid = true;
          } finally {
            renderer.setRenderTarget(prevRt);
            ground.setReflectionClipY(-9999);
            clusterBridge.setReflectionClip(false, -9999);
            trees.detail.occlusion = prevOcc;
            trees.detail.farMode = prevFarMode;
            trees.detail.nearPx = prevNearPx;
            trees.detail.farPx = prevFarPx;
            trees.detail.impostorPx = prevImpPx;
            trees.detail.range = prevTreeRange;
            rocks.detail.rangeScale = prevRockRange;
            visGuard.restore();
            tReflMs = performance.now() - tRefl0;
          }
        }
        water.setReflection(reflRt.texture, reflVP, true);
      } else if (water) {
        reflValid = false;
        water.setReflection(null, reflVP, false);
      }

      // Compact visible/depth rocks & render 256x128 Hi-Z depth prepass (needed both for tree depth occlusion and VSM page marking).
      rocks.update(renderer, camera);
      trees.detail.occlusion = occlusionMode;
      const wantVsm = detail.modes.shadows === "vsm" && sunVec.y > 0.02;
      let depthForHiZFold: THREE.DepthTexture | null = null;
      if (occlusionMode === "depth" || wantVsm) {
        const tDep0 = performance.now();
        const prevRt = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(depthRt);
          renderer.clear();
          renderer.render(depthScene, camera);
        } finally {
          renderer.setRenderTarget(prevRt);
        }
        depthForHiZFold = depthTex;
        tDepthMs = performance.now() - tDep0;
      }

      // Real-time shadows: Stage 2 Paged 16K VSM or legacy 1536x1536 near-cascade.
      const reversedDepth = Boolean(renderer.reversedDepthBuffer);
      if (detail.modes.shadows === "vsm" && sunVec.y > 0.02) {
        const tSh0 = performance.now();
        const vsm = ensureVsmGpu(renderer);
        if (vsm) {
          const backend = renderer.backend as unknown as {
            get?: (obj: unknown) => { texture?: GPUTexture; buffer?: GPUBuffer } | undefined;
          } | undefined;
          vsm.syncDynamicMode(detail.vsm.dynamicMode);
          if (vsm.needPhysInit) {
            const prevRt = renderer.getRenderTarget();
            renderer.setRenderTarget(shadows.vsmPhysicalRt);
            renderer.clear();
            renderer.setRenderTarget(vsm.vsmScratchDepthRt);
            renderer.clear();
            renderer.setRenderTarget(prevRt);
            vsm.markPhysInitialized();
            vsm.markScratchInitialized();
          }
          if (vsm.vsmStaticPhysicalRt && vsm.needStaticPhysInit) {
            const prevRt = renderer.getRenderTarget();
            renderer.setRenderTarget(vsm.vsmStaticPhysicalRt);
            renderer.clear();
            renderer.setRenderTarget(prevRt);
            vsm.markStaticPhysInitialized();
          }

          const cbtShadowDirty = cbtBridge.consumeShadowDirty();
          if (detail.cbt.enabled && !vsmSawCbtActive && cbtBridge.getActiveBounds().active) {
            vsmSawCbtActive = true;
            vsm.invalidateAll();
          } else if (cbtShadowDirty) {
            const cb = cbtBridge.getActiveBounds();
            if (cb.active) {
              vsm.invalidateWorldBox(cb.cx - cb.half, -200, cb.cz - cb.half, cb.cx + cb.half, 200, cb.cz + cb.half, 2);
            }
          }

          const prep = vsm.beginFrame(
            camera,
            sunVec,
            (x, z) => substrate.sampleCpu(x, z).height,
            detail.vsm,
            wind[2],
          );
          let needRocksMainUpdate = false;

          if (prep.batches.length > 0 || prep.dynamicBatches.length > 0) {
            const visGuard = new VisibilityGuard();
            const prevOcc = trees.detail.occlusion;
            const prevFarMode = trees.detail.farMode;
            const prevNearPx = trees.detail.nearPx;
            const prevFarPx = trees.detail.farPx;
            const prevImpPx = trees.detail.impostorPx;
            const prevTreeRange = trees.detail.range;
            const prevRockRange = rocks.detail.rangeScale;
            const prevRockMinPx = rocks.detail.minScreenPx;
            const prevRockFrustumCull = rocks.detail.frustumCull;
            const prevFloraRange = flora.detail.rangeScale;
            const prevFloraMinPx = flora.detail.minScreenPx;
            const prevFloraFrustumCull = flora.detail.frustumCull;
            const prevRt = renderer.getRenderTarget();
            const prevAutoClear = renderer.autoClear;
            const prevTreesVis = trees.object.visible;
            const prevFloraVis = flora.object.visible;
            const prevRocksVis = rocks.object.visible;
            const prevLitterVis = litter.object.visible;
            try {
              visGuard.hideAll([
                sky.mesh,
                horizon.object,
                ground.mesh,
                water?.mesh,
                grass.object,
                particles.object,
                clusterBridge.mesh,
                cbtBridge.mesh,
              ]);
              trees.detail.occlusion = "off";
              trees.detail.farMode = "dabs";
              trees.detail.nearPx = 140;
              trees.detail.farPx = 28;
              trees.detail.impostorPx = 20;
              const fullShadowTreeRange = Math.max(480, Math.min(820, side * 1.5));
              trees.detail.range = voxelTreesActive ? Math.min(fullShadowTreeRange, voxelNearShadowRange) : fullShadowTreeRange;
              rocks.detail.rangeScale = 4.0;
              rocks.detail.minScreenPx = 0;
              rocks.detail.frustumCull = false;
              flora.detail.rangeScale = 6.0;
              flora.detail.minScreenPx = 0;
              flora.detail.frustumCull = false;
              trees.setShadowPass(true, _camPos);
              flora.setShadowPass(true);
              litter.setShadowPass(true);

              (renderer as unknown as { initTexture?: (t: THREE.Texture) => void }).initTexture?.(canopy.canopyTex);

              const cullCam = vsm.vsmCullCamera;
              const physGpu = backend?.get?.(shadows.vsmPhysicalDepthTex)?.texture ?? null;
              const staticPhysGpu = vsm.vsmStaticPhysicalDepthTex
                ? (backend?.get?.(vsm.vsmStaticPhysicalDepthTex)?.texture ?? null)
                : null;
              const scratchGpu = backend?.get?.(vsm.vsmScratchDepthTex)?.texture ?? null;
              const canopyGpu = backend?.get?.(canopy.canopyTex)?.texture ?? null;
              const batchVP = _vsmBatchVP;
              const anchorGroundY = substrate.sampleCpu(_camPos.x, _camPos.z).height;
              const useSplit = detail.vsm.dynamicMode === "split" && staticPhysGpu !== null;

              if (prep.batches.length > 0) {
                let uMin = Infinity;
                let uMax = -Infinity;
                let vMin = Infinity;
                let vMax = -Infinity;
                const basis = vsm.manager.basis;
                const bu = basis.basisU;
                const bv = basis.basisV;
                for (let bIdx = 0; bIdx < prep.batches.length; bIdx++) {
                  const b = prep.batches[bIdx];
                  const halfW = 4 * b.pageSize + 32;
                  const cu = b.batchCenter[0] * bu[0] + b.batchCenter[1] * bu[1] + b.batchCenter[2] * bu[2];
                  const cv = b.batchCenter[0] * bv[0] + b.batchCenter[1] * bv[1] + b.batchCenter[2] * bv[2];
                  if (cu - halfW < uMin) uMin = cu - halfW;
                  if (cu + halfW > uMax) uMax = cu + halfW;
                  if (cv - halfW < vMin) vMin = cv - halfW;
                  if (cv + halfW > vMax) vMax = cv + halfW;
                }
                const uc = 0.5 * (uMin + uMax);
                const vc = 0.5 * (vMin + vMax);
                const unionHalf = Math.max(64, 0.5 * Math.max(uMax - uMin, vMax - vMin));
                const ux = bu[0] * uc + bv[0] * vc + basis.sunDir[0] * basis.zAnchor;
                const uy = bu[1] * uc + bv[1] * vc + basis.sunDir[1] * basis.zAnchor;
                const uz = bu[2] * uc + bv[2] * vc + basis.sunDir[2] * basis.zAnchor;
                const fovDeg = Math.min(166, Math.max(88, (2 * Math.atan(unionHalf / 110) * 180) / Math.PI));
                const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
                const camDist = Math.max(160, unionHalf / tanHalf + 64);

                cullCam.fov = fovDeg;
                cullCam.aspect = 1;
                cullCam.near = 1;
                cullCam.far = camDist + unionHalf + 400;
                cullCam.position.set(ux + sunVec.x * camDist, uy + sunVec.y * camDist, uz + sunVec.z * camDist);
                cullCam.up.set(0, 1, 0);
                if (Math.hypot(sunVec.x, sunVec.z) < 0.01) cullCam.up.set(0, 0, -1);
                cullCam.lookAt(ux, uy, uz);
                cullCam.updateMatrixWorld(true);
                cullCam.updateProjectionMatrix();

                rocks.update(renderer, cullCam);
                needRocksMainUpdate = true;
                trees.update(renderer, cullCam, timeS, true);
                flora.update(renderer, cullCam, timeS);
              }

              for (let bIdx = 0; bIdx < prep.batches.length; bIdx++) {
                const batch = prep.batches[bIdx];
                configureVsmBatchOrthoCamera({
                  camera: vsm.vsmOrthoCamera,
                  basis: vsm.manager.basis,
                  batchCenter: batch.batchCenter,
                  halfBatchWidth: 4 * batch.pageSize,
                  reversedDepth,
                  outViewProj: batchVP,
                });

                if (useSplit && physGpu && scratchGpu && canopyGpu && staticPhysGpu) {
                  // 1. Render static-only geometry (rocks, litter, ClusterRenderer, CBT) and save into static pool.
                  trees.object.visible = false;
                  flora.object.visible = false;
                  rocks.object.visible = prevRocksVis;
                  litter.object.visible = prevLitterVis;
                  renderer.autoClear = true;
                  renderer.setRenderTarget(vsm.vsmScratchDepthRt);
                  renderer.clear();
                  renderer.render(group, vsm.vsmOrthoCamera);
                  renderer.setRenderTarget(prevRt);

                  clusterBridge.renderShadowBatch(
                    renderer,
                    vsm.vsmScratchDepthTex,
                    vsm.vsmOrthoCamera,
                    reversedDepth,
                    detail.clusters,
                    VSM_SCRATCH_RES,
                    "static",
                  );
                  if (batch.clip <= 2) {
                    cbtBridge.renderShadowBatch(
                      renderer,
                      vsm.vsmScratchDepthTex,
                      batchVP.elements,
                      reversedDepth,
                      detail.cbt,
                      camera,
                      timeS,
                    );
                  }
                  vsm.commitStaticBatchTiles({
                    scratchGpuTex: scratchGpu,
                    staticPhysGpuTex: staticPhysGpu,
                    batch,
                  });

                  // 2. Overlay swaying trees + flora without clearing scratch depth, then blit merged tiles + transmittance.
                  rocks.object.visible = false;
                  litter.object.visible = false;
                  trees.object.visible = prevTreesVis;
                  flora.object.visible = prevFloraVis;
                  renderer.autoClear = false;
                  renderer.setRenderTarget(vsm.vsmScratchDepthRt);
                  renderer.render(group, vsm.vsmOrthoCamera);
                  renderer.setRenderTarget(prevRt);
                  renderer.autoClear = prevAutoClear;

                  if (voxelTreesActive) {
                    clusterBridge.renderShadowBatch(
                      renderer,
                      vsm.vsmScratchDepthTex,
                      vsm.vsmOrthoCamera,
                      reversedDepth,
                      detail.clusters,
                      VSM_SCRATCH_RES,
                      "dynamic",
                    );
                  }

                  vsm.commitBatchTiles({
                    scratchGpuTex: scratchGpu,
                    physGpuTex: physGpu,
                    canopyGpuTex: canopyGpu,
                    batch,
                    reversedDepth,
                    canopyBounds: {
                      x0: canopy.fields.x0,
                      z0: canopy.fields.z0,
                      width: canopy.fields.width,
                      depth: canopy.fields.depth,
                    },
                    anchorGroundY,
                    canopyTransmittance: detail.vsm.canopyTransmittance,
                    sampleCanopyShelter: (wx, wz) => canopy.sampleCpu(wx, wz).shelter,
                  });
                } else {
                  renderer.autoClear = true;
                  renderer.setRenderTarget(vsm.vsmScratchDepthRt);
                  renderer.clear();
                  renderer.render(group, vsm.vsmOrthoCamera);
                  renderer.setRenderTarget(prevRt);

                  clusterBridge.renderShadowBatch(
                    renderer,
                    vsm.vsmScratchDepthTex,
                    vsm.vsmOrthoCamera,
                    reversedDepth,
                    detail.clusters,
                    VSM_SCRATCH_RES,
                  );
                  if (batch.clip <= 2) {
                    cbtBridge.renderShadowBatch(
                      renderer,
                      vsm.vsmScratchDepthTex,
                      batchVP.elements,
                      reversedDepth,
                      detail.cbt,
                      camera,
                      timeS,
                    );
                  }

                  if (physGpu && scratchGpu && canopyGpu) {
                    vsm.commitBatchTiles({
                      scratchGpuTex: scratchGpu,
                      physGpuTex: physGpu,
                      canopyGpuTex: canopyGpu,
                      batch,
                      reversedDepth,
                      canopyBounds: {
                        x0: canopy.fields.x0,
                        z0: canopy.fields.z0,
                        width: canopy.fields.width,
                        depth: canopy.fields.depth,
                      },
                      anchorGroundY,
                      canopyTransmittance: detail.vsm.canopyTransmittance,
                      sampleCanopyShelter: (wx, wz) => canopy.sampleCpu(wx, wz).shelter,
                    });
                  } else {
                    for (let tIdx = 0; tIdx < batch.tiles.length; tIdx++) {
                      const sl = vsm.manager.slots[batch.tiles[tIdx].slotIndex];
                      if (sl) sl.dirty = true;
                    }
                  }
                }
              }

              // Dynamic-only wind overlay batches (split mode): tight per-batch light-cone cull over <= 2 batches.
              if (useSplit && physGpu && scratchGpu && canopyGpu && staticPhysGpu && prep.dynamicBatches.length > 0) {
                rocks.object.visible = false;
                litter.object.visible = false;
                flora.detail.frustumCull = prevFloraFrustumCull;
                trees.detail.nearPx = 240;
                trees.detail.farPx = 68;
                trees.detail.impostorPx = 40;

                const camDistToBatch = _vsmCamDistTmp;
                for (let bIdx = 0; bIdx < prep.dynamicBatches.length; bIdx++) {
                  const batch = prep.dynamicBatches[bIdx];
                  const halfW = 4 * batch.pageSize;
                  const bc = batch.batchCenter;
                  camDistToBatch.set(bc[0] - _camPos.x, bc[1] - _camPos.y, bc[2] - _camPos.z);
                  const maxTreeDist = Math.max(85, camDistToBatch.length() + halfW * 2.0 + 48);
                  const dynTreeRange = Math.min(Math.max(480, Math.min(820, side * 1.5)), maxTreeDist);
                  trees.detail.range = voxelTreesActive ? Math.min(dynTreeRange, voxelNearShadowRange) : dynTreeRange;

                  // Tight cone from sun-side matching this single dynamic batch's ortho box.
                  cullCam.fov = Math.min(78, Math.max(16, (Math.atan((halfW * 1.35) / 40) * 360) / Math.PI));
                  cullCam.aspect = 1;
                  cullCam.near = 10;
                  cullCam.far = 250;
                  cullCam.position.set(bc[0] + sunVec.x * 110, bc[1] + sunVec.y * 110, bc[2] + sunVec.z * 110);
                  cullCam.up.set(0, 1, 0);
                  if (Math.hypot(sunVec.x, sunVec.z) < 0.01) cullCam.up.set(0, 0, -1);
                  cullCam.lookAt(bc[0], bc[1], bc[2]);
                  cullCam.updateMatrixWorld(true);
                  cullCam.updateProjectionMatrix();

                  const drawFloraInBatch = prevFloraVis && batch.clip === 0;
                  trees.object.visible = prevTreesVis;
                  flora.object.visible = drawFloraInBatch;
                  if (prevTreesVis) trees.update(renderer, cullCam, timeS, true);
                  if (drawFloraInBatch) flora.update(renderer, cullCam, timeS);

                  configureVsmBatchOrthoCamera({
                    camera: vsm.vsmOrthoCamera,
                    basis: vsm.manager.basis,
                    batchCenter: bc,
                    halfBatchWidth: halfW,
                    reversedDepth,
                  });
                  vsm.loadStaticBatchToScratch({
                    staticPhysGpuTex: staticPhysGpu,
                    scratchGpuTex: scratchGpu,
                    batch,
                    reversedDepth,
                  });
                  renderer.autoClear = false;
                  renderer.setRenderTarget(vsm.vsmScratchDepthRt);
                  renderer.render(group, vsm.vsmOrthoCamera);
                  renderer.setRenderTarget(prevRt);
                  renderer.autoClear = prevAutoClear;

                  if (voxelTreesActive) {
                    clusterBridge.renderShadowBatch(
                      renderer,
                      vsm.vsmScratchDepthTex,
                      vsm.vsmOrthoCamera,
                      reversedDepth,
                      detail.clusters,
                      VSM_SCRATCH_RES,
                      "dynamic",
                    );
                  }

                  vsm.commitBatchTiles({
                    scratchGpuTex: scratchGpu,
                    physGpuTex: physGpu,
                    canopyGpuTex: canopyGpu,
                    batch,
                    reversedDepth,
                    canopyBounds: {
                      x0: canopy.fields.x0,
                      z0: canopy.fields.z0,
                      width: canopy.fields.width,
                      depth: canopy.fields.depth,
                    },
                    anchorGroundY,
                    canopyTransmittance: detail.vsm.canopyTransmittance,
                    sampleCanopyShelter: (wx, wz) => canopy.sampleCpu(wx, wz).shelter,
                  });
                }
              }
            } finally {
              renderer.autoClear = prevAutoClear;
              trees.object.visible = prevTreesVis;
              flora.object.visible = prevFloraVis;
              rocks.object.visible = prevRocksVis;
              litter.object.visible = prevLitterVis;
              renderer.setRenderTarget(prevRt);
              trees.setShadowPass(false);
              flora.setShadowPass(false);
              litter.setShadowPass(false);
              trees.detail.occlusion = prevOcc;
              trees.detail.farMode = prevFarMode;
              trees.detail.nearPx = prevNearPx;
              trees.detail.farPx = prevFarPx;
              trees.detail.impostorPx = prevImpPx;
              trees.detail.range = prevTreeRange;
              rocks.detail.rangeScale = prevRockRange;
              rocks.detail.minScreenPx = prevRockMinPx;
              rocks.detail.frustumCull = prevRockFrustumCull;
              flora.detail.rangeScale = prevFloraRange;
              flora.detail.minScreenPx = prevFloraMinPx;
              flora.detail.frustumCull = prevFloraFrustumCull;
              visGuard.restore();
            }
          }

          tShadowMs = performance.now() - tSh0;
          const threeStateGpuBuf = backend?.get?.(shadows.vsmStateAttr)?.buffer ?? null;
          vsm.syncBuffersToThree(
            threeStateGpuBuf,
            shadows.vsmStateData,
            shadows.vsmStateAttr,
            shadows.vsmPageTableTex,
            tShadowMs,
            detail.vsm.debugMode,
          );
          shadows.setVsmActive({
            active: true,
            camPos: [_camPos.x, _camPos.y, _camPos.z],
            basis: vsm.manager.basis,
            originsU: vsm.manager.originsU,
            originsV: vsm.manager.originsV,
            reversedDepth,
            canopyTransmittance: detail.vsm.canopyTransmittance,
            debugMode: vsmDebugModeIndex(detail.vsm.debugMode),
          });
          // Restore main camera visibility for rocks when updated for static shadow batches.
          if (needRocksMainUpdate) rocks.update(renderer, camera);
        }
      } else if (detail.modes.shadows === "cascade" && detail.post.nearShadows && sunVec.y > 0.02) {
        const cbtShadowDirty = cbtBridge.consumeShadowDirty();
        const cascadeDue =
          deformShadowTicks > 0 ||
          cbtShadowDirty ||
          (camMoved || sunMoved || !cascadeSampleInit ? (frameTick & 1) === 1 || !cascadeSampleInit : (frameTick & 7) === 2);
        if (cascadeDue) {
          const tSh0 = performance.now();
          if (deformShadowTicks > 0) deformShadowTicks--;
          shadows.updateCascadeCamera(camera, sunVec, reversedDepth);
          const visGuard = new VisibilityGuard();
          const prevOcc = trees.detail.occlusion;
          const prevFarMode = trees.detail.farMode;
          const prevNearPx = trees.detail.nearPx;
          const prevFarPx = trees.detail.farPx;
          const prevImpPx = trees.detail.impostorPx;
          const prevTreeRange = trees.detail.range;
          const prevRockRange = rocks.detail.rangeScale;
          const prevRockMinPx = rocks.detail.minScreenPx;
          const prevFloraRange = flora.detail.rangeScale;
          const prevFloraMinPx = flora.detail.minScreenPx;
          const prevRt = renderer.getRenderTarget();
          try {
            visGuard.hideAll([
              sky.mesh,
              horizon.object,
              ground.mesh,
              water?.mesh,
              grass.object,
              particles.object,
              clusterBridge.mesh,
              cbtBridge.mesh,
            ]);
            trees.detail.occlusion = "off";
            trees.detail.farMode = "dabs";
            trees.detail.nearPx = 460;
            trees.detail.farPx = 210;
            trees.detail.impostorPx = 160;
            trees.detail.range = voxelTreesActive ? Math.min(175, voxelNearShadowRange) : 175;
            rocks.detail.rangeScale = 2.5;
            rocks.detail.minScreenPx = 0;
            flora.detail.rangeScale = 6.0;
            flora.detail.minScreenPx = 0;
            trees.setShadowPass(true, _camPos);
            flora.setShadowPass(true);
            litter.setShadowPass(true);

            const cullCam = shadows.cascadeCullCamera;
            rocks.update(renderer, cullCam);
            trees.update(renderer, cullCam, timeS, true);
            flora.update(renderer, cullCam, timeS);

            // Initialize sample depth target once on GPU with identical Depth32Float format, then copy from write-only cascadeRt.
            if (!cascadeSampleInit) {
              cascadeSampleInit = true;
              renderer.setRenderTarget(shadows.cascadeSampleRt);
              renderer.clear();
            }
            renderer.setRenderTarget(shadows.cascadeRt);
            renderer.clear();
            renderer.render(group, shadows.cascadeCamera);
            renderer.setRenderTarget(prevRt);
            clusterBridge.renderShadowCascade(renderer, shadows, detail.clusters);
            cbtBridge.renderShadowCascade(renderer, shadows, detail.cbt, camera, timeS);
            renderer.copyTextureToTexture(shadows.cascadeRenderDepthTex, shadows.cascadeSampleDepthTex);
            rocks.update(renderer, camera);
          } finally {
            renderer.setRenderTarget(prevRt);
            trees.setShadowPass(false);
            flora.setShadowPass(false);
            litter.setShadowPass(false);
            trees.detail.occlusion = prevOcc;
            trees.detail.farMode = prevFarMode;
            trees.detail.nearPx = prevNearPx;
            trees.detail.farPx = prevFarPx;
            trees.detail.impostorPx = prevImpPx;
            trees.detail.range = prevTreeRange;
            rocks.detail.rangeScale = prevRockRange;
            rocks.detail.minScreenPx = prevRockMinPx;
            flora.detail.rangeScale = prevFloraRange;
            flora.detail.minScreenPx = prevFloraMinPx;
            visGuard.restore();
            tShadowMs = performance.now() - tSh0;
          }
        }
      } else {
        shadows.disableCascade();
      }

      {
        const tOcc0 = performance.now();
        let clusterOccluderDepth: THREE.DepthTexture | null = depthForHiZFold;
        if (voxelTreesActive && detail.clusters.enableHiZ) {
          const occRt = ensureTreeOccluderRt();
          const visGuardOcc = new VisibilityGuard();
          const prevRtOcc = renderer.getRenderTarget();
          const prevAutoClearOcc = renderer.autoClear;
          const prevOccMode = trees.detail.occlusion;
          const prevTreeRange = trees.detail.range;
          try {
            // Restrict near occluder depth strictly in front of the handoff band so handoff trees
            // never write depth that could self-occlude their voxel counterparts.
            trees.detail.occlusion = occlusionMode;
            trees.setDepthTexture(occlusionMode === "depth" ? depthTex : null);
            trees.detail.range = Math.max(20, voxelHandoffStart - 2);
            trees.setShadowPass(true, _camPos);
            trees.update(renderer, camera, timeS, true);

            renderer.autoClear = true;
            renderer.setRenderTarget(occRt);
            renderer.clear();
            renderer.render(depthScene, camera);

            visGuardOcc.hideAll([
              sky.mesh,
              horizon.object,
              ground.mesh,
              water?.mesh,
              grass.object,
              flora.object,
              litter.object,
              particles.object,
              rocks.object,
              clusterBridge.mesh,
              cbtBridge.mesh,
            ]);
            renderer.autoClear = false;
            renderer.render(group, camera);
            clusterOccluderDepth = treeOccluderTex;
          } finally {
            trees.setShadowPass(false);
            trees.detail.occlusion = prevOccMode;
            trees.detail.range = prevTreeRange;
            renderer.autoClear = prevAutoClearOcc;
            renderer.setRenderTarget(prevRtOcc);
            visGuardOcc.restore();
          }
          tDepthMs += performance.now() - tOcc0;
        }

        const atmo = climate.atmosphere;
        const mieExt = 5.5e-5 * atmo.mie * atmo.turbidity * atmo.hazeDensity;
        const betaExt: [number, number, number] = [
          5.8e-6 * atmo.rayleigh * 2.2 + mieExt,
          13.5e-6 * atmo.rayleigh * 2.2 + mieExt,
          33.1e-6 * atmo.rayleigh * 2.2 + mieExt,
        ];
        clusterBridge.renderMainAndFoldHiZ(
          renderer,
          camera,
          {
            sunDir: [sunVec.x, sunVec.y, sunVec.z],
            skyLut: atmosphere.skyLut,
            shadowMap: shadows.shadowTex,
            cascadeDepthTex: shadows.vsmEnabled
              ? shadows.vsmPhysicalDepthTex
              : shadows.cascadeEnabled
                ? shadows.cascadeSampleDepthTex
                : null,
            vsmPageTableTex: shadows.vsmEnabled ? shadows.vsmPageTableTex : null,
            biomeEnv: {
              sunTint: [sunTintVec.x, sunTintVec.y, sunTintVec.z],
              shadeTint: [shadeTintVec.x, shadeTintVec.y, shadeTintVec.z],
              waterLevel: rocks.environment.waterLevel,
              moss: rocks.environment.moss,
              lichen: rocks.environment.lichen,
              wetness: climate.wetness,
              snow: snowCover,
              hazeScaleHeight: atmo.hazeScaleHeight,
              groundElevation: atmo.groundElevation,
              aerialStrength: atmo.aerialStrength,
              sunIntensity: atmo.sunIntensity,
              betaExt,
              mieAnisotropy: atmo.mieAnisotropy,
              cascadeViewProj: shadows.cascadeViewProj.elements,
              cascadeResolution: shadows.cascadeResolution,
              cascadeHalfMeters: 48,
              cascadeReversedDepth: shadows.cascadeReversedDepth,
              useCascade: shadows.cascadeEnabled,
              useVsm: shadows.vsmEnabled,
              vsmCanopyTransmittance: shadows.vsmCanopyTransmittance,
              vsmBasisU: [shadows.vsmBasisU.x, shadows.vsmBasisU.y, shadows.vsmBasisU.z],
              vsmBasisV: [shadows.vsmBasisV.x, shadows.vsmBasisV.y, shadows.vsmBasisV.z],
              vsmDepthX: shadows.vsmDepthInfo.x,
              vsmDepthY: shadows.vsmDepthInfo.y,
              vsmOrigins: shadows.vsmOrigins.map((v) => [v.x, v.y, v.z, v.w] as const),
              shadowArea: [
                shadows.bounds.x0,
                shadows.bounds.z0,
                1 / Math.max(1e-4, shadows.bounds.width),
                1 / Math.max(1e-4, shadows.bounds.depth),
              ],
            },
          },
          detail.clusters,
          depthForHiZFold,
          clusterOccluderDepth,
        );

        cbtBridge.renderMainAndFoldHiZ(
          renderer,
          camera,
          {
            sunDir: [sunVec.x, sunVec.y, sunVec.z],
            sunTint: [sunTintVec.x, sunTintVec.y, sunTintVec.z],
            shadeTint: [shadeTintVec.x, shadeTintVec.y, shadeTintVec.z],
            wetness: climate.wetness,
            snow: snowCover,
            autumnTurn: phenology.autumnTurn,
            foliageRetention: phenology.foliageRetention,
            waterLevel: recipe.water ? recipe.water.level : -999,
            cloudOffX: uCloud.value.x,
            cloudOffZ: uCloud.value.y,
            cloudCover: climate.cloudCover,
            windDirX: wind[0],
            windDirZ: wind[1],
            windSpeed: wind[2],
            windHeadingRad: (climate.windHeading * Math.PI) / 180,
            hazeScaleHeight: atmo.hazeScaleHeight,
            groundElevation: atmo.groundElevation,
            aerialStrength: atmo.aerialStrength,
            sunIntensity: atmo.sunIntensity,
            betaExt,
            mieAnisotropy: atmo.mieAnisotropy,
            timeS,
          },
          detail.cbt,
          depthForHiZFold,
          vsmRenderer?.stateBuffer ?? null,
        );
        const cbtBounds = cbtBridge.getActiveBounds();
        ground.setCbtBounds(cbtBounds.cx, cbtBounds.cz, cbtBounds.half, cbtBounds.active);
      }

      if (occlusionMode === "depth") {
        trees.setDepthTexture(depthTex);
      } else {
        trees.setDepthTexture(null);
      }

      const tTrees0 = performance.now();
      trees.update(renderer, camera, timeS);
      const tTreesMs = performance.now() - tTrees0;

      const tFlora0 = performance.now();
      flora.update(renderer, camera, timeS);
      const tFloraMs = performance.now() - tFlora0;

      // Decoupled VSM GPU page marking: runs after terrain+cluster+CBT Hi-Z fold AND main-camera trees/flora update
      // so tall tree crowns, canopies, and boulders mark their own VSM pages regardless of `trees.detail.occlusion`.
      if (wantVsm && vsmRenderer && depthForHiZFold) {
        const backend = renderer.backend as unknown as {
          get?: (obj: unknown) => { texture?: GPUTexture } | undefined;
        } | undefined;
        if (vsmRenderer.needMarkDepthInit) {
          const prevRt = renderer.getRenderTarget();
          renderer.setRenderTarget(vsmRenderer.vsmMarkDepthRt);
          renderer.clear();
          renderer.setRenderTarget(prevRt);
          vsmRenderer.markMarkDepthInitialized();
        }
        renderer.copyTextureToTexture(depthForHiZFold, vsmRenderer.vsmMarkDepthTex);
        const visGuardMark = new VisibilityGuard();
        const prevRtMark = renderer.getRenderTarget();
        const prevAutoClearMark = renderer.autoClear;
        try {
          visGuardMark.hideAll([
            sky.mesh,
            horizon.object,
            ground.mesh,
            water?.mesh,
            grass.object,
            litter.object,
            particles.object,
            rocks.object,
            clusterBridge.mesh,
            cbtBridge.mesh,
          ]);
          trees.setShadowPass(true, _camPos);
          flora.setShadowPass(true);
          renderer.autoClear = false;
          renderer.setRenderTarget(vsmRenderer.vsmMarkDepthRt);
          renderer.render(group, camera);
        } finally {
          trees.setShadowPass(false);
          flora.setShadowPass(false);
          renderer.setRenderTarget(prevRtMark);
          renderer.autoClear = prevAutoClearMark;
          visGuardMark.restore();
        }
        const vsmMarkGpu = backend?.get?.(vsmRenderer.vsmMarkDepthTex)?.texture ?? null;
        vsmRenderer.dispatchMarkPages(vsmMarkGpu, camera, reversedDepth, detail.vsm.forceTierB);
      }

      // Gentle camera clear-sphere parting tall blades right around Forest Floor lenses without mowing a bald circle.
      const eyeSite = substrate.sampleCpu(_camPos.x, _camPos.z);
      const eyeAbove = _camPos.y - eyeSite.height;
      if (eyeAbove < 0.85) {
        camera.getWorldDirection(_camFwd);
        const cx = _camPos.x + _camFwd.x * 0.25;
        const cz = _camPos.z + _camFwd.z * 0.25;
        const qx = Math.round(cx * 8);
        const qz = Math.round(cz * 8);
        if (!clearActive || qx !== lastClearCellX || qz !== lastClearCellZ) {
          clearActive = true;
          lastClearCellX = qx;
          lastClearCellZ = qz;
          const things: GrassThing[] = [
            { x: cx, y: eyeSite.height + 0.12, z: cz, radius: 0.44, flat: true },
          ];
          grass.setThings(things);
        }
      } else if (clearActive) {
        clearActive = false;
        grass.setThings([]);
      }

      const tGrass0 = performance.now();
      grass.update(renderer, camera, timeS, lookAt);
      const tGrassMs = performance.now() - tGrass0;

      water?.update(sunVec, sunTintVec, shadeTintVec, wind, timeS, snowCover);
      _lastCamPos.copy(_camPos);
      _lastCamQuat.copy(_camQuat);
      _lastAuxSun.copy(sunVec);

      const tUpdateTotal = performance.now() - tUpdateStart;
      frameTimings.updateCpuMs = smoothTiming(frameTimings.updateCpuMs, tUpdateTotal);
      frameTimings.shadowCpuMs = smoothTiming(frameTimings.shadowCpuMs, tShadowMs);
      frameTimings.reflectionCpuMs = smoothTiming(frameTimings.reflectionCpuMs, tReflMs);
      frameTimings.depthCpuMs = smoothTiming(frameTimings.depthCpuMs, tDepthMs);
      frameTimings.treesCpuMs = smoothTiming(frameTimings.treesCpuMs, tTreesMs);
      frameTimings.grassCpuMs = smoothTiming(frameTimings.grassCpuMs, tGrassMs);
      frameTimings.floraCpuMs = smoothTiming(frameTimings.floraCpuMs, tFloraMs);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resolveGroundBaked();
      unsubscribeSync();
      reflRt?.dispose();
      vsmRenderer?.dispose();
      vsmRenderer = null;
      shadows.dispose();
      treeOccluderRt?.dispose();
      treeOccluderTex?.dispose();
      treeOccluderRt = null;
      treeOccluderTex = null;
      depthRt.dispose();
      depthTex.dispose();
      depthMat.dispose();
      water?.dispose();
      ground.dispose();
      litter.dispose();
      horizon.dispose();
      particles.dispose();
      rocks.dispose();
      clusterBridge.dispose();
      cbtBridge.dispose();
      flora.dispose();
      artistConkPool?.dispose();
      grass.dispose();
      finalMap.dispose();
      trees.dispose();
      canopy.dispose();
      substrate.dispose();
      noiseTex.dispose();
      sky.dispose();
      atmosphere.dispose();
    },
  };
}
