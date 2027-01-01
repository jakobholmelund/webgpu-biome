import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera } from "three/webgpu";
import { CLEAR_DAY, CLOUDS, SKIES, WEATHERS, type CloudWeather, type WeatherName, type WeatherNow, createVolumetricSky, createWeather } from "../src/index.ts";
import { EXTRA_LONG, FAIR, FAIR_ICE, KIND_AT, NO_SHEET, deepOf, greyNumbers, kindApart, kindNumbers, sheetNumbers } from "../src/forms/kind.ts";
import { textFor } from "../src/sky/variants.ts";
import { shareOf } from "../src/weather/mix.ts";
import { CLOUD_FORMATIONS, SKY_PRESETS } from "../../biome/src/world/volumetricSky.ts";
import { card } from "./card.ts";

const names = Object.keys(WEATHERS) as WeatherName[], pairs = names.flatMap((a) => names.filter((b) => b !== a).map((b) => [a, b] as const));
const flat = (v: unknown, at = ""): [string, number][] => (typeof v === "number" ? [[at, v]] : typeof v === "object" && v !== null ? Object.entries(v).flatMap(([k, o]) => flat(o, at ? `${at}.${k}` : k)) : []);
/** All a sky's shaders are told of a weather, each so that 1 is much. */
const told = (w: WeatherNow) => {
  const [, deep, low, high, ...rest] = kindNumbers(w.kind, w.coverage, [1, 0]);
  return [w.coverage, ...kindApart(w.kind), deep / 4000, Math.min(low, w.kind.lid) / 4000, Math.min(high, w.kind.lid) / 4000, ...rest.slice(12, 16), ...sheetNumbers(w.middle, w.ice).map((v, i) => (i === 3 || i === 4 ? v / 1e4 : i === 1 ? v / 12 : v)), ...greyNumbers(w.kind, w.coverage).map((v, i) => (i < 4 && i !== 2 ? v / 4000 : v)), Math.cos((w.wind.from * Math.PI) / 180) * w.wind.speed / 14, Math.sin((w.wind.from * Math.PI) / 180) * w.wind.speed / 14];
};
/** (What a sheet looks like that has only begun may be anything.) */
const seen = (w: WeatherNow) => { const v = told(w), at = 1 + kindApart(w.kind).length + 3 + 4; if (w.middle.cover === 0) for (const i of [2, 3]) v[at + i] = NaN; return v; };
const apart = (a: number, b: number) => (Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.abs(a - b));

test("a sky that is told nothing and one that is told fair weather are the same numbers", () => {
  const { frames, renderer: known } = card(), renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) }, camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const of = (more: object) => { const sky = createVolumetricSky(), all: number[][] = []; for (const time of [0, 60, 60.5, 1800]) { frames.length = 0; sky.update(renderer as never, camera, { time, ...more }); all.push(...frames.filter((f) => f.length === 64 || f.length === EXTRA_LONG * 4).map((f) => [...f])); } sky.dispose(); return all; };
  const plain = of({});
  for (const weather of ["fair", WEATHERS.fair, createWeather(), createWeather("fair").to("fair")]) assert.deepEqual(of({ weather }), plain);
  assert.notDeepEqual(of({ weather: "rain" }), plain);
  assert.deepEqual(of({ weather: "rain", coverage: 0.45, kind: FAIR, middle: NO_SHEET, ice: FAIR_ICE, windAngleDeg: 245 }), plain, "what the frame says itself goes before the weather");
});

test("biome's seven skies are to the last digit what it draws by those names", () => {
  const { frames, renderer: known } = card(), renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) }, camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const of = (more: object) => { const sky = createVolumetricSky(); frames.length = 0; sky.update(renderer as never, camera, { time: 40, ...more }); sky.dispose(); return frames.map((f) => [...f]); };
  const form = { "silver-lining": "stratocumulus-sea", "storm-light": "supercell-meso" } as Record<string, keyof typeof CLOUD_FORMATIONS>;
  assert.deepEqual(Object.keys(SKIES), Object.keys(SKY_PRESETS));
  for (const [name, { air, weather }] of Object.entries(SKIES)) {
    const theirs = SKY_PRESETS[name as keyof typeof SKY_PRESETS], f = CLOUD_FORMATIONS[form[name] ?? "fair-cumulus"];
    for (const [k, v] of Object.entries(air)) assert.deepEqual(v, theirs[k as keyof typeof theirs], `${name}: ${k}`);
    assert.deepEqual(of({ air, weather }), of({ air: theirs, coverage: f.coverage, density: f.densityScale }), name);
  }
  assert.deepEqual({ ...SKIES["daylight-summer"].air }, { ...CLEAR_DAY });
});

