// Photogrammetry Nanite River Cove Proof-of-Concept (`/lab/photogrammetry.html`).
// Feeds 8 real CC0 Poly Haven photogrammetry scans (2.96M unique source triangles /
// 5.88M DAG triangles) through `webgpu-clusters` `ClusterRenderer` (UV-mapped PBR +
// analytic Cotangent Frame, zero extra bindings), framed by 100% full-3D `Cambium`
// rim old-growth trees, `webgpu-flora` understory, planar-reflective emerald cove water,
// Hillaire volumetric sky/clouds, and `createBiomePostPipeline`.
//
// Imports `webgpu-biome` strictly through `../src/index.ts`.

import * as THREE from "three/webgpu";
import {
  Fn,
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  floor,
  fract,
  int,
  ivec2,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  screenCoordinate,
  select,
  smoothstep,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  type ClusterInstanceTransform,
  type ClusterRockMaterial,
  ClusterRenderer,
  extractCoarsestCmeshGeometry,
  parseCmesh,
} from "webgpu-clusters";
import { FLORA_SPECIES, createFlora } from "webgpu-flora";
import { initWebGpuRenderer } from "webgpu-stage";
import { ALL_SPECIES, type TreeInstance, createTreesAsync } from "webgpu-trees";
import {
  type BiomePostPipeline,
  type BiomePostShadowView,
  type CloudFormationId,
  type SkyPresetId,
  createBiomePostPipeline,
  createEndlessVolumetricSky,
  makeSharedNoiseTexture,
} from "../src/index.ts";

interface ManifestBounds {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  rootSphere: [number, number, number, number];
}

interface ManifestAsset {
  id: string;
  layer: number;
  source?: string;
  sourceLabel?: string;
  cmesh: string;
  cmeshBytes: number;
  diff: string;
  nor: string;
  arm: string;
  sourceTriangles: number;
  totalDagTriangles: number;
  dagLevels: number;
  clusterCount: number;
  vertexCount: number;
  hasUvs: boolean;
  bounds: ManifestBounds;
}

interface ShotSpec {
  id: string;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  debugClusters?: boolean;
}

interface MoodSpec {
  id: string;
  label: string;
  skyPreset: SkyPresetId;
  formation: CloudFormationId;
  sunDir: [number, number, number];
  sunTint: [number, number, number];
  shadeTint: [number, number, number];
  sunIntensity: number;
  coverage: number;
  wetness: number;
}

const BASE_URL = "./assets/photogrammetry";
const TEX_SIZE = 1024;
const MIP_LEVELS = 11; // 1024 -> 1

const SHOTS: readonly ShotSpec[] = [
  {
    id: "01-cove-hero",
    label: "1 · Cove Hero",
    pos: [0.5, 4.4, 34.0],
    target: [-2.0, 6.2, -52.0],
  },
  {
    id: "02-cliff-closeup",
    label: "2 · Cliff & Log",
    pos: [-4.5, 4.1, 16.0],
    target: [-16.2, 2.2, 0.5],
  },
  {
    id: "03-rim-overlook",
    label: "3 · Rim Overlook",
    pos: [4.5, 20.5, 48.0],
    target: [-2.5, 6.8, -46.0],
  },
  {
    id: "04-nanite-clusters",
    label: "4 · Nanite Clusters",
    pos: [0.5, 4.4, 34.0],
    target: [-2.0, 6.2, -52.0],
    debugClusters: true,
  },
  {
    id: "05-ai-3d-assets",
    label: "5 · AI 3-Way Gallery",
    pos: [-0.8, 5.4, 134.5],
    target: [-0.6, 2.1, 160.0],
  },
  {
    id: "06-ai-closeup",
    label: "6 · AI Close-Up",
    pos: [-8.6, 2.7, 144.8],
    target: [-8.2, 2.1, 157.8],
  },
];

const MOODS: readonly MoodSpec[] = [
  {
    id: "golden-hour",
    label: "Golden Hour",
    skyPreset: "golden-cumulus",
    formation: "fair-cumulus",
    sunDir: normalizeVec([-0.54, 0.34, -0.77]),
    sunTint: [1.65, 1.06, 0.64],
    shadeTint: [0.24, 0.31, 0.46],
    sunIntensity: 1.95,
    coverage: 0.46,
    wetness: 0.16,
  },
  {
    id: "morning-sun",
    label: "Morning Sun",
    skyPreset: "daylight-summer",
    formation: "fair-cumulus",
    sunDir: normalizeVec([0.52, 0.54, -0.66]),
    sunTint: [1.38, 1.28, 1.12],
    shadeTint: [0.30, 0.42, 0.62],
    sunIntensity: 1.65,
    coverage: 0.42,
    wetness: 0.18,
  },
  {
    id: "overcast-pacific",
    label: "Overcast Pacific",
    skyPreset: "silver-lining",
    formation: "stratocumulus-sea",
    sunDir: normalizeVec([-0.38, 0.46, -0.80]),
    sunTint: [1.05, 1.08, 1.14],
    shadeTint: [0.38, 0.45, 0.54],
    sunIntensity: 1.05,
    coverage: 0.68,
    wetness: 0.52,
  },
];

function normalizeVec(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function hash1(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/** Smooth cove terrain floor height (only visible under emerald water & behind cliff rims). */
function coveFloorY(x: number, z: number): number {
  const channelCenter = Math.sin(z * 0.022) * 8.0;
  const dist = Math.abs(x - channelCenter);
  const riverBed = -2.6 + Math.sin(x * 0.18 + z * 0.11) * 0.35 + Math.cos(z * 0.07) * 0.25;
  if (dist < 14.0) return riverBed;
  const t = Math.min(1, (dist - 14.0) / 22.0);
  const bankLift = t * t * (3 - 2 * t) * 26.0;
  // Back wall rises behind the headwall so rim forest sits cleanly up on the canyon lip.
  const headDist = Math.max(0, -z - 84.0);
  const headLift = Math.min(34.0, (headDist / 26.0) * 30.0);
  return Math.max(riverBed + bankLift, headLift > 0 ? riverBed + 4.0 + headLift : -99);
}

function coveNormal(x: number, z: number): THREE.Vector3 {
  const eps = 1.0;
  const hL = coveFloorY(x - eps, z);
  const hR = coveFloorY(x + eps, z);
  const hD = coveFloorY(x, z - eps);
  const hU = coveFloorY(x, z + eps);
  return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
}

async function loadImagePixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed loading ${url}: HTTP ${res.status}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, size, size);
  bmp.close();
  return ctx.getImageData(0, 0, size, size).data;
}

/** Downsample RGBA8 `src` (w x w) to `w/2 x w/2` box mip (renormalizes XY if `isNormal`). */
function downsampleMip(src: Uint8Array<ArrayBuffer>, w: number, isNormal: boolean): Uint8Array<ArrayBuffer> {
  const nw = Math.max(1, w >> 1);
  const out = new Uint8Array(new ArrayBuffer(nw * nw * 4));
  for (let y = 0; y < nw; y++) {
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const sx = Math.min(w - 1, x * 2 + dx);
          const sy = Math.min(w - 1, y * 2 + dy);
          const o = (sy * w + sx) * 4;
          r += src[o];
          g += src[o + 1];
          b += src[o + 2];
          a += src[o + 3];
        }
      }
      const dst = (y * nw + x) * 4;
      if (isNormal) {
        let nx = r * 0.25 / 127.5 - 1;
        let ny = g * 0.25 / 127.5 - 1;
        const len = Math.hypot(nx, ny);
        if (len > 1.0) {
          nx /= len;
          ny /= len;
        }
        out[dst] = Math.round((nx * 0.5 + 0.5) * 255);
        out[dst + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      } else {
        out[dst] = Math.round(r * 0.25);
        out[dst + 1] = Math.round(g * 0.25);
        out[dst + 2] = Math.round(b * 0.25);
      }
      if (isNormal) out[dst + 2] = Math.round(b * 0.25);
      out[dst + 3] = Math.round(a * 0.25);
    }
  }
  return out;
}

