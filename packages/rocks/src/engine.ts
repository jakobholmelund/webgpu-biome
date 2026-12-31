// GPU compute compaction and unified TSL geological renderer for `webgpu-rocks`.
// Imports only `three/webgpu`, `three/tsl`, and its own modules.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  abs,
  atomicAdd,
  atomicLoad,
  atomicStore,
  attribute,
  bitXor,
  clamp,
  cos,
  dot,
  float,
  floor,
  fract,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  screenCoordinate,
  select,
  shiftRight,
  sin,
  smoothstep,
  step,
  storage,
  texture,
  uint,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type RockDetail, evalRockVisibility, resolveRockDetail } from "./detail.ts";
import { type RockCliffForm, cliffFormForScanLayer, makeRockGeometry } from "./geometry.ts";
import { halfAttribute, heldHalf, indexAttribute } from "./half.ts";
import { warnOfLostDraws } from "./lostDraws.ts";
import { cardOnly, freedOnceDrawn, letGoOfNodes } from "./release.ts";
import { MOSS_SCAN_LAYER, acquireRockScanArrays, makePlaceholderRockArrays } from "./scans.ts";
import { ROCK_STRIDE } from "./scatter.ts";
import { ARCHETYPE_ROCK_ID, MAX_ROCK_SPECIES, type RockArchetype, type RockSpecies } from "./species.ts";
import { ROCK_LOOK_STYLES, ROCK_STYLE_RANGES, type RockLook, type RockStyle } from "./styles.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
type ComputePass = THREE.ComputeNode;

export const ROCK_PASSES = Symbol("rock-passes");

const ROCK_FORMS: readonly { archetype: RockArchetype; cliffForm?: RockCliffForm }[] = [
  { archetype: "erratic" },
  { archetype: "cliff", cliffForm: "bedded" },
  { archetype: "cliff", cliffForm: "foliated" },
  { archetype: "cliff", cliffForm: "columnar" },
  { archetype: "cliff", cliffForm: "massive" },
  { archetype: "talus" },
  { archetype: "cobble" },
];
const OCCLUDER_FORMS = 5; // erratic + 4 cliff lithology forms
const ROCK_TIERS = 2;

export interface RockWorld {
  ground?(xz: Vec2): Float;
  sun?(xz: Vec2, yWorld?: Float): Float;
  sky?(xz: Vec2): Float;
  tint?(xz: Vec2): Vec3;
  air?(colour: Vec3, at: Vec3): Vec3;
}

export interface RockEnvironment {
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  shadeTint: THREE.Vector3;
  moss: number;
  lichen: number;
  wetness: number;
  snow: number;
  waterLevel: number;
}

export interface RockOptions {
  instances: Float32Array;
  species: readonly RockSpecies[];
  world?: RockWorld;
  detail?: Partial<RockDetail>;
  /** Load `.avif` PBR rock & moss scan arrays (`true` by default; `false` disables async fetch in headless tests). */
  scans?: boolean;
  /** Vertex precision: `"half"` (default, 16-bit normals/UVs/parts & 16-bit indices) or `"full"` (32-bit). */
  vertices?: "half" | "full";
  /** Preallocated instance capacity so `setInstances` can swap rock sets without reallocating GPU buffers. */
  capacity?: number;
  /** Number of geometric variants per form (`1..4`, default `3`). */
  variants?: number;
  /** Rendering look preset (`"stylized" | "painterly" | "sculpted" | "real"`, default `"real"`). */
  look?: RockLook;
}

export interface Rocks {
  readonly object: THREE.Group;
  /** Pre-populated indirect `Mesh` hulls for `"cliff"` and `"erratic"` rocks (for terrain Hi-Z depth prepasses). */
  readonly depthGroup: THREE.Group;
  readonly environment: RockEnvironment;
  readonly detail: RockDetail;
  readonly look: RockLook;
  /** Mutable runtime shading controls read each frame in `update()`. */
  readonly style: RockStyle;
  readonly show: Record<RockArchetype, boolean>;
  readonly counts: Record<RockArchetype, number>;
  readonly totalCount: number;
  /** Settles to `true` once `.avif` PBR rock & moss scan arrays are uploaded (`false` when unavailable or disabled). */
  readonly ready: Promise<boolean>;
  /** Replace packed rock instances (and optionally species table) in-place without recompiling shaders when within capacity. */
  setInstances(instances: Float32Array, species?: readonly RockSpecies[]): void;
  /** Show only the rock indices in `which` (e.g. a hole from `courseRocks`), or `null` to show all rocks. */
  showRocks(which: ArrayLike<number> | null): void;
  /** Reset per-scene transient state after moving/re-showing rocks on new ground. */
  moved(): void;
  /** Once a frame, before rendering. `pictureHeight`: the height in pixels of the picture it is drawn into, where that is not the drawing buffer's (a host that draws a smaller picture and scales it up). */
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, pictureHeight?: number): void;
  dispose(): void;
}

export interface RocksStandIn {
  readonly object: THREE.Group;
  readonly depthGroup: THREE.Group;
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

function fractNum(x: number): number {
  return x - Math.floor(x);
}

/** CPU twin of `cullPass` distance scale fade (`0` when `away >= maxRange * rangeScale`). */
export function evalRockDistanceScale(away: number, maxRange: number, rangeScale = 1): number {
  const effRange = maxRange * rangeScale;
  // An unbounded range never fades. Without this, the fade edge is Infinity - Infinity and the scale NaN.
  if (effRange === Infinity) return 1;
  if (away >= effRange) return 0;
  const edge0 = effRange * 0.88;
  const t = Math.max(0, Math.min(1, (away - edge0) / Math.max(1e-6, effRange - edge0)));
  const fade = 1 - t * t * (3 - 2 * t);
  return 0.6 + fade * 0.4;
}

/** CPU twin of per-instance XZ aspect stretch (`0.86..1.14`). */
export function evalRockAspect(seed01: number): [number, number] {
  return [0.86 + fractNum(seed01 * 7.13) * 0.28, 0.86 + fractNum(seed01 * 13.37) * 0.28];
}

/**
 * Exact CPU twin of the shared GPU rock vertex transform used by both visible and depth prepasses.
 * Returns `null` when culled beyond `maxRange` (or `detail` visibility limits).
 */
export function evalRockVertexWorld(
  localP: readonly [number, number, number],
  inst: { x: number; y: number; z: number; height: number; radius: number; yaw: number; seed: number },
  embed: number,
  away = 0,
  maxRange = Infinity,
  detail?: Partial<RockDetail>,
  pxPerMetreAt1m = 900,
): [number, number, number] | null {
  const scale = detail
    ? evalRockVisibility({ away, maxRange, height: inst.height, seed: inst.seed, detail, pxPerMetreAt1m }).scale
    : evalRockDistanceScale(away, maxRange, 1);
  if (scale <= 0) return null;
  const hEff = inst.height * scale;
  const rEff = inst.radius * scale;
  const seed01 = fractNum(inst.seed * 0.00137);
  const [ax, az] = evalRockAspect(seed01);
  const sx = localP[0] * rEff * ax;
  const syH = (localP[1] - embed) * hEff;
  const sz = localP[2] * rEff * az;
  const cy = Math.cos(inst.yaw);
  const sy = Math.sin(inst.yaw);
  const rx = sx * cy - sz * sy;
  const rz = sx * sy + sz * cy;
  return [inst.x + rx, inst.y + syH, inst.z + rz];
}

function rockFormIndex(sp: RockSpecies): number {
  if (sp.archetype === "erratic") return 0;
  if (sp.archetype === "cliff") {
    const form = cliffFormForScanLayer(sp.scanLayer);
    return form === "bedded" ? 1 : form === "foliated" ? 2 : form === "columnar" ? 3 : 4;
  }
  return sp.archetype === "talus" ? 5 : 6;
}

function linearColor(hex: string): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear();
}

