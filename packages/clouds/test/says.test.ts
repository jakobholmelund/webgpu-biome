import assert from "node:assert/strict";
import test from "node:test";
import { CloudsError, inMilliseconds, nearest, says, shown, teller, wayOf } from "../src/says.ts";

const WEATHERS = ["clear", "fair", "broken", "overcast", "rain", "storm"];

test("each sentence names the thing that is wrong, then says what to do", () => {
  const cases: [CloudsError, RegExp, RegExp][] = [
    [says.noWebgpu(), /no WebGPU/, /Show a picture instead/], [says.compatibility(), /compatibility mode/, /Show a picture instead/],
    [says.time(undefined), /`time` in seconds, got undefined/, /performance\.now\(\) \/ 1000/], [says.milliseconds(), /1000 times too fast/, /Divide it by 1000/],
    [says.way("sun", [Number.NaN, 1, 0]), /got \(NaN, 1, 0\)/, /sunDirection\(elevation, azimuth\)/], [says.date("soon"), /got "soon"/, /new Date\("2026-06-21T20:30:00Z"\)/],
    [says.hourOfDay(1, "x"), /got 1 and "x"/, /Give both as numbers/], [says.latitude(120, 30), /got 120/, /the wrong way round\?/], [says.latitude(500, 30), /got 500/, /below 0/],
    [says.longitude(900), /got 900/, /below 0/], [says.age("old"), /`age` .* got "old"/, /Leave it out/], [says.moment(undefined), /a moment and a place, got undefined/, /\{ date, latitude, longitude \}/],
    [says.way("moon.toward", undefined), /`moon\.toward` must be a direction/, /Give the moon of skyOf\(/], [says.weather("stormy", WEATHERS), /no weather "stormy"/, /Did you mean "storm"\? There are: clear/],
    [says.weather("night", WEATHERS), /"night" is an hour, not a weather/, /skyOf\(/], [says.quality("best", ["low", "high"]), /no quality "best"/, /There are: low, high/],
    [says.budget("4"), /got "4"/, /Leave it out/], [says.visibility(-1), /got -1/, /Leave it out/], [says.nightTwice(), /isNight/, /CLEAR_DAY/],
    [says.over(), /flown through/, /anywhere: true/], [says.camera(), /PerspectiveCamera/, /Give update/], [says.shadeLate(), /before it got/, /before the light is first drawn/],
    [says.shadeTwice(), /another sky/, /new light/], [says.shapes("/shapes/"), /not found at \/shapes\//, /optimizeDeps\.exclude/], [says.disposed(), /was disposed/, /createSky/],
    [says.lost(), /was lost/, /anew/], [says.noScene(), /in no scene/, /scene\.add\(sky\.mesh\)/],
  ];
  assert.equal(new Set(cases.map(([e]) => e.message)).size, cases.length);
  assert.deepEqual(new Set(cases.map(([e]) => e.message.length > 40)), new Set([true]));
  for (const [error, wrong, cure] of cases) {
    assert.ok(error instanceof CloudsError && error instanceof Error && error.name === "CloudsError" && error.code.length > 0);
    assert.match(error.message, /^webgpu-clouds: .+[.?]$/); assert.match(error.message, wrong); assert.match(error.message, cure);
    assert.ok(error.message.search(wrong) <= error.message.search(cure), error.message);
  }
});

test("the name that was meant is found, and none where nothing is near", () => {
  assert.equal(nearest("stormy", WEATHERS), "storm"); assert.equal(nearest("Overcsat", WEATHERS), "overcast"); assert.equal(nearest("FAIR", WEATHERS), "fair");
  for (const far of ["", "x", "sunny", "blizzard"]) assert.equal(nearest(far, WEATHERS), undefined, far);
  assert.doesNotMatch(says.weather(undefined, WEATHERS).message, /mean/);
});

test("a direction is taken as an array or a vector and made 1 long; anything else is told", () => {
  assert.deepEqual(wayOf([0, 3, 0]), [0, 1, 0]); assert.deepEqual(wayOf({ x: 0, y: 0, z: -2 }), [0, 0, -1]); assert.deepEqual(wayOf(new Float32Array([2, 0, 0])), [1, 0, 0]);
  for (const bad of [undefined, null, 35, "up", [35, 140], [0, 0, 0], [1, Number.NaN, 0], [1, Infinity, 0], ["1", 0, 0], {}, { elevation: 35, azimuth: 140 }])
    assert.throws(() => wayOf(bad), (e) => e instanceof CloudsError && e.code === "sun", shown(bad));
});

test("a circumstance is told once, and milliseconds are noticed", () => {
  const heard: string[] = [], tell = teller((text) => heard.push(text));
  for (let i = 0; i < 5; i++) { tell(says.lost()); tell(says.noScene()); }
  assert.equal(heard.length, 2); assert.match(heard[0], /^webgpu-clouds: The graphics card was lost/);
  assert.ok(inMilliseconds(16.7, 0.0167)); assert.ok(!inMilliseconds(0.0167, 0.0167)); assert.ok(!inMilliseconds(1, 0.0167), "a time lapse"); assert.ok(!inMilliseconds(5, 0));
});

test("what was given is shown so that one sees what is wrong with it", () => {
  assert.equal(shown(["1", 0, 0]), '("1", 0, 0)', "a word among numbers"); assert.equal(shown([1, 0, 0, 0, 0, 1]), "(1, 0, 0, 0, …)", "too many of them");
  assert.equal(shown([0, 1, 0]), "(0, 1, 0)"); assert.equal(shown({}), "{}"); assert.equal(shown({ elevation: 3 }), "{ elevation }"); assert.equal(shown([]), "()");
});
