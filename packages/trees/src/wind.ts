// Pipe-model Skeletal Dynamic Wind & Local-Force Solver for `webgpu-trees`.
// Derives Simulation Groups directly from `GrownTree.skeleton` and solves coupled trunk/bough/whip/frond
// second-order spring-dampers packed into the tail of `treeFrameAttr` (zero extra vertex storage buffers).

import type * as THREE from "three/webgpu";
import { Fn, If, clamp, cos, float, length, max, select, sin, smoothstep, vec2, vec3 } from "three/tsl";
import { type TreeSpecies } from "./species.ts";
import { type GrownTree } from "./tree.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export type WindForceKind = "radial" | "vortex" | "directional";

export interface WindForce {
  id?: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  strength: number;
  kind?: WindForceKind;
  dirX?: number;
  dirZ?: number;
}

export const MAX_WIND_FORCES = 8;
export const TREE_AMBIENT_SLOTS = 16;
export const TREE_PROMOTED_SLOTS = 256;
/** vec4s per bone slot: [trunkBX, trunkBZ, trunkVX, trunkVZ], [limbBX, limbBZ, limbVX, limbVZ], [flutterVal, flutterPhase, gustNow, ownerKey]. */
export const TREE_BONE_VEC4_STRIDE = 3;

export const GUST_WAVELENGTH_M = (Math.PI * 2) / 0.24;
export const GUST_ADVECT_RATE = 0.32;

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
}

/**
 * Derive pipe-model Simulation Group frequencies and drag ratios from `GrownTree.skeleton` and `TreeSpecies`.
 * Taller/slender trunks & palms swing slowly with larger whip; thick-boled or stiff trees oscillate faster and stiffer.
 */
export function computeVariantWindRig(tree: GrownTree, species: TreeSpecies): VariantWindRig {
  const sk = tree.skeleton;
  const h = Math.max(tree.size.height, 0.5);
  const r0 = Math.max(sk.radius[0] || tree.size.trunkRadius || h * 0.025, 0.015);
  const palm = tree.palm || species.architecture === "palm" ? 1 : 0;
  const youngFlex = 0.68 + 0.32 * Math.min(1, Math.max(0, (h - 3.5) / 7.5));
  const stiffTrunk = species.stiffness * (palm ? 1 : youngFlex);

  // Euler-Bernoulli slender beam scaling (`r0 / h^1.4`) blended with species stiffness.
  const slender = Math.min(1.6, Math.max(0.35, (r0 / Math.pow(h, 1.35)) * 28));
  const omegaTrunk = palm
    ? 2.4 + species.stiffness * 1.1
    : Math.min(8.8, Math.max(2.6, (3.2 + species.stiffness * 3.4) * (0.72 + 0.28 * slender)));
  const zetaTrunk = palm ? 0.16 : 0.22;
  const dragTrunk = 0.055 * (1 - stiffTrunk * 0.82) * (1 + palm * 0.85);
  const maxTrunkRad = palm ? 0.26 : 0.18;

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
  const zetaLimb = 0.17;
  const dragLimb = 0.068 * (1 - stiffTrunk * 0.52);
  const maxLimbRad = 0.34;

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
    const kindCode = f.kind === "vortex" ? 1 : f.kind === "directional" ? 2 : 0;
    const dl = Math.hypot(f.dirX ?? 0, f.dirZ ?? 0);
    const dx = dl > 1e-5 ? (f.dirX ?? 0) / dl : 1;
    const dz = dl > 1e-5 ? (f.dirZ ?? 0) / dl : 0;
    const base = i * 8;
    outVec4s[base + 0] = f.x;
    outVec4s[base + 1] = f.y;
    outVec4s[base + 2] = f.z;
    outVec4s[base + 3] = Math.max(f.radius, 0);
    outVec4s[base + 4] = dx;
    outVec4s[base + 5] = dz;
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
  const pressure = Math.min(1.4, (0.008 + windSpeed * 0.032 + (windSpeed * windSpeed) / 115) * 4.5);
  const gustDrive = 0.55 + gustVal * 0.48;
  const rawTX = (windDirX * pressure * gustDrive * rig.dragTrunk * 5.0 * shelter) + localFX * rig.dragTrunk * 1.4;
  const rawTZ = (windDirZ * pressure * gustDrive * rig.dragTrunk * 5.0 * shelter) + localFZ * rig.dragTrunk * 1.4;
  const tLen = Math.hypot(rawTX, rawTZ);
  const tScale = tLen > rig.maxTrunkRad && tLen > 1e-6 ? rig.maxTrunkRad / tLen : 1;
  const tx = rawTX * tScale;
  const tz = rawTZ * tScale;

  const rawLX = (windDirX * pressure * (0.45 + gustVal * 0.65) * rig.dragLimb * 4.2 * shelter) + localFX * rig.dragLimb * 1.8;
  const rawLZ = (windDirZ * pressure * (0.45 + gustVal * 0.65) * rig.dragLimb * 4.2 * shelter) + localFZ * rig.dragLimb * 1.8;
  const lLen = Math.hypot(rawLX, rawLZ);
  const lScale = lLen > rig.maxLimbRad && lLen > 1e-6 ? rig.maxLimbRad / lLen : 1;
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
  const fAmp = rig.flutterAmp * Math.min(1.4, Math.max(0.08, speedEff / 5));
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

// --- TSL GPU Helpers ---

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
          If(radius.greaterThan(1e-4).and(dist.lessThan(radius)), () => {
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
