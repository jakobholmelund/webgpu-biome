#!/usr/bin/env node
// Points the built library's worker at its built module: src/workers.ts names it `./growWorker.ts` in a
// `new URL(…, import.meta.url)` (as a bundler and the lab's dev server want it), which tsc's
// `rewriteRelativeImportExtensions` leaves as it is, so lib/workers.js would ask for a file that is not there.
//
//   node tools/lib-worker-url.mjs lib     (pnpm build:lib runs it)

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "lib";
const file = join(dir, "workers.js");
const text = readFileSync(file, "utf8");
const from = 'new URL("./growWorker.ts", import.meta.url)';
const count = text.split(from).length - 1;
if (count !== 1) {
  console.error(`${file}: expected the worker's URL once, found it ${count} times`);
  process.exit(1);
}
writeFileSync(file, text.replace(from, 'new URL("./growWorker.js", import.meta.url)'));
console.log(`${file}: the worker is ./growWorker.js`);
