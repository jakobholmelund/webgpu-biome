// The wood of a tree so far off that its twigs and small boughs are under a dot: the thick limbs of its plainer wood,
// drawn from the same corners. Without it a far tree's trunk is one upright stroke, which on a pale bark reads as a post.

import type { Pieces, Range } from "../geometry.ts";
import { fromHalf } from "../half.ts";

/** Numbers of an attribute as a set of pieces or its buffers hold them: 32-bit, or 16-bit floats' bits. */
type Numbers = ArrayLike<number>;
const reads = (array: Numbers) => (array instanceof Uint16Array ? (i: number) => fromHalf(array[i]) : (i: number) => array[i]);

/** Where the wood's corners are kept: each one's place on its limb's middle line (3 numbers) and its way out from it with the limb's radius (4). */
export interface WoodCorners { position: Numbers; aRadial: Numbers; index: ArrayLike<number>; ranges: readonly Range[] }

/** A set of pieces' own corners, for `thickWood`. */
export const cornersOfPieces = (set: Pieces): WoodCorners => ({
  position: set.attributes.position.array, aRadial: set.attributes.aRadial.halfBits ?? set.attributes.aRadial.array, index: set.index, ranges: set.ranges,
});

/** Each tree's triangles on wood at least `share` of its height in radius: runs of an index of their own into the corners given. */
export function thickWood(wood: WoodCorners, share: number): { index: Uint32Array; ranges: Range[] } {
  const y = reads(wood.position), radius = reads(wood.aRadial), kept: number[] = [];
  const ranges = wood.ranges.map((r): Range => {
    const corner = (k: number) => wood.index[k] + r.baseVertex, end = r.firstIndex + r.indexCount, firstIndex = kept.length;
    let top = 0;
    for (let k = r.firstIndex; k < end; k++) top = Math.max(top, y(corner(k) * 3 + 1));
    for (let k = r.firstIndex; k < end; k += 3) {
      if (Math.max(radius(corner(k) * 4 + 3), radius(corner(k + 1) * 4 + 3), radius(corner(k + 2) * 4 + 3)) < share * top) continue;
      kept.push(wood.index[k], wood.index[k + 1], wood.index[k + 2]);
    }
    return { firstIndex, indexCount: kept.length - firstIndex, baseVertex: r.baseVertex };
  });
  return { index: Uint32Array.from(kept), ranges };
}
