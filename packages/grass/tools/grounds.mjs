#!/usr/bin/env node
// Runs the ground pictures' bench (lab/grounds.html) in headless Chrome, prints what it logs, and saves its
// pictures (`groundLayer`) or compares them byte for byte with pictures saved before: a page that is not hidden,
// so its frames come when they should (a hidden pane draws one every second or two).
//
//   node tools/grounds.mjs <dev server url> [query] [--save <dir>] [--compare <dir>] [--page relief --shots <dir>] [--cpu <rate>] [--headed]
//   node tools/grounds.mjs http://127.0.0.1:5714 "rows=15&runs=3" --save /tmp/grounds-0.1.6
//   node tools/grounds.mjs http://127.0.0.1:5714 "rows=15&runs=3" --compare /tmp/grounds-0.1.6
//   node tools/grounds.mjs http://127.0.0.1:5714 "holes=17" --page holes [--snap <dir>]
//   node tools/grounds.mjs http://127.0.0.1:5714 "turf=on" --page turf --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 "materials=generated" --page turf --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 --page canopy --plain   (regenerate src/canopyTable.ts)
//   node tools/grounds.mjs http://127.0.0.1:5714 --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 "compare=stillwater&canopy=on" --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 --page contacts --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 --page stillwater --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=truth --page stillwater --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 "compare=truth&canopy=on&stillwater=on" --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=course --page stillwater --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=course --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 --page course --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=macro --page stillwater --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=macro --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=macro-filter --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 compare=turf-detail --page turf-motion --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 --page green-study --plain
//   node tools/grounds.mjs http://127.0.0.1:5714 --page mowing-edges --plain
//
// A page that logs `measure <label>` is measured then: the heap after a collection, its JavaScript objects and the
// ArrayBuffers' memory apart (`--snap <dir>`: and a heap snapshot, <label>.heapsnapshot); then `__measured()` lets it go on.
//
// `--cpu 4` slows the page's processor four times (DevTools' CPU throttling), as a stand-in for a phone.
// `--browser brave` runs Brave instead of Chrome; `--plain` leaves out `--enable-unsafe-webgpu`, so the browser's
// WebGPU is what anyone's is, with its default settings.
// The dev server is the package's own (`pnpm dev`). `--headed` opens a window instead (only when asked).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCourse, checkMowingEdges } from "./course.mjs";
import { checkContacts, timeTurfStudy, timeStillwater } from "./stillwater.mjs";
import { canopyTable, sampleCanopy, turfMotion } from "./canopy.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const saveDir = flag("--save");
const compareDir = flag("--compare");
const page = flag("--page") ?? "grounds";
const shotsDir = flag("--shots");
const cpuRate = Number(flag("--cpu") ?? 1);
const headed = args.includes("--headed");
const snapDir = flag("--snap");
const browserName = flag("--browser") ?? "chrome";
const plain = args.includes("--plain");
const [base, query = ""] = args.filter((a) => !a.startsWith("--"));
if (!base) {
  console.error("usage: node tools/grounds.mjs <dev server url> [query] [--save dir] [--compare dir] [--headed]");
  process.exit(2);
}
const chrome = browserName === "brave" ? "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "grass-grounds-"));
const proc = spawn(
  chrome,
  [
    ...(headed ? [] : ["--headless=new"]),
    "--mute-audio",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1100,900",
    ...(plain ? [] : ["--enable-unsafe-webgpu"]),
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
const measuring = [];
const heaps = [];
let failed = false;
listeners.push((msg) => {
  if (msg.method === "Runtime.consoleAPICalled" && msg.sessionId === sessionId) {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    console.log(text);
    if (text === "done") finished = true;
    if (text.startsWith("measure ")) measuring.push(text.slice(8));
    if (text.startsWith("failed:")) finished = failed = true;
  }
  if (msg.method === "Runtime.exceptionThrown" && msg.sessionId === sessionId) {
    console.log("exception:", msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
  }
});
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
if (cpuRate > 1) {
  await send("Emulation.setCPUThrottlingRate", { rate: cpuRate }, sessionId);
  console.log(`cpu slowed ${cpuRate}x`);
}
const calibrate = page === "canopy";
const motion = page === "turf-motion";
const contacts = page === "contacts";
const paired = page === "stillwater";
const course = page === "course";
const mowing = page === "mowing-edges";
const study = page === "green-study" || page === "collar-study";
const turf = page === "turf" || study || motion || contacts || paired || course || mowing;
const targetPage = calibrate ? "index.html?scene=golf-green&fresh&quiet&canopy=off"
  : turf ? `index.html?scene=${page === "collar-study" ? "golf-collar" : "golf-green"}&fresh&quiet&` + query : page + ".html?" + query;
if (calibrate) {
  await send("Emulation.setDeviceMetricsOverride", { width: 384, height: 256, deviceScaleFactor: 1, mobile: false }, sessionId);
}
if (turf) {
  await send("Emulation.setDeviceMetricsOverride", { width: paired || course || mowing ? 1920 : 1280, height: paired || course || mowing ? 1080 : 720, deviceScaleFactor: 1, mobile: false }, sessionId);
}
await send("Page.navigate", { url: `${base.replace(/\/$/, "")}/lab/${targetPage}` }, sessionId);
const started = Date.now();
if (turf || calibrate) {
  // The turf page uses the lab's Measure button. Calibration and
  // motion use their own camera paths in the same lab.
  const run = async () => {
    const lab = window.__grassLab;
    const cuts = lab.scenes.filter(sc => sc.turfView);
    if (cuts.length !== 4) throw new Error("Expected four golf cuts");
    for (const sc of cuts) {
      lab.applyScene(lab.scenes.indexOf(sc));
      const report = await lab.measure();
      const params = new URLSearchParams(location.search);
      const mode = params.get("materials");
      if (params.has("course") && !report.text.includes("Course Scale " + params.get("course") + " ·")) {
        throw new Error("Wrong Course Scale setting for " + sc.id);
      }
      if (params.has("truth") && !report.text.includes("Ground Truth " + params.get("truth") + " ·")) {
        throw new Error("Wrong Ground Truth setting for " + sc.id);
      }
      if (params.has("stillwater") && !report.text.includes("Stillwater " + params.get("stillwater") + " ·")) {
        throw new Error("Wrong Stillwater setting for " + sc.id);
      }
      if (params.has("canopy") && !report.text.includes("Canopy " + params.get("canopy") + " ·")) {
        throw new Error("Wrong Canopy setting for " + sc.id);
      }
      if (mode && !report.text.includes("· " + mode + " ·")) {
        throw new Error(mode + " turf did not load for " + sc.id);
      }
      console.log(sc.id, report.text);
      if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
    }
  };
  while (Date.now() - started < 90000 && !(await send("Runtime.evaluate", { expression: "!!window.__grassLab" }, sessionId)).result.value) {
    await new Promise(r => setTimeout(r, 100));
  }
  const measure = mowing ? checkMowingEdges : study ? timeTurfStudy : course ? checkCourse : calibrate ? sampleCanopy : motion ? turfMotion : contacts ? checkContacts : paired ? timeStillwater : run;
  const result = await send("Runtime.evaluate", { expression: `(${measure.toString()})()`, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) {
    console.error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    failed = true;
  }
  if (calibrate && !failed) {
    writeFileSync(new URL("../src/canopyTable.ts", import.meta.url), canopyTable(result.result.value));
  }
  finished = true;
}
const MB = (b) => (b / 1048576).toFixed(1);
while (!finished && Date.now() - started < 20 * 60 * 1000) {
  await new Promise((r) => setTimeout(r, 250));
  while (measuring.length) {
    const label = measuring.shift();
    // (Twice, a second apart: what a first collection lets go of may free more in a second.)
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      await send("HeapProfiler.collectGarbage", {}, sessionId);
    }
    const u = await send("Runtime.getHeapUsage", {}, sessionId);
    const row = { label, js: u.usedSize, buffers: u.backingStorageSize ?? 0 };
    heaps.push(row);
    console.log(`heap ${label}: ${MB(row.js + row.buffers)} MB (objects ${MB(row.js)}, ArrayBuffers ${MB(row.buffers)})`);
    if (snapDir) {
      mkdirSync(snapDir, { recursive: true });
      const chunks = [];
      const take = (msg) => {
        if (msg.method === "HeapProfiler.addHeapSnapshotChunk" && msg.sessionId === sessionId) chunks.push(msg.params.chunk);
      };
      listeners.push(take);
      await send("HeapProfiler.enable", {}, sessionId);
      await send("HeapProfiler.takeHeapSnapshot", { reportProgress: false, captureNumericValue: false }, sessionId);
      listeners.splice(listeners.indexOf(take), 1);
      writeFileSync(join(snapDir, `${label}.heapsnapshot`), chunks.join(""));
      console.log(`snapshot ${label}: ${join(snapDir, `${label}.heapsnapshot`)}`);
    }
    await send("Runtime.evaluate", { expression: "window.__measured?.()" }, sessionId);
  }
}
if (heaps.length > 1) {
  const first = heaps.find((h) => h.label === "empty");
  if (first) for (const h of heaps) if (h !== first) console.log(`heap over empty, ${h.label}: ${MB(h.js + h.buffers - first.js - first.buffers)} MB (objects ${MB(h.js - first.js)}, ArrayBuffers ${MB(h.buffers - first.buffers)})`);
}

if (finished && !failed && shotsDir) {
  mkdirSync(shotsDir, { recursive: true });
  const got = (await send("Runtime.evaluate", { expression: "window.__shots ?? []", returnByValue: true }, sessionId)).result.value;
  for (const s of got) writeFileSync(join(shotsDir, `${s.name}.png`), Buffer.from(s.png, "base64"));
  console.log(`shots: ${got.length} saved in ${shotsDir}`);
}
let differs = false;
if (finished && !failed && (saveDir || compareDir)) {
  const evalValue = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result.value;
  const rows = await evalValue("window.__rows");
  if (saveDir) mkdirSync(saveDir, { recursive: true });
  for (let row = 0; row < rows; row++) {
    const px = Buffer.from(await evalValue(`window.__layer(${row})`), "base64");
    if (saveDir) writeFileSync(join(saveDir, `${row}.bin`), px);
    if (compareDir) {
      const file = join(compareDir, `${row}.bin`);
      if (!existsSync(file)) {
        console.log(`compare ${row}: no saved picture`);
        differs = true;
        continue;
      }
      const old = readFileSync(file);
      if (old.length !== px.length) {
        console.log(`compare ${row}: ${px.length} bytes, saved ${old.length}`);
        differs = true;
        continue;
      }
      let n = 0;
      let most = 0;
      const byChannel = [0, 0, 0, 0];
      for (let i = 0; i < px.length; i++) {
        const d = Math.abs(px[i] - old[i]);
        if (d) {
          n++;
          byChannel[i & 3]++;
          if (d > most) most = d;
        }
      }
      if (n) differs = true;
      console.log(`compare ${row}: ${n === 0 ? "identical" : `${n} bytes differ (r g b a: ${byChannel.join(" ")}), most by ${most}`}`);
    }
  }
  if (compareDir) console.log(differs ? "compare: DIFFERENT" : "compare: all identical");
}
ws.close();
proc.kill();
try {
  rmSync(profile, { recursive: true, force: true });
} catch {
  // Chrome may still hold it.
}
process.exit(finished && !failed ? 0 : 1);
