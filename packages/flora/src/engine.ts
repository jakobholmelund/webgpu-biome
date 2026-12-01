// GPU compute compaction and TSL renderer for `webgpu-flora`.
// Imports only `three/webgpu`, `three/tsl`, and its own modules.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  abs,
  atomicAdd,
  atomicStore,
  attribute,
  clamp,
  cos,
  cross,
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
  mod,
  normalize,
  positionGeometry,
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
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  FLORA_ATLAS_CELLS,
  FLORA_ATLAS_COLS,
  FLORA_ATLAS_ROWS,
  acquireFloraScanAtlases,
  makeFloraAtlasTexture,
  makePlaceholderFloraNormalTexture,
} from "./atlas.ts";
import { type FloraDetail, resolveFloraDetail } from "./detail.ts";
import { makeArchetypeGeometry } from "./geometry.ts";
import { FLORA_STRIDE } from "./scatter.ts";
import { FLORA_ARCHETYPES, type FloraArchetype, type FloraSpecies, MAX_FLORA_SPECIES, SEASON_CODE } from "./species.ts";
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

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
type ComputePass = THREE.ComputeNode;

export interface FloraWorld {
  height?(xz: Vec2): { height: Float; normal: Vec3 };
  sun?(xz: Vec2): Float;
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
  /** Load `.avif` chroma-keyed botanical scans asynchronously when in a browser context (default `true`). */
  scans?: boolean;
}

export interface Flora {
  readonly object: THREE.Group;
  readonly environment: FloraEnvironment;
  readonly detail: FloraDetail;
  readonly show: Record<FloraArchetype, boolean>;
  readonly counts: Record<FloraArchetype, number>;
  readonly totalCount: number;
  /** Resolves `true` once `.avif` botanical scan atlases finish uploading (`false` when unavailable/headless). */
  readonly ready: Promise<boolean>;
  setForces(forces: readonly WindForce[]): void;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, timeS: number): void;
  dispose(): void;
}

interface ArchetypeBucket {
  archetype: FloraArchetype;
  count: number;
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.MeshBasicNodeMaterial;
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

function linearColor(hex: string): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear();
}

