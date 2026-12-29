#!/usr/bin/env node
// Release the libraries to npm, each after the ones it depends on:
//
//   webgpu-clouds;  then webgpu-stage;  then webgpu-clusters, -grass, -rocks, -flora, -trees;  then webgpu-biome
//
//   pnpm release --plan     what is not on npm yet, in order, and the commands to publish it (runs no checks)
//   pnpm release            check everything and show what each package would publish (nothing is published)
//   pnpm release --publish  the same checks, then publish every package whose version is not on npm yet
//   --only grass,trees      only these packages (by short or full name): their checks, blockers, and publishing
//
// Biome is checked against its libraries as published, so a release that changes them takes two commands: the
// libraries first (`--only clouds,stage,clusters,… --publish`), then biome (`--only biome --publish`). `--plan` prints both.
//
// Before publishing it requires:
//   - a clean working tree on main, level with origin/main, so what is published is a pushed commit;
//   - typecheck, tests, and builds passing: for the whole workspace, or with --only, for the packages being
//     released and every package that depends on them (releasing grass checks grass and biome, not trees);
//   - the packed-install check passing for each package (tooling/consumer-check.mjs);
//   - every library version a package depends on already on npm, or published before it in the same run;
//   - for webgpu-biome, all of them already on npm, and its packed-install check passing against those published
//     versions (`consumer-check.mjs biome --libs-from-npm`);
//   - the examples asking for the versions being released (`pnpm examples:versions --write` sets them);
//   - a CHANGELOG.md in each package to publish, with a heading for its version ("## 0.5.8", not "## Unreleased");
//   - for a package that ships pictures or scans, a provenance file (`provenance` below: ASSETS.md beside its
//     package.json unless named) that says where they came from and under what terms they may be redistributed.
// A version already on npm is skipped, never overwritten (npm does not allow reusing one).
// You must be logged in to npm (`pnpm login`) for --publish.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { staleRanges } from "./examples-versions.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLISH = process.argv.includes("--publish");
const PLAN = process.argv.includes("--plan");

// In the order they are published: a package after every library it depends on.
const PACKAGES = [
  { name: "webgpu-clouds", dir: "packages/clouds", check: "clouds", provenance: null },
  { name: "webgpu-stage", dir: "packages/stage", check: "stage", provenance: null },
  { name: "webgpu-clusters", dir: "packages/clusters", check: "clusters", provenance: null },
  { name: "webgpu-grass", dir: "packages/grass", check: "grass", example: true, provenance: null },
  { name: "webgpu-rocks", dir: "packages/rocks", check: "rocks", example: true, provenance: "ASSETS.md" },
  { name: "webgpu-flora", dir: "packages/flora", check: "flora", example: true, provenance: "ASSETS.md" },
  { name: "webgpu-trees", dir: "packages/trees", check: "trees", example: true, provenance: "assets/SOURCES.md" },
  // Last, and in a run of its own when a library is new: its install check takes the seven above from npm.
  { name: "webgpu-biome", dir: "packages/biome", check: "biome", example: true, provenance: "ASSETS.md", libsFromNpm: true },
];

// `--only a,b` (or `--only=a,b`): release only these, as their short names (grass) or package names (webgpu-grass).
const onlyArg = process.argv.find((a) => a.startsWith("--only=")) ?? (process.argv.includes("--only") ? `--only=${process.argv[process.argv.indexOf("--only") + 1] ?? ""}` : null);
const only = onlyArg === null ? null : onlyArg.slice("--only=".length).split(",").map((n) => n.trim()).filter(Boolean);
if (only !== null) {
  const unknown = only.filter((n) => !PACKAGES.some((p) => p.check === n || p.name === n));
  if (only.length === 0 || unknown.length > 0) {
    console.error(`release: --only takes a comma-separated list of ${PACKAGES.map((p) => p.check).join(", ")}${unknown.length ? ` (not known: ${unknown.join(", ")})` : ""}`);
    process.exit(1);
  }
}
const SELECTED = only === null ? PACKAGES : PACKAGES.filter((p) => only.includes(p.check) || only.includes(p.name));

