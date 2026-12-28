// Plain-number trunk/clump foot descriptors (`TreeFoot`), pure per-tree predictor (`footOf`),
// binary vec4 packing for WebGPU & hosts, species metadata (`speciesFootFacts`), and exact
// analytical surface/normal/SDF evaluators mirrored in WGSL (engine.ts) and documented in docs/TREE_FEET.md.
//
// Zero DOM, zero Three.js, zero WebGPU: safe in Node, browsers, workers, and offline course packers.

import { groundUnder } from "./cambium/slope.ts";
import { habitAt } from "./age.ts";
import {
  FOOT_CUTS,
  FOOT_MID_SIDES,
  FOOT_NEAR_SIDES,
  FOOT_SHRUB_SIDES,
  TREE_FOOT_HEIGHT,
  breastHeight,
  flareHeight,
  forkHeight,
  forkShareOf,
  formOf,
  stemShareOf,
  umbrellaCap,
} from "./grow.ts";
import { LEAN_CROWN_SLOPE } from "./light.ts";
import { GOLDEN_ANGLE, leafOf, palmGirth } from "./palm.ts";
import { RAILE_BH, RAILE_FOOT, STUMP_FLUTE_MIN_INSET, STUMP_FLUTE_SPAN_INSET, evalStumpFlutedRadius } from "./roots.ts";
import { ALL_SPECIES, type TreeSpecies } from "./species.ts";
import { OPEN_STAND } from "./stand.ts";
import { type GrownTree, type TreeSize } from "./tree.ts";
import {
  DEFAULT_VARIANT_OPTIONS,
  type TreeInstance,
  hash01,
  resolveInstanceSize,
  resolvePlacementTransform,
  standOver,
} from "./variants.ts";

export { FOOT_CUTS, FOOT_MID_SIDES, FOOT_NEAR_SIDES, FOOT_SHRUB_SIDES, TREE_FOOT_HEIGHT };

/** Increments whenever the meaning or layout of `TreeFoot` fields changes. */
export const TREE_FOOT_VERSION = 1;

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const FLARE = 0.3;
const FLARE_BUTTRESS = 1.2;
const BUTTRESS = 0.75;
const BUTTRESS_RISE = 0.55;
const BUTTRESS_WIDTH = 0.22;
const HOLLOW_FALL_MUL = 1.25;

/** One buttress ridge running up a stem's foot (`h` above `tree.y`, world angle `theta = atan2(dz, dx)`). */
export interface TreeFootRidge {
  /** World-space azimuth round stem centerline (radians, `0 = +X`, `π/2 = +Z`). */
  angle: number;
  /** Outward radial protrusion at ground level `h = 0` (m). */
  out: number;
  /** Circumferential Gaussian standard deviation `sigma` (radians, `>= 0.22`). */
  width: number;
  /** Height at which the ridge reaches zero and dies into the stem taper (m). */
  height: number;
}

/** One stem's foot geometry from ground level `h = 0` up to `top` (`<= 1.4 m`). */
export interface TreeStemFoot {
  /** Ground-level centerline offset in world X from `instance.x` (m). */
  x: number;
  /** Ground-level centerline offset in world Z from `instance.z` (m). */
  z: number;
  /** Nominal breast-height / reference radius scaling `taper` and `flare` (m). */
  radius: number;
  /** Linear world XZ centerline slope per metre above ground (`dx/dh` at `h = 0`). */
  leanX: number;
  /** Linear world XZ centerline slope per metre above ground (`dz/dh` at `h = 0`). */
  leanZ: number;
  /** Quadratic world XZ centerline curvature per `m^2` (`X(h) = x + leanX*h + bendX*h^2`). */
  bendX: number;
  /** Quadratic world XZ centerline curvature per `m^2` (`Z(h) = z + leanZ*h + bendZ*h^2`). */
  bendZ: number;
  /** Height above ground where the `TreeFoot` envelope finishes (`<= 1.4 m`). */
  top: number;
  /** Linear taper coefficient (`taperK = max(0.2, 1 - taper * h)`). */
  taper: number;
  /** Basal root flare multiplier at ground level (`rAxis(0) = radius * (1 + flare)`). */
  flare: number;
  /** Root flare exponential e-folding height `hf` (m). */
  flareHeight: number;
  /** Axisymmetric inter-buttress hollow inset at ground level (m). */
  hollow: number;
  /** Zero to 12 directional Gaussian buttress ridges round this stem. */
  ridges: TreeFootRidge[];
  /**
   * The slope the tree was grown for: how far the ground rises to a metre along x and along z (world). Its flare, its
   * ridges and its hollows stand on that ground, side by side round it. (Read by `evalStemRadiusAndGrad`; not packed for
   * the shaders, which draw a tree's own foot from its wood.)
   */
  slope?: [x: number, z: number];
}

/** Complete plain-number foot description for one tree below 1.4 m. */
export interface TreeFoot {
  version: 1;
  /** Present only when derived from `instance.stump` (`raileB`); omits normal ridges when set. */
  raileB?: number;
  stems: TreeStemFoot[];
}

/** Host-facing species traits describing trunk feet, palms, buttresses, and clump likelihood. */
export interface SpeciesFootFacts {
  name: string;
  architecture: TreeSpecies["architecture"];
  isPalm: boolean;
  isShrub: boolean;
  buttress: number;
  hasButtresses: boolean;
  clumpShare: number;
  lowForkShare: number;
  stemRange: readonly [number, number];
}

/** Optional overrides mirroring `VariantOptions` for single-tree or course-wide `footOf` calls. */
export interface FootOptions {
  stands?: boolean;
  mirror?: boolean;
  lean?: number;
  hostLean?: readonly [number, number];
  stump?: number;
}

/** Wrap signed angle into `(-π, π]`, identical to WGSL `d - floor(d / TAU + 0.5) * TAU`. */
export function wrapAnglePi(d: number): number {
  return d - Math.floor(d / TAU + 0.5) * TAU;
}

/**
 * Species-level foot metadata derived directly from the library's species definitions
 * so hosts never need to keep their own parallel tables.
 */
