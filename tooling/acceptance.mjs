#!/usr/bin/env node
// Repeatable local WebGPU visual, performance, and memory acceptance runner.
// Uses headless Google Chrome (`--headless=new` by default; pass `--headed` for a visible window)
// over Chrome DevTools Protocol against the live workspace Vite dev server (or packed tarballs with `--packed`)
// to test:
//   1. All 4 standalone demos (one-tree, grass-patch, rock-on-slope, ferns-on-a-bank)
//   2. All 6 biome recipes (near `floor` + distant `vista`: counts, GPU frame time, visible rAF fps, PNG capture)
//   3. Repeated load/dispose ?cycle=N memory checks across all 5 packages (trees, grass, rocks, flora, biome)
//
// Usage:
//   pnpm smoke                                      # fast (~5s) headless GPU/console/leak check on changed targets
//   pnpm smoke:trees                                # fast headless smoke check for webgpu-trees
//   pnpm acceptance                                 # compare everything against docs/acceptance/baseline.json (headless Vite)
//   pnpm acceptance:grass                           # only webgpu-grass (grass-patch demo + grass cycle check)
//   pnpm acceptance grass                           # positional targets work too (grass, trees, rocks, flora, biome)
//   pnpm acceptance:changed                         # auto-detect touched packages/examples from git diff
//   pnpm acceptance:record                          # record full baseline + PNGs + tolerances
//   pnpm acceptance:record grass woodlandMeadow/floor # re-record only selected targets and merge into baseline.json
//   node tooling/acceptance.mjs --only biomes       # filter by category (demos|biomes|cycles), pkg, recipe, or view

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { cpus, tmpdir, totalmem } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INVOKED_FROM = process.env.INIT_CWD ?? process.cwd();

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(`Usage: node tooling/acceptance.mjs [options] [targets...]

Options:
  --check [file.json]     Compare against baseline (default mode)
  --record [file.json]    Record PNGs/timings and merge into baseline JSON
  --smoke                 Fast headless GPU/console error + ?cycle leak check (skips PNG diffs & timings)
  --headed                Open a visible Chrome window (default is --headless=new)
  --packed                Pack tarballs & build isolated /tmp consumer apps instead of workspace Vite
  --baseline <path>       Explicit baseline JSON path (default: docs/acceptance/baseline.json)
  --out <dir>             Diff output directory (default: acceptance-out)
  --only <t1,t2,...>      Filter targets (may be repeated or passed positionally)
  --changed               Auto-select targets from uncommitted / unpushed git changes
  --strict-timing         Fail on >1.5x GPU frame time regressions

Targets:
  all, demos, biomes, cycles
  stage, grass, trees, rocks, flora, biome, clusters (or webgpu-*)
  demo:<pkg>, cycle:<pkg>, <demo-id> (one-tree, grass-patch, rock-on-slope, ferns-on-a-bank)
  <recipe>, <recipe>/floor, <recipe>/vista
`);
  process.exit(0);
}

let RECORD = false;
let SMOKE = false;
let HEADED = false;
let PACKED = false;
let STRICT_TIMING = false;
let CHANGED = false;
let rawBaselineArg = null;
let rawOutArg = null;
const onlyTokens = [];

const splitTokens = (s) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--record") {
    RECORD = true;
    const next = args[i + 1];
    if (next && !next.startsWith("-") && next.endsWith(".json")) {
      rawBaselineArg = next;
      i++;
    }
  } else if (a.startsWith("--record=")) {
    RECORD = true;
    rawBaselineArg = a.slice("--record=".length);
  } else if (a === "--check") {
    const next = args[i + 1];
    if (next && !next.startsWith("-") && next.endsWith(".json")) {
      rawBaselineArg = next;
      i++;
    }
  } else if (a.startsWith("--check=")) {
    rawBaselineArg = a.slice("--check=".length);
  } else if (a === "--baseline") {
    const next = args[i + 1];
    if (!next || next.startsWith("-")) throw new Error("--baseline requires a file path");
    rawBaselineArg = next;
    i++;
  } else if (a.startsWith("--baseline=")) {
    rawBaselineArg = a.slice("--baseline=".length);
  } else if (a === "--out") {
    const next = args[i + 1];
    if (!next || next.startsWith("-")) throw new Error("--out requires a directory path");
    rawOutArg = next;
    i++;
  } else if (a.startsWith("--out=")) {
    rawOutArg = a.slice("--out=".length);
  } else if (a === "--only") {
    const next = args[i + 1];
    if (!next || next.startsWith("-")) throw new Error("--only requires one or more targets");
    onlyTokens.push(...splitTokens(next));
    i++;
  } else if (a.startsWith("--only=")) {
    const val = a.slice("--only=".length);
    if (!val) throw new Error("--only= requires one or more targets");
    onlyTokens.push(...splitTokens(val));
  } else if (a === "--smoke") {
    SMOKE = true;
  } else if (a === "--headed") {
    HEADED = true;
  } else if (a === "--packed") {
    PACKED = true;
  } else if (a === "--strict-timing") {
    STRICT_TIMING = true;
  } else if (a === "--changed") {
    CHANGED = true;
  } else if (a.startsWith("-")) {
    throw new Error(`Unknown flag: ${a}. Run with --help for usage.`);
  } else {
    onlyTokens.push(...splitTokens(a));
  }
}

