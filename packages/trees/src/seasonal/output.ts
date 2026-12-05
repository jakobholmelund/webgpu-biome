import { habitAt } from "../age.ts";
import { breastHeight, flareHeight, FOOT_CUTS } from "../grow.ts";
import { Random } from "../random.ts";
import { growWeepingShoots } from "./weeping-shoots.ts";
import { nestedPine } from "./nested-pine.ts";
import { fitBranchClearance } from "./clearance.ts";
import { coniferSpireRange, refineConiferCrown } from "./conifers.ts";
import { balanceBranchTaper, easeScaffoldBends } from "./taper.ts";
import type { TreeSpecies } from "../species.ts";
import type { Stand } from "../stand.ts";
import type { Clumps, GrownTree, Skeleton, TreeSize } from "../tree.ts";
import { bearsLeafySpurs, isWhorledConifer, type SeasonalGrowthOptions, type SeasonalSkeleton } from "./types.ts";

/** The simulation keeps old IDs forever. The render mesh contains only wood still attached to the tree. */
function standingWood(growth: SeasonalSkeleton): SeasonalSkeleton {
  if (!growth.nodes.some(node => node.shed)) return growth;
  const nodes: SeasonalSkeleton["nodes"] = [];
  const remap = new Int32Array(growth.nodes.length).fill(-1);
  for (let i = 0; i < growth.nodes.length; i++) {
    const n = growth.nodes[i];
    const parent = n.parent < 0 ? -1 : remap[n.parent];
    if (n.shed || (n.parent >= 0 && parent < 0)) continue;
    remap[i] = nodes.length;
    nodes.push({ ...n, parent });
  }
  return { nodes, flushes: growth.flushes };
}

interface LeafSite {
  node: number;
  radius: number;
  priority: number;
}

/** A site belongs to a particular flush's living shoot. Dead wood never acquires leaves at mesh time. */
function leafSites(sp: TreeSpecies, size: TreeSize, seed: number, { nodes, flushes }: SeasonalSkeleton): LeafSite[] {
  const rng = new Random(seed);
  const children = new Uint16Array(nodes.length);
  let top = 0;
  for (const n of nodes) {
    if (n.alive && n.parent >= 0) children[n.parent]++;
    top = Math.max(top, n.y);
  }
  const boughPine = sp.leafKind === "pine" && sp.architecture === "broadleaf";
  const annualExtension = Math.max(0.001, top / Math.max(1, flushes));
  const depth = size.height - size.crownBase;
  const sprayRadius = Math.min(0.5 * sp.clumpSize * Math.sqrt(size.height / sp.height), 0.20 * size.crownRadius, 0.16 * depth);
  const sites: LeafSite[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.parent < 0 || !n.alive || n.foliage <= 0) continue;
    const vigor = Math.min(1, n.foliage);
    const variation = 1 + rng.range(-0.7, 0.9) * sp.clumpSpread;
    let spread = 0.63 + 0.55 * vigor;
    if (boughPine) {
      // A short shaded shoot carries a small brush. A longer shoot with retained needles
      // carries a wider spray; overlapping sprays build a pine's pad along its own bough.
      const p = nodes[n.parent];
      const extension = Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z);
      spread = 0.32 + 0.46 * vigor + 0.44 * Math.min(1.4, extension / annualExtension);
    }
    const radius = Math.min(0.25 * size.crownRadius, 0.20 * depth, sprayRadius * variation * spread);
    // A terminal claims its patch ahead of older leaves underneath it. Variation avoids level bands
    // when several whorls or the ends of opposite shoots unfurl in the same flush.
    const priority = 0.45 * vigor + 0.20 * Number(children[i] === 0) + 0.35 * rng.next();
    sites.push({ node: i, radius, priority });
  }
  return sites;
}

/** One scale up the skeleton preserves the height of every fork. A measured crown base describes
 * the lowest leaves. Raising a bent bough's attachment to satisfy that measurement creates a pole. */
function surveyFit(size: TreeSize, { nodes }: SeasonalSkeleton, sites: LeafSite[], keepLowLimbs: boolean, stand?: Stand) {
  let rawTop = 0.001;
  for (const n of nodes) rawTop = Math.max(rawTop, n.y);
  let up = size.height / rawTop;
  for (const s of sites) {
    const y = nodes[s.node].y;
    if (y > 0) up = Math.min(up, (size.height - s.radius) / y);
  }

  // Enclosure on all sides lifts the live crown. An edge tree keeps leaves on its open-facing limbs.
  const shelter = stand ? Math.min(1, Math.max(0, stand.enclosure - stand.lopsided)) : 0;
  const floor = size.crownBase + 0.34 * shelter * shelter * (size.height - size.crownBase);
  const eligible = sites.filter(s => nodes[s.node].y * up - 0.50 * s.radius >= floor);
  // A very short stage or a storm-damaged leader can have just one surviving flush under the
  // survey line. Keep its highest living shoot in that case.
  if (!eligible.length && sites.length) {
    const highest = sites.reduce((a, b) => nodes[a.node].y >= nodes[b.node].y ? a : b);
    eligible.push(highest);
  }
  let across = Infinity;
  const wood = new Uint8Array(nodes.length);
  for (const s of eligible) {
    wood[s.node] = 1;
    const n = nodes[s.node];
    const reach = Math.hypot(n.x, n.z);
    if (reach > 0.001) across = Math.min(across, (size.crownRadius - s.radius) / reach);
  }
  // The spindly side shoots below the live crown would otherwise hang there denuded by survey
  // fitting. Carry only a short butt of a failed limb; older deadwood elsewhere remains visible.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    // A living hardwood bough can dip below the first leaves. Follow its primary
    // and secondary wood to their ends instead of clipping it to a thick stump.
    if (n.order === 0 || n.y * up >= floor || (keepLowLimbs && n.alive && n.order <= 2)) wood[i] = 1;
    if (wood[i] && n.parent >= 0) wood[n.parent] = 1;
  }
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.order === 1 && n.parent >= 0 && nodes[n.parent].order === 0) wood[i] = 1;
    if (!wood[i]) continue;
    const reach = Math.hypot(n.x, n.z);
    if (reach > 0.001) across = Math.min(across, size.crownRadius / reach);
  }
  // A seedling which has only its leader should still be an upright shoot.
  across = Math.min(across, 5 * up);
  return { across, up, wood, eligible, floor, sites };
}

