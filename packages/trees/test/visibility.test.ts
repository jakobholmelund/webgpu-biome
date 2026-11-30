import assert from "node:assert/strict";
import { test } from "node:test";
import {
  VIS_ID_BITS,
  VIS_ID_MAX,
  VIS_TILE_SIZE,
  createTiledVisBufferCpu,
  decodeVisLogDepth,
  encodeVisLogDepth,
  evalVisDomeD14,
  packVisId,
  packVisSample,
  splatTiledVisBufferCpu,
  splatTreesVisibilityCpu,
  unpackVisId,
  unpackVisSample,
  visDomeLinearTerms,
} from "../src/visibility.ts";

test("packVisSample / unpackVisSample preserve atomicMax depth ordering and HDR colours", () => {
  const empty = unpackVisSample(0);
  assert.equal(empty.hit, false);

  // Closer reversed-Z depth must always win atomicMax regardless of RGB brightness.
  const nearDark = packVisSample(0.8, 0, 0, 0);
  const farBright = packVisSample(0.3, 12, 12, 12);
  assert.ok(nearDark > farBright, `nearDark (${nearDark}) > farBright (${farBright})`);

  for (const [r, g, b] of [
    [0.05, 0.25, 0.08],
    [0.85, 0.72, 0.41],
    [1.8, 1.2, 0.6],
  ]) {
    const p = packVisSample(0.65, r, g, b);
    const u = unpackVisSample(p);
    assert.equal(u.hit, true);
    assert.ok(Math.abs(u.depth01 - 0.65) < 1e-3);
    assert.ok(Math.abs(u.r - r) <= Math.max(0.03, r * 0.08), `r: ${u.r} vs ${r}`);
    assert.ok(Math.abs(u.g - g) <= Math.max(0.03, g * 0.08), `g: ${u.g} vs ${g}`);
    assert.ok(Math.abs(u.b - b) <= Math.max(0.03, b * 0.08), `b: ${u.b} vs ${b}`);
  }
});

test("splatTreesVisibilityCpu is invariant to sprite submission order", () => {
  const sprites = [
    { x0: 4, y0: 4, x1: 12, y1: 12, depth01: 0.4, r: 0.2, g: 0.5, b: 0.1 },
    { x0: 6, y0: 6, x1: 14, y1: 14, depth01: 0.7, r: 0.6, g: 0.8, b: 0.2 },
    { x0: 8, y0: 5, x1: 15, y1: 11, depth01: 0.55, r: 0.1, g: 0.3, b: 0.9 },
  ];
  const a = new Uint32Array(20 * 20);
  const b = new Uint32Array(20 * 20);
  splatTreesVisibilityCpu(a, 20, 20, sprites);
  splatTreesVisibilityCpu(b, 20, 20, [...sprites].reverse());
  assert.deepEqual(a, b);
  const center = unpackVisSample(a[8 * 20 + 8]);
  assert.equal(center.hit, true);
  assert.ok(Math.abs(center.depth01 - 0.7) < 1e-3, "nearest sprite wins");
});

test("encodeVisLogDepth / decodeVisLogDepth keep sub-metre precision across 10..3000 m and preserve atomicMax ordering", () => {
  const zMin = 0.5;
  const zMax = 3750;
  let prevPacked = 0xffffffff >>> 0;
  for (const zc of [10, 35, 100, 305, 800, 1800, 3000]) {
    const d01 = encodeVisLogDepth(zc, zMin, zMax);
    const packed = packVisSample(d01, 0.3, 0.5, 0.2);
    const unpacked = unpackVisSample(packed);
    assert.equal(unpacked.hit, true);
    const zRec = decodeVisLogDepth(unpacked.depth01, zMin, zMax);
    const relErr = Math.abs(zRec - zc) / zc;
    assert.ok(relErr < 0.002, `relative depth error at ${zc} m was ${(relErr * 100).toFixed(3)}% (zRec=${zRec.toFixed(3)})`);
    assert.ok(packed <= prevPacked, `monotone near-wins at ${zc} m: ${packed} <= ${prevPacked}`);
    prevPacked = packed;
  }
});

