// A scanned rock as plain triangles and pictures (src/scanned/plain.ts): what a file of it holds.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SCANNED, type ScannedAsset, plainRock } from "../src/scanned/index.ts";
import { twoWays } from "../src/scanned/plain.ts";
import { inflate, readScannedMesh } from "../src/scanned/mesh.ts";

const meshOf = async (a: ScannedAsset) => readScannedMesh(await inflate(readFileSync(fileURLToPath(a.mesh))), a);
/** Pictures of one colour each: `facing`, the way every place of the stone is said to face; half open, half with moss of its own. */
const flat = (facing: readonly number[], moss = 0) => async (url: string, size: number) => {
  const d = new Uint8Array(size * size * 4).fill(255), c = /normal/.test(url) ? facing.map((x) => Math.round((x * 0.5 + 0.5) * 255)) : /more/.test(url) ? [200, moss, 0] : /cover/.test(url) ? [128, 128, 128] : [150, 140, 120];
  for (let i = 0; i < size * size; i++) for (let k = 0; k < 3; k++) d[i * 4 + k] = c[k];
  return d;
};
const SOME = [SCANNED.boulderErratic, SCANNED.fallenLog, SCANNED.cobbles] as ScannedAsset[];

test("a rock comes at four distances, in metres, its triangles and tangents sound", async () => {
  for (const a of SOME) {
    const mesh = await meshOf(a), r = await plainRock(a, { texture: 256 }, { mesh, read: flat([0, 1, 0]) });
    assert.equal(r.levels.length, 4);
    let last = Infinity;
    for (const l of r.levels) {
      const n = l.position.length / 3;
      assert.ok(l.index.length < last, a.name);
      last = l.index.length;
      assert.ok(l.index.every((v) => v < n));
      assert.ok(l.uv.every((x) => x >= -1e-6 && x <= 1 + 1e-6));
      let wrong = 0;
      for (let v = 0; v < n; v++) {
        const N = l.normal.subarray(v * 3, v * 3 + 3), T = l.tangent.subarray(v * 4, v * 4 + 4);
        assert.ok(Math.abs(Math.hypot(...N) - 1) < 1e-3 && Math.abs(Math.hypot(T[0], T[1], T[2]) - 1) < 1e-3 && Math.abs(T[3]) === 1);
        assert.ok(Math.abs(N[0] * T[0] + N[1] * T[1] + N[2] * T[2]) < 1e-3, "a tangent lies in the surface");
      }
      for (let t = 0; t < l.index.length; t += 3) {
        const [A, B, C] = [0, 1, 2].map((k) => [...l.position.subarray(l.index[t + k] * 3, l.index[t + k] * 3 + 3)]), e = B.map((x, k) => x - A[k]), f = C.map((x, k) => x - A[k]), N = [0, 1, 2].map((k) => l.normal[l.index[t] * 3 + k] + l.normal[l.index[t + 1] * 3 + k] + l.normal[l.index[t + 2] * 3 + k]);
        if ((e[1] * f[2] - e[2] * f[1]) * N[0] + (e[2] * f[0] - e[0] * f[2]) * N[1] + (e[0] * f[1] - e[1] * f[0]) * N[2] < 0) wrong++;
      }
      assert.ok(wrong < (l.index.length / 3) * 0.04, `${a.name}: ${wrong} of ${l.index.length / 3} triangles are turned inside out`);
    }
  }
});