interface WoodPoint { parent: number; order: number; x: number; y: number; z: number; radius: number }

// Resolve a leafy extension into successive internodes. The terminal bud stays at the
// fitted foliage site. Shorter shoots leave older nodes along its length.
function hardwoodSprig(wood: WoodPoint[], end: WoodPoint, size: TreeSize, sp: TreeSpecies, rng: Random): number {
  const start = wood[end.parent];
  const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
  const span = Math.hypot(dx, dy, dz);
  if (span < 0.18 || !rng.chance(0.53 + 0.40 * sp.branchiness)) return wood.push(end) - 1;
  const az = Math.atan2(dz, dx), pitch = Math.atan2(dy, Math.hypot(dx, dz));
  const lean = rng.range(-0.08, 0.08) * span;
  const side = rng.chance(0.5) ? 1 : -1;
  const split = rng.range(0.38, 0.64);
  const fork = wood.push({ parent: end.parent, order: end.order, radius: end.radius,
    x: start.x + split * dx - Math.sin(az) * lean, y: start.y + split * dy,
    z: start.z + split * dz + Math.cos(az) * lean }) - 1;
  end.parent = fork;
  const terminal = wood.push(end) - 1;
  const add = (parent: number, order: number, length: number, heading: number, incline: number) => {
    const base = wood[parent], reach = length * Math.cos(incline);
    const x = base.x + reach * Math.cos(heading), y = base.y + length * Math.sin(incline), z = base.z + reach * Math.sin(heading);
    if (y < size.crownBase || y > size.height || Math.hypot(x, z) > size.crownRadius) return -1;
    return wood.push({ parent, order, x, y, z, radius: Math.min(end.radius, length * 0.008) }) - 1;
  };
  const divergence = Math.max(0.45, Math.min(1.10, sp.branchAngle * Math.PI / 180));
  const heading = az + side * divergence * rng.range(0.58, 1.14);
  const incline = 0.62 * pitch + rng.range(-0.24, 0.53) - 0.35 * (sp.weep ?? 0);
  const lateral = add(fork, end.order + 1, span * rng.range(0.31, 0.55), heading, incline);
  if (lateral >= 0 && span > 0.45 && rng.chance(0.23 + 0.47 * sp.branchiness)) {
    add(lateral, end.order + 1, span * rng.range(0.25, 0.50), heading + side * rng.range(-0.25, 0.31), incline + rng.range(-0.12, 0.18));
    add(lateral, end.order + 2, span * rng.range(0.20, 0.40), heading - side * divergence, incline + rng.range(-0.22, 0.37));
  }
  return terminal;
}

// Aggregate the wood needed to carry the length of each living spray back through
// its forks. Work in fitted metres: a metre of twig needs more support than a bud.
function supportLeafyTwigs(sk: Skeleton, leaves: readonly LeafSite[], size: TreeSize, pine = false): void {
  const area = new Float64Array(sk.count);
  for (const s of leaves) area[s.node] = Math.max(area[s.node], (0.007 * s.radius) ** 2);
  // The annual growth model already sizes scaffold limbs. Limit this correction
  // to small wood and ease into that limit without a run of equal-diameter joints.
  const maxRadius = Math.min(pine ? 0.014 : 0.045, size.trunkRadius * 0.15);
  for (let i = sk.count - 1; i > 0; i--) {
    const parent = sk.parent[i];
    if (parent < 0 || sk.order[i] === 0) continue;
    const reach = Math.hypot(sk.x[i] - sk.x[parent], sk.y[i] - sk.y[parent], sk.z[i] - sk.z[parent]);
    const tip = Math.sqrt(area[i]);
    sk.radius[i] = Math.max(sk.radius[i], tip / Math.hypot(1, tip / maxRadius));
    const base = Math.min(maxRadius, tip + 0.013 * reach);
    area[parent] += base * base;
  }
  for (let i = sk.count - 1; i > 0; i--) {
    const parent = sk.parent[i];
    if (parent >= 0 && sk.order[i] > 0 && sk.radius[i] > sk.radius[parent]) {
      sk.radius[parent] = sk.radius[i];
    }
  }
}

