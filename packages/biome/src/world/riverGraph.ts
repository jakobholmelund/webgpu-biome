// Layer 0: Voronoi basin-scoped graph-first monotonic Strahler hydrology skeleton.
// Every basin (4,096 m Voronoi cell) is solved purely from (bx, bz, config) so overlapping
// tiles share identical river segments, water elevations, and lake basins with zero seams.

import { type MacroWorldConfig, SEA_LEVEL_M, sampleMacroField } from "./macro.ts";
import { clamp01, fbm2, hash2Vec, hash2f, smoothstep } from "./noise.ts";
import { LruTileCache, tileKey } from "./scheduler.ts";

export const BASIN_CELL_M = 4096;

export interface RiverSegment {
  id: string;
  basinKey: string;
  x0: number;
  z0: number;
  y0: number;
  x1: number;
  z1: number;
  y1: number;
  widthM: number;
  depthM: number;
  order: number;
  areaKm2: number;
  slope: number;
  isRapid: boolean;
  flowDirX: number;
  flowDirZ: number;
}

export interface LakeBasin {
  id: string;
  basinKey: string;
  centerX: number;
  centerZ: number;
  radiusX: number;
  radiusZ: number;
  waterY: number;
  yaw: number;
}

export interface BasinHydrology {
  bx: number;
  bz: number;
  key: string;
  centerX: number;
  centerZ: number;
  segments: RiverSegment[];
  lakes: LakeBasin[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface HydrologySample {
  distToRiverM: number;
  riverWaterY: number;
  channelWidthM: number;
  channelDepthM: number;
  order: number;
  slope: number;
  isRapid: boolean;
  flowDirX: number;
  flowDirZ: number;
  inLake: boolean;
  distToLakeEdgeM: number;
  lakeWaterY: number;
}

interface BasinSeed {
  bx: number;
  bz: number;
  cx: number;
  cz: number;
}

function getBasinSeed(bx: number, bz: number, seed: number): BasinSeed {
  const jitter = 0.72;
  const halfPad = 0.5 * (1 - jitter);
  const [jx, jz] = hash2Vec(bx, bz, seed + 1777);
  return {
    bx,
    bz,
    cx: (bx + halfPad + jx * jitter) * BASIN_CELL_M,
    cz: (bz + halfPad + jz * jitter) * BASIN_CELL_M,
  };
}

function ownerBasinAt(x: number, z: number, seed: number): BasinSeed {
  const bx0 = Math.floor(x / BASIN_CELL_M);
  const bz0 = Math.floor(z / BASIN_CELL_M);
  let best: BasinSeed | null = null;
  let bestD2 = Infinity;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const s = getBasinSeed(bx0 + dx, bz0 + dz, seed);
      const ddx = s.cx - x;
      const ddz = s.cz - z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
  }
  return best!;
}

interface GraphNode {
  id: number;
  x: number;
  z: number;
  baseElev: number;
  hardness: number;
  glacial: number;
  precip: number;
  parent: number;
  children: number[];
  order: number;
  areaKm2: number;
  y: number;
}

/**
 * Deterministically solve the connected Strahler river tree and glacial/sink lakes
 * inside the Voronoi basin `(bx, bz)`.
 */
export function solveBasinHydrology(bx: number, bz: number, config: MacroWorldConfig): BasinHydrology {
  const seed = (config.seed | 0) || 1337;
  const key = tileKey(bx, bz);
  const basin = getBasinSeed(bx, bz, seed);

  // Sample a jittered ~290 m watershed node grid over [-0.75..0.75]*BASIN_CELL_M and keep strict Voronoi owners.
  const spanM = BASIN_CELL_M * 0.76;
  const stepM = 290;
  const steps = Math.floor((spanM * 2) / stepM);
  const nodes: GraphNode[] = [];

  for (let j = 0; j <= steps; j++) {
    for (let i = 0; i <= steps; i++) {
      const gx = bx * 64 + i;
      const gz = bz * 64 + j;
      const [jx, jz] = hash2Vec(gx, gz, seed + 1901);
      const x = basin.cx - spanM + (i + 0.15 + jx * 0.7) * stepM;
      const z = basin.cz - spanM + (j + 0.15 + jz * 0.7) * stepM;
      const owner = ownerBasinAt(x, z, seed);
      if (owner.bx !== bx || owner.bz !== bz) continue;

      const macro = sampleMacroField(x, z, config);
      if (macro.baseElevationM < -4.0) continue; // deep sea shelf
      nodes.push({
        id: nodes.length,
        x,
        z,
        baseElev: macro.baseElevationM,
        hardness: macro.rockHardness,
        glacial: macro.glacialFactor,
        precip: macro.precipitation,
        parent: -1,
        children: [],
        order: 1,
        areaKm2: 0.084,
        y: macro.baseElevationM,
      });
    }
  }

  if (nodes.length < 6) {
    return {
      bx,
      bz,
      key,
      centerX: basin.cx,
      centerZ: basin.cz,
      segments: [],
      lakes: [],
      minX: basin.cx - spanM,
      maxX: basin.cx + spanM,
      minZ: basin.cz - spanM,
      maxZ: basin.cz + spanM,
    };
  }

  // Pick basin outlet: lowest elevation node (preferring coastal outlet near sea level if present).
  let outletIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const score = n.baseElev <= 1.2 ? n.baseElev - 10 : n.baseElev;
    if (score < bestScore) {
      bestScore = score;
      outletIdx = i;
    }
  }

