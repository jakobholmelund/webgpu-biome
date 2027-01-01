// Two-wall package boundary check:
//   1. `src/` imports only `three` (`three/*`), `webgpu-clouds`, `webgpu-stage`, `webgpu-clusters`, `webgpu-trees`, `webgpu-grass`, `webgpu-rocks`, `webgpu-flora`, and itself. `src/take/`, an entry of its own, also `webgpu-rocks/scanned`: a host of biome alone does not get every scanned rock's pictures into its build.
//   2. `lab/` imports only `three` (`three/*`), the sister libraries, biome's two entries (`../src/index.ts`, `../src/take/index.ts`), and itself.
//   3. webgpu-biome's public face offers its own API, and of the libraries only the types that API names.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const LAB = join(ROOT, "lab");
/** The part with an entry of its own, `webgpu-biome/take`. */
const TAKE = join(SRC, "take");
const STUDIO = resolve(ROOT, "../../tooling/studio");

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
  spec === "three" ||
  spec.startsWith("three/") ||
  spec === "webgpu-clouds" ||
  spec === "webgpu-clouds/shaders" ||
  spec === "webgpu-stage" ||
  spec === "webgpu-clusters" ||
  spec === "webgpu-trees" ||
  spec === "webgpu-grass" ||
  spec === "webgpu-rocks" ||
  spec === "webgpu-flora";

/** A part a sister library offers under a name of its own (its package.json `exports`): the lab may use it as any host does. */
const isLibraryPart = (spec) => spec === "webgpu-rocks/scanned";

const isThree = (spec) => spec === "three" || spec.startsWith("three/");

test("src imports only three, sister packages, and itself, and the scanned rocks only where things are taken away", () => {
  const files = sources(SRC);
  assert.ok(files.length >= 6, "src has its modules");
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isAllowedExternalInSrc(spec) || (isLibraryPart(spec) && file.startsWith(TAKE + "/"))) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      assert.ok(to.startsWith(SRC + "/"), `${relative(ROOT, file)} imports ${spec} outside src`);
      assert.ok(file.startsWith(TAKE + "/") || !to.startsWith(TAKE + "/"), `${relative(ROOT, file)} imports ${spec}: biome itself does without webgpu-biome/take`);
    }
  }
});

test("lab reaches webgpu-biome only through its entries (and the libraries as themselves)", () => {
  const files = sources(LAB);
  assert.ok(files.length >= 1, "lab has its entry");
  let usesPackage = false;
  for (const file of files) {
    for (const spec of imports(file)) {
      if (isThree(spec) || isAllowedExternalInSrc(spec) || isLibraryPart(spec)) continue;
      assert.ok(spec.startsWith("."), `${relative(ROOT, file)} imports disallowed ${spec}`);
      const to = resolve(dirname(file), spec);
      if (to.startsWith(LAB + "/")) continue;
      if (to.startsWith(STUDIO + "/")) continue;
      assert.ok(
        [join(SRC, "index"), join(TAKE, "index")].includes(to.replace(/\.ts$/, "")),
        `${relative(ROOT, file)} imports ${spec}: lab may import only src/index.ts and src/take/index.ts`,
      );
      usesPackage = true;
    }
  }
  assert.ok(usesPackage, "lab imports src/index.ts");
});

// Biome does not pass the libraries' functions or catalogues on: a host that needs them installs the library,
// so biome's API changes only when biome changes. It does name the library types its own API uses.
/** Biome's own until the sky became webgpu-clouds. Whoever took them from biome still can. */
const MOVED = ["SKY_HDR_GAIN", "computeBeerShadowBasis", "computeSunDirection", "sampleSkyViewLutTsl"];

test("webgpu-biome exports no value of a library", async () => {
  const biome = { ...(await import("../src/index.ts")), ...(await import("../src/take/index.ts")) };
  for (const pkg of ["webgpu-clouds", "webgpu-stage", "webgpu-clusters", "webgpu-trees", "webgpu-grass", "webgpu-rocks", "webgpu-rocks/scanned", "webgpu-flora"]) {
    const lib = await import(pkg);
    const shared = Object.keys(lib).filter((name) => name in biome && biome[name] === lib[name] && !(pkg === "webgpu-clouds" && MOVED.includes(name)));
    assert.deepEqual(shared, [], `webgpu-biome re-exports ${pkg}'s ${shared.join(", ")}`);
  }
});

test("every library type biome's declarations name is exported by biome", () => {
  const of = (index) => new Set(
    [...readFileSync(index, "utf8").matchAll(/export type \{([^}]*)\} from "webgpu-[a-z/]+"/g)].flatMap((m) => m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0])),
  );
  const whole = of(join(SRC, "index.ts")), take = of(join(TAKE, "index.ts"));
  for (const file of sources(SRC)) {
    if (file.endsWith("index.ts")) continue;
    const exported = file.startsWith(TAKE + "/") ? take : whole;
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"webgpu-[a-z/]+"/g)) {
      for (const raw of m[1].split(",")) {
        const name = raw.trim();
        if (!name.startsWith("type ")) continue; // a value biome uses inside itself, not part of its API
        const typeName = name.slice(5).trim();
        // Named in an exported declaration of this file: `export interface ... typeName` or in a signature.
        const used = new RegExp(`export[^;{]*\\b${typeName}\\b|^\\s+(readonly\\s+)?\\w+\\??:[^;]*\\b${typeName}\\b`, "m").test(text);
        if (used) assert.ok(exported.has(typeName), `${relative(ROOT, file)} names ${typeName} in its API, which its index.ts does not export`);
      }
    }
  }
});
