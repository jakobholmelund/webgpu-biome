#!/usr/bin/env node
// Packs `webgpu-clouds` to a temp dir, installs it cleanly outside the workspace, builds three Vite apps
// (`add-sky`, `full-sky`, `layer-only`), prints exact raw & gzipped JS sizes, verifies tree-shaking and lazy starlist,
// and draws all 9 named weathers + dusk/night/stars via headless `openPage`.
//
//   node packages/clouds/tools/pack-check.mjs [--json <path>] [--skip-browser]

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { createServer } from "vite";
import { openPage } from "../../../tooling/browser.mjs";

const PACKAGE = resolve(import.meta.dirname, "..");
const jsonFlag = process.argv.indexOf("--json");
const jsonOut = jsonFlag > 0 ? resolve(process.argv[jsonFlag + 1]) : null;
const skipBrowser = process.argv.includes("--skip-browser");

const out = realpathSync(mkdtempSync(join(tmpdir(), "clouds-pack-check-")));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });

const APPS = {
  "add-sky": `import * as THREE from "three/webgpu";
import { addSky, createWeather } from "webgpu-clouds";
const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.toneMapping = THREE.AgXToneMapping;
renderer.setSize(640, 360);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 640 / 360, 0.5, 40000);
camera.position.set(0, 12, 0);
camera.lookAt(0, 26, -120);
const weather = createWeather((q.get("weather") || "fair") as never);
const sky = addSky(renderer, scene, camera, { weather, hour: Number(q.get("hour") || 17), place: { latitude: 51.5, longitude: 0 }, night: q.has("night"), quality: "high" });
await sky.ready;
const gpuErrors: string[] = [];
const dev = (renderer.backend as unknown as { device?: GPUDevice }).device;
dev?.addEventListener("uncapturederror", (e) => gpuErrors.push((e as GPUUncapturedErrorEvent).error.message));
const renderFrames = async (n: number, t0: number) => {
  for (let i = 0; i < n; i++) {
    sky.update(camera, { time: t0 + i / 30 });
    renderer.render(scene, camera);
  }
  const tmp = document.createElement("canvas"); tmp.width = 64; tmp.height = 36;
  const ctx = tmp.getContext("2d")!; ctx.drawImage(renderer.domElement, 0, 0, 64, 36);
  const d = ctx.getImageData(0, 0, 64, 36).data;
  await dev?.queue.onSubmittedWorkDone();
  return d;
};
await renderFrames(8, 60);
Object.assign(globalThis, { __packTest: { sky, weather, camera, scene, renderer, gpuErrors, renderFrames } });
`,
  "full-sky": `import * as THREE from "three/webgpu";
import { createSky, createWeather, lightOf, skyOf } from "webgpu-clouds";
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 40000);
const weather = createWeather("fair");
const sky = createSky(renderer, { weather, shafts: true, reflections: true, night: true, quality: "auto" });
scene.add(sky.mesh);
await sky.ready;
const p = skyOf({ day: 172, hour: 20, latitude: 51.5 });
const l = lightOf({ sun: p.sun, moon: p.moon });
sky.update(camera, { time: 60, sun: p.sun, moon: p.moon, stars: p.stars });
console.log(l.eye);
`,
  "layer-only": `import * as THREE from "three/webgpu";
import { createCloudLayer } from "webgpu-clouds";
const renderer = new THREE.WebGPURenderer();
await renderer.init();
const layer = createCloudLayer({ renderer, origin: [0, 2, 0], form: "domes" });
layer.update({ time: 1, sun: { elevation: 35, azimuth: 140 }, wind: { from: 245, speed: 14 }, coverage: 0.4 });
console.log(layer);
`,
};

function measureDist(distDir) {
  const assets = join(distDir, "assets");
  const files = readdirSync(assets).filter((f) => f.endsWith(".js"));
  let totalRaw = 0, totalGz = 0, libRaw = 0, libGz = 0, threeRaw = 0, threeGz = 0, starsRaw = 0, starsGz = 0;
  const allCode = {};
  for (const f of files) {
    const buf = readFileSync(join(assets, f));
    const gz = gzipSync(buf).length;
    allCode[f] = buf.toString("utf8");
    totalRaw += buf.length;
    totalGz += gz;
    if (f.includes("starlist")) { starsRaw += buf.length; starsGz += gz; continue; }
    if (f.startsWith("three-")) { threeRaw += buf.length; threeGz += gz; continue; }
    if (f.startsWith("index-")) { libRaw += buf.length; libGz += gz; }
    else { libRaw += buf.length; libGz += gz; }
  }
  return { files, totalRaw, totalGz, libRaw, libGz, threeRaw, threeGz, starsRaw, starsGz, allCode };
}

