// Reading a preset's species (`parseSpecies`, `checkSpecies`): what passes can be copied and drawn, an
// older preset still reads, and a setting of the wrong shape is turned away with its name.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import { GRASSES, SPECIES_SLOTS, STARTER_SPECIES, type Species, TURF_SPECIES, checkSpecies, cloneSpecies, makeSpeciesTable, packSpecies, parseSpecies } from "../src/species.ts";

/** A species as a preset carries it: through JSON, as the lab saves and loads it. */
const viaJson = (list: readonly Species[]) => JSON.parse(JSON.stringify(list)) as Record<string, unknown>[];

/** The settings a species has gained since the first presets: an old preset has none of them. */
const LATER = ["leafTexture", "textureMode", "textureStrength", "textureCutout", "tussock", "stem", "flower", "seedShare", "clumpScale", "blooms", "cutTip", "edgeBlend", "patchKind", "patchSite", "patch", "patchSize", "patchTint", "patchTall", "lay", "groundDetail", "groundTile", "heightCap", "patchEdge", "mosaic", "mosaicSize", "soil", "scorch"];

test("every species the package ships reads back as itself", () => {
  const all = [...STARTER_SPECIES, ...TURF_SPECIES, ...Object.values(GRASSES)];
  for (let i = 0; i < all.length; i += 16) {
    const list = all.slice(i, i + 16);
    const read = parseSpecies(viaJson(list));
    assert.equal(read.error, null, read.error ?? "");
    assert.deepEqual(read.species, cloneSpecies(list));
  }
});

test("an older preset, without the settings added since, still reads and is filled in", () => {
  const old = viaJson(TURF_SPECIES).map((s) => {
    for (const key of LATER) delete s[key];
    return s;
  });
  assert.equal(checkSpecies(old), null);
  const read = parseSpecies(old);
  assert.equal(read.error, null);
  for (const s of read.species!) {
    assert.equal(s.lay, 0);
    assert.equal(s.patchKind, "colonies");
    assert.deepEqual(s.patchTint, [1.1, 1.12, 0.88]);
    assert.deepEqual(s.blooms, []);
    assert.equal(s.soil, undefined);
  }
  // And it can be drawn: packed into the shaders' table without a hole in it.
  const table = makeSpeciesTable();
  packSpecies(read.species!, table);
  assert.ok(table.every((v) => [v.x, v.y, v.z, v.w].every(Number.isFinite)));
});

test("a preset from when a species had one flower reads, its flower turned into blooms", () => {
  const [s] = viaJson([STARTER_SPECIES[5]]);
  delete s.blooms;
  Object.assign(s, { bloom: "oxeye", bloomPerM2: 6, bloomCover: 0.1 });
  const read = parseSpecies([s]);
  assert.equal(read.error, null);
  assert.deepEqual(read.species![0].blooms, [{ flower: "oxeye", perM2: 6, cover: 0.1, site: 0, where: "drifts" }]);
  assert.equal("bloom" in read.species![0], false);
  assert.match(checkSpecies([{ ...s, bloomPerM2: "6" }]) ?? "", /species 0 .*bloomPerM2 is not a number/);
  assert.match(checkSpecies([{ ...s, bloom: 3 }]) ?? "", /bloom is not text/);
});