const run = (cmd, args, opts = {}) => {
  console.log(`\n$ ${cmd} ${args.join(" ")}${opts.cwd ? `   (in ${opts.cwd.replace(ROOT + "/", "")})` : ""}`);
  const res = spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT, ...opts });
  if (res.status !== 0) fail(`${cmd} ${args.join(" ")} failed`);
};
const out = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8" }).trim();
function fail(msg) {
  console.error(`\nrelease: ${msg}`);
  process.exit(1);
}

/** `names` and every workspace package that depends on any of them, directly or through another, in PACKAGES' order. */
function withDependents(names) {
  const deps = Object.fromEntries(
    PACKAGES.map((p) => {
      const j = JSON.parse(readFileSync(join(ROOT, p.dir, "package.json"), "utf8"));
      return [p.name, Object.keys({ ...j.dependencies, ...j.devDependencies, ...j.peerDependencies })];
    }),
  );
  const set = new Set(names);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of PACKAGES) if (!set.has(p.name) && deps[p.name].some((d) => set.has(d))) (set.add(p.name), (grew = true));
  }
  return PACKAGES.map((p) => p.name).filter((n) => set.has(n));
}

/** `p`'s package.json. */
const manifest = (p) => JSON.parse(readFileSync(join(ROOT, p.dir, "package.json"), "utf8"));
/** The packages of this workspace that `p` installs as its own dependencies. */
const libsOf = (p) => PACKAGES.filter((lib) => manifest(p).dependencies?.[lib.name]);

