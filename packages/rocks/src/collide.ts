// Deterministic CPU triangle soup extractor & spatial collider (`heightAt`, `querySphere`, `raycast`)
// for `webgpu-rocks` — mirrors the exact per-instance GPU/CPU rock transform.

import { cliffFormForScanLayer, makeRockGeometry } from "./geometry.ts";
import { ROCK_STRIDE } from "./scatter.ts";
import { type RockArchetype, type RockSpecies } from "./species.ts";

export interface RockColliderOptions {
  instances: Float32Array;
  species: readonly RockSpecies[];
  /** Number of geometric variants per form matching `createRocks({ variants })` (default `3`). */
  variants?: number;
  /** Archetypes included in collision (default `["cliff", "erratic", "talus"]`; skips tiny loose cobbles). */
  includeArchetypes?: readonly RockArchetype[];
  /** Spatial hash cell size in metres (default `4`). */
  cellSize?: number;
}

export interface RockSurfaceHit {
  y: number;
  normal: [number, number, number];
  rockIndex: number;
  speciesIndex: number;
}

export interface RockSphereHit {
  point: [number, number, number];
  normal: [number, number, number];
  depth: number;
  rockIndex: number;
  speciesIndex: number;
}

export interface RockRayHit {
  distance: number;
  point: [number, number, number];
  normal: [number, number, number];
  rockIndex: number;
  speciesIndex: number;
}

export interface RockCollider {
  readonly triangleCount: number;
  heightAt(x: number, z: number): RockSurfaceHit | null;
  querySphere(x: number, y: number, z: number, radius: number): RockSphereHit | null;
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist?: number): RockRayHit | null;
}

const fract = (v: number) => v - Math.floor(v);

function buildTemplateMeshes(
  species: readonly RockSpecies[],
  variants: number,
  allowed: Set<RockArchetype>,
): Map<string, { pos: Float32Array; idx: ArrayLike<number> }> {
  const templates = new Map<string, { pos: Float32Array; idx: ArrayLike<number> }>();
  for (const sp of species) {
    if (!allowed.has(sp.archetype)) continue;
    const cliffForm = sp.archetype === "cliff" ? cliffFormForScanLayer(sp.scanLayer) : undefined;
    for (let v = 0; v < variants; v++) {
      const key = `${sp.archetype}:${cliffForm ?? ""}:${v}`;
      if (templates.has(key)) continue;
      const g = makeRockGeometry(sp.archetype, { variant: v, tier: 0, cliffForm });
      const posAttr = g.getAttribute("position");
      const idxAttr = g.getIndex()!;
      templates.set(key, {
        pos: Float32Array.from(posAttr.array as Float32Array),
        idx: Uint32Array.from(idxAttr.array as ArrayLike<number>),
      });
      g.dispose();
    }
  }
  return templates;
}

/**
 * Extract world-space triangles (9 floats per triangle: `ax,ay,az, bx,by,bz, cx,cy,cz`)
 * for all qualifying rocks in `options.instances`, matching GPU/CPU vertex placement exactly.
 */
