#!/usr/bin/env node
// Repeatable local WebGPU visual, performance, and memory acceptance runner.
// Uses a visible Google Chrome window over Chrome DevTools Protocol (zero extra dependencies)
// to test:
//   1. All 4 standalone packed demos (one-tree, grass-patch, rock-on-slope, ferns-on-a-bank)
//   2. All 6 biome recipes (near `floor` + distant `vista`: counts, GPU frame time, visible rAF fps, PNG capture)
//   3. Repeated load/dispose ?cycle=N memory checks across all 5 packages (trees, grass, rocks, flora, biome)
//
// Usage:
//   pnpm acceptance                                 # compare against docs/acceptance/baseline.json
//   pnpm acceptance:record                          # record PNGs, counts, timings, and calibrated tolerances
//   node tooling/acceptance.mjs --only biomes       # filter by category (demos|biomes|cycles) or item id

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, tmpdir, totalmem } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INVOKED_FROM = process.env.INIT_CWD ?? process.cwd();

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null;
};

const RECORD = args.includes("--record");
const STRICT_TIMING = args.includes("--strict-timing");
const rawBaselineArg = flagValue(RECORD ? "--record" : "--check") ?? flagValue("--check");
const BASELINE_PATH = rawBaselineArg ? resolve(INVOKED_FROM, rawBaselineArg) : resolve(ROOT, "docs/acceptance/baseline.json");
const BASELINE_DIR = dirname(BASELINE_PATH);
const rawOutArg = flagValue("--out");
const OUT_DIR = rawOutArg ? resolve(INVOKED_FROM, rawOutArg) : resolve(ROOT, "acceptance-out");
const ONLY = (flagValue("--only") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const wants = (category, ...keys) => ONLY.length === 0 || ONLY.includes(category) || keys.some((k) => ONLY.includes(k));

const DEMOS = [
  { key: "trees", pkg: "webgpu-trees", dir: "packages/trees", example: "examples/one-tree", id: "one-tree" },
  { key: "grass", pkg: "webgpu-grass", dir: "packages/grass", example: "examples/grass-patch", id: "grass-patch" },
  { key: "rocks", pkg: "webgpu-rocks", dir: "packages/rocks", example: "examples/rock-on-slope", id: "rock-on-slope" },
  { key: "flora", pkg: "webgpu-flora", dir: "packages/flora", example: "examples/ferns-on-a-bank", id: "ferns-on-a-bank" },
];

const BIOMES = [
  "woodlandMeadow",
  "danishCoastalHeath",
  "montaneValley",
  "mediterraneanKarst",
  "borealTaiga",
  "palmLagoon",
];
const BIOME_VIEWS = ["floor", "vista"];

const CYCLES = [
  { key: "rocks", pkg: "webgpu-rocks", query: "?cycle=6", cycles: 6 },
  { key: "flora", pkg: "webgpu-flora", query: "?cycle=6", cycles: 6 },
  { key: "trees", pkg: "webgpu-trees", query: "?cycle=6", cycles: 6 },
  { key: "grass", pkg: "webgpu-grass", query: "?cycle=6", cycles: 6 },
  { key: "biome", pkg: "webgpu-biome", dir: "packages/biome", example: "examples/woodland-by-recipe", query: "?side=120&edit=0&cycle=4", cycles: 4, uses: ["grass", "trees", "rocks", "flora"] },
];

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".ktx2": "application/octet-stream",
};

const runSync = (cmd, argv, cwd = ROOT, env = {}) => {
  process.stdout.write(`$ ${cmd} ${argv.join(" ")}\n`);
  return execFileSync(cmd, argv, { cwd, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ...env }, encoding: "utf8" });
};