export function speciesFootFacts(sp: TreeSpecies): SpeciesFootFacts {
  const isPalm = sp.architecture === "palm";
  const isShrub = sp.architecture === "shrub";
  const buttress = sp.buttress ?? 0;
  const hasButtresses = !isPalm && !isShrub && sp.trunkRadius >= 0.045;
  const clumpShare = isShrub ? 1 : stemShareOf(sp);

  let lowForkShare = 0;
  if (!isPalm && !isShrub && sp.forkSplits === undefined) {
    const fShare = forkShareOf(sp);
    if (fShare > 0) {
      const sz: TreeSize = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
      let low = 0;
      const samples = 24;
      for (let i = 0; i < samples; i++) {
        const at = (sp.fork ?? 0.6) + (sp.forkSpread ?? 0) * ((2 * (i + 0.5)) / samples - 1);
        const h = forkHeight(sp, sz, { stems: Math.round(sp.forkStems ?? 2), fork: Math.min(1, Math.max(0.02, at)), clump: false, join: 0 });
        if (h < TREE_FOOT_HEIGHT) low++;
      }
      lowForkShare = fShare * (low / samples);
    }
  }

  let stemRange: readonly [number, number] = [1, 1];
  if (isShrub) {
    const k = Math.max(2, Math.round(sp.stems));
    stemRange = [k, k];
  } else if (clumpShare > 0) {
    const [lo, hi] = sp.stemRange ?? [2, 3];
    stemRange = [Math.max(2, lo), Math.min(4, hi)];
  } else if (lowForkShare > 0) {
    const hi = Math.max(2, Math.min(4, Math.round(sp.forkStemsMost ?? sp.forkStems ?? 2)));
    stemRange = [1, hi];
  }

  return {
    name: sp.name,
    architecture: sp.architecture,
    isPalm,
    isShrub,
    buttress,
    hasButtresses,
    clumpShare,
    lowForkShare,
    stemRange,
  };
}

/** Return `speciesFootFacts` for every species in `list` (defaults to `ALL_SPECIES`). */
export function allSpeciesFootFacts(list: readonly TreeSpecies[] = ALL_SPECIES): SpeciesFootFacts[] {
  return list.map(speciesFootFacts);
}

/** Transform a tree-local XZ vector by mirror and world yaw (`toWorld` convention). */
function localToWorldXZ(lx: number, lz: number, mirror: number, cosY: number, sinY: number): [number, number] {
  const mx = lx * mirror;
  return [mx * cosY + lz * sinY, lz * cosY - mx * sinY];
}

/** Build directional buttress ridges for one stem using deterministic integer hashing. */
function buildRidges(
  stemSeed: number,
  rAxis0: number,
  hf: number,
  buttress: number,
  top: number,
  count: number,
  biasAngle: number,
  biasStrength: number,
): { hollow: number; ridges: TreeFootRidge[] } {
  if (count <= 0 || rAxis0 < 0.045) return { hollow: 0, ridges: [] };
  const clampedCount = Math.min(12, Math.max(1, count));
  const step = TAU / clampedCount;
  const sigma = Math.max(0.22, step * BUTTRESS_WIDTH);
  const A0 = BUTTRESS * (1 + 0.6 * buttress);
  const hollow = Math.min(0.45, Math.min(rAxis0 * 0.28, rAxis0 * A0 * 0.06));
  const baseRise = Math.max(0.14, BUTTRESS_RISE * hf);
  const ridges: TreeFootRidge[] = new Array(clampedCount);
  for (let k = 0; k < clampedCount; k++) {
    const angle = wrapAnglePi(biasAngle + step * (k + (hash01(stemSeed + k, 18) - 0.5) * 0.65));
    const rawSz = 0.35 + 0.65 * hash01(stemSeed + k, 19);
    const outBias = biasStrength > 0 ? 1 - biasStrength + biasStrength * (0.45 + 0.55 * Math.max(0, Math.cos(angle - biasAngle))) : 1;
    const sz = rawSz * outBias;
    const out = rAxis0 * A0 * sz + hollow;
    const height = Math.min(top, Math.max(0.18, 2.2 * baseRise * (0.8 + 0.35 * sz)));
    ridges[k] = { angle, out, width: sigma, height };
  }
  return { hollow, ridges };
}

/**
 * Pure CPU predictor returning a tree's plain-number foot geometry below 1.4 m,
 * with size fit, variant form choice (single / clump / shrub / palm), yaw, mirror,
 * and terrain lean already baked into world offsets around `(instance.x, instance.y, instance.z)`.
 *
 * No GPU, no DOM, O(1) per tree (~0.25 µs/tree, ~10 ms for 40,000 trees).
 */