test("a time is a sky: in any order, and the same for the same words", () => {
  const make = () => createWeather("clear").to("broken", { over: 80, from: 10 }).to("storm", { over: 100, from: 50 }).to({ coverage: 0.6 }, { over: 30, from: 200 }).to("rain", { over: 300, from: 220 });
  const a = make(), b = make(), times = Array.from({ length: 200 }, (_, i) => i * 3 - 20), there = times.map((t) => a.at(t));
  assert.deepEqual([...times].reverse().map((t) => a.at(t)).reverse(), there);
  assert.deepEqual(times.map((t) => b.play(t)), there);
});

test("a change begins and ends with the weathers themselves", () => {
  for (const [p, q] of pairs) {
    const w = createWeather(p).to(q, { over: 60, from: 10 }), bare = ({ storms, axis: _, ...rest }: WeatherNow) => ({ ...rest, storms: storms.map(({ x, z, size, grown }) => ({ x, z, size, grown })) });
    assert.deepEqual(bare(w.at(10)), structuredClone(WEATHERS[p]), `${p} to ${q}`);
    assert.deepEqual(bare(w.at(70)), structuredClone(WEATHERS[q]), `${p} to ${q}`);
    assert.deepEqual([w.changes(9.9), w.changes(10), w.changes(69.9), w.changes(70)], [false, true, true, false]);
  }
});

test("between any two weathers there is a possible sky at every moment, and nothing leaps", () => {
  const STEPS = 3600;
  let most = { by: 0, what: "" };
  for (const [p, q] of pairs) {
    const w = createWeather(p).to(q, { over: 60, from: 0 }), [a, b] = [WEATHERS[p], WEATHERS[q]];
    let had = seen(w.at(0)), share = shareOf(a.coverage);
    for (let i = 1; i <= STEPS; i++) {
      const now = w.at((i / STEPS) * 60), v = seen(now), k = now.kind, where = `${p} to ${q} at ${(i / STEPS).toFixed(3)}`;
      for (const [name, x] of flat(now)) assert.ok(Number.isFinite(x), `${where}: ${name} is ${x}`);
      v.forEach((x, j) => { const by = apart(x, had[j]); if (by > most.by) most = { by, what: `${where}, number ${j}` }; });
      had = v;
      // As high as the lower and the higher of the two at most, with the lid.
      const high = (o: CloudWeather["kind"]) => Math.min(o.tops[1], o.lid);
      assert.ok(high(k) >= Math.min(high(a.kind), high(b.kind)) - 1e-6 && high(k) <= Math.max(high(a.kind), high(b.kind)) + 1e-6, `${where}: ${high(k)} m high`);
      assert.ok(k.tops[0] <= k.tops[1] + 1e-9 && k.lid <= 20000 && deepOf(k) >= Math.min(high(k), 700), where);
      assert.ok(k.falls * greyNumbers(k, now.coverage)[4] <= 1 && (greyNumbers(k, now.coverage)[5] === 0 || now.coverage > 0.6), `${where}: rain out of a broken sky`);
      const s = shareOf(now.coverage);
      assert.ok(Math.sign(b.coverage - a.coverage) * (s - share) >= -1e-9, `${where}: it closes and opens again`);
      share = s;
    }
  }
  assert.ok(most.by < 0.012, `${most.by} in a frame: ${most.what}`);
});

test("a change in the midst of another goes on from there without a jerk", () => {
  const w = createWeather("fair").to("rain", { over: 100, from: 0 }).to("storm", { over: 100, from: 45 }).to("clear", { over: 60, from: 90 }), step = 0.01, rate = (t: number) => { const a = seen(w.at(t)), b = seen(w.at(t + step)); return a.map((v, i) => (b[i] - v) / step); };
  for (const t of [45, 90]) { const before = rate(t - step), after = rate(t); before.forEach((v, i) => assert.ok(apart(v, after[i]) < 2e-3, `at ${t}, number ${i}: ${v} and then ${after[i]}`)); }
  let had = seen(w.at(0));
  for (let t = step; t < 160; t += step) { const now = seen(w.at(t)); now.forEach((v, i) => assert.ok(apart(v, had[i]) < 0.01, `at ${t.toFixed(2)}, number ${i}: ${had[i]} and then ${v}`)); had = now; }
});

