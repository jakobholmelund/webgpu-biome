// Placing plants by hand (`packFlora`): what a first scene writes instead of eight floats a plant.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FLORA_SPECIES, FLORA_STRIDE, packFlora, readFlora } from "../src/index.ts";

const species = [FLORA_SPECIES.ladyFern, FLORA_SPECIES.heather];
const fern = species[0];

test("a plant takes its species' size, its own seed and yaw, and the ground it stands on", () => {
  const rows = packFlora([{ x: 1, z: 2, species: 0 }, { x: -1, z: 0, species: fern, scale: 1.2, yaw: 0.4, seed: 7 }], species, (x, z) => 0.5 + x + z);
  assert.equal(rows.length, 2 * FLORA_STRIDE);
  const a = readFlora(rows, 0);
  assert.deepEqual([a.x, a.y, a.z, a.species], [1, 3.5, 2, 0]);
  assert.ok(Math.abs(a.height - fern.height) < 1e-5 && Math.abs(a.radius - fern.radius) < 1e-5);
  assert.ok(Number.isInteger(a.seed) && a.seed >= 0 && a.seed < 1_000_000);
  assert.ok(a.yaw >= 0 && a.yaw < Math.PI * 2);
  const b = readFlora(rows, 1);
  assert.deepEqual([b.y, b.species, b.seed], [-0.5, 0, 7]);
  assert.ok(Math.abs(b.height - fern.height * 1.2) < 1e-5);
  // The same list packs the same rows.
  assert.deepEqual(packFlora([{ x: 1, z: 2, species: 0 }], species, (x, z) => 0.5 + x + z), rows.subarray(0, FLORA_STRIDE));
});

test("a plant placed by hand packs as the ferns-on-a-bank example's hand-written row did", () => {
  const ground = (x: number, z: number) => -0.12 * z + 0.3 * Math.sin(x * 0.25);
  const old = new Float32Array([0, ground(0, 0), 0, 0, fern.height * 1.1, fern.radius * 1.1, 0.4, 7]);
  assert.deepEqual(packFlora([{ x: 0, z: 0, species: 0, scale: 1.1, yaw: 0.4, seed: 7 }], species, ground), old);
});

test("a species not in the list, or a number that is no number, is refused with what is wrong", () => {
  assert.throws(() => packFlora([{ x: 0, z: 0, species: 5 }], species), /species 5 is not in the species list/);
  assert.throws(() => packFlora([{ x: 0, z: 0, species: FLORA_SPECIES.bluebell }], species), /"Bluebell"|is not in the species list/);
  assert.throws(() => packFlora([{ x: 0, z: Number.POSITIVE_INFINITY, species: 0 }], species), /placement 0's z is Infinity/);
  assert.throws(() => readFlora(new Float32Array(3), 0), /no row 0/);
});
