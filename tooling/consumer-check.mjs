#!/usr/bin/env node
// Installs a packed workspace library into a copy of its example, outside the workspace, and checks
// that an external app can type-check and build against it.
//
//   node tooling/consumer-check.mjs grass [--out <dir>]
//
// Steps: `pnpm pack` the package, copy examples/<example> to <out>/app, install the tarball there
// (no workspace, no links), type-check, build under the subdirectory /consumer/<package>/, then check:
//   - the installed package is a real copy holding only its packed files, with no workspace paths;
//   - the package and the app resolve the same `three`, and the bundle holds one copy of it.
// Then serve it with:  cd <out>/app && BASE=/consumer/<package>/ pnpm preview --port 5180 --strictPort

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = {
  grass: { pkg: "webgpu-grass", dir: "packages/grass", example: "examples/grass-patch", assets: 0 },
  // Rocks ships 12 scan pictures (6 lithologies and moss, albedo and normal) that the build must emit.
  rocks: { pkg: "webgpu-rocks", dir: "packages/rocks", example: "examples/rock-on-slope", assets: 12 },
  // Flora ships its botanical atlas: one albedo and one normal picture.
  flora: { pkg: "webgpu-flora", dir: "packages/flora", example: "examples/ferns-on-a-bank", assets: 2 },
  // Trees names its photographs with a template literal (`../assets/bark/${id}.${map}.avif`), which a
  // bundler turns into a glob, so a build carries every bark and leaf picture (196), not just its own.
  trees: { pkg: "webgpu-trees", dir: "packages/trees", example: "examples/one-tree", assets: 196 },
};

const name = process.argv[2];
const target = TARGETS[name];
if (!target) {
  process.stderr.write(`usage: consumer-check.mjs <${Object.keys(TARGETS).join("|")}> [--out <dir>]\n`);
  process.exit(2);
}
const outFlag = process.argv.indexOf("--out");
const out = outFlag > 0 ? resolve(process.argv[outFlag + 1]) : mkdtempSync(join(tmpdir(), `consumer-${name}-`));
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

// 1. Pack.
const packs = join(out, "packs");
mkdirSync(packs);
run("pnpm", ["pack", "--pack-destination", packs], join(ROOT, target.dir));
const tarball = readdirSync(packs).find((f) => f.endsWith(".tgz"));
check(Boolean(tarball), `packed ${target.pkg} (${tarball})`);

// 2. Copy the example and point it at the tarball.
const app = join(out, "app");
cpSync(join(ROOT, target.example), app, {
  recursive: true,
  filter: (src) => !/\/(node_modules|dist)(\/|$)/.test(src),
});
const manifestPath = join(app, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.dependencies[target.pkg] = `file:../packs/${tarball}`;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

// 3. Install, type-check, build under a subdirectory.
run("pnpm", ["install", "--ignore-workspace", "--config.confirmModulesPurge=false"], app);
run("pnpm", ["run", "typecheck"], app);
const base = `/consumer/${name}/`;
run("pnpm", ["run", "build"], app, { BASE: base });

// 4. Inspect what was installed and built.
const installedLink = join(app, "node_modules", target.pkg);
const installed = realpathSync(installedLink);
check(!installed.startsWith(ROOT), `installed ${target.pkg} is outside the workspace (${installed})`);
check(lstatSync(join(installed, "package.json")).isFile() && !existsSync(join(installed, "src")), "installed package holds its packed files only (no src/)");
const installedManifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
check(JSON.stringify(installedManifest.exports).includes("./lib/index.js"), "installed exports point at lib/");

// The installed manifest may name its folder in the repository on purpose (`repository.directory`,
// `homepage`): those are links for people, not paths the package resolves. Everything else is scanned.
const contents = (p) => {
  const text = readFileSync(p, "latin1");
  if (p !== join(installed, "package.json")) return text;
  const { repository: _repository, homepage: _homepage, ...rest } = JSON.parse(text);
  return JSON.stringify(rest);
};
const grep = (dir, needle) => {
  const hits = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (contents(p).includes(needle)) hits.push(p);
    }
  };
  walk(dir);
  return hits;
};
for (const needle of [ROOT, target.dir, "workspace:"]) {
  const hits = [...grep(installed, needle), ...grep(join(app, "dist"), needle)];
  check(hits.length === 0, `no "${needle}" in the installed package or the build${hits.length ? `: ${hits.slice(0, 3).join(", ")}` : ""}`);
}

const appThree = realpathSync(join(app, "node_modules", "three"));
const pkgThree = realpathSync(join(installed, "..", "three"));
check(appThree === pkgThree, `${target.pkg} and the app resolve one three (${appThree})`);
const bundles = readdirSync(join(app, "dist", "assets")).filter((f) => f.endsWith(".js"));
// three's core warns about duplicate copies with this message, so each bundled copy carries it once.
const copies = bundles.reduce((n, f) => n + (readFileSync(join(app, "dist", "assets", f), "utf8").match(/Multiple instances of Three\.js being imported/g) ?? []).length, 0);
check(copies === 1, `the build holds one copy of three (${copies} found)`);
const emitted = readdirSync(join(app, "dist", "assets")).filter((f) => /\.(avif|png|jpe?g|webp|ktx2)$/.test(f));
check(emitted.length === target.assets, `the build emits the package's ${target.assets} runtime assets (${emitted.length} found)`);
const html = readFileSync(join(app, "dist", "index.html"), "utf8");
check(html.includes(`${base}assets/`), `the build loads its assets from ${base}`);

process.stdout.write(`\n${failures.length ? `${failures.length} check(s) failed` : "all checks passed"}\n`);
process.stdout.write(`app: ${app}\nserve: cd ${app} && BASE=${base} pnpm preview --port 5180 --strictPort  →  http://localhost:5180${base}\n`);
process.exit(failures.length ? 1 : 0);
