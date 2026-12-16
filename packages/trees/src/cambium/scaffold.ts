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
}

interface CrownSector {
  angle: number;
  halfAngle: number;
  inner: number;
  outer: number;
}

const TAU = 2 * Math.PI;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Use the horizontal distance to supported tips as a proxy for bending
 * load. Work on the planned wood before growing laterals, leaving junctions,
 * tip positions and the random stream used to divide the crown intact. */
function supportArms(nodes: ScaffoldNode[], dna: CambiumDna, seed: number, response: number, crownScale: number): void {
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
      const turn = span * load * dna.gnarl * rng.range(-0.14, 0.14);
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

/** Allocate the woody forks before the fine shoots can compete for space. */
export function planScaffold(dna: CambiumDna, seed: number, clearHeight: number, leanX: number, leanZ: number, maxNodes = 8000): ScaffoldNode[] {
  const rng = new Random(hashSeed(seed) ^ 0x43ad9fae);
  // Plan in crown-local units. Beyond the encoded scale, additional
  // height extends the clear stem while the crown keeps its proportions.
  const limit = dna.scaffoldCrownLimit ?? 0;
  const crownScale = limit > 0 ? Math.min(dna.matureHeight, limit) : dna.matureHeight;
  const lift = dna.matureHeight - crownScale;
  const forks = Math.round(clamp(dna.scaffoldPlanForks ?? 0, 0, 84));
  const boughs = Math.round(clamp(dna.scaffoldPlanBoughs || 2 + dna.budsPerNode, 2, 10));
  const clear = clamp(Math.max((clearHeight - lift) / crownScale, dna.clearStemFraction || dna.crownBreakFrac), 0.10, 0.64);
  const span = Math.min(0.19 - 0.08 * dna.roofFlattening, 0.77 - clear);
  const leaderRise = clamp(dna.scaffoldLeaderRise ?? 0, 0, 1);
  const sweep = clamp(dna.scaffoldSweep ?? 0, 0, 1);
  const width = clamp(0.27 + 0.34 * dna.roofFlattening + 0.24 * (1 - dna.apicalDominance) +
    0.065 * dna.lateralExtension / Math.max(0.4, dna.hydraulicResistance), 0.30, 0.92);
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
  const stemBend = lift * dna.gnarl * stemRng.range(0.055, 0.13);
  const startAngle = rng.range(0, TAU);
  const halfSector = 0.52 * TAU / boughs;
  const nodes: ScaffoldNode[] = [{ parent: -1, point: [0, 0, 0], radius: trunkWidth, order: 0, continuation: false, year: 0, buds: 0, sideShoot: false }];

  const at = (radius: number, y: number, angle: number): Point => [
    crownScale * (radius * Math.cos(angle) + leanX * y) + leanX * lift, lift + crownScale * y,
    crownScale * (radius * Math.sin(angle) + leanZ * y) + leanZ * lift,
  ];
  const crownHeight = (radial: number) =>
    0.96 - shelf * Math.pow(radial, 1.65) - 0.76 * width * (0.20 * sweep * radial * radial) * radial;
  const crownTip = (sector: CrownSector): Point => {
    const radial = mix(sector.inner, sector.outer, rng.range(0.30, 0.73));
    // Longer outer runs spend some of the shoot's extension on breadth instead of height.
    const extension = 0.20 * sweep * radial * radial;
    const y = crownHeight(radial) + rng.range(-0.041, 0.028);
    return at(width * (radial + extension), y, sector.angle + rng.range(-0.31, 0.31) * sector.halfAngle);
  };

  function branch(parent: number, end: Point, order: number, continuation: boolean, fromRadius: number, toRadius: number,
    kind: "leader" | "primary" | "bough" | "lateral", terminal: boolean): number {
    const early = kind === "primary", sideShoot = kind === "lateral";
    const start = nodes[parent].point;
    const dx = end[0] - start[0], dy = end[1] - start[1], dz = end[2] - start[2];
    const length = Math.hypot(dx, dy, dz);
    const steps = Math.max(2, Math.ceil(length / internode));
    const totalAge = Math.max(8, dna.matureYears);
    const parentYear = nodes[parent].year;
    // Swept axes extend faster horizontally so the extra reach doesn't consume
    // the seasons needed for the outer shoots. Vertical growth keeps its pace.
    const lateralRate = 1 + sweep * 0.64 * dna.lateralPlagiotropism;
    const travel = order === 0 || !sweep ? length : Math.hypot(dx / lateralRate, dy, dz / lateralRate);
    const advance = clamp(travel / crownScale * (order === 0 ? 0.91 : 0.58), 0.026, 0.28) * totalAge;
    const curve = order > 0 ? rng.range(-0.085, 0.085) * length * (0.4 + dna.gnarl) : 0;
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
      const collarRadius = order === 0 || sideShoot ? 0 : 0.0058 * dna.matureHeight * (terminal ? 1 - t * t * t : 1);
      const point: Point = [start[0] + dx * along - dz / dxz * curve * bend, y, start[2] + dz * along + dx / dxz * curve * bend];
      if (clearStem && i < steps) {
        const angle = stemAngle + t * stemTurn;
        point[0] += stemBend * bend * Math.cos(angle);
        point[2] += stemBend * bend * Math.sin(angle);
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
    if (budget === 0) {
      branch(parent, tip, order, continuation, radius, radius * 0.31, "bough", true);
      return;
    }

    const start = nodes[parent].point;
    // In a compact crown split sooner, leaving the daughters room to extend.
    const toFork = rng.range(0.24, 0.34) * taper;
    // Give outward sectors a longer low run. Inner daughters still climb toward the apex.
    // Taper the bias with depth so distal forks turn up gradually.
    const spread = sweep * Math.min(1, (sector.inner + sector.outer) / 2) / depth;
    const run = toFork * (1 + spread);
    const rise = toFork * (1 - 0.50 * spread);
    const junction = start.map((p, i) => mix(p, tip[i], i === 1 ? rise : run)) as Point;
    const forkRadius = radius * rng.range(0.91, 0.97);
    const fork = branch(parent, junction, order, continuation, radius, forkRadius, "bough", false);
    split(fork, sector, budget - 1, depth, order, forkRadius);
  }

  function split(parent: number, sector: CrownSector, budget: number, depth: number, order: number, parentRadius: number): void {
    const outward = { ...sector }, side = { ...sector };
    const balance = rng.range(0.44, 0.56);
    if (depth % 2 === 0) {
      const boundary = mix(sector.inner, sector.outer, balance);
      outward.inner = boundary;
      side.outer = boundary;
      const turn = rng.range(0.14, 0.48) * sector.halfAngle * (rng.chance(0.5) ? 1 : -1);
      outward.angle -= 0.35 * turn;
      side.angle += turn;
    } else {
      const lobe = sector.halfAngle * (rng.chance(0.5) ? 1 : -1);
      outward.halfAngle *= balance;
      side.halfAngle *= 1 - balance;
      outward.angle += (1 - balance) * lobe;
      side.angle -= balance * lobe;
    }
    const more = Math.round(budget * balance);
    const ratio = clamp(splitRatio + rng.range(-0.085, 0.085), 0.49, 0.96);
    const major = parentRadius / Math.pow(1 + Math.pow(ratio, dna.pipeExponent), 1 / dna.pipeExponent);
    distribute(parent, outward, more, depth + 1, order, major, true);
    distribute(parent, side, budget - more, depth + 1, Math.min(6, order + 1), major * ratio, false);
  }

  const heightJitter = Math.min(0.018, span / boughs * 0.36);

  // A common crotch divides the stem into co-dominant leaders. Each leader
  // sheds outer sectors at successive forks and keeps the inner crown.
  function planLeaders(): void {
    const base = clear + rng.range(-heightJitter, heightJitter);
    const trunk = branch(0, at(0, base, 0), 0, true, trunkWidth, trunkWidth * 0.92 * taper, "bough", false);
    const weights = Array.from({ length: boughs }, () => rng.range(0.78, 1.22));
    const total = weights.reduce((a, b) => a + b, 0);
    let used = 0;
    for (const weight of weights) {
      const half = Math.PI * weight / total;
      const angle = startAngle + TAU * used / total + half;
      let budget = Math.round(forks * (used + weight) / total) - Math.round(forks * used / total);
      used += weight;
      let radius = nodes[trunk].radius * Math.pow(weight / total, 1 / dna.pipeExponent);
      let parent = trunk;
      // As the budget grows, add tiers slowly so most forks stay on the arms.
      const tiers = Math.ceil(Math.cbrt(budget));
      const pitch = leaderRise * rng.range(1.12, 1.47);
      const run = Math.min(firstRun, (0.82 - base) * 0.42) * rng.range(0.79, 1.09);
      const side = rng.chance(0.5) ? 1 : -1;
      let reach = run * Math.cos(pitch), y = base + run * Math.sin(pitch);
      for (let j = 0; j < tiers; j++) {
        const turn = rng.range(-0.22, 0.22) * half;
        parent = branch(parent, at(reach, y, angle + turn), 1, j > 0, radius, radius * 0.96, "leader", false);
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
        distribute(parent, { angle: bearing, halfAngle: half / tiers, inner: 0.38, outer: rng.range(0.95, 1.06) },
          armBudget, 1, 2, armRadius, false);
        reach += run * rng.range(0.09, 0.28);
        y += (Math.max(0.72, base + 0.14) - y) / (tiers - j + 1) * rng.range(0.69, 1.04);
      }
      distribute(parent, { angle, halfAngle: half, inner: 0.04, outer: 0.55 }, budget, 1, 1, radius, parent !== trunk);
    }
  }

  if (leaderRise > 0) {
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
      const sector = { angle, halfAngle: halfSector, inner: 0.23 + rng.range(-0.10, 0.06), outer: rng.range(0.92, 1.05) };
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
  if (response > 0) supportArms(nodes, dna, seed, response, crownScale);

  // Plan subordinate axes only after the boughs are fixed. A separate pass keeps
  // every original fork and its random choices independent of side branching.
  const density = clamp(dna.scaffoldSideBranching ?? 0, 0, 1);
  const budget = Math.min(8000, maxNodes);
  if (density > 0) {
    const count = nodes.length;
    const children = new Uint8Array(count);
    for (let i = 1; i < count; i++) children[nodes[i].parent]++;
    const freeRun = new Float64Array(count);
    const spacing = Math.max(2.5 * internode, crownScale * (0.17 - 0.10 * density));
    const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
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
      if (!node.order || children[i] !== 1) continue;
      const p = node.point, base = nodes[node.parent].point;
      const length = distance(p, base);
      freeRun[i] = freeRun[node.parent] + length;
      const radial = Math.hypot(p[0] - leanX * p[1], p[2] - leanZ * p[1]) / crownScale;
      if (radial < 0.16 || p[1] > lift + crownScale * 0.63 || p[1] - base[1] > 0.76 * length ||
          freeRun[i] < spacing * rng.range(0.76, 1.18) || !rng.chance(density)) continue;

      // Sample openings on both sides of the bough. Distant tips and earlier
      // recruits compete for the same space in the crown.
      const heading = Math.atan2(p[2] - base[2], p[0] - base[0]);
      let best = 0.04 * crownScale, target: Point | undefined;
      for (let k = 0; k < 6; k++) {
        const angle = heading + (k % 2 ? 1 : -1) * rng.range(0.50, 1.42);
        const reach = crownScale * rng.range(0.14, 0.26) * (0.6 + 0.5 * dna.lateralPlagiotropism);
        const x = p[0] + Math.cos(angle) * reach, z = p[2] + Math.sin(angle) * reach;
        const reachY = p[1] + crownScale * rng.range(0.24, 0.41);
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
        if (clearance > best) { best = clearance; target = candidate; }
      }
      if (!target) continue;
      addTip(target);
      freeRun[i] = 0;
      const order = Math.min(6, node.order + 1);
      const radius = Math.min(node.radius * 0.26, crownScale * 0.0024);
      if (distance(p, target) < 0.20 * crownScale || !rng.chance(0.45 + 0.45 * density)) {
        branch(i, target, order, false, radius, radius * 0.25, "lateral", true);
        continue;
      }
      // The longer laterals divide into a pair of tapered sprays. Carry the
      // main axis toward its opening and turn the smaller one across the gap.
      const t = rng.range(0.36, 0.61);
      const forkPoint: Point = [mix(p[0], target[0], t), mix(p[1], target[1], t * 0.83), mix(p[2], target[2], t)];
      const fork = branch(i, forkPoint, order, false, radius, radius * 0.83, "lateral", false);
      const direction = Math.atan2(target[2] - p[2], target[0] - p[0]);
      const turn = direction + (rng.chance(0.5) ? 1 : -1) * rng.range(0.85, 1.65);
      const span = distance(forkPoint, target) * rng.range(0.38, 0.68);
      const other: Point = [forkPoint[0] + span * Math.cos(turn), mix(forkPoint[1], target[1], rng.range(0.54, 0.95)),
        forkPoint[2] + span * Math.sin(turn)];
      branch(fork, target, order, true, radius * 0.7, radius * 0.21, "lateral", true);
      branch(fork, other, Math.min(6, order + 1), false, radius * 0.7 * splitRatio, radius * 0.16, "lateral", true);
      addTip(other);
    }
  }

  // Stable sort preserves parent-before-child when multiple internodes mature in the same year.
  const sequence = nodes.map((_, index) => index).sort((a, b) => nodes[a].year - nodes[b].year || a - b);
  const remap = new Int32Array(nodes.length);
  for (let i = 0; i < sequence.length; i++) remap[sequence[i]] = i;
  return sequence.map((i) => ({ ...nodes[i], parent: nodes[i].parent < 0 ? -1 : remap[nodes[i].parent] }));
}
