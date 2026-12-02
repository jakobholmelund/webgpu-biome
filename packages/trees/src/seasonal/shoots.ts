// Each growing axis owns a terminal bud. Side buds are born on a new growth
// unit and compete from the next flush onwards. Losing a terminal bud does
// not kill the supporting wood if younger axes still depend on it.
import { Random } from "../random.ts";
import type { TreeSpecies } from "../species.ts";
import { closedness, type Stand } from "../stand.ts";
import type { TreeSize } from "../tree.ts";
import { ShootSky } from "./sky.ts";
import { standAtFlush, type SeasonalGrowthOptions, type SeasonalNode, type SeasonalSkeleton } from "./types.ts";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const DEG = Math.PI / 180;
const MAX_FLUSHES = 40;
const MAX_NODES = 3600;

interface Axis {
  parent: number;
  tip: number;
  order: number;
  units: number;
  heading: [number, number, number];
  phase: number;
  vigour: number;
  upright: boolean;
  active: boolean;
  hungry: number;
  light: number;
  towardsX: number;
  towardsZ: number;
  demand: number;
  budget: number;
}

interface RestingBud {
  node: number;
  axis: number;
  light: number;
  heading: Axis["heading"];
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

function startingStems(sp: TreeSpecies, options: SeasonalGrowthOptions, rng: Random): number {
  if (options.singleStem) return 1;
  if (Number.isFinite(options.footStems)) return clamp(Math.round(options.footStems!), 1, 16);
  if (sp.architecture === "shrub") return clamp(Math.round(sp.stems), 2, 16);
  if (sp.stemRange && rng.chance(sp.stemShare ?? 0)) return clamp(Math.round(rng.range(...sp.stemRange)), 2, 8);
  return 1;
}

function newAxis(parent: number, tip: number, order: number, heading: Axis["heading"], vigour: number, upright: boolean, rng: Random): Axis {
  return { parent, tip, order, units: 0, heading, phase: rng.range(0, 2 * Math.PI), vigour, upright,
    active: true, hungry: 0, light: 1, towardsX: 0, towardsZ: 0, demand: 0, budget: 0 };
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
      supply += a.light;
      own[i] = a.light * a.vigour * (1 + leader * (a.upright ? 0.70 : 0.35));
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

function sideHeading(a: Axis, sp: TreeSpecies, at: SeasonalNode, size: TreeSize, slot: number, count: number, rng: Random, takeover: boolean): Axis["heading"] {
  const [dx, dy, dz] = a.heading;
  const height = clamp(at.y / size.height, 0, 1);
  let angle = sp.branchAngle;
  if (a.order === 0 && sp.limbAngle) angle = sp.limbAngle[1] + (sp.limbAngle[0] - sp.limbAngle[1]) * height;
  angle = clamp(angle + rng.gauss() * sp.branchAngleSpread * 0.5, 12, 93) * DEG;
  if (takeover) angle = sp.forkSplits ? Math.max(36 * DEG, angle * 0.82) : angle * 0.62;
  let phi = a.phase + a.units * GOLDEN;
  if (!takeover && sp.phyllotaxis === "opposite") phi = a.phase + a.units * Math.PI / 2;
  else if (!takeover && sp.phyllotaxis === "distichous") phi = a.phase + (a.units % 2) * Math.PI;
  if (count > 1) phi += 2 * Math.PI * slot / count;

  // Conifer branchlets lie in sprays on either side of a bough, whereas
  // primary boughs emerge radially in whorls about the main stem.
  if (a.order > 0 && sp.architecture === "conifer") {
    const az = Math.atan2(dz, dx) + (a.units % 2 ? 1 : -1) * angle;
    return unit(Math.cos(az), 0.45 * dy + 0.08 - 0.23 * (sp.sprayHang ?? 0), Math.sin(az));
  }
  if (a.order === 0 && (sp.architecture === "conifer" || dy > 0.88)) return [Math.cos(phi) * Math.sin(angle), Math.cos(angle), Math.sin(phi) * Math.sin(angle)];
  const horizontal = Math.hypot(dx, dz);
  const ux = horizontal > 0.02 ? -dz / horizontal : 1;
  const uz = horizontal > 0.02 ? dx / horizontal : 0;
  const vx = dy * uz, vy = dz * ux - dx * uz, vz = -dy * ux;
  const c = Math.cos(angle), s = Math.sin(angle), cp = Math.cos(phi), sn = Math.sin(phi);
  const outward = a.order > 0 ? 0.18 / Math.max(size.crownRadius, Math.hypot(at.x, at.z)) : 0;
  return unit(c * dx + s * (cp * ux + sn * vx) + outward * at.x,
    c * dy + s * sn * vy + (a.order > 0 ? 0.12 : 0), c * dz + s * (cp * uz + sn * vz) + outward * at.z);
}

function extendHeading(a: Axis, nodes: SeasonalNode[], sp: TreeSpecies, size: TreeSize, stand: Stand | undefined, singleStem: boolean, rng: Random): Axis["heading"] {
  const tip = nodes[a.tip];
  if (singleStem && a.order === 0 && tip.y < Math.max(size.crownBase, 1.3716)) return [0, 1, 0];
  const parent = nodes[tip.parent];
  const prev = a.units > 0 && parent ? unit(tip.x - parent.x, tip.y - parent.y, tip.z - parent.z) : a.heading;
  const maturity = clamp(tip.y / size.height, 0, 1);
  const umbrella = clamp(((sp.crownRound ?? 2) - 2) / 2, 0, 1);
  const terminalWeep = a.order >= 2 ? (sp.weep ?? 0) * clamp(a.units / 3, 0.2, 1) : 0;
  const upright = a.upright && (a.order === 0 || a.units < 6);
  let targetY = upright ? 0.98 : 0.14 + 0.44 * sp.bend;
  if (a.order === 1 && !upright && sp.limbCurveBack !== undefined) {
    targetY += 0.44 * Math.sin((a.units < 3 ? (sp.limbCurve ?? 0) : sp.limbCurveBack) * DEG);
  }
  if (sp.architecture === "shrub" && a.order === 0) targetY = 0.76;
  const persistence = upright ? 0.20 : 0.13;
  const skyTurn = a.units === 0 ? 0.11 : 0.19;
  const drift = (0.035 + 0.20 * sp.crooked) * (a.units === 0 ? 0.40 : 1);
  const edge = (stand?.lopsided ?? 0) * (1 - 0.65 * maturity) * (a.order === 0 ? 0.05 : 0.10);
  const flat = umbrella * Math.max(0, (maturity - 0.48) / 0.52);
  // A woody lateral near the ground develops an ascending tip. Weeping
  // twigs and low shrubs retain the freedom to trail underneath their limbs.
  const freeCrown = sp.architecture !== "shrub" && (sp.weep ?? 0) < 0.55;
  const lowReach = freeCrown && a.order > 0 ? clamp(1 - tip.y / (0.20 * size.height), 0, 1) : 0;
  const lift = lowReach * (0.30 + 0.45 * Math.max(0, -prev[1]));
  const up = persistence * (targetY - prev[1]) + lift - 0.28 * terminalWeep - 0.15 * flat;
  return unit(prev[0] + skyTurn * a.towardsX + edge * (stand?.openX ?? 0) + drift * rng.gauss(),
    prev[1] + up + 0.4 * drift * rng.gauss(), prev[2] + skyTurn * a.towardsZ + edge * (stand?.openZ ?? 0) + drift * rng.gauss());
}

// Radial growth follows living foliage and retained structural wood. Young,
// slender internodes yield under the load they now carry; old wood retains
// the acquired posture. The next flush starts from these displaced tips.
function settle(nodes: SeasonalNode[], rest: GrowthUnit[], axes: Axis[], sp: TreeSpecies, flush: number, pipe: number): void {
  const leaf = new Float64Array(nodes.length);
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
    }
    // A newly flushed shoot is still green wood; its last node is a thin
    // tip. The load of several leaf-bearing units produces a woody bough.
    const cambium = 0.22 + 0.78 * Math.min(1, (flush - n.born + 0.4) / 3);
    const terminal = 0.15 + 0.85 * Math.min(1, leaf[i] / 5);
    const wanted = pipe * (0.06 + Math.sqrt(0.01 + leaf[i])) * cambium * terminal;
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
    const bend = n.order ? (0.025 + 0.085 * (1 - sp.stiffness)) * horizontal * Math.sqrt(leaf[i]) / stiffness : 0;
    r.set = Math.min(freeCrown ? 0.29 : 0.54, r.set + bend / (1 + age * age * 0.18));
    // At ground contact the joint supports part of the load and cannot keep
    // yielding. Constrain the rotation, preserving the internode's length.
    const floorPitch = Math.asin(clamp(-p.y * (freeCrown ? 0.42 : 0.82) / r.length, -0.997, 0));
    const pitch = Math.max(floorPitch, Math.atan2(r.dy, horizontal) - r.set);
    const reach = horizontal > 1e-7 ? r.length * Math.cos(pitch) / horizontal : 0;
    n.x = p.x + r.dx * reach;
    n.z = p.z + r.dz * reach;
    n.y = p.y + Math.sin(pitch) * r.length;
  }
}

