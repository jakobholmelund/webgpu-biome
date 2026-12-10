// Cluster-LOD interactive lab (`/lab/` on port 5178):
//   - Boots WebGPU via `webgpu-stage` (`bootWebGpu`, exposing `hasAtomicVec2uMinMax` & `hasSubgroups`)
//   - Scene 1 ("canyon"): 512+ high-poly `.cmesh` cliff instances via raw WGSL BVH4/DAG traversal + Dual-Tier HW/SW VisBuffer
//   - Scene 2 ("forest"): Hierarchical Foliage Assemblies (`tree-trunk.cmesh` + modular `pine-shoot`, `broadleaf-bough`,
//     `weeping-bough` `.cmesh` prototypes with `4x4x4` SGGX `VoxelBrick` coarse LODs + 16-bone `SO(3)` skeletal wind)
//   - Composites seamlessly with Three.js reversed-Z ground grid & scale reference via `@builtin(frag_depth)`
//   - Supports debug views (Shaded, Cluster Rainbow, Triangle Rainbow, DAG Level, Screen Error, HW vs SW, Voxels vs Tris)
//   - Supports `?cycle=N` GPU buffer/texture leak verification for `pnpm smoke:clusters`

import * as THREE from "three/webgpu";
import { abs, float, fract, fwidth, length, max, min, mix, normalWorld, positionLocal, positionWorld, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { bootWebGpu, type WebGpuBoot } from "webgpu-stage";
import "../../../tooling/studio/lab.css";
import {
  BONE_TRANSFORM_BYTES,
  CLUSTER_DEBUG_MODES,
  ClusterRenderer,
  buildProceduralCmesh,
  buildProceduralFoliageCmesh,
  packTreeBoneTransforms,
  parseCmesh,
  quatRotateVec3,
  rotVecToQuat,
  type ClusterAssemblyInstance,
  type ClusterAssemblyPart,
  type ClusterDebugMode,
  type ClusterFrameStats,
  type ClusterInstanceTransform,
  type ParsedCmesh,
  type SkeletonWindStateLike,
  type TreeBoneRigLike,
} from "../src/index.ts";

const VIEWS = ["near", "canyon", "vista"] as const;
type ViewPreset = (typeof VIEWS)[number];
const SCENES = ["canyon", "forest"] as const;
type ScenePreset = (typeof SCENES)[number];

const q = new URLSearchParams(location.search);
const numParam = (k: string, d: number) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const pickParam = <T extends string>(k: string, all: readonly T[], d: T): T =>
  (all as readonly string[]).includes(q.get(k) ?? "") ? (q.get(k) as T) : d;

const cycles = Math.max(0, Math.floor(numParam("cycle", 0)));
const initialScene = pickParam("scene", SCENES, "canyon");

const state = {
  scene: initialScene,
  debugMode: pickParam("mode", CLUSTER_DEBUG_MODES, "shaded"),
  view: pickParam("view", VIEWS, initialScene === "forest" ? "near" : "canyon"),
  instanceCount: Math.max(1, Math.min(4096, Math.floor(numParam("instances", 512)))),
  treeCount: Math.max(1, Math.min(512, Math.floor(numParam("trees", 64)))),
  tau: Math.max(0.25, Math.min(8, numParam("tau", 1.0))),
  windSpeed: Math.max(0, Math.min(25, numParam("wind", 10.0))),
  windPhaseOverride: q.has("windPhase") && Number.isFinite(Number(q.get("windPhase"))) ? Number(q.get("windPhase")) : null as number | null,
  freezeCullingCamera: q.get("freeze") === "1",
  enableConeCull: q.get("cone") !== "0",
  enableFrustumCull: q.get("frustum") !== "0",
  enableHiZ: q.get("hiz") !== "0",
  forceHwOnly: q.get("tier") === "b",
  swThresholdPx: Math.max(0, Math.min(64, numParam("sw", 32))),
};

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exact 64-bit SplitMix hash matching `tooling/cluster-baker/src/procedural.rs::hash01_u64`. */
function hash01U64(a: bigint, b: bigint): number {
  const mask = 0xffffffffffffffffn;
  let h = (((a * 0x9e3779b97f4a7c15n) & mask) ^ ((b * 0xbf58476d1ce4e5b9n) & mask)) & mask;
  h ^= h >> 30n;
  h = (h * 0xbf58476d1ce4e5b9n) & mask;
  h ^= h >> 27n;
  h = (h * 0x94d049bb133111ebn) & mask;
  h ^= h >> 31n;
  return Number(h >> 40n) / 16777215;
}

interface TrunkBoneSkeleton extends TreeBoneRigLike {
  parent: Int32Array;
  tailX: Float32Array;
  tailY: Float32Array;
  tailZ: Float32Array;
  stiffness: Float32Array;
  branchSockets: Array<{
    boneIdx: number;
    az: number;
    tier: number;
    midPos: [number, number, number];
    tipPos: [number, number, number];
  }>;
}

/** Build the exact 16-bone hierarchical rig matching `lab/assets/tree-trunk.cmesh` (baked with seed 42). */
function buildTreeTrunkSkeleton(seed = 42n): TrunkBoneSkeleton {
  const count = 16;
  const parent = new Int32Array(count);
  const headX = new Float32Array(count);
  const headY = new Float32Array(count);
  const headZ = new Float32Array(count);
  const tailX = new Float32Array(count);
  const tailY = new Float32Array(count);
  const tailZ = new Float32Array(count);
  const stiffness = new Float32Array(count);

  const knots: readonly [number, number, number][] = [
    [0.0, 0.0, 0.0],
    [0.08, 2.2, 0.04],
    [-0.06, 4.6, 0.10],
    [0.05, 7.0, -0.05],
    [0.0, 9.2, 0.0],
  ];
  for (let seg = 0; seg < 4; seg++) {
    parent[seg] = seg - 1;
    headX[seg] = knots[seg][0];
    headY[seg] = knots[seg][1];
    headZ[seg] = knots[seg][2];
    tailX[seg] = knots[seg + 1][0];
    tailY[seg] = knots[seg + 1][1];
    tailZ[seg] = knots[seg + 1][2];
    stiffness[seg] = 1.0 - seg * 0.16;
  }

  const branchSockets: TrunkBoneSkeleton["branchSockets"] = [];
  for (let bi = 0; bi < 12; bi++) {
    const bIdx = 4 + bi;
    const tier = Math.floor(bi / 4);
    const inTier = bi % 4;
    const k = seed + BigInt(bi * 313 + 71);
    const az = (inTier / 4) * Math.PI * 2 + tier * 0.78 + (hash01U64(k, 1n) - 0.5) * 0.35;
    const yBase = 4.1 + tier * 1.9 + (hash01U64(k, 2n) - 0.5) * 0.35;
    const reach = (3.4 - tier * 0.72) * (0.88 + 0.24 * hash01U64(k, 3n));
    const lift = 0.75 + tier * 0.55 + 0.35 * hash01U64(k, 4n);

    const bx = Math.cos(az) * 0.10;
    const by = yBase;
    const bz = Math.sin(az) * 0.10;
    const ptAt = (t: number): [number, number, number] => [
      bx + Math.cos(az) * reach * t,
      by + lift * t + 0.28 * Math.sin(t * Math.PI),
      bz + Math.sin(az) * reach * t,
    ];
    const midPos = ptAt(0.62);
    const tipPos = ptAt(0.98);

    parent[bIdx] = tier === 0 ? 1 : tier === 1 ? 2 : 3;
    headX[bIdx] = bx;
    headY[bIdx] = by;
    headZ[bIdx] = bz;
    tailX[bIdx] = tipPos[0];
    tailY[bIdx] = tipPos[1];
    tailZ[bIdx] = tipPos[2];
    stiffness[bIdx] = 0.42 - tier * 0.06;
    branchSockets.push({ boneIdx: bIdx, az, tier, midPos, tipPos });
  }

  return { count, parent, headX, headY, headZ, tailX, tailY, tailZ, stiffness, branchSockets };
}

interface ForestTreePlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  species: 0 | 1 | 2; // 0 = pine, 1 = broadleaf, 2 = weeping
  phase: number;
  boneBase: number;
}

