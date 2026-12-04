// Spherical thing avoidance helpers (`Grass.setThings`) and plain-number twins for unit testing.
//
// Two-stage fine-blade avoidance against spherical things (`r > 0`), as turf takes a ball resting in it:
//   1. Contact: a blade whose coarse spine would enter a sphere (inflated by the blade's half-width) gives up
//      as much of its lean towards the sphere as it must to touch it and no more, so it leans against it. Rooted
//      under the sphere's overhang, where standing up still crosses it, it is pressed outward, down and out.
//   2. Two-pass polygonal ring-segment trimming shrinks parametric length `thingCut` so no chord between consecutive
//      geometry rings (inflated by the blade's half-width + fold + a hair's clearance) crosses inside sphere `r`.

/** A hair between a leaf's edge and what it lies against: touching, not standing off. */
export const THING_EDGE_CLEAR_M = 0.0003;
/** The most lean a leaf rooted under a sphere's overhang is pressed outward by, beyond losing its lean towards it. */
export const THING_PRESS_OUT = 1.6;
/** Halvings of the search for the least lean that keeps a leaf out of a sphere (Stage 1). */
export const THING_PRESS_STEPS = 6;
export const THING_PASS2_MARGIN_M = 0.0005;
/** How many times the second trim pass is run on a leaf cut short (each on the shorter leaf's own rings). */
export const THING_PASS2_REPEATS = 3;
export const THING_MIN_BLADE_M = 0.0025;
export const THING_MAX_DEFLECT = 1.85;
export const THING_SIGHT_TIP_LIFT_M = -0.001;
export const THING_SIGHT_WINDOW_PAD_M = 0.0035;
export const THING_SIGHT_PART_PAD_M = 0.18;
export const COARSE_RING_US: readonly number[] = [0, 0.34, 0.76, 1];