test("storms rise from nothing where they stand, and go with the wind as they grow less", () => {
  const w = createWeather("fair", { around: [1000, 2000] }).to("storm", { over: 100, from: 0 }).to("fair", { over: 100, from: 200 }), [home] = WEATHERS.storm.storms;
  assert.equal(w.at(1).storms.length, 0);
  let grown = 0;
  for (let t = 3; t <= 200; t++) { const [s] = w.at(t).storms; assert.deepEqual([s.x, s.z], [home.x + 1000, home.z + 2000]); assert.ok(s.grown >= grown); grown = s.grown; }
  assert.equal(grown, 1);
  // The storm's wind comes from -x: it goes towards +x, never faster than that.
  let x = home.x + 1000;
  for (let t = 201; t < 295; t++) { const [s] = w.at(t).storms; assert.ok(s.x >= x && s.x - x <= WEATHERS.storm.wind.speed && Math.abs(s.z - home.z - 2000) < 1e-6 && s.grown <= grown, `at ${t}`); x = s.x; grown = s.grown; }
  assert.equal(w.at(300).storms.length, 0);
  // Called back on its way out it stays where it has come to; one that goes twice does not go twice as fast.
  const back = createWeather("storm").to("fair", { over: 100, from: 0 }).to("storm", { over: 50, from: 40 });
  for (let t = 41; t < 200; t++) { const a = back.at(t - 1).storms, b = back.at(t).storms; assert.equal(b.length, 1); assert.ok(b[0].x >= a[0].x && b[0].x - a[0].x < 17); }
  assert.equal(back.at(200).storms[0].grown, 1);
  const twice = createWeather("storm").to("fair", { over: 100, from: 0 }).to("rain", { over: 100, from: 60 });
  for (let t = 1; t < 150; t++) { const a = twice.at(t - 1).storms[0], b = twice.at(t).storms[0]; if (a && b) assert.ok(b.x - a.x <= 16.01, `${b.x - a.x} m in a second`); }
});

test("of more storms than can be drawn none goes out at once", () => {
  const four = (x: number) => ({ like: "storm" as const, storms: [0, 1, 2, 3].map((i) => ({ x: x + i * 9000, z: -30000, size: 1, grown: 1 - i * 0.1 })) }), w = createWeather(four(0)).to(four(50000), { over: 60, from: 0 });
  let had = new Map<string, number>();
  for (let i = 0; i <= 3600; i++) {
    const now = new Map(w.at(i / 60).storms.map((s) => [s.home.join(), s.grown]));
    assert.ok(now.size <= 4);
    if (i) for (const k of new Set([...had.keys(), ...now.keys()])) assert.ok(Math.abs((now.get(k) ?? 0) - (had.get(k) ?? 0)) < 0.03, `${k} at ${i}: ${had.get(k)} ${now.get(k)}`);
    had = now;
  }
});

test("rows and storms keep the wind they came with", () => {
  const w = createWeather("broken").to({ like: "broken", wind: { from: 90 } }, { over: 50, from: 0 });
  assert.equal(w.at(25).axis, 245); assert.equal(w.at(500).axis, 245);
  assert.ok(Math.abs(w.at(500).wind.from - 90) < 1e-9);
  assert.equal(createWeather("fair").to("storm", { over: 50, from: 0 }).at(1).axis, WEATHERS.storm.wind.from);
  // A wind that turns right round dies down between.
  const round = createWeather({ wind: { from: 0 } }).to({ wind: { from: 180 } }, { over: 10, from: 0 });
  assert.ok(round.at(5).wind.speed < 0.01);
});

test("asked every frame for the same weather it goes there once", () => {
  const w = createWeather("fair"), once = createWeather("fair").to("rain", { over: 60, from: 100 });
  for (let t = 100; t < 200; t += 0.5) { assert.deepEqual(w.play(t), t === 100 ? createWeather("fair").at(100) : once.at(t)); w.to("rain", { over: 60 }); }
  const list = w.ahead(120); assert.equal(w.ahead(121), list, "the same list as long as nothing is new"); assert.equal(w.ahead(400).length, 0);
  // One that begins earlier takes the place of those after it.
  assert.deepEqual(createWeather("fair").to("storm", { from: 50 }).to("rain", { over: 60, from: 40 }).at(400), createWeather("fair").to("rain", { over: 60, from: 40 }).at(400));
});

