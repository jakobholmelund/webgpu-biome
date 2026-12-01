// GPU compute compaction and TSL geological renderer for `webgpu-rocks`.
// Imports only `three/webgpu`, `three/tsl`, and its own modules.

import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  atomicAdd,
  atomicStore,
  attribute,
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
  select,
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
import { makeRockGeometry } from "./geometry.ts";
import { MOSS_SCAN_LAYER, acquireRockScanArrays, makePlaceholderRockArrays } from "./scans.ts";
import { ROCK_STRIDE } from "./scatter.ts";
import { MAX_ROCK_SPECIES, ROCK_ARCHETYPES, type RockArchetype, type RockSpecies } from "./species.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
type ComputePass = THREE.ComputeNode;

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
}

export interface Rocks {
  readonly object: THREE.Group;
  /** Pre-populated `InstancedMesh` hulls for `"cliff"` and `"erratic"` rocks (for terrain Hi-Z depth prepasses). */
  readonly depthGroup: THREE.Group;
  readonly environment: RockEnvironment;
  readonly detail: RockDetail;
  readonly show: Record<RockArchetype, boolean>;
  readonly counts: Record<RockArchetype, number>;
  readonly totalCount: number;
  /** Settles to `true` once `.avif` PBR rock & moss scan arrays are uploaded (`false` when unavailable or disabled). */
  readonly ready: Promise<boolean>;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

interface RockBucket {
  archetype: RockArchetype;
  count: number;
  mesh: THREE.Mesh;
  depthMesh: THREE.Mesh | null;
  geo: THREE.InstancedBufferGeometry;
  baseGeo: THREE.BufferGeometry;
  mat: THREE.MeshBasicNodeMaterial;
  depthMat: THREE.MeshBasicNodeMaterial | null;
  resetPass: ComputePass;
  cullPass: ComputePass;
  attrs: THREE.BufferAttribute[];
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

function buildRockTransformNodes(uBase: ReturnType<typeof uniformArray>) {
  const aPos = attribute("aRockPos", "vec4") as unknown as Vec4;
  const aMeta = attribute("aRockMeta", "vec4") as unknown as Vec4;
  const aPart = attribute("aRockPart", "vec4") as unknown as Vec4;
  const spIdx = int(aPos.w.add(0.5));
  const baseNode = uBase.element(spIdx) as unknown as Vec4;

  const localP = positionGeometry;
  const localN = attribute("normal", "vec3") as unknown as Vec3;
  const yaw = aMeta.z;
  const cy = cos(yaw);
  const sy = sin(yaw);
  const hEff = aMeta.x;
  const rEff = aMeta.y;
  const seed01 = aMeta.w;
  const ax = float(0.86).add(fract(seed01.mul(7.13)).mul(0.28));
  const az = float(0.86).add(fract(seed01.mul(13.37)).mul(0.28));

  const sx = localP.x.mul(rEff).mul(ax);
  const syH = localP.y.sub(baseNode.w).mul(hEff);
  const sz = localP.z.mul(rEff).mul(az);

  const rx = sx.mul(cy).sub(sz.mul(sy));
  const rz = sx.mul(sy).add(sz.mul(cy));
  const worldPos = vec3(aPos.x, aPos.y, aPos.z).add(vec3(rx, syH, rz));

  const nrx = localN.x.div(ax).mul(cy).sub(localN.z.div(az).mul(sy));
  const nrz = localN.x.div(ax).mul(sy).add(localN.z.div(az).mul(cy));
  const worldNorm = normalize(vec3(nrx, localN.y.mul(rEff).div(max(hEff, float(0.1))), nrz));

  return { aPos, aMeta, aPart, spIdx, baseNode, worldPos, worldNorm };
}

function linearColor(hex: string): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear();
}

/**
 * Create a GPU-compacted geological outcrop renderer (`erratic`, `cliff`, `talus`, `cobble`).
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

  // Pack species uniform tables (`MAX_ROCK_SPECIES` slots).
  const baseArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.25, 0.24, 0.22, 0.3));
  const veinArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.42, 0.4, 0.37, 1.5));
  const lichenArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.45, 0.45, 0.25, 0.1));
  const traitsArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector4(0.7, 0.5, 0.6, 250));
  const scanArr = Array.from({ length: MAX_ROCK_SPECIES }, () => new THREE.Vector2(0, 0.55));

  for (let i = 0; i < options.species.length; i++) {
    const sp = options.species[i];
    const bc = linearColor(sp.baseColor);
    const vc = linearColor(sp.veinColor);
    const lc = linearColor(sp.lichenColor);
    baseArr[i].set(bc.r, bc.g, bc.b, sp.embed);
    veinArr[i].set(vc.r, vc.g, vc.b, sp.strataFreq);
    lichenArr[i].set(lc.r, lc.g, lc.b, sp.strataTilt);
    traitsArr[i].set(sp.roughness, sp.mossAffinity, sp.lichenAffinity, sp.maxRange);
    scanArr[i].set(sp.scanLayer ?? 0, sp.texScale ?? 0.55);
  }

  const uBase = uniformArray(baseArr, "vec4");
  const uVein = uniformArray(veinArr, "vec4");
  const uLichen = uniformArray(lichenArr, "vec4");
  const uTraits = uniformArray(traitsArr, "vec4");
  const uScanSpec = uniformArray(scanArr, "vec2");

  const placeholders = makePlaceholderRockArrays();
  const uScanOn = uniform(0);
  /** Each scan layer's mean linear luminance (layers 0..3, then 4..5), from the scans once they are in. */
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
  // (The placeholders are this set's own until the scans replace them; the scans are shared, held until `dispose`.)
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