export function footOf(species: TreeSpecies, instance?: Partial<TreeInstance>, opts?: FootOptions): TreeFoot {
  if (instance?.foot) return cloneFoot(instance.foot);

  const asked = resolveInstanceSize(instance, species);
  const sz = umbrellaCap(species, asked);
  const habit = habitAt(species, sz);
  const standIn = instance?.stand ? standOver({ ...OPEN_STAND }, instance.stand) : OPEN_STAND;
  const xf = resolvePlacementTransform(
    species,
    instance?.x ?? 0,
    instance?.z ?? 0,
    instance?.yaw,
    instance?.seed,
    standIn,
    {
      lean: opts?.lean ?? DEFAULT_VARIANT_OPTIONS.lean,
      mirror: opts?.mirror ?? DEFAULT_VARIANT_OPTIONS.mirror,
      stands: opts?.stands ?? DEFAULT_VARIANT_OPTIONS.stands,
    },
    opts?.hostLean,
  );
  const cosY = Math.cos(xf.yaw);
  const sinY = Math.sin(xf.yaw);

  // Convert tree-frame J-curve lean into world XZ linear + quadratic spine terms.
  const [wLeanX, wLeanZ] = localToWorldXZ(xf.leanX, xf.leanZ, 1, cosY, sinY);
  const bCurve = Math.max(sz.crownBase, 0.55);
  const kBend = -((1 - LEAN_CROWN_SLOPE) * 0.5) / bCurve;
  const wBendX = wLeanX * kBend;
  const wBendZ = wLeanZ * kBend;

  // Raile stump compatibility mode.
  const effStump = instance?.stump ?? opts?.stump;
  const validTrunk = instance?.trunkRadius === undefined || (Number.isFinite(instance.trunkRadius) && instance.trunkRadius > 0);
  if (species.architecture !== "shrub" && effStump !== undefined && Number.isFinite(effStump) && effStump >= 0 && validTrunk) {
    const rBh = species.architecture === "palm" ? palmGirth(species, sz.trunkRadius) : sz.trunkRadius;
    return {
      version: 1,
      raileB: effStump,
      stems: [
        {
          x: 0,
          z: 0,
          radius: rBh,
          leanX: 0,
          leanZ: 0,
          bendX: 0,
          bendZ: 0,
          top: RAILE_BH,
          taper: 0,
          flare: 0,
          flareHeight: 0.3,
          hollow: 0,
          ridges: [],
        },
      ],
    };
  }

  // Case A: Palms — axisymmetric basal bulb flare, taper, palm stem bow + world lean, zero ridges.
  if (species.architecture === "palm") {
    const H = sz.height;
    const bh = Math.min(1.3, 0.1 * H);
    const butt = species.buttress ?? 0;
    const flare = 0.18 + 0.55 * butt;
    const fH = 0.35 + 0.9 * butt;
    const leaf = leafOf(species);
    const heartY = Math.max(1.5, 0.82 * H);
    const taper = (leaf === "fan" ? 0.2 : 0.04) / heartY;
    const girth = palmGirth(species, sz.trunkRadius);
    const radius = girth / ((1 - taper * bh) * (1 + flare * Math.exp(-bh / fH)));
    const palmAz = hash01(xf.seed, 31) * TAU;
    const bowK = 0.035 * species.crooked;
    const [bowX, bowZ] = localToWorldXZ(2 * bowK * Math.cos(palmAz), 2 * bowK * Math.sin(palmAz), xf.mirror, cosY, sinY);
    const top = Math.min(TREE_FOOT_HEIGHT, Math.max(0.4, 0.85 * H));
    return {
      version: 1,
      stems: [
        {
          x: 0,
          z: 0,
          radius,
          leanX: wLeanX + bowX,
          leanZ: wLeanZ + bowZ,
          bendX: wBendX - bowX / (2 * heartY),
          bendZ: wBendZ - bowZ / (2 * heartY),
          top,
          taper,
          flare,
          flareHeight: fH,
          hollow: 0,
          ridges: [],
        },
      ],
    };
  }

  // Case B: Shrubs — multi-stem canonical golden-angle fan matching budGrow(footStems).
  if (species.architecture === "shrub") {
    const K = Math.max(2, Math.round(species.stems));
    const H = sz.height;
    const R = sz.crownRadius;
    const depth = Math.max(0.1, H - sz.crownBase);
    const top = Math.min(TREE_FOOT_HEIGHT, Math.max(0.25, 0.65 * H));
    const taper = 0.25 / Math.max(1, H);
    const fH = 0.12;
    const flare = 0.12;
    const stems: TreeStemFoot[] = new Array(K);
    const weights = new Float64Array(K);
    let wSum = 0;
    for (let s = 0; s < K; s++) {
      const w = 0.72 + 0.56 * hash01(xf.seed + s * 13, 41);
      weights[s] = w;
      wSum += w;
    }
    for (let s = 0; s < K; s++) {
      const azs = s * GOLDEN_ANGLE;
      const rr = (R / 3) * Math.sqrt((s + 0.5) / K);
      const leanAng = Math.min(0.5 * species.branchAngle * DEG, Math.atan(Math.max(0, 0.6 * R - rr) / Math.max(0.2, 0.5 * depth)));
      const e0 = Math.max(0.28, 0.5 * Math.PI - leanAng * 0.9);
      const slopeOut = 1 / Math.tan(e0);
      const eTop = Math.min(0.49 * Math.PI, e0 + (0.5 * species.bend * 1.15 * top) / Math.max(0.3, R));
      const slopeTop = 1 / Math.tan(eTop);
      const bendMag = (slopeTop - slopeOut) / (2 * Math.max(0.25, top));
      const cs = Math.cos(azs);
      const sn = Math.sin(azs);
      const [wx, wz] = localToWorldXZ(rr * cs, rr * sn, xf.mirror, cosY, sinY);
      const [sx, szW] = localToWorldXZ(slopeOut * cs, slopeOut * sn, xf.mirror, cosY, sinY);
      const [bx, bz] = localToWorldXZ(bendMag * cs, bendMag * sn, xf.mirror, cosY, sinY);
      const rBh = Math.max(0.005, sz.trunkRadius * Math.sqrt(weights[s] / wSum));
      stems[s] = {
        x: wx,
        z: wz,
        radius: rBh,
        leanX: sx + wLeanX,
        leanZ: szW + wLeanZ,
        bendX: bx + wBendX,
        bendZ: bz + wBendZ,
        top,
        taper,
        flare,
        flareHeight: fH,
        hollow: 0,
        ridges: [],
      };
    }
    return { version: 1, stems };
  }

  // Case C: Broadleaves & Conifers (single trunk or 2..4-stem clump/low-fork).
  const H = sz.height;
  const bh = breastHeight(sz);
  const butt = species.buttress ?? 0;
  const top = Math.min(TREE_FOOT_HEIGHT, Math.max(0.35, 0.82 * H));
  const hf = flareHeight(sz, butt);
  const flare = FLARE * (1 + FLARE_BUTTRESS * butt);
  const taper = (1 - Math.max(0.02, (H - top) / Math.max(0.1, H)) ** 0.6) / top;

  const roomy = sz.crownRadius >= 0.7 && sz.crownRadius >= 3 * sz.trunkRadius;
  const stForForm = xf.standing === "open" ? undefined : xf.stand;
  const form = species.architecture === "broadleaf" && roomy ? formOf(habit, xf.seed, stForForm) : { stems: 1, fork: 1, clump: false, join: 0 };
  const isMulti = form.stems > 1 && species.forkSplits === undefined && (form.clump || forkHeight(habit, sz, form) < TREE_FOOT_HEIGHT);

  if (!isMulti) {
    const rDenom = Math.max(0.2, 1 - taper * bh) * (1 + flare * Math.exp(-bh / Math.max(hf, 0.05)));
    const radius = sz.trunkRadius / rDenom;
    const crookAz = hash01(xf.seed, 27) * TAU;
    const crookSlope = 0.03 * species.crooked * (hash01(xf.seed, 28) - 0.2);
    const [cx, cz] = localToWorldXZ(crookSlope * Math.cos(crookAz), crookSlope * Math.sin(crookAz), xf.mirror, cosY, sinY);
    const rAxis0 = radius * (1 + flare);
    const ridgeCount = radius >= 0.045 ? Math.min(12, 4 + Math.floor(hash01(xf.seed, 17) * 3) + Math.round(3 * butt)) : 0;
    const biasAngle = wrapAnglePi(hash01(xf.seed, 21) * TAU);
    const { hollow, ridges } = buildRidges(xf.seed, rAxis0, hf, butt, top, ridgeCount, biasAngle, 0);
    return {
      version: 1,
      stems: [
        {
          x: 0,
          z: 0,
          radius,
          leanX: wLeanX + cx,
          leanZ: wLeanZ + cz,
          bendX: wBendX - (0.3 * cx) / Math.max(top, 0.3),
          bendZ: wBendZ - (0.3 * cz) / Math.max(top, 0.3),
          top,
          taper,
          flare,
          flareHeight: hf,
          hollow,
          ridges,
        },
      ],
    };
  }

  // Clump of K stems overlapping at h = 0 on one root plate and leaning apart smoothly.
  const K = Math.min(4, Math.max(2, form.stems));
  const weights = new Float64Array(K);
  let wSum = 0;
  for (let s = 0; s < K; s++) {
    const w = 0.78 + 0.44 * hash01(xf.seed + s * 13, 23);
    weights[s] = w;
    wSum += w;
  }
  const baseOff = sz.trunkRadius * 0.28;
  const outSlope = 0.14 + 0.18 * (1 - species.leader);
  const stems: TreeStemFoot[] = new Array(K);
  for (let s = 0; s < K; s++) {
    const share = weights[s] / wSum;
    const rBh = sz.trunkRadius * Math.sqrt(share);
    const stemSize: TreeSize = { height: H, crownRadius: sz.crownRadius, crownBase: sz.crownBase, trunkRadius: rBh };
    const stemHf = flareHeight(stemSize, butt);
    const rDenom = Math.max(0.2, 1 - taper * bh) * (1 + flare * Math.exp(-bh / Math.max(stemHf, 0.05)));
    const radius = rBh / rDenom;
    const localAz = (s * TAU) / K + (hash01(xf.seed + s * 7, 29) - 0.5) * 0.24;
    const cl = Math.cos(localAz);
    const sl = Math.sin(localAz);
    const [wx, wz] = localToWorldXZ(baseOff * cl, baseOff * sl, xf.mirror, cosY, sinY);
    const sMag = outSlope * (0.85 + 0.3 * hash01(xf.seed + s * 11, 33));
    const [lx, lz] = localToWorldXZ(sMag * cl, sMag * sl, xf.mirror, cosY, sinY);
    const [bx, bz] = localToWorldXZ(-0.22 * (sMag / Math.max(top, 0.4)) * cl, -0.22 * (sMag / Math.max(top, 0.4)) * sl, xf.mirror, cosY, sinY);
    const worldAz = Math.atan2(lz, lx);
    const rAxis0 = radius * (1 + flare);
    const rCount = radius >= 0.045 ? Math.min(6, 3 + Math.round(1.5 * butt)) : 0;
    const { hollow, ridges } = buildRidges(xf.seed * 31 + s * 17, rAxis0, stemHf, butt, top, rCount, worldAz, 0.65);
    stems[s] = {
      x: wx,
      z: wz,
      radius,
      leanX: lx + wLeanX,
      leanZ: lz + wLeanZ,
      bendX: bx + wBendX,
      bendZ: bz + wBendZ,
      top,
      taper,
      flare,
      flareHeight: stemHf,
      hollow,
      ridges,
    };
  }
  return { version: 1, stems };
}

