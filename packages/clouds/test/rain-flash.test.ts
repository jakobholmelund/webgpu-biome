import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera } from "three/webgpu";
import { positionWorld } from "three/tsl";
import { WEATHERS, createVolumetricSky, createWeather, flashesBetween, rainAt, thunderAfter } from "../src/index.ts";
import { EXTRA_LONG } from "../src/forms/kind.ts";
import { DOMES_GATHER_WGSL, DOMES_RESOLVE_WGSL, TEMPORAL_RESOLVE_WGSL } from "../src/shaders.ts";
import { FLASH_DURATION_S, FlashLimiter, activeFlashAt, flashEnvelope } from "../src/weather/flashes.ts";
import { FLASH_AT } from "../src/sky/rain.ts";
import { card } from "./card.ts";

const stormOne = [{ x: -5000, z: -27000, size: 1, grown: 1 }];
const stormFour = [0, 1, 2, 3].map((i) => ({ x: -12000 + i * 8000, z: -25000, size: 1, grown: 1 }));

test("over 10 hours of storm no two flashes are closer than 1 s and never more than 1 per second", () => {
  for (const [label, storms] of [["one storm", stormOne], ["four storms", stormFour]] as const) {
    const events = flashesBetween(0, 36000, storms, { seed: 255, base: 1000, flashes: 1 });
    assert.ok(events.length > 500, `${label}: expected steady storm flashes, got ${events.length}`);
    let groundCount = 0;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      assert.ok(e.at.every(Number.isFinite));
      assert.ok(e.strength >= 0.5 && e.strength <= 1);
      if (e.ground) groundCount++;
      if (i > 0) {
        const gap = e.time - events[i - 1].time;
        assert.ok(gap >= 1.0, `${label}: flashes ${gap.toFixed(3)} s apart at t=${e.time}`);
      }
      let inSecond = 0;
      for (let j = i; j < events.length && events[j].time < e.time + 1.0; j++) inSecond++;
      assert.ok(inSecond <= 3, `${label}: ${inSecond} flashes in 1 s`);
    }
    const ratio = groundCount / events.length;
    assert.ok(ratio > 0.18 && ratio < 0.32, `${label}: expected ~25% CG, got ${(ratio * 100).toFixed(1)}%`);
  }
});

test("flashesBetween is additive across split intervals and thunderAfter follows speed of sound", () => {
  const whole = flashesBetween(0, 200, stormOne, { seed: 77, base: 1000 });
  const split = [
    ...flashesBetween(0, 73.4, stormOne, { seed: 77, base: 1000 }),
    ...flashesBetween(73.4, 200, stormOne, { seed: 77, base: 1000 }),
  ];
  assert.deepEqual(split, whole);
  assert.equal(thunderAfter({ at: [343, 0, 0] }, [0, 0, 0]), 1);
  assert.equal(thunderAfter({ at: [0, 3430, 0] }, [0, 0, 0]), 10);
});

test("flashEnvelope is a single smooth pulse with zero secondary dips >= 10%", () => {
  assert.equal(flashEnvelope(-0.01), 0);
  assert.equal(flashEnvelope(FLASH_DURATION_S), 0);
  let peak = 0;
  let peakIdx = 0;
  const samples: number[] = [];
  for (let i = 0; i <= 380; i++) {
    const v = flashEnvelope(i / 1000);
    samples.push(v);
    if (v > peak) { peak = v; peakIdx = i; }
  }
  assert.ok(peak > 0.85 && peak <= 1.0, `unexpected peak ${peak}`);
  for (let i = 1; i <= peakIdx; i++) assert.ok(samples[i] >= samples[i - 1] - 1e-9, `not rising at ${i} ms`);
  for (let i = peakIdx + 1; i < samples.length; i++) assert.ok(samples[i] <= samples[i - 1] + 1e-9, `secondary rise at ${i} ms`);
});

test("FlashLimiter enforces >= 1 s default gap, hard-caps at 3/s, and keeps in-flight envelopes", () => {
  let clock = 0;
  const limiter = new FlashLimiter({ now: () => clock });
  assert.equal(limiter.allow("s:1"), true);
  clock = 0.2;
  assert.equal(limiter.allow("s:1"), true, "same flash continues glowing");
  clock = 0.5;
  assert.equal(limiter.allow("s:2"), false, "second flash within 1 s is dropped");
  clock = 1.05;
  assert.equal(limiter.allow("s:2"), true);

  // Even if someone passes minGapSec: 0 and maxPerSecond: 100, hard cap stays 3 per real second.
  const strict = new FlashLimiter({ minGapSec: 0, maxPerSecond: 100, now: () => clock });
  clock = 10.0;
  assert.equal(strict.allow("a"), true);
  clock = 10.1;
  assert.equal(strict.allow("b"), true);
  clock = 10.2;
  assert.equal(strict.allow("c"), true);
  clock = 10.3;
  assert.equal(strict.allow("d"), false);
  clock = 11.01;
  assert.equal(strict.allow("e"), true);
});

