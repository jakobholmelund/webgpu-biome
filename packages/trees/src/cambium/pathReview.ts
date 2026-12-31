import { splitNearWoodPieces, TIER_SHAPES } from "../geometry.ts";
import type { GrownTree } from "../tree.ts";
import { WoodIndex } from "./clearance.ts";

/** Inline scalar edge-against-triangle test on flat face array `f` (15 doubles/face: 9 coords + 6 AABB). */
function cutsRaw(f: Float64Array, o1: number, o2: number): boolean {
  const ax = f[o2], ay = f[o2 + 1], az = f[o2 + 2];
  const ux = f[o2 + 3] - ax, uy = f[o2 + 4] - ay, uz = f[o2 + 5] - az;
  const vx = f[o2 + 6] - ax, vy = f[o2 + 7] - ay, vz = f[o2 + 8] - az;
  for (let i = 0; i < 3; i++) {
    const i0 = o1 + i * 3;
    const i1 = o1 + (i === 2 ? 0 : (i + 1) * 3);
    const fx0 = f[i0], fy0 = f[i0 + 1], fz0 = f[i0 + 2];
    const dx = f[i1] - fx0, dy = f[i1 + 1] - fy0, dz = f[i1 + 2] - fz0;
    const sx = fx0 - ax, sy = fy0 - ay, sz = fz0 - az;
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
    const det = ux * px + uy * py + uz * pz;
    if (Math.abs(det) < 1e-18) continue;
    const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (!(t > 1e-7 && t < 1 - 1e-7)) continue;
    const r = (sx * px + sy * py + sz * pz) / det;
    if (!(r > 0)) continue;
    const w = (dx * qx + dy * qy + dz * qz) / det;
    if (w > 0 && r + w < 1) return true;
  }
  return false;
}

/** The bark a tree is reviewed by. (Not as it is drawn now: with its lines evened out other limbs would just touch, and the same seed would grow another tree.) */
const BARK = { ...TIER_SHAPES[0], uneven: true };

export interface PathReview {
  parents: Map<number, number>;
  visible: Set<number>;
  crossings: Set<string>;
  involved: Set<number>;
  unresolved: number;
  forks: number;
}

/** Stable signed growth slots survive reindexing. Compare contacts of real
 * bark triangles only where nonlocal tapered wood envelopes overlap. */
