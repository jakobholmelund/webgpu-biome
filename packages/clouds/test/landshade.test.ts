import assert from "node:assert/strict";
import test from "node:test";
import { DirectionalLight, PerspectiveCamera, type Texture, Vector4 } from "three/webgpu";
import { positionWorld } from "three/tsl";
import { createVolumetricSky } from "../src/index.ts";
import { EXTRA_LONG } from "../src/forms/kind.ts";
import { FRAMES, hiddenWgsl } from "../src/sky/hidden.ts";
import { sunWayFor, sunWayMiddle } from "../src/sky/sunway.ts";
import { card } from "./card.ts";

const DOTS = 512, NEAR = 16, SMALL = DOTS * NEAR;
const unit = (x: number, y: number, z: number) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l] as const; };

/** A sky, and where in its map a place of the scene reads its shadow: metres, from 0 to the width of the finer part. */
function shaded() {
  const cards = card(), renderer = { ...cards.renderer, getDrawingBufferSize: (v: { set(x: number, y: number): void }) => v.set(640, 360) };
  const sky = createVolumetricSky(), camera = new PerspectiveCamera(60, 16 / 9, 0.5, 40000), told: Vector4[] = [], groups = new Set<string>();
  sky.transmission(positionWorld).traverse((n) => { const { value, groupNode } = n as unknown as { value: unknown; groupNode?: { name: string } }; if (value instanceof Vector4 && !told.includes(value)) { told.push(value); groups.add(groupNode!.name); } });
  const slide = told[0], phase = told[1], how = told[2];
  const frame = (time: number, eye: readonly [number, number, number], sun: readonly [number, number, number], more: object = {}) => { cards.passes.length = 0; sky.update(renderer as never, camera, { time, eye, sun, windAngleDeg: 180, ...more }); };
  const at = (x: number, y: number, z: number) => [x + slide.x + slide.z * (2400 - y) + phase.x, z + slide.y + slide.w * (2400 - y) + phase.y].map((v) => ((v % SMALL) + SMALL) % SMALL);
  return { ...cards, sky, camera, frame, at, how, told, groups, renderer };
}
const same = (a: number[], b: number[], what: string) => a.forEach((v, i) => { const off = Math.abs(v - b[i]); assert.ok(Math.min(off, SMALL - off) < 0.05, `${what}: ${a} is not ${b}`); });

test("the shadow's map goes with the clouds: neither wind, nor sun, nor an eye that goes by moves its dots on them", () => {
  const { sky, frame, at, told } = shaded(), sun = unit(1, 1, 0), noon = unit(0, 1, 0);
  // (Three of the map, then the four places of storms, for beyond it.)
  assert.equal(told.length, 3 + 4);
  frame(0, [0, 2, 0], sun);
  const first = at(300, 0, 40), high = at(300 + 500, 500, 40);
  same(high, first, "what stands in the same ray has the same shadow");
  frame(0, [900, 2, -700], sun);
  same(at(300, 0, 40), first, "the eye has gone");
  // (Half an hour of wind: 25 km. It blows towards -x from +x.)
  const blown = 14 * 1800;
  frame(1800, [0, 2, 0], sun);
  const [a, b] = [at(300 + blown, 0, 40), at(300 - blown, 0, 40)];
  const near = (p: number[]) => Math.min(Math.abs(p[0] - first[0]), SMALL - Math.abs(p[0] - first[0])) < 0.5 && Math.abs(p[1] - first[1]) < 0.5;
  assert.ok(near(a) || near(b), `the shadow has gone with the wind: ${first}, now ${a} or ${b}`);
  frame(0, [0, 2, 0], sun);
  frame(0, [0, 2, 0], noon);
  same(at(300 + 2400, 0, 40), first, "the same place on the clouds under another sun");
  sky.dispose();
});

test("the map is made in sixteen parts, all at once after a leap, and goes over evenly", () => {
  const { sky, frame, how, passes } = shaded(), sun = unit(1, 1, 0), shown = () => passes.filter((p) => p === "show").length;
  frame(0, [0, 2, 0], sun);
  assert.equal(shown(), 1);
  assert.equal(how.y, 1);
  const seen: number[] = [], when: number[] = [];
  for (let i = 1; i <= 48; i++) { frame(i / 60, [i, 2, 0], sun); if (shown()) when.push(i); seen.push(how.x); }
  assert.deepEqual(when, [16, 32, 48]);
  // (Where a new one is shown it begins as the last one was.)
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1] - 1 / 16) < 1e-6 || (seen[i] === 0 && seen[i - 1] === 15 / 16), `${i}: ${seen[i - 1]} to ${seen[i]}`);
  frame(1, [9000, 2, 0], sun);
  assert.equal(shown(), 1, "a leap");
  frame(1, [9000, 2, 0], sun, { seed: 5 });
  assert.equal(shown(), 1, "other clouds");
  sky.dispose();
});

test("one call puts the shadow on a light, in a way that reaches what never moves", () => {
  const { sky, groups, frame } = shaded(), light = new DirectionalLight(0xffeedd, 3);
  assert.equal(sky.shade(light), light);
  const node = (light as unknown as { colorNode: { isNode: boolean; traverse(f: (n: object) => void): void } }).colorNode;
  assert.ok(node.isNode);
  assert.deepEqual([...groups], ["render"], "three.js looks at such numbers once a frame, whatever it draws");
  const maps = new Set<unknown>(), found = () => { maps.clear(); node.traverse((n) => { const v = (n as { value?: { isTexture?: boolean } }).value; if (v?.isTexture) maps.add(v); }); return [...maps]; };
  const before = found();
  assert.deepEqual(before, [sky.shadowMap]);
  frame(0, [0, 2, 0], unit(0, 1, 1));
  assert.deepEqual(found(), before, "the map is the same texture before the first frame and after it");
  sky.dispose();
});