interface DrawRange {
  firstIndex: number;
  indexCount: number;
  baseVertex: number;
}

function buildConcatenatedRockGeometry(variantsPerForm: number, halfVertices: boolean) {
  const posList: number[] = [];
  const normList: number[] = [];
  const uvList: number[] = [];
  const partList: number[] = [];
  const idxList: number[] = [];
  const ranges: DrawRange[] = [];

  let vertexCursor = 0;
  let indexCursor = 0;

  for (let t = 0; t < ROCK_TIERS; t++) {
    for (let f = 0; f < ROCK_FORMS.length; f++) {
      const form = ROCK_FORMS[f];
      for (let v = 0; v < variantsPerForm; v++) {
        const g = makeRockGeometry(form.archetype, {
          variant: v,
          tier: t as 0 | 1,
          cliffForm: form.cliffForm,
        });
        const pos = g.getAttribute("position") as THREE.BufferAttribute;
        const norm = g.getAttribute("normal") as THREE.BufferAttribute;
        const uvAttr = g.getAttribute("uv") as THREE.BufferAttribute;
        const part = g.getAttribute("aRockPart") as THREE.BufferAttribute;
        const idx = g.getIndex()!;

        for (let i = 0; i < pos.array.length; i++) posList.push(pos.array[i]);
        for (let i = 0; i < norm.array.length; i++) normList.push(norm.array[i]);
        for (let i = 0; i < uvAttr.array.length; i++) uvList.push(uvAttr.array[i]);
        for (let i = 0; i < part.array.length; i++) partList.push(part.array[i]);
        for (let i = 0; i < idx.array.length; i++) idxList.push(idx.array[i]);

        ranges.push({
          firstIndex: indexCursor,
          indexCount: idx.count,
          baseVertex: vertexCursor,
        });
        vertexCursor += pos.count;
        indexCursor += idx.count;
        g.dispose();
      }
    }
  }

  const makeAttr = (name: string, data: Float32Array, size: number) =>
    halfVertices && heldHalf(name) ? halfAttribute(data, size) : new THREE.BufferAttribute(data, size);

  const posAttr = makeAttr("position", Float32Array.from(posList), 3);
  const normAttr = makeAttr("normal", Float32Array.from(normList), 3);
  const uvAttr = makeAttr("uv", Float32Array.from(uvList), 2);
  const partAttr = makeAttr("aRockPart", Float32Array.from(partList), 4);
  const indexAttr = indexAttribute(Uint32Array.from(idxList));

  return { posAttr, normAttr, uvAttr, partAttr, indexAttr, ranges };
}

/**
 * Create a GPU-compacted geological outcrop renderer (`erratic`, `cliff`, `talus`, `cobble`)
 * with unified compute/render pipelines, 2-tier LOD, 16-bit vertex packing, and zero retained CPU buffers.
 */