  const perArch: Record<RockArchetype, number[]> = {
    erratic: [],
    cliff: [],
    talus: [],
    cobble: [],
  };
  const totalInput = Math.floor(options.instances.length / ROCK_STRIDE);
  for (let i = 0; i < totalInput; i++) {
    const o = i * ROCK_STRIDE;
    const spIdx = Math.round(options.instances[o + 3]);
    const sp = options.species[spIdx];
    if (!sp) continue;
    const dst = perArch[sp.archetype];
    for (let k = 0; k < ROCK_STRIDE; k++) dst.push(options.instances[o + k]);
  }

  const counts: Record<RockArchetype, number> = {
    erratic: perArch.erratic.length / ROCK_STRIDE,
    cliff: perArch.cliff.length / ROCK_STRIDE,
    talus: perArch.talus.length / ROCK_STRIDE,
    cobble: perArch.cobble.length / ROCK_STRIDE,
  };
  const totalCount = ROCK_ARCHETYPES.reduce((acc, a) => acc + counts[a], 0);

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

  const buckets: RockBucket[] = [];

  for (const arch of ROCK_ARCHETYPES) {
    const count = counts[arch];
    if (count === 0) continue;

    const inData = Float32Array.from(perArch[arch]);
    const inAttr = new THREE.StorageBufferAttribute(inData, 4);
    const inStore = storage(inAttr, "vec4", count * 2).toReadOnly();

    const outPosAttr = new THREE.StorageInstancedBufferAttribute(count, 4);
    const outMetaAttr = new THREE.StorageInstancedBufferAttribute(count, 4);
    const outPosStore = storage(outPosAttr, "vec4", count);
    const outMetaStore = storage(outMetaAttr, "vec4", count);

    const baseGeo = makeRockGeometry(arch);
    const indexCount = baseGeo.index!.count;
    const drawArgs = new THREE.IndirectStorageBufferAttribute(new Uint32Array([indexCount, 0, 0, 0, 0]), 5);
    const drawStore = storage(drawArgs, "uint", 5).toAtomic();

    const resetPass = Fn(() => {
      atomicStore(drawStore.element(uint(1)), uint(0));
    })().compute(1);

    const cullPass = Fn(() => {
      const idx = instanceIndex;
      If(idx.lessThan(uint(count)), () => {
        const p0 = inStore.element(idx.mul(uint(2)));
        const p1 = inStore.element(idx.mul(uint(2)).add(uint(1)));
        const pos = vec3(p0.x, p0.y, p0.z);
        const spIdx = int(p0.w.add(0.5));
        const traits = uTraits.element(spIdx) as unknown as Vec4;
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

        If(away.lessThan(maxRange).and(keepRank).and(bigEnough).and(inFrust), () => {
          const fade = float(1).sub(smoothstep(maxRange.mul(0.88), maxRange, away));
          const hEff = p1.x.mul(float(0.6).add(fade.mul(0.4)));
          const rEff = p1.y.mul(float(0.6).add(fade.mul(0.4)));
          const slot = atomicAdd(drawStore.element(uint(1)), uint(1));
          outPosStore.element(slot).assign(vec4(pos, p0.w));
          outMetaStore.element(slot).assign(vec4(hEff, rEff, p1.z, seed01));
        });
      });
    })().compute(count);

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", baseGeo.attributes.position);
    geo.setAttribute("normal", baseGeo.attributes.normal);
    geo.setAttribute("uv", baseGeo.attributes.uv);
    geo.setAttribute("aRockPart", baseGeo.attributes.aRockPart);
    geo.setIndex(baseGeo.index);
    geo.setAttribute("aRockPos", outPosAttr);
    geo.setAttribute("aRockMeta", outMetaAttr);
    geo.instanceCount = count;
    geo.setIndirect(drawArgs);

    const world = options.world;
    const mat = new THREE.MeshBasicNodeMaterial({
      side: THREE.FrontSide,
      fog: !world?.air,
    });

    const { aMeta, aPart, spIdx, baseNode, worldPos, worldNorm } = buildRockTransformNodes(uBase);
    const veinNode = uVein.element(spIdx) as unknown as Vec4;
    const lichNode = uLichen.element(spIdx) as unknown as Vec4;
    const trNode = uTraits.element(spIdx) as unknown as Vec4;
    const scNode = uScanSpec.element(spIdx) as unknown as Vec2;

    mat.positionNode = worldPos;

    // Keep varyings compact (`6` vectors).
    // (The normal's w carries the stone's drawn height, for the ground collar.)
    const vNorm = varying(vec4(worldNorm, aMeta.x), `vRockNorm_${arch}`) as unknown as Vec4;
    const vPart = varying(vec4(aPart.x, aPart.y, aMeta.w, trNode.x), `vRockPart_${arch}`) as unknown as Vec4;
    const vBase = varying(vec4(baseNode.x, baseNode.y, baseNode.z, trNode.y), `vRockBase_${arch}`) as unknown as Vec4;
    const vVein = varying(vec4(veinNode.x, veinNode.y, veinNode.z, veinNode.w), `vRockVein_${arch}`) as unknown as Vec4;
    const vLichen = varying(vec4(lichNode.x, lichNode.y, lichNode.z, trNode.z), `vRockLich_${arch}`) as unknown as Vec4;
    const vScan = varying(vec4(lichNode.w, aPart.z, scNode.x, scNode.y), `vRockScan_${arch}`) as unknown as Vec4;

    mat.colorNode = Fn(() => {
      const posW = positionWorld;
      const gNorm = normalize(vNorm.xyz);
      const stoneHeight = vNorm.w;
      const ao = vPart.x;
      const edgeCrease = vPart.y;
      const seedF = vPart.z;
      const roughSpec = vPart.w;
      const mossAff = vBase.w;
      const strataFreq = vVein.w;
      const lichAff = vLichen.w;
      const strataTilt = vScan.x;
      const stoneVar = vScan.y;
      const scanLayer = int(vScan.z.add(0.5));
      const texScale = vScan.w;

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
      const nxOff = nrmX.rg.mul(2).sub(1);
      const nyOff = nrmY.rg.mul(2).sub(1);
      const nzOff = nrmZ.rg.mul(2).sub(1);
      const bumpWorld = vec3(float(0), nxOff.y, nxOff.x)
        .mul(triW.x)
        .add(vec3(nyOff.x, float(0), nyOff.y).mul(triW.y))
        .add(vec3(nzOff.x, nzOff.y, float(0)).mul(triW.z))
        .mul(roughSpec.mul(1.55).mul(microFade).mul(uScanOn));
      const nRock = normalize(gNorm.add(bumpWorld));

      // Low-frequency hash weathering + quartz/mica speckle + mineral vein accents (`0` periodic waves).
      const gMacro = fbm3(pSeed.mul(0.85));
      const gGrain = vnoise3Node(pSeed.mul(19.5));
      const tone = float(0.88).add(seedF.mul(0.2)).add(stoneVar.mul(0.12)).add(gMacro.sub(0.5).mul(0.24));

      // Blend photographed mineral texture (sRGB -> linear) with each species' lithological hue, de-blueing cool slate scans.
      // A scan darker on average than the species' own colour is first lifted to it: the basalt scan's mean is about
      // 0.02, its species about 0.05, and without this a basalt crag drew near black in any shade.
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
      const fallAlb = mix(baseCol.mul(0.84), baseCol.mul(1.22), gMacro);
      let rockAlb = mix(fallAlb, matchedScanAlb, uScanOn).mul(tone) as Vec3;

      // Subtle mineral vein fractures, geological bedding/foliation bands & exposed crystalline ridge wear.
      const strataCoord = posW.y.mul(strataFreq).add(posW.x.add(posW.z).mul(0.5).mul(strataTilt)).add(gMacro.mul(0.55));
      const strataBand = sin(strataCoord.mul(6.2832)).mul(0.07);
      rockAlb = rockAlb.mul(float(1).add(strataBand));
      const veinField = abs(fbm3(pSeed.mul(2.9)).sub(0.5));
      const veinMask = smoothstep(float(0.04), float(0.008), veinField).mul(0.45);
      rockAlb = mix(rockAlb, veinCol, veinMask);
      rockAlb = mix(rockAlb, veinCol.mul(1.18), edgeCrease.mul(0.42));
      if (arch === "cliff") {
        // Columnar jointing on basalt crags (lithology layer 4): vertical prisms about half a metre across,
        // drawn as the edges of a cellular pattern in plan, so they run up the faces and pave the tops.
        const isBasalt = step(float(3.5), vScan.z).mul(step(vScan.z, float(4.5)));
        const cp = vec2(posW.x, posW.z).div(0.55).add(vec2(seedF.mul(13.1), seedF.mul(7.7)));
        const cell = floor(cp);
        const f = fract(cp);
        const hashOf = (q: Vec2, k: number) => fract(sin(dot(q, vec2(127.1 + k, 311.7 - k))).mul(43758.5453));
        let d1: Float = float(9);
        let d2: Float = float(9);
        let tone1: Float = float(0.5);
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const o = vec2(i, j);
            const q = cell.add(o);
            const site = o.add(vec2(hashOf(q, 0), hashOf(q, 19)).mul(0.7).add(0.15));
            const d = length(site.sub(f));
            const nearer = d.lessThan(d1);
            d2 = min(d2, max(d1, d));
            tone1 = select(nearer, hashOf(q, 41), tone1);
            d1 = min(d1, d);
          }
        }
        const jointDist = d2.sub(d1).mul(0.5 * 0.55);
        const joint = smoothstep(float(0.04), float(0.008), jointDist).mul(isBasalt);
        rockAlb = rockAlb.mul(mix(float(1), float(0.84).add(tone1.mul(0.3)), isBasalt)).mul(float(1).sub(joint.mul(0.62)));
      }
      const microAO = mix(float(1), float(0.78).add(scanCavity.mul(0.36)), uScanOn);
      rockAlb = rockAlb.mul(float(0.58).add(ao.mul(0.42))).mul(microAO);

      // Crisp cellular crustose map-lichen thallus rosettes with dark prothallus margin rings.
      const lichCluster = fbm3(posW.mul(2.3).add(vec3(seedF.mul(6), 1.7, stoneVar.mul(8))));
      const lichThallus = vnoise3Node(posW.mul(14.0).add(vec3(3.1, stoneVar.mul(5), seedF.mul(4))));
      const lichField = lichCluster.mul(0.76).add(lichThallus.mul(0.24));
      const lichFill = smoothstep(float(0.66), float(0.71), lichField);
      const lichRim = smoothstep(float(0.62), float(0.66), lichField).mul(float(1).sub(lichFill));
      const lichUp = smoothstep(float(-0.15), float(0.45), gNorm.y);
      const lichMask = lichFill.mul(lichAff).mul(clamp(uEnv.y, float(0), float(1))).mul(lichUp).mul(0.82);
      rockAlb = rockAlb.mul(float(1).sub(lichRim.mul(lichAff).mul(clamp(uEnv.y, float(0), float(1))).mul(lichUp).mul(0.45)));
      rockAlb = mix(rockAlb, lichCol.mul(float(0.85).add(lichThallus.mul(0.32))).mul(tone), clamp(lichMask, float(0), float(0.85)));

      // Crevice-thick 3D bryophyte moss cushions (`MOSS_SCAN_LAYER = 5`) in concave pockets & north ledges, stripped off sharp fracture ridges.
      const xz = vec2(posW.x, posW.z);
      const mossLayer = int(MOSS_SCAN_LAYER);
      const mossUvA = posW.xz.mul(1.55).add(vec2(seedF.mul(4.1), stoneVar.mul(2.7)));
      const mossUvB = vec2(posW.z, posW.x.negate()).mul(0.68).add(vec2(stoneVar.mul(3.3), seedF.mul(1.9)));
      const mossScanSrgb = sampleRockArray(false, mossUvA, mossLayer)
        .rgb.mul(0.65)
        .add(sampleRockArray(false, mossUvB, mossLayer).rgb.mul(0.35));
      const mossNrmSample = sampleRockArray(true, mossUvA, mossLayer);
      const mossAlbScan = pow(max(mossScanSrgb, vec3(0.015)), vec3(2.2)).mul(float(1.15).add(mossNrmSample.b.mul(0.55)));
      const mossAlbVelvet = mix(vec3(0.042, 0.105, 0.024), vec3(0.115, 0.205, 0.048), clamp(mossNrmSample.b, float(0), float(1)));
      // (The scan's moss, a little desaturated and darker: in full sun the raw scan reads lime.)
      const mossScanLum = dot(mossAlbScan, vec3(0.2126, 0.7152, 0.0722));
      const mossAlbLin = mix(mossAlbVelvet, mix(vec3(mossScanLum, mossScanLum, mossScanLum), mossAlbScan.mul(vec3(0.86, 1.08, 0.72)), float(0.72)).mul(0.82), uScanOn);

      const mossPatchNoise = fbm3(posW.mul(1.75).add(vec3(1.1, 3.7, 2.5)));
      const northShade = float(0.76).add(clamp(gNorm.z.negate(), float(0), float(1)).mul(0.38));
      // (Broad pockets and patches decide where moss grows; the scans' fine relief only roughens its edge, so
      // partial cover reads as patches, not specks.)
      const cavityDrive = float(1).sub(ao).mul(0.62).add(float(1).sub(rockHeight).mul(0.16).mul(uScanOn)).add(0.14);
      const ridgeStrip = float(1).sub(edgeCrease.mul(0.78));
      const mossPriority = mossPatchNoise.mul(0.8).add(cavityDrive).add(mossNrmSample.b.mul(0.1).mul(uScanOn)).mul(ridgeStrip);
      const mossSlope = smoothstep(float(0.32), float(0.78), gNorm.y);
      // How much of the stone moss takes: the species' affinity times the scene's moss sets the threshold the
      // pockets and shaded ledges must reach, so a low affinity leaves moss in the deepest pockets only.
      const mossCover = clamp(mossAff.mul(clamp(uEnv.x, float(0), float(2))), float(0), float(1.2));
      const mossThreshold = float(1.3).sub(mossCover.mul(0.75));
      const mossGate = mossSlope.mul(northShade).mul(smoothstep(float(0), float(0.15), mossCover));
      const mossFill = smoothstep(mossThreshold, mossThreshold.add(0.12), mossPriority);
      const mossRim = smoothstep(mossThreshold.sub(0.05), mossThreshold.add(0.01), mossPriority).mul(float(1).sub(mossFill));
      const mossWeight = clamp(mossFill.mul(mossGate), float(0), float(0.86));

      const mOff = mossNrmSample.rg.mul(2).sub(1);
      const nMoss = normalize(gNorm.add(vec3(mOff.x, float(0), mOff.y).mul(1.65).mul(microFade).mul(uScanOn)));
      let n = normalize(mix(nRock, nMoss, mossWeight));
      rockAlb = rockAlb.mul(float(1).sub(mossRim.mul(mossGate).mul(0.32)));
      rockAlb = mix(rockAlb, mossAlbLin.mul(float(0.86).add(gMacro.mul(0.26))), mossWeight);

      // A soil (or moss) collar and contact shade where the stone meets the ground, hiding the cut. It is up to
      // 0.38 m tall, but no more than a fifth of the stone, so a low cobble bed is not all collar.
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
        rockAlb = mix(rockAlb, skirtCol, collar.mul(0.78));
        rockAlb = rockAlb.mul(mix(float(0.64), float(1.0), smoothstep(float(-0.02), collarK.mul(0.18), above)));
        rockContactAo.assign(mix(float(0.42), float(1.0), smoothstep(float(-0.02), collarK.mul(0.32), above)));
        n = normalize(mix(n, vec3(0, 1, 0), collar.mul(0.58)));
      }