test("optional settings of the wrong shape are turned away, by name", () => {
  const base = viaJson([STARTER_SPECIES[0]])[0];
  const bad: [string, unknown, RegExp][] = [
    ["soil", 42, /soil is not 3 numbers \(got 42\)/],
    ["soil", [0.8], /soil is not 3 numbers \(got a list of 1\)/],
    ["soil", [0.8, 0.7, 0.6, 1], /soil is not 3 numbers/],
    ["soil", [0.8, "0.7", 0.6], /soil is not 3 numbers/],
    ["soil", null, /soil is not 3 numbers \(got null\)/],
    ["soil", "sand", /soil is not 3 numbers/],
    ["patchTint", [1, 1], /patchTint is not 3 numbers/],
    ["patchTint", 1, /patchTint is not 3 numbers/],
    ["tipTint", [1, 1], /tipTint is not 3 numbers/],
    ["seedTint", {}, /seedTint is not 3 numbers/],
    ["mosaic", "0.02", /mosaic is not a number/],
    ["mosaicSize", null, /mosaicSize is not a number/],
    ["patchEdge", true, /patchEdge is not a number/],
    ["scorch", [1], /scorch is not a number/],
    ["lay", "1", /lay is not a number/],
    ["seedShare", null, /seedShare is not a number/],
    ["patchKind", "stripes", /patchKind is not colonies, runners or blotches/],
    ["patchKind", 2, /patchKind is not colonies, runners or blotches/],
    ["textureMode", "both", /textureMode is not detail or color/],
    ["textureCutout", 1, /textureCutout is not true or false/],
    ["heightCap", 1, /heightCap is not true or false/],
    ["heightCap", "yes", /heightCap is not true or false/],
    ["leafTexture", 7, /leafTexture is not text/],
    ["blooms", {}, /blooms is not a list/],
    ["blooms", [null], /blooms 0 is not a flower/],
    ["blooms", [{ flower: "oxeye", perM2: 6, cover: 0.1, site: 0, where: "everywhere" }], /blooms 0: where is not drifts, patches or tussocks/],
    ["blooms", [{ flower: "oxeye", perM2: 6, cover: 0.1, where: "drifts" }], /blooms 0: site is not a number/],
    ["tip", "round", /tip is not point, cut or square/],
    ["color", "green", /color is not a hex colour/],
    ["height", Number.NaN, /height is not a number/],
  ];
  for (const [key, value, message] of bad) {
    const error = checkSpecies([{ ...base, [key]: value }]);
    assert.ok(error, `${key}: ${JSON.stringify(value)} passed`);
    assert.match(error, message, `${key}: ${JSON.stringify(value)}`);
    assert.match(error, /^species 0 \(Close-mown turf\): /);
  }
  // A setting a species has always had may not be left out.
  const { height: _, ...noHeight } = base;
  assert.match(checkSpecies([noHeight]) ?? "", /height is missing/);
  // Nor is a list that is not one of species read.
  assert.equal(checkSpecies([]), "not a list of species");
  assert.equal(checkSpecies({}), "not a list of species");
  assert.match(checkSpecies([base, 3]) ?? "", /species 1 is not an object/);
  assert.match(checkSpecies(Array.from({ length: 17 }, () => base)) ?? "", /more than 16/);
});

test("what passes can be copied and packed: settings shuffled, dropped and set to odd values", () => {
  // (A small, seeded generator: the same cases every run.)
  let seed = 0x2f6b1d;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const odd: unknown[] = [undefined, null, 0, -1, 1.5, 42, Number.NaN, "", "x", "#123456", "point", "cut", "colonies", "detail", true, false, [], [1], [1, 2], [1, 2, 3], [1, 2, 3, 4], ["a", "b", "c"], {}, [{ flower: "oxeye", perM2: 6, cover: 0.1, site: 0, where: "drifts" }], [null]];
  const keys = [...Object.keys(STARTER_SPECIES[0]), "heightCap", "patchEdge", "mosaic", "mosaicSize", "soil", "scorch", "bloom", "bloomPerM2", "bloomCover"];
  const sources = viaJson([...TURF_SPECIES, ...STARTER_SPECIES]);
  let passed = 0;
  for (let n = 0; n < 4000; n++) {
    const s: Record<string, unknown> = { ...pick(sources) };
    for (let j = Math.floor(rand() * 3); j >= 0; j--) {
      const key = pick(keys);
      if (rand() < 0.3) delete s[key];
      else s[key] = pick(odd);
    }
    const preset = [s];
    if (checkSpecies(preset) !== null) continue;
    passed++;
    const copy = cloneSpecies(preset as unknown as Species[]);
    const read = parseSpecies(preset);
    assert.equal(read.error, null);
    const table = makeSpeciesTable();
    packSpecies(read.species!, table);
    packSpecies(copy, table);
    assert.ok(table.every((v) => [v.x, v.y, v.z, v.w].every(Number.isFinite)), JSON.stringify(s));
  }
  assert.ok(passed > 300, `only ${passed} of the cases passed: the test is not testing what passes`);
});

test("heightCap packs into slot 19.w and defaults to 0 when omitted or false", () => {
  const capped = { ...STARTER_SPECIES[2], heightCap: true };
  const uncapped = { ...STARTER_SPECIES[2], heightCap: false };
  const omitted = { ...STARTER_SPECIES[2] };
  const table = makeSpeciesTable();
  packSpecies([capped, uncapped, omitted], table);
  assert.equal(table[0 * SPECIES_SLOTS + 19].w, 1);
  assert.equal(table[1 * SPECIES_SLOTS + 19].w, 0);
  assert.equal(table[2 * SPECIES_SLOTS + 19].w, 0);
  const parsed = parseSpecies(viaJson([capped, uncapped, omitted]));
  assert.equal(parsed.error, null);
  assert.equal(parsed.species![0].heightCap, true);
  assert.equal(parsed.species![1].heightCap, false);
  assert.equal(parsed.species![2].heightCap, undefined);
});
