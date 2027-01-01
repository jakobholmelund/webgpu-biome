#!/usr/bin/env node
// Headless Chrome Retina capture + rAF telemetry + dispose leak check for
// `/packages/biome/lab/photogrammetry.html` (`--headless=new --mute-audio --enable-unsafe-webgpu`).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOL_DIR, "../../..");
const OUT_DIR = resolve(ROOT, "acceptance-out/photogrammetry");
const ARTIFACT_CAP_DIR = process.env.ARTIFACT_CAP_DIR || null;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

function findChrome() {
  for (const p of CHROME_CANDIDATES) if (existsSync(p)) return p;
  throw new Error("No Chrome binary found.");
}

async function startVite() {
  const biomeRequire = createRequire(resolve(ROOT, "packages/biome/package.json"));
  const { createServer } = await import(pathToFileURL(biomeRequire.resolve("vite")).href);
  const threeEntry = biomeRequire.resolve("three");
  const threeWebgpu = biomeRequire.resolve("three/webgpu");
  const threeTsl = biomeRequire.resolve("three/tsl");
  const threePkgDir = resolve(dirname(threeEntry), "..");

  const vite = await createServer({
    configFile: false,
    root: ROOT,
    logLevel: "silent",
    resolve: {
      dedupe: ["three"],
      alias: [
        { find: /^webgpu-clouds$/, replacement: resolve(ROOT, "packages/clouds/src/index.ts") },
        { find: /^webgpu-clouds\/shaders$/, replacement: resolve(ROOT, "packages/clouds/src/shaders.ts") },
        { find: /^webgpu-stage$/, replacement: resolve(ROOT, "packages/stage/src/index.ts") },
        { find: /^webgpu-trees$/, replacement: resolve(ROOT, "packages/trees/src/index.ts") },
        { find: /^webgpu-grass$/, replacement: resolve(ROOT, "packages/grass/src/index.ts") },
        { find: /^webgpu-rocks$/, replacement: resolve(ROOT, "packages/rocks/src/index.ts") },
        { find: /^webgpu-flora$/, replacement: resolve(ROOT, "packages/flora/src/index.ts") },
        { find: /^webgpu-biome$/, replacement: resolve(ROOT, "packages/biome/src/index.ts") },
        { find: /^webgpu-clusters$/, replacement: resolve(ROOT, "packages/clusters/src/index.ts") },
        { find: /^three\/webgpu$/, replacement: threeWebgpu },
        { find: /^three\/tsl$/, replacement: threeTsl },
        { find: /^three$/, replacement: resolve(threePkgDir, "build/three.module.js") },
        { find: /^three\/addons\/(.*)$/, replacement: resolve(threePkgDir, "examples/jsm/$1") },
      ],
    },
    optimizeDeps: { noDiscovery: true, include: [] },
    worker: { format: "es" },
    server: { port: 0, host: "127.0.0.1", hmr: false, fs: { allow: [ROOT] } },
  });
  await vite.listen();
  const addr = vite.httpServer.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      vite.httpServer?.closeAllConnections?.();
      await Promise.race([vite.close().catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
    },
  };
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  if (ARTIFACT_CAP_DIR) mkdirSync(ARTIFACT_CAP_DIR, { recursive: true });
  const profileDir = mkdtempSync(join(tmpdir(), "photo-poc-"));
  const vite = await startVite();
  let proc = null;
  let ws = null;

  try {
    proc = spawn(
      findChrome(),
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profileDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--mute-audio",
        "--window-size=1728,1080",
        "--enable-unsafe-webgpu",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );

    const wsUrl = await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("Chrome DevTools timeout")), 15000);
      let stderr = "";
      proc.stderr.on("data", (c) => {
        stderr += c.toString("utf8");
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
        if (m) {
          clearTimeout(t);
          res(m[1]);
        }
      });
      proc.on("exit", (code) => {
        clearTimeout(t);
        rej(new Error(`Chrome exited ${code}: ${stderr}`));
      });
    });

    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", rej, { once: true });
    });

    let nextId = 1;
    const pending = new Map();
    const pageErrors = [];
    const consoleErrors = [];
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        pageErrors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || "unknown exception");
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });

    const send = (method, params = {}, sessionId) =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });

    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Emulation.setDeviceMetricsOverride", { width: 1728, height: 1080, deviceScaleFactor: 2, mobile: false }, sessionId);

    const evalJs = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };

    const pageUrl = `${vite.baseUrl}/packages/biome/lab/photogrammetry.html`;
    await send("Page.navigate", { url: pageUrl }, sessionId);

    // Wait for lab ready (up to 90 s for first-load .cmesh + 1k texture array upload + Cambium bake)
    let ready = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
      try {
        const ok = await evalJs("Boolean(window.__photogrammetryLab && window.__photogrammetryLab.ready)");
        if (ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!ready) throw new Error(`photogrammetry lab did not become ready. pageErrors=${JSON.stringify(pageErrors)} consoleErrors=${JSON.stringify(consoleErrors)}`);

    // Warm 15 frames so shader compilation finishes completely before steady-state rAF timing.
    await evalJs(`new Promise((resolve) => {
      let n = 0;
      const step = () => { if (++n >= 15) resolve(); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    })`);

    // Measure live steady-state rAF pacing over ~90 frames (~1.5 s @ 60 fps)
    const rafStats = await evalJs(`new Promise((resolve) => {
      const deltas = [];
      let prev = performance.now();
      let count = 0;
      const step = (now) => {
        if (count > 0) deltas.push(now - prev);
        prev = now;
        count++;
        if (count >= 91) {
          const sorted = deltas.slice().sort((a, b) => a - b);
          const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
          resolve({
            samples: deltas.length,
            realRafFps: Number((1000 / Math.max(1, mean)).toFixed(1)),
            realMeanMs: Number(mean.toFixed(2)),
            realP50Ms: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(2)),
            realP95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
            realMaxMs: Number(sorted[sorted.length - 1].toFixed(2)),
            framesOver22Ms: deltas.filter((d) => d > 22).length,
          });
          return;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    })`);

    const meta = await evalJs(`({
      sourceTriTotal: window.__photogrammetryLab.sourceTriTotal,
      instanceCount: window.__photogrammetryLab.instanceCount,
      treeCount: window.__photogrammetryLab.treeCount,
      floraCount: window.__photogrammetryLab.floraCount,
      shots: window.__photogrammetryLab.shots,
      beforeDisposeCounts: window.__photogrammetryLab.getGpuResourceCounts(),
      threeMem: window.__photogrammetryLab.getThreeMemory(),
      stats: window.__photogrammetryLab.getStats(),
      gpuErrors: window.__gpuErrors || [],
    })`);

    const captures = [];
    for (let i = 0; i < meta.shots.length; i++) {
      await evalJs(`window.__photogrammetryLab.setShot(${i})`);
      await new Promise((r) => setTimeout(r, 120));
      const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, sessionId);
      const buf = Buffer.from(data, "base64");
      const file = join(OUT_DIR, `${meta.shots[i]}.png`);
      writeFileSync(file, buf);
      if (ARTIFACT_CAP_DIR) writeFileSync(join(ARTIFACT_CAP_DIR, `${meta.shots[i]}.png`), buf);
      const shotStats = await evalJs("window.__photogrammetryLab.getStats()");
      captures.push({
        id: meta.shots[i],
        file,
        visibleClusters: shotStats?.visibleClusters ?? 0,
        visibleTriangles: shotStats?.visibleTriangles ?? 0,
        hwClusters: shotStats?.hwClusters ?? 0,
        swClusters: shotStats?.swClusters ?? 0,
        totalGpuMs: shotStats ? Number(shotStats.totalGpuMs.toFixed(2)) : 0,
      });
    }

    // Verify clean full disposal
    const afterDisposeCounts = await evalJs(`(window.__photogrammetryLab.dispose(), window.__photogrammetryLab.getGpuResourceCounts())`);
    const result = {
      rafStats,
      ...meta,
      afterDisposeCounts,
      captures,
      pageErrors,
      consoleErrors,
    };
    console.log(JSON.stringify(result, null, 2));
    if (pageErrors.length > 0 || consoleErrors.length > 0 || (meta.gpuErrors?.length ?? 0) > 0) {
      process.exitCode = 1;
    }
  } finally {
    try { ws?.close(); } catch {}
    try { proc?.kill("SIGTERM"); } catch {}
    await vite.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
