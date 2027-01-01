import assert from "node:assert/strict";
import test from "node:test";
import { lift, moonAmong, skyOf, starTurn, sunAmong } from "../src/hour.ts";
import { HORIZONS, USNO } from "./almanac.ts";

const RAD = Math.PI / 180;
type V = readonly number[];
/** A direction from degrees round (from north over east) and up. */
const way = (round: number, up: number): V => [Math.cos(up * RAD) * Math.sin(round * RAD), Math.sin(up * RAD), -Math.cos(up * RAD) * Math.cos(round * RAD)];
const star = (ascension: number, declination: number): V => [Math.cos(declination * RAD) * Math.cos(ascension * RAD), Math.cos(declination * RAD) * Math.sin(ascension * RAD), Math.sin(declination * RAD)];
const turn = (m: V, v: V): V => [0, 1, 2].map((i) => m[i] * v[0] + m[i + 3] * v[1] + m[i + 6] * v[2]);
/** Degrees between two directions. */
const apart = (a: V, b: V) => (2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2))) / RAD;
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b} (within ${by})`);
const at = (h: { at: string; north: number; east: number }) => ({ date: new Date(h.at), latitude: h.north, longitude: h.east });

test("sun and moon stand where JPL Horizons has them, at 20 dates and places", () => {
  assert.equal(HORIZONS.length, 20);
  for (const h of HORIZONS) {
    const s = skyOf({ ...at(h), refraction: false });
    near(apart(s.sun, way(h.sun.round, h.sun.up)), 0, 0.05, `${h.place}, sun`);
    near(apart(s.moon.toward, way(h.moon.round, h.moon.up)), 0, 0.5, `${h.place}, moon`);
    near(s.sunDistance / h.sun.km, 1, 0.0002, `${h.place}, sun's distance`);
    near(s.moon.distance / h.moon.km, 1, 0.003, `${h.place}, moon's distance`);
    near(s.moon.lit, h.moon.lit, 0.003, `${h.place}, moon's lit share`);
    near(((s.sidereal - h.sidereal * 15 + 540) % 360) - 180, 0, 0.01, `${h.place}, sidereal time`);
  }
});

test("with refraction in, they stand where an eye sees them", () => {
  for (const h of HORIZONS) {
    const s = skyOf(at(h));
    if (h.sun.up > -0.9) near(apart(s.sun, way(h.sun.round, h.sun.seen)), 0, 0.05, `${h.place}, sun`);
    if (h.moon.up > -0.9) near(apart(s.moon.toward, way(h.moon.round, h.moon.seen)), 0, 0.5, `${h.place}, moon`);
    if (h.sun.up < -4) assert.deepEqual(s.sun.map((v) => v.toFixed(9)), skyOf({ ...at(h), refraction: false }).sun.map((v) => v.toFixed(9)), h.place);
  }
  // Meeus, example 16.b: 33' 14.76" true is 57' 51.96" as seen (https://pymeeus.readthedocs.io/en/stable/examples/ex-Coordinates.html).
  near(33.246 / 60 + lift(33.246 / 60), 57.866 / 60, 0.001, "Meeus 16.b");
  // The lift never turns a sinking sun round, and never leaps.
  for (let up = -8; up < 90; up += 0.01) { const step = up + 0.01 + lift(up + 0.01) - up - lift(up); assert.ok(step > 0.004 && step < 0.02, `at ${up}: ${step}`); }
});

test("the US Naval Observatory says the same of the sun and a star", () => {
  for (const u of USNO) {
    const s = skyOf({ ...at(u), refraction: false });
    near(apart(s.sun, way(u.sun.round, u.sun.up)), 0, 0.05, `${u.at}, sun`);
    if (!u.dubhe) continue;
    // Dubhe in the year 2000: 11h 3m 43.67s, +61° 45′ 3.7″. Since then the Earth's axis has gone on (Meeus, chapter 21, the short way), and lists do not say so.
    const [a, d] = [165.93196, 61.75103], years = new Date(u.at).getUTCFullYear() + 0.4 - 2000;
    const now = star(a + ((3.075 + 1.336 * Math.sin(a * RAD) * Math.tan(d * RAD)) * 15 * years) / 3600, d + (20.04 * Math.cos(a * RAD) * years) / 3600);
    near(apart(turn(s.stars, now), way(u.dubhe.round, u.dubhe.up)), 0, 0.02, `${u.at}, Dubhe`);
    near(apart(turn(s.stars, star(a, d)), way(u.dubhe.round, u.dubhe.up)), 0, 0.25, `${u.at}, Dubhe from the list as it is`);
  }
});

test("the worked examples of Meeus' book come out", () => {
  // 25.a, the sun on 13 October 1992 (https://pymeeus.readthedocs.io/en/stable/examples/ex-Sun.html): 13h 13m 31.4s, -7° 47′ 6″, 0.99766.
  const sun = sunAmong((2448908.5 - 2451545) / 36525);
  near(sun.round, 199 + 54 / 60 + 32 / 3600, 0.0003, "sun, longitude"); near(sun.ascension, 198 + 22 / 60 + 51 / 3600, 0.0005, "sun, ascension");
  near(sun.declination, -(7 + 47 / 60 + 6 / 3600), 0.0003, "sun, declination"); near(sun.distance / 149597871, 0.99766, 0.00001, "sun, distance");
  // 47.a, the moon on 12 April 1992 (https://pymeeus.readthedocs.io/en/stable/examples/ex-Moon.html).
  const moon = moonAmong((2448724.5 - 2451545) / 36525);
  near(apart(star(moon.ascension, moon.declination), star(134.688469, 13.768367)), 0, 0.2, "moon"); near(moon.distance / 368409.7, 1, 0.003, "moon, distance");
  // 13.b, Venus over Washington on 10 April 1987, 19:21 UT: 68.034 from south, 15.125 up (ex-Coordinates.html, as above). The sidereal time there is 8h 34m 57.09s.
  const washington = skyOf({ date: Date.UTC(1987, 3, 10, 19, 21), latitude: 38 + 55 / 60 + 17 / 3600, longitude: -(77 + 3 / 60 + 56 / 3600) });
  near(washington.sidereal, 128.737873 - 77.065556, 0.0001, "sidereal time");
  const venus = turn(washington.stars, star(347.3193375, -(6 + 43 / 60 + 11.61 / 3600)));
  near(apart(venus, way(180 + 68.034, 15.125)), 0, 0.005, "Venus");
});

