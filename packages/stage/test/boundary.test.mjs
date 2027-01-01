// Package boundary check: `webgpu-stage` `src/` imports only `three/webgpu`, `three/tsl`, `three/addons/*`, `webgpu-clouds`, and itself.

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

const sources = (dir) =>
  readdirSync(dir, { recursive: true })
    .filter((f) => /\.(ts|mjs|js)$/.test(f))
    .map((f) => join(dir, f));

const isAllowedExternal = (spec) =>
  spec === "three/webgpu" || spec === "three/tsl" || spec === "webgpu-clouds" || spec.startsWith("three/addons/");

test("src imports only three/webgpu, three/tsl, three/addons/*, webgpu-clouds, and itself (no bare three)", () => {
  const files = sources(SRC);
  assert.ok(files.length >= 7, "src has its stage modules");
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isAllowedExternal(spec)) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      assert.ok(to.startsWith(SRC + "/"), `${relative(ROOT, file)} imports ${spec} outside src`);
    }
  }
});
