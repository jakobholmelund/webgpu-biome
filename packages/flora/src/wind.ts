// Canonical UE 5.9-inspired Dynamic Wind kernel & Simulation Group solver for webgpu-flora:
// - Evaluates a shared travelling advected gust spectrum & local directional/radial/vortex forces
// - Solves a two-layer Sway (underdamped spring-damper) + Flutter (Strouhal vortex) model per archetype
// - Packs WindForce descriptors for GPU compute promotion (Shared Ambient Pool + Promoted Local-Force Pool)

import type * as THREE from "three/webgpu";
import {
  Fn,
  If,
  clamp,
  cos,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  normalize,
  select,
  sin,
  smoothstep,
  vec2,
  vec3,
} from "three/tsl";
import { FLORA_ARCHETYPES, type FloraArchetype } from "./species.ts";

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
export const FLORA_AMBIENT_SLOTS = 32;
export const FLORA_PROMOTED_SLOTS = 256;
export const FLORA_TOTAL_BONE_SLOTS = FLORA_ARCHETYPES.length * FLORA_AMBIENT_SLOTS + FLORA_PROMOTED_SLOTS;
export const FLORA_BONE_VEC4_STRIDE = 2;

/** Wavelength (m) of one full fundamental gust cycle along wind direction. */
export const GUST_WAVELENGTH_M = (Math.PI * 2) / 0.24;
/** Phase advance per metre-per-second when integrating uGustPhase = dt * max(speed, 0.5) * GUST_ADVECT_RATE. */
export const GUST_ADVECT_RATE = 0.32;

export interface FloraWindPreset {
  /** Undamped natural angular frequency (rad/s) — 0 for rigid archetypes. */
  omega0: number;
  /** Viscous damping ratio (zeta < 1 gives underdamped overshoot & rebound). */
  zeta: number;
  /** Drag susceptibility multiplier mapping wind pressure -> target bend angle (rad). */
  drag: number;
  /** Max bend angle clamp (radians) preserving botanical integrity in gales. */
  maxBendRad: number;
  /** Strouhal base flutter frequency (Hz) at low wind. */
  flutterBaseHz: number;
  /** Strouhal velocity slope (Hz per m/s). */
  flutterSlopeHz: number;
  /** Tip/edge flutter displacement gain (normalized plant units). */
  flutterAmp: number;
  /** Max skeletal bend gain (0 disables all motion cleanly). */
  maxBendScale: number;
  /** Hanging bell secondary pendulum gain (used by forb racemes). */
  bellPendulumGain: number;
}

export const FLORA_WIND_PRESETS: Record<FloraArchetype, FloraWindPreset> = {
  cushion: {
    omega0: 22.0,
    zeta: 0.34,
    drag: 0.14,
    maxBendRad: 0.18,
    flutterBaseHz: 1.4,
    flutterSlopeHz: 0.18,
    flutterAmp: 0.012,
    maxBendScale: 0.3,
    bellPendulumGain: 0.0,
  },
  rosette: {
    omega0: 7.4,
    zeta: 0.22,
    drag: 0.6,
    maxBendRad: 0.44,
    flutterBaseHz: 1.15,
    flutterSlopeHz: 0.2,
    flutterAmp: 0.028,
    maxBendScale: 0.8,
    bellPendulumGain: 0.0,
  },
  forb: {
    omega0: 10.5,
    zeta: 0.24,
    drag: 0.55,
    maxBendRad: 0.4,
    flutterBaseHz: 1.1,
    flutterSlopeHz: 0.18,
    flutterAmp: 0.022,
    maxBendScale: 0.72,
    bellPendulumGain: 0.45,
  },
  fungi: {
    omega0: 19.0,
    zeta: 0.48,
    drag: 0.06,
    maxBendRad: 0.06,
    flutterBaseHz: 1.0,
    flutterSlopeHz: 0.08,
    flutterAmp: 0.002,
    maxBendScale: 0.14,
    bellPendulumGain: 0.0,
  },
  deadwood: {
    omega0: 0,
    zeta: 1.0,
    drag: 0,
    maxBendRad: 0,
    flutterBaseHz: 0,
    flutterSlopeHz: 0,
    flutterAmp: 0,
    maxBendScale: 0,
    bellPendulumGain: 0,
  },
  bracket: {
    omega0: 0,
    zeta: 1.0,
    drag: 0,
    maxBendRad: 0,
    flutterBaseHz: 0,
    flutterSlopeHz: 0,
    flutterAmp: 0,
    maxBendScale: 0,
    bellPendulumGain: 0,
  },
  epiphyte: {
    omega0: 12.5,
    zeta: 0.25,
    drag: 0.68,
    maxBendRad: 0.5,
    flutterBaseHz: 1.3,
    flutterSlopeHz: 0.22,
    flutterAmp: 0.028,
    maxBendScale: 0.6,
    bellPendulumGain: 0.0,
  },
};

