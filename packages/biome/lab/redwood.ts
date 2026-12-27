// Old-Growth Pacific Northwest Coast Redwood Vertical Slice (`/lab/redwood.html`).
// Unites `webgpu-trees` (colossal cathedral trunks + near-LOD understory alders/shrubs + sub-canopy hemlocks),
// `webgpu-rocks` (dark forest basalt/schist boulders blanketed in 3D moss), `webgpu-flora` hero geometry
// (`swordFern`, `rustSwordFern`, `ladyFern`, 3D `V`-folded `redwoodSorrel` carpets, fractured hollow mossy `nurseLog`s,
// trunk-mounted shelf brackets), `2048x2048` real-time orthographic sun shadow cascade, GTAO,
// and 12-tap IGN-jittered 3D world-space volumetric sun-shaft & blue-teal depth mist raymarching.

import * as THREE from "three/webgpu";
import "./lab.css";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  Discard,
  Fn,
  If,
  Loop,
  abs,
  attribute,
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
  fwidth,
  getScreenPositionFromClip,
  getViewPosition,
  int,
  interleavedGradientNoise,
  isBackgroundDepth,
  ivec2,
  length,
  max,
  min,
  mix,
  normalWorld,
  normalize,
  pass,
  positionWorld,
  pow,
  projectionDepth,
  rtt,
  screenCoordinate,
  screenSize,
  select,
  sin,
  smoothstep,
  step,
  texture,
  textureLoad,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  FLORA_PRESETS,
  FLORA_SPECIES,
  type Flora,
  type FloraPlacement,
  type FloraSpecies,
  type FloraVariantSet,
  applyFloraPreset,
  createFlora,
  makeArtistConkGeometry,
  packFlora,
} from "webgpu-flora";
import {
  MOSS_SCAN_LAYER,
  ROCK_SPECIES,
  type RockPlacement,
  type RockScanArrays,
  type RockSpecies,
  type Rocks,
  acquireRockScanArrays,
  createRockCollider,
  createRocks,
  extractRockTrianglesCpu,
  packRocks,
} from "webgpu-rocks";
import { VisibilityGuard, snapOrthoShadowCamera } from "webgpu-stage";
import {
  ALL_SPECIES,
  type TreeInstance,
  type TreeSpecies,
  type Trees,
  cloneSpecies,
  createTrees,
  evalStemSurfaceAndNormal,
} from "webgpu-trees";
import labBarkAlbedoUrl from "./assets/lab_oak_moss_bark.albedo.avif";
import labBarkNormalUrl from "./assets/lab_oak_moss_bark.normal.avif";
import labFloorAlbedoUrl from "./assets/lab_woodland_floor.albedo.avif";
import labFloorNormalUrl from "./assets/lab_woodland_floor.normal.avif";

declare global {
  interface Window {
    __redwood?: {
      ready: boolean;
      shot: number;
      setShot: (idx: number) => void;
      cycleDone: boolean;
      baselineMemory: { geometries: number; textures: number } | null;
      finalMemory: { geometries: number; textures: number } | null;
      errors: string[];
    };
  }
}

interface ShotSpec {
  id: number;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
  sunAz: number;
  sunEl: number;
  shafts: number;
  mist: number;
  exposure: number;
}

const SHOTS: readonly ShotSpec[] = [
  {
    id: 1,
    label: "Trail & Brackets",
    pos: [-0.35, 1.46, 8.8],
    target: [0.55, 1.85, -3.5],
    fov: 50,
    sunAz: 236,
    sunEl: 39,
    shafts: 0.42,
    mist: 1.0,
    exposure: 1.22,
  },
  {
    id: 2,
    label: "Mossy Boulder Terrace",
    pos: [-0.8, 1.36, -3.2],
    target: [-3.2, 2.25, -11.6],
    fov: 52,
    sunAz: 256,
    sunEl: 38,
    shafts: 0.36,
    mist: 1.05,
    exposure: 1.22,
  },
  {
    id: 3,
    label: "Cathedral Trunks & Ferns",
    pos: [-0.35, 1.54, -10.8],
    target: [0.35, 2.2, -21.2],
    fov: 52,
    sunAz: 242,
    sunEl: 38,
    shafts: 0.52,
    mist: 1.1,
    exposure: 1.22,
  },
  {
    id: 4,
    label: "Redwood Sorrel Carpet",
    pos: [4.85, 1.54, 5.6],
    target: [7.25, 0.28, 1.8],
    fov: 54,
    sunAz: 248,
    sunEl: 47,
    shafts: 0.22,
    mist: 0.85,
    exposure: 1.22,
  },
  {
    id: 5,
    label: "High-Angle Bark Bracket",
    pos: [0.65, 2.48, 5.65],
    target: [2.45, 0.96, 1.95],
    fov: 54,
    sunAz: 224,
    sunEl: 43,
    shafts: 0.26,
    mist: 0.9,
    exposure: 1.22,
  },
  {
    id: 6,
    label: "Backlit Trail & Sunbeams",
    pos: [0.55, 1.56, -10.2],
    target: [-0.25, 2.45, -22.0],
    fov: 50,
    sunAz: 24,
    sunEl: 25,
    shafts: 0.46,
    mist: 0.72,
    exposure: 1.08,
  },
  {
    id: 7,
    label: "Sun-Dappled Saplings",
    pos: [0.15, 1.46, 1.2],
    target: [-1.45, 1.68, -9.5],
    fov: 52,
    sunAz: 246,
    sunEl: 36,
    shafts: 0.38,
    mist: 1.04,
    exposure: 1.22,
  },
  {
    id: 8,
    label: "Colonized Nurse Log",
    pos: [-9.8, 1.42, 7.6],
    target: [-13.2, 0.48, 4.4],
    fov: 48,
    sunAz: 214,
    sunEl: 42,
    shafts: 0.26,
    mist: 0.95,
    exposure: 1.22,
  },
];

const SITE_SIZE = 140;
const SITE_HALF = SITE_SIZE * 0.5;
const SHADOW_RES = 2048;
const SHADOW_HALF_M = 36;

