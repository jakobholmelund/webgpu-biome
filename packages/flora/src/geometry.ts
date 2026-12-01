// CPU parametric botanical 3D geometries (`v3`) for all seven `webgpu-flora` archetypes.
// Every geometry outputs `position`, `normal`, `uv`, `aFloraPart (partKind, partIndexOrOccl)`,
// `aFloraPivot (px, py, pz)`, `aFloraSkin (chainIdx, sParam, flutterEdge, auxParam)`,
// and strictly unit-length vertex normals inside normalized `[height = 1, radius = 1]` bounds.

import * as THREE from "three/webgpu";
import { type FloraArchetype } from "./species.ts";

interface MeshBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  parts: number[];
  pivots: number[];
  skins: number[];
  indices: number[];
}

function createBuilder(): MeshBuilder {
  return { positions: [], normals: [], uvs: [], parts: [], pivots: [], skins: [], indices: [] };
}

function pushVertex(
  b: MeshBuilder,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  u: number,
  v: number,
  partKind: number,
  partIndex: number,
): number {
  const idx = b.positions.length / 3;
  const len = Math.hypot(nx, ny, nz) || 1;
  b.positions.push(x, y, z);
  b.normals.push(nx / len, ny / len, nz / len);
  b.uvs.push(u, v);
  b.parts.push(partKind, partIndex);
  b.pivots.push(0, 0, 0);
  b.skins.push(0, 0, 0, 0);
  return idx;
}

function setVertexSkin(
  b: MeshBuilder,
  idx: number,
  px: number,
  py: number,
  pz: number,
  chainIdx: number,
  sParam: number,
  flutterEdge: number,
  auxParam = 0,
): void {
  b.pivots[idx * 3] = px;
  b.pivots[idx * 3 + 1] = py;
  b.pivots[idx * 3 + 2] = pz;
  b.skins[idx * 4] = chainIdx;
  b.skins[idx * 4 + 1] = sParam;
  b.skins[idx * 4 + 2] = flutterEdge;
  b.skins[idx * 4 + 3] = auxParam;
}

function finalizeGeometry(b: MeshBuilder): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(b.positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(b.normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(b.uvs, 2));
  geo.setAttribute("aFloraPart", new THREE.Float32BufferAttribute(b.parts, 2));
  geo.setAttribute("aFloraPivot", new THREE.Float32BufferAttribute(b.pivots, 3));
  geo.setAttribute("aFloraSkin", new THREE.Float32BufferAttribute(b.skins, 4));
  geo.setIndex(b.indices);
  geo.computeBoundingSphere();
  return geo;
}

function addQuad(
  b: MeshBuilder,
  p00: [number, number, number],
  p10: [number, number, number],
  p01: [number, number, number],
  p11: [number, number, number],
  norm: [number, number, number],
  partKind: number,
  partIndex: number,
): void {
  const a = pushVertex(b, p00[0], p00[1], p00[2], norm[0], norm[1], norm[2], 0, 0, partKind, partIndex);
  const c = pushVertex(b, p10[0], p10[1], p10[2], norm[0], norm[1], norm[2], 1, 0, partKind, partIndex);
  const d = pushVertex(b, p01[0], p01[1], p01[2], norm[0], norm[1], norm[2], 0, 1, partKind, partIndex);
  const e = pushVertex(b, p11[0], p11[1], p11[2], norm[0], norm[1], norm[2], 1, 1, partKind, partIndex);
  b.indices.push(a, c, d, c, e, d);
}

