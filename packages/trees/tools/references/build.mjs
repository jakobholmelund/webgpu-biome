// Make the gallery's reference row from the owner's AI-generated reference pictures: each one resized to
// 1024 pixels on its long side and written as AVIF to lab/references/<set>-<view>.avif, with
// lab/references/manifest.json saying what each is (the library's species it stands for, its view, its size).
// The raw pictures stay out of the repository (tools/ai-references/raw/ is ignored); these are for the lab
// and the gallery only, and are not in the package's `files`.
//
//   node tools/references/build.mjs <raw folder>
//
// Base sets: `<set>-tee`, `-60m`, `-under`, `-foot`, as .png, .webp, or .jpg.
// Winter leafless sets: `<set>-bare-tee`, `-bare-60m`, `-bare-under`, `-bare-foot`.
// Life-stage lineups (16:9 sapling to mature): `<set>-ages` (or `<set>-ages-ages`) and `<set>-ages-bare` (or `<set>-ages-bare-ages`).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAGICK = process.env.MAGICK ?? "magick";
const AVIFENC = process.env.AVIFENC ?? "avifenc";
const LONG = 1024;
const QUALITY = 58;

/** The sets, by their file names' stem: the library's species each stands for, and what was asked of it. */
export const SETS = {
  // (Its 60 m picture is the nearer of the two and its tee picture the further: given the other way round.)
  "stone-pine": { species: "Stone pine", note: "checked against real photographs by the owner; its tee and 60 m pictures were named the other way round", from: { tee: "60m", "60m": "tee" } },
  "stone-pine-2": { species: "Stone pine", note: "a second tree, generated again (its foot and under pictures much like the first set's)" },
  "torrey-pine": { species: "Torrey pine", note: "as it grows on the California coast" },
  "monterey-cypress": { species: "Monterey cypress", note: "an old coastal tree with flat-topped wind-shaped foliage" },
  eucalyptus: { species: "Eucalyptus", note: "" },
  "coast-live-oak": { species: "Coast live oak", note: "" },
  "california-sycamore": { species: "California sycamore", note: "" },
  "mexican-fan-palm": { species: "Mexican fan palm", note: "a tall skinned palm as kept on golf courses" },
  "canary-date-palm": { species: "Canary date palm", note: "its leaf bases trimmed into a pineapple shape" },
  "silver-birch": { species: "Silver birch", note: "" },
  beech: { species: "Beech", note: "" },
  oak: { species: "Oak", note: "a large open-grown parkland oak" },
  "scots-pine": { species: "Scots pine", note: "a mature tree with a long orange upper stem and a flat-topped crown" },
  ash: { species: "Ash", note: "" },
  "sycamore-maple": { species: "Sycamore maple", note: "" },
  "white-willow": { species: "White willow", note: "" },
  larch: { species: "European larch", note: "" },
  lime: { species: "Small-leaved lime", note: "under and foot views only; tee and 60 m rejected as too round" },
  "red-alder": { species: "Red alder", note: "60 m view only so far" },
  plane: { species: "Plane", note: "" },
  spruce: { species: "Spruce", note: "" },
  shrub: { species: "Shrub", note: "" },
  "black-alder": { species: "Black alder", note: "" },
  "lombardy-poplar": { species: "Lombardy poplar", note: "" },
  "weeping-willow": { species: "Weeping willow", note: "" },
  hawthorn: { species: "Hawthorn", note: "" },
  gorse: { species: "Gorse", note: "" },
  "sitka-spruce": { species: "Sitka spruce", note: "" },
  "corsican-pine": { species: "Corsican pine", note: "" },
  "douglas-fir": { species: "Douglas fir", note: "" },
  "western-red-cedar": { species: "Western red cedar", note: "" },
  "monterey-pine": { species: "Monterey pine", note: "" },
  "aleppo-pine": { species: "Aleppo pine", note: "" },
  "sugar-maple": { species: "Sugar maple", note: "" },
  "red-oak": { species: "Red oak", note: "" },
  "eastern-white-pine": { species: "Eastern white pine", note: "" },
  "california-fan-palm": { species: "California fan palm", note: "" },
  "queen-palm": { species: "Queen palm", note: "" },
  "white-spruce": { species: "White spruce", note: "" },
  "western-hemlock": { species: "Western hemlock", note: "" },
  "norway-maple": { species: "Norway maple", note: "" },
  hornbeam: { species: "Hornbeam", note: "" },
  aspen: { species: "Aspen", note: "" },
  "sea-buckthorn": { species: "Sea buckthorn", note: "" },
  elder: { species: "Elder", note: "" },
  "scotch-broom": { species: "Scotch broom", note: "" },
  blackthorn: { species: "Blackthorn", note: "" },
  rowan: { species: "Rowan", note: "" },
  "sweet-chestnut": { species: "Sweet chestnut", note: "" },
  "black-poplar": { species: "Black poplar", note: "" },
  "crack-willow": { species: "Crack willow", note: "" },
  "holm-oak": { species: "Holm oak", note: "" },
  "subalpine-fir": { species: "Subalpine fir", note: "" },
  "bigleaf-maple": { species: "Bigleaf maple", note: "" },
  "pacific-madrone": { species: "Pacific madrone", note: "" },
  "grey-willow": { species: "Grey willow", note: "" },
  "leyland-cypress": { species: "Leyland cypress", note: "" },
};
/** The views, in the gallery's order, and the gallery's view each is set beside. */
export const REF_VIEWS = [
  { name: "tee", gallery: "tee", label: "25 m, eye height" },
  { name: "60m", gallery: "fairway", label: "60 m, eye height" },
  { name: "under", gallery: "under", label: "under the crown, looking straight up" },
  { name: "foot", gallery: "trunk", label: "the lower 2 m of the trunk from 3 m" },
];

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const raw = process.argv[2];
if (raw) build(raw);