/** Distal buds break into space beside the live shoot. Keep the mature scaffold bare between flushes. */
function pineLaterals(wood: WoodPoint[], leaves: LeafSite[], size: TreeSize, sp: TreeSpecies, seed: number, floor: number, upperBuds = false): void {
  const multiple = sp.shootFlushes === "multiple";
  const depth = size.height - size.crownBase;
  const spacing = Math.max(0.04, Math.min(sp.clumpSize * Math.sqrt(size.height / sp.height) * 0.72, depth * 0.27, size.crownRadius * 0.25));
  const pocketSize = upperBuds ? 0.72 * spacing : spacing;
  const cell = (x: number, y: number, z: number) => `${Math.round(x / pocketSize)},${Math.round(y / pocketSize)},${Math.round(z / pocketSize)}`;
  const occupied = new Set<string>();
  let massX = 0, massZ = 0;
  for (const s of leaves) {
    const n = wood[s.node];
    occupied.add(cell(n.x, n.y, n.z));
    massX += n.x * s.radius ** 2;
    massZ += n.z * s.radius ** 2;
  }
  const buds = new Set<number>();
  const rng = new Random(seed);
  const aspect = Math.atan2(massZ, massX);
  const budget = multiple ? 135 : Math.round(42 * Math.min(1, (1 - sp.openness) / 0.55));
  // The boughs that already sustained long living shoots have more buds for the next flush.
  const candidates = [...leaves].sort((a, b) => b.priority - a.priority);
  for (const s of candidates) {
    if (buds.size >= budget) break;
    // Follow a green tip back to the previous short length of wood. Its lateral
    // buds can fill a gap beside the bough, behind its densely branched tip.
    let node = s.node;
    if (upperBuds) {
      for (let k = 0; k < 3 && wood[node].parent >= 0; k++) {
        const parent = wood[node].parent;
        if (wood[parent].order < 2 || wood[parent].radius > 0.08) break;
        node = parent;
      }
    }
    const n = wood[node], p = wood[n.parent];
    if (!p || n.order < 2 || p.order < 1 || buds.has(n.parent)) continue;
    const reach = Math.hypot(p.x, p.z);
    if (upperBuds ? p.y < floor + 0.48 * (size.height - floor)
      : reach < 0.28 * size.crownRadius || p.y < floor) continue;
    const az = Math.atan2(n.z - p.z, n.x - p.x);
    const exposure = 0.5 + 0.5 * Math.cos(Math.atan2(p.z, p.x) - aspect);
    const outer = Math.min(1, reach / (0.7 * size.crownRadius));
    // The youngest shoots near the apex have shorter laterals. An umbrella crown
    // keeps long laterals up at its roof, where most of its foliage is carried.
    const headroom = Math.min(1, Math.max(0, (size.height - p.y) / (0.64 * depth)));
    const taper = Math.max(0, 1 - 2 * (sp.canopyLift ?? 0)) * (multiple ? 1 : 0.56);
    const apex = 1 - (1 - headroom * headroom) * taper;
    const extension = (0.20 + 0.80 * apex) * spacing * rng.range(1.05, 1.90) * (multiple ? 1.55 : 1.06);
    const length = Math.min(0.27 * size.crownRadius, extension * (0.71 + 0.29 * outer) * (0.74 + 0.45 * exposure));
    if (rng.next() > 0.46 + 0.54 * exposure) continue;
    const firstSide = rng.chance(0.5) ? 1 : -1;
    for (const side of [firstSide, -firstSide]) {
      const turn = az + side * rng.range(0.72, 1.45);
      const slope = upperBuds ? rng.range(0.12, 0.72) : rng.range(-0.34, 0.31);
      const x = p.x + length * Math.cos(turn), z = p.z + length * Math.sin(turn);
      const y = p.y + length * slope;
      const tipReach = Math.hypot(x, z);
      if (y < size.crownBase + 0.62 * depth && tipReach < 0.32 * size.crownRadius) continue;
      const pocket = cell(x, y, z);
      if (occupied.has(pocket)) continue;
      const room = Math.min(size.height - y, size.crownRadius - tipReach, 2 * (y - floor));
      const radius = Math.min(room, spacing * (0.50 + 0.50 * apex) * (multiple ? 0.92 : 0.71) * (0.65 + 0.56 * exposure) * rng.range(0.83, 1.18));
      if (radius < 0.37 * spacing) continue;
      const order = p.order + 1;
      // A small ascending tip on a spur that initially follows its supporting branch.
      wood.push({ parent: n.parent, order, x: 0.5 * (p.x + x) + 0.12 * (n.x - p.x),
        z: 0.5 * (p.z + z) + 0.12 * (n.z - p.z), y: Math.max(0, 0.5 * (p.y + y) - 0.10 * length), radius: Math.min(0.46 * p.radius, 0.008 * length) });
      leaves.push({ node: wood.length, radius, priority: s.priority * (0.80 + 0.15 * exposure) });
      wood.push({ parent: wood.length - 1, order, x, y, z, radius: Math.min(0.21 * p.radius, 0.0025 * length) });
      occupied.add(pocket);
      buds.add(n.parent);
      break;
    }
  }
}