function addCuppedBlossom(
  b: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  radius: number,
  spinYaw: number,
  partKind: number,
  partIndex: number,
): void {
  const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
  const ax = dirX / dLen;
  const ay = dirY / dLen;
  const az = dirZ / dLen;
  const upX = Math.abs(ay) < 0.9 ? 0 : 1;
  const upY = Math.abs(ay) < 0.9 ? 1 : 0;
  const upZ = 0;
  let t1x = upY * az - upZ * ay;
  let t1y = upZ * ax - upX * az;
  let t1z = upX * ay - upY * ax;
  const t1l = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1l;
  t1y /= t1l;
  t1z /= t1l;
  const t2x = ay * t1z - az * t1y;
  const t2y = az * t1x - ax * t1z;
  const t2z = ax * t1y - ay * t1x;

  // Raised golden stamen dome at center (`uv.y = 0.02..0.08`).
  const apex = pushVertex(b, cx + ax * radius * 0.18, cy + ay * radius * 0.18, cz + az * radius * 0.18, ax, ay, az, 0.5, 0.02, partKind, partIndex);
  const stRing: number[] = [];
  for (let s = 0; s <= 5; s++) {
    const ph = spinYaw + (s / 5) * Math.PI * 2;
    const rx = t1x * Math.cos(ph) + t2x * Math.sin(ph);
    const ry = t1y * Math.cos(ph) + t2y * Math.sin(ph);
    const rz = t1z * Math.cos(ph) + t2z * Math.sin(ph);
    stRing.push(
      pushVertex(
        b,
        cx + rx * radius * 0.22 + ax * radius * 0.05,
        cy + ry * radius * 0.22 + ay * radius * 0.05,
        cz + rz * radius * 0.22 + az * radius * 0.05,
        ax * 0.85 + rx * 0.52,
        ay * 0.85 + ry * 0.52,
        az * 0.85 + rz * 0.52,
        0.5,
        0.09,
        partKind,
        partIndex,
      ),
    );
  }
  for (let s = 0; s < 5; s++) b.indices.push(apex, stRing[s], stRing[s + 1]);

  // 5 overlapping 3D cupped petals (`4` triangles each).
  for (let p = 0; p < 5; p++) {
    const ph = spinYaw + p * ((Math.PI * 2) / 5);
    const cp = Math.cos(ph);
    const sp = Math.sin(ph);
    const rx = t1x * cp + t2x * sp;
    const ry = t1y * cp + t2y * sp;
    const rz = t1z * cp + t2z * sp;
    const tx = -t1x * sp + t2x * cp;
    const ty = -t1y * sp + t2y * cp;
    const tz = -t1z * sp + t2z * cp;

    const tw = radius * 0.11;
    const mw = radius * 0.44;
    const tL = pushVertex(b, cx + rx * radius * 0.14 - tx * tw + ax * radius * 0.04, cy + ry * radius * 0.14 - ty * tw + ay * radius * 0.04, cz + rz * radius * 0.14 - tz * tw + az * radius * 0.04, ax * 0.9 - tx * 0.25, ay * 0.9 - ty * 0.25, az * 0.9 - tz * 0.25, 0.32, 0.08, partKind, partIndex);
    const tR = pushVertex(b, cx + rx * radius * 0.14 + tx * tw + ax * radius * 0.04, cy + ry * radius * 0.14 + ty * tw + ay * radius * 0.04, cz + rz * radius * 0.14 + tz * tw + az * radius * 0.04, ax * 0.9 + tx * 0.25, ay * 0.9 + ty * 0.25, az * 0.9 + tz * 0.25, 0.68, 0.08, partKind, partIndex);

    const mDist = radius * 0.62;
    const mCup = radius * 0.28 + (p % 2) * radius * 0.04;
    const wLift = radius * 0.08;
    const mL = pushVertex(b, cx + rx * mDist - tx * mw + ax * (mCup + wLift), cy + ry * mDist - ty * mw + ay * (mCup + wLift), cz + rz * mDist - tz * mw + az * (mCup + wLift), ax * 0.8 + rx * 0.35 - tx * 0.32, ay * 0.8 + ry * 0.35 - ty * 0.32, az * 0.8 + rz * 0.35 - tz * 0.32, 0.0, 0.56, partKind, partIndex);
    const mC = pushVertex(b, cx + rx * mDist + ax * (mCup * 0.82), cy + ry * mDist + ay * (mCup * 0.82), cz + rz * mDist + az * (mCup * 0.82), ax * 0.92 + rx * 0.38, ay * 0.92 + ry * 0.38, az * 0.92 + rz * 0.38, 0.5, 0.56, partKind, partIndex);
    const mR = pushVertex(b, cx + rx * mDist + tx * mw + ax * (mCup + wLift), cy + ry * mDist + ty * mw + ay * (mCup + wLift), cz + rz * mDist + tz * mw + az * (mCup + wLift), ax * 0.8 + rx * 0.35 + tx * 0.32, ay * 0.8 + ry * 0.35 + ty * 0.32, az * 0.8 + rz * 0.35 + tz * 0.32, 1.0, 0.56, partKind, partIndex);

    const tipDist = radius * 1.02;
    const tipH = radius * 0.38 + (p % 2) * radius * 0.04;
    const tip = pushVertex(b, cx + rx * tipDist + ax * tipH, cy + ry * tipDist + ay * tipH, cz + rz * tipDist + az * tipH, ax * 0.72 + rx * 0.68, ay * 0.72 + ry * 0.68, az * 0.72 + rz * 0.68, 0.5, 1.0, partKind, partIndex);

    b.indices.push(tL, mC, mL, tL, tR, mC, tR, mR, mC, mL, mC, tip, mC, mR, tip);
  }
}

function addTubularBell(
  b: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  outX: number,
  outZ: number,
  radius: number,
  len: number,
  partKind: number,
  partIndex: number,
): void {
  const dl = Math.hypot(outX * 0.52, -0.85, outZ * 0.52) || 1;
  const dx = (outX * 0.52) / dl;
  const dy = -0.85 / dl;
  const dz = (outZ * 0.52) / dl;
  let u1x = dy * 0 - dz * 0;
  let u1y = dz * 1 - dx * 0;
  let u1z = dx * 0 - dy * 1;
  if (Math.hypot(u1x, u1y, u1z) < 0.2) {
    u1x = 0;
    u1y = dz;
    u1z = -dy;
  }
  const u1l = Math.hypot(u1x, u1y, u1z) || 1;
  u1x /= u1l;
  u1y /= u1l;
  u1z /= u1l;
  const u2x = dy * u1z - dz * u1y;
  const u2y = dz * u1x - dx * u1z;
  const u2z = dx * u1y - dy * u1x;

  const sides = 6;
  const rings: [number, number][] = [
    [0.0, radius * 0.28],
    [0.52, radius * 0.54],
    [1.0, radius * 0.94],
  ];
  const baseV = b.positions.length / 3;
  for (let r = 0; r < rings.length; r++) {
    const [vt, rr] = rings[r];
    for (let s = 0; s <= sides; s++) {
      const th = (s / sides) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const flare = r === 2 ? 1 + 0.14 * Math.cos(th * 6) : 1;
      const rx = u1x * cs + u2x * sn;
      const ry = u1y * cs + u2y * sn;
      const rz = u1z * cs + u2z * sn;
      pushVertex(
        b,
        cx + dx * len * vt + rx * rr * flare,
        cy + dy * len * vt + ry * rr * flare,
        cz + dz * len * vt + rz * rr * flare,
        rx * 0.92 - dx * 0.35,
        ry * 0.92 - dy * 0.35,
        rz * 0.92 - dz * 0.35,
        s / sides,
        vt,
        partKind,
        partIndex,
      );
    }
  }
  const stride = sides + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < sides; s++) {
      const a = baseV + r * stride + s;
      const c = a + stride;
      b.indices.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
}

/**
 * Cushion (`heather`, `bellHeather`, `bilberry`, `crowberry`, `woodSorrel`, `cistusScrub`, `cloudberry`):
 * Mini gnarled woody root-collar stems (`partKind = 0`) + 48 curved 2-segment V-cambered 3D botanical
 * shoot cards (`partKind = 1`) + 11 perched 3D cupped 5-petal flowers (`partKind = 2`, gated per species).
 */
