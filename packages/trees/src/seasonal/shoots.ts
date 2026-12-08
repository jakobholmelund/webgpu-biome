// Each growing axis owns a terminal bud. Side buds are born on a new growth
// unit and compete from the next flush onwards. Losing a terminal bud does
// not kill the supporting wood if younger axes still depend on it.
import { habitAt, youthOf } from "../age.ts";
import { Random } from "../random.ts";
import type { TreeSpecies } from "../species.ts";
import { closedness, type Stand } from "../stand.ts";
import type { TreeSize } from "../tree.ts";
import { ShootSky } from "./sky.ts";
import { bearsLeafySpurs, isWhorledConifer, standAtFlush, type SeasonalGrowthOptions, type SeasonalNode, type SeasonalSkeleton } from "./types.ts";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const DEG = Math.PI / 180;
const MAX_FLUSHES = 40;
const MAX_NODES = 3600;
const CROWN_SAMPLES = 128;

interface Axis {
  parent: number;
  tip: number;
  base: number;
  order: number;
  // A replacement trunk stays a higher genealogical order, but its side
  // branches develop as first-order scaffolds on the replacement axis.
  rank: number;
  units: number;
  heading: [number, number, number];
  phase: number;
  vigour: number;
  upright: boolean;
  active: boolean;
  shortShoot?: boolean;
  hungry: number;
  light: number;
  towardsX: number;
  towardsZ: number;
  demand: number;
  budget: number;
  spaceX: number;
  spaceY: number;
  spaceZ: number;
  openings: number;
}

interface RestingBud {
  node: number;
  axis: number;
  light: number;
  heading: Axis["heading"];
}

interface AxillaryBud {
  shoot: Axis;
  priority: number;
}

interface ScaffoldBud {
  node: number;
  axis: number;
  bright: number;
}

// Rest pose is stored relative to the parent. Bending updates this growth
// unit and carries its descendants with it without stretching any segment.
interface GrowthUnit {
  dx: number;
  dy: number;
  dz: number;
  length: number;
  set: number;
  died: number;
}

