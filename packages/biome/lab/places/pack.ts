// Files made beforehand, by their path under `public/` (tools/cook-grove.mjs, tools/cook-grounds.mjs).

import { type CookedTreesPack, openCookedTrees, unpackCookedTrees } from "webgpu-trees";

/** What such a file is called in a build: by what is in it, and in pieces where a host takes none so large (vite.config.ts, `madeFiles`). */
declare const __MADE__: Readonly<Record<string, readonly string[]>>;

/** Where a file lies, piece by piece, for a page beside index.html. */
export const piecesOf = (path: string): string[] => (__MADE__[path] ?? [path]).map((p) => new URL(p, import.meta.env.DEV ? location.origin : document.baseURI).href);

/** Timeout and retry bounds for baked pack downloads (`pieceOf`). */
export interface PackTimeouts {
  /** Max time (ms) waiting for response headers before aborting and retrying. */
  responseMs: number;
  /** Max time (ms) between response body chunks before aborting and retrying. */
  stallMs: number;
  /** Base delay (ms) before a retry attempt (multiplied by attempt index). */
  retryMs: number;
  /** Total fetch attempts per piece before failing. */
  attempts: number;
}

export const PACK_TIMEOUTS: PackTimeouts = { responseMs: 18_000, stallMs: 15_000, retryMs: 1200, attempts: 3 };

/** Bytes of such files that have come so far, plus active/retry state for loading status UI. */
export const arrived = { bytes: 0, active: 0, retries: 0, lastAt: 0 };

/** One piece, or null where it is missing. Stalled or dropped connections abort and retry cleanly. */
async function pieceOf(address: string, timeouts: PackTimeouts = PACK_TIMEOUTS): Promise<Uint8Array[] | null> {
  arrived.active++;
  arrived.lastAt = performance.now();
  try {
    for (let attempt = 0; attempt < timeouts.attempts; attempt++) {
      const got: Uint8Array[] = [];
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const arm = (ms: number, why: string) => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => controller.abort(new Error(why)), ms);
      };
      const disarm = () => {
        if (timer !== null) { clearTimeout(timer); timer = null; }
      };
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      try {
        arm(timeouts.responseMs, "response timeout");
        const answer = await fetch(address, { signal: controller.signal });
        disarm();
        // (A dev server answers for a missing file with its own page.)
        if (answer.status === 404 || (answer.ok && answer.headers.get("content-type")?.includes("html"))) return null;
        if (answer.ok) {
          if (!answer.body) {
            const buf = new Uint8Array(await answer.arrayBuffer());
            arrived.bytes += buf.length;
            arrived.lastAt = performance.now();
            arrived.retries = 0;
            return [buf];
          }
          reader = answer.body.getReader();
          for (;;) {
            arm(timeouts.stallMs, "stream stall timeout");
            const { done, value } = await reader.read();
            disarm();
            if (done) return got;
            got.push(value);
            arrived.bytes += value.length;
            arrived.lastAt = performance.now();
            arrived.retries = 0;
          }
        }
      } catch {
        for (const p of got) arrived.bytes -= p.length;
        reader?.cancel().catch(() => {});
      } finally {
        disarm();
      }
      if (attempt + 1 < timeouts.attempts) {
        arrived.retries++;
        await new Promise((r) => setTimeout(r, timeouts.retryMs * (attempt + 1)));
      }
    }
    return null;
  } finally {
    arrived.active = Math.max(0, arrived.active - 1);
    if (arrived.active === 0) arrived.retries = 0;
  }
}

/** A file put together from its pieces, or null where one is missing. */
export async function fetchMade(pieces: readonly string[], timeouts: PackTimeouts = PACK_TIMEOUTS): Promise<Uint8Array<ArrayBuffer> | null> {
  const got = await Promise.all(pieces.map((p) => pieceOf(p, timeouts)));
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
export async function openPack(path: string, pieces: readonly string[] = piecesOf(path), timeouts: PackTimeouts = PACK_TIMEOUTS): Promise<CookedTreesPack> {
  const file = await fetchMade(pieces, timeouts);
  if (!file) throw new MissingFile(path);
  return unpackCookedTrees(await openCookedTrees(file));
}