function findChrome() {
  for (const p of CHROME_CANDIDATES) if (existsSync(p)) return p;
  throw new Error(`No Chrome/Chromium binary found (tried: ${CHROME_CANDIDATES.join(", ")}). Set CHROME_PATH.`);
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function packAndBuildConsumers(tmpDir, selectedKeys) {
  const packsDir = join(tmpDir, "packs");
  mkdirSync(packsDir, { recursive: true });
  const allTargets = [...DEMOS, CYCLES.find((c) => c.key === "biome")];
  const needPacks = new Set();
  for (const key of selectedKeys) {
    const t = allTargets.find((x) => x.key === key);
    if (!t) continue;
    needPacks.add(t.key);
    for (const dep of t.uses ?? []) needPacks.add(dep);
  }
  const tarballs = {};
  for (const key of needPacks) {
    const t = allTargets.find((x) => x.key === key);
    const before = new Set(readdirSync(packsDir));
    runSync("pnpm", ["pack", "--pack-destination", packsDir], join(ROOT, t.dir));
    const tgz = readdirSync(packsDir).find((f) => f.endsWith(".tgz") && !before.has(f));
    if (!tgz) throw new Error(`Failed to pack ${t.pkg}`);
    tarballs[t.pkg] = tgz;
  }

  const dists = {};
  for (const key of selectedKeys) {
    const t = allTargets.find((x) => x.key === key);
    const appDir = join(tmpDir, "apps", key, "app");
    mkdirSync(dirname(appDir), { recursive: true });
    cpSync(join(ROOT, t.example), appDir, {
      recursive: true,
      filter: (src) => !/\/(node_modules|dist)(\/|$)/.test(src),
    });
    const manifestPath = join(appDir, "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.dependencies[t.pkg] = `file:${join(packsDir, tarballs[t.pkg])}`;
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    let wsYaml = "minimumReleaseAge: 0\n";
    if (t.uses?.length) {
      wsYaml += `overrides:\n${t.uses
        .map((k) => allTargets.find((x) => x.key === k))
        .map((u) => `  ${u.pkg}: file:${join(packsDir, tarballs[u.pkg])}`)
        .join("\n")}\n`;
    }
    writeFileSync(join(appDir, "pnpm-workspace.yaml"), wsYaml);
    runSync("pnpm", ["install", "--config.confirmModulesPurge=false"], appDir);
    runSync("pnpm", ["run", "build"], appDir, { BASE: `/consumer/${key}/` });
    dists[key] = join(appDir, "dist");
  }
  return dists;
}

function startStaticServer(biomeDist, consumerDists, baselineDir) {
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent((req.url ?? "/").split("?")[0]);
    if (pathname === "/favicon.ico") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (pathname === "/__probe") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end("<!doctype html><meta charset=\"utf-8\"><title>probe</title>");
      return;
    }
    let root = biomeDist;
    let rel = pathname.replace(/^\/+/, "");
    if (pathname.startsWith("/__baseline/")) {
      root = baselineDir;
      rel = pathname.slice("/__baseline/".length);
    } else if (pathname.startsWith("/consumer/")) {
      const rest = pathname.slice("/consumer/".length);
      const slash = rest.indexOf("/");
      const key = slash >= 0 ? rest.slice(0, slash) : rest;
      const dist = consumerDists[key];
      if (!dist) {
        res.statusCode = 404;
        res.end("unknown consumer");
        return;
      }
      root = dist;
      rel = slash >= 0 ? rest.slice(slash + 1) : "";
    }
    if (!rel || rel.endsWith("/")) rel += "index.html";
    let filePath = resolve(root, rel);
    if (!filePath.startsWith(root)) {
      res.statusCode = 403;
      res.end("forbidden");
      return;
    }
    if (!existsSync(filePath) && !extname(filePath)) filePath = join(filePath, "index.html");
    if (!existsSync(filePath)) {
      res.statusCode = 404;
      res.end(`not found: ${pathname}`);
      return;
    }
    res.setHeader("content-type", MIME[extname(filePath).toLowerCase()] ?? "application/octet-stream");
    res.setHeader("cache-control", "no-store");
    res.end(readFileSync(filePath));
  });
  return new Promise((resolveReady) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveReady({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChromeCdp(chromePath, profileDir) {
  mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    chromePath,
    [
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1280,1040",
      "--enable-unsafe-webgpu",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--new-window",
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
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send("Page.bringToFront", {}, sessionId);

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
    if (p.entry?.level === "error") pageErrors.push(`log.error: ${p.entry.text}`);
  });

  const evalJs = async (body, timeoutMs = 45000) => {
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
    await send("Page.bringToFront", {}, sessionId);
  };

  const browserVersion = await send("Browser.getVersion");

  return {
    browserVersion,
    pageErrors,
    evalJs,
    navigate,
    async close() {
      try {
        await send("Browser.close");
      } catch {
        // Ignore if already exiting.
      }
      ws.close();
      proc.kill("SIGTERM");
    },
  };
}

function measureRafScript(frameCount = 60) {
  return `
    return await new Promise((resolve) => {
      const times = [];
      let prev = 0;
      const step = (now) => {
        if (prev > 0) times.push(now - prev);
        prev = now;
        if (times.length >= ${frameCount}) {
          const sorted = [...times].sort((a, b) => a - b);
          const sum = times.reduce((a, b) => a + b, 0);
          const mean = sum / times.length;
          const median = sorted[Math.floor(sorted.length / 2)];
          const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
          resolve({
            visibilityState: document.visibilityState,
            rafFps: Number((1000 / Math.max(0.01, mean)).toFixed(1)),
            rafMedianMs: Number(median.toFixed(2)),
            rafP95Ms: Number(p95.toFixed(2)),
          });
          return;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  `;
}

async function diffPngInBrowser(evalJs, actualBase64, baselineUrl, makeDiffImage = false) {
  return evalJs(`
    const loadImg = (src) => new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => fail(new Error("failed to load " + src.slice(0, 64)));
      img.src = src;
    });
    const [a, b] = await Promise.all([
      loadImg("data:image/png;base64,${actualBase64}"),
      loadImg("${baselineUrl}?t=" + Date.now()),
    ]);
    const w = a.width, h = a.height;
    if (w !== b.width || h !== b.height) {
      return { sizeMismatch: true, actual: [w, h], expected: [b.width, b.height] };
    }
    const read = (img) => {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const da = read(a), db = read(b);
    let absSum = 0;
    let maxChannelDiff = 0;
    let over8 = 0;
    const pixels = w * h;
    const diffOut = ${makeDiffImage ? "new Uint8ClampedArray(pixels * 4)" : "null"};
    for (let i = 0; i < pixels * 4; i += 4) {
      const dr = Math.abs(da[i] - db[i]);
      const dg = Math.abs(da[i + 1] - db[i + 1]);
      const db_ = Math.abs(da[i + 2] - db[i + 2]);
      absSum += dr + dg + db_;
      const m = Math.max(dr, dg, db_);
      if (m > maxChannelDiff) maxChannelDiff = m;
      if (m > 8) over8++;
      if (diffOut) {
        diffOut[i] = Math.min(255, dr * 4);
        diffOut[i + 1] = Math.min(255, dg * 4);
        diffOut[i + 2] = Math.min(255, db_ * 4);
        diffOut[i + 3] = 255;
      }
    }
    let diffBase64 = null;
    if (diffOut) {
      const dc = document.createElement("canvas");
      dc.width = w; dc.height = h;
      dc.getContext("2d").putImageData(new ImageData(diffOut, w, h), 0, 0);
      diffBase64 = dc.toDataURL("image/png").split(",")[1];
    }
    return {
      sizeMismatch: false,
      width: w,
      height: h,
      meanAbsDiff: Number((absSum / (pixels * 3)).toFixed(3)),
      maxChannelDiff,
      offByMoreThan8Pct: Number(((over8 / pixels) * 100).toFixed(3)),
      diffBase64,
    };
  `);
}

async function diffTwoBase64InBrowser(evalJs, base64A, base64B) {
  return evalJs(`
    const loadImg = (src) => new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => fail(new Error("failed to load data URL"));
      img.src = src;
    });
    const [a, b] = await Promise.all([
      loadImg("data:image/png;base64,${base64A}"),
      loadImg("data:image/png;base64,${base64B}"),
    ]);
    const w = a.width, h = a.height;
    const read = (img) => {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const da = read(a), db = read(b);
    let absSum = 0, maxChannelDiff = 0, over8 = 0;
    const pixels = w * h;
    for (let i = 0; i < pixels * 4; i += 4) {
      const dr = Math.abs(da[i] - db[i]);
      const dg = Math.abs(da[i + 1] - db[i + 1]);
      const db_ = Math.abs(da[i + 2] - db[i + 2]);
      absSum += dr + dg + db_;
      const m = Math.max(dr, dg, db_);
      if (m > maxChannelDiff) maxChannelDiff = m;
      if (m > 8) over8++;
    }
    return {
      meanAbsDiff: Number((absSum / (pixels * 3)).toFixed(3)),
      maxChannelDiff,
      offByMoreThan8Pct: Number(((over8 / pixels) * 100).toFixed(3)),
    };
  `);
}

async function runDemo(cdp, baseUrl, demo) {
  await cdp.navigate(`${baseUrl}/consumer/${demo.key}/?t=0`);
  const cap = await cdp.evalJs(`
    while (!globalThis.__demo) await new Promise((r) => setTimeout(r, 25));
    await globalThis.__demo.ready;
    return await new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        if (++n >= 25) {
          const src = globalThis.__demo.canvas;
          const out = document.createElement("canvas");
          out.width = 640;
          out.height = 480;
          out.getContext("2d").drawImage(src, 0, 0, 640, 480);
          resolve({
            width: 640,
            height: 480,
            data: out.toDataURL("image/png").split(",")[1],
            gpuErrors: [...globalThis.__demo.gpuErrors],
          });
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  `, 45000);
  const raf = await cdp.evalJs(measureRafScript(60), 30000);
  return {
    file: `demo-${demo.key}.png`,
    width: cap.width,
    height: cap.height,
    data: cap.data,
    gpuErrors: cap.gpuErrors,
    consoleErrors: [...cdp.pageErrors],
    ...raf,
  };
}

async function runBiomeRecipe(cdp, baseUrl, recipeId, viewKeys) {
  await cdp.navigate(`${baseUrl}/lab/index.html?biome=${recipeId}&paused=1`);
  const stats = await cdp.evalJs(`
    while (!globalThis.__biomeLab?.biome) await new Promise((r) => setTimeout(r, 50));
    await globalThis.__biomeLab.biome.ready;
    return globalThis.__biomeLab.biome.stats;
  `, 60000);

  const captures = {};
  for (const viewKey of viewKeys) {
    const shot = await cdp.evalJs(`return await globalThis.__biomeLab.settleAndCapture(${JSON.stringify(viewKey)}, 0, 640);`, 60000);
    if (!shot?.ok) throw new Error(`settleAndCapture(${recipeId}, ${viewKey}) failed: ${shot?.error}`);
    captures[viewKey] = shot;
  }

  const views = {};
  for (const viewKey of viewKeys) {
    const shot = captures[viewKey];
    await cdp.evalJs(`globalThis.__biomeLab.applyViewPose(${JSON.stringify(viewKey)});`, 10000);
    const timing = await cdp.evalJs(`return await globalThis.__biomeLab.measureGpuFrames(15, 1000);`, 45000);
    await cdp.evalJs(`globalThis.__biomeLab.setPaused(false);`, 5000);
    const raf = await cdp.evalJs(measureRafScript(60), 30000);
    await cdp.evalJs(`globalThis.__biomeLab.setPaused(true);`, 5000);
    const gpuErrors = await cdp.evalJs(`return [...(globalThis.__gpuErrors ?? [])];`, 5000);
    views[viewKey] = {
      file: `${recipeId}-${viewKey}.png`,
      width: shot.width,
      height: shot.height,
      data: shot.data,
      gpuMeanMs: timing.gpuMeanMs,
      gpuMedianMs: timing.gpuMedianMs,
      ...raf,
      gpuErrors,
      consoleErrors: [...cdp.pageErrors],
    };
  }
  return {
    counts: { rocks: stats.rockCount, trees: stats.treeCount, flora: stats.floraCount },
    views,
  };
}

async function runCycleCheck(cdp, baseUrl, entry) {
  await cdp.navigate(`${baseUrl}/consumer/${entry.key}/${entry.query}`);
  const res = await cdp.evalJs(`
    const deadline = performance.now() + 90000;
    while (!globalThis.__cycleReport && performance.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return {
      report: globalThis.__cycleReport ?? null,
      gpuErrors: [...(globalThis.__demo?.gpuErrors ?? [])],
    };
  `, 95000);
  if (!res.report || res.report.length < entry.cycles + 1) {
    throw new Error(`Cycle check for ${entry.key} did not complete (got ${res.report?.length ?? 0} of ${entry.cycles + 1})`);
  }
  return {
    cycles: entry.cycles,
    warmup: res.report[1],
    final: res.report[res.report.length - 1],
    report: res.report,
    gpuErrors: res.gpuErrors,
    consoleErrors: [...cdp.pageErrors],
  };
}

async function main() {
  const selectedDemos = DEMOS.filter((d) => wants("demos", d.key, d.id));
  const selectedBiomes = BIOMES.filter((b) => wants("biomes", b));
  const selectedCycles = CYCLES.filter((c) => wants("cycles", `cycle:${c.key}`, c.key));
  if (selectedDemos.length === 0 && selectedBiomes.length === 0 && selectedCycles.length === 0) {
    throw new Error(`No acceptance targets matched --only ${ONLY.join(",")}`);
  }

  let existingBaseline = null;
  if (!RECORD) {
    if (!existsSync(BASELINE_PATH)) throw new Error(`Missing baseline file: ${BASELINE_PATH}. Run \`pnpm acceptance:record\` first.`);
    existingBaseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  }

  const tmpDir = mkdtempSync(join(tmpdir(), "webgpu-acceptance-"));
  let serverObj = null;
  let cdp = null;

  try {
    if (selectedBiomes.length > 0) runSync("pnpm", ["--filter", "webgpu-biome", "build"]);

    const consumerKeys = [...new Set([...selectedDemos.map((d) => d.key), ...selectedCycles.map((c) => c.key)])];
    const consumerDists = consumerKeys.length > 0 ? packAndBuildConsumers(tmpDir, consumerKeys) : {};

    serverObj = await startStaticServer(join(ROOT, "packages/biome/dist"), consumerDists, BASELINE_DIR);
    cdp = await launchChromeCdp(findChrome(), join(tmpDir, "chrome-profile"));

    await cdp.navigate(`${serverObj.baseUrl}/__probe`);
    const deviceInfo = await cdp.evalJs(`
      if (!navigator.gpu) throw new Error("navigator.gpu is unavailable in Chrome on " + location.origin);
      const adapter = await navigator.gpu.requestAdapter();
      return {
        visibilityState: document.visibilityState,
        adapter: adapter?.info ? {
          vendor: adapter.info.vendor ?? "",
          architecture: adapter.info.architecture ?? "",
          device: adapter.info.device ?? "",
          description: adapter.info.description ?? "",
        } : null,
      };
    `);

    let osVersion = process.platform;
    try {
      osVersion = `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim()}`;
    } catch {
      // Non-macOS fallback.
    }
    const machine = {
      cpu: cpus()[0]?.model ?? process.arch,
      memoryGb: Math.round(totalmem() / 1024 ** 3),
      os: osVersion,
      node: process.version,
      browser: cdp.browserVersion.product,
      adapter: deviceInfo.adapter,
      viewport: "1280x960",
      visibilityState: deviceInfo.visibilityState,
    };

    const failures = [];
    const warnings = [];
    const results = { demos: {}, biomes: {}, cycles: {} };

    // 1. Standalone demos
    for (const demo of selectedDemos) {
      process.stdout.write(`\n[demo] ${demo.id} (${demo.pkg})...\n`);
      const out = await runDemo(cdp, serverObj.baseUrl, demo);
      if (out.gpuErrors.length > 0 || out.consoleErrors.length > 0) {
        failures.push(`demo ${demo.key}: errors (${[...out.gpuErrors, ...out.consoleErrors].join("; ")})`);
      }
      if (RECORD) {
        mkdirSync(BASELINE_DIR, { recursive: true });
        const buf = Buffer.from(out.data, "base64");
        writeFileSync(join(BASELINE_DIR, out.file), buf);
        results.demos[demo.key] = {
          file: out.file,
          width: out.width,
          height: out.height,
          sha256: sha256(buf),
          rafFps: out.rafFps,
          rafMedianMs: out.rafMedianMs,
          rafP95Ms: out.rafP95Ms,
          rawBase64: out.data,
        };
      } else {
        const exp = existingBaseline.demos[demo.key];
        const diff = await diffPngInBrowser(cdp.evalJs, out.data, `${serverObj.baseUrl}/__baseline/${exp.file}`, true);
        const tol = existingBaseline.tolerance;
        const ok = !diff.sizeMismatch && diff.meanAbsDiff <= tol.maxMeanAbsDiff && diff.offByMoreThan8Pct <= tol.maxOffByMoreThan8Pct;
        if (!ok) {
          mkdirSync(OUT_DIR, { recursive: true });
          writeFileSync(join(OUT_DIR, `${demo.key}.actual.png`), Buffer.from(out.data, "base64"));
          if (diff.diffBase64) writeFileSync(join(OUT_DIR, `${demo.key}.diff.png`), Buffer.from(diff.diffBase64, "base64"));
          failures.push(`demo ${demo.key}: pixel diff mean=${diff.meanAbsDiff}, >8=${diff.offByMoreThan8Pct}%`);
        }
        results.demos[demo.key] = {
          rafFps: out.rafFps,
          rafMedianMs: out.rafMedianMs,
          meanAbsDiff: diff.meanAbsDiff,
          offByMoreThan8Pct: diff.offByMoreThan8Pct,
          ok,
        };
        process.stdout.write(`  ${ok ? "ok  " : "FAIL"} ${demo.id}: ${out.rafFps} fps, diff mean=${diff.meanAbsDiff} (>8: ${diff.offByMoreThan8Pct}%)\n`);
      }
    }

    // 2. Six biome recipes (near `floor` + distant `vista`)
    for (const recipeId of selectedBiomes) {
      process.stdout.write(`\n[biome] ${recipeId}...\n`);
      const out = await runBiomeRecipe(cdp, serverObj.baseUrl, recipeId, BIOME_VIEWS);
      if (RECORD) {
        mkdirSync(BASELINE_DIR, { recursive: true });
        const recordedViews = {};
        for (const vk of BIOME_VIEWS) {
          const v = out.views[vk];
          if (v.gpuErrors.length > 0 || v.consoleErrors.length > 0) {
            failures.push(`biome ${recipeId}/${vk}: errors (${[...v.gpuErrors, ...v.consoleErrors].join("; ")})`);
          }
          const buf = Buffer.from(v.data, "base64");
          writeFileSync(join(BASELINE_DIR, v.file), buf);
          recordedViews[vk] = {
            file: v.file,
            width: v.width,
            height: v.height,
            sha256: sha256(buf),
            gpuMeanMs: v.gpuMeanMs,
            gpuMedianMs: v.gpuMedianMs,
            rafFps: v.rafFps,
            rafMedianMs: v.rafMedianMs,
            rafP95Ms: v.rafP95Ms,
            rawBase64: v.data,
          };
          process.stdout.write(`  recorded ${vk}: gpu=${v.gpuMeanMs} ms, raf=${v.rafFps} fps\n`);
        }
        results.biomes[recipeId] = { counts: out.counts, views: recordedViews };
      } else {
        const expRecipe = existingBaseline.biomes[recipeId];
        for (const field of ["rocks", "trees", "flora"]) {
          if (out.counts[field] !== expRecipe.counts[field]) {
            failures.push(`biome ${recipeId}: ${field} count ${out.counts[field]} != baseline ${expRecipe.counts[field]}`);
          }
        }
        const checkedViews = {};
        for (const vk of BIOME_VIEWS) {
          const v = out.views[vk];
          const expV = expRecipe.views[vk];
          if (v.gpuErrors.length > 0 || v.consoleErrors.length > 0) {
            failures.push(`biome ${recipeId}/${vk}: errors (${[...v.gpuErrors, ...v.consoleErrors].join("; ")})`);
          }
          const diff = await diffPngInBrowser(cdp.evalJs, v.data, `${serverObj.baseUrl}/__baseline/${expV.file}`, true);
          const tol = existingBaseline.tolerance;
          const ok = !diff.sizeMismatch && diff.meanAbsDiff <= tol.maxMeanAbsDiff && diff.offByMoreThan8Pct <= tol.maxOffByMoreThan8Pct;
          if (!ok) {
            mkdirSync(OUT_DIR, { recursive: true });
            writeFileSync(join(OUT_DIR, `${recipeId}-${vk}.actual.png`), Buffer.from(v.data, "base64"));
            if (diff.diffBase64) writeFileSync(join(OUT_DIR, `${recipeId}-${vk}.diff.png`), Buffer.from(diff.diffBase64, "base64"));
            failures.push(`biome ${recipeId}/${vk}: pixel diff mean=${diff.meanAbsDiff}, >8=${diff.offByMoreThan8Pct}%`);
          }
          const timingWarn = v.gpuMeanMs > Math.max(expV.gpuMeanMs * 1.5, expV.gpuMeanMs + 5);
          if (timingWarn) {
            const msg = `biome ${recipeId}/${vk}: gpuMeanMs ${v.gpuMeanMs} > 1.5x baseline ${expV.gpuMeanMs}`;
            if (STRICT_TIMING) failures.push(msg);
            else warnings.push(msg);
          }
          checkedViews[vk] = {
            gpuMeanMs: v.gpuMeanMs,
            rafFps: v.rafFps,
            meanAbsDiff: diff.meanAbsDiff,
            offByMoreThan8Pct: diff.offByMoreThan8Pct,
            ok,
          };
          process.stdout.write(`  ${ok ? "ok  " : "FAIL"} ${vk}: gpu=${v.gpuMeanMs} ms, raf=${v.rafFps} fps, diff mean=${diff.meanAbsDiff} (>8: ${diff.offByMoreThan8Pct}%)\n`);
        }
        results.biomes[recipeId] = { counts: out.counts, views: checkedViews };
      }
    }

    // 3. Repeated load/dispose ?cycle=N checks
    for (const c of selectedCycles) {
      process.stdout.write(`\n[cycle] ${c.key} (${c.query})...\n`);
      const out = await runCycleCheck(cdp, serverObj.baseUrl, c);
      if (out.gpuErrors.length > 0 || out.consoleErrors.length > 0) {
        failures.push(`cycle ${c.key}: errors (${[...out.gpuErrors, ...out.consoleErrors].join("; ")})`);
      }
      const leaked = out.final.geometries > out.warmup.geometries || out.final.textures > out.warmup.textures;
      if (leaked) {
        failures.push(
          `cycle ${c.key}: leaked GPU resources (warmup ${out.warmup.geometries} geo / ${out.warmup.textures} tex -> final ${out.final.geometries} geo / ${out.final.textures} tex)`,
        );
      }
      results.cycles[c.key] = {
        cycles: out.cycles,
        warmup: out.warmup,
        final: out.final,
        leaked,
      };
      process.stdout.write(
        `  ${leaked ? "FAIL" : "ok  "} ${c.key}: warmup (${out.warmup.geometries} geo, ${out.warmup.textures} tex) -> final (${out.final.geometries} geo, ${out.final.textures} tex)\n`,
      );
    }

    // Calibrate run-to-run noise during --record before saving baseline.json.
    if (RECORD) {
      if (failures.length > 0) {
        throw new Error(`Cannot record baseline with failures:\n- ${failures.join("\n- ")}`);
      }
      const noiseSamples = {};
      if (results.demos.grass) {
        const again = await runDemo(cdp, serverObj.baseUrl, DEMOS.find((d) => d.key === "grass"));
        noiseSamples["demo-grass"] = await diffTwoBase64InBrowser(cdp.evalJs, results.demos.grass.rawBase64, again.data);
      }
      if (results.biomes.woodlandMeadow) {
        const againW = await runBiomeRecipe(cdp, serverObj.baseUrl, "woodlandMeadow", ["floor"]);
        noiseSamples["woodlandMeadow-floor"] = await diffTwoBase64InBrowser(
          cdp.evalJs,
          results.biomes.woodlandMeadow.views.floor.rawBase64,
          againW.views.floor.data,
        );
      }
      if (results.biomes.palmLagoon) {
        const againP = await runBiomeRecipe(cdp, serverObj.baseUrl, "palmLagoon", ["vista"]);
        noiseSamples["palmLagoon-vista"] = await diffTwoBase64InBrowser(
          cdp.evalJs,
          results.biomes.palmLagoon.views.vista.rawBase64,
          againP.views.vista.data,
        );
      }
      const vals = Object.values(noiseSamples);
      const maxMean = vals.reduce((m, v) => Math.max(m, v.meanAbsDiff), 0);
      const maxPct = vals.reduce((m, v) => Math.max(m, v.offByMoreThan8Pct), 0);
      if (maxMean > 2.0 || maxPct > 2.5) {
        throw new Error(`Repeat-run capture noise too high: ${JSON.stringify(noiseSamples)}`);
      }

      for (const d of Object.values(results.demos)) delete d.rawBase64;
      for (const b of Object.values(results.biomes)) for (const v of Object.values(b.views)) delete v.rawBase64;

      const baseline = {
        recordedAt: new Date().toISOString().slice(0, 10),
        machine,
        tolerance: {
          maxMeanAbsDiff: Math.min(8.0, Math.max(1.5, Number((maxMean * 4 + 0.5).toFixed(2)))),
          maxOffByMoreThan8Pct: Math.min(10.0, Math.max(1.0, Number((maxPct * 4 + 0.25).toFixed(2)))),
          repeatNoiseMeasured: noiseSamples,
        },
        demos: results.demos,
        biomes: results.biomes,
        cycles: results.cycles,
      };
      mkdirSync(BASELINE_DIR, { recursive: true });
      writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + "\n");
      process.stdout.write(`\nRecorded baseline to ${relative(ROOT, BASELINE_PATH)}\n`);
    } else {
      if (warnings.length > 0) {
        process.stdout.write(`\nWarnings:\n- ${warnings.join("\n- ")}\n`);
      }
      if (failures.length > 0) {
        process.stderr.write(`\nFAILED:\n- ${failures.join("\n- ")}\n`);
        process.exitCode = 1;
      } else {
        process.stdout.write(`\nAll acceptance checks passed (${selectedDemos.length} demos, ${selectedBiomes.length} biomes, ${selectedCycles.length} cycle checks).\n`);
      }
    }
  } finally {
    if (cdp) await cdp.close();
    if (serverObj) serverObj.server.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  process.stderr.write(`\nacceptance: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
