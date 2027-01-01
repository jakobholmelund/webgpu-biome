// Made-place weather, crepuscular shafts, 24-hour dusk/night lighting, and URL/edit round-trips.

import assert from "node:assert/strict";
import { test } from "node:test";
import { WEATHERS } from "webgpu-clouds";
import { lightAtHour, sunAtHour } from "../lab/grove/hours.ts";
import { BENCH_WORDS, changed } from "../lab/places/made/bench.ts";
import { LATITUDE, compose, pickFor } from "../lab/places/made/compose.ts";
import { PLACE_WEATHERS, PLACE_WORDS } from "../lab/places/made/edits.ts";
import { chosenIn, pickOf, planOf, wordsFor } from "../lab/places/made/mountain.ts";
import { madeLightAt, rotateYDir, skyAtPlace } from "../lab/places/made/sky.ts";
import { putStone, putStones } from "../lab/places/stones.ts";
import { type Edit, readEdit, spell, unspell } from "../lab/steer/words.ts";

const edit = (e: Record<string, unknown>): Edit => {
  const r = readEdit(BENCH_WORDS, e);
  if ("why" in r) throw new Error(String(r.why));
  return r as Edit;
};

test("all 24 approved daytime seeds keep clean default URLs without weather or shafts", () => {
  for (let seed = 1; seed <= 24; seed++) {
    const state = { seed, pick: pickOf({ seed }), edits: [] };
    assert.equal(wordsFor(state), `seed=${seed}`);
    const plan = planOf(state);
    assert.equal(plan.sky.weather, undefined);
    assert.equal(plan.sky.shafts, undefined);
  }
});

test("URL round-trip preserves all 9 named weathers and shafts=1", () => {
  for (const weather of PLACE_WEATHERS) {
    const q = new URLSearchParams(`seed=7&weather=${weather}&shafts=1`);
    const state = chosenIn(q);
    assert.equal(state.weather, weather);
    assert.equal(state.shafts, true);
    const words = wordsFor(state);
    assert.ok(words.includes(`weather=${weather}`), words);
    assert.ok(words.includes("shafts=1"), words);
    const back = chosenIn(new URLSearchParams(words));
    assert.equal(back.weather, weather);
    assert.equal(back.shafts, true);
    const plan = planOf(back);
    assert.equal(plan.sky.weather, weather);
    assert.equal(plan.sky.shafts, true);
    assert.equal(plan.sky.cover, WEATHERS[weather].coverage);
  }
});

test("AI edits support named weather, light shafts, and full 24-hour night clock", () => {
  const seed = 7, pick = pickFor({ seed });
  const base = { seed, pick, edits: [] };
  const { state, became } = changed(base, [
    edit({ do: "sky", weather: "storm", shafts: "on" }),
    edit({ do: "light", hour: 23.5 }),
  ]);
  assert.ok(became.every((b) => b.done), JSON.stringify(became));
  const plan = planOf(state);
  assert.equal(plan.sky.weather, "storm");
  assert.equal(plan.sky.shafts, true);
  assert.equal(plan.sun.clock, 23.5);

  const off = changed(state, [edit({ do: "sky", shafts: "off" })]);
  assert.equal(planOf(off.state).sky.shafts, undefined);
  const direct = compose({ seed, weather: "rain", shafts: true }, pick);
  assert.equal(direct.sky.weather, "rain");
  assert.equal(direct.sky.shafts, true);
});

test("madeLightAt keeps exact daytime parity and stays finite and smooth across 24 hours and weathers", () => {
  const where = { latitude: LATITUDE, turn: -32, beams: 0.5, mist: 0.2 };
  const date = 168;

  // Daytime parity with lightAtHour when no weather/flash is active.
  const noonBase = lightAtHour(13, date, where);
  const noonMade = madeLightAt(13, date, where);
  assert.deepEqual(noonMade, noonBase);

  // Full 24h sweep stays finite, non-negative, and smooth.
  let prev = madeLightAt(0, date, where);
  for (let clock = 0.05; clock <= 24; clock += 0.05) {
    const cur = madeLightAt(clock, date, where);
    const nums = [...cur.sun, ...cur.shade, cur.gain, cur.sky, cur.dusk, cur.beams, cur.mist, cur.sparks];
    const prevNums = [...prev.sun, ...prev.shade, prev.gain, prev.sky, prev.dusk, prev.beams, prev.mist, prev.sparks];
    for (let i = 0; i < nums.length; i++) {
      assert.ok(Number.isFinite(nums[i]) && nums[i] >= 0, `channel ${i} invalid at ${clock.toFixed(2)}h: ${nums[i]}`);
      assert.ok(Math.abs(nums[i] - prevNums[i]) < 0.15, `channel ${i} jumped at ${clock.toFixed(2)}h: ${prevNums[i]} -> ${nums[i]}`);
    }
    assert.ok(Math.abs(Math.hypot(...cur.toward) - 1) < 1e-6);
    prev = cur;
  }

  // Night is dark (well below twilight shade) and overcast/rain dims direct sun.
  const midnight = madeLightAt(0.5, date, where);
  assert.ok(midnight.degrees < -10, `expected deep night at 0:30, got ${midnight.degrees} deg`);
  assert.ok(midnight.shade[1] < 0.08, `midnight shade should be dark, got ${midnight.shade}`);
  assert.equal(midnight.beams, 0);

  const rainDay = madeLightAt(13, date, where, { weather: WEATHERS.rain });
  assert.ok(rainDay.sun[1] < noonBase.sun[1] * 0.4, "rain should heavily attenuate direct sun");
  assert.ok(rainDay.mist > noonBase.mist, "rain should increase atmospheric mist");

  const flashed = madeLightAt(16, date, where, { weather: WEATHERS.storm, flashGlow: 1 });
  const quiet = madeLightAt(16, date, where, { weather: WEATHERS.storm, flashGlow: 0 });
  assert.ok(flashed.shade[2] > quiet.shade[2] + 0.3, "lightning flash should boost cool ambient bounce");
});

