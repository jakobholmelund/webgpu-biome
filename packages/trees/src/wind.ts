// Pipe-model Skeletal Dynamic Wind & Local-Force Solver for `webgpu-trees`.
// Derives Simulation Groups directly from `GrownTree.skeleton` and solves coupled trunk/bough/whip/frond
// second-order spring-dampers packed into the tail of `treeFrameAttr` (zero extra vertex storage buffers).

import type * as THREE from "three/webgpu";
import { Fn, If, atan, clamp, cos, cross, float, length, log2, mat3, max, min, pow, select, sin, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import { type TreeSpecies } from "./species.ts";
import { type GrownTree } from "./tree.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export type WindForceKind = "radial" | "vortex" | "directional" | "capsule" | "impulse";

export interface WindForce {
  id?: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  strength: number;
  kind?: WindForceKind;
  dirX?: number;
  dirY?: number;
  dirZ?: number;
  /** Vertical capsule span above `y` in metres for `"capsule"` (default `radius * 1.5`). */
  height?: number;
}

export const MAX_WIND_FORCES = 8;
export const TREE_AMBIENT_SLOTS = 16;
export const TREE_PROMOTED_SLOTS = 256;
/** vec4s per bone slot: [trunkBX, trunkBZ, trunkVX, trunkVZ], [limbBX, limbBZ, limbVX, limbVZ], [flutterVal, flutterPhase, gustNow, ownerKey]. */
export const TREE_BONE_VEC4_STRIDE = 3;

export const GUST_WAVELENGTH_M = (Math.PI * 2) / 0.24;
export const GUST_ADVECT_RATE = 0.32;
export const TREE_WIND_Z0 = 0.05;
export const LN_10_Z0 = Math.log(10 / TREE_WIND_Z0);
export const LOG2_10_Z0 = Math.log2(10 / TREE_WIND_Z0);

const clampCpu = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Logarithmic boundary-layer wind speed ratio `U(z) / U(10 m)` for open aerodynamic roughness `z0 = 0.05 m`. */
export function evalWindHeightProfileCpu(zM: number): number {
  return clampCpu(Math.log(Math.max(zM, 0.25) / TREE_WIND_Z0) / LN_10_Z0, 0.35, 1.18);
}

/**
 * Aerodynamic dynamic pressure `q(U)` normalized near 1.0 at `10 m/s`:
 * quadratic at low/moderate speeds, easing toward `~U^1.35` via Vogel crown reconfiguration above `~11 m/s`,
 * with a gentle C1 rational storm attenuation only above `25 m/s`.
 */
export function evalAeroPressureCpu(uLocal: number): number {
  const u = Math.max(0, uLocal);
  const over25 = Math.max(u - 25, 0);
  const uEff = Math.min(u, 25) + (over25 * 12) / (12 + over25);
  const u10 = uEff * 0.1;
  return (u10 * u10 * 1.233) / Math.pow(1 + (uEff / 11) * (uEff / 11), 0.325);
}

/** Gust-dominated turbulent forcing (Cardona & Dabiri, Flow 2022): small steady mean lean, swing carried by gusts. */
export function evalGustDriveCpu(gustEnv: number): number {
  const uInst = Math.max(0.14, 0.54 + 0.62 * gustEnv);
  return uInst * uInst;
}

/** Advected gust phase rate (rad/s) keeping peak gust energy near natural trunk frequencies up to 24 m/s. */
export function evalGustPhaseRateCpu(windSpeed: number): number {
  return 0.42 + 0.085 * Math.min(Math.max(windSpeed, 0), 24);
}

export interface VariantWindRig {
  omegaTrunk: number;
  zetaTrunk: number;
  dragTrunk: number;
  maxTrunkRad: number;
  omegaLimb: number;
  zetaLimb: number;
  dragLimb: number;
  maxLimbRad: number;
  flutterBaseHz: number;
  flutterSlopeHz: number;
  flutterAmp: number;
  palm: number;
  stiffness: number;
  meanLimbLen: number;
  crownZ: number;
  isConifer: number;
}

/**
 * Derive pipe-model Simulation Group frequencies and drag ratios from `GrownTree.skeleton` and `TreeSpecies`.
 * Calibrated to Flesch & Wilson (1999), Moore & Maguire (2004), and Hallam, James & Spencer (2013).
 */
export function computeVariantWindRig(tree: GrownTree, species: TreeSpecies): VariantWindRig {
  const sk = tree.skeleton;
  const h = Math.max(tree.size.height, 0.5);
  const dbhR = Math.max(tree.size.trunkRadius || (sk.radius[0] || h * 0.028) * 0.72, 0.015);
  const palm = tree.palm || species.architecture === "palm" ? 1 : 0;
  const isConifer = species.architecture === "conifer" ? 1 : 0;

  // Euler-Bernoulli slenderness using DBH stem radius (`h / (dbhR * 30)`).
  const geomSlender = clampCpu(h / (dbhR * 30), 0.55, 2.0);
  const omegaTrunk = palm
    ? clampCpu(3.5 / Math.pow(geomSlender, 0.62), 2.1, 4.3)
    : isConifer
      ? clampCpu(3.35 / Math.pow(geomSlender, 0.55), 2.1, 4.6)
      : clampCpu((3.1 + species.stiffness * 1.9) / Math.pow(geomSlender, 0.48), 2.5, 6.2);
  const zetaTrunk = palm ? 0.14 : isConifer ? 0.12 : 0.17 + species.stiffness * 0.06;
  const flexTrunk = (palm ? 0.9 : 1.0) * Math.pow(geomSlender, 0.52) * (1 - species.stiffness * (palm ? 0.42 : 0.52));
  const dragTrunk = 0.03 * flexTrunk;
  const maxTrunkRad = palm ? 0.12 : 0.085;

  // Measure average order-1 scaffold limb span from skeleton.
  let limbSum = 0;
  let limbCount = 0;
  for (let i = 0; i < sk.count; i++) {
    if (sk.order[i] === 1 && sk.limb[i] >= 0 && sk.limb[i] !== i) {
      const l = sk.limb[i];
      limbSum += Math.hypot(sk.x[i] - sk.x[l], sk.y[i] - sk.y[l], sk.z[i] - sk.z[l]);
      limbCount++;
    }
  }
  const meanLimbLen = limbCount > 0 ? limbSum / limbCount : Math.max(tree.size.crownRadius * 0.6, 0.4);
  const omegaLimb = Math.min(14.5, omegaTrunk * 1.85);
  const zetaLimb = isConifer ? 0.14 : 0.18;
  const dragLimb = (palm ? 0.115 : 0.052) * (0.62 + (1 - species.stiffness) * 0.68);
  const maxLimbRad = palm ? 0.38 : 0.18;
  const crownZ = tree.size.crownBase + (h - tree.size.crownBase) * 0.58;

  return {
    omegaTrunk,
    zetaTrunk,
    dragTrunk,
    maxTrunkRad,
    omegaLimb,
    zetaLimb,
    dragLimb,
    maxLimbRad,
    flutterBaseHz: 2.2 + (1 - species.stiffness) * 0.7,
    flutterSlopeHz: 0.35,
    flutterAmp: 0.035 * (1 - species.stiffness * 0.45),
    palm,
    stiffness: species.stiffness,
    meanLimbLen,
    crownZ,
    isConifer,
  };
}

/** Canonical harmonically commensurate gust spectrum — bit-exact with `webgpu-flora` & `webgpu-grass`. */
export function evalGustEnvelopeCpu(phaseRad: number, seed01 = 0): number {
  const p = phaseRad - seed01 * 0.45;
  return (
    Math.sin(p) * 0.62 +
    Math.sin(p * 2.0 + 0.92 + seed01 * 1.7) * 0.26 +
    Math.sin(p * 3.0 + 2.15 - seed01 * 1.1) * 0.12
  );
}

/** Continuous gust phase coordinate at world `(x, z)` and accumulated `gustPhase`. */
export function evalWorldGustPhaseCpu(x: number, z: number, dirX: number, dirZ: number, gustPhase: number): number {
  const len = Math.hypot(dirX, dirZ) || 1;
  const wx = dirX / len;
  const wz = dirZ / len;
  const perpX = -wz;
  const perpZ = wx;
  const along = x * wx + z * wz;
  const cross = x * perpX + z * perpZ;
  return along * 0.24 + Math.sin(cross * 0.13) * 0.38 - gustPhase;
}

export function wrapUnitPhaseCpu(phaseRad: number): number {
  const u = phaseRad / (Math.PI * 2);
  return u - Math.floor(u);
}

export function packWindForces(forces: readonly WindForce[] | null | undefined, outVec4s: Float32Array): number {
  const list = forces ?? [];
  const count = Math.min(list.length, MAX_WIND_FORCES);
  outVec4s.fill(0);
  for (let i = 0; i < count; i++) {
    const f = list[i];
    let kindCode = f.kind === "vortex" ? 1 : f.kind === "directional" ? 2 : 0;
    let p4 = 1;
    let p5 = 0;
    if (f.kind === "capsule") {
      kindCode = 3;
      p4 = Math.max(0.01, f.height ?? f.radius * 1.5);
      p5 = 0;
    } else if (f.kind === "impulse") {
      const dx = f.dirX ?? 0;
      const dy = f.dirY ?? 0;
      const dz = f.dirZ ?? 1;
      const dl = Math.hypot(dx, dy, dz);
      const ux = dl > 1e-5 ? dx / dl : 0;
      const uy = dl > 1e-5 ? dy / dl : 0;
      const uz = dl > 1e-5 ? dz / dl : 1;
      kindCode = 4 + clampCpu(uy, -0.95, 0.95) * 0.4;
      p4 = ux;
      p5 = uz;
    } else {
      const dl = Math.hypot(f.dirX ?? 0, f.dirZ ?? 0);
      p4 = dl > 1e-5 ? (f.dirX ?? 0) / dl : 1;
      p5 = dl > 1e-5 ? (f.dirZ ?? 0) / dl : 0;
    }
    const base = i * 8;
    outVec4s[base + 0] = f.x;
    outVec4s[base + 1] = f.y;
    outVec4s[base + 2] = f.z;
    outVec4s[base + 3] = Math.max(f.radius, 0);
    outVec4s[base + 4] = p4;
    outVec4s[base + 5] = p5;
    outVec4s[base + 6] = f.strength;
    outVec4s[base + 7] = kindCode;
  }
  return count;
}

export function evalLocalForcesCpu(x: number, z: number, forces: readonly WindForce[]): { fx: number; fz: number; weight: number } {
  let fx = 0;
  let fz = 0;
  let maxW = 0;
  for (let i = 0; i < Math.min(forces.length, MAX_WIND_FORCES); i++) {
    const f = forces[i];
    if (f.kind === "capsule" || f.kind === "impulse") continue;
    if (!(f.radius > 1e-4) || Math.abs(f.strength) < 1e-6) continue;
    const dx = x - f.x;
    const dz = z - f.z;
    const d = Math.hypot(dx, dz);
    if (d >= f.radius) continue;
    const t = 1 - d / f.radius;
    const falloff = t * t * (3 - 2 * t);
    const invD = 1 / Math.max(d, 0.08);
    const rx = dx * invD;
    const rz = dz * invD;
    let ux = rx;
    let uz = rz;
    if (f.kind === "vortex") {
      ux = -rz * 0.92 + rx * 0.25;
      uz = rx * 0.92 + rz * 0.25;
    } else if (f.kind === "directional") {
      const dl = Math.hypot(f.dirX ?? 0, f.dirZ ?? 0) || 1;
      ux = (f.dirX ?? 1) / dl;
      uz = (f.dirZ ?? 0) / dl;
    }
    const amp = f.strength * falloff;
    fx += ux * amp;
    fz += uz * amp;
    if (falloff > maxW) maxW = falloff;
  }
  return { fx, fz, weight: maxW };
}

/**
 * Evaluate 3D bone-level contact push-capsules (`"capsule"`) and directional 3D impulses (`"impulse"`)
 * at world point `(px, py, pz)`.
 */
export function evalBoneContactForcesCpu(
  px: number,
  py: number,
  pz: number,
  forces: readonly WindForce[],
): { fx: number; fy: number; fz: number } {
  let fx = 0;
  let fy = 0;
  let fz = 0;
  for (let i = 0; i < Math.min(forces.length, MAX_WIND_FORCES); i++) {
    const f = forces[i];
    if (!(f.radius > 1e-4) || Math.abs(f.strength) < 1e-6) continue;
    if (f.kind === "capsule") {
      const h = Math.max(0.01, f.height ?? f.radius * 1.5);
      const cy = clampCpu(py, f.y, f.y + h);
      const dx = px - f.x;
      const dy = py - cy;
      const dz = pz - f.z;
      const d = Math.hypot(dx, dy, dz);
      if (d >= f.radius) continue;
      const t = 1 - d / f.radius;
      const falloff = t * t * (3 - 2 * t);
      const invD = 1 / Math.max(d, 0.08);
      const amp = f.strength * falloff;
      fx += dx * invD * amp;
      fy += dy * invD * amp;
      fz += dz * invD * amp;
    } else if (f.kind === "impulse") {
      const dx = px - f.x;
      const dy = py - f.y;
      const dz = pz - f.z;
      const d = Math.hypot(dx, dy, dz);
      if (d >= f.radius) continue;
      const t = 1 - d / f.radius;
      const falloff = t * t * (3 - 2 * t);
      const dirX = f.dirX ?? 0;
      const dirY = f.dirY ?? 0;
      const dirZ = f.dirZ ?? 1;
      const dl = Math.hypot(dirX, dirY, dirZ);
      const ux = dl > 1e-5 ? dirX / dl : 0;
      const uy = dl > 1e-5 ? dirY / dl : 0;
      const uz = dl > 1e-5 ? dirZ / dl : 1;
      const amp = f.strength * falloff;
      fx += ux * amp;
      fy += uy * amp;
      fz += uz * amp;
    }
  }
  return { fx, fy, fz };
}

export interface TreeBoneSpringState {
  trunkBX: number;
  trunkBZ: number;
  trunkVX: number;
  trunkVZ: number;
  limbBX: number;
  limbBZ: number;
  limbVX: number;
  limbVZ: number;
  flutterVal: number;
  flutterPhase: number;
  gustNow: number;
}

/** Step one tree bone pair (trunk + coupled scaffold limb) by `dt` s with 2 symplectic substeps. */
export function stepTreeBoneCpu(
  state: TreeBoneSpringState,
  rig: VariantWindRig,
  gustVal: number,
  windDirX: number,
  windDirZ: number,
  windSpeed: number,
  localFX: number,
  localFZ: number,
  shelter: number,
  dt: number,
  phaseSeed = 0,
): TreeBoneSpringState {
  const wLen = Math.hypot(windDirX, windDirZ) || 1;
  const wx = windDirX / wLen;
  const wz = windDirZ / wLen;
  const perpX = -wz;
  const perpZ = wx;
  const uLocal = Math.max(0, windSpeed) * evalWindHeightProfileCpu(rig.crownZ ?? 10);
  const pressure = evalAeroPressureCpu(uLocal);
  const gustDrive = evalGustDriveCpu(gustVal);
  const swayC = Math.sin(phaseSeed + gustVal * 1.7) * 0.18 * gustDrive;
  const fScaleT = 0.022 + rig.dragTrunk * 0.8;
  const rawTX = (wx * gustDrive + perpX * swayC) * pressure * rig.dragTrunk * shelter + localFX * fScaleT;
  const rawTZ = (wz * gustDrive + perpZ * swayC) * pressure * rig.dragTrunk * shelter + localFZ * fScaleT;
  const tLen = Math.hypot(rawTX, rawTZ);
  const tScale = tLen > 1e-6 ? 1 / (1 + tLen / Math.max(rig.maxTrunkRad, 0.005)) : 1;
  const tx = rawTX * tScale;
  const tz = rawTZ * tScale;

  const limbBase = Math.max(0.12, 0.5 + 0.66 * gustVal);
  const limbDrive = limbBase * limbBase;
  const fScaleL = 0.035 + rig.dragLimb * 0.9;
  const rawLX = wx * pressure * limbDrive * rig.dragLimb * shelter + localFX * fScaleL;
  const rawLZ = wz * pressure * limbDrive * rig.dragLimb * shelter + localFZ * fScaleL;
  const lLen = Math.hypot(rawLX, rawLZ);
  const lScale = lLen > 1e-6 ? 1 / (1 + lLen / Math.max(rig.maxLimbRad, 0.005)) : 1;
  const lx = rawLX * lScale;
  const lz = rawLZ * lScale;

  if (dt <= 0) {
    return {
      trunkBX: tx,
      trunkBZ: tz,
      trunkVX: 0,
      trunkVZ: 0,
      limbBX: lx,
      limbBZ: lz,
      limbVX: 0,
      limbVZ: 0,
      flutterVal: 0,
      flutterPhase: phaseSeed,
      gustNow: gustDrive,
    };
  }

  let tbx = state.trunkBX;
  let tbz = state.trunkBZ;
  let tvx = state.trunkVX;
  let tvz = state.trunkVZ;
  let lbx = state.limbBX;
  let lbz = state.limbBZ;
  let lvx = state.limbVX;
  let lvz = state.limbVZ;

  const cDt = Math.min(dt, 0.05);
  const h = cDt * 0.5;
  const wT2 = rig.omegaTrunk * rig.omegaTrunk;
  const dT = 2 * rig.zetaTrunk * rig.omegaTrunk;
  const wL2 = rig.omegaLimb * rig.omegaLimb;
  const dL = 2 * rig.zetaLimb * rig.omegaLimb;

  for (let s = 0; s < 2; s++) {
    const tax = wT2 * (tx - tbx) - dT * tvx;
    const taz = wT2 * (tz - tbz) - dT * tvz;
    tvx += tax * h;
    tvz += taz * h;
    tbx += tvx * h;
    tbz += tvz * h;

    // Couple base trunk acceleration (-0.18 * tax) into child limbs for inertial whip.
    const lax = wL2 * (lx - lbx) - dL * lvx - tax * 0.18;
    const laz = wL2 * (lz - lbz) - dL * lvz - taz * 0.18;
    lvx += lax * h;
    lvz += laz * h;
    lbx += lvx * h;
    lbz += lvz * h;
  }

  const speedEff = Math.min(Math.hypot(tvx, tvz) * 2.5 + windSpeed, 20);
  const freqHz = rig.flutterBaseHz + rig.flutterSlopeHz * speedEff;
  const nextPhase = (state.flutterPhase + Math.PI * 2 * freqHz * cDt) % (Math.PI * 200);
  const windGate = clampCpu((speedEff - 0.15) / 5.05, 0, 1);
  const fAmp = rig.flutterAmp * windGate * (1 + Math.max(0, speedEff - 5.2) * 0.045);
  return {
    trunkBX: tbx,
    trunkBZ: tbz,
    trunkVX: tvx,
    trunkVZ: tvz,
    limbBX: lbx,
    limbBZ: lbz,
    limbVX: lvx,
    limbVZ: lvz,
    flutterVal: Math.sin(nextPhase + phaseSeed) * fAmp,
    flutterPhase: nextPhase,
    gustNow: gustDrive,
  };
}

/** Rotate vector `(rx, ry, rz)` around horizontal axis perpendicular to `(bx, bz)` and return displacement `[dx, dy, dz]`. */
export function rotateTreeArmDispCpu(rx: number, ry: number, rz: number, bx: number, bz: number): [number, number, number] {
  const ang = Math.hypot(bx, bz);
  if (ang < 1e-6) return [0, 0, 0];
  const kx = bx / ang;
  const kz = bz / ang;
  const c = Math.cos(ang);
  const sn = Math.sin(ang);
  const dotR = rx * kx + rz * kz;
  const outX = rx + (dotR * (c - 1) + ry * sn) * kx;
  const outY = ry * c - dotR * sn;
  const outZ = rz + (dotR * (c - 1) + ry * sn) * kz;
  return [outX - rx, outY - ry, outZ - rz];
}

/** Singularity-free orthonormal basis `(e1, e2)` perpendicular to bone vector `(bx, by, bz)`. */
export function boneSwingBasisCpu(
  bx: number,
  by: number,
  bz: number,
): [e1x: number, e1y: number, e1z: number, e2x: number, e2y: number, e2z: number, len: number] {
  const len = Math.hypot(bx, by, bz);
  if (len < 1e-6) return [0, 0, -1, 1, 0, 0, 0];
  const invL = 1 / len;
  const ux = bx * invL;
  const uy = by * invL;
  const uz = bz * invL;
  const s = uz >= 0 ? 1 : -1;
  const a = -1 / (s + uz);
  const b = ux * uy * a;
  return [b, s + uy * uy * a, -uy, 1 + s * ux * ux * a, s * b, -s * ux, len];
}

/** Rodrigues 3D rotation displacement `(R(omega) - I) * v` for vector `v` and rotation vector `omega`. */
export function rotateVec3DispCpu(
  vx: number,
  vy: number,
  vz: number,
  ox: number,
  oy: number,
  oz: number,
): [number, number, number] {
  const ang = Math.hypot(ox, oy, oz);
  if (ang < 1e-6) return [0, 0, 0];
  const invA = 1 / ang;
  const kx = ox * invA;
  const ky = oy * invA;
  const kz = oz * invA;
  const tx = ky * vz - kz * vy;
  const ty = kz * vx - kx * vz;
  const tz = kx * vy - ky * vx;
  const sn = Math.sin(ang);
  const omc = 1 - Math.cos(ang);
  const ktx = ky * tz - kz * ty;
  const kty = kz * tx - kx * tz;
  const ktz = kx * ty - ky * tx;
  return [tx * sn + ktx * omc, ty * sn + kty * omc, tz * sn + ktz * omc];
}

/** Compose parent 3D rotation vector `p` with local 3D rotation vector `d` via unit quaternions (`R(p) * R(d)`). */
export function composeRotVecCpu(
  px: number,
  py: number,
  pz: number,
  dx: number,
  dy: number,
  dz: number,
): [number, number, number] {
  const pa = Math.hypot(px, py, pz);
  const da = Math.hypot(dx, dy, dz);
  if (pa < 1e-6) return [dx, dy, dz];
  if (da < 1e-6) return [px, py, pz];
  const pk = Math.sin(0.5 * pa) / pa;
  const pqx = px * pk;
  const pqy = py * pk;
  const pqz = pz * pk;
  const pqw = Math.cos(0.5 * pa);
  const dk = Math.sin(0.5 * da) / da;
  const dqx = dx * dk;
  const dqy = dy * dk;
  const dqz = dz * dk;
  const dqw = Math.cos(0.5 * da);

  let qx = pqw * dqx + pqx * dqw + pqy * dqz - pqz * dqy;
  let qy = pqw * dqy - pqx * dqz + pqy * dqw + pqz * dqx;
  let qz = pqw * dqz + pqx * dqy - pqy * dqx + pqz * dqw;
  let qw = pqw * dqw - pqx * dqx - pqy * dqy - pqz * dqz;
  if (qw < 0) {
    qx = -qx;
    qy = -qy;
    qz = -qz;
    qw = -qw;
  }
  const sh = Math.hypot(qx, qy, qz);
  const scale = sh > 1e-5 ? (2 * Math.atan2(sh, qw)) / sh : 2;
  return [qx * scale, qy * scale, qz * scale];
}

export const PROMOTED_BLEND_TAU = 0.3;
export const PROMOTED_ENTER_DIST = 42.0;
export const PROMOTED_EXIT_DIST = 43.5;

export interface PromotedSlotBounds {
  cx: Float32Array;
  cy: Float32Array;
  cz: Float32Array;
  radius: Float32Array;
  heightScale: Float32Array;
  /** Which trees may be promoted (non-zero): left out, all of them. */
  shown?: Uint8Array | Uint32Array;
}

export interface PromotedSlotUpdateInput {
  camX: number;
  camY: number;
  camZ: number;
  planes?: Float32Array;
  forceData?: Float32Array;
  forceCount?: number;
  dt: number;
  instant?: boolean;
}

export interface PromotedSlotAllocator {
  readonly maxSlots: number;
  readonly treeCount: number;
  readonly slotOwner: Int32Array;
  readonly slotBlend: Float32Array;
  readonly slotSmoothBlend: Float32Array;
  readonly slotHeightScale: Float32Array;
  readonly slotWanted: Uint8Array;
  readonly treeSlot: Int16Array;
  update(bounds: PromotedSlotBounds, input: PromotedSlotUpdateInput): void;
}

/**
 * Collision-free, hysteresis-stabilized allocator for promoted near-tree bone simulation slots.
 * Owners retain their exact slot while wanted, drop with a 1.5 m distance hysteresis + 0.30 s fade-out,
 * and free slots go deterministically to the nearest wanted trees (sorted by frustum priority and distance).
 */
export function createPromotedSlotAllocator(maxSlots: number, treeCount: number): PromotedSlotAllocator {
  const N = Math.max(0, treeCount);
  const M = Math.max(1, maxSlots);
  const slotOwner = new Int32Array(M).fill(-1);
  const slotBlend = new Float32Array(M);
  const slotSmoothBlend = new Float32Array(M);
  const slotHeightScale = new Float32Array(M).fill(1);
  const slotWanted = new Uint8Array(M);
  const treeSlot = new Int16Array(Math.max(1, N)).fill(-1);

  const wasWanted = new Uint8Array(Math.max(1, N));
  const inTop = new Uint8Array(Math.max(1, N));
  const candIds = new Int32Array(Math.max(1, N));
  const candOrder = new Int32Array(Math.max(1, N));
  const candScore = new Float32Array(Math.max(1, N));
  const topIds = new Int32Array(M);

  const sortCands = (lo: number, hi: number): void => {
    if (lo >= hi) return;
    if (hi - lo < 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const key = candOrder[i];
        const ks = candScore[key];
        const kid = candIds[key];
        let j = i - 1;
        while (j >= lo) {
          const cur = candOrder[j];
          if (candScore[cur] < ks || (candScore[cur] === ks && candIds[cur] <= kid)) break;
          candOrder[j + 1] = cur;
          j--;
        }
        candOrder[j + 1] = key;
      }
      return;
    }
    const mid = (lo + hi) >> 1;
    const pivot = candOrder[mid];
    const ps = candScore[pivot];
    const pid = candIds[pivot];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (candScore[candOrder[i]] < ps || (candScore[candOrder[i]] === ps && candIds[candOrder[i]] < pid)) i++;
      while (candScore[candOrder[j]] > ps || (candScore[candOrder[j]] === ps && candIds[candOrder[j]] > pid)) j--;
      if (i <= j) {
        const t = candOrder[i];
        candOrder[i] = candOrder[j];
        candOrder[j] = t;
        i++;
        j--;
      }
    }
    if (lo < j) sortCands(lo, j);
    if (i < hi) sortCands(i, hi);
  };

  return {
    maxSlots: M,
    treeCount: N,
    slotOwner,
    slotBlend,
    slotSmoothBlend,
    slotHeightScale,
    slotWanted,
    treeSlot,
    update(bounds, input) {
      if (N === 0) return;
      const { camX, camY, camZ, planes, forceData, forceCount = 0, dt, instant = false } = input;
      const { cx, cy, cz, radius, heightScale, shown } = bounds;
      const stepDelta = Math.max(dt, 0) / PROMOTED_BLEND_TAU;

      inTop.fill(0);
      let topCount = 0;

      if (N <= M) {
        for (let i = 0; i < N; i++) {
          if (shown && !shown[i]) continue;
          inTop[i] = 1;
          topIds[topCount++] = i;
        }
      } else {
        const fLim = Math.min(forceCount, MAX_WIND_FORCES);
        let candCount = 0;
        for (let i = 0; i < N; i++) {
          if (shown && !shown[i]) continue;
          const tx = cx[i];
          const ty = cy[i];
          const tz = cz[i];
          const dx = tx - camX;
          const dy = ty - camY;
          const dz = tz - camZ;
          const dist = Math.hypot(dx, dy, dz);

          let forceW = 0;
          if (forceData && fLim > 0) {
            for (let f = 0; f < fLim; f++) {
              const fb = f * 8;
              const rad = forceData[fb + 3];
              const str = forceData[fb + 6];
              if (rad <= 1e-4 || Math.abs(str) < 1e-6) continue;
              const fd = Math.hypot(tx - forceData[fb], tz - forceData[fb + 2]);
              if (fd < rad) {
                const t = 1 - fd / rad;
                const fw = t * t * (3 - 2 * t);
                if (fw > forceW) forceW = fw;
              }
            }
          }

          const distCap = wasWanted[i] ? PROMOTED_EXIT_DIST : PROMOTED_ENTER_DIST;
          if (dist >= distCap && forceW <= 0.001) continue;

          let seen = 1;
          if (planes && planes.length >= 24) {
            const radNeg = -radius[i];
            for (let p = 0; p < 6; p++) {
              const pb = p * 4;
              if (planes[pb] * tx + planes[pb + 1] * ty + planes[pb + 2] * tz + planes[pb + 3] < radNeg) {
                seen = 0;
                break;
              }
            }
          }

          candIds[candCount] = i;
          candOrder[candCount] = candCount;
          candScore[candCount] = (seen ? dist : dist + 120) - forceW * 60 - (wasWanted[i] ? 1.0 : 0);
          candCount++;
        }

        if (candCount > 1) sortCands(0, candCount - 1);
        topCount = Math.min(candCount, M);
        for (let k = 0; k < topCount; k++) {
          const id = candIds[candOrder[k]];
          inTop[id] = 1;
          topIds[k] = id;
        }
      }

      wasWanted.fill(0);
      for (let k = 0; k < topCount; k++) wasWanted[topIds[k]] = 1;

      // Update existing slots: retain wanted owners and ramp up; demote unwanted owners smoothly over 0.30 s.
      for (let s = 0; s < M; s++) {
        const owner = slotOwner[s];
        if (owner < 0) {
          slotWanted[s] = 0;
          slotBlend[s] = 0;
          slotSmoothBlend[s] = 0;
          slotHeightScale[s] = 1;
          continue;
        }
        if (inTop[owner]) {
          slotWanted[s] = 1;
          slotBlend[s] = instant ? 1 : Math.min(1, slotBlend[s] + stepDelta);
          slotHeightScale[s] = heightScale[owner];
        } else {
          slotWanted[s] = 0;
          slotBlend[s] = instant ? 0 : Math.max(0, slotBlend[s] - stepDelta);
          if (slotBlend[s] <= 1e-4) {
            treeSlot[owner] = -1;
            slotOwner[s] = -1;
            slotBlend[s] = 0;
            slotSmoothBlend[s] = 0;
            slotHeightScale[s] = 1;
            continue;
          }
        }
        const b = slotBlend[s];
        slotSmoothBlend[s] = b * b * (3 - 2 * b);
      }

      // Assign free slots nearest-first to unowned wanted trees.
      let freeScan = 0;
      for (let k = 0; k < topCount; k++) {
        const id = topIds[k];
        if (treeSlot[id] >= 0) continue;
        while (freeScan < M && slotOwner[freeScan] >= 0) freeScan++;
        if (freeScan >= M) break;
        const s = freeScan++;
        slotOwner[s] = id;
        treeSlot[id] = s;
        slotWanted[s] = 1;
        const initB = instant ? 1 : Math.min(1, Math.max(stepDelta, 1 / 36));
        slotBlend[s] = initB;
        slotSmoothBlend[s] = initB * initB * (3 - 2 * initB);
        slotHeightScale[s] = heightScale[id];
      }
    },
  };
}

