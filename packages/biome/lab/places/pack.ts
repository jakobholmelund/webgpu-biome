// Baked trees, by their path under `public/`.

import { type CookedTreesPack, openCookedTrees, unpackCookedTrees } from "webgpu-trees";

/** Where a file under `public/` is, for a page in `lab/` (the page may lie in a folder of its own, on the dev server and in a build alike). */
export const publicFile = (path: string) => new URL(`../${path}`, import.meta.env.DEV ? new URL("/lab/x", location.origin) : document.baseURI).href;

/** `from`: its address, where the page has to say it (a worker knows no page). */
export async function openPack(path: string, from = publicFile(path)): Promise<CookedTreesPack> {
  const file = await fetch(from);
  // (A dev server answers for a missing file with its own page.)
  if (!file.ok || file.headers.get("content-type")?.includes("html")) throw new Error(`${path} is missing: run node tools/cook-grove.mjs`);
  return unpackCookedTrees(await openCookedTrees(await file.arrayBuffer()));
}
