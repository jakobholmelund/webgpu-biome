#!/usr/bin/env node
// Runs the lab's hole-change bench (lab/holes.html) in headless Chrome and prints what it logs: a page that is
// not hidden, so its frames come when they should (a hidden pane draws one every second or two).
//
//   node tools/holes.mjs <dev server url> [query]
//   node tools/holes.mjs http://127.0.0.1:5711 "course=c01&holes=1-6&lib=base"
//   node tools/holes.mjs http://127.0.0.1:5711 "course=c01&holes=1&mode=load" --throttle=4
//   node tools/holes.mjs http://127.0.0.1:5711 "lib=base" --page=compile   (lab/compile.html: the pipelines timed)
//
// The dev server is the package's own (`pnpm dev`), started with GALLERY_OUT if the bench should keep its
// results and pictures. `--headed` opens a window instead (only when asked: never steal focus otherwise).
// `mode=heap` has this script collect the garbage and read the page's heap at each mark the page asks for
// (`--snapshot=<dir>`: and a heap snapshot there at each).

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
/** `--throttle=4`: the page's CPU slowed fourfold (CDP `Emulation.setCPUThrottlingRate`), as a phone stands in for. */
/** `--cpuprofile=<file>`: the page's whole run sampled by DevTools (every 0.5 ms), written there at the end. */
const cpuprofile = args.find((a) => a.startsWith("--cpuprofile="))?.slice("--cpuprofile=".length) ?? null;
const throttle = Number(args.find((a) => a.startsWith("--throttle="))?.slice("--throttle=".length) ?? 1);
const [base, query = ""] = args.filter((a) => !a.startsWith("--"));
if (!base) {
  console.error("usage: node tools/holes.mjs <dev server url> [query] [--headed]");
  process.exit(2);
}
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "trees-holes-"));
const proc = spawn(
  chrome,
  [
    ...(headed ? [] : ["--headless=new"]),
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1100,900",
    "--enable-unsafe-webgpu",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const wsUrl = await new Promise((resolve, reject) => {
  let err = "";
  const timer = setTimeout(() => reject(new Error("Chrome did not open DevTools within 15 s")), 15000);
  proc.stderr.on("data", (c) => {
    err += c;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
const listeners = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(String(ev.data));
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  } else for (const fn of listeners) fn(msg);
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
const { targetInfos } = await send("Target.getTargets");
const target = targetInfos.find((t) => t.type === "page");
const { sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
let finished = false;
/** `--snapshot=<dir>`: a heap snapshot at each of the page's `heap?` marks, written there (`<mark>.heapsnapshot`). */
const snapshotDir = args.find((a) => a.startsWith("--snapshot="))?.slice("--snapshot=".length) ?? null;
/**
 * The page's `heap? <mark>` (`mode=heap`): the garbage collected, then what the page's JavaScript holds (its heap,
 * and the ArrayBuffers' memory outside it), handed back to the page (`__heapAck`), which logs it and goes on.
 */
const heapMark = async (mark) => {
  await send("HeapProfiler.enable", {}, sessionId);
  for (let i = 0; i < 3; i++) await send("HeapProfiler.collectGarbage", {}, sessionId);
  const use = await send("Runtime.getHeapUsage", {}, sessionId);
  if (snapshotDir) {
    const { createWriteStream, mkdirSync } = await import("node:fs");
    mkdirSync(snapshotDir, { recursive: true });
    const out = createWriteStream(join(snapshotDir, `${mark.replace(/[^\w-]+/g, "-")}.heapsnapshot`));
    const chunk = (msg) => {
      if (msg.method === "HeapProfiler.addHeapSnapshotChunk" && msg.sessionId === sessionId) out.write(msg.params.chunk);
    };
    listeners.push(chunk);
    await send("HeapProfiler.takeHeapSnapshot", { reportProgress: false, captureNumericValue: false }, sessionId);
    listeners.splice(listeners.indexOf(chunk), 1);
    await new Promise((r) => out.end(r));
  }
  await send("Runtime.evaluate", { expression: `window.__heapAck(${JSON.stringify(use)})` }, sessionId);
};
listeners.push((msg) => {
  if (msg.method === "Runtime.consoleAPICalled" && msg.sessionId === sessionId) {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    if (text.startsWith("heap? ")) {
      heapMark(text.slice(6)).catch((e) => console.log("heap mark failed:", e.message));
      return;
    }
    console.log(text);
    if (text === "done" || text.startsWith("failed:")) finished = true;
  }
  if (msg.method === "Runtime.exceptionThrown" && msg.sessionId === sessionId) {
    console.log("exception:", msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
  }
});
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
if (throttle > 1) {
  await send("Emulation.setCPUThrottlingRate", { rate: throttle }, sessionId);
  // (The page's workers slowed alike: a phone's cores are all slower.)
  listeners.push((msg) => {
    if (msg.method !== "Target.attachedToTarget" || msg.sessionId !== sessionId) return;
    const worker = msg.params.sessionId;
    send("Emulation.setCPUThrottlingRate", { rate: throttle }, worker)
      // (DevTools slows pages only, not their workers: a worker's jobs run at the machine's own pace.)
      .catch(() => {})
      .then(() => send("Runtime.runIfWaitingForDebugger", {}, worker).catch(() => {}));
  });
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
}
if (cpuprofile) {
  await send("Profiler.enable", {}, sessionId);
  await send("Profiler.setSamplingInterval", { interval: 500 }, sessionId);
  await send("Profiler.start", {}, sessionId);
}
/** `--page=compile`: another of the lab's pages (lab/compile.html), run the same way. */
const page = args.find((a) => a.startsWith("--page="))?.slice("--page=".length) ?? "holes";
await send("Page.navigate", { url: `${base.replace(/\/$/, "")}/lab/${page}.html?${query}` }, sessionId);
const started = Date.now();
while (!finished && Date.now() - started < 30 * 60 * 1000) await new Promise((r) => setTimeout(r, 250));
if (cpuprofile) {
  const { profile: p } = await send("Profiler.stop", {}, sessionId);
  writeFileSync(cpuprofile, JSON.stringify(p));
  console.log(`profile written to ${cpuprofile}`);
}
ws.close();
proc.kill();
try {
  rmSync(profile, { recursive: true, force: true });
} catch {
  // Chrome may still hold it.
}
process.exit(finished ? 0 : 1);