async function buildPhotogrammetryTextureArrays(
  device: GPUDevice,
  assets: readonly ManifestAsset[],
): Promise<{ albArray: GPUTexture; nrmArray: GPUTexture }> {
  const layers = assets.length;
  const albArray = device.createTexture({
    label: "photogrammetry-albedo-rough-array",
    size: [TEX_SIZE, TEX_SIZE, layers],
    mipLevelCount: MIP_LEVELS,
    format: "rgba8unorm",
    usage: 0x04 | 0x02, // TEXTURE_BINDING | COPY_DST
  });
  const nrmArray = device.createTexture({
    label: "photogrammetry-normal-ao-array",
    size: [TEX_SIZE, TEX_SIZE, layers],
    mipLevelCount: MIP_LEVELS,
    format: "rgba8unorm",
    usage: 0x04 | 0x02, // TEXTURE_BINDING | COPY_DST
  });

  await Promise.all(
    assets.map(async (asset, layer) => {
      const [diff, nor, arm] = await Promise.all([
        loadImagePixels(`${BASE_URL}/${asset.diff}`, TEX_SIZE),
        loadImagePixels(`${BASE_URL}/${asset.nor}`, TEX_SIZE),
        loadImagePixels(`${BASE_URL}/${asset.arm}`, TEX_SIZE),
      ]);

      let albLevel: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(TEX_SIZE * TEX_SIZE * 4));
      let nrmLevel: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(TEX_SIZE * TEX_SIZE * 4));
      for (let p = 0; p < TEX_SIZE * TEX_SIZE; p++) {
        const o = p * 4;
        albLevel[o] = diff[o];
        albLevel[o + 1] = diff[o + 1];
        albLevel[o + 2] = diff[o + 2];
        albLevel[o + 3] = arm[o + 1]; // linear roughness (ARM.g)

        nrmLevel[o] = nor[o];
        nrmLevel[o + 1] = nor[o + 1];
        nrmLevel[o + 2] = arm[o]; // linear AO (ARM.r)
        nrmLevel[o + 3] = 255;
      }

      let w = TEX_SIZE;
      for (let mip = 0; mip < MIP_LEVELS; mip++) {
        device.queue.writeTexture(
          { texture: albArray, mipLevel: mip, origin: [0, 0, layer] },
          albLevel as Uint8Array<ArrayBuffer>,
          { bytesPerRow: w * 4, rowsPerImage: w },
          [w, w, 1],
        );
        device.queue.writeTexture(
          { texture: nrmArray, mipLevel: mip, origin: [0, 0, layer] },
          nrmLevel as Uint8Array<ArrayBuffer>,
          { bytesPerRow: w * 4, rowsPerImage: w },
          [w, w, 1],
        );
        if (w === 1) break;
        albLevel = downsampleMip(albLevel, w, false);
        nrmLevel = downsampleMip(nrmLevel, w, true);
        w = Math.max(1, w >> 1);
      }
    }),
  );

  return { albArray, nrmArray };
}

function packMatId(layer: number, seed01: number): number {
  const s = Math.max(0, Math.min(255, Math.round(seed01 * 255)));
  return (layer & 0xff) | (s << 8);
}

/**
 * Art-direct a dramatic interlocking ~220 m photogrammetry canyon & emerald river cove
 * using exact real-world AABB extents from `manifest.json`. Zero bare heightfield cliffs!
 */