/**
 * Create a GPU-compacted multi-archetype undergrowth renderer (`cushion`, `rosette`, `forb`, `fungi`, `deadwood`).
 */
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

  // Pack species uniform tables (`MAX_FLORA_SPECIES` slots).
  const foliageArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0.2, 0.35, 0.1, 1));
  const baseArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0.15, 0.12, 0.08, 0.5));
  const accentArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0.5, 0.3, 0.5, 0));
  const traitsArr = Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4(0, 0, 0.6, 60));

  for (let i = 0; i < options.species.length; i++) {
    const sp = options.species[i];
    const fc = linearColor(sp.foliageColor);
    const bc = linearColor(sp.baseColor);
    const ac = linearColor(sp.accentColor);
    foliageArr[i].set(fc.r, fc.g, fc.b, sp.parts);
    baseArr[i].set(bc.r, bc.g, bc.b, sp.arch);
    accentArr[i].set(ac.r, ac.g, ac.b, sp.accentShare);
    traitsArr[i].set(SEASON_CODE[sp.season], sp.pinnate, sp.stiffness, sp.maxRange);
  }

  const uFoliage = uniformArray(foliageArr, "vec4");
  const uBase = uniformArray(baseArr, "vec4");
  const uAccent = uniformArray(accentArr, "vec4");
  const uTraits = uniformArray(traitsArr, "vec4");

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
  const floraAtlasTex = makeFloraAtlasTexture();
  const floraNormalPlaceholder = makePlaceholderFloraNormalTexture();
  const uScanOn = uniform(0);
  let activeAlbedo: THREE.DataTexture = floraAtlasTex;
  let activeNormal: THREE.DataTexture = floraNormalPlaceholder;
  const albedoNodes: ReturnType<typeof texture>[] = [];
  const normalNodes: ReturnType<typeof texture>[] = [];
  const sampleCellUv = (cellIdxNode: Float, localUv: Vec2) => {
    const col = mod(cellIdxNode, float(FLORA_ATLAS_COLS));
    const row = floor(cellIdxNode.div(float(FLORA_ATLAS_COLS)));
    const cellU = col.add(clamp(localUv.x, float(0.012), float(0.988))).div(FLORA_ATLAS_COLS);
    const cellV = row.add(clamp(localUv.y, float(0.012), float(0.988))).div(FLORA_ATLAS_ROWS);
    return vec2(cellU, cellV);
  };
  const sampleAtlasNode = (cellIdxNode: Float, localUv: Vec2) => {
    const n = texture(activeAlbedo, sampleCellUv(cellIdxNode, localUv));
    albedoNodes.push(n);
    return n as unknown as Vec4;
  };
  const sampleNormalNode = (cellIdxNode: Float, localUv: Vec2) => {
    const n = texture(activeNormal, sampleCellUv(cellIdxNode, localUv));
    normalNodes.push(n);
    return n as unknown as Vec4;
  };
  let disposed = false;
  // (The placeholders are this set's own until the scans replace them; the scans are shared, held until `dispose`.)
  let placeholdersOwned = true;
  let scanLease: { release(): void } | null = null;
  const ready: Promise<boolean> =
    options.scans === false
      ? Promise.resolve(false)
      : acquireFloraScanAtlases().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          scanLease = lease;
          const atlases = lease.atlases;
          activeAlbedo = atlases.albedo;
          activeNormal = atlases.normal;
          for (const n of albedoNodes) n.value = atlases.albedo;
          for (const n of normalNodes) n.value = atlases.normal;
          uScanOn.value = 1;
          floraAtlasTex.dispose();
          floraNormalPlaceholder.dispose();
          placeholdersOwned = false;
          return true;
        });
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

  const evalLocalForcesGpu = buildEvalLocalForcesGpu(uWindStep.w, uForceRows);
  const boneStateAttr = new THREE.StorageBufferAttribute(FLORA_TOTAL_BONE_SLOTS * FLORA_BONE_VEC4_STRIDE, 4);
  const boneStateRW = storage(boneStateAttr, "vec4", FLORA_TOTAL_BONE_SLOTS * FLORA_BONE_VEC4_STRIDE);
  const boneStateR = storage(boneStateAttr, "vec4", FLORA_TOTAL_BONE_SLOTS * FLORA_BONE_VEC4_STRIDE).toReadOnly();
  const promotedMetaAttr = new THREE.StorageBufferAttribute(FLORA_PROMOTED_SLOTS, 4);
  const promotedMetaW = storage(promotedMetaAttr, "vec4", FLORA_PROMOTED_SLOTS);
  const promotedMetaR = storage(promotedMetaAttr, "vec4", FLORA_PROMOTED_SLOTS).toReadOnly();

  const promotedResetPass = Fn(() => {
    const pSlot = instanceIndex;
    If(pSlot.lessThan(uint(FLORA_PROMOTED_SLOTS)), () => {
      promotedMetaW.element(pSlot).assign(vec4(0, 0, 0, 0));
    });
  })().compute(FLORA_PROMOTED_SLOTS);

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
            const freqHz = dynB.x.add(dynB.y.mul(effSpeed));
            const nextPhase = mod(fPhase.add(freqHz.mul(dt.mul(Math.PI * 2))), float(Math.PI * 200));
            const fAmp = dynB.z.mul(min(float(1.4), effSpeed.div(7.5)));
            const fVal = sin(nextPhase).mul(fAmp);
            boneStateRW.element(slot.mul(uint(2))).assign(vec4(bx, bz, vx, vz));
            boneStateRW.element(slot.mul(uint(2)).add(uint(1))).assign(vec4(fVal, nextPhase, ownerVal, 0));
          });
        }).Else(() => {
          boneStateRW.element(slot.mul(uint(2))).assign(vec4(0, 0, 0, 0));
          boneStateRW.element(slot.mul(uint(2)).add(uint(1))).assign(vec4(0, 0, ownerVal, 0));
        });
      });
    });
  })().compute(FLORA_TOTAL_BONE_SLOTS);

  // GPU twin of `evalFloraSeason` returning `(scale, bloom, autumn)`.
  const evalSeasonGpu = (seasonCode: Float, dayNode: Float) => {
    const d = mod(dayNode.sub(1), float(365)).add(1);

    // 0: evergreen
    const sEver = float(1);
    const bEver = float(1);
    const aEver = float(0);

    // 1: deciduous
    const unfurl = smoothstep(float(88), float(128), d);
    const persist = float(1).sub(smoothstep(float(290), float(330), d));
    const sDecid = clamp(float(0.38).add(min(unfurl, persist).mul(0.62)), float(0), float(1));
    const aDecid = clamp(max(smoothstep(float(245), float(280), d), float(1).sub(unfurl)), float(0), float(1));
    const bDecid = clamp(smoothstep(float(140), float(170), d).mul(float(1).sub(smoothstep(float(235), float(265), d))), float(0), float(1));

    // 2: vernal
    const inVernal = step(float(55), d).mul(step(d, float(330)));
    const emerge = smoothstep(float(60), float(92), d);
    const dieback = float(1).sub(smoothstep(float(162), float(192), d).mul(0.78));
    const sVernal = clamp(min(emerge, dieback), float(0), float(1)).mul(inVernal);
    const bVernal = clamp(smoothstep(float(88), float(108), d).mul(float(1).sub(smoothstep(float(158), float(185), d))), float(0), float(1)).mul(inVernal);

    // 3: heather
    const bHeather = clamp(smoothstep(float(195), float(222), d).mul(float(1).sub(smoothstep(float(252), float(278), d))), float(0), float(1));

    // 4: autumnFungi
    const inFungi = step(float(120), d).mul(step(d, float(335)));
    const earlyF = smoothstep(float(130), float(162), d).mul(float(1).sub(smoothstep(float(212), float(235), d))).mul(0.58);
    const autF = smoothstep(float(215), float(250), d).mul(float(1).sub(smoothstep(float(305), float(332), d)));
    const sFungi = clamp(max(earlyF, autF), float(0), float(1)).mul(inFungi);

    // 5: herbaceous
    const emergeH = smoothstep(float(95), float(140), d);
    const diebackH = float(1).sub(smoothstep(float(285), float(325), d));
    const sHerb = clamp(float(0.12).add(min(emergeH, diebackH).mul(0.88)), float(0), float(1));
    const aHerb = clamp(max(smoothstep(float(250), float(290), d), float(1).sub(emergeH)), float(0), float(1));

    const is1 = step(float(0.5), seasonCode);
    const is2 = step(float(1.5), seasonCode);
    const is3 = step(float(2.5), seasonCode);
    const is4 = step(float(3.5), seasonCode);
    const is5 = step(float(4.5), seasonCode);

    const scale = mix(mix(mix(mix(mix(sEver, sDecid, is1), sVernal, is2), float(1), is3), sFungi, is4), sHerb, is5);
    const bloom = mix(mix(mix(mix(mix(bEver, bDecid, is1), bVernal, is2), bHeather, is3), float(1), is4), float(0), is5);
    const autumn = mix(mix(aEver, aDecid, is1.mul(float(1).sub(is2))), aHerb, is5);

    return { scale, bloom, autumn };
  };

  // Partition input instances by archetype.
  const perArch: Record<FloraArchetype, number[]> = {
    cushion: [],
    rosette: [],
    forb: [],
    fungi: [],
    deadwood: [],
    bracket: [],
    epiphyte: [],
  };
  const totalInput = Math.floor(options.instances.length / FLORA_STRIDE);
  for (let i = 0; i < totalInput; i++) {
    const o = i * FLORA_STRIDE;
    const spIdx = Math.round(options.instances[o + 3]);
    const sp = options.species[spIdx];
    if (!sp) continue;
    const dst = perArch[sp.archetype];
    for (let k = 0; k < FLORA_STRIDE; k++) dst.push(options.instances[o + k]);
  }

  const counts: Record<FloraArchetype, number> = {
    cushion: perArch.cushion.length / FLORA_STRIDE,
    rosette: perArch.rosette.length / FLORA_STRIDE,
    forb: perArch.forb.length / FLORA_STRIDE,
    fungi: perArch.fungi.length / FLORA_STRIDE,
    deadwood: perArch.deadwood.length / FLORA_STRIDE,
    bracket: perArch.bracket.length / FLORA_STRIDE,
    epiphyte: perArch.epiphyte.length / FLORA_STRIDE,
  };
  const totalCount = FLORA_ARCHETYPES.reduce((acc, a) => acc + counts[a], 0);

  const buckets: ArchetypeBucket[] = [];

  for (const arch of FLORA_ARCHETYPES) {
    const count = counts[arch];
    if (count === 0) continue;
    const archIdx = archetypeIndex(arch);
    const archPreset = FLORA_WIND_PRESETS[arch];

    const inData = Float32Array.from(perArch[arch]);
    const inAttr = new THREE.StorageBufferAttribute(inData, 4);
    const inStore = storage(inAttr, "vec4", count * 2).toReadOnly();

    const outPosAttr = new THREE.StorageBufferAttribute(count, 4);
    const outMetaAttr = new THREE.StorageBufferAttribute(count, 4);
    const outWindAttr = new THREE.StorageBufferAttribute(count, 4);
    const outPosStore = storage(outPosAttr, "vec4", count);
    const outMetaStore = storage(outMetaAttr, "vec4", count);
    const outWindStore = storage(outWindAttr, "vec4", count);
    const outPosR = storage(outPosAttr, "vec4", count).toReadOnly();
    const outMetaR = storage(outMetaAttr, "vec4", count).toReadOnly();
    const outWindR = storage(outWindAttr, "vec4", count).toReadOnly();

    const baseGeo = makeArchetypeGeometry(arch);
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

        // Conservative frustum check against camera basis & tanHalfFov.
        const zClamped = max(fwd, float(0.5));
        const sideX = abs(dot(delta, uCamRight));
        const sideY = abs(dot(delta, uCamUp));
        const inFront = fwd.greaterThan(boundR.negate());
        const inConeX = sideX.lessThan(zClamped.mul(uFrustum.x).add(boundR.mul(1.6)));
        const inConeY = sideY.lessThan(zClamped.mul(uFrustum.y).add(boundR.mul(1.6)));
        const inFrust = select(uDetail.z.greaterThan(0.5), inFront.and(inConeX).and(inConeY), float(1).greaterThan(0.5));

        const wDirC = normalize(vec2(uWindTime.x, uWindTime.y).add(vec2(1e-4, 0)));
        const shelterC = options.world?.windShelter
          ? clamp(options.world.windShelter(vec2(pos.x, pos.z)), float(0), float(1))
          : float(1);
        const gustCoordC = evalWorldGustPhaseGpu(pos.x, pos.z, wDirC, uWindStep.y);
        const binFC = fract(gustCoordC.div(Math.PI * 2)).mul(FLORA_AMBIENT_SLOTS);
        const binIdx0 = uint(floor(binFC)).mod(uint(FLORA_AMBIENT_SLOTS));
        const ambSlotBase = uint(archIdx * FLORA_AMBIENT_SLOTS);
        const ambBone0 = boneStateR.element(ambSlotBase.add(binIdx0).mul(uint(2)));

        const ownerU = idx.mul(uint(8)).add(uint(archIdx)).add(uint(1));
        const pHash = ownerU.mul(uint(2654435761)).div(uint(65536)).mod(uint(FLORA_PROMOTED_SLOTS));
        const gSlot = uint(FLORA_ARCHETYPES.length * FLORA_AMBIENT_SLOTS).add(pHash);
        const prevBone0 = boneStateR.element(gSlot.mul(uint(2)));
        const prevBone1 = boneStateR.element(gSlot.mul(uint(2)).add(uint(1)));
        const wasOwner = abs(prevBone1.z.sub(float(ownerU))).lessThan(0.5);
        const deltaB = length(vec2(prevBone0.x.sub(ambBone0.x), prevBone0.y.sub(ambBone0.y)));
        const velMagC = length(vec2(prevBone0.z, prevBone0.w));
        const stillRebounding = deltaB.add(velMagC.mul(0.08)).greaterThan(0.015);
        const fCull = evalLocalForcesGpu(pos.x, pos.z);
        const wantPromote =
          archPreset.maxBendScale > 0
            ? fCull.z.greaterThan(0.001).or(wasOwner.and(stillRebounding))
            : float(0).greaterThan(0.5);

        If(
          away.lessThan(maxRange)
            .and(seas.scale.greaterThan(0.05))
            .and(keepRank)
            .and(bigEnough)
            .and(inFrust),
          () => {
            const fade = float(1).sub(smoothstep(maxRange.mul(0.76), maxRange, away));
            const hEff = p1.x.mul(seas.scale).mul(float(0.32).add(fade.mul(0.68)));
            const rEff = p1.y.mul(float(0.45).add(fade.mul(0.55)));
            const slot = atomicAdd(drawStore.element(uint(1)), uint(1));
            outPosStore.element(slot).assign(vec4(pos, p0.w));
            outMetaStore.element(slot).assign(vec4(hEff, rEff, p1.z, seed01));
            If(wantPromote, () => {
              promotedMetaW.element(pHash).assign(vec4(pos.x, pos.z, float(archIdx).add(seed01.mul(0.5)), float(ownerU)));
            });
            const windSlotVal = select(wantPromote, float(gSlot), binFC);
            outWindStore.element(slot).assign(vec4(windSlotVal, float(archIdx), shelterC, select(wantPromote, float(1), float(0))));
          },
        );
      });
    })().compute(count);

    // Build instanced geometry driven by indirect draw arguments (6 vertex buffers total <= 8 WebGPU limit).
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", baseGeo.attributes.position);
    geo.setAttribute("normal", baseGeo.attributes.normal);
    geo.setAttribute("uv", baseGeo.attributes.uv);
    geo.setAttribute("aFloraPart", baseGeo.attributes.aFloraPart);
    geo.setAttribute("aFloraPivot", baseGeo.attributes.aFloraPivot);
    geo.setAttribute("aFloraSkin", baseGeo.attributes.aFloraSkin);
    geo.setIndex(baseGeo.index);
    geo.instanceCount = count;
    geo.setIndirect(drawArgs);

    // ---- Vertex + Fragment TSL Material ----
    const world = options.world;
    const hasCutout = arch === "cushion" || arch === "rosette" || arch === "forb" || arch === "epiphyte";
    const mat = new THREE.MeshBasicNodeMaterial({
      side: THREE.DoubleSide,
      fog: !world?.air,
      alphaToCoverage: hasCutout,
    });

    const aPos = outPosR.element(instanceIndex) as unknown as Vec4;
    const aMeta = outMetaR.element(instanceIndex) as unknown as Vec4;
    const aWind = outWindR.element(instanceIndex) as unknown as Vec4;
    const aPart = attribute("aFloraPart", "vec2") as unknown as Vec2;
    const aPivot = attribute("aFloraPivot", "vec3") as unknown as Vec3;
    const aSkin = attribute("aFloraSkin", "vec4") as unknown as Vec4;
    const spIdx = int(aPos.w.add(0.5));

    const folNode = uFoliage.element(spIdx) as unknown as Vec4;
    const baseNode = uBase.element(spIdx) as unknown as Vec4;
    const accNode = uAccent.element(spIdx) as unknown as Vec4;
    const trNode = uTraits.element(spIdx) as unknown as Vec4;

    const seasV = evalSeasonGpu(trNode.x, uFrustum.w);
    let localP = positionGeometry as unknown as Vec3;
    let localN = attribute("normal", "vec3") as unknown as Vec3;
    const vBaseWorld = vec3(aPos.x, aPos.y, aPos.z);
    const instAway = length(vBaseWorld.sub(uCamPos));
    const lodFold = smoothstep(uLodDist.mul(0.65), uLodDist.mul(1.28), instAway);

    // Low woodland carpet forb posture (`archParam < 0.36`: wood anemone, ramsons, wood sorrel, cloudberry).
    if (arch === "forb") {
      const isFlowerPart = step(float(0.5), aPart.x);
      const isLowCarpet = step(baseNode.w, float(0.36));
      const yMul = mix(float(1), float(0.72), isFlowerPart.mul(isLowCarpet));
      const xzMul = mix(float(1), float(1.28), isFlowerPart.mul(isLowCarpet));
      localP = vec3(localP.x.mul(xzMul), localP.y.mul(yMul), localP.z.mul(xzMul));
    }

    // Shelf thickness differentiation for bracket fungi (`turkeyTail` thin fans vs `tinderConk` thick hooves).
    if (arch === "bracket") {
      const thickMul = mix(float(0.65), float(1.55), clamp(baseNode.w.mul(1.6), float(0), float(1)));
      localP = vec3(localP.x, localP.y.mul(thickMul), localP.z);
    }

    // Distance LOD card tuck for cushion sprigs (`0.5 < partKind < 1.5`) to eliminate far card shimmer.
    if (arch === "cushion") {
      const isSprigV = step(float(0.5), aPart.x).mul(step(aPart.x, float(1.5)));
      const yScale = mix(float(1), mix(float(1), float(0.32), lodFold), isSprigV);
      const xzScale = mix(float(1), mix(float(1), float(0.68), lodFold), isSprigV);
      localP = vec3(localP.x.mul(xzScale), localP.y.mul(yScale), localP.z.mul(xzScale));
    }

    // Species cap profile morphing for fungi (`inkcap` bell, `chanterelle` funnel, `flyAgaric` dome, `boletus` bun).
    if (arch === "fungi") {
      const isCapV = step(float(0.5), aPart.x).mul(step(aPart.x, float(1.5)));
      const radialT = clamp(uv().x, float(0), float(1));
      const capArch = baseNode.w;
      const inkBell = pow(float(1).sub(radialT), float(0.75)).mul(0.18).sub(pow(radialT, float(2)).mul(0.14));
      const chantFunnel = pow(radialT, float(1.55)).mul(0.24).sub(float(1).sub(radialT).mul(0.06));
      const boletBun = sin(radialT.mul(Math.PI * 0.7)).mul(0.09);
      const capLift = select(
        capArch.lessThan(0.26),
        inkBell,
        select(capArch.lessThan(0.35), chantFunnel, select(capArch.greaterThanEqual(0.46), boletBun, float(0))),
      );
      localP = vec3(localP.x, localP.y.add(capLift.mul(isCapV)), localP.z);
      const isChant = step(float(0.26), capArch).mul(step(capArch, float(0.35))).mul(isCapV);
      localN = normalize(vec3(localN.x, clamp(localN.y.add(isChant.mul(0.28)), float(-1), float(1)), localN.z));
    }

    // Collapse excess sub-parts & species-gated 3D flower meshes cleanly in the vertex stage.
    const partActive = step(aPart.y, folNode.w.sub(0.5));
    let activeMul: Float = arch === "rosette" || arch === "fungi" || arch === "bracket" || arch === "epiphyte" ? partActive : float(1);
    if (arch === "cushion") {
      const isFlowerCupV = step(float(1.5), aPart.x);
      const showCup = step(float(0.5), trNode.y).mul(step(float(0.68), accNode.w)).mul(step(float(0.08), seasV.bloom));
      activeMul = select(isFlowerCupV.greaterThan(0.5), showCup, float(1));
    } else if (arch === "forb") {
      const isCupV = step(float(1.5), aPart.x).mul(step(aPart.x, float(2.5)));
      const isBellV = step(float(2.5), aPart.x);
      const isBellSp = step(float(0.4), baseNode.w);
      const flowerGate = select(
        isCupV.greaterThan(0.5),
        float(1).sub(isBellSp).mul(step(float(0.08), seasV.bloom)),
        select(isBellV.greaterThan(0.5), isBellSp.mul(step(float(0.08), seasV.bloom)), float(1)),
      );
      activeMul = partActive.mul(flowerGate);
    }

    // UE 5.9 procedural bone-chain rotational skinning + Strouhal vortex flutter + bell pendulum.
    const yaw = aMeta.z;
    const cy = cos(yaw);
    const sy = sin(yaw);
    if (archPreset.maxBendScale > 0) {
      const baseArchSlot = uint(archIdx * FLORA_AMBIENT_SLOTS);
      const isProm = aWind.w.greaterThan(0.5);
      const binF = aWind.x;
      const b0 = uint(floor(binF)).mod(uint(FLORA_AMBIENT_SLOTS));
      const b1 = b0.add(uint(1)).mod(uint(FLORA_AMBIENT_SLOTS));
      const s0 = select(isProm, uint(aWind.x), baseArchSlot.add(b0));
      const s1 = select(isProm, uint(aWind.x), baseArchSlot.add(b1));
      const alphaW = select(isProm, float(0), fract(binF));
      const st0 = mix(boneStateR.element(s0.mul(uint(2))), boneStateR.element(s1.mul(uint(2))), alphaW);
      const st1 = mix(boneStateR.element(s0.mul(uint(2)).add(uint(1))), boneStateR.element(s1.mul(uint(2)).add(uint(1))), alphaW);

      const stiff = trNode.z;
      const shelterW = select(isProm, float(1), aWind.z);
      const chGain = float(0.84).add(sin(aSkin.x.mul(1.73).add(aMeta.w.mul(6.283185))).mul(0.16));
      const flexGain = float(1).sub(stiff.mul(0.88)).mul(shelterW).mul(chGain);
      const bLocalX = st0.x.mul(cy).add(st0.y.mul(sy)).mul(flexGain);
      const bLocalZ = st0.x.negate().mul(sy).add(st0.y.mul(cy)).mul(flexGain);
      const sWeight = aSkin.y.mul(float(0.45).add(aSkin.y.mul(0.55)));
      const bendStep = vec2(bLocalX.mul(sWeight), bLocalZ.mul(sWeight));

      const arm0 = localP.sub(aPivot);
      const bentArm = rotateByBendVecGpu(arm0, bendStep);
      const bentPosSimple = aPivot.add(bentArm);
      let skinnedPos = bentPosSimple as Vec3;
      let skinnedNorm = rotateByBendVecGpu(localN, bendStep) as Vec3;

      if (arch === "forb" && archPreset.bellPendulumGain > 0) {
        const isBell = aSkin.w.greaterThan(0.25);
        const hingeBent = rotateByBendVecGpu(aPivot, bendStep);
        const velLX = st0.z.mul(cy).add(st0.w.mul(sy)).mul(flexGain);
        const velLZ = st0.z.negate().mul(sy).add(st0.w.mul(cy)).mul(flexGain);
        const bellT = clamp(aSkin.w.sub(0.5).mul(2.0), float(0), float(1));
        const pendAngle = vec2(
          bendStep.x.add(velLX.mul(archPreset.bellPendulumGain * 0.08)).mul(bellT),
          bendStep.y.add(velLZ.mul(archPreset.bellPendulumGain * 0.08)).mul(bellT),
        );
        const bellPos = hingeBent.add(rotateByBendVecGpu(arm0, pendAngle));
        const bellNorm = rotateByBendVecGpu(localN, pendAngle);
        skinnedPos = select(isBell, bellPos, skinnedPos) as Vec3;
        skinnedNorm = select(isBell, bellNorm, skinnedNorm) as Vec3;
      }

      // Strouhal edge vortex flutter modulated per sub-chain phase (`flutterEdge`).
      const flutterPhaseOff = st1.y.add(aSkin.x.mul(2.1)).add(aMeta.w.mul(6.283185));
      const flutterWave = sin(flutterPhaseOff).mul(st1.x).mul(aSkin.z).mul(clamp(aSkin.y.mul(1.5), float(0), float(1))).mul(flexGain);
      localP = skinnedPos.add(skinnedNorm.mul(flutterWave.mul(0.45))).add(vec3(0, flutterWave.mul(0.22), 0));
      localN = normalize(skinnedNorm);
    }

    // Scale to instance radius & height.
    const rad = aMeta.y.mul(activeMul);
    const h = aMeta.x.mul(activeMul);

    const sx = localP.x.mul(rad);
    const syH = localP.y.mul(h);
    const sz = arch === "deadwood" ? localP.z.mul(h) : localP.z.mul(rad);

    // Rotate around Y by instance yaw.
    const rx = sx.mul(cy).sub(sz.mul(sy));
    const rz = sx.mul(sy).add(sz.mul(cy));
    const nrx = localN.x.mul(cy).sub(localN.z.mul(sy));
    const nrz = localN.x.mul(sy).add(localN.z.mul(cy));

    // Align ground-hugging cushions and deadwood gently to terrain normal when provided.
    const instXZ = vec2(aPos.x, aPos.z);
    const upVec =
      world?.height && (arch === "cushion" || arch === "deadwood")
        ? normalize(mix(vec3(0, 1, 0), world.height(instXZ).normal, float(arch === "deadwood" ? 0.92 : 0.65)))
        : vec3(0, 1, 0);
    const tangentX = normalize(cross(upVec, vec3(0, 0, 1)).add(vec3(1e-4, 0, 0)));
    const tangentZ = cross(tangentX, upVec);
    const alignedPos = tangentX.mul(rx).add(upVec.mul(syH)).add(tangentZ.mul(rz));
    const alignedNorm = normalize(tangentX.mul(nrx).add(upVec.mul(localN.y)).add(tangentZ.mul(nrz)));

    const worldPos = vBaseWorld.add(alignedPos);
    mat.positionNode = worldPos;

    // Varying payload to fragment shader.
    const vWorldPos = varying(worldPos, `vFloraWPos_${arch}`) as unknown as Vec3;
    const vWorldNorm = varying(alignedNorm, `vFloraWNorm_${arch}`) as unknown as Vec3;
    const vUv = varying(uv(), `vFloraUv_${arch}`) as unknown as Vec2;
    const vPart = varying(aPart, `vFloraPart_${arch}`) as unknown as Vec2;
    const localGroundH = arch === "epiphyte" || arch === "bracket" ? float(1) : clamp(localP.y, float(0), float(1));
    const vLodGround = varying(vec2(lodFold, localGroundH), `vFloraLod_${arch}`) as unknown as Vec2;
    const vMeta = varying(vec4(aMeta.w, seasV.bloom, seasV.autumn, trNode.y), `vFloraMeta_${arch}`) as unknown as Vec4;
    const vFoliage = varying(vec4(folNode.x, folNode.y, folNode.z, accNode.w), `vFloraFol_${arch}`) as unknown as Vec4;
    const vBase = varying(vec4(baseNode.x, baseNode.y, baseNode.z, trNode.z), `vFloraBase_${arch}`) as unknown as Vec4;
    const vAccent = varying(vec4(accNode.x, accNode.y, accNode.z, baseNode.w), `vFloraAcc_${arch}`) as unknown as Vec4;

    mat.colorNode = Fn(() => {
      const vLodFold = vLodGround.x;
      const vGroundH = vLodGround.y;
      const pKind = vPart.x;
      const seedF = vMeta.x;
      const bloomAmt = vMeta.y;
      const autumnAmt = vMeta.z;
      const isPinnate = vMeta.w;
      const accShare = vFoliage.w;
      const stiffFrag = vBase.w;
      const archParam = vAccent.w;

      const folCol = vec3(vFoliage.x, vFoliage.y, vFoliage.z);
      const baseCol = vec3(vBase.x, vBase.y, vBase.z);
      const accCol = vec3(vAccent.x, vAccent.y, vAccent.z);

      const toLin = (rgb: Vec3) => pow(max(rgb, vec3(0, 0, 0)), vec3(2.2, 2.2, 2.2));
      const scanLum = (rgb: Vec3) => dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      const tintScan = (texLin: Vec3, targetCol: Vec3, weight: Float) => {
        const lumScale = clamp(float(0.55).add(scanLum(texLin).mul(1.85)), float(0.42), float(1.36));
        return mix(texLin, targetCol.mul(lumScale), weight);
      };

      // Per-instance subtle tonal variation (0.86..1.14).
      const tone = float(0.86).add(seedF.mul(0.28));
      const albedo = folCol.mul(tone).toVar();
      const alphaOut = float(1).toVar();
      const nrmShift = vec2(0, 0).toVar();
      const transBoost = float(0.45).toVar();
      const scanActive = uScanOn.greaterThan(0.5);

      if (arch === "cushion") {
        // partKind 0 = woody stems; 1 = botanical foliage cards (`basalLeaf` / `heatherSprig`); 2 = true 3D cupped blossoms (`cistusScrub`).
        const isFlowerCup = pKind.greaterThan(1.5);
        const isSprig = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
        If(isFlowerCup, () => {
          const isStamen = vUv.y.lessThan(0.11);
          const petalHalfW = sin(pow(clamp(vUv.y, float(0.06), float(1)), float(0.58)).mul(2.88).add(0.18));
          const petalDist = abs(vUv.x.sub(0.5)).mul(1.94);
          Discard(isStamen.not().and(petalDist.greaterThan(petalHalfW)));
          const crinkle = float(0.93).add(sin(vUv.x.sub(0.5).mul(28.0)).mul(0.07));
          const throatBlush = mix(accCol.mul(0.76), mix(accCol, vec3(0.98, 0.94, 0.92), float(0.16)), smoothstep(float(0.14), float(0.88), vUv.y));
          const stamenCol = vec3(0.86, 0.64, 0.1).mul(float(0.88).add(sin(vUv.x.mul(32)).mul(0.12)));
          albedo.assign(select(isStamen, stamenCol, throatBlush.mul(crinkle)).mul(clamp(vPart.y, float(0.7), float(1))).mul(tone));
          transBoost.assign(select(isStamen, float(0.15), float(0.86)));
        });
        If(isSprig, () => {
          const isBroadCushion = isPinnate.greaterThan(0.5);
          const cCell = select(isBroadCushion, float(FLORA_ATLAS_CELLS.basalLeaf), float(FLORA_ATLAS_CELLS.heatherSprig));
          const tex = sampleAtlasNode(cCell, vUv);
          const nrmTex = sampleNormalNode(cCell, vUv);
          const interiorAo = mix(float(0.48), float(1.06), clamp(vPart.y, float(0), float(1)));
          const softCut = clamp(tex.a.sub(0.5).div(0.14).add(0.5).mul(float(1).sub(vLodFold.mul(0.26))), float(0), float(1));
          const cutThresh = mix(float(0.32).add(vLodFold.mul(0.5)), float(0.22), uScanOn);
          Discard(tex.a.lessThan(cutThresh));
          alphaOut.assign(select(scanActive, softCut, float(1)));

          const texLin = toLin(tex.rgb);
          const bilberryAutumn = select(isBroadCushion.and(accShare.lessThanEqual(0.68)), autumnAmt, float(0));
          const leafTarget = mix(folCol, accCol, bilberryAutumn.mul(0.58));
          // Heather flowers in spikes along the upper part of its shoots, on the outside of the cushion; the rest
          // of the shoot, and the inner shoots, stay green.
          const spike = smoothstep(float(0.42), float(0.82), vUv.y).mul(smoothstep(float(0.3), float(0.78), clamp(vPart.y, float(0), float(1))));
          const scanBudMask = select(
            isBroadCushion,
            float(0),
            clamp(smoothstep(float(0.3), float(0.72), nrmTex.a).mul(bloomAmt).mul(accShare).mul(spike).mul(1.1), float(0), float(1)),
          );
          const leafScan = mix(baseCol.mul(0.85), tintScan(texLin, leafTarget, float(0.56)), smoothstep(float(0.05), float(0.24), vUv.y));
          const flowerScan = tintScan(texLin, accCol, float(0.7));
          const scCol = mix(leafScan, flowerScan, scanBudMask).mul(interiorAo).mul(tone);

          const shootBase = mix(baseCol, leafTarget.mul(float(0.68).add(tex.r.mul(0.62))), smoothstep(float(0.06), float(0.28), vUv.y));
          const highlighted = shootBase.add(leafTarget.mul(tex.b.mul(0.22)));
          const budBloom = select(isBroadCushion, float(0), clamp(tex.g.mul(bloomAmt).mul(accShare).mul(spike).mul(1.25), float(0), float(1)));
          const prCol = mix(highlighted, accCol.mul(float(0.85).add(tex.b.mul(0.3))), budBloom).mul(interiorAo).mul(tone);

          albedo.assign(select(scanActive, scCol, prCol));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2).mul(uScanOn));
          transBoost.assign(select(scanActive, nrmTex.b, tex.b));
        });
        If(pKind.lessThan(0.5), () => {
          const stemUv = vec2(fract(vUv.x.mul(1.4).add(seedF.mul(0.5))), fract(vUv.y.mul(2.4).add(seedF.mul(0.3))));
          const tex = sampleAtlasNode(float(FLORA_ATLAS_CELLS.barkMossLichen), stemUv);
          const nrmTex = sampleNormalNode(float(FLORA_ATLAS_CELLS.barkMossLichen), stemUv);
          const stemAo = mix(float(0.24), float(0.94), clamp(vPart.y, float(0), float(1)));
          const scWood = tintScan(toLin(tex.rgb), baseCol, float(0.65));
          const prWood = baseCol.mul(float(0.76).add(tex.r.mul(0.48)));
          albedo.assign(select(scanActive, scWood, prWood).mul(stemAo).mul(tone));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.6).mul(uScanOn));
          transBoost.assign(float(0.08));
        });
      } else if (arch === "rosette") {
        // `partKind 0` = scaly brown rhizome crown; `1` = 3D V-cupped arching fronds/blades.
        const isCrown = pKind.lessThan(0.5);
        const isFern = isPinnate.greaterThan(0.5).and(isPinnate.lessThan(1.5));
        const rCell = select(
          isPinnate.greaterThan(1.5),
          float(FLORA_ATLAS_CELLS.basalLeaf),
          select(isPinnate.greaterThan(0.5), float(FLORA_ATLAS_CELLS.pinnateFrond), float(FLORA_ATLAS_CELLS.sedgeBlade)),
        );
        const rUv = select(isFern, vec2(float(0.04).add(vUv.x.mul(0.92)), float(0.03).add(vUv.y.mul(0.93))), vUv);
        const tex = sampleAtlasNode(rCell, rUv);
        const nrmTex = sampleNormalNode(rCell, rUv);

        If(isCrown, () => {
          albedo.assign(baseCol.mul(0.58).mul(float(0.8).add(vUv.y.mul(0.4))).mul(tone));
          transBoost.assign(float(0.05));
        });
        If(isCrown.not(), () => {
          const frondEnv = select(
            isFern,
            smoothstep(float(0.54), float(0.42), abs(vUv.x.sub(0.5)).div(max(float(0.15), sin(clamp(vUv.y, float(0.02), float(0.98)).mul(3.0).add(0.12))))).mul(smoothstep(float(0.01), float(0.05), vUv.y)),
            float(1),
          );
          const effAlpha = tex.a.mul(frondEnv);
          Discard(effAlpha.lessThan(0.24));
          alphaOut.assign(select(scanActive, clamp(effAlpha.sub(0.5).div(0.2).add(0.5), float(0), float(1)), float(1)));

          const texLin = toLin(tex.rgb);
          // Age tint across inner emerging fronds (`vPart.y` 0..4, fresher chartreuse) to outer fronds (rich olive).
          const youngFrond = float(1).sub(smoothstep(float(3.0), float(11.0), vPart.y));
          const ageTint = mix(vec3(0.88, 0.94, 0.84), vec3(1.14, 1.18, 0.86), youngFrond);
          const rachisCoord = abs(vUv.x.sub(0.5)).div(max(float(0.25), float(1).sub(vUv.y.mul(0.55))));
          const rachis = smoothstep(float(0.055), float(0.015), rachisCoord).mul(step(float(0.5), isPinnate));
          const rachisCol = mix(baseCol.mul(1.25), folCol.mul(1.12), vUv.y);
          const agedFol = folCol.mul(ageTint);
          const seasonalFol = mix(agedFol, accCol, autumnAmt.mul(accShare));
          const bladeScanRaw = mix(baseCol.mul(0.88), tintScan(texLin, seasonalFol, float(0.72)), smoothstep(float(0.04), float(0.24), vUv.y));
          const bladeScan = mix(bladeScanRaw, rachisCol, rachis.mul(0.28));
          const isCotton = isPinnate.lessThan(0.5).and(accShare.greaterThan(0.85));
          const cottonBoost = select(isCotton, smoothstep(float(0.76), float(0.95), vUv.y).mul(0.55), float(0));
          const plumeMask = select(
            isPinnate.greaterThan(0.5),
            float(0),
            clamp(max(nrmTex.a.mul(bloomAmt).mul(accShare), cottonBoost), float(0), float(1)),
          );
          const plumeCol = select(isCotton, accCol.mul(1.05), tintScan(texLin, accCol, float(0.72)));
          const scCol = mix(bladeScan, plumeCol, clamp(plumeMask, float(0), float(1))).mul(tone);

          const frondBase = mix(baseCol, agedFol, smoothstep(float(0.05), float(0.42), vUv.y));
          const summerAutumn = mix(frondBase, accCol, autumnAmt.mul(accShare));
          const pinnateMod = summerAutumn.mul(float(0.78).add(tex.r.mul(0.42))).mul(float(1).sub(tex.g.mul(0.18)));
          const tipGlow = mix(mix(pinnateMod, rachisCol, rachis.mul(0.28)), accCol.mul(1.08), tex.b.mul(accShare).mul(select(isPinnate.greaterThan(0.5), float(0.12), bloomAmt.mul(0.95))));
          const prCol = tipGlow.mul(tone);

          albedo.assign(select(scanActive, scCol, prCol));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2).mul(uScanOn));
          transBoost.assign(select(scanActive, nrmTex.b, tex.b));
        });
      } else if (arch === "forb") {
        // partKind 0 = basal leaf, 1 = stalk, 2 = true 3D cupped 5-petal blossom, 3 = true 3D hanging tubular bell.
        const isLeaf = pKind.lessThan(0.5);
        const isStalk = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
        const isCupFlower = pKind.greaterThan(1.5).and(pKind.lessThan(2.5));
        const isBellFlower = pKind.greaterThan(2.5);

        If(isLeaf, () => {
          const tex = sampleAtlasNode(float(FLORA_ATLAS_CELLS.basalLeaf), vUv);
          const nrmTex = sampleNormalNode(float(FLORA_ATLAS_CELLS.basalLeaf), vUv);
          const texLin = toLin(tex.rgb);
          Discard(tex.a.lessThan(0.2));
          alphaOut.assign(select(scanActive, clamp(tex.a.sub(0.5).div(0.14).add(0.5), float(0), float(1)), float(1)));
          const scLeaf = mix(baseCol.mul(0.9), tintScan(texLin, folCol, float(0.55)), smoothstep(float(0.05), float(0.32), vUv.y)).mul(tone);
          const leafShade = mix(baseCol, folCol.mul(float(0.72).add(tex.r.mul(0.5))), smoothstep(float(0.05), float(0.45), vUv.y));
          const prLeaf = mix(leafShade, leafShade.mul(1.26), tex.b.mul(0.45)).mul(tone);
          albedo.assign(select(scanActive, scLeaf, prLeaf));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2).mul(uScanOn));
          transBoost.assign(select(scanActive, nrmTex.b, tex.b));
        });
        If(isStalk, () => {
          albedo.assign(mix(baseCol, folCol.mul(0.85), vUv.y).mul(tone));
          transBoost.assign(float(0.2));
        });
        If(isCupFlower, () => {
          Discard(bloomAmt.lessThan(0.08));
          const isStamen = vUv.y.lessThan(0.11);
          const petalHalfW = sin(pow(clamp(vUv.y, float(0.06), float(1)), float(0.58)).mul(2.88).add(0.18));
          const petalDist = abs(vUv.x.sub(0.5)).mul(1.94);
          Discard(isStamen.not().and(petalDist.greaterThan(petalHalfW)));
          const crinkle = float(0.94).add(sin(vUv.x.sub(0.5).mul(26.0)).mul(0.06));
          const throatBlush = mix(accCol.mul(0.78), accCol, smoothstep(float(0.12), float(0.82), vUv.y));
          const stamenCol = vec3(0.88, 0.68, 0.12);
          albedo.assign(select(isStamen, stamenCol, throatBlush.mul(crinkle)).mul(tone));
          transBoost.assign(select(isStamen, float(0.15), float(0.85)));
        });
        If(isBellFlower, () => {
          Discard(bloomAmt.lessThan(0.08));
          const bellTube = mix(accCol.mul(0.68), accCol.mul(1.08), smoothstep(float(0.2), float(0.95), vUv.y));
          const isFoxglove = accShare.greaterThan(0.92);
          const spDot = smoothstep(float(0.26), float(0.12), length(fract(vec2(vUv.x.mul(12), vUv.y.mul(8))).sub(0.5)))
            .mul(smoothstep(float(0.45), float(0.82), vUv.y))
            .mul(select(isFoxglove, float(0.55), float(0)));
          const lip = smoothstep(float(0.82), float(1.0), vUv.y).mul(0.15);
          albedo.assign(mix(bellTube.add(vec3(lip).mul(accCol)), vec3(0.22, 0.04, 0.08), spDot).mul(tone));
          transBoost.assign(float(0.75));
        });
      } else if (arch === "fungi") {
        // partKind 0 = curved stipe, 1 = pileus cap, 2 = concave radial gill/pore underside.
        const isCap = pKind.greaterThan(0.5).and(pKind.lessThan(1.5));
        const isGill = pKind.greaterThan(1.5);
        const theta = vUv.y.add(seedF).mul(Math.PI * 2);
        const capScanUv = vec2(float(0.5).add(cos(theta).mul(vUv.x).mul(0.44)), float(0.24).add(sin(theta).mul(vUv.x).mul(0.2)));
        const gillScanUv = vec2(float(0.5).add(cos(theta).mul(vUv.x).mul(0.44)), float(0.75).add(sin(theta).mul(vUv.x).mul(0.2)));
        const stipeScanUv = vec2(fract(vUv.x.mul(1.5)), float(0.62).add(vUv.y.mul(0.3)));
        const fUv = select(scanActive, select(isCap, capScanUv, select(isGill, gillScanUv, stipeScanUv)), vUv);
        const tex = sampleAtlasNode(float(FLORA_ATLAS_CELLS.fungiCapGill), fUv);
        const nrmTex = sampleNormalNode(float(FLORA_ATLAS_CELLS.fungiCapGill), fUv);
        const texLin = toLin(tex.rgb);

        If(isCap, () => {
          const hasWarts = step(float(0.55), accShare);
          const inkMargin = smoothstep(float(0.52), float(0.98), vUv.x).mul(step(archParam, float(0.26))).mul(0.65);

          const scCuticle = tintScan(texLin, folCol, float(0.9)).mul(tone);
          const scMargined = mix(scCuticle, accCol.mul(tone), inkMargin);
          const scCap = mix(scMargined, accCol, nrmTex.a.mul(hasWarts));

          const prCuticle = folCol.mul(float(0.76).add(tex.b.mul(0.38))).mul(tone);
          const prMargined = mix(prCuticle, accCol.mul(tone), inkMargin);
          const prCap = mix(prMargined, accCol, tex.g.mul(hasWarts));

          albedo.assign(select(scanActive, scCap, prCap));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
          transBoost.assign(select(scanActive, nrmTex.b.mul(0.75), float(0.3)));
        });
        If(isGill, () => {
          const isPore = step(float(0.46), archParam);
          const gillAo = float(0.42).add(smoothstep(float(0.15), float(0.92), vUv.x).mul(0.54));
          const radStriate = float(0.86).add(sin(vUv.y.mul(Math.PI * 2 * 28)).mul(0.14));
          const gillMod = select(isPore.greaterThan(0.5), float(0.76).add(tex.b.mul(0.24)), radStriate.mul(0.78).add(tex.r.mul(0.22)));
          const scGill = tintScan(texLin, baseCol, float(0.66)).mul(gillAo).mul(gillMod).mul(tone);
          const prGill = mix(baseCol.mul(0.42), baseCol.mul(1.04), gillMod).mul(gillAo).mul(tone);
          albedo.assign(select(scanActive, scGill, prGill));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2.5).mul(uScanOn));
          transBoost.assign(float(0.25));
        });
        If(pKind.lessThan(0.5), () => {
          const skirt = smoothstep(float(0.08), float(0.015), abs(vUv.y.sub(0.68))).mul(step(float(0.55), accShare)).mul(0.18);
          const capShadow = float(0.48).add(smoothstep(float(0.98), float(0.68), vUv.y).mul(0.52));
          const soilCollar = smoothstep(float(0.0), float(0.26), vUv.y);
          const fiber = float(0.92).add(sin(vUv.x.mul(Math.PI * 2 * 14)).mul(0.08));
          const humusTone = mix(vec3(0.08, 0.055, 0.032), baseCol, soilCollar);
          const scStipe = tintScan(texLin, humusTone, float(0.78)).add(skirt).mul(capShadow).mul(fiber);
          const prStipe = humusTone.mul(mix(float(0.74), float(1.04), vUv.y).add(skirt)).mul(capShadow).mul(fiber);
          albedo.assign(select(scanActive, scStipe, prStipe).mul(tone));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.5).mul(uScanOn));
          transBoost.assign(float(0.18));
        });
      } else if (arch === "bracket") {
        const bUv = vec2(vUv.x, fract(vUv.y.add(seedF.mul(0.37))));
        const tex = sampleAtlasNode(float(FLORA_ATLAS_CELLS.barkMossLichen), bUv);
        const nrmTex = sampleNormalNode(float(FLORA_ATLAS_CELLS.barkMossLichen), bUv);
        const texLin = toLin(tex.rgb);
        const isTop = pKind.greaterThan(0.5);
        If(isTop, () => {
          const rim = smoothstep(float(0.74), float(0.98), vUv.x).mul(accShare);
          const algaeMask = smoothstep(float(0.26), float(0.02), vUv.x).mul(select(scanActive, nrmTex.a, tex.g)).mul(0.65);
          const ringWeight = smoothstep(float(0.45), float(0.32), archParam).mul(0.65).add(0.25);
          const zoneRing = sin(vUv.x.mul(34)).mul(0.5).add(0.5);
          const zoneTint = mix(folCol.mul(0.68), mix(folCol.mul(1.22), accCol, float(0.45)), zoneRing);

          const scBands = mix(tintScan(texLin, folCol, float(0.64)), tintScan(texLin, zoneTint, float(0.62)), ringWeight);
          const scAlgae = mix(scBands, vec3(0.22, 0.36, 0.14), algaeMask);
          const scTop = mix(scAlgae, accCol, rim).mul(tone);

          const prCrust = mix(mix(folCol.mul(0.68), folCol.mul(1.18), tex.b), zoneTint, ringWeight.mul(0.5));
          const prAlgae = mix(prCrust, vec3(0.24, 0.38, 0.16), algaeMask);
          const prTop = mix(prAlgae, accCol, rim).mul(tone);

          albedo.assign(select(scanActive, scTop, prTop));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
          transBoost.assign(float(0.12));
        });
        If(isTop.not(), () => {
          const scBot = tintScan(texLin, baseCol, float(0.78)).mul(tone);
          const prBot = baseCol.mul(float(0.86).add(tex.g.mul(0.22))).mul(tone);
          albedo.assign(select(scanActive, scBot, prBot));
          transBoost.assign(float(0.1));
        });
      } else if (arch === "epiphyte") {
        // `archParam < 0.5`: climbing ivy leaves (`basalLeaf`); `archParam >= 0.5`: hanging *Usnea* (`sedgeBlade` strands when scanned).
        const isIvy = archParam.lessThan(0.5);
        const scanCell = select(isIvy, float(FLORA_ATLAS_CELLS.basalLeaf), float(FLORA_ATLAS_CELLS.sedgeBlade));
        const procCell = select(isIvy, float(FLORA_ATLAS_CELLS.basalLeaf), float(FLORA_ATLAS_CELLS.barkMossLichen));
        const eCell = select(scanActive, scanCell, procCell);
        const scanUv = select(isIvy, vUv, vec2(fract(vUv.x.add(seedF.mul(0.5))), float(1).sub(vUv.y)));
        const procUv = select(isIvy, vUv, vec2(fract(vUv.x.add(seedF.mul(0.5))), vUv.y));
        const eUv = select(scanActive, scanUv, procUv);
        const tex = sampleAtlasNode(eCell, eUv);
        const nrmTex = sampleNormalNode(eCell, eUv);
        const texLin = toLin(tex.rgb);

        If(isIvy, () => {
          const isLeaf = pKind.greaterThan(0.5);
          If(isLeaf, () => {
            Discard(tex.a.lessThan(0.22));
            alphaOut.assign(select(scanActive, clamp(tex.a.sub(0.5).div(0.14).add(0.5), float(0), float(1)), float(1)));
            const scLeaf = mix(tintScan(texLin, folCol, float(0.6)), accCol, nrmTex.a.mul(accShare).mul(0.5));
            const glossy = mix(folCol.mul(float(0.75).add(tex.r.mul(0.45))), accCol, tex.b.mul(accShare));
            const prLeaf = mix(baseCol, glossy, smoothstep(float(0.06), float(0.32), vUv.y));
            albedo.assign(select(scanActive, scLeaf, prLeaf).mul(tone));
            nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2).mul(uScanOn));
            transBoost.assign(select(scanActive, nrmTex.b, tex.b));
          });
          If(isLeaf.not(), () => {
            albedo.assign(baseCol.mul(float(0.78).add(tex.r.mul(0.35))).mul(tone));
            transBoost.assign(float(0.08));
          });
        });
        If(isIvy.not(), () => {
          Discard(tex.a.lessThan(0.24).and(pKind.greaterThan(0.5)));
          alphaOut.assign(select(scanActive.and(pKind.greaterThan(0.5)), clamp(tex.a.sub(0.5).div(0.14).add(0.5), float(0), float(1)), float(1)));
          const tip = smoothstep(float(0.72), float(0.06), vUv.y).mul(accShare);
          const scUsnea = mix(tintScan(texLin, baseCol, float(0.65)), tintScan(texLin, folCol, float(0.7)), smoothstep(float(0.96), float(0.45), vUv.y));
          const prUsnea = mix(baseCol, folCol, smoothstep(float(0.96), float(0.45), vUv.y));
          const thallus = select(scanActive, mix(scUsnea, accCol, tip), mix(prUsnea, accCol, tip).mul(float(0.82).add(tex.g.mul(0.32))));
          albedo.assign(thallus.mul(tone));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(1.8).mul(uScanOn));
          transBoost.assign(select(scanActive, nrmTex.b, float(0.6)));
        });
      } else {
        // deadwood: furrowed bark (`barkMossLichen`), velvet bryophyte moss saddle (`nrmTex.a`), heartwood growth rings (`partKind > 1.5`).
        const dUv = select(pKind.greaterThan(1.5), vUv, vec2(fract(vUv.x.mul(3.2).add(seedF.mul(0.4))), fract(vUv.y.mul(2.0))));
        const tex = sampleAtlasNode(float(FLORA_ATLAS_CELLS.barkMossLichen), dUv);
        const nrmTex = sampleNormalNode(float(FLORA_ATLAS_CELLS.barkMossLichen), dUv);
        const texLin = toLin(tex.rgb);

        If(pKind.greaterThan(1.5), () => {
          const rRing = length(vUv.sub(0.5)).mul(2);
          const rings = sin(rRing.mul(36)).mul(0.14).add(0.86);
          const rotHollow = mix(float(0.22), float(1.0), smoothstep(float(0.18), float(0.72), rRing));
          const scHeart = mix(baseCol.mul(1.25), folCol.mul(1.15), smoothstep(float(0.45), float(0.98), rRing)).mul(float(0.85).add(scanLum(texLin).mul(0.6))).mul(rings).mul(rotHollow).mul(tone);
          const prHeart = mix(baseCol.mul(1.25), folCol.mul(1.15), smoothstep(float(0.45), float(0.98), rRing)).mul(rings).mul(rotHollow).mul(tone);
          albedo.assign(select(scanActive, scHeart, prHeart));
          transBoost.assign(float(0.05));
        });
        If(pKind.lessThanEqual(1.5), () => {
          const humusBelly = smoothstep(float(-0.25), float(0.28), vWorldNorm.y);
          const bark = mix(baseCol.mul(1.15), folCol.mul(1.22), smoothstep(float(0.08), float(0.82), vWorldNorm.y)).mul(float(0.76).add(tex.r.mul(0.62))).mul(mix(float(0.52), float(1.0), humusBelly));
          const mossUp = smoothstep(float(0.16), float(0.68), vWorldNorm.y);
          const scBark = tintScan(texLin, mix(baseCol.mul(1.05), folCol.mul(1.08), smoothstep(float(0.1), float(0.8), vWorldNorm.y)), float(0.55)).mul(mix(float(0.52), float(1.0), humusBelly));
          const scMossMask = clamp(mossUp.mul(nrmTex.a.mul(0.85).add(0.28)).mul(accShare), float(0), float(0.92));
          const scDead = mix(scBark, tintScan(texLin, accCol, float(0.62)), scMossMask).mul(tone);
          const prDead = mix(bark, accCol.mul(float(0.88).add(tex.g.mul(0.36))).mul(tone), clamp(mossUp.mul(tex.g).mul(accShare), float(0), float(0.92)));
          albedo.assign(select(scanActive, scDead, prDead));
          nrmShift.assign(vec2(nrmTex.x, nrmTex.y).sub(0.5).mul(2.4).mul(uScanOn));
          transBoost.assign(float(0.06));
        });
      }

      // Snow dusting on upward-facing cushions, mossy nurse logs, and shelf brackets.
      if (arch === "cushion" || arch === "deadwood" || arch === "bracket") {
        const upSnow = smoothstep(float(0.32), float(0.8), vWorldNorm.y).mul(clamp(uWetSnow.y, float(0), float(1)));
        albedo.assign(mix(albedo, vec3(0.86, 0.9, 0.96), clamp(upSnow.mul(0.88), float(0), float(0.9))));
      }

      // Direct + sky + canopy-bounce + scan-perturbed normal relief + substrate contact AO + low-sun backlit rim translucency.
      const baseN = normalize(vWorldNorm);
      const tanX = normalize(cross(vec3(0, 1, 0), baseN).add(vec3(1e-4, 0, 1e-4)));
      const tanY = normalize(cross(baseN, tanX));
      const n = normalize(baseN.add(tanX.mul(nrmShift.x).mul(0.35)).add(tanY.mul(nrmShift.y).mul(0.35)));
      const xz = vec2(vWorldPos.x, vWorldPos.z);
      const ndl = max(dot(n, uSun), float(0));
      const viewDir = normalize(uCamPos.sub(vWorldPos));
      const halfVec = normalize(uSun.add(viewDir));
      const wet = clamp(uWetSnow.x, float(0), float(1));
      const lowSun = smoothstep(float(0.54), float(0.06), uSun.y);
      const backLit = pow(max(dot(viewDir, uSun.negate()), float(0)), float(2.6))
        .mul(float(1).sub(stiffFrag))
        .mul(float(0.24).add(transBoost.mul(0.26)));
      const rimTrans = pow(clamp(float(1).sub(abs(dot(n, viewDir))), float(0), float(1)), float(2.4))
        .mul(float(1).sub(stiffFrag))
        .mul(float(0.1).add(lowSun.mul(0.38)));

      // Substrate contact AO & damp humus/soil-splash darkening on lower terrestrial stems and frond bases.
      const isGroundArch = arch !== "epiphyte" && arch !== "bracket";
      const contactAo = isGroundArch ? mix(float(0.38), float(1.0), smoothstep(float(0.0), float(0.26), vGroundH)) : float(1);
      const humusSplatter = isGroundArch
        ? smoothstep(float(0.18), float(0.0), vGroundH).mul(float(0.42).add(wet.mul(0.26))).mul(float(1).sub(clamp(uWetSnow.y, float(0), float(1))))
        : float(0);
      const groundedAlb = mix(albedo, vec3(0.052, 0.036, 0.024), humusSplatter);

      const sunLeft = world?.sun ? world.sun(xz) : float(1);
      const skyVis = world?.sky ? world.sky(xz) : float(1);
      const canopyTint = world?.tint ? world.tint(xz) : vec3(1, 1, 1);

      const sunWeight = clamp(ndl.mul(0.82).add(0.12).mul(sunLeft), float(0), float(1));
      const skyFill = uShadeTint.mul(float(0.65).add(max(n.y, float(0)).mul(0.35))).mul(skyVis);
      const lighting = mix(skyFill, uSunTint, sunWeight).mul(contactAo);
      const sss = groundedAlb
        .mul(vec3(1.24, 1.38, 0.48))
        .mul(uSunTint)
        .mul(backLit.mul(float(1).add(lowSun.mul(0.55))).add(rimTrans))
        .mul(sunLeft)
        .mul(float(1).sub(clamp(uWetSnow.y, float(0), float(1))));
      const cuticle = pow(max(dot(n, halfVec), float(0)), float(28)).mul(float(0.06).add(wet.mul(0.24))).mul(sunLeft);
      const wetMul = float(1).sub(wet.mul(0.2));
      let lit = groundedAlb.mul(canopyTint).mul(lighting).mul(wetMul).add(sss.mul(0.88)).add(uSunTint.mul(cuticle)) as Vec3;

      if (world?.air) lit = world.air(lit, vWorldPos);
      return vec4(lit, alphaOut);
    })() as unknown as Vec4;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `flora-${arch}`;
    mesh.frustumCulled = false;
    group.add(mesh);

    buckets.push({
      archetype: arch,
      count,
      mesh,
      geo,
      mat,
      resetPass,
      cullPass,
      attrs: [inAttr, outPosAttr, outMetaAttr, outWindAttr, drawArgs],
    });
  }

  const cullView = cameraCullView(new THREE.PerspectiveCamera(), 0);
  const sizeVec = new THREE.Vector2();
  let lastTimeS = Number.NaN;
  let gustPhase = 0;
  let forceCount = 0;

  return {
    object: group,
    environment,
    detail,
    show,
    counts,
    totalCount,
    ready,
    setForces(forces) {
      forceCount = packWindForces(forces, forceData);
      for (let i = 0; i < MAX_WIND_FORCES * 2; i++) {
        forceRows[i].set(forceData[i * 4], forceData[i * 4 + 1], forceData[i * 4 + 2], forceData[i * 4 + 3]);
      }
      uWindStep.value.w = forceCount;
    },
    update(renderer, camera, timeS) {
      Object.assign(detail, resolveFloraDetail(detail));
      uDetail.value.set(detail.rangeScale, detail.densityScale, detail.frustumCull ? 1 : 0, detail.minScreenPx);
      uLodDist.value = detail.lodDistance;

      const view = cameraCullView(camera, renderer.getDrawingBufferSize(sizeVec).y, cullView);
      uCamPos.value.copy(view.position);
      uCamFwd.value.copy(view.forward);
      uCamRight.value.copy(view.right);
      uCamUp.value.copy(view.up);
      uFrustum.value.set(view.tanHalfX, view.tanHalfY, view.pxPerMetreAt1m, environment.day);

      const dt = Number.isFinite(lastTimeS) ? Math.max(0, Math.min(0.05, timeS - lastTimeS)) : 0;
      lastTimeS = timeS;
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

      const passes: ComputePass[] = [promotedResetPass];
      for (const b of buckets) {
        b.mesh.visible = show[b.archetype];
        if (b.mesh.visible) passes.push(b.resetPass, b.cullPass);
      }
      passes.push(windStepPass);
      if (passes.length > 0) renderer.compute(passes);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (placeholdersOwned) {
        floraAtlasTex.dispose();
        floraNormalPlaceholder.dispose();
        placeholdersOwned = false;
      }
      scanLease?.release();
      scanLease = null;
      promotedResetPass.dispose();
      windStepPass.dispose();
      boneStateAttr.dispose();
      promotedMetaAttr.dispose();
      for (const b of buckets) {
        b.resetPass.dispose();
        b.cullPass.dispose();
        b.geo.dispose();
        b.mat.dispose();
        for (const a of b.attrs) a.dispose();
      }
    },
  };
}
