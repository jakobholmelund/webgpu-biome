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

  const SUBDIV = 4;
  for (const chain of chains) {
    const rawPts: ChainPt[] = [];
    const first = chain[0];
    rawPts.push({
      x: first.x0,
      z: first.z0,
      y: Math.max(first.y0, first.y1) + 0.22,
      halfW: Math.max(1.4, first.widthM * 0.56),
      speed: Math.min(4.8, 0.85 + Math.sqrt(Math.max(0, first.slope)) * 12),
      foam: first.isRapid ? 0.85 : Math.min(0.45, Math.max(0, first.slope - 0.01) * 18),
    });
    for (const s of chain) {
      const prevY = rawPts[rawPts.length - 1].y;
      rawPts.push({
        x: s.x1,
        z: s.z1,
        y: Math.min(prevY, Math.min(s.y0, s.y1) + 0.22),
        halfW: Math.max(1.4, s.widthM * 0.56),
        speed: Math.min(4.8, 0.85 + Math.sqrt(Math.max(0, s.slope)) * 12),
        foam: s.isRapid ? 0.85 : Math.min(0.45, Math.max(0, s.slope - 0.01) * 18),
      });
    }

    const pts: ChainPt[] = [];
    for (let i = 0; i < rawPts.length - 1; i++) {
      const p0 = rawPts[Math.max(0, i - 1)];
      const p1 = rawPts[i];
      const p2 = rawPts[i + 1];
      const p3 = rawPts[Math.min(rawPts.length - 1, i + 2)];
      for (let subI = 0; subI < SUBDIV; subI++) {
        const t = subI / SUBDIV;
        const wx = cr(p0.x, p1.x, p2.x, p3.x, t);
        const wz = cr(p0.z, p1.z, p2.z, p3.z, t);
        const yLin = p1.y * (1 - t) + p2.y * t;
        const gLimit = sampleGroundY ? sampleGroundY(wx, wz) + 0.14 : yLin;
        const prevY = pts.length > 0 ? pts[pts.length - 1].y : yLin;
        pts.push({
          x: wx,
          z: wz,
          y: Math.min(prevY, yLin, gLimit),
          halfW: p1.halfW * (1 - t) + p2.halfW * t,
          speed: p1.speed * (1 - t) + p2.speed * t,
          foam: p1.foam * (1 - t) + p2.foam * t,
        });
      }
    }
    const lastRaw = rawPts[rawPts.length - 1];
    const lastG = sampleGroundY ? sampleGroundY(lastRaw.x, lastRaw.z) + 0.14 : lastRaw.y;
    const prevLastY = pts.length > 0 ? pts[pts.length - 1].y : lastRaw.y;
    pts.push({ ...lastRaw, y: Math.min(prevLastY, lastRaw.y, lastG) });

    // Compute smooth centerline tangents across every station so ribbon corners never twist or pinch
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

    for (let i = 0; i < pts.length - 1; i++) {
      const pA = pts[i];
      const pB = pts[i + 1];
      const base = positions.length / 3;

      const pushStation = (p: ChainPt, dx: number, dz: number) => {
        const perpX = -dz;
        const perpZ = dx;
        const lx = p.x - originWorldX;
        const lz = p.z - originWorldZ;
        const bankW = p.halfW + 1.4;
        positions.push(
          lx - perpX * bankW, p.y - 0.85, lz - perpZ * bankW,
          lx - perpX * p.halfW, p.y, lz - perpZ * p.halfW,
          lx + perpX * p.halfW, p.y, lz + perpZ * p.halfW,
          lx + perpX * bankW, p.y - 0.85, lz + perpZ * bankW,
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
  const rings = [0, 96, 360, 1200, 3200, radiusM];
  const segs = 48;
  const positions: number[] = [];
  const flows: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const rad = rings[r];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      positions.push(Math.cos(a) * rad, SEA_LEVEL_M - 0.14, Math.sin(a) * rad);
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

  const rebuildSkylineTable = (centerX: number, centerZ: number, getLayer2Tile?: (tx: number, tz: number) => Layer2StandTile | null) => {
    const cellM = 1000;
    const snapOX = Math.round(centerX / 500) * 500 - cellM * 1.5;
    const snapOZ = Math.round(centerZ / 500) * 500 - cellM * 1.5;
    uSkylineGrid.value.set(snapOX, snapOZ, 1 / cellM, SKYLINE_DIM);

    const sampleH = (wx: number, wz: number) =>
      atlas.sampleAt(wx, wz, false)?.height ?? sampleMacroField(wx, wz, atlas.config).baseElevationM;

    for (let gz = 0; gz < SKYLINE_DIM; gz++) {
      const vz = snapOZ + gz * cellM;
      for (let gx = 0; gx < SKYLINE_DIM; gx++) {
        const vx = snapOX + gx * cellM;
        const row = gz * SKYLINE_DIM + gx;
        const baseH = sampleH(vx, vz);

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
            const h = sampleH(sx, sz);
            const tan = (h - baseH) / dist;
            if (tan > maxTan) {
              maxTan = tan;
              hitDist = dist;
              hitX = sx;
              hitZ = sz;
            }
          }

          let treeShare = 0.35;
          if (getLayer2Tile) {
            const l2 = getLayer2Tile(Math.floor(hitX / 512), Math.floor(hitZ / 512));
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
      }
    }
    skylineTex.needsUpdate = true;
  };

  const buildWaterMaterial = (isRiver: boolean): THREE.MeshBasicNodeMaterial => {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });

    const aFlow = attribute("aFlow", "vec4");
    const wx = add(positionWorld.x, uOrigin.x);
    const wz = add(positionWorld.z, uOrigin.y);
    const flowDir = vec2(aFlow.x, aFlow.y);
    const flowSpeed = aFlow.z;
    const foamAttr = aFlow.w;

    const dist = length(sub(vec2(wx, wz), uCamWorldXZ));
    const rippleFade = exp(mul(dist, float(-0.0055)));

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

    const rx = mul(
      add(
        add(mul(cos(p1), float(0.016)), mul(sin(mul(p2, float(1.37))), float(0.012))),
        add(mul(cos(mul(p3, float(1.93))), float(0.009)), mul(sin(mul(p4, float(2.71))), float(0.006))),
      ),
      rippleFade,
    );
    const rz = mul(
      add(
        add(mul(sin(p1), float(0.015)), mul(cos(mul(p2, float(1.41))), float(0.012))),
        add(mul(sin(mul(p3, float(2.07))), float(0.008)), mul(cos(mul(p4, float(2.59))), float(0.006))),
      ),
      rippleFade,
    );
    const nrm = normalize(vec3(rx, float(1), rz));

    const viewDir = normalize(sub(cameraPosition, positionWorld));
    const nDotV = clamp(dot(nrm, viewDir), float(0), float(1));
    const fresnel = add(float(0.04), mul(float(0.76), pow(sub(float(1), nDotV), float(4.5))));

    // Custom sky reflection & Hillaire SkyViewLUT dome + Beer-Lambert water absorption
    const zenithRefl = max(mul(uSkyZenith, float(0.62)), vec3(0.09, 0.25, 0.50));
    const horizRefl = mix(vec3(0.16, 0.34, 0.54), mul(uSkyHorizon, float(0.56)), float(0.45));
    const fallbackRefl = mix(horizRefl, zenithRefl, clamp(nDotV, float(0), float(1)));

    const reflVec = sub(mul(nrm, mul(float(2), dot(nrm, viewDir))), viewDir);
    const reflSkyDir = normalize(vec3(reflVec.x, max(reflVec.y, float(0.02)), reflVec.z));
    const skyReflNode = texture(placeholderSkyView, vec2(0.5, 0.5));
    skyViewTexNodes.push(skyReflNode);
    const lutReflRaw = clamp(sampleSkyViewLutTsl(skyReflNode, reflSkyDir), vec3(0.05), vec3(1.15));
    const domeCol = mix(fallbackRefl, mix(fallbackRefl, lutReflRaw, float(0.45)), uSkyViewOn);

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

    // Shallow riverbed depth, cellular solar caustics, shore meniscus foam & Beer-Lambert optical clarity
    const tNode = texture(activeTerrainTex, vec2(mul(wx, uInvAtlasSpan), mul(wz, uInvAtlasSpan)));
    terrainTexNodes.push(tNode);
    const bedY = tNode.level(float(0)).r;
    const depthM = clamp(sub(positionWorld.y, bedY), float(0.06), float(8.0));
    const shallowMask = smoothstep(float(2.2), float(0.12), depthM);
    const shoreFoamBand = smoothstep(float(0.42), float(0.08), depthM);

    const halfVec = normalize(add(uSunDir, viewDir));
    const nDotH = max(float(0), dot(nrm, halfVec));
    const safeSun = clamp(uSunTint, vec3(0.3, 0.3, 0.3), vec3(1.4, 1.15, 0.9));
    const broadSheen = mul(safeSun, mul(pow(nDotH, float(56)), float(0.24)));
    const tightGlint = mul(safeSun, mul(pow(nDotH, float(isRiver ? 280 : 360)), float(1.15)));
    const glint = mul(add(broadSheen, tightGlint), add(float(0.25), mul(float(0.75), rippleFade)));

    const foamOct1 = sin(mul(p1, float(1.18)));
    const foamOct2 = cos(mul(p3, float(1.64)));
    const foamNoise = add(float(0.5), mul(float(0.5), add(mul(foamOct1, float(0.58)), mul(foamOct2, float(0.42)))));
    const rapidFoam = clamp(
      mul(mul(max(foamAttr, mul(shoreFoamBand, float(0.52))), rippleFade), smoothstep(float(0.30), float(0.84), foamNoise)),
      float(0),
      float(0.88),
    );
    const causticWave = abs(sin(add(mul(p2, float(2.1)), sin(mul(p4, float(1.9))))));
    const caustics = mul(mul(safeSun, float(0.18)), mul(pow(causticWave, float(3.0)), mul(shallowMask, rippleFade)));

    const vsmWater = opts.vsmShadows
      ? opts.vsmShadows.sampleVsmAt(add(positionWorld, vec3(float(0), float(0.05), float(0))), float(0.0022))
      : vec2(float(1), float(0));
    const waterSunVis = mix(float(1), vsmWater.x, vsmWater.y);

    // Real Beer-Lambert per-channel exponential depth absorption over refracted shallow cobble/sand riverbed
    const oceanDeepAbsorb = vec3(0.012, 0.145, 0.295);
    const riverCleanTint = mix(uWaterTint, vec3(0.018, 0.245, 0.395), float(0.72));
    const effAbsorb = max(mul(uWaterAbsorb, float(2.2)), vec3(1.45, 0.72, 0.38));
    const beerTransmit = exp(mul(mul(depthM, float(-2.8)), effAbsorb));
    const shallowSand = vec3(0.30, 0.26, 0.19);
    const litBed = mul(shallowSand, add(float(0.36), mul(mul(float(0.64), max(float(0.24), uSunDir.y)), waterSunVis)));
    const riverOpticalBody = mix(
      mul(riverCleanTint, add(float(0.46), mul(mul(float(0.54), max(float(0.26), uSunDir.y)), waterSunVis))),
      add(litBed, mul(caustics, waterSunVis)),
      clamp(beerTransmit, vec3(0), vec3(1)),
    );
    const oceanDepthFactor = clamp(sub(float(1), exp(mul(depthM, float(-1.25)))), float(0), float(1));
    const waterBody = isRiver
      ? riverOpticalBody
      : mul(
          mix(litBed, mix(oceanDeepAbsorb, uWaterTint, float(0.26)), oceanDepthFactor),
          add(float(0.46), mul(mul(float(0.54), max(float(0.26), uSunDir.y)), waterSunVis)),
        );
    let surf = mix(waterBody, mul(reflCol, mix(float(0.58), float(1), waterSunVis)), fresnel);
    surf = add(surf, mul(glint, waterSunVis));
    surf = mix(surf, vec3(0.84, 0.90, 0.96), rapidFoam);

    const viewDirOut = normalize(sub(positionWorld, cameraPosition));
    const skyHazeDir = normalize(vec3(viewDirOut.x, max(viewDirOut.y, float(0.018)), viewDirOut.z));
    const skyHazeNode = texture(placeholderSkyView, vec2(0.5, 0.5));
    skyViewTexNodes.push(skyHazeNode);
    const lutHazeCol = clamp(sampleSkyViewLutTsl(skyHazeNode, skyHazeDir), vec3(0.02), vec3(1.6));
    const hazeCol = mix(horizRefl, lutHazeCol, uSkyViewOn);

    const farHaze = clamp(sub(float(1), exp(mul(dist, float(-0.00018)))), float(0), float(0.88));
    const riverMist = mul(
      float(isRiver ? 0.16 : 0.12),
      mul(smoothstep(float(80), float(480), dist), exp(mul(max(float(0), positionWorld.y), float(-0.015)))),
    );
    surf = mix(surf, hazeCol, clamp(max(farHaze, riverMist), float(0), float(0.90)));

    mat.colorNode = surf;
    mat.opacityNode = isRiver
      ? clamp(add(float(0.56), mul(float(0.41), smoothstep(float(0.04), float(0.28), depthM))), float(0.56), float(0.97))
      : float(0.97);
    if (!isRiver) {
      mat.positionNode = vec3(
        add(positionLocal.x, sub(uCamWorldXZ.x, uOrigin.x)),
        positionLocal.y,
        add(positionLocal.z, sub(uCamWorldXZ.y, uOrigin.y)),
      );
    }
    return mat;
  };

  const riverMat = buildWaterMaterial(true);
  const lakeMat = buildWaterMaterial(true);
  const oceanMat = buildWaterMaterial(false);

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
      if (seg.y0 <= SEA_LEVEL_M - 0.5 || seg.y1 <= SEA_LEVEL_M - 0.5) return false;
      const g0 = groundAt(seg.x0, seg.z0);
      const g1 = groundAt(seg.x1, seg.z1);
      const gm = groundAt((seg.x0 + seg.x1) * 0.5, (seg.z0 + seg.z1) * 0.5);
      const segMidY = (seg.y0 + seg.y1) * 0.5;
      if (seg.y0 > g0 + 0.65 || seg.y1 > g1 + 0.65 || segMidY > gm + 0.85) return false;
      const segLen = Math.hypot(seg.x1 - seg.x0, seg.z1 - seg.z0);
      if (seg.order <= 1 && Math.abs(seg.y1 - seg.y0) / Math.max(1, segLen) > 0.22) return false;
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
    const groundedLakes = hydro.lakes.filter((lake) => {
      if (lake.waterY > groundAt(lake.centerX, lake.centerZ) + 1.2) return false;
      const rimX = Math.max(8, lake.radiusX * 1.15);
      const rimZ = Math.max(8, lake.radiusZ * 1.15);
      let rimHigh = 0;
      if (groundAt(lake.centerX + rimX, lake.centerZ) >= lake.waterY - 0.6) rimHigh++;
      if (groundAt(lake.centerX - rimX, lake.centerZ) >= lake.waterY - 0.6) rimHigh++;
      if (groundAt(lake.centerX, lake.centerZ + rimZ) >= lake.waterY - 0.6) rimHigh++;
      if (groundAt(lake.centerX, lake.centerZ - rimZ) >= lake.waterY - 0.6) rimHigh++;
      return rimHigh >= 3;
    });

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
    rebuildSkylineTable(camWorldX, camWorldZ);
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
        rebuildSkylineTable(camWorldX, camWorldZ, env.getLayer2Tile);
      }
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