/** Build a multi-tree mixed-species forest assembly (hero + near grove + mid/far voxel forest). */
function buildForestAssemblies(
  treeCount: number,
  skeleton: TrunkBoneSkeleton,
): {
  trees: ForestTreePlacement[];
  assemblies: ClusterAssemblyInstance[];
  totalSubInstances: number;
  totalSourceTriangles: number;
} {
  const rng = seededRng(20261210);
  const trees: ForestTreePlacement[] = [];

  // Hero foreground trio: close enough to see 3D pine needles, oblate broadleaf shelves & weeping curtains
  const heroCoords: ReadonlyArray<[number, number, number, number, 0 | 1 | 2]> = [
    [0, 0, 0, 1.05, 0],
    [-8.5, 0, -5.5, 1.0, 1],
    [9.2, 0, -4.2, 0.98, 2],
  ];
  for (let i = 0; i < Math.min(treeCount, heroCoords.length); i++) {
    const [x, y, z, scale, sp] = heroCoords[i];
    trees.push({ x, y, z, yaw: i * 1.35 + 0.3, scale, species: sp, phase: i * 1.7, boneBase: i * skeleton.count });
  }

  // Remaining trees spread across mid-ground transition (15..55 m) and deep voxel horizon (55..220 m)
  for (let i = trees.length; i < treeCount; i++) {
    const t = (i - 3) / Math.max(1, treeCount - 3);
    const golden = i * 2.399963229728653;
    const dist = 16 + Math.pow(t, 0.72) * 195 + (rng() - 0.5) * 6.5;
    const x = Math.cos(golden) * dist;
    const z = Math.sin(golden) * dist - 14;
    const scale = 0.78 + rng() * 0.56;
    const species = (i % 3) as 0 | 1 | 2;
    trees.push({
      x,
      y: 0,
      z,
      yaw: rng() * Math.PI * 2,
      scale,
      species,
      phase: rng() * Math.PI * 2,
      boneBase: i * skeleton.count,
    });
  }

  const assemblies: ClusterAssemblyInstance[] = [];
  let totalSubInstances = 0;
  for (let ti = 0; ti < trees.length; ti++) {
    const tr = trees[ti];
    const foliageMeshId = 1 + tr.species; // 1=pine-shoot, 2=broadleaf-bough, 3=weeping-bough
    const parts: ClusterAssemblyPart[] = [
      { meshId: 0, materialId: 1 }, // skinned 16-bone trunk
    ];

    for (const sock of skeleton.branchSockets) {
      const pitchJitter = tr.species === 2 ? -0.18 : 0.08 - sock.tier * 0.04;
      const midScale = (tr.species === 0 ? 1.15 : 1.08) * (1.0 - sock.tier * 0.08);
      const tipScale = (tr.species === 0 ? 1.05 : 1.0) * (1.0 - sock.tier * 0.08);
      parts.push({
        meshId: foliageMeshId,
        boneIdx: sock.boneIdx,
        offset: sock.midPos,
        yaw: -sock.az + Math.PI * 0.5 + 0.35,
        pitch: pitchJitter,
        scale: midScale,
        materialId: 2 + tr.species,
      });
      parts.push({
        meshId: foliageMeshId,
        boneIdx: sock.boneIdx,
        offset: sock.tipPos,
        yaw: -sock.az + Math.PI * 0.5 - 0.25,
        pitch: pitchJitter * 0.7,
        scale: tipScale,
        materialId: 2 + tr.species,
      });
    }

    // 4 crown-apex shoots bound to top trunk bone 3
    for (let k = 0; k < 4; k++) {
      const az = (k / 4) * Math.PI * 2 + 0.4;
      parts.push({
        meshId: foliageMeshId,
        boneIdx: 3,
        offset: [Math.cos(az) * 0.55, 8.65 + (k & 1) * 0.45, Math.sin(az) * 0.55],
        yaw: -az + Math.PI * 0.5,
        pitch: tr.species === 2 ? -0.15 : 0.14,
        scale: 0.96,
        materialId: 2 + tr.species,
      });
    }

    totalSubInstances += parts.length;
    assemblies.push({
      x: tr.x,
      y: tr.y,
      z: tr.z,
      yaw: tr.yaw,
      scale: tr.scale,
      boneBase: tr.boneBase,
      maxBoneDisp: 1.85 * tr.scale,
      parts,
    });
  }

  return { trees, assemblies, totalSubInstances, totalSourceTriangles: 0 };
}

