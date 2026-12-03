import { habitAt } from "../age.ts";
import { breastHeight, flareHeight, FOOT_CUTS } from "../grow.ts";
import { Random } from "../random.ts";
import type { TreeSpecies } from "../species.ts";
import type { Stand } from "../stand.ts";
import type { Clumps, GrownTree, Skeleton, TreeSize } from "../tree.ts";
import { bearsLeafySpurs, type SeasonalGrowthOptions, type SeasonalSkeleton } from "./types.ts";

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
function surveyFit(size: TreeSize, { nodes }: SeasonalSkeleton, sites: LeafSite[], stand?: Stand) {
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
    if (n.order === 0 || n.y * up >= floor) wood[i] = 1;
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
  return { across, up, wood, eligible, floor };
}

interface WoodPoint { parent: number; order: number; x: number; y: number; z: number; radius: number }

/** Distal buds break into space beside the live shoot. Keep the mature scaffold bare between flushes. */
function pineLaterals(wood: WoodPoint[], leaves: LeafSite[], size: TreeSize, sp: TreeSpecies, seed: number, floor: number): void {
  const multiple = sp.shootFlushes === "multiple";
  const depth = size.height - size.crownBase;
  const spacing = Math.max(0.04, Math.min(sp.clumpSize * Math.sqrt(size.height / sp.height) * 0.72, depth * 0.27, size.crownRadius * 0.25));
  const cell = (x: number, y: number, z: number) => `${Math.round(x / spacing)},${Math.round(y / spacing)},${Math.round(z / spacing)}`;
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
    const n = wood[s.node], p = wood[n.parent];
    if (!p || n.order < 2 || p.order < 1 || buds.has(n.parent)) continue;
    const reach = Math.hypot(p.x, p.z);
    if (reach < 0.28 * size.crownRadius || p.y < floor) continue;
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
      const slope = rng.range(-0.34, 0.31);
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

function fittedWood(sp: TreeSpecies, size: TreeSize, seed: number, growth: SeasonalSkeleton, fit: ReturnType<typeof surveyFit>, options: SeasonalGrowthOptions) {
  const wood: WoodPoint[] = [];
  const index = new Int32Array(growth.nodes.length).fill(-1);
  const bh = breastHeight(size);
  const hf = flareHeight(size, sp.buttress);
  const hostFoot = options.footStems !== undefined || options.singleStem;
  const cuts = [...(hostFoot ? FOOT_CUTS : [0.25 * hf, 0.65 * hf, 1.5 * hf]), bh].sort((a, b) => a - b);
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
  const rng = new Random(seed);
  for (const site of tips.slice(0, 280)) {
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
        leaves.push({ node: wood.length, radius, priority: site.priority * rng.range(0.83, 1.12) });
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
  if (pine) pineLaterals(wood, leaves, size, sp, seed, fit.floor);
  const count = wood.length;
  const sk: Skeleton = { count, x: new Float32Array(count), y: new Float32Array(count), z: new Float32Array(count),
    radius: new Float32Array(count), parent: new Int32Array(count), order: new Uint8Array(count),
    along: new Float32Array(count), limb: new Int32Array(count) };
  let areaAtBreast = 0;
  for (let i = 0; i < count; i++) {
    const n = wood[i];
    const p = n.parent;
    sk.x[i] = n.x;
    sk.y[i] = n.y;
    sk.z[i] = n.z;
    sk.parent[i] = p;
    sk.order[i] = n.order;
    sk.radius[i] = n.radius * (n.order === 0 ? 1 + (0.30 + 0.35 * (sp.buttress ?? 0)) * Math.exp(-n.y / hf) : 1);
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
  if (areaAtBreast > 0) {
    const scale = size.trunkRadius / Math.sqrt(areaAtBreast);
    for (let i = 0; i < count; i++) sk.radius[i] *= scale;
  }
  return { sk, leaves };
}

/** Keep the tips defining the skyline and the low canopy. Competing nearby sites share one spray. */
function thinSites(sites: LeafSite[], wood: Skeleton, sp: TreeSpecies, size: TreeSize, floor: number): LeafSite[] {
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
  sites.sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)) || b.priority - a.priority || a.node - b.node);
  const kept: LeafSite[] = [];
  const broadleaf = bearsLeafySpurs(sp);
  const pine = sp.architecture === "broadleaf" && sp.leafKind === "pine";
  const shareArea = broadleaf || pine;
  const area: number[] = [];
  const repeatFlush = pine && sp.shootFlushes === "multiple";
  const pineSpacing = repeatFlush ? 0.72 : 0.91;
  const gap = (0.43 + 0.22 * sp.openness) * (broadleaf ? 0.78 : pine ? pineSpacing : 1);
  const budget = Math.round(180 + 60 * (1 - sp.openness));
  // First allocate a representative to each occupied volume of a hardwood crown. Otherwise
  // a mass of bright terminal buds can spend the entire budget on the highest two branches.
  let ordered = sites;
  if (broadleaf && sites.length > budget) {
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
    const maximumExpansion = repeatFlush ? 1.66 : pine ? 1.32 : 1.95;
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
  const fit = surveyFit(size, retained, sites, stand);
  const { sk, leaves } = fittedWood(sp, size, seed, retained, fit, options);
  const clumps = leafClumps(thinSites(leaves, sk, sp, size, fit.floor), sk, size);
  return { size, skeleton: sk, clumps, forkSections: "areaWeighted", buttress: sp.buttress,
    habit: { pads: sp.pads, clusters: sp.clusters, sprayHang: sp.sprayHang }, singleStem: options.singleStem };
}
