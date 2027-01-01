#!/usr/bin/env node
// Runs the README's own pages as they stand there, and takes a picture of each:  node tools/readme.mjs <folder>

import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { openPage } from "../../../tooling/browser.mjs";

const PACKAGE = resolve(import.meta.dirname, ".."), out = resolve(process.argv[2] ?? join(PACKAGE, "node_modules/.cache/readme"));
mkdirSync(out, { recursive: true });
const pages = [...readFileSync(join(PACKAGE, "README.md"), "utf8").matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]).filter((code) => code.includes("setAnimationLoop"));
const vite = await createServer({
  root: PACKAGE, logLevel: "error", cacheDir: `node_modules/.vite-tools/${process.pid}`, server: { port: 0, host: "127.0.0.1", hmr: false },
  resolve: { alias: { "webgpu-clouds": join(PACKAGE, "src/index.ts") } },
  plugins: [{
    name: "readme", resolveId: (id) => (/^\/readme-\d\.js/.test(id) ? join(PACKAGE, id) : undefined), load: (id) => { const n = /readme-(\d)\.js/.exec(id); return n ? pages[n[1]] : undefined; },
    configureServer: (s) => void s.middlewares.use((q, r, next) => { const n = /^\/page-(\d)/.exec(q.url); if (!n) return next(); r.setHeader("content-type", "text/html"); r.end(`<!doctype html><meta charset="utf-8"><script type="module" src="/readme-${n[1]}.js"></script>`); }),
  }],
});
await vite.listen();
const page = await openPage({ name: "clouds readme", width: 1280, height: 720, minutes: 3 });
let bad = pages.length ? 0 : 1;
try {
  for (const n of pages.keys()) {
    page.errors.length = 0;
    await page.navigate(`${vite.resolvedUrls.local[0]}page-${n}`);
    await new Promise((r) => setTimeout(r, 6000));
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, `readme-${n}.png`), Buffer.from(data, "base64"));
    const wrong = page.errors.filter((e) => !/favicon|404/.test(e));
    bad += wrong.length;
    console.log(`page ${n}: ${wrong.length ? wrong.slice(0, 3).join(" | ").slice(0, 600) : "runs"}`);
  }
} finally { await page.close(); await Promise.race([vite.close(), new Promise((r) => setTimeout(r, 1500))]); rmSync(vite.config.cacheDir, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
