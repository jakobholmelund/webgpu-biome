#!/usr/bin/env node
// Installs packed workspace libraries into a copy of an example, outside the workspace, and checks
// that an external app can type-check and build against them.
//
//   node tooling/consumer-check.mjs grass [--out <dir>]
//   node tooling/consumer-check.mjs grass-under-trees      (an example that composes several libraries)
//   node tooling/consumer-check.mjs biome                  (webgpu-biome alone; its four libraries come in
//                                                           as its dependencies, from their packs)
//   node tooling/consumer-check.mjs biome --libs-from-npm  (the same, with the libraries as published on npm)
//
// Steps: `pnpm pack` each library the example uses, copy examples/<example> to <out>/app, install the
// tarballs there (no workspace, no links), type-check, build under /consumer/<name>/, then check:
//   - each installed package is a real copy holding only its packed files, with no workspace paths;
//   - every package and the app resolve the same `three`, and the bundle holds one copy of it.
// Then serve it with:  cd <out>/app && BASE=/consumer/<package>/ pnpm preview --port 5180 --strictPort

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = {
  stage: { pkg: "webgpu-stage", dir: "packages/stage", example: null, assets: 0 },
  clusters: { pkg: "webgpu-clusters", dir: "packages/clusters", example: null, assets: 0, uses: ["stage"] },
  grass: { pkg: "webgpu-grass", dir: "packages/grass", example: "examples/grass-patch", assets: 0 },
  // Rocks ships 12 scan pictures (6 lithologies and moss, albedo and normal) that the build must emit.
  rocks: { pkg: "webgpu-rocks", dir: "packages/rocks", example: "examples/rock-on-slope", assets: 12 },
  // Flora ships its botanical atlas: one albedo and one normal picture.
  flora: { pkg: "webgpu-flora", dir: "packages/flora", example: "examples/ferns-on-a-bank", assets: 2 },
  // Trees names its photographs with a template literal (`../assets/bark/${id}.${map}.avif`), which a
  // bundler turns into a glob, so a build carries every bark and leaf picture (260), not just its own.
  trees: { pkg: "webgpu-trees", dir: "packages/trees", example: "examples/one-tree", assets: 260 },
  // Composition examples: several libraries in one app (each library's pictures, all emitted).
  "grass-under-trees": { pkgs: ["grass", "trees"], example: "examples/grass-under-trees", assets: 260 },
  "ferns-around-an-outcrop": { pkgs: ["rocks", "flora"], example: "examples/ferns-around-an-outcrop", assets: 14 },
  "woodland-by-hand": { pkgs: ["grass", "trees", "rocks", "flora"], example: "examples/woodland-by-hand", assets: 274 },
  // Biome: the app installs webgpu-biome only. Its libraries are its dependencies, packed with it (and pinned
  // to the packs with overrides) unless --libs-from-npm, when they are the versions on npm. Biome ships no
  // pictures of its own; the build carries its libraries' (trees 260, rocks 12, flora 2).
  biome: { pkg: "webgpu-biome", dir: "packages/biome", example: "examples/woodland-by-recipe", assets: 274, uses: ["stage", "clusters", "grass", "trees", "rocks", "flora"] },
};
TARGETS["woodland-by-recipe"] = TARGETS.biome;
/** The libraries a target installs directly: itself, or the ones it composes. */
const libsOf = (t) => (t.pkgs ? t.pkgs.map((k) => TARGETS[k]) : [t]);
/** The libraries a target's packages bring in as their own dependencies. */
const usedOf = (t) => (t.uses ?? []).map((k) => TARGETS[k]);
const LIBS_FROM_NPM = process.argv.includes("--libs-from-npm");
const KEEP_OUT = process.argv.includes("--keep");

