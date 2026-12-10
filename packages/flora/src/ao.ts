// CPU-baked ray-cast vertex ambient occlusion & bent sky normals (`aFloraAo`) for `webgpu-flora`.
// Uses a 20x20x20 (32 KB L1-cached) area-conserving plane-slab voxel extinction grid +
// Beer-Lambert raymarching with zero per-call heap pressure in ray loops (`< 1.5 ms` / mesh).

import { type FloraQualityTier } from "./presets.ts";
import { type FloraArchetype } from "./species.ts";

export interface BakeFloraVertexAoParams {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  parts: ArrayLike<number>;
  indices: ArrayLike<number>;
  yAspect: number;
  xAspect: number;
  archetype: FloraArchetype;
  form: number;
  tier: 0 | 1;
  quality: FloraQualityTier;
}

const GRID_N = 20;
const GRID_CELLS = GRID_N * GRID_N * GRID_N;
const STEPS = 8;

const voxelExt = new Float32Array(GRID_CELLS);
let hitCid = new Int32Array(512);
let hitW = new Float32Array(512);

const RAY_DIRS: Record<FloraQualityTier, Float32Array> = {
  low: buildStratifiedDirs(16),
  medium: buildStratifiedDirs(24),
  high: buildStratifiedDirs(36),
  hero: buildStratifiedDirs(64),
};

function buildStratifiedDirs(count: number): Float32Array {
  const dirs = new Float32Array(count * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * golden;
    dirs[i * 3] = Math.cos(phi) * r;
    dirs[i * 3 + 1] = y;
    dirs[i * 3 + 2] = Math.sin(phi) * r;
  }
  return dirs;
}

function classifyTriOpacity(archetype: FloraArchetype, form: number, pKind: number): number {
  if (archetype === "fungi" || archetype === "deadwood" || archetype === "bracket") return 0.90;
  if (archetype === "cushion") {
    if (pKind < 0.5 || pKind > 2.5) return 0.90; // woody stems & berries
    if (form === 0) return 0.38; // fine ericoid foliage shoots
    return 0.54;
  }
  if (archetype === "rosette") {
    if (pKind < 0.5 || (pKind > 1.5 && pKind < 2.5)) return 0.90; // croziers/rachises/culms
    if (form === 6 && pKind > 2.5 && pKind < 3.5) return 0.38; // silky cotton plumes
    return 0.54;
  }
  if (archetype === "forb") {
    if (pKind > 0.5 && pKind < 1.5) return 0.90; // stalks/calyces
    if (pKind > 2.5) return 0.88; // bells & berries
    return 0.54;
  }
  // epiphyte
  if (pKind < 0.5) return 0.90; // clinging stems & holdfasts
  return form >= 1 ? 0.38 : 0.56; // porous beard lichen vs solid ivy leaves
}

/**
 * Bake `(skyAo, bentX, bentY, bentZ)` per vertex into a tight `Float32Array(vCount * 4)`.
 * Uses fast analytic height AO on Tier-1 LODs and Beer-Lambert 20³ voxel extinction raymarching on Tier-0.
 */