      // Snow accumulation on horizontal upward-facing ledges when snow > 0.
      const snowMask = smoothstep(float(0.52), float(0.86), gNorm.y).mul(clamp(uEnv.w, float(0), float(1))).mul(smoothstep(float(0.32), float(0.68), mossPatchNoise.add(0.2)));
      rockAlb = mix(rockAlb, vec3(0.88, 0.91, 0.96), clamp(snowMask, float(0), float(0.92)));

      // Shoreline capillary waterline wetness + rain wetness + subtle quartz/mica crystalline sun glint.
      const hasWater = step(float(-900), uLodWater.y);
      const shoreWet = smoothstep(float(0.24), float(-0.04), posW.y.sub(uLodWater.y)).mul(hasWater);
      const rainWet = clamp(uEnv.z, float(0), float(1));
      const effWet = max(rainWet, shoreWet);
      const effRough = mix(mix(roughSpec, scanRough, uScanOn), float(0.16), effWet);

      const ndl = max(dot(n, uSun), float(0));
      const viewDir = normalize(uCamPos.sub(posW));
      const halfVec = normalize(uSun.add(viewDir));
      const specPow = mix(float(64), float(18), effRough);
      const glintMask = smoothstep(float(0.86), float(0.98), gGrain).mul(float(1).sub(mossWeight));
      const specAmt = pow(max(dot(n, halfVec), float(0)), specPow).mul(effWet.mul(0.36).add(glintMask.mul(0.12))).mul(microFade);