function unit(x: number, y: number, z: number): [number, number, number] {
  const length = Math.hypot(x, y, z);
  return length > 1e-9 ? [x / length, y / length, z / length] : [0, 1, 0];
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function hardwoodSpread(sp: TreeSpecies): number {
  return sp.architecture === "broadleaf" && sp.leafKind !== "pine" ? 1 - sp.leader : 0;
}

/** Pines that develop spreading adult crowns in place of a single whorled leader. */
function isCrownPine(sp: TreeSpecies): boolean {
  return sp.architecture === "broadleaf" && sp.leafKind === "pine";
}

/** Fine-twigged broadleaves with a distinct leader and moderately drooping sprays (e.g. Silver birch). */
function isPendulousLeaderBroadleaf(sp: TreeSpecies): boolean {
  return sp.architecture === "broadleaf" && sp.leafKind === "small" && (sp.weep ?? 0) >= 0.25 && (sp.weep ?? 0) < 0.65 && sp.leader >= 0.4;
}

function startingStems(sp: TreeSpecies, options: SeasonalGrowthOptions, rng: Random): number {
  if (options.singleStem) return 1;
  if (Number.isFinite(options.footStems)) return clamp(Math.round(options.footStems!), 1, 16);
  if (sp.architecture === "shrub") return clamp(Math.round(sp.stems), 2, 16);
  if (sp.stemRange && rng.chance(sp.stemShare ?? 0)) return clamp(Math.round(rng.range(...sp.stemRange)), 2, 8);
  return 1;
}

function newAxis(parent: number, tip: number, order: number, heading: Axis["heading"], vigour: number, upright: boolean, rng: Random, rank = order): Axis {
  return { parent, tip, base: tip, order, rank, units: 0, heading, phase: rng.range(0, 2 * Math.PI), vigour, upright,
    active: true, hungry: 0, light: 1, towardsX: 0, towardsZ: 0, demand: 0, budget: 0,
    spaceX: 0, spaceY: 0, spaceZ: 0, openings: 0 };
}

function crownSamples(sp: TreeSpecies, phase: number) {
  const peak = Number.isFinite(sp.crownPeak) ? clamp(sp.crownPeak!, 0, 0.95) : 0.28;
  const round = Number.isFinite(sp.crownRound) ? clamp(sp.crownRound!, 0.8, 8) : 2;
  return Array.from({ length: CROWN_SAMPLES }, (_, j) => {
    const level = (j + 0.5) / CROWN_SAMPLES;
    const azimuth = phase + j * GOLDEN;
    const rise = Math.max(0, (level - peak) / (1 - peak));
    return { level, ux: Math.cos(azimuth), uz: Math.sin(azimuth), reach: (1 - rise ** round) ** (1 / round) };
  });
}

// A broad crown is built by its separate outer shoot systems. Sample open
// growing space over the developing crown and let the nearest extending bud
// claim each opening. This guides living wood before extension; site light
// and the bud's own heading still determine whether and how far it grows.
function shareCrownSpace(axes: Axis[], nodes: SeasonalNode[], size: TreeSize, samples: ReturnType<typeof crownSamples>, flush: number, typical: number, stand?: Stand): void {
  const tips = axes.filter(a => a.active && !a.shortShoot && a.rank > 0);
  if (!tips.length) return;
  for (const a of tips) a.spaceX = a.spaceY = a.spaceZ = a.openings = 0;
  const stage = Math.min(1, 0.32 + (flush - 1) / typical);
  const R = size.crownRadius * stage, H = size.height * stage;
  const base = size.crownBase * stage;
  for (const { level, ux, uz, reach } of samples) {
    const side = stand ? 1 - 0.45 * closedness(stand, ux, uz) * (1 - level) : 1;
    const r = R * side * reach;
    const x = r * ux, y = base + level * (H - base), z = r * uz;
    let nearest: Axis | undefined, best = Infinity;
    for (const a of tips) {
      const n = nodes[a.tip];
      const xx = x - n.x, yy = y - n.y, zz = z - n.z;
      const d2 = xx * xx + yy * yy + zz * zz;
      if (d2 >= best) continue;
      // An expanding crown has gaps behind old limbs too. A side bud can
      // take one of those, but bending the continuing limb back into it
      // closes a hook. Only openings in the forward cone belong to this tip.
      const forward = xx * a.heading[0] + yy * a.heading[1] + zz * a.heading[2];
      if (forward <= 0 || forward * forward < 0.12 * d2) continue;
      if (a.rank <= 2 && yy < -0.08 * R) continue;
      best = d2;
      nearest = a;
    }
    if (!nearest || best < (0.075 * R) ** 2) continue;
    const tip = nodes[nearest.tip], d = Math.sqrt(best);
    nearest.spaceX += (x - tip.x) / d;
    nearest.spaceY += (y - tip.y) / d;
    nearest.spaceZ += (z - tip.z) / d;
    nearest.openings++;
  }
}

// Light gathered by all descendant shoots travels down to the roots. Each
// fork then divides that supply between its tip and its child axes. A shoot
// with a thriving daughter keeps its share even after its own tip has died.
function distribute(axes: Axis[], nodes: SeasonalNode[], sky: ShootSky, leader: number): void {
  const own = new Float64Array(axes.length);
  const weights = new Float64Array(axes.length);
  const imported = new Float64Array(axes.length);
  let supply = 0, rootDemand = 0;
  for (let i = axes.length - 1; i >= 0; i--) {
    const a = axes[i];
    if (a.active) {
      const sample = sky.sample(nodes[a.tip]);
      a.light = sample.light;
      a.towardsX = sample.x;
      a.towardsZ = sample.z;
      const capture = a.light * (a.shortShoot ? 0.55 : 1);
      supply += capture;
      own[i] = capture * a.vigour * (1 + leader * (a.upright ? 0.70 : 0.35));
      weights[i] += own[i];
    }
    a.demand = weights[i];
    // A large lateral does not capture the entire fork simply because it
    // already carries many tips. Conductance grows sublinearly, and a strong
    // terminal competes with the whole lateral at its point of insertion.
    imported[i] = a.demand ** 0.91 * (a.upright ? 1.05 : 0.92 + 0.08 * a.vigour);
    if (a.parent >= 0) weights[a.parent] += imported[i];
    else rootDemand += imported[i];
    a.budget = 0;
  }
  for (let i = 0; i < axes.length; i++) if (axes[i].parent < 0) axes[i].budget = supply * imported[i] / Math.max(rootDemand, 0.001);
  for (let i = 0; i < axes.length; i++) {
    const a = axes[i];
    if (a.parent >= 0) {
      const parent = axes[a.parent];
      a.budget = parent.budget * imported[i] / Math.max(parent.demand, 0.001);
    }
  }
  for (let i = 0; i < axes.length; i++) {
    const a = axes[i];
    a.budget = a.budget * own[i] / Math.max(a.demand, 0.001);
  }
}

function sideHeading(a: Axis, sp: TreeSpecies, at: SeasonalNode, size: TreeSize, slot: number, count: number, rng: Random, takeover: boolean, spiralOnReplacement = false, whorledConifer = false): Axis["heading"] {
  const [dx, dy, dz] = a.heading;
  const height = clamp(at.y / size.height, 0, 1);
  let angle = sp.branchAngle;
  if (a.rank === 0 && sp.limbAngle) angle = sp.limbAngle[1] + (sp.limbAngle[0] - sp.limbAngle[1]) * height;
  // Shoots of a spreading hardwood ascend before their carried weight bends
  // them into the mature limb angle. Inserting new shoots at the already
  // loaded angle flattens the entire lower crown against the ground.
  const spreading = hardwoodSpread(sp);
  if (a.rank === 0) angle -= 24 * spreading;
  angle = clamp(angle + rng.gauss() * sp.branchAngleSpread * 0.5, 12, 93) * DEG;
  if (takeover) angle = sp.forkSplits ? Math.max(36 * DEG, angle * 0.82) : angle * 0.62;
  let phi = a.phase + a.units * GOLDEN;
  if (!takeover && sp.phyllotaxis === "opposite") phi = a.phase + a.units * Math.PI / 2;
  else if (!takeover && sp.phyllotaxis === "distichous") phi = a.phase + (a.units % 2) * Math.PI;
  if (count > 1) phi += 2 * Math.PI * slot / count;

  if (isCrownPine(sp) && !sp.forkSplits && a.order > 0 && a.rank > 0) {
    // In irregular pine crowns, lateral buds fan out from the long shoot.
    // A lit upper bough turns its candles farther upwards than a lower one.
    const level = clamp((at.y - size.crownBase) / (size.height - size.crownBase), 0, 1);
    const side = (a.units + slot) % 2 ? 1 : -1;
    const az = Math.atan2(dz, dx) + side * angle * rng.range(0.72, 1.20);
    const pitch = 0.40 * Math.atan2(dy, Math.hypot(dx, dz)) + rng.range(-0.18, 0.35) - 0.25 + 0.53 * level;
    return [Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch)];
  }
  if (takeover && a.order > 0 && spreading > 0.35) {
    // A reiterated shoot ascends to one side of the supporting bough.
    const az = Math.atan2(dz, dx) + (slot ? -1 : 1) * rng.range(30, 61) * DEG;
    const pitch = clamp(Math.asin(clamp(dy, -1, 1)) * 0.65 + rng.range(10, 24) * DEG, 20 * DEG, 62 * DEG);
    return [Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch)];
  }

  if (!takeover && spreading > 0.40 && a.rank > 0 && a.rank <= 2 && (sp.weep ?? 0) < 0.55) {
    // The upper-side buds of a sunlit scaffold make new upright crowns.
    // Alternate sides of the limb so the daughters open fans over the gaps.
    const sign = (a.units + slot) % 2 === 0 ? 1 : -1;
    // A bud on a low, outward-running limb first shares some of its parent's
    // direction. Subsequent flushes can rise as the limb clears the ground.
    const sweep = lowBoughSweep(at, size, sp);
    const az = Math.atan2(dz, dx) + sign * angle * rng.range(0.75, 1.45) * (1 - 0.47 * sweep);
    const rise = clamp(0.34 * dy + rng.range(0.22, 0.91) * spreading, 0.15, 0.97);
    const pitch = rise + 0.42 * sweep * (Math.asin(clamp(dy, -1, 1)) - rise);
    return [Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch)];
  }
  if (!takeover && !spiralOnReplacement && a.rank === 0 && a.order > 0) {
    const az = Math.atan2(dz, dx) + Math.sin(phi) * 1.8;
    return [Math.cos(az) * Math.sin(angle), Math.cos(angle), Math.sin(az) * Math.sin(angle)];
  }

  // Conifer branchlets lie in sprays on either side of a bough, whereas
  // primary boughs emerge radially in whorls about the main stem.
  if (a.order > 0 && sp.architecture === "conifer") {
    if (whorledConifer) {
      const side = count > 1 ? (slot % 2 === 0 ? 1 : -1) : (a.units % 2 ? 1 : -1);
      const az = Math.atan2(dz, dx) + side * clamp(angle * 0.85, 25 * DEG, 72 * DEG);
      const hang = sp.sprayHang ?? 0;
      return unit(Math.cos(az) * (1 - 0.35 * hang), 0.35 * dy + 0.04 - 0.58 * hang, Math.sin(az) * (1 - 0.35 * hang));
    }
    const az = Math.atan2(dz, dx) + (a.units % 2 ? 1 : -1) * angle;
    return unit(Math.cos(az), 0.45 * dy + 0.08 - 0.23 * (sp.sprayHang ?? 0), Math.sin(az));
  }
  if (a.order === 0 && (sp.architecture === "conifer" || dy > 0.88)) {
    const fastigiate = sp.architecture === "broadleaf" && sp.leafKind !== "pine" && sp.branchAngle < 25;
    const flare = fastigiate ? clamp(angle + 14 * DEG, 24 * DEG, 33 * DEG) : angle;
    return [Math.cos(phi) * Math.sin(flare), Math.cos(flare), Math.sin(phi) * Math.sin(flare)];
  }
  const horizontal = Math.hypot(dx, dz);
  const ux = horizontal > 0.02 ? -dz / horizontal : 1;
  const uz = horizontal > 0.02 ? dx / horizontal : 0;
  const vx = dy * uz, vy = dz * ux - dx * uz, vz = -dy * ux;
  const c = Math.cos(angle), s = Math.sin(angle), cp = Math.cos(phi), sn = Math.sin(phi);
  const fastigiate = sp.architecture === "broadleaf" && sp.leafKind !== "pine" && sp.branchAngle < 25;
  if (fastigiate && a.order > 0) {
    // Keep narrow fastigiate side shoots fanning out away from the bole rather than crossing back through it.
    const outDist = Math.hypot(at.x, at.z);
    const outX = outDist > 0.02 ? at.x / outDist : dx;
    const outZ = outDist > 0.02 ? at.z / outDist : dz;
    const sideSign = (a.units + slot) % 2 === 0 ? 1 : -1;
    return unit(
      c * dx + s * (0.45 * outX + sideSign * 0.72 * -outZ),
      Math.max(0.75, c * dy + 0.14),
      c * dz + s * (0.45 * outZ + sideSign * 0.72 * outX),
    );
  }
  const outward = a.order > 0 ? 0.18 / Math.max(size.crownRadius, Math.hypot(at.x, at.z)) : 0;
  return unit(c * dx + s * (cp * ux + sn * vx) + outward * at.x,
    c * dy + s * sn * vy + (a.order > 0 ? 0.12 : 0), c * dz + s * (cp * uz + sn * vz) + outward * at.z);
}

