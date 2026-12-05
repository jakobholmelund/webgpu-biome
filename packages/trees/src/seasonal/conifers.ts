// Post-fit apical spire clothing, live tip coverage, and compound comb laterals
// for whorled needle/scale conifers. Runs before Skeleton construction so parent < i
// topological ordering is preserved by construction.
import { Random } from "../random.ts";
import type { TreeSpecies } from "../species.ts";
import type { TreeSize } from "../tree.ts";

export interface ConiferWoodPoint {
  parent: number;
  order: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface ConiferLeafSite {
  node: number;
  radius: number;
  priority: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function coniferSpireRange(size: TreeSize, sp: TreeSpecies, floor: number, rawLeaderTop: number): { spireFrom: number; spireTop: number } {
  const depth = Math.max(0.2, size.height - size.crownBase);
  const sprayBase = Math.min(0.5 * sp.clumpSize * Math.sqrt(size.height / sp.height), 0.20 * size.crownRadius, 0.16 * depth);
  const spireLen = Math.min(4.2, 0.22 * Math.max(0.5, size.height - floor), 0.55 * depth);
  const spireTop = Math.max(rawLeaderTop, size.height - 0.16 * sprayBase);
  const spireFrom = Math.max(floor, spireTop - spireLen);
  return { spireFrom, spireTop };
}

/**
 * Clothe a whorled conifer's upper leader spire, attach leaf sites to bare live twigs
 * in the sunlit crown so sheetPieces needs fewer chaotic fallback patches, and add fine
 * lateral comb/spray shoots near vigorous bough tips.
 */
export function refineConiferCrown(
  wood: ConiferWoodPoint[],
  leaves: ConiferLeafSite[],
  size: TreeSize,
  sp: TreeSpecies,
  floor: number,
  seed: number,
): { spireFrom: number } {
  const rng = new Random(seed ^ 0x5c0f1e);
  const depth = Math.max(0.2, size.height - size.crownBase);
  const sprayBase = Math.min(0.5 * sp.clumpSize * Math.sqrt(size.height / sp.height), 0.20 * size.crownRadius, 0.16 * depth);

  let topLeader = 0;
  for (let i = 1; i < wood.length; i++) {
    if (wood[i].order === 0 && wood[i].y >= wood[topLeader].y) topLeader = i;
  }
  const topNode = wood[topLeader];
  const { spireFrom, spireTop } = coniferSpireRange(size, sp, floor, topNode.y);
  if (topNode.y < spireTop - 0.08 * Math.max(0.2, sprayBase)) {
    const p = topNode.parent >= 0 ? wood[topNode.parent] : topNode;
    const dx = topNode.x - p.x;
    const dy = Math.max(0.05, topNode.y - p.y);
    const dz = topNode.z - p.z;
    const spanY = spireTop - topNode.y;
    const drift = clamp(spanY / dy, 0, 0.35);
    const tipIndex = wood.length;
    wood.push({
      parent: topLeader,
      order: 0,
      x: topNode.x + dx * drift * 0.25,
      y: spireTop,
      z: topNode.z + dz * drift * 0.25,
      radius: Math.max(0.004, Math.min(topNode.radius * 0.45, 0.012)),
    });
    topLeader = tipIndex;
  }
  const actualTopY = wood[topLeader].y;

  // Replace sparse upper leader leaves with graduated spire sites along the clothed leader.
  for (let k = leaves.length - 1; k >= 0; k--) {
    const n = wood[leaves[k].node];
    if (n.order === 0 && n.y >= spireFrom - 1e-4) leaves.splice(k, 1);
  }
  const hasLeaf = new Set<number>(leaves.map((l) => l.node));
  const spireSpan = Math.max(0.1, actualTopY - spireFrom);
  for (let i = 0; i < wood.length; i++) {
    const n = wood[i];
    if (n.order !== 0 || n.y < spireFrom - 1e-4) continue;
    const u = clamp((n.y - spireFrom) / spireSpan, 0, 1);
    const room = Math.min(size.height - n.y, size.crownRadius - Math.hypot(n.x, n.z), 2 * Math.max(0.08, n.y - floor));
    if (room < 0.05) continue;
    const radius = Math.min(room, Math.max(0.08, sprayBase * (0.28 + 0.70 * (1 - u) ** 0.72)));
    leaves.push({ node: i, radius, priority: 1.85 - 0.25 * u });
    hasLeaf.add(i);
  }

  // Ensure every live twig terminal inside the crown carries foliage, and feather vigorous bough tips.
  const children = new Uint16Array(wood.length);
  for (let i = 1; i < wood.length; i++) {
    const p = wood[i].parent;
    if (p >= 0) children[p]++;
  }
  const originalCount = wood.length;
  const hang = sp.sprayHang ?? 0;
  for (let i = 1; i < originalCount; i++) {
    if (children[i] > 0) continue;
    const n = wood[i];
    if (n.order === 0 || n.y < floor) continue;
    const p = wood[n.parent];
    if (!p) continue;
    const room = Math.min(size.height - n.y, size.crownRadius - Math.hypot(n.x, n.z), 2 * (n.y - floor));
    if (room < 0.14 * sprayBase) continue;
    const heightShare = clamp((n.y - floor) / Math.max(0.1, size.height - floor), 0, 1);
    const reachFrac = Math.hypot(n.x, n.z) / Math.max(0.05, size.crownRadius);
    if (!hasLeaf.has(i)) {
      const tipScale = clamp((0.56 + 0.48 * Math.min(1, reachFrac * 1.1)) * (1 - 0.22 * heightShare), 0.35, 1.05);
      const r = Math.min(room, Math.max(0.08, sprayBase * tipScale * rng.range(0.84, 1.12)));
      leaves.push({ node: i, radius: r, priority: 0.74 + 0.26 * (1 - heightShare) + 0.20 * rng.next() });
      hasLeaf.add(i);
    }

    // Add a paired lateral spray near vigorous bough tips to soften outermost silhouette needles.
    if (n.order === 1 && wood.length < 3500 && n.y < spireFrom && reachFrac > 0.35 && rng.chance(0.55 + 0.35 * sp.branchiness)) {
      const dx = n.x - p.x;
      const dy = n.y - p.y;
      const dz = n.z - p.z;
      const segLen = Math.hypot(dx, dy, dz);
      if (segLen < 0.08) continue;
      const heading = Math.atan2(dz, dx);
      const pitch = Math.atan2(dy, Math.hypot(dx, dz));
      for (const side of [-1, 1]) {
        const az = heading + side * rng.range(0.55, 1.05);
        const incline = 0.55 * pitch + rng.range(-0.14, 0.22) - 0.48 * hang;
        const len = Math.min(sprayBase * rng.range(0.65, 1.15), segLen * 0.95);
        const horiz = Math.cos(incline) * len;
        const lx = n.x + horiz * Math.cos(az);
        const ly = n.y + len * Math.sin(incline);
        const lz = n.z + horiz * Math.sin(az);
        const lRoom = Math.min(size.height - ly, size.crownRadius - Math.hypot(lx, lz), 2 * (ly - floor));
        if (lRoom < 0.14 * sprayBase) continue;
        const lNode = wood.length;
        wood.push({
          parent: i,
          order: n.order + 1,
          x: lx,
          y: ly,
          z: lz,
          radius: Math.max(0.002, Math.min(n.radius * 0.45, len * 0.012)),
        });
        const r = Math.min(lRoom, sprayBase * rng.range(0.45, 0.78));
        leaves.push({ node: lNode, radius: r, priority: 0.58 + 0.25 * rng.next() });
      }
    }
  }

  return { spireFrom };
}