export function makeCushionGeometry(): THREE.BufferGeometry {
  const b = createBuilder();

  // Compact woody root-litter collar tucked inside the base (`y = -0.015..0.045`, `r <= 0.26`).
  const baseSegs = 10;
  const centerIdx = pushVertex(b, 0, 0.045, 0, 0, 1, 0, 0.5, 0.1, 0, 0.28);
  const rimIdxs: number[] = [];
  for (let s = 0; s <= baseSegs; s++) {
    const th = (s / baseSegs) * Math.PI * 2;
    const rx = Math.cos(th) * 0.26;
    const rz = Math.sin(th) * 0.26;
    rimIdxs.push(pushVertex(b, rx, -0.015, rz, Math.cos(th) * 0.4, 0.9, Math.sin(th) * 0.4, s / baseSegs, 0.02, 0, 0.2));
  }
  for (let s = 0; s < baseSegs; s++) b.indices.push(centerIdx, rimIdxs[s], rimIdxs[s + 1]);

  // 8 gnarled spreading woody shrublet stems (`partKind = 0`) anchoring inner tufts.
  for (let st = 0; st < 8; st++) {
    const az = st * 2.399963 + 0.35;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const px = -sa;
    const pz = ca;
    const reach = 0.44 + (st % 3) * 0.14;
    const topY = 0.28 + (st % 2) * 0.14;
    const hw = 0.032;
    const sx = ca * 0.04;
    const sz = sa * 0.04;
    const ch = st % 4;
    const i0 = pushVertex(b, sx - px * hw, 0.0, sz - pz * hw, ca * 0.3, 0.95, sa * 0.3, 0.42, 0.04, 0, 0.25);
    const i1 = pushVertex(b, sx + px * hw, 0.0, sz + pz * hw, ca * 0.3, 0.95, sa * 0.3, 0.58, 0.04, 0, 0.25);
    const i2 = pushVertex(b, ca * reach * 0.55 - px * hw * 0.7, topY * 0.65, sa * reach * 0.55 - pz * hw * 0.7, ca * 0.5, 0.85, sa * 0.5, 0.44, 0.22, 0, 0.42);
    const i3 = pushVertex(b, ca * reach * 0.55 + px * hw * 0.7, topY * 0.65, sa * reach * 0.55 + pz * hw * 0.7, ca * 0.5, 0.85, sa * 0.5, 0.56, 0.22, 0, 0.42);
    const i4 = pushVertex(b, ca * reach - px * hw * 0.35, topY, sa * reach - pz * hw * 0.35, ca * 0.6, 0.8, sa * 0.6, 0.46, 0.4, 0, 0.62);
    const i5 = pushVertex(b, ca * reach + px * hw * 0.35, topY, sa * reach + pz * hw * 0.35, ca * 0.6, 0.8, sa * 0.6, 0.54, 0.4, 0, 0.62);
    setVertexSkin(b, i0, sx, 0, sz, ch, 0.0, 0);
    setVertexSkin(b, i1, sx, 0, sz, ch, 0.0, 0);
    setVertexSkin(b, i2, sx, 0, sz, ch, 0.22, 0);
    setVertexSkin(b, i3, sx, 0, sz, ch, 0.22, 0);
    setVertexSkin(b, i4, sx, 0, sz, ch, 0.48, 0);
    setVertexSkin(b, i5, sx, 0, sz, ch, 0.48, 0);
    b.indices.push(i0, i1, i2, i1, i3, i2, i2, i3, i4, i3, i5, i4);
  }

  // 48 curved, V-cambered 2-segment 3D shoot cards (`partKind = 1`) clustered across 3 asymmetrical mounds.
  const mounds: [number, number, number][] = [
    [0.0, 0.0, 1.0],
    [0.24, 0.14, 0.82],
    [-0.22, 0.18, 0.78],
  ];
  const cards = 48;
  for (let k = 0; k < cards; k++) {
    const mound = mounds[k % 3];
    const localIdx = Math.floor(k / 3);
    const angle = localIdx * 2.399963 + (k % 3) * 1.1;
    const radF = Math.sqrt((localIdx + 0.35) / Math.ceil(cards / 3));
    const r = (0.06 + 0.62 * radF) * mound[2];
    const baseX = mound[0] + Math.cos(angle) * r;
    const baseZ = mound[1] + Math.sin(angle) * r;
    const baseY = Math.max(0.0, (1 - radF * radF * 0.72) * 0.26 * mound[2]);

    const shootH = (0.56 + (1 - radF * 0.45) * 0.28) * (0.85 + 0.15 * mound[2]);
    const lean = (0.14 + 0.28 * radF) * (k % 2 === 0 ? 1 : 0.82);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const yaw = angle + (k % 2 === 0 ? 0.52 : -0.52);
    const tx = -Math.sin(yaw) * 0.33;
    const tz = Math.cos(yaw) * 0.33;

    const exMid = baseX + dirX * lean * 0.42;
    const ezMid = baseZ + dirZ * lean * 0.42;
    const eyMid = baseY + shootH * 0.56;
    const exTop = baseX + dirX * lean;
    const ezTop = baseZ + dirZ * lean;
    const eyTop = baseY + shootH * 0.96;

    const occBase = 0.24 + 0.28 * radF;
    const occMid = 0.56 + 0.24 * radF;
    const occTip = 0.94 + 0.06 * (1 - radF);

    const nBase: [number, number, number] = [dirX * 0.4, 0.91, dirZ * 0.4];
    const nMid: [number, number, number] = [dirX * 0.55, 0.83, dirZ * 0.55];
    const nTop: [number, number, number] = [dirX * 0.65, 0.76, dirZ * 0.65];

    // 3 vertices per row (left wing, cambered spine, right wing) x 3 vertical steps = 8 triangles per shoot card.
    const ridgeOffset = 0.055;
    const ch = k % 8;
    const r0L = pushVertex(b, baseX - tx * 0.72, baseY, baseZ - tz * 0.72, nBase[0], nBase[1], nBase[2], 0.0, 0.0, 1, occBase);
    const r0C = pushVertex(b, baseX + dirX * ridgeOffset * 0.4, baseY + 0.02, baseZ + dirZ * ridgeOffset * 0.4, nBase[0], nBase[1], nBase[2], 0.5, 0.0, 1, occBase);
    const r0R = pushVertex(b, baseX + tx * 0.72, baseY, baseZ + tz * 0.72, nBase[0], nBase[1], nBase[2], 1.0, 0.0, 1, occBase);

    const r1L = pushVertex(b, exMid - tx, eyMid - 0.02, ezMid - tz, nMid[0], nMid[1], nMid[2], 0.0, 0.52, 1, occMid);
    const r1C = pushVertex(b, exMid + dirX * ridgeOffset, eyMid + 0.025, ezMid + dirZ * ridgeOffset, nMid[0], nMid[1], nMid[2], 0.5, 0.52, 1, occMid);
    const r1R = pushVertex(b, exMid + tx, eyMid - 0.02, ezMid + tz, nMid[0], nMid[1], nMid[2], 1.0, 0.52, 1, occMid);

    const r2L = pushVertex(b, exTop - tx * 0.88, eyTop - 0.025, ezTop - tz * 0.88, nTop[0], nTop[1], nTop[2], 0.0, 1.0, 1, occTip);
    const r2C = pushVertex(b, exTop + dirX * ridgeOffset * 0.6, eyTop + 0.02, ezTop + dirZ * ridgeOffset * 0.6, nTop[0], nTop[1], nTop[2], 0.5, 1.0, 1, occTip);
    const r2R = pushVertex(b, exTop + tx * 0.88, eyTop - 0.025, ezTop + tz * 0.88, nTop[0], nTop[1], nTop[2], 1.0, 1.0, 1, occTip);

    setVertexSkin(b, r0L, baseX, baseY, baseZ, ch, 0.0, 0.0);
    setVertexSkin(b, r0C, baseX, baseY, baseZ, ch, 0.0, 0.0);
    setVertexSkin(b, r0R, baseX, baseY, baseZ, ch, 0.0, 0.0);
    setVertexSkin(b, r1L, baseX, baseY, baseZ, ch, 0.52, 0.65);
    setVertexSkin(b, r1C, baseX, baseY, baseZ, ch, 0.52, 0.0);
    setVertexSkin(b, r1R, baseX, baseY, baseZ, ch, 0.52, 0.65);
    setVertexSkin(b, r2L, baseX, baseY, baseZ, ch, 1.0, 1.0);
    setVertexSkin(b, r2C, baseX, baseY, baseZ, ch, 1.0, 0.3);
    setVertexSkin(b, r2R, baseX, baseY, baseZ, ch, 1.0, 1.0);

    b.indices.push(r0L, r0C, r1L, r0C, r1C, r1L, r0C, r0R, r1C, r0R, r1R, r1C);
    b.indices.push(r1L, r1C, r2L, r1C, r2C, r2L, r1C, r1R, r2C, r1R, r2R, r2C);
  }

  // 11 3D cupped 5-petal flowers (`partKind = 2`, collapsed unless broad flowering cushion like `cistusScrub`).
  for (let fl = 0; fl < 11; fl++) {
    const mound = mounds[fl % 3];
    const ang = fl * 2.399963 + 0.45;
    const radF = 0.24 + 0.62 * ((fl + 0.5) / 11);
    const fx = mound[0] + Math.cos(ang) * radF * 0.62 * mound[2];
    const fz = mound[1] + Math.sin(ang) * radF * 0.62 * mound[2];
    const fy = Math.max(0.28, (0.76 + (1 - radF * 0.4) * 0.24) * mound[2]);
    const flStart = b.positions.length / 3;
    addCuppedBlossom(b, fx, fy, fz, Math.cos(ang) * 0.34, 0.94, Math.sin(ang) * 0.34, 0.115, ang * 1.3, 2, 0.72 + 0.28 * (1 - radF));
    const flEnd = b.positions.length / 3;
    for (let vi = flStart; vi < flEnd; vi++) {
      const uvY = b.uvs[vi * 2 + 1];
      setVertexSkin(b, vi, fx, fy * 0.35, fz, fl % 8, 0.78, uvY > 0.2 ? 0.9 : 0.2);
    }
  }

  return finalizeGeometry(b);
}

