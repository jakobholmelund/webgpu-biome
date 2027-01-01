import { getBayerOffset2x2 } from "../src/sky/march.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { LinearFilter, PerspectiveCamera, Vector3 } from "three/webgpu";
import { positionWorld } from "three/tsl";
import { CLEAR_DAY, computeBeerShadowBasis, computeSunDirection, createVolumetricSky, mixSkyAir } from "../src/index.ts";
import { EXTRA_LONG } from "../src/forms/kind.ts";
import { card } from "./card.ts";


test("the sun stands where it is said to: up, and round from the south over the east", () => {
  const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} is not ${b}`));
  near(computeSunDirection(0, 0), [0, 0, 1]);
  near(computeSunDirection(0, 90), [1, 0, 0]);
  near(computeSunDirection(30, 90), [Math.cos(Math.PI / 6), 0.5, 0]);
  assert.ok(computeSunDirection(400, 0)[1] < 1, "never quite overhead");
});

test("air between two airs is between them, and the ends are themselves", () => {
  const thick = { ...CLEAR_DAY, mieScale: 3 };
  assert.deepEqual(mixSkyAir(CLEAR_DAY, thick, 0), CLEAR_DAY);
  assert.deepEqual(mixSkyAir(CLEAR_DAY, thick, 1), thick);
  assert.ok(Math.abs((mixSkyAir(CLEAR_DAY, thick, 0.5) as unknown as Record<string, number>).mieScale - (CLEAR_DAY.mieScale + 3) / 2) < 1e-9);
});

test("the shadow's map looks along the sun, square on, and never quite level under a low one", () => {
  const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  for (const [up, round] of [[85, 10], [40, 120], [1, 250], [-6, 30]]) {
    const { shadowDir, right, up: over } = computeBeerShadowBasis(computeSunDirection(up, round));
    for (const v of [shadowDir, right, over]) assert.ok(Math.abs(dot(v, v) - 1) < 1e-9);
    assert.ok(Math.abs(dot(shadowDir, right)) + Math.abs(dot(shadowDir, over)) + Math.abs(dot(right, over)) < 1e-9);
    assert.ok(shadowDir[1] > 0.1);
  }
});

test("maps are read smoothly also by a material that was built before they were there", () => {
  const sky = createVolumetricSky();
  for (const map of [sky.shadowMap, sky.skyView, sky.transmittance]) assert.deepEqual([map.minFilter, map.magFilter], [LinearFilter, LinearFilter]);
  sky.dispose();
});

test("a sky without a renderer says so once, and does not stop the page", () => {
  const sky = createVolumetricSky(), warned: unknown[] = [], warn = console.warn;
  console.warn = (...w) => void warned.push(w);
  try { assert.doesNotThrow(() => { sky.update({} as never, { position: { x: 0, y: 0, z: 0 } } as never, { time: 0 }); sky.dispose(); sky.dispose(); }); } finally { console.warn = warn; }
  assert.ok(warned.length <= 1);
});

test("shadows of the towers lie where their map was made, and a jump makes a new map at once", () => {
  const { passes, resources, renderer: known } = card(), renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const sky = createVolumetricSky({ form: "towers" }), camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000), middles: Vector3[] = [];
  sky.transmission(positionWorld).traverse((n) => { const { value } = n as unknown as { value: unknown }; if (value instanceof Vector3 && !middles.includes(value)) middles.push(value); });
  assert.equal(middles.length, 1);
  const maps = () => passes.filter((p) => p === "bakeBeerShadowMap").length;
  const frame = (x: number) => { camera.position.set(x, 10, 3000); sky.update(renderer as never, camera, { time: 0 }); return [middles[0].x, middles[0].z, maps()]; };
  assert.deepEqual(frame(5000), [5000, 3000, 1], "the first frame knows where the camera is");
  assert.deepEqual(frame(5004), [5000, 3000, 1], "the map has not moved, so neither do the shadows");
  for (let i = 2; i < 16; i++) assert.equal(frame(5000 + i * 4)[0], 5000);
  assert.deepEqual(frame(5064), [5064, 3000, 2]);
  assert.deepEqual(frame(-15000), [-15000, 3000, 3], "a cut does not wait for the next one");
  sky.dispose();
  assert.equal(resources.size, 0);
});

test("the domes are told the land's colour and how bright to be, and are lit as they are where nothing is said", () => {
  const { frames, renderer: known } = card(), renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const sky = createVolumetricSky({ form: "domes" }), camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const told = (more: object) => { frames.length = 0; sky.update(renderer as never, camera, { time: 0, ...more }); return frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)!.slice(40, 44).map((v) => +v.toFixed(3)); };
  assert.deepEqual(told({}), [...CLEAR_DAY.groundAlbedo, 1]);
  assert.deepEqual(told({ land: [0.8, 0.82, 0.86], cloudLight: 0.54 }), [0.8, 0.82, 0.86, 0.54]);
  assert.deepEqual(told({ air: { ...CLEAR_DAY, groundAlbedo: [0.5, 0.3, 0.16] } }), [0.5, 0.3, 0.16, 1]);
  assert.deepEqual(told({ cloudLight: -1 }), [...CLEAR_DAY.groundAlbedo, 0]);
  assert.deepEqual(told({ land: [-1, 0.5, 40] }), [0, 0.5, 1, 1], "no land gives back more than it gets");
  sky.dispose();
});

test("the gathered picture goes with the eye and the wind, and is dropped after a leap or under other clouds", () => {
  const { frames, renderer: known } = card(), renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const sky = createVolumetricSky({ form: "domes" }), camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000), sun = [0, 0.8, 0.6] as const;
  const next = (more: object) => {
    frames.length = 0;
    sky.update(renderer as never, camera, { time: 0, windAngleDeg: 0, eye: [0, 10, 0], sun, ...more });
    const own = frames.filter((f) => f.length === 64).at(-1)!, extra = frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)!;
    return { dropped: own[15] === 1, cloud: extra.slice(60, 63).map((v) => +v.toFixed(2)), ice: extra.slice(64, 67).map((v) => +v.toFixed(2)), most: extra[63] };
  };
  assert.equal(next({}).dropped, true, "there is nothing before the first frame");
  assert.deepEqual(next({}), { dropped: false, cloud: [0, 0, 0], ice: [0, 0, 0], most: 8 });
  // (Half a second of wind at 14 m/s, and a step of the eye.)
  assert.deepEqual(next({ time: 0.5, eye: [3, 12, -4] }), { dropped: false, cloud: [10, 2, -4], ice: [15.6, 0, -4], most: 8 });
  assert.equal(next({ time: 0.5, eye: [3, 12, -4], sun: [0.6, 0.8, 0] }).most, 3, "under another sun the past is worth less");
  assert.equal(next({ time: 0.5, eye: [3, 12, -4], sun: [0.6, 0.8, 0] }).most, 8);
  assert.equal(next({ time: 0.5, eye: [900, 12, -4], sun: [0.6, 0.8, 0] }).dropped, true, "a cut");
  assert.equal(next({ time: 0.5, eye: [900, 12, -4], sun: [0.6, 0.8, 0] }).dropped, false);
  assert.equal(next({ time: 0.5, eye: [900, 12, -4], sun: [0.6, 0.8, 0], seed: 7 }).dropped, true, "other clouds");
  const there = { time: 0.5, eye: [900, 12, -4], sun: [0.6, 0.8, 0], seed: 7 };
  const { dropped, most } = next({ ...there, density: 1.14 });
  assert.deepEqual([dropped, most], [false, 3], "clouds that thicken little by little are still the same");
  assert.equal(next({ ...there, density: 2 }).dropped, true);
  next(there);
  for (const more of [{ sunOnClouds: 0.5 }, { cloudLight: 0.5 }, { land: [0.8, 0.8, 0.8] }]) { next(there); assert.equal(next({ ...there, ...more }).most, 3, JSON.stringify(more)); }
  next(there); assert.equal(next({ ...there, tall: 0, torn: 0, anvil: 1 }).most, 8, "the domes have nothing of these");
  const moving = [0.6, 0.8, 0];
  next({ ...there, sun: moving }); moving[0] = 0; moving[2] = 0.6;
  assert.equal(next({ ...there, sun: moving }).most, 3, "also where the sun's own numbers are written over");
  sky.dispose();
});

test("every dot has its turn once in four frames, and in no order that a moving picture could fall in step with", () => {
  const orders = new Set<string>();
  for (let four = 0; four < 200; four++) {
    const order = [0, 1, 2, 3].map((i) => getBayerOffset2x2(four * 4 + i).join());
    assert.equal(new Set(order).size, 4);
    orders.add(order.join(" "));
  }
  assert.equal(orders.size, 24);
});
