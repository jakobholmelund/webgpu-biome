#!/usr/bin/env node
// What one load of a course's set makes on the page (lab/holes.html `mode=loadmem`), in headless Chrome: every typed
// array and ArrayBuffer of 1 MB or more made while the page loads the trees, totalled by the stack that made it, and
// how much of each is still alive once the garbage is collected; and the tab's and the graphics process's
// `footprint` (macOS) read every few tenths of a second, its highest during the load and where it settles.
//
//   node tools/loadmem.mjs <dev server url> [query] [--runs=3]
//   node tools/loadmem.mjs http://127.0.0.1:5711 "course=c01&look=stylized"
//
// Each run is two pages in one browser (one profile): `step=first` (the store emptied, the trees grown) and then
// `step=kept` (a reload: the trees taken from what the first kept). `--hash`: the pages hash the trees' arrays
// instead (`hash=1`), and nothing is measured. `--tag=<name>`: the hashes' file name (with GALLERY_OUT).

import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const args = process.argv.slice(2);
const runs = Number(args.find((a) => a.startsWith("--runs="))?.slice(7) ?? 1);
const hash = args.includes("--hash");
const tag = args.find((a) => a.startsWith("--tag="))?.slice(6) ?? "x";
const [base, query = ""] = args.filter((a) => !a.startsWith("--"));
if (!base) {
  console.error("usage: node tools/loadmem.mjs <dev server url> [query] [--runs=3] [--hash] [--tag=name]");
  process.exit(2);
}

/** Put in every page before its own scripts: the typed arrays' and ArrayBuffer's constructors noted while `__rec`. */
const inject = `(() => {
  const MB = 1 << 20;
  const made = [];
  const C0 = { ArrayBuffer: globalThis.ArrayBuffer };
  const note = (obj, bytes) => {
    if (!window.__rec || bytes < MB) return;
    const lines = (new Error().stack || "").split("\\n").slice(3, 9).map((l) => l.trim().replace(/^at /, "").replace(/\\(?https?:\\/\\/[^/]+\\//, "(").replace(/\\?[^:)]*/, "").replace(/:\\d+\\)?$/, ")"));
    made.push({ bytes, stack: lines.slice(0, 4).join(" < "), ref: new WeakRef(obj) });
  };
  const wrap = (name) => {
    const C = globalThis[name];
    if (!C) return;
    const P = new Proxy(C, {
      construct(target, a, nt) {
        const o = Reflect.construct(target, a, nt === P ? target : nt);
        if (!(a[0] instanceof C0.ArrayBuffer) && !(typeof SharedArrayBuffer !== "undefined" && a[0] instanceof SharedArrayBuffer)) note(o, o.byteLength);
        return o;
      },
    });
    // (An array's constructor is the global, as code comparing it to the global (three's vertex formats) expects.)
    C.prototype.constructor = P;
    globalThis[name] = P;
  };
  for (const n of ["Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float16Array", "Float32Array", "Float64Array", "ArrayBuffer"]) wrap(n);
  window.__allocSummary = () => {
    const by = new Map();
    let total = 0, alive = 0;
    for (const m of made) {
      const live = m.ref.deref() !== undefined;
      const e = by.get(m.stack) || { n: 0, mb: 0, aliveMb: 0 };
      e.n++;
      e.mb += m.bytes / MB;
      if (live) e.aliveMb += m.bytes / MB;
      by.set(m.stack, e);
      total += m.bytes / MB;
      if (live) alive += m.bytes / MB;
    }
    const rows = [...by.entries()].sort((a, b) => b[1].mb - a[1].mb).map(([stack, e]) => ({ mb: +e.mb.toFixed(1), n: e.n, aliveMb: +e.aliveMb.toFixed(1), stack }));
    return { count: made.length, mb: +total.toFixed(1), aliveMb: +alive.toFixed(1), rows };
  };
})();`;

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

async function footprintOf(pid) {
  try {
    const { stdout } = await run("footprint", ["-p", String(pid)]);
    const m = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(stdout);
    if (!m) return NaN;
    return Number(m[1]) * (m[2] === "GB" ? 1024 : m[2] === "KB" ? 1 / 1024 : 1);
  } catch {
    return NaN;
  }
}

async function oneRun(k) {
  const profile = mkdtempSync(join(tmpdir(), "trees-loadmem-"));
  const results = [];
  // (A browser of its own for each step, in the same profile: the second finds what the first kept, as a reload.)
  for (const step of ["first", "kept"]) results.push(await oneStep(k, step, profile));
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Chrome may still hold it.
  }
  return results;
}