export function createRocks(options: RockOptions): Rocks {
  if (options.species.length > MAX_ROCK_SPECIES) {
    throw new Error(`At most ${MAX_ROCK_SPECIES} rock species supported, got ${options.species.length}`);
  }

  const group = new THREE.Group();
  group.name = "webgpu-rocks";
  const depthGroup = new THREE.Group();
  depthGroup.name = "webgpu-rocks-depth";

  const environment: RockEnvironment = {
    sun: new THREE.Vector3(0.4, 0.7, 0.4).normalize(),
    sunTint: new THREE.Vector3(1.14, 1.04, 0.86),
    shadeTint: new THREE.Vector3(0.6, 0.7, 0.88),
    moss: 1.0,
    lichen: 0.45,
    wetness: 0.0,
    snow: 0.0,
    waterLevel: -999,
  };

  const show: Record<RockArchetype, boolean> = {
    erratic: true,
    cliff: true,
    talus: true,
    cobble: true,
  };

  const counts: Record<RockArchetype, number> = {
    erratic: 0,
    cliff: 0,
    talus: 0,
    cobble: 0,
  };
  let activeSpecies = options.species;
  let totalCount = 0;

  // Pack species uniform tables (`MAX_ROCK_SPECIES` slots).
  const baseArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.25, 0.24, 0.22, 0.3));
  const veinArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.42, 0.4, 0.37, 1.5));
  const lichenArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.45, 0.45, 0.25, 0.1));
  const traitsArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.7, 0.5, 0.6, 250));
  // `(scanLayer, texScale, archId, formIndex)`
  const scanArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0, 0.55, 0, 0));

  const packSpeciesTable = (speciesList: readonly RockSpecies[]) => {
    for (let i = 0; i < speciesList.length; i++) {
      const sp = speciesList[i];
      const bc = linearColor(sp.baseColor);
      const vc = linearColor(sp.veinColor);
      const lc = linearColor(sp.lichenColor);
      baseArr[i].set(bc.r, bc.g, bc.b, sp.embed);
      veinArr[i].set(vc.r, vc.g, vc.b, sp.strataFreq);
      lichenArr[i].set(lc.r, lc.g, lc.b, sp.strataTilt);
      traitsArr[i].set(sp.roughness, sp.mossAffinity, sp.lichenAffinity, sp.maxRange);
      scanArr[i].set(sp.scanLayer ?? 0, sp.texScale ?? 0.55, ARCHETYPE_ROCK_ID[sp.archetype], rockFormIndex(sp));
    }
  };
  packSpeciesTable(activeSpecies);

  const uBase = uniformArray(baseArr, "vec4");
  const uVein = uniformArray(veinArr, "vec4");
  const uLichen = uniformArray(lichenArr, "vec4");
  const uTraits = uniformArray(traitsArr, "vec4");
  const uScanSpec = uniformArray(scanArr, "vec4");

  const placeholders = makePlaceholderRockArrays();
  const uScanOn = uniform(0);
  const uScanMeanA = uniform(new THREE.Vector4(...placeholders.meanLuminance.slice(0, 4)));
  const uScanMeanB = uniform(new THREE.Vector2(...placeholders.meanLuminance.slice(4, 6)));
  let activeAlbedo: THREE.DataArrayTexture = placeholders.albedo;
  let activeNormal: THREE.DataArrayTexture = placeholders.normal;
  const scanNodes: { node: ReturnType<typeof texture>; isNormal: boolean }[] = [];
  const sampleRockArray = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">): Vec4 => {
    const n = texture(isNormal ? activeNormal : activeAlbedo, uvNode);
    scanNodes.push({ node: n, isNormal });
    return n.depth(layerNode) as unknown as Vec4;
  };
  let disposed = false;
  let placeholdersOwned = true;
  let scanLease: { release(): void } | null = null;
  const ready: Promise<boolean> =
    options.scans === false
      ? Promise.resolve(false)
      : acquireRockScanArrays().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          scanLease = lease;
          const arrays = lease.arrays;
          activeAlbedo = arrays.albedo;
          activeNormal = arrays.normal;
          for (const s of scanNodes) s.node.value = s.isNormal ? arrays.normal : arrays.albedo;
          const m = arrays.meanLuminance;
          uScanMeanA.value.set(m[0], m[1], m[2], m[3]);
          uScanMeanB.value.set(m[4], m[5]);
          uScanOn.value = 1;
          placeholders.albedo.dispose();
          placeholders.normal.dispose();
          placeholdersOwned = false;
          return true;
        });

  const uCamPos = uniform(new THREE.Vector3());
  const uCamFwd = uniform(new THREE.Vector3(0, 0, -1));
  const uCamRight = uniform(new THREE.Vector3(1, 0, 0));
  const uCamUp = uniform(new THREE.Vector3(0, 1, 0));
  /** `(tanHalfFovY * aspect, tanHalfFovY, pxPerMetreAt1m, 1)` */
  const uFrustum = uniform(new THREE.Vector4(1.2, 0.7, 900, 1));
  const detail = resolveRockDetail(options.detail);
  /** `(rangeScale, densityScale, frustumCull, minScreenPx)` */
  const uDetail = uniform(new THREE.Vector4(detail.rangeScale, detail.densityScale, detail.frustumCull ? 1 : 0, detail.minScreenPx));
  const uSun = uniform(environment.sun.clone());
  const uSunTint = uniform(environment.sunTint.clone());
  const uShadeTint = uniform(environment.shadeTint.clone());
  /** `(moss, lichen, wetness, snow)` */
  const uEnv = uniform(new THREE.Vector4(environment.moss, environment.lichen, environment.wetness, environment.snow));
  /** `(lodDistance, waterLevel)` */
  const uLodWater = uniform(new THREE.Vector2(detail.lodDistance, environment.waterLevel));
  /** `(activeCount, showMask, 0, 0)` */
  const uCtrl = uniform(new THREE.Vector4(0, 0b1111, 0, 0));
  const look: RockLook = options.look ?? "real";
  const style: RockStyle = { ...ROCK_LOOK_STYLES[look] };
  const uStyleA = uniform(new THREE.Vector4(style.steps, style.bands, style.wrap, style.relief));
  const uStyleB = uniform(new THREE.Vector4(style.grain, style.crease, style.moss, style.lichen));
  const uStyleC = uniform(new THREE.Vector4(style.warm, style.cool, style.chroma, style.rim));
  const uStyleD = uniform(new THREE.Vector4(style.bright, 0, 0, 0));

  const variantsPerForm = Math.max(1, Math.min(4, Math.round(options.variants ?? 3)));
  const V = ROCK_FORMS.length * variantsPerForm;
  const OCCLUDER_V = OCCLUDER_FORMS * variantsPerForm;
  const DRAWS = ROCK_TIERS * V;

  const halfVertices = (options.vertices ?? "half") === "half";
  const meshData = buildConcatenatedRockGeometry(variantsPerForm, halfVertices);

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

  const toCard = cardOnly();

  // True 3D hash-lattice value noise FBM (`0` extra texture slots, zero periodic sine waves).
  const hash3Node = (ip: Vec3) => fract(sin(dot(ip, vec3(127.1, 311.7, 74.7))).mul(43758.5453123));
  const vnoise3Node = (p: Vec3) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(vec3(3, 3, 3).sub(f.mul(2)));
    const c000 = hash3Node(i);
    const c100 = hash3Node(i.add(vec3(1, 0, 0)));
    const c010 = hash3Node(i.add(vec3(0, 1, 0)));
    const c110 = hash3Node(i.add(vec3(1, 1, 0)));
    const c001 = hash3Node(i.add(vec3(0, 0, 1)));
    const c101 = hash3Node(i.add(vec3(1, 0, 1)));
    const c011 = hash3Node(i.add(vec3(0, 1, 1)));
    const c111 = hash3Node(i.add(vec3(1, 1, 1)));
    const x00 = mix(c000, c100, u.x);
    const x10 = mix(c010, c110, u.x);
    const x01 = mix(c001, c101, u.x);
    const x11 = mix(c011, c111, u.x);
    return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
  };
  const fbm3 = (p: Vec3) => {
    const n1 = vnoise3Node(p).mul(0.56);
    const n2 = vnoise3Node(p.mul(2.23).add(vec3(4.3, 1.9, 7.1))).mul(0.29);
    const n3 = vnoise3Node(p.mul(4.87).add(vec3(9.1, 3.7, 2.3))).mul(0.15);
    return n1.add(n2).add(n3);
  };

  const resetPass = Fn(() => {
    atomicStore(drawStore.element(instanceIndex.mul(uint(5)).add(uint(1))), uint(0));
  })().compute(DRAWS).setName("rocks-reset");

  const visOffsets = Array.from({ length: DRAWS }, (_, d) => d * 20);
  const occOffsets: number[] = [];
  for (let t = 0; t < ROCK_TIERS; t++) {
    for (let v = 0; v < OCCLUDER_V; v++) occOffsets.push((t * V + v) * 20);
  }

  let capacity = 0;
  let inAttr!: THREE.StorageBufferAttribute;
  let shownAttr!: THREE.StorageBufferAttribute;
  let outInstAttr!: THREE.StorageBufferAttribute;
  let outInstR!: THREE.StorageBufferNode<"vec4">;
  let cullPass!: ComputePass;
  let geo!: THREE.BufferGeometry;
  let depthGeo!: THREE.BufferGeometry;
  let visMat!: THREE.MeshBasicNodeMaterial;
  let depthMat!: THREE.MeshBasicNodeMaterial;
  let visMesh!: THREE.Mesh;
  let depthMesh!: THREE.Mesh;

  const ensureSharedGeometries = () => {
    if (geo) return;
    geo = new THREE.BufferGeometry();
    geo.setAttribute("position", meshData.posAttr);
    geo.setAttribute("normal", meshData.normAttr);
    geo.setAttribute("uv", meshData.uvAttr);
    geo.setAttribute("aRockPart", meshData.partAttr);
    geo.setIndex(meshData.indexAttr);
    geo.setIndirect(drawArgs, visOffsets);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));

    depthGeo = new THREE.BufferGeometry();
    depthGeo.setAttribute("position", meshData.posAttr);
    depthGeo.setAttribute("normal", meshData.normAttr);
    depthGeo.setAttribute("aRockPart", meshData.partAttr);
    depthGeo.setIndex(meshData.indexAttr);
    depthGeo.setIndirect(drawArgs, occOffsets);
    depthGeo.boundingSphere = geo.boundingSphere;
    depthGeo.boundingBox = geo.boundingBox;
  };

  const world = options.world;

  const buildTransformNodes = (instRead: THREE.StorageBufferNode<"vec4">) => {
    const row0 = instRead.element(instanceIndex.mul(uint(2))).toConst();
    const row1 = instRead.element(instanceIndex.mul(uint(2)).add(uint(1))).toConst();
    const isTier1 = row0.w.greaterThan(32).toConst();
    const spIdx = int(select(isTier1, row0.w.sub(64), row0.w).add(0.5)).toConst();
    const baseNode = (uBase.element(spIdx) as unknown as Vec4).toConst();

    const localP = positionGeometry as unknown as Vec3;
    const localN = attribute("normal", "vec3") as unknown as Vec3;
    const aPart = attribute("aRockPart", "vec4") as unknown as Vec4;
    const yaw = row1.z.toConst();
    const cy = cos(yaw).toConst();
    const sy = sin(yaw).toConst();
    const hEff = row1.x.toConst();
    const rEff = row1.y.toConst();
    const seed01 = row1.w.toConst();
    const ax = float(0.86).add(fract(seed01.mul(7.13)).mul(0.28)).toConst();
    const az = float(0.86).add(fract(seed01.mul(13.37)).mul(0.28)).toConst();

    const sx = localP.x.mul(rEff).mul(ax);
    const syH = localP.y.sub(baseNode.w).mul(hEff);
    const sz = localP.z.mul(rEff).mul(az);

    const rx = sx.mul(cy).sub(sz.mul(sy));
    const rz = sx.mul(sy).add(sz.mul(cy));
    const worldPos = vec3(row0.x, row0.y, row0.z).add(vec3(rx, syH, rz));

    const nrx = localN.x.div(ax).mul(cy).sub(localN.z.div(az).mul(sy));
    const nrz = localN.x.div(ax).mul(sy).add(localN.z.div(az).mul(cy));
    const worldNorm = normalize(vec3(nrx, localN.y.mul(rEff).div(max(hEff, float(0.1))), nrz));

    const hoistedPos = Fn(() => {
      for (const n of [row0, row1, isTier1, spIdx, baseNode, yaw, cy, sy, hEff, rEff, seed01, ax, az]) n.toStack();
      return worldPos;
    })() as unknown as Vec3;

    return { row0, row1, aPart, isTier1, spIdx, baseNode, worldPos: hoistedPos, worldNorm };
  };

  const buildBuffersAndMeshes = (cap: number) => {
    capacity = Math.max(1, cap);
    const inData = new Float32Array(capacity * ROCK_STRIDE);
    const shownWords = Math.max(1, Math.ceil(capacity / 32));
    const shownData = new Uint32Array(shownWords).fill(0xffffffff);

    inAttr = new THREE.StorageBufferAttribute(inData, 4);
    shownAttr = new THREE.StorageBufferAttribute(shownData, 1);
    outInstAttr = toCard.add(new THREE.StorageBufferAttribute(capacity * 4, 4));

    const inStore = storage(inAttr, "vec4", capacity * 2).toReadOnly();
    const shownStore = storage(shownAttr, "uint", shownWords).toReadOnly();
    const outInstStore = storage(outInstAttr, "vec4", capacity * 4);
    outInstR = storage(outInstAttr, "vec4", capacity * 4).toReadOnly();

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
          const scSpec = (uScanSpec.element(spIdx) as unknown as Vec4).toConst();
          const archU = uint(scSpec.z.add(0.5));
          const showMask = uint(uCtrl.y);
          const archVis = showMask.bitAnd(uint(1).shiftLeft(archU)).notEqual(uint(0));

          const maxRange = traits.w.mul(uDetail.x);
          const delta = pos.sub(uCamPos);
          const away = length(delta);
          const fwd = dot(delta, uCamFwd);
          const boundR = max(p1.y, p1.x).mul(1.65);
          const seed01 = fract(p1.w.mul(0.00137));
          const keepRank = fract(p1.w.mul(0.61803398875)).lessThanEqual(uDetail.y);
          const projPx = p1.x.mul(uFrustum.z).div(max(away, float(0.25)));
          const bigEnough = projPx.greaterThanEqual(uDetail.w);

          const zClamped = max(fwd, float(0.5));
          const sideX = abs(dot(delta, uCamRight));
          const sideY = abs(dot(delta, uCamUp));
          const inFront = fwd.greaterThan(boundR.negate());
          const inConeX = sideX.lessThan(zClamped.mul(uFrustum.x).add(boundR.mul(1.8)));
          const inConeY = sideY.lessThan(zClamped.mul(uFrustum.y).add(boundR.mul(1.8)));
          const inFrust = select(uDetail.z.greaterThan(0.5), inFront.and(inConeX).and(inConeY), float(1).greaterThan(0.5));

          If(archVis.and(away.lessThan(maxRange)).and(keepRank).and(bigEnough).and(inFrust), () => {
            const fade = float(1).sub(smoothstep(maxRange.mul(0.88), maxRange, away));
            const hEff = p1.x.mul(float(0.6).add(fade.mul(0.4)));
            const rEff = p1.y.mul(float(0.6).add(fade.mul(0.4)));
            const formIdx = uint(scSpec.w.add(0.5));
            const localVar = uint(floor(abs(p1.w).add(0.5))).mod(uint(variantsPerForm));
            const variantIdx = formIdx.mul(uint(variantsPerForm)).add(localVar);
            const emitTier = (tier: number) => {
              const drawIdx = uint(tier * V).add(variantIdx);
              const firstInst = atomicLoad(drawStore.element(drawIdx.mul(uint(5)).add(uint(4))));
              const slot = atomicAdd(drawStore.element(drawIdx.mul(uint(5)).add(uint(1))), uint(1));
              const outIdx = firstInst.add(slot);
              outInstStore.element(outIdx.mul(uint(2))).assign(vec4(pos, p0.w.add(tier * 64)));
              outInstStore.element(outIdx.mul(uint(2)).add(uint(1))).assign(vec4(hEff, rEff, p1.z, seed01));
            };
            // Smooth crossfade band `[0.84, 1.16] * lodDistance` avoids single-frame geometry pop at 55 m.
            If(away.lessThan(uLodWater.x.mul(1.16)), () => emitTier(0));
            If(away.greaterThan(uLodWater.x.mul(0.84)), () => emitTier(1));
          });
        });
      });
    })().compute(1).setName("rocks-cull");

    ensureSharedGeometries();

    visMat = new THREE.MeshBasicNodeMaterial({
      side: THREE.FrontSide,
      fog: !world?.air,
    });
    visMat.name = "rocks-mesh";

    const { row0, row1, aPart, isTier1, spIdx, baseNode, worldPos, worldNorm } = buildTransformNodes(outInstR);
    const veinNode = (uVein.element(spIdx) as unknown as Vec4).toConst();
    const lichNode = (uLichen.element(spIdx) as unknown as Vec4).toConst();
    const trNode = (uTraits.element(spIdx) as unknown as Vec4).toConst();
    const scNode = (uScanSpec.element(spIdx) as unknown as Vec4).toConst();

    visMat.positionNode = worldPos;

    // Pack tier flag into `vPart.z` alongside `seed01` (`0..1`, +2 for tier 1) and pass tier crossfade in `vRockLod`.
    const instDist = length(vec3(row0.x, row0.y, row0.z).sub(uCamPos));
    const lodBlendV = smoothstep(uLodWater.x.mul(0.84), uLodWater.x.mul(1.16), instDist);
    const vNorm = varying(vec4(worldNorm, row1.x), "vRockNorm") as unknown as Vec4;
    const vPart = varying(vec4(aPart.x, aPart.y, select(isTier1, row1.w.add(2), row1.w), trNode.x), "vRockPart") as unknown as Vec4;
    const vBase = varying(vec4(baseNode.x, baseNode.y, baseNode.z, trNode.y), "vRockBase") as unknown as Vec4;
    const vVein = varying(vec4(veinNode.x, veinNode.y, veinNode.z, veinNode.w), "vRockVein") as unknown as Vec4;
    const vLichen = varying(vec4(lichNode.x, lichNode.y, lichNode.z, trNode.z), "vRockLich") as unknown as Vec4;
    const vScan = varying(vec4(lichNode.w, scNode.z, scNode.x, scNode.y), "vRockScan") as unknown as Vec4;
    const vLod = varying(lodBlendV, "vRockLod") as unknown as Float;

    visMat.colorNode = Fn(() => {
      const isTier1F = vPart.z.greaterThan(1.5);
      const seedF = select(isTier1F, vPart.z.sub(2), vPart.z);
      const lodF = clamp(vLod, float(0), float(1));
      If(lodF.greaterThan(0.001).and(lodF.lessThan(0.999)), () => {
        const sx = uint(screenCoordinate.x), sy = uint(screenCoordinate.y);
        const h0 = bitXor(sx.mul(uint(0x27d4eb2d)), sy.mul(uint(0x165667b1)));
        const h1 = bitXor(h0, shiftRight(h0, uint(15))).mul(uint(0x2c1b3c6d));
        const h2 = bitXor(h1, shiftRight(h1, uint(12)));
        const dither = float(h2.bitAnd(uint(0xffff))).div(65536);
        Discard(select(isTier1F, dither.greaterThanEqual(lodF), dither.lessThan(lodF)));
      });
      const posW = positionWorld;
      const gNorm = normalize(vNorm.xyz);
      const stoneHeight = vNorm.w;
      const ao = vPart.x;
      const edgeCrease = vPart.y;
      const roughSpec = vPart.w;
      const mossAff = vBase.w;
      const strataFreq = vVein.w;
      const lichAff = vLichen.w;
      const strataTilt = vScan.x;
      const archId = vScan.y;
      const scanLayer = int(vScan.z.add(0.5));
      const texScale = vScan.w;
      const stoneVar = float(0.5);

      const baseCol = vec3(vBase.x, vBase.y, vBase.z);
      const veinCol = vec3(vVein.x, vVein.y, vVein.z);
      const lichCol = vec3(vLichen.x, vLichen.y, vLichen.z);

      const camDist = length(uCamPos.sub(posW));
      const microFade = float(1).sub(smoothstep(uLodWater.x.mul(0.75), uLodWater.x.mul(1.85), camDist));

      // Sharp power-4 triplanar projection weights for seamless world-space `.avif` rock scans.
      const wRaw = pow(abs(gNorm), vec3(4, 4, 4));
      const triW = wRaw.div(max(wRaw.x.add(wRaw.y).add(wRaw.z), float(1e-4)));
      const pSeed = posW.add(vec3(seedF.mul(17.3), stoneVar.mul(5.7), seedF.mul(11.1)));
      const pTri = pSeed.mul(texScale);
      const uvX = vec2(pTri.z, pTri.y);
      const uvY = vec2(pTri.x, pTri.z);
      const uvZ = vec2(pTri.x, pTri.y);

      const albX = sampleRockArray(false, uvX, scanLayer);
      const albY = sampleRockArray(false, uvY, scanLayer);
      const albZ = sampleRockArray(false, uvZ, scanLayer);
      const scanAlbSrgb = albX.rgb.mul(triW.x).add(albY.rgb.mul(triW.y)).add(albZ.rgb.mul(triW.z));
      const scanRough = albX.a.mul(triW.x).add(albY.a.mul(triW.y)).add(albZ.a.mul(triW.z));

      const nrmX = sampleRockArray(true, uvX, scanLayer);
      const nrmY = sampleRockArray(true, uvY, scanLayer);
      const nrmZ = sampleRockArray(true, uvZ, scanLayer);
      const rockHeight = nrmX.b.mul(triW.x).add(nrmY.b.mul(triW.y)).add(nrmZ.b.mul(triW.z));
      const scanCavity = nrmX.a.mul(triW.x).add(nrmY.a.mul(triW.y)).add(nrmZ.a.mul(triW.z));

      // Tangentless triplanar normal perturbation from OpenGL normal maps.
      const stRelief = uStyleA.w;
      const stGrain = uStyleB.x;
      const stCrease = uStyleB.y;
      const effScan = uScanOn.mul(stGrain);
      const nxOff = nrmX.rg.mul(2).sub(1);
      const nyOff = nrmY.rg.mul(2).sub(1);
      const nzOff = nrmZ.rg.mul(2).sub(1);
      const bumpWorld = vec3(float(0), nxOff.y, nxOff.x)
        .mul(triW.x)
        .add(vec3(nyOff.x, float(0), nyOff.y).mul(triW.y))
        .add(vec3(nzOff.x, nzOff.y, float(0)).mul(triW.z))
        .mul(roughSpec.mul(1.55).mul(microFade).mul(effScan).mul(stRelief));
      const nRock = normalize(gNorm.add(bumpWorld));

      // Low-frequency hash weathering + quartz/mica speckle + mineral vein accents (`0` periodic waves).
      const gMacro = fbm3(pSeed.mul(0.85));
      const gGrain = vnoise3Node(pSeed.mul(19.5));
      const tone = float(0.88).add(seedF.mul(0.2).add(stoneVar.mul(0.12)).add(gMacro.sub(0.5).mul(0.24)).mul(float(0.35).add(stGrain.mul(0.65))));

      const layerF = vScan.z;
      const isLayer = (k: number) => float(1).sub(step(float(0.5), abs(layerF.sub(k))));
      const layerMean = dot(uScanMeanA, vec4(isLayer(0), isLayer(1), isLayer(2), isLayer(3))).add(dot(uScanMeanB, vec2(isLayer(4), isLayer(5))));
      const baseLum = dot(baseCol, vec3(0.2126, 0.7152, 0.0722));
      const darkScanLift = max(float(1), baseLum.div(max(layerMean, float(0.005))));
      const scanAlbRaw = pow(max(scanAlbSrgb, vec3(0.01)), vec3(2.2)).mul(darkScanLift);
      const scanLum = max(dot(scanAlbRaw, vec3(0.2126, 0.7152, 0.0722)), float(0.08));
      const neutralRG = max(scanAlbRaw.x, scanAlbRaw.y);
      const debluedB = mix(scanAlbRaw.z, min(scanAlbRaw.z, neutralRG.mul(1.03)), float(0.68));
      const scanAlbLin = mix(vec3(scanLum, scanLum, scanLum), vec3(scanAlbRaw.x, scanAlbRaw.y, debluedB), float(0.72));
      const matchedScanAlb = scanAlbLin.mul(mix(vec3(1, 1, 1), baseCol.div(scanLum), float(0.55))).mul(1.06);
      const fallAlb = mix(baseCol, mix(baseCol.mul(0.84), baseCol.mul(1.22), gMacro), float(0.35).add(stGrain.mul(0.65)));
      const rockAlbVar = mix(fallAlb, matchedScanAlb, effScan).mul(tone).toVar();

      // Subtle mineral vein fractures, geological bedding/foliation bands & exposed crystalline ridge wear.
      const strataCoord = posW.y.mul(strataFreq).add(posW.x.add(posW.z).mul(0.5).mul(strataTilt)).add(gMacro.mul(0.55));
      const strataBand = sin(strataCoord.mul(6.2832)).mul(0.07).mul(stRelief);
      rockAlbVar.mulAssign(float(1).add(strataBand));
      const veinField = abs(fbm3(pSeed.mul(2.9)).sub(0.5));
      const veinMask = smoothstep(float(0.04), float(0.008), veinField).mul(0.45).mul(stGrain);
      rockAlbVar.assign(mix(rockAlbVar, veinCol, veinMask));
      rockAlbVar.assign(mix(rockAlbVar, veinCol.mul(1.18), clamp(edgeCrease.mul(0.42).mul(stCrease), float(0), float(0.85))));

      // Columnar jointing on basalt crags (archetype "cliff" = 1 && lithology layer 4).
      const isBasaltCliff = step(float(3.5), vScan.z).mul(step(vScan.z, float(4.5))).mul(step(float(0.5), archId)).mul(step(archId, float(1.5)));
      If(isBasaltCliff.greaterThan(0.5), () => {
        const cp = vec2(posW.x, posW.z).div(0.55).add(vec2(seedF.mul(13.1), seedF.mul(7.7)));
        const cell = floor(cp);
        const f = fract(cp);
        const hashOf = (q: Vec2, k: number) => fract(sin(dot(q, vec2(127.1 + k, 311.7 - k))).mul(43758.5453));
        const d1 = float(9).toVar();
        const d2 = float(9).toVar();
        const tone1 = float(0.5).toVar();
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const o = vec2(i, j);
            const q = cell.add(o);
            const site = o.add(vec2(hashOf(q, 0), hashOf(q, 19)).mul(0.7).add(0.15));
            const d = length(site.sub(f));
            const nearer = d.lessThan(d1);
            d2.assign(min(d2, max(d1, d)));
            tone1.assign(select(nearer, hashOf(q, 41), tone1));
            d1.assign(min(d1, d));
          }
        }
        const jointDist = d2.sub(d1).mul(0.5 * 0.55);
        const joint = smoothstep(float(0.04), float(0.008), jointDist);
        rockAlbVar.mulAssign(float(0.84).add(tone1.mul(0.3)).mul(float(1).sub(joint.mul(0.62).mul(clamp(stRelief, float(0.35), float(1.2))))));
      });

      const microAO = mix(float(1), float(0.78).add(scanCavity.mul(0.36)), effScan);
      rockAlbVar.mulAssign(mix(float(1), float(0.58).add(ao.mul(0.42)).mul(microAO), clamp(stCrease, float(0.25), float(1.35))));

      // Crisp cellular crustose map-lichen thallus rosettes with dark prothallus margin rings.
      const lichCluster = fbm3(posW.mul(2.3).add(vec3(seedF.mul(6), 1.7, stoneVar.mul(8))));
      const lichThallus = vnoise3Node(posW.mul(14.0).add(vec3(3.1, stoneVar.mul(5), seedF.mul(4))));
      const lichField = lichCluster.mul(0.76).add(lichThallus.mul(0.24));
      const lichFill = smoothstep(float(0.66), float(0.71), lichField);
      const lichRim = smoothstep(float(0.62), float(0.66), lichField).mul(float(1).sub(lichFill));
      const lichUp = smoothstep(float(-0.15), float(0.45), gNorm.y);
      const lichAmt = clamp(uEnv.y.mul(uStyleB.w), float(0), float(2));
      const lichMask = lichFill.mul(lichAff).mul(clamp(lichAmt, float(0), float(1))).mul(lichUp).mul(0.82);
      rockAlbVar.mulAssign(float(1).sub(lichRim.mul(lichAff).mul(clamp(lichAmt, float(0), float(1))).mul(lichUp).mul(0.45)));
      rockAlbVar.assign(mix(rockAlbVar, lichCol.mul(float(0.85).add(lichThallus.mul(0.32))).mul(tone), clamp(lichMask, float(0), float(0.85))));

      // Crevice-thick 3D bryophyte moss cushions (`MOSS_SCAN_LAYER = 5`).
      const xz = vec2(posW.x, posW.z);
      const mossLayer = int(MOSS_SCAN_LAYER);
      const mossUvA = posW.xz.mul(1.55).add(vec2(seedF.mul(4.1), stoneVar.mul(2.7)));
      const mossUvB = vec2(posW.z, posW.x.negate()).mul(0.68).add(vec2(stoneVar.mul(3.3), seedF.mul(1.9)));
      const mossScanSrgb = sampleRockArray(false, mossUvA, mossLayer)
        .rgb.mul(0.65)
        .add(sampleRockArray(false, mossUvB, mossLayer).rgb.mul(0.35));
      const mossNrmSample = sampleRockArray(true, mossUvA, mossLayer);
      const mossCavity = mix(float(0.62), float(1.10), clamp(mossNrmSample.a, float(0), float(1)));
      const mossAlbScan = pow(max(mossScanSrgb, vec3(0.015)), vec3(2.2))
        .mul(float(1.12).add(mossNrmSample.b.mul(0.58)))
        .mul(mossCavity);
      const mossAlbVelvet = mix(vec3(0.036, 0.098, 0.020), vec3(0.118, 0.225, 0.048), clamp(mossNrmSample.b, float(0), float(1)));
      const mossScanLum = dot(mossAlbScan, vec3(0.2126, 0.7152, 0.0722));
      const mossAlbLin = mix(
        mossAlbVelvet,
        mix(vec3(mossScanLum, mossScanLum, mossScanLum), mossAlbScan.mul(vec3(0.82, 1.16, 0.54)), float(0.78)).mul(0.86),
        effScan,
      );

      const mossPatchNoise = fbm3(posW.mul(1.75).add(vec3(1.1, 3.7, 2.5)));
      const northShade = float(0.76).add(clamp(gNorm.z.negate(), float(0), float(1)).mul(0.38));
      const cavityDrive = float(1).sub(ao).mul(0.62).add(float(1).sub(rockHeight).mul(0.16).mul(effScan)).add(0.14);
      const ridgeStrip = float(1).sub(edgeCrease.mul(0.78));
      const mossPriority = mossPatchNoise.mul(0.8).add(cavityDrive).add(mossNrmSample.b.mul(0.1).mul(effScan)).mul(ridgeStrip);
      const mossSlope = smoothstep(float(0.18), float(0.66), gNorm.y);
      const mossCover = clamp(mossAff.mul(clamp(uEnv.x.mul(uStyleB.z), float(0), float(2.5))), float(0), float(1.2));
      const mossThreshold = float(1.3).sub(mossCover.mul(0.75));
      const mossGate = mossSlope.mul(northShade).mul(smoothstep(float(0), float(0.15), mossCover));
      const mossFill = smoothstep(mossThreshold, mossThreshold.add(0.12), mossPriority);
      const mossRim = smoothstep(mossThreshold.sub(0.05), mossThreshold.add(0.01), mossPriority).mul(float(1).sub(mossFill));
      const mossWeight = clamp(mossFill.mul(mossGate), float(0), float(0.97));

      const mOff = mossNrmSample.rg.mul(2).sub(1);
      const nMoss = normalize(gNorm.add(vec3(mOff.x, float(0), mOff.y).mul(1.65).mul(microFade).mul(effScan).mul(stRelief)));
      let n = normalize(mix(nRock, nMoss, mossWeight));
      rockAlbVar.mulAssign(float(1).sub(mossRim.mul(mossGate).mul(0.32)));
      rockAlbVar.assign(mix(rockAlbVar, mossAlbLin.mul(float(0.86).add(gMacro.mul(0.26))), mossWeight));

      const rockContactAo = float(1).toVar();
      if (world?.ground) {
        const gH = world.ground(xz);
        const collarH = clamp(stoneHeight.mul(0.2), float(0.03), float(0.38));
        const collarK = collarH.div(0.38);
        const above = posW.y.sub(gH).add(mossPatchNoise.sub(0.5).mul(0.14).mul(collarK));
        const collar = smoothstep(collarH, float(-0.03), above);
        const skirtMoss = mix(vec3(0.13, 0.11, 0.075), mossAlbLin.mul(0.88), clamp(mossCover.mul(0.8), float(0), float(1)));
        const hasWaterHere = step(float(-900), uLodWater.y);
        const nearShore = smoothstep(float(0.85), float(0.0), posW.y.sub(uLodWater.y)).mul(hasWaterHere);
        const skirtCol = mix(skirtMoss, vec3(0.22, 0.19, 0.13), nearShore.mul(0.68));
        rockAlbVar.assign(mix(rockAlbVar, skirtCol, collar.mul(0.78)));
        rockAlbVar.mulAssign(mix(float(0.64), float(1.0), smoothstep(float(-0.02), collarK.mul(0.18), above)));
        rockContactAo.assign(mix(float(0.42), float(1.0), smoothstep(float(-0.02), collarK.mul(0.32), above)));
        n = normalize(mix(n, vec3(0, 1, 0), collar.mul(0.58)));
      }

      // Snow accumulation on upward-facing ledges when snow > 0.
      const snowMask = smoothstep(float(0.52), float(0.86), gNorm.y).mul(clamp(uEnv.w, float(0), float(1))).mul(smoothstep(float(0.32), float(0.68), mossPatchNoise.add(0.2)));
      rockAlbVar.assign(mix(rockAlbVar, vec3(0.88, 0.91, 0.96), clamp(snowMask, float(0), float(0.92))));

      const rockLum = dot(rockAlbVar, vec3(0.2126, 0.7152, 0.0722));
      const rockAlb = max(vec3(0, 0, 0), mix(vec3(rockLum, rockLum, rockLum), rockAlbVar, uStyleC.z));

      // Shoreline capillary waterline wetness + rain wetness + subtle quartz/mica crystalline sun glint.
      const hasWater = step(float(-900), uLodWater.y);
      const shoreWet = smoothstep(float(0.24), float(-0.04), posW.y.sub(uLodWater.y)).mul(hasWater);
      const rainWet = clamp(uEnv.z, float(0), float(1));
      const effWet = max(rainWet, shoreWet);
      const effRough = mix(mix(roughSpec, scanRough, effScan), float(0.16), effWet);

      const ndlRaw = dot(n, uSun);
      const ndlWrap = clamp(ndlRaw.add(uStyleA.z).div(float(1).add(uStyleA.z)), float(0), float(1));
      const bandsN = max(float(1), floor(uStyleA.y.add(0.5)));
      const ndlCel = floor(ndlWrap.mul(bandsN).add(0.5)).div(bandsN);
      const ndl = mix(ndlWrap, ndlCel, uStyleA.x);

      const viewDir = normalize(uCamPos.sub(posW));
      const halfVec = normalize(uSun.add(viewDir));
      const specPow = mix(float(64), float(18), effRough);
      const glintMask = smoothstep(float(0.86), float(0.98), gGrain).mul(float(1).sub(mossWeight));
      const specAmt = pow(max(dot(n, halfVec), float(0)), specPow).mul(effWet.mul(0.36).add(glintMask.mul(0.12))).mul(microFade).mul(effScan);

      const posBiased = posW.add(n.mul(0.24));
      const sunLeft = world?.sun ? world.sun(vec2(posBiased.x, posBiased.z), posBiased.y) : float(1);
      const skyVis = world?.sky ? world.sky(xz) : float(1);
      const canopyTint = world?.tint ? world.tint(xz) : vec3(1, 1, 1);

      const warmSunTint = uSunTint.mul(mix(vec3(1, 1, 1), vec3(1.16, 1.04, 0.84), uStyleC.x)).mul(uStyleD.x);
      const direct = warmSunTint.mul(ndl.mul(sunLeft));
      const sunHoriz = normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)));
      const antiSun = clamp(dot(vec2(n.x, n.z), sunHoriz.negate()), float(-1), float(1));
      const shadeLum = dot(uShadeTint, vec3(0.2126, 0.7152, 0.0722));
      const coolShade = uShadeTint.mul(mix(vec3(1, 1, 1), vec3(0.82, 0.96, 1.18), uStyleC.y));
      const rockShadeTint = mix(coolShade, vec3(shadeLum.mul(1.04), shadeLum.mul(1.02), shadeLum.mul(0.95)), float(0.54));
      const hemiSky = rockShadeTint
        .mul(float(0.74).add(n.y.mul(0.36)).add(antiSun.mul(0.22)))
        .mul(mix(float(0.78), float(1.08), skyVis));
      const bounceHue = mix(
        vec3(0.22, 0.25, 0.14),
        vec3(0.30, 0.27, 0.19),
        hasWater.mul(smoothstep(float(1.5), float(0.0), posW.y.sub(uLodWater.y))),
      );
      const groundBounce = bounceHue
        .mul(uSunTint.mul(0.36).add(rockShadeTint.mul(0.64)))
        .mul(clamp(float(0.62).sub(n.y.mul(0.65)), float(0), float(1)))
        .mul(0.88);
      const fres = clamp(float(1).sub(max(dot(n, viewDir), float(0))), float(0), float(1));
      const cleavageSheen = rockShadeTint
        .mul(rockAlb.mul(1.75))
        .mul(pow(fres, float(2.5)))
        .mul(float(1).sub(effRough.mul(0.58)))
        .mul(float(1).sub(mossWeight.mul(0.85)))
        .mul(0.11);
      const rimGlow = rockAlb
        .mul(warmSunTint.add(rockShadeTint).mul(0.5))
        .mul(pow(fres, float(2.2)))
        .mul(uStyleC.w)
        .mul(0.45);
      const fwdSun = pow(max(dot(viewDir, uSun.negate()), float(0)), float(2.4)).mul(sunLeft);
      const mossVelvet = mossAlbLin
        .mul(vec3(1.28, 1.46, 0.56))
        .mul(warmSunTint.mul(sunLeft.mul(0.72)).add(hemiSky.mul(0.36)))
        .mul(pow(fres, float(2.1)).mul(0.52).add(fwdSun.mul(0.46)))
        .mul(mossWeight)
        .mul(rockContactAo);
      const wetDarken = float(1).sub(effWet.mul(0.36).mul(float(1).sub(mossWeight.mul(0.68))));
      let lit = rockAlb
        .mul(wetDarken)
        .mul(canopyTint)
        .mul(direct.add(hemiSky.add(groundBounce).mul(rockContactAo)))
        .add(uSunTint.mul(specAmt).mul(sunLeft))
        .add(cleavageSheen)
        .add(rimGlow)
        .add(mossVelvet) as Vec3;

      if (world?.air) lit = world.air(lit, posW);
      return vec4(lit, 1);
    })() as unknown as Vec4;

    visMesh = freedOnceDrawn(new THREE.Mesh(geo, visMat));
    visMesh.name = "rocks-mesh";
    visMesh.frustumCulled = false;
    group.add(visMesh);

    depthMat = new THREE.MeshBasicNodeMaterial({
      colorWrite: false,
      side: THREE.FrontSide,
      fog: false,
    });
    depthMat.name = "rocks-depth";
    depthMat.positionNode = buildTransformNodes(outInstR).worldPos;

    depthMesh = new THREE.Mesh(depthGeo, depthMat);
    depthMesh.name = "rocks-depth";
    depthMesh.frustumCulled = false;
    depthGroup.add(depthMesh);
  };

  const disposeBuffersAndMeshes = () => {
    group.remove(visMesh);
    depthGroup.remove(depthMesh);
    cullPass.dispose();
    visMat.dispose();
    depthMat.dispose();
    letGoOfNodes(visMat);
    letGoOfNodes(depthMat);
    scanNodes.length = 0;
    inAttr.dispose();
    shownAttr.dispose();
    outInstAttr.dispose();
  };

  const loadIntoBuffers = (instances: Float32Array, nextSpecies?: readonly RockSpecies[]) => {
    if (nextSpecies) {
      if (nextSpecies.length > MAX_ROCK_SPECIES) {
        throw new Error(`At most ${MAX_ROCK_SPECIES} rock species supported, got ${nextSpecies.length}`);
      }
      activeSpecies = nextSpecies;
      packSpeciesTable(activeSpecies);
      uBase.needsUpdate = true;
      uVein.needsUpdate = true;
      uLichen.needsUpdate = true;
      uTraits.needsUpdate = true;
      uScanSpec.needsUpdate = true;
    }

    const rawCount = Math.floor(instances.length / ROCK_STRIDE);
    const valid: number[] = [];
    const varCounts = new Uint32Array(V);
    counts.erratic = 0;
    counts.cliff = 0;
    counts.talus = 0;
    counts.cobble = 0;

    for (let i = 0; i < rawCount; i++) {
      const o = i * ROCK_STRIDE;
      const spIdx = Math.round(instances[o + 3]);
      const sp = activeSpecies[spIdx];
      if (!sp) continue;
      counts[sp.archetype]++;
      const formIdx = rockFormIndex(sp);
      const localVar = Math.abs(Math.round(instances[o + 7])) % variantsPerForm;
      varCounts[formIdx * variantsPerForm + localVar]++;
      valid.push(i);
    }

    const nextCount = valid.length;
    totalCount = nextCount;
    if (nextCount > capacity) {
      disposeBuffersAndMeshes();
      buildBuffersAndMeshes(Math.max(nextCount, capacity * 2));
    }

    const inArr = inAttr.array as Float32Array;
    for (let k = 0; k < nextCount; k++) {
      const src = valid[k] * ROCK_STRIDE;
      const dst = k * ROCK_STRIDE;
      for (let m = 0; m < ROCK_STRIDE; m++) inArr[dst + m] = instances[src + m];
    }
    inAttr.needsUpdate = true;

    const shownArr = shownAttr.array as Uint32Array;
    shownArr.fill(0xffffffff);
    shownAttr.needsUpdate = true;

    let prefix = 0;
    const drawU32 = drawArgs.array as Uint32Array;
    for (let v = 0; v < V; v++) {
      drawU32[v * 5 + 4] = prefix;
      drawU32[(V + v) * 5 + 4] = nextCount + prefix;
      prefix += varCounts[v];
    }
    drawArgs.needsUpdate = true;

    uCtrl.value.x = nextCount;
    cullPass.count = Math.max(1, nextCount);
  };

  const initCount = Math.floor(options.instances.length / ROCK_STRIDE);
  buildBuffersAndMeshes(Math.max(1, options.capacity ?? initCount));
  loadIntoBuffers(options.instances);

  const cullView = cameraCullView(new THREE.PerspectiveCamera(), 0);
  const sizeVec = new THREE.Vector2();

  const clampS = (k: keyof RockStyle, v: number) => {
    const r = ROCK_STYLE_RANGES[k];
    return Math.min(r.max, Math.max(r.min, Number.isFinite(v) ? v : ROCK_LOOK_STYLES[look][k]));
  };

  const api: Rocks & { [ROCK_PASSES]?: () => { reset: ComputePass; cull: ComputePass } } = {
    object: group,
    depthGroup,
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
    setInstances(instances, species) {
      if (disposed) return;
      loadIntoBuffers(instances, species);
    },
    showRocks(which) {
      if (disposed) return;
      const arr = shownAttr.array as Uint32Array;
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
      const drawU32 = drawArgs.array as Uint32Array;
      for (let d = 0; d < DRAWS; d++) drawU32[d * 5 + 1] = 0;
      drawArgs.needsUpdate = true;
    },
    update(renderer, camera, pictureHeight) {
      if (disposed) return;
      toCard.sweep(renderer);
      warnOfLostDraws(renderer, drawArgs.array);
      Object.assign(detail, resolveRockDetail(detail));
      uDetail.value.set(detail.rangeScale, detail.densityScale, detail.frustumCull ? 1 : 0, detail.minScreenPx);

      const view = cameraCullView(camera, pictureHeight ?? renderer.getDrawingBufferSize(sizeVec).y, cullView);
      uCamPos.value.copy(view.position);
      uCamFwd.value.copy(view.forward);
      uCamRight.value.copy(view.right);
      uCamUp.value.copy(view.up);
      uFrustum.value.set(view.tanHalfX, view.tanHalfY, view.pxPerMetreAt1m, 1);

      uSun.value.copy(environment.sun).normalize();
      uSunTint.value.copy(environment.sunTint);
      uShadeTint.value.copy(environment.shadeTint);
      uEnv.value.set(environment.moss, environment.lichen, environment.wetness, environment.snow);
      uLodWater.value.set(detail.lodDistance, environment.waterLevel);
      uStyleA.value.set(clampS("steps", style.steps), clampS("bands", style.bands), clampS("wrap", style.wrap), clampS("relief", style.relief));
      uStyleB.value.set(clampS("grain", style.grain), clampS("crease", style.crease), clampS("moss", style.moss), clampS("lichen", style.lichen));
      uStyleC.value.set(clampS("warm", style.warm), clampS("cool", style.cool), clampS("chroma", style.chroma), clampS("rim", style.rim));
      uStyleD.value.set(clampS("bright", style.bright), 0, 0, 0);

      let mask = 0;
      if (show.erratic) mask |= 1 << ARCHETYPE_ROCK_ID.erratic;
      if (show.cliff) mask |= 1 << ARCHETYPE_ROCK_ID.cliff;
      if (show.talus) mask |= 1 << ARCHETYPE_ROCK_ID.talus;
      if (show.cobble) mask |= 1 << ARCHETYPE_ROCK_ID.cobble;
      uCtrl.value.y = mask;

      const anyVis = mask !== 0 && totalCount > 0;
      visMesh.visible = anyVis;
      depthMesh.visible = (show.erratic || show.cliff) && totalCount > 0 && detail.depthPrepass;

      if (anyVis) {
        cullPass.count = Math.max(1, totalCount);
        renderer.compute([resetPass, cullPass]);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      toCard.clear();
      if (placeholdersOwned) {
        placeholders.albedo.dispose();
        placeholders.normal.dispose();
        placeholdersOwned = false;
      }
      scanLease?.release();
      scanLease = null;
      resetPass.dispose();
      drawArgs.dispose();
      disposeBuffersAndMeshes();
      geo?.dispose();
      depthGeo?.dispose();
      meshData.posAttr.dispose();
      meshData.normAttr.dispose();
      meshData.uvAttr.dispose();
      meshData.partAttr.dispose();
      meshData.indexAttr.dispose();
    },
    [ROCK_PASSES]() {
      return { reset: resetPass, cull: cullPass };
    },
  };

  return api;
}

/**
 * Create a tiny 1-instance rock stand-in using the exact same render shaders as `createRocks`,
 * so a host can precompile pipelines via `renderer.compileAsync` ahead of populating a full scene.
 */
export async function createRocksStandIn(options: RockOptions): Promise<RocksStandIn> {
  const sp = options.species[0];
  const row = new Float32Array(ROCK_STRIDE);
  if (sp) {
    row[3] = 0;
    row[4] = sp.height;
    row[5] = sp.radius;
    row[7] = 1;
  }
  const stand = createRocks({
    ...options,
    instances: sp ? row : new Float32Array(0),
    capacity: 1,
    scans: false,
  });
  return {
    object: stand.object,
    depthGroup: stand.depthGroup,
    dispose() {
      stand.dispose();
    },
  };
}
