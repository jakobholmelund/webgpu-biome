// CPU parametric botanical 3D geometries (`v5`) for all seven `webgpu-flora` archetypes.
// Supports 4 quality tiers (`low | medium | high | hero`), seeded variants, 2-tier LOD (`tier = 0 | 1`),
// strict unit normals, and CPU-baked ray-cast vertex AO + bent normals (`aFloraAo`).

import * as THREE from "three/webgpu";
import { bakeFloraVertexAo } from "./ao.ts";
import { type FloraQualityTier } from "./presets.ts";
import { type FloraArchetype } from "./species.ts";

export interface FloraGeometryOptions {
  variant?: number;
  tier?: 0 | 1;
  form?: number;
  quality?: FloraQualityTier;
}

const qualityIndex = (q: FloraQualityTier): 0 | 1 | 2 | 3 =>
  q === "low" ? 0 : q === "medium" ? 1 : q === "hero" ? 3 : 2;

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function jitter(variant: number, salt: number): number {
  return hash01(variant * 97.13 + salt * 17.31) * 2 - 1;
}

interface MeshBuilder {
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

function createBuilder(
  yAspect = 1,
  xAspect = 1,
  archetype: FloraArchetype = "cushion",
  form = 0,
  tier: 0 | 1 = 0,
  quality: FloraQualityTier = "high",
): MeshBuilder {
  return { positions: [], normals: [], uvs: [], parts: [], pivots: [], skins: [], indices: [], yAspect, xAspect, archetype, form, tier, quality };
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

/** Add a compact 3D ellipsoid berry, drupelet, or fruiting structure (`partKind = 3` on cushions, `4` on forbs). */
function addEllipsoidOrb(
  b: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  partKind: number,
  partIndex: number,
  stacks = 4,
  slices = 7,
  ch = 0,
  sParam = 0.7,
): void {
  const baseV = b.positions.length / 3;
  const stride = slices + 1;
  for (let st = 0; st <= stacks; st++) {
    const vt = st / stacks;
    const phi = vt * Math.PI;
    const sy = Math.cos(phi);
    const sr = Math.sin(phi);
    for (let sl = 0; sl <= slices; sl++) {
      const th = (sl / slices) * Math.PI * 2;
      const nx = Math.cos(th) * sr;
      const ny = sy;
      const nz = Math.sin(th) * sr;
      const vi = pushVertex(b, cx + nx * rx, cy + ny * ry, cz + nz * rz, nx, ny, nz, sl / slices, vt, partKind, partIndex);
      setVertexSkin(b, vi, cx, cy * 0.4, cz, ch, sParam, 0.12);
    }
  }
  for (let st = 0; st < stacks; st++) {
    for (let sl = 0; sl < slices; sl++) {
      const a = baseV + st * stride + sl;
      const c = a + stride;
      b.indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
}

/** Add a 5-sepal star calyx clasping the base of a bell/berry. */
function addCalyxStar(
  b: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  partKind: number,
  partIndex: number,
  ch = 0,
  sParam = 0.65,
): void {
  const invY = 1 / b.yAspect;
  for (let p = 0; p < 5; p++) {
    const a = p * ((Math.PI * 2) / 5) + 0.3;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rx = -sa * radius * 0.28;
    const rz = ca * radius * 0.28;
    const i0 = pushVertex(b, cx - rx, cy + 0.004 * invY, cz - rz, ca * 0.2, 0.96, sa * 0.2, 0.3, 0, partKind, partIndex);
    const i1 = pushVertex(b, cx + rx, cy + 0.004 * invY, cz + rz, ca * 0.2, 0.96, sa * 0.2, 0.7, 0, partKind, partIndex);
    const i2 = pushVertex(b, cx + ca * radius, cy - (radius * 0.22) * invY, cz + sa * radius, ca * 0.45, 0.85, sa * 0.45, 0.5, 0.65, partKind, partIndex);
    setVertexSkin(b, i0, cx, cy * 0.4, cz, ch, sParam, 0.15);
    setVertexSkin(b, i1, cx, cy * 0.4, cz, ch, sParam, 0.15);
    setVertexSkin(b, i2, cx, cy * 0.4, cz, ch, sParam, 0.4);
    b.indices.push(i0, i1, i2);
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
  slopeOut = 0.52,
  inflate = false,
  sides = 12,
  compactRings = false,
): void {
  const invY = 1 / b.yAspect;
  const dl = Math.hypot(outX * slopeOut, -0.85, outZ * slopeOut) || 1;
  const dx = (outX * slopeOut) / dl;
  const dy = -0.85 / dl;
  const dz = (outZ * slopeOut) / dl;
  let u1x = dz;
  let u1y = 0;
  let u1z = -dx;
  if (Math.hypot(u1x, u1y, u1z) < 0.2) {
    u1x = 1;
    u1y = 0;
    u1z = 0;
  }
  const u1l = Math.hypot(u1x, u1y, u1z) || 1;
  u1x /= u1l;
  u1y /= u1l;
  u1z /= u1l;
  // `u2 = normalize(u1 x d)` points upward perpendicular to the bell axis, so `cos(th) = -1` (`uv.x = 0.5`) is the lower lip.
  const u2x = u1y * dz - u1z * dy;
  const u2y = u1z * dx - u1x * dz;
  const u2z = u1x * dy - u1y * dx;

  const rings: [number, number][] = inflate
    ? compactRings
      ? [
          [0.0, radius * 0.24],
          [0.34, radius * 0.90],
          [0.72, radius * 1.06],
          [1.0, radius * 1.24],
        ]
      : [
          [0.0, radius * 0.24],
          [0.24, radius * 0.78],
          [0.5, radius * 0.98],
          [0.78, radius * 1.06],
          [1.0, radius * 1.24],
        ]
    : compactRings
      ? [
          [0.0, radius * 0.22],
          [0.42, radius * 0.54],
          [0.78, radius * 0.78],
          [1.0, radius * 1.24],
        ]
      : [
          [0.0, radius * 0.22],
          [0.32, radius * 0.48],
          [0.64, radius * 0.64],
          [0.84, radius * 0.84],
          [1.0, radius * 1.24],
        ];
  const baseV = b.positions.length / 3;
  for (let r = 0; r < rings.length; r++) {
    const [vt, rr] = rings[r];
    for (let s = 0; s <= sides; s++) {
      const th = (s / sides) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const lipT = Math.max(0, (vt - 0.72) / 0.28);
      const flare = inflate
        ? 1 + (0.24 * Math.max(0, -cs) + 0.06 * Math.sin(th * 5)) * lipT
        : 1 + 0.2 * Math.cos(th * 6) * lipT;
      const axialLipPush = inflate ? lipT * len * 0.14 * Math.max(0, -cs) : 0;
      const rx = u2x * cs + u1x * sn;
      const ry = u2y * cs + u1y * sn;
      const rz = u2z * cs + u1z * sn;
      pushVertex(
        b,
        cx + dx * (len * vt + axialLipPush) + rx * rr * flare,
        cy + (dy * (len * vt + axialLipPush) + ry * rr * flare) * invY,
        cz + dz * (len * vt + axialLipPush) + rz * rr * flare,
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

/** Build a 3D tapered logarithmic-spiral circinate fiddlehead crozier (`partKind = 0`). */
function addFiddleheadCrozier(
  b: MeshBuilder,
  bx: number,
  bz: number,
  az: number,
  height: number,
  ch: number,
  partIndex: number,
): void {
  const ca = Math.cos(az);
  const sa = Math.sin(az);
  const rx = -sa;
  const rz = ca;
  const segs = 12;
  const start = b.positions.length / 3;
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const hw = 0.017 * (1 - 0.62 * t);
    let rOut: number;
    let y: number;
    let nx: number;
    let ny: number;
    let nz: number;
    if (t < 0.45) {
      const u = t / 0.45;
      rOut = 0.014 + 0.052 * Math.pow(u, 1.15);
      y = -0.01 + height * u;
      nx = ca * 0.65;
      ny = 0.76;
      nz = sa * 0.65;
    } else {
      const u = (t - 0.45) / 0.55;
      const theta = u * Math.PI * 3.6;
      // Exponential logarithmic decay r(theta) = r0 * exp(-0.22 * theta) around scroll eye
      const rSpiral = 0.056 * Math.exp(-0.22 * theta);
      const eyeR = 0.066 + 0.056;
      rOut = eyeR - Math.sin(theta) * rSpiral;
      y = height + (Math.cos(theta) - 1) * rSpiral * 0.92;
      nx = ca * Math.cos(theta);
      ny = Math.sin(theta);
      nz = sa * Math.cos(theta);
    }
    const cx = bx + ca * rOut;
    const cz = bz + sa * rOut;
    const iL = pushVertex(b, cx - rx * hw, y, cz - rz * hw, nx - rx * 0.25, ny, nz - rz * 0.25, 0, t, 0, partIndex);
    const iR = pushVertex(b, cx + rx * hw, y, cz + rz * hw, nx + rx * 0.25, ny, nz + rz * 0.25, 1, t, 0, partIndex);
    setVertexSkin(b, iL, bx, 0, bz, ch, t * 0.35, 0);
    setVertexSkin(b, iR, bx, 0, bz, ch, t * 0.35, 0);
  }
  for (let s = 0; s < segs; s++) {
    const a = start + s * 2;
    b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
}

/** Build a single 3D V-cambered basal leaf blade (`partKind = 0`) with true leaf-tip silhouette (no blocky quads). */
function addBasalLeafBlade(
  b: MeshBuilder,
  baseX: number,
  baseY: number,
  baseZ: number,
  az: number,
  reach: number,
  liftY: number,
  tipY: number,
  halfWMax: number,
  ch: number,
  partIndex = 0,
  segs = 5,
): void {
  const ca = Math.cos(az);
  const sa = Math.sin(az);
  const rx = -sa;
  const rz = ca;
  const start = b.positions.length / 3;
  const invY = 1 / b.yAspect;
  for (let s = 0; s <= segs; s++) {
    const v = s / segs;
    const dist = reach * v;
    const y = baseY + Math.sin(v * Math.PI * 0.68) * liftY + tipY * v * v;
    const envW = v === 0 ? 0.14 : v === segs ? 0.08 : Math.sin(Math.pow(v, 0.58) * Math.PI * 0.92);
    const hw = halfWMax * envW;
    const fold = hw * 0.22 * invY;
    const cx = baseX + ca * dist;
    const cz = baseZ + sa * dist;
    const iL = pushVertex(b, cx - rx * hw, y + fold, cz - rz * hw, ca * 0.25 - rx * 0.35, 0.92, sa * 0.25 - rz * 0.35, 0, v, 0, partIndex);
    const iC = pushVertex(b, cx, y, cz, ca * 0.25, 0.97, sa * 0.25, 0.5, v, 0, partIndex);
    const iR = pushVertex(b, cx + rx * hw, y + fold, cz + rz * hw, ca * 0.25 + rx * 0.35, 0.92, sa * 0.25 + rz * 0.35, 1, v, 0, partIndex);
    setVertexSkin(b, iL, baseX, baseY, baseZ, ch, v * 0.45, v * 0.65);
    setVertexSkin(b, iC, baseX, baseY, baseZ, ch, v * 0.45, v * 0.15);
    setVertexSkin(b, iR, baseX, baseY, baseZ, ch, v * 0.45, v * 0.65);
  }
  for (let s = 0; s < segs; s++) {
    const r0 = start + s * 3;
    const r1 = r0 + 3;
    b.indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    b.indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
  }
}

export interface FloraMeshBuilderLike {
  positions: number[];
  normals: number[];
  uvs: number[];
  parts: number[];
  pivots: number[];
  skins: number[];
  indices: number[];
  yAspect: number;
  xAspect: number;
}

/** Build a 3D tapered 4-sided central rachis/stipe (`partKind = 0` default) along backbone points. */
function addCurvedRachis(
  b: FloraMeshBuilderLike,
  pts: readonly { x: number; y: number; z: number }[],
  rBase: number,
  rTip: number,
  px0: number,
  py0: number,
  pz0: number,
  ch: number,
  partIndex: number,
  partKind = 0,
  skinScale = 1,
): void {
  if (pts.length < 2) return;
  const sides = 4;
  const stride = sides + 1;
  const start = b.positions.length / 3;
  const nPts = pts.length;
  for (let s = 0; s < nPts; s++) {
    const t = s / (nPts - 1);
    const p = pts[s];
    const prev = pts[Math.max(0, s - 1)];
    const next = pts[Math.min(nPts - 1, s + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tz = next.z - prev.z;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    const dx = tx / tLen;
    const dy = ty / tLen;
    const dz = tz / tLen;
    const upX = Math.abs(dy) > 0.9 ? 1 : 0;
    const upY = Math.abs(dy) > 0.9 ? 0 : 1;
    let rx = -dz * upY;
    let ry = dz * upX;
    let rz = dx * upY - dy * upX;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
    const bx = dy * rz - dz * ry;
    const by = dz * rx - dx * rz;
    const bz = dx * ry - dy * rx;
    const rad = rBase + (rTip - rBase) * Math.pow(t, 0.85);
    for (let k = 0; k <= sides; k++) {
      const th = (k / sides) * Math.PI * 2 + Math.PI * 0.25;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const nx = rx * cs + bx * sn;
      const ny = ry * cs + by * sn;
      const nz = rz * cs + bz * sn;
      const vi = pushVertex(b as MeshBuilder, p.x + nx * rad, p.y + ny * rad, p.z + nz * rad, nx, ny, nz, k / sides, t * 0.45, partKind, partIndex);
      setVertexSkin(b as MeshBuilder, vi, px0, py0, pz0, ch, t * skinScale, 0.08 * skinScale);
    }
  }
  for (let s = 0; s < nPts - 1; s++) {
    for (let k = 0; k < sides; k++) {
      const a = start + s * stride + k;
      const c = a + stride;
      b.indices.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
}

/** Row V bounds in `sword_fern_frond` / `fern_frond` (`Row 0 = basal`, `Row 1 = mid`, `Row 2 = upper`). */
const PINNA_ROW_V: readonly [number, number][] = [
  [0.042, 0.300],
  [0.371, 0.629],
  [0.700, 0.958],
];

/** Sample position and unit tangent along a polyline `pts` at parameter `v ∈ [0, 1]`. */
function samplePolyline(
  pts: readonly { x: number; y: number; z: number }[],
  v: number,
): { x: number; y: number; z: number; tx: number; ty: number; tz: number } {
  const n = pts.length;
  const f = Math.min(n - 1 - 1e-5, Math.max(0, v * (n - 1)));
  const i = Math.floor(f);
  const t = f - i;
  const a = pts[i];
  const c = pts[i + 1];
  const prev = pts[Math.max(0, i - 1)];
  const next = pts[Math.min(n - 1, i + 2)];
  const x = a.x + (c.x - a.x) * t;
  const y = a.y + (c.y - a.y) * t;
  const z = a.z + (c.z - a.z) * t;
  const tx0 = next.x - prev.x;
  const ty0 = next.y - prev.y;
  const tz0 = next.z - prev.z;
  const len = Math.hypot(tx0, ty0, tz0) || 1;
  return { x, y, z, tx: tx0 / len, ty: ty0 / len, tz: tz0 / len };
}

/** Add individual twisted, V-cambered, gravity-drooping 3D pinna strips along a frond spine (`partKind = 7` sword, `8` lady). */
export function addFernPinnaeAlongSpine(
  b: FloraMeshBuilderLike,
  pts: readonly { x: number; y: number; z: number }[],
  px0: number,
  py0: number,
  pz0: number,
  frondIdx: number,
  variantSeed: number,
  sword: boolean,
  senescent: boolean,
  pairs: number,
  segsP: number,
  partIndex: number,
  reachScale = 1,
  widthScale = 1,
): void {
  const mb = b as MeshBuilder;
  const partKind = sword ? 7 : 8;
  const rollTwistGlobal = ((frondIdx % 3) - 1) * (senescent ? 0.16 : 0.10);

  const emitPinna = (
    ox: number,
    oy: number,
    oz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    acroX: number,
    acroY: number,
    acroZ: number,
    nrmX: number,
    nrmY: number,
    nrmZ: number,
    len: number,
    halfW: number,
    vtBase: number,
    rowIdx: number,
    salt: number,
  ) => {
    const h0 = hash01(variantSeed * 37 + frondIdx * 19 + salt * 11);
    const roll = (h0 - 0.5) * 0.44 + rollTwistGlobal * (salt % 2 === 0 ? 1 : -1);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    // Rotate `(acroVec, nrmVec)` around `dirVec` for distinct per-pinna specular catchlights.
    const ax = acroX * cr + nrmX * sr;
    const ay = acroY * cr + nrmY * sr;
    const az = acroZ * cr + nrmZ * sr;
    const nx = nrmX * cr - acroX * sr;
    const ny = nrmY * cr - acroY * sr;
    const nz = nrmZ * cr - acroZ * sr;

    const [vLo, vHi] = PINNA_ROW_V[rowIdx];
    const vMid = (vLo + vHi) * 0.5;
    const droopAmp = len * (senescent ? 0.18 : 0.12) * (0.85 + 0.3 * h0);
    const falcateAmp = len * (sword ? 0.11 : 0.06);
    const baseStart = mb.positions.length / 3;
    const cols = 3;

    for (let s = 0; s <= segsP; s++) {
      const u = s / segsP;
      const along = u * len;
      const cx = ox + dirX * along + ax * (falcateAmp * u * u);
      const cy = Math.max(0.01, oy + dirY * along - droopAmp * u * u + nrmY * falcateAmp * 0.15 * u);
      const cz = oz + dirZ * along + az * (falcateAmp * u * u);
      const taper = s === 0 ? 0.92 : u > 0.65 ? Math.max(0.45, 1 - 0.55 * Math.pow((u - 0.65) / 0.35, 1.3)) : 1.0;
      const hw = halfW * taper;
      const camber = hw * 0.17 * (1 - 0.4 * u);
      const sWeight = Math.min(1, vtBase + u * 0.16);

      // `wCol = 0` basiscopic (`-ax -> vHi`), `1` midrib (`vMid`), `2` acroscopic (`+ax -> vLo`, where Polystichum auricle sits).
      for (let wi = 0; wi < cols; wi++) {
        const wOff = wi - 1;
        const wAbs = Math.abs(wOff);
        const px = cx + ax * hw * wOff + nx * camber * (1 - wAbs);
        const py = cy + ay * hw * wOff + ny * camber * (1 - wAbs);
        const pz = cz + az * hw * wOff + nz * camber * (1 - wAbs);
        const nTilt = wOff * 0.24;
        const vTex = wi === 0 ? vHi : wi === 1 ? vMid : vLo;
        const vi = pushVertex(
          mb,
          px,
          py,
          pz,
          nx + ax * nTilt,
          ny + ay * nTilt + (wi === 1 ? 0.10 : 0),
          nz + az * nTilt,
          u,
          vTex,
          partKind,
          partIndex,
        );
        setVertexSkin(mb, vi, px0, py0, pz0, frondIdx, sWeight, 0.14 + 0.78 * u);
      }
    }
    for (let s = 0; s < segsP; s++) {
      const r0 = baseStart + s * cols;
      const r1 = r0 + cols;
      b.indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      b.indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    }
  };

  for (let p = 0; p < pairs; p++) {
    const tPair = p / Math.max(1, pairs - 1);
    const rowIdx = tPair < 0.28 ? 0 : tPair < 0.66 ? 1 : 2;
    const sweepAng = 1.46 - 0.52 * Math.pow(tPair, 0.9); // ~84° basal -> ~54° apical
    const sinS = Math.sin(sweepAng);
    const cosS = Math.cos(sweepAng);

    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? 1 : -1;
      const vt = Math.min(0.92, Math.max(0.06, 0.08 + tPair * 0.83 + (si === 0 ? 0.011 : -0.011)));
      const sp = samplePolyline(pts, vt);
      const hLen = Math.hypot(sp.tx, sp.tz) || 1;
      const rx = -sp.tz / hLen;
      const rz = sp.tx / hLen;
      // Unit upward normal to frond surface (`right × tangent`) flipped positive in Y.
      let ux = sp.ty * rz;
      let uy = sp.tz * rx - sp.tx * rz;
      let uz = -sp.ty * rx;
      if (uy < 0) { ux = -ux; uy = -uy; uz = -uz; }
      const uLen = Math.hypot(ux, uy, uz) || 1;
      ux /= uLen; uy /= uLen; uz /= uLen;

      const pinLift = 0.08 + (1 - tPair) * 0.04;
      let dx = side * rx * sinS + sp.tx * cosS + ux * pinLift;
      let dy = sp.ty * cosS + uy * pinLift;
      let dz = side * rz * sinS + sp.tz * cosS + uz * pinLift;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      dx /= dLen; dy /= dLen; dz /= dLen;

      // Acroscopic axis strictly orthogonalized against `dir` toward `+tangent` (frond apex) on BOTH left and right sides!
      const dDotT = dx * sp.tx + dy * sp.ty + dz * sp.tz;
      let ax = sp.tx - dx * dDotT;
      let ay = sp.ty - dy * dDotT;
      let az = sp.tz - dz * dDotT;
      const aLen = Math.hypot(ax, ay, az) || 1;
      ax /= aLen; ay /= aLen; az /= aLen;

      let nx = uy * az - uz * ay;
      let ny = uz * ax - ux * az;
      let nz = ux * ay - uy * ax;
      // Use direct cross(dir, acro) aligned with frond `up`:
      nx = dy * az - dz * ay;
      ny = dz * ax - dx * az;
      nz = dx * ay - dy * ax;
      if (nx * ux + ny * uy + nz * uz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;

      let pinLen: number;
      let pinHalfW: number;
      if (sword) {
        const ramp = vt < 0.16 ? 0.66 + 0.34 * (vt / 0.16) : 1.0;
        const taper = vt > 0.48 ? Math.max(0.24, 1 - 0.78 * Math.pow((vt - 0.48) / 0.52, 1.18)) : 1.0;
        pinLen = 0.245 * reachScale * ramp * taper;
        pinHalfW = 0.056 * widthScale * (0.72 + 0.30 * (1 - vt * 0.5));
      } else {
        const ramp = vt < 0.22 ? 0.56 + 0.44 * (vt / 0.22) : 1.0;
        const taper = vt > 0.38 ? Math.max(0.18, 1 - 0.82 * Math.pow((vt - 0.38) / 0.62, 1.2)) : 1.0;
        pinLen = 0.415 * reachScale * ramp * taper;
        pinHalfW = 0.088 * widthScale * (0.68 + 0.34 * (1 - vt * 0.52));
      }

      emitPinna(
        sp.x + side * rx * 0.004,
        sp.y,
        sp.z + side * rz * 0.004,
        dx, dy, dz,
        ax, ay, az,
        nx, ny, nz,
        pinLen,
        pinHalfW,
        vt,
        rowIdx,
        p * 2 + si,
      );
    }
  }

  // Terminal apex pinna extending smoothly past the rachis end (`vt = 0.90`).
  const tip = samplePolyline(pts, 0.90);
  const tHLen = Math.hypot(tip.tx, tip.tz) || 1;
  const rxT = -tip.tz / tHLen;
  const rzT = tip.tx / tHLen;
  let uxT = tip.ty * rzT;
  let uyT = tip.tz * rxT - tip.tx * rzT;
  let uzT = -tip.ty * rxT;
  if (uyT < 0) { uxT = -uxT; uyT = -uyT; uzT = -uzT; }
  const uTLen = Math.hypot(uxT, uyT, uzT) || 1;
  emitPinna(
    tip.x, tip.y, tip.z,
    tip.tx, tip.ty, tip.tz,
    rxT, 0, rzT,
    uxT / uTLen, uyT / uTLen, uzT / uTLen,
    (sword ? 0.14 : 0.17) * reachScale,
    (sword ? 0.036 : 0.052) * widthScale,
    0.92,
    2,
    pairs * 2 + 1,
  );
}

/**
 * Add 3 individual 3D `V`-folded obcordate heart leaflets around petiole apex `(tipX, tipY, tipZ)`.
 * Shared by `woodSorrel` (`partKind = 0`) and `nurseLog` dorsal colonizer shamrocks (`partKind = 3, cohort = 3`).
 */
export function addSorrelCluster(
  b: FloraMeshBuilderLike,
  tipX: number,
  tipY: number,
  tipZ: number,
  px0: number,
  py0: number,
  pz0: number,
  leafYaw: number,
  leafletLen: number,
  tiltPitch: number,
  partKind: number,
  partIndex: number,
  skinCh: number,
  sParam: number,
  seed: number,
): void {
  const mb = b as MeshBuilder;
  const invY = 1 / mb.yAspect;
  const invX = 1 / (mb.xAspect || 1);
  for (let lf = 0; lf < 3; lf++) {
    const h = hash01(seed * 41 + lf * 23);
    const az = leafYaw + lf * 2.094395 + (h - 0.5) * 0.24;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const rx = -sa;
    const rz = ca;
    const len = leafletLen * (0.90 + 0.20 * h);
    const hw = len * 0.68;
    const vFold = (hw * 0.36) * invY; // ~30° crisp V-dihedral upward crease along midrib
    const droop = (-len * (0.14 + 0.12 * h) + tiltPitch * 0.18 * len) * invY;
    const bank = (h - 0.5) * hw * 0.22 * invY;

    const vHub = pushVertex(mb, tipX, tipY, tipZ, ca * 0.12, 0.98, sa * 0.12, 0.5, 0.02, partKind, partIndex);
    const vML = pushVertex(mb, tipX + (ca * len * 0.52 - rx * hw * 0.92) * invX, tipY + droop * 0.42 + vFold * 0.68 - bank, tipZ + sa * len * 0.52 - rz * hw * 0.92, ca * 0.16 - rx * 0.54, 0.82, sa * 0.16 - rz * 0.54, 0.04, 0.52, partKind, partIndex);
    const vMC = pushVertex(mb, tipX + (ca * len * 0.54) * invX, tipY + droop * 0.46, tipZ + sa * len * 0.54, ca * 0.18, 0.98, sa * 0.18, 0.5, 0.52, partKind, partIndex);
    const vMR = pushVertex(mb, tipX + (ca * len * 0.52 + rx * hw * 0.92) * invX, tipY + droop * 0.42 + vFold * 0.68 + bank, tipZ + sa * len * 0.52 + rz * hw * 0.92, ca * 0.16 + rx * 0.54, 0.82, sa * 0.16 + rz * 0.54, 0.96, 0.52, partKind, partIndex);
    const vOL = pushVertex(mb, tipX + (ca * len * 0.96 - rx * hw * 0.72) * invX, tipY + droop + vFold - bank * 1.1, tipZ + sa * len * 0.96 - rz * hw * 0.72, ca * 0.24 - rx * 0.50, 0.80, sa * 0.24 - rz * 0.50, 0.14, 0.96, partKind, partIndex);
    const vOC = pushVertex(mb, tipX + (ca * len * 0.88) * invX, tipY + droop * 0.92 + vFold * 0.22, tipZ + sa * len * 0.88, ca * 0.22, 0.95, sa * 0.22, 0.5, 0.88, partKind, partIndex);
    const vOR = pushVertex(mb, tipX + (ca * len * 0.96 + rx * hw * 0.72) * invX, tipY + droop + vFold + bank * 1.1, tipZ + sa * len * 0.96 + rz * hw * 0.72, ca * 0.24 + rx * 0.50, 0.80, sa * 0.24 + rz * 0.50, 0.86, 0.96, partKind, partIndex);

    setVertexSkin(mb, vHub, px0, py0, pz0, skinCh, sParam * 0.78, 0.08);
    setVertexSkin(mb, vML, px0, py0, pz0, skinCh, sParam * 0.90, 0.42);
    setVertexSkin(mb, vMC, px0, py0, pz0, skinCh, sParam * 0.90, 0.18);
    setVertexSkin(mb, vMR, px0, py0, pz0, skinCh, sParam * 0.90, 0.42);
    setVertexSkin(mb, vOL, px0, py0, pz0, skinCh, sParam, 0.65);
    setVertexSkin(mb, vOC, px0, py0, pz0, skinCh, sParam * 0.96, 0.32);
    setVertexSkin(mb, vOR, px0, py0, pz0, skinCh, sParam, 0.65);

    mb.indices.push(
      vHub, vMC, vML, vHub, vMR, vMC,
      vML, vMC, vOL, vMC, vOC, vOL, vMC, vOR, vOC, vMC, vMR, vOR,
    );
  }
}

/**
 * Cushion (`heather`, `bellHeather`, `crowberry` form 0, `cistusScrub` form 1, `bilberry` form 2):
 * Gnarled multi-order 3D woody skeletons + dead grey lower twigs (`partKind = 0`), compact 3D
 * branch-borne shoot clusters (`partKind = 1`) with discrete 3D hanging ericoid urn florets
 * (`cohort = 3`), cupped 5-petal Cistus flowers & pointed buds (`partKind = 2`), and berries (`partKind = 3`).
 */
export function makeCushionGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const form = opts.form ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const azOff = jitter(variant, 1) * 0.85;
  const cistus = form === 1;
  const bilberry = form === 2;
  const loose = form >= 1;
  const yAspect = cistus ? 0.875 : bilberry ? 0.692 : 0.677;
  const b = createBuilder(yAspect, 1, "cushion", form, tier, quality);

  if (tier === 1) {
    const cards = 4;
    for (let k = 0; k < cards; k++) {
      const ang = (k / cards) * Math.PI * 2 + azOff;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const rx = -dz * (loose ? 0.56 : 0.64);
      const rz = dx * (loose ? 0.56 : 0.64);
      const topH = (loose ? 0.88 : 0.72) + jitter(variant, 10 + k) * 0.08;
      const i0 = pushVertex(b, -rx, 0, -rz, dx * 0.35, 0.94, dz * 0.35, 0, 0, 1, 0.375);
      const i1 = pushVertex(b, rx, 0, rz, dx * 0.35, 0.94, dz * 0.35, 1, 0, 1, 0.375);
      const i2 = pushVertex(b, -rx * 0.72 + dx * 0.16, topH, -rz * 0.72 + dz * 0.16, dx * 0.5, 0.86, dz * 0.5, 0, 1, 1, 0.875);
      const i3 = pushVertex(b, rx * 0.72 + dx * 0.16, topH, rz * 0.72 + dz * 0.16, dx * 0.5, 0.86, dz * 0.5, 1, 1, 1, 0.875);
      setVertexSkin(b, i0, 0, 0, 0, k, 0, 0);
      setVertexSkin(b, i1, 0, 0, 0, k, 0, 0);
      setVertexSkin(b, i2, 0, 0, 0, k, 0.95, 0.8);
      setVertexSkin(b, i3, 0, 0, 0, k, 0.95, 0.8);
      b.indices.push(i0, i1, i2, i1, i3, i2);
    }
    return finalizeGeometry(b);
  }

  interface TwigNode {
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
    az: number;
    rFrac: number;
    isUpper: boolean;
  }

  const pushWoodSegment = (
    p0: [number, number, number],
    p1: [number, number, number],
    r0: number,
    r1: number,
    pIdx: number,
    rootX: number,
    rootZ: number,
    ch: number,
    s0: number,
    s1: number,
  ) => {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    let rx = -tz;
    let rz = tx;
    let rl = Math.hypot(rx, rz);
    if (rl < 1e-4) {
      rx = 1;
      rz = 0;
      rl = 1;
    }
    rx /= rl;
    rz /= rl;
    const i0 = pushVertex(b, p0[0] - rx * r0, p0[1], p0[2] - rz * r0, tx * 0.35 - rx * 0.5, 0.78, tz * 0.35 - rz * 0.5, 0.12, 0.1, 0, pIdx);
    const i1 = pushVertex(b, p0[0] + rx * r0, p0[1], p0[2] + rz * r0, tx * 0.35 + rx * 0.5, 0.78, tz * 0.35 + rz * 0.5, 0.38, 0.1, 0, pIdx);
    const i2 = pushVertex(b, p1[0] - rx * r1, p1[1], p1[2] - rz * r1, tx * 0.45 - rx * 0.45, 0.76, tz * 0.45 - rz * 0.45, 0.14, 0.85, 0, pIdx);
    const i3 = pushVertex(b, p1[0] + rx * r1, p1[1], p1[2] + rz * r1, tx * 0.45 + rx * 0.45, 0.76, tz * 0.45 + rz * 0.45, 0.36, 0.85, 0, pIdx);
    setVertexSkin(b, i0, rootX, 0, rootZ, ch, s0, 0);
    setVertexSkin(b, i1, rootX, 0, rootZ, ch, s0, 0);
    setVertexSkin(b, i2, rootX, 0, rootZ, ch, s1, 0.12);
    setVertexSkin(b, i3, rootX, 0, rootZ, ch, s1, 0.12);
    b.indices.push(i0, i1, i2, i1, i3, i2);
  };

  // Gnarled multi-order 3D woody skeleton (`partKind = 0`) + exposed dead silver-grey lower twigs (`cohort = 2`).
  const stemCount = bilberry ? [10, 14, 18, 24][qIdx] : [8, 12, 16, 20][qIdx];
  const twigNodes: TwigNode[] = [];
  const twigTipPts: { x: number; y: number; z: number; az: number; r: number }[] = [];
  for (let st = 0; st < stemCount; st++) {
    const h01 = hash01(st * 37 + variant * 11);
    const h02 = hash01(st * 73 + variant * 19);
    const az = st * 2.399963 + 0.35 + azOff * 0.5 + (h01 - 0.5) * 0.28;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const px = -sa;
    const pz = ca;
    const rootR = 0.03 + (st % 4) * 0.038;
    const sx = ca * rootR + px * (h02 - 0.5) * 0.04;
    const sz = sa * rootR + pz * (h02 - 0.5) * 0.04;
    const reach = bilberry ? 0.42 + (st % 3) * 0.09 : cistus ? 0.40 + (st % 3) * 0.07 : 0.38 + (st % 3) * 0.08;
    const topY = bilberry ? 0.54 + (st % 3) * 0.12 : cistus ? 0.48 + (st % 3) * 0.08 : 0.34 + (st % 3) * 0.10;
    const ch = st % 4;
    const zig = (st % 2 === 0 ? 1 : -1) * (bilberry ? 0.08 : 0.065);
    const mx = sx + ca * reach * 0.46 + px * zig;
    const mz = sz + sa * reach * 0.46 + pz * zig;
    const my = 0.06 + topY * 0.48;
    const txTop = sx + ca * reach - px * zig * 0.3;
    const tzTop = sz + sa * reach - pz * zig * 0.3;

    const deadBasal = !bilberry && st % 4 === 3;
    const stemPIdx = deadBasal ? 20 + (st % 8) + 0.5 : (st % 8) + 0.5;
    pushWoodSegment([sx, -0.02, sz], [mx, my, mz], 0.017, 0.012, stemPIdx, sx, sz, ch, 0.0, 0.28);
    pushWoodSegment([mx, my, mz], [txTop, topY, tzTop], 0.012, 0.007, stemPIdx, sx, sz, ch, 0.28, 0.55);

    if (bilberry) {
      twigTipPts.push({ x: mx, y: my, z: mz, az: az + (st % 2 === 0 ? 0.55 : -0.55), r: reach * 0.52 });
      twigTipPts.push({ x: txTop, y: topY, z: tzTop, az, r: reach });
    }
    twigNodes.push({ x: mx, y: my, z: mz, dx: ca, dy: 0.7, dz: sa, az, rFrac: 0.45, isUpper: false });
    twigNodes.push({ x: txTop, y: topY, z: tzTop, dx: ca * 0.7, dy: 0.85, dz: sa * 0.7, az, rFrac: 0.85, isUpper: true });

    // Forked secondary & tertiary branchlets (`qIdx >= 0`) breaking up any flat hub structure.
    const forks = bilberry ? (qIdx >= 1 ? 2 : 1) : qIdx >= 1 ? 2 : 1;
    for (let fk = 0; fk < forks; fk++) {
      const side = fk === 0 ? (st % 2 === 0 ? -1 : 1) : st % 2 === 0 ? 1 : -1;
      const fAz = az + side * (0.48 + 0.24 * h02);
      const fca = Math.cos(fAz);
      const fsa = Math.sin(fAz);
      const fLen = reach * (0.48 + 0.14 * h01);
      const fY = my + topY * (0.34 + fk * 0.14);
      const fxEnd = mx + fca * fLen;
      const fzEnd = mz + fsa * fLen;
      const forkDead = !bilberry && ((st + fk) % 5 === 4);
      const forkPIdx = forkDead ? 20 + (st % 8) + 0.5 : (st % 8) + 0.5;
      pushWoodSegment([mx, my, mz], [fxEnd, fY, fzEnd], 0.010, 0.0055, forkPIdx, sx, sz, ch, 0.28, 0.62);
      if (!forkDead) {
        twigNodes.push({ x: (mx + fxEnd) * 0.5, y: (my + fY) * 0.5, z: (mz + fzEnd) * 0.5, dx: fca, dy: 0.75, dz: fsa, az: fAz, rFrac: 0.62, isUpper: false });
        twigNodes.push({ x: fxEnd, y: fY, z: fzEnd, dx: fca * 0.6, dy: 0.9, dz: fsa * 0.6, az: fAz, rFrac: 0.92, isUpper: true });
      }
    }
  }

  const mjx = jitter(variant, 2) * 0.06;
  const mjz = jitter(variant, 3) * 0.06;
  const mounds: [number, number, number][] = loose
    ? [
        [mjx, mjz, 1.0],
        [0.26 - mjx, 0.14 + mjz, 0.88],
        [-0.24 + mjz, 0.2 - mjx, 0.84],
        [0.06 + mjz, -0.22 + mjx, 0.8],
      ]
    : [
        [mjx, mjz, 1.0],
        [0.21 - mjx, 0.13 + mjz, 0.9],
        [-0.2 + mjz, 0.16 - mjx, 0.86],
        [0.04 + mjz, -0.2 + mjx, 0.82],
      ];

  if (bilberry) {
    const leafPairs = [28, 44, 68, 108][qIdx];
    const singleLeafMode = qIdx >= 2;
    for (let k = 0; k < leafPairs; k++) {
      const mound = mounds[k % 4];
      const stemIdx = k % stemCount;
      const h01 = hash01(k * 43 + variant * 19);
      const h02 = hash01(k * 71 + variant * 31);
      const az = stemIdx * 2.399963 + 0.35 + azOff * 0.5 + (k % 2 === 0 ? 0.38 : -0.38);
      const tAlong = 0.22 + 0.72 * ((Math.floor(k / stemCount) + h01 * 0.45) / Math.max(1, Math.ceil(leafPairs / stemCount)));
      const reach = (0.14 + 0.54 * tAlong) * mound[2];
      const bx = mound[0] * 0.45 + Math.cos(az) * reach * 0.65;
      const bz = mound[1] * 0.45 + Math.sin(az) * reach * 0.65;
      const by = 0.14 + tAlong * 0.68 * mound[2];
      const leafAz = az + (k % 2 === 0 ? 0.68 : -0.68) + (h02 - 0.5) * 0.42;
      const dx = Math.cos(leafAz);
      const dz = Math.sin(leafAz);
      const rx = -dz;
      const rz = dx;
      const occ = tAlong < 0.4 ? 0.375 : tAlong < 0.7 ? 0.625 : 0.875;
      const cohort = tAlong < 0.30 && k % 3 === 0 ? 2 : tAlong > 0.86 && k % 4 === 0 ? 1 : 0;
      const ch = k % 8;

      if (singleLeafMode && k >= 12) {
        const cropCode = cohort * 10 + 2 + (k % 2) + occ;
        const len = 0.175 * (0.82 + 0.34 * h01);
        const hw = 0.088 * (0.85 + 0.30 * h01);
        const pitchLift = (-0.03 + 0.16 * h02) / yAspect;
        const roll = (k % 2 === 0 ? 1 : -1) * (0.018 + 0.024 * h01);
        const mX = bx + dx * len * 0.50;
        const mZ = bz + dz * len * 0.50;
        const mY = by + pitchLift * 0.55;
        const tX = bx + dx * len;
        const tZ = bz + dz * len;
        const tY = by + pitchLift;
        const i0 = pushVertex(b, bx - rx * hw * 0.24, by, bz - rz * hw * 0.24, dx * 0.2, 0.98, dz * 0.2, 0.38, 0.02, 1, cropCode);
        const i1 = pushVertex(b, bx + rx * hw * 0.24, by, bz + rz * hw * 0.24, dx * 0.2, 0.98, dz * 0.2, 0.62, 0.02, 1, cropCode);
        const i2 = pushVertex(b, mX - rx * hw, mY + (0.014 - roll) / yAspect, mZ - rz * hw, dx * 0.22 - rx * 0.35, 0.92, dz * 0.22 - rz * 0.35, 0.04, 0.50, 1, cropCode);
        const i3 = pushVertex(b, mX, mY, mZ, dx * 0.2, 0.98, dz * 0.2, 0.5, 0.50, 1, cropCode);
        const i4 = pushVertex(b, mX + rx * hw, mY + (0.014 + roll) / yAspect, mZ + rz * hw, dx * 0.22 + rx * 0.35, 0.92, dz * 0.22 + rz * 0.35, 0.96, 0.50, 1, cropCode);
        const i5 = pushVertex(b, tX, tY, tZ, dx * 0.38, 0.91, dz * 0.38, 0.5, 0.96, 1, cropCode);
        setVertexSkin(b, i0, bx, by * 0.3, bz, ch, tAlong * 0.45, 0.1);
        setVertexSkin(b, i1, bx, by * 0.3, bz, ch, tAlong * 0.45, 0.1);
        setVertexSkin(b, i2, bx, by * 0.3, bz, ch, tAlong * 0.72, 0.65);
        setVertexSkin(b, i3, bx, by * 0.3, bz, ch, tAlong * 0.72, 0.2);
        setVertexSkin(b, i4, bx, by * 0.3, bz, ch, tAlong * 0.72, 0.65);
        setVertexSkin(b, i5, bx, by * 0.3, bz, ch, Math.min(1, tAlong * 0.88), 0.95);
        b.indices.push(i0, i1, i3, i0, i3, i2, i1, i4, i3, i2, i3, i5, i3, i4, i5);
      } else {
        const cropCode = cohort * 10 + occ;
        const len = 0.28 * (0.85 + 0.3 * h01);
        const hw = 0.128 * (0.88 + 0.24 * h01);
        const mX = bx + dx * len * 0.52;
        const mZ = bz + dz * len * 0.52;
        const mY = by + 0.055;
        const tX = bx + dx * len;
        const tZ = bz + dz * len;
        const tY = by + 0.025;
        const i0 = pushVertex(b, bx - rx * hw * 0.28, by, bz - rz * hw * 0.28, dx * 0.2, 0.98, dz * 0.2, 0.36, 0.0, 1, cropCode);
        const i1 = pushVertex(b, bx + rx * hw * 0.28, by, bz + rz * hw * 0.28, dx * 0.2, 0.98, dz * 0.2, 0.64, 0.0, 1, cropCode);
        const i2 = pushVertex(b, mX - rx * hw, mY + 0.014, mZ - rz * hw, dx * 0.25 - rx * 0.3, 0.92, dz * 0.25 - rz * 0.3, 0.0, 0.52, 1, cropCode);
        const i3 = pushVertex(b, mX, mY, mZ, dx * 0.2, 0.98, dz * 0.2, 0.5, 0.52, 1, cropCode);
        const i4 = pushVertex(b, mX + rx * hw, mY + 0.014, mZ + rz * hw, dx * 0.25 + rx * 0.3, 0.92, dz * 0.25 + rz * 0.3, 1.0, 0.52, 1, cropCode);
        const i5 = pushVertex(b, tX, tY, tZ, dx * 0.4, 0.9, dz * 0.4, 0.5, 1.0, 1, cropCode);
        setVertexSkin(b, i0, bx, by * 0.3, bz, ch, tAlong * 0.4, 0.1);
        setVertexSkin(b, i1, bx, by * 0.3, bz, ch, tAlong * 0.4, 0.1);
        setVertexSkin(b, i2, bx, by * 0.3, bz, ch, tAlong * 0.7, 0.65);
        setVertexSkin(b, i3, bx, by * 0.3, bz, ch, tAlong * 0.7, 0.2);
        setVertexSkin(b, i4, bx, by * 0.3, bz, ch, tAlong * 0.7, 0.65);
        setVertexSkin(b, i5, bx, by * 0.3, bz, ch, Math.min(1, tAlong * 0.85), 0.95);
        b.indices.push(i0, i1, i3, i0, i3, i2, i1, i4, i3, i2, i3, i5, i3, i4, i5);
      }
    }
    const berryCount = [10, 14, 18, 24][qIdx];
    for (let br = 0; br < berryCount; br++) {
      const h01 = hash01(br * 67 + variant * 29);
      const anchor = twigTipPts.length > 0 ? twigTipPts[(br * 3) % twigTipPts.length] : null;
      const ang = anchor ? anchor.az + (br % 2 === 0 ? 0.5 : -0.5) : br * 2.399963 + 0.55 + azOff;
      const dist = anchor ? anchor.r * (0.72 + 0.22 * h01) : 0.22 + 0.38 * ((br % 4) / 3);
      const ax = anchor ? anchor.x * 0.82 + Math.cos(ang) * 0.06 : Math.cos(ang) * dist;
      const az = anchor ? anchor.z * 0.82 + Math.sin(ang) * 0.06 : Math.sin(ang) * dist;
      const ay = anchor ? anchor.y : 0.26 + h01 * 0.34;
      const bx = ax + Math.cos(ang) * 0.032;
      const bz = az + Math.sin(ang) * 0.032;
      const by = Math.max(0.10, ay - 0.042 / yAspect);
      const px = -Math.sin(ang) * 0.004;
      const pz = Math.cos(ang) * 0.004;
      const p0 = pushVertex(b, ax - px, ay, az - pz, Math.cos(ang), 0.4, Math.sin(ang), 0.45, 0.2, 0, 0.75);
      const p1 = pushVertex(b, ax + px, ay, az + pz, Math.cos(ang), 0.4, Math.sin(ang), 0.55, 0.2, 0, 0.75);
      const p2 = pushVertex(b, bx - px, by, bz - pz, Math.cos(ang), 0.4, Math.sin(ang), 0.45, 0.4, 0, 0.75);
      const p3 = pushVertex(b, bx + px, by, bz + pz, Math.cos(ang), 0.4, Math.sin(ang), 0.55, 0.4, 0, 0.75);
      for (const vi of [p0, p1, p2, p3]) setVertexSkin(b, vi, ax, ay * 0.3, az, br % 8, 0.52, 0.1);
      b.indices.push(p0, p1, p2, p1, p3, p2);
      const rad = 0.025 + h01 * 0.006;
      addEllipsoidOrb(b, bx, by, bz, rad, (rad * 0.94) / yAspect, rad, 3, 0.875, qIdx >= 2 ? 4 : 3, qIdx >= 2 ? 7 : 6, br % 8, 0.58);
    }
    return finalizeGeometry(b);
  }

  // `heather`/`bellHeather`/`crowberry` (`form 0`) or `cistusScrub` (`form 1`): compact branch-borne 3D clusters + discrete 3D hanging urns
  const cards = cistus ? [54, 74, 96, 134][qIdx] : [52, 76, 102, 144][qIdx];
  for (let k = 0; k < cards; k++) {
    const h01 = hash01(k * 43 + variant * 17);
    const h02 = hash01(k * 89 + variant * 29);
    const mound = mounds[k % 4];
    const onBranch = k < Math.floor(cards * 0.72) && twigNodes.length > 0;
    const node = onBranch ? twigNodes[k % twigNodes.length] : null;
    const localIdx = Math.floor(k / 4);
    const angle = node ? node.az + (h02 - 0.5) * 1.15 : localIdx * 2.399963 + (k % 4) * 1.45 + azOff;
    const radF = node ? node.rFrac * (0.78 + 0.25 * h01) : Math.sqrt((localIdx + 0.12) / Math.ceil(cards / 4));
    const baseX = node ? node.x * 0.85 + Math.cos(angle) * 0.06 * h01 : mound[0] + Math.cos(angle) * (0.04 + 0.44 * radF) * mound[2];
    const baseZ = node ? node.z * 0.85 + Math.sin(angle) * 0.06 * h01 : mound[1] + Math.sin(angle) * (0.04 + 0.44 * radF) * mound[2];
    const baseY = node ? node.y * 0.78 : Math.max(0.02, (1 - radF * radF * 0.72) * (cistus ? 0.34 : 0.30) * mound[2]);

    const shootH = (cistus ? 0.34 : 0.44) * (0.78 + 0.38 * h01);
    const lean = (0.08 + (cistus ? 0.28 : 0.30) * (0.4 + 0.6 * radF)) * (k % 2 === 0 ? 1 : 0.84);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const yaw = angle + (k % 3 === 0 ? 0.62 : k % 3 === 1 ? -0.58 : 0.08);
    const cardW = (cistus ? 0.155 : 0.15) * (0.82 + 0.32 * h01);
    const tx = -Math.sin(yaw) * cardW;
    const tz = Math.cos(yaw) * cardW;

    const exMid = baseX + dirX * lean * 0.48;
    const ezMid = baseZ + dirZ * lean * 0.48;
    const eyMid = baseY + shootH * (cistus ? 0.54 : 0.62);
    const exTop = baseX + dirX * lean;
    const ezTop = baseZ + dirZ * lean;
    const eyTop = baseY + shootH * 0.96;

    const sprigSlot = k % 3;
    const cohort = radF > 0.76 && k % 5 === 0 ? 2 : radF < 0.32 && k % 4 === 0 ? 1 : 0;
    const occBase = cohort * 10 + sprigSlot + (radF > 0.6 ? 0.5 : 0.375);
    const occMid = cohort * 10 + sprigSlot + 0.625;
    const occTip = cohort * 10 + sprigSlot + 0.875;

    const ridgeOffset = cistus ? 0.028 : 0.036;
    const baseWidthMul = cistus ? 0.45 : 0.65;
    const ch = k % 8;
    const r0L = pushVertex(b, baseX - tx * baseWidthMul, baseY, baseZ - tz * baseWidthMul, dirX * 0.38, 0.92, dirZ * 0.38, 0.06, 0.0, 1, occBase);
    const r0C = pushVertex(b, baseX + dirX * ridgeOffset * 0.4, baseY + 0.014, baseZ + dirZ * ridgeOffset * 0.4, dirX * 0.38, 0.92, dirZ * 0.38, 0.5, 0.0, 1, occBase);
    const r0R = pushVertex(b, baseX + tx * baseWidthMul, baseY, baseZ + tz * baseWidthMul, dirX * 0.38, 0.92, dirZ * 0.38, 0.94, 0.0, 1, occBase);

    const r1L = pushVertex(b, exMid - tx * 0.92, eyMid - 0.016, ezMid - tz * 0.92, dirX * 0.52, 0.85, dirZ * 0.52, 0.04, 0.52, 1, occMid);
    const r1C = pushVertex(b, exMid + dirX * ridgeOffset, eyMid + 0.020, ezMid + dirZ * ridgeOffset, dirX * 0.52, 0.85, dirZ * 0.52, 0.5, 0.52, 1, occMid);
    const r1R = pushVertex(b, exMid + tx * 0.92, eyMid - 0.016, ezMid + tz * 0.92, dirX * 0.52, 0.85, dirZ * 0.52, 0.96, 0.52, 1, occMid);

    const r2L = pushVertex(b, exTop - tx * 0.72, eyTop - 0.020, ezTop - tz * 0.72, dirX * 0.64, 0.77, dirZ * 0.64, 0.14, 0.98, 1, occTip);
    const r2C = pushVertex(b, exTop + dirX * ridgeOffset * 0.6, eyTop + 0.016, ezTop + dirZ * ridgeOffset * 0.6, dirX * 0.64, 0.77, dirZ * 0.64, 0.5, 0.98, 1, occTip);
    const r2R = pushVertex(b, exTop + tx * 0.72, eyTop - 0.020, ezTop + tz * 0.72, dirX * 0.64, 0.77, dirZ * 0.64, 0.86, 0.98, 1, occTip);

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

  if (cistus) {
    const flCount = [8, 12, 16, 22][qIdx];
    for (let fl = 0; fl < flCount; fl++) {
      const mound = mounds[fl % 4];
      const ang = fl * 2.399963 + 0.45 + azOff;
      const radF = 0.18 + 0.7 * ((fl + 0.5) / flCount);
      const fx = mound[0] + Math.cos(ang) * radF * 0.62 * mound[2];
      const fz = mound[1] + Math.sin(ang) * radF * 0.62 * mound[2];
      const fy = Math.max(0.32, (0.76 + (1 - radF * 0.5) * 0.24) * mound[2]);
      const tiltOut = 0.22 + 0.42 * radF;
      const flStart = b.positions.length / 3;
      addCuppedBlossom(b, fx, fy, fz, Math.cos(ang) * tiltOut, 1 - tiltOut * 0.25, Math.sin(ang) * tiltOut, 0.155, ang * 1.3, 2, 0.75 + (fl % 2 === 0 ? 0.125 : 0), 5);
      const flEnd = b.positions.length / 3;
      for (let vi = flStart; vi < flEnd; vi++) {
        const uvY = b.uvs[vi * 2 + 1];
        setVertexSkin(b, vi, fx, fy * 0.35, fz, fl % 8, 0.8, uvY > 0.2 ? 0.9 : 0.2);
      }
      if (fl % 2 === 0 && qIdx >= 1) {
        addEllipsoidOrb(b, fx * 0.88, fy - 0.04, fz * 0.88, 0.022, 0.032 / yAspect, 0.022, 0, 10 + (fl % 8) + 0.5, 2, 4, fl % 8, 0.65);
      }
    }
  } else {
    // Discrete 3D hanging ericoid urn florets (`cohort = 3, partKind = 1, partIndex = 30 + (fl % 8) + 0.75`) on heather & bellHeather (`engine.ts` discards on crowberry).
    const urnCount = [12, 24, 38, 56][qIdx];
    for (let u = 0; u < urnCount; u++) {
      const h01 = hash01(u * 59 + variant * 17);
      const node = twigNodes.length > 0 ? twigNodes[(u * 3) % twigNodes.length] : null;
      const ang = node ? node.az + (h01 - 0.5) * 1.2 : u * 2.399963 + azOff;
      const ux = (node ? node.x : Math.cos(ang) * 0.32) + Math.cos(ang) * (0.04 + 0.08 * h01);
      const uz = (node ? node.z : Math.sin(ang) * 0.32) + Math.sin(ang) * (0.04 + 0.08 * h01);
      const uy = Math.max(0.28, (node ? node.y : 0.45) + 0.10 + 0.16 * h01);
      const bellR = 0.017 + 0.006 * h01;
      const bellL = 0.038 + 0.012 * h01;
      const blStart = b.positions.length / 3;
      addTubularBell(b, ux, uy, uz, Math.cos(ang), Math.sin(ang), bellR, bellL, 1, 30 + (u % 8) + 0.75, 0.68, false, 4, true);
      const blEnd = b.positions.length / 3;
      for (let vi = blStart; vi < blEnd; vi++) setVertexSkin(b, vi, ux, uy * 0.35, uz, u % 8, 0.78, 0.25);
    }
    const crCount = [10, 14, 18, 24][qIdx];
    for (let br = 0; br < crCount; br++) {
      const ang = br * 2.399963 + 0.65 + azOff;
      const dist = 0.14 + 0.38 * ((br % 4) / 3);
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;
      const by = 0.62 + (1 - dist) * 0.26;
      addEllipsoidOrb(b, bx, by, bz, 0.028, 0.028 / yAspect, 0.028, 3, 0.875, 3, 6, br % 8, 0.55);
    }
  }

  return finalizeGeometry(b);
}

/**
 * Rosette (`ladyFern` 0, `bracken` 1, `forestSedge` 2, `hartstongueFern` 3, `swordFern` 4, `royalFern` 5, `cottonGrassTussock` 6):
 * - `0` (`ladyFern`): Shuttlecock vase bipinnate fern (`0` croziers + slender 3D rachises, `1` lacy fronds)
 * - `1` (`bracken`): Separated-rhizome 3D stipes splitting into 5 diverging tripartite/pentapartite canopy wings (`0, 1`)
 * - `2` (`forestSedge`): 56 slender V-keeled sedge blades radiating from a mounded tussock crown (`1`)
 * - `3` (`hartstongueFern`): 20 5-column sunken-midrib crispate ruffled glossy strap tongues (`1`) + croziers (`0`)
 * - `4` (`swordFern`): 20 arching 1-pinnate pectinate saber ribbons (`4`) + slender 3D rachises & croziers (`0`)
 * - `5` (`royalFern`): 9 arching primary rachises bearing 9 diverging secondary pinna sprays (`5`) + 4 3D fertile panicles (`6`)
 * - `6` (`cottonGrassTussock`): 64 filiform bog sedge blades (`1`) + 8 nodding culms (`2`) & 4-plane silk cotton plumes (`3`)
 */
export function makeRosetteGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const form = opts.form ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const bracken = form === 1;
  const sedge = form === 2;
  const strap = form === 3;
  const sword = form === 4;
  const royal = form === 5;
  const cotton = form === 6;
  const azOff = jitter(variant, 31) * 0.78;
  const rosAspects = [1.088, 1.141, 1.095, 0.955, 0.929, 1.229, 1.222];
  const yAspect = rosAspects[form] ?? 1.0;
  const b = createBuilder(yAspect, 1, "rosette", form, tier, quality);

  if (tier === 1) {
    // Low-poly LOD rosette matching each form's silhouette (~24-40 tris).
    const fronds = sedge || cotton ? 8 : 6;
    const pk = sword ? 4 : royal ? 5 : 1;
    for (let f = 0; f < fronds; f++) {
      const az = f * 2.399963 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa;
      const rz = ca;
      const reach = sedge || cotton ? 0.68 : strap ? 0.86 : bracken ? 1.08 : sword ? 1.12 : 0.98;
      const lift = sedge || cotton ? 0.96 : strap ? 0.7 : bracken ? 0.92 : royal ? 1.04 : 0.85;
      const wMid = sedge || cotton ? 0.055 : strap ? 0.2 : sword ? 0.17 : bracken ? 0.34 : 0.3;
      const start = b.positions.length / 3;
      for (let s = 0; s <= 2; s++) {
        const v = s / 2;
        const dist = (bracken ? 0.16 : 0.05) + v * reach;
        const y = bracken
          ? (s === 0 ? 0.38 : s === 1 ? 0.78 : 0.64)
          : 0.02 + Math.sin(v * Math.PI * 0.68) * lift * (1 - 0.18 * v);
        const hw = wMid * (s === 0 ? 0.28 : s === 1 ? 1 : 0.25);
        const iL = pushVertex(b, ca * dist - rx * hw, y, sa * dist - rz * hw, ca * 0.25, 0.92, sa * 0.25, 0, v, pk, f % 9);
        const iR = pushVertex(b, ca * dist + rx * hw, y, sa * dist + rz * hw, ca * 0.25, 0.92, sa * 0.25, 1, v, pk, f % 9);
        setVertexSkin(b, iL, ca * 0.05, 0.02, sa * 0.05, f, v, v * 0.8);
        setVertexSkin(b, iR, ca * 0.05, 0.02, sa * 0.05, f, v, v * 0.8);
      }
      b.indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
      b.indices.push(start + 2, start + 3, start + 4, start + 3, start + 5, start + 4);
    }
    return finalizeGeometry(b);
  }

  if (bracken) {
    // Slender creeping-rhizome 3D stipes (`partKind = 0`) forking into diverging horizontal-arching compound canopy wings (`1`).
    const stipes = [3, 4, 5, 6][qIdx];
    for (let st = 0; st < stipes; st++) {
      const h01 = hash01(st * 47 + variant * 17);
      const az = (st / stipes) * Math.PI * 2 + 0.36 + azOff + (h01 - 0.5) * 0.24;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa;
      const rz = ca;
      const rootR = 0.09 + (st % 3) * 0.07;
      const bx = ca * rootR + rx * (h01 - 0.5) * 0.1;
      const bz = sa * rootR + rz * (h01 - 0.5) * 0.1;
      const senescStipe = st === stipes - 1;
      const stCohort = senescStipe ? 2 : 0;
      const forkH = (senescStipe ? 0.30 : 0.52 + (st % 2) * 0.14) + h01 * 0.07;
      const forkReach = (senescStipe ? 0.24 : 0.12 + (st % 2) * 0.06);
      const fx = bx + ca * forkReach;
      const fz = bz + sa * forkReach;
      const stStart = b.positions.length / 3;
      const sides = 5;
      for (let s = 0; s <= 5; s++) {
        const vt = s / 5;
        const px = bx + ca * forkReach * Math.pow(vt, 1.3);
        const pz = bz + sa * forkReach * Math.pow(vt, 1.3);
        const py = -0.02 + vt * (forkH + 0.02);
        const rad = 0.0085 * (1 - 0.38 * vt);
        for (let k = 0; k <= sides; k++) {
          const th = (k / sides) * Math.PI * 2;
          const cs = Math.cos(th);
          const sn = Math.sin(th);
          const ox = rx * cs + ca * sn;
          const oz = rz * cs + sa * sn;
          const iv = pushVertex(b, px + ox * rad, py, pz + oz * rad, ox, 0.25, oz, k / sides, vt * 0.3, 0, stCohort * 10 + (st % 9));
          setVertexSkin(b, iv, bx, 0, bz, st, vt * 0.42, 0);
        }
      }
      const stride = sides + 1;
      for (let s = 0; s < 5; s++) {
        for (let k = 0; k < sides; k++) {
          const a = stStart + s * stride + k;
          const c = a + stride;
          b.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }

      const wingDefs: [number, number, number, number, number][] = [
        [-1.18, 0.0, 0.58, 0.24, 0.09],
        [1.18, 0.0, 0.58, 0.24, 0.09],
        [-0.56, 0.18, 0.62, 0.25, 0.11],
        [0.56, 0.18, 0.62, 0.25, 0.11],
        [0.0, 0.12, 0.86, 0.31, 0.14],
      ];
      for (let w = 0; w < wingDefs.length; w++) {
        const [dYaw, fwdOff, wReachScale, wWidth, apexLift] = wingDefs[w];
        const yaw = az + dYaw + (h01 - 0.5) * 0.14;
        const wca = Math.cos(yaw);
        const wsa = Math.sin(yaw);
        const wrx = -wsa;
        const wrz = wca;
        const ox = fx + ca * fwdOff;
        const oz = fz + sa * fwdOff;
        const oy = forkH + fwdOff * (senescStipe ? 0.08 : 0.22);
        const reach = wReachScale * (0.9 + h01 * 0.2);
        const tipDrop = senescStipe ? 0.22 : w === 4 ? 0.19 : 0.14;
        const segs = 9;
        const spinePts: { x: number; y: number; z: number }[] = [];
        const baseStart = b.positions.length / 3;
        const cols = 5;
        const uCols = [0, 0.25, 0.5, 0.75, 1.0];
        const pIdx = stCohort * 10 + ((st + w) % 9);
        for (let s = 0; s <= segs; s++) {
          const v = s / segs;
          const dist = v * reach;
          const y = Math.max(0.02, oy + Math.sin(v * Math.PI * 0.70) * apexLift - Math.pow(v, 2.0) * tipDrop);
          const laminaRamp = v < 0.08 ? 0.16 + 0.84 * (v / 0.08) : 1.0;
          const tipTaper = 1 - 0.18 * Math.pow(v, 2.0);
          const halfW = wWidth * laminaRamp * tipTaper;
          const cx = ox + wca * dist;
          const cz = oz + wsa * dist;
          if (s % 2 === 0 || s === segs) spinePts.push({ x: cx, y: y - 0.003, z: cz });
          const nyBase = Math.max(0.32, 0.94 - v * 0.36);
          const uvV = 0.04 + v * 0.94;
          const wingRoll = ((w % 2 === 0 ? 1 : -1) * 0.032 * v + Math.sin(v * Math.PI * 2.5 + st) * 0.016) * laminaRamp;
          for (let ci = 0; ci < cols; ci++) {
            const u = uCols[ci];
            const offFrac = (u - 0.5) * 2;
            const archLift =
              ci === 2
                ? 0
                : ci === 1 || ci === 3
                  ? halfW * 0.12
                  : -halfW * 0.06 + wingRoll * offFrac;
            const nTilt = offFrac * (ci === 2 ? 0 : 0.32);
            const uTrim = 0.04 + u * 0.92;
            const vi = pushVertex(
              b,
              cx + wrx * halfW * offFrac * 0.92,
              y + archLift,
              cz + wrz * halfW * offFrac * 0.92,
              wca * 0.22 + wrx * nTilt,
              nyBase + (ci === 2 ? 0.08 : -Math.abs(offFrac) * 0.12),
              wsa * 0.22 + wrz * nTilt,
              uTrim,
              uvV,
              1,
              pIdx,
            );
            const edgeW = s === 0 ? 0 : ci === 2 ? 0.15 : ci === 1 || ci === 3 ? 0.48 : Math.min(1, 0.35 + v * 0.75);
            setVertexSkin(b, vi, fx, forkH, fz, st * 3 + (w % 3), 0.28 + v * 0.72, edgeW);
          }
        }
        for (let s = 0; s < segs; s++) {
          const r0 = baseStart + s * cols;
          const r1 = r0 + cols;
          for (let ci = 0; ci < cols - 1; ci++) {
            b.indices.push(r0 + ci, r0 + ci + 1, r1 + ci, r0 + ci + 1, r1 + ci + 1, r1 + ci);
          }
        }
        addCurvedRachis(b, spinePts, 0.0052, 0.0014, fx, forkH, fz, st * 3 + (w % 3), st % 9);
      }
    }
    return finalizeGeometry(b);
  }

  if (sedge || cotton) {
    // Raised organic peat/straw tussock pedestal mound (`partKind = 0, partIndex = 20`) + juvenile, mature & 35% dead-straw winter blades (`cohort = 2`).
    if (qIdx >= 1) {
      addEllipsoidOrb(b, 0, -0.015, 0, cotton ? 0.165 : 0.145, 0.075 / yAspect, cotton ? 0.165 : 0.145, 0, 20, 2, 7, 0, 0.05);
    }
    const blades = [36, 48, 64, 84][qIdx];
    const segs = cotton ? [6, 8, 9, 11][qIdx] : [7, 9, 11, 13][qIdx];
    for (let f = 0; f < blades; f++) {
      const h01 = hash01(f * 53 + variant * 19);
      const h02 = hash01(f * 89 + variant * 31);
      const az = f * 2.399963 + (h01 - 0.5) * 0.38 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa;
      const rz = ca;
      const inner = f < Math.ceil(blades * 0.24);
      const senescent = f >= Math.floor(blades * 0.65);
      const cohort = inner ? 1 : senescent ? 2 : 0;
      const r0 = inner ? 0.02 + h01 * 0.035 : senescent ? 0.065 + h02 * 0.105 : 0.04 + h01 * 0.075;
      const y0 = (cotton ? 0.042 : 0.024) * Math.max(0.15, 1 - r0 * 4.2);
      const lift = (inner ? (cotton ? 0.78 : 0.96) : senescent ? (cotton ? 0.24 : 0.32) : cotton ? 0.48 : 0.62) + h01 * 0.20;
      const reach = (inner ? 0.42 : senescent ? 0.72 : 0.68) + h01 * 0.26;
      const baseW = (cotton ? 0.014 : 0.026) * (senescent ? 1.12 : 1.0);
      const baseStart = b.positions.length / 3;
      const pIdx = cohort * 10 + (f % 9);
      const bendYaw = (h02 - 0.5) * (senescent ? 0.46 : 0.18);
      for (let s = 0; s <= segs; s++) {
        const v = s / segs;
        const dist = r0 + v * reach;
        const azHere = az + bendYaw * v * v;
        const bca = Math.cos(azHere);
        const bsa = Math.sin(azHere);
        const y = Math.max(0.012, y0 + Math.sin(v * Math.PI * (senescent ? 0.72 : 0.60)) * lift - Math.pow(v, 2.0) * (inner ? 0.1 : senescent ? 0.32 : 0.22));
        const halfW = (baseW * (1 - 0.95 * Math.pow(v, 1.25))) * (0.84 + 0.32 * h01);
        const foldY = halfW * 0.46;
        const cx = bca * dist;
        const cz = bsa * dist;
        const iL = pushVertex(b, cx - rx * halfW, y + foldY, cz - rz * halfW, bca * 0.35 - rx * 0.55, 0.78, bsa * 0.35 - rz * 0.55, 0, v, 1, pIdx);
        const iC = pushVertex(b, cx, y, cz, bca * 0.25, 0.96, bsa * 0.25, 0.5, v, 1, pIdx);
        const iR = pushVertex(b, cx + rx * halfW, y + foldY, cz + rz * halfW, bca * 0.35 + rx * 0.55, 0.78, bsa * 0.35 + rz * 0.55, 1, v, 1, pIdx);
        setVertexSkin(b, iL, ca * r0, y0, sa * r0, f % 12, v, v * 0.72);
        setVertexSkin(b, iC, ca * r0, y0, sa * r0, f % 12, v, v * 0.2);
        setVertexSkin(b, iR, ca * r0, y0, sa * r0, f % 12, v, v * 0.72);
      }
      for (let s = 0; s < segs; s++) {
        const r0Idx = baseStart + s * 3;
        const r1Idx = r0Idx + 3;
        b.indices.push(r0Idx, r0Idx + 1, r1Idx, r0Idx + 1, r1Idx + 1, r1Idx);
        b.indices.push(r0Idx + 1, r0Idx + 2, r1Idx + 1, r0Idx + 2, r1Idx + 2, r1Idx + 1);
      }
    }

    if (sedge) {
      const culmCount = [4, 5, 6, 8][qIdx];
      for (let c = 0; c < culmCount; c++) {
        const h01 = hash01(c * 61 + variant * 23);
        const az = c * 2.399963 + 0.4 + azOff;
        const ca = Math.cos(az);
        const sa = Math.sin(az);
        const rx = -sa * 0.0065;
        const rz = ca * 0.0065;
        const r0 = 0.025 + (c % 2) * 0.02;
        const culmH = 1.04 + h01 * 0.22;
        const lean = 0.30 + h01 * 0.24;
        const cStart = b.positions.length / 3;
        let tx = 0;
        let ty = culmH;
        let tz = 0;
        for (let s = 0; s <= 5; s++) {
          const v = s / 5;
          const lx = ca * (r0 + Math.pow(v, 1.55) * lean);
          const lz = sa * (r0 + Math.pow(v, 1.55) * lean);
          const y = culmH * Math.sin(v * Math.PI * 0.56);
          if (s === 5) {
            tx = lx;
            ty = y;
            tz = lz;
          }
          const iA = pushVertex(b, lx - rx, y, lz - rz, ca * 0.6, 0.75, sa * 0.6, 0.45, v, 2, c % 9);
          const iB = pushVertex(b, lx + rx, y, lz + rz, ca * 0.6, 0.75, sa * 0.6, 0.55, v, 2, c % 9);
          setVertexSkin(b, iA, ca * r0, 0, sa * r0, c, v, v * 0.2);
          setVertexSkin(b, iB, ca * r0, 0, sa * r0, c, v, v * 0.2);
        }
        for (let s = 0; s < 5; s++) {
          const a = cStart + s * 2;
          b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
        for (let sp = 0; sp < 2; sp++) {
          const spAz = az + (sp === 0 ? 0.25 : -0.35);
          const sca = Math.cos(spAz);
          const ssa = Math.sin(spAz);
          const srx = -ssa;
          const srz = sca;
          const ox = tx - sca * sp * 0.04;
          const oy = ty - sp * 0.04;
          const oz = tz - ssa * sp * 0.04;
          const spLen = 0.24 - sp * 0.04;
          const spStart = b.positions.length / 3;
          for (let s = 0; s <= 4; s++) {
            const v = s / 4;
            const sx = ox + sca * 0.05 * v;
            const sy = oy - spLen * Math.pow(v, 0.82);
            const sz = oz + ssa * 0.05 * v;
            const w = 0.022 * Math.sin(Math.pow(v, 0.55) * Math.PI * 0.92 + 0.08);
            const iL = pushVertex(b, sx - srx * w, sy, sz - srz * w, sca * 0.65, 0.2, ssa * 0.65, 0.2, 0.6 + v * 0.4, 2, c % 9);
            const iR = pushVertex(b, sx + srx * w, sy, sz + srz * w, sca * 0.65, 0.2, ssa * 0.65, 0.8, 0.6 + v * 0.4, 2, c % 9);
            setVertexSkin(b, iL, ca * r0, 0, sa * r0, c, 0.96, 0.4 + v * 0.4);
            setVertexSkin(b, iR, ca * r0, 0, sa * r0, c, 0.96, 0.4 + v * 0.4);
          }
          for (let s = 0; s < 4; s++) {
            const a = spStart + s * 2;
            b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
    }

    if (cotton) {
      // Wire-thin (`~0.0046`) nodding bog culms (`partKind = 2`), scaly involucre bract glume, and spherical 3D 10..16-plane silk-wisp burst (`partKind = 3`).
      const culmCount = [6, 9, 11, 14][qIdx];
      for (let c = 0; c < culmCount; c++) {
        const h01 = hash01(c * 71 + variant * 29);
        const h02 = hash01(c * 37 + variant * 13);
        const az = c * 2.399963 + 0.5 + azOff;
        const ca = Math.cos(az);
        const sa = Math.sin(az);
        const rx = -sa * 0.0046;
        const rz = ca * 0.0046;
        const r0 = 0.03 + (c % 3) * 0.028;
        const culmH = 0.72 + h01 * 0.34;
        const lean = 0.32 + h02 * 0.34;
        const cStart = b.positions.length / 3;
        let tx = 0;
        let ty = culmH;
        let tz = 0;
        for (let s = 0; s <= 5; s++) {
          const v = s / 5;
          const lx = ca * (r0 + Math.pow(v, 1.6) * lean);
          const lz = sa * (r0 + Math.pow(v, 1.6) * lean);
          const nodTip = v > 0.75 ? Math.pow((v - 0.75) / 0.25, 2) * (0.045 + 0.035 * h01) : 0;
          const y = culmH * Math.sin(v * Math.PI * 0.52) - nodTip;
          if (s === 5) {
            tx = lx;
            ty = y;
            tz = lz;
          }
          const iA = pushVertex(b, lx - rx, y, lz - rz, ca * 0.6, 0.75, sa * 0.6, 0.45, v, 2, c % 9);
          const iB = pushVertex(b, lx + rx, y, lz + rz, ca * 0.6, 0.75, sa * 0.6, 0.55, v, 2, c % 9);
          setVertexSkin(b, iA, ca * r0, 0, sa * r0, c, v, v * 0.2);
          setVertexSkin(b, iB, ca * r0, 0, sa * r0, c, v, v * 0.2);
        }
        for (let s = 0; s < 5; s++) {
          const a = cStart + s * 2;
          b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
        addCalyxStar(b, tx, ty - 0.018 / yAspect, tz, 0.042, 0, 20 + (c % 9), c, 0.9);
        const pr = 0.088 + h01 * 0.024;
        const prY = pr / yAspect;
        const plumeCy = ty + prY * 0.22;
        const pushPuffVert = (vx: number, vy: number, vz: number, u: number, v: number, edge: number) => {
          const rdx = vx - tx;
          const rdy = (vy - plumeCy) * yAspect + 0.02;
          const rdz = vz - tz;
          const iv = pushVertex(b, vx, vy, vz, rdx, rdy, rdz, u, v, 3, c % 9);
          setVertexSkin(b, iv, ca * r0, 0, sa * r0, c, 0.95, edge);
          return iv;
        };
        const planeCount = [5, 8, 12, 16][qIdx];
        for (let k = 0; k < planeCount; k++) {
          const pa = az + k * 2.399963 + h02 * 0.8;
          const elevPitch = ((k % 4) / 3 - 0.35) * 1.15;
          const tiltF = Math.sin(elevPitch);
          const uprightCos = Math.cos(elevPitch * 0.75);
          const px = Math.cos(pa) * pr * 0.92;
          const pz = Math.sin(pa) * pr * 0.92;
          const tiltDx = -Math.sin(pa) * pr * (0.45 * tiltF + 0.18);
          const tiltDz = Math.cos(pa) * pr * (0.45 * tiltF + 0.18);
          const p0 = pushPuffVert(tx - px - tiltDx, ty - prY * 0.44 * uprightCos, tz - pz - tiltDz, 0.10, 0.06, 0.35);
          const p1 = pushPuffVert(tx + px - tiltDx, ty - prY * 0.44 * uprightCos, tz + pz - tiltDz, 0.90, 0.06, 0.35);
          const p2 = pushPuffVert(tx - px + tiltDx, ty + prY * 0.92 * uprightCos, tz - pz + tiltDz, 0.10, 0.94, 0.95);
          const p3 = pushPuffVert(tx + px + tiltDx, ty + prY * 0.92 * uprightCos, tz + pz + tiltDz, 0.90, 0.94, 0.95);
          b.indices.push(p0, p1, p2, p1, p3, p2);
        }
      }
    }
    return finalizeGeometry(b);
  }

  // Central coiled logarithmic-spiral fiddlehead croziers (`partKind = 0, cohort = 1`) + scaly crown pedestal.
  const crozierCount = royal ? 0 : sword ? 4 : strap ? 3 : 4;
  for (let c = 0; c < crozierCount; c++) {
    const az = c * 2.1 + azOff * 0.6;
    addFiddleheadCrozier(b, Math.cos(az) * 0.025, Math.sin(az) * 0.025, az, 0.18 + (c % 2) * 0.07, c, 10 + (c % 9));
  }

  if (strap) {
    const straps = [12, 16, 20, 24][qIdx];
    const segs = [12, 16, 20, 24][qIdx];
    for (let f = 0; f < straps; f++) {
      const h01 = hash01(f * 37 + variant * 13);
      const az = f * 2.399963 + (h01 - 0.5) * 0.22 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa;
      const rz = ca;
      const inner = f < 4;
      const senescent = f >= straps - Math.max(2, Math.round(straps * 0.20));
      const cohort = inner ? 1 : senescent ? 2 : 0;
      const r0 = inner ? 0.015 : senescent ? 0.048 : 0.032;
      const y0 = inner ? 0.01 : 0.0;
      const lift = (inner ? 0.88 : senescent ? 0.22 : 0.64) * (0.9 + 0.2 * h01);
      const reach = (inner ? 0.52 : senescent ? 0.90 : 0.80) * (0.9 + 0.2 * h01);
      const rollTwist = ((f % 3) - 1) * (senescent ? 0.22 : 0.14);
      const baseStart = b.positions.length / 3;
      const cols = 5;
      const pIdx = cohort * 10 + (f % 9);
      for (let s = 0; s <= segs; s++) {
        const v = s / segs;
        const dist = r0 + reach * (0.86 * v + 0.14 * v * v);
        const y = Math.max(0.012, y0 + lift * Math.sin(v * Math.PI * 0.58) * (1 - 0.09 * v * v));
        const ears = Math.exp(-Math.pow((v - 0.17) / 0.085, 2)) * 0.052;
        const body = 0.136 * Math.sin(Math.pow(v, 0.45) * Math.PI * 0.92 + 0.08) * (v < 0.08 ? v / 0.08 : 1);
        const rippleWave = Math.sin(v * Math.PI * 10 + f * 1.45 + variant * 0.8);
        const halfW = (body + ears) * (1 + 0.11 * rippleWave);
        const cx = ca * dist;
        const cz = sa * dist;
        const nyBase = Math.max(0.28, Math.cos(v * 0.95) - v * 0.12);
        const nxBase = ca * 0.25;
        const nzBase = sa * 0.25;
        const edgeEnv = Math.sin(v * Math.PI);
        const uCols = [0, 0.25, 0.5, 0.75, 1.0];
        for (let ci = 0; ci < cols; ci++) {
          const u = uCols[ci];
          const offFrac = (u - 0.5) * 2;
          const ridgeLift =
            ci === 2
              ? -0.018 * edgeEnv
              : ci === 1 || ci === 3
                ? 0.022 * halfW * 6.5
                : halfW * 0.18 + rippleWave * 0.036 * edgeEnv * (ci === 0 ? 1 : -1) - rollTwist * v * offFrac;
          const nTilt = offFrac * (ci === 2 ? 0 : 0.36);
          const vi = pushVertex(
            b,
            cx + rx * halfW * offFrac,
            y + ridgeLift,
            cz + rz * halfW * offFrac,
            nxBase + rx * nTilt,
            nyBase + (ci === 2 ? 0.15 : 0.05),
            nzBase + rz * nTilt,
            u,
            v,
            1,
            pIdx,
          );
          const edgeW = s === 0 ? 0 : ci === 2 ? 0.15 : ci === 1 || ci === 3 ? 0.45 : Math.min(1, 0.35 + v * 0.75);
          setVertexSkin(b, vi, ca * r0, y0, sa * r0, f, v, edgeW);
        }
      }
      for (let s = 0; s < segs; s++) {
        const r0Idx = baseStart + s * cols;
        const r1Idx = r0Idx + cols;
        for (let ci = 0; ci < cols - 1; ci++) {
          b.indices.push(r0Idx + ci, r0Idx + ci + 1, r1Idx + ci, r0Idx + ci + 1, r1Idx + ci + 1, r1Idx + ci);
        }
      }
    }
    return finalizeGeometry(b);
  }

  if (royal) {
    const fronds = [6, 8, 9, 12][qIdx];
    for (let f = 0; f < fronds; f++) {
      const h01 = hash01(f * 37 + variant * 17);
      const az = f * 2.399963 + (h01 - 0.5) * 0.24 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa;
      const rz = ca;
      const inner = f < 2;
      const senescent = f >= fronds - Math.max(1, Math.round(fronds * 0.22));
      const cohort = inner ? 1 : senescent ? 2 : 0;
      const r0 = inner ? 0.02 : senescent ? 0.06 : 0.04;
      const lift = (inner ? 1.06 : senescent ? 0.44 : 0.84) * (0.94 + 0.14 * h01);
      const reach = (inner ? 0.64 : 0.94) * (0.94 + 0.14 * h01);
      const mainSegs = 10;
      const mainPts: { x: number; y: number; z: number }[] = [];
      for (let s = 0; s <= mainSegs; s++) {
        const v = s / mainSegs;
        const d = r0 + reach * v;
        const y = Math.max(0.015, 0.01 + lift * Math.sin(v * Math.PI * 0.54) * (1 - 0.08 * v * v));
        mainPts.push({ x: ca * d, y, z: sa * d });
      }
      const pIdx = cohort * 10 + (f % 9);
      addCurvedRachis(b, mainPts, 0.0072, 0.002, ca * r0, 0.01, sa * r0, f, cohort * 10 + (f % 9));

      const pairs = [3, 4, 4, 5][qIdx];
      for (let p = 0; p < pairs; p++) {
        const vt = pairs === 3 ? 0.34 + p * 0.22 : pairs === 4 ? 0.32 + p * 0.175 : 0.28 + p * 0.145;
        const idxPt = Math.min(mainSegs, Math.round(vt * mainSegs));
        const origin = mainPts[idxPt];
        const sprayLen = (0.36 - p * 0.055) * (0.94 + h01 * 0.14);
        const sprayHalfW = 0.092 - p * 0.012;
        for (const side of [-1, 1]) {
          const pinYaw = az + side * (1.08 - p * 0.12);
          const pca = Math.cos(pinYaw);
          const psa = Math.sin(pinYaw);
          const prx = -psa;
          const prz = pca;
          const spStart = b.positions.length / 3;
          const spSegs = 4;
          const cols = 5;
          const uCols = [0, 0.25, 0.5, 0.75, 1.0];
          for (let s = 0; s <= spSegs; s++) {
            const u = s / spSegs;
            const pd = u * sprayLen;
            const py = origin.y + Math.sin(u * Math.PI * 0.7) * 0.045 - u * u * 0.04;
            const hw = sprayHalfW * (0.42 + 0.65 * Math.sin(Math.pow(u, 0.6) * Math.PI * 0.85));
            const cx = origin.x + pca * pd;
            const cz = origin.z + psa * pd;
            const sw = Math.min(1, vt + u * 0.22);
            for (let ci = 0; ci < cols; ci++) {
              const cu = uCols[ci];
              const offFrac = (cu - 0.5) * 2;
              const archLift = ci === 2 ? 0 : ci === 1 || ci === 3 ? hw * 0.14 : -hw * 0.05;
              const nTilt = offFrac * (ci === 2 ? 0 : 0.34);
              const vi = pushVertex(
                b,
                cx + prx * hw * offFrac,
                py + archLift,
                cz + prz * hw * offFrac,
                pca * 0.2 + prx * nTilt,
                0.94 - Math.abs(offFrac) * 0.1,
                psa * 0.2 + prz * nTilt,
                cu,
                u,
                5,
                pIdx,
              );
              setVertexSkin(b, vi, ca * r0, 0, sa * r0, f, sw, ci === 2 ? 0.15 : 0.35 + 0.6 * u);
            }
          }
          for (let s = 0; s < spSegs; s++) {
            const r0i = spStart + s * cols;
            const r1i = r0i + cols;
            for (let ci = 0; ci < cols - 1; ci++) {
              b.indices.push(r0i + ci, r0i + ci + 1, r1i + ci, r0i + ci + 1, r1i + ci + 1, r1i + ci);
            }
          }
        }
      }
      const endPt = mainPts[mainPts.length - 1];
      const tStart = b.positions.length / 3;
      for (let s = 0; s <= 3; s++) {
        const u = s / 3;
        const d = u * 0.22;
        const hw = 0.08 * (1 - 0.65 * u);
        const py = endPt.y - u * 0.05;
        const cx = endPt.x + ca * d;
        const cz = endPt.z + sa * d;
        const iL = pushVertex(b, cx - rx * hw, py + hw * 0.2, cz - rz * hw, ca * 0.3, 0.9, sa * 0.3, 0, u, 5, pIdx);
        const iC = pushVertex(b, cx, py, cz, ca * 0.3, 0.96, sa * 0.3, 0.5, u, 5, pIdx);
        const iR = pushVertex(b, cx + rx * hw, py + hw * 0.2, cz + rz * hw, ca * 0.3, 0.9, sa * 0.3, 1, u, 5, pIdx);
        setVertexSkin(b, iL, ca * r0, 0, sa * r0, f, 0.95, 0.7);
        setVertexSkin(b, iC, ca * r0, 0, sa * r0, f, 0.95, 0.2);
        setVertexSkin(b, iR, ca * r0, 0, sa * r0, f, 0.95, 0.7);
      }
      for (let s = 0; s < 3; s++) {
        const r0i = tStart + s * 3;
        const r1i = r0i + 3;
        b.indices.push(r0i, r0i + 1, r1i, r0i + 1, r1i + 1, r1i);
        b.indices.push(r0i + 1, r0i + 2, r1i + 1, r0i + 2, r1i + 2, r1i + 1);
      }
    }

    for (let p = 0; p < 4; p++) {
      const az = p * 1.57 + 0.35 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const plumeH = 1.08 + (p % 2) * 0.1;
      const lean = 0.16 + (p % 2) * 0.05;
      const pPts: { x: number; y: number; z: number }[] = [];
      for (let s = 0; s <= 5; s++) {
        const vt = s / 5;
        pPts.push({ x: ca * Math.pow(vt, 1.5) * lean, y: vt * plumeH * 0.56, z: sa * Math.pow(vt, 1.5) * lean });
      }
      addCurvedRachis(b, pPts, 0.007, 0.003, 0, 0, 0, p, p);
      for (let lobe = 0; lobe < 6; lobe++) {
        const la = az + (lobe - 2.5) * 0.48;
        const lca = Math.cos(la);
        const lsa = Math.sin(la);
        const prx = -lsa;
        const prz = lca;
        const vt0 = 0.52 + lobe * 0.07;
        const yBase = plumeH * vt0;
        const lLen = 0.24 - Math.abs(lobe - 2.5) * 0.032;
        const startV = b.positions.length / 3;
        for (let s = 0; s <= 4; s++) {
          const u = s / 4;
          const cx = ca * Math.pow(vt0, 1.45) * lean + lca * u * 0.06;
          const cz = sa * Math.pow(vt0, 1.45) * lean + lsa * u * 0.06;
          const y = yBase + u * lLen;
          const hw = 0.044 * Math.sin(Math.pow(u, 0.55) * Math.PI * 0.94 + 0.06);
          const iL = pushVertex(b, cx - prx * hw, y, cz - prz * hw, prx * 0.5, 0.7, prz * 0.5, 0, u, 6, p);
          const iR = pushVertex(b, cx + prx * hw, y, cz + prz * hw, -prx * 0.5, 0.7, -prz * 0.5, 1, u, 6, p);
          setVertexSkin(b, iL, 0, 0, 0, p, vt0 + u * 0.25, 0.4 + 0.4 * u);
          setVertexSkin(b, iR, 0, 0, 0, p, vt0 + u * 0.25, 0.4 + 0.4 * u);
        }
        for (let s = 0; s < 4; s++) {
          const a = startV + s * 2;
          b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
    return finalizeGeometry(b);
  }

  // `ladyFern` (`form 0`) and `swordFern` (`form 4`) — `tier = 0` builds curved 3D rachises + individual twisted/V-cambered 3D pinnae (`partKind = 7` sword, `8` lady); `tier = 1` returned early above.
  const maxFronds = sword ? [9, 13, 17, 22][qIdx] : [9, 13, 18, 23][qIdx];
  const pairs = sword ? [8, 11, 15, 19][qIdx] : [7, 10, 14, 18][qIdx];
  const segsP = qIdx >= 2 ? 3 : 2;
  const spineSegs = sword ? [8, 10, 12, 14][qIdx] : [8, 10, 13, 16][qIdx];

  for (let f = 0; f < maxFronds; f++) {
    const h01 = hash01(f * 31 + variant * 13);
    const h02 = hash01(f * 73 + variant * 29);
    const az = f * 2.399963 + (h01 - 0.5) * 0.24 + azOff;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const inner = f < Math.max(2, Math.ceil(maxFronds * 0.22));
    const senescent = f >= Math.floor(maxFronds * 0.74);
    const prostrateDead = f >= maxFronds - (sword ? 3 : 2);
    const mid = !inner && !senescent;
    const cohort = inner ? 1 : senescent ? 2 : 0;
    const r0 = inner ? 0.016 + h02 * 0.016 : mid ? 0.032 + h02 * 0.025 : 0.052 + h02 * 0.036;
    const y0 = inner ? 0.015 : mid ? 0.008 : 0.0;
    const lift = (inner ? 1.08 : mid ? 0.74 : prostrateDead ? 0.052 : 0.17) * (sword ? 0.86 : 1.0) * (0.90 + 0.18 * h01);
    const reach = (inner ? 0.64 : mid ? 0.98 : prostrateDead ? 1.12 : 1.06) * (sword ? 1.06 : 1.0) * (0.88 + 0.20 * h01);
    const pIdx = cohort * 10 + (f % 9);

    const spinePts: { x: number; y: number; z: number }[] = [];
    for (let s = 0; s <= spineSegs; s++) {
      const v = s / spineSegs;
      const dist = r0 + reach * (0.84 * v + 0.16 * v * v);
      const y = Math.max(
        0.014,
        y0 + lift * Math.sin(v * Math.PI * (senescent ? 0.66 : 0.56)) * (1 - (senescent ? 0.22 : 0.08) * v * v),
      );
      spinePts.push({ x: ca * dist, y, z: sa * dist });
    }

    addCurvedRachis(b, spinePts, sword ? 0.006 : 0.0072, 0.0014, ca * r0, y0, sa * r0, f, pIdx, 0);
    addFernPinnaeAlongSpine(
      b,
      spinePts,
      ca * r0,
      y0,
      sa * r0,
      f,
      variant,
      sword,
      senescent,
      pairs,
      segsP,
      pIdx,
      0.92 + 0.16 * h01,
      0.92 + 0.16 * h01,
    );
  }

  return finalizeGeometry(b);
}

/**
 * Forb (`foxglove` 0, `bluebell` 1, `woodAnemone` 2, `ramsons` 3, `cloudberry` 4, `woodSorrel` 5):
 * Sculpted V-cambered basal & cauline/involucral/trifoliate leaves (`partKind = 0`), slender scapes/calyces
 * (`partKind = 1`), cupped 5/6-tepal blossoms & umbels (`partKind = 2`), tubular bells (`partKind = 3`),
 * and multi-drupelet aggregate berries (`partKind = 4`).
 */
export function makeForbGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const form = opts.form ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const spire = form === 0;
  const raceme = form === 1;
  const anemone = form === 2;
  const umbel = form === 3;
  const berry = form === 4;
  const sorrel = form === 5;
  const cup = anemone || umbel || sorrel;
  const azOff = jitter(variant, 41) * 0.8;
  const forbAspects = [3.857, 1.5, 1.053, 1.214, 0.9, 0.75];
  const yAspect = forbAspects[form] ?? 1.0;
  const b = createBuilder(yAspect, 1, "forb", form, tier, quality);

  if (tier === 1 && !sorrel) {
    // Low-poly LOD forb: 4 basal leaves + 2 single-quad stalks + 2 diamond blossoms (~18 tris).
    for (let l = 0; l < 4; l++) {
      const az = (l / 4) * Math.PI * 2 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa * (raceme ? 0.14 : umbel ? 0.28 : 0.24);
      const rz = ca * (raceme ? 0.14 : umbel ? 0.28 : 0.24);
      const i0 = pushVertex(b, -rx * 0.4, 0, -rz * 0.4, ca * 0.2, 0.98, sa * 0.2, 0.2, 0, 0, 0);
      const i1 = pushVertex(b, rx * 0.4, 0, rz * 0.4, ca * 0.2, 0.98, sa * 0.2, 0.8, 0, 0, 0);
      const i2 = pushVertex(b, ca * 0.82 - rx * 0.55, 0.18, sa * 0.82 - rz * 0.55, ca * 0.35, 0.94, sa * 0.35, 0, 1, 0, 0);
      const i3 = pushVertex(b, ca * 0.82 + rx * 0.55, 0.18, sa * 0.82 + rz * 0.55, ca * 0.35, 0.94, sa * 0.35, 1, 1, 0, 0);
      setVertexSkin(b, i0, 0, 0, 0, l, 0, 0);
      setVertexSkin(b, i1, 0, 0, 0, l, 0, 0);
      setVertexSkin(b, i2, 0, 0, 0, l, 0.45, 0.6);
      setVertexSkin(b, i3, 0, 0, 0, l, 0.45, 0.6);
      b.indices.push(i0, i1, i2, i1, i3, i2);
    }
    for (let st = 0; st < 2; st++) {
      const az = st * Math.PI * 0.9 + 0.4 + azOff;
      const dx = Math.cos(az);
      const dz = Math.sin(az);
      const rx = -dz * 0.025;
      const rz = dx * 0.025;
      const maxH = cup ? 0.82 : spire ? 1.04 : berry ? 0.86 : 0.92;
      const s0 = pushVertex(b, -rx, 0, -rz, dx * 0.7, 0.7, dz * 0.7, 0, 0, 1, st % 2);
      const s1 = pushVertex(b, rx, 0, rz, dx * 0.7, 0.7, dz * 0.7, 1, 0, 1, st % 2);
      const s2 = pushVertex(b, dx * 0.2 - rx * 0.5, maxH, dz * 0.2 - rz * 0.5, dx * 0.7, 0.7, dz * 0.7, 0, 1, 1, st % 2);
      const s3 = pushVertex(b, dx * 0.2 + rx * 0.5, maxH, dz * 0.2 + rz * 0.5, dx * 0.7, 0.7, dz * 0.7, 1, 1, 1, st % 2);
      setVertexSkin(b, s0, 0, 0, 0, st, 0, 0);
      setVertexSkin(b, s1, 0, 0, 0, st, 0, 0);
      setVertexSkin(b, s2, 0, 0, 0, st, 0.95, 0.3);
      setVertexSkin(b, s3, 0, 0, 0, st, 0.95, 0.3);
      b.indices.push(s0, s1, s2, s1, s3, s2);
      const fk = berry ? 4 : cup ? 2 : 3;
      const fy = maxH * (cup || berry ? 0.94 : 0.76);
      const fx = dx * 0.18;
      const fz = dz * 0.18;
      const r = umbel ? 0.16 : cup ? 0.12 : 0.09;
      const f0 = pushVertex(b, fx - r, fy, fz, 0, 0.95, 0.3, 0, 0.5, fk, st % 2);
      const f1 = pushVertex(b, fx + r, fy, fz, 0, 0.95, 0.3, 1, 0.5, fk, st % 2);
      const f2 = pushVertex(b, fx, fy + r * 0.6, fz + r, 0, 0.85, 0.5, 0.5, 1, fk, st % 2);
      const f3 = pushVertex(b, fx, fy - r * 0.4, fz - r, 0, 0.85, -0.5, 0.5, 0, fk, st % 2);
      setVertexSkin(b, f0, 0, 0, 0, st, 0.88, 0.8);
      setVertexSkin(b, f1, 0, 0, 0, st, 0.88, 0.8);
      setVertexSkin(b, f2, 0, 0, 0, st, 0.92, 0.9);
      setVertexSkin(b, f3, 0, 0, 0, st, 0.84, 0.7);
      b.indices.push(f0, f1, f2, f0, f3, f1);
    }
    return finalizeGeometry(b);
  }

  // Basal foliage layer (`partKind = 0`) with biological age cohorts (`cohort = 1` juvenile, `2` senescent) and 3D basal bryophyte collars (`cohort = 3`).
  if (!sorrel && qIdx >= 1) {
    const collarCards = [0, 4, 6, 8][qIdx];
    for (let c = 0; c < collarCards; c++) {
      const h0 = hash01(c * 59 + variant * 23);
      const ang = (c / collarCards) * Math.PI * 2 + h0 * 0.45 + azOff;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rx = -sa;
      const rz = ca;
      const rIn = (spire ? 0.07 : berry ? 0.08 : 0.05) + 0.05 * h0;
      const wCol = (spire ? 0.18 : 0.16) + 0.06 * h0;
      const hCol = (0.09 + 0.05 * h0) / yAspect;
      const cIdx = 30 + (c % 2);
      const bx = ca * rIn;
      const bz = sa * rIn;
      const i0 = pushVertex(b, bx - rx * wCol, -0.015 / yAspect, bz - rz * wCol, ca * 0.45, 0.86, sa * 0.45, 0.06, 0.06, 0, cIdx);
      const i1 = pushVertex(b, bx + rx * wCol, -0.015 / yAspect, bz + rz * wCol, ca * 0.45, 0.86, sa * 0.45, 0.94, 0.06, 0, cIdx);
      const i2 = pushVertex(b, bx + ca * 0.11 - rx * wCol * 0.7, hCol, bz + sa * 0.11 - rz * wCol * 0.7, ca * 0.6, 0.76, sa * 0.6, 0.12, 0.94, 0, cIdx);
      const i3 = pushVertex(b, bx + ca * 0.11 + rx * wCol * 0.7, hCol, bz + sa * 0.11 + rz * wCol * 0.7, ca * 0.6, 0.76, sa * 0.6, 0.88, 0.94, 0, cIdx);
      setVertexSkin(b, i0, bx, 0, bz, c % 6, 0, 0);
      setVertexSkin(b, i1, bx, 0, bz, c % 6, 0, 0);
      setVertexSkin(b, i2, bx, 0, bz, c % 6, 0.12, 0.06);
      setVertexSkin(b, i3, bx, 0, bz, c % 6, 0.12, 0.06);
      b.indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  if (sorrel) {
    // Wide creeping stoloniferous Oxalis mat with individual 3D V-folded heart leaflets (`addSorrelCluster`) overlapping into broad carpets.
    const petioleCount = tier === 1 ? [6, 9, 12, 16][qIdx] : [12, 18, 26, 36][qIdx];
    for (let pt = 0; pt < petioleCount; pt++) {
      const h01 = hash01(pt * 43 + variant * 19);
      const h02 = hash01(pt * 79 + variant * 31);
      const h03 = hash01(pt * 113 + variant * 41);
      const az = pt * 2.399963 + 0.3 + azOff + (h01 - 0.5) * 0.34;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const stratum = pt % 3;
      const r0 = 0.04 + Math.sqrt((pt + 0.5) / petioleCount) * 0.68 + (h03 - 0.5) * 0.08;
      const reach = 0.08 + h01 * 0.14;
      const tipX = ca * (r0 + reach);
      const tipZ = sa * (r0 + reach);
      const tipY = 0.18 + stratum * 0.115 + h02 * 0.11;
      const cohort = pt % 7 === 6 ? 2 : stratum === 0 && pt % 4 === 1 ? 1 : 0;
      const pIdx = cohort * 10 + (pt % 2);
      if (tier === 0) {
        addCurvedRachis(
          b,
          [
            { x: ca * r0, y: 0, z: sa * r0 },
            { x: ca * (r0 + reach * 0.55), y: tipY * 0.62, z: sa * (r0 + reach * 0.55) },
            { x: tipX, y: tipY, z: tipZ },
          ],
          0.0085,
          0.0042,
          ca * r0,
          0,
          sa * r0,
          pt % 8,
          pt % 2,
          1,
        );
      } else {
        const rxS = -sa * 0.006;
        const rzS = ca * 0.006;
        addQuad(
          b,
          [ca * r0 - rxS, 0, sa * r0 - rzS],
          [ca * r0 + rxS, 0, sa * r0 + rzS],
          [tipX - rxS, tipY, tipZ - rzS],
          [tipX + rxS, tipY, tipZ + rzS],
          [ca * 0.3, 0.9, sa * 0.3],
          1,
          pt % 2,
        );
      }
      const leafletLen = 0.135 + h01 * 0.048;
      const tiltPitch = -0.18 + (pt % 5) * 0.14;
      addSorrelCluster(
        b,
        tipX,
        tipY,
        tipZ,
        ca * r0,
        0,
        sa * r0,
        az + h02 * 1.4,
        leafletLen,
        tiltPitch,
        0,
        pIdx,
        pt % 8,
        0.84,
        pt * 17 + variant,
      );
    }
  } else {
    const leafCount = raceme
      ? [14, 19, 24, 30][qIdx]
      : umbel
        ? [9, 12, 14, 18][qIdx]
        : spire
          ? [12, 16, 20, 26][qIdx]
          : [8, 10, 12, 16][qIdx];
    for (let l = 0; l < leafCount; l++) {
      const h01 = hash01(l * 41 + variant * 17);
      const az = l * 2.399963 + 0.25 + azOff + (h01 - 0.5) * 0.18;
      const bx = spire ? Math.cos(az) * (0.04 + 0.06 * h01) : berry ? Math.cos(az) * (0.08 + 0.08 * h01) : 0;
      const bz = spire ? Math.sin(az) * (0.04 + 0.06 * h01) : berry ? Math.sin(az) * (0.08 + 0.08 * h01) : 0;
      const outerSenesc = l >= Math.floor(leafCount * 0.75);
      const innerJuv = l < Math.max(2, Math.floor(leafCount * 0.18));
      const cohort = outerSenesc ? 2 : innerJuv ? 1 : 0;
      const by = spire ? (l % 3) * 0.01 : berry ? 0.04 : 0.0;
      const reach = (raceme ? 0.68 + h01 * 0.28 : umbel ? 0.84 + h01 * 0.22 : spire ? 0.94 + h01 * 0.30 : berry ? 0.56 + h01 * 0.16 : 0.44 + h01 * 0.16) * (outerSenesc ? 0.94 : 1.0);
      const halfWMax = raceme ? 0.058 : umbel ? 0.235 : spire ? 0.26 : berry ? 0.265 : 0.185;
      const liftY = raceme ? (0.24 + (l < 10 ? 0.16 : 0.05)) / yAspect : umbel ? 0.34 + (l < 5 ? 0.14 : 0.04) : spire ? (outerSenesc ? 0.08 : innerJuv ? 0.38 : 0.22) / yAspect : berry ? 0.3 + h01 * 0.12 : 0.18;
      const tipY = raceme ? -0.12 / yAspect : umbel ? -0.06 : spire ? (outerSenesc ? -0.03 : -0.06) / yAspect : -0.03;
      // CRITICAL: keep ones digit `l % 2` in `0..1` so `partActive` NEVER culls basal leaves on `sp.parts = 2` species (`foxglove`, `ramsons`, `woodAnemone`, `cloudberry`)!
      addBasalLeafBlade(b, bx, by, bz, az, reach, liftY, tipY, halfWMax, cohort * 10 + (l % 2), cohort * 10 + (l % 2), spire || raceme ? 4 : 5);
    }
  }

  if (spire) {
    // Tall foxglove racemes (`2` spires, `partIndex = st % 2`): cauline leaves (`0`), 5-sepal calyces & apical green buds (`1`), inflated pendulous bells (`3`).
    for (let st = 0; st < 2; st++) {
      const az = st * 2.45 + 0.4 + azOff;
      const dirX = Math.cos(az);
      const dirZ = Math.sin(az);
      const maxH = st === 0 ? 0.94 : 0.76;
      const maxLean = st === 0 ? 0.1 : 0.19;
      const baseOffX = st === 1 ? dirX * 0.07 : 0;
      const baseOffZ = st === 1 ? dirZ * 0.07 : 0;
      const stalkPts: { x: number; y: number; z: number }[] = [];
      for (let s = 0; s <= 7; s++) {
        const v = s / 7;
        stalkPts.push({
          x: baseOffX + dirX * Math.pow(v, 1.8) * maxLean,
          y: maxH * v,
          z: baseOffZ + dirZ * Math.pow(v, 1.8) * maxLean,
        });
      }
      const sides = 5;
      const stride = sides + 1;
      const stStart = b.positions.length / 3;
      for (let s = 0; s < stalkPts.length; s++) {
        const v = s / (stalkPts.length - 1);
        const p = stalkPts[s];
        const rad = 0.038 * (1 - 0.62 * v);
        for (let k = 0; k <= sides; k++) {
          const th = (k / sides) * Math.PI * 2;
          const cx = Math.cos(th);
          const cz = Math.sin(th);
          const iv = pushVertex(b, p.x + cx * rad, p.y, p.z + cz * rad, cx, 0.1, cz, k / sides, v, 1, st);
          setVertexSkin(b, iv, 0, 0, 0, st, v, 0.1);
        }
      }
      for (let s = 0; s < stalkPts.length - 1; s++) {
        for (let k = 0; k < sides; k++) {
          const a = stStart + s * stride + k;
          const c = a + stride;
          b.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }

      // Prominent ascending cauline stem leaves climbing the lower-mid stalk (`vt = 0.06..0.46`, `partIndex = sl % 2`).
      const stemLeaves = st === 0 ? [5, 7, 9, 11][qIdx] : [3, 4, 5, 6][qIdx];
      for (let sl = 0; sl < stemLeaves; sl++) {
        const frac = sl / Math.max(1, stemLeaves - 1);
        const vt = 0.06 + frac * 0.40;
        const px = baseOffX + dirX * Math.pow(vt, 1.8) * maxLean;
        const pz = baseOffZ + dirZ * Math.pow(vt, 1.8) * maxLean;
        const py = maxH * vt;
        const lAz = az + sl * 2.399963 + 0.5;
        const sScale = 1 - frac * 0.64;
        addBasalLeafBlade(b, px, py, pz, lAz, 0.54 * sScale, (0.20 * sScale) / yAspect, -0.04 / yAspect, 0.18 * sScale, sl % 2, sl % 2, 3);
      }

      const bells = st === 0 ? [10, 14, 19, 26][qIdx] : [5, 7, 9, 14][qIdx];
      const bellSegsHi = [9, 10, 12, 14][qIdx];
      const bellSegsLo = [6, 7, 8, 10][qIdx];
      for (let bl = 0; bl < bells; bl++) {
        const t = bl / Math.max(1, bells - 1);
        const vt = 0.28 + t * 0.52;
        // Broad secund frontal sweep with fuller thimble bells hugging the sturdy stalk.
        const bellYaw = az + Math.sin(bl * 2.15 + st) * 0.88 + ((bl % 3) - 1) * 0.24;
        const stemX = baseOffX + dirX * Math.pow(vt, 1.8) * maxLean;
        const stemZ = baseOffZ + dirZ * Math.pow(vt, 1.8) * maxLean;
        const cx = stemX + Math.cos(bellYaw) * 0.056;
        const cz = stemZ + Math.sin(bellYaw) * 0.056;
        const cy = maxH * vt;
        const sizeScale = 1 - 0.34 * t;
        if (qIdx >= 1) {
          addBasalLeafBlade(b, stemX, cy + 0.01 / yAspect, stemZ, bellYaw, 0.095 * sizeScale, 0.025 / yAspect, -0.02 / yAspect, 0.028 * sizeScale, st, 0, 2);
        }
        addCalyxStar(b, cx, cy + 0.014 / yAspect, cz, 0.054 * sizeScale, 1, st, st, vt);
        const blStart = b.positions.length / 3;
        addTubularBell(b, cx, cy, cz, Math.cos(bellYaw), Math.sin(bellYaw), 0.072 * sizeScale, 0.23 * sizeScale, 3, st, 1.35, true, t < 0.26 ? bellSegsHi : bellSegsLo, t >= 0.26);
        const blEnd = b.positions.length / 3;
        for (let vi = blStart; vi < blEnd; vi++) {
          const uvY = b.uvs[vi * 2 + 1];
          setVertexSkin(b, vi, cx, cy, cz, st, vt, uvY * 0.35, 0.5 + uvY * 0.5);
        }
      }

      // Dense overlapping spire of plump ovoid unopened buds crowning spire apex (`vt = 0.80..0.98`).
      const buds = st === 0 ? [7, 9, 12, 16][qIdx] : [3, 5, 6, 9][qIdx];
      for (let bd = 0; bd < buds; bd++) {
        const budT = bd / Math.max(1, buds - 1);
        const vt = 0.80 + budT * 0.18;
        const budYaw = az + Math.sin(bd * 2.15 + st) * 0.72;
        const budR = 0.068 * (1 - 0.42 * budT);
        const lat = 0.048 * (1 - 0.55 * budT);
        const cx = baseOffX + dirX * Math.pow(vt, 1.8) * maxLean + Math.cos(budYaw) * lat;
        const cz = baseOffZ + dirZ * Math.pow(vt, 1.8) * maxLean + Math.sin(budYaw) * lat;
        const cy = maxH * vt;
        addEllipsoidOrb(b, cx, cy, cz, budR, (budR * 1.85) / yAspect, budR, 1, st, 2, 4, st, vt);
      }
    }
    return finalizeGeometry(b);
  }

  if (raceme) {
    // Arching shepherd's-crook scapes (`partKind = 1`) carrying flared nodding bluebell flowers (`partKind = 3`).
    const scapes = [3, 4, 5, 7][qIdx];
    const bellCount = [5, 6, 7, 9][qIdx];
    const bellSegHi = [8, 9, 10, 12][qIdx];
    const bellSegLo = [6, 7, 8, 10][qIdx];
    for (let st = 0; st < scapes; st++) {
      const h01 = hash01(st * 61 + variant * 23);
      const az = st * 2.399963 + 0.35 + azOff + (h01 - 0.5) * 0.25;
      const dirX = Math.cos(az);
      const dirZ = Math.sin(az);
      const rx = -dirZ * 0.015;
      const rz = dirX * 0.015;
      const maxH = (0.98 - st * 0.065) * (0.95 + 0.1 * h01);
      const maxLean = 0.34 + (st % 2) * 0.1;
      const segs = 8;
      const evalScape = (v: number) => {
        const crook = v > 0.5 ? (v - 0.5) / 0.5 : 0;
        const dist = Math.pow(v, 1.6) * maxLean + crook * 0.11;
        const y = maxH * (v < 0.7 ? v * 1.16 : 0.812 + (v - 0.7) * 0.32 - crook * crook * 0.18);
        return { x: dirX * dist, y, z: dirZ * dist };
      };
      const stStart = b.positions.length / 3;
      const pIdx = st % 3;
      for (let s = 0; s <= segs; s++) {
        const v = s / segs;
        const p = evalScape(v);
        const w = 1 - 0.55 * v;
        const ia = pushVertex(b, p.x - rx * w, p.y, p.z - rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 0, v, 1, pIdx);
        const ib = pushVertex(b, p.x + rx * w, p.y, p.z + rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 1, v, 1, pIdx);
        setVertexSkin(b, ia, 0, 0, 0, st, v, v * 0.2);
        setVertexSkin(b, ib, 0, 0, 0, st, v, v * 0.2);
      }
      for (let s = 0; s < segs; s++) {
        const a = stStart + s * 2;
        b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      for (let bl = 0; bl < bellCount; bl++) {
        const t = bl / Math.max(1, bellCount - 1);
        const vt = 0.46 + t * 0.52;
        const sp = evalScape(vt);
        const sideA = az + (bl % 2 === 0 ? 0.52 : -0.52);
        const bx = sp.x + Math.cos(sideA) * 0.048;
        const bz = sp.z + Math.sin(sideA) * 0.048;
        const by = sp.y - 0.012 / yAspect;
        const blStart = b.positions.length / 3;
        addTubularBell(b, bx, by, bz, Math.cos(sideA), Math.sin(sideA), 0.048 * (1 - 0.18 * t), 0.125 * (1 - 0.16 * t), 3, pIdx, 0.56, false, t < 0.35 ? bellSegHi : bellSegLo, t >= 0.35);
        const blEnd = b.positions.length / 3;
        for (let vi = blStart; vi < blEnd; vi++) {
          const uvY = b.uvs[vi * 2 + 1];
          setVertexSkin(b, vi, bx, by, bz, st, vt, uvY * 0.4, 0.5 + uvY * 0.5);
        }
      }
    }
    return finalizeGeometry(b);
  }

  if (umbel) {
    // `form 3` (`ramsons`): tall triangular scapes (`partKind = 1`) each with radiating pedicel spokes (`1`) and starry 6-tepal white florets (`2`).
    const scapeCount = [2, 3, 4, 5][qIdx];
    const floretCount = [10, 14, 18, 24][qIdx];
    for (let st = 0; st < scapeCount; st++) {
      const h01 = hash01(st * 73 + variant * 19);
      const az = st * 2.399963 + 0.4 + azOff;
      const dirX = Math.cos(az);
      const dirZ = Math.sin(az);
      const rx = -dirZ * 0.016;
      const rz = dirX * 0.016;
      const maxH = (0.98 - st * 0.065) * (0.94 + 0.1 * h01);
      const maxLean = st === 0 ? 0.11 : 0.22;
      const segs = 5;
      const pIdx = st % 2;
      const stStart = b.positions.length / 3;
      for (let s = 0; s <= segs; s++) {
        const v = s / segs;
        const lx = dirX * Math.pow(v, 1.4) * maxLean;
        const lz = dirZ * Math.pow(v, 1.4) * maxLean;
        const y = maxH * v;
        const w = 1 - 0.45 * v;
        const ia = pushVertex(b, lx - rx * w, y, lz - rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 0, v, 1, pIdx);
        const ib = pushVertex(b, lx + rx * w, y, lz + rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 1, v, 1, pIdx);
        setVertexSkin(b, ia, 0, 0, 0, st, v, v * 0.2);
        setVertexSkin(b, ib, 0, 0, 0, st, v, v * 0.2);
      }
      for (let s = 0; s < segs; s++) {
        const a = stStart + s * 2;
        b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const ux = dirX * maxLean;
      const uz = dirZ * maxLean;
      const uy = maxH;
      const florets = floretCount;
      for (let fl = 0; fl < florets; fl++) {
        const isTop = fl === 0;
        const ringAz = fl * 2.399963 + st * 1.1;
        const tilt = isTop ? 0.08 : 0.36 + (fl % 3) * 0.28;
        const pedR = isTop ? 0.015 : 0.072 + (fl % 2) * 0.038;
        const nx = Math.cos(ringAz) * Math.sin(tilt);
        const nz = Math.sin(ringAz) * Math.sin(tilt);
        const ny = Math.cos(tilt);
        const fx = ux + Math.cos(ringAz) * pedR;
        const fz = uz + Math.sin(ringAz) * pedR;
        const fy = uy + (ny * 0.095) / yAspect;
        // Radiating umbel pedicel spoke (`partKind = 1`)
        const pedPerpX = -Math.sin(ringAz) * 0.005;
        const pedPerpZ = Math.cos(ringAz) * 0.005;
        const pedV = b.positions.length / 3;
        addQuad(
          b,
          [ux - pedPerpX, uy, uz - pedPerpZ],
          [ux + pedPerpX, uy, uz + pedPerpZ],
          [fx - pedPerpX, fy, fz - pedPerpZ],
          [fx + pedPerpX, fy, fz + pedPerpZ],
          [nx, ny, nz],
          1,
          pIdx,
        );
        for (let vi = 0; vi < 4; vi++) setVertexSkin(b, pedV + vi, 0, 0, 0, st, vi >= 2 ? 0.94 : 0.85, 0.2);
        const flStart = b.positions.length / 3;
        addCuppedBlossom(b, fx, fy, fz, nx, ny, nz, 0.062, ringAz, 2, pIdx, 6);
        const flEnd = b.positions.length / 3;
        for (let vi = flStart; vi < flEnd; vi++) {
          const uvY = b.uvs[vi * 2 + 1];
          setVertexSkin(b, vi, 0, 0, 0, st, 0.96, uvY > 0.2 ? 0.9 : 0.25);
        }
      }
    }
    return finalizeGeometry(b);
  }

  if (berry) {
    // `form 4` (`cloudberry`): erect bog stems (`partKind = 1`), 5-sepal star calyces (`1`), and 9-drupelet golden amber berries (`partKind = 4`).
    const scapes = [2, 3, 4, 5][qIdx];
    for (let st = 0; st < scapes; st++) {
      const h01 = hash01(st * 67 + variant * 23);
      const az = st * 2.399963 + 0.35 + azOff;
      const dx = Math.cos(az);
      const dz = Math.sin(az);
      const rx = -dz * 0.015;
      const rz = dx * 0.015;
      const maxH = (0.94 - st * 0.08) * (0.94 + 0.1 * h01);
      const lean = 0.14 + (st % 2) * 0.08;
      const pIdx = st % 2;
      const stStart = b.positions.length / 3;
      for (let s = 0; s <= 4; s++) {
        const v = s / 4;
        const lx = dx * Math.pow(v, 1.3) * lean;
        const lz = dz * Math.pow(v, 1.3) * lean;
        const y = maxH * v;
        const ia = pushVertex(b, lx - rx, y, lz - rz, dx * 0.7, 0.7, dz * 0.7, 0, v, 1, pIdx);
        const ib = pushVertex(b, lx + rx, y, lz + rz, dx * 0.7, 0.7, dz * 0.7, 1, v, 1, pIdx);
        setVertexSkin(b, ia, 0, 0, 0, st, v, v * 0.2);
        setVertexSkin(b, ib, 0, 0, 0, st, v, v * 0.2);
      }
      for (let s = 0; s < 4; s++) {
        const a = stStart + s * 2;
        b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const fx = dx * lean;
      const fz = dz * lean;
      const fy = maxH;
      addCalyxStar(b, fx, fy - 0.01 / yAspect, fz, 0.11, 1, pIdx, st, 0.88);
      // 9-drupelet aggregate ruby-amber cloudberry (`partKind = 4`)
      addEllipsoidOrb(b, fx, fy + 0.095 / yAspect, fz, 0.048, 0.048 / yAspect, 0.048, 4, pIdx, 3, 6, st, 0.95);
      for (let d = 0; d < 8; d++) {
        const da = (d / 8) * Math.PI * 2 + st * 0.6;
        const rowY = (d < 4 ? 0.032 : 0.072) / yAspect;
        const ringR = d < 4 ? 0.056 : 0.042;
        addEllipsoidOrb(b, fx + Math.cos(da) * ringR, fy + rowY, fz + Math.sin(da) * ringR, 0.042, 0.042 / yAspect, 0.042, 4, pIdx, 3, 6, st, 0.95);
      }
    }
    return finalizeGeometry(b);
  }

  // `form 2` (`woodAnemone`) & `form 5` (`woodSorrel`): slender flower pedicels + involucral bracts (`woodAnemone`) + tilted 5/6-petal blossoms (`partKind = 2`).
  const stemTotal = sorrel ? (tier === 1 ? 1 : 2) : 5;
  const partMod = sorrel ? 3 : 2;
  const petalCnt = anemone ? 6 : 5;
  for (let st = 0; st < stemTotal; st++) {
    const h01 = hash01(st * 59 + variant * 17);
    const az = st * 2.399963 + 0.35 + azOff;
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const rx = -dirZ * 0.013;
    const rz = dirX * 0.013;
    const maxH = sorrel
      ? (st === 0 ? 0.74 : 0.66) * (0.95 + 0.10 * h01)
      : (st === 0 ? 0.92 : st === 1 ? 0.84 : st === 2 ? 0.78 : 0.7) * (0.94 + 0.12 * h01);
    const maxLean = sorrel ? 0.22 : st === 0 ? 0.16 : 0.28;
    const segs = 4;
    const stStart = b.positions.length / 3;
    const pIdx = st % partMod;
    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      const lx = dirX * Math.pow(v, 1.45) * maxLean;
      const lz = dirZ * Math.pow(v, 1.45) * maxLean;
      const y = maxH * v;
      const w = 1 - 0.5 * v;
      const ia = pushVertex(b, lx - rx * w, y, lz - rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 0, v, 1, pIdx);
      const ib = pushVertex(b, lx + rx * w, y, lz + rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 1, v, 1, pIdx);
      setVertexSkin(b, ia, 0, 0, 0, st, v, v * 0.2);
      setVertexSkin(b, ib, 0, 0, 0, st, v, v * 0.2);
    }
    for (let s = 0; s < segs; s++) {
      const a = stStart + s * 2;
      b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    if (anemone) {
      // Whorl of 3 spreading ternate involucral bracts midway up each wood anemone flower stem!
      const vtBr = 0.56;
      const brX = dirX * Math.pow(vtBr, 1.45) * maxLean;
      const brZ = dirZ * Math.pow(vtBr, 1.45) * maxLean;
      const brY = maxH * vtBr;
      for (let br = 0; br < 3; br++) {
        addBasalLeafBlade(b, brX, brY, brZ, az + br * ((Math.PI * 2) / 3), 0.3, 0.04, -0.06, 0.15, st, 0);
      }
    }
    const fx = dirX * maxLean;
    const fz = dirZ * maxLean;
    const fy = maxH + 0.012;
    const flStart = b.positions.length / 3;
    const tiltSide = 0.45 + (st % 2) * 0.18;
    addCuppedBlossom(b, fx, fy, fz, dirX * tiltSide, 0.88, dirZ * tiltSide, anemone ? 0.165 : 0.098, az * 1.2, 2, pIdx, petalCnt);
    const flEnd = b.positions.length / 3;
    for (let vi = flStart; vi < flEnd; vi++) {
      const uvY = b.uvs[vi * 2 + 1];
      setVertexSkin(b, vi, 0, 0, 0, st, 0.96, uvY > 0.2 ? 0.95 : 0.25);
    }
  }

  return finalizeGeometry(b);
}

/** Add a low-poly 4-sided raised pyramidal veil wart seated flush along a mushroom cap normal (`partKind = 4`). */
function addCapWart(
  b: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  rad: number,
  h: number,
  partIndex: number,
  ox: number,
  oz: number,
  ch: number,
): void {
  const nl = Math.hypot(nx, ny, nz) || 1;
  const ax = nx / nl;
  const ay = ny / nl;
  const az = nz / nl;
  const ux = Math.abs(ay) < 0.9 ? 0 : 1;
  const uy = Math.abs(ay) < 0.9 ? 1 : 0;
  let t1x = uy * az;
  let t1y = -ux * az;
  let t1z = ux * ay - uy * ax;
  const t1l = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1l;
  t1y /= t1l;
  t1z /= t1l;
  const t2x = ay * t1z - az * t1y;
  const t2y = az * t1x - ax * t1z;
  const t2z = ax * t1y - ay * t1x;
  const invY = 1 / b.yAspect;
  const peak = pushVertex(b, cx + ax * h, cy + ay * h * invY, cz + az * h, ax, ay, az, 0.5, 0.95, 4, partIndex);
  setVertexSkin(b, peak, ox, 0, oz, ch, 0.35, 0.1);
  const sides = 6;
  const ringMid: number[] = [];
  const ringBot: number[] = [];
  for (let k = 0; k <= sides; k++) {
    const th = (k / sides) * Math.PI * 2 + 0.25;
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    const rx = t1x * cs + t2x * sn;
    const ry = t1y * cs + t2y * sn;
    const rz = t1z * cs + t2z * sn;
    const midV = pushVertex(b, cx + rx * rad * 0.62 + ax * h * 0.68, cy + (ry * rad * 0.62 + ay * h * 0.68) * invY, cz + rz * rad * 0.62 + az * h * 0.68, ax * 0.82 + rx * 0.56, ay * 0.82 + ry * 0.56, az * 0.82 + rz * 0.56, k / sides, 0.58, 4, partIndex);
    const botV = pushVertex(b, cx + rx * rad, cy + ry * rad * invY, cz + rz * rad, ax * 0.45 + rx * 0.88, ay * 0.45 + ry * 0.88, az * 0.45 + rz * 0.88, k / sides, 0.15, 4, partIndex);
    setVertexSkin(b, midV, ox, 0, oz, ch, 0.35, 0.1);
    setVertexSkin(b, botV, ox, 0, oz, ch, 0.35, 0.1);
    ringMid.push(midV);
    ringBot.push(botV);
  }
  for (let k = 0; k < sides; k++) {
    b.indices.push(peak, ringMid[k + 1], ringMid[k]);
    b.indices.push(ringMid[k], ringMid[k + 1], ringBot[k], ringMid[k + 1], ringBot[k + 1], ringBot[k]);
  }
}

/**
 * Fungi (`flyAgaric` 0, `chanterelle` 1, `boletus` 2, `inkcap` 3):
 * Species-specific 3D sporocarps: bulbous volva + hanging skirt + 3D raised warts (`0`),
 * seamless infundibuliform golden fluted funnels (`1`), stout barrel-stipe ceps (`2`),
 * and crowded caespitose pleated conical bell troops (`3`).
 */
export function makeFungiGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const form = opts.form ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const azOff = jitter(variant, 61) * 0.9;
  const fungiAspects = [1.231, 1.0, 1.25, 1.625];
  const yAspect = fungiAspects[form] ?? 1.0;
  const b = createBuilder(yAspect, 1, "fungi", form, tier, quality);

  const chant = form === 1;
  const bolet = form === 2;
  const ink = form === 3;

  if (tier === 1) {
    // Low-poly LOD fungi: 2 bodies of 6-sided stipes + simple 6-sided dome caps (~44 tris).
    const sides = 6;
    const stride = sides + 1;
    for (let m = 0; m < 2; m++) {
      const ang = m * 2.2 + azOff;
      const dist = m === 0 ? 0 : 0.38;
      const ox = Math.cos(ang) * dist;
      const oz = Math.sin(ang) * dist;
      const s = m === 0 ? 1.0 : 0.72;
      const stipeH = 0.66 * s;
      const sBase = b.positions.length / 3;
      for (let row = 0; row <= 1; row++) {
        const y = -0.02 + row * stipeH;
        const rr = row === 0 ? (bolet ? 0.24 : 0.14) * s : (bolet ? 0.16 : 0.09) * s;
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const vi = pushVertex(b, ox + Math.cos(th) * rr, y, oz + Math.sin(th) * rr, Math.cos(th), 0.1, Math.sin(th), i / sides, row, 0, m % 2);
          setVertexSkin(b, vi, ox, 0, oz, m, row * 0.3, 0);
        }
      }
      for (let i = 0; i < sides; i++) {
        const a = sBase + i;
        const c = a + stride;
        b.indices.push(a, a + 1, c, a + 1, c + 1, c);
      }
      const capApex = pushVertex(b, ox, stipeH + (chant ? 0.08 : ink ? 0.42 : 0.34) * s, oz, 0, 1, 0, 0, 0.5, 1, m % 2);
      setVertexSkin(b, capApex, ox, 0, oz, m, 0.35, 0.1);
      const capRing: number[] = [];
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const cr = (ink ? 0.32 : 0.58) * s;
        const ci = pushVertex(b, ox + Math.cos(th) * cr, stipeH + (chant ? 0.22 : -0.04) * s, oz + Math.sin(th) * cr, Math.cos(th) * 0.85, 0.5, Math.sin(th) * 0.85, 1, i / sides, 1, m % 2);
        setVertexSkin(b, ci, ox, 0, oz, m, 0.35, 0.28);
        capRing.push(ci);
      }
      for (let i = 0; i < sides; i++) b.indices.push(capApex, capRing[i + 1], capRing[i]);
    }
    return finalizeGeometry(b);
  }

  if (chant) {
    // `form 1` (`chanterelle`): gregarious infundibuliform golden funnels with rolled meaty wavy rims & bifurcating false-gill flutes.
    const allSpecs: [number, number, number, number, number][] = [
      [0.0, 0.0, 1.0, 0.1, 0.02],
      [-0.58, 0.22, 0.78, -0.18, 0.06],
      [0.54, -0.17, 0.84, 0.2, -0.05],
      [0.22, 0.51, 0.68, 0.12, 0.15],
      [-0.29, -0.46, 0.64, -0.1, -0.16],
      [0.71, 0.29, 0.56, 0.24, 0.09],
      [-0.48, -0.18, 0.52, -0.22, -0.04],
      [0.18, -0.58, 0.48, 0.08, -0.20],
      [-0.14, 0.66, 0.44, -0.06, 0.22],
    ];
    const specs = allSpecs.slice(0, [4, 5, 7, 9][qIdx]);
    const sides = [16, 22, 28, 36][qIdx];
    const stride = sides + 1;
    const extRings = [7, 9, 11, 12][qIdx];
    const topRings = [3, 4, 5, 6][qIdx];
    for (let m = 0; m < specs.length; m++) {
      const [bx, bz, s, leanX, leanZ] = specs[m];
      const ox = bx * Math.cos(azOff) - bz * Math.sin(azOff);
      const oz = bx * Math.sin(azOff) + bz * Math.cos(azOff);
      const pIdx = m % 3;
      const totalH = 0.88 * s;

      // Exterior vase: `t = 0` ground foot -> `0.55` gill neck -> `0.90` meaty rolled torus margin -> `1.0` rim crest.
      const extStart = b.positions.length / 3;
      for (let row = 0; row <= extRings; row++) {
        const vt = row / extRings;
        const pk = vt < 0.42 ? 0 : 2;
        const cx = ox + leanX * Math.pow(vt, 1.3);
        const cz = oz + leanZ * Math.pow(vt, 1.3);
        const baseY = -0.04 + vt * (totalH + 0.04);
        const flareR = (0.095 + 0.48 * Math.pow(vt, 2.3)) * s;
        const rimRoll = vt > 0.78 ? Math.sin(((vt - 0.78) / 0.22) * Math.PI) * 0.048 * s : 0;
        const rimTuck = vt > 0.90 ? -((vt - 0.90) / 0.10) * 0.015 * s : 0;
        const gillEnv = (vt > 0.30 ? Math.min(1, (vt - 0.30) / 0.35) : 0) * (vt > 0.86 ? Math.max(0, (1 - vt) / 0.14) : 1);
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const flute =
            gillEnv *
            (Math.sin(th * sides * 0.9 + m) * 0.019 + (qIdx >= 2 ? Math.sin(th * sides * 1.8 + 0.7) * 0.008 : 0)) *
            s;
          const wavy =
            vt > 0.58
              ? Math.pow((vt - 0.58) / 0.42, 1.35) *
                (0.088 * Math.sin(th * 5 + m * 1.3 + variant) +
                  0.056 * Math.cos(th * 3 - variant) +
                  0.028 * Math.sin(th * 8 + variant * 1.7)) *
                s
              : 0;
          const rr = flareR + flute + rimRoll + rimTuck + wavy * 0.62;
          const y = baseY + wavy * 0.62 + rimRoll * 0.45;
          const gt = Math.max(0, (vt - 0.35) / 0.65);
          const vi = pushVertex(b, cx + Math.cos(th) * rr, y, cz + Math.sin(th) * rr, Math.cos(th) * 0.82, -0.35 + vt * 0.25, Math.sin(th) * 0.82, pk === 0 ? i / sides : gt, pk === 0 ? vt * 2.2 : i / sides, pk, pIdx);
          setVertexSkin(b, vi, ox, 0, oz, m % 6, vt * 0.35, vt * 0.12);
        }
      }
      for (let row = 0; row < extRings; row++) {
        for (let i = 0; i < sides; i++) {
          const a = extStart + row * stride + i;
          const c = a + stride;
          b.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }

      // Deep irregular asymmetrical funnel pith & meaty folded upper depression (`partKind = 1`) bridging outer rim.
      const pitOffX = 0.045 * s * Math.cos(m * 2.1 + variant * 0.4);
      const pitOffZ = 0.045 * s * Math.sin(m * 2.1 + variant * 0.4);
      const topCenter = pushVertex(b, ox + leanX + pitOffX, totalH * 0.64, oz + leanZ + pitOffZ, 0, 1, 0, 0, 0.5, 1, pIdx);
      setVertexSkin(b, topCenter, ox, 0, oz, m % 6, 0.35, 0.1);
      const innerStart = b.positions.length / 3;
      for (let r = 1; r <= topRings; r++) {
        const gt = r / topRings;
        const cx = ox + leanX + pitOffX * (1 - gt);
        const cz = oz + leanZ + pitOffZ * (1 - gt);
        const yDish = totalH * (0.64 + 0.36 * Math.pow(gt, 0.82));
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const wavy =
            gt > 0.28
              ? Math.pow((gt - 0.28) / 0.72, 1.3) *
                (0.098 * Math.sin(th * 5 + m * 1.3 + variant) +
                  0.062 * Math.cos(th * 3 - variant) +
                  0.032 * Math.sin(th * 8 + variant * 1.7)) *
                s
              : 0;
          const rr = (0.58 * gt + 0.015 * Math.sin(gt * Math.PI)) * s + wavy * 0.68;
          const vi = pushVertex(b, cx + Math.cos(th) * rr, yDish + wavy * 0.72, cz + Math.sin(th) * rr, -Math.cos(th) * 0.32, 0.93, -Math.sin(th) * 0.32, gt, i / sides, 1, pIdx);
          setVertexSkin(b, vi, ox, 0, oz, m % 6, 0.35, gt * 0.25);
        }
      }
      for (let i = 0; i < sides; i++) b.indices.push(topCenter, innerStart + i + 1, innerStart + i);
      for (let r = 0; r < topRings - 1; r++) {
        const r0i = innerStart + r * stride;
        const r1i = r0i + stride;
        for (let i = 0; i < sides; i++) b.indices.push(r0i + i, r0i + i + 1, r1i + i, r0i + i + 1, r1i + i + 1, r1i + i);
      }

      // 3D bifurcating decurrent gill ridges (`partKind = 2, cohort = 2`) rising along the funnel and forking over the toroidal rim.
      if (qIdx >= 1) {
        const gillCount = [0, 10, 14, 18][qIdx];
        const gRows = [0, 5, 7, 9][qIdx];
        const gillIdx = 20 + pIdx;
        for (let g = 0; g < gillCount; g++) {
          const baseTh = (g / gillCount) * Math.PI * 2 + m * 0.41 + variant * 0.17;
          const emitGillBranch = (forkSign: number, startRow: number) => {
            const gBase = b.positions.length / 3;
            const steps = gRows - startRow;
            for (let sIdx = 0; sIdx <= steps; sIdx++) {
              const r = startRow + sIdx;
              const vt = 0.28 + (r / gRows) * 0.68;
              const cx = ox + leanX * Math.pow(vt, 1.3);
              const cz = oz + leanZ * Math.pow(vt, 1.3);
              const baseY = -0.04 + vt * (totalH + 0.04);
              const forkFrac = Math.max(0, (vt - 0.56) / 0.40);
              const th = baseTh + forkSign * forkFrac * (Math.PI / gillCount) * 0.85;
              const flareR = (0.095 + 0.48 * Math.pow(vt, 2.3)) * s;
              const rimRoll = vt > 0.82 ? Math.sin(((vt - 0.82) / 0.18) * Math.PI * 0.82) * 0.030 * s : 0;
              const wavy =
                vt > 0.58
                  ? Math.pow((vt - 0.58) / 0.42, 1.35) *
                    (0.098 * Math.sin(th * 5 + m * 1.3 + variant) +
                      0.062 * Math.cos(th * 3 - variant) +
                      0.032 * Math.sin(th * 8 + variant * 1.7)) *
                    s
                  : 0;
              const rSurf = flareR + rimRoll + wavy * 0.68;
              const y = baseY + wavy * 0.72 + rimRoll * 0.32;
              const hRidge = Math.sin(Math.min(1, (vt - 0.28) / 0.68) * Math.PI * 0.85) * 0.028 * s;
              const wRidge = (0.011 + 0.008 * vt) * s;
              const ct = Math.cos(th);
              const st = Math.sin(th);
              const tx = -st * wRidge;
              const tz = ct * wRidge;
              const gt = Math.max(0, (vt - 0.35) / 0.65);
              const vL = pushVertex(b, cx + ct * rSurf - tx, y, cz + st * rSurf - tz, ct * 0.45 - st * 0.75, -0.25, st * 0.45 + ct * 0.75, gt, 0.2, 2, gillIdx);
              const vC = pushVertex(b, cx + ct * (rSurf + hRidge), y - 0.004 * s, cz + st * (rSurf + hRidge), ct * 0.92, -0.18, st * 0.92, gt, 0.5, 2, gillIdx);
              const vR = pushVertex(b, cx + ct * rSurf + tx, y, cz + st * rSurf + tz, ct * 0.45 + st * 0.75, -0.25, st * 0.45 - ct * 0.75, gt, 0.8, 2, gillIdx);
              setVertexSkin(b, vL, ox, 0, oz, m % 6, vt * 0.35, vt * 0.12);
              setVertexSkin(b, vC, ox, 0, oz, m % 6, vt * 0.35, vt * 0.14);
              setVertexSkin(b, vR, ox, 0, oz, m % 6, vt * 0.35, vt * 0.12);
            }
            for (let k = 0; k < steps; k++) {
              const a = gBase + k * 3;
              const n = a + 3;
              b.indices.push(a, a + 1, n, a + 1, n + 1, n, a + 1, a + 2, n + 1, a + 2, n + 2, n + 1);
            }
          };
          emitGillBranch(g % 2 === 0 ? 0.5 : -0.5, 0);
          if (qIdx >= 2) emitGillBranch(g % 2 === 0 ? -0.5 : 0.5, Math.floor(gRows * 0.42));
        }
      }
    }
    if (qIdx >= 1) {
      const collarCount = [0, 6, 8, 12][qIdx];
      for (let c = 0; c < collarCount; c++) {
        const spSpec = specs[c % specs.length];
        const h0 = hash01(c * 61 + variant * 29);
        const cx = spSpec[0] * Math.cos(azOff) - spSpec[1] * Math.sin(azOff);
        const cz = spSpec[0] * Math.sin(azOff) + spSpec[1] * Math.cos(azOff);
        const ang = c * 2.399963 + h0 * 0.7;
        const rad = 0.12 + 0.11 * spSpec[2] + 0.11 * h0;
        const px = cx + Math.cos(ang) * rad;
        const pz = cz + Math.sin(ang) * rad;
        const mR = 0.24 + 0.12 * h0;
        const mH = (0.20 + 0.11 * h0) / yAspect;
        const cIdx = 30 + (c % 2);
        const topV = pushVertex(b, px, mH, pz, Math.cos(ang) * 0.25, 0.96, Math.sin(ang) * 0.25, 0.5, 0.5, 3, cIdx);
        setVertexSkin(b, topV, px, 0, pz, c % 6, 0.05, 0.05);
        const rim: number[] = [];
        for (let i = 0; i <= 6; i++) {
          const th = (i / 6) * Math.PI * 2;
          const lum = 0.85 + 0.22 * Math.sin(th * 3 + c);
          const vi = pushVertex(b, px + Math.cos(th) * mR * lum, 0.0, pz + Math.sin(th) * mR * lum, Math.cos(th) * 0.65, 0.74, Math.sin(th) * 0.65, 0.5 + Math.cos(th) * 0.45, 0.5 + Math.sin(th) * 0.45, 3, cIdx);
          setVertexSkin(b, vi, px, 0, pz, c % 6, 0, 0);
          rim.push(vi);
        }
        for (let i = 0; i < 6; i++) b.indices.push(topV, rim[i + 1], rim[i]);
      }
    }
    return finalizeGeometry(b);
  }

  if (ink) {
    // `form 3` (`inkcap`): crowded caespitose curving mushrooms with rounded parabolic pleated caps & trimmed hidden gill cones.
    const troopCount = [8, 11, 14, 18][qIdx];
    const troop: [number, number, number, number, number][] = [];
    for (let k = 0; k < troopCount; k++) {
      const layer = k < Math.ceil(troopCount * 0.28) ? 0 : k < Math.ceil(troopCount * 0.65) ? 1 : 2;
      const ang = k * 2.399963 + 0.2 + azOff;
      const dist = layer === 0 ? 0.06 + (k % 2) * 0.08 : layer === 1 ? 0.24 + (k % 3) * 0.07 : 0.38 + (k % 3) * 0.07;
      const sc = layer === 0 ? 1.0 - k * 0.04 : layer === 1 ? 0.86 - (k % 3) * 0.05 : 0.70 - (k % 3) * 0.05;
      const tilt = layer === 0 ? 0.07 : layer === 1 ? 0.18 : 0.30;
      troop.push([Math.cos(ang) * dist, Math.sin(ang) * dist, sc, tilt, ang]);
    }
    for (let m = 0; m < troop.length; m++) {
      const [ox, oz, s, tilt, ang] = troop[m];
      const hero = m < 4;
      const sides = hero ? [10, 13, 16, 20][qIdx] : [7, 9, 11, 14][qIdx];
      const stride = sides + 1;
      const stRows = hero ? [3, 4, 4, 5][qIdx] : [2, 3, 3, 4][qIdx];
      const capRings = hero ? [4, 5, 6, 8][qIdx] : [3, 4, 5, 6][qIdx];
      const pIdx = m % 3;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const stipeH = 0.72 * s;
      const capApexX = ox + dx * tilt * stipeH;
      const capApexZ = oz + dz * tilt * stipeH;

      // Slender hollow arching white stipe (`partKind = 0`)
      const stStart = b.positions.length / 3;
      for (let row = 0; row <= stRows; row++) {
        const vt = row / stRows;
        const cx = ox + dx * tilt * stipeH * Math.pow(vt, 1.3);
        const cz = oz + dz * tilt * stipeH * Math.pow(vt, 1.3);
        const rr = 0.058 * s * (1 - 0.32 * vt);
        const y = -0.02 + vt * (stipeH + 0.04);
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const vi = pushVertex(b, cx + Math.cos(th) * rr, y, cz + Math.sin(th) * rr, Math.cos(th), 0.1, Math.sin(th), i / sides, vt, 0, pIdx);
          setVertexSkin(b, vi, ox, 0, oz, m % 6, vt * 0.35, 0);
        }
      }
      for (let row = 0; row < stRows; row++) {
        for (let i = 0; i < sides; i++) {
          const a = stStart + row * stride + i;
          const c = a + stride;
          b.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }

      // Isotropic rounded parabolic campanulate pileus cap (`partKind = 1`)
      const capH = (0.48 / yAspect) * s;
      const capRMax = 0.285 * s;
      const capStart = b.positions.length / 3;
      for (let r = 0; r <= capRings; r++) {
        const vt = r / capRings;
        const rrBase = capRMax * Math.sin(vt * Math.PI * 0.48);
        const yBase = stipeH + capH * Math.cos(vt * Math.PI * 0.48) - (0.14 / yAspect) * s;
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const pleatR = Math.sin(th * sides) * 0.014 * s * vt;
          const torn = vt > 0.75 ? Math.sin(th * 5 + m * 2.1 + variant) * (0.045 / yAspect) * s * ((vt - 0.75) / 0.25) : 0;
          const rr = rrBase + pleatR;
          const cx = capApexX + Math.cos(th) * rr;
          const cz = capApexZ + Math.sin(th) * rr;
          const vi = pushVertex(b, cx, yBase + torn, cz, Math.cos(th) * (0.45 + 0.5 * vt), 0.85 - 0.55 * vt, Math.sin(th) * (0.45 + 0.5 * vt), vt, i / sides, 1, pIdx);
          setVertexSkin(b, vi, ox, 0, oz, m % 6, 0.35, vt * 0.26);
        }
      }
      for (let r = 0; r < capRings; r++) {
        for (let i = 0; i < sides; i++) {
          const a = capStart + r * stride + i;
          const c = a + stride;
          b.indices.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }
      // Coarser underside dark interior gill cone (`partKind = 2`)
      const gSides = 6;
      const gStart = b.positions.length / 3;
      const gApex = pushVertex(b, capApexX, stipeH + (0.08 / yAspect) * s, capApexZ, 0, -1, 0, 0, 0.5, 2, pIdx);
      setVertexSkin(b, gApex, ox, 0, oz, m % 6, 0.35, 0.05);
      for (let i = 0; i <= gSides; i++) {
        const th = (i / gSides) * Math.PI * 2;
        const rr = capRMax * 0.95;
        const torn = Math.sin(th * 5 + m * 2.1 + variant) * (0.045 / yAspect) * s;
        const vi = pushVertex(b, capApexX + Math.cos(th) * rr, stipeH + capH * 0.08 - (0.14 / yAspect) * s + torn, capApexZ + Math.sin(th) * rr, 0, -1, 0, 1, i / gSides, 2, pIdx);
        setVertexSkin(b, vi, ox, 0, oz, m % 6, 0.35, 0.22);
      }
      for (let i = 0; i < gSides; i++) b.indices.push(gApex, gStart + 1 + i, gStart + 2 + i);
    }
    if (qIdx >= 1) {
      const collarCount = [0, 6, 8, 12][qIdx];
      for (let c = 0; c < collarCount; c++) {
        const [bx, bz, s] = troop[c % troop.length];
        const h0 = hash01(c * 71 + variant * 31);
        const ang = c * 2.399963 + h0 * 0.8;
        const rad = 0.16 + 0.12 * s + 0.10 * h0;
        const px = bx + Math.cos(ang) * rad;
        const pz = bz + Math.sin(ang) * rad;
        const mR = 0.22 + 0.12 * h0;
        const mH = (0.19 + 0.10 * h0) / yAspect;
        const cIdx = 30 + (c % 2);
        const topV = pushVertex(b, px, mH, pz, Math.cos(ang) * 0.25, 0.96, Math.sin(ang) * 0.25, 0.5, 0.5, 3, cIdx);
        setVertexSkin(b, topV, px, 0, pz, c % 6, 0.05, 0.05);
        const rim: number[] = [];
        for (let i = 0; i <= 6; i++) {
          const th = (i / 6) * Math.PI * 2;
          const lum = 0.86 + 0.20 * Math.sin(th * 3 + c);
          const vi = pushVertex(b, px + Math.cos(th) * mR * lum, 0.0, pz + Math.sin(th) * mR * lum, Math.cos(th) * 0.65, 0.74, Math.sin(th) * 0.65, 0.5 + Math.cos(th) * 0.45, 0.5 + Math.sin(th) * 0.45, 3, cIdx);
          setVertexSkin(b, vi, px, 0, pz, c % 6, 0, 0);
          rim.push(vi);
        }
        for (let i = 0; i < 6; i++) b.indices.push(topV, rim[i + 1], rim[i]);
      }
    }
    return finalizeGeometry(b);
  }

  // `flyAgaric` (`form 0`) & `boletus` (`form 2`): all sub-bodies use `partIndex = m % 2` (`0, 1`) so every cap survives `sp.parts = 2`.
  interface AgaricBody {
    bx: number;
    bz: number;
    s: number;
    stipeH: number;
    capR: number;
    capTilt: number;
    sauce: number; // `0`: globose button, `0.4`: convex bun, `0.85`: broad mature disk
  }
  const bodies: AgaricBody[] = bolet
    ? [
        { bx: 0.0, bz: 0.0, s: 1.0, stipeH: 0.56, capR: 0.54, capTilt: 0.05, sauce: 0.35 },
        { bx: 0.44, bz: 0.26, s: 0.66, stipeH: 0.48, capR: 0.46, capTilt: 0.12, sauce: 0.25 },
      ]
    : [
        { bx: -0.14, bz: 0.08, s: 1.0, stipeH: 0.68, capR: 0.54, capTilt: 0.04, sauce: 0.42 },
        { bx: 0.34, bz: -0.06, s: 0.82, stipeH: 0.62, capR: 0.56, capTilt: 0.24, sauce: 0.86 },
        { bx: -0.38, bz: -0.22, s: 0.48, stipeH: 0.54, capR: 0.38, capTilt: -0.08, sauce: 0.08 },
      ];

  const sides = [16, 22, 28, 36][qIdx];
  const stride = sides + 1;

  for (let m = 0; m < bodies.length; m++) {
    const bd = bodies[m];
    const s = bd.s;
    const ox = bd.bx * Math.cos(azOff) - bd.bz * Math.sin(azOff);
    const oz = bd.bx * Math.sin(azOff) + bd.bz * Math.cos(azOff);
    const stipeH = bd.stipeH * s;
    const rBot = (bolet ? 0.25 : 0.148) * s;
    const rTop = (bolet ? 0.165 : 0.092) * s;
    const curveX = (m === 0 ? 0.035 : m === 1 ? 0.08 : -0.065) * s * (1 + jitter(variant, 70 + m) * 0.25);
    const tiltZ = (m === 1 ? 0.04 : m === 2 ? -0.04 : 0.015) * s;
    const pIdx = m % 2;

    const stipeBase = b.positions.length / 3;
    const sRings = 7;
    for (let row = 0; row <= sRings; row++) {
      const vt = row / sRings;
      const y = -0.04 + vt * (stipeH + 0.04);
      const bulb = bolet
        ? Math.sin(vt * Math.PI * 0.78) * 0.085 * s
        : vt < 0.38
          ? Math.sin((vt / 0.38) * Math.PI) * 0.052 * s
          : 0;
      const volvaStep = !bolet && vt > 0.12 && vt < 0.32 ? Math.sin(((vt - 0.12) / 0.1) * Math.PI * 2) * 0.018 * s : 0;
      const apexFlare = vt > 0.74 ? Math.pow((vt - 0.74) / 0.26, 1.55) * 0.022 * s : 0;
      const rrBase = rBot + (rTop - rBot) * Math.pow(vt, 0.75) + bulb + volvaStep + apexFlare;
      const cxOff = curveX * Math.sin(vt * Math.PI * 0.85);
      const czOff = tiltZ * Math.sin(vt * Math.PI * 0.75);
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const cx = Math.cos(th);
        const cz = Math.sin(th);
        const flute = 1 + (bolet ? 0.035 : 0.055) * Math.sin(th * 9 + vt * 3.0 + m + variant);
        const rr = rrBase * flute;
        const vi = pushVertex(b, ox + cxOff + cx * rr, y, oz + czOff + cz * rr, cx, 0.08 - vt * 0.04, cz, i / sides, vt, 0, pIdx);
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

    // Pleated draping annulus ring skirt (`partKind = 3`) on `flyAgaric` mature stems.
    if (!bolet && m < 2) {
      const ringVt = 0.7;
      const ringY = -0.04 + ringVt * (stipeH + 0.04);
      const ringCx = ox + curveX * Math.sin(ringVt * Math.PI * 0.85);
      const ringCz = oz + tiltZ * Math.sin(ringVt * Math.PI * 0.75);
      const skirtBase = b.positions.length / 3;
      for (let row = 0; row <= 2; row++) {
        const st = row / 2;
        const sr = rTop * (0.98 + st * 1.24);
        const sy = ringY - st * st * 0.11 * s;
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const pleat = Math.sin(th * 14 + m + variant) * 0.014 * s * st;
          const cx = Math.cos(th);
          const cz = Math.sin(th);
          const si = pushVertex(b, ringCx + cx * (sr + pleat), sy - Math.abs(pleat) * 0.45, ringCz + cz * (sr + pleat), cx * 0.82, 0.57, cz * 0.82, st, i / sides, 3, pIdx);
          setVertexSkin(b, si, ox, 0, oz, m, ringVt * 0.35, st * 0.14);
        }
      }
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < sides; i++) {
          const a = skirtBase + row * stride + i;
          const c = a + stride;
          b.indices.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }
    }

    const capApexX = ox + curveX * 0.54;
    const capApexZ = oz + tiltZ * 0.54;
    const capRadMax = bd.capR * s;
    const tiltS = Math.sin(bd.capTilt);

    // Gill/pore hymenium underneath (`partKind = 2`, plump downward sponge on Boletus, vaulted lamellae on Fly Agaric).
    const gillBase = b.positions.length / 3;
    const gillRings = 4;
    for (let r = 0; r <= gillRings; r++) {
      const gt = r / gillRings;
      const rr = rTop * 0.92 + (capRadMax * 0.98 - rTop * 0.92) * gt;
      const archBulge = bolet ? -Math.sin(gt * Math.PI) * 0.115 * s : Math.sin(gt * Math.PI) * 0.042 * s;
      const gyBase = stipeH - 0.01 * s - (bolet ? 0.02 : 0.04) * s * gt + archBulge;
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const cx = Math.cos(th);
        const cz = Math.sin(th);
        const gillPleat = bolet ? 0 : Math.sin(th * sides) * 0.006 * s * Math.sin(gt * Math.PI);
        const tiltY = cx * rr * tiltS;
        const gi = pushVertex(b, capApexX + cx * rr, gyBase + gillPleat + tiltY, capApexZ + cz * rr, cx * 0.25, -0.96, cz * 0.25, gt, i / sides, 2, pIdx);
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

    // Pileus upper cap (`partKind = 1`)
    const capBase = b.positions.length / 3;
    const rings = 9;
    const capDomH = (bolet ? 0.44 : bd.sauce > 0.7 ? 0.24 : bd.sauce < 0.2 ? 0.42 : 0.35) * s;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const rimFactor = Math.max(0, t - 0.45);
      for (let i = 0; i <= sides; i++) {
        const th = (i / sides) * Math.PI * 2;
        const cx = Math.cos(th);
        const cz = Math.sin(th);
        const scallop = rimFactor * 0.052 * s * (0.65 * Math.sin(th * 3 + m * 1.4 + variant) + 0.35 * Math.cos(th * 7 - m * 2.1));
        const sinPhase = bd.sauce < 0.2 ? Math.PI * 0.62 : Math.PI * 0.5;
        const capR = Math.max(0.002, capRadMax * Math.sin(t * sinPhase) + scallop * 0.42);
        const capY = stipeH + capDomH * Math.cos(t * Math.PI * 0.5) - 0.045 * s * Math.pow(t, 1.3) + scallop + cx * capR * tiltS;
        const ci = pushVertex(b, capApexX + cx * capR, capY, capApexZ + cz * capR, cx * Math.sin(t * 1.32), Math.cos(t * 1.08), cz * Math.sin(t * 1.32), t, i / sides, 1, pIdx);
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

    // 3D Fibonacci phyllotaxis pyramidal universal veil warts (`partKind = 4`) on `flyAgaric` caps.
    if (!bolet) {
      const baseWarts = m === 0 ? 28 : m === 1 ? 24 : 16;
      const warts = Math.max(8, Math.round(baseWarts * [0.5, 0.78, 1.0, 1.28][qIdx]));
      for (let w = 0; w < warts; w++) {
        const wt = 0.14 + 0.72 * Math.sqrt((w + 0.5) / warts);
        const wTh = w * 2.399963 + m * 1.7 + variant * 0.5;
        const cx = Math.cos(wTh);
        const cz = Math.sin(wTh);
        const sinPhase = bd.sauce < 0.2 ? Math.PI * 0.62 : Math.PI * 0.5;
        const rHere = capRadMax * Math.sin(wt * sinPhase);
        const yHere = stipeH + capDomH * Math.cos(wt * Math.PI * 0.5) - 0.045 * s * Math.pow(wt, 1.3) + cx * rHere * tiltS;
        const nx = cx * Math.sin(wt * 1.32);
        const ny = Math.cos(wt * 1.08);
        const nz = cz * Math.sin(wt * 1.32);
        const wartRad = (0.036 - 0.012 * wt) * s * (0.85 + 0.3 * hash01(w * 29 + variant));
        addCapWart(b, capApexX + cx * rHere, yHere, capApexZ + cz * rHere, nx, ny, nz, wartRad, wartRad * 0.72, pIdx, ox, oz, m);
      }
    }
  }

  // 3D basal bryophyte collars (`partKind = 3, cohort = 3`) clinging around stipe feet.
  if (qIdx >= 1) {
    const collarCount = [0, 6, 8, 12][qIdx];
    for (let c = 0; c < collarCount; c++) {
      const bd = bodies[c % bodies.length];
      const h0 = hash01(c * 67 + variant * 37);
      const ox = bd.bx * Math.cos(azOff) - bd.bz * Math.sin(azOff);
      const oz = bd.bx * Math.sin(azOff) + bd.bz * Math.cos(azOff);
      const ang = c * 2.399963 + h0 * 0.7;
      const rad = (bolet ? 0.22 : 0.14) * bd.s + 0.08 * h0;
      const px = ox + Math.cos(ang) * rad;
      const pz = oz + Math.sin(ang) * rad;
      const mR = 0.16 + 0.09 * h0;
      const mH = (0.14 + 0.08 * h0) / yAspect;
      const cIdx = 30 + (c % 2);
      const topV = pushVertex(b, px, mH, pz, Math.cos(ang) * 0.25, 0.96, Math.sin(ang) * 0.25, 0.5, 0.5, 3, cIdx);
      setVertexSkin(b, topV, px, 0, pz, c % 6, 0.05, 0.05);
      const rim: number[] = [];
      for (let i = 0; i <= 6; i++) {
        const th = (i / 6) * Math.PI * 2;
        const lum = 0.85 + 0.22 * Math.sin(th * 3 + c);
        const vi = pushVertex(b, px + Math.cos(th) * mR * lum, 0.0, pz + Math.sin(th) * mR * lum, Math.cos(th) * 0.65, 0.74, Math.sin(th) * 0.65, 0.5 + Math.cos(th) * 0.45, 0.5 + Math.sin(th) * 0.45, 3, cIdx);
        setVertexSkin(b, vi, px, 0, pz, c % 6, 0, 0);
        rim.push(vi);
      }
      for (let i = 0; i < 6; i++) b.indices.push(topV, rim[i + 1], rim[i]);
    }
  }

  return finalizeGeometry(b);
}

/**
 * Deadwood (`nurseLog`):
 * 26x20 ground-bedded, fluted & slab-barked decaying prostrate trunk (`partKind = 0`),
 * recessed jagged heartwood end discs (`partKind = 2`), 4 3D broken snags (`partKind = 1`),
 * and 12 overlapping 3D dorsal & flanking velvet moss cushions (`partKind = 3`).
 */
export interface NurseLogBuildOptions {
  tier: number;
  quality: FloraQualityTier;
  variant: number;
  taperDelta?: number;
  marginRuffle?: number;
}

/**
 * Shared fractured hollow nurse-log geometry builder (`makeDeadwoodGeometry` and `grow.ts` `buildDeadwoodPair`):
 * wood-stave-fractured hollow ends with beveled sapwood rim (`partKind = 2`), anisotropic furrowed bark (`0`),
 * broken branch snags (`1`), surface-molded irregular moss mantle (`3, cohort 0`), subtle grazing rim (`cohort 2`),
 * and real 3D V-folded sorrel colonizers (`cohort 3`).
 */
export function buildFracturedNurseLog(b: FloraMeshBuilderLike, opts: NurseLogBuildOptions): void {
  const mb = b as MeshBuilder;
  const { tier, quality, variant } = opts;
  const taperDelta = opts.taperDelta ?? 0;
  const marginRuffle = opts.marginRuffle ?? 1;
  const qIdx = qualityIndex(quality);
  const bendSign = variant % 2 === 0 ? 1 : -1;
  const barkPhase = jitter(variant, 81) * 2.4;
  const lenSteps = tier === 1 ? 5 : [14, 20, 28, 36][qIdx];
  const radSteps = tier === 1 ? 6 : [14, 18, 22, 26][qIdx];
  const start = mb.positions.length / 3;

  const evalSpine = (u: number) => ({
    x: -1 + u * 2,
    y: 0.27 + 0.048 * Math.sin(u * Math.PI),
    z: bendSign * 0.055 * Math.sin(u * Math.PI * 1.35 + barkPhase * 0.2),
    taper: Math.max(0.55, 1.12 - (0.3 + taperDelta) * u + (u < 0.22 ? 0.22 * Math.pow(1 - u / 0.22, 2) : 0)),
  });

  // Stepped wood-stave fracture offset at `endSign = -1` (butt end) or `+1` (tip end), scaled for `rad = 1.45` aspect.
  const staveFracture = (th: number, endSign: number): number => {
    const sector = Math.floor((((th + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2)) * 11 + (endSign > 0 ? 3 : 0));
    const dorsalOverhang = Math.max(0, Math.sin(th)) * 0.032;
    const jaw = Math.sin(th * 2 + (endSign < 0 ? 0.5 : 2.1) + barkPhase) * 0.016;
    const step = (hash01(sector * 37 + variant * 19 + (endSign < 0 ? 7 : 53)) - 0.5) * 0.044 * marginRuffle;
    const fineSplint = Math.sin(th * 9 + barkPhase * 1.3) * 0.006;
    return endSign * (dorsalOverhang + jaw + step + fineSplint);
  };

  // Evaluate bark surface radius at axial fraction `u ∈ [0, 1]` and circumference angle `th ∈ [0, 2π]`.
  const evalBarkRadius = (u: number, th: number, spTaper: number): { r: number; ny: number; nz: number } => {
    const ny = Math.sin(th);
    const nz = Math.cos(th);
    const twistTh = th + u * 0.28 * bendSign;
    const ridge1 = Math.sin(twistTh * 8 + barkPhase + u * 3.2);
    const ridge2 = Math.cos(twistTh * 5 - u * 4.5);
    const plate = Math.sign(ridge1) * Math.pow(Math.abs(ridge1), 0.72);
    const furrow =
      tier === 1
        ? 1 + 0.07 * Math.sin(th * 5 + u * 3)
        : 1 + 0.105 * plate + 0.06 * ridge2 + 0.032 * Math.sin(twistTh * 15 + u * 7.4);
    const flatBelly = ny < -0.15 ? 1 + (ny + 0.15) * 0.44 : 1.0;
    const dorsalRot = ny > 0.72 ? 1 - (ny - 0.72) * 0.20 * (0.5 + 0.5 * Math.sin(u * 13 + barkPhase)) : 1.0;
    return { r: 0.51 * spTaper * furrow * flatBelly * dorsalRot, ny, nz };
  };

  const evalBarkPoint = (u: number, th: number) => {
    const sp = evalSpine(u);
    const { r, ny, nz } = evalBarkRadius(u, th, sp.taper);
    const py = Math.max(-0.06, sp.y + ny * r * (ny < 0 ? 0.74 : 1.0));
    return { x: sp.x, y: py, z: sp.z + nz * r, ny, nz, r, sp };
  };

  for (let i = 0; i <= lenSteps; i++) {
    const u = i / lenSteps;
    const sp = evalSpine(u);
    const endDist = Math.min(u, 1 - u);
    const fracBlend = Math.max(0, 1 - endDist / 0.12);
    for (let j = 0; j <= radSteps; j++) {
      const th = (j / radSteps) * Math.PI * 2;
      const { r, ny, nz } = evalBarkRadius(u, th, sp.taper);
      const xStave = fracBlend > 0 ? fracBlend * staveFracture(th, u < 0.5 ? -1 : 1) : 0;
      const py = Math.max(-0.06, sp.y + ny * r * (ny < 0 ? 0.74 : 1.0));
      pushVertex(mb, sp.x + xStave, py, sp.z + nz * r, xStave * 0.65, ny, nz, u, j / radSteps, 0, 0);
    }
  }
  const stride = radSteps + 1;
  for (let i = 0; i < lenSteps; i++) {
    for (let j = 0; j < radSteps; j++) {
      const a = start + i * stride + j;
      const c = a + stride;
      mb.indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }

  // Wide-open overhanging hollow ends (`partKind = 2`): thin beveled sapwood wall rim (`uvR 0.78..0.96`) into deep pitch-dark rotted heartwood tunnel (`uvR <= 0.16`).
  for (const endX of [-1, 1]) {
    const sp = evalSpine(endX < 0 ? 0 : 1);
    const hollowDepth = endX < 0 ? 0.62 : 0.48;
    const cavRings = tier === 1 ? 2 : 4;
    const ringScales = tier === 1 ? [1.0, 0.72] : [1.0, 0.84, 0.82, 0.72];
    const ringDepths = tier === 1 ? [0.0, 0.16] : [0.0, 0.012, 0.028, 0.44];
    const ringUvR = tier === 1 ? [0.94, 0.14] : [0.96, 0.78, 0.16, 0.05];
    const ringVerts: number[][] = [];
    for (let rr = 0; rr < cavRings; rr++) {
      const sc = ringScales[rr];
      const dp = ringDepths[rr];
      const uvR = ringUvR[rr];
      const isInnerWall = tier === 0 && rr >= 2;
      const ring: number[] = [];
      for (let j = 0; j <= radSteps; j++) {
        const th = (j / radSteps) * Math.PI * 2;
        const { r: rOuter, ny, nz } = evalBarkRadius(endX < 0 ? 0 : 1, th, sp.taper);
        const radMod = rOuter * sc * (isInnerWall ? 0.94 + 0.06 * Math.sin(th * 7 + barkPhase) : 1.0);
        const xOff = (1 - Math.min(1, dp * 1.4)) * staveFracture(th, endX);
        const xPos = endX - endX * dp + xOff;
        const ry = Math.max(-0.05, sp.y + ny * radMod * (ny < 0 ? 0.74 : 1.0));
        ring.push(
          pushVertex(
            mb,
            xPos,
            ry,
            sp.z + nz * radMod,
            endX * (isInnerWall ? 0.14 : 0.94),
            ny * (isInnerWall ? -0.95 : 0.22),
            nz * (isInnerWall ? -0.95 : 0.22),
            0.5 + Math.cos(th) * 0.5 * uvR,
            0.5 + Math.sin(th) * 0.5 * uvR,
            2,
            0,
          ),
        );
      }
      ringVerts.push(ring);
    }
    const center = pushVertex(mb, endX - endX * hollowDepth, sp.y - 0.02, sp.z, endX * 0.85, 0.15, 0, 0.5, 0.5, 2, 0);
    for (let rr = 0; rr < cavRings - 1; rr++) {
      const r0 = ringVerts[rr];
      const r1 = ringVerts[rr + 1];
      for (let j = 0; j < radSteps; j++) {
        if (endX < 0) mb.indices.push(r0[j], r0[j + 1], r1[j], r0[j + 1], r1[j + 1], r1[j]);
        else mb.indices.push(r0[j], r1[j], r0[j + 1], r0[j + 1], r1[j], r1[j + 1]);
      }
    }
    const innerRing = ringVerts[cavRings - 1];
    for (let j = 0; j < radSteps; j++) {
      if (endX < 0) mb.indices.push(center, innerRing[j], innerRing[j + 1]);
      else mb.indices.push(center, innerRing[j + 1], innerRing[j]);
    }
  }

  const allSnags: [number, number, number, number][] = [
    [-0.48, 0.86, 0.38 * bendSign, 0.14],
    [0.06, 0.8, -0.34 * bendSign, -0.1],
    [0.42, 0.72, 0.3 * bendSign, 0.12],
    [0.74, 0.62, -0.24 * bendSign, 0.08],
  ];
  const snags = tier === 1 ? allSnags.slice(0, 2) : allSnags;
  const sSides = tier === 1 ? 4 : 5;
  for (const [ux, topY, tipZ, tiltX] of snags) {
    const sp = evalSpine((ux + 1) * 0.5);
    const bx = ux;
    const by = sp.y + 0.28 * sp.taper;
    const bz = sp.z + (tipZ >= 0 ? 0.12 : -0.12);
    const tipX = bx + tiltX;
    const baseRing: number[] = [];
    const midRing: number[] = [];
    for (let s = 0; s <= sSides; s++) {
      const th = (s / sSides) * Math.PI * 2;
      const cx = Math.cos(th);
      const cz = Math.sin(th);
      baseRing.push(pushVertex(mb, bx + cx * 0.072, by, bz + cz * 0.072, cx, 0.35, cz, s / sSides, 0, 1, 0));
      midRing.push(
        pushVertex(
          mb,
          tipX + cx * 0.036,
          topY - Math.sin(th * 2) * 0.03,
          bz + tipZ + cz * 0.036,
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
      mb.indices.push(a0, a1, b0, a1, b1, b0);
    }
  }

  // Smooth continuous organically-pillowed dorsal velvet moss mantle (`partKind = 3, cohort = 0`) + rigid 3D `V`-folded sorrel colonizers (`cohort = 3`).
  if (tier === 0) {
    const uSteps = [10, 16, 22, 28][qIdx];
    const vSteps = [5, 7, 9, 12][qIdx];
    const mossBase = mb.positions.length / 3;
    const mossStride = vSteps + 1;

    for (let i = 0; i <= uSteps; i++) {
      const fU = i / uSteps;
      const uPos = 0.006 + fU * 0.988;
      const thBias = 0.08 * Math.sin(fU * Math.PI * 3.1 + barkPhase);
      const thSpan =
        Math.PI * (0.40 + 0.14 * Math.sin(fU * Math.PI) + 0.06 * Math.sin(fU * Math.PI * 5.2 + variant) + 0.04 * Math.cos(fU * Math.PI * 7.8));
      const pIdx = i % 2;
      const endFrac = Math.max(0, 1 - Math.min(uPos, 1 - uPos) / 0.12);
      for (let j = 0; j <= vSteps; j++) {
        const fV = j / vSteps;
        const centered = fV * 2 - 1;
        const th = Math.PI * 0.5 + thBias + centered * thSpan;
        const surf = evalBarkPoint(uPos, th);
        const edgeDist = 1 - Math.abs(centered);
        const endFade = Math.min(1, Math.min(fU, 1 - fU) / 0.04);
        const xStave = endFrac > 0 ? endFrac * staveFracture(th, uPos < 0.5 ? -1 : 1) : 0;
        const hummock =
          0.5 +
          0.32 * Math.sin(uPos * 14.0 + centered * 3.4 + barkPhase) +
          0.18 * Math.cos(uPos * 25.0 - centered * 5.1);
        const pillow = Math.pow(Math.max(0, edgeDist), 0.58);
        const puff = (pillow * (0.032 + 0.064 * hummock) * endFade - 0.010 * (1 - pillow)) * surf.sp.taper;
        pushVertex(
          mb,
          surf.x + xStave,
          surf.y + surf.ny * puff,
          surf.z + surf.nz * puff,
          surf.x * 0.04,
          Math.max(0.24, surf.ny + (1 - edgeDist) * 0.08),
          surf.nz * (0.92 + (1 - edgeDist) * 0.18),
          fU * 3.2,
          fV * 1.4,
          3,
          pIdx,
        );
      }
    }
    for (let i = 0; i < uSteps; i++) {
      for (let j = 0; j < vSteps; j++) {
        const a = mossBase + i * mossStride + j;
        const c = a + mossStride;
        mb.indices.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }

    // 3D crossed bryophyte shoot-tuft silhouette fins (`partKind = 3, cohort = 2`) along dorsal pillows and lateral shoulders.
    const tuftCount = [0, 26, 46, 68][qIdx];
    const invColX = 1 / (mb.xAspect || 1);
    for (let t = 0; t < tuftCount; t++) {
      const h0 = hash01(t * 61 + variant * 23);
      const h1 = hash01(t * 97 + variant * 41);
      const h2 = hash01(t * 37 + variant * 13);
      const uTuft = 0.05 + h2 * 0.90;
      const sideBias = t % 3 !== 0 ? (t % 2 === 0 ? 1 : -1) * (0.18 + 0.66 * h1) : (h1 - 0.5) * 0.34;
      const thTuft = Math.PI * 0.5 + sideBias;
      const surf = evalBarkPoint(uTuft, thTuft);
      const bx = surf.x;
      const by = surf.y + Math.max(0.012, surf.ny * 0.036) * surf.sp.taper;
      const bz = surf.z + surf.nz * 0.042 * surf.sp.taper;
      const finH = (0.038 + 0.026 * h0) * surf.sp.taper;
      const finHalfW = (0.034 + 0.022 * h1) * surf.sp.taper;
      const tIdx = 20 + (t % 8);
      const baseYaw = h2 * Math.PI + barkPhase;
      for (let q = 0; q < 2; q++) {
        const yaw = baseYaw + q * (Math.PI * 0.5);
        const cx = Math.cos(yaw) * finHalfW * invColX;
        const cz = Math.sin(yaw) * finHalfW;
        const ny = Math.max(0.28, surf.ny);
        const nz = surf.nz * 0.95;
        const v00 = pushVertex(mb, bx - cx, by - 0.008, bz - cz, 0, ny, nz, 0, 0, 3, tIdx);
        const v10 = pushVertex(mb, bx + cx, by - 0.008, bz + cz, 0, ny, nz, 1, 0, 3, tIdx);
        const v01 = pushVertex(mb, bx - cx * 1.15, by + finH, bz - cz * 1.15 + surf.nz * finH * 0.32, 0, ny, nz, 0, 1, 3, tIdx);
        const v11 = pushVertex(mb, bx + cx * 1.15, by + finH, bz + cz * 1.15 + surf.nz * finH * 0.32, 0, ny, nz, 1, 1, 3, tIdx);
        mb.indices.push(v00, v10, v01, v10, v11, v01);
      }
    }

    // Real 3D `V`-folded wood-sorrel colonizers (`cohort = 3`, `partKind = 3`) in dense clumps along the dorsal moss bed.
    const colCount = [0, 12, 22, 34][qIdx];
    const colonyCenters = [0.22, 0.50, 0.78];
    for (let c = 0; c < colCount; c++) {
      const h0 = hash01(c * 83 + variant * 19);
      const h1 = hash01(c * 47 + variant * 29);
      const colCenter = colonyCenters[c % colonyCenters.length];
      const uCol = colCenter + (h0 - 0.5) * 0.22;
      const thCol = Math.PI * 0.5 + ((c % 5) - 2) * 0.22 + (h1 - 0.5) * 0.18;
      const surf = evalBarkPoint(Math.min(0.93, Math.max(0.07, uCol)), thCol);
      const bx = surf.x;
      const by = surf.y + 0.028 * surf.sp.taper;
      const bz = surf.z + surf.nz * 0.036 * surf.sp.taper;
      const sprigLen = 0.032 + 0.026 * h0;
      const leanAz = c * 2.399963 + barkPhase;
      const tipX = bx + Math.cos(leanAz) * 0.038 * invColX;
      const tipY = by + sprigLen;
      const tipZ = bz + Math.sin(leanAz) * 0.038 + surf.nz * 0.024;
      addCurvedRachis(
        mb,
        [
          { x: bx, y: by, z: bz },
          { x: (bx + tipX) * 0.5, y: (by + tipY) * 0.55, z: (bz + tipZ) * 0.5 },
          { x: tipX, y: tipY, z: tipZ },
        ],
        0.0018,
        0.0010,
        bx,
        by,
        bz,
        c % 8,
        c % 2,
        1,
        0,
      );
      addSorrelCluster(
        mb,
        tipX,
        tipY,
        tipZ,
        bx,
        by,
        bz,
        leanAz + h1,
        0.072 + 0.028 * h0,
        (h1 - 0.5) * 0.18,
        3,
        30 + (c % 2),
        c % 8,
        0,
        c * 29 + variant,
      );
    }
  }
}

/**
 * Deadwood (`nurseLog` form 0): hollow mossy broken redwood/spruce nurse log (`1.45 m` wide × `2.8 m` long)
 * built via `buildFracturedNurseLog`.
 */
export function makeDeadwoodGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const quality = opts.quality ?? "high";
  const b = createBuilder(1, 1.45 / 0.3, "deadwood", 0, tier, quality);
  buildFracturedNurseLog(b, { tier, quality, variant });
  return finalizeGeometry(b);
}

/**
 * Bracket (`turkeyTail` 0, `sulphurShelf` 1, `tinderConk` 2):
 * Thin wavy fan clusters (`0`), thick plump fleshy shelves (`1`), or perennial horse-hoof stepped ungulate conks (`2`).
 */
export function makeBracketGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const form = opts.form ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const sulphur = form === 1;
  const hoof = form === 2;
  const jx = jitter(variant, 91) * 0.08;
  const jy = jitter(variant, 92) * 0.06;
  const b = createBuilder(hoof ? 0.778 : sulphur ? 0.667 : 0.5625, 1, "bracket", form, tier, quality);

  if (hoof) {
    // `form 2` (`tinderConk`, *Fomes fomentarius*): stacked perennial ungulate horse-hoof brackets with rounded blunt lower margin.
    const conks: [number, number, number, number][] = tier === 1
      ? [[0, 0, 0, 1.12]]
      : [
          [0.0, -0.04, 0.02, 1.15],
          [0.06 - jx * 0.4, 0.38 + jy * 0.5, -0.05, 0.66],
        ];
    const azSegs = tier === 1 ? 6 : [12, 16, 22, 28][qIdx];
    const rings = tier === 1 ? 2 : [4, 5, 7, 9][qIdx];
    for (let m = 0; m < conks.length; m++) {
      const [ox, oy, oz, s] = conks[m];
      const pIdx = m % 3;
      const wMax = 0.82 * s;
      const dMax = 0.94 * s;
      const hMax = 0.88 * s;
      const zAttach = oz - 0.15 * dMax;
      const apex = pushVertex(b, ox, oy + hMax, zAttach, 0, 0.72, 0.68, 0, 0.5, 1, pIdx);
      const ringStarts: number[] = [];
      for (let r = 1; r <= rings; r++) {
        const vt = r / rings;
        // Stepped perennial annual growth ridges descending down to tucked blunt lower hoof rim.
        const stepBump = vt < 0.88 ? Math.sin(vt * Math.PI * 5) * 0.036 * s : 0;
        const tuck = vt > 0.82 ? Math.pow((vt - 0.82) / 0.18, 2) * 0.11 * s : 0;
        const w = wMax * Math.pow(vt, 0.72) + stepBump - tuck;
        const d = dMax * Math.pow(vt, 0.68) + stepBump - tuck * 1.1;
        const y = oy + hMax * Math.cos(vt * Math.PI * 0.52) - 0.14 * s * Math.pow(vt, 1.6);
        const rStart = b.positions.length / 3;
        ringStarts.push(rStart);
        for (let i = 0; i <= azSegs; i++) {
          const u = i / azSegs;
          const th = (u - 0.5) * Math.PI * 1.16;
          const wave = 1 + 0.055 * Math.sin(u * Math.PI * 5 + m + variant);
          const x = ox + Math.sin(th) * w * wave;
          const z = zAttach * (1 - vt) + (oz + Math.cos(th) * d * wave) * vt;
          pushVertex(b, x, y, z, Math.sin(th) * (0.45 + 0.4 * vt), 0.78 - 0.52 * vt, Math.cos(th) * (0.5 + 0.38 * vt), vt, u, 1, pIdx);
        }
      }
      for (let i = 0; i < azSegs; i++) b.indices.push(apex, ringStarts[0] + i, ringStarts[0] + i + 1);
      for (let r = 0; r < rings - 1; r++) {
        const a0 = ringStarts[r];
        const a1 = ringStarts[r + 1];
        for (let i = 0; i < azSegs; i++) b.indices.push(a0 + i, a1 + i, a0 + i + 1, a0 + i + 1, a1 + i, a1 + i + 1);
      }
      // Flat horizontal cream-grey pore plate closing the underside (`partKind = 0`)
      const botRim = ringStarts[rings - 1];
      const botY = oy - 0.14 * s;
      const botCenter = pushVertex(b, ox, botY, zAttach, 0, -1, 0, 0, 0.5, 0, pIdx);
      const botOut: number[] = [];
      for (let i = 0; i <= azSegs; i++) {
        const idxPos = (botRim + i) * 3;
        botOut.push(pushVertex(b, b.positions[idxPos], b.positions[idxPos + 1], b.positions[idxPos + 2], 0, -1, 0, 1, i / azSegs, 0, pIdx));
      }
      for (let i = 0; i < azSegs; i++) b.indices.push(botCenter, botOut[i + 1], botOut[i]);
    }
    return finalizeGeometry(b);
  }

  // `turkeyTail` (crisp thin cascading fans) or `sulphurShelf` (`7..22` tightly shingled thick folded shelves).
  const turkeySpecs: [number, number, number, number][] = [
    [0.0, 0.08, 0.0, 1.0],
    [0.34 + jx, 0.34 + jy, -0.03, 0.82],
    [-0.32 - jx, 0.26 - jy, -0.02, 0.78],
    [0.14 + jx * 0.5, 0.54 + jy, -0.04, 0.64],
    [-0.18 - jx * 0.5, -0.16 + jy, 0.01, 0.86],
    [0.28 + jx * 0.4, -0.2 - jy, 0.02, 0.72],
    [-0.44 - jx * 0.3, -0.04 + jy, 0.01, 0.6],
    [0.48 + jx * 0.3, 0.02 - jy, -0.01, 0.56],
    [0.02 - jx * 0.4, -0.42 + jy, 0.03, 0.74],
    [-0.3 + jx * 0.4, -0.46 - jy, 0.02, 0.54],
    [0.28 - jx * 0.3, -0.5 + jy, 0.03, 0.5],
    [-0.52, -0.28 + jy, 0.02, 0.48],
    [0.52, -0.26 - jy, 0.02, 0.46],
    [-0.12 + jx * 0.3, 0.46 - jy, -0.03, 0.58],
    [-0.08, -0.64 + jy, 0.03, 0.52],
    [0.18, 0.66 - jy, -0.04, 0.44],
    [-0.38, 0.42 + jy, -0.03, 0.50],
    [0.42, 0.44 - jy, -0.03, 0.48],
    [-0.60, 0.10 + jy, 0.01, 0.42],
    [0.60, -0.10 - jy, 0.01, 0.42],
    [-0.40, -0.62 - jy, 0.03, 0.40],
    [0.36, -0.64 + jy, 0.03, 0.38],
  ];
  const sulphurSpecs: [number, number, number, number][] = [
    [0.0, 0.06, 0.0, 1.02],
    [-0.22 - jx * 0.4, 0.26 + jy, -0.02, 0.80],
    [0.26 + jx * 0.4, 0.20 - jy, -0.02, 0.82],
    [0.10 + jx * 0.3, -0.14 + jy, 0.02, 0.88],
    [-0.30 - jx * 0.3, -0.10 - jy, 0.02, 0.74],
    [0.34 + jx * 0.3, -0.08 + jy, 0.01, 0.68],
    [-0.12 + jx * 0.3, -0.34 - jy, 0.03, 0.74],
    [0.20 - jx * 0.3, -0.36 + jy, 0.03, 0.64],
    [0.03 + jx * 0.2, 0.42 + jy, -0.03, 0.66],
    [-0.36 - jx * 0.3, 0.12 + jy, -0.01, 0.60],
    [0.38 + jx * 0.3, 0.04 - jy, 0.0, 0.56],
    [-0.18 + jx * 0.3, 0.38 - jy, -0.03, 0.52],
    [0.22 - jx * 0.3, 0.36 + jy, -0.03, 0.54],
    [-0.34, -0.26 - jy, 0.02, 0.50],
    [0.36, -0.24 + jy, 0.02, 0.48],
    [-0.04 - jx * 0.2, -0.44 + jy, 0.04, 0.54],
    [-0.44, -0.02 + jy, 0.01, 0.44],
    [0.44, -0.12 - jy, 0.01, 0.42],
    [0.06 + jx * 0.2, 0.22 + jy, 0.04, 0.60],
    [-0.14 - jx * 0.2, 0.10 - jy, 0.05, 0.58],
    [0.16, -0.03 + jy, 0.06, 0.54],
    [-0.22, -0.42 - jy, 0.03, 0.40],
  ];
  const targetCount = sulphur ? [7, 11, 15, 22][qIdx] : [10, 13, 16, 22][qIdx];
  const baseShelves = (sulphur ? sulphurSpecs : turkeySpecs).slice(0, targetCount);
  const shelves = tier === 1 ? baseShelves.slice(0, 3) : baseShelves;
  const azSegs = tier === 1 ? 5 : sulphur ? [12, 18, 24, 32][qIdx] : [14, 18, 22, 28][qIdx];

  for (let m = 0; m < shelves.length; m++) {
    const [ox, oy, oz, s] = shelves[m];
    const halfW = (sulphur ? 0.74 : 0.86) * s;
    const depth = (sulphur ? 0.72 : 0.92) * s;
    const thick = (sulphur ? 0.44 : 0.24) * s;
    const pIdx = m % 3;
    const pitchLift = sulphur ? ((m % 3) - 1) * 0.10 * s : (-0.04 + 0.04 * (m % 3 === 0 ? 1 : -1)) * s;

    const topCenter = pushVertex(b, ox, oy + (sulphur ? thick * 0.42 : 0.16 * s), oz - 0.16 * depth, 0, 0.88, 0.46, 0, 0.5, 1, pIdx);
    const botCenter = pushVertex(b, ox, oy + (sulphur ? -thick * 0.30 : pitchLift - 0.06 * s), oz - 0.16 * depth, 0, -1, 0, 0, 0.5, 0, pIdx);

    if (sulphur) {
      // Smooth 6-ring C2 bulbous toroidal sausage-roll lip (`topInner -> topMid -> upperLip -> apexLip -> lowerLip -> underLip`, plus `botRim`) with rear bark-embedding skirt (`oz - 0.16 * depth`).
      const topInner: number[] = [];
      const topMid: number[] = [];
      const upperLip: number[] = [];
      const apexLip: number[] = [];
      const lowerLip: number[] = [];
      const underLip: number[] = [];
      const botRim: number[] = [];
      for (let i = 0; i <= azSegs; i++) {
        const u = i / azSegs;
        const th = (u - 0.5) * Math.PI * 1.16;
        const sx = Math.sin(th);
        const cz = Math.cos(th);
        const wave = 1 + 0.10 * Math.sin(u * Math.PI * 3.5 + m + variant) + 0.04 * Math.cos(u * Math.PI * 6 - variant * 0.7);
        const w = halfW * wave;
        const d = depth * wave;
        const zRoot = oz - 0.14 * depth;
        const rimWaveY = Math.sin(u * Math.PI * 4 + m * 1.4) * 0.072 * s + Math.cos(u * Math.PI * 6 - m) * 0.028 * s;
        const fluteY = Math.sin(u * Math.PI * 11 + m) * 0.032 * s;
        topInner.push(
          pushVertex(b, ox + sx * w * 0.36, oy + thick * 0.42 + pitchLift * 0.25 + rimWaveY * 0.22 + fluteY * 0.7, zRoot * 0.64 + (oz + cz * d * 0.36) * 0.36, sx * 0.16, 0.96, cz * 0.22, 0.34, u, 1, pIdx),
        );
        topMid.push(
          pushVertex(b, ox + sx * w * 0.68, oy + thick * 0.38 + pitchLift * 0.55 + rimWaveY * 0.55 + fluteY, zRoot * 0.22 + (oz + cz * d * 0.68) * 0.78, sx * 0.32, 0.88, cz * 0.36, 0.62, u, 1, pIdx),
        );
        upperLip.push(
          pushVertex(b, ox + sx * w * 0.91, oy + thick * 0.27 + pitchLift * 0.85 + rimWaveY * 0.88 + fluteY * 0.6, oz + cz * d * 0.91, sx * 0.52, 0.68, cz * 0.52, 0.84, u, 1, pIdx),
        );
        apexLip.push(
          pushVertex(b, ox + sx * w * 1.03, oy + thick * 0.04 + pitchLift + rimWaveY, oz + cz * d * 1.03, sx * 0.70, 0.14, cz * 0.70, 0.96, u, 1, pIdx),
        );
        const lowY = oy - thick * 0.18 + pitchLift * 0.78 + rimWaveY * 0.72;
        lowerLip.push(
          pushVertex(b, ox + sx * w * 0.95, lowY, oz + cz * d * 0.95, sx * 0.58, -0.46, cz * 0.67, 0.98, u, 1, pIdx),
        );
        const undY = oy - thick * 0.28 + pitchLift * 0.58 + rimWaveY * 0.45;
        underLip.push(
          pushVertex(b, ox + sx * w * 0.82, undY, oz + cz * d * 0.82, sx * 0.34, -0.82, cz * 0.46, 0.99, u, 1, pIdx),
        );
        botRim.push(
          pushVertex(b, ox + sx * w * 0.82, undY, oz + cz * d * 0.82, sx * 0.16, -0.97, cz * 0.16, 1, u, 0, pIdx),
        );
      }
      for (let i = 0; i < azSegs; i++) {
        b.indices.push(topCenter, topInner[i], topInner[i + 1]);
        b.indices.push(topInner[i], topMid[i], topInner[i + 1], topInner[i + 1], topMid[i], topMid[i + 1]);
        b.indices.push(topMid[i], upperLip[i], topMid[i + 1], topMid[i + 1], upperLip[i], upperLip[i + 1]);
        b.indices.push(upperLip[i], apexLip[i], upperLip[i + 1], upperLip[i + 1], apexLip[i], apexLip[i + 1]);
        b.indices.push(apexLip[i], lowerLip[i], apexLip[i + 1], apexLip[i + 1], lowerLip[i], lowerLip[i + 1]);
        b.indices.push(lowerLip[i], underLip[i], lowerLip[i + 1], lowerLip[i + 1], underLip[i], underLip[i + 1]);
        b.indices.push(botCenter, botRim[i + 1], botRim[i]);
      }
    } else {
      const topInner: number[] = [];
      const topMid: number[] = [];
      const topOut: number[] = [];
      const botRim: number[] = [];
      for (let i = 0; i <= azSegs; i++) {
        const u = i / azSegs;
        const th = (u - 0.5) * Math.PI * 1.16;
        const sx = Math.sin(th);
        const cz = Math.cos(th);
        const wave = 1 + 0.095 * Math.sin(u * Math.PI * 7 + m + variant);
        const w = halfW * wave;
        const d = depth * wave;
        const zRoot = oz - 0.14 * depth;
        const rimWaveY = Math.sin(u * Math.PI * 7 + m * 1.4) * 0.068 * s;
        topInner.push(
          pushVertex(b, ox + sx * w * 0.38, oy + 0.10 * s + pitchLift * 0.25 + rimWaveY * 0.25, zRoot * 0.62 + (oz + cz * d * 0.38) * 0.38, sx * 0.20, 0.94, cz * 0.28, 0.38, u, 1, pIdx),
        );
        topMid.push(
          pushVertex(b, ox + sx * w * 0.72, oy + 0.03 * s + pitchLift * 0.65 + rimWaveY * 0.6, zRoot * 0.22 + (oz + cz * d * 0.72) * 0.78, sx * 0.32, 0.88, cz * 0.38, 0.72, u, 1, pIdx),
        );
        const topRimY = oy - 0.05 * s + pitchLift + rimWaveY;
        topOut.push(
          pushVertex(b, ox + sx * w, topRimY, oz + cz * d, sx * 0.45, 0.74, cz * 0.50, 1, u, 1, pIdx),
        );
        const botY = topRimY - 0.02 * s;
        botRim.push(
          pushVertex(b, ox + sx * w * 0.98, botY, oz + cz * d * 0.98, sx * 0.2, -0.96, cz * 0.2, 1, u, 0, pIdx),
        );
      }
      for (let i = 0; i < azSegs; i++) {
        b.indices.push(topCenter, topInner[i], topInner[i + 1]);
        b.indices.push(topInner[i], topMid[i], topInner[i + 1], topInner[i + 1], topMid[i], topMid[i + 1]);
        b.indices.push(topMid[i], topOut[i], topMid[i + 1], topMid[i + 1], topOut[i], topOut[i + 1]);
        b.indices.push(botCenter, botRim[i + 1], botRim[i]);
      }
    }
  }

  return finalizeGeometry(b);
}

/**
 * Flat-topped 3-plate Ganoderma applanatum artist's conk cluster for old-growth trunks:
 * overlapping woody-zonate upper shelves (`partKind = 1`) with rounded cream growth lips and flat pore plates (`partKind = 0`).
 */
export function makeArtistConkGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const jx = jitter(variant, 103) * 0.08;
  const jy = jitter(variant, 107) * 0.06;
  const mirror = variant % 2 === 0 ? 1 : -1;
  const b = createBuilder(0.5625, 1, "bracket", 0, tier, quality);

  const plateSpecs: [number, number, number, number][] = tier === 1
    ? [
        [0.0, -0.05, 0.04, 1.06],
        [(0.22 + jx * 0.8) * mirror, 0.26 + jy * 0.6, -0.01, 0.80],
      ]
    : [
        [0.0, -0.05, 0.04, 1.06],
        [(0.22 + jx * 0.8) * mirror, 0.26 + jy * 0.6, -0.01, 0.80],
        [(-0.24 - jx * 0.6) * mirror, -0.26 + jy * 0.5, 0.01, 0.68],
      ];

  const azSegs = tier === 1 ? 8 : [14, 18, 24, 30][qIdx];
  const rings = tier === 1 ? 3 : 6;

  for (let m = 0; m < plateSpecs.length; m++) {
    const [ox, oy, oz, s] = plateSpecs[m];
    const pIdx = m % 3;
    const halfW = 0.88 * s;
    const depth = 0.86 * s;
    const thick = 0.28 * s;
    const zAttach = oz - 0.22 * depth;

    const topCenter = pushVertex(b, ox, oy + 0.19 * s, zAttach, 0, 0.96, 0.26, 0, 0.5, 1, pIdx);
    const ringStarts: number[] = [];
    for (let r = 1; r <= rings; r++) {
      const vt = r / rings;
      const plateauY = 0.19 * s * (1 - Math.pow(vt, 2.1) * 0.68);
      const ridge = Math.sin(vt * Math.PI * 7) * 0.016 * s * (1 - vt * 0.4);
      const lipRound = vt > 0.78 ? -Math.pow((vt - 0.78) / 0.22, 1.8) * thick * 0.45 : 0;
      const rStart = b.positions.length / 3;
      ringStarts.push(rStart);
      for (let i = 0; i <= azSegs; i++) {
        const u = i / azSegs;
        const th = (u - 0.5) * Math.PI * 1.18;
        const sx = Math.sin(th);
        const cz = Math.cos(th);
        const wave = 1 + 0.09 * Math.sin(u * Math.PI * 3 + m * 1.7 + variant) + 0.04 * Math.cos(u * Math.PI * 5 - variant);
        const w = halfW * wave * Math.pow(vt, 0.78);
        const d = depth * wave * Math.pow(vt, 0.76);
        const rimWaveY = Math.sin(u * Math.PI * 4 + m * 1.3) * 0.024 * s * vt;
        const x = ox + sx * w;
        const z = zAttach * (1 - vt) + (oz + cz * d) * vt;
        const y = oy + plateauY + ridge + lipRound + rimWaveY;
        const tiltLip = vt > 0.78 ? (vt - 0.78) / 0.22 : 0;
        pushVertex(
          b,
          x,
          y,
          z,
          sx * (0.14 + 0.48 * tiltLip),
          0.98 - 0.62 * tiltLip,
          cz * (0.16 + 0.52 * tiltLip),
          vt,
          u,
          1,
          pIdx,
        );
      }
    }
    for (let i = 0; i < azSegs; i++) b.indices.push(topCenter, ringStarts[0] + i, ringStarts[0] + i + 1);
    for (let r = 0; r < rings - 1; r++) {
      const a0 = ringStarts[r];
      const a1 = ringStarts[r + 1];
      for (let i = 0; i < azSegs; i++) b.indices.push(a0 + i, a1 + i, a0 + i + 1, a0 + i + 1, a1 + i, a1 + i + 1);
    }

    const outerRing = ringStarts[rings - 1];
    const botCenter = pushVertex(b, ox, oy - 0.16 * s, zAttach, 0, -1, 0, 0, 0.5, 0, pIdx);
    const botRim: number[] = [];
    for (let i = 0; i <= azSegs; i++) {
      const pPos = (outerRing + i) * 3;
      botRim.push(
        pushVertex(
          b,
          b.positions[pPos],
          b.positions[pPos + 1] - 0.028 * s,
          b.positions[pPos + 2],
          0,
          -1,
          0,
          1,
          i / azSegs,
          0,
          pIdx,
        ),
      );
    }
    for (let i = 0; i < azSegs; i++) b.indices.push(botCenter, botRim[i + 1], botRim[i]);
  }

  return finalizeGeometry(b);
}

/**
 * Epiphyte (`climbingIvy` form 0, `beardLichen` form 1):
 * - `form 0`: 8 sinuous climbing stems + rootlets (`partKind = 0`) + 36 size-graded 5-lobed ivy leaves (`partKind = 1`)
 * - `form 1`: bark holdfast pads (`partKind = 0`) + 28 crossed multi-segment cascading beard-lichen draperies (`partKind = 1`)
 */
export function makeEpiphyteGeometry(opts: FloraGeometryOptions = {}): THREE.BufferGeometry {
  const variant = Math.max(0, Math.floor(opts.variant ?? 0));
  const tier = opts.tier ?? 0;
  const form = opts.form ?? 0;
  const quality = opts.quality ?? "high";
  const qIdx = qualityIndex(quality);
  const hanging = form >= 1;
  const azOff = jitter(variant, 101) * 0.65;
  const yAspect = hanging ? 2.818 : 5.893;
  const b = createBuilder(yAspect, 1, "epiphyte", form, tier, quality);

  if (hanging) {
    const count = tier === 1 ? 5 : [20, 32, 46, 64][qIdx];
    const segs = tier === 1 ? 1 : [4, 5, 6, 8][qIdx];
    if (tier === 0) {
      // Bark holdfast mossy tuft pads (`partKind = 0`) anchoring Usnea filaments
      for (let h = 0; h < 4; h++) {
        const hx = (h - 1.5) * 0.11;
        addEllipsoidOrb(b, hx, 0.36, 0.09, 0.11, 0.095 / yAspect, 0.095, 0, h % 8, 2, 5, h, 0.05);
      }
    }
    const collarCount = tier === 0 ? Math.min(12, Math.floor(count * 0.25)) : 0;
    for (let k = 0; k < count; k++) {
      const h01 = hash01(k * 43 + variant * 17);
      const isCollar = tier === 0 && k < collarCount;
      const az = isCollar ? (k / Math.max(1, collarCount)) * Math.PI * 2 + azOff * 0.5 + (h01 - 0.5) * 0.35 : ((k % 8) - 3.5) * 0.34 + azOff * 0.4 + (h01 - 0.5) * 0.32;
      const cx0 = isCollar ? Math.cos(az) * 0.14 : (k % 2 === 0 ? 1 : -1) * (0.05 + (k % 5) * 0.056) + Math.sin(az) * 0.10;
      const cz0 = isCollar ? Math.sin(az) * 0.12 : -0.06 + (k % 5) * 0.065;
      const yTop = isCollar ? 0.36 + h01 * 0.12 : 0.42 - cx0 * 0.16 - (k % 3) * 0.045;
      const drop = tier === 1 ? 0.96 : isCollar ? 0.20 + h01 * 0.22 : 0.28 + Math.pow(h01, 1.85) * 0.96;
      const hwBase = tier === 1 ? 0.34 : isCollar ? 0.078 + h01 * 0.042 : 0.068 + h01 * 0.048;
      const faceYaw = az + (isCollar ? 0.45 : k % 3 === 0 ? 0.72 : k % 3 === 1 ? -0.68 : 0.12);
      const twistRate = (k % 2 === 0 ? 1 : -1) * (isCollar ? 1.25 : 1.65 + h01 * 0.65);
      const colSlot = k % 4;
      const pIdx = colSlot + 0.1;
      const planeCount = tier === 0 && qIdx >= 1 ? 2 : 1;
      for (let pl = 0; pl < planeCount; pl++) {
        const startV = b.positions.length / 3;
        const planeYawOff = pl * (Math.PI * 0.5);
        const wGain = pl === 0 ? 1.0 : 0.82;
        for (let s = 0; s <= segs; s++) {
          const vt = s / segs;
          const twistYaw = faceYaw + planeYawOff + vt * twistRate + Math.sin(vt * 3.4 + k) * 0.36;
          const rx = Math.cos(twistYaw);
          const rz = -Math.sin(twistYaw);
          const splayR = isCollar ? 0.06 + 0.32 * Math.sin(vt * Math.PI * 0.78) : 0.04 + 0.22 * vt;
          const swayX = Math.sin(vt * 4.4 + k * 1.7 + variant) * (isCollar ? 0.04 : 0.11) * vt;
          const swayZ = Math.cos(vt * 3.6 + k) * (isCollar ? 0.03 : 0.065) * vt;
          const cx = cx0 + Math.cos(az) * splayR + swayX;
          const cz = cz0 + Math.sin(az) * splayR + swayZ;
          const y = yTop - drop * vt;
          const hw = hwBase * wGain * Math.max(0.16, 0.90 + 0.36 * Math.sin(vt * Math.PI * 0.48) - 0.76 * vt);
          const nx = Math.sin(twistYaw) * 0.68 + Math.cos(az) * 0.32;
          const nz = Math.cos(twistYaw) * 0.68 + Math.sin(az) * 0.32;
          const uvV = 0.88 - vt * 0.84;
          const iL = pushVertex(b, cx - rx * hw, y, cz - rz * hw, nx, -0.18, nz, 0.08, uvV, 1, pIdx);
          const iR = pushVertex(b, cx + rx * hw, y, cz + rz * hw, nx, -0.18, nz, 0.92, uvV, 1, pIdx);
          setVertexSkin(b, iL, cx0, yTop, cz0, k % 6, vt, vt);
          setVertexSkin(b, iR, cx0, yTop, cz0, k % 6, vt, vt);
        }
        for (let s = 0; s < segs; s++) {
          const a = startV + s * 2;
          b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
    return finalizeGeometry(b);
  }

  // `climbingIvy` (`form === 0`): sinuous clinging woody vine stems (`partKind = 0`) + shingled petiolate V-cambered 1:1 ivy leaves (`partKind = 1`).
  const stemCount = tier === 1 ? 2 : [5, 6, 8, 10][qIdx];
  for (let k = 0; k < stemCount; k++) {
    const stemAz = (k - (stemCount - 1) * 0.5) * 0.26 + azOff * 0.4;
    const sx = Math.sin(stemAz) * 0.065;
    const sz = Math.cos(stemAz) * 0.065;
    const tx = Math.cos(stemAz) * 0.017;
    const tz = -Math.sin(stemAz) * 0.017;
    const yEnd = k < 4 ? 0.5 : 0.36;
    const wiggle = Math.sin(k * 2.1 + variant) * 0.04;
    const nx = Math.sin(stemAz);
    const nz = Math.cos(stemAz);
    const r0L = pushVertex(b, sx - tx, -0.54, sz - tz, nx, 0.1, nz, 0, 0, 0, k % 8);
    const r0R = pushVertex(b, sx + tx, -0.54, sz + tz, nx, 0.1, nz, 1, 0, 0, k % 8);
    const r1L = pushVertex(b, sx * 1.2 + wiggle - tx, -0.02, sz * 1.2 - tz, nx, 0.1, nz, 0, 0.5, 0, k % 8);
    const r1R = pushVertex(b, sx * 1.2 + wiggle + tx, -0.02, sz * 1.2 + tz, nx, 0.1, nz, 1, 0.5, 0, k % 8);
    const r2L = pushVertex(b, sx * 1.45 - tx, yEnd, sz * 1.45 - tz, nx, 0.1, nz, 0, 1, 0, k % 8);
    const r2R = pushVertex(b, sx * 1.45 + tx, yEnd, sz * 1.45 + tz, nx, 0.1, nz, 1, 1, 0, k % 8);
    setVertexSkin(b, r0L, sx, -0.54, sz, k % 6, 0.0, 0.0);
    setVertexSkin(b, r0R, sx, -0.54, sz, k % 6, 0.0, 0.0);
    setVertexSkin(b, r1L, sx, -0.54, sz, k % 6, 0.15, 0.05);
    setVertexSkin(b, r1R, sx, -0.54, sz, k % 6, 0.15, 0.05);
    setVertexSkin(b, r2L, sx, -0.54, sz, k % 6, 0.3, 0.1);
    setVertexSkin(b, r2R, sx, -0.54, sz, k % 6, 0.3, 0.1);
    b.indices.push(r0L, r0R, r1L, r0R, r1R, r1L, r1L, r1R, r2L, r1R, r2R, r2L);
  }

  const leaves = tier === 1 ? 5 : [22, 30, 40, 56][qIdx];
  for (let k = 0; k < leaves; k++) {
    const t = leaves > 1 ? k / (leaves - 1) : 0;
    const h01 = hash01(k * 53 + variant * 23);
    const az = Math.sin(k * 2.399963 + 0.4 + azOff) * 1.38;
    const y0 = -0.52 + t * 0.96 + (h01 - 0.5) * 0.05;
    const sizeScale = (tier === 1 ? 1.1 : 1.04 - 0.28 * t) * (0.88 + 0.24 * h01);
    const leafDy = (0.46 * sizeScale) / yAspect;
    const y1 = y0 + leafDy;
    const cx = Math.sin(az) * 0.32;
    const cz = Math.cos(az) * 0.21 + 0.06;
    const hw = 0.24 * sizeScale;
    const rx = Math.cos(az) * hw;
    const rz = -Math.sin(az) * hw;
    const tilt = (0.26 + 0.14 * h01) * sizeScale;
    if (tier === 1) {
      const startV = b.positions.length / 3;
      addQuad(
        b,
        [cx - rx, y0, cz - rz],
        [cx + rx, y0, cz + rz],
        [cx - rx + Math.sin(az) * tilt, y1, cz - rz + Math.cos(az) * tilt],
        [cx + rx + Math.sin(az) * tilt, y1, cz + rz + Math.cos(az) * tilt],
        [Math.sin(az), 0.34, Math.cos(az)],
        1,
        k % 8,
      );
      setVertexSkin(b, startV + 0, cx, y0, cz, k % 6, 0.0, 0.0);
      setVertexSkin(b, startV + 1, cx, y0, cz, k % 6, 0.0, 0.0);
      setVertexSkin(b, startV + 2, cx, y0, cz, k % 6, 1.0, 1.0);
      setVertexSkin(b, startV + 3, cx, y0, cz, k % 6, 1.0, 1.0);
    } else {
      // Short curved 3D petiole bridge attaching leaf out off bark vine (`partKind = 0`)
      const stemX = Math.sin(az) * 0.08;
      const stemZ = Math.cos(az) * 0.08;
      const petP0 = { x: stemX, y: y0 - 0.08 / yAspect, z: stemZ };
      const petP1 = { x: (stemX + cx) * 0.5, y: y0 - 0.025 / yAspect, z: (stemZ + cz) * 0.5 };
      const petP2 = { x: cx, y: y0, z: cz };
      const pxL = pushVertex(b, petP0.x - 0.008, petP0.y, petP0.z, Math.sin(az), 0.3, Math.cos(az), 0.45, 0.1, 0, k % 8);
      const pxR = pushVertex(b, petP0.x + 0.008, petP0.y, petP0.z, Math.sin(az), 0.3, Math.cos(az), 0.55, 0.1, 0, k % 8);
      const pmL = pushVertex(b, petP1.x - 0.007, petP1.y, petP1.z, Math.sin(az), 0.35, Math.cos(az), 0.45, 0.5, 0, k % 8);
      const pmR = pushVertex(b, petP1.x + 0.007, petP1.y, petP1.z, Math.sin(az), 0.35, Math.cos(az), 0.55, 0.5, 0, k % 8);
      const ptL = pushVertex(b, petP2.x - 0.005, petP2.y, petP2.z, Math.sin(az), 0.4, Math.cos(az), 0.45, 0.9, 0, k % 8);
      const ptR = pushVertex(b, petP2.x + 0.005, petP2.y, petP2.z, Math.sin(az), 0.4, Math.cos(az), 0.55, 0.9, 0, k % 8);
      for (const vi of [pxL, pxR, pmL, pmR, ptL, ptR]) setVertexSkin(b, vi, stemX, y0, stemZ, k % 6, 0.15, 0.1);
      b.indices.push(pxL, pxR, pmL, pxR, pmR, pmL, pmL, pmR, ptL, pmR, ptR, ptL);

      // 6-vertex V-cambered & bowed 3D 1:1 ivy leaf card (`baseL/R`, `midL/C/R`, `tip`)
      const outX = Math.sin(az);
      const outZ = Math.cos(az);
      const yMid = (y0 + y1) * 0.5;
      const tiltMid = tilt * 0.58;
      const camber = 0.026 * sizeScale;
      const iBL = pushVertex(b, cx - rx * 0.65, y0, cz - rz * 0.65, outX, 0.36, outZ, 0.16, 0, 1, k % 8);
      const iBR = pushVertex(b, cx + rx * 0.65, y0, cz + rz * 0.65, outX, 0.36, outZ, 0.84, 0, 1, k % 8);
      const iML = pushVertex(b, cx - rx + outX * tiltMid, yMid, cz - rz + outZ * tiltMid, outX - rx * 0.35, 0.44, outZ - rz * 0.35, 0, 0.52, 1, k % 8);
      const iMC = pushVertex(b, cx + outX * (tiltMid + camber), yMid + (camber * 0.35) / yAspect, cz + outZ * (tiltMid + camber), outX, 0.46, outZ, 0.5, 0.52, 1, k % 8);
      const iMR = pushVertex(b, cx + rx + outX * tiltMid, yMid, cz + rz + outZ * tiltMid, outX + rx * 0.35, 0.44, outZ + rz * 0.35, 1, 0.52, 1, k % 8);
      const iTip = pushVertex(b, cx + outX * tilt, y1, cz + outZ * tilt, outX, 0.5, outZ, 0.5, 1, 1, k % 8);
      setVertexSkin(b, iBL, cx, y0, cz, k % 6, 0.05, 0.1);
      setVertexSkin(b, iBR, cx, y0, cz, k % 6, 0.05, 0.1);
      setVertexSkin(b, iML, cx, y0, cz, k % 6, 0.55, 0.6);
      setVertexSkin(b, iMC, cx, y0, cz, k % 6, 0.55, 0.25);
      setVertexSkin(b, iMR, cx, y0, cz, k % 6, 0.55, 0.6);
      setVertexSkin(b, iTip, cx, y0, cz, k % 6, 1.0, 1.0);
      b.indices.push(iBL, iBR, iMC, iBL, iMC, iML, iBR, iMR, iMC, iML, iMC, iTip, iMC, iMR, iTip);
    }
  }

  return finalizeGeometry(b);
}

/** Build the parametric template `BufferGeometry` for any `FloraArchetype`. */
export function makeArchetypeGeometry(archetype: FloraArchetype, opts?: FloraGeometryOptions): THREE.BufferGeometry {
  switch (archetype) {
    case "cushion":
      return makeCushionGeometry(opts);
    case "rosette":
      return makeRosetteGeometry(opts);
    case "forb":
      return makeForbGeometry(opts);
    case "fungi":
      return makeFungiGeometry(opts);
    case "deadwood":
      return makeDeadwoodGeometry(opts);
    case "bracket":
      return makeBracketGeometry(opts);
    case "epiphyte":
      return makeEpiphyteGeometry(opts);
  }
}
