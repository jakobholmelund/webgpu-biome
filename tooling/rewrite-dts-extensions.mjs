#!/usr/bin/env node
// Rewrites relative `.ts` module specifiers to `.js` in emitted declaration files.
//
// The packages import their own modules as `./x.ts`. `tsc --rewriteRelativeImportExtensions` fixes the
// emitted JavaScript but leaves declarations pointing at `./x.ts`, which a consumer's TypeScript may
// reject or fail to resolve once only `x.js` and `x.d.ts` are installed.
//
//   node tooling/rewrite-dts-extensions.mjs <outDir>

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) {
  process.stderr.write("usage: rewrite-dts-extensions.mjs <outDir>\n");
  process.exit(2);
}

// `from "./a.ts"`, `import("./a.ts")`, and `declare module "./a.ts"`, with relative paths only.
const SPECIFIER = /((?:from|import\(|module)\s*["'])(\.{1,2}\/[^"']+?)\.ts(["'])/g;

let files = 0;
let rewrites = 0;
const walk = (d) => {
  for (const entry of readdirSync(d, { withFileTypes: true })) {
    const path = join(d, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name.endsWith(".d.ts")) {
      const src = readFileSync(path, "utf8");
      let n = 0;
      const out = src.replace(SPECIFIER, (_m, head, spec, tail) => {
        n++;
        return `${head}${spec}.js${tail}`;
      });
      if (n) writeFileSync(path, out);
      files++;
      rewrites += n;
    }
  }
};
walk(dir);
process.stdout.write(`rewrote ${rewrites} specifiers in ${files} declaration files under ${dir}\n`);