export function reviewGrowth(tree: GrownTree, slots: Int32Array, live?: Map<number, number>): PathReview {
  const { parent, radius, count, x, y, z } = tree.skeleton;
  const height = tree.size.height, parents = new Map<number, number>();
  const crossings = new Set<string>(), involved = new Set<number>();
  const review: PathReview = {
    parents: live ?? parents,
    visible: new Set<number>(),
    crossings,
    involved,
    unresolved: 0,
    forks: tree.cambium?.scaffold?.establishedForks ?? 0,
  };
  const wood = new WoodIndex(height * 0.022);
  const flagA: number[] = [], flagB: number[] = [];
  const nodeGroup = new Int32Array(count).fill(-1);
  let numGroups = 0;
  function collar(j: number, k: number): boolean {
    for (let u = j, i = 0; u >= 0 && i <= 5; u = parent[u], i++) {
      for (let v = k, l = 0; v >= 0 && l <= 5; v = parent[v], l++) if (u === v) return true;
    }
    return false;
  }
  for (let j = 0; j < count; j++) {
    const p = parent[j];
    if (slots[j]) {
      review.visible.add(slots[j]);
      let k = p;
      while (k >= 0 && !slots[k]) k = parent[k];
      parents.set(slots[j], k >= 0 ? slots[k] : 0);
    }
    if (p < 0 || y[j] < height * 0.17 || radius[j] < height * 0.00075) continue;
    const ax = x[p], ay = y[p], az = z[p], bx = x[j], by = y[j], bz = z[j];
    const r1 = radius[j], r0 = Math.min(radius[p], 1.25 * r1);
    const nHits = wood.queryIds(ax, ay, az, bx, by, bz, r0 > r1 ? r0 : r1, 0);
    const hits = wood.hits, wTo = wood.to;
    for (let h = 0; h < nHits; h++) {
      const id = hits[h], to = wTo[id];
      if (collar(j, to) || wood.sepToBelow(id, ax, ay, az, bx, by, bz, r0, r1, 0) >= 0) continue;
      flagA.push(j);
      flagB.push(to);
      if (nodeGroup[j] < 0) nodeGroup[j] = numGroups++;
      if (nodeGroup[to] < 0) nodeGroup[to] = numGroups++;
    }
    wood.addRaw(ax, ay, az, bx, by, bz, r0, r1, p, j, tree);
  }
  if (!flagA.length) return review;
  const { upper } = splitNearWoodPieces([tree], BARK, false, nodeGroup);
  const idx = upper.index, n = upper.vertexNodes;
  if (!n) throw new Error("Path review needs near-wood vertex provenance");
  const { position: { array: pos }, aRadial: { array: rad } } = upper.attributes;

  const groupFaces: number[][] = Array.from({ length: numGroups }, () => []);
  const gMinX = new Float64Array(numGroups).fill(Infinity), gMaxX = new Float64Array(numGroups).fill(-Infinity);
  const gMinY = new Float64Array(numGroups).fill(Infinity), gMaxY = new Float64Array(numGroups).fill(-Infinity);
  const gMinZ = new Float64Array(numGroups).fill(Infinity), gMaxZ = new Float64Array(numGroups).fill(-Infinity);

  let fCap = 256, fCount = 0;
  let fData = new Float64Array(fCap * 15);
  for (let i = 0; i < idx.length; i += 3) {
    const p = idx[i], q = idx[i + 1], r = idx[i + 2];
    const np = n[p], nq = n[q], nr = n[r];
    const gp = np >= 0 ? nodeGroup[np] : -1;
    const gq = nq >= 0 ? nodeGroup[nq] : -1;
    const gr = nr >= 0 ? nodeGroup[nr] : -1;
    if (gp < 0 && gq < 0 && gr < 0) continue;
    if (fCount >= fCap) {
      fCap *= 2;
      const grown = new Float64Array(fCap * 15);
      grown.set(fData);
      fData = grown;
    }
    const o = fCount * 15;
    const rp = rad[4 * p + 3], rq = rad[4 * q + 3], rr = rad[4 * r + 3];
    const x0 = pos[3 * p] + rad[4 * p] * rp, y0 = pos[3 * p + 1] + rad[4 * p + 1] * rp, z0 = pos[3 * p + 2] + rad[4 * p + 2] * rp;
    const x1 = pos[3 * q] + rad[4 * q] * rq, y1 = pos[3 * q + 1] + rad[4 * q + 1] * rq, z1 = pos[3 * q + 2] + rad[4 * q + 2] * rq;
    const x2 = pos[3 * r] + rad[4 * r] * rr, y2 = pos[3 * r + 1] + rad[4 * r + 1] * rr, z2 = pos[3 * r + 2] + rad[4 * r + 2] * rr;
    const minX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
    const maxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
    const minY = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
    const maxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
    const minZ = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
    const maxZ = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
    fData[o] = x0; fData[o + 1] = y0; fData[o + 2] = z0;
    fData[o + 3] = x1; fData[o + 4] = y1; fData[o + 5] = z1;
    fData[o + 6] = x2; fData[o + 7] = y2; fData[o + 8] = z2;
    fData[o + 9] = minX; fData[o + 10] = maxX;
    fData[o + 11] = minY; fData[o + 12] = maxY;
    fData[o + 13] = minZ; fData[o + 14] = maxZ;
    if (gp >= 0) {
      groupFaces[gp].push(o);
      if (minX < gMinX[gp]) gMinX[gp] = minX; if (maxX > gMaxX[gp]) gMaxX[gp] = maxX;
      if (minY < gMinY[gp]) gMinY[gp] = minY; if (maxY > gMaxY[gp]) gMaxY[gp] = maxY;
      if (minZ < gMinZ[gp]) gMinZ[gp] = minZ; if (maxZ > gMaxZ[gp]) gMaxZ[gp] = maxZ;
    }
    if (gq >= 0 && gq !== gp) {
      groupFaces[gq].push(o);
      if (minX < gMinX[gq]) gMinX[gq] = minX; if (maxX > gMaxX[gq]) gMaxX[gq] = maxX;
      if (minY < gMinY[gq]) gMinY[gq] = minY; if (maxY > gMaxY[gq]) gMaxY[gq] = maxY;
      if (minZ < gMinZ[gq]) gMinZ[gq] = minZ; if (maxZ > gMaxZ[gq]) gMaxZ[gq] = maxZ;
    }
    if (gr >= 0 && gr !== gp && gr !== gq) {
      groupFaces[gr].push(o);
      if (minX < gMinX[gr]) gMinX[gr] = minX; if (maxX > gMaxX[gr]) gMaxX[gr] = maxX;
      if (minY < gMinY[gr]) gMinY[gr] = minY; if (maxY > gMaxY[gr]) gMaxY[gr] = maxY;
      if (minZ < gMinZ[gr]) gMinZ[gr] = minZ; if (maxZ > gMaxZ[gr]) gMaxZ[gr] = maxZ;
    }
    fCount++;
  }
  const SLACK = 1e-9;
  for (let fi = 0; fi < flagA.length; fi++) {
    const j = flagA[fi], k = flagB[fi];
    const gj = nodeGroup[j], gk = nodeGroup[k];
    if (gMaxX[gj] + SLACK < gMinX[gk] || gMaxX[gk] + SLACK < gMinX[gj] ||
        gMaxY[gj] + SLACK < gMinY[gk] || gMaxY[gk] + SLACK < gMinY[gj] ||
        gMaxZ[gj] + SLACK < gMinZ[gk] || gMaxZ[gk] + SLACK < gMinZ[gj]) continue;
    const fa = groupFaces[gj], fb = groupFaces[gk];
    let hit = false;
    for (let a = 0; a < fa.length && !hit; a++) {
      const oa = fa[a];
      const aMinX = fData[oa + 9] - SLACK, aMaxX = fData[oa + 10] + SLACK;
      const aMinY = fData[oa + 11] - SLACK, aMaxY = fData[oa + 12] + SLACK;
      const aMinZ = fData[oa + 13] - SLACK, aMaxZ = fData[oa + 14] + SLACK;
      if (aMaxX < gMinX[gk] || aMinX > gMaxX[gk] || aMaxY < gMinY[gk] || aMinY > gMaxY[gk] || aMaxZ < gMinZ[gk] || aMinZ > gMaxZ[gk]) continue;
      for (let b = 0; b < fb.length; b++) {
        const ob = fb[b];
        if (aMaxX < fData[ob + 9] || aMinX > fData[ob + 10] ||
            aMaxY < fData[ob + 11] || aMinY > fData[ob + 12] ||
            aMaxZ < fData[ob + 13] || aMinZ > fData[ob + 14]) continue;
        if (cutsRaw(fData, oa, ob) || cutsRaw(fData, ob, oa)) { hit = true; break; }
      }
    }
    if (!hit) continue;
    const u = slots[j], v = slots[k];
    if (!u || !v) review.unresolved++;
    else crossings.add(Math.min(u, v) + "/" + Math.max(u, v));
    if (u) involved.add(u);
    if (v) involved.add(v);
  }
  return review;
}

export function rejectRoute(base: PathReview, trial: PathReview, steps: Iterable<number>): string | undefined {
  if (trial.forks !== base.forks) return "fork loss";
  // Missing or reparented wood cannot earn an improvement. Follow the
  // entire challenged ancestry, including all sections in the detour.
  const protectedSlots = new Set([...base.involved, ...steps]);
  for (const k of base.involved) if (!trial.visible.has(k)) return "missing section";
  for (const k of base.parents.keys()) if (k < 0) protectedSlots.add(k);
  for (const k of protectedSlots) {
    const p = base.parents.get(k);
    if (p === undefined || trial.parents.get(k) !== p) return k < 0 ? "leader loss" : "path loss";
    if (p) protectedSlots.add(p);
  }
  for (const pair of trial.crossings) if (!base.crossings.has(pair)) return "new contact";
  if (trial.unresolved > base.unresolved) return "unmapped contact";
  if (trial.crossings.size >= base.crossings.size) return "no improvement";
}