/** Resolve the occupied outer end of a pine bough into woody laterals at different insertions. */
function pineBranchlets(wood: WoodPoint[], leaves: LeafSite[], size: TreeSize, floor: number, seed: number, repeatedFlush: boolean): void {
  const rng = new Random(seed ^ 0x4f7aa51);
  const hosts: LeafSite[] = [];
  const sites = [...leaves].sort((a, b) => b.priority - a.priority);
  for (const site of sites) {
    const n = wood[site.node], p = wood[n.parent];
    const span = site.radius;
    site.radius *= 0.68;
    if (!p || n.order < 2 || span < 0.24 || hosts.length >= (repeatedFlush ? 265 : 190)) continue;
    if (hosts.some(other => {
      const q = wood[other.node];
      return Math.hypot(n.x - q.x, n.y - q.y, n.z - q.z) < 0.58 * (span + other.radius);
    })) continue;
    hosts.push({ ...site, radius: span });
    const bearing = Math.atan2(n.z - p.z + 0.09 * n.z / size.crownRadius, n.x - p.x + 0.09 * n.x / size.crownRadius);
    const slope = (n.y - p.y) / (0.10 + Math.hypot(n.x - p.x, n.z - p.z));
    const pitch = Math.atan(0.28 * slope) + rng.range(-0.10, 0.23);
    const extend = (parent: number, angle: number, rise: number, length: number, side: boolean) => {
      const base = wood[parent], horizontal = length * Math.cos(rise);
      const x = base.x + horizontal * Math.cos(angle), z = base.z + horizontal * Math.sin(angle);
      const y = base.y + length * Math.sin(rise);
      const room = Math.min(size.height - y, size.crownRadius - Math.hypot(x, z), 2 * (y - floor));
      if (room < 0.10 * span) return -1;
      const node = wood.length;
      wood.push({ parent, x, y, z, order: base.order + Number(side),
        radius: Math.min(0.014, base.radius * (side ? 0.49 : 0.71), length * 0.012) });
      leaves.push({ node, radius: Math.min(room, span * rng.range(0.38, 0.63)), priority: site.priority * rng.range(0.85, 1.12) });
      return node;
    };
    const axis = extend(site.node, bearing, pitch, span * rng.range(0.34, 0.57), false);
    if (axis < 0) continue;
    const side = rng.chance(0.5) ? 1 : -1;
    extend(site.node, bearing + side * rng.range(0.67, 1.28), pitch + rng.range(-0.22, 0.35), span * rng.range(0.69, 1.08), true);
    const lateral = extend(axis, bearing - side * rng.range(0.60, 1.22), pitch + rng.range(-0.18, 0.45), span * rng.range(0.55, 0.91), true);
    const leader = extend(axis, bearing + rng.range(-0.44, 0.44), pitch + rng.range(0.08, 0.49), span * rng.range(0.49, 0.86), false);
    if (repeatedFlush) {
      // Vigorous recent shoots can break bud again. The sheltered inner crown
      // retains short, unbranched tips among the compound sprays on the rim.
      const height = (n.y - floor) / Math.max(0.1, size.height - floor);
      const exposure = Math.min(1, 0.75 * height + 0.55 * Math.hypot(n.x, n.z) / size.crownRadius);
      for (const tip of [leader, lateral]) {
        if (tip < 0 || !rng.chance(exposure * (tip === leader ? 1 : 0.72))) continue;
        const shoot = wood[tip], base = wood[shoot.parent];
        const az = Math.atan2(shoot.z - base.z, shoot.x - base.x);
        const tilt = Math.atan2(shoot.y - base.y, Math.hypot(shoot.x - base.x, shoot.z - base.z));
        const reach = span * rng.range(0.28, 0.58);
        const fork = extend(tip, az + rng.range(-0.25, 0.25), tilt, 0.7 * reach, false);
        if (fork < 0) continue;
        extend(fork, az + side * rng.range(0.48, 1.1), tilt + rng.range(-0.2, 0.25), reach, true);
        extend(fork, az - side * rng.range(0.12, 0.42), tilt + rng.range(0.05, 0.32), reach * rng.range(0.72, 1.15), false);
      }
    }
  }
}

function buildSkeleton(wood: readonly WoodPoint[], size: TreeSize, sp: TreeSpecies, bh: number, hf: number) {
  const count = wood.length;
  const sk: Skeleton = {
    count, x: new Float32Array(count), y: new Float32Array(count), z: new Float32Array(count),
    radius: new Float32Array(count), parent: new Int32Array(count), order: new Uint8Array(count),
    along: new Float32Array(count), limb: new Int32Array(count),
  };
  const flare = new Float32Array(count);
  let areaAtBreast = 0;
  for (let i = 0; i < count; i++) {
    const n = wood[i];
    const p = n.parent;
    const f = n.order === 0 ? 1 + (0.30 + 0.35 * (sp.buttress ?? 0)) * Math.exp(-n.y / hf) : 1;
    flare[i] = f;
    sk.x[i] = n.x;
    sk.y[i] = n.y;
    sk.z[i] = n.z;
    sk.parent[i] = p;
    sk.order[i] = n.order;
    sk.radius[i] = n.radius * f;
    if (p >= 0 && n.order === 0 && wood[p].y < bh && n.y >= bh) {
      const t = (bh - wood[p].y) / (n.y - wood[p].y);
      const rb = sk.radius[p] + t * (sk.radius[i] - sk.radius[p]);
      areaAtBreast += rb * rb;
    }
    if (p < 0) sk.limb[i] = i;
    else {
      sk.along[i] = sk.along[p] + Math.hypot(n.x - wood[p].x, n.y - wood[p].y, n.z - wood[p].z);
      sk.limb[i] = n.order > 0 && wood[p].order === 0 ? i : sk.limb[p];
    }
  }
  const scale = areaAtBreast > 0 ? size.trunkRadius / Math.sqrt(areaAtBreast) : 1;
  if (areaAtBreast > 0) for (let i = 0; i < count; i++) sk.radius[i] *= scale;
  return { sk, flare, scale };
}

