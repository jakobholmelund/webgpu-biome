// Fixed-seed reference scenes for the workspace baseline (docs/WORKSPACE_BASELINE.md).
//
// Solves Woodland Meadow and Palm Lagoon on the CPU with the review's settings (seed 1337, 120 m plot),
// then prints counts, SHA-256 digests of every typed array the solve produces, and the turf cells that
// change across a sandbox export -> JSON -> import round trip (PROJECT_REVIEW.md finding 2; 0 since the
// shared turf classification in src/turf.ts).
// A later change that alters any of these is either a deliberate behavior change or a regression.
//
//   pnpm reference:scenes                    # print JSON to stdout
//   pnpm reference:scenes --out <file.json>  # also write it
//   pnpm reference:scenes --check <file.json> # exit 1 if the digests or counts differ from a recorded file

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BIOME_ECOLOGY_SPECS, createBiomeSandbox, solveRecipeBiome } from "../src/index.ts";

const SEED = 1337;
const SIDE = 120;
const RECIPES = ["woodlandMeadow", "palmLagoon"] as const;

type Typed = Float32Array | Uint8Array | Uint16Array | Uint32Array | Int32Array | Float64Array;

function isTyped(v: unknown): v is Typed {
  return ArrayBuffer.isView(v) && !(v instanceof DataView);
}

function digest(a: Typed): string {
  return createHash("sha256").update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest("hex").slice(0, 16);
}

/** Every typed array reachable from `root` (plain objects only), keyed by its dotted path. */
function digests(root: unknown, prefix: string, out: Record<string, string>): Record<string, string> {
  if (isTyped(root)) {
    out[prefix] = `${root.constructor.name}[${root.length}] ${digest(root)}`;
    return out;
  }
  if (root && typeof root === "object" && !Array.isArray(root)) {
    for (const key of Object.keys(root).sort()) digests((root as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

function histogram(ids: Uint8Array): Record<string, number> {
  const h: Record<string, number> = {};
  for (const id of ids) h[id] = (h[id] ?? 0) + 1;
  return h;
}

function scene(id: (typeof RECIPES)[number]) {
  const spec = BIOME_ECOLOGY_SPECS[id];
  const t0 = performance.now();
  const { grid, solved, phenology } = solveRecipeBiome(spec, { side: SIDE, seed: SEED });
  const solveMs = performance.now() - t0;

  const sb = createBiomeSandbox({
    baseSubstrate: grid,
    rules: spec.rules,
    initialSolved: solved,
    foliageRetention: phenology.foliageRetention,
    seed: SEED,
  });
  const before = sb.solved.grassMap.ids.slice();
  const snap = JSON.parse(JSON.stringify(sb.exportSnapshot(id)));
  const imported = sb.importSnapshot(snap);
  const after = sb.solved.grassMap.ids;
  let changed = 0;
  for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) changed++;

  return {
    title: spec.title,
    settings: { seed: SEED, side: SIDE, day: spec.climate.day },
    counts: {
      trees: solved.treeCount,
      rocks: solved.rockCount,
      groundFlora: solved.groundFloraCount,
      epiphytes: solved.epiphyteCount,
      flora: solved.floraCount,
      turfCells: solved.grassMap.ids.length,
      gridPosts: grid.nx * grid.nz,
    },
    meanShelter: Number(solved.meanShelter.toFixed(6)),
    turfHistogram: histogram(solved.grassMap.ids),
    digests: { ...digests(grid, "grid", {}), ...digests(solved, "solved", {}) },
    snapshotRoundTrip: { importOk: imported.ok, turfCellsChanged: changed, turfCells: before.length },
    timingMs: { solve: Math.round(solveMs) },
  };
}

const args = process.argv.slice(2);
// Paths are relative to where `pnpm` was invoked (INIT_CWD), not to packages/biome.
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? resolve(process.env.INIT_CWD ?? process.cwd(), args[i + 1]) : undefined;
};

const report = {
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  scenes: Object.fromEntries(RECIPES.map((id) => [id, scene(id)])),
};
const json = JSON.stringify(report, null, 2);
process.stdout.write(json + "\n");

const out = flag("--out");
if (out) writeFileSync(out, json + "\n");

const check = flag("--check");
if (check) {
  // Timings, Node version, and platform are informational; everything else must match.
  const strip = (r: typeof report) =>
    JSON.stringify(Object.fromEntries(Object.entries(r.scenes).map(([k, s]) => [k, { ...s, timingMs: undefined }])));
  const recorded = JSON.parse(readFileSync(check, "utf8")) as typeof report;
  if (strip(recorded) !== strip(report)) {
    process.stderr.write(`reference scenes differ from ${check}\n`);
    process.exit(1);
  }
  process.stderr.write(`reference scenes match ${check}\n`);
}