test("the moon goes round its month, and covers the sun when it did", () => {
  // Full on 13 January 2025 at 22:27 UT, new on 8 April 2024 at 18:21 UT (Horizons above has 0.9990 and 0.0000 lit within the hour).
  near(skyOf({ date: Date.UTC(2025, 0, 13, 22, 27), latitude: 0, longitude: 0 }).moon.phase, 0.5, 0.002, "full");
  const { phase } = skyOf({ date: Date.UTC(2024, 3, 8, 18, 21), latitude: 0, longitude: 0 }).moon;
  near(Math.min(phase, 1 - phase), 0, 0.002, "new");
  for (const h of HORIZONS.filter((x) => x.place === "Dallas" || x.place === "Delhi")) { const s = skyOf(at(h)); near(apart(s.sun, s.moon.toward), 0, 0.5, h.place); assert.ok(s.moon.lit < 0.0001); }
});

test("the same moment is the same sky in every time zone, and every direction is 1 long", () => {
  const was = process.env.TZ, seen = new Set<string>();
  for (const zone of ["UTC", "Pacific/Kiritimati", "America/Los_Angeles"]) {
    process.env.TZ = zone;
    seen.add(JSON.stringify([skyOf({ date: 1750000000000, latitude: 10, longitude: 20 }), skyOf({ date: new Date(1750000000000), latitude: 10, longitude: 20 }), skyOf({ day: 100, hour: 9, latitude: 10 })].map((s) => s)));
  }
  if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  assert.equal(seen.size, 1);
  const [a, b] = JSON.parse([...seen][0]); assert.deepEqual(a, b);
  for (const latitude of [-90, -33, 0, 55.7, 90]) for (let hour = 0; hour < 24; hour++) {
    const s = skyOf({ date: Date.UTC(2026, 2, 3, hour), latitude, longitude: 11 });
    near(Math.hypot(...s.sun), 1, 1e-9, "sun"); near(Math.hypot(...s.moon.toward), 1, 1e-9, "moon");
  }
  const m = starTurn(77, 33), col = (i: number) => m.slice(3 * i, 3 * i + 3);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) near(col(i).reduce((sum, v, k) => sum + v * col(j)[k], 0), i === j ? 1 : 0, 1e-12, "a turn and nothing else");
});

test("an hour by the sun needs no year", () => {
  // Noon at midsummer in Copenhagen: 90 - 55.7 + 23.44 up, in the south.
  near(apart(skyOf({ day: 172, hour: 12, latitude: 55.7, refraction: false }).sun, way(180, 57.74)), 0, 0.02, "midsummer noon");
  near(apart(skyOf({ day: 172, hour: 12, latitude: -33.9, refraction: false }).sun, way(0, 32.66)), 0, 0.02, "midwinter noon in the south");
  assert.ok(skyOf({ day: 172, hour: 8, latitude: 55.7 }).sun[0] > 0.5 && skyOf({ day: 172, hour: 16, latitude: 55.7 }).sun[0] < -0.5, "it comes up in the east");
  const night = (age?: number) => skyOf({ day: 20, hour: 0, latitude: 50, age }).moon;
  near(night().phase, 0.5, 1e-9, "full if nothing is said"); assert.ok(night().lit > 0.998 && night().toward[1] > 0.8, "a winter's full moon stands high at midnight");
  near(night(0).lit, 0, 0.0005, "new"); near(night(7.38).phase, 0.25, 0.001, "first quarter"); near(night(7.38).lit, 0.5, 0.01, "half");
});

test("what is no place or no date is said in a sentence", () => {
  const good = { date: 0, latitude: 0, longitude: 0 };
  assert.throws(() => skyOf({ ...good, date: new Date("yesterday") }), /`date` must be a Date .* got a Date that is no date\. Use new Date\(/);
  assert.throws(() => skyOf({ ...good, date: "2026-06-21" as never }), /got "2026-06-21"\. Use new Date\(/);
  assert.throws(() => skyOf({ ...good, latitude: 151.2, longitude: -33.9 }), /wrong way round\?/);
  assert.throws(() => skyOf({ ...good, longitude: 999 }), /`longitude` must be a number, degrees east/);
  assert.throws(() => skyOf({ day: 1, hour: Number.NaN, latitude: 0 }), /`hour` the hour by the sun/);
  // What a beginner forgets is named, and nothing that was right is blamed.
  for (const none of [undefined, null, new Date(0), { latitude: 55, longitude: 12 }]) assert.throws(() => skyOf(none as never), /needs a moment and a place, got .* Give it \{ date, latitude, longitude \}/);
  assert.throws(() => skyOf({ day: 1, hour: 2, latitude: 0, age: Number.NaN }), /`age` must be days since the new moon/);
  assert.throws(() => skyOf({ day: 1, hour: 2, latitude: 120 }), (e: Error) => /got 120/.test(e.message) && !/longitude/.test(e.message), "no longitude was given");
});
