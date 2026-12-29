// Grows a tree that somebody made in the studio and kept, does to it what they did, and bakes it as the place's own trees
// are baked: all but the meshes, which the tree library makes in a second or two. A tree takes up to 40 seconds to grow,
// so what is baked stays in this browser, and the next place that has it opens at once.

import { type GrownTree, TREES_VERSION, cookTrees, openCookedTrees, packCookedTrees, squeezeCookedTrees } from "webgpu-trees";
import { trunkFor, treeIn } from "../../studio/edits.ts";
import { growTree, kindOf } from "../../studio/grow.ts";
import { limbsOf, worked } from "../../studio/limbs.ts";
import { SCANS } from "../lakeWood.ts";

export interface Order { recipe: string; /** Where the one of its kind lies that was grown beforehand. */ pack: string[]; /** It as it grew, before anything was done to it, where the page has it. */ grown?: GrownTree }
export type Answer = { cooked: Uint8Array<ArrayBuffer>; /** How long it took (ms). */ took: number; kept: boolean } | { why: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<Order>) => void) | null; postMessage(said: Answer, give?: Transferable[]): void };
/** Raise it when a recipe comes to mean another tree though the tree library is the same (studio/limbs.ts). */
const HOW = 2, BOX = "biome-kept-trees", MOST = 24;
const box = async (): Promise<Cache | null> => { try { return await caches.open(BOX); } catch { return null; } };
const at = (recipe: string) => new URL(`/kept-tree/${TREES_VERSION}-${HOW}/${encodeURIComponent(recipe)}`, self.location.origin).href;

async function cook({ recipe, pack, grown }: Order): Promise<{ cooked: Uint8Array<ArrayBuffer>; kept: boolean }> {
  const there = await box(), had = await there?.match(at(recipe)).catch(() => undefined);
  if (had) try { return { cooked: await openCookedTrees(new Uint8Array(await had.arrayBuffer())) as Uint8Array<ArrayBuffer>, kept: true }; } catch { /* (Spoilt: it is grown again.) */ }
  const state = treeIn(recipe);
  if (!state?.tree) throw new Error(`no tree "${recipe.slice(0, 40)}"`);
  const { id, seed, tree: { shape, work } } = state, { height, crownRadius, crownBase } = shape, species = kindOf(id);
  const tree = grown ?? (await growTree({ id, seed, shape, pack })), stands = worked(tree, limbsOf(tree), work).tree;
  const cooked = packCookedTrees(cookTrees({
    look: "real", growthModel: "cambium", species: [species], trees: [], scans: SCANS, shapes: [{ species: 0, seed, height, crownRadius, crownBase, trunkRadius: trunkFor(id, shape) }], grow: () => ({ ...stands, species }),
  }, { includeGeometry: false })) as Uint8Array<ArrayBuffer>;
  if (there) try {
    await there.put(at(recipe), new Response(await squeezeCookedTrees(cooked) as Uint8Array<ArrayBuffer>));
    const all = await there.keys();
    await Promise.all(all.slice(0, Math.max(0, all.length - MOST)).map((k) => there.delete(k)));
  } catch { /* (A browser that is short of room grows it again another time.) */ }
  return { cooked, kept: false };
}

scope.onmessage = async ({ data }) => {
  const from = performance.now();
  try { const done = await cook(data); scope.postMessage({ ...done, took: performance.now() - from }, [done.cooked.buffer]); } catch (e) { scope.postMessage({ why: e instanceof Error ? e.message : String(e) }); }
};