/** Solve hierarchical SO(3) skeletal wind with advected spatial gusts for all trees into `outBones`. */
function solveForestSkeletalWind(
  trees: readonly ForestTreePlacement[],
  skeleton: TrunkBoneSkeleton,
  windSpeedMs: number,
  timeSec: number,
  outBones: Float32Array,
  scratch: {
    cumOmegaX: Float32Array;
    cumOmegaY: Float32Array;
    cumOmegaZ: Float32Array;
    headDispX: Float32Array;
    headDispY: Float32Array;
    headDispZ: Float32Array;
    tailDispX: Float32Array;
    tailDispY: Float32Array;
    tailDispZ: Float32Array;
  },
): void {
  const windNorm = Math.max(0, Math.min(1.6, windSpeedMs / 14.0));
  const windDirX = 0.86;
  const windDirZ = 0.51;

  for (let ti = 0; ti < trees.length; ti++) {
    const tr = trees[ti];
    // Spatial gust front travelling at windSpeed along (windDirX, windDirZ)
    const along = tr.x * windDirX + tr.z * windDirZ;
    const cross = -tr.x * windDirZ + tr.z * windDirX;
    const wave1 = Math.sin(along * 0.075 - timeSec * (1.2 + windNorm * 1.4) + tr.phase * 0.4);
    const wave2 = Math.sin(along * 0.16 + cross * 0.09 - timeSec * (2.3 + windNorm * 1.9) + tr.phase);
    const gust = Math.max(0, Math.min(1, 0.35 + 0.42 * wave1 + 0.23 * wave2)) * Math.min(1, windNorm * 1.15);

    // Transform world wind push direction into tree-local XZ frame
    const cy = Math.cos(tr.yaw);
    const sy = Math.sin(tr.yaw);
    const localWx = cy * windDirX - sy * windDirZ;
    const localWz = sy * windDirX + cy * windDirZ;
    // Bend axis perpendicular to wind in XZ plane: cross((0,1,0), (localWx, 0, localWz)) = (localWz, 0, -localWx)
    const bendAxisX = localWz;
    const bendAxisZ = -localWx;

    for (let b = 0; b < skeleton.count; b++) {
      const p = skeleton.parent[b];
      const isLimb = b >= 4;
      const flex = (1.0 - skeleton.stiffness[b] * 0.65) * windNorm;
      const limbFreq = isLimb ? 2.4 + (b % 4) * 0.45 : 1.05 + b * 0.22;
      const osc = Math.sin(timeSec * limbFreq + tr.phase + b * 0.93);
      const twistOsc = Math.cos(timeSec * (limbFreq * 1.35) + tr.phase * 1.3 + b * 1.7);

      const steadyLean = (isLimb ? 0.065 : 0.032) * flex * (0.45 + 0.75 * gust);
      const dynamicSwing = (isLimb ? 0.085 : 0.028) * flex * osc * (0.4 + 0.6 * gust);
      const totalBend = steadyLean + dynamicSwing;
      const twist = (isLimb ? 0.045 : 0.012) * flex * twistOsc * (0.3 + 0.7 * gust);

      const localOx = bendAxisX * totalBend + (isLimb ? 0.02 * flex * twistOsc : 0);
      const localOy = twist;
      const localOz = bendAxisZ * totalBend;

      if (p < 0) {
        scratch.cumOmegaX[b] = localOx;
        scratch.cumOmegaY[b] = localOy;
        scratch.cumOmegaZ[b] = localOz;
        scratch.headDispX[b] = 0;
        scratch.headDispY[b] = 0;
        scratch.headDispZ[b] = 0;
      } else {
        scratch.cumOmegaX[b] = scratch.cumOmegaX[p] + localOx;
        scratch.cumOmegaY[b] = scratch.cumOmegaY[p] + localOy;
        scratch.cumOmegaZ[b] = scratch.cumOmegaZ[p] + localOz;

        // Exact hierarchical hinge displacement from parent bone's SO(3) rotation
        const pq = rotVecToQuat(scratch.cumOmegaX[p], scratch.cumOmegaY[p], scratch.cumOmegaZ[p]);
        const relH: [number, number, number] = [
          skeleton.headX[b] - skeleton.headX[p],
          skeleton.headY[b] - skeleton.headY[p],
          skeleton.headZ[b] - skeleton.headZ[p],
        ];
        const rotH = quatRotateVec3(pq, relH);
        scratch.headDispX[b] = scratch.headDispX[p] + (rotH[0] - relH[0]);
        scratch.headDispY[b] = scratch.headDispY[p] + (rotH[1] - relH[1]);
        scratch.headDispZ[b] = scratch.headDispZ[p] + (rotH[2] - relH[2]);
      }

      const bq = rotVecToQuat(scratch.cumOmegaX[b], scratch.cumOmegaY[b], scratch.cumOmegaZ[b]);
      const segVec: [number, number, number] = [
        skeleton.tailX[b] - skeleton.headX[b],
        skeleton.tailY[b] - skeleton.headY[b],
        skeleton.tailZ[b] - skeleton.headZ[b],
      ];
      const rotSeg = quatRotateVec3(bq, segVec);
      scratch.tailDispX[b] = scratch.headDispX[b] + (rotSeg[0] - segVec[0]);
      scratch.tailDispY[b] = scratch.headDispY[b] + (rotSeg[1] - segVec[1]);
      scratch.tailDispZ[b] = scratch.headDispZ[b] + (rotSeg[2] - segVec[2]);
    }

    const windState: SkeletonWindStateLike = scratch;
    packTreeBoneTransforms(
      skeleton,
      windState,
      { x: tr.x, y: tr.y, z: tr.z, yaw: tr.yaw, scale: tr.scale, gustActivity: gust },
      outBones,
      tr.boneBase,
    );
  }
}

/** Generate `count` cliff placements across a dramatic canyon/highland valley (hero + 500+ ridge crags). */
function buildCliffField(count: number): ClusterInstanceTransform[] {
  const out: ClusterInstanceTransform[] = [];
  out.push({ x: 0, y: -0.4, z: 0, yaw: 0.35, scale: 1.0, materialId: 0 });
  if (count === 1) return out;

  const rng = seededRng(20261209);
  const nearRing = Math.min(count - 1, 18);
  for (let i = 0; i < nearRing; i++) {
    const angle = (i / nearRing) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const dist = 24 + rng() * 34;
    const sx = 0.75 + rng() * 0.75;
    const sy = 0.8 + rng() * 0.9;
    const sz = 0.75 + rng() * 0.75;
    out.push({
      x: Math.cos(angle) * dist,
      y: -0.6 - rng() * 0.8,
      z: Math.sin(angle) * dist,
      yaw: rng() * Math.PI * 2,
      pitch: (rng() - 0.5) * 0.14,
      roll: (rng() - 0.5) * 0.14,
      scale: [sx, sy, sz],
      materialId: i & 7,
    });
  }

  for (let i = out.length; i < count; i++) {
    const t = (i - nearRing) / Math.max(1, count - nearRing);
    const angle = rng() * Math.PI * 2;
    const dist = 52 + Math.pow(t, 0.75) * 360 + (rng() - 0.5) * 18;
    const baseScale = 0.7 + rng() * 1.45;
    const stretchY = baseScale * (0.75 + rng() * 0.95);
    out.push({
      x: Math.cos(angle) * dist,
      y: -0.8 - rng() * 1.4,
      z: Math.sin(angle) * dist,
      yaw: rng() * Math.PI * 2,
      pitch: (rng() - 0.5) * 0.18,
      roll: (rng() - 0.5) * 0.18,
      scale: [baseScale * (0.85 + rng() * 0.35), stretchY, baseScale * (0.85 + rng() * 0.35)],
      materialId: i & 15,
    });
  }
  return out;
}

