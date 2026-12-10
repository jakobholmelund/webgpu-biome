// Placing rocks by hand (`packRocks`): what a first scene writes instead of eight floats a stone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ROCK_SPECIES, ROCK_STRIDE, packRocks, readRock, scatterRocks } from "../src/index.ts";

const species = [ROCK_SPECIES.graniteErratic, ROCK_SPECIES.basaltColumnCrag];
const erratic = species[0];

test("a stone takes its species' size, its own seed and yaw, and the ground it stands on", () => {
  const rows = packRocks([{ x: 2, z: -3, species: 0 }, { x: 4, z: 1, species: erratic, scale: 1.5, yaw: 0.6, seed: 17 }], species, () => 1.25);
  assert.equal(rows.length, 2 * ROCK_STRIDE);
  const a = readRock(rows, 0);
  assert.deepEqual([a.x, a.y, a.z, a.species], [2, 1.25, -3, 0]);
  assert.ok(Math.abs(a.height - erratic.height) < 1e-5 && Math.abs(a.radius - erratic.radius) < 1e-5);
  assert.ok(Number.isInteger(a.seed) && a.seed >= 0 && a.seed < 1_000_000);
  assert.ok(a.yaw >= 0 && a.yaw < Math.PI * 2);
  const b = readRock(rows, 1);
  assert.equal(b.species, 0, "a species given as itself is found in the list");
  assert.ok(Math.abs(b.height - erratic.height * 1.5) < 1e-5);
  assert.ok(Math.abs(b.yaw - 0.6) < 1e-6);
  assert.equal(b.seed, 17);
  // The same list packs the same rows: seeds come from places in the list, not from chance.
  assert.deepEqual(packRocks([{ x: 2, z: -3, species: 0 }], species, () => 1.25), rows.subarray(0, ROCK_STRIDE));
});

test("on a slope a stone is seated on the lowest ground about its foot, as scatterRocks seats one", () => {
  const slope = (x: number) => 0.4 * x; // a steep bank rising east
  const level = readRock(packRocks([{ x: 0, z: 0, species: 0 }], species, () => 0), 0);
  const banked = readRock(packRocks([{ x: 0, z: 0, species: 0 }], species, slope), 0);
  assert.equal(level.y, 0);
  assert.ok(banked.y < 0, `seated below the ground at its centre: ${banked.y}`);
  assert.ok(banked.y >= -erratic.height * 0.52 - 1e-6, "never more than half its height");
  // A stone scattered on the same bank, well inside its plot, is seated by the same rule.
  const scattered = scatterRocks({
    x0: -40, z0: -40, width: 80, depth: 80, maxInstances: 400, seed: 3, species,
    sampleAt: (x, z) => ({ x, z, height: slope(x), normalX: -0.37, normalY: 0.93, normalZ: 0, slopeDeg: 21.8, concavity: 0, moisture: 0.4, soilPh: 6, fertility: 0.4, exposure: 0.6 }),
    rules: [{ speciesIndex: 0, mode: "outcrop", spacing: 6, suitability: () => 1, scaleRange: [1, 1] }],
  });
  let compared = 0;
  for (let i = 0; i < scattered.count; i++) {
    const s = readRock(scattered.instances, i);
    if (Math.abs(s.x) > 30 || Math.abs(s.z) > 30 || Math.abs(s.radius - erratic.radius) > 1e-4) continue;
    const byHand = readRock(packRocks([{ x: s.x, z: s.z, species: 0 }], species, slope), 0);
    assert.ok(Math.abs(byHand.y - s.y) < 1e-4, `hand ${byHand.y} vs scatter ${s.y}`);
    assert.ok(Math.abs(byHand.height - s.height) < 1e-4, `height: hand ${byHand.height} vs scatter ${s.height}`);
    compared++;
  }
  assert.ok(compared > 0, "some scattered stones to compare with");
});

test("sink lowers a stone; y given outright is used as it is", () => {
  const r = readRock(packRocks([{ x: 0, y: 3, z: 0, species: 1, sink: 0.25 }], species, () => 99), 0);
  assert.equal(r.y, 2.75);
});

test("packRocks aligns cliffs downslope when yaw is omitted on sloped ground", () => {
  const dropPlusZ = readRock(packRocks([{ x: 0, z: 0, species: 1 }], species, (_x, z) => -0.4 * z), 0);
  const dropPlusX = readRock(packRocks([{ x: 0, z: 0, species: 1 }], species, (x) => -0.4 * x), 0);
  assert.ok(Math.abs(dropPlusZ.yaw - 0) < 1e-4 || Math.abs(dropPlusZ.yaw - Math.PI * 2) < 1e-4, `expected ~0, got ${dropPlusZ.yaw}`);
  assert.ok(Math.abs(dropPlusX.yaw - Math.PI / 2) < 1e-4, `expected ~PI/2, got ${dropPlusX.yaw}`);
});

test("a species not in the list, or a number that is no number, is refused with what is wrong", () => {
  assert.throws(() => packRocks([{ x: 0, z: 0, species: 2 }], species), /species 2 is not in the species list/);
  assert.throws(() => packRocks([{ x: 0, z: 0, species: ROCK_SPECIES.limestoneKarstLedge }], species), /is not in the species list/);
  assert.throws(() => packRocks([{ x: Number.NaN, z: 0, species: 0 }], species), /placement 0's x is NaN/);
  assert.throws(() => packRocks([{ x: 0, z: 0, species: 0, scale: 0 }], species), /scale is 0/);
  assert.throws(() => readRock(new Float32Array(ROCK_STRIDE), 1), /no row 1/);
});