if (SMOKE && RECORD) {
  throw new Error("--smoke and --record cannot be combined.");
}

const BASELINE_PATH = rawBaselineArg ? resolve(INVOKED_FROM, rawBaselineArg) : resolve(ROOT, "docs/acceptance/baseline.json");
const BASELINE_DIR = dirname(BASELINE_PATH);
const OUT_DIR = rawOutArg ? resolve(INVOKED_FROM, rawOutArg) : resolve(ROOT, "acceptance-out");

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
  { key: "biome", pkg: "webgpu-biome", dir: "packages/biome", example: "examples/woodland-by-recipe", query: "?side=120&edit=0&cycle=4", cycles: 4, uses: ["stage", "grass", "trees", "rocks", "flora"] },
  { key: "clusters", pkg: "webgpu-clusters", dir: "packages/clusters", example: "packages/clusters/lab", query: "?instances=512&cycle=2", cycles: 2, uses: ["stage"] },
  { key: "clusters-forest", pkg: "webgpu-clusters", dir: "packages/clusters", example: "packages/clusters/lab", query: "?scene=forest&trees=64&cycle=2", cycles: 2, uses: ["stage"] },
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
  ".cmesh": "application/octet-stream",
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
  const allTargets = [...DEMOS, { key: "stage", pkg: "webgpu-stage", dir: "packages/stage" }, CYCLES.find((c) => c.key === "biome")];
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