export function bakeFloraVertexAo(params: BakeFloraVertexAoParams): Float32Array {
  const { positions, normals, parts, indices, yAspect, xAspect, archetype, form, tier, quality } = params;
  const vCount = Math.floor(positions.length / 3);
  const out = new Float32Array(vCount * 4);
  if (vCount === 0) return out;

  const isDeadwood = archetype === "deadwood" && xAspect > 1.01;
  const sxMetric = isDeadwood ? xAspect : 1;
  const syMetric = isDeadwood ? 1 : yAspect;

  if (tier === 1) {
    for (let v = 0; v < vCount; v++) {
      const yNorm = Math.max(0, Math.min(1, positions[v * 3 + 1]));
      const ao = Math.max(0.45, Math.min(1, 0.62 + 0.38 * yNorm));
      const nx = normals[v * 3];
      const ny = normals[v * 3 + 1];
      const nz = normals[v * 3 + 2];
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const o = v * 4;
      out[o] = ao;
      out[o + 1] = nx / nLen;
      out[o + 2] = ny / nLen;
      out[o + 3] = nz / nLen;
    }
    return out;
  }

  // Convert vertex coordinates to isotropic metric aspect space for physically accurate ray angles & distances.
  const vxM = new Float32Array(vCount);
  const vyM = new Float32Array(vCount);
  const vzM = new Float32Array(vCount);
  const vPart = new Uint8Array(vCount);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let v = 0; v < vCount; v++) {
    const x = positions[v * 3] * sxMetric;
    const y = positions[v * 3 + 1] * syMetric;
    const z = positions[v * 3 + 2];
    vxM[v] = x;
    vyM[v] = y;
    vzM[v] = z;
    vPart[v] = Math.max(0, Math.min(255, Math.round(parts[v * 2])));
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const spanZ = Math.max(1e-3, maxZ - minZ);
  const boundR = Math.hypot(spanX, spanY, spanZ) * 0.5;

  const padX = spanX * 0.02 + 1e-4;
  const padY = spanY * 0.02 + 1e-4;
  const padZ = spanZ * 0.02 + 1e-4;
  minX -= padX; minY -= padY; minZ -= padZ;
  maxX += padX; maxY += padY; maxZ += padZ;

  const cellSizeX = (maxX - minX) / GRID_N;
  const cellSizeY = (maxY - minY) / GRID_N;
  const cellSizeZ = (maxZ - minZ) / GRID_N;
  const invCellX = 1 / cellSizeX;
  const invCellY = 1 / cellSizeY;
  const invCellZ = 1 / cellSizeZ;
  const areaYZ = cellSizeY * cellSizeZ;
  const areaXZ = cellSizeX * cellSizeZ;
  const areaXY = cellSizeX * cellSizeY;

  voxelExt.fill(0);

  const rawTriCount = Math.floor(indices.length / 3);
  const triA = new Int32Array(rawTriCount);
  const triB = new Int32Array(rawTriCount);
  const triC = new Int32Array(rawTriCount);
  let validTris = 0;

  // Area-conserving plane-slab voxel extinction splatting (`O(T)`).
  for (let t = 0; t < rawTriCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    if (i0 === i1 || i1 === i2 || i0 === i2) continue;
    const ax = vxM[i0], ay = vyM[i0], az = vzM[i0];
    const bx = vxM[i1], by = vyM[i1], bz = vzM[i1];
    const cx = vxM[i2], cy = vyM[i2], cz = vzM[i2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const crx = e1y * e2z - e1z * e2y;
    const cry = e1z * e2x - e1x * e2z;
    const crz = e1x * e2y - e1y * e2x;
    const twiceArea = Math.hypot(crx, cry, crz);
    if (twiceArea < 1e-8) continue;

    const k = validTris++;
    triA[k] = i0; triB[k] = i1; triC[k] = i2;

    const inv2A = 1 / twiceArea;
    const fnx = crx * inv2A;
    const fny = cry * inv2A;
    const fnz = crz * inv2A;
    const afx = Math.abs(fnx);
    const afy = Math.abs(fny);
    const afz = Math.abs(fnz);

    const triArea = 0.5 * twiceArea;
    const alpha = classifyTriOpacity(archetype, form, vPart[i0]);
    const voxArea = Math.max(1e-6, afx * areaYZ + afy * areaXZ + afz * areaXY);
    const totOpt = (triArea * alpha) / voxArea;
    const halfSlab = 0.68 * (afx * cellSizeX + afy * cellSizeY + afz * cellSizeZ) + 1e-5;
    const invHalfSlab = 1 / halfSlab;

    const tMinX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    const tMaxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    const tMinY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    const tMaxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    const tMinZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    const tMaxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);

    const x0 = Math.max(0, Math.min(GRID_N - 1, Math.floor((tMinX - minX) * invCellX)));
    const x1 = Math.max(0, Math.min(GRID_N - 1, Math.floor((tMaxX - minX) * invCellX)));
    const y0 = Math.max(0, Math.min(GRID_N - 1, Math.floor((tMinY - minY) * invCellY)));
    const y1 = Math.max(0, Math.min(GRID_N - 1, Math.floor((tMaxY - minY) * invCellY)));
    const z0 = Math.max(0, Math.min(GRID_N - 1, Math.floor((tMinZ - minZ) * invCellZ)));
    const z1 = Math.max(0, Math.min(GRID_N - 1, Math.floor((tMaxZ - minZ) * invCellZ)));

    const maxCand = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
    if (maxCand > hitCid.length) {
      hitCid = new Int32Array(maxCand * 2);
      hitW = new Float32Array(maxCand * 2);
    }

    let hitCount = 0;
    let wSum = 0;
    for (let iz = z0; iz <= z1; iz++) {
      const czp = minZ + (iz + 0.5) * cellSizeZ - az;
      const zOff = iz * GRID_N * GRID_N;
      for (let iy = y0; iy <= y1; iy++) {
        const cyp = minY + (iy + 0.5) * cellSizeY - ay;
        const yOff = zOff + iy * GRID_N;
        const partial = fny * cyp + fnz * czp;
        for (let ix = x0; ix <= x1; ix++) {
          const cxp = minX + (ix + 0.5) * cellSizeX - ax;
          const pDist = Math.abs(fnx * cxp + partial);
          if (pDist <= halfSlab) {
            const w = 1 - pDist * invHalfSlab;
            hitCid[hitCount] = yOff + ix;
            hitW[hitCount] = w;
            hitCount++;
            wSum += w;
          }
        }
      }
    }

    if (hitCount > 0 && wSum > 1e-6) {
      const scale = totOpt / wSum;
      for (let m = 0; m < hitCount; m++) {
        voxelExt[hitCid[m]] += hitW[m] * scale;
      }
    } else {
      const mx = Math.max(0, Math.min(GRID_N - 1, Math.floor(((ax + bx + cx) / 3 - minX) * invCellX)));
      const my = Math.max(0, Math.min(GRID_N - 1, Math.floor(((ay + by + cy) / 3 - minY) * invCellY)));
      const mz = Math.max(0, Math.min(GRID_N - 1, Math.floor(((az + bz + cz) / 3 - minZ) * invCellZ)));
      voxelExt[(mz * GRID_N + my) * GRID_N + mx] += totOpt;
    }
  }

  for (let c = 0; c < GRID_CELLS; c++) {
    if (voxelExt[c] > 2.4) voxelExt[c] = 2.4;
  }

  const dirs = RAY_DIRS[quality];
  const nRays = Math.floor(dirs.length / 3);
  const cellDiag = Math.hypot(cellSizeX, cellSizeY, cellSizeZ);
  const rAo = Math.max(cellDiag * 2.2, 0.46 * boundR);
  const invRAo = 1 / rAo;
  const tStart = cellDiag * 0.72;
  const dt = Math.max(1e-4, (rAo - tStart) / STEPS);
  const stepScale = (dt / Math.max(1e-4, cellDiag * 0.58)) * 0.82;
  const originEps = cellDiag * 0.42;

  const hasGround = archetype !== "bracket" && archetype !== "epiphyte";
  const hasTrunk = archetype === "bracket" || (archetype === "epiphyte" && form === 0);
  const hasBough = archetype === "epiphyte" && form >= 1;
  const trunkZ = -0.028;
  const boughY = 0.43 * syMetric;

  const rawAo = new Float32Array(vCount);
  const rawBx = new Float32Array(vCount);
  const rawBy = new Float32Array(vCount);
  const rawBz = new Float32Array(vCount);

  for (let v = 0; v < vCount; v++) {
    const px = vxM[v];
    const py = vyM[v];
    const pz = vzM[v];

    const rnx = normals[v * 3] / sxMetric;
    const rny = normals[v * 3 + 1] / syMetric;
    const rnz = normals[v * 3 + 2];
    const rnLen = Math.hypot(rnx, rny, rnz) || 1;
    const nx = rnx / rnLen;
    const ny = rny / rnLen;
    const nz = rnz / rnLen;

    const ox = px + nx * originEps;
    const oy = py + ny * originEps;
    const oz = pz + nz * originEps;

    let sumW = 0;
    let sumT = 0;
    let sumBx = nx * 0.15;
    let sumBy = ny * 0.15;
    let sumBz = nz * 0.15;

    const vAng = (v * 2.39996323) % 6.2831853;
    const cA = Math.cos(vAng);
    const sA = Math.sin(vAng);

    for (let r = 0; r < nRays; r++) {
      const rx = dirs[r * 3];
      const dy = dirs[r * 3 + 1];
      const rz = dirs[r * 3 + 2];
      const dx = rx * cA - rz * sA;
      const dz = rx * sA + rz * cA;
      const cosTheta = dx * nx + dy * ny + dz * nz;
      if (cosTheta <= 0.04) continue;

      let trans = 1;
      if (hasGround) {
        if (oy <= 0.001) {
          if (dy <= 0.05) trans *= 0.32;
        } else if (dy < -0.02) {
          const tg = -oy / dy;
          if (tg > 0 && tg < rAo) {
            trans *= 1 - 0.72 * (1 - tg * invRAo);
          }
        }
      }
      if (hasTrunk && dz < -0.02 && oz > trunkZ) {
        const tt = (trunkZ - oz) / dz;
        if (tt > 0 && tt < rAo) {
          trans *= 1 - 0.86 * (1 - tt * invRAo);
        }
      }
      if (hasBough && dy > 0.02 && oy < boughY) {
        const tb = (boughY - oy) / dy;
        if (tb > 0 && tb < rAo) {
          trans *= 1 - 0.76 * (1 - tb * invRAo);
        }
      }

      let optDepth = 0;
      for (let s = 0; s < STEPS; s++) {
        const t = tStart + (s + 0.5) * dt;
        const ix = Math.floor((ox + dx * t - minX) * invCellX);
        if (ix < 0 || ix >= GRID_N) break;
        const iy = Math.floor((oy + dy * t - minY) * invCellY);
        if (iy < 0 || iy >= GRID_N) break;
        const iz = Math.floor((oz + dz * t - minZ) * invCellZ);
        if (iz < 0 || iz >= GRID_N) break;
        const ext = voxelExt[(iz * GRID_N + iy) * GRID_N + ix];
        if (ext > 0) {
          optDepth += ext * stepScale * (1 - 0.52 * (t * invRAo));
          if (optDepth > 3.2) break;
        }
      }
      if (optDepth > 0) {
        trans *= 1 / (1 + optDepth + 0.48 * optDepth * optDepth);
      }

      const w = cosTheta;
      sumW += w;
      sumT += w * trans;
      const bw = w * trans;
      sumBx += dx * bw;
      sumBy += dy * bw;
      sumBz += dz * bw;
    }

    const skyAo = sumW > 1e-5 ? Math.max(0.06, Math.min(1, sumT / sumW)) : 0.72;
    const bLen = Math.hypot(sumBx, sumBy, sumBz) || 1;
    rawAo[v] = skyAo;
    rawBx[v] = sumBx / bLen;
    rawBy[v] = sumBy / bLen;
    rawBz[v] = sumBz / bLen;
  }

  // 1-ring index-connected smoothing within matching `partKind`.
  const nbAo = new Float32Array(vCount);
  const nbBx = new Float32Array(vCount);
  const nbBy = new Float32Array(vCount);
  const nbBz = new Float32Array(vCount);
  const nbW = new Float32Array(vCount);

  const accumEdge = (a: number, b: number) => {
    if (vPart[a] !== vPart[b]) return;
    nbAo[a] += rawAo[b]; nbBx[a] += rawBx[b]; nbBy[a] += rawBy[b]; nbBz[a] += rawBz[b]; nbW[a]++;
    nbAo[b] += rawAo[a]; nbBx[b] += rawBx[a]; nbBy[b] += rawBy[a]; nbBz[b] += rawBz[a]; nbW[b]++;
  };

  for (let k = 0; k < validTris; k++) {
    const a = triA[k], b = triB[k], c = triC[k];
    accumEdge(a, b);
    accumEdge(b, c);
    accumEdge(c, a);
  }

  for (let v = 0; v < vCount; v++) {
    const w = nbW[v];
    let ao = rawAo[v];
    let bx = rawBx[v];
    let by = rawBy[v];
    let bz = rawBz[v];
    if (w > 0) {
      const invW = 1 / w;
      ao = ao * 0.58 + nbAo[v] * invW * 0.42;
      bx = bx * 0.58 + nbBx[v] * invW * 0.42;
      by = by * 0.58 + nbBy[v] * invW * 0.42;
      bz = bz * 0.58 + nbBz[v] * invW * 0.42;
    }
    const lbx = bx * sxMetric;
    const lby = by * syMetric;
    const lbz = bz;
    const bLen = Math.hypot(lbx, lby, lbz) || 1;
    const o = v * 4;
    out[o] = Math.max(0.06, Math.min(1, ao));
    out[o + 1] = lbx / bLen;
    out[o + 2] = lby / bLen;
    out[o + 3] = lbz / bLen;
  }

  return out;
}