export interface SphereThingInput {
  x: number;
  y: number;
  z: number;
  r: number;
  keepSeen?: number;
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
  camX?: number;
  camY?: number;
  camZ?: number;
  jitter?: number;
  capY?: number;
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

/** Arc-length multiplier so an arching blade reaches its vertical target `tall` at its crest. */
export function archLiftFor(leanMag: number, droop: number): number {
  const bend0 = clampN(Math.max(leanMag, 1e-4) * (1.6 + droop * 0.4), 1e-3, 2.6);
  return bend0 / Math.sin(Math.min(bend0, 1.48));
}

/**
 * Smooth C1 ceiling for `Species.heightCap`: compresses upward height variation smoothly into
 * `[knee * ceiling, ceiling)` so no leaf ends above `ceiling` while keeping the upper canopy full.
 */
export function softCapHeight(raw: number, ceiling: number, spread: number): number {
  if (ceiling <= 1e-6) return 0;
  const span = clampN(0.16 * Math.max(spread, 0.15), 0.025, 0.1);
  const knee = 1 - span;
  const r = raw / ceiling;
  if (r <= knee) return raw;
  return ceiling * (1 - span * Math.exp(-(r - knee) / span));
}

/** Peak discrete `sin(ang * u)` across ring parametric positions `ringYs` (matches GPU ring crest). */
export function ringPeakSin(ang: number, ringYs: readonly number[] = COARSE_RING_US): number {
  let peak = 0;
  for (const u of ringYs) {
    peak = Math.max(peak, Math.sin(ang * u));
  }
  return peak;
}

/** Vertical crest above foot (m) reached by an unbent or deflected blade before `capY` clamping. */
export function bladeCrestY(
  input: Pick<BladeThingInput, "tall" | "bladeTall" | "droop" | "stem" | "mown"> & {
    leanX?: number;
    leanZ?: number;
    ringYs?: readonly number[];
  },
  lx: number,
  lz: number,
): number {
  const baseLeanBy = Math.max(Math.hypot(input.leanX ?? lx, input.leanZ ?? lz), 1e-4);
  const bend0 = clampN(baseLeanBy * (1.6 + input.droop * 0.4), 1e-3, 2.6);
  const ratio = clampN((input.tall * bend0) / Math.max(input.bladeTall, 1e-5), 0, 1);
  const cutAt = input.mown > 0.5 ? Math.asin(ratio) / bend0 : 1;
  const leanBy = Math.max(Math.hypot(lx, lz), 1e-4);
  const bendAll = clampN(leanBy * (1.6 + input.droop * 0.4), 1e-3, 2.6);
  const tiltBy = clampN(leanBy * 1.1, 0, 1.2);
  const rings = input.ringYs ?? COARSE_RING_US;
  const maxUp = input.stem > 0.5 ? Math.cos(tiltBy) : ringPeakSin(bendAll * cutAt, rings) / bendAll;
  return input.bladeTall * maxUp;
}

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
export function evalBladeSpine(input: BladeThingInput, s: number, lx: number, lz: number, maxCrestY?: number): Vec3Plain {
  const baseLeanBy = Math.max(Math.hypot(input.leanX, input.leanZ), 1e-4);
  const bend0 = clampN(baseLeanBy * (1.6 + input.droop * 0.4), 1e-3, 2.6);
  const ratio = clampN((input.tall * bend0) / Math.max(input.bladeTall, 1e-5), 0, 1);
  const cutAt = input.mown > 0.5 ? Math.asin(ratio) / bend0 : 1;
  const leanBy = Math.max(Math.hypot(lx, lz), 1e-4);
  const toX = lx / leanBy;
  const toZ = lz / leanBy;
  const bendAll = clampN(leanBy * (1.6 + input.droop * 0.4), 1e-3, 2.6);
  const bendHere = bendAll * s * cutAt;
  const tiltBy = clampN(leanBy * 1.1, 0, 1.2);
  const maxUp = input.stem > 0.5 ? Math.cos(tiltBy) : ringPeakSin(bendAll * cutAt, input.ringYs) / bendAll;
  const effBladeTall = maxCrestY !== undefined && maxCrestY > 0 ? Math.min(input.bladeTall, maxCrestY / Math.max(maxUp, 1e-4)) : input.bladeTall;
  const goesOut = input.stem > 0.5 ? Math.sin(tiltBy) * s : (1 - Math.cos(bendHere)) / bendAll;
  const goesUp = input.stem > 0.5 ? Math.cos(tiltBy) * s : Math.sin(bendHere) / bendAll;
  const reach = effBladeTall * goesOut;
  const rawY = input.footY + effBladeTall * goesUp - input.sink0 * (1 - s);
  const y = maxCrestY !== undefined && maxCrestY > 0 ? Math.min(rawY, input.footY + maxCrestY) : rawY;
  return {
    x: input.footX + toX * reach,
    y,
    z: input.footZ + toZ * reach,
  };
}

/**
 * Stage 3 (`keepSeen`): trim a segment where it intersects the 3D perspective sight wedge in front of a sphere's
 * visible cap, leaving any segment already below the sight line untouched and never cutting below `s.y - s.r`.
 */
export function segmentSightWindowCut(
  a: Vec3Plain,
  b: Vec3Plain,
  s: SphereThingInput,
  camX: number,
  camY: number,
  camZ: number,
  bladePad: number,
  jitter: number,
  uA: number,
  uB: number,
  bladeTall = 0,
  footX = 0,
  footZ = 0,
  leanX = 0,
  leanZ = 0,
): number {
  const share = clampN(s.keepSeen ?? 0, 0, 1);
  if (s.r <= 1e-5 || share <= 1e-4) return 1;

  const toEx = camX - s.x;
  const toEy = camY - s.y;
  const toEz = camZ - s.z;
  const d = Math.max(Math.hypot(toEx, toEy, toEz), 1e-4);
  const eyeFlat = Math.max(Math.hypot(toEx, toEz), 1e-4);
  const dirX = toEx / eyeFlat;
  const dirZ = toEz / eyeFlat;

  const fwdX = -toEx / d;
  const fwdY = -toEy / d;
  const fwdZ = -toEz / d;
  const rightX = -dirZ;
  const rightZ = dirX;
  const upX = -dirX * (toEy / d);
  const upY = eyeFlat / d;
  const upZ = -dirZ * (toEy / d);

  const rProj = (s.r * d) / Math.sqrt(Math.max(d * d - s.r * s.r, 1e-6));
  const shareEff = clampN(share + 0.038 * Math.sin(Math.PI * 2 * share), 0, 1);
  const tipLift = (1 - smoothstepN(0.9, 1.0, share)) * (THING_SIGHT_TIP_LIFT_M + (jitter - 0.5) * 0.002);
  const yLine = (1 - 2 * shareEff) * rProj + tipLift;
  const slope = yLine / d;
  const nX = upX - fwdX * slope;
  const nY = upY - fwdY * slope;
  const nZ = upZ - fwdZ * slope;

  const rAx = a.x - camX;
  const rAy = a.y - camY;
  const rAz = a.z - camZ;
  const rBx = b.x - camX;
  const rBy = b.y - camY;
  const rBz = b.z - camZ;

  const hA = rAx * nX + rAy * nY + rAz * nZ;
  const hB = rBx * nX + rBy * nY + rBz * nZ;
  if (hA <= 0 && hB <= 0) return 1;

  const underY = s.y - s.r;
  if (a.y <= underY && b.y <= underY) return 1;

  const zetaA = rAx * fwdX + rAy * fwdY + rAz * fwdZ;
  const zetaB = rBx * fwdX + rBy * fwdY + rBz * fwdZ;
  const xA = rAx * rightX + rAz * rightZ;
  const xB = rBx * rightX + rBz * rightZ;
  const padW = bladePad + THING_SIGHT_WINDOW_PAD_M;
  const wCoreA = (rProj * zetaA) / d + padW;
  const wCoreB = (rProj * zetaB) / d + padW;

  let hEffA = hA;
  let hEffB = hB;
  let wA = wCoreA;
  let wB = wCoreB;
  if (bladeTall > 1e-4) {
    const xRoot = (footX - camX) * rightX + (footZ - camZ) * rightZ;
    const leanRight = leanX * rightX + leanZ * rightZ;
    const wCoreMid = 0.5 * (wCoreA + wCoreB);
    const leaningOutOutsideCore = Math.abs(xRoot) > wCoreMid + 0.015 && xRoot * leanRight > 0;
    if (!leaningOutOutsideCore) {
      const xNear = xA * xB <= 0 ? 0 : Math.min(Math.abs(xA), Math.abs(xB));
      const hMax = Math.max(hA, hB);
      const shoulderW = clampN(0.012 + Math.max(0, hMax) * 0.25, 0.012, 0.085) * (0.65 + 0.7 * jitter);
      const sLat = clampN((xNear - wCoreMid) / Math.max(shoulderW, 1e-4), 0, 1);
      const yFloorBoost = bladeTall * 0.95 * sLat * sLat * (0.8 + 0.4 * jitter);
      hEffA -= yFloorBoost;
      hEffB -= yFloorBoost;
      wA += shoulderW;
      wB += shoulderW;
    }
  }
  if (hEffA <= 0 && hEffB <= 0) return 1;

  let tLo = 0;
  let tHi = 1;
  const clipSlab = (f0: number, f1: number): boolean => {
    if (f0 < 0 && f1 < 0) return false;
    if (f0 < 0 && f1 >= 0) {
      tLo = Math.max(tLo, clampN(-f0 / Math.max(f1 - f0, 1e-9), 0, 1));
    } else if (f0 >= 0 && f1 < 0) {
      tHi = Math.min(tHi, clampN(f0 / Math.max(f0 - f1, 1e-9), 0, 1));
    }
    return tLo <= tHi;
  };

  if (
    !clipSlab(hEffA, hEffB) ||
    !clipSlab(wA - xA, wB - xB) ||
    !clipSlab(wA + xA, wB + xB) ||
    !clipSlab(zetaA - 0.01, zetaB - 0.01) ||
    !clipSlab(d + s.r * 0.55 - zetaA, d + s.r * 0.55 - zetaB) ||
    !clipSlab(a.y - underY, b.y - underY)
  ) {
    return 1;
  }
  return uA + (uB - uA) * tLo;
}

/** Whether a blade leaning `(lx, lz)` (its crest held to `crestCap`) crosses sphere `s` grown to `R`, along the chords between its rings `ringUs`. */
export function blocksSphere(input: BladeThingInput, lx: number, lz: number, crestCap: number | undefined, s: SphereThingInput, R: number, ringUs: readonly number[]): boolean {
  let a = evalBladeSpine(input, ringUs[0], lx, lz, crestCap);
  for (let j = 1; j < ringUs.length; j++) {
    const b = evalBladeSpine(input, ringUs[j], lx, lz, crestCap);
    if (segmentSphereEntry(a, b, s, R) < 1) return true;
    a = b;
  }
  return false;
}

/** Resolve Stage 1 lean deflection, Stage 2 polygonal chord trim, and Stage 3 keepSeen parting/window trim against active spheres. */
export function solveBladeThings(input: BladeThingInput): {
  leanX: number;
  leanZ: number;
  thingCut: number;
  ringUs: number[];
  crestCap: number | undefined;
} {
  const origLeanX = input.leanX;
  const origLeanZ = input.leanZ;
  let leanX = origLeanX;
  let leanZ = origLeanZ;
  const capY = input.capY !== undefined && input.capY > 0 ? input.capY : undefined;
  const unbentCrestY = bladeCrestY(input, origLeanX, origLeanZ);
  const ringUs = input.ringYs.map((u, idx) =>
    idx === input.ringYs.length - 2 && input.mown > 0.5 ? input.mownTopU : u,
  );
  if (input.tall <= 1e-4 || input.bladeTall <= 1e-5 || input.spheres.length === 0) {
    return { leanX, leanZ, thingCut: 1, ringUs, crestCap: capY };
  }

  const hasCam = input.camX !== undefined && input.camY !== undefined && input.camZ !== undefined;
  const jitter = input.jitter ?? 0.5;

  // Stage 1b: gently part tall blades outward from any active keepSeen sight corridor.
  const cPts = COARSE_RING_US.map((u) => evalBladeSpine(input, u, leanX, leanZ, capY));
  let addX = 0;
  let addZ = 0;
  let maxPartHit = 0;
  let pushAwayX = 0;
  let pushAwayZ = 0;
  for (const s of input.spheres) {
    if (s.r <= 1e-5) continue;
    if (hasCam) {
      const keep = clampN(s.keepSeen ?? 0, 0, 1);
      if (keep > 1e-4 && input.footY - s.y <= input.bladeTall + s.r) {
        const toEx = input.camX! - s.x;
        const toEy = input.camY! - s.y;
        const toEz = input.camZ! - s.z;
        const d = Math.max(Math.hypot(toEx, toEy, toEz), 1e-4);
        const eyeFlat = Math.max(Math.hypot(toEx, toEz), 1e-4);
        const dirX = toEx / eyeFlat;
        const dirZ = toEz / eyeFlat;
        const fwdX = -toEx / d;
        const fwdY = -toEy / d;
        const fwdZ = -toEz / d;
        const rightX = -dirZ;
        const rightZ = dirX;
        const upX = -dirX * (toEy / d);
        const upY = eyeFlat / d;
        const upZ = -dirZ * (toEy / d);
        const rProj = (s.r * d) / Math.sqrt(Math.max(d * d - s.r * s.r, 1e-6));
        const shareEff = clampN(keep + 0.038 * Math.sin(Math.PI * 2 * keep), 0, 1);
        const tipLift = (1 - smoothstepN(0.9, 1.0, keep)) * (THING_SIGHT_TIP_LIFT_M + (jitter - 0.5) * 0.002);
        const yLine = (1 - 2 * shareEff) * rProj + tipLift;
        const slope = yLine / d;
        const nX = upX - fwdX * slope;
        const nY = upY - fwdY * slope;
        const nZ = upZ - fwdZ * slope;

        const rFootX = input.footX - input.camX!;
        const rFootY = input.footY - input.camY!;
        const rFootZ = input.footZ - input.camZ!;
        const zeta = rFootX * fwdX + rFootY * fwdY + rFootZ * fwdZ;
        const xRoot = rFootX * rightX + rFootZ * rightZ;
        const tip = cPts[cPts.length - 1];
        const hTip = (tip.x - input.camX!) * nX + (tip.y - input.camY!) * nY + (tip.z - input.camZ!) * nZ;
        const wCore = (rProj * zeta) / d + input.bladePad + THING_SIGHT_WINDOW_PAD_M;
        const shoulderW = clampN(0.018 + Math.max(0, hTip) * 0.48, 0.018, 0.16);
        const partAmt =
          (1 - smoothstepN(wCore * 0.4, wCore + shoulderW, Math.abs(xRoot))) *
          smoothstepN(0, 0.035, hTip) *
          smoothstepN(0.01, 0.06, zeta) *
          (1 - smoothstepN(d + s.r * 0.15, d + s.r * 0.65, zeta));
        if (partAmt > 1e-4) {
          const outSign = Math.abs(xRoot) > 0.002 ? (xRoot >= 0 ? 1 : -1) : jitter >= 0.5 ? 1 : -1;
          const outX = outSign * rightX;
          const outZ = outSign * rightZ;
          const desiredOut = partAmt * clampN(0.55 + Math.max(0, hTip) * 2.4, 0.55, 1.45);
          const curOut = (leanX + addX) * outX + (leanZ + addZ) * outZ;
          const needOut = Math.max(0, desiredOut - Math.max(0, curOut));
          addX += outX * needOut;
          addZ += outZ * needOut;
          maxPartHit = Math.max(maxPartHit, partAmt);
          pushAwayX += outX * partAmt;
          pushAwayZ += outZ * partAmt;
        }
      }
    }
  }

  if (maxPartHit > 1e-4) {
    const origMag = Math.hypot(origLeanX, origLeanZ);
    let candX = origLeanX + addX;
    let candZ = origLeanZ + addZ;
    const candMag = Math.hypot(candX, candZ);
    const minMag = origMag * (1 + 0.08 * maxPartHit);
    const lowMax = Math.max(origMag, 0.78);
    const highMax = Math.max(origMag * (1 + 0.16 * maxPartHit), 1.45);
    const maxMag = lowMax + (highMax - lowMax) * maxPartHit;
    if (candMag < minMag && minMag > 1e-5) {
      const pushMag = Math.hypot(pushAwayX, pushAwayZ);
      const dirX = candMag > 1e-4 ? candX / candMag : pushMag > 1e-5 ? pushAwayX / pushMag : 1;
      const dirZ = candMag > 1e-4 ? candZ / candMag : pushMag > 1e-5 ? pushAwayZ / pushMag : 0;
      candX = dirX * minMag;
      candZ = dirZ * minMag;
    } else if (candMag > maxMag && candMag > 1e-5) {
      const scale = maxMag / candMag;
      candX *= scale;
      candZ *= scale;
    }
    addX = candX - origLeanX;
    addZ = candZ - origLeanZ;
  }

  // Stage 1a: contact. A blade that would enter a sphere leans against it instead: it gives up its lean towards
  // the sphere until it only touches it (t up to 1), and if it still crosses it (rooted under its overhang) it is
  // pressed outward as well (t past 1), by the least that keeps it out, found by halving.
  // (Against the sphere whose surface its root is nearest, as the shader does: a leaf is near two hardly ever.)
  const pressCrest = capY !== undefined ? Math.min(unbentCrestY, capY) : unbentCrestY;
  let nearest: SphereThingInput | undefined;
  for (const s of input.spheres) {
    if (s.r <= 1e-5) continue;
    const gap = (t: SphereThingInput) => Math.hypot(input.footX - t.x, input.footY - t.y, input.footZ - t.z) - t.r;
    if (!nearest || gap(s) < gap(nearest)) nearest = s;
  }
  for (const s of nearest ? [nearest] : []) {
    const R = s.r + input.bladePad;
    const footDist = Math.hypot(input.footX - s.x, input.footY - s.y, input.footZ - s.z);
    if (footDist >= input.bladeTall + R + 0.04) continue;
    const baseX = origLeanX + addX;
    const baseZ = origLeanZ + addZ;
    if (!blocksSphere(input, baseX, baseZ, Math.hypot(addX, addZ) > 1e-5 ? pressCrest : capY, s, R, ringUs)) continue;
    const dXZ = Math.hypot(input.footX - s.x, input.footZ - s.z);
    const baseMag = Math.hypot(baseX, baseZ);
    const outX = dXZ > 1e-4 ? (input.footX - s.x) / dXZ : baseMag > 1e-4 ? baseX / baseMag : 1;
    const outZ = dXZ > 1e-4 ? (input.footZ - s.z) / dXZ : baseMag > 1e-4 ? baseZ / baseMag : 0;
    const radIn = Math.max(0, -(baseX * outX + baseZ * outZ));
    const pushAt = (t: number): number => radIn * Math.min(t, 1) + Math.max(0, t - 1) * THING_PRESS_OUT;
    let lo = 0;
    let hi = 2;
    if (!blocksSphere(input, baseX + outX * pushAt(hi), baseZ + outZ * pushAt(hi), pressCrest, s, R, ringUs)) {
      for (let k = 0; k < THING_PRESS_STEPS; k++) {
        const mid = (lo + hi) * 0.5;
        if (blocksSphere(input, baseX + outX * pushAt(mid), baseZ + outZ * pushAt(mid), pressCrest, s, R, ringUs)) lo = mid;
        else hi = mid;
      }
    }
    addX += outX * pushAt(hi);
    addZ += outZ * pushAt(hi);
  }

  const addMag = Math.hypot(addX, addZ);
  if (addMag > THING_MAX_DEFLECT) {
    const scale = THING_MAX_DEFLECT / addMag;
    addX *= scale;
    addZ *= scale;
  }
  leanX = origLeanX + addX;
  leanZ = origLeanZ + addZ;

  const deflected = Math.hypot(addX, addZ) > 1e-5;
  const crestCap = capY !== undefined ? (deflected ? Math.min(unbentCrestY, capY) : capY) : deflected ? unbentCrestY : undefined;

  // Stage 2 + Stage 3: sphere contact Pass 1, keepSeen sight-wedge trim, then sphere contact Pass 2 on shortened arc.
  let thingCut = 1;
  {
    const sPts = ringUs.map((u) => evalBladeSpine(input, u, leanX, leanZ, crestCap));
    for (const s of input.spheres) {
      if (s.r <= 1e-5) continue;
      const R = s.r + input.bladePad;
      const footDist = Math.hypot(input.footX - s.x, input.footY - s.y, input.footZ - s.z);
      if (footDist < input.bladeTall + R + 0.04) {
        for (let j = 0; j < sPts.length - 1; j++) {
          const tau = segmentSphereEntry(sPts[j], sPts[j + 1], s, R);
          if (tau < 1) thingCut = Math.min(thingCut, ringUs[j] + (ringUs[j + 1] - ringUs[j]) * tau);
        }
      }
    }
  }
  if (hasCam) {
    const curCut = thingCut;
    const sPts = ringUs.map((u) => evalBladeSpine(input, u * curCut, leanX, leanZ, crestCap));
    for (const s of input.spheres) {
      const keep = clampN(s.keepSeen ?? 0, 0, 1);
      if (s.r <= 1e-5 || keep <= 1e-4 || input.footY - s.y > input.bladeTall + s.r) continue;
      const toCamX = input.camX! - s.x;
      const toCamZ = input.camZ! - s.z;
      const eyeFlat = Math.max(Math.hypot(toCamX, toCamZ), 1e-4);
      const dirX = toCamX / eyeFlat;
      const dirZ = toCamZ / eyeFlat;
      const relX = input.footX - s.x;
      const relZ = input.footZ - s.z;
      const tipX = relX + leanX * input.bladeTall * 0.75;
      const tipZ = relZ + leanZ * input.bladeTall * 0.75;
      const along0 = relX * dirX + relZ * dirZ;
      const along1 = tipX * dirX + tipZ * dirZ;
      const aside0 = relX * dirZ - relZ * dirX;
      const aside1 = tipX * dirZ - tipZ * dirX;
      const boundW = s.r + input.bladePad * 1.5 + THING_SIGHT_PART_PAD_M;
      const closeAside = Math.min(Math.abs(aside0), Math.abs(aside1)) < boundW || aside0 * aside1 <= 0;
      if (Math.max(along0, along1) > -(s.r + 0.02) && Math.min(along0, along1) < eyeFlat + 0.02 && closeAside) {
        for (let j = 0; j < sPts.length - 1; j++) {
          const uA = ringUs[j] * curCut;
          const uB = ringUs[j + 1] * curCut;
          thingCut = Math.min(
            thingCut,
            segmentSightWindowCut(
              sPts[j],
              sPts[j + 1],
              s,
              input.camX!,
              input.camY!,
              input.camZ!,
              input.bladePad,
              jitter,
              uA,
              uB,
              input.bladeTall,
              input.footX,
              input.footZ,
              leanX,
              leanZ,
            ),
          );
        }
      }
    }
  }
  // (Cut shorter, the leaf's rings sit at other places along its arc, and a chord between them can sag into the
  // sphere where the longer leaf's did not: so again, until it holds.)
  for (let pass = 0; pass < THING_PASS2_REPEATS && thingCut < 0.9999; pass++) {
    const curCut = thingCut;
    const sPts = ringUs.map((u) => evalBladeSpine(input, u * curCut, leanX, leanZ, crestCap));
    for (const s of input.spheres) {
      if (s.r <= 1e-5) continue;
      const R = s.r + input.bladePad + THING_PASS2_MARGIN_M;
      const footDist = Math.hypot(input.footX - s.x, input.footY - s.y, input.footZ - s.z);
      if (footDist < input.bladeTall * curCut + R + 0.04) {
        for (let j = 0; j < sPts.length - 1; j++) {
          const uA = ringUs[j] * curCut;
          const uB = ringUs[j + 1] * curCut;
          const tau = segmentSphereEntry(sPts[j], sPts[j + 1], s, R);
          if (tau < 1) thingCut = Math.min(thingCut, uA + (uB - uA) * tau);
        }
      }
    }
  }
  if (input.bladeTall * thingCut < THING_MIN_BLADE_M) thingCut = 0;
  return { leanX, leanZ, thingCut, ringUs, crestCap };
}