async function fetchCmeshAsset(filename: string): Promise<ParsedCmesh> {
  const url = new URL(`./assets/${filename}`, import.meta.url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${filename}`);
  return parseCmesh(await res.arrayBuffer());
}

async function loadDefaultCmesh(): Promise<{ cmesh: ParsedCmesh; label: string }> {
  if (q.get("mesh") === "procedural") {
    return { cmesh: parseCmesh(buildProceduralCmesh(5.5, 42)), label: "procedural-ts" };
  }
  try {
    return { cmesh: await fetchCmeshAsset("cliff.cmesh"), label: "cliff.cmesh (Rust baker)" };
  } catch (err) {
    console.warn("[clusters-lab] falling back to TS procedural .cmesh:", err);
    return { cmesh: parseCmesh(buildProceduralCmesh(5.5, 42)), label: "procedural-ts (fallback)" };
  }
}

async function loadForestPrototypes(): Promise<{ meshes: ParsedCmesh[]; label: string }> {
  try {
    const [trunk, pine, broadleaf, weeping] = await Promise.all([
      fetchCmeshAsset("tree-trunk.cmesh"),
      fetchCmeshAsset("pine-shoot.cmesh"),
      fetchCmeshAsset("broadleaf-bough.cmesh"),
      fetchCmeshAsset("weeping-bough.cmesh"),
    ]);
    return {
      meshes: [trunk, pine, broadleaf, weeping],
      label: "forest-assembly (trunk+pine+broadleaf+weeping)",
    };
  } catch (err) {
    console.warn("[clusters-lab] falling back to TS procedural foliage .cmesh:", err);
    const trunk = parseCmesh(buildProceduralCmesh(2.0, 99));
    const pine = parseCmesh(buildProceduralFoliageCmesh({ sigmaVert: 0.95 }));
    const broadleaf = parseCmesh(buildProceduralFoliageCmesh({ sigmaVert: 0.58 }));
    const weeping = parseCmesh(buildProceduralFoliageCmesh({ sigmaVert: 1.42 }));
    return { meshes: [trunk, pine, broadleaf, weeping], label: "forest-procedural-fallback" };
  }
}

interface ThreeWebGpuBackendInternals {
  get?: (obj: object) => { texture?: GPUTexture } | undefined;
}

async function start(): Promise<void> {
  const statusEl = document.getElementById("status")!;
  const metricsEl = document.getElementById("metrics")!;
  const canvas = document.getElementById("view") as HTMLCanvasElement;

  const gpuErrors: string[] = [];
  let boot: WebGpuBoot;
  try {
    boot = await bootWebGpu(canvas, { antialias: false, timestamps: true });
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : String(err);
    throw err;
  }

  boot.device.addEventListener("uncapturederror", (e) => {
    const msg = (e as GPUUncapturedErrorEvent).error.message;
    if (gpuErrors.length < 16) gpuErrors.push(msg);
    console.error("[webgpu uncapturederror]", msg);
  });

  const renderer = boot.renderer;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.2, 2000);

  const sceneDepthTex = new THREE.DepthTexture(1, 1, THREE.FloatType);
  sceneDepthTex.format = THREE.DepthFormat;
  const sceneRT = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    depthTexture: sceneDepthTex,
    samples: 0,
  });
  const blitScene = new THREE.Scene();
  const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const blitMat = new THREE.MeshBasicNodeMaterial();
  blitMat.depthTest = false;
  blitMat.depthWrite = false;
  blitMat.colorNode = texture(sceneRT.texture, vec2(uv().x, float(1).sub(uv().y)));
  const blitGeo = new THREE.PlaneGeometry(2, 2);
  const blitQuad = new THREE.Mesh(blitGeo, blitMat);
  blitScene.add(blitQuad);

  const size = () => {
    const w = canvas.clientWidth || innerWidth || 1280;
    const h = canvas.clientHeight || innerHeight || 960;
    renderer.setSize(w, h, false);
    const pr = renderer.getPixelRatio();
    const rw = Math.max(1, Math.floor(w * pr));
    const rh = Math.max(1, Math.floor(h * pr));
    if (sceneRT.width !== rw || sceneRT.height !== rh) {
      sceneRT.setSize(rw, rh);
    }
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  };
  size();

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.495;

  const scene = new THREE.Scene();
  const skyRgb: [number, number, number] = [0.64, 0.75, 0.88];
  scene.background = new THREE.Color(skyRgb[0], skyRgb[1], skyRgb[2]);

  const sunVec = new THREE.Vector3(0.55, 0.62, 0.56).normalize();
  const uSun = uniform(sunVec);
  const lit = (albedo: THREE.Node<"vec3">) =>
    albedo.mul(mix(vec3(0.32, 0.39, 0.50), vec3(1.22, 1.08, 0.90), max(normalWorld.dot(uSun), 0)));

  const groundMat = new THREE.MeshBasicNodeMaterial();
  const gp = positionWorld.xz;
  const turf = mix(
    vec3(0.24, 0.22, 0.17),
    vec3(0.18, 0.23, 0.12),
    smoothstep(float(-0.6), float(0.6), gp.x.mul(0.08).sin().mul(gp.y.mul(0.07).cos())),
  );
  const lineAt = (period: number) => {
    const w = fwidth(gp.div(period));
    const g = abs(fract(gp.div(period).sub(0.5)).sub(0.5)).div(w);
    const cellPx = float(1).div(max(max(w.x, w.y), float(1e-5)));
    return float(1).sub(min(min(g.x, g.y), float(1))).mul(smoothstep(float(6), float(14), cellPx));
  };
  const fade = float(1).sub(smoothstep(float(40), float(220), length(gp)));
  const grid = max(lineAt(1).mul(0.25), lineAt(5).mul(0.55)).mul(fade);
  groundMat.colorNode = vec4(mix(lit(turf), vec3(0.9, 0.88, 0.82), grid.mul(0.45)), 1);
  const groundGeo = new THREE.PlaneGeometry(1800, 1800, 1, 1).rotateX(-Math.PI / 2);
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  scene.add(groundMesh);

  const figureMat = new THREE.MeshBasicNodeMaterial();
  figureMat.colorNode = vec4(lit(vec3(0.42, 0.44, 0.48)), 1);
  const bodyGeo = new THREE.CapsuleGeometry(0.19, 1.1, 6, 16);
  const body = new THREE.Mesh(bodyGeo, figureMat);
  body.position.set(8.5, 0.74, 8.2);
  const headGeo = new THREE.SphereGeometry(0.12, 16, 12);
  const head = new THREE.Mesh(headGeo, figureMat);
  head.position.set(8.5, 1.63, 8.2);
  const poleMat = new THREE.MeshBasicNodeMaterial();
  const band = step(float(0.5), fract(positionLocal.y.add(1)));
  poleMat.colorNode = vec4(lit(mix(vec3(0.65, 0.1, 0.08), vec3(0.92, 0.92, 0.88), band)), 1);
  const poleGeo = new THREE.CylinderGeometry(0.025, 0.025, 2, 12);
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.position.set(7.6, 1.0, 8.6);
  scene.add(body, head, pole);

  // Assets & skeletal wind scratch buffers
  const trunkSkeleton = buildTreeTrunkSkeleton(42n);
  const windScratch = {
    cumOmegaX: new Float32Array(trunkSkeleton.count),
    cumOmegaY: new Float32Array(trunkSkeleton.count),
    cumOmegaZ: new Float32Array(trunkSkeleton.count),
    headDispX: new Float32Array(trunkSkeleton.count),
    headDispY: new Float32Array(trunkSkeleton.count),
    headDispZ: new Float32Array(trunkSkeleton.count),
    tailDispX: new Float32Array(trunkSkeleton.count),
    tailDispY: new Float32Array(trunkSkeleton.count),
    tailDispZ: new Float32Array(trunkSkeleton.count),
  };

  let cliffAsset: { cmesh: ParsedCmesh; label: string } | null = null;
  let forestAsset: { meshes: ParsedCmesh[]; label: string } | null = null;
  let forestTrees: ForestTreePlacement[] = [];
  let forestBoneData = new Float32Array(8);
  let activeLabel = "";
  let activeSourceTrisPerMesh = 0;
  let activeTotalSourceTris = 0;
  let activeSubInstances = 0;
  let activeDagLevels = 1;
  let activeMaxBvhDepth = 1;
  let activeClusterCount = 0;
  let activeBvhNodeCount = 0;
  let activeVoxelBricks = 0;

  let clusterRenderer = new ClusterRenderer(boot.device, { enableTimestamps: true });

  const uploadActiveScene = async () => {
    if (state.scene === "forest") {
      if (!forestAsset) forestAsset = await loadForestPrototypes();
      clusterRenderer.uploadMeshes(forestAsset.meshes);
      const built = buildForestAssemblies(state.treeCount, trunkSkeleton);
      forestTrees = built.trees;
      clusterRenderer.setAssemblies(built.assemblies);

      const boneCount = forestTrees.length * trunkSkeleton.count;
      if (forestBoneData.length < boneCount * (BONE_TRANSFORM_BYTES / 4)) {
        forestBoneData = new Float32Array(boneCount * (BONE_TRANSFORM_BYTES / 4));
      }
      solveForestSkeletalWind(
        forestTrees,
        trunkSkeleton,
        state.windSpeed,
        state.windPhaseOverride ?? 0,
        forestBoneData,
        windScratch,
      );
      clusterRenderer.setBoneTransforms(forestBoneData, boneCount);

      // Compute exact total instanced source triangles across all mounted parts
      let totalSrc = 0;
      for (const asm of built.assemblies) {
        for (const p of asm.parts) {
          totalSrc += forestAsset.meshes[p.meshId]?.sourceTriangleCount ?? 0;
        }
      }
      activeLabel = forestAsset.label;
      activeSubInstances = built.totalSubInstances;
      activeTotalSourceTris = totalSrc;
      activeSourceTrisPerMesh = Math.round(totalSrc / Math.max(1, forestTrees.length));
      activeDagLevels = Math.max(...forestAsset.meshes.map((m) => m.dagLevelCount));
      activeMaxBvhDepth = Math.max(...forestAsset.meshes.map((m) => m.header.maxBvhDepth));
      activeClusterCount = forestAsset.meshes.reduce((a, m) => a + m.header.clusterCount, 0);
      activeBvhNodeCount = forestAsset.meshes.reduce((a, m) => a + m.header.bvhNodeCount, 0);
      activeVoxelBricks = forestAsset.meshes.reduce((a, m) => a + m.voxelBrickCount, 0);
    } else {
      if (!cliffAsset) cliffAsset = await loadDefaultCmesh();
      forestTrees = [];
      clusterRenderer.uploadMesh(cliffAsset.cmesh);
      clusterRenderer.setInstances(buildCliffField(state.instanceCount));
      clusterRenderer.setBoneTransforms(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0]), 0);

      activeLabel = cliffAsset.label;
      activeSubInstances = state.instanceCount;
      activeSourceTrisPerMesh = cliffAsset.cmesh.sourceTriangleCount;
      activeTotalSourceTris = cliffAsset.cmesh.sourceTriangleCount * state.instanceCount;
      activeDagLevels = cliffAsset.cmesh.dagLevelCount;
      activeMaxBvhDepth = cliffAsset.cmesh.header.maxBvhDepth;
      activeClusterCount = cliffAsset.cmesh.header.clusterCount;
      activeBvhNodeCount = cliffAsset.cmesh.header.bvhNodeCount;
      activeVoxelBricks = cliffAsset.cmesh.voxelBrickCount;
    }
    clusterRenderer.setFreezeCullingCamera(state.freezeCullingCamera);
  };

  await uploadActiveScene();

  const setView = (preset: ViewPreset) => {
    state.view = preset;
    if (state.scene === "forest") {
      if (preset === "near") {
        camera.position.set(11.5, 6.2, 16.5);
        controls.target.set(0, 5.2, -10);
      } else if (preset === "canyon") {
        camera.position.set(28, 16, 42);
        controls.target.set(0, 6.0, -35);
      } else {
        camera.position.set(78, 42, 118);
        controls.target.set(0, 7.0, -25);
      }
    } else {
      if (preset === "near") {
        camera.position.set(16, 7.5, 22);
        controls.target.set(0, 6.2, 0);
      } else if (preset === "canyon") {
        camera.position.set(36, 22, 54);
        controls.target.set(0, 7.0, -20);
      } else {
        camera.position.set(110, 66, 165);
        controls.target.set(0, 8.0, 0);
      }
    }
    camera.updateMatrixWorld();
    controls.update();
    syncUi();
  };

  // UI wiring
  const debugSeg = document.getElementById("debug-seg")!;
  const sceneSeg = document.getElementById("scene-seg")!;
  const viewSeg = document.getElementById("view-seg")!;
  const countSeg = document.getElementById("count-seg")!;
  const freezeChk = document.getElementById("freeze-cull") as HTMLInputElement;
  const coneChk = document.getElementById("cone-cull") as HTMLInputElement;
  const frustumChk = document.getElementById("frustum-cull") as HTMLInputElement;
  const hizChk = document.getElementById("hiz-cull") as HTMLInputElement;
  const forceHwChk = document.getElementById("force-hw") as HTMLInputElement;
  const swSlider = document.getElementById("sw-slider") as HTMLInputElement;
  const swVal = document.getElementById("sw-val")!;
  const windSlider = document.getElementById("wind-slider") as HTMLInputElement;
  const windVal = document.getElementById("wind-val")!;
  const tauSlider = document.getElementById("tau-slider") as HTMLInputElement;
  const tauVal = document.getElementById("tau-val")!;
  const cmeshFile = document.getElementById("cmesh-file") as HTMLInputElement;
  const useProcBtn = document.getElementById("use-procedural")!;

  const syncUi = () => {
    for (const btn of debugSeg.querySelectorAll<HTMLButtonElement>("button")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === state.debugMode));
    }
    for (const btn of sceneSeg.querySelectorAll<HTMLButtonElement>("button")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.scene === state.scene));
    }
    for (const btn of viewSeg.querySelectorAll<HTMLButtonElement>("button")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.view === state.view));
    }
    const countButtons = Array.from(countSeg.querySelectorAll<HTMLButtonElement>("button"));
    const countOptions = state.scene === "forest" ? [1, 32, 64, 128] : [1, 64, 512, 1024];
    const activeCount = state.scene === "forest" ? state.treeCount : state.instanceCount;
    for (let i = 0; i < countButtons.length; i++) {
      const n = countOptions[i] ?? countOptions[countOptions.length - 1];
      countButtons[i].dataset.count = String(n);
      countButtons[i].textContent = state.scene === "forest" ? `${n}t` : String(n);
      countButtons[i].setAttribute("aria-pressed", String(n === activeCount));
    }
    freezeChk.checked = state.freezeCullingCamera;
    coneChk.checked = state.enableConeCull;
    frustumChk.checked = state.enableFrustumCull;
    hizChk.checked = state.enableHiZ;
    forceHwChk.checked = state.forceHwOnly;
    forceHwChk.disabled = !boot.hasAtomicVec2uMinMax;
    swSlider.value = String(state.swThresholdPx);
    swSlider.disabled = !boot.hasAtomicVec2uMinMax || state.forceHwOnly;
    swVal.textContent = boot.hasAtomicVec2uMinMax && !state.forceHwOnly
      ? `${state.swThresholdPx} px`
      : "0 px (Tier B)";
    windSlider.value = String(state.windSpeed);
    windSlider.disabled = state.scene !== "forest";
    windVal.textContent = `${state.windSpeed.toFixed(1)} m/s`;
    tauSlider.value = String(state.tau);
    tauVal.textContent = `${state.tau.toFixed(2)} px`;
  };

  debugSeg.addEventListener("click", (e) => {
    const mode = (e.target as HTMLElement).closest("button")?.dataset.mode as ClusterDebugMode | undefined;
    if (mode && CLUSTER_DEBUG_MODES.includes(mode)) {
      state.debugMode = mode;
      syncUi();
    }
  });
  sceneSeg.addEventListener("click", async (e) => {
    const sc = (e.target as HTMLElement).closest("button")?.dataset.scene as ScenePreset | undefined;
    if (sc && SCENES.includes(sc) && sc !== state.scene) {
      state.scene = sc;
      await uploadActiveScene();
      setView(sc === "forest" ? "near" : "canyon");
    }
  });
  viewSeg.addEventListener("click", (e) => {
    const v = (e.target as HTMLElement).closest("button")?.dataset.view as ViewPreset | undefined;
    if (v && VIEWS.includes(v)) setView(v);
  });
  countSeg.addEventListener("click", async (e) => {
    const n = Number((e.target as HTMLElement).closest("button")?.dataset.count);
    if (Number.isFinite(n) && n > 0) {
      if (state.scene === "forest") {
        state.treeCount = n;
        await uploadActiveScene();
      } else {
        state.instanceCount = n;
        await uploadActiveScene();
      }
      syncUi();
    }
  });
  freezeChk.addEventListener("change", () => {
    state.freezeCullingCamera = freezeChk.checked;
    clusterRenderer.setFreezeCullingCamera(state.freezeCullingCamera);
  });
  coneChk.addEventListener("change", () => {
    state.enableConeCull = coneChk.checked;
  });
  frustumChk.addEventListener("change", () => {
    state.enableFrustumCull = frustumChk.checked;
  });
  hizChk.addEventListener("change", () => {
    state.enableHiZ = hizChk.checked;
  });
  forceHwChk.addEventListener("change", () => {
    state.forceHwOnly = forceHwChk.checked;
    syncUi();
  });
  swSlider.addEventListener("input", () => {
    state.swThresholdPx = Number(swSlider.value);
    syncUi();
  });
  windSlider.addEventListener("input", () => {
    state.windSpeed = Number(windSlider.value);
    windVal.textContent = `${state.windSpeed.toFixed(1)} m/s`;
  });
  tauSlider.addEventListener("input", () => {
    state.tau = Number(tauSlider.value);
    tauVal.textContent = `${state.tau.toFixed(2)} px`;
  });
  addEventListener("keydown", (e) => {
    if (e.key === "f" || e.key === "F") {
      state.freezeCullingCamera = !state.freezeCullingCamera;
      clusterRenderer.setFreezeCullingCamera(state.freezeCullingCamera);
      syncUi();
    }
  });
  cmeshFile.addEventListener("change", async () => {
    const file = cmeshFile.files?.[0];
    if (!file) return;
    const ab = await file.arrayBuffer();
    cliffAsset = { cmesh: parseCmesh(ab), label: file.name };
    state.scene = "canyon";
    await uploadActiveScene();
    syncUi();
  });
  useProcBtn.addEventListener("click", async () => {
    cliffAsset = { cmesh: parseCmesh(buildProceduralCmesh(5.5, 42)), label: "procedural-ts" };
    state.scene = "canyon";
    await uploadActiveScene();
    syncUi();
  });

  setView(state.view);
  addEventListener("resize", size);

  statusEl.textContent = `${boot.backendLabel} · atomic64=${boot.hasAtomicVec2uMinMax ? "yes" : "no"} · subgroups=${boot.hasSubgroups ? "yes" : "no"}`;

  let resolveReady!: () => void;
  const ready = new Promise<void>((r) => {
    resolveReady = r;
  });
  let firstFrameDone = false;

  let cycled = 0;
  let cycling = false;
  const cycleCounts: {
    cycle: number;
    geometries: number;
    textures: number;
    rawBuffers: number;
    rawTextures: number;
    rawQuerySets: number;
    afterDisposeRawBuffers?: number;
    afterDisposeRawTextures?: number;
    afterDisposeRawQuerySets?: number;
  }[] = [];

  const getMemory = () => {
    const mem = (renderer.info as unknown as { memory: { geometries: number; textures: number } }).memory;
    const raw = clusterRenderer.getGpuResourceCounts();
    return {
      geometries: mem.geometries,
      textures: mem.textures,
      rawBuffers: raw.buffers,
      rawTextures: raw.textures,
      rawQuerySets: raw.querySets,
    };
  };

  const cycleOnce = async () => {
    cycling = true;
    await new Promise((r) => setTimeout(r, 150));
    await boot.device.queue.onSubmittedWorkDone();
    const m = getMemory();
    if (cycled < cycles) {
      clusterRenderer.dispose();
      const afterDispose = clusterRenderer.getGpuResourceCounts();
      cycleCounts.push({
        cycle: cycled,
        ...m,
        afterDisposeRawBuffers: afterDispose.buffers,
        afterDisposeRawTextures: afterDispose.textures,
        afterDisposeRawQuerySets: afterDispose.querySets,
      });
      clusterRenderer = new ClusterRenderer(boot.device, { enableTimestamps: true });
      await uploadActiveScene();
      cycled++;
      cycling = false;
    } else {
      cycleCounts.push({ cycle: cycled, ...m });
      (globalThis as Record<string, unknown>).__cycleReport = cycleCounts;
    }
  };

  const t0 = performance.now();
  const renderOneFrame = (nowMs: number) => {
    if (!innerWidth || !innerHeight) return;
    if (canvas.width === 0 || canvas.height === 0) size();
    controls.update();
    camera.updateMatrixWorld();

    if (state.scene === "forest" && forestTrees.length > 0) {
      const simTime = state.windPhaseOverride ?? (nowMs - t0) * 0.001;
      solveForestSkeletalWind(
        forestTrees,
        trunkSkeleton,
        state.windSpeed,
        simTime,
        forestBoneData,
        windScratch,
      );
      clusterRenderer.setBoneTransforms(forestBoneData, forestTrees.length * trunkSkeleton.count);
    }

    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);

    const backend = renderer.backend as unknown as ThreeWebGpuBackendInternals;
    const colorTex = backend.get?.(sceneRT.texture)?.texture;
    const depthTex = backend.get?.(sceneDepthTex)?.texture;
    if (colorTex && depthTex) {
      clusterRenderer.render(
        camera,
        {
          colorView: colorTex.createView(),
          colorFormat: colorTex.format,
          depthView: depthTex.createView(),
          depthFormat: depthTex.format,
          width: colorTex.width,
          height: colorTex.height,
          loadColor: true,
          loadDepth: true,
        },
        {
          tau: state.tau,
          debugMode: state.debugMode,
          enableConeCull: state.enableConeCull,
          enableFrustumCull: state.enableFrustumCull,
          enableHiZ: state.enableHiZ,
          forceHwOnly: state.forceHwOnly,
          swThresholdPx: state.swThresholdPx,
          sunDir: [sunVec.x, sunVec.y, sunVec.z],
          skyColor: skyRgb,
          fogDensity: state.scene === "forest" ? 0.00055 : 0.0018,
          outputColorSpace: "linear",
        },
      );
    }

    renderer.setRenderTarget(null);
    renderer.render(blitScene, blitCamera);

    if (!firstFrameDone) {
      firstFrameDone = true;
      resolveReady();
    }
  };

  const labApi = {
    ready,
    renderer,
    canvas,
    gpuErrors,
    getClusterRenderer: () => clusterRenderer,
    boot: {
      backendLabel: boot.backendLabel,
      hasAtomicVec2uMinMax: boot.hasAtomicVec2uMinMax,
      hasSubgroups: boot.hasSubgroups,
      limits: {
        maxStorageBufferBindingSize: boot.device.limits.maxStorageBufferBindingSize,
        maxBufferSize: boot.device.limits.maxBufferSize,
        maxStorageBuffersPerShaderStage: boot.device.limits.maxStorageBuffersPerShaderStage,
      },
    },
    getMeshInfo: () => ({
      scene: state.scene,
      label: activeLabel,
      sourceTriangles: activeSourceTrisPerMesh,
      totalDagTriangles: activeTotalSourceTris,
      dagLevels: activeDagLevels,
      clusters: activeClusterCount,
      bvhNodes: activeBvhNodeCount,
      voxelBricks: activeVoxelBricks,
      maxBvhDepth: activeMaxBvhDepth,
      instanceCount: activeSubInstances,
      treeCount: state.scene === "forest" ? forestTrees.length : 0,
      boneCount: clusterRenderer.getBoneTransformCount(),
      instancedSourceTriangles: activeTotalSourceTris,
    }),
    getStats: (): ClusterFrameStats => clusterRenderer.getStats(),
    getGpuResources: () => getMemory(),
    setDebugMode: (mode: ClusterDebugMode) => {
      state.debugMode = mode;
      syncUi();
    },
    setScene: async (sc: ScenePreset) => {
      state.scene = sc;
      await uploadActiveScene();
      setView(sc === "forest" ? "near" : "canyon");
    },
    setTreeCount: async (n: number) => {
      state.treeCount = Math.max(1, Math.min(512, Math.floor(n)));
      if (state.scene === "forest") await uploadActiveScene();
      syncUi();
    },
    setWindSpeed: (ms: number) => {
      state.windSpeed = Math.max(0, Math.min(25, ms));
      syncUi();
    },
    setWindPhase: (phase: number | null) => {
      state.windPhaseOverride = phase;
    },
    setFreezeCullingCamera: (frozen: boolean) => {
      state.freezeCullingCamera = frozen;
      clusterRenderer.setFreezeCullingCamera(frozen);
      syncUi();
    },
    setTau: (tau: number) => {
      state.tau = tau;
      syncUi();
    },
    setInstanceCount: async (n: number) => {
      state.instanceCount = n;
      if (state.scene === "canyon") await uploadActiveScene();
      syncUi();
    },
    setEnableHiZ: (enabled: boolean) => {
      state.enableHiZ = enabled;
      syncUi();
    },
    setSwThresholdPx: (px: number) => {
      state.swThresholdPx = px;
      syncUi();
    },
    setForceHwOnly: (hwOnly: boolean) => {
      state.forceHwOnly = hwOnly;
      syncUi();
    },
    getRenderState: () => ({ ...state }),
    setView,
    setCameraPose: (pos: [number, number, number], target: [number, number, number]) => {
      camera.position.set(pos[0], pos[1], pos[2]);
      controls.target.set(target[0], target[1], target[2]);
      camera.updateMatrixWorld();
      controls.update();
    },
    loadCmeshBytes: async (bytes: Uint8Array, label = "uploaded.cmesh") => {
      cliffAsset = { cmesh: parseCmesh(bytes), label };
      state.scene = "canyon";
      await uploadActiveScene();
      syncUi();
    },
    measureGpuFrames: async (frameCount = 20) => {
      const samples: ClusterFrameStats[] = [];
      for (let i = 0; i < frameCount; i++) {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        await boot.device.queue.onSubmittedWorkDone();
        const st = clusterRenderer.getStats();
        if (st.totalGpuMs > 0 || i >= 4) samples.push(st);
      }
      const valid = samples.filter((s) => s.totalGpuMs > 0);
      const totals = valid.map((s) => s.totalGpuMs).sort((a, b) => a - b);
      const avg = (fn: (s: ClusterFrameStats) => number) =>
        valid.length ? Number((valid.reduce((a, s) => a + fn(s), 0) / valid.length).toFixed(3)) : 0;
      const last = samples.at(-1) ?? clusterRenderer.getStats();
      return {
        frames: samples.length,
        timestampSamples: valid.length,
        tier: last.tier,
        totalGpuMeanMs: avg((s) => s.totalGpuMs),
        totalGpuMedianMs: totals.length ? Number(totals[Math.floor(totals.length / 2)].toFixed(3)) : 0,
        cullGpuMeanMs: avg((s) => s.cullGpuMs),
        hwVisGpuMeanMs: avg((s) => s.hwVisGpuMs),
        swRasterGpuMeanMs: avg((s) => s.swRasterGpuMs),
        voxelRasterGpuMeanMs: avg((s) => s.voxelRasterGpuMs),
        hizGpuMeanMs: avg((s) => s.hizGpuMs),
        resolveGpuMeanMs: avg((s) => s.resolveGpuMs),
        visibleInstances: last.visibleInstances,
        visitedBvhNodes: last.visitedBvhNodes,
        visibleClusters: last.visibleClusters,
        hwClusters: last.hwClusters,
        swClusters: last.swClusters,
        voxelClusters: last.voxelClusters,
        visibleVoxels: last.visibleVoxels,
        occludedInstances: last.occludedInstances,
        disoccludedInstances: last.disoccludedInstances,
        occludedClusters: last.occludedClusters,
        disoccludedClusters: last.disoccludedClusters,
        visibleTriangles: last.visibleTriangles,
        queueOverflow: last.queueOverflow,
        clusterOverflow: last.clusterOverflow,
        retryOverflow: last.retryOverflow,
      };
    },
    calibrateSwThreshold: async (thresholds: readonly number[] = [0, 16, 24, 32, 48], frameCount = 20) => {
      const prevSw = state.swThresholdPx;
      const prevHwOnly = state.forceHwOnly;
      const results: Record<string, unknown> = {};
      for (const th of thresholds) {
        state.forceHwOnly = th <= 0;
        state.swThresholdPx = Math.max(0, th);
        syncUi();
        for (let w = 0; w < 4; w++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
        results[String(th)] = await labApi.measureGpuFrames(frameCount);
      }
      state.swThresholdPx = prevSw;
      state.forceHwOnly = prevHwOnly;
      syncUi();
      return results;
    },
  };
  (globalThis as Record<string, unknown>).__clustersLab = labApi;
  (globalThis as Record<string, unknown>).__demo = {
    ready,
    renderer,
    canvas,
    gpuErrors,
  };

  let frames = 0;
  let lastHud = performance.now();
  renderer.setAnimationLoop((now: number) => {
    renderOneFrame(now);
    if (cycles > 0 && !cycling) void cycleOnce();

    frames++;
    if (now - lastHud > 400) {
      const fps = (frames * 1000) / (now - lastHud);
      frames = 0;
      lastHud = now;
      const st = clusterRenderer.getStats();
      const res = clusterRenderer.getGpuResourceCounts();
      const totalSrcM = (activeTotalSourceTris / 1e6).toFixed(1);
      const sceneLine =
        state.scene === "forest"
          ? `scene: ${forestTrees.length} trees (${activeSubInstances} parts, ${clusterRenderer.getBoneTransformCount()} bones) = ${totalSrcM}M src tris · wind ${state.windSpeed.toFixed(1)} m/s`
          : `scene: ${activeSubInstances} inst × ${activeSourceTrisPerMesh.toLocaleString()} tris = ${totalSrcM}M src tris`;
      metricsEl.textContent = [
        `mesh: ${activeLabel} (${activeDagLevels} lvls, depth ${activeMaxBvhDepth}, ${activeVoxelBricks} bricks) · Tier ${st.tier}`,
        sceneLine,
        `cull: ${st.visibleInstances}/${activeSubInstances} inst · occ ${st.occludedInstances}i/${st.occludedClusters}c · disocc ${st.disoccludedInstances}i/${st.disoccludedClusters}c`,
        `draw: ${st.visibleClusters.toLocaleString()} clus (HW ${st.hwClusters.toLocaleString()} · SW ${st.swClusters.toLocaleString()} · VOX ${st.voxelClusters.toLocaleString()}) · ${st.visibleTriangles.toLocaleString()} tris · ${st.visibleVoxels.toLocaleString()} vox`,
        `gpu: ${st.totalGpuMs.toFixed(2)} ms (cull ${st.cullGpuMs.toFixed(2)} · hw ${st.hwVisGpuMs.toFixed(2)} · sw ${st.swRasterGpuMs.toFixed(2)} · vox ${st.voxelRasterGpuMs.toFixed(2)} · hiz ${st.hizGpuMs.toFixed(2)} · res ${st.resolveGpuMs.toFixed(2)}) · ${fps.toFixed(0)} fps`,
        `vram: ${res.buffers} bufs · ${res.textures} tex · ovf q=${st.queueOverflow} c=${st.clusterOverflow} r=${st.retryOverflow}`,
      ].join("\n");
    }
  });

  addEventListener("pagehide", () => {
    renderer.setAnimationLoop(null);
    clusterRenderer.dispose();
    sceneRT.dispose();
    sceneDepthTex.dispose();
    blitGeo.dispose();
    blitMat.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    bodyGeo.dispose();
    headGeo.dispose();
    poleGeo.dispose();
    figureMat.dispose();
    poleMat.dispose();
    boot.dispose();
  });
}

void start().catch((err: unknown) => {
  const el = document.getElementById("status");
  if (el) el.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  throw err;
});
