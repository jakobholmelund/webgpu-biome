#!/usr/bin/env node
// Headless Chrome WebGPU soak test + multi-province visual capture harness for Phase 6.
// Runs strictly headless & muted (--headless=new --mute-audio --enable-unsafe-webgpu).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOL_DIR, "../../..");
const CAPTURE_DIR = resolve(ROOT, "docs/endless-world-captures");

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

const PROVINCE_TARGETS = [
  "temperateBroadleafValley",
  "pacificCathedralGorge",
  "montaneLarchAlpine",
  "mediterraneanLimestoneKarst",
  "redRockSandstoneCanyon",
];

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (existsSync(p)) return p;
  }
  throw new Error(`No Chrome binary found (tried: ${CHROME_CANDIDATES.join(", ")})`);
}

async function startWorkspaceViteServer() {
  const biomeRequire = createRequire(resolve(ROOT, "packages/biome/package.json"));
  const { createServer: createViteServer } = await import(pathToFileURL(biomeRequire.resolve("vite")).href);
  const threeEntry = biomeRequire.resolve("three");
  const threeWebgpu = biomeRequire.resolve("three/webgpu");
  const threeTsl = biomeRequire.resolve("three/tsl");
  const threePkgDir = resolve(dirname(threeEntry), "..");

  const faviconPlugin = {
    name: "flythrough-soak-middleware",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = decodeURIComponent((req.url ?? "/").split("?")[0]);
        if (pathname === "/favicon.ico") {
          res.statusCode = 204;
          res.end();
          return;
        }
        next();
      });
    },
  };

  const vite = await createViteServer({
    configFile: false,
    root: ROOT,
    logLevel: "silent",
    plugins: [faviconPlugin],
    resolve: {
      dedupe: ["three"],
      alias: [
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
    server: {
      port: 0,
      host: "127.0.0.1",
      hmr: false,
      fs: { allow: [ROOT] },
    },
  });

  await vite.listen();
  const addr = vite.httpServer.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      vite.httpServer?.closeAllConnections?.();
      await Promise.race([
        vite.close().catch(() => {}),
        new Promise((res) => setTimeout(res, 1500)),
      ]);
    },
  };
}

