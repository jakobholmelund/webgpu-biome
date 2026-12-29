// The lab's other places (lab/places): that a walker starts on dry land, that trees stand where trees can, that the light
// holds all day wherever a place lies, and that the mountains, the mesas and the falling water are sound shapes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { float, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { clockFace, dateFace, lightAtHour } from "../lab/grove/hours.ts";
import type { Shade } from "../lab/grove/shade.ts";
import { createFalls } from "../lab/places/fall.ts";
import { MADE_BY, bundle, keyOf, unbundle } from "../lab/places/grounds.ts";
import { PLACES } from "../lab/places/index.ts";
import { JUNGLE_LAND, plant as plantJungle, shore } from "../lab/places/jungle.ts";
import { SHAPES as JUNGLE_SHAPES, SPECIES as JUNGLE_SPECIES } from "../lab/places/jungleWood.ts";
import { SHAPES as LAKE_SHAPES } from "../lab/places/lakeWood.ts";
import { plant as plantLake, raiseLand } from "../lab/places/lake.ts";
import { createMesas } from "../lab/places/mesas.ts";
import { crested } from "../lab/places/mountains.ts";
import { createVines } from "../lab/places/vines.ts";

const places = await Promise.all(Object.entries(PLACES).map(async ([id, p]) => ({ id, name: p.name, ...(await p.load()) })));

test("every place opens at an hour and a day its sliders have, and each of its views is somewhere to stand", () => {
  assert.equal(new Set(places.map((p) => p.name)).size, places.length);
  for (const p of places) {
    assert.ok(p.says.length > 30, `${p.id} says nothing`);
    assert.ok(p.opens.clock > p.day[0] && p.opens.clock < p.day[1], `${p.id} opens at ${clockFace(p.opens.clock)}`);
    if (p.year) assert.ok(p.opens.date >= p.year[0] && p.opens.date <= p.year[1], `${p.id} opens on ${dateFace(p.opens.date)}`);
    assert.ok(p.views.length >= 6);
    for (const [i, [x, z, tx, tz]] of p.views.entries()) {
      assert.ok(p.dry(x, z), `${p.id}, view ${i + 1}: nobody can stand at ${x}, ${z}`);
      assert.ok(Math.hypot(tx - x, tz - z) > 3, `${p.id}, view ${i + 1} looks at its own feet`);
    }
    for (let x = -120; x <= 120; x += 7.3) for (let z = -120; z <= 120; z += 7.1) assert.ok(Number.isFinite(p.heightAt(x, z)), `${p.id} at ${x}, ${z}`);
  }
});

test("wherever a place lies its light is sound from morning to night, and brightest with the sun high", () => {
  for (const p of places) for (const date of new Set([p.opens.date, ...(p.year ?? [])])) {
    let before = lightAtHour(p.day[0], date, p.where), high = before;
    for (let clock = p.day[0]; clock <= p.day[1]; clock += 0.02) {
      const now = lightAtHour(clock, date, p.where), numbers = (l: typeof now) => [...l.sun, ...l.shade, l.gain, l.sky, l.hue, l.dusk, l.beams, l.mist, l.sparks, ...l.skySun], was = numbers(before), what = `${p.id}, ${dateFace(date)}, ${clockFace(clock)}`;
      assert.ok(Math.abs(Math.hypot(...now.toward) - 1) < 1e-6 && Math.abs(Math.hypot(...now.skySun) - 1) < 1e-6, what);
      // (Near the equator the sun goes through the top of the sky, and its bearing turns round within minutes: the light does not.)
      numbers(now).forEach((v, i) => assert.ok(Number.isFinite(v) && Math.abs(v - was[i]) < 0.2, `${what}: number ${i} goes from ${was[i]} to ${v}`));
      if (now.degrees > high.degrees) high = now;
      before = now;
    }
    assert.ok(high.degrees > (date === p.opens.date ? 45 : 10) && high.sun[1] > 1 && high.dusk < 0.06, `${p.id} on ${dateFace(date)}: the sun ${high.degrees.toFixed(1)} degrees up gives ${high.sun}`);
  }
});

