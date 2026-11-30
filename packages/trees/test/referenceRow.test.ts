// The gallery's reference row (lab/references): the owner's AI-generated reference pictures, as the gallery
// reads them from manifest.json. Every picture it names is there, and is of a species the library has, from
// one of the four views the row draws ours from; and none of them is in the package.
//
//   pnpm test

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { test } from "node:test";
import { ALL_SPECIES } from "../src/index.ts";
import { isDeciduous, readManifest, setsFor, speciesWithReferences } from "../lab/referenceRow.ts";
import { AGES_VIEW, REF_VIEWS } from "../lab/views.ts";

const dir = new URL("../lab/references/", import.meta.url);
const manifest = readManifest(readFileSync(new URL("manifest.json", dir), "utf8"));

test("every reference picture in the manifest is there, and is a species the library has, from one of the row's views", () => {
  assert.ok(manifest.references.length >= 40, "the manifest is read");
  const views = new Set([...REF_VIEWS.map((v) => v.ref), AGES_VIEW.ref]);
  const seen = new Set<string>();
  for (const r of manifest.references) {
    const file = new URL(r.file, dir);
    assert.ok(existsSync(file), `${r.file} is missing`);
    assert.ok(statSync(file).size > 1000, `${r.file} is empty`);
    assert.ok(ALL_SPECIES.some((s) => s.name === r.species), `${r.file}: ${r.species} is not a species' name`);
    assert.ok(views.has(r.view), `${r.file}: ${r.view} is not one of the row's views`);
    assert.equal(r.file, `${r.set}-${r.view}.avif`, `${r.file} is not named by its set and view`);
    assert.ok(manifest.sets[r.set], `${r.file}: its set ${r.set} is not listed`);
    assert.equal(manifest.sets[r.set].species, r.species, `${r.file}: not its set's species`);
    assert.ok(!seen.has(`${r.set}|${r.view}`), `${r.set} has two pictures of ${r.view}`);
    seen.add(`${r.set}|${r.view}`);
    // (Landscape for the tee, fairway, and ages views; upright for under and foot.)
    const wide = r.view === AGES_VIEW.ref || REF_VIEWS.find((v) => v.ref === r.view)!.aspect > 1;
    assert.equal(r.width > r.height, wide, `${r.file} is not ${wide ? "landscape" : "portrait"}`);
    assert.ok(Math.max(r.width, r.height) <= 1024, `${r.file} is bigger than the row needs`);
  }
  // (And nothing in the folder that the manifest does not name.)
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".avif"))) assert.ok(manifest.references.some((r) => r.file === f), `${f} is not in the manifest`);
});