test("a weather of one's own: a change of a name, or of what is there; and what is wrong is said", () => {
  assert.deepEqual(createWeather({ like: "rain", kind: { falls: 0 } }).at(0).kind, { ...CLOUDS.rain, falls: 0 });
  assert.deepEqual(createWeather("broken").to({ coverage: 0.6 }, { over: 0, from: 5 }).at(5).kind, CLOUDS.rolls);
  const mine = { ...structuredClone(WEATHERS.fair), coverage: 0.7 }, w = createWeather(mine);
  mine.coverage = 0.1; mine.kind.base = 1;
  assert.deepEqual([w.at(0).coverage, w.at(0).kind.base], [0.7, 1800], "what is done to it later does not count");
  const says = (f: () => unknown, what: RegExp) => assert.throws(f, what);
  says(() => createWeather("stormy" as never), /no weather "stormy".*storm/);
  says(() => createWeather({ cover: 1 } as never), /no "cover"/);
  says(() => createWeather({ kind: { hight: 1 } } as never), /no "kind.hight"/);
  says(() => createWeather({ coverage: NaN }), /coverage is NaN/);
  says(() => createWeather().to("rain", { over: -1 }), /-1 seconds/);
  says(() => createWeather({ storms: [1, 2, 3, 4, 5].map((x) => ({ x, z: 0 })) }), /5 storms/);
  const { renderer } = card(), sky = createVolumetricSky({ form: "towers" });
  says(() => sky.update({ ...renderer, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) } as never, new PerspectiveCamera(), { time: 0, weather: "rain" }), /form "domes"/);
  sky.dispose();
});

test("while a weather changes the picture is never begun anew, and the air is not baked at every frame", () => {
  const { frames, passes, renderer: known } = card(), renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) }, camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000), sun = [0, 0.8, 0.6] as const;
  for (const [p, q] of [["fair", "storm"], ["overcast", "fair"], ["fair", "rain"], ["clear", "flocks"], ["storm", "overcast"]] as const) {
    const sky = createVolumetricSky(), weather = createWeather(p).to({ like: q, air: { haze: 2.2, blue: 0.8 } }, { over: 60, from: 1 });
    let anew = 0, short = 0;
    passes.length = 0;
    for (let i = 0; i < 3720; i++) { frames.length = 0; sky.update(renderer as never, camera, { time: i / 60, sun, weather }); anew += frames.filter((f) => f.length === 64).at(-1)![15]; short += Number(frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)![63] < 8); }
    const bakes = passes.filter((n) => n === "bakeTransmittance" || /trans/i.test(n)).length;
    assert.equal(anew, 1, `${p} to ${q}: only the first frame`); assert.equal(short, 0, `${p} to ${q}: ${short} frames with little of the past`);
    assert.ok(bakes < 220, `${p} to ${q}: the air was baked ${bakes} times`);
    sky.dispose();
  }
});

test("a change of text is made ready ahead, and no frame waits for it", async () => {
  const { device, renderer: known } = card(), waited: string[] = [], soon: string[] = [], renderer = { ...known, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) }, camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000);
  const own = device as unknown as Record<string, unknown>, made = own.createRenderPipeline as (d: unknown) => unknown;
  own.createShaderModule = ({ label }: { label?: string }) => ({ label });
  own.createRenderPipeline = (d: { vertex: { module: { label?: string } } }) => { waited.push(d.vertex.module.label ?? ""); return made(d); };
  own.createRenderPipelineAsync = async (d: { vertex: { module: { label?: string } } }) => { soon.push(d.vertex.module.label ?? ""); await new Promise((r) => setTimeout(r, 5)); return made(d); };
  const sky = createVolumetricSky(), weather = createWeather("fair");
  for (let i = 0; i < 10; i++) sky.update(renderer as never, camera, { time: i / 60, weather });
  const first = waited.length;
  weather.to("storm", { over: 20 });
  for (let i = 10; i < 1300; i++) { sky.update(renderer as never, camera, { time: i / 60, weather }); if (i % 50 === 0) await new Promise((r) => setTimeout(r, 1)); }
  assert.equal(waited.length, first, `waited for ${waited.slice(first)}`);
  assert.ok(["clouds, tall", "clouds, all"].every((n) => soon.includes(n)) && new Set(soon).size === soon.length, soon.join());
  assert.equal(textFor(WEATHERS.storm.kind, WEATHERS.storm.middle, WEATHERS.storm.ice, 1), "tall");
  sky.dispose();
});