function buildCoveInstances(assets: readonly ManifestAsset[]): {
  instances: ClusterInstanceTransform[];
  sourceTriTotal: number;
} {
  const byId = new Map(assets.map((a, idx) => [a.id, { asset: a, meshId: idx }]));
  const instances: ClusterInstanceTransform[] = [];
  let sourceTriTotal = 0;

  const push = (
    id: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    sx: number,
    sy: number,
    sz: number,
    seed01: number,
    pitch = 0,
    roll = 0,
  ) => {
    const entry = byId.get(id);
    if (!entry) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
    instances.push({
      x,
      y,
      z,
      matrix: Array.from(m.elements),
      meshId: entry.meshId,
      materialId: packMatId(entry.meshId, seed01),
    });
    sourceTriTotal += entry.asset.sourceTriangles;
  };

  // 1) Towering Left & Right Interlocking Photogrammetry Cliff Walls (coastal_cliff_01: 92x10.3x11 m)
  // Stack 3 staggered tiers rising from y = -4 m up to ~38 m along both sides of the cove!
  const leftWallXs = [-25, -31, -39];
  const rightWallXs = [25, 31, 39];
  for (let tier = 0; tier < 3; tier++) {
    const baseY = -3.8 + tier * 9.6;
    const sy = 1.28 + tier * 0.14;
    const zShift = tier * 18.0;
    for (const zCenter of [-68, -2, 62]) {
      const curveL = Math.sin((zCenter + zShift) * 0.022) * 8.0;
      push(
        "coastal_cliff_01",
        leftWallXs[tier] + curveL - (hash1(tier * 13 + zCenter) - 0.5) * 2.5,
        baseY,
        zCenter + zShift * 0.35,
        Math.PI * 0.5 + (hash1(tier * 7 + zCenter) - 0.5) * 0.12,
        0.95,
        sy,
        1.65,
        hash1(tier * 29 + zCenter),
      );
      push(
        "coastal_cliff_01",
        rightWallXs[tier] + curveL + (hash1(tier * 17 + zCenter) - 0.5) * 2.5,
        baseY,
        zCenter - zShift * 0.35,
        -Math.PI * 0.5 + (hash1(tier * 11 + zCenter) - 0.5) * 0.12,
        0.95,
        sy,
        1.65,
        hash1(tier * 31 + zCenter),
      );
    }
  }

  // Plug foreground left/right cove walls & close-up angles with extra fractured `rock_face_01`/`02`
  // so zero dark gaps or backfaces ever peek through!
  for (const [fx, fy, fz, fyaw, fs] of [
    [-22.0, -1.5, 22.0, 1.52, 2.8],
    [-21.5, 4.5, 16.0, 1.38, 3.0],
    [-20.5, -1.2, 10.5, 1.48, 2.7],
    [-22.5, 6.2, 2.5, 1.42, 3.2],
    [22.5, -1.5, 20.0, -1.55, 2.9],
    [21.8, 4.8, 8.0, -1.42, 3.0],
    [23.2, -1.2, -2.0, -1.48, 2.8],
    [22.8, 5.2, -14.0, -1.35, 3.1],
    [-19.8, -1.2, -24.0, 1.45, 3.0],
    [-21.5, 5.8, -32.0, 1.36, 3.2],
    [20.8, -1.2, -40.0, -1.40, 3.1],
    [2.0, -3.5, -88.0, 0.04, 4.6],
    [-11.0, -3.0, -86.0, 0.22, 4.4],
    [13.0, -3.0, -87.0, -0.18, 4.4],
    [30.0, 18.0, 12.0, -1.52, 3.2],
    [34.0, 19.0, -18.0, -1.44, 3.4],
    [29.0, 17.0, 36.0, -1.56, 3.2],
  ] as const) {
    push(fs > 3.0 ? "rock_face_02" : "rock_face_01", fx, fy, fz, fyaw, fs, fs * 1.15, fs, hash1(fx * 13 + fz * 7));
  }

  // 2) Overhanging Buttresses framing the cove bends (coastal_cliff_02: 40.9x10x8.6 m)
  const buttressSpecs: Array<[number, number, number, number, number, number, number]> = [
    [-21, -2.5, -18, 1.38, 1.05, 1.9, 1.5],
    [22, -2.5, -34, -1.32, 1.05, 2.0, 1.5],
    [-24, 9.0, -48, 1.48, 1.15, 2.2, 1.6],
    [24, 8.5, -6, -1.45, 1.12, 2.1, 1.6],
    [-25, 15.0, 8, 1.55, 1.10, 2.0, 1.5],
    [26, 14.0, -64, -1.40, 1.18, 2.3, 1.7],
    // Canyon Headwall Monoliths closing the far cove horizon with a dramatic sunlit notch!
    [-22, -3.0, -96, 0.28, 1.25, 3.2, 2.2],
    [24, -3.0, -102, -0.32, 1.30, 3.6, 2.4],
    [0, -4.0, -118, 0.08, 1.55, 4.1, 2.5],
    [-36, 12.0, -108, 0.45, 1.35, 3.3, 2.1],
    [38, 14.0, -112, -0.42, 1.35, 3.5, 2.2],
  ];
  for (let i = 0; i < buttressSpecs.length; i++) {
    const [bx, by, bz, yaw, sx, sy, sz] = buttressSpecs[i];
    push("coastal_cliff_02", bx, by, bz, yaw, sx, sy, sz, hash1(200 + i * 19));
  }

  // 3) High-detail angular fractured cliff faces (`rock_face_01` & `rock_face_02`) along close hero sightlines!
  for (let i = 0; i < 34; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = 28 - i * 3.8 + (hash1(400 + i) - 0.5) * 2.5;
    const curve = Math.sin(z * 0.022) * 8.0;
    const x = curve + side * (17.5 + hash1(500 + i) * 7.0);
    const y = -1.8 + (i % 3) * 3.2 + hash1(600 + i) * 2.2;
    const isFace1 = i % 2 === 0;
    const s = isFace1 ? 1.55 + hash1(700 + i) * 1.1 : 2.35 + hash1(700 + i) * 1.5;
    const yaw = side < 0 ? Math.PI * 0.5 + (hash1(800 + i) - 0.5) * 0.65 : -Math.PI * 0.5 + (hash1(800 + i) - 0.5) * 0.65;
    push(isFace1 ? "rock_face_01" : "rock_face_02", x, y, z, yaw, s, s * (1.05 + hash1(850 + i) * 0.35), s, hash1(900 + i));
  }

  // Hero close-up rock wall right behind Camera 2 (Cliff & Nurse-Log Close-Up at z ~ -4..-10, x ~ -19)
  push("rock_face_01", -17.8, -0.8, -3.5, 1.32, 2.3, 2.5, 2.2, 0.31);
  push("rock_face_02", -19.2, 2.4, -10.0, 1.18, 3.1, 3.2, 2.8, 0.67);
  push("rock_face_01", -16.8, -1.0, 5.8, 1.52, 2.1, 2.2, 2.0, 0.44);

  // 4) Terraced wet shoreline rock shelves (`coast_land_rocks_02`: 4.9x1.4x10.5 m)
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = 36 - i * 5.2;
    const curve = Math.sin(z * 0.022) * 8.0;
    const x = curve + side * (11.5 + hash1(1000 + i) * 5.5);
    const s = 1.15 + hash1(1100 + i) * 0.85;
    push(
      "coast_land_rocks_02",
      x,
      -0.95 + hash1(1200 + i) * 0.75,
      z,
      (side < 0 ? 0.15 : -0.15) + (hash1(1300 + i) - 0.5) * 0.45,
      s,
      s * (1.0 + hash1(1350 + i) * 0.45),
      s * 1.1,
      hash1(1400 + i),
    );
  }

  // 5) Submerged & emergent photogrammetry river boulders (`boulder_01`: 1.27x1.0x1.83 m)
  for (let i = 0; i < 42; i++) {
    const z = 30 - i * 3.0 + (hash1(1500 + i) - 0.5) * 1.8;
    const curve = Math.sin(z * 0.022) * 8.0;
    const lat = (hash1(1600 + i) * 2 - 1) * 11.5;
    const x = curve + lat;
    const s = 0.85 + hash1(1700 + i) * 1.85;
    const emergent = hash1(1800 + i) > 0.35;
    const y = emergent ? -0.45 - hash1(1850 + i) * 0.35 : -1.55 - hash1(1850 + i) * 0.55;
    push(
      "boulder_01",
      x,
      y,
      z,
      hash1(1900 + i) * Math.PI * 2,
      s,
      s * (0.78 + hash1(1950 + i) * 0.36),
      s,
      hash1(2000 + i),
    );
  }

  // 6) Hero Foreground Fallen Nurse Logs (`dead_tree_trunk`) & Old-Growth Stumps (`tree_stump_01`)
  push("dead_tree_trunk", -11.8, 0.38, 1.5, 0.62, 3.3, 3.6, 3.6, 0.22, -0.05, 0.08);
  push("dead_tree_trunk", -14.2, 0.55, 8.8, 1.18, 2.8, 3.1, 3.1, 0.71, 0.04, -0.06);
  push("dead_tree_trunk", 11.5, 0.32, -8.2, -0.78, 3.2, 3.4, 3.4, 0.49, 0.02, -0.09);
  push("dead_tree_trunk", 12.6, 0.42, -26.5, -1.25, 3.4, 3.6, 3.6, 0.83, -0.04, 0.05);
  push("tree_stump_01", -13.6, 0.45, 5.2, 0.45, 2.3, 2.4, 2.3, 0.33);
  push("tree_stump_01", -12.4, 0.25, -4.6, 2.1, 1.8, 1.9, 1.8, 0.58);
  push("tree_stump_01", 12.2, 0.35, -12.8, 1.15, 2.2, 2.3, 2.2, 0.74);
  push("tree_stump_01", -14.8, 0.55, 16.5, 3.7, 2.0, 2.1, 2.0, 0.14);

  // 7) In-scene TRELLIS.2-4B hero assets (sunk cleanly below water/shore so zero floating bases!)
  push("t2_basalt_column_cliff", 15.2, 2.4, -12.0, -Math.PI * 0.55, 14.9, 14.9, 14.9, 0.31);
  push("t2_basalt_column_cliff", -16.8, 2.0, -1.5, Math.PI * 0.48, 10.1, 10.1, 10.1, 0.62);
  push("t2_waterfall_basalt_ledge", -10.8, 0.65, 12.2, 0.45, 6.2, 6.2, 6.2, 0.44);
  push("t2_mossy_nurse_log_arch", -11.4, 0.82, 5.2, 0.38, 6.8, 6.8, 6.8, 0.72, 0.0, -0.06);
  push("t2_mossy_boulder_cluster", 7.8, 0.28, 14.5, 0.65, 4.2, 4.2, 4.2, 0.53);

  return { instances, sourceTriTotal };
}

