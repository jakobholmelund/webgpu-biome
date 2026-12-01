// Reading rock presets (`parseRockSpecies`): what the lab's import and the studio's MCP tools accept.

import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  ALL_ROCK_SPECIES,
  MAX_ROCK_SPECIES,
  MOSS_SCAN_LAYER,
  ROCK_LITHOLOGY_LAYERS,
  ROCK_SPECIES,
  ROCK_SPECIES_RULES,
  checkRockSpecies,
  packRocks,
  parseRockSpecies,
} from "../src/index.ts";

const granite = ROCK_SPECIES.graniteErratic;

test("every shipped species reads back as itself, alone, as a list, and through JSON", () => {
  for (const sp of ALL_ROCK_SPECIES) {
    const one = parseRockSpecies(JSON.parse(JSON.stringify(sp)));
    assert.equal(one.error, null, `${sp.id}: ${one.error}`);
    assert.deepEqual(one.species, [sp]);
  }
  const all = parseRockSpecies([...ALL_ROCK_SPECIES]);
  assert.equal(all.error, null);
  assert.deepEqual(all.species, ALL_ROCK_SPECIES);
});

test("what comes back is a copy", () => {
  const given = { ...granite };
  const read = parseRockSpecies(given).species!;
  read[0].height = 99;
  assert.equal(given.height, granite.height);
});

test("the lithology layers a species may name are the scan layers before moss", () => {
  assert.equal(ROCK_LITHOLOGY_LAYERS, MOSS_SCAN_LAYER);
});

const bad: [string, unknown, RegExp][] = [
  ["nothing", undefined, /species 0 is not an object/],
  ["an empty list", [], /not a species/],
  ["a number", 4, /not an object/],
  ["a missing setting", (({ embed: _e, ...rest }) => rest)(granite), /embed is missing/],
  ["a misspelt setting", { ...granite, heigth: 2 }, /"heigth" is not a rock species setting/],
  ["text for a number", { ...granite, height: "2" }, /height is not a number/],
  ["NaN", { ...granite, radius: Number.NaN }, /radius is not a number/],
  ["a negative size", { ...granite, height: -1 }, /height is -1, outside/],
  ["a moss share above 1", { ...granite, mossAffinity: 1.5 }, /mossAffinity is 1.5, outside 0 to 1/],
  ["half a scan layer", { ...granite, scanLayer: 1.5 }, /scanLayer is not a whole number/],
  ["the moss layer as stone", { ...granite, scanLayer: MOSS_SCAN_LAYER }, /scanLayer is 5, outside 0 to 4/],
  ["an unknown archetype", { ...granite, archetype: "monolith" }, /archetype is not one of erratic, cliff, talus, cobble/],
  ["a colour name", { ...granite, baseColor: "grey" }, /baseColor is not a hex colour/],
  ["a short hex", { ...granite, veinColor: "#888" }, /veinColor is not a hex colour/],
  ["an empty id", { ...granite, id: " " }, /id is empty/],
  ["a repeated id", [granite, { ...granite, name: "Copy" }], /species 1 \(Copy\): id "graniteErratic" is used twice/],
  ["too many", Array.from({ length: MAX_ROCK_SPECIES + 1 }, (_, i) => ({ ...granite, id: `g${i}` })), /more than 16 species/],
];
for (const [what, value, why] of bad) {
  test(`refuses ${what}`, () => {
    const read = parseRockSpecies(value);
    assert.equal(read.species, null);
    assert.match(read.error ?? "", why);
    assert.equal(checkRockSpecies(value), read.error);
  });
}

test("a seeded fuzz: anything accepted is within every rule and places a stone", () => {
  let s = 7;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const keys = Object.keys(ROCK_SPECIES_RULES);
  const odd = [0, -1, 1, 0.5, 2, 9999, Number.NaN, Number.POSITIVE_INFINITY, "", "#123456", "#xyzxyz", null, [], {}, true, "cliff", 3, 4.5];
  let accepted = 0;
  for (let n = 0; n < 4000; n++) {
    const sp: Record<string, unknown> = { ...ALL_ROCK_SPECIES[Math.floor(rand() * ALL_ROCK_SPECIES.length)] };
    for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) {
      const key = keys[Math.floor(rand() * keys.length)];
      if (rand() < 0.1) delete sp[key];
      else sp[key] = odd[Math.floor(rand() * odd.length)];
    }
    const read = parseRockSpecies(sp);
    if (read.error !== null) continue;
    accepted++;
    const [r] = read.species;
    for (const [key, rule] of Object.entries(ROCK_SPECIES_RULES)) {
      const v = (r as unknown as Record<string, unknown>)[key];
      if (rule.kind === "number") assert.ok(typeof v === "number" && v >= rule.min && v <= rule.max, `${key} = ${String(v)}`);
    }
    const rows = packRocks([{ x: 0, z: 0, species: 0 }], read.species, () => 0);
    assert.ok(rows.every(Number.isFinite));
  }
  assert.ok(accepted > 200, `some mutations are valid (${accepted})`);
});

test("every shipped species has a reference plate for the lab (lab/references/<id in kebab case>.jpg)", () => {
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  for (const sp of ALL_ROCK_SPECIES) {
    const p = resolve(import.meta.dirname, "../lab/references", `${kebab(sp.id)}.jpg`);
    assert.ok(statSync(p).size > 15_000, `${p} is a plate`);
  }
});