/**
 * Rosette (`bracken`, `ladyFern`, `swordFern`, `forestSedge`, `cottonGrassTussock`, `royalFern`, `hartstongueFern`):
 * Embedded scaly rhizome crown & 3 curled croziers (`partKind = 0`) + 15 12-segment S-arching V-cupped 3D fronds (`partKind = 1`).
 */
export function makeRosetteGeometry(): THREE.BufferGeometry {
  const b = createBuilder();

  const crownSides = 10;
  const topVert = pushVertex(b, 0, 0.085, 0, 0, 1, 0, 0.5, 0.12, 0, 0);
  const ringVerts: number[] = [];
  for (let s = 0; s <= crownSides; s++) {
    const th = (s / crownSides) * Math.PI * 2;
    ringVerts.push(pushVertex(b, Math.cos(th) * 0.11, -0.02, Math.sin(th) * 0.11, Math.cos(th) * 0.6, 0.8, Math.sin(th) * 0.6, s / crownSides, 0.02, 0, 0));
  }
  for (let s = 0; s < crownSides; s++) {
    b.indices.push(topVert, ringVerts[s], ringVerts[s + 1]);
  }

  const maxFronds = 15;
  const segs = 12;

  for (let f = 0; f < maxFronds; f++) {
    const h01 = ((f * 7 + 3) % maxFronds) / maxFronds;
    const az = f * 2.399963 + (h01 - 0.5) * 0.2;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const rx = -sa;
    const rz = ca;
    const inner = f < 5;
    const mid = f >= 5 && f < 10;
    const r0 = inner ? 0.055 : mid ? 0.078 : 0.098;
    const y0 = inner ? 0.048 : mid ? 0.032 : 0.018;
    const lift = inner ? 0.96 + 0.12 * h01 : mid ? 0.78 + 0.1 * h01 : 0.56 + 0.08 * h01;
    const reach = inner ? 0.64 + 0.12 * h01 : mid ? 0.88 + 0.14 * h01 : 0.98 + 0.14 * h01;
    const droop = inner ? 0.08 : mid ? 0.18 : 0.28;
    const rollTwist = ((f % 3) - 1) * 0.11;

    const baseStart = b.positions.length / 3;
    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      const dist = r0 + v * reach;
      const archCurve = Math.sin(v * Math.PI * 0.68) * (1 - 0.18 * v);
      const y = Math.max(0.014, y0 + (archCurve - droop * Math.pow(v, 2.2)) * lift);
      const halfW = 0.27 * Math.sin(Math.pow(v, 0.56) * Math.PI * 0.9 + 0.14);
      const foldY = halfW * 0.28;

      const cx = ca * dist;
      const cz = sa * dist;
      const ny = Math.max(0.28, Math.cos(v * 1.1) - v * droop * 0.25);
      const nx = ca * 0.28;
      const nz = sa * 0.28;

      const px0 = ca * r0;
      const pz0 = sa * r0;
      const iL = pushVertex(b, cx - rx * halfW, y + foldY - rollTwist * v, cz - rz * halfW, nx - rx * 0.42, ny, nz - rz * 0.42, 0, v, 1, f);
      const iC = pushVertex(b, cx, y, cz, nx, ny + 0.3, nz, 0.5, v, 1, f);
      const iR = pushVertex(b, cx + rx * halfW, y + foldY + rollTwist * v, cz + rz * halfW, nx + rx * 0.42, ny, nz + rz * 0.42, 1, v, 1, f);
      const edgeW = s === 0 ? 0 : Math.min(1, 0.25 + v * 0.85);
      setVertexSkin(b, iL, px0, y0, pz0, f, v, edgeW);
      setVertexSkin(b, iC, px0, y0, pz0, f, v, s === 0 ? 0 : 0.15);
      setVertexSkin(b, iR, px0, y0, pz0, f, v, edgeW);
    }

    for (let s = 0; s < segs; s++) {
      const r0Idx = baseStart + s * 3;
      const r1Idx = r0Idx + 3;
      b.indices.push(r0Idx, r0Idx + 1, r1Idx, r0Idx + 1, r1Idx + 1, r1Idx);
      b.indices.push(r0Idx + 1, r0Idx + 2, r1Idx + 1, r0Idx + 2, r1Idx + 2, r1Idx + 1);
    }
  }

  return finalizeGeometry(b);
}

