import { hashSeed, Random } from "../random.ts";
import type { CambiumDna } from "./dna.ts";
import type { ScaffoldNode } from "./scaffold.ts";
import { steer, type LateralField, type Neighborhood } from "./steer.ts";

type Point = ScaffoldNode["point"];


function unit(x: number, y: number, z: number): Point {
  const length = Math.hypot(x, y, z);
  return length > 1e-8 ? [x / length, y / length, z / length] : [0, 1, 0];
}

interface Tip {
  parent: number;
  heading: Point;
  order: number;
  continuation: boolean;
  radius: number;
  // Each tip owns this many remaining internodes, including its descendants.
  budget: number;
  length: number;
  /** Remaining root-to-tip distance. Never pooled on leader loss. */
  pathLeft?: number;
  wood: number;
  run: number;
  key: number;
  restUntil: number;
  leader?: boolean;
  waits?: number;
  recovery?: Point;
}

export interface Family {
  root: number;
  slots: number[];
  length: number;
  wood: number;
  tips: Tip[];
}

/**
 * Retain the first segment and pool the rest of a lateral, including its
 * terminal sprays. Their slots reserve time, length and arena space only.
 * Indexing by installation slot keeps the structural plan and RNG untouched.
 */
export function liveFamilies(nodes: ScaffoldNode[], dna: CambiumDna, seed: number): Map<number, Family> | undefined {
  const fraction = dna.liveLaterals ?? 0;
  if (!(fraction > 0) || dna.matureHeight <= (dna.leaderReleaseHeight ?? 0)) return;
  const families: Family[] = [];
  // Pool material, but keep the longest supported path separate. Summing
  // parallel daughter lengths would let one leader spend the entire crown.
  const paths = new Float64Array(nodes.length);
  const bySlot = new Map<number, Family>();
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n.sideShoot) continue;
    const parent = nodes[n.parent];
    if (!parent.sideShoot) {
      // A terminal fan has several roots on a tip. Only replace laterals
      // sprouting along a continuing structural axis.
      const family: Family = { root: i, slots: [], length: 0, wood: 0, tips: [] };
      bySlot.set(i, family);
      families.push(family);
    } else {
      const f = bySlot.get(n.parent)!;
      bySlot.set(i, f);
      f.slots.push(i);
      const length = Math.hypot(...n.point.map((v, k) => v - parent.point[k]));
      paths[i] = paths[n.parent] + length;
      f.length += length;
      f.wood += length * n.radius ** 2;
    }
  }
  const continuing = new Set(nodes.filter(n => !n.sideShoot).map(n => n.parent));
  const eligible = families.filter(f => continuing.has(nodes[f.root].parent) && f.slots.length >= 7 && f.length > 0);
  // Prioritize well-supported low insertions with room for several flushes.
  const support = (f: Family) => {
    const n = nodes[f.root];
    return n.radius * Math.sqrt(f.length) / (1 + n.point[1] / dna.matureHeight);
  };
  eligible.sort((a, b) => support(b) - support(a) || a.root - b.root);
  const selected = new Map<number, Family>();
  for (const f of eligible.slice(0, Math.ceil(fraction * eligible.length))) {
    const n = nodes[f.root], base = nodes[n.parent].point;
    const pathLeft = f.slots.reduce((longest, i) => Math.max(longest, paths[i]), 0);
    f.tips.push({
      pathLeft,
      parent: f.root, heading: unit(n.point[0] - base[0], n.point[1] - base[1], n.point[2] - base[2]),
      radius: n.radius, budget: f.slots.length, length: f.length, wood: f.wood, order: n.order, continuation: true, run: 1,
      key: hashSeed(seed) ^ hashSeed(f.root), restUntil: 0,
    });
    if (dna.growthMemory) f.tips[0].leader = true;
    for (const i of f.slots) selected.set(i, f);
  }
  return selected.size ? selected : undefined;
}

export interface LateralDecision {
  promotedTo?: number;
  action: "extend" | "split" | "blocked" | "shade" | "rest" | "spent";
  node?: ScaffoldNode;
  light?: number;
  share?: number;
  key?: number;
  deflected?: boolean;
  shortened?: boolean;
  waits?: number;
}

/** Spend one scheduled slot on a live tip. Unused capacity expires each flush.
 * The frontier advances breadth first, so a strong axis cannot take all the
 * early slots. No lookahead to the old fork positions or future light. */