function lowBoughSweep(at: SeasonalNode, size: TreeSize, sp: TreeSpecies): number {
  if (!bearsLeafySpurs(sp)) return 0;
  const low = clamp(1 - at.y / (0.20 * size.height), 0, 1);
  const reach = clamp((Math.hypot(at.x, at.z) / size.crownRadius - 0.18) / 0.27, 0, 1);
  return low * reach * (1 - sp.leader);
}

// A low scaffold of a wide, weakly led crown can extend sideways for many seasons.
function lateralScaffold(a: Axis, nodes: SeasonalNode[], sp: TreeSpecies, size: TreeSize): number {
  if (a.upright || a.rank > 2 || a.rank < 1 || !bearsLeafySpurs(sp)) return 0;
  const lowerAngle = clamp(((sp.limbAngle?.[1] ?? sp.branchAngle) - 54) / 40, 0, 1);
  const crownDepth = size.height - size.crownBase;
  const low = clamp((size.crownBase + 0.54 * crownDepth - nodes[a.base].y) / (0.46 * crownDepth), 0, 1);
  const reach = Math.hypot(nodes[a.tip].x, nodes[a.tip].z) / size.crownRadius;
  return low * lowerAngle * (1 - sp.leader) * clamp(2.1 - 1.65 * reach, 0, 1) * (1 - (sp.weep ?? 0));
}

function extendHeading(a: Axis, nodes: SeasonalNode[], sp: TreeSpecies, size: TreeSize, lateral: number, stand: Stand | undefined, singleStem: boolean, rng: Random, competing = false, lightResponse = 1, whorledConifer = false, crownTopY = size.height): Axis["heading"] {
  const tip = nodes[a.tip];
  if (singleStem && a.order === 0 && tip.y < Math.max(size.crownBase, 1.3716)) return [0, 1, 0];
  const parent = nodes[tip.parent];
  const prev = a.units > 0 && parent ? unit(tip.x - parent.x, tip.y - parent.y, tip.z - parent.z) : a.heading;
  const maturity = clamp(tip.y / size.height, 0, 1);
  const umbrella = Number.isFinite(sp.crownRound) ? clamp((sp.crownRound! - 2) / 2, 0, 1) : 0;
  const terminalWeep = a.order >= 2 ? (sp.weep ?? 0) * clamp(a.units / 3, 0.2, 1) : 0;
  const spreading = hardwoodSpread(sp);
  const pine = isCrownPine(sp);
  const upright = a.upright && (a.rank === 0 || a.units < 6);
  let targetY = upright ? 0.98 : 0.14 + 0.44 * sp.bend;
  if (pine && !sp.forkSplits && a.rank > 0) targetY += 0.28 * clamp((tip.y - size.crownBase) / (size.height - size.crownBase), 0, 1);
  if (!whorledConifer && a.order === 1 && !upright && sp.limbCurveBack !== undefined) {
    targetY += 0.44 * Math.sin((a.units < 3 ? (sp.limbCurve ?? 0) : sp.limbCurveBack) * DEG);
  }
  // Keep primary structural limbs of a weeping-leader birch ascending while finer shoots carry the droop.
  if (a.order === 1 && !upright && isPendulousLeaderBroadleaf(sp)) targetY = Math.max(targetY, 0.24);
  if (sp.architecture === "shrub" && a.order === 0) targetY = 0.76;
  const fastigiate = sp.architecture === "broadleaf" && sp.leafKind !== "pine" && sp.branchAngle < 25;
  const trunkDist = Math.hypot(tip.x, tip.z);
  const collarClear = Math.max(0.78, 1.95 * size.trunkRadius);
  if (!upright) targetY += spreading * (a.rank === 1 ? 0.11 : 0.46) * (1 - terminalWeep);
  let persistence = upright ? 0.20 : 0.13;
  if (fastigiate && a.order >= 1 && !upright && trunkDist >= collarClear) {
    targetY = trunkDist > 0.68 * size.crownRadius ? 0.94 : 0.84;
    persistence = 0.28;
  }
  if (whorledConifer && !upright) {
    const baseEst = size.crownBase * (crownTopY / Math.max(0.1, size.height));
    const heightShare = clamp((tip.y - baseEst) / Math.max(0.2, crownTopY - baseEst), 0, 1);
    if (a.order === 1) {
      const curveUnits = Math.max(2, Math.round(0.42 * Math.max(4, (1 - heightShare) * 7)));
      const innerDeg = sp.limbCurve ?? sp.bend * 38;
      const outerDeg = sp.limbCurveBack ?? sp.bend * 22;
      const curveDeg = a.units < curveUnits ? innerDeg : outerDeg;
      targetY = clamp(0.05 + 0.72 * Math.sin(curveDeg * DEG) + 0.22 * heightShare, -0.78, 0.82);
      persistence = 0.36;
    } else if (a.order >= 2) {
      const hang = sp.sprayHang ?? 0;
      if (hang > 0.1) {
        targetY = clamp(0.05 - 0.88 * hang * clamp((a.units + 1) / 3, 0.35, 1), -0.90, 0.20);
        persistence = 0.28;
      } else {
        targetY = 0.06 + 0.20 * sp.bend;
        persistence = 0.22;
      }
    }
  }
  const skyTurn = whorledConifer && a.order === 0 ? 0.03 : lightResponse * (a.units === 0 ? 0.11 : 0.19);
  const drift = (whorledConifer && a.order === 0 ? 0.25 : 1) * (0.035 + 0.20 * sp.crooked) * (a.units === 0 ? 0.40 : 1);
  const centerPull = whorledConifer && a.order === 0 ? -0.10 / Math.max(0.5, size.crownRadius) : 0;
  let fastigiateOutX = 0, fastigiateOutZ = 0;
  if (fastigiate && a.order === 1 && trunkDist < collarClear) {
    const base = nodes[a.base];
    const rx = tip.x - base.x, rz = tip.z - base.z, rLen = Math.hypot(rx, rz);
    const [ox, oz] = rLen > 0.02 ? [rx / rLen, rz / rLen] : (() => {
      const hLen = Math.hypot(prev[0], prev[2]);
      return hLen > 1e-6 ? [prev[0] / hLen, prev[2] / hLen] : [Math.cos(a.phase), Math.sin(a.phase)];
    })();
    fastigiateOutX = 0.32 * ox;
    fastigiateOutZ = 0.32 * oz;
  }
  const edge = lightResponse * (stand?.lopsided ?? 0) * (1 - 0.65 * maturity) * (a.order === 0 ? 0.05 : 0.10);
  const flat = competing ? 0 : umbrella * Math.max(0, (maturity - 0.48) / 0.52);
  // A woody lateral near the ground develops an ascending tip. Weeping
  // twigs, whorled conifer boughs, and low shrubs keep their natural sag.
  const freeCrown = sp.architecture !== "shrub" && !whorledConifer && (sp.weep ?? 0) < 0.55;
  const lowReach = freeCrown && a.order > 0 ? clamp(1 - tip.y / (0.20 * size.height), 0, 1) : 0;
  const sweep = lowReach && !upright && a.rank <= 2 ? lowBoughSweep(tip, size, sp) : 0;
  const lift = lowReach * (0.30 + 0.45 * Math.max(0, -prev[1])) * (1 - 0.48 * sweep);
  const r = lateral ? Math.hypot(tip.x, tip.z) : 0;
  const outward = r > 0.01 * size.crownRadius ? 0.45 * lateral / r : 0;
  const up = persistence * (targetY - prev[1]) + lift - 0.28 * terminalWeep - 0.15 * flat - 0.23 * lateral;
  const straight = a.order === 0 ? 1 - 0.37 * sp.leader : a.rank === 0 ? 0.88 : 1;
  const vacant = a.openings ? (a.units === 0 ? 0.18 : 0.48) * (pine ? 1.2 : spreading) * (1 - 0.65 * terminalWeep) / a.openings : 0;
  return unit(straight * prev[0] + centerPull * tip.x + fastigiateOutX + outward * tip.x + vacant * a.spaceX + skyTurn * a.towardsX + edge * (stand?.openX ?? 0) + drift * rng.gauss(),
    prev[1] + up + vacant * a.spaceY * (1 - 0.75 * lateral) + 0.4 * drift * rng.gauss(),
    straight * prev[2] + centerPull * tip.z + fastigiateOutZ + outward * tip.z + vacant * a.spaceZ + skyTurn * a.towardsZ + edge * (stand?.openZ ?? 0) + drift * rng.gauss());
}