/**
 * Forb (`bluebell`, `woodAnemone`, `ramsons`, `foxglove`, `woodSorrel`, `cloudberry`):
 * 10 arched 3-segment veined basal leaves (`partKind = 0`) + 3 4-segment arching stalks (`partKind = 1`)
 * + 9 true 3D cupped 5-petal blossoms (`partKind = 2`) + 12 true 3D hanging bells (`partKind = 3`).
 */
export function makeForbGeometry(): THREE.BufferGeometry {
  const b = createBuilder();

  for (let l = 0; l < 10; l++) {
    const az = (l / 10) * Math.PI * 2 + 0.25;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const rx = -sa * 0.24;
    const rz = ca * 0.24;
    const reach = l % 2 === 0 ? 0.94 : 0.78;

    const i0 = pushVertex(b, -rx * 0.45, -0.01, -rz * 0.45, ca * 0.2, 0.98, sa * 0.2, 0.2, 0, 0, 0);
    const i1 = pushVertex(b, rx * 0.45, -0.01, rz * 0.45, ca * 0.2, 0.98, sa * 0.2, 0.8, 0, 0, 0);
    const i2 = pushVertex(b, ca * reach * 0.52 - rx, 0.25, sa * reach * 0.52 - rz, ca * 0.3, 0.95, sa * 0.3, 0, 0.52, 0, 0);
    const i3 = pushVertex(b, ca * reach * 0.52 + rx, 0.25, sa * reach * 0.52 + rz, ca * 0.3, 0.95, sa * 0.3, 1, 0.52, 0, 0);
    const i4 = pushVertex(b, ca * reach - rx * 0.42, 0.14, sa * reach - rz * 0.42, ca * 0.45, 0.89, sa * 0.45, 0.12, 1, 0, 0);
    const i5 = pushVertex(b, ca * reach + rx * 0.42, 0.14, sa * reach + rz * 0.42, ca * 0.45, 0.89, sa * 0.45, 0.88, 1, 0, 0);
    setVertexSkin(b, i0, 0, 0, 0, l, 0.0, 0);
    setVertexSkin(b, i1, 0, 0, 0, l, 0.0, 0);
    setVertexSkin(b, i2, 0, 0, 0, l, 0.28, 0.55);
    setVertexSkin(b, i3, 0, 0, 0, l, 0.28, 0.55);
    setVertexSkin(b, i4, 0, 0, 0, l, 0.52, 0.75);
    setVertexSkin(b, i5, 0, 0, 0, l, 0.52, 0.75);
    b.indices.push(i0, i1, i2, i1, i3, i2, i2, i3, i4, i3, i5, i4);
  }

  for (let st = 0; st < 3; st++) {
    const az = st * 2.1 + 0.4;
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const rx = -dirZ * 0.03;
    const rz = dirX * 0.03;
    const maxH = st === 0 ? 1.0 : st === 1 ? 0.88 : 0.78;
    const maxLean = st === 0 ? 0.24 : 0.34;
    const segs = 4;

    const stStart = b.positions.length / 3;
    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      const lx = dirX * Math.pow(v, 1.5) * maxLean;
      const lz = dirZ * Math.pow(v, 1.5) * maxLean;
      const y = maxH * v;
      const w = 1 - 0.55 * v;
      const ia = pushVertex(b, lx - rx * w, y, lz - rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 0, v, 1, st);
      const ib = pushVertex(b, lx + rx * w, y, lz + rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 1, v, 1, st);
      setVertexSkin(b, ia, 0, 0, 0, st, v, v * 0.2);
      setVertexSkin(b, ib, 0, 0, 0, st, v, v * 0.2);
    }
    for (let s = 0; s < segs; s++) {
      const a = stStart + s * 2;
      b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }

    // 3 open 3D cupped blossoms (`partKind = 2`) clustered at stalk summit (`woodAnemone`, `ramsons`, `woodSorrel`, `cloudberry`).
    for (let fl = 0; fl < 3; fl++) {
      const vt = fl === 0 ? 1.0 : fl === 1 ? 0.91 : 0.85;
      const side = fl === 0 ? 0 : fl === 1 ? 1 : -1;
      const fx = dirX * Math.pow(vt, 1.5) * maxLean - dirZ * side * 0.14;
      const fz = dirZ * Math.pow(vt, 1.5) * maxLean + dirX * side * 0.14;
      const fy = maxH * vt + (fl === 0 ? 0.02 : -0.02);
      const flStart = b.positions.length / 3;
      addCuppedBlossom(b, fx, fy, fz, dirX * 0.3 + -dirZ * side * 0.25, 0.92, dirZ * 0.3 + dirX * side * 0.25, fl === 0 ? 0.21 : 0.17, az + fl * 1.1, 2, st);
      const flEnd = b.positions.length / 3;
      for (let vi = flStart; vi < flEnd; vi++) {
        const uvY = b.uvs[vi * 2 + 1];
        setVertexSkin(b, vi, 0, 0, 0, st, vt, uvY > 0.2 ? 0.95 : 0.25);
      }
    }

    // 4 sculpted 3D pendulous bells (`partKind = 3`) hung along the upper arching raceme (`bluebell`, `foxglove`).
    for (let bl = 0; bl < 4; bl++) {
      const vt = 0.52 + bl * 0.135;
      const sideA = az + (bl % 2 === 0 ? 0.65 : -0.65);
      const bx = dirX * Math.pow(vt, 1.5) * maxLean + Math.cos(sideA) * 0.08;
      const bz = dirZ * Math.pow(vt, 1.5) * maxLean + Math.sin(sideA) * 0.08;
      const by = maxH * vt;
      const blStart = b.positions.length / 3;
      addTubularBell(b, bx, by, bz, Math.cos(sideA), Math.sin(sideA), 0.11 - bl * 0.01, 0.22 - bl * 0.02, 3, st);
      const blEnd = b.positions.length / 3;
      for (let vi = blStart; vi < blEnd; vi++) {
        const uvY = b.uvs[vi * 2 + 1];
        setVertexSkin(b, vi, bx, by, bz, st, vt, uvY * 0.4, 0.5 + uvY * 0.5);
      }
    }
  }

  return finalizeGeometry(b);
}