test("skyAtPlace compass rotation preserves unit vectors and matches sunAtHour", () => {
  const where = { latitude: 45, turn: 42 };
  const p = skyAtPlace(23.5, 168, where);
  assert.deepEqual(p.sun, sunAtHour(23.5, 168, where));
  assert.ok(Math.abs(Math.hypot(...p.moon.toward) - 1) < 1e-6);
  // Check star rotation matrix stays orthonormal (det ~ 1, unit columns).
  for (let col = 0; col < 3; col++) {
    const i = col * 3;
    const len = Math.hypot(p.stars[i], p.stars[i + 1], p.stars[i + 2]);
    assert.ok(Math.abs(len - 1) < 1e-5, `star matrix col ${col} len=${len}`);
  }
  const r0 = rotateYDir([1, 0, 0], 90);
  assert.ok(Math.abs(r0[0]) < 1e-6 && Math.abs(r0[2] - 1) < 1e-6);
});

test("standing monolith places a lone stoneTall without cairn scatter and round-trips through URLs", () => {
  const placed = putStones([{ x: 0, z: 0, scale: 1.2, kind: "standing" }], 7);
  assert.equal(placed.length, 1, "standing monolith must have zero companion scatter stones");
  assert.equal((placed[0].asset as { name: string }).name, "stoneTall");
  const info = putStone({ x: 0, z: 0, scale: 1, kind: "standing" }, 7);
  assert.equal(info.kind, "standing");
  assert.ok(info.high > 1.0 && info.high / info.wide > 0.95, `standing stone should stand upright: ${info.wide.toFixed(2)}x${info.high.toFixed(2)}`);

  const e = edit({ do: "stone", ahead: 12, right: -3, kind: "standing", size: 1.2 });
  assert.deepEqual(unspell(PLACE_WORDS, spell(PLACE_WORDS, e)), e);
  const seed = 7, pick = pickFor({ seed });
  const p = compose({ seed, edits: [e] }, pick);
  assert.equal(p.became[0].done, true);
  assert.match(p.became[0].says, /standing stone/);
});

test("thick valley mist (mist > 1) boosts mist by day and dusk while keeping mist <= 1 unchanged", () => {
  const baseWhere = { latitude: LATITUDE, turn: -20, beams: 0.5, mist: 0.8, still: true };
  assert.deepEqual(madeLightAt(13, 168, baseWhere), lightAtHour(13, 168, baseWhere));
  assert.deepEqual(madeLightAt(19.8, 168, baseWhere), lightAtHour(19.8, 168, baseWhere));

  const thickWhere = { latitude: LATITUDE, turn: -20, beams: 0.5, mist: 1.8, still: true };
  const dayThick = madeLightAt(13, 168, thickWhere);
  const duskThick = madeLightAt(19.8, 168, thickWhere);
  assert.ok(dayThick.mist >= 1.8 && dayThick.mist <= 3.2, `expected daytime thick mist, got ${dayThick.mist}`);
  assert.ok(duskThick.mist > lightAtHour(19.8, 168, baseWhere).mist * 1.5 && duskThick.mist <= 3.2, `expected dusk thick mist, got ${duskThick.mist}`);

  const seed = 7, pick = pickFor({ seed });
  const p = compose({ seed, edits: [edit({ do: "sky", mist: 1.8 })] }, pick);
  assert.equal(p.became[0].done, true);
  assert.match(p.became[0].says, /thick mist \(1\.8\)/);
  assert.ok(!p.became[0].says.includes("shows only while"), "thick mist > 1 should not append the low-sun caveat");
});