// --- TSL GPU Helpers ---

export const evalWindHeightProfileGpu = Fn(([zM]: [Float]) =>
  clamp(log2(max(zM, float(0.25)).mul(20.0)).div(LOG2_10_Z0), float(0.35), float(1.18)),
);

export const evalAeroPressureGpu = Fn(([uLocal]: [Float]) => {
  const u = max(uLocal, float(0));
  const over25 = max(u.sub(25.0), float(0));
  const uEff = min(u, float(25.0)).add(over25.mul(12.0).div(over25.add(12.0)));
  const u10 = uEff.mul(0.1);
  const u11 = uEff.div(11.0);
  return u10.mul(u10).mul(1.233).div(pow(float(1).add(u11.mul(u11)), float(0.325)));
});

export const evalGustDriveGpu = Fn(([gustEnv]: [Float]) => {
  const uInst = max(float(0.14), float(0.54).add(gustEnv.mul(0.62)));
  return uInst.mul(uInst);
});

export const evalGustEnvelopeGpu = Fn(([phaseRad, seed01]: [Float, Float]) => {
  const p = phaseRad.sub(seed01.mul(0.45));
  return sin(p)
    .mul(0.62)
    .add(sin(p.mul(2.0).add(0.92).add(seed01.mul(1.7))).mul(0.26))
    .add(sin(p.mul(3.0).add(2.15).sub(seed01.mul(1.1))).mul(0.12));
});