      const posBiased = posW.add(n.mul(0.24));
      const sunLeft = world?.sun ? world.sun(vec2(posBiased.x, posBiased.z), posBiased.y) : float(1);
      const skyVis = world?.sky ? world.sky(xz) : float(1);
      const canopyTint = world?.tint ? world.tint(xz) : vec3(1, 1, 1);

      const direct = uSunTint.mul(ndl.mul(sunLeft));
      const sunHoriz = normalize(vec2(uSun.x, uSun.z).add(vec2(1e-4, 0)));
      const antiSun = clamp(dot(vec2(n.x, n.z), sunHoriz.negate()), float(-1), float(1));
      const shadeLum = dot(uShadeTint, vec3(0.2126, 0.7152, 0.0722));
      const rockShadeTint = mix(uShadeTint, vec3(shadeLum.mul(1.04), shadeLum.mul(1.02), shadeLum.mul(0.95)), float(0.54));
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
      const cleavageSheen = rockShadeTint
        .mul(rockAlb.mul(1.75))
        .mul(pow(clamp(float(1).sub(max(dot(n, viewDir), float(0))), float(0), float(1)), float(2.5)))
        .mul(float(1).sub(effRough.mul(0.58)))
        .mul(float(1).sub(mossWeight.mul(0.85)))
        .mul(0.11)
        .mul(microFade);
      let lit = rockAlb
        .mul(float(1).sub(effWet.mul(0.36)))
        .mul(canopyTint)
        .mul(direct.add(hemiSky.add(groundBounce).mul(rockContactAo)))
        .add(uSunTint.mul(specAmt).mul(sunLeft))
        .add(cleavageSheen) as Vec3;