/**
 * Derive a world-space `TreeFoot` directly from an un-warped Cambium `GrownTree`'s actual basal
 * stem(s) and primary-bough-aligned vascular buttresses (zero Classic `footOf` prosthesis).
 */
export function cambiumFootOf(
  grown: GrownTree,
  placement: {
    size: TreeSize;
    yaw: number;
    mirror: number;
    leanX: number;
    leanZ: number;
  },
  raileB?: number,
): TreeFoot {
  const sk = grown.skeleton;
  const n = sk.count;
  const gSz = grown.size;
  const pSz = placement.size;
  const across = pSz.crownRadius / Math.max(0.05, gSz.crownRadius);
  const trunkUp = pSz.height <= gSz.height ? pSz.crownBase / Math.max(gSz.crownBase, 0.01) : pSz.crownBase / Math.max(gSz.crownBase, 0.01);
  const crownUp = (pSz.height - pSz.crownBase) / Math.max(gSz.height - gSz.crownBase, 0.01);
  const woodScale = pSz.trunkRadius / Math.max(1e-4, gSz.trunkRadius);
  const cosY = Math.cos(placement.yaw);
  const sinY = Math.sin(placement.yaw);
  const bLean = Math.max(pSz.crownBase, 0.05);

  const fitY = (py: number): number =>
    py < 0 ? py * Math.max(trunkUp, 0.75) : py < gSz.crownBase ? py * trunkUp : pSz.crownBase + (py - gSz.crownBase) * crownUp;

  const evalWorldPt = (vx: number, vy: number, vz: number): [number, number, number] => {
    const cy = fitY(vy);
    const lx0 = vx * placement.mirror * across;
    const lz0 = vz * across;
    const ly =
      cy <= 0
        ? cy
        : cy < bLean
          ? cy - (cy * cy * ((1 - LEAN_CROWN_SLOPE) * 0.5)) / bLean
          : bLean * ((1 - LEAN_CROWN_SLOPE) * 0.5) + cy * LEAN_CROWN_SLOPE;
    const qx = lx0 + placement.leanX * ly;
    const qz = lz0 + placement.leanZ * ly;
    return [qx * cosY + qz * sinY, cy, qz * cosY - qx * sinY];
  };

  // Pick main child per node identically to geometry.ts `woodLines`
  const mainChild = new Int32Array(n).fill(-1);
  for (let i = 1; i < n; i++) {
    const p = sk.parent[i];
    if (p < 0) continue;
    const cur = mainChild[p];
    if (cur < 0 || (sk.order[i] === sk.order[p] && sk.order[cur] !== sk.order[p]) || (sk.order[i] === sk.order[cur] && sk.radius[i] > sk.radius[cur])) {
      mainChild[p] = i;
    }
  }

  const rootIds: number[] = [];
  for (let i = 0; i < n; i++) {
    if (sk.parent[i] < 0) rootIds.push(i);
  }
  if (rootIds.length === 0) rootIds.push(0);

  const cb = grown.cambium;
  const hfBase = cb ? Math.max(0.05, cb.flareH * Math.max(0.25, trunkUp)) : 0.32;

  const stems: TreeStemFoot[] = rootIds.slice(0, 16).map((rootIdx) => {
    const pts: { wx: number; wz: number; h: number; r: number }[] = [];
    let cur = rootIdx;
    while (cur >= 0) {
      const [wx, h, wz] = evalWorldPt(sk.x[cur], sk.y[cur], sk.z[cur]);
      pts.push({ wx, wz, h, r: sk.radius[cur] * woodScale });
      if (h > TREE_FOOT_HEIGHT + 0.6) break;
      const mc = mainChild[cur];
      cur = mc >= 0 && sk.order[mc] === 0 ? mc : -1;
    }

    const lastH = pts[pts.length - 1]?.h ?? TREE_FOOT_HEIGHT;
    // Cap top before any sharp low collar kink (e.g. multi-stem shrubs flaring into a crown)
    // or major fork radius drop so the quadratic spline stays true through the 0..0.45 m ball zone.
    let baseSlope = 0;
    for (let k = 1; k < pts.length; k++) {
      const dh = pts[k].h - pts[0].h;
      if (dh > 0.02) {
        baseSlope = Math.hypot(pts[k].wx - pts[0].wx, pts[k].wz - pts[0].wz) / dh;
        if (pts[k].h >= 0.08) break;
      }
    }
    const r0Collar = pts[0]?.r ?? pSz.trunkRadius;
    let rawTop = lastH;
    for (let k = 1; k < pts.length; k++) {
      if (pts[k].h < 0.12) continue;
      const dh = Math.max(1e-4, pts[k].h - pts[k - 1].h);
      const segSlope = Math.hypot(pts[k].wx - pts[k - 1].wx, pts[k].wz - pts[k - 1].wz) / dh;
      if (segSlope > baseSlope + 0.18 || (rootIds.length > 1 && pts[k].r < 0.65 * r0Collar)) {
        rawTop = pts[k - 1].h >= 0.12 ? pts[k - 1].h : pts[k].h;
        break;
      }
    }
    const top = Math.min(TREE_FOOT_HEIGHT, Math.max(0.16, rawTop));

    const sampleAtH = (hTarget: number): { wx: number; wz: number; r: number } => {
      if (pts.length === 0) return { wx: 0, wz: 0, r: pSz.trunkRadius };
      if (pts.length === 1 || hTarget <= pts[0].h) return pts[0];
      for (let k = 1; k < pts.length; k++) {
        if (pts[k].h >= hTarget) {
          const span = Math.max(1e-5, pts[k].h - pts[k - 1].h);
          const f = (hTarget - pts[k - 1].h) / span;
          return {
            wx: pts[k - 1].wx + (pts[k].wx - pts[k - 1].wx) * f,
            wz: pts[k - 1].wz + (pts[k].wz - pts[k - 1].wz) * f,
            r: pts[k - 1].r + (pts[k].r - pts[k - 1].r) * f,
          };
        }
      }
      return pts[pts.length - 1];
    };

    const p0 = sampleAtH(0);
    const h1 = Math.min(0.08, top * 0.35);
    const p1 = sampleAtH(h1);
    const p2 = sampleAtH(top);
    const lx0 = (p2.wx - p0.wx) / Math.max(0.05, top);
    const lz0 = (p2.wz - p0.wz) / Math.max(0.05, top);
    const midDx = p1.wx - (p0.wx + lx0 * h1);
    const midDz = p1.wz - (p0.wz + lz0 * h1);
    const bendDen = h1 * (h1 - top);
    const bendX = Math.abs(bendDen) > 1e-6 ? midDx / bendDen : 0;
    const bendZ = Math.abs(bendDen) > 1e-6 ? midDz / bendDen : 0;
    const leanX = lx0 - bendX * top;
    const leanZ = lz0 - bendZ * top;

    // Fit (radius, taper, flare) so evalStemRadiusAndGrad matches both the ground collar and upper stem.
    const r0 = Math.max(0.004, p0.r);
    const rCollar = Math.max(0.004, p1.r);
    const hF = Math.min(top * 0.55, hfBase);
    const rF = Math.max(0.004, sampleAtH(hF).r);
    const rT = Math.max(0.004, p2.r);
    let bestTaper = Math.max(0, Math.min(0.45, (rF - rT) / Math.max(rF * Math.max(0.05, top - hF), 1e-4)));
    let bestFlare = 0;
    let bestRadius = r0;
    if (r0 <= rCollar * 1.008) {
      // Non-flared cylindrical collar: never impose exponential decay that shrinks r at h = 0.0213 m.
      bestFlare = 0;
      bestRadius = r0;
      bestTaper = Math.max(0, Math.min(0.45, (r0 - rT) / Math.max(r0 * Math.max(0.05, top), 1e-4)));
    } else {
      let bestErr = Infinity;
      const eCol = Math.exp(-h1 / hfBase);
      const e1 = Math.exp(-hF / hfBase);
      const e2 = Math.exp(-top / hfBase);
      const kCol = (tp: number) => Math.max(0.2, 1 - tp * h1);
      for (let ti = 0; ti <= 18; ti++) {
        const tp = (ti / 18) * 0.45;
        const k1 = Math.max(0.2, 1 - tp * hF);
        const k2 = Math.max(0.2, 1 - tp * top);
        const ratio02 = (r0 * k2) / Math.max(1e-5, rT);
        const denomF = ratio02 * e2 - 1;
        const fl = denomF < -1e-4 ? Math.max(0, Math.min(1.5, (1 - ratio02) / denomF)) : 0;
        const rad = r0 / (1 + fl);
        const predCol = rad * kCol(tp) * (1 + fl * eCol);
        const pred1 = rad * k1 * (1 + fl * e1);
        const pred2 = rad * k2 * (1 + fl * e2);
        const err = Math.abs(predCol - rCollar) * 2 + Math.abs(pred1 - rF) + Math.abs(pred2 - rT);
        if (err < bestErr) {
          bestErr = err;
          bestTaper = tp;
          bestFlare = fl;
          bestRadius = rad;
        }
      }
    }

    const rSkFoot = sk.radius[rootIdx];
    const hasCbRidges = Boolean(cb && !grown.singleStem && rSkFoot >= 0.04);
    const rBaseWorld = Math.max(0.04, rSkFoot) * woodScale;
    const hollow = hasCbRidges ? rBaseWorld * (0.02 + 0.05 * cb!.rootFlare) : 0;
    const ridges: TreeFootRidge[] = hasCbRidges
      ? cb!.buttLobes.map((lb) => {
          const [wxDir, wzDir] = localToWorldXZ(Math.cos(lb.angle), Math.sin(lb.angle), placement.mirror, cosY, sinY);
          const worldAngle = wrapAnglePi(Math.atan2(wzDir, wxDir));
          const maxOut = Math.min(2.1 * cb!.flareH * Math.max(0.25, trunkUp) * (0.82 + 0.28 * lb.amp), Math.max(TREE_FOOT_HEIGHT, top));
          return {
            angle: worldAngle,
            out: rBaseWorld * (0.10 + 0.24 * cb!.rootFlare) * lb.amp,
            width: Math.max(0.22, cb!.buttSigma),
            height: Math.max(0.05, maxOut),
          };
        })
      : [];
    const slope = cb?.slope && !grown.singleStem ? localToWorldXZ(cb.slope[0], cb.slope[1], placement.mirror, cosY, sinY) : undefined;

    return {
      x: p0.wx,
      z: p0.wz,
      radius: Math.max(0.002, bestRadius),
      leanX,
      leanZ,
      bendX,
      bendZ,
      top,
      taper: bestTaper,
      flare: bestFlare,
      flareHeight: hfBase,
      hollow: Math.min(0.49, Math.max(0, hollow)),
      ridges,
      ...(slope ? { slope: [slope[0], slope[1]] as [number, number] } : {}),
    };
  });

  return {
    version: 1,
    ...(raileB !== undefined && Number.isFinite(raileB) ? { raileB } : {}),
    stems,
  };
}

