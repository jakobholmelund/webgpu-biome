#!/usr/bin/env node
// Installs packed workspace libraries into a copy of an example, outside the workspace, and checks
// that an external app can type-check and build against them.
//
//   node tooling/consumer-check.mjs grass [--out <dir>]
//   node tooling/consumer-check.mjs grass-under-trees      (an example that composes several libraries)
//   node tooling/consumer-check.mjs biome                  (webgpu-biome alone; its seven libraries come in
//                                                           as its dependencies, from their packs)
//   node tooling/consumer-check.mjs biome --libs-from-npm  (the same, with the libraries as published on npm)
//   node tooling/consumer-check.mjs trees --as-written     (nothing packed: the example with the version ranges
//                                                           it names, from npm)
//
// Every install here also takes versions published today. pnpm's own default is to prefer versions at least a day old
// (`minimumReleaseAge`, 1440 minutes), so on release day a reader's `pnpm install` may choose otherwise than --as-written.
//
// Steps: `pnpm pack` each library the example uses, copy examples/<example> to <out>/app, install the
// tarballs there (no workspace, no links), type-check, build under /consumer/<name>/, then check:
//   - each installed package is a real copy holding only its packed files, with no workspace paths;
//   - every package and the app resolve the same `three`, and the bundle holds one copy of it;
//   - every file a library keeps beside its code in the repository (pictures, meshes) is in its pack, byte for byte;
//   - every picture the installed packages ship is in the build, byte for byte, and no other picture is;
//   - the build found every file that the code names.
// Then serve it with:  cd <out>/app && BASE=/consumer/<package>/ pnpm preview --port 5180 --strictPort

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = {
  clouds: { pkg: "webgpu-clouds", dir: "packages/clouds", example: "examples/clouds-and-sky" },
  stage: { pkg: "webgpu-stage", dir: "packages/stage", example: null, uses: ["clouds"] },
  clusters: { pkg: "webgpu-clusters", dir: "packages/clusters", example: null, uses: ["stage", "clouds"] },
  grass: { pkg: "webgpu-grass", dir: "packages/grass", example: "examples/grass-patch" },
  rocks: { pkg: "webgpu-rocks", dir: "packages/rocks", example: "examples/rock-on-slope" },
  flora: { pkg: "webgpu-flora", dir: "packages/flora", example: "examples/ferns-on-a-bank" },
  trees: { pkg: "webgpu-trees", dir: "packages/trees", example: "examples/one-tree" },
  // Composition examples: several libraries in one app.
  "grass-under-trees": { pkgs: ["grass", "trees"], example: "examples/grass-under-trees" },
  "ferns-around-an-outcrop": { pkgs: ["rocks", "flora"], example: "examples/ferns-around-an-outcrop" },
  "woodland-by-hand": { pkgs: ["grass", "trees", "rocks", "flora"], example: "examples/woodland-by-hand" },
  // Biome: the app installs webgpu-biome only. Its libraries are its dependencies, packed with it (and pinned
  // to the packs with overrides) unless --libs-from-npm, when they are the versions on npm.
  biome: { pkg: "webgpu-biome", dir: "packages/biome", example: "examples/woodland-by-recipe", uses: ["clouds", "stage", "clusters", "grass", "trees", "rocks", "flora"] },
  // The starter: all of them at once, in an app that names each. (Biome first: the clusters are found beside it.)
  grove: { pkgs: ["biome", "stage", "grass", "trees", "rocks", "flora"], example: "examples/grove", uses: ["clouds", "clusters"] },
};
TARGETS["woodland-by-recipe"] = TARGETS.biome;
TARGETS["clouds-and-sky"] = TARGETS.clouds;
/** The libraries a target installs directly: itself, or the ones it composes. */
const libsOf = (t) => (t.pkgs ? t.pkgs.map((k) => TARGETS[k]) : [t]);
/** The libraries a target's packages bring in as their own dependencies. */
const usedOf = (t) => (t.uses ?? []).map((k) => TARGETS[k]);
const AS_WRITTEN = process.argv.includes("--as-written");
const LIBS_FROM_NPM = AS_WRITTEN || process.argv.includes("--libs-from-npm");
const KEEP_OUT = process.argv.includes("--keep");