function fittedWood(sp: TreeSpecies, size: TreeSize, seed: number, growth: SeasonalSkeleton, fit: ReturnType<typeof surveyFit>, options: SeasonalGrowthOptions, stand?: Stand) {
  const wood: WoodPoint[] = [];
  const index = new Int32Array(growth.nodes.length).fill(-1);
  const bh = breastHeight(size);
  const hf = flareHeight(size, sp.buttress);
  const hostFoot = options.footStems !== undefined || options.singleStem;
  const whorledConifer = isWhorledConifer(sp) && options.whorledConifers !== false;
  const cuts = [...(hostFoot ? FOOT_CUTS : [0.25 * hf, 0.65 * hf, 1.5 * hf]), bh];
  if (whorledConifer) {
    let rawLeaderTop = 0;
    for (let i = 0; i < growth.nodes.length; i++) {
      if (fit.wood[i] && growth.nodes[i].order === 0) rawLeaderTop = Math.max(rawLeaderTop, growth.nodes[i].y * fit.up);
    }
    const { spireFrom, spireTop } = coniferSpireRange(size, sp, fit.floor, rawLeaderTop);
    const steps = 8;
    for (let s = 0; s < steps; s++) cuts.push(spireFrom + ((spireTop - spireFrom) * s) / steps);
  }
  cuts.sort((a, b) => a - b);
  for (let i = 0; i < growth.nodes.length; i++) {
    if (!fit.wood[i]) continue;
    const n = growth.nodes[i];
    let parent = n.parent < 0 ? -1 : index[n.parent];
    const y = n.y * fit.up;
    const x = n.x * fit.across;
    const z = n.z * fit.across;
    const straight = !!options.singleStem && n.order === 0 && y <= Math.max(size.crownBase, 1.3716);
    const end = { parent, order: n.order, x: straight ? 0 : x, y, z: straight ? 0 : z, radius: n.radius };
    if (parent >= 0 && n.order === 0 && wood[parent].order === 0) {
      const start = wood[parent];
      for (const cut of cuts) {
        if (cut <= wood[parent].y + 1e-5 || cut >= y - 1e-5) continue;
        const t = (cut - start.y) / (y - start.y);
        const upright = options.singleStem && cut <= Math.max(size.crownBase, 1.3716);
        wood.push({ parent, order: 0, x: upright ? 0 : start.x + t * (end.x - start.x), y: cut,
          z: upright ? 0 : start.z + t * (end.z - start.z), radius: start.radius + t * (end.radius - start.radius) });
        parent = wood.length - 1;
      }
    }
    end.parent = parent;
    index[i] = wood.length;
    wood.push(end);
  }

  // The wood budget models a whole flush with one segment, including its leaf mass. The live end
  // of that segment is a millimetre-scale twig, even when its parent must support a full spray.
  const beyond = new Float32Array(wood.length);
  const living = new Uint8Array(wood.length);
  for (const s of fit.eligible) living[index[s.node]] = 1;
  for (let i = wood.length - 1; i >= 0; i--) {
    const n = wood[i], p = wood[n.parent];
    if (n.parent < 0) continue;
    living[n.parent] |= living[i];
    beyond[n.parent] = Math.max(beyond[n.parent], beyond[i] + Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z));
    if (!living[i] || n.order === 0) continue;
    const tapered = Math.min(1, beyond[i] / Math.max(0.04, 0.10 * size.height));
    const tipRadius = Math.min(n.radius, 0.002 + 0.0015 * sp.clumpSize);
    n.radius = tipRadius + (n.radius - tipRadius) * (tapered * (2 - tapered));
  }

  // Resolve the terminal flush into small woody leaf-bearing shoots. The cards can follow
  // these actual twig ends in summer, and the same forks stay visible on a bare tree in winter.
  const tips = fit.eligible.filter(s => beyond[index[s.node]] === 0).sort((a, b) => b.priority - a.priority);
  const leaves = fit.eligible.map(s => ({ ...s, node: index[s.node] }));
  const broadleaf = bearsLeafySpurs(sp);
  const pine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const repeatFlush = sp.shootFlushes === "multiple";
  const nested = pine && repeatFlush && options.pineFoliage === "nested" && !hostFoot
    && nestedPine(wood, leaves, size, fit.floor, seed);
  const weepingNarrow = sp.architecture === "broadleaf" && sp.leafKind === "narrow" && (sp.weep ?? 0) >= 0.65;
  const pendulousMode = options.pendulousShoots === undefined ? (weepingNarrow ? "outer-whips" : false) : options.pendulousShoots;
  const pendulous = !!pendulousMode && weepingNarrow && growWeepingShoots(wood, leaves, size, fit.floor, seed, sp, pendulousMode);
  const rng = new Random(seed);
  const spurRng = new Random(seed ^ 0x317c0a1);
  for (const site of nested || pendulous || whorledConifer ? [] : tips.slice(0, 280)) {
    const i = index[site.node], n = wood[i], p = wood[n.parent];
    if (!p || n.order === 0) continue;
    const dx = n.x - p.x, dy = n.y - p.y, dz = n.z - p.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) continue;
    const heading = Math.atan2(dz, dx), pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const paired = sp.phyllotaxis === "opposite" || sp.architecture === "conifer";
    const sides = paired || rng.chance(0.45 + 0.25 * sp.branchiness) ? 2 : 1;
    const sign = rng.chance(0.5) ? 1 : -1;
    for (let side = 0; side < sides; side++) {
      const length = broadleaf ? Math.min(0.10 * size.height, site.radius * rng.range(0.85, 1.9)) :
        Math.min(site.radius * rng.range(0.37, 0.75), len * rng.range(0.48, 1.2));
      const az = heading + sign * (side ? -1 : 1) * rng.range(0.42, 1.1);
      const incline = 0.64 * pitch + rng.range(-0.18, 0.48) - 0.72 * (sp.weep ?? sp.sprayHang ?? 0);
      const horizontal = Math.cos(incline) * length;
      const end = { parent: i, order: n.order + 1, x: n.x + horizontal * Math.cos(az), y: n.y + length * Math.sin(incline),
        z: n.z + horizontal * Math.sin(az), radius: n.radius * rng.range(0.28, 0.48) };
      if (broadleaf) {
        // A canopy shoot bears leaves on its lateral spur as well as its leading bud.
        // Reduce the foliage at the measured rim; the spur needs room within the crown.
        const room = Math.min(size.height - end.y, size.crownRadius - Math.hypot(end.x, end.z), 2 * (end.y - size.crownBase));
        if (room < 0.22 * site.radius) continue;
        const radius = Math.min(room, site.radius * rng.range(0.60, 0.93));
        const node = hardwoodSprig(wood, end, size, sp, spurRng);
        leaves.push({ node, radius, priority: site.priority * rng.range(0.83, 1.12) });
        continue;
      }
      if (pine) {
        // The last flush carries lateral brushes on actual twig ends. The more vigorous
        // shoots of Aleppo pine can break bud repeatedly in one growing season.
        const vigor = Math.min(1, growth.nodes[site.node].foliage);
        const room = Math.min(size.height - end.y, size.crownRadius - Math.hypot(end.x, end.z), 2 * (end.y - fit.floor));
        const fraction = (repeatFlush ? 0.70 : 0.43) + 0.30 * vigor;
        const radius = Math.min(room, site.radius * fraction);
        if (radius > 0.25 * site.radius) leaves.push({ node: wood.length, radius, priority: site.priority * (0.68 + 0.30 * vigor) });
      }
      wood.push(end);
    }
  }
  if (pine && !nested) {
    // Taper, bend-ease, and clear crown-pine scaffold trunks before pineLaterals/pineBranchlets attach so branchlet options leave base wood invariant.
    const { sk: baseSk, flare, scale } = buildSkeleton(wood, size, sp, bh, hf);
    const baseTree: GrownTree = {
      size,
      skeleton: baseSk,
      clumps: leafClumps(leaves, baseSk, size),
      forkSections: "areaWeighted",
      buttress: sp.buttress,
      habit: { pads: sp.pads, clusters: sp.clusters, sprayHang: sp.sprayHang },
      singleStem: options.singleStem,
    };
    if (options.balanceTaper !== false) {
      balanceBranchTaper(baseTree.skeleton, bh);
      easeScaffoldBends(baseTree);
    }
    const balancedRadii = baseSk.radius.slice();
    // Account for future leafy-twig support thickening across all crown sites before clearing 3D contacts so branchlet runs keep identical base coordinates.
    const siteLeaves = [...leaves];
    for (const site of fit.sites) {
      const mapped = index[site.node];
      if (mapped >= 0) siteLeaves.push({ ...site, node: mapped });
    }
    supportLeafyTwigs(baseSk, siteLeaves, size, true);
    if (options.branchClearance !== false) fitBranchClearance(baseTree, stand);
    for (let i = 0; i < wood.length; i++) {
      wood[i].x = baseSk.x[i];
      wood[i].y = baseSk.y[i];
      wood[i].z = baseSk.z[i];
      wood[i].radius = balancedRadii[i] / (scale * flare[i]);
    }
    pineLaterals(wood, leaves, size, sp, seed, fit.floor);
    if (options.pineFoliage === "boughs") {
      if (repeatFlush) pineLaterals(wood, leaves, size, sp, seed ^ 0x6373bc, fit.floor, true);
      pineBranchlets(wood, leaves, size, fit.floor, seed, repeatFlush);
    }
  }
  if (pine && options.pineFoliage === "boughs" && !repeatFlush) {
    // A live terminal just inside the measured crown can carry a smaller brush.
    // Omitting its entire spray left even long, structurally sound boughs naked.
    const retained = new Set(fit.eligible.map(site => site.node));
    for (const site of fit.sites) {
      const node = index[site.node];
      if (node < 0 || retained.has(site.node)) continue;
      const n = wood[node];
      const radius = Math.min(site.radius, 2 * (n.y - fit.floor), size.height - n.y, size.crownRadius - Math.hypot(n.x, n.z));
      if (radius > 0.04) leaves.push({ node, radius, priority: site.priority });
    }
  }
  const spireFrom = whorledConifer ? refineConiferCrown(wood, leaves, size, sp, fit.floor, seed).spireFrom : undefined;
  const { sk } = buildSkeleton(wood, size, sp, bh, hf);
  if (broadleaf || whorledConifer || (pine && options.pineFoliage === "boughs")) supportLeafyTwigs(sk, leaves, size, pine);
  const branchlets = pine && (options.pineFoliage === "boughs" || nested);
  return { sk, leaves, branchlets, pendulous, pendulousMode, spireFrom };
}

