#!/usr/bin/env node
// Pictures of a conifer's shoots as they are seen from 3 to 12 m: one tree, level, in daylight, on plain ground.
//
//   node tools/needles/shots.mjs --out DIR [--species "Spruce,Douglas fir"] [--at 3,6,9,12] [--seed 7] [--base DIR]
//                                [--sky 25] [--cost]
//
// --at     distances in m from the outermost shoots
// --base   another copy of the library (its packages/trees), to draw with that one's source
// --sky    also how much sky is seen through the crown from this far (m), written beside the pictures as sky-*.json
// --cost   also a frame's time on the graphics card at each distance, with nothing else on the shared Chrome
// --height the tree's height in m (14); many trees of a course stand at 7 to 9
// --ideal  0 for a tree as it grows, 1 for the perfected one (1)
// --port   the server's port (5560)
// --size   the pictures' size (1400x900)
// --before a line of JavaScript the page runs before its first picture

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { openPage } from "../../../../tooling/browser.mjs";

const SPRAYED = ["Spruce", "White spruce", "Sitka spruce", "Douglas fir", "Western hemlock", "Subalpine fir", "European larch", "Western red cedar"];

const { values: v } = parseArgs({
  options: {
    out: { type: "string" },
    species: { type: "string", default: SPRAYED.join(",") },
    at: { type: "string", default: "3,6,9,12" },
    seed: { type: "string", default: "7" },
    height: { type: "string", default: "14" },
    ideal: { type: "string", default: "1" },
    base: { type: "string" },
    sky: { type: "string" },
    cost: { type: "boolean", default: false },
    size: { type: "string", default: "1400x900" },
    port: { type: "string", default: "5560" },
    before: { type: "string" },
  },
});
if (!v.out) throw new Error("--out DIR");
const ROOT = resolve(import.meta.dirname, "../../../..");
const from = resolve(v.base ?? join(ROOT, "packages/trees"));
const three = resolve(createRequire(import.meta.url).resolve("three/webgpu"), "../..");
const [width, height] = v.size.split("x").map(Number);
const out = resolve(v.out);
mkdirSync(out, { recursive: true });

const vite = await createServer({
  configFile: false,
  root: ROOT,
  logLevel: "error",
  resolve: {
    dedupe: ["three"],
    alias: [
      { find: /^shot-trees$/, replacement: join(from, "src/index.ts") },
      { find: /^three\/webgpu$/, replacement: join(three, "build/three.webgpu.js") },
      { find: /^three\/tsl$/, replacement: join(three, "build/three.tsl.js") },
      { find: /^three$/, replacement: join(three, "build/three.module.js") },
      { find: /^three\/addons\/(.*)$/, replacement: join(three, "examples/jsm/$1") },
    ],
  },
  optimizeDeps: { noDiscovery: true, include: [] },
  worker: { format: "es" },
  server: { port: Number(v.port), strictPort: true, host: "127.0.0.1", hmr: false, watch: null, fs: { allow: [ROOT, from] } },
});
await vite.listen();
const page = await openPage({ name: "conifers' needles", width, height, minutes: 14, ...(v.cost ? { alone: true, vsync: true, args: ["--enable-webgpu-developer-features"] } : {}) });
const call = (method, ...given) => page.evalJs(`return await window.needles.${method}(...${JSON.stringify(given)})`, 400_000);
try {
  await page.navigate(`http://127.0.0.1:${v.port}/packages/trees/tools/needles/page.html`);
  for (let i = 0; !(await page.evalJs("return window.__ready ?? null").catch(() => null)); i++) {
    if (page.errors.length || i > 600) throw new Error(page.errors.join("\n") || "the page was not ready within a minute");
    await new Promise((r) => setTimeout(r, 100));
  }
  if (v.before) await page.evalJs(v.before);
  for (const species of v.species.split(",")) {
    const built = await call("build", { species, seed: Number(v.seed), height: Number(v.height), ideal: Number(v.ideal) });
    console.log(species, JSON.stringify(built));
    const name = species.replace(/ /g, "-");
    for (const distance of v.at.split(",").filter(Boolean).map(Number)) {
      await call("stand", { distance });
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(out, `${name}-${distance}m.png`), Buffer.from(data, "base64"));
      if (v.cost) console.log(`  ${distance} m: ${(await call("cost", { distance })).toFixed(3)} ms`);
    }
    if (v.sky) for (const distance of v.sky.split(",").map(Number)) {
      const got = await call("cover", { distance, up: 4, fov: 40 });
      writeFileSync(join(out, `sky-${name}-${distance}m.json`), JSON.stringify(got));
    }
  }
  if (page.errors.length) {
    console.error([...new Set(page.errors)].slice(0, 8).join("\n"));
    process.exitCode = 1;
  }
} finally {
  await page.close();
  vite.httpServer.closeAllConnections?.();
  await Promise.race([vite.close(), new Promise((r) => setTimeout(r, 1500))]);
}
process.exit();
