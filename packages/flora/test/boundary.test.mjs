// Package boundary: `src/` imports only `three` (`three/*`) and its own modules, so webgpu-flora
// installs and runs with no other package from this workspace.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");

function imports(file) {
  const text = readFileSync(file, "utf8");
  const found = [
    ...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s+["']([^"']+)["']/g),
    ...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ...text.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g),
  ];
  return found.map((m) => m[1]);
}

test("src imports only three and itself", () => {
  const files = readdirSync(SRC, { recursive: true })
    .filter((f) => /\.(ts|mjs|js)$/.test(f))
    .map((f) => join(SRC, f));
  assert.ok(files.length >= 5, "src has its modules");
  for (const file of files) {
    for (const spec of imports(file)) {
      if (spec === "three" || spec.startsWith("three/")) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      assert.ok(to.startsWith(SRC + "/"), `${relative(ROOT, file)} imports ${spec} outside src`);
    }
  }
});

test("package.json declares no runtime dependencies besides its three peer", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  assert.ok(pkg.peerDependencies?.three, "three is a peer");
});