const fmtKb = (b) => `${(b / 1024).toFixed(1)} kB`;

try {
  const packs = join(out, "packs");
  mkdirSync(packs);
  run("pnpm", ["pack", "--pack-destination", packs], PACKAGE);
  const tgz = readdirSync(packs).find((f) => f.endsWith(".tgz"));
  if (!tgz) throw new Error("pack-check: no tarball created");

  const results = {};
  const sharedApp = join(out, "app");
  mkdirSync(join(sharedApp, "src"), { recursive: true });
  writeFileSync(join(sharedApp, "pnpm-workspace.yaml"), "minimumReleaseAge: 0\n");
  writeFileSync(join(sharedApp, "package.json"), JSON.stringify({
    name: "clouds-pack-check",
    private: true,
    type: "module",
    dependencies: { three: "^0.187.0", "webgpu-clouds": `file:../packs/${tgz}` },
    devDependencies: { "@types/three": "^0.187.0", typescript: "^7.0.2", vite: "^8.3.7" },
  }, null, 2));
  writeFileSync(join(sharedApp, "tsconfig.json"), JSON.stringify({
    compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "bundler", lib: ["ES2022", "DOM", "DOM.Iterable"], strict: true, skipLibCheck: true, noEmit: true },
    include: ["src"],
  }, null, 2));
  writeFileSync(join(sharedApp, "index.html"), '<!doctype html><meta charset="utf-8"><body style="margin:0"><script type="module" src="/src/main.ts"></script></body>\n');
  writeFileSync(join(sharedApp, "vite.config.ts"), `import { defineConfig } from "vite";
export default defineConfig({
  base: "./",
  resolve: { dedupe: ["three"] },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three")) return "three";
          if (id.includes("starlist")) return "starlist";
        },
      },
    },
  },
});
`);

  run("pnpm", ["install", "--config.confirmModulesPurge=false"], sharedApp);

  for (const [name, code] of Object.entries(APPS)) {
    writeFileSync(join(sharedApp, "src/main.ts"), code);
    const tc = spawnSync("pnpm", ["exec", "tsc", "--noEmit"], { cwd: sharedApp, encoding: "utf8" });
    if (tc.status !== 0) throw new Error(`pack-check typecheck failed for ${name}:\n${tc.stdout}\n${tc.stderr}`);
    const b = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", `dist-${name}`], { cwd: sharedApp, encoding: "utf8" });
    if (b.status !== 0) throw new Error(`pack-check build failed for ${name}:\n${b.stdout}\n${b.stderr}`);
    const m = measureDist(join(sharedApp, `dist-${name}`));
    const joinedMain = Object.entries(m.allCode).filter(([f]) => !f.includes("starlist") && !f.startsWith("three-")).map(([, c]) => c).join("\n");
    const hasDomesSky = joinedMain.includes("SHAFTS_WGSL") || joinedMain.includes("domeLevel(") && joinedMain.includes("applyRainAndFlash");
    const hasStarlistLazy = m.files.some((f) => f.includes("starlist"));
    const starsInline = joinedMain.includes("Alsephina") || joinedMain.includes("ESA/Gaia/DPAC");
    if (name === "layer-only") {
      if (hasDomesSky || joinedMain.includes("DOMES_RAYMARCH_WGSL") || joinedMain.includes("SHAFTS_WGSL") || hasStarlistLazy || starsInline) {
        throw new Error(`pack-check: layer-only pulled in sky or starlist! files=${m.files.join(",")}, hasDomesSky=${hasDomesSky}, hasStarlistLazy=${hasStarlistLazy}, starsInline=${starsInline}`);
      }
    } else {
      if (!hasStarlistLazy || starsInline) {
        throw new Error(`pack-check: ${name} did not keep starlist lazy! files=${m.files.join(",")}, hasStarlistLazy=${hasStarlistLazy}, starsInline=${starsInline}`);
      }
    }
    results[name] = {
      libRaw: m.libRaw,
      libGz: m.libGz,
      totalRaw: m.totalRaw,
      totalGz: m.totalGz,
      starsRaw: m.starsRaw,
      starsGz: m.starsGz,
      threeGz: m.threeGz,
      lazyStars: hasStarlistLazy,
    };
    console.log(
      `${name.padEnd(11)} lib: ${fmtKb(m.libRaw)} (${fmtKb(m.libGz)} gz)  three: ${fmtKb(m.threeGz)} gz  stars(lazy): ${fmtKb(m.starsGz)} gz  total: ${fmtKb(m.totalGz)} gz`,
    );
  }

  // Test add-sky dist in headless browser across all 9 named weathers + dusk/night/stars
  if (!skipBrowser) {
    const distDir = join(sharedApp, "dist-add-sky");
    const server = await createServer({
      root: distDir,
      logLevel: "error",
      server: { port: 0, host: "127.0.0.1", hmr: false },
      plugins: [{ name: "static-only", configureServer() {} }],
    });
    await server.listen();
    const page = await openPage({ name: "clouds pack-check", width: 640, height: 360, minutes: 3 });
    const WEATHERS = ["clear", "fair", "broken", "overcast", "rain", "flocks", "veiled", "towers", "storm"];
    try {
      await page.navigate(`${server.resolvedUrls.local[0]}index.html?weather=fair&hour=17&night=1`);
      await page.evalJs(`return await new Promise((res, rej) => { const t0 = Date.now(); const iv = setInterval(() => { if (globalThis.__packTest) { clearInterval(iv); res(true); } else if (Date.now() - t0 > 30000) { clearInterval(iv); rej(new Error("timeout")); } }, 100); })`, 45000);
      for (const w of WEATHERS) {
        const res = await page.evalJs(`
          const pt = globalThis.__packTest;
          pt.weather.to(${JSON.stringify(w)}, { over: 0, from: 60 });
          await pt.sky.prepare(${JSON.stringify(w)});
          const d = await pt.renderFrames(6, 61 + ${WEATHERS.indexOf(w)} * 2);
          let sum = 0, sq = 0, n = d.length / 4;
          for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i+1] + d[i+2]) / 3; sum += l; sq += l * l; }
          const mean = sum / n, std = Math.sqrt(Math.max(0, sq / n - mean * mean));
          return { mean: +mean.toFixed(1), std: +std.toFixed(1), gpuErrors: pt.gpuErrors.slice() };
        `, 60000);
        if (res.gpuErrors.length) throw new Error(`pack-check GPU errors on ${w}: ${res.gpuErrors.join(" | ")}`);
        if (!(res.mean > 2 && res.std > 0.5)) throw new Error(`pack-check blank frame on ${w}: mean=${res.mean} std=${res.std}`);
        console.log(`weather ${w.padEnd(9)} mean=${res.mean} std=${res.std} OK`);
      }
      // Dusk & starry night check
      for (const [label, hour] of [["dusk", 20.5], ["night", 0.5]]) {
        const res = await page.evalJs(`
          const pt = globalThis.__packTest;
          const p = { sun: ${hour === 20.5 ? "[0, -0.05, -0.9987]" : "[0, -0.32, -0.947]"}, stars: [1,0,0, 0,1,0, 0,0,1] };
          pt.weather.to("fair", { over: 0, from: 90 });
          for (let i = 0; i < 6; i++) { pt.sky.update(pt.camera, { time: 91 + i / 30, sun: p.sun, stars: p.stars, night: true }); pt.renderer.render(pt.scene, pt.camera); }
          await pt.renderer.backend.device.queue.onSubmittedWorkDone();
          return { gpuErrors: pt.gpuErrors.slice() };
        `, 30000);
        if (res.gpuErrors.length) throw new Error(`pack-check GPU errors on ${label}: ${res.gpuErrors.join(" | ")}`);
        console.log(`hour ${label.padEnd(12)} OK`);
      }
      const bad = page.errors.filter((e) => !/favicon|404/.test(e));
      if (bad.length) throw new Error(`pack-check page errors: ${bad.join(" | ")}`);
    } finally {
      await page.close();
      await Promise.race([server.close(), new Promise((r) => setTimeout(r, 1500))]);
    }
  }

  if (jsonOut) {
    mkdirSync(resolve(jsonOut, ".."), { recursive: true });
    writeFileSync(jsonOut, `${JSON.stringify({ measuredAt: new Date().toISOString(), ...results }, null, 2)}\n`);
  }
  console.log("pack-check: ALL PASSED");
} finally {
  rmSync(out, { recursive: true, force: true });
}