function buildRimTrees(): { trees: TreeInstance[]; species: typeof ALL_SPECIES[number][] } {
  const names = ["Douglas fir", "Western red cedar", "Sitka spruce", "Red alder", "Sycamore maple"];
  const species = names.map((n) => {
    const sp = ALL_SPECIES.find((s) => s.name === n);
    if (!sp) throw new Error(`Missing species: ${n}`);
    return sp;
  });

  const trees: TreeInstance[] = [];
  // Crown the upper photogrammetry cliff rims + distant headwall so full 3D Cambium needles frame the sky!
  for (let i = 0; i < 115; i++) {
    const side = i < 90 ? (i % 2 === 0 ? -1 : 1) : 0;
    const h0 = hash1(3000 + i * 7);
    const h1 = hash1(3100 + i * 11);
    const h2 = hash1(3200 + i * 13);
    let x: number, z: number, y: number;
    if (side !== 0) {
      z = 48 - (i % 45) * 3.4 + (h0 - 0.5) * 3.5;
      const curve = Math.sin(z * 0.022) * 8.0;
      x = curve + side * (28.0 + h1 * 22.0);
      y = 17.5 + Math.min(8, (Math.abs(x - curve) - 27) * 0.3) + h2 * 3.5;
    } else {
      x = (h0 - 0.5) * 90.0;
      z = -98.0 - h1 * 28.0;
      y = 10.5 + h2 * 4.0;
    }
    const spIdx = h0 < 0.36 ? 0 : h0 < 0.60 ? 1 : h0 < 0.78 ? 2 : h0 < 0.90 ? 3 : 4;
    const sp = species[spIdx];
    const sz = 0.72 + h2 * 0.52;
    trees.push({
      x,
      y,
      z,
      species: spIdx,
      height: sp.height * sz,
      crownRadius: sp.crownRadius * sz,
      crownBase: sp.crownBase * sz,
      trunkRadius: sp.trunkRadius * sz,
      seed: (4200 + i * 37) >>> 0,
    });
  }

  // Lower mossy cove bank alders/maples tucked cleanly into shoreline rock benches!
  const bankSpots: Array<[number, number, number, number]> = [
    [-15.2, 0.35, 19.5, 3],
    [15.8, 0.35, 14.0, 4],
    [-16.4, 0.45, -18.5, 3],
    [16.2, 0.40, -22.0, 4],
    [-17.2, 0.50, -44.0, 1],
    [16.8, 0.50, -48.0, 2],
    [-15.8, 0.45, -68.0, 3],
    [17.5, 0.55, -72.0, 0],
  ];
  for (let i = 0; i < bankSpots.length; i++) {
    const [bx, by, bz, spIdx] = bankSpots[i];
    const sp = species[spIdx];
    const sz = 0.68 + hash1(3900 + i) * 0.28;
    trees.push({
      x: bx,
      y: by,
      z: bz,
      species: spIdx,
      height: sp.height * sz,
      crownRadius: sp.crownRadius * sz,
      crownBase: sp.crownBase * sz,
      trunkRadius: sp.trunkRadius * sz,
      seed: (9000 + i * 41) >>> 0,
    });
  }

  return { trees, species };
}

function buildFloraInstances(): { packed: Float32Array; species: typeof FLORA_SPECIES[keyof typeof FLORA_SPECIES][] } {
  const species = [FLORA_SPECIES.swordFern, FLORA_SPECIES.ladyFern, FLORA_SPECIES.forestSedge];
  const rows: number[] = [];
  // Dense hero foreground fern/sedge pockets tucked around the nurse logs, stumps & wet rock ledges!
  for (let i = 0; i < 420; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const h0 = hash1(5000 + i * 3);
    const h1 = hash1(5100 + i * 5);
    const h2 = hash1(5200 + i * 7);
    const z = i < 160 ? -12 + h0 * 32 : -76 + h0 * 112;
    const curve = Math.sin(z * 0.022) * 8.0;
    const x = curve + side * (11.6 + h1 * 7.8);
    if (x > -10.5 && x < -1.0 && z > 7.0 && z < 20.0) continue;
    const y = 0.12 + Math.max(0, (Math.abs(x - curve) - 12.2) * 0.25) + h2 * 0.25;
    const spIdx = h2 < 0.45 ? 0 : h2 < 0.78 ? 1 : 2;
    const scale = 0.65 + h1 * 0.68;
    rows.push(x, y, z, spIdx, scale, h0 * Math.PI * 2, (h2 - 0.5) * 0.22, 60000 + i * 13);
  }
  return { packed: new Float32Array(rows), species };
}

function buildCoveFloorMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(240, 260, 96, 104);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) - 22;
    pos.setZ(i, z);
    pos.setY(i, coveFloorY(x, z));
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicNodeMaterial({
    color: new THREE.Color("#2a3122"),
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "cove-floor-bed";
  mesh.receiveShadow = true;
  return mesh;
}

/** Place the 3-way comparison gallery (Poly Haven vs Hunyuan3D-2.1 vs TRELLIS.2-4B) on a sunlit flat apron at z = 160. */
function buildAiGalleryInstances(allAssets: readonly ManifestAsset[]): {
  instances: ClusterInstanceTransform[];
  sourceTriTotal: number;
} {
  const byId = new Map(allAssets.map((a, idx) => [a.id, { asset: a, meshId: idx }]));
  const instances: ClusterInstanceTransform[] = [];
  let sourceTriTotal = 0;

  const placeSeated = (
    id: string,
    x: number,
    z: number,
    targetSizeM: number,
    fitAxis: "height" | "maxXZ" | "max",
    yaw = 0,
    seed01 = 0.5,
    sinkFrac = 0.0,
    pitch = 0,
    roll = 0,
  ) => {
    const entry = byId.get(id);
    if (!entry) return;
    const { size, min, max } = entry.asset.bounds;
    const dim =
      fitAxis === "height"
        ? Math.max(0.05, size[1])
        : fitAxis === "maxXZ"
          ? Math.max(0.05, Math.max(size[0], size[2]))
          : Math.max(0.05, Math.max(size[0], size[1], size[2]));
    const s = targetSizeM / dim;
    const cx = (min[0] + max[0]) * 0.5;
    const cz = (min[2] + max[2]) * 0.5;
    const sinkY = size[1] * s * sinkFrac;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ"));
    const centerOff = new THREE.Vector3(-cx * s, -min[1] * s - sinkY, -cz * s).applyQuaternion(q);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x + centerOff.x, centerOff.y, z + centerOff.z),
      q,
      new THREE.Vector3(s, s, s),
    );
    instances.push({
      x,
      y: 0,
      z,
      matrix: Array.from(m.elements),
      meshId: entry.meshId,
      materialId: packMatId(entry.meshId, seed01),
    });
    sourceTriTotal += entry.asset.sourceTriangles;
  };

  // NOTE: Camera sits at z=134 looking toward +Z (z=160), so -X is RIGHT and +X is LEFT.
  // Real CC0 Poly Haven reference scans (ground truth!), front faces turned toward -Z camera!
  placeSeated("rock_face_01", -11.6, 159.2, 4.6, "height", Math.PI + 0.15, 0.22, 0.04);
  placeSeated("boulder_01", 11.4, 155.8, 2.8, "max", 0.6, 0.44, 0.06);
  placeSeated("dead_tree_trunk", 11.4, 162.5, 4.6, "maxXZ", 0.15, 0.66, 0.04);
  placeSeated("tree_stump_01", 11.2, 166.8, 1.8, "maxXZ", 1.2, 0.88, 0.06);

  // Front row (z = 155.4): 4 original TRELLIS.2-4B heroes (matching original gallery comparison)
  placeSeated("t2_basalt_column_cliff", -6.1, 155.4, 4.6, "height", 0.0, 0.25, 0.14);
  placeSeated("t2_mossy_nurse_log_arch", -1.2, 155.4, 4.4, "maxXZ", 0.0, 0.45, 0.03);
  placeSeated("t2_waterfall_basalt_ledge", 3.5, 155.4, 4.2, "maxXZ", 0.0, 0.65, 0.05);
  placeSeated("t2_mossy_boulder_cluster", 7.6, 155.4, 3.1, "maxXZ", 0.0, 0.85, 0.04);

  // Back row (z = 163.8): 4 NEW bespoke Pacific Gorge set-pieces (TRELLIS.2-4B, layers 12..15!)
  placeSeated("t2_basalt_rock_arch", -6.2, 163.8, 7.6, "maxXZ", 0.0, 0.15, 0.02);
  placeSeated("t2_waterfall_amphitheater", -0.2, 164.0, 6.2, "maxXZ", 0.0, 0.35, 0.04);
  placeSeated("t2_basalt_spire_buttress", 4.8, 163.8, 4.9, "height", 0.0, 0.55, 0.03);
  placeSeated("t2_cedar_root_snag", 8.8, 163.6, 4.2, "height", 0.0, 0.75, 0.04);

  return { instances, sourceTriTotal };
}

