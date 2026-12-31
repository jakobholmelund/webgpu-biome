// Procedural fractured rock, cliff, talus, and river-cobble geometry generator for `webgpu-rocks` v4.
// Uses 3D hash-lattice FBM, lithology-specific cliff forms, 2-tier LOD, and crease-grouped normals (`three` only).

import * as THREE from "three/webgpu";
import { type RockArchetype } from "./species.ts";

export type RockCliffForm = "bedded" | "foliated" | "columnar" | "massive";

export interface RockGeometryOptions {
  variant?: number;
  tier?: 0 | 1;
  cliffForm?: RockCliffForm;
}

export function cliffFormForScanLayer(scanLayer: number): RockCliffForm {
  if (scanLayer === 4) return "columnar";
  if (scanLayer === 1) return "foliated";
  if (scanLayer === 0) return "massive";
  return "bedded";
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  const dot = ix * 127.1 + iy * 311.7 + iz * 74.7 + seed * 19.19;
  const s = Math.sin(dot) * 43758.5453123;
  return s - Math.floor(s);
}

/** True 3D hash-lattice value noise (`0..1`, isotropic, zero periodic sine waves). */
function vnoise3Cpu(x: number, y: number, z: number, seed: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const fz = Math.floor(z);
  const tx = x - fx;
  const ty = y - fy;
  const tz = z - fz;
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);
  const uz = tz * tz * (3 - 2 * tz);

  const c000 = hash3(fx, fy, fz, seed);
  const c100 = hash3(fx + 1, fy, fz, seed);
  const c010 = hash3(fx, fy + 1, fz, seed);
  const c110 = hash3(fx + 1, fy + 1, fz, seed);
  const c001 = hash3(fx, fy, fz + 1, seed);
  const c101 = hash3(fx + 1, fy, fz + 1, seed);
  const c011 = hash3(fx, fy + 1, fz + 1, seed);
  const c111 = hash3(fx + 1, fy + 1, fz + 1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function fbm3Cpu(x: number, y: number, z: number, seed: number): number {
  return (
    vnoise3Cpu(x * 1.4, y * 1.4, z * 1.4, seed) * 0.56 +
    vnoise3Cpu(x * 3.1 + 4.3, y * 3.1 - 1.9, z * 3.1 + 7.1, seed + 13) * 0.29 +
    vnoise3Cpu(x * 6.8 - 2.1, y * 6.8 + 5.7, z * 6.8 - 3.4, seed + 29) * 0.15
  );
}

interface RawPoly {
  positions: number[];
  indices: number[];
}

function buildIcosphere(subdiv: number): RawPoly {
  const t = (1 + Math.sqrt(5)) * 0.5;
  const verts: [number, number, number][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l] as [number, number, number];
  });

  let tris: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  for (let s = 0; s < subdiv; s++) {
    const midCache = new Map<string, number>();
    const nextTris: [number, number, number][] = [];
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const hit = midCache.get(key);
      if (hit !== undefined) return hit;
      const va = verts[a];
      const vb = verts[b];
      const mx = va[0] + vb[0];
      const my = va[1] + vb[1];
      const mz = va[2] + vb[2];
      const l = Math.hypot(mx, my, mz) || 1;
      const idx = verts.length;
      verts.push([mx / l, my / l, mz / l]);
      midCache.set(key, idx);
      return idx;
    };
    for (const [a, b, c] of tris) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      nextTris.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tris = nextTris;
  }

  const positions: number[] = [];
  for (const [x, y, z] of verts) positions.push(x, y, z);
  const indices: number[] = [];
  for (const [a, b, c] of tris) indices.push(a, b, c);
  return { positions, indices };
}

interface CutPlane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

function makeJointPlanes(count: number, seed: number, minD: number, maxD: number): CutPlane[] {
  const planes: CutPlane[] = [];
  for (let i = 0; i < count; i++) {
    const u = hash1(seed + i * 17.3) * 2 - 1;
    const phi = hash1(seed + i * 31.7) * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    const nx = r * Math.cos(phi);
    const ny = u;
    const nz = r * Math.sin(phi);
    const d = minD + hash1(seed + i * 53.1) * (maxD - minD);
    planes.push({ nx, ny, nz, d });
  }
  return planes;
}

function applyPlanarCuts(
  x: number,
  y: number,
  z: number,
  planes: readonly CutPlane[],
  softness: number,
): [number, number, number, number] {
  let px = x;
  let py = y;
  let pz = z;
  let crease = 0;
  for (const pl of planes) {
    const dist = px * pl.nx + py * pl.ny + pz * pl.nz;
    if (dist > pl.d) {
      const excess = dist - pl.d;
      px -= pl.nx * excess * (1 - softness);
      py -= pl.ny * excess * (1 - softness);
      pz -= pl.nz * excess * (1 - softness);
      crease = Math.max(crease, Math.min(1, excess * 2.2));
    }
  }
  return [px, py, pz, crease];
}

