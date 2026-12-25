// Reading flora presets (`parseFloraSpecies`): what the lab's import and the studio's MCP tools accept.

import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  ALL_FLORA_SPECIES,
  FLORA_SPECIES,
  FLORA_SPECIES_RULES,
  MAX_FLORA_SPECIES,
  checkFloraSpecies,
  evalFloraSeason,
  packFlora,
  parseFloraSpecies,
} from "../src/index.ts";

const fern = FLORA_SPECIES.ladyFern;

test("every shipped species reads back as itself, alone, as a list, and through JSON", () => {
  for (const sp of ALL_FLORA_SPECIES) {
    const one = parseFloraSpecies(JSON.parse(JSON.stringify(sp)));
    assert.equal(one.error, null, `${sp.id}: ${one.error}`);
    assert.deepEqual(one.species, [sp]);
  }
  const all = parseFloraSpecies([...ALL_FLORA_SPECIES]);
  assert.equal(all.error, null);
  assert.deepEqual(all.species, ALL_FLORA_SPECIES);
});

test("what comes back is a copy", () => {
  const given = { ...fern };
  const read = parseFloraSpecies(given).species!;
  read[0].height = 99;
  assert.equal(given.height, fern.height);
});

const bad: [string, unknown, RegExp][] = [
  ["nothing", undefined, /species 0 is not an object/],
  ["an empty list", [], /not a species/],
  ["a missing setting", (({ season: _s, ...rest }) => rest)(fern), /season is missing/],
  ["a misspelt setting", { ...fern, stifness: 0.5 }, /"stifness" is not a flora species setting/],
  ["text for a number", { ...fern, height: "0.8" }, /height is not a number/],
  ["infinity", { ...fern, maxRange: Number.POSITIVE_INFINITY }, /maxRange is not a number/],
  ["no height", { ...fern, height: 0 }, /height is 0, outside/],
  ["half a part", { ...fern, parts: 6.5 }, /parts is not a whole number/],
  ["no parts", { ...fern, parts: 0 }, /parts is 0, outside 1 to 32/],
  ["a leaf form between codes", { ...fern, pinnate: 0.5 }, /pinnate is not a whole number/],
  ["an unknown leaf form", { ...fern, pinnate: 3 }, /pinnate is 3, outside 0 to 2/],
  ["an accent share above 1", { ...fern, accentShare: 1.2 }, /accentShare is 1.2, outside 0 to 1/],
  ["an unknown archetype", { ...fern, archetype: "shrub" }, /archetype is not one of cushion/],
  ["an unknown season", { ...fern, season: "summer" }, /season is not one of evergreen, deciduous, vernal, heather, autumnFungi/],
  ["a colour name", { ...fern, accentColor: "russet" }, /accentColor is not a hex colour/],
  ["an empty name", { ...fern, name: "" }, /name is empty/],
  ["a repeated id", [fern, { ...fern, name: "Copy" }], /species 1 \(Copy\): id "ladyFern" is used twice/],
  ["too many", Array.from({ length: MAX_FLORA_SPECIES + 1 }, (_, i) => ({ ...fern, id: `f${i}` })), new RegExp(`more than ${MAX_FLORA_SPECIES} species`)],
];
for (const [what, value, why] of bad) {
  test(`refuses ${what}`, () => {
    const read = parseFloraSpecies(value);
    assert.equal(read.species, null);
    assert.match(read.error ?? "", why);
    assert.equal(checkFloraSpecies(value), read.error);
  });
}

test("a latin name may be left blank", () => {
  assert.equal(checkFloraSpecies({ ...fern, latin: "" }), null);
});

test("a seeded fuzz: anything accepted is within every rule, has a season, and places a plant", () => {
  let s = 11;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const keys = Object.keys(FLORA_SPECIES_RULES);
  const odd = [0, -1, 1, 0.5, 2, 9999, Number.NaN, "", "#123456", "#xyzxyz", null, [], {}, false, "forb", "vernal", 12, 33];
  let accepted = 0;
  for (let n = 0; n < 4000; n++) {
    const sp: Record<string, unknown> = { ...ALL_FLORA_SPECIES[Math.floor(rand() * ALL_FLORA_SPECIES.length)] };
    for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) {
      const key = keys[Math.floor(rand() * keys.length)];
      if (rand() < 0.1) delete sp[key];
      else sp[key] = odd[Math.floor(rand() * odd.length)];
    }
    const read = parseFloraSpecies(sp);
    if (read.error !== null) continue;
    accepted++;
    const [f] = read.species;
    for (const [key, rule] of Object.entries(FLORA_SPECIES_RULES)) {
      const v = (f as unknown as Record<string, unknown>)[key];
      if (rule.kind === "number") assert.ok(typeof v === "number" && v >= rule.min && v <= rule.max, `${key} = ${String(v)}`);
    }
    const season = evalFloraSeason(f.season, 200);
    assert.ok(Number.isFinite(season.scale + season.bloom + season.autumn));
    assert.ok(packFlora([{ x: 0, z: 0, species: 0 }], read.species).every(Number.isFinite));
  }
  assert.ok(accepted > 200, `some mutations are valid (${accepted})`);
});

test("every shipped species has a reference plate for the lab (lab/references/<id in kebab case>.jpg)", () => {
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  for (const sp of ALL_FLORA_SPECIES) {
    const p = resolve(import.meta.dirname, "../lab/references", `${kebab(sp.id)}.jpg`);
    assert.ok(statSync(p).size > 15_000, `${p} is a plate`);
  }
});