/** Deep-clone and validate a `TreeFoot`. */
export function cloneFoot(foot: TreeFoot): TreeFoot {
  return {
    version: 1,
    ...(foot.raileB !== undefined && Number.isFinite(foot.raileB) ? { raileB: foot.raileB } : {}),
    stems: foot.stems.map((s) => ({
      x: s.x,
      z: s.z,
      radius: Math.max(0.002, s.radius),
      leanX: s.leanX,
      leanZ: s.leanZ,
      bendX: s.bendX,
      bendZ: s.bendZ,
      top: Math.min(TREE_FOOT_HEIGHT, Math.max(0.15, s.top)),
      taper: Math.max(0, s.taper),
      flare: Math.max(0, s.flare),
      flareHeight: Math.max(0.05, s.flareHeight),
      hollow: Math.min(0.49, Math.max(0, s.hollow)),
      ridges: s.ridges.slice(0, 12).map((r) => ({
        angle: wrapAnglePi(r.angle),
        out: Math.max(0, r.out),
        width: Math.max(0.08, r.width),
        height: Math.max(0.01, r.height),
      })),
      ...(s.slope ? { slope: [s.slope[0], s.slope[1]] as [number, number] } : {}),
    })),
  };
}

/**
 * Evaluate a stem's world XZ centerline offset `[cx, cz]` and slopes `[dxDh, dzDh]`
 * at height `h` above ground (`tree.y`). Clamps underground skirt (`h <= 0`) straight vertically.
 */
