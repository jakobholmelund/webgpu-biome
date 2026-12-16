// Developmental morphogen variant-pool grower for `webgpu-flora`:
// Solves Euler-Bernoulli cantilever frond/scape mechanics, circinate fiddleheads,
// acropetal inflorescence opening, sympodial cushions, and ecophene plasticity
// into matched tier-0 / tier-1 `BufferGeometry` pools ready for curation & `createFlora`.

import * as THREE from "three/webgpu";
import { bakeFloraVertexAo } from "./ao.ts";
import {
  type FloraDna,
  clampFloraDna,
  decodeFloraDna,
  encodeFloraDna,
  floraDnaToSpecies,
  mutateFloraDna,
  speciesToFloraDna,
} from "./dna.ts";
import { addFernPinnaeAlongSpine, addSorrelCluster, buildFracturedNurseLog } from "./geometry.ts";
import { parseFloraSpecies } from "./preset.ts";
import { type FloraQualityTier } from "./presets.ts";
import { type FloraArchetype, type FloraSpecies } from "./species.ts";

export const FLORA_ECOPHENES = ["open", "dappled", "shaded", "windswept", "juvenile", "veteran"] as const;
export type FloraEcophene = (typeof FLORA_ECOPHENES)[number];

export interface CantileverAxisOptions {
  length: number;
  segs: number;
  launchElevationDeg: number;
  azimuthRad: number;
  youngsModulus: number;
  specificLoad: number;
  tipLoad?: number;
  taper?: number;
  lightDir?: readonly [number, number];
  lightSeeking?: number;
  /** Circinate tip coil fraction `[0, 1]` for young unfurling fern fronds. */
  curlAmount?: number;
}

export interface CantileverAxisResult {
  /** `(segs + 1) * 3` local positions along the centerline. */
  points: Float32Array;
  /** `(segs + 1) * 3` normalized forward tangent vectors. */
  tangents: Float32Array;
}

export interface GrowFloraVariantOptions {
  index?: number;
  seed?: number;
  ecophene?: FloraEcophene;
  lightDir?: readonly [number, number];
  /** Skip re-applying ecophene plastic scaling when `source` is already a grown/decoded `FloraDna`. */
  exact?: boolean;
  /** Geometry + ray-cast AO quality tier (default `"high"`). */
  quality?: FloraQualityTier;
}

export interface FloraVariantMetrics {
  vertexCount: number;
  triangleCount: number;
  lodTriangleCount: number;
  maxHeight: number;
  maxRadius: number;
}

export interface GrownFloraVariant {
  index: number;
  seed: number;
  ecophene: FloraEcophene;
  dna: FloraDna;
  code: string;
  tier0: THREE.BufferGeometry;
  tier1: THREE.BufferGeometry;
  metrics: FloraVariantMetrics;
}

export interface FloraPoolEntryRecipe {
  index: number;
  ecophene: FloraEcophene;
  seed: number;
  dna: string;
}

export interface FloraPoolRecipe {
  version: 1;
  species: FloraSpecies;
  picked: FloraPoolEntryRecipe[];
}

export interface FloraVariantSet {
  readonly species: FloraSpecies;
  readonly variants: readonly GrownFloraVariant[];
  toRecipe(): FloraPoolRecipe;
  dispose(): void;
}

export interface FloraVariantPool extends FloraVariantSet {
  pick(indices: readonly number[], opts?: { disposeUnpicked?: boolean }): FloraVariantSet;
}

export interface GrowFloraPoolOptions {
  /** Candidate pool size (`1..31`, default `8`). */
  count?: number;
  /** RNG seed driving pool variation (default `1`). */
  seed?: number;
  /** Mutation spread `[0, 1]` across candidate variants (default `0.22`). */
  spread?: number;
  /** Ecophenes to cycle across candidates (defaults to `FLORA_ECOPHENES`). */
  ecophenes?: readonly FloraEcophene[];
  /** Dominant lateral light direction `[x, z]` for phototropism (default `[0.65, 0.35]`). */
  lightDir?: readonly [number, number];
  /** Geometry + ray-cast AO quality tier (default `"high"`). */
  quality?: FloraQualityTier;
}

// ---------------------------------------------------------------------------
// Fast math & mesh builder helpers
// ---------------------------------------------------------------------------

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