test("what hides the sky is looked at only where a depth is given, and hides nothing until it has been seen for a while", () => {
  const { sky, camera, renderer, frames, passes, resources } = shaded(), depth = { isDepthTexture: true } as unknown as Texture;
  const flags = (n: number, more: object) => Array.from({ length: n }, () => { frames.length = passes.length = 0; sky.update(renderer as never, camera, { time: 0, ...more }); return frames.filter((f) => f.length === EXTRA_LONG * 4).at(-1)![67]; });
  assert.ok(flags(40, {}).every((v) => v === 0));
  assert.ok(!passes.includes("look"));
  assert.ok(flags(3, { depth }).every((v) => v === 0), "it has not been drawn yet");
  assert.ok(!passes.includes("look"));
  (renderer as unknown as { initTexture(t: object): void }).initTexture(depth);
  const some = flags(40, { depth });
  assert.equal(some.indexOf(1), FRAMES, "after sixteen frames");
  assert.ok(some.slice(FRAMES).every((v) => v === 1));
  camera.position.set(1e5, 0, 0);
  assert.equal(flags(1, { depth })[0], 0, "a leap: there is no light to keep");
  assert.match(hiddenWgsl(true), /multisampled/);
  sky.dispose();
  assert.equal(resources.size, 0);
});

test("the land under a high eye is on the map, however low the sun", () => {
  for (const [high, degrees] of [[2, 5], [1500, 9], [5500, 5], [6000, 9], [11000, 25]]) {
    const { sky, frame, told } = shaded(), a = (degrees * Math.PI) / 180;
    frame(0, [0, high, 0], [Math.cos(a), Math.sin(a), 0]);
    const [slide, , how] = told, off = (y: number) => Math.abs(slide.x + slide.z * (2400 - y) - how.z);
    assert.ok(off(high < 600 ? high : 0) < 20000, `an eye at ${high} m, a sun at ${degrees} degrees: ${off(0)} m off the middle`);
    sky.dispose();
  }
});

test("clouds that gather slowly do not make the map leap", () => {
  const { sky, frame, passes } = shaded(), sun = unit(1, 1, 0), when: number[] = [];
  for (let i = 0; i <= 64; i++) { frame(i / 60, [0, 2, 0], sun, { coverage: 0.45 + i * 0.002 }); if (passes.includes("show")) when.push(i); }
  assert.deepEqual(when, [0, 16, 32, 48, 64]);
  frame(1, [0, 2, 0], sun, { coverage: 0.9 });
  assert.ok(passes.includes("show"));
  sky.dispose();
});

test("a light has its shadow where the scene stands, though `eye` has moved the sky over it", () => {
  const { sky, camera, renderer } = shaded(), light = new DirectionalLight(), shifts: number[][] = [];
  sky.shade(light);
  camera.position.set(0, 2, 0);
  sky.update(renderer as never, camera, { time: 0, eye: [50000, 502, 0] });
  (light as unknown as { colorNode: { traverse(f: (n: object) => void): void } }).colorNode.traverse((n) => { const v = (n as { value?: { isVector3?: boolean; toArray(): number[] } }).value; if (v?.isVector3) shifts.push(v.toArray()); });
  // (One node, met in several places.)
  assert.deepEqual([...new Set(shifts.map(String))], ["50000,500,0"]);
  sky.dispose();
});

test("a light that outlives its sky keeps a map to draw with, and a second sky says that it needs a light of its own", () => {
  const a = shaded().sky, b = shaded().sky, light = new DirectionalLight(), said: unknown[] = [], warn = console.warn;
  let gone = 0;
  a.shadowMap.addEventListener("dispose", () => gone++);
  a.shade(light);
  console.warn = (...w) => void said.push(w);
  try { a.shade(light); assert.equal(said.length, 0); b.shade(light); assert.equal(said.length, 1); } finally { console.warn = warn; }
  a.dispose();
  assert.equal(gone, 0, "the light still draws with it");
  light.dispose();
  assert.equal(gone, 1);
  const other = shaded().sky;
  let freed = 0;
  other.shadowMap.addEventListener("dispose", () => freed++);
  other.dispose();
  assert.equal(freed, 1);
  b.dispose();
});

test("the way to a low sun is walked through the same places of the clouds, wherever the eye is, and no sun has none", () => {
  const at = sunWayFor(unit(1, 0.1, 0.4)), one = sunWayMiddle(at, [25000, -7000]), [x, z] = at.heading;
  for (const [dx, dz] of [[90, 0], [0, 400], [900, -1300]]) {
    const two = sunWayMiddle(at, [25000 + dx, -7000 + dz]), aside = (two[1] - one[1]) * x - (two[0] - one[0]) * z, along = (two[0] - one[0]) * x + (two[1] - one[1]) * z, row = (2 * at.lies[1]) / 64 / at.sun[1];
    for (const [off, step] of [[aside, 500], [along, row]]) assert.ok(Math.abs(off / step - Math.round(off / step)) < 1e-6, `${off} is no multiple of ${step}`);
    assert.ok(Math.hypot(two[0] - 25000 - dx, two[1] + 7000 - dz) < 2500);
  }
  for (const sun of [[0, -1, 0], [0, 1, 0], [0, -0.99, 0.14]] as const) {
    const { sun: way, heading, lies } = sunWayFor(sun);
    for (const v of [...way, ...heading, ...lies]) assert.ok(Number.isFinite(v));
    assert.ok(Math.abs(Math.hypot(...heading) - 1) < 1e-6 && (sun[1] > 0 || Math.hypot(way[0], way[2]) > 0.9), String(sun));
  }
});
