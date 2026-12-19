// Phase 4: Three-Tier Multi-Elevation Hydrology Rendering
//   1. Monotonic flowing river ribbon meshes along Layer 0 splines with bank skirts & rapids foam
//   2. Variable-elevation alpine lake / glacial tarn basin surfaces
//   3. Infinite sea-level ocean clipmap skirt with Schlick Fresnel & Beer-Lambert optics

import * as THREE from "three/webgpu";
import {
  abs,
  add,
  atan,
  attribute,
  cameraPosition,
  clamp,
  cos,
  div,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  mul,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  sub,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { type Layer1GpuResourceCounts } from "./erosionGpu.ts";
import { SEA_LEVEL_M, sampleMacroField } from "./macro.ts";
import { type LakeBasin, type RiverSegment, queryHydrologyForBounds } from "./riverGraph.ts";
import { type Layer2StandTile } from "./standSolver.ts";
import { type Layer1TileAtlas } from "./tileAtlas.ts";
import { sampleSkyViewLutTsl } from "./volumetricSky.ts";
import { type EndlessVsmShadows } from "./vsmWorldShadows.ts";

export interface BuiltWaterGeometry {
  geometry: THREE.BufferGeometry;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Build smooth Catmull-Rom subdivided monotonic downhill river ribbon triangles
 * with lateral bank-embedded skirts and `(flowDirX, flowDirZ, flowSpeed, foamFactor)` attributes.
 */
export function buildRiverRibbonGeometry(
  segments: readonly RiverSegment[],
  originWorldX: number,
  originWorldZ: number,
  sampleGroundY?: (wx: number, wz: number) => number,
): BuiltWaterGeometry {
  const positions: number[] = [];
  const flows: number[] = []; // flowDirX, flowDirZ, flowSpeed, foamFactor
  const indices: number[] = [];

  if (segments.length === 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
    geo.setAttribute("aFlow", new THREE.BufferAttribute(new Float32Array(0), 4));
    geo.setIndex([]);
    return { geometry: geo, vertexCount: 0, triangleCount: 0 };
  }

  // Stitch connected segments into downstream chains so tangents and elevations stay C1 continuous across bends.
  const keyOf = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
  const outgoing = new Map<string, RiverSegment[]>();
  const incomingCount = new Map<string, number>();
  for (const s of segments) {
    const k0 = keyOf(s.x0, s.z0);
    const k1 = keyOf(s.x1, s.z1);
    let list = outgoing.get(k0);
    if (!list) {
      list = [];
      outgoing.set(k0, list);
    }
    list.push(s);
    incomingCount.set(k1, (incomingCount.get(k1) ?? 0) + 1);
  }

  const visited = new Set<RiverSegment>();
  const chains: RiverSegment[][] = [];
  const walkFrom = (start: RiverSegment) => {
    const chain: RiverSegment[] = [start];
    visited.add(start);
    let cur = start;
    for (;;) {
      const nextList = outgoing.get(keyOf(cur.x1, cur.z1));
      if (!nextList) break;
      const next = nextList.find((cand) => !visited.has(cand));
      if (!next) break;
      visited.add(next);
      chain.push(next);
      cur = next;
    }
    chains.push(chain);
  };

  for (const s of segments) {
    if (!visited.has(s) && (incomingCount.get(keyOf(s.x0, s.z0)) ?? 0) !== 1) {
      walkFrom(s);
    }
  }
  for (const s of segments) {
    if (!visited.has(s)) walkFrom(s);
  }

  interface ChainPt {
    x: number;
    z: number;
    y: number;
    halfW: number;
    speed: number;
    foam: number;
  }

  const cr = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (
      2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3
    );
  };

  const SUBDIV = 5;
  for (const chain of chains) {
    const rawPts: ChainPt[] = [];
    const first = chain[0];
    rawPts.push({
      x: first.x0,
      z: first.z0,
      y: Math.max(first.y0, first.y1) + 0.32,
      halfW: Math.max(2.6, first.widthM * 0.76),
      speed: Math.min(4.8, 0.85 + Math.sqrt(Math.max(0, first.slope)) * 12),
      foam: first.isRapid ? 0.85 : Math.min(0.45, Math.max(0, first.slope - 0.01) * 18),
    });
    for (const s of chain) {
      const prevY = rawPts[rawPts.length - 1].y;
      rawPts.push({
        x: s.x1,
        z: s.z1,
        y: Math.min(prevY, Math.min(s.y0, s.y1) + 0.32),
        halfW: Math.max(2.6, s.widthM * 0.76),
        speed: Math.min(4.8, 0.85 + Math.sqrt(Math.max(0, s.slope)) * 12),
        foam: s.isRapid ? 0.85 : Math.min(0.45, Math.max(0, s.slope - 0.01) * 18),
      });
    }

    const pts: ChainPt[] = [];
    const snapOffs = [-16, -8, 0, 8, 16];
    for (let i = 0; i < rawPts.length - 1; i++) {
      const p0 = rawPts[Math.max(0, i - 1)];
      const p1 = rawPts[i];
      const p2 = rawPts[i + 1];
      const p3 = rawPts[Math.min(rawPts.length - 1, i + 2)];
      const txRaw = p2.x - p1.x;
      const tzRaw = p2.z - p1.z;
      const tLen = Math.hypot(txRaw, tzRaw) || 1;
      const perpX = -tzRaw / tLen;
      const perpZ = txRaw / tLen;

      for (let subI = 0; subI < SUBDIV; subI++) {
        const t = subI / SUBDIV;
        let wx = cr(p0.x, p1.x, p2.x, p3.x, t);
        let wz = cr(p0.z, p1.z, p2.z, p3.z, t);
        const yLin = p1.y * (1 - t) + p2.y * t;
        const halfW = p1.halfW * (1 - t) + p2.halfW * t;
        if (sampleGroundY) {
          let bestX = wx;
          let bestZ = wz;
          let minBed = sampleGroundY(wx, wz);
          for (const off of snapOffs) {
            if (off === 0) continue;
            const sx = wx + perpX * off;
            const sz = wz + perpZ * off;
            const sy = sampleGroundY(sx, sz);
            if (sy < minBed - 0.05) {
              minBed = sy;
              bestX = sx;
              bestZ = sz;
            }
          }
          wx = bestX;
          wz = bestZ;
        }
        pts.push({
          x: wx,
          z: wz,
          y: yLin,
          halfW,
          speed: p1.speed * (1 - t) + p2.speed * t,
          foam: p1.foam * (1 - t) + p2.foam * t,
        });
      }
    }
    const lastRaw = rawPts[rawPts.length - 1];
    pts.push({ ...lastRaw });

    // Smooth lateral thalweg snap trajectories while keeping endpoints pinned, compute tangents, then lock monotonic elevation
    if (sampleGroundY && pts.length >= 3) {
      for (let pass = 0; pass < 2; pass++) {
        const xs = pts.map((p) => p.x);
        const zs = pts.map((p) => p.z);
        for (let i = 1; i < pts.length - 1; i++) {
          pts[i].x = 0.25 * xs[i - 1] + 0.5 * xs[i] + 0.25 * xs[i + 1];
          pts[i].z = 0.25 * zs[i - 1] + 0.5 * zs[i] + 0.25 * zs[i + 1];
        }
      }
    }

    // Compute smooth centerline tangents across every station so cross-channel sampling & ribbon corners never twist
    const dirsX = new Float32Array(pts.length);
    const dirsZ = new Float32Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      dirsX[i] = dx / len;
      dirsZ[i] = dz / len;
    }

    if (sampleGroundY && pts.length >= 1) {
      const maxCrossBed = new Float32Array(pts.length);
      const rawTargetY = new Float32Array(pts.length);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const perpX = -dirsZ[i];
        const perpZ = dirsX[i];
        const sampleOff = p.halfW * 0.58;
        const bedC = sampleGroundY(p.x, p.z);
        const bedL = sampleGroundY(p.x - perpX * sampleOff, p.z - perpZ * sampleOff);
        const bedR = sampleGroundY(p.x + perpX * sampleOff, p.z + perpZ * sampleOff);
        maxCrossBed[i] = Math.min(bedC + 1.15, Math.max(bedC, bedL, bedR));
        rawTargetY[i] = maxCrossBed[i] + Math.min(0.95, 0.46 + p.halfW * 0.06);
      }
      const weights = [1, 2, 3, 2, 1];
      for (let i = 0; i < pts.length; i++) {
        const lo = Math.max(0, i - 2);
        const hi = Math.min(pts.length - 1, i + 2);
        let acc = 0;
        let wSum = 0;
        for (let j = lo; j <= hi; j++) {
          if (Math.abs(rawTargetY[j] - rawTargetY[i]) < 3.2) {
            const w = weights[j - i + 2];
            acc += rawTargetY[j] * w;
            wSum += w;
          }
        }
        const smoothY = wSum > 0 ? acc / wSum : rawTargetY[i];
        // Local window smoothing without global ratcheting keeps canyon rivers continuous and non-beaded without floating.
        pts[i].y = Math.max(smoothY, maxCrossBed[i] + 0.36);
      }
    } else {
      for (let i = 1; i < pts.length; i++) {
        pts[i].y = Math.min(pts[i - 1].y, pts[i].y);
      }
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const pA = pts[i];
      const pB = pts[i + 1];
      if (sampleGroundY) {
        const segDist = Math.max(1, Math.hypot(pB.x - pA.x, pB.z - pA.z));
        if (pB.y > pA.y + 2.4 || (pA.y - pB.y) / segDist > 0.58) continue;
      }
      const base = positions.length / 3;

      const pushStation = (p: ChainPt, dx: number, dz: number) => {
        const perpX = -dz;
        const perpZ = dx;
        const lx = p.x - originWorldX;
        const lz = p.z - originWorldZ;
        const bankW = p.halfW + 1.2;
        positions.push(
          lx - perpX * bankW, p.y - 0.65, lz - perpZ * bankW,
          lx - perpX * p.halfW, p.y, lz - perpZ * p.halfW,
          lx + perpX * p.halfW, p.y, lz + perpZ * p.halfW,
          lx + perpX * bankW, p.y - 0.65, lz + perpZ * bankW,
        );
        flows.push(
          dx, dz, p.speed, Math.min(1, p.foam + 0.30),
          dx, dz, p.speed, p.foam + 0.03,
          dx, dz, p.speed, p.foam + 0.03,
          dx, dz, p.speed, Math.min(1, p.foam + 0.30),
        );
      };

      pushStation(pA, dirsX[i], dirsZ[i]);
      pushStation(pB, dirsX[i + 1], dirsZ[i + 1]);

      for (let col = 0; col < 3; col++) {
        const a = base + col;
        const b = base + col + 1;
        const c = base + 4 + col;
        const d = base + 4 + col + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aFlow", new THREE.BufferAttribute(Float32Array.from(flows), 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

/** Build triangulated multi-elevation alpine lake / tarn surfaces at exact `lake.waterY`. */
export function buildLakeBasinGeometry(
  lakes: readonly LakeBasin[],
  originWorldX: number,
  originWorldZ: number,
): BuiltWaterGeometry {
  const positions: number[] = [];
  const flows: number[] = [];
  const indices: number[] = [];
  const segs = 24;

  for (const lake of lakes) {
    const cx = lake.centerX - originWorldX;
    const cz = lake.centerZ - originWorldZ;
    const y = lake.waterY;
    const c = Math.cos(lake.yaw);
    const s = Math.sin(lake.yaw);
    const centerIdx = positions.length / 3;

    positions.push(cx, y, cz);
    flows.push(0.2, 0.1, 0.18, 0.0);

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const px = Math.cos(a) * (lake.radiusX + 1.8);
      const pz = Math.sin(a) * (lake.radiusZ + 1.8);
      const rx = px * c - pz * s;
      const rz = px * s + pz * c;
      positions.push(cx + rx, y - 0.15, cz + rz);
      flows.push(0.2, 0.1, 0.18, 0.28);
    }

    for (let i = 0; i < segs; i++) {
      indices.push(centerIdx, centerIdx + 2 + i, centerIdx + 1 + i);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aFlow", new THREE.BufferAttribute(Float32Array.from(flows), 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

/** Build radial sea-level ocean mesh extending out to `radiusM`. */
export function buildOceanSkirtGeometry(radiusM = 7680): BuiltWaterGeometry {
  const rings = [0, 64, 180, 480, 1200, 2800, 5200, radiusM];
  const segs = 96;
  const positions: number[] = [];
  const flows: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const rad = rings[r];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      positions.push(Math.cos(a) * rad, SEA_LEVEL_M - 0.08, Math.sin(a) * rad);
      flows.push(0.85, 0.52, 0.45, 0.06);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < segs; i++) {
      const a = r * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
  geo.setAttribute("aFlow", new THREE.BufferAttribute(Float32Array.from(flows), 4));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  return {
    geometry: geo,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

export interface RiverWaterEnv {
  timeS: number;
  sunDir: readonly [number, number, number];
  sunTint: readonly [number, number, number];
  skyZenithTint: readonly [number, number, number];
  skyHorizonTint: readonly [number, number, number];
  waterTint: readonly [number, number, number];
  waterAbsorb: readonly [number, number, number];
  getLayer2Tile?: (tx: number, tz: number) => Layer2StandTile | null;
}

export interface EndlessWaterSystem {
  readonly group: THREE.Group;
  readonly riverMesh: THREE.Mesh;
  readonly lakeMesh: THREE.Mesh;
  readonly oceanMesh: THREE.Mesh;
  readonly regionRadiusM: number;
  setAtlasTerrainTexture(tex: THREE.Texture | null): void;
  setSkyViewTexture(tex: THREE.Texture | null): void;
  rebuildIfNeeded(
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    force?: boolean,
  ): boolean;
  update(camWorldX: number, camWorldZ: number, originWorldX: number, originWorldZ: number, env: RiverWaterEnv): void;
  getStats(): { riverSegments: number; lakes: number; oceanVisible: boolean };
  getGpuResourceCounts(): Layer1GpuResourceCounts;
  dispose(): void;
}

/**
 * Create the unified WebGPU water system combining monotonic river ribbons,
 * alpine lake basins, and the infinite sea-level ocean skirt.
 */
export function createEndlessWaterSystem(
  atlas: Layer1TileAtlas,
  regionRadiusM = 2800,
  opts: { vsmShadows?: EndlessVsmShadows } = {},
): EndlessWaterSystem {
  const group = new THREE.Group();
  group.name = "endless-water-system";

  const uTime = uniform(0);
  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uCamWorldXZ = uniform(new THREE.Vector2(0, 0));
  const uSunDir = uniform(new THREE.Vector3(0.4, 0.6, 0.5).normalize());
  const uSunTint = uniform(new THREE.Vector3(1.2, 1.08, 0.9));
  const uSkyZenith = uniform(new THREE.Vector3(0.14, 0.34, 0.68));
  const uSkyHorizon = uniform(new THREE.Vector3(0.55, 0.68, 0.85));
  const uWaterTint = uniform(new THREE.Vector3(0.06, 0.24, 0.26));
  const uWaterAbsorb = uniform(new THREE.Vector3(0.42, 0.18, 0.13));
  const uSkyViewOn = uniform(0);
  const uInvAtlasSpan = uniform(1 / Math.max(1, atlas.worldSpanM));
  const uSkylineGrid = uniform(new THREE.Vector4(-1500, -1500, 1 / 1000, 4)); // originX, originZ, invCellM, gridDim

  // 128-bearing x 16-cell (4x4 grid) skyline horizon lookup table (R=tanTheta, G=distNorm, B=treeShare, A=sunVis)
  const SKYLINE_BEARINGS = 128;
  const SKYLINE_DIM = 4;
  const skylineData = new Uint8Array(SKYLINE_BEARINGS * SKYLINE_DIM * SKYLINE_DIM * 4);
  const skylineTex = new THREE.DataTexture(
    skylineData,
    SKYLINE_BEARINGS,
    SKYLINE_DIM * SKYLINE_DIM,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  skylineTex.minFilter = THREE.LinearFilter;
  skylineTex.magFilter = THREE.LinearFilter;
  skylineTex.wrapS = THREE.RepeatWrapping;
  skylineTex.wrapT = THREE.ClampToEdgeWrapping;
  skylineTex.generateMipmaps = false;
  skylineTex.needsUpdate = true;

  const placeholderTerrain = new THREE.DataTexture(new Float32Array([0, 0.2, 0.1, 0]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  placeholderTerrain.minFilter = THREE.LinearFilter;
  placeholderTerrain.magFilter = THREE.LinearFilter;
  placeholderTerrain.generateMipmaps = false;
  placeholderTerrain.needsUpdate = true;
  let activeTerrainTex: THREE.Texture = atlas.terrainTex ?? placeholderTerrain;
  const terrainTexNodes: THREE.TextureNode[] = [];

  const placeholderSkyView = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderSkyView.minFilter = THREE.LinearFilter;
  placeholderSkyView.magFilter = THREE.LinearFilter;
  placeholderSkyView.wrapS = THREE.RepeatWrapping;
  placeholderSkyView.wrapT = THREE.ClampToEdgeWrapping;
  placeholderSkyView.generateMipmaps = false;
  placeholderSkyView.needsUpdate = true;
  const skyViewTexNodes: THREE.TextureNode[] = [];

  const skylineTotalCells = SKYLINE_DIM * SKYLINE_DIM;
  let skylineSnapOX = 0;
  let skylineSnapOZ = 0;
  let skylineNextCell = skylineTotalCells;
  let skylineGetLayer2Tile: ((tx: number, tz: number) => Layer2StandTile | null) | undefined;

  const evalSkylineCell = (row: number) => {
    const cellM = 1000;
    const gx = row % SKYLINE_DIM;
    const gz = Math.floor(row / SKYLINE_DIM);
    const vx = skylineSnapOX + gx * cellM;
    const vz = skylineSnapOZ + gz * cellM;
    const baseH = atlas.sampleAt(vx, vz, false)?.height ?? sampleMacroField(vx, vz, atlas.config).baseElevationM;

    for (let b = 0; b < SKYLINE_BEARINGS; b++) {
      const ang = (b / SKYLINE_BEARINGS - 0.5) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);

      let maxTan = 0.015;
      let hitDist = 420;
      let hitX = vx + dx * 420;
      let hitZ = vz + dz * 420;
      for (let step = 1; step <= 14; step++) {
        const dist = 32 * step;
        const sx = vx + dx * dist;
        const sz = vz + dz * dist;
        const h = atlas.sampleAt(sx, sz, false)?.height ?? sampleMacroField(sx, sz, atlas.config).baseElevationM;
        const tan = (h - baseH) / dist;
        if (tan > maxTan) {
          maxTan = tan;
          hitDist = dist;
          hitX = sx;
          hitZ = sz;
        }
      }

      let treeShare = 0.35;
      if (skylineGetLayer2Tile) {
        const l2 = skylineGetLayer2Tile(Math.floor(hitX / 512), Math.floor(hitZ / 512));
        if (l2) {
          const ix = Math.max(0, Math.min(l2.res - 1, Math.floor((hitX - l2.x0) / l2.cellM)));
          const iz = Math.max(0, Math.min(l2.res - 1, Math.floor((hitZ - l2.z0) / l2.cellM)));
          treeShare = (l2.farCanopyData[(iz * l2.res + ix) * 4 + 1] ?? 80) / 255;
        }
      }

      const idx = (row * SKYLINE_BEARINGS + b) * 4;
      skylineData[idx] = Math.round(Math.min(1, maxTan / 0.85) * 255);
      skylineData[idx + 1] = Math.round(Math.min(1, hitDist / 480) * 255);
      skylineData[idx + 2] = Math.round(Math.min(1, treeShare) * 255);
      skylineData[idx + 3] = Math.round((0.55 + 0.45 * Math.min(1, Math.max(0, dx * uSunDir.value.x + dz * uSunDir.value.z + 0.4))) * 255);
    }
  };

  const beginSkylineRebuild = (centerX: number, centerZ: number, getLayer2Tile?: (tx: number, tz: number) => Layer2StandTile | null) => {
    const cellM = 1000;
    skylineSnapOX = Math.round(centerX / 500) * 500 - cellM * 1.5;
    skylineSnapOZ = Math.round(centerZ / 500) * 500 - cellM * 1.5;
    uSkylineGrid.value.set(skylineSnapOX, skylineSnapOZ, 1 / cellM, SKYLINE_DIM);
    skylineGetLayer2Tile = getLayer2Tile;
    skylineNextCell = 0;
  };

  const stepSkylineCells = (budgetCells: number) => {
    if (skylineNextCell >= skylineTotalCells) return;
    const endCell = Math.min(skylineTotalCells, skylineNextCell + Math.max(1, budgetCells));
    while (skylineNextCell < endCell) {
      evalSkylineCell(skylineNextCell++);
    }
    if (skylineNextCell >= skylineTotalCells) {
      skylineTex.needsUpdate = true;
    }
  };

  const rebuildSkylineTable = (centerX: number, centerZ: number, getLayer2Tile?: (tx: number, tz: number) => Layer2StandTile | null) => {
    beginSkylineRebuild(centerX, centerZ, getLayer2Tile);
    stepSkylineCells(skylineTotalCells);
  };

  const buildWaterMaterial = (kind: "river" | "lake" | "ocean"): THREE.MeshBasicNodeMaterial => {
    const isRiver = kind === "river";
    const isLake = kind === "lake";
    const isInland = isRiver || isLake;
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: isInland ? -4 : -2,
      polygonOffsetUnits: isInland ? -8 : -4,
    });

    const aFlow = attribute("aFlow", "vec4");
    const wx = add(positionWorld.x, uOrigin.x);
    const wz = add(positionWorld.z, uOrigin.y);
    const flowDir = vec2(aFlow.x, aFlow.y);
    const flowSpeed = aFlow.z;
    const foamAttr = aFlow.w;

    const dist = length(sub(vec2(wx, wz), uCamWorldXZ));
    const altGlintBoost = smoothstep(float(80), float(220), dist);
    const rippleFade = exp(mul(dist, float(isRiver ? -0.0028 : isLake ? -0.0018 : -0.00075)));

    const advect = mul(flowDir, mul(flowSpeed, uTime));
    const wcA = sub(vec2(mul(wx, float(0.42)), mul(wz, float(0.42))), mul(advect, float(1.3)));
    const wcB = add(vec2(mul(wx, float(1.05)), mul(wz, float(1.05))), mul(advect, float(0.85)));

    // Subtle multi-scale capillary + swell ripples (eliminates wide chevron stripes)
    const p1Base = add(mul(wcA.x, float(0.927)), mul(wcA.y, float(0.375)));
    const p2 = add(mul(wcA.x, float(-0.629)), mul(wcA.y, float(0.777)));
    const p3Base = sub(mul(wcB.x, float(0.454)), mul(wcB.y, float(0.891)));
    const p4 = add(mul(wcB.x, float(0.809)), mul(wcB.y, float(0.588)));
    const p1 = add(p1Base, mul(sin(mul(p2, float(0.73))), float(0.85)));
    const p3 = add(p3Base, mul(cos(mul(p4, float(0.68))), float(0.80)));

    const swellPhaseA = add(mul(wx, float(0.055)), add(mul(wz, float(0.032)), mul(uTime, float(-0.85))));
    const swellPhaseB = add(mul(wx, float(-0.028)), add(mul(wz, float(0.062)), mul(uTime, float(-0.62))));
    const swellRx = isRiver ? float(0) : mul(add(mul(cos(swellPhaseA), float(0.024)), mul(sin(swellPhaseB), float(0.016))), rippleFade);
    const swellRz = isRiver ? float(0) : mul(add(mul(sin(swellPhaseA), float(0.020)), mul(cos(swellPhaseB), float(0.016))), rippleFade);

    const rx = add(
      mul(
        add(
          add(mul(cos(p1), float(0.016)), mul(sin(mul(p2, float(1.37))), float(0.012))),
          add(mul(cos(mul(p3, float(1.93))), float(0.009)), mul(sin(mul(p4, float(2.71))), float(0.006))),
        ),
        rippleFade,
      ),
      swellRx,
    );
    const rz = add(
      mul(
        add(
          add(mul(sin(p1), float(0.015)), mul(cos(mul(p2, float(1.41))), float(0.012))),
          add(mul(sin(mul(p3, float(2.07))), float(0.008)), mul(cos(mul(p4, float(2.59))), float(0.006))),
        ),
        rippleFade,
      ),
      swellRz,
    );
    const nrm = normalize(vec3(rx, float(1), rz));

    const viewDir = normalize(sub(cameraPosition, positionWorld));
    const nDotV = clamp(dot(nrm, viewDir), float(0), float(1));
    const fresnel = isLake
      ? add(float(0.14), mul(float(0.86), pow(sub(float(1), nDotV), float(4.0))))
      : isRiver
        ? add(add(float(0.06), mul(float(0.18), altGlintBoost)), mul(float(0.80), pow(sub(float(1), nDotV), float(4.2))))
        : add(float(0.04), mul(float(0.76), pow(sub(float(1), nDotV), float(4.5))));

    // Custom sky reflection & Hillaire SkyViewLUT dome + Beer-Lambert water absorption
    const zenithRefl = max(mul(uSkyZenith, float(isLake ? 0.85 : 0.68)), vec3(0.08, 0.28, 0.56));
    const horizRefl = mix(vec3(0.14, 0.34, 0.58), mul(uSkyHorizon, float(0.62)), float(0.45));
    const fallbackRefl = mix(horizRefl, zenithRefl, clamp(nDotV, float(0), float(1)));

    const reflVec = sub(mul(nrm, mul(float(2), dot(nrm, viewDir))), viewDir);
    const reflSkyDir = normalize(vec3(reflVec.x, max(reflVec.y, float(0.02)), reflVec.z));
    const skyReflNode = texture(placeholderSkyView, vec2(0.5, 0.5));
    skyViewTexNodes.push(skyReflNode);
    const lutReflRaw = clamp(sampleSkyViewLutTsl(skyReflNode, reflSkyDir), vec3(0.04), vec3(isLake ? 0.88 : 1.25));
    const domeCol = mix(fallbackRefl, mix(fallbackRefl, lutReflRaw, float(isLake ? 0.65 : 0.52)), uSkyViewOn);

    // 128-bearing multi-elevation skyline reflection (bilinear over 4x4 region cells, zero extra passes)
    const bearingU = add(mul(atan(reflVec.z, reflVec.x), float(0.15915494)), float(0.5));
    const gSky = clamp(mul(sub(vec2(wx, wz), uSkylineGrid.xy), uSkylineGrid.z), vec2(0, 0), vec2(2.999, 2.999));
    const gFloor = floor(gSky);
    const gFrac = fract(gSky);
    const row00 = add(mul(gFloor.y, float(4)), gFloor.x);
    const row10 = add(row00, float(1));
    const row01 = add(row00, float(4));
    const row11 = add(row01, float(1));
    const rim00 = texture(skylineTex, vec2(bearingU, div(add(row00, float(0.5)), float(16)))).level(float(0));
    const rim10 = texture(skylineTex, vec2(bearingU, div(add(row10, float(0.5)), float(16)))).level(float(0));
    const rim01 = texture(skylineTex, vec2(bearingU, div(add(row01, float(0.5)), float(16)))).level(float(0));
    const rim11 = texture(skylineTex, vec2(bearingU, div(add(row11, float(0.5)), float(16)))).level(float(0));
    const rimData = mix(mix(rim00, rim10, gFrac.x), mix(rim01, rim11, gFrac.x), gFrac.y);
    const ridgeTan = mul(rimData.r, float(0.85));
    const reflTan = div(max(float(0), reflVec.y), max(length(vec2(reflVec.x, reflVec.z)), float(0.001)));
    const ridgeMask = smoothstep(add(ridgeTan, float(0.05)), sub(ridgeTan, float(0.04)), reflTan);
    const ridgeForestCol = vec3(0.032, 0.068, 0.034);
    const ridgeRockCol = vec3(0.18, 0.16, 0.14);
    const ridgeBody = mix(ridgeRockCol, ridgeForestCol, rimData.b);
    const ridgeLit = mul(ridgeBody, add(float(0.38), mul(float(0.62), rimData.a)));
    const reflCol = mix(domeCol, mix(ridgeLit, domeCol, mul(rimData.g, float(0.36))), mul(ridgeMask, float(0.82)));

    // Shallow riverbed depth, cellular solar caustics, shore/surf foam & Beer-Lambert optical clarity
    const tNode = texture(activeTerrainTex, vec2(mul(wx, uInvAtlasSpan), mul(wz, uInvAtlasSpan)));
    terrainTexNodes.push(tNode);
    const bedY = tNode.level(float(0)).r;
    const rawRiverDepth = sub(positionWorld.y, bedY);
    const riverDepthM = clamp(rawRiverDepth, float(0.02), float(8.0));
    const rawSeaDepth = clamp(sub(float(SEA_LEVEL_M - 0.04), bedY), float(0.0), float(38.0));
    const farOceanOpaque = smoothstep(float(1350), float(2450), dist);
    const seaDepthM = mix(rawSeaDepth, max(rawSeaDepth, float(20.0)), farOceanOpaque);
    const depthM = isInland ? riverDepthM : seaDepthM;

    const shallowMask = smoothstep(float(2.2), float(0.10), depthM);
    const shoreFoamBand = smoothstep(float(0.38), float(0.04), depthM);

    const halfVec = normalize(add(uSunDir, viewDir));
    const nDotH = max(float(0), dot(nrm, halfVec));
    const safeSun = clamp(uSunTint, vec3(0.3, 0.3, 0.3), vec3(1.55, 1.25, 0.98));
    const broadSheen = mul(safeSun, mul(pow(nDotH, float(isLake ? 72 : 56)), float(isLake ? 0.36 : 0.28)));
    const tightGlint = mul(safeSun, mul(pow(nDotH, float(isRiver ? 220 : isLake ? 320 : 380)), float(isRiver ? 1.65 : isLake ? 1.95 : 1.30)));
    const glint = mul(add(broadSheen, tightGlint), add(float(isInland ? 0.45 : 0.25), mul(float(0.55), max(rippleFade, altGlintBoost))));

    const foamOct1 = sin(add(mul(p1, float(1.18)), mul(sin(mul(p2, float(0.87))), float(1.6))));
    const foamOct2 = cos(add(mul(p3, float(1.64)), mul(cos(mul(p4, float(0.93))), float(1.5))));
    const foamNoise = add(float(0.5), mul(float(0.5), add(mul(foamOct1, mul(foamOct2, float(0.68))), mul(foamOct2, float(0.32)))));
    const riffleStreak = smoothstep(float(0.56), float(0.90), foamNoise);
    const speedFoamBoost = clamp(mul(flowSpeed, float(0.06)), float(0.0), float(0.09));
    const riverFoam = clamp(
      mul(mul(max(add(foamAttr, speedFoamBoost), mul(shoreFoamBand, float(0.52))), rippleFade), riffleStreak),
      float(0),
      float(0.76),
    );
    const swashSurf = mul(smoothstep(float(0.55), float(0.04), seaDepthM), add(float(0.55), mul(float(0.45), foamNoise)));
    const breakerWavePhase = sin(add(sub(mul(seaDepthM, float(5.2)), mul(uTime, float(2.4))), mul(foamNoise, float(3.1))));
    const breakerBand = mul(
      mul(smoothstep(float(2.1), float(0.35), seaDepthM), smoothstep(float(0.15), float(0.90), breakerWavePhase)),
      add(float(0.35), mul(float(0.65), foamNoise)),
    );
    const coastalSurf = clamp(mul(max(swashSurf, breakerBand), sub(float(1), farOceanOpaque)), float(0), float(0.92));

    const causticWave = abs(sin(add(mul(p2, float(2.1)), sin(mul(p4, float(1.9))))));
    const caustics = mul(mul(safeSun, float(0.18)), mul(pow(causticWave, float(3.0)), mul(shallowMask, rippleFade)));

    const vsmWater = opts.vsmShadows
      ? opts.vsmShadows.sampleVsmAt(add(positionWorld, vec3(float(0), float(0.05), float(0))), float(0.0022))
      : vec2(float(1), float(0));
    const waterSunVis = mix(float(1), vsmWater.x, vsmWater.y);

    // Real Beer-Lambert per-channel exponential depth absorption over flow-refracted cobble/sand riverbed
    const refrX = add(wx, mul(rx, mul(riverDepthM, float(0.9))));
    const refrZ = add(wz, mul(rz, mul(riverDepthM, float(0.9))));
    const cobbleFade = sub(float(1.0), smoothstep(float(65), float(140), dist));
    const cobA = sin(add(mul(refrX, float(3.4)), mul(cos(mul(refrZ, float(2.9))), float(1.4))));
    const cobB = cos(add(mul(refrZ, float(4.3)), mul(sin(mul(refrX, float(3.7))), float(1.3))));
    const cobTone = add(float(0.82), mul(mul(add(mul(cobA, float(0.5)), mul(cobB, float(0.5))), float(0.34)), cobbleFade));
    const cobbleBed = mul(vec3(0.24, 0.21, 0.16), cobTone);
    const swashSandBed = vec3(0.28, 0.25, 0.18);
    const litRiverBed = mul(cobbleBed, add(float(0.36), mul(mul(float(0.64), max(float(0.24), uSunDir.y)), waterSunVis)));
    const litSeaBed = mul(swashSandBed, add(float(0.42), mul(mul(float(0.58), max(float(0.24), uSunDir.y)), waterSunVis)));

    const riverCleanTint = mix(uWaterTint, vec3(0.015, 0.22, 0.33), float(0.78));
    const riverEffAbsorb = max(mul(uWaterAbsorb, float(2.0)), vec3(1.85, 0.78, 0.42));
    const beerTransmit = exp(mul(mul(riverDepthM, float(-2.1)), riverEffAbsorb));
    const riverOpticalBody = mix(
      mul(riverCleanTint, add(float(0.46), mul(mul(float(0.54), max(float(0.28), uSunDir.y)), waterSunVis))),
      add(litRiverBed, mul(caustics, waterSunVis)),
      clamp(beerTransmit, vec3(0), vec3(1)),
    );

    // Deep emerald-indigo Beer-Lambert alpine lakes / valley ponds (never flat matte grey cutouts)
    const lakeDeepTint = vec3(0.004, 0.052, 0.118);
    const lakeBeer = exp(mul(riverDepthM, vec3(-1.35, -0.58, -0.34)));
    const lakeOpticalBody = mix(
      mul(lakeDeepTint, add(float(0.55), mul(mul(float(0.45), max(float(0.26), uSunDir.y)), waterSunVis))),
      add(litRiverBed, mul(caustics, mul(waterSunVis, float(0.65)))),
      clamp(lakeBeer, vec3(0), vec3(1)),
    );

    // 3-zone coastal ocean bathymetry: wet sand (0..0.9m) -> turquoise littoral shelf (0.8..9.5m) -> deep offshore navy (10+m)
    const shelfTurquoise = mix(vec3(0.035, 0.36, 0.44), uWaterTint, float(0.24));
    const offshoreNavy = vec3(0.010, 0.095, 0.22);
    const shelfBlend = smoothstep(float(0.20), float(1.15), seaDepthM);
    const deepBlend = smoothstep(float(1.8), float(11.5), seaDepthM);
    const seaAbsorbTint = mix(mix(litSeaBed, add(shelfTurquoise, mul(caustics, float(0.5))), shelfBlend), offshoreNavy, deepBlend);
    const oceanOpticalBody = mul(seaAbsorbTint, add(float(0.46), mul(mul(float(0.54), max(float(0.26), uSunDir.y)), waterSunVis)));

    const waterBody = isLake ? lakeOpticalBody : isRiver ? riverOpticalBody : oceanOpticalBody;
    const reflBoost = isLake ? mix(float(0.45), float(0.82), waterSunVis) : mix(float(0.55), float(0.96), waterSunVis);
    let surf = mix(waterBody, mul(reflCol, reflBoost), fresnel);
    surf = add(surf, mul(glint, waterSunVis));
    const foamColor = mix(vec3(0.72, 0.78, 0.85), vec3(0.94, 0.97, 1.0), waterSunVis);
    surf = mix(surf, foamColor, isRiver ? riverFoam : isLake ? mul(shoreFoamBand, float(0.22)) : coastalSurf);

    const viewDirOut = normalize(sub(positionWorld, cameraPosition));
    const skyHazeDir = normalize(vec3(viewDirOut.x, max(viewDirOut.y, float(0.018)), viewDirOut.z));
    const skyHazeNode = texture(placeholderSkyView, vec2(0.5, 0.5));
    skyViewTexNodes.push(skyHazeNode);
    const lutHazeCol = clamp(sampleSkyViewLutTsl(skyHazeNode, skyHazeDir), vec3(0.02), vec3(1.6));
    const hazeCol = mix(horizRefl, lutHazeCol, uSkyViewOn);

    const farHaze = clamp(sub(float(1), exp(mul(dist, float(-0.00014)))), float(0), float(0.86));
    const nearMistRamp = mul(smoothstep(float(24), float(110), dist), sub(float(1), smoothstep(float(280), float(460), dist)));
    const mistClearCam = smoothstep(float(14), float(28), dist);
    const riverMist = mul(
      float(isRiver ? 0.16 : isLake ? 0.12 : 0.10),
      mul(mul(max(nearMistRamp, smoothstep(float(110), float(520), dist)), mistClearCam), exp(mul(max(float(0), positionWorld.y), float(-0.015)))),
    );
    surf = mix(surf, hazeCol, clamp(max(farHaze, riverMist), float(0), float(0.88)));

    mat.colorNode = surf;
    const riverOpacity = mul(
      smoothstep(float(0.005), float(0.10), rawRiverDepth),
      clamp(add(float(0.18), add(mul(float(0.78), smoothstep(float(0.05), float(1.35), riverDepthM)), mul(float(0.28), altGlintBoost))), float(0.18), float(0.97)),
    );
    const lakeOpacity = mul(
      smoothstep(float(0.01), float(0.18), rawRiverDepth),
      clamp(add(float(0.45), mul(float(0.53), smoothstep(float(0.04), float(0.95), riverDepthM))), float(0.45), float(0.98)),
    );
    const oceanOpacity = mix(
      clamp(smoothstep(float(-0.06), float(0.32), sub(float(SEA_LEVEL_M - 0.02), bedY)), float(0), float(0.98)),
      float(0.98),
      farOceanOpaque,
    );
    mat.opacityNode = isLake ? lakeOpacity : isRiver ? riverOpacity : oceanOpacity;
    if (!isInland) {
      mat.positionNode = vec3(
        add(positionLocal.x, sub(uCamWorldXZ.x, uOrigin.x)),
        positionLocal.y,
        add(positionLocal.z, sub(uCamWorldXZ.y, uOrigin.y)),
      );
    }
    return mat;
  };

  const riverMat = buildWaterMaterial("river");
  const lakeMat = buildWaterMaterial("lake");
  const oceanMat = buildWaterMaterial("ocean");

  const initRiver = buildRiverRibbonGeometry([], 0, 0);
  const initLake = buildLakeBasinGeometry([], 0, 0);
  const oceanBuilt = buildOceanSkirtGeometry(7680);

  const riverMesh = new THREE.Mesh(initRiver.geometry, riverMat);
  riverMesh.name = "endless-rivers";
  riverMesh.frustumCulled = false;

  const lakeMesh = new THREE.Mesh(initLake.geometry, lakeMat);
  lakeMesh.name = "endless-lakes";
  lakeMesh.frustumCulled = false;

  const oceanMesh = new THREE.Mesh(oceanBuilt.geometry, oceanMat);
  oceanMesh.name = "endless-ocean";
  oceanMesh.frustumCulled = false;

  group.add(riverMesh, lakeMesh, oceanMesh);

  let lastBuildOriginX = 0;
  let lastBuildOriginZ = 0;
  let lastCenterX = Infinity;
  let lastCenterZ = Infinity;
  let lastRiverSegCount = 0;
  let lastLakeCount = 0;
  let disposed = false;

  const rebuildIfNeeded = (
    camWorldX: number,
    camWorldZ: number,
    originWorldX: number,
    originWorldZ: number,
    force = false,
  ): boolean => {
    if (disposed) return false;
    const movedSinceBuild = Math.hypot(camWorldX - lastCenterX, camWorldZ - lastCenterZ);
    const originChanged = originWorldX !== lastBuildOriginX || originWorldZ !== lastBuildOriginZ;
    if (!force && !originChanged && movedSinceBuild < 480) {
      return false;
    }

    lastCenterX = camWorldX;
    lastCenterZ = camWorldZ;
    lastBuildOriginX = originWorldX;
    lastBuildOriginZ = originWorldZ;

    const hydro = queryHydrologyForBounds(
      camWorldX - regionRadiusM,
      camWorldZ - regionRadiusM,
      camWorldX + regionRadiusM,
      camWorldZ + regionRadiusM,
      atlas.config,
      atlas.getBasinCache(),
      200,
    );

    const groundAt = (wx: number, wz: number): number =>
      atlas.sampleAt(wx, wz, false)?.height ?? sampleMacroField(wx, wz, atlas.config).baseElevationM;

    const candidateSegs = hydro.segments.filter((seg) => {
      const mx = (seg.x0 + seg.x1) * 0.5;
      const mz = (seg.z0 + seg.z1) * 0.5;
      const g0 = groundAt(seg.x0, seg.z0);
      const g1 = groundAt(seg.x1, seg.z1);
      const gm = groundAt(mx, mz);
      if (g0 <= SEA_LEVEL_M - 0.25 && g1 <= SEA_LEVEL_M - 0.25 && gm <= SEA_LEVEL_M - 0.25) return false;
      const segLen = Math.hypot(seg.x1 - seg.x0, seg.z1 - seg.z0);
      if (seg.order <= 1 && Math.abs(g1 - g0) / Math.max(1, segLen) > 0.34) return false;
      if (seg.order <= 2 && seg.areaKm2 < 0.72) {
        const macroMid = sampleMacroField(mx, mz, atlas.config);
        const aridity = Math.max(0, Math.min(1, 1 - macroMid.precipitation * 0.72 + Math.max(0, macroMid.tempC - 18) * 0.025));
        if (macroMid.precipitation < 0.28 || aridity > 0.82) return false;
      }
      return true;
    });
    const endpointCounts = new Map<string, number>();
    const ptKey = (x: number, z: number): string => `${Math.round(x * 2)},${Math.round(z * 2)}`;
    for (const seg of candidateSegs) {
      const k0 = ptKey(seg.x0, seg.z0);
      const k1 = ptKey(seg.x1, seg.z1);
      endpointCounts.set(k0, (endpointCounts.get(k0) ?? 0) + 1);
      endpointCounts.set(k1, (endpointCounts.get(k1) ?? 0) + 1);
    }
    const groundedSegs = candidateSegs.filter((seg) => {
      if (seg.order > 1) return true;
      const c0 = endpointCounts.get(ptKey(seg.x0, seg.z0)) ?? 0;
      const c1 = endpointCounts.get(ptKey(seg.x1, seg.z1)) ?? 0;
      return c0 > 1 || c1 > 1;
    });
    const groundedLakes: LakeBasin[] = [];
    for (const lake of hydro.lakes) {
      const centerBed = groundAt(lake.centerX, lake.centerZ);
      const c = Math.cos(lake.yaw);
      const s = Math.sin(lake.yaw);
      const rimSamples: number[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const px = Math.cos(a) * Math.max(8, lake.radiusX + 18);
        const pz = Math.sin(a) * Math.max(8, lake.radiusZ + 18);
        const rx = lake.centerX + (px * c - pz * s);
        const rz = lake.centerZ + (px * s + pz * c);
        rimSamples.push(groundAt(rx, rz));
      }
      rimSamples.sort((a, b) => a - b);
      // Tolerate 1-2 river inlet/outlet trench notches by gating on the 3rd-lowest rim elevation
      const rimRef = rimSamples[2];
      if (rimRef < centerBed + 0.35) continue;
      const clampedY = Math.min(lake.waterY, rimRef - 0.05);
      if (clampedY < centerBed + 0.30) continue;
      groundedLakes.push({ ...lake, waterY: clampedY });
    }

    const nextRiver = buildRiverRibbonGeometry(groundedSegs, originWorldX, originWorldZ, groundAt);
    riverMesh.geometry.dispose();
    riverMesh.geometry = nextRiver.geometry;
    riverMesh.visible = groundedSegs.length > 0;
    lastRiverSegCount = groundedSegs.length;

    const nextLake = buildLakeBasinGeometry(groundedLakes, originWorldX, originWorldZ);
    lakeMesh.geometry.dispose();
    lakeMesh.geometry = nextLake.geometry;
    lakeMesh.visible = groundedLakes.length > 0;
    lastLakeCount = groundedLakes.length;
    if (force) {
      rebuildSkylineTable(camWorldX, camWorldZ, skylineGetLayer2Tile);
    } else {
      beginSkylineRebuild(camWorldX, camWorldZ, skylineGetLayer2Tile);
    }
    return true;
  };

  return {
    group,
    riverMesh,
    lakeMesh,
    oceanMesh,
    regionRadiusM,
    setAtlasTerrainTexture(tex) {
      if (disposed) return;
      const next = tex ?? placeholderTerrain;
      activeTerrainTex = next;
      for (const n of terrainTexNodes) n.value = next;
    },
    setSkyViewTexture(tex) {
      if (disposed) return;
      const next = tex ?? placeholderSkyView;
      for (const n of skyViewTexNodes) n.value = next;
      uSkyViewOn.value = tex ? 1 : 0;
    },
    rebuildIfNeeded,
    update(camWorldX, camWorldZ, originWorldX, originWorldZ, env) {
      if (disposed) return;
      uTime.value = env.timeS;
      uOrigin.value.set(originWorldX, originWorldZ);
      uCamWorldXZ.value.set(camWorldX, camWorldZ);
      uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
      uSunTint.value.set(env.sunTint[0], env.sunTint[1], env.sunTint[2]);
      uSkyZenith.value.set(env.skyZenithTint[0], env.skyZenithTint[1], env.skyZenithTint[2]);
      uSkyHorizon.value.set(env.skyHorizonTint[0], env.skyHorizonTint[1], env.skyHorizonTint[2]);
      uWaterTint.value.set(env.waterTint[0], env.waterTint[1], env.waterTint[2]);
      uWaterAbsorb.value.set(
        Math.max(0.08, env.waterAbsorb[0]),
        Math.max(0.06, env.waterAbsorb[1]),
        Math.max(0.04, env.waterAbsorb[2]),
      );

      if (rebuildIfNeeded(camWorldX, camWorldZ, originWorldX, originWorldZ, false) && env.getLayer2Tile) {
        beginSkylineRebuild(camWorldX, camWorldZ, env.getLayer2Tile);
      }
      stepSkylineCells(3);
    },
    getStats() {
      return { riverSegments: lastRiverSegCount, lakes: lastLakeCount, oceanVisible: oceanMesh.visible };
    },
    getGpuResourceCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      return { buffers: 6, textures: 3 };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      placeholderSkyView.dispose();
      placeholderTerrain.dispose();
      skylineTex.dispose();
      riverMesh.geometry.dispose();
      lakeMesh.geometry.dispose();
      oceanMesh.geometry.dispose();
      riverMat.dispose();
      lakeMat.dispose();
      oceanMat.dispose();
    },
  };
}