  // Build Prim-style upstream dendritic tree rooted at outletIdx.
  const inTree = new Uint8Array(nodes.length);
  const bestCost = new Float64Array(nodes.length).fill(Infinity);
  const bestParent = new Int32Array(nodes.length).fill(-1);
  inTree[outletIdx] = 1;
  nodes[outletIdx].y = nodes[outletIdx].baseElev <= 0.4 ? SEA_LEVEL_M : Math.max(0.5, nodes[outletIdx].baseElev * 0.84);

  const maxLinkDist = 720;
  const maxLinkDistSq = maxLinkDist * maxLinkDist;

  const edgeCost = (u: GraphNode, v: GraphNode, d: number): number => {
    // Prefer upstream v higher than downstream u, softer rock, and moderate elevation.
    const uphillGain = v.baseElev - u.baseElev;
    const uphillPenalty = uphillGain < 0 ? Math.abs(uphillGain) * 3.8 : 0;
    const softBonus = 1 + 0.55 * (u.hardness + v.hardness) * 0.5;
    return d * softBonus + uphillPenalty * 22 + Math.max(0, v.baseElev) * 0.45;
  };

  for (let v = 0; v < nodes.length; v++) {
    if (v === outletIdx) continue;
    const d2 = (nodes[v].x - nodes[outletIdx].x) ** 2 + (nodes[v].z - nodes[outletIdx].z) ** 2;
    if (d2 <= maxLinkDistSq * 2.2) {
      bestCost[v] = edgeCost(nodes[outletIdx], nodes[v], Math.sqrt(d2));
      bestParent[v] = outletIdx;
    }
  }