test("the lake's mountains: every river runs down to the edge, the highest summit is as high as asked, and they are raised the same way each time", () => {
  const { range, landAt } = raiseLand(), { n, heights: h, flow } = range;
  assert.ok(h.every(Number.isFinite) && flow.every((v) => v > 0));
  const highest = h.reduce((a, v) => Math.max(a, v), -Infinity);
  assert.ok(Math.abs(highest - range.top) < 0.02 * range.top, `${highest} for ${range.top}`);
  // A point of the mountains with no lower one beside it would be a pit that no water leaves.
  let pits = 0, inside = 0;
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const k = j * n + i, x = range.x0 + i * range.cell, z = range.z0 + j * range.cell;
    if (h[k] < 30 || Math.hypot(x, z) < 460) continue;
    inside++;
    if ([-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1].every((d) => h[k + d] >= h[k])) pits++;
  }
  assert.ok(inside > 40000 && pits < inside * 0.002, `${pits} pits among ${inside} points`);
  // (No step where the near land hands over to them: nothing steeper than their own walls.)
  for (let a = 0; a < 6.28; a += 0.05) for (let r = 280; r < 440; r += 4) {
    const at = (q: number) => landAt(Math.cos(a) * q, Math.sin(a) * q), step = Math.abs(at(r + 1) - at(r));
    assert.ok(step < 2.2, `a step of ${step.toFixed(2)} m at ${a.toFixed(2)}, ${r}`);
  }
  assert.deepEqual(raiseLand().range.heights, h);
});

test("a crest made whole is the same mountain: from the lake its line against the sky moves by less than a degree or so, and nothing low is touched", () => {
  const { range } = raiseLand(), { n, cell, x0, z0, heights: h } = range, now = crested(range), was = new Float32Array(720).fill(-1), is = was.slice();
  let moved = 0;
  for (let k = 0; k < n * n; k++) {
    const x = x0 + (k % n) * cell, z = z0 + Math.floor(k / n) * cell, r = Math.hypot(x, z);
    assert.ok(Number.isFinite(now[k]) && (h[k] > 0.38 * range.top - 1 || now[k] === h[k]), `${x}, ${z}`);
    if (now[k] !== h[k]) moved++;
    if (r < 426 || r > 1390) continue;
    // (The eye at the lake's own opening.)
    const d = Math.hypot(x - 9, z - 19), a = (Math.round((Math.atan2(x - 9, 19 - z) / Math.PI) * 360) + 720) % 720;
    was[a] = Math.max(was[a], (Math.atan2(h[k] - 3, d) * 180) / Math.PI);
    is[a] = Math.max(is[a], (Math.atan2(now[k] - 3, d) * 180) / Math.PI);
  }
  const off = was.map((v, a) => Math.abs(v - is[a]));
  assert.ok(moved > 1000, `${moved} points`);
  assert.ok(Math.max(...off) < 1.4 && off.reduce((a, v) => a + v, 0) / 720 < 0.25, `${Math.max(...off).toFixed(2)} degrees`);
});

test("the lake's trees and the jungle's stand on dry land, clear of the views, each of a shape there is", () => {
  const { range, landAt } = raiseLand();
  const woods = [
    { id: "lake", stand: plantLake(landAt, range), shapes: LAKE_SHAPES, wet: (x: number, z: number) => landAt(x, z) < 0.3 },
    { id: "jungle", stand: plantJungle(), shapes: JUNGLE_SHAPES, wet: (x: number, z: number) => shore(x, z) < 1.02 },
  ];
  for (const w of woods) {
    assert.ok(w.stand.length > 400, `${w.id}: ${w.stand.length} trees`);
    const views = places.find((p) => p.id === w.id)!.views;
    for (const t of w.stand) {
      const what = `${w.id}: ${w.shapes[t.shape]?.id} at ${t.x.toFixed(1)}, ${t.z.toFixed(1)}`;
      assert.ok([t.x, t.y, t.z, t.scale, t.yaw].every(Number.isFinite) && t.scale > 0.2 && t.scale < 2, what);
      assert.ok(!w.wet(t.x, t.z), `${what} stands in the water`);
      for (const [x, z] of views) assert.ok(Math.hypot(t.x - x, t.z - z) > 0.8 + w.shapes[t.shape].trunkRadius * t.scale, `${what} stands where a view is seen from`);
    }
  }
  assert.ok(JUNGLE_SHAPES.every((s) => JUNGLE_SPECIES[s.species] !== undefined));
  assert.equal(new Set(JUNGLE_SHAPES.map((s) => `${s.species}/${s.seed}`)).size, JUNGLE_SHAPES.length);
  assert.deepEqual(plantJungle(), woods[1].stand);
});

const node = { shade: { inAir: () => float(1), at: () => float(1) } as unknown as Shade, noise: new THREE.Texture(), time: float(0), sun: vec3(0, 1, 0), sunTint: vec3(1), shadeTint: vec3(0.3), air: (c: THREE.Node<"vec3">) => c };
const positions = (g: THREE.BufferGeometry) => { const p = g.getAttribute("position"); return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)] as const); };
const meshes = (o: THREE.Object3D) => { const out: THREE.Mesh[] = []; o.traverse((m) => { if ((m as THREE.Mesh).isMesh) out.push(m as THREE.Mesh); }); return out; };

