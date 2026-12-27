// Files made beforehand, by their path under `public/` (tools/cook-grove.mjs, tools/cook-grounds.mjs).

import { type CookedTreesPack, openCookedTrees, unpackCookedTrees } from "webgpu-trees";

/** What such a file is called in a build: by what is in it, and in pieces where a host takes none so large (vite.config.ts, `madeFiles`). */
declare const __MADE__: Readonly<Record<string, readonly string[]>>;

/** Where a file lies, piece by piece, for a page beside index.html. */
export const piecesOf = (path: string): string[] => (__MADE__[path] ?? [path]).map((p) => new URL(p, import.meta.env.DEV ? location.origin : document.baseURI).href);

/** How much of a file has come, and how long it is (bytes). */
export type Far = (come: number, all: number) => void;

/** A file put together from its pieces, or null where it is missing. */
export async function fetchMade(pieces: readonly string[], far?: Far): Promise<Uint8Array<ArrayBuffer> | null> {
  const answers = await Promise.all(pieces.map((p) => fetch(p).catch(() => null)));
  // (A dev server answers for a missing file with its own page.)
  if (answers.some((a) => !a?.ok || a.headers.get("content-type")?.includes("html"))) return null;
  const all = answers.reduce((n, a) => n + Number(a!.headers.get("content-length")), 0);
  let come = 0, at = 0;
  const chunks = await Promise.all(answers.map(async (a) => {
    const got: Uint8Array[] = [], reader = a!.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return got;
      got.push(value);
      if (all) far?.((come += value.length), all);
    }
  }));
  const file = new Uint8Array(chunks.flat().reduce((n, p) => n + p.length, 0));
  for (const p of chunks.flat()) { file.set(p, at); at += p.length; }
  return file;
}

/** What a page says while trees are on their way. */
export const tellFar = (telling: (what: string, far?: string) => void): Far => (come, all) => telling("Fetching the trees", `${(come / 1e6).toFixed(0)} of ${(all / 1e6).toFixed(0)} MB`);

/** Baked trees. `pieces`: where they lie, for a worker, which knows no page. */
export async function openPack(path: string, pieces: readonly string[] = piecesOf(path), far?: Far): Promise<CookedTreesPack> {
  const file = await fetchMade(pieces, far);
  if (!file) throw new Error(`${path} is missing: run node tools/cook-grove.mjs`);
  return unpackCookedTrees(await openCookedTrees(file));
}
