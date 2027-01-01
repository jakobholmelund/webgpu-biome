// Reading a preset's species (`parseSpecies`, `checkSpecies`): what passes can be copied and drawn, an
// older preset still reads, and a setting of the wrong shape is turned away with its name.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADS, paintSeedHeads } from "../src/seedHeads.ts";
import { SCENES, TURF_INSPECTIONS, TURF_VIEWS } from "../lab/scenes.ts";
import { CONDITIONS, conditionKey, conditionSpecies } from "../lab/turf.ts";
import { makeMap } from "../lab/world.ts";
import { GRASSES, SPECIES_SLOTS, STARTER_SPECIES, type Species, TURF_SPECIES, checkSpecies, cloneSpecies, makeSpeciesTable, packSpecies, parseSpecies } from "../src/species.ts";

/** A species as a preset carries it: through JSON, as the lab saves and loads it. */
const viaJson = (list: readonly Species[]) => JSON.parse(JSON.stringify(list)) as Record<string, unknown>[];

test("Golf Turf puts each ball on its intended cut and keeps the five cameras on the plot", () => {
  const cuts = SCENES.filter(sc => sc.turfView);
  assert.deepEqual(cuts.map(sc => sc.species[sc.row].height * 1000), [3.2, 8, 11, 32, 60]);
  assert.equal(Object.keys(TURF_VIEWS).length, 5);
  const shared = makeMap(null, cuts[0].species.length, cuts[0].layout);
  for (const sc of cuts) {
    assert.ok(sc.ball && sc.turfView);
    if (sc.id !== "golf-rough") assert.equal(sc.layout, cuts[0].layout);
    const map = sc.layout === cuts[0].layout ? shared : makeMap(null, sc.species.length, sc.layout);
    assert.equal(sc.ball.ahead, TURF_VIEWS[sc.turfView].ahead);
    const { x, z, yaw } = sc.view;
    const bx = x - Math.sin(yaw) * sc.ball.ahead;
    const bz = z - Math.cos(yaw) * sc.ball.ahead;
    const i = Math.floor((bx - map.x0) / map.cell);
    const j = Math.floor((bz - map.z0) / map.cell);
    assert.equal(map.ids[j * map.nx + i], sc.row, sc.id);
    for (const { ahead } of Object.values(TURF_VIEWS)) {
      assert.ok(Math.abs(bx + Math.sin(yaw) * ahead) < 64);
      assert.ok(Math.abs(bz + Math.cos(yaw) * ahead) < 64);
    }
  }
});

test("the cut inspection cameras aim between the two advertised cuts", () => {
  const { graze, ...edges } = TURF_INSPECTIONS;
  assert.equal(Object.keys(edges).length, 7);
  for (const id of ["golf-fairway", "golf-rough"]) {
    const scene = SCENES.find(sc => sc.id === id)!;
    const map = makeMap(null, scene.species.length, scene.layout);
    for (const [key, { x, z, cuts, label }] of Object.entries(edges)) {
      if (key === "fairway-rough" && id !== "golf-rough") continue;
      const j = Math.floor((z - map.z0) / map.cell);
      const pair = [-0.17, 0.17].map(dx => map.ids[j * map.nx + Math.floor((x + dx - map.x0) / map.cell)]);
      assert.deepEqual(pair, cuts, label);
    }
  }
});

test("cut conditions are repeatable and reversible, and leave the rough alone", () => {
  const original = cloneSpecies(TURF_SPECIES);
  const list = cloneSpecies(original);
  for (const key of Object.keys(CONDITIONS)) {
    conditionSpecies(list, original, conditionKey(key));
    const once = cloneSpecies(list);
    conditionSpecies(list, original, conditionKey(key));
    assert.deepEqual(list, once);
    assert.deepEqual(list.slice(4), original.slice(4));
    assert.equal(checkSpecies(list), null);
    if (key === "grown") assert.ok(list[0].height > original[0].height && list[0].lay < original[0].lay);
  }
  conditionSpecies(list, original, conditionKey("unknown"));
  assert.deepEqual(list, original);
});

