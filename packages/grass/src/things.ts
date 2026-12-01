// Spherical thing avoidance helpers (`Grass.setThings`) and plain-number twins for unit testing.
//
// Two-stage fine-blade avoidance against spherical things (`r > 0`):
//   1. Cheek deflection smoothly nudges a blade's lean sideways around a sphere's waist (and slightly away right
//      at the rim) when its coarse spine comes within `THING_CHEEK_MARGIN * R`.
//   2. Two-pass polygonal ring-segment trimming shrinks parametric length `thingCut` so no chord between consecutive
//      geometry rings (inflated by the blade's half-width + fold + clearance margin) crosses inside sphere `r`.

export const THING_EDGE_CLEAR_M = 0.0022;
export const THING_PASS2_MARGIN_M = 0.0005;
export const THING_CHEEK_MARGIN = 1.18;
export const THING_MIN_BLADE_M = 0.0025;
export const THING_MAX_DEFLECT = 0.55;
export const COARSE_RING_US: readonly number[] = [0, 0.34, 0.76, 1];

export interface SphereThingInput {
  x: number;
  y: number;
  z: number;
  r: number;
}

export interface BladeThingInput {
  footX: number;
  footY: number;
  footZ: number;
  tall: number;
  bladeTall: number;
  sink0: number;
  leanX: number;
  leanZ: number;
  droop: number;
  stem: number;
  mown: number;
  mownTopU: number;
  ringYs: readonly number[];
  bladePad: number;
  spheres: readonly SphereThingInput[];
}

export interface Vec3Plain {
  x: number;
  y: number;
  z: number;
}

const smoothstepN = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / Math.max(1e-6, e1 - e0)));
  return t * t * (3 - 2 * t);
};

const clampN = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Cross-section vertex radius bound around a blade's spine point, plus collision clearance margin. */
export function bladePadRadius(width: number, maxWidthMult: number, foldTan: number, folded: boolean): number {
  const half = width * maxWidthMult;
  const rib = folded ? width * foldTan : 0;
  return Math.hypot(half, rib) + THING_EDGE_CLEAR_M;
}

/** First normalized entry parameter `tau` in `[0, 1]` where segment `A->B` enters sphere `(C, R)`, or `1` if clear. */
export function segmentSphereEntry(a: Vec3Plain, b: Vec3Plain, c: SphereThingInput, R: number): number {
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const fz = a.z - c.z;
  const cQuad = fx * fx + fy * fy + fz * fz - R * R;
  if (cQuad <= 0) return 0;

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const aa = dx * dx + dy * dy + dz * dz;
  const bb = fx * dx + fy * dy + fz * dz;
  if (aa <= 1e-12 || bb >= 0) return 1;

  const disc = bb * bb - aa * cQuad;
  if (disc < 0) return 1;

  const tau = cQuad / (-bb + Math.sqrt(disc));
  if (tau <= 1) return clampN(tau * 0.995, 0, 1);
  return 1;
}

/** Minimum distance from point `C` to segment `A->B`. */
export function pointSegmentDist(a: Vec3Plain, b: Vec3Plain, c: SphereThingInput): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const aa = dx * dx + dy * dy + dz * dz;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const fz = a.z - c.z;
  const t = clampN(-(fx * dx + fy * dy + fz * dz) / Math.max(aa, 1e-12), 0, 1);
  return Math.hypot(fx + dx * t, fy + dy * t, fz + dz * t);
}

/** Evaluate a fine blade's spine position at parametric fraction `s` in `[0, 1]` for lean `(lx, lz)`. */
export function evalBladeSpine(input: BladeThingInput, s: number, lx: number, lz: number): Vec3Plain {
  const leanBy = Math.max(Math.hypot(lx, lz), 1e-4);
  const toX = lx / leanBy;
  const toZ = lz / leanBy;
  const bendAll = clampN(leanBy * (1.6 + input.droop * 0.4), 1e-3, 2.6);
  const ratio = clampN((input.tall * bendAll) / Math.max(input.bladeTall, 1e-5), 0, 1);
  const cutAt = input.mown > 0.5 ? Math.asin(ratio) / bendAll : 1;
  const bendHere = bendAll * s * cutAt;
  const tiltBy = clampN(leanBy * 1.1, 0, 1.2);
  const goesOut = input.stem > 0.5 ? Math.sin(tiltBy) * s : (1 - Math.cos(bendHere)) / bendAll;
  const goesUp = input.stem > 0.5 ? Math.cos(tiltBy) * s : Math.sin(bendHere) / bendAll;
  const reach = input.bladeTall * goesOut;
  const y = input.footY + input.bladeTall * goesUp - input.sink0 * (1 - s);
  return {
    x: input.footX + toX * reach,
    y,
    z: input.footZ + toZ * reach,
  };
}