export const evalWorldGustPhaseGpu = Fn(([wx, wz, windDir, gustPhase]: [Float, Float, Vec2, Float]) => {
  const along = wx.mul(windDir.x).add(wz.mul(windDir.y));
  const cross = wz.mul(windDir.x).sub(wx.mul(windDir.y));
  return along.mul(0.24).add(sin(cross.mul(0.13)).mul(0.38)).sub(gustPhase);
});

export function buildEvalLocalForcesGpu(uForceCount: Float, uForceRows: readonly unknown[]) {
  return Fn(([wx, wz]: [Float, Float]) => {
    const fx = float(0).toVar();
    const fz = float(0).toVar();
    const maxW = float(0).toVar();
    If(uForceCount.greaterThan(0.5), () => {
      for (let i = 0; i < MAX_WIND_FORCES; i++) {
        If(float(i).lessThan(uForceCount), () => {
          const r0 = uForceRows[i * 2] as Vec4;
          const r1 = uForceRows[i * 2 + 1] as Vec4;
          const radius = r0.w;
          const strength = r1.z;
          const dx = wx.sub(r0.x);
          const dz = wz.sub(r0.z);
          const dist = length(vec2(dx, dz));
          If(radius.greaterThan(1e-4).and(dist.lessThan(radius)).and(r1.w.lessThan(2.5)), () => {
            const t = clamp(float(1).sub(dist.div(radius)), float(0), float(1));
            const falloff = smoothstep(float(0), float(1), t);
            const invD = float(1).div(max(dist, float(0.08)));
            const rx = dx.mul(invD);
            const rz = dz.mul(invD);
            const isVortex = r1.w.greaterThan(0.5).and(r1.w.lessThan(1.5));
            const isDir = r1.w.greaterThan(1.5);
            const vx = rz.negate().mul(0.92).add(rx.mul(0.25));
            const vz = rx.mul(0.92).add(rz.mul(0.25));
            const ux = select(isDir, r1.x, select(isVortex, vx, rx));
            const uz = select(isDir, r1.y, select(isVortex, vz, rz));
            const amp = strength.mul(falloff);
            fx.addAssign(ux.mul(amp));
            fz.addAssign(uz.mul(amp));
            maxW.assign(max(maxW, falloff));
          });
        });
      }
    });
    return vec3(fx, fz, maxW);
  });
}

