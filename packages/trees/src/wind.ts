// Pipe-model Skeletal Dynamic Wind & Local-Force Solver for `webgpu-trees`.
// Pure CPU math lives in `windMath.ts` so workers stay Three-free; this module re-exports it alongside the TSL GPU helpers.

import type * as THREE from "three/webgpu";
import { Fn, If, atan, clamp, cos, cross, float, length, log2, mat3, max, min, pow, select, sin, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import { LOG2_10_Z0, MAX_WIND_FORCES } from "./windMath.ts";
export * from "./windMath.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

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