export function extractRockTrianglesCpu(options: RockColliderOptions): Float32Array {
  const variants = Math.max(1, Math.min(4, Math.round(options.variants ?? 3)));
  const allowed = new Set<RockArchetype>(options.includeArchetypes ?? ["cliff", "erratic", "talus"]);
  const templates = buildTemplateMeshes(options.species, variants, allowed);

  const count = Math.floor(options.instances.length / ROCK_STRIDE);
  let totalTris = 0;
  for (let i = 0; i < count; i++) {
    const sp = options.species[Math.round(options.instances[i * ROCK_STRIDE + 3])];
    if (!sp || !allowed.has(sp.archetype)) continue;
    const v = Math.abs(Math.round(options.instances[i * ROCK_STRIDE + 7])) % variants;
    const key = `${sp.archetype}:${sp.archetype === "cliff" ? cliffFormForScanLayer(sp.scanLayer) : ""}:${v}`;
    const tmpl = templates.get(key);
    if (tmpl) totalTris += Math.floor(tmpl.idx.length / 3);
  }

  const out = new Float32Array(totalTris * 9);
  let writePtr = 0;
  for (let i = 0; i < count; i++) {
    const o = i * ROCK_STRIDE;
    const sp = options.species[Math.round(options.instances[o + 3])];
    if (!sp || !allowed.has(sp.archetype)) continue;
    const x = options.instances[o];
    const y = options.instances[o + 1];
    const z = options.instances[o + 2];
    const h = options.instances[o + 4];
    const r = options.instances[o + 5];
    const yaw = options.instances[o + 6];
    const seed = options.instances[o + 7];
    const variant = Math.abs(Math.round(seed)) % variants;
    const key = `${sp.archetype}:${sp.archetype === "cliff" ? cliffFormForScanLayer(sp.scanLayer) : ""}:${variant}`;
    const tmpl = templates.get(key);
    if (!tmpl) continue;

    const seed01 = fract(seed * 0.00137);
    const ax = 0.86 + fract(seed01 * 7.13) * 0.28;
    const az = 0.86 + fract(seed01 * 13.37) * 0.28;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const embed = sp.embed;
    const pos = tmpl.pos;
    const idx = tmpl.idx;

    for (let t = 0; t < idx.length; t += 3) {
      for (let c = 0; c < 3; c++) {
        const vi = idx[t + c] * 3;
        const sx = pos[vi] * r * ax;
        const syH = (pos[vi + 1] - embed) * h;
        const sz = pos[vi + 2] * r * az;
        out[writePtr++] = x + sx * cy - sz * sy;
        out[writePtr++] = y + syH;
        out[writePtr++] = z + sx * sy + sz * cy;
      }
    }
  }
  return out;
}

