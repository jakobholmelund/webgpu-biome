// What a game's own wind needs to move an exported tree: four numbers a vertex, 0..1, in two spare sets of picture
// coordinates, which every engine reads (a vertex colour would tint the tree in readers that multiply it in).

import { type GrownTree } from "../tree.ts";
import { hash01 } from "../variants.ts";

/**
 * `out` is given: how far the whole tree sways there (0 at its foot, 1 at its top); how far its branch does (0 where it
 * leaves the trunk, 1 at the end of the longest); its limb's own number, for limbs out of step; and how far a leaf
 * flutters (0 on wood and at a spray's stalk, 1 at its tip).
 */
export interface TreeWind {
  wood(node: number, x: number, y: number, z: number, out: number[]): void;
  /** A spray's, `on` metres out along it from `node`, `share` of the way to its tip. */
  spray(node: number, y: number, on: number, share: number, out: number[]): void;
}

export function treeWind(grown: GrownTree): TreeWind {
  const sk = grown.skeleton;
  // (How far out along its branch each node is from the trunk.)
  const reach = new Float32Array(sk.count);
  let most = 0.5;
  for (let i = 0; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.order[i] === 0) continue;
    reach[i] = reach[p] + Math.hypot(sk.x[i] - sk.x[p], sk.y[i] - sk.y[p], sk.z[i] - sk.z[p]);
    most = Math.max(most, reach[i]);
  }
  const height = Math.max(0.1, grown.size.height);
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const number = (node: number) => (node >= 0 && sk.order[node] > 0 ? hash01(sk.limb[node], 37) : 0);
  return {
    wood(node, x, y, z, out) {
      const back = node >= 0 && reach[node] > 0 ? Math.hypot(sk.x[node] - x, sk.y[node] - y, sk.z[node] - z) : 0;
      out[0] = clamp(y / height), out[1] = node >= 0 ? clamp((reach[node] - back) / most) : 0, out[2] = number(node), out[3] = 0;
    },
    spray(node, y, on, share, out) {
      out[0] = clamp(y / height), out[1] = clamp(((node >= 0 ? reach[node] : 0) + on) / most), out[2] = number(node), out[3] = clamp(share);
    },
  };
}
