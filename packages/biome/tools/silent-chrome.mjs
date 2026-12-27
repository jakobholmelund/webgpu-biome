// A page of this package's lab in the headless, silent Chrome that every check here shares (tooling/browser.mjs), for
// the tools beside this file: its own Vite server, the page's console, and a way to run things in it.

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { openPage } from "../../../tooling/browser.mjs";

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * - `keep`: a folder that holds Vite's cache from one run to the next, which starts a page sooner. Without it the cache
 *   lies in a folder of this run's own, which goes when the run ends.
 * - `free`: as many frames a second as the page can draw, for pictures gathered over many frames (else 30).
 * - `alone`: with no other check beside it, for anything that measures time.
 * - `minutes`: how long the place in the shared Chrome is held at most.
 */
export async function silentChrome({ width = 1600, height = 900, keep = "", free = false, alone = false, minutes = 60 } = {}) {
  if (keep) mkdirSync(resolve(keep), { recursive: true });
  const cacheDir = keep ? resolve(keep, "vite") : mkdtempSync(join(tmpdir(), "biome-vite-"));
  const tidy = () => { if (!keep) try { rmSync(cacheDir, { recursive: true, force: true }); } catch {} };
  process.on("exit", tidy);
  for (const how of ["SIGTERM", "SIGINT"]) process.on(how, () => process.exit(1));
  const vite = await createServer({ root: resolve(import.meta.dirname, ".."), logLevel: "error", cacheDir, server: { port: 0, host: "127.0.0.1", hmr: false } });
  await vite.listen();
  const page = await openPage({ name: `biome ${process.argv[1]?.split("/").pop() ?? "lab"}`, width, height, fps: free ? 0 : 30, alone, minutes });
  const said = [], hear = (method, words) => page.on(method, (p, from) => { const text = from === page.sessionId ? words(p) : ""; if (text) said.push(text.slice(0, 900)); });
  hear("Runtime.consoleAPICalled", (p) => (p.type === "debug" ? "" : `${p.type}: ${p.args.map((a) => a.value ?? a.description).join(" ")}`));
  hear("Runtime.exceptionThrown", (p) => `exception: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
  hear("Log.entryAdded", ({ entry }) => (entry.level === "error" && !entry.url?.endsWith("/favicon.ico") ? `error: ${entry.text} ${entry.url ?? ""}` : ""));
  /** A DevTools command to the page: `{ result }`, or `{ error }` if it was refused. */
  const ask = (method, params = {}) => page.send(method, params).then((result) => ({ result }), (error) => ({ error: error.message }));
  return {
    /** This checkout's address, with a slash at its end. */
    home: vite.resolvedUrls.local[0], ask, /** What the page had to say. */ said,
    /** The value of an expression there; a failed one says how. */
    async run(expression) {
      const { result: r, error } = await ask("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (error) throw new Error(error);
      if (r.exceptionDetails) said.push(`exception: ${(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 900)}`);
      return r.result?.value;
    },
    async close() { await page.close(); await Promise.race([vite.close(), pause(1500)]); tidy(); },
  };
}