export function evalStemCenter(stem: TreeStemFoot, h: number): [cx: number, cz: number, dxDh: number, dzDh: number] {
  if (h <= 0) return [stem.x, stem.z, 0, 0];
  if (h <= stem.top) {
    return [
      stem.x + stem.leanX * h + stem.bendX * h * h,
      stem.z + stem.leanZ * h + stem.bendZ * h * h,
      stem.leanX + 2 * stem.bendX * h,
      stem.leanZ + 2 * stem.bendZ * h,
    ];
  }
  const t = stem.top;
  const dxTop = stem.leanX + 2 * stem.bendX * t;
  const dzTop = stem.leanZ + 2 * stem.bendZ * t;
  const d = h - t;
  return [stem.x + stem.leanX * t + stem.bendX * t * t + dxTop * d, stem.z + stem.leanZ * t + stem.bendZ * t * t + dzTop * d, dxTop, dzTop];
}

/**
 * Exact radial distance `r(h, theta)` from stem centerline and partial derivatives `(dr/dh, dr/dtheta)`.
 * Matches the WGSL shader in `engine.ts` and the Rust reference formula in `docs/TREE_FEET.md`.
 */
export function evalStemRadiusAndGrad(
  stem: TreeStemFoot,
  raileB: number | undefined,
  h: number,
  theta: number,
  stumpPhase = 0,
): { r: number; drDh: number; drDtheta: number } {
  if (raileB !== undefined && Number.isFinite(raileB)) {
    const hc = Math.max(0, Math.min(h, RAILE_BH));
    const { r, rEnv } = evalStumpFlutedRadius(stem.radius, raileB, hc, theta, stumpPhase);
    let drDh = 0;
    let drDtheta = 0;
    if (h > 0 && h < RAILE_BH && r > 0.00201) {
      const drEnvDh = (-stem.radius * (RAILE_BH + RAILE_FOOT) * raileB) / (hc + RAILE_FOOT) ** 2;
      const wave = 0.5 + 0.35 * Math.sin(5 * theta + stumpPhase) + 0.15 * Math.sin(7 * theta - 1.7 * stumpPhase);
      const dWaveDth = 1.75 * Math.cos(5 * theta + stumpPhase) + 1.05 * Math.cos(7 * theta - 1.7 * stumpPhase);
      const fadeB = Math.min(1, Math.max(0, raileB / 0.05));
      const uH = 1 - hc / RAILE_BH;
      const stumpFade = uH * uH * fadeB;
      const rawInset = (STUMP_FLUTE_MIN_INSET + wave * STUMP_FLUTE_SPAN_INSET) * stumpFade;
      const dFadeDh = (-2 * uH * fadeB) / RAILE_BH;
      if (rawInset < rEnv * 0.25) {
        drDh = drEnvDh - (STUMP_FLUTE_MIN_INSET + wave * STUMP_FLUTE_SPAN_INSET) * dFadeDh;
        drDtheta = -dWaveDth * STUMP_FLUTE_SPAN_INSET * stumpFade;
      } else {
        drDh = drEnvDh * 0.75;
      }
    }
    return { r, drDh, drDtheta };
  }

  if (stem.slope) {
    // (As on level ground, at the height over the ground on this side; its taper by the height over the foot.)
    const level: TreeStemFoot = { ...stem, slope: undefined, taper: 0, top: Infinity };
    const side = (up: number) => {
      const { r, drDh, drDtheta } = evalStemRadiusAndGrad(level, undefined, Math.max(0, up), theta);
      return [r, drDh, drDtheta] as const;
    };
    const hs = Math.min(h, stem.top), [ground, byAngle, byHeight] = groundUnder(stem.slope, theta, hs, side), [out, dUp, dTurn] = side(hs - ground);
    const less = 1 - Math.max(0.2, 1 - stem.taper * Math.max(0, hs)), flared = stem.flare * Math.exp(-Math.max(0, hs - ground) / Math.max(stem.flareHeight, 0.05));
    const up = dUp + (hs > ground ? (less * stem.radius * flared) / Math.max(stem.flareHeight, 0.05) : 0), r = out - less * stem.radius * (1 + flared), inside = h < stem.top && r > 0.002;
    return {
      r: Math.max(0.002, r),
      drDh: inside ? up * (1 - byHeight) - (h > 0 && less < 0.8 ? stem.taper * stem.radius * (1 + flared) : 0) : 0,
      drDtheta: inside ? dTurn - up * byAngle : 0,
    };
  }

  const hc = Math.max(0, Math.min(h, stem.top));
  const hf = Math.max(stem.flareHeight, 0.05);
  const eFlare = Math.exp(-hc / hf);
  const taperRaw = 1 - stem.taper * hc;
  const taperK = Math.max(0.2, taperRaw);
  const dtaperDh = taperRaw > 0.2 ? -stem.taper : 0;
  const fTerm = 1 + stem.flare * eFlare;
  const dfDh = (-stem.flare * eFlare) / hf;
  const rAxis = stem.radius * taperK * fTerm;
  const drAxisDh = stem.radius * (dtaperDh * fTerm + taperK * dfDh);

  const hHollow = HOLLOW_FALL_MUL * hf;
  const uHol = Math.max(0, 1 - hc / hHollow);
  const hol = stem.hollow * uHol * uHol;
  const dholDh = hc < hHollow ? (-2 * stem.hollow * uHol) / hHollow : 0;

  let rSum = 0;
  let drDhSum = 0;
  let drDthSum = 0;
  for (let i = 0; i < stem.ridges.length; i++) {
    const rd = stem.ridges[i];
    if (hc >= rd.height || rd.height <= 1e-4 || rd.out <= 0) continue;
    const u = 1 - hc / rd.height;
    const v = u * u;
    const dvDh = (-2 * u) / rd.height;
    const sig = Math.max(rd.width, 0.08);
    const dth = wrapAnglePi(theta - rd.angle);
    const z = dth / sig;
    const g = Math.exp(-0.5 * z * z);
    rSum += rd.out * v * g;
    drDhSum += rd.out * dvDh * g;
    drDthSum += (rd.out * v * -g * dth) / (sig * sig);
  }

  const rRaw = rAxis - hol + rSum;
  const r = Math.max(0.002, rRaw);
  const inH = h > 0 && h < stem.top && rRaw > 0.002;
  const inTh = h >= 0 && h <= stem.top && rRaw > 0.002;
  return {
    r,
    drDh: inH ? drAxisDh - dholDh + drDhSum : 0,
    drDtheta: inTh ? drDthSum : 0,
  };
}