/** TSL 3D per-bone contact push (`"capsule"`) and directional limb strike (`"impulse"`) force evaluator. */
export function buildEvalBoneContactForcesGpu(uForceCount: Float, uForceRows: readonly unknown[]) {
  return Fn(([wx, wy, wz]: [Float, Float, Float]) => {
    const outF = vec3(0, 0, 0).toVar();
    If(uForceCount.greaterThan(0.5), () => {
      for (let i = 0; i < MAX_WIND_FORCES; i++) {
        If(float(i).lessThan(uForceCount), () => {
          const r0 = uForceRows[i * 2] as Vec4;
          const r1 = uForceRows[i * 2 + 1] as Vec4;
          const radius = r0.w;
          const strength = r1.z;
          If(radius.greaterThan(1e-4).and(r1.w.greaterThan(2.5)), () => {
            const isCap = r1.w.lessThan(3.5);
            const capH = max(r1.x, float(0.01));
            const cy = select(isCap, clamp(wy, r0.y, r0.y.add(capH)), r0.y);
            const dVec = vec3(wx.sub(r0.x), wy.sub(cy), wz.sub(r0.z));
            const dist = length(dVec);
            If(dist.lessThan(radius), () => {
              const t = clamp(float(1).sub(dist.div(radius)), float(0), float(1));
              const falloff = smoothstep(float(0), float(1), t);
              const invD = float(1).div(max(dist, float(0.06)));
              const pushDir = dVec.mul(invD);
              const uy = clamp(r1.w.sub(4.0).div(0.4), float(-1), float(1));
              const impDir = vec3(r1.x, uy, r1.y).div(max(length(vec3(r1.x, uy, r1.y)), float(1e-5)));
              const dir = select(isCap, pushDir, impDir);
              outF.addAssign(dir.mul(strength.mul(falloff)));
            });
          });
        });
      }
    });
    return outF;
  });
}