export function startSeasonalShoots(sp: TreeSpecies, size: TreeSize, seed: number, options: SeasonalGrowthOptions = {}) {
  const rng = new Random(seed);
  const H = Math.max(0.05, size.height), R = Math.max(0.02, size.crownRadius);
  const shrub = sp.architecture === "shrub", conifer = sp.architecture === "conifer";
  const maturity = clamp(H / Math.max(0.1, sp.height), 0.08, 1.7);
  const typical = Math.round((shrub ? 15 : conifer ? 20 : 19) * (0.65 + 0.35 * Math.sqrt(maturity)));
  const requested = options.flushes ?? typical;
  const flushes = clamp(Number.isFinite(requested) ? Math.round(requested) : typical, 1, MAX_FLUSHES);
  const step = H / typical * 1.52;
  const pipe = Math.max(0.0004, size.trunkRadius / (shrub ? 12 : 17));
  const nodes: SeasonalNode[] = [];
  const axes: Axis[] = [];
  const rest: GrowthUnit[] = [];
  const dormant: RestingBud[] = [];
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
  // Keep space for the next leader whorl and its first-order branchlets even
  // when last year's vigorous crop of fine lateral buds fills the crown.
  const carryingCapacity = Math.round((conifer ? 190 : shrub ? 170 : 220) * (0.76 + 0.24 * sp.branchiness));
  const fork = !conifer && !shrub && rng.chance(sp.forkShare ?? (sp.forkSplits !== undefined ? 1 : 0.65 * (1 - sp.leader)));
  const umbrella = (sp.forkSplits ?? 0) > 0;
  const forkHeight = Math.max(H * 0.16, size.crownBase * (sp.fork ?? 0.8)) * rng.range(0.80, 1.20);
  function advance(flush: number, sky: ShootSky, site?: Stand): void {
    distribute(axes, nodes, sky, sp.leader);
    const previous = axes.length;
    let active = axes.reduce((n, a) => n + Number(a.active), 0);
    // Buried buds on surviving wood can flush following a canopy release.
    // Store them by their attachment, so a change of site can produce a
    // new upright shoot from an older limb instead of reshaping its past.
    for (let j = dormant.length - 1; j >= 0; j--) {
      const bud = dormant[j], at = nodes[bud.node];
      const age = flush - at.born;
      if (!at.alive || age > 12) { dormant.splice(j, 1); continue; }
      if (age < 2 || active >= carryingCapacity - 8) continue;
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
    for (let i = 0; i < previous; i++) {
      const a = axes[i];
      if (!a.active) continue;
      const parentNode = a.tip;
      const origin = nodes[parentNode];
      const low = clamp(1 - origin.y / Math.max(0.05, H * 0.60), 0, 1);
      const woodyShade = (site?.enclosure ?? 0) * low;
      const shadeThreshold = 0.09 + 0.18 * (sp.shed ?? sp.openness) + 0.26 * woodyShade;
      a.hungry = a.light < shadeThreshold ? a.hungry + 1 : 0;
      const exhausted = a.order >= 2 && a.units > 3 + 7 * a.vigour && rng.chance(0.14 + 0.20 * (1 - a.light));
      if (active > 1 && a.order > 0 && (a.hungry >= 2 || exhausted || (origin.y < 0.025 * H && a.heading[1] < -0.1))) {
        a.active = false;
        active--;
        continue;
      }
      if (nodes.length >= MAX_NODES || (a.hungry && a.order > 0)) continue;
      const direction = extendHeading(a, nodes, sp, size, site, !!options.singleStem, rng);
      const freeCrown = !shrub && (sp.weep ?? 0) < 0.55;
      if (freeCrown && a.order > 0 && origin.y < 0.07 * H && direction[1] < -0.18 && active > 1) {
        a.active = false;
        active--;
        continue;
      }
      // The terminal leader has a juvenile extension phase. Mature, high-order
      // shoots become shorter. Their direction still follows the light where
      // they are, so a vigorous low branch can grow far into a clearing.
      const youth = 1 / (1 + 0.045 * Math.max(0, flush - 3));
      const orderLength = a.order === 0 ? 1 : Math.pow(conifer ? 0.70 : 0.80, Math.min(a.order, 5));
      const lateralReach = 0.62 + 0.85 * R / H;
      const horizontalTrait = a.order === 0 ? 1 : clamp(lateralReach, 0.55, 1.55);
      const energy = clamp(0.33 + 0.68 * a.budget, a.order === 0 ? 0.73 : 0.35, 1.5);
      const len = step * youth * orderLength * horizontalTrait * energy * rng.range(0.83, 1.14);
      a.heading = direction;
      a.tip = nodes.length;
      a.units++;
      nodes.push({ parent: parentNode, x: origin.x + direction[0] * len, y: origin.y + direction[1] * len, z: origin.z + direction[2] * len,
        order: a.order, axis: i, born: flush, alive: true, radius: pipe * 0.08, foliage: 1 });
      rest.push({ dx: direction[0], dy: direction[1], dz: direction[2], length: len, set: 0, died: 0 });
      const at = nodes[a.tip];
      let heightGate = options.singleStem ? Math.max(1.3716, size.crownBase) : 0;
      if (shrub) heightGate = 0;
      const budLimit = carryingCapacity - (a.order === 0 ? 0 : a.order === 1 ? 16 : 38);
      if (at.y < heightGate || a.order >= 4 || at.y < 0.03 * H || active >= budLimit) continue;
      const firstLateral = fork && umbrella ? forkHeight : Math.max(step * (conifer ? 1.45 : 0.74), size.crownBase * 0.53);
      const inYouth = at.y < firstLateral;
      if (a.order === 0 && inYouth && !shrub) continue;
      const mainFork = a.parent < 0 && at.y >= forkHeight && a.units >= 3;
      const repeatedFork = a.upright && a.order > 0 && a.order < (sp.forkSplits ?? 0) &&
        a.units >= 3 && at.y >= 0.42 * H && a.light > 0.4;
      const takeover = fork && (mainFork || repeatedFork);
      const whorl = conifer && a.order === 0;
      const paired = !conifer && sp.phyllotaxis === "opposite";
      let chance = 0.26 + 0.54 * sp.branchiness;
      if (a.order === 0) chance = 0.60 + 0.35 * sp.branchiness;
      chance *= clamp(0.32 + 0.83 * a.light - 0.47 * woodyShade, 0.1, 1);
      // Distal growth in pines leaves bare ascending arms under the umbrella.
      // Vigorous replacement leaders reiterate before their fine shoots fill in.
      if (umbrella && a.upright && a.order > 0 && !takeover && a.units < 3) continue;
      if (!takeover && !whorl && !rng.chance(chance)) {
        if (!conifer && a.order < 3 && dormant.length < 48 && rng.chance(0.25)) {
          dormant.push({ node: a.tip, axis: i, light: a.light, heading: sideHeading(a, sp, at, size, 0, 1, rng, false) });
        }
        continue;
      }
      const count = takeover ? (mainFork ? clamp(sp.forkStems ?? 2, 2, 4) : 2)
        : whorl ? clamp(Math.round(sp.whorl), 2, 10) : paired ? 2 : 1;
      for (let b = 0; b < count && active < budLimit; b++) {
        const dir = sideHeading(a, sp, at, size, b, count, rng, takeover);
        const shade = site ? closedness(site, dir[0], dir[2]) * low : 0;
        if (!takeover && rng.chance(0.05 + 0.72 * shade + 0.15 * (1 - a.light))) continue;
        const strength = takeover ? rng.range(1.0, 1.30) : rng.range(0.80, 1.20) * (1 - 0.12 * sp.leader);
        axes.push(newAxis(i, a.tip, a.order + 1, dir, strength, takeover, rng));
        active++;
      }
      if (takeover) {
        a.active = false;
        active--;
      }
    }
    settle(nodes, rest, axes, sp, flush, pipe);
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