/** Keep the tips defining the skyline and the low canopy. Competing nearby sites share one spray. */
function thinSites(sites: LeafSite[], wood: Skeleton, sp: TreeSpecies, size: TreeSize, floor: number, branchlets: boolean, coniferSpireFrom?: number): LeafSite[] {
  if (!sites.length) return [];
  const extrema = [sites[0], sites[0], sites[0]];
  const extent = (site: LeafSite) => [wood.y[site.node] + site.radius, site.radius - wood.y[site.node], Math.hypot(wood.x[site.node], wood.z[site.node]) + site.radius];
  const extremes = extent(sites[0]);
  for (const s of sites) {
    const distances = extent(s);
    for (let k = 0; k < extremes.length; k++) if (distances[k] > extremes[k]) {
      extrema[k] = s;
      extremes[k] = distances[k];
    }
  }
  const preferred = new Set(extrema);
  if (coniferSpireFrom !== undefined) {
    for (const s of sites) {
      if (wood.order[s.node] === 0 && wood.y[s.node] >= coniferSpireFrom - 1e-4) preferred.add(s);
    }
  }
  // Keep a living terminal on long, otherwise bare runs of stone-pine wood.
  // Two nearby tips may be carried by entirely different main limbs.
  if (branchlets && sp.shootFlushes !== "multiple") {
    const covered = new Uint8Array(wood.count);
    const last = new Float32Array(wood.count);
    const mark = (node: number) => {
      for (let i = node; i >= 0 && !covered[i]; i = wood.parent[i]) covered[i] = 1;
    };
    for (const s of preferred) mark(s.node);
    const gap = Math.max(0.30, Math.min(1.15, size.height * 0.07));
    while (preferred.size < 250) {
      for (let i = 0; i < wood.count; i++) {
        const parent = wood.parent[i];
        last[i] = covered[i] || parent < 0 ? wood.along[i] : last[parent];
      }
      let best: LeafSite | undefined, length = gap;
      for (const site of sites) {
        const reach = wood.along[site.node] - last[site.node];
        if (reach > length) {
          best = site;
          length = reach;
        }
      }
      if (!best) break;
      preferred.add(best);
      mark(best.node);
    }
  }
  sites.sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)) || b.priority - a.priority || a.node - b.node);
  const kept: LeafSite[] = [];
  const broadleaf = bearsLeafySpurs(sp);
  const pine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const whorledConifer = coniferSpireFrom !== undefined;
  const shareArea = broadleaf || pine || whorledConifer;
  const area: number[] = [];
  const repeatFlush = pine && sp.shootFlushes === "multiple";
  const pineSpacing = repeatFlush ? 0.72 : 0.91;
  const gap = whorledConifer ? 0.19 + 0.12 * sp.openness : (0.43 + 0.22 * sp.openness) * (broadleaf ? 0.78 : pine ? pineSpacing : 1);
  const juvenileScale = (whorledConifer || pine) && size.height < sp.height * 0.9
    ? Math.max(0.30, Math.min(1, 0.28 + 0.72 * Math.sqrt(size.height / Math.max(0.1, sp.height))))
    : 1;
  const baseBudget = pine && branchlets ? (repeatFlush ? 560 : 330) : whorledConifer ? Math.round(215 + 45 * (1 - sp.openness)) : Math.round(180 + 60 * (1 - sp.openness));
  const budget = Math.max(24, Math.round(baseBudget * juvenileScale));
  // First allocate a representative to each occupied volume of a hardwood crown. Otherwise
  // a mass of bright terminal buds can spend the entire budget on the highest two branches.
  let ordered = sites;
  if ((broadleaf || whorledConifer || (repeatFlush && branchlets)) && sites.length > budget) {
    const pockets = new Set<string>();
    const representatives: LeafSite[] = [], others: LeafSite[] = [];
    const span = 1.35 * Math.cbrt(size.crownRadius ** 2 * (size.height - floor) / budget);
    for (const s of sites) {
      const i = s.node;
      const cell = `${Math.floor(wood.x[i] / span)},${Math.floor(wood.y[i] / span)},${Math.floor(wood.z[i] / span)}`;
      if (!pockets.has(cell) || preferred.has(s)) representatives.push(s);
      else others.push(s);
      pockets.add(cell);
    }
    ordered = [...representatives, ...others];
  }
  for (const s of ordered) {
    const i = s.node;
    // At the budget limit an adjacent hardwood shoot shares its nearest spray out to three spacings.
    let nearest = -1, best = broadleaf && kept.length === budget ? 9 : 1;
    if (!preferred.has(s)) {
      for (let g = 0; g < kept.length; g++) {
        const k = kept[g], j = k.node;
        const d = gap * (s.radius + k.radius);
        const distance2 = (wood.x[i] - wood.x[j]) ** 2 + (wood.y[i] - wood.y[j]) ** 2 + (wood.z[i] - wood.z[j]) ** 2;
        if (distance2 >= best * d * d) continue;
        nearest = g;
        if (!shareArea) break;
        best = distance2 / (d * d);
      }
    }
    if (nearest >= 0) {
      // Fine shoots in the same pocket contribute leaves even when one draw clump represents
      // them all. Closely packed sprays overlap in projection; keep some of each one's area.
      if (shareArea) area[nearest] += s.radius * s.radius * (best < 1 ? 0.60 + 0.40 * best : 1 / Math.sqrt(best));
    } else if (kept.length < budget) {
      kept.push(s);
      if (shareArea) area.push(s.radius * s.radius);
      if (!shareArea && kept.length === budget) break;
    }
  }
  if (shareArea) {
    // An extra flush on a vigorous pine shoot fills more of its local pocket.
    // The fit still leaves each pocket inside its measured crown.
    const maximumExpansion = repeatFlush ? 1.66 : pine ? 1.32 : whorledConifer ? 1.25 : 1.95;
    for (let g = 0; g < kept.length; g++) {
      const s = kept[g], i = s.node;
      const room = Math.min(size.height - wood.y[i], size.crownRadius - Math.hypot(wood.x[i], wood.z[i]),
        2 * (wood.y[i] - (pine ? floor : size.crownBase)));
      s.radius = Math.max(s.radius, Math.min(maximumExpansion * s.radius, room, Math.sqrt(area[g])));
    }
  }
  return kept.sort((a, b) => a.node - b.node);
}

