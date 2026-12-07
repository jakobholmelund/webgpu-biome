// The trees' vertices as 16-bit floats (half.ts): each number the nearest 16-bit one, three at a vertex laid as
// four, and indices 16-bit only where all of them fit.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHalf, halfAttribute, heldHalf, indexAttribute, toHalf } from "../src/half.ts";

test("toHalf gives the nearest 16-bit float, ties to the even one", () => {
  const values = [0, -0, 1, -1, 0.5, 2 / 3, 1e-3, 6.1e-5, 5.96e-8, 3e-8, 1e-9, 0.1, 15.71, 284, 2048, 2049, 2051, 65504, 65519, 65520, 1e6, -22.81];
  let s = 7;
  for (let i = 0; i < 4000; i++) {
    s = (s * 16807) % 2147483647;
    values.push(((s / 2147483647) * 2 - 1) * 10 ** ((i % 12) - 6));
  }
  for (const v of values) {
    const f = Math.fround(v);
    const h = toHalf(v);
    const got = fromHalf(h);
    if (!Number.isFinite(got)) {
      assert.ok(Math.abs(f) >= 65520, `${v} went to infinity`);
      continue;
    }
    // (No 16-bit float either side of it nearer.)
    const mag = h & 0x7fff;
    for (const other of [mag - 1, mag + 1]) {
      if (other < 0 || other >= 0x7c00) continue;
      const o = fromHalf((h & 0x8000) | other);
      assert.ok(Math.abs(o - f) >= Math.abs(got - f), `${v}: ${got}, but ${o} is nearer`);
      if (Math.abs(o - f) === Math.abs(got - f)) assert.equal(mag & 1, 0, `${v}: a tie not to the even one`);
    }
  }
  assert.equal(toHalf(2049), toHalf(2048));
  assert.equal(fromHalf(toHalf(2051)), 2052);
  assert.equal(toHalf(Infinity), 0x7c00);
  assert.ok(Number.isNaN(fromHalf(toHalf(NaN))));
  // (Whole numbers to 2048, as the wood's ids and a bone's number are, come back as they were.)
  for (let n = -2048; n <= 2048; n++) assert.equal(fromHalf(toHalf(n)), n);
});

test("halfAttribute lays three at a vertex as four, the fourth nought, and two or four as they are", () => {
  const three = halfAttribute(new Float32Array([1, 2, 3, -4, 5.5, 0.25]), 3);
  assert.equal(three.itemSize, 4);
  assert.equal(three.count, 2);
  assert.deepEqual([0, 1].flatMap((i) => [three.getX(i), three.getY(i), three.getZ(i), three.getW(i)]), [1, 2, 3, 0, -4, 5.5, 0.25, 0]);
  const two = halfAttribute(new Float32Array([0.1, 63]), 2);
  assert.equal(two.itemSize, 2);
  assert.equal(two.getY(0), 63);
  assert.ok(Math.abs(two.getX(0) - 0.1) < 1e-4);
});

test("halfAttribute rounds as the widened copy it no longer makes did: every bit the same", () => {
  let s = 11;
  const src = new Float32Array(3 * 5000);
  for (let i = 0; i < src.length; i++) {
    s = (s * 16807) % 2147483647;
    src[i] = ((s / 2147483647) * 2 - 1) * 10 ** ((i % 14) - 7);
  }
  src.set([0, -0, 65504, 65520, 2049, 1e-9, Infinity, -Infinity, NaN], 0);
  // (The old way: three widened to four in a Float32Array, then rounded whole.)
  const wide = new Float32Array((src.length / 3) * 4);
  for (let i = 0, j = 0; i < src.length; i += 3, j += 4) wide.set(src.subarray(i, i + 3), j);
  const want = Uint16Array.from(wide, (v) => toHalf(v));
  const got = halfAttribute(src, 3).array as ArrayBufferView;
  assert.deepEqual(new Uint16Array(got.buffer, got.byteOffset, got.byteLength / 2), want);
  const F16 = (globalThis as { Float16Array?: new (a: ArrayLike<number>) => ArrayBufferView }).Float16Array;
  if (F16) {
    const native = new F16(wide);
    assert.deepEqual(new Uint16Array(got.buffer, got.byteOffset, got.byteLength / 2), new Uint16Array(native.buffer));
  }
});

test("indexAttribute is 16-bit where every index fits, else 32-bit as given", () => {
  assert.ok(indexAttribute(new Uint32Array([0, 1, 65535])).array instanceof Uint16Array);
  const big = new Uint32Array([0, 65536]);
  assert.equal(indexAttribute(big).array, big);
});

test("a dab's numbers, every vertex's place and a palm's fronds stay 32-bit", () => {
  assert.equal(heldHalf("aDab"), false);
  assert.equal(heldHalf("position"), false);
  assert.equal(heldHalf("aNormal"), true);
  // (Nothing of a palm's fronds: their beat's rate, which the clock multiplies, is made of their numbers.)
  assert.equal(heldHalf("aFrond", true), false);
  assert.equal(heldHalf("aNormal", true), false);
  assert.equal(heldHalf("aAxis"), true);
});
