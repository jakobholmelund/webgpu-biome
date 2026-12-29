import { recruitLaterals } from "./recruitment.ts";
import type { CambiumDna } from "./dna.ts";
import { carriedLength } from "./support.ts";
import { Random, hashSeed } from "../random.ts";
import { answerLight, nameLimbs, type LimbAnswer } from "./slope.ts";

type Point = [number, number, number];

export interface ScaffoldNode {
  parent: number;
  point: Point;
  radius: number;
  order: number;
  continuation: boolean;
  year: number;
  buds: number;
  sideShoot: boolean;
  /** Sector guide before the legacy axis bends. Only needed for growing tips. */
  guide?: Point;
  /** The limb it is of, by the number of that limb's first piece (slope.ts `nameLimbs`); none on the stem. */
  limb?: number;
}

interface CrownSector {
  angle: number;
  halfAngle: number;
  inner: number;
  outer: number;
  layer?: number;
  elevation?: number;
  shelf?: number;
  /** A limb off a leader that keeps its own angle: the height it leaves at, and its rise for each unit of reach. */
  foot?: number;
  slope?: number;
  /** Where in the depth of a fan's dome (`limbFan`) its shoots end: 0 on its underside, 1 on its roof. */
  dome?: number;
  /** Shoots that go on along their arm instead: how much they rise for each unit of reach (`dome` is then the height this line has at the trunk). */
  climb?: number;
}

/** The turn from one leaf to the next on a spiral shoot (radians): points turned by it lie evenly round a circle. */
const GOLDEN_ANGLE = 2.399963229728653;

/** From this `headLimbs` on a tree's heavy limbs outgrow the others (`planLimbsUp`). */
const GRAND_FROM = 0.25;
/** Under this share of a crown they are great arms, and so much heavier for their length than the other heavy ones. */
const ARMS_UNDER = 0.4, ARM_WEIGHT = 2.5;
/** How far under the next the lowest limb of such a tree leaves its stem at the most (of its height). */
const LOWEST_APART = 0.012;
/** How high in a crown wider than deep it is widest (`wideCrown`). */
const DOME_WIDEST = 0.34;
/**
 * The crown of a tree whose habit goes with its age (`weepHeight`). Young, it is a slim spire: how high it is widest, how
 * wide it is at its foot for that, and how much more pointed than a cone it is. Its limbs leave the stem no farther from
 * upright than `LEAN` (radians), and go no farther than `LOW` times the outline where they set out: long level ones at its
 * foot stood out from the tree by themselves. Old, it is a dome: the power its top is rounded by, where 0.5 is a circle
 * and 1, a parabola, has no shoulders. `LEADS`: how far over its limbs the leader's tip is (of the height, where the crown
 * is most of it): level with it, two or three of them made the top a fork, or a table.
 */
const SPIRE_WIDEST = 0.28, SPIRE_FOOT = 0.42, SPIRE_LEAN = 0.95, SPIRE_LEADS = 0.05, SPIRE_POINT = 0.55, SPIRE_LOW = 1.3, DOME_TOP = 1, DOME_LEADS = 0.045;
const TAU = 2 * Math.PI;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Use the horizontal distance to supported tips as a proxy for bending
 * load. Work on the planned wood before growing laterals, leaving junctions,
 * tip positions and the random stream used to divide the crown intact. */
function supportArms(nodes: ScaffoldNode[], dna: CambiumDna, seed: number, response: number, crownScale: number, irregular: number, flow: number): void {
  const rng = new Random(hashSeed(seed) ^ 0x42bdf259);
  const count = nodes.length;
  const tips = new Uint16Array(count), children = new Uint8Array(count);
  const sumX = new Float64Array(count), sumZ = new Float64Array(count);
  for (let i = count - 1; i > 0; i--) {
    const { parent, point } = nodes[i];
    if (!children[i]) {
      tips[i] = 1;
      sumX[i] = point[0];
      sumZ[i] = point[2];
    }
    children[parent]++;
    tips[parent] += tips[i];
    sumX[parent] += sumX[i];
    sumZ[parent] += sumZ[i];
  }

  // A branch run is stored contiguously until the next fork or tip.
  for (let first = 1; first < count;) {
    const parent = nodes[first].parent;
    let last = first;
    while (children[last] === 1 && nodes[last + 1].parent === last && nodes[last + 1].order === nodes[first].order) last++;
    const start = nodes[parent].point, end = nodes[last].point;
    const dx = end[0] - start[0], dz = end[2] - start[2];
    const span = Math.hypot(dx, dz);
    if (nodes[first].order > 0 && nodes[parent].order > 0 && span > 1e-6) {
      const lever = Math.hypot(sumX[first] / tips[first] - start[0], sumZ[first] / tips[first] - start[2]);
      const load = response * Math.min(1, lever / (0.52 * crownScale));
      // A limb sags as one arm. Hung between its forks like a wire between posts, it would break upward at each of them.
      const sag = span * load * (1 - 0.7 * dna.woodStiffness) * rng.range(0.08, 0.29) * (1 - flow);
      const turn = span * load * dna.gnarl * rng.range(-0.14, 0.14) * (1 - irregular);
      for (let i = first; i <= last; i++) {
        const node = nodes[i];
        const t = (i - first + 1) / (last - first + 1);
        // Keep the extra wood near the load-bearing end and taper toward the tip.
        const gain = 1 + load * dna.thigmoThickening * 0.60 * (1 - 0.55 * t);
        node.radius = Math.min(nodes[node.parent].radius, node.radius * gain);
        if (i === last) continue;
        const bend = Math.sin(Math.PI * t);
        const offset = turn * Math.sin(2 * Math.PI * t) * bend;
        node.point[0] -= dz / span * offset;
        node.point[1] -= sag * bend;
        node.point[2] += dx / span * offset;
      }
    }
    first = last + 1;
  }
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The smaller of `most` and `scale` times the way between two points. (Most points are far: their square says so, with
 * room for its rounding, and the slower root is only taken of the others.) */
const within = (most: number, a: Point, b: Point, scale = 1): number => {
  const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2], reach = most / scale;
  return (x * x + y * y + z * z) * (1 - 1e-12) > reach * reach ? most : Math.min(most, scale * distance(a, b));
};

/** For every node, the thickest branch that goes on from it, or -1 at a tip. The original axis wins a tie. */
function thickestNext(nodes: ScaffoldNode[]): Int32Array {
  const next = new Int32Array(nodes.length).fill(-1);
  for (let i = nodes.length - 1; i > 0; i--) {
    const n = nodes[i], prev = next[n.parent];
    if (prev < 0 || n.radius > nodes[prev].radius || (n.radius === nodes[prev].radius && n.continuation)) next[n.parent] = i;
  }
  return next;
}

/** The plan aims every run between two forks at its own part of the crown, so a limb drawn run by run breaks at each fork.
 * Wood keeps its heading through a fork and turns over metres. Draw each limb as one line instead: every point becomes the
 * mean of the stretch around it. Straight wood, the foot and the tip of a limb stay where they were, and what grows from a
 * limb moves along with it. */
