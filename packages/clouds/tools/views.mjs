#!/usr/bin/env node
// Pictures of the lab page, one for each question mark:  node tools/views.mjs <folder> "name?mode=layer&cover=0.4" …

import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { openPage } from "../../../tooling/browser.mjs";

const [out, ...views] = process.argv.slice(2);
if (!out || !views.length) { console.error('say a folder and views: "name?mode=layer&cover=0.4"'); process.exit(2); }
mkdirSync(resolve(out), { recursive: true });
const vite = await createServer({ root: resolve(import.meta.dirname, ".."), logLevel: "error", cacheDir: `node_modules/.vite-tools/${process.pid}`, server: { port: 0, host: "127.0.0.1", hmr: false } });
await vite.listen();
const page = await openPage({ name: "clouds views", width: 1280, height: 720, minutes: 5 });
let bad = 0;
page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") { bad++; console.log(p.args.map((a) => a.value ?? a.description).join(" ").slice(0, 1200)); } });
page.on("Runtime.exceptionThrown", (p) => { bad++; console.log((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 1200)); });
try {
  for (const view of views) {
    const [name, ask] = view.split("?");
    await page.send("Page.navigate", { url: `${vite.resolvedUrls.local[0]}lab/${ask.startsWith("flight") ? "flight.html" : ""}?still&${ask}` });
    let ready = false;
    for (let i = 0; i < 300 && !ready; i++) {
      const { result } = await page.send("Runtime.evaluate", { expression: "window.ready === true || (!!document.querySelector('vite-error-overlay') && 'broken')" }).catch(() => ({ result: {} }));
      if (result.value === "broken") break;
      ready = result.value === true;
      if (!ready) await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) { bad++; console.log(`${name}: the page never got ready`); }
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(resolve(out), `${name}.png`), Buffer.from(data, "base64"));
  }
} finally { await page.close(); await Promise.race([vite.close(), new Promise((r) => setTimeout(r, 1500))]); rmSync(vite.config.cacheDir, { recursive: true, force: true }); }
console.log(bad ? `${bad} complaints` : `${views.length} pictures, no complaint`);
process.exit(bad ? 1 : 0);