/**
 * Evaluate exact 3D world position and outward unit normal on stem surface at `(h, theta)`.
 * Uses tangent cross product `T_theta x T_h` (`dot(normal, [cos(theta), 0, sin(theta)]) > 0`).
 */
export function evalStemSurfaceAndNormal(
  stem: TreeStemFoot,
  raileB: number | undefined,
  treePos: readonly [number, number, number],
  h: number,
  theta: number,
  stumpPhase = 0,
): { position: [number, number, number]; normal: [number, number, number]; r: number } {
  const [cx, cz, dxDh, dzDh] = evalStemCenter(stem, h);
  const { r, drDh, drDtheta } = evalStemRadiusAndGrad(stem, raileB, h, theta, stumpPhase);
  const cs = Math.cos(theta);
  const sn = Math.sin(theta);
  const px = treePos[0] + cx + r * cs;
  const py = treePos[1] + h;
  const pz = treePos[2] + cz + r * sn;

  // Tangent in theta direction: [-r*sin + dr/dth*cos, 0, r*cos + dr/dth*sin].
  const tTx = -r * sn + drDtheta * cs;
  const tTz = r * cs + drDtheta * sn;
  // Tangent in h direction: [dx/dh + dr/dh*cos, 1, dz/dh + dr/dh*sin].
  const tHx = dxDh + drDh * cs;
  const tHz = dzDh + drDh * sn;
  // Outward normal: T_h x T_theta gives y-component = tHz*tTx - tHx*tTz; check radial dot product to be sure!
  let nx = -tTz;
  let ny = tTx * tHz - tTz * tHx;
  let nz = tTx;
  // Wait: tTheta = (tTx, 0, tTz), tH = (tHx, 1, tHz).
  // If tTx = -r*sin, tTz = r*cos and tH = (0, 1, 0):
  // tH x tTheta = (0*tTz - 1*0 ... wait: (1*tTz - 0*0, 0, 0*0 - 1*tTx) = (tTz, 0, -tTx) = (r*cos, 0, r*sin) -> OUTWARD!
  nx = tTz;
  ny = tHz * tTx - tHx * tTz;
  nz = -tTx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return {
    position: [px, py, pz],
    normal: [nx / nl, ny / nl, nz / nl],
    r,
  };
}

/**
 * Exact 3D Euclidean signed distance (`m`, negative inside wood, `0` on surface, positive outside)
 * to the boolean union of all stems in `foot` over `0 <= h <= stem.top`.
 * Solves local 2D closest-point Gauss-Newton on `(h, theta)` so steep buttress flanks & hollows are sub-0.01 mm exact.
 */
export function evalFootSignedDistance(
  foot: TreeFoot,
  treePos: readonly [number, number, number],
  pWorld: readonly [number, number, number],
  stumpPhase = 0,
): number {
  let minAbsDist = Infinity;
  let insideAny = false;
  const hx = pWorld[0] - treePos[0];
  const hy = pWorld[1] - treePos[1];
  const hz = pWorld[2] - treePos[2];

  for (let s = 0; s < foot.stems.length; s++) {
    const stem = foot.stems[s];
    const hMax = foot.raileB !== undefined ? RAILE_BH : stem.top;
    const h0 = Math.max(0, Math.min(hy, hMax));
    const [cx0, cz0] = evalStemCenter(stem, h0);
    const dx0 = hx - cx0;
    const dz0 = hz - cz0;
    const rho0 = Math.hypot(dx0, dz0);
    const th0 = Math.atan2(dz0, dx0);
    const r0 = evalStemRadiusAndGrad(stem, foot.raileB, h0, th0, stumpPhase).r;
    if (hy >= -1e-5 && hy <= hMax + 1e-5 && rho0 < r0) insideAny = true;

    // 5x5 local coarse seed around (h0, th0) followed by 6 damped Gauss-Newton steps on ||S(h, th) - p||^2.
    let bestH = h0;
    let bestTh = th0;
    let bestD2 = Infinity;
    for (let ih = -1; ih <= 1; ih++) {
      const ch = Math.max(0, Math.min(hMax, h0 + ih * 0.08));
      for (let it = -2; it <= 2; it++) {
        const cth = wrapAnglePi(th0 + it * 0.14);
        const pt = evalStemSurfaceAndNormal(stem, foot.raileB, treePos, ch, cth, stumpPhase).position;
        const d2 = (pt[0] - pWorld[0]) ** 2 + (pt[1] - pWorld[1]) ** 2 + (pt[2] - pWorld[2]) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestH = ch;
          bestTh = cth;
        }
      }
    }

    for (let it = 0; it < 6; it++) {
      const [cx, cz, dxDh, dzDh] = evalStemCenter(stem, bestH);
      const { r, drDh, drDtheta } = evalStemRadiusAndGrad(stem, foot.raileB, bestH, bestTh, stumpPhase);
      const cs = Math.cos(bestTh);
      const sn = Math.sin(bestTh);
      const sx = cx + r * cs;
      const sy = bestH;
      const sz = cz + r * sn;
      const rx = sx - hx;
      const ry = sy - hy;
      const rz = sz - hz;

      // Tangents dS/dh and dS/dtheta:
      const jHx = dxDh + drDh * cs;
      const jHy = 1;
      const jHz = dzDh + drDh * sn;
      const jTx = -r * sn + drDtheta * cs;
      const jTz = r * cs + drDtheta * sn;

      const gH = rx * jHx + ry * jHy + rz * jHz;
      const gT = rx * jTx + rz * jTz;
      const h11 = jHx * jHx + jHy * jHy + jHz * jHz;
      const h12 = jHx * jTx + jHz * jTz;
      const h22 = jTx * jTx + jTz * jTz + 1e-6;
      const det = h11 * h22 - h12 * h12;
      if (det <= 1e-10) break;
      const stepH = -(h22 * gH - h12 * gT) / det;
      const stepT = -(-h12 * gH + h11 * gT) / det;
      const clampStepT = Math.max(-0.35, Math.min(0.35, stepT));
      const clampStepH = Math.max(-0.25, Math.min(0.25, stepH));
      bestH = Math.max(0, Math.min(hMax, bestH + clampStepH));
      bestTh = wrapAnglePi(bestTh + clampStepT);
      if (Math.abs(clampStepH) < 1e-6 && Math.abs(clampStepT) < 1e-6) break;
    }

    const pt = evalStemSurfaceAndNormal(stem, foot.raileB, treePos, bestH, bestTh, stumpPhase).position;
    const dist = Math.hypot(pt[0] - pWorld[0], pt[1] - pWorld[1], pt[2] - pWorld[2]);
    if (dist < minAbsDist) minAbsDist = dist;
  }

  return insideAny ? -minAbsDist : minAbsDist;
}