function leafClumps(sites: LeafSite[], sk: Skeleton, size: TreeSize): Clumps {
  const count = sites.length;
  const cl: Clumps = { count, node: new Int32Array(count), x: new Float32Array(count), y: new Float32Array(count), z: new Float32Array(count),
    radius: new Float32Array(count), nx: new Float32Array(count), ny: new Float32Array(count), nz: new Float32Array(count),
    tx: new Float32Array(count), ty: new Float32Array(count), tz: new Float32Array(count), depth: new Float32Array(count) };
  for (let c = 0; c < count; c++) {
    const { node: i, radius } = sites[c];
    const p = sk.parent[i];
    const dx = sk.x[i] - sk.x[p], dy = sk.y[i] - sk.y[p], dz = sk.z[i] - sk.z[p];
    const length = Math.hypot(dx, dy, dz);
    cl.node[c] = i;
    cl.radius[c] = radius;
    cl.x[c] = sk.x[i];
    cl.y[c] = sk.y[i];
    cl.z[c] = sk.z[i];
    cl.tx[c] = length ? dx / length : 0;
    cl.ty[c] = length ? dy / length : 1;
    cl.tz[c] = length ? dz / length : 0;
    // Local foliage masses have their own lit surfaces. A leaf looking into a gap can face a different
    // direction from one facing away from the trunk, even when they belong to the same bough.
    let nx = sk.x[i] / size.crownRadius + 0.30 * cl.tx[c];
    let ny = 0.48 + (sk.y[i] - size.crownBase) / (size.height - size.crownBase) * 0.42;
    let nz = sk.z[i] / size.crownRadius + 0.30 * cl.tz[c];
    let cover = 0;
    for (const neighbor of sites) {
      if (neighbor.node === i) continue;
      const j = neighbor.node;
      const x = sk.x[i] - sk.x[j], y = sk.y[i] - sk.y[j], z = sk.z[i] - sk.z[j];
      const distance2 = x * x + y * y + z * z;
      const span = 1.65 * (radius + neighbor.radius);
      if (distance2 >= span * span || distance2 < 1e-10) continue;
      const distance = Math.sqrt(distance2);
      const weight = (1 - distance / span) ** 2;
      nx += x / distance * weight;
      ny += y / distance * weight;
      nz += z / distance * weight;
      cover += weight * (y <= 0 ? 1 : 0.35);
    }
    const magnitude = Math.hypot(nx, ny, nz) || 1;
    cl.nx[c] = nx / magnitude;
    cl.ny[c] = ny / magnitude;
    cl.nz[c] = nz / magnitude;
    cl.depth[c] = 1 - Math.exp(-cover);
  }
  return cl;
}