export function archetypeIndex(arch: FloraArchetype): number {
  return FLORA_ARCHETYPES.indexOf(arch);
}

/**
 * Canonical harmonically commensurate gust spectrum shared with trees, grass, and biome.
 * Strictly periodic over `2 * PI` phase so ambient wave bins wrap with zero seam across world space.
 */
export function evalGustEnvelopeCpu(phaseRad: number, seed01 = 0): number {
  const p = phaseRad - seed01 * 0.45;
  return (
    Math.sin(p) * 0.62 +
    Math.sin(p * 2.0 + 0.92 + seed01 * 1.7) * 0.26 +
    Math.sin(p * 3.0 + 2.15 - seed01 * 1.1) * 0.12
  );
}

/** Continuous gust phase coordinate at world `(x, z)` and accumulated `gustPhase`. */
export function evalWorldGustPhaseCpu(
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  gustPhase: number,
): number {
  const len = Math.hypot(dirX, dirZ) || 1;
  const wx = dirX / len;
  const wz = dirZ / len;
  const perpX = -wz;
  const perpZ = wx;
  const along = x * wx + z * wz;
  const cross = x * perpX + z * perpZ;
  return along * 0.24 + Math.sin(cross * 0.13) * 0.38 - gustPhase;
}

/** Smoothly wrap any phase into `[0, 2 * PI)` and return fractional `[0, 1)` bin coordinate. */
export function wrapUnitPhaseCpu(phaseRad: number): number {
  const u = phaseRad / (Math.PI * 2);
  return u - Math.floor(u);
}

/** Pack up to `MAX_WIND_FORCES` external forces into 2 `vec4` rows per slot:
 *  row0 = [x, y, z, radius], row1 = [dirX, dirZ, strength, kindCode (0=radial, 1=vortex, 2=directional)].
 */
