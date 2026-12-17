// Shared CPU parametric mesh builder primitives for `webgpu-flora` (`geometry.ts` and `grow.ts`).

import * as THREE from "three/webgpu";
import { bakeFloraVertexAo } from "./ao.ts";
import { type FloraQualityTier } from "./presets.ts";
import { type FloraArchetype } from "./species.ts";

export interface MeshBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  parts: number[];
  pivots: number[];
  skins: number[];
  indices: number[];
  yAspect: number;
  xAspect: number;
  archetype: FloraArchetype;
  form: number;
  tier: 0 | 1;
  quality: FloraQualityTier;
}

export function qualityIndex(q: FloraQualityTier): 0 | 1 | 2 | 3 {
  return q === "low" ? 0 : q === "medium" ? 1 : q === "hero" ? 3 : 2;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clampInt(v: number, lo: number, hi: number): number {
  return Math.round(clamp(v, lo, hi));
}

export function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function jitter(variant: number, salt: number): number {
  return hash01(variant * 97.13 + salt * 17.31) * 2 - 1;
}

export function createBuilder(
  yAspect = 1,
  xAspect = 1,
  archetype: FloraArchetype = "cushion",
  form = 0,
  tier: 0 | 1 = 0,
  quality: FloraQualityTier = "high",
): MeshBuilder {
  return { positions: [], normals: [], uvs: [], parts: [], pivots: [], skins: [], indices: [], yAspect, xAspect, archetype, form, tier, quality };
}

export function pushVertex(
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
  const nxx = nx * b.xAspect;
  const nyy = ny * b.yAspect;
  const len = Math.hypot(nxx, nyy, nz) || 1;
  b.positions.push(x, y, z);
  b.normals.push(nxx / len, nyy / len, nz / len);
  b.uvs.push(u, v);
  b.parts.push(partKind, partIndex);
  b.pivots.push(0, 0, 0);
  b.skins.push(0, 0, 0, 0);
  return idx;
}

export function setVertexSkin(
  b: MeshBuilder,
  idx: number,
  px: number,
  py: number,
  pz: number,
  chainIdx: number,
  sParam: number,
  flutterEdge: number,
  auxParam = 0,
  clampParams = true,
): void {
  b.pivots[idx * 3] = px;
  b.pivots[idx * 3 + 1] = py;
  b.pivots[idx * 3 + 2] = pz;
  b.skins[idx * 4] = chainIdx;
  b.skins[idx * 4 + 1] = clampParams ? clamp(sParam, 0, 1) : sParam;
  b.skins[idx * 4 + 2] = clampParams ? clamp(flutterEdge, 0, 1) : flutterEdge;
  b.skins[idx * 4 + 3] = clampParams ? clamp(auxParam, 0, 1) : auxParam;
}

export function finalizeGeometry(b: MeshBuilder): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const ao = bakeFloraVertexAo({
    positions: b.positions,
    normals: b.normals,
    parts: b.parts,
    indices: b.indices,
    yAspect: b.yAspect,
    xAspect: b.xAspect,
    archetype: b.archetype,
    form: b.form,
    tier: b.tier,
    quality: b.quality,
  });
  geo.setAttribute("position", new THREE.Float32BufferAttribute(b.positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(b.normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(b.uvs, 2));
  geo.setAttribute("aFloraPart", new THREE.Float32BufferAttribute(b.parts, 2));
  geo.setAttribute("aFloraPivot", new THREE.Float32BufferAttribute(b.pivots, 3));
  geo.setAttribute("aFloraSkin", new THREE.Float32BufferAttribute(b.skins, 4));
  geo.setAttribute("aFloraAo", new THREE.Float32BufferAttribute(ao, 4));
  geo.setIndex(b.indices);
  geo.computeBoundingSphere();
  return geo;
}

export function addQuad(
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

export function addCuppedBlossom(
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
  petalCount = 5,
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

  // Raised golden stamen boss at center (`uv.y = 0.02..0.09`).
  const invY = 1 / b.yAspect;
  const apex = pushVertex(b, cx + ax * radius * 0.2, cy + ay * radius * 0.2 * invY, cz + az * radius * 0.2, ax, ay, az, 0.5, 0.02, partKind, partIndex);
  const stRing: number[] = [];
  const stSides = Math.max(5, petalCount);
  for (let s = 0; s <= stSides; s++) {
    const ph = spinYaw + (s / stSides) * Math.PI * 2;
    const rx = t1x * Math.cos(ph) + t2x * Math.sin(ph);
    const ry = t1y * Math.cos(ph) + t2y * Math.sin(ph);
    const rz = t1z * Math.cos(ph) + t2z * Math.sin(ph);
    stRing.push(
      pushVertex(
        b,
        cx + rx * radius * 0.22 + ax * radius * 0.055,
        cy + (ry * radius * 0.22 + ay * radius * 0.055) * invY,
        cz + rz * radius * 0.22 + az * radius * 0.055,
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
  for (let s = 0; s < stSides; s++) b.indices.push(apex, stRing[s], stRing[s + 1]);

  // Overlapping 3D cupped & crinkled petals / tepals (`5` for Cistus/Oxalis, `6` for Wood Anemone/Ramsons).
  // Uses a 3-vertex rounded outer margin (`tipL/tipC/tipR`) so wide obovate photographic scans never pinch at the tip.
  const widthScale = petalCount >= 6 ? 0.84 : 1.04;
  for (let p = 0; p < petalCount; p++) {
    const ph = spinYaw + p * ((Math.PI * 2) / petalCount);
    const cp = Math.cos(ph);
    const sp = Math.sin(ph);
    const rx = t1x * cp + t2x * sp;
    const ry = t1y * cp + t2y * sp;
    const rz = t1z * cp + t2z * sp;
    const tx = -t1x * sp + t2x * cp;
    const ty = -t1y * sp + t2y * cp;
    const tz = -t1z * sp + t2z * cp;

    const tw = radius * 0.11 * widthScale;
    const mw = radius * 0.44 * widthScale;
    const ew = radius * 0.36 * widthScale;
    const tL = pushVertex(b, cx + rx * radius * 0.14 - tx * tw + ax * radius * 0.04, cy + (ry * radius * 0.14 - ty * tw + ay * radius * 0.04) * invY, cz + rz * radius * 0.14 - tz * tw + az * radius * 0.04, ax * 0.9 - tx * 0.25, ay * 0.9 - ty * 0.25, az * 0.9 - tz * 0.25, 0.34, 0.08, partKind, partIndex);
    const tR = pushVertex(b, cx + rx * radius * 0.14 + tx * tw + ax * radius * 0.04, cy + (ry * radius * 0.14 + ty * tw + ay * radius * 0.04) * invY, cz + rz * radius * 0.14 + tz * tw + az * radius * 0.04, ax * 0.9 + tx * 0.25, ay * 0.9 + ty * 0.25, az * 0.9 + tz * 0.25, 0.66, 0.08, partKind, partIndex);

    const mDist = radius * 0.62;
    const mCup = radius * 0.27 + (p % 2) * radius * 0.04;
    const wLift = radius * 0.08;
    const mL = pushVertex(b, cx + rx * mDist - tx * mw + ax * (mCup + wLift), cy + (ry * mDist - ty * mw + ay * (mCup + wLift)) * invY, cz + rz * mDist - tz * mw + az * (mCup + wLift), ax * 0.8 + rx * 0.35 - tx * 0.32, ay * 0.8 + ry * 0.35 - ty * 0.32, az * 0.8 + rz * 0.35 - tz * 0.32, 0.04, 0.56, partKind, partIndex);
    const mC = pushVertex(b, cx + rx * mDist + ax * (mCup * 0.78), cy + (ry * mDist + ay * (mCup * 0.78)) * invY, cz + rz * mDist + az * (mCup * 0.78), ax * 0.92 + rx * 0.38, ay * 0.92 + ry * 0.38, az * 0.92 + rz * 0.38, 0.5, 0.56, partKind, partIndex);
    const mR = pushVertex(b, cx + rx * mDist + tx * mw + ax * (mCup + wLift), cy + (ry * mDist + ty * mw + ay * (mCup + wLift)) * invY, cz + rz * mDist + tz * mw + az * (mCup + wLift), ax * 0.8 + rx * 0.35 + tx * 0.32, ay * 0.8 + ry * 0.35 + ty * 0.32, az * 0.8 + rz * 0.35 + tz * 0.32, 0.96, 0.56, partKind, partIndex);

    const tipDist = radius * 1.04;
    const rimDist = radius * 0.95;
    const tipH = radius * 0.35 + (p % 2) * radius * 0.04;
    const crinkle = (p % 2 === 0 ? 1 : -1) * radius * 0.025;
    const tipL = pushVertex(b, cx + rx * rimDist - tx * ew + ax * (tipH + crinkle), cy + (ry * rimDist - ty * ew + ay * (tipH + crinkle)) * invY, cz + rz * rimDist - tz * ew + az * (tipH + crinkle), ax * 0.72 + rx * 0.62 - tx * 0.24, ay * 0.72 + ry * 0.62 - ty * 0.24, az * 0.72 + rz * 0.62 - tz * 0.24, 0.14, 0.96, partKind, partIndex);
    const tipC = pushVertex(b, cx + rx * tipDist + ax * (tipH - crinkle * 0.4), cy + (ry * tipDist + ay * (tipH - crinkle * 0.4)) * invY, cz + rz * tipDist + az * (tipH - crinkle * 0.4), ax * 0.72 + rx * 0.68, ay * 0.72 + ry * 0.68, az * 0.72 + rz * 0.68, 0.5, 0.98, partKind, partIndex);
    const tipR = pushVertex(b, cx + rx * rimDist + tx * ew + ax * (tipH + crinkle), cy + (ry * rimDist + ty * ew + ay * (tipH + crinkle)) * invY, cz + rz * rimDist + tz * ew + az * (tipH + crinkle), ax * 0.72 + rx * 0.62 + tx * 0.24, ay * 0.72 + ry * 0.62 + ty * 0.24, az * 0.72 + rz * 0.62 + tz * 0.24, 0.86, 0.96, partKind, partIndex);

    b.indices.push(
      tL, mC, mL, tL, tR, mC, tR, mR, mC,
      mL, mC, tipL, mC, tipC, tipL, mC, tipR, tipC, mC, mR, tipR,
    );
  }
}