/** Adapt a seasonally grown branch network to the same wood, foliage and wind buffers as other trees. */
export function seasonalTreeOutput(row: TreeSpecies, size: TreeSize, seed: number, growth: SeasonalSkeleton, options: SeasonalGrowthOptions = {}, stand?: Stand): GrownTree {
  const sp = habitAt(row, size);
  const retained = standingWood(growth);
  const sites = leafSites(sp, size, seed, retained);
  const fit = surveyFit(size, retained, sites, bearsLeafySpurs(sp), stand);
  const { sk, leaves, branchlets, pendulous, pendulousMode, spireFrom } = fittedWood(sp, size, seed, retained, fit, options, stand);
  const clumps = leafClumps(pendulous ? leaves : thinSites(leaves, sk, sp, size, fit.floor, branchlets, spireFrom), sk, size);
  const hardwood = sp.architecture === "broadleaf" && sp.leafKind !== "pine";
  const crownPine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const whorledPine = sp.architecture === "conifer" && sp.leafKind === "pine";
  const whorledConifer = isWhorledConifer(sp) && options.whorledConifers !== false;
  const fastigiate = hardwood && !pendulous && sp.branchAngle < 25;
  const useJoinedForks = options.joinedForks ?? ((hardwood && (!pendulous || typeof pendulousMode === "string")) || crownPine);
  const tree: GrownTree = {
    size,
    skeleton: sk,
    clumps,
    forkSections: "areaWeighted",
    ...(useJoinedForks ? { joinedForks: true } : {}),
    buttress: sp.buttress,
    habit: { pads: sp.pads, clusters: sp.clusters, sprayHang: sp.sprayHang },
    singleStem: options.singleStem,
  };
  if ((hardwood && !pendulous) || whorledConifer || whorledPine) {
    if (options.balanceTaper !== false) {
      balanceBranchTaper(tree.skeleton, breastHeight(size));
      if (hardwood) easeScaffoldBends(tree);
    }
    if (options.branchClearance !== false && (sp.branchAngle >= 25 || fastigiate || whorledPine)) {
      fitBranchClearance(tree, stand, fastigiate ? 6 : undefined);
    }
  }
  return tree;
}