const name = process.argv[2];
const target = TARGETS[name];
if (!target) {
  process.stderr.write(`usage: consumer-check.mjs <${Object.keys(TARGETS).join("|")}> [--out <dir>] [--keep]\n`);
  process.exit(2);
}
const outFlag = process.argv.indexOf("--out");
const explicitOut = outFlag > 0;
const out = explicitOut ? resolve(process.argv[outFlag + 1]) : mkdtempSync(join(tmpdir(), `consumer-${name}-`));
if (out.startsWith(ROOT + "/")) {
  process.stderr.write(`--out must be outside the workspace (${ROOT})\n`);
  process.exit(2);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const run = (cmd, args, cwd, env = {}) => {
  process.stdout.write(`\n$ ${cmd} ${args.join(" ")}   (in ${cwd})\n`);
  return execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ...env }, encoding: "utf8" });
};
const failures = [];
const check = (ok, what) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${what}\n`);
  if (!ok) failures.push(what);
};

// 1. Pack each library the example uses.
const packs = join(out, "packs");
mkdirSync(packs);
const libs = libsOf(target);
const used = usedOf(target);
const tarballs = {};
for (const lib of LIBS_FROM_NPM ? libs : [...libs, ...used]) {
  const before = new Set(readdirSync(packs));
  run("pnpm", ["pack", "--pack-destination", packs], join(ROOT, lib.dir));
  tarballs[lib.pkg] = readdirSync(packs).find((f) => f.endsWith(".tgz") && !before.has(f));
  check(Boolean(tarballs[lib.pkg]), `packed ${lib.pkg} (${tarballs[lib.pkg]})`);
}

// 2. Copy the example (or synthesize a minimal consumer app for headless libraries like webgpu-stage) and point it at the tarball.
const app = join(out, "app");
if (target.example) {
  cpSync(join(ROOT, target.example), app, {
    recursive: true,
    filter: (src) => !/\/(node_modules|dist)(\/|$)/.test(src),
  });
} else {
  mkdirSync(join(app, "src"), { recursive: true });
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify(
      {
        name: `${name}-consumer-check`,
        private: true,
        version: "0.0.0",
        type: "module",
        scripts: { build: "vite build", typecheck: "tsc --noEmit" },
        dependencies: { three: "^0.187.0", [target.pkg]: "^0.1.0" },
        devDependencies: { "@types/three": "^0.187.0", typescript: "^7.0.2", vite: "^8.3.7" },
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          lib: ["ES2022", "DOM", "DOM.Iterable"],
          strict: true,
          skipLibCheck: true,
          noEmit: true,
        },
        include: ["src"],
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    join(app, "vite.config.ts"),
    'import { defineConfig } from "vite";\nexport default defineConfig({ base: process.env.BASE ?? "./", resolve: { dedupe: ["three"] }, build: { target: "es2022" } });\n',
  );
  writeFileSync(join(app, "index.html"), '<!doctype html><meta charset="utf-8"><script type="module" src="/src/main.ts"></script>\n');
  writeFileSync(
    join(app, "src", "main.ts"),
    name === "clusters"
      ? `import * as THREE from "three/webgpu";\nimport { ClusterRenderer, buildProceduralUnitRockCmesh } from "${target.pkg}";\nconst cmesh = buildProceduralUnitRockCmesh();\nconst cam = new THREE.PerspectiveCamera();\nconsole.log(THREE.REVISION, cam.isPerspectiveCamera, ClusterRenderer.name, cmesh.header.clusterCount);\n`
      : `import * as THREE from "three/webgpu";\nimport { EARLY_LIGHT, PARK_DEFAULT_LOOK, buildTslSky, createTslAtmosphere, resolveLook } from "${target.pkg}";\nconst atmo = createTslAtmosphere({ look: resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT) });\nconst sky = buildTslSky(atmo);\nconsole.log(THREE.REVISION, sky.name);\n`,
  );
}
const manifestPath = join(app, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
for (const lib of libs) manifest.dependencies[lib.pkg] = `file:../packs/${tarballs[lib.pkg]}`;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
// The app's own pnpm settings, for every pnpm command run in it: versions published today are allowed (pnpm's
// minimum release age would otherwise refuse a library released the same day as the check), and a dependency
// of a dependency (biome's libraries) is pinned to its pack by an override.
let settings = "minimumReleaseAge: 0\n";
if (used.length && !LIBS_FROM_NPM) settings += `overrides:\n${used.map((lib) => `  ${lib.pkg}: file:${join(packs, tarballs[lib.pkg])}`).join("\n")}\n`;
writeFileSync(join(app, "pnpm-workspace.yaml"), settings);

// 3. Install, type-check, build under a subdirectory.
run("pnpm", ["install", "--config.confirmModulesPurge=false"], app);
run("pnpm", ["run", "typecheck"], app);
const base = `/consumer/${name}/`;
run("pnpm", ["run", "build"], app, { BASE: base });

// 4. Inspect what was installed and built, library by library.
const contents = (p, installed) => {
  const text = readFileSync(p, "latin1");
  if (p !== join(installed, "package.json")) return text;
  const { repository: _repository, homepage: _homepage, ...rest } = JSON.parse(text);
  return JSON.stringify(rest);
};
const grep = (dir, needle, installed) => {
  const hits = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (contents(p, installed).includes(needle)) hits.push(p);
    }
  };
  walk(dir);
  return hits;
};
const appThree = realpathSync(join(app, "node_modules", "three"));
const installedDirs = {};
for (const lib of libs) installedDirs[lib.pkg] = realpathSync(join(app, "node_modules", lib.pkg));
// (Not the app's own dependencies: found beside the package that depends on them, as pnpm lays them out.)
for (const lib of used) installedDirs[lib.pkg] = realpathSync(join(installedDirs[libs[0].pkg], "..", lib.pkg));
for (const lib of [...libs, ...used]) {
  const installed = installedDirs[lib.pkg];
  check(!installed.startsWith(ROOT), `installed ${lib.pkg} is outside the workspace (${installed})`);
  if (used.includes(lib)) {
    const version = JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).version;
    const from = installed.includes("+packs+") || installed.includes("file+") ? "its pack" : "npm";
    check(LIBS_FROM_NPM ? from === "npm" : from === "its pack", `${lib.pkg} ${version} came from ${from}`);
  }
  check(lstatSync(join(installed, "package.json")).isFile() && !existsSync(join(installed, "src")), `installed ${lib.pkg} holds its packed files only (no src/)`);
  const installedManifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  check(JSON.stringify(installedManifest.exports).includes("./lib/index.js"), `installed ${lib.pkg}'s exports point at lib/`);
  // (The manifest may name its folder in the repository on purpose, `repository.directory` and `homepage`:
  // links for people, not paths the package resolves. Everything else is scanned.)
  for (const needle of [ROOT, lib.dir, "workspace:"]) {
    const hits = [...grep(installed, needle, installed), ...grep(join(app, "dist"), needle, installed)];
    check(hits.length === 0, `no "${needle}" in ${lib.pkg} or the build${hits.length ? `: ${hits.slice(0, 3).join(", ")}` : ""}`);
  }
  const pkgThree = realpathSync(join(installed, "..", "three"));
  check(appThree === pkgThree, `${lib.pkg} and the app resolve one three (${appThree})`);
}
const bundles = readdirSync(join(app, "dist", "assets")).filter((f) => f.endsWith(".js"));
// three's core warns about duplicate copies with this message, so each bundled copy carries it once.
const copies = bundles.reduce((n, f) => n + (readFileSync(join(app, "dist", "assets", f), "utf8").match(/Multiple instances of Three\.js being imported/g) ?? []).length, 0);
check(copies === 1, `the build holds one copy of three (${copies} found)`);
const emitted = readdirSync(join(app, "dist", "assets")).filter((f) => /\.(avif|png|jpe?g|webp|ktx2)$/.test(f));
check(emitted.length === target.assets, `the build emits the libraries' ${target.assets} runtime assets (${emitted.length} found)`);
const html = readFileSync(join(app, "dist", "index.html"), "utf8");
check(html.includes(`${base}assets/`), `the build loads its assets from ${base}`);

process.stdout.write(`\n${failures.length ? `${failures.length} check(s) failed` : "all checks passed"}\n`);
if (failures.length > 0 || explicitOut || KEEP_OUT) {
  process.stdout.write(`app: ${app}\nserve: cd ${app} && BASE=${base} pnpm preview --port 5180 --strictPort  →  http://localhost:5180${base}\n`);
} else {
  rmSync(out, { recursive: true, force: true });
}
process.exit(failures.length ? 1 : 0);