// A bud on a flexible side shoot can turn within a small forward cone.
// Compare equal-length extensions in the sky that existed before this flush.
function brighterExtension(sky: ShootSky, origin: SeasonalNode, heading: Axis["heading"], length: number): Axis["heading"] {
  const [x, y, z] = heading;
  const flat = Math.hypot(x, z);
  const sideX = flat > 1e-6 ? -z / flat : 1;
  const sideZ = flat > 1e-6 ? x / flat : 0;
  const upX = y * sideZ, upY = z * sideX - x * sideZ, upZ = -y * sideX;
  const probe = { ...origin };
  const lightAt = (d: Axis["heading"], step: number) => {
    probe.x = origin.x + d[0] * step;
    probe.y = origin.y + d[1] * step;
    probe.z = origin.z + d[2] * step;
    return sky.sample(probe).light;
  };
  const exposure = (d: Axis["heading"]) => 0.65 * lightAt(d, length) + 0.35 * lightAt(d, 0.6 * length);
  let best = heading, score = exposure(heading) + 0.025;
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3;
    const side = 0.45 * Math.cos(angle), pitch = 0.45 * Math.sin(angle);
    const d = unit(x + side * sideX + pitch * upX, y + pitch * upY, z + side * sideZ + pitch * upZ);
    if (origin.y + length * d[1] <= 0) continue;
    const candidate = exposure(d);
    if (candidate > score) { best = d; score = candidate; }
  }
  return best;
}

// Radial growth follows living foliage and retained structural wood. Young,
// slender internodes yield under the load they now carry; old wood retains
// the acquired posture. The next flush starts from these displaced tips.
function settle(nodes: SeasonalNode[], rest: GrowthUnit[], axes: Axis[], sp: TreeSpecies, size: TreeSize, flush: number, pipe: number, whorledConifer = false): void {
  const leaf = new Float64Array(nodes.length);
  const leverRadius = sp.architecture === "broadleaf" && sp.leafKind !== "pine" ? 0.016 + 0.014 * (1 - sp.stiffness) : 0;
  const distal = leverRadius ? new Float64Array(nodes.length) : undefined;
  const terminals = new Uint8Array(nodes.length);
  for (const a of axes) if (a.active) terminals[a.tip] = 1;
  const lives = terminals.slice();
  const retention = sp.leafKind === "pine" ? 3.0 : 2.2 + 3.0 * sp.foliageDepth;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i], a = axes[n.axis];
    n.alive = lives[i] === 1;
    // An active terminal also bears short shoots. It keeps producing leaves
    // while a long shoot is dormant or the geometric detail limit is reached.
    const recency = terminals[i] ? 1 : clamp(1 - (flush - n.born) / retention, 0, 1);
    n.foliage = n.alive && n.parent >= 0 ? recency * (0.2 + 0.8 * a.light) : 0;
    leaf[i] += n.foliage;
    if (n.parent >= 0) {
      lives[n.parent] |= lives[i];
      leaf[n.parent] += leaf[i];
      if (distal && n.alive) distal[n.parent] = Math.max(distal[n.parent], rest[i].length + distal[i]);
    }
    // A newly flushed shoot is still green wood; its last node is a thin
    // tip. The load of several leaf-bearing units produces a woody bough.
    const cambium = 0.22 + 0.78 * Math.min(1, (flush - n.born + 0.4) / 3);
    const terminal = 0.15 + 0.85 * Math.min(1, leaf[i] / 5);
    // A long lever needs a woody section even when it carries only a few
    // terminal sprays. The last unit has no distal lever and stays a twig.
    const support = distal ? distal[i] * leverRadius : 0;
    const wanted = Math.max(support, pipe * (0.06 + Math.sqrt(0.01 + leaf[i])) * terminal) * cambium;
    n.radius = Math.max(n.radius, n.radius + 0.36 * (wanted - n.radius));
  }
  const freeCrown = sp.architecture !== "shrub" && (sp.weep ?? 0) < 0.55;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], p = nodes[n.parent], r = rest[i];
    if (!p) continue;
    if (!n.alive) {
      if (!r.died) r.died = flush;
      // Old forks retain some short dead snags. Fine dead twigs separate
      // earlier; an entire dead subtree falls when its attachment is lost.
      const stub = p.alive && n.order <= 2 && (Math.cos(axes[n.axis].phase) + 1) / 2 < (sp.boleStubs ?? 0.16);
      const retained = 1 + Math.round(3 * sp.stiffness) + (stub ? 5 : 0);
      if (p.shed || flush - r.died >= retained) n.shed = true;
    }
    const age = flush - n.born;
    const horizontal = Math.hypot(r.dx, r.dz);
    const stiffness = 1 + 0.45 * (n.radius / pipe) ** 2;
    let bend = n.order ? (0.025 + 0.085 * (1 - sp.stiffness)) * horizontal * Math.sqrt(leaf[i]) / stiffness : 0;
    if (whorledConifer && n.order === 1 && (sp.limbCurveBack ?? 0) > 15 && age <= 3) bend *= 0.25;
    r.set = Math.min(freeCrown ? 0.29 : 0.54, r.set + bend / (1 + age * age * 0.18));
    // At ground contact the joint supports part of the load and cannot keep
    // yielding. Constrain the rotation, preserving the internode's length.
    let floorPitch = Math.asin(clamp(-p.y * (freeCrown && !whorledConifer ? 0.42 : 0.82) / r.length, -0.997, 0));
    if (freeCrown && bearsLeafySpurs(sp) && n.order > 0 && axes[n.axis].rank <= 2) {
      // Spread the change from descending to level over several internodes.
      // A long low bough can skim the ground without an abrupt elbow at contact.
      const clearance = Math.max(0, p.y - 0.035 * size.height);
      floorPitch = Math.max(floorPitch, -Math.atan(clearance / (0.20 * size.height)));
    }
    const pitch = Math.max(floorPitch, Math.atan2(r.dy, horizontal) - r.set);
    const reach = horizontal > 1e-7 ? r.length * Math.cos(pitch) / horizontal : 0;
    n.x = p.x + r.dx * reach;
    n.z = p.z + r.dz * reach;
    n.y = p.y + Math.sin(pitch) * r.length;
  }
}

