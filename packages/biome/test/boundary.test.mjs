// Two-wall package boundary check:
//   1. `src/` imports only `three` (`three/*`), `webgpu-trees`, `webgpu-grass`, and itself.
//   2. `lab/` imports only `three` (`three/*`), `../src/index.ts`, and itself.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const FLORA = join(SRC, "flora");
const ROCKS = join(SRC, "rocks");
const LAB = join(ROOT, "lab");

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

const isAllowedExternalInSrc = (spec) =>
  spec === "three" || spec.startsWith("three/") || spec === "webgpu-trees" || spec === "webgpu-grass";

const isThree = (spec) => spec === "three" || spec.startsWith("three/");

test("src imports only three, sister packages, and itself", () => {
  const files = sources(SRC);
  assert.ok(files.length >= 6, "src has its modules");
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isAllowedExternalInSrc(spec)) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      assert.ok(to.startsWith(SRC + "/"), `${relative(ROOT, file)} imports ${spec} outside src`);
    }
  }
});

test("src/flora imports only three and itself", () => {
  const files = sources(FLORA);
  assert.ok(files.length >= 5, "src/flora has its modules");
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isThree(spec)) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      assert.ok(to.startsWith(FLORA + "/"), `${relative(ROOT, file)} imports ${spec} outside src/flora`);
    }
  }
});

test("src/rocks imports only three and itself", () => {
  const files = sources(ROCKS);
  assert.ok(files.length >= 5, "src/rocks has its modules");
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isThree(spec)) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      assert.ok(to.startsWith(ROCKS + "/"), `${relative(ROOT, file)} imports ${spec} outside src/rocks`);
    }
  }
});

test("lab reaches webgpu-biome only through src/index.ts", () => {
  const files = sources(LAB);
  assert.ok(files.length >= 1, "lab has its entry");
  let usesPackage = false;
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isThree(spec)) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      if (to.startsWith(LAB + "/")) continue;
      assert.equal(
        to.replace(/\.ts$/, ""),
        join(SRC, "index"),
        `${relative(ROOT, file)} imports ${spec}: lab may import only src/index.ts`,
      );
      usesPackage = true;
    }
  }
  assert.ok(usesPackage, "lab imports src/index.ts");
});