test("the waterfall lets go at its lip and comes down on the pool, and the lianas hang over the land", () => {
  const lips = JUNGLE_LAND.falls!, falls = createFalls({ ...node, lips } as never), sheet = meshes(falls.object)[0], at = positions(sheet.geometry);
  assert.ok(at.every((p) => p.every(Number.isFinite)));
  const low = Math.min(...at.map((p) => p[1])), top = Math.max(...at.map((p) => p[1])), lip = lips[0];
  assert.ok(Math.abs(low - lip.foot) < 0.6 && top > lip.y && top < lip.y + 0.2, `from ${top} down to ${low}`);
  // Its foot is in the pool, and the rock is behind it all the way down.
  for (const [x, y, z] of at) if (y < 0.3) assert.ok(shore(x, z) < 1.12, `the water lands on the bank, at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  for (const [x, y, z] of at) if (y < lip.y - 0.25 && y > 0.1) assert.ok(JUNGLE_LAND.heightAt(x, z) < y + 0.05, `the water runs inside the rock at ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`);
  falls.dispose();
  const vines = createVines({ ...node, vines: JUNGLE_LAND.vines! } as never), ropes = positions(meshes(vines.object)[0].geometry);
  assert.ok(JUNGLE_LAND.vines!.length > 30 && ropes.length > 5000);
  for (const [x, y, z] of ropes) assert.ok(y > JUNGLE_LAND.heightAt(x, z) - 0.6, `a liana runs under the ground at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  vines.dispose();
});

test("a mesa is one closed skin, wider at its foot than at its top", () => {
  const made = createMesas({ ...node, cloud: () => float(1) } as never, [{ x: 0, z: 0, long: 60, wide: 40, turn: 0.3, high: 150, seed: 3 }], () => 0, [0.5, 0.3, 0.2]), g = meshes(made.object)[0].geometry, at = positions(g), index = g.index!;
  assert.ok(at.every((p) => p.every(Number.isFinite)));
  const spread = (from: number, to: number) => { const of = at.filter((p) => p[1] >= from && p[1] <= to).map((p) => Math.hypot(p[0], p[2])); return Math.max(...of); };
  assert.ok(spread(-20, 12) > spread(140, 170) * 1.3);
  // By where its corners are: an edge that only one triangle has is a hole, but for the one round its foot.
  const key = (i: number) => at[i].map((v) => v.toFixed(3)).join(), edges = new Map<string, number>();
  for (let t = 0; t < index.count; t += 3) {
    const c = [0, 1, 2].map((k) => key(index.getX(t + k)));
    if (new Set(c).size < 3) continue;
    for (const [p, q] of [[c[0], c[1]], [c[1], c[2]], [c[2], c[0]]]) { const e = p < q ? `${p}|${q}` : `${q}|${p}`; edges.set(e, (edges.get(e) ?? 0) + 1); }
  }
  const open = [...edges].filter(([, n]) => n === 1).map(([e]) => Number(e.split("|")[0].split(",")[1]));
  assert.ok(open.every((y) => y < 1), `open edges up to ${Math.max(...open)} m`);
  made.dispose();
});

test("the grounds made beforehand for a place come out of their file as they went in, and are known by all that made them", () => {
  const picture = (n: number, k: number) => Uint8Array.from({ length: n }, (_, i) => (i * k) % 251);
  const kept = [{ key: "a", n: 4, size: 1.6, albedo: picture(37, 3), normal: picture(11, 5) }, { key: "b", n: 4, size: 2, albedo: picture(1, 7), normal: picture(64, 9) }];
  const file = bundle(kept);
  assert.deepEqual(unbundle(file).map((g) => ({ ...g, albedo: [...g.albedo], normal: [...g.normal] })), kept.map((g) => ({ ...g, albedo: [...g.albedo], normal: [...g.normal] })));
  // (Read out of the middle of something larger, too.)
  const wide = new Uint8Array(file.length + 9); wide.set(file, 5);
  assert.deepEqual([...unbundle(wide.subarray(5, 5 + file.length))[1].normal], [...kept[1].normal]);
  for (const { id, grounds } of places) {
    if (!grounds) { assert.equal(id, "grove", `${id} has its grounds made each time it opens`); continue; }
    assert.equal(grounds.file, `grove/${id}.grounds`);
    assert.equal(new Set(grounds.of.map(keyOf)).size, grounds.of.length);
    const [g] = grounds.of, first = g.recipe.falls[0];
    assert.equal(keyOf({ recipe: structuredClone(g.recipe), seed: g.seed }), keyOf(g));
    assert.notEqual(keyOf({ ...g, seed: g.seed + 1 }), keyOf(g));
    assert.notEqual(keyOf({ ...g, recipe: { ...g.recipe, falls: [{ ...first, cover: (first?.cover ?? 0) + 0.01 }, ...g.recipe.falls.slice(1)] } }), keyOf(g));
  }
});