function buildGalleryDeckMesh(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(56, 46, 1, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, 160);
  const mat = new THREE.MeshStandardNodeMaterial({
    color: new THREE.Color("#3a3c3e"),
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "ai-gallery-deck";
  mesh.receiveShadow = true;
  return mesh;
}

async function boot() {
  const canvas = document.getElementById("viewport") as HTMLCanvasElement;
  const loadingEl = document.getElementById("loading")!;
  const fpsLine = document.getElementById("fpsLine")!;
  const triLine = document.getElementById("triLine")!;
  const moodBtn = document.getElementById("moodBtn")!;
  const glideBtn = document.getElementById("glideBtn")!;
  const shotBtns = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-shot]"));

  const params = new URLSearchParams(location.search);
  const boot = await initWebGpuRenderer(canvas, { antialias: true, alpha: false, timestamps: true });
  if (!boot) throw new Error("WebGPU renderer failed to initialize.");
  const { renderer, device } = boot;
  const maxDpr = Number(params.get("dpr")) || 0.9;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxDpr));

  const gpuErrors: string[] = [];
  const win = window as unknown as Record<string, unknown>;
  win.__gpuErrors = gpuErrors;
  device.addEventListener("uncapturederror", (ev) => {
    const msg = (ev as GPUUncapturedErrorEvent).error?.message ?? "Unknown WebGPU error";
    if (gpuErrors.length < 16) gpuErrors.push(msg);
    console.error("[photogrammetry WebGPU error]", msg);
  });

  // Load Poly Haven manifest + optional AI 3D manifest (Hunyuan3D-2.1 + TRELLIS.2-4B)
  const [manifestRes, aiManifestRes] = await Promise.all([
    fetch(`${BASE_URL}/manifest.json`),
    fetch(`${BASE_URL}/ai-manifest.json`).catch(() => null),
  ]);
  const manifest = (await manifestRes.json()) as { assets: ManifestAsset[] };
  const aiManifest = aiManifestRes?.ok ? ((await aiManifestRes.json()) as { assets: ManifestAsset[] }) : { assets: [] };
  const assets = [...manifest.assets, ...aiManifest.assets];

  const [parsedMeshes, texArrays] = await Promise.all([
    Promise.all(
      assets.map(async (a) => {
        const res = await fetch(`${BASE_URL}/${a.cmesh}`);
        const buf = await res.arrayBuffer();
        return parseCmesh(buf);
      }),
    ),
    buildPhotogrammetryTextureArrays(device, assets),
  ]);

  const coveBuild = buildCoveInstances(assets);
  const galleryBuild = aiManifest.assets.length > 0 ? buildAiGalleryInstances(assets) : { instances: [], sourceTriTotal: 0 };
  const coveInstances = [...coveBuild.instances, ...galleryBuild.instances];
  const sourceTriTotal = coveBuild.sourceTriTotal + galleryBuild.sourceTriTotal;

  // Build ClusterRenderer with generous caps for 2.96M unique source triangles / 5.88M DAG triangles!
  const clusterRenderer = new ClusterRenderer(device, {
    maxQueueItems: 262144,
    maxVisibleClusters: 131072,
    maxSwClusters: 65536,
    maxVoxelClusters: 4096,
    maxRetryClusters: 32768,
    enableTimestamps: true,
  });
  clusterRenderer.uploadMeshes(parsedMeshes);
  clusterRenderer.setInstances(coveInstances);

  const rockMaterials: ClusterRockMaterial[] = assets.map((a, idx) => {
    const isAi = a.source === "trellis2";
    const isWood =
      a.id === "dead_tree_trunk" ||
      a.id === "tree_stump_01" ||
      a.id.includes("nurse_log") ||
      a.id.includes("cedar_root_snag");
    const baseColor: [number, number, number] = isWood ? [0.92, 0.88, 0.82] : [0.95, 0.95, 0.93];
    return {
      baseColor,
      veinColor: [0.5, 0.5, 0.5],
      lichenColor: [0.5, 0.5, 0.5],
      roughness: isWood ? 0.96 : isAi ? 0.88 : 0.90,
      // On UV-mapped assets (`texScale < 0`), `strataFreq`=detailScale, `strataTilt`=detailLayer, `lichenAffinity`=detailStrength.
      strataFreq: isAi ? (isWood ? 0.90 : 0.52) : 1.0,
      strataTilt: isAi ? (isWood ? 6 : 2) : 0.0,
      mossAffinity: isAi ? (isWood ? 0.35 : 0.38) : (a.id.includes("cliff") || a.id.includes("rock_face") ? 0.35 : 0.45),
      lichenAffinity: isAi ? (isWood ? 0.80 : 0.82) : 0.0,
      scanLayer: idx,
      texScale: -1.0, // Negative texScale selects real UV-mapped photogrammetry PBR + Cotangent Frame!
    };
  });
  clusterRenderer.setMaterials(rockMaterials);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, innerWidth / Math.max(1, innerHeight), 0.35, 3200);
  const floorMesh = buildCoveFloorMesh();
  const galleryDeck = buildGalleryDeckMesh();
  scene.add(floorMesh, galleryDeck);

  // Volumetric Hillaire sky & clouds
  const sky = createEndlessVolumetricSky({ qualitySteps: 36 });
  scene.add(sky.skyMesh);

  const noiseTex = makeSharedNoiseTexture(128);
  const sunLight = new THREE.DirectionalLight(0xffd098, 3.0);
  const hemiLight = new THREE.HemisphereLight(0x8aa8d0, 0x262922, 0.62);
  scene.add(sunLight, hemiLight);

  // Coarsest-LOD planar reflection proxies for the real photogrammetry cliffs (zero extra GPU work!)
  const reflGroup = new THREE.Group();
  reflGroup.name = "photogrammetry-refl-proxies";
  const reflMat = new THREE.MeshBasicNodeMaterial({
    color: new THREE.Color("#3a3a36"),
    side: THREE.FrontSide,
    depthTest: true,
    depthWrite: true,
  });
  const coarseGeos = parsedMeshes.map((pm) => {
    const c = extractCoarsestCmeshGeometry(pm);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(c.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(c.normals, 3));
    g.setIndex(new THREE.BufferAttribute(c.indices, 1));
    return g;
  });
  const proxyMat = new THREE.Matrix4();
  for (const inst of coveBuild.instances) {
    const mesh = new THREE.Mesh(coarseGeos[inst.meshId ?? 0], reflMat);
    proxyMat.fromArray(inst.matrix!);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(proxyMat);
    reflGroup.add(mesh);
  }
  reflGroup.visible = false;
  scene.add(reflGroup);

  // Full 3D Cambium rim & bank old-growth trees (ALL within 150 m -> ZERO voxel proxies!)
  const rim = buildRimTrees();
  const trees = await createTreesAsync(
    {
      trees: rim.trees,
      species: rim.species,
      growthModel: "cambium",
      cambium: { joinedForks: false },
      look: "real",
      scans: {},
      variants: { shapes: 3, seeds: 1, stands: false },
    },
    { cache: true },
  );
  trees.detail.range = 420;
  trees.style.bark = 1.4;
  trees.style.moss = 0.72;
  trees.style.through = 0.88;
  scene.add(trees.object);

  // Dense foreground `webgpu-flora` sword ferns, lady ferns & forest sedge
  const floraData = buildFloraInstances();
  const flora = createFlora({
    photographed: true,
    instances: floraData.packed,
    species: floraData.species,
    look: "real",
    scans: true,
    capacity: 640,
    world: {
      height: (_xz) => {
        const y = float(0.1);
        return { height: y, normal: coveNormal(0, 0) as unknown as THREE.Node<"vec3"> };
      },
    },
  });
  // Snap flora bases directly onto exact instance Y (no terrain override).
  scene.add(flora.object);

  // Photogrammetry Nanite VisBuffer composite mesh (mirrors `cluster-bridge.ts`)
  const placeholderCol = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  placeholderCol.needsUpdate = true;
  const placeholderDep = new THREE.DataTexture(new Float32Array([0]), 1, 1, THREE.RedFormat, THREE.FloatType);
  placeholderDep.needsUpdate = true;
  const colorTexNode = texture(placeholderCol);
  const depthTexNode = texture(placeholderDep);
  const uClusterSize = uniform(new THREE.Vector2(1, 1));
  const uRevDepth = uniform(1);

  const compGeo = new THREE.BufferGeometry();
  compGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  compGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const compMat = new THREE.MeshBasicNodeMaterial();
  compMat.side = THREE.DoubleSide;
  compMat.depthTest = true;
  compMat.depthWrite = true;
  compMat.toneMapped = true;
  compMat.vertexNode = vec4(positionLocal.xy, 0.0, 1.0);
  const pxNode = ivec2(clamp(floor(screenCoordinate.xy), vec2(0, 0), uClusterSize.sub(1)));
  const colSample = textureLoad(colorTexNode, pxNode, int(0));
  const revDepthSample = textureLoad(depthTexNode, pxNode, int(0)).r;
  compMat.colorNode = colSample.rgb;
  compMat.maskNode = colSample.a.greaterThanEqual(float(0.5));
  compMat.depthNode = select(uRevDepth.greaterThan(0.5), revDepthSample, float(1.0).sub(revDepthSample));
  const compMesh = new THREE.Mesh(compGeo, compMat);
  compMesh.name = "photogrammetry-clusters-composite";
  compMesh.frustumCulled = false;
  compMesh.renderOrder = 5;
  scene.add(compMesh);

  // Planar-reflective emerald cove water (y = 0.0, renderOrder = 8 draws over submerged photogrammetry boulders!)
  const reflRt = new THREE.RenderTarget(512, 288, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    generateMipmaps: false,
  });
  const reflCam = new THREE.PerspectiveCamera();
  const uReflVP = uniform(new THREE.Matrix4());
  const uTime = uniform(0);
  const uSunDir = uniform(new THREE.Vector3(...MOODS[0].sunDir));
  const uSunTint = uniform(new THREE.Vector3(...MOODS[0].sunTint));
  const uShadeTint = uniform(new THREE.Vector3(...MOODS[0].shadeTint));
  const placeholderSky = new THREE.DataTexture(new Uint8Array([140, 175, 225, 255]), 1, 1, THREE.RGBAFormat);
  placeholderSky.needsUpdate = true;
  const skyViewNode = texture(placeholderSky);
  const uSkyOn = uniform(0);

  const waterGeo = new THREE.PlaneGeometry(180, 260, 48, 64);
  waterGeo.rotateX(-Math.PI / 2);
  waterGeo.translate(0, 0.0, -24);
  const waterMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    toneMapped: true,
  });
  waterMat.colorNode = Fn(() => {
    const wp = positionWorld;
    const xz = vec2(wp.x, wp.z);
    const t0 = fract(uTime.mul(0.28));
    const t1 = fract(uTime.mul(0.28).add(0.5));
    const pw = abs(t0.mul(2).sub(1));
    const wA = texture(noiseTex, xz.mul(0.08).sub(vec2(0, t0.mul(1.1))));
    const wB = texture(noiseTex, xz.mul(0.08).sub(vec2(0, t1.mul(1.1))).add(vec2(0.37, 0.61)));
    const wF = texture(noiseTex, xz.mul(0.27).sub(vec2(0, uTime.mul(0.18))));
    const wave = mix(wA, wB, pw);
    const nx = wave.r.sub(0.5).mul(0.08).add(wF.g.sub(0.5).mul(0.04));
    const nz = wave.g.sub(0.5).mul(0.08).add(wF.b.sub(0.5).mul(0.04));
    const N = normalize(vec3(nx, float(1.0), nz));
    const V = normalize(cameraPosition.sub(wp));
    const ndv = clamp(dot(N, V), float(0.01), float(1.0));
    const fresnel = clamp(float(0.04).add(float(0.92).mul(pow(float(1.0).sub(ndv), float(4.2)))), float(0.04), float(0.96));

    const rClip = uReflVP.mul(vec4(wp.x, wp.y, wp.z, float(1.0)));
    const rUv = clamp(
      vec2(rClip.x.div(max(rClip.w, float(0.001))).mul(0.5).add(0.5), float(0.5).sub(rClip.y.div(max(rClip.w, float(0.001))).mul(0.5)))
        .add(vec2(nx, nz).mul(0.28)),
      vec2(0.005),
      vec2(0.995),
    );
    const planarCol = texture(reflRt.texture, rUv).rgb;
    const R = normalize(V.negate().sub(N.mul(dot(V.negate(), N).mul(2.0))));
    const skyElev = clamp(R.y, float(0.02), float(1.0));
    const skyRefl = mix(uSunTint.mul(0.55).add(uShadeTint.mul(0.45)), uShadeTint.mul(1.35), smoothstep(float(0.02), float(0.55), skyElev));
    void skyViewNode;
    const refl = mix(mix(skyRefl, uShadeTint.mul(0.65), float(0.25).mul(float(1).sub(uSkyOn))), planarCol, float(0.86));

    const deepEmerald = vec3(0.006, 0.038, 0.036);
    const body = deepEmerald.mul(uShadeTint.mul(0.8).add(uSunTint.mul(0.22)));
    const H = normalize(uSunDir.add(V));
    const spec = pow(clamp(dot(N, H), float(0), float(1)), float(260)).mul(2.6);
    return max(mix(body, refl, fresnel).add(uSunTint.mul(spec)), vec3(0));
  })();
  waterMat.opacityNode = Fn(() => {
    const wp = positionWorld;
    const d = length(cameraPosition.sub(wp));
    const shoreCenter = float(0);
    void shoreCenter;
    return clamp(smoothstep(float(0.0), float(18.0), d).mul(0.16).add(0.76), float(0.62), float(0.92));
  })();
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = "photogrammetry-emerald-water";
  waterMesh.renderOrder = 8;
  scene.add(waterMesh);

  // Dummy shadow adapter for post pipeline (clean, zero extra targets)
  const dummyShadowTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  dummyShadowTex.needsUpdate = true;
  const dummyDepthTex = new THREE.DepthTexture(1, 1, THREE.FloatType);
  const shadowView: BiomePostShadowView = {
    vsmEnabled: false,
    vsmPhysicalDepthTex: dummyDepthTex,
    vsmPageTableTex: dummyShadowTex,
    vsmBasisU: new THREE.Vector3(1, 0, 0),
    vsmBasisV: new THREE.Vector3(0, 0, 1),
    vsmDepthInfo: new THREE.Vector4(0, 0, 1, 1),
    vsmOrigins: [],
    cascadeSampleDepthTex: dummyDepthTex,
    shadowTex: dummyShadowTex,
    cascadeViewProj: new THREE.Matrix4(),
    cascadeResolution: 1,
    bounds: { x0: -120, z0: -120, width: 240, depth: 240 },
    cascadeReversedDepth: true,
    cascadeEnabled: false,
  };

  const post: BiomePostPipeline = createBiomePostPipeline(renderer, scene, camera, {
    enabled: params.get("post") !== "0",
    ao: true,
    aoStrength: 0.45,
    contactShadows: false,
    godRays: 0.42,
    bloom: 0.14,
    autoExposure: true,
    toneMapping: "agx",
    taa: false,
  });

  // Camera & state
  let activeShotIdx = Math.max(0, Math.min(SHOTS.length - 1, Number(params.get("shot")) || 0));
  let activeMoodIdx = 0;
  let glide = false;
  let yaw = 0;
  let pitch = 0;
  const camPos = new THREE.Vector3();
  const camTarget = new THREE.Vector3();
  const _reflVP = new THREE.Matrix4();
  const _camFwd = new THREE.Vector3();

  let extColorTex: THREE.ExternalTexture | null = null;
  let extDepthTex: THREE.ExternalTexture | null = null;
  let boundExtColorGpu: GPUTexture | null = null;
  let boundExtDepthGpu: GPUTexture | null = null;
  let disposed = false;

  const setShot = (idx: number) => {
    activeShotIdx = ((idx % SHOTS.length) + SHOTS.length) % SHOTS.length;
    const s = SHOTS[activeShotIdx];
    camPos.set(...s.pos);
    camTarget.set(...s.target);
    camera.position.copy(camPos);
    camera.lookAt(camTarget);
    const dir = camTarget.clone().sub(camPos).normalize();
    yaw = Math.atan2(-dir.x, -dir.z);
    pitch = Math.asin(Math.max(-0.98, Math.min(0.98, dir.y)));
    shotBtns.forEach((b, i) => b.classList.toggle("active", i === activeShotIdx));
  };

  const applyMood = (idx: number) => {
    activeMoodIdx = ((idx % MOODS.length) + MOODS.length) % MOODS.length;
    const m = MOODS[activeMoodIdx];
    uSunDir.value.set(...m.sunDir);
    uSunTint.value.set(...m.sunTint);
    uShadeTint.value.set(...m.shadeTint);
    sunLight.position.set(m.sunDir[0] * 240, m.sunDir[1] * 240, m.sunDir[2] * 240);
    sunLight.color.setRGB(m.sunTint[0], m.sunTint[1], m.sunTint[2]);
    sunLight.intensity = m.sunIntensity * 1.45;
    hemiLight.color.setRGB(m.shadeTint[0], m.shadeTint[1], m.shadeTint[2]);
    trees.environment.sun.set(...m.sunDir);
    trees.environment.sunTint.set(...m.sunTint);
    trees.environment.shadeTint.set(...m.shadeTint);
    trees.environment.wetness = m.wetness;
    flora.environment.sun.set(...m.sunDir);
    flora.environment.sunTint.set(...m.sunTint);
    flora.environment.shadeTint.set(...m.shadeTint);
    flora.environment.wetness = m.wetness;
    moodBtn.textContent = `M · ${m.label}`;
  };

  setShot(activeShotIdx);
  applyMood(0);

  // Pointer drag look + scroll zoom
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointerup", () => { dragging = false; });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    yaw -= dx * 0.004;
    pitch = Math.max(-1.2, Math.min(1.2, pitch - dy * 0.004));
    const fwd = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    camera.position.copy(camPos);
    camera.lookAt(camPos.clone().add(fwd));
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const fwd = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    camPos.addScaledVector(fwd, -e.deltaY * 0.025);
    camera.position.copy(camPos);
  }, { passive: false });

  shotBtns.forEach((b, i) => b.addEventListener("click", () => { glide = false; glideBtn.classList.remove("active"); setShot(i); }));
  moodBtn.addEventListener("click", () => applyMood(activeMoodIdx + 1));
  glideBtn.addEventListener("click", () => { glide = !glide; glideBtn.classList.toggle("active", glide); });
  window.addEventListener("keydown", (e) => {
    const n = Number(e.key);
    if (n >= 1 && n <= SHOTS.length) { glide = false; glideBtn.classList.remove("active"); setShot(n - 1); }
    else if (e.key.toLowerCase() === "m") applyMood(activeMoodIdx + 1);
    else if (e.key.toLowerCase() === "c") { glide = !glide; glideBtn.classList.toggle("active", glide); }
  });

  const resize = () => {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  window.addEventListener("resize", resize);
  resize();

  const gpuTexOf = (tex: THREE.Texture | null): GPUTexture | null => {
    if (!tex) return null;
    const backend = renderer.backend as unknown as {
      initTexture?: (t: THREE.Texture) => void;
      get?: (o: unknown) => { texture?: GPUTexture } | undefined;
    };
    const rec = backend.get?.(tex);
    if (rec?.texture) return rec.texture;
    backend.initTexture?.(tex);
    return backend.get?.(tex)?.texture ?? null;
  };

  let timeS = 0;
  let lastT = performance.now();
  let frameTick = 0;
  const rafSamples: number[] = [];

  const renderOnce = (dtS: number) => {
    if (disposed) return;
    timeS += dtS;
    uTime.value = timeS;
    frameTick++;

    if (glide) {
      const z = 34 - ((timeS * 4.5) % 80);
      const x = Math.sin(z * 0.022) * 8.0 + Math.sin(timeS * 0.25) * 2.5;
      camPos.set(x, 4.6 + Math.sin(timeS * 0.35) * 0.8, z);
      camera.position.copy(camPos);
      camera.lookAt(Math.sin((z - 38) * 0.022) * 8.0, 5.2, z - 38);
    }
    camera.updateMatrixWorld(true);

    const mood = MOODS[activeMoodIdx];
    const shot = SHOTS[activeShotIdx];

    sky.update(renderer, camera, {
      timeS,
      camWorldX: camera.position.x,
      camWorldY: camera.position.y,
      camWorldZ: camera.position.z,
      presetId: mood.skyPreset,
      formationId: mood.formation,
      coverage: mood.coverage,
      valleyMist: 0.14,
      seed: 202612,
    });
    if (sky.skyViewTex) {
      skyViewNode.value = sky.skyViewTex;
      uSkyOn.value = 1;
    }

    // Half-res planar reflection (every 2nd frame for smooth 60 fps)
    if ((frameTick & 1) === 1) {
      const rAny = renderer as unknown as { coordinateSystem?: number; reversedDepthBuffer?: boolean };
      const rcAny = reflCam as unknown as { coordinateSystem?: number; reversedDepth?: boolean; _reversedDepth?: boolean };
      if (rAny.reversedDepthBuffer === true && rcAny.reversedDepth !== true) rcAny._reversedDepth = true;
      if (rAny.coordinateSystem !== undefined && rcAny.coordinateSystem !== rAny.coordinateSystem) rcAny.coordinateSystem = rAny.coordinateSystem;
      reflCam.fov = camera.fov;
      reflCam.aspect = camera.aspect;
      reflCam.near = camera.near;
      reflCam.far = camera.far;
      reflCam.updateProjectionMatrix();
      reflCam.position.set(camera.position.x, -camera.position.y, camera.position.z);
      camera.getWorldDirection(_camFwd);
      reflCam.up.set(0, 1, 0);
      reflCam.lookAt(reflCam.position.x + _camFwd.x * 100, reflCam.position.y - _camFwd.y * 100, reflCam.position.z + _camFwd.z * 100);
      reflCam.updateMatrixWorld(true);
      _reflVP.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse);
      uReflVP.value.copy(_reflVP);

      const prevRt = renderer.getRenderTarget();
      const prevComp = compMesh.visible;
      const prevWater = waterMesh.visible;
      compMesh.visible = false;
      waterMesh.visible = false;
      reflGroup.visible = true;
      renderer.setRenderTarget(reflRt);
      renderer.clear();
      renderer.render(scene, reflCam);
      renderer.setRenderTarget(prevRt);
      reflGroup.visible = false;
      compMesh.visible = prevComp;
      waterMesh.visible = prevWater;
    }

    // Bind real photogrammetry 2D texture arrays + Hillaire sky LUT to ClusterRenderer!
    const skyGpu = gpuTexOf(sky.skyViewTex);
    clusterRenderer.setBiomeTextures({
      rockAlbedoArray: texArrays.albArray,
      rockNormalArray: texArrays.nrmArray,
      skyLut: skyGpu,
    });
    clusterRenderer.setBiomeEnvironment({
      useBiomePbr: true,
      useScans: true,
      useSkyLut: Boolean(skyGpu),
      skyLutLinearHdr: true,
      skyLutGain: 0.24,
      sunTint: mood.sunTint,
      shadeTint: mood.shadeTint,
      waterLevel: 0.0,
      moss: 0.55,
      wetness: Math.max(mood.wetness, 0.22),
      aerialStrength: 0.16,
      betaExt: [0.0014, 0.0016, 0.0020],
      sunIntensity: mood.sunIntensity,
      lodDistance: 140,
    });

    const dpr = renderer.getPixelRatio();
    const drawW = Math.max(1, Math.round(innerWidth * dpr));
    const drawH = Math.max(1, Math.round(innerHeight * dpr));
    const out = clusterRenderer.renderOffscreen(camera, drawW, drawH, {
      tau: 1.0,
      debugMode: shot.debugClusters ? "clusters" : "shaded",
      enableHiZ: true,
      swThresholdPx: 28,
      sunDir: mood.sunDir,
      sunIntensity: mood.sunIntensity,
      fogDensity: 0.0008,
      skyColor: [0.22, 0.26, 0.34],
    });

    if (out) {
      uRevDepth.value = renderer.reversedDepthBuffer ? 1 : 0;
      uClusterSize.value.set(out.width, out.height);
      if (out.colorTex !== boundExtColorGpu) {
        extColorTex?.dispose();
        const t = new THREE.ExternalTexture(out.colorTex);
        t.format = THREE.RGBAFormat;
        t.type = THREE.HalfFloatType;
        t.minFilter = THREE.NearestFilter;
        t.magFilter = THREE.NearestFilter;
        t.generateMipmaps = false;
        t.needsUpdate = true;
        extColorTex = t;
        boundExtColorGpu = out.colorTex;
        colorTexNode.value = t;
      }
      if (out.depthTex !== boundExtDepthGpu) {
        extDepthTex?.dispose();
        const t = new THREE.ExternalTexture(out.depthTex);
        t.format = THREE.RedFormat;
        t.type = THREE.FloatType;
        t.minFilter = THREE.NearestFilter;
        t.magFilter = THREE.NearestFilter;
        t.generateMipmaps = false;
        t.needsUpdate = true;
        extDepthTex = t;
        boundExtDepthGpu = out.depthTex;
        depthTexNode.value = t;
      }
      compMesh.visible = true;
    }

    trees.update(renderer, camera, timeS);
    flora.update(renderer, camera, timeS);

    post.update({
      sun: uSunDir.value,
      sunTint: uSunTint.value,
      sunElevDeg: Math.asin(Math.max(-1, Math.min(1, uSunDir.value.y))) * (180 / Math.PI),
      shelterAtCam: 0.15,
      snow: 0,
      dt: dtS,
      shadows: shadowView,
      reversedDepth: Boolean(renderer.reversedDepthBuffer),
    });
    post.render();
  };

  const getCounts = () => {
    const cr = clusterRenderer.getGpuResourceCounts();
    const sk = sky.getGpuResourceCounts();
    return {
      buffers: cr.buffers + sk.buffers,
      textures: cr.textures + sk.textures + (disposed ? 0 : 2),
      subsystems: {
        clusters: cr,
        sky: sk,
        photoArrays: disposed ? 0 : 2,
      },
    };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    post.dispose();
    trees.dispose();
    flora.dispose();
    sky.dispose();
    clusterRenderer.dispose();
    texArrays.albArray.destroy();
    texArrays.nrmArray.destroy();
    extColorTex?.dispose();
    extDepthTex?.dispose();
    reflRt.dispose();
    for (const g of coarseGeos) g.dispose();
    reflMat.dispose();
    compGeo.dispose();
    compMat.dispose();
    waterGeo.dispose();
    waterMat.dispose();
    floorMesh.geometry.dispose();
    (floorMesh.material as THREE.Material).dispose();
    galleryDeck.geometry.dispose();
    (galleryDeck.material as THREE.Material).dispose();
    placeholderCol.dispose();
    placeholderDep.dispose();
    placeholderSky.dispose();
    dummyShadowTex.dispose();
    dummyDepthTex.dispose();
    noiseTex.dispose();
  };
  window.addEventListener("pagehide", dispose);

  // Warm 2 frames so textures, shaders, and Hi-Z pyramid settle cleanly.
  renderOnce(0.016);
  renderOnce(0.016);
  loadingEl.classList.add("hidden");

  const tick = () => {
    if (disposed) return;
    const now = performance.now();
    const dtMs = Math.max(1, now - lastT);
    lastT = now;
    rafSamples.push(dtMs);
    if (rafSamples.length > 90) rafSamples.shift();
    renderOnce(Math.min(0.05, dtMs * 0.001));

    if ((frameTick & 15) === 0) {
      const mean = rafSamples.reduce((a, b) => a + b, 0) / Math.max(1, rafSamples.length);
      const sorted = rafSamples.slice().sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? mean;
      const stats = clusterRenderer.getStats();
      fpsLine.textContent = `${(1000 / Math.max(1, mean)).toFixed(1)} fps (${mean.toFixed(1)} ms | p95 ${p95.toFixed(1)} ms)`;
      const rTris = stats ? `${(stats.visibleTriangles / 1e6).toFixed(2)}M` : "—";
      triLine.textContent = `${coveInstances.length} scans · ${(sourceTriTotal / 1e6).toFixed(1)}M src tris · ${rTris} rendered · ${rim.trees.length} Cambium trees`;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  win.__photogrammetryLab = {
    ready: true,
    shots: SHOTS.map((s) => s.id),
    sourceTriTotal,
    instanceCount: coveInstances.length,
    treeCount: rim.trees.length,
    floraCount: floraData.packed.length / 8,
    setShot: (idx: number) => {
      glide = false;
      setShot(idx);
      renderOnce(0.016);
      renderOnce(0.016);
    },
    setMood: (idx: number) => {
      applyMood(idx);
      renderOnce(0.016);
      renderOnce(0.016);
    },
    getStats: () => clusterRenderer.getStats(),
    getGpuResourceCounts: getCounts,
    getThreeMemory: () => ({ ...renderer.info.memory }),
    dispose,
  };
}

boot().catch((err) => {
  console.error("[photogrammetry boot failed]", err);
  const el = document.getElementById("loading");
  if (el) el.textContent = `Boot failed: ${err?.message ?? err}`;
});
