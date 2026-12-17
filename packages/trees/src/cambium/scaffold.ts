import { recruitLaterals } from "./recruitment.ts";
import type { CambiumDna } from "./dna.ts";
import { Random, hashSeed } from "../random.ts";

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
}

interface CrownSector {
  angle: number;
  halfAngle: number;
  inner: number;
  outer: number;
  layer?: number;
  elevation?: number;
  shelf?: number;
}

const TAU = 2 * Math.PI;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Use the horizontal distance to supported tips as a proxy for bending
 * load. Work on the planned wood before growing laterals, leaving junctions,
 * tip positions and the random stream used to divide the crown intact. */
function supportArms(nodes: ScaffoldNode[], dna: CambiumDna, seed: number, response: number, crownScale: number, irregular: number): void {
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
      const sag = span * load * (1 - 0.7 * dna.woodStiffness) * rng.range(0.08, 0.29);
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

/** Bend the planned axes before annual growth. Integrate changes in direction
 * over arc length, so adding an internode does not add another random kink.
 * Short shoots follow the displacement of their attachment even when they
 * are too thin to develop new bends of their own. */
function bendAxes(nodes: ScaffoldNode[], dna: CambiumDna, seed: number, scale: number, maturity: number): void {
  const broad = dna.branchBend ?? 0, fine = dna.fineBend ?? 0;
  if ((!broad && !fine) || !maturity) return;
  const inheritance = dna.bendInheritance ?? 0;
  const response = dna.junctionResponse ?? 0;
  const secondary = maturity * (dna.secondaryBranching ?? 0);
  const turns = new Random(hashSeed(seed) ^ 0x5f174ddd);
  const rivals = new Int32Array(nodes.length).fill(-1);
  const rng = new Random(hashSeed(seed) ^ 0x43e7271f);
  const next = new Int32Array(nodes.length).fill(-1);
  const load = new Float64Array(nodes.length);
  // Trace the thickest continuation, favouring the original axis on ties.
  // Use the number of supported tips as a proxy for load.
  for (let i = nodes.length - 1; i > 0; i--) {
    const n = nodes[i], p = n.parent, prev = next[p];
    if (!load[i]) load[i] = 1;
    load[p] += load[i];
    if (prev < 0 || n.radius > nodes[prev].radius || (n.radius === nodes[prev].radius && n.continuation)) next[p] = i;
  }

  // The strongest competing daughter pulls the continuation off axis.
  if (response) {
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
      offset[first] = [0, 0, 0];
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
    const gain = maturity * (primary ? 0.48 : 1) * rng.range(0.78, 1.18);
    let remaining = 0;
    const heading: Point = [0, 0, 0];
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
      const follow = share * Math.exp(-(mid - start));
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
      const prior = offset[p], shift: Point = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const slope = span > 0 ? (offset[root][k] - offset[parent][k]) / span : 0;
        const desired = mix(a[k] * u + b[k] * v, force * heading[k], response);
        shift[k] = mix(desired, slope, follow) - prior[k] * (3.5 - response * 1.8) / period;
      }
      // Carry part of the incoming tangent through each junction. The
      // stronger axis keeps more of it. Projecting below lets the daughter
      // turn toward its own sector without doubling back at the collar.
      const previous = nodes[p].parent;
      if (response && previous >= 0 && !node.sideShoot && (i === first || rivals[p] >= 0)) {
        const incoming = from.map((x, k) => x + prior[k] - nodes[previous].point[k] - offset[previous][k]);
        const keep = maturity * response * (next[p] === i ? 0.61 : 0.39) / Math.max(1e-6, Math.hypot(...incoming));
        for (let k = 0; k < 3; k++) shift[k] += keep * incoming[k];
      }
      // Limit turns in the normal plane. Never reverse an edge or let a
      // small inherited wobble displace a distant junction without bound.
      const along = (dx * shift[0] + dy * shift[1] + dz * shift[2]) / Math.max(1e-12, length * length);
      shift[0] -= along * dx;
      shift[1] -= along * dy;
      shift[2] -= along * dz;
      const arc = length / Math.max(1, Math.hypot(...shift) / 0.68);
      offset[i] = [prior[0] + arc * shift[0], prior[1] + arc * shift[1], prior[2] + arc * shift[2]];
      offset[i][1] = Math.max(offset[i][1], -node.point[1] * 0.5);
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
  return clamp(0.27 + 0.34 * dna.roofFlattening + 0.24 * (1 - dna.apicalDominance) +
    0.065 * dna.lateralExtension / Math.max(0.4, dna.hydraulicResistance), 0.30, 0.92);
}

/** Allocate the woody forks before the fine shoots can compete for space. */
export function planScaffold(dna: CambiumDna, seed: number, clearHeight: number, leanX: number, leanZ: number, maxNodes = 9600): ScaffoldNode[] {
  const rng = new Random(hashSeed(seed) ^ 0x43ad9fae);
  // Plan in crown-local units. Beyond the encoded scale, additional
  // height extends the clear stem while the crown keeps its proportions.
  const limit = dna.scaffoldCrownLimit ?? 0;
  const crownScale = limit > 0 ? Math.min(dna.matureHeight, limit) : dna.matureHeight;
  const lift = dna.matureHeight - crownScale;
  const forks = Math.round(clamp(dna.scaffoldPlanForks ?? 0, 0, 84));
  const boughs = Math.round(clamp(dna.scaffoldPlanBoughs || 2 + dna.budsPerNode, 2, 10));
  const clear = clamp(Math.max((clearHeight - lift) / crownScale, dna.clearStemFraction || dna.crownBreakFrac,
    dna.leaderReleaseHeight && dna.scaffoldLeaderRise ? dna.crownBreakFrac : 0), 0.10, 0.64);
  const span = Math.min(0.19 - 0.08 * dna.roofFlattening, 0.77 - clear);
  const leaderRise = clamp(dna.scaffoldLeaderRise ?? 0, 0, 1);
  const release = dna.leaderReleaseHeight ?? 0;
  const progress = release > 0 && leaderRise > 0 ? clamp(dna.matureHeight / release - 0.5, 0, 1) : 1;
  const juvenile = 1 - progress * progress * (3 - 2 * progress);
  const adult = leaderMaturity(dna);
  const succession = adult * (dna.leaderSuccession ?? 0);
  const asymmetry = adult * (dna.forkAsymmetry ?? 0);
  const irregular = adult * (dna.junctionResponse ?? 0);
  const sweep = clamp(dna.scaffoldSweep ?? 0, 0, 1);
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
  const internode = Math.max(dna.internodeLen, 0.027 * crownScale);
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
  const crownHeight = (radial: number) =>
    0.96 - (1 - juvenile * 0.90) * shelf * Math.pow(radial, 1.65) - 0.76 * width * (0.20 * sweep * radial * radial) * radial;
  const layerDepth = (dna.crownLayerDepth ?? 0) * (1 - juvenile);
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
  const crownTip = (sector: CrownSector): Point => {
    const radial = mix(sector.inner, sector.outer, rng.range(0.30, 0.73));
    // Longer outer runs spend some of the shoot's extension on breadth instead of height.
    const extension = 0.20 * sweep * radial * radial;
    // Lower arms retain their own band of light. Their outer shoots
    // extend sideways while the inner daughters continue toward the roof.
    const layer = layerDepth * (sector.layer ?? 0.5) * clamp((radial - 0.35) / 0.45, 0, 1);
    let y = crownHeight(radial) + rng.range(-0.041, 0.028) - layer * 0.245;
    if (sector.elevation !== undefined) {
      // The outermost shoots share a shelf while the inner ones rise
      // through it. Leave a little relief across each group of tips.
      const height = sector.elevation + 0.12 * (0.78 - radial) + families.range(-0.038, 0.038);
      y = mix(y, height, sector.shelf ?? 0);
    }
    return at(width * (radial + extension + 0.058 * layer), y, sector.angle + rng.range(-0.31, 0.31) * sector.halfAngle);
  };

  function branch(parent: number, end: Point, order: number, continuation: boolean, fromRadius: number, toRadius: number,
    kind: "leader" | "primary" | "bough" | "lateral", terminal: boolean, parentYear = nodes[parent].year): number {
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
    const budFloor = lift + crownScale * (0.54 + 0.05 * dna.undersideLift) - 0.14 * sweep * Math.hypot(end[0], end[2]);
    const emergence = kind === "leader" ? -0.22 : early ? 0.46 + 0.2 * dna.lateralPlagiotropism : 0.24;
    const clearStem = parent === 0 && order === 0 && stemBend > 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const bend = Math.sin(Math.PI * t);
      const along = order === 0 ? t : t + emergence * t * (1 - t);
      const up = order === 0 ? t : t - emergence * t * (1 - t);
      const y = start[1] + dy * up;
      const budCount = terminal && i === steps ? 3 : order > 0 && y > budFloor && i % 2 === 1 ? 1 : 0;
      // A daughter starts as a structural axis, with room to taper into the fine shoots.
      const collarRadius = order === 0 || sideShoot ? 0 : 0.0058 * dna.matureHeight *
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

  function distribute(parent: number, sector: CrownSector, budget: number, depth: number, order: number, radius: number, continuation: boolean): void {
    const tip = crownTip(sector);
    if (layerDepth > 0) {
      // The lower shelf is only available to arms that can reach it
      // without reversing the rise of their supporting axis.
      const from = nodes[parent].point;
      const reach = Math.hypot(tip[0] - from[0], tip[2] - from[2]);
      const rise = Math.max(0, from[1] + 0.06 * reach - tip[1]);
      tip[1] += Math.min(1, 4 * layerDepth) * rise;
    }
    if (budget === 0) {
      branch(parent, tip, order, continuation, radius, radius * 0.31, "bough", true);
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
    distribute(parent, outward, more, depth + 1, order, major, true);
    distribute(parent, side, budget - more, depth + 1, Math.min(6, order + 1), major * ratio, false);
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
        const length = (0.215 + 0.16 * dna.lateralExtension) * (1 - t ** 1.65 * (0.73 - 0.40 * expansion)) * Math.sqrt(juvenile);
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

  // A common crotch divides the stem into co-dominant leaders. Each leader
  // sheds outer sectors at successive forks and keeps the inner crown.
  function planLeaders(): void {
    const base = mix(clear, 0.84, juvenile) + rng.range(-heightJitter, heightJitter);
    const trunk = centralAxis(base);
    const activeForks = Math.round(forks * (1 - juvenile) ** 2);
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

  // Release a lateral, then carry the remaining terminals up the
  // strongest daughter. The first stem division is outside the branch
  // budget, just as for the shared leader fork. Each later one costs one.
  function planSuccessors(): void {
    const base = mix(clear, 0.84, juvenile) + rng.range(-heightJitter, heightJitter);
    let parent = centralAxis(base);
    let budget = Math.round(forks * (1 - juvenile) ** 2);
    const count = Math.min(boughs, budget + 1);
    const step = TAU / count;
    const upper = base + (0.93 - base) * (0.16 + 0.39 * succession) * (0.65 + 0.35 * leaderRise);
    let y = base, radius = nodes[parent].radius;
    let x = 0, z = 0;
    for (let j = 0; j < count; j++) {
      if (j) budget--;
      // Reserve a fork for every later attachment. Every arm gets a
      // terminal even if there are no further divisions to assign.
      const left = count - j;
      const free = budget - (left - 1);
      const armBudget = Math.round(free * families.range(0.75, 1.23) / (left + 0.45));
      const share = (armBudget + 1) / (budget + 2);
      budget -= armBudget;
      const sideRadius = radius * Math.pow(share, 1 / dna.pipeExponent);
      const carry = radius * Math.pow(1 - share, 1 / dna.pipeExponent);
      const slot = Math.floor(j / 2) + (j % 2) * Math.ceil(count / 2);
      const angle = startAngle + step * (slot + families.range(-0.14, 0.14));
      const level = j / Math.max(1, count - 1);
      // Low retained limbs have more open space to their sides. Fork
      // across that space first and let the inner tips rise later.
      const shelf = retention * (1 - level) ** 0.88;
      const sector: CrownSector = {
        angle, halfAngle: step * (families.range(0.47, 0.64) + 0.37 * shelf),
        inner: 0.16 + 0.32 * shelf, outer: families.range(0.94, 1.02) - 0.10 * level + 0.065 * shelf,
        layer: 1 - level * 0.8, shelf: 0.09 * lobing + 0.78 * shelf,
        elevation: y + families.range(0.12, 0.23) - 0.105 * shelf,
      };
      distribute(parent, sector, armBudget, 1, j ? 2 : 1, sideRadius, false);
      if (left > 1) {
        const rise = (upper - y) * (1 - 0.42 * shelf * (left > 2 ? 1 : 0)) / (left - 1) * (left === 2 ? 1 : families.range(0.62, 1.30));
        y += rise;
        const run = Math.min(firstRun, rise) * succession * families.range(0.18, 0.46);
        x = 0.67 * x - run * Math.cos(angle);
        z = 0.67 * z - run * Math.sin(angle);
        const joint = at(Math.hypot(x, z), y, Math.atan2(z, x));
        parent = branch(parent, joint, 1, j > 0, carry, carry * 0.98, "leader", false);
        radius = nodes[parent].radius;
      } else {
        distribute(parent, { angle: angle + Math.PI, halfAngle: Math.PI, inner: 0.02, outer: 0.54, layer: 0 },
          budget, 1, 1, carry, j > 0);
      }
    }
  }

  if (leaderRise > 0 && succession > 0) {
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
  if (response > 0) supportArms(nodes, dna, seed, response, crownScale, irregular);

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
    const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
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
      if (radial < 0.16 - 0.045 * secondary || p[1] > lift + crownScale * (0.63 + 0.06 * secondary) ||
          p[1] - base[1] > (0.76 + 0.12 * secondary) * length ||
          freeRun[i] < spacing * rng.range(0.76, 1.18) || !rng.chance(density)) continue;

      // Sample openings on both sides of the bough. Distant tips and earlier
      // recruits compete for the same space in the crown.
      const heading = Math.atan2(p[2] - base[2], p[0] - base[0]);
      let best = 0.04 * crownScale, target: Point | undefined;
      for (let k = 0; k < 6 + Math.round(4 * secondary); k++) {
        const angle = heading + (k % 2 ? 1 : -1) * rng.range(0.50, 1.42);
        const reach = crownScale * rng.range(0.14, 0.26 + 0.09 * secondary) * (0.6 + 0.5 * dna.lateralPlagiotropism);
        const x = p[0] + Math.cos(angle) * reach, z = p[2] + Math.sin(angle) * reach;
        // A retained shelf can spread into nearby light without sending
        // all its laterals straight through the gap to the upper crown.
        const low = clamp((lift + 0.59 * crownScale - p[1]) / (0.15 * crownScale), 0, 1);
        const reachY = p[1] + crownScale * rng.range(0.24, 0.41) * (1 - 0.67 * low * retention * (1 - 0.82 * secondary));
        const r = Math.hypot(x - leanX * reachY, z - leanZ * reachY) / (crownScale * width);
        // Invert the radial extension used by crownTip to stay within the same roof.
        const radialTarget = 2 * r / (1 + Math.sqrt(1 + 0.8 * sweep * r));
        if (radialTarget > 1) continue;
        const y = Math.min(lift + crownScale * (crownHeight(radialTarget) - rng.range(0.04, 0.12)), reachY);
        if (y < p[1] + 0.08 * crownScale) continue;
        const candidate: Point = [x, y, z];
        const gx = Math.floor(x * invTipCell), gy = Math.floor(y * invTipCell), gz = Math.floor(z * invTipCell);
        let clearance = crownScale * 0.21;
        for (let ux = -1; ux <= 1; ux++) for (let uy = -1; uy <= 1; uy++) for (let uz = -1; uz <= 1; uz++) {
          const list = tipGrid.get(tipKey(gx + ux, gy + uy, gz + uz));
          if (list) for (const tip of list) clearance = Math.min(clearance, distance(tip, candidate));
        }
        if (secondary && clearance > best) {
          const mid: Point = [mix(p[0], x, 0.58), mix(p[1], y, 0.50), mix(p[2], z, 0.58)];
          let room = clearance;
          for (const point of occupied) {
            room = Math.min(room, 1.6 * distance(mid, point));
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
      const radius = Math.min(node.radius * (0.26 + 0.23 * secondary), crownScale * (0.0024 + 0.0041 * secondary));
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
      const other: Point = [forkPoint[0] + span * Math.cos(turn), mix(forkPoint[1], target[1], rng.range(0.54, 0.95)),
        forkPoint[2] + span * Math.sin(turn)];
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
        const end: Point = [mid[0] - Math.cos(turn) * run, mix(mid[1], target[1], shoots.range(0.42, 0.92)),
          mid[2] - Math.sin(turn) * run];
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
      const span = crownScale * shoots.range(0.046, 0.094) * (1 - 0.50 * juvenile);
      // The last piece of a supporting axis now carries a group of
      // daughters. Preserve the taper through their shared junction.
      tip.radius = Math.min(nodes[tip.parent].radius, Math.max(tip.radius, 0.0022 * crownScale * (1 - 0.5 * juvenile)));
      const count = 2 + Number(shoots.chance(fan));
      for (let k = 0; k < count; k++) {
        const bearingAtTip = bearing + (k - (count - 1) / 2) * shoots.range(0.83, 1.72);
        const run = span * shoots.range(0.67, 1.24);
        const rise = run * shoots.range(0.45, 1.1);
        const site = siteFor?.(i, Math.sign(k - Math.floor(count / 2)), run, rise);
        const parent = site?.parent ?? i, az = site?.angle ?? bearingAtTip;
        const r = site ? Math.min(nodes[parent].radius * 0.58, 0.0042 * crownScale)
          : tip.radius / Math.pow(count, 1 / dna.pipeExponent);
        const order = Math.min(6, nodes[parent].order + 1);
        const mid: Point = site?.point ?? [p[0] + run * Math.cos(az), p[1] + rise, p[2] + run * Math.sin(az)];
        // A dormant bud flushes in the same year as its original fan.
        const fork = branch(parent, mid, order, false, r, r * 0.82, "lateral", false, tip.year);
        for (const sign of [-1, 1]) {
          const turn = az + sign * shoots.range(0.39, 1.26);
          const reach = run * shoots.range(0.38, 0.73);
          const end: Point = [mid[0] + reach * Math.cos(turn), mid[1] + reach * shoots.range(0.58, 1.4), mid[2] + reach * Math.sin(turn)];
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

  if (dna.growthMemory && adult) for (const n of nodes) n.guide = [...n.point];
  bendAxes(nodes, dna, seed, crownScale, adult);
  const axisTaper = adult * (dna.axisTaper ?? 0);
  if (axisTaper) taperAxes(nodes, crownScale, axisTaper);

  // Stable sort preserves parent-before-child when multiple internodes mature in the same year.
  const sequence = nodes.map((_, index) => index).sort((a, b) => nodes[a].year - nodes[b].year || a - b);
  const remap = new Int32Array(nodes.length);
  for (let i = 0; i < sequence.length; i++) remap[sequence[i]] = i;
  const plan = sequence.map((i) => ({ ...nodes[i], parent: nodes[i].parent < 0 ? -1 : remap[nodes[i].parent] }));
  const competition = secondary * (dna.growthMemory ?? 0) * (dna.shootGapResponse ?? 0);
  recruitLaterals(plan, crownScale, lift, competition, (dna.lowerBoughRetention ?? 0) * (dna.supportTaper ?? 0));
  return plan;
}