export function packWindForces(
  forces: readonly WindForce[] | null | undefined,
  outVec4s: Float32Array,
): number {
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

/** CPU evaluator of the sum of active `WindForce` horizontal impulse vectors at `(x, z)`. */
export function evalLocalForcesCpu(
  x: number,
  z: number,
  forces: readonly WindForce[],
): { fx: number; fz: number; weight: number } {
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
      // Tangential swirl + slight inward/outward helical pull.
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

export interface BoneSpringState {
  bendX: number;
  bendZ: number;
  velX: number;
  velZ: number;
  flutterVal: number;
  flutterPhase: number;
  flutterAmp?: number;
}

/** Step one chain slot by `dt` seconds with 2 symplectic substeps (exact mirror of GPU `windStepPass`). */
export function stepBoneSpringCpu(
  state: BoneSpringState,
  preset: FloraWindPreset,
  targetX: number,
  targetZ: number,
  windSpeed: number,
  dt: number,
  phaseSeed = 0,
  isPromoted = false,
): BoneSpringState {
  if (preset.omega0 <= 0 || preset.maxBendScale <= 0) {
    return { bendX: 0, bendZ: 0, velX: 0, velZ: 0, flutterVal: 0, flutterPhase: 0, flutterAmp: 0 };
  }
  const maxR = preset.maxBendRad;
  const tLen = Math.hypot(targetX, targetZ);
  const clampScale = tLen > maxR && tLen > 1e-6 ? maxR / tLen : 1;
  const tx = targetX * clampScale;
  const tz = targetZ * clampScale;

  if (dt <= 0) {
    return {
      bendX: tx,
      bendZ: tz,
      velX: 0,
      velZ: 0,
      flutterVal: 0,
      flutterPhase: phaseSeed,
      flutterAmp: 0,
    };
  }

  let bx = state.bendX;
  let bz = state.bendZ;
  let vx = state.velX;
  let vz = state.velZ;
  const clampedDt = Math.min(dt, 0.05);
  const substeps = 2;
  const h = clampedDt / substeps;
  const w2 = preset.omega0 * preset.omega0;
  const damp = 2 * preset.zeta * preset.omega0;

  for (let s = 0; s < substeps; s++) {
    const ax = w2 * (tx - bx) - damp * vx;
    const az = w2 * (tz - bz) - damp * vz;
    vx += ax * h;
    vz += az * h;
    bx += vx * h;
    bz += vz * h;
  }

  const bLen = Math.hypot(bx, bz);
  if (bLen > maxR && bLen > 1e-6) {
    const sc = maxR / bLen;
    bx *= sc;
    bz *= sc;
    vx *= 0.5;
    vz *= 0.5;
  }

  const speedEff = Math.min(Math.hypot(vx, vz) * 1.4 + windSpeed, 20);
  const phaseSpeed = isPromoted ? speedEff : Math.min(Math.max(windSpeed, 0), 20);
  const freqHz = preset.flutterBaseHz + preset.flutterSlopeHz * phaseSpeed;
  const nextPhase = (state.flutterPhase + Math.PI * 2 * freqHz * clampedDt) % (Math.PI * 200);
  const flutterAmp = preset.flutterAmp * Math.min(1.4, speedEff / 7.5);
  const flutterVal = Math.sin(nextPhase + phaseSeed) * flutterAmp;

  return {
    bendX: bx,
    bendZ: bz,
    velX: vx,
    velZ: vz,
    flutterVal,
    flutterPhase: nextPhase,
    flutterAmp,
  };
}

/** CPU mirror of vertex rotational skinning around local pivot `P`, preserving segment arc length. */
export function skinFloraVertexCpu(
  localPos: readonly [number, number, number],
  localNormal: readonly [number, number, number],
  pivot: readonly [number, number, number],
  sParam: number,
  bendX: number,
  bendZ: number,
  flutterOffset: readonly [number, number, number] = [0, 0, 0],
): { pos: [number, number, number]; normal: [number, number, number] } {
  const s = Math.max(0, Math.min(1, sParam));
  if (s <= 1e-5) {
    return {
      pos: [localPos[0], localPos[1], localPos[2]],
      normal: [localNormal[0], localNormal[1], localNormal[2]],
    };
  }
  // Progressive beam integration weight along chain parameter `s`.
  const w = s * (0.45 + 0.55 * s);
  const bx = bendX * w;
  const bz = bendZ * w;
  const ang = Math.hypot(bx, bz);
  const rx = localPos[0] - pivot[0];
  const ry = localPos[1] - pivot[1];
  const rz = localPos[2] - pivot[2];

  if (ang < 1e-6) {
    return {
      pos: [localPos[0] + flutterOffset[0], localPos[1] + flutterOffset[1], localPos[2] + flutterOffset[2]],
      normal: [localNormal[0], localNormal[1], localNormal[2]],
    };
  }

  const kx = bx / ang;
  const kz = bz / ang;
  const c = Math.cos(ang);
  const sn = Math.sin(ang);
  // Rotate `(rx, ry, rz)` toward horizontal direction `(kx, 0, kz)` around perpendicular horizontal axis `(-kz, 0, kx)`.
  const dotR = rx * kx + rz * kz;
  const outRx = rx + (dotR * (c - 1) + ry * sn) * kx;
  const outRy = ry * c - dotR * sn;
  const outRz = rz + (dotR * (c - 1) + ry * sn) * kz;

  const dotN = localNormal[0] * kx + localNormal[2] * kz;
  const outNx = localNormal[0] + (dotN * (c - 1) + localNormal[1] * sn) * kx;
  const outNy = localNormal[1] * c - dotN * sn;
  const outNz = localNormal[2] + (dotN * (c - 1) + localNormal[1] * sn) * kz;
  const nLen = Math.hypot(outNx, outNy, outNz) || 1;

  return {
    pos: [pivot[0] + outRx + flutterOffset[0], pivot[1] + outRy + flutterOffset[1], pivot[2] + outRz + flutterOffset[2]],
    normal: [outNx / nLen, outNy / nLen, outNz / nLen],
  };
}

// --- TSL GPU Helpers (used by windStepPass & cullPass & vertex skinning in engine.ts) ---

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

/**
 * Evaluate summed external forces at `(wx, wz)` against uniform array `uForces[MAX_WIND_FORCES * 2]`.
 * Returns `vec3(fx, fz, maxWeight)`.
 */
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

/**
 * Rotate a vector `(rx, ry, rz)` in plant-local space around horizontal axis perpendicular to `(bx, bz)`
 * by angle `ang = length(vec2(bx, bz))`, strictly preserving vector length.
 */
export const rotateByBendVecGpu = Fn(([r, bVec]: [Vec3, Vec2]) => {
    const ang = length(bVec);
    const invA = float(1).div(max(ang, float(1e-5)));
    const kx = bVec.x.mul(invA);
    const kz = bVec.y.mul(invA);
    const c = cos(ang);
    const sn = sin(ang);
    const mask = clamp(ang.mul(1e4), float(0), float(1));
    const dotR = r.x.mul(kx).add(r.z.mul(kz));
    const outX = r.x.add(dotR.mul(c.sub(1)).add(r.y.mul(sn)).mul(kx).mul(mask));
    const outY = r.y.mul(c).sub(dotR.mul(sn)).mul(mask).add(r.y.mul(float(1).sub(mask)));
    const outZ = r.z.add(dotR.mul(c.sub(1)).add(r.y.mul(sn)).mul(kz).mul(mask));
    return vec3(outX, outY, outZ);
  },
);

export { dot, floor, fract, normalize };