/**
 * Fungi (`flyAgaric`, `chanterelle`, `boletus`, `inkcap`):
 * Sculpted bulbous-base 24-sided stipes (`partKind = 0`), vaulted 3-ring radial gill/pore hymenium
 * (`partKind = 2`), and 9-ring organic scalloped pileus caps (`partKind = 1`).
 */
export function makeFungiGeometry(): THREE.BufferGeometry {
  const b = createBuilder();
  const bodies: [number, number, number][] = [
    [0, 0, 1.0],
    [0.5, 0.34, 0.68],
    [-0.44, 0.42, 0.5],
  ];
  const sides = 24;
  const stride = sides + 1;

  for (let m = 0; m < bodies.length; m++) {
    const [ox, oz, s] = bodies[m];
    const stipeH = 0.68 * s;
    const rBot = 0.145 * s;
    const rTop = 0.088 * s;
    const curveX = (m === 0 ? 0.045 : m === 1 ? 0.11 : -0.095) * s;
    const tiltZ = (m === 1 ? 0.04 : m === 2 ? -0.04 : 0.015) * s;

    const stipeBase = b.positions.length / 3;
    const sRings = 6;
    for (let row = 0; row <= sRings; row++) {
      const vt = row / sRings;
      const y = -0.04 + vt * (stipeH + 0.04);
      // Swollen volva/basal bulb near soil (vt < 0.36) tapering gently into slightly flared sub-cap apex.
      const bulb = vt < 0.36 ? Math.sin((vt / 0.36) * Math.PI) * 0.042 * s : 0;
      const apexFlare = vt > 0.78 ? Math.pow((vt - 0.78) / 0.22, 1.6) * 0.016 * s : 0;
      const rrBase = rBot + (rTop - rBot) * Math.pow(vt, 0.75) + bulb + apexFlare;
      const cxOff = curveX * Math.sin(vt * Math.PI * 0.85);
      const czOff = tiltZ * Math.sin(vt * Math.PI * 0.75);
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const cx = Math.cos(th);
        const cz = Math.sin(th);
        const flute = 1 + 0.055 * Math.sin(th * 8 + vt * 2.5 + m);
        const rr = rrBase * flute;
        const vi = pushVertex(b, ox + cxOff + cx * rr, y, oz + czOff + cz * rr, cx, 0.08 - vt * 0.04, cz, i / sides, vt, 0, m);
        setVertexSkin(b, vi, ox, 0, oz, m, vt * 0.35, 0);
      }
    }
    for (let row = 0; row < sRings; row++) {
      for (let i = 0; i < sides; i++) {
        const a = stipeBase + row * stride + i;
        const c = a + stride;
        b.indices.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }

    const capApexX = ox + curveX * 0.54;
    const capApexZ = oz + tiltZ * 0.54;
    // 3-ring vaulted concave gill/pore hymenium arched cleanly under cap rim.
    const gillBase = b.positions.length / 3;
    const gillRings = 3;
    for (let r = 0; r <= gillRings; r++) {
      const gt = r / gillRings;
      const rr = rTop * 0.92 + (0.57 * s - rTop * 0.92) * gt;
      const vaultArch = Math.sin(gt * Math.PI) * 0.032 * s;
      const gyBase = stipeH - 0.01 * s - 0.036 * s * gt + vaultArch;
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const gillPleat = Math.sin(th * sides) * 0.004 * s * Math.sin(gt * Math.PI);
        const rimWave = gt > 0.7 ? (gt - 0.7) * 0.08 * s * Math.sin(th * 3 + m * 1.4) : 0;
        const gi = pushVertex(
          b,
          capApexX + Math.cos(th) * rr,
          gyBase + gillPleat + rimWave,
          capApexZ + Math.sin(th) * rr,
          Math.cos(th) * 0.28,
          -0.95,
          Math.sin(th) * 0.28,
          gt,
          i / sides,
          2,
          m,
        );
        setVertexSkin(b, gi, ox, 0, oz, m, 0.35, gt * 0.15);
      }
    }
    for (let r = 0; r < gillRings; r++) {
      for (let i = 0; i < sides; i++) {
        const a = gillBase + r * stride + i;
        const c = a + stride;
        b.indices.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }

    // 9-ring organic pileus cap with multi-harmonic margin scallop, snail-nibble notch, and tucked lip.
    const capBase = b.positions.length / 3;
    const rings = 9;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const rimFactor = Math.max(0, t - 0.45);
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const cx = Math.cos(th);
        const cz = Math.sin(th);
        const scallop =
          rimFactor * 0.075 * s * (0.65 * Math.sin(th * 3 + m * 1.4) + 0.35 * Math.cos(th * 7 - m * 2.1));
        const notch = m === 0 && t > 0.72 ? Math.exp(-Math.pow((th - 1.1) / 0.28, 2)) * 0.065 * s : 0;
        const capR = Math.max(0.002, 0.585 * s * Math.sin(t * Math.PI * 0.5) + scallop * 0.48 - notch);
        const capY =
          stipeH + 0.35 * s * Math.cos(t * Math.PI * 0.5) - 0.055 * s * Math.pow(t, 1.3) + scallop;
        const ci = pushVertex(
          b,
          capApexX + cx * capR,
          capY,
          capApexZ + cz * capR,
          cx * Math.sin(t * 1.32),
          Math.cos(t * 1.08),
          cz * Math.sin(t * 1.32),
          t,
          i / sides,
          1,
          m,
        );
        setVertexSkin(b, ci, ox, 0, oz, m, 0.35, t * 0.28);
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < sides; i++) {
        const a = capBase + r * stride + i;
        const c = a + stride;
        b.indices.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
  }

  return finalizeGeometry(b);
}