/** Voronoi nearest-cell metric in XZ used to carve stepped polygonal basalt columns. */
function basaltColumnCell(x: number, z: number, seed: number): { edgeDist: number; topStep: number; idHash: number } {
  const scale = 2.1;
  const px = x * scale + hash1(seed + 3) * 4;
  const pz = z * scale + hash1(seed + 11) * 4;
  const cx = Math.floor(px);
  const cz = Math.floor(pz);
  const fx = px - cx;
  const fz = pz - cz;
  let d1 = 9;
  let d2 = 9;
  let idHash = 0.5;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const qx = cx + i;
      const qz = cz + j;
      const sx = i + 0.15 + hash3(qx, qz, 0, seed + 7) * 0.7;
      const sz = j + 0.15 + hash3(qx, qz, 1, seed + 23) * 0.7;
      const d = Math.hypot(sx - fx, sz - fz);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        idHash = hash3(qx, qz, 2, seed + 41);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { edgeDist: d2 - d1, topStep: (idHash - 0.5) * 0.16, idHash };
}

/**
 * Split hard crease edges where adjacent face normals diverge (`dot < creaseCos`) while
 * keeping smooth curvature continuous inside planar rock faces. Strictly normalizes all outputs.
 */
function buildCreasedBuffers(
  positions: number[],
  uvs: number[],
  parts: number[],
  indices: number[],
  creaseCos: number,
): THREE.BufferGeometry {
  const triCount = indices.length / 3;
  const vertCount = positions.length / 3;
  const triNormals = new Float32Array(triCount * 3);
  const vertTris: number[][] = Array.from({ length: vertCount }, () => []);

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3] - ax, by = positions[i1 * 3 + 1] - ay, bz = positions[i1 * 3 + 2] - az;
    const cx = positions[i2 * 3] - ax, cy = positions[i2 * 3 + 1] - ay, cz = positions[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    const l = Math.hypot(nx, ny, nz) || 1;
    triNormals[t * 3] = nx / l;
    triNormals[t * 3 + 1] = ny / l;
    triNormals[t * 3 + 2] = nz / l;
    vertTris[i0].push(t);
    vertTris[i1].push(t);
    vertTris[i2].push(t);
  }

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outPart: number[] = [];
  const outIdx: number[] = [];

  for (let t = 0; t < triCount; t++) {
    const tnx = triNormals[t * 3];
    const tny = triNormals[t * 3 + 1];
    const tnz = triNormals[t * 3 + 2];

    for (let k = 0; k < 3; k++) {
      const vi = indices[t * 3 + k];
      let sx = tnx;
      let sy = tny;
      let sz = tnz;
      let sharpEdge = 0;
      for (const nt of vertTris[vi]) {
        if (nt === t) continue;
        const ntx = triNormals[nt * 3];
        const nty = triNormals[nt * 3 + 1];
        const ntz = triNormals[nt * 3 + 2];
        const d = tnx * ntx + tny * nty + tnz * ntz;
        if (d >= creaseCos) {
          sx += ntx;
          sy += nty;
          sz += ntz;
        } else {
          sharpEdge = Math.max(sharpEdge, 1 - Math.max(0, d));
        }
      }
      const nl = Math.hypot(sx, sy, sz) || 1;
      const idxOut = outPos.length / 3;
      outPos.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
      outNorm.push(sx / nl, sy / nl, sz / nl);
      outUv.push(uvs[vi * 2], uvs[vi * 2 + 1]);
      outPart.push(
        parts[vi * 4],
        Math.min(1, Math.max(parts[vi * 4 + 1], sharpEdge * 0.9)),
        parts[vi * 4 + 2],
        parts[vi * 4 + 3],
      );
      outIdx.push(idxOut);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(outPos), 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from(outNorm), 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(Float32Array.from(outUv), 2));
  geo.setAttribute("aRockPart", new THREE.BufferAttribute(Float32Array.from(outPart), 4));
  geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(outIdx), 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Create normalized fractured polyhedral geometry (`[-1..1]` XZ footprint, sunk base below `y = 0`)
 * for each of the four `RockArchetype` categories (`erratic`, `cliff`, `talus`, `cobble`),
 * supporting seeded variants (`0..2`), 2-tier LOD (`0` near, `1` far), and lithology-driven cliff shapes.
 */
export function makeRockGeometry(archetype: RockArchetype, opts?: RockGeometryOptions): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts?.variant ?? 0));
  const tier = opts?.tier ?? 0;
  const cliffForm: RockCliffForm = opts?.cliffForm ?? "bedded";
  const allPositions: number[] = [];
  const allIndices: number[] = [];
  const allUvs: number[] = [];
  const allParts: number[] = [];

  if (archetype === "erratic") {
    const base = buildIcosphere(tier === 1 ? 3 : 4);
    const tierScale = tier === 1 ? 1.008 : 1;
    const seedBase = 101 + variant * 137;
    const planes = [
      ...makeJointPlanes(variant === 1 ? 12 : 18, seedBase, 0.54, 0.86),
      ...makeJointPlanes(2, 317 + variant * 61, 0.58, 0.72),
    ];
    const softness = variant === 1 ? 0.14 : 0.032; // variant 1: glacially abraded whaleback; 0/2: angular/cleft
    const aspectX = variant === 0 ? 1.06 : variant === 1 ? 1.18 : 0.94;
    const aspectZ = variant === 0 ? 0.94 : variant === 1 ? 0.84 : 1.04;
    const count = base.positions.length / 3;
    for (let i = 0; i < count; i++) {
      let x = base.positions[i * 3];
      let y = base.positions[i * 3 + 1];
      let z = base.positions[i * 3 + 2];

      const nMacro = fbm3Cpu(x * 1.1 + variant * 2.1, y * 1.1, z * 1.1 - variant * 1.7, 17 + variant * 31) - 0.5;
      const nSpall = vnoise3Cpu(x * 4.2, y * 4.2, z * 4.2, 53 + variant * 19) - 0.5;
      const cleftNotch = variant === 2 ? Math.max(0, 1 - Math.abs(x * 0.8 + z * 0.6) * 5.2) * Math.max(0, y) * 0.28 : 0;
      const radial = 1.0 + nMacro * 0.48 + nSpall * 0.14 - cleftNotch;
      x *= radial * aspectX;
      y *= (variant === 1 ? 0.8 : 0.88) + nMacro * 0.34 + nSpall * 0.08 - cleftNotch * 0.6;
      z *= radial * aspectZ;

      const [cx, cy, cz, crease] = applyPlanarCuts(x, y, z, planes, softness);
      const ny = cy >= 0 ? cy * 0.98 + 0.02 : cy * 0.36;
      const skirt = cy < 0 ? 1.16 : 1.0 - cy * 0.06;
      const fx = cx * skirt * tierScale;
      const fz = cz * skirt * tierScale;

      const hollow = Math.max(0, -nMacro * 1.9);
      allPositions.push(fx, ny * tierScale, fz);
      allUvs.push(Math.atan2(fz, fx) / (Math.PI * 2) + 0.5, (ny + 0.36) / 1.36);
      const h01 = Math.max(0, Math.min(1, (ny + 0.36) / 1.36));
      const ao = Math.max(0.24, (0.38 + 0.62 * Math.pow(h01, 0.62)) * (1 - hollow * 0.42));
      allParts.push(ao, Math.min(1, crease * 1.2 + cleftNotch * 2), 0.37, h01);
    }
    for (const idx of base.indices) allIndices.push(idx);
    return buildCreasedBuffers(allPositions, allUvs, allParts, allIndices, 0.84);
  }

  if (archetype === "cliff") {
    // A crag anchored into the hillside (`-Z` rear skirt tapers back and down to bury into the slope;
    // `+Z` face stands steep with lithology-specific bedding, foliation, columnar prisms, or massive joints).
    const base = buildIcosphere(tier === 1 ? 3 : 4);
    const tierScale = tier === 1 ? 1.008 : 1;
    const PLAN = cliffForm === "massive" ? 2.6 : 3.2;
    const ELEV = cliffForm === "massive" ? 5.2 : 7;
    const seedBase = 223 + variant * 149;
    const planes = makeJointPlanes(cliffForm === "massive" ? 12 : 16, seedBase, 0.8, 1.02).map((pl) => {
      const nySlope = cliffForm === "foliated" ? pl.ny * 0.42 + 0.25 : pl.ny * 0.12;
      const l = Math.hypot(pl.nx, nySlope, pl.nz) || 1;
      return { nx: pl.nx / l, ny: nySlope / l, nz: pl.nz / l, d: pl.d };
    });
    const count = base.positions.length / 3;
    for (let i = 0; i < count; i++) {
      const dx = base.positions[i * 3];
      const dy = base.positions[i * 3 + 1];
      const dz = base.positions[i * 3 + 2];
      const plan = Math.pow(Math.pow(Math.abs(dx), PLAN) + Math.pow(Math.abs(dz), PLAN), 1 / PLAN);
      const f = Math.pow(Math.pow(plan, ELEV) + Math.pow(Math.abs(dy), ELEV), -1 / ELEV);
      let x = dx * f;
      let y = dy * f;
      let z = dz * f;

      let ledge = 0;
      let cleft = 0;
      const side = Math.min(1, Math.max(0, (0.92 - Math.abs(y)) * 4));

      if (cliffForm === "columnar") {
        const col = basaltColumnCell(x, z, 307 + variant * 59);
        if (y > 0) y = Math.min(1.04, y * (0.94 + col.topStep * 0.55) + 0.04);
        const colNotch = Math.max(0, 1 - col.edgeDist * 4.5) * 0.11 * side;
        const r = Math.hypot(x, z) || 1;
        x -= (x / r) * colNotch;
        z -= (z / r) * colNotch;
        cleft = colNotch * 1.4;
      } else if (cliffForm === "foliated") {
        if (y > 0) y *= 1 + (fbm3Cpu(x * 2.4 + variant, 0.4, z * 2.4, 41 + variant * 17) - 0.5) * 0.18 * y;
        const dipCoord = y * 3.8 + x * 1.45 + (vnoise3Cpu(x * 1.3, y * 0.6, z * 1.3, 73 + variant) - 0.5) * 0.55;
        const inSlab = dipCoord - Math.floor(dipCoord);
        const inset = Math.pow(inSlab, 2.2) * 0.105;
        const shearCleft = Math.max(0, 1 - Math.abs(vnoise3Cpu(x * 2.2 + y * 0.4, z * 1.8, 0.5, 97 + variant) - 0.5) * 4.2) * 0.14;
        const r = Math.hypot(x, z) || 1;
        const pull = (inset + shearCleft) * side;
        x -= (x / r) * pull;
        z -= (z / r) * pull;
        ledge = inSlab > 0.8 ? (inSlab - 0.8) * 5 * side : 0;
        cleft = shearCleft;
      } else if (cliffForm === "massive") {
        if (y > 0) y *= 1 + (fbm3Cpu(x * 1.9 + variant, 0.3, z * 1.9, 53 + variant * 23) - 0.5) * 0.14 * y;
        const masterCleft = Math.max(0, 1 - Math.abs(vnoise3Cpu(Math.atan2(z, x) * 1.8, y * 0.25, 0.5, 131 + variant) - 0.5) * 5.2) * 0.18;
        const r = Math.hypot(x, z) || 1;
        x -= (x / r) * masterCleft * side;
        z -= (z / r) * masterCleft * side;
        cleft = masterCleft;
      } else {
        // bedded (sandstone / limestone)
        if (y > 0) y *= 1 + (fbm3Cpu(x * 2.6 + variant * 1.3, 0.3, z * 2.6, 29 + variant * 23) - 0.5) * 0.2 * y;
        const bandPos = (y + 1) * 3.4 + (vnoise3Cpu(x * 1.1, 0.7, z * 1.1, 19 + variant * 11) - 0.5) * 0.7;
        const inBand = bandPos - Math.floor(bandPos);
        const inset = Math.pow(inBand, 3) * 0.085;
        const cleftNoise = Math.abs(vnoise3Cpu(Math.atan2(z, x) * 2.6, y * 0.35, 0.5, 67 + variant * 13) - 0.5) * 2;
        cleft = Math.max(0, 1 - cleftNoise * 2.2) * 0.16;
        const r = Math.hypot(x, z) || 1;
        const pull = (inset + cleft) * side;
        x -= (x / r) * pull;
        z -= (z / r) * pull;
        ledge = inBand > 0.82 ? (inBand - 0.82) * 5 * side : 0;
      }

      // Hillside-embedded rear (`z < -0.25`): broaden and socket the uphill rear flank into the slope
      // while keeping the front (`+Z`) face steep and proud.
      const rearBlend = Math.max(0, Math.min(1, (-z - 0.25) / 0.75));
      const rearFlank = rearBlend * Math.max(0, 0.72 - Math.max(0, y)) * 0.35;
      z *= z < 0 ? 0.9 + rearFlank * 0.65 : 0.7 + 0.1 * (vnoise3Cpu(x * 1.2, y * 1.5, 0.4, 81 + variant) - 0.5);
      x *= 1.04 + rearFlank * 0.28;

      const [cx, cy, cz, crease] = applyPlanarCuts(x, y, z, planes, cliffForm === "massive" ? 0.08 : 0.02);
      const ny = cy >= 0 ? cy : cy * 0.45;
      const fx = Math.max(-1.14, Math.min(1.14, cx)) * tierScale;
      const fz = Math.max(-1.08, Math.min(0.88, cz)) * tierScale;

      allPositions.push(fx, ny * tierScale, fz);
      allUvs.push((fx + 1.14) / 2.28, (ny + 0.45) / 1.45);
      const h01 = Math.max(0, Math.min(1, (ny + 0.45) / 1.45));
      const ao = 0.3 + 0.7 * Math.pow(h01, 0.55) * (1 - cleft * 2.4) * (1 - ledge * 0.25);
      allParts.push(Math.max(0.22, ao), Math.min(1, crease + cleft * 3 + ledge * 0.6), 0.71, h01);
    }
    for (const idx of base.indices) allIndices.push(idx);
    return buildCreasedBuffers(allPositions, allUvs, allParts, allIndices, cliffForm === "massive" ? 0.76 : 0.8);
  }

  // Compound scatter clusters (`talus` = angular cleavage wedges, `cobble` = water-worn ellipsoids).
  const isTalus = archetype === "talus";
  const subCount = isTalus ? 9 : 10;
  const softness = isTalus ? 0.04 : 0.78;
  const basePoly = buildIcosphere(tier === 1 ? 1 : 3);
  const subScale = tier === 1 ? 1.045 : 1;
  const vPerSub = basePoly.positions.length / 3;
  const vSeed = variant * 173;

  for (let k = 0; k < subCount; k++) {
    const ang = (k / subCount) * Math.PI * 2 + hash1(k * 19.1 + vSeed + (isTalus ? 3 : 9)) * 0.52;
    const dist = k === 0 ? 0.05 : 0.28 + hash1(k * 41.3 + vSeed) * 0.46;
    const ox = Math.cos(ang) * dist;
    const oz = Math.sin(ang) * dist;
    const scaleXZ = (isTalus ? 0.28 : 0.24) + hash1(k * 23.7 + 5 + vSeed) * 0.16;
    const scaleY = (isTalus ? 0.48 : 0.34) + hash1(k * 61.9 + 7 + vSeed) * 0.38;
    const planes = makeJointPlanes(isTalus ? 10 : 5, 400 + k * 79 + vSeed, 0.54, 0.85);
    const yaw = hash1(k * 97.1 + vSeed) * Math.PI * 2;
    const cyaw = Math.cos(yaw);
    const syaw = Math.sin(yaw);
    const dip = (hash1(k * 73.3 + 11 + vSeed) - 0.5) * (isTalus ? 0.38 : 0.16);
    const cdip = Math.cos(dip);
    const sdip = Math.sin(dip);
    const stoneHash = (k + 0.5) / subCount;
    const vertBase = allPositions.length / 3;

    for (let i = 0; i < vPerSub; i++) {
      const px = basePoly.positions[i * 3];
      const py = basePoly.positions[i * 3 + 1];
      const pz = basePoly.positions[i * 3 + 2];
      const warp = isTalus
        ? 1 + (vnoise3Cpu(px * 2.2, py * 2.2, pz * 2.2, 300 + k + vSeed) - 0.5) * 0.26
        : 1 + (vnoise3Cpu(px * 1.4, py * 1.4, pz * 1.4, 500 + k + vSeed) - 0.5) * 0.14;

      const [cx, cy, cz, crease] = applyPlanarCuts(px * warp, py * (isTalus ? 0.86 : 0.54) * warp, pz * warp, planes, softness);
      const dy = cy * cdip - cz * sdip;
      const dz0 = cy * sdip + cz * cdip;
      const rx = cx * cyaw - dz0 * syaw;
      const rz = cx * syaw + dz0 * cyaw;

      const fx = ox + rx * scaleXZ * subScale;
      const fz = oz + rz * scaleXZ * subScale;
      const fy = (isTalus ? 0.22 : 0.12) + dy * scaleY * subScale;

      allPositions.push(fx, fy, fz);
      allUvs.push(Math.atan2(rz, rx) / (Math.PI * 2) + 0.5, (dy + 1) * 0.5);
      const h01 = Math.max(0, Math.min(1, (fy + 0.35) / 1.2));
      const ao = 0.34 + 0.66 * h01 * (0.74 + 0.26 * (dist > 0.2 ? 1 : 0.85));
      allParts.push(ao, isTalus ? crease : crease * 0.28, stoneHash, h01);
    }

    for (const idx of basePoly.indices) allIndices.push(vertBase + idx);
  }

  return buildCreasedBuffers(allPositions, allUvs, allParts, allIndices, isTalus ? 0.85 : 0.45);
}