/** Resolve Stage 1 lean deflection and Stage 2 polygonal chord trim against active spheres. */
export function solveBladeThings(input: BladeThingInput): {
  leanX: number;
  leanZ: number;
  thingCut: number;
  ringUs: number[];
} {
  let leanX = input.leanX;
  let leanZ = input.leanZ;
  const ringUs = input.ringYs.map((u, idx) =>
    idx === input.ringYs.length - 2 && input.mown > 0.5 ? input.mownTopU : u,
  );
  if (input.tall <= 1e-4 || input.bladeTall <= 1e-5 || input.spheres.length === 0) {
    return { leanX, leanZ, thingCut: 1, ringUs };
  }

  // Stage 1: deflect leaning blades smoothly around nearby spheres' cheeks.
  const cPts = COARSE_RING_US.map((u) => evalBladeSpine(input, u, leanX, leanZ));
  let addX = 0;
  let addZ = 0;
  for (const s of input.spheres) {
    if (s.r <= 1e-5) continue;
    const R = s.r + input.bladePad;
    const footDist = Math.hypot(input.footX - s.x, input.footY - s.y, input.footZ - s.z);
    if (footDist >= input.bladeTall + R * 1.2 + 0.04) continue;

    let qDist = Infinity;
    for (let j = 0; j < cPts.length - 1; j++) {
      qDist = Math.min(qDist, pointSegmentDist(cPts[j], cPts[j + 1], s));
    }
    const triggerR = R * THING_CHEEK_MARGIN;
    const dXZ = Math.hypot(input.footX - s.x, input.footZ - s.z);
    if (qDist < triggerR && dXZ > s.r * 0.85) {
      const toX = s.x - input.footX;
      const toZ = s.z - input.footZ;
      const dirX = toX / dXZ;
      const dirZ = toZ / dXZ;
      const lMag = Math.max(Math.hypot(leanX, leanZ), 1e-4);
      const lDirX = leanX / lMag;
      const lDirZ = leanZ / lMag;
      const crossVal = toX * lDirZ - toZ * lDirX;
      const missXZ = Math.abs(crossVal);
      const sideSign = crossVal >= 0 ? 1 : -1;
      const cheekX = -dirZ * sideSign;
      const cheekZ = dirX * sideSign;
      const awayX = -dirX;
      const awayZ = -dirZ;
      const pen = triggerR - qDist;
      const intoSphere = toX * leanX + toZ * leanZ > 0 ? 1 : 0;
      const glancing = smoothstepN(s.r * 0.2, s.r * 0.55, missXZ) * intoSphere;
      const atRim = 1 - smoothstepN(R * 0.85, R * 1.25, dXZ);
      const sideGain = (pen / Math.max(dXZ, R)) * 1.35 * glancing;
      const backGain = (pen / Math.max(input.bladeTall * 0.55, R)) * 0.9 * atRim;
      addX += cheekX * sideGain + awayX * backGain;
      addZ += cheekZ * sideGain + awayZ * backGain;
    }
  }
  const addMag = Math.hypot(addX, addZ);
  if (addMag > THING_MAX_DEFLECT) {
    const scale = THING_MAX_DEFLECT / addMag;
    addX *= scale;
    addZ *= scale;
  }
  leanX += addX;
  leanZ += addZ;

  // Stage 2: two-pass exact segment-sphere trimming along the geometry's ring parameters.
  let thingCut = 1;
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1 && thingCut >= 0.9999) break;
    const curCut = thingCut;
    const padExtra = pass === 1 ? THING_PASS2_MARGIN_M : 0;
    const sPts = ringUs.map((u) => evalBladeSpine(input, u * curCut, leanX, leanZ));
    for (const s of input.spheres) {
      if (s.r <= 1e-5) continue;
      const R = s.r + input.bladePad + padExtra;
      const footDist = Math.hypot(input.footX - s.x, input.footY - s.y, input.footZ - s.z);
      if (footDist >= input.bladeTall * curCut + R + 0.04) continue;
      for (let j = 0; j < sPts.length - 1; j++) {
        const uA = ringUs[j] * curCut;
        const uB = ringUs[j + 1] * curCut;
        const tau = segmentSphereEntry(sPts[j], sPts[j + 1], s, R);
        if (tau < 1) {
          thingCut = Math.min(thingCut, uA + (uB - uA) * tau);
        }
      }
    }
  }
  if (input.bladeTall * thingCut < THING_MIN_BLADE_M) thingCut = 0;
  return { leanX, leanZ, thingCut, ringUs };
}