async function startWorkspaceViteServer(baselineDir) {
  const biomeRequire = createRequire(resolve(ROOT, "packages/biome/package.json"));
  const { createServer: createViteServer } = await import(pathToFileURL(biomeRequire.resolve("vite")).href);
  const threeEntry = biomeRequire.resolve("three");
  const threeWebgpu = biomeRequire.resolve("three/webgpu");
  const threeTsl = biomeRequire.resolve("three/tsl");
  const threePkgDir = resolve(dirname(threeEntry), "..");

  const plugin = {
    name: "acceptance-middleware",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = decodeURIComponent((req.url ?? "/").split("?")[0]);
        if (pathname === "/favicon.ico") {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (pathname === "/__probe") {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end('<!doctype html><meta charset="utf-8"><title>probe</title>');
          return;
        }
        if (pathname.startsWith("/__mcp/")) {
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: true, seq: 0 }));
          return;
        }
        if (pathname.startsWith("/__baseline/")) {
          const rel = pathname.slice("/__baseline/".length);
          const filePath = resolve(baselineDir, rel);
          if (!filePath.startsWith(baselineDir)) {
            res.statusCode = 403;
            res.end("forbidden");
            return;
          }
          if (!existsSync(filePath)) {
            res.statusCode = 404;
            res.end(`not found: ${pathname}`);
            return;
          }
          res.setHeader("content-type", MIME[extname(filePath).toLowerCase()] ?? "application/octet-stream");
          res.setHeader("cache-control", "no-store");
          res.end(readFileSync(filePath));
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
    plugins: [plugin],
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
        // Three addons import named ESM exports. require.resolve("three") points to its CommonJS entry.
        { find: /^three$/, replacement: resolve(threePkgDir, "build/three.module.js") },
        { find: /^three\/addons\/(.*)$/, replacement: resolve(threePkgDir, "examples/jsm/$1") },
      ],
    },
    optimizeDeps: {
      noDiscovery: true,
      include: [],
    },
    worker: {
      format: "es",
    },
    server: {
      port: 0,
      host: "127.0.0.1",
      hmr: false,
      fs: {
        allow: [ROOT],
      },
    },
  });

  await vite.listen();
  const addr = vite.httpServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    demoUrl: (demo) => `${baseUrl}/${demo.example}/index.html?t=0`,
    biomeUrl: (recipeId) => `${baseUrl}/packages/biome/lab/index.html?biome=${recipeId}&paused=1`,
    cycleUrl: (entry, query) => {
      const example = entry.example ?? DEMOS.find((d) => d.key === entry.key).example;
      return `${baseUrl}/${example}/index.html${query}`;
    },
    close: async () => {
      vite.httpServer?.closeAllConnections?.();
      await Promise.race([
        vite.close().catch(() => {}),
        new Promise((res) => setTimeout(res, 1500)),
      ]);
    },
  };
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
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      resolveReady({
        baseUrl,
        demoUrl: (demo) => `${baseUrl}/consumer/${demo.key}/?t=0`,
        biomeUrl: (recipeId) => `${baseUrl}/lab/index.html?biome=${recipeId}&paused=1`,
        cycleUrl: (entry, query) => `${baseUrl}/consumer/${entry.key}/${query}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function launchChromeCdp(chromePath, profileDir, headed = false) {
  mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    chromePath,
    [
      ...(headed ? [] : ["--headless=new"]),
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      // No run makes a sound: Jakob works beside them.
      "--mute-audio",
      "--window-size=1280,1040",
      "--enable-unsafe-webgpu",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      ...(headed ? ["--new-window"] : []),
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
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false }, sessionId);
  if (headed) await send("Page.bringToFront", {}, sessionId);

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
    if (headed) await send("Page.bringToFront", {}, sessionId);
  };

  const browserVersion = await send("Browser.getVersion");

  return {
    browserVersion,
    pageErrors,
    evalJs,
    navigate,
    async close() {
      const exited = new Promise((res) => {
        if (proc.exitCode !== null || proc.signalCode !== null) {
          res();
          return;
        }
        proc.once("exit", () => res());
      });
      try {
        await Promise.race([
          send("Browser.close"),
          new Promise((res) => setTimeout(res, 1000)),
        ]);
      } catch {
        // Ignore if already exiting.
      }
      try { ws.close(); } catch {}
      try { proc.kill("SIGTERM"); } catch {}
      await Promise.race([
        exited,
        new Promise((res) => setTimeout(() => {
          try { proc.kill("SIGKILL"); } catch {}
          res();
        }, 3000)),
      ]);
      // Ensure Node doesn't hang on stdio handles left by child/Vite after teardown.
      proc.stderr?.destroy();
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

async function runDemo(cdp, serverObj, demo, smoke = false) {
  await cdp.navigate(serverObj.demoUrl(demo));
  const settleFrames = smoke ? 5 : 25;
  const cap = await cdp.evalJs(`
    while (!globalThis.__demo) await new Promise((r) => setTimeout(r, 25));
    await globalThis.__demo.ready;
    return await new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        if (++n >= ${settleFrames}) {
          if (${smoke}) {
            resolve({
              width: 0,
              height: 0,
              data: null,
              gpuErrors: [...globalThis.__demo.gpuErrors],
            });
            return;
          }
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
  const raf = smoke ? { rafFps: 0, rafMedianMs: 0, rafP95Ms: 0 } : await cdp.evalJs(measureRafScript(60), 30000);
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

async function runBiomeRecipe(cdp, serverObj, recipeId, viewKeys, smoke = false) {
  await cdp.navigate(serverObj.biomeUrl(recipeId));
  const stats = await cdp.evalJs(`
    while (!globalThis.__biomeLab?.biome) await new Promise((r) => setTimeout(r, 50));
    await globalThis.__biomeLab.biome.ready;
    return globalThis.__biomeLab.biome.stats;
  `, 120000);

  const captures = {};
  for (const viewKey of viewKeys) {
    const shot = await cdp.evalJs(`return await globalThis.__biomeLab.settleAndCapture(${JSON.stringify(viewKey)}, 0, ${smoke ? 320 : 640});`, 120000);
    if (!shot?.ok) throw new Error(`settleAndCapture(${recipeId}, ${viewKey}) failed: ${shot?.error}`);
    captures[viewKey] = shot;
  }

  const views = {};
  for (const viewKey of viewKeys) {
    const shot = captures[viewKey];
    let gpuMeanMs = 0;
    let gpuMedianMs = 0;
    let raf = { rafFps: 0, rafMedianMs: 0, rafP95Ms: 0 };
    if (!smoke) {
      await cdp.evalJs(`globalThis.__biomeLab.applyViewPose(${JSON.stringify(viewKey)});`, 10000);
      const timing = await cdp.evalJs(`return await globalThis.__biomeLab.measureGpuFrames(15, 1000);`, 45000);
      gpuMeanMs = timing.gpuMeanMs;
      gpuMedianMs = timing.gpuMedianMs;
      await cdp.evalJs(`globalThis.__biomeLab.setPaused(false);`, 5000);
      raf = await cdp.evalJs(measureRafScript(60), 30000);
      await cdp.evalJs(`globalThis.__biomeLab.setPaused(true);`, 5000);
    }
    const gpuErrors = await cdp.evalJs(`return [...(globalThis.__gpuErrors ?? [])];`, 5000);
    views[viewKey] = {
      file: `${recipeId}-${viewKey}.png`,
      width: shot.width,
      height: shot.height,
      data: shot.data,
      gpuMeanMs,
      gpuMedianMs,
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

async function runCycleCheck(cdp, serverObj, entry, smoke = false) {
  const effectiveCycles = smoke ? 2 : entry.cycles;
  const effectiveQuery = smoke ? entry.query.replace(/cycle=\d+/, `cycle=${effectiveCycles}`) : entry.query;
  await cdp.navigate(serverObj.cycleUrl(entry, effectiveQuery));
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
  if (!res.report || res.report.length < effectiveCycles + 1) {
    throw new Error(`Cycle check for ${entry.key} did not complete (got ${res.report?.length ?? 0} of ${effectiveCycles + 1})`);
  }
  return {
    cycles: effectiveCycles,
    warmup: res.report[1],
    final: res.report[res.report.length - 1],
    report: res.report,
    gpuErrors: res.gpuErrors,
    consoleErrors: [...cdp.pageErrors],
  };
}

function detectChangedTargets() {
  const collectPaths = (paths) => {
    const out = new Set();
    for (const p of paths) {
      if (!p || p.startsWith("docs/acceptance/") || p.startsWith("acceptance-out/")) continue;
      if (p.startsWith("packages/grass/") || p.startsWith("examples/grass-patch/")) out.add("grass");
      else if (p.startsWith("packages/trees/") || p.startsWith("examples/one-tree/")) out.add("trees");
      else if (p.startsWith("packages/rocks/") || p.startsWith("examples/rock-on-slope/")) out.add("rocks");
      else if (p.startsWith("packages/flora/") || p.startsWith("examples/ferns-on-a-bank/")) out.add("flora");
      else if (p.startsWith("packages/clusters/") || p.startsWith("tooling/cluster-baker/")) out.add("clusters");
      else if (p.startsWith("packages/stage/") || p.startsWith("packages/biome/") || p.startsWith("examples/woodland-by-recipe/")) out.add("biome");
      else if (p.startsWith("examples/grass-under-trees/")) {
        out.add("grass");
        out.add("trees");
      } else if (p.startsWith("examples/ferns-around-an-outcrop/")) {
        out.add("rocks");
        out.add("flora");
      } else if (p.startsWith("examples/woodland-by-hand/")) {
        out.add("grass");
        out.add("trees");
        out.add("rocks");
        out.add("flora");
      }
    }
    return [...out];
  };

  const working = new Set();
  const statusOut = execFileSync("git", ["status", "--porcelain", "-z"], { cwd: ROOT, encoding: "utf8" });
  const statusEntries = statusOut.split("\0").filter(Boolean);
  for (let i = 0; i < statusEntries.length; i++) {
    const entry = statusEntries[i];
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    working.add(file);
    if (code.includes("R") || code.includes("C")) {
      const orig = statusEntries[++i];
      if (orig) working.add(orig);
    }
  }
  const trackedOut = execFileSync("git", ["diff", "--name-only", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  for (const line of trackedOut.split("\n")) {
    if (line.trim()) working.add(line.trim());
  }
  const untrackedOut = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" });
  for (const line of untrackedOut.split("\n")) {
    if (line.trim()) working.add(line.trim());
  }

  const dirtyMatched = collectPaths(working);
  if (dirtyMatched.length > 0) return dirtyMatched;

  try {
    const branchOut = execFileSync("git", ["diff", "--name-only", "origin/main...HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return collectPaths(branchOut.split("\n").map((s) => s.trim()).filter(Boolean));
  } catch {
    return [];
  }
}

function resolveSelection(tokens) {
  const demoKeys = new Set();
  const cycleKeys = new Set();
  const biomeViews = new Map();
  const addBiomeView = (recipe, view = null) => {
    let set = biomeViews.get(recipe);
    if (!set) biomeViews.set(recipe, (set = new Set()));
    if (view) set.add(view);
    else for (const v of BIOME_VIEWS) set.add(v);
  };

  const hasAll = tokens.length === 0 || tokens.includes("all");
  if (hasAll) {
    for (const d of DEMOS) demoKeys.add(d.key);
    for (const b of BIOMES) addBiomeView(b);
    for (const c of CYCLES) {
      if (PACKED && (c.key === "clusters" || c.key === "clusters-forest")) continue;
      cycleKeys.add(c.key);
    }
    return {
      selectedDemos: DEMOS,
      selectedBiomes: BIOMES,
      selectedBiomeViews: new Map(BIOMES.map((b) => [b, [...BIOME_VIEWS]])),
      selectedCycles: CYCLES.filter((c) => cycleKeys.has(c.key)),
    };
  }

  for (const raw of tokens) {
    const t = raw.trim();
    if (!t) continue;
    const shortPkg = t.startsWith("webgpu-") ? t.slice("webgpu-".length) : t;
    if (t === "demos") {
      for (const d of DEMOS) demoKeys.add(d.key);
      continue;
    }
    if (t === "biomes") {
      for (const b of BIOMES) addBiomeView(b);
      continue;
    }
    if (t === "cycles") {
      for (const c of CYCLES) {
        if (PACKED && (c.key === "clusters" || c.key === "clusters-forest")) continue;
        cycleKeys.add(c.key);
      }
      continue;
    }
    if (shortPkg === "biome" || shortPkg === "stage") {
      for (const b of BIOMES) addBiomeView(b);
      cycleKeys.add("biome");
      continue;
    }
    if (shortPkg === "clusters") {
      cycleKeys.add("clusters");
      cycleKeys.add("clusters-forest");
      continue;
    }
    const demoMatch = DEMOS.find((d) => d.key === shortPkg || d.id === t || `demo:${d.key}` === t);
    if (demoMatch && (t.startsWith("demo:") || t === demoMatch.id)) {
      demoKeys.add(demoMatch.key);
      continue;
    }
    const cycleMatch = CYCLES.find((c) => `cycle:${c.key}` === t);
    if (cycleMatch) {
      cycleKeys.add(cycleMatch.key);
      continue;
    }
    if (DEMOS.some((d) => d.key === shortPkg)) {
      demoKeys.add(shortPkg);
      if (CYCLES.some((c) => c.key === shortPkg)) cycleKeys.add(shortPkg);
      continue;
    }
    if (BIOMES.includes(t)) {
      addBiomeView(t);
      continue;
    }
    const viewMatch = /^([^/:]+)[/:](floor|vista)$/.exec(t);
    if (viewMatch && BIOMES.includes(viewMatch[1])) {
      addBiomeView(viewMatch[1], viewMatch[2]);
      continue;
    }
    throw new Error(
      `Unknown acceptance target ${JSON.stringify(t)}. Valid targets: all, demos, biomes, cycles, stage, grass, trees, rocks, flora, biome, clusters, demo:<pkg>, cycle:<pkg>, <recipe>[/floor|/vista]`,
    );
  }

  const selectedDemos = DEMOS.filter((d) => demoKeys.has(d.key));
  const selectedBiomes = BIOMES.filter((b) => biomeViews.has(b));
  const selectedBiomeViews = new Map(
    selectedBiomes.map((b) => [b, BIOME_VIEWS.filter((v) => biomeViews.get(b).has(v))]),
  );
  const selectedCycles = CYCLES.filter((c) => cycleKeys.has(c.key));
  return { selectedDemos, selectedBiomes, selectedBiomeViews, selectedCycles };
}

async function main() {
  const effectiveTokens = [...onlyTokens];
  if (CHANGED && effectiveTokens.length === 0) {
    const detected = detectChangedTargets();
    if (detected.length === 0) {
      process.stdout.write("No acceptance package changes detected (run `pnpm acceptance` to check everything).\n");
      return;
    }
    process.stdout.write(`Detected changed targets: ${detected.join(", ")}\n`);
    effectiveTokens.push(...detected);
  }

  let { selectedDemos, selectedBiomes, selectedBiomeViews, selectedCycles } = resolveSelection(effectiveTokens);
  if (SMOKE) {
    const explicitRecipe = effectiveTokens.some((t) => BIOMES.includes(t.split(/[/:]/)[0]));
    const explicitBiomesGroup = effectiveTokens.includes("biomes");
    if (explicitBiomesGroup && !explicitRecipe) {
      selectedBiomes = ["woodlandMeadow"];
      selectedBiomeViews = new Map([["woodlandMeadow", ["floor"]]]);
    } else if (!explicitRecipe && !explicitBiomesGroup) {
      selectedBiomes = [];
      selectedBiomeViews = new Map();
    }
  }
  if (selectedDemos.length === 0 && selectedBiomes.length === 0 && selectedCycles.length === 0) {
    throw new Error(`No acceptance targets matched ${effectiveTokens.join(",")}`);
  }

  const existingBaseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : null;
  if (!RECORD && !SMOKE && !existingBaseline) {
    throw new Error(`Missing baseline file: ${BASELINE_PATH}. Run \`pnpm acceptance:record\` first.`);
  }
  const isPartial =
    selectedDemos.length < DEMOS.length ||
    selectedBiomes.length < BIOMES.length ||
    selectedBiomes.some((r) => selectedBiomeViews.get(r).length < BIOME_VIEWS.length) ||
    selectedCycles.length < CYCLES.length;
  if (RECORD && isPartial && !existingBaseline) {
    throw new Error(`Cannot record partial baseline without existing ${BASELINE_PATH}. Run \`pnpm acceptance:record\` first.`);
  }

  const tmpDir = mkdtempSync(join(tmpdir(), "webgpu-acceptance-"));
  let serverObj = null;
  let cdp = null;

  try {
    if (PACKED) {
      if (selectedBiomes.length > 0) runSync("pnpm", ["--filter", "webgpu-biome", "build"]);
      const consumerKeys = [...new Set([...selectedDemos.map((d) => d.key), ...selectedCycles.map((c) => c.key)])];
      const consumerDists = consumerKeys.length > 0 ? packAndBuildConsumers(tmpDir, consumerKeys) : {};
      serverObj = await startStaticServer(join(ROOT, "packages/biome/dist"), consumerDists, BASELINE_DIR);
    } else {
      serverObj = await startWorkspaceViteServer(BASELINE_DIR);
    }
    cdp = await launchChromeCdp(findChrome(), join(tmpDir, "chrome-profile"), HEADED);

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
      const out = await runDemo(cdp, serverObj, demo, SMOKE);
      const hasErr = out.gpuErrors.length > 0 || out.consoleErrors.length > 0;
      if (hasErr) {
        failures.push(`demo ${demo.key}: errors (${[...out.gpuErrors, ...out.consoleErrors].join("; ")})`);
      }
      if (SMOKE) {
        results.demos[demo.key] = { ok: !hasErr };
        process.stdout.write(`  ${!hasErr ? "ok  " : "FAIL"} ${demo.id}: ${hasErr ? "errors" : "0 WebGPU/console errors"}\n`);
      } else if (RECORD) {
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

    // 2. Selected biome recipes (`floor` and/or `vista`)
    for (const recipeId of selectedBiomes) {
      const viewKeys = selectedBiomeViews.get(recipeId) ?? BIOME_VIEWS;
      process.stdout.write(`\n[biome] ${recipeId} (${viewKeys.join(", ")})...\n`);
      const out = await runBiomeRecipe(cdp, serverObj, recipeId, viewKeys, SMOKE);
      if (SMOKE) {
        const checkedViews = {};
        if (!(out.counts.trees > 0 && out.counts.rocks > 0 && out.counts.flora > 0)) {
          failures.push(`biome ${recipeId}: empty counts (${JSON.stringify(out.counts)})`);
        }
        for (const vk of viewKeys) {
          const v = out.views[vk];
          const hasErr = v.gpuErrors.length > 0 || v.consoleErrors.length > 0;
          if (hasErr) {
            failures.push(`biome ${recipeId}/${vk}: errors (${[...v.gpuErrors, ...v.consoleErrors].join("; ")})`);
          }
          checkedViews[vk] = { ok: !hasErr };
          process.stdout.write(`  ${!hasErr ? "ok  " : "FAIL"} ${vk}: rocks=${out.counts.rocks}, trees=${out.counts.trees}, flora=${out.counts.flora}, 0 errors\n`);
        }
        results.biomes[recipeId] = { counts: out.counts, views: checkedViews };
      } else if (RECORD) {
        mkdirSync(BASELINE_DIR, { recursive: true });
        const recordedViews = {};
        for (const vk of viewKeys) {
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
        for (const vk of viewKeys) {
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
      const out = await runCycleCheck(cdp, serverObj, c, SMOKE);
      if (out.gpuErrors.length > 0 || out.consoleErrors.length > 0) {
        failures.push(`cycle ${c.key}: errors (${[...out.gpuErrors, ...out.consoleErrors].join("; ")})`);
      }
      const leakedThree = out.final.geometries > out.warmup.geometries || out.final.textures > out.warmup.textures;
      const leakedRaw =
        (typeof out.final.rawBuffers === "number" && typeof out.warmup.rawBuffers === "number" && out.final.rawBuffers > out.warmup.rawBuffers) ||
        (typeof out.final.rawTextures === "number" && typeof out.warmup.rawTextures === "number" && out.final.rawTextures > out.warmup.rawTextures) ||
        (typeof out.final.rawQuerySets === "number" && typeof out.warmup.rawQuerySets === "number" && out.final.rawQuerySets > out.warmup.rawQuerySets) ||
        out.report.some(
          (r) =>
            (r.afterDisposeRawBuffers ?? 0) > 0 ||
            (r.afterDisposeRawTextures ?? 0) > 0 ||
            (r.afterDisposeRawQuerySets ?? 0) > 0,
        );
      const leaked = leakedThree || leakedRaw;
      if (leaked) {
        failures.push(
          `cycle ${c.key}: leaked GPU resources (warmup ${out.warmup.geometries} geo / ${out.warmup.textures} tex -> final ${out.final.geometries} geo / ${out.final.textures} tex; raw bufs ${out.warmup.rawBuffers ?? "-"}->${out.final.rawBuffers ?? "-"}, raw tex ${out.warmup.rawTextures ?? "-"}->${out.final.rawTextures ?? "-"})`,
        );
      }
      results.cycles[c.key] = {
        cycles: out.cycles,
        warmup: out.warmup,
        final: out.final,
        leaked,
      };
      const rawNote =
        typeof out.final.rawBuffers === "number"
          ? `, raw ${out.warmup.rawBuffers}->${out.final.rawBuffers} bufs, ${out.warmup.rawTextures}->${out.final.rawTextures} tex`
          : "";
      process.stdout.write(
        `  ${leaked ? "FAIL" : "ok  "} ${c.key}: warmup (${out.warmup.geometries} geo, ${out.warmup.textures} tex) -> final (${out.final.geometries} geo, ${out.final.textures} tex${rawNote})\n`,
      );
    }

    // Calibrate run-to-run noise during --record before saving baseline.json.
    if (RECORD) {
      if (failures.length > 0) {
        throw new Error(`Cannot record baseline with failures:\n- ${failures.join("\n- ")}`);
      }
      const noiseSamples = {};
      if (results.demos.grass) {
        const again = await runDemo(cdp, serverObj, DEMOS.find((d) => d.key === "grass"));
        noiseSamples["demo-grass"] = await diffTwoBase64InBrowser(cdp.evalJs, results.demos.grass.rawBase64, again.data);
      }
      if (results.biomes.woodlandMeadow?.views?.floor) {
        const againW = await runBiomeRecipe(cdp, serverObj, "woodlandMeadow", ["floor"]);
        noiseSamples["woodlandMeadow-floor"] = await diffTwoBase64InBrowser(
          cdp.evalJs,
          results.biomes.woodlandMeadow.views.floor.rawBase64,
          againW.views.floor.data,
        );
      }
      if (results.biomes.palmLagoon?.views?.vista) {
        const againP = await runBiomeRecipe(cdp, serverObj, "palmLagoon", ["vista"]);
        noiseSamples["palmLagoon-vista"] = await diffTwoBase64InBrowser(
          cdp.evalJs,
          results.biomes.palmLagoon.views.vista.rawBase64,
          againP.views.vista.data,
        );
      }
      let sanityCheck = null;
      if (Object.keys(noiseSamples).length === 0) {
        if (selectedDemos.length > 0) {
          const firstDemo = selectedDemos[0];
          const again = await runDemo(cdp, serverObj, firstDemo);
          sanityCheck = await diffTwoBase64InBrowser(cdp.evalJs, results.demos[firstDemo.key].rawBase64, again.data);
        } else if (selectedBiomes.length > 0) {
          const firstRecipe = selectedBiomes[0];
          const firstView = selectedBiomeViews.get(firstRecipe)[0];
          const again = await runBiomeRecipe(cdp, serverObj, firstRecipe, [firstView]);
          sanityCheck = await diffTwoBase64InBrowser(
            cdp.evalJs,
            results.biomes[firstRecipe].views[firstView].rawBase64,
            again.views[firstView].data,
          );
        }
      }
      const vals = sanityCheck ? [sanityCheck] : Object.values(noiseSamples);
      const maxMean = vals.reduce((m, v) => Math.max(m, v.meanAbsDiff), 0);
      const maxPct = vals.reduce((m, v) => Math.max(m, v.offByMoreThan8Pct), 0);
      if (maxMean > 2.0 || maxPct > 2.5) {
        throw new Error(`Repeat-run capture noise too high: ${JSON.stringify(sanityCheck ?? noiseSamples)}`);
      }

      for (const d of Object.values(results.demos)) delete d.rawBase64;
      for (const b of Object.values(results.biomes)) for (const v of Object.values(b.views)) delete v.rawBase64;

      const mergedDemos = {};
      for (const d of DEMOS) {
        const val = results.demos[d.key] ?? (isPartial ? existingBaseline.demos?.[d.key] : undefined);
        if (val) mergedDemos[d.key] = val;
      }

      const mergedBiomes = {};
      for (const recipeId of BIOMES) {
        const prev = isPartial ? existingBaseline.biomes?.[recipeId] : undefined;
        const curr = results.biomes[recipeId];
        if (!prev && !curr) continue;
        const mergedViews = {};
        for (const vk of BIOME_VIEWS) {
          const v = curr?.views?.[vk] ?? prev?.views?.[vk];
          if (v) mergedViews[vk] = v;
        }
        mergedBiomes[recipeId] = {
          counts: curr?.counts ?? prev?.counts,
          views: mergedViews,
        };
      }

      const mergedCycles = {};
      for (const c of CYCLES) {
        const val = results.cycles[c.key] ?? (isPartial ? existingBaseline.cycles?.[c.key] : undefined);
        if (val) mergedCycles[c.key] = val;
      }

      const mergedNoise = isPartial
        ? { ...(existingBaseline.tolerance?.repeatNoiseMeasured ?? {}), ...noiseSamples }
        : noiseSamples;
      let tolerance;
      if (isPartial && Object.keys(noiseSamples).length === 0 && existingBaseline.tolerance) {
        tolerance = existingBaseline.tolerance;
      } else {
        const noiseVals = Object.values(mergedNoise);
        const tolMaxMean = noiseVals.reduce((m, v) => Math.max(m, v.meanAbsDiff), 0);
        const tolMaxPct = noiseVals.reduce((m, v) => Math.max(m, v.offByMoreThan8Pct), 0);
        tolerance = {
          maxMeanAbsDiff: Math.min(8.0, Math.max(1.5, Number((tolMaxMean * 4 + 0.5).toFixed(2)))),
          maxOffByMoreThan8Pct: Math.min(10.0, Math.max(1.0, Number((tolMaxPct * 4 + 0.25).toFixed(2)))),
          repeatNoiseMeasured: mergedNoise,
        };
      }

      const baseline = {
        recordedAt: new Date().toISOString().slice(0, 10),
        machine,
        tolerance,
        demos: mergedDemos,
        biomes: mergedBiomes,
        cycles: mergedCycles,
      };
      mkdirSync(BASELINE_DIR, { recursive: true });
      writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + "\n");
      process.stdout.write(`\nRecorded${isPartial ? " partial" : ""} baseline to ${relative(ROOT, BASELINE_PATH)}\n`);
    } else {
      if (warnings.length > 0) {
        process.stdout.write(`\nWarnings:\n- ${warnings.join("\n- ")}\n`);
      }
      if (failures.length > 0) {
        process.stderr.write(`\nFAILED:\n- ${failures.join("\n- ")}\n`);
        process.exitCode = 1;
      } else {
        const label = SMOKE ? "smoke" : "acceptance";
        process.stdout.write(`\nAll ${label} checks passed (${selectedDemos.length} demos, ${selectedBiomes.length} biomes, ${selectedCycles.length} cycle checks).\n`);
      }
    }
  } finally {
    if (cdp) await cdp.close();
    if (serverObj) await serverObj.close();
    try {
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Best-effort cleanup for stray Chromium temp files on macOS.
    }
  }
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  process.stderr.write(`\nacceptance: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
