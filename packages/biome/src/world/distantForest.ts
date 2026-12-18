// Phase 6B: Instanced Distant Forest Silhouette Ring (220 m -> 2,400 m, 1 draw call).
// Reads Layer 2 512 m far-canopy stand data (conifer share, autumn turn, height, density)
// to seamlessly bridge `webgpu-trees` (~600 m) into the Ring 2-3 clipmap canopy carpet.

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  abs,
  add,
  atan,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  frontFacing,
  length,
  max,
  mix,
  mul,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  sub,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { SEA_LEVEL_M } from "./macro.ts";
import { hash2Vec, hash2f } from "./noise.ts";
import { type Layer2StandTile, type WorldEnvSampler } from "./standSolver.ts";
import { type Layer1TileAtlas } from "./tileAtlas.ts";
import { sampleSkyViewLutTsl } from "./volumetricSky.ts";

export interface DistantForestEnv {
  sunDir: readonly [number, number, number];
  sunTint: readonly [number, number, number];
  shadeTint: readonly [number, number, number];
  horizonTint?: readonly [number, number, number];
}

export interface EndlessDistantForest {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  readonly activeCount: () => number;
  setSkyViewTexture(tex: THREE.Texture | null): void;
  update(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    atlas: Layer1TileAtlas,
    sampler: WorldEnvSampler,
    getLayer2Tile: (tx: number, tz: number) => Layer2StandTile | null,
    l2CommitVersion: number,
    env: DistantForestEnv,
    force?: boolean,
  ): void;
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

const DEFAULT_CAPACITY = 6000;
const CARD_STEP_M = 28;
const MIN_RADIUS_M = 230;
const MAX_RADIUS_M = 2300;
const TILE_SPAN_M = 512;

/** Build 2 crossed vertical cards (8 vertices, 4 triangles) per instanced distant tree silhouette. */
function buildCrossedCardInstancedGeometry(capacity: number): {
  geometry: THREE.InstancedBufferGeometry;
  posScaleData: Float32Array;
  styleData: Float32Array;
  posScaleAttr: THREE.InstancedBufferAttribute;
  styleAttr: THREE.InstancedBufferAttribute;
} {
  // 2 crossed quads aligned at +-45 deg around Y
  const c = Math.SQRT1_2;
  const positions = new Float32Array([
    // Card A
    -c, 0, -c,
    c, 0, c,
    c, 1, c,
    -c, 1, -c,
    // Card B (perpendicular)
    -c, 0, c,
    c, 0, -c,
    c, 1, -c,
    -c, 1, c,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);
  // Tangent horizontal axis per vertex so crown lighting wraps spherically in 3D
  const cardAxes = new Float32Array([
    c, c, c, c, c, c, c, c,
    c, -c, c, -c, c, -c, c, -c,
  ]);
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];

  const posScaleData = new Float32Array(capacity * 4);
  const styleData = new Float32Array(capacity * 4);
  const posScaleAttr = new THREE.InstancedBufferAttribute(posScaleData, 4);
  posScaleAttr.usage = THREE.DynamicDrawUsage;
  const styleAttr = new THREE.InstancedBufferAttribute(styleData, 4);
  styleAttr.usage = THREE.DynamicDrawUsage;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute("aCardAxis", new THREE.BufferAttribute(cardAxes, 2));
  geometry.setAttribute("aPosScale", posScaleAttr);
  geometry.setAttribute("aStyle", styleAttr);
  geometry.setIndex(indices);
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  return { geometry, posScaleData, styleData, posScaleAttr, styleAttr };
}

/**
 * Create a single-draw-call instanced distant tree silhouette ring driven directly from Layer 2 stand tiles.
 */
export function createEndlessDistantForest(opts: { capacity?: number } = {}): EndlessDistantForest {
  const capacity = Math.max(256, opts.capacity ?? DEFAULT_CAPACITY);
  const built = buildCrossedCardInstancedGeometry(capacity);

  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uCamWorldXZ = uniform(new THREE.Vector2(0, 0));
  const uSunDir = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.18, 1.06, 0.88));
  const uShadeTint = uniform(new THREE.Vector3(0.48, 0.6, 0.82));
  const uHorizTint = uniform(new THREE.Vector3(0.55, 0.68, 0.88));
  const uSkyViewOn = uniform(0);

  const placeholderSkyView = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderSkyView.minFilter = THREE.LinearFilter;
  placeholderSkyView.magFilter = THREE.LinearFilter;
  placeholderSkyView.wrapS = THREE.RepeatWrapping;
  placeholderSkyView.wrapT = THREE.ClampToEdgeWrapping;
  placeholderSkyView.generateMipmaps = false;
  placeholderSkyView.needsUpdate = true;
  const skyViewTexNode = texture(placeholderSkyView, vec2(0.5, 0.5));

  const aPosScale = attribute("aPosScale", "vec4"); // localX, groundY, localZ, heightM
  const aStyle = attribute("aStyle", "vec4"); // crownRadiusM, coniferRatio, autumnWeight, seedPhase
  const aCardAxis = attribute("aCardAxis", "vec2");
  const aUv = attribute("uv", "vec2");

  const yaw = mul(aStyle.w, float(6.283185));
  const cosY = cos(yaw);
  const sinY = sin(yaw);

  const localCornerX = mul(positionLocal.x, aStyle.x);
  const localCornerZ = mul(positionLocal.z, aStyle.x);
  const rotX = sub(mul(localCornerX, cosY), mul(localCornerZ, sinY));
  const rotZ = add(mul(localCornerX, sinY), mul(localCornerZ, cosY));

  const wx = add(aPosScale.x, rotX);
  const wy = add(aPosScale.y, mul(positionLocal.y, aPosScale.w));
  const wz = add(aPosScale.z, rotZ);

  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    depthTest: true,
  });
  mat.positionNode = vec3(wx, wy, wz);

  mat.colorNode = Fn(() => {
    // Fragment: organic conifer tiered spire vs lobed broadleaf crown dome
    const uNorm = sub(mul(aUv.x, float(2)), float(1)); // -1..1
    const vNorm = aUv.y; // 0 (root) -> 1 (apex)
    const seed = mul(aStyle.w, float(19.7));
    const conif = aStyle.y;
    const aut = mul(aStyle.z, float(0.45));

    // Conifer silhouette: narrow apex with whorled branch tiers above trunk gap (v > 0.12)
    const conifHeightT = clamp(divSub(vNorm, 0.08, 0.92), float(0), float(1));
    const tierWave = add(float(0.72), mul(float(0.28), sin(add(mul(vNorm, float(26)), seed))));
    const conifHalfW = mul(sub(float(1), pow(conifHeightT, float(0.78))), mul(float(0.86), tierWave));
    const conifCrown = mul(
      smoothstep(float(0.08), float(0.14), vNorm),
      sub(float(1), smoothstep(sub(conifHalfW, float(0.06)), add(conifHalfW, float(0.04)), abs(uNorm))),
    );

    // Broadleaf silhouette: rounded umbel crown centered around v = 0.56 with lobed edges
    const dx = divScale(uNorm, 0.90);
    const dy = divScale(sub(vNorm, 0.56), 0.42);
    const lobeAng = atan(dy, dx);
    const lobeR = add(
      float(0.76),
      add(mul(float(0.15), sin(add(mul(lobeAng, float(5)), seed))), mul(float(0.09), cos(sub(mul(lobeAng, float(8)), seed)))),
    );
    const rad = length(vec2(dx, dy));
    const leafCrown = mul(
      smoothstep(float(0.16), float(0.26), vNorm),
      sub(float(1), smoothstep(sub(lobeR, float(0.06)), add(lobeR, float(0.04)), rad)),
    );

    const trunkMask = mul(
      sub(float(1), smoothstep(float(0.22), float(0.32), vNorm)),
      sub(float(1), smoothstep(float(0.07), float(0.13), abs(uNorm))),
    );

    // Internal foliage texture porosity breaks silhouette cards naturally
    const leafGapNoise = sin(add(mul(uNorm, float(18)), add(mul(vNorm, float(23)), seed)));
    const solidCrown = mix(leafCrown, conifCrown, conif);
    const alphaMask = max(trunkMask, sub(solidCrown, mul(float(0.24), smoothstep(float(0.35), float(0.95), leafGapNoise))));

    // Distance band fade (dithered alpha cutout transitions smoothly with near webgpu-trees & far clipmap)
    const fragWX = add(positionWorld.x, uOrigin.x);
    const fragWZ = add(positionWorld.z, uOrigin.y);
    const fDist = length(sub(vec2(fragWX, fragWZ), uCamWorldXZ));
    const fadeIn = smoothstep(float(MIN_RADIUS_M - 30), float(MIN_RADIUS_M + 130), fDist);
    const fadeOut = sub(float(1), smoothstep(float(MAX_RADIUS_M - 420), float(MAX_RADIUS_M), fDist));
    const distAlpha = mul(fadeIn, fadeOut);
    const cutoutThreshold = mix(float(0.76), float(0.45), distAlpha);

    Discard(alphaMask.lessThan(cutoutThreshold));

    // Hemispherical 3D crown normal pointing along rotated card tangent & upper dome
    const rotAxisX = sub(mul(aCardAxis.x, cosY), mul(aCardAxis.y, sinY));
    const rotAxisZ = add(mul(aCardAxis.x, sinY), mul(aCardAxis.y, cosY));
    const cardOutX = rotAxisZ.negate();
    const cardOutZ = rotAxisX;
    const sideFlip = select(frontFacing, float(1), float(-1));
    const nrm = normalize(
      vec3(
        add(mul(rotAxisX, mul(uNorm, float(0.55))), mul(cardOutX, mul(sideFlip, float(0.45)))),
        add(float(0.35), mul(sub(vNorm, float(0.35)), float(0.95))),
        add(mul(rotAxisZ, mul(uNorm, float(0.55))), mul(cardOutZ, mul(sideFlip, float(0.45)))),
      ),
    );

    const barkCol = vec3(0.08, 0.055, 0.038);
    const conifCol = vec3(0.042, 0.095, 0.048);
    const leafCol = vec3(0.088, 0.155, 0.058);
    const autumnCol = vec3(0.32, 0.16, 0.048);
    const baseCrownCol = mix(mix(leafCol, conifCol, conif), autumnCol, mul(aut, sub(float(1), conif)));
    const foliageShade = mix(float(0.66), float(1.14), vNorm);
    const albedo = mix(mul(baseCrownCol, foliageShade), barkCol, mul(trunkMask, float(0.85)));

    const nDotL = max(float(0), dot(nrm, uSunDir));
    const crownSelfAo = add(float(0.45), mul(float(0.55), vNorm));
    // Match Standard PBR diffuse scaling (~1/pi) and clamp sunset intensity so distant crowns never glow orange
    const safeSunTint = clamp(uSunTint, vec3(0.2, 0.2, 0.2), vec3(1.35, 1.25, 1.15));
    const lit = add(
      mul(safeSunTint, mul(nDotL, mul(crownSelfAo, float(0.42)))),
      mul(uShadeTint, mul(add(float(0.18), mul(float(0.22), clamp(nrm.y, float(0), float(1)))), crownSelfAo)),
    );
    let shaded = mul(albedo, lit);

    const viewVec = sub(positionWorld, cameraPosition);
    const viewDist = length(viewVec);
    const viewDir = viewVec.div(max(viewDist, float(0.001)));
    const skyRayDir = normalize(vec3(viewDir.x, max(viewDir.y, float(0.018)), viewDir.z));
    const lutSkyCol = clamp(sampleSkyViewLutTsl(skyViewTexNode, skyRayDir), vec3(0.02), vec3(1.6));
    const fogFactor = clamp(sub(float(1), exp(mul(viewDist, float(-0.00020)))), float(0), float(0.90));
    const terrainFogCol = mix(mul(uHorizTint, float(0.46)), lutSkyCol, uSkyViewOn);
    shaded = mix(shaded, terrainFogCol, fogFactor);
    return shaded;
  })();

  const mesh = new THREE.Mesh(built.geometry, mat);
  mesh.name = "endless-distant-forest";
  mesh.frustumCulled = false;

  let activeCount = 0;
  let lastCenterX = Infinity;
  let lastCenterZ = Infinity;
  let lastOriginX = Infinity;
  let lastOriginZ = Infinity;
  let lastL2CommitVersion = -1;
  let disposed = false;

  // Scratch collection list for distance sorting before copying to GPU buffer
  const candidates: Array<{ d2: number; lx: number; gy: number; lz: number; h: number; cr: number; con: number; aut: number; seed: number }> = [];

  return {
    mesh,
    capacity,
    activeCount: () => activeCount,
    setSkyViewTexture(tex) {
      if (disposed) return;
      skyViewTexNode.value = tex ?? placeholderSkyView;
      uSkyViewOn.value = tex ? 1 : 0;
    },
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, atlas, _sampler, getLayer2Tile, l2CommitVersion, env, force = false) {
      if (disposed) return;

      uOrigin.value.set(originWorldX, originWorldZ);
      uCamWorldXZ.value.set(camWorldX, camWorldZ);
      uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uShadeTint.value.set(env.shadeTint[0], env.shadeTint[1], env.shadeTint[2]);
      if (env.horizonTint) {
        uHorizTint.value.set(env.horizonTint[0], env.horizonTint[1], env.horizonTint[2]);
      }

      const moved = Math.hypot(camWorldX - lastCenterX, camWorldZ - lastCenterZ);
      const originChanged = originWorldX !== lastOriginX || originWorldZ !== lastOriginZ;
      if (!force && !originChanged && moved < 140 && l2CommitVersion === lastL2CommitVersion) return;

      lastCenterX = camWorldX;
      lastCenterZ = camWorldZ;
      lastOriginX = originWorldX;
      lastOriginZ = originWorldZ;
      lastL2CommitVersion = l2CommitVersion;

      const seed = (atlas.config.seed | 0) || 1337;
      const gxMin = Math.floor((camWorldX - MAX_RADIUS_M) / CARD_STEP_M);
      const gxMax = Math.ceil((camWorldX + MAX_RADIUS_M) / CARD_STEP_M);
      const gzMin = Math.floor((camWorldZ - MAX_RADIUS_M) / CARD_STEP_M);
      const gzMax = Math.ceil((camWorldZ + MAX_RADIUS_M) / CARD_STEP_M);

      candidates.length = 0;
      const rMinSq = MIN_RADIUS_M * MIN_RADIUS_M;
      const rMaxSq = MAX_RADIUS_M * MAX_RADIUS_M;

      for (let gz = gzMin; gz <= gzMax; gz++) {
        for (let gx = gxMin; gx <= gxMax; gx++) {
          const [jx, jz] = hash2Vec(gx, gz, seed + 14107);
          const wx = (gx + 0.12 + jx * 0.76) * CARD_STEP_M;
          const wz = (gz + 0.12 + jz * 0.76) * CARD_STEP_M;
          const dx = wx - camWorldX;
          const dz = wz - camWorldZ;
          const d2 = dx * dx + dz * dz;
          if (d2 < rMinSq || d2 > rMaxSq) continue;

          const tx = Math.floor(wx / TILE_SPAN_M);
          const tz = Math.floor(wz / TILE_SPAN_M);
          const l2 = getLayer2Tile(tx, tz);
          if (!l2) continue;
          const ix = Math.max(0, Math.min(l2.res - 1, Math.floor((wx - l2.x0) / l2.cellM)));
          const iz = Math.max(0, Math.min(l2.res - 1, Math.floor((wz - l2.z0) / l2.cellM)));
          const k4 = (iz * l2.res + ix) * 4;
          const density = l2.farCanopyData[k4 + 1] / 255;
          if (density < 0.12) continue;

          const prob = hash2f(gx, gz, seed + 14143);
          if (prob > density * 0.92) continue;

          const l1 = atlas.sampleAt(wx, wz, false);
          const gy = l1 ? l1.height : l2.groundHeights[iz * l2.res + ix];
          if (gy <= SEA_LEVEL_M + 0.4) continue;

          const rawH = ((l2.farCanopyData[k4] / Math.max(0.15, density)) / 255) * 45;
          const h = Math.max(7, Math.min(34, rawH * (0.8 + 0.4 * hash2f(gx + 3, gz - 2, seed + 14177))));
          const cr = h * (0.34 + 0.14 * (1 - l2.farCanopyData[k4 + 2] / 255));
          const con = l2.farCanopyData[k4 + 2] / 255;
          const aut = l2.farCanopyData[k4 + 3] / 255;

          candidates.push({
            d2,
            lx: wx - originWorldX,
            gy: gy - 0.6,
            lz: wz - originWorldZ,
            h,
            cr,
            con,
            aut,
            seed: hash2f(gx + 7, gz + 11, seed + 14207),
          });
        }
      }

      if (candidates.length > capacity) {
        candidates.sort((a, b) => a.d2 - b.d2);
        candidates.length = capacity;
      }

      const count = candidates.length;
      for (let i = 0; i < count; i++) {
        const c = candidates[i];
        const o = i * 4;
        built.posScaleData[o] = c.lx;
        built.posScaleData[o + 1] = c.gy;
        built.posScaleData[o + 2] = c.lz;
        built.posScaleData[o + 3] = c.h;
        built.styleData[o] = c.cr;
        built.styleData[o + 1] = c.con;
        built.styleData[o + 2] = c.aut;
        built.styleData[o + 3] = c.seed;
      }

      activeCount = count;
      built.geometry.instanceCount = count;
      built.posScaleAttr.needsUpdate = true;
      built.styleAttr.needsUpdate = true;
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 4, textures: 1 }; // index + vertex + 2 instanced buffers + placeholderSkyView
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      placeholderSkyView.dispose();
      built.geometry.dispose();
      mat.dispose();
    },
  };
}

function divSub(node: THREE.Node<"float">, subV: number, denom: number) {
  return mul(sub(node, float(subV)), float(1 / Math.max(1e-4, denom)));
}

function divScale(node: THREE.Node<"float">, denom: number) {
  return mul(node, float(1 / Math.max(1e-4, denom)));
}
