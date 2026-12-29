// The visitor's own trees in a made place: kept in the studio (../../studio/kept.ts), grown here once each in a worker.
// This is the page's side; own-worker.ts does the work.

import { type CookedTreesPack, unpackCookedTrees } from "webgpu-trees";
import { treeIn } from "../../studio/edits.ts";
import { kindOf } from "../../studio/grow.ts";
import type { OwnWood } from "../make.ts";
import { piecesOf } from "../pack.ts";
import type { OwnTree } from "./compose.ts";
import type { Answer, Order } from "./own-worker.ts";

/** Workers that grow at once: each holds a processor and a few hundred megabytes. */
const AT_ONCE = 3;
/** Bakes a kept tree in a worker of its own, or finds it baked in this browser. `grown`: it as it grew, where that is at hand (the studio bakes what is kept there and then, so that a place has it at once). */
export function cookKept(recipe: string, grown?: Order["grown"]): Promise<{ cooked: Uint8Array<ArrayBuffer>; took: number; kept: boolean }> {
  return new Promise((done, fail) => {
    const id = treeIn(recipe)?.id ?? "", worker = new Worker(new URL("./own-worker.ts", import.meta.url), { type: "module" }), over = (then: () => void) => { worker.terminate(); then(); };
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ("why" in data) over(() => fail(new Error(data.why)));
      else over(() => done(data));
    };
    worker.onerror = (e) => { e.preventDefault(); over(() => fail(new Error(e.message || "the script that grows trees did not come"))); };
    worker.postMessage({ recipe, pack: piecesOf(`grove/studio/${id.replace(/\W+/g, "_")}.ctrees`), grown } satisfies Order);
  });
}

/** Grows what a place asks for, each tree once, and keeps it while the page is open. */
export function gardener() {
  const beds = new Map<string, Promise<CookedTreesPack>>(), took: Record<string, { ms: number; kept: boolean }> = {};
  let at = 0;
  const lanes: Promise<unknown>[] = Array.from({ length: AT_ONCE }, () => Promise.resolve());
  const grow = (recipe: string): Promise<CookedTreesPack> => {
    const known = beds.get(recipe);
    if (known) return known;
    const lane = at++ % AT_ONCE, one = lanes[lane].then(() => cookKept(recipe)).then(({ cooked, took: ms, kept }) => { took[recipe] = { ms: Math.round(ms), kept }; return unpackCookedTrees(cooked); });
    lanes[lane] = one.catch(() => {});
    beds.set(recipe, one);
    // (What failed may be asked for again.)
    one.catch(() => beds.delete(recipe));
    return one;
  };
  return {
    /** How long each took (ms), and whether this browser had it still. */
    took,
    /** Whether it is grown already on this page. */
    has: (recipe: string) => recipe in took,
    /** All of them, as a place draws them; those that could not be grown come back by name. */
    async grow(trees: readonly OwnTree[]): Promise<{ wood: OwnWood[]; failed: { name: string; why: string }[] }> {
      const failed: { name: string; why: string }[] = [], got = await Promise.all(trees.map(async ({ name, recipe, shape }): Promise<OwnWood | null> => {
        try { const pack = await grow(recipe); return { key: shape.id, species: kindOf(treeIn(recipe)!.id), pack: { ...pack, variants: pack.variants.slice(0, 1).map((v) => ({ ...v, key: shape.id, ...(v.card ? { card: { ...v.card, key: shape.id } } : {}) })) } }; } catch (e) { failed.push({ name, why: e instanceof Error ? e.message : String(e) }); return null; }
      }));
      return { wood: got.filter((w) => w !== null), failed };
    },
  };
}
export type Gardener = ReturnType<typeof gardener>;