test("packVisId / unpackVisId preserve atomicMax depth ordering and 18-bit splat IDs", () => {
  const empty = unpackVisId(0);
  assert.equal(empty.hit, false);
  assert.equal(VIS_ID_BITS, 18);
  assert.equal(VIS_ID_MAX, 262_143);

  const nearLowId = packVisId(0.8, 0);
  const farHighId = packVisId(0.3, VIS_ID_MAX);
  assert.ok(nearLowId > farHighId, "nearer reversed-Z depth always wins regardless of splat index");

  for (const [d, id] of [
    [0.05, 0],
    [0.5, 42],
    [0.95, VIS_ID_MAX],
  ]) {
    const p = packVisId(d, id);
    const u = unpackVisId(p);
    assert.equal(u.hit, true);
    assert.equal(u.splatIdx, id);
    assert.ok(Math.abs(u.depth01 - d) < 1e-3);
  }
});

test("visDomeLinearTerms / evalVisDomeD14 match exact log depth and resolve dome relief", () => {
  const zMin = 0.5;
  const zMax = 3750;
  const zc = 120;
  const rWorld = 6;
  const { d14Center, d14Dome } = visDomeLinearTerms(zc, rWorld, zMin, zMax);
  const centerD14 = evalVisDomeD14(d14Center, d14Dome, 0, 0);
  const edgeD14 = evalVisDomeD14(d14Center, d14Dome, 0.9, 0.9);
  assert.ok(centerD14 > edgeD14, `crown center (${centerD14}) protrudes ahead of edge (${edgeD14})`);

  const zExactFront = zc - 0.45 * rWorld;
  const exactD14 = Math.round(encodeVisLogDepth(zExactFront, zMin, zMax) * 16383);
  assert.ok(Math.abs(centerD14 - exactD14) <= 2, `linearized dome center ${centerD14} matches exact ${exactD14}`);
});

test("splatTiledVisBufferCpu handles macro patches, micro sprites, order invariance, and dirty-tile clears", () => {
  const zMin = 0.5;
  const zMax = 3750;
  const farTerms = visDomeLinearTerms(200, 5, zMin, zMax);
  const nearTerms = visDomeLinearTerms(110, 6, zMin, zMax);
  const tinyTerms = visDomeLinearTerms(160, 2, zMin, zMax);

  const sprites = [
    // Macro (> 6x6) overlapping trees
    { cxPx: 20, cyPx: 20, halfPxX: 10, halfPxY: 10, ...farTerms },
    { cxPx: 22, cyPx: 22, halfPxX: 10, halfPxY: 12, ...nearTerms },
    // Micro (<= 6x6) distant tree inside a separate tile
    { cxPx: 50, cyPx: 50, halfPxX: 2, halfPxY: 2, ...tinyTerms },
  ];

  const stA = createTiledVisBufferCpu(64, 64);
  const stB = createTiledVisBufferCpu(64, 64);
  const resA = splatTiledVisBufferCpu(stA, sprites);
  const resB = splatTiledVisBufferCpu(stB, [sprites[1], sprites[0], sprites[2]]);

  // Same depth winning pixels everywhere regardless of macro submission order
  for (let i = 0; i < resA.vis.length; i++) {
    const ua = unpackVisId(resA.vis[i]);
    const ub = unpackVisId(resB.vis[i]);
    assert.equal(ua.hit, ub.hit);
    if (ua.hit) assert.equal(Math.round(ua.depth01 * 16383), Math.round(ub.depth01 * 16383));
  }
  assert.equal(unpackVisId(resA.vis[22 * 64 + 22]).splatIdx, 1, "closer macro crown wins center pixel");
  assert.equal(unpackVisId(resA.vis[50 * 64 + 50]).splatIdx, 2, "micro sprite lands in buffer");
  const expectedMicroTile = Math.floor(50 / VIS_TILE_SIZE) * stA.tilesX + Math.floor(50 / VIS_TILE_SIZE);
  assert.ok(resA.activeTiles.includes(expectedMicroTile), "tile holding micro sprite is marked active");

  // Frame 2: remove all sprites except one micro sprite elsewhere; dirty clear must leave zero stale pixels
  const res2 = splatTiledVisBufferCpu(stA, [{ cxPx: 4, cyPx: 4, halfPxX: 1.5, halfPxY: 1.5, ...tinyTerms }]);
  assert.equal(unpackVisId(res2.vis[22 * 64 + 22]).hit, false, "previous macro tile cleared cleanly");
  assert.equal(unpackVisId(res2.vis[50 * 64 + 50]).hit, false, "previous micro tile cleared cleanly");
  assert.equal(unpackVisId(res2.vis[4 * 64 + 4]).hit, true, "new micro sprite rendered");
  assert.deepEqual(res2.activeTiles, [0]);
});