/** The settings a species has gained since the first presets: an old preset has none of them. */
const LATER = ["leafTexture", "textureMode", "textureStrength", "textureCutout", "tussock", "stem", "flower", "seedShare", "seedShape", "clumpScale", "blooms", "cutTip", "edgeBlend", "patchKind", "patchSite", "patch", "patchSize", "patchTint", "patchTall", "lay", "groundDetail", "groundTile", "heightCap", "patchEdge", "mosaic", "mosaicSize", "soil", "scorch"];

test("every species the package ships reads back as itself", () => {
  const all = [...STARTER_SPECIES, ...TURF_SPECIES, ...Object.values(GRASSES)];
  for (let i = 0; i < all.length; i += 16) {
    const list = all.slice(i, i + 16);
    const read = parseSpecies(viaJson(list));
    assert.equal(read.error, null, read.error ?? "");
    assert.deepEqual(read.species, cloneSpecies(list));
  }
});

test("the species table shares the short-cut fade without clipping stems or textured silhouettes", () => {
  const table = makeSpeciesTable();
  const grass = GRASSES.ryeFirstCut;
  const textured = { ...grass, leafTexture: "reed", textureCutout: true };
  packSpecies([GRASSES.bentGreen, grass, { ...grass, tip: "square", height: 0.043 }, { ...grass, height: 0.054 },
    { ...grass, stem: 1 }, { ...grass, tip: "point" }, textured, GRASSES.rough], table, new Map([["reed", 0]]));
  const weight = (k: number) => table[k * SPECIES_SLOTS + 20].z;
  const solid = (k: number) => table[k * SPECIES_SLOTS + 20].w;
  // Rough keeps solid blades against the sky after the short-cut effects have faded out.
  assert.deepEqual([0, 1, 3, 4, 5, 6, 7].map(weight), [1, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(solid), [1, 1, 1, 1, 0, 0, 0, 1]);
  assert.ok(Math.abs(weight(2) - 0.5) < 1e-6);
  packSpecies([textured], table);
  assert.equal(weight(0), 1);
  assert.equal(weight(1), 0);
  assert.equal(solid(1), 0);
});

test("a seed shape selects a distinct deterministic cutout and leaves the stalk intact", () => {
  const table = makeSpeciesTable();
  const species = [GRASSES.fescueInSeed, GRASSES.crestedDogsTail, GRASSES.yorkshireFog, GRASSES.cottonGrass, GRASSES.wheat, GRASSES.oat];
  packSpecies([...species, GRASSES.rough], table);
  const width = 64, height = 256, stride = width * height * 4;
  const pixels = new Uint8Array(stride * HEADS.length);
  paintSeedHeads(pixels, width, height);
  const again = pixels.slice().fill(123);
  paintSeedHeads(again, width, height);
  assert.deepEqual(pixels, again);
  const coverage = new Set<number>();
  for (const [layer, head] of HEADS.entries()) {
    assert.equal(species[layer].seedShape, head.shape);
    assert.deepEqual(table[layer * SPECIES_SLOTS + 20].toArray(), [layer, head.breadth, 0, 0]);
    const alpha = pixels.subarray(layer * stride, (layer + 1) * stride).filter((_, i) => i % 4 === 3);
    assert.ok(alpha.subarray(0, width).every((a) => a === 255));
    for (let y = 1; y < height * 0.95; y++) assert.ok(alpha[y * width + width / 2] > 127);
    assert.ok(alpha.subarray(width).some((a) => a === 0));
    coverage.add(alpha.reduce((n, a) => n + a, 0));
  }
  assert.equal(coverage.size, HEADS.length);
  assert.deepEqual(table[species.length * SPECIES_SLOTS + 20].toArray(), [-1, 0, 0, 1]);
});

test("all WORLD_GRASSES and GRASSES validate and pack cleanly", () => {
  const all = Object.values(GRASSES);
  assert.ok(all.length >= 50, `expected >= 50 named grasses, got ${all.length}`);
  for (let i = 0; i < all.length; i += 16) {
    const slice = all.slice(i, i + 16);
    assert.equal(checkSpecies(slice), null);
    const table = makeSpeciesTable();
    packSpecies(slice, table);
    assert.ok(table.every((v) => [v.x, v.y, v.z, v.w].every(Number.isFinite)));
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
    assert.equal(s.seedShape, "plain");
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
    ["seedShape", "missing", /seedShape unknown seed shape/],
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