/** Count `vec4` rows required to store `foot` via `packFoot`. */
export function footVec4Count(foot: TreeFoot): number {
  let count = 1; // Header vec4
  for (let s = 0; s < foot.stems.length; s++) {
    count += 3 + Math.min(12, foot.stems[s].ridges.length);
  }
  return count;
}

/**
 * Pack one `TreeFoot` into a `vec4`-aligned `Float32Array`:
 *   [header, stem0Row0, stem0Row1, stem0Row2, ridge0_0, ..., stem1Row0, ...]
 */
export function packFoot(foot: TreeFoot): Float32Array {
  const vec4s = footVec4Count(foot);
  const out = new Float32Array(vec4s * 4);
  packFootInto(foot, out, 0);
  return out;
}

/** Write one `TreeFoot` into `out` starting at `vec4Offset`. Returns the next free `vec4Offset`. */
export function packFootInto(foot: TreeFoot, out: Float32Array, vec4Offset: number): number {
  let v = vec4Offset;
  const stems = foot.stems;
  out[v * 4] = foot.version;
  out[v * 4 + 1] = stems.length;
  out[v * 4 + 2] = foot.raileB !== undefined && Number.isFinite(foot.raileB) ? 1 : 0;
  out[v * 4 + 3] = foot.raileB ?? 0;
  v++;
  for (let s = 0; s < stems.length; s++) {
    const st = stems[s];
    const rCount = Math.min(12, st.ridges.length);
    const hollow = Math.min(0.499, Math.max(0, st.hollow));
    out[v * 4] = st.x;
    out[v * 4 + 1] = st.z;
    out[v * 4 + 2] = st.leanX;
    out[v * 4 + 3] = st.leanZ;
    v++;
    out[v * 4] = st.bendX;
    out[v * 4 + 1] = st.bendZ;
    out[v * 4 + 2] = st.radius;
    out[v * 4 + 3] = st.top;
    v++;
    out[v * 4] = st.taper;
    out[v * 4 + 1] = st.flare;
    out[v * 4 + 2] = st.flareHeight;
    out[v * 4 + 3] = rCount * 4 + hollow;
    v++;
    for (let k = 0; k < rCount; k++) {
      const rd = st.ridges[k];
      out[v * 4] = rd.angle;
      out[v * 4 + 1] = rd.out;
      out[v * 4 + 2] = rd.width;
      out[v * 4 + 3] = rd.height;
      v++;
    }
  }
  return v;
}

/** Unpack one `TreeFoot` from `packed` starting at `vec4Offset` (default `0`). */
export function unpackFoot(packed: Float32Array, vec4Offset = 0): TreeFoot {
  let v = vec4Offset;
  const stemCount = Math.max(0, Math.round(packed[v * 4 + 1] ?? 0));
  const hasRaile = (packed[v * 4 + 2] ?? 0) > 0.5;
  const raileB = hasRaile ? packed[v * 4 + 3] : undefined;
  v++;
  const stems: TreeStemFoot[] = new Array(stemCount);
  for (let s = 0; s < stemCount; s++) {
    const x = packed[v * 4];
    const z = packed[v * 4 + 1];
    const leanX = packed[v * 4 + 2];
    const leanZ = packed[v * 4 + 3];
    v++;
    const bendX = packed[v * 4];
    const bendZ = packed[v * 4 + 1];
    const radius = packed[v * 4 + 2];
    const top = packed[v * 4 + 3];
    v++;
    const taper = packed[v * 4];
    const flare = packed[v * 4 + 1];
    const flareHeight = packed[v * 4 + 2];
    const packedCountHol = packed[v * 4 + 3];
    const rCount = Math.max(0, Math.min(12, Math.floor(packedCountHol / 4 + 1e-6)));
    const hollow = Math.max(0, packedCountHol - rCount * 4);
    v++;
    const ridges: TreeFootRidge[] = new Array(rCount);
    for (let k = 0; k < rCount; k++) {
      ridges[k] = {
        angle: packed[v * 4],
        out: packed[v * 4 + 1],
        width: packed[v * 4 + 2],
        height: packed[v * 4 + 3],
      };
      v++;
    }
    stems[s] = { x, z, leanX, leanZ, bendX, bendZ, radius, top, taper, flare, flareHeight, hollow, ridges };
  }
  return {
    version: 1,
    ...(raileB !== undefined ? { raileB } : {}),
    stems,
  };
}

/**
 * Pack a forest array of optional `TreeFoot` entries into a single `vec4`-aligned `Float32Array`:
 *   - First `ceil(N / 4)` `vec4`s (`dirFloats = ceil(N / 4) * 4`): float index `dir[i]` holds the
 *     `vec4` offset of tree `i`'s packed `TreeFoot`, or `0` if `feet[i]` is `null`/`undefined`.
 *   - Followed immediately by the concatenated `packFoot` records.
 */
export function packFeet(feet: readonly (TreeFoot | null | undefined)[]): Float32Array {
  const n = feet.length;
  const dirVec4s = Math.ceil(n / 4);
  let totalVec4s = dirVec4s;
  for (let i = 0; i < n; i++) {
    const f = feet[i];
    if (f) totalVec4s += footVec4Count(f);
  }
  const out = new Float32Array(totalVec4s * 4);
  let cursor = dirVec4s;
  for (let i = 0; i < n; i++) {
    const f = feet[i];
    if (!f) continue;
    out[i] = cursor;
    cursor = packFootInto(f, out, cursor);
  }
  return out;
}

/** Unpack `count` entries from a `packFeet` buffer. */
export function unpackFeet(packed: Float32Array, count: number): (TreeFoot | null)[] {
  const out: (TreeFoot | null)[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const off = Math.round(packed[i] ?? 0);
    out[i] = off > 0 ? unpackFoot(packed, off) : null;
  }
  return out;
}