function qualityIndex(q: FloraQualityTier): 0 | 1 | 2 | 3 {
  return q === "low" ? 0 : q === "medium" ? 1 : q === "hero" ? 3 : 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.round(clamp(v, lo, hi));
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function jitter(variant: number, salt: number): number {
  return hash01(variant * 97.13 + salt * 17.31) * 2 - 1;
}

function createBuilder(
  yAspect = 1,
  xAspect = 1,
  archetype: FloraArchetype = "rosette",
  form = 0,
  tier: 0 | 1 = 0,
  quality: FloraQualityTier = "high",
): MeshBuilder {
  return { positions: [], normals: [], uvs: [], parts: [], pivots: [], skins: [], indices: [], yAspect, xAspect, archetype, form, tier, quality };
}

function dnaAspect(dna: FloraDna): number {
  return Math.max(0.25, dna.height / Math.max(0.04, dna.radius));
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
  b.skins[idx * 4 + 1] = clamp(sParam, 0, 1);
  b.skins[idx * 4 + 2] = clamp(flutterEdge, 0, 1);
  b.skins[idx * 4 + 3] = clamp(auxParam, 0, 1);
}

function finalizeGeometry(b: MeshBuilder): THREE.BufferGeometry {
  const ao = bakeFloraVertexAo({
    positions: b.positions,
    normals: b.normals,
    parts: b.parts,
    indices: b.indices,
    archetype: b.archetype,
    form: b.form,
    tier: b.tier,
    quality: b.quality,
    yAspect: b.yAspect,
    xAspect: b.xAspect,
  });
  const geo = new THREE.BufferGeometry();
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

// ---------------------------------------------------------------------------
// Euler-Bernoulli cantilever beam solver for fronds, scapes, and blades
// ---------------------------------------------------------------------------

/**
 * Integrate a tapered botanical cantilever centerline under distributed lamina gravity load,
 * distal flower/plume tip load, phototropic attraction, and optional circinate tip uncoiling.
 */
export function solveCantileverAxis(opts: CantileverAxisOptions): CantileverAxisResult {
  const segs = Math.max(2, Math.round(opts.segs));
  const length = Math.max(0.02, opts.length);
  const taper = clamp(opts.taper ?? 0.55, 0.05, 0.94);
  const youngs = Math.max(0.04, opts.youngsModulus);
  const specLoad = Math.max(0, opts.specificLoad);
  const tipLoad = Math.max(0, opts.tipLoad ?? 0);
  const lightSeek = clamp(opts.lightSeeking ?? 0, 0, 1);
  const curlAmount = clamp(opts.curlAmount ?? 0, 0, 1);

  const ldx = opts.lightDir?.[0] ?? 0;
  const ldz = opts.lightDir?.[1] ?? 0;
  const ldLen = Math.hypot(ldx, ldz);
  const lxN = ldLen > 1e-6 ? ldx / ldLen : 0;
  const lzN = ldLen > 1e-6 ? ldz / ldLen : 0;

  const points = new Float32Array((segs + 1) * 3);
  const tangents = new Float32Array((segs + 1) * 3);

  let elev = clamp((opts.launchElevationDeg * Math.PI) / 180, -0.4, 1.52);
  let az = opts.azimuthRad;
  let x = 0;
  let y = 0;
  let z = 0;
  const ds = length / segs;

  const writeStep = (i: number) => {
    const ce = Math.cos(elev);
    const tx = ce * Math.cos(az);
    const ty = Math.sin(elev);
    const tz = ce * Math.sin(az);
    const o = i * 3;
    points[o] = x;
    points[o + 1] = y;
    points[o + 2] = z;
    tangents[o] = tx;
    tangents[o + 1] = ty;
    tangents[o + 2] = tz;
    return [tx, ty, tz] as const;
  };

  for (let i = 0; i <= segs; i++) {
    const [tx, ty, tz] = writeStep(i);
    if (i === segs) break;

    const t = (i + 0.5) / segs;
    const rem = 1 - t;
    const moment = 0.5 * specLoad * rem * rem + tipLoad * rem;
    const ei = Math.max(0.035, youngs * Math.pow(Math.max(0.16, 1 - taper * t), 2.2));
    const lever = Math.max(0.12, Math.cos(elev));
    // Negative curvature drops elevation smoothly downward under distributed load.
    let dElev = -2.15 * (moment * lever) / (ei * segs);

    if (curlAmount > 0.02 && t > 1 - curlAmount * 0.42) {
      const curlPhase = (t - (1 - curlAmount * 0.42)) / Math.max(0.05, curlAmount * 0.42);
      dElev -= (0.45 + 1.45 * curlPhase) * (curlAmount / segs) * 4.5;
    }

    // Phototropism bends azimuth subtly toward open light without twisting straight down.
    if (lightSeek > 0.01 && ldLen > 1e-6) {
      const pull = lightSeek * 0.14 * (1 / segs);
      const nx = tx + lxN * pull;
      const nz = tz + lzN * pull;
      az = Math.atan2(nz, nx);
    }

    elev = clamp(elev + dElev, curlAmount > 0.1 ? -2.2 : -0.95, 1.52);
    const ceNext = Math.cos(elev);
    const dirX = 0.5 * (tx + ceNext * Math.cos(az));
    const dirY = 0.5 * (ty + Math.sin(elev));
    const dirZ = 0.5 * (tz + ceNext * Math.sin(az));
    x += dirX * ds;
    y += dirY * ds;
    z += dirZ * ds;
  }

  return { points, tangents };
}

export interface CircinateCrozierOptions {
  length: number;
  segs: number;
  /** Uncoiling progression from tightly coiled fiddlehead (`0`) to expanded open frond (`1`). */
  unfurl: number;
  azimuthRad: number;
  launchElevationDeg: number;
  /** Maximum spiral coiling turns when tightly coiled (`unfurl = 0`, default `2.35`). */
  spiralTurns?: number;
}

/**
 * Evaluate continuous differential-growth circinate vernation along a tapering frond spine.
 * At `unfurl = 0` the distal blade coils tightly via logarithmic curvature decay; as `unfurl -> 1`,
 * adaxial-abaxial cell elongation unwinds the spiral smoothly into an open cantilevered arch.
 */
export function evalCircinateCrozierCurve(opts: CircinateCrozierOptions): CantileverAxisResult {
  const segs = Math.max(4, Math.round(opts.segs));
  const length = Math.max(0.04, opts.length);
  const unfurl = clamp(opts.unfurl, 0, 1);
  const coilFrac = 1 - unfurl;
  const turns = Math.max(0.5, opts.spiralTurns ?? 2.35);
  const launch = clamp((opts.launchElevationDeg * Math.PI) / 180, 0.1, 1.52);
  const az = opts.azimuthRad;
  const ca = Math.cos(az);
  const sa = Math.sin(az);
  const ds = length / segs;

  const points = new Float32Array((segs + 1) * 3);
  const tangents = new Float32Array((segs + 1) * 3);

  let elev = mixScalar(Math.PI * 0.48, launch, unfurl);
  let rDist = 0;
  let y = 0;
  const startCurlS = clamp(0.18 + 0.78 * unfurl, 0.14, 0.96);

  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const tx = Math.cos(elev) * ca;
    const ty = Math.sin(elev);
    const tz = Math.cos(elev) * sa;
    const o = i * 3;
    points[o] = rDist * ca;
    points[o + 1] = y;
    points[o + 2] = rDist * sa;
    tangents[o] = tx;
    tangents[o + 1] = ty;
    tangents[o + 2] = tz;
    if (i === segs) break;

    if (s >= startCurlS && coilFrac > 0.01) {
      const curlU = (s - startCurlS) / Math.max(0.04, 1 - startCurlS);
      // Logarithmic curvature increases monotonically toward the protected apex
      const dTheta = coilFrac * turns * Math.PI * 2 * (0.45 + 1.45 * curlU) / (segs * (1 - startCurlS));
      elev -= dTheta;
    } else {
      elev -= (0.45 * unfurl) / segs;
    }
    const midEl = elev;
    rDist += Math.cos(midEl) * ds;
    y += Math.sin(midEl) * ds;
  }

  return { points, tangents };
}

// ---------------------------------------------------------------------------
// Organ primitive builders (flowers, croziers, bells, berries, warts)
// ---------------------------------------------------------------------------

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
  let t1x = upY * az;
  let t1y = -upX * az;
  let t1z = upX * ay - upY * ax;
  const t1l = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1l;
  t1y /= t1l;
  t1z /= t1l;
  const t2x = ay * t1z - az * t1y;
  const t2y = az * t1x - ax * t1z;
  const t2z = ax * t1y - ay * t1x;

  const invY = 1 / b.yAspect;
  const apex = pushVertex(b, cx + ax * radius * 0.2, cy + ay * radius * 0.2 * invY, cz + az * radius * 0.2, ax, ay, az, 0.5, 0.02, partKind, partIndex);
  const stSides = Math.max(5, petalCount);
  const stRing: number[] = [];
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
  slopeOut: number,
  inflate: boolean,
  openFrac = 1,
  sides = 12,
  compactRings = false,
): void {
  const invY = 1 / b.yAspect;
  const dropY = mixScalar(0.15, -0.85, clamp(openFrac, 0, 1));
  const dl = Math.hypot(outX * slopeOut, dropY, outZ * slopeOut) || 1;
  const dx = (outX * slopeOut) / dl;
  const dy = dropY / dl;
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
  const u2x = u1y * dz - u1z * dy;
  const u2y = u1z * dx - u1x * dz;
  const u2z = u1x * dy - u1y * dx;

  const budTight = 0.38 + 0.62 * clamp(openFrac, 0, 1);
  const mouthOpen = 0.45 + 0.55 * openFrac;
  const rings: [number, number][] = inflate
    ? compactRings
      ? [
          [0.0, radius * 0.24],
          [0.34, radius * 0.90 * budTight],
          [0.72, radius * 1.06 * budTight],
          [1.0, radius * 1.24 * mouthOpen],
        ]
      : [
          [0.0, radius * 0.24],
          [0.24, radius * 0.78 * budTight],
          [0.5, radius * 0.98 * budTight],
          [0.78, radius * 1.06 * budTight],
          [1.0, radius * 1.24 * mouthOpen],
        ]
    : compactRings
      ? [
          [0.0, radius * 0.22],
          [0.42, radius * 0.54 * budTight],
          [0.78, radius * 0.78 * budTight],
          [1.0, radius * 1.24 * mouthOpen],
        ]
      : [
          [0.0, radius * 0.22],
          [0.32, radius * 0.48 * budTight],
          [0.64, radius * 0.64 * budTight],
          [0.84, radius * 0.84 * budTight],
          [1.0, radius * 1.24 * mouthOpen],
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
        ? 1 + (0.24 * Math.max(0, -cs) + 0.06 * Math.sin(th * 5)) * lipT * openFrac
        : 1 + 0.2 * Math.cos(th * 6) * lipT * openFrac;
      const axialLipPush = inflate ? lipT * len * 0.14 * Math.max(0, -cs) * openFrac : 0;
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

function mixScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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

function addCylindricalStipe(
  b: MeshBuilder,
  pts: Float32Array,
  segs: number,
  baseX: number,
  baseY: number,
  baseZ: number,
  baseRad: number,
  tipRad: number,
  sides: number,
  ch: number,
  partIndex: number,
  uvVMax = 0.125,
): void {
  const start = b.positions.length / 3;
  const stride = sides + 1;
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const o = s * 3;
    const cx = baseX + pts[o];
    const cy = baseY + pts[o + 1];
    const cz = baseZ + pts[o + 2];
    const rad = mixScalar(baseRad, tipRad, t);
    for (let k = 0; k <= sides; k++) {
      const th = (k / sides) * Math.PI * 2;
      const nx = Math.cos(th);
      const nz = Math.sin(th);
      const vi = pushVertex(b, cx + nx * rad, cy, cz + nz * rad, nx, 0.25, nz, 0.5, t * uvVMax, 0, partIndex);
      setVertexSkin(b, vi, baseX, baseY, baseZ, ch, t * 0.42, 0);
    }
  }
  for (let s = 0; s < segs; s++) {
    for (let k = 0; k < sides; k++) {
      const a = start + s * stride + k;
      const c = a + stride;
      b.indices.push(a, a + 1, c, a + 1, c + 1, c);
    }
  }
}

// ---------------------------------------------------------------------------
// Archetype morphogen builders (each builds matching `tier0` + `tier1` LODs)
// ---------------------------------------------------------------------------

function addCurvedRachis(
  b: MeshBuilder,
  pts: ArrayLike<number>,
  rBase: number,
  rTip: number,
  px0: number,
  py0: number,
  pz0: number,
  ch: number,
  partIndex: number,
  partKind = 0,
): void {
  const nPts = Math.floor(pts.length / 3);
  if (nPts < 2) return;
  const sides = 4;
  const stride = sides + 1;
  const start = b.positions.length / 3;
  for (let s = 0; s < nPts; s++) {
    const t = s / (nPts - 1);
    const o = s * 3;
    const p0 = Math.max(0, s - 1) * 3;
    const p1 = Math.min(nPts - 1, s + 1) * 3;
    const tx = pts[p1] - pts[p0];
    const ty = pts[p1 + 1] - pts[p0 + 1];
    const tz = pts[p1 + 2] - pts[p0 + 2];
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
      const vi = pushVertex(b, px0 + pts[o] + nx * rad, py0 + pts[o + 1] + ny * rad, pz0 + pts[o + 2] + nz * rad, nx, ny, nz, k / sides, t * 0.45, partKind, partIndex);
      setVertexSkin(b, vi, px0, py0, pz0, ch, t, 0.08);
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

function applyEcophene(raw: FloraDna, ecophene: FloraEcophene, seed: number): FloraDna {
  const d = clampFloraDna({ ...raw, seed });
  switch (ecophene) {
    case "open":
      return d;
    case "dappled":
      d.lamina.bladeWidthRatio = clamp(d.lamina.bladeWidthRatio * 1.1, 0.03, 0.85);
      d.ecophene.lightSeeking = clamp(d.ecophene.lightSeeking + 0.18, 0, 1);
      d.mechanics.launchElevationDeg = clamp(d.mechanics.launchElevationDeg - 4, 5, 88);
      return d;
    case "shaded":
      d.mechanics.stipeShare = clamp(d.mechanics.stipeShare + 0.05, 0, 0.65);
      d.mechanics.youngsModulus = clamp(d.mechanics.youngsModulus * 0.84, 0.06, 1);
      d.mechanics.launchElevationDeg = clamp(d.mechanics.launchElevationDeg - 8, 5, 88);
      d.ecophene.lightSeeking = clamp(d.ecophene.lightSeeking + 0.35, 0, 1);
      return d;
    case "windswept":
      d.ecophene.windShear = clamp(d.ecophene.windShear + 0.36, 0, 1);
      d.mechanics.youngsModulus = clamp(d.mechanics.youngsModulus * 1.14, 0.06, 1);
      d.mechanics.launchElevationDeg = clamp(d.mechanics.launchElevationDeg - 10, 5, 88);
      d.ecophene.maturity = clamp(d.ecophene.maturity * 0.88, 0.25, 1.35);
      return d;
    case "juvenile":
      d.ecophene.maturity = clamp(d.ecophene.maturity * 0.68, 0.25, 1.35);
      d.phyllotaxis.crozierShare = clamp(d.phyllotaxis.crozierShare + 0.25, 0, 1);
      d.reproductive.acropetalOpen = clamp(d.reproductive.acropetalOpen * 0.58, 0.15, 1);
      d.lamina.capInflation = clamp(d.lamina.capInflation * 0.55, 0.12, 0.95);
      return d;
    case "veteran":
      d.ecophene.maturity = clamp(d.ecophene.maturity * 1.18, 0.25, 1.35);
      d.phyllotaxis.clumpMounds = clampInt(d.phyllotaxis.clumpMounds + 1, 1, 5);
      d.reproductive.acropetalOpen = clamp(d.reproductive.acropetalOpen + 0.12, 0, 1);
      d.lamina.capInflation = clamp(d.lamina.capInflation + 0.2, 0.12, 0.95);
      return d;
  }
}

function buildRosettePair(dna: FloraDna, lightDir: readonly [number, number], quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const qIdx = qualityIndex(quality);
  const yAspect = dnaAspect(dna);
  const s = dna.seed;
  const azOff = jitter(s, 31) * 0.78;
  const matScale = clamp(0.62 + dna.ecophene.maturity * 0.38, 0.55, 1.25);
  const shear = dna.ecophene.windShear;

  const isBracken = dna.mechanics.forkOrder >= 3;
  const isCotton = dna.reproductive.inflorescence === "cottonPlume" || dna.id === "cottonGrassTussock";
  const isSedge = isCotton || dna.lamina.bladeWidthRatio < 0.14;
  const isStrap = !isBracken && !isSedge && dna.mechanics.forkOrder === 0;
  const isRoyal = !isBracken && !isSedge && (dna.reproductive.inflorescence === "fertileTip" || dna.id === "royalFern");
  const isSword = !isBracken && !isSedge && !isStrap && !isRoyal && dna.mechanics.forkOrder === 1;
  const form = isBracken ? 1 : isCotton ? 6 : isSedge ? 2 : isStrap ? 3 : isRoyal ? 5 : isSword ? 4 : 0;
  const b0 = createBuilder(yAspect, 1, "rosette", form, 0, quality);
  const b1 = createBuilder(yAspect, 1, "rosette", form, 1, quality);

  if (isBracken) {
    // Creeping-rhizome 3D stipes splitting into 5 diverging horizontal-arching compound delta canopy wings.
    const stipeCount = clampInt(dna.phyllotaxis.clumpMounds + (dna.ecophene.maturity > 1.05 ? 1 : 0), 3, 6);
    const wingDefs: [number, number, number, number][] = [
      [-1.18, 0.0, 0.58, 0.24],
      [1.18, 0.0, 0.58, 0.24],
      [-0.56, 0.16, 0.62, 0.25],
      [0.56, 0.16, 0.62, 0.25],
      [0.0, 0.1, 0.86, 0.31],
    ];
    for (let st = 0; st < stipeCount; st++) {
      const h01 = hash01(st * 47 + s * 17);
      const az = (st / stipeCount) * Math.PI * 2 + 0.36 + azOff + (h01 - 0.5) * 0.2;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rootR = 0.08 + (st % 3) * 0.065;
      const bx = ca * rootR;
      const bz = sa * rootR;
      const stLen = (0.5 + (st % 2) * 0.12 + h01 * 0.06) * matScale;
      const stAxis = solveCantileverAxis({
        length: stLen,
        segs: 5,
        launchElevationDeg: clamp(78 - shear * 10, 56, 86),
        azimuthRad: az,
        youngsModulus: Math.max(0.55, dna.mechanics.youngsModulus),
        specificLoad: 0.18 + shear * 0.12,
        taper: 0.4,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.35,
      });
      addCylindricalStipe(b0, stAxis.points, 5, bx, -0.02, bz, 0.0085, 0.005, 5, st, st % 9, 0.3);
      const last = 5 * 3;
      const fx = bx + stAxis.points[last];
      const fy = Math.max(0.25, stAxis.points[last + 1] - 0.02);
      const fz = bz + stAxis.points[last + 2];

      for (let w = 0; w < wingDefs.length; w++) {
        const [dYaw, fwdOff, wReachScale, wWidth] = wingDefs[w];
        const yaw = az + dYaw + (h01 - 0.5) * 0.14;
        const reach = wReachScale * (0.88 + h01 * 0.22) * matScale * (1 + shear * 0.06);
        const segs = 9;
        const ox = fx + ca * fwdOff;
        const oz = fz + sa * fwdOff;
        const oy = fy + fwdOff * 0.22;
        const bladeAxis = solveCantileverAxis({
          length: reach,
          segs,
          launchElevationDeg: clamp(dna.mechanics.launchElevationDeg + (w === 4 ? 10 : 4) - h01 * 6, 8, 52),
          azimuthRad: yaw,
          youngsModulus: dna.mechanics.youngsModulus,
          specificLoad: dna.mechanics.specificLoad * (w === 4 ? 0.85 : 0.78),
          taper: dna.mechanics.taper,
          lightDir,
          lightSeeking: dna.ecophene.lightSeeking * 0.5,
        });
        const baseStart = b0.positions.length / 3;
        const wScale = clamp(dna.lamina.bladeWidthRatio / 0.48, 0.65, 1.35);
        const pIdx = (st + w) % 9;
        const cols = 5;
        const uCols = [0, 0.25, 0.5, 0.75, 1.0];
        for (let i = 0; i <= segs; i++) {
          const v = i / segs;
          const o = i * 3;
          const cx = ox + bladeAxis.points[o];
          const cy = oy + bladeAxis.points[o + 1];
          const cz = oz + bladeAxis.points[o + 2];
          const tx = bladeAxis.tangents[o];
          const tz = bladeAxis.tangents[o + 2];
          const hLen = Math.hypot(tx, tz) || 1;
          const rx = -tz / hLen;
          const rz = tx / hLen;
          const wca = tx / hLen;
          const wsa = tz / hLen;
          const laminaRamp = v < 0.08 ? 0.16 + 0.84 * (v / 0.08) : 1.0;
          const tipTaper = 1 - 0.18 * Math.pow(v, 2.0);
          const halfW = wWidth * wScale * laminaRamp * tipTaper;
          const nyBase = Math.max(0.32, 0.94 - v * 0.36);
          const uvV = 0.04 + v * 0.94;
          const wingRoll = ((w % 2 === 0 ? 1 : -1) * 0.028 * v + Math.sin(v * Math.PI * 2.5 + st) * 0.014) * laminaRamp;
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
              b0,
              cx + rx * halfW * offFrac * 0.92,
              cy + archLift,
              cz + rz * halfW * offFrac * 0.92,
              wca * 0.22 + rx * nTilt,
              nyBase + (ci === 2 ? 0.08 : -Math.abs(offFrac) * 0.12),
              wsa * 0.22 + rz * nTilt,
              uTrim,
              uvV,
              1,
              pIdx,
            );
            const edgeW = i === 0 ? 0 : ci === 2 ? 0.15 : ci === 1 || ci === 3 ? 0.48 : Math.min(1, 0.35 + v * 0.75);
            setVertexSkin(b0, vi, fx, fy, fz, st * 3 + (w % 3), 0.28 + v * 0.72, edgeW);
          }
        }
        for (let i = 0; i < segs; i++) {
          const r0 = baseStart + i * cols;
          const r1 = r0 + cols;
          for (let ci = 0; ci < cols - 1; ci++) {
            b0.indices.push(r0 + ci, r0 + ci + 1, r1 + ci, r0 + ci + 1, r1 + ci + 1, r1 + ci);
          }
        }
        addCurvedRachis(b0, bladeAxis.points, 0.0052, 0.0014, ox, oy - 0.003, oz, st * 3 + (w % 3), st % 9);
      }
    }
  } else if (isSedge) {
    // Raised organic peat/straw tussock pedestal mound (`partKind = 0, partIndex = 20`) + juvenile, mature & 35% dead-straw blades (`cohort = 2`).
    const blades = clampInt(dna.phyllotaxis.organCount * (isCotton ? 1.7 : 1.55) * matScale, 36, 76);
    const segs = isCotton ? 9 : 11;
    if (qIdx >= 1) {
      addEllipsoidOrb(b0, 0, -0.015, 0, isCotton ? 0.165 : 0.145, 0.075 / yAspect, isCotton ? 0.165 : 0.145, 0, 20, 2, 7, 0, 0.05);
    }
    const divRad = (dna.phyllotaxis.divergenceDeg * Math.PI) / 180;
    for (let f = 0; f < blades; f++) {
      const h01 = hash01(f * 53 + s * 19);
      const h02 = hash01(f * 89 + s * 31);
      const az = f * divRad + (h01 - 0.5) * 0.36 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const inner = f < Math.ceil(blades * 0.24);
      const senescent = f >= Math.floor(blades * 0.65);
      const cohort = inner ? 1 : senescent ? 2 : 0;
      const r0 = inner ? 0.02 + h01 * 0.03 : senescent ? 0.06 + h02 * 0.10 : 0.04 + h01 * 0.075;
      const y0 = isCotton ? 0.042 * Math.max(0.15, 1 - r0 * 4.2) : 0.02 * Math.max(0.15, 1 - r0 * 4.2);
      const bladeLen = (inner ? (isCotton ? 0.76 : 0.84) : senescent ? 0.86 + h01 * 0.22 : 0.94 + h01 * 0.24) * matScale * (1 - shear * 0.14);
      const elevDeg = clamp((inner ? dna.mechanics.launchElevationDeg + 10 : senescent ? dna.mechanics.launchElevationDeg - 22 : dna.mechanics.launchElevationDeg - 8) - shear * 10, 14, 86);
      const axis = solveCantileverAxis({
        length: bladeLen,
        segs,
        launchElevationDeg: elevDeg,
        azimuthRad: az,
        youngsModulus: dna.mechanics.youngsModulus,
        specificLoad: dna.mechanics.specificLoad * (inner ? 0.72 : senescent ? 1.28 : 1.05),
        taper: dna.mechanics.taper,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.4,
      });
      const baseStart = b0.positions.length / 3;
      const px0 = ca * r0;
      const pz0 = sa * r0;
      const baseW = (isCotton ? 0.014 : clamp(dna.lamina.bladeWidthRatio * 0.72, 0.018, 0.048)) * (senescent ? 1.12 : 1.0);
      const pIdx = cohort * 10 + (f % 9);
      for (let i = 0; i <= segs; i++) {
        const v = i / segs;
        const o = i * 3;
        const cx = px0 + axis.points[o];
        const cy = Math.max(0.01, y0 + axis.points[o + 1]);
        const cz = pz0 + axis.points[o + 2];
        const tx = axis.tangents[o];
        const tz = axis.tangents[o + 2];
        const hLen = Math.hypot(tx, tz) || 1;
        const rx = -tz / hLen;
        const rz = tx / hLen;
        const halfW = baseW * (1 - 0.95 * Math.pow(v, 1.25)) * (0.85 + 0.3 * h01);
        const foldY = halfW * (0.25 + dna.lamina.dihedralV * 0.45);
        const iL = pushVertex(b0, cx - rx * halfW, cy + foldY, cz - rz * halfW, ca * 0.35 - rx * 0.55, 0.78, sa * 0.35 - rz * 0.55, 0, v, 1, pIdx);
        const iC = pushVertex(b0, cx, cy, cz, ca * 0.25, 0.96, sa * 0.25, 0.5, v, 1, pIdx);
        const iR = pushVertex(b0, cx + rx * halfW, cy + foldY, cz + rz * halfW, ca * 0.35 + rx * 0.55, 0.78, sa * 0.35 + rz * 0.55, 1, v, 1, pIdx);
        setVertexSkin(b0, iL, px0, y0, pz0, f % 12, v, v * 0.72);
        setVertexSkin(b0, iC, px0, y0, pz0, f % 12, v, v * 0.2);
        setVertexSkin(b0, iR, px0, y0, pz0, f % 12, v, v * 0.72);
      }
      for (let i = 0; i < segs; i++) {
        const r0Idx = baseStart + i * 3;
        const r1Idx = r0Idx + 3;
        b0.indices.push(r0Idx, r0Idx + 1, r1Idx, r0Idx + 1, r1Idx + 1, r1Idx);
        b0.indices.push(r0Idx + 1, r0Idx + 2, r1Idx + 1, r0Idx + 2, r1Idx + 2, r1Idx + 1);
      }
    }

    if (!isCotton && isSedge) {
      for (let c = 0; c < 6; c++) {
        const h01 = hash01(c * 61 + s * 23);
        const az = c * 2.399963 + 0.4 + azOff;
        const ca = Math.cos(az);
        const sa = Math.sin(az);
        const rx = -sa * 0.008;
        const rz = ca * 0.008;
        const r0 = 0.025 + (c % 2) * 0.02;
        const px0 = ca * r0;
        const pz0 = sa * r0;
        const culmLen = (0.84 + h01 * 0.24) * matScale;
        const axis = solveCantileverAxis({
          length: culmLen,
          segs: 5,
          launchElevationDeg: 80 - h01 * 8,
          azimuthRad: az,
          youngsModulus: Math.max(0.45, dna.mechanics.youngsModulus),
          specificLoad: 0.18,
          tipLoad: 0.34,
          taper: 0.45,
          lightDir,
          lightSeeking: dna.ecophene.lightSeeking * 0.25,
        });
        const cStart = b0.positions.length / 3;
        for (let i = 0; i <= 5; i++) {
          const v = i / 5;
          const o = i * 3;
          const lx = px0 + axis.points[o];
          const ly = axis.points[o + 1];
          const lz = pz0 + axis.points[o + 2];
          const iA = pushVertex(b0, lx - rx, ly, lz - rz, ca * 0.6, 0.75, sa * 0.6, 0.45, v, 2, c % 9);
          const iB = pushVertex(b0, lx + rx, ly, lz + rz, ca * 0.6, 0.75, sa * 0.6, 0.55, v, 2, c % 9);
          setVertexSkin(b0, iA, px0, 0, pz0, c, v, v * 0.2);
          setVertexSkin(b0, iB, px0, 0, pz0, c, v, v * 0.2);
        }
        for (let i = 0; i < 5; i++) {
          const a = cStart + i * 2;
          b0.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
        const tx = px0 + axis.points[15];
        const ty = axis.points[16];
        const tz = pz0 + axis.points[17];
        for (let sp = 0; sp < 2; sp++) {
          const spAz = az + (sp === 0 ? 0.25 : -0.35);
          const sca = Math.cos(spAz);
          const ssa = Math.sin(spAz);
          const srx = -ssa;
          const srz = sca;
          const ox = tx - sca * sp * 0.04;
          const oy = ty - sp * 0.04;
          const oz = tz - ssa * sp * 0.04;
          const spLen = 0.18 - sp * 0.03;
          const spStart = b0.positions.length / 3;
          for (let i = 0; i <= 4; i++) {
            const v = i / 4;
            const sx = ox + sca * 0.05 * v;
            const sy = oy - spLen * Math.pow(v, 0.82);
            const sz = oz + ssa * 0.05 * v;
            const w = 0.022 * Math.sin(Math.pow(v, 0.55) * Math.PI * 0.92 + 0.08);
            const iL = pushVertex(b0, sx - srx * w, sy, sz - srz * w, sca * 0.65, 0.2, ssa * 0.65, 0.2, 0.6 + v * 0.4, 2, c % 9);
            const iR = pushVertex(b0, sx + srx * w, sy, sz + srz * w, sca * 0.65, 0.2, ssa * 0.65, 0.8, 0.6 + v * 0.4, 2, c % 9);
            setVertexSkin(b0, iL, px0, 0, pz0, c, 0.96, 0.4 + v * 0.4);
            setVertexSkin(b0, iR, px0, 0, pz0, c, 0.96, 0.4 + v * 0.4);
          }
          for (let i = 0; i < 4; i++) {
            const a = spStart + i * 2;
            b0.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
    }

    const culms = isCotton ? clampInt((dna.reproductive.scapeCount > 0 ? Math.max(dna.reproductive.scapeCount, 10) : 0) * [0.6, 0.85, 1.05, 1.35][qIdx], 0, 14) : 0;
    for (let c = 0; c < culms; c++) {
      const h01 = hash01(c * 71 + s * 29);
      const h02 = hash01(c * 37 + s * 13);
      const az = c * 2.399963 + 0.5 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa * 0.0046;
      const rz = ca * 0.0046;
      const r0 = 0.03 + (c % 3) * 0.025;
      const culmLen = (0.76 + h01 * 0.32) * matScale;
      const axis = solveCantileverAxis({
        length: culmLen,
        segs: 5,
        launchElevationDeg: 78 - h01 * 12,
        azimuthRad: az,
        youngsModulus: Math.max(0.45, dna.mechanics.youngsModulus),
        specificLoad: 0.22,
        tipLoad: 0.46,
        taper: 0.45,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.25,
      });
      const cStart = b0.positions.length / 3;
      const px0 = ca * r0;
      const pz0 = sa * r0;
      for (let i = 0; i <= 5; i++) {
        const v = i / 5;
        const o = i * 3;
        const lx = px0 + axis.points[o];
        const ly = axis.points[o + 1];
        const lz = pz0 + axis.points[o + 2];
        const iA = pushVertex(b0, lx - rx, ly, lz - rz, ca * 0.6, 0.75, sa * 0.6, 0.45, v, 2, c % 9);
        const iB = pushVertex(b0, lx + rx, ly, lz + rz, ca * 0.6, 0.75, sa * 0.6, 0.55, v, 2, c % 9);
        setVertexSkin(b0, iA, px0, 0, pz0, c, v, v * 0.2);
        setVertexSkin(b0, iB, px0, 0, pz0, c, v, v * 0.2);
      }
      for (let i = 0; i < 5; i++) {
        const a = cStart + i * 2;
        b0.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const tx = px0 + axis.points[15];
      const ty = axis.points[16];
      const tz = pz0 + axis.points[17];
      addCalyxStar(b0, tx, ty - 0.018 / yAspect, tz, 0.042, 0, 20 + (c % 9), c, 0.9);
      const pr = 0.088 + h01 * 0.024;
      const prY = pr / yAspect;
      const plumeCy = ty + prY * 0.22;
      const pushPuffVert = (vx: number, vy: number, vz: number, u: number, v: number, edge: number) => {
        const iv = pushVertex(b0, vx, vy, vz, vx - tx, (vy - plumeCy) * yAspect + 0.02, vz - tz, u, v, 3, c % 9);
        setVertexSkin(b0, iv, px0, 0, pz0, c, 0.95, edge);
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
        b0.indices.push(p0, p1, p2, p1, p3, p2);
      }
    }
  } else if (isStrap) {
    // 20 5-column (20-seg) glossy ruffled strap tongues with sunken midrib & cordate basal ears.
    const straps = clampInt(dna.phyllotaxis.organCount * 1.45 * matScale, 12, 22);
    const croziers = clampInt(Math.round(straps * dna.phyllotaxis.crozierShare), 1, 3);
    for (let c = 0; c < croziers; c++) {
      const az = c * ((Math.PI * 2) / Math.max(1, croziers)) + azOff * 0.6;
      addFiddleheadCrozier(b0, Math.cos(az) * 0.022, Math.sin(az) * 0.022, az, (0.18 + (c % 2) * 0.05) * matScale, c % 6, c);
    }
    const divRad = (dna.phyllotaxis.divergenceDeg * Math.PI) / 180;
    const segs = 20;
    const cols = 5;
    const uCols = [0, 0.25, 0.5, 0.75, 1.0];
    for (let f = 0; f < straps; f++) {
      const h01 = hash01(f * 37 + s * 13);
      const ringT = f / Math.max(1, straps - 1);
      const az = f * divRad + (h01 - 0.5) * 0.2 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const r0 = mixScalar(0.015, 0.042, ringT);
      const y0 = mixScalar(0.012, 0.0, ringT);
      const elevDeg = clamp(mixScalar(dna.mechanics.launchElevationDeg + 14, dna.mechanics.launchElevationDeg - 18, ringT) - shear * 12, 16, 84);
      const frondLen = mixScalar(0.68, 0.98, ringT) * matScale * (1 - shear * 0.14);
      const axis = solveCantileverAxis({
        length: frondLen,
        segs,
        launchElevationDeg: elevDeg,
        azimuthRad: az,
        youngsModulus: dna.mechanics.youngsModulus * mixScalar(1.16, 0.9, ringT),
        specificLoad: dna.mechanics.specificLoad * mixScalar(0.72, 1.15, ringT),
        taper: dna.mechanics.taper,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.45,
      });
      const rollTwist = ((f % 3) - 1) * dna.mechanics.twist;
      const baseStart = b0.positions.length / 3;
      const px0 = ca * r0;
      const pz0 = sa * r0;
      for (let i = 0; i <= segs; i++) {
        const v = i / segs;
        const o = i * 3;
        const cx = px0 + axis.points[o];
        const cy = Math.max(0.01, y0 + axis.points[o + 1]);
        const cz = pz0 + axis.points[o + 2];
        const tx = axis.tangents[o];
        const ty = axis.tangents[o + 1];
        const tz = axis.tangents[o + 2];
        const hLen = Math.hypot(tx, tz) || 1;
        const rx = -tz / hLen;
        const rz = tx / hLen;
        const ears = Math.exp(-Math.pow((v - 0.17) / 0.085, 2)) * 0.052 * dna.lamina.basalEar;
        const body = (dna.lamina.bladeWidthRatio * 0.48) * Math.sin(Math.pow(v, 0.45) * Math.PI * 0.92 + 0.08) * (v < 0.08 ? v / 0.08 : 1);
        const rippleWave = Math.sin(v * Math.PI * 10 + f * 1.45 + s * 0.8);
        const halfW = (body + ears) * (1 + 0.11 * dna.lamina.marginRuffle * rippleWave);
        const nyBase = clamp(Math.cos(ty) * 0.85, 0.25, 0.98);
        const edgeEnv = Math.sin(v * Math.PI);
        for (let ci = 0; ci < cols; ci++) {
          const u = uCols[ci];
          const offFrac = (u - 0.5) * 2;
          const ridgeLift =
            ci === 2
              ? -0.018 * edgeEnv
              : ci === 1 || ci === 3
                ? 0.022 * halfW * 6.5
                : halfW * 0.18 + dna.lamina.marginRuffle * rippleWave * 0.036 * edgeEnv * (ci === 0 ? 1 : -1) - rollTwist * v * offFrac;
          const nTilt = offFrac * (ci === 2 ? 0 : 0.36);
          const vi = pushVertex(b0, cx + rx * halfW * offFrac, cy + ridgeLift, cz + rz * halfW * offFrac, tx * 0.24 + rx * nTilt, nyBase + (ci === 2 ? 0.15 : 0.05), tz * 0.24 + rz * nTilt, u, v, 1, f % 9);
          const edgeW = i === 0 ? 0 : ci === 2 ? 0.15 : ci === 1 || ci === 3 ? 0.45 : Math.min(1, 0.35 + v * 0.75);
          setVertexSkin(b0, vi, px0, y0, pz0, f, v, edgeW);
        }
      }
      for (let i = 0; i < segs; i++) {
        const r0Idx = baseStart + i * cols;
        const r1Idx = r0Idx + cols;
        for (let ci = 0; ci < cols - 1; ci++) {
          b0.indices.push(r0Idx + ci, r0Idx + ci + 1, r1Idx + ci, r0Idx + ci + 1, r1Idx + ci + 1, r1Idx + ci);
        }
      }
    }
  } else if (isRoyal) {
    // True compound bipinnate Royal fern: arching primary rachises bearing 9 diverging secondary pinna sprays (`partKind = 5`) + 4 3D fertile panicles (`6`).
    const fronds = clampInt(dna.phyllotaxis.organCount * matScale, 7, 10);
    const divRad = (dna.phyllotaxis.divergenceDeg * Math.PI) / 180;
    const segs = 10;
    for (let f = 0; f < fronds; f++) {
      const h01 = hash01(f * 37 + s * 17);
      const rankT = f / Math.max(1, fronds - 1);
      const az = f * divRad + (h01 - 0.5) * 0.22 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa;
      const rz = ca;
      const r0 = mixScalar(0.02, 0.04, rankT);
      const px0 = ca * r0;
      const pz0 = sa * r0;
      const frondLen = mixScalar(0.84, 1.12, rankT) * matScale * (1 - shear * 0.14);
      const axis = solveCantileverAxis({
        length: frondLen,
        segs,
        launchElevationDeg: clamp(mixScalar(dna.mechanics.launchElevationDeg + 14, dna.mechanics.launchElevationDeg - 12, rankT) - shear * 10, 22, 84),
        azimuthRad: az,
        youngsModulus: dna.mechanics.youngsModulus,
        specificLoad: dna.mechanics.specificLoad * mixScalar(0.75, 1.12, rankT),
        taper: dna.mechanics.taper,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.45,
      });
      addCurvedRachis(b0, axis.points, 0.0072, 0.002, px0, 0.01, pz0, f, f % 9);

      const pairs = 4;
      for (let p = 0; p < pairs; p++) {
        const vt = 0.32 + p * 0.175;
        const idxPt = Math.min(segs, Math.round(vt * segs)) * 3;
        const ox = px0 + axis.points[idxPt];
        const oy = Math.max(0.02, 0.01 + axis.points[idxPt + 1]);
        const oz = pz0 + axis.points[idxPt + 2];
        const sprayLen = (0.36 - p * 0.055) * (0.92 + h01 * 0.16) * matScale;
        const sprayHalfW = (0.092 - p * 0.012) * clamp(dna.lamina.bladeWidthRatio / 0.38, 0.7, 1.3);
        for (const side of [-1, 1]) {
          const pinYaw = az + side * (1.08 - p * 0.12);
          const pca = Math.cos(pinYaw);
          const psa = Math.sin(pinYaw);
          const prx = -psa;
          const prz = pca;
          const spStart = b0.positions.length / 3;
          const spSegs = 4;
          const cols = 5;
          const uCols = [0, 0.25, 0.5, 0.75, 1.0];
          for (let st = 0; st <= spSegs; st++) {
            const u = st / spSegs;
            const pd = u * sprayLen;
            const py = oy + Math.sin(u * Math.PI * 0.7) * 0.045 - u * u * 0.04;
            const hw = sprayHalfW * (0.42 + 0.65 * Math.sin(Math.pow(u, 0.6) * Math.PI * 0.85));
            const cx = ox + pca * pd;
            const cz = oz + psa * pd;
            const sw = Math.min(1, vt + u * 0.22);
            for (let ci = 0; ci < cols; ci++) {
              const cu = uCols[ci];
              const offFrac = (cu - 0.5) * 2;
              const archLift = ci === 2 ? 0 : ci === 1 || ci === 3 ? hw * 0.14 : -hw * 0.05;
              const nTilt = offFrac * (ci === 2 ? 0 : 0.34);
              const vi = pushVertex(
                b0,
                cx + prx * hw * offFrac,
                py + archLift,
                cz + prz * hw * offFrac,
                pca * 0.2 + prx * nTilt,
                0.94 - Math.abs(offFrac) * 0.1,
                psa * 0.2 + prz * nTilt,
                cu,
                u,
                5,
                f % 9,
              );
              setVertexSkin(b0, vi, px0, 0, pz0, f, sw, ci === 2 ? 0.15 : 0.35 + 0.6 * u);
            }
          }
          for (let st = 0; st < spSegs; st++) {
            const r0i = spStart + st * cols;
            const r1i = r0i + cols;
            for (let ci = 0; ci < cols - 1; ci++) {
              b0.indices.push(r0i + ci, r0i + ci + 1, r1i + ci, r0i + ci + 1, r1i + ci + 1, r1i + ci);
            }
          }
        }
      }
      const endO = segs * 3;
      const ex = px0 + axis.points[endO];
      const ey = Math.max(0.02, 0.01 + axis.points[endO + 1]);
      const ez = pz0 + axis.points[endO + 2];
      const tStart = b0.positions.length / 3;
      for (let st = 0; st <= 3; st++) {
        const u = st / 3;
        const d = u * 0.22 * matScale;
        const hw = 0.08 * (1 - 0.65 * u);
        const py = ey - u * 0.06;
        const cx = ex + ca * d;
        const cz = ez + sa * d;
        const iL = pushVertex(b0, cx - rx * hw, py + hw * 0.2, cz - rz * hw, ca * 0.3, 0.9, sa * 0.3, 0, u, 5, f % 9);
        const iC = pushVertex(b0, cx, py, cz, ca * 0.3, 0.96, sa * 0.3, 0.5, u, 5, f % 9);
        const iR = pushVertex(b0, cx + rx * hw, py + hw * 0.2, cz + rz * hw, ca * 0.3, 0.9, sa * 0.3, 1, u, 5, f % 9);
        setVertexSkin(b0, iL, px0, 0, pz0, f, 0.95, 0.7);
        setVertexSkin(b0, iC, px0, 0, pz0, f, 0.95, 0.2);
        setVertexSkin(b0, iR, px0, 0, pz0, f, 0.95, 0.7);
      }
      for (let st = 0; st < 3; st++) {
        const r0i = tStart + st * 3;
        const r1i = r0i + 3;
        b0.indices.push(r0i, r0i + 1, r1i, r0i + 1, r1i + 1, r1i);
        b0.indices.push(r0i + 1, r0i + 2, r1i + 1, r0i + 2, r1i + 2, r1i + 1);
      }
    }

    for (let p = 0; p < 4; p++) {
      const az = p * 1.57 + 0.35 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const plumeH = (1.08 + (p % 2) * 0.1) * matScale;
      const lean = 0.16 + (p % 2) * 0.05;
      const pPts: number[] = [];
      for (let i = 0; i <= 5; i++) {
        const vt = i / 5;
        pPts.push(ca * Math.pow(vt, 1.5) * lean, vt * plumeH * 0.56, sa * Math.pow(vt, 1.5) * lean);
      }
      addCurvedRachis(b0, pPts, 0.007, 0.003, 0, 0, 0, p, p);
      for (let lobe = 0; lobe < 6; lobe++) {
        const la = az + (lobe - 2.5) * 0.48;
        const lca = Math.cos(la);
        const lsa = Math.sin(la);
        const prx = -lsa;
        const prz = lca;
        const vt0 = 0.52 + lobe * 0.07;
        const yBase = plumeH * vt0;
        const lLen = 0.24 - Math.abs(lobe - 2.5) * 0.032;
        const startV = b0.positions.length / 3;
        for (let st = 0; st <= 4; st++) {
          const u = st / 4;
          const cx = ca * Math.pow(vt0, 1.45) * lean + lca * u * 0.06;
          const cz = sa * Math.pow(vt0, 1.45) * lean + lsa * u * 0.06;
          const y = yBase + u * lLen;
          const hw = 0.044 * Math.sin(Math.pow(u, 0.55) * Math.PI * 0.94 + 0.06);
          const iL = pushVertex(b0, cx - prx * hw, y, cz - prz * hw, prx * 0.5, 0.7, prz * 0.5, 0, u, 6, p);
          const iR = pushVertex(b0, cx + prx * hw, y, cz + prz * hw, -prx * 0.5, 0.7, -prz * 0.5, 1, u, 6, p);
          setVertexSkin(b0, iL, 0, 0, 0, p, vt0 + u * 0.25, 0.4 + 0.4 * u);
          setVertexSkin(b0, iR, 0, 0, 0, p, vt0 + u * 0.25, 0.4 + 0.4 * u);
        }
        for (let st = 0; st < 4; st++) {
          const a = startV + st * 2;
          b0.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
  } else {
    // Shuttlecock (`ladyFern`) or pectinate `swordFern`: Euler-Bernoulli cantilever rachises + individual 3D V-cambered pinnae (`addFernPinnaeAlongSpine`) + logarithmic croziers (`b1` stays compact whole-frond LOD).
    const maxFronds = clampInt(dna.phyllotaxis.organCount * (isSword ? 1.54 : 1.15) * matScale, 12, isSword ? 17 : 16);
    const croziers = clampInt(Math.round(maxFronds * dna.phyllotaxis.crozierShare), 1, 5);
    for (let c = 0; c < croziers; c++) {
      const az = c * ((Math.PI * 2) / Math.max(1, croziers)) + azOff * 0.6;
      addFiddleheadCrozier(b0, Math.cos(az) * 0.022, Math.sin(az) * 0.022, az, (0.18 + (c % 3) * 0.05) * matScale, c % 6, c);
    }

    const divRad = (dna.phyllotaxis.divergenceDeg * Math.PI) / 180;
    const segs = isSword ? 14 : 16;
    const pairs = isSword ? [8, 11, 15, 19][qIdx] : [7, 10, 14, 18][qIdx];
    const segsP = qIdx >= 2 ? 3 : 2;
    const reachScale = isSword ? dna.lamina.bladeWidthRatio / 0.36 : dna.lamina.bladeWidthRatio / 0.39;
    for (let f = 0; f < maxFronds; f++) {
      const h01 = hash01(f * 31 + s * 17);
      const ringT = f / Math.max(1, maxFronds - 1);
      const whorlRing = f < maxFronds * 0.3 ? 0 : f < maxFronds * 0.65 ? 1 : 2;
      const rankT = mixScalar(ringT, whorlRing / 2, dna.phyllotaxis.whorlShare);
      const az = f * divRad + (h01 - 0.5) * 0.2 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const inner = f < Math.max(2, Math.ceil(maxFronds * 0.22));
      const senescent = f >= Math.floor(maxFronds * 0.74);
      const prostrateDead = f >= maxFronds - (isSword ? 3 : 2);
      const cohort = senescent ? 2 : inner ? 1 : 0;
      const r0 = mixScalar(0.014, 0.046, rankT);
      const y0 = mixScalar(0.015, 0.0, rankT);
      const elevDeg = clamp(
        prostrateDead
          ? 5 + 6 * h01
          : mixScalar(dna.mechanics.launchElevationDeg + 14, dna.mechanics.launchElevationDeg - 22, rankT) -
            shear * 12 +
            (h01 - 0.5) * 5 -
            (senescent ? 10 : 0),
        5,
        85,
      );
      const frondLen =
        mixScalar(0.84, 1.18, rankT) *
        (isSword ? 1.08 : 1.02) *
        matScale *
        (1 - shear * 0.14) *
        (prostrateDead ? 0.96 : senescent ? 0.94 : 1.0);
      const innerCurl = rankT < 0.18 && dna.ecophene.maturity < 0.88 ? clamp((0.92 - dna.ecophene.maturity) * 1.4, 0, 0.65) : 0;

      const axis = solveCantileverAxis({
        length: frondLen,
        segs,
        launchElevationDeg: elevDeg,
        azimuthRad: az,
        youngsModulus: dna.mechanics.youngsModulus * (prostrateDead ? 0.36 : mixScalar(1.18, 0.72, rankT)),
        specificLoad: dna.mechanics.specificLoad * (prostrateDead ? 1.85 : mixScalar(0.72, senescent ? 1.45 : 1.16, rankT)),
        taper: dna.mechanics.taper,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.45,
        curlAmount: innerCurl,
      });

      const px0 = ca * r0;
      const pz0 = sa * r0;
      const pIdx = cohort * 10 + (f % 9);
      const spinePts: { x: number; y: number; z: number }[] = [];
      const clampedAxisPts = new Float32Array((segs + 1) * 3);
      for (let i = 0; i <= segs; i++) {
        const o = i * 3;
        const minY = 0.012;
        const rawY = y0 + axis.points[o + 1];
        const clampedY = prostrateDead ? Math.min(0.068, Math.max(minY, rawY * 0.42 + 0.016)) : Math.max(0.01, rawY);
        clampedAxisPts[o] = axis.points[o];
        clampedAxisPts[o + 1] = clampedY - y0;
        clampedAxisPts[o + 2] = axis.points[o + 2];
        spinePts.push({
          x: px0 + axis.points[o],
          y: clampedY,
          z: pz0 + axis.points[o + 2],
        });
      }
      addCurvedRachis(b0, clampedAxisPts, isSword ? 0.006 : 0.0072, 0.0014, px0, Math.max(0.006, y0 - 0.003), pz0, f, pIdx, 0);
      addFernPinnaeAlongSpine(
        b0,
        spinePts,
        px0,
        y0,
        pz0,
        f,
        s,
        isSword,
        senescent,
        pairs,
        segsP,
        pIdx,
        reachScale * matScale * (0.94 + 0.12 * h01),
        matScale * (0.94 + 0.12 * h01),
      );
    }
  }

  // Matched compact tier1 LOD (< 12% of tier0 triangles)
  const lodCount = isSedge ? 8 : 6;
  const lodPk = isSword ? 4 : isRoyal ? 5 : 1;
  for (let f = 0; f < lodCount; f++) {
    const az = f * 2.399963 + azOff;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const rx = -sa;
    const rz = ca;
    const reach = (isSedge ? 0.68 : isBracken ? 1.06 : isSword ? 1.12 : 0.95) * matScale;
    const lift = (isSedge ? 0.96 : isStrap ? 0.68 : isRoyal ? 1.04 : 0.86) * matScale;
    const wMid = isSword ? 0.16 : clamp(dna.lamina.bladeWidthRatio * 0.8, 0.06, 0.34);
    const start = b1.positions.length / 3;
    for (let st = 0; st <= 2; st++) {
      const v = st / 2;
      const dist = (isBracken ? 0.14 : 0.04) + v * reach;
      const y = isBracken ? (st === 0 ? 0.38 : st === 1 ? 0.78 : 0.62) : 0.02 + Math.sin(v * Math.PI * 0.68) * lift * (1 - 0.18 * v);
      const hw = wMid * (st === 0 ? 0.25 : st === 1 ? 1 : 0.24);
      const iL = pushVertex(b1, ca * dist - rx * hw, y, sa * dist - rz * hw, ca * 0.25, 0.92, sa * 0.25, 0, v, lodPk, f % 9);
      const iR = pushVertex(b1, ca * dist + rx * hw, y, sa * dist + rz * hw, ca * 0.25, 0.92, sa * 0.25, 1, v, lodPk, f % 9);
      setVertexSkin(b1, iL, ca * 0.04, 0.02, sa * 0.04, f, v, v * 0.8);
      setVertexSkin(b1, iR, ca * 0.04, 0.02, sa * 0.04, f, v, v * 0.8);
    }
    b1.indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
    b1.indices.push(start + 2, start + 3, start + 4, start + 3, start + 5, start + 4);
  }

  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}

function buildForbPair(dna: FloraDna, lightDir: readonly [number, number], quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const qIdx = qualityIndex(quality);
  const yAspect = dnaAspect(dna);
  const s = dna.seed;
  const azOff = jitter(s, 41) * 0.8;
  const matScale = clamp(0.66 + dna.ecophene.maturity * 0.34, 0.58, 1.24);
  const inf = dna.reproductive.inflorescence;
  const spire = inf === "secundSpire";
  const raceme = inf === "noddingRaceme";
  const cup = !spire && !raceme;
  const berry = cup && (dna.id === "cloudberry" || dna.season === "deciduous");
  const umbel = cup && !berry && (dna.id.includes("ramsons") || (dna.height >= 0.29 && dna.ecophene.accentShare >= 0.82));
  const sorrel = cup && !berry && !umbel && (dna.id === "woodSorrel" || (dna.height <= 0.14 && dna.reproductive.scapeCount >= 3));
  const anemone = cup && !berry && !umbel && !sorrel;
  const form = spire ? 0 : raceme ? 1 : berry ? 4 : umbel ? 3 : sorrel ? 5 : 2;
  const b0 = createBuilder(yAspect, 1, "forb", form, 0, quality);
  const b1 = createBuilder(yAspect, 1, "forb", form, 1, quality);

  const divRad = (dna.phyllotaxis.divergenceDeg * Math.PI) / 180;
  if (!sorrel && qIdx >= 1) {
    const collarCards = [0, 4, 6, 8][qIdx];
    for (let c = 0; c < collarCards; c++) {
      const h0 = hash01(c * 59 + s * 23);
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
      const i0 = pushVertex(b0, bx - rx * wCol, -0.015 / yAspect, bz - rz * wCol, ca * 0.45, 0.86, sa * 0.45, 0.06, 0.06, 0, cIdx);
      const i1 = pushVertex(b0, bx + rx * wCol, -0.015 / yAspect, bz + rz * wCol, ca * 0.45, 0.86, sa * 0.45, 0.94, 0.06, 0, cIdx);
      const i2 = pushVertex(b0, bx + ca * 0.11 - rx * wCol * 0.7, hCol, bz + sa * 0.11 - rz * wCol * 0.7, ca * 0.6, 0.76, sa * 0.6, 0.12, 0.94, 0, cIdx);
      const i3 = pushVertex(b0, bx + ca * 0.11 + rx * wCol * 0.7, hCol, bz + sa * 0.11 + rz * wCol * 0.7, ca * 0.6, 0.76, sa * 0.6, 0.88, 0.94, 0, cIdx);
      setVertexSkin(b0, i0, bx, 0, bz, c % 6, 0, 0);
      setVertexSkin(b0, i1, bx, 0, bz, c % 6, 0, 0);
      setVertexSkin(b0, i2, bx, 0, bz, c % 6, 0.12, 0.06);
      setVertexSkin(b0, i3, bx, 0, bz, c % 6, 0.12, 0.06);
      b0.indices.push(i0, i1, i2, i1, i3, i2);
    }
  }
  if (sorrel) {
    // Wide creeping stoloniferous Oxalis mat with individual 3D V-folded heart leaflets (`addSorrelCluster`) overlapping into broad carpets.
    const petioles = clampInt(dna.phyllotaxis.organCount * [1.1, 1.4, 1.85, 2.4][qIdx] * matScale, 12, 36);
    for (let pt = 0; pt < petioles; pt++) {
      const h01 = hash01(pt * 43 + s * 19);
      const h02 = hash01(pt * 79 + s * 31);
      const h03 = hash01(pt * 113 + s * 41);
      const az = pt * divRad + 0.3 + azOff + (h01 - 0.5) * 0.34;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const stratum = pt % 3;
      const r0 = 0.04 + Math.sqrt((pt + 0.5) / petioles) * 0.68 + (h03 - 0.5) * 0.08;
      const reach = (0.08 + h01 * 0.14) * matScale;
      const tipX = ca * (r0 + reach);
      const tipZ = sa * (r0 + reach);
      const tipY = (0.18 + stratum * 0.115 + h02 * 0.11) * matScale;
      const cohort = pt % 7 === 6 ? 2 : stratum === 0 && pt % 4 === 1 ? 1 : 0;
      const pIdx = cohort * 10 + (pt % 2);
      const midPts = new Float32Array([ca * r0, 0, sa * r0, ca * (r0 + reach * 0.55), tipY * 0.62, sa * (r0 + reach * 0.55), tipX, tipY, tipZ]);
      addCurvedRachis(b0, midPts, 0.0085, 0.0042, 0, 0, 0, pt % 8, pt % 2, 1);
      addSorrelCluster(
        b0,
        tipX,
        tipY,
        tipZ,
        ca * r0,
        0,
        sa * r0,
        az + h02 * 1.4,
        (0.135 + h01 * 0.048) * matScale,
        -0.18 + (pt % 5) * 0.14,
        0,
        pIdx,
        pt % 8,
        0.84,
        pt * 17 + s,
      );
    }
  } else {
    const leafCount = clampInt(raceme ? Math.max(dna.phyllotaxis.organCount * 1.4, 24) : spire ? Math.max(dna.phyllotaxis.organCount, 16) : dna.phyllotaxis.organCount * matScale, 9, 24);
    const leafSegs = spire || raceme ? 4 : 5;
    for (let l = 0; l < leafCount; l++) {
      const az = l * divRad + 0.25 + azOff;
      const h01 = hash01(l * 41 + s * 17);
      const leafLen = (raceme ? 0.68 + h01 * 0.28 : umbel ? 0.84 + h01 * 0.22 : spire ? 0.94 + h01 * 0.30 : berry ? 0.56 + h01 * 0.16 : 0.44 + h01 * 0.16) * matScale;
      const bx = spire ? Math.cos(az) * (0.04 + 0.05 * h01) : berry ? Math.cos(az) * (0.08 + 0.08 * h01) : 0;
      const bz = spire ? Math.sin(az) * (0.04 + 0.05 * h01) : berry ? Math.sin(az) * (0.08 + 0.08 * h01) : 0;
      const axis = solveCantileverAxis({
        length: leafLen,
        segs: leafSegs,
        launchElevationDeg: raceme ? 52 : umbel ? 58 : spire ? 30 : berry ? 48 : 44,
        azimuthRad: az,
        youngsModulus: Math.max(0.32, dna.mechanics.youngsModulus * 0.75),
        specificLoad: clamp(dna.mechanics.specificLoad * 1.15, 0.25, 0.9),
        taper: dna.mechanics.taper,
        lightDir,
        lightSeeking: dna.ecophene.lightSeeking * 0.25,
      });
      const halfWMax = clamp(dna.lamina.bladeWidthRatio * (raceme ? 0.72 : umbel ? 0.92 : spire ? 1.0 : berry ? 1.0 : 0.82), 0.055, 0.265);
      const start = b0.positions.length / 3;
      const by0 = berry ? 0.04 : 0;
      const yComp = spire || raceme ? 1 / yAspect : 1;
      const outerSenesc = l >= Math.floor(leafCount * 0.75);
      const innerJuv = l < Math.max(2, Math.floor(leafCount * 0.18));
      const cohort = outerSenesc ? 2 : innerJuv ? 1 : 0;
      const leafPartIdx = cohort * 10 + (l % 2);
      for (let i = 0; i <= leafSegs; i++) {
        const v = i / leafSegs;
        const o = i * 3;
        const cx = bx + axis.points[o];
        const cy = Math.max(0.005, by0 + axis.points[o + 1] * yComp);
        const cz = bz + axis.points[o + 2];
        const tx = axis.tangents[o];
        const tz = axis.tangents[o + 2];
        const hLen = Math.hypot(tx, tz) || 1;
        const rx = -tz / hLen;
        const rz = tx / hLen;
        const envW = v === 0 ? 0.14 : i === leafSegs ? 0.08 : Math.sin(Math.pow(v, 0.58) * Math.PI * 0.92);
        const hw = halfWMax * envW;
        const fold = hw * (0.16 + dna.lamina.dihedralV * 0.35) / yAspect;
        const iL = pushVertex(b0, cx - rx * hw, cy + fold, cz - rz * hw, tx * 0.25 - rx * 0.35, 0.92, tz * 0.25 - rz * 0.35, 0, v, 0, leafPartIdx);
        const iC = pushVertex(b0, cx, cy, cz, tx * 0.25, 0.97, tz * 0.25, 0.5, v, 0, leafPartIdx);
        const iR = pushVertex(b0, cx + rx * hw, cy + fold, cz + rz * hw, tx * 0.25 + rx * 0.35, 0.92, tz * 0.25 + rz * 0.35, 1, v, 0, leafPartIdx);
        setVertexSkin(b0, iL, bx, by0, bz, l % 8, v * 0.45, v * 0.65);
        setVertexSkin(b0, iC, bx, by0, bz, l % 8, v * 0.45, v * 0.15);
        setVertexSkin(b0, iR, bx, by0, bz, l % 8, v * 0.45, v * 0.65);
      }
      for (let i = 0; i < leafSegs; i++) {
        const r0 = start + i * 3;
        const r1 = r0 + 3;
        b0.indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
        b0.indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
      }
    }
  }

  const scapes = clampInt(raceme ? Math.max(dna.reproductive.scapeCount, 5) : umbel ? 4 : spire ? 2 : berry ? 4 : sorrel ? 2 : Math.max(dna.reproductive.scapeCount, 5), 1, 6);
  const segs = 7;
  const partMod = raceme || sorrel ? 3 : 2;
  for (let st = 0; st < scapes; st++) {
    const az = st * ((Math.PI * 2) / scapes) + 0.4 + azOff;
    const scapeLen = (sorrel ? (st === 0 ? 0.74 : 0.66) : spire ? (st === 0 ? 0.92 : 0.76) : st === 0 ? 1.0 : Math.max(0.7, 0.92 - st * 0.08)) * matScale * (1 - dna.ecophene.windShear * 0.14);
    const axis = solveCantileverAxis({
      length: scapeLen,
      segs,
      launchElevationDeg: spire ? (st === 0 ? 86 : 80) : raceme ? 76 : 74 - st * 4,
      azimuthRad: az,
      youngsModulus: spire ? Math.max(0.65, dna.mechanics.youngsModulus) : dna.mechanics.youngsModulus,
      specificLoad: spire ? 0.12 : 0.24,
      tipLoad: raceme ? 0.56 : 0.18,
      taper: dna.mechanics.taper,
      lightDir,
      lightSeeking: dna.ecophene.lightSeeking * 0.35,
    });
    const stStart = b0.positions.length / 3;
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const rx = -dirZ * 0.016;
    const rz = dirX * 0.016;
    const ox = st === 0 ? 0 : dirX * 0.045;
    const oz = st === 0 ? 0 : dirZ * 0.045;
    const scIdx = st % partMod;
    if (spire) {
      const sides = 5;
      const stride = sides + 1;
      for (let i = 0; i <= segs; i++) {
        const v = i / segs;
        const o = i * 3;
        const rad = 0.038 * (1 - 0.62 * v);
        const px = ox + axis.points[o];
        const py = axis.points[o + 1];
        const pz = oz + axis.points[o + 2];
        for (let k = 0; k <= sides; k++) {
          const th = (k / sides) * Math.PI * 2;
          const cx = Math.cos(th);
          const cz = Math.sin(th);
          const iv = pushVertex(b0, px + cx * rad, py, pz + cz * rad, cx, 0.1, cz, k / sides, v, 1, scIdx);
          setVertexSkin(b0, iv, 0, 0, 0, st, v, 0.1);
        }
      }
      for (let i = 0; i < segs; i++) {
        for (let k = 0; k < sides; k++) {
          const a = stStart + i * stride + k;
          const c = a + stride;
          b0.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }
    } else {
      for (let i = 0; i <= segs; i++) {
        const v = i / segs;
        const o = i * 3;
        const w = 1 - 0.58 * v;
        const px = ox + axis.points[o];
        const py = axis.points[o + 1];
        const pz = oz + axis.points[o + 2];
        const ia = pushVertex(b0, px - rx * w, py, pz - rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 0, v, 1, scIdx);
        const ib = pushVertex(b0, px + rx * w, py, pz + rz * w, dirX * 0.7, 0.7, dirZ * 0.7, 1, v, 1, scIdx);
        setVertexSkin(b0, ia, 0, 0, 0, st, v, v * 0.2);
        setVertexSkin(b0, ib, 0, 0, 0, st, v, v * 0.2);
      }
      for (let i = 0; i < segs; i++) {
        const a = stStart + i * 2;
        b0.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }

    const evalAxis = (v: number) => {
      const fIdx = clamp(v * segs, 0, segs);
      const i0 = Math.min(segs - 1, Math.floor(fIdx));
      const ft = fIdx - i0;
      const a = i0 * 3;
      const b = (i0 + 1) * 3;
      return {
        x: ox + mixScalar(axis.points[a], axis.points[b], ft),
        y: mixScalar(axis.points[a + 1], axis.points[b + 1], ft),
        z: oz + mixScalar(axis.points[a + 2], axis.points[b + 2], ft),
      };
    };

    if (spire) {
      const stemLeaves = st === 0 ? 7 : 4;
      for (let sl = 0; sl < stemLeaves; sl++) {
        const sp = evalAxis(0.08 + sl * 0.055);
        const lAz = az + sl * 2.399963 + 0.5;
        const ca = Math.cos(lAz);
        const sa = Math.sin(lAz);
        const rxL = -sa;
        const rzL = ca;
        const sScale = 1 - sl * 0.11;
        const slIdx = sl % 2;
        const ls = b0.positions.length / 3;
        for (let i = 0; i <= 3; i++) {
          const lv = i / 3;
          const d = lv * 0.50 * sScale;
          const ly = sp.y + (Math.sin(lv * Math.PI * 0.68) * 0.14 * sScale) / yAspect;
          const hw = 0.165 * sScale * (lv === 0 ? 0.15 : lv === 3 ? 0.08 : Math.sin(Math.pow(lv, 0.58) * Math.PI * 0.92));
          const iL = pushVertex(b0, sp.x + ca * d - rxL * hw, ly + (hw * 0.2) / yAspect, sp.z + sa * d - rzL * hw, ca * 0.25 - rxL * 0.3, 0.92, sa * 0.25 - rzL * 0.3, 0, lv, 0, slIdx);
          const iC = pushVertex(b0, sp.x + ca * d, ly, sp.z + sa * d, ca * 0.25, 0.97, sa * 0.25, 0.5, lv, 0, slIdx);
          const iR = pushVertex(b0, sp.x + ca * d + rxL * hw, ly + (hw * 0.2) / yAspect, sp.z + sa * d + rzL * hw, ca * 0.25 + rxL * 0.3, 0.92, sa * 0.25 + rzL * 0.3, 1, lv, 0, slIdx);
          setVertexSkin(b0, iL, sp.x, sp.y, sp.z, sl, 0.2 + lv * 0.3, 0.4);
          setVertexSkin(b0, iC, sp.x, sp.y, sp.z, sl, 0.2 + lv * 0.3, 0.15);
          setVertexSkin(b0, iR, sp.x, sp.y, sp.z, sl, 0.2 + lv * 0.3, 0.4);
        }
        for (let i = 0; i < 3; i++) {
          const r0 = ls + i * 3;
          const r1 = r0 + 3;
          b0.indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1, r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
        }
      }

      const bells = clampInt(dna.reproductive.flowersPerScape * (st === 0 ? [0.62, 0.85, 1.12, 1.52][qIdx] : [0.34, 0.45, 0.56, 0.82][qIdx]), 5, 26);
      for (let bl = 0; bl < bells; bl++) {
        const t = bl / Math.max(1, bells - 1);
        const vt = 0.28 + t * 0.52;
        const sp = evalAxis(vt);
        const bellYaw = az + Math.sin(bl * 2.15 + st) * 0.88 + ((bl % 3) - 1) * 0.24;
        const cx = sp.x + Math.cos(bellYaw) * 0.056;
        const cz = sp.z + Math.sin(bellYaw) * 0.056;
        const openFrac = clamp(1.12 - (t - dna.reproductive.acropetalOpen) * 2.4, 0.42, 1.0);
        const sizeScale = (1 - 0.34 * t) * (0.64 + 0.36 * openFrac);
        if (qIdx >= 1) {
          const bca = Math.cos(bellYaw);
          const bsa = Math.sin(bellYaw);
          const brx = -bsa * 0.024 * sizeScale;
          const brz = bca * 0.024 * sizeScale;
          const b0i = pushVertex(b0, sp.x - brx * 0.4, sp.y + 0.01 / yAspect, sp.z - brz * 0.4, bca * 0.4, 0.9, bsa * 0.4, 0.3, 0, 0, 0);
          const b1i = pushVertex(b0, sp.x + brx * 0.4, sp.y + 0.01 / yAspect, sp.z + brz * 0.4, bca * 0.4, 0.9, bsa * 0.4, 0.7, 0, 0, 0);
          const b2i = pushVertex(b0, sp.x + bca * 0.085 * sizeScale, sp.y - 0.015 / yAspect, sp.z + bsa * 0.085 * sizeScale, bca * 0.5, 0.8, bsa * 0.5, 0.5, 1, 0, 0);
          setVertexSkin(b0, b0i, sp.x, sp.y, sp.z, st, vt, 0.15);
          setVertexSkin(b0, b1i, sp.x, sp.y, sp.z, st, vt, 0.15);
          setVertexSkin(b0, b2i, sp.x, sp.y, sp.z, st, vt, 0.4);
          b0.indices.push(b0i, b1i, b2i);
        }
        addCalyxStar(b0, cx, sp.y + 0.014 / yAspect, cz, 0.054 * sizeScale, 1, scIdx, st, vt);
        const blStart = b0.positions.length / 3;
        addTubularBell(b0, cx, sp.y, cz, Math.cos(bellYaw), Math.sin(bellYaw), 0.072 * sizeScale, 0.108 * dna.reproductive.bellAspect * sizeScale, 3, scIdx, 1.35, true, openFrac, t < 0.26 ? 12 : 8, t >= 0.26);
        const blEnd = b0.positions.length / 3;
        for (let vi = blStart; vi < blEnd; vi++) {
          const uvY = b0.uvs[vi * 2 + 1];
          setVertexSkin(b0, vi, cx, sp.y, cz, st, vt, uvY * 0.35, 0.5 + uvY * 0.5);
        }
      }
      const buds = st === 0 ? 12 : 6;
      for (let bd = 0; bd < buds; bd++) {
        const budT = bd / Math.max(1, buds - 1);
        const vt = 0.80 + budT * 0.18;
        const sp = evalAxis(vt);
        const budYaw = az + Math.sin(bd * 2.15 + st) * 0.72;
        const budR = 0.068 * (1 - 0.42 * budT);
        const lat = 0.048 * (1 - 0.55 * budT);
        const cx = sp.x + Math.cos(budYaw) * lat;
        const cz = sp.z + Math.sin(budYaw) * lat;
        addEllipsoidOrb(b0, cx, sp.y, cz, budR, (budR * 1.85) / yAspect, budR, 1, scIdx, 2, 4, st, vt);
      }
    } else if (raceme) {
      const bells = clampInt(dna.reproductive.flowersPerScape, 5, 7);
      for (let bl = 0; bl < bells; bl++) {
        const t = bl / Math.max(1, bells - 1);
        const vt = 0.46 + t * 0.52;
        const sp = evalAxis(vt);
        const sideA = az + (bl % 2 === 0 ? 0.52 : -0.52);
        const openFrac = clamp(1.15 - (t - dna.reproductive.acropetalOpen) * 3.8, 0.25, 1.0);
        const bx = sp.x + Math.cos(sideA) * 0.048;
        const bz = sp.z + Math.sin(sideA) * 0.048;
        const by = sp.y - 0.012 / yAspect;
        const blStart = b0.positions.length / 3;
        addTubularBell(b0, bx, by, bz, Math.cos(sideA), Math.sin(sideA), 0.048 * (1 - 0.18 * t) * (0.65 + 0.35 * openFrac), 0.066 * dna.reproductive.bellAspect * (1 - 0.16 * t), 3, scIdx, 0.56, false, openFrac, t < 0.35 ? 10 : 8, t >= 0.35);
        const blEnd = b0.positions.length / 3;
        for (let vi = blStart; vi < blEnd; vi++) {
          const uvY = b0.uvs[vi * 2 + 1];
          setVertexSkin(b0, vi, bx, by, bz, st, vt, uvY * 0.4, 0.5 + uvY * 0.5);
        }
      }
    } else if (umbel) {
      const top = evalAxis(1.0);
      const florets = 18;
      for (let fl = 0; fl < florets; fl++) {
        const isTop = fl === 0;
        const ringAz = fl * 2.399963 + st * 1.1;
        const tilt = isTop ? 0.08 : 0.36 + (fl % 3) * 0.28;
        const pedR = isTop ? 0.015 : 0.072 + (fl % 2) * 0.038;
        const nx = Math.cos(ringAz) * Math.sin(tilt);
        const nz = Math.sin(ringAz) * Math.sin(tilt);
        const ny = Math.cos(tilt);
        const fx = top.x + Math.cos(ringAz) * pedR;
        const fz = top.z + Math.sin(ringAz) * pedR;
        const fy = top.y + (ny * 0.095) / yAspect;
        const pxP = -Math.sin(ringAz) * 0.005;
        const pzP = Math.cos(ringAz) * 0.005;
        const pV = b0.positions.length / 3;
        addQuad(b0, [top.x - pxP, top.y, top.z - pzP], [top.x + pxP, top.y, top.z + pzP], [fx - pxP, fy, fz - pzP], [fx + pxP, fy, fz + pzP], [nx, ny, nz], 1, scIdx);
        for (let vi = 0; vi < 4; vi++) setVertexSkin(b0, pV + vi, 0, 0, 0, st, vi >= 2 ? 0.94 : 0.85, 0.2);
        const flStart = b0.positions.length / 3;
        addCuppedBlossom(b0, fx, fy, fz, nx, ny, nz, 0.062, ringAz, 2, scIdx, 6);
        const flEnd = b0.positions.length / 3;
        for (let vi = flStart; vi < flEnd; vi++) {
          const uvY = b0.uvs[vi * 2 + 1];
          setVertexSkin(b0, vi, 0, 0, 0, st, 0.96, uvY > 0.2 ? 0.9 : 0.25);
        }
      }
    } else if (berry) {
      const top = evalAxis(1.0);
      addCalyxStar(b0, top.x, top.y - 0.01 / yAspect, top.z, 0.11, 1, scIdx, st, 0.88);
      addEllipsoidOrb(b0, top.x, top.y + 0.095 / yAspect, top.z, 0.048, 0.048 / yAspect, 0.048, 4, scIdx, 3, 6, st, 0.95);
      for (let d = 0; d < 8; d++) {
        const da = (d / 8) * Math.PI * 2 + st * 0.6;
        const rowY = (d < 4 ? 0.032 : 0.072) / yAspect;
        const ringR = d < 4 ? 0.056 : 0.042;
        addEllipsoidOrb(b0, top.x + Math.cos(da) * ringR, top.y + rowY, top.z + Math.sin(da) * ringR, 0.042, 0.042 / yAspect, 0.042, 4, scIdx, 3, 6, st, 0.95);
      }
    } else {
      if (anemone) {
        const mid = evalAxis(0.56);
        for (let br = 0; br < 3; br++) {
          const ba = az + br * ((Math.PI * 2) / 3);
          const bca = Math.cos(ba);
          const bsa = Math.sin(ba);
          const brx = -bsa;
          const brz = bca;
          const bs = b0.positions.length / 3;
          for (let lv = 0; lv <= 4; lv++) {
            const u = lv / 4;
            const d = u * 0.3 * matScale;
            const by = mid.y + Math.sin(u * Math.PI * 0.68) * 0.04 - 0.06 * u * u;
            const hw = 0.145 * (lv === 0 ? 0.14 : lv === 4 ? 0.08 : Math.sin(Math.pow(u, 0.58) * Math.PI * 0.92));
            const iL = pushVertex(b0, mid.x + bca * d - brx * hw, by + hw * 0.2, mid.z + bsa * d - brz * hw, bca * 0.2 - brx * 0.3, 0.94, bsa * 0.2 - brz * 0.3, 0, u, 0, st % 2);
            const iC = pushVertex(b0, mid.x + bca * d, by, mid.z + bsa * d, bca * 0.2, 0.98, bsa * 0.2, 0.5, u, 0, st % 2);
            const iR = pushVertex(b0, mid.x + bca * d + brx * hw, by + hw * 0.2, mid.z + bsa * d + brz * hw, bca * 0.2 + brx * 0.3, 0.94, bsa * 0.2 + brz * 0.3, 1, u, 0, st % 2);
            setVertexSkin(b0, iL, mid.x, mid.y, mid.z, st, 0.5 + u * 0.2, u * 0.6);
            setVertexSkin(b0, iC, mid.x, mid.y, mid.z, st, 0.5 + u * 0.2, u * 0.15);
            setVertexSkin(b0, iR, mid.x, mid.y, mid.z, st, 0.5 + u * 0.2, u * 0.6);
          }
          for (let lv = 0; lv < 4; lv++) {
            const r0 = bs + lv * 3;
            const r1 = r0 + 3;
            b0.indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1, r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
          }
        }
      }
      const sp = evalAxis(1.0);
      const rad = (anemone ? 0.165 : sorrel ? 0.098 : 0.142) * clamp(0.75 + (1 / Math.max(0.5, dna.reproductive.bellAspect)) * 0.22, 0.75, 1.3);
      const flStart = b0.positions.length / 3;
      const tiltSide = 0.45 + (st % 2) * 0.18;
      addCuppedBlossom(b0, sp.x, sp.y + 0.012, sp.z, dirX * tiltSide, 0.88, dirZ * tiltSide, rad, az * 1.2, 2, scIdx, anemone ? 6 : 5);
      const flEnd = b0.positions.length / 3;
      for (let vi = flStart; vi < flEnd; vi++) {
        const uvY = b0.uvs[vi * 2 + 1];
        setVertexSkin(b0, vi, 0, 0, 0, st, 0.96, uvY > 0.2 ? 0.95 : 0.25);
      }
    }
  }

  // Matched low-poly tier1 forb LOD
  if (sorrel) {
    for (let l = 0; l < 6; l++) {
      const az = l * 2.399963 + azOff;
      const r = (0.10 + (l % 3) * 0.14) * matScale;
      const tipY = 0.22 * matScale;
      addSorrelCluster(b1, Math.cos(az) * r, tipY, Math.sin(az) * r, Math.cos(az) * 0.06, 0, Math.sin(az) * 0.06, az, 0.14 * matScale, 0, 0, 0, l, 0.84, l * 19 + s);
    }
  } else {
    for (let l = 0; l < 4; l++) {
      const az = (l / 4) * Math.PI * 2 + azOff;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      const rx = -sa * (raceme ? 0.14 : umbel ? 0.28 : 0.24);
      const rz = ca * (raceme ? 0.14 : umbel ? 0.28 : 0.24);
      const i0 = pushVertex(b1, -rx * 0.4, 0, -rz * 0.4, ca * 0.2, 0.98, sa * 0.2, 0.2, 0, 0, 0);
      const i1 = pushVertex(b1, rx * 0.4, 0, rz * 0.4, ca * 0.2, 0.98, sa * 0.2, 0.8, 0, 0, 0);
      const i2 = pushVertex(b1, ca * 0.8 - rx * 0.55, 0.18, sa * 0.8 - rz * 0.55, ca * 0.35, 0.94, sa * 0.35, 0, 1, 0, 0);
      const i3 = pushVertex(b1, ca * 0.8 + rx * 0.55, 0.18, sa * 0.8 + rz * 0.55, ca * 0.35, 0.94, sa * 0.35, 1, 1, 0, 0);
      setVertexSkin(b1, i0, 0, 0, 0, l, 0, 0);
      setVertexSkin(b1, i1, 0, 0, 0, l, 0, 0);
      setVertexSkin(b1, i2, 0, 0, 0, l, 0.45, 0.6);
      setVertexSkin(b1, i3, 0, 0, 0, l, 0.45, 0.6);
      b1.indices.push(i0, i1, i2, i1, i3, i2);
    }
  }
  for (let st = 0; st < 2; st++) {
    const az = st * Math.PI * 0.9 + 0.4 + azOff;
    const dx = Math.cos(az);
    const dz = Math.sin(az);
    const rx = -dz * 0.025;
    const rz = dx * 0.025;
    const maxH = (cup ? 0.78 : spire ? 1.0 : 0.9) * matScale;
    const s0 = pushVertex(b1, -rx, 0, -rz, dx * 0.7, 0.7, dz * 0.7, 0, 0, 1, st % 2);
    const s1 = pushVertex(b1, rx, 0, rz, dx * 0.7, 0.7, dz * 0.7, 1, 0, 1, st % 2);
    const s2 = pushVertex(b1, dx * 0.2 - rx * 0.5, maxH, dz * 0.2 - rz * 0.5, dx * 0.7, 0.7, dz * 0.7, 0, 1, 1, st % 2);
    const s3 = pushVertex(b1, dx * 0.2 + rx * 0.5, maxH, dz * 0.2 + rz * 0.5, dx * 0.7, 0.7, dz * 0.7, 1, 1, 1, st % 2);
    setVertexSkin(b1, s0, 0, 0, 0, st, 0, 0);
    setVertexSkin(b1, s1, 0, 0, 0, st, 0, 0);
    setVertexSkin(b1, s2, 0, 0, 0, st, 0.95, 0.3);
    setVertexSkin(b1, s3, 0, 0, 0, st, 0.95, 0.3);
    b1.indices.push(s0, s1, s2, s1, s3, s2);
    const fk = berry ? 4 : cup ? 2 : 3;
    const fy = maxH * (cup || berry ? 0.95 : 0.76);
    const fx = dx * 0.18;
    const fz = dz * 0.18;
    const r = umbel ? 0.16 : cup ? 0.12 : 0.09;
    const f0 = pushVertex(b1, fx - r, fy, fz, 0, 0.95, 0.3, 0, 0.5, fk, st % 2);
    const f1 = pushVertex(b1, fx + r, fy, fz, 0, 0.95, 0.3, 1, 0.5, fk, st % 2);
    const f2 = pushVertex(b1, fx, fy + r * 0.6, fz + r, 0, 0.85, 0.5, 0.5, 1, fk, st % 2);
    const f3 = pushVertex(b1, fx, fy - r * 0.4, fz - r, 0, 0.85, -0.5, 0.5, 0, fk, st % 2);
    setVertexSkin(b1, f0, 0, 0, 0, st, 0.88, 0.8);
    setVertexSkin(b1, f1, 0, 0, 0, st, 0.88, 0.8);
    setVertexSkin(b1, f2, 0, 0, 0, st, 0.92, 0.9);
    setVertexSkin(b1, f3, 0, 0, 0, st, 0.84, 0.7);
    b1.indices.push(f0, f1, f2, f0, f3, f1);
  }

  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}

function buildCushionPair(dna: FloraDna, lightDir: readonly [number, number], quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const qIdx = qualityIndex(quality);
  const yAspect = dnaAspect(dna);
  const s = dna.seed;
  const azOff = jitter(s, 1) * 0.85;
  const shear = dna.ecophene.windShear;
  const matScale = clamp(0.68 + dna.ecophene.maturity * 0.32, 0.6, 1.25);
  const hasFlowers = dna.reproductive.scapeCount > 0;
  const loose = dna.lamina.bladeWidthRatio >= 0.28 || shear < 0.35;
  const bilberry = !hasFlowers && (dna.id === "bilberry" || (dna.lamina.bladeWidthRatio >= 0.28 && dna.reproductive.inflorescence === "none"));
  const cistus = hasFlowers;
  const form = cistus ? 2 : bilberry ? 1 : 0;
  const b0 = createBuilder(yAspect, 1, "cushion", form, 0, quality);
  const b1 = createBuilder(yAspect, 1, "cushion", form, 1, quality);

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
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, p1[1] - p0[1], dz) || 1;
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
    const i0 = pushVertex(b0, p0[0] - rx * r0, p0[1], p0[2] - rz * r0, tx * 0.35 - rx * 0.5, 0.78, tz * 0.35 - rz * 0.5, 0.12, 0.1, 0, pIdx);
    const i1 = pushVertex(b0, p0[0] + rx * r0, p0[1], p0[2] + rz * r0, tx * 0.35 + rx * 0.5, 0.78, tz * 0.35 + rz * 0.5, 0.38, 0.1, 0, pIdx);
    const i2 = pushVertex(b0, p1[0] - rx * r1, p1[1], p1[2] - rz * r1, tx * 0.45 - rx * 0.45, 0.76, tz * 0.45 - rz * 0.45, 0.14, 0.85, 0, pIdx);
    const i3 = pushVertex(b0, p1[0] + rx * r1, p1[1], p1[2] + rz * r1, tx * 0.45 + rx * 0.45, 0.76, tz * 0.45 + rz * 0.45, 0.36, 0.85, 0, pIdx);
    setVertexSkin(b0, i0, rootX, 0, rootZ, ch, s0, 0);
    setVertexSkin(b0, i1, rootX, 0, rootZ, ch, s0, 0);
    setVertexSkin(b0, i2, rootX, 0, rootZ, ch, s1, 0.12);
    setVertexSkin(b0, i3, rootX, 0, rootZ, ch, s1, 0.12);
    b0.indices.push(i0, i1, i2, i1, i3, i2);
  };

  const stems = clampInt((bilberry ? [12, 15, 20, 26][qIdx] : loose ? [12, 15, 18, 24][qIdx] : [10, 12, 14, 18][qIdx]), 6, 26);
  const twigAnchors: { x: number; y: number; z: number; az: number }[] = [];
  for (let st = 0; st < stems; st++) {
    const h01 = hash01(st * 37 + s * 11);
    const h02 = hash01(st * 73 + s * 19);
    const az = st * 2.399963 + 0.35 + azOff * 0.5 + (h01 - 0.5) * 0.28;
    const ca = Math.cos(az);
    const sa = Math.sin(az);
    const px = -sa;
    const pz = ca;
    const reach = (bilberry ? 0.42 + (st % 3) * 0.08 : loose ? 0.36 + (st % 3) * 0.06 : 0.32 + (st % 3) * 0.07) * matScale;
    const topY = (bilberry ? 0.46 + (st % 3) * 0.08 : loose ? 0.40 + (st % 3) * 0.07 : 0.24 + (st % 3) * 0.08) * matScale;
    const hw = bilberry ? 0.015 : 0.018;
    const sx = ca * 0.02;
    const sz = sa * 0.02;
    const ch = st % 4;
    const zig = bilberry ? (st % 2 === 0 ? 1 : -1) * 0.05 : 0;
    const mx = ca * reach * 0.54 + px * zig;
    const mz = sa * reach * 0.54 + pz * zig;
    const my = topY * 0.58;
    const txTop = ca * reach;
    const tzTop = sa * reach;
    const deadBasal = !bilberry && st % 4 === 3;
    const stemPIdx = deadBasal ? 20 + (st % 8) + 0.5 : (st % 8) + 0.5;
    pushWoodSegment([sx, -0.02, sz], [mx, my, mz], hw, hw * 0.72, stemPIdx, sx, sz, ch, 0.0, 0.28);
    pushWoodSegment([mx, my, mz], [txTop, topY, tzTop], hw * 0.72, hw * 0.34, stemPIdx, sx, sz, ch, 0.28, 0.55);
    twigAnchors.push({ x: mx, y: my, z: mz, az });
    twigAnchors.push({ x: txTop, y: topY, z: tzTop, az });
    const forks = qIdx >= 1 ? 2 : 1;
    for (let fk = 0; fk < forks; fk++) {
      const side = fk === 0 ? (st % 2 === 0 ? -1 : 1) : st % 2 === 0 ? 1 : -1;
      const bAz = az + side * (0.42 + 0.2 * h02);
      const bca = Math.cos(bAz);
      const bsa = Math.sin(bAz);
      const tLen = (0.14 + 0.05 * h01) * matScale;
      const fxEnd = mx + bca * tLen;
      const fzEnd = mz + bsa * tLen;
      const ty = my + 0.14 * matScale;
      const forkDead = !bilberry && ((st + fk) % 5 === 4);
      const forkPIdx = forkDead ? 20 + (st % 8) + 0.5 : (st % 8) + 0.5;
      pushWoodSegment([mx, my, mz], [fxEnd, ty, fzEnd], 0.010, 0.0045, forkPIdx, sx, sz, ch, 0.28, 0.62);
      if (!forkDead) twigAnchors.push({ x: fxEnd, y: ty, z: fzEnd, az: bAz });
    }
  }

  const moundCount = clampInt(Math.max(dna.phyllotaxis.clumpMounds, 4), 1, 5);
  const mounds: [number, number, number][] = [];
  for (let m = 0; m < moundCount; m++) {
    if (m === 0) {
      mounds.push([jitter(s, 2) * 0.06, jitter(s, 3) * 0.06, 1.0]);
    } else {
      const ma = (m - 1) * 2.1 + azOff * 0.5;
      const mr = (loose ? 0.28 : 0.22) * (0.8 + 0.2 * hash01(m + s));
      mounds.push([Math.cos(ma) * mr, Math.sin(ma) * mr, 0.88 - m * 0.03]);
    }
  }

  const divRad = (dna.phyllotaxis.divergenceDeg * Math.PI) / 180;
  const hScale = clamp(1.06 - shear * 0.35, 0.65, 1.15) * matScale;
  const rScale = clamp(0.95 + shear * 0.18, 0.75, 1.2) * matScale;
  const lightBiasX = (lightDir[0] ?? 0) * dna.ecophene.lightSeeking * 0.14;
  const lightBiasZ = (lightDir[1] ?? 0) * dna.ecophene.lightSeeking * 0.14;

  if (bilberry) {
    const leafPairs = clampInt(dna.phyllotaxis.organCount * [0.7, 0.9, 1.15, 1.5][qIdx] * matScale, 24, 68);
    for (let k = 0; k < leafPairs; k++) {
      const mound = mounds[k % mounds.length];
      const stemIdx = k % stems;
      const h01 = hash01(k * 43 + s * 19);
      const az = stemIdx * divRad + 0.35 + azOff * 0.5 + (k % 2 === 0 ? 0.38 : -0.38);
      const tAlong = 0.20 + 0.74 * ((Math.floor(k / stems) + h01 * 0.45) / Math.max(2, leafPairs / stems));
      const reach = (0.14 + 0.54 * tAlong) * mound[2] * rScale;
      const bx = mound[0] * 0.45 + Math.cos(az) * reach * 0.65;
      const bz = mound[1] * 0.45 + Math.sin(az) * reach * 0.65;
      const by = (0.12 + tAlong * 0.66 * mound[2]) * hScale;
      const leafAz = az + (k % 2 === 0 ? 0.62 : -0.62);
      const dx = Math.cos(leafAz);
      const dz = Math.sin(leafAz);
      const rx = -dz;
      const rz = dx;
      const len = 0.22 * (0.82 + 0.34 * h01);
      const hw = 0.105 * (0.85 + 0.28 * h01);
      const occ = tAlong < 0.4 ? 0.375 : tAlong < 0.7 ? 0.625 : 0.875;
      const cohort = tAlong < 0.30 && k % 3 === 0 ? 2 : tAlong > 0.86 && k % 4 === 0 ? 1 : 0;
      const leafSlot = cohort * 10 + 2 + (k % 2);
      const ch = k % 8;
      const mX = bx + dx * len * 0.52 + lightBiasX * 0.5;
      const mZ = bz + dz * len * 0.52 + lightBiasZ * 0.5;
      const mY = by + 0.055;
      const tX = bx + dx * len + lightBiasX;
      const tZ = bz + dz * len + lightBiasZ;
      const tY = by + 0.025;
      const i0 = pushVertex(b0, bx - rx * hw * 0.28, by, bz - rz * hw * 0.28, dx * 0.2, 0.98, dz * 0.2, 0.36, 0.0, 1, leafSlot + occ * 0.96);
      const i1 = pushVertex(b0, bx + rx * hw * 0.28, by, bz + rz * hw * 0.28, dx * 0.2, 0.98, dz * 0.2, 0.64, 0.0, 1, leafSlot + occ * 0.96);
      const i2 = pushVertex(b0, mX - rx * hw, mY + 0.014, mZ - rz * hw, dx * 0.25 - rx * 0.3, 0.92, dz * 0.25 - rz * 0.3, 0.0, 0.52, 1, leafSlot + occ * 0.96);
      const i3 = pushVertex(b0, mX, mY, mZ, dx * 0.2, 0.98, dz * 0.2, 0.5, 0.52, 1, leafSlot + occ * 0.96);
      const i4 = pushVertex(b0, mX + rx * hw, mY + 0.014, mZ + rz * hw, dx * 0.25 + rx * 0.3, 0.92, dz * 0.25 + rz * 0.3, 1.0, 0.52, 1, leafSlot + occ * 0.96);
      const i5 = pushVertex(b0, tX, tY, tZ, dx * 0.4, 0.9, dz * 0.4, 0.5, 1.0, 1, leafSlot + Math.min(0.98, occ + 0.04));
      setVertexSkin(b0, i0, bx, by * 0.3, bz, ch, tAlong * 0.4, 0.1);
      setVertexSkin(b0, i1, bx, by * 0.3, bz, ch, tAlong * 0.4, 0.1);
      setVertexSkin(b0, i2, bx, by * 0.3, bz, ch, tAlong * 0.7, 0.65);
      setVertexSkin(b0, i3, bx, by * 0.3, bz, ch, tAlong * 0.7, 0.2);
      setVertexSkin(b0, i4, bx, by * 0.3, bz, ch, tAlong * 0.7, 0.65);
      setVertexSkin(b0, i5, bx, by * 0.3, bz, ch, Math.min(1, tAlong * 0.85), 0.95);
      b0.indices.push(i0, i1, i3, i0, i3, i2, i1, i4, i3, i2, i3, i5, i3, i4, i5);
    }
    const berries = clampInt([8, 12, 16, 22][qIdx] * matScale, 6, 24);
    for (let br = 0; br < berries; br++) {
      const ang = br * divRad + 0.55 + azOff;
      const h01 = hash01(br * 67 + s * 29);
      const dist = (0.22 + 0.38 * ((br % 4) / 3)) * rScale;
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;
      const by = (0.22 + h01 * 0.34) * hScale;
      const rad = 0.026 + h01 * 0.006;
      const px = -Math.sin(ang) * 0.005;
      const pz = Math.cos(ang) * 0.005;
      const p0 = pushVertex(b0, bx * 0.84 - px, by + 0.032 / yAspect, bz * 0.84 - pz, Math.cos(ang), 0.3, Math.sin(ang), 0.46, 0.35, 0, 0.88);
      const p1 = pushVertex(b0, bx * 0.84 + px, by + 0.032 / yAspect, bz * 0.84 + pz, Math.cos(ang), 0.3, Math.sin(ang), 0.54, 0.35, 0, 0.88);
      const p2 = pushVertex(b0, bx - px * 0.6, by, bz - pz * 0.6, Math.cos(ang), 0.2, Math.sin(ang), 0.46, 0.42, 0, 0.92);
      const p3 = pushVertex(b0, bx + px * 0.6, by, bz + pz * 0.6, Math.cos(ang), 0.2, Math.sin(ang), 0.54, 0.42, 0, 0.92);
      for (const vi of [p0, p1, p2, p3]) setVertexSkin(b0, vi, bx * 0.7, by * 0.3, bz * 0.7, br % 8, 0.6, 0.2);
      b0.indices.push(p0, p1, p2, p1, p3, p2);
      addEllipsoidOrb(b0, bx, by, bz, rad, (rad * 0.96) / yAspect, rad, 3, 0.82, 4, 7, br % 8, 0.58);
    }
  } else {
    const cards = clampInt(dna.phyllotaxis.organCount * (cistus ? 2.18 : 1.64) * [0.62, 0.82, 1.0, 1.32][qIdx] * matScale, 32, 124);
    for (let k = 0; k < cards; k++) {
      const mound = mounds[k % mounds.length];
      const localIdx = Math.floor(k / mounds.length);
      const angle = localIdx * divRad + (k % mounds.length) * 1.45 + azOff;
      const radF = Math.sqrt((localIdx + 0.12) / Math.ceil(cards / mounds.length));
      const h01 = hash01(k * 43 + s * 17);
      const r = (0.015 + (cistus ? 0.56 : 0.54) * radF) * mound[2] * rScale;
      const baseX = mound[0] + Math.cos(angle) * r;
      const baseZ = mound[1] + Math.sin(angle) * r;
      const baseY = (cistus ? -0.01 : -0.025) + Math.max(0, (1 - radF * radF * 0.78) * (cistus ? 0.3 : 0.28) * mound[2] * hScale);
      const shootH = ((cistus ? 0.44 : 0.62) + (1 - radF * 0.52) * 0.28) * (0.85 + 0.15 * mound[2]) * (0.92 + 0.16 * h01) * hScale;
      const lean = (0.05 + (cistus ? 0.32 : 0.36) * Math.pow(radF, 1.72)) * (k % 2 === 0 ? 1 : 0.86) * rScale;
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const yaw = radF < 0.3 ? angle + k * 1.37 : angle + (k % 2 === 0 ? 0.45 : -0.45);
      const cardW = clamp(dna.lamina.bladeWidthRatio * 0.7 + 0.08, 0.2, 0.32) * (0.86 + 0.26 * h01);
      const tx = -Math.sin(yaw) * cardW;
      const tz = Math.cos(yaw) * cardW;

      const exMid = baseX + dirX * lean * 0.46 + lightBiasX * 0.5;
      const ezMid = baseZ + dirZ * lean * 0.46 + lightBiasZ * 0.5;
      const eyMid = baseY + shootH * (cistus ? 0.52 : 0.6);
      const exTop = baseX + dirX * lean + lightBiasX;
      const ezTop = baseZ + dirZ * lean + lightBiasZ;
      const eyTop = baseY + shootH * 0.96;

      const sprigSlot = k % 3;
      const cohort = radF > 0.76 && k % 5 === 0 ? 2 : radF < 0.32 && k % 4 === 0 ? 1 : 0;
      const occBase = cohort * 10 + sprigSlot + (radF > 0.6 ? 0.5 : 0.375);
      const occMid = cohort * 10 + sprigSlot + 0.625;
      const occTip = cohort * 10 + sprigSlot + 0.875;

      const ridgeOffset = (0.03 + dna.lamina.dihedralV * 0.06) * (cistus ? 0.82 : 1.0);
      const baseWidthMul = cistus ? 0.42 : 0.68;
      const ch = k % 8;
      const r0L = pushVertex(b0, baseX - tx * baseWidthMul, baseY, baseZ - tz * baseWidthMul, dirX * 0.38, 0.92, dirZ * 0.38, 0.06, 0.0, 1, occBase);
      const r0C = pushVertex(b0, baseX + dirX * ridgeOffset * 0.4, baseY + 0.016, baseZ + dirZ * ridgeOffset * 0.4, dirX * 0.38, 0.92, dirZ * 0.38, 0.5, 0.0, 1, occBase);
      const r0R = pushVertex(b0, baseX + tx * baseWidthMul, baseY, baseZ + tz * baseWidthMul, dirX * 0.38, 0.92, dirZ * 0.38, 0.94, 0.0, 1, occBase);
      const r1L = pushVertex(b0, exMid - tx * 0.92, eyMid - 0.018, ezMid - tz * 0.92, dirX * 0.52, 0.85, dirZ * 0.52, 0.04, 0.52, 1, occMid);
      const r1C = pushVertex(b0, exMid + dirX * ridgeOffset, eyMid + 0.024, ezMid + dirZ * ridgeOffset, dirX * 0.52, 0.85, dirZ * 0.52, 0.5, 0.52, 1, occMid);
      const r1R = pushVertex(b0, exMid + tx * 0.92, eyMid - 0.018, ezMid + tz * 0.92, dirX * 0.52, 0.85, dirZ * 0.52, 0.96, 0.52, 1, occMid);
      const r2L = pushVertex(b0, exTop - tx * 0.72, eyTop - 0.022, ezTop - tz * 0.72, dirX * 0.64, 0.77, dirZ * 0.64, 0.14, 0.98, 1, occTip);
      const r2C = pushVertex(b0, exTop + dirX * ridgeOffset * 0.6, eyTop + 0.018, ezTop + dirZ * ridgeOffset * 0.6, dirX * 0.64, 0.77, dirZ * 0.64, 0.5, 0.98, 1, occTip);
      const r2R = pushVertex(b0, exTop + tx * 0.72, eyTop - 0.022, ezTop + tz * 0.72, dirX * 0.64, 0.77, dirZ * 0.64, 0.86, 0.98, 1, occTip);

      setVertexSkin(b0, r0L, baseX, baseY, baseZ, ch, 0.0, 0.0);
      setVertexSkin(b0, r0C, baseX, baseY, baseZ, ch, 0.0, 0.0);
      setVertexSkin(b0, r0R, baseX, baseY, baseZ, ch, 0.0, 0.0);
      setVertexSkin(b0, r1L, baseX, baseY, baseZ, ch, 0.52, 0.65);
      setVertexSkin(b0, r1C, baseX, baseY, baseZ, ch, 0.52, 0.0);
      setVertexSkin(b0, r1R, baseX, baseY, baseZ, ch, 0.52, 0.65);
      setVertexSkin(b0, r2L, baseX, baseY, baseZ, ch, 1.0, 1.0);
      setVertexSkin(b0, r2C, baseX, baseY, baseZ, ch, 1.0, 0.3);
      setVertexSkin(b0, r2R, baseX, baseY, baseZ, ch, 1.0, 1.0);

      b0.indices.push(r0L, r0C, r1L, r0C, r1C, r1L, r0C, r0R, r1C, r0R, r1R, r1C);
      b0.indices.push(r1L, r1C, r2L, r1C, r2C, r2L, r1C, r1R, r2C, r1R, r2R, r2C);
    }

    if (cistus) {
      const flowers = clampInt(dna.reproductive.scapeCount > 0 ? Math.max(dna.reproductive.scapeCount, 14) : 0, 0, 18);
      for (let fl = 0; fl < flowers; fl++) {
        const mound = mounds[fl % mounds.length];
        const ang = fl * 2.399963 + 0.45 + azOff;
        const radF = 0.18 + 0.7 * ((fl + 0.5) / Math.max(1, flowers));
        const fx = mound[0] + Math.cos(ang) * radF * 0.62 * mound[2] * rScale;
        const fz = mound[1] + Math.sin(ang) * radF * 0.62 * mound[2] * rScale;
        const fy = Math.max(0.32, (0.76 + (1 - radF * 0.5) * 0.24) * mound[2] * hScale);
        const tiltOut = 0.22 + 0.42 * radF;
        const flStart = b0.positions.length / 3;
        addCuppedBlossom(b0, fx, fy, fz, Math.cos(ang) * tiltOut, 1 - tiltOut * 0.25, Math.sin(ang) * tiltOut, 0.148, ang * 1.3, 2, 0.78 + 0.22 * (1 - radF), 5);
        const flEnd = b0.positions.length / 3;
        for (let vi = flStart; vi < flEnd; vi++) {
          const uvY = b0.uvs[vi * 2 + 1];
          setVertexSkin(b0, vi, fx, fy * 0.35, fz, fl % 8, 0.8, uvY > 0.2 ? 0.9 : 0.2);
        }
      }
    } else {
      const urnCount = [12, 24, 38, 56][qIdx];
      for (let u = 0; u < urnCount; u++) {
        const h01 = hash01(u * 59 + s * 17);
        const anchor = twigAnchors.length > 0 ? twigAnchors[(u * 3) % twigAnchors.length] : null;
        const ang = anchor ? anchor.az + (h01 - 0.5) * 1.2 : u * 2.399963 + azOff;
        const ux = (anchor ? anchor.x : Math.cos(ang) * 0.32) + Math.cos(ang) * (0.04 + 0.08 * h01);
        const uz = (anchor ? anchor.z : Math.sin(ang) * 0.32) + Math.sin(ang) * (0.04 + 0.08 * h01);
        const uy = Math.max(0.28, (anchor ? anchor.y : 0.45) + 0.10 + 0.16 * h01);
        const blStart = b0.positions.length / 3;
        addTubularBell(b0, ux, uy, uz, Math.cos(ang), Math.sin(ang), 0.017 + 0.006 * h01, 0.038 + 0.012 * h01, 1, 30 + (u % 8) + 0.75, 0.68, false, 0.9, 4, true);
        const blEnd = b0.positions.length / 3;
        for (let vi = blStart; vi < blEnd; vi++) setVertexSkin(b0, vi, ux, uy * 0.35, uz, u % 8, 0.78, 0.25);
      }
      const crowberries = clampInt(18 * matScale, 8, 20);
      for (let br = 0; br < crowberries; br++) {
        const ang = br * 2.399963 + 0.65 + azOff;
        const dist = (0.14 + 0.38 * ((br % 4) / 3)) * rScale;
        const bx = Math.cos(ang) * dist;
        const bz = Math.sin(ang) * dist;
        const by = (0.62 + (1 - dist) * 0.26) * hScale;
        addEllipsoidOrb(b0, bx, by, bz, 0.028, 0.028 / yAspect, 0.028, 3, 0.85, 3, 6, br % 8, 0.55);
      }
    }
  }

  for (let k = 0; k < 4; k++) {
    const ang = (k / 4) * Math.PI * 2 + azOff;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const rx = -dz * (loose ? 0.56 : 0.64) * rScale;
    const rz = dx * (loose ? 0.56 : 0.64) * rScale;
    const topH = ((loose ? 0.88 : 0.72) + jitter(s, 10 + k) * 0.08) * hScale;
    const i0 = pushVertex(b1, -rx, 0, -rz, dx * 0.35, 0.94, dz * 0.35, 0, 0, 1, 0.35);
    const i1 = pushVertex(b1, rx, 0, rz, dx * 0.35, 0.94, dz * 0.35, 1, 0, 1, 0.35);
    const i2 = pushVertex(b1, -rx * 0.72 + dx * 0.16, topH, -rz * 0.72 + dz * 0.16, dx * 0.5, 0.86, dz * 0.5, 0, 1, 1, 0.96);
    const i3 = pushVertex(b1, rx * 0.72 + dx * 0.16, topH, rz * 0.72 + dz * 0.16, dx * 0.5, 0.86, dz * 0.5, 1, 1, 1, 0.96);
    setVertexSkin(b1, i0, 0, 0, 0, k, 0, 0);
    setVertexSkin(b1, i1, 0, 0, 0, k, 0, 0);
    setVertexSkin(b1, i2, 0, 0, 0, k, 0.95, 0.8);
    setVertexSkin(b1, i3, 0, 0, 0, k, 0.95, 0.8);
    b1.indices.push(i0, i1, i2, i1, i3, i2);
  }

  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}

function buildFungiPair(dna: FloraDna, quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const qIdx = qualityIndex(quality);
  const yAspect = dnaAspect(dna);
  const s = dna.seed;
  const azOff = jitter(s, 61) * 0.9;
  const infl = clamp(dna.lamina.capInflation, 0.15, 0.95);
  const ruffle = dna.lamina.marginRuffle;
  const chant = dna.id === "chanterelle" || (infl >= 0.72 && ruffle >= 0.5);
  const bolet = !chant && (dna.id === "boletus" || infl <= 0.48);
  const ink = !chant && !bolet && dna.id === "inkcap";
  const form = chant ? 1 : bolet ? 2 : ink ? 3 : 0;
  const b0 = createBuilder(yAspect, 1, "fungi", form, 0, quality);
  const b1 = createBuilder(yAspect, 1, "fungi", form, 1, quality);

  if (chant) {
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
      const [bx, bz, sc, leanX, leanZ] = specs[m];
      const ox = bx * Math.cos(azOff) - bz * Math.sin(azOff);
      const oz = bx * Math.sin(azOff) + bz * Math.cos(azOff);
      const pIdx = m % 3;
      const totalH = 0.88 * sc;
      const extStart = b0.positions.length / 3;
      for (let row = 0; row <= extRings; row++) {
        const vt = row / extRings;
        const pk = vt < 0.42 ? 0 : 2;
        const cx = ox + leanX * Math.pow(vt, 1.3);
        const cz = oz + leanZ * Math.pow(vt, 1.3);
        const baseY = -0.04 + vt * (totalH + 0.04);
        const flareR = (0.095 + 0.48 * Math.pow(vt, 2.3)) * sc;
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const gillEnv = (vt > 0.30 ? Math.min(1, (vt - 0.30) / 0.35) : 0) * (vt > 0.86 ? Math.max(0, (1 - vt) / 0.14) : 1);
          const rimRoll = vt > 0.78 ? Math.sin(((vt - 0.78) / 0.22) * Math.PI) * 0.048 * sc : 0;
          const rimTuck = vt > 0.90 ? -((vt - 0.90) / 0.10) * 0.015 * sc : 0;
          const flute =
            gillEnv *
            (Math.sin(th * sides * 0.9 + m) * 0.019 + (qIdx >= 2 ? Math.sin(th * sides * 1.8 + 0.7) * 0.008 : 0)) *
            sc;
          const wavy =
            vt > 0.58
              ? Math.pow((vt - 0.58) / 0.42, 1.35) *
                (0.088 * Math.sin(th * 5 + m * 1.3 + s) +
                  0.056 * Math.cos(th * 3 - s) +
                  0.028 * Math.sin(th * 8 + s * 1.7)) *
                sc
              : 0;
          const rr = flareR + flute + rimRoll + rimTuck + wavy * 0.62;
          const y = baseY + wavy * 0.62 + rimRoll * 0.45;
          const gt = Math.max(0, (vt - 0.35) / 0.65);
          const vi = pushVertex(b0, cx + Math.cos(th) * rr, y, cz + Math.sin(th) * rr, Math.cos(th) * 0.82, -0.35 + vt * 0.25, Math.sin(th) * 0.82, pk === 0 ? i / sides : gt, pk === 0 ? vt * 2.2 : i / sides, pk, pIdx);
          setVertexSkin(b0, vi, ox, 0, oz, m % 6, vt * 0.35, vt * 0.12);
        }
      }
      for (let row = 0; row < extRings; row++) {
        for (let i = 0; i < sides; i++) {
          const a = extStart + row * stride + i;
          const c = a + stride;
          b0.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }
      const pitOffX = 0.045 * sc * Math.cos(m * 2.1 + s * 0.4);
      const pitOffZ = 0.045 * sc * Math.sin(m * 2.1 + s * 0.4);
      const topCenter = pushVertex(b0, ox + leanX + pitOffX, totalH * 0.64, oz + leanZ + pitOffZ, 0, 1, 0, 0, 0.5, 1, pIdx);
      setVertexSkin(b0, topCenter, ox, 0, oz, m % 6, 0.35, 0.1);
      const innerStart = b0.positions.length / 3;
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
                (0.098 * Math.sin(th * 5 + m * 1.3 + s) +
                  0.062 * Math.cos(th * 3 - s) +
                  0.032 * Math.sin(th * 8 + s * 1.7)) *
                sc
              : 0;
          const rr = (0.58 * gt + 0.015 * Math.sin(gt * Math.PI)) * sc + wavy * 0.68;
          const vi = pushVertex(b0, cx + Math.cos(th) * rr, yDish + wavy * 0.72, cz + Math.sin(th) * rr, -Math.cos(th) * 0.32, 0.93, -Math.sin(th) * 0.32, gt, i / sides, 1, pIdx);
          setVertexSkin(b0, vi, ox, 0, oz, m % 6, 0.35, gt * 0.25);
        }
      }
      for (let i = 0; i < sides; i++) b0.indices.push(topCenter, innerStart + i + 1, innerStart + i);
      for (let r = 0; r < topRings - 1; r++) {
        const r0i = innerStart + r * stride;
        const r1i = r0i + stride;
        for (let i = 0; i < sides; i++) b0.indices.push(r0i + i, r0i + i + 1, r1i + i, r0i + i + 1, r1i + i + 1, r1i + i);
      }
      if (qIdx >= 1) {
        const gillCount = [0, 10, 14, 18][qIdx];
        const gRows = [0, 5, 7, 9][qIdx];
        const gillIdx = 20 + pIdx;
        for (let g = 0; g < gillCount; g++) {
          const baseTh = (g / gillCount) * Math.PI * 2 + m * 0.41 + s * 0.17;
          const emitGillBranch = (forkSign: number, startRow: number) => {
            const gBase = b0.positions.length / 3;
            const steps = gRows - startRow;
            for (let sIdx = 0; sIdx <= steps; sIdx++) {
              const r = startRow + sIdx;
              const vt = 0.28 + (r / gRows) * 0.68;
              const cx = ox + leanX * Math.pow(vt, 1.3);
              const cz = oz + leanZ * Math.pow(vt, 1.3);
              const baseY = -0.04 + vt * (totalH + 0.04);
              const forkFrac = Math.max(0, (vt - 0.56) / 0.40);
              const th = baseTh + forkSign * forkFrac * (Math.PI / gillCount) * 0.85;
              const flareR = (0.095 + 0.48 * Math.pow(vt, 2.3)) * sc;
              const rimRoll = vt > 0.82 ? Math.sin(((vt - 0.82) / 0.18) * Math.PI * 0.82) * 0.030 * sc : 0;
              const wavy =
                vt > 0.58
                  ? Math.pow((vt - 0.58) / 0.42, 1.35) *
                    (0.098 * Math.sin(th * 5 + m * 1.3 + s) +
                      0.062 * Math.cos(th * 3 - s) +
                      0.032 * Math.sin(th * 8 + s * 1.7)) *
                    sc
                  : 0;
              const rSurf = flareR + rimRoll + wavy * 0.68;
              const y = baseY + wavy * 0.72 + rimRoll * 0.32;
              const hRidge = Math.sin(Math.min(1, (vt - 0.28) / 0.68) * Math.PI * 0.85) * 0.028 * sc;
              const wRidge = (0.011 + 0.008 * vt) * sc;
              const ct = Math.cos(th);
              const st = Math.sin(th);
              const tx = -st * wRidge;
              const tz = ct * wRidge;
              const gt = Math.max(0, (vt - 0.35) / 0.65);
              const vL = pushVertex(b0, cx + ct * rSurf - tx, y, cz + st * rSurf - tz, ct * 0.45 - st * 0.75, -0.25, st * 0.45 + ct * 0.75, gt, 0.2, 2, gillIdx);
              const vC = pushVertex(b0, cx + ct * (rSurf + hRidge), y - 0.004 * sc, cz + st * (rSurf + hRidge), ct * 0.92, -0.18, st * 0.92, gt, 0.5, 2, gillIdx);
              const vR = pushVertex(b0, cx + ct * rSurf + tx, y, cz + st * rSurf + tz, ct * 0.45 + st * 0.75, -0.25, st * 0.45 - ct * 0.75, gt, 0.8, 2, gillIdx);
              setVertexSkin(b0, vL, ox, 0, oz, m % 6, vt * 0.35, vt * 0.12);
              setVertexSkin(b0, vC, ox, 0, oz, m % 6, vt * 0.35, vt * 0.14);
              setVertexSkin(b0, vR, ox, 0, oz, m % 6, vt * 0.35, vt * 0.12);
            }
            for (let k = 0; k < steps; k++) {
              const a = gBase + k * 3;
              const n = a + 3;
              b0.indices.push(a, a + 1, n, a + 1, n + 1, n, a + 1, a + 2, n + 1, a + 2, n + 2, n + 1);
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
        const h0 = hash01(c * 61 + s * 29);
        const cx = spSpec[0] * Math.cos(azOff) - spSpec[1] * Math.sin(azOff);
        const cz = spSpec[0] * Math.sin(azOff) + spSpec[1] * Math.cos(azOff);
        const ang = c * 2.399963 + h0 * 0.7;
        const rad = 0.12 + 0.11 * spSpec[2] + 0.11 * h0;
        const px = cx + Math.cos(ang) * rad;
        const pz = cz + Math.sin(ang) * rad;
        const mR = 0.24 + 0.12 * h0;
        const mH = (0.20 + 0.11 * h0) / yAspect;
        const cIdx = 30 + (c % 2);
        const topV = pushVertex(b0, px, mH, pz, Math.cos(ang) * 0.25, 0.96, Math.sin(ang) * 0.25, 0.5, 0.5, 3, cIdx);
        setVertexSkin(b0, topV, px, 0, pz, c % 6, 0.05, 0.05);
        const rim: number[] = [];
        for (let i = 0; i <= 6; i++) {
          const th = (i / 6) * Math.PI * 2;
          const lum = 0.85 + 0.22 * Math.sin(th * 3 + c);
          const vi = pushVertex(b0, px + Math.cos(th) * mR * lum, 0.0, pz + Math.sin(th) * mR * lum, Math.cos(th) * 0.65, 0.74, Math.sin(th) * 0.65, 0.5 + Math.cos(th) * 0.45, 0.5 + Math.sin(th) * 0.45, 3, cIdx);
          setVertexSkin(b0, vi, px, 0, pz, c % 6, 0, 0);
          rim.push(vi);
        }
        for (let i = 0; i < 6; i++) b0.indices.push(topV, rim[i + 1], rim[i]);
      }
    }
  } else if (ink) {
    const troop: [number, number, number, number, number][] = [];
    const inkCount = clampInt(dna.phyllotaxis.organCount * [3.0, 3.8, 4.6, 5.8][qIdx], 8, 18);
    for (let k = 0; k < inkCount; k++) {
      const layer = k < Math.ceil(inkCount * 0.28) ? 0 : k < Math.ceil(inkCount * 0.65) ? 1 : 2;
      const ang = k * 2.399963 + 0.2 + azOff;
      const dist = layer === 0 ? 0.06 + (k % 2) * 0.08 : layer === 1 ? 0.24 + (k % 3) * 0.07 : 0.38 + (k % 3) * 0.07;
      const sc = layer === 0 ? 1.0 - k * 0.04 : layer === 1 ? 0.86 - (k % 3) * 0.05 : 0.70 - (k % 3) * 0.05;
      const tilt = layer === 0 ? 0.07 : layer === 1 ? 0.18 : 0.30;
      troop.push([Math.cos(ang) * dist, Math.sin(ang) * dist, sc, tilt, ang]);
    }
    for (let m = 0; m < troop.length; m++) {
      const [ox, oz, sc, tilt, ang] = troop[m];
      const hero = m < 4;
      const sides = hero ? [10, 13, 16, 20][qIdx] : [7, 9, 11, 14][qIdx];
      const stride = sides + 1;
      const stRows = hero ? [3, 4, 4, 5][qIdx] : [2, 3, 3, 4][qIdx];
      const capRings = hero ? [4, 5, 6, 8][qIdx] : [3, 4, 5, 6][qIdx];
      const pIdx = m % 3;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const stipeH = 0.72 * sc;
      const capApexX = ox + dx * tilt * stipeH;
      const capApexZ = oz + dz * tilt * stipeH;
      const stStart = b0.positions.length / 3;
      for (let row = 0; row <= stRows; row++) {
        const vt = row / stRows;
        const cx = ox + dx * tilt * stipeH * Math.pow(vt, 1.3);
        const cz = oz + dz * tilt * stipeH * Math.pow(vt, 1.3);
        const rr = 0.058 * sc * (1 - 0.32 * vt);
        const y = -0.02 + vt * (stipeH + 0.04);
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const vi = pushVertex(b0, cx + Math.cos(th) * rr, y, cz + Math.sin(th) * rr, Math.cos(th), 0.1, Math.sin(th), i / sides, vt, 0, pIdx);
          setVertexSkin(b0, vi, ox, 0, oz, m % 6, vt * 0.35, 0);
        }
      }
      for (let row = 0; row < stRows; row++) {
        for (let i = 0; i < sides; i++) {
          const a = stStart + row * stride + i;
          const c = a + stride;
          b0.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }
      const capH = (0.48 / yAspect) * sc;
      const capRMax = 0.285 * sc;
      const capStart = b0.positions.length / 3;
      for (let r = 0; r <= capRings; r++) {
        const vt = r / capRings;
        const rrBase = capRMax * Math.sin(vt * Math.PI * 0.48);
        const yBase = stipeH + capH * Math.cos(vt * Math.PI * 0.48) - (0.14 / yAspect) * sc;
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const pleatR = Math.sin(th * sides) * 0.014 * sc * vt;
          const torn = vt > 0.75 ? Math.sin(th * 5 + m * 2.1 + s) * (0.045 / yAspect) * sc * ((vt - 0.75) / 0.25) : 0;
          const rr = rrBase + pleatR;
          const cx = capApexX + Math.cos(th) * rr;
          const cz = capApexZ + Math.sin(th) * rr;
          const vi = pushVertex(b0, cx, yBase + torn, cz, Math.cos(th) * (0.45 + 0.5 * vt), 0.85 - 0.55 * vt, Math.sin(th) * (0.45 + 0.5 * vt), vt, i / sides, 1, pIdx);
          setVertexSkin(b0, vi, ox, 0, oz, m % 6, 0.35, vt * 0.26);
        }
      }
      for (let r = 0; r < capRings; r++) {
        for (let i = 0; i < sides; i++) {
          const a = capStart + r * stride + i;
          const c = a + stride;
          b0.indices.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }
      const gSides = 6;
      const gStart = b0.positions.length / 3;
      const gApex = pushVertex(b0, capApexX, stipeH + (0.08 / yAspect) * sc, capApexZ, 0, -1, 0, 0, 0.5, 2, pIdx);
      setVertexSkin(b0, gApex, ox, 0, oz, m % 6, 0.35, 0.05);
      for (let i = 0; i <= gSides; i++) {
        const th = (i / gSides) * Math.PI * 2;
        const rr = capRMax * 0.95;
        const torn = Math.sin(th * 5 + m * 2.1 + s) * (0.045 / yAspect) * sc;
        const vi = pushVertex(b0, capApexX + Math.cos(th) * rr, stipeH + capH * 0.08 - (0.14 / yAspect) * sc + torn, capApexZ + Math.sin(th) * rr, 0, -1, 0, 1, i / gSides, 2, pIdx);
        setVertexSkin(b0, vi, ox, 0, oz, m % 6, 0.35, 0.22);
      }
      for (let i = 0; i < gSides; i++) b0.indices.push(gApex, gStart + 1 + i, gStart + 2 + i);
    }
    if (qIdx >= 1) {
      const collarCount = [0, 5, 7, 10][qIdx];
      for (let c = 0; c < collarCount; c++) {
        const [bx, bz, sc] = troop[c % troop.length];
        const h0 = hash01(c * 71 + s * 31);
        const ang = c * 2.399963 + h0 * 0.8;
        const rad = 0.16 + 0.12 * sc + 0.10 * h0;
        const px = bx + Math.cos(ang) * rad;
        const pz = bz + Math.sin(ang) * rad;
        const mR = 0.22 + 0.12 * h0;
        const mH = (0.19 + 0.10 * h0) / yAspect;
        const cIdx = 30 + (c % 2);
        const topV = pushVertex(b0, px, mH, pz, Math.cos(ang) * 0.25, 0.96, Math.sin(ang) * 0.25, 0.5, 0.5, 3, cIdx);
        setVertexSkin(b0, topV, px, 0, pz, c % 6, 0.05, 0.05);
        const rim: number[] = [];
        for (let i = 0; i <= 6; i++) {
          const th = (i / 6) * Math.PI * 2;
          const lum = 0.86 + 0.20 * Math.sin(th * 3 + c);
          const vi = pushVertex(b0, px + Math.cos(th) * mR * lum, 0.0, pz + Math.sin(th) * mR * lum, Math.cos(th) * 0.65, 0.74, Math.sin(th) * 0.65, 0.5 + Math.cos(th) * 0.45, 0.5 + Math.sin(th) * 0.45, 3, cIdx);
          setVertexSkin(b0, vi, px, 0, pz, c % 6, 0, 0);
          rim.push(vi);
        }
        for (let i = 0; i < 6; i++) b0.indices.push(topV, rim[i + 1], rim[i]);
      }
    }
  } else {
    interface AgaricBody {
      bx: number;
      bz: number;
      sc: number;
      stipeH: number;
      capR: number;
      capTilt: number;
      sauce: number;
    }
    const bodies: AgaricBody[] = bolet
      ? [
          { bx: 0.0, bz: 0.0, sc: 1.0, stipeH: 0.56, capR: 0.54, capTilt: 0.05, sauce: 0.35 },
          { bx: 0.44, bz: 0.26, sc: 0.66, stipeH: 0.48, capR: 0.46, capTilt: 0.12, sauce: 0.25 },
        ]
      : [
          { bx: -0.14, bz: 0.08, sc: 1.0, stipeH: 0.68, capR: 0.54, capTilt: 0.04, sauce: 0.42 },
          { bx: 0.34, bz: -0.06, sc: 0.82, stipeH: 0.62, capR: 0.56, capTilt: 0.24, sauce: 0.86 },
          { bx: -0.38, bz: -0.22, sc: 0.48, stipeH: 0.54, capR: 0.38, capTilt: -0.08, sauce: 0.08 },
        ];
    const sides = 28;
    const stride = sides + 1;
    for (let m = 0; m < bodies.length; m++) {
      const bd = bodies[m];
      const sc = bd.sc;
      const ox = bd.bx * Math.cos(azOff) - bd.bz * Math.sin(azOff);
      const oz = bd.bx * Math.sin(azOff) + bd.bz * Math.cos(azOff);
      const stipeH = bd.stipeH * sc;
      const rBot = (bolet ? 0.25 : 0.148) * sc;
      const rTop = (bolet ? 0.165 : 0.092) * sc;
      const curveX = (m === 0 ? 0.035 : m === 1 ? 0.08 : -0.065) * sc * (1 + jitter(s, 70 + m) * 0.25);
      const tiltZ = (m === 1 ? 0.04 : m === 2 ? -0.04 : 0.015) * sc;
      const pIdx = m % 2;

      const stipeBase = b0.positions.length / 3;
      const sRings = 7;
      for (let row = 0; row <= sRings; row++) {
        const vt = row / sRings;
        const y = -0.04 + vt * (stipeH + 0.04);
        const bulb = bolet ? Math.sin(vt * Math.PI * 0.78) * 0.085 * sc : vt < 0.38 ? Math.sin((vt / 0.38) * Math.PI) * 0.052 * sc : 0;
        const volvaStep = !bolet && vt > 0.12 && vt < 0.32 ? Math.sin(((vt - 0.12) / 0.1) * Math.PI * 2) * 0.018 * sc : 0;
        const apexFlare = vt > 0.74 ? Math.pow((vt - 0.74) / 0.26, 1.55) * 0.022 * sc : 0;
        const rrBase = rBot + (rTop - rBot) * Math.pow(vt, 0.75) + bulb + volvaStep + apexFlare;
        const cxOff = curveX * Math.sin(vt * Math.PI * 0.85);
        const czOff = tiltZ * Math.sin(vt * Math.PI * 0.75);
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const cx = Math.cos(th);
          const cz = Math.sin(th);
          const flute = 1 + (bolet ? 0.035 : 0.055) * Math.sin(th * 9 + vt * 3.0 + m + s);
          const rr = rrBase * flute;
          const vi = pushVertex(b0, ox + cxOff + cx * rr, y, oz + czOff + cz * rr, cx, 0.08 - vt * 0.04, cz, i / sides, vt, 0, pIdx);
          setVertexSkin(b0, vi, ox, 0, oz, m, vt * 0.35, 0);
        }
      }
      for (let row = 0; row < sRings; row++) {
        for (let i = 0; i < sides; i++) {
          const a = stipeBase + row * stride + i;
          const c = a + stride;
          b0.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }

      if (!bolet && m < 2) {
        const ringVt = 0.7;
        const ringY = -0.04 + ringVt * (stipeH + 0.04);
        const ringCx = ox + curveX * Math.sin(ringVt * Math.PI * 0.85);
        const ringCz = oz + tiltZ * Math.sin(ringVt * Math.PI * 0.75);
        const skirtBase = b0.positions.length / 3;
        for (let row = 0; row <= 2; row++) {
          const st = row / 2;
          const sr = rTop * (0.98 + st * 1.24);
          const sy = ringY - st * st * 0.11 * sc;
          for (let i = 0; i <= sides; i++) {
            const th = (i / sides) * Math.PI * 2;
            const pleat = Math.sin(th * 14 + m + s) * 0.014 * sc * st;
            const cx = Math.cos(th);
            const cz = Math.sin(th);
            const si = pushVertex(b0, ringCx + cx * (sr + pleat), sy - Math.abs(pleat) * 0.45, ringCz + cz * (sr + pleat), cx * 0.82, 0.57, cz * 0.82, st, i / sides, 3, pIdx);
            setVertexSkin(b0, si, ox, 0, oz, m, ringVt * 0.35, st * 0.14);
          }
        }
        for (let row = 0; row < 2; row++) {
          for (let i = 0; i < sides; i++) {
            const a = skirtBase + row * stride + i;
            const c = a + stride;
            b0.indices.push(a, c, a + 1, a + 1, c, c + 1);
          }
        }
      }

      const capApexX = ox + curveX * 0.54;
      const capApexZ = oz + tiltZ * 0.54;
      const capRadMax = bd.capR * sc;
      const tiltS = Math.sin(bd.capTilt);
      const gillBase = b0.positions.length / 3;
      const gillRings = 4;
      for (let r = 0; r <= gillRings; r++) {
        const gt = r / gillRings;
        const rr = rTop * 0.92 + (capRadMax * 0.98 - rTop * 0.92) * gt;
        const archBulge = bolet ? -Math.sin(gt * Math.PI) * 0.115 * sc : Math.sin(gt * Math.PI) * 0.042 * sc;
        const gyBase = stipeH - 0.01 * sc - (bolet ? 0.02 : 0.04) * sc * gt + archBulge;
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const cx = Math.cos(th);
          const cz = Math.sin(th);
          const gillPleat = bolet ? 0 : Math.sin(th * sides) * 0.006 * sc * Math.sin(gt * Math.PI);
          const tiltY = cx * rr * tiltS;
          const gi = pushVertex(b0, capApexX + cx * rr, gyBase + gillPleat + tiltY, capApexZ + cz * rr, cx * 0.25, -0.96, cz * 0.25, gt, i / sides, 2, pIdx);
          setVertexSkin(b0, gi, ox, 0, oz, m, 0.35, gt * 0.15);
        }
      }
      for (let r = 0; r < gillRings; r++) {
        for (let i = 0; i < sides; i++) {
          const a = gillBase + r * stride + i;
          const c = a + stride;
          b0.indices.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }

      const capBase = b0.positions.length / 3;
      const rings = 9;
      const capDomH = (bolet ? 0.44 : bd.sauce > 0.7 ? 0.24 : bd.sauce < 0.2 ? 0.42 : 0.35) * sc;
      for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        const rimFactor = Math.max(0, t - 0.45);
        for (let i = 0; i <= sides; i++) {
          const th = (i / sides) * Math.PI * 2;
          const cx = Math.cos(th);
          const cz = Math.sin(th);
          const scallop = rimFactor * 0.052 * sc * (0.65 * Math.sin(th * 3 + m * 1.4 + s) + 0.35 * Math.cos(th * 7 - m * 2.1));
          const sinPhase = bd.sauce < 0.2 ? Math.PI * 0.62 : Math.PI * 0.5;
          const capR = Math.max(0.002, capRadMax * Math.sin(t * sinPhase) + scallop * 0.42);
          const capY = stipeH + capDomH * Math.cos(t * Math.PI * 0.5) - 0.045 * sc * Math.pow(t, 1.3) + scallop + cx * capR * tiltS;
          const ci = pushVertex(b0, capApexX + cx * capR, capY, capApexZ + cz * capR, cx * Math.sin(t * 1.32), Math.cos(t * 1.08), cz * Math.sin(t * 1.32), t, i / sides, 1, pIdx);
          setVertexSkin(b0, ci, ox, 0, oz, m, 0.35, t * 0.28);
        }
      }
      for (let r = 0; r < rings; r++) {
        for (let i = 0; i < sides; i++) {
          const a = capBase + r * stride + i;
          const c = a + stride;
          b0.indices.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }

      if (!bolet) {
        const warts = m === 0 ? 28 : m === 1 ? 24 : 16;
        for (let w = 0; w < warts; w++) {
          const wt = 0.14 + 0.72 * Math.sqrt((w + 0.5) / warts);
          const wTh = w * 2.399963 + m * 1.7 + s * 0.5;
          const cx = Math.cos(wTh);
          const cz = Math.sin(wTh);
          const sinPhase = bd.sauce < 0.2 ? Math.PI * 0.62 : Math.PI * 0.5;
          const rHere = capRadMax * Math.sin(wt * sinPhase);
          const yHere = stipeH + capDomH * Math.cos(wt * Math.PI * 0.5) - 0.045 * sc * Math.pow(wt, 1.3) + cx * rHere * tiltS;
          const nx = cx * Math.sin(wt * 1.32);
          const ny = Math.cos(wt * 1.08);
          const nz = cz * Math.sin(wt * 1.32);
          const wartRad = (0.036 - 0.012 * wt) * sc * (0.85 + 0.3 * hash01(w * 29 + s));
          addCapWart(b0, capApexX + cx * rHere, yHere, capApexZ + cz * rHere, nx, ny, nz, wartRad, wartRad * 0.72, pIdx, ox, oz, m);
        }
      }
    }
    if (qIdx >= 1) {
      const collarCount = [0, 5, 7, 10][qIdx];
      for (let c = 0; c < collarCount; c++) {
        const bd = bodies[c % bodies.length];
        const h0 = hash01(c * 67 + s * 37);
        const ox = bd.bx * Math.cos(azOff) - bd.bz * Math.sin(azOff);
        const oz = bd.bx * Math.sin(azOff) + bd.bz * Math.cos(azOff);
        const ang = c * 2.399963 + h0 * 0.7;
        const rad = (bolet ? 0.20 : 0.13) * bd.sc + 0.08 * h0;
        const px = ox + Math.cos(ang) * rad;
        const pz = oz + Math.sin(ang) * rad;
        const mR = 0.09 + 0.06 * h0;
        const mH = (0.055 + 0.035 * h0) / yAspect;
        const cIdx = 30 + (c % 2);
        const topV = pushVertex(b0, px, mH, pz, Math.cos(ang) * 0.25, 0.96, Math.sin(ang) * 0.25, 0.5, 0.5, 3, cIdx);
        setVertexSkin(b0, topV, px, 0, pz, c % 6, 0.05, 0.05);
        const rim: number[] = [];
        for (let i = 0; i <= 6; i++) {
          const th = (i / 6) * Math.PI * 2;
          const lum = 0.85 + 0.22 * Math.sin(th * 3 + c);
          const vi = pushVertex(b0, px + Math.cos(th) * mR * lum, -0.02, pz + Math.sin(th) * mR * lum, Math.cos(th) * 0.65, 0.74, Math.sin(th) * 0.65, 0.5 + Math.cos(th) * 0.45, 0.5 + Math.sin(th) * 0.45, 3, cIdx);
          setVertexSkin(b0, vi, px, 0, pz, c % 6, 0, 0);
          rim.push(vi);
        }
        for (let i = 0; i < 6; i++) b0.indices.push(topV, rim[i + 1], rim[i]);
      }
    }
  }

  // Tier 1 LOD (2 simplified 6-sided bodies)
  const lSides = 6;
  const lStride = lSides + 1;
  for (let m = 0; m < 2; m++) {
    const ang = m * 2.2 + azOff;
    const dist = m === 0 ? 0 : 0.38;
    const ox = Math.cos(ang) * dist;
    const oz = Math.sin(ang) * dist;
    const sc = m === 0 ? 1.0 : 0.72;
    const stipeH = 0.66 * sc;
    const sBase = b1.positions.length / 3;
    for (let row = 0; row <= 1; row++) {
      const y = -0.02 + row * stipeH;
      const rr = row === 0 ? (bolet ? 0.24 : 0.14) * sc : (bolet ? 0.16 : 0.09) * sc;
      for (let i = 0; i <= lSides; i++) {
        const th = (i / lSides) * Math.PI * 2;
        const vi = pushVertex(b1, ox + Math.cos(th) * rr, y, oz + Math.sin(th) * rr, Math.cos(th), 0.1, Math.sin(th), i / lSides, row, 0, m % 2);
        setVertexSkin(b1, vi, ox, 0, oz, m, row * 0.3, 0);
      }
    }
    for (let i = 0; i < lSides; i++) {
      const a = sBase + i;
      const c = a + lStride;
      b1.indices.push(a, a + 1, c, a + 1, c + 1, c);
    }
    const capApex = pushVertex(b1, ox, stipeH + (chant ? 0.08 : ink ? 0.42 : 0.34) * sc, oz, 0, 1, 0, 0, 0.5, 1, m % 2);
    setVertexSkin(b1, capApex, ox, 0, oz, m, 0.35, 0.1);
    const capRing: number[] = [];
    for (let i = 0; i <= lSides; i++) {
      const th = (i / lSides) * Math.PI * 2;
      const cr = (ink ? 0.32 : 0.58) * sc;
      const ci = pushVertex(b1, ox + Math.cos(th) * cr, stipeH + (chant ? 0.22 : -0.04) * sc, oz + Math.sin(th) * cr, Math.cos(th) * 0.85, 0.5, Math.sin(th) * 0.85, 1, i / lSides, 1, m % 2);
      setVertexSkin(b1, ci, ox, 0, oz, m, 0.35, 0.28);
      capRing.push(ci);
    }
    for (let i = 0; i < lSides; i++) b1.indices.push(capApex, capRing[i + 1], capRing[i]);
  }

  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}

function buildDeadwoodPair(dna: FloraDna, quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const xAspect = Math.max(0.25, dna.radius / Math.max(0.04, dna.height));
  const b0 = createBuilder(1, xAspect, "deadwood", 0, 0, quality);
  const b1 = createBuilder(1, xAspect, "deadwood", 0, 1, quality);
  const logOpts = {
    quality,
    variant: dna.seed,
    taperDelta: (dna.mechanics.taper - 0.22) * 0.35,
    marginRuffle: 0.85 + dna.lamina.marginRuffle * 0.6,
  };
  buildFracturedNurseLog(b0, { ...logOpts, tier: 0 });
  buildFracturedNurseLog(b1, { ...logOpts, tier: 1 });
  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}




function buildBracketPair(dna: FloraDna, quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const qIdx = qualityIndex(quality);
  const yAspect = dnaAspect(dna);
  const s = dna.seed;
  const infl = clamp(dna.lamina.capInflation, 0.2, 0.9);
  const sulphur = dna.id === "sulphurShelf" || (infl > 0.37 && infl < 0.43);
  const hoof = !sulphur && (dna.id === "tinderConk" || infl >= 0.43);
  const form = hoof ? 2 : sulphur ? 1 : 0;
  const b0 = createBuilder(yAspect, 1, "bracket", form, 0, quality);
  const b1 = createBuilder(yAspect, 1, "bracket", form, 1, quality);
  const jx = jitter(s, 91) * 0.08;
  const jy = jitter(s, 92) * 0.06;

  if (hoof) {
    const buildHoof = (b: MeshBuilder, tier1: boolean) => {
      const conks: [number, number, number, number][] = tier1
        ? [[0, 0, 0, 1.12]]
        : [
            [0.0, -0.04, 0.02, 1.15],
            [0.06 - jx * 0.4, 0.38 + jy * 0.5, -0.05, 0.66],
          ];
      const azSegs = tier1 ? 6 : [12, 16, 22, 28][qIdx];
      const rings = tier1 ? 2 : [4, 5, 7, 9][qIdx];
      for (let m = 0; m < conks.length; m++) {
        const [ox, oy, oz, sc] = conks[m];
        const pIdx = m % 3;
        const wMax = 0.82 * sc;
        const dMax = 0.94 * sc;
        const hMax = 0.88 * sc;
        const apex = pushVertex(b, ox, oy + hMax, oz + 0.04 * sc, 0, 0.72, 0.68, 0, 0.5, 1, pIdx);
        const ringStarts: number[] = [];
        for (let r = 1; r <= rings; r++) {
          const vt = r / rings;
          const stepBump = vt < 0.88 ? Math.sin(vt * Math.PI * 5) * 0.036 * sc : 0;
          const tuck = vt > 0.82 ? Math.pow((vt - 0.82) / 0.18, 2) * 0.11 * sc : 0;
          const w = wMax * Math.pow(vt, 0.72) + stepBump - tuck;
          const d = dMax * Math.pow(vt, 0.68) + stepBump - tuck * 1.1;
          const y = oy + hMax * Math.cos(vt * Math.PI * 0.52) - 0.14 * sc * Math.pow(vt, 1.6);
          const rStart = b.positions.length / 3;
          ringStarts.push(rStart);
          for (let i = 0; i <= azSegs; i++) {
            const u = i / azSegs;
            const th = (u - 0.5) * Math.PI * 0.98;
            const wave = 1 + 0.055 * Math.sin(u * Math.PI * 5 + m + s);
            const x = ox + Math.sin(th) * w * wave;
            const z = oz + Math.cos(th) * d * wave;
            pushVertex(b, x, y, z, Math.sin(th) * (0.45 + 0.4 * vt), 0.78 - 0.52 * vt, Math.cos(th) * (0.5 + 0.38 * vt), vt, u, 1, pIdx);
          }
        }
        for (let i = 0; i < azSegs; i++) b.indices.push(apex, ringStarts[0] + i, ringStarts[0] + i + 1);
        for (let r = 0; r < rings - 1; r++) {
          const a0 = ringStarts[r];
          const a1 = ringStarts[r + 1];
          for (let i = 0; i < azSegs; i++) b.indices.push(a0 + i, a1 + i, a0 + i + 1, a0 + i + 1, a1 + i, a1 + i + 1);
        }
        const botRim = ringStarts[rings - 1];
        const botY = oy - 0.14 * sc;
        const botCenter = pushVertex(b, ox, botY, oz + 0.06 * sc, 0, -1, 0, 0, 0.5, 0, pIdx);
        const botOut: number[] = [];
        for (let i = 0; i <= azSegs; i++) {
          const idxPos = (botRim + i) * 3;
          botOut.push(pushVertex(b, b.positions[idxPos], b.positions[idxPos + 1], b.positions[idxPos + 2], 0, -1, 0, 1, i / azSegs, 0, pIdx));
        }
        for (let i = 0; i < azSegs; i++) b.indices.push(botCenter, botOut[i + 1], botOut[i]);
      }
    };
    buildHoof(b0, false);
    buildHoof(b1, true);
    return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
  }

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
    [0.0, 0.08, 0.0, 1.06],
    [-0.26 - jx * 0.5, 0.34 + jy, -0.03, 0.82],
    [0.32 + jx * 0.5, 0.26 - jy, -0.02, 0.84],
    [0.12 + jx * 0.4, -0.18 + jy, 0.02, 0.92],
    [-0.36 - jx * 0.4, -0.14 - jy, 0.02, 0.76],
    [0.42 + jx * 0.3, -0.12 + jy, 0.01, 0.7],
    [-0.14 + jx * 0.3, -0.46 - jy, 0.03, 0.78],
    [0.24 - jx * 0.3, -0.48 + jy, 0.03, 0.66],
    [0.04 + jx * 0.2, 0.56 + jy, -0.04, 0.68],
    [-0.46 - jx * 0.3, 0.16 + jy, -0.01, 0.62],
    [0.48 + jx * 0.3, 0.04 - jy, 0.0, 0.58],
    [-0.22 + jx * 0.4, 0.52 - jy, -0.03, 0.54],
    [0.26 - jx * 0.3, 0.50 + jy, -0.03, 0.56],
    [-0.44, -0.34 - jy, 0.02, 0.52],
    [0.44, -0.32 + jy, 0.02, 0.50],
    [-0.04 - jx * 0.2, -0.62 + jy, 0.04, 0.58],
    [-0.56, -0.04 + jy, 0.01, 0.46],
    [0.54, -0.16 - jy, 0.01, 0.44],
    [0.08 + jx * 0.2, 0.30 + jy, 0.04, 0.64],
    [-0.16 - jx * 0.2, 0.12 - jy, 0.06, 0.62],
    [0.20, -0.04 + jy, 0.07, 0.56],
    [-0.28, -0.58 - jy, 0.03, 0.42],
  ];
  const baseShelves = (sulphur ? sulphurSpecs : turkeySpecs).slice(0, sulphur ? [7, 11, 15, 22][qIdx] : [10, 13, 16, 22][qIdx]);
  const buildShelves = (b: MeshBuilder, maxCount: number, azSegs: number) => {
    const count = Math.min(baseShelves.length, maxCount);
    for (let m = 0; m < count; m++) {
      const [ox, oy, oz, sc] = baseShelves[m];
      const halfW = (sulphur ? 0.92 : 0.86) * sc;
      const depth = (sulphur ? 0.94 : 0.92) * sc;
      const thick = (sulphur ? 0.56 : 0.24) * sc;
      const pIdx = m % 3;
      const pitchLift = sulphur ? ((m % 3) - 1) * 0.10 * sc : (-0.04 + 0.04 * (m % 3 === 0 ? 1 : -1)) * sc;

      const topCenter = pushVertex(b, ox, oy + (sulphur ? thick * 0.42 : 0.16 * sc), oz, 0, 0.88, 0.46, 0, 0.5, 1, pIdx);
      const botCenter = pushVertex(b, ox, oy + (sulphur ? -thick * 0.30 : pitchLift - 0.06 * sc), oz, 0, -1, 0, 0, 0.5, 0, pIdx);

      if (sulphur) {
        const topInner: number[] = [];
        const topMid: number[] = [];
        const upperLip: number[] = [];
        const apexLip: number[] = [];
        const lowerLip: number[] = [];
        const underLip: number[] = [];
        const botRim: number[] = [];
        for (let i = 0; i <= azSegs; i++) {
          const u = i / azSegs;
          const th = (u - 0.5) * Math.PI * 0.98;
          const sx = Math.sin(th);
          const cz = Math.cos(th);
          const wave = 1 + 0.14 * Math.sin(u * Math.PI * 4 + m + s) + 0.055 * Math.cos(u * Math.PI * 7 - s * 0.7);
          const w = halfW * wave;
          const d = depth * wave;
          const rimWaveY = Math.sin(u * Math.PI * 4 + m * 1.4) * 0.072 * sc + Math.cos(u * Math.PI * 6 - m) * 0.028 * sc;
          const fluteY = Math.sin(u * Math.PI * 11 + m) * 0.032 * sc;
          topInner.push(pushVertex(b, ox + sx * w * 0.36, oy + thick * 0.42 + pitchLift * 0.25 + rimWaveY * 0.22 + fluteY * 0.7, oz + cz * d * 0.36, sx * 0.16, 0.96, cz * 0.22, 0.34, u, 1, pIdx));
          topMid.push(pushVertex(b, ox + sx * w * 0.68, oy + thick * 0.38 + pitchLift * 0.55 + rimWaveY * 0.55 + fluteY, oz + cz * d * 0.68, sx * 0.32, 0.88, cz * 0.36, 0.62, u, 1, pIdx));
          upperLip.push(pushVertex(b, ox + sx * w * 0.91, oy + thick * 0.27 + pitchLift * 0.85 + rimWaveY * 0.88 + fluteY * 0.6, oz + cz * d * 0.91, sx * 0.52, 0.68, cz * 0.52, 0.84, u, 1, pIdx));
          apexLip.push(pushVertex(b, ox + sx * w * 1.03, oy + thick * 0.04 + pitchLift + rimWaveY, oz + cz * d * 1.03, sx * 0.70, 0.14, cz * 0.70, 0.96, u, 1, pIdx));
          const lowY = oy - thick * 0.18 + pitchLift * 0.78 + rimWaveY * 0.72;
          lowerLip.push(pushVertex(b, ox + sx * w * 0.95, lowY, oz + cz * d * 0.95, sx * 0.58, -0.46, cz * 0.67, 0.98, u, 1, pIdx));
          const undY = oy - thick * 0.28 + pitchLift * 0.58 + rimWaveY * 0.45;
          underLip.push(pushVertex(b, ox + sx * w * 0.82, undY, oz + cz * d * 0.82, sx * 0.34, -0.82, cz * 0.46, 0.99, u, 1, pIdx));
          botRim.push(pushVertex(b, ox + sx * w * 0.82, undY, oz + cz * d * 0.82, sx * 0.16, -0.97, cz * 0.16, 1, u, 0, pIdx));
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
          const th = (u - 0.5) * Math.PI * 0.98;
          const sx = Math.sin(th);
          const cz = Math.cos(th);
          const wave = 1 + 0.095 * Math.sin(u * Math.PI * 7 + m + s);
          const w = halfW * wave;
          const d = depth * wave;
          const rimWaveY = Math.sin(u * Math.PI * 7 + m * 1.4) * 0.068 * sc;
          topInner.push(pushVertex(b, ox + sx * w * 0.38, oy + 0.10 * sc + pitchLift * 0.25 + rimWaveY * 0.25, oz + cz * d * 0.38, sx * 0.20, 0.94, cz * 0.28, 0.38, u, 1, pIdx));
          topMid.push(pushVertex(b, ox + sx * w * 0.72, oy + 0.03 * sc + pitchLift * 0.65 + rimWaveY * 0.6, oz + cz * d * 0.72, sx * 0.32, 0.88, cz * 0.38, 0.72, u, 1, pIdx));
          const topRimY = oy - 0.05 * sc + pitchLift + rimWaveY;
          topOut.push(pushVertex(b, ox + sx * w, topRimY, oz + cz * d, sx * 0.45, 0.74, cz * 0.50, 1, u, 1, pIdx));
          const botY = topRimY - 0.02 * sc;
          botRim.push(pushVertex(b, ox + sx * w * 0.98, botY, oz + cz * d * 0.98, sx * 0.2, -0.96, cz * 0.2, 1, u, 0, pIdx));
        }
        for (let i = 0; i < azSegs; i++) {
          b.indices.push(topCenter, topInner[i], topInner[i + 1]);
          b.indices.push(topInner[i], topMid[i], topInner[i + 1], topInner[i + 1], topMid[i], topMid[i + 1]);
          b.indices.push(topMid[i], topOut[i], topMid[i + 1], topMid[i + 1], topOut[i], topOut[i + 1]);
          b.indices.push(botCenter, botRim[i + 1], botRim[i]);
        }
      }
    }
  };

  buildShelves(b0, baseShelves.length, sulphur ? [12, 18, 24, 32][qIdx] : [14, 18, 22, 28][qIdx]);
  buildShelves(b1, 3, 5);
  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}

function buildEpiphytePair(dna: FloraDna, quality: FloraQualityTier): { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry } {
  const qIdx = qualityIndex(quality);
  const yAspect = dnaAspect(dna);
  const s = dna.seed;
  const azOff = jitter(s, 101) * 0.65;
  const hanging = dna.mechanics.stipeShare >= 0.35;
  const form = hanging ? 1 : 0;
  const b0 = createBuilder(yAspect, 1, "epiphyte", form, 0, quality);
  const b1 = createBuilder(yAspect, 1, "epiphyte", form, 1, quality);

  const buildEpi = (b: MeshBuilder, cards: number, segs: number) => {
    if (hanging) {
      if (segs > 1) {
        for (let h = 0; h < 4; h++) {
          const hx = (h - 1.5) * 0.11;
          addEllipsoidOrb(b, hx, 0.36, 0.09, 0.11, 0.095 / yAspect, 0.095, 0, h % 8, 2, 5, h, 0.05);
        }
      }
      const collarCount = segs > 1 ? Math.min(12, Math.floor(cards * 0.25)) : 0;
      for (let k = 0; k < cards; k++) {
        const h01 = hash01(k * 43 + s * 17);
        const isCollar = segs > 1 && k < collarCount;
        const az = isCollar ? (k / Math.max(1, collarCount)) * Math.PI * 2 + azOff * 0.5 + (h01 - 0.5) * 0.35 : ((k % 8) - 3.5) * 0.34 + azOff * 0.4 + (h01 - 0.5) * 0.32;
        const cx0 = isCollar ? Math.cos(az) * 0.14 : (k % 2 === 0 ? 1 : -1) * (0.05 + (k % 5) * 0.056) + Math.sin(az) * 0.10;
        const cz0 = isCollar ? Math.sin(az) * 0.12 : -0.06 + (k % 5) * 0.065;
        const yTop = isCollar ? 0.36 + h01 * 0.12 : 0.42 - cx0 * 0.16 - (k % 3) * 0.045;
        const drop = segs === 1 ? 0.96 : isCollar ? 0.20 + h01 * 0.22 : 0.28 + Math.pow(h01, 1.85) * 0.96;
        const hwBase = segs === 1 ? 0.34 : isCollar ? 0.078 + h01 * 0.042 : 0.068 + h01 * 0.048;
        const faceYaw = az + (segs === 1 ? (k % 2 === 0 ? 0.28 : -0.28) : isCollar ? 0.45 : k % 3 === 0 ? 0.72 : k % 3 === 1 ? -0.68 : 0.12);
        const twistRate = segs === 1 ? 0 : (k % 2 === 0 ? 1 : -1) * (isCollar ? 1.25 : 1.65 + h01 * 0.65);
        const pIdx = segs === 1 ? k % 8 : (k % 4) + 0.1;
        const planeCount = segs > 1 && qIdx >= 1 ? 2 : 1;
        for (let pl = 0; pl < planeCount; pl++) {
          const startV = b.positions.length / 3;
          const planeYawOff = pl * (Math.PI * 0.5);
          const wGain = pl === 0 ? 1.0 : 0.82;
          for (let st = 0; st <= segs; st++) {
            const vt = st / segs;
            const twistYaw = faceYaw + planeYawOff + vt * twistRate + (segs === 1 ? 0 : Math.sin(vt * 3.4 + k) * 0.36);
            const rx = Math.cos(twistYaw);
            const rz = -Math.sin(twistYaw);
            const splayR = segs === 1 ? 0 : isCollar ? 0.06 + 0.32 * Math.sin(vt * Math.PI * 0.78) : 0.04 + 0.22 * vt;
            const swayX = segs === 1 ? 0 : Math.sin(vt * 4.4 + k * 1.7 + s) * (isCollar ? 0.04 : 0.11) * vt;
            const swayZ = segs === 1 ? 0 : Math.cos(vt * 3.6 + k) * (isCollar ? 0.03 : 0.065) * vt;
            const y = yTop - drop * vt;
            const hw = hwBase * wGain * (segs === 1 ? Math.max(0.28, 0.88 + 0.38 * Math.sin(vt * Math.PI * 0.52) - 0.62 * vt) : Math.max(0.16, 0.90 + 0.36 * Math.sin(vt * Math.PI * 0.48) - 0.76 * vt));
            const cx = cx0 + Math.cos(az) * splayR + swayX;
            const cz = cz0 + Math.sin(az) * splayR + swayZ;
            const uvV = segs === 1 ? 1 - vt : 0.88 - vt * 0.84;
            const uL = segs === 1 ? 0 : 0.08;
            const uR = segs === 1 ? 1 : 0.92;
            const nx = Math.sin(twistYaw) * 0.68 + Math.cos(az) * 0.32;
            const nz = Math.cos(twistYaw) * 0.68 + Math.sin(az) * 0.32;
            const iL = pushVertex(b, cx - rx * hw, y, cz - rz * hw, nx, -0.18, nz, uL, uvV, 1, pIdx);
            const iR = pushVertex(b, cx + rx * hw, y, cz + rz * hw, nx, -0.18, nz, uR, uvV, 1, pIdx);
            setVertexSkin(b, iL, cx0, yTop, cz0, k % 6, vt, vt);
            setVertexSkin(b, iR, cx0, yTop, cz0, k % 6, vt, vt);
          }
          for (let st = 0; st < segs; st++) {
            const a = startV + st * 2;
            b.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
      return;
    }

    const stemCount = segs === 1 ? 2 : clampInt(dna.phyllotaxis.clumpMounds + 4, 6, 8);
    for (let k = 0; k < stemCount; k++) {
      const stemAz = (k - (stemCount - 1) * 0.5) * 0.26 + azOff * 0.4;
      const sx = Math.sin(stemAz) * 0.065;
      const sz = Math.cos(stemAz) * 0.065;
      const tx = Math.cos(stemAz) * 0.017;
      const tz = -Math.sin(stemAz) * 0.017;
      const yEnd = k < 4 ? 0.5 : 0.36;
      const wiggle = Math.sin(k * 2.1 + s) * 0.04;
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
    for (let k = 0; k < cards; k++) {
      const t = cards > 1 ? k / (cards - 1) : 0;
      const h01 = hash01(k * 53 + s * 23);
      const az = Math.sin(k * 2.399963 + 0.4 + azOff) * 1.38;
      const y0 = -0.52 + t * 0.96 + (h01 - 0.5) * 0.05;
      const sizeScale = (segs === 1 ? 1.1 : 1.04 - 0.28 * t) * (0.88 + 0.24 * h01);
      const leafDy = (0.46 * sizeScale) / yAspect;
      const y1 = y0 + leafDy;
      const cx = Math.sin(az) * 0.32;
      const cz = Math.cos(az) * 0.21 + 0.06;
      const hw = 0.24 * sizeScale;
      const rx = Math.cos(az) * hw;
      const rz = -Math.sin(az) * hw;
      const tilt = (0.26 + 0.14 * h01) * sizeScale;
      if (segs === 1) {
        const sv = b.positions.length / 3;
        addQuad(b, [cx - rx, y0, cz - rz], [cx + rx, y0, cz + rz], [cx - rx + Math.sin(az) * tilt, y1, cz - rz + Math.cos(az) * tilt], [cx + rx + Math.sin(az) * tilt, y1, cz + rz + Math.cos(az) * tilt], [Math.sin(az), 0.34, Math.cos(az)], 1, k % 8);
        setVertexSkin(b, sv, cx, y0, cz, k % 6, 0, 0);
        setVertexSkin(b, sv + 1, cx, y0, cz, k % 6, 0, 0);
        setVertexSkin(b, sv + 2, cx, y0, cz, k % 6, 1, 1);
        setVertexSkin(b, sv + 3, cx, y0, cz, k % 6, 1, 1);
      } else {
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
  };

  buildEpi(b0, hanging ? [20, 32, 46, 64][qIdx] : clampInt(dna.phyllotaxis.organCount * [0.7, 0.95, 1.15, 1.55][qIdx], 20, 56), hanging ? [4, 5, 6, 8][qIdx] : 5);
  buildEpi(b1, 5, 1);
  return { tier0: finalizeGeometry(b0), tier1: finalizeGeometry(b1) };
}

function measureMetrics(tier0: THREE.BufferGeometry, tier1: THREE.BufferGeometry): FloraVariantMetrics {
  const pos = tier0.getAttribute("position") as THREE.BufferAttribute;
  const idx0 = tier0.getIndex();
  const idx1 = tier1.getIndex();
  let maxHeight = 0;
  let maxRadius = 0;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (y > maxHeight) maxHeight = y;
    if (r > maxRadius) maxRadius = r;
  }
  return {
    vertexCount: pos.count,
    triangleCount: Math.round((idx0?.count ?? pos.count) / 3),
    lodTriangleCount: Math.round((idx1?.count ?? 0) / 3),
    maxHeight,
    maxRadius,
  };
}

function toBaseDna(source: FloraSpecies | FloraDna): FloraDna {
  return "phyllotaxis" in source ? clampFloraDna(source) : speciesToFloraDna(source);
}

/** Grow one deterministic variant (`tier0` + `tier1` geometries, encoded DNA, metrics) from a species or DNA. */
export function growFloraVariant(
  source: FloraSpecies | FloraDna,
  options: GrowFloraVariantOptions = {},
): GrownFloraVariant {
  const index = Math.max(0, Math.round(options.index ?? 0));
  const ecophene = options.ecophene ?? "open";
  const seed = Math.max(1, Math.round(options.seed ?? 1));
  const lightDir = options.lightDir ?? [0.65, 0.35];
  const quality = options.quality ?? "high";
  const base = toBaseDna(source);
  const rawGrown = options.exact ? clampFloraDna({ ...base, seed }) : applyEcophene(base, ecophene, seed);
  const code = encodeFloraDna(rawGrown);
  // Quantize through the compact FDNA1 payload so saved recipes re-grow bit-identically.
  const grownDna = decodeFloraDna(code);
  grownDna.id = rawGrown.id;
  grownDna.name = rawGrown.name;
  grownDna.latin = rawGrown.latin;

  let pair: { tier0: THREE.BufferGeometry; tier1: THREE.BufferGeometry };
  switch (grownDna.archetype) {
    case "rosette":
      pair = buildRosettePair(grownDna, lightDir, quality);
      break;
    case "forb":
      pair = buildForbPair(grownDna, lightDir, quality);
      break;
    case "cushion":
      pair = buildCushionPair(grownDna, lightDir, quality);
      break;
    case "fungi":
      pair = buildFungiPair(grownDna, quality);
      break;
    case "deadwood":
      pair = buildDeadwoodPair(grownDna, quality);
      break;
    case "bracket":
      pair = buildBracketPair(grownDna, quality);
      break;
    case "epiphyte":
      pair = buildEpiphytePair(grownDna, quality);
      break;
  }

  return {
    index,
    seed,
    ecophene,
    dna: grownDna,
    code,
    tier0: pair.tier0,
    tier1: pair.tier1,
    metrics: measureMetrics(pair.tier0, pair.tier1),
  };
}

function makeVariantSet(species: FloraSpecies, variants: GrownFloraVariant[]): FloraVariantSet {
  let disposed = false;
  return {
    species: { ...species },
    variants,
    toRecipe(): FloraPoolRecipe {
      return {
        version: 1,
        species: { ...species },
        picked: variants.map((v, k) => ({
          index: k,
          ecophene: v.ecophene,
          seed: v.seed,
          dna: v.code,
        })),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const v of variants) {
        v.tier0.dispose();
        v.tier1.dispose();
      }
    },
  };
}

/**
 * Grow a curated nursery pool of seeded, biomechanically distinct candidate variants
 * (`open`, `dappled`, `shaded`, `windswept`, `juvenile`, `veteran`) for a species or genotype.
 */
export function growFloraPool(
  source: FloraSpecies | FloraDna,
  options: GrowFloraPoolOptions = {},
): FloraVariantPool {
  const baseDna = toBaseDna(source);
  const species = "phyllotaxis" in source ? floraDnaToSpecies(baseDna) : { ...source };
  const count = clampInt(options.count ?? 8, 1, 31);
  const baseSeed = clampInt(options.seed ?? 1, 1, 65535);
  const spread = clamp(options.spread ?? 0.22, 0, 1);
  const ecophenes = options.ecophenes && options.ecophenes.length > 0 ? options.ecophenes : FLORA_ECOPHENES;
  const lightDir = options.lightDir ?? [0.65, 0.35];
  const quality = options.quality;

  const variants: GrownFloraVariant[] = [];
  for (let i = 0; i < count; i++) {
    const slotSeed = ((baseSeed * 977 + i * 131 + 17) % 65534) + 1;
    const eco = ecophenes[i % ecophenes.length];
    const slotDna = mutateFloraDna(baseDna, i === 0 ? spread * 0.25 : spread, slotSeed);
    variants.push(
      growFloraVariant(slotDna, {
        index: i,
        seed: slotSeed,
        ecophene: eco,
        lightDir,
        quality,
      }),
    );
  }

  const baseSet = makeVariantSet(species, variants);
  return {
    ...baseSet,
    pick(indices, opts) {
      return pickFloraVariants(baseSet, indices, opts);
    },
  };
}

export interface GrowFloraPoolAsyncOptions extends GrowFloraPoolOptions {
  /** Variants grown per synchronous macrotask chunk before yielding to the event loop (default `2`). */
  batchSize?: number;
  /** Progress callback fired after each variant finishes growing. */
  onProgress?: (completed: number, total: number, latest: GrownFloraVariant) => void;
  /** Optional cancellation signal; disposes any already-grown geometries before rejecting. */
  signal?: AbortSignal;
}

/**
 * Non-blocking asynchronous nursery growth yielding cleanly between batches so large
 * procedural variant pools (up to 31 morphs) keep 60+ fps UI responsiveness.
 */
export async function growFloraPoolAsync(
  source: FloraSpecies | FloraDna,
  options: GrowFloraPoolAsyncOptions = {},
): Promise<FloraVariantPool> {
  const baseDna = toBaseDna(source);
  const species = "phyllotaxis" in source ? floraDnaToSpecies(baseDna) : { ...source };
  const count = clampInt(options.count ?? 8, 1, 31);
  const baseSeed = clampInt(options.seed ?? 1, 1, 65535);
  const spread = clamp(options.spread ?? 0.22, 0, 1);
  const ecophenes = options.ecophenes && options.ecophenes.length > 0 ? options.ecophenes : FLORA_ECOPHENES;
  const lightDir = options.lightDir ?? [0.65, 0.35];
  const batchSize = clampInt(options.batchSize ?? 2, 1, 16);
  const { signal, onProgress } = options;

  const variants: GrownFloraVariant[] = [];
  const cleanup = () => {
    for (const v of variants) {
      v.tier0.dispose();
      v.tier1.dispose();
    }
    variants.length = 0;
  };

  const checkAbort = () => {
    if (!signal?.aborted) return;
    cleanup();
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  };

  checkAbort();
  for (let i = 0; i < count; i++) {
    checkAbort();
    const slotSeed = ((baseSeed * 977 + i * 131 + 17) % 65534) + 1;
    const eco = ecophenes[i % ecophenes.length];
    const slotDna = mutateFloraDna(baseDna, i === 0 ? spread * 0.25 : spread, slotSeed);
    const grown = growFloraVariant(slotDna, {
      index: i,
      seed: slotSeed,
      ecophene: eco,
      lightDir,
      quality: options.quality,
    });
    variants.push(grown);
    onProgress?.(i + 1, count, grown);
    if (i + 1 < count && (i + 1) % batchSize === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  checkAbort();

  const baseSet = makeVariantSet(species, variants);
  return {
    ...baseSet,
    pick(indices, opts) {
      return pickFloraVariants(baseSet, indices, opts);
    },
  };
}

/**
 * Pick a curated subset of variants from a grown pool into a portable `FloraVariantSet`.
 *
 * Ownership:
 * - When `disposeUnpicked` is false/omitted (default), picked geometries are cloned so disposing
 *   the returned set never invalidates the source `pool` (or vice versa).
 * - When `disposeUnpicked` is `true`, unpicked geometries in `pool` are disposed immediately and
 *   ownership of the picked geometries transfers to the returned `FloraVariantSet`.
 */
export function pickFloraVariants(
  pool: FloraVariantPool | FloraVariantSet,
  indices: readonly number[],
  options: { disposeUnpicked?: boolean } = {},
): FloraVariantSet {
  const unique: number[] = [];
  const seen = new Set<number>();
  for (const raw of indices) {
    const idx = Math.trunc(raw);
    if (!Number.isFinite(idx) || idx < 0 || idx >= pool.variants.length) {
      throw new Error(`Variant index ${raw} out of range 0..${pool.variants.length - 1}`);
    }
    if (!seen.has(idx)) {
      seen.add(idx);
      unique.push(idx);
    }
  }
  if (unique.length === 0) {
    throw new Error("pickFloraVariants requires at least 1 valid variant index");
  }

  const transfer = Boolean(options.disposeUnpicked);
  if (transfer) {
    for (let i = 0; i < pool.variants.length; i++) {
      if (!seen.has(i)) {
        pool.variants[i].tier0.dispose();
        pool.variants[i].tier1.dispose();
      }
    }
  }

  const picked = unique.map((idx, newIdx) => {
    const src = pool.variants[idx];
    return {
      ...src,
      index: newIdx,
      tier0: transfer ? src.tier0 : src.tier0.clone(),
      tier1: transfer ? src.tier1 : src.tier1.clone(),
    };
  });
  return makeVariantSet(pool.species, picked);
}

/** Deterministically regrow a saved `FloraPoolRecipe` back into a GPU-ready `FloraVariantSet`. */
export function floraPoolFromRecipe(recipe: FloraPoolRecipe): FloraVariantSet {
  if (!recipe || recipe.version !== 1 || !Array.isArray(recipe.picked) || recipe.picked.length === 0) {
    throw new Error("Invalid FloraPoolRecipe: expected version 1 with non-empty picked[]");
  }
  const variants: GrownFloraVariant[] = recipe.picked.map((entry, idx) => {
    const dna = decodeFloraDna(entry.dna);
    dna.id = recipe.species.id;
    dna.name = recipe.species.name;
    dna.latin = recipe.species.latin;
    return growFloraVariant(dna, {
      index: idx,
      seed: entry.seed,
      ecophene: FLORA_ECOPHENES.includes(entry.ecophene) ? entry.ecophene : "open",
      exact: true,
    });
  });
  return makeVariantSet(recipe.species, variants);
}

/** Validate an imported JSON value as a `FloraPoolRecipe`. */
export function parseFloraPoolRecipe(
  value: unknown,
): { recipe: FloraPoolRecipe; error: null } | { recipe: null; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { recipe: null, error: "Pool recipe must be a JSON object" };
  }
  const obj = value as Record<string, unknown>;
  if (obj.version !== 1) {
    return { recipe: null, error: `Unsupported pool recipe version: ${String(obj.version)}` };
  }
  const spRead = parseFloraSpecies(obj.species);
  if (spRead.error !== null) {
    return { recipe: null, error: `Invalid pool recipe species: ${spRead.error}` };
  }
  if (!Array.isArray(obj.picked) || obj.picked.length === 0 || obj.picked.length > 31) {
    return { recipe: null, error: "Pool recipe picked must be an array of 1..31 entries" };
  }
  const entries: FloraPoolEntryRecipe[] = [];
  for (let i = 0; i < obj.picked.length; i++) {
    const raw = obj.picked[i];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { recipe: null, error: `Pool entry ${i} is not an object` };
    }
    const r = raw as Record<string, unknown>;
    if (typeof r.dna !== "string") {
      return { recipe: null, error: `Pool entry ${i} is missing dna string` };
    }
    try {
      decodeFloraDna(r.dna);
    } catch (e) {
      return { recipe: null, error: `Pool entry ${i} invalid DNA: ${e instanceof Error ? e.message : String(e)}` };
    }
    const eco = typeof r.ecophene === "string" && (FLORA_ECOPHENES as readonly string[]).includes(r.ecophene)
      ? (r.ecophene as FloraEcophene)
      : "open";
    const seed = typeof r.seed === "number" && Number.isFinite(r.seed) ? Math.max(1, Math.round(r.seed)) : i + 1;
    entries.push({ index: i, ecophene: eco, seed, dna: r.dna.trim() });
  }
  return {
    recipe: { version: 1, species: spRead.species[0], picked: entries },
    error: null,
  };
}
