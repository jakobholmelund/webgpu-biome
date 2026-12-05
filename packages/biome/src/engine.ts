// Main `webgpu-biome` orchestrator: composes `Atmosphere`, `BiomeSubstrate`,
// `SolvedBiome`, `BiomeCanopy`, `Trees`, `Grass`, and `BiomeGround` under one API.

import * as THREE from "three/webgpu";
import { clamp, float, mix, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { type Grass, type GrassThing, type MapSource, cloneSpecies, createGrass, mixedMap, mowStripes, speciesMap } from "webgpu-grass";
import { ALL_SPECIES, type Atmosphere, type OcclusionMode, type TreeGrowthModel, type TreeLook, type Trees, type TreesOptions, createAtmosphere, createTrees } from "webgpu-trees";
import { type BiomeCanopy, bakeCanopyCpu, createCanopyMap } from "./canopy.ts";
import { type ClimateOptions, DEFAULT_CLIMATE, type PhenologyState, effectiveSnow, evalDaylightTints, evalPhenology, evalSolarDirection, windVectorFrom } from "./climate.ts";
import { type BiomeDetail, type BiomeDetailPatch, type BiomeQualityPreset, biomeDetailForPreset, resolveBiomeDetail } from "./detail.ts";
import { type SolvedBiome, solveBiomeStrata } from "./ecotone.ts";
import { ALL_FLORA_SPECIES, type Flora, createFlora } from "webgpu-flora";
import { type BiomeGround, createBiomeGround, makeSharedNoiseTexture } from "./ground.ts";
import { type BiomeHorizon, createBiomeHorizon } from "./horizon.ts";
import { type BiomeParticles, createBiomeParticles } from "./particles.ts";
import { DEFAULT_SOLVE_SETTINGS } from "./recipe-specs.ts";
import { BIOME_RECIPES, type BiomeRecipe, type BiomeRecipeId } from "./recipes.ts";
import { ALL_ROCK_SPECIES, ROCK_SPECIES, type Rocks, createRocks } from "webgpu-rocks";
import { type BiomeSandbox, type SandboxActionResult, createBiomeSandbox } from "./sandbox.ts";
import { type BiomeShadows, createBiomeShadows } from "./shadows.ts";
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
  /** Woody growth model for initial trees and subsequent sandbox rebuilds. Defaults to classic. */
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
  readonly trees: Trees;
  readonly flora: Flora;
  readonly grass: Grass;
  readonly ground: BiomeGround;
  readonly water: BiomeWater | null;
  readonly wind: BiomeWind;
  readonly sandbox: BiomeSandbox;
  readonly climate: ClimateOptions;
  readonly look: TreeLook;
  readonly detail: BiomeDetail;
  readonly occlusion: OcclusionMode;
  readonly ready: Promise<boolean>;
  readonly stats: BiomeStats;
  setClimate(partial: Partial<ClimateOptions>): void;
  setDetail(patch: BiomeQualityPreset | BiomeDetailPatch): void;
  setOcclusion(mode: OcclusionMode): void;
  /** Inject up to 8 external radial/vortex/directional wind forces across trees, grass, and flora. */
  setForces(forces: readonly WindForce[]): void;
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

  const shadows = createBiomeShadows({
    grid,
    substrate,
    shape: recipe.terrain,
    waterLevel: recipe.water?.level,
    trees: currentSolved.trees,
    treeSpecies: sandbox.species,
    rocks: currentSolved.rocks,
    rockSpecies: ALL_ROCK_SPECIES,
  });

  const makeTreesInstance = () =>
    createTrees({
      trees: currentSolved.trees,
      species: sandbox.species,
      leans: currentSolved.treeLeans,
      tints: currentSolved.treeTints,
      growthModel: options.growthModel,
      seasonal: options.seasonal,
      cambium: options.cambium,
      grow: options.grow,
      look,
      scans: options.scans,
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
    shadows.groundSunAt(xz, yWorld).mul(cloudSunAt(xz));

  const grassSpecies = cloneSpecies(recipe.grassSpecies);
  const baseMap = speciesMap(currentSolved.grassMap, grassSpecies.length);
  const finalMap: MapSource =
    recipe.grassMixes && recipe.grassMixes.length > 0 ? mixedMap(baseMap, recipe.grassMixes) : baseMap;
  const mow = recipe.mow ? mowStripes(recipe.mow) : undefined;

  const baseDetail = resolveBiomeDetail(biomeDetailForPreset("balanced"), options.detail);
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
      instances: currentSolved.flora,
      species: ALL_FLORA_SPECIES,
      detail: detail.flora,
      scans: options.scans !== false,
      world: {
        height: (xz) => substrate.sample(xz),
        sun: sunBelowCanopy,
        sky: (xz) => canopy.skyAt(xz),
        tint: (xz) => canopy.tintAt(xz).mul(edaphicFoliarTint(xz)),
        windShelter: (xz) => biomeWind.understoryShelterAt(xz),
        air: (colour, at) => atmosphere.air(colour, at),
      },
    });

  let flora = makeFloraInstance();
  group.add(flora.object);

  const rocks = createRocks({
    instances: currentSolved.rocks,
    species: ALL_ROCK_SPECIES,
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
  group.add(rocks.object);

  const primaryRockId = recipe.rules.rocks?.[0]?.speciesId;
  const bedrockLayer = primaryRockId ? (ROCK_SPECIES[primaryRockId]?.scanLayer ?? 0) : 0;

  const ground = createBiomeGround({
    grid,
    substrate,
    canopy,
    trees,
    grass,
    map: finalMap,
    atmosphere,
    noiseTex,
    sunAt: sunBelowCanopy,
    obstacleAt: (xz) => shadows.obstacleAt(xz),
    recipeId: recipe.id,
    windHeading: climate.windHeading,
    waterLevel: recipe.water?.level,
    bedrockLayer,
    scans: options.scans !== false,
  });
  group.add(ground.mesh);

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
  depthScene.add(rocks.depthGroup);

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
  let cascadeSampleInit = false;
  let disposed = false;

  const syncClimate = () => {
    const dir = evalSolarDirection(climate.latitude, climate.day, climate.hour);
    sunVec.set(dir[0], dir[1], dir[2]).normalize();
    sunElevDeg = (Math.asin(Math.min(1, Math.max(-1, sunVec.y))) * 180) / Math.PI;

    Object.assign(atmosphere.options, climate.atmosphere);
    atmosphere.update(sunVec);

    const { sunTint, shadeTint } = evalDaylightTints(dir, climate.atmosphere);
    sunTintVec.set(sunTint[0], sunTint[1], sunTint[2]);
    shadeTintVec.set(shadeTint[0], shadeTint[1], shadeTint[2]);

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
    trees.style.lichen = climate.lichen;
    trees.style.moss = Math.min(1, 0.36 + climate.wetness * 0.45);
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

    rocks.environment.sun.copy(sunVec);
    rocks.environment.sunTint.copy(sunTintVec);
    rocks.environment.shadeTint.copy(shadeTintVec);
    rocks.environment.wetness = climate.wetness;
    rocks.environment.lichen = climate.lichen;
    rocks.environment.snow = snowCover;
    rocks.environment.moss =
      recipe.id === "mediterraneanKarst"
        ? 0.24
        : recipe.id === "montaneValley"
          ? 0.42
          : recipe.id === "palmLagoon"
            ? 0.45
            : Math.min(1, 0.55 + climate.wetness * 0.45);
    rocks.environment.waterLevel = recipe.water ? recipe.water.level : -999;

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
    horizon.update(sunVec, sunTintVec, shadeTintVec, snowCover, phenology.autumnTurn);
  };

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

    Object.assign(trees.detail, detail.trees);
    occlusionMode = detail.trees.occlusion;
    if (occlusionMode !== "depth") trees.setDepthTexture(null);

    Object.assign(flora.detail, detail.flora);
    Object.assign(rocks.detail, detail.rocks);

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

    if (res.changedFlora) {
      const prevFloraShow = { ...flora.show };
      group.remove(flora.object);
      flora.dispose();
      flora = makeFloraInstance();
      flora.setForces(activeForces);
      Object.assign(flora.show, prevFloraShow);
      group.add(flora.object);
    }

    if (res.changedTrees) {
      group.remove(trees.object);
      trees.dispose();
      trees = makeTreesInstance();
      trees.setForces(activeForces);
      group.add(trees.object);
    }

    shadows.setObjects(currentSolved.trees, currentSolved.rocks);
    cascadeSampleInit = false;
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
    rocks,
    get trees() {
      return trees;
    },
    get flora() {
      return flora;
    },
    grass,
    ground,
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
      return Promise.all([trees.ready, rocks.ready, flora.ready, ground.ready]).then(([t, r, f, g]) => Boolean(t || r || f || g));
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
    setClimate(partial) {
      if (partial.atmosphere) Object.assign(climate.atmosphere, partial.atmosphere);
      const { atmosphere: _atm, ...rest } = partial;
      Object.assign(climate, rest);
      syncClimate();
    },
    setDetail(patch) {
      const next = resolveBiomeDetail(detail, patch);
      detail.preset = next.preset;
      Object.assign(detail.trees, next.trees);
      Object.assign(detail.grass.distance, next.grass.distance);
      Object.assign(detail.grass.transitions, next.grass.transitions);
      detail.grass.amount = next.grass.amount;
      detail.grass.tufts = next.grass.tufts;
      detail.grass.fineLeaves = next.grass.fineLeaves;
      detail.grass.leafShadows = next.grass.leafShadows;
      Object.assign(detail.flora, next.flora);
      Object.assign(detail.rocks, next.rocks);
      Object.assign(detail.post, next.post);
      syncDetail();
    },
    setOcclusion(mode) {
      const next = resolveBiomeDetail(detail, { trees: { occlusion: mode } });
      detail.preset = next.preset;
      Object.assign(detail.trees, next.trees);
      syncDetail();
    },
    setForces(forces) {
      activeForces = forces.map((f) => ({ ...f }));
      trees.setForces(activeForces);
      grass.setForces(activeForces);
      flora.setForces(activeForces);
    },
    update(renderer, camera, timeS, lookAt) {
      if (disposed) return;
      lastTimeS = timeS;
      frameTick++;
      camera.updateWorldMatrix(true, false);
      camera.matrixWorld.decompose(_camPos, _camQuat, _camScale);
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
      sky.update(sunVec, sunTintVec, shadeTintVec, uCloud.value.x, uCloud.value.y, climate.cloudCover, _camPos);
      horizon.update(sunVec, sunTintVec, shadeTintVec, snowCover, phenology.autumnTurn);
      particles.update(camera, sunVec, sunTintVec, shadeTintVec, wind, timeS, snowCover, detail.post.particles);

      if (!grassBaked) {
        grassBaked = true;
        for (let r = 0; r < grassSpecies.length; r++) {
          void grass.bakeGround(renderer, r);
        }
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
          const prevWaterVis = water.mesh.visible;
          const prevGrassVis = grass.object.visible;
          const prevFloraVis = flora.object.visible;
          const prevParticlesVis = particles.object.visible;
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
            water.mesh.visible = false;
            grass.object.visible = false;
            flora.object.visible = false;
            particles.object.visible = false;
            trees.detail.occlusion = "off";
            trees.detail.farMode = prevFarMode === "splat" ? "impostor" : prevFarMode;
            trees.detail.nearPx = 680;
            trees.detail.farPx = 260;
            trees.detail.impostorPx = 200;
            trees.detail.range = 420;
            rocks.detail.rangeScale = 0.55;
            ground.setReflectionClipY(water.level - 0.05);

            rocks.update(renderer, reflCam);
            trees.update(renderer, reflCam, timeS);

            renderer.setRenderTarget(reflRt);
            renderer.clear();
            renderer.render(targetScene, reflCam);
            reflValid = true;
          } finally {
            renderer.setRenderTarget(prevRt);
            ground.setReflectionClipY(-9999);
            trees.detail.occlusion = prevOcc;
            trees.detail.farMode = prevFarMode;
            trees.detail.nearPx = prevNearPx;
            trees.detail.farPx = prevFarPx;
            trees.detail.impostorPx = prevImpPx;
            trees.detail.range = prevTreeRange;
            rocks.detail.rangeScale = prevRockRange;
            water.mesh.visible = prevWaterVis;
            grass.object.visible = prevGrassVis;
            flora.object.visible = prevFloraVis;
            particles.object.visible = prevParticlesVis;
          }
        }
        water.setReflection(reflRt.texture, reflVP, true);
      } else if (water) {
        reflValid = false;
        water.setReflection(null, reflVP, false);
      }

      // Real-time 1536x1536 near-cascade depth shadow map (0-50 m around camera focus).
      if (detail.post.nearShadows && sunVec.y > 0.02) {
        const cascadeDue =
          camMoved || sunMoved || !cascadeSampleInit ? (frameTick & 1) === 1 || !cascadeSampleInit : (frameTick & 3) === 2;
        if (cascadeDue) {
          shadows.updateCascadeCamera(camera, sunVec, Boolean(renderer.reversedDepthBuffer));
          const prevSkyVis = sky.mesh.visible;
          const prevHorizVis = horizon.object.visible;
          const prevGroundVis = ground.mesh.visible;
          const prevWaterVis = water ? water.mesh.visible : false;
          const prevFloraVis = flora.object.visible;
          const prevGrassVis = grass.object.visible;
          const prevParticlesVis = particles.object.visible;
          const prevOcc = trees.detail.occlusion;
          const prevFarMode = trees.detail.farMode;
          const prevNearPx = trees.detail.nearPx;
          const prevFarPx = trees.detail.farPx;
          const prevImpPx = trees.detail.impostorPx;
          const prevTreeRange = trees.detail.range;
          const prevRockRange = rocks.detail.rangeScale;
          const prevRt = renderer.getRenderTarget();
          try {
            sky.mesh.visible = false;
            horizon.object.visible = false;
            ground.mesh.visible = false;
            if (water) water.mesh.visible = false;
            flora.object.visible = false;
            grass.object.visible = false;
            particles.object.visible = false;
            trees.detail.occlusion = "off";
            trees.detail.farMode = "dabs";
            trees.detail.nearPx = 460;
            trees.detail.farPx = 210;
            trees.detail.impostorPx = 160;
            trees.detail.range = 165;
            rocks.detail.rangeScale = 0.55;
            trees.setShadowPass(true);

            const cullCam = shadows.cascadeCullCamera;
            rocks.update(renderer, cullCam);
            trees.update(renderer, cullCam, timeS);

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
            renderer.copyTextureToTexture(shadows.cascadeRenderDepthTex, shadows.cascadeSampleDepthTex);
          } finally {
            renderer.setRenderTarget(prevRt);
            trees.setShadowPass(false);
            trees.detail.occlusion = prevOcc;
            trees.detail.farMode = prevFarMode;
            trees.detail.nearPx = prevNearPx;
            trees.detail.farPx = prevFarPx;
            trees.detail.impostorPx = prevImpPx;
            trees.detail.range = prevTreeRange;
            rocks.detail.rangeScale = prevRockRange;
            sky.mesh.visible = prevSkyVis;
            horizon.object.visible = prevHorizVis;
            ground.mesh.visible = prevGroundVis;
            if (water) water.mesh.visible = prevWaterVis;
            flora.object.visible = prevFloraVis;
            grass.object.visible = prevGrassVis;
            particles.object.visible = prevParticlesVis;
          }
        }
      } else {
        shadows.disableCascade();
      }

      // Compact visible/depth rocks before rendering the terrain + rock Hi-Z prepass.
      rocks.update(renderer, camera);

      trees.detail.occlusion = occlusionMode;
      if (occlusionMode === "depth") {
        const prevRt = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(depthRt);
          renderer.clear();
          renderer.render(depthScene, camera);
        } finally {
          renderer.setRenderTarget(prevRt);
        }
        trees.setDepthTexture(depthTex);
      } else {
        trees.setDepthTexture(null);
      }

      trees.update(renderer, camera, timeS);
      flora.update(renderer, camera, timeS);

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

      grass.update(renderer, camera, timeS, lookAt);
      water?.update(sunVec, sunTintVec, shadeTintVec, wind, timeS, snowCover);
      _lastCamPos.copy(_camPos);
      _lastCamQuat.copy(_camQuat);
      _lastAuxSun.copy(sunVec);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeSync();
      reflRt?.dispose();
      shadows.dispose();
      depthRt.dispose();
      depthTex.dispose();
      depthMat.dispose();
      water?.dispose();
      ground.dispose();
      horizon.dispose();
      particles.dispose();
      rocks.dispose();
      flora.dispose();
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
