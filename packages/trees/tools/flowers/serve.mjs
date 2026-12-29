// Serves this checkout to page.html and opens it on the shared Chrome (tooling/browser.mjs).

import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { openPage } from "../../../../tooling/browser.mjs";

const ROOT = resolve(import.meta.dirname, "../../../..");
const three = resolve(createRequire(import.meta.url).resolve("three/webgpu"), "../..");

/**
 * `base`: another checkout of the library, for sets whose `lib` is "base". `alone`: for timing, nothing else on the
 * shared Chrome and the screen's own frame rate. `query`: "flat" for share.mjs.
 */
export async function start({ name, base = ROOT, width, height, ratio = 1, alone = false, minutes = 10, query = "" }) {
  const from = resolve(base);
  const vite = await createServer({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    resolve: {
      dedupe: ["three"],
      alias: [
        { find: /^base-trees$/, replacement: join(from, "packages/trees/src/index.ts") },
        { find: /^base-scans$/, replacement: join(from, "packages/trees/src/scans.ts") },
        { find: /^webgpu-stage$/, replacement: join(ROOT, "packages/stage/src/index.ts") },
        { find: /^webgpu-trees$/, replacement: join(ROOT, "packages/trees/src/index.ts") },
        // (One three for both checkouts, whichever has its packages installed.)
        { find: /^three\/webgpu$/, replacement: join(three, "build/three.webgpu.js") },
        { find: /^three\/tsl$/, replacement: join(three, "build/three.tsl.js") },
        { find: /^three$/, replacement: join(three, "build/three.module.js") },
        { find: /^three\/addons\/(.*)$/, replacement: join(three, "examples/jsm/$1") },
      ],
    },
    optimizeDeps: { noDiscovery: true, include: [] },
    worker: { format: "es" },
    server: {
      port: 0,
      host: "127.0.0.1",
      hmr: false,
      watch: null,
      fs: { allow: [ROOT, from] },
      // (An isolated page has the finer clock.)
      headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
    },
  });
  await vite.listen();
  const args = alone ? { alone: true, vsync: true, args: ["--enable-webgpu-developer-features"] } : {};
  const page = await openPage({ name, width, height, scale: ratio, minutes, ...args });
  const call = (method, ...given) => page.evalJs(`return await window.flowers.${method}(...${JSON.stringify(given)})`, 400_000);
  return {
    call,
    errors: page.errors,
    async open() {
      await page.navigate(`http://127.0.0.1:${vite.httpServer.address().port}/packages/trees/tools/flowers/page.html?${query}`);
      for (let i = 0; i < 600; i++) {
        if (await page.evalJs("return window.__ready ?? null").catch(() => null)) return;
        if (page.errors.length) throw new Error(page.errors.join("\n"));
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error("the page was not ready within a minute");
    },
    async picture(file) {
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(data, "base64"));
    },
    async close() {
      if (page.errors.length) console.error([...new Set(page.errors)].slice(0, 8).join("\n"));
      await page.close();
      vite.httpServer.closeAllConnections?.();
      await Promise.race([vite.close(), new Promise((r) => setTimeout(r, 1500))]);
    },
  };
}