test("flashes: 0 disables lightning, 0.5 reduces rate, and onFlash stays silent on pause, rewind, and >1 s leaps", () => {
  assert.equal(flashesBetween(0, 1000, stormOne, { flashes: 0 }).length, 0);
  const full = flashesBetween(0, 2000, stormOne, { seed: 255, flashes: 1 }).length;
  const half = flashesBetween(0, 2000, stormOne, { seed: 255, flashes: 0.5 }).length;
  assert.ok(half > 0 && half < full, `expected half (${half}) < full (${full})`);

  const events = flashesBetween(0, 400, stormOne, { seed: 255, base: 1000, flashes: 1 });
  assert.ok(events.length > 0);
  const target = events[0];
  const { frames, renderer: known } = card();
  const renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const sky = createVolumetricSky();
  const seen: number[] = [];
  const onFlash = (f: { time: number }) => seen.push(f.time);

  // Leap to right before target: silent.
  sky.update(renderer as never, camera, { time: target.time - 0.1, weather: "storm", onFlash });
  assert.equal(seen.length, 0);
  // Normal step crossing target: fires onFlash and lights extra.e[36].w.
  frames.length = 0;
  sky.update(renderer as never, camera, { time: target.time + 0.03, weather: "storm", onFlash });
  assert.deepEqual(seen, [target.time]);
  const extraOn = frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)!;
  assert.ok(extraOn[FLASH_AT + 3] > 0.1, "active flash brightness written to extra.e[36].w");

  // Pause and rewind: silent.
  sky.update(renderer as never, camera, { time: target.time + 0.03, weather: "storm", onFlash });
  sky.update(renderer as never, camera, { time: target.time - 0.05, weather: "storm", onFlash });
  assert.equal(seen.length, 1);

  // Leap > 1 s over more events: silent.
  sky.update(renderer as never, camera, { time: target.time + 200, weather: "storm", onFlash });
  assert.equal(seen.length, 1);

  // flashes: 0 clears shader flash uniforms completely.
  frames.length = 0;
  sky.update(renderer as never, camera, { time: target.time + 0.03, weather: "storm", flashes: 0, onFlash });
  const extraOff = frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)!;
  assert.deepEqual([...extraOff.slice(FLASH_AT, FLASH_AT + 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
  sky.dispose();
});

test("rainAt and weather.rainAt match rain zones, slant downwind, and stay zero in fair sky or above cloud base", () => {
  const fair = createWeather("fair");
  assert.equal(fair.rainAt(0, 0, 0), 0);
  assert.equal(fair.rainAt(-5000, -27000, 0), 0);

  const rainy = createWeather("rain");
  assert.ok(rainy.rainAt(0, 0, 0, 0) > 0.5);
  assert.equal(rainy.rainAt(0, 0, 0, 1200), 0);

  const storm = createWeather("storm");
  const [st] = WEATHERS.storm.storms;
  assert.ok(storm.rainAt(st.x, st.z, 0, 0) > 0.5, "rain under mature storm core");
  assert.equal(storm.rainAt(st.x, st.z, 0, 1400), 0, "no rain above storm base");
  assert.ok(storm.rainAt(st.x + 25000, st.z + 25000, 0, 0) < 0.01, "dry far from storm");

  // Shaft lags opposite `wind` direction downward from cloud base.
  const high = rainAt(300, -300, { base: 1000, falls: 0, storms: [{ x: 0, z: 0, size: 1, grown: 1 }], wind: [1, 0] }, 750);
  const lowAhead = rainAt(900, -300, { base: 1000, falls: 0, storms: [{ x: 0, z: 0, size: 1, grown: 1 }], wind: [1, 0] }, 0);
  const lowBehind = rainAt(-300, -300, { base: 1000, falls: 0, storms: [{ x: 0, z: 0, size: 1, grown: 1 }], wind: [1, 0] }, 0);
  assert.ok(high > 0.5 && lowBehind > lowAhead, "rain shaft trails behind the storm wind");
});

test("sky.rain builds a TSL node for domes/anywhere and returns 0 on towers; fair sky keeps flash uniforms zero", () => {
  const { frames, renderer: known } = card();
  const renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const usual = createVolumetricSky();
  const any = createVolumetricSky({ anywhere: true });
  const towers = createVolumetricSky({ form: "towers" });
  assert.ok(usual.rain(positionWorld));
  assert.ok(any.rain(positionWorld));
  assert.ok(towers.rain(positionWorld));

  frames.length = 0;
  usual.update(renderer as never, camera, { time: 10 });
  const extra = frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)!;
  assert.deepEqual([...extra.slice(FLASH_AT, FLASH_AT + 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(extra[37], 0, "fair sky sunThrough remains 0");

  assert.equal(activeFlashAt(10, [], { seed: 255 }), null);
  usual.dispose();
  any.dispose();
  towers.dispose();
});

test("post-history rain/lightning WGSL shaders obey keyword, balance, and resource-limit invariants", () => {
  assert.doesNotMatch(TEMPORAL_RESOLVE_WGSL, /applyRainAndFlash|skyViewLutTex/, "towers resolve stays untouched");
  for (const [name, wgsl] of [
    ["DOMES_RESOLVE_WGSL", DOMES_RESOLVE_WGSL],
    ["DOMES_GATHER_WGSL(1)", DOMES_GATHER_WGSL(1)],
    ["DOMES_GATHER_WGSL(4)", DOMES_GATHER_WGSL(4)],
  ] as const) {
    const code = wgsl.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    assert.match(code, /applyRainAndFlash/, name);
    assert.doesNotMatch(code, /\b(from|set)\s*[:=]/, `${name}: reserved WGSL keyword`);
    assert.doesNotMatch(wgsl, /`/, `${name}: backtick inside shader string`);
    for (const [o, c] of ["{}", "()"]) assert.equal(code.split(o).length, code.split(c).length, `${name}: ${o}/${c}`);
    const textures = (code.match(/var\s+\w+\s*:\s*texture_/g) ?? []).length;
    const storage = (code.match(/var<storage/g) ?? []).length;
    assert.ok(textures <= 16, `${name}: ${textures} textures > 16`);
    assert.ok(storage <= 8, `${name}: ${storage} storage buffers > 8`);
  }
});
