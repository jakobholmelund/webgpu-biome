// A page of this package's lab in a headless Chrome that makes no sound and takes no window, for the tools beside this
// file: its own Vite server, the page's console, and a way to run things in it.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * `keep`: a folder that holds Vite's and Chrome's caches from one run to the next, which starts a page sooner. Without
 * it they lie in folders of this run's own, some 150 MB, which go when the run ends.
 */
export async function silentChrome({ width = 1600, height = 900, keep = "", free = false } = {}) {
  const own = [];
  const folder = (name) => {
    if (keep) return resolve(keep, name);
    own.push(mkdtempSync(join(tmpdir(), `biome-${name}-`)));
    return own.at(-1);
  };
  // (Chrome may still write as it closes: tried again for a moment, and never a reason to fail.)
  const tidy = () => { for (const f of own.splice(0)) try { rmSync(f, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch {} };
  process.on("exit", tidy);
  if (keep) mkdirSync(resolve(keep), { recursive: true });
  const vite = await createServer({ root: resolve(import.meta.dirname, ".."), logLevel: "error", cacheDir: folder("vite"), server: { port: 0, host: "127.0.0.1", hmr: false } });
  await vite.listen();
  const chrome = spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
    "--headless=new", "--mute-audio", "--remote-debugging-port=0", `--user-data-dir=${folder("chrome")}`, "--no-first-run", "--no-default-browser-check",
    "--enable-unsafe-webgpu", ...(free ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : []), `--window-size=${width},${height}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  for (const how of ["SIGTERM", "SIGINT"]) process.on(how, () => { chrome.kill(); process.exit(1); });
  const port = await new Promise((done, fail) => {
    let text = "";
    chrome.stderr.on("data", (d) => { text += d; const m = text.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) done(m[1]); });
    chrome.on("exit", () => fail(new Error("Chrome closed")));
    setTimeout(() => fail(new Error("Chrome did not start")), 30000).unref();
  });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map(), said = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id); }
    else if (d.method === "Runtime.consoleAPICalled" && d.params.type !== "debug") said.push(`${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 900)}`);
    else if (d.method === "Runtime.exceptionThrown") said.push(`exception: ${(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 900)}`);
    else if (d.method === "Log.entryAdded" && d.params.entry.level === "error" && !d.params.entry.url?.endsWith("/favicon.ico")) said.push(`error: ${d.params.entry.text} ${d.params.entry.url ?? ""}`.slice(0, 900));
  };
  const ask = (method, params = {}) => new Promise((done) => { waiting.set(++id, done); ws.send(JSON.stringify({ id, method, params })); });
  await ask("Runtime.enable");
  await ask("Log.enable");
  await ask("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  return {
    /** This checkout's address, with a slash at its end. */
    home: vite.resolvedUrls.local[0], ask, /** What the page had to say. */ said,
    /** The value of an expression there; a failed one says how. */
    async run(expression) {
      const r = (await ask("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result;
      if (r?.exceptionDetails) said.push(`exception: ${(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 900)}`);
      return r?.result?.value;
    },
    async close() { ws.close(); const gone = new Promise((r) => chrome.once("exit", r)); chrome.kill(); await Promise.race([Promise.all([gone, vite.close()]), pause(3000)]); tidy(); },
  };
}
