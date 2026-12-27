import type { GrownTree, Skeleton } from "../tree.ts";

/**
 * Thin the wood of a finished Cambium tree for rendering or cooking.
 * The target is soft: stems, primary limbs, substantial wood and support
 * for every spray take priority. The source is untouched. Unchanged arrays
 * (including foliage positions) are shared and should be treated as immutable.
 */
export function pruneCambiumTree(tree: GrownTree, targetNodes: number): GrownTree {
  if (!Number.isSafeInteger(targetNodes) || targetNodes < 1) throw new RangeError("targetNodes must be a positive integer");
  const { skeleton: s, clumps, cambium, grafts } = tree;
  if (!cambium || tree.palm || s.count <= targetNodes) return tree;

  const keep = new Uint8Array(s.count);
  let count = 0;
  function retain(i: number) {
    while (i >= 0 && !keep[i]) {
      keep[i] = 1;
      count++;
      i = s.parent[i];
    }
  }
  for (let i = 0; i < s.count; i++) {
    if (s.parent[i] < 0 || s.order[i] <= 1 || s.radius[i] >= 0.1 * tree.size.trunkRadius) retain(i);
  }

  // Retreat only along the spray's own chain and only while the wood
  // stays within its reach. Never jump across a gap to a neighbouring limb.
  function support(points: Pick<Skeleton, "x" | "y" | "z">, nodes: Int32Array, reach: Float32Array) {
    for (let j = 0; j < nodes.length; j++) {
      let i = nodes[j];
      const limit = reach[j] * 0.9;
      while (!keep[i] && s.parent[i] >= 0) {
        const p = s.parent[i];
        if (Math.hypot(s.x[p] - points.x[j], s.y[p] - points.y[j], s.z[p] - points.z[j]) > limit) break;
        i = p;
      }
      retain(i);
    }
  }
  const { twigs } = cambium;
  support(clumps, clumps.node, clumps.radius);
  support(twigs, twigs.nodeIndex, twigs.scale);
  if (grafts) support(grafts, grafts.node, grafts.scale);

  // Fill any remaining budget with the strongest laterals. A stable
  // tie-break makes smaller budgets subsets of larger ones.
  if (count < targetNodes) {
    const candidates = Array.from(s.parent.keys()).filter(i => !keep[i]);
    candidates.sort((a, b) => s.radius[b] - s.radius[a] || s.order[a] - s.order[b] || a - b);
    for (const i of candidates) {
      if (count >= targetNodes) break;
      retain(i);
    }
  }
  return count === s.count ? tree : keepWood(tree, keep);
}

/** A tree with only the nodes `keep` marks: every stem's foot, and with each node its parent. */
export function keepWood(tree: GrownTree, keep: Uint8Array): GrownTree {
  const { skeleton: s, clumps, grafts } = tree, cambium = tree.cambium!, { twigs, nodeSunVis4 } = cambium;
  // Parents precede children. Removed tips inherit their closest retained
  // ancestor's index, keeping their foliage on the same wind hierarchy.
  const index = new Int32Array(s.count);
  let next = 0;
  for (let i = 0; i < s.count; i++) index[i] = keep[i] ? next++ : index[s.parent[i]];
  const kept = (_: number, i: number) => !!keep[i];
  const remap = (i: number) => i < 0 ? i : index[i];
  const skeleton: Skeleton = {
    count: next,
    parent: s.parent.filter(kept).map(remap),
    limb: s.limb.filter(kept).map(remap),
    order: s.order.filter(kept),
    x: s.x.filter(kept), y: s.y.filter(kept), z: s.z.filter(kept),
    radius: s.radius.filter(kept), along: s.along.filter(kept),
  };
  return {
    ...tree, skeleton,
    nodeState: tree.nodeState?.filter(kept),
    clumps: { ...clumps, node: clumps.node.map(remap) },
    grafts: grafts && { ...grafts, node: grafts.node.map(remap) },
    cambium: {
      ...cambium,
      nodeSunVis4: nodeSunVis4.filter((_, i) => !!keep[i >> 2]),
      ...(cambium.planned ? { planned: cambium.planned.filter(kept) } : {}),
      twigs: {
        ...twigs,
        nodeIndex: twigs.nodeIndex.map(remap),
        boneT: twigs.boneT.map((t, i) => keep[twigs.nodeIndex[i]] ? t : 1),
      },
    },
  };
}