const name = process.argv[2];
const target = TARGETS[name];
if (!target) {
  process.stderr.write(`usage: consumer-check.mjs <${Object.keys(TARGETS).join("|")}> [--out <dir>] [--keep] [--libs-from-npm] [--as-written]\n`);
  process.exit(2);
}
if (AS_WRITTEN && !target.example) {
  process.stderr.write(`--as-written installs an example with its own version ranges, and ${name} has none\n`);
  process.exit(2);
}
const outFlag = process.argv.indexOf("--out");
const explicitOut = outFlag > 0;
const out = explicitOut ? resolve(process.argv[outFlag + 1]) : realpathSync(mkdtempSync(join(tmpdir(), `consumer-${name}-`)));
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

// 1. Pack each library the example uses (none with --as-written: it takes them all from npm).
const packs = join(out, "packs");
mkdirSync(packs);
const libs = libsOf(target);
const used = usedOf(target);
const tarballs = {};
for (const lib of AS_WRITTEN ? [] : LIBS_FROM_NPM ? libs : [...libs, ...used]) {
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
    name === "clouds"
      ? `import * as THREE from "three/webgpu";\nimport { CLEAR_DAY, type CloudLayer, addSky, computeSunDirection, createCloudLayer, createSky, createVolumetricSky, createWeather, lightOf, skyOf } from "${target.pkg}";\nimport { evaluateHGDraine } from "${target.pkg}/shaders";\nconst sky = createVolumetricSky({ form: "domes" });\nconst scene = new THREE.Scene();\nscene.add(sky.mesh);\nconst w = createWeather("fair");\nconst p = skyOf({ day: 172, hour: 17, latitude: 51.5 });\nconst l = lightOf({ sun: p.sun, moon: p.moon });\nconst layerOf = (device: GPUDevice): CloudLayer => createCloudLayer({ device, origin: [0, 2, 0], form: "domes" });\nconsole.log(THREE.REVISION, CLEAR_DAY, computeSunDirection(12, 48), evaluateHGDraine, layerOf, addSky, createSky, w, l);\n`
      : name === "clusters"
      ? `import * as THREE from "three/webgpu";\nimport { ClusterRenderer, buildProceduralUnitRockCmesh } from "${target.pkg}";\nconst cmesh = buildProceduralUnitRockCmesh();\nconst cam = new THREE.PerspectiveCamera();\nconsole.log(THREE.REVISION, cam.isPerspectiveCamera, ClusterRenderer.name, cmesh.header.clusterCount);\n`
      : `import * as THREE from "three/webgpu";\nimport { EARLY_LIGHT, PARK_DEFAULT_LOOK, buildTslSky, createTslAtmosphere, resolveLook } from "${target.pkg}";\nconst atmo = createTslAtmosphere({ look: resolveLook(PARK_DEFAULT_LOOK, EARLY_LIGHT) });\nconst sky = buildTslSky(atmo);\nconsole.log(THREE.REVISION, sky.name);\n`,
  );
}
const manifestPath = join(app, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (!AS_WRITTEN) for (const lib of libs) manifest.dependencies[lib.pkg] = `file:../packs/${tarballs[lib.pkg]}`;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
// The app's own pnpm settings, for every pnpm command run in it: versions published today are allowed (a library may
// be released the same day as the check), and a dependency
// of a dependency (biome's libraries) is pinned to its pack by an override.
let settings = "minimumReleaseAge: 0\n";
// (And the app's own, where it takes both biome and its libraries: or there would be two of each.)
const pinned = target.pkgs ? [...libs, ...used] : used;
if (used.length && !LIBS_FROM_NPM) settings += `overrides:\n${pinned.map((lib) => `  ${lib.pkg}: file:${join(packs, tarballs[lib.pkg])}`).join("\n")}\n`;
writeFileSync(join(app, "pnpm-workspace.yaml"), settings);

// 3. Install, type-check, build under a subdirectory.
run("pnpm", ["install", "--config.confirmModulesPurge=false"], app);
run("pnpm", ["run", "typecheck"], app);
const base = `/consumer/${name}/`;
process.stdout.write(`\n$ pnpm run build   (in ${app})\n`);
const built = spawnSync("pnpm", ["run", "build"], { cwd: app, env: { ...process.env, BASE: base, NO_COLOR: "1" }, encoding: "utf8", maxBuffer: 64e6 });
process.stdout.write(built.stderr);
if (built.status !== 0) {
  process.stdout.write(built.stdout);
  throw new Error("the build failed");
}
// (Vite builds on without a file that is not there, and only says so.)
const missing = [...new Set(`${built.stdout}\n${built.stderr}`.split("\n").filter((l) => /doesn't exist at build time/.test(l)).map((l) => l.trim()))];
check(missing.length === 0, `the build found every file the code names${missing.length ? `, but for ${missing.length}: ${missing.slice(0, 3).join(" | ")}` : ""}`);

// 4. Inspect what was installed and built, library by library.
const filesUnder = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
/** A file's text; of the package's own manifest, without the links for people that name its folder on GitHub. */
const contents = (p, installed) => {
  const text = readFileSync(p, "latin1");
  if (p !== join(installed, "package.json")) return text;
  const { repository: _repository, homepage: _homepage, ...rest } = JSON.parse(text);
  return JSON.stringify(rest);
};
/** The files under `dir` whose text passes `test(text, file)`. */
const find = (dir, test, installed) => filesUnder(dir).filter((p) => test(contents(p, installed), p));
const appThree = realpathSync(join(app, "node_modules", "three"));
const installedDirs = {};
for (const lib of libs) installedDirs[lib.pkg] = realpathSync(join(app, "node_modules", lib.pkg));
// (Not the app's own dependencies: found beside the package that depends on them, as pnpm lays them out.)
for (const lib of used) {
  const beside = Object.values(installedDirs).map((dir) => join(dir, "..", lib.pkg));
  installedDirs[lib.pkg] = realpathSync(beside.find((dir) => existsSync(dir)) ?? beside[0]);
}
for (const lib of [...libs, ...used]) {
  const installed = installedDirs[lib.pkg];
  check(!installed.startsWith(ROOT), `installed ${lib.pkg} is outside the workspace (${installed})`);
  if (AS_WRITTEN || used.includes(lib)) {
    const version = JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).version;
    const from = installed.includes("+packs+") || installed.includes("file+") ? "its pack" : "npm";
    check(LIBS_FROM_NPM ? from === "npm" : from === "its pack", `${lib.pkg} ${version} came from ${from}`);
  }
  check(lstatSync(join(installed, "package.json")).isFile() && !existsSync(join(installed, "src")), `installed ${lib.pkg} holds its packed files only (no src/)`);
  const installedManifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  check(JSON.stringify(installedManifest.exports).includes("./lib/index.js"), `installed ${lib.pkg}'s exports point at lib/`);
  const inBoth = (test) => [...find(installed, test, installed), ...find(join(app, "dist"), test, installed)];
  const report = (hits, what) => check(hits.length === 0, `no ${what} in ${lib.pkg} or the build${hits.length ? `: ${hits.slice(0, 3).join(", ")}` : ""}`);
  report(inBoth((text) => text.includes(ROOT)), `path on this machine ("${ROOT}")`);
  report(inBoth((text) => text.includes("workspace:")), 'unresolved "workspace:" range');
  // Code must not load anything by its place in the repository. That is a quoted path; the package's documents
  // and comments (a shader's among them, which stay in the build) may say where in the repository a thing is.
  const loadsFrom = new RegExp(`["'\`][^"'\`\\s]*${lib.dir}/[^"'\`\\s]*["'\`]`);
  report(inBoth((text, file) => !/\.(md|map)$/.test(file) && loadsFrom.test(text)), `path into ${lib.dir}/`);
  if (tarballs[lib.pkg]) {
    const held = new Set(filesUnder(installed).map(hash));
    const beside = ["src", "assets"].map((d) => join(ROOT, lib.dir, d)).filter((d) => existsSync(d)).flatMap(filesUnder).filter((p) => !/\.(ts|md)$|\/\.[^/]*$/.test(p));
    const left = beside.filter((p) => !held.has(hash(p))).map((p) => p.slice(ROOT.length + 1));
    check(left.length === 0, `${lib.pkg}'s pack holds the ${beside.length} files beside its code${left.length ? `, but for ${left.length}: ${left.slice(0, 3).join(", ")}` : ""}`);
  }
  const pkgThree = realpathSync(join(installed, "..", "three"));
  check(appThree === pkgThree, `${lib.pkg} and the app resolve one three (${appThree})`);
}
const bundles = readdirSync(join(app, "dist", "assets")).filter((f) => f.endsWith(".js"));
// three's core warns about duplicate copies with this message, so each bundled copy carries it once.
const copies = bundles.reduce((n, f) => n + (readFileSync(join(app, "dist", "assets", f), "utf8").match(/Multiple instances of Three\.js being imported/g) ?? []).length, 0);
check(copies === 1, `the build holds one copy of three (${copies} found)`);

// The pictures: each library names its own with `new URL("./assets/…", import.meta.url)`, so a bundler carries every one,
// needed by the page or not. What to expect is read from the installed packages. Vite writes a picture under 4 KiB into
// the code instead of a file (`assetsInlineLimit`), so there it is looked for in the bundle.
const isPicture = (p) => /\.(avif|png|jpe?g|webp|ktx2)$/.test(p);
const appSource = filesUnder(join(app, "src")).map((p) => readFileSync(p, "utf8")).join("\n");
const shipped = new Map(); // a picture's contents → where it was found
for (const dir of Object.values(installedDirs)) {
  const { name: pkg, exports } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  // Entries the app does not import (`webgpu-rocks/scanned`) keep their pictures to themselves.
  const notUsed = Object.entries(exports)
    .filter(([entry]) => entry !== "." && !appSource.includes(`"${pkg}/${entry.slice(2)}"`))
    .map(([, to]) => dirname(join(dir, to.import)) + "/");
  for (const p of filesUnder(dir).filter(isPicture)) if (!notUsed.some((d) => p.startsWith(d))) shipped.set(hash(p), p);
}
const emitted = new Map(filesUnder(join(app, "dist")).filter(isPicture).map((p) => [hash(p), p]));
const bundled = bundles.map((f) => readFileSync(join(app, "dist", "assets", f), "utf8")).join("\n");
// (One written into the code goes with the code: where the app uses nothing of its thing, neither is there. The thing's
// other pictures lie in the build all the same, and no code names them.)
const unused = (p) => readFileSync(p).length < 4096 && !bundled.includes(`${basename(p).split(".")[0]}.`);
const lost = [...shipped].filter(([h, p]) => !emitted.has(h) && !bundled.includes(readFileSync(p).toString("base64")) && !unused(p));
const extra = [...emitted].filter(([h]) => !shipped.has(h));
const names = (list) => (list.length ? `, not ${list.length}: ${list.slice(0, 3).map(([, p]) => p.slice(out.length + 1)).join(", ")}` : "");
check(lost.length === 0, `the build has the ${shipped.size} pictures its libraries ship (${emitted.size} as files, the rest in the code)${names(lost)}`);
check(extra.length === 0, `the build has no other picture${extra.length ? `, but for ${extra.length}: ${extra.slice(0, 3).map(([, p]) => p.slice(out.length + 1)).join(", ")}` : ""}`);
const html = readFileSync(join(app, "dist", "index.html"), "utf8");
check(html.includes(`${base}assets/`), `the build loads its assets from ${base}`);

process.stdout.write(`\n${failures.length ? `${failures.length} check(s) failed` : "all checks passed"}\n`);
if (failures.length > 0 || explicitOut || KEEP_OUT) {
  process.stdout.write(`app: ${app}\nserve: cd ${app} && BASE=${base} pnpm preview --port 5180 --strictPort  →  http://localhost:5180${base}\n`);
} else {
  rmSync(out, { recursive: true, force: true });
}
process.exit(failures.length ? 1 : 0);
