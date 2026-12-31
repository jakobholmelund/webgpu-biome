// The tree lab: a Botanical Field Studio over WebGPU.
// Reaches the package only through its public face (../src/index), as any host project would.
//
// URL query flags remain supported for deep-linking & automation (?scene=, ?species=, ?fill=,
// ?hour=, ?wind=, ?day=, ?eye=, ?at=, ?look=, ?prune=, ?stand=, ?far=, ?occlusion=, ?barkTile=,
// ?air=, ?scatter=, ?tier=, ?leaves=, ?scans=, ?showcase=, ?growth=seasonal|cambium, ?seed=, ?fresh).

import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import GUI from "three/addons/libs/lil-gui.module.min.js";
import {
  ALL_SPECIES,
  ATMOSPHERE_RANGES,
  type AtmosphereOptions,
  type BredCohort,
  CAMBIUM_ARCHETYPES,
  type CambiumDna,
  type CambiumRenderHandle,
  DEFAULT_ATMOSPHERE,
  DEFAULT_DETAIL,
  DEFAULT_MAX_TREE_BONES,
  DEFAULT_STYLE,
  DEFAULT_VARIANT_OPTIONS,
  FAR_MODES,
  type FarMode,
  type GrownTree,
  type ImpostorOptions,
  LEAF_KIND_ROWS,
  LOCUS_NAMES,
  LOOK_STYLES,
  type LocusName,
  OCCLUSION_MODES,
  type OcclusionMode,
  OPEN_STAND,
  PRUNINGS,
  type Pruning,
  REGION_ROWS,
  type Region,
  type ScanLook,
  STARTER_SPECIES,
  STYLE_RANGES,
  type Stand,
  TREE_GROWTH_MODELS,
  TREE_LOOKS,
  TREE_STRIDE,
  TWIG_FORMS,
  type TreeDetail,
  type TreeGrowthModel,
  type TreeInstance,
  type TreeLook,
  type TreeSpecies,
  type TreeStyle,
  type Trees,
  type TreesOptions,
  type VariantOptions,
  type WindForce,
  breedCohort,
  checkSpecies,
  clampDna,
  cloneSpecies,
  cookTrees,
  createAtmosphere,
  createCambiumGroup,
  createGpuScatter,
  createTrees,
  decodeCambiumDna,
  decodeDna,
  encodeCambiumDna,
  fitCambiumDnaToTargets,
  forkHeight,
  formOf,
  genomeToScanLook,
  growCambiumGrove,
  growTree,
  leafDayOf,
  measureSkeletonQsm,
  mutateCambiumDna,
  packCookedTrees,
  simulateCambiumTree,
  speciesToCambiumDna,
  speciesToGenome,
  unpackCookedTrees,
} from "../src/index";
import {
  DEFAULT_HILLS_SCATTER,
  type HillsScatterConfig,
  agesRow,
  course,
  grove,
  hillHeight,
  hills,
  makeHillTerrainTexture,
  oneTree,
  specimenRow,
  specimens,
  woodland,
} from "./world";
import { type Standing, disposeEnvelopes, makeEnvelopes } from "./envelope";
import { type BoneColorMode, type BoneOverlayController, type BoneOverlayMode, disposeBoneOverlay, makeBoneOverlay } from "./bones";
import { SKY as SKY_HEX, makeGround, makeSky, sunAt, tintsFor } from "./stage";
import { ARCHITECTURES, type Preset, SHAPES, readPreset, upToDate } from "./presets";
import {
  COMPARE_LAYOUTS,
  COMPARE_MODEL_META,
  type CompareLayout,
  type ComparePlan,
  DEFAULT_SEASONAL_LAB_CONFIG,
  LAB_OBSTACLE_PRESETS,
  type LabObstacleGeometryBox,
  type LabObstaclePreset,
  type ModelAnatomyStats,
  type SeasonalLabConfig,
  type SiteHistoryPreset,
  buildCambiumGrowthOptions,
  buildLabObstacles,
  buildSeasonalGrowthOptions,
  formatCompactCount,
  planCompareLayout,
  summarizeModelStats,
} from "./compare";
import { connectStudio, yieldToPage } from "../../../tooling/studio/lab-client.ts";
import { type ViewName, aspectOf, shotFor } from "./views";

const STORE_KEY = "tree-lab-preset-v3";
const INPUT_STORE_KEY = "tree-lab-input-mode";
const query = new URLSearchParams(location.search);

type SceneName = "one" | "ages" | "compare" | "specimen" | "grove" | "woodland" | "hills" | "course" | "nursery";
type StandMode = "auto" | "open" | "edge" | "interior";
type EyeName = "standing" | "tree" | "overhead" | "course";
type StudioTab = "world" | "compare" | "dna" | "tech" | "species" | "style" | "breed";
type DistanceStop = "close" | "near" | "mid" | "far" | "vista";
type InputMode = "trackpad" | "mouse";
type CompareFocus = "lineup" | TreeGrowthModel | "under" | "foot";

const DISTANCE_STOPS: [string, DistanceStop][] = [
  ["1 Close", "close"],
  ["2 Near", "near"],
  ["3 Mid", "mid"],
  ["4 Far", "far"],
  ["5 Vista", "vista"],
];

const SCENES: [string, SceneName][] = [
  ["One", "one"],
  ["Ages", "ages"],
  ["Compare", "compare"],
  ["Specimen", "specimen"],
  ["Grove", "grove"],
  ["Wood edge", "woodland"],
  ["Hills", "hills"],
  ["Course", "course"],
  ["Nursery", "nursery"],
];
const EYES: [string, EyeName, number][] = [
  ["Standing", "standing", 1.7],
  ["Up a tree", "tree", 8],
  ["Overhead", "overhead", 60],
  ["Course", "course", 30],
];
const HOURS: [string, number][] = [
  ["Dawn", 6],
  ["Morning", 9],
  ["Noon", 13],
  ["Evening", 18],
];
const WINDS: [string, number][] = [
  ["Still", 0],
  ["Breeze", 4],
  ["Wind", 9],
  ["Gale", 16],
];
const SEASONS: [string, number][] = [
  ["Off", 0],
  ["Spring", 110],
  ["Summer", 172],
  ["Autumn", 288],
  ["Winter", 15],
];
const STAND_PRESETS: Record<Exclude<StandMode, "auto">, Stand> = {
  open: { ...OPEN_STAND },
  edge: { enclosure: 0.52, lopsided: 0.62, openX: 0, openZ: 1, canopy: 1.0, gap: 0.35 },
  interior: { enclosure: 0.85, lopsided: 0.05, openX: 0, openZ: 1, canopy: 1.05, gap: 0.2 },
};
const REGION_LABELS: Record<Region, string> = {
  california: "California",
  "pacific-northwest": "Pacific Northwest",
  "great-britain": "Great Britain",
  france: "France",
  ontario: "Ontario",
  netherlands: "Netherlands",
  denmark: "Denmark",
};
const FAR_MODE_INFO: Record<FarMode, string> = {
  hybrid: "Blends distant dabs into octahedral impostor billboards across far distances.",
  impostor: "Single-draw-call GPU-baked hemi-octahedral impostor billboards with dynamic sun lighting.",
  splat: "Tile-culled deferred visibility buffer (8×8 compute patches + 16×16 active-tile hardware resolve, 1× shading).",
  dabs: "Classic coarse foliage dabs and upright trunk strokes without billboard impostors.",
  voxels: "Hands off mid/far crowns beyond the handoff band to external webgpu-clusters 4x4x4 SGGX voxel assemblies.",
  leaves: "Visibility-buffer compute far leaves (64-bit atomic-vec2u-min-max with portable 32-bit 2-pass fallback) and deferred shading.",
};

function fail(text: string): never {
  document.getElementById("fail-text")!.textContent = text;
  document.getElementById("fail")!.classList.add("on");
  throw new Error(text);
}

