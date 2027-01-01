// GPU compute compaction and unified TSL renderer for `webgpu-flora`.
// Imports only `three/webgpu`, `three/tsl`, and its own modules.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  Loop,
  abs,
  atan,
  atomicAdd,
  atomicLoad,
  atomicStore,
  attribute,
  bitXor,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  fract,
  frontFacing,
  fwidth,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  positionGeometry,
  pow,
  screenCoordinate,
  select,
  shiftRight,
  sin,
  smoothstep,
  sqrt,
  step,
  storage,
  texture,
  uint,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  FLORA_ATLAS_CELL,
  FLORA_ATLAS_CELLS,
  FLORA_SCAN_CELL,
  FLORA_SCAN_HALF_CELL,
  type FloraScanResolution,
  acquireFloraScanAtlases,
  floraCellsForSpecies,
  makeFloraAtlasArray,
  makePlaceholderFloraNormalArray,
} from "./atlas.ts";
import { keepAlphaWhole } from "./cutEdge.ts";
import { type FloraDetail, resolveFloraDetail } from "./detail.ts";
import { makeArchetypeGeometry } from "./geometry.ts";
import { type FloraPoolRecipe, type FloraVariantSet, floraPoolFromRecipe } from "./grow.ts";
import { halfAttribute, heldHalf, indexAttribute } from "./half.ts";
import { type HerbLayer, createHerbLayer, herbHabitsOf } from "./herbLayer.ts";
import { type FloraQualityTier, resolveFloraQualityScan } from "./presets.ts";
import { warnOfLostDraws } from "./lostDraws.ts";
import { cardOnly, freedOnceDrawn, letGoOfNodes } from "./release.ts";
import { FLORA_STRIDE } from "./scatter.ts";
import { FLORA_ARCHETYPES, type FloraArchetype, type FloraSpecies, MAX_FLORA_SPECIES, SEASON_CODE } from "./species.ts";
import { FLORA_LOOK_STYLES, FLORA_STYLE_RANGES, type FloraLook, type FloraStyle } from "./styles.ts";
import {
  FLORA_STIR_REACH_M,
  FLORA_TRAIL_GAP_M,
  FLORA_TRAIL_UP_DRY_S,
  FLORA_TRAIL_UP_WET_S,
  type FloraStir,
  type FloraThing,
  type FloraTrailPoint,
  MAX_FLORA_THINGS,
  MAX_FLORA_TRAIL,
} from "./things.ts";
import {
  FLORA_AMBIENT_SLOTS,
  FLORA_BONE_VEC4_STRIDE,
  FLORA_PROMOTED_SLOTS,
  FLORA_TOTAL_BONE_SLOTS,
  FLORA_WIND_PRESETS,
  GUST_ADVECT_RATE,
  MAX_WIND_FORCES,
  type WindForce,
  archetypeIndex,
  buildEvalLocalForcesGpu,
  evalGustEnvelopeGpu,
  evalWorldGustPhaseGpu,
  packWindForces,
  rotateByBendVecGpu,
} from "./wind.ts";
import { FERN_BLADE_KIND, FERN_FORMS, makeFernGeometry } from "./ferns.ts";
import { fernSheetOf } from "./fernPictures.ts";
import { fernPosture, makeFernShading } from "./fernShade.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
type ComputePass = THREE.ComputeNode;

export const FLORA_PASSES = Symbol("flora-passes");

const FLORA_TIERS = 2;
/** Ferns have a tier of their own between these two, and more standing plants to a species, when a set has any. */
const FERN_TIERS = 3;
const FERN_VARIANTS: Readonly<Record<FloraQualityTier, number>> = { low: 3, medium: 4, high: 6, hero: 8 };
/** Where a fern's leaflet tier hands over to its frond strips, and those to the far strips, in `detail.lodDistance`s. */
const FERN_SPLITS = [0.4, 1.35] as const;
/** Marks a species with the fern tiers in its packed variant slice (`uSpecMeta.y`). */
const FERN_BIT = 131072;

interface FloraFormSpec {
  archetype: FloraArchetype;
  form: number;
  cutout: boolean;
}

// Cutout forms first (0..9), solid forms after (10..17).
const FLORA_FORMS: readonly FloraFormSpec[] = [
  { archetype: "cushion", form: 0, cutout: true },   // 0: compact ericoid heath
  { archetype: "rosette", form: 0, cutout: true },   // 1: shuttlecock vase fern (ladyFern)
  { archetype: "rosette", form: 1, cutout: true },   // 2: erect-stipe tripartite bracken
  { archetype: "rosette", form: 2, cutout: true },   // 3: arching forest sedge tussock
  { archetype: "rosette", form: 3, cutout: true },   // 4: undivided crispate hart's-tongue strap
  { archetype: "rosette", form: 4, cutout: true },   // 5: 1-pinnate pectinate sword fern
  { archetype: "rosette", form: 5, cutout: true },   // 6: compound royal fern + fertile panicles
  { archetype: "forb", form: 0, cutout: true },      // 7: tall secund foxglove spire + buds
  { archetype: "epiphyte", form: 0, cutout: true },  // 8: climbing Atlantic ivy
  { archetype: "epiphyte", form: 1, cutout: true },  // 9: hanging Usnea beard lichen
  { archetype: "fungi", form: 0, cutout: false },    // 10: fly agaric with skirt & 3D warts
  { archetype: "fungi", form: 1, cutout: false },    // 11: golden fluted chanterelle funnel
  { archetype: "fungi", form: 2, cutout: false },    // 12: bulbous boletus cep with pore sponge
  { archetype: "fungi", form: 3, cutout: false },    // 13: caespitose pleated inkcap troop
  { archetype: "deadwood", form: 0, cutout: false }, // 14: mossy nurse log
  { archetype: "bracket", form: 0, cutout: false },  // 15: turkey tail fan rosette
  { archetype: "bracket", form: 1, cutout: false },  // 16: thick chicken-of-the-woods sulphur shelf
  { archetype: "bracket", form: 2, cutout: false },  // 17: stepped perennial tinder hoof conk
];

function floraFormIndex(sp: FloraSpecies): number {
  switch (sp.archetype) {
    case "cushion":
      return 0;
    case "rosette":
      if (sp.pinnate === 2) return 4;
      if (sp.pinnate === 0) return 3;
      if (sp.arch >= 0.62) return 2;
      if (sp.arch < 0.5) return 5;
      return sp.accentShare >= 0.7 ? 6 : 1;
    case "forb":
      return 7;
    case "epiphyte":
      return sp.arch >= 0.5 ? 9 : 8;
    case "fungi":
      if (sp.arch < 0.26) return 13;
      if (sp.arch < 0.35) return 11;
      if (sp.arch >= 0.45) return 12;
      return 10;
    case "deadwood":
      return 14;
    case "bracket":
      if (sp.arch <= 0.38) return 15;
      if (sp.arch < 0.43) return 16;
      return 17;
  }
}

/**
 * A species somebody wrote without a habit, but with the traits that used to make it a bilberry, a bluebell or another of the forest's
 * plants: it grows as they do now. Only heaths, sedges, ferns and foxgloves are left to the simple shapes.
 */
export function habitOf(sp: FloraSpecies): FloraSpecies["habit"] {
  if (sp.habit) return sp.habit;
  switch (sp.archetype) {
    case "cushion":
      if (sp.pinnate === 0) return sp.accentShare <= 0.35 ? "crowberry" : undefined;
      return sp.accentShare >= 0.68 ? "cistusScrub" : "bilberry";
    case "rosette":
      return sp.pinnate === 0 && sp.accentShare >= 0.8 ? "cottonGrassTussock" : undefined;
    case "forb":
      if (sp.arch < 0.295) return "ramsons";
      if (sp.arch < 0.312) return "woodSorrel";
      if (sp.arch < 0.335 || (sp.season === "deciduous" && sp.arch < 0.4)) return "cloudberry";
      if (sp.arch < 0.4) return "woodAnemone";
      return sp.accentShare > 0.92 ? undefined : "bluebell";
    default:
      return undefined;
  }
}
const withHabit = (sp: FloraSpecies): FloraSpecies => { const habit = habitOf(sp); return habit === sp.habit ? sp : { ...sp, habit }; };

export interface FloraWorld {
  height?(xz: Vec2): { height: Float; normal: Vec3 };
  sun?(xz: Vec2): Float;
  sun3d?(at: Vec3, normal: Vec3): Float;
  sky?(xz: Vec2): Float;
  tint?(xz: Vec2): Vec3;
  windShelter?(xz: Vec2): Float;
  air?(colour: Vec3, at: Vec3): Vec3;
}

export interface FloraEnvironment {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  shadeTint: THREE.Vector3;
  wind: THREE.Vector3;
  day: number;
  wetness: number;
  snow: number;
}

export interface FloraOptions {
  instances: Float32Array;
  species: readonly FloraSpecies[];
  world?: FloraWorld;
  detail?: Partial<FloraDetail>;
  /** Load `.avif` chroma-keyed botanical scans asynchronously when in a browser context (`"hero"` = 8192×4096, `"full"` / `true` = 4096×2048, `"half"` = 2048×1024). */
  scans?: boolean | FloraScanResolution;
  /** Geometry + ray-cast AO + default scan resolution tier (`"low" | "medium" | "high" | "hero"`, default `"high"`). */
  quality?: FloraQualityTier;
  /** Vertex precision: `"half"` (default, 16-bit attributes & 16-bit indices) or `"full"` (32-bit). */
  vertices?: "half" | "full";
  /** Preallocated instance capacity so `setInstances` updates in-place without shader rebuilds. */
  capacity?: number;
  /** Number of geometric variants per botanical form (`1..3`, default `2`). */
  variants?: number;
  /** Optional curated DNA variant pools keyed by species id or matching `species[]` index. */
  variantPools?: Readonly<Record<string, FloraVariantSet | FloraPoolRecipe>> | readonly (FloraVariantSet | FloraPoolRecipe | null | undefined)[];
  /** Rendering look preset (`"stylized" | "painterly" | "sculpted" | "real"`, default `"real"`). */
  look?: FloraLook;
  /**
   * Ferns cut from pictures of leaflets, and a foxglove of modelled leaves and bells, in place of the simple shapes of
   * 0.4 (default `false`: a scene made with those keeps its picture). For the realistic look alone: beside the drawn
   * looks' broad shapes the fine ones stand thin and dark.
   */
  photographed?: boolean;
  /**
   * The host gathers several frames into each picture (temporal anti-aliasing or upscaling): the pattern of dots by which
   * one level of detail hands over to the next is another each frame, and the frames together come to an even mix. Left
   * out: always the same pattern, which holds still where each frame is shown alone.
   */
  temporal?: boolean;
}

export interface Flora {
  readonly object: THREE.Group;
  readonly environment: FloraEnvironment;
  readonly detail: FloraDetail;
  readonly look: FloraLook;
  /** Mutable runtime shading controls read each frame in `update()`. */
  readonly style: FloraStyle;
  readonly show: Record<FloraArchetype, boolean>;
  readonly counts: Record<FloraArchetype, number>;
  readonly totalCount: number;
  /** Resolves `true` once `.avif` botanical scan atlases finish uploading (`false` when unavailable/headless). */
  readonly ready: Promise<boolean>;
  setForces(forces: readonly WindForce[]): void;
  /** Up to `MAX_FLORA_THINGS` spheres or flat feet parting, crushing, or keeping a sightline clear through flexible flora. */
  setThings(things: readonly FloraThing[]): void;
  /** Recent path (`MAX_FLORA_TRAIL` points) compressing flexible flora behind a ball or footstep. */
  setTrail(points: readonly FloraTrailPoint[]): void;
  /** Transient directional wake (`null` clears). */
  setStir(stir: FloraStir | null): void;
  /** Replace packed flora instances (and optionally species table) in-place when within capacity. */
  setInstances(instances: Float32Array, species?: readonly FloraSpecies[]): void;
  /** Show only the plant indices in `which` (e.g. a hole from `courseFlora`), or `null` to show all plants. */
  showFlora(which: ArrayLike<number> | null): void;
  /** Reset wind spring/promoted state after moving/re-showing plants on a new scene or hole. */
  moved(): void;
  /** Toggle alpha-tested depth shadow pass mode (`Wind` spring stays frozen across shadow + main renders of the same `timeS`). */
  setShadowPass(active: boolean): void;
  /** Once a frame, before rendering. `pictureHeight`: the height in pixels of the picture it is drawn into, where that is not the drawing buffer's (a host that draws a smaller picture and scales it up). */
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, timeS: number, pictureHeight?: number): void;
  dispose(): void;
}

export interface FloraStandIn {
  readonly object: THREE.Group;
  dispose(): void;
}

/** What the culler needs from a camera, all in world space. */
export interface CameraCullView {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  /** Half-angle tangents of the effective view (zoom included). */
  tanHalfX: number;
  tanHalfY: number;
  /** Screen pixels a 1 m object covers at 1 m, for the given drawing-buffer height. */
  pxPerMetreAt1m: number;
}

/**
 * Read the camera's world pose (a camera inside a moving rig has a local position near the origin) and its
 * effective projection (from the projection matrix, so zoom counts, not the raw field of view).
 */
export function cameraCullView(camera: THREE.PerspectiveCamera, drawingBufferHeight: number, out?: CameraCullView): CameraCullView {
  const v = out ?? { position: new THREE.Vector3(), forward: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), tanHalfX: 1, tanHalfY: 1, pxPerMetreAt1m: 1 };
  camera.updateWorldMatrix(true, false);
  v.position.setFromMatrixPosition(camera.matrixWorld);
  camera.matrixWorld.extractBasis(v.right, v.up, v.forward);
  // Camera looks along -localZ in Three.js.
  v.forward.negate().normalize();
  v.right.normalize();
  v.up.normalize();
  const e = camera.projectionMatrix.elements;
  v.tanHalfX = 1 / Math.max(1e-6, Math.abs(e[0]));
  v.tanHalfY = 1 / Math.max(1e-6, Math.abs(e[5]));
  v.pxPerMetreAt1m = (drawingBufferHeight > 0 ? drawingBufferHeight : 1080) / Math.max(1e-4, 2 * v.tanHalfY);
  return v;
}

function linearColor(hex: string): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear();
}

interface DrawRange {
  firstIndex: number;
  indexCount: number;
  baseVertex: number;
}

interface CustomPoolEntry {
  start: number;
  count: number;
  set: FloraVariantSet;
  owned: boolean;
}

const isCutoutArchetype = (arch: FloraArchetype): boolean => arch !== "fungi" && arch !== "deadwood" && arch !== "bracket";

function resolveCustomPools(
  pools: FloraOptions["variantPools"],
  baseCount: number,
): { entries: CustomPoolEntry[]; byId: Map<string, { start: number; count: number }>; byIndex: Map<number, { start: number; count: number }>; slotCutout: boolean[] } {
  const entries: CustomPoolEntry[] = [];
  const byId = new Map<string, { start: number; count: number }>();
  const byIndex = new Map<number, { start: number; count: number }>();
  const seenSets = new Map<FloraVariantSet | FloraPoolRecipe, { start: number; count: number }>();
  const slotCutout: boolean[] = [];
  let cursor = baseCount;

  const pushEntry = (raw: FloraVariantSet | FloraPoolRecipe, idKey?: string, idxKey?: number) => {
    const existing = seenSets.get(raw);
    if (existing) {
      if (idKey !== undefined) byId.set(idKey, existing);
      if (idxKey !== undefined) byIndex.set(idxKey, existing);
      return;
    }
    const owned = !("variants" in raw);
    const set = owned ? floraPoolFromRecipe(raw) : raw;
    const count = Math.max(1, Math.min(31, set.variants.length));
    const slice = { start: cursor, count };
    cursor += count;
    const isCut = isCutoutArchetype(set.species.archetype);
    for (let k = 0; k < count; k++) slotCutout.push(isCut);
    entries.push({ start: slice.start, count, set, owned });
    seenSets.set(raw, slice);
    if (idKey !== undefined) byId.set(idKey, slice);
    if (idxKey !== undefined) byIndex.set(idxKey, slice);
    byId.set(set.species.id, slice);
  };

  if (Array.isArray(pools)) {
    for (let i = 0; i < pools.length; i++) {
      const p = pools[i];
      if (p) pushEntry(p, undefined, i);
    }
  } else if (pools && typeof pools === "object") {
    for (const [key, p] of Object.entries(pools)) {
      if (p) pushEntry(p, key, undefined);
    }
  }

  return { entries, byId, byIndex, slotCutout };
}

function appendGeometryBuffers(
  g: THREE.BufferGeometry,
  posList: number[],
  normList: number[],
  uvList: number[],
  partList: number[],
  pivotList: number[],
  skinList: number[],
  aoList: number[],
  idxList: number[],
  ranges: DrawRange[],
  vertexCursor: number,
  indexCursor: number,
): { vertexCursor: number; indexCursor: number } {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const norm = g.getAttribute("normal") as THREE.BufferAttribute;
  const uvAttr = g.getAttribute("uv") as THREE.BufferAttribute;
  const part = g.getAttribute("aFloraPart") as THREE.BufferAttribute;
  const pivot = g.getAttribute("aFloraPivot") as THREE.BufferAttribute;
  const skin = g.getAttribute("aFloraSkin") as THREE.BufferAttribute;
  const ao = g.getAttribute("aFloraAo") as THREE.BufferAttribute | undefined;
  const idx = g.getIndex()!;

  for (let i = 0; i < pos.array.length; i++) posList.push(pos.array[i]);
  for (let i = 0; i < norm.array.length; i++) normList.push(norm.array[i]);
  for (let i = 0; i < uvAttr.array.length; i++) uvList.push(uvAttr.array[i]);
  for (let i = 0; i < part.array.length; i++) partList.push(part.array[i]);
  for (let i = 0; i < pivot.array.length; i++) pivotList.push(pivot.array[i]);
  for (let i = 0; i < skin.array.length; i++) skinList.push(skin.array[i]);
  if (ao && ao.count === pos.count && ao.itemSize === 4) {
    for (let i = 0; i < ao.array.length; i++) aoList.push(ao.array[i]);
  } else {
    for (let i = 0; i < pos.count; i++) aoList.push(0.85, 0, 1, 0);
  }
  for (let i = 0; i < idx.array.length; i++) idxList.push(idx.array[i]);

  ranges.push({
    firstIndex: indexCursor,
    indexCount: idx.count,
    baseVertex: vertexCursor,
  });
  return {
    vertexCursor: vertexCursor + pos.count,
    indexCursor: indexCursor + idx.count,
  };
}

function buildConcatenatedFloraGeometry(formCounts: readonly number[], tiers: number, halfVertices: boolean, customEntries: readonly CustomPoolEntry[], quality: FloraQualityTier, ferns: boolean) {
  const posList: number[] = [];
  const normList: number[] = [];
  const uvList: number[] = [];
  const partList: number[] = [];
  const pivotList: number[] = [];
  const skinList: number[] = [];
  const aoList: number[] = [];
  const idxList: number[] = [];
  const ranges: DrawRange[] = [];

  let vertexCursor = 0;
  let indexCursor = 0;

  const slots = formCounts.reduce((a, b) => a + b, 0) + customEntries.reduce((a, e) => a + e.count, 0);
  for (let t = 0; t < tiers; t++) {
    for (let f = 0; f < FLORA_FORMS.length; f++) {
      const spec = FLORA_FORMS[f];
      for (let v = 0; v < formCounts[f]; v++) {
        const fern = ferns && spec.archetype === "rosette" && FERN_FORMS[spec.form] !== undefined;
        if (t === 2 && !fern) {
          // Only ferns are drawn in the third tier.
          ranges.push(ranges[ranges.length - slots]);
          continue;
        }
        const g = fern ? makeFernGeometry(spec.form, v, t as 0 | 1 | 2, quality) : makeArchetypeGeometry(spec.archetype, {
          variant: v,
          tier: t as 0 | 1,
          form: spec.form,
          quality,
        });
        ({ vertexCursor, indexCursor } = appendGeometryBuffers(
          g,
          posList,
          normList,
          uvList,
          partList,
          pivotList,
          skinList,
          aoList,
          idxList,
          ranges,
          vertexCursor,
          indexCursor,
        ));
        g.dispose();
      }
    }
    for (const entry of customEntries) {
      for (let k = 0; k < entry.count; k++) {
        if (t === 2) {
          ranges.push(ranges[ranges.length - slots]);
          continue;
        }
        const g = t === 0 ? entry.set.variants[k].tier0 : entry.set.variants[k].tier1;
        ({ vertexCursor, indexCursor } = appendGeometryBuffers(
          g,
          posList,
          normList,
          uvList,
          partList,
          pivotList,
          skinList,
          aoList,
          idxList,
          ranges,
          vertexCursor,
          indexCursor,
        ));
      }
    }
  }

  for (const entry of customEntries) {
    if (entry.owned) entry.set.dispose();
  }

  const makeAttr = (name: string, data: Float32Array, size: number) =>
    halfVertices && heldHalf(name) ? halfAttribute(data, size) : new THREE.BufferAttribute(data, size);

  const posAttr = makeAttr("position", Float32Array.from(posList), 3);
  const normAttr = makeAttr("normal", Float32Array.from(normList), 3);
  const uvAttr = makeAttr("uv", Float32Array.from(uvList), 2);
  const partAttr = makeAttr("aFloraPart", Float32Array.from(partList), 2);
  const pivotAttr = makeAttr("aFloraPivot", Float32Array.from(pivotList), 3);
  const skinAttr = makeAttr("aFloraSkin", Float32Array.from(skinList), 4);
  const aoAttr = makeAttr("aFloraAo", Float32Array.from(aoList), 4);
  const indexAttr = indexAttribute(Uint32Array.from(idxList));

  return { posAttr, normAttr, uvAttr, partAttr, pivotAttr, skinAttr, aoAttr, indexAttr, ranges };
}

/**
 * Create a GPU-compacted multi-archetype undergrowth renderer (`cushion`, `rosette`, `forb`, `fungi`, `deadwood`,
 * `bracket`, `epiphyte`) using 3 compute passes, 2 unified render pipelines, 16-bit vertex packing, and zero
 * retained CPU arrays.
 */
/** A species in the simple shapes (`FloraOptions.photographed`): a foxglove as it was before it had a habit. */
const simpleSpecies = (sp: FloraSpecies): FloraSpecies => (sp.habit === "spire" ? { ...sp, habit: undefined, maxRange: Math.min(sp.maxRange, 72) } : sp);

