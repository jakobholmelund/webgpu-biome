#!/usr/bin/env node
// Points a built library's workers at their built modules: the source names each `new URL("./x.ts", import.meta.url)` (as a
// bundler and the lab's dev server want it), which tsc's `rewriteRelativeImportExtensions` leaves as it is, so the built
// library would ask for a file that is not there.
//
//   node tooling/lib-worker-urls.mjs <lib> <how many workers it has>     (a package's build:lib runs it)

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const [dir = "lib", expected] = process.argv.slice(2);
let count = 0;
for (const name of readdirSync(dir, { recursive: true })) {
  if (!name.endsWith(".js")) continue;
  const file = join(dir, name), text = readFileSync(file, "utf8");
  const next = text.replace(/new URL\((["'])(\.{1,2}\/[^"']+)\.ts\1, import\.meta\.url\)/g, (_, quote, at) => {
    if (!existsSync(resolve(dirname(file), `${at}.js`))) { console.error(`${file}: its worker ${at}.js was not built`); process.exit(1); }
    count++;
    console.log(`${file}: its worker is ${at}.js`);
    return `new URL(${quote}${at}.js${quote}, import.meta.url)`;
  });
  if (next !== text) writeFileSync(file, next);
}
if (expected !== undefined && count !== Number(expected)) { console.error(`${dir}: ${count} workers, ${expected} expected`); process.exit(1); }