/**
 * Deadwood (`nurseLog`):
 * 26x20 ground-bedded, fluted & slab-barked decaying prostrate trunk (`partKind = 0`),
 * recessed jagged hollow rot end-cones (`partKind = 2`), and 4 3D broken snags (`partKind = 1`).
 */
export function makeDeadwoodGeometry(): THREE.BufferGeometry {
  const b = createBuilder();
  const lenSteps = 26;
  const radSteps = 20;
  const start = b.positions.length / 3;

  const evalSpine = (u: number) => ({
    x: -1 + u * 2,
    y: 0.24 + 0.045 * Math.sin(u * Math.PI),
    z: 0.055 * Math.sin(u * Math.PI * 1.35),
    taper: 1.08 - 0.32 * u + (u < 0.22 ? 0.22 * Math.pow(1 - u / 0.22, 2) : 0),
  });

  for (let i = 0; i <= lenSteps; i++) {
    const u = i / lenSteps;
    const sp = evalSpine(u);
    const endDist = Math.min(u, 1 - u);
    const splinterAmp = Math.max(0, 1 - endDist / 0.14);
    for (let j = 0; j <= radSteps; j++) {
      const th = (j / radSteps) * Math.PI * 2;
      const ny = Math.sin(th);
      const nz = Math.cos(th);
      const furrow =
        1 +
        0.13 * Math.sin(th * 7 + u * 5.2) +
        0.07 * Math.cos(th * 4 - u * 6.5) +
        0.04 * Math.sin(th * 13 + u * 9.1);
      const flatBelly = ny < -0.15 ? 1 + (ny + 0.15) * 0.42 : 1.0;
      const dorsalRot = ny > 0.75 ? 1 - (ny - 0.75) * 0.22 * (0.5 + 0.5 * Math.sin(u * 14)) : 1.0;
      const r = 0.46 * sp.taper * furrow * flatBelly * dorsalRot;
      const xSplinter = splinterAmp * (u < 0.5 ? -1 : 1) * 0.095 * (Math.sin(th * 5 + 0.6) * Math.cos(th * 3));
      const py = Math.max(-0.06, sp.y + ny * r * (ny < 0 ? 0.74 : 1.0));
      pushVertex(b, sp.x + xSplinter, py, sp.z + nz * r, xSplinter * 0.8, ny, nz, u, j / radSteps, 0, 0);
    }
  }
  const stride = radSteps + 1;
  for (let i = 0; i < lenSteps; i++) {
    for (let j = 0; j < radSteps; j++) {
      const a = start + i * stride + j;
      const c = a + stride;
      b.indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }

  for (const endX of [-1, 1]) {
    const sp = evalSpine(endX < 0 ? 0 : 1);
    const rEnd = endX < 0 ? 0.49 : 0.34;
    const hollowDepth = endX < 0 ? 0.24 : 0.18;
    const center = pushVertex(b, endX - endX * hollowDepth, sp.y - 0.02, sp.z, endX * 0.4, 0.2, 0, 0.5, 0.5, 2, 0);
    const ring: number[] = [];
    for (let j = 0; j <= radSteps; j++) {
      const th = (j / radSteps) * Math.PI * 2;
      const ny = Math.sin(th);
      const nz = Math.cos(th);
      const radMod = rEnd * (0.9 + 0.14 * Math.sin(th * 7 + (endX < 0 ? 0 : 1.7)));
      const xSplint = endX + endX * 0.095 * (Math.sin(th * 5 + 0.6) * Math.cos(th * 3));
      const ry = Math.max(-0.05, sp.y + ny * radMod * (ny < 0 ? 0.74 : 1.0));
      ring.push(
        pushVertex(
          b,
          xSplint,
          ry,
          sp.z + nz * radMod,
          endX * 0.7,
          ny * 0.4,
          nz * 0.4,
          0.5 + Math.cos(th) * 0.5,
          0.5 + Math.sin(th) * 0.5,
          2,
          0,
        ),
      );
    }
    for (let j = 0; j < radSteps; j++) {
      if (endX < 0) b.indices.push(center, ring[j + 1], ring[j]);
      else b.indices.push(center, ring[j], ring[j + 1]);
    }
  }

  const snags: [number, number, number, number][] = [
    [-0.48, 0.78, 0.36, 0.14],
    [0.06, 0.72, -0.32, -0.1],
    [0.42, 0.64, 0.28, 0.12],
    [0.74, 0.54, -0.22, 0.08],
  ];
  const sSides = 5;
  for (const [ux, topY, tipZ, tiltX] of snags) {
    const sp = evalSpine((ux + 1) * 0.5);
    const bx = ux;
    const by = sp.y + 0.26 * sp.taper;
    const bz = sp.z + (tipZ >= 0 ? 0.12 : -0.12);
    const tipX = bx + tiltX;
    const baseRing: number[] = [];
    const midRing: number[] = [];
    for (let s = 0; s <= sSides; s++) {
      const th = (s / sSides) * Math.PI * 2;
      const cx = Math.cos(th);
      const cz = Math.sin(th);
      baseRing.push(pushVertex(b, bx + cx * 0.065, by, bz + cz * 0.065, cx, 0.35, cz, s / sSides, 0, 1, 0));
      midRing.push(
        pushVertex(
          b,
          tipX + cx * 0.032,
          topY - Math.sin(th * 2) * 0.03,
          bz + tipZ + cz * 0.032,
          cx,
          0.55,
          cz,
          s / sSides,
          1,
          1,
          0,
        ),
      );
    }
    for (let s = 0; s < sSides; s++) {
      const a0 = baseRing[s];
      const a1 = baseRing[s + 1];
      const b0 = midRing[s];
      const b1 = midRing[s + 1];
      b.indices.push(a0, a1, b0, a1, b1, b0);
    }
  }

  return finalizeGeometry(b);
}

export function makeBracketGeometry(): THREE.BufferGeometry {
  const b = createBuilder();
  const shelves: [number, number, number, number][] = [
    [0, 0, 0, 1.0],
    [0.26, 0.34, -0.03, 0.74],
    [-0.24, -0.28, -0.02, 0.6],
    [0.14, -0.44, 0.02, 0.48],
  ];
  const azSegs = 14;

  for (let m = 0; m < shelves.length; m++) {
    const [ox, oy, oz, s] = shelves[m];
    const halfW = 0.9 * s;
    const depth = 0.95 * s;
    const thick = 0.36 * s;

    const topCenter = pushVertex(b, ox, oy + thick * 0.42, oz, 0, 0.92, 0.38, 0, 0.5, 1, m);
    const botCenter = pushVertex(b, ox, oy - thick * 0.14, oz, 0, -1, 0, 0, 0.5, 0, m);

    const topRim: number[] = [];
    const botRim: number[] = [];
    for (let i = 0; i <= azSegs; i++) {
      const u = i / azSegs;
      const th = (u - 0.5) * Math.PI * 0.96;
      const wave = 1 + 0.08 * Math.sin(u * Math.PI * 5 + m);
      const x = ox + Math.sin(th) * halfW * wave;
      const z = oz + Math.cos(th) * depth * wave;
      const midZ = oz + Math.cos(th) * depth * 0.56;
      const midX = ox + Math.sin(th) * halfW * 0.56;
      const topMid = pushVertex(b, midX, oy + thick * 0.56, midZ, Math.sin(th) * 0.25, 0.94, Math.cos(th) * 0.25, 0.52, u, 1, m);
      const topOut = pushVertex(b, x, oy + thick * 0.06, z, Math.sin(th) * 0.58, 0.52, Math.cos(th) * 0.62, 1, u, 1, m);
      const botOut = pushVertex(b, x, oy - thick * 0.08, z, 0, -1, 0, 1, u, 0, m);
      topRim.push(topMid, topOut);
      botRim.push(botOut);
    }

    for (let i = 0; i < azSegs; i++) {
      const m0 = topRim[i * 2];
      const o0 = topRim[i * 2 + 1];
      const m1 = topRim[(i + 1) * 2];
      const o1 = topRim[(i + 1) * 2 + 1];
      b.indices.push(topCenter, m0, m1, m0, o0, o1, m0, o1, m1);
      b.indices.push(botCenter, botRim[i + 1], botRim[i]);
    }
  }

  return finalizeGeometry(b);
}

export function makeEpiphyteGeometry(): THREE.BufferGeometry {
  const b = createBuilder();

  const count = 18;
  for (let k = 0; k < count; k++) {
    const t = k / (count - 1);
    const y0 = -0.5 + t * 0.86;
    const y1 = y0 + 0.32;
    const az = Math.sin(k * 2.15 + 0.4) * 1.05;
    const cx = Math.sin(az) * 0.24;
    const cz = Math.cos(az) * 0.14;
    const hw = 0.42;
    const rx = Math.cos(az) * hw;
    const rz = -Math.sin(az) * hw;
    const tilt = 0.16;

    const startV = b.positions.length / 3;
    addQuad(
      b,
      [cx - rx, y0, cz - rz],
      [cx + rx, y0, cz + rz],
      [cx - rx + Math.sin(az) * tilt, y1, cz - rz + Math.cos(az) * tilt],
      [cx + rx + Math.sin(az) * tilt, y1, cz + rz + Math.cos(az) * tilt],
      [Math.sin(az), 0.24, Math.cos(az)],
      1,
      k,
    );
    setVertexSkin(b, startV + 0, cx, y0, cz, k % 6, 0.0, 0.0);
    setVertexSkin(b, startV + 1, cx, y0, cz, k % 6, 0.0, 0.0);
    setVertexSkin(b, startV + 2, cx, y0, cz, k % 6, 1.0, 1.0);
    setVertexSkin(b, startV + 3, cx, y0, cz, k % 6, 1.0, 1.0);
  }

  return finalizeGeometry(b);
}

/** Build the parametric template `BufferGeometry` for any `FloraArchetype`. */
export function makeArchetypeGeometry(archetype: FloraArchetype): THREE.BufferGeometry {
  switch (archetype) {
    case "cushion":
      return makeCushionGeometry();
    case "rosette":
      return makeRosetteGeometry();
    case "forb":
      return makeForbGeometry();
    case "fungi":
      return makeFungiGeometry();
    case "deadwood":
      return makeDeadwoodGeometry();
    case "bracket":
      return makeBracketGeometry();
    case "epiphyte":
      return makeEpiphyteGeometry();
  }
}