function build(rawDir) {
  const out = join(root, "lab/references");
  mkdirSync(out, { recursive: true });
  const force = process.argv.includes("--force");
  const prevPath = join(out, "manifest.json");
  const prevByFile = new Map();
  if (!force && existsSync(prevPath)) {
    try {
      const prev = JSON.parse(readFileSync(prevPath, "utf8"));
      for (const r of prev.references ?? []) prevByFile.set(r.file, r);
    } catch {
      // Rebuild cleanly if manifest.json cannot be parsed.
    }
  }
  const tmp = mkdtempSync(join(tmpdir(), "refs-"));
  const files = readdirSync(rawDir);
  const entries = [];
  const manifestSets = {};
  const convert = (set, species, viewName, stems, meta) => {
    const src = stems.flatMap((stem) => ["png", "webp", "jpg"].map((x) => `${stem}.${x}`)).find((f) => files.includes(f));
    if (!src) return false;
    const rawPath = join(rawDir, src);
    const file = `${set}-${viewName}.avif`;
    const outPath = join(out, file);
    if (!force && existsSync(outPath) && statSync(outPath).mtimeMs >= statSync(rawPath).mtimeMs) {
      const prev = prevByFile.get(file);
      const [w, h] =
        prev && prev.source === src && Number.isFinite(prev.width) && Number.isFinite(prev.height)
          ? [prev.width, prev.height]
          : execFileSync(MAGICK, ["identify", "-format", "%w %h", outPath]).toString().trim().split(" ").map(Number);
      entries.push({ set, species, view: viewName, file, source: src, width: w, height: h, bytes: statSync(outPath).size });
      manifestSets[set] = { species, ...meta };
      return true;
    }
    const png = join(tmp, `${set}-${viewName}.png`);
    // (Resized in linear light, sharpened a little after, its profile and metadata left out.)
    execFileSync(MAGICK, [rawPath, "-colorspace", "RGB", "-resize", `${LONG}x${LONG}>`, "-colorspace", "sRGB", "-unsharp", "0x0.6+0.4+0", "-strip", png]);
    execFileSync(AVIFENC, ["-j", "1", "-s", "4", "-q", String(QUALITY), "--yuv", "420", "--ignore-exif", "--ignore-xmp", png, outPath], { stdio: "ignore" });
    const [w, h] = execFileSync(MAGICK, ["identify", "-format", "%w %h", png]).toString().trim().split(" ").map(Number);
    entries.push({ set, species, view: viewName, file, source: src, width: w, height: h, bytes: statSync(outPath).size });
    manifestSets[set] = { species, ...meta };
    console.log(`${file}  ${w}×${h}  ${(statSync(outPath).size / 1024).toFixed(0)} KB`);
    return true;
  };
  try {
    for (const [set, info] of Object.entries(SETS)) {
      const { from, ...meta } = info;
      for (const view of REF_VIEWS) {
        const stem = `${set}-${from?.[view.name] ?? view.name}`;
        convert(set, info.species, view.name, [stem], meta);
      }
      const bareSet = `${set}-bare`;
      for (const view of REF_VIEWS) {
        convert(bareSet, info.species, view.name, [`${bareSet}-${view.name}`], { note: "winter, leafless", bare: true });
      }
      const agesSet = `${set}-ages`;
      convert(agesSet, info.species, "ages", [`${set}-ages`, `${set}-ages-ages`], { note: "sapling to mature lineup", ages: true });
      const agesBareSet = `${set}-ages-bare`;
      convert(agesBareSet, info.species, "ages", [`${set}-ages-bare`, `${set}-ages-bare-ages`], { note: "winter, leafless sapling to mature lineup", bare: true, ages: true });
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const manifest = {
    about: "AI-generated reference pictures (Nano Banana, in the Antigravity app), made by the owner on 2026-11-25; see SOURCES.md. Not photographs; CC0 1.0, dedicated by the owner; for the lab and the gallery only.",
    views: REF_VIEWS,
    sets: manifestSets,
    references: entries.map(({ bytes, ...e }) => e),
  };
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const total = entries.reduce((a, e) => a + e.bytes, 0);
  console.log(`${entries.length} pictures, ${(total / 1e6).toFixed(2)} MB`);
  if (!existsSync(join(out, "SOURCES.md"))) console.warn("lab/references/SOURCES.md is missing");
}