/** What `pnpm view` says of a name npm does not know, and of a version it does not have. Any other error says nothing about npm. */
const NOT_THERE = ["ERR_PNPM_FETCH_404", "ERR_PNPM_PACKAGE_NOT_FOUND"];
/** Whether npm has this version of `name`. Stops the release if npm cannot be asked. */
function published(name, version) {
  const id = `${name}@${version}`;
  const res = spawnSync("pnpm", ["view", id, "version", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  let said = null;
  try { said = JSON.parse(res.stdout); } catch { /* (No JSON: said below as it came.) */ }
  if (res.status === 0 && said === version) return true;
  if (NOT_THERE.includes(said?.error?.code)) return false;
  const why = said?.error?.message ?? res.error?.message ?? (`${res.stderr}${res.stdout}`.trim() || `pnpm view ended with ${res.status ?? res.signal}`);
  return fail(`could not ask npm whether it has ${id}, so nothing is known of it: ${why}`);
}

// 0. The plan alone: what npm lacks, in the order to publish it.
if (PLAN) {
  if (PUBLISH) fail("--plan shows what a release would do; leave out one of --plan and --publish");
  console.log("in this order:");
  const missing = [];
  PACKAGES.forEach((p, i) => {
    const { version } = manifest(p), already = published(p.name, version), after = libsOf(p).map((d) => d.check);
    if (!already && SELECTED.includes(p)) missing.push(p);
    console.log(`  ${i + 1}. ${`${p.name}@${version}`.padEnd(24)} ${already ? "on npm" : "not on npm"}${after.length ? `; after ${after.join(", ")}` : ""}${SELECTED.includes(p) ? "" : "; not selected"}`);
  });
  const runs = [missing.filter((p) => !p.libsFromNpm), missing.filter((p) => p.libsFromNpm)].filter((r) => r.length > 0);
  if (runs.length === 0) console.log("\nnothing to publish");
  else {
    console.log("\nto publish:");
    for (const r of runs) console.log(`  pnpm release --only ${r.map((p) => p.check).join(",")} --publish`);
    console.log("then install the examples from npm, with the version ranges they name (versions published today included, which a reader's pnpm may pass over for a day):");
    for (const p of missing.filter((x) => x.example)) console.log(`  node tooling/consumer-check.mjs ${p.check} --as-written`);
  }
  process.exit(0);
}

// 1. What is being released is a pushed commit.
const blockers = [];
const dirty = out("git", ["status", "--porcelain"]);
if (dirty) blockers.push(`the working tree has changes:\n${dirty}`);
const branch = out("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
if (branch !== "main") blockers.push(`on branch ${branch}, not main`);
spawnSync("git", ["fetch", "-q", "origin", "main"], { cwd: ROOT });
const head = out("git", ["rev-parse", "HEAD"]);
const remote = spawnSync("git", ["rev-parse", "origin/main"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
if (head !== remote) blockers.push(`HEAD ${head.slice(0, 7)} is not origin/main ${remote.slice(0, 7) || "(none)"}`);

// 2. Asset provenance for packages that ship pictures.
for (const p of SELECTED) {
  if (p.provenance && !existsSync(join(ROOT, p.dir, p.provenance))) {
    blockers.push(`${p.name} ships assets but has no ${p.dir}/${p.provenance} saying where they came from and how they may be redistributed`);
  }
}

// 3. The libraries a package depends on are on npm before it is.
for (const p of SELECTED) {
  for (const lib of libsOf(p)) {
    const { version } = manifest(lib);
    if (published(lib.name, version)) continue;
    if (p.libsFromNpm) blockers.push(`${p.name} is checked against ${lib.name}@${version} from npm, which does not have it yet: publish the libraries first (\`pnpm release --plan\` shows how)`);
    else if (!SELECTED.includes(lib)) blockers.push(`${p.name} depends on ${lib.name}@${version}, which is not on npm yet: add it to --only (${lib.check}), or release it first`);
  }
}

// 4. The examples and the changelogs speak of the versions being released.
for (const r of staleRanges()) blockers.push(`examples/${r.example} asks for ${r.library} ${r.asks}, not ${r.wants}: \`pnpm examples:versions --write\``);
for (const p of SELECTED) {
  const { version } = manifest(p), file = join(ROOT, p.dir, "CHANGELOG.md");
  if (published(p.name, version)) continue;
  const headings = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3).split(" ")[0]) : [];
  if (!headings.includes(version)) blockers.push(`${p.dir}/CHANGELOG.md has no "## ${version}"${headings.includes("Unreleased") ? ' (it still says "## Unreleased")' : ""}`);
}

if (PUBLISH && blockers.length > 0) fail(`not publishing:\n- ${blockers.join("\n- ")}`);

// 5. The workspace checks (all of it, or with --only the packages released and those that depend on them: a
// change to one cannot change the results of a package that does not use it), and each package installs from
// its tarball outside it (biome also with its libraries as published).
if (only === null) run("pnpm", ["run", "check"]);
else {
  const checked = withDependents(SELECTED.map((p) => p.name));
  const skipped = PACKAGES.map((p) => p.name).filter((n) => !checked.includes(n));
  console.log(`\nchecking ${checked.join(", ")}${skipped.length ? `; not ${skipped.join(", ")}, which use${skipped.length === 1 ? "s" : ""} none of them` : ""}`);
  const filters = checked.flatMap((n) => ["--filter", n]);
  for (const script of ["typecheck", "test", "build"]) run("pnpm", ["--workspace-concurrency=1", ...filters, "run", script]);
}
for (const p of SELECTED) {
  run("node", ["tooling/consumer-check.mjs", p.check]);
  if (p.libsFromNpm && blockers.length === 0) run("node", ["tooling/consumer-check.mjs", p.check, "--libs-from-npm"]);
}

// 6. Show (or publish) each package.
const plan = [];
for (const p of SELECTED) {
  const { version, private: isPrivate } = manifest(p);
  if (isPrivate) fail(`${p.name} is marked private`);
  const already = published(p.name, version);
  plan.push({ ...p, version, already });
  const args = ["publish", "--no-git-checks", ...(PUBLISH && !already ? [] : ["--dry-run"])];
  if (already) {
    console.log(`\n${p.name}@${version} is already on npm: skipped. Raise its version to release it again.`);
    continue;
  }
  run("pnpm", args, { cwd: join(ROOT, p.dir) });
}

console.log("\nrelease summary:");
for (const p of plan) console.log(`  ${p.name}@${p.version}: ${p.already ? "already on npm" : PUBLISH ? "published" : "would publish"}`);
if (!PUBLISH) {
  if (blockers.length > 0) console.log(`\n--publish would refuse until these are resolved:\n- ${blockers.join("\n- ")}`);
  else console.log(`\nNothing was published. Run \`pnpm release${only ? ` --only ${only.join(",")}` : ""} --publish\` to publish.`);
}