      if (world?.air) lit = world.air(lit, posW);
      return vec4(lit, 1);
    })() as unknown as Vec4;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `rocks-${arch}`;
    mesh.frustumCulled = false;
    group.add(mesh);

    let depthMesh: THREE.Mesh | null = null;
    let depthNodeMat: THREE.MeshBasicNodeMaterial | null = null;
    if (arch === "cliff" || arch === "erratic") {
      depthNodeMat = new THREE.MeshBasicNodeMaterial({
        colorWrite: false,
        side: THREE.FrontSide,
        fog: false,
      });
      depthNodeMat.positionNode = buildRockTransformNodes(uBase).worldPos;
      depthMesh = new THREE.Mesh(geo, depthNodeMat);
      depthMesh.name = `rocks-depth-${arch}`;
      depthMesh.frustumCulled = false;
      depthGroup.add(depthMesh);
    }

    buckets.push({
      archetype: arch,
      count,
      mesh,
      depthMesh,
      geo,
      baseGeo,
      mat,
      depthMat: depthNodeMat,
      resetPass,
      cullPass,
      attrs: [inAttr, outPosAttr, outMetaAttr, drawArgs],
    });
  }

  const cullView = cameraCullView(new THREE.PerspectiveCamera(), 0);
  const sizeVec = new THREE.Vector2();

  return {
    object: group,
    depthGroup,
    environment,
    detail,
    show,
    counts,
    totalCount,
    ready,
    update(renderer, camera) {
      Object.assign(detail, resolveRockDetail(detail));
      uDetail.value.set(detail.rangeScale, detail.densityScale, detail.frustumCull ? 1 : 0, detail.minScreenPx);

      const view = cameraCullView(camera, renderer.getDrawingBufferSize(sizeVec).y, cullView);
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

      const passes: ComputePass[] = [];
      for (const b of buckets) {
        const vis = show[b.archetype];
        b.mesh.visible = vis;
        if (b.depthMesh) b.depthMesh.visible = vis && detail.depthPrepass;
        if (vis) passes.push(b.resetPass, b.cullPass);
      }
      if (passes.length > 0) renderer.compute(passes);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (placeholdersOwned) {
        placeholders.albedo.dispose();
        placeholders.normal.dispose();
        placeholdersOwned = false;
      }
      scanLease?.release();
      scanLease = null;
      for (const b of buckets) {
        b.resetPass.dispose();
        b.cullPass.dispose();
        b.geo.dispose();
        b.baseGeo.dispose();
        b.mat.dispose();
        b.depthMat?.dispose();
        for (const a of b.attrs) a.dispose();
      }
    },
  };
}