/** Build a deterministic spatial-hash CPU rock collider supporting `heightAt`, `querySphere`, and `raycast`. */
export function createRockCollider(options: RockColliderOptions): RockCollider {
  const variants = Math.max(1, Math.min(4, Math.round(options.variants ?? 3)));
  const cellSize = Math.max(0.5, options.cellSize ?? 4);
  const allowed = new Set<RockArchetype>(options.includeArchetypes ?? ["cliff", "erratic", "talus"]);
  const templates = buildTemplateMeshes(options.species, variants, allowed);

  const count = Math.floor(options.instances.length / ROCK_STRIDE);
  let totalTris = 0;
  for (let i = 0; i < count; i++) {
    const sp = options.species[Math.round(options.instances[i * ROCK_STRIDE + 3])];
    if (!sp || !allowed.has(sp.archetype)) continue;
    const v = Math.abs(Math.round(options.instances[i * ROCK_STRIDE + 7])) % variants;
    const key = `${sp.archetype}:${sp.archetype === "cliff" ? cliffFormForScanLayer(sp.scanLayer) : ""}:${v}`;
    const tmpl = templates.get(key);
    if (tmpl) totalTris += Math.floor(tmpl.idx.length / 3);
  }

  const verts = new Float32Array(totalTris * 9);
  const norms = new Float32Array(totalTris * 3);
  const meta = new Int32Array(totalTris * 2);
  const grid = new Map<string, number[]>();

  let triIdx = 0;
  for (let i = 0; i < count; i++) {
    const o = i * ROCK_STRIDE;
    const spIdx = Math.round(options.instances[o + 3]);
    const sp = options.species[spIdx];
    if (!sp || !allowed.has(sp.archetype)) continue;
    const x = options.instances[o];
    const y = options.instances[o + 1];
    const z = options.instances[o + 2];
    const h = options.instances[o + 4];
    const r = options.instances[o + 5];
    const yaw = options.instances[o + 6];
    const seed = options.instances[o + 7];
    const variant = Math.abs(Math.round(seed)) % variants;
    const key = `${sp.archetype}:${sp.archetype === "cliff" ? cliffFormForScanLayer(sp.scanLayer) : ""}:${variant}`;
    const tmpl = templates.get(key);
    if (!tmpl) continue;

    const seed01 = fract(seed * 0.00137);
    const ax = 0.86 + fract(seed01 * 7.13) * 0.28;
    const az = 0.86 + fract(seed01 * 13.37) * 0.28;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const embed = sp.embed;
    const pos = tmpl.pos;
    const idx = tmpl.idx;

    const toWorld = (vi: number): [number, number, number] => {
      const sx = pos[vi * 3] * r * ax;
      const syH = (pos[vi * 3 + 1] - embed) * h;
      const sz = pos[vi * 3 + 2] * r * az;
      return [x + sx * cy - sz * sy, y + syH, z + sx * sy + sz * cy];
    };

    for (let t = 0; t < idx.length; t += 3) {
      const [axW, ayW, azW] = toWorld(idx[t]);
      const [bxW, byW, bzW] = toWorld(idx[t + 1]);
      const [cxW, cyW, czW] = toWorld(idx[t + 2]);
      const e1x = bxW - axW;
      const e1y = byW - ayW;
      const e1z = bzW - azW;
      const e2x = cxW - axW;
      const e2y = cyW - ayW;
      const e2z = czW - azW;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-8) continue;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const vOff = triIdx * 9;
      verts[vOff] = axW;
      verts[vOff + 1] = ayW;
      verts[vOff + 2] = azW;
      verts[vOff + 3] = bxW;
      verts[vOff + 4] = byW;
      verts[vOff + 5] = bzW;
      verts[vOff + 6] = cxW;
      verts[vOff + 7] = cyW;
      verts[vOff + 8] = czW;

      const nOff = triIdx * 3;
      norms[nOff] = nx;
      norms[nOff + 1] = ny;
      norms[nOff + 2] = nz;

      meta[triIdx * 2] = i;
      meta[triIdx * 2 + 1] = spIdx;

      const minCx = Math.floor(Math.min(axW, bxW, cxW) / cellSize);
      const maxCx = Math.floor(Math.max(axW, bxW, cxW) / cellSize);
      const minCz = Math.floor(Math.min(azW, bzW, czW) / cellSize);
      const maxCz = Math.floor(Math.max(azW, bzW, czW) / cellSize);
      for (let gx = minCx; gx <= maxCx; gx++) {
        for (let gz = minCz; gz <= maxCz; gz++) {
          const gk = `${gx},${gz}`;
          let arr = grid.get(gk);
          if (!arr) grid.set(gk, (arr = []));
          arr.push(triIdx);
        }
      }
      triIdx++;
    }
  }

  const triangleCount = triIdx;

  const closestPointOnTri = (
    px: number,
    py: number,
    pz: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
  ): [number, number, number] => {
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    const apx = px - ax;
    const apy = py - ay;
    const apz = pz - az;

    const d1 = abx * apx + aby * apy + abz * apz;
    const d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) return [ax, ay, az];

    const bpx = px - bx;
    const bpy = py - by;
    const bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) return [bx, by, bz];

    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3);
      return [ax + v * abx, ay + v * aby, az + v * abz];
    }

    const cpx = px - cx;
    const cpy = py - cy;
    const cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) return [cx, cy, cz];

    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6);
      return [ax + w * acx, ay + w * acy, az + w * acz];
    }

    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      return [bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz)];
    }

    const denom = 1 / (va + vb + vc);
    const v = vb * denom;
    const w = vc * denom;
    return [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
  };

  return {
    triangleCount,
    heightAt(x, z) {
      const bucket = grid.get(`${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`);
      if (!bucket) return null;
      let best: RockSurfaceHit | null = null;
      for (let bi = 0; bi < bucket.length; bi++) {
        const ti = bucket[bi];
        const ny = norms[ti * 3 + 1];
        if (ny <= 0.05) continue;
        const vOff = ti * 9;
        const ax = verts[vOff];
        const az = verts[vOff + 2];
        const bx = verts[vOff + 3];
        const bz = verts[vOff + 5];
        const cx = verts[vOff + 6];
        const cz = verts[vOff + 8];
        const v0x = bx - ax;
        const v0z = bz - az;
        const v1x = cx - ax;
        const v1z = cz - az;
        const det = v0x * v1z - v1x * v0z;
        if (Math.abs(det) < 1e-8) continue;
        const qx = x - ax;
        const qz = z - az;
        const u = (qx * v1z - v1x * qz) / det;
        const v = (v0x * qz - qx * v0z) / det;
        if (u < -1e-4 || v < -1e-4 || u + v > 1 + 1e-4) continue;
        const ay = verts[vOff + 1];
        const by = verts[vOff + 4];
        const cy = verts[vOff + 7];
        const hitY = ay + u * (by - ay) + v * (cy - ay);
        if (!best || hitY > best.y) {
          best = {
            y: hitY,
            normal: [norms[ti * 3], ny, norms[ti * 3 + 2]],
            rockIndex: meta[ti * 2],
            speciesIndex: meta[ti * 2 + 1],
          };
        }
      }
      return best;
    },
    querySphere(x, y, z, radius) {
      const minCx = Math.floor((x - radius) / cellSize);
      const maxCx = Math.floor((x + radius) / cellSize);
      const minCz = Math.floor((z - radius) / cellSize);
      const maxCz = Math.floor((z + radius) / cellSize);
      const seen = new Set<number>();
      const r2 = radius * radius;
      let best: RockSphereHit | null = null;
      for (let gx = minCx; gx <= maxCx; gx++) {
        for (let gz = minCz; gz <= maxCz; gz++) {
          const bucket = grid.get(`${gx},${gz}`);
          if (!bucket) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const ti = bucket[bi];
            if (seen.has(ti)) continue;
            seen.add(ti);
            const vOff = ti * 9;
            const [qx, qy, qz] = closestPointOnTri(
              x,
              y,
              z,
              verts[vOff],
              verts[vOff + 1],
              verts[vOff + 2],
              verts[vOff + 3],
              verts[vOff + 4],
              verts[vOff + 5],
              verts[vOff + 6],
              verts[vOff + 7],
              verts[vOff + 8],
            );
            const dx = x - qx;
            const dy = y - qy;
            const dz = z - qz;
            const dist2 = dx * dx + dy * dy + dz * dz;
            if (dist2 >= r2) continue;
            const dist = Math.sqrt(dist2);
            const depth = radius - dist;
            if (!best || depth > best.depth) {
              const nx = dist > 1e-6 ? dx / dist : norms[ti * 3];
              const ny = dist > 1e-6 ? dy / dist : norms[ti * 3 + 1];
              const nz = dist > 1e-6 ? dz / dist : norms[ti * 3 + 2];
              best = {
                point: [qx, qy, qz],
                normal: [nx, ny, nz],
                depth,
                rockIndex: meta[ti * 2],
                speciesIndex: meta[ti * 2 + 1],
              };
            }
          }
        }
      }
      return best;
    },
    raycast(ox, oy, oz, dx, dy, dz, maxDist = Infinity) {
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen < 1e-8) return null;
      const rdx = dx / dLen;
      const rdy = dy / dLen;
      const rdz = dz / dLen;
      let best: RockRayHit | null = null;
      let bestDist = maxDist;
      const seen = new Set<number>();

      // If maxDist is finite we can walk bounded grid cells; otherwise check populated cells within ray AABB.
      const candidates: number[] = [];
      if (Number.isFinite(maxDist)) {
        const minCx = Math.floor(Math.min(ox, ox + rdx * maxDist) / cellSize);
        const maxCx = Math.floor(Math.max(ox, ox + rdx * maxDist) / cellSize);
        const minCz = Math.floor(Math.min(oz, oz + rdz * maxDist) / cellSize);
        const maxCz = Math.floor(Math.max(oz, oz + rdz * maxDist) / cellSize);
        for (let gx = minCx; gx <= maxCx; gx++) {
          for (let gz = minCz; gz <= maxCz; gz++) {
            const bucket = grid.get(`${gx},${gz}`);
            if (bucket) candidates.push(...bucket);
          }
        }
      } else {
        for (const bucket of grid.values()) candidates.push(...bucket);
      }

      for (let i = 0; i < candidates.length; i++) {
        const ti = candidates[i];
        if (seen.has(ti)) continue;
        seen.add(ti);
        const vOff = ti * 9;
        const ax = verts[vOff];
        const ay = verts[vOff + 1];
        const az = verts[vOff + 2];
        const e1x = verts[vOff + 3] - ax;
        const e1y = verts[vOff + 4] - ay;
        const e1z = verts[vOff + 5] - az;
        const e2x = verts[vOff + 6] - ax;
        const e2y = verts[vOff + 7] - ay;
        const e2z = verts[vOff + 8] - az;

        const px = rdy * e2z - rdz * e2y;
        const py = rdz * e2x - rdx * e2z;
        const pz = rdx * e2y - rdy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-8) continue;
        const invDet = 1 / det;
        const tx = ox - ax;
        const ty = oy - ay;
        const tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (rdx * qx + rdy * qy + rdz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t >= 0 && t < bestDist) {
          bestDist = t;
          best = {
            distance: t,
            point: [ox + rdx * t, oy + rdy * t, oz + rdz * t],
            normal: [norms[ti * 3], norms[ti * 3 + 1], norms[ti * 3 + 2]],
            rockIndex: meta[ti * 2],
            speciesIndex: meta[ti * 2 + 1],
          };
        }
      }
      return best;
    },
  };
}