const SUN_TINT: readonly [number, number, number] = [3.85, 3.05, 1.98];
const SHADE_TINT: readonly [number, number, number] = [0.125, 0.185, 0.255];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepCpu(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function makeRng(seedStart: number): () => number {
  let s = seedStart >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function evalSunDirArray(azDeg: number, elDeg: number): [number, number, number] {
  const azRad = THREE.MathUtils.degToRad(azDeg);
  const elRad = THREE.MathUtils.degToRad(elDeg);
  return [Math.sin(azRad) * Math.cos(elRad), Math.sin(elRad), -Math.cos(azRad) * Math.cos(elRad)];
}

/** Gentle S-curving footpath centerline across the central redwood grove. */
function trailCenterX(z: number): number {
  return Math.sin(z * 0.082) * 1.4 - Math.cos(z * 0.042) * 0.55;
}

function trailDist(x: number, z: number): number {
  return Math.abs(x - trailCenterX(z));
}

function evalTrailMask(x: number, z: number): number {
  const d = trailDist(x, z);
  const zFade = 1 - smoothstepCpu(24, 38, Math.abs(z));
  return (1 - smoothstepCpu(0.55, 1.45, d)) * zFade;
}

const HERO_REDWOOD_BASES: readonly [number, number, number][] = [
  [2.55, 2.4, 1.05],
  [-6.4, 1.5, 0.96],
  [3.0, -10.2, 1.12],
  [5.2, -13.8, 1.2],
  [-3.15, -17.0, 1.14],
  [0.95, -18.9, 0.94],
  [5.6, -21.4, 1.08],
  [-9.6, -6.4, 1.04],
  [-16.2, -0.6, 1.12],
  [-10.6, -1.4, 0.92],
  [8.8, -1.8, 1.02],
  [0.05, -20.6, 0.72],
];

function evalTerrainHeight(x: number, z: number): number {
  const undul =
    0.42 * Math.sin(x * 0.078 + 0.4) * Math.cos(z * 0.072 - 0.3) +
    0.2 * Math.sin(x * 0.21 - z * 0.16) +
    0.08 * Math.cos(x * 0.43 + z * 0.38);

  // NW Boulder Terrace Mound for Shot 2
  const dxRock = x + 4.4;
  const dzRock = z + 11.4;
  const rockMound = 1.28 * Math.exp(-(dxRock * dxRock + dzRock * dzRock) / 26);

  // Sweeping Sorrel Slopes for Shot 4 & Shot 7
  const dxSor = x - 5.8;
  const dzSor = z - 2.4;
  const sorrelRise = 0.54 * Math.exp(-(dxSor * dxSor + dzSor * dzSor) / 34);

  const dxSap = x + 8.6;
  const dzSap = z + 1.2;
  const sapRise = 0.72 * Math.exp(-(dxSap * dxSap + dzSap * dzSap) / 32);

  // Nurse-Log Glade gentle saddle for Shot 8 + mossy forested hillside backdrop behind Shot 8
  const dxLog = x + 13.4;
  const dzLog = z - 4.4;
  const logBowl = -0.18 * Math.exp(-(dxLog * dxLog + dzLog * dzLog) / 22);
  const dxBg8 = x + 23.0;
  const dzBg8 = z + 1.2;
  const shot8Hill = 3.2 * Math.exp(-(dxBg8 * dxBg8 + dzBg8 * dzBg8) / 72);

  // Perimeter forest ridge closing distant sightlines behind trees
  const rad = Math.hypot(x, z);
  const rim = smoothstepCpu(36, 68, rad) * (4.8 + 1.2 * Math.sin(Math.atan2(z, x) * 5 + 0.7));

  // Double trail ruts + raised mossy shoulders + hero root-collar mounds
  const td = trailDist(x, z);
  const zTrailFade = 1 - smoothstepCpu(24, 38, Math.abs(z));
  const rutProfile = -0.032 * Math.exp(-Math.pow((td - 0.26) / 0.20, 2)) * zTrailFade;
  const shoulderBerm =
    0.082 * Math.exp(-Math.pow((td - 1.12) / 0.42, 2)) * (0.7 + 0.3 * Math.sin(z * 0.9 + x * 0.7)) * zTrailFade;
  let rootCollar = 0;
  for (const [tx, tz, tr] of HERO_REDWOOD_BASES) {
    const dx = x - tx;
    const dz = z - tz;
    const dSq = dx * dx + dz * dz;
    if (dSq < 16) rootCollar += 0.16 * tr * Math.exp(-dSq / (2.4 * tr * tr));
  }

  const tMask = evalTrailMask(x, z);
  return undul + rockMound + sorrelRise + sapRise + logBowl + shot8Hill + rim + rutProfile + shoulderBerm + rootCollar - tMask * 0.09;
}

function evalTerrainNormal(x: number, z: number): [number, number, number] {
  const eps = 0.25;
  const hx0 = evalTerrainHeight(x - eps, z);
  const hx1 = evalTerrainHeight(x + eps, z);
  const hz0 = evalTerrainHeight(x, z - eps);
  const hz1 = evalTerrainHeight(x, z + eps);
  const nx = -(hx1 - hx0) / (2 * eps);
  const ny = 1.0;
  const nz = -(hz1 - hz0) / (2 * eps);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function buildHeightTexture(): { tex: THREE.DataTexture; heights: Float32Array; res: number } {
  const res = 512;
  const data = new Float32Array(res * res * 4);
  const heights = new Float32Array(res * res);
  for (let j = 0; j < res; j++) {
    const z = -SITE_HALF + (j / (res - 1)) * SITE_SIZE;
    for (let i = 0; i < res; i++) {
      const x = -SITE_HALF + (i / (res - 1)) * SITE_SIZE;
      const h = evalTerrainHeight(x, z);
      const [nx, ny, nz] = evalTerrainNormal(x, z);
      const k = j * res + i;
      heights[k] = h;
      data[k * 4] = h;
      data[k * 4 + 1] = nx;
      data[k * 4 + 2] = ny;
      data[k * 4 + 3] = nz;
    }
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat, THREE.FloatType);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, heights, res };
}

function makePlaceholderTex(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Uint8Array([r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a]),
    2,
    2,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

async function loadAvifTexture(url: string): Promise<THREE.DataTexture | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const c2d = document.createElement("canvas");
    c2d.width = bmp.width;
    c2d.height = bmp.height;
    const ctx = c2d.getContext("2d");
    if (!ctx) {
      bmp.close();
      return null;
    }
    ctx.drawImage(bmp, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    bmp.close();
    const tex = new THREE.DataTexture(new Uint8Array(data.buffer), width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

function makeBranchedStickGeometry(curved: boolean): THREE.BufferGeometry {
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
        const splinter = !curved && i === curve.length - 1 ? ((k % 3 === 0 ? 0.14 : k % 2 === 0 ? 0.05 : -0.04) * dx) : 0;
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
  return geo;
}

function makeBarkSlabGeometry(): THREE.BufferGeometry {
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
  return geo;
}

function makePebbleGeometry(): THREE.BufferGeometry {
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
  return geo;
}

/** Squared 2D distance from point `(px, pz)` to segment `[ax, az] -> [bx, bz]`. */
function distPointToSegSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const vv = vx * vx + vz * vz;
  const t = vv > 1e-6 ? clamp01((wx * vx + wz * vz) / vv) : 0;
  const dx = px - (ax + vx * t);
  const dz = pz - (az + vz * t);
  return dx * dx + dz * dz;
}

function inCameraClearWedge(x: number, z: number, minDist = 1.55): boolean {
  const minSq = minDist * minDist;
  for (const sh of SHOTS) {
    const dx = sh.target[0] - sh.pos[0];
    const dz = sh.target[2] - sh.pos[2];
    const hLen = Math.hypot(dx, dz) || 1;
    const reach = sh.id === 4 ? 3.2 : sh.id === 8 ? 3.0 : 2.6;
    const ex = sh.pos[0] + (dx / hLen) * reach;
    const ez = sh.pos[2] + (dz / hLen) * reach;
    if (distPointToSegSq(x, z, sh.pos[0], sh.pos[2], ex, ez) < minSq) return true;
  }
  return false;
}

interface BuiltScene {
  renderFrame: (dt: number) => void;
  setShot: (shotId: number) => void;
  dispose: () => void;
  updateSize: () => void;
}

async function buildRedwoodScene(
  renderer: THREE.WebGPURenderer,
  canvas: HTMLCanvasElement,
  initialShotId: number,
  hudHidden: boolean,
  onStatus: (msg: string) => void,
): Promise<BuiltScene> {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, (canvas.clientWidth || innerWidth) / Math.max(1, canvas.clientHeight || innerHeight), 0.1, 420);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI * 0.495;

  // --- Await all AVIF floor/bark textures + rock moss scan layer BEFORE building shaders ---
  const fallbackFloorAlb = makePlaceholderTex(54, 34, 22);
  const fallbackFloorNrm = makePlaceholderTex(128, 128, 255);
  const fallbackBarkAlb = makePlaceholderTex(52, 34, 24);
  const fallbackBarkNrm = makePlaceholderTex(128, 128, 255);
  const fallbackMoss = makePlaceholderTex(38, 62, 22);
  const loadedTextures: THREE.DataTexture[] = [];

  const [floorAlbLoaded, floorNrmLoaded, barkAlbLoaded, barkNrmLoaded, rockScanLeaseInit] = await Promise.all([
    loadAvifTexture(labFloorAlbedoUrl),
    loadAvifTexture(labFloorNormalUrl),
    loadAvifTexture(labBarkAlbedoUrl),
    loadAvifTexture(labBarkNormalUrl),
    acquireRockScanArrays(),
  ]);
  for (const t of [floorAlbLoaded, floorNrmLoaded, barkAlbLoaded, barkNrmLoaded]) {
    if (t) loadedTextures.push(t);
  }
  let rockScanLease: { arrays: RockScanArrays; release(): void } | null = rockScanLeaseInit;

  let rocksMossTex: THREE.DataTexture = fallbackMoss;
  const rockImg = rockScanLease?.arrays.albedo.image as { data?: Uint8Array; width: number; height: number; depth: number } | undefined;
  if (rockImg?.data && rockImg.width && rockImg.height && rockImg.depth > MOSS_SCAN_LAYER) {
    const sliceBytes = rockImg.width * rockImg.height * 4;
    const off = MOSS_SCAN_LAYER * sliceBytes;
    rocksMossTex = new THREE.DataTexture(new Uint8Array(rockImg.data.subarray(off, off + sliceBytes)), rockImg.width, rockImg.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    rocksMossTex.colorSpace = THREE.NoColorSpace;
    rocksMossTex.wrapS = rocksMossTex.wrapT = THREE.RepeatWrapping;
    rocksMossTex.magFilter = THREE.LinearFilter;
    rocksMossTex.minFilter = THREE.LinearMipmapLinearFilter;
    rocksMossTex.generateMipmaps = true;
    rocksMossTex.anisotropy = 4;
    rocksMossTex.needsUpdate = true;
    loadedTextures.push(rocksMossTex);
  }

  const floorAlbTex = floorAlbLoaded ?? fallbackFloorAlb;
  const floorNrmTex = floorNrmLoaded ?? fallbackFloorNrm;
  const barkAlbTex = barkAlbLoaded ?? fallbackBarkAlb;
  const barkNrmTex = barkNrmLoaded ?? fallbackBarkNrm;

  let rocksMossNrmTex: THREE.DataTexture = fallbackFloorNrm;
  const rockNrmImg = rockScanLease?.arrays.normal.image as { data?: Uint8Array; width: number; height: number; depth: number } | undefined;
  if (rockNrmImg?.data && rockNrmImg.width && rockNrmImg.height && rockNrmImg.depth > MOSS_SCAN_LAYER) {
    const sliceBytes = rockNrmImg.width * rockNrmImg.height * 4;
    const off = MOSS_SCAN_LAYER * sliceBytes;
    rocksMossNrmTex = new THREE.DataTexture(
      new Uint8Array(rockNrmImg.data.subarray(off, off + sliceBytes)),
      rockNrmImg.width,
      rockNrmImg.height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    rocksMossNrmTex.colorSpace = THREE.NoColorSpace;
    rocksMossNrmTex.wrapS = rocksMossNrmTex.wrapT = THREE.RepeatWrapping;
    rocksMossNrmTex.magFilter = THREE.LinearFilter;
    rocksMossNrmTex.minFilter = THREE.LinearMipmapLinearFilter;
    rocksMossNrmTex.generateMipmaps = true;
    rocksMossNrmTex.anisotropy = 4;
    rocksMossNrmTex.needsUpdate = true;
    loadedTextures.push(rocksMossNrmTex);
  }

  const { tex: heightTex } = buildHeightTexture();
  const groundHeightAt = (xz: THREE.Node<"vec2">) => {
    const uvc = clamp(xz.add(SITE_HALF).div(SITE_SIZE), vec2(0.001), vec2(0.999));
    return texture(heightTex, uvc).r;
  };
  const groundSampleAt = (xz: THREE.Node<"vec2">) => {
    const uvc = clamp(xz.add(SITE_HALF).div(SITE_SIZE), vec2(0.001), vec2(0.999));
    const s = texture(heightTex, uvc);
    return { height: s.r, normal: normalize(vec3(s.g, s.b, s.a)) };
  };

  // --- Shared lighting & shadow cascade (`2048x2048` texel-snapped ortho depth map) ---
  const sunVec = new THREE.Vector3(...evalSunDirArray(262, 34)).normalize();
  const uSun = uniform(sunVec.clone());
  const uSunView = uniform(new THREE.Vector3(0, 0.7, 0.7));
  const uSunTint = uniform(new THREE.Vector3(...SUN_TINT));
  const uShadeTint = uniform(new THREE.Vector3(...SHADE_TINT));
  const uCamWorld = uniform(new THREE.Vector3());
  const uCamMatrixWorld = uniform(new THREE.Matrix4());
  const uProj = uniform(camera.projectionMatrix.clone());
  const uProjInv = uniform(camera.projectionMatrixInverse.clone());
  const uNear = uniform(camera.near);
  const uFar = uniform(camera.far);
  const uShafts = uniform(0.45);
  const uMist = uniform(1.0);
  const uExposure = uniform(1.12);
  const uSunForward = uniform(0.2);

  const shadowRenderDepthTex = new THREE.DepthTexture(SHADOW_RES, SHADOW_RES);
  shadowRenderDepthTex.type = THREE.FloatType;
  shadowRenderDepthTex.generateMipmaps = false;
  const shadowRenderRt = new THREE.RenderTarget(SHADOW_RES, SHADOW_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: shadowRenderDepthTex,
  });
  const shadowSampleDepthTex = new THREE.DepthTexture(SHADOW_RES, SHADOW_RES);
  shadowSampleDepthTex.type = THREE.FloatType;
  shadowSampleDepthTex.generateMipmaps = false;
  const shadowSampleRt = new THREE.RenderTarget(SHADOW_RES, SHADOW_RES, {
    count: 0,
    samples: 0,
    depthBuffer: true,
    depthTexture: shadowSampleDepthTex,
  });
  const shadowDepthNode = texture(shadowSampleDepthTex);
  const shadowCam = new THREE.OrthographicCamera(-SHADOW_HALF_M, SHADOW_HALF_M, SHADOW_HALF_M, -SHADOW_HALF_M, 0.5, 175);
  const shadowCullCam = new THREE.PerspectiveCamera(64, 1, 0.5, 175);
  const uShadowVP = uniform(new THREE.Matrix4());
  const uShadowInfo = uniform(new THREE.Vector4(1, 1, 1 / SHADOW_RES, SHADOW_HALF_M));
  const uShadowSunY = uniform(0.55);
  let shadowSampleInit = false;

  const _camFwd = new THREE.Vector3();
  const _focusTmp = new THREE.Vector3();
  const _outFocusTmp = new THREE.Vector3();

  const updateShadowCascade = () => {
    camera.getWorldDirection(_camFwd);
    const flatLen = Math.hypot(_camFwd.x, _camFwd.z) || 1;
    const fx = THREE.MathUtils.clamp(camera.position.x + (_camFwd.x / flatLen) * 14, -SITE_HALF + 12, SITE_HALF - 12);
    const fz = THREE.MathUtils.clamp(camera.position.z + (_camFwd.z / flatLen) * 14, -SITE_HALF + 12, SITE_HALF - 12);
    _focusTmp.set(fx, evalTerrainHeight(fx, fz) + 4, fz);

    snapOrthoShadowCamera({
      camera: shadowCam,
      sunDir: sunVec,
      focus: _focusTmp,
      halfExtent: SHADOW_HALF_M,
      resolution: SHADOW_RES,
      distance: 85,
      reversedDepth: Boolean(renderer.reversedDepthBuffer),
      outViewProj: uShadowVP.value,
      outSnappedFocus: _outFocusTmp,
    });
    shadowCullCam.position.copy(_outFocusTmp).addScaledVector(sunVec, 88);
    shadowCullCam.up.copy(shadowCam.up);
    shadowCullCam.lookAt(_outFocusTmp);
    shadowCullCam.updateProjectionMatrix();
    shadowCullCam.updateMatrixWorld(true);
    uShadowInfo.value.set(1, renderer.reversedDepthBuffer ? 1 : 0, 1 / SHADOW_RES, SHADOW_HALF_M);
    uShadowSunY.value = sunVec.y;
  };

  /** Returns `vec2(shadowFactor, inCascadeWeight)` so callers can blend smoothly to `trees.sunAt` outside `30..36 m`. */
  const sampleCascadeTap = (posW: THREE.Node<"vec3">, normalW: THREE.Node<"vec3">, biasScale = 0.0020): THREE.Node<"vec2"> => {
    const nOff = normalW.mul(float(0.05));
    const sOff = uSun.mul(float(0.025));
    const pBiased = posW.add(nOff).add(sOff);
    const clip = uShadowVP.mul(vec4(pBiased, 1));
    const uvC = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)));
    const zRec = clip.z;
    const boxDist = max(abs(clip.x), abs(clip.y)).mul(uShadowInfo.w);
    const inBox = float(1)
      .sub(smoothstep(float(SHADOW_HALF_M - 6), float(SHADOW_HALF_M - 0.5), boxDist))
      .mul(step(float(0.002), zRec))
      .mul(step(zRec, float(0.998)))
      .mul(uShadowInfo.x);
    const bias = float(biasScale).add(float(0.0020).mul(float(1).sub(clamp(uShadowSunY, float(0.1), float(1)))));

    const st = uvC.mul(float(SHADOW_RES));
    const ic = floor(st);
    const f = fract(st);
    const wx0 = float(1).sub(f.x).mul(float(1).sub(f.x)).mul(0.5);
    const wx1 = float(0.5).add(f.x.mul(float(1).sub(f.x)));
    const wx2 = f.x.mul(f.x).mul(0.5);
    const wy0 = float(1).sub(f.y).mul(float(1).sub(f.y)).mul(0.5);
    const wy1 = float(0.5).add(f.y.mul(float(1).sub(f.y)));
    const wy2 = f.y.mul(f.y).mul(0.5);
    const rev = uShadowInfo.y.greaterThan(0.5);

    const tapAt = (ox: number, oy: number) => {
      const px = clamp(ic.add(vec2(ox, oy)), vec2(0), vec2(SHADOW_RES - 1));
      const zTex = textureLoad(shadowDepthNode, ivec2(px), int(0)).r;
      return select(rev, step(zTex, zRec.add(bias)), step(zRec.sub(bias), zTex));
    };
    const row0 = tapAt(-1, -1).mul(wx0).add(tapAt(0, -1).mul(wx1)).add(tapAt(1, -1).mul(wx2));
    const row1 = tapAt(-1, 0).mul(wx0).add(tapAt(0, 0).mul(wx1)).add(tapAt(1, 0).mul(wx2));
    const row2 = tapAt(-1, 1).mul(wx0).add(tapAt(0, 1).mul(wx1)).add(tapAt(1, 1).mul(wx2));
    const pcf = row0.mul(wy0).add(row1.mul(wy1)).add(row2.mul(wy2));
    return vec2(pcf, inBox);
  };

  const sampleCascadeShadow = (posW: THREE.Node<"vec3">, normalW: THREE.Node<"vec3">, biasScale = 0.0020): THREE.Node<"float"> => {
    const tap = sampleCascadeTap(posW, normalW, biasScale);
    return mix(float(1), tap.x, tap.y);
  };

  // --- Species definitions (`Coast redwood` mapped to `redCedar` bark/sprays; near-LOD understory saplings) ---
  const byTreeName = (name: string): TreeSpecies => {
    const found = ALL_SPECIES.find((s) => s.name === name);
    if (!found) throw new Error(`Missing tree species ${name}`);
    return found;
  };

  const redwoodSp = cloneSpecies(byTreeName("Western red cedar"));
  redwoodSp.name = "Coast redwood";
  redwoodSp.barkColor = "#5c3d2c";
  redwoodSp.barkPale = 0.04;
  redwoodSp.buttress = 0.30;
  redwoodSp.sprayHang = 0.58;
  redwoodSp.leafColor = "#22441c";
  redwoodSp.leafColors = ["#21431e", "#2b5222", "#345e25", "#1c381a"];
  redwoodSp.leafVariation = 0.24;
  redwoodSp.treeVariation = 0.16;

  const hemlockSp = cloneSpecies(byTreeName("Western hemlock"));
  hemlockSp.barkColor = "#51392b";
  hemlockSp.barkPale = 0.04;
  hemlockSp.leafColor = "#274c20";

  const firSp = cloneSpecies(byTreeName("Douglas fir"));
  firSp.barkColor = "#5a3d2d";
  firSp.barkPale = 0.04;
  firSp.leafColor = "#24471f";

  const vineMapleSp = cloneSpecies(byTreeName("Elder"));
  vineMapleSp.name = "Vine maple";
  vineMapleSp.barkColor = "#3a2b20";
  vineMapleSp.barkPale = 0.02;
  vineMapleSp.leafColor = "#669e26";
  vineMapleSp.leafColors = ["#74af2c", "#598d21", "#82be32", "#4c7a1c"];
  vineMapleSp.throughTint = [1.42, 1.54, 0.45];
  vineMapleSp.leafVariation = 0.26;
  vineMapleSp.clumpSize = 0.22;
  vineMapleSp.clumpSpread = 0.36;
  vineMapleSp.pads = 0.56;
  vineMapleSp.canopyLift = 0.34;
  vineMapleSp.fork = 0.28;
  vineMapleSp.forkStems = 3;
  vineMapleSp.stemShare = 1.0;
  vineMapleSp.stemRange = [2, 3];

  const goldenSaplingSp = cloneSpecies(byTreeName("Rowan"));
  goldenSaplingSp.name = "Golden sapling";
  goldenSaplingSp.barkColor = "#3c2c20";
  goldenSaplingSp.barkPale = 0.02;
  goldenSaplingSp.leafColor = "#bf8a2c";
  goldenSaplingSp.leafColors = ["#cf9832", "#aa7624", "#deb044", "#8c6120"];
  goldenSaplingSp.throughTint = [1.56, 1.15, 0.36];
  goldenSaplingSp.leafVariation = 0.24;
  goldenSaplingSp.clumpSize = 0.22;
  goldenSaplingSp.clumpSpread = 0.36;
  goldenSaplingSp.pads = 0.52;
  goldenSaplingSp.canopyLift = 0.34;
  goldenSaplingSp.fork = 0.28;
  goldenSaplingSp.forkStems = 3;
  goldenSaplingSp.stemShare = 1.0;
  goldenSaplingSp.stemRange = [2, 3];

  const shrubSp = cloneSpecies(byTreeName("Sea buckthorn"));
  shrubSp.name = "Huckleberry shrub";
  shrubSp.barkColor = "#38291e";
  shrubSp.barkPale = 0.02;
  shrubSp.leafColor = "#5a9124";
  shrubSp.leafColors = ["#68a22a", "#4e7e1e", "#78b230"];
  shrubSp.throughTint = [1.34, 1.48, 0.42];
  shrubSp.leafVariation = 0.24;
  shrubSp.clumpSize = 0.20;
  shrubSp.clumpSpread = 0.32;

  // Indices: 0 = Coast redwood, 1 = Hemlock, 2 = Douglas fir, 3 = Vine maple, 4 = Golden sapling, 5 = Huckleberry shrub
  const treeSpecies: TreeSpecies[] = [redwoodSp, hemlockSp, firSp, vineMapleSp, goldenSaplingSp, shrubSp];

  // --- Place Hero Redwoods + Cathedral Sun-Corridor Stand ---
  const rng = makeRng(20261209);
  const treeInstances: TreeInstance[] = [];
  const addTree = (x: number, z: number, speciesIdx: number, height: number, trunkRadius: number, crownBase: number, crownRadius: number, yaw: number, seed: number) => {
    treeInstances.push({
      x,
      y: evalTerrainHeight(x, z) - 0.14,
      z,
      species: speciesIdx,
      height,
      trunkRadius,
      crownBase,
      crownRadius,
      yaw,
      seed,
    });
  };

  // Hero foreground & cathedral redwoods (`crownBase = 8.0..14.5 m`, keep #0/#10 higher so Shots 1/4/5 receive direct sun!)
  addTree(2.55, 2.4, 0, 48, 1.05, 14.5, 5.8, 1.4, 101); // #0: Hero right trunk Shot 1 & left-center trunk Shot 5
  addTree(-6.4, 1.5, 0, 46, 0.96, 8.4, 6.2, 4.4, 102); // #1: Left frame Shot 1 & rear left Shot 7
  addTree(3.0, -10.2, 0, 50, 1.12, 9.2, 6.6, 2.8, 103); // #2: First right giant Shot 2 & right frame Shot 6
  addTree(5.2, -13.8, 0, 51, 1.2, 9.6, 6.8, 0.6, 104); // #3: Second right giant Shot 2
  addTree(-3.15, -17.0, 0, 49, 1.14, 8.6, 6.5, 4.1, 105); // #4: Left mossy giant Shot 3 & Shot 6
  addTree(0.95, -18.9, 0, 47, 0.94, 9.0, 6.2, 1.9, 106); // #5: Center cathedral giant Shot 3 & Shot 6 (bracketed + broken snag right!)
  addTree(5.6, -21.4, 0, 49, 1.08, 9.4, 6.8, 5.2, 107); // #6: Wide right cathedral giant Shot 3 & Shot 6 (opens sky gap right of #5!)
  addTree(-9.6, -6.4, 0, 46, 1.04, 8.4, 6.3, 2.2, 108); // #7: Left giant Shot 7 & rear backdrop Shot 8
  addTree(-16.2, -0.6, 0, 48, 1.12, 8.2, 6.6, 3.6, 109); // #8: Left-rear redwood behind Shot 8 nurse log
  addTree(-10.6, -1.4, 0, 45, 0.92, 8.0, 6.0, 0.9, 110); // #9: Right-rear redwood behind Shot 8 & mid Shot 7
  addTree(8.8, -1.8, 0, 46, 1.02, 13.5, 5.6, 2.6, 111); // #10: Upper-right redwood Shot 4 & Shot 5
  addTree(0.05, -20.6, 0, 42, 0.72, 8.4, 5.4, 0.4, 112); // #11: Slender twin trunk flanking left-rear of #5 for Shot 3 & Shot 6

  // Sunlit understory broadleaf saplings & shrubs matching UE5 Shots 1, 2, 4, 6, 7, 8
  // Species: 3 = Vine maple (bright green Elder), 4 = Golden sapling (Rowan), 5 = Huckleberry shrub (Sea buckthorn)
  const understorySpecs: [number, number, number, number, number][] = [
    [-3.2, 0.8, 5, 2.3, 0.048], // Shot 1 left backlit green shrub atop boulder
    [-2.8, -2.6, 4, 3.35, 0.062], // Shot 1 & Shot 7 warm golden sapling flanking left trail bank
    [-4.4, -3.4, 3, 3.6, 0.066], // Shot 7 sunlit green sapling beside boulder & nurse log
    [-4.3, -12.2, 3, 3.65, 0.068], // Shot 2 bright green leggy sapling behind boulder terrace
    [-2.45, -11.6, 5, 2.25, 0.048], // Shot 2 second terrace shrub
    [5.9, 0.9, 5, 2.05, 0.046], // Shot 4 upper-left backlit green shrub beside boulder
    [6.5, -0.5, 3, 2.75, 0.054], // Shot 4 upper-right shrub
    [3.65, -13.4, 3, 3.35, 0.064], // Shot 6 right edge backlit green sapling
    [-15.9, 1.2, 3, 3.6, 0.068], // Shot 8 background left green sapling
    [-11.0, 0.3, 4, 3.1, 0.060], // Shot 8 background right amber-olive sapling
    [4.6, -16.2, 3, 2.45, 0.050], // Shot 3 far-right background sunlit green sapling (clear between #4 and #5/#6)
    [8.4, 5.4, 3, 3.5, 0.064],
    [-6.6, -15.4, 3, 3.1, 0.060],
  ];
  understorySpecs.forEach(([x, z, sp, h, tr], i) => {
    addTree(x, z, sp, h, tr, h * 0.38, h * 0.44, rng() * Math.PI * 2, 300 + i * 17);
  });

  // Sun-corridor carving: keep upwind solar beam lanes clear toward hero foreground zones so dramatic diagonal sunbeams hit trunks, brackets, rocks & floor!
  const heroSunTargets: readonly [number, number, number, number][] = [
    [2.55, 2.4, 236, 39], // Shot 1 Hero Trunk #0 + brackets
    [2.55, 2.4, 224, 43], // Shot 5 Hero Trunk #0 + brackets
    [-3.8, -11.0, 256, 38], // Shot 2 boulder terrace
    [0.4, -18.0, 242, 38], // Shot 3 cathedral trunks, snag & ferns
    [6.8, 2.4, 248, 47], // Shot 4 sorrel carpet
    [-0.4, -15.5, 24, 25], // Shot 6 backlit cathedral sunbeam lane
    [-3.4, -0.5, 246, 36], // Shot 7 saplings & trail
    [-13.4, 4.4, 214, 42], // Shot 8 colonized nurse log
  ];
  const blocksHeroSunCorridor = (x: number, z: number, crownRadius: number): boolean => {
    for (const [tx, tz, azDeg] of heroSunTargets) {
      const az = THREE.MathUtils.degToRad(azDeg);
      const sx = Math.sin(az);
      const sz = -Math.cos(az);
      const px = x - tx;
      const pz = z - tz;
      const along = px * sx + pz * sz;
      if (along < 2.0 || along > 48.0) continue;
      const perp = Math.abs(-px * sz + pz * sx);
      if (perp < crownRadius + 3.2) return true;
    }
    return false;
  };

  const shotBlocked = (x: number, z: number): boolean => {
    if (trailDist(x, z) < 2.4 && Math.abs(z) < 26) return true;
    for (const sh of SHOTS) {
      if (Math.hypot(x - sh.pos[0], z - sh.pos[2]) < 3.4) return true;
      if (distPointToSegSq(x, z, sh.pos[0], sh.pos[2], sh.target[0], sh.target[2]) < 2.4 * 2.4) return true;
    }
    if (Math.hypot(x + 13.4, z - 4.4) < 4.2) return true; // Nurse log glade
    if (Math.hypot(x - 5.8, z - 2.4) < 3.6) return true; // Sorrel slope
    if (Math.hypot(x + 3.8, z + 11.2) < 3.6) return true; // Boulder terrace
    for (const t of treeInstances) {
      if (Math.hypot(x - t.x, z - t.z) < (t.trunkRadius ?? 0.6) + 2.5) return true;
    }
    return false;
  };

  // Explicit mid-story conifer bough curtains closing rear vistas (`z ∈ [-14..-38]` and behind Shot 8 `x ∈ [-26..-16]`)
  const subCanopyBackdrop: [number, number, number, number, number][] = [
    [-7.5, -22.5, 16, 4.2, 4.6],
    [-1.2, -26.5, 19, 5.0, 5.2],
    [4.8, -25.0, 17, 4.6, 4.8],
    [9.2, -21.0, 15, 4.0, 4.4],
    [-13.5, -24.5, 18, 4.8, 5.0],
    [-18.5, -8.5, 16, 4.2, 4.6],
    [-21.0, -3.5, 18, 4.8, 5.0],
    [-22.5, 2.5, 15, 4.0, 4.4],
    [-19.5, 7.5, 14, 3.8, 4.2],
    [-6.5, -31.0, 21, 5.5, 5.4],
    [2.5, -32.0, 22, 6.0, 5.6],
    [10.5, -28.0, 20, 5.2, 5.0],
    [-16.0, -16.0, 19, 5.0, 5.0],
    [8.0, -10.5, 14, 3.6, 4.2],
  ];
  subCanopyBackdrop.forEach(([x, z, h, cb, cr], i) => {
    if (!shotBlocked(x, z) && !blocksHeroSunCorridor(x, z, cr)) {
      addTree(x, z, i % 3 === 0 ? 0 : 1, h, 0.28 + (h / 22) * 0.16, cb, cr, rng() * Math.PI * 2, 910 + i * 23);
    }
  });

  // Mid-story graceful Western hemlock bough framers (`height = 10..15.5 m, crownBase = 3.2..4.8 m`)
  const hemlockBoughSpecs: [number, number, number, number, number][] = [
    [-6.2, -13.5, 13.5, 3.6, 4.6],
    [7.2, -16.8, 14.5, 4.0, 4.8],
    [-8.5, -20.5, 15.0, 4.2, 5.0],
    [8.2, -25.0, 15.5, 4.4, 5.2],
    [-14.2, -9.8, 12.8, 3.4, 4.5],
    [-19.2, 2.2, 13.2, 3.5, 4.4],
    [6.5, -7.2, 11.5, 3.2, 4.2],
    [-7.8, 6.2, 12.0, 3.4, 4.3],
    [10.2, 2.5, 13.8, 3.8, 4.6],
    [-3.8, -24.5, 14.2, 4.2, 4.8],
    [-19.5, 0.4, 13.0, 1.9, 4.4],
    [-21.5, 3.6, 12.5, 1.8, 4.2],
    [-17.5, -3.2, 13.5, 2.0, 4.5],
  ];
  hemlockBoughSpecs.forEach(([x, z, h, cb, cr], i) => {
    if (!shotBlocked(x, z) && !blocksHeroSunCorridor(x, z, cr)) {
      addTree(x, z, 1, h, 0.14 + (h / 16) * 0.08, cb, cr, rng() * Math.PI * 2, 820 + i * 31);
    }
  });

  // Cathedral backdrops & perimeter trees closing every horizon sightline (`~176` trees total)
  for (let i = 0; i < 900 && treeInstances.length < 176; i++) {
    const isRim = treeInstances.length >= 102;
    const isMidStory = !isRim && treeInstances.length >= 76;
    const rad = isRim ? 28 + rng() * 36 : isMidStory ? 15 + rng() * 21 : 11 + rng() * 20;
    const ang = rng() * Math.PI * 2;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (Math.abs(x) > SITE_HALF - 3 || Math.abs(z) > SITE_HALF - 3) continue;
    if (shotBlocked(x, z)) continue;

    if (isMidStory) {
      const h = 12 + rng() * 10;
      const rBh = 0.24 + rng() * 0.16;
      const cb = 2.2 + rng() * 2.6;
      const cr = 3.4 + rng() * 1.4;
      if (blocksHeroSunCorridor(x, z, cr)) continue;
      addTree(x, z, rng() < 0.72 ? 1 : 0, h, rBh, cb, cr, rng() * Math.PI * 2, 700 + i * 19);
      continue;
    }

    const spPick = rng();
    const spIdx = spPick < 0.64 ? 0 : spPick < 0.84 ? 1 : spPick < 0.94 ? 2 : 3;
    const isMaple = spIdx === 3;
    const h = isMaple ? 7.5 + rng() * 5 : isRim ? 32 + rng() * 18 : 34 + rng() * 18;
    const rBh = isMaple ? 0.14 + rng() * 0.1 : 0.62 + (h / 50) * (isRim ? 0.78 : 0.92);
    const cb = isMaple ? h * 0.35 : 3.4 + rng() * 5.2;
    const cr = isMaple ? 2.4 + rng() * 1.2 : 4.2 + rng() * 1.4;
    if (!isRim && blocksHeroSunCorridor(x, z, cr)) continue;
    addTree(x, z, spIdx, h, rBh, cb, cr, rng() * Math.PI * 2, 500 + i * 29);
  }

  // --- Build terrain ground mesh with awaited AVIF floor & moss textures ---
  const treeShadeRef: { current: Trees | null } = { current: null };

  // Cathedral canopy gobo dapple (`0.22` forest dapple .. `1.0` warm hero sun apertures)
  const evalCanopyGobo = (xz: THREE.Node<"vec2">) => {
    const raw = float(0.56)
      .add(sin(xz.x.mul(0.34).add(xz.y.mul(0.29))).mul(0.26))
      .add(cos(xz.x.mul(0.71).sub(xz.y.mul(0.63))).mul(0.20));
    const gobo = mix(float(0.34), float(1.0), smoothstep(float(0.24), float(0.76), raw));
    const pocket = (hx: number, hz: number) => float(1).sub(smoothstep(float(1.8), float(4.6), length(xz.sub(vec2(hx, hz)))));
    const heroAperture = max(
      max(pocket(2.55, 2.4), pocket(-3.5, -10.2)),
      max(max(pocket(0.8, -18.5), pocket(6.8, 2.4)), max(pocket(-2.8, -2.4), pocket(-13.0, 4.8))),
    );
    return max(gobo, heroAperture);
  };

  const cosR = 0.7986;
  const sinR = 0.6018;
  const evalTrailMaskGpu = (p: THREE.Node<"vec2">) => {
    const trailD = abs(p.x.sub(sin(p.y.mul(0.082)).mul(1.4).sub(cos(p.y.mul(0.042)).mul(0.55))));
    return float(1)
      .sub(smoothstep(float(0.55), float(1.45), trailD))
      .mul(float(1).sub(smoothstep(float(24), float(38), abs(p.y))));
  };
  const evalMossPatchGpu = (p: THREE.Node<"vec2">, trailM: THREE.Node<"float">) =>
    smoothstep(float(-0.08), float(0.58), sin(p.x.mul(0.32).add(0.4)).mul(cos(p.y.mul(0.29)))).mul(float(1).sub(trailM));
  const floorUvRotB = (p: THREE.Node<"vec2">) =>
    vec2(p.x.mul(cosR).sub(p.y.mul(sinR)), p.x.mul(sinR).add(p.y.mul(cosR))).mul(0.28);
  const floorUvRotMicro = (p: THREE.Node<"vec2">) =>
    vec2(p.x.mul(-sinR).sub(p.y.mul(cosR)), p.x.mul(cosR).sub(p.y.mul(sinR))).mul(2.4);

  const sampleFloorHeightAt = (
    p: THREE.Node<"vec2">,
    mossPatch: THREE.Node<"float">,
    microFade: THREE.Node<"float">,
  ) => {
    const blend = smoothstep(float(-0.5), float(0.5), sin(p.x.mul(0.45)).mul(cos(p.y.mul(0.41))));
    const hA = texture(floorNrmTex, p.mul(0.68)).b;
    const hB = texture(floorNrmTex, floorUvRotB(p)).b;
    const hMicro = texture(floorNrmTex, floorUvRotMicro(p)).b;
    const hMacro = mix(hA, hB, blend);
    const hComb = mix(hMacro, hMacro.mul(0.58).add(hMicro.mul(0.42)), microFade.mul(0.58));
    const hStretched = smoothstep(float(0.05), float(0.40), hComb);
    const hMoss = texture(rocksMossNrmTex, p.mul(1.35)).b;
    return clamp(hStretched.add(hMoss.mul(0.34).mul(mossPatch)), float(0), float(1));
  };

  const groundAlbedoAt = (p: THREE.Node<"vec2">) => {
    const trailM = evalTrailMaskGpu(p);
    const blend = smoothstep(float(-0.5), float(0.5), sin(p.x.mul(0.45)).mul(cos(p.y.mul(0.41))));
    const camD = length(positionWorld.sub(uCamWorld));
    const microFade = float(1).sub(smoothstep(float(1.6), float(6.0), camD));

    const flMacro = mix(texture(floorAlbTex, p.mul(0.68)).rgb, texture(floorAlbTex, floorUvRotB(p)).rgb, blend);
    const flSrgb = mix(flMacro, flMacro.mul(0.48).add(texture(floorAlbTex, floorUvRotMicro(p)).rgb.mul(0.52)), microFade.mul(0.52));
    const flLin = pow(max(flSrgb, vec3(0.004)), vec3(2.2));
    // Rich warm cinnamon-umber redwood path grading into deep moist dark humus & redwood duff
    const duffCol = mix(flLin.mul(vec3(0.62, 0.44, 0.30)), flLin.mul(vec3(1.48, 0.88, 0.52)), trailM);

    const mossUvA = p.mul(1.35);
    const mossUvB = vec2(p.y, p.x.negate()).mul(0.58);
    const mossSrgb = texture(rocksMossTex, mossUvA).rgb.mul(0.62).add(texture(rocksMossTex, mossUvB).rgb.mul(0.38));
    const mossLin = pow(max(mossSrgb, vec3(0.005)), vec3(2.2)).mul(vec3(0.76, 0.98, 0.56));
    const mossPatch = evalMossPatchGpu(p, trailM);
    return mix(duffCol, mossLin, mossPatch.mul(0.46));
  };

  const groundNormAt = (p: THREE.Node<"vec2">, mossPatch: THREE.Node<"float">) => {
    const blend = smoothstep(float(-0.5), float(0.5), sin(p.x.mul(0.45)).mul(cos(p.y.mul(0.41))));
    const camD = length(positionWorld.sub(uCamWorld));
    const microFade = float(1).sub(smoothstep(float(1.6), float(6.0), camD));
    const nFloorXY = mix(texture(floorNrmTex, p.mul(0.68)).xy, texture(floorNrmTex, floorUvRotB(p)).xy, blend)
      .sub(0.5)
      .mul(2.0)
      .add(texture(floorNrmTex, floorUvRotMicro(p)).xy.sub(0.5).mul(microFade.mul(1.22)));
    const nMossXY = texture(rocksMossNrmTex, p.mul(1.35)).xy.sub(0.5).mul(2.0).mul(microFade);
    const nXY = mix(nFloorXY, nMossXY, mossPatch.mul(0.46));
    return normalize(normalWorld.add(vec3(nXY.x.mul(0.54), float(0), nXY.y.mul(0.54))));
  };

  const groundMat = new THREE.MeshBasicNodeMaterial();
  groundMat.colorNode = Fn(() => {
    const baseP = positionWorld.xz.toConst();
    const gBaseN = normalize(normalWorld).toConst();
    const camD = length(positionWorld.sub(uCamWorld)).toConst();
    const microFade = float(1).sub(smoothstep(float(1.6), float(6.0), camD)).toConst();
    const pomFade = float(1).sub(smoothstep(float(8.5), float(14.5), camD)).toConst();
    const trailM0 = evalTrailMaskGpu(baseP).toConst();
    const mossPatch0 = evalMossPatchGpu(baseP, trailM0).toConst();

    // Tangent basis aligned with world (+X, +Z) for branchless 8-step uniform POM raymarch
    const tAxis = normalize(vec3(float(1), float(0), float(0)).sub(gBaseN.mul(gBaseN.x))).toConst();
    const bAxis = normalize(cross(tAxis, gBaseN)).toConst();
    const viewDir = normalize(uCamWorld.sub(positionWorld)).toConst();
    const vDotN = max(dot(viewDir, gBaseN), float(0.26));
    const fullOffsetXZ = vec2(dot(viewDir, tAxis), dot(viewDir, bAxis)).div(vDotN).mul(float(0.046).mul(pomFade)).toConst();

    const hitFound = float(0.0).toVar();
    const hitP = baseP.toVar();
    const prevP = baseP.toVar();
    const prevH = sampleFloorHeightAt(baseP, mossPatch0, microFade).toVar();
    const hitH = prevH.toVar();
    const prevDiff = float(1.0).sub(prevH).toVar();

    for (let s = 1; s <= 8; s++) {
      const stepT = s / 8;
      const layerH = float(1.0 - stepT);
      const tapP = baseP.sub(fullOffsetXZ.mul(stepT)).toConst();
      const tapH = sampleFloorHeightAt(tapP, mossPatch0, microFade).toConst();
      const currDiff = layerH.sub(tapH).toConst();
      const crossed = hitFound.lessThan(0.5).and(currDiff.lessThanEqual(0.0));
      const alpha = clamp(prevDiff.div(max(prevDiff.sub(currDiff), float(1e-4))), float(0), float(1));
      hitP.assign(select(crossed, mix(prevP, tapP, alpha), hitP));
      hitH.assign(select(crossed, mix(prevH, tapH, alpha), hitH));
      hitFound.assign(select(crossed, float(1.0), hitFound));
      prevP.assign(tapP);
      prevH.assign(tapH);
      prevDiff.assign(currDiff);
    }

    // 5-step unrolled POM self-shadowing along direct sun direction
    const sunDenom = max(dot(uSun, gBaseN), float(0.14));
    const sunOffsetXZ = vec2(dot(uSun, tAxis), dot(uSun, bAxis)).div(sunDenom).mul(float(0.085).mul(pomFade)).toConst();
    const maxHorizExcess = float(0.0).toVar();
    for (let k = 1; k <= 5; k++) {
      const st = k / 5;
      const sTapH = sampleFloorHeightAt(hitP.add(sunOffsetXZ.mul(st)), mossPatch0, microFade);
      const rayH = hitH.add(float(st * 0.55));
      maxHorizExcess.assign(max(maxHorizExcess, sTapH.sub(rayH)));
    }
    const pomSelfShadow = mix(float(1.0), float(0.34), clamp(maxHorizExcess.mul(3.2), float(0), float(1))).toConst();
    const pomCavityAo = mix(float(0.48), float(1.08), hitH).toConst();

    const base = groundAlbedoAt(hitP).toConst();
    const gN = groundNormAt(hitP, mossPatch0).toConst();
    const nDot = max(dot(gN, uSun), float(0));
    const casc = sampleCascadeTap(positionWorld, normalWorld, 0.0018);
    const canopySun = treeShadeRef.current ? treeShadeRef.current.sunAt(positionWorld.xz) : float(1);
    const perimeterShade = mix(float(0.06), float(1.0), float(1).sub(smoothstep(float(24.0), float(38.0), length(positionWorld.xz))));
    const sunVis = mix(canopySun, casc.x, casc.y).mul(perimeterShade).mul(evalCanopyGobo(positionWorld.xz)).mul(pomSelfShadow);
    const upSky = clamp(gN.y.mul(0.5).add(0.5), float(0), float(1));
    const lit = base.mul(pomCavityAo).mul(uShadeTint.mul(mix(float(0.38), float(0.95), upSky)).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(lit, 1);
  })();

  const groundGeo = new THREE.PlaneGeometry(SITE_SIZE, SITE_SIZE, 320, 320);
  groundGeo.rotateX(-Math.PI / 2);
  {
    const warpAxis = (v: number) => {
      const u = v / SITE_HALF;
      return u * (0.28 + 0.72 * u * u) * SITE_HALF;
    };
    const pos = groundGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const wx = warpAxis(pos.getX(i));
      const wz = warpAxis(pos.getZ(i));
      pos.setXYZ(i, wx, evalTerrainHeight(wx, wz), wz);
    }
    pos.needsUpdate = true;
    groundGeo.computeVertexNormals();
  }
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.receiveShadow = true;
  groundMesh.castShadow = false;
  scene.add(groundMesh);

  // Deep forest-canopy sky dome
  const skyGeo = new THREE.SphereGeometry(280, 24, 16);
  const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  skyMat.colorNode = Fn(() => {
    const d = normalize(positionWorld.sub(uCamWorld));
    const h = clamp(d.y, float(0), float(1));
    const horizonCol = vec3(0.005, 0.018, 0.026);
    const zenithCol = vec3(0.025, 0.065, 0.09);
    const sunGlow = pow(max(dot(d, uSun), float(0)), float(14)).mul(vec3(1.15, 0.92, 0.66)).mul(0.55);
    return vec4(mix(horizonCol, zenithCol, pow(h, float(0.62))).add(sunGlow), 1);
  })();
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);

  // --- Create `webgpu-trees` stand with `cambium` native bark, collars, 3D shoot-foliage & `scans.looks` ---
  const trees = createTrees({
    trees: treeInstances,
    species: treeSpecies,
    look: "real",
    growthModel: "cambium",
    variants: { mostShapes: 2 },
    scans: {
      shootFoliage: true,
      looks: {
        "Coast redwood": {
          bark: "redCedar",
          barkScale: 1.55,
          leaves: "redCedarSpray",
          leafCm: 28,
          spray: "sprays",
          hang: 0.42,
        },
        "Vine maple": {
          bark: "hornbeam",
          barkScale: 0.55,
          leaves: "sycMaple",
          leafCm: 7.0,
          spray: "opposite",
        },
        "Golden sapling": {
          bark: "hornbeam",
          barkScale: 0.5,
          leaves: "alder",
          leafCm: 6.0,
          spray: "alternate",
        },
        "Huckleberry shrub": {
          bark: "ridged",
          barkScale: 0.4,
          leaves: "elliptic",
          leafCm: 3.8,
          spray: "alternate",
        },
      },
    },
    world: {
      sun: () => float(1),
      sun3d: (at) => sampleCascadeShadow(at, vec3(0, 1, 0), 0.0022),
      woodSun: (at, n) => sampleCascadeShadow(at, n, 0.0020),
      ground: (xz) => groundHeightAt(xz),
    },
  });
  treeShadeRef.current = trees;
  trees.environment.sun.copy(sunVec);
  trees.environment.sunTint.set(...SUN_TINT);
  trees.environment.shadeTint.set(...SHADE_TINT);
  trees.environment.wind.set(0.8, 0.3, 1.2);
  trees.environment.wetness = 0.28;
  trees.style.bark = 1.55;
  trees.style.moss = 0.40;
  trees.style.lichen = 0;
  trees.style.dabScale = 0.72;
  trees.style.through = 0.90;
  trees.style.throughPower = 2.2;
  trees.style.throughVary = 0.85;
  trees.style.selfShade = 0.88;
  trees.detail.nearPx = 36;
  trees.detail.farPx = 14;
  trees.detail.impostorPx = 6;
  trees.detail.range = 190;
  scene.add(trees.object);

  // --- Create `webgpu-rocks` (dark forest basalt & schist boulders blanketed in lush 3D moss) ---
  const mossyBasalt: RockSpecies = {
    ...ROCK_SPECIES.mossyWoodlandBoulder,
    id: "mossyBasalt",
    name: "Mossy basalt boulder",
    scanLayer: 4,
    baseColor: "#3b3a35",
    veinColor: "#4f4d46",
    mossAffinity: 1.0,
    lichenAffinity: 0.12,
    roughness: 0.84,
  };
  const slateLedge: RockSpecies = {
    ...ROCK_SPECIES.alpineSchistCrag,
    id: "slateLedge",
    height: 1.32,
    radius: 1.8,
    scanLayer: 1,
    baseColor: "#3e3d38",
    veinColor: "#535048",
    mossAffinity: 1.0,
    lichenAffinity: 0.12,
  };
  const trailStone: RockSpecies = {
    ...ROCK_SPECIES.graniteErratic,
    id: "trailStone",
    height: 0.48,
    radius: 0.85,
    scanLayer: 2,
    baseColor: "#6c655b",
    veinColor: "#857d70",
    mossAffinity: 0.25,
    lichenAffinity: 0.18,
  };
  const rockSpecies: RockSpecies[] = [mossyBasalt, slateLedge, trailStone];

  const rockPlacements: RockPlacement[] = [
    // Shot 1 left foreground mossy boulder ledge
    { x: -2.8, z: 3.6, species: 0, scale: 1.38, yaw: 0.4, seed: 11 },
    { x: -3.4, z: 1.6, species: 1, scale: 1.15, yaw: 1.8, seed: 12 },
    // Shot 2 6-boulder 3-tier mossy boulder terrace + weathered trail stone bottom-left
    { x: -2.9, z: -8.7, species: 0, scale: 1.12, yaw: 0.5, seed: 21 },
    { x: -4.4, z: -9.1, species: 1, scale: 1.18, yaw: 2.1, seed: 22 },
    { x: -3.5, z: -10.3, species: 0, scale: 1.38, yaw: 1.1, seed: 23 },
    { x: -5.3, z: -10.5, species: 0, scale: 1.26, yaw: 3.0, seed: 24 },
    { x: -4.2, z: -11.7, species: 1, scale: 1.48, yaw: 1.6, seed: 25 },
    { x: -2.6, z: -11.4, species: 0, scale: 1.15, yaw: 2.6, seed: 26 },
    { x: -2.35, z: -5.4, species: 2, scale: 0.76, yaw: 0.9, seed: 27 },
    // Shot 3 mossy boulder hump mid-left
    { x: -0.9, z: -14.2, species: 0, scale: 0.95, yaw: 2.1, seed: 31 },
    { x: -3.4, z: -13.6, species: 0, scale: 0.88, yaw: 0.7, seed: 32 },
    // Shot 4 upper-left & right-flank mossy boulders beside sorrel carpet
    { x: 5.4, z: 0.6, species: 0, scale: 1.22, yaw: 1.2, seed: 41 },
    { x: 6.4, z: 0.5, species: 0, scale: 1.05, yaw: 2.8, seed: 42 },
    { x: 9.2, z: 1.1, species: 0, scale: 0.92, yaw: 1.5, seed: 43 },
    // Shot 5 mossy boulders left & rear
    { x: 5.8, z: -1.8, species: 0, scale: 0.95, yaw: 0.3, seed: 51 },
    { x: 0.5, z: -2.2, species: 0, scale: 0.8, yaw: 1.9, seed: 52 },
    // Shot 7 trailside mossy boulders
    { x: -4.2, z: -2.2, species: 0, scale: 1.12, yaw: 2.4, seed: 71 },
    { x: -3.1, z: -0.8, species: 0, scale: 0.68, yaw: 0.5, seed: 72 },
    // Shot 8 nurse-log glade flanking dark mossy boulders + dense background rocky backdrop
    { x: -16.8, z: 4.1, species: 0, scale: 1.38, yaw: 1.1, seed: 81 },
    { x: -11.7, z: 4.3, species: 0, scale: 0.78, yaw: 2.2, seed: 82 },
    { x: -13.8, z: -1.2, species: 1, scale: 1.45, yaw: 0.8, seed: 83 },
    { x: -12.0, z: -0.4, species: 0, scale: 0.92, yaw: 1.7, seed: 84 },
    { x: -15.4, z: 0.2, species: 0, scale: 1.05, yaw: 2.9, seed: 85 },
    { x: -17.8, z: 1.4, species: 1, scale: 1.55, yaw: 0.6, seed: 86 },
    { x: -16.4, z: -0.2, species: 0, scale: 1.35, yaw: 2.1, seed: 87 },
    { x: -19.2, z: 2.8, species: 1, scale: 1.6, yaw: 1.4, seed: 88 },
    { x: -15.2, z: -1.6, species: 0, scale: 1.25, yaw: 2.7, seed: 89 },
  ];
  for (let i = 0; i < 36; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 8 + rng() * 28;
    const rx = Math.cos(ang) * rad;
    const rz = Math.sin(ang) * rad;
    if (trailDist(rx, rz) < 1.55) continue;
    rockPlacements.push({
      x: rx,
      z: rz,
      species: i % 5 === 0 ? 1 : 0,
      scale: 0.42 + rng() * 0.88,
      yaw: rng() * Math.PI * 2,
      seed: 200 + i * 19,
    });
  }

  const packedRockInstances = packRocks(rockPlacements, rockSpecies, (x, z) => evalTerrainHeight(x, z));
  const packedMossyRocks = packRocks(
    rockPlacements.filter((r) => r.species !== 2),
    rockSpecies,
    (x, z) => evalTerrainHeight(x, z),
  );
  const rockCollider = createRockCollider({ instances: packedMossyRocks, species: rockSpecies });

  const rocks: Rocks = createRocks({
    instances: packedRockInstances,
    species: rockSpecies,
    scans: true,
    world: {
      ground: (xz) => groundHeightAt(xz),
      sun: (xz, y) => {
        const yAt = y ?? groundHeightAt(xz);
        const casc = sampleCascadeTap(vec3(xz.x, yAt, xz.y), vec3(0, 1, 0), 0.0022);
        return mix(trees.sunAt(xz), casc.x, casc.y).mul(evalCanopyGobo(xz));
      },
      sky: () => float(0.68),
      tint: () => vec3(0.95, 1.0, 0.9),
    },
  });
  rocks.environment.sun.copy(sunVec);
  rocks.environment.sunTint.set(...SUN_TINT);
  rocks.environment.shadeTint.set(...SHADE_TINT);
  rocks.environment.wetness = 0.28;
  rocks.environment.moss = 1.35;
  rocks.environment.lichen = 0.14;
  scene.add(rocks.object);

  // --- Create `webgpu-flora` hero understory ---
  const redwoodSorrel: FloraSpecies = {
    ...FLORA_SPECIES.woodSorrel,
    id: "redwoodSorrel",
    name: "Redwood sorrel",
    season: "evergreen",
    foliageColor: "#214411",
    baseColor: "#0d1a07",
    accentShare: 0,
    height: 0.16,
    radius: 0.24,
    stiffness: 0.45,
  };
  const rustSwordFern: FloraSpecies = {
    ...FLORA_SPECIES.swordFern,
    id: "rustSwordFern",
    name: "Senescent sword fern",
    foliageColor: "#7d5522",
    baseColor: "#4a3115",
    accentColor: "#9c6a28",
    accentShare: 0.85,
    height: 0.62,
    radius: 0.72,
  };
  const amberShelfConk: FloraSpecies = {
    ...FLORA_SPECIES.tinderConk,
    id: "amberShelfConk",
    name: "Redwood amber conk",
    foliageColor: "#8c6742",
    baseColor: "#ecd6a8",
    accentColor: "#dfc184",
    accentShare: 0.9,
    height: 0.17,
    radius: 0.26,
  };
  const warmArtistConk: FloraSpecies = {
    ...FLORA_SPECIES.turkeyTail,
    id: "warmArtistConk",
    name: "Redwood shelf conk",
    foliageColor: "#2c190c",
    baseColor: "#6d553b",
    accentColor: "#d6b884",
    accentShare: 0.92,
    height: 0.27,
    radius: 0.34,
  };
  const artistConkGeos = [0, 1, 2].map((v) => ({
    tier0: makeArtistConkGeometry({ variant: v, tier: 0, quality: "hero" }),
    tier1: makeArtistConkGeometry({ variant: v, tier: 1, quality: "hero" }),
  }));
  const artistConkPool: FloraVariantSet = {
    species: warmArtistConk,
    variants: artistConkGeos.map((g, idx) => ({
      index: idx,
      code: `FDNA1-CONK-${idx}`,
      dna: null as unknown as FloraVariantSet["variants"][number]["dna"],
      ecophene: "shaded",
      seed: 700 + idx,
      tier0: g.tier0,
      tier1: g.tier1,
      metrics: { vertexCount: 0, triangleCount: 0, lodTriangleCount: 0, maxHeight: 0.16, maxRadius: 0.32 },
    })),
    toRecipe: () => ({
      version: 1,
      species: warmArtistConk,
      picked: artistConkGeos.map((_, idx) => ({ index: idx, ecophene: "shaded", seed: 700 + idx, dna: `FDNA1-CONK-${idx}` })),
    }),
    dispose: () => {
      for (const g of artistConkGeos) {
        g.tier0.dispose();
        g.tier1.dispose();
      }
    },
  };
  const giantNurseLog: FloraSpecies = {
    ...FLORA_SPECIES.nurseLog,
    id: "giantNurseLog",
    name: "Old-growth nurse log",
    foliageColor: "#4a3322",
    baseColor: "#2a1b12",
    accentColor: "#3b6820",
    accentShare: 0.88,
    height: 0.56,
    radius: 2.05,
  };

  // Species indices:
  // 0: redwoodSorrel, 1: swordFern, 2: rustSwordFern, 3: ladyFern, 4: giantNurseLog,
  // 5: amberShelfConk, 6: warmArtistConk, 7: sulphurShelf, 8: tinderConk
  const floraSpecies: FloraSpecies[] = [
    redwoodSorrel,
    FLORA_SPECIES.swordFern,
    rustSwordFern,
    FLORA_SPECIES.ladyFern,
    giantNurseLog,
    amberShelfConk,
    warmArtistConk,
    FLORA_SPECIES.sulphurShelf,
    FLORA_SPECIES.tinderConk,
  ];
  const floraPlacements: FloraPlacement[] = [];

  const placeOnGround = (p: Omit<FloraPlacement, "y"> & { y?: number }) => {
    floraPlacements.push({
      ...p,
      y: p.y ?? evalTerrainHeight(p.x, p.z) - 0.015,
    });
  };

  const isOccupied = (x: number, z: number, minTreePad = 0.55, minRockPad = 0.45): boolean => {
    if (trailDist(x, z) < 0.72 && Math.abs(z) < 26) return true;
    for (let k = 0; k < 24 && k < treeInstances.length; k++) {
      const t = treeInstances[k];
      if (Math.hypot(x - t.x, z - t.z) < (t.trunkRadius ?? 0.5) * 1.15 + minTreePad) return true;
    }
    for (let k = 0; k < 24 && k < rockPlacements.length; k++) {
      const r = rockPlacements[k];
      const sp = rockSpecies[Number(r.species)];
      const rad = (r.radius ?? sp.radius * (r.scale ?? 1)) * 0.75 + minRockPad;
      if (Math.hypot(x - r.x, z - r.z) < rad) return true;
    }
    return false;
  };

  // A. Trunk-mounted brackets aimed directly toward desired world facing vector `[aimX, aimZ]`
  const bracketShadowPos: number[] = [];
  const bracketShadowUv: number[] = [];
  const bracketShadowIdx: number[] = [];
  const mountBracketAimed = (
    treeIdx: number,
    h: number,
    aimX: number,
    aimZ: number,
    speciesIdx: 5 | 6 | 7 | 8,
    scale: number,
    seed: number,
  ) => {
    const tr = treeInstances[treeIdx];
    const foot = trees.feet[treeIdx];
    const ty = tr.y ?? evalTerrainHeight(tr.x, tr.z);
    const aLen = Math.hypot(aimX, aimZ) || 1;
    const tx = aimX / aLen;
    const tz = aimZ / aLen;

    let bestSurf = evalStemSurfaceAndNormal(foot.stems[0], foot.raileB, [tr.x, ty, tr.z], h, 0);
    let bestDot = -Infinity;
    let bestTh = 0;
    for (let i = 0; i < 64; i++) {
      const th = (i / 64) * Math.PI * 2;
      const cand = evalStemSurfaceAndNormal(foot.stems[0], foot.raileB, [tr.x, ty, tr.z], h, th);
      const d = cand.normal[0] * tx + cand.normal[2] * tz;
      if (d > bestDot) {
        bestDot = d;
        bestSurf = cand;
        bestTh = th;
      }
    }
    const yaw = Math.atan2(-bestSurf.normal[0], bestSurf.normal[2]);
    floraPlacements.push({
      x: bestSurf.position[0] - bestSurf.normal[0] * 0.015,
      y: bestSurf.position[1],
      z: bestSurf.position[2] - bestSurf.normal[2] * 0.015,
      species: speciesIdx,
      scale,
      yaw,
      seed,
    });

    const pBase = bracketShadowPos.length / 3;
    const uSteps = 9;
    const vSteps = 11;
    const yMin = Math.max(0.04, h - 0.56 * scale);
    const yMax = h + 0.04 * scale;
    for (let iv = 0; iv < vSteps; iv++) {
      const v = iv / (vSteps - 1);
      const yH = yMin + (yMax - yMin) * v;
      for (let iu = 0; iu < uSteps; iu++) {
        const u = iu / (uSteps - 1);
        const dTh = (u * 2 - 1) * 0.34 * scale;
        const surf = evalStemSurfaceAndNormal(foot.stems[0], foot.raileB, [tr.x, ty, tr.z], yH, bestTh + dTh);
        bracketShadowPos.push(
          surf.position[0] + surf.normal[0] * 0.012,
          surf.position[1] + surf.normal[1] * 0.012,
          surf.position[2] + surf.normal[2] * 0.012,
        );
        bracketShadowUv.push(u, v);
      }
    }
    for (let iv = 0; iv < vSteps - 1; iv++) {
      for (let iu = 0; iu < uSteps - 1; iu++) {
        const a = pBase + iv * uSteps + iu;
        const b = a + uSteps;
        bracketShadowIdx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  };

  // Hero Trunk #0 (`[2.55, 2.4]`) — 2 flat tiered `warmArtistConk` shelf clusters for Shot 1 & Shot 5
  mountBracketAimed(0, 1.26, -0.68, 0.73, 6, 1.38, 701); // Sunlit warm cream-ochre shelf casting downward shadow in Shot 5
  mountBracketAimed(0, 1.88, -0.78, 0.62, 6, 1.4, 703); // Upper shelf cluster visible in Shot 1 & Shot 5
  // Hero Trunk #2 (`[3.0, -10.2]`) in Shot 2
  mountBracketAimed(2, 1.24, -0.88, 0.46, 6, 1.32, 711);
  mountBracketAimed(2, 2.25, -0.86, 0.5, 6, 1.15, 712);
  // Hero Trunks #5 & #6 in Shot 3 & Shot 6 (keep Trunk #4 clean mossy bark in Shot 3)
  mountBracketAimed(5, 1.68, -0.45, 0.89, 6, 1.44, 721); // Sunlit cream-ochre central trunk conk in Shot 3
  mountBracketAimed(5, 2.15, -0.5, 0.86, 6, 1.12, 722);
  mountBracketAimed(6, 1.54, -0.62, 0.78, 6, 1.22, 724);

  const bracketShadowGeo = new THREE.BufferGeometry();
  bracketShadowGeo.setAttribute("position", new THREE.Float32BufferAttribute(bracketShadowPos, 3));
  bracketShadowGeo.setAttribute("uv", new THREE.Float32BufferAttribute(bracketShadowUv, 2));
  bracketShadowGeo.setIndex(bracketShadowIdx);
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
    const dy = shUv.y.sub(0.70).div(0.50);
    const topClip = smoothstep(float(0.98), float(0.84), shUv.y);
    const edgeFade = smoothstep(float(0.0), float(0.22), shUv.x)
      .mul(smoothstep(float(1.0), float(0.78), shUv.x))
      .mul(smoothstep(float(0.0), float(0.25), shUv.y));
    const shadowAlpha = clamp(exp(dx.mul(dx).add(dy.mul(dy)).mul(-1.45)).mul(topClip).mul(edgeFade).mul(0.72), float(0), float(0.72));
    return vec4(vec3(0.0, 0.0, 0.0), shadowAlpha);
  })();
  const bracketShadowMesh = new THREE.Mesh(bracketShadowGeo, bracketShadowMat);
  bracketShadowMesh.castShadow = false;
  bracketShadowMesh.receiveShadow = false;
  scene.add(bracketShadowMesh);

  // B. Colonized hollow mossy `giantNurseLog`s
  // Shot 8 centerpiece hollow mossy nurse log (lifted cleanly above dark humus at `yaw: -2.02`)
  placeOnGround({ x: -13.4, z: 4.4, y: evalTerrainHeight(-13.4, 4.4) + 0.075, species: 4, scale: 1.18, yaw: -2.02, seed: 801 });
  // Shot 2 lower-left mossy nurse log beside trail stone
  placeOnGround({ x: -2.6, z: -6.2, species: 4, scale: 0.76, yaw: 0.16, seed: 802 });
  // Shot 5 upper-right mossy nurse log behind trunk
  placeOnGround({ x: 5.2, z: -3.4, species: 4, scale: 0.82, yaw: 1.48, seed: 803 });
  // Shot 3 / Shot 6 mid-ground nurse log
  placeOnGround({ x: 2.2, z: -14.8, species: 4, scale: 0.74, yaw: 1.92, seed: 804 });
  // Shot 7 mid-left nurse log (flanking left trail bank cleanly)
  placeOnGround({ x: -4.6, z: -1.8, species: 4, scale: 0.74, yaw: 0.42, seed: 805 });

  // C. Hero `swordFern`, warm golden-rust `rustSwordFern` & `ladyFern` banks
  const addFern = (x: number, z: number, kind: "sword" | "rust" | "lady" = "sword", scale = 1.05) => {
    if (trailDist(x, z) < 0.78 && Math.abs(z) < 26) return;
    if (inCameraClearWedge(x, z, 1.55)) return;
    placeOnGround({
      x,
      z,
      species: kind === "rust" ? 2 : kind === "lady" ? 3 : 1,
      scale,
      yaw: rng() * Math.PI * 2,
      seed: Math.floor(rng() * 10000),
    });
  };

  // Shot 1 foreground trail edges + Shot 5 root-collar ferns
  for (let i = 0; i < 52; i++) {
    const z = -2.0 + rng() * 10.5;
    const tc = trailCenterX(z);
    const side = i % 2 === 0 ? -1 : 1;
    const off = 0.88 + Math.pow(rng(), 0.75) * 3.8;
    const fx = tc + side * off;
    if (!isOccupied(fx, z, 0.25, 0.2)) {
      const kPick = rng();
      addFern(fx, z, kPick < 0.24 ? "rust" : kPick < 0.42 ? "lady" : "sword", 0.86 + rng() * 0.42);
    }
  }
  // 10 arching root-collar sword ferns hugging Hero Trunk #0 (`[2.55, 2.4]`) for Shot 5
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 + 0.2;
    const fx = 2.55 + Math.cos(ang) * 1.42;
    const fz = 2.4 + Math.sin(ang) * 1.42;
    if (!inCameraClearWedge(fx, fz, 1.35)) addFern(fx, fz, i % 5 === 0 ? "rust" : "sword", 0.96 + rng() * 0.28);
  }

  // Shot 3 left-side golden-rust + lush green sword fern bank (`x ∈ [-4.8, -1.1], z ∈ [-16.5, -12.2]`)
  for (let i = 0; i < 52; i++) {
    const x = -4.8 + rng() * 3.7;
    const z = -16.5 + rng() * 4.3;
    if (!isOccupied(x, z, 0.22, 0.16)) {
      addFern(x, z, rng() < 0.42 ? "rust" : rng() < 0.65 ? "sword" : "lady", 0.88 + rng() * 0.48);
    }
  }

  // Shot 2 & Shot 6 lush fern banks & boulder terrace crevices
  const shot2TerraceFerns: [number, number][] = [
    [-3.1, -8.3],
    [-4.1, -8.6],
    [-3.3, -9.8],
    [-4.8, -9.9],
    [-3.8, -11.1],
    [-4.9, -11.3],
    [-2.7, -10.8],
    [-2.2, -9.4],
  ];
  for (const [fx, fz] of shot2TerraceFerns) addFern(fx, fz, "sword", 0.96);
  for (let i = 0; i < 95; i++) {
    const x = -8.5 + rng() * 16.5;
    const z = -22 + rng() * 18;
    if (!isOccupied(x, z, 0.2, 0.15)) {
      const kPick = rng();
      addFern(x, z, kPick < 0.22 ? "rust" : kPick < 0.46 ? "lady" : "sword", 0.84 + rng() * 0.5);
    }
  }

  // Shot 8 nurse-log glade framing ring (keep camera-to-mouth corridor clear; crisp 3D sword ferns left/bottom-left/rear)
  const shot8FgFerns: [number, number][] = [
    [-11.8, 7.1],
    [-14.4, 6.9],
    [-11.2, 7.4],
    [-12.3, 4.75],
    [-14.6, 5.6],
    [-15.2, 4.8],
  ];
  for (const [fx, fz] of shot8FgFerns) addFern(fx, fz, "sword", 1.04);
  for (let i = 0; i < 68; i++) {
    const ang = rng() * Math.PI * 2;
    const r = 1.9 + rng() * 4.8;
    const x = -13.4 + Math.cos(ang) * r;
    const z = 4.4 + Math.sin(ang) * r;
    if (x > -12.8 && x < -9.2 && z > 4.2 && z < 9.0) continue;
    if (Math.hypot(x + 13.4, z - 4.4) < 1.9) continue;
    if (!isOccupied(x, z, 0.25, 0.2)) addFern(x, z, rng() < 0.18 ? "rust" : rng() < 0.36 ? "lady" : "sword", 0.84 + rng() * 0.44);
  }

  // Helper: evaluate world-space position & normal on a `giantNurseLog` spine (`radius=2.05, height=0.56`)
  const evalNurseLogSurface = (
    logX: number,
    logZ: number,
    logY: number,
    logScale: number,
    logYaw: number,
    u: number,
    radOff: number,
  ): { pos: [number, number, number]; norm: [number, number, number] } => {
    const taper = Math.max(0.55, 1.12 - 0.3 * u + (u < 0.22 ? 0.22 * Math.pow(1 - u / 0.22, 2) : 0));
    const spX = -1 + u * 2;
    const spY = 0.27 + 0.048 * Math.sin(u * Math.PI);
    const th = Math.PI * 0.5 + radOff;
    const ny = Math.sin(th);
    const nz = Math.cos(th);
    const r = 0.51 * taper;
    const localX = spX;
    const localY = spY + ny * r;
    const localZ = nz * r;

    const rad = 2.05 * logScale;
    const h = 0.56 * logScale;
    const sx = localX * rad;
    const syH = localY * h;
    const sz = localZ * h;
    const cy = Math.cos(logYaw);
    const sy = Math.sin(logYaw);
    const rx = sx * cy - sz * sy;
    const rz = sx * sy + sz * cy;

    const [gnx, gny, gnz] = evalTerrainNormal(logX, logZ);
    const ux = gnx * 0.92;
    const uy = gny * 0.92 + 0.08;
    const uz = gnz * 0.92;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    const uVec: [number, number, number] = [ux / uLen, uy / uLen, uz / uLen];
    let tx = uVec[1];
    let ty = -uVec[0];
    let tz = 0;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
    const bx = ty * uVec[2] - tz * uVec[1];
    const by = tz * uVec[0] - tx * uVec[2];
    const bz = tx * uVec[1] - ty * uVec[0];

    const wx = logX + tx * rx + uVec[0] * syH + bx * rz;
    const wy = logY + ty * rx + uVec[1] * syH + by * rz;
    const wz = logZ + tz * rx + uVec[2] * syH + bz * rz;

    const nRotX = -nz * sy;
    const nRotZ = nz * cy;
    const nwx = tx * nRotX + uVec[0] * ny + bx * nRotZ;
    const nwy = ty * nRotX + uVec[1] * ny + by * nRotZ;
    const nwz = tz * nRotX + uVec[2] * ny + bz * nRotZ;
    const nLen = Math.hypot(nwx, nwy, nwz) || 1;
    return { pos: [wx, wy, wz], norm: [nwx / nLen, nwy / nLen, nwz / nLen] };
  };

  // Epiphytic young sword ferns rooted in dorsal Shot 8 nurse-log decay clefts & boulder-terrace crevices
  const shot8LogY = evalTerrainHeight(-13.4, 4.4) + 0.075;
  for (const [idx, uPos, radOff, fScale] of [
    [0, 0.28, 0.08, 0.44],
    [1, 0.54, -0.1, 0.58],
    [2, 0.78, 0.06, 0.48],
  ] as const) {
    const s = evalNurseLogSurface(-13.4, 4.4, shot8LogY, 1.18, -2.02, uPos, radOff);
    placeOnGround({
      x: s.pos[0],
      y: s.pos[1] - 0.03,
      z: s.pos[2],
      species: 1,
      scale: fScale,
      yaw: rng() * Math.PI * 2,
      seed: 9300 + idx,
    });
  }
  const creviceFernSpots: [number, number, number][] = [
    [-3.15, -9.2, 0.74],
    [-4.45, -10.4, 0.82],
    [-3.85, -11.4, 0.78],
    [-16.5, 3.8, 0.72],
  ];
  creviceFernSpots.forEach(([bx, bz, fScale], idx) => {
    const hit = rockCollider.heightAt(bx, bz);
    placeOnGround({
      x: bx,
      y: hit ? hit.y - 0.03 : evalTerrainHeight(bx, bz) - 0.02,
      z: bz,
      species: 1,
      scale: fScale,
      yaw: rng() * Math.PI * 2,
      seed: 9400 + idx,
    });
  });

  // General grove ferns (`~750` clumps)
  for (let i = 0; i < 1200 && floraPlacements.length < 960; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 2.2 + Math.sqrt(rng()) * 32;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (x > -12.8 && x < -9.2 && z > 4.2 && z < 9.0) continue;
    if (Math.hypot(x - 5.8, z - 2.4) < 3.2) continue; // Keep Shot 4 sorrel carpet open to the sky!
    if (isOccupied(x, z, 0.28, 0.22)) continue;
    const kPick = rng();
    addFern(x, z, kPick < 0.2 ? "rust" : kPick < 0.44 ? "lady" : "sword", 0.8 + rng() * 0.5);
  }

  // Framing sword ferns around Shot 4's upper & right rim
  const shot4RimFerns: [number, number][] = [
    [8.4, 0.2],
    [9.0, 1.6],
    [6.6, -0.9],
    [4.7, 1.5],
    [8.8, 2.6],
    [7.4, -0.6],
  ];
  for (const [fx, fz] of shot4RimFerns) addFern(fx, fz, "sword", 0.96);

  // D. Dense continuous 3D V-folded `redwoodSorrel` carpets with dark organic humus windows
  const addSorrel = (x: number, z: number, scale = 1.0) => {
    placeOnGround({
      x,
      z,
      species: 0,
      scale,
      yaw: rng() * Math.PI * 2,
      seed: Math.floor(rng() * 10000),
    });
  };

  const sorrelHotspots: [number, number, number, number, number][] = [
    [6.8, 2.4, 4.2, 3.8, 540], // Shot 4 dense Oxalis carpet & Shot 5 right-front bank
    [-11.4, 6.2, 3.4, 3.2, 460], // Shot 8 foreground-right & nurse-log collar
    [-4.6, 1.6, 4.0, 4.2, 400], // Shot 7 sorrel glade
    [-1.0, -10.5, 4.8, 5.8, 420], // Shot 3 foreground & trail banks
    [-1.5, 4.2, 3.0, 4.0, 300], // Shot 1 trail flanks
  ];
  for (const [cx, cz, rx, rz, targetN] of sorrelHotspots) {
    let placed = 0;
    for (let k = 0; k < targetN * 3 && placed < targetN; k++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng());
      const x = cx + Math.cos(a) * rx * d;
      const z = cz + Math.sin(a) * rz * d;
      const colonyNoise = Math.sin(x * 1.45 + z * 0.95) + 0.65 * Math.cos(x * 2.6 - z * 2.1);
      if (colonyNoise < (cx === 6.8 ? 0.24 : 0.08)) continue;
      if (Math.hypot(x + 12.3, z - 6.2) < 0.95) continue;
      if (isOccupied(x, z, 0.14, 0.12)) continue;
      addSorrel(x, z, cx === 6.8 ? 0.72 + rng() * 0.34 : 0.88 + rng() * 0.36);
      placed++;
    }
  }
  for (let i = 0; i < 650; i++) {
    const a = rng() * Math.PI * 2;
    const rad = 2.0 + Math.sqrt(rng()) * 25;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const patch = Math.sin(x * 0.65 + z * 0.45) + 0.5 * Math.cos(x * 1.5 - z * 1.3);
    if (patch < 0.05 || isOccupied(x, z, 0.18, 0.18)) continue;
    addSorrel(x, z, 0.9 + rng() * 0.42);
  }

  const flora: Flora = createFlora({
    photographed: true,
    instances: packFlora(floraPlacements, floraSpecies),
    species: floraSpecies,
    variantPools: { warmArtistConk: artistConkPool },
    quality: "hero",
    look: "real",
    scans: true,
    capacity: floraPlacements.length + 128,
    world: {
      height: (xz) => groundSampleAt(xz),
      sun: (xz) => evalCanopyGobo(xz),
      sun3d: (at, n) => {
        const casc = sampleCascadeTap(at, n, 0.0018);
        return mix(trees.sunAt(vec2(at.x, at.z)), casc.x, casc.y);
      },
      sky: () => float(0.72),
      tint: () => vec3(0.98, 1.03, 0.92),
    },
  });
  applyFloraPreset(flora, FLORA_PRESETS.hero);
  flora.detail.rangeScale = 1.75;
  flora.environment.sun.copy(sunVec);
  flora.environment.sunTint.set(...SUN_TINT);
  flora.environment.shadeTint.set(...SHADE_TINT);
  flora.environment.wind.set(0.8, 0.3, 1.2);
  flora.environment.day = 172;
  flora.environment.wetness = 0.28;
  scene.add(flora.object);

  // --- Fallen branches, leaning broken snags & forest-floor twigs (`InstancedMesh`) ---
  const barkTexAlbedo = texture(barkAlbTex);
  const barkTexNormal = texture(barkNrmTex);
  const stickMat = new THREE.MeshBasicNodeMaterial();
  stickMat.colorNode = Fn(() => {
    const alb = pow(max(barkTexAlbedo.rgb, vec3(0.012)), vec3(2.2))
      .mul(vec3(0.84, 0.56, 0.36))
      .add(vec3(0.008, 0.004, 0.002));
    const nSh = barkTexNormal.xy.sub(0.5).mul(1.5);
    const nrm = normalize(normalWorld.add(vec3(nSh.x, float(0), nSh.y)));
    const casc = sampleCascadeTap(positionWorld, normalWorld, 0.002);
    const can = trees.sunAt(positionWorld.xz);
    const sunVis = mix(can, casc.x, casc.y).mul(evalCanopyGobo(positionWorld.xz));
    const nDot = max(dot(nrm, uSun), float(0));
    const upSky = clamp(nrm.y.mul(0.5).add(0.5), float(0), float(1));
    const lit = alb.mul(uShadeTint.mul(mix(float(0.36), float(0.92), upSky)).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(lit, 1);
  })();

  const snagGeo = makeBranchedStickGeometry(false);
  const limbTransforms: [number, number, number, number, number, number][] = [
    [1.35, -18.8, 3.85, 3.4, 0.74, 0.08], // Shot 3 / Shot 6 ~42° jagged leaning broken snag behind #5
    [3.75, -3.8, 2.55, 2.8, 0.70, 0.62], // Shot 5 background leaning broken snag right of Trunk #0
    [-3.6, -8.8, 1.85, 0.9, -0.18, 2.3], // Shot 2 fallen snag beside rock
    [-1.8, -5.2, 1.5, 0.75, -0.08, 0.6],
    [-12.2, 5.2, 1.7, 0.72, -0.05, 1.4], // Shot 8 branch by nurse log
    [-14.6, 3.2, 1.4, 0.65, -0.14, 2.8],
    [1.6, 3.8, 1.6, 0.7, -0.04, 1.1],
    [-2.4, -0.8, 1.5, 0.68, -0.1, 2.4],
    [7.1, 0.8, 1.9, 0.72, 0.05, 0.45], // Shot 4 fallen branch across upper slope
    [7.9, 1.3, 1.7, 0.65, 0.04, 2.65],
  ];
  const snagMesh = new THREE.InstancedMesh(snagGeo, stickMat, limbTransforms.length);
  snagMesh.castShadow = true;
  snagMesh.receiveShadow = true;
  const tmpDummy = new THREE.Object3D();
  limbTransforms.forEach(([x, z, len, radS, pitchZ, yaw], i) => {
    tmpDummy.position.set(x, evalTerrainHeight(x, z) + 0.04, z);
    tmpDummy.rotation.set(0, yaw, pitchZ);
    tmpDummy.scale.set(len, radS, radS);
    tmpDummy.updateMatrix();
    snagMesh.setMatrixAt(i, tmpDummy.matrix);
  });
  snagMesh.instanceMatrix.needsUpdate = true;
  scene.add(snagMesh);

  const twigGeo = makeBranchedStickGeometry(true);
  const twigCount = 160;
  const twigMesh = new THREE.InstancedMesh(twigGeo, stickMat, twigCount);
  twigMesh.castShadow = true;
  twigMesh.receiveShadow = true;
  let placedTwigs = 0;
  const twigFocusCenters: [number, number][] = [
    [5.8, 2.4], // Shot 4 / Shot 5
    [-11.6, 5.9], // Shot 8
    [-0.1, 4.6], // Shot 1
    [-1.8, -11.5], // Shot 2 & 3
    [-3.8, 1.5], // Shot 7
  ];
  for (let i = 0; i < twigCount; i++) {
    const [cx, cz] = twigFocusCenters[i % twigFocusCenters.length];
    const tx = cx + (rng() - 0.5) * 6.8;
    const tz = cz + (rng() - 0.5) * 6.8;
    const h0 = evalTerrainHeight(tx, tz);
    const yaw = rng() * Math.PI * 2;
    const sc = 0.52 + rng() * 0.9;
    const endX = tx + Math.cos(yaw) * sc;
    const endZ = tz - Math.sin(yaw) * sc;
    const h1 = evalTerrainHeight(endX, endZ);
    const slopeZ = Math.atan2(h1 - h0, sc);
    tmpDummy.position.set(tx, h0 + 0.012, tz);
    tmpDummy.rotation.set((rng() - 0.5) * 0.14, yaw, slopeZ + (rng() - 0.5) * 0.06);
    tmpDummy.scale.set(sc, 0.8 + rng() * 0.5, 0.8 + rng() * 0.5);
    tmpDummy.updateMatrix();
    twigMesh.setMatrixAt(placedTwigs++, tmpDummy.matrix);
  }
  twigMesh.instanceMatrix.needsUpdate = true;
  scene.add(twigMesh);

  // --- Forest-Floor Micro-Litter (`barkSlabMesh` shredded bark strips + `pebbleMesh` trail mud-stones) ---
  const barkSlabGeo = makeBarkSlabGeometry();
  const barkSlabCount = 360;
  const barkSlabMesh = new THREE.InstancedMesh(barkSlabGeo, stickMat, barkSlabCount);
  barkSlabMesh.castShadow = true;
  barkSlabMesh.receiveShadow = true;
  const slabFocusCenters: [number, number][] = [
    [2.55, 2.4],
    [6.8, 2.4],
    [-12.6, 5.2],
    [-0.2, 4.2],
    [-1.4, -12.5],
    [-3.2, -1.8],
  ];
  for (let i = 0; i < barkSlabCount; i++) {
    const [cx, cz] = slabFocusCenters[i % slabFocusCenters.length];
    const bx = cx + (rng() - 0.5) * 8.4;
    const bz = cz + (rng() - 0.5) * 8.4;
    const y0 = evalTerrainHeight(bx, bz);
    const yaw = rng() * Math.PI * 2;
    const [nx, , nz] = evalTerrainNormal(bx, bz);
    tmpDummy.position.set(bx, y0 + 0.01, bz);
    tmpDummy.rotation.set(nz * 0.8 + (rng() - 0.5) * 0.14, yaw, -nx * 0.8 + (rng() - 0.5) * 0.14);
    tmpDummy.scale.set(0.5 + rng() * 0.9, 0.8 + rng() * 0.5, 0.7 + rng() * 0.7);
    tmpDummy.updateMatrix();
    barkSlabMesh.setMatrixAt(i, tmpDummy.matrix);
  }
  barkSlabMesh.instanceMatrix.needsUpdate = true;
  scene.add(barkSlabMesh);

  const pebbleGeo = makePebbleGeometry();
  const pebbleMat = new THREE.MeshBasicNodeMaterial();
  pebbleMat.colorNode = Fn(() => {
    const floorSample = texture(floorAlbTex, positionWorld.xz.mul(3.5)).rgb;
    const baseStone = pow(max(floorSample, vec3(0.01)), vec3(2.2)).mul(vec3(0.42, 0.30, 0.22));
    const casc = sampleCascadeTap(positionWorld, normalWorld, 0.0018);
    const sunVis = mix(trees.sunAt(positionWorld.xz), casc.x, casc.y).mul(evalCanopyGobo(positionWorld.xz));
    const nDot = max(dot(normalize(normalWorld), uSun), float(0));
    const lit = baseStone.mul(uShadeTint.mul(0.52).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(lit, 1);
  })();
  const pebbleCount = 240;
  const pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleCount);
  pebbleMesh.castShadow = true;
  pebbleMesh.receiveShadow = true;
  for (let i = 0; i < pebbleCount; i++) {
    const pz = -18 + rng() * 28;
    const tc = trailCenterX(pz);
    const side = rng() < 0.5 ? -1 : 1;
    const px = i % 3 === 0 ? 6.8 + (rng() - 0.5) * 6.5 : tc + side * (0.45 + rng() * 1.45);
    const py = evalTerrainHeight(px, pz);
    tmpDummy.position.set(px, py - 0.01, pz);
    tmpDummy.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
    tmpDummy.scale.set(0.38 + rng() * 0.42, 0.35 + rng() * 0.38, 0.38 + rng() * 0.42);
    tmpDummy.updateMatrix();
    pebbleMesh.setMatrixAt(i, tmpDummy.matrix);
  }
  pebbleMesh.instanceMatrix.needsUpdate = true;
  scene.add(pebbleMesh);

  // --- Merged World-Space Terrain-Draped Snaking Surface Roots (`surfaceRootsMesh`) ---
  const buildSurfaceRootsGeometry = (): THREE.BufferGeometry => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const blends: number[] = [];
    const indices: number[] = [];
    const rootRng = makeRng(20261210);
    const trailAdjacent = new Set([0, 1, 2, 4, 5, 7, 10]);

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
      const cols = 7;
      const spine: { x: number; z: number; tx: number; tz: number }[] = [];
      let cx = startX;
      let cz = startZ;
      const ds = reach / (rings - 1);
      for (let i = 0; i < rings; i++) {
        const t = i / (rings - 1);
        let az = baseAz + 0.34 * Math.sin(t * Math.PI * 2.1 + phase) + 0.14 * Math.cos(t * Math.PI * 4.3 - phase);
        // Gently steer around nearby foreground boulders
        for (let rk = 0; rk < 24 && rk < rockPlacements.length; rk++) {
          const r = rockPlacements[rk];
          if (r.species === 2) continue;
          const spR = rockSpecies[Number(r.species)].radius * (r.scale ?? 1) * 0.92;
          const dx = cx - r.x;
          const dz = cz - r.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 1e-4 && dist < spR + 0.35) {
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

      const ringBase = positions.length / 3;
      for (let i = 0; i < rings; i++) {
        const t = i / (rings - 1);
        const pt = spine[i];
        const px = -pt.tz;
        const pz = pt.tx;
        const tipFade = 1 - smoothstepCpu(0.84, 1.0, t);
        const halfW = (startHalfW * (1 - 0.82 * Math.pow(t, 0.65)) + 0.025) * (0.4 + 0.6 * tipFade);
        const waveNod = 0.72 + 0.34 * Math.max(0, Math.sin(t * Math.PI * 2.5 + phase));
        const crestH =
          (fromFork ? startCrestH * (1 - Math.pow(t, 0.8)) : startCrestH * Math.pow(1 - t, 1.35)) * waveNod * tipFade;

        for (let c = 0; c < cols; c++) {
          const u = (c / (cols - 1)) * 2 - 1;
          const vx = pt.x + px * u * halfW;
          const vz = pt.z + pz * u * halfW;
          const gy = evalTerrainHeight(vx, vz);
          const arch = Math.pow(Math.max(0, 1 - u * u), 0.72);
          const vy = gy - 0.035 + (crestH + 0.035) * arch - smoothstepCpu(0.86, 1.0, t) * 0.015;
          const skirtSoilMix = Math.max(smoothstepCpu(0.55, 1.0, Math.abs(u)), smoothstepCpu(0.75, 1.0, t));
          const mossMask = Math.max(0, 1 - Math.abs(u) * 1.15) * (0.35 + 0.32 * (Math.sin(t * 9 + phase) + 1)) * (1 - smoothstepCpu(0.72, 1.0, t));
          positions.push(vx, vy, vz);
          uvs.push(t * (reach * 1.4), u * 0.5 + 0.5);
          blends.push(skirtSoilMix, mossMask);
        }
      }
      for (let i = 0; i < rings - 1; i++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = ringBase + i * cols + c;
          const b = a + cols;
          indices.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      return spine;
    };

    for (let treeIdx = 0; treeIdx < 12; treeIdx++) {
      const tr = treeInstances[treeIdx];
      const foot = trees.feet[treeIdx];
      const ty = tr.y ?? evalTerrainHeight(tr.x, tr.z);
      const trScale = (tr.trunkRadius ?? 0.95) / 1.0;
      const toTrailAz = Math.atan2(0 - 0, trailCenterX(tr.z) - tr.x);

      for (let rIdx = 0; rIdx < 6; rIdx++) {
        const biasTrail = trailAdjacent.has(treeIdx) && rIdx < 2;
        const rootAz = biasTrail
          ? toTrailAz + (rIdx === 0 ? -0.45 : 0.45) + (rootRng() - 0.5) * 0.25
          : (rIdx / 6) * Math.PI * 2 + (tr.yaw ?? 0) + (rootRng() - 0.5) * 0.35;
        const surf = evalStemSurfaceAndNormal(foot.stems[0], foot.raileB, [tr.x, ty, tr.z], 0.10 + 0.06 * rootRng(), rootAz);
        const reach = biasTrail ? 2.2 + rootRng() * 2.1 : 1.7 + rootRng() * 1.5;
        const startX = surf.position[0] - surf.normal[0] * 0.22;
        const startZ = surf.position[2] - surf.normal[2] * 0.22;
        const outAz = Math.atan2(surf.normal[2], surf.normal[0]);
        const camDiff = Math.atan2(Math.sin(outAz - 2.10), Math.cos(outAz - 2.10));
        if (treeIdx === 0 && Math.abs(camDiff) < 0.55) continue;
        const phase = rootRng() * Math.PI * 2;
        const mainHalfW = 0.095 * trScale * (0.85 + rootRng() * 0.3);
        const mainCrestH = 0.076 * trScale * (0.85 + rootRng() * 0.3);
        const spine = addRootSpline(startX, startZ, outAz, reach, mainHalfW, mainCrestH, 20, phase, false);

        if (rIdx % 2 === 0 && spine.length > 9) {
          const fk = spine[8];
          const forkSide = rIdx % 4 === 0 ? 0.58 : -0.58;
          addRootSpline(
            fk.x,
            fk.z,
            Math.atan2(fk.tz, fk.tx) + forkSide,
            reach * 0.48,
            mainHalfW * 0.48,
            mainCrestH * 0.44,
            10,
            phase + 1.9,
            true,
          );
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute("aRootBlend", new THREE.Float32BufferAttribute(blends, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const surfaceRootsGeo = buildSurfaceRootsGeometry();
  const rootMat = new THREE.MeshBasicNodeMaterial();
  rootMat.colorNode = Fn(() => {
    const rootBlend = attribute("aRootBlend", "vec2");
    const skirtSoilMix = rootBlend.x;
    const mossMask = rootBlend.y;
    const rUv = uv();
    const barkUv = vec2(rUv.y.mul(1.6), rUv.x.mul(1.8));
    const barkSrgb = texture(barkAlbTex, barkUv).rgb;
    const barkNrm = texture(barkNrmTex, barkUv).xy.sub(0.5).mul(1.6);
    const wearCrest = smoothstep(float(0.32), float(0.06), abs(rUv.y.sub(0.5)));
    const barkLin = pow(max(barkSrgb, vec3(0.01)), vec3(2.2))
      .mul(vec3(0.76, 0.46, 0.31))
      .mul(mix(float(0.86), float(1.18), wearCrest));

    const mossSrgb = texture(rocksMossTex, positionWorld.xz.mul(1.35)).rgb;
    const mossLin = pow(max(mossSrgb, vec3(0.01)), vec3(2.2)).mul(vec3(0.72, 0.96, 0.52));
    const barkWithMoss = mix(barkLin, mossLin, clamp(mossMask.mul(0.18), float(0), float(0.22)));
    const groundSoil = groundAlbedoAt(positionWorld.xz);
    const alb = mix(barkWithMoss, groundSoil, skirtSoilMix);

    const nrm = normalize(normalWorld.add(vec3(barkNrm.x.mul(0.35), float(0), barkNrm.y.mul(0.35)).mul(float(1).sub(skirtSoilMix))));
    const casc = sampleCascadeTap(positionWorld, normalWorld, 0.0018);
    const sunVis = mix(trees.sunAt(positionWorld.xz), casc.x, casc.y).mul(evalCanopyGobo(positionWorld.xz));
    const nDot = max(dot(nrm, uSun), float(0));
    const upSky = clamp(nrm.y.mul(0.5).add(0.5), float(0), float(1));
    const lit = alb.mul(uShadeTint.mul(mix(float(0.38), float(0.95), upSky)).add(uSunTint.mul(nDot.mul(sunVis))));
    return vec4(lit, 1);
  })();
  const surfaceRootsMesh = new THREE.Mesh(surfaceRootsGeo, rootMat);
  surfaceRootsMesh.castShadow = true;
  surfaceRootsMesh.receiveShadow = true;
  scene.add(surfaceRootsMesh);

  // --- 3D Boulder & Nurse-Log Bryophyte Moss Silhouette Fuzz (`boulderMossFuzzMesh`) ---
  const makeMossTuftClusterGeometry = (): THREE.BufferGeometry => {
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

    // 5-sided, 2-ring basal bryophyte cushion dome (`10` tris, `aTuftPart = 0`)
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

    // 3 intersecting curved vertical-fan gametophyte shoot cards (`12` tris, `aTuftPart = 1`)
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
    return geo;
  };

  const mossTuftGeo = makeMossTuftClusterGeometry();
  const mossFuzzMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
  mossFuzzMat.colorNode = Fn(() => {
    const tuftPart = attribute("aTuftPart", "float");
    const isFin = tuftPart.greaterThan(0.5);
    const vUv = uv();
    const finEdge = abs(vUv.x.sub(0.5)).mul(2.0);
    const shootMaskNoise = abs(sin(vUv.x.mul(22.0).add(sin(positionWorld.x.mul(17.0).add(positionWorld.z.mul(13.0))).mul(6.28))));
    const spikyH = float(0.42).add(shootMaskNoise.mul(0.52)).sub(finEdge.mul(0.24));
    const aaY = max(fwidth(vUv.y), float(0.02));
    const finAlpha = smoothstep(spikyH.add(aaY), spikyH.sub(aaY), vUv.y);
    Discard(isFin.and(vUv.y.greaterThan(spikyH.add(aaY))));

    const mAlb = pow(max(texture(rocksMossTex, positionWorld.xz.mul(2.2).add(vUv.mul(0.35))).rgb, vec3(0.01)), vec3(2.2));
    const mHeight = texture(rocksMossNrmTex, positionWorld.xz.mul(2.2)).b;
    const shootGrad = mix(vec3(0.42, 0.56, 0.30), vec3(1.18, 1.42, 0.68), smoothstep(float(0.05), float(0.92), vUv.y));
    const alb = mAlb.mul(vec3(0.78, 1.08, 0.52)).mul(float(0.84).add(mHeight.mul(0.36))).mul(select(isFin, shootGrad, vec3(0.72, 0.82, 0.68)));

    const nrm = normalize(normalWorld);
    const casc = sampleCascadeTap(positionWorld, nrm, 0.0020);
    const sunVis = mix(trees.sunAt(positionWorld.xz), casc.x, casc.y).mul(evalCanopyGobo(positionWorld.xz));
    const nDot = max(dot(nrm, uSun), float(0));
    const viewDir = normalize(uCamWorld.sub(positionWorld));
    const fwdGlow = pow(max(dot(viewDir, uSun.negate()), float(0)), float(2.4)).mul(0.65).add(0.22);
    const backlit = alb.mul(vec3(1.25, 1.45, 0.52)).mul(uSunTint).mul(fwdGlow).mul(sunVis).mul(select(isFin, float(0.62), float(0.18)));
    const lit = alb.mul(uShadeTint.mul(0.64).add(uSunTint.mul(nDot.mul(sunVis)))).add(backlit);
    return vec4(lit, select(isFin, finAlpha, float(1.0)));
  })();

  const boulderTris = extractRockTrianglesCpu({ instances: packedMossyRocks, species: rockSpecies });
  const tuftPlacements: { x: number; y: number; z: number; nx: number; ny: number; nz: number; s: number; yaw: number }[] = [];
  {
    const cands: { cx: number; cy: number; cz: number; nx: number; ny: number; nz: number; cdf: number }[] = [];
    let cumWeight = 0;
    for (let t = 0; t < boulderTris.length; t += 9) {
      const ax = boulderTris[t];
      const ay = boulderTris[t + 1];
      const az = boulderTris[t + 2];
      const bx = boulderTris[t + 3];
      const by = boulderTris[t + 4];
      const bz = boulderTris[t + 5];
      const cxV = boulderTris[t + 6];
      const cyV = boulderTris[t + 7];
      const czV = boulderTris[t + 8];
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
      const mx = (ax + bx + cxV) / 3;
      const my = (ay + by + cyV) / 3;
      const mz = (az + bz + czV) / 3;
      if (ny <= 0.34 || my <= evalTerrainHeight(mx, mz) + 0.05 || Math.hypot(mx, mz) >= 28) continue;
      const w = twiceArea * 0.5 * (ny > 0.38 && ny < 0.88 ? 2.4 : 1.0);
      cumWeight += w;
      cands.push({ cx: mx, cy: my, cz: mz, nx, ny, nz, cdf: cumWeight });
    }
    const tuftRng = makeRng(9911);
    const boulderTuftN = Math.min(1550, cands.length);
    for (let i = 0; i < boulderTuftN && cumWeight > 0; i++) {
      const target = tuftRng() * cumWeight;
      let lo = 0;
      let hi = cands.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cands[mid].cdf < target) lo = mid + 1;
        else hi = mid;
      }
      const cd = cands[lo];
      tuftPlacements.push({
        x: cd.cx,
        y: cd.cy - 0.008,
        z: cd.cz,
        nx: cd.nx,
        ny: cd.ny,
        nz: cd.nz,
        s: 0.78 + tuftRng() * 0.58,
        yaw: tuftRng() * Math.PI * 2,
      });
    }
    // Dorsal & shoulder moss tuft clusters on Shot 8 & Shot 2 foreground nurse logs
    const shot2LogY = evalTerrainHeight(-2.6, -6.2) - 0.015;
    for (let k = 0; k < 56; k++) {
      const isShot8 = k < 42;
      const u = 0.06 + ((isShot8 ? k / 42 : (k - 42) / 14) * 0.88 + (tuftRng() - 0.5) * 0.03);
      const radOff = ((k % 3) - 1) * 0.38 + (tuftRng() - 0.5) * 0.25;
      const s = isShot8
        ? evalNurseLogSurface(-13.4, 4.4, shot8LogY, 1.18, -2.02, Math.min(0.94, Math.max(0.06, u)), radOff)
        : evalNurseLogSurface(-2.6, -6.2, shot2LogY, 0.76, 0.16, Math.min(0.94, Math.max(0.06, u)), radOff);
      tuftPlacements.push({
        x: s.pos[0],
        y: s.pos[1] - 0.006,
        z: s.pos[2],
        nx: s.norm[0],
        ny: s.norm[1],
        nz: s.norm[2],
        s: (isShot8 ? 0.84 : 0.65) + tuftRng() * 0.45,
        yaw: tuftRng() * Math.PI * 2,
      });
    }
  }
  const boulderMossFuzzMesh = new THREE.InstancedMesh(mossTuftGeo, mossFuzzMat, Math.max(1, tuftPlacements.length));
  boulderMossFuzzMesh.castShadow = false;
  boulderMossFuzzMesh.receiveShadow = true;
  {
    const upY = new THREE.Vector3(0, 1, 0);
    const nVec = new THREE.Vector3();
    const qAlign = new THREE.Quaternion();
    const qSpin = new THREE.Quaternion();
    tuftPlacements.forEach((tp, idx) => {
      nVec.set(tp.nx, tp.ny, tp.nz).normalize();
      qAlign.setFromUnitVectors(upY, nVec);
      qSpin.setFromAxisAngle(upY, tp.yaw);
      tmpDummy.position.set(tp.x, tp.y, tp.z);
      tmpDummy.quaternion.copy(qAlign).multiply(qSpin);
      tmpDummy.scale.setScalar(tp.s);
      tmpDummy.updateMatrix();
      boulderMossFuzzMesh.setMatrixAt(idx, tmpDummy.matrix);
    });
    boulderMossFuzzMesh.instanceMatrix.needsUpdate = true;
  }
  scene.add(boulderMossFuzzMesh);

  // --- Fullscreen HDR `THREE.RenderPipeline`: GTAO + Contact Shadows + Beer-Lambert Volumetric Mist + Bloom + AgX ---
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode("output");
  const sceneDepth = scenePass.getTextureNode("depth");

  const aoPass = ao(sceneDepth, null as unknown as THREE.Node, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.38;
  aoPass.samples.value = 6;
  aoPass.scale.value = 1.25;
  const aoTex = aoPass.getTextureNode();

  const volumetricNode = Fn(() => {
    const uvNode = uv();
    const rawDepth = sceneDepth.sample(uvNode).r;
    const centerLinDepth = projectionDepth(rawDepth, uNear, uFar).toConst();
    const isSky = isBackgroundDepth(centerLinDepth).toConst();
    const rev = uShadowInfo.y.greaterThan(0.5);
    const skyClipZ = select(rev, float(0.001), float(0.999));
    const sampleDepthLin = isSky.select(projectionDepth(skyClipZ, uNear, uFar), centerLinDepth);
    const viewPosRaw = getViewPosition(uvNode, sampleDepthLin, uProjInv).toConst();
    const rawViewDist = length(viewPosRaw).toConst();
    const distMeters = isSky.select(float(46.0), min(rawViewDist, float(46.0))).toConst();
    const viewRayEnd = viewPosRaw.div(max(rawViewDist, float(0.001))).mul(distMeters).toConst();

    const jitter = interleavedGradientNoise(screenCoordinate);
    const maxRay = min(distMeters, float(38.0)).toConst();
    const ds = maxRay.div(28.0).toConst();
    const camDirWorld = normalize(uCamMatrixWorld.mul(vec4(viewRayEnd, 0.0)).xyz);
    const cosTheta = dot(camDirWorld, uSun);
    const gVal = 0.66;
    const gHg = float(gVal);
    const hgDenom = pow(max(float(0.06), float(1 + gVal * gVal).sub(gHg.mul(2.0).mul(cosTheta))), float(1.5));
    const phaseAniso = min(float(0.045).add(float(0.955).mul(float(1 - gVal * gVal).div(hgDenom)).mul(0.32)), float(1.15)).toConst();

    const transmittance = float(1.0).toVar();
    const inScatter = vec3(0.0, 0.0, 0.0).toVar();
    const ambientAir = vec3(0.0024, 0.010, 0.016).toConst();

    Loop({ start: int(0), end: int(28), type: "int", condition: "<" }, ({ i }) => {
      const tTap = float(i).add(jitter).div(28.0);
      const fracDist = tTap.mul(maxRay.div(max(distMeters, float(0.001))));
      const tapViewPos = viewRayEnd.mul(fracDist);
      const tapWorld = uCamMatrixWorld.mul(vec4(tapViewPos, 1.0)).xyz;
      const clip = uShadowVP.mul(vec4(tapWorld, 1.0));
      const uvC = vec2(clip.x.mul(0.5).add(0.5), float(0.5).sub(clip.y.mul(0.5)));
      const inBox = smoothstep(float(0.02), float(0.18), uvC.x)
        .mul(smoothstep(float(0.98), float(0.82), uvC.x))
        .mul(smoothstep(float(0.02), float(0.18), uvC.y))
        .mul(smoothstep(float(0.98), float(0.82), uvC.y))
        .mul(smoothstep(float(0.005), float(0.06), clip.z))
        .mul(smoothstep(float(0.995), float(0.92), clip.z));
      const px = clamp(floor(uvC.mul(float(SHADOW_RES))), vec2(0), vec2(SHADOW_RES - 1));
      const zTex = textureLoad(shadowDepthNode, ivec2(px), int(0)).r;
      const shadowSun = select(rev, step(zTex, clip.z.add(0.0028)), step(clip.z.sub(0.0028), zTex));
      const inSun = mix(trees.sunAt(tapWorld.xz).mul(0.55), shadowSun, inBox);
      const heightAtt = exp(max(float(0), tapWorld.y.sub(uCamWorld.y).add(3.5)).negate().mul(0.055));
      const tapGobo = evalCanopyGobo(tapWorld.xz);

      const sigmaT = float(0.0115).mul(uMist).mul(heightAtt);
      const stepTrans = exp(sigmaT.mul(ds).negate());
      inScatter.addAssign(ambientAir.mul(float(1.0).sub(stepTrans)).mul(transmittance));
      inScatter.addAssign(uSunTint.mul(inSun).mul(tapGobo).mul(phaseAniso).mul(uShafts).mul(0.0052).mul(ds).mul(transmittance));
      transmittance.mulAssign(stepTrans);
    });

    return vec4(inScatter, transmittance);
  });

  const volRtt = rtt(volumetricNode(), null, null, { resolutionScale: 0.5, type: THREE.HalfFloatType });

  const compositeNode = Fn(() => {
    const uvNode = uv();
    const base = sceneColor.sample(uvNode).toVar();
    const rawDepth = sceneDepth.sample(uvNode).r;
    const centerLinDepth = projectionDepth(rawDepth, uNear, uFar).toConst();
    const isSky = isBackgroundDepth(centerLinDepth).toConst();
    const depthJumpM = fwidth(centerLinDepth).mul(uFar).toConst();
    const solidSurface = isSky.select(float(0), float(1).sub(smoothstep(float(0.04), float(0.24), depthJumpM))).toConst();

    // 1. Half-resolution GTAO darkening crevices on trunks, boulders & ground
    const aoRaw = max(aoTex.sample(uvNode).r, float(0.30));
    const aoFactor = isSky.select(float(1), mix(float(1), aoRaw, mix(float(0.32), float(0.95), solidSurface))).toConst();

    // 2. Reconstruct view position & surface normal in uniform control flow for contact shadows
    const rev = uShadowInfo.y.greaterThan(0.5);
    const skyClipZ = select(rev, float(0.001), float(0.999));
    const sampleDepthLin = isSky.select(projectionDepth(skyClipZ, uNear, uFar), centerLinDepth);
    const viewPosRaw = getViewPosition(uvNode, sampleDepthLin, uProjInv).toConst();
    const rawViewDist = length(viewPosRaw).toConst();
    const dPdx = dFdx(viewPosRaw);
    const dPdy = dFdy(viewPosRaw);
    const rawCross = cross(dPdx, dPdy);
    const unitN = rawCross.div(max(length(rawCross), float(1e-6)));
    const surfNView = select(dot(unitN, viewPosRaw).greaterThan(0.0), unitN.negate(), unitN).toConst();

    // 2b. Surface-normal-aware 12-tap IGN-jittered screen-space contact shadow raymarch
    const jitter = interleavedGradientNoise(screenCoordinate);
    const contactShadow = float(1.0).toVar();
    If(isSky.not().and(solidSurface.greaterThan(0.08)).and(rawViewDist.lessThan(16.0)), () => {
      const sunFacing = smoothstep(float(0.14), float(0.44), dot(surfNView, uSunView));
      const marchDist = mix(float(0.14), float(0.36), smoothstep(float(0.8), float(13.0), rawViewDist)).toConst();
      const startView = viewPosRaw.add(surfNView.mul(0.038)).toConst();
      const endView = startView.add(uSunView.mul(marchDist)).toConst();
      const startClip = uProj.mul(vec4(startView, 1.0)).toConst();
      const endClip = uProj.mul(vec4(endView, 1.0)).toConst();
      If(startClip.w.greaterThan(0.01).and(endClip.w.greaterThan(0.01)), () => {
        const startUv = getScreenPositionFromClip(startClip).toConst();
        const startLin = projectionDepth(startClip.z.div(startClip.w), uNear, uFar).toConst();
        const endUv = getScreenPositionFromClip(endClip).toConst();
        const endLin = projectionDepth(endClip.z.div(endClip.w), uNear, uFar).toConst();
        const duv = endUv.sub(startUv).mul(1.0 / 12.0).toConst();
        const dLin = endLin.sub(startLin).mul(1.0 / 12.0).toConst();
        const occ = float(0.0).toVar();
        const startF = jitter.add(0.45).toConst();
        const sUv = startUv.add(duv.mul(startF)).toVar();
        const rLin = startLin.add(dLin.mul(startF)).toVar();

        Loop({ start: int(0), end: int(12), type: "int", condition: "<" }, () => {
          sUv.addAssign(duv);
          rLin.addAssign(dLin);
          If(sUv.x.greaterThan(0.002).and(sUv.x.lessThan(0.998)).and(sUv.y.greaterThan(0.002)).and(sUv.y.lessThan(0.998)), () => {
            const sd = projectionDepth(sceneDepth.sample(sUv).r, uNear, uFar).toConst();
            If(isBackgroundDepth(sd).not(), () => {
              const dzM = rLin.sub(sd).mul(uFar);
              If(dzM.greaterThan(float(0.020).add(rawViewDist.mul(0.0025))).and(dzM.lessThan(0.20)), () => {
                const borderFade = smoothstep(
                  float(0.004),
                  float(0.065),
                  min(min(sUv.x, float(1).sub(sUv.x)), min(sUv.y, float(1).sub(sUv.y))),
                );
                occ.assign(max(occ, smoothstep(float(0.20), float(0.03), dzM).mul(borderFade)));
              });
            });
          });
        });

        const distFade = float(1.0).sub(smoothstep(float(10.5), float(16.0), rawViewDist));
        contactShadow.assign(float(1.0).sub(occ.mul(0.52).mul(sunFacing).mul(distFade).mul(solidSurface)));
      });
    });

    // 3. 3x3 tent depth-aware bilateral upsample of half-res 28-tap Beer-Lambert volumetric mist & sun-shafts
    const texelHalf = vec2(2.0).div(screenSize);
    const volSum = vec4(0.0, 0.0, 0.0, 0.0).toVar();
    const wSum = float(0.0).toVar();
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const tapUv = clamp(uvNode.add(vec2(ox, oy).mul(texelHalf)), vec2(0.001), vec2(0.999));
        const wSpatial = (ox === 0 ? 2 : 1) * (oy === 0 ? 2 : 1);
        const tapLin = projectionDepth(sceneDepth.sample(tapUv).r, uNear, uFar);
        const wDepth = exp(abs(tapLin.sub(centerLinDepth)).mul(uFar).mul(-1.2)).add(1e-3);
        const w = wDepth.mul(wSpatial);
        volSum.addAssign(volRtt.sample(tapUv).mul(w));
        wSum.addAssign(w);
      }
    }
    const vol = volSum.div(max(wSum, float(1e-4)));
    const inScatter = vol.rgb;
    const transmittance = vol.a;

    const litShaded = base.rgb.mul(mix(vec3(0.42, 0.50, 0.58), vec3(1.0), aoFactor)).mul(contactShadow);
    const rawFinal = litShaded.mul(transmittance).add(inScatter).mul(uExposure);
    const finLum = dot(rawFinal, vec3(0.2126, 0.7152, 0.0722));
    const toeCurve = mix(float(0.86), float(1.05), smoothstep(float(0.0), float(0.24), finLum));
    const finalLinear = rawFinal.mul(toeCurve);
    return vec4(finalLinear, base.a);
  })();

  const bloomPass = bloom(compositeNode, 0.11, 0.42, 1.45);
  bloomPass.setResolutionScale(0.5);

  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputNode = compositeNode.add(bloomPass);

  // --- Camera stop controller ---
  const applyShot = (id: number) => {
    const sh = SHOTS.find((s) => s.id === id) ?? SHOTS[0];
    camera.fov = sh.fov;
    camera.position.set(...sh.pos);
    controls.target.set(...sh.target);
    camera.updateProjectionMatrix();
    controls.update();

    sunVec.set(...evalSunDirArray(sh.sunAz, sh.sunEl)).normalize();
    uSun.value.copy(sunVec);
    trees.environment.sun.copy(sunVec);
    flora.environment.sun.copy(sunVec);
    rocks.environment.sun.copy(sunVec);
    uShafts.value = sh.shafts;
    uMist.value = sh.mist;
    uExposure.value = sh.exposure;

    trees.bakeShade({ x0: -SITE_HALF, z0: -SITE_HALF, width: SITE_SIZE, depth: SITE_SIZE, cell: 0.5 });

    if (window.__redwood) window.__redwood.shot = sh.id;
    document.querySelectorAll<HTMLButtonElement>("#shots button").forEach((b) => {
      b.setAttribute("aria-pressed", String(Number(b.dataset.shot) === sh.id));
    });
    if (!hudHidden) onStatus(`Shot ${sh.id}/8 · ${sh.label} · ${treeInstances.length} trees · ${floraPlacements.length} hero flora`);
  };

  const updateSize = () => {
    const w = canvas.clientWidth || innerWidth;
    const h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  };
  updateSize();
  applyShot(initialShotId);

  let simTime = 0;
  let disposed = false;

  const renderFrame = (dt: number) => {
    if (disposed) return;
    simTime += dt;
    controls.update();
    camera.updateMatrixWorld(true);
    uCamWorld.value.copy(camera.position);
    uCamMatrixWorld.value.copy(camera.matrixWorld);
    uProj.value.copy(camera.projectionMatrix);
    uProjInv.value.copy(camera.projectionMatrixInverse);
    uNear.value = camera.near;
    uFar.value = camera.far;
    camera.getWorldDirection(_camFwd);
    uSunForward.value = clamp01((_camFwd.dot(sunVec) + 0.15) / 0.85);
    uSunView.value.copy(sunVec).transformDirection(camera.matrixWorldInverse).normalize();

    // 1. Render real-time 2048x2048 sun shadow cascade
    updateShadowCascade();
    const visGuard = new VisibilityGuard();
    const prevOcc = trees.detail.occlusion;
    const prevTreeRange = trees.detail.range;
    const prevFloraRange = flora.detail.rangeScale;
    const prevFloraMinPx = flora.detail.minScreenPx;
    const prevRt = renderer.getRenderTarget();
    try {
      visGuard.hideAll([skyMesh, groundMesh]);
      trees.detail.occlusion = "off";
      trees.detail.range = 105;
      flora.detail.rangeScale = 10.0;
      flora.detail.minScreenPx = 0;
      trees.setShadowPass(true);
      flora.setShadowPass(true);

      rocks.update(renderer, shadowCullCam);
      trees.update(renderer, shadowCullCam, simTime);
      flora.update(renderer, shadowCullCam, simTime);

      if (!shadowSampleInit) {
        shadowSampleInit = true;
        renderer.setRenderTarget(shadowSampleRt);
        renderer.clear();
      }
      renderer.setRenderTarget(shadowRenderRt);
      renderer.clear();
      renderer.render(scene, shadowCam);
      renderer.setRenderTarget(prevRt);
      renderer.copyTextureToTexture(shadowRenderDepthTex, shadowSampleDepthTex);
    } finally {
      renderer.setRenderTarget(prevRt);
      trees.setShadowPass(false);
      flora.setShadowPass(false);
      trees.detail.occlusion = prevOcc;
      trees.detail.range = prevTreeRange;
      flora.detail.rangeScale = prevFloraRange;
      flora.detail.minScreenPx = prevFloraMinPx;
      visGuard.restore();
    }

    // 2. Main camera pass
    rocks.update(renderer, camera);
    trees.update(renderer, camera, simTime);
    flora.update(renderer, camera, simTime);
    pipeline.render();
  };

  // Warm up one render frame before awaiting `trees.ready` so lazy TSL `Fn()` nodes
  // (e.g. `cambiumTwigState.twigLeafNodes`) compile and register before stand-in textures are swapped/disposed.
  renderFrame(0.016);
  await Promise.all([trees.ready, rocks.ready, flora.ready]);
  renderFrame(0.016);
  renderFrame(0.016);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    controls.dispose();
    trees.dispose();
    rocks.dispose();
    flora.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    snagGeo.dispose();
    twigGeo.dispose();
    stickMat.dispose();
    barkSlabGeo.dispose();
    pebbleGeo.dispose();
    pebbleMat.dispose();
    surfaceRootsGeo.dispose();
    rootMat.dispose();
    mossTuftGeo.dispose();
    mossFuzzMat.dispose();
    bracketShadowGeo.dispose();
    bracketShadowMat.dispose();
    artistConkPool.dispose();
    heightTex.dispose();
    fallbackFloorAlb.dispose();
    fallbackFloorNrm.dispose();
    fallbackBarkAlb.dispose();
    fallbackBarkNrm.dispose();
    fallbackMoss.dispose();
    rockScanLease?.release();
    rockScanLease = null;
    for (const t of loadedTextures) t.dispose();
    shadowRenderRt.dispose();
    shadowSampleRt.dispose();
    shadowRenderDepthTex.dispose();
    shadowSampleDepthTex.dispose();
    aoPass.dispose();
    volRtt.dispose();
    bloomPass.dispose();
    scenePass.dispose();
    pipeline.dispose();
  };

  return { renderFrame, setShot: applyShot, dispose, updateSize };
}

async function main(): Promise<void> {
  const statusEl = document.getElementById("status-line")!;
  const q = new URLSearchParams(location.search);
  const initialShot = Number(q.get("shot") ?? "1") || 1;
  const hudHidden = q.get("hud") === "0";
  const cycles = Math.max(0, Number(q.get("cycle") ?? "0") || 0);

  if (hudHidden) document.body.classList.add("hud-hidden");
  if (!("gpu" in navigator)) {
    statusEl.textContent = "This browser does not support WebGPU.";
    return;
  }

  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, reversedDepthBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  await renderer.init();

  const errors: string[] = [];
  window.addEventListener("error", (ev) => errors.push(String(ev.error ?? ev.message)));
  window.addEventListener("unhandledrejection", (ev) => errors.push(String(ev.reason)));

  let current: BuiltScene | null = null;
  window.__redwood = {
    ready: false,
    shot: initialShot,
    setShot: (id: number) => current?.setShot(id),
    cycleDone: false,
    baselineMemory: null,
    finalMemory: null,
    errors,
  };

  if (cycles > 0) {
    let baseline: { geometries: number; textures: number } | null = null;
    for (let c = 0; c < cycles; c++) {
      const built = await buildRedwoodScene(renderer, canvas, (c % 8) + 1, hudHidden, (m) => {
        statusEl.textContent = m;
      });
      for (let f = 0; f < 6; f++) built.renderFrame(0.016);
      const memNow = { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
      if (c === 0) baseline = memNow;
      built.dispose();
    }
    const finalMem = { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
    window.__redwood.baselineMemory = baseline;
    window.__redwood.finalMemory = finalMem;
    window.__redwood.cycleDone = true;
    window.__redwood.ready = true;
    statusEl.textContent = `Cycle check (${cycles}x) done: geoms ${finalMem.geometries}, tex ${finalMem.textures}`;
    return;
  }

  current = await buildRedwoodScene(renderer, canvas, initialShot, hudHidden, (m) => {
    statusEl.textContent = m;
  });
  window.__redwood.ready = true;

  document.getElementById("shots")?.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>("button[data-shot]");
    if (btn && current) current.setShot(Number(btn.dataset.shot));
  });
  document.getElementById("toggle-hud")?.addEventListener("click", () => {
    document.body.classList.toggle("hud-hidden");
  });
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "h" || ev.key === "H") {
      document.body.classList.toggle("hud-hidden");
      return;
    }
    const n = Number(ev.key);
    if (n >= 1 && n <= 8 && current) current.setShot(n);
  });
  window.addEventListener("resize", () => current?.updateSize());

  let lastT = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    current?.renderFrame(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

void main();
