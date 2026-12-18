// Step 5 (Near-Field Detail): Amortized Near-Camera Micro-Litter & Bryophyte Fuzz
// reusing procedural `litter.ts` geometries (twigs, bark slabs, pebbles, broken snags,
// 3D moss tuft clusters) and shared `.avif` scan arrays inside the inner 72 m bubble.

import {
  Discard,
  Fn,
  abs,
  add,
  attribute,
  cameraPosition,
  clamp,
  dot,
  float,
  fwidth,
  int,
  max,
  mix,
  mul,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import {
  ALL_ROCK_SPECIES,
  MOSS_SCAN_LAYER,
  ROCK_STRIDE,
  acquireRockScanArrays,
  createRockCollider,
  makePlaceholderRockArrays,
} from "webgpu-rocks";
import { TREE_STRIDE } from "webgpu-trees";
import { OAK_MOSS_BARK_LAYER, acquireBiomeFloorScans, makePlaceholderBiomeFloorScans } from "../floor-scans.ts";
import { makeSharedNoiseTexture } from "../ground.ts";
import {
  makeBarkSlabGeometry,
  makeBranchedStickGeometry,
  makeMossTuftClusterGeometry,
  makePebbleGeometry,
} from "../litter.ts";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { type WorldEnvSampler } from "./standSolver.ts";
import { type EndlessVsmShadows } from "./vsmWorldShadows.ts";

export interface EndlessMicroDetailCounts {
  readonly twigs: number;
  readonly chips: number;
  readonly epiphytes: number;
  readonly barkSlabs: number;
  readonly pebbles: number;
  readonly snags: number;
  readonly mossTufts: number;
}

export interface EndlessMicroDetail {
  readonly group: THREE.Group;
  readonly counts: EndlessMicroDetailCounts;
  readonly ready: Promise<boolean>;
  update(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    sampler: WorldEnvSampler,
    treesPacked: Float32Array,
    treeCount: number,
    rocksPacked: Float32Array,
    rockCount: number,
    env: {
      sunDir: readonly [number, number, number];
      sunTint: readonly [number, number, number];
      shadeTint: readonly [number, number, number];
      aridity: number;
      moss: number;
      lithWarmth?: number;
      lithLum?: number;
    },
    force?: boolean,
  ): void;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

const MAX_TWIGS = 480;
const MAX_BARK_SLABS = 420;
const MAX_PEBBLES = 560;
const MAX_SNAGS = 48;
const MAX_MOSS_TUFTS = 640;
const RADIUS_M = 72;
const REBUILD_MOVE_M = 20;

function hashU32(a: number, b: number): number {
  let x = ((a * 73856093) ^ (b * 19349663)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

export function createEndlessMicroDetail(opts: {
  noiseTex?: THREE.Texture;
  vsmShadows?: EndlessVsmShadows;
  scans?: boolean;
} = {}): EndlessMicroDetail {
  const ownedNoise = !opts.noiseTex;
  const noiseTex = opts.noiseTex ?? makeSharedNoiseTexture(128);
  const scansEnabled = opts.scans !== false;

  const uSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.1, 1.0, 0.9));
  const uShadeTint = uniform(new THREE.Vector3(0.45, 0.55, 0.75));
  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uAridity = uniform(0.2);
  const uLithWarmth = uniform(0.25);
  const uLithLum = uniform(0.35);

  const rockPlaceholders = makePlaceholderRockArrays();
  const floorPlaceholders = makePlaceholderBiomeFloorScans();
  const uRockScanOn = uniform(0);
  const uFloorScanOn = uniform(0);
  let activeRockAlbedo: THREE.DataArrayTexture = rockPlaceholders.albedo;
  let activeRockNormal: THREE.DataArrayTexture = rockPlaceholders.normal;
  let activeFloorAlbedo: THREE.DataArrayTexture = floorPlaceholders.albedo;
  let activeFloorNormal: THREE.DataArrayTexture = floorPlaceholders.normal;
  const rockScanNodes: Array<{ node: ReturnType<typeof texture>; isNormal: boolean }> = [];
  const floorScanNodes: Array<{ node: ReturnType<typeof texture>; isNormal: boolean }> = [];

  let disposed = false;
  let rockPlaceholdersOwned = true;
  let floorPlaceholdersOwned = true;
  let rockScanLease: { release(): void } | null = null;
  let floorScanLease: { release(): void } | null = null;

  const sampleRockScan = (isNormal: boolean, uvNode: THREE.Node<"vec2">, layer: THREE.Node<"int">) => {
    const n = texture(isNormal ? activeRockNormal : activeRockAlbedo, uvNode);
    rockScanNodes.push({ node: n, isNormal });
    return n.depth(layer);
  };
  const sampleFloorScan = (isNormal: boolean, uvNode: THREE.Node<"vec2">, layer: THREE.Node<"int">) => {
    const n = texture(isNormal ? activeFloorNormal : activeFloorAlbedo, uvNode);
    floorScanNodes.push({ node: n, isNormal });
    return n.depth(layer);
  };

  const rockReady = !scansEnabled
    ? Promise.resolve(false)
    : acquireRockScanArrays().then((lease) => {
        if (!lease) return false;
        if (disposed) {
          lease.release();
          return false;
        }
        rockScanLease = lease;
        activeRockAlbedo = lease.arrays.albedo;
        activeRockNormal = lease.arrays.normal;
        for (const s of rockScanNodes) s.node.value = s.isNormal ? activeRockNormal : activeRockAlbedo;
        uRockScanOn.value = 1;
        rockPlaceholders.albedo.dispose();
        rockPlaceholders.normal.dispose();
        rockPlaceholdersOwned = false;
        return true;
      });

  const floorReady = !scansEnabled
    ? Promise.resolve(false)
    : acquireBiomeFloorScans().then((lease) => {
        if (!lease) return false;
        if (disposed) {
          lease.release();
          return false;
        }
        floorScanLease = lease;
        activeFloorAlbedo = lease.arrays.albedo;
        activeFloorNormal = lease.arrays.normal;
        for (const s of floorScanNodes) s.node.value = s.isNormal ? activeFloorNormal : activeFloorAlbedo;
        uFloorScanOn.value = 1;
        floorPlaceholders.albedo.dispose();
        floorPlaceholders.normal.dispose();
        floorPlaceholdersOwned = false;
        return true;
      });

  const ready = Promise.all([rockReady, floorReady]).then(([r, f]) => Boolean(r || f));

  // 1. Weathered bark & wood material (`oak_moss_bark` scan + grain noise + VSM shadows)
  const woodMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  woodMat.colorNode = Fn(() => {
    const wx = add(positionWorld.x, uOrigin.x);
    const wz = add(positionWorld.z, uOrigin.y);
    const vUv = uv();
    const nGrain = texture(noiseTex, add(vec2(mul(vUv.x, float(1.8)), mul(vUv.y, float(0.55))), mul(vec2(wx, wz), float(0.08)))).level(float(0));
    const procWood = mix(vec3(0.095, 0.062, 0.038), vec3(0.185, 0.125, 0.075), nGrain.r);
    const barkScan = pow(max(sampleFloorScan(false, vUv, int(OAK_MOSS_BARK_LAYER)).rgb, vec3(0.012)), vec3(2.2))
      .mul(vec3(0.84, 0.56, 0.36))
      .add(vec3(0.008, 0.004, 0.002));
    const alb = mix(procWood, barkScan, uFloorScanOn);

    const nrm = normalize(normalWorld);
    const nDot = max(dot(nrm, uSunDir), float(0));
    const vsm = opts.vsmShadows
      ? opts.vsmShadows.sampleVsmAt(add(positionWorld, vec3(float(0), float(0.08), float(0))), float(0.0020))
      : vec2(float(1), float(0));
    const sunVis = mix(float(1), vsm.x, vsm.y);
    const upSky = clamp(add(mul(nrm.y, float(0.5)), float(0.5)), float(0), float(1));
    const safeSun = clamp(uSunTint, vec3(0.3), vec3(1.3));
    const lightCol = add(mul(uShadeTint, mul(mix(float(0.38), float(0.82), upSky), float(0.65))), mul(safeSun, mul(nDot, mul(sunVis, float(0.95)))));
    return mul(alb, lightCol);
  })();

  // 2. Embedded province lithology pebble material (`webgpu-rocks` scan grain + lithology palette + VSM)
  const pebbleMat = new THREE.MeshBasicNodeMaterial();
  pebbleMat.colorNode = Fn(() => {
    const wx = add(positionWorld.x, uOrigin.x);
    const wz = add(positionWorld.z, uOrigin.y);
    const grit = texture(noiseTex, mul(vec2(wx, wz), float(1.8))).level(float(0)).r;
    const coolGranite = vec3(0.24, 0.23, 0.22);
    const chalkyKarst = vec3(0.62, 0.58, 0.48);
    const redSand = vec3(0.64, 0.22, 0.08);
    let stoneTarget = mix(vec3(0.14, 0.14, 0.15), coolGranite, smoothstep(float(0.15), float(0.45), uLithLum));
    stoneTarget = mix(stoneTarget, chalkyKarst, smoothstep(float(0.58), float(0.86), uLithLum));
    stoneTarget = mix(stoneTarget, redSand, smoothstep(float(0.55), float(0.90), uLithWarmth));

    const scanStone = pow(max(sampleRockScan(false, mul(vec2(wx, wz), float(1.1)), int(0)).rgb, vec3(0.01)), vec3(2.2));
    const grainMod = mix(add(float(0.75), mul(grit, float(0.45))), clamp(add(float(0.55), mul(dot(scanStone, vec3(0.2126, 0.7152, 0.0722)), float(1.3))), float(0.5), float(1.35)), uRockScanOn);
    const dryDesat = mix(float(0.92), float(1.06), smoothstep(float(0.3), float(0.8), uAridity));
    const alb = mul(stoneTarget, mul(grainMod, dryDesat));

    const nrm = normalize(normalWorld);
    const nDot = max(dot(nrm, uSunDir), float(0));
    const vsm = opts.vsmShadows
      ? opts.vsmShadows.sampleVsmAt(add(positionWorld, vec3(float(0), float(0.08), float(0))), float(0.0020))
      : vec2(float(1), float(0));
    const sunVis = mix(float(1), vsm.x, vsm.y);
    const upSky = clamp(add(mul(nrm.y, float(0.5)), float(0.5)), float(0), float(1));
    const safeSun = clamp(uSunTint, vec3(0.3), vec3(1.3));
    const lightCol = add(mul(uShadeTint, mul(mix(float(0.40), float(0.84), upSky), float(0.68))), mul(safeSun, mul(nDot, mul(sunVis, float(0.95)))));
    return mul(alb, lightCol);
  })();

  // 3. 3D bryophyte moss silhouette fuzz (`MOSS_SCAN_LAYER`, alphaToCoverage vertical shoot-card cutout + backlit glow)
  const mossFuzzMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
  mossFuzzMat.colorNode = Fn(() => {
    const wx = add(positionWorld.x, uOrigin.x);
    const wz = add(positionWorld.z, uOrigin.y);
    const xz = vec2(wx, wz);
    const tuftPart = attribute("aTuftPart", "float");
    const isFin = tuftPart.greaterThan(0.5);
    const vUv = uv();
    const finEdge = abs(vUv.x.sub(0.5)).mul(2.0);
    const shootMaskNoise = abs(sin(vUv.x.mul(22.0).add(sin(wx.mul(17.0).add(wz.mul(13.0))).mul(6.28))));
    const spikyH = float(0.42).add(shootMaskNoise.mul(0.52)).sub(finEdge.mul(0.24));
    const aaY = max(fwidth(vUv.y), float(0.02));
    const finAlpha = smoothstep(spikyH.add(aaY), spikyH.sub(aaY), vUv.y);
    Discard(isFin.and(vUv.y.greaterThan(spikyH.add(aaY))));

    const mossUv = xz.mul(1.8).add(vUv.mul(0.3));
    const mScanRgb = pow(max(sampleRockScan(false, mossUv, int(MOSS_SCAN_LAYER)).rgb, vec3(0.01)), vec3(2.2));
    const mHeight = sampleRockScan(true, xz.mul(1.8), int(MOSS_SCAN_LAYER)).b;
    const mAlb = mix(vec3(0.11, 0.19, 0.055), mScanRgb, uRockScanOn);
    const shootGrad = mix(vec3(0.44, 0.58, 0.30), vec3(1.16, 1.38, 0.66), smoothstep(float(0.05), float(0.92), vUv.y));
    const alb = mAlb
      .mul(vec3(0.80, 1.06, 0.56))
      .mul(float(0.84).add(mHeight.mul(0.32)))
      .mul(select(isFin, shootGrad, vec3(0.74, 0.84, 0.70)));

    const nrm = normalize(normalWorld);
    const nDot = max(dot(nrm, uSunDir), float(0));
    const vsm = opts.vsmShadows
      ? opts.vsmShadows.sampleVsmAt(add(positionWorld, vec3(float(0), float(0.08), float(0))), float(0.0020))
      : vec2(float(1), float(0));
    const sunVis = mix(float(1), vsm.x, vsm.y);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fwdGlow = pow(max(dot(viewDir, uSunDir.negate()), float(0)), float(2.4)).mul(0.55).add(0.18);
    const safeSun = clamp(uSunTint, vec3(0.3), vec3(1.3));
    const backlit = alb.mul(vec3(1.18, 1.38, 0.50)).mul(safeSun).mul(fwdGlow).mul(sunVis).mul(select(isFin, float(0.48), float(0.14)));
    const lit = add(alb.mul(add(uShadeTint.mul(0.58), safeSun.mul(mul(nDot, sunVis)))), backlit);
    return vec4(lit, select(isFin, finAlpha, float(1.0)));
  })();

  const twigGeo = makeBranchedStickGeometry(true);
  const barkSlabGeo = makeBarkSlabGeometry();
  const pebbleGeo = makePebbleGeometry();
  const snagGeo = makeBranchedStickGeometry(false);
  const mossTuftGeo = makeMossTuftClusterGeometry();

  const twigMesh = new THREE.InstancedMesh(twigGeo, woodMat, MAX_TWIGS);
  twigMesh.name = "endless-micro-twigs";
  twigMesh.frustumCulled = false;
  twigMesh.count = 0;

  const barkSlabMesh = new THREE.InstancedMesh(barkSlabGeo, woodMat, MAX_BARK_SLABS);
  barkSlabMesh.name = "endless-micro-bark-slabs";
  barkSlabMesh.frustumCulled = false;
  barkSlabMesh.count = 0;

  const pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, MAX_PEBBLES);
  pebbleMesh.name = "endless-micro-pebbles";
  pebbleMesh.frustumCulled = false;
  pebbleMesh.count = 0;

  const snagMesh = new THREE.InstancedMesh(snagGeo, woodMat, MAX_SNAGS);
  snagMesh.name = "endless-micro-snags";
  snagMesh.frustumCulled = false;
  snagMesh.count = 0;

  const mossTuftMesh = new THREE.InstancedMesh(mossTuftGeo, mossFuzzMat, MAX_MOSS_TUFTS);
  mossTuftMesh.name = "endless-micro-moss-fuzz";
  mossTuftMesh.frustumCulled = false;
  mossTuftMesh.count = 0;

  const group = new THREE.Group();
  group.name = "endless-micro-detail";
  group.add(twigMesh, barkSlabMesh, pebbleMesh, snagMesh, mossTuftMesh);

  const _pos = new THREE.Vector3();
  const _scale = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _groundQuat = new THREE.Quaternion();
  const _yawQuat = new THREE.Quaternion();
  const _slopeVec = new THREE.Vector3(0, 1, 0);
  const _upVec = new THREE.Vector3(0, 1, 0);
  const _mat4 = new THREE.Matrix4();

  const setSlopeAlignedMatrix = (
    target: THREE.InstancedMesh,
    idx: number,
    lx: number,
    ly: number,
    lz: number,
    nx: number,
    ny: number,
    nz: number,
    yaw: number,
    sx: number,
    sy: number,
    sz: number,
  ) => {
    _slopeVec.set(nx, ny, nz).normalize();
    _groundQuat.setFromUnitVectors(_upVec, _slopeVec);
    _yawQuat.setFromAxisAngle(_upVec, yaw);
    _quat.multiplyQuaternions(_groundQuat, _yawQuat);
    _pos.set(lx, ly, lz);
    _scale.set(sx, sy, sz);
    _mat4.compose(_pos, _quat, _scale);
    target.setMatrixAt(idx, _mat4);
  };

  const nearRocksScratch = new Float32Array(256 * ROCK_STRIDE);

  let lastCenterX = Infinity;
  let lastCenterZ = Infinity;
  let lastOriginX = Infinity;
  let lastOriginZ = Infinity;
  let twigCount = 0;
  let barkSlabCount = 0;
  let pebbleCount = 0;
  let snagCount = 0;
  let mossTuftCount = 0;

  return {
    group,
    ready,
    get counts(): EndlessMicroDetailCounts {
      return {
        twigs: twigCount,
        chips: barkSlabCount + pebbleCount,
        epiphytes: mossTuftCount,
        barkSlabs: barkSlabCount,
        pebbles: pebbleCount,
        snags: snagCount,
        mossTufts: mossTuftCount,
      };
    },
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, sampler, treesPacked, treeCount, rocksPacked, rockCount, env, force = false) {
      if (disposed) return;
      uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uShadeTint.value.set(env.shadeTint[0], env.shadeTint[1], env.shadeTint[2]);
      uOrigin.value.set(originWorldX, originWorldZ);
      uAridity.value = env.aridity;
      uLithWarmth.value = env.lithWarmth ?? 0.25;
      uLithLum.value = env.lithLum ?? 0.35;

      const moved = Math.hypot(camWorldX - lastCenterX, camWorldZ - lastCenterZ);
      const originChanged = originWorldX !== lastOriginX || originWorldZ !== lastOriginZ;
      if (!force && !originChanged && moved < REBUILD_MOVE_M) return;

      lastCenterX = camWorldX;
      lastCenterZ = camWorldZ;
      lastOriginX = originWorldX;
      lastOriginZ = originWorldZ;

      const camLX = camWorldX - originWorldX;
      const camLZ = camWorldZ - originWorldZ;
      const rSq = RADIUS_M * RADIUS_M;
      const placeMoss = env.moss >= 0.38 && env.aridity <= 0.45;

      let tw = 0;
      let bs = 0;
      let pb = 0;
      let sn = 0;
      let mt = 0;

      // 1. Place curved twigs, bark slabs, broken snags, and root-collar moss inside the inner bubble
      const twigCountPerTree = env.aridity > 0.55 ? 2 : 4;
      const slabCountPerTree = env.aridity > 0.55 ? 1 : 3;
      for (let i = 0; i < treeCount && (tw < MAX_TWIGS || bs < MAX_BARK_SLABS || sn < MAX_SNAGS || mt < MAX_MOSS_TUFTS); i++) {
        const o = i * TREE_STRIDE;
        const lx = treesPacked[o];
        const ty = treesPacked[o + 1];
        const lz = treesPacked[o + 2];
        if (ty < -100) continue;
        const dx = lx - camLX;
        const dz = lz - camLZ;
        if (dx * dx + dz * dz > rSq) continue;

        const h = Number.isFinite(treesPacked[o + 4]) ? treesPacked[o + 4] : 14;
        const cr = Number.isFinite(treesPacked[o + 5]) ? treesPacked[o + 5] : h * 0.26;
        const tr = Number.isFinite(treesPacked[o + 7]) ? treesPacked[o + 7] : 0.28;
        const wx = lx + originWorldX;
        const wz = lz + originWorldZ;

        // Fallen curved twigs under crown drip ring
        for (let k = 0; k < twigCountPerTree && tw < MAX_TWIGS; k++) {
          const r1 = hashU32(Math.round(wx), Math.round(wz) + k * 97);
          const r2 = hashU32(Math.round(wz) + 19, Math.round(wx) + k * 53);
          const ang = r1 * Math.PI * 2;
          const rad = 0.8 + r2 * Math.max(2.2, cr * 1.05);
          const px = wx + Math.cos(ang) * rad;
          const pz = wz + Math.sin(ang) * rad;
          const l1 = sampler.sampleLayer1(px, pz);
          if (!l1 || l1.height < 0.25) continue;
          const s = 0.72 + r1 * 0.78;
          setSlopeAlignedMatrix(
            twigMesh,
            tw++,
            px - originWorldX,
            l1.height + 0.015,
            pz - originWorldZ,
            l1.normalX,
            l1.normalY,
            l1.normalZ,
            r2 * Math.PI * 2,
            s,
            s,
            s,
          );
        }

        // Shredded weathered bark slabs near trunk root collar
        for (let k = 0; k < slabCountPerTree && bs < MAX_BARK_SLABS; k++) {
          const r1 = hashU32(Math.round(wx) + 31, Math.round(wz) + k * 67);
          const r2 = hashU32(Math.round(wz) + 43, Math.round(wx) + k * 89);
          const ang = r1 * Math.PI * 2;
          const rad = 0.55 + r2 * Math.max(1.4, tr * 4.5);
          const px = wx + Math.cos(ang) * rad;
          const pz = wz + Math.sin(ang) * rad;
          const l1 = sampler.sampleLayer1(px, pz);
          if (!l1 || l1.height < 0.25) continue;
          const s = 0.75 + r1 * 0.85;
          setSlopeAlignedMatrix(
            barkSlabMesh,
            bs++,
            px - originWorldX,
            l1.height + 0.012,
            pz - originWorldZ,
            l1.normalX,
            l1.normalY,
            l1.normalZ,
            r2 * Math.PI * 2,
            s,
            s,
            s,
          );
        }

        // Occasional splintered broken snag limb on forest floor under mature trees
        if (h >= 12 && sn < MAX_SNAGS) {
          const r0 = hashU32(Math.round(wx) + 193, Math.round(wz) + 29);
          if (r0 < 0.28) {
            const r1 = hashU32(Math.round(wx) + 197, Math.round(wz) + 41);
            const r2 = hashU32(Math.round(wz) + 199, Math.round(wx) + 47);
            const ang = r1 * Math.PI * 2;
            const rad = 1.4 + r2 * Math.max(2.0, cr * 0.65);
            const px = wx + Math.cos(ang) * rad;
            const pz = wz + Math.sin(ang) * rad;
            const l1 = sampler.sampleLayer1(px, pz);
            if (l1 && l1.height >= 0.25) {
              const s = 1.05 + r1 * 0.85;
              setSlopeAlignedMatrix(
                snagMesh,
                sn++,
                px - originWorldX,
                l1.height + 0.04,
                pz - originWorldZ,
                l1.normalX,
                l1.normalY,
                l1.normalZ,
                r2 * Math.PI * 2,
                s,
                s,
                s,
              );
            }
          }
        }

        // Root-collar / lower-trunk bryophyte tufts strictly in humid moss-rich biomes
        if (placeMoss && tr >= 0.20 && mt + 2 <= MAX_MOSS_TUFTS) {
          for (let k = 0; k < 2; k++) {
            const r1 = hashU32(Math.round(wx) + 113 + k * 19, Math.round(wz) + 7);
            const r2 = hashU32(Math.round(wz) + 127 + k * 23, Math.round(wx) + 13);
            const ang = r2 * Math.PI * 2;
            const es = 1.15 + r1 * 1.1;
            setSlopeAlignedMatrix(
              mossTuftMesh,
              mt++,
              lx + Math.cos(ang) * (tr * 0.96),
              ty + 0.08 + r1 * 0.35,
              lz + Math.sin(ang) * (tr * 0.96),
              Math.cos(ang) * 0.72,
              0.68,
              Math.sin(ang) * 0.72,
              ang,
              es,
              es,
              es,
            );
          }
        }
      }

      // 2. Gather nearby rocks for pebbles + RockCollider moss tufts (humid biomes only)
      let nearRockCount = 0;
      for (let i = 0; i < rockCount; i++) {
        const o = i * ROCK_STRIDE;
        const lx = rocksPacked[o];
        const ry = rocksPacked[o + 1];
        const lz = rocksPacked[o + 2];
        if (ry < -100) continue;
        const dx = lx - camLX;
        const dz = lz - camLZ;
        if (dx * dx + dz * dz > rSq) continue;

        const rS = Number.isFinite(rocksPacked[o + 5]) ? rocksPacked[o + 5] : 1.6;
        const wx = lx + originWorldX;
        const wz = lz + originWorldZ;

        // Clustered 8-pebble talus/rubble collar biased into downslope scree fans around boulder skirts
        const rockL1 = sampler.sampleLayer1(wx, wz);
        const downslopeAng = rockL1 ? Math.atan2(-rockL1.normalZ, -rockL1.normalX) : 0;
        for (let k = 0; k < 8 && pb < MAX_PEBBLES; k++) {
          const r1 = hashU32(Math.round(wx) + 211 + k * 31, Math.round(wz) + k * 13);
          const r2 = hashU32(Math.round(wz) + 223 + k * 37, Math.round(wx) + k * 19);
          const ang = k < 5 ? downslopeAng + (r1 - 0.5) * 1.55 : r1 * Math.PI * 2;
          const rad = rS * (k < 5 ? 0.85 + r2 * 1.35 : 0.65 + r2 * 0.65);
          const px = wx + Math.cos(ang) * rad;
          const pz = wz + Math.sin(ang) * rad;
          const l1 = sampler.sampleLayer1(px, pz);
          if (!l1 || l1.height < 0.25) continue;
          const s = 0.62 + r1 * 1.45;
          setSlopeAlignedMatrix(
            pebbleMesh,
            pb++,
            px - originWorldX,
            l1.height - 0.015,
            pz - originWorldZ,
            l1.normalX,
            l1.normalY,
            l1.normalZ,
            r2 * Math.PI * 2,
            s,
            s * 0.72,
            s,
          );
        }

        if (placeMoss && nearRockCount < 256) {
          const dOff = nearRockCount * ROCK_STRIDE;
          for (let j = 0; j < ROCK_STRIDE; j++) nearRocksScratch[dOff + j] = rocksPacked[o + j];
          nearRockCount++;
        }
      }

      // Seat bryophyte moss fuzz flush on upward boulder crests via `createRockCollider`
      if (placeMoss && nearRockCount > 0 && mt < MAX_MOSS_TUFTS) {
        const subRocks = nearRocksScratch.subarray(0, nearRockCount * ROCK_STRIDE);
        const collider = createRockCollider({
          instances: subRocks,
          species: ALL_ROCK_SPECIES,
          includeArchetypes: ["cliff", "erratic"],
        });
        for (let r = 0; r < nearRockCount && mt < MAX_MOSS_TUFTS; r++) {
          const ro = r * ROCK_STRIDE;
          const lx = subRocks[ro];
          const lz = subRocks[ro + 2];
          const rS = Number.isFinite(subRocks[ro + 5]) ? subRocks[ro + 5] : 1.5;
          const wx = lx + originWorldX;
          const wz = lz + originWorldZ;
          for (let k = 0; k < 3 && mt < MAX_MOSS_TUFTS; k++) {
            const r1 = hashU32(Math.round(wx) + 307 + k * 43, Math.round(wz) + 17);
            const r2 = hashU32(Math.round(wz) + 313 + k * 59, Math.round(wx) + 29);
            const ang = r1 * Math.PI * 2;
            const dist = (0.12 + 0.48 * r2) * rS;
            const qlx = lx + Math.cos(ang) * dist;
            const qlz = lz + Math.sin(ang) * dist;
            const hit = collider.heightAt(qlx, qlz);
            if (!hit || hit.normal[1] < 0.55) continue;
            const gy = sampler.sampleLayer1(qlx + originWorldX, qlz + originWorldZ)?.height ?? -999;
            if (hit.y <= gy + 0.08) continue;
            const es = 1.15 + r1 * 1.15;
            setSlopeAlignedMatrix(
              mossTuftMesh,
              mt++,
              qlx,
              hit.y - 0.008,
              qlz,
              hit.normal[0],
              hit.normal[1],
              hit.normal[2],
              r2 * Math.PI * 2,
              es,
              es,
              es,
            );
          }
        }
      }

      twigCount = tw;
      barkSlabCount = bs;
      pebbleCount = pb;
      snagCount = sn;
      mossTuftCount = mt;

      twigMesh.count = tw;
      barkSlabMesh.count = bs;
      pebbleMesh.count = pb;
      snagMesh.count = sn;
      mossTuftMesh.count = mt;

      twigMesh.instanceMatrix.needsUpdate = true;
      barkSlabMesh.instanceMatrix.needsUpdate = true;
      pebbleMesh.instanceMatrix.needsUpdate = true;
      snagMesh.instanceMatrix.needsUpdate = true;
      mossTuftMesh.instanceMatrix.needsUpdate = true;
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      const ownedTex = (ownedNoise ? 1 : 0) + (rockPlaceholdersOwned ? 2 : 0) + (floorPlaceholdersOwned ? 2 : 0);
      return { buffers: 21, textures: ownedTex };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      twigMesh.dispose();
      barkSlabMesh.dispose();
      pebbleMesh.dispose();
      snagMesh.dispose();
      mossTuftMesh.dispose();
      twigGeo.dispose();
      barkSlabGeo.dispose();
      pebbleGeo.dispose();
      snagGeo.dispose();
      mossTuftGeo.dispose();
      woodMat.dispose();
      pebbleMat.dispose();
      mossFuzzMat.dispose();
      if (rockPlaceholdersOwned) {
        rockPlaceholders.albedo.dispose();
        rockPlaceholders.normal.dispose();
      }
      if (floorPlaceholdersOwned) {
        floorPlaceholders.albedo.dispose();
        floorPlaceholders.normal.dispose();
      }
      rockScanLease?.release();
      rockScanLease = null;
      floorScanLease?.release();
      floorScanLease = null;
      if (ownedNoise) noiseTex.dispose();
    },
  };
}