async function start() {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  if (!("gpu" in navigator)) fail("This page needs WebGPU, which this browser does not have.");
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, trackTimestamp: true, reversedDepthBuffer: true });
  try {
    await renderer.init();
  } catch (err) {
    fail(`WebGPU could not be started here: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) fail("This page needs WebGPU; only WebGL is available here.");
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  // ---- Studio state ----

  let species: TreeSpecies[] = ALL_SPECIES.map((s) => cloneSpecies(s));
  let scanLooks: Record<string, Partial<ScanLook>> = {};
  const nurseryParentNames: [string, string] = ["Oak", "Weeping willow"];
  const nurseryLockedLoci = new Set<LocusName>();
  const nurserySelected = new Set<number>([0, 1]);
  let nurseryMutRate = 0.22;
  let nurseryFocus = 0;
  let nurserySeedCounter = 1;
  const seedInitialCohort = (aName: string, bName: string): BredCohort => {
    const a = species.find((s) => s.name === aName) ?? species[0];
    const b = species.find((s) => s.name === bName) ?? species[1] ?? species[0];
    return breedCohort([speciesToGenome(a, 101), speciesToGenome(b, 202)], {
      count: 12,
      mutationRate: nurseryMutRate,
      mutationStrength: Math.min(0.35, nurseryMutRate * 0.7),
      seed: nurserySeedCounter * 733,
    });
  };
  let nurseryCohort: BredCohort = seedInitialCohort(nurseryParentNames[0], nurseryParentNames[1]);
  const nurseryPositions = (cohort: BredCohort): { x: number; z: number; step: number }[] => {
    let maxR = 4;
    for (const sp of cohort.species) if (sp.crownRadius > maxR) maxR = sp.crownRadius;
    const step = Math.max(15, Math.min(28, maxR * 2.45));
    return cohort.species.map((_, i) => {
      const col = (i % 4) - 1.5;
      const row = Math.floor(i / 4) - 1;
      return { x: col * step, z: row * step, step };
    });
  };
  const style: TreeStyle = { ...DEFAULT_STYLE };
  const detail: TreeDetail = { ...DEFAULT_DETAIL };
  const variants: VariantOptions = {
    ...DEFAULT_VARIANT_OPTIONS,
    stretch: DEFAULT_VARIANT_OPTIONS.stretch ?? 1.3,
    mostShapes: DEFAULT_VARIANT_OPTIONS.mostShapes ?? 12,
    seed: DEFAULT_VARIANT_OPTIONS.seed ?? 0,
  };
  const impostors: Required<ImpostorOptions> = { grid: 8, cell: 32 };
  const scansCfg = {
    enabled: query.get("scans") !== "0",
    barkSize: Number(query.get("barkSize")) === 512 ? 512 : 1024,
    leafCell: Number(query.get("leafCell")) === 256 || Number(query.get("leafCell")) === 512 ? Number(query.get("leafCell")) : 0,
  };
  const scatterCfg: HillsScatterConfig & { engine: "cpu" | "gpu" } = {
    ...DEFAULT_HILLS_SCATTER,
    engine: query.get("scatter") === "gpu" ? "gpu" : "cpu",
  };
  const show = { near: true, mid: true, far: true, wood: true, leaves: query.get("leaves") !== "0" };
  const tierAsked = query.get("tier");
  if (tierAsked !== null) Object.assign(show, { near: tierAsked === "0", mid: tierAsked === "1", far: tierAsked === "2" });

  const hourAsked = Number(query.get("hour"));
  const windAsked = Number(query.get("wind"));
  const dayAsked = Number(query.get("day"));
  const light = {
    day: query.has("day") && Number.isFinite(dayAsked) ? dayAsked : 0,
    hour: query.has("hour") && Number.isFinite(hourAsked) ? hourAsked : 9,
    windSpeed: query.has("wind") && Number.isFinite(windAsked) ? windAsked : 4,
    windHeading: 37,
  };

  const sceneAsked = query.get("scene") === "specimens" ? "specimen" : query.get("scene");
  const farAsked = query.get("far");
  if (farAsked && FAR_MODES.includes(farAsked as FarMode)) detail.farMode = farAsked as FarMode;
  const occAsked = query.get("occlusion");
  if (occAsked && OCCLUSION_MODES.includes(occAsked as OcclusionMode)) detail.occlusion = occAsked as OcclusionMode;
  if (query.get("barkTile") === "0") detail.stochasticBark = false;
  const standAsked = query.get("stand");
  const bakedPineAsked = query.get("bakedPine");
  const bakedPineOverride = bakedPineAsked === "1" ? true : bakedPineAsked === "0" ? false : null;
  const growthAsked = query.get("growth");
  const initialGrowthModel: TreeGrowthModel =
    growthAsked === "seasonal" || growthAsked === "cambium" ? growthAsked : "classic";

  const compareLayoutAsked = query.get("compareLayout");
  const initialCompareLayout: CompareLayout =
    COMPARE_LAYOUTS.some(([, k]) => k === compareLayoutAsked) ? (compareLayoutAsked as CompareLayout) : "trio";
  type FoliageMode = NonNullable<TreesOptions["foliage"]>;
  const foliageQuery = query.get("foliage");
  const requestedFoliage: FoliageMode | null = foliageQuery === "instanced" || foliageQuery === "shared" || foliageQuery === "native" ? foliageQuery : null;
  const compareCfg = {
    foliage: (requestedFoliage ?? "shared") as FoliageMode,
    layout: initialCompareLayout,
    seed: Number.isFinite(Number(query.get("seed"))) ? Math.max(0, Math.round(Number(query.get("seed")))) : 0,
    gapScale: 1,
    visible: {
      classic: initialCompareLayout !== "stack",
      seasonal: initialCompareLayout !== "stack",
      cambium: true,
    } as Record<TreeGrowthModel, boolean>,
    soloBeforeStack: null as Record<TreeGrowthModel, boolean> | null,
    lastSolo: "cambium" as TreeGrowthModel,
    focused: "lineup" as CompareFocus,
    plinths: true,
  };

  interface CompareModelEntry {
    model: TreeGrowthModel;
    trees: Trees;
    ms: number;
    anchor: { x: number; z: number };
    speciesList: TreeSpecies[];
    stats: ModelAnatomyStats;
    gpuMs: number | null;
  }
  let comparePlan: ComparePlan | null = null;
  let compareSet: Record<TreeGrowthModel, CompareModelEntry> | null = null;

  const dnaLab = {
    workingDna: speciesToCambiumDna(species[0]),
    customDna: false,
    archetypeIdx: -1,
    cambiumYears: 0,
    cambiumJoinedForks: true,
    sharedAgeStep: 0,
    naturalSize: false,
    playing: false,
    mutationSeed: 1,
    windBias: 0,
    obstacle: "none" as LabObstaclePreset,
    shyGrove: false,
    standaloneRef: query.get("ref") === "1",
    fitNote: "",
  };
  const seasonalCfg: SeasonalLabConfig = { ...DEFAULT_SEASONAL_LAB_CONFIG };

  const state = {
    scene: (SCENES.find(([, name]) => name === sceneAsked)?.[1] ?? "grove") as SceneName,
    growthModel: initialGrowthModel,
    bakedPine: bakedPineOverride ?? (initialGrowthModel === "seasonal" || initialGrowthModel === "cambium"),
    fill: query.get("fill") === "1",
    envelope: false,
    bones: query.get("bones") === "1",
    boneMode: (query.get("boneMode") === "raw" ? "raw" : "rig") as BoneOverlayMode,
    boneColor: (["ue", "order", "sail"].includes(query.get("boneColor") ?? "") ? query.get("boneColor") : "ue") as BoneColorMode,
    boneMax: Math.max(64, Math.min(1024, Number(query.get("maxBones")) || DEFAULT_MAX_TREE_BONES)),
    boneXray: query.get("xray") !== "0",
    boneMaxTrees: 20,
    aerial: query.get("air") === "1",
    look: (TREE_LOOKS.find((l) => l === query.get("look")) ?? "stylized") as TreeLook,
    prune: (PRUNINGS.find((p) => p === query.get("prune")) ?? "species") as Pruning | "species",
    standMode: (["auto", "open", "edge", "interior"].includes(standAsked ?? "") ? standAsked : "auto") as StandMode,
    showcase: "",
  };
  Object.assign(style, LOOK_STYLES[state.look]);

  const atmosphere = createAtmosphere();

  const applyPreset = (p: Preset) => {
    species = p.species;
    scanLooks = p.scanLooks ? structuredClone(p.scanLooks) : {};
    if (p.look && !query.has("look")) state.look = p.look;
    Object.assign(style, p.style);
    Object.assign(detail, p.detail);
    Object.assign(variants, {
      ...DEFAULT_VARIANT_OPTIONS,
      stretch: DEFAULT_VARIANT_OPTIONS.stretch ?? 1.3,
      mostShapes: DEFAULT_VARIANT_OPTIONS.mostShapes ?? 12,
      seed: DEFAULT_VARIANT_OPTIONS.seed ?? 0,
      ...p.variants,
    });
    if (p.aerial !== undefined && !query.has("air")) state.aerial = p.aerial;
    if (p.atmosphere) Object.assign(atmosphere.options, p.atmosphere);
    if (p.impostors) Object.assign(impostors, p.impostors);
  };
  if (!query.has("fresh") && !query.has("showcase")) {
    try {
      const kept = localStorage.getItem(STORE_KEY);
      const p = kept ? readPreset(JSON.parse(kept)) : null;
      if (p && typeof p !== "string") applyPreset({ ...p, species: upToDate(p.species, ALL_SPECIES) });
    } catch {
      // Ignore unreadable local storage.
    }
  }
  const rowAsked = Number(query.get("species"));
  const seedAsked = Number(query.get("seed"));
  if (query.has("seed") && Number.isSafeInteger(seedAsked)) variants.seed = seedAsked;
  const chosen = { row: Number.isInteger(rowAsked) ? Math.max(0, Math.min(species.length - 1, rowAsked)) : 0 };
  dnaLab.workingDna = speciesToCambiumDna(species[chosen.row]);

  // ---- World: sky, atmosphere & ground ----

  const SKY = new THREE.Color(SKY_HEX);
  const scene = new THREE.Scene();
  scene.background = SKY;
  const fog = new THREE.Fog(SKY, 100, 700);
  scene.fog = fog;
  const setFog = () => {
    const far = state.scene === "course" || state.scene === "hills" ? 2600 : 700;
    fog.near = far * 0.15;
    fog.far = far;
  };
  setFog();

  const plainSky = makeSky();
  const atmSky = atmosphere.makeSkyMesh();
  scene.add(plainSky);
  scene.add(atmSky);
  const syncAir = () => {
    scene.fog = state.aerial ? null : fog;
    plainSky.visible = !state.aerial;
    atmSky.visible = state.aerial;
  };
  syncAir();
  const { mesh: ground, uSun, uSunTint, uShadeTint, materialFor: groundFor, setTerrain, makeObstacleMaterial } = makeGround();
  scene.add(ground);
  const obstacleGroup = new THREE.Group();
  obstacleGroup.name = "lab-obstacles";
  scene.add(obstacleGroup);
  const syncObstacleMeshes = (boxes: readonly LabObstacleGeometryBox[], offsetX = 0) => {
    while (obstacleGroup.children.length > 0) {
      const ch = obstacleGroup.children[0] as THREE.Mesh;
      obstacleGroup.remove(ch);
      ch.geometry.dispose();
      const mat = ch.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
    if (boxes.length === 0) return;
    for (const bx of boxes) {
      const geom = bx.sphere
        ? new THREE.DodecahedronGeometry(bx.radius ?? bx.sx * 0.5, 1)
        : new THREE.BoxGeometry(bx.sx, bx.sy, bx.sz);
      const mat = makeObstacleMaterial();
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(bx.x + offsetX, bx.y, bx.z);
      obstacleGroup.add(mesh);
    }
  };
  let limbImpulse: { startedAt: number; force: WindForce } | null = null;
  let hadLimbImpulse = false;

  let depthRt: THREE.RenderTarget | null = null;
  const depthScene = new THREE.Scene();
  const depthMat = new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: true, depthTest: true });
  const depthGround = new THREE.Mesh(ground.geometry, depthMat);
  depthScene.add(depthGround);
  const ensureDepthRt = () => {
    if (depthRt) return depthRt;
    const dt = new THREE.DepthTexture(256, 128);
    dt.type = THREE.FloatType;
    depthRt = new THREE.RenderTarget(256, 128, { depthBuffer: true, depthTexture: dt });
    return depthRt;
  };

  let shadeFor: {
    key: unknown;
    hour: number;
    structure: number;
    density: number;
    leaves: boolean;
    aerial: boolean;
  } = {
    key: null,
    hour: NaN,
    structure: NaN,
    density: NaN,
    leaves: true,
    aerial: false,
  };

  // ---- Growing trees ----

  const compareEntries = (): CompareModelEntry[] =>
    compareSet ? TREE_GROWTH_MODELS.map((m) => compareSet![m]) : [];
  const visibleCompareEntries = (): CompareModelEntry[] =>
    compareSet ? compareEntries().filter((e) => compareCfg.visible[e.model]) : [];
  const activeTreesList = (): Trees[] => {
    if (state.scene !== "compare" || !compareSet) return [trees];
    const vis = visibleCompareEntries();
    return vis.length > 0 ? vis.map((e) => e.trees) : [compareSet.cambium.trees];
  };
  // Keep the optional baked pine pass identical for every slot in a shared comparison.
  const foliageMode = (): FoliageMode => state.scene === "compare" ? compareCfg.foliage : requestedFoliage ?? "native";
  const makeScanOpts = (model: TreeGrowthModel, looksMap: Record<string, Partial<ScanLook>>) =>
    scansCfg.enabled
      ? {
          barkSize: scansCfg.barkSize,
          ...(scansCfg.leafCell > 0 ? { leafCell: scansCfg.leafCell } : {}),
          ...(Object.keys(looksMap).length > 0 ? { looks: looksMap } : {}),
          ...((bakedPineOverride ?? (foliageMode() === "native" && model !== "classic")) ? { bakedPineShoots: true } : {}),
        }
      : false;

  const treesFor = (): TreeInstance[] => {
    const row = chosen.row;
    const only = (list: TreeInstance[]) => list.map((t) => ({ ...t, species: row }));
    switch (state.scene) {
      case "one":
        return oneTree(row);
      case "ages":
        return agesRow(species[row], row);
      case "compare":
        return [];
      case "specimen":
        return state.fill ? specimenRow(species[row], row) : specimens(species);
      case "grove":
        return state.fill ? only(grove([species[row]])) : grove(species);
      case "woodland":
        return state.fill ? only(woodland(species)) : woodland(species);
      case "hills":
      case "course":
        return state.fill ? only(course([species[row]])) : course(species);
      case "nursery": {
        const pos = nurseryPositions(nurseryCohort);
        return nurseryCohort.species.map((_, i) => ({ x: pos[i].x, y: 0, z: pos[i].z, species: i, seed: 100 + i }));
      }
    }
  };

  interface GrowResult {
    made: Trees;
    count: number;
    ms: number;
    comparePlan?: ComparePlan;
    compareSet?: Record<TreeGrowthModel, CompareModelEntry>;
  }

  let standaloneRefHandle: CambiumRenderHandle | null = null;
  const disposeStandaloneRef = () => {
    if (!standaloneRefHandle) return;
    scene.remove(standaloneRefHandle.group);
    standaloneRefHandle.dispose();
    standaloneRefHandle = null;
  };
  const syncStandaloneRef = () => {
    const active =
      dnaLab.standaloneRef &&
      state.scene === "one" &&
      !dnaLab.shyGrove &&
      state.growthModel === "cambium" &&
      !compareSet;
    if (!active) {
      disposeStandaloneRef();
      if (!compareSet && trees) trees.object.visible = true;
      return;
    }
    disposeStandaloneRef();
    const spActive = species[chosen.row];
    const target = {
      height: spActive.height,
      crownRadius: spActive.crownRadius,
      crownBase: spActive.crownBase,
      trunkRadius: spActive.trunkRadius,
    };
    const v0 = trees.plan.variants[0];
    const p0 = trees.plan.placements[0];
    const stand =
      state.standMode !== "auto"
        ? STAND_PRESETS[state.standMode as Exclude<StandMode, "auto">]
        : (v0?.stand ?? OPEN_STAND);
    const compiled = speciesToCambiumDna(spActive, target, stand);
    const dna = dnaLab.customDna ? clampDna({ ...compiled, ...dnaLab.workingDna }) : compiled;
    const vSeed = trees.grown[0]?.cambium?.seed ?? v0?.seed ?? 1;
    const effYears =
      dnaLab.sharedAgeStep > 0
        ? dnaLab.sharedAgeStep
        : dnaLab.cambiumYears > 0
          ? dnaLab.cambiumYears
          : Math.round(
              Math.max(
                5,
                Math.min(
                  42,
                  5 + (dna.matureYears - 5) * Math.pow(Math.max(0.12, Math.min(1.3, target.height / Math.max(0.5, spActive.height))), 0.72),
                ),
              ),
            );
    const builtObs = buildLabObstacles(dnaLab.obstacle, spActive);
    const reqStems =
      dnaLab.customDna && dnaLab.workingDna.basalStems !== undefined
        ? Math.max(1, Math.min(16, Math.round(dnaLab.workingDna.basalStems)))
        : spActive.architecture === "shrub"
          ? Math.max(2, Math.min(12, Math.round(spActive.stems ?? 5)))
          : v0?.stemCount;
    const sim = simulateCambiumTree(dna, vSeed, {
      years: effYears,
      stand,
      targetSize: target,
      obstacles: builtObs.obstacles,
      ...(dnaLab.windBias > 1e-4 ? { windBias: [dnaLab.windBias, 0] as const } : {}),
      computeShadows: true,
      computeLightVolume: true,
      ...(reqStems !== undefined ? { footStems: reqStems } : {}),
    });
    standaloneRefHandle = createCambiumGroup(sim, {
      bare: !show.leaves,
      useScannedBark: scansCfg.enabled,
      useScannedLeaves: scansCfg.enabled,
      groundShadow: true,
      seed: vSeed,
    });
    if (!dnaLab.naturalSize && sim.height > 1e-3 && sim.crownRadius > 1e-3) {
      const sy = target.height / sim.height;
      const sx = target.crownRadius / sim.crownRadius;
      standaloneRefHandle.group.scale.set(sx, sy, sx);
    }
    if (p0) {
      standaloneRefHandle.group.rotation.y = p0.yaw;
      if (p0.mirror < 0) standaloneRefHandle.group.scale.x *= -1;
    }
    scene.add(standaloneRefHandle.group);
    trees.object.visible = false;
  };

  const disposeGrowResult = (res: GrowResult | null | undefined) => {
    disposeStandaloneRef();
    if (!res) return;
    if (res.compareSet) {
      for (const m of TREE_GROWTH_MODELS) {
        scene.remove(res.compareSet[m].trees.object);
        res.compareSet[m].trees.dispose();
      }
    } else {
      scene.remove(res.made.object);
      res.made.dispose();
    }
  };

  let activeGroveSpecies: TreeSpecies[] | null = null;

  let lastCookOptions: TreesOptions | null = null;
  const growNow = async (): Promise<GrowResult> => {
    lastCookOptions = null;
    activeGroveSpecies = null;
    setTerrain(state.scene === "hills" ? hillHeight : null, scatterCfg.side);
    const t0 = performance.now();

    const spActive = species[chosen.row];
    const builtObs =
      state.scene === "one" || state.scene === "compare"
        ? buildLabObstacles(dnaLab.obstacle, spActive)
        : { obstacles: [], boxes: [] };
    const cambiumOpts = buildCambiumGrowthOptions(dnaLab.workingDna, {
      customDna: dnaLab.customDna,
      years: dnaLab.cambiumYears,
      sharedAgeStep: dnaLab.sharedAgeStep,
      naturalSize: dnaLab.naturalSize,
      joinedForks: dnaLab.cambiumJoinedForks,
      windBias: dnaLab.windBias > 1e-4 ? ([dnaLab.windBias, 0] as const) : undefined,
      obstacles: builtObs.obstacles,
    });
    const seasonalOpts = buildSeasonalGrowthOptions(seasonalCfg, {
      sharedAgeStep: dnaLab.sharedAgeStep,
      naturalSize: dnaLab.naturalSize,
    });

    if (state.scene === "compare") {
      const targetSp = species[chosen.row];
      const plan = planCompareLayout(targetSp, {
        layout: compareCfg.layout,
        seed: compareCfg.seed,
        gapScale: compareCfg.gapScale,
        standMode: state.standMode,
      });
      syncObstacleMeshes(builtObs.boxes, plan.perModel.cambium.anchor.x);
      const built = {} as Record<TreeGrowthModel, CompareModelEntry>;
      let totalCount = 0;
      let totalMs = 0;
      try {
        for (const model of TREE_GROWTH_MODELS) {
          const slotSpecies = Array.from({ length: plan.slotsPerModel }, () => cloneSpecies(targetSp));
          const slots = plan.perModel[model].slots;
          const instances: TreeInstance[] = slots.map((slot, k) => ({
            x: slot.x,
            y: 0,
            z: slot.z,
            species: k,
            seed: slot.seed,
            ...(slot.yaw !== undefined ? { yaw: slot.yaw } : {}),
            ...(slot.size ?? {}),
            ...(state.prune !== "species" ? { pruning: state.prune as Pruning } : {}),
          }));
          const hasExplicitStands = slots.some((s) => s.stand !== undefined);
          const stands = hasExplicitStands ? slots.map((s) => s.stand ?? OPEN_STAND) : undefined;
          const m0 = performance.now();
          const made = createTrees({
            growthModel: model,
            foliage: compareCfg.foliage,
            ...(model === "cambium" && cambiumOpts ? { cambium: cambiumOpts } : {}),
            ...(model === "seasonal" && seasonalOpts ? { seasonal: seasonalOpts } : {}),
            trees: instances,
            species: slotSpecies,
            stands,
            variants: {
              ...variants,
              shapes: 1,
              seeds: 1,
              lean: 0,
              mirror: false,
              stands: hasExplicitStands,
              seed: compareCfg.seed,
            },
            look: state.look,
            scans: makeScanOpts(model, scanLooks),
            impostors: { ...impostors },
            world: state.aerial ? { air: atmosphere.air } : undefined,
          });
          const ms = performance.now() - m0;
          made.object.visible = compareCfg.visible[model];
          built[model] = {
            model,
            trees: made,
            ms,
            anchor: { ...plan.perModel[model].anchor },
            speciesList: slotSpecies,
            stats: summarizeModelStats(model, made.grown, made.pieces, ms, compareCfg.layout),
            gpuMs: null,
          };
          totalCount += instances.length;
          totalMs += ms;
        }
      } catch (err) {
        for (const m of TREE_GROWTH_MODELS) {
          if (built[m]) built[m].trees.dispose();
        }
        throw err;
      }
      return {
        made: built.cambium.trees,
        count: totalCount,
        ms: totalMs,
        comparePlan: plan,
        compareSet: built,
      };
    }

    if (state.scene === "one" && dnaLab.shyGrove && state.growthModel === "cambium") {
      syncObstacleMeshes(builtObs.boxes, 0);
      const targetSp = species[chosen.row];
      const d = Math.max(1.3, targetSp.crownRadius * 0.56);
      const coords = [
        [-d, -d],
        [d, -d],
        [-d, d],
        [d, d],
      ] as const;
      const baseDna = dnaLab.customDna ? clampDna(dnaLab.workingDna) : undefined;
      const effYears =
        dnaLab.sharedAgeStep > 0
          ? dnaLab.sharedAgeStep
          : dnaLab.cambiumYears > 0
            ? dnaLab.cambiumYears
            : undefined;
      const groveMembers = coords.map(([gx, gz], idx) => ({
        species: cloneSpecies(targetSp),
        x: gx,
        z: gz,
        seed: 7000 + idx + (variants.seed ?? 0) * 17,
        ...(effYears !== undefined ? { years: effYears } : {}),
        ...(baseDna ? { dna: baseDna } : {}),
        naturalSize: dnaLab.naturalSize,
        joinedForks: dnaLab.cambiumJoinedForks,
      }));
      const groveTrees = growCambiumGrove(groveMembers, {
        obstacles: builtObs.obstacles,
        ...(dnaLab.windBias > 1e-4 ? { windBias: [dnaLab.windBias, 0] as const } : {}),
      });
      const groveSpecies = groveMembers.map((gm) => gm.species);
      activeGroveSpecies = groveSpecies;
      const groveBySpecies = new WeakMap<TreeSpecies, GrownTree>();
      groveSpecies.forEach((spObj, idx) => groveBySpecies.set(spObj, groveTrees[idx]));
      let fallbackIdx = 0;
      const groveInstances: TreeInstance[] = groveMembers.map((gm, idx) => ({
        x: gm.x,
        y: 0,
        z: gm.z,
        species: idx,
        seed: gm.seed,
        yaw: 0,
      }));
      const made = createTrees({
        growthModel: "cambium",
        foliage: foliageMode(),
        grow: (spArg) => groveBySpecies.get(spArg) ?? groveTrees[fallbackIdx++ % groveTrees.length],
        trees: groveInstances,
        species: groveSpecies,
        variants: { ...variants, shapes: 1, seeds: 1, lean: 0, mirror: false, stands: false },
        look: state.look,
        scans: { ...makeScanOpts("cambium", scanLooks), shootFoliage: true },
        impostors: { ...impostors },
        world: state.aerial ? { air: atmosphere.air } : undefined,
      });
      return { made, count: groveInstances.length, ms: performance.now() - t0 };
    }

    syncObstacleMeshes(state.scene === "one" ? builtObs.boxes : [], 0);
    const applyStand = state.standMode !== "auto" && (state.scene === "one" || state.scene === "specimen");
    const vOpts: VariantOptions =
      state.scene === "ages" || state.scene === "nursery"
        ? { ...variants, shapes: Math.max(12, variants.shapes), stands: false }
        : applyStand
          ? { ...variants, stands: true }
          : { ...variants };

    let treeInput: readonly TreeInstance[] | Float32Array;
    let count: number;
    let prunings: Pruning[] | undefined;
    let stands: Stand[] | undefined;

    if (state.scene === "hills") {
      let packed: Float32Array;
      if (scatterCfg.engine === "gpu") {
        const terrainTex = makeHillTerrainTexture(scatterCfg.side);
        const gpu = createGpuScatter({
          x0: -scatterCfg.side / 2,
          z0: -scatterCfg.side / 2,
          width: scatterCfg.side,
          depth: scatterCfg.side,
          spacing: scatterCfg.spacing,
          maxTrees: 40000,
          terrainTex,
          maxSlopeCos: Math.cos((scatterCfg.maxSlopeDeg * Math.PI) / 180),
          speciesCount: state.fill ? 1 : species.length,
          seed: scatterCfg.seed,
        });
        try {
          const res = await gpu.run(renderer);
          packed = res.packed;
        } finally {
          gpu.dispose();
          terrainTex.dispose();
        }
        if (state.fill) {
          for (let o = 3; o < packed.length; o += TREE_STRIDE) packed[o] = chosen.row;
        }
      } else {
        packed = hills(species, scatterCfg, state.fill ? chosen.row : undefined);
      }
      count = Math.floor(packed.length / TREE_STRIDE);
      treeInput = packed;
      if (state.prune !== "species") prunings = new Array<Pruning>(count).fill(state.prune);
    } else {
      const asked = treesFor();
      treeInput = state.prune === "species" ? asked : asked.map((t) => ({ ...t, pruning: state.prune as Pruning }));
      count = asked.length;
      if (applyStand) {
        const st = STAND_PRESETS[state.standMode as Exclude<StandMode, "auto">];
        stands = new Array<Stand>(count).fill(st);
      }
    }

    const activeSpecies = state.scene === "nursery" ? nurseryCohort.species : species;
    const mergedLooks =
      state.scene === "nursery" ? { ...scanLooks, ...nurseryCohort.scanLooks } : scanLooks;
    const cookOpts: TreesOptions = {
      growthModel: state.growthModel,
      foliage: foliageMode(),
      ...(state.growthModel === "cambium" && cambiumOpts ? { cambium: cambiumOpts } : {}),
      ...(state.growthModel === "seasonal" && seasonalOpts ? { seasonal: seasonalOpts } : {}),
      trees: treeInput,
      species: activeSpecies,
      stands,
      prunings,
      variants: vOpts,
      look: state.look,
      scans: makeScanOpts(state.growthModel, mergedLooks),
      impostors: { ...impostors },
      world: state.aerial ? { air: atmosphere.air } : undefined,
    };
    lastCookOptions = cookOpts;
    const made = createTrees(cookOpts);
    return { made, count, ms: performance.now() - t0 };
  };

  let grownAt: GrowResult = await growNow();
  let trees: Trees = grownAt.made;
  const mountGrowResult = (res: GrowResult) => {
    comparePlan = res.comparePlan ?? null;
    compareSet = res.compareSet ?? null;
    trees = res.made;
    if (res.compareSet) {
      for (const m of TREE_GROWTH_MODELS) scene.add(res.compareSet[m].trees.object);
    } else {
      scene.add(res.made.object);
    }
    syncStandaloneRef();
  };
  mountGrowResult(grownAt);

  // ---- Camera & navigation state ----

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 20000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.085;
  controls.enableZoom = false; // Handled by unified MacBook trackpad / mouse wheel handler.
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.minDistance = 1.5;
  controls.maxDistance = 6000;
  let downX = 0;
  let downY = 0;
  canvas.addEventListener("pointerdown", (e) => {
    cancelGlide();
    downX = e.clientX;
    downY = e.clientY;
    canvas.classList.add("dragging");
  });
  const pickRay = new THREE.Raycaster();
  const pickNdc = new THREE.Vector2();
  const nurseryGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const pickHit = new THREE.Vector3();
  addEventListener("pointerup", (e) => {
    canvas.classList.remove("dragging");
    if (e.target === canvas && state.scene === "nursery" && Math.hypot(e.clientX - downX, e.clientY - downY) < 5) {
      const rect = canvas.getBoundingClientRect();
      pickNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pickNdc.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      pickRay.setFromCamera(pickNdc, camera);
      if (pickRay.ray.intersectPlane(nurseryGroundPlane, pickHit)) {
        const pos = nurseryPositions(nurseryCohort);
        let best = -1;
        let bestDist = Infinity;
        for (let i = 0; i < pos.length; i++) {
          const d = Math.hypot(pickHit.x - pos[i].x, pickHit.z - pos[i].z);
          if (d < pos[i].step * 0.55 && d < bestDist) {
            bestDist = d;
            best = i;
          }
        }
        if (best >= 0) {
          toggleNurseryParent(best);
        }
      }
    }
  });

  const isMac = /Mac|iPod|iPhone|iPad/i.test(navigator.userAgent);
  const storedInput = (() => {
    try {
      return localStorage.getItem(INPUT_STORE_KEY);
    } catch {
      return null;
    }
  })();
  const inputAsked = query.get("input");
  let inputMode: InputMode =
    inputAsked === "trackpad" || inputAsked === "mouse"
      ? inputAsked
      : storedInput === "trackpad" || storedInput === "mouse"
        ? storedInput
        : isMac
          ? "trackpad"
          : "mouse";

  const groundAt = (x: number, z: number) => (state.scene === "hills" ? hillHeight(x, z) : 0);
  const clampAboveGround = (minClearance = 0.65) => {
    const minY = groundAt(camera.position.x, camera.position.z) + minClearance;
    if (camera.position.y < minY) camera.position.y = minY;
  };
  const snapControls = () => {
    const prevDamp = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = prevDamp;
  };

  interface GlideTween {
    fromAt: THREE.Vector3;
    fromLook: THREE.Vector3;
    toAt: THREE.Vector3;
    toLook: THREE.Vector3;
    started: number;
    duration: number;
  }
  let activeGlide: GlideTween | null = null;
  const keyVel = new THREE.Vector3();
  let keyYawVel = 0;
  let keyPitchVel = 0;
  let keyZoomVel = 0;
  const cancelGlide = () => {
    activeGlide = null;
  };
  const zeroKeyMotion = () => {
    keyVel.set(0, 0, 0);
    keyYawVel = 0;
    keyPitchVel = 0;
    keyZoomVel = 0;
  };

  const viewFor = (name: SceneName, eye: EyeName): { at: number[]; look: number[] } => {
    if (name === "one") {
      const sp = species[chosen.row];
      const h = sp.height;
      const d = Math.max(h * 1.5, sp.crownRadius * 3.5, 6);
      if (eye === "standing") return { at: [0, 1.7, d], look: [0, h * 0.5, 0] };
      if (eye === "tree") return { at: [0, 8, d], look: [0, h * 0.55, 0] };
      if (eye === "overhead") return { at: [0, 60, d * 0.5 + 4], look: [0, h * 0.3, 0] };
      return { at: [0, 30, d * 3], look: [0, h * 0.4, 0] };
    }
    if (name === "ages") {
      const sp = species[chosen.row];
      const h = sp.height;
      const d = Math.max(h * 1.8, sp.crownRadius * 5.2, 10);
      if (eye === "standing") return { at: [0, 1.7, d], look: [0, h * 0.45, 0] };
      if (eye === "tree") return { at: [0, 8, d * 0.9], look: [0, h * 0.5, 0] };
      if (eye === "overhead") return { at: [0, 60, d * 0.6 + 6], look: [0, h * 0.3, 0] };
      return { at: [0, 30, d * 2.2], look: [0, h * 0.4, 0] };
    }
    if (name === "compare") {
      const sp = species[chosen.row];
      const plan =
        comparePlan ??
        planCompareLayout(sp, {
          layout: compareCfg.layout,
          seed: compareCfg.seed,
          gapScale: compareCfg.gapScale,
          standMode: state.standMode,
        });
      const halfX = plan.bounds.spanX * 0.5;
      const halfZ = plan.bounds.spanZ * 0.5;
      const maxH = plan.bounds.maxHeight;
      const drawerOpen = typeof document !== "undefined" && !document.body.classList.contains("studio-closed") && innerWidth > 900;
      const fovDeg = typeof camera !== "undefined" ? camera.fov : 50;
      const aspect = typeof camera !== "undefined" ? camera.aspect : 16 / 9;
      const tanV = Math.tan((fovDeg * Math.PI) / 360);
      const effAspect = drawerOpen ? Math.max(0.9, (innerWidth - 380) / Math.max(1, innerHeight)) : aspect;
      const tanH = tanV * effAspect;
      const d = Math.max((halfX * 1.18) / Math.max(0.25, tanH), (maxH * 0.72) / Math.max(0.2, tanV), 8) + halfZ * 0.75;
      const shiftX = drawerOpen ? d * tanV * aspect * (380 / Math.max(800, innerWidth)) * 0.42 : 0;
      const midZ = (plan.bounds.minZ + plan.bounds.maxZ) * 0.5;
      if (eye === "overhead") {
        return { at: [shiftX, Math.max(26, d * 0.9), midZ + d * 0.52], look: [shiftX, maxH * 0.25, midZ] };
      }
      if (eye === "course") {
        return { at: [shiftX, Math.max(18, maxH * 1.3), midZ + d * 1.4], look: [shiftX, maxH * 0.4, midZ] };
      }
      if (eye === "tree") {
        return { at: [shiftX, Math.max(6, maxH * 0.52), midZ + d], look: [shiftX, maxH * 0.48, midZ] };
      }
      return {
        at: [shiftX, Math.max(1.7, maxH * 0.26), midZ + d],
        look: [shiftX, maxH * 0.44, midZ],
      };
    }
    if (name === "specimen") {
      if (eye === "standing") return { at: [0, 1.7, 80], look: [0, 9, 0] };
      if (eye === "tree") return { at: [0, 8, 60], look: [0, 8, 0] };
      if (eye === "overhead") return { at: [0, 60, 70], look: [0, 0, 0] };
      return { at: [-60, 30, 170], look: [0, 8, 0] };
    }
    if (name === "grove") {
      if (eye === "standing") return { at: [0, 1.7, 20], look: [0, 7, -60] };
      if (eye === "tree") return { at: [0, 8, 20], look: [0, 8, -60] };
      if (eye === "overhead") return { at: [0, 60, 120], look: [0, 0, 0] };
      return { at: [0, 30, 260], look: [0, 8, 0] };
    }
    if (name === "woodland") {
      if (eye === "standing") return { at: [0, 1.6, 100], look: [0, 9, 0] };
      if (eye === "tree") return { at: [12, 8, -70], look: [0, 6, 30] };
      if (eye === "overhead") return { at: [0, 60, 150], look: [0, 0, -20] };
      return { at: [-40, 30, 230], look: [0, 8, -20] };
    }
    if (name === "hills") {
      if (eye === "standing") return { at: [0, hillHeight(0, 38) + 1.7, 38], look: [0, hillHeight(0, -58) + 10, -140] };
      if (eye === "tree") return { at: [-30, hillHeight(-30, 30) + 10, 30], look: [10, 14, -140] };
      if (eye === "overhead") return { at: [0, 110, 240], look: [0, 12, -40] };
      return { at: [-90, 65, 340], look: [0, 10, 0] };
    }
    if (name === "nursery") {
      if (eye === "standing") return { at: [0, 4.2, 66], look: [0, 6.5, 0] };
      if (eye === "tree") return { at: [0, 14, 58], look: [0, 6, 0] };
      if (eye === "overhead") return { at: [0, 76, 22], look: [0, 0, 0] };
      return { at: [0, 28, 86], look: [0, 6, 0] };
    }
    if (eye === "standing") return { at: [180, 1.7, 0], look: [180, 6, -200] };
    if (eye === "tree") return { at: [40, 8, 40], look: [100, 8, 90] };
    if (eye === "overhead") return { at: [0, 60, 400], look: [0, 0, 0] };
    return { at: [-60, 30, 260], look: [0, 10, 0] };
  };

  const defaultEye = (name: SceneName): EyeName => (name === "course" ? "course" : "standing");
  const lookFrom = (at: number[], look: number[]) => {
    cancelGlide();
    zeroKeyMotion();
    camera.position.fromArray(at);
    controls.target.fromArray(look);
    snapControls();
  };
  const glideTo = (at: number[], look: number[], duration = 320) => {
    zeroKeyMotion();
    activeGlide = {
      fromAt: camera.position.clone(),
      fromLook: controls.target.clone(),
      toAt: new THREE.Vector3().fromArray(at),
      toLook: new THREE.Vector3().fromArray(look),
      started: performance.now(),
      duration,
    };
  };
  const eyeAsked = query.get("eye");
  const firstEye = EYES.find(([, name, height]) => name === eyeAsked || String(height) === eyeAsked)?.[1] ?? defaultEye(state.scene);
  {
    const v = viewFor(state.scene, firstEye);
    lookFrom(v.at, v.look);
    const at = (query.get("at") ?? "").split(",").map(Number);
    if (at.length === 6 && at.every(Number.isFinite)) lookFrom(at.slice(0, 3), at.slice(3));
  }
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
  };
  addEventListener("resize", resize);
  resize();

  // ---- Envelopes ----

  let envelopes: THREE.Group | null = null;
  let nurseryRings: THREE.Group | null = null;
  let compareRings: THREE.Group | null = null;
  const envelopeScene = () => state.scene === "one" || state.scene === "ages" || state.scene === "specimen" || state.scene === "compare";
  const refreshCompareRings = () => {
    if (compareRings) {
      scene.remove(compareRings);
      compareRings.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.geometry.dispose();
          (c.material as THREE.Material).dispose();
        }
      });
      compareRings = null;
    }
    if (state.scene !== "compare" || !comparePlan || comparePlan.layout === "stack") return;
    const g = new THREE.Group();
    const sp = species[chosen.row];
    for (const model of TREE_GROWTH_MODELS) {
      if (!compareCfg.visible[model]) continue;
      const meta = COMPARE_MODEL_META[model];
      for (const slot of comparePlan.perModel[model].slots) {
        const baseR = Math.max(0.65, Math.min(2.6, (slot.size?.crownRadius ?? sp.crownRadius) * 0.38));
        const geo = new THREE.RingGeometry(baseR, baseR + 0.14, 36);
        const mat = new THREE.MeshBasicNodeMaterial({
          color: meta.hex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.72,
        });
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(slot.x, 0.04, slot.z);
        g.add(m);
      }
    }
    compareRings = g;
    scene.add(g);
  };
  const refreshNurseryRings = () => {
    if (nurseryRings) {
      scene.remove(nurseryRings);
      nurseryRings.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.geometry.dispose();
          (c.material as THREE.Material).dispose();
        }
      });
      nurseryRings = null;
    }
    if (state.scene !== "nursery") return;
    const g = new THREE.Group();
    const pos = nurseryPositions(nurseryCohort);
    for (let i = 0; i < pos.length; i++) {
      const selected = nurserySelected.has(i);
      const rIn = selected ? 2.2 : 1.5;
      const rOut = selected ? 2.75 : 1.82;
      const geo = new THREE.RingGeometry(rIn, rOut, 32);
      const mat = new THREE.MeshBasicNodeMaterial({
        color: selected ? 0x2b6e44 : 0xa39a84,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: selected ? 0.92 : 0.45,
      });
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(pos[i].x, 0.05, pos[i].z);
      g.add(m);
    }
    nurseryRings = g;
    scene.add(g);
  };
  let boneOverlay: BoneOverlayController | null = null;
  let prevBoneElapsed = Number.NaN;
  let refreshBones = () => {};

  let refreshCompareOverlaysUi = () => {};
  const refreshEnvelope = () => {
    refreshNurseryRings();
    refreshCompareRings();
    if (envelopes) {
      scene.remove(envelopes);
      disposeEnvelopes(envelopes);
      envelopes = null;
    }
    el("envelope").hidden = !envelopeScene();
    el("envelope").setAttribute("aria-pressed", String(state.envelope));
    refreshCompareOverlaysUi();
    refreshBones();
    if (!state.envelope || !envelopeScene()) return;
    const spActive = species[chosen.row];
    const standing: Standing[] =
      state.scene === "compare" && compareSet
        ? visibleCompareEntries().flatMap((entry) =>
            entry.trees.plan.placements.map((p) => ({
              x: p.x,
              y: p.y,
              z: p.z,
              size: p.size,
              shape: spActive.shape,
              over: spActive,
            })),
          )
        : trees.plan.placements.map((p) => {
            const spRow = activeGroveSpecies ? chosen.row : trees.plan.variants[p.variant].species;
            return {
              x: p.x,
              y: p.y,
              z: p.z,
              size: p.size,
              shape: species[spRow].shape,
              over: species[spRow],
            };
          });
    envelopes = makeEnvelopes(standing);
    scene.add(envelopes);
  };

  // ---- Studio DOM & GUI ----

  function el<T extends HTMLElement = HTMLElement>(id: string) {
    return document.getElementById(id) as T;
  }
  const hud = el("status-line");
  const bar = el("bar");
  const fitUnderBar = () => document.documentElement.style.setProperty("--bar-bottom", `${Math.ceil(bar.getBoundingClientRect().bottom)}px`);
  new ResizeObserver(fitUnderBar).observe(bar);
  fitUnderBar();

  const camGui = new GUI({ container: el("cam-gui"), title: "" });
  const worldGui = new GUI({ container: el("world-gui"), title: "" });
  const hillsGui = new GUI({ container: el("hills-gui"), title: "" });
  const farGui = new GUI({ container: el("far-gui"), title: "" });
  const atmGui = new GUI({ container: el("atm-gui"), title: "" });
  const scansGui = new GUI({ container: el("scans-gui"), title: "" });
  const bonesGui = new GUI({ container: el("bones-gui"), title: "" });
  const variantsGui = new GUI({ container: el("variants-gui"), title: "" });
  const speciesGui = new GUI({ container: el("species-gui"), title: "" });
  const styleGui = new GUI({ container: el("style-gui"), title: "" });
  const cambiumDnaGui = new GUI({ container: el("cambium-dna-gui"), title: "" });
  const seasonalGui = new GUI({ container: el("seasonal-gui"), title: "" });
  const allGuis = [camGui, worldGui, hillsGui, farGui, atmGui, scansGui, bonesGui, variantsGui, speciesGui, styleGui, cambiumDnaGui, seasonalGui];
  const refreshNumbers = () => allGuis.forEach((g) => g.controllersRecursive().forEach((c) => c.updateDisplay()));

  let saidUntil = 0;
  const said = (message: string) => {
    hud.textContent = message;
    saidUntil = performance.now() + 6000;
  };

  const preset = (): Preset => ({
    version: 1,
    look: state.look,
    species: species.map((s) => cloneSpecies(s)),
    ...(Object.keys(scanLooks).length > 0 ? { scanLooks: structuredClone(scanLooks) } : {}),
    style: { ...style },
    detail: { ...detail },
    variants: { ...variants },
    aerial: state.aerial,
    atmosphere: { ...atmosphere.options },
    impostors: { ...impostors },
  });
  const save = () => {
    if (species.some((s) => checkSpecies(s).length > 0)) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(preset()));
    } catch {
      // No storage available.
    }
  };

  let growing = false;
  let growToken = 0;
  let growTimer = 0;
  let drawn = [0, 0, 0];
  let counting = false;
  let frames = 0;
  let fpsSince = performance.now();
  let fps = 0;
  const farTelemetry = el("far-telemetry");
  const problemsOfAll = () =>
    (state.scene === "nursery" ? nurseryCohort.species : species).flatMap((s) => checkSpecies(s).map((p) => `${s.name}: ${p}`));
  let refreshCompareUi = () => {};
  let refreshDnaUi = () => {};
  let syncWorkingDnaFromSpecies = () => {};
  let refreshBranchPattern = () => {};
  const regrow = async (): Promise<boolean> => {
    clearTimeout(growTimer);
    const problems = problemsOfAll();
    if (problems.length > 0) {
      said(`Not grown: ${problems[0]}.`);
      return false;
    }
    const token = ++growToken;
    growing = true;
    readout();
    await new Promise((done) => setTimeout(done, 30));
    if (token !== growToken) return false;
    let next: GrowResult;
    try {
      next = await growNow();
    } catch (err) {
      growing = false;
      said(`Could not grow: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
    if (token !== growToken) {
      disposeGrowResult(next);
      return false;
    }
    disposeGrowResult(grownAt);
    grownAt = next;
    mountGrowResult(next);
    drawn = [0, 0, 0];
    growing = false;
    refreshEnvelope();
    refreshCompareUi();
    refreshDnaUi();
    readout();
    return true;
  };
  const regrowSoon = () => {
    clearTimeout(growTimer);
    growTimer = window.setTimeout(() => void regrow(), 260);
  };

  const segment = <T>(host: HTMLElement, options: [string, T][], current: () => T | null, pick: (value: T) => void) => {
    const buttons = options.map(([label, value]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", () => {
        pick(value);
        refresh();
      });
      host.append(b);
      return [b, value] as const;
    });
    const refresh = () => buttons.forEach(([b, value]) => b.setAttribute("aria-pressed", String(current() === value)));
    refresh();
    return refresh;
  };

  const switchTab = (tab: StudioTab) => {
    for (const btn of el("tabs").querySelectorAll("button")) {
      const active = btn.dataset.tab === tab;
      btn.setAttribute("aria-pressed", String(active));
      el(`tab-${btn.dataset.tab}`).hidden = !active;
    }
    if (tab === "compare" && state.scene !== "compare") {
      setScene("compare");
      refreshScene();
    } else if (tab === "dna") {
      if (state.scene !== "compare" && state.scene !== "one") {
        state.scene = "one";
        setFog();
        if (state.growthModel === "classic") {
          state.growthModel = "cambium";
          state.bakedPine = bakedPineOverride ?? true;
          refreshGrowthModel();
        }
        const v = viewFor("one", "standing");
        lookFrom(v.at, v.look);
        refreshScene();
        refreshEye();
        void regrow();
      }
      refreshDnaUi();
    }
  };
  for (const b of el("tabs").querySelectorAll("button")) {
    b.addEventListener("click", () => switchTab(b.dataset.tab as StudioTab));
  }

  // ---- Top bar controls ----

  const setScene = (name: SceneName, keepCamera = false) => {
    if (name === state.scene && !keepCamera) return;
    const eye = EYES.find(([, , height]) => Math.abs(camera.position.y - height) < height * 0.03)?.[1] ?? defaultEye(name);
    state.scene = name;
    setFog();
    if (!keepCamera) {
      const v = viewFor(name, eye);
      lookFrom(v.at, v.look);
    }
    if (name === "compare") {
      const activeBtn = el("tabs").querySelector('button[aria-pressed="true"]') as HTMLButtonElement | null;
      if (activeBtn?.dataset.tab !== "compare") switchTab("compare");
    }
    refreshEye();
    refreshCompareUi();
    void regrow();
  };
  const refreshScene = segment(
    el("scene"),
    SCENES.map(([label, name]) => [label, name] as [string, SceneName]),
    () => state.scene,
    (name) => setScene(name),
  );
  const stepScene = (by: number) => {
    const i = SCENES.findIndex(([, name]) => name === state.scene);
    setScene(SCENES[(i + by + SCENES.length) % SCENES.length][1]);
    refreshScene();
  };

  const galleryLink = el<HTMLAnchorElement>("open-gallery");
  const syncGalleryLink = () => {
    galleryLink.href = state.growthModel !== "classic" ? `./gallery.html?growth=${state.growthModel}` : "./gallery.html";
  };
  syncGalleryLink();
  const setGrowthModel = async (model: TreeGrowthModel) => {
    if (state.growthModel === model) return true;
    state.growthModel = model;
    state.bakedPine = bakedPineOverride ?? (model === "seasonal" || model === "cambium");
    refreshGrowthModel();
    syncGalleryLink();
    const url = new URL(location.href);
    if (model !== "classic") url.searchParams.set("growth", model);
    else url.searchParams.delete("growth");
    history.replaceState(null, "", url);
    return regrow();
  };
  const refreshGrowthButtons = segment<TreeGrowthModel>(
    el("growth-model"),
    [["Classic", "classic"], ["Seasonal", "seasonal"], ["Cambium", "cambium"]],
    () => state.growthModel,
    (model) => void setGrowthModel(model),
  );

  const refreshGrowthModel = () => { refreshGrowthButtons(); refreshBranchPattern(); };

  const setLook = (look: TreeLook) => {
    state.look = look;
    Object.assign(style, LOOK_STYLES[look]);
    refreshLook();
    refreshStyleNote();
    refreshNumbers();
    save();
    return regrow();
  };
  const refreshLook = segment(
    el("look"),
    [
      ["Painted", "stylized"],
      ["Painterly", "painterly"],
      ["Sculpted", "sculpted"],
      ["Real", "real"],
    ] as [string, TreeLook][],
    () => state.look,
    (look) => {
      void setLook(look);
    },
  );

  el("envelope").addEventListener("click", () => {
    state.envelope = !state.envelope;
    refreshEnvelope();
  });

  el("bones").addEventListener("click", () => {
    state.bones = !state.bones;
    refreshBones();
  });

  const setStudioOpen = (open: boolean) => {
    document.body.classList.toggle("studio-closed", !open);
    el("toggle-studio").setAttribute("aria-expanded", String(open));
  };
  el("toggle-studio").addEventListener("click", () => {
    setStudioOpen(document.body.classList.contains("studio-closed"));
  });

  const setBare = (on: boolean) => {
    document.body.classList.toggle("bare", on);
    el("bare").setAttribute("aria-pressed", String(on));
  };
  el("bare").addEventListener("click", () => setBare(!document.body.classList.contains("bare")));

  const refreshNaked = () => {
    el("naked").setAttribute("aria-pressed", String(!show.leaves));
    refreshShowChips();
    refreshCompareOverlaysUi();
  };
  el("naked").addEventListener("click", () => {
    show.leaves = !show.leaves;
    refreshNaked();
  });

  // ---- Distance viewing stops, MacBook trackpad gestures & keyboard navigation ----

  const refTreeHeight = () => (state.scene === "one" || state.scene === "ages" || state.scene === "compare" || state.fill ? species[chosen.row].height : 18);
  const pxPerMetre = () => {
    const h = Math.max(200, innerHeight * Math.min(devicePixelRatio, 2));
    return (h * camera.zoom) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  };
  const distanceForStop = (stop: DistanceStop): number => {
    const refH = refTreeHeight();
    const pxM = pxPerMetre();
    const nearEdge = (refH * pxM) / Math.max(20, detail.nearPx);
    const farEdge = (refH * pxM) / Math.max(5, detail.farPx);
    switch (stop) {
      case "close":
        return Math.max(3.5, Math.min(refH * 0.65, 12));
      case "near":
        return Math.max(14, Math.min(nearEdge * 0.62, 55));
      case "mid":
        return Math.max(36, Math.sqrt(nearEdge * farEdge));
      case "far":
        return Math.min(detail.range * 0.72, Math.max(farEdge * 1.45, state.scene === "course" || state.scene === "hills" ? 280 : 220));
      case "vista":
        return Math.min(detail.range * 0.85, state.scene === "course" || state.scene === "hills" ? 880 : 620);
    }
  };
  const activeTierLabel = (dist: number): string => {
    const px = (refTreeHeight() * pxPerMetre()) / Math.max(0.1, dist);
    if (px >= detail.nearPx) return "near";
    if (px >= detail.farPx) return "mid";
    return detail.farMode === "dabs" ? "far" : `far (${detail.farMode})`;
  };
  const activeStopNow = (): DistanceStop | null => {
    const dist = camera.position.distanceTo(controls.target);
    let best: DistanceStop | null = null;
    let bestErr = 0.22;
    for (const [, stop] of DISTANCE_STOPS) {
      const targetD = distanceForStop(stop);
      const err = Math.abs(dist - targetD) / Math.max(1, targetD);
      if (err < bestErr) {
        bestErr = err;
        best = stop;
      }
    }
    return best;
  };
  const moveToDistance = (dist: number, target?: THREE.Vector3, smooth = true) => {
    const t = target ?? controls.target.clone();
    const offset = camera.position.clone().sub(controls.target);
    const curLen = offset.length();
    const azim = curLen > 0.05 ? Math.atan2(offset.x, offset.z) : 0;
    let pitch = curLen > 0.05 ? Math.asin(THREE.MathUtils.clamp(offset.y / curLen, -0.95, 0.95)) : 0.14;
    if (dist > 150) pitch = Math.max(pitch, 0.14);
    else if (dist < 22) pitch = THREE.MathUtils.clamp(pitch, 0.04, 0.45);
    const cosP = Math.cos(pitch);
    const nextAt = [
      t.x + dist * cosP * Math.sin(azim),
      Math.max(groundAt(t.x + dist * cosP * Math.sin(azim), t.z + dist * cosP * Math.cos(azim)) + 0.8, t.y + dist * Math.sin(pitch)),
      t.z + dist * cosP * Math.cos(azim),
    ];
    if (smooth) glideTo(nextAt, [t.x, t.y, t.z]);
    else lookFrom(nextAt, [t.x, t.y, t.z]);
  };
  const setDistance = (stop: DistanceStop, smooth = true) => {
    const dist = distanceForStop(stop);
    const t = controls.target.clone();
    const h = refTreeHeight();
    if (state.scene === "one" || state.scene === "ages") {
      t.set(0, h * (stop === "close" ? 0.35 : 0.45), 0);
    } else if (state.scene === "grove" && (stop === "close" || stop === "near") && Math.hypot(t.x, t.z) < 25) {
      t.set(0, 7, -55);
    }
    moveToDistance(dist, t, smooth);
    refreshDistanceUi();
    said(`${stop[0].toUpperCase() + stop.slice(1)} view · ${dist.toFixed(dist < 20 ? 1 : 0)} m (${activeTierLabel(dist)})`);
  };
  const resetView = (smooth = true) => {
    const v = viewFor(state.scene, defaultEye(state.scene));
    if (smooth) glideTo(v.at, v.look);
    else lookFrom(v.at, v.look);
    refreshEye();
    refreshDistanceUi();
  };
  const jumpToFarView = () => setDistance("far");

  const distSegRefresh = segment(el("dist-seg"), DISTANCE_STOPS, activeStopNow, (s) => setDistance(s));
  const worldDistRefresh = segment(el("world-dist"), DISTANCE_STOPS, activeStopNow, (s) => setDistance(s));
  const techDistRefresh = segment(el("tech-dist"), DISTANCE_STOPS.slice(1), activeStopNow, (s) => setDistance(s));

  const distProxy = {
    get distance() {
      return Number(camera.position.distanceTo(controls.target).toFixed(1));
    },
    set distance(d: number) {
      moveToDistance(THREE.MathUtils.clamp(d, 2, 3000), undefined, false);
      refreshDistanceUi();
    },
  };
  const camDistCtrl = camGui.add(distProxy, "distance", 3, 1200, 1).name("distance (m)");
  camGui
    .add(camera, "fov", 25, 80, 1)
    .name("field of view (°)")
    .onChange(() => {
      camera.updateProjectionMatrix();
      refreshDistanceUi();
    });

  function refreshDistanceUi() {
    const dist = camera.position.distanceTo(controls.target);
    el("dist-readout").textContent = `${dist.toFixed(dist < 20 ? 1 : 0)} m · ${activeTierLabel(dist)}`;
    distSegRefresh();
    worldDistRefresh();
    techDistRefresh();
    camDistCtrl.updateDisplay();
  }

  const refreshInputModeUi = () => {
    const label = inputMode === "trackpad" ? "Trackpad" : "Mouse";
    el("input-mode-btn").textContent = label;
    el("input-mode-btn").setAttribute("aria-pressed", String(inputMode === "trackpad"));
    el("nav-help").textContent =
      inputMode === "trackpad"
        ? "Trackpad: two-finger swipe orbits · pinch zooms · Space+drag or Shift+swipe pans · Double-click focuses · Keys: WASD move, Q/E down/up, Arrows turn, =/- zoom, 1–5 distance, 0 reset, \\ studio, H hide UI."
        : "Mouse: drag orbits · wheel zooms · right-drag or Space+drag pans · Double-click focuses · Keys: WASD move, Q/E down/up, Arrows turn, =/- zoom, 1–5 distance, 0 reset, \\ studio, H hide UI.";
    el("status-keys").textContent =
      inputMode === "trackpad"
        ? "Trackpad: 2-finger orbit · pinch zoom · Space+drag pan · WASD / Q-E move · Arrows turn · 1–5 distance · 0 reset · \\ studio · H hide UI"
        : "Mouse: drag orbit · wheel zoom · right/Space+drag pan · WASD / Q-E move · Arrows turn · 1–5 distance · 0 reset · \\ studio · H hide UI";
  };
  const setInputMode = (mode: InputMode) => {
    inputMode = mode;
    try {
      localStorage.setItem(INPUT_STORE_KEY, mode);
    } catch {
      // Ignore storage errors.
    }
    refreshInputModeUi();
    refreshWorldInput();
    said(mode === "trackpad" ? "Trackpad gestures on: two-finger swipe orbits, pinch zooms, Space+drag pans." : "Mouse mode on: wheel zooms, drag orbits, right-drag pans.");
  };
  const refreshWorldInput = segment(
    el("world-input-mode"),
    [
      ["MacBook Trackpad", "trackpad"],
      ["Mouse + Wheel", "mouse"],
    ] as [string, InputMode][],
    () => inputMode,
    setInputMode,
  );
  el("input-mode-btn").addEventListener("click", () => setInputMode(inputMode === "trackpad" ? "mouse" : "trackpad"));
  el("reset-cam").addEventListener("click", () => resetView());
  el("world-reset-cam").addEventListener("click", () => resetView());
  refreshInputModeUi();
  refreshDistanceUi();

  const dollyBy = (factor: number) => {
    const offset = camera.position.clone().sub(controls.target);
    const len = offset.length();
    const nextLen = THREE.MathUtils.clamp(len * factor, controls.minDistance, controls.maxDistance);
    if (len > 1e-4) offset.multiplyScalar(nextLen / len);
    camera.position.copy(controls.target).add(offset);
    clampAboveGround();
    snapControls();
  };
  const orbitBy = (dYaw: number, dPitch: number) => {
    const offset = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta += dYaw;
    sph.phi = THREE.MathUtils.clamp(sph.phi + dPitch, 0.04, Math.PI * 0.492);
    offset.setFromSpherical(sph);
    camera.position.copy(controls.target).add(offset);
    clampAboveGround();
    snapControls();
  };
  const panBy = (dxPx: number, dyPx: number) => {
    const dist = camera.position.distanceTo(controls.target);
    const step = dist * 0.0014;
    const right = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, new THREE.Vector3(), fwd);
    right.y = 0;
    fwd.y = 0;
    if (right.lengthSq() > 1e-6) right.normalize();
    if (fwd.lengthSq() > 1e-6) fwd.normalize();
    const prevY = groundAt(controls.target.x, controls.target.z);
    const delta = right.multiplyScalar(dxPx * step).addScaledVector(fwd, dyPx * step);
    controls.target.add(delta);
    camera.position.add(delta);
    const dyTerrain = groundAt(controls.target.x, controls.target.z) - prevY;
    controls.target.y += dyTerrain;
    camera.position.y += dyTerrain;
    clampAboveGround();
    snapControls();
  };

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      cancelGlide();
      const scale = e.deltaMode === 1 ? 16 : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      if (e.ctrlKey) {
        dollyBy(Math.exp(dy * 0.01));
      } else if (inputMode === "trackpad" && e.deltaMode === 0) {
        if (e.shiftKey) panBy(dx, dy);
        else if (e.altKey || e.metaKey) dollyBy(Math.exp(dy * 0.0045));
        else orbitBy(-dx * 0.0042, -dy * 0.0042);
      } else {
        if (e.shiftKey) panBy(dx, dy);
        else if (e.altKey) orbitBy(-dx * 0.0042, -dy * 0.0042);
        else dollyBy(Math.exp(dy * 0.0022));
      }
      refreshEye();
      refreshDistanceUi();
    },
    { passive: false },
  );

  const raycaster = new THREE.Raycaster();
  const dblNdc = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  canvas.addEventListener("dblclick", (e) => {
    const rect = canvas.getBoundingClientRect();
    dblNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(dblNdc, camera);
    const hits = raycaster.intersectObject(ground, false);
    const targetPt = new THREE.Vector3();
    if (hits.length > 0) {
      targetPt.copy(hits[0].point);
    } else {
      groundPlane.constant = -controls.target.y;
      if (!raycaster.ray.intersectPlane(groundPlane, targetPt)) return;
    }
    targetPt.y = Math.max(groundAt(targetPt.x, targetPt.z), targetPt.y) + Math.min(6, refTreeHeight() * 0.3);
    const nextDist = Math.max(4, camera.position.distanceTo(targetPt) * 0.52);
    moveToDistance(nextDist, targetPt, true);
  });

  const heldKeys = new Set<string>();
  const syncDragModifier = () => {
    if (heldKeys.has("Space")) {
      controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
      canvas.classList.add("panning");
    } else if (heldKeys.has("AltLeft") || heldKeys.has("AltRight")) {
      controls.mouseButtons.LEFT = THREE.MOUSE.DOLLY;
      canvas.classList.remove("panning");
    } else {
      controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      canvas.classList.remove("panning");
    }
  };
  const clearKeys = () => {
    heldKeys.clear();
    syncDragModifier();
  };
  addEventListener("blur", clearKeys);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearKeys();
  });

  addEventListener("keydown", (e) => {
    const inInput = Boolean((e.target as HTMLElement).closest?.("input, textarea, select, dialog"));
    if (inInput) return;
    if (e.code === "Space") {
      e.preventDefault();
      heldKeys.add("Space");
      syncDragModifier();
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    heldKeys.add(e.code);
    syncDragModifier();

    if (e.altKey) return;
    if (e.code === "Digit1") setDistance("close");
    else if (e.code === "Digit2") setDistance("near");
    else if (e.code === "Digit3") setDistance("mid");
    else if (e.code === "Digit4") setDistance("far");
    else if (e.code === "Digit5") setDistance("vista");
    else if (e.code === "Digit0" || e.code === "KeyR") resetView();
    else if (e.code === "Backslash") setStudioOpen(document.body.classList.contains("studio-closed"));
    else if (e.code === "KeyH") setBare(!document.body.classList.contains("bare"));
    else if (e.key === "]") stepScene(1);
    else if (e.key === "[") stepScene(-1);
  });
  addEventListener("keyup", (e) => {
    heldKeys.delete(e.code);
    syncDragModifier();
  });

  const updateCameraMotion = (dt: number) => {
    if (activeGlide) {
      const t = Math.min(1, (performance.now() - activeGlide.started) / activeGlide.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(activeGlide.fromAt, activeGlide.toAt, ease);
      controls.target.lerpVectors(activeGlide.fromLook, activeGlide.toLook, ease);
      clampAboveGround();
      snapControls();
      refreshEye();
      refreshDistanceUi();
      if (t >= 1) activeGlide = null;
      return;
    }

    const fwdIn = (heldKeys.has("KeyW") ? 1 : 0) - (heldKeys.has("KeyS") ? 1 : 0);
    const strafeIn = (heldKeys.has("KeyD") ? 1 : 0) - (heldKeys.has("KeyA") ? 1 : 0);
    const upIn = (heldKeys.has("KeyE") || heldKeys.has("PageUp") ? 1 : 0) - (heldKeys.has("KeyQ") || heldKeys.has("PageDown") ? 1 : 0);
    const yawIn = (heldKeys.has("ArrowLeft") ? 1 : 0) - (heldKeys.has("ArrowRight") ? 1 : 0);
    const pitchIn = (heldKeys.has("ArrowUp") ? -1 : 0) - (heldKeys.has("ArrowDown") ? -1 : 0);
    const zoomIn = (heldKeys.has("Minus") || heldKeys.has("NumpadSubtract") ? 1 : 0) - (heldKeys.has("Equal") || heldKeys.has("NumpadAdd") ? 1 : 0);

    const moving = fwdIn !== 0 || strafeIn !== 0 || upIn !== 0 || yawIn !== 0 || pitchIn !== 0 || zoomIn !== 0;
    const speedMult = heldKeys.has("ShiftLeft") || heldKeys.has("ShiftRight") ? 2.8 : heldKeys.has("AltLeft") || heldKeys.has("AltRight") ? 0.3 : 1;
    const dist = camera.position.distanceTo(controls.target);
    const clearance = Math.max(1, camera.position.y - groundAt(camera.position.x, camera.position.z));
    const speed = THREE.MathUtils.clamp(Math.max(dist * 0.65, clearance * 1.6), 8, 520) * speedMult;

    const blend = 1 - Math.exp(-14 * dt);
    const right = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, new THREE.Vector3(), fwd);
    fwd.negate();
    right.y = 0;
    fwd.y = 0;
    if (right.lengthSq() > 1e-6) right.normalize();
    if (fwd.lengthSq() > 1e-6) fwd.normalize();

    const targetVel = new THREE.Vector3();
    if (fwdIn !== 0) targetVel.addScaledVector(fwd, fwdIn * speed);
    if (strafeIn !== 0) targetVel.addScaledVector(right, strafeIn * speed);
    if (upIn !== 0) targetVel.y += upIn * speed * 0.65;

    keyVel.lerp(targetVel, blend);
    keyYawVel = THREE.MathUtils.lerp(keyYawVel, yawIn * 1.45 * speedMult, blend);
    keyPitchVel = THREE.MathUtils.lerp(keyPitchVel, pitchIn * 1.15 * speedMult, blend);
    keyZoomVel = THREE.MathUtils.lerp(keyZoomVel, zoomIn * 1.35 * speedMult, blend);

    const activeMotion = keyVel.lengthSq() > 1e-4 || Math.abs(keyYawVel) > 1e-4 || Math.abs(keyPitchVel) > 1e-4 || Math.abs(keyZoomVel) > 1e-4;
    if (moving || activeMotion) {
      if (keyVel.lengthSq() > 1e-4) {
        const prevY = groundAt(controls.target.x, controls.target.z);
        const step = keyVel.clone().multiplyScalar(dt);
        camera.position.add(step);
        controls.target.add(step);
        const dyTerrain = groundAt(controls.target.x, controls.target.z) - prevY;
        camera.position.y += dyTerrain;
        controls.target.y += dyTerrain;
      }
      if (Math.abs(keyYawVel) > 1e-4 || Math.abs(keyPitchVel) > 1e-4) {
        orbitBy(keyYawVel * dt, keyPitchVel * dt);
      }
      if (Math.abs(keyZoomVel) > 1e-4) {
        dollyBy(Math.exp(keyZoomVel * dt));
      }
      clampAboveGround();
      snapControls();
      refreshEye();
      refreshDistanceUi();
    } else {
      controls.update();
    }
  };

  el("world-open-hills").addEventListener("click", () => {
    setScene("hills");
    refreshScene();
  });

  // ---- World tab controls ----

  const refreshEye = segment(
    el("eye"),
    EYES.map(([label, name]) => [label, name] as [string, EyeName]),
    () => EYES.find(([, , height]) => Math.abs(camera.position.y - height) < height * 0.03)?.[1] ?? null,
    (eye) => {
      const v = viewFor(state.scene, eye);
      glideTo(v.at, v.look);
    },
  );
  controls.addEventListener("end", () => {
    refreshEye();
    refreshDistanceUi();
  });

  const refreshStandMode = segment(
    el("stand-mode"),
    [
      ["Auto", "auto"],
      ["Open ground", "open"],
      ["Wood edge", "edge"],
      ["Deep wood", "interior"],
    ] as [string, StandMode][],
    () => state.standMode,
    (m) => {
      state.standMode = m;
      if (state.scene !== "one" && state.scene !== "specimen") {
        state.scene = "one";
        setFog();
        refreshScene();
        const v = viewFor("one", "standing");
        lookFrom(v.at, v.look);
        refreshEye();
      }
      void regrow();
    },
  );

  const refreshPrune = segment(
    el("prune"),
    [
      ["Palms: species", "species"],
      ["Natural", "natural"],
      ["Skirt", "skirt"],
      ["Skinned", "skinned"],
      ["Pineapple", "pineapple"],
    ] as [string, Pruning | "species"][],
    () => state.prune,
    (p) => {
      state.prune = p;
      void regrow();
    },
  );

  const refreshHour = segment(
    el("hour"),
    HOURS,
    () => HOURS.find(([, h]) => h === light.hour)?.[1] ?? null,
    (h) => {
      light.hour = h;
      refreshNumbers();
    },
  );
  const refreshSeason = segment(
    el("season"),
    SEASONS,
    () => SEASONS.find(([, d]) => Math.abs(light.day - d) <= 2)?.[1] ?? null,
    (d) => {
      light.day = d;
      refreshNumbers();
    },
  );
  const refreshWind = segment(
    el("wind"),
    WINDS,
    () => WINDS.find(([, w]) => w === light.windSpeed)?.[1] ?? null,
    (w) => {
      light.windSpeed = w;
      refreshNumbers();
    },
  );

  worldGui.add(light, "hour", 4, 20, 0.25).name("sun hour").onChange(() => refreshHour());
  worldGui.add(light, "day", 0, 366, 1).name("day of year (0: off)").onChange(() => refreshSeason());
  worldGui.add(light, "windSpeed", 0, 20, 0.5).name("wind speed (m/s)").onChange(() => refreshWind());
  worldGui.add(light, "windHeading", 0, 360, 1).name("wind heading (°)");

  const refreshScatterEngine = segment(
    el("scatter-engine"),
    [
      ["CPU scatter", "cpu"],
      ["GPU compute scatter", "gpu"],
    ] as [string, "cpu" | "gpu"][],
    () => scatterCfg.engine,
    (eng) => {
      scatterCfg.engine = eng;
      if (state.scene === "hills") void regrow();
    },
  );
  const hillsChanged = () => {
    if (state.scene === "hills") regrowSoon();
  };
  hillsGui.add(scatterCfg, "spacing", 6, 24, 1).name("grid spacing (m)").onChange(hillsChanged);
  hillsGui.add(scatterCfg, "maxSlopeDeg", 10, 60, 1).name("max slope (°)").onChange(hillsChanged);
  hillsGui.add(scatterCfg, "seed", 1, 999, 1).name("scatter seed").onChange(hillsChanged);

  // ---- Techniques tab controls ----

  const updateFarDesc = () => {
    el("far-desc").textContent = FAR_MODE_INFO[detail.farMode];
  };
  const refreshFarMode = segment(
    el("far-mode"),
    [
      ["Hybrid", "hybrid"],
      ["Impostor", "impostor"],
      ["Splat (VisBuffer)", "splat"],
      ["Dabs", "dabs"],
    ] as [string, FarMode][],
    () => detail.farMode,
    (m) => {
      detail.farMode = m;
      updateFarDesc();
      save();
      readout();
    },
  );
  updateFarDesc();

  farGui.add(detail, "nearPx", 20, 1200, 1).name("near above (px)").onChange(save);
  farGui.add(detail, "farPx", 5, 600, 1).name("far below (px)").onChange(save);
  farGui.add(detail, "impostorPx", 4, 300, 1).name("impostor below (px)").onChange(save);
  farGui.add(detail, "band", 0, 0.6, 0.01).name("hand-over width").onChange(save);
  farGui.add(detail, "range", 100, 6000, 10).name("max draw range (m)").onChange(save);
  farGui.add(impostors, "grid", [4, 6, 8, 12]).name("impostor atlas grid").onChange(() => (save(), regrowSoon()));
  farGui.add(impostors, "cell", [16, 24, 32, 48, 64]).name("impostor cell (px)").onChange(() => (save(), regrowSoon()));

  const refreshOccMode = segment(
    el("occ-mode"),
    [
      ["Off", "off"],
      ["Canopy Hi-Z", "canopy"],
      ["Terrain depth", "depth"],
    ] as [string, OcclusionMode][],
    () => detail.occlusion,
    (m) => {
      detail.occlusion = m;
      save();
      readout();
    },
  );

  const setSwitch = (id: string, on: boolean) => {
    const btn = el(id);
    btn.setAttribute("aria-pressed", String(on));
    const stateEl = btn.querySelector(".toggle-state");
    if (stateEl) stateEl.textContent = on ? "On" : "Off";
    else btn.textContent = on ? "On" : "Off";
  };
  const refreshAirToggle = () => setSwitch("air-toggle", state.aerial);
  el("air-toggle").addEventListener("click", () => {
    state.aerial = !state.aerial;
    refreshAirToggle();
    syncAir();
    save();
    void regrow();
  });
  refreshAirToggle();

  const atmFolder = atmGui.addFolder("Atmosphere parameters");
  atmFolder.close();
  const ATM_NAMES: Record<keyof AtmosphereOptions, string> = {
    turbidity: "turbidity",
    rayleigh: "rayleigh",
    mie: "mie",
    mieAnisotropy: "mie anisotropy (g)",
    ozone: "ozone",
    hazeDensity: "haze density",
    hazeScaleHeight: "haze scale height (m)",
    aerialStrength: "aerial strength",
    sunIntensity: "sun intensity",
    groundElevation: "ground elevation (m)",
  };
  for (const [key, r] of Object.entries(ATMOSPHERE_RANGES) as [keyof AtmosphereOptions, { min: number; max: number; step: number }][]) {
    atmFolder.add(atmosphere.options, key, r.min, r.max, r.step).name(ATM_NAMES[key]).onChange(save);
  }
  atmFolder.add({ reset: () => (Object.assign(atmosphere.options, DEFAULT_ATMOSPHERE), refreshNumbers(), save()) }, "reset").name("reset atmosphere");

  const refreshScanToggles = () => {
    setSwitch("scans-toggle", scansCfg.enabled);
    setSwitch("bark-tile-toggle", detail.stochasticBark);
  };
  el("scans-toggle").addEventListener("click", () => {
    scansCfg.enabled = !scansCfg.enabled;
    refreshScanToggles();
    void regrow();
  });
  el("bark-tile-toggle").addEventListener("click", () => {
    detail.stochasticBark = !detail.stochasticBark;
    refreshScanToggles();
    save();
  });
  refreshScanToggles();

  scansGui
    .add(scansCfg, "barkSize", { "1024 px (full)": 1024, "512 px (compact)": 512 })
    .name("bark scan size")
    .onChange(() => void regrow());
  scansGui
    .add(scansCfg, "leafCell", { Auto: 0, "512 px": 512, "256 px": 256 })
    .name("leaf card resolution")
    .onChange(() => void regrow());

  const refreshBoneMode = segment(
    el("bones-mode"),
    [
      ["GPU Rig (<=256)", "rig"],
      ["Raw Graph", "raw"],
    ] as [string, BoneOverlayMode][],
    () => state.boneMode,
    (m) => {
      state.boneMode = m;
      refreshBones();
    },
  );
  const refreshBoneColor = segment(
    el("bones-color"),
    [
      ["UE Pose", "ue"],
      ["Order", "order"],
      ["Leaf Sail", "sail"],
    ] as [string, BoneColorMode][],
    () => state.boneColor,
    (c) => {
      state.boneColor = c;
      refreshBones();
    },
  );
  refreshBones = () => {
    if (boneOverlay) {
      scene.remove(boneOverlay.group);
      disposeBoneOverlay(boneOverlay);
      boneOverlay = null;
    }
    prevBoneElapsed = Number.NaN;
    el("bones").setAttribute("aria-pressed", String(state.bones));
    setSwitch("bones-toggle", state.bones);
    refreshCompareOverlaysUi();
    refreshBoneMode();
    refreshBoneColor();
    if (!state.bones) {
      el("bones-telemetry").textContent = "Bones overlay off";
      return;
    }
    let bonePlacements = trees.plan.placements;
    let boneGrown = trees.grown;
    let boneSpeciesIndices = trees.plan.variants.map((v) => (activeGroveSpecies ? chosen.row : v.species));
    if (state.scene === "compare" && compareSet) {
      const mergedPlacements: typeof trees.plan.placements = [];
      const mergedGrown: GrownTree[] = [];
      const mergedSpeciesIdx: number[] = [];
      let vOff = 0;
      for (const entry of visibleCompareEntries()) {
        for (const p of entry.trees.plan.placements) {
          mergedPlacements.push({ ...p, variant: p.variant + vOff });
        }
        mergedGrown.push(...entry.trees.grown);
        for (let k = 0; k < entry.trees.plan.variants.length; k++) {
          mergedSpeciesIdx.push(chosen.row);
        }
        vOff += entry.trees.grown.length;
      }
      bonePlacements = mergedPlacements;
      boneGrown = mergedGrown;
      boneSpeciesIndices = mergedSpeciesIdx;
    }
    const ctrl = makeBoneOverlay({
      placements: bonePlacements,
      grown: boneGrown,
      speciesIndices: boneSpeciesIndices,
      species,
      mode: state.boneMode,
      colorMode: state.boneColor,
      maxBones: state.boneMax,
      xray: state.boneXray,
      focusX: controls.target.x,
      focusZ: controls.target.z,
      maxTrees: state.boneMaxTrees,
    });
    ctrl.update({
      dt: 0,
      windX: Math.cos(THREE.MathUtils.degToRad(light.windHeading)),
      windZ: Math.sin(THREE.MathUtils.degToRad(light.windHeading)),
      windSpeed: light.windSpeed,
      gustPhase: trees.windPhase,
      leafDay: leafDayOf(trees.environment),
      species,
    });
    boneOverlay = ctrl;
    scene.add(ctrl.group);
    const { stats } = ctrl;
    el("bones-telemetry").textContent = `${stats.bonesPerPrimary} / ${stats.rawPerPrimary} nodes · depth ${stats.maxDepth} · ${stats.workgroupKB} KB/tree · ${stats.sailCoveragePct}% direct clumps`;
  };
  el("bones-toggle").addEventListener("click", () => {
    state.bones = !state.bones;
    refreshBones();
  });
  bonesGui.add(state, "boneMax", 64, 1024, 32).name("max bones / tree").onChange(() => refreshBones());
  bonesGui.add(state, "boneXray").name("x-ray through leaves").onChange(() => refreshBones());
  bonesGui.add(state, "boneMaxTrees", 1, 48, 1).name("nearest trees").onChange(() => refreshBones());

  const showChipsHost = el("show-chips");
  const SHOW_KEYS: [string, keyof typeof show][] = [
    ["Near tier", "near"],
    ["Mid tier", "mid"],
    ["Far tier", "far"],
    ["Wood", "wood"],
    ["Leaves", "leaves"],
  ];
  const showButtons = SHOW_KEYS.map(([label, key]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pill-toggle";
    b.textContent = label;
    b.addEventListener("click", () => {
      show[key] = !show[key];
      refreshNaked();
      refreshShowChips();
    });
    showChipsHost.append(b);
    return [b, key] as const;
  });
  function refreshShowChips() {
    showButtons.forEach(([b, k]) => b.setAttribute("aria-pressed", String(show[k])));
  }
  refreshShowChips();

  const varFolder = variantsGui.addFolder("Variant pool & fitting");
  varFolder.close();
  const variantsChanged = () => {
    save();
    regrowSoon();
  };
  varFolder.add(variants, "shapes", 1, 8, 1).name("shapes a species").onChange(variantsChanged);
  varFolder.add(variants, "seeds", 1, 6, 1).name("seeds a shape").onChange(variantsChanged);
  varFolder
    .add(
      {
        get v() {
          return variants.mostShapes ?? 12;
        },
        set v(x: number) {
          variants.mostShapes = x;
        },
      },
      "v",
      1,
      12,
      1,
    )
    .name("max shapes / stand")
    .onChange(variantsChanged);
  varFolder
    .add(
      {
        get v() {
          return variants.stretch ?? 1.3;
        },
        set v(x: number) {
          variants.stretch = x;
        },
      },
      "v",
      1.05,
      2.5,
      0.05,
    )
    .name("max crown stretch")
    .onChange(variantsChanged);
  varFolder
    .add(
      {
        get v() {
          return variants.seed ?? 0;
        },
        set v(x: number) {
          variants.seed = Math.round(x);
        },
      },
      "v",
      0,
      999,
      1,
    )
    .name("forest seed (0: default)")
    .onChange(variantsChanged);
  varFolder.add(variants, "lean", 0, 10, 0.5).name("lean up to (°)").onChange(variantsChanged);
  varFolder.add(variants, "mirror").name("mirrored").onChange(variantsChanged);
  varFolder.add(variants, "stands").name("stand-adapted").onChange(variantsChanged);

  // ---- Species tab controls ----

  const searchInput = el<HTMLInputElement>("species-search");
  const regionSelect = el<HTMLSelectElement>("species-region");
  const kindSelect = el<HTMLSelectElement>("species-kind");

  regionSelect.append(
    Object.assign(document.createElement("option"), { value: "all", textContent: "All regions" }),
    ...REGION_ROWS.map((r) => Object.assign(document.createElement("option"), { value: r, textContent: REGION_LABELS[r] })),
  );
  kindSelect.append(
    Object.assign(document.createElement("option"), { value: "all", textContent: "All kinds" }),
    ...ARCHITECTURES.map((a) => Object.assign(document.createElement("option"), { value: a, textContent: a[0].toUpperCase() + a.slice(1) })),
  );

  const refreshFill = () => el("fill").setAttribute("aria-pressed", String(state.fill));
  el("fill").addEventListener("click", () => {
    state.fill = !state.fill;
    refreshFill();
    void regrow();
  });
  refreshFill();

  const refreshSpeciesMeta = () => {
    const s = species[chosen.row];
    el("who-swatch").style.background = s.leafColor;
    const nameBox = el<HTMLInputElement>("who-name");
    if (document.activeElement !== nameBox) nameBox.value = s.name;
    el("who-latin").textContent = s.latin ?? "";
    const parts: string[] = [s.architecture];
    if (s.heightRange) parts.push(`doc ${s.heightRange[0]}–${s.heightRange[1]} m`);
    if (s.crownRatio) parts.push(`r/H ${s.crownRatio[0]}–${s.crownRatio[1]}`);
    if (s.regions && s.regions.length > 0) parts.push(s.regions.map((r) => REGION_LABELS[r]).join(", "));
    el("who-facts").textContent = parts.join(" · ");
  };

  const refreshProblems = () => {
    const problems = checkSpecies(species[chosen.row]);
    const box = el("problems");
    box.hidden = problems.length === 0;
    box.replaceChildren(...problems.map((p) => Object.assign(document.createElement("li"), { textContent: p })));
  };

  const refreshRail = () => {
    const q = searchInput.value.trim().toLowerCase();
    const reg = regionSelect.value;
    const knd = kindSelect.value;
    const rows: HTMLLIElement[] = [];
    species.forEach((sp, i) => {
      if (reg !== "all" && !(sp.regions ?? []).includes(reg as Region)) return;
      if (knd !== "all" && sp.architecture !== knd) return;
      if (q && !`${sp.name} ${sp.latin ?? ""} ${sp.architecture}`.toLowerCase().includes(q)) return;

      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.title = sp.latin ? `${sp.name} (${sp.latin})` : sp.name;
      b.setAttribute("aria-current", String(i === chosen.row));

      const swatch = document.createElement("span");
      swatch.className = "swatch";
      swatch.style.background = sp.leafColor;

      const labelWrap = document.createElement("span");
      labelWrap.className = "sp-label";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = sp.name;
      labelWrap.append(name);
      if (sp.latin) {
        const latin = document.createElement("span");
        latin.className = "latin";
        latin.textContent = sp.latin;
        labelWrap.append(latin);
      }

      const tall = document.createElement("span");
      tall.className = "tall";
      tall.textContent = `${sp.height.toFixed(sp.height < 10 ? 1 : 0)} m`;

      b.append(swatch, labelWrap, tall);
      b.addEventListener("click", () => {
        if (i === chosen.row) return;
        chosen.row = i;
        rebuildSpecies();
        if (state.scene === "one" || state.scene === "ages" || state.scene === "compare" || state.fill) void regrow();
      });
      li.append(b);
      rows.push(li);
    });
    el("species").replaceChildren(...rows);
    refreshSpeciesMeta();
  };

  searchInput.addEventListener("input", refreshRail);
  regionSelect.addEventListener("change", refreshRail);
  kindSelect.addEventListener("change", refreshRail);

  el("reset-species").addEventListener("click", () => {
    const def = ALL_SPECIES[chosen.row] ?? STARTER_SPECIES[0];
    species[chosen.row] = cloneSpecies(def);
    rebuildSpecies();
    save();
    said(`Restored ${species[chosen.row].name} to package defaults.`);
    void regrow();
  });

  el<HTMLInputElement>("who-name").addEventListener("input", (e) => {
    species[chosen.row].name = (e.target as HTMLInputElement).value;
    refreshRail();
    save();
  });
  el<HTMLInputElement>("who-name").addEventListener("blur", (e) => {
    const box = e.target as HTMLInputElement;
    if (box.value.trim() === "") species[chosen.row].name = box.value = "Unnamed tree";
    refreshRail();
    save();
  });

  const shutSpecies = new Set<string>(["Branches & shoots", "Wind response"]);
  let builtRow = -1;
  function rebuildSpecies() {
    if (builtRow >= 0) {
      for (const f of speciesGui.folders) f._closed ? shutSpecies.add(f._title) : shutSpecies.delete(f._title);
    }
    [...speciesGui.controllers].forEach((c) => c.destroy());
    [...speciesGui.folders].forEach((f) => f.destroy());
    chosen.row = Math.min(chosen.row, species.length - 1);
    builtRow = chosen.row;
    const s = species[chosen.row];

    const live = () => {
      if (state.scene === "compare" && compareSet) {
        for (const entry of compareEntries()) {
          entry.speciesList = entry.speciesList.map(() => cloneSpecies(species[chosen.row]));
          entry.trees.setSpecies(entry.speciesList);
        }
      } else if (activeGroveSpecies) {
        activeGroveSpecies = activeGroveSpecies.map(() => cloneSpecies(species[chosen.row]));
        trees.setSpecies(activeGroveSpecies);
      } else {
        trees.setSpecies(species);
      }
      refreshRail();
      refreshProblems();
      refreshCompareUi();
      save();
    };
    const grows = () => {
      refreshRail();
      refreshProblems();
      save();
      regrowSoon();
    };
    const folder = (title: string) => {
      const f = speciesGui.addFolder(title);
      if (shutSpecies.has(title)) f.close();
      return f;
    };
    const optNum = <K extends keyof TreeSpecies>(key: K, fallback: number, afterSet?: (v: number) => void) => ({
      get v() {
        const cur = s[key];
        return typeof cur === "number" ? cur : fallback;
      },
      set v(x: number) {
        (s as unknown as Record<string, unknown>)[key as string] = x;
        afterSet?.(x);
      },
    });
    const part = (tint: [number, number, number], i: number) => ({
      get v() {
        return tint[i];
      },
      set v(x: number) {
        tint[i] = x;
      },
    });

    const kind = folder("Kind and size");
    kind.add(s, "architecture", ARCHITECTURES).name("architecture").onChange(() => {
      grows();
      rebuildSpecies();
    });
    kind.add(s, "height", 0.5, 45, 0.1).name("height (m)").onChange(grows);
    kind.add(s, "crownRadius", 0.2, 20, 0.1).name("crown radius (m)").onChange(grows);
    kind.add(s, "crownBase", 0, 30, 0.1).name("crown base (m)").onChange(grows);
    kind.add(s, "trunkRadius", 0.01, 1.5, 0.01).name("trunk radius (m)").onChange(grows);

    const crown = folder("Crown & silhouette");
    crown.add(s, "shape", SHAPES).name("shape").onChange(grows);
    crown.add(s, "foliageDepth", 0, 1, 0.01).name("leaves inward").onChange(grows);
    crown.add(s, "openness", 0, 1, 0.01).name("openness").onChange(grows);
    crown.add(optNum("crownPeak", 0.5), "v", 0, 0.95, 0.01).name("widest height share").onChange(grows);
    crown.add(optNum("crownRound", 2.0), "v", 0.8, 6.0, 0.05).name("top roundness").onChange(grows);
    crown.add(optNum("lobes", 0), "v", 0, 1, 0.01).name("crown lobes").onChange(grows);
    crown.add(optNum("canopyLift", 0), "v", 0, 1, 0.01).name("underside lift").onChange(grows);
    crown.add(optNum("pads", 0), "v", 0, 1, 0.01).name("layered pads").onChange(grows);
    crown.add(optNum("clusters", 0), "v", 0, 1, 0.01).name("hanging clusters").onChange(grows);

    const trunk = folder("Trunk & forking");
    trunk.add(s, "stems", 1, 12, 1).name("stems").onChange(grows);
    trunk.add(s, "leader", 0, 1, 0.01).name("leader").onChange(grows);
    trunk.add(optNum("lean", 0), "v", 0, 30, 0.5).name("sweep lean (°)").onChange(grows);
    trunk.add(optNum("buttress", 0), "v", 0, 1, 0.01).name("root buttress").onChange(grows);
    trunk.add(optNum("boleStubs", 0), "v", 0, 1, 0.01).name("dead bole stubs").onChange(grows);
    trunk.add(optNum("fork", 0.75), "v", 0, 1, 0.01).name("split height (0 low – 1 high)").onChange(grows);
    trunk
      .add(
        optNum("forkShare", 0, (v) => {
          if (s.stemShare !== undefined && v + s.stemShare > 1) s.stemShare = Math.max(0, 1 - v);
        }),
        "v",
        0,
        1,
        0.01,
      )
      .name("forked trees share")
      .onChange(grows);
    trunk.add(optNum("forkSpread", 0), "v", 0, 1, 0.01).name("fork spread").onChange(grows);
    trunk
      .add(
        optNum("forkStems", 2, (v) => {
          if (s.forkStemsMost !== undefined && s.forkStemsMost < v) s.forkStemsMost = v;
        }),
        "v",
        1,
        4,
        1,
      )
      .name("fork stems (min)")
      .onChange(grows);
    trunk
      .add(
        optNum("forkStemsMost", s.forkStems ?? 2, (v) => {
          if (s.forkStems === undefined) s.forkStems = Math.min(v, 2);
          else if (v < s.forkStems) s.forkStemsMost = s.forkStems;
        }),
        "v",
        2,
        4,
        1,
      )
      .name("fork stems (max)")
      .onChange(grows);
    trunk.add(optNum("forkSplits", 0), "v", 0, 3, 1).name("V-fork splits").onChange(grows);
    trunk
      .add(
        optNum("stemShare", 0, (v) => {
          if (s.forkShare !== undefined && v + s.forkShare > 1) s.forkShare = Math.max(0, 1 - v);
        }),
        "v",
        0,
        1,
        0.01,
      )
      .name("coppice clump share")
      .onChange(grows);

    const branches = folder("Branches & shoots");
    branches.add(s, "branchAngle", 0, 120, 1).name("branch angle (°)").onChange(grows);
    branches.add(s, "branchAngleSpread", 0, 45, 1).name("angle spread (°)").onChange(grows);
    branches
      .add(
        {
          get v() {
            return s.limbAngle?.[0] ?? s.branchAngle;
          },
          set v(x: number) {
            s.limbAngle = [x, s.limbAngle?.[1] ?? s.branchAngle];
          },
        },
        "v",
        10,
        160,
        1,
      )
      .name("limb angle top (°)")
      .onChange(grows);
    branches
      .add(
        {
          get v() {
            return s.limbAngle?.[1] ?? s.branchAngle;
          },
          set v(x: number) {
            s.limbAngle = [s.limbAngle?.[0] ?? s.branchAngle, x];
          },
        },
        "v",
        10,
        160,
        1,
      )
      .name("limb angle base (°)")
      .onChange(grows);
    branches.add(s, "bend", -1, 1, 0.01).name("bend (down..up)").onChange(grows);
    branches.add(optNum("limbCurve", 0), "v", -90, 90, 1).name("limb curve inner (°)").onChange(grows);
    branches.add(optNum("limbCurveBack", 0), "v", -90, 90, 1).name("limb curve tip (°)").onChange(grows);
    branches.add(s, "crooked", 0, 1, 0.01).name("crookedness").onChange(grows);
    branches.add(optNum("zigzag", 15), "v", 0, 60, 1).name("twig zigzag (°)").onChange(grows);
    branches.add(optNum("zigzagRun", 0), "v", 0, 5, 0.1).name("elbow run (m)").onChange(grows);
    const traitPattern = branches.add({
      get v() { return s.phyllotaxis ?? "default"; },
      set v(x: "default" | NonNullable<TreeSpecies["phyllotaxis"]>) {
        if (x === "default") delete s.phyllotaxis;
        else s.phyllotaxis = x;
      },
    }, "v", ["default", "spiral", "opposite", "distichous"]).name("bud phyllotaxis").onChange(grows);
    const dnaPattern = branches.add({
      get v() { return dnaLab.customDna ? dnaLab.workingDna.phyllotaxis : speciesToCambiumDna(s).phyllotaxis; },
      set v(pattern: CambiumDna["phyllotaxis"]) {
        if (dnaLab.customDna) dnaLab.workingDna.phyllotaxis = pattern;
        else {
          const dna = s.dna ? decodeCambiumDna(s.dna) : speciesToCambiumDna(s);
          s.dna = encodeCambiumDna({ ...dna, phyllotaxis: pattern });
          syncWorkingDnaFromSpecies();
        }
      },
    }, "v", ["whorled", "spiral", "opposite", "distichous"]).name("bud phyllotaxis (DNA)").onChange(grows);
    refreshBranchPattern = () => {
      const usesDna = state.growthModel === "cambium" && s.architecture !== "palm";
      traitPattern.show(!usesDna);
      dnaPattern.show(usesDna);
      if (usesDna) dnaPattern.updateDisplay();
    };
    refreshBranchPattern();
    branches.add(s, "whorl", 0, 60, 1).name("to a whorl").onChange(grows);
    branches.add(s, "whorlsPerMetre", 0, 4, 0.05).name("whorls a metre").onChange(grows);
    branches.add(s, "branchiness", 0, 1, 0.01).name("branchiness").onChange(grows);
    branches.add(optNum("scaffolds", Math.round(4 + s.leader * 3)), "v", 1, 12, 1).name("scaffold limbs").onChange(grows);
    branches.add(optNum("shed", 0.35), "v", 0, 1, 0.01).name("shade shedding").onChange(grows);
    branches.add(optNum("sprayHang", 0), "v", 0, 1, 0.01).name("conifer shoot hang").onChange(grows);
    branches.add(optNum("weep", 0), "v", 0, 1, 0.01).name("weeping whips").onChange(grows);

    if (s.architecture === "palm") {
      const palm = folder("Palm crown");
      palm
        .add(
          {
            get v() {
              return s.palmLeaf ?? "feather";
            },
            set v(x: string) {
              s.palmLeaf = x as "feather" | "fan";
            },
          },
          "v",
          ["feather", "fan"],
        )
        .name("frond leaf")
        .onChange(grows);
      palm
        .add(
          {
            get v() {
              return s.pruning ?? "species default";
            },
            set v(x: string) {
              if (x === "species default") delete s.pruning;
              else s.pruning = x as Pruning;
            },
          },
          "v",
          ["species default", ...PRUNINGS],
        )
        .name("palm pruning")
        .onChange(grows);
      palm.add(optNum("plumose", 0), "v", 0, 1, 0.01).name("plumose leaflets").onChange(grows);
      palm.add(optNum("skirt", 0.4), "v", 0, 1, 0.01).name("dead skirt drop").onChange(grows);
      palm.add(optNum("frondWidth", 1), "v", 0.3, 2, 0.05).name("frond width scale").onChange(grows);
      palm.add(optNum("fanDroop", 1), "v", 0.3, 2, 0.05).name("fan tip droop").onChange(grows);
      palm
        .addColor(
          {
            get v() {
              return s.deadColor ?? "#a88f68";
            },
            set v(x: string) {
              s.deadColor = x;
            },
          },
          "v",
        )
        .name("dead frond colour")
        .onChange(live);
    }

    const leaves = folder("Leaves & colour");
    leaves.add(s, "leafKind", [...LEAF_KIND_ROWS]).name("leaf kind (real)").onChange(live);
    leaves.add(s, "clumpSize", 0.1, 4, 0.05).name("clump across (m)").onChange(grows);
    leaves.add(s, "clumpSpread", 0, 1, 0.01).name("clump size spread").onChange(grows);
    leaves.addColor(s, "leafColor").name("leaf colour").onChange(live);
    leaves.add(s, "leafVariation", 0, 1, 0.01).name("clump variation").onChange(live);
    leaves.add(s, "treeVariation", 0, 1, 0.01).name("tree variation").onChange(grows);
    (["red", "green", "blue"] as const).forEach((ch, i) => leaves.add(part(s.throughTint, i), "v", 0, 1.5, 0.01).name(`through, ${ch}`).onChange(live));
    leaves.addColor(s, "barkColor").name("bark colour").onChange(live);
    leaves.add(s, "barkPale", 0, 1, 0.01).name("bark paler up").onChange(live);

    const behaviour = folder("Wind response");
    behaviour.add(s, "stiffness", 0, 1, 0.01).name("stiffness").onChange(live);

    refreshRail();
    refreshProblems();
    syncWorkingDnaFromSpecies();
    refreshCompareUi();
    refreshDnaUi();
  }
  rebuildSpecies();

  // ---- Compare tab controls ----

  const compareSpeciesSelect = el<HTMLSelectElement>("compare-species");
  const compareSpMetaEl = el("compare-sp-meta");
  const compareSeedInput = el<HTMLInputElement>("compare-seed");
  const compareGapInput = el<HTMLInputElement>("compare-gap");
  const compareGapVal = el("compare-gap-val");
  const compareTbody = el("compare-tbody");
  const compareModelsHost = el("compare-models");
  const compareModeHint = el("compare-mode-hint");
  const compareShowAllBtn = el<HTMLButtonElement>("compare-show-all");
  const compareMeasureNote = el("compare-measure-note");
  const comparePlinthsHost = el("compare-plinths");

  species.forEach((sp, i) => {
    compareSpeciesSelect.append(Object.assign(document.createElement("option"), { value: String(i), textContent: `${sp.name} (${sp.architecture})` }));
  });

  const selectCompareSpecies = (nextRow: number) => {
    const wrapped = ((nextRow % species.length) + species.length) % species.length;
    if (wrapped === chosen.row && state.scene === "compare") return;
    chosen.row = wrapped;
    rebuildSpecies();
    if (state.scene === "compare") {
      if (!activeGlide) {
        const v = viewFor("compare", defaultEye("compare"));
        glideTo(v.at, v.look, 260);
      }
      void regrow();
    } else {
      setScene("compare");
      refreshScene();
    }
  };
  compareSpeciesSelect.addEventListener("change", () => selectCompareSpecies(Number(compareSpeciesSelect.value)));
  el("compare-prev-sp").addEventListener("click", () => selectCompareSpecies(chosen.row - 1));
  el("compare-next-sp").addEventListener("click", () => selectCompareSpecies(chosen.row + 1));

  const syncCompareVisibility = () => {
    if (compareSet) {
      for (const m of TREE_GROWTH_MODELS) compareSet[m].trees.object.visible = compareCfg.visible[m];
    }
    shadeFor.key = null;
    refreshCompareRings();
    refreshEnvelope();
    refreshCompareUi();
    readout();
  };

  const focusCompareTarget = (focus: CompareFocus) => {
    compareCfg.focused = focus;
    refreshCompareFocusUi();
    const sp = species[chosen.row];
    if (focus === "lineup") {
      const v = viewFor("compare", defaultEye("compare"));
      glideTo(v.at, v.look);
      return;
    }
    if (state.scene !== "compare") return;
    const plan =
      comparePlan ??
      planCompareLayout(sp, {
        layout: compareCfg.layout,
        seed: compareCfg.seed,
        gapScale: compareCfg.gapScale,
        standMode: state.standMode,
      });
    const drawerOpen = !document.body.classList.contains("studio-closed") && innerWidth > 900;
    const targetModel: TreeGrowthModel =
      focus === "classic" || focus === "seasonal" || focus === "cambium" ? focus : compareCfg.lastSolo;
    const anchor = compareSet?.[targetModel]?.anchor ?? plan.perModel[targetModel].anchor;
    const h = sp.height;
    if (focus === "under") {
      const dz = Math.max(2.2, sp.crownRadius * 0.65);
      glideTo([anchor.x, 1.35, anchor.z + dz], [anchor.x, h * 0.65, anchor.z]);
      return;
    }
    if (focus === "foot") {
      const dz = Math.max(3.2, sp.crownRadius * 0.9);
      glideTo([anchor.x + 1.8, 1.1, anchor.z + dz], [anchor.x, Math.min(2.2, h * 0.25), anchor.z]);
      return;
    }
    compareCfg.lastSolo = focus;
    if (compareCfg.layout === "stack") {
      compareCfg.visible = { classic: focus === "classic", seasonal: focus === "seasonal", cambium: focus === "cambium" };
      syncCompareVisibility();
    } else if (!compareCfg.visible[focus]) {
      compareCfg.visible[focus] = true;
      syncCompareVisibility();
    }
    const d = Math.max(h * 1.5, sp.crownRadius * 3.4, 6);
    const shiftX = drawerOpen ? d * 0.22 : 0;
    glideTo([anchor.x + shiftX, Math.max(1.7, h * 0.28), anchor.z + d], [anchor.x + shiftX, h * 0.48, anchor.z]);
  };

  const applyCompareLayout = async (nextLayout: CompareLayout) => {
    const prev = compareCfg.layout;
    if (prev === nextLayout) return;
    compareCfg.layout = nextLayout;
    if (nextLayout === "stack" && prev !== "stack") {
      compareCfg.soloBeforeStack = { ...compareCfg.visible };
      const solo = compareCfg.lastSolo;
      compareCfg.visible = { classic: solo === "classic", seasonal: solo === "seasonal", cambium: solo === "cambium" };
    } else if (nextLayout !== "stack" && prev === "stack") {
      compareCfg.visible = compareCfg.soloBeforeStack ? { ...compareCfg.soloBeforeStack } : { classic: true, seasonal: true, cambium: true };
      compareCfg.soloBeforeStack = null;
    }
    refreshCompareLayoutUi();
    compareMeasureNote.textContent = "";
    const v = viewFor("compare", defaultEye("compare"));
    glideTo(v.at, v.look, 260);
    await regrow();
  };

  const refreshCompareLayoutUi = segment(
    el("compare-layout"),
    COMPARE_LAYOUTS.map(([label, k]) => [label, k] as [string, CompareLayout]),
    () => compareCfg.layout,
    (k) => void applyCompareLayout(k),
  );

  const refreshCompareFoliage = segment(
    el("compare-foliage"),
    [["Shared cards", "shared"], ["3D twigs", "instanced"], ["Grower defaults", "native"]] as [string, FoliageMode][],
    () => compareCfg.foliage,
    (mode) => {
      if (mode === compareCfg.foliage) return;
      compareCfg.foliage = mode;
      refreshCompareFoliage();
      void regrow();
    },
  );

  const refreshCompareFocusUi = segment(
    el("compare-focus"),
    [
      ["Lineup", "lineup"],
      ["Classic", "classic"],
      ["Seasonal", "seasonal"],
      ["Cambium", "cambium"],
      ["Under", "under"],
      ["Foot", "foot"],
    ] as [string, CompareFocus][],
    () => compareCfg.focused,
    (f) => focusCompareTarget(f),
  );

  const compareOverlayHost = el("compare-overlays");
  const makeOverlayChip = (label: string, getOn: () => boolean, toggle: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pill-toggle";
    b.textContent = label;
    b.addEventListener("click", toggle);
    compareOverlayHost.append(b);
    return [b, getOn] as const;
  };
  const compareOverlayChips = [
    makeOverlayChip("Bare wood", () => !show.leaves, () => {
      show.leaves = !show.leaves;
      refreshNaked();
    }),
    makeOverlayChip("Envelope", () => state.envelope, () => {
      state.envelope = !state.envelope;
      refreshEnvelope();
    }),
    makeOverlayChip("Bones", () => state.bones, () => {
      state.bones = !state.bones;
      refreshBones();
    }),
    makeOverlayChip("Plinths", () => compareCfg.plinths, () => {
      compareCfg.plinths = !compareCfg.plinths;
      refreshCompareOverlaysUi();
    }),
  ];
  refreshCompareOverlaysUi = () => {
    compareOverlayChips.forEach(([b, getOn]) => b.setAttribute("aria-pressed", String(getOn())));
  };
  refreshCompareOverlaysUi();

  el("compare-reset-view").addEventListener("click", () => focusCompareTarget("lineup"));
  const setCompareSeed = (next: number) => {
    compareCfg.seed = Math.max(0, Math.min(999, Math.round(next)));
    compareSeedInput.value = String(compareCfg.seed);
    if (state.scene === "compare") void regrow();
  };
  compareSeedInput.addEventListener("change", () => setCompareSeed(Number(compareSeedInput.value)));
  el("compare-seed-prev").addEventListener("click", () => setCompareSeed(compareCfg.seed - 1));
  el("compare-seed-next").addEventListener("click", () => setCompareSeed(compareCfg.seed + 1));
  compareGapInput.addEventListener("input", () => {
    compareCfg.gapScale = Number(compareGapInput.value) / 100;
    compareGapVal.textContent = `${compareCfg.gapScale.toFixed(1)}×`;
    if (state.scene === "compare") regrowSoon();
  });

  const compareModelButtons = new Map<TreeGrowthModel, HTMLButtonElement>();
  for (const model of TREE_GROWTH_MODELS) {
    const meta = COMPARE_MODEL_META[model];
    const b = document.createElement("button");
    b.type = "button";
    b.className = "compare-model-btn";
    b.innerHTML = `<span class="compare-dot" data-model="${model}"></span><span>${meta.label}</span>`;
    b.title = meta.subtitle;
    b.addEventListener("click", () => {
      if (compareCfg.layout === "stack") {
        compareCfg.lastSolo = model;
        compareCfg.visible = { classic: model === "classic", seasonal: model === "seasonal", cambium: model === "cambium" };
      } else {
        const nextVal = !compareCfg.visible[model];
        const visibleCount = TREE_GROWTH_MODELS.filter((m) => compareCfg.visible[m]).length;
        if (!nextVal && visibleCount <= 1) {
          said("Keep at least one algorithm visible.");
          return;
        }
        compareCfg.visible[model] = nextVal;
        if (nextVal) compareCfg.lastSolo = model;
      }
      syncCompareVisibility();
    });
    compareModelsHost.append(b);
    compareModelButtons.set(model, b);
  }

  compareShowAllBtn.addEventListener("click", () => {
    if (compareCfg.layout === "stack") {
      void applyCompareLayout("trio");
      return;
    }
    compareCfg.visible = { classic: true, seasonal: true, cambium: true };
    syncCompareVisibility();
  });

  for (const btn of document.querySelectorAll<HTMLButtonElement>("#compare-table .compare-col-btn")) {
    const model = btn.dataset.model as TreeGrowthModel | undefined;
    if (model) {
      btn.addEventListener("click", () => focusCompareTarget(model));
    }
  }

  const comparePlinthBtns = new Map<TreeGrowthModel, { btn: HTMLButtonElement; sub: HTMLSpanElement }>();
  for (const model of TREE_GROWTH_MODELS) {
    const meta = COMPARE_MODEL_META[model];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "compare-plinth";
    btn.dataset.model = model;
    btn.title = `${meta.label} (${meta.subtitle}) — click to focus`;
    const title = document.createElement("span");
    title.className = "compare-plinth-title";
    title.textContent = meta.label;
    const sub = document.createElement("span");
    sub.className = "compare-plinth-sub";
    sub.textContent = meta.subtitle;
    btn.append(title, sub);
    btn.addEventListener("click", () => focusCompareTarget(model));
    comparePlinthsHost.append(btn);
    comparePlinthBtns.set(model, { btn, sub });
  }

  const renderCompareTable = () => {
    if (!compareSet) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="4">Switch to the Compare scene to inspect Classic, Seasonal, and Cambium side by side.</td>`;
      compareTbody.replaceChildren(tr);
      return;
    }
    const entries = TREE_GROWTH_MODELS.map((m) => compareSet![m]);
    for (const btn of document.querySelectorAll<HTMLButtonElement>("#compare-table .compare-col-btn")) {
      const m = btn.dataset.model as TreeGrowthModel | undefined;
      btn.closest("th")?.classList.toggle("col-off", m ? !compareCfg.visible[m] : false);
    }
    const sp = species[chosen.row];
    type RowDef = {
      label: string;
      cells: string[];
      bestIdx?: number;
    };
    const minIdx = (vals: number[]) => {
      let bi = -1;
      let bv = Infinity;
      vals.forEach((v, idx) => {
        if (Number.isFinite(v) && v < bv) {
          bv = v;
          bi = idx;
        }
      });
      return bi;
    };
    const rows: RowDef[] = [
      {
        label: "Grow CPU",
        cells: entries.map((e) => `${e.ms.toFixed(1)} ms`),
        bestIdx: minIdx(entries.map((e) => e.ms)),
      },
      {
        label: "GPU frame",
        cells: entries.map((e) => (e.gpuMs !== null ? `${e.gpuMs.toFixed(2)} ms` : "—")),
        bestIdx: entries.every((e) => e.gpuMs !== null) ? minIdx(entries.map((e) => e.gpuMs ?? Infinity)) : undefined,
      },
      {
        label: `Height (doc ${sp.height.toFixed(1)}m)`,
        cells: entries.map((e) => `${e.stats.height.toFixed(1)} m`),
      },
      {
        label: `Radius (doc ${sp.crownRadius.toFixed(1)}m)`,
        cells: entries.map((e) => `${e.stats.crownRadius.toFixed(1)} m`),
      },
      {
        label: `Crown base (doc ${sp.crownBase.toFixed(1)}m)`,
        cells: entries.map((e) => `${e.stats.crownBase.toFixed(1)} m`),
      },
      {
        label: "Skeleton nodes",
        cells: entries.map((e) => `${formatCompactCount(e.stats.skeletonNodes)} (O${e.stats.maxOrder})`),
      },
      {
        label: entries[0]?.stats.foliageKind === "fronds" ? "Palm fronds" : "Foliage clumps",
        cells: entries.map((e) => formatCompactCount(e.stats.foliageCount)),
      },
      {
        label: "Near pieces (W/L)",
        cells: entries.map((e) => `${formatCompactCount(e.stats.nearWood)} / ${formatCompactCount(e.stats.nearLeaves)}`),
      },
      ...(entries.some((e) => e.stats.closeTriangles > 0)
        ? [
            {
              label: "Close tris",
              cells: entries.map((e) => formatCompactCount(e.stats.closeTriangles)),
            },
          ]
        : []),
    ];

    const trs: HTMLTableRowElement[] = [];
    for (const row of rows) {
      const tr = document.createElement("tr");
      const thLabel = document.createElement("td");
      thLabel.textContent = row.label;
      tr.append(thLabel);
      entries.forEach((e, idx) => {
        const td = document.createElement("td");
        td.textContent = row.cells[idx];
        if (!compareCfg.visible[e.model]) td.classList.add("col-off");
        if (row.bestIdx === idx) td.classList.add("col-lead");
        tr.append(td);
      });
      trs.push(tr);
    }
    compareTbody.replaceChildren(...trs);
  };

  refreshCompareUi = () => {
    const sp = species[chosen.row];
    if (compareSpeciesSelect.value !== String(chosen.row)) compareSpeciesSelect.value = String(chosen.row);
    const factParts: string[] = [sp.architecture];
    if (sp.heightRange) factParts.push(`${sp.heightRange[0]}–${sp.heightRange[1]} m`);
    else factParts.push(`${sp.height.toFixed(1)} m`);
    factParts.push(`r ${sp.crownRadius.toFixed(1)} m`);
    factParts.push(`base ${sp.crownBase.toFixed(1)} m`);
    compareSpMetaEl.textContent = factParts.join(" · ");

    compareSeedInput.value = String(compareCfg.seed);
    compareGapInput.value = String(Math.round(compareCfg.gapScale * 100));
    compareGapVal.textContent = `${compareCfg.gapScale.toFixed(1)}×`;
    el("compare-gap-row").hidden = compareCfg.layout === "stack";

    refreshCompareLayoutUi();
    el("compare-foliage").hidden = state.look !== "real";
    refreshCompareFoliage();
    refreshCompareFocusUi();
    refreshCompareOverlaysUi();

    for (const model of TREE_GROWTH_MODELS) {
      const btn = compareModelButtons.get(model);
      if (btn) btn.setAttribute("aria-pressed", String(compareCfg.visible[model]));
      const p = comparePlinthBtns.get(model);
      if (p) {
        p.btn.setAttribute("aria-pressed", String(compareCfg.visible[model]));
        if (compareSet) {
          const st = compareSet[model].stats;
          p.sub.textContent = `${st.height.toFixed(1)}m · ${st.ms.toFixed(0)}ms · ${formatCompactCount(st.skeletonNodes)}n`;
        }
      }
    }
    compareShowAllBtn.textContent = compareCfg.layout === "stack" ? "Exit Flicker" : "Show all 3";
    compareModeHint.textContent =
      compareCfg.layout === "stack"
        ? "Flicker solos one algorithm at (0, 0) in 0 ms — tap buttons above to snap between models."
        : "Tap an algorithm button to toggle visibility (0 ms) or click a column/plinth badge to focus the camera.";

    renderCompareTable();
  };

  let measuringCompare = false;
  const measureCompareModels = async () => {
    if (measuringCompare || measuring || state.scene !== "compare" || !compareSet) return;
    measuringCompare = true;
    compareMeasureNote.textContent = "Timing GPU passes…";
    const wasVis = { ...compareCfg.visible };
    renderer.setAnimationLoop(null);
    try {
      for (const model of TREE_GROWTH_MODELS) {
        compareCfg.visible = { classic: model === "classic", seasonal: model === "seasonal", cambium: model === "cambium" };
        for (const m of TREE_GROWTH_MODELS) compareSet[m].trees.object.visible = compareCfg.visible[m];
        shadeFor.key = null;
        for (let i = 0; i < 8; i++) frame();
        await renderer.resolveTimestampsAsync("compute");
        await renderer.resolveTimestampsAsync("render");
        let total = 0;
        const count = 24;
        for (let i = 0; i < count; i++) {
          frame();
          total += (Number(await renderer.resolveTimestampsAsync("compute")) || 0) + (Number(await renderer.resolveTimestampsAsync("render")) || 0);
        }
        compareSet[model].gpuMs = total / count;
      }
      compareMeasureNote.textContent = "Updated 24-frame GPU averages.";
    } finally {
      compareCfg.visible = wasVis;
      for (const m of TREE_GROWTH_MODELS) compareSet[m].trees.object.visible = compareCfg.visible[m];
      shadeFor.key = null;
      measuringCompare = false;
      renderer.setAnimationLoop(frame);
      refreshCompareUi();
    }
  };
  el("compare-measure").addEventListener("click", () => void measureCompareModels());
  el("compare-open-dna").addEventListener("click", () => switchTab("dna"));
  refreshCompareUi();

  // ---- DNA & Seasonal Growth Sandbox tab ----

  type DnaSandboxStage = "cambium" | "seasonal" | "compare" | "shy-grove";
  const dnaSpeciesSelect = el<HTMLSelectElement>("dna-species");
  const dnaArchetypeSelect = el<HTMLSelectElement>("dna-archetype");
  const dnaAgeInput = el<HTMLInputElement>("dna-age");
  const dnaAgeVal = el("dna-age-val");
  const dnaPlayBtn = el<HTMLButtonElement>("dna-play");
  const dnaWindBiasInput = el<HTMLInputElement>("dna-wind-bias");
  const dnaWindBiasVal = el("dna-wind-bias-val");
  const dnaObstacleSelect = el<HTMLSelectElement>("dna-obstacle");
  const dnaStatusEl = el("dna-status");
  const cambiumDnaCodeInput = el<HTMLInputElement>("cambium-dna-code");

  species.forEach((sp, i) => {
    dnaSpeciesSelect.append(Object.assign(document.createElement("option"), { value: String(i), textContent: `${sp.name} (${sp.architecture})` }));
  });
  dnaArchetypeSelect.append(
    Object.assign(document.createElement("option"), { value: "-1", textContent: "Archetype: from species" }),
    ...CAMBIUM_ARCHETYPES.map((a, idx) => Object.assign(document.createElement("option"), { value: String(idx), textContent: a.name })),
  );
  for (const [k, label] of LAB_OBSTACLE_PRESETS) {
    dnaObstacleSelect.append(Object.assign(document.createElement("option"), { value: k, textContent: label }));
  }

  let dnaRegrowTimer = 0;
  const regrowDnaSoon = () => {
    clearTimeout(dnaRegrowTimer);
    const delay = state.scene === "one" ? 110 : 220;
    dnaRegrowTimer = window.setTimeout(() => void regrow(), delay);
  };

  syncWorkingDnaFromSpecies = () => {
    if (dnaLab.customDna) return;
    Object.assign(dnaLab.workingDna, speciesToCambiumDna(species[chosen.row]));
    dnaLab.archetypeIdx = -1;
  };

  const applyDnaEdit = (fromField?: keyof CambiumDna) => {
    dnaLab.customDna = true;
    const clamped = clampDna(dnaLab.workingDna);
    Object.assign(dnaLab.workingDna, clamped);
    if (fromField === "leafColor" || fromField === "barkColor") {
      dnaLab.archetypeIdx = -1;
    }
    if (state.scene !== "compare" && state.growthModel !== "cambium") {
      state.growthModel = "cambium";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshDnaUi();
    regrowDnaSoon();
  };

  const applySeasonalEdit = () => {
    if (state.scene !== "compare" && state.growthModel !== "seasonal") {
      state.growthModel = "seasonal";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshDnaUi();
    regrowDnaSoon();
  };

  const setSandboxStage = async (stage: DnaSandboxStage) => {
    dnaLab.playing = false;
    dnaPlayBtn.textContent = "Play";
    dnaLab.shyGrove = stage === "shy-grove";
    if (stage === "compare") {
      if (state.scene !== "compare") {
        state.scene = "compare";
        setFog();
        const v = viewFor("compare", defaultEye("compare"));
        lookFrom(v.at, v.look);
        refreshScene();
        refreshEye();
        await regrow();
      }
      refreshDnaUi();
      return;
    }
    const targetModel: TreeGrowthModel = stage === "seasonal" ? "seasonal" : "cambium";
    const needScene = state.scene !== "one";
    const needModel = state.growthModel !== targetModel;
    if (needScene) {
      state.scene = "one";
      setFog();
      const v = viewFor("one", defaultEye("one"));
      lookFrom(v.at, v.look);
      refreshScene();
      refreshEye();
    }
    if (needModel) {
      state.growthModel = targetModel;
      state.bakedPine = bakedPineOverride ?? (targetModel === "seasonal" || targetModel === "cambium");
      refreshGrowthModel();
      syncGalleryLink();
    }
    if (needScene || needModel || stage === "shy-grove" || stage === "cambium") await regrow();
    refreshDnaUi();
  };

  const refreshDnaStageUi = segment<DnaSandboxStage>(
    el("dna-stage"),
    [
      ["Cambium", "cambium"],
      ["Seasonal", "seasonal"],
      ["Compare 3", "compare"],
      ["Shy grove", "shy-grove"],
    ],
    () =>
      state.scene === "compare"
        ? "compare"
        : dnaLab.shyGrove && state.scene === "one"
          ? "shy-grove"
          : state.growthModel === "seasonal"
            ? "seasonal"
            : "cambium",
    (stage) => void setSandboxStage(stage),
  );

  dnaSpeciesSelect.addEventListener("change", () => {
    const nextRow = Number(dnaSpeciesSelect.value);
    if (!Number.isInteger(nextRow) || nextRow === chosen.row) return;
    chosen.row = Math.max(0, Math.min(species.length - 1, nextRow));
    dnaLab.customDna = false;
    dnaLab.archetypeIdx = -1;
    rebuildSpecies();
    if (state.scene !== "compare" && state.scene !== "one") {
      state.scene = "one";
      setFog();
      refreshScene();
    }
    const v = viewFor(state.scene, defaultEye(state.scene));
    glideTo(v.at, v.look, 240);
    void regrow();
  });

  dnaArchetypeSelect.addEventListener("change", () => {
    const idx = Number(dnaArchetypeSelect.value);
    if (idx < 0 || idx >= CAMBIUM_ARCHETYPES.length) {
      dnaLab.customDna = false;
      syncWorkingDnaFromSpecies();
      refreshDnaUi();
      void regrow();
      return;
    }
    dnaLab.archetypeIdx = idx;
    dnaLab.customDna = true;
    const arch = CAMBIUM_ARCHETYPES[idx];
    Object.assign(dnaLab.workingDna, clampDna({ ...arch, throughTint: [...arch.throughTint] as [number, number, number] }));
    if (state.scene !== "compare" && state.growthModel !== "cambium") {
      state.growthModel = "cambium";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshNumbers();
    refreshDnaUi();
    void regrow();
    said(`Loaded ${arch.name} DNA into Cambium.`);
  });

  el("dna-natural-size").addEventListener("click", () => {
    dnaLab.naturalSize = !dnaLab.naturalSize;
    refreshDnaUi();
    void regrow();
  });

  el("dna-ref-render").addEventListener("click", () => {
    dnaLab.standaloneRef = !dnaLab.standaloneRef;
    let needRegrow = false;
    if (dnaLab.standaloneRef) {
      if (state.scene !== "one") {
        state.scene = "one";
        setFog();
        refreshScene();
        needRegrow = true;
      }
      if (state.growthModel !== "cambium") {
        state.growthModel = "cambium";
        state.bakedPine = bakedPineOverride ?? true;
        refreshGrowthModel();
        needRegrow = true;
      }
      if (dnaLab.shyGrove) {
        dnaLab.shyGrove = false;
        needRegrow = true;
      }
    }
    refreshDnaUi();
    if (needRegrow) void regrow();
    else syncStandaloneRef();
  });

  const stepGrowthAge = async (age: number) => {
    const next = Math.max(0, Math.min(40, Math.round(age)));
    dnaLab.sharedAgeStep = next;
    if (next > 0 && !dnaLab.naturalSize) dnaLab.naturalSize = true;
    refreshDnaUi();
    return regrow();
  };

  dnaAgeInput.addEventListener("input", () => {
    dnaLab.playing = false;
    dnaPlayBtn.textContent = "Play";
    dnaLab.sharedAgeStep = Number(dnaAgeInput.value);
    if (dnaLab.sharedAgeStep > 0 && !dnaLab.naturalSize) dnaLab.naturalSize = true;
    refreshDnaUi();
    regrowDnaSoon();
  });

  dnaPlayBtn.addEventListener("click", () => {
    if (dnaLab.playing) {
      dnaLab.playing = false;
      dnaPlayBtn.textContent = "Play";
      return;
    }
    dnaLab.playing = true;
    dnaLab.naturalSize = true;
    dnaPlayBtn.textContent = "Pause";
    const maxAge = Math.min(36, Math.max(16, Math.round(dnaLab.workingDna.matureYears)));
    let cur = dnaLab.sharedAgeStep >= 2 && dnaLab.sharedAgeStep < maxAge ? dnaLab.sharedAgeStep : 2;
    void (async () => {
      while (dnaLab.playing && cur <= maxAge) {
        dnaLab.sharedAgeStep = cur;
        refreshDnaUi();
        await regrow();
        await yieldToPage();
        await new Promise((r) => setTimeout(r, 140));
        if (!dnaLab.playing) break;
        cur += 2;
      }
      if (dnaLab.playing) {
        dnaLab.playing = false;
        dnaPlayBtn.textContent = "Play";
        refreshDnaUi();
      }
    })();
  });

  dnaWindBiasInput.addEventListener("input", () => {
    dnaLab.windBias = Number(dnaWindBiasInput.value);
    dnaLab.fitNote = "";
    if (dnaLab.windBias > 0 && state.scene !== "compare" && state.growthModel !== "cambium") {
      state.growthModel = "cambium";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshDnaUi();
    regrowDnaSoon();
  });

  dnaObstacleSelect.addEventListener("change", () => {
    dnaLab.obstacle = (dnaObstacleSelect.value as LabObstaclePreset) || "none";
    dnaLab.fitNote = "";
    if (dnaLab.obstacle !== "none" && state.scene !== "compare" && state.scene !== "one") {
      state.scene = "one";
      setFog();
      refreshScene();
    }
    if (dnaLab.obstacle !== "none" && state.scene !== "compare" && state.growthModel !== "cambium") {
      state.growthModel = "cambium";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshDnaUi();
    void regrow();
  });

  el("dna-impulse").addEventListener("click", () => {
    const spActive = species[chosen.row];
    const anchorX = state.scene === "compare" && compareSet ? compareSet.cambium.anchor.x : 0;
    limbImpulse = {
      startedAt: performance.now(),
      force: {
        x: anchorX + spActive.crownRadius * 0.55,
        y: spActive.height * 0.62,
        z: 0,
        radius: Math.max(2.6, spActive.crownRadius * 0.9),
        strength: 42,
        kind: "impulse",
        dirX: 0.72,
        dirY: 0.52,
        dirZ: 0.45,
      },
    };
    hadLimbImpulse = true;
    said(`Triggered 3D limb aerodynamic impulse on ${spActive.name}.`);
  });

  el("dna-fit-species").addEventListener("click", () => {
    const spActive = species[chosen.row];
    const targetSize = {
      height: spActive.height,
      crownRadius: spActive.crownRadius,
      crownBase: spActive.crownBase,
      trunkRadius: spActive.trunkRadius,
    };
    const classicRef = growTree(spActive, targetSize, variants.seed ?? 1);
    const qsmTargets = measureSkeletonQsm(classicRef);
    const fitted = fitCambiumDnaToTargets(qsmTargets, {
      baseDna: dnaLab.workingDna,
      iterations: 12,
      seed: (variants.seed ?? 1) + 7,
    });
    Object.assign(dnaLab.workingDna, fitted.dna);
    dnaLab.customDna = true;
    dnaLab.archetypeIdx = -1;
    dnaLab.fitNote = `Fitted (${fitted.initialLoss.toFixed(2)}→${fitted.finalLoss.toFixed(2)})`;
    if (state.scene !== "compare" && state.growthModel !== "cambium") {
      state.growthModel = "cambium";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshNumbers();
    refreshDnaUi();
    void regrow();
    said(`Fitted Cambium CDNA1 to ${spActive.name} QSM metrics (loss ${fitted.initialLoss.toFixed(2)} -> ${fitted.finalLoss.toFixed(2)}).`);
  });

  el("dna-mutate").addEventListener("click", () => {
    dnaLab.mutationSeed++;
    dnaLab.fitNote = "";
    const mutated = mutateCambiumDna(dnaLab.workingDna, 0.28, chosen.row * 97 + dnaLab.mutationSeed * 131);
    Object.assign(dnaLab.workingDna, mutated);
    dnaLab.customDna = true;
    dnaLab.archetypeIdx = -1;
    if (state.scene !== "compare" && state.growthModel !== "cambium") {
      state.growthModel = "cambium";
      state.bakedPine = bakedPineOverride ?? true;
      refreshGrowthModel();
    }
    refreshNumbers();
    refreshDnaUi();
    void regrow();
    said(`Mutated Cambium DNA (#${dnaLab.mutationSeed}).`);
  });

  el("dna-from-species").addEventListener("click", () => {
    dnaLab.customDna = false;
    dnaLab.archetypeIdx = -1;
    syncWorkingDnaFromSpecies();
    refreshNumbers();
    refreshDnaUi();
    void regrow();
    said(`Reset Cambium DNA to compiled ${species[chosen.row].name} traits.`);
  });

  el("dna-reset-all").addEventListener("click", () => {
    dnaLab.playing = false;
    dnaPlayBtn.textContent = "Play";
    dnaLab.customDna = false;
    dnaLab.archetypeIdx = -1;
    dnaLab.cambiumYears = 0;
    dnaLab.cambiumJoinedForks = true;
    dnaLab.sharedAgeStep = 0;
    dnaLab.naturalSize = false;
    dnaLab.windBias = 0;
    dnaLab.obstacle = "none";
    dnaLab.shyGrove = false;
    dnaLab.standaloneRef = false;
    dnaLab.fitNote = "";
    Object.assign(seasonalCfg, DEFAULT_SEASONAL_LAB_CONFIG);
    syncWorkingDnaFromSpecies();
    refreshNumbers();
    refreshDnaUi();
    void regrow();
    said("Reset Cambium DNA & Seasonal growth overrides.");
  });

  el("seasonal-reset").addEventListener("click", () => {
    Object.assign(seasonalCfg, DEFAULT_SEASONAL_LAB_CONFIG);
    refreshNumbers();
    refreshDnaUi();
    void regrow();
    said("Reset Seasonal growth options.");
  });

  el("cambium-dna-apply").addEventListener("click", () => {
    try {
      const decoded = decodeCambiumDna(cambiumDnaCodeInput.value.trim());
      Object.assign(dnaLab.workingDna, decoded);
      dnaLab.customDna = true;
      dnaLab.archetypeIdx = -1;
      if (state.scene !== "compare" && state.growthModel !== "cambium") {
        state.growthModel = "cambium";
        state.bakedPine = bakedPineOverride ?? true;
        refreshGrowthModel();
      }
      refreshNumbers();
      refreshDnaUi();
      void regrow();
      said(`Applied Cambium CDNA1 genome (${decoded.name}).`);
    } catch (err) {
      said(`Invalid Cambium DNA: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  el("cambium-dna-copy").addEventListener("click", () => {
    const code = encodeCambiumDna(dnaLab.workingDna);
    cambiumDnaCodeInput.value = code;
    void navigator.clipboard?.writeText(code);
    said(`Copied ${dnaLab.workingDna.name} CDNA1 genome.`);
  });

  el("cambium-dna-json").addEventListener("click", () => {
    void navigator.clipboard?.writeText(JSON.stringify(dnaLab.workingDna, null, 2));
    said(`Copied ${dnaLab.workingDna.name} CambiumDna JSON.`);
  });

  el("cambium-cook-ctrees").addEventListener("click", () => {
    const spActive = species[chosen.row];
    const slug = spActive.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trees";
    const opts: TreesOptions = lastCookOptions ?? {
      growthModel: "cambium",
      cambium: buildCambiumGrowthOptions(dnaLab.workingDna, {
        customDna: dnaLab.customDna,
        years: dnaLab.cambiumYears,
        sharedAgeStep: dnaLab.sharedAgeStep,
        naturalSize: dnaLab.naturalSize,
        joinedForks: dnaLab.cambiumJoinedForks,
        windBias: dnaLab.windBias > 1e-4 ? ([dnaLab.windBias, 0] as const) : undefined,
      }),
      trees: [{ x: 0, y: 0, z: 0, species: 0, seed: compareCfg.seed }],
      species: [spActive],
      look: state.look,
      scans: makeScanOpts("cambium", scanLooks),
      impostors: { ...impostors },
    };
    const tCook0 = performance.now();
    const pack = cookTrees(opts);
    const bytes = packCookedTrees(pack);
    const cookMs = performance.now() - tCook0;

    const tLoad0 = performance.now();
    const unpacked = unpackCookedTrees(bytes);
    const bench = createTrees({ ...opts, cooked: unpacked });
    const coldMs = performance.now() - tLoad0;
    bench.dispose();

    const kb = (bytes.byteLength / 1024).toFixed(1);
    const msg = `Cooked ${slug}.ctrees (${pack.variants.length} var, ${kb} KB · cook ${cookMs.toFixed(0)} ms · cold load ${coldMs.toFixed(1)} ms)`;
    dnaStatusEl.textContent = msg;
    said(msg);

    const blob = new Blob([bytes as BlobPart], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}.ctrees`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Build 6 Locus folders inside #cambium-dna-gui
  const buildCambiumDnaGui = () => {
    const locusDefs: {
      title: string;
      open: boolean;
      items: (f: GUI) => void;
    }[] = [
      {
        title: "Locus 1 · Meristem & phyllotaxis",
        open: false,
        items: (f) => {
          f.add(dnaLab.workingDna, "matureHeight", 1.5, 45, 0.5).name("mature height (m)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "matureYears", 6, 44, 1).name("mature years").onChange(() => applyDnaEdit());
          f.add(dnaLab, "cambiumYears", 0, 42, 1).name("override years (0: auto)").onChange(() => {
            refreshDnaUi();
            regrowDnaSoon();
          });
          f.add(dnaLab.workingDna, "phyllotaxis", ["spiral", "opposite", "distichous", "whorled"]).name("phyllotaxis").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "divergenceDeg", 60, 180, 0.5).name("divergence (°)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "budsPerNode", 1, 8, 1).name("buds / node").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "interwhorlRate", 0, 1, 0.02).name("interwhorl rate").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "internodeLen", 0.12, 0.72, 0.01).name("internode len (m)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "basalShootRate", 0, 1, 0.02).name("basal shoot rate").onChange(() => applyDnaEdit());
        },
      },
      {
        title: "Locus 2 · Hormones & resources",
        open: true,
        items: (f) => {
          f.add(dnaLab.workingDna, "apicalDominance", 0.05, 0.99, 0.01).name("apical dominance").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "auxinDecay", 0, 1, 0.01).name("auxin decay").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "favorBright", 0, 1, 0.01).name("favor bright buds").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "branchingLoss", 0, 0.95, 0.01).name("branching loss").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "sympodialRate", 0, 0.95, 0.01).name("sympodial rate").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "reiterationRate", 0, 1, 0.01).name("reiteration rate").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "lateralExtension", 0.15, 1.5, 0.02).name("lateral extension").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "hydraulicResistance", 0.55, 4.0, 0.05).name("hydraulic resist").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "ethyleneSensitivity", 0, 1, 0.01).name("ethylene sensitivity").onChange(() => applyDnaEdit());
        },
      },
      {
        title: "Locus 3 · Tropisms & angles",
        open: true,
        items: (f) => {
          f.add(dnaLab.workingDna, "phototropism", 0, 1, 0.01).name("phototropism").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "leaderGravitropism", -0.4, 1, 0.01).name("leader gravitropism").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "lateralPlagiotropism", 0, 1, 0.01).name("lateral flat-hold").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "branchAngleDeg", 16, 112, 1).name("branch angle (°)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "branchAngleSpread", 2, 28, 0.5).name("angle spread (°)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "gnarl", 0, 1, 0.01).name("gnarl & sweep").onChange(() => applyDnaEdit());
        },
      },
      {
        title: "Locus 6 · Crown habit & stems",
        open: true,
        items: (f) => {
          f.add(dnaLab.workingDna, "stemDiameterRatio", 0, 0.18, 0.001).name("stem diameter / height").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "dorsalBranching", 0, 1, 0.01).name("rising laterals").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "fineBranching", 0, 1, 0.01).name("fine branching").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "woodCrook", 0, 1, 0.01).name("mature wood bends").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "basalStems", 1, 16, 1).name("basal stems").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldSpacing", 0, 0.10, 0.001).name("scaffold spacing / height").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldForkRun", 0, 0.24, 0.001).name("preferred first fork run / height").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldDaughterRatio", 0, 0.96, 0.01).name("smaller / larger daughter radius").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldSideBranching", 0, 1, 0.01).name("earlier crownward side branches").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldDaughterRise", 0, 1, 0.01).name("rise of early crownward daughters").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "crownSupportRetention", 0, 1, 0.01).name("retain boughs that feed the crown").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldPlanForks", 0, 84, 1).name("planned woody forks").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldSweep", 0, 1, 0.01).name("planned outward sweep").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldLeaderRise", 0, 1, 0.01).name("planned leader rise").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldLoadResponse", 0, 1, 0.01).name("limb load response").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldCrownLimit", 0, 60, 0.1).name("crown scale limit (m)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "scaffoldPlanBoughs", 0, 10, 1).name("primary boughs / leader buds").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "clearStemFraction", 0, 0.70, 0.01).name("clear stem / height").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "axisPersistence", 0, 1, 0.01).name("branch axis persistence").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "gapColonization", 0, 1, 0.01).name("bud release into crown gaps").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "basitony", 0, 1, 0.01).name("basitony (shrubs)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "roofFlattening", 0, 1, 0.01).name("roof flattening").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "undersideLift", 0, 1, 0.01).name("underside lift").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "trunkLeanDeg", 0, 35, 0.5).name("trunk lean (°)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "elbowRun", 0, 2.5, 0.05).name("elbow run (m)").onChange(() => applyDnaEdit());
        },
      },
      {
        title: "Locus 4 · Pipe model & wood",
        open: false,
        items: (f) => {
          f.add(dnaLab.workingDna, "pipeExponent", 1.92, 2.65, 0.01).name("pipe exponent").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "tipRadiusMm", 2.0, 8.5, 0.1).name("tip radius (mm)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "woodStiffness", 0.03, 1.0, 0.01).name("wood stiffness").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "orderStiffnessDecay", 0.15, 1.0, 0.01).name("order stiff decay").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "reactionWood", 0, 1, 0.01).name("reaction wood").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "rootFlare", 0, 1, 0.01).name("root flare").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "thigmoThickening", 0, 1, 0.01).name("thigmo thickening").onChange(() => applyDnaEdit());
          f.add(dnaLab, "cambiumJoinedForks").name("joined fork saddles").onChange(() => {
            refreshDnaUi();
            regrowDnaSoon();
          });
        },
      },
      {
        title: "Locus 5 · Ontogeny, curtains & look",
        open: false,
        items: (f) => {
          f.add(dnaLab.workingDna, "juvenileApical", 0.08, 0.99, 0.01).name("juvenile apical").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "crownBreakFrac", 0.08, 0.96, 0.01).name("crown break frac").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "lowerLimbAngleDeg", 20, 118, 1).name("lower limb angle (°)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "curtainOrder", 1, 9, 1).name("curtain order").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "curtainLength", 0, 2.0, 0.02).name("curtain length").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "subCrownClumping", 0, 1, 0.01).name("sub-crown clumping").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "shadeTolerance", 0.05, 0.95, 0.01).name("shade tolerance").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "stubRetentionYears", 0, 10, 1).name("stub retention (yr)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "foliageRetentionYears", 1, 7, 1).name("leaf retention (yr)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "foliageDensity", 0.25, 1.8, 0.02).name("foliage density").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "twigForm", [...TWIG_FORMS]).name("twig form").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "sprayHang", 0, 1, 0.01).name("conifer spray hang").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "leafScaleCm", 1.5, 36, 0.5).name("leaf scale (cm)").onChange(() => applyDnaEdit());
          f.add(dnaLab.workingDna, "leafDroop", 0, 1, 0.01).name("leaf droop").onChange(() => applyDnaEdit());
          f.addColor(dnaLab.workingDna, "leafColor").name("leaf color").onChange(() => applyDnaEdit("leafColor"));
          f.addColor(dnaLab.workingDna, "barkColor").name("bark color").onChange(() => applyDnaEdit("barkColor"));
          f.add(dnaLab.workingDna, "barkPale", 0, 1, 0.01).name("bark pale up").onChange(() => applyDnaEdit());
        },
      },
    ];
    for (const def of locusDefs) {
      const f = cambiumDnaGui.addFolder(def.title);
      def.items(f);
      if (!def.open) f.close();
    }
  };
  buildCambiumDnaGui();

  // Build Seasonal growth rule controls in #seasonal-gui
  const buildSeasonalGui = () => {
    const fCohort = seasonalGui.addFolder("Flushes & canopy release");
    fCohort.add(seasonalCfg, "flushes", 0, 40, 1).name("flushes (0: auto)").onChange(applySeasonalEdit);
    fCohort
      .add(seasonalCfg, "siteHistoryPreset", {
        "None (steady site)": "none",
        "Deep wood → Open clearing": "interior-to-open",
        "Deep wood → Wood edge": "interior-to-edge",
        "Open ground → Closed canopy": "open-to-interior",
      } as Record<string, SiteHistoryPreset>)
      .name("site history")
      .onChange(applySeasonalEdit);
    fCohort.add(seasonalCfg, "releaseFlush", 2, 36, 1).name("change at flush").onChange(applySeasonalEdit);

    const fRules = seasonalGui.addFolder("Morphology & pine rules");
    fRules.add(seasonalCfg, "pineBuds", ["auto", "competing", "light-only"]).name("pine buds").onChange(applySeasonalEdit);
    fRules.add(seasonalCfg, "pineFoliage", ["auto", "boughs", "nested"]).name("pine foliage").onChange(applySeasonalEdit);
    fRules
      .add(seasonalCfg, "pendulousShoots", ["auto", "outer-whips", "sunlit", "layered", "reiterated", "overlapping", "arch", "off"])
      .name("pendulous shoots")
      .onChange(applySeasonalEdit);
    fRules.add(seasonalCfg, "birchEdgeBuds", ["auto", "probe-light", "off"]).name("birch edge buds").onChange(applySeasonalEdit);
    fRules.add(seasonalCfg, "whorledConifers").name("whorled conifers").onChange(applySeasonalEdit);
    fRules.add(seasonalCfg, "balanceTaper").name("balance fork taper").onChange(applySeasonalEdit);
    fRules.add(seasonalCfg, "branchClearance").name("branch clearance").onChange(applySeasonalEdit);
    fRules.add(seasonalCfg, "joinedForks").name("joined fork saddles").onChange(applySeasonalEdit);
    fRules.close();
  };
  buildSeasonalGui();

  refreshDnaUi = () => {
    const sp = species[chosen.row];
    if (dnaSpeciesSelect.value !== String(chosen.row)) dnaSpeciesSelect.value = String(chosen.row);
    if (dnaArchetypeSelect.value !== String(dnaLab.archetypeIdx)) dnaArchetypeSelect.value = String(dnaLab.archetypeIdx);
    setSwitch("dna-natural-size", dnaLab.naturalSize);
    setSwitch("dna-ref-render", dnaLab.standaloneRef);
    dnaAgeInput.value = String(dnaLab.sharedAgeStep);
    dnaAgeVal.textContent = dnaLab.sharedAgeStep > 0 ? `${dnaLab.sharedAgeStep} yr` : "Auto";
    dnaPlayBtn.textContent = dnaLab.playing ? "Pause" : "Play";
    dnaWindBiasInput.value = String(dnaLab.windBias);
    dnaWindBiasVal.textContent = dnaLab.windBias > 1e-4 ? dnaLab.windBias.toFixed(2) : "Off";
    dnaObstacleSelect.value = dnaLab.obstacle;
    refreshDnaStageUi();

    const activeStats =
      state.scene === "compare" && compareSet
        ? `${compareSet.cambium.stats.height.toFixed(1)} m / ${compareSet.cambium.stats.skeletonNodes}n`
        : (() => {
            const st = summarizeModelStats(state.growthModel, grownAt.made.grown, grownAt.made.pieces, grownAt.ms, "trio");
            return `${st.height.toFixed(1)} m / ${formatCompactCount(st.skeletonNodes)}n`;
          })();
    const fitBadge = dnaLab.fitNote ? ` · ${dnaLab.fitNote}` : "";
    dnaStatusEl.textContent = dnaLab.customDna
      ? `Custom ${dnaLab.workingDna.name} (${dnaLab.workingDna.phyllotaxis}, ${dnaLab.workingDna.basalStems}st)${fitBadge} · ${activeStats}`
      : `Compiled from ${sp.name} (${dnaLab.workingDna.phyllotaxis}, ${dnaLab.workingDna.basalStems}st)${fitBadge} · ${activeStats}`;
    if (document.activeElement !== cambiumDnaCodeInput) {
      cambiumDnaCodeInput.value = encodeCambiumDna(dnaLab.workingDna);
    }
  };
  refreshDnaUi();

  // ---- Style tab (grouped into 4 folders) ----

  const refreshStyleNote = () => {
    const names: Record<TreeLook, string> = { stylized: "Painted", painterly: "Painterly", sculpted: "Sculpted", real: "Real" };
    el("style-look-note").textContent = `${names[state.look]} look parameters`;
  };
  refreshStyleNote();

  el("reset-style").addEventListener("click", () => {
    Object.assign(style, LOOK_STYLES[state.look]);
    refreshNumbers();
    save();
    said(`Reset style to ${state.look} look defaults.`);
  });

  // ---- Breed (Arboretum DNA Nursery) tab ----

  const breedParentA = el<HTMLSelectElement>("breed-parent-a");
  const breedParentB = el<HTMLSelectElement>("breed-parent-b");
  const breedGenEl = el("breed-gen");
  const breedSelNote = el("breed-sel-note");
  const breedChipsHost = el("breed-chips");
  const breedLocksHost = el("breed-locks");
  const breedMutInput = el<HTMLInputElement>("breed-mut");
  const breedMutVal = el("breed-mut-val");
  const breedDnaInput = el<HTMLInputElement>("breed-dna");

  for (const sp of species) {
    breedParentA.append(Object.assign(document.createElement("option"), { value: sp.name, textContent: sp.name }));
    breedParentB.append(Object.assign(document.createElement("option"), { value: sp.name, textContent: sp.name }));
  }
  breedParentA.value = nurseryParentNames[0];
  breedParentB.value = nurseryParentNames[1];

  const locusLabels: Record<LocusName, string> = {
    architecture: "Architecture",
    crown: "Crown",
    tropism: "Tropism",
    foliageBark: "Foliage & Bark",
    phenologyVigour: "Phenology",
  };
  const lockButtons = LOCUS_NAMES.map((locus) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "plain";
    b.textContent = locusLabels[locus];
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => {
      if (nurseryLockedLoci.has(locus)) nurseryLockedLoci.delete(locus);
      else nurseryLockedLoci.add(locus);
      b.setAttribute("aria-pressed", String(nurseryLockedLoci.has(locus)));
    });
    breedLocksHost.append(b);
    return b;
  });
  void lockButtons;

  const chipButtons: HTMLButtonElement[] = [];
  for (let i = 0; i < 12; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `#${i + 1}`;
    b.addEventListener("click", () => toggleNurseryParent(i));
    breedChipsHost.append(b);
    chipButtons.push(b);
  }

  function refreshBreedUi() {
    breedGenEl.textContent = `Gen ${nurseryCohort.generation}`;
    const selList = [...nurserySelected].sort((a, b) => a - b);
    breedSelNote.textContent = `Selected: ${selList.map((i) => `#${i + 1}`).join(", ")}`;
    chipButtons.forEach((b, i) => {
      const sp = nurseryCohort.species[i];
      b.setAttribute("aria-pressed", String(nurserySelected.has(i)));
      if (sp) b.title = `${sp.name} · ${sp.architecture} · ${sp.height}m · ${sp.leafKind}`;
    });
    breedDnaInput.value = nurseryCohort.dnaCodes[nurseryFocus] ?? nurseryCohort.dnaCodes[0] ?? "";
    refreshNurseryRings();
  }

  function toggleNurseryParent(idx: number) {
    if (idx < 0 || idx >= nurseryCohort.species.length) return;
    nurseryFocus = idx;
    if (nurserySelected.has(idx)) {
      if (nurserySelected.size > 1) nurserySelected.delete(idx);
    } else {
      if (nurserySelected.size >= 4) {
        const first = nurserySelected.values().next().value;
        if (first !== undefined) nurserySelected.delete(first);
      }
      nurserySelected.add(idx);
    }
    refreshBreedUi();
  }

  breedMutInput.addEventListener("input", () => {
    nurseryMutRate = Number(breedMutInput.value) / 100;
    breedMutVal.textContent = `${breedMutInput.value}%`;
  });

  const openNurseryScene = async () => {
    if (state.scene !== "nursery") {
      state.scene = "nursery";
      setFog();
      const v = viewFor("nursery", defaultEye("nursery"));
      lookFrom(v.at, v.look);
      refreshScene();
    }
    refreshBreedUi();
    await regrow();
  };

  el("breed-seed").addEventListener("click", () => {
    nurserySeedCounter++;
    nurseryParentNames[0] = breedParentA.value;
    nurseryParentNames[1] = breedParentB.value;
    nurseryCohort = seedInitialCohort(nurseryParentNames[0], nurseryParentNames[1]);
    nurserySelected.clear();
    nurserySelected.add(0);
    nurserySelected.add(1);
    nurseryFocus = 0;
    void openNurseryScene();
    said(`Seeded Nursery cross: ${nurseryParentNames[0]} × ${nurseryParentNames[1]}`);
  });

  el("breed-next").addEventListener("click", () => {
    nurserySeedCounter++;
    const sel = [...nurserySelected].sort((a, b) => a - b).map((i) => nurseryCohort.genomes[i]).filter(Boolean);
    const parents = sel.length > 0 ? sel : [nurseryCohort.genomes[0], nurseryCohort.genomes[1]].filter(Boolean);
    nurseryCohort = breedCohort(parents, {
      count: 12,
      mutationRate: nurseryMutRate,
      mutationStrength: Math.min(0.4, nurseryMutRate * 0.72 + 0.04),
      lockedLoci: [...nurseryLockedLoci],
      keepElites: 1,
      seed: nurserySeedCounter * 1009,
    });
    nurserySelected.clear();
    nurserySelected.add(0);
    nurserySelected.add(1);
    nurseryFocus = 0;
    void openNurseryScene();
    said(`Bred Gen ${nurseryCohort.generation} from ${parents.length} selected parent(s).`);
  });

  el("breed-load-dna").addEventListener("click", () => {
    try {
      const g = decodeDna(breedDnaInput.value);
      nurseryCohort = breedCohort([g], { count: 12, mutationRate: nurseryMutRate, keepElites: 1, seed: ++nurserySeedCounter * 577 });
      nurserySelected.clear();
      nurserySelected.add(0);
      nurseryFocus = 0;
      void openNurseryScene();
      said(`Loaded DNA cultivar into Nursery #1.`);
    } catch (err) {
      said(`Invalid DNA: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  el("breed-copy-dna").addEventListener("click", () => {
    const code = nurseryCohort.dnaCodes[nurseryFocus] ?? breedDnaInput.value;
    void navigator.clipboard?.writeText(code);
    said(`Copied ${code}`);
  });

  el("breed-copy-json").addEventListener("click", () => {
    const sp = nurseryCohort.species[nurseryFocus] ?? nurseryCohort.species[0];
    void navigator.clipboard?.writeText(JSON.stringify(sp, null, 2));
    said(`Copied ${sp.name} TreeSpecies JSON.`);
  });

  refreshBreedUi();
  if (state.scene === "nursery") switchTab("breed");

  const STYLE_NAMES: Record<keyof TreeStyle, string> = {
    steps: "flat bands",
    bands: "band count",
    round: "clumps lit round",
    jitter: "dab to dab",
    dabScale: "dab size",
    through: "sun through",
    throughPower: "through focus",
    throughWarp: "through leaf warp",
    throughVary: "through leaf vary",
    moss: "moss on wood",
    lichen: "bark lichens",
    wrap: "light wrap",
    strokes: "brush strokes",
    selfShade: "self shading",
    fullLight: "full sun from",
    bark: "bark furrows",
    faceEye: "cards face eye",
    lobe: "lit as lobes",
    bulge: "dab bulge",
    warm: "light warm",
    cool: "shade cool",
    chroma: "colour chroma",
    rim: "backlit rim",
    sprigs: "sprigs (sculpted)",
    bright: "sunlit brightness",
    leafSize: "longest leaf (m)",
    structure: "3D crown light",
    density: "canopy opacity",
    bloom: "in flower",
  };
  const STYLE_GROUPS: [string, boolean, (keyof TreeStyle)[]][] = [
    ["Shading & crown light", true, ["structure", "density", "selfShade", "fullLight", "wrap", "bright", "steps", "bands"]],
    ["Form, lobes & cards", true, ["round", "lobe", "bulge", "dabScale", "leafSize", "faceEye", "sprigs", "strokes", "jitter"]],
    ["Sun through & rim", false, ["through", "throughPower", "throughWarp", "throughVary", "rim", "warm", "cool", "chroma"]],
    ["Bark, moss & bloom", false, ["bark", "moss", "lichen", "bloom"]],
  ];
  for (const [title, open, keys] of STYLE_GROUPS) {
    const f = styleGui.addFolder(title);
    for (const k of keys) {
      const r = STYLE_RANGES[k];
      f.add(style, k, r.min, r.max, r.step).name(STYLE_NAMES[k]).onChange(save);
    }
    if (!open) f.close();
  }

  // ---- Curated Feature Showcases ----

  const findRow = (name: string) => {
    const i = species.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    return i >= 0 ? i : 0;
  };
  interface ShowcaseDef {
    id: string;
    label: string;
    tab?: StudioTab;
    apply: () => Promise<void>;
  }
  const SHOWCASES: ShowcaseDef[] = [
    {
      id: "grove-painterly",
      label: "Parkland grove (painterly)",
      tab: "world",
      async apply() {
        state.scene = "grove";
        state.fill = false;
        state.look = "painterly";
        state.standMode = "auto";
        state.prune = "species";
        state.aerial = false;
        Object.assign(style, LOOK_STYLES.painterly);
        Object.assign(detail, { ...DEFAULT_DETAIL, farMode: "hybrid", occlusion: "canopy" });
        scansCfg.enabled = true;
        light.hour = 9;
        light.windSpeed = 4;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        lookFrom([0, 2.2, 22], [0, 7.5, -60]);
        await regrow();
      },
    },
    {
      id: "real-bark-scans",
      label: "Photographed bark & leaves (scans + seam-breaking)",
      tab: "tech",
      async apply() {
        chosen.row = findRow("Oak");
        state.scene = "one";
        state.fill = false;
        state.look = "real";
        state.standMode = "auto";
        state.aerial = false;
        Object.assign(style, LOOK_STYLES.real);
        detail.stochasticBark = true;
        scansCfg.enabled = true;
        light.hour = 9.5;
        light.windSpeed = 2;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        rebuildSpecies();
        lookFrom([0, 3.6, 12.5], [0, 5.2, 0]);
        await regrow();
      },
    },
    {
      id: "ages-stages",
      label: "Life stages: sapling to mature",
      tab: "world",
      async apply() {
        chosen.row = findRow("Oak");
        state.scene = "ages";
        state.fill = false;
        state.look = "real";
        state.standMode = "auto";
        state.aerial = false;
        Object.assign(style, LOOK_STYLES.real);
        scansCfg.enabled = true;
        light.hour = 9.5;
        light.windSpeed = 2;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        rebuildSpecies();
        const v = viewFor("ages", "standing");
        lookFrom(v.at, v.look);
        await regrow();
      },
    },
    {
      id: "woodland-edge",
      label: "Woodland edge self-pruning",
      tab: "world",
      async apply() {
        state.scene = "woodland";
        state.fill = false;
        state.look = "painterly";
        state.standMode = "auto";
        state.aerial = false;
        Object.assign(style, LOOK_STYLES.painterly);
        Object.assign(detail, { ...DEFAULT_DETAIL, occlusion: "canopy" });
        light.hour = 10;
        light.windSpeed = 4;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        lookFrom([-24, 3.2, 84], [0, 8, -12]);
        await regrow();
      },
    },
    {
      id: "course-splat",
      label: "30k trees: atomicMax visibility splatting",
      tab: "tech",
      async apply() {
        state.scene = "course";
        state.fill = false;
        state.look = "painterly";
        state.standMode = "auto";
        state.aerial = true;
        Object.assign(style, LOOK_STYLES.painterly);
        Object.assign(detail, { ...DEFAULT_DETAIL, farMode: "splat", farPx: 92, impostorPx: 45, occlusion: "canopy" });
        light.hour = 16;
        light.windSpeed = 4;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        lookFrom([-60, 34, 275], [0, 8, -140]);
        await regrow();
      },
    },
    {
      id: "course-hybrid",
      label: "30k trees: octahedral impostors & hybrid LOD",
      tab: "tech",
      async apply() {
        state.scene = "course";
        state.fill = false;
        state.look = "real";
        state.standMode = "auto";
        state.aerial = true;
        Object.assign(style, LOOK_STYLES.real);
        Object.assign(detail, { ...DEFAULT_DETAIL, farMode: "hybrid", farPx: 70, impostorPx: 42, occlusion: "canopy" });
        scansCfg.enabled = true;
        light.hour = 9;
        light.windSpeed = 4;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        lookFrom([-60, 32, 270], [0, 8, -130]);
        await regrow();
      },
    },
    {
      id: "hills-scatter-hiz",
      label: "Mountain GPU biome scatter + terrain Hi-Z",
      tab: "tech",
      async apply() {
        state.scene = "hills";
        state.fill = false;
        state.look = "real";
        state.standMode = "auto";
        state.aerial = true;
        scatterCfg.engine = "gpu";
        Object.assign(style, LOOK_STYLES.real);
        Object.assign(detail, { ...DEFAULT_DETAIL, farMode: "hybrid", occlusion: "depth" });
        light.hour = 16.5;
        light.windSpeed = 4;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        const v = viewFor("hills", "standing");
        lookFrom(v.at, v.look);
        await regrow();
      },
    },
    {
      id: "gorse-bloom",
      label: "Spring gorse in flower (day 110)",
      tab: "world",
      async apply() {
        chosen.row = findRow("Gorse");
        state.scene = "one";
        state.fill = false;
        state.look = "real";
        state.standMode = "auto";
        state.aerial = false;
        Object.assign(style, LOOK_STYLES.real);
        scansCfg.enabled = true;
        light.hour = 10.5;
        light.windSpeed = 3;
        light.day = 110;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        rebuildSpecies();
        lookFrom([0, 1.5, 4.4], [0, 0.9, 0]);
        await regrow();
      },
    },
    {
      id: "palms-california",
      label: "California palms & pruning",
      tab: "species",
      async apply() {
        chosen.row = findRow("Canary Island date palm");
        state.scene = "specimen";
        state.fill = true;
        state.look = "real";
        state.prune = "natural";
        state.standMode = "auto";
        state.aerial = true;
        Object.assign(style, LOOK_STYLES.real);
        scansCfg.enabled = true;
        light.hour = 16.5;
        light.windSpeed = 4;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        rebuildSpecies();
        lookFrom([0, 4.5, 38], [0, 8, 0]);
        await regrow();
      },
    },
    {
      id: "nursery-breed",
      label: "Arboretum DNA Nursery (Breed)",
      tab: "breed",
      async apply() {
        state.scene = "nursery";
        state.look = "real";
        state.standMode = "auto";
        state.aerial = false;
        Object.assign(style, LOOK_STYLES.real);
        scansCfg.enabled = true;
        light.hour = 9.5;
        light.windSpeed = 3;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        const v = viewFor("nursery", "standing");
        lookFrom(v.at, v.look);
        refreshBreedUi();
        await regrow();
      },
    },
    {
      id: "growth-compare",
      label: "Growth algorithms: Classic vs Seasonal vs Cambium",
      tab: "compare",
      async apply() {
        chosen.row = findRow("Oak");
        state.scene = "compare";
        state.look = "real";
        state.standMode = "auto";
        state.aerial = false;
        compareCfg.layout = "trio";
        compareCfg.seed = 0;
        compareCfg.gapScale = 1;
        compareCfg.visible = { classic: true, seasonal: true, cambium: true };
        Object.assign(style, LOOK_STYLES.real);
        scansCfg.enabled = true;
        light.hour = 9.5;
        light.windSpeed = 3;
        light.day = 0;
        Object.assign(show, { near: true, mid: true, far: true, wood: true, leaves: true });
        setFog();
        syncAir();
        rebuildSpecies();
        const v = viewFor("compare", "standing");
        lookFrom(v.at, v.look);
        await regrow();
      },
    },
  ];

  const showcaseSelect = el<HTMLSelectElement>("showcase");
  showcaseSelect.append(
    Object.assign(document.createElement("option"), { value: "", textContent: "Showcases…" }),
    ...SHOWCASES.map((s) => Object.assign(document.createElement("option"), { value: s.id, textContent: s.label })),
  );

  const syncAllControls = () => {
    refreshScene();
    refreshLook();
    refreshEye();
    refreshStandMode();
    refreshPrune();
    refreshHour();
    refreshSeason();
    refreshWind();
    refreshScatterEngine();
    refreshFarMode();
    updateFarDesc();
    refreshOccMode();
    refreshAirToggle();
    refreshScanToggles();
    refreshNaked();
    refreshFill();
    refreshStyleNote();
    refreshNumbers();
    refreshRail();
    refreshDistanceUi();
    refreshInputModeUi();
    refreshCompareUi();
    refreshDnaUi();
  };

  const applyShowcase = async (id: string): Promise<boolean> => {
    const sc = SHOWCASES.find((s) => s.id === id);
    if (!sc) return false;
    state.showcase = id;
    showcaseSelect.value = id;
    await sc.apply();
    if (sc.tab) switchTab(sc.tab);
    syncAllControls();
    save();
    said(`Showcase: ${sc.label}`);
    return true;
  };
  showcaseSelect.addEventListener("change", () => {
    if (showcaseSelect.value) void applyShowcase(showcaseSelect.value);
  });

  if (query.get("showcase")) {
    await applyShowcase(query.get("showcase")!);
  } else if (state.scene === "compare") {
    switchTab("compare");
  } else {
    const tabAsked = query.get("tab") as StudioTab | null;
    if (tabAsked && ["world", "compare", "dna", "tech", "species", "style", "breed"].includes(tabAsked)) {
      switchTab(tabAsked);
    }
  }

  // ---- Share link ----

  el("copy-view").addEventListener("click", () => {
    const q = new URLSearchParams();
    q.set("scene", state.scene);
    if (state.scene === "compare" && compareCfg.layout !== "trio") q.set("compareLayout", compareCfg.layout);
    if (state.scene === "compare" || requestedFoliage) q.set("foliage", foliageMode());
    if (bakedPineOverride !== null) q.set("bakedPine", bakedPineOverride ? "1" : "0");
    if (state.growthModel !== "classic") q.set("growth", state.growthModel);
    if (variants.seed || query.has("seed")) q.set("seed", String(variants.seed ?? 0));
    if (query.has("fresh")) q.set("fresh", "1");
    if (state.look !== "stylized") q.set("look", state.look);
    if (state.prune !== "species") q.set("prune", state.prune);
    if (state.standMode !== "auto") q.set("stand", state.standMode);
    if (!show.leaves) q.set("leaves", "0");
    if (!scansCfg.enabled) q.set("scans", "0");
    q.set("species", String(chosen.row));
    if (state.fill) q.set("fill", "1");
    q.set("hour", String(light.hour));
    q.set("wind", String(light.windSpeed));
    if (light.day > 0) q.set("day", String(light.day));
    if (detail.farMode !== DEFAULT_DETAIL.farMode) q.set("far", detail.farMode);
    if (detail.occlusion !== DEFAULT_DETAIL.occlusion) q.set("occlusion", detail.occlusion);
    if (!detail.stochasticBark) q.set("barkTile", "0");
    if (state.aerial) q.set("air", "1");
    if (scatterCfg.engine !== "cpu") q.set("scatter", scatterCfg.engine);
    q.set("at", [...camera.position.toArray(), ...controls.target.toArray()].map((n) => Number(n.toFixed(2))).join(","));
    history.replaceState(null, "", `${location.pathname}?${q.toString()}`);
    navigator.clipboard.writeText(location.href).then(
      () => said("Shareable view link updated and copied to clipboard."),
      () => said("Shareable view link updated in the address bar."),
    );
  });

  // ---- Presets dialog ----

  const load = async (value: unknown): Promise<string | null> => {
    const p = readPreset(value);
    if (typeof p === "string") return p;
    applyPreset(p);
    if (p.look) state.look = p.look;
    if (p.aerial !== undefined) state.aerial = p.aerial;
    syncAir();
    chosen.row = Math.min(chosen.row, species.length - 1);
    builtRow = -1;
    rebuildSpecies();
    syncAllControls();
    save();
    await regrow();
    return null;
  };
  const box = el<HTMLDialogElement>("preset");
  const text = el<HTMLTextAreaElement>("preset-text");
  const note = el("preset-note");
  el("open-preset").addEventListener("click", () => {
    text.value = JSON.stringify(preset(), null, 2);
    note.textContent = "";
    box.showModal();
  });
  el("preset-close").addEventListener("click", () => box.close());
  el("preset-copy").addEventListener("click", () => {
    navigator.clipboard.writeText(text.value).then(() => (note.textContent = "Copied."), () => (note.textContent = "Could not copy: select the text instead."));
  });
  el("preset-reset").addEventListener("click", async () => {
    const bad = await load({
      version: 1,
      look: state.look,
      species: ALL_SPECIES.map((s) => cloneSpecies(s)),
      style: LOOK_STYLES[state.look],
      detail: DEFAULT_DETAIL,
      variants: DEFAULT_VARIANT_OPTIONS,
      aerial: false,
      atmosphere: DEFAULT_ATMOSPHERE,
      impostors: { grid: 8, cell: 32 },
    });
    text.value = JSON.stringify(preset(), null, 2);
    note.textContent = bad ? `Not reset: ${bad}.` : "Restored to package defaults.";
  });
  el("preset-load").addEventListener("click", async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.value);
    } catch {
      note.textContent = "That is not JSON.";
      return;
    }
    const bad = await load(parsed);
    note.textContent = bad ? `Not loaded: ${bad}.` : "Loaded.";
  });

  // ---- Render loop & telemetry ----

  const sceneLabel = () => {
    const base = SCENES.find(([, name]) => name === state.scene)![0];
    const parts = [base];
    if (state.fill && state.scene !== "one") parts.push(`all ${species[chosen.row].name}`);
    if (state.standMode !== "auto" && (state.scene === "one" || state.scene === "specimen")) parts.push(`${state.standMode} stand`);
    return parts.join(", ");
  };

  const projVec = new THREE.Vector3();
  const updateComparePlinths = () => {
    const showHost =
      state.scene === "compare" &&
      compareCfg.plinths &&
      compareSet !== null &&
      !document.body.classList.contains("bare");
    comparePlinthsHost.hidden = !showHost;
    if (!showHost || !compareSet) return;
    const drawerOpen = !document.body.classList.contains("studio-closed") && innerWidth > 900;
    const maxScreenX = drawerOpen ? innerWidth - 375 : innerWidth - 16;
    for (const model of TREE_GROWTH_MODELS) {
      const p = comparePlinthBtns.get(model);
      if (!p) continue;
      if (compareCfg.layout === "stack" && !compareCfg.visible[model]) {
        p.btn.hidden = true;
        continue;
      }
      const entry = compareSet[model];
      projVec.set(entry.anchor.x, 0, entry.anchor.z).project(camera);
      if (projVec.z < -1 || projVec.z > 1) {
        p.btn.hidden = true;
        continue;
      }
      const px = (projVec.x * 0.5 + 0.5) * innerWidth;
      const py = (-projVec.y * 0.5 + 0.5) * innerHeight;
      if (px < 16 || px > maxScreenX || py < 56 || py > innerHeight - 36) {
        p.btn.hidden = true;
        continue;
      }
      p.btn.hidden = false;
      p.btn.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, 6px)`;
    }
  };

  function readout() {
    farTelemetry.textContent =
      drawn[2] > 0
        ? `Far tier active: ${drawn[2].toLocaleString("en")} trees drawn via ${detail.farMode}`
        : `Far tier: 0 trees in view — press 4 (Far) or zoom out`;
    refreshDistanceUi();
    if (growing) {
      hud.textContent = "Growing…";
      return;
    }
    if (performance.now() < saidUntil) return;
    const eye = camera.position.y;
    const tags = [`far:${detail.farMode}`, `hiz:${detail.occlusion}`];
    if (state.aerial) tags.push("air");
    if (!scansCfg.enabled) tags.push("no-scans");
    if (state.scene === "compare" && compareSet) {
      const visNames = visibleCompareEntries().map((e) => COMPARE_MODEL_META[e.model].short).join("+");
      hud.textContent = `Compare (${species[chosen.row].name}, ${compareCfg.layout}) [${visNames}] · ${grownAt.ms.toFixed(0)} ms CPU · near ${drawn[0]}, mid ${drawn[1]}, far ${drawn[2]} · ${fps.toFixed(0)} fps · eye ${eye.toFixed(eye < 10 ? 1 : 0)} m`;
      return;
    }
    hud.textContent = `${sceneLabel()} · ${grownAt.count.toLocaleString("en")} trees · ${trees.plan.variants.length} variants (${grownAt.ms.toFixed(0)} ms) · near ${drawn[0]}, mid ${drawn[1]}, far ${drawn[2]} [${tags.join(" · ")}] · ${fps.toFixed(0)} fps · eye ${eye.toFixed(eye < 10 ? 1 : 0)} m`;
  }

  const clock = new THREE.Timer();
  const sunNow = new THREE.Vector3();
  const frame = () => {
    clock.update();
    const dt = Math.min(0.05, Math.max(1 / 240, clock.getDelta()));
    if (!measuring && !measuringCompare) updateCameraMotion(dt);
    sunNow.copy(sunAt(light.hour));
    if (state.aerial) atmosphere.update(sunNow);
    tintsFor(sunNow, uSunTint.value, uShadeTint.value);
    uSun.value.copy(sunNow);

    const loopTrees = activeTreesList();
    const heading = THREE.MathUtils.degToRad(light.windHeading);
    const wx = Math.cos(heading);
    const wz = Math.sin(heading);
    const dayVal = light.day > 0 ? light.day : null;
    const detUse = show.leaves ? detail : { ...detail, nearPx: 1, farPx: 0.5 };
    for (const t of loopTrees) {
      t.environment.sun.copy(sunNow);
      t.environment.sunTint.copy(uSunTint.value);
      t.environment.shadeTint.copy(uShadeTint.value);
      t.environment.wind.set(wx, wz, light.windSpeed);
      t.environment.day = dayVal;
      Object.assign(t.style, style);
      Object.assign(t.detail, detUse);
      Object.assign(t.show, show);
    }

    const shadeKey =
      state.scene === "compare" && compareSet
        ? `${grownAt.ms}|${visibleCompareEntries().map((e) => e.model).join(",")}`
        : trees;
    if (
      shadeFor.key !== shadeKey ||
      shadeFor.hour !== light.hour ||
      shadeFor.structure !== style.structure ||
      shadeFor.density !== style.density ||
      shadeFor.leaves !== show.leaves ||
      shadeFor.aerial !== state.aerial
    ) {
      if (shadeFor.key !== shadeKey || shadeFor.aerial !== state.aerial) {
        (ground.material as THREE.Material).dispose();
        ground.material = groundFor(loopTrees, state.aerial ? atmosphere.air : undefined);
      }
      const side =
        state.scene === "compare" && comparePlan
          ? Math.max(120, Math.ceil(Math.max(comparePlan.bounds.spanX, comparePlan.bounds.spanZ) * 2.4))
          : state.scene === "course"
            ? 2600
            : state.scene === "hills"
              ? scatterCfg.side + 100
              : state.scene === "grove" || state.scene === "woodland"
                ? 400
                : 200;
      const cell = state.scene === "course" ? 1.0 : state.scene === "hills" ? 0.5 : 0.35;
      for (const t of loopTrees) {
        const prevDensity = t.style.density;
        if (!show.leaves) t.style.density = prevDensity * 0.18;
        t.bakeShade({ x0: -side / 2, z0: -side / 2, width: side, depth: side, cell });
        t.style.density = prevDensity;
      }
      shadeFor = { key: shadeKey, hour: light.hour, structure: style.structure, density: style.density, leaves: show.leaves, aerial: state.aerial };
    }

    if (detail.occlusion === "depth" && show.leaves) {
      depthGround.geometry = ground.geometry;
      const rt = ensureDepthRt();
      const prevTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(depthScene, camera);
      renderer.setRenderTarget(prevTarget);
      for (const t of loopTrees) t.setDepthTexture(rt.depthTexture);
    } else {
      for (const t of loopTrees) t.setDepthTexture(null);
    }

    const elapsed = clock.getElapsed();
    if (limbImpulse) {
      const ageS = (performance.now() - limbImpulse.startedAt) / 1000;
      if (ageS < 1.35) {
        const env =
          Math.sin(Math.min(1, ageS / 0.16) * Math.PI * 0.5) *
          Math.exp(-Math.max(0, ageS - 0.16) * 3.0);
        const fNow: WindForce = { ...limbImpulse.force, strength: limbImpulse.force.strength * env };
        for (const t of loopTrees) t.setForces([fNow]);
      } else {
        limbImpulse = null;
        hadLimbImpulse = false;
        for (const t of loopTrees) t.setForces([]);
      }
    } else if (hadLimbImpulse) {
      hadLimbImpulse = false;
      for (const t of loopTrees) t.setForces([]);
    }
    for (const t of loopTrees) t.update(renderer, camera, elapsed);
    if (standaloneRefHandle) {
      standaloneRefHandle.setBare(!show.leaves);
      standaloneRefHandle.update(elapsed, sunNow, uSunTint.value, uShadeTint.value, new THREE.Vector3(wx, wz, light.windSpeed));
    }
    if (boneOverlay && state.bones) {
      const primaryTree = loopTrees[0] ?? trees;
      const stepDt = Number.isFinite(prevBoneElapsed) ? Math.max(0, Math.min(0.05, elapsed - prevBoneElapsed)) : 0;
      prevBoneElapsed = elapsed;
      boneOverlay.update({
        dt: stepDt,
        windX: primaryTree.environment.wind.x,
        windZ: primaryTree.environment.wind.y,
        windSpeed: primaryTree.environment.wind.z,
        gustPhase: primaryTree.windPhase,
        leafDay: leafDayOf(primaryTree.environment),
        species,
      });
    }
    renderer.render(scene, camera);
    updateComparePlinths();
    frames++;
    const now = performance.now();
    if (now - fpsSince > 1000) {
      fps = (frames * 1000) / (now - fpsSince);
      frames = 0;
      fpsSince = now;
      if (!counting) {
        counting = true;
        const tokenSnapshot = grownAt;
        const countTargets = [...loopTrees];
        Promise.all(countTargets.map((t) => t.countDrawn(renderer)))
          .then((list) => {
            if (tokenSnapshot === grownAt) {
              const sum = [0, 0, 0];
              for (const d of list) {
                sum[0] += d[0] ?? 0;
                sum[1] += d[1] ?? 0;
                sum[2] += d[2] ?? 0;
              }
              drawn = sum;
            }
          })
          .catch(() => undefined)
          .finally(() => (counting = false));
      }
      readout();
    }
  };
  renderer.setAnimationLoop(frame);
  refreshEnvelope();
  readout();

  // ---- Benchmark modal ----

  const FIXED_VIEWS: Partial<Record<SceneName, [string, number[], number[]][]>> = {
    course: [
      ["Over the course, 30 m up", [-60, 30, 260], [0, 10, 0]],
      ["On a fairway, standing", [180, 1.7, 0], [180, 6, -200]],
      ["Under the trees", [40, 1.7, 40], [80, 6, 60]],
      ["High, the whole course", [0, 400, 1400], [0, 0, 0]],
    ],
    grove: [
      ["In the clearing", [0, 6, 30], [0, 8, -60]],
      ["From outside", [0, 20, 260], [0, 8, 0]],
    ],
    specimen: [["The row", [0, 6, 120], [0, 9, 0]]],
    woodland: [
      ["From the fairway, 100 m", [0, 1.6, 100], [0, 9, 0]],
      ["From the fairway, 60 m", [-30, 1.6, 60], [-10, 7, -10]],
      ["Inside the wood", [10, 1.6, -60], [10, 5, 40]],
    ],
    hills: [
      ["Ridge vista", [0, hillHeight(0, 38) + 1.7, 38], [0, hillHeight(0, -58) + 10, -140]],
      ["High overlook", [-90, 65, 340], [0, 10, 0]],
    ],
  };
  const viewsToMeasure = (): [string, number[], number[]][] =>
    FIXED_VIEWS[state.scene] ??
    EYES.map(([label, eye]) => {
      const v = viewFor(state.scene, eye);
      return [label, v.at, v.look];
    });
  let measuring = false;
  const measure = async (): Promise<string> => {
    if (measuring) return "Already measuring.";
    measuring = true;
    renderer.setAnimationLoop(null);
    const was = { at: camera.position.toArray(), look: controls.target.toArray() };
    const rows: string[] = [];
    try {
      for (const [name, eye, at] of viewsToMeasure()) {
        lookFrom(eye, at);
        for (let i = 0; i < 10; i++) frame();
        await renderer.resolveTimestampsAsync("compute");
        await renderer.resolveTimestampsAsync("render");
        let compute = 0;
        let draw = 0;
        const count = 30;
        for (let i = 0; i < count; i++) {
          frame();
          compute += Number(await renderer.resolveTimestampsAsync("compute")) || 0;
          draw += Number(await renderer.resolveTimestampsAsync("render")) || 0;
        }
        const d = await trees.countDrawn(renderer);
        rows.push(`${name.padEnd(28)} ${(compute / count).toFixed(2).padStart(6)} ms ${(draw / count).toFixed(2).padStart(6)} ms   near ${d[0]} mid ${d[1]} far ${d[2]}`);
      }
    } finally {
      lookFrom(was.at, was.look);
      renderer.setAnimationLoop(frame);
      measuring = false;
    }
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const active = `far:${detail.farMode}, hiz:${detail.occlusion}, air:${state.aerial ? "on" : "off"}`;
    return [`${size.x} x ${size.y}, ${sceneLabel()}, ${grownAt.count} trees, ${trees.plan.variants.length} variants (${active})`, "view                         compute     draw", ...rows].join("\n");
  };
  const benchBox = el<HTMLDialogElement>("bench");
  el("open-bench").addEventListener("click", async () => {
    el("bench-text").textContent = "Measuring…";
    el("bench-note").textContent = "";
    benchBox.showModal();
    el("bench-text").textContent = await measure();
  });
  el("bench-close").addEventListener("click", () => benchBox.close());
  el("bench-copy").addEventListener("click", () => {
    navigator.clipboard.writeText(el("bench-text").textContent ?? "").then(() => (el("bench-note").textContent = "Copied."), () => (el("bench-note").textContent = "Could not copy: select the text instead."));
  });

  const saveView = async (at: number[], look: number[], name: string): Promise<string> => {
    await trees.ready;
    lookFrom(at, look);
    for (let i = 0; i < 6; i++) frame();
    await new Promise((done) => setTimeout(done, 300));
    frame();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob) throw new Error("the canvas gave no picture");
    const r = await fetch(`/__gallery/save?name=${encodeURIComponent(name)}`, { method: "POST", body: blob });
    const text = await r.text();
    if (!r.ok) throw new Error(text);
    return text;
  };

  interface McpPayload {
    preset?: unknown;
    upsertSpecies?: TreeSpecies[];
    scanLooks?: Record<string, Partial<ScanLook>>;
    selectSpecies?: string;
    scene?: SceneName;
    look?: TreeLook;
    growthModel?: TreeGrowthModel;
    bare?: boolean;
    hour?: number;
    windSpeed?: number;
    day?: number;
    aerial?: boolean;
    atmosphere?: Partial<AtmosphereOptions>;
    farMode?: FarMode;
    distance?: DistanceStop;
    studioView?: "tee" | "60m" | "under" | "foot" | "trunk" | "ages";
    nurseryDnaCodes?: string[];
  }

  const frameStudioView = (viewKey: "tee" | "60m" | "under" | "foot" | "trunk" | "ages") => {
    const sp = species[chosen.row];
    const seed = variants.seed ?? 0;
    const forkY = forkHeight(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, formOf(sp, seed));
    const viewName: ViewName =
      viewKey === "tee"
        ? "tee25"
        : viewKey === "60m"
          ? "fairway60"
          : viewKey === "under"
            ? "up"
            : viewKey;
    const standings =
      viewKey === "ages"
        ? agesRow(sp, chosen.row).map((t) => ({
            x: t.x,
            z: t.z,
            height: t.height ?? sp.height,
            crownRadius: t.crownRadius ?? sp.crownRadius,
            crownBase: t.crownBase ?? sp.crownBase,
            trunkRadius: t.trunkRadius ?? sp.trunkRadius,
          }))
        : [{ x: 0, z: 0, height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }];
    const shot = shotFor({
      view: viewName,
      trees: standings,
      forkY,
      aspect: aspectOf(viewName, camera.aspect),
      cellLines: Math.max(200, innerHeight),
    });
    camera.fov = shot.fov;
    camera.updateProjectionMatrix();
    lookFrom(shot.eye, shot.target);
  };

  const applyMcpPayload = async (payload: McpPayload): Promise<void> => {
    if (payload.preset !== undefined) {
      const p = readPreset(payload.preset);
      if (typeof p === "string") throw new Error(p);
      applyPreset(p);
    }
    if (Array.isArray(payload.upsertSpecies)) {
      for (const raw of payload.upsertSpecies) {
        const sp = cloneSpecies(raw);
        const idx = species.findIndex((s) => s.name.toLowerCase() === sp.name.toLowerCase());
        if (idx >= 0) species[idx] = sp;
        else species.push(sp);
      }
    }
    if (payload.scanLooks && typeof payload.scanLooks === "object") {
      for (const [k, lk] of Object.entries(payload.scanLooks)) {
        scanLooks[k] = structuredClone(lk);
      }
    }
    if (typeof payload.selectSpecies === "string") {
      const target = payload.selectSpecies.toLowerCase();
      const idx = species.findIndex((s) => s.name.toLowerCase() === target);
      if (idx >= 0) chosen.row = idx;
    }
    if (payload.look && TREE_LOOKS.includes(payload.look)) {
      state.look = payload.look;
      Object.assign(style, LOOK_STYLES[payload.look]);
      if (payload.look === "real") scansCfg.enabled = true;
    }
    if (payload.growthModel === "classic" || payload.growthModel === "seasonal" || payload.growthModel === "cambium") {
      state.growthModel = payload.growthModel;
      state.bakedPine = bakedPineOverride ?? (payload.growthModel === "seasonal" || payload.growthModel === "cambium");
      refreshGrowthModel();
      syncGalleryLink();
      const url = new URL(location.href);
      if (state.growthModel !== "classic") url.searchParams.set("growth", state.growthModel);
      else url.searchParams.delete("growth");
      history.replaceState(null, "", url);
    }
    if (Array.isArray(payload.nurseryDnaCodes) && payload.nurseryDnaCodes.length > 0) {
      const decoded = payload.nurseryDnaCodes.slice(0, 12).map((code) => decodeDna(code));
      nurseryCohort = {
        genomes: decoded,
        species: decoded.map((_, idx) =>
          payload.upsertSpecies?.[idx] ? cloneSpecies(payload.upsertSpecies[idx]) : nurseryCohort.species[idx] ?? species[0],
        ),
        scanLooks: { ...(payload.scanLooks ?? {}) },
        dnaCodes: [...payload.nurseryDnaCodes.slice(0, 12)],
        generation: decoded[0]?.generation ?? nurseryCohort.generation + 1,
      };
      for (let idx = 0; idx < nurseryCohort.species.length; idx++) {
        nurseryCohort.scanLooks[nurseryCohort.species[idx].name] = genomeToScanLook(decoded[idx]);
      }
      refreshBreedUi();
    }
    if (payload.scene && SCENES.some(([, n]) => n === payload.scene)) {
      state.scene = payload.scene;
      setFog();
    } else if (payload.studioView) {
      state.scene = payload.studioView === "ages" ? "ages" : "one";
      setFog();
    }
    if (typeof payload.bare === "boolean") show.leaves = !payload.bare;
    if (typeof payload.hour === "number" && Number.isFinite(payload.hour)) light.hour = THREE.MathUtils.clamp(payload.hour, 4, 20);
    if (typeof payload.windSpeed === "number" && Number.isFinite(payload.windSpeed)) light.windSpeed = THREE.MathUtils.clamp(payload.windSpeed, 0, 20);
    if (typeof payload.day === "number" && Number.isFinite(payload.day)) light.day = THREE.MathUtils.clamp(payload.day, 0, 366);
    if (typeof payload.aerial === "boolean") {
      state.aerial = payload.aerial;
      syncAir();
    }
    if (payload.atmosphere) Object.assign(atmosphere.options, payload.atmosphere);
    if (payload.farMode && FAR_MODES.includes(payload.farMode)) detail.farMode = payload.farMode;
    builtRow = -1;
    rebuildSpecies();
    syncAllControls();
    save();
    await regrow();
    if (payload.studioView) frameStudioView(payload.studioView);
    else if (payload.distance) setDistance(payload.distance, false);
    else if (payload.scene || payload.selectSpecies) {
      const v = viewFor(state.scene, defaultEye(state.scene));
      lookFrom(v.at, v.look);
    }
    refreshEye();
    refreshDistanceUi();
    said(`Botanical Studio MCP: synced ${species[chosen.row].name}.`);
  };

  const captureMcpViews = async (req: {
    id?: string;
    views?: string[];
    maxPx?: number;
    payload?: McpPayload;
  }): Promise<{ ok: boolean; shots?: { view: string; width: number; height: number; data: string }[]; error?: string }> => {
    try {
      if (req.payload) await applyMcpPayload(req.payload);
      const requested = req.views && req.views.length > 0 ? req.views : ["tee"];
      const maxPx = Math.max(256, Math.min(1024, Number(req.maxPx ?? 720)));
      const was = {
        scene: state.scene,
        fov: camera.fov,
        at: camera.position.toArray(),
        look: controls.target.toArray(),
        leaves: show.leaves,
      };
      const shots: { view: string; width: number; height: number; data: string }[] = [];
      const scratch = document.createElement("canvas");
      const sctx = scratch.getContext("2d");
      if (!sctx) throw new Error("2D scratch canvas unavailable");
      try {
        for (const vKey of requested) {
          const isBareTee = vKey === "bare-tee";
          const normKey = isBareTee ? "tee" : vKey;
          if (vKey !== "current") {
            const targetScene: SceneName = normKey === "ages" ? "ages" : "one";
            const needRegrow = state.scene !== targetScene || show.leaves !== !isBareTee;
            state.scene = targetScene;
            show.leaves = !isBareTee;
            setFog();
            if (needRegrow) {
              syncAllControls();
              await regrow();
            }
            if (normKey === "tee" || normKey === "60m" || normKey === "under" || normKey === "foot" || normKey === "trunk" || normKey === "ages") {
              frameStudioView(normKey);
            }
          }
          await Promise.race([trees.ready, new Promise((done) => setTimeout(done, 8000))]);
          for (let i = 0; i < 4; i++) {
            frame();
            await yieldToPage();
          }
          frame();
          const portrait = normKey === "foot" || normKey === "under";
          const cw = canvas.width;
          const ch = canvas.height;
          let sx = 0;
          let sy = 0;
          let sw = cw;
          let sh = ch;
          if (portrait) {
            sw = Math.min(cw, Math.round((ch * 9) / 16));
            sx = Math.max(0, Math.floor((cw - sw) / 2));
          }
          const scale = Math.min(1, maxPx / Math.max(sw, sh));
          const dw = Math.max(64, Math.round(sw * scale));
          const dh = Math.max(64, Math.round(sh * scale));
          scratch.width = dw;
          scratch.height = dh;
          sctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, dw, dh);
          const dataUrl = scratch.toDataURL("image/png");
          shots.push({ view: vKey, width: dw, height: dh, data: dataUrl.replace(/^data:image\/png;base64,/, "") });
        }
      } finally {
        const needRestoreRegrow = state.scene !== was.scene || show.leaves !== was.leaves;
        state.scene = was.scene;
        show.leaves = was.leaves;
        camera.fov = was.fov;
        camera.updateProjectionMatrix();
        setFog();
        if (needRestoreRegrow) {
          syncAllControls();
          await regrow();
        }
        lookFrom(was.at, was.look);
        frame();
      }
      return { ok: true, shots };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  connectStudio<McpPayload & Record<string, unknown>>(import.meta.hot, {
    channel: "trees",
    onPush: (payload) => applyMcpPayload(payload),
    onCapture: (ask) => captureMcpViews(ask),
  });

  const lab = {
    saveView,
    applyMcpPayload,
    captureMcpViews,
    get trees() {
      return trees;
    },
    get compareSet() {
      return compareSet;
    },
    get comparePlan() {
      return comparePlan;
    },
    get species() {
      return species;
    },
    renderer,
    camera,
    controls,
    scene,
    frame,
    measure,
    measureCompareModels,
    dnaLab,
    seasonalCfg,
    setCambiumDna: (patch: Partial<CambiumDna>) => {
      Object.assign(dnaLab.workingDna, clampDna({ ...dnaLab.workingDna, ...patch }));
      dnaLab.customDna = true;
      refreshNumbers();
      refreshDnaUi();
      return regrow();
    },
    stepGrowthAge,
    setSandboxStage,
    setCompareLayout: applyCompareLayout,
    focusCompareTarget,
    switchTab,
    style,
    detail,
    variants,
    impostors,
    atmosphere,
    scatter: scatterCfg,
    scans: scansCfg,
    show,
    light,
    state,
    chosen,
    regrow,
    load,
    preset,
    applyShowcase,
    jumpToFarView,
    setDistance,
    setInputMode,
    resetView,
    setBare,
    setLook,
    setGrowthModel,
    setScene: (name: SceneName) => {
      setScene(name);
      refreshScene();
    },
  };
  (window as unknown as { __treeLab: typeof lab }).__treeLab = lab;
}

start().catch((err) => console.error(err));
