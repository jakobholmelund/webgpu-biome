// Procedural forest-floor micro-litter (twigs, shredded bark slabs, bedrock pebbles, broken snags),
// 3D bryophyte silhouette fuzz on boulders & nurse logs, and curved bark-hugging bracket contact shadows.
//
// Scatters deterministically from `SolvedBiome` using zero extra `.avif` files (reusing `webgpu-rocks` scan arrays
// and `webgpu-biome`'s shared seamless noise texture).

import * as THREE from "three/webgpu";
import {
  Discard,
  Fn,
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  fwidth,
  int,
  max,
  mix,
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
import { ALL_FLORA_SPECIES, FLORA_STRIDE } from "webgpu-flora";
import {
  ALL_ROCK_SPECIES,
  MOSS_SCAN_LAYER,
  ROCK_STRIDE,
  acquireRockScanArrays,
  extractRockTrianglesCpu,
  makePlaceholderRockArrays,
} from "webgpu-rocks";
import { type Atmosphere, TREE_STRIDE, type TreeSpecies } from "webgpu-trees";
import { type BiomeCanopy, sampleCanopyCpu } from "./canopy.ts";
import { BARE_GROUND, type SolvedBiome } from "./ecotone.ts";
import { evalDeadwoodSurface } from "./epiphytes.ts";
import { OAK_MOSS_BARK_LAYER, WOODLAND_FLOOR_LAYER, acquireBiomeFloorScans, makePlaceholderBiomeFloorScans } from "./floor-scans.ts";
import { type SubstrateGrid, sampleSubstrateCpu } from "./substrate.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

const MAX_TWIGS = 960;
const MAX_BARK_SLABS = 1200;
const MAX_PEBBLES = 960;
const MAX_SNAGS = 64;
const MAX_MOSS_TUFTS = 3400;
const FOCUS_RADIUS = 42;
const REANCHOR_DIST = 8;
const ROCK_VARIANT_TRI_COUNTS = new Map<string, number>();

export interface CreateBiomeLitterOptions {
  grid: SubstrateGrid;
  solved: SolvedBiome;
  canopy: BiomeCanopy;
  atmosphere: Atmosphere;
  noiseTex: THREE.DataTexture;
  sunAt: (xz: Vec2, yWorld?: Float) => Float;
  recipeId?: string;
  waterLevel?: number;
  bedrockLayer?: number;
  mossAmount?: number;
  scans?: boolean;
  seed?: number;
  treeSpecies?: readonly TreeSpecies[];
  clustersEnabled?: boolean;
}

export interface BiomeLitterCounts {
  readonly twigs: number;
  readonly barkSlabs: number;
  readonly pebbles: number;
  readonly snags: number;
  readonly mossTufts: number;
  readonly bracketShadows: number;
  readonly surfaceRoots: number;
}

export interface BiomeLitter {
  readonly object: THREE.Group;
  readonly ready: Promise<boolean>;
  readonly counts: BiomeLitterCounts;
  setQuality(scale: number): void;
  setShadowPass(active: boolean): void;
  setClustersEnabled(enabled: boolean): void;
  updateCamera(x: number, z: number): void;
  updateLights(
    sun: THREE.Vector3,
    sunTint: THREE.Vector3,
    shadeTint: THREE.Vector3,
    wetness: number,
    snow?: number,
    mossAmount?: number,
  ): void;
  rebuild(solved: SolvedBiome): void;
  dispose(): void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function makeRng(seed: number): () => number {
  let s = (seed | 0) ^ 0x6d2b79f5;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleGridHeightNormal(
  grid: SubstrateGrid,
  x: number,
  z: number,
): { height: number; normal: [number, number, number] } {
  const { nx, nz, x0, z0, cell, heights, normals } = grid;
  const fx = Math.max(0, Math.min(nx - 1.001, (x - x0) / cell));
  const fz = Math.max(0, Math.min(nz - 1.001, (z - z0) / cell));
  const i0 = fx | 0;
  const j0 = fz | 0;
  const tx = fx - i0;
  const tz = fz - j0;
  const i1 = Math.min(nx - 1, i0 + 1);
  const j1 = Math.min(nz - 1, j0 + 1);
  const k00 = j0 * nx + i0;
  const k10 = j0 * nx + i1;
  const k01 = j1 * nx + i0;
  const k11 = j1 * nx + i1;

  const w00 = (1 - tx) * (1 - tz);
  const w10 = tx * (1 - tz);
  const w01 = (1 - tx) * tz;
  const w11 = tx * tz;

  const height = heights[k00] * w00 + heights[k10] * w10 + heights[k01] * w01 + heights[k11] * w11;
  const nrx = normals[k00 * 3] * w00 + normals[k10 * 3] * w10 + normals[k01 * 3] * w01 + normals[k11 * 3] * w11;
  const nry = normals[k00 * 3 + 1] * w00 + normals[k10 * 3 + 1] * w10 + normals[k01 * 3 + 1] * w01 + normals[k11 * 3 + 1] * w11;
  const nrz = normals[k00 * 3 + 2] * w00 + normals[k10 * 3 + 2] * w10 + normals[k01 * 3 + 2] * w01 + normals[k11 * 3 + 2] * w11;
  const len = Math.hypot(nrx, nry, nrz) || 1;
  return { height, normal: [nrx / len, nry / len, nrz / len] };
}

function isBareCell(
  grassMap: SolvedBiome["grassMap"],
  x: number,
  z: number,
): boolean {
  if (!grassMap?.ids || !grassMap.nx || !grassMap.nz || !grassMap.cell) return false;
  const { ids, nx, nz, x0, z0, cell } = grassMap;
  const i = Math.max(0, Math.min(nx - 1, Math.floor((x - x0) / cell)));
  const j = Math.max(0, Math.min(nz - 1, Math.floor((z - z0) / cell)));
  return ids[j * nx + i] === BARE_GROUND;
}

export function makeBranchedStickGeometry(curved: boolean): THREE.BufferGeometry {
  const pts: [number, number, number, number][] = curved
    ? [
        [0, 0, 0, 0.015],
        [0.24, 0.014, 0.04, 0.013],
        [0.52, 0.008, -0.02, 0.01],
        [0.78, 0.024, 0.05, 0.007],
        [1.0, 0.012, 0.09, 0.004],
      ]
    : [
        [0, 0, 0, 0.072],
        [0.35, 0.012, 0.02, 0.062],
        [0.72, -0.008, -0.02, 0.052],
        [1.0, 0.02, 0.01, 0.028],
      ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sides = curved ? 5 : 8;
  const ringStride = sides + 1;

  const appendTube = (curve: [number, number, number, number][], uOff: number) => {
    const base = positions.length / 3;
    for (let i = 0; i < curve.length; i++) {
      const [x, y, z, rad] = curve[i];
      const v = i / (curve.length - 1);
      const prev = curve[Math.max(0, i - 1)];
      const next = curve[Math.min(curve.length - 1, i + 1)];
      const tx = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const tz = next[2] - prev[2];
      const len = Math.hypot(tx, ty, tz) || 1;
      const dx = tx / len;
      const dy = ty / len;
      const dz = tz / len;
      let rx = -dz;
      let rz = dx;
      const rLen = Math.hypot(rx, rz) || 1;
      rx /= rLen;
      rz /= rLen;
      const bx = -dy * rz;
      const by = dx * rz - dz * rx;
      const bz = dy * rx;
      for (let k = 0; k <= sides; k++) {
        const th = (k / sides) * Math.PI * 2;
        const cs = Math.cos(th);
        const sn = Math.sin(th);
        const nx = rx * cs + bx * sn;
        const ny = by * sn;
        const nz = rz * cs + bz * sn;
        const splinter = !curved && i === curve.length - 1 ? (k % 3 === 0 ? 0.14 : k % 2 === 0 ? 0.05 : -0.04) * dx : 0;
        const tipR = !curved && i === curve.length - 1 ? rad * (k % 2 === 0 ? 1.15 : 0.72) : rad;
        positions.push(x + splinter + nx * tipR, y + ny * tipR + splinter * 0.35, z + nz * tipR);
        normals.push(nx, ny, nz);
        uvs.push(k / sides + uOff, v * 2.4);
      }
    }
    for (let i = 0; i < curve.length - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const a = base + i * ringStride + k;
        const c = a + ringStride;
        indices.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
  };

  appendTube(pts, 0);
  if (curved) {
    appendTube(
      [
        [0.42, 0.012, -0.01, 0.008],
        [0.58, 0.036, -0.14, 0.0055],
        [0.74, 0.048, -0.24, 0.003],
      ],
      0.25,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export function makeBarkSlabGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(0.36, 0.016, 0.105, 4, 1, 2);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const arch = 0.014 * Math.cos((x / 0.18) * 1.4) + 0.006 * Math.cos((z / 0.055) * 1.5);
    const taper = 1 - Math.pow(Math.abs(x) / 0.21, 2) * 0.42;
    p.setXYZ(i, x, y + arch, z * taper);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function makePebbleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.065, 1);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = 1 + 0.14 * Math.sin(x * 42 + y * 29) + 0.08 * Math.cos(z * 51);
    p.setXYZ(i, x * n, y * 0.56 * n, z * 0.88 * n);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function makeMossTuftClusterGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uvArr: number[] = [];
  const parts: number[] = [];
  const idx: number[] = [];

  const pushV = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, p: number) => {
    const vi = pos.length / 3;
    const l = Math.hypot(nx, ny, nz) || 1;
    pos.push(x, y, z);
    norm.push(nx / l, ny / l, nz / l);
    uvArr.push(u, v);
    parts.push(p);
    return vi;
  };

  // 5-sided, 2-ring basal bryophyte cushion dome (`aTuftPart = 0`)
  const apex = pushV(0, 0.024, 0, 0, 1, 0, 0.5, 0.5, 0);
  const ring1: number[] = [];
  const ring2: number[] = [];
  for (let k = 0; k < 5; k++) {
    const th = (k / 5) * Math.PI * 2;
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    ring1.push(pushV(cs * 0.026, 0.017, sn * 0.026, cs * 0.45, 0.89, sn * 0.45, 0.5 + cs * 0.25, 0.5 + sn * 0.25, 0));
    ring2.push(pushV(cs * 0.048, -0.004, sn * 0.048, cs * 0.8, 0.6, sn * 0.8, 0.5 + cs * 0.48, 0.5 + sn * 0.48, 0));
  }
  for (let k = 0; k < 5; k++) {
    const k1 = (k + 1) % 5;
    idx.push(apex, ring1[k1], ring1[k]);
    idx.push(ring1[k], ring1[k1], ring2[k], ring1[k1], ring2[k1], ring2[k]);
  }

  // 3 intersecting curved vertical-fan gametophyte shoot cards (`aTuftPart = 1`)
  const halfW = 0.055;
  const h = 0.055;
  for (let c = 0; c < 3; c++) {
    const ang = (c / 3) * Math.PI;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rx = -sa;
    const rz = ca;
    const vB0 = pushV(-ca * halfW, 0.0, -sa * halfW, rx, 0.25, rz, 0, 0, 1);
    const vB1 = pushV(0, 0.004, 0, rx * 0.7, 0.7, rz * 0.7, 0.5, 0, 1);
    const vB2 = pushV(ca * halfW, 0.0, sa * halfW, rx, 0.25, rz, 1, 0, 1);
    const vT0 = pushV(-ca * halfW * 1.15 - rx * 0.01, h, -sa * halfW * 1.15 - rz * 0.01, rx, 0.35, rz, 0, 1, 1);
    const vT1 = pushV(rx * 0.012, h * 1.08, rz * 0.012, rx * 0.6, 0.8, rz * 0.6, 0.5, 1, 1);
    const vT2 = pushV(ca * halfW * 1.15 - rx * 0.01, h, sa * halfW * 1.15 - rz * 0.01, rx, 0.35, rz, 1, 1, 1);
    idx.push(vB0, vB1, vT0, vB1, vT1, vT0, vB1, vB2, vT1, vB2, vT2, vT1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvArr, 2));
  geo.setAttribute("aTuftPart", new THREE.Float32BufferAttribute(parts, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

/** Build the procedural forest-floor micro-litter, 3D moss fuzz, and bracket shadow group. */
export function createBiomeLitter(opts: CreateBiomeLitterOptions): BiomeLitter {
  const { grid, canopy, atmosphere, noiseTex, sunAt } = opts;
  const waterLevel = opts.waterLevel;
  const seedBase = opts.seed ?? 1337;
  let currentMossAmount = clamp01(opts.mossAmount ?? 0.55);
  let qualityScale = 1.0;

  const uSun = uniform(new THREE.Vector3(0.4, 0.7, 0.4).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  const uWet = uniform(0);
  const uSnow = uniform(0);
  const uBedrockLayer = uniform(opts.bedrockLayer ?? 0);

  // Shared race-free `.avif` rock/moss scan array bindings (zero extra asset files).
  const placeholders = makePlaceholderRockArrays();
  const uScanOn = uniform(0);
  let activeAlbedo: THREE.DataArrayTexture = placeholders.albedo;
  let activeNormal: THREE.DataArrayTexture = placeholders.normal;
  const scanNodes: { node: ReturnType<typeof texture>; isNormal: boolean }[] = [];
  const sampleScanLayer = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">): Vec4 => {
    const tNode = texture(isNormal ? activeNormal : activeAlbedo, uvNode);
    scanNodes.push({ node: tNode, isNormal });
    return tNode.depth(layerNode) as unknown as Vec4;
  };

  // Shared ref-counted `.avif` woodland-floor & mossy-bark array bindings.
  const floorPlaceholders = makePlaceholderBiomeFloorScans();
  const uFloorScanOn = uniform(0);
  let activeFloorAlbedo: THREE.DataArrayTexture = floorPlaceholders.albedo;
  let activeFloorNormal: THREE.DataArrayTexture = floorPlaceholders.normal;
  const floorScanNodes: { node: ReturnType<typeof texture>; isNormal: boolean }[] = [];
  const sampleFloorScan = (isNormal: boolean, uvNode: Vec2, layerNode: THREE.Node<"int">): Vec4 => {
    const tNode = texture(isNormal ? activeFloorNormal : activeFloorAlbedo, uvNode);
    floorScanNodes.push({ node: tNode, isNormal });
    return tNode.depth(layerNode) as unknown as Vec4;
  };

  let disposed = false;
  let placeholdersOwned = true;
  let scanLease: { release(): void } | null = null;
  let floorPlaceholdersOwned = true;
  let floorScanLease: { release(): void } | null = null;

  const rockReady: Promise<boolean> =
    opts.scans === false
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
          uScanOn.value = 1;
          placeholders.albedo.dispose();
          placeholders.normal.dispose();
          placeholdersOwned = false;
          return true;
        });

  const floorReady: Promise<boolean> =
    opts.scans === false
      ? Promise.resolve(false)
      : acquireBiomeFloorScans().then((lease) => {
          if (!lease) return false;
          if (disposed) {
            lease.release();
            return false;
          }
          floorScanLease = lease;
          const arrays = lease.arrays;
          activeFloorAlbedo = arrays.albedo;
          activeFloorNormal = arrays.normal;
          for (const s of floorScanNodes) s.node.value = s.isNormal ? arrays.normal : arrays.albedo;
          uFloorScanOn.value = 1;
          floorPlaceholders.albedo.dispose();
          floorPlaceholders.normal.dispose();
          floorPlaceholdersOwned = false;
          return true;
        });

  const ready: Promise<boolean> = Promise.all([rockReady, floorReady]).then(([r, f]) => Boolean(r || f));

  // 1. Weathered fibrous bark material shared by twigs, bark slabs, and broken snags (`oak_moss_bark` scan + noise fallback).
  const woodMat = new THREE.MeshBasicNodeMaterial();
  woodMat.colorNode = Fn(() => {
    const xz = vec2(positionWorld.x, positionWorld.z);
    const vUv = uv();
    const nGrain = texture(noiseTex, vec2(vUv.x.mul(1.8), vUv.y.mul(0.55)).add(xz.mul(0.08)));
    const nPatch = texture(noiseTex, xz.mul(0.35).add(vec2(0.23, 0.61)));
    const baseHue = mix(vec3(0.095, 0.062, 0.038), vec3(0.165, 0.105, 0.062), nGrain.r);
    const weathered = mix(baseHue, vec3(0.115, 0.105, 0.092), smoothstep(float(0.55), float(0.88), nPatch.g).mul(0.55));
    const barkScanAlb = pow(max(sampleFloorScan(false, vUv, int(OAK_MOSS_BARK_LAYER)).rgb, vec3(0.012)), vec3(2.2))
      .mul(vec3(0.84, 0.56, 0.36))
      .add(vec3(0.008, 0.004, 0.002));
    const barkScanNrm = sampleFloorScan(true, vUv, int(OAK_MOSS_BARK_LAYER)).xy.sub(0.5).mul(1.5).mul(uFloorScanOn);
    const woodBase = mix(weathered, barkScanAlb, uFloorScanOn);
    const darkWet = woodBase.mul(float(1).sub(uWet.mul(0.26)));
    const nrm = normalize(normalWorld.add(vec3(barkScanNrm.x, float(0), barkScanNrm.y)));
    const snowDust = smoothstep(float(0.35), float(0.82), nrm.y).mul(clamp(uSnow, float(0), float(1))).mul(0.85);
    const alb = mix(darkWet, vec3(0.84, 0.88, 0.94), snowDust);
    const sunVis = sunAt(xz, positionWorld.y);
    const nDot = max(dot(nrm, uSun), float(0));
    const upSky = clamp(nrm.y.mul(0.5).add(0.5), float(0), float(1));
    const skyVis = canopy.skyAt(xz);
    const lit = alb
      .mul(canopy.tintAt(xz))
      .mul(uShadeTint.mul(skyVis).mul(mix(float(0.42), float(0.95), upSky)).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(atmosphere.air(lit, positionWorld) as Vec3, 1);
  })();

  // 2. Embedded bedrock pebble material sampling regional rock lithology + shared noise grain.
  const pebbleMat = new THREE.MeshBasicNodeMaterial();
  pebbleMat.colorNode = Fn(() => {
    const xz = vec2(positionWorld.x, positionWorld.z);
    const bedLayer = int(uBedrockLayer);
    const scanCol = pow(max(sampleScanLayer(false, xz.mul(1.2), bedLayer).rgb, vec3(0.01)), vec3(2.2));
    const grit = texture(noiseTex, xz.mul(2.1)).r;
    const procCol = vec3(0.19, 0.175, 0.155).mul(float(0.75).add(grit.mul(0.42)));
    const stone = mix(procCol, scanCol.mul(vec3(0.78, 0.74, 0.68)), uScanOn).mul(float(1).sub(uWet.mul(0.28)));
    const nrm = normalize(normalWorld);
    const snowDust = smoothstep(float(0.42), float(0.85), nrm.y).mul(clamp(uSnow, float(0), float(1))).mul(0.86);
    const alb = mix(stone, vec3(0.85, 0.89, 0.95), snowDust);
    const sunVis = sunAt(xz, positionWorld.y);
    const nDot = max(dot(nrm, uSun), float(0));
    const skyVis = canopy.skyAt(xz);
    const lit = alb.mul(canopy.tintAt(xz)).mul(uShadeTint.mul(skyVis).mul(0.58).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(atmosphere.air(lit, positionWorld) as Vec3, 1);
  })();

  // 3. 3D bryophyte moss silhouette fuzz material (`MOSS_SCAN_LAYER`, alphaToCoverage shoots + translucent glow).
  const mossFuzzMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
  mossFuzzMat.colorNode = Fn(() => {
    const xz = vec2(positionWorld.x, positionWorld.z);
    const tuftPart = attribute("aTuftPart", "float");
    const isFin = tuftPart.greaterThan(0.5);
    const vUv = uv();
    const finEdge = abs(vUv.x.sub(0.5)).mul(2.0);
    const shootMaskNoise = abs(sin(vUv.x.mul(22.0).add(sin(positionWorld.x.mul(17.0).add(positionWorld.z.mul(13.0))).mul(6.28))));
    const spikyH = float(0.42).add(shootMaskNoise.mul(0.52)).sub(finEdge.mul(0.24));
    const aaY = max(fwidth(vUv.y), float(0.02));
    const finAlpha = smoothstep(spikyH.add(aaY), spikyH.sub(aaY), vUv.y);
    Discard(isFin.and(vUv.y.greaterThan(spikyH.add(aaY))));

    const mossUv = xz.mul(1.8).add(vUv.mul(0.3));
    const mScanRgb = pow(max(sampleScanLayer(false, mossUv, int(MOSS_SCAN_LAYER)).rgb, vec3(0.01)), vec3(2.2));
    const mHeight = sampleScanLayer(true, xz.mul(1.8), int(MOSS_SCAN_LAYER)).b;
    const mProc = vec3(0.11, 0.19, 0.055);
    const mAlb = mix(mProc, mScanRgb, uScanOn);
    const shootGrad = mix(vec3(0.44, 0.58, 0.30), vec3(1.16, 1.38, 0.66), smoothstep(float(0.05), float(0.92), vUv.y));
    const mossTint = mAlb.mul(vec3(0.80, 1.06, 0.56)).mul(float(0.84).add(mHeight.mul(0.32))).mul(select(isFin, shootGrad, vec3(0.74, 0.84, 0.70)));

    const nrm = normalize(normalWorld);
    const snowDust = smoothstep(float(0.45), float(0.88), nrm.y).mul(clamp(uSnow, float(0), float(1))).mul(0.82);
    const alb = mix(mossTint, vec3(0.85, 0.89, 0.95), snowDust);

    const sunVis = sunAt(xz, positionWorld.y);
    const nDot = max(dot(nrm, uSun), float(0));
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fwdGlow = pow(max(dot(viewDir, uSun.negate()), float(0)), float(2.4)).mul(0.65).add(0.22);
    const backlit = alb.mul(vec3(1.22, 1.42, 0.52)).mul(uSunTint).mul(fwdGlow).mul(sunVis).mul(select(isFin, float(0.58), float(0.16)));
    const skyVis = canopy.skyAt(xz);
    const lit = alb.mul(canopy.tintAt(xz)).mul(uShadeTint.mul(skyVis).mul(0.66).add(uSunTint.mul(nDot.mul(sunVis)))).add(backlit);
    return vec4(atmosphere.air(lit, positionWorld) as Vec3, select(isFin, finAlpha, float(1.0)));
  })();

  // 4. Curved bark-hugging shelf-bracket underside contact shadow material (`0` textures).
  const bracketShadowMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  bracketShadowMat.colorNode = Fn(() => {
    const shUv = uv();
    const dx = shUv.x.sub(0.5).div(0.44);
    const dy = shUv.y.sub(0.7).div(0.5);
    const topClip = smoothstep(float(0.98), float(0.84), shUv.y);
    const edgeFade = smoothstep(float(0.0), float(0.22), shUv.x)
      .mul(smoothstep(float(1.0), float(0.78), shUv.x))
      .mul(smoothstep(float(0.0), float(0.25), shUv.y));
    const shadowAlpha = clamp(exp(dx.mul(dx).add(dy.mul(dy)).mul(-1.45)).mul(topClip).mul(edgeFade).mul(0.68), float(0), float(0.68));
    return vec4(vec3(0.0, 0.0, 0.0), shadowAlpha);
  })();

  // 5. Terrain-draped snaking surface roots material (`oak_moss_bark` + `woodland_floor` skirt match).
  const rootMat = new THREE.MeshBasicNodeMaterial();
  rootMat.colorNode = Fn(() => {
    const xz = vec2(positionWorld.x, positionWorld.z);
    const rootBlend = attribute("aRootBlend", "vec2");
    const skirtFade = rootBlend.x;
    const mossMask = rootBlend.y;
    const rUv = uv();
    const barkNoise = texture(noiseTex, vec2(rUv.y.mul(1.8), rUv.x.mul(1.6)).add(xz.mul(0.04)));
    const barkCrest = smoothstep(float(0.32), float(0.06), abs(rUv.y.sub(0.5)));
    const barkUv = vec2(rUv.y.mul(1.6), rUv.x.mul(1.8));
    const barkProc = mix(vec3(0.075, 0.045, 0.028), vec3(0.145, 0.088, 0.052), barkNoise.r);
    const barkScan = pow(max(sampleFloorScan(false, barkUv, int(OAK_MOSS_BARK_LAYER)).rgb, vec3(0.01)), vec3(2.2))
      .mul(vec3(0.76, 0.46, 0.31));
    const barkNrm = sampleFloorScan(true, barkUv, int(OAK_MOSS_BARK_LAYER)).xy.sub(0.5).mul(0.55).mul(float(1).sub(skirtFade)).mul(uFloorScanOn);
    const barkCol = mix(barkProc, barkScan, uFloorScanOn)
      .mul(mix(float(0.86), float(1.18), barkCrest))
      .mul(float(1).sub(uWet.mul(0.24)));

    const mossScan = pow(max(sampleScanLayer(false, xz.mul(1.35), int(MOSS_SCAN_LAYER)).rgb, vec3(0.01)), vec3(2.2));
    const mossCol = mix(vec3(0.095, 0.165, 0.045), mossScan.mul(vec3(0.76, 1.02, 0.56)), uScanOn);
    const soilProc = mix(vec3(0.072, 0.045, 0.028), vec3(0.055, 0.036, 0.022), barkNoise.g);
    const soilScan = pow(max(sampleFloorScan(false, xz.mul(0.68), int(WOODLAND_FLOOR_LAYER)).rgb, vec3(0.004)), vec3(2.2))
      .mul(vec3(0.62, 0.44, 0.30));
    const soilTone = mix(soilProc, soilScan, uFloorScanOn);
    const trunkMoss = mix(barkCol, mossCol, clamp(mossMask.mul(0.42), float(0), float(0.45)));
    const nrm = normalize(normalWorld.add(vec3(barkNrm.x, float(0), barkNrm.y)));
    const snowDust = smoothstep(float(0.42), float(0.86), nrm.y).mul(clamp(uSnow, float(0), float(1))).mul(0.82);
    const alb = mix(mix(trunkMoss, soilTone, skirtFade), vec3(0.85, 0.89, 0.95), snowDust);

    const sunVis = sunAt(xz, positionWorld.y);
    const nDot = max(dot(nrm, uSun), float(0));
    const upSky = clamp(nrm.y.mul(0.5).add(0.5), float(0), float(1));
    const skyVis = canopy.skyAt(xz);
    const lit = alb
      .mul(canopy.tintAt(xz))
      .mul(uShadeTint.mul(skyVis).mul(mix(float(0.40), float(0.95), upSky)).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(atmosphere.air(lit, positionWorld) as Vec3, 1);
  })();

  const twigGeo = makeBranchedStickGeometry(true);
  const barkSlabGeo = makeBarkSlabGeometry();
  const pebbleGeo = makePebbleGeometry();
  const snagGeo = makeBranchedStickGeometry(false);
  const mossTuftGeo = makeMossTuftClusterGeometry();

  const twigMesh = new THREE.InstancedMesh(twigGeo, woodMat, MAX_TWIGS);
  const barkSlabMesh = new THREE.InstancedMesh(barkSlabGeo, woodMat, MAX_BARK_SLABS);
  const pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, MAX_PEBBLES);
  const snagMesh = new THREE.InstancedMesh(snagGeo, woodMat, MAX_SNAGS);
  const mossFuzzMesh = new THREE.InstancedMesh(mossTuftGeo, mossFuzzMat, MAX_MOSS_TUFTS);

  for (const m of [twigMesh, barkSlabMesh, snagMesh]) {
    m.castShadow = true;
    m.receiveShadow = false;
    m.frustumCulled = false;
  }
  for (const m of [pebbleMesh, mossFuzzMesh]) {
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
  }
  twigMesh.name = "biome-litter-twigs";
  barkSlabMesh.name = "biome-litter-bark-slabs";
  pebbleMesh.name = "biome-litter-pebbles";
  snagMesh.name = "biome-litter-snags";
  mossFuzzMesh.name = "biome-litter-moss-fuzz";

  let bracketShadowGeo = new THREE.BufferGeometry();
  const bracketShadowMesh = new THREE.Mesh(bracketShadowGeo, bracketShadowMat);
  bracketShadowMesh.name = "biome-bracket-shadows";
  bracketShadowMesh.castShadow = false;
  bracketShadowMesh.receiveShadow = false;
  bracketShadowMesh.visible = false;

  let surfaceRootsGeo = new THREE.BufferGeometry();
  const surfaceRootsMesh = new THREE.Mesh(surfaceRootsGeo, rootMat);
  surfaceRootsMesh.name = "biome-surface-roots";
  surfaceRootsMesh.castShadow = true;
  surfaceRootsMesh.receiveShadow = false;
  surfaceRootsMesh.visible = false;

  const group = new THREE.Group();
  group.name = "biome-litter";
  group.add(twigMesh, barkSlabMesh, pebbleMesh, snagMesh, mossFuzzMesh, bracketShadowMesh, surfaceRootsMesh);

  let currentSolved: SolvedBiome = opts.solved;
  let focusX = 0;
  let focusZ = 0;
  let fullCounts: BiomeLitterCounts = {
    twigs: 0,
    barkSlabs: 0,
    pebbles: 0,
    snags: 0,
    mossTufts: 0,
    bracketShadows: 0,
    surfaceRoots: 0,
  };

  let inShadowPass = false;
  let clustersEnabled = Boolean(opts.clustersEnabled);
  interface MossRockCand {
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    ny: number;
    nz: number;
    w: number;
  }
  interface CachedMossRockPatch {
    x: number;
    z: number;
    cands: MossRockCand[];
  }
  let cachedMossRockPatches: CachedMossRockPatch[] = [];
  const applyQuality = () => {
    const q = clamp01(qualityScale);
    const apply = (mesh: THREE.InstancedMesh, full: number) => {
      const n = full > 0 && q > 0 ? Math.max(1, Math.min(full, Math.round(full * q))) : 0;
      mesh.count = n;
      mesh.visible = n > 0;
    };
    apply(twigMesh, fullCounts.twigs);
    apply(barkSlabMesh, fullCounts.barkSlabs);
    apply(snagMesh, fullCounts.snags);
    surfaceRootsMesh.visible = q > 0.15 && fullCounts.surfaceRoots > 0;
    if (inShadowPass) {
      pebbleMesh.visible = false;
      mossFuzzMesh.visible = false;
      bracketShadowMesh.visible = false;
    } else {
      apply(pebbleMesh, fullCounts.pebbles);
      apply(mossFuzzMesh, fullCounts.mossTufts);
      bracketShadowMesh.visible = fullCounts.bracketShadows > 0;
    }
  };

  const tmpDummy = new THREE.Object3D();
  const upY = new THREE.Vector3(0, 1, 0);
  const nVec = new THREE.Vector3();
  const qAlign = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();
  const bracketSpeciesIds = new Set(ALL_FLORA_SPECIES.filter((s) => s.archetype === "bracket").map((s) => s.id));
  const deadwoodSpeciesIds = new Set(ALL_FLORA_SPECIES.filter((s) => s.archetype === "deadwood").map((s) => s.id));

  interface WoodyTreeRec {
    idx: number;
    x: number;
    y: number;
    z: number;
    h: number;
    crownR: number;
    crownB: number;
    trunkR: number;
    yaw: number;
    leanX: number;
    leanZ: number;
    distFocus: number;
  }

  const collectWoodyTrees = (solved: SolvedBiome): WoodyTreeRec[] => {
    const woodyTrees: WoodyTreeRec[] = [];
    for (let t = 0; t < solved.treeCount; t++) {
      const o = t * TREE_STRIDE;
      const spIdx = Math.round(solved.trees[o + 3]);
      const sp = opts.treeSpecies?.[spIdx];
      if (sp && /palm/i.test(sp.name)) continue;
      const tx = solved.trees[o];
      const ty = solved.trees[o + 1];
      const tz = solved.trees[o + 2];
      const h = solved.trees[o + 4] > 0 ? solved.trees[o + 4] : (sp?.height ?? 8);
      const crownR = solved.trees[o + 5] > 0 ? solved.trees[o + 5] : (sp?.crownRadius ?? 2.5);
      const crownB = solved.trees[o + 6] >= 0 ? solved.trees[o + 6] : (sp?.crownBase ?? 2.5);
      const trunkR = solved.trees[o + 7] > 0 ? solved.trees[o + 7] : (sp?.trunkRadius ?? 0.25);
      const yaw = solved.trees[o + 8] || 0;
      woodyTrees.push({
        idx: t,
        x: tx,
        y: ty,
        z: tz,
        h,
        crownR,
        crownB,
        trunkR,
        yaw,
        leanX: solved.treeLeans[t * 2] || 0,
        leanZ: solved.treeLeans[t * 2 + 1] || 0,
        distFocus: Math.hypot(tx - focusX, tz - focusZ),
      });
    }
    return woodyTrees;
  };

  const buildBrackets = (solved: SolvedBiome, woodyTrees: readonly WoodyTreeRec[]): number => {
    const shPos: number[] = [];
    const shUv: number[] = [];
    const shIdx: number[] = [];
    let bracketShadows = 0;
    const uSteps = 7;
    const vSteps = 9;

    for (let f = solved.groundFloraCount; f < solved.floraCount; f++) {
      const o = f * FLORA_STRIDE;
      const sp = ALL_FLORA_SPECIES[Math.round(solved.flora[o + 3])];
      if (!sp || !bracketSpeciesIds.has(sp.id)) continue;

      const px = solved.flora[o];
      const py = solved.flora[o + 1];
      const pz = solved.flora[o + 2];
      const scale = solved.flora[o + 4] / Math.max(1e-3, sp.height);

      let bestTree: WoodyTreeRec | null = null;
      let bestDist2 = 16.0;
      for (const tr of woodyTrees) {
        const dx = px - tr.x;
        const dz = pz - tr.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestTree = tr;
        }
      }
      if (!bestTree) continue;

      const relH = py - bestTree.y;
      if (relH <= 0.05 || relH >= 12.0) continue;
      const b = Math.max(0.05, bestTree.crownB);
      const lb = relH < b ? relH - (relH * relH * (1 - 0.32) * 0.5) / b : b * (1 - 0.32) * 0.5 + relH * 0.32;
      const cx = bestTree.x + bestTree.leanX * lb;
      const cz = bestTree.z + bestTree.leanZ * lb;
      const rx = px - cx;
      const rz = pz - cz;
      const rDist = Math.hypot(rx, rz);
      const centerTh = Math.atan2(rz, rx);
      const rSurf = Math.max(bestTree.trunkR * 0.94, rDist) + 0.014;
      const yMin = Math.max(0.04, relH - 0.50 * scale);
      const yMax = relH + 0.04 * scale;

      const pBase = shPos.length / 3;
      const spreadScale = Math.max(0.6, scale);
      for (let iv = 0; iv < vSteps; iv++) {
        const v = iv / (vSteps - 1);
        const yH = yMin + (yMax - yMin) * v;
        const lbY = yH < b ? yH - (yH * yH * (1 - 0.32) * 0.5) / b : b * (1 - 0.32) * 0.5 + yH * 0.32;
        const cxy = bestTree.x + bestTree.leanX * lbY;
        const czy = bestTree.z + bestTree.leanZ * lbY;
        for (let iu = 0; iu < uSteps; iu++) {
          const u = iu / (uSteps - 1);
          const th = centerTh + (u * 2 - 1) * 0.34 * spreadScale;
          shPos.push(cxy + Math.cos(th) * rSurf, bestTree.y + yH, czy + Math.sin(th) * rSurf);
          shUv.push(u, v);
        }
      }
      for (let iv = 0; iv < vSteps - 1; iv++) {
        for (let iu = 0; iu < uSteps - 1; iu++) {
          const a = pBase + iv * uSteps + iu;
          const bIdx = a + uSteps;
          shIdx.push(a, a + 1, bIdx, a + 1, bIdx + 1, bIdx);
        }
      }
      bracketShadows++;
    }

    const nextBracketGeo = new THREE.BufferGeometry();
    nextBracketGeo.setAttribute("position", new THREE.Float32BufferAttribute(shPos, 3));
    nextBracketGeo.setAttribute("uv", new THREE.Float32BufferAttribute(shUv, 2));
    nextBracketGeo.setIndex(shIdx);
    if (shPos.length > 0) nextBracketGeo.computeBoundingSphere();
    bracketShadowGeo.dispose();
    bracketShadowGeo = nextBracketGeo;
    bracketShadowMesh.geometry = nextBracketGeo;
    bracketShadowMesh.visible = bracketShadows > 0;
    return bracketShadows;
  };

  const buildNearField = (solved: SolvedBiome, woodyTrees: readonly WoodyTreeRec[], bracketShadows: number) => {
    const xMin = grid.x0 + 4;
    const xMax = grid.x0 + grid.width - 4;
    const zMin = grid.z0 + 4;
    const zMax = grid.z0 + grid.depth - 4;
    const inBounds = (x: number, z: number) => x >= xMin && x <= xMax && z >= zMin && z <= zMax;

    for (const tr of woodyTrees) {
      (tr as WoodyTreeRec).distFocus = Math.hypot(tr.x - focusX, tr.z - focusZ);
    }

    const cellSeedX = Math.round(focusX / REANCHOR_DIST);
    const cellSeedZ = Math.round(focusZ / REANCHOR_DIST);
    const cellHash = (Math.imul(cellSeedX, 73856093) ^ Math.imul(cellSeedZ, 19349663)) >>> 0;

    // 1. Twigs: inner 18 m foreground trail/corridor ring (`280` cap) + collar rings around nearby trees.
    let twigs = 0;
    const innerTwigCap = Math.min(280, MAX_TWIGS);
    const innerTwigRng = makeRng(seedBase + cellHash + 113);
    for (let a = 0; a < innerTwigCap * 4 && twigs < innerTwigCap; a++) {
      const ang = innerTwigRng() * Math.PI * 2;
      const dist = 1.0 + Math.sqrt(innerTwigRng()) * 17.0;
      const tx = focusX + Math.cos(ang) * dist;
      const tz = focusZ + Math.sin(ang) * dist;
      if (!inBounds(tx, tz)) continue;
      const gn = sampleGridHeightNormal(grid, tx, tz);
      if (gn.normal[1] < 0.74) continue;
      if (waterLevel !== undefined && gn.height <= waterLevel + 0.08) continue;
      const can = sampleCanopyCpu(solved.canopy, tx, tz);
      if (can.shelter < 0.16 && !isBareCell(solved.grassMap, tx, tz)) continue;

      const yaw = innerTwigRng() * Math.PI * 2;
      const sc = 0.54 + innerTwigRng() * 0.88;
      const endH = sampleGridHeightNormal(grid, tx + Math.cos(yaw) * sc, tz - Math.sin(yaw) * sc).height;
      const slopeZ = Math.atan2(endH - gn.height, sc);
      tmpDummy.position.set(tx, gn.height + 0.012, tz);
      tmpDummy.rotation.set((innerTwigRng() - 0.5) * 0.14, yaw, slopeZ + (innerTwigRng() - 0.5) * 0.06);
      tmpDummy.scale.set(sc, 0.8 + innerTwigRng() * 0.45, 0.8 + innerTwigRng() * 0.45);
      tmpDummy.updateMatrix();
      twigMesh.setMatrixAt(twigs++, tmpDummy.matrix);
    }

    const allTwigTrees = woodyTrees.filter((tr) => tr.crownR >= 1.2);
    const nearTwigTrees = allTwigTrees.filter((tr) => tr.distFocus <= FOCUS_RADIUS);
    const activeTwigTrees = nearTwigTrees.length >= 6 ? nearTwigTrees : allTwigTrees;
    if (activeTwigTrees.length > 0 && twigs < MAX_TWIGS) {
      const remTwigs = MAX_TWIGS - twigs;
      const perTreeTwigs = Math.min(14, Math.max(4, Math.floor(remTwigs / activeTwigTrees.length)));
      for (const tr of activeTwigTrees) {
        if (twigs >= MAX_TWIGS) break;
        const trng = makeRng(seedBase + tr.idx * 131 + 17);
        for (let k = 0; k < perTreeTwigs && twigs < MAX_TWIGS; k++) {
          const ang = trng() * Math.PI * 2;
          const dist = tr.trunkR * 1.15 + trng() * Math.max(2.2, tr.crownR * 1.45);
          const tx = tr.x + Math.cos(ang) * dist;
          const tz = tr.z + Math.sin(ang) * dist;
          if (!inBounds(tx, tz)) continue;
          const gn = sampleGridHeightNormal(grid, tx, tz);
          if (gn.normal[1] < 0.72) continue;
          if (waterLevel !== undefined && gn.height <= waterLevel + 0.08) continue;
          const can = sampleCanopyCpu(solved.canopy, tx, tz);
          if (can.shelter < 0.22 && can.litter < 0.16) continue;

          const yaw = trng() * Math.PI * 2;
          const sc = 0.54 + trng() * 0.88;
          const endH = sampleGridHeightNormal(grid, tx + Math.cos(yaw) * sc, tz - Math.sin(yaw) * sc).height;
          const slopeZ = Math.atan2(endH - gn.height, sc);
          tmpDummy.position.set(tx, gn.height + 0.012, tz);
          tmpDummy.rotation.set((trng() - 0.5) * 0.14, yaw, slopeZ + (trng() - 0.5) * 0.06);
          tmpDummy.scale.set(sc, 0.8 + trng() * 0.45, 0.8 + trng() * 0.45);
          tmpDummy.updateMatrix();
          twigMesh.setMatrixAt(twigs++, tmpDummy.matrix);
        }
      }
    }
    twigMesh.instanceMatrix.needsUpdate = true;

    // 2. Curved shredded bark slabs: inner 18 m foreground trail/corridor ring (`340` cap) + root collars.
    let barkSlabs = 0;
    const innerSlabCap = Math.min(340, MAX_BARK_SLABS);
    const innerSlabRng = makeRng(seedBase + cellHash + 227);
    for (let a = 0; a < innerSlabCap * 4 && barkSlabs < innerSlabCap; a++) {
      const ang = innerSlabRng() * Math.PI * 2;
      const dist = 1.0 + Math.sqrt(innerSlabRng()) * 17.0;
      const bx = focusX + Math.cos(ang) * dist;
      const bz = focusZ + Math.sin(ang) * dist;
      if (!inBounds(bx, bz)) continue;
      const gn = sampleGridHeightNormal(grid, bx, bz);
      if (gn.normal[1] < 0.74) continue;
      if (waterLevel !== undefined && gn.height <= waterLevel + 0.08) continue;
      const can = sampleCanopyCpu(solved.canopy, bx, bz);
      if (can.shelter < 0.16 && !isBareCell(solved.grassMap, bx, bz)) continue;

      const yaw = innerSlabRng() * Math.PI * 2;
      tmpDummy.position.set(bx, gn.height + 0.01, bz);
      tmpDummy.rotation.set(gn.normal[2] * 0.8 + (innerSlabRng() - 0.5) * 0.14, yaw, -gn.normal[0] * 0.8 + (innerSlabRng() - 0.5) * 0.14);
      tmpDummy.scale.set(0.5 + innerSlabRng() * 0.88, 0.8 + innerSlabRng() * 0.45, 0.7 + innerSlabRng() * 0.65);
      tmpDummy.updateMatrix();
      barkSlabMesh.setMatrixAt(barkSlabs++, tmpDummy.matrix);
    }

    if (activeTwigTrees.length > 0 && barkSlabs < MAX_BARK_SLABS) {
      const remSlabs = MAX_BARK_SLABS - barkSlabs;
      const perTreeSlabs = Math.min(18, Math.max(5, Math.floor(remSlabs / activeTwigTrees.length)));
      for (const tr of activeTwigTrees) {
        if (barkSlabs >= MAX_BARK_SLABS) break;
        const brng = makeRng(seedBase + tr.idx * 193 + 53);
        for (let k = 0; k < perTreeSlabs && barkSlabs < MAX_BARK_SLABS; k++) {
          const ang = brng() * Math.PI * 2;
          const dist = tr.trunkR * (1.1 + brng() * 3.8);
          const bx = tr.x + Math.cos(ang) * dist;
          const bz = tr.z + Math.sin(ang) * dist;
          if (!inBounds(bx, bz)) continue;
          const gn = sampleGridHeightNormal(grid, bx, bz);
          if (gn.normal[1] < 0.70) continue;
          if (waterLevel !== undefined && gn.height <= waterLevel + 0.08) continue;

          const yaw = brng() * Math.PI * 2;
          tmpDummy.position.set(bx, gn.height + 0.01, bz);
          tmpDummy.rotation.set(gn.normal[2] * 0.8 + (brng() - 0.5) * 0.14, yaw, -gn.normal[0] * 0.8 + (brng() - 0.5) * 0.14);
          tmpDummy.scale.set(0.5 + brng() * 0.88, 0.8 + brng() * 0.45, 0.7 + brng() * 0.65);
          tmpDummy.updateMatrix();
          barkSlabMesh.setMatrixAt(barkSlabs++, tmpDummy.matrix);
        }
      }
    }
    barkSlabMesh.instanceMatrix.needsUpdate = true;

    // 3. Embedded pebbles on bare trail cells, nearby rock collars, and shoreline margins.
    let pebbles = 0;
    const allRockAnchors: { idx: number; x: number; z: number; r: number; dist: number }[] = [];
    for (let r = 0; r < solved.rockCount; r++) {
      const o = r * ROCK_STRIDE;
      const sp = ALL_ROCK_SPECIES[Math.round(solved.rocks[o + 3])];
      if (!sp || (sp.archetype !== "erratic" && sp.archetype !== "cliff" && sp.archetype !== "talus")) continue;
      const rx = solved.rocks[o];
      const rz = solved.rocks[o + 2];
      allRockAnchors.push({ idx: r, x: rx, z: rz, r: Math.max(0.4, solved.rocks[o + 5]), dist: Math.hypot(rx - focusX, rz - focusZ) });
    }
    const nearRocks = allRockAnchors.filter((ra) => ra.dist <= FOCUS_RADIUS);
    const activeRocks = nearRocks.length >= 6 ? nearRocks : allRockAnchors;
    if (activeRocks.length > 0) {
      const rockBudget = Math.floor(MAX_PEBBLES * 0.55);
      const perRock = Math.min(14, Math.max(3, Math.floor(rockBudget / activeRocks.length)));
      for (const ra of activeRocks) {
        if (pebbles >= rockBudget) break;
        const prng = makeRng(seedBase + ra.idx * 179 + 71);
        for (let k = 0; k < perRock && pebbles < rockBudget; k++) {
          const ang = prng() * Math.PI * 2;
          const dist = ra.r * (0.82 + prng() * 1.25);
          const px = ra.x + Math.cos(ang) * dist;
          const pz = ra.z + Math.sin(ang) * dist;
          if (!inBounds(px, pz)) continue;
          const gn = sampleGridHeightNormal(grid, px, pz);
          if (gn.normal[1] < 0.68) continue;
          if (waterLevel !== undefined && gn.height <= waterLevel - 0.04) continue;
          tmpDummy.position.set(px, gn.height - 0.01, pz);
          tmpDummy.rotation.set(prng() * 0.4, prng() * Math.PI * 2, prng() * 0.4);
          tmpDummy.scale.set(0.38 + prng() * 0.44, 0.35 + prng() * 0.38, 0.38 + prng() * 0.44);
          tmpDummy.updateMatrix();
          pebbleMesh.setMatrixAt(pebbles++, tmpDummy.matrix);
        }
      }
    }
    const fPebbleRng = makeRng(seedBase + cellHash + 313);
    const bareRem = MAX_PEBBLES - pebbles;
    const innerPebbleTarget = pebbles + Math.floor(bareRem * 0.40);
    for (let a = 0; a < bareRem * 4 && pebbles < innerPebbleTarget; a++) {
      const ang = fPebbleRng() * Math.PI * 2;
      const dist = 0.8 + Math.sqrt(fPebbleRng()) * 15.2;
      const px = focusX + Math.cos(ang) * dist;
      const pz = focusZ + Math.sin(ang) * dist;
      if (!inBounds(px, pz)) continue;
      const gn = sampleGridHeightNormal(grid, px, pz);
      if (gn.normal[1] < 0.68) continue;
      if (waterLevel !== undefined && gn.height <= waterLevel - 0.04) continue;
      const nearShore = waterLevel !== undefined && gn.height < waterLevel + 0.55;
      if (!nearShore && !isBareCell(solved.grassMap, px, pz)) continue;
      tmpDummy.position.set(px, gn.height - 0.01, pz);
      tmpDummy.rotation.set(fPebbleRng() * 0.4, fPebbleRng() * Math.PI * 2, fPebbleRng() * 0.4);
      tmpDummy.scale.set(0.38 + fPebbleRng() * 0.44, 0.35 + fPebbleRng() * 0.38, 0.38 + fPebbleRng() * 0.44);
      tmpDummy.updateMatrix();
      pebbleMesh.setMatrixAt(pebbles++, tmpDummy.matrix);
    }
    const maxBareTries = (MAX_PEBBLES - pebbles) * 7;
    const fxLo = Math.max(xMin, focusX - FOCUS_RADIUS);
    const fxHi = Math.min(xMax, focusX + FOCUS_RADIUS);
    const fzLo = Math.max(zMin, focusZ - FOCUS_RADIUS);
    const fzHi = Math.min(zMax, focusZ + FOCUS_RADIUS);
    for (let a = 0; a < maxBareTries && pebbles < MAX_PEBBLES; a++) {
      const px = fxLo + fPebbleRng() * Math.max(1, fxHi - fxLo);
      const pz = fzLo + fPebbleRng() * Math.max(1, fzHi - fzLo);
      const gn = sampleGridHeightNormal(grid, px, pz);
      if (gn.normal[1] < 0.68) continue;
      if (waterLevel !== undefined && gn.height <= waterLevel - 0.04) continue;
      const nearShore = waterLevel !== undefined && gn.height < waterLevel + 0.55;
      if (!nearShore && !isBareCell(solved.grassMap, px, pz)) continue;
      tmpDummy.position.set(px, gn.height - 0.01, pz);
      tmpDummy.rotation.set(fPebbleRng() * 0.4, fPebbleRng() * Math.PI * 2, fPebbleRng() * 0.4);
      tmpDummy.scale.set(0.38 + fPebbleRng() * 0.44, 0.35 + fPebbleRng() * 0.38, 0.38 + fPebbleRng() * 0.44);
      tmpDummy.updateMatrix();
      pebbleMesh.setMatrixAt(pebbles++, tmpDummy.matrix);
    }
    pebbleMesh.instanceMatrix.needsUpdate = true;

    // 4. Broken snags & fallen limbs beside nearby tall sheltered canopy trees (`h >= 9 m`).
    let snags = 0;
    const allTallTrees = woodyTrees.filter((tr) => tr.h >= 9.0);
    const nearTallTrees = allTallTrees.filter((tr) => tr.distFocus <= FOCUS_RADIUS);
    const activeTallTrees = nearTallTrees.length >= 4 ? nearTallTrees : allTallTrees;
    if (activeTallTrees.length > 0) {
      const perTreeSnags = Math.min(3, Math.max(1, Math.ceil(MAX_SNAGS / activeTallTrees.length)));
      for (const tr of activeTallTrees) {
        if (snags >= MAX_SNAGS) break;
        const srng = makeRng(seedBase + tr.idx * 223 + 97);
        for (let k = 0; k < perTreeSnags && snags < MAX_SNAGS; k++) {
          const ang = srng() * Math.PI * 2;
          const dist = tr.trunkR + 0.70 + srng() * Math.max(1.8, tr.crownR * 0.85);
          const sx = tr.x + Math.cos(ang) * dist;
          const sz = tr.z + Math.sin(ang) * dist;
          if (!inBounds(sx, sz)) continue;
          const gn = sampleGridHeightNormal(grid, sx, sz);
          if (gn.normal[1] < 0.72) continue;
          if (waterLevel !== undefined && gn.height <= waterLevel + 0.15) continue;
          const can = sampleCanopyCpu(solved.canopy, sx, sz);
          if (can.shelter < 0.32) continue;

          const yaw = srng() * Math.PI * 2;
          const len = 1.15 + srng() * 0.95;
          const radS = 0.62 + srng() * 0.42;
          const endH = sampleGridHeightNormal(grid, sx + Math.cos(yaw) * len, sz - Math.sin(yaw) * len).height;
          const slopeZ = Math.max(-0.35, Math.min(0.35, (endH - gn.height) / Math.max(0.4, len)));
          tmpDummy.position.set(sx, gn.height + 0.025, sz);
          tmpDummy.rotation.set((srng() - 0.5) * 0.12, yaw, Math.atan(slopeZ) + (srng() - 0.5) * 0.07);
          tmpDummy.scale.set(len, radS, radS);
          tmpDummy.updateMatrix();
          snagMesh.setMatrixAt(snags++, tmpDummy.matrix);
        }
      }
    }
    snagMesh.instanceMatrix.needsUpdate = true;

    // 5. 3D bryophyte moss silhouette fuzz on nearby boulders/cliffs and deadwood nurse logs.
    let mossTufts = 0;
    const mossTarget = currentMossAmount >= 0.12 ? Math.round(MAX_MOSS_TUFTS * clamp01(currentMossAmount)) : 0;
    if (mossTarget > 0) {
      const deadLogsAll: { idx: number; dist: number }[] = [];
      for (let f = 0; f < solved.groundFloraCount; f++) {
        const o = f * FLORA_STRIDE;
        const sp = ALL_FLORA_SPECIES[Math.round(solved.flora[o + 3])];
        if (!sp || !deadwoodSpeciesIds.has(sp.id)) continue;
        deadLogsAll.push({ idx: f, dist: Math.hypot(solved.flora[o] - focusX, solved.flora[o + 2] - focusZ) });
      }
      const nearDeadLogs = deadLogsAll.filter((d) => d.dist <= FOCUS_RADIUS);
      const activeDeadLogs = nearDeadLogs.length >= 2 ? nearDeadLogs : deadLogsAll;
      for (const dl of activeDeadLogs) {
        if (mossTufts >= mossTarget) break;
        const f = dl.idx;
        const o = f * FLORA_STRIDE;
        const lx = solved.flora[o];
        const ly = solved.flora[o + 1];
        const lz = solved.flora[o + 2];
        const lh = solved.flora[o + 4];
        const lrad = solved.flora[o + 5];
        const lyaw = solved.flora[o + 6];
        const gn = sampleGridHeightNormal(grid, lx, lz);
        const lrng = makeRng(seedBase + f * 149 + 19);
        for (let k = 0; k < 14 && mossTufts < mossTarget; k++) {
          const u = Math.min(0.94, Math.max(0.06, 0.08 + (k / 13) * 0.84 + (lrng() - 0.5) * 0.04));
          const radOff = ((k % 3) - 1) * 0.36 + (lrng() - 0.5) * 0.22;
          const surf = evalDeadwoodSurface(lx, ly, lz, lh, lrad, lyaw, gn.normal, u, radOff);
          if (waterLevel !== undefined && surf.pos[1] <= waterLevel + 0.14) continue;
          nVec.set(surf.norm[0], surf.norm[1], surf.norm[2]).normalize();
          qAlign.setFromUnitVectors(upY, nVec);
          qSpin.setFromAxisAngle(upY, lrng() * Math.PI * 2);
          tmpDummy.position.set(surf.pos[0], surf.pos[1] - 0.006, surf.pos[2]);
          tmpDummy.quaternion.copy(qAlign).multiply(qSpin);
          tmpDummy.scale.setScalar(0.76 + lrng() * 0.52);
          tmpDummy.updateMatrix();
          mossFuzzMesh.setMatrixAt(mossTufts++, tmpDummy.matrix);
        }
      }

      if (!clustersEnabled && cachedMossRockPatches.length > 0 && mossTufts < mossTarget) {
        const nearPatches: CachedMossRockPatch[] = [];
        for (let i = 0; i < cachedMossRockPatches.length; i++) {
          const p = cachedMossRockPatches[i];
          if (Math.hypot(p.x - focusX, p.z - focusZ) <= FOCUS_RADIUS) {
            nearPatches.push(p);
          }
        }
        const activePatches = nearPatches.length >= 3 ? nearPatches : cachedMossRockPatches;
        const cands: { cx: number; cy: number; cz: number; nx: number; ny: number; nz: number; cdf: number }[] = [];
        let cumWeight = 0;
        for (let pIdx = 0; pIdx < activePatches.length; pIdx++) {
          const patchCands = activePatches[pIdx].cands;
          for (let cIdx = 0; cIdx < patchCands.length; cIdx++) {
            const cd = patchCands[cIdx];
            cumWeight += cd.w;
            cands.push({ cx: cd.cx, cy: cd.cy, cz: cd.cz, nx: cd.nx, ny: cd.ny, nz: cd.nz, cdf: cumWeight });
          }
        }

        const mrng = makeRng(seedBase + (Math.imul(cellSeedX, 19349663) ^ Math.imul(cellSeedZ, 83492791)) + 409);
        const rockTuftsWanted = mossTarget - mossTufts;
        for (let i = 0; i < rockTuftsWanted && cumWeight > 0 && cands.length > 0; i++) {
          const target = mrng() * cumWeight;
          let lo = 0;
          let hi = cands.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cands[mid].cdf < target) lo = mid + 1;
            else hi = mid;
          }
          const cd = cands[lo];
          nVec.set(cd.nx, cd.ny, cd.nz).normalize();
          qAlign.setFromUnitVectors(upY, nVec);
          qSpin.setFromAxisAngle(upY, mrng() * Math.PI * 2);
          tmpDummy.position.set(cd.cx, cd.cy - 0.008, cd.cz);
          tmpDummy.quaternion.copy(qAlign).multiply(qSpin);
          tmpDummy.scale.setScalar(0.84 + mrng() * 0.58);
          tmpDummy.updateMatrix();
          mossFuzzMesh.setMatrixAt(mossTufts++, tmpDummy.matrix);
        }
      }
    }
    mossFuzzMesh.instanceMatrix.needsUpdate = true;

    // 6. Terrain-draped snaking surface roots around nearby mature trunks (`h >= 9 m`, `trunkR >= 0.24`).
    const rPos: number[] = [];
    const rUv: number[] = [];
    const rBlend: number[] = [];
    const rIdx: number[] = [];
    let surfaceRoots = 0;

    const smooth01Num = (e0: number, e1: number, x: number) => {
      const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
      return t * t * (3 - 2 * t);
    };

    const addRootSpline = (
      startX: number,
      startZ: number,
      baseAz: number,
      reach: number,
      startHalfW: number,
      startCrestH: number,
      rings: number,
      phase: number,
      fromFork: boolean,
    ) => {
      const cols = 6;
      const spine: { x: number; z: number; tx: number; tz: number }[] = [];
      let cx = startX;
      let cz = startZ;
      const ds = reach / (rings - 1);
      for (let i = 0; i < rings; i++) {
        const t = i / (rings - 1);
        let az = baseAz + 0.34 * Math.sin(t * Math.PI * 2.1 + phase) + 0.14 * Math.cos(t * Math.PI * 4.3 - phase);
        for (const ra of activeRocks) {
          const dx = cx - ra.x;
          const dz = cz - ra.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 1e-4 && dist < ra.r * 0.92 + 0.35) {
            const awayAz = Math.atan2(dz, dx);
            const diff = Math.atan2(Math.sin(awayAz - az), Math.cos(awayAz - az));
            az += diff * 0.35;
          }
        }
        const dirX = Math.cos(az);
        const dirZ = Math.sin(az);
        spine.push({ x: cx, z: cz, tx: dirX, tz: dirZ });
        cx += dirX * ds;
        cz += dirZ * ds;
      }

      const ringBase = rPos.length / 3;
      for (let i = 0; i < rings; i++) {
        const t = i / (rings - 1);
        const pt = spine[i];
        const px = -pt.tz;
        const pz = pt.tx;
        const tipFade = 1 - smooth01Num(0.84, 1.0, t);
        const halfW = (startHalfW * (1 - 0.82 * Math.pow(t, 0.65)) + 0.022) * (0.4 + 0.6 * tipFade);
        const waveNod = 0.72 + 0.34 * Math.max(0, Math.sin(t * Math.PI * 2.5 + phase));
        const crestH =
          (fromFork ? startCrestH * (1 - Math.pow(t, 0.8)) : startCrestH * Math.pow(1 - t, 1.35)) * waveNod * tipFade;

        for (let c = 0; c < cols; c++) {
          const u = (c / (cols - 1)) * 2 - 1;
          const vx = pt.x + px * u * halfW;
          const vz = pt.z + pz * u * halfW;
          const gy = sampleGridHeightNormal(grid, vx, vz).height;
          const arch = Math.pow(Math.max(0, 1 - u * u), 0.72);
          const vy = gy - 0.03 + (crestH + 0.03) * arch - smooth01Num(0.86, 1.0, t) * 0.014;
          const skirtSoilMix = Math.max(smooth01Num(0.55, 1.0, Math.abs(u)), smooth01Num(0.75, 1.0, t));
          const mossMask =
            Math.max(0, 1 - Math.abs(u) * 1.15) *
            (0.35 + 0.32 * (Math.sin(t * 9 + phase) + 1)) *
            (1 - smooth01Num(0.72, 1.0, t));
          rPos.push(vx, vy, vz);
          rUv.push(t * (reach * 1.4), u * 0.5 + 0.5);
          rBlend.push(skirtSoilMix, mossMask);
        }
      }
      for (let i = 0; i < rings - 1; i++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = ringBase + i * cols + c;
          const b = a + cols;
          rIdx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      return spine;
    };

    const matureAll = woodyTrees.filter((tr) => tr.trunkR >= 0.24 && tr.h >= 9.0);
    const matureNear = matureAll.filter((tr) => tr.distFocus <= FOCUS_RADIUS);
    const rootTrees = (matureNear.length > 0 ? matureNear : matureAll)
      .slice()
      .sort((a, b) => a.distFocus - b.distFocus)
      .slice(0, 20);

    for (const tr of rootTrees) {
      if (!inBounds(tr.x, tr.z)) continue;
      if (waterLevel !== undefined && tr.y <= waterLevel + 0.16) continue;
      const rrng = makeRng(seedBase + tr.idx * 257 + 911);
      const count = tr.trunkR >= 0.55 ? 5 : 4;
      const trScale = clamp01(tr.trunkR / 0.85) * 0.85 + 0.35;
      for (let ri = 0; ri < count; ri++) {
        const az = (ri / count) * Math.PI * 2 + tr.yaw + (rrng() - 0.5) * 0.4;
        const startX = tr.x + Math.cos(az) * Math.max(0.18, tr.trunkR * 0.78);
        const startZ = tr.z + Math.sin(az) * Math.max(0.18, tr.trunkR * 0.78);
        const reach = (1.5 + rrng() * 1.7) * Math.max(0.85, trScale);
        const phase = rrng() * Math.PI * 2;
        const mainHalfW = 0.082 * trScale * (0.85 + rrng() * 0.3);
        const mainCrestH = 0.068 * trScale * (0.85 + rrng() * 0.3);
        const spine = addRootSpline(startX, startZ, az, reach, mainHalfW, mainCrestH, 16, phase, false);
        surfaceRoots++;

        if (ri % 2 === 0 && spine.length > 8) {
          const fk = spine[7];
          const forkSide = ri % 4 === 0 ? 0.55 : -0.55;
          addRootSpline(
            fk.x,
            fk.z,
            Math.atan2(fk.tz, fk.tx) + forkSide,
            reach * 0.48,
            mainHalfW * 0.5,
            mainCrestH * 0.46,
            9,
            phase + 1.9,
            true,
          );
          surfaceRoots++;
        }
      }
    }

    const nextRootsGeo = new THREE.BufferGeometry();
    nextRootsGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
    nextRootsGeo.setAttribute("uv", new THREE.Float32BufferAttribute(rUv, 2));
    nextRootsGeo.setAttribute("aRootBlend", new THREE.Float32BufferAttribute(rBlend, 2));
    nextRootsGeo.setIndex(rIdx);
    if (rPos.length > 0) {
      nextRootsGeo.computeVertexNormals();
      nextRootsGeo.computeBoundingSphere();
    }
    surfaceRootsGeo.dispose();
    surfaceRootsGeo = nextRootsGeo;
    surfaceRootsMesh.geometry = nextRootsGeo;

    fullCounts = { twigs, barkSlabs, pebbles, snags, mossTufts, bracketShadows, surfaceRoots };
    applyQuality();
  };

  const buildRockMossCache = (solved: SolvedBiome) => {
    const xMin = grid.x0 + 4;
    const xMax = grid.x0 + grid.width - 4;
    const zMin = grid.z0 + 4;
    const zMax = grid.z0 + grid.depth - 4;
    const inBounds = (x: number, z: number) => x >= xMin && x <= xMax && z >= zMin && z <= zMax;

    const mossRows: number[] = [];
    const meta: { x: number; z: number; triCount: number }[] = [];
    const probeSlice = new Float32Array(ROCK_STRIDE);

    for (let r = 0; r < solved.rockCount; r++) {
      const o = r * ROCK_STRIDE;
      const sp = ALL_ROCK_SPECIES[Math.round(solved.rocks[o + 3])];
      if (!sp || (sp.archetype !== "erratic" && sp.archetype !== "cliff")) continue;
      const variant = Math.abs(Math.round(solved.rocks[o + 7])) % 3;
      const key = `${sp.archetype}:${sp.scanLayer}:${variant}`;
      let triCount = ROCK_VARIANT_TRI_COUNTS.get(key);
      if (triCount === undefined) {
        for (let k = 0; k < ROCK_STRIDE; k++) probeSlice[k] = solved.rocks[o + k];
        triCount = Math.floor(
          extractRockTrianglesCpu({
            instances: probeSlice,
            species: ALL_ROCK_SPECIES,
            includeArchetypes: ["erratic", "cliff"],
          }).length / 9,
        );
        ROCK_VARIANT_TRI_COUNTS.set(key, triCount);
      }
      for (let k = 0; k < ROCK_STRIDE; k++) mossRows.push(solved.rocks[o + k]);
      meta.push({ x: solved.rocks[o], z: solved.rocks[o + 2], triCount });
    }

    if (mossRows.length === 0) {
      cachedMossRockPatches = [];
      return;
    }

    const tris = extractRockTrianglesCpu({
      instances: Float32Array.from(mossRows),
      species: ALL_ROCK_SPECIES,
      includeArchetypes: ["erratic", "cliff"],
    });
    const nextPatches: CachedMossRockPatch[] = [];
    let t = 0;
    for (let r = 0; r < meta.length; r++) {
      const { x, z, triCount } = meta[r];
      const end = Math.min(tris.length, t + triCount * 9);
      const cands: MossRockCand[] = [];
      for (; t < end; t += 9) {
        const ax = tris[t];
        const ay = tris[t + 1];
        const az = tris[t + 2];
        const bx = tris[t + 3];
        const by = tris[t + 4];
        const bz = tris[t + 5];
        const cxV = tris[t + 6];
        const cyV = tris[t + 7];
        const czV = tris[t + 8];
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cxV - ax;
        const vy = cyV - ay;
        const vz = czV - az;
        const cpx = uy * vz - uz * vy;
        const cpy = uz * vx - ux * vz;
        const cpz = ux * vy - uy * vx;
        const twiceArea = Math.hypot(cpx, cpy, cpz);
        if (twiceArea < 1e-5) continue;
        const nx = cpx / twiceArea;
        const ny = cpy / twiceArea;
        const nz = cpz / twiceArea;
        if (ny <= 0.36) continue;
        const mx = (ax + bx + cxV) / 3;
        const my = (ay + by + cyV) / 3;
        const mz = (az + bz + czV) / 3;
        if (!inBounds(mx, mz)) continue;
        if (waterLevel !== undefined && my <= waterLevel + 0.14) continue;
        const sub = sampleSubstrateCpu(grid, mx, mz);
        if (my <= sub.height + 0.06) continue;
        const can = sampleCanopyCpu(solved.canopy, mx, mz);
        if (sub.moisture < 0.22 && can.shelter < 0.22) continue;
        const w = twiceArea * 0.5 * (ny > 0.38 && ny < 0.88 ? 2.4 : 1.0);
        cands.push({ cx: mx, cy: my, cz: mz, nx, ny, nz, w });
      }
      nextPatches.push({ x, z, cands });
    }
    cachedMossRockPatches = nextPatches;
  };

  const buildFromSolved = (solved: SolvedBiome) => {
    currentSolved = solved;
    buildRockMossCache(solved);
    const woodyTrees = collectWoodyTrees(solved);
    const bracketShadows = buildBrackets(solved, woodyTrees);
    buildNearField(solved, woodyTrees, bracketShadows);
  };

  buildFromSolved(opts.solved);

  return {
    object: group,
    ready,
    get counts() {
      return fullCounts;
    },
    setQuality(scale) {
      qualityScale = clamp01(scale);
      applyQuality();
    },
    setShadowPass(active) {
      inShadowPass = Boolean(active);
      applyQuality();
    },
    setClustersEnabled(enabled) {
      const next = Boolean(enabled);
      if (next === clustersEnabled) return;
      clustersEnabled = next;
      if (disposed) return;
      const woodyTrees = collectWoodyTrees(currentSolved);
      buildNearField(currentSolved, woodyTrees, fullCounts.bracketShadows);
    },
    updateCamera(x, z) {
      if (disposed || !Number.isFinite(x) || !Number.isFinite(z)) return;
      if (Math.hypot(x - focusX, z - focusZ) < REANCHOR_DIST) return;
      focusX = x;
      focusZ = z;
      const woodyTrees = collectWoodyTrees(currentSolved);
      buildNearField(currentSolved, woodyTrees, fullCounts.bracketShadows);
    },
    updateLights(sun, sunTint, shadeTint, wetness, snow = 0, mossAmount) {
      uSun.value.copy(sun).normalize();
      uSunTint.value.copy(sunTint);
      uShadeTint.value.copy(shadeTint);
      uWet.value = clamp01(wetness);
      uSnow.value = clamp01(snow);
      if (mossAmount !== undefined) currentMossAmount = clamp01(mossAmount);
    },
    rebuild(solved) {
      if (disposed) return;
      buildFromSolved(solved);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (placeholdersOwned) {
        placeholders.albedo.dispose();
        placeholders.normal.dispose();
        placeholdersOwned = false;
      }
      if (floorPlaceholdersOwned) {
        floorPlaceholders.albedo.dispose();
        floorPlaceholders.normal.dispose();
        floorPlaceholdersOwned = false;
      }
      scanLease?.release();
      scanLease = null;
      floorScanLease?.release();
      floorScanLease = null;
      twigMesh.dispose();
      barkSlabMesh.dispose();
      pebbleMesh.dispose();
      snagMesh.dispose();
      mossFuzzMesh.dispose();
      twigGeo.dispose();
      barkSlabGeo.dispose();
      pebbleGeo.dispose();
      snagGeo.dispose();
      mossTuftGeo.dispose();
      bracketShadowGeo.dispose();
      surfaceRootsGeo.dispose();
      woodMat.dispose();
      pebbleMat.dispose();
      mossFuzzMat.dispose();
      bracketShadowMat.dispose();
      rootMat.dispose();
    },
  };
}