function flowAxes(nodes: ScaffoldNode[], reach: number): void {
  const next = thickestNext(nodes);
  const moved: Point[] = nodes.map(() => [0, 0, 0]);
  for (let first = 1; first < nodes.length; first++) {
    const root = nodes[first].parent;
    if (!nodes[first].order || (next[root] === first && nodes[root].order > 0)) continue;
    const path = [root];
    for (let i = first; i >= 0; i = next[i]) path.push(i);
    const run = [0];
    for (let j = 1; j < path.length; j++) {
      const a = nodes[path[j - 1]].point, b = nodes[path[j]].point;
      run.push(run[j - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    const end = run[run.length - 1];
    for (let j = 1; j < path.length; j++) {
      const half = Math.min(reach, run[j], end - run[j]);
      const sum: Point = [0, 0, 0];
      let total = 0;
      for (let q = -6; q <= 6; q++) {
        const s = run[j] + half * q / 6, weight = 1 + Math.cos(Math.PI * q / 7);
        let hi = q < 0 ? 1 : j;
        while (hi < run.length - 1 && run[hi] < s) hi++;
        const a = nodes[path[hi - 1]].point, b = nodes[path[hi]].point;
        const t = clamp((s - run[hi - 1]) / Math.max(1e-9, run[hi] - run[hi - 1]), 0, 1);
        for (let k = 0; k < 3; k++) sum[k] += weight * mix(a[k], b[k], t);
        total += weight;
      }
      for (let k = 0; k < 3; k++) moved[path[j]][k] = sum[k] / total - nodes[path[j]].point[k] + moved[root][k];
    }
  }
  for (let i = 1; i < nodes.length; i++) for (let k = 0; k < 3; k++) nodes[i].point[k] += moved[i][k];
}

/** Bend the planned axes before annual growth. Integrate changes in direction
 * over arc length, so adding an internode does not add another random kink.
 * Short shoots follow the displacement of their attachment even when they
 * are too thin to develop new bends of their own. */
/**
 * How far a crown's rim may be stood up and hung (`rimHang`), in the crown's depth. Hung further, the crown's top came
 * down with its underside and the limbs ran along the ground: of three versions, judges who did not know which was
 * which took the one hung up to twice as far as the worst in 24 of 44 choices. Stood up further, wood would pass the
 * wood above it.
 */
export const RIM_HANG_LEAST = -0.45, RIM_HANG_MOST = 0.75;

/**
 * Hang a planned crown's rim lower, or stand it higher, by `hang` of the crown's depth. A limb bends under its own
 * weight most at its end, and the oldest limbs, the lowest, have bent the longest: so wood moves by nothing at the
 * stem and by all of it at the rim, as the square of the distance between, and by all of it at the crown's underside
 * and less above, as the square of its depth under the crown's top. Each limb keeps its foot and the crown its top.
 * Nothing is hung under `floor`: wood on its way there comes down to it ever more slowly, and does not lie along it.
 */
function hangRim(nodes: ScaffoldNode[], hang: number, leanX: number, leanZ: number, floor: number): void {
  // (From the stem's own line: a leaning stem carries its crown with it.)
  const away = (p: readonly number[]) => Math.hypot(p[0] - leanX * p[1], p[2] - leanZ * p[1]);
  // The rim is the mean of how far the wood reaches on 16 bearings: one limb longer than the rest is not the crown's
  // rim, and bends no further than the others do.
  const far = new Float64Array(16);
  let top = 0;
  for (const n of nodes) {
    top = Math.max(top, n.point[1]);
    const b = Math.floor((Math.atan2(n.point[2] - leanZ * n.point[1], n.point[0] - leanX * n.point[1]) / TAU + 1) * 16) % 16;
    far[b] = Math.max(far[b], away(n.point));
  }
  const rim = far.reduce((p, q) => p + q, 0) / 16;
  if (!(rim > 0)) return;
  // The underside as planned: what a fiftieth of the wood of the crown's outer half lies under.
  const outer = nodes.filter((n) => away(n.point) >= 0.5 * rim).map((n) => n.point[1]).sort((a, b) => a - b);
  const depth = top - (outer[Math.floor(0.02 * outer.length)] ?? top);
  if (!(depth > 0)) return;
  for (const n of nodes) {
    const y = n.point[1];
    const out = Math.min(1, away(n.point) / rim), deep = clamp((top - y) / depth, 0, 1);
    const drop = hang * depth * out * out * deep * deep;
    n.point[1] = hang < 0 || y <= floor ? (hang < 0 ? y - drop : y) : floor + (y - floor) * Math.exp(-drop / (y - floor));
  }
}

/**
 * The share of its genes' width (`spreadFit`) under which a crown's descending limbs are planned to fall less. A crown
 * is planned narrower by reaching less far out, not less far down: a limb that was to go 3 m out and 2 m down went half
 * a metre out and 2 m down, and narrow alders and beeches had limbs that hung beside their stems like curtains.
 */
const FALLS_KEPT_FROM = 0.45;

/** Every stretch of a limb that falls, falls by `share` of what was planned, and carries all beyond it along. */
function easeFalls(nodes: ScaffoldNode[], share: number): void {
  const planned = nodes.map((n) => n.point[1]);
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i], rise = planned[i] - planned[n.parent];
    n.point[1] = n.order > 0 ? nodes[n.parent].point[1] + (rise < 0 ? rise * share : rise) : planned[i];
  }
}

/**
 * Draw a narrow crown in toward its foot and its top, by `amount` (0 to 1). Limbs that leave a clear stem together fill
 * a wide crown from below; planned narrow they made a skirt, widest at its lowest leaves. A crown drawn up between
 * others has lost its lowest limbs to shade as they grew: it is widest near its middle.
 */
function ovalCrown(nodes: ScaffoldNode[], amount: number, leanX: number, leanZ: number): void {
  const heights = nodes.filter((n) => n.order > 0).map((n) => n.point[1]).sort((a, b) => a - b);
  const foot = heights[Math.floor(0.02 * heights.length)] ?? 0, depth = (heights.at(-1) ?? 0) - foot;
  if (!(depth > 0)) return;
  for (const n of nodes) {
    if (!n.order) continue;
    const y = n.point[1], u = clamp((y - foot) / depth, 0, 1);
    const wide = u < OVAL_WIDEST ? mix(OVAL_FOOT, 1, Math.sin(0.5 * Math.PI * u / OVAL_WIDEST)) : mix(1, OVAL_TOP, ((u - OVAL_WIDEST) / (1 - OVAL_WIDEST)) ** 2);
    const share = mix(1, wide, amount);
    n.point[0] = leanX * y + (n.point[0] - leanX * y) * share;
    n.point[2] = leanZ * y + (n.point[2] - leanZ * y) * share;
  }
}

/** From this `crownDomeTaper` on, a shrub's round crown is drawn in to a dome, all the way at 1. */
const DRAWN_IN_FROM = 0.82;

/** Where up a narrow crown is widest, and its width at its foot and its top beside that. */
const OVAL_WIDEST = 0.5, OVAL_FOOT = 0.35, OVAL_TOP = 0.6;

function bendAxes(nodes: ScaffoldNode[], dna: CambiumDna, seed: number, scale: number, maturity: number): void {
  const broad = dna.branchBend ?? 0, fine = dna.fineBend ?? 0;
  if ((!broad && !fine) || !maturity) return;
  const forks = Math.round(clamp(dna.scaffoldPlanForks ?? 0, 0, 84));
  const elbow = forks > 0 ? clamp(dna.elbowRun ?? 0, 0, 2.5) : 0;
  const elbowNorm = elbow > 0 ? clamp(elbow / 1.5, 0, 1) : 0;
  const elbowOn = elbow > 0 ? clamp(elbow / 0.75, 0, 1) : 0;
  const inheritance = dna.bendInheritance ?? 0;
  const response = dna.junctionResponse ?? 0;
  const secondary = maturity * (dna.secondaryBranching ?? 0);
  const turns = new Random(hashSeed(seed) ^ 0x5f174ddd);
  const elbowRng = elbow > 0 ? new Random(hashSeed(seed) ^ 0x7c4b19d5) : undefined;
  const trunkRng = elbow > 0 ? new Random(hashSeed(seed) ^ 0x2a8e91c3) : undefined;
  const rivals = new Int32Array(nodes.length).fill(-1);
  const rng = new Random(hashSeed(seed) ^ 0x43e7271f);
  const next = thickestNext(nodes);
  const load = new Float64Array(nodes.length);
  // Use the number of supported tips as a proxy for load.
  for (let i = nodes.length - 1; i > 0; i--) {
    if (!load[i]) load[i] = 1;
    load[nodes[i].parent] += load[i];
  }

  // The strongest competing daughter pulls the continuation off axis.
  if (response || elbow > 0) {
    for (let i = 1; i < nodes.length; i++) {
      const p = nodes[i].parent, other = rivals[p];
      if (next[p] !== i && (other < 0 || nodes[i].radius > nodes[other].radius)) rivals[p] = i;
    }
  }
  const distance = scale * (0.19 + 0.34 * (dna.bendScale ?? 0));
  const phase = new Float64Array(nodes.length);
  const offset: Point[] = [];
  offset[0] = [0, 0, 0];
  for (let first = 1; first < nodes.length; first++) {
    const root = nodes[first].parent;
    if (!nodes[first].order) {
      if (elbow > 0 && trunkRng && (root === 0 || next[root] !== first)) {
        // Wake up order-0 trunk curvature & rival-fork recoil when elbowRun > 0.
        // Keep the root flare (y <= 0.05 * scale) anchored cleanly at the ground.
        const stemBendAmp = maturity * (0.35 + 0.65 * broad) * (0.55 + 0.45 * (dna.woodCrook ?? 0) + 0.35 * (dna.stemDrift ?? 0)) * (0.65 + 0.35 * elbowNorm);
        const sAz = trunkRng.range(0, TAU);
        const uAx: Point = [Math.cos(sAz), 0, Math.sin(sAz)];
        const vAx: Point = [-Math.sin(sAz), 0, Math.cos(sAz)];
        const sFreq = trunkRng.range(1.15, 2.05) * (0.78 + 0.32 * elbowNorm);
        const sPhase = trunkRng.range(0, TAU);
        const maxTrunkShift = scale * clamp(0.065 + 0.075 * elbowNorm + 0.035 * (dna.stemDrift ?? 0), 0.065, 0.16);
        let recoilX = 0, recoilZ = 0;
        let trunkArc = 0;
        for (let i = first; i >= 0 && !nodes[i].order; i = next[i]) {
          const node = nodes[i], p = node.parent, from = nodes[p].point;
          const dx = node.point[0] - from[0], dy = node.point[1] - from[1], dz = node.point[2] - from[2];
          const segLen = Math.hypot(dx, dy, dz);
          trunkArc += segLen;
          const hFrac = node.point[1] / Math.max(1e-6, scale);
          const flareMask = clamp((hFrac - 0.045) / 0.08, 0, 1);
          const sWave = Math.sin(sPhase + (trunkArc / Math.max(0.25, scale * 0.42)) * Math.PI * sFreq) * 0.52;
          const sCross = Math.cos(sPhase * 0.7 + (trunkArc / Math.max(0.25, scale * 0.36)) * Math.PI * (sFreq * 1.18)) * 0.24;
          // Rival-fork recoil kick when a thick order>=1 limb splits off the trunk.
          if (rivals[p] >= 0 && response > 0 && flareMask > 0) {
            const rv = nodes[rivals[p]];
            if (rv.order > 0) {
              const rx = rv.point[0] - from[0], rz = rv.point[2] - from[2];
              const rSpan = Math.max(1e-6, Math.hypot(rx, rz));
              const rw = clamp(rv.radius / Math.max(1e-6, node.radius), 0.2, 1.0) * response * 0.34;
              recoilX -= (rx / rSpan) * rw;
              recoilZ -= (rz / rSpan) * rw;
            }
          }
          // Integrate bounded sinuous displacement smoothly above root flare.
          const targetX = flareMask * stemBendAmp * scale * 0.105 * (uAx[0] * sWave + vAx[0] * sCross + recoilX);
          const targetZ = flareMask * stemBendAmp * scale * 0.105 * (uAx[2] * sWave + vAx[2] * sCross + recoilZ);
          const ox = clamp((offset[root]?.[0] ?? 0) + targetX, -maxTrunkShift, maxTrunkShift);
          const oz = clamp((offset[root]?.[2] ?? 0) + targetZ, -maxTrunkShift, maxTrunkShift);
          offset[i] = [ox, 0, oz];
          if (next[i] >= 0 && nodes[next[i]].order) break;
        }
      } else if (!offset[first]) {
        offset[first] = [0, 0, 0];
      }
      continue;
    }
    if (nodes[root].order && next[root] === first) continue;
    const primary = nodes[root].order === 0;
    const share = primary ? 0 : inheritance;
    const period = distance * rng.range(0.78, 1.26) * (primary ? 1.17 : 1);
    const parent = nodes[root].parent;
    const span = !share ? 0 : Math.hypot(...nodes[root].point.map((x, k) => x - nodes[parent].point[k]));
    let angle = phase[root] + rng.range(-Math.PI, Math.PI) * (1 - share);
    const roll = rng.range(0, TAU), start = angle;
    const a = rng.onSphere(), b = rng.onSphere();
    const basePrimaryGain = elbow > 0 ? mix(0.48, 0.96 + 0.28 * elbowNorm, elbowOn) : 0.48;
    const gain = maturity * (primary ? basePrimaryGain : (elbow > 0 ? 1 + 0.26 * elbowNorm : 1)) * rng.range(0.78, 1.18);
    let remaining = 0;
    const heading: Point = [0, 0, 0];
    // Piecewise-straight elbow run state (strictly active when elbow > 0).
    let arcSinceElbow = 0;
    let elbowSpacing = 0;
    let elbowIdx = 0;
    let elbowSign = elbowRng && elbowRng.chance(0.5) ? 1 : -1;
    const elbowHeading: Point = [0, 0, 0];
    const sycamoreSprawl = elbow > 0 && dna.lowerLimbAngleDeg >= 85 && (dna.scaffoldSweep ?? 0) > 0.45;
    for (let i = first; i >= 0; i = next[i]) {
      const node = nodes[i], p = node.parent, from = nodes[p].point;
      const dx = node.point[0] - from[0], dy = node.point[1] - from[1], dz = node.point[2] - from[2];
      const length = Math.hypot(dx, dy, dz);
      const thickness = clamp(node.radius / (scale * 0.004), 0, 1);
      const reach = period * (0.58 + 0.42 * thickness);
      const step = TAU * length / reach;
      const mid = angle + step * 0.5;
      angle += step;
      phase[i] = angle;
      const force = gain * thickness * (0.84 + 0.16 * Math.min(1, load[i] / 12));
      const u = force * (0.64 * broad * Math.sin(mid) + 0.29 * fine * Math.sin(2.41 * mid + roll));
      const v = force * (0.52 * broad * Math.cos(mid * 0.84 + roll) + 0.25 * fine * Math.cos(2.86 * mid));
      // Inherit the parent's tangent near the fork, then let the daughter
      // choose its own bending plane. Relax back toward the intended sector.
      const follow = share * Math.exp(-(mid - start)) * (elbow > 0 ? (1 - 0.55 * elbowNorm) : 1);
      // Hold a heading over an irregular run. At a fork the continuing
      // axis bends away from the other limb in proportion to its load.
      if (response) {
        const other = next[p] === i ? rivals[p] : next[p];
        const rival = other > 0 && nodes[p].order &&
          (!nodes[other].sideShoot || (secondary && nodes[other].radius > scale * 0.003)) ? nodes[other] : undefined;
        if (remaining <= 0 || rival) {
          const kick = turns.onSphere();
          const size = turns.range(0.25, 0.86) * fine;
          const weight = rival ? Math.min(1, rival.radius / Math.max(1e-6, node.radius)) * (rival.sideShoot ? secondary : 1) : 0;
          const span = rival ? Math.max(1e-6, Math.hypot(...rival.point.map((x, k) => x - from[k]))) : 1;
          for (let k = 0; k < 3; k++) {
            const away = rival ? (from[k] - rival.point[k]) / span : 0;
            heading[k] = 0.22 * heading[k] + size * (1 + 0.38 * secondary * thickness) * kick[k] + broad * weight * 0.43 * away;
          }
          remaining = reach * turns.range(0.13, 0.48);
        }
        remaining -= length;
      }
      // Sharp load-and-light-coherent elbow cranks on piecewise-straight runs.
      let cranking = false;
      if (elbow > 0 && elbowRng && node.order >= 1 && node.order <= 3) {
        const other = next[p] === i ? rivals[p] : next[p];
        const rival = other > 0 && nodes[p].order && !nodes[other].sideShoot ? nodes[other] : undefined;
        const atCollar = i === first || !!rival;
        const ordFactor = node.order === 1 ? 1.0 : node.order === 2 ? 0.72 : 0.50;
        if (atCollar || elbowSpacing <= 0 || arcSinceElbow >= elbowSpacing) {
          const invL = 1 / Math.max(1e-6, length);
          const dirX = dx * invL, dirZ = dz * invL;
          const hLen = Math.hypot(dirX, dirZ);
          const latX = hLen > 1e-4 ? -dirZ / hLen : 1;
          const latZ = hLen > 1e-4 ? dirX / hLen : 0;
          // Alternate left/right for unmistakable architectural zig-zag elbows.
          elbowSign = elbowRng.chance(0.74) ? -elbowSign : elbowSign;
          const crankBase = (0.44 + 0.48 * broad + 0.26 * fine) * (0.65 + 0.35 * (dna.woodCrook ?? 0)) * elbowRng.range(0.72, 1.32);
          // Phototropic upward kick distally, gentle dip only when well above turf on sprawling lower limbs.
          const isLowSprawl = sycamoreSprawl && node.order === 1 && from[1] < scale * 0.34;
          const vertBias = isLowSprawl
            ? (from[1] < scale * 0.16 ? 0.38 : elbowIdx === 0 && from[1] > scale * 0.21 ? -0.24 : elbowIdx >= 1 ? 0.34 : 0.12)
            : elbowRng.range(-0.34, 0.46) * (0.6 + 0.4 * (node.order >= 2 ? 1 : 0.5));
          elbowIdx++;
          let kx = latX * elbowSign * crankBase;
          let ky = vertBias * crankBase;
          let kz = latZ * elbowSign * crankBase;
          if (rival) {
            const rx = from[0] - rival.point[0], ry = from[1] - rival.point[1], rz = from[2] - rival.point[2];
            const rSpan = Math.max(1e-6, Math.hypot(rx, ry, rz));
            const rw = Math.min(1, rival.radius / Math.max(1e-6, node.radius)) * (0.45 + 0.40 * response);
            kx += (rx / rSpan) * rw;
            ky += (ry / rSpan) * rw * 0.45;
            kz += (rz / rSpan) * rw;
          }
          // Replace heading abruptly (minimal damping) so runs stay straight between sharp elbows.
          elbowHeading[0] = kx;
          elbowHeading[1] = ky;
          elbowHeading[2] = kz;
          arcSinceElbow = 0;
          elbowSpacing = clamp(elbow, 0.25, 2.5) * ordFactor * (0.095 * scale + 0.14 * period) * elbowRng.range(0.68, 1.38);
        }
        arcSinceElbow += length;
        cranking = true;
      }
      const prior = offset[p], shift: Point = [0, 0, 0];
      const sineWeight = elbow > 0 ? mix(1, 0.14, elbowNorm) : 1;
      const springBack = elbow > 0 ? mix(3.5 - response * 1.8, 1.25, elbowNorm) : (3.5 - response * 1.8);
      for (let k = 0; k < 3; k++) {
        const slope = span > 0 ? (offset[root][k] - offset[parent][k]) / span : 0;
        const smoothDesired = mix(a[k] * u + b[k] * v, force * heading[k], response);
        const desired = cranking
          ? smoothDesired * sineWeight + force * elbowHeading[k] * (0.68 + 0.36 * elbowNorm)
          : smoothDesired;
        shift[k] = mix(desired, slope, follow) - prior[k] * springBack / period;
      }
      // Carry part of the incoming tangent through each junction. The
      // stronger axis keeps more of it. Projecting below lets the daughter
      // turn toward its own sector without doubling back at the collar.
      const previous = nodes[p].parent;
      if (response && previous >= 0 && !node.sideShoot && (i === first || rivals[p] >= 0)) {
        const incoming = from.map((x, k) => x + prior[k] - nodes[previous].point[k] - offset[previous][k]);
        const keepScale = elbow > 0 ? (1 - 0.85 * elbowNorm) : 1;
        const keep = keepScale * maturity * response * (next[p] === i ? 0.61 : 0.39) / Math.max(1e-6, Math.hypot(...incoming));
        for (let k = 0; k < 3; k++) shift[k] += keep * incoming[k];
      }
      // Limit turns in the normal plane. Never reverse an edge or let a
      // small inherited wobble displace a distant junction without bound.
      const along = (dx * shift[0] + dy * shift[1] + dz * shift[2]) / Math.max(1e-12, length * length);
      shift[0] -= along * dx;
      shift[1] -= along * dy;
      shift[2] -= along * dz;
      const maxTurn = elbow > 0 ? mix(0.68, 1.12, elbowNorm) : 0.68;
      const arc = length / Math.max(1, Math.hypot(...shift) / maxTurn);
      offset[i] = [prior[0] + arc * shift[0], prior[1] + arc * shift[1], prior[2] + arc * shift[2]];
      if (elbow > 0) {
        const floorY = Math.min(node.point[1], 0.08 * scale);
        const minYOffset = Math.max(floorY - node.point[1], -node.point[1] * 0.55);
        offset[i][1] = Math.max(offset[i][1], minYOffset);
      } else {
        offset[i][1] = Math.max(offset[i][1], -node.point[1] * 0.5);
      }
    }
  }
  for (let i = 1; i < nodes.length; i++) {
    for (let k = 0; k < 3; k++) nodes[i].point[k] += offset[i][k];
  }
}

/** Taper along the path to the farthest supported tip. A side shoot can
 * carry length into an otherwise short branch. Keep stem and first collars
 * intact, and leave the original pipe budget in the proximal wood. */
function taperAxes(nodes: ScaffoldNode[], scale: number, strength: number): void {
  const reach = new Float64Array(nodes.length);
  for (let i = nodes.length - 1; i > 0; i--) {
    const { parent, point } = nodes[i];
    const p = nodes[parent].point;
    const length = Math.hypot(point[0] - p[0], point[1] - p[1], point[2] - p[2]);
    reach[parent] = Math.max(reach[parent], length + reach[i]);
  }
  for (let i = 1; i < nodes.length; i++) {
    const node = nodes[i], parent = nodes[node.parent];
    if (!parent.order) continue;
    const distal = 1 - clamp(reach[i] / (0.45 * scale), 0, 1);
    node.radius = Math.min(parent.radius, node.radius * (1 - 0.68 * strength * distal * distal));
  }
}

/** Place some of a terminal fan's forks on dormant buds along the supporting
 * axis. Score each proposed fork against the occupied crown. Retain at
 * least one shoot at the original tip. */
function lateralSites(nodes: ScaffoldNode[], scale: number, seed: number, strength: number, dna: CambiumDna) {
  const count = nodes.length;
  const rng = new Random(hashSeed(seed) ^ 0x1d8b58e7);
  const kids = new Uint8Array(count);
  const occupied: Point[] = [];
  for (let i = 1; i < count; i++) {
    kids[nodes[i].parent]++;
    if (nodes[i].radius > scale * 0.0015) occupied.push(nodes[i].point);
  }
  // A single daughter per available joint. A fork uses the existing fan's
  // lengths, so neither internodes nor years are borrowed from another axis.
  return (tip: number, side: number, run: number, rise: number) => {
    if (!side || !rng.chance(strength)) return;
    let best = 0.22 * run, site: { parent: number; angle: number; point: Point } | undefined;
    let distance = 0;
    const start = rng.range(0.04, 0.12) * scale;
    for (let j = tip; nodes[j].order; ) {
      const end = nodes[j].point;
      j = nodes[j].parent;
      const node = nodes[j], p = node.point;
      distance += Math.hypot(end[0] - p[0], end[1] - p[1], end[2] - p[2]);
      if (distance > 0.38 * scale || !node.order) break;
      if (distance < start || kids[j] !== 1 || node.radius < scale * 0.003) continue;
      const bearing = Math.atan2(end[2] - p[2], end[0] - p[0]);
      const angle = bearing + side * dna.branchAngleDeg * Math.PI / 180 * rng.range(0.76, 1.62);
      const point: Point = [p[0] + run * Math.cos(angle), p[1] + rise, p[2] + run * Math.sin(angle)];
      let room = run;
      for (const q of occupied) {
        const x = point[0] - q[0], y = point[1] - q[1], z = point[2] - q[2];
        const gap = x * x + y * y + z * z;
        if (gap < room * room) room = Math.sqrt(gap);
        if (room < 0.18 * run) break;
      }
      // Let open buds carry the branch outward, including on the
      // shoulders. An inward-facing bud can still win a larger opening.
      const radial = Math.hypot(p[0], p[2]);
      const outward = (Math.hypot(point[0], point[2]) - radial) / run;
      const score = room * (1 + 0.5 * outward) * Math.min(1, node.radius / (0.005 * scale));
      if (score > best) {
        best = score;
        site = { parent: j, angle, point };
      }
    }
    if (site) {
      kids[site.parent]++;
      occupied.push(site.point);
    }
    return site;
  };
}


/** Phase in adult heading changes over the same interval as the wood
 * that carries them. Releasing the leader alone does not make it mature. */
export function leaderMaturity(dna: CambiumDna): number {
  const release = dna.leaderReleaseHeight ?? 0;
  const age = release > 0 ? clamp((dna.matureHeight / release - 1) * 2, 0, 1) : 1;
  return age * age * (3 - 2 * age);
}

export function matureSpread(dna: CambiumDna): number {
  return plannedSpread(dna) * (dna.spreadFit ?? 1);
}

function plannedSpread(dna: CambiumDna): number {
  const base = clamp(0.27 + 0.34 * dna.roofFlattening + 0.24 * (1 - dna.apicalDominance) +
    0.065 * dna.lateralExtension / Math.max(0.4, dna.hydraulicResistance), 0.30, 0.92);
  const dome = dna.crownDomeTaper ?? 0;
  const legacy = dome > 0 ? clamp(base * (1 - 0.08 * dome), 0.24, 0.92) : base;
  const env = dna.crownEnvelope ?? 0;
  const app = dna.appressedHabit ?? 0;
  const sub = dna.limbSubdivision ?? 0;
  if (!(env > 0) && !(app > 0)) {
    return sub > 0 ? clamp(legacy + 0.18 * sub * clamp((dna.lateralExtension - 0.80) / 0.80, 0, 1), 0.24, 0.98) : legacy;
  }
  const isExcurrentConifer = env >= 0.35 && (dna.phyllotaxis === "whorled" || (dna.whorlTiering ?? 0) > 0.20 || dna.apicalDominance >= 0.72);
  const narrowFactor = clamp(Math.max(app, isExcurrentConifer ? env * clamp((dna.apicalDominance - 0.45) / 0.45, 0, 1) : 0), 0, 1);
  if (narrowFactor === 0) {
    return sub > 0 ? clamp(legacy + 0.18 * sub * clamp((dna.lateralExtension - 0.80) / 0.80, 0, 1), 0.24, 0.98) : legacy;
  }
  const extSpread = clamp(
    0.095 + 0.23 * dna.lateralExtension / Math.max(0.4, dna.hydraulicResistance) +
      0.14 * (1 - dna.apicalDominance) - 0.11 * app,
    0.085,
    0.92,
  );
  return mix(legacy, extSpread, narrowFactor);
}

/** How far the crown's plan is raised on a stem taller than the calibrated crown: never past the clear stem asked for. */
export function crownLift(dna: CambiumDna): number {
  const extra = dna.scaffoldCrownLimit ? Math.max(0, dna.matureHeight - dna.scaffoldCrownLimit) : 0;
  return dna.clearStemFraction ? Math.min(extra, dna.clearStemFraction * dna.matureHeight) : extra;
}

/**
 * A whorled leader is drawn with a set number of whorls, each standing for several years' worth. Its boughs close over
 * the trunk only while the whorls stand nearer to each other than the boughs are long: in a narrow spire of short boughs
 * they do not, and the crown falls into separate blocks with the trunk bare between them. Where a species asks for it
 * in full (`whorlClose` 1), its whorls are never farther apart than this share of the crown's planned half-width, and
 * never closer than the leader's yearly shoot.
 */
const WHORL_GAP_OF_WIDTH = 1 / 3;

/**
 * A whorled leader's drawn whorls stop short of its top, where the stem is still as thick as an arm: above them there
 * was one bare cone of stem, and at its end three buds, as at any branch's end, that grew into a tuft. The leader's
 * last years are drawn as they grew instead: a whorl to each yearly shoot (`internodeLen`) from the top drawn whorl to
 * the apex, the stem thinning evenly to the leader's tip, each whorl's boughs shorter by a straight cone that ends at
 * the apex, and standing more steeply the younger they are, up to this rise for each unit of reach. The leader's last
 * shoot is one shoot: its side buds are next year's whorl and have not grown.
 */
const LEADER_TOP_RISE = 0.6;

/**
 * A stem that forks low into two or three: how often a planned pair is three, how much of the crown a lesser stem carries
 * for the leading one's 1, how far from upright each leans, in degrees, and how far the lowest limb on each rises to its
 * end, in shares of the crown's height.
 */
const THIRD_STEM = 0.15, LESSER_STEM = [0.34, 0.56] as const, LEADER_LEAN = [12, 18] as const, LESSER_LEAN = [21, 29] as const, LOW_LIMB_RISE = [0.03, 0.12] as const;

/** Of a leader whose limbs leave it singly (`limbScatter`), or that bears smaller ones between its whorls (`limbsBetween`), how long these are: shares of what a whorl's would be there. */
const BETWEEN_LIMB = [0.36, 0.76] as const;
/**
 * And how much shorter its lowest limb is planned, and up to which share of the crown's height limbs are planned shorter.
 * No limb under them shades them, so they grow on past their plan, and stood out from the crown like a skirt. (Under
 * whorls with limbs between them more so: those hold back the whorls above.)
 */
const LOWEST_LIMB = 0.72, LOWEST_WHORL = 0.58, LOW_LIMBS = 0.2;

/**
 * A leader that nods (`leaderNod`): how much of its end arches over, in shares of the crown's height and at most in
 * metres, how far from upright the very end of it hangs, in degrees, and how evenly it turns on the way (1: as a circle
 * does; less: it turns more where it begins). It is drawn in pieces of `NOD_PIECE` metres.
 */
const NOD_OF_HEIGHT = 0.07, NOD_MOST = 2, NOD_TO_DEG = 180, NOD_BEND = 0.85, NOD_PIECE = 0.14;
/**
 * How much higher a drawn up crown's leaves begin at its rim than at its middle, by how much that differs from one side
 * to the next, and how far under the height asked for those in the middle begin, so that the crown's base on the whole
 * is where it was asked for: shares of the crown's height (`leavesFrom`).
 */
const UNDER_ROUND = 0.3, UNDER_RAGGED = 0.22, UNDER_MIDDLE = 0.07;
/**
 * A trunk that parts into limbs (`limbFan`): of its limbs this share, at 1, are the inner ones that rise to the crown's
 * top, at so many degrees from upright; the others reach its rim. The dome is widest so far up its depth. A limb with at
 * least `FAN_PARTS` forks to give parts in two before it bears its small arms. The outer ones end no nearer the middle
 * than `FAN_APART` times the trunk's planned radius. The end of a low, level arm turns up by so many degrees.
 */
const FAN_INNER = 0.4, FAN_INNER_DEG = 20, FAN_WIDEST = 0.26, FAN_PARTS = 5, FAN_APART = 2.7, FAN_TURN_UP = 30;

/** How far the ends of such a tree's limbs hang under where they would go on to, as a share of their reach: less, the more its limbs swoop and turn up. */
const NOD_OF_LIMBS = 0.24;

/**
 * Whether a tree's leader ends in such a top: a single dominant leader with whorls in tiers, that is neither an
 * appressed column nor a pine's plates. The planner draws the top, and the finishing of the grown tree (the fine twigs
 * on its youngest boughs, the leader's own sprays) goes by the same test.
 */
export function hasSpireTop(dna: CambiumDna): boolean {
  const tier = clamp(dna.whorlTiering ?? 0, 0, 1);
  return dna.phyllotaxis === "whorled" && dna.apicalDominance >= 0.65 && tier > 0 && (dna.appressedHabit ?? 0) < 0.35 &&
    !(tier > 0.70 && dna.apicalDominance < 0.89);
}

/** The end of a leader that nods: how long it is, how high its arch rises, and where it is so far along it (out to its side, and up from where it begins to turn). */
function noddingEnd(nod: number, whole: number): { long: number; rise: number; at: (s: number) => readonly [number, number] } {
  const pieces = 32, long = whole * mix(0.6, 1, nod), out = [0], up = [0];
  for (let i = 0; i < pieces; i++) {
    const heading = nod * NOD_TO_DEG * Math.PI / 180 * Math.pow((i + 0.5) / pieces, NOD_BEND);
    out.push(out[i] + long / pieces * Math.sin(heading));
    up.push(up[i] + long / pieces * Math.cos(heading));
  }
  return { long, rise: Math.max(...up), at: (s) => {
    const f = clamp(s / long, 0, 1) * pieces, i = Math.min(pieces - 1, Math.floor(f));
    return [mix(out[i], out[i + 1], f - i), mix(up[i], up[i + 1], f - i)];
  } };
}

/**
 * Where the leaves of a trunk that forks low begin (`leafFloor`), over a place so far from its foot: a share of the tree's
 * height. In a crown drawn up high over its fork they begin higher toward its rim, and not as high on one side as on
 * another: begun all at one height, they left it a box with a level underside.
 */
export function leavesFrom(dna: CambiumDna, seed: number, x: number, z: number): number {
  const from = dna.leafFloor ?? 0, drawn = clamp((from - (dna.clearStemFraction ?? 0)) / 0.3, 0, 1);
  if (!drawn || !dna.leafRim) return from;
  const out = Math.min(1, Math.hypot(x, z) / (dna.leafRim * dna.matureHeight)), turn = TAU * new Random(hashSeed(seed) ^ 0x2f6e15b3).next();
  return from + drawn * (1 - from) * (UNDER_ROUND * out * out + UNDER_RAGGED * (0.5 - 0.5 * Math.cos(3 * Math.atan2(z, x) + turn)) * out - UNDER_MIDDLE);
}

/**
 * Allocate the woody forks before the fine shoots can compete for space. `grown`: the years the tree is grown for, fewer
 * than its genes' own for a young one; a stool and a dense column are planned to be done within them. `life`: those a tree
 * of its size is grown for, also where it is shown at fewer; the whole of a plan is done within these.
 */
export function planScaffold(dna: CambiumDna, seed: number, clearHeight: number, leanX: number, leanZ: number, maxNodes = 9600, stemCount = 1, grown = dna.matureYears, answers?: ReadonlyMap<number, LimbAnswer>, life = dna.matureYears): ScaffoldNode[] {
  const rng = new Random(hashSeed(seed) ^ 0x43ad9fae);
  // Plan in crown-local units. Beyond the encoded scale, additional
  // height extends the clear stem while the crown keeps its proportions.
  const limit = dna.scaffoldCrownLimit ?? 0;
  const lift = crownLift(dna);
  const crownScale = dna.matureHeight - lift;
  const clearStem = Math.max(0, (dna.clearStemFraction ?? 0) * dna.matureHeight - lift) / crownScale;
  const forks = Math.round(clamp(dna.scaffoldPlanForks ?? 0, 0, 84));
  const ownBoughs = Math.round(clamp(dna.scaffoldPlanBoughs || 2 + dna.budsPerNode, 2, 10));
  const leaderRise = clamp(dna.scaffoldLeaderRise ?? 0, 0, 1);
  const release = dna.leaderReleaseHeight ?? 0;
  const progress = release > 0 && leaderRise > 0 ? clamp(dna.matureHeight / release - 0.5, 0, 1) : 1;
  const juvenile = 1 - progress * progress * (3 - 2 * progress);
  const adult = leaderMaturity(dna);
  const env = adult * clamp(dna.crownEnvelope ?? 0, 0, 1);
  const sub = adult * clamp(dna.limbSubdivision ?? 0, 0, 1);
  const app = adult * clamp(dna.appressedHabit ?? 0, 0, 1);
  const elbow = forks > 0 ? clamp(dna.elbowRun ?? 0, 0, 2.5) : 0;
  const elbowNorm = elbow > 0 ? clamp(elbow / 1.5, 0, 1) : 0;
  const boughIrreg = adult * clamp(dna.boughIrregularity ?? 0, 0, 1);
  const lowBreak = elbow > 0 && boughIrreg > 0.45;
  /** Whether the tree's habit goes with its age (`weepHeight`): its limbs leave the leader from where its leaves are asked for on. */
  const aged = dna.weeps !== undefined;
  const clearMin = (env > 0 || app > 0 || aged) ? 0.035 : lowBreak ? 0.055 : 0.10;
  const clear = clamp(Math.max((clearHeight - lift) / crownScale, dna.clearStemFraction ? clearStem : dna.crownBreakFrac,
    dna.leaderReleaseHeight && dna.scaffoldLeaderRise ? (dna.crownBreakFrac * dna.matureHeight - lift) / crownScale : 0), clearMin, aged ? 0.8 : 0.64);
  const span = Math.min(0.19 - 0.08 * dna.roofFlattening, 0.77 - clear);
  // (The height, in the crown's units, its leaves are to begin at above a fork that stays low. The longer its limbs are bare, the fewer of them have lived.)
  const bareTo = Math.max(0, ((dna.leafFloor ?? 0) * dna.matureHeight - lift) / crownScale);
  const drawnUp = clamp((bareTo - clear) / 0.3, 0, 1), boughs = drawnUp && ownBoughs > 3 ? Math.round(mix(ownBoughs, 3, drawnUp)) : ownBoughs;
  const succession = adult * (dna.leaderSuccession ?? 0);
  const asymmetry = adult * (dna.forkAsymmetry ?? 0);
  const irregular = adult * (dna.junctionResponse ?? 0);
  const flow = adult * clamp(dna.forkFlow ?? 0, 0, 1);
  const sweep = clamp(dna.scaffoldSweep ?? 0, 0, 1);
  const sycamoreSprawl = elbow > 0 && dna.lowerLimbAngleDeg >= 85 && sweep > 0.45;
  const levels = Math.round(juvenile * (5 + 3 * dna.juvenileApical));
  const stagger = levels ? dna.juvenileStagger ?? 0 : 0;
  const expansion = levels ? (dna.juvenileSpread ?? 0) * clamp(dna.matureHeight / release, 0, 1) : 0;
  const width = (1 - 0.86 * juvenile + 0.35 * juvenile * expansion) * matureSpread(dna);
  const shelf = 0.28 + 0.18 * dna.apicalDominance - 0.14 * dna.roofFlattening;
  const firstRun = clamp(dna.scaffoldForkRun || 0.15, 0.08, 0.26);
  // The upper stem and first fork distances taper more slowly than the crown.
  const taper = Math.sqrt(crownScale / dna.matureHeight);
  const boughWidth = (0.012 + 0.003 * (1 - dna.apicalDominance)) * dna.matureHeight * taper;
  const trunkWidth = (0.027 + 0.010 * dna.rootFlare) * dna.matureHeight;
  /** Whether this is a dense evergreen column, boughed from the ground up (`planDenseColumn`). */
  const denseColumn = stemCount < 2 && app >= 0.35 && (dna.budsPerNode ?? 2) >= 3;
  // (A dense column's boughs are short and set with shoots all along, so their pieces are shorter too.)
  const internode = denseColumn ? 0.0105 * crownScale : Math.max(dna.internodeLen, 0.027 * crownScale);
  const splitRatio = clamp(dna.scaffoldDaughterRatio || 0.77, 0.54, 0.94);
  // Keep trunk curvature independent of the random choices in the crown.
  const stemRng = new Random(hashSeed(seed) ^ 0x6ba10936);
  const stemAngle = stemRng.range(0, TAU);
  const stemTurn = stemRng.range(-Math.PI, Math.PI);
  const crook = release && leaderRise ? (dna.woodCrook ?? 0) * progress : 0;
  const stemBend = (lift + crook * 0.32 * crownScale) * dna.gnarl * stemRng.range(0.055, 0.13) * (1 - 0.68 * irregular);
  const startAngle = rng.range(0, TAU);
  const halfSector = 0.52 * TAU / boughs;
  const nodes: ScaffoldNode[] = [{ parent: -1, point: [0, 0, 0], radius: trunkWidth, order: 0, continuation: false, year: 0, buds: 0, sideShoot: false }];

  const at = (radius: number, y: number, angle: number): Point => [
    crownScale * (radius * Math.cos(angle) + leanX * y) + leanX * lift, lift + crownScale * y,
    crownScale * (radius * Math.sin(angle) + leanZ * y) + leanZ * lift,
  ];
  const domeTaper = (dna.crownDomeTaper ?? 0) * (1 - juvenile);
  const archFactor = (dna.boughArch ?? 0) * (1 - juvenile);
  const crownHeight = (radial: number) =>
    0.96 - (1 - juvenile * 0.90) * shelf * Math.pow(radial, 1.65) - 0.76 * width * (0.20 * sweep * radial * radial) * radial
    - (domeTaper > 0 ? domeTaper * 0.42 * Math.pow(clamp(radial, 0, 1.15), 2.15) : 0);
  const layerDepth = (dna.crownLayerDepth ?? 0) * (1 - juvenile);
  // On a leader that runs up through the whole crown each limb keeps the angle it left at. Aimed at the crown's roof, as
  // the daughters of a dividing stem are, the lowest limbs had the farthest to climb and stood the steepest. (A species
  // that holds its low boughs on a shelf, `lowerBoughRetention`, keeps them wide by that.)
  const limbHold = adult * clamp(((dna.crownAxisSpan ?? 0) - 0.82) / 0.04, 0, 1) * clamp(1.5 - 2 * (dna.lowerBoughRetention ?? 0), 0, 1);
  // A branch family shares its exposure. Use a separate stream so these
  // choices never change how many woody forks each daughter receives.
  const families = new Random(hashSeed(seed) ^ 0x7344abc1);
  const lobing = (dna.crownLobing ?? 0) * (1 - juvenile);
  const sizeProgress = limit > 0 ? clamp((dna.matureHeight / limit - 0.64) / 0.38, 0, 1) : 1;
  const retention = (dna.lowerBoughRetention ?? 0) * (1 - juvenile) * (0.16 + 0.84 * sizeProgress * sizeProgress);
  const drift = clearHeight > 0 ? 0 : (dna.stemDrift ?? 0) * (1 - juvenile);
  const driftRate = stemRng.range(0.66, 1.12);
  // Extend one continuous centreline through the juvenile whorls.
  // Scale the displacement by the actual length of the lower stem.
  const stemAt = (y: number, base: number): Point => {
    if (!drift) return at(0, y, 0);
    const displacement = drift * Math.min(0.10, 0.29 * base) * driftRate * y / base;
    return at(displacement, y, stemAngle + stemTurn * 0.48);
  };
  // (The dome a trunk's limbs fan out to: a flattened ball over the height its leaves are to begin at.)
  const domeFoot = Math.max(clear, bareTo) + 0.04, domeMid = mix(domeFoot, 0.96, FAN_WIDEST);
  const inDome = (radial: number, up: number): number => {
    const round = Math.sqrt(Math.max(0, 1 - Math.min(1, radial) ** 2.2));
    return mix(domeMid - (domeMid - domeFoot) * round, domeMid + (0.96 - domeMid) * round, up);
  };
  /** Where in the depth of that dome a height is, so far out: under 0 below its underside. */
  const domeAt = (radial: number, y: number): number => (y - inDome(radial, 0)) / Math.max(0.02, inDome(radial, 1) - inDome(radial, 0));
  /** How far out a place is, 1 at the rim of that dome. */
  const goneOut = ([x, y, z]: Point): number => Math.hypot(x - leanX * y, z - leanZ * y) / (crownScale * width);
  /**
   * The end of a fine shoot from `a` toward `b`: for a trunk that parts into limbs no farther out than that rim. The crown
   * is as wide as was asked for by its farthest shoots: past the limbs' own ends they had the width, and the limbs half of it.
   */
  const inRim = (a: Point, b: Point): Point => {
    const from = goneOut(a), to = dna.limbFan ? goneOut(b) : 0;
    if (to <= 1 || to <= from) return b;
    const f = Math.max(0.15, (1 - from) / (to - from));
    return [mix(a[0], b[0], f), b[1], mix(a[2], b[2], f)];
  };
  const crownTip = (sector: CrownSector): Point => {
    const radial = mix(sector.inner, sector.outer, rng.range(0.30, 0.73));
    // Longer outer runs spend some of the shoot's extension on breadth instead of height.
    const extension = 0.20 * sweep * radial * radial;
    // Lower arms retain their own band of light. Their outer shoots
    // extend sideways while the inner daughters continue toward the roof.
    const layer = layerDepth * (sector.layer ?? 0.5) * clamp((radial - 0.35) / 0.45, 0, 1);
    if (sector.dome !== undefined) {
      const y = sector.climb === undefined ? inDome(radial, sector.dome) : clamp(sector.dome + sector.climb * width * radial, bareTo + 0.02, inDome(radial, 1));
      return at(width * radial, y + rng.range(-0.03, 0.02), sector.angle + rng.range(-0.31, 0.31) * sector.halfAngle);
    }
    let y = crownHeight(radial) + rng.range(-0.041, 0.028) - layer * 0.245;
    if (sector.elevation !== undefined) {
      // The outermost shoots share a shelf while the inner ones rise
      // through it. Leave a little relief across each group of tips.
      const height = sector.elevation + 0.12 * (0.78 - radial) + families.range(-0.038, 0.038);
      y = mix(y, height, sector.shelf ?? 0);
    }
    if (sector.slope !== undefined) {
      const along = sector.foot! + width * radial * (sector.slope + families.range(-0.12, 0.12));
      y = mix(y, Math.min(0.97, along), limbHold);
    }
    return at(width * (radial + extension + 0.058 * layer), y, sector.angle + rng.range(-0.31, 0.31) * sector.halfAngle);
  };

  /** Set while a leader's last shoot is drawn: it ends in no side buds (see LEADER_TOP_RISE). */
  let singleShootTip = false;
  /** Whether this is a shrub drawn as a stool of shoots (`stoolShoots`). */
  const stool = stemCount >= 2 && dna.basitony > 0.65 && (dna.stoolShoots ?? 0) >= stemCount;
  /** Whether a leader bears limbs all the way up (`leaderLimbs`). They are as thick as their own share of the tree makes them. */
  const limbsUp = !stool && (dna.leaderLimbs ?? 0) > 0;
  function branch(parent: number, end: Point, order: number, continuation: boolean, fromRadius: number, toRadius: number,
    kind: "leader" | "primary" | "bough" | "lateral" | "limb", terminal: boolean, parentYear = nodes[parent].year): number {
    const early = kind === "primary", sideShoot = kind === "lateral";
    const start = nodes[parent].point;
    const dx = end[0] - start[0], dy = end[1] - start[1], dz = end[2] - start[2];
    const length = Math.hypot(dx, dy, dz);
    const steps = Math.max(2, Math.ceil(length / internode));
    const totalAge = Math.max(8, dna.matureYears);
    // Swept axes extend faster horizontally so the extra reach doesn't consume
    // the seasons needed for the outer shoots. Vertical growth keeps its pace.
    const lateralRate = 1 + sweep * 0.64 * dna.lateralPlagiotropism;
    const travel = order === 0 || !sweep ? length : Math.hypot(dx / lateralRate, dy, dz / lateralRate);
    const advance = (1 - 0.55 * juvenile) * clamp(travel / crownScale * (order === 0 ? 0.91 : 0.58), 0.026, 0.28) * totalAge;
    const curve = order > 0 ? rng.range(-0.085, 0.085) * length * (0.4 + dna.gnarl) *
      (1 + (sideShoot ? 0 : lobing * 0.92)) * (1 - 0.70 * irregular) : 0;
    const dxz = Math.max(1e-6, Math.hypot(dx, dz));
    // The outer shelf also carries shoot buds where it dips below the central crown.
    const budFloor = stool || denseColumn ? lift + 0.05 * crownScale : Math.max(lift + bareTo * crownScale, lift + crownScale * (0.54 + 0.05 * dna.undersideLift) - 0.14 * sweep * Math.hypot(end[0], end[2]));
    const emergence = kind === "leader" ? -0.22 : kind === "limb" ? 0 : early ? 0.46 + 0.2 * dna.lateralPlagiotropism : 0.24;
    const archEff = archFactor > 0 && order > 0 && kind !== "leader" && kind !== "limb" ? archFactor : 0;
    const effEmergence = archEff > 0 ? mix(emergence, -0.58 - 0.35 * archEff, archEff) : emergence;
    const distalDroop = archEff > 0 && terminal && order >= 2 ? archEff * archEff * length * 0.42 : 0;
    // Gravito-phototropic diving & rearing lower limbs ("sycamore sprawl") when elbowRun > 0.
    const isSprawlDive = sycamoreSprawl && !sideShoot && kind !== "leader" &&
      ((order === 1 && start[1] < lift + 0.38 * crownScale) || (order === 2 && start[1] < lift + 0.28 * crownScale)) &&
      dxz > 0.14 * crownScale;
    const rawDiveAmp = isSprawlDive
      ? clamp((lift + 0.38 * crownScale - start[1]) / (0.28 * crownScale), 0.22, 1) *
        clamp((dna.lowerLimbAngleDeg - 82) / 24, 0.30, 1) *
        sweep * clamp(elbow / 1.0, 0.45, 1.15) * dxz * 0.42
      : 0;
    const diveHeadroom = isSprawlDive
      ? Math.max(0, Math.min(start[1], end[1]) - (lift + 0.115 * crownScale))
      : 0;
    const diveAmp = isSprawlDive ? Math.min(rawDiveAmp, diveHeadroom * 0.92 + 0.018 * crownScale) : 0;
    const clearStem = stemCount === 1 && parent === 0 && order === 0 && stemBend > 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const bend = Math.sin(Math.PI * t);
      const along = order === 0 ? t : t + effEmergence * t * (1 - t);
      const up = order === 0 ? t : t - effEmergence * t * (1 - t);
      let yRaw = start[1] + dy * up - distalDroop * t * t;
      if (diveAmp > 0) {
        // Plunge outward/downward smoothly toward y ~ 0.11-0.24 H near t ~ 0.44, then crank back up distally.
        const dip = t < 0.46 ? Math.sin((t / 0.46) * Math.PI * 0.5) : Math.cos(((t - 0.46) / 0.54) * Math.PI * 0.5);
        const rear = t > 0.54 ? Math.sin(((t - 0.54) / 0.46) * Math.PI) * 0.28 : 0;
        yRaw -= diveAmp * (dip - rear);
      }
      if (diveAmp > 0) {
        // Smooth C1 soft-floor above turf so low boughs curve naturally instead of flatlining at 0.06 H.
        const softFloor = lift + 0.095 * crownScale;
        const knee = 0.055 * crownScale;
        if (yRaw < softFloor + knee) {
          yRaw = softFloor + knee * Math.exp((yRaw - softFloor - knee) / knee);
        }
      }
      const y = (distalDroop > 0 || diveAmp > 0) ? Math.max(lift + (diveAmp > 0 ? 0.06 : 0.08) * crownScale, yRaw) : yRaw;
      const budCount = terminal && i === steps ? (singleShootTip ? 0 : archEff > 0.55 && sideShoot ? 1 : 3) : order > 0 && y > budFloor && (denseColumn || i % 2 === 1) ? 1 : 0;
      // A daughter starts as a structural axis, with room to taper into the fine shoots.
      const collarOrderScale = sub > 0
        ? mix(1, order <= 1 ? 1.0 : order === 2 ? 0.40 : order === 3 ? 0.16 : 0, sub)
        : 1;
      const collarAppScale = app > 0 ? (1 - 0.55 * app) : 1;
      const collarConiferScale = env > 0.35 && dna.apicalDominance >= 0.72 ? (1 - 0.48 * env) : 1;
      const collarRadius = order === 0 || sideShoot || limbsUp || (env > 0.35 && dna.apicalDominance >= 0.72) ? 0 : 0.0058 * dna.matureHeight *
        collarOrderScale * collarAppScale * collarConiferScale *
        (1 - juvenile * 0.82) * (terminal ? 1 - t * t * mix(t, 1, dna.terminalFan ?? 0) : 1);
      const point: Point = [start[0] + dx * along - dz / dxz * curve * bend, y, start[2] + dz * along + dx / dxz * curve * bend];
      if (clearStem && i < steps) {
        const angle = stemAngle + t * stemTurn;
        point[0] += stemBend * bend * Math.cos(angle);
        point[2] += stemBend * bend * Math.sin(angle);
      }
      if (clearStem && drift && i < steps) {
        // A change of bearing below the crotch. Keep the root and the
        // fork fixed, and bound the offset on short stems.
        const amount = drift * dy * 0.052 * Math.sin(2 * Math.PI * t) * bend;
        point[0] -= amount * Math.sin(stemAngle);
        point[2] += amount * Math.cos(stemAngle);
      }
      nodes.push({
        parent, point,
        radius: Math.max(collarRadius, mix(fromRadius, toRadius, t)), order, continuation: continuation || i > 1,
        year: Math.round(parentYear + advance * t), buds: budCount, sideShoot,
      });
      parent = nodes.length - 1;
    }
    return parent;
  }

  function subdivideTerminal(parent: number, tip: Point, order: number, radius: number, continuation: boolean, remDepth: number): void {
    const start = nodes[parent].point;
    const dx = tip[0] - start[0], dy = tip[1] - start[1], dz = tip[2] - start[2];
    const dist = Math.hypot(dx, dy, dz);
    if (remDepth <= 0 || order >= 3 || dist < (sub > 0.55 ? 0.065 : 0.11) * crownScale || nodes.length >= maxNodes - 18) {
      branch(parent, tip, order, continuation, radius, radius * (sub > 0 ? 0.38 : 0.31), "bough", true);
      return;
    }
    const effDepth = remDepth === 1 && dist > 0.22 * crownScale && nodes.length < maxNodes - 24 ? 2 : remDepth;
    const tFork = families.range(0.36, 0.56);
    const dxz = Math.max(1e-5, Math.hypot(dx, dz));
    const steepVert = dy / Math.max(1e-5, dist) > 0.70;
    const crookSign = (nodes.length & 1) ? 1 : -1;
    const elbowCrookBoost = elbow > 0 ? (1 + 1.35 * elbowNorm) : 1;
    const crookAmt = dist * (0.06 + 0.14 * dna.gnarl) * elbowCrookBoost * families.range(0.45, 1.05) * crookSign;
    const rStart = Math.hypot(start[0], start[2]);
    const outPush = steepVert && rStart > 0.10 * crownScale ? dist * 0.14 / rStart : 0;
    const yDipLow = elbow > 0 && sycamoreSprawl ? -0.4 - 0.55 * elbowNorm : -0.4;
    const yDipHigh = elbow > 0 && sycamoreSprawl ? 0.8 + 0.45 * elbowNorm : 0.8;
    const forkPt: Point = [
      mix(start[0], tip[0], tFork) - dz / dxz * crookAmt + start[0] * outPush,
      Math.max(lift + Math.max(0.06, bareTo) * crownScale, mix(start[1], tip[1], tFork) + dist * 0.05 * families.range(yDipLow, yDipHigh)),
      mix(start[2], tip[2], tFork) + dx / dxz * crookAmt + start[2] * outPush,
    ];
    const rMid = radius * 0.80;
    const forkNode = branch(parent, forkPt, order, continuation, radius, rMid, "bough", false);
    const nextOrd = order === 1 ? 2 : effDepth <= 1 ? Math.min(3, order + 1) : order;
    const rCont = rMid * 0.82;
    const rSide = rMid * 0.66;
    subdivideTerminal(forkNode, tip, nextOrd, rCont, true, effDepth - 1);

    const sideBranches = effDepth >= 2 && dist > (sub > 0.45 ? 0.10 : 0.16) * crownScale && nodes.length < maxNodes - 24 ? 2 : 1;
    for (let sb = 0; sb < sideBranches && nodes.length < maxNodes - 14; sb++) {
      const remX = tip[0] - forkPt[0], remY = tip[1] - forkPt[1], remZ = tip[2] - forkPt[2];
      const remLen = Math.hypot(remX, remY, remZ);
      const bearing = Math.atan2(remZ, remX);
      const sideSign = sb === 0 ? ((nodes.length & 1) ? 1 : -1) : ((nodes.length & 1) ? -1 : 1);
      const sideAz = bearing + sideSign * families.range(0.64, 1.18);
      const sideReach = remLen * (sb === 0 ? families.range(0.58, 0.86) : families.range(0.42, 0.66));
      const horiz = Math.hypot(remX, remZ) / Math.max(1e-5, remLen);
      const sideHoriz = sideReach * clamp(horiz + 0.24 * (1 - archFactor), 0.34, 0.94);
      const sideRise = sideReach * (archFactor > 0.35
        ? families.range(-0.28 * archFactor, 0.24)
        : families.range(0.12, 0.48));
      const anchor = sb === 0 ? forkNode : parent;
      const anchorPt = nodes[anchor].point;
      const sideTip: Point = [
        anchorPt[0] + sideHoriz * Math.cos(sideAz),
        Math.max(lift + Math.max(0.06, bareTo) * crownScale, Math.min(lift + 0.97 * crownScale, anchorPt[1] + sideRise)),
        anchorPt[2] + sideHoriz * Math.sin(sideAz),
      ];
      subdivideTerminal(anchor, sideTip, nextOrd, rSide * (sb === 0 ? 1 : 0.85), false, effDepth - 1);
    }
  }

  function distribute(parent: number, sector: CrownSector, budget: number, depth: number, order: number, radius: number, continuation: boolean): void {
    const tip = crownTip(sector);
    if (layerDepth > 0) {
      // The lower shelf is only available to arms that can reach it
      // without reversing the rise of their supporting axis.
      const from = nodes[parent].point;
      const reach = Math.hypot(tip[0] - from[0], tip[2] - from[2]);
      const rise = Math.max(0, from[1] + 0.06 * reach - tip[1]);
      tip[1] += Math.min(1, 4 * layerDepth) * rise * (1 - archFactor);
    }
    if (archFactor > 0 && budget === 0 && sector.slope === undefined) {
      const drop = archFactor * 0.14 * crownScale * (sector.layer ?? 0.5) * sector.outer;
      tip[1] = Math.max(lift + Math.max(0.10, bareTo) * crownScale, tip[1] - drop);
    }
    if (budget <= 0) {
      if (sub > 0 && !juvenile && order < 3) {
        subdivideTerminal(parent, tip, order, radius, continuation, sub > 0.45 ? 2 : 1);
      } else {
        branch(parent, tip, order, continuation, radius, radius * 0.31, "bough", true);
      }
      return;
    }

    const start = nodes[parent].point;
    // In a compact crown split sooner, leaving the daughters room to extend.
    const fraction = rng.range(0.24, 0.34);
    const toFork = (asymmetry ? mix(fraction, families.range(0.19, 0.47), asymmetry) : fraction) * taper;
    // Give outward sectors a longer low run. Inner daughters still climb toward the apex.
    // Taper the bias with depth so distal forks turn up gradually.
    const spread = sweep * Math.min(1, (sector.inner + sector.outer) / 2) / depth;
    const run = toFork * (1 + spread * (1 - 0.46 * succession));
    const rise = toFork * (1 - 0.50 * spread * (1 - succession)) * (1 - 0.42 * layerDepth * sector.outer * (1 - succession));
    const junction = start.map((p, i) => mix(p, tip[i], i === 1 ? rise : run)) as Point;
    if (lobing && sector.elevation !== undefined) {
      // Recover a fraction of the rise earlier on a long run. A weak
      // lateral turn at a fork breaks up parallel runs into the next tier.
      const x = junction[0] - start[0], z = junction[2] - start[2];
      const turn = lobing * families.range(-0.27, 0.27);
      junction[0] -= turn * z;
      junction[2] += turn * x;
      junction[1] += lobing * families.range(0.08, 0.28) * (tip[1] - start[1]) * run;
    }
    const forkRadius = radius * rng.range(0.91, 0.97);
    const fork = branch(parent, junction, order, continuation, radius, forkRadius, "bough", false);
    split(fork, sector, budget - 1, depth, order, forkRadius);
  }

  function split(parent: number, sector: CrownSector, budget: number, depth: number, order: number, parentRadius: number): void {
    const outward = { ...sector }, side = { ...sector };
    const even = rng.range(0.44, 0.56);
    const balance = asymmetry ? mix(even, families.range(0.56, 0.81), asymmetry) : even;
    // An inner daughter can take the high route instead of duplicating
    // the long low arm. Allocate angular space to the stronger daughter.
    if (depth % 2 === 0 || (succession && depth === 1 && families.chance(succession * (0.82 - 0.78 * (sector.shelf ?? 0))))) {
      const boundary = mix(sector.inner, sector.outer, mix(balance, 1 - balance, asymmetry));
      if (succession) {
        side.shelf = (side.shelf ?? 0) * (1 - 0.88 * succession);
        side.layer = (side.layer ?? 0.5) * (1 - 0.74 * succession);
      }
      outward.inner = boundary;
      // Give the higher daughter some outward travel before it climbs.
      // A narrow inner sector alone sends it vertically over its parent.
      side.outer = mix(boundary, sector.outer, 0.43 * succession);
      side.inner = mix(sector.inner, boundary, 0.28 * succession);
      const turn = rng.range(0.14, 0.48) * sector.halfAngle * (rng.chance(0.5) ? 1 : -1);
      outward.angle -= 0.35 * turn;
      side.angle += turn * (1 + 0.68 * succession);
    } else {
      const lobe = sector.halfAngle * (rng.chance(0.5) ? 1 : -1);
      outward.halfAngle *= balance;
      side.halfAngle *= 1 - balance;
      outward.angle += (1 - balance) * lobe;
      side.angle -= balance * lobe;
    }
    const more = Math.round(budget * balance);
    const allocation = Math.pow((1 - balance) / balance, 1 / dna.pipeExponent);
    const ratio = clamp(splitRatio * mix(1, allocation, asymmetry) + rng.range(-0.085, 0.085), 0.49, 0.96);
    const major = parentRadius / Math.pow(1 + Math.pow(ratio, dna.pipeExponent), 1 / dna.pipeExponent);
    const outOrd = sub > 0.35 && !juvenile && depth >= 1 && order < 2 ? 2 : sub > 0.35 && !juvenile && depth >= 3 && order < 3 ? order + 1 : order;
    const sideOrd = sub > 0.35 && !juvenile && (order === 1 || (depth <= 1 && order <= 2)) ? 2 : Math.min(6, order + 1);
    distribute(parent, outward, more, depth + 1, outOrd, major, true);
    distribute(parent, side, budget - more, depth + 1, sideOrd, major * ratio, false);
  }

  const heightJitter = Math.min(0.018, span / boughs * 0.36);

  // The stem below the eventual fork still bears branches in a young
  // tree. As the upper axes expand, the lower whorls lose their light.
  // Walk the stem in order, so each surviving branch has a real junction.
  function centralAxis(base: number): number {
    if (!juvenile) return branch(0, stemAt(base, base), 0, true, trunkWidth, trunkWidth * 0.92 * taper, "bough", false);
    const buds = Math.max(2, Math.min(6, Math.round(dna.budsPerNode)));
    const clearance = clamp(dna.matureHeight / release, 0, 1);
    const floor = Math.max((clearHeight - lift) / crownScale, clear * clearance ** 1.5, dna.juvenileCrownBase ?? 0);
    const taperAt = (h: number) => trunkWidth * taper * (0.92 - juvenile * 0.82 * h);
    const reach = 1 + expansion;
    const inner = stagger * (dna.fineBranching ?? 0) * clearance * 0.55;
    const laterals = new Random(hashSeed(seed) ^ 0x7a29f96d);
    const divergence = dna.divergenceDeg * Math.PI / 180;
    // A flush may leave paired buds, a whorl, or individual spiral/alternate
    // buds. Share a junction within each group and advance the stem between
    // groups. At zero stagger retain the original junctions and RNG sequence.
    const group = dna.phyllotaxis === "whorled" ? buds : dna.phyllotaxis === "opposite" ? 2 : 1;
    const groups = Math.ceil(buds / group);
    let parent = 0;
    for (let j = 0; j < levels && floor < base; j++) {
      const offset = rng.range(0.05, 0.48);
      let t = (j + offset) / levels;
      let y = mix(floor, base, t);
      const phase = startAngle + j * dna.divergenceDeg * Math.PI / 180;
      for (let k = 0; k < buds; k++) {
        const slot = Math.floor(k / group);
        if (k === 0 || (stagger && k % group === 0)) {
          if (stagger) {
            const position = (slot + rng.range(0.08, 0.92)) / groups;
            t = (j + mix(offset, position, stagger)) / levels;
            y = mix(floor, base, t);
          }
          const point = stemAt(y, base);
          // A single axis changes bearing gently through successive flushes.
          const bend = stagger * (dna.stemDrift ?? 0) * crownScale * 0.04 * Math.sin(Math.PI * y / base);
          point[0] += bend * Math.cos(stemAngle + stemTurn * t);
          point[2] += bend * Math.sin(stemAngle + stemTurn * t);
          parent = branch(parent, point, 0, true, nodes[parent].radius, taperAt(y), "bough", false);
        }
        let az = phase + (k + rng.range(-0.13, 0.13)) * TAU / buds;
        if (stagger) {
          const angle = dna.phyllotaxis === "distichous" ? Math.PI : divergence;
          const bearing = startAngle + (j * groups + slot) * angle + (k % group) * TAU / group;
          az += stagger * Math.atan2(Math.sin(bearing - az), Math.cos(bearing - az));
        }
        // Vary the vigour and fork position of individual laterals. Lower
        // buds have had longer to extend, upper buds compete with the apex.
        const length = (0.215 + 0.16 * dna.lateralExtension) * (1 - t ** 1.65 * (0.73 - 0.40 * expansion)) * Math.sqrt(juvenile) * (dna.spreadFit ?? 1);
        const r = length * rng.range(0.76, 1.16) * reach * (stagger ? mix(1, rng.range(0.45, 1.04), stagger) : 1);
        const posture = 1 - stagger * dna.lateralPlagiotropism * (0.75 - 1.55 * t);
        const rise = Math.min((1 - y) * 0.8, r * rng.range(0.37, 0.74) * posture);
        const rad = taperAt(y) * rng.range(0.26, 0.42);
        const run = stagger ? mix(0.49, rng.range(0.28, 0.62), stagger) : 0.49;
        const liftAtFork = stagger ? mix(0.31, rng.range(0.18, 0.64), stagger) : 0.31;
        const mid = branch(parent, at(r * run, y + rise * liftAtFork, az), 1, false, rad, rad * 0.75, "lateral", false);
        const tip = branch(mid, at(r, y + rise, az), 1, true, rad * 0.66, rad * 0.24, "lateral", true);
        const turn = (j + k) % 2 ? -1 : 1;
        branch(mid, at(r * 0.81, y + rise * 0.92, az + turn * 0.47), 2, false, rad * 0.47, rad * 0.16, "lateral", true);
        // Retain a short shoot on the opposite side of the fork. As the
        // lateral lengthens a second bud can break nearer the trunk.
        if (inner > 0) {
          for (const joint of [nodes[tip].parent, nodes[mid].parent]) {
            if (!laterals.chance(inner * (joint > mid ? 1.65 : 1))) continue;
            const p = nodes[joint].point;
            const bearing = az - turn * laterals.range(0.55, 1.45);
            const extension = r * crownScale * laterals.range(0.18, 0.34);
            const end: Point = [p[0] + extension * Math.cos(bearing),
              p[1] + extension * laterals.range(0.4, 1.45), p[2] + extension * Math.sin(bearing)];
            branch(joint, end, 2, false, rad * 0.35, rad * 0.12, "lateral", true);
          }
        }
      }
    }
    return branch(parent, stemAt(base, base), 0, true, nodes[parent].radius, taperAt(base), "bough", false);
  }

  // Where each co-dominant leader leaves the stem. A stem whose limbs leave a distance apart (`scaffoldSpacing`)
  // parts in two, and each limb in two again until a limb carries one leader or two: neighbouring leaders share a limb,
  // which runs that distance, and no less than its parent is thick, before it parts. The wood below then passes
  // into limbs of nearly its own size, not into a brush of thin ones. With no spacing to speak of (under a
  // quarter of the stem's thickness) the leaders all leave the one crotch, as before. So they do from the top of
  // a clear bole that a host asks for (`clearHeight`): its crown is shallow, and limbs that parted in it only
  // a metre or two up left the crown's lowest metre empty (a fifth less wood on a stone pine).
  function crotchStarts(trunk: number, base: number, weights: readonly number[], total: number): { node: number; reach: number; y: number }[] {
    const starts = weights.map(() => ({ node: trunk, reach: 0, y: base }));
    const spacing = (dna.scaffoldSpacing ?? 0) * dna.matureHeight;
    if (weights.length <= 2 || spacing < 0.5 * nodes[trunk].radius || clearHeight > 0) return starts;
    const cum = [0];
    for (const w of weights) cum.push(cum[cum.length - 1] + w);
    const parting = new Random(hashSeed(seed) ^ 0x5c07c41d);
    const offset = nodes[trunk].point, axis = at(0, base, 0);
    const part = (parent: number, lo: number, hi: number, reach: number, y: number): void => {
      if (hi - lo <= 2) {
        for (let i = lo; i < hi; i++) starts[i] = { node: parent, reach, y };
        return;
      }
      // (An odd leader goes to either side by chance.)
      const mid = lo + Math.floor((hi - lo) / 2) + Number((hi - lo) % 2 === 1 && parting.chance(0.5));
      for (const [from, to] of [[lo, mid], [mid, hi]]) {
        if (to - from === 1) {
          starts[from] = { node: parent, reach, y };
          continue;
        }
        const azimuth = startAngle + TAU * (cum[from] + cum[to]) / (2 * total);
        const radius = nodes[trunk].radius * Math.pow((cum[to] - cum[from]) / total, 1 / dna.pipeExponent);
        // (A limb that carries several leaders stands steeper than any one of them, but not so steep that the two
        // run on side by side above the crotch: the stem then seems to narrow to a neck before it parts.)
        const pitch = mix(clamp(leaderRise, 0.45, 0.96), Math.PI / 2, 0.3) * parting.range(0.92, 1.06);
        const length = Math.max(spacing, 2 * nodes[parent].radius) / crownScale * parting.range(0.88, 1.12);
        const r = reach + length * Math.cos(pitch), up = Math.min(0.80, y + length * Math.sin(pitch));
        const end = at(r, up, azimuth);
        if (drift) {
          end[0] += offset[0] - axis[0];
          end[2] += offset[2] - axis[2];
        }
        part(branch(parent, end, 1, false, radius, radius * 0.96, "leader", false), from, to, r, up);
      }
    };
    part(trunk, 0, weights.length, 0, base);
    return starts;
  }

  // A common crotch divides the stem into co-dominant leaders. Each leader
  // sheds outer sectors at successive forks and keeps the inner crown.
  function planLeaders(): void {
    const base = mix(clear, 0.84, juvenile) + rng.range(-heightJitter, heightJitter);
    const trunk = centralAxis(base);
    const activeForks = Math.round(forks * (1 - juvenile) ** 2);
    if (sub > 0) {
      const isUmbrella = dna.roofFlattening >= 0.85;
      // A stem that forks into two or three (`few`), as a gum's does: one of them leads, the others are slighter and lean
      // farther out, and each goes on the way it left, so that they part all the way up. (Drawn as the leaders of a
      // broad crown are, all alike and each upright from its first limb on, they stood like a lyre.)
      const few = boughs <= 3 ? new Random(hashSeed(seed) ^ 0x2e61b7d3) : undefined;
      const stems = few && boughs === 2 && few.chance(THIRD_STEM) ? 3 : boughs;
      const weights = few ? Array.from({ length: stems }, (_, i) => (i ? few.range(...LESSER_STEM) : 1)) : Array.from({ length: boughs }, () => rng.range(0.84, 1.16));
      const total = weights.reduce((a, b) => a + b, 0);
      const crotches = crotchStarts(trunk, base, weights, total);
      let used = 0;
      const turnSign = families.chance(0.5) ? 1 : -1;
      for (let bi = 0; bi < stems; bi++) {
        const weight = weights[bi];
        const half = Math.PI * weight / total;
        const jitterAz = families.range(-0.14, 0.14) * (TAU / boughs);
        // How far out such a stem stands at the crown's top, and on its way there: a little quicker at first.
        const lean = bi ? LESSER_LEAN : LEADER_LEAN;
        const out = few ? Math.min(0.62 * width, (0.94 - base) * Math.tan(few.range(lean[0], lean[1]) * Math.PI / 180)) : 0;
        const outAt = (h: number): number => { const t = clamp((h - base) / (0.94 - base), 0, 1); return out * t * (1.35 - 0.35 * t); };
        const angle = startAngle + TAU * used / total + half + jitterAz;
        let budget = Math.round(activeForks * (used + weight) / total) - Math.round(activeForks * used / total);
        used += weight;
        let radius = nodes[trunk].radius * Math.pow(weight / total, 1 / dna.pipeExponent);
        let parent = crotches[bi].node;
        const tiers = isUmbrella ? Math.max(2, Math.ceil(Math.cbrt(budget))) : Math.max(few ? 5 : 3, Math.ceil(Math.cbrt(budget)));
        const pitch = isUmbrella
          ? clamp(leaderRise * rng.range(0.95, 1.24), 0.45, 0.96)
          : clamp(leaderRise * rng.range(0.86, 1.12), 0.56, 1.05);
        const runMax = isUmbrella ? 0.36 : 0.40;
        const run = Math.min(firstRun * (isUmbrella ? 1.05 : 1.02), (0.86 + 0.08 * juvenile - base) * runMax) * rng.range(0.84, 1.10);
        const independentSide = rng.chance(0.5) ? 1 : -1;
        const side = families.chance(retention) ? turnSign : independentSide;
        let reach = crotches[bi].reach + run * Math.cos(pitch), y = crotches[bi].y + run * Math.sin(pitch);
        const offset = nodes[trunk].point;
        const axis = at(0, base, 0);
        const yCap = isUmbrella ? 0.855 : 0.88;
        if (few) reach = outAt(y);
        for (let j = 0; j < tiers; j++) {
          const turn = rng.range(-0.16, 0.16) * half;
          const yNode = isUmbrella ? Math.min(yCap, y) : Math.min(0.86, y);
          const joint = at(reach, yNode, angle + turn);
          if (drift) {
            const carry = 1 - (j + 0.35) / tiers;
            joint[0] += carry * (offset[0] - axis[0]);
            joint[2] += carry * (offset[2] - axis[2]);
          }
          parent = branch(parent, joint, 1, j > 0, radius, radius * 0.93, "leader", false);
          const armBudget = Math.max(0, Math.floor((budget - 1) / (tiers - j + 1)));
          const share = (armBudget + 1) / Math.max(2, budget + 1);
          budget -= Math.min(budget, 1 + armBudget);
          const armRadius = nodes[parent].radius * Math.pow(share, 1 / dna.pipeExponent);
          radius = nodes[parent].radius * Math.pow(Math.max(0.08, 1 - share), 1 / dna.pipeExponent);
          const sector = j % 2 ? tiers - 1 - Math.floor(j / 2) : j / 2;
          const bearing = angle + side * half * ((2 * sector + 1) / tiers - 1);
          const lvl = j / Math.max(1, tiers - 1);
          const arm: CrownSector = isUmbrella
            ? {
                angle: bearing + families.range(-0.14, 0.14) * (half / tiers),
                halfAngle: (half / tiers) * (1 - 0.12 * lobing),
                inner: clamp(0.46 + 0.16 * lvl, 0.34, 0.72),
                outer: clamp(rng.range(0.86, 1.02) - 0.08 * lvl, 0.45, 1.04),
                layer: 1 - 0.55 * lvl,
                shelf: 0.90,
                elevation: clamp(0.75 + 0.12 * lvl + families.range(-0.025, 0.025), 0.74, 0.89),
              }
            : {
                angle: bearing + families.range(-0.18, 0.18) * (half / tiers),
                halfAngle: (half / tiers) * (1 - 0.10 * lobing),
                inner: clamp(0.26 + 0.16 * (1 - lvl), 0.18, 0.52),
                outer: clamp(rng.range(0.86, 1.04) * (domeTaper > 0 ? mix(1, Math.max(0.55, 1 - 0.35 * lvl), domeTaper) : 1), 0.42, 1.06),
                layer: 1 - 0.65 * lvl,
                shelf: Math.min(1, 0.35 * lobing + 0.58 * retention * (1 - lvl)),
                elevation: clamp(mix(yNode + 0.10, 0.74 + 0.16 * lvl, 0.52) + families.range(-0.04, 0.04), base + 0.08, 0.91),
              };
          // (The limbs off such a stem leave it for the open side, the lowest wide and near level, each higher one steeper.
          // Sent up to the crown's roof they left its middle empty, and it was narrowest there.)
          if (few) {
            arm.shelf = mix(0.92, 0.6, lvl);
            arm.elevation = Math.min(0.9, yNode + few.range(...LOW_LIMB_RISE) + 0.12 * lvl);
            arm.outer = rng.range(0.86, 1.04) * (1 - 0.3 * lvl * lvl);
          }
          distribute(parent, arm, armBudget, 1, 2, armRadius, false);
          reach += run * (isUmbrella ? rng.range(0.28, 0.48) : rng.range(0.14, 0.30));
          y += (Math.max(isUmbrella ? 0.76 : 0.74, base + 0.16) - yNode) / (tiers - j + 1) * rng.range(0.72, 1.04);
          if (few) reach = outAt(y);
        }
        if (few) {
          distribute(parent, { angle, halfAngle: 0.5 * half, inner: 0.7 * out / width, outer: 1.25 * out / width, layer: 0 }, Math.max(0, budget), 1, 1, radius, true);
          continue;
        }
        distribute(parent, {
          angle,
          halfAngle: half,
          inner: isUmbrella ? 0.12 : 0.06,
          outer: isUmbrella ? 0.66 : 0.56,
          layer: 0,
          ...(isUmbrella ? { shelf: 0.92, elevation: 0.875 } : {}),
        }, Math.max(0, budget), 1, 1, radius, parent !== trunk);
      }
      return;
    }
    const weights = Array.from({ length: boughs }, () => rng.range(0.78, 1.22));
    const total = weights.reduce((a, b) => a + b, 0);
    let used = 0;
    const turnSign = families.chance(0.5) ? 1 : -1;
    for (const weight of weights) {
      const half = Math.PI * weight / total;
      const angle = startAngle + TAU * used / total + half;
      let budget = Math.round(activeForks * (used + weight) / total) - Math.round(activeForks * used / total);
      used += weight;
      let radius = nodes[trunk].radius * Math.pow(weight / total, 1 / dna.pipeExponent);
      let parent = trunk;
      // As the budget grows, add tiers slowly so most forks stay on the arms.
      const tiers = Math.ceil(Math.cbrt(budget));
      const pitch = leaderRise * rng.range(1.12, 1.47);
      const run = Math.min(firstRun, (0.82 + 0.13 * juvenile - base) * 0.42) * rng.range(0.79, 1.09);
      // Coordinated leaders shed the lowest bough on the same side
      // of their own sector, sharing the perimeter around the trunk.
      const independentSide = rng.chance(0.5) ? 1 : -1;
      const side = families.chance(retention) ? turnSign : independentSide;
      let reach = run * Math.cos(pitch), y = base + run * Math.sin(pitch);
      const offset = nodes[trunk].point;
      const axis = at(0, base, 0);
      for (let j = 0; j < tiers; j++) {
        const turn = rng.range(-0.22, 0.22) * half;
        const joint = at(reach, y, angle + turn);
        if (drift) {
          // Both leaders inherit the displacement, then recover towards
          // their own sectors over successive junctions.
          const carry = 1 - (j + 0.35) / tiers;
          joint[0] += carry * (offset[0] - axis[0]);
          joint[2] += carry * (offset[2] - axis[2]);
        }
        parent = branch(parent, joint, 1, j > 0, radius, radius * 0.96, "leader", false);
        // Spend one fork at this junction. Divide the remaining wood by
        // downstream tip count, keeping a continuous, tapering leader.
        const armBudget = Math.floor((budget - 1) / (tiers - j + 1));
        const share = (armBudget + 1) / (budget + 1);
        budget -= 1 + armBudget;
        const armRadius = nodes[parent].radius * Math.pow(share, 1 / dna.pipeExponent);
        radius = nodes[parent].radius * Math.pow(1 - share, 1 / dna.pipeExponent);
        // Release the two edges first, alternating toward the middle.
        const sector = j % 2 ? tiers - 1 - Math.floor(j / 2) : j / 2;
        const bearing = angle + side * half * ((2 * sector + 1) / tiers - 1);
        const arm: CrownSector = {
          angle: bearing, halfAngle: half / tiers, inner: 0.38, outer: rng.range(0.95, 1.06),
          layer: 1 - 0.6 * j / tiers,
        };
        if (lobing || retention) {
          const low = j === 0 ? retention : 0;
          const separation = lobing * (1 - 0.5 * low);
          arm.angle += families.range(-0.24, 0.24) * arm.halfAngle * lobing;
          arm.halfAngle *= 1 - separation * 0.21;
          arm.inner += 0.24 * low + 0.10 * separation;
          arm.outer += families.range(-0.08, 0.045) * lobing - 0.16 * retention * (j > 0 ? 1 : 0);
          arm.shelf = Math.min(1, 0.49 * lobing + 0.85 * low);
          arm.elevation = mix(0.685 + 0.18 * j / tiers + families.range(-0.05, 0.06),
            y + families.range(0.075, 0.14), Math.min(1, low * 1.25));
        }
        distribute(parent, arm, armBudget, 1, 2, armRadius, false);
        reach += run * rng.range(0.09, 0.28);
        y += (Math.max(0.72, base + 0.14) - y) / (tiers - j + 1) * rng.range(0.69, 1.04);
      }
      distribute(parent, { angle, halfAngle: half, inner: 0.04, outer: 0.55, layer: 0 }, budget, 1, 1, radius, parent !== trunk);
    }
  }

  /**
   * A trunk that ends in heavy limbs with no leader among them. The outer ones leave first, at `lowerLimbAngleDeg` from
   * upright, and arch out to the rim; the last rise nearly upright and fill the top. Each runs in one curve from the trunk
   * to its end, bare up to where the leaves are to begin (`leafFloor`), and gives off from there first a heavy low arm,
   * then two parts of itself, and at last small arms: to its sides for the dome's rim and underside, and up for its roof.
   */
  function planFan(): void {
    const base = mix(clear, 0.84, juvenile) + rng.range(-heightJitter, heightJitter);
    let trunk = centralAxis(base);
    const paired = dna.phyllotaxis === "opposite", crook = clamp(dna.woodCrook ?? 0, 0, 1);
    // (Of three limbs or two none is an inner one: each is steeper than the one before, and parts into an inner and an outer.)
    const spread = clamp(dna.limbFan ?? 0, 0, 1), innerCount = boughs > 3 ? Math.min(boughs - 2, Math.round(FAN_INNER * spread * boughs)) : 0, outerCount = boughs - innerCount;
    const uneven = 0.12 + 0.6 * boughIrreg;
    const weights = Array.from({ length: boughs }, (_, i) => (i < outerCount ? 1 : 0.8) * families.range(1 - uneven, 1 + uneven));
    const sum = (from: number, to: number) => weights.slice(from, to).reduce((a, b) => a + b, 0);
    const outerSum = sum(0, outerCount), innerSum = sum(outerCount, boughs), activeForks = forks * (1 - juvenile) ** 2;
    // (Each limb has a share of the way round as large as it is. They leave the trunk on one side and then the other.)
    const bearings = weights.map((w, i) => {
      const [from, whole] = i < outerCount ? [0, outerSum] : [outerCount, innerSum];
      return { angle: startAngle + (i < outerCount ? 0 : 0.7 * TAU / Math.max(1, innerCount)) + TAU * (sum(from, i) + 0.5 * w) / whole, half: Math.PI * w / whole };
    });
    const turns = Array.from({ length: outerCount }, (_, i) => (i % 2 ? Math.ceil(outerCount / 2) + (i - 1) / 2 : i / 2)).concat(Array.from({ length: innerCount }, (_, i) => outerCount + i));
    // (Few limbs, near upright, leave farther apart: from one point they rise as one thin neck before they part.)
    const spacing = (dna.scaffoldSpacing ?? 0) * dna.matureHeight * mix(1, 2, drawnUp);
    let left = outerSum + innerSum;
    for (let i = 0; i < boughs; i++) {
      const bough = turns[i], weight = weights[bough], { angle, half } = bearings[bough];
      if (i && i < boughs - 1 && spacing > 0.02 * crownScale && !(paired && boughs > 3 && i % 2)) {
        // The trunk goes on, away from the limb it has just borne.
        const before = bearings[turns[i - 1]].angle, from = nodes[trunk].point, up = spacing * families.range(0.7, 1.3), aside = up * families.range(0.1, 0.45) * (0.4 + crook);
        trunk = branch(trunk, [from[0] - aside * Math.cos(before) + leanX * up, from[1] + up, from[2] - aside * Math.sin(before) + leanZ * up], 0, true,
          trunkRadius(left), trunkRadius(left) * 0.97, "bough", false);
      }
      const inner = innerCount ? Number(bough >= outerCount) : boughs < 3 ? 0.4 : 0.45 * spread * i / Math.max(1, boughs - 1);
      limb(trunk, { angle, half, inner }, Math.max(1, Math.round(activeForks * weight / (outerSum + innerSum))), trunkRadius(weight), undefined, 0);
      left -= weight;
    }
    function trunkRadius(share: number): number {
      return trunkWidth * 0.92 * taper * Math.pow(share / (outerSum + innerSum), 1 / dna.pipeExponent);
    }
    // (Out in time to clothe itself: see the end of a whorled leader's plan.)
    const age = 0.86 * Math.max(8, Math.min(grown, dna.matureYears));
    let last = 0;
    for (const node of nodes) last = Math.max(last, node.year);
    if (last > age) for (const node of nodes) node.year = Math.floor(node.year * age / last);

    /**
     * One limb, over its share of the way round. `inner`: 0 one that reaches the rim, 1 one that rises to the top. It bends
     * all the way to its end, and parts in two, and each of those again, spreading apart. One to the rim first gives off a
     * low arm (`level`): nearly as long as itself, out almost level, dipping, its end turned up. These make the crown broad.
     */
    function limb(parent: number, own: { angle: number; half: number; inner: number; level?: number }, budget: number, radius: number, heading: Point | undefined, depth: number): void {
      const { angle, half, inner, level } = own, from = nodes[parent].point;
      // (However narrow the crown, limbs as thick as these stand apart above their fork: else they rise side by side like one stem.)
      // (And none comes back toward the middle from where it is.)
      const stands = goneOut(from), far = Math.max(Math.min(0.9, stands + 0.12 - 0.08 * inner), (level ? 0.92 : mix(0.86, 0.3, inner)) * families.range(0.94, 1.06));
      const apart = depth ? 0 : FAN_APART * (innerCount ? 1 - inner : 1 - 0.5 * inner) * trunkWidth / crownScale;
      const end = at(Math.max(width * far, apart), level ? mix(domeFoot, inDome(far, 0.1), level * families.range(0.4, 1)) : inDome(far, mix(0.42, 1, inner)) - 0.04 * inner, angle);
      const way = end.map((v, i) => v - from[i]) as Point, out = Math.max(1e-6, Math.hypot(way[0], way[2])), long = Math.hypot(...way);
      // It leaves at its own angle, or at what its way up leaves of that, and bends over (or up) to its end.
      const chord = Math.atan2(out, way[1]), own0 = mix(dna.lowerLimbAngleDeg, FAN_INNER_DEG, inner) * families.range(0.86, 1.12) * Math.PI / 180;
      const lean = own0 > chord ? mix(own0, chord, mix(0.3, 0.75, drawnUp)) : own0, sway = families.range(-0.35, 0.35);
      const [cos, sin] = [Math.cos(sway), Math.sin(sway)];
      const first: Point = heading ?? [Math.sin(lean) * (way[0] * cos - way[2] * sin) / out, Math.cos(lean), Math.sin(lean) * (way[2] * cos + way[0] * sin) / out];
      // (Its end turns up from the line it came along: a level one's the most, out of its dip.)
      const rear = level ? FAN_TURN_UP * Math.PI / 180 : Math.max(0, Math.atan2(way[1], out)) + 0.3 * (1 - inner) * (1 - drawnUp), last: Point = [Math.cos(rear) * way[0] / out, Math.sin(rear), Math.cos(rear) * way[2] / out];
      const pulls = [(depth || level ? 0.36 : 0.42) * long, 0.3 * long];
      // (It winds about that line, the more the crookeder its wood, slowly: a limb's bends are as long as a man.)
      const wave = [families.range(0, TAU), families.range(0, TAU)], turns = 0.9 * TAU * Math.max(0.7, long / (0.32 * crownScale)), wind = 0.055 * crook * Math.min(long, 0.4 * crownScale);
      const curve = (t: number): Point => {
        const a = 3 * t * (1 - t) ** 2, b = 3 * t * t * (1 - t), c = t ** 3, off = wind * Math.min(1, 5 * t, 5 * (1 - t));
        const across = off * Math.sin(turns * t + wave[0]), up = 0.6 * off * Math.sin(0.8 * turns * t + wave[1]);
        return [
          from[0] + a * pulls[0] * first[0] + b * (way[0] - pulls[1] * last[0]) + c * way[0] - across * way[2] / out,
          from[1] + a * pulls[0] * first[1] + b * (way[1] - pulls[1] * last[1]) + c * way[1] + up,
          from[2] + a * pulls[0] * first[2] + b * (way[2] - pulls[1] * last[2]) + c * way[2] + across * way[0] / out,
        ];
      };
      let node = parent, at0 = 0, thick = radius;
      const order = level ? 2 : 1;
      const to = (t: number): void => {
        const pieces = Math.max(1, Math.round((t - at0) * Math.max(5, long / (0.045 * crownScale)))), step = (t - at0) / pieces;
        for (let k = 1; k <= pieces; k++) {
          node = branch(node, curve(at0 + step * k), order, at0 > 0 || k > 1, thick, thick * 0.985, "limb", false);
          thick = nodes[node].radius;
        }
        at0 = t;
      };
      const share = (part: number) => thick * Math.pow(part, 1 / dna.pipeExponent);
      /** The way on from here, turned so far (radians) to one side, and so much of its rise kept. */
      const turned = (off: number, rise = 1): Point => {
        const a = curve(at0), b = curve(at0 + 0.05), ahead = b.map((v, i) => v - a[i]), run = Math.hypot(...ahead), flat = Math.max(1e-6, Math.hypot(ahead[0], ahead[2]));
        const head = ahead.map((v, i) => (i === 1 ? rise : 1) * v / run * Math.cos(off) + (i === 0 ? -ahead[2] / flat : i === 2 ? ahead[0] / flat : 0) * Math.sin(off)), all = Math.hypot(...head);
        return head.map((v) => v / all) as Point;
      };
      const fork = (dna.branchAngleDeg + 18) * Math.PI / 180, sign = families.chance(0.5) ? 1 : -1, floor = lift + (bareTo - 0.02) * crownScale;
      const parts = !level && depth < 2 && budget >= FAN_PARTS;
      let left = budget;
      if (!level && inner < 0.5 && depth < 2 && budget > 3) {
        // The low arm, from where the limb is as high as its leaves are to begin. One of only two limbs has half the way round to fill, and bears one to each side.
        const lows = half > 1.2 ? 2 : 1;
        let t = depth ? 0.2 : families.range(0.16, 0.24) / lows ** 0.5;
        while (t < 0.6 && curve(t)[1] < floor) t += 0.03;
        for (let k = 0; k < lows; k++) {
          to(t + 0.12 * k);
          const part = (depth ? 0.3 : 0.34), given = Math.round(part * left), turn = k ? -sign : sign;
          limb(node, { angle: angle + turn * half * families.range(0.45, 0.7), half: 0.5 * half, inner: 0, level: k || depth ? 1 : 0.5 }, given, share(part), turned(turn * fork, families.range(0.35, 0.9)), depth + 1);
          thick = share(1 - part);
          left -= given;
        }
      }
      if (parts) {
        to(Math.max(at0 + 0.1, mix(0.44, 0.3, inner) * families.range(0.88, 1.12) * (depth || half < 1.2 ? 1 : 0.8)));
        const major = mix(0.5, families.range(0.52, 0.7), Math.max(0.3, asymmetry));
        for (const [part, side] of [[major, -1], [1 - major, 1]] as const) {
          const turn = side * sign;
          // (Both on the way round, and one of them higher in the crown. They part at `branchAngleDeg`, the lesser turning the more, across the way they came: up a steep limb a turn on the level is none.)
          const next = { angle: angle + turn * (depth || inner < 0.5 ? 1 : 0.8) * half * (1 - part), half: half * Math.max(0.6, part), inner: side < 0 ? Math.max(0, inner - 0.3) : Math.min(1, inner + 0.4) };
          limb(node, next, Math.round(left * part), share(part), turned(turn * (side < 0 ? 0.4 : 0.6) * families.range(0.9, 1.25) * fork), depth + 1);
        }
        return;
      }
      // Its small arms, from where the leaves are to begin or a third of the way out: to its sides, and every third up to the roof.
      let start = Math.max(at0 + 0.1, level ? 0.3 : 0.25);
      while (start < 0.7 && curve(start)[1] < floor) start += 0.03;
      const arms = Math.max(2, Math.min(level ? 5 : 4, Math.round(0.6 * left) + 1)), joints = paired ? Math.ceil(arms / 2) : arms;
      let free = Math.max(0, left - arms);
      for (let j = 0; j < arms; j++) {
        const joint = paired ? Math.floor(j / 2) : j, along = joint / Math.max(1, joints - 1);
        if (!paired || j % 2 === 0) to(Math.max(at0, Math.min(0.94, mix(start, 0.88, joints > 1 ? along : 0.4) + families.range(-0.03, 0.03))));
        const more = Math.round(free / (arms - j + 1)), part = 0.8 * (more + 1) / (free + arms - j + 1), side = (j % 2 ? -1 : 1) * sign;
        free -= more;
        // (An arm goes on out from where it leaves, and never back over the limb. It rises on its way, a level limb's a little or, far out, not at all.)
        const here = goneOut(nodes[node].point), roof = (j + Number(paired && joint % 2 === 1)) % 3 === 1 || (inner > 0.25 && j === arms - 1);
        const reach = Math.min(0.96, here + (level ? 0.16 : 0.12 + 0.12 * inner) + 0.2 * (1 - along)) * families.range(0.94, 1.03), high = (nodes[node].point[1] - lift) / crownScale;
        const climb = level ? (roof ? families.range(0.7, 1.1) : families.range(here < 0.5 ? 0.15 : -0.15, 0.6)) : families.range(0.4, 0.8);
        distribute(node, {
          angle: angle + side * half * (level ? families.range(0.5, 1.1) : roof ? families.range(0.25, 0.6) : families.range(0.4, 0.8)), halfAngle: 0.5 * half, inner: Math.min(level ? 0.75 : 0.7, here), outer: reach, layer: 0.6,
          ...(level ? { dome: high - climb * width * here, climb } : { dome: Math.min(1, Math.max(domeAt(reach, high + (reach - here) * width * climb), roof ? 0.96 : Math.min(0.9, mix(0.25, 0.6, along) + 0.4 * inner))) }),
        }, more, 1, 2, share(part), false);
        thick = share(1 - part);
      }
      // (Its last shoots go on the way it came.)
      const here = goneOut(nodes[node].point), on = Math.max(here + 0.05, level ? 1 : mix(0.96, 0.4, inner));
      distribute(node, { angle, halfAngle: 0.35 * half, inner: here, outer: on, layer: 0.4, ...(level ? { dome: (nodes[node].point[1] - lift) / crownScale - 0.5 * width * here, climb: 0.5 } : { dome: mix(0.66, 0.98, inner) }) }, free, 1, order, thick, true);
    }
  }

  // Release a lateral, then carry the remaining terminals up the
  // strongest daughter. The first stem division is outside the branch
  // budget, just as for the shared leader fork. Each later one costs one.
  function planSuccessors(): void {
    const base = mix(clear, 0.84, juvenile) + rng.range(-heightJitter, heightJitter);
    let parent = centralAxis(base);
    let budget = Math.round(forks * (1 - juvenile) ** 2);
    const axisSpan = adult * (dna.crownAxisSpan ?? 0);
    const irreg = adult * (dna.boughIrregularity ?? 0);
    const hasArchGenes = axisSpan > 0 || domeTaper > 0 || irreg > 0 || archFactor > 0;
    const maxTiers = axisSpan > 0 ? Math.min(16, Math.round(boughs + axisSpan * 6)) : boughs;
    const count = Math.min(maxTiers, budget + 1);
    const step = TAU / count;
    const baseUpper = base + (0.93 - base) * (0.16 + 0.39 * succession) * (0.65 + 0.35 * leaderRise);
    const upper = axisSpan > 0 ? mix(baseUpper, base + (0.94 - base) * 0.88, axisSpan) : baseUpper;
    let y = base, radius = nodes[parent].radius;
    let x = 0, z = 0;
    // The leader goes on from where the stem's drift has brought the first fork, and comes back over the crown's centre by the last one.
    const fork = nodes[parent].point, centre = at(0, base, 0);
    const offX = (fork[0] - centre[0]) / crownScale, offZ = (fork[2] - centre[2]) / crownScale;
    const goldenAngle = 2.399963229728653;
    const oppositeHalf = dna.phyllotaxis === "opposite" && axisSpan > 0;
    const octantLoad = sub > 0 ? new Float64Array(8) : undefined;
    const relaxOct = elbow > 0 && irreg > 0.45 ? clamp((irreg - 0.45) / 0.45, 0, 1) * clamp(elbow / 0.8, 0, 1) : 0;
    const pickBalancedAngle = (cand: number): number => {
      if (!octantLoad || relaxOct >= 0.99) return cand;
      const normA = ((cand % TAU) + TAU) % TAU;
      let bestA = cand;
      let bestScore = Infinity;
      const shiftPenalty = mix(0.45, 2.4, relaxOct);
      for (const shift of [0, -0.36, 0.36, -0.72, 0.72, 1.57, -1.57, Math.PI]) {
        const a = ((normA + shift) % TAU + TAU) % TAU;
        const oct = Math.floor((a / TAU) * 8) & 7;
        const score = octantLoad[oct] * (1 - relaxOct) + Math.abs(shift) * shiftPenalty;
        if (score < bestScore) { bestScore = score; bestA = normA + shift; }
      }
      const winOct = Math.floor((((bestA % TAU) + TAU) % TAU) / TAU * 8) & 7;
      octantLoad[winOct] += 1;
      return bestA;
    };
    const effUpper = sub > 0 && !hasArchGenes ? base + (0.94 - base) * 0.65 : upper;
    const finalUpper = sub > 0 ? clamp(Math.max(effUpper, base + 0.24), base + 0.18, 0.90) : upper;
    for (let j = 0; j < count; j++) {
      if (j) budget--;
      // Reserve a fork for every later attachment. Every arm gets a
      // terminal even if there are no further divisions to assign.
      const left = count - j;
      const free = budget - (left - 1);
      const minScale = hasArchGenes ? mix(0.75, 0.38, irreg) : 0.75;
      const maxScale = hasArchGenes ? mix(1.23, 1.68, irreg) : 1.23;
      const rawArmBudget = Math.round(free * families.range(minScale, maxScale) / (left + 0.45));
      const armBudget = hasArchGenes ? Math.max(0, Math.min(Math.max(0, free), rawArmBudget)) : rawArmBudget;
      const share = (armBudget + 1) / (budget + 2);
      budget -= armBudget;
      const sideRadius = radius * Math.pow(share, 1 / dna.pipeExponent);
      const carry = radius * Math.pow(1 - share, 1 / dna.pipeExponent);
      const level = j / Math.max(1, count - 1);
      let angle: number;
      if (!hasArchGenes) {
        const slot = Math.floor(j / 2) + (j % 2) * Math.ceil(count / 2);
        angle = startAngle + step * (slot + families.range(-0.14, 0.14));
      } else if (oppositeHalf) {
        angle = startAngle + Math.floor(j / 2) * (Math.PI * 0.5) + (j % 2) * Math.PI +
          families.range(-0.14 - 0.25 * irreg, 0.14 + 0.25 * irreg);
      } else if (axisSpan > 0) {
        angle = startAngle + j * goldenAngle + families.range(-0.14 - 0.28 * irreg, 0.14 + 0.28 * irreg);
      } else {
        const slot = Math.floor(j / 2) + (j % 2) * Math.ceil(count / 2);
        angle = startAngle + step * (slot + families.range(-0.14 - 0.28 * irreg, 0.14 + 0.28 * irreg));
      }
      angle = pickBalancedAngle(angle);
      // Low retained limbs have more open space to their sides. Fork
      // across that space first and let the inner tips rise later.
      const shelf = retention * (1 - level) ** 0.88;
      let sectorOuter = families.range(0.94, 1.02) - 0.10 * level + 0.065 * shelf;
      let sectorInner = 0.16 + 0.32 * shelf;
      let sectorHalf = step * (families.range(0.47, 0.64) + 0.37 * shelf);
      let sectorElev = y + families.range(0.12, 0.23) - 0.105 * shelf;
      if (hasArchGenes) {
        const peakLvl = mix(0.45, 0.22, domeTaper);
        const tTop = clamp((level - peakLvl) / Math.max(0.05, 1 - peakLvl), 0, 1);
        const domeScale = mix(1, Math.max(0.22, 1 - 0.74 * Math.pow(tTop, 1.45)), domeTaper);
        const irregReach = irreg > 0 ? families.range(1 - 0.24 * irreg, 1 + 0.18 * irreg) : 1;
        sectorOuter = clamp(families.range(0.94, 1.02) * domeScale * irregReach + 0.065 * shelf, 0.20, 1.15);
        sectorInner = clamp(0.14 + 0.24 * shelf * (1 - 0.5 * domeTaper) + (1 - level) * 0.08 * irreg, 0.08, sectorOuter * 0.55);
        if (irreg > 0) sectorHalf *= 1 - 0.22 * irreg;
        const archDrop = archFactor * (1 - level) * 0.14;
        sectorElev = Math.max(clear * 0.85,
          y + mix(families.range(0.12, 0.23), families.range(-0.04, 0.12), archFactor * (1 - level)) - archDrop - 0.105 * shelf);
      }
      const sector: CrownSector = {
        angle, halfAngle: sectorHalf,
        inner: sectorInner, outer: sectorOuter,
        layer: 1 - level * 0.8, shelf: 0.09 * lobing + 0.78 * shelf,
        elevation: sectorElev,
      };
      if (limbHold > 0) {
        const lean = mix(dna.lowerLimbAngleDeg, dna.branchAngleDeg, Math.min(1, level / 0.75)) * Math.PI / 180;
        sector.foot = y;
        sector.slope = 1 / Math.tan(clamp(lean, 0.2, 1.9));
        // (And it ends under the leader's tip: a high one is short, or it would have to bend over there.)
        if (sector.slope > 0) sector.outer = Math.min(sector.outer, Math.max(0.12, (0.93 - y) / (width * sector.slope)));
        sector.inner = Math.min(sector.inner, 0.55 * sector.outer);
      }
      const isCentralAxis = axisSpan > 0.25 && level < 0.85;
      const tierOrder = isCentralAxis ? 1 : j ? 2 : 1;
      distribute(parent, sector, armBudget, 1, tierOrder, sideRadius, false);
      if (left > 1) {
        const riseMin = hasArchGenes ? mix(0.62, 0.35, irreg) : 0.62;
        const riseMax = hasArchGenes ? mix(1.30, 1.65, irreg) : 1.30;
        const rise = (finalUpper - y) * (1 - 0.42 * shelf * (left > 2 ? 1 : 0)) / (left - 1) * (left === 2 ? 1 : families.range(riseMin, riseMax));
        y += rise;
        const meander = axisSpan > 0 ? (1 - 0.72 * axisSpan) * succession : succession;
        const run = Math.min(firstRun, rise) * meander * families.range(0.18, 0.46);
        x = 0.67 * x - run * Math.cos(angle);
        z = 0.67 * z - run * Math.sin(angle);
        const back = clamp((finalUpper - y) / Math.max(1e-3, finalUpper - base), 0, 1);
        const jx = x + offX * back, jz = z + offZ * back;
        const joint = at(Math.hypot(jx, jz), y, Math.atan2(jz, jx));
        parent = branch(parent, joint, isCentralAxis ? 0 : 1, j > 0, carry, isCentralAxis ? carry : carry * 0.98, "leader", false);
        radius = nodes[parent].radius;
      } else {
        const topOuter = domeTaper > 0 ? mix(0.54, 0.20, domeTaper) : 0.54;
        distribute(parent, { angle: angle + Math.PI, halfAngle: Math.PI, inner: 0.02, outer: topOuter, layer: 0 },
          Math.max(0, budget), 1, 1, carry, j > 0);
      }
    }
  }

  /**
   * A leader that runs on to the crown's top and bears many limbs on its way (`leaderLimbs`). They leave it one by one, a
   * golden angle round from the last, nearest level at the crown's foot and steeper higher up, and end at the crown's
   * outline: a cone or an oval by `crownDomeTaper`. Each is one line with side shoots along it, to the left and to the
   * right, shorter toward its end. The leader stays the thickest and ends in one tip.
   */
  function planLimbsUp(stem?: { n: number; az: number; share: number; half: number }): void {
    const own = new Random(hashSeed(seed) ^ 0x3d1f60c5 ^ (stem ? 7919 * (stem.n + 1) : 0)), lower = stem?.n ? own.range(0.02, 0.1) : 0;
    const base = mix(clear, 0.84, juvenile) + rng.range(-heightJitter, heightJitter), apexY = 0.985 - lower;
    // (One of several stems is as thick as its share of the tree makes it, and leans out from their foot in one curve.)
    const heads = dna.headLimbs ?? 0, grand = stem ? 0 : clamp((heads - GRAND_FROM) / (1 - GRAND_FROM), 0, 1);
    const part = stem ? Math.pow(stem.share, 1 / dna.pipeExponent) : 1, foot0 = lift / crownScale;
    const leans = (y: number): number => (0.26 * width + 0.02) * Math.pow((y + foot0) / (apexY + foot0), 0.8);
    let trunk = stem ? branch(0, at(leans(base), base, stem.az), 0, true, trunkWidth * part, trunkWidth * 0.92 * taper * part, "bough", false) : centralAxis(base);
    // (A crown much wider than deep still comes to a point, over a wide foot: with a cone's sides it had a flat top, as an acacia's.)
    const squat = aged ? clamp(width / (apexY - base) - 0.6, 0, 1) : 0, broad = dna.wideCrown ?? 0;
    // (A young crown is drawn in at its foot, widest a third of its way up: as wide there as anywhere, its lowest limbs were boughs clear of the tree. An old one is a round dome: an oval's top was flat, with shoots bent over all along its edge.)
    const grown01 = aged ? Math.min(1, dna.weeps!) : 0, slim = aged ? (1 - grown01) * (1 - broad) * (1 - squat) : 0;
    const widest = mix(mix(0.42, 0.14, domeTaper) * (1 - 0.6 * squat), SPIRE_WIDEST, slim), narrow = mix(mix(mix(0.6, 0.72, domeTaper), 0.9, squat), SPIRE_FOOT, slim), oval = mix(0.62, DOME_TOP, grown01);
    // (The leader is the crown's one tip.)
    const leads = (SPIRE_LEADS * slim + DOME_LEADS * grown01) * clamp((apexY - base) / 0.8, 0, 1), limbsTo = apexY - leads, top = 0.945 - lower - leads;
    const outlineAt = (y: number): number => {
      const t = clamp((y - base) / (limbsTo - base), 0, 1);
      if (t < widest) return width * mix(narrow, 1, Math.sin(0.5 * Math.PI * t / widest));
      const u = (t - widest) / (1 - widest);
      return width * mix(Math.pow(Math.max(0, 1 - u * u), oval), Math.pow(1 - u, 0.86 + 0.6 * squat + SPIRE_POINT * slim), domeTaper);
    };
    // (That of a crown wider than deep: a dome over a drawn-in foot, from where its leaves begin.)
    const from = Math.max(base, bareTo);
    const domeWide = (t: number): number => width * (t < DOME_WIDEST ? mix(0.62, 1, Math.sin(0.5 * Math.PI * t / DOME_WIDEST)) : Math.pow(Math.max(0, 1 - ((t - DOME_WIDEST) / (1 - DOME_WIDEST)) ** 2), 1.25));
    // (No leader is a ruled line: it leans a little one way and back on its way up, and its limbs with it.)
    // (Of the heavy limbs of a grown tree the lowest are great arms. Not on a short crown high up, as one has that stood in a wood: there one is a lump on its side.)
    const arms = Math.min(1, 1.6 * grand) * clamp((top - base - 0.45) / 0.25, 0, 1);
    const swayAz = own.range(0, TAU), swayTurn = own.range(-1.2, 1.2), swayBy = 0.045 * boughIrreg, waves = own.range(0.8, 1.3);
    const sway = (y: number): number => swayBy * Math.sin(TAU * waves * clamp((y - base) / (apexY - base), 0, 1));
    // (It goes on the way the stem's drift has brought it, in one curve, and is over the crown's centre at its top.)
    const fork = nodes[trunk].point, centre = at(0, base, 0), offX = dna.stemDrift ? fork[0] - centre[0] : 0, offZ = dna.stemDrift ? fork[2] - centre[2] : 0;
    const onLeader = (y: number): Point => {
      if (stem) return at(leans(y), y, stem.az + 0.5 * sway(y) / 0.045);
      const p = at(sway(y), y, swayAz + swayTurn * y), t = clamp((y - base) / (apexY - base), 0, 1);
      const back = (1 - t) * (1 - t) * (1 + 2 * t + t * Math.min(2, (apexY - base) / base));
      return [p[0] + offX * back, p[1], p[2] + offZ * back];
    };
    // (A leaf is as large on a small tree: one under ten metres has fewer limbs, and fewer side shoots on them.)
    const few = Math.sqrt(Math.min(1, crownScale / 10));
    // (A crown as wide on less of the stem has not lost limbs in keeping with that: they stand closer together.)
    const close = aged ? Math.max(1, (0.75 / (top - base)) ** clamp(0.1 + 1.2 * width, 0.25, 0.7)) : 1;
    const count = Math.max(5, Math.round(dna.leaderLimbs! * (top - base) / 0.75 * few * close * (stem ? Math.min(1, 1.35 * stem.share) : 1)));
    const limbs = Array.from({ length: count }, (_, i) => {
      // (Closer together at the crown's foot and at its top, where nothing grows below or above them to close it.)
      // (Not so at the foot of one whose habit goes with its age: many limbs from one height made a goblet on a pole.)
      const level = clamp((i + own.range(0.1, 0.9)) / count, 0, 1), y = mix(base, top, mix(level, level * level * (3 - 2 * level), aged ? 0.3 * level : 0.3));
      // (Of an old tree every third limb is a heavy one: low down it goes out wide, higher up it rises beside the leader. The others are short, and fill what is between.)
      const heavy = heads > 0 && level < 0.72 && i % 3 === 0 ? heads : 0, head = Math.floor(i / 3);
      const lean = (mix(mix(dna.lowerLimbAngleDeg, dna.branchAngleDeg, Math.min(1, level / 0.8)), mix(54, 22, Math.min(1, level / 0.6)), heavy) + own.range(-0.35, 0.35) * dna.branchAngleSpread) * Math.PI / 180;
      const slope = 1 / Math.tan(clamp(lean, 0.2, mix(1.9, SPIRE_LEAN, slim))), arm = heavy && level < ARMS_UNDER ? arms : 0;
      // (It ends where the outline is at the height it has come to by then.)
      let reach = outlineAt(y);
      // (A limb of one of several stems goes out from among them, and has the way from its own stem to that outline.)
      const out = stem ? (((i * 0.618034) % 1) * 2 - 1) * stem.half : 0, gone = stem ? leans(y) * Math.cos(out) : 0;
      if (aged) {
        // (Steep limbs under a flat top met it past the outline: found by halves, each ends on it.)
        let near = 0, far = width;
        for (let k = 0; k < 12; k++) {
          reach = 0.5 * (near + far);
          if (reach + gone < outlineAt(Math.min(apexY, y + reach * slope))) near = reach;
          else far = reach;
        }
      } else for (let k = 0; k < 5; k++) reach = 0.5 * (reach + outlineAt(Math.min(apexY, y + reach * slope)));
      // (Its limbs go up bare and then spread, each to a place of its own on that dome: the lowest to its rim. Sent out to it straight, they lay level on the stem's end, a tray.)
      let rise = slope;
      if (broad) {
        const t = clamp(mix(DOME_WIDEST - 0.12, 0.97, level) + own.range(-0.08, 0.08), 0.05, 0.98), to = Math.max(0.08, domeWide(t) - gone);
        reach = mix(reach, to, broad);
        rise = mix(slope, Math.max(0.12, from + (apexY - from) * t - y) / to, broad);
      }
      // (Its lowest limbs met that outline far out, where it is widest, and stood under the crown by themselves.)
      if (slim) reach = mix(reach, Math.min(reach, SPIRE_LOW * outlineAt(y)), slim);
      reach *= heads > 0 ? mix(1 - own.range(-0.05, 0.45) * boughIrreg, heavy ? 1 : own.range(0.5, 0.85), heads) : 1 - own.range(-0.05, 0.45) * boughIrreg;
      return { level, y, slope: rise, reach, az: (stem ? stem.az + out : startAngle + (heavy ? head : i) * GOLDEN_ANGLE) + own.range(-0.3, 0.3), weight: (reach * Math.hypot(1, rise)) ** 2 * (1 + 2.5 * heavy + ARM_WEIGHT * arm), heavy, arm };
    });
    const tidy = Math.max(grand, stem ? 0 : slim);
    if (tidy) {
      // (Its lowest limb is one of its lowest tier: by itself, far under the next, it was a bough apart from the tree.)
      limbs[0].y = Math.max(limbs[0].y, mix(limbs[0].y, Math.min(...limbs.slice(1).map((l) => l.y)) - LOWEST_APART, tidy));
      evenRound(limbs, tidy, own);
    }
    let left = limbs.reduce((sum, l) => sum + l.weight, 0) * 1.003;
    const whole = left, thick = (share: number): number => trunkWidth * 0.92 * taper * part * Math.pow(share / whole, 1 / dna.pipeExponent);
    // (How far apart a limb's side shoots leave it: the more forks a species has, the closer.)
    const apart = 0.055 / few * Math.sqrt(48 / Math.max(8, forks)), side = dna.branchAngleDeg * Math.PI / 180;
    for (const limb of limbs) {
      if (nodes.length > maxNodes - 200) break;
      if (limb.y > (nodes[trunk].point[1] - lift) / crownScale + 0.002) trunk = branch(trunk, onLeader(limb.y), 0, true, nodes[trunk].radius, Math.min(nodes[trunk].radius, thick(left)), "leader", false);
      left -= limb.weight;
      const { level, y, slope, reach, az, heavy, arm } = limb, long = reach * Math.hypot(1, slope), r0 = Math.min(0.62 * nodes[trunk].radius, thick(limb.weight));
      // (It turns up or down a little on its way.)
      const turn = own.range(-0.1, 0.1) * (1 + 2 * heavy), up = own.range(0.2, 1) * (1 - 2 * archFactor);
      const axis = at(0, y, 0), foot = nodes[trunk].point;
      const on = (u: number): Point => {
        // (An arm leaves steeply and arches out.)
        const bow = (1 + 0.3 * arm * (1 - u)) * (1 + 0.8 * broad * (1 - u));
        const p = at(reach * u, Math.min(limbsTo, y + reach * slope * u * (1 - 0.3 * (1 - arm) * up * (1 - u)) * bow), az + turn * u * u);
        return [p[0] + foot[0] - axis[0], p[1], p[2] + foot[2] - axis[2]];
      };
      const shoots = Math.max(1, Math.round(0.78 * long / apart));
      let node = trunk, hand = own.chance(0.5) ? 1 : -1;
      const thin = (u: number): number => r0 * mix(1, 0.24, Math.pow(u, 0.9));
      // (The lowest limbs of a tree whose habit goes with its age have leaves from near the stem on: they leave it no lower than they must.)
      // (And what leaves the lowest goes out level, not up: under the leaves there stood a cup of bare limbs.)
      const under = aged ? 0.55 * (1 - heads) * Math.max(0, 1 - level / 0.25) : 0, from0 = aged ? 0.13 : mix(0.3, 0.14, level);
      for (let j = 0; j < shoots; j++) {
        const u = mix(from0, 0.92, (j + own.range(0.2, 0.8)) / shoots);
        node = branch(node, on(u), 1, j > 0, j ? nodes[node].radius : r0, thin(u), "limb", false);
        hand = -hand;
        // A side shoot: the farther out, the shorter; it leans the way its limb goes, and parts in two.
        const run = Math.min(long * (0.25 + 0.42 * (1 - u)), 0.2 + 0.08 * heavy) * own.range(0.75, 1.2), off = az + turn * u + hand * side * own.range(0.85, 1.2);
        const from = nodes[node].point, rise = slope * 0.7 + own.range(-0.3, 0.45) - under, flat = run / Math.hypot(1, rise);
        const to = (s: number, more: number): Point => [from[0] + crownScale * s * flat * Math.cos(off + more), Math.min(lift + limbsTo * crownScale, from[1] + crownScale * s * flat * rise), from[2] + crownScale * s * flat * Math.sin(off + more)];
        const r1 = 0.6 * nodes[node].radius, mid = branch(node, to(0.5, 0), 2, false, r1, 0.7 * r1, "limb", false);
        branch(mid, to(1, 0.12 * hand), 2, true, 0.62 * r1, 0.25 * r1, "limb", true);
        if (run > 0.05) branch(mid, to(0.86, -0.5 * hand * own.range(0.8, 1.3)), 3, false, 0.5 * r1, 0.2 * r1, "limb", true);
      }
      branch(node, on(1), 1, true, nodes[node].radius, 0.2 * r0, "limb", true);
    }
    // (An old tree's leader ends among its top shoots, which bend over: it stood out of them as a bare hook.)
    const end = heads ? Math.max((nodes[trunk].point[1] - lift) / crownScale + 0.012, apexY - 0.07 * heads) : apexY;
    branch(trunk, onLeader(end), 0, true, nodes[trunk].radius, dna.tipRadiusMm / 1000, "leader", true);
  }

  /**
   * Turns the lesser limbs of an old tree to where there is most room round its stem, each a little: chance left one side of
   * it without limbs over a stretch, a notch over the bough below.
   */
  function evenRound(limbs: { y: number; reach: number; slope: number; az: number; heavy: number }[], by: number, own: Random): void {
    // (Where its leaves are, not where it leaves the stem.)
    const high = limbs.map((l) => l.y + 0.6 * l.reach * l.slope);
    const room = (l: number, az: number): number => limbs.reduce((sum, o, i) => {
      if (i === l) return sum;
      const round = Math.atan2(Math.sin(o.az - az), Math.cos(o.az - az)), up = (high[i] - high[l]) / 0.1;
      return sum + (1 + 0.4 * o.heavy) * Math.exp(-0.5 * up * up - 0.5 * (round / 0.7) ** 2);
    }, 0);
    limbs.forEach((l, i) => {
      if (l.heavy) return;
      const turn = own.range(-0.2, 0.2);
      let best = l.az, least = room(i, l.az);
      for (let k = 1; k < 16; k++) {
        const az = l.az + turn + TAU * k / 16, near = room(i, az);
        if (near < least) { least = near; best = az; }
      }
      l.az += by * Math.atan2(Math.sin(best - l.az), Math.cos(best - l.az));
    });
  }

  /** `planLimbsUp` for each of the stems of a tree. */
  function planLeadersUp(stems: number): void {
    if (stems < 2) planLimbsUp();
    else {
      const weights = Array.from({ length: Math.round(clamp(stems, 2, 4)) }, () => families.range(0.78, 1.24)), all = weights.reduce((a, b) => a + b, 0);
      weights.forEach((w, n) => planLimbsUp({ n, az: startAngle + TAU * n / weights.length + families.range(-0.3, 0.3), share: w / all, half: 1.25 * Math.PI / weights.length }));
    }
    // (Out in time to clothe itself: see the end of a whorled leader's plan.)
    const age = 0.86 * Math.max(8, Math.min(grown, dna.matureYears));
    let last = 0;
    for (const node of nodes) last = Math.max(last, node.year);
    if (last > age) for (const node of nodes) node.year = Math.floor(node.year * age / last);
  }

  function planMultiStems(stemN: number): void {
    const shrubMound = dna.basitony > 0.65;
    const kStems = shrubMound ? Math.round(clamp(stemN, 2, 6)) : Math.round(clamp(stemN, 2, 4));
    const axisSpan = adult * (dna.crownAxisSpan ?? 0);
    const irreg = adult * (dna.boughIrregularity ?? 0);
    const activeForks = Math.round(forks * (1 - juvenile) ** 2);
    const totalBoughs = Math.max(kStems * 2, axisSpan > 0 ? Math.min(16, Math.round(boughs + axisSpan * 6)) : boughs);
    const weights = Array.from({ length: kStems }, () => families.range(0.78, 1.24));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let usedW = 0;
    for (let s = 0; s < kStems; s++) {
      const w = weights[s];
      const share = w / totalW;
      const sectorHalf = Math.PI * share;
      const stemAz = startAngle + TAU * usedW / totalW + sectorHalf + families.range(-0.10, 0.10) * sectorHalf;
      const stemForks = Math.round(activeForks * (usedW + w) / totalW) - Math.round(activeForks * usedW / totalW);
      usedW += w;
      let stemRadius = trunkWidth * Math.pow(share, 1 / dna.pipeExponent);
      const stemBaseMin = shrubMound ? 0.025 : lowBreak ? 0.055 : 0.11;
      const stemBaseFloor = shrubMound ? 0.025 : lowBreak ? 0.055 : 0.10;
      const stemBase = shrubMound
        ? clamp(mix(Math.max(stemBaseMin, clear * 0.45), 0.25, juvenile) * families.range(0.84, 1.16), stemBaseFloor, 0.085)
        : clamp(Math.max(mix(Math.max(stemBaseMin, clear * 0.68), 0.62, juvenile) * families.range(0.86, 1.14),
          ((dna.boleFloor ?? 0) * dna.matureHeight - lift) / crownScale), stemBaseFloor, 0.65);
      const tiltR = (shrubMound ? 0.022 + 0.024 * sweep + 0.015 * irreg : 0.12 + 0.10 * sweep + 0.05 * irreg) * width * families.range(0.85, 1.18);
      const stemLean = shrubMound ? (s % 3 === 0 ? families.range(0.44, 0.68) : families.range(0.80, 1.14)) : 1;
      const upperBase = stemBase + (0.90 - stemBase) * (0.28 + 0.34 * succession);
      const stemUpper = shrubMound
        ? clamp(mix(0.46, 0.66, axisSpan > 0 ? axisSpan : 0.35 * (1 - domeTaper)), stemBase + 0.18, 0.68)
        : clamp(axisSpan > 0 ? mix(upperBase, stemBase + (0.93 - stemBase) * 0.84, axisSpan) : upperBase, stemBase + 0.12, 0.92);
      // Tree stems leave the stool side by side and part all the way up, in one curve that steepens.
      const foot = lift / crownScale;
      const spread = (y: number) => (tiltR + (0.10 + 0.08 * sweep) * width) * Math.pow((y + foot) / (stemUpper + foot), 0.8);
      let curStemAz = stemAz;
      let parent = branch(0, at(shrubMound ? tiltR : spread(stemBase), stemBase, stemAz), 0, true, stemRadius, stemRadius * 0.94, "bough", false);
      stemRadius = nodes[parent].radius;
      const tiers = sub > 0 ? Math.max(4, Math.round((totalBoughs + 4) * share)) : Math.max(2, Math.round(totalBoughs * share));
      let budget = stemForks;
      let y = stemBase;
      for (let j = 0; j < tiers; j++) {
        if (j) budget = Math.max(0, budget - 1);
        const left = tiers - j;
        const free = Math.max(0, budget - (left - 1));
        const armBudget = left === 1 ? budget : Math.max(0, Math.min(free, Math.round(free * families.range(0.62, 1.35) / (left + 0.35))));
        const fShare = (armBudget + 1) / (budget + 2);
        budget = Math.max(0, budget - armBudget);
        const sideR = stemRadius * Math.pow(fShare, 1 / dna.pipeExponent);
        const carry = stemRadius * Math.pow(Math.max(0.05, 1 - fShare), 1 / dna.pipeExponent);
        const level = j / Math.max(1, tiers - 1);
        const maxAzOff = shrubMound ? 0.56 : sub > 0 ? mix(0.88, 1.55, sub) : 0.88;
        const slotOff = (j % 2 === 0 ? -1 : 1) * (0.35 + (sub > 0 ? 0.65 : 0.42) * (j / Math.max(1, tiers))) * sectorHalf + families.range(-0.18, 0.18) * sectorHalf;
        const angle = (shrubMound ? curStemAz : stemAz) + clamp(slotOff, -maxAzOff * sectorHalf, maxAzOff * sectorHalf);
        const peakLvl = mix(0.45, 0.22, domeTaper);
        const tTop = clamp((level - peakLvl) / Math.max(0.05, 1 - peakLvl), 0, 1);
        const domeScale = shrubMound
          ? Math.pow(Math.sin(Math.PI * clamp(0.16 + 0.72 * level, 0.08, 0.92)), 0.55)
          : domeTaper > 0 ? mix(1, Math.max(0.24, 1 - 0.72 * Math.pow(tTop, 1.45)), domeTaper) : 1;
        const elevFloor = shrubMound ? 0.035 : 0.10;
        const sector: CrownSector = {
          angle,
          halfAngle: shrubMound ? Math.min(sectorHalf * 0.50, 0.30 * Math.PI) : Math.min(sectorHalf * 0.62, 0.42 * Math.PI),
          inner: shrubMound ? clamp(0.06 + 0.08 * (1 - level), 0.05, 0.22) : clamp(0.18 + 0.18 * (1 - level), 0.12, 0.45),
          outer: clamp(families.range(0.88, 1.04) * domeScale, 0.28, 1.12),
          layer: 1 - level * 0.8,
          shelf: shrubMound ? mix(0.88, 0.35, level) : 0.08 * lobing + 0.55 * retention * (1 - level),
          elevation: shrubMound
            ? clamp(y + families.range(0.01, 0.11) - 0.10 * archFactor * (1 - level), elevFloor, 0.76)
            : Math.max(elevFloor, y + families.range(0.04, 0.18) - archFactor * (1 - level) * 0.12),
        };
        distribute(parent, sector, armBudget, 1, j < tiers - 1 ? 1 : 2, sideR, false);
        if (left > 1) {
          const rise = ((stemUpper - y) / (left - 1)) * (left === 2 ? 1 : families.range(0.65, 1.32));
          y += rise;
          const prog = clamp((y - stemBase) / Math.max(0.08, stemUpper - stemBase), 0, 1);
          const crookAmt = 0.35 + 0.65 * (dna.woodCrook ?? 0);
          // A tree stem drifts round by its rise. A new bearing at every joint would throw a wide stem from side to side.
          curStemAz += shrubMound ? families.range(-0.22, 0.22) * crookAmt : families.range(-0.12, 0.12) * rise / (stemUpper - stemBase);
          const rStep = shrubMound
            ? Math.max(0.02 * width, tiltR + Math.pow(prog, 0.72) * (0.28 + 0.30 * sweep + 0.12 * archFactor) * stemLean * width + families.range(-0.045, 0.045) * crookAmt * width)
            : spread(y);
          parent = branch(parent, at(rStep, y, curStemAz), 0, true, carry, carry * 0.94, "leader", false);
          stemRadius = nodes[parent].radius;
        } else {
          const topSector: CrownSector = shrubMound
            ? { angle: curStemAz, halfAngle: sectorHalf * 0.85, inner: 0.06, outer: Math.min(0.48, domeTaper > 0 ? 0.36 : 0.48), layer: 0.25, shelf: 0.52, elevation: Math.min(0.76, stemUpper + 0.06) }
            : { angle: stemAz, halfAngle: sectorHalf * 0.85, inner: 0.14, outer: Math.min(0.68, domeTaper > 0 ? 0.38 : 0.62), layer: 0 };
          distribute(parent, topSector, Math.max(0, budget), 1, 1, carry, j > 0);
        }
      }
    }
  }

  // A shrub has no trunk to bear boughs. Its stems fan out from one foot, and each divides in two again and again,
  // both arms going on: so its shoots end all over a dome, evenly, and its wood is thin wherever it is seen. Drawn the
  // other way round, from the shoots: they are laid over the dome first, each goes to the stem that points nearest to
  // it, and a stem's shoots are parted in two groups wherever it forks, down to one.
  function planStool(stems: number): void {
    const r = new Random(hashSeed(seed) ^ 0x51f0c3a9);
    const count = Math.max(stems, Math.round(dna.stoolShoots!));
    const rough = clamp(dna.woodCrook ?? 0, 0, 1);
    // (Its leaves reach on past its shoots' ends, on a low bush by a third of its width.)
    const spread = width * (1 - 0.32 * Math.min(1, Math.pow(1.7 / Math.max(0.5, crownScale), 1.5)));
    // The dome: widest a third of the way up from its lowest shoots, which leave the foot at `lowerLimbAngleDeg`.
    const low = clamp(spread / Math.tan(clamp(dna.lowerLimbAngleDeg, 25, 89) * Math.PI / 180), 0.03, 0.6);
    // Above that a half ellipse, or, on a crown that is a dome through and through (the last of `crownDomeTaper`),
    // widest lower and drawn in to the top.
    const drawnIn = clamp(((dna.crownDomeTaper ?? 0) - DRAWN_IN_FROM) / (1 - DRAWN_IN_FROM), 0, 1);
    const middle = low + mix(0.34, 0.16, drawnIn) * (1 - low), top = 0.97;
    const cosLow = (low - middle) / (top - middle);
    const wideAt = (c: number): number => {
      const round = Math.max(0, 1 - c * c);
      return spread * (c > 0 && drawnIn > 0 ? Math.pow(round, 0.5 + 0.9 * drawnIn) : Math.sqrt(round));
    };
    const bearing = r.range(0, TAU);
    const aims = Array.from({ length: stems }, (_, s): Point => {
      const y = mix(low, top, 1 - (s + 0.5) / stems), c = (y - middle) / (top - middle);
      const reach = wideAt(c);
      const az = bearing + s * GOLDEN_ANGLE + r.range(-0.3, 0.3);
      const l = Math.hypot(reach, y);
      return [reach * Math.cos(az) / l, y / l, reach * Math.sin(az) / l];
    });
    // Some stems outgrow the others: the dome's outline is theirs, not a drawn one.
    const uneven = clamp(dna.boughIrregularity ?? 0, 0, 1);
    const vigour = aims.map(() => r.range(0.93 - 0.4 * uneven, 1.07));
    // And each carries its leaves in a few rounded heads, with shade between them: the further between, the deeper in.
    const heads = Array.from({ length: 2 * stems }, (_, i): Point => {
      const y = mix(0.98, 0.04, (i + r.range(0.2, 0.8)) / (2 * stems)), az = bearing + i * GOLDEN_ANGLE + r.range(-0.4, 0.4), h = Math.sqrt(1 - y * y);
      return [h * Math.cos(az), y, h * Math.sin(az)];
    });
    const between = (way: Point): number => {
      const near = heads.reduce((most, h) => Math.max(most, way[0] * h[0] + way[1] * h[1] + way[2] * h[2]), -1);
      return Math.min(1, (1 - near) * stems / 2.2);
    };
    const groups: Point[][] = aims.map(() => []);
    const spin = r.range(0, TAU);
    for (let i = 0; i < count; i++) {
      const c = clamp(1 - (1 - cosLow) * (i + r.range(0.1, 0.9)) / count, cosLow, 1);
      const az = spin + i * GOLDEN_ANGLE + r.range(-0.35, 0.35);
      const out = wideAt(c), y = middle + c * (top - middle);
      const l = Math.hypot(out, y), way: Point = [out * Math.cos(az) / l, y / l, out * Math.sin(az) / l];
      let best = -2, own = 0;
      for (let s = 0; s < stems; s++) {
        const dot = way[0] * aims[s][0] + way[1] * aims[s][1] + way[2] * aims[s][2];
        if (dot > best) [best, own] = [dot, s];
      }
      // One in four ends inside, where the leaves behind the outer ones hang.
      const reach = vigour[own] * (1 - 0.95 * uneven * between(way)) * (i % 4 === 3 ? r.range(0.6, 0.84) : r.range(0.9, 1.04));
      groups[own].push([way[0] * l * reach * crownScale, lift + Math.min(1, y * reach) * crownScale, way[2] * l * reach * crownScale]);
    }
    const thick = (n: number) => trunkWidth * Math.pow(n / count, 1 / dna.pipeExponent);
    const grow = (parent: number, shoots: Point[], order: number, continuation: boolean, depth: number): void => {
      const from = nodes[parent].point, n = shoots.length, radius = thick(n);
      if (n === 1) {
        branch(parent, shoots[0], Math.max(1, order), continuation, radius, radius * 0.4, "bough", true);
        return;
      }
      const middleOf = [0, 1, 2].map((k) => shoots.reduce((sum, p) => sum + p[k], 0) / n) as Point;
      // The way there is shared out over the forks still to come, the first piece a little the longest.
      const share = clamp(1.2 / (Math.log2(n) + 1.7), 0.2, 0.52) * r.range(0.8, 1.2);
      const run = distance(from, middleOf) * share;
      // Bent a little on the way: more on crooked wood, and an arching kind climbs before it leans out.
      const side = r.range(0, TAU), bend = run * (0.05 + 0.16 * rough) * r.range(0.3, 1);
      const fork: Point = [
        mix(from[0], middleOf[0], share) + bend * Math.cos(side),
        Math.max(lift + 0.02 * crownScale, mix(from[1], middleOf[1], share) + run * 0.32 * archFactor * (1 - share)),
        mix(from[2], middleOf[2], share) + bend * Math.sin(side),
      ];
      // Or it sets out low and turns up on its way, as a stem does that has lain over and looked for the light.
      if (dna.boughSwoop) {
        const dx = middleOf[0] - from[0], dz = middleOf[2] - from[2], flat = Math.hypot(dx, dz) || 1, far = Math.hypot(flat, middleOf[1] - from[1]) || 1;
        const sag = run * 0.5 * dna.boughSwoop * (1 - share) / (1 + depth), rise = (middleOf[1] - from[1]) / far;
        fork[0] += sag * rise * dx / flat;
        fork[1] = Math.max(lift + 0.02 * crownScale, fork[1] - sag * flat / far);
        fork[2] += sag * rise * dz / flat;
      }
      const node = branch(parent, fork, order, continuation, radius, radius * 0.95, order === 0 ? "leader" : "bough", false);
      // Parted across the way its shoots are spread the widest, as seen from the fork.
      const ways = shoots.map((p) => {
        const d = [p[0] - fork[0], p[1] - fork[1], p[2] - fork[2]], l = Math.hypot(d[0], d[1], d[2]) || 1;
        return d.map((v) => v / l);
      });
      const mean = [0, 1, 2].map((k) => ways.reduce((sum, w) => sum + w[k], 0) / n);
      let axis = [r.range(-1, 1), r.range(-0.6, 0.6), r.range(-1, 1)];
      for (let turn = 0; turn < 12; turn++) {
        const next = [0, 0, 0];
        for (const w of ways) {
          const e = [w[0] - mean[0], w[1] - mean[1], w[2] - mean[2]], along = e[0] * axis[0] + e[1] * axis[1] + e[2] * axis[2];
          for (let k = 0; k < 3; k++) next[k] += along * e[k];
        }
        const l = Math.hypot(next[0], next[1], next[2]);
        if (l < 1e-12) break;
        axis = next.map((v) => v / l);
      }
      const row = shoots.map((p, i) => ({ p, at: ways[i][0] * axis[0] + ways[i][1] * axis[1] + ways[i][2] * axis[2] })).sort((a, b) => a.at - b.at);
      const cut = clamp(Math.round(n * r.range(0.34, 0.66)), 1, n - 1);
      const [major, minor] = cut * 2 >= n ? [row.slice(0, cut), row.slice(cut)] : [row.slice(cut), row.slice(0, cut)];
      grow(node, major.map((s) => s.p), depth >= 2 ? Math.max(1, order) : order, true, depth + 1);
      grow(node, minor.map((s) => s.p), Math.min(4, order + 1), false, depth + 1);
    };
    for (const shoots of groups) if (shoots.length) grow(0, shoots, 0, false, 0);
    // Every shoot is out in time to clothe itself.
    const years = 0.72 * Math.max(8, grown);
    let last = 0;
    for (const node of nodes) last = Math.max(last, node.year);
    if (last > years) for (const node of nodes) node.year = Math.round(node.year * years / last);
  }

  // A Leyland cypress is a hedge's tree: its leader keeps every bough it ever made. They stand one by one up the whole
  // stem, a turn of a spiral apart, the lowest nearly level and the higher ones steeper, their ends turned up; and each
  // is feathered with side boughs along its outer half, where its light is, forked in two or three. A fifth to a third
  // of the stem is seen between them (with one shoot to a side bough, more than half).
  function planDenseColumn(): void {
    const clearBase = clamp(Math.max((clearHeight - lift) / crownScale, clearStem), 0.012, 0.6);
    // (Its last metre is the leader alone: this year's shoot, bare of boughs yet.)
    const top = 1 - clamp(0.9 / crownScale, 0.04, 0.12), apexY = 0.992, tipR = dna.tipRadiusMm / 1000;
    // Broadest a fifth of the way up and a cone to its tip above. Under that it is planned narrower: its lowest boughs
    // are its oldest, and have the most years to grow out by themselves.
    const envelopeAt = (y: number): number => {
      const t = clamp((y - clearBase) / (1 - clearBase), 0, 1);
      return width * (t < 0.2 ? mix(0.66, 1, Math.sin(Math.PI * 0.5 * t / 0.2)) : Math.pow(Math.max(0, 1 - (t - 0.2) / 0.82), 0.7));
    };
    const count = Math.round(clamp(170 * Math.pow(crownScale / 20, 0.4) * (top - clearBase), 40, 200));
    let trunk = branch(0, stemAt(clearBase, clearBase), 0, true, trunkWidth, trunkWidth * (1 - 0.1 * clearBase) * taper, "bough", false);
    for (let i = 0; i < count && nodes.length < maxNodes - 60; i++) {
      const level = (i + 0.5) / count;
      // (Its youngest boughs stand closest: a year's shoot at the top is shorter than one it made in its prime.)
      const y = clearBase + (top - clearBase) * Math.pow(level, 0.9);
      const carry = Math.max(tipR * 1.8, trunkWidth * Math.pow(1 - y, 0.86) * taper);
      if (i) trunk = branch(trunk, at(0, y, 0), 0, true, nodes[trunk].radius, Math.min(nodes[trunk].radius, carry), "leader", false);
      const az = startAngle + i * GOLDEN_ANGLE + families.range(-0.28, 0.28);
      const steep = (mix(4, 64, Math.pow(level, 0.8)) + families.range(-7, 7)) * Math.PI / 180;
      let reach = envelopeAt(y);
      for (let k = 0; k < 4; k++) reach = 0.5 * (reach + envelopeAt(Math.min(1, y + reach * Math.tan(steep))));
      reach *= families.range(0.98, 1.3);
      const rise = Math.min(reach * Math.tan(steep), 0.985 - y);
      const long = reach * crownScale;
      const base = clamp(Math.hypot(reach, rise) * crownScale * 0.0115 * (0.65 + 0.75 * clamp(dna.limbGirth ?? 0.22, 0, 1)), tipR * 1.4, nodes[trunk].radius * 0.5);
      const path = (u: number, side = 0, out = 0): Point => {
        const turn = az + side, u1 = Math.min(1.05, u);
        const x = reach * u1 * Math.cos(az) + out * Math.cos(turn), z = reach * u1 * Math.sin(az) + out * Math.sin(turn);
        return at(Math.hypot(x, z), Math.max(0.012, y + rise * (0.45 * u1 + 0.55 * u1 * u1) + out * (0.12 + 0.5 * Math.sin(steep))), Math.atan2(z, x));
      };
      // (A pair of side boughs every forty centimetres on a grown tree, closer on a young one: a spray is as long on both.)
      const pieces = Math.round(clamp(long / Math.max(0.2, 0.0205 * crownScale), 2, 9));
      let node = trunk;
      for (let s = 1; s <= pieces; s++) {
        const u = s / pieces, r1 = mix(base, tipR, Math.pow(u, 0.85));
        node = branch(node, path(u), 1, s > 1, s > 1 ? nodes[node].radius : base, r1, "bough", s === pieces);
        if (s === pieces || (u < 0.2 && level > 0.12)) continue;
        for (const side of [-1, 1]) {
          const out = reach * mix(0.56, 0.22, u) * families.range(0.75, 1.1);
          if (out * crownScale < 0.12) continue;
          const turn = side * families.range(0.75, 1.1), end = Math.min(1, u + 0.14), wide = Math.max(tipR, r1 * 0.66);
          if (out * crownScale < 0.2) {
            branch(node, path(end, turn, out), 2, false, wide, tipR, "bough", true);
            continue;
          }
          const half = mix(u, end, 0.5), fork = branch(node, path(half, turn, 0.5 * out), 2, false, wide, tipR, "bough", false);
          branch(fork, path(end, turn, out), 2, true, nodes[fork].radius, tipR, "bough", true);
          for (const way of out * crownScale > 0.6 ? [-1, 1] : [side]) branch(fork, path(Math.min(1, half + (way === side ? 0.02 : 0.2)), turn + 0.35 * way, 0.8 * out), 3, false, tipR, tipR, "bough", true);
        }
      }
    }
    singleShootTip = true;
    branch(trunk, at(0, apexY, 0), 0, true, nodes[trunk].radius, tipR, "leader", true);
    singleShootTip = false;
    // (Out in time to clothe itself: see the end of a whorled leader's plan.)
    const age = 0.9 * Math.max(8, grown);
    let last = 0;
    for (const node of nodes) last = Math.max(last, node.year);
    if (last > age) for (const node of nodes) node.year = Math.floor(node.year * age / last);
  }

  function planExcurrentOrColumn(): void {
    const isFastigiate = app >= 0.35;
    const isWhorled = !isFastigiate && (dna.phyllotaxis === "whorled" || (dna.whorlTiering ?? 0) > 0.20);
    const wTier = clamp(dna.whorlTiering ?? 0, 0, 1);
    const isPinePlate = !isFastigiate && wTier > 0.70 && dna.apicalDominance < 0.89;
    const swoopAmt = clamp(dna.boughSwoop ?? 0, 0, 1);
    const lGirth = clamp(dna.limbGirth ?? 0.22, 0, 1);
    const irreg = adult * (dna.boughIrregularity ?? 0);
    const clearBase = clamp(Math.max((clearHeight - lift) / crownScale, (dna.clearStemFraction ?? 0) > 0 ? clearStem : dna.crownBreakFrac), 0.03, clamp((clearHeight - lift) / crownScale, 0.58, 0.80));
    const tierTop = isFastigiate ? 0.94 : isPinePlate ? 0.93 : 0.92;
    const drawnWhorls = Math.round(mix(9, 15, env) * (1 - 0.18 * wTier));
    const whorlClose = clamp(dna.whorlClose ?? 0, 0, 1);
    const numTiers = isFastigiate
        ? Math.round(mix(13, 21, app))
        : isPinePlate
          ? Math.round(mix(5, 7, env * (1 - 0.30 * clamp((wTier - 0.70) / 0.30, 0, 1))))
          : isWhorled
            ? whorlClose > 0
              ? Math.max(drawnWhorls, Math.min(
                  Math.ceil((tierTop - clearBase) * whorlClose / (WHORL_GAP_OF_WIDTH * width)) + 1,
                  Math.floor((tierTop - clearBase) * crownScale / Math.max(0.05, dna.internodeLen)) + 1,
                ))
              : drawnWhorls
            : Math.round(mix(12, 20, env));
    const goldenAngle = 2.399963229728653;
    const conePower = isPinePlate ? 0.40 : mix(0.54, 0.86, clamp((dna.apicalDominance - 0.58) / 0.38, 0, 1));
    const envelopeAt = (yNorm: number): number => {
      const t = clamp((yNorm - clearBase) / Math.max(0.05, 0.98 - clearBase), 0, 1);
      if (isFastigiate) {
        return width * Math.pow(Math.sin(Math.PI * (0.14 + 0.84 * t)), 0.42) * (1 - 0.60 * Math.pow(t, 2.45));
      }
      if (isPinePlate) {
        return width * Math.pow(Math.max(0.16, 1 - t * mix(0.76, 0.48, dna.roofFlattening ?? 0)), 0.46) * (0.90 + 0.16 * Math.sin(Math.PI * clamp(0.10 + 0.84 * t, 0, 1)));
      }
      const cone = Math.pow(Math.max(0.06, 1 - t * 0.92), conePower) * (0.95 + 0.07 * (1 - t));
      const domeMod = domeTaper > 0 ? mix(1, Math.sin(Math.PI * (0.22 + 0.74 * t)) ** 0.55, domeTaper * 0.45) : 1;
      return width * cone * domeMod;
    };

    // Grow straight/gently-gnarled central trunk through clearBase to first tier
    let trunk = branch(0, stemAt(clearBase, clearBase), 0, true, trunkWidth, trunkWidth * (1 - 0.14 * clearBase) * taper, "bough", false);
    const perBase = isWhorled ? clamp(Math.round(dna.budsPerNode || 4), 3, 5) : isFastigiate ? 2 : 1;
    const scatter = isWhorled && !isPinePlate ? clamp(dna.limbScatter ?? 0, 0, 1) : 0;
    const small = isWhorled && !isPinePlate ? clamp(dna.limbsBetween ?? 0, 0, 1) : 0, single = scatter > 0 || small > 0;
    // (Single limbs turn round the stem by the golden angle, the smaller ones between them by a turn of their own.)
    let turned = 0, turnedBetween = 0;
    const nod = isWhorled && !isPinePlate ? clamp(dna.leaderNod ?? 0, 0, 1) : 0, limbsNod = nod * (1 - swoopAmt) * NOD_OF_LIMBS;
    const footYear = nodes[trunk].year, yearAt = (y: number): number => Math.round(footYear + 0.91 * (y - clearBase) * Math.max(8, dna.matureYears));
    /** One piece of stem more, to `point`. `up`: how far along the stem that is, as a height, for the year it grew in. */
    const stemOn = (point: Point, radius: number, up: number): void => {
      nodes.push({ parent: trunk, point, radius: Math.min(nodes[trunk].radius, radius), order: 0, continuation: true, year: Math.max(nodes[trunk].year, yearAt(up)), buds: 0, sideShoot: false });
      trunk = nodes.length - 1;
    };
    const apexY = 0.992, tipR = dna.tipRadiusMm / 1000, shoot = Math.max(0.05, dna.internodeLen) / crownScale;

    const jitterAmt = isFastigiate ? 0.012 : isPinePlate ? 0.026 : (numTiers > drawnWhorls ? 0.022 * (drawnWhorls - 1) / (numTiers - 1) : 0.022) * (1 - scatter);
    const whorlAt = (j: number): number => clamp(mix(clearBase, tierTop, j / Math.max(1, numTiers - 1)) + (j > 0 && j < numTiers - 1 ? families.range(-jitterAmt, jitterAmt) : 0), clearBase, tierTop);
    // (Limbs between two whorls are spread over the way there is: the height of the next whorl is known before them.)
    let ahead = small > 0 ? whorlAt(0) : 0;
    for (let j = 0; j < numTiers && nodes.length < maxNodes - 24; j++) {
      const whorlLevel = j / Math.max(1, numTiers - 1);
      const yClamped = small > 0 ? ahead : whorlAt(j);
      if (small > 0 && j < numTiers - 1) ahead = whorlAt(j + 1);
      const carryR = trunkWidth * Math.pow(Math.max(0.05, 1 - yClamped), 0.82) * taper;
      if (j > 0 && !single) {
        const wander = !isFastigiate && (dna.gnarl > 0.22 || isPinePlate) ? (dna.gnarl + (isPinePlate ? 0.25 : 0)) * 0.015 * Math.sin(j * 1.9) : 0;
        const trunkPt = at(wander, yClamped, startAngle + j * 1.7);
        trunk = branch(trunk, trunkPt, 0, true, nodes[trunk].radius, Math.max(dna.tipRadiusMm / 1000 * 1.8, carryR), "leader", false);
      }

      const tierR = envelopeAt(yClamped);
      const perTier = isPinePlate
        ? clamp(Math.round(perBase * families.range(0.55, 0.95) - (whorlLevel > 0.82 ? 1 : 0)), 2, 4)
        : isWhorled
          ? (whorlLevel > 0.84 ? Math.max(2, perBase - 1) : perBase)
          : perBase;
      const tierAz0 = startAngle + j * goldenAngle;
      const foot = yClamped, even = (tierTop - clearBase) / Math.max(1, numTiers - 1);
      const gap = j === numTiers - 1 ? Math.min(shoot, 0.4 * (apexY - tierTop)) : small > 0 ? ahead - foot : even;
      const limbs: { up: number; size: number; between: boolean }[] = [];
      if (single) {
        const between = Math.round(Math.max(scatter, (2 * small * gap) / even) * perTier);
        for (let k = 0; k < perTier; k++) limbs.push({ up: scatter * k / perTier, size: 1, between: false });
        for (let k = 0; k < between; k++) limbs.push({ up: (k + 0.5) / between, size: families.range(...BETWEEN_LIMB), between: true });
        limbs.sort((a, b) => a.up - b.up);
      }

      const most = single ? limbs.length : perTier;
      for (let k = 0; k < most && nodes.length < maxNodes - 16; k++) {
        const limb = limbs[k];
        let az = tierAz0 + (k * TAU) / perTier + families.range(-0.22, 0.22) * (1 / Math.max(1, perTier));
        const wedgeHalf = Math.min(0.62, (Math.PI / Math.max(2, perTier)) * 0.86);
        let yClamped = foot, envR = tierR, level = whorlLevel;
        if (limb) {
          const loose = limb.between && small > 0 ? 1 : scatter;
          az = startAngle + (limb.between ? 0.5 + turnedBetween++ : turned++) * goldenAngle + families.range(-0.3, 0.3) * loose;
          // The stem goes on to where this limb leaves it.
          const stemY = (nodes[trunk].point[1] - lift) / crownScale;
          yClamped = Math.max(stemY, foot + clamp(limb.up + families.range(-0.3, 0.3) * loose / most, 0, 1) * gap);
          if (yClamped > stemY + 0.001) stemOn(at(0, yClamped, 0), Math.max(tipR * 1.8, trunkWidth * Math.pow(Math.max(0.05, 1 - yClamped), 0.82) * taper), yClamped);
          level = clamp((yClamped - clearBase) / (tierTop - clearBase), 0, 1);
          const many = Math.min(1, 2 * small), lowest = mix(LOWEST_LIMB, LOWEST_WHORL, many);
          envR = envelopeAt(yClamped) * limb.size * mix(1, mix(lowest, 1, clamp(level / LOW_LIMBS, 0, 1)), Math.max(scatter, many));
        }

        if (isFastigiate) {
          const rise = clamp(0.12 + 0.14 * (1 - level), 0.07, 0.23) * families.range(0.84, 1.16);
          const yTip = Math.min(0.975, yClamped + rise);
          const reachR = envelopeAt(yTip) * families.range(0.76, 0.96);
          const boughR = clamp(trunkWidth * mix(0.22, 0.09, level) * (0.68 + 0.52 * lGirth), 0.0045, carryR * 0.44);
          let cur = trunk;
          const segs = 3;
          for (let s = 1; s <= segs; s++) {
            const u = s / segs;
            const ru = reachR * Math.pow(Math.sin(u * Math.PI * 0.5), 0.62);
            const yu = mix(yClamped, yTip, u);
            const pt = at(ru, yu, az + 0.06 * Math.sin(u * Math.PI) * (k % 2 === 0 ? 1 : -1));
            const rSeg0 = mix(boughR, boughR * 0.24, (s - 1) / segs);
            const rSeg1 = mix(boughR, boughR * 0.24, u);
            cur = branch(cur, pt, 1, s > 1, rSeg0, rSeg1, "bough", s === segs);

            const allowSub = (s < segs || level > 0.45) && level < 0.96;
            if (sub > 0 && allowSub && nodes.length < maxNodes - 12) {
              const subSign = s === 1 ? 1 : -1;
              const subAz = az + subSign * families.range(0.32, 0.58) * wedgeHalf;
              const subY = Math.min(0.985, yu + rise * families.range(0.42, 0.72));
              const subR = Math.min(envelopeAt(subY) * 0.96, ru + reachR * (level > 0.5 ? 0.34 : 0.26) * sub);
              const subBaseR = Math.max(0.0035, rSeg1 * 0.64);
              const midSub = branch(cur, at(mix(ru, subR, 0.55), mix(yu, subY, 0.55), subAz), 2, false, subBaseR, subBaseR * 0.66, "bough", false);
              branch(midSub, at(subR, subY, subAz + subSign * 0.12), 3, true, subBaseR * 0.62, subBaseR * 0.24, "bough", true);
            }
          }
        } else {
          // Conifer / excurrent bough: 76-106% envelope reach with J-curve swoop + horizontal order 2->3 plumes
          const reachR = envR * families.range(0.76, 1.06) * (1 - (isPinePlate ? 0.28 : 0.16) * irreg * families.next());
          const baseSlope = isPinePlate ? mix(-0.04 * swoopAmt, 0.12, level) : mix(-0.16 * swoopAmt - 0.05, 0.20, level);
          const pitchSlope = baseSlope + families.range(-0.075, 0.075);
          const tipY = clamp(yClamped + reachR * pitchSlope - swoopAmt * 0.04 * (1 - level), 0.025, 0.96);
          const boughR = !isPinePlate
            ? clamp(reachR * crownScale * 0.012 * (0.65 + 0.75 * lGirth), 0.0055, carryR * 0.54)
            : clamp(trunkWidth * mix(0.24, 0.09, level) * (0.65 + 0.75 * lGirth), 0.0055, carryR * 0.54);
          const segs = reachR * crownScale > 1.2 ? 4 : 3;
          let cur = trunk;
          for (let s = 1; s <= segs; s++) {
            const u = s / segs;
            const prevU = (s - 1) / segs;
            const jDip = -swoopAmt * 0.18 * reachR * Math.sin(Math.PI * u) + swoopAmt * 0.11 * reachR * Math.max(0, u - 0.45) - (limbsNod ? limbsNod * reachR * u * u * u : 0);
            const yu = clamp(mix(yClamped, tipY, u) + jDip, 0.02, 0.96);
            const ru = reachR * u;
            const azJit = az + families.range(-0.04, 0.04) * dna.gnarl * Math.sin(u * Math.PI);
            const pt = at(ru, yu, azJit);
            const rSeg0 = mix(boughR, boughR * 0.22, prevU);
            const rSeg1 = mix(boughR, boughR * 0.22, u);
            cur = branch(cur, pt, 1, s > 1, rSeg0, rSeg1, "bough", s === segs);

            // Plagiotropic horizontal order 2 -> 3 lateral needle-fan plumes inside the whorl shelf
            if (sub > 0 && s < segs && level < 0.96 && reachR * crownScale > 0.18 && nodes.length < maxNodes - 16) {
              const upperPlumeBoost = level > 0.45 ? mix(0.32, 0.58, sub) : mix(0.30, 0.50, sub);
              const lateralRoom = reachR * (1 - u * 0.48) * upperPlumeBoost;
              const maxShelfSpan = Math.max(0.03, ru * Math.sin(wedgeHalf) * 0.92);
              const latSpan = Math.min(lateralRoom, maxShelfSpan * 1.42) * families.range(0.84, 1.08);
              if (latSpan * crownScale > 0.10) {
                for (const sideSign of [-1, 1]) {
                  if (nodes.length >= maxNodes - 12) break;
                  const latAz = az + sideSign * Math.min(wedgeHalf * 0.92, families.range(0.72, 1.05));
                  const outR = Math.hypot(ru * Math.cos(az) + latSpan * Math.cos(latAz), ru * Math.sin(az) + latSpan * Math.sin(latAz));
                  const clampedScale = outR > envR * 1.04 ? (envR * 1.02) / Math.max(1e-5, outR) : 1;
                  const lx = ru * Math.cos(az) + latSpan * Math.cos(latAz) * clampedScale;
                  const lz = ru * Math.sin(az) + latSpan * Math.sin(latAz) * clampedScale;
                  const ly = clamp(yu + latSpan * (isPinePlate ? mix(-0.02, 0.03, level) : mix(-0.04, 0.12, level)), 0.02, 0.96);
                  const r2Base = Math.max(0.004, rSeg1 * 0.62);
                  const midPt: Point = [
                    crownScale * (mix(ru * Math.cos(az), lx, 0.52) + leanX * mix(yu, ly, 0.52)) + leanX * lift,
                    lift + crownScale * mix(yu, ly, 0.52),
                    crownScale * (mix(ru * Math.sin(az), lz, 0.52) + leanZ * mix(yu, ly, 0.52)) + leanZ * lift,
                  ];
                  const endPt: Point = [
                    crownScale * (lx + leanX * ly) + leanX * lift,
                    lift + crownScale * ly,
                    crownScale * (lz + leanZ * ly) + leanZ * lift,
                  ];
                  const n2 = branch(cur, midPt, 2, false, r2Base, r2Base * 0.66, "bough", false);
                  branch(n2, endPt, 2, true, r2Base * 0.64, r2Base * 0.28, "bough", true);

                  if (sub > 0.35 && latSpan * crownScale > 0.38 && nodes.length < maxNodes - 8) {
                    const subAngle = latAz + sideSign * families.range(0.55, 0.85);
                    const subLen = latSpan * 0.48;
                    const subPt: Point = [
                      midPt[0] + crownScale * subLen * Math.cos(subAngle),
                      clamp(midPt[1] + crownScale * subLen * 0.04, lift + 0.02 * crownScale, lift + 0.96 * crownScale),
                      midPt[2] + crownScale * subLen * Math.sin(subAngle),
                    ];
                    branch(n2, subPt, 3, false, r2Base * 0.56, r2Base * 0.22, "bough", true);
                  }
                }
              }
            }
          }
        }
      }
    }
    if (isWhorled && !isPinePlate && hasSpireTop(dna)) {
      // The leader's last years, drawn year by year: see LEADER_TOP_RISE.
      const arch = nod > 0 ? noddingEnd(nod, Math.min(NOD_OF_HEIGHT, NOD_MOST / crownScale)) : undefined;
      const span = apexY - tierTop + (arch ? arch.long - arch.rise : 0), topReach = envelopeAt(tierTop), topR = nodes[trunk].radius;
      const years = Math.max(0, Math.round(span / shoot) - 1);
      const perTop = Math.max(3, perBase - 1);
      // (Where the leader is, so far along it from the last drawn whorl's height: a nodding one's end is out to one side.)
      const nodAz = startAngle + 2.1, leaderAt = (s: number): readonly [number, number] => {
        const [out, up] = arch ? arch.at(s - (span - arch.long)) : [0, 0];
        return arch && s > span - arch.long ? [out, apexY - arch.rise + up] : [0, tierTop + s];
      };
      const byLeader = (s: number, reach: number, rise: number, az: number): Point => {
        const [out, y] = leaderAt(s), x = out * Math.cos(nodAz) + reach * Math.cos(az), z = out * Math.sin(nodAz) + reach * Math.sin(az);
        return at(Math.hypot(x, z), Math.min(apexY, y + rise), Math.atan2(z, x));
      };
      let along = Math.max(0, (nodes[trunk].point[1] - lift) / crownScale - tierTop);
      const leaderTo = (s: number, radius: number): void => {
        const from = along, fromR = nodes[trunk].radius, pieces = Math.max(1, Math.ceil((s - from) * crownScale / NOD_PIECE));
        if (s < from + 0.02 / crownScale) return;
        for (let i = 1; i <= pieces; i++) stemOn(byLeader(along = mix(from, s, i / pieces), 0, 0, 0), mix(fromR, radius, i / pieces), tierTop + along);
      };
      for (let k = years; k >= 1 && nodes.length < maxNodes - 12; k--) {
        const y = apexY - span * k / (years + 1), u = 1 - k / (years + 1);
        const stemR = Math.max(tipR * 1.6, mix(topR, tipR, u));
        if (!scatter && !arch) trunk = branch(trunk, at(0, y, 0), 0, true, nodes[trunk].radius, stemR, "leader", false);
        const az0 = startAngle + (numTiers + years - k) * goldenAngle;
        for (let q = 0; q < perTop && nodes.length < maxNodes - 8; q++) {
          let az = az0 + (q * TAU) / perTop + families.range(-0.2, 0.2) / perTop;
          const v = u + scatter * q / perTop / (years + 1);
          if (scatter || arch) leaderTo(span * v, Math.max(tipR * 1.6, mix(topR, tipR, arch ? 1 - (1 - v) ** 2 : v)));
          if (scatter) az = startAngle + turned++ * goldenAngle + families.range(-0.3, 0.3) * scatter;
          const reach = topReach * (1 - v) * families.range(0.86, 1.06);
          const slope = mix(0.2, LEADER_TOP_RISE, v) + families.range(-0.06, 0.06);
          const r0 = Math.max(tipR * 1.3, Math.min(stemR * 0.5, reach * crownScale * 0.012 * (0.65 + 0.75 * lGirth)));
          const point = (t: number, rise: number): Point => scatter || arch ? byLeader(along, reach * t, rise, az) : at(reach * t, Math.min(apexY, y + rise), az);
          const mid = branch(trunk, point(0.5, reach * 0.5 * slope), 1, false, r0, mix(r0, tipR, 0.5), "bough", false);
          branch(mid, point(1, reach * slope * 1.1), 1, true, mix(r0, tipR, 0.5), tipR, "bough", true);
        }
      }
      singleShootTip = true;
      if (arch) leaderTo(span, tipR);
      else branch(trunk, at(0, apexY, 0), 0, true, nodes[trunk].radius, tipR, "leader", true);
      singleShootTip = false;
    } else {
      // Single unbroken central spire apex at 0.992
      branch(trunk, at(0, apexY, 0), 0, true, Math.max(tipR * 1.4, nodes[trunk].radius), tipR, "leader", true);
    }
  }

  if (stool) {
    planStool(stemCount);
  } else if (stemCount >= 2 && !(aged && limbsUp)) {
    planMultiStems(stemCount);
  } else if (denseColumn) {
    planDenseColumn();
  } else if (env >= 0.35 || app >= 0.35) {
    planExcurrentOrColumn();
  } else if ((dna.limbFan ?? 0) > 0 && boughs > 1) {
    planFan();
  } else if (limbsUp) {
    planLeadersUp(stemCount);
  } else if (leaderRise > 0 && succession > 0) {
    planSuccessors();
  } else if (leaderRise > 0) {
    planLeaders();
  } else {
    const offset = rng.int(boughs);
    let trunk = 0;
    for (let i = 0; i < boughs; i++) {
      const f = i / Math.max(1, boughs - 1);
      const trunkTaper = trunkWidth * mix(1, 0.65, f) * taper;
      const y = clear + f * span + rng.range(-heightJitter, heightJitter);
      trunk = branch(trunk, at(0, y, 0), 0, true, nodes[trunk].radius, trunkTaper, "bough", false);
      const sectorIndex = Math.floor(i / 2) + (i % 2 === 0 ? 0 : Math.ceil(boughs / 2));
      const angle = startAngle + (sectorIndex + rng.range(-0.20, 0.20)) * TAU / boughs;
      const sector = { angle, halfAngle: halfSector, inner: 0.23 + rng.range(-0.10, 0.06), outer: rng.range(0.92, 1.05), layer: 1 - 0.6 * f };
      const budget = Math.floor(forks / boughs) + Number((i + offset) % boughs < forks % boughs);
      const rootRadius = boughWidth * mix(1.12, 0.84, f) * rng.range(0.86, 1.14);
      if (budget === 0) {
        branch(trunk, crownTip(sector), 1, false, rootRadius, rootRadius * 0.27, "primary", true);
        continue;
      }
      const rise = firstRun * rng.range(0.32, 0.61) * (1 - 0.32 * dna.lateralPlagiotropism) * (1 - 0.42 * sweep);
      const forkReach = Math.sqrt(firstRun * firstRun - rise * rise) * rng.range(0.88, 1.12);
      const fork = branch(trunk, at(forkReach, y + rise, angle), 1, false, rootRadius, rootRadius * 0.92, "primary", false);
      split(fork, sector, budget - 1, 0, 1, nodes[fork].radius);
    }
  }

  const response = clamp(dna.scaffoldLoadResponse ?? 0, 0, 1);
  if (flow > 0) flowAxes(nodes, flow * 0.2 * crownScale);
  if (response > 0) supportArms(nodes, dna, seed, response, crownScale, irregular, flow);

  // Plan subordinate axes only after the boughs are fixed. A separate pass keeps
  // every original fork and its random choices independent of side branching.
  const density = clamp(dna.scaffoldSideBranching ?? 0, 0, 1);
  // Preserve the juvenile whorls until release. A young axis can recruit
  // along its length before the whole cross section has matured.
  const recruitment = Math.sqrt(adult);
  const secondary = recruitment * (dna.secondaryBranching ?? 0);
  // Reserve space for annual growth in both solitary and grove arenas.
  // Check between complete laterals so a cap never cuts a fork in half.
  // The available crown area expands with the square of stature until
  // leader release completes. Only optional shoots spend this allowance.
  const fraction = release && leaderRise ? Math.min(1, dna.matureHeight / (1.5 * release)) : 1;
  const budget = secondary ? Math.floor(maxNodes * 5 / 6 * fraction ** 2) : Math.min(8000, maxNodes);
  if (density > 0) {
    const count = nodes.length;
    const children = new Uint8Array(count);
    for (let i = 1; i < count; i++) children[nodes[i].parent]++;
    const freeRun = new Float64Array(count);
    const spacing = Math.max(2.5 * internode, crownScale * (0.17 - 0.10 * density)) * (1 - 0.23 * secondary);
    const shoots = new Random(hashSeed(seed) ^ 0x75683ba2);
    // Sample existing runs as well as tips. A distant opening can sit
    // behind another branch, especially near the centre of the crown.
    const occupied = secondary ? nodes.filter(n => n.order && n.radius >= 0.003 * crownScale).map(n => n.point) : [];
    const tipCell = Math.max(0.05, crownScale * 0.21);
    const invTipCell = 1 / tipCell;
    const tipGrid = new Map<number, Point[]>();
    const tipKey = (gx: number, gy: number, gz: number) =>
      (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663) ^ Math.imul(gz, 83492791)) | 0;
    const addTip = (pt: Point) => {
      const k = tipKey(Math.floor(pt[0] * invTipCell), Math.floor(pt[1] * invTipCell), Math.floor(pt[2] * invTipCell));
      const list = tipGrid.get(k);
      if (list) list.push(pt);
      else tipGrid.set(k, [pt]);
    };
    for (let i = 0; i < count; i++) if (children[i] === 0) addTip(nodes[i].point);
    for (let i = 1; i < count; i++) {
      if (nodes.length >= budget) break;
      const node = nodes[i];
      if (secondary && nodes.length >= budget) break;
      if (!node.order) continue;
      // Carry part of the free run through a structural fork. The fork
      // itself stays clear so a new lateral never creates a whorl.
      if (children[i] !== 1) {
        if (secondary && children[i]) freeRun[i] = secondary * (freeRun[node.parent] + distance(node.point, nodes[node.parent].point));
        continue;
      }
      const p = node.point, base = nodes[node.parent].point;
      const length = distance(p, base);
      freeRun[i] = freeRun[node.parent] + length;
      const radial = Math.hypot(p[0] - leanX * p[1], p[2] - leanZ * p[1]) / crownScale;
      if (radial < 0.16 - 0.045 * secondary || p[1] < lift + bareTo * crownScale || p[1] > lift + crownScale * (0.63 + 0.06 * secondary) ||
          p[1] - base[1] > (0.76 + 0.12 * secondary) * length ||
          freeRun[i] < spacing * rng.range(0.76, 1.18) || !rng.chance(density)) continue;

      // Sample openings on both sides of the bough. Distant tips and earlier
      // recruits compete for the same space in the crown.
      const heading = Math.atan2(p[2] - base[2], p[0] - base[0]);
      let best = 0.04 * crownScale, target: Point | undefined;
      const radius = Math.min(node.radius * (0.26 + 0.23 * secondary), crownScale * (0.0024 + 0.0041 * secondary));
      const carried = carriedLength(radius);
      for (let k = 0; k < 6 + Math.round(4 * secondary); k++) {
        const angle = heading + (k % 2 ? 1 : -1) * rng.range(0.50, 1.42);
        const reach = crownScale * rng.range(0.14, 0.26 + 0.09 * secondary) * (0.6 + 0.5 * dna.lateralPlagiotropism);
        // A retained shelf can spread into nearby light without sending
        // all its laterals straight through the gap to the upper crown.
        const low = clamp((lift + 0.59 * crownScale - p[1]) / (0.15 * crownScale), 0, 1);
        const climb = crownScale * rng.range(0.24, 0.41) * (1 - 0.67 * low * retention * (1 - 0.82 * secondary));
        // Thin wood goes the same way, only as far as it holds itself up.
        const share = secondary ? Math.min(1, carried / Math.hypot(reach, climb)) : 1;
        const x = p[0] + Math.cos(angle) * reach * share, z = p[2] + Math.sin(angle) * reach * share;
        const reachY = p[1] + climb * share;
        const r = Math.hypot(x - leanX * reachY, z - leanZ * reachY) / (crownScale * width);
        // Invert the radial extension used by crownTip to stay within the same roof.
        const radialTarget = 2 * r / (1 + Math.sqrt(1 + 0.8 * sweep * r));
        if (radialTarget > (dna.limbFan ? 0.85 : 1)) continue;
        const y = Math.min(lift + crownScale * (crownHeight(radialTarget) - rng.range(0.04, 0.12)), reachY);
        if (y < p[1] + 0.08 * crownScale * share) continue;
        const candidate: Point = [x, y, z];
        const gx = Math.floor(x * invTipCell), gy = Math.floor(y * invTipCell), gz = Math.floor(z * invTipCell);
        let clearance = crownScale * 0.21;
        for (let ux = -1; ux <= 1; ux++) for (let uy = -1; uy <= 1; uy++) for (let uz = -1; uz <= 1; uz++) {
          const list = tipGrid.get(tipKey(gx + ux, gy + uy, gz + uz));
          if (list) for (const tip of list) clearance = within(clearance, tip, candidate);
        }
        if (secondary && clearance > best) {
          const mid: Point = [mix(p[0], x, 0.58), mix(p[1], y, 0.50), mix(p[2], z, 0.58)];
          let room = clearance;
          for (const point of occupied) {
            room = within(room, mid, point, 1.6);
            if (room < 0.02 * crownScale) break;
          }
          clearance = mix(clearance, room, secondary);
        }
        if (clearance > best) { best = clearance; target = candidate; }
      }
      if (!target) continue;
      addTip(target);
      freeRun[i] = 0;
      const order = Math.min(6, node.order + 1);
      if (distance(p, target) < (0.20 - 0.06 * secondary) * crownScale || !rng.chance(0.45 + 0.45 * density + 0.12 * secondary)) {
        branch(i, target, order, false, radius, radius * 0.25, "lateral", true);
        continue;
      }
      // The longer laterals divide into a pair of tapered sprays. Carry the
      // main axis toward its opening and turn the smaller one across the gap.
      const t = rng.range(0.36, 0.61);
      const forkPoint: Point = [mix(p[0], target[0], t), mix(p[1], target[1], t * 0.83), mix(p[2], target[2], t)];
      // A lateral keeps some of the parent's heading as it emerges. Its
      // first fork then turns toward the chosen gap instead of running
      // straight up the full distance from the parent to the target.
      if (secondary) {
        const forward = distance(p, target) * secondary * shoots.range(0.07, 0.20);
        forkPoint[0] += forward * Math.cos(heading);
        forkPoint[2] += forward * Math.sin(heading);
      }
      const fork = branch(i, forkPoint, order, false, radius, radius * 0.83, "lateral", false);
      const direction = Math.atan2(target[2] - p[2], target[0] - p[0]);
      const turn = direction + (rng.chance(0.5) ? 1 : -1) * rng.range(0.85, 1.65);
      const span = distance(forkPoint, target) * rng.range(0.38, 0.68);
      const other = inRim(forkPoint, [forkPoint[0] + span * Math.cos(turn), mix(forkPoint[1], target[1], rng.range(0.54, 0.95)),
        forkPoint[2] + span * Math.sin(turn)]);
      if (secondary) occupied.push(forkPoint, target, other);
      const remaining = distance(forkPoint, target);
      if (secondary && remaining > 4 * internode && shoots.chance(secondary) && nodes.length < 0.75 * budget) {
        // Give longer shoots a second unequal division. Its smaller
        // daughter goes across the gap, opposite the first lateral.
        const u = shoots.range(0.30, 0.60);
        const mid = forkPoint.map((v, k) => mix(v, target[k], u)) as Point;
        const offset = remaining * shoots.range(0.08, 0.21) * dna.gnarl;
        mid[0] += Math.cos(turn) * offset;
        mid[2] += Math.sin(turn) * offset;
        const joint = branch(fork, mid, order, true, radius * 0.7, radius * 0.59, "lateral", false);
        const run = remaining * shoots.range(0.28, 0.53);
        const end = inRim(mid, [mid[0] - Math.cos(turn) * run, mix(mid[1], target[1], shoots.range(0.42, 0.92)),
          mid[2] - Math.sin(turn) * run]);
        branch(joint, target, order, true, radius * 0.51, radius * 0.16, "lateral", true);
        branch(joint, end, Math.min(6, order + 1), false, radius * 0.34, radius * 0.10, "lateral", true);
        addTip(end);
      } else {
        branch(fork, target, order, true, radius * 0.7, radius * 0.21, "lateral", true);
      }
      branch(fork, other, Math.min(6, order + 1), false, radius * 0.7 * splitRatio, radius * 0.16, "lateral", true);
      addTip(other);
    }
  }

  // Divide the outermost runs after the main fork allocation. These
  // subordinate axes are installed through the normal annual growth queue,
  // so obstructions, pipe taper and light still apply to each daughter.
  const fan = clamp(dna.terminalFan ?? 0, 0, 1);
  if (fan > 0) {
    const shoots = new Random(hashSeed(seed) ^ 0x6d7548ab);
    const n = nodes.length, hasChild = new Uint8Array(n);
    for (let i = 1; i < n; i++) hasChild[nodes[i].parent] = 1;
    const siteFor = secondary && density ? lateralSites(nodes, crownScale, seed, secondary, dna) : undefined;
    // Bound the optional pass so it cannot crowd the primary wood out
    // of the simulation arena, even with many closely spaced laterals.
    for (let i = 1; i < n && nodes.length < budget; i++) {
      if (hasChild[i] || !nodes[i].order || !shoots.chance(fan)) continue;
      const tip = nodes[i], p = tip.point, a = nodes[tip.parent].point;
      const bearing = Math.atan2(p[2] - a[2], p[0] - a[0]);
      let span = crownScale * shoots.range(0.046, 0.094) * (1 - 0.50 * juvenile) * Math.min(1, dna.spreadFit ?? 1) * (dna.limbFan ? 0.6 : 1);
      // (A young crown comes to a point: what leaves its leader near the top has no room to spread.)
      if (aged) span *= clamp((lift + 0.985 * crownScale - p[1]) / (0.3 * crownScale), mix(0.3, 1, Math.min(1, dna.weeps!)), 1);
      if (secondary && tip.sideShoot) {
        // The fan is part of the side branch it ends, and gets what is left up to 1.5 times the carried length, or a stub.
        let collar = i, length = 0;
        for (;; collar = nodes[collar].parent) {
          length += distance(nodes[collar].point, nodes[nodes[collar].parent].point);
          if (!nodes[nodes[collar].parent].sideShoot) break;
        }
        span *= clamp((1.5 * carriedLength(nodes[collar].radius) - length) / (2 * span), 0.15, 1);
      }
      // The last piece of a supporting axis now carries a group of
      // daughters. Preserve the taper through their shared junction.
      tip.radius = Math.min(nodes[tip.parent].radius, Math.max(tip.radius, 0.0022 * crownScale * (1 - 0.5 * juvenile)));
      const count = 2 + Number(shoots.chance(fan));
      for (let k = 0; k < count; k++) {
        const bearingAtTip = bearing + (k - (count - 1) / 2) * shoots.range(0.83, 1.72);
        const run = span * shoots.range(0.67, 1.24);
        const fanRise = archFactor > 0 ? mix(shoots.range(0.45, 1.1), shoots.range(-1.35, -0.40), Math.pow(archFactor, 0.85)) : shoots.range(0.45, 1.1);
        const rise = run * fanRise;
        const found = siteFor?.(i, Math.sign(k - Math.floor(count / 2)), run, rise), site = found && dna.limbFan && goneOut(nodes[found.parent].point) < 0.3 ? undefined : found;
        const parent = site?.parent ?? i, az = site?.angle ?? bearingAtTip;
        const r = site ? Math.min(nodes[parent].radius * 0.58, 0.0042 * crownScale)
          : tip.radius / Math.pow(count, 1 / dna.pipeExponent);
        const order = Math.min(6, nodes[parent].order + 1);
        const midY = archFactor > 0 ? Math.max(lift + Math.max(0.08, bareTo) * crownScale, p[1] + rise) : p[1] + rise;
        const mid = site?.point ?? inRim(p, [p[0] + run * Math.cos(az), midY, p[2] + run * Math.sin(az)]);
        // A dormant bud flushes in the same year as its original fan.
        const fork = branch(parent, mid, order, false, r, r * 0.82, "lateral", false, tip.year);
        for (const sign of [-1, 1]) {
          const turn = az + sign * shoots.range(0.39, 1.26);
          const reach = run * shoots.range(0.38, 0.73);
          const tipPitch = archFactor > 0 ? mix(shoots.range(0.58, 1.4), shoots.range(-1.55, -0.45), Math.pow(archFactor, 0.85)) : shoots.range(0.58, 1.4);
          const endY = archFactor > 0 ? Math.max(lift + Math.max(0.08, bareTo) * crownScale, mid[1] + reach * tipPitch) : mid[1] + reach * tipPitch;
          const end = inRim(mid, [mid[0] + reach * Math.cos(turn), endY, mid[2] + reach * Math.sin(turn)]);
          const share = site ? 0.60 - sign * 0.13 * asymmetry : 0.60;
          branch(fork, end, Math.min(6, order + 1), sign < 0, r * share, site ? r * share * 0.48 : r * 0.27, "lateral", true);
        }
      }
    }
  }

  // A short young lateral can already feed several terminal fans. Reserve
  // room for their pipes in its supporting wood before annual growth.
  // Stop at the central stem so temporary shoots cannot enlarge the trunk.
  if (stagger && fan) {
    const load = new Float64Array(nodes.length);
    const tip = Math.min(dna.tipRadiusMm / 1000, crownScale * 0.0015);
    const power = dna.pipeExponent;
    for (let i = nodes.length - 1; i > 0; i--) {
      const n = nodes[i];
      if (!n.order) continue;
      if (!load[i]) load[i] = tip ** power;
      load[n.parent] += load[i];
      const supported = Math.min(nodes[n.parent].radius, load[i] ** (1 / power));
      n.radius += stagger * fan * Math.max(0, supported - n.radius);
    }
  }

  // (A leader's whorls and limbs that leave below the level have their own ways down: the first are short, and the
  // others are stood up and hung by `rimHang`.)
  if ((dna.spreadFit ?? 1) < FALLS_KEPT_FROM && (dna.crownEnvelope ?? 0) < 0.35 && !(dna.rimFloor! > 0)) {
    easeFalls(nodes, dna.spreadFit! / FALLS_KEPT_FROM);
    // (A fan of limbs is planned to its own dome. Drawn in at its foot, where they part, they rose as one stem.)
    if (!dna.limbFan) ovalCrown(nodes, clamp((FALLS_KEPT_FROM - dna.spreadFit!) / 0.15, 0, 1), leanX, leanZ);
  }
  if (dna.rimHang) hangRim(nodes, clamp(dna.rimHang, RIM_HANG_LEAST, RIM_HANG_MOST), leanX, leanZ, Math.max(0.04, dna.rimFloor ?? 0) * dna.matureHeight);
  nameLimbs(nodes, stemCount > 1);
  if (answers) answerLight(nodes, answers);
  if (dna.growthMemory && adult) for (const n of nodes) n.guide = [...n.point];
  bendAxes(nodes, dna, seed, crownScale, adult);
  const axisTaper = adult * (dna.axisTaper ?? 0);
  if (axisTaper) taperAxes(nodes, crownScale, axisTaper);

  // The tree installs its planned wood in the order it is drawn, each piece in its year, and its years end: `life`, fewer
  // than its genes' own where it is asked for smaller than its kind grows. Whatever was planned for later it never got: a
  // half-grown spruce was cut off with its stem as thick as an arm, and a half-grown birch lacked half of its limbs. Such
  // a plan is run that much faster, the whole of it, so that its top has the years to clothe itself that any other has.
  const age = Math.max(8, Math.min(life, dna.matureYears)), latest = nodes.reduce((y, n) => (n.sideShoot ? y : Math.max(y, n.year)), 0);
  // (The limbs set the pace and their side shoots keep to it, so that a tree given more of these has its limbs in the
  // same years; a shoot that would still come too late comes in the last one.)
  const last = Math.floor(age), pace = latest > age ? age / latest : 1;
  for (let i = 1; i < nodes.length; i++) if (pace < 1 || nodes[i].year > last) nodes[i].year = Math.min(last, Math.floor(nodes[i].year * pace));

  // Stable sort preserves parent-before-child when multiple internodes mature in the same year.
  const sequence = nodes.map((_, index) => index).sort((a, b) => nodes[a].year - nodes[b].year || a - b);
  const remap = new Int32Array(nodes.length);
  for (let i = 0; i < sequence.length; i++) remap[sequence[i]] = i;
  const plan = sequence.map((i) => ({ ...nodes[i], parent: nodes[i].parent < 0 ? -1 : remap[nodes[i].parent] }));
  const competition = secondary * (dna.growthMemory ?? 0) * (dna.shootGapResponse ?? 0);
  // (On a trunk that parts into limbs a side shoot stays where it was planned: moved out along a limb whole, it stood a third past the rim.)
  if (!dna.limbFan) recruitLaterals(plan, crownScale, lift, competition, (dna.lowerBoughRetention ?? 0) * (dna.supportTaper ?? 0));
  return plan;
}
