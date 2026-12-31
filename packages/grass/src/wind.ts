// Shared canonical advected gust spectrum & external local WindForce helpers for `webgpu-grass`.
// Bit-exact gust phase and force semantics with `webgpu-flora` and `webgpu-trees`.

import type * as THREE from "three/webgpu";
import { Fn, If, Loop, clamp, float, int, length, max, select, sin, smoothstep, sqrt, vec2, vec3 } from "three/tsl";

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
export const GUST_WAVELENGTH_M = (Math.PI * 2) / 0.24;
export const GUST_ADVECT_RATE = 0.32;

/** Canonical harmonically commensurate gust spectrum shared with flora and trees. */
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

export interface GustLightInput {
  /** Local gust envelope in `0..1` (`0.45` is a middling lull/gust balance). */
  gust: number;
  /** Species wind susceptibility (`smoothstep(0.075, 0.17, height) * (1 - stiffness) * 1.4`). */
  leanK: number;
  windDirX: number;
  windDirZ: number;
  /** Effective wind speed (m/s). */
  windSpeed: number;
  sunX: number;
  sunY: number;
  sunZ: number;
  viewX: number;
  viewY: number;
  viewZ: number;
  /** Species waxy leaf sheen (`0..1`). */
  sheen: number;
  /** Overall multiplier (`0` disables, `1` default). */
  strength?: number;
}

/**
 * Pure-arithmetic CPU twin of `evalGustLightGpu`: zero-mean light modulation (`-0.5..+0.9`)
 * as a wind gust bends a stand of tall grass relative to a middling gust (`0.45`), combining
 * sunward tilt, waxy specular sheen, and isotropic canopy compression so gusts read under
 * both low sun and high sun (and stay `0` at calm wind or on mown short turf where `leanK = 0`).
 */
export function evalGustLightCpu(p: GustLightInput): number {
  const strength = p.strength ?? 1;
  if (!(strength > 0) || !(p.leanK > 0) || !(p.windSpeed > 0)) return 0;
  const wl = Math.hypot(p.windDirX, p.windDirZ) || 1;
  const wx = p.windDirX / wl;
  const wz = p.windDirZ / wl;
  const windy = Math.min(1.7, Math.max(0, p.windSpeed / 8));
  const sl = Math.hypot(p.sunX, p.sunY, p.sunZ) || 1;
  const sx = p.sunX / sl, sy = p.sunY / sl, sz = p.sunZ / sl;
  const vl = Math.hypot(p.viewX, p.viewY, p.viewZ) || 1;
  const vx = p.viewX / vl, vy = p.viewY / vl, vz = p.viewZ / vl;
  const hx0 = sx + vx, hy0 = sy + vy, hz0 = sz + vz;
  const hl = Math.hypot(hx0, hy0, hz0) || 1;
  const hx = hx0 / hl, hy = hy0 / hl, hz = hz0 / hl;
  const of = (g: number): [number, number] => {
    const t = windy * (0.1 + g * 0.42) * p.leanK;
    const lx = wx * t, lz = wz * t;
    const nl = Math.hypot(lx, 1, lz) || 1;
    const nx = -lx / nl, ny = 1 / nl, nz = -lz / nl;
    const ndl = nx * sx + ny * sy + nz * sz;
    const ndh = Math.max(0, nx * hx + ny * hy + nz * hz);
    return [ndl, Math.pow(ndh, 10)];
  };
  const [a0, a1] = of(p.gust);
  const [b0, b1] = of(0.45);
  const raw = (a0 - b0) * 1.0 + (a1 - b1) * p.sheen * 0.1 + (p.gust - 0.45) * p.leanK * windy * 0.35;
  return Math.min(0.9, Math.max(-0.5, raw)) * strength;
}

/**
 * Shared GPU gust-light modulation (`-0.5..+0.9`, zero-mean at `gust = 0.45`) applied in lockstep
 * across near leaves, far tufts, horizon ring, and ground so wind gusts travel cleanly across open
 * meadows and rough/fescue without a transition seam.
 */
export const evalGustLightGpu = Fn(([gust, leanK, wDir, windy, uSun, viewDir, sheen, strength]: [Float, Float, Vec2, Float, Vec3, Vec3, Float, Float]) => {
  const kW = windy.mul(leanK);
  const s0 = kW.mul(float(0.1).add(gust.mul(0.42)));
  const s1 = kW.mul(0.289);
  const inv0 = float(1).div(sqrt(s0.mul(s0).add(1)));
  const inv1 = float(1).div(sqrt(s1.mul(s1).add(1)));
  const wDotSun = wDir.x.mul(uSun.x).add(wDir.y.mul(uSun.z));
  const dFace = uSun.y.sub(s0.mul(wDotSun)).mul(inv0).sub(uSun.y.sub(s1.mul(wDotSun)).mul(inv1));
  const hRaw = uSun.add(viewDir);
  const H = hRaw.div(max(length(hRaw), float(1e-4)));
  const wDotH = wDir.x.mul(H.x).add(wDir.y.mul(H.z));
  const h0 = max(H.y.sub(s0.mul(wDotH)).mul(inv0), float(0));
  const h1 = max(H.y.sub(s1.mul(wDotH)).mul(inv1), float(0));
  const h0_2 = h0.mul(h0), h0_4 = h0_2.mul(h0_2), p0 = h0_4.mul(h0_4).mul(h0_2);
  const h1_2 = h1.mul(h1), h1_4 = h1_2.mul(h1_2), p1 = h1_4.mul(h1_4).mul(h1_2);
  const dShine = p0.sub(p1);
  const raw = dFace.add(dShine.mul(sheen).mul(0.1)).add(gust.sub(0.45).mul(kW).mul(0.35));
  return clamp(raw, float(-0.5), float(0.9)).mul(strength);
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

export function buildEvalLocalForcesGpu(uForceCount: Float, uForceRows: { element(i: THREE.Node<"int">): unknown }) {
  return Fn(([wx, wz]: [Float, Float]) => {
    const fx = float(0).toVar();
    const fz = float(0).toVar();
    const maxW = float(0).toVar();
    If(uForceCount.greaterThan(0.5), () => {
      // (A shader loop over the slots, two rows of a uniform array to each: not eight copies of its body.)
      (Loop as unknown as (p: object, f: (inputs: { windForce: THREE.Node<"int"> }) => void) => void)({ start: int(0), end: int(MAX_WIND_FORCES), type: "int", condition: "<", name: "windForce" }, ({ windForce: i }) => {
        If(float(i).lessThan(uForceCount), () => {
          const r0 = uForceRows.element(i.mul(2)) as Vec4;
          const r1 = uForceRows.element(i.mul(2).add(1)) as Vec4;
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
      });
    });
    return vec3(fx, fz, maxW);
  });
}
