#!/usr/bin/env node
// Pictures of lab/grove.html from its set places, taken in a headless, silent Chrome, and what the page had to say.
//
//   node tools/shoot-grove.mjs --out <folder> [--views 1,2,3] [--size 1600x900] [--wait 3] [--query cover=0.4]
//        [--at x,z,towardX,towardZ,upDegrees;...] [--keep <folder>]
//
// --cost says what each part of the scene costs, --walk where the water and a trunk stop a walker.
// --url takes a built or hosted page instead of this checkout's.
// --keep holds Vite's and Chrome's caches from one run to the next, which starts the page sooner.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const out = resolve(arg("--out", "grove-pictures")), views = arg("--views", "1,2,3,4,5,6").split(",").map(Number);
const [width, height] = arg("--size", "1600x900").split("x").map(Number), wait = Number(arg("--wait", "3")) * 1000;
mkdirSync(out, { recursive: true });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const keep = arg("--keep", ""), folder = (name) => (keep ? resolve(keep, name) : mkdtempSync(join(tmpdir(), `grove-${name}-`)));
if (keep) mkdirSync(resolve(keep), { recursive: true });
const vite = await createServer({ root: resolve(import.meta.dirname, ".."), logLevel: "error", cacheDir: folder("vite"), server: { port: 0, host: "127.0.0.1", hmr: false } });
await vite.listen();
const profile = folder("chrome");
const chrome = spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--mute-audio", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
  "--enable-unsafe-webgpu", "--disable-gpu-vsync", "--disable-frame-rate-limit", `--window-size=${width},${height}`, "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const places = [...(arg("--at", "") ? arg("--at", "").split(";").map((p, i) => [`at${i + 1}`, `[${p}]`]) : []), ...(arg("--at", "") && !process.argv.includes("--views") ? [] : views.map((v) => [v, v]))];
let failed = false;
for (const how of ["SIGTERM", "SIGINT"]) process.on(how, () => { chrome.kill(); process.exit(1); });
try {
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
  };
  const ask = (method, params = {}) => new Promise((done) => { waiting.set(++id, done); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => (await ask("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
  await ask("Runtime.enable");
  await ask("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const t0 = performance.now();
  await ask("Page.navigate", { url: `${arg("--url", `${vite.resolvedUrls.local[0]}lab/grove.html`)}?view=${views[0]}&${arg("--query", "")}` });
  while (!(await run("!!(window.__grove && __grove.ready && __grove.pictures && __grove.frames > 20)"))) {
    if (performance.now() - t0 > 90000 || said.some((s) => s.startsWith("exception"))) { said.push(`gave up at: ${await run("document.querySelector('#say')?.textContent")}`); failed = true; break; }
    await pause(400);
  }
  console.log(`ready after ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  console.log(JSON.stringify(await run("({steps: __grove.steps, counts: __grove.counts})")));
  await run("document.querySelector('p').style.display = 'none'");
  // --cost: what each part of the scene costs, by leaving it out for a second and a half.
  if (!failed && process.argv.includes("--cost")) for (const part of ["", "clouds", "mirror", "grass", "flora", "rocks", "trees", ""]) {
    await run(`__grove.off.clear(); __grove.off.add("${part}")`);
    await pause(700);
    const f0 = await run("__grove.frames"), s0 = performance.now();
    await pause(1500);
    console.log(`without ${part || "nothing"}: ${((performance.now() - s0) / ((await run("__grove.frames")) - f0)).toFixed(1)} ms a frame`);
  }
  // --walk: hold W from places facing the water and a trunk, and say where that ends.
  if (!failed && process.argv.includes("--walk")) for (const from of ["[0,24,0,-20,0]", "[33,31,27,24,0]"]) {
    await run(`__grove.stand(${from}); dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" })); dispatchEvent(new KeyboardEvent("keydown", { code: "ShiftLeft" }))`);
    await pause(4000);
    console.log(`walked from ${from} to ${await run("dispatchEvent(new Event('blur')); __grove.at.toArray().map((v) => v.toFixed(1)).join()")}`);
  }
  for (const [v, place] of failed ? [] : places) {
    await run(`__grove.stand(${place})`);
    await pause(wait);
    const f0 = await run("__grove.frames"), s0 = performance.now();
    await pause(1000);
    console.log(`${v}: ${(((await run("__grove.frames")) - f0) / ((performance.now() - s0) / 1000)).toFixed(1)} frames a second`);
    const shot = await ask("Page.captureScreenshot", { format: "jpeg", quality: 92 });
    writeFileSync(join(out, `grove-${v}.jpg`), Buffer.from(shot.result.data, "base64"));
  }
  console.log(JSON.stringify(await run("(({ready, frames, pictures, errors}) => ({ready, frames, pictures, errors: [...new Set(errors)].slice(0, 4)}))(window.__grove ?? {})")));
  for (const s of [...new Set(said)].slice(0, 14)) console.log(s);
  ws.close();
} finally {
  chrome.kill();
  await Promise.race([vite.close(), pause(1500)]);
  await pause(300);
  if (!keep) rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