test("the way the stone faces comes back out of its tangents and its picture", async () => {
  // (Said to face one way all over: wherever the mesh does not turn far from it, picture and tangents together must say so again.)
  const a = { ...SCANNED.boulderErratic, grain: 0 } as ScannedAsset, mesh = await meshOf(a);
  for (const facing of [[0, 1, 0], [0.6, 0, 0.8], [-0.8, 0.6, 0]]) {
    const { levels: [l], normal: p } = await plainRock(a, { moss: 0, lichen: 0, texture: 512 }, { mesh, read: flat(facing) });
    let asked = 0, off = 0;
    for (let v = 0; v < l.position.length / 3; v += 7) {
      const N = [...l.normal.subarray(v * 3, v * 3 + 3)], T = [...l.tangent.subarray(v * 4, v * 4 + 4)];
      if (N[0] * facing[0] + N[1] * facing[1] + N[2] * facing[2] < 0.35) continue;
      const B = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]].map((x) => x * T[3]);
      const o = (Math.min(p.height - 1, Math.floor(l.uv[v * 2 + 1] * p.height)) * p.width + Math.min(p.width - 1, Math.floor(l.uv[v * 2] * p.width))) * 4, n = [0, 1, 2].map((k) => p.data[o + k] / 127.5 - 1);
      const got = [0, 1, 2].map((k) => T[k] * n[0] + B[k] * n[1] + N[k] * n[2]), long = Math.hypot(...got);
      asked++;
      if ((got[0] * facing[0] + got[1] * facing[1] + got[2] * facing[2]) / long < 0.93) off++;
    }
    assert.ok(asked > 60, `${asked} places`);
    // (At a seam the dot belongs to the other side of it.)
    assert.ok(off < asked * 0.08, `${off} of ${asked} places face another way than ${facing}`);
  }
});

test("its pictures are a power of two, filled, and greener with moss", async () => {
  const a = SCANNED.boulderErratic as ScannedAsset, mesh = await meshOf(a), green = async (moss: number) => {
    const { color: c, surface } = await plainRock(a, { moss, lichen: 0, texture: 256 }, { mesh, read: flat([0, 1, 0]) });
    assert.ok(Number.isInteger(Math.log2(c.width)) && Number.isInteger(Math.log2(c.height)) && Math.max(c.width, c.height) === 256);
    let blank = 0, sum = 0;
    for (let i = 0; i < c.data.length; i += 4) { if (c.data[i] === 255 && c.data[i + 1] === 255 && c.data[i + 2] === 255) blank++; sum += c.data[i + 1] - c.data[i]; }
    assert.equal(blank, 0, "no dot is left empty");
    assert.ok(surface.data.every((x, i) => i % 4 !== 2 || x === 0), "no stone is metal");
    return sum / (c.data.length / 4);
  };
  const bare = await green(0), mossy = await green(1.6);
  assert.ok(mossy > bare + 6, `green over red: ${bare.toFixed(1)} bare, ${mossy.toFixed(1)} mossy`);
});

test("a tile is laid from whichever two of thirteen ways a place faces most, without a jump between them", () => {
  const unit = (v: number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l) as [number, number, number]; };
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // (How drawn out the tile is where it lies: 1 over how squarely the place faces the way it is laid from.)
  const drawn = (N: readonly number[], [u, v]: readonly (readonly number[])[]) => 1 / Math.max(1e-6, Math.abs(dot(N, cross(u, v))));
  /** The mean of what two layings put at a place, told by a smooth picture of each way's own. */
  const laid = (N: [number, number, number]) => { const [a, b, one] = twoWays(N), of = (w: readonly (readonly number[])[]) => Math.sin(7 * w[0][0] + 3 * w[0][2] + 5 * w[1][0] + 2 * w[1][1] + 11 * w[1][2]); return one * of(a) + (1 - one) * of(b); };
  let worst = 0, jump = 0, seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < 20000; i++) {
    const N = unit([random(), random(), random()]), near = unit(N.map((x) => x + random() * 1e-5)), [a, b, one] = twoWays(N);
    assert.ok(one >= 0.5 - 1e-6 && one <= 1, "the first is the one it faces most");
    for (const [u, v] of [a, b]) assert.ok(Math.abs(dot(u, v)) < 1e-9 && Math.abs(dot(u, u) - 1) < 1e-9 && Math.abs(dot(v, v) - 1) < 1e-9);
    worst = Math.max(worst, drawn(N, a));
    jump = Math.max(jump, Math.abs(laid(N) - laid(near)));
  }
  assert.ok(worst < 1.14, `drawn out to ${worst.toFixed(3)} times`);
  assert.ok(jump < 0.004, `jumps by ${jump}`);
  // (Sides the plain way: across and up, as three-sided laying has them.)
  assert.deepEqual(twoWays([0, 1, 0])[0][0], [1, 0, 0]);
  assert.ok(Math.abs(twoWays([0, 0, 1])[0][1][1] - 1) < 1e-9);
});