async function oneStep(k, step, profile) {
  const proc = spawn(
    chrome,
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--window-size=1100,900", "--enable-unsafe-webgpu", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--js-flags=--expose-gc", "about:blank"],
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
  await send("Runtime.enable", {}, sessionId);
  await send("Page.enable", {}, sessionId);
  // (The page's workers seen come and go: when the trees' last one is gone, against the load's marks.)
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
  if (!hash) await send("Page.addScriptToEvaluateOnNewDocument", { source: inject }, sessionId);

  {
    let finished = false;
    let phase = "before";
    const t0 = Date.now();
    const marks = {};
    const workers = new Map();
    const samples = { renderer: [], gpu: [] };
    let sampling = true;
    const out = { step };
    const onMsg = (msg) => {
      if (msg.method === "Runtime.consoleAPICalled" && msg.sessionId === sessionId) {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
        if (text.startsWith("loadmem ") && !text.includes(":") && !text.startsWith("loadmem allocs")) marks[text.slice(8)] = Date.now() - t0;
        if (text === "loadmem start") phase = "load";
        else if (text === "loadmem end") phase = "after";
        else if (text.startsWith("heap? ")) {
          phase = "settled";
          (async () => {
            await send("HeapProfiler.enable", {}, sessionId);
            for (let i = 0; i < 3; i++) await send("HeapProfiler.collectGarbage", {}, sessionId);
            await send("Runtime.evaluate", { expression: "window.__heapAck({})" }, sessionId);
          })().catch((e) => console.log("gc failed:", e.message));
        } else if (text.startsWith("loadmem allocs ")) out.allocs = JSON.parse(text.slice(15));
        else {
          if (text.startsWith("loadmem")) out.line = text;
          console.log(`[${k}:${step}] ${text}`);
        }
        if (text === "done" || text.startsWith("failed:")) finished = true;
      }
      if (msg.method === "Target.attachedToTarget" && msg.sessionId === sessionId && msg.params.targetInfo.type === "worker") workers.set(msg.params.sessionId, { up: Date.now() - t0, gone: NaN });
      if (msg.method === "Target.detachedFromTarget" && msg.sessionId === sessionId && workers.has(msg.params.sessionId)) workers.get(msg.params.sessionId).gone = Date.now() - t0;
      if (msg.method === "Runtime.exceptionThrown" && msg.sessionId === sessionId) console.log("exception:", msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
    };
    listeners.push(onMsg);
    await send("Page.navigate", { url: `${base.replace(/\/$/, "")}/lab/holes.html?mode=loadmem&step=${step}&tag=${tag}${hash ? "&hash=1" : ""}&${query}` }, sessionId);
    // (The tab's process and the graphics process, read while the page loads: the largest renderer is the tab's.)
    const sampler = (async () => {
      while (sampling) {
        let info;
        try {
          info = (await send("SystemInfo.getProcessInfo")).processInfo;
        } catch {
          info = [];
        }
        const renderers = info.filter((p) => p.type === "renderer").map((p) => p.id);
        const gpus = info.filter((p) => p.type === "GPU").map((p) => p.id);
        const r = Math.max(...(await Promise.all(renderers.map(footprintOf))).filter(Number.isFinite), 0);
        const g = Math.max(...(await Promise.all(gpus.map(footprintOf))).filter(Number.isFinite), 0);
        samples.renderer.push({ phase, mb: r, t: Date.now() - t0 });
        samples.gpu.push({ phase, mb: g });
        await new Promise((res) => setTimeout(res, 150));
      }
    })();
    const started = Date.now();
    while (!finished && Date.now() - started < 10 * 60 * 1000) await new Promise((r) => setTimeout(r, 250));
    sampling = false;
    await sampler;
    listeners.splice(listeners.indexOf(onMsg), 1);
    if (!hash) {
      const of = (s, ph) => s.filter((x) => ph.includes(x.phase)).map((x) => x.mb);
      const max = (a) => (a.length ? Math.round(Math.max(...a)) : NaN);
      const last = (a) => (a.length ? Math.round(a[a.length - 1]) : NaN);
      // (Marks and the workers' end, in ms from the load's start; and the tab's footprint at each mark.)
      const from = marks.start ?? 0;
      const at = (t) => {
        const before = samples.renderer.filter((x) => x.t <= t);
        return before.length ? Math.round(before[before.length - 1].mb) : NaN;
      };
      out.marks = Object.fromEntries(Object.entries(marks).map(([k, t]) => [k, { ms: t - from, tabMb: at(t) }]));
      out.workers = [...workers.values()].map((w) => ({ up: w.up - from, gone: Number.isNaN(w.gone) ? "alive" : w.gone - from }));
      out.footprint = {
        before: last(of(samples.renderer, ["before"])),
        tabPeak: max(of(samples.renderer, ["load", "after"])),
        tabSettled: last(of(samples.renderer, ["after"])),
        gpuBefore: last(of(samples.gpu, ["before"])),
        gpuPeak: max(of(samples.gpu, ["load", "after"])),
        gpuSettled: last(of(samples.gpu, ["after"])),
        samples: samples.renderer.length,
      };
    }
    ws.close();
    proc.kill();
    await new Promise((r) => proc.once("exit", r));
    return out;
  }
}

const all = [];
for (let k = 0; k < runs; k++) all.push(...(await oneRun(k)));
if (!hash)
  for (const r of all) {
    console.log(`\n== ${r.step}: ${r.line ?? ""}`);
    console.log(`footprint MB: ${JSON.stringify(r.footprint)}`);
    console.log(`marks: ${JSON.stringify(r.marks)}; workers (ms from start): ${JSON.stringify(r.workers)}`);
    if (r.allocs) {
      console.log(`buffers ≥1 MB: ${r.allocs.count}, ${r.allocs.mb} MB made, ${r.allocs.aliveMb} MB alive at the end`);
      for (const row of r.allocs.rows.slice(0, 25)) console.log(`  ${String(row.mb).padStart(7)} MB ×${String(row.n).padStart(3)} (alive ${row.aliveMb})  ${row.stack}`);
    }
  }
const jsonOut = args.find((a) => a.startsWith("--json="))?.slice(7);
if (jsonOut) (await import("node:fs")).writeFileSync(jsonOut, JSON.stringify(all.map((r) => ({ step: r.step, footprint: r.footprint, marks: r.marks, workers: r.workers, mb: r.allocs?.mb, n: r.allocs?.count, aliveMb: r.allocs?.aliveMb, rows: r.allocs?.rows }))));
process.exit(0);
