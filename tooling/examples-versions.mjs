#!/usr/bin/env node
// Which library versions the examples ask for. A reader copies an example's folder and runs `pnpm install`, so each
// `webgpu-*` range in examples/*/package.json has to be this repository's version of that library, `^0.5.8` for 0.5.8:
// the example is written against that code. An example may also ask for exactly that version, `0.5.8`: the grove does, whose
// baked trees are for one version of webgpu-trees. (Between raising a version and publishing it, npm does not have it yet and
// the example installs only through `pnpm consumer:<name>`.)
//
//   node tooling/examples-versions.mjs           list the ranges that differ, and fail if there are any
//   node tooling/examples-versions.mjs --write   set them (after raising a package's version)

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

/** The ranges that are not the package's version, or `^` and that: `{ example, file, library, asks, wants }`. */
export function staleRanges(root = ROOT) {
  const versions = Object.fromEntries(readdirSync(join(root, "packages")).map((dir) => read(join(root, "packages", dir, "package.json"))).map((p) => [p.name, p.version]));
  return readdirSync(join(root, "examples")).flatMap((example) => {
    const file = join(root, "examples", example, "package.json");
    const { dependencies = {} } = read(file);
    return Object.entries(dependencies)
      .filter(([library, asks]) => library.startsWith("webgpu-") && asks.replace(/^\^/, "") !== versions[library])
      .map(([library, asks]) => ({ example, file, library, asks, wants: versions[library] ? `${/^\d/.test(asks) ? "" : "^"}${versions[library]}` : null }));
  });
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const stale = staleRanges();
  const write = process.argv.includes("--write");
  for (const { example, file, library, asks, wants } of stale) {
    if (write && wants) writeFileSync(file, readFileSync(file, "utf8").replace(`"${library}": "${asks}"`, `"${library}": "${wants}"`));
    console.log(`${example}: ${library} ${asks} ${write && wants ? "→" : "should be"} ${wants ?? "a library of this repository"}`);
  }
  if (stale.length === 0) console.log("every example asks for the libraries' present versions");
  else if (staleRanges().length > 0) {
    if (!write) console.log("\nSet them with `pnpm examples:versions --write`.");
    process.exit(1);
  }
}
