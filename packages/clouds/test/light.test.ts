import assert from "node:assert/strict";
import test from "node:test";
import { CLEAR_DAY } from "../src/air/air.ts";
import { skyOf } from "../src/hour.ts";
import { SKY_LUX, airLeaves, eyeFor, lightOf, moonBeside, skyLux } from "../src/light.ts";

const RAD = Math.PI / 180;
const way = (up: number, round = 0): [number, number, number] => [Math.cos(up * RAD) * Math.cos(round * RAD), Math.sin(up * RAD), Math.cos(up * RAD) * Math.sin(round * RAD)];
const luminance = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b} (within ${by})`);

test("the air leaves of a low sun what the shaders' table and the exact sum leave", () => {
  // dusk-and-night.md, part 1: worked out for the design from a copy of air/luts.ts, by height in km.
  const heights = [1.8, 2.4, 4.2, 9.2, 12];
  const table: [number, number[]][] = [
    [3, [0.15, 0.17, 0.22, 0.35, 0.41]], [0, [0.029, 0.035, 0.057, 0.14, 0.19]], [-1, [0.0071, 0.01, 0.021, 0.076, 0.12]],
    [-1.5, [0.0003, 0.0021, 0.0094, 0.047, 0.084]], [-2, [0, 0, 0.0017, 0.025, 0.052]], [-3, [0, 0, 0, 0.0012, 0.009]],
  ];
  for (const [up, row] of table) row.forEach((v, i) => near(luminance(airLeaves(CLEAR_DAY, heights[i] * 1000, Math.sin(up * RAD))), v, Math.max(0.00015, v * 0.045), `${up} degrees, ${heights[i]} km`));
  // Straight up it is one sum on paper: gases 8 km thick, dust 1.2, ozone 15.
  const up = airLeaves({ ...CLEAR_DAY, rayleighScale: 1, mieScale: 1, ozoneScale: 1 }, 0, 1);
  [5.802e-3 * 8 + 8.396e-3 * 1.2 + 0.65e-3 * 15, 13.558e-3 * 8 + 8.396e-3 * 1.2 + 1.881e-3 * 15, 33.1e-3 * 8 + 8.396e-3 * 1.2 + 0.085e-3 * 15].forEach((depth, i) => near(up[i], Math.exp(-depth), 0.0006, "overhead"));
});

test("the moon beside the sun: full, half and a crescent", () => {
  near(moonBeside(0) / 2.5e-6, 1, 0.02, "full"); near(moonBeside(90) / 2.3e-7, 1, 0.03, "half"); near(moonBeside(120) / 6.6e-8, 1, 0.1, "crescent");
  // A full moon high up gives some 0.25 lux on the ground (https://en.wikipedia.org/wiki/Daylight), the sun over the air some 133,000.
  const { strength } = lightOf({ sun: way(-40), moon: { toward: way(60, 180) }, eye: false });
  assert.ok(strength * 133000 > 0.15 && strength * 133000 < 0.4, `${strength * 133000} lux`);
});

test("the sky's light is within three times of what others print for dusk", () => {
  // 330 lux at sunset and 3.2 at -6 (https://visualexpert.com/Resources/twilightcriterion.html), 400 at sunset (https://en.wikipedia.org/wiki/Daylight).
  for (const [up, lux] of [[0, 330], [0, 400], [-6, 3.2]]) assert.ok(skyLux(up) / lux < 3 && skyLux(up) / lux > 1 / 3, `${up}: ${skyLux(up)}`);
  for (const [up, lux] of SKY_LUX) near(skyLux(up), lux, lux * 1e-9, "the table itself");
  assert.equal(skyLux(-90), 0.0001); assert.equal(skyLux(90), 9740);
});

test("the eye: exactly 1 by day, and what is seen never brightens while the sun sinks, nor leaps", () => {
  for (let up = 10; up <= 90; up++) assert.equal(lightOf({ sun: way(up) }).eye, 1, `${up}`);
  let before = Infinity;
  for (let up = 40; up > -25; up -= 0.05) {
    const { eye, lux } = lightOf({ sun: way(up) }), seen = (lux * eye) / 9740;
    assert.ok(seen <= before * (1 + 1e-9), `brighter again at ${up}`);
    if (before < Infinity) assert.ok(Math.log2(before / seen) < 0.36 * 0.05, `${Math.log2(before / seen) / 0.05} stops a degree at ${up}`);
    before = seen;
  }
  // (The design's own table: dusk-and-night.md, part 7.)
  for (const [up, seen] of [[5, 0.35], [0, 0.17], [-4, 0.1], [-6, 0.063], [-20, 0.01]]) { const l = lightOf({ sun: way(up) }); near((l.lux * l.eye) / 9740, seen, seen * 0.06, `${up}`); }
  assert.ok(Number.isFinite(eyeFor(1e-9)) && eyeFor(1e9) === 1);
});

test("one light goes over into the other while neither gives anything", () => {
  const moon = { toward: way(30, 180) };
  let last = lightOf({ sun: way(-1), moon });
  for (let up = -1; up > -12; up -= 0.01) {
    const l = lightOf({ sun: way(up), moon });
    assert.equal(l.moon, up < -5 ? 1 : 0);
    near(l.strength * l.eye, last.strength * last.eye, 0.004, `the ground at ${up}`);
    l.over.forEach((v, i) => { if (up < -5) near(v * l.eye, last.over[i] * last.eye, 0.3 * 0.01 + (up > -5.02 ? 0.02 : 0), `the clouds at ${up}`); });
    last = l;
  }
  const without = lightOf({ sun: way(-15) });
  assert.equal(without.strength, 0); assert.deepEqual(without.colour, [0, 0, 0]); assert.equal(without.moon, 0);
  assert.equal(lightOf({ sun: way(-15), moon: { toward: way(-10) } }).strength, 0, "a moon under the horizon");
});

test("by day the light is the sun's, redder the lower; an eye of one's own keeps its colours", () => {
  const noon = lightOf({ sun: way(50), moon: { toward: way(20, 100) } }), low = lightOf({ sun: way(2) });
  assert.deepEqual(noon.over, [1, 1, 1]); assert.equal(noon.moon, 0); near(Math.max(...noon.colour), 1, 1e-12, "colour");
  assert.ok(low.colour[2] < 0.1 * noon.colour[2] && low.strength < 0.4 * noon.strength);
  assert.ok(lightOf({ sun: way(-1) }).strength === 0 && lightOf({ sun: way(-1), height: 9000 }).strength > 0.02, "high up the sun sets later");
  const night = { sun: way(-20), moon: { toward: way(40, 180) } }, own = lightOf({ ...night, eye: false }), ours = lightOf(night);
  assert.equal(own.eye, 1); near(own.over[0], own.over[2], 1e-20, "no blue"); assert.ok(ours.over[2] > 1.6 * ours.over[0]);
  near(luminance(ours.over) / luminance(own.over), 1, 0.001, "as bright, only bluer");
  assert.deepEqual(lightOf({ sun: { x: 0, y: 2, z: 0 } }).toward, [0, 1, 0]);
  assert.throws(() => lightOf({ sun: [35, 140] as never }), /`sun` must be a direction/);
});

test("through whole days, ten seconds at a time, nothing leaps but the light's place, and that only in the dark", () => {
  const days: [number, number, number][] = [[55.7, 12.6, Date.UTC(2025, 0, 13)], [-0.2, -78.5, Date.UTC(2026, 2, 25)], [-77.8, 166.7, Date.UTC(2026, 3, 1)]];
  for (const [latitude, longitude, from] of days) for (const height of [0, 11000]) {
    let last: ReturnType<typeof lightOf> | undefined, turns = 0;
    for (let t = from; t <= from + 86400000; t += 10000) {
      const { sun, moon } = skyOf({ date: t, latitude, longitude }), l = lightOf({ sun, moon, height }), k = l.strength * l.eye;
      if (last) {
        const was = last.strength * last.eye, what = `${latitude}, ${height} m, ${new Date(t).toISOString()}`;
        l.colour.forEach((c, i) => near(c * k, last!.colour[i] * was, 0.045, what));
        if (k > 1e-4 && was > 1e-4) l.colour.forEach((c, i) => near(c, last!.colour[i], 0.01, `colour, ${what}`));
        near(Math.log2(l.eye / last.eye), 0, 0.06, `eye, ${what}`); near(Math.log2(l.lux / last.lux), 0, 0.075, `lux, ${what}`);
        if (Math.hypot(l.toward[0] - last.toward[0], l.toward[1] - last.toward[1], l.toward[2] - last.toward[2]) > 0.002) {
          turns++; assert.notEqual(l.moon, last.moon, what); assert.ok(Math.max(k, was) < 1e-6, what);
          assert.ok(Math.max(...l.over, ...last.over) * l.eye < 1, `the clouds' light, ${what}`);
        }
      }
      last = l;
    }
    assert.ok(turns > 0, "sun and moon did change places");
  }
  assert.ok(lightOf({ sun: way(30), height: Number.NaN }).strength > 0.5, "a height that is no number is the sea's");
});