export function advanceLateral(
  f: Family, nodes: ScaffoldNode[], slot: number, dna: CambiumDna, year: number, grid: LateralField,
  position: (parent: number) => Point | undefined, neighborhood?: Neighborhood,
): LateralDecision {
  const queue = f.tips;
  const clearance = dna.lateralClearance ?? 0, lightBias = dna.lateralLight ?? 0;
  if (clearance || lightBias) {
    // Canonical breadth-first priority, then continuation, then lineage.
    // An older deferred tip gets its first chance on the following flush.
    queue.sort((a, b) => a.parent - b.parent || Number(b.continuation) - Number(a.continuation) || a.key - b.key);
  }
  const k = queue.findIndex(t => t.restUntil <= year);
  if (k < 0) return { action: queue.length ? "rest" : "spent" };
  const [tip] = queue.splice(k, 1);
  const { parent, key, budget, heading, order, continuation } = tip;
  // On loss of the active apex, release an established, viable daughter.
  // Keep its own position and direction. Only unspent resources can move.
  function lost(action: "blocked" | "spent"): LateralDecision {
    if (!tip.leader || !dna.growthMemory) return { action, key };
    let heir: Tip | undefined;
    for (const t of queue) {
      if (t.parent === parent || !position(t.parent) || t.restUntil > year || !t.wood || !t.budget) continue;
      if (!heir || t.radius > heir.radius || (t.radius === heir.radius && t.key < heir.key)) heir = t;
    }
    if (!heir) return { action, key };
    heir.leader = true;
    heir.budget += budget;
    heir.length += tip.length;
    heir.wood += tip.wood;
    return { action, key, promotedTo: heir.parent };
  }
  const p = position(parent);
  if (!p) return lost("spent");
  const rng = new Random(key ^ hashSeed(year));
  // Strong tips spend a little more of their length on the proximal run.
  let len = tip.length / budget * (1 + 0.18 * (dna.leaderSuccession ?? 0) * Math.min(1, (budget - 1) / 12));
  const pathLeft = tip.pathLeft ?? tip.length;
  if (pathLeft < 0.25 * len) return { action: "spent", key };
  len = Math.min(len, pathLeft);
  const offset = (d: Point, dist: number): Point => [p[0] + dist * d[0], p[1] + dist * d[1], p[2] + dist * d[2]];
  const bend = (dna.branchBend ?? 0) * dna.gnarl;
  const turn = rng.range(-1, 1) * (0.08 + 0.28 * bend);
  const pitchChange = rng.range(-0.24, 0.24) * bend;
  // A released secondary seeks an ascending equilibrium even when the
  // supporting limb is horizontal. A drooping axis recovers progressively.
  const inclination = 0.5 * dna.leaderGravitropism + 0.35 * dna.phototropism
    + 0.15 * (1 - dna.lateralPlagiotropism);
  const lift = (inclination - heading[1]) * (0.16 + 0.26 * dna.leaderGravitropism);
  let d = unit(heading[0] - turn * heading[2], heading[1] + lift + pitchChange, heading[2] + turn * heading[0]);
  if (dna.growthMemory && !tip.recovery) {
    const keep = dna.growthMemory * (tip.run ? 0.86 : 0.55);
    d = unit(d[0] + keep * (heading[0] - d[0]), d[1] + keep * (heading[1] - d[1]), d[2] + keep * (heading[2] - d[2]));
  }
  let deflected = false, shortened = false;
  if (grid.hasObstacles && !clearance) {
    const force = grid.obstacleForce(...offset(d, len));
    if (force.blocked || grid.obstacleForce(...offset(d, 0.5 * len)).blocked) return lost("blocked");
    if (force.fx || force.fy || force.fz) {
      d = unit(d[0] + force.fx, d[1] + force.fy, d[2] + force.fz);
      deflected = true;
      if (grid.obstacleForce(...offset(d, len)).blocked || grid.obstacleForce(...offset(d, 0.5 * len)).blocked) {
        return lost("blocked");
      }
    }
  }
  const minRadius = dna.matureHeight * 0.00045;
  // Conserve planned sum(length * radius²) before annual thickening.
  const reserve = 1 + 2.25 * Math.log2(budget);
  const radius = Math.min(Math.sqrt(tip.wood / (len * reserve)),
    tip.radius * Math.pow(budget / (budget + 1), 1 / dna.pipeExponent));
  if (radius < minRadius) return { action: "spent", key };
  let recovery: Point | undefined;
  if (clearance || lightBias) {
    if (tip.recovery) {
      const [x, y, z] = tip.recovery;
      d = unit(d[0] + x, d[1] + y, d[2] + z);
    }
    const proposal = steer(p, d, len, tip.radius, radius, hashSeed(key) * (2 * Math.PI / 4294967296),
      clearance, lightBias, grid, parent, neighborhood);
    if (!proposal) {
      const waits = (tip.waits ?? 0) + 1;
      if (waits <= 2) queue.push({ ...tip, waits, restUntil: year + 1 });
      return waits <= 2 ? { action: "rest", key, waits } : { ...lost("blocked"), waits };
    }
    shortened = proposal.length < len;
    len = proposal.length;
    const turnCos = proposal.direction.reduce((sum, v, j) => sum + v * d[j], 0);
    // Recover the intended bearing after a large detour. The new origin
    // stays on the deflected path and clearance is checked again next step.
    if (turnCos < 0.7) recovery = d;
    deflected ||= turnCos < 0.99999;
    d = proposal.direction;
  }
  const light = grid.sampleSky(...offset(d, len));
  if (light < 0.12 * (1 - dna.shadeTolerance)) {
    tip.restUntil = year + 1;
    queue.push(tip);
    return { action: "shade", light, key };
  }
  const point = nodes[parent].point.map((v, j) => v + len * d[j]) as Point;
  const length = tip.length - len;
  const wood = Math.max(0, tip.wood - len * radius ** 2);
  const node: ScaffoldNode = {
    point, parent, year, order, radius, continuation, sideShoot: true, buds: nodes[slot].buds,
  };
  const left = budget - 1;
  const next: Tip = {
    pathLeft: pathLeft - len,
    parent: slot, heading: d, recovery, radius, continuation: true, order, budget: left, length, wood,
    key: hashSeed(key ^ 0x526ead), run: tip.run + 1, restUntil: 0,
  };
  if (tip.leader) next.leader = true;
  // More vigorous, well-lit axes divide sooner. At each division both
  // daughters inherit the same rule, with disjoint area and length budgets.
  const vigor = (dna.secondaryBranching ?? 0) * Math.sqrt(light);
  // Reserve a step for each remaining binary division. A shallow path
  // carrying many buds needs to fork sooner than a long sparse axis.
  const stepsLeft = length > 0 ? (pathLeft - len) * left / length : 0;
  const levels = Math.log2(Math.max(2, left));
  const interval = 1 + Math.floor((1 - vigor) + rng.range(0.18, 0.52) * Math.min(Math.sqrt(budget), stepsLeft / levels));
  if (left >= 4 && stepsLeft >= 1 && radius > 2.5 * minRadius && next.run >= interval && rng.chance(0.35 + 0.65 * vigor)) {
    const asym = dna.forkAsymmetry ?? 0;
    const weak = Math.min(Math.floor((left - 1) / 2), Math.round(left * rng.range(0.30 - 0.10 * asym, 0.48 - 0.11 * asym)));
    const share = (left - weak) / left;
    const a = Math.atan2(d[2], d[0]) + (rng.chance(0.5) ? -1 : 1) * rng.range(1.05, 2.0);
    const pitch = rng.range(-0.15, 1.05);
    const side = unit(Math.cos(a), pitch, Math.sin(a));
    const angle = dna.branchAngleDeg * Math.PI / 180 * rng.range(0.75, 1.18);
    const project = d[0] * side[0] + d[1] * side[1] + d[2] * side[2];
    const normal = unit(side[0] - d[0] * project, side[1] - d[1] * project, side[2] - d[2] * project);
    const rotate = (theta: number): Point => d.map((v, j) => v * Math.cos(theta) + normal[j] * Math.sin(theta)) as Point;
    const recoil = (1 - share) * (dna.junctionResponse ?? 0) * rng.range(0.65, 1.52);
    queue.push({ ...next, run: 0, heading: rotate(-angle * recoil), budget: left - weak, length: length * share, wood: wood * share, radius: radius * share ** (1 / dna.pipeExponent) },
      { ...next, run: 0, recovery: undefined, heading: rotate(angle * (1 - recoil)), budget: weak, length: length * (1 - share), wood: wood * (1 - share), radius: radius * (1 - share) ** (1 / dna.pipeExponent),
        key: hashSeed(key ^ 0x6c6174), order: Math.min(6, order + 1), continuation: false });
    if (tip.leader) queue[queue.length - 1].leader = false;
    return { node, action: "split", share, light, key, deflected, shortened };
  }
  if (left && wood > 0 && radius > minRadius) queue.push(next);
  return { node, action: "extend", light, key, deflected, shortened };
}