export function createFlora(options: FloraOptions): Flora {
  if (options.species.length > MAX_FLORA_SPECIES) {
    throw new Error(`At most ${MAX_FLORA_SPECIES} flora species supported, got ${options.species.length}`);
  }

  const group = new THREE.Group();
  group.name = "webgpu-flora";

  const environment: FloraEnvironment = {
    sun: new THREE.Vector3(0.4, 0.7, 0.4).normalize(),
    sunTint: new THREE.Vector3(1.14, 1.04, 0.86),
    shadeTint: new THREE.Vector3(0.6, 0.7, 0.88),
    wind: new THREE.Vector3(0.8, 0.6, 3.5),
    day: 172,
    wetness: 0,
    snow: 0,
  };

  const show: Record<FloraArchetype, boolean> = {
    cushion: true,
    rosette: true,
    forb: true,
    fungi: true,
    deadwood: true,
    bracket: true,
    epiphyte: true,
  };

  const counts: Record<FloraArchetype, number> = {
    cushion: 0,
    rosette: 0,
    forb: 0,
    fungi: 0,
    deadwood: 0,
    bracket: 0,
    epiphyte: 0,
  };
  const look: FloraLook = options.look ?? "real";
  const photographed = look === "real" && options.photographed === true, fernSheet = (sp: FloraSpecies) => (photographed ? fernSheetOf(sp) : null);
  const asShaped = (list: readonly FloraSpecies[]) => list.map((sp) => (photographed ? withHabit(sp) : simpleSpecies(withHabit(sp))));
  let activeSpecies = asShaped(options.species);
  let totalCount = 0;
  let classicCount = 0;

  const quality: FloraQualityTier = options.quality ?? "high";
  const variantsPerForm = Math.max(1, Math.min(3, Math.round(options.variants ?? 2)));
  // Ferns are the plants one sees most of side by side: a set with a fern in it holds more of that fern's plants.
  const fernsHere = options.species.some((sp) => fernSheet(sp) !== null);
  const tiers = fernsHere ? FERN_TIERS : FLORA_TIERS;
  const fernFormsHere = new Set(options.species.filter((sp) => fernSheet(sp) !== null).map(floraFormIndex));
  const formCounts = FLORA_FORMS.map((_, f) => (fernFormsHere.has(f) ? Math.max(variantsPerForm, FERN_VARIANTS[quality]) : variantsPerForm));
  const formStart = formCounts.map((_, f) => formCounts.slice(0, f).reduce((a, b) => a + b, 0));
  const baseV = formCounts.reduce((a, b) => a + b, 0);
  const resolvedPools = resolveCustomPools(options.variantPools, baseV);
  const slotCutout: boolean[] = [];
  for (let f = 0; f < FLORA_FORMS.length; f++) {
    for (let v = 0; v < formCounts[f]; v++) slotCutout.push(FLORA_FORMS[f].cutout);
  }
  for (const c of resolvedPools.slotCutout) slotCutout.push(c);
  const V = slotCutout.length;
  const DRAWS = tiers * V;

  const speciesVariantSlice = (sp: FloraSpecies, spIdx: number): { start: number; count: number } => {
    const custom = resolvedPools.byIndex.get(spIdx) ?? resolvedPools.byId.get(sp.id);
    if (custom) return custom;
    const f = floraFormIndex(sp);
    return { start: formStart[f], count: formCounts[f] };
  };
  /** Species drawn by herbLayer.ts: those with a habit, unless the host gave its own shapes for them. */
  const isHerb = (sp: FloraSpecies, spIdx: number) => sp.habit !== undefined && !resolvedPools.byIndex.has(spIdx) && !resolvedPools.byId.has(sp.id);
  const classicOnly = (list: readonly FloraSpecies[]) => list.filter((sp, i) => !isHerb(sp, i));
  /** Whether a species is drawn in the ferns' three tiers (one grown from a DNA pool keeps the two it was grown with). */
  const hasFernTiers = (sp: FloraSpecies, spIdx: number): boolean => fernsHere && fernSheet(sp) !== null && !(resolvedPools.byIndex.get(spIdx) ?? resolvedPools.byId.get(sp.id));

  // Pack species uniform tables (`MAX_FLORA_SPECIES` slots).
  const foliageArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0.2, 0.35, 0.1, 1));
  const baseArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0.15, 0.12, 0.08, 0.5));
  const accentArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0.5, 0.3, 0.5, 0));
  const traitsArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0, 0, 0.6, 60));
  // `(archIdx, packedVarStartCount, bellPendulumGain, maxBendScale)`
  const metaSpecArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0, 0, 0, 1));

  const packSpeciesTable = (speciesList: readonly FloraSpecies[]) => {
    for (let i = 0; i < speciesList.length; i++) {
      const sp = speciesList[i];
      const fc = linearColor(sp.foliageColor);
      const bc = linearColor(sp.baseColor);
      const ac = linearColor(sp.accentColor);
      const preset = FLORA_WIND_PRESETS[sp.archetype];
      const slice = speciesVariantSlice(sp, i);
      foliageArr[i].set(fc.r, fc.g, fc.b, sp.parts);
      baseArr[i].set(bc.r, bc.g, bc.b, sp.arch);
      accentArr[i].set(ac.r, ac.g, ac.b, sp.accentShare);
      traitsArr[i].set(SEASON_CODE[sp.season], sp.pinnate, sp.stiffness, sp.maxRange);
      metaSpecArr[i].set(archetypeIndex(sp.archetype), slice.start * 64 + slice.count + (hasFernTiers(sp, i) ? FERN_BIT : 0), preset.bellPendulumGain, preset.maxBendScale);
    }
  };
  packSpeciesTable(activeSpecies);

  const uFoliage = uniformArray(foliageArr, "vec4");
  const uBase = uniformArray(baseArr, "vec4");
  const uAccent = uniformArray(accentArr, "vec4");
  const uTraits = uniformArray(traitsArr, "vec4");
  const uSpecMeta = uniformArray(metaSpecArr, "vec4");

  const uCamPos = uniform(new THREE.Vector3());
  const uCamFwd = uniform(new THREE.Vector3(0, 0, -1));
  const uCamRight = uniform(new THREE.Vector3(1, 0, 0));
  const uCamUp = uniform(new THREE.Vector3(0, 1, 0));
  /** `(tanHalfFovY * aspect, tanHalfFovY, pxPerMetreAt1m, day)` */
  const uFrustum = uniform(new THREE.Vector4(1.2, 0.7, 900, environment.day));
  const detail = resolveFloraDetail(options.detail);
  /** `(rangeScale, densityScale, frustumCull, minScreenPx)` */
  const uDetail = uniform(new THREE.Vector4(detail.rangeScale, detail.densityScale, detail.frustumCull ? 1 : 0, detail.minScreenPx));
  const uLodDist = uniform(detail.lodDistance);
  /** How far the pattern by which one level hands over to the next is moved on this frame (`FloraOptions.temporal`), 0 to 1. */
  const uPattern = uniform(0);
  let patterns = 0;
  /** `(activeCount, showMask, 0, 0)` */
  const uCtrl = uniform(new THREE.Vector4(0, 0b1111111, 0, 0));

  let currentCells = floraCellsForSpecies(classicOnly(activeSpecies));
  const cellRemapArr = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
  const uCellRemap = uniformArray(cellRemapArr, "vec4");
  const syncCellRemap = (cells: readonly number[]) => {
    for (let i = 0; i < 8; i++) cellRemapArr[i].set(0, 0, 0, 0);
    for (let li = 0; li < cells.length; li++) {
      const c = cells[li];
      if (c >= 0 && c < 32) cellRemapArr[c >> 2].setComponent(c & 3, li);
    }
    uCellRemap.needsUpdate = true;
  };
  syncCellRemap(currentCells);

  let floraAtlasTex = makeFloraAtlasArray(currentCells);
  let floraNormalPlaceholder = makePlaceholderFloraNormalArray(currentCells.length);
  const uScanOn = uniform(0);
  const uCellRes = uniform(FLORA_ATLAS_CELL);
  const uShadowPass = uniform(0);
  let activeAlbedo: THREE.DataArrayTexture = floraAtlasTex;
  let activeNormal: THREE.DataArrayTexture = floraNormalPlaceholder;
  const albedoNodes: ReturnType<typeof texture>[] = [];
  const normalNodes: ReturnType<typeof texture>[] = [];
  const resolveCellLayer = (cellIdxNode: Float) => {
    const ci = clamp(floor(cellIdxNode.add(0.5)), float(0), float(31));
    const v4 = uCellRemap.element(int(floor(ci.mul(0.25)))) as unknown as Vec4;
    const rem = floor(mod(ci, float(4)).add(0.1));
    const lf = select(rem.lessThan(0.5), v4.x, select(rem.lessThan(1.5), v4.y, select(rem.lessThan(2.5), v4.z, v4.w)));
    return int(lf.add(0.5));
  };
  const sampleAtlasNode = (cellIdxNode: Float, localUv: Vec2) => {
    const uvClamped = clamp(localUv, vec2(0.002, 0.002), vec2(0.998, 0.998));
    const n = texture(activeAlbedo, uvClamped);
    albedoNodes.push(n);
    const raw = n.depth(resolveCellLayer(cellIdxNode)) as unknown as Vec4;
    const uvSpan = max(length(dFdx(localUv)), length(dFdy(localUv))).mul(uCellRes);
    const mipBoost = float(1).add(smoothstep(float(1.2), float(10.0), uvSpan).mul(0.48));
    return vec4(raw.rgb, clamp(raw.a.mul(mipBoost), float(0), float(1)));
  };
  const sampleNormalNode = (cellIdxNode: Float, localUv: Vec2) => {
    const uvClamped = clamp(localUv, vec2(0.002, 0.002), vec2(0.998, 0.998));
    const n = texture(activeNormal, uvClamped);
    normalNodes.push(n);
    return n.depth(resolveCellLayer(cellIdxNode)) as unknown as Vec4;
  };
  const fern = makeFernShading(photographed ? activeSpecies : []);
  let disposed = false;
  let placeholdersOwned = true;
  let scanLease: { release(): void } | null = null;
  let scanGen = 0;
  const scanRes = resolveFloraQualityScan(quality, options.scans);
  const syncScansForCells = (cells: readonly number[]): Promise<boolean> => {
    const gen = ++scanGen;
    if (placeholdersOwned) {
      const nextAlbedo = makeFloraAtlasArray(cells);
      const nextNormal = makePlaceholderFloraNormalArray(cells.length);
      activeAlbedo = nextAlbedo;
      activeNormal = nextNormal;
      for (const n of albedoNodes) n.value = nextAlbedo;
      for (const n of normalNodes) n.value = nextNormal;
      floraAtlasTex.dispose();
      floraNormalPlaceholder.dispose();
      floraAtlasTex = nextAlbedo;
      floraNormalPlaceholder = nextNormal;
    }
    if (scanRes === false) return Promise.resolve(false);
    return acquireFloraScanAtlases(scanRes, cells).then((lease) => {
      if (!lease) return false;
      if (disposed || gen !== scanGen) {
        lease.release();
        return false;
      }
      const prevLease = scanLease;
      scanLease = lease;
      const atlases = lease.atlases;
      activeAlbedo = atlases.albedo;
      activeNormal = atlases.normal;
      for (const n of albedoNodes) n.value = atlases.albedo;
      for (const n of normalNodes) n.value = atlases.normal;
      uCellRes.value = scanRes === "half" ? FLORA_SCAN_HALF_CELL : FLORA_SCAN_CELL;
      uScanOn.value = 1;
      if (placeholdersOwned) {
        floraAtlasTex.dispose();
        floraNormalPlaceholder.dispose();
        placeholdersOwned = false;
      }
      prevLease?.release();
      return true;
    });
  };
  const classicReady: Promise<boolean> =
    scanRes === false
      ? Promise.resolve(false)
      : acquireFloraScanAtlases(scanRes, currentCells).then((lease) => {
          if (!lease) return false;
          if (disposed || scanGen !== 0) {
            lease.release();
            return false;
          }
          scanLease = lease;
          const atlases = lease.atlases;
          activeAlbedo = atlases.albedo;
          activeNormal = atlases.normal;
          for (const n of albedoNodes) n.value = atlases.albedo;
          for (const n of normalNodes) n.value = atlases.normal;
          uCellRes.value = scanRes === "half" ? FLORA_SCAN_HALF_CELL : FLORA_SCAN_CELL;
          uScanOn.value = 1;
          floraAtlasTex.dispose();
          floraNormalPlaceholder.dispose();
          placeholdersOwned = false;
          return true;
        });
  const fernsReady = fern.load(scanRes);

  const uSun = uniform(environment.sun.clone());
  const uSunTint = uniform(environment.sunTint.clone());
  const uShadeTint = uniform(environment.shadeTint.clone());
  /** `(windDirX, windDirZ, windSpeed, timeS)` */
  const uWindTime = uniform(new THREE.Vector4(environment.wind.x, environment.wind.y, environment.wind.z, 0));
  /** `(dt, gustPhase, speed, forceCount)` */
  const uWindStep = uniform(new THREE.Vector4(0, 0, environment.wind.z, 0));
  const forceData = new Float32Array(MAX_WIND_FORCES * 8);
  const forceRows: THREE.Vector4[] = Array.from({ length: MAX_WIND_FORCES * 2 }, () => new THREE.Vector4());
  const uForceRows = forceRows.map((v) => uniform(v));
  const uArchDynA = uniformArray(
    FLORA_ARCHETYPES.map((a) => {
      const p = FLORA_WIND_PRESETS[a];
      return new THREE.Vector4(p.omega0, p.zeta, p.drag, p.maxBendRad);
    }),
  );
  const uArchDynB = uniformArray(
    FLORA_ARCHETYPES.map((a) => {
      const p = FLORA_WIND_PRESETS[a];
      return new THREE.Vector4(p.flutterBaseHz, p.flutterSlopeHz, p.flutterAmp, p.maxBendScale);
    }),
  );
  /** `(wetness, snow)` */
  const uWetSnow = uniform(new THREE.Vector2(0, 0));
  const style: FloraStyle = { ...FLORA_LOOK_STYLES[look] };
  /** `(steps, bands, wrap, through)` */
  const uStyleA = uniform(new THREE.Vector4(style.steps, style.bands, style.wrap, style.through));
  /** `(lobe, bulge, detail, warm)` */
  const uStyleB = uniform(new THREE.Vector4(style.lobe, style.bulge, style.detail, style.warm));
  /** `(cool, chroma, rim, bright)` */
  const uStyleC = uniform(new THREE.Vector4(style.cool, style.chroma, style.rim, style.bright));
  const uThingSpheres = uniformArray(Array.from({ length: MAX_FLORA_THINGS }, () => new THREE.Vector4()));
  const uThingMeta = uniformArray(Array.from({ length: MAX_FLORA_THINGS }, () => new THREE.Vector4(0, -1, 0, 0)));
  const uTrailPts = uniformArray(Array.from({ length: MAX_FLORA_TRAIL }, () => new THREE.Vector4()));
  /** `(thingCount, trailCount, wetness, timeS)` */
  const uThingCtrl = uniform(new THREE.Vector4(0, 0, 0, 0));
  /** `(x, z, dx, dz)` */
  const uStir = uniform(new THREE.Vector4(0, 0, 0, 0));

  const evalThingDeformGpu = Fn(([baseWorld, instR, instH, archIdNode]: [Vec3, Float, Float, Float]) => {
    const outBendX = float(0).toVar();
    const outBendZ = float(0).toVar();
    const outYScale = float(1).toVar();
    const outClearScale = float(1).toVar();

    const isFlexible = archIdNode.lessThan(3.5);
    const hasWork = uThingCtrl.x.greaterThan(0.5).or(uThingCtrl.y.greaterThan(1.5)).or(length(uStir.zw).greaterThan(1e-4));
    If(isFlexible.and(hasWork), () => {
      const isFungi = archIdNode.greaterThan(2.5);
      const maxBend = select(isFungi, float(0.55), float(1.15));
      const bendGain = select(isFungi, float(0.45), float(0.95));

      const tCount = int(uThingCtrl.x.add(0.5));
      Loop({ start: int(0), end: int(MAX_FLORA_THINGS), type: "int", condition: "<" }, ({ i: ti }) => {
        If(ti.lessThan(tCount), () => {
          const sp = uThingSpheres.element(ti) as unknown as Vec4;
          const meta = uThingMeta.element(ti) as unknown as Vec4;
          const dx = baseWorld.x.sub(sp.x);
          const dz = baseWorld.z.sub(sp.z);
          const d = sqrt(dx.mul(dx).add(dz.mul(dz)).add(1e-8));
          const isFlat = meta.z.greaterThan(0.5);

          If(isFlat, () => {
            const footReach = max(float(0.05), sp.w.add(instR.mul(0.65)));
            If(d.lessThan(footReach), () => {
              const crush = float(1).sub(smoothstep(sp.w.mul(0.45), footReach, d));
              outYScale.assign(min(outYScale, float(1).sub(crush.mul(0.68))));
              outBendX.addAssign(dx.div(d).mul(crush).mul(0.48).mul(bendGain));
              outBendZ.addAssign(dz.div(d).mul(crush).mul(0.48).mul(bendGain));
            });
          }).Else(() => {
            const inVert = sp.y.greaterThanEqual(baseWorld.y.sub(sp.w)).and(sp.y.lessThanEqual(baseWorld.y.add(instH).add(sp.w.mul(1.15))));
            const reach = max(float(0.05), sp.w.add(instR.mul(0.85)));
            If(inVert.and(d.lessThan(reach)), () => {
              const push = float(1).sub(smoothstep(sp.w.mul(0.25), reach, d)).mul(bendGain);
              outBendX.addAssign(dx.div(d).mul(push));
              outBendZ.addAssign(dz.div(d).mul(push));
              const innerR = max(sp.w.mul(0.95), float(1e-4));
              If(d.lessThan(innerR), () => {
                outYScale.assign(min(outYScale, float(0.55).add(d.div(innerR).mul(0.45))));
              });
            });

            const clearR = meta.x;
            If(clearR.greaterThan(0).and(d.lessThan(clearR)), () => {
              const clearF = smoothstep(clearR.mul(0.35), clearR, d);
              outClearScale.assign(min(outClearScale, float(0.25).add(clearF.mul(0.75))));
            });

            const keepShare = meta.y;
            If(keepShare.greaterThanEqual(0), () => {
              const abX = sp.x.sub(uCamPos.x);
              const abY = sp.y.sub(uCamPos.y);
              const abZ = sp.z.sub(uCamPos.z);
              const ab2 = abX.mul(abX).add(abZ.mul(abZ));
              If(ab2.greaterThan(1e-5), () => {
                const proj = baseWorld.x.sub(uCamPos.x).mul(abX).add(baseWorld.z.sub(uCamPos.z).mul(abZ)).div(ab2);
                If(proj.greaterThan(0.05).and(proj.lessThan(1.02)), () => {
                  const cx = uCamPos.x.add(abX.mul(proj));
                  const cz = uCamPos.z.add(abZ.mul(proj));
                  const perp = length(vec2(baseWorld.x.sub(cx), baseWorld.z.sub(cz)));
                  const corridor = max(float(0.2), sp.w.mul(2.1).add(instR.mul(0.35)));
                  If(perp.lessThan(corridor), () => {
                    const rayY = uCamPos.y.add(abY.mul(proj)).sub(sp.w.mul(float(1).sub(keepShare.mul(2))));
                    const clearTop = rayY.sub(baseWorld.y);
                    If(instH.greaterThan(max(float(0.03), clearTop)).and(instH.greaterThan(1e-4)), () => {
                      const trim = clamp(max(float(0.18), clearTop).div(instH), float(0.18), float(1));
                      const edgeFade = float(1).sub(smoothstep(corridor.mul(0.45), corridor, perp));
                      outYScale.assign(min(outYScale, float(1).sub(float(1).sub(trim).mul(edgeFade))));
                    });
                  });
                });
              });
            });
          });
        });
      });

      const trCount = int(uThingCtrl.y.add(0.5));
      const wet = clamp(uThingCtrl.z, float(0), float(1));
      const upLife = float(FLORA_TRAIL_UP_DRY_S).add(wet.mul(FLORA_TRAIL_UP_WET_S - FLORA_TRAIL_UP_DRY_S));
      Loop({ start: int(1), end: int(MAX_FLORA_TRAIL), type: "int", condition: "<" }, ({ i: ri }) => {
        If(ri.lessThan(trCount), () => {
          const pA = uTrailPts.element(ri.sub(int(1))) as unknown as Vec4;
          const pB = uTrailPts.element(ri) as unknown as Vec4;
          const sx = pB.x.sub(pA.x);
          const sz = pB.y.sub(pA.y);
          const segLen2 = sx.mul(sx).add(sz.mul(sz));
          If(segLen2.lessThan(FLORA_TRAIL_GAP_M * FLORA_TRAIL_GAP_M).and(segLen2.greaterThan(1e-8)), () => {
            const tSeg = clamp(baseWorld.x.sub(pA.x).mul(sx).add(baseWorld.z.sub(pA.y).mul(sz)).div(segLen2), float(0), float(1));
            const px = pA.x.add(sx.mul(tSeg));
            const pz = pA.y.add(sz.mul(tSeg));
            const ptR = mix(pA.z, pB.z, tSeg);
            const ptAt = mix(pA.w, pB.w, tSeg);
            const age = uThingCtrl.w.sub(ptAt);
            If(age.greaterThanEqual(0).and(age.lessThan(upLife)), () => {
              const reach = max(float(0.05), ptR.add(instR.mul(0.55)));
              const dx = baseWorld.x.sub(px);
              const dz = baseWorld.z.sub(pz);
              const d = sqrt(dx.mul(dx).add(dz.mul(dz)).add(1e-8));
              If(d.lessThan(reach), () => {
                const rec = pow(float(1).sub(age.div(upLife)), float(2));
                const w = float(1).sub(smoothstep(ptR.mul(0.35), reach, d)).mul(rec);
                outYScale.assign(min(outYScale, float(1).sub(w.mul(0.58))));
                outBendX.addAssign(dx.div(d).mul(w).mul(0.55).mul(bendGain));
                outBendZ.addAssign(dz.div(d).mul(w).mul(0.55).mul(bendGain));
              });
            });
          });
        });
      });

      If(length(uStir.zw).greaterThan(1e-4), () => {
        const dx = baseWorld.x.sub(uStir.x);
        const dz = baseWorld.z.sub(uStir.y);
        const d = sqrt(dx.mul(dx).add(dz.mul(dz)).add(1e-8));
        If(d.lessThan(FLORA_STIR_REACH_M), () => {
          const w = float(1).sub(smoothstep(float(0.1), float(FLORA_STIR_REACH_M), d)).mul(bendGain);
          outBendX.addAssign(uStir.z.mul(w).add(dx.div(d).mul(w).mul(0.25)));
          outBendZ.addAssign(uStir.w.mul(w).add(dz.div(d).mul(w).mul(0.25)));
        });
      });

      const bMag = length(vec2(outBendX, outBendZ));
      If(bMag.greaterThan(maxBend), () => {
        const sc = maxBend.div(bMag);
        outBendX.mulAssign(sc);
        outBendZ.mulAssign(sc);
      });
    });

    return vec4(outBendX, outBendZ, clamp(outYScale, float(0.18), float(1)), clamp(outClearScale, float(0.2), float(1)));
  });

  const toCard = cardOnly();
  const evalLocalForcesGpu = buildEvalLocalForcesGpu(uWindStep.w, uForceRows);
  const boneStateAttr = toCard.add(new THREE.StorageBufferAttribute(FLORA_TOTAL_BONE_SLOTS * FLORA_BONE_VEC4_STRIDE, 4));
  const boneStateRW = storage(boneStateAttr, "vec4", FLORA_TOTAL_BONE_SLOTS * FLORA_BONE_VEC4_STRIDE);
  const boneStateR = storage(boneStateAttr, "vec4", FLORA_TOTAL_BONE_SLOTS * FLORA_BONE_VEC4_STRIDE).toReadOnly();
  const promotedMetaAttr = toCard.add(new THREE.StorageBufferAttribute(FLORA_PROMOTED_SLOTS, 4));
  const promotedMetaW = storage(promotedMetaAttr, "vec4", FLORA_PROMOTED_SLOTS);
  const promotedMetaR = storage(promotedMetaAttr, "vec4", FLORA_PROMOTED_SLOTS).toReadOnly();

  const halfVertices = (options.vertices ?? "half") === "half";
  const meshData = buildConcatenatedFloraGeometry(formCounts, tiers, halfVertices, resolvedPools.entries, quality, photographed);

  const drawArr = new Uint32Array(DRAWS * 5);
  for (let d = 0; d < DRAWS; d++) {
    const r = meshData.ranges[d];
    drawArr[d * 5] = r.indexCount;
    drawArr[d * 5 + 1] = 0;
    drawArr[d * 5 + 2] = r.firstIndex;
    drawArr[d * 5 + 3] = r.baseVertex;
    drawArr[d * 5 + 4] = 0;
  }
  const drawArgs = new THREE.IndirectStorageBufferAttribute(drawArr, 5);
  const drawStore = storage(drawArgs, "uint", DRAWS * 5).toAtomic();

  // Pass 1: unified reset of draw counts & promoted wind slots.
  const resetPass = Fn(() => {
    const k = instanceIndex;
    If(k.lessThan(uint(DRAWS)), () => {
      atomicStore(drawStore.element(k.mul(uint(5)).add(uint(1))), uint(0));
    });
    If(k.lessThan(uint(FLORA_PROMOTED_SLOTS)), () => {
      promotedMetaW.element(k).assign(vec4(0, 0, 0, 0));
    });
  })().compute(Math.max(DRAWS, FLORA_PROMOTED_SLOTS)).setName("flora-reset");

  // Pass 3: unified bone spring & vortex flutter solver.
  const windStepPass = Fn(() => {
    const slot = instanceIndex;
    If(slot.lessThan(uint(FLORA_TOTAL_BONE_SLOTS)), () => {
      const ambTotal = uint(FLORA_ARCHETYPES.length * FLORA_AMBIENT_SLOTS);
      const isPromoted = slot.greaterThanEqual(ambTotal);
      const pSlot = select(isPromoted, slot.sub(ambTotal), uint(0));
      const pMeta = promotedMetaR.element(pSlot);
      const ambArch = slot.div(uint(FLORA_AMBIENT_SLOTS));
      const ambBin = slot.mod(uint(FLORA_AMBIENT_SLOTS));
      const promArch = uint(clamp(floor(pMeta.z), float(0), float(FLORA_ARCHETYPES.length - 1)));
      const archIdx = select(isPromoted, promArch, ambArch);

      const dynA = uArchDynA.element(archIdx) as unknown as Vec4;
      const dynB = uArchDynB.element(archIdx) as unknown as Vec4;
      const prev0 = boneStateRW.element(slot.mul(uint(2)));
      const prev1 = boneStateRW.element(slot.mul(uint(2)).add(uint(1)));

      const wDir = normalize(vec2(uWindTime.x, uWindTime.y).add(vec2(1e-4, 0)));
      const windSpd = max(uWindTime.z, float(0));
      const pressure = clamp(windSpd.div(10), float(0), float(1.4));

      const binTheta = float(ambBin).div(FLORA_AMBIENT_SLOTS).mul(Math.PI * 2).sub(uWindStep.y);
      const promTheta = evalWorldGustPhaseGpu(pMeta.x, pMeta.y, wDir, uWindStep.y);
      const seed01 = select(isPromoted, fract(pMeta.z).mul(2.0), float(0));
      const theta = select(isPromoted, promTheta, binTheta);
      const gust = evalGustEnvelopeGpu(theta, seed01);

      const shelterProm = options.world?.windShelter
        ? clamp(options.world.windShelter(vec2(pMeta.x, pMeta.y)), float(0), float(1))
        : float(1);
      const shelterVal = select(isPromoted, shelterProm, float(1));
      const ambAmp = pressure.mul(float(0.28).add(gust.mul(0.72))).mul(dynA.z).mul(shelterVal);
      const ambX = wDir.x.mul(ambAmp);
      const ambZ = wDir.y.mul(ambAmp);

      const fVec = evalLocalForcesGpu(pMeta.x, pMeta.y);
      const forceSuscept = step(float(0.01), dynA.z).mul(max(dynA.z, float(0.65)));
      const rawTX = ambX.add(select(isPromoted, fVec.x.mul(forceSuscept), float(0)));
      const rawTZ = ambZ.add(select(isPromoted, fVec.y.mul(forceSuscept), float(0)));

      const tLen = length(vec2(rawTX, rawTZ));
      const clampScale = select(tLen.greaterThan(dynA.w), dynA.w.div(max(tLen, float(1e-5))), float(1));
      const tx = rawTX.mul(clampScale);
      const tz = rawTZ.mul(clampScale);

      const activePromoted = pMeta.w.greaterThan(0.5);
      If(isPromoted.not().or(activePromoted), () => {
        const ownerVal = select(isPromoted, pMeta.w, float(0));
        const newOwner = isPromoted.and(abs(prev1.z.sub(pMeta.w)).greaterThan(0.5));
        const ambLen = length(vec2(ambX, ambZ));
        const ambClScale = select(ambLen.greaterThan(dynA.w), dynA.w.div(max(ambLen, float(1e-5))), float(1));
        const bx = select(newOwner, ambX.mul(ambClScale), prev0.x).toVar();
        const bz = select(newOwner, ambZ.mul(ambClScale), prev0.y).toVar();
        const vx = select(newOwner, float(0), prev0.z).toVar();
        const vz = select(newOwner, float(0), prev0.w).toVar();
        const fPhase = select(newOwner, seed01.mul(6.283185), prev1.y).toVar();

        If(dynA.x.greaterThan(0.01).and(dynB.w.greaterThan(0.001)), () => {
          const dt = min(max(uWindStep.x, float(0)), float(0.05));
          If(dt.lessThanEqual(1e-5), () => {
            bx.assign(tx);
            bz.assign(tz);
            vx.assign(0);
            vz.assign(0);
            fPhase.assign(seed01.mul(6.283185));
            boneStateRW.element(slot.mul(uint(2))).assign(vec4(bx, bz, vx, vz));
            boneStateRW.element(slot.mul(uint(2)).add(uint(1))).assign(vec4(0, fPhase, ownerVal, 0));
          }).Else(() => {
            const h = dt.mul(0.5);
            const w2 = dynA.x.mul(dynA.x);
            const damp = dynA.y.mul(dynA.x).mul(2.0);
            for (let s = 0; s < 2; s++) {
              const ax = w2.mul(tx.sub(bx)).sub(damp.mul(vx));
              const az = w2.mul(tz.sub(bz)).sub(damp.mul(vz));
              vx.addAssign(ax.mul(h));
              vz.addAssign(az.mul(h));
              bx.addAssign(vx.mul(h));
              bz.addAssign(vz.mul(h));
            }
            const bLen = length(vec2(bx, bz));
            If(bLen.greaterThan(dynA.w), () => {
              const sc = dynA.w.div(max(bLen, float(1e-5)));
              bx.mulAssign(sc);
              bz.mulAssign(sc);
              vx.mulAssign(0.5);
              vz.mulAssign(0.5);
            });
            const vMag = length(vec2(vx, vz));
            const effSpeed = min(vMag.mul(1.4).add(windSpd), float(20));
            const phaseSpeed = select(isPromoted, effSpeed, min(windSpd, float(20)));
            const freqHz = dynB.x.add(dynB.y.mul(phaseSpeed));
            const nextPhase = mod(fPhase.add(freqHz.mul(dt.mul(Math.PI * 2))), float(Math.PI * 200));
            const fAmp = dynB.z.mul(min(float(1.4), effSpeed.div(7.5)));
            const fVal = sin(nextPhase).mul(fAmp);
            boneStateRW.element(slot.mul(uint(2))).assign(vec4(bx, bz, vx, vz));
            boneStateRW.element(slot.mul(uint(2)).add(uint(1))).assign(vec4(fVal, nextPhase, ownerVal, fAmp));
          });
        }).Else(() => {
          boneStateRW.element(slot.mul(uint(2))).assign(vec4(0, 0, 0, 0));
          boneStateRW.element(slot.mul(uint(2)).add(uint(1))).assign(vec4(0, 0, ownerVal, 0));
        });
      });
    });
  })().compute(FLORA_TOTAL_BONE_SLOTS).setName("flora-wind");

  // GPU twin of `evalFloraSeason` returning `(scale, bloom, autumn)`.
  const evalSeasonGpu = (seasonCode: Float, dayNode: Float) => {
    const d = mod(dayNode.sub(1), float(365)).add(1);

    const sEver = float(1);
    const bEver = float(1);
    const aEver = float(0);

    const unfurl = smoothstep(float(88), float(128), d);
    const persist = float(1).sub(smoothstep(float(290), float(330), d));
    const sDecid = clamp(float(0.38).add(min(unfurl, persist).mul(0.62)), float(0), float(1));
    const aDecid = clamp(max(smoothstep(float(245), float(280), d), float(1).sub(unfurl)), float(0), float(1));
    const bDecid = clamp(smoothstep(float(140), float(170), d).mul(float(1).sub(smoothstep(float(235), float(265), d))), float(0), float(1));

    const inVernal = step(float(55), d).mul(step(d, float(330)));
    const emerge = smoothstep(float(60), float(92), d);
    const dieback = float(1).sub(smoothstep(float(162), float(192), d).mul(0.78));
    const sVernal = clamp(min(emerge, dieback), float(0), float(1)).mul(inVernal);
    const bVernal = clamp(smoothstep(float(88), float(108), d).mul(float(1).sub(smoothstep(float(158), float(185), d))), float(0), float(1)).mul(inVernal);

    const bHeather = clamp(smoothstep(float(195), float(222), d).mul(float(1).sub(smoothstep(float(252), float(278), d))), float(0), float(1));

    const inFungi = step(float(120), d).mul(step(d, float(335)));
    const earlyF = smoothstep(float(130), float(162), d).mul(float(1).sub(smoothstep(float(212), float(235), d))).mul(0.58);
    const autF = smoothstep(float(215), float(250), d).mul(float(1).sub(smoothstep(float(305), float(332), d)));
    const sFungi = clamp(max(earlyF, autF), float(0), float(1)).mul(inFungi);

    const emergeH = smoothstep(float(95), float(140), d);
    const diebackH = float(1).sub(smoothstep(float(285), float(325), d));
    const sHerb = clamp(float(0.12).add(min(emergeH, diebackH).mul(0.88)), float(0), float(1));
    const aHerb = clamp(max(smoothstep(float(250), float(290), d), float(1).sub(emergeH)), float(0), float(1));

    const is1 = step(float(0.5), seasonCode);
    const is2 = step(float(1.5), seasonCode);
    const is3 = step(float(2.5), seasonCode);
    const is4 = step(float(3.5), seasonCode);
    const is5 = step(float(4.5), seasonCode);
    const is6 = step(float(5.5), seasonCode);

    const inSummer = step(float(85), d).mul(step(d, float(345)));
    const sSummer = min(smoothstep(float(85), float(145), d), float(1).sub(smoothstep(float(290), float(340), d).mul(0.9))).mul(inSummer);
    const bSummer = smoothstep(float(140), float(168), d).mul(float(1).sub(smoothstep(float(225), float(260), d)));
    const aSummer = smoothstep(float(235), float(290), d).mul(inSummer);

    const scale = mix(mix(mix(mix(mix(mix(sEver, sDecid, is1), sVernal, is2), float(1), is3), sFungi, is4), sHerb, is5), sSummer, is6);
    const bloom = mix(mix(mix(mix(mix(mix(bEver, bDecid, is1), bVernal, is2), bHeather, is3), float(1), is4), float(0), is5), bSummer, is6);
    const autumn = mix(mix(mix(aEver, aDecid, is1.mul(float(1).sub(is2))), aHerb, is5), aSummer, is6);

    return { scale, bloom, autumn };
  };

  const cutoutOffsets: number[] = [];
  const solidOffsets: number[] = [];
  const fernSlot = (v: number): boolean => FLORA_FORMS.some((spec, f) => spec.archetype === "rosette" && FERN_FORMS[spec.form] !== undefined && v >= formStart[f] && v < formStart[f] + formCounts[f]);
  for (let t = 0; t < tiers; t++) {
    for (let v = 0; v < V; v++) {
      if (t === 2 && !fernSlot(v)) continue;
      const target = slotCutout[v] ? cutoutOffsets : solidOffsets;
      target.push((t * V + v) * 20);
    }
  }

  let capacity = 0;
  let inAttr!: THREE.StorageBufferAttribute;
  let shownAttr!: THREE.StorageBufferAttribute;
  let outInstAttr!: THREE.StorageBufferAttribute;
  let outWindAttr!: THREE.StorageBufferAttribute;
  let cullPass!: ComputePass;
  let cutoutGeo!: THREE.BufferGeometry;
  let solidGeo!: THREE.BufferGeometry;
  let cutoutMat!: THREE.MeshBasicNodeMaterial;
  let solidMat!: THREE.MeshBasicNodeMaterial;
  let cutoutMesh!: THREE.Mesh;
  let solidMesh!: THREE.Mesh;

  const setSharedAttrs = (g: THREE.BufferGeometry) => {
    g.setAttribute("position", meshData.posAttr);
    g.setAttribute("normal", meshData.normAttr);
    g.setAttribute("uv", meshData.uvAttr);
    g.setAttribute("aFloraPart", meshData.partAttr);
    g.setAttribute("aFloraPivot", meshData.pivotAttr);
    g.setAttribute("aFloraSkin", meshData.skinAttr);
    g.setAttribute("aFloraAo", meshData.aoAttr);
    g.setIndex(meshData.indexAttr);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
  };

  const ensureSharedGeometries = () => {
    if (cutoutGeo) return;
    cutoutGeo = new THREE.BufferGeometry();
    setSharedAttrs(cutoutGeo);
    cutoutGeo.setIndirect(drawArgs, cutoutOffsets);
    solidGeo = new THREE.BufferGeometry();
    setSharedAttrs(solidGeo);
    solidGeo.setIndirect(drawArgs, solidOffsets);
  };

  const world = options.world;

  const buildMaterial = (isCutout: boolean, outInstR: THREE.StorageBufferNode<"vec4">, outWindR: THREE.StorageBufferNode<"vec4">) => {
    const mat = new THREE.MeshBasicNodeMaterial({
      side: THREE.DoubleSide,
      fog: !world?.air,
      alphaToCoverage: isCutout,
    });
    if (isCutout) keepAlphaWhole(mat);
    mat.name = isCutout ? "flora-cutout" : "flora-solid";

    const aPos = outInstR.element(instanceIndex.mul(uint(2))).toConst();
    const aMeta = outInstR.element(instanceIndex.mul(uint(2)).add(uint(1))).toConst();
    const aWind = outWindR.element(instanceIndex).toConst();
    const aPart = attribute("aFloraPart", "vec2") as unknown as Vec2;
    const aPivot = attribute("aFloraPivot", "vec3") as unknown as Vec3;
    const aSkin = attribute("aFloraSkin", "vec4") as unknown as Vec4;
    const aAo = attribute("aFloraAo", "vec4") as unknown as Vec4;
    const spIdx = int(aPos.w.add(0.5)).toConst();

    const folNode = (uFoliage.element(spIdx) as unknown as Vec4).toConst();
    const baseNode = (uBase.element(spIdx) as unknown as Vec4).toConst();
    const accNode = (uAccent.element(spIdx) as unknown as Vec4).toConst();
    const trNode = (uTraits.element(spIdx) as unknown as Vec4).toConst();
    const specMeta = (uSpecMeta.element(spIdx) as unknown as Vec4).toConst();
    const archId = specMeta.x.toConst();
    const archIdxU = uint(archId.add(0.5));
    const maxBendScaleV = specMeta.w;
    const bellPendGainV = specMeta.z;

    const seasV = evalSeasonGpu(trNode.x, uFrustum.w);
    const rawP = positionGeometry as unknown as Vec3;
    const rawN = attribute("normal", "vec3") as unknown as Vec3;
    const vBaseWorld = vec3(aPos.x, aPos.y, aPos.z);
    const instAway = length(vBaseWorld.sub(uCamPos));
    const lodDistEff = uLodDist.mul(select(uShadowPass.greaterThan(0.5), float(0.45), float(1.0)));
    const lodFold = smoothstep(lodDistEff.mul(0.65), lodDistEff.mul(1.28), instAway);
    const isTier1 = aWind.y.greaterThan(0.5);
    const isTier2 = aWind.y.greaterThan(1.5);
    const isFernSp = specMeta.y.greaterThan(FERN_BIT - 0.5);
    const isFernPart = aPart.x.greaterThan(FERN_BLADE_KIND - 0.5);
    const maxRangeV = trNode.w.mul(uDetail.x);
    const split1 = lodDistEff.mul(select(isFernSp, float(FERN_SPLITS[0]), float(1)));
    const split2 = lodDistEff.mul(FERN_SPLITS[1]);
    const lodSplit = smoothstep(split1.mul(0.84), split1.mul(1.16), instAway);
    const farKeep = float(1).sub(smoothstep(maxRangeV.mul(0.84), maxRangeV, instAway));
    const splitKeep = lodSplit.mul(farKeep);
    const farSplitKeep = select(isFernSp, smoothstep(split2.mul(0.84), split2.mul(1.16), instAway).mul(farKeep), float(0));
    const shareLo = select(isTier2, float(0), select(isTier1, farSplitKeep, splitKeep));
    const shareHi = select(isTier2, farSplitKeep, select(isTier1, splitKeep, farKeep));

    let localP = rawP;
    let localN = rawN;
    let localBent = vec3(aAo.y, aAo.z, aAo.w) as Vec3;
    let activeMul: Float = float(1);
    const basePartIdx = floor(mod(aPart.y, float(10.0)).add(0.02));
    const partActive = step(basePartIdx, folNode.w.sub(0.5));

    if (isCutout) {
      // `cushion` (0), `rosette` (1), `forb` (2), `epiphyte` (6)
      const isCushion = archId.lessThan(0.5);
      const isRosette = archId.greaterThan(0.5).and(archId.lessThan(1.5));
      const isForb = archId.greaterThan(1.5).and(archId.lessThan(2.5));

      // Cushion sprig LOD tuck: only tuck fine tier-0 sprigs slightly approaching handoff; never squash tier-1 cards!
      const isSprigV = step(float(0.5), aPart.x).mul(step(aPart.x, float(1.5)));
      const tuckAmt = select(isTier1, float(0), lodFold.mul(0.18));
      const yScaleC = mix(float(1), float(1).sub(tuckAmt), isSprigV);
      const xzScaleC = mix(float(1), float(1).sub(tuckAmt.mul(0.5)), isSprigV);

      // Rosette architectural posture for ladyFern (`pKind == 1` & `arch` in `0.5..0.62`)
      const isLadyFernV = step(float(0.5), trNode.y)
        .mul(step(trNode.y, float(1.5)))
        .mul(step(float(0.501), baseNode.w))
        .mul(step(baseNode.w, float(0.619)))
        .mul(step(accNode.w, float(0.699)));
      const isBladePart = step(float(0.5), aPart.x).mul(step(aPart.x, float(1.5)));
      const xzMulR = mix(float(1), float(0.98), isLadyFernV.mul(isBladePart));
      const yMulR = mix(float(1), float(1.06), isLadyFernV.mul(isBladePart));

      const pScaleXZ = select(isCushion, xzScaleC, select(isRosette, xzMulR, float(1)));
      const pScaleY = select(isCushion, yScaleC, select(isRosette, yMulR, float(1)));
      localP = vec3(rawP.x.mul(pScaleXZ), rawP.y.mul(pScaleY), rawP.z.mul(pScaleXZ));

      // Active sub-part / flower / berry / drupe / plume gating
      const isFlowerCupV = step(float(1.5), aPart.x).mul(step(aPart.x, float(2.5)));
      const isBerryCushV = step(float(2.5), aPart.x);
      const isBroadCushV = step(float(0.5), trNode.y);
      const showCupC = isBroadCushV.mul(step(float(0.68), accNode.w)).mul(step(float(0.08), seasV.bloom));
      const showBilBerryC = isBroadCushV.mul(step(accNode.w, float(0.68))).mul(step(float(0.55), seasV.scale));
      const showCrowBerryC = float(1).sub(isBroadCushV).mul(step(accNode.w, float(0.35)));
      const showBerryC = max(showBilBerryC, showCrowBerryC);
      const cushionAct = select(isBerryCushV.greaterThan(0.5), showBerryC, select(isFlowerCupV.greaterThan(0.5), showCupC, float(1)));

      const isPlumeOrCulm = step(float(1.5), aPart.x).mul(step(aPart.x, float(3.5)));
      const isRoyalFertileV = step(float(5.5), aPart.x).mul(step(aPart.x, float(6.5)));
      const showCotton = step(trNode.y, float(0.5)).mul(step(float(0.8), accNode.w));
      const rosAct = select(
        isPlumeOrCulm.greaterThan(0.5),
        showCotton.mul(partActive),
        select(isRoyalFertileV.greaterThan(0.5), partActive.mul(float(1).sub(seasV.autumn.mul(0.65))), partActive),
      );

      const isCupV = step(float(1.5), aPart.x).mul(step(aPart.x, float(2.5)));
      const isBellV = step(float(2.5), aPart.x).mul(step(aPart.x, float(3.5)));
      const isDrupeV = step(float(3.5), aPart.x);
      const isBellSp = step(float(0.4), baseNode.w);
      const drupeShow = max(seasV.bloom, seasV.autumn.mul(step(float(0.5), seasV.scale)));
      const forbGate = select(
        isDrupeV.greaterThan(0.5),
        float(1).sub(isBellSp).mul(step(float(0.08), drupeShow)),
        select(
          isBellV.greaterThan(0.5),
          isBellSp.mul(step(float(0.08), seasV.bloom)),
          select(isCupV.greaterThan(0.5), float(1).sub(isBellSp).mul(step(float(0.08), seasV.bloom)).mul(step(float(0.06), accNode.w)), float(1)),
        ),
      );
      const forbAct = partActive.mul(forbGate);

      activeMul = select(isCushion, cushionAct, select(isRosette, rosAct, select(isForb, forbAct, partActive)));
    } else {
      // `fungi` (3), `deadwood` (4), `bracket` (5)
      const isFungi = archId.lessThan(3.5);
      const isBracket = archId.greaterThan(4.5);
      const isAnnulusOrWartV = step(float(2.5), aPart.x);
      const showAnnulus = step(float(0.55), accNode.w).mul(step(baseNode.w, float(0.45)));
      const fungiAct = select(isAnnulusOrWartV.greaterThan(0.5), partActive.mul(showAnnulus), partActive);
      activeMul = select(isFungi, fungiAct, select(isBracket, partActive, float(1)));
    }

    // No two ferns stand alike: each plant leans, opens and drops a frond or two in its own way.
    const fernPose = isCutout ? (fernPosture(aSkin.x, aMeta.w) as Vec4) : vec4(0, 0, 1, 1);
    if (isCutout) activeMul = select(isFernPart, activeMul.mul(fernPose.w), activeMul);

    const yaw = aMeta.z.toConst();
    const cy = cos(yaw).toConst();
    const sy = sin(yaw).toConst();

    // Rotational skeletal skinning + Strouhal flutter + forb bell pendulum.
    const baseArchSlot = archIdxU.mul(uint(FLORA_AMBIENT_SLOTS));
    const isProm = aWind.w.greaterThan(0.5);
    const binF = aWind.x;
    const b0 = uint(floor(binF)).mod(uint(FLORA_AMBIENT_SLOTS));
    const b1 = b0.add(uint(1)).mod(uint(FLORA_AMBIENT_SLOTS));
    const s0 = select(isProm, uint(aWind.x), baseArchSlot.add(b0));
    const s1 = select(isProm, uint(aWind.x), baseArchSlot.add(b1));
    const alphaW = select(isProm, float(0), fract(binF));
    const st0 = mix(boneStateR.element(s0.mul(uint(2))), boneStateR.element(s1.mul(uint(2))), alphaW);
    const st1a = boneStateR.element(s0.mul(uint(2)).add(uint(1)));
    const st1b = boneStateR.element(s1.mul(uint(2)).add(uint(1)));
    const flutterAmpW = mix(st1a.w, st1b.w, alphaW);

    const stiff = trNode.z;
    const shelterW = select(isProm, float(1), aWind.z);
    const chGain = float(0.84).add(sin(aSkin.x.mul(1.73).add(aMeta.w.mul(6.283185))).mul(0.16));
    const windOn = step(float(0.001), maxBendScaleV);
    const flexGain = float(1).sub(stiff.mul(0.88)).mul(shelterW).mul(chGain).mul(windOn);
    const bLocalX = st0.x.mul(cy).add(st0.y.mul(sy)).mul(flexGain);
    const bLocalZ = st0.x.negate().mul(sy).add(st0.y.mul(cy)).mul(flexGain);
    const sWeight = aSkin.y.mul(float(0.45).add(aSkin.y.mul(0.55)));
    const radPre = aMeta.y.mul(activeMul).mul(select(isFernSp, float(2).sub(fernPose.z), float(1)));
    const hPre = aMeta.x.mul(activeMul).mul(select(isFernSp, fernPose.z, float(1)));
    const thingDeform = (evalThingDeformGpu(vBaseWorld, radPre, hPre, archId) as unknown as Vec4).toConst();
    const thingLocalX = thingDeform.x.mul(cy).add(thingDeform.y.mul(sy));
    const thingLocalZ = thingDeform.x.negate().mul(sy).add(thingDeform.y.mul(cy));
    const thingSWeight = select(archId.greaterThan(2.5).and(archId.lessThan(3.5)), clamp(aSkin.y.mul(2.2).add(0.15), float(0), float(1)), sWeight);
    const windStep = vec2(bLocalX.mul(sWeight).add(thingLocalX.mul(thingSWeight)), bLocalZ.mul(sWeight).add(thingLocalZ.mul(thingSWeight)));
    const bendStep = isCutout ? (select(isFernPart, windStep.add(fernPose.xy.mul(aSkin.y)), windStep) as Vec2) : windStep;

    const arm0 = localP.sub(aPivot);
    const bentArm = rotateByBendVecGpu(arm0, bendStep);
    let skinnedPos = aPivot.add(bentArm) as Vec3;
    let skinnedNorm = rotateByBendVecGpu(localN, bendStep) as Vec3;
    let skinnedBent = rotateByBendVecGpu(localBent, bendStep) as Vec3;

    if (isCutout) {
      const isBell = bellPendGainV.greaterThan(0.01).and(aSkin.w.greaterThan(0.25));
      const hingeBent = rotateByBendVecGpu(aPivot, bendStep);
      const velLX = st0.z.mul(cy).add(st0.w.mul(sy)).mul(flexGain);
      const velLZ = st0.z.negate().mul(sy).add(st0.w.mul(cy)).mul(flexGain);
      const bellT = clamp(aSkin.w.sub(0.5).mul(2.0), float(0), float(1));
      const pendAngle = vec2(
        bendStep.x.add(velLX.mul(0.55 * 0.08)).mul(bellT),
        bendStep.y.add(velLZ.mul(0.55 * 0.08)).mul(bellT),
      );
      const bellPos = hingeBent.add(rotateByBendVecGpu(arm0, pendAngle));
      const bellNorm = rotateByBendVecGpu(localN, pendAngle);
      const bellBent = rotateByBendVecGpu(localBent, pendAngle);
      skinnedPos = select(isBell, bellPos, skinnedPos) as Vec3;
      skinnedNorm = select(isBell, bellNorm, skinnedNorm) as Vec3;
      skinnedBent = select(isBell, bellBent, skinnedBent) as Vec3;
    }

    const flutterPhaseOff = st1a.y.add(aSkin.x.mul(2.1)).add(aMeta.w.mul(6.283185));
    const flutterWave = sin(flutterPhaseOff).mul(flutterAmpW).mul(aSkin.z).mul(clamp(aSkin.y.mul(1.5), float(0), float(1))).mul(flexGain);
    const bentP = skinnedPos.add(skinnedNorm.mul(flutterWave.mul(0.28))).add(vec3(0, flutterWave.mul(0.14), 0));
    const bentN = normalize(skinnedNorm);
    const bentB = normalize(skinnedBent);
    const activeBendOrThing = maxBendScaleV.greaterThan(0.001).or(isFernPart).or(length(vec2(thingDeform.x, thingDeform.y)).greaterThan(1e-4));
    localP = select(activeBendOrThing, bentP, localP) as Vec3;
    localN = select(activeBendOrThing, bentN, localN) as Vec3;
    localBent = select(activeBendOrThing, bentB, localBent) as Vec3;

    const rad = radPre;
    const h = hPre.mul(thingDeform.z).mul(thingDeform.w);
    const isDeadwood = archId.greaterThan(3.5).and(archId.lessThan(4.5));

    const sx = localP.x.mul(rad);
    const syH = localP.y.mul(h);
    const sz = isCutout ? localP.z.mul(rad) : localP.z.mul(select(isDeadwood, h, rad));

    const rx = sx.mul(cy).sub(sz.mul(sy));
    const rz = sx.mul(sy).add(sz.mul(cy));
    // Inverse-transpose normal transform accounting for anisotropic `(rad, h, szScale)` scaling.
    const safeRad = max(rad, float(1e-4));
    const safeH = max(h, float(1e-4));
    const zScaleN = isCutout ? safeH : select(isDeadwood, safeRad, safeH);
    const invNLocal = vec3(localN.x.mul(safeH), localN.y.mul(safeRad), localN.z.mul(zScaleN));
    const invBLocal = vec3(localBent.x.mul(safeH), localBent.y.mul(safeRad), localBent.z.mul(zScaleN));
    const nrx = invNLocal.x.mul(cy).sub(invNLocal.z.mul(sy));
    const nrz = invNLocal.x.mul(sy).add(invNLocal.z.mul(cy));
    const brx = invBLocal.x.mul(cy).sub(invBLocal.z.mul(sy));
    const brz = invBLocal.x.mul(sy).add(invBLocal.z.mul(cy));

    const instXZ = vec2(aPos.x, aPos.z);
    const alignW = isCutout
      ? select(archId.lessThan(0.5), float(0.65), float(0))
      : select(isDeadwood, float(0.92), float(0));
    const upVec = world?.height
      ? normalize(mix(vec3(0, 1, 0), world.height(instXZ).normal, alignW))
      : vec3(0, 1, 0);
    const tangentX = normalize(cross(upVec, vec3(0, 0, 1)).add(vec3(1e-4, 0, 0)));
    const tangentZ = cross(tangentX, upVec);
    const alignedPos = tangentX.mul(rx).add(upVec.mul(syH)).add(tangentZ.mul(rz));
    const alignedNormRaw = normalize(tangentX.mul(nrx).add(upVec.mul(invNLocal.y)).add(tangentZ.mul(nrz)));
    const alignedBent = normalize(tangentX.mul(brx).add(upVec.mul(invBLocal.y)).add(tangentZ.mul(brz)));
    const lobeCenter = upVec.mul(h.mul(0.25));
    const lobeDir = normalize(alignedPos.sub(lobeCenter).add(upVec.mul(0.06)));
    const bulgeDir = normalize(mix(alignedNormRaw, upVec, float(0.45)).add(vec3(0, 0.02, 0)));
    const isCushV = archId.lessThan(0.5);
    const isRosV = archId.greaterThan(0.5).and(archId.lessThan(1.5)).and(aPart.x.lessThan(2.5).or(aPart.x.greaterThan(3.5)));
    const isEpiV = archId.greaterThan(5.5);
    const realLobe = isCutout ? select(isCushV, float(0.2), select(isRosV, float(0.1), select(isEpiV, float(0.08), float(0)))) : float(0);
    const effLobe = max(uStyleB.x, realLobe.mul(uScanOn));
    const alignedNorm = normalize(mix(mix(alignedNormRaw, lobeDir, effLobe), bulgeDir, uStyleB.y.mul(0.65)));

    const worldPos = vBaseWorld.add(alignedPos);
    const hoistedPos = Fn(() => {
      for (const n of [aPos, aMeta, aWind, spIdx, folNode, baseNode, accNode, trNode, specMeta, archId, yaw, cy, sy, thingDeform]) {
        n.toStack();
      }
      return worldPos;
    })() as unknown as Vec3;
    mat.positionNode = hoistedPos;

    const tag = isCutout ? "C" : "S";
    const vWorldPos = varying(worldPos, `vFloraWPos_${tag}`) as unknown as Vec3;
    const vWorldNorm = varying(alignedNorm, `vFloraWNorm_${tag}`) as unknown as Vec3;
    const vAoBent = varying(vec4(clamp(aAo.x, float(0.05), float(1)), alignedBent), `vFloraAo_${tag}`) as unknown as Vec4;
    const vUv = varying(isCutout ? fern.sheetUv(uv() as unknown as Vec2, aPart.x) : uv(), `vFloraUv_${tag}`) as unknown as Vec2;
    const vPart = varying(aPart, `vFloraPart_${tag}`) as unknown as Vec2;
    const isGroundArchV = isCutout ? archId.lessThan(5.5) : archId.lessThan(4.5);
    const localGroundH = select(isGroundArchV, clamp(localP.y, float(0), float(1)), float(1));
    const vLodGround = varying(vec4(lodFold, localGroundH, shareLo, shareHi), `vFloraLod_${tag}`) as unknown as Vec4;
    const vMeta = varying(vec4(aMeta.w, seasV.bloom, seasV.autumn, trNode.y), `vFloraMeta_${tag}`) as unknown as Vec4;
    const vFoliage = varying(vec4(folNode.x, folNode.y, folNode.z, accNode.w), `vFloraFol_${tag}`) as unknown as Vec4;
    const vBase = varying(vec4(baseNode.x, baseNode.y, baseNode.z, trNode.z), `vFloraBase_${tag}`) as unknown as Vec4;
    const vAccent = varying(vec4(accNode.x, accNode.y, accNode.z, baseNode.w), `vFloraAcc_${tag}`) as unknown as Vec4;
    const normRel = vec2(alignedPos.x, alignedPos.z).div(max(rad, float(0.05)));
    const vKind = varying(vec4(archId, select(isGroundArchV, float(1), float(0)), normRel.x, normRel.y), `vFloraKind_${tag}`) as unknown as Vec4;

    mat.colorNode = Fn(() => {
      const vLodFold = vLodGround.x;
      const vGroundH = vLodGround.y;
      const vShareLo = vLodGround.z;
      const vShareHi = vLodGround.w;
      const pKind = vPart.x;
      const seedF = vMeta.x;
      const bloomAmt = vMeta.y;
      const autumnAmt = vMeta.z;
      const isPinnate = vMeta.w;
      const accShare = vFoliage.w;
      const stiffFrag = vBase.w;
      const archParam = vAccent.w;
      const fArch = vKind.x;
      const isGroundArchF = vKind.y;
      const crownRelXZ = vec2(vKind.z, vKind.w);

      // Screen-space integer hash in [0, 1) for artifact-free stochastic LOD crossfade.
      const sxU = uint(screenCoordinate.x);
      const syU = uint(screenCoordinate.y);
      const h0 = bitXor(sxU.mul(uint(0x27d4eb2d)), syU.mul(uint(0x165667b1)));
      const h1 = bitXor(h0, shiftRight(h0, uint(15))).mul(uint(0x2c1b3c6d));
      const h2 = bitXor(h1, shiftRight(h1, uint(12)));
      const pxShare = fract(float(h2.bitAnd(uint(0xffff))).div(65536).add(uPattern));

      // Compute derivatives uniformly BEFORE any conditional control flow / Discard.
      const uvDx = max(fwidth(vUv.x), float(1e-4));
      const uvDy = max(fwidth(vUv.y), float(1e-4));
      const aaUv = max(uvDx, uvDy);
      const dp1 = dFdx(vWorldPos).toConst();
      const dp2 = dFdy(vWorldPos).toConst();
      const duv1 = dFdx(vUv).toConst();
      const duv2 = dFdy(vUv).toConst();

      const folCol = vec3(vFoliage.x, vFoliage.y, vFoliage.z);
      const baseCol = vec3(vBase.x, vBase.y, vBase.z);
      const accCol = vec3(vAccent.x, vAccent.y, vAccent.z);

      const toLin = (rgb: Vec3) => pow(max(rgb, vec3(0, 0, 0)), vec3(2.2, 2.2, 2.2));
      const scanLum = (rgb: Vec3) => dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      const tintScan = (texLin: Vec3, targetCol: Vec3, weight: Float) => {
        const lumRel = clamp(float(0.96).add(scanLum(texLin).sub(0.11).mul(2.15)), float(0.62), float(1.46));
        return mix(texLin, targetCol.mul(lumRel), weight);
      };
      // Photographic grading: harmonize overall exposure/tint toward target while keeping local multi-hue scan detail intact.
      const gradeScan = (texLin: Vec3, targetCol: Vec3, tintAmt: Float, gain: Float = float(1)) => {
        const lTex = max(scanLum(texLin), float(0.015));
        const lTgt = max(scanLum(targetCol), float(0.02));
        const ratio = mix(float(1), clamp(lTgt.div(lTex), float(0.74), float(1.32)), tintAmt);
        const hueBias = mix(vec3(1, 1, 1), targetCol.div(lTgt), tintAmt.mul(0.22));
        return texLin.mul(ratio).mul(hueBias).mul(gain);
      };

      const cohort = floor(vPart.y.mul(0.1).add(0.01));
      const partOnes = mod(vPart.y, float(10));
      const isJuvCohort = cohort.greaterThan(0.5).and(cohort.lessThan(1.5));
      const isSenCohort = cohort.greaterThan(1.5).and(cohort.lessThan(2.5));
      const isSpecialCohort = cohort.greaterThan(2.5);
      const bioNoise = sin(vWorldPos.x.mul(14.3).add(vWorldPos.z.mul(11.7)).add(seedF.mul(6.283)))
        .mul(cos(vWorldPos.z.mul(9.1).sub(vWorldPos.y.mul(13.2))))
        .mul(0.085);

      const isFront = select(frontFacing, float(1), float(0));
      const isBackFace = float(1).sub(isFront);
      const tone = float(0.91).add(seedF.mul(0.2));
      const albedo = folCol.mul(tone).toVar();
      const alphaOut = float(1).toVar();
      const nrmShift = vec2(0, 0).toVar();
      const transBoost = float(0.45).toVar();
      const glossBoost = float(0).toVar();
      const pubescence = float(0).toVar();
      const texRough = float(0.68).toVar();
      /** How much light a fern's blade lets through (0 on everything else). */
      const through = float(0).toVar();
      const scanActive = uScanOn.greaterThan(0.5);

      if (isCutout) {
        // Compute atlas cell & UV uniformly BEFORE branching or discarding (WGSL derivative uniformity).
        const isCush = fArch.lessThan(0.5);
        const isRos = fArch.greaterThan(0.5).and(fArch.lessThan(1.5));
        const isForb = fArch.greaterThan(1.5).and(fArch.lessThan(2.5));

        const isBroadCushion = isPinnate.greaterThan(0.5);
        const isBilberryCush = isBroadCushion.and(accShare.lessThanEqual(0.68));
        const isCistusCush = isBroadCushion.and(accShare.greaterThan(0.68));
        const isCrowberryCush = isBroadCushion.not().and(accShare.lessThan(0.4));

        const isCushBerry = pKind.greaterThan(2.5);
        const isCushFlower = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
        const isCushStem = pKind.lessThan(0.5);
        const cushFolCell = select(
          isCistusCush,
          float(FLORA_ATLAS_CELLS.cistusFoliage),
          select(isBilberryCush.or(isCrowberryCush), float(FLORA_ATLAS_CELLS.bilberryFoliage), float(FLORA_ATLAS_CELLS.heatherSprig)),
        );
        const cushCell = select(
          isCushStem,
          float(FLORA_ATLAS_CELLS.barkMossPolypore),
          select(
            isCushBerry,
            float(FLORA_ATLAS_CELLS.cloudberryFlowerFruit),
            select(isCushFlower, float(FLORA_ATLAS_CELLS.cistusBlossom), cushFolCell),
          ),
        );
        const cushSlot = floor(partOnes.add(0.01));
        const sprigU0 = select(cushSlot.lessThan(0.5), float(0.11), select(cushSlot.lessThan(1.5), float(0.37), float(0.63)));
        const singleSprigUv = vec2(sprigU0.add(vUv.x.mul(0.26)), float(0.05).add(vUv.y.mul(0.90)));
        const cistusScanUv = vec2(float(0.29).add(vUv.x.mul(0.40)), float(0.05).add(vUv.y.mul(0.89)));
        const bilSingleParity = step(float(2.99), partOnes);
        const bilSingleU = select(bilSingleParity.greaterThan(0.5), float(0.35).sub(vUv.x.mul(0.14)), float(0.21).add(vUv.x.mul(0.14)));
        const bilSingleUv = vec2(bilSingleU, float(0.75).add(vUv.y.mul(0.18)));
        const bilberryScanUv = select(
          partOnes.greaterThan(1.9),
          bilSingleUv,
          vec2(float(0.04).add(vUv.x.mul(0.45)), float(0.06).add(vUv.y.mul(0.88))),
        );
        const crowberryScanUv = vec2(float(0.51).add(vUv.x.mul(0.44)), float(0.06).add(vUv.y.mul(0.88)));
        const cushFolScanUv = select(
          isCistusCush,
          cistusScanUv,
          select(isBilberryCush, bilberryScanUv, select(isCrowberryCush, crowberryScanUv, singleSprigUv)),
        );
        const cistusBlossomUv = vec2(float(0.14).add(vUv.x.mul(0.72)), float(0.10).add(vUv.y.mul(0.80)));
        const cushBerryUv = vec2(select(isBilberryCush, float(0.08), float(0.56)).add(vUv.x.mul(0.36)), float(0.56).add(vUv.y.mul(0.36)));
        const stemUv = vec2(float(0.04).add(fract(vUv.x.mul(1.4).add(seedF.mul(0.5))).mul(0.40)), float(0.04).add(fract(vUv.y.mul(2.4).add(seedF.mul(0.3))).mul(0.92)));
        const cushActiveUv = select(isCushStem, stemUv, select(isCushBerry, cushBerryUv, select(isCushFlower, cistusBlossomUv, cushFolScanUv)));
        const cushUv = select(scanActive, cushActiveUv, select(isCushStem, stemUv, vUv));

        const isFern = isPinnate.greaterThan(0.5).and(isPinnate.lessThan(1.5));
        const isStrap = isPinnate.greaterThan(1.5);
        const isBrackenRos = isFern.and(archParam.greaterThan(0.62));
        const isRosStem = pKind.lessThan(0.5);
        const isRosCulm = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
        const isRosPlume = pKind.greaterThan(2.5).and(pKind.lessThan(3.5));
        const isRosSword = pKind.greaterThan(3.5).and(pKind.lessThan(4.5));
        const isRosRoyal = pKind.greaterThan(4.5).and(pKind.lessThan(6.5));
        const isRosRoyalSp = pKind.greaterThan(5.5).and(pKind.lessThan(6.5));
        const isRosSwordPinna = pKind.greaterThan(6.5).and(pKind.lessThan(7.5));
        const isRosLadyPinna = pKind.greaterThan(7.5);
        const rosFolCell = select(
          isStrap,
          float(FLORA_ATLAS_CELLS.hartstongueStrap),
          select(
            isFern,
            select(isBrackenRos, float(FLORA_ATLAS_CELLS.brackenPinna), float(FLORA_ATLAS_CELLS.ladyFernFrond)),
            float(FLORA_ATLAS_CELLS.sedgeBlade),
          ),
        );
        const rosCell = select(
          isRosStem,
          select(isSenCohort, float(FLORA_ATLAS_CELLS.barkMossPolypore), float(FLORA_ATLAS_CELLS.fernCrozierStipe)),
          select(
            isRosCulm,
            float(FLORA_ATLAS_CELLS.herbaceousStalk),
            select(
              isRosPlume,
              float(FLORA_ATLAS_CELLS.cottonGrassPlume),
              select(
                isRosSword.or(isRosSwordPinna),
                float(FLORA_ATLAS_CELLS.swordFernFrond),
                select(isRosLadyPinna, float(FLORA_ATLAS_CELLS.ladyFernFrond), select(isRosRoyal, float(FLORA_ATLAS_CELLS.royalFernFrond), rosFolCell)),
              ),
            ),
          ),
        );
        const ladyUv = vec2(float(0.016).add(vUv.x.mul(0.32)), float(0.031).add(vUv.y.mul(0.938)));
        const brackenUv = vec2(float(0.04).add(vUv.x.mul(0.92)), float(0.04).add(vUv.y.mul(0.92)));
        const swordUv = vec2(float(0.016).add(vUv.x.mul(0.32)), float(0.031).add(vUv.y.mul(0.938)));
        const fernPinnaUv = vec2(float(0.402).add(vUv.x.mul(0.571)), vUv.y);
        const strapScanUv = vec2(float(0.39).add(vUv.x.mul(0.22)), float(0.04).add(vUv.y.mul(0.92)));
        const sedgeSlot = mod(floor(partOnes.add(0.1)), float(4));
        const sedgeU0 = select(
          sedgeSlot.lessThan(0.5),
          float(0.185),
          select(sedgeSlot.lessThan(1.5), float(0.405), select(sedgeSlot.lessThan(2.5), float(0.615), float(0.825))),
        );
        const sedgeStripUv = vec2(sedgeU0.add(vUv.x.mul(0.016)), float(0.12).add(vUv.y.mul(0.54)));
        const plumeScanUv = vec2(float(0.11).add(vUv.x.mul(0.78)), float(0.11).add(vUv.y.mul(0.77)));
        const royalSterileUv = vec2(float(0.03).add(vUv.x.mul(0.47)), float(0.04).add(vUv.y.mul(0.92)));
        const royalSporUv = vec2(float(0.51).add(vUv.x.mul(0.44)), float(0.04).add(vUv.y.mul(0.90)));
        const rosStemUv = select(
          isSenCohort,
          vec2(float(0.04).add(vUv.x.mul(0.40)), float(0.04).add(vUv.y.mul(0.40))),
          vec2(fract(vUv.x.mul(1.5).add(seedF)), fract(vUv.y.mul(2.4))),
        );
        const rosCulmUv = vec2(fract(vUv.x), fract(vUv.y.mul(3.0)));
        const rosActiveUv = select(
          isRosStem,
          rosStemUv,
          select(
            isRosCulm,
            rosCulmUv,
            select(
              isRosPlume,
              plumeScanUv,
              select(
                isRosSwordPinna.or(isRosLadyPinna),
                fernPinnaUv,
                select(
                  isRosSword,
                  swordUv,
                  select(
                    isRosRoyalSp,
                    royalSporUv,
                    select(
                      isRosRoyal,
                      royalSterileUv,
                      select(isStrap, strapScanUv, select(isBrackenRos, brackenUv, select(isFern, ladyUv, sedgeStripUv))),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        const rosProcUv = select(
          isRosSwordPinna.or(isRosLadyPinna),
          fernPinnaUv,
          select(
            isRosSword,
            swordUv,
            select(isFern.and(isBrackenRos.not()).and(pKind.greaterThan(0.5)).and(pKind.lessThan(1.5)), ladyUv, vUv),
          ),
        );
        const rosUv = select(scanActive, rosActiveUv, rosProcUv);

        const isRamsons = archParam.lessThan(0.295);
        const isSorrel = archParam.greaterThanEqual(0.295).and(archParam.lessThan(0.312));
        const isCloud = archParam.greaterThanEqual(0.312).and(archParam.lessThan(0.335));
        const isAnem = archParam.greaterThanEqual(0.335).and(archParam.lessThan(0.4));
        const isFoxg = accShare.greaterThan(0.92);
        const isForbLeaf = pKind.lessThan(0.5);
        const isForbStalk = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
        const isForbCup = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
        const isForbBell = pKind.greaterThan(2.5).and(pKind.lessThan(3.5));

        const forbLeafCell = select(
          isSpecialCohort,
          float(FLORA_ATLAS_CELLS.barkMossPolypore),
          select(
            isFoxg,
            float(FLORA_ATLAS_CELLS.foxgloveLeaf),
            select(
              isSorrel,
              float(FLORA_ATLAS_CELLS.woodSorrelLeaf),
              select(isAnem.or(isCloud), float(FLORA_ATLAS_CELLS.anemoneCloudberryLeaf), float(FLORA_ATLAS_CELLS.bluebellRamsonsLeaf)),
            ),
          ),
        );
        const forbCupCell = select(isRamsons.or(isSorrel), float(FLORA_ATLAS_CELLS.ramsonsSorrelFlower), float(FLORA_ATLAS_CELLS.anemoneStarFlower));
        const forbBellCell = select(isFoxg, float(FLORA_ATLAS_CELLS.foxgloveBell), float(FLORA_ATLAS_CELLS.bluebellCorolla));
        const forbCell = select(
          isForbLeaf,
          forbLeafCell,
          select(
            isForbStalk,
            float(FLORA_ATLAS_CELLS.herbaceousStalk),
            select(isForbCup, forbCupCell, select(isForbBell, forbBellCell, float(FLORA_ATLAS_CELLS.cloudberryFlowerFruit))),
          ),
        );

        const foxLeafUv = vec2(float(0.26).add(vUv.x.mul(0.48)), float(0.04).add(vUv.y.mul(0.92)));
        const blueLeafUv = vec2(float(0.18).add(vUv.x.mul(0.04)), float(0.08).add(vUv.y.mul(0.84)));
        const ramLeafUv = vec2(float(0.61).add(vUv.x.mul(0.27)), float(0.05).add(vUv.y.mul(0.90)));
        const anemLeafUv = vec2(float(0.03).add(vUv.x.mul(0.46)), float(0.29).add(vUv.y.mul(0.48)));
        const cloudLeafUv = vec2(float(0.51).add(vUv.x.mul(0.45)), float(0.23).add(vUv.y.mul(0.54)));
        const sorrelLeafUv = vec2(float(0.523).add(vUv.x.mul(0.453)), float(0.094).add(vUv.y.mul(0.812)));
        const mossCollarUv = vec2(float(0.56).add(vUv.x.mul(0.38)), float(0.56).add(vUv.y.mul(0.38)));
        const forbLeafScanUv = select(
          isSpecialCohort,
          mossCollarUv,
          select(
            isFoxg,
            foxLeafUv,
            select(isSorrel, sorrelLeafUv, select(isCloud, cloudLeafUv, select(isAnem, anemLeafUv, select(isRamsons, ramLeafUv, blueLeafUv)))),
          ),
        );
        const anemPetalUv = vec2(float(0.32).add(vUv.x.mul(0.36)), float(0.12).add(vUv.y.mul(0.76)));
        const ramPetalUv = vec2(float(0.14).add(vUv.x.mul(0.23)), float(0.10).add(vUv.y.mul(0.80)));
        const sorrelPetalUv = vec2(float(0.51).add(vUv.x.mul(0.38)), float(0.16).add(vUv.y.mul(0.68)));
        const forbCupUv = select(isRamsons, ramPetalUv, select(isSorrel, sorrelPetalUv, anemPetalUv));
        const mirrorBellU = float(0.07).add(abs(vUv.x.sub(0.5)).mul(1.72));
        const forbBellUv = vec2(mirrorBellU, float(0.04).add(vUv.y.mul(0.92)));
        const forbDrupeUv = vec2(float(0.08).add(vUv.x.mul(0.84)), float(0.06).add(vUv.y.mul(0.36)));
        const forbStalkUv = vec2(fract(vUv.x), fract(vUv.y.mul(2.8)));
        const forbUv = select(
          scanActive,
          select(
            isForbLeaf,
            forbLeafScanUv,
            select(isForbStalk, forbStalkUv, select(isForbCup, forbCupUv, select(isForbBell, forbBellUv, forbDrupeUv))),
          ),
          vUv,
        );

        const isIvy = archParam.lessThan(0.5);
        const epiFolCell = select(isIvy, float(FLORA_ATLAS_CELLS.climbingIvyLeaf), float(FLORA_ATLAS_CELLS.beardLichenThallus));
        const epiCell = select(pKind.greaterThan(0.5), epiFolCell, float(FLORA_ATLAS_CELLS.barkMossPolypore));
        const ivyParity = mod(floor(partOnes.add(0.1)), float(2));
        const ivyScanUv = vec2(
          select(ivyParity.lessThan(0.5), float(0.04), float(0.51)).add(vUv.x.mul(0.45)),
          float(0.16).add(vUv.y.mul(0.69)),
        );
        const usneaColSlot = mod(floor(partOnes.add(0.05)), float(4));
        const usneaU0 = float(0.22).add(usneaColSlot.mul(0.115));
        const usneaScanUv = vec2(usneaU0.add(vUv.x.mul(0.21)), clamp(vUv.y, float(0.04), float(0.87)));
        const epiStemUv = vec2(float(0.04).add(fract(vUv.x).mul(0.40)), float(0.04).add(fract(vUv.y.mul(2.0)).mul(0.92)));
        const epiUv = select(
          scanActive,
          select(pKind.greaterThan(0.5), select(isIvy, ivyScanUv, usneaScanUv), epiStemUv),
          vUv,
        );

        // (Kept, both: what is chosen here is asked for in many places, and unkept it was worked out again in each, two megabytes of program.)
        const targetCell = select(isCush, cushCell, select(isRos, rosCell, select(isForb, forbCell, epiCell))).toVar();
        const targetUv = select(isCush, cushUv, select(isRos, rosUv, select(isForb, forbUv, epiUv))).toVar();

        // Uniform texture sample pair strictly BEFORE any Discard.
        const tex = sampleAtlasNode(targetCell, targetUv).toVar();
        const nrmTex = sampleNormalNode(targetCell, targetUv).toVar();
        const texLin = toLin(tex.rgb).toVar();
        const isMaskCellCut = targetCell.lessThan(0.5).or(targetCell.greaterThan(30.5).and(targetUv.x.lessThan(0.5)));
        texRough.assign(select(scanActive, select(isMaskCellCut, float(0.74), clamp(nrmTex.a, float(0.14), float(0.98))), float(0.66)));

        // Dual-tier stochastic LOD crossfade & smooth distance melt.
        Discard(pxShare.lessThan(vShareLo).or(pxShare.greaterThanEqual(vShareHi)));

        If(pKind.greaterThan(FERN_BLADE_KIND - 0.5), () => {
          const leaf = fern.shade({ kind: pKind, uv: vUv, dx: duv1, dy: duv2, cohort, ones: partOnes, seed: seedF, autumn: autumnAmt, fol: folCol, height: vGroundH, on: uScanOn });
          albedo.assign(leaf.albedo);
          alphaOut.assign(leaf.alpha);
          nrmShift.assign(leaf.bump);
          texRough.assign(leaf.rough);
          glossBoost.assign(leaf.gloss);
          through.assign(leaf.through);
          Discard(alphaOut.lessThan(0.06));
        }).ElseIf(isCush, () => {
          const isBerryC = pKind.greaterThan(2.5);
          const isFlowerCup = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
          const isSprig = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
          If(isBerryC, () => {
            // Glaucous indigo-blue bilberries with delicate wax bloom vs glossy jet-black crowberries.
            const waxBloom = smoothstep(float(0.15), float(0.85), sin(vUv.y.mul(Math.PI)));
            const bilCol = mix(vec3(0.032, 0.042, 0.115), vec3(0.16, 0.22, 0.36), waxBloom.mul(0.36));
            const crowCol = vec3(0.016, 0.016, 0.024);
            const scBerry = select(
              isBilberryCush,
              tintScan(texLin, bilCol, float(0.86)),
              tintScan(texLin, crowCol, float(0.92)),
            );
            albedo.assign(select(scanActive, scBerry, select(isBilberryCush, bilCol, crowCol)).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.2).mul(uScanOn));
            transBoost.assign(float(0.14));
            glossBoost.assign(select(isBilberryCush, float(0.18), float(0.38)));
          });
          If(isFlowerCup, () => {
            const isStamen = vUv.y.lessThan(0.11);
            const petalHalfW = sin(pow(clamp(vUv.y, float(0.06), float(1)), float(0.58)).mul(2.88).add(0.18));
            const petalDist = abs(vUv.x.sub(0.5)).mul(1.94);
            const procCut = isStamen.not().and(petalDist.greaterThan(petalHalfW.add(aaUv)));
            const scanCut = isStamen.not().and(tex.a.lessThan(0.24));
            Discard(select(scanActive, scanCut, procCut));
            const petalSoft = clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.6), float(0.12))).add(0.5), float(0), float(1));
            alphaOut.assign(select(scanActive.and(isStamen.not()), petalSoft, float(1)));
            const crinkle = float(0.91).add(sin(vUv.x.sub(0.5).mul(32.0)).mul(0.09));
            const spot = smoothstep(float(0.14), float(0.28), vUv.y).mul(smoothstep(float(0.46), float(0.24), vUv.y));
            const basalEye = mix(vec3(0.48, 0.14, 0.24), accCol.mul(0.84), smoothstep(float(0.12), float(0.32), vUv.y));
            const throatBlush = mix(basalEye, mix(accCol, vec3(0.99, 0.96, 0.94), float(0.24)), smoothstep(float(0.22), float(0.88), vUv.y));
            const stamenCol = vec3(0.92, 0.70, 0.12).mul(float(0.88).add(sin(vUv.x.mul(36)).mul(0.12)));
            const blossomBase = mix(throatBlush.mul(crinkle), throatBlush.mul(0.94), spot.mul(0.2));
            const scPetal = gradeScan(texLin, accCol, float(0.24), float(1.06));
            albedo.assign(select(isStamen, stamenCol, select(scanActive, scPetal, blossomBase)).mul(clamp(vPart.y, float(0.74), float(1))).mul(tone));
            nrmShift.assign(select(isStamen, vec2(0, 0), vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.4).mul(uScanOn)));
            transBoost.assign(select(isStamen, float(0.15), float(0.88)));
          });
          If(isSprig, () => {
            const isUrnBell = isSpecialCohort;
            Discard(isCrowberryCush.and(isUrnBell));
            Discard(isUrnBell.and(bloomAmt.lessThan(0.08)));
            const cushOcc = clamp(fract(partOnes), float(0.38), float(0.99));
            const interiorAo = mix(float(0.70), float(1.06), cushOcc);
            const softCut = clamp(tex.a.sub(0.48).div(max(aaUv.mul(1.6), float(0.12))).add(0.5), float(0), float(1));
            const cutThresh = mix(float(0.3).add(vLodFold.mul(0.48)), float(0.22), uScanOn);
            Discard(isUrnBell.not().and(tex.a.lessThan(cutThresh)));
            alphaOut.assign(select(isUrnBell, float(1), select(scanActive, softCut, float(1))));

            const bilberryAutumn = select(isBilberryCush, autumnAmt, float(0));
            const ageShift = select(isJuvCohort, vec3(1.14, 1.22, 0.80), select(isSenCohort, vec3(1.18, 0.86, 0.56), vec3(1, 1, 1)));
            const leafTarget = mix(folCol.mul(ageShift).mul(float(1).add(bioNoise)), accCol, bilberryAutumn.mul(0.58));
            const serrate = select(isBilberryCush, float(0.94).add(sin(vUv.y.mul(42)).mul(0.06)), float(1));
            const spike = smoothstep(float(0.38), float(0.8), vUv.y).mul(smoothstep(float(0.28), float(0.76), cushOcc));
            const floralExcess = smoothstep(float(0.012), float(0.095), texLin.r.add(texLin.b.mul(0.38)).sub(texLin.g.mul(1.04)));
            const scanBudMask = select(
              isBroadCushion.or(isCrowberryCush),
              float(0),
              clamp(floralExcess.mul(bloomAmt).mul(accShare).mul(spike).mul(1.45), float(0), float(1)),
            );
            const leafScan = mix(
              gradeScan(texLin, baseCol, float(0.36), float(1.04)),
              gradeScan(
                texLin,
                leafTarget,
                select(isCistusCush, float(0.45), float(0.32).add(bilberryAutumn.mul(0.52))),
                select(isCistusCush, float(0.72), select(isBilberryCush, float(0.86), float(1.06))),
              ),
              smoothstep(float(0.05), float(0.24), vUv.y),
            );
            const isBellHeath = accShare.greaterThan(0.75).and(accShare.lessThan(0.85));
            const flLum = max(scanLum(texLin), float(0.02));
            const flTgtLum = max(scanLum(accCol), float(0.02));
            const flChroma = mix(texLin.div(flLum), accCol.div(flTgtLum), select(isBellHeath, float(0.84), float(0.14)));
            const flowerScan = flChroma.mul(mix(flLum, flTgtLum, select(isBellHeath, float(0.54), float(0.16))).mul(select(isBellHeath, float(0.86), float(1.0)))).mul(1.08);
            const scLeafCol = mix(leafScan, flowerScan, scanBudMask).mul(interiorAo).mul(tone);

            const shootBase = mix(baseCol, leafTarget.mul(float(0.74).add(tex.r.mul(0.55))), smoothstep(float(0.06), float(0.28), vUv.y));
            const highlighted = shootBase.add(leafTarget.mul(tex.b.mul(0.22))).mul(serrate);
            const budBloom = select(isBroadCushion.or(isCrowberryCush), float(0), clamp(tex.g.mul(bloomAmt).mul(accShare).mul(spike).mul(1.3), float(0), float(1)));
            const prLeafCol = mix(highlighted, accCol.mul(float(0.88).add(tex.b.mul(0.28))), budBloom).mul(interiorAo).mul(tone);

            const urnBodyCol = mix(
              vec3(0.28, 0.24, 0.14),
              mix(accCol.mul(0.86), mix(accCol.mul(1.16), vec3(0.95, 0.88, 0.92), float(0.28)), smoothstep(float(0.65), float(0.98), vUv.y)),
              smoothstep(float(0.06), float(0.24), vUv.y),
            ).mul(tone);

            albedo.assign(select(isUrnBell, urnBodyCol, select(scanActive, scLeafCol, prLeafCol)));
            nrmShift.assign(select(isUrnBell, vec2(0, 0), vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2).mul(uScanOn)));
            transBoost.assign(select(isUrnBell, float(0.78), select(scanActive, nrmTex.b, tex.b).add(select(isJuvCohort, float(0.22), float(0)))));
            glossBoost.assign(select(isUrnBell, float(0.08), select(isBilberryCush, float(0.14), select(isCistusCush, float(0.03), float(0.05)))));
            pubescence.assign(select(isCistusCush, float(0.24), float(0)));
          });
          If(pKind.lessThan(0.5), () => {
            const stemAo = mix(float(0.58), float(0.98), clamp(partOnes, float(0), float(1)));
            const bilGreenTwig = mix(baseCol, folCol.mul(0.86), float(0.68));
            const deadGreyTwig = vec3(0.32, 0.30, 0.27);
            const twigCol = select(isSenCohort, deadGreyTwig, select(isBilberryCush, bilGreenTwig, baseCol));
            const scWood = gradeScan(texLin, twigCol, float(0.36));
            const prWood = twigCol.mul(float(0.8).add(tex.r.mul(0.45)));
            albedo.assign(select(scanActive, scWood, prWood).mul(stemAo).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
            transBoost.assign(select(isBilberryCush, float(0.22), float(0.08)));
          });
        }).ElseIf(isRos, () => {
          const isCrozierOrRachis = pKind.lessThan(0.5);
          const isCulm = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
          const isPlume = pKind.greaterThan(2.5).and(pKind.lessThan(3.5));
          const isSwordFrond = pKind.greaterThan(3.5).and(pKind.lessThan(4.5));
          const isRoyalFrond = pKind.greaterThan(4.5).and(pKind.lessThan(5.5));
          const isRoyalSporangia = pKind.greaterThan(5.5).and(pKind.lessThan(6.5));
          const isSwordPinna = pKind.greaterThan(6.5).and(pKind.lessThan(7.5));
          const isLadyPinna = pKind.greaterThan(7.5);

          If(isCrozierOrRachis, () => {
            const peatDark = mix(vec3(0.09, 0.065, 0.045), vec3(0.18, 0.13, 0.08), vUv.y);
            const scaleTone = mix(vec3(0.18, 0.12, 0.07), mix(baseCol.mul(1.18), folCol.mul(1.16), float(0.62)), smoothstep(float(0.05), float(0.42), vUv.y));
            const target = select(isSenCohort, peatDark, scaleTone);
            const scStipe = gradeScan(texLin, target, float(0.32), float(1.06));
            albedo.assign(select(scanActive, scStipe, target).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.5).mul(uScanOn));
            transBoost.assign(select(isSenCohort, float(0.06), float(0.22)));
            glossBoost.assign(float(0.06));
          });
          If(isCulm, () => {
            const culmCol = mix(baseCol.mul(1.08), folCol.mul(1.06), vUv.y);
            albedo.assign(select(scanActive, gradeScan(texLin, culmCol, float(0.28), float(1.04)), culmCol).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.2).mul(uScanOn));
            transBoost.assign(float(0.25));
          });
          If(isPlume, () => {
            const px = vUv.x.sub(0.5).mul(2);
            const py = vUv.y.sub(0.48).mul(2);
            const r = length(vec2(px.mul(1.14), py.mul(0.92)));
            const hairWave = sin(px.mul(26).add(py.mul(14)).add(seedF.mul(6.283)))
              .mul(0.11)
              .add(cos(py.mul(28).sub(px.mul(16)).add(seedF.mul(3.14))).mul(0.08));
            const tuftEnv = float(0.76).add(hairWave);
            const featherEnv = smoothstep(float(1.02), float(0.60), r);
            const subPx = select(uShadowPass.greaterThan(0.5), float(0), pxShare.sub(0.5).mul(0.22));
            const scTuft = clamp(tex.a.mul(featherEnv).add(subPx).sub(0.34).div(max(aaUv.mul(1.8), float(0.16))).add(0.5), float(0), float(1));
            const prTuft = clamp(tuftEnv.sub(r).div(max(aaUv.mul(2.0), float(0.18))).add(0.32), float(0), float(1));
            const plumeMask = select(scanActive, scTuft, prTuft);
            Discard(plumeMask.lessThan(select(uShadowPass.greaterThan(0.5), float(0.38), float(0.045))));
            const silkSheen = float(0.93).add(hairWave.mul(0.42)).add(scanLum(texLin).mul(0.18));
            const featherAO = mix(vec3(0.91, 0.89, 0.84), vec3(0.99, 0.99, 0.98).mul(accCol.add(0.12)), smoothstep(float(0.06), float(0.68), r)).mul(silkSheen);
            const cleanSilk = max(texLin, vec3(0.78, 0.77, 0.73).mul(smoothstep(float(0.14), float(0.42), vUv.y)));
            const scPlume = gradeScan(cleanSilk, vec3(0.99, 0.98, 0.96), float(0.18), float(1.08));
            albedo.assign(select(scanActive, scPlume, featherAO).mul(tone));
            alphaOut.assign(plumeMask);
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.0).mul(uScanOn));
            transBoost.assign(float(0.96));
            pubescence.assign(float(0.42));
            texRough.assign(float(0.86));
          });
          If(isSwordFrond, () => {
            // 1-pinnate pectinate Sword Fern: real scan in real mode, procedural fallback when scans off.
            const midDist = abs(vUv.x.sub(0.5)).mul(2.0);
            const sideSign = step(float(0.5), vUv.x).mul(0.5);
            const bladeU = clamp(vUv.y.sub(0.08).div(0.92), float(0), float(1));
            const pinnaPhase = bladeU.mul(26.0).add(sideSign).sub(midDist.mul(0.24)).add(midDist.mul(midDist).mul(0.09));
            const pCell = fract(pinnaPhase).sub(0.5);
            const reachEnv = smoothstep(float(0.0), float(0.06), bladeU).mul(float(1).sub(pow(bladeU, float(2.3)).mul(0.42))).mul(0.96);
            const tPinna = midDist.div(max(reachEnv, float(0.1)));
            const auricle = exp(pow(tPinna.sub(0.11).div(0.065), float(2)).negate()).mul(0.16);
            const pinnaHalfW = float(0.43).mul(float(1).sub(pow(clamp(tPinna, float(0), float(1)), float(1.4)))).mul(smoothstep(float(0.0), float(0.03), tPinna)).mul(step(tPinna, float(1.0)));
            const pDist = abs(pCell.sub(auricle.mul(0.3))).sub(auricle.mul(step(float(0), pCell)).mul(0.5));
            const fwSw = max(uvDy.mul(26.0), float(0.035));
            const pinnaMask = clamp(pinnaHalfW.sub(pDist).div(fwSw).add(0.5), float(0), float(1)).mul(step(tPinna, float(1.02)));
            const insideRachis = smoothstep(float(0.08), float(0.038), midDist).mul(step(float(0.01), vUv.y));
            const swordRaw = max(insideRachis, pinnaMask).mul(step(float(0.01), vUv.y));
            const cutVal = select(scanActive, tex.a, swordRaw);
            Discard(cutVal.lessThan(select(scanActive, float(0.22), float(0.36))));
            const scAlpha = clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            const prAlpha = clamp(swordRaw.sub(0.36).div(float(0.26)), float(0), float(1));
            alphaOut.assign(select(scanActive, scAlpha, prAlpha));

            const youngSw = max(float(1).sub(smoothstep(float(2.0), float(10.0), partOnes)), select(isJuvCohort, float(0.85), float(0)));
            const ageCol = mix(vec3(0.94, 0.99, 0.90), vec3(1.16, 1.24, 0.80), youngSw);
            const costalVein = smoothstep(float(0.09), float(0.018), pDist).mul(0.15);
            const soriDots = smoothstep(float(0.26), float(0.12), length(vec2(fract(tPinna.mul(7.0)).sub(0.5), pDist.mul(3.4))))
              .mul(0.16)
              .mul(isBackFace);
            const senRustAmt = select(isSenCohort, smoothstep(float(0.18), float(0.88), vUv.y).mul(0.76), float(0));
            const baseSwordFol = mix(folCol.mul(ageCol).mul(float(1).add(bioNoise)), vec3(0.46, 0.24, 0.08), senRustAmt);
            const swordGreen = mix(baseSwordFol.mul(float(1.42).add(costalVein)), vec3(0.34, 0.16, 0.05), soriDots);
            const swRachisCol = mix(baseCol.mul(1.16), folCol.mul(1.04), clamp(vUv.y.mul(1.2), float(0), float(1)));
            const swordProc = mix(mix(swordGreen, swRachisCol, insideRachis.mul(0.88)), accCol, autumnAmt.mul(accShare));
            const scSwordBase = gradeScan(texLin, mix(baseSwordFol, accCol, autumnAmt.mul(accShare)), float(0.26).add(autumnAmt.mul(0.52)).add(senRustAmt.mul(0.45)), float(1.06));
            const scSword = mix(scSwordBase, vec3(0.32, 0.16, 0.06), soriDots.mul(0.7));
            albedo.assign(select(scanActive, scSword, swordProc).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
            transBoost.assign(select(scanActive, nrmTex.b.add(0.12), float(0.76)).add(select(isJuvCohort, float(0.22), float(0))));
            glossBoost.assign(float(0.15));
          });
          If(isSwordPinna.or(isLadyPinna), () => {
            Discard(tex.a.lessThan(0.28));
            const pinnaAlpha = clamp(tex.a.sub(0.48).div(max(aaUv.mul(1.7), float(0.12))).add(0.5).mul(float(1).sub(vLodFold.mul(0.22))), float(0), float(1));
            alphaOut.assign(pinnaAlpha);

            const rowLocalV = clamp(fract(vUv.y.sub(0.042).div(0.329)).div(0.784), float(0), float(1));
            const pinnaMidDist = abs(rowLocalV.sub(0.5));
            const costaVein = smoothstep(float(0.12), float(0.018), pinnaMidDist).mul(0.16);
            const pinnaLocalU = clamp(fract(vUv.x.mul(2.0)), float(0), float(1));
            const deadLitterWeight = smoothstep(float(0.14), float(0.045), vGroundH);
            const youngPinna = max(float(1).sub(smoothstep(float(2.0), float(10.0), partOnes)), select(isJuvCohort, float(0.85), float(0)));
            const agePinna = mix(vec3(0.94, 0.99, 0.90), vec3(1.18, 1.26, 0.78), youngPinna);
            const senRustPinna = select(
              isSenCohort,
              clamp(smoothstep(float(0.05), float(0.72), pinnaLocalU).mul(0.82).add(deadLitterWeight.mul(0.45)), float(0), float(0.96)),
              float(0),
            );
            const deadFrondCol = mix(vec3(0.46, 0.24, 0.08), vec3(0.24, 0.125, 0.048), deadLitterWeight);
            const basePinnaFol = mix(folCol.mul(agePinna).mul(float(1).add(bioNoise)), deadFrondCol, senRustPinna);
            const seasonalPinna = mix(basePinnaFol, accCol, autumnAmt.mul(accShare));

            const soriDots = smoothstep(float(0.28), float(0.12), length(vec2(fract(vUv.x.mul(8.0)).sub(0.5), abs(pinnaMidDist.sub(0.19)).mul(5.2))))
              .mul(0.16)
              .mul(isBackFace);
            const scPinnaGraded = gradeScan(texLin, seasonalPinna, float(0.24).add(autumnAmt.mul(0.52)).add(senRustPinna.mul(0.45)), float(1.06));
            const warmSpeciesOverride = clamp(folCol.x.sub(folCol.y).mul(5.5), float(0), float(0.84));
            const scanDetailRel = clamp(scanLum(texLin).mul(7.5), float(0.45), float(1.55));
            const rustOverrideWeight = max(senRustPinna.mul(0.90), warmSpeciesOverride);
            const rustTargetCol = mix(seasonalPinna, deadFrondCol, senRustPinna);
            const scPinnaBase = mix(scPinnaGraded, rustTargetCol.mul(scanDetailRel), rustOverrideWeight);
            const prPinnaBase = mix(baseCol.mul(0.95), seasonalPinna.mul(float(1.14).add(costaVein)), smoothstep(float(0.04), float(0.22), vUv.x));
            const pinnaOut = mix(select(scanActive, scPinnaBase, prPinnaBase), vec3(0.30, 0.14, 0.05), soriDots);

            albedo.assign(pinnaOut.mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2.1).mul(uScanOn));
            transBoost.assign(
              select(isSwordPinna, float(0.80), float(0.92))
                .add(select(isJuvCohort, float(0.22), float(0)))
                .mul(float(1).sub(senRustPinna.mul(0.65))),
            );
            glossBoost.assign(select(isSwordPinna, float(0.22), float(0.10)).mul(float(1).sub(senRustPinna.mul(0.72))));
          });
          If(isRoyalFrond, () => {
            const midDist = abs(vUv.x.sub(0.5)).mul(2.0);
            const sideSign = step(float(0.5), vUv.x).mul(0.32);
            const bladeU = clamp(vUv.y.sub(0.10).div(0.90), float(0), float(1));
            const branchCoord = bladeU.mul(6.5).add(sideSign).sub(midDist.mul(0.36));
            const bCell = fract(branchCoord).sub(0.5);
            const bReach = sin(pow(clamp(bladeU, float(0.03), float(1.0)), float(0.6)).mul(Math.PI * 0.92)).mul(0.94);
            const tBranch = midDist.div(max(bReach, float(0.12)));

            const uSub = fract(tBranch.mul(6.0)).sub(0.5);
            const vSub = abs(bCell).sub(0.18).div(0.17);
            const dOb = length(vec2(uSub.mul(1.88), vSub));
            const termTip = length(vec2(tBranch.sub(0.93).div(0.095), bCell.div(0.185)));
            const pinnuleBody = max(
              smoothstep(float(0.92), float(0.68), dOb).mul(step(float(0.07), tBranch)).mul(step(tBranch, float(0.92))),
              smoothstep(float(0.94), float(0.68), termTip).mul(step(float(0.82), tBranch)).mul(step(tBranch, float(1.02))),
            );
            const secStalk = smoothstep(float(0.055), float(0.018), abs(bCell)).mul(step(tBranch, float(0.94)));
            const mainRachis = smoothstep(float(0.06), float(0.024), midDist);
            const royalRaw = max(mainRachis, max(secStalk.mul(0.92), pinnuleBody)).mul(smoothstep(float(0.02), float(0.11), vUv.y));
            const cutVal = select(scanActive, tex.a, royalRaw);
            Discard(cutVal.lessThan(select(scanActive, float(0.22), float(0.38))));
            const scAlpha = clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            const prAlpha = clamp(royalRaw.sub(0.38).div(float(0.24)), float(0), float(1));
            alphaOut.assign(select(scanActive, scAlpha, prAlpha));

            const veinMid = smoothstep(float(0.16), float(0.03), abs(bCell)).mul(0.14);
            const leafShade = mix(folCol.mul(1.24), folCol.mul(1.56).add(veinMid), smoothstep(float(0.8), float(0.18), min(dOb, termTip)));
            const stalkTint = mix(baseCol.mul(1.12), folCol.mul(1.04), clamp(vUv.y.mul(1.1), float(0), float(1)));
            const royalProc = mix(mix(leafShade, stalkTint, max(mainRachis, secStalk.mul(0.65)).mul(0.86)), accCol, autumnAmt.mul(accShare));
            const scRoyal = gradeScan(texLin, mix(folCol, accCol, autumnAmt.mul(accShare)), float(0.25).add(autumnAmt.mul(0.55)), float(1.05));
            albedo.assign(select(scanActive, scRoyal, royalProc).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
            transBoost.assign(select(scanActive, nrmTex.b.add(0.12), float(0.86)));
            glossBoost.assign(float(0.09));
          });
          If(isRoyalSporangia, () => {
            const midDist = abs(vUv.x.sub(0.5)).mul(2.0);
            const clusterWave = sin(vUv.y.mul(36.0)).mul(0.24).add(cos(vUv.y.mul(72.0).add(vUv.x.mul(18.0))).mul(0.16));
            const envW = sin(pow(clamp(vUv.y, float(0.04), float(1.0)), float(0.55)).mul(Math.PI * 0.94)).mul(float(0.76).add(clusterWave));
            const panicleMask = clamp(envW.sub(midDist).div(max(aaUv.mul(2.5), float(0.04))).add(0.5), float(0), float(1));
            const cutVal = select(scanActive, tex.a, panicleMask);
            Discard(cutVal.lessThan(select(scanActive, float(0.22), float(0.38))));
            const scAlpha = clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            const prAlpha = clamp(panicleMask.sub(0.38).div(float(0.25)), float(0), float(1));
            alphaOut.assign(select(scanActive, scAlpha, prAlpha));
            const beads = float(0.5).add(sin(vUv.x.mul(58)).mul(cos(vUv.y.mul(68))).mul(0.5));
            const sporCol = mix(vec3(0.34, 0.16, 0.04), vec3(0.64, 0.34, 0.1), beads);
            const prSpor = mix(sporCol, vec3(0.36, 0.18, 0.06), autumnAmt.mul(0.4));
            const scSpor = gradeScan(texLin, mix(vec3(0.58, 0.34, 0.12), vec3(0.38, 0.18, 0.06), autumnAmt.mul(0.35)), float(0.22), float(1.08));
            albedo.assign(select(scanActive, scSpor, prSpor).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
            transBoost.assign(float(0.34));
          });
          If(pKind.greaterThan(0.5).and(pKind.lessThan(1.5)), () => {
            const strapT = vUv.y;
            const strapW = smoothstep(float(0.0), float(0.16), strapT).mul(float(1).sub(pow(max(strapT.sub(0.32), float(0)).div(0.68), float(1.75)).mul(0.82))).add(0.06);
            const strapDist = abs(vUv.x.sub(0.5)).mul(2.05);
            const strapCut = clamp(strapW.sub(strapDist).div(max(aaUv.mul(1.8), float(0.012))).add(0.5), float(0), float(1));

            const effCut = select(scanActive, select(isFern.or(isStrap), tex.a, float(1)), select(isStrap, strapCut, select(isFern, tex.a, float(1))));
            Discard(effCut.lessThan(select(scanActive, float(0.22), select(isStrap, float(0.42), float(0.22)))));
            const scanAlpha = clamp(effCut.sub(0.46).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            const sharpStrapAlpha = clamp(strapCut.sub(0.42).div(float(0.26)), float(0), float(1));
            const procFernAlpha = clamp(tex.a.sub(0.48).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            alphaOut.assign(select(scanActive, select(isFern.or(isStrap), scanAlpha, float(1)), select(isStrap, sharpStrapAlpha, select(isFern, procFernAlpha, float(1)))));

            const youngFrond = max(float(1).sub(smoothstep(float(2.0), float(10.0), partOnes)), select(isJuvCohort, float(0.85), float(0)));
            const ageTint = mix(vec3(0.94, 0.98, 0.90), vec3(1.18, 1.25, 0.80), youngFrond);
            const senFracF = select(isSenCohort, smoothstep(float(0.16), float(0.85), vUv.y).mul(0.78), float(0));
            const agedFol = mix(folCol.mul(ageTint).mul(float(1).add(bioNoise)), vec3(0.46, 0.24, 0.08), senFracF);
            const seasonalFol = mix(agedFol, accCol, autumnAmt.mul(accShare));

            const rachisCoord = abs(vUv.x.sub(0.5)).div(max(float(0.24), float(1).sub(vUv.y.mul(0.56))));
            const rachis = smoothstep(select(isStrap, float(0.042), float(0.048)), float(0.008), rachisCoord).mul(step(float(0.5), isPinnate));
            const rachisCol = mix(baseCol.mul(1.38), folCol.mul(1.32), vUv.y);

            const strapVein = float(0.9).add(sin(vUv.y.mul(58).sub(abs(vUv.x.sub(0.5)).mul(28))).mul(0.08));
            const strapSori = smoothstep(float(0.06), float(0.02), abs(sin(vUv.y.mul(36).sub(abs(vUv.x.sub(0.5)).mul(16)))))
              .mul(smoothstep(float(0.14), float(0.28), abs(vUv.x.sub(0.5))))
              .mul(smoothstep(float(0.44), float(0.28), abs(vUv.x.sub(0.5))))
              .mul(0.22)
              .mul(isBackFace);
            const strapScan = mix(gradeScan(texLin, seasonalFol, float(0.24), float(1.06)), vec3(0.32, 0.15, 0.05), strapSori);
            const strapProc = mix(tintScan(texLin, seasonalFol.mul(1.38), float(0.86)).mul(strapVein), vec3(0.32, 0.15, 0.05), strapSori);
            const strapCol = select(scanActive, strapScan, mix(strapProc, mix(vec3(0.14, 0.18, 0.06), baseCol.mul(0.76), smoothstep(float(0.0), float(0.22), vUv.y)), rachis.mul(0.76)));

            const ladySori = smoothstep(float(0.28), float(0.12), length(vec2(fract(vUv.x.mul(18)).sub(0.5), fract(vUv.y.mul(28)).sub(0.5)))).mul(0.14).mul(isBackFace);
            const fernScan = mix(gradeScan(texLin, seasonalFol, float(0.26).add(autumnAmt.mul(0.56)).add(senFracF.mul(0.48)), float(1.06)), vec3(0.28, 0.14, 0.05), ladySori);
            const sedgeRib = float(0.9).add(cos(vUv.x.sub(0.5).mul(28)).mul(0.08));
            const isCottonBlade = step(float(0.75), accShare);
            const cottonSheath = smoothstep(float(0.20), float(0.01), vUv.y).mul(isCottonBlade);
            const cottonTip = smoothstep(float(0.68), float(0.98), vUv.y).mul(isCottonBlade);
            const strawSenAmt = select(isSenCohort, float(0.84), select(isJuvCohort, float(-0.12), float(0)));
            const cottonTinted = mix(mix(folCol, vec3(0.16, 0.10, 0.05), cottonSheath.mul(0.82)), vec3(0.58, 0.40, 0.16), cottonTip.mul(0.48));
            const sedgeAged = mix(cottonTinted.mul(float(1).add(bioNoise)), vec3(0.58, 0.45, 0.20), clamp(strawSenAmt, float(0), float(1)));
            const sedgeTarget = mix(sedgeAged, accCol, autumnAmt.mul(0.45));
            const scSedge = gradeScan(texLin, sedgeTarget, float(0.34).add(autumnAmt.mul(0.45)).add(cottonSheath.mul(0.32)).add(max(strawSenAmt, float(0)).mul(0.45)), float(1.08));
            const prSedge = mix(baseCol.mul(0.95), sedgeTarget.mul(1.06), smoothstep(float(0.05), float(0.45), vUv.y)).mul(sedgeRib);
            const sedgeCol = select(scanActive, scSedge, prSedge);

            const prFrond = mix(baseCol.mul(0.95), seasonalFol, smoothstep(float(0.12), float(0.32), vUv.y)).mul(float(0.86).add(tex.r.mul(0.28)));
            const fernOut = select(scanActive, fernScan, mix(prFrond, rachisCol, rachis.mul(0.42)));
            const rosAlbedo = select(isStrap, strapCol, select(isFern, fernOut, sedgeCol));

            albedo.assign(rosAlbedo.mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
            transBoost.assign(select(isStrap, float(0.72), select(isFern, float(0.86), float(0.52))).add(select(isJuvCohort, float(0.22), float(0))));
            glossBoost.assign(select(isStrap, float(0.18), float(0.05)));
          });
        }).ElseIf(isForb, () => {
          const isLeaf = pKind.lessThan(0.5);
          const isStalk = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
          const isCupFlower = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
          const isBellFlower = pKind.greaterThan(2.5).and(pKind.lessThan(3.5));
          const isDrupeBerry = pKind.greaterThan(3.5);
          const isRamsonsLeaf = archParam.lessThan(0.295);
          const isWoodSorrel = archParam.greaterThanEqual(0.295).and(archParam.lessThan(0.312));
          const isCloudberry = archParam.greaterThanEqual(0.312).and(archParam.lessThan(0.335));
          const isFoxgloveForb = accShare.greaterThan(0.92);

          If(isLeaf, () => {
            const isBasalMoss = isSpecialCohort;
            const mossEdgeH = float(0.52).add(abs(sin(vUv.x.mul(22.0).add(seedF.mul(6.28)))).mul(0.44)).sub(abs(vUv.x.sub(0.5)).mul(0.45));
            const midCoord = abs(vUv.x.sub(0.5));
            const isBluebellLeaf = archParam.greaterThan(0.4).and(accShare.lessThanEqual(0.92));
            const isLowPalmate = archParam.greaterThanEqual(0.312).and(archParam.lessThan(0.38));
            const sorrelNotch = float(1).sub(smoothstep(float(0.14), float(0.0), midCoord).mul(smoothstep(float(0.78), float(0.96), vUv.y)).mul(0.42));
            const sorrelEnv = sin(pow(clamp(vUv.y, float(0.04), float(1)), float(0.68)).mul(Math.PI * 0.92)).mul(sorrelNotch);
            const lobeEnv = float(0.74).add(cos(vUv.x.sub(0.5).mul(14)).mul(0.24)).mul(sin(clamp(vUv.y, float(0.04), float(1)).mul(Math.PI * 0.92)));
            const ovateEnv = sin(pow(clamp(vUv.y, float(0.03), float(1)), float(0.62)).mul(Math.PI * 0.96)).mul(float(0.94).add(sin(vUv.y.mul(36)).mul(0.05)));
            const bladeEnv = select(isWoodSorrel, sorrelEnv, select(isLowPalmate, lobeEnv, ovateEnv));
            const leafCut = clamp(bladeEnv.sub(midCoord.mul(2.04)).div(max(aaUv.mul(1.6), float(0.012))).add(0.5), float(0), float(1));
            const scanLeafAlpha = clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            const smoothAll = isBluebellLeaf;
            const cutCheck = select(isBasalMoss, vUv.y.greaterThan(mossEdgeH), select(scanActive, tex.a.lessThan(0.22), leafCut.lessThan(0.42)));
            Discard(smoothAll.not().or(isBasalMoss).and(cutCheck));
            alphaOut.assign(select(isBasalMoss, float(1), select(smoothAll, float(1), select(scanActive, scanLeafAlpha, clamp(leafCut.sub(0.42).div(float(0.25)), float(0), float(1))))));

            const midVein = smoothstep(float(0.058), float(0.012), midCoord);
            const latVein = float(0.92).add(sin(vUv.y.mul(26).sub(midCoord.mul(16))).mul(0.07));
            const paraVein = float(0.92).add(cos(midCoord.mul(36)).mul(0.07));
            const veinMod = select(isBluebellLeaf.or(isRamsonsLeaf), paraVein, latVein);
            const bioFolShift = select(isJuvCohort, vec3(1.14, 1.22, 0.80), select(isSenCohort, vec3(1.18, 0.88, 0.54), vec3(1, 1, 1)));
            const agedLeaf = folCol.mul(bioFolShift).mul(float(1).add(bioNoise));
            const autumnLeaf = mix(agedLeaf, vec3(0.58, 0.24, 0.08), select(isCloudberry, autumnAmt.mul(0.55), select(isSenCohort, float(0.32), float(0))));
            const bladeBase = mix(baseCol.mul(1.02), autumnLeaf.mul(1.08), smoothstep(float(0.06), float(0.42), vUv.y)).mul(veinMod);
            const withMid = mix(bladeBase, autumnLeaf.mul(1.26), midVein.mul(0.32));
            const sorrelClumpNoise = sin(vWorldPos.x.mul(3.1).add(vWorldPos.z.mul(2.7)).add(seedF.mul(6.283)))
              .mul(0.55)
              .add(cos(vWorldPos.x.mul(7.4).sub(vWorldPos.z.mul(6.1)).sub(seedF.mul(3.7))).mul(0.45));
            const sorrelClumpHue = mix(vec3(0.84, 0.96, 0.72), vec3(1.12, 1.06, 0.68), sorrelClumpNoise.mul(0.5).add(0.5));
            const sorrelClumpLum = float(0.76).add(sorrelClumpNoise.mul(0.26));
            const scLeafRaw = gradeScan(
              texLin,
              autumnLeaf,
              float(0.25).add(select(isCloudberry, autumnAmt.mul(0.52), select(isSenCohort, float(0.28), select(isWoodSorrel, float(0.48), float(0))))),
              select(isWoodSorrel, float(0.66), float(1.06)),
            );
            const sorrelRichCol = mix(scLeafRaw, autumnLeaf.mul(clamp(scanLum(texLin).mul(6.2), float(0.45), float(1.45))), float(0.46))
              .mul(sorrelClumpHue)
              .mul(sorrelClumpLum);
            const scLeaf = select(isWoodSorrel, sorrelRichCol, scLeafRaw);
            const mossCol = select(scanActive, gradeScan(texLin, vec3(0.22, 0.36, 0.09), float(0.24), float(1.08)), mix(vec3(0.12, 0.24, 0.05), vec3(0.28, 0.42, 0.12), vUv.y));
            const leafShadeFinal = select(isBasalMoss, mossCol, select(scanActive, scLeaf, withMid));
            const sorrelDepthShadow = select(isWoodSorrel, mix(float(0.16), float(1.08), smoothstep(float(0.12), float(0.52), vGroundH)), float(1));
            const sorrelFold = select(isWoodSorrel, float(0.68).add(abs(vUv.x.sub(0.5)).mul(0.64)), float(1));
            albedo.assign(leafShadeFinal.mul(sorrelDepthShadow).mul(sorrelFold).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
            transBoost.assign(select(isBasalMoss, float(0.62), select(isRamsonsLeaf, float(0.74), float(0.58)).add(select(isJuvCohort, float(0.20), float(0)))));
            glossBoost.assign(select(isBasalMoss, float(0.02), select(isRamsonsLeaf, float(0.18), select(isWoodSorrel, float(0.42), float(0.05)))));
            pubescence.assign(select(isBasalMoss, float(0.38), select(isFoxgloveForb, float(0.42), float(0))));
          });
          If(isStalk, () => {
            Discard(isWoodSorrel.and(vGroundH.greaterThan(0.45)).and(bloomAmt.mul(accShare).lessThan(0.08)));
            const foxTopBud = select(isFoxgloveForb, smoothstep(float(0.68), float(0.95), vUv.y), float(0));
            const springBud = mix(vec3(0.22, 0.36, 0.12), accCol.mul(0.88), float(0.45));
            const stalkTint = mix(mix(baseCol.mul(1.22), folCol.mul(1.16), vUv.y), springBud, foxTopBud);
            albedo.assign(select(scanActive, gradeScan(texLin, stalkTint, float(0.32), float(1.04)), stalkTint).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.3).mul(uScanOn));
            transBoost.assign(float(0.32));
            pubescence.assign(select(isFoxgloveForb, float(0.28), float(0)));
          });
          If(isCupFlower, () => {
            Discard(bloomAmt.lessThan(0.08).or(accShare.lessThan(0.06)));
            const isStamen = vUv.y.lessThan(0.11);
            const petalHalfW = sin(pow(clamp(vUv.y, float(0.06), float(1)), float(0.58)).mul(2.88).add(0.18));
            const petalDist = abs(vUv.x.sub(0.5)).mul(1.94);
            const procCut = isStamen.not().and(petalDist.greaterThan(petalHalfW.add(aaUv)));
            const scanCut = isStamen.not().and(tex.a.lessThan(0.24));
            Discard(select(scanActive, scanCut, procCut));
            alphaOut.assign(select(scanActive.and(isStamen.not()), clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.6), float(0.12))).add(0.5), float(0), float(1)), float(1)));
            const lilacs = float(0.5).add(sin(vUv.x.sub(0.5).mul(26.0)).mul(0.5));
            const petalVeinCol = select(
              isWoodSorrel,
              mix(accCol, vec3(0.62, 0.34, 0.68), lilacs.mul(0.42).mul(smoothstep(float(0.16), float(0.72), vUv.y))),
              accCol.mul(float(0.95).add(sin(vUv.x.sub(0.5).mul(26.0)).mul(0.05))),
            );
            const throatBlush = mix(accCol.mul(0.88), petalVeinCol.mul(1.05), smoothstep(float(0.12), float(0.82), vUv.y));
            const stamenCol = select(isRamsonsLeaf, vec3(0.96, 0.94, 0.82), vec3(0.94, 0.72, 0.14));
            const scCup = gradeScan(texLin, accCol, float(0.20), float(1.05));
            albedo.assign(select(isStamen, stamenCol, select(scanActive, scCup, throatBlush)).mul(tone));
            nrmShift.assign(select(isStamen, vec2(0, 0), vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.4).mul(uScanOn)));
            transBoost.assign(select(isStamen, float(0.18), float(0.9)));
          });
          If(isBellFlower, () => {
            Discard(bloomAmt.lessThan(0.08));
            const bellTube = mix(accCol.mul(0.78), accCol.mul(1.12), smoothstep(float(0.18), float(0.92), vUv.y));
            const lowerFace = smoothstep(float(0.42), float(0.06), abs(vUv.x.sub(0.5))).mul(smoothstep(float(0.26), float(0.94), vUv.y));
            const throatPal = mix(bellTube, vec3(0.95, 0.88, 0.9), lowerFace.mul(0.72).mul(select(isFoxgloveForb, float(1), float(0))));
            const spDot = smoothstep(float(0.26), float(0.11), length(fract(vec2(vUv.x.mul(16), vUv.y.mul(10))).sub(0.5)))
              .mul(lowerFace)
              .mul(select(isFoxgloveForb, float(0.88), float(0)));
            const paleRib = smoothstep(float(0.84), float(1.0), vUv.y).mul(0.18);
            const prBell = mix(throatPal.add(vec3(paleRib).mul(accCol)), vec3(0.22, 0.03, 0.09), spDot);
            const fxLum = max(scanLum(texLin), float(0.015));
            const fxTgtLum = max(scanLum(accCol), float(0.02));
            const tubeMask = smoothstep(float(0.07), float(0.18), fxLum).mul(float(1).sub(smoothstep(float(0.42), float(0.68), fxLum)));
            const fxChroma = mix(texLin.div(fxLum), accCol.div(fxTgtLum), float(0.28).add(tubeMask.mul(0.56)));
            const foxBellColor = fxChroma.mul(fxLum).mul(1.06);
            const scBell = select(isFoxgloveForb, foxBellColor, gradeScan(texLin, accCol, float(0.22), float(1.04)));
            albedo.assign(select(scanActive, scBell, prBell).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.5).mul(uScanOn));
            transBoost.assign(float(0.86));
          });
          If(isDrupeBerry, () => {
            // Translucent warm golden-amber / apricot cloudberry aggregate drupelets.
            const drupeGrad = mix(vec3(0.76, 0.24, 0.04), accCol.mul(1.24), smoothstep(float(0.15), float(0.85), vUv.y));
            const scDrupe = gradeScan(texLin, accCol, float(0.20), float(1.06));
            albedo.assign(select(scanActive, scDrupe, drupeGrad).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
            transBoost.assign(float(0.86));
            glossBoost.assign(float(0.28));
          });
        }).Else(() => {
          // epiphyte
          If(isIvy, () => {
            const isLeaf = pKind.greaterThan(0.5);
            If(isLeaf, () => {
              const ivyCut = clamp(tex.a.sub(0.46).div(max(aaUv.mul(1.8), float(0.12))).add(0.5), float(0), float(1));
              Discard(tex.a.lessThan(0.22));
              alphaOut.assign(select(scanActive, ivyCut, float(1)));
              const scLeaf = gradeScan(texLin, folCol.mul(1.22), float(0.24), float(1.12));
              const glossy = mix(folCol.mul(float(0.75).add(tex.r.mul(0.45))), accCol, tex.b.mul(accShare));
              const prLeaf = mix(baseCol, glossy, smoothstep(float(0.06), float(0.32), vUv.y));
              albedo.assign(select(scanActive, scLeaf, prLeaf).mul(tone));
              nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.7).mul(uScanOn));
              transBoost.assign(select(scanActive, nrmTex.b, tex.b));
              glossBoost.assign(float(0.20));
            });
            If(isLeaf.not(), () => {
              const scVine = gradeScan(texLin, baseCol, float(0.36));
              const prVine = baseCol.mul(float(0.78).add(tex.r.mul(0.35)));
              albedo.assign(select(scanActive, scVine, prVine).mul(tone));
              nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.5).mul(uScanOn));
              transBoost.assign(float(0.08));
            });
          });
          If(isIvy.not(), () => {
            // Cascading *Usnea barbata* pendulous bearded lichen filaments: scanned thallus in real mode, procedural fallback when scans off.
            const strandWobble = sin(vUv.y.mul(16.0).add(seedF.mul(6.283))).mul(0.065);
            const fineForkWave = cos(vUv.y.mul(34.0).sub(vUv.x.mul(12.0))).mul(0.035);
            const mainStrands = abs(sin(vUv.x.add(strandWobble).add(fineForkWave).mul(Math.PI * 13.0)));
            const fineBranches = float(0.62).add(sin(vUv.y.mul(52.0).add(vUv.x.mul(27.0))).mul(0.38));
            const raggedTip = sin(vUv.x.mul(21.0).add(seedF.mul(9.4))).mul(0.18).add(cos(vUv.x.mul(37.0)).mul(0.1));
            const taperEnv = smoothstep(float(0.02), float(0.34), vUv.y.add(raggedTip)).mul(smoothstep(float(1.0), float(0.82), vUv.y).mul(0.45).add(0.55));
            const usneaField = mainStrands.mul(fineBranches).mul(float(0.52).add(taperEnv.mul(0.52)));
            const uCut = clamp(usneaField.sub(0.54).div(max(aaUv.mul(3.4), float(0.08))).add(0.5), float(0), float(1));
            const subPxU = select(uShadowPass.greaterThan(0.5), float(0), pxShare.sub(0.5).mul(0.22));
            const scUsnea = clamp(tex.a.add(subPxU).sub(0.38).div(max(aaUv.mul(1.8), float(0.14))).add(0.5), float(0), float(1));
            const cutCheck = select(scanActive, scUsnea.lessThan(select(uShadowPass.greaterThan(0.5), float(0.36), float(0.045))), uCut.lessThan(0.35));
            Discard(pKind.greaterThan(0.5).and(cutCheck));
            const prUsneaAlpha = clamp(uCut.sub(0.35).div(float(0.28)), float(0), float(1));
            alphaOut.assign(select(pKind.greaterThan(0.5), select(scanActive, scUsnea, prUsneaAlpha), float(1)));
            const tip = smoothstep(float(0.82), float(0.08), vUv.y).mul(0.45);
            const thallusCol = mix(folCol.mul(1.36), accCol.mul(1.16), tip).mul(float(0.86).add(fineBranches.mul(0.22)));
            const cleanUsnea = vec3(texLin.r, min(texLin.g, max(texLin.r, texLin.b).mul(1.12)), texLin.b);
            const usneaTarget = mix(folCol.mul(1.16), vec3(0.34, 0.39, 0.27), float(0.45));
            const scUsneaCol = gradeScan(cleanUsnea, usneaTarget, float(0.48), float(1.04));
            const holdfastCol = select(scanActive, gradeScan(texLin, baseCol, float(0.32)), baseCol);
            albedo.assign(select(pKind.greaterThan(0.5), select(scanActive, scUsneaCol, thallusCol), holdfastCol).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.7).mul(uScanOn));
            transBoost.assign(float(0.72));
            pubescence.assign(float(0.48));
            texRough.assign(float(0.86));
          });
        });

        // Snow dusting on upward-facing cushions.
        const upSnow = smoothstep(float(0.32), float(0.8), vWorldNorm.y).mul(clamp(uWetSnow.y, float(0), float(1))).mul(select(isCush, float(1), float(0)));
        albedo.assign(mix(albedo, vec3(0.86, 0.9, 0.96), clamp(upSnow.mul(0.88), float(0), float(0.9))));
      } else {
        // Solid group: `fungi` (3), `deadwood` (4), `bracket` (5)
        const isFungi = fArch.lessThan(3.5);
        const isDead = fArch.greaterThan(3.5).and(fArch.lessThan(4.5));

        const isCap = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
        const isGill = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
        const isSkirtOrMoss = pKind.greaterThan(2.5).and(pKind.lessThan(3.5));
        const isWart = pKind.greaterThan(3.5);

        const isInkCap = step(archParam, float(0.255));
        const isChant = step(float(0.255), archParam).mul(step(archParam, float(0.35)));
        const isFly = step(float(0.35), archParam).mul(step(archParam, float(0.45)));
        const isBolet = step(float(0.45), archParam);

        const triU = float(1).sub(abs(fract(vUv.y.add(seedF)).mul(2).sub(1)));
        const triX = float(1).sub(abs(fract(vUv.x.add(seedF)).mul(2).sub(1)));

        const capCell = select(
          isFly.greaterThan(0.5),
          float(FLORA_ATLAS_CELLS.flyAgaricCap),
          select(isInkCap.greaterThan(0.5), float(FLORA_ATLAS_CELLS.inkcapCuticle), float(FLORA_ATLAS_CELLS.boletusChanterelleCap)),
        );
        const gillCell = select(
          isChant.greaterThan(0.5).or(isBolet.greaterThan(0.5)),
          float(FLORA_ATLAS_CELLS.chanterelleBoletusHymenium),
          float(FLORA_ATLAS_CELLS.agaricInkcapGills),
        );
        const stipeCell = select(
          isBolet.greaterThan(0.5),
          float(FLORA_ATLAS_CELLS.chanterelleBoletusHymenium),
          select(isChant.greaterThan(0.5), float(FLORA_ATLAS_CELLS.boletusChanterelleCap), float(FLORA_ATLAS_CELLS.agaricInkcapGills)),
        );
        const mossQuadUv = vec2(float(0.56).add(vUv.x.mul(0.38)), float(0.56).add(vUv.y.mul(0.38)));
        const fungiCell = select(
          isSkirtOrMoss.and(isSpecialCohort),
          float(FLORA_ATLAS_CELLS.barkMossPolypore),
          select(isCap, capCell, select(isGill, gillCell, stipeCell)),
        );

        const flyCapUv = vec2(fract(vUv.y.add(seedF)), float(0.04).add(vUv.x.mul(0.92)));
        const boletCapUv = vec2(float(0.08).add(triU.mul(0.84)), float(0.12).add(vUv.x.mul(0.34)));
        const chantCapUv = vec2(float(0.08).add(triU.mul(0.84)), float(0.54).add(vUv.x.mul(0.40)));
        const inkCapUv = vec2(fract(vUv.y.mul(1.5).add(seedF)), float(0.04).add(vUv.x.mul(0.92)));
        const capScanUv = select(
          isFly.greaterThan(0.5),
          flyCapUv,
          select(isChant.greaterThan(0.5), chantCapUv, select(isBolet.greaterThan(0.5), boletCapUv, inkCapUv)),
        );

        const agaricGillUv = vec2(float(0.04).add(triU.mul(0.92)), float(0.04).add(vUv.x.mul(0.42)));
        const inkGillUv = vec2(float(0.04).add(triU.mul(0.92)), float(0.54).add(vUv.x.mul(0.42)));
        const chantGillUv = vec2(float(0.04).add(triU.mul(0.92)), float(0.04).add(vUv.x.mul(0.42)));
        const boletPoreUv = vec2(float(0.04).add(triU.mul(0.42)), float(0.54).add(vUv.x.mul(0.42)));
        const gillScanUv = select(
          isChant.greaterThan(0.5),
          chantGillUv,
          select(isBolet.greaterThan(0.5), boletPoreUv, select(isInkCap.greaterThan(0.5), inkGillUv, agaricGillUv)),
        );

        const boletStipeUv = vec2(float(0.54).add(triX.mul(0.42)), float(0.96).sub(vUv.y.mul(0.42)));
        const chantStipeUv = vec2(float(0.08).add(triX.mul(0.84)), float(0.56).add(vUv.y.mul(0.34)));
        const paleStipeUv = vec2(float(0.08).add(triX.mul(0.84)), float(0.08).add(vUv.y.mul(0.34)));
        const stipeScanUv = select(
          isBolet.greaterThan(0.5),
          boletStipeUv,
          select(isChant.greaterThan(0.5), chantStipeUv, paleStipeUv),
        );
        const fUv = select(
          scanActive,
          select(isSkirtOrMoss.and(isSpecialCohort), mossQuadUv, select(isCap, capScanUv, select(isGill, gillScanUv, stipeScanUv))),
          vUv,
        );

        const triBarkU = abs(fract(vUv.y.add(0.25)).mul(2).sub(1));
        const triBarkV = abs(fract(vUv.x.mul(3.0)).mul(2).sub(1));
        const dBarkUv = vec2(float(0.03).add(triBarkU.mul(0.43)), float(0.04).add(triBarkV.mul(0.92)));
        const dHeartUv = vec2(float(0.53).add(vUv.x.mul(0.43)), float(0.03).add(vUv.y.mul(0.43)));
        const mossTileU = float(1).sub(abs(fract(vUv.x).mul(2).sub(1)));
        const mossTileV = float(1).sub(abs(fract(vUv.y).mul(2).sub(1)));
        const dMossMantleUv = vec2(float(0.56).add(mossTileU.mul(0.38)), float(0.56).add(mossTileV.mul(0.38)));
        const dMossFinUv = vec2(float(0.59).add(vUv.x.mul(0.31)), float(0.59).add(vUv.y.mul(0.31)));
        const dTrefoilUv = vec2(float(0.523).add(vUv.x.mul(0.453)), float(0.094).add(vUv.y.mul(0.812)));
        const dMossUv = select(isSpecialCohort, dTrefoilUv, select(isSenCohort, dMossFinUv, dMossMantleUv));
        const dUv = select(
          scanActive,
          select(isSkirtOrMoss, dMossUv, select(isGill, dHeartUv, dBarkUv)),
          select(pKind.greaterThan(1.5), vUv, vec2(fract(vUv.x.mul(3.2).add(seedF.mul(0.4))), fract(vUv.y.mul(2.0)))),
        );

        const isBracketTop = pKind.greaterThan(0.5);
        const isTurkey = step(archParam, float(0.38));
        const isSulphur = step(float(0.38), archParam).mul(step(archParam, float(0.43)));
        const isConk = step(float(0.43), archParam);
        const bracketTopCell = select(isTurkey.greaterThan(0.5), float(FLORA_ATLAS_CELLS.turkeyTailTop), float(FLORA_ATLAS_CELLS.sulphurTinderTop));
        const bracketCell = select(isBracketTop, bracketTopCell, float(FLORA_ATLAS_CELLS.chanterelleBoletusHymenium));
        const turkeyUv = vec2(float(0.04).add(vUv.x.mul(0.92)), float(0.06).add(vUv.y.mul(0.88)));
        const sulphurUv = vec2(float(0.04).add(vUv.x.mul(0.92)), float(0.04).add(vUv.y.mul(0.42)));
        const conkUv = vec2(float(0.04).add(vUv.x.mul(0.75)), float(0.54).add(vUv.y.mul(0.42)));
        const bracketBotUv = vec2(float(0.04).add(vUv.y.mul(0.42)), float(0.54).add(vUv.x.mul(0.42)));
        const bUv = select(
          scanActive,
          select(
            isBracketTop,
            select(isTurkey.greaterThan(0.5), turkeyUv, select(isSulphur.greaterThan(0.5), sulphurUv, conkUv)),
            bracketBotUv,
          ),
          vec2(vUv.x, fract(vUv.y.add(seedF.mul(0.37)))),
        );

        const isDeadTrefoil = isDead.and(isSkirtOrMoss).and(isSpecialCohort);
        const deadCell = select(isDeadTrefoil, float(FLORA_ATLAS_CELLS.woodSorrelLeaf), float(FLORA_ATLAS_CELLS.barkMossPolypore));
        const targetCell = select(isFungi, fungiCell, select(isDead, deadCell, bracketCell)).toVar();
        const targetUv = select(isFungi, fUv, select(isDead, dUv, bUv)).toVar();

        // Uniform texture sample pair strictly BEFORE any Discard.
        const tex = sampleAtlasNode(targetCell, targetUv).toVar();
        const nrmTex = sampleNormalNode(targetCell, targetUv).toVar();
        const texLin = toLin(tex.rgb).toVar();
        const isMaskCellSol = targetCell.greaterThan(30.5).and(targetUv.x.lessThan(0.5));
        texRough.assign(select(scanActive, select(isMaskCellSol, float(0.84), clamp(nrmTex.a, float(0.14), float(0.98))), float(0.68)));

        // Dual-tier stochastic LOD crossfade & smooth distance melt.
        Discard(pxShare.lessThan(vShareLo).or(pxShare.greaterThanEqual(vShareHi)));

        If(isFungi, () => {
          If(isWart, () => {
            // 3D pyramidal veil warts on Amanita muscaria cap
            const prWart = mix(accCol.mul(0.78), accCol.mul(1.06), vUv.y);
            const scWart = gradeScan(texLin, accCol, float(0.32), float(1.04));
            albedo.assign(select(scanActive, scWart, prWart).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.0).mul(uScanOn));
            transBoost.assign(float(0.36));
          });
          If(isCap, () => {
            const inkPleat = sin(vUv.y.mul(Math.PI * 2 * 20)).mul(0.08);
            const inkMargin = smoothstep(float(0.76), float(0.99), vUv.x).mul(isInkCap);
            const inkUmbo = mix(vec3(0.52, 0.42, 0.30), vec3(0.68, 0.66, 0.62), smoothstep(float(0.04), float(0.36), vUv.x)).mul(float(0.92).add(inkPleat));
            const inkCol = mix(inkUmbo, vec3(0.04, 0.04, 0.045), inkMargin.mul(0.9));

            const flyStriate = sin(vUv.y.mul(Math.PI * 2 * 26)).mul(0.05).mul(smoothstep(float(0.74), float(0.98), vUv.x));
            const flyCol = mix(folCol.mul(1.06), folCol.mul(vec3(1.22, 0.92, 0.66)), smoothstep(float(0.55), float(0.98), vUv.x)).add(flyStriate);

            const chantCol = mix(folCol.mul(0.82), folCol.mul(1.24), smoothstep(float(0.06), float(0.86), vUv.x))
              .mul(float(0.92).add(sin(vUv.x.mul(22.0)).mul(0.08)));

            const boletRim = mix(folCol.mul(1.05), mix(folCol.mul(1.38), baseCol, float(0.36)), smoothstep(float(0.76), float(0.98), vUv.x));
            const specCap = select(
              isFly.greaterThan(0.5),
              flyCol,
              select(isChant.greaterThan(0.5), chantCol, select(isBolet.greaterThan(0.5), boletRim, inkCol)),
            );
            const inkTarget = mix(vec3(0.54, 0.54, 0.55), vec3(0.025, 0.025, 0.03), inkMargin.mul(0.94));
            const capTarget = select(
              isFly.greaterThan(0.5),
              folCol,
              select(isChant.greaterThan(0.5), folCol, select(isBolet.greaterThan(0.5), folCol, inkTarget)),
            );
            const chantBowlAo = select(isChant.greaterThan(0.5), mix(float(0.68), float(1.08), smoothstep(float(0.0), float(0.85), vUv.x)), float(1));
            const scCap = gradeScan(texLin, capTarget, select(isInkCap.greaterThan(0.5), float(0.54), float(0.20)), float(1.06)).mul(chantBowlAo);
            albedo.assign(select(scanActive, scCap, specCap).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.7).mul(uScanOn));
            transBoost.assign(select(scanActive, nrmTex.b.mul(0.75), float(0.32)));
            glossBoost.assign(isFly.mul(0.24).add(inkMargin.mul(0.28)).add(isBolet.mul(0.18)).add(0.05));
          });
          If(isGill, () => {
            const gillAo = float(0.56).add(smoothstep(float(0.12), float(0.92), vUv.x).mul(0.44));
            const radStriate = float(0.84).add(sin(vUv.y.mul(Math.PI * 2 * 30)).mul(0.16));
            const chantGills = mix(folCol.mul(0.86), accCol.mul(1.08), vUv.x).mul(radStriate);
            const boletPores = mix(baseCol.mul(0.92), vec3(0.76, 0.72, 0.34), smoothstep(float(0.15), float(0.85), vUv.x))
              .mul(float(0.9).add(tex.b.mul(0.15)));
            const darkInkGills = mix(vec3(0.1, 0.09, 0.09), vec3(0.03, 0.03, 0.035), vUv.x);
            const agaricGills = tintScan(texLin, baseCol, float(0.72)).mul(radStriate).mul(gillAo);
            const prGill = select(
              isChant.greaterThan(0.5),
              chantGills,
              select(isBolet.greaterThan(0.5), boletPores, select(isInkCap.greaterThan(0.5), darkInkGills, agaricGills)),
            );
            const gillTarget = select(
              isChant.greaterThan(0.5),
              folCol,
              select(isBolet.greaterThan(0.5), vec3(0.74, 0.68, 0.32), select(isInkCap.greaterThan(0.5), vec3(0.14, 0.13, 0.12), baseCol)),
            );
            const scGill = gradeScan(texLin, gillTarget, float(0.22), float(1.06)).mul(gillAo);
            albedo.assign(select(scanActive, scGill, prGill).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2.4).mul(uScanOn));
            transBoost.assign(float(0.28));
          });
          If(isSkirtOrMoss, () => {
            const isMossCollarF = isSpecialCohort;
            const topShade = mix(vec3(0.58, 0.54, 0.48), accCol, smoothstep(float(0.0), float(0.45), vUv.x));
            const pleatWave = float(0.9).add(sin(vUv.y.mul(Math.PI * 2 * 14)).mul(0.1));
            const prSkirt = topShade.mul(pleatWave);
            const scSkirt = gradeScan(texLin, topShade, float(0.32), float(1.04));
            const prCollarMoss = mix(vec3(0.12, 0.24, 0.05), vec3(0.28, 0.42, 0.12), vUv.y);
            const scCollarMoss = gradeScan(texLin, vec3(0.22, 0.36, 0.09), float(0.24), float(1.08));
            albedo.assign(select(isMossCollarF, select(scanActive, scCollarMoss, prCollarMoss), select(scanActive, scSkirt, prSkirt)).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(select(isMossCollarF, float(1.8), float(1.2))).mul(uScanOn));
            transBoost.assign(select(isMossCollarF, float(0.56), float(0.42)));
            pubescence.assign(select(isMossCollarF, float(0.40), float(0)));
            texRough.assign(select(isMossCollarF, float(0.88), float(0.68)));
          });
          If(pKind.lessThan(0.5), () => {
            const capShadow = float(0.56).add(smoothstep(float(0.98), float(0.64), vUv.y).mul(0.44));
            const soilCollar = smoothstep(float(0.0), float(0.24), vUv.y);
            const fiber = float(0.92).add(sin(vUv.x.mul(Math.PI * 2 * 14)).mul(0.08));
            const retic = sin(vUv.x.mul(38).add(vUv.y.mul(22))).mul(sin(vUv.x.mul(38).sub(vUv.y.mul(22)))).mul(0.12).mul(isBolet).mul(smoothstep(float(0.35), float(0.85), vUv.y));
            const stemBaseTint = select(
              isChant.greaterThan(0.5),
              mix(folCol.mul(0.85), baseCol.mul(1.06), float(0.5)),
              select(isInkCap.greaterThan(0.5), vec3(0.84, 0.84, 0.82), baseCol),
            );
            const humusTone = mix(vec3(0.08, 0.055, 0.032), stemBaseTint.add(retic), soilCollar);
            const scStipeCol = mix(vec3(0.10, 0.07, 0.04), gradeScan(texLin, stemBaseTint, select(isInkCap.greaterThan(0.5), float(0.45), float(0.24)), float(1.05)), soilCollar).mul(capShadow);
            const prStipe = humusTone.mul(mix(float(0.74), float(1.04), vUv.y)).mul(capShadow).mul(fiber);
            albedo.assign(select(scanActive, scStipeCol, prStipe).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
            transBoost.assign(float(0.18));
          });
        }).ElseIf(isDead, () => {
          If(isSkirtOrMoss, () => {
            const isTuftFin = isSenCohort;
            const isColTrefoil = isSpecialCohort;
            const finEdge = abs(vUv.x.sub(0.5)).mul(2.0);
            const spikyH = float(0.46).add(abs(sin(vUv.x.mul(24.0).add(seedF.mul(6.28)))).mul(0.48)).sub(finEdge.mul(0.26));
            const sorrelProcEnv = sin(pow(clamp(vUv.y, float(0.04), float(1)), float(0.68)).mul(Math.PI * 0.92)).mul(
              float(1).sub(smoothstep(float(0.14), float(0.0), abs(vUv.x.sub(0.5))).mul(smoothstep(float(0.78), float(0.96), vUv.y)).mul(0.42)),
            );
            const trefoilProcCut = abs(vUv.x.sub(0.5)).mul(2.04).greaterThan(sorrelProcEnv);
            Discard(isTuftFin.and(vUv.y.greaterThan(spikyH)).or(isColTrefoil.and(select(scanActive, tex.a.lessThan(0.34), trefoilProcCut))));
            const mRad = length(vUv.sub(0.5)).mul(2);
            const mossPile = float(0.88).add(sin(vUv.x.mul(44)).mul(cos(vUv.y.mul(44))).mul(0.12));
            const mossHummock = float(0.84).add(sin(vUv.x.mul(18.0)).mul(cos(vUv.y.mul(14.0))).mul(0.16));
            const prMoss = mix(vec3(0.10, 0.22, 0.04), accCol.mul(1.28), float(1).sub(mRad.mul(0.35))).mul(mossPile).mul(mossHummock);
            const scMoss = gradeScan(texLin, accCol.mul(1.05), float(0.64), float(1.12)).mul(mossHummock);
            const tuftShootTint = select(
              isTuftFin,
              mix(vec3(0.52, 0.62, 0.44), vec3(1.18, 1.32, 0.76), smoothstep(float(0.08), float(0.88), vUv.y)),
              vec3(1, 1, 1),
            );
            const mossOut = select(scanActive, scMoss, prMoss).mul(tuftShootTint);
            const trefoilCol = select(scanActive, gradeScan(texLin, vec3(0.28, 0.52, 0.16), float(0.24), float(1.10)), vec3(0.28, 0.52, 0.16).mul(float(0.88).add(vUv.y.mul(0.22))));
            albedo.assign(select(isColTrefoil, trefoilCol, mossOut).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2.0).mul(uScanOn));
            transBoost.assign(select(isColTrefoil, float(0.82), select(isTuftFin, float(0.74), float(0.58))));
            glossBoost.assign(select(isColTrefoil, float(0.12), float(0)));
            pubescence.assign(select(isColTrefoil, float(0.05), float(0.12)));
            texRough.assign(select(isColTrefoil, float(0.52), float(0.90)));
          });
          If(isGill, () => {
            const rRing = length(vUv.sub(0.5)).mul(2);
            const rings = sin(rRing.mul(36)).mul(0.14).add(0.86);
            const radialCrack = smoothstep(float(0.06), float(0.01), abs(sin(atan(vUv.y.sub(0.5), vUv.x.sub(0.5)).mul(7.0)))).mul(smoothstep(float(0.12), float(0.65), rRing));
            const rotHollow = mix(float(0.018), float(0.88), smoothstep(float(0.24), float(0.82), rRing)).mul(float(1).sub(radialCrack.mul(0.32)));
            const heartBase = mix(vec3(0.28, 0.19, 0.11), vec3(0.14, 0.09, 0.055), smoothstep(float(0.42), float(0.98), rRing));
            const scHeart = gradeScan(texLin, heartBase, float(0.35), float(1.02)).mul(rings).mul(rotHollow).mul(tone);
            const prHeart = heartBase.mul(rings).mul(rotHollow).mul(tone);
            albedo.assign(select(scanActive, scHeart, prHeart));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
            transBoost.assign(float(0.05));
          });
          If(pKind.lessThanEqual(1.5), () => {
            const humusBelly = smoothstep(float(-0.25), float(0.32), vWorldNorm.y);
            const grainLine = float(0.88).add(sin(vUv.y.mul(52).add(sin(vUv.x.mul(12)).mul(2.4))).mul(0.12));
            const weatheredWood = mix(
              vec3(0.17, 0.095, 0.055),
              mix(vec3(0.32, 0.185, 0.11), folCol.mul(1.12), float(0.42)),
              smoothstep(float(0.08), float(0.82), vWorldNorm.y),
            ).mul(grainLine);
            const woodTone = weatheredWood.mul(mix(float(0.58), float(1.05), humusBelly));
            const bark = woodTone.mul(float(0.85).add(tex.r.mul(0.38)));
            const mossUp = smoothstep(float(0.2), float(0.7), vWorldNorm.y);
            const scBark = gradeScan(texLin, woodTone, float(0.28), float(1.06));
            const scMossMask = clamp(mossUp.mul(smoothstep(float(0.01), float(0.09), texLin.g.sub(texLin.r.mul(0.88))).mul(0.85).add(0.18)).mul(accShare), float(0), float(0.84));
            const scDead = mix(scBark, accCol.mul(1.26), scMossMask).mul(tone);
            const prDead = mix(bark, accCol.mul(float(1.15).add(tex.g.mul(0.32))).mul(tone), clamp(mossUp.mul(tex.g).mul(accShare), float(0), float(0.88)));
            albedo.assign(select(scanActive, scDead, prDead));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2.0).mul(uScanOn));
            transBoost.assign(float(0.08));
          });
        }).Else(() => {
          // bracket: turkeyTail (arch <= 0.38), sulphurShelf (0.38 < arch < 0.43), tinderConk (arch >= 0.43)
          const isTop = pKind.greaterThan(0.5);
          If(isTop, () => {
            const rim = smoothstep(float(0.76), float(0.98), vUv.x).mul(accShare);
            const algaeMask = smoothstep(float(0.24), float(0.02), vUv.x).mul(tex.g.mul(0.45)).mul(0.52).mul(float(1).sub(isSulphur.mul(0.8)));

            const zoneRing = sin(vUv.x.mul(select(isTurkey.greaterThan(0.5), float(46), select(isConk.greaterThan(0.5), float(26), float(24))))).mul(0.5).add(0.5);
            const turkeyBands = mix(vec3(0.14, 0.08, 0.04), folCol.mul(1.28), smoothstep(float(0.2), float(0.8), zoneRing));
            const sulphurZone = mix(folCol.mul(1.12), accCol.mul(1.14), smoothstep(float(0.58), float(0.96), vUv.x).mul(0.65).add(zoneRing.mul(0.25)));
            const conkFurrows = mix(folCol.mul(0.68), accCol.mul(1.16), smoothstep(float(0.25), float(0.82), zoneRing));
            const conkWarmRim = mix(conkFurrows, vec3(0.48, 0.24, 0.1), smoothstep(float(0.84), float(0.98), vUv.x));

            const specTop = select(
              isSulphur.greaterThan(0.5),
              sulphurZone,
              select(isConk.greaterThan(0.5), conkWarmRim, mix(turkeyBands, accCol, rim)),
            );
            const bracketBaseAo = mix(select(isSulphur.greaterThan(0.5), float(0.42), float(0.66)), float(1.05), smoothstep(float(0.0), float(0.65), vUv.x));
            const sulRings = sin(vUv.x.mul(22.0)).mul(0.5).add(0.5);
            const sulInner = mix(vec3(0.66, 0.11, 0.006), vec3(0.86, 0.25, 0.015), sulRings.mul(0.65).add(vUv.x.mul(0.35)));
            const sulphurTarget = mix(sulInner, vec3(0.95, 0.72, 0.055), smoothstep(float(0.66), float(0.95), vUv.x));
            const scSulphur = mix(
              gradeScan(texLin, sulphurTarget, float(0.76), float(0.92)),
              sulphurTarget.mul(scanLum(texLin).mul(0.95).add(0.46)),
              float(0.64),
            );
            const conkNeutral = mix(vec3(scanLum(texLin)).mul(vec3(1.02, 1.0, 0.96)), texLin, smoothstep(float(0.76), float(0.98), vUv.x).mul(0.55));
            const conkTarget = mix(folCol.mul(1.08), accCol.mul(1.12), smoothstep(float(0.62), float(0.96), vUv.x));
            const scConk = mix(
              gradeScan(conkNeutral, conkTarget, float(0.58), float(1.06)),
              conkTarget.mul(scanLum(texLin).mul(0.88).add(0.32)),
              float(0.64),
            );
            const scTurkeyStd = mix(gradeScan(texLin, folCol, float(0.30), float(1.02)), vec3(scanLum(texLin)).mul(vec3(1.08, 0.96, 0.86)), float(0.16));
            const zonateRing = float(0.84).add(sin(vUv.x.mul(28.0)).mul(0.16));
            const lipMask = smoothstep(float(0.80), float(0.96), vUv.x);
            const turkeyWarmRim = mix(folCol.mul(zonateRing), accCol.mul(0.86), lipMask);
            const scTurkeyWarm = mix(
              gradeScan(texLin, turkeyWarmRim, float(0.70), float(1.04)),
              turkeyWarmRim.mul(scanLum(texLin).mul(0.68).add(0.24)),
              float(0.64),
            );
            const scTurkey = select(accShare.greaterThan(0.75), scTurkeyWarm, scTurkeyStd);
            const scTop = select(isSulphur.greaterThan(0.5), scSulphur, select(isConk.greaterThan(0.5), scConk, scTurkey)).mul(bracketBaseAo);
            const withAlgae = mix(select(scanActive, scTop, specTop), vec3(0.22, 0.36, 0.14), algaeMask);
            albedo.assign(withAlgae.mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(select(isSulphur.greaterThan(0.5), float(2.6), float(1.8))).mul(uScanOn));
            transBoost.assign(isSulphur.mul(0.18).add(0.1));
            glossBoost.assign(isSulphur.mul(0.14).add(0.05));
          });
          If(isTop.not(), () => {
            const poreRadialAo = mix(float(0.42), float(0.92), smoothstep(float(0.06), float(0.86), vUv.x));
            const warmPoreTarget = baseCol.mul(0.64);
            const scTurkeyBot = select(
              accShare.greaterThan(0.75),
              mix(
                gradeScan(texLin, warmPoreTarget, float(0.60), float(1.04)),
                warmPoreTarget.mul(scanLum(texLin).mul(0.55).add(0.24)),
                float(0.56),
              ).mul(poreRadialAo),
              gradeScan(texLin, vec3(0.84, 0.81, 0.74), float(0.76), float(1.10)),
            );
            const scBot = select(
              isSulphur.greaterThan(0.5),
              gradeScan(texLin, vec3(0.94, 0.72, 0.08), float(0.66), float(1.04)),
              select(
                isTurkey.greaterThan(0.5),
                scTurkeyBot,
                mix(gradeScan(texLin, baseCol, float(0.56), float(1.04)), baseCol.mul(scanLum(texLin).mul(0.62).add(0.42)), float(0.58)),
              ),
            ).mul(tone);
            const prBot = baseCol.mul(float(0.9).add(tex.g.mul(0.2))).mul(tone);
            albedo.assign(select(scanActive, scBot, prBot));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
            transBoost.assign(float(0.14));
          });
        });

        // Snow dusting on mossy nurse logs and shelf brackets.
        const upSnow = smoothstep(float(0.32), float(0.8), vWorldNorm.y).mul(clamp(uWetSnow.y, float(0), float(1))).mul(select(isFungi, float(0), float(1)));
        albedo.assign(mix(albedo, vec3(0.86, 0.9, 0.96), clamp(upSnow.mul(0.88), float(0), float(0.9))));
      }

      if (isCutout) {
        Discard(uShadowPass.greaterThan(0.5).and(alphaOut.lessThan(0.45)));
      }

      const litOut = vec3(0, 0, 0).toVar();
      If(uShadowPass.lessThan(0.5), () => {
        // Direct + sky + canopy-bounce + volumetric crown AO + directional self-shadow + true two-sided chlorophyll transmission + pubescent sheen + rain glints.
        // Flip normal by `frontFacing` strictly for thin double-sided laminae & petals/bells (never for solid stems/fruits/fungi/brackets).
        const baseN = normalize(vWorldNorm);
        const isForbBellF = isCutout ? fArch.greaterThan(1.5).and(fArch.lessThan(2.5)).and(pKind.greaterThan(2.5)).and(pKind.lessThan(3.5)) : float(0).greaterThan(0.5);
        const bellInner = isCutout ? select(isForbBellF.and(frontFacing.not()), float(1), float(0)) : float(0);
        const isTwoSidedThin = isCutout
          ? select(
              fArch.lessThan(0.5),
              pKind.greaterThan(0.5).and(pKind.lessThan(2.5)),
              select(
                fArch.greaterThan(1.5).and(fArch.lessThan(2.5)),
                pKind.lessThan(0.5).or(pKind.greaterThan(1.5).and(pKind.lessThan(3.5))),
                pKind.greaterThan(0.5),
              ),
            )
          : fArch.lessThan(3.5).and(pKind.greaterThan(2.5)).and(pKind.lessThan(3.5)).or(
              fArch.greaterThan(3.5).and(fArch.lessThan(4.5)).and(pKind.greaterThan(2.5)).and(cohort.greaterThan(1.5)),
            );
        const faceBaseN = select(isTwoSidedThin.and(frontFacing.not()), baseN.negate(), baseN);
        const dp2perp = cross(dp2, faceBaseN);
        const dp1perp = cross(faceBaseN, dp1);
        const tRaw = dp2perp.mul(duv1.x).add(dp1perp.mul(duv2.x));
        const bRaw = dp2perp.mul(duv1.y).add(dp1perp.mul(duv2.y));
        const maxSq = max(dot(tRaw, tRaw), dot(bRaw, bRaw));
        const hasFrame = maxSq.greaterThan(1e-10);
        const invMax = float(1).div(sqrt(max(maxSq, float(1e-10))));
        const fallbackTanX = normalize(cross(vec3(0, 1, 0), faceBaseN).add(vec3(1e-4, 0, 1e-4)));
        const fallbackTanY = normalize(cross(faceBaseN, fallbackTanX));
        const tanX = select(hasFrame, tRaw.mul(invMax), fallbackTanX);
        const tanY = select(hasFrame, bRaw.mul(invMax), fallbackTanY);
        const n = normalize(faceBaseN.add(tanX.mul(nrmShift.x).mul(0.48).mul(uStyleB.z)).add(tanY.mul(nrmShift.y).mul(0.48).mul(uStyleB.z)));
        const xz = vec2(vWorldPos.x, vWorldPos.z);
        const ndlRaw = dot(n, uSun);
        const ndlWrap = clamp(ndlRaw.add(uStyleA.z).div(float(1).add(uStyleA.z)), float(0), float(1));
        const bandsN = max(float(1), floor(uStyleA.y.add(0.5)));
        const ndlCel = floor(ndlWrap.mul(bandsN).add(0.5)).div(bandsN);
        const ndl = mix(ndlWrap, ndlCel, uStyleA.x);
        const viewDir = normalize(uCamPos.sub(vWorldPos));
        const halfVec = normalize(uSun.add(viewDir));
        const wet = clamp(uWetSnow.x, float(0), float(1));
        const lowSun = smoothstep(float(0.54), float(0.06), uSun.y);
        const oppNdl = max(dot(n.negate(), uSun), float(0)).mul(0.58);
        const fwdMie = pow(max(dot(viewDir, uSun.negate()), float(0)), float(2.8));
        const backLit = fwdMie.add(oppNdl).mul(float(1).sub(stiffFrag)).mul(float(0.24).add(transBoost.mul(0.34)));
        const rimTrans = pow(clamp(float(1).sub(abs(dot(n, viewDir))), float(0), float(1)), float(2.4))
          .mul(float(1).sub(stiffFrag))
          .mul(float(0.1).add(lowSun.mul(0.38)));

        const bakedAo = vAoBent.x;
        const bentN = normalize(vAoBent.yzw);
        const effRough = clamp(texRough.sub(glossBoost.mul(0.65)).sub(wet.mul(0.42)), float(0.10), float(0.98));
        const crownR = clamp(length(crownRelXZ), float(0), float(1.4));
        const crownAO = mix(float(1), mix(float(0.58), float(1.04), clamp(vGroundH.mul(0.54).add(crownR.mul(0.52)), float(0), float(1))), isCutout ? float(1) : float(0.35));
        const throatDepth = smoothstep(float(0.96), float(0.16), vUv.y);
        const bellCavityAo = mix(float(1), mix(float(0.88), float(0.18), throatDepth), bellInner);
        const bellTierAo = select(isForbBellF, float(0.84).add(clamp(vGroundH, float(0), float(1)).mul(0.16)), float(1));
        const contactAo = mix(float(1), mix(float(0.78), float(1.0), smoothstep(float(0.0), float(0.22), vGroundH)), isGroundArchF)
          .mul(crownAO)
          .mul(bellCavityAo)
          .mul(bellTierAo);
        const humusSplatter = smoothstep(float(0.065), float(0.0), vGroundH)
          .mul(float(0.12).add(wet.mul(0.22)))
          .mul(float(1).sub(clamp(uWetSnow.y, float(0), float(1))))
          .mul(isGroundArchF);
        const flatStyleAlb = mix(albedo, mix(folCol, accCol, accShare.mul(bloomAmt).mul(0.4)).mul(tone), float(1).sub(uStyleB.z).mul(0.45));
        const abaxialTint = select(isTwoSidedThin, isBackFace.mul(0.14), float(0));
        const abaxialCol = flatStyleAlb.mul(vec3(0.88, 0.98, 0.86));
        const sidedAlb = mix(flatStyleAlb, abaxialCol, abaxialTint);
        const rawAlb = mix(sidedAlb, vec3(0.1, 0.075, 0.048), humusSplatter);
        const albLum = dot(rawAlb, vec3(0.2126, 0.7152, 0.0722));
        const groundedAlb = max(vec3(0, 0, 0), mix(vec3(albLum, albLum, albLum), rawAlb, uStyleC.y));

        // Colored multi-bounce botanical indirect AO (`pow(ao, 1 - 0.55 * albedo)`).
        const aoExponent = max(vec3(0.25, 0.25, 0.25), vec3(1, 1, 1).sub(groundedAlb.mul(0.55)));
        const multiBounceAo = pow(vec3(bakedAo, bakedAo, bakedAo), aoExponent).mul(contactAo);

        const sunLeft = world?.sun ? world.sun(xz) : float(1);
        const sun3dVis = world?.sun3d ? world.sun3d(vWorldPos, faceBaseN) : float(1);
        const directSun = sunLeft.mul(sun3dVis);
        const bellSunMask = mix(float(1), smoothstep(float(0.62), float(1.0), vUv.y).mul(0.45), bellInner);
        const skyVis = world?.sky ? world.sky(xz) : float(1);
        const canopyTint = world?.tint ? world.tint(xz) : vec3(1, 1, 1);

        const sunHoriz = normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)));
        const sunSide = dot(crownRelXZ, sunHoriz);
        const selfMin = float(world?.sun3d ? 0.90 : 0.78);
        const selfMax = float(world?.sun3d ? 1.04 : 1.06);
        const selfShadow = mix(selfMin, selfMax, smoothstep(float(-0.55), float(0.55), sunSide.add(vGroundH.sub(0.4).mul(0.5))));
        // Direct sun micro-occlusion driven by the baked bent sky direction.
        const bentDirect = mix(float(0.52), float(1.0), smoothstep(float(-0.18), float(0.32), dot(bentN, uSun)));

        // Oren-Nayar rough diffuse term modulated by `effRough`.
        const ndv = clamp(dot(n, viewDir), float(0.02), float(1));
        const sigma2 = effRough.mul(effRough);
        const onA = float(1.0).sub(float(0.5).mul(sigma2.div(sigma2.add(0.33))));
        const onB = float(0.45).mul(sigma2.div(sigma2.add(0.09)));
        const vProj = normalize(viewDir.sub(n.mul(ndv)).add(vec3(1e-4, 0, 1e-4)));
        const lProj = normalize(uSun.sub(n.mul(ndlRaw)).add(vec3(1e-4, 0, 1e-4)));
        const onAz = max(dot(vProj, lProj), float(0));
        const sinAlpha = sqrt(max(float(0), float(1).sub(min(ndv, clamp(ndlRaw, float(0), float(1))).pow(2))));
        const tanBeta = sqrt(max(float(0), float(1).sub(max(ndv, clamp(ndlRaw, float(0), float(1))).pow(2)))).div(max(max(ndv, clamp(ndlRaw, float(0), float(1))), float(0.08)));
        const orenNayar = mix(float(1), onA.add(onB.mul(onAz).mul(sinAlpha).mul(min(tanBeta, float(1.25)))), uStyleB.z);

        const sunWeight = clamp(ndl.mul(0.86).add(0.14).mul(orenNayar).mul(directSun).mul(bellSunMask).mul(selfShadow).mul(bentDirect), float(0), float(1));
        const warmSunTint = uSunTint.mul(mix(vec3(1, 1, 1), vec3(1.16, 1.06, 0.82), uStyleB.w)).mul(uStyleC.w);
        const coolShade = uShadeTint.mul(mix(vec3(1, 1, 1), vec3(0.8, 0.96, 1.2), uStyleC.x));
        // (A fern's leaflets each lie their own way: those that look to the sky are the lighter ones, also in the shade.)
        const isFern = through.greaterThan(0.001), fernSky = isCutout ? (select(isFern, mix(float(0.34), float(1.22), smoothstep(float(-0.55), float(0.9), n.y)), float(1)) as unknown as Float) : float(1);
        const skyFill = coolShade.mul(float(0.24).add(max(bentN.y, float(0)).mul(0.72))).mul(skyVis).mul(fernSky);
        // (What hides the sky from a fern's leaflet hides the sun from it only in part: that is the shadows' own work.)
        const sunAo = mix(multiBounceAo, vec3(1, 1, 1), select(isFern, float(0.42), float(0))) as unknown as Vec3;
        const lighting = skyFill.mul(float(1).sub(sunWeight)).mul(multiBounceAo).add(warmSunTint.mul(sunWeight).mul(sunAo));
        const sss = groundedAlb
          .mul(vec3(1.24, 1.38, 0.48))
          .mul(warmSunTint)
          .mul(backLit.mul(float(1).add(lowSun.mul(0.55))).add(rimTrans))
          .mul(directSun)
          .mul(multiBounceAo)
          .mul(float(1).sub(clamp(uWetSnow.y, float(0), float(1))))
          .mul(uStyleA.w);
        // A fern's blade is thin: with the sun behind it, it glows yellow-green in its own light and dark, veins and all.
        const glow = groundedAlb
          .mul(vec3(1.4, 1.56, 0.42))
          .mul(warmSunTint)
          .mul(max(dot(n.negate(), uSun), float(0)).mul(1.1).add(fwdMie.mul(0.42)))
          .mul(through)
          .mul(directSun)
          .mul(sunAo)
          .add(groundedAlb.mul(vec3(1.3, 1.5, 0.45)).mul(coolShade).mul(max(n.y.negate(), float(0))).mul(through).mul(skyVis).mul(multiBounceAo).mul(0.9))
          .mul(float(1).sub(clamp(uWetSnow.y, float(0), float(1))))
          .mul(uStyleA.w);
        const passed = isCutout ? (select(through.greaterThan(0.001), glow, sss) as Vec3) : sss;
        const fres = clamp(float(1).sub(abs(dot(n, viewDir))), float(0), float(1));
        const rimStyle = groundedAlb.mul(warmSunTint.add(coolShade).mul(0.5)).mul(pow(fres, float(2.2))).mul(uStyleC.z).mul(0.42);
        const charliePow = mix(float(2.2), float(3.4), effRough);
        const trichomeSheen = warmSunTint.add(coolShade).mul(0.5).mul(pow(fres, charliePow)).mul(pubescence.add(effRough.mul(0.12))).mul(0.30).mul(skyVis).mul(multiBounceAo);

        // GGX microfacet specular lobe driven by per-texel `effRough`, analytic dappled-canopy specular IBL + Lagarde Specular AO, and Kajiya-Kay fiber scatter.
        const ndh = max(dot(n, halfVec), float(0));
        const alphaGgx = max(effRough.mul(effRough), float(0.04));
        const a2 = alphaGgx.mul(alphaGgx);
        const denomGgx = ndh.mul(ndh).mul(a2.sub(1.0)).add(1.0);
        const dGgx = a2.div(denomGgx.mul(denomGgx).mul(Math.PI));
        const fresSchlick = float(0.032).add(float(0.12).mul(pow(float(1).sub(clamp(dot(halfVec, viewDir), float(0), float(1))), float(5.0))));
        const specScale = (isCutout ? float(0.14) : float(0.24)).mul(mix(float(1), float(0.45), abaxialTint));
        const ggxLobe = dGgx.mul(fresSchlick).mul(specScale).mul(float(0.6).add(glossBoost.mul(1.8)).add(wet.mul(1.2)));
        const dropletGlint = pow(ndh, float(128)).mul(wet.mul(0.65)).mul(smoothstep(float(0.35), float(0.95), fract(sin(dot(vUv.mul(18.0), vec2(12.9898, 78.233))).mul(43758.5))));
        const cuticle = clamp(ggxLobe.add(dropletGlint), float(0), float(1.4)).mul(directSun).mul(bentDirect).mul(float(1).sub(bellInner)).mul(selfShadow).mul(uStyleB.z);
        const specAo = clamp(pow(bakedAo.add(ndv), pow(float(2.0), effRough.mul(-16.0).sub(1.0))).sub(1.0).add(bakedAo), float(0), float(1));
        const reflDir = normalize(n.mul(dot(n, viewDir).mul(2.0)).sub(viewDir));
        const skyIblDom = mix(
          vec3(0.035, 0.055, 0.038),
          mix(coolShade.mul(0.92), vec3(0.56, 0.74, 0.96), smoothstep(float(-0.08), float(0.68), reflDir.y)),
          smoothstep(float(-0.22), float(0.32), reflDir.y),
        );
        const canopyDapple = pow(max(dot(reflDir, uSun), float(0)), mix(float(16.0), float(4.5), effRough)).mul(0.36).mul(directSun);
        const specIbl = skyIblDom
          .add(uSunTint.mul(canopyDapple))
          .mul(fresSchlick)
          .mul(specAo)
          .mul(contactAo)
          .mul(smoothstep(float(-0.35), float(0.45), reflDir.y))
          .mul(float(0.26).add(glossBoost.mul(0.55)).add(wet.mul(0.36)))
          .mul(uStyleB.z)
          .mul(skyVis);
        const isSilkOrThallus = isCutout
          ? fArch.greaterThan(0.5).and(fArch.lessThan(1.5)).and(pKind.greaterThan(2.5)).and(pKind.lessThan(3.5)).or(
              fArch.greaterThan(5.5).and(archParam.greaterThan(0.5)).and(pKind.greaterThan(0.5)),
            )
          : float(0).greaterThan(0.5);
        const fiberT = normalize(cross(faceBaseN, tanX).add(vec3(0, 0.72, 0)));
        const tdh = dot(fiberT, halfVec);
        const sinTH = sqrt(max(float(0.02), float(1).sub(tdh.mul(tdh))));
        const kkFiber = select(
          isSilkOrThallus,
          groundedAlb.mul(uSunTint).mul(pow(sinTH, float(10.0)).mul(0.26).add(fwdMie.mul(0.42))).mul(directSun.mul(0.75).add(skyVis.mul(0.25))).mul(multiBounceAo),
          vec3(0, 0, 0),
        );
        const wetMul = float(1).sub(wet.mul(0.2));
        let lit = groundedAlb.mul(canopyTint).mul(lighting).mul(wetMul).add(passed.mul(0.9)).add(uSunTint.mul(cuticle)).add(specIbl).add(kkFiber).add(rimStyle).add(trichomeSheen) as Vec3;
        if (world?.air) lit = world.air(lit, vWorldPos);
        litOut.assign(lit);
      });
      return vec4(litOut, alphaOut);
    })() as unknown as Vec4;

    return mat;
  };

  const buildBuffersAndMeshes = (cap: number) => {
    capacity = Math.max(1, cap);
    const inData = new Float32Array(capacity * FLORA_STRIDE);
    const shownWords = Math.max(1, Math.ceil(capacity / 32));
    const shownData = new Uint32Array(shownWords).fill(0xffffffff);

    inAttr = new THREE.StorageBufferAttribute(inData, 4);
    shownAttr = new THREE.StorageBufferAttribute(shownData, 1);
    outInstAttr = toCard.add(new THREE.StorageBufferAttribute(capacity * 2 * tiers, 4));
    outWindAttr = toCard.add(new THREE.StorageBufferAttribute(capacity * tiers, 4));

    const inStore = storage(inAttr, "vec4", capacity * 2).toReadOnly();
    const shownStore = storage(shownAttr, "uint", shownWords).toReadOnly();
    const outInstStore = storage(outInstAttr, "vec4", capacity * 2 * tiers);
    const outWindStore = storage(outWindAttr, "vec4", capacity * tiers);
    const outInstR = storage(outInstAttr, "vec4", capacity * 2 * tiers).toReadOnly();
    const outWindR = storage(outWindAttr, "vec4", capacity * tiers).toReadOnly();

    // Pass 2: unified frustum/season/LOD culling + wind slot promotion.
    cullPass = Fn(() => {
      const idx = instanceIndex;
      const activeN = uint(uCtrl.x);
      If(idx.lessThan(activeN), () => {
        const word = shownStore.element(idx.div(uint(32)));
        const isShown = word.bitAnd(uint(1).shiftLeft(idx.mod(uint(32)))).notEqual(uint(0));
        If(isShown, () => {
          const p0 = inStore.element(idx.mul(uint(2))).toConst();
          const p1 = inStore.element(idx.mul(uint(2)).add(uint(1))).toConst();
          const pos = vec3(p0.x, p0.y, p0.z);
          const spIdx = int(p0.w.add(0.5)).toConst();
          const traits = (uTraits.element(spIdx) as unknown as Vec4).toConst();
          const specMeta = (uSpecMeta.element(spIdx) as unknown as Vec4).toConst();
          const archIdxF = specMeta.x;
          const archIdxU = uint(archIdxF.add(0.5));
          const showMask = uint(uCtrl.y);
          const archVis = showMask.bitAnd(uint(1).shiftLeft(archIdxU)).notEqual(uint(0));

          const seas = evalSeasonGpu(traits.x, uFrustum.w);
          const maxRange = traits.w.mul(uDetail.x);

          const delta = pos.sub(uCamPos);
          const away = length(delta);
          const fwd = dot(delta, uCamFwd);
          const boundR = max(p1.y, p1.x).mul(1.35);
          const seed01 = fract(p1.w.mul(0.00137));
          const keepRank = fract(p1.w.mul(0.61803398875)).lessThanEqual(uDetail.y);
          const projPx = p1.x.mul(seas.scale).mul(uFrustum.z).div(max(away, float(0.25)));
          const bigEnough = projPx.greaterThanEqual(uDetail.w);

          const zClamped = max(fwd, float(0.5));
          const sideX = abs(dot(delta, uCamRight));
          const sideY = abs(dot(delta, uCamUp));
          const inFront = fwd.greaterThan(boundR.negate());
          const inConeX = sideX.lessThan(zClamped.mul(uFrustum.x).add(boundR.mul(1.6)));
          const inConeY = sideY.lessThan(zClamped.mul(uFrustum.y).add(boundR.mul(1.6)));
          const inFrust = select(uDetail.z.greaterThan(0.5), inFront.and(inConeX).and(inConeY), float(1).greaterThan(0.5));

          const wDirC = normalize(vec2(uWindTime.x, uWindTime.y).add(vec2(1e-4, 0)));
          const shelterC = world?.windShelter
            ? clamp(world.windShelter(vec2(pos.x, pos.z)), float(0), float(1))
            : float(1);
          const gustCoordC = evalWorldGustPhaseGpu(pos.x, pos.z, wDirC, float(0));
          const binFC = fract(gustCoordC.div(Math.PI * 2)).mul(FLORA_AMBIENT_SLOTS);
          const binIdx0 = uint(floor(binFC)).mod(uint(FLORA_AMBIENT_SLOTS));
          const ambSlotBase = archIdxU.mul(uint(FLORA_AMBIENT_SLOTS));
          const ambBone0 = boneStateR.element(ambSlotBase.add(binIdx0).mul(uint(2)));

          const ownerU = idx.mul(uint(8)).add(archIdxU).add(uint(1));
          const pHash = ownerU.mul(uint(2654435761)).div(uint(65536)).mod(uint(FLORA_PROMOTED_SLOTS));
          const gSlot = uint(FLORA_ARCHETYPES.length * FLORA_AMBIENT_SLOTS).add(pHash);
          const prevBone0 = boneStateR.element(gSlot.mul(uint(2)));
          const prevBone1 = boneStateR.element(gSlot.mul(uint(2)).add(uint(1)));
          const wasOwner = abs(prevBone1.z.sub(float(ownerU))).lessThan(0.5);
          const deltaB = length(vec2(prevBone0.x.sub(ambBone0.x), prevBone0.y.sub(ambBone0.y)));
          const velMagC = length(vec2(prevBone0.z, prevBone0.w));
          const stillRebounding = deltaB.add(velMagC.mul(0.08)).greaterThan(0.015);
          const fCull = evalLocalForcesGpu(pos.x, pos.z);
          const wantPromote = specMeta.w.greaterThan(0.001).and(fCull.z.greaterThan(0.001).or(wasOwner.and(stillRebounding)));

          If(
            archVis
              .and(away.lessThan(maxRange))
              .and(seas.scale.greaterThan(0.05))
              .and(keepRank)
              .and(bigEnough)
              .and(inFrust),
            () => {
              const fade = float(1).sub(smoothstep(maxRange.mul(0.82), maxRange, away));
              const hEff = p1.x.mul(seas.scale).mul(float(0.76).add(fade.mul(0.24)));
              const rEff = p1.y.mul(float(0.82).add(fade.mul(0.18)));
              const packedVar = uint(specMeta.y.add(0.5)).mod(uint(FERN_BIT));
              const isFernC = specMeta.y.greaterThan(FERN_BIT - 0.5);
              const varStart = packedVar.div(uint(64));
              const rawVarCount = packedVar.mod(uint(64));
              const varCount = select(rawVarCount.greaterThan(uint(0)), rawVarCount, uint(1));
              const localVar = uint(floor(abs(p1.w).add(0.5))).mod(varCount);
              const variantIdx = varStart.add(localVar);
              const windSlotVal = select(wantPromote, float(gSlot), binFC);
              const promoFlag = select(wantPromote, float(1), float(0));
              If(wantPromote.and(uShadowPass.lessThan(0.5)), () => {
                promotedMetaW.element(pHash).assign(vec4(pos.x, pos.z, archIdxF.add(seed01.mul(0.5)), float(ownerU)));
              });
              const cullLodDist = uLodDist.mul(select(uShadowPass.greaterThan(0.5), float(0.45), float(1.0)));
              const firstSplit = cullLodDist.mul(select(isFernC, float(FERN_SPLITS[0]), float(1)));
              const lastSplit = cullLodDist.mul(FERN_SPLITS[1]);
              If(away.lessThan(firstSplit.mul(1.16)), () => {
                const first0 = atomicLoad(drawStore.element(variantIdx.mul(uint(5)).add(uint(4))));
                const slot0 = atomicAdd(drawStore.element(variantIdx.mul(uint(5)).add(uint(1))), uint(1));
                const outIdx0 = first0.add(slot0);
                outInstStore.element(outIdx0.mul(uint(2))).assign(vec4(pos, p0.w));
                outInstStore.element(outIdx0.mul(uint(2)).add(uint(1))).assign(vec4(hEff, rEff, p1.z, seed01));
                outWindStore.element(outIdx0).assign(vec4(windSlotVal, float(0), shelterC, promoFlag));
              });
              if (tiers > FLORA_TIERS) {
                If(isFernC.and(away.greaterThan(lastSplit.mul(0.84))), () => {
                  const drawIdx2 = uint(2 * V).add(variantIdx);
                  const first2 = atomicLoad(drawStore.element(drawIdx2.mul(uint(5)).add(uint(4))));
                  const slot2 = atomicAdd(drawStore.element(drawIdx2.mul(uint(5)).add(uint(1))), uint(1));
                  const outIdx2 = first2.add(slot2);
                  outInstStore.element(outIdx2.mul(uint(2))).assign(vec4(pos, p0.w));
                  outInstStore.element(outIdx2.mul(uint(2)).add(uint(1))).assign(vec4(hEff, rEff, p1.z, seed01));
                  outWindStore.element(outIdx2).assign(vec4(windSlotVal, float(2), shelterC, promoFlag));
                });
              }
              If(away.greaterThan(firstSplit.mul(0.84)).and(isFernC.not().or(away.lessThan(lastSplit.mul(1.16)))), () => {
                const drawIdx1 = uint(V).add(variantIdx);
                const first1 = atomicLoad(drawStore.element(drawIdx1.mul(uint(5)).add(uint(4))));
                const slot1 = atomicAdd(drawStore.element(drawIdx1.mul(uint(5)).add(uint(1))), uint(1));
                const outIdx1 = first1.add(slot1);
                outInstStore.element(outIdx1.mul(uint(2))).assign(vec4(pos, p0.w));
                outInstStore.element(outIdx1.mul(uint(2)).add(uint(1))).assign(vec4(hEff, rEff, p1.z, seed01));
                outWindStore.element(outIdx1).assign(vec4(windSlotVal, float(1), shelterC, promoFlag));
              });
            },
          );
        });
      });
    })().compute(1).setName("flora-cull");

    ensureSharedGeometries();
    cutoutMat = buildMaterial(true, outInstR, outWindR);
    cutoutMesh = freedOnceDrawn(new THREE.Mesh(cutoutGeo, cutoutMat));
    cutoutMesh.name = "flora-cutout";
    cutoutMesh.frustumCulled = false;
    group.add(cutoutMesh);

    solidMat = buildMaterial(false, outInstR, outWindR);
    solidMesh = freedOnceDrawn(new THREE.Mesh(solidGeo, solidMat));
    solidMesh.name = "flora-solid";
    solidMesh.frustumCulled = false;
    group.add(solidMesh);
  };

  const disposeBuffersAndMeshes = () => {
    group.remove(cutoutMesh);
    group.remove(solidMesh);
    cullPass.dispose();
    cutoutMat.dispose();
    solidMat.dispose();
    letGoOfNodes(cutoutMat);
    letGoOfNodes(solidMat);
    albedoNodes.length = 0;
    normalNodes.length = 0;
    fern.forgetNodes();
    inAttr.dispose();
    shownAttr.dispose();
    outInstAttr.dispose();
    outWindAttr.dispose();
  };

  let lastWindStepTimeS = Number.NaN;
  let gustPhase = 0;
  let forceCount = 0;

  // The species with a habit are drawn by a layer of their own, made once one of them is planted (again if a new habit
  // comes): a host that lists every species there is fetches pictures only for those it plants.
  let herbs: HerbLayer | null = null;
  /** For `showFlora`, when there are herbs: which plant each of the classic rows is. */
  let classicIds: number[] | null = null;
  const herbsFor = (rows: number, planted: readonly FloraSpecies[]): HerbLayer | null => {
    const now = herbHabitsOf(planted), wanted = [...new Set([...(herbs?.habits ?? []), ...now])];
    if (now.length === 0 || (herbs && wanted.length === herbs.habits.length)) return herbs;
    if (herbs) { group.remove(herbs.object); herbs.dispose(); }
    herbs = createHerbLayer(
      {
        world, camPos: uCamPos, camFwd: uCamFwd, camRight: uCamRight, camUp: uCamUp, frustum: uFrustum, detail: uDetail, lodDistance: uLodDist, shadowPass: uShadowPass, pattern: uPattern,
        sun: uSun, sunTint: uSunTint, shadeTint: uShadeTint, wind: uWindTime, windStep: uWindStep, wetSnow: uWetSnow,
        thingDeform: (base, r, h, arch) => evalThingDeformGpu(base, r, h, arch) as unknown as Vec4,
        localForces: (x, z) => evalLocalForcesGpu(x, z) as unknown as Vec3,
      },
      wanted, rows, scanRes,
    );
    group.add(herbs.object);
    return herbs;
  };

  const loadIntoBuffers = (instances: Float32Array, nextSpecies?: readonly FloraSpecies[]) => {
    if (nextSpecies) {
      if (nextSpecies.length > MAX_FLORA_SPECIES) {
        throw new Error(`At most ${MAX_FLORA_SPECIES} flora species supported, got ${nextSpecies.length}`);
      }
      activeSpecies = asShaped(nextSpecies);
      packSpeciesTable(activeSpecies);
      uFoliage.needsUpdate = true;
      uBase.needsUpdate = true;
      uAccent.needsUpdate = true;
      uTraits.needsUpdate = true;
      uSpecMeta.needsUpdate = true;
      const nextCells = floraCellsForSpecies(classicOnly(activeSpecies));
      if (nextCells.length !== currentCells.length || nextCells.some((c, i) => c !== currentCells[i])) {
        currentCells = nextCells;
        syncCellRemap(currentCells);
        void syncScansForCells(currentCells);
      }
      if (photographed && fern.setSpecies(activeSpecies)) void fern.load(scanRes);
    }

    const rawCount = Math.floor(instances.length / FLORA_STRIDE);
    const valid: number[] = [];
    const herbRows: number[] = [];
    const herbIds: number[] = [];
    const planted = new Set<number>();
    const ids: number[] = [];
    const varCounts = new Uint32Array(V);
    for (const a of FLORA_ARCHETYPES) counts[a] = 0;

    for (let i = 0; i < rawCount; i++) {
      const o = i * FLORA_STRIDE;
      const spIdx = Math.round(instances[o + 3]);
      const sp = activeSpecies[spIdx];
      if (!sp) continue;
      counts[sp.archetype]++;
      const id = valid.length + herbRows.length;
      if (isHerb(sp, spIdx)) {
        herbRows.push(i);
        herbIds.push(id);
        planted.add(spIdx);
        continue;
      }
      ids.push(id);
      const slice = speciesVariantSlice(sp, spIdx);
      const localVar = Math.abs(Math.round(instances[o + 7])) % slice.count;
      varCounts[slice.start + localVar]++;
      valid.push(i);
    }

    const nextCount = valid.length;
    totalCount = nextCount + herbRows.length;
    classicCount = nextCount;
    classicIds = herbRows.length ? ids : null;
    herbsFor(Math.max(herbRows.length, options.capacity ?? 0), activeSpecies.filter((_, i) => planted.has(i)))?.load(instances, activeSpecies, herbRows, herbIds);
    if (nextCount > capacity) {
      disposeBuffersAndMeshes();
      buildBuffersAndMeshes(Math.max(nextCount, capacity * 2));
    }

    const inArr = inAttr.array as Float32Array;
    for (let k = 0; k < nextCount; k++) {
      const src = valid[k] * FLORA_STRIDE;
      const dst = k * FLORA_STRIDE;
      for (let m = 0; m < FLORA_STRIDE; m++) inArr[dst + m] = instances[src + m];
    }
    inAttr.needsUpdate = true;

    const shownArr = shownAttr.array as Uint32Array;
    shownArr.fill(0xffffffff);
    shownAttr.needsUpdate = true;

    let prefix = 0;
    const drawU32 = drawArgs.array as Uint32Array;
    for (let v = 0; v < V; v++) {
      drawU32[v * 5 + 4] = prefix;
      for (let t = 1; t < tiers; t++) drawU32[(t * V + v) * 5 + 4] = t * nextCount + prefix;
      prefix += varCounts[v];
    }
    drawArgs.needsUpdate = true;

    uCtrl.value.x = nextCount;
    cullPass.count = Math.max(1, nextCount);
  };

  const initCount = Math.floor(options.instances.length / FLORA_STRIDE);
  buildBuffersAndMeshes(Math.max(1, options.capacity ?? initCount));
  loadIntoBuffers(options.instances);
  const ready: Promise<boolean> = Promise.all([classicReady, (herbs as HerbLayer | null)?.ready ?? true, fernsReady]).then(([a, b]) => a && b);

  const cullView = cameraCullView(new THREE.PerspectiveCamera(), 0);
  const sizeVec = new THREE.Vector2();

  const clampS = (k: keyof FloraStyle, v: number) => {
    const r = FLORA_STYLE_RANGES[k];
    return Math.min(r.max, Math.max(r.min, Number.isFinite(v) ? v : FLORA_LOOK_STYLES[look][k]));
  };

  const api: Flora & { [FLORA_PASSES]?: () => { reset: ComputePass; cull: ComputePass; wind: ComputePass; herbReset?: ComputePass; herbCull?: ComputePass } } = {
    object: group,
    environment,
    detail,
    look,
    style,
    show,
    counts,
    get totalCount() {
      return totalCount;
    },
    ready,
    setForces(forces) {
      forceCount = packWindForces(forces, forceData);
      for (let i = 0; i < MAX_WIND_FORCES * 2; i++) {
        forceRows[i].set(forceData[i * 4], forceData[i * 4 + 1], forceData[i * 4 + 2], forceData[i * 4 + 3]);
      }
      uWindStep.value.w = forceCount;
    },
    setThings(things) {
      const n = Math.min(things.length, MAX_FLORA_THINGS);
      for (let i = 0; i < MAX_FLORA_THINGS; i++) {
        if (i < n) {
          const t = things[i];
          const ks = t.keepSeen === true ? 0.5 : typeof t.keepSeen === "number" ? Math.min(1, Math.max(0, t.keepSeen)) : -1;
          (uThingSpheres.array[i] as THREE.Vector4).set(t.x, t.y, t.z, Math.max(0, t.radius));
          (uThingMeta.array[i] as THREE.Vector4).set(Math.max(0, t.clear ?? 0), ks, t.flat ? 1 : 0, 1);
        } else {
          (uThingSpheres.array[i] as THREE.Vector4).set(0, 0, 0, 0);
          (uThingMeta.array[i] as THREE.Vector4).set(0, -1, 0, 0);
        }
      }
      uThingCtrl.value.x = n;
    },
    setTrail(points) {
      const n = Math.min(points.length, MAX_FLORA_TRAIL);
      for (let i = 0; i < n; i++) {
        const p = points[i];
        (uTrailPts.array[i] as THREE.Vector4).set(p.x, p.z, Math.max(0, p.radius), p.at);
      }
      uThingCtrl.value.y = n;
    },
    setStir(stir) {
      if (stir) uStir.value.set(stir.x, stir.z, stir.dx, stir.dz);
      else uStir.value.set(0, 0, 0, 0);
    },
    setInstances(instances, species) {
      if (disposed) return;
      loadIntoBuffers(instances, species);
    },
    showFlora(which) {
      if (disposed) return;
      const arr = shownAttr.array as Uint32Array;
      if (herbs) {
        const mask = which === null ? null : new Uint32Array(Math.ceil(totalCount / 32));
        if (mask) for (let i = 0; i < which!.length; i++) if (which![i] >= 0 && which![i] < totalCount) mask[which![i] >>> 5] |= 1 << (which![i] & 31);
        herbs.show(mask);
        if (mask && classicIds) {
          arr.fill(0);
          classicIds.forEach((id, k) => { if (mask[id >>> 5] & (1 << (id & 31))) arr[k >>> 5] |= 1 << (k & 31); });
          shownAttr.needsUpdate = true;
          return;
        }
      }
      if (which === null) {
        arr.fill(0xffffffff);
      } else {
        arr.fill(0);
        for (let i = 0; i < which.length; i++) {
          const idx = Math.floor(which[i]);
          if (idx >= 0 && idx < totalCount) arr[idx >>> 5] |= 1 << (idx & 31);
        }
      }
      shownAttr.needsUpdate = true;
    },
    moved() {
      if (disposed) return;
      lastWindStepTimeS = Number.NaN;
      gustPhase = 0;
      api.setThings([]);
      api.setTrail([]);
      api.setStir(null);
      const drawU32 = drawArgs.array as Uint32Array;
      for (let d = 0; d < DRAWS; d++) drawU32[d * 5 + 1] = 0;
      drawArgs.needsUpdate = true;
    },
    setShadowPass(active) {
      uShadowPass.value = active ? 1 : 0;
    },
    update(renderer, camera, timeS, pictureHeight) {
      if (disposed) return;
      toCard.sweep(renderer);
      warnOfLostDraws(renderer, drawArgs.array);
      Object.assign(detail, resolveFloraDetail(detail));
      uDetail.value.set(detail.rangeScale, detail.densityScale, detail.frustumCull ? 1 : 0, detail.minScreenPx);
      uLodDist.value = detail.lodDistance;
      // (By the golden section, so that however few frames are gathered, each dot's shares lie evenly.)
      if (options.temporal) uPattern.value = uShadowPass.value > 0.5 ? 0 : (patterns = (patterns + 0.6180339887) % 1);

      const view = cameraCullView(camera, pictureHeight ?? renderer.getDrawingBufferSize(sizeVec).y, cullView);
      uCamPos.value.copy(view.position);
      uCamFwd.value.copy(view.forward);
      uCamRight.value.copy(view.right);
      uCamUp.value.copy(view.up);
      uFrustum.value.set(view.tanHalfX, view.tanHalfY, view.pxPerMetreAt1m, environment.day);

      const shouldStepWind = uShadowPass.value < 0.5 && timeS !== lastWindStepTimeS;
      const dt = shouldStepWind && Number.isFinite(lastWindStepTimeS)
        ? Math.max(0, Math.min(0.05, timeS - lastWindStepTimeS))
        : 0;
      if (shouldStepWind) {
        lastWindStepTimeS = timeS;
      }
      const windSpeed = Math.max(0, environment.wind.z);
      if (dt > 0) {
        gustPhase = (gustPhase + dt * Math.max(windSpeed, 0.5) * GUST_ADVECT_RATE) % (Math.PI * 2 * 1024);
      }

      uSun.value.copy(environment.sun).normalize();
      uSunTint.value.copy(environment.sunTint);
      uShadeTint.value.copy(environment.shadeTint);
      uWindTime.value.set(environment.wind.x, environment.wind.y, windSpeed, timeS);
      uWindStep.value.set(dt, gustPhase, windSpeed, forceCount);
      uWetSnow.value.set(environment.wetness, environment.snow);
      uThingCtrl.value.z = environment.wetness;
      uThingCtrl.value.w = timeS;
      uStyleA.value.set(clampS("steps", style.steps), clampS("bands", style.bands), clampS("wrap", style.wrap), clampS("through", style.through));
      uStyleB.value.set(clampS("lobe", style.lobe), clampS("bulge", style.bulge), clampS("detail", style.detail), clampS("warm", style.warm));
      uStyleC.value.set(clampS("cool", style.cool), clampS("chroma", style.chroma), clampS("rim", style.rim), clampS("bright", style.bright));

      let mask = 0;
      let cutoutOn = false;
      let solidOn = false;
      for (let i = 0; i < FLORA_ARCHETYPES.length; i++) {
        const a = FLORA_ARCHETYPES[i];
        if (!show[a]) continue;
        mask |= 1 << i;
        if (a === "fungi" || a === "deadwood" || a === "bracket") solidOn = true;
        else cutoutOn = true;
      }
      uCtrl.value.y = mask;

      cutoutMesh.visible = cutoutOn && classicCount > 0;
      solidMesh.visible = solidOn && classicCount > 0;

      const passes: ComputePass[] = herbs ? herbs.passes(renderer, environment.day, show) : [];
      if (mask !== 0 && classicCount > 0) {
        cullPass.count = Math.max(1, classicCount);
        passes.push(resetPass, cullPass);
        if (shouldStepWind) passes.push(windStepPass);
      }
      if (passes.length) renderer.compute(passes);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      herbs?.dispose();
      toCard.clear();
      if (placeholdersOwned) {
        floraAtlasTex.dispose();
        floraNormalPlaceholder.dispose();
        placeholdersOwned = false;
      }
      scanLease?.release();
      scanLease = null;
      fern.dispose();
      resetPass.dispose();
      windStepPass.dispose();
      boneStateAttr.dispose();
      promotedMetaAttr.dispose();
      drawArgs.dispose();
      disposeBuffersAndMeshes();
      cutoutGeo?.dispose();
      solidGeo?.dispose();
      meshData.posAttr.dispose();
      meshData.normAttr.dispose();
      meshData.uvAttr.dispose();
      meshData.partAttr.dispose();
      meshData.pivotAttr.dispose();
      meshData.skinAttr.dispose();
      meshData.aoAttr.dispose();
      meshData.indexAttr.dispose();
    },
    [FLORA_PASSES]() {
      const more = herbs?.allPasses;
      return { reset: resetPass, cull: cullPass, wind: windStepPass, ...(more && { herbReset: more[0], herbCull: more[1] }) };
    },
  };

  return api;
}

/**
 * Create a tiny 1-instance flora stand-in using the exact same render shaders as `createFlora`,
 * so a host can precompile pipelines via `renderer.compileAsync` ahead of populating a full scene.
 */
export async function createFloraStandIn(options: FloraOptions): Promise<FloraStandIn> {
  // One plant for each of the two sets of shaders: an archetype's own shapes, and the kinds with a habit.
  const own = (sp: FloraSpecies) => sp.habit !== undefined && (sp.habit !== "spire" || (options.photographed === true && (options.look ?? "real") === "real"));
  const species = options.species.map(withHabit), kept = [species.find((sp) => !own(sp)), species.find(own)].filter((sp) => sp !== undefined);
  const rows = new Float32Array(FLORA_STRIDE * kept.length);
  kept.forEach((sp, i) => rows.set([0, 0, 0, i, sp.height, sp.radius, 0, 1], i * FLORA_STRIDE));
  const stand = createFlora({
    ...options,
    species: kept,
    variantPools: undefined,
    instances: rows,
    capacity: 1,
    scans: false,
  });
  return {
    object: stand.object,
    dispose() {
      stand.dispose();
    },
  };
}
