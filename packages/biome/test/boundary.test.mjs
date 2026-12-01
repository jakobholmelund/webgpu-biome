// Two-wall package boundary check:
//   1. `src/` imports only `three` (`three/*`), `webgpu-trees`, `webgpu-grass`, `webgpu-rocks`, `webgpu-flora`, and itself.
//   2. `lab/` imports only `three` (`three/*`), `../src/index.ts`, and itself.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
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
  spec === "three" || spec.startsWith("three/") || spec === "webgpu-trees" || spec === "webgpu-grass" || spec === "webgpu-rocks" || spec === "webgpu-flora";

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

// Exports of the extracted packages that were never webgpu-biome's: never re-exported before the split,
// or added to the package after it. Import them from the package.
const NEVER_FORWARDED = {
  "webgpu-rocks": ["acquireRockScanArrays", "packRocks", "readRock", "ROCK_LITHOLOGY_LAYERS", "ROCK_SPECIES_RULES", "checkRockSpecies", "parseRockSpecies"],
  "webgpu-flora": [
    "FLORA_SPECIES_RULES",
    "checkFloraSpecies",
    "parseFloraSpecies",
    "packFlora",
    "readFlora",
    "makeTurfSuppressionGrid",
    "stampTurfSuppression",
    "makeArchetypeGeometry",
    "makeBracketGeometry",
    "makeCushionGeometry",
    "makeDeadwoodGeometry",
    "makeEpiphyteGeometry",
    "makeForbGeometry",
    "makeFungiGeometry",
    "makeRosetteGeometry",
  ],
};

for (const pkg of ["webgpu-rocks", "webgpu-flora"]) {
  test(`webgpu-biome still exports the ${pkg} API it had before ${pkg} was its own package`, async () => {
    const lib = await import(pkg);
    const biome = await import("../src/index.ts");
    for (const name of Object.keys(lib).filter((n) => !NEVER_FORWARDED[pkg].includes(n))) {
      assert.ok(name in biome, `webgpu-biome no longer exports ${name}`);
      assert.equal(biome[name], lib[name], `webgpu-biome's ${name} is not ${pkg}'s ${name}`);
    }
  });
}
