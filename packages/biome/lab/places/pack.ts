// Files made beforehand, by their path under `public/` (tools/cook-grove.mjs, tools/cook-grounds.mjs).

import { type CookedTreesPack, openCookedTrees, unpackCookedTrees } from "webgpu-trees";

/** What such a file is called in a build: by what is in it, and in pieces where a host takes none so large (vite.config.ts, `madeFiles`). */
declare const __MADE__: Readonly<Record<string, readonly string[]>>;

/** Where a file lies, piece by piece, for a page beside index.html. */
export const piecesOf = (path: string): string[] => (__MADE__[path] ?? [path]).map((p) => new URL(p, import.meta.env.DEV ? location.origin : document.baseURI).href);

/** Bytes of such files that have come so far, all together: a page says how far it is while they still come. */
export const arrived = { bytes: 0 };

/** One piece, or null where it is missing. What does not come, or breaks off, is asked for once more. */
async function pieceOf(address: string): Promise<Uint8Array[] | null> {
  for (const last of [false, true]) {
    const got: Uint8Array[] = [];
    try {
      const answer = await fetch(address);
      // (A dev server answers for a missing file with its own page.)
      if (answer.status === 404 || (answer.ok && answer.headers.get("content-type")?.includes("html"))) return null;
      if (answer.ok) {
        const reader = answer.body!.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return got;
          got.push(value);
          arrived.bytes += value.length;
        }
      }
    } catch { for (const p of got) arrived.bytes -= p.length; }
    if (!last) await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}

/** A file put together from its pieces, or null where one is missing. */
export async function fetchMade(pieces: readonly string[]): Promise<Uint8Array<ArrayBuffer> | null> {
  const got = await Promise.all(pieces.map(pieceOf));
  if (got.some((g) => !g)) return null;
  const chunks = got.flatMap((g) => g!), file = new Uint8Array(chunks.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of chunks) { file.set(p, at); at += p.length; }
  return file;
}

/** A file made beforehand that did not come. `make`: what makes it, in this package's folder. */
export class MissingFile extends Error {
  readonly make: string;
  constructor(path: string) {
    const place = path.match(/grove\/(\w+)\.ctrees$/)?.[1];
    const make = `node tools/cook-grove.mjs${place && place !== "trees" ? ` --place ${place}` : ""}`;
    super(`${path} did not come. If it has not been made yet: ${make}`);
    this.make = make;
  }
}

/** Baked trees. `pieces`: where they lie, for a worker, which knows no page. */
export async function openPack(path: string, pieces: readonly string[] = piecesOf(path)): Promise<CookedTreesPack> {
  const file = await fetchMade(pieces);
  if (!file) throw new MissingFile(path);
  return unpackCookedTrees(await openCookedTrees(file));
}
