#!/usr/bin/env node
// What a frame of each kind of sky takes, whole page, at 1920 by 1080:  node tools/pace.mjs
// (Nothing else may use the graphics card meanwhile; the best of three rounds counts.)

import { createServer } from "vite";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { openPage } from "../../../tooling/browser.mjs";

const vite = await createServer({ root: resolve(import.meta.dirname, ".."), logLevel: "error", cacheDir: `node_modules/.vite-tools/${process.pid}`, server: { port: 0, host: "127.0.0.1", hmr: false } });
await vite.listen();
const page = await openPage({ name: "clouds pace", width: 1920, height: 1080, minutes: 4, alone: true, fps: 0 });
try {
  await page.navigate(`${vite.resolvedUrls.local[0]}lab/?still&bench`);
  let took = null;
  for (let i = 0; i < 400 && !took; i++) { await new Promise((r) => setTimeout(r, 250)); took = await page.evalJs("return window.took ?? null").catch(() => null); }
  if (!took) throw new Error(`no answer: ${page.errors.join("; ")}`);
  for (const [name, ms] of Object.entries(took)) console.log(name.padEnd(14), ms.toFixed(2), "ms");
} finally { await page.close(); await Promise.race([vite.close(), new Promise((r) => setTimeout(r, 1500))]); rmSync(vite.config.cacheDir, { recursive: true, force: true }); }
process.exit(0);