async function launchChromeCdp(chromePath, profileDir) {
  mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    chromePath,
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

  const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => rejectUrl(new Error("Chrome did not open DevTools WebSocket within 15 s")), 15000);
    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener("open", () => resolveOpen(), { once: true });
    ws.addEventListener("error", (e) => rejectOpen(new Error(`WebSocket error: ${String(e)}`)), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("close", () => {
    for (const p of pending.values()) p.reject(new Error("DevTools WebSocket closed"));
    pending.clear();
  });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result);
      return;
    }
    const set = listeners.get(msg.method);
    if (set) for (const fn of set) fn(msg.params, msg.sessionId);
  });

  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolveMsg, rejectMsg) => {
      const id = nextId++;
      pending.set(id, { resolve: resolveMsg, reject: rejectMsg });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const on = (method, fn) => {
    let set = listeners.get(method);
    if (!set) listeners.set(method, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  };

  const { targetInfos } = await send("Target.getTargets");
  let pageTarget = targetInfos.find((t) => t.type === "page");
  if (!pageTarget) {
    const created = await send("Target.createTarget", { url: "about:blank" });
    pageTarget = { targetId: created.targetId };
  }
  const { sessionId } = await send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Log.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width: 1728, height: 1080, deviceScaleFactor: 2, mobile: false }, sessionId);

  const pageErrors = [];
  on("Runtime.exceptionThrown", (p) => {
    const msg = p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? "Runtime exception";
    pageErrors.push(msg);
  });
  on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") {
      const text = (p.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ");
      pageErrors.push(`console.error: ${text}`);
    }
  });
  on("Log.entryAdded", (p) => {
    if (p.entry?.level === "error") {
      pageErrors.push(`log.error: ${p.entry.text} (${p.entry.url ?? ""})`);
    }
  });

  const evalJs = async (body, timeoutMs = 60000) => {
    const res = await Promise.race([
      send(
        "Runtime.evaluate",
        {
          expression: `(async () => {\n${body}\n})()`,
          awaitPromise: true,
          returnByValue: true,
        },
        sessionId,
      ),
      new Promise((_, rejectTimeout) => setTimeout(() => rejectTimeout(new Error(`eval timed out after ${timeoutMs} ms`)), timeoutMs)),
    ]);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "Evaluation failed");
    }
    return res.result?.value;
  };

  const navigate = async (url) => {
    pageErrors.length = 0;
    const loaded = new Promise((resolveLoad) => {
      const off = on("Page.loadEventFired", () => {
        off();
        resolveLoad();
      });
    });
    await send("Page.navigate", { url }, sessionId);
    await loaded;
  };

  const screenshotPng = async (outPath) => {
    const { data } = await send("Page.captureScreenshot", { format: "png", fromSurface: true }, sessionId);
    writeFileSync(outPath, Buffer.from(data, "base64"));
    return data;
  };

  const browserVersion = await send("Browser.getVersion");

  return {
    browserVersion,
    pageErrors,
    evalJs,
    navigate,
    screenshotPng,
    async close() {
      const exited = new Promise((res) => {
        if (proc.exitCode !== null || proc.signalCode !== null) {
          res();
          return;
        }
        proc.once("exit", () => res());
      });
      try {
        await Promise.race([send("Browser.close"), new Promise((res) => setTimeout(res, 1000))]);
      } catch {}
      try { ws.close(); } catch {}
      try { proc.kill("SIGTERM"); } catch {}
      await Promise.race([
        exited,
        new Promise((res) => setTimeout(() => {
          try { proc.kill("SIGKILL"); } catch {}
          res();
        }, 1500)),
      ]);
    },
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

async function main() {
  mkdirSync(CAPTURE_DIR, { recursive: true });
  const chromePath = findChrome();
  const profileDir = mkdtempSync(join(tmpdir(), "webgpu-biome-soak-"));
  const server = await startWorkspaceViteServer();
  const browser = await launchChromeCdp(chromePath, profileDir);

  try {
    const url = `${server.baseUrl}/packages/biome/lab/flythrough.html?scans=1&cycle=2`;
    await browser.navigate(url);

    // Wait for lab bootstrap + scans + cycle=2 check
    const bootState = await browser.evalJs(`
      const start = performance.now();
      while (!window.__flythroughLab?.ready) {
        if (performance.now() - start > 170000) throw new Error("Timed out waiting for __flythroughLab.ready");
        await new Promise((r) => setTimeout(r, 100));
      }
      return {
        cycleResult: window.__cycleResult,
        startGpu: window.__flythroughLab.getGpuCounts(),
        startTel: window.__flythroughLab.getTelemetry(),
      };
    `, 180000);

    if (!bootState.cycleResult) {
      throw new Error("Expected window.__cycleResult from ?cycle=2 check");
    }
    if (bootState.cycleResult.afterDisposeCounts.buffers !== 0 || bootState.cycleResult.afterDisposeCounts.textures !== 0) {
      throw new Error(`GPU leak on world.dispose(): ${JSON.stringify(bootState.cycleResult.afterDisposeCounts)}`);
    }
    const memDeltaGeom = bootState.cycleResult.endMem.geometries - bootState.cycleResult.startMem.geometries;
    const memDeltaTex = bootState.cycleResult.endMem.textures - bootState.cycleResult.startMem.textures;
    if (memDeltaGeom > 2 || memDeltaTex > 2) {
      throw new Error(`Three.js memory leak across ?cycle=2: dGeom=${memDeltaGeom}, dTex=${memDeltaTex}`);
    }

    // Measure honest real-time requestAnimationFrame flight across 180 frames at Mac Retina 1728x1080@2x
    const rafStats = await browser.evalJs(`
      window.__flythroughLab.setPaused(false);
      await window.__flythroughLab.awaitPrewarm();
      window.__flythroughLab.resetFrameStats();
      await new Promise((resolve) => {
        let count = 0;
        const tick = () => {
          count++;
          if (count >= 180) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return window.__flythroughLab.getFrameStats();
    `, 60000);

    // Run continuous multi-km autopilot flight soak (>= 3.2 km flown) & collect motion/LOD continuity metrics
    const startDist = bootState.startTel.distanceFlownM;
    const frameTimesMs = [];
    const headingStepsDeg = [];
    const pitchStepsDeg = [];
    const aglStepsM = [];
    const worldYStepsM = [];
    let prevTel = bootState.startTel;
    let skyPresetFlips = 0;
    let minActiveTreesDuringFlight = Infinity;
    let zeroTreeFrames = 0;
    let endTel = bootState.startTel;
    const batches = 56; // 56 * 22 frames * 0.1s * ~28 m/s = ~3,450 m
    for (let b = 0; b < batches; b++) {
      const batchRes = await browser.evalJs(`
        const times = [];
        const samples = [];
        let tel = null;
        for (let i = 0; i < 22; i++) {
          const t0 = performance.now();
          tel = window.__flythroughLab.stepFrames(1, 0.1);
          times.push(performance.now() - t0);
          samples.push({
            h: tel.headingRad,
            p: tel.pitchRad,
            agl: tel.aglM,
            wy: tel.worldY,
            sky: tel.skyPreset,
            trees: tel.activeTrees,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
        return { times, samples, tel };
      `, 60000);
      frameTimesMs.push(...batchRes.times);
      for (const s of batchRes.samples) {
        let dH = s.h - prevTel.headingRad;
        while (dH > Math.PI) dH -= Math.PI * 2;
        while (dH < -Math.PI) dH += Math.PI * 2;
        headingStepsDeg.push(Math.abs((dH * 180) / Math.PI));
        pitchStepsDeg.push(Math.abs(((s.p - prevTel.pitchRad) * 180) / Math.PI));
        aglStepsM.push(Math.abs(s.agl - prevTel.aglM));
        worldYStepsM.push(Math.abs(s.wy - prevTel.worldY));
        if (s.sky !== prevTel.skyPreset) skyPresetFlips++;
        if (s.trees < minActiveTreesDuringFlight) minActiveTreesDuringFlight = s.trees;
        if (s.trees === 0) zeroTreeFrames++;
        prevTel = { headingRad: s.h, pitchRad: s.p, aglM: s.agl, worldY: s.wy, skyPreset: s.sky };
      }
      endTel = batchRes.tel;
      if (endTel.distanceFlownM - startDist >= 3300 && b >= 20) break;
    }

    const distanceFlownSoakM = endTel.distanceFlownM - startDist;
    if (distanceFlownSoakM < 3200) {
      throw new Error(`Soak flew only ${distanceFlownSoakM.toFixed(1)} m (< 3200 m required)`);
    }

    const endGpu = await browser.evalJs(`return window.__flythroughLab.getGpuCounts();`);
    const sortedMs = [...frameTimesMs].sort((a, b) => a - b);
    const sortedHeadingDeg = [...headingStepsDeg].sort((a, b) => a - b);
    const sortedPitchDeg = [...pitchStepsDeg].sort((a, b) => a - b);
    const sortedAglM = [...aglStepsM].sort((a, b) => a - b);
    const sortedWorldYM = [...worldYStepsM].sort((a, b) => a - b);
    const meanMs = frameTimesMs.reduce((s, x) => s + x, 0) / Math.max(1, frameTimesMs.length);
    const timingSummary = {
      frames: frameTimesMs.length,
      meanMs: Number(meanMs.toFixed(2)),
      p50Ms: Number(percentile(sortedMs, 0.5).toFixed(2)),
      p95Ms: Number(percentile(sortedMs, 0.95).toFixed(2)),
      maxMs: Number(sortedMs[sortedMs.length - 1].toFixed(2)),
      avgFps: Number((1000 / Math.max(0.01, meanMs)).toFixed(1)),
    };
    const motionSummary = {
      maxHeadingStepDeg: Number(sortedHeadingDeg[sortedHeadingDeg.length - 1]?.toFixed(3) ?? 0),
      p99HeadingStepDeg: Number(percentile(sortedHeadingDeg, 0.99).toFixed(3)),
      maxPitchStepDeg: Number(sortedPitchDeg[sortedPitchDeg.length - 1]?.toFixed(3) ?? 0),
      maxAglStepM: Number(sortedAglM[sortedAglM.length - 1]?.toFixed(3) ?? 0),
      maxWorldYStepM: Number(sortedWorldYM[sortedWorldYM.length - 1]?.toFixed(3) ?? 0),
      skyPresetFlips,
      minActiveTreesDuringFlight: Number.isFinite(minActiveTreesDuringFlight) ? minActiveTreesDuringFlight : 0,
      zeroTreeFrames,
    };

    // Hide HUD; optionally capture 4-frame 1/60s motion burst + 4-frame 120 m forward-flight strip + shimmer audit
    await browser.evalJs(`window.__flythroughLab.setHudVisible(false);`);
    const seqDir = process.env.SEQ_CAPTURE_DIR;
    const seqCaptures = [];
    const burstCaptures = [];
    const shimmerAudit = [];
    if (seqDir) {
      mkdirSync(seqDir, { recursive: true });
      await browser.evalJs(`
        window.__flythroughLab.setPaused(true);
        window.__flythroughLab.jumpToProvince("temperateBroadleafValley", 40);
        await window.__flythroughLab.awaitPrewarm();
        window.__flythroughLab.setPaused(false);
      `);
      const burstBase64 = [];
      for (let i = 0; i < 4; i++) {
        const tel = await browser.evalJs(`
          window.__flythroughLab.setPaused(true);
          if (${i} > 0) {
            window.__flythroughLab.setPaused(false);
            window.__flythroughLab.stepFrames(1, 1 / 60);
            window.__flythroughLab.setPaused(true);
          }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return window.__flythroughLab.getTelemetry();
        `);
        const outPath = join(seqDir, `burst-${i}.png`);
        const b64 = await browser.screenshotPng(outPath);
        burstBase64.push(b64);
        burstCaptures.push({
          frame: i,
          worldX: Number(tel.worldX.toFixed(2)),
          worldZ: Number(tel.worldZ.toFixed(2)),
          aglM: Number(tel.aglM.toFixed(2)),
          activeTrees: tel.activeTrees,
          file: outPath,
        });
      }
      // Compute upper-half horizon pixel-diff shimmer diagnostics between consecutive 1/60 s frames
      for (let i = 1; i < burstBase64.length; i++) {
        const diff = await browser.evalJs(`
          const loadImg = (b64) => new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = "data:image/png;base64," + b64;
          });
          const [imgA, imgB] = await Promise.all([loadImg(${JSON.stringify(burstBase64[i - 1])}), loadImg(${JSON.stringify(burstBase64[i])})]);
          const w = Math.min(480, imgA.width);
          const h = Math.round((imgA.height * w) / imgA.width);
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const ctx = c.getContext("2d");
          ctx.drawImage(imgA, 0, 0, w, h);
          const dA = ctx.getImageData(0, 0, w, Math.floor(h * 0.55)).data;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(imgB, 0, 0, w, h);
          const dB = ctx.getImageData(0, 0, w, Math.floor(h * 0.55)).data;
          const pxCount = dA.length / 4;
          let sumAbs = 0;
          let over18 = 0;
          for (let p = 0; p < dA.length; p += 4) {
            const m = (Math.abs(dA[p] - dB[p]) + Math.abs(dA[p + 1] - dB[p + 1]) + Math.abs(dA[p + 2] - dB[p + 2])) / 3;
            sumAbs += m;
            if (m > 18) over18++;
          }
          return { meanAbsDiff: Number((sumAbs / pxCount).toFixed(3)), pctPixelsOver18: Number(((over18 / pxCount) * 100).toFixed(3)) };
        `);
        shimmerAudit.push({ pair: `${i - 1}->${i}`, ...diff });
      }

      // 4-frame ~120 m forward-flight strip (~40 m between consecutive frames)
      await browser.evalJs(`
        window.__flythroughLab.setPaused(true);
        window.__flythroughLab.jumpToProvince("temperateBroadleafValley", 40);
        await window.__flythroughLab.awaitPrewarm();
      `);
      for (let i = 0; i < 4; i++) {
        const tel = await browser.evalJs(`
          if (${i} > 0) {
            window.__flythroughLab.setPaused(false);
            for (let k = 0; k < 14; k++) {
              window.__flythroughLab.stepFrames(1, 0.1);
            }
            window.__flythroughLab.setPaused(true);
          }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return window.__flythroughLab.getTelemetry();
        `);
        const outPath = join(seqDir, `strip-${i}.png`);
        await browser.screenshotPng(outPath);
        seqCaptures.push({
          frame: i,
          worldX: Number(tel.worldX.toFixed(1)),
          worldZ: Number(tel.worldZ.toFixed(1)),
          aglM: Number(tel.aglM.toFixed(1)),
          activeTrees: tel.activeTrees,
          file: outPath,
        });
      }
    }

    // Pause autopilot loop progression during deterministic low-altitude & ridge-saddle province captures
    await browser.evalJs(`window.__flythroughLab.setPaused(true);`);

    const captures = [];
    for (const provId of PROVINCE_TARGETS) {
      for (const [viewLabel, aglM] of [["low", 10], ["high", 40]]) {
        const tel = await browser.evalJs(`
          window.__flythroughLab.setPaused(true);
          window.__flythroughLab.jumpToProvince(${JSON.stringify(provId)}, ${aglM});
          await window.__flythroughLab.awaitPrewarm();
          window.__flythroughLab.setPaused(true);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
          window.__flythroughLab.stepFrames(2, 1 / 60);
          return window.__flythroughLab.getTelemetry();
        `, 90000);
        const outPath = join(CAPTURE_DIR, `${provId}-${viewLabel}.png`);
        await browser.screenshotPng(outPath);
        captures.push({
          provinceId: provId,
          view: viewLabel,
          aglM: Number(tel.aglM.toFixed(1)),
          skyPreset: tel.skyPreset,
          cloudFormation: tel.cloudFormation,
          atlasGpuTier: tel.atlasGpuTier,
          vsmTier: tel.vsmTier,
          vsmResidentPages: tel.vsmResidentPages,
          activeTrees: tel.activeTrees,
          file: `docs/endless-world-captures/${provId}-${viewLabel}.png`,
        });
      }
    }

    const finalGpu = await browser.evalJs(`return window.__flythroughLab.getGpuCounts();`);
    if (browser.pageErrors.length > 0) {
      throw new Error(`Page/console errors detected: ${browser.pageErrors.join(" | ")}`);
    }
    if (finalGpu.gpuErrors.length > 0) {
      throw new Error(`WebGPU device errors detected: ${finalGpu.gpuErrors.join(" | ")}`);
    }

    const report = {
      browser: browser.browserVersion.product,
      cycleCheck: bootState.cycleResult,
      soak: {
        distanceFlownM: Number(distanceFlownSoakM.toFixed(1)),
        originRecenterCount: endTel.originRecenterCount,
        rafStats,
        timing: timingSummary,
        motion: motionSummary,
        startGpu: bootState.startGpu,
        endGpu,
        finalGpu,
      },
      burstCaptures,
      shimmerAudit,
      seqCaptures,
      captures,
      pageErrors: browser.pageErrors,
      gpuErrors: finalGpu.gpuErrors,
    };

    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } catch (err) {
    if (browser.pageErrors.length > 0) {
      console.error("Collected pageErrors before failure:", browser.pageErrors);
    }
    throw err;
  } finally {
    await browser.close();
    await server.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