  for (let iter = 1; iter < nodes.length; iter++) {
    let pick = -1;
    let pickCost = Infinity;
    for (let v = 0; v < nodes.length; v++) {
      if (inTree[v] === 0 && bestCost[v] < pickCost) {
        pickCost = bestCost[v];
        pick = v;
      }
    }
    if (pick < 0) {
      // Connect any remaining isolated node to its nearest in-tree neighbor.
      let fallbackV = -1;
      let fallbackU = -1;
      let fallbackD2 = Infinity;
      for (let v = 0; v < nodes.length; v++) {
        if (inTree[v] === 1) continue;
        for (let u = 0; u < nodes.length; u++) {
          if (inTree[u] === 0) continue;
          const d2 = (nodes[v].x - nodes[u].x) ** 2 + (nodes[v].z - nodes[u].z) ** 2;
          if (d2 < fallbackD2) {
            fallbackD2 = d2;
            fallbackV = v;
            fallbackU = u;
          }
        }
      }
      if (fallbackV < 0 || fallbackU < 0) break;
      pick = fallbackV;
      bestParent[pick] = fallbackU;
    }

    const pIdx = bestParent[pick];
    inTree[pick] = 1;
    nodes[pick].parent = pIdx;
    nodes[pIdx].children.push(pick);

    for (let v = 0; v < nodes.length; v++) {
      if (inTree[v] === 1) continue;
      const ddx = nodes[v].x - nodes[pick].x;
      const ddz = nodes[v].z - nodes[pick].z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 > maxLinkDistSq) continue;
      const c = edgeCost(nodes[pick], nodes[v], Math.sqrt(d2));
      if (c < bestCost[v]) {
        bestCost[v] = c;
        bestParent[v] = pick;
      }
    }
  }

  // Topological order from outlet outward (BFS) for post-order Strahler & pre-order monotonic Y.
  const bfsOrder: number[] = [outletIdx];
  for (let head = 0; head < bfsOrder.length; head++) {
    const u = bfsOrder[head];
    for (const ch of nodes[u].children) bfsOrder.push(ch);
  }

  // Bottom-up Strahler order & drainage area.
  for (let idx = bfsOrder.length - 1; idx >= 0; idx--) {
    const u = nodes[bfsOrder[idx]];
    if (u.children.length === 0) {
      u.order = 1;
      u.areaKm2 = 0.084;
    } else {
      let maxOrd = 0;
      let maxCount = 0;
      let area = 0.084;
      for (const chId of u.children) {
        const ch = nodes[chId];
        area += ch.areaKm2;
        if (ch.order > maxOrd) {
          maxOrd = ch.order;
          maxCount = 1;
        } else if (ch.order === maxOrd) {
          maxCount++;
        }
      }
      u.order = Math.min(5, maxCount >= 2 ? maxOrd + 1 : maxOrd);
      u.areaKm2 = area;
    }
  }

  // Top-down strict monotonic elevation enforcement (`y_child > y_parent` guaranteed).
  for (let idx = 1; idx < bfsOrder.length; idx++) {
    const ch = nodes[bfsOrder[idx]];
    const par = nodes[ch.parent];
    const d = Math.max(1, Math.hypot(ch.x - par.x, ch.z - par.z));
    const minSlope = 0.0022 + 0.006 / Math.max(1, ch.order);
    const maxSlope = 0.095;
    const minY = par.y + minSlope * d;
    const maxY = par.y + maxSlope * d;
    const desiredY = Math.max(par.y + minSlope * d, ch.baseElev * 0.88);
    ch.y = Math.min(maxY, Math.max(minY, desiredY));
  }

  // Deterministic world-space lateral meander displacement on non-outlet interior nodes so grid chains curve naturally.
  for (let idx = 1; idx < bfsOrder.length; idx++) {
    const ch = nodes[bfsOrder[idx]];
    const par = nodes[ch.parent];
    const dx = par.x - ch.x;
    const dz = par.z - ch.z;
    const d = Math.max(1, Math.hypot(dx, dz));
    const perpX = -dz / d;
    const perpZ = dx / d;
    const localSlope = (ch.y - par.y) / d;
    const coastPin = smoothstep(1.5, 16.0, ch.baseElev) * smoothstep(0.5, 8.0, par.baseElev);
    const slopeFactor = 1 - smoothstep(0.025, 0.09, localSlope);
    const warpM = fbm2(ch.x * 0.0022, ch.z * 0.0022, seed + 2237, 2) * 58 * coastPin * (0.25 + 0.75 * slopeFactor);
    ch.x += perpX * warpM;
    ch.z += perpZ * warpM;
  }

  // Subdivide significant streams into meandering RiverSegments.
  const segments: RiverSegment[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const trackBounds = (x: number, z: number, pad: number) => {
    if (x - pad < minX) minX = x - pad;
    if (x + pad > maxX) maxX = x + pad;
    if (z - pad < minZ) minZ = z - pad;
    if (z + pad > maxZ) maxZ = z + pad;
  };

  for (let idx = 1; idx < bfsOrder.length; idx++) {
    const ch = nodes[bfsOrder[idx]];
    if (ch.order < 2 && ch.areaKm2 < 0.36) continue;
    const par = nodes[ch.parent];
    const edgeLen = Math.hypot(par.x - ch.x, par.z - ch.z);
    if (edgeLen < 1) continue;

    const overallSlope = (ch.y - par.y) / edgeLen;
    const widthM = Math.min(38, Math.max(2.2, 1.6 + Math.pow(ch.areaKm2, 0.48) * 3.5));
    const depthM = Math.min(4.8, Math.max(0.55, 0.45 + Math.pow(ch.areaKm2, 0.32) * 0.85));
    const subCount = Math.max(3, Math.min(7, Math.round(edgeLen / 84)));

    // Lower-slope floodplains meander more; steep bedrock canyons run straighter.
    const flatMeander = 1 - smoothstep(0.024, 0.088, overallSlope);
    const meanderAmp = (20 + Math.min(34, widthM * 1.15)) * (0.28 + 0.72 * flatMeander);
    const dirX = (par.x - ch.x) / edgeLen;
    const dirZ = (par.z - ch.z) / edgeLen;
    const perpX = -dirZ;
    const perpZ = dirX;
    const phase = hash2f(ch.id, par.id, seed + 2203) * Math.PI * 2;
    const sign = hash2f(par.id, ch.id, seed + 2207) < 0.5 ? -1 : 1;

    let prevX = ch.x;
    let prevZ = ch.z;
    let prevY = ch.y;

    for (let s = 1; s <= subCount; s++) {
      const t = s / subCount;
      const env = Math.sin(t * Math.PI);
      const wave =
        sign *
        (0.74 * Math.sin(t * Math.PI * 2.0 + phase) + 0.36 * Math.sin(t * Math.PI * 3.5 - phase * 1.37)) *
        env *
        meanderAmp;
      const nx = s === subCount ? par.x : ch.x + (par.x - ch.x) * t + perpX * wave;
      const nz = s === subCount ? par.z : ch.z + (par.z - ch.z) * t + perpZ * wave;
      const ny = s === subCount ? par.y : ch.y + (par.y - ch.y) * t;
      const segLen = Math.max(1e-3, Math.hypot(nx - prevX, nz - prevZ));
      const slope = (prevY - ny) / segLen;

      segments.push({
        id: `${key}:${ch.id}:${s}`,
        basinKey: key,
        x0: prevX,
        z0: prevZ,
        y0: prevY,
        x1: nx,
        z1: nz,
        y1: ny,
        widthM,
        depthM,
        order: ch.order,
        areaKm2: ch.areaKm2,
        slope,
        isRapid: slope > 0.032,
        flowDirX: (nx - prevX) / segLen,
        flowDirZ: (nz - prevZ) / segLen,
      });
      trackBounds(prevX, prevZ, widthM * 2);
      trackBounds(nx, nz, widthM * 2);
      prevX = nx;
      prevZ = nz;
      prevY = ny;
    }
  }

  // Glacial tarns & humid lowland/valley ponds distributed evenly across the basin.
  const lakes: LakeBasin[] = [];
  const lakeCandidates: { node: GraphNode; isHumidPond: boolean; rank: number }[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const parSlope =
      n.parent >= 0 ? (n.y - nodes[n.parent].y) / Math.max(1, Math.hypot(n.x - nodes[n.parent].x, n.z - nodes[n.parent].z)) : Infinity;
    const isHumidPond = n.precip > 0.43 && n.baseElev > 10 && n.baseElev < 110 && n.parent >= 0 && parSlope < 0.045;
    if ((n.glacial > 0.44 || isHumidPond) && n.baseElev > 10 && n.order <= 2 && hash2f(n.id, bx * 31 + bz, seed + 2503) < 0.22) {
      lakeCandidates.push({ node: n, isHumidPond, rank: hash2f(n.id * 19 + 7, bx * 37 + bz, seed + 2511) });
    }
  }
  lakeCandidates.sort((a, b) => a.rank - b.rank);
  for (const { node: n, isHumidPond } of lakeCandidates) {
    if (lakes.length >= 4) break;
    let tooClose = false;
    for (const existing of lakes) {
      if (Math.hypot(n.x - existing.centerX, n.z - existing.centerZ) < 650) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    const rx = isHumidPond ? 36 + 56 * hash2f(n.id + 3, bz, seed + 2521) : 44 + 68 * hash2f(n.id + 3, bz, seed + 2521);
    const rz = isHumidPond ? 28 + 46 * hash2f(bx, n.id + 7, seed + 2539) : 34 + 54 * hash2f(bx, n.id + 7, seed + 2539);
    const yaw = hash2f(n.id, n.id + 11, seed + 2551) * Math.PI;
    lakes.push({
      id: `${key}:lake:${lakes.length}`,
      basinKey: key,
      centerX: n.x,
      centerZ: n.z,
      radiusX: rx,
      radiusZ: rz,
      waterY: Math.max(n.y + 0.35, n.baseElev - 1.5),
      yaw,
    });
    trackBounds(n.x, n.z, Math.max(rx, rz) + 24);
  }

  if (!Number.isFinite(minX)) {
    minX = basin.cx - spanM;
    maxX = basin.cx + spanM;
    minZ = basin.cz - spanM;
    maxZ = basin.cz + spanM;
  }

  return {
    bx,
    bz,
    key,
    centerX: basin.cx,
    centerZ: basin.cz,
    segments,
    lakes,
    minX,
    maxX,
    minZ,
    maxZ,
  };
}

export interface BoundsHydrology {
  segments: RiverSegment[];
  lakes: LakeBasin[];
}

/** Gather all deterministic river segments and lakes overlapping a world bounding box (with margin). */
export function queryHydrologyForBounds(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  config: MacroWorldConfig,
  cache?: LruTileCache<BasinHydrology>,
  marginM = 400,
): BoundsHydrology {
  const minBx = Math.floor((x0 - marginM) / BASIN_CELL_M) - 1;
  const maxBx = Math.floor((x1 + marginM) / BASIN_CELL_M) + 1;
  const minBz = Math.floor((z0 - marginM) / BASIN_CELL_M) - 1;
  const maxBz = Math.floor((z1 + marginM) / BASIN_CELL_M) + 1;

  const segments: RiverSegment[] = [];
  const lakes: LakeBasin[] = [];
  const rx0 = x0 - marginM;
  const rx1 = x1 + marginM;
  const rz0 = z0 - marginM;
  const rz1 = z1 + marginM;

  for (let bz = minBz; bz <= maxBz; bz++) {
    for (let bx = minBx; bx <= maxBx; bx++) {
      const k = tileKey(bx, bz);
      const basin = cache ? cache.getOrCreate(k, () => solveBasinHydrology(bx, bz, config)) : solveBasinHydrology(bx, bz, config);
      if (basin.maxX < rx0 || basin.minX > rx1 || basin.maxZ < rz0 || basin.minZ > rz1) continue;

      for (const seg of basin.segments) {
        const sMinX = Math.min(seg.x0, seg.x1) - seg.widthM * 2;
        const sMaxX = Math.max(seg.x0, seg.x1) + seg.widthM * 2;
        const sMinZ = Math.min(seg.z0, seg.z1) - seg.widthM * 2;
        const sMaxZ = Math.max(seg.z0, seg.z1) + seg.widthM * 2;
        if (sMaxX >= rx0 && sMinX <= rx1 && sMaxZ >= rz0 && sMinZ <= rz1) {
          segments.push(seg);
        }
      }
      for (const lake of basin.lakes) {
        const r = Math.max(lake.radiusX, lake.radiusZ) + 20;
        if (lake.centerX + r >= rx0 && lake.centerX - r <= rx1 && lake.centerZ + r >= rz0 && lake.centerZ - r <= rz1) {
          lakes.push(lake);
        }
      }
    }
  }

  return { segments, lakes };
}

/** Query exact nearest river segment and lake basin state at `(x, z)` from a pre-fetched `BoundsHydrology`. */
export function sampleHydrologyAt(x: number, z: number, hydro: BoundsHydrology): HydrologySample {
  let bestDist = Infinity;
  let bestWaterY = -9999;
  let bestWidth = 0;
  let bestDepth = 0;
  let bestOrder = 0;
  let bestSlope = 0;
  let bestRapid = false;
  let bestFlowX = 1;
  let bestFlowZ = 0;

  for (const seg of hydro.segments) {
    const dx = seg.x1 - seg.x0;
    const dz = seg.z1 - seg.z0;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 1e-6 ? clamp01(((x - seg.x0) * dx + (z - seg.z0) * dz) / len2) : 0;
    const px = seg.x0 + dx * t;
    const pz = seg.z0 + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDist) {
      bestDist = d;
      bestWaterY = seg.y0 + (seg.y1 - seg.y0) * t;
      bestWidth = seg.widthM;
      bestDepth = seg.depthM;
      bestOrder = seg.order;
      bestSlope = seg.slope;
      bestRapid = seg.isRapid;
      bestFlowX = seg.flowDirX;
      bestFlowZ = seg.flowDirZ;
    }
  }

  let inLake = false;
  let distToLakeEdgeM = Infinity;
  let lakeWaterY = -9999;
  for (const lake of hydro.lakes) {
    const rx = x - lake.centerX;
    const rz = z - lake.centerZ;
    const c = Math.cos(-lake.yaw);
    const s = Math.sin(-lake.yaw);
    const lx = (rx * c - rz * s) / Math.max(1, lake.radiusX);
    const lz = (rx * s + rz * c) / Math.max(1, lake.radiusZ);
    const normR = Math.hypot(lx, lz);
    const edgeDist = (normR - 1) * Math.min(lake.radiusX, lake.radiusZ);
    if (edgeDist < distToLakeEdgeM) {
      distToLakeEdgeM = edgeDist;
      lakeWaterY = lake.waterY;
      if (normR <= 1) inLake = true;
    }
  }

  return {
    distToRiverM: bestDist,
    riverWaterY: bestWaterY,
    channelWidthM: bestWidth,
    channelDepthM: bestDepth,
    order: bestOrder,
    slope: bestSlope,
    isRapid: bestRapid,
    flowDirX: bestFlowX,
    flowDirZ: bestFlowZ,
    inLake,
    distToLakeEdgeM,
    lakeWaterY,
  };
}