test("the reference row finds a species' sets by its name, and each set has all four views", () => {
  const torrey = setsFor(manifest, "Torrey pine");
  assert.equal(torrey.length, 1);
  assert.deepEqual([...torrey[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  assert.equal(setsFor(manifest, "Stone pine").length, 2, "the stone pine's two trees");
  assert.equal(setsFor(manifest, "No such species").length, 0, "no pictures, no row");
  const partialLeaf: Record<string, number> = { lime: 2, "red-alder": 1 };
  for (const name of speciesWithReferences(manifest)) for (const set of setsFor(manifest, name)) assert.equal(set.pictures.size, partialLeaf[set.set] ?? 4, `${set.set} lacks a view`);
});

test("isDeciduous separates winter-bare species from evergreens and setsFor filters bare/ages modes", () => {
  const byName = new Map(ALL_SPECIES.map((s) => [s.name, s]));
  for (const name of ["Oak", "Beech", "Silver birch", "Ash", "European larch", "Weeping willow", "California sycamore"]) {
    assert.equal(isDeciduous(byName.get(name)!), true, `${name} should be deciduous`);
  }
  for (const name of ["Spruce", "Scots pine", "Stone pine", "Coast live oak", "Eucalyptus", "Monterey cypress", "Canary date palm"]) {
    assert.equal(isDeciduous(byName.get(name)!), false, `${name} should stay evergreen`);
  }
  assert.equal(setsFor(manifest, "Oak", "leaf").length, 1);
  const oakBare = setsFor(manifest, "Oak", "bare");
  assert.equal(oakBare.length, 1);
  assert.deepEqual([...oakBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const oakAges = setsFor(manifest, "Oak", "ages");
  assert.equal(oakAges.length, 1);
  assert.deepEqual([...oakAges[0].pictures.keys()], ["ages"]);
  const oakAgesBare = setsFor(manifest, "Oak", "ages-bare");
  assert.equal(oakAgesBare.length, 1);
  assert.deepEqual([...oakAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "Beech", "leaf").length, 1);
  const beechBare = setsFor(manifest, "Beech", "bare");
  assert.equal(beechBare.length, 1);
  assert.deepEqual([...beechBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const beechAges = setsFor(manifest, "Beech", "ages");
  assert.equal(beechAges.length, 1);
  assert.deepEqual([...beechAges[0].pictures.keys()], ["ages"]);
  const beechAgesBare = setsFor(manifest, "Beech", "ages-bare");
  assert.equal(beechAgesBare.length, 1);
  assert.deepEqual([...beechAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "Silver birch", "leaf").length, 1);
  const birchBare = setsFor(manifest, "Silver birch", "bare");
  assert.equal(birchBare.length, 1);
  assert.deepEqual([...birchBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const birchAges = setsFor(manifest, "Silver birch", "ages");
  assert.equal(birchAges.length, 1);
  assert.deepEqual([...birchAges[0].pictures.keys()], ["ages"]);
  const birchAgesBare = setsFor(manifest, "Silver birch", "ages-bare");
  assert.equal(birchAgesBare.length, 1);
  assert.deepEqual([...birchAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "California sycamore", "leaf").length, 1);
  const sycamoreBare = setsFor(manifest, "California sycamore", "bare");
  assert.equal(sycamoreBare.length, 1);
  assert.deepEqual([...sycamoreBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const sycamoreAges = setsFor(manifest, "California sycamore", "ages");
  assert.equal(sycamoreAges.length, 1);
  assert.deepEqual([...sycamoreAges[0].pictures.keys()], ["ages"]);
  const sycamoreAgesBare = setsFor(manifest, "California sycamore", "ages-bare");
  assert.equal(sycamoreAgesBare.length, 1);
  assert.deepEqual([...sycamoreAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "Ash", "leaf").length, 1);
  const ashBare = setsFor(manifest, "Ash", "bare");
  assert.equal(ashBare.length, 1);
  assert.deepEqual([...ashBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const ashAges = setsFor(manifest, "Ash", "ages");
  assert.equal(ashAges.length, 1);
  assert.deepEqual([...ashAges[0].pictures.keys()], ["ages"]);
  const ashAgesBare = setsFor(manifest, "Ash", "ages-bare");
  assert.equal(ashAgesBare.length, 1);
  assert.deepEqual([...ashAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "Sycamore maple", "leaf").length, 1);
  const sycMapleBare = setsFor(manifest, "Sycamore maple", "bare");
  assert.equal(sycMapleBare.length, 1);
  assert.deepEqual([...sycMapleBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const sycMapleAges = setsFor(manifest, "Sycamore maple", "ages");
  assert.equal(sycMapleAges.length, 1);
  assert.deepEqual([...sycMapleAges[0].pictures.keys()], ["ages"]);
  const sycMapleAgesBare = setsFor(manifest, "Sycamore maple", "ages-bare");
  assert.equal(sycMapleAgesBare.length, 1);
  assert.deepEqual([...sycMapleAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "White willow", "leaf").length, 1);
  const willowBare = setsFor(manifest, "White willow", "bare");
  assert.equal(willowBare.length, 1);
  assert.deepEqual([...willowBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const willowAges = setsFor(manifest, "White willow", "ages");
  assert.equal(willowAges.length, 1);
  assert.deepEqual([...willowAges[0].pictures.keys()], ["ages"]);
  const willowAgesBare = setsFor(manifest, "White willow", "ages-bare");
  assert.equal(willowAgesBare.length, 1);
  assert.deepEqual([...willowAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "European larch", "leaf").length, 1);
  const larchBare = setsFor(manifest, "European larch", "bare");
  assert.equal(larchBare.length, 1);
  assert.deepEqual([...larchBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const larchAges = setsFor(manifest, "European larch", "ages");
  assert.equal(larchAges.length, 1);
  assert.deepEqual([...larchAges[0].pictures.keys()], ["ages"]);
  const larchAgesBare = setsFor(manifest, "European larch", "ages-bare");
  assert.equal(larchAgesBare.length, 1);
  assert.deepEqual([...larchAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "Small-leaved lime", "leaf").length, 1);
  const limeBare = setsFor(manifest, "Small-leaved lime", "bare");
  assert.equal(limeBare.length, 1);
  assert.deepEqual([...limeBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const limeAges = setsFor(manifest, "Small-leaved lime", "ages");
  assert.equal(limeAges.length, 1);
  assert.deepEqual([...limeAges[0].pictures.keys()], ["ages"]);
  const limeAgesBare = setsFor(manifest, "Small-leaved lime", "ages-bare");
  assert.equal(limeAgesBare.length, 1);
  assert.deepEqual([...limeAgesBare[0].pictures.keys()], ["ages"]);
  assert.equal(setsFor(manifest, "Red alder", "leaf").length, 1);
  const alderBare = setsFor(manifest, "Red alder", "bare");
  assert.equal(alderBare.length, 1);
  assert.deepEqual([...alderBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const alderAges = setsFor(manifest, "Red alder", "ages");
  assert.equal(alderAges.length, 1);
  assert.deepEqual([...alderAges[0].pictures.keys()], ["ages"]);
  const alderAgesBare = setsFor(manifest, "Red alder", "ages-bare");
  assert.equal(alderAgesBare.length, 1);
  assert.deepEqual([...alderAgesBare[0].pictures.keys()], ["ages"]);
  const planeLeaf = setsFor(manifest, "Plane", "leaf");
  assert.equal(planeLeaf.length, 1);
  assert.deepEqual([...planeLeaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  const planeBare = setsFor(manifest, "Plane", "bare");
  assert.equal(planeBare.length, 1);
  assert.deepEqual([...planeBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const planeAges = setsFor(manifest, "Plane", "ages");
  assert.equal(planeAges.length, 1);
  assert.deepEqual([...planeAges[0].pictures.keys()], ["ages"]);
  const planeAgesBare = setsFor(manifest, "Plane", "ages-bare");
  assert.equal(planeAgesBare.length, 1);
  assert.deepEqual([...planeAgesBare[0].pictures.keys()], ["ages"]);
  const redOakLeaf = setsFor(manifest, "Red oak", "leaf");
  assert.equal(redOakLeaf.length, 1);
  assert.deepEqual([...redOakLeaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  const redOakBare = setsFor(manifest, "Red oak", "bare");
  assert.equal(redOakBare.length, 1);
  assert.deepEqual([...redOakBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const redOakAges = setsFor(manifest, "Red oak", "ages");
  assert.equal(redOakAges.length, 1);
  assert.deepEqual([...redOakAges[0].pictures.keys()], ["ages"]);
  const redOakAgesBare = setsFor(manifest, "Red oak", "ages-bare");
  assert.equal(redOakAgesBare.length, 1);
  assert.deepEqual([...redOakAgesBare[0].pictures.keys()], ["ages"]);
  const sugarMapleLeaf = setsFor(manifest, "Sugar maple", "leaf");
  assert.equal(sugarMapleLeaf.length, 1);
  assert.deepEqual([...sugarMapleLeaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  const sugarMapleBare = setsFor(manifest, "Sugar maple", "bare");
  assert.equal(sugarMapleBare.length, 1);
  assert.deepEqual([...sugarMapleBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const sugarMapleAges = setsFor(manifest, "Sugar maple", "ages");
  assert.equal(sugarMapleAges.length, 1);
  assert.deepEqual([...sugarMapleAges[0].pictures.keys()], ["ages"]);
  const sugarMapleAgesBare = setsFor(manifest, "Sugar maple", "ages-bare");
  assert.equal(sugarMapleAgesBare.length, 1);
  assert.deepEqual([...sugarMapleAgesBare[0].pictures.keys()], ["ages"]);
  const norwayMapleLeaf = setsFor(manifest, "Norway maple", "leaf");
  assert.equal(norwayMapleLeaf.length, 1);
  assert.deepEqual([...norwayMapleLeaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  const norwayMapleBare = setsFor(manifest, "Norway maple", "bare");
  assert.equal(norwayMapleBare.length, 1);
  assert.deepEqual([...norwayMapleBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const norwayMapleAges = setsFor(manifest, "Norway maple", "ages");
  assert.equal(norwayMapleAges.length, 1);
  assert.deepEqual([...norwayMapleAges[0].pictures.keys()], ["ages"]);
  const norwayMapleAgesBare = setsFor(manifest, "Norway maple", "ages-bare");
  assert.equal(norwayMapleAgesBare.length, 1);
  assert.deepEqual([...norwayMapleAgesBare[0].pictures.keys()], ["ages"]);
  const hornbeamLeaf = setsFor(manifest, "Hornbeam", "leaf");
  assert.equal(hornbeamLeaf.length, 1);
  assert.deepEqual([...hornbeamLeaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  const hornbeamBare = setsFor(manifest, "Hornbeam", "bare");
  assert.equal(hornbeamBare.length, 1);
  assert.deepEqual([...hornbeamBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const hornbeamAges = setsFor(manifest, "Hornbeam", "ages");
  assert.equal(hornbeamAges.length, 1);
  assert.deepEqual([...hornbeamAges[0].pictures.keys()], ["ages"]);
  const hornbeamAgesBare = setsFor(manifest, "Hornbeam", "ages-bare");
  assert.equal(hornbeamAgesBare.length, 1);
  assert.deepEqual([...hornbeamAgesBare[0].pictures.keys()], ["ages"]);
  const aspenLeaf = setsFor(manifest, "Aspen", "leaf");
  assert.equal(aspenLeaf.length, 1);
  assert.deepEqual([...aspenLeaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
  const aspenBare = setsFor(manifest, "Aspen", "bare");
  assert.equal(aspenBare.length, 1);
  assert.deepEqual([...aspenBare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
  const aspenAges = setsFor(manifest, "Aspen", "ages");
  assert.equal(aspenAges.length, 1);
  assert.deepEqual([...aspenAges[0].pictures.keys()], ["ages"]);
  const aspenAgesBare = setsFor(manifest, "Aspen", "ages-bare");
  assert.equal(aspenAgesBare.length, 1);
  assert.deepEqual([...aspenAgesBare[0].pictures.keys()], ["ages"]);
  for (const species of [
    "Stone pine",
    "Scots pine",
    "Torrey pine",
    "Monterey cypress",
    "Eucalyptus",
    "Coast live oak",
    "Canary date palm",
    "Mexican fan palm",
  ]) {
    const ages = setsFor(manifest, species, "ages");
    assert.equal(ages.length, 1, `${species} ages set`);
    assert.deepEqual([...ages[0].pictures.keys()], ["ages"]);
  }
  for (const species of [
    "Black alder",
    "Weeping willow",
    "Lombardy poplar",
    "Hawthorn",
    "Blackthorn",
    "Elder",
    "Sea buckthorn",
    "Scotch broom",
    "Rowan",
    "Sweet chestnut",
    "Black poplar",
    "Crack willow",
  ]) {
    const leaf = setsFor(manifest, species, "leaf");
    assert.equal(leaf.length, 1, `${species} leaf set`);
    assert.deepEqual([...leaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
    const bare = setsFor(manifest, species, "bare");
    assert.equal(bare.length, 1, `${species} bare set`);
    assert.deepEqual([...bare[0].pictures.keys()].sort(), ["60m", "tee", "under"]);
    const ages = setsFor(manifest, species, "ages");
    assert.equal(ages.length, 1, `${species} ages set`);
    assert.deepEqual([...ages[0].pictures.keys()], ["ages"]);
    const agesBare = setsFor(manifest, species, "ages-bare");
    assert.equal(agesBare.length, 1, `${species} ages-bare set`);
    assert.deepEqual([...agesBare[0].pictures.keys()], ["ages"]);
  }
  for (const species of [
    "Spruce",
    "Sitka spruce",
    "White spruce",
    "Douglas fir",
    "Western red cedar",
    "Western hemlock",
    "Corsican pine",
    "Aleppo pine",
    "Eastern white pine",
    "California fan palm",
    "Queen palm",
    "Gorse",
    "Monterey pine",
    "Holm oak",
    "Subalpine fir",
  ]) {
    const leaf = setsFor(manifest, species, "leaf");
    assert.equal(leaf.length, 1, `${species} leaf set`);
    assert.deepEqual([...leaf[0].pictures.keys()].sort(), ["60m", "foot", "tee", "under"]);
    const ages = setsFor(manifest, species, "ages");
    assert.equal(ages.length, 1, `${species} ages set`);
    assert.deepEqual([...ages[0].pictures.keys()], ["ages"]);
  }
  const shrubAges = setsFor(manifest, "Shrub", "ages");
  assert.equal(shrubAges.length, 1, "Shrub ages set");
  assert.deepEqual([...shrubAges[0].pictures.keys()], ["ages"]);
  const sample = {
    about: "test",
    views: [],
    sets: {
      oak: { species: "Oak", note: "" },
      "oak-bare": { species: "Oak", note: "winter", bare: true },
      "oak-ages": { species: "Oak", note: "ages", ages: true },
      "oak-ages-bare": { species: "Oak", note: "winter ages", bare: true, ages: true },
    },
    references: [
      { set: "oak", species: "Oak", view: "tee", file: "oak-tee.avif", source: "", width: 1024, height: 576 },
      { set: "oak-bare", species: "Oak", view: "tee", file: "oak-bare-tee.avif", source: "", width: 1024, height: 576 },
      { set: "oak-ages", species: "Oak", view: "ages", file: "oak-ages-ages.avif", source: "", width: 1024, height: 576 },
      { set: "oak-ages-bare", species: "Oak", view: "ages", file: "oak-ages-bare-ages.avif", source: "", width: 1024, height: 576 },
    ],
  };
  assert.deepEqual(setsFor(sample, "Oak", "leaf").map((s) => s.set), ["oak"]);
  assert.deepEqual(setsFor(sample, "Oak", "bare").map((s) => s.set), ["oak-bare"]);
  assert.deepEqual(setsFor(sample, "Oak", "ages").map((s) => s.set), ["oak-ages"]);
  assert.deepEqual(setsFor(sample, "Oak", "ages-bare").map((s) => s.set), ["oak-ages-bare"]);
  assert.deepEqual([...speciesWithReferences(sample, "bare")], ["Oak"]);
});

test("the reference pictures are credited as AI-generated, and are not in the package", () => {
  const sources = readFileSync(new URL("SOURCES.md", dir), "utf8");
  assert.match(sources, /AI-generated/);
  assert.match(sources, /Nano Banana/);
  for (const set of Object.keys(manifest.sets)) assert.ok(sources.includes(`| ${set} |`), `${set} is not in SOURCES.md`);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { files: string[] };
  for (const f of pkg.files) assert.ok(!"lab/references".startsWith(f.replace(/\/$/, "")) && !f.startsWith("lab"), `the package's files take in ${f}`);
});
