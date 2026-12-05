// A species' ground layer carried from one grass to another (`groundLayer`, `setGroundLayer`): what a host
// that makes a new grass for each scene does so as not to bake the same layers again. No GPU: the layers are
// what the grass keeps, and putting one in reads nothing back from the card.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { GROUND_LAYER_SIZE, STARTER_SPECIES, createGrass, heightGrid, speciesMap } from "../src/index.ts";

Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
(globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };

const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };
const make = (rows: number) => {
  const species = Array.from({ length: rows }, (_, i) => STARTER_SPECIES[i % STARTER_SPECIES.length]);
  return createGrass({ height: heightGrid(terrain), map: speciesMap({ ids: new Uint8Array(N * N).map((_, i) => i % rows), nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, rows), species });
};
const BYTES = GROUND_LAYER_SIZE * GROUND_LAYER_SIZE * 4;
const pattern = (seed: number) => {
  const px = new Uint8Array(BYTES);
  for (let i = 0; i < BYTES; i++) px[i] = (i * 31 + seed * 7 + (i >> 12)) & 255;
  return px;
};

test("a row has no layer until one is baked or put in", () => {
  const grass = make(3);
  assert.equal(grass.groundLayer(0), null);
  assert.equal(grass.groundLayer(2), null);
  assert.equal(grass.groundLayer(40), null);
  assert.equal(grass.groundLayer(-1), null);
});

test("a layer taken from one grass and put in another is the same bytes, and a copy", () => {
  const first = make(3);
  const baked = pattern(1);
  first.setGroundLayer(1, baked);
  const carried = first.groundLayer(1);
  assert.ok(carried);
  assert.equal(carried.length, BYTES);
  assert.deepEqual(carried, baked);
  // (A copy: changing it changes nothing kept.)
  carried[0] ^= 255;
  assert.deepEqual(first.groundLayer(1), baked);
  carried[0] ^= 255;

  // A new grass, as a host makes for its next scene, with more species than the first: the layer goes in before
  // any frame, in a row the new grass has not yet made room for.
  const next = make(6);
  next.setGroundLayer(4, carried);
  assert.deepEqual(next.groundLayer(4), baked);
  assert.equal(next.groundLayer(1), null);
  // (The other rows' layers are kept when room is made for a later one.)
  next.setGroundLayer(0, pattern(2));
  next.setGroundLayer(5, pattern(3));
  assert.deepEqual(next.groundLayer(0), pattern(2));
  assert.deepEqual(next.groundLayer(4), baked);
  assert.deepEqual(next.groundLayer(5), pattern(3));
});

test("an RGBA picture's own pixels go in as well (Uint8ClampedArray)", () => {
  const grass = make(2);
  const clamped = new Uint8ClampedArray(pattern(5).buffer);
  grass.setGroundLayer(0, clamped);
  assert.deepEqual(grass.groundLayer(0), pattern(5));
});

test("null takes a row's layer away", () => {
  const grass = make(2);
  grass.setGroundLayer(1, pattern(4));
  grass.setGroundLayer(1, null);
  assert.equal(grass.groundLayer(1), null);
});

test("a layer of the wrong size, or a row that is not a species' row, is refused", () => {
  const grass = make(2);
  assert.throws(() => grass.setGroundLayer(0, new Uint8Array(512 * 512 * 4)), /1024 by 1024 RGBA/);
  assert.throws(() => grass.setGroundLayer(-1, pattern(0)), /not a species' row/);
  assert.throws(() => grass.setGroundLayer(1.5, pattern(0)), /not a species' row/);
  assert.throws(() => grass.setGroundLayer(999, pattern(0)), /not a species' row/);
});

test("readGroundLayer gives what groundLayer does once a layer can be had, and null for a row without one", async () => {
  const grass = make(3);
  grass.setGroundLayer(2, pattern(6));
  assert.deepEqual(await grass.readGroundLayer(2), pattern(6));
  assert.equal(await grass.readGroundLayer(0), null);
  assert.equal(await grass.readGroundLayer(-1), null);
  assert.equal(await grass.readGroundLayer(999), null);
});