/** Rotate vector `r` around horizontal axis perpendicular to `bVec` and return displacement `(r' - r)`. */
export const rotateTreeArmDispGpu = Fn(([r, bVec]: [Vec3, Vec2]) => {
  const ang = length(bVec);
  const invA = float(1).div(max(ang, float(1e-5)));
  const kx = bVec.x.mul(invA);
  const kz = bVec.y.mul(invA);
  const c = cos(ang);
  const sn = sin(ang);
  const mask = clamp(ang.mul(1e4), float(0), float(1));
  const dotR = r.x.mul(kx).add(r.z.mul(kz));
  const dx = dotR.mul(c.sub(1)).add(r.y.mul(sn)).mul(kx).mul(mask);
  const dy = r.y.mul(c).sub(dotR.mul(sn)).sub(r.y).mul(mask);
  const dz = dotR.mul(c.sub(1)).add(r.y.mul(sn)).mul(kz).mul(mask);
  return vec3(dx, dy, dz);
});

/** TSL orthonormal swing basis `(e1, e2)` + `(len, 0, 0)` packed as `mat3` for bone vector `B`. */
export const boneSwingBasisGpu = Fn(([bVec]: [Vec3]) => {
  const len = length(bVec);
  const invL = float(1).div(max(len, float(1e-5)));
  const u = bVec.mul(invL);
  const s = select(u.z.greaterThanEqual(0), float(1), float(-1));
  const a = float(-1).div(s.add(u.z));
  const b = u.x.mul(u.y).mul(a);
  const e1 = vec3(b, s.add(u.y.mul(u.y).mul(a)), u.y.negate());
  const e2 = vec3(float(1).add(s.mul(u.x).mul(u.x).mul(a)), s.mul(b), s.mul(u.x).negate());
  return mat3(e1, e2, vec3(len, 0, 0));
});

