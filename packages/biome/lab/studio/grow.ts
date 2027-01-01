// How a tree of the studio's is grown: for its table (make-worker.ts) and for a made place where a kept one is planted
// (../places/made/own-worker.ts). Both have the very same tree. It takes from a second to 40, so never on a page.

import { type GrownTree, type TreeSpecies, growCambiumTree } from "webgpu-trees";
import { openPack } from "../places/pack.ts";
import { type TreeShape, treeOf, trunkFor } from "./edits.ts";
import { LEAVES } from "./wood.ts";

/** Its kind, in the leaves the studio gives it. */
export const kindOf = (id: string): TreeSpecies => { const kind = treeOf(id); return LEAVES[id] ? { ...kind, leafColor: LEAVES[id] } : kind; };
/** `pack`: where the one of its kind lies that was grown beforehand. `growing`: called when it is another, and has to be grown. */
export async function growTree({ id, seed, shape, pack }: { id: string; seed: number; shape: TreeShape; pack: string[] }, growing?: () => void): Promise<GrownTree> {
  const species = kindOf(id), { height, crownRadius, crownBase, ideal, trunk } = shape;
  // (One of each kind lies grown beforehand, `tools/cook-grove.mjs --place studio`: without its file, or for any other, it is grown here.)
  if (seed === 1 && ideal === 1 && trunk === 1 && height === species.height && crownRadius === species.crownRadius && crownBase === species.crownBase) {
    const ready = (await openPack(id, pack).catch(() => null))?.variants[0]?.grown;
    if (ready) return ready;
  }
  growing?.();
  return growCambiumTree(species, { height, crownRadius, crownBase, trunkRadius: trunkFor(id, shape) }, seed, undefined, { ideal, targetWoodNodes: 1500 });
}