export function startSeasonalShoots(row: TreeSpecies, size: TreeSize, seed: number, options: SeasonalGrowthOptions = {}) {
  const pine = isCrownPine(row);
  const competing = pine && options.pineBuds !== undefined;
  const spaceBuds = pine && options.pineBuds === "competing";
  const sp = habitAt(row, size);
  const whorledConifer = isWhorledConifer(row) && options.whorledConifers !== false;
  const rng = new Random(seed);
  const H = Math.max(0.05, size.height), R = Math.max(0.02, size.crownRadius);
  const shrub = sp.architecture === "shrub", conifer = sp.architecture === "conifer";
  const spreading = hardwoodSpread(sp);
  const maturity = clamp(H / Math.max(0.1, sp.height), 0.08, 1.7);
  const adultFlushes = shrub
    ? 15
    : whorledConifer
      ? clamp(Math.round(19 + 6 * clamp((sp.whorlsPerMetre - 1) / 2, 0, 1)), 20, 26)
      : conifer
        ? 20
        : pine
          ? 24
          : 19 + 2 * spreading;
  // Young hardwoods keep a leader and have had fewer flushes in which to build branch orders.
  // Young conifers and pines also scale down flushes and shoot budget smoothly below adult height.
  const youngHardwood = sp.architecture === "broadleaf" && !pine;
  const stage = youngHardwood
    ? 0.23 + 0.77 * Math.sqrt(maturity)
    : maturity < 1
      ? 0.30 + 0.70 * Math.sqrt(maturity)
      : 0.65 + 0.35 * Math.sqrt(maturity);
  const typical = Math.round(adultFlushes * stage);
  const requested = options.flushes ?? typical;
  const flushes = clamp(Number.isFinite(requested) ? Math.round(requested) : typical, 1, MAX_FLUSHES);
  const step = H / typical * (pine ? 1.60 : 1.52);
  const pipe = Math.max(0.0004, size.trunkRadius / (shrub ? 12 : 17));
  const nodes: SeasonalNode[] = [];
  const axes: Axis[] = [];
  const rest: GrowthUnit[] = [];
  const dormant: RestingBud[] = [];
  const scaffoldBuds: ScaffoldBud[] = [];
  const stems = startingStems(sp, options, rng);
  const phase = options.footStems === undefined ? rng.range(0, 2 * Math.PI) : 0;
  for (let s = 0; s < stems; s++) {
    const az = shrub ? phase + GOLDEN * s : phase + 2 * Math.PI * s / stems;
    const offset = stems === 1 ? 0 : shrub ? R / 3 * Math.sqrt((s + 0.5) / stems) : size.trunkRadius * 0.28;
    const spread = stems === 1 ? 0.015 : Math.min(1.1, R / H);
    const dir = unit(spread * Math.cos(az), 1, spread * Math.sin(az));
    nodes.push({ parent: -1, x: offset * Math.cos(az), y: 0, z: offset * Math.sin(az),
      order: 0, axis: s, born: 0, alive: true, radius: pipe, foliage: 0 });
    rest.push({ dx: 0, dy: 1, dz: 0, length: 0, set: 0, died: 0 });
    axes.push(newAxis(-1, s, 0, dir, 1.22, true, rng));
  }
  // Resting buds compete for a bounded number of elongating shoots each
  // season. Preference is local to a bud's light, vigour and architectural
  // role, independently of when its parent's branch entered the graph.
  const fastigiate = youngHardwood && sp.branchAngle < 25;
  const annualTips = competing ? 135 : (whorledConifer ? 260 : conifer ? 190 : shrub ? 170 : fastigiate ? 185 : 220);
  const saplingScale = !shrub && maturity < 0.9 ? clamp(0.32 + 0.68 * Math.sqrt(maturity), 0.32, 1) : 1;
  const carryingCapacity = Math.round(annualTips * saplingScale * (0.76 + 0.24 * sp.branchiness));
  // An implicit fork matures with the crown just like an explicit forkShare in habitAt.
  const matureShare = sp.architecture === "broadleaf" ? 1 - youthOf(row, size) : 1;
  const forkChance = sp.forkShare ?? (sp.forkSplits !== undefined ? 1 : 0.65 * (1 - sp.leader) * matureShare);
  const fork = !conifer && !shrub && !fastigiate && rng.chance(forkChance);
  const umbrella = (sp.forkSplits ?? 0) > 0;
  // Competing pines share an envelope profile. Each retains its surveyed proportions.
  const envelope = competing ? { ...sp, crownPeak: 0.36, crownRound: 2 } : sp;
  const samples = spreading > 0.45 || pine ? crownSamples(envelope, axes[0].phase) : undefined;
  const forkHeight = Math.max(H * 0.16, size.crownBase * (sp.fork ?? 0.8)) * rng.range(0.80, 1.20);
  // Each candidate sees only existing tips from the start of the season.
  // Siblings then compete for the same openings before any are released.
  function offerPineBuds(a: Axis, index: number, origin: number, sky: ShootSky, site: Stand | undefined,
    tips: SeasonalNode[], offers: AxillaryBud[], year: number) {
    const at = nodes[origin];
    if (a.rank >= 4 || at.y < H * 0.12 || (a.order === 0 && a.units < 3)) return;
    const primary = a.order === 0;
    const structure = primary || (a.rank === 1 && a.units >= 3);
    const count = primary ? 3 : 2;
    for (let slot = 0; slot < count; slot++) {
      const direction = sideHeading(a, sp, at, size, slot, count, rng, false);
      const lookAhead = structure ? Math.max(step, 0.21 * R) : 0.10 * R;
      const probe = { ...at, x: at.x + lookAhead * direction[0],
        y: at.y + lookAhead * direction[1], z: at.z + lookAhead * direction[2] };
      let gap = lookAhead * 1.65;
      for (const other of tips) {
        if (other.axis === index) continue;
        gap = Math.min(gap, Math.hypot(probe.x - other.x, probe.y - other.y, probe.z - other.z));
      }
      const light = sky.sample(probe).light;
      const shelter = site ? closedness(site, direction[0], direction[2]) * clamp(1 - at.y / H, 0, 1) : 0;
      const room = Math.min(1, gap / lookAhead);
      const merit = light * (0.30 + 0.70 * room) * (1 - 0.78 * shelter);
      if (merit < 0.20 || rng.next() > (0.24 + 0.64 * sp.branchiness) * merit) continue;
      // A vigorous lateral can build another crown beside the terminal leader.
      // It starts by travelling out along its bearing before it turns upward.
      const promoted = structure && year >= 5 && a.order < 3 && merit > 0.45 &&
        rng.next() < (1 - sp.leader) * (primary ? 0.76 : 0.42);
      const strength = (0.49 + merit * 0.65) * (promoted ? 1.18 : 0.89);
      const shoot = newAxis(index, origin, a.order + 1, direction, strength, promoted, rng, promoted ? 1 : a.rank + 1);
      offers.push({ shoot, priority: merit + 0.22 * Number(promoted) + 0.16 * rng.next() });
    }
  }
  // Upper-side buds retained on spreading scaffold wood can start a new
  // upright branch over an old limb. The gap must stay lit and clear for
  // successive flushes; another branch can occupy it before the bud opens.
  function releaseScaffoldBuds(flush: number, sky: ShootSky): void {
    if (!scaffoldBuds.length || nodes.length >= MAX_NODES) return;
    const ready: { bud: ScaffoldBud; heading: Axis["heading"]; exposure: number }[] = [];
    for (let j = scaffoldBuds.length - 1; j >= 0; j--) {
      const bud = scaffoldBuds[j], at = nodes[bud.node], age = flush - at.born;
      if (!at.alive || age > 12) { scaffoldBuds.splice(j, 1); continue; }
      if (age < 2) continue;
      const light = sky.sample(at);
      const heading = unit(-0.5 * at.x / R + 0.30 * light.x, 1, -0.5 * at.z / R + 0.30 * light.z);
      const distance = H * 0.23;
      const x = at.x + heading[0] * distance, y = at.y + heading[1] * distance, z = at.z + heading[2] * distance;
      let clearanceSq = Infinity;
      for (const other of axes) {
        if (!other.active || other === axes[bud.axis]) continue;
        const n = nodes[other.tip];
        clearanceSq = Math.min(clearanceSq, (n.x - x) ** 2 + (n.y - y) ** 2 + (n.z - z) ** 2);
      }
      bud.bright = light.light > 0.52 && clearanceSq > (0.15 * R) ** 2 ? bud.bright + 1 : 0;
      if (bud.bright >= 2) ready.push({ bud, heading, exposure: light.light * Math.min(clearanceSq, R * R) });
    }
    ready.sort((a, b) => b.exposure - a.exposure);
    for (const { bud, heading } of ready.slice(0, Math.min(2, MAX_NODES - nodes.length))) {
      const at = nodes[bud.node];
      axes.push(newAxis(bud.axis, bud.node, at.order + 1, heading, 1.18, true, rng, 1));
      scaffoldBuds.splice(scaffoldBuds.indexOf(bud), 1);
    }
  }

  // A long shoot constructs the framework. Several flushes later, a lateral bud on that
  // wood can still open into a small leafy shoot. Such a spur renews its leaves close to
  // the bough each year and competes for light without claiming further growing space.
  const spurRng = new Random(seed ^ 0x41e58b);
  const leafySpurs = bearsLeafySpurs(sp);
  function breakShortShoots(flush: number, sky: ShootSky, probeLight: boolean): void {
    const candidates: { parent: number; light: number; priority: number }[] = [];
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (n.born < flush - 3) break;
      if (n.born !== flush - 3 || !n.alive || n.order < 1 || axes[n.axis].shortShoot) continue;
      const reach = Math.hypot(n.x, n.z);
      if (reach < 0.20 * R || n.y < 0.75 * size.crownBase || n.y > size.crownBase + 0.84 * (H - size.crownBase)) continue;
      const light = sky.sample(n).light;
      if (light < 0.24) continue;
      const priority = light * (0.50 + spurRng.next()) / (1 + 0.3 * Math.max(0, n.order - 2));
      candidates.push({ parent: i, light, priority });
    }
    candidates.sort((a, b) => b.priority - a.priority);
    for (const { parent, light } of candidates.slice(0, Math.min(Math.round(5 + 11 * sp.branchiness), MAX_NODES - nodes.length))) {
      const n = nodes[parent], p = nodes[n.parent];
      const az = Math.atan2(n.z - p.z, n.x - p.x) + (spurRng.chance(0.5) ? 1 : -1) * spurRng.range(0.58, 1.38);
      const pitch = spurRng.range(-0.28, 0.46) - (sp.weep ?? 0) * 0.65;
      const initial: Axis["heading"] = [Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch)];
      const length = step * (0.32 + 0.44 * light) * spurRng.range(0.7, 1.25);
      const direction = probeLight ? brighterExtension(sky, n, initial, length) : initial;
      const shoot = newAxis(n.axis, nodes.length, n.order + 1, direction, 0.7, false, spurRng);
      shoot.shortShoot = true;
      shoot.units = 1;
      shoot.light = light;
      nodes.push({ parent, x: n.x + length * direction[0], y: n.y + length * direction[1], z: n.z + length * direction[2],
        order: shoot.order, axis: axes.length, born: flush, alive: true, radius: pipe * 0.08, foliage: light });
      rest.push({ dx: direction[0], dy: direction[1], dz: direction[2], length, set: 0, died: 0 });
      axes.push(shoot);
    }
  }

  function advance(flush: number, sky: ShootSky, site?: Stand): void {
    const edgeMode = options.birchEdgeBuds === undefined ? "probe-light" : options.birchEdgeBuds;
    const birchEdge = edgeMode && isPendulousLeaderBroadleaf(sp) ? clamp((site?.lopsided ?? 0) / 0.64, 0, 1) : 0;
    const probeLight = birchEdge > 0 && edgeMode === "probe-light";
    distribute(axes, nodes, sky, sp.leader);
    if (samples && flush > 4 && nodes.length < MAX_NODES) shareCrownSpace(axes, nodes, size, samples, flush, typical, site);
    const previous = axes.length;
    const priorTips = spaceBuds ? axes.filter(a => a.active).map(a => nodes[a.tip]) : [];
    const lateralAdvantage = competing ? (1 - sp.leader) * clamp((flush - 5) / 12, 0, 1) : 0;
    releaseScaffoldBuds(flush, sky);
    let active = axes.reduce((n, a) => n + Number(a.active && !a.shortShoot), 0);
    const candidates: AxillaryBud[] = [];
    // Buried buds on surviving wood can flush following a canopy release.
    // Store them by their attachment, so a change of site can produce a
    // new upright shoot from an older limb instead of reshaping its past.
    for (let j = dormant.length - 1; j >= 0; j--) {
      const bud = dormant[j], at = nodes[bud.node];
      const age = flush - at.born;
      if (!at.alive || age > 12) { dormant.splice(j, 1); continue; }
      if (age < 2 || active >= carryingCapacity - 8 || nodes.length >= MAX_NODES) continue;
      const now = sky.sample(at);
      if (now.light > bud.light + 0.20 && now.light > 0.48) {
        const direction = unit(bud.heading[0] + now.x, 0.75 + 0.5 * bud.heading[1], bud.heading[2] + now.z);
        axes.push(newAxis(bud.axis, bud.node, at.order + 1, direction, 1.0, true, rng));
        active++;
        dormant.splice(j, 1);
      } else {
        bud.light = 0.68 * bud.light + 0.32 * now.light;
      }
    }
    const crownTopY = Math.max(H * clamp(flush / Math.max(1, typical), 0.25, 1), nodes[axes[0].tip].y);
    for (let i = 0; i < previous; i++) {
      const a = axes[i];
      if (!a.active) continue;
      const parentNode = a.tip;
      const origin = nodes[parentNode];
      const low = clamp(1 - origin.y / Math.max(0.05, H * 0.60), 0, 1);
      const woodyShade = (site?.enclosure ?? 0) * low;
      const shadeThreshold = 0.09 + 0.18 * (sp.shed ?? sp.openness) + 0.26 * woodyShade;
      a.hungry = a.light < shadeThreshold ? a.hungry + 1 : 0;
      if (a.shortShoot) {
        if (a.hungry >= 2 || flush - origin.born >= 5 + Math.round(6 * a.light)) a.active = false;
        continue;
      }
      const extensionLife = a.order === 2 ? 5 : 2;
      const exhausted = !a.upright && a.order >= 2 && a.units > extensionLife + 2 * a.vigour &&
        rng.chance(0.23 + 0.30 * (1 - a.light));
      if (active > 1 && a.order > 0 && (a.hungry >= 2 || exhausted || (origin.y < 0.025 * H && a.heading[1] < -0.1))) {
        a.active = false;
        active--;
        continue;
      }
      if (nodes.length >= MAX_NODES || (a.hungry && a.order > 0)) continue;
      const lateral = lateralScaffold(a, nodes, sp, size);
      // The terminal is new each year. The age of the supporting axis determines
      // how strongly successive flushes can turn a long-lived bough toward a gap.
      const axisAge = flush - nodes[a.base].born;
      const scaffold = a.upright || a.rank <= 1;
      const lightResponse = 1 - (scaffold ? 0.94 : 0.38) * birchEdge * clamp(axisAge / 4, 0, 1);
      let direction = extendHeading(a, nodes, sp, size, lateral, site, !!options.singleStem, rng, competing, lightResponse, whorledConifer, crownTopY);
      const freeCrown = !shrub && !whorledConifer && (sp.weep ?? 0) < 0.55;
      if (freeCrown && a.order > 0 && origin.y < 0.07 * H && direction[1] < -0.18 && active > 1) {
        a.active = false;
        active--;
        continue;
      }
      if (whorledConifer && a.order > 0 && origin.y < 0.02 * H && direction[1] < -0.25 && active > 1) {
        a.active = false;
        active--;
        continue;
      }
      // The terminal leader has a juvenile extension phase. Mature, high-order
      // shoots become shorter. Their direction still follows the light where
      // they are, so a vigorous low branch can grow far into a clearing.
      const youth = 1 / (1 + (whorledConifer && a.order === 0 ? 0.040 : 0.045) * Math.max(0, flush - 3));
      const orderLength = a.rank === 0 ? 1 : Math.pow(conifer ? 0.70 : pine ? 0.90 : 0.80, Math.min(a.rank, 5));
      const lateralReach = 0.62 + 0.85 * R / H;
      const horizontalTrait = a.order === 0 ? 1 : clamp(lateralReach, 0.55, 1.55);
      const energy = clamp(0.33 + 0.68 * a.budget, a.order === 0 ? 0.73 : 0.35, 1.5);
      // A spreading hardwood loses terminal dominance after its juvenile
      // bole. Its upper laterals can form adjoining crowns beside the leader.
      const decurrent = a.order === 0 ? 1 / (1 + (pine ? 0.1 : spreading) * 0.19 * Math.max(0, a.units - 4)) : 1;
      // Older boughs still flush at their tips, with shorter annual extension.
      const bough = conifer && a.order === 1 ? 1 / (1 + (whorledConifer ? 0.14 : 0.13) * Math.max(0, a.units - 4)) : 1;
      const lateralPath = Math.hypot(origin.x, origin.z) / R;
      const upperPath = Math.max(0, (origin.y - size.crownBase) / (H - size.crownBase));
      let pathCost = pine
        ? 3 * lateralPath ** 4 + 3.6 * upperPath ** 4
        : spreading * (1.6 * lateralPath ** 4 + 1.4 * upperPath ** 4);
      let coneFill = 1;
      if (whorledConifer && a.order > 0) {
        const baseEst = size.crownBase * (crownTopY / H);
        const heightShare = clamp((origin.y - baseEst) / Math.max(0.2, crownTopY - baseEst), 0, 1);
        const reachCap = heightShare < 0.18
          ? 0.78 + (0.22 / 0.18) * heightShare
          : Math.max(0.08, 1.0 - ((heightShare - 0.18) / 0.82) ** 1.35);
        const RActual = R * (crownTopY / H);
        const targetR = Math.max(0.10 * RActual, RActual * reachCap);
        const coniferLateral = Math.hypot(origin.x, origin.z) / targetR;
        pathCost = 2.2 * coniferLateral ** 4;
        if (a.order === 1 && heightShare > 0.25 && heightShare < 0.88 && coniferLateral < 0.92) {
          coneFill = 1.24 + 0.16 * (1 - coniferLateral);
        }
      }
      const hydraulic = 1 / (1 + pathCost);
      const space = spreading > 0.45 && a.rank > 0 && flush > 4 ? (a.openings ? 1.24 : 0.86) : 1;
      const scaffoldReach = 1 + 0.56 * lateral;
      const rivalGrowth = a.order === 0 ? 1 - 0.56 * lateralAdvantage : a.rank === 1 ? 1 + 0.46 * lateralAdvantage : 1;
      const shadeExtension = 1 - birchEdge * (1 - a.light) * (scaffold ? 0.16 : 0.55);
      const len = coneFill * shadeExtension * rivalGrowth * step * scaffoldReach * youth * orderLength * horizontalTrait * energy * decurrent * bough * hydraulic * space * rng.range(0.83, 1.14);
      if (probeLight && !scaffold) {
        direction = brighterExtension(sky, origin, direction, len);
      }
      a.heading = direction;
      a.tip = nodes.length;
      a.units++;
      nodes.push({ parent: parentNode, x: origin.x + direction[0] * len, y: origin.y + direction[1] * len, z: origin.z + direction[2] * len,
        order: a.order, axis: i, born: flush, alive: true, radius: pipe * 0.08, foliage: 1 });
      rest.push({ dx: direction[0], dy: direction[1], dz: direction[2], length: len, set: 0, died: 0 });
      if (nodes.length === MAX_NODES) continue;
      if (competing) {
        const clearBole = options.singleStem && nodes[a.tip].y < Math.max(1.3716, size.crownBase);
        if (clearBole) continue;
        offerPineBuds(a, i, a.tip, sky, site, priorTips, candidates, flush);
        // A second flush elongates this same axis, leaving first-flush buds
        // attached behind it. Both growth units retain their year of origin.
        if (sp.shootFlushes === "multiple" && a.order > 0 && a.light > 0.42 &&
            rng.next() < 0.62 * a.light * clamp(a.budget, 0.35, 1) && nodes.length < MAX_NODES) {
          const first = nodes[a.tip];
          const heading = unit(direction[0] + 0.10 * a.towardsX, direction[1] + 0.13, direction[2] + 0.10 * a.towardsZ);
          const length = len * rng.range(0.25, 0.57);
          const [dx, dy, dz] = heading;
          nodes.push({ ...first, parent: a.tip, x: first.x + length * dx, y: first.y + length * dy, z: first.z + length * dz });
          rest.push({ dx, dy, dz, length, set: 0, died: 0 });
          a.tip = nodes.length - 1;
          a.heading = heading;
          a.units++;
          offerPineBuds(a, i, a.tip, sky, site, priorTips, candidates, flush);
        }
        continue;
      }
      const at = nodes[a.tip];
      if (spreading > 0.55 && a.order > 0 && a.rank <= 1 && a.units >= 2 && a.units % 2 === 0 &&
          at.y > size.crownBase && at.y < 0.68 * H && Math.hypot(at.x, at.z) < 0.74 * R && scaffoldBuds.length < 48) {
        scaffoldBuds.push({ node: a.tip, axis: i, bright: 0 });
      }
      let heightGate = options.singleStem ? Math.max(1.3716, size.crownBase) : 0;
      if (shrub) heightGate = 0;
      if (at.y < heightGate || a.rank >= (whorledConifer || fastigiate ? 3 : 4) || at.y < 0.03 * H) continue;
      if (fastigiate && a.order === 1 && a.units < 2) continue;
      const coniferLowLift = whorledConifer ? Math.max(0, -sp.bend) * Math.min(1.4, 0.32 * R) : 0;
      const firstLateral = fork && umbrella
        ? forkHeight
        : whorledConifer
          ? Math.max(step * 1.1, size.crownBase + coniferLowLift)
          : Math.max(step * (conifer ? 1.45 : 0.74), size.crownBase * 0.53);
      const inYouth = at.y < firstLateral;
      if (a.order === 0 && inYouth && !shrub) continue;
      const mainFork = a.parent < 0 && at.y >= forkHeight && a.units >= 3;
      const repeatedFork = a.upright && a.order > 0 && a.order < (sp.forkSplits ?? 0) &&
        a.units >= 3 && at.y >= 0.42 * H && a.light > 0.4;
      const renew = spreading > 0.45 && a.rank === 1 && a.units >= 3 && a.units <= 7 &&
        a.light > 0.48 && rng.chance(0.26 * spreading * (1 - woodyShade));
      const takeover = (fork && (mainFork || repeatedFork)) || renew;
      const whorl = conifer && a.order === 0;
      // Coarse annual units resolve an occasional vigorous terminal cluster
      // on the leader, and paired side buds on the boughs that it produced.
      const pineCluster = pine && !takeover && a.rank < 3 && (a.units % (a.rank === 0 ? 3 : 2) === 0);
      const paired = (!conifer && sp.phyllotaxis === "opposite") || (whorledConifer && a.order === 1 && a.units % 2 === 1);
      let chance = 0.26 + 0.54 * sp.branchiness;
      if (a.order === 0) chance = 0.60 + 0.35 * sp.branchiness;
      chance *= clamp(0.32 + 0.83 * a.light - 0.47 * woodyShade * (1 - birchEdge), 0.1, 1);
      // Distal growth in pines leaves bare ascending arms under the umbrella.
      // Vigorous replacement leaders reiterate before their fine shoots fill in.
      if (umbrella && a.upright && a.order > 0 && !takeover && a.units < 3) continue;
      if (!takeover && !whorl && !pineCluster && !rng.chance(chance)) {
        if (!conifer && a.order < 3 && dormant.length < 48 && rng.chance(0.25)) {
          dormant.push({ node: a.tip, axis: i, light: a.light, heading: sideHeading(a, sp, at, size, 0, 1, rng, false) });
        }
        continue;
      }
      const leaders = sp.forkStems ?? 2;
      const extraLeaders = (sp.forkStemsMost ?? leaders) - leaders;
      const extra = mainFork && takeover && extraLeaders > 0 ? rng.int(1 + extraLeaders) : 0;
      const count = renew ? 1 : takeover ? (mainFork ? clamp(leaders + extra, 2, 4) : 2)
        : whorl ? clamp(Math.round(sp.whorl), 2, 10) : pineCluster ? (a.rank === 0 ? 3 : 2) : (paired || (fastigiate && a.order === 0 && a.units % 3 === 0)) ? 2 : 1;
      for (let b = 0; b < count; b++) {
        const dir = sideHeading(a, sp, at, size, b, count, rng, takeover, birchEdge > 0, whorledConifer);
        const shade = site ? closedness(site, dir[0], dir[2]) * low : 0;
        // Keep some shaded insertions on the scaffold. Their shorter extensions
        // compete with gap-facing buds for the same annual shoot budget.
        const shadeLoss = 0.72 * (1 - birchEdge * (scaffold ? 0.83 : 0.32));
        if (!takeover && rng.chance(0.05 + shadeLoss * shade + 0.15 * (1 - a.light))) continue;
        const strength = takeover ? rng.range(1.0, 1.30) : rng.range(0.80, 1.20) * (1 - 0.12 * sp.leader);
        let rank = a.rank + 1;
        if (takeover && spreading > 0.45) rank = renew ? 2 : 0;
        if (takeover && pine) rank = mainFork ? 0 : 1;
        // After an early birch fork both replacement stems can carry a full
        // generation of boughs. Genealogical order still records the fork.
        if (birchEdge && mainFork && takeover) rank = 0;
        const shoot = newAxis(i, a.tip, a.order + 1, dir, strength, takeover, rng, rank);
        if (takeover || whorl || a.order === 0) {
          axes.push(shoot);
          active++;
        } else {
          const skyward = dir[0] * a.towardsX + dir[2] * a.towardsZ;
          const priority = birchEdge * 0.35 * skyward + 0.52 * a.light + 0.38 * rng.next() + 0.18 / a.order + 0.12 / (1 + a.units * 0.18) + Math.min(0.32, 0.10 * a.openings);
          candidates.push({ shoot, priority });
        }
      }
      if (takeover && !renew) {
        a.active = false;
        active--;
      }
    }
    candidates.sort((b, c) => c.priority - b.priority);
    const available = Math.max(0, Math.min(carryingCapacity - active, MAX_NODES - nodes.length));
    if (spaceBuds) {
      const accepted: Axis[] = [];
      for (const { shoot } of candidates) {
        if (accepted.length >= available) break;
        const base = nodes[shoot.base];
        const taken = accepted.some(other => {
          const n = nodes[other.base];
          if (Math.hypot(base.x - n.x, base.y - n.y, base.z - n.z) > 0.65 * step) return false;
          const [dx, dy, dz] = shoot.heading;
          return dx * other.heading[0] + dy * other.heading[1] + dz * other.heading[2] > 0.63;
        });
        if (!taken) accepted.push(shoot);
      }
      axes.push(...accepted);
    } else {
      for (let j = 0; j < Math.min(available, candidates.length); j++) axes.push(candidates[j].shoot);
    }
    if (leafySpurs && flush >= 6 && nodes.length < MAX_NODES) breakShortShoots(flush, sky, probeLight);
    settle(nodes, rest, axes, sp, size, flush, pipe, whorledConifer);
  }
  return { nodes, flushes, advance };
}

export function growSeasonalShoots(sp: TreeSpecies, size: TreeSize, seed: number, stand?: Stand, options: SeasonalGrowthOptions = {}): SeasonalSkeleton {
  const tree = startSeasonalShoots(sp, size, seed, options);
  for (let flush = 1; flush <= tree.flushes; flush++) {
    const site = standAtFlush(stand, options.siteHistory, flush);
    tree.advance(flush, new ShootSky(tree.nodes, size, site), site);
  }
  return { nodes: tree.nodes, flushes: tree.flushes };
}