/** TSL 3D Rodrigues displacement `(R(omega) - I) * v`. */
export const rotateVec3DispGpu = Fn(([v, omega]: [Vec3, Vec3]) => {
  const ang = length(omega);
  const mask = clamp(ang.mul(1e4), float(0), float(1));
  const k = omega.div(max(ang, float(1e-5)));
  const t = cross(k, v);
  const sn = sin(ang);
  const omc = float(1).sub(cos(ang));
  return t.mul(sn).add(cross(k, t).mul(omc)).mul(mask);
});

/** Precompute Rodrigues axis/trig terms once from `omega` so rotating multiple vectors skips redundant `length`/`sin`/`cos`. */
export function makeRotVec3Gpu(omega: Vec3): (v: Vec3) => Vec3 {
  const ang = length(omega);
  const mask = clamp(ang.mul(1e4), float(0), float(1));
  const k = omega.div(max(ang, float(1e-5)));
  const sn = sin(ang).mul(mask);
  const omc = float(1).sub(cos(ang)).mul(mask);
  return (v: Vec3) => {
    const t = cross(k, v);
    return v.add(t.mul(sn)).add(cross(k, t).mul(omc));
  };
}

/** TSL 3D rotation-vector composition `log(exp(pOmega) * exp(dOmega))`. */
export const composeRotVecGpu = Fn(([pOmega, dOmega]: [Vec3, Vec3]) => {
  const pa = length(pOmega);
  const da = length(dOmega);
  const pk = select(pa.greaterThan(1e-5), sin(pa.mul(0.5)).div(max(pa, float(1e-5))), float(0.5));
  const dk = select(da.greaterThan(1e-5), sin(da.mul(0.5)).div(max(da, float(1e-5))), float(0.5));
  const pq = vec4(pOmega.mul(pk), cos(pa.mul(0.5)));
  const dq = vec4(dOmega.mul(dk), cos(da.mul(0.5)));
  const qx = pq.w.mul(dq.x).add(pq.x.mul(dq.w)).add(pq.y.mul(dq.z)).sub(pq.z.mul(dq.y));
  const qy = pq.w.mul(dq.y).sub(pq.x.mul(dq.z)).add(pq.y.mul(dq.w)).add(pq.z.mul(dq.x));
  const qz = pq.w.mul(dq.z).add(pq.x.mul(dq.y)).sub(pq.y.mul(dq.x)).add(pq.z.mul(dq.w));
  const qwRaw = pq.w.mul(dq.w).sub(pq.x.mul(dq.x)).sub(pq.y.mul(dq.y)).sub(pq.z.mul(dq.z));
  const flip = select(qwRaw.lessThan(0), float(-1), float(1));
  const qv = vec3(qx, qy, qz).mul(flip);
  const qw = qwRaw.mul(flip);
  const sh = length(qv);
  const scale = select(sh.greaterThan(1e-5), atan(sh, max(qw, float(1e-5))).mul(2.0).div(max(sh, float(1e-5))), float(2.0));
  return qv.mul(scale);
});
