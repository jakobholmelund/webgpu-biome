// The lab's grove (lab/grove): where its trees stand, and the light of its day. It is planted by rule, so a change to the ground, the
// pond or the path can put a trunk where nobody wants one.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { FIRST, LAST, OPENS, SUMMER, YEAR_FIRST, YEAR_LAST, clockFace, dateFace, lightAtHour, seasonOn, sunAtHour } from "../lab/grove/hours.ts";
import { evenMesh } from "../lab/grove/land.ts";
import { SHAPES, SIDE, SPECIES, SUN, heightAt, pathAt, plant, shore } from "../lab/grove/layout.ts";
import { treeAlong } from "../lab/grove/take.ts";
import { GROUND_LAYERS, SKY_PRESETS, mixSkyPresets } from "../src/index.ts";

const stand = plant();

test("the grove's trees stand on dry ground, off the path, inside the drawn ground", () => {
  assert.ok(stand.length > 400, `${stand.length} trees`);
  for (const t of stand) {
    const what = `${SHAPES[t.shape].id} at ${t.x.toFixed(1)}, ${t.z.toFixed(1)}`;
    assert.ok(shore(t.x, t.z) > 1.05 && heightAt(t.x, t.z) > 0.2, `${what} stands in the pond`);
    assert.ok(pathAt(t.x, t.z) < -SHAPES[t.shape].trunkRadius * t.scale, `${what} stands on the path`);
    assert.ok(Math.max(Math.abs(t.x), Math.abs(t.z)) < SIDE / 2, `${what} stands past the edge`);
  }
});

test("no two of its trunks run into each other, and it is planted the same way each time", () => {
  for (const [i, a] of stand.entries()) for (const b of stand.slice(i + 1)) {
    const gap = Math.hypot(a.x - b.x, a.z - b.z) - SHAPES[a.shape].trunkRadius * a.scale - SHAPES[b.shape].trunkRadius * b.scale;
    assert.ok(gap > 0.5, `${SHAPES[a.shape].id} and ${SHAPES[b.shape].id} at ${a.x.toFixed(1)}, ${a.z.toFixed(1)}`);
  }
  assert.deepEqual(plant(), stand);
});

test("every shape is of a species it names, and has a seed of its own within it", () => {
  assert.ok(SHAPES.every((s) => SPECIES[s.species] !== undefined));
  assert.equal(new Set(SHAPES.map((s) => `${s.species}/${s.seed}`)).size, SHAPES.length);
});

test("its day opens under the sun the grove was laid out for", () => {
  sunAtHour(OPENS).forEach((v, i) => assert.ok(Math.abs(v - SUN[i]) < 2e-3, `${sunAtHour(OPENS)} for ${SUN}`));
  assert.ok(lightAtHour(FIRST).degrees < 0 && lightAtHour(LAST).degrees < 0 && lightAtHour(12.5).degrees > 50);
});

test("the day's light changes without a jump, is never under nothing, and has no sun in it at night", () => {
  let before = lightAtHour(FIRST);
  for (let clock = FIRST; clock <= LAST; clock += 0.02) {
    const now = lightAtHour(clock), numbers = (l: typeof now) => [...l.sun, ...l.shade, l.gain, l.sky, l.hue, l.dusk, l.beams, l.mist, l.sparks];
    assert.ok(Math.abs(Math.hypot(...now.toward) - 1) < 1e-6 && Math.abs(Math.hypot(...now.skySun) - 1) < 1e-6);
    assert.ok(now.skySun[1] > 0.02, "the sky's own sun is held over the horizon");
    numbers(now).forEach((v, i) => {
      assert.ok(Number.isFinite(v) && v >= 0, `number ${i} is ${v} at ${clockFace(clock)}`);
      assert.ok(Math.abs(v - numbers(before)[i]) < 0.12, `number ${i} jumps at ${clockFace(clock)}: ${numbers(before)[i]} to ${v}`);
    });
    if (now.degrees < -1) assert.deepEqual(now.sun, [0, 0, 0], clockFace(clock));
    before = now;
  }
  assert.equal(clockFace(5.999), "06:00");
});

test("two skies blend from one to the other, and the presets stay as they are", () => {
  const a = SKY_PRESETS["rose-twilight"], b = SKY_PRESETS["golden-cumulus"], kept = JSON.stringify([a, b]);
  const flat = (o: object): number[] => Object.values(o).flatMap((v) => (typeof v === "number" ? [v] : v && typeof v === "object" ? flat(v) : []));
  const [from, half, to] = [0, 0.5, 1].map((t) => flat(mixSkyPresets(a, b, t)));
  assert.deepEqual(from, flat(a));
  assert.deepEqual(to, flat(b));
  half.forEach((v, i) => assert.ok(v >= Math.min(from[i], to[i]) - 1e-9 && v <= Math.max(from[i], to[i]) + 1e-9));
  assert.equal(JSON.stringify([a, b]), kept);
});

test("its year turns: the sun stands lower in October, the grass and the leaves follow the date, and July is as it was", () => {
  assert.ok(sunAtHour(12.5, 290)[1] < sunAtHour(12.5)[1] - 0.3);
  const july = seasonOn(SUMMER), october = seasonOn(292), april = seasonOn(YEAR_FIRST);
  assert.deepEqual([july.turned, july.tall, july.fresh, july.falling, july.flowers, ...july.grass], [0, 1, 0, 0, true, 1, 1, 1]);
  assert.ok(october.turned > 0.9 && october.falling > 0.9 && !october.flowers && april.tall < 0.6 && april.falling === 0);
  let before = seasonOn(YEAR_FIRST);
  for (let date = YEAR_FIRST; date <= YEAR_LAST; date++) {
    const now = seasonOn(date), numbers = (s: typeof now) => [s.turned, s.tall, s.fresh, s.falling, ...s.grass];
    numbers(now).forEach((v, i) => assert.ok(v >= 0 && Math.abs(v - numbers(before)[i]) < 0.08, `number ${i} jumps on ${dateFace(date)}`));
    before = now;
  }
  assert.deepEqual([dateFace(1), dateFace(SUMMER), dateFace(290), dateFace(365)], ["1 January", "7 July", "17 October", "31 December"]);
});

test("the ground's photographs are all there, a colour and a relief to a layer", () => {
  for (const id of GROUND_LAYERS) for (const kind of ["albedo", "normal"]) assert.ok(existsSync(new URL(`../src/assets/ground/${id}.${kind}.avif`, import.meta.url)), `${id}.${kind}`);
  assert.ok(existsSync(new URL("../src/assets/ground/leaves.avif", import.meta.url)));
});

test("a click finds the tree it falls on: a trunk before a crown behind it, a crown from outside only, nothing in the open sky", () => {
  const { stand } = { stand: [{ x: 0, y: 0, z: -20, yaw: 0, shape: 0, scale: 1 }, { x: 0, y: 0, z: -60, yaw: 0, shape: 0, scale: 1 }] as ReturnType<typeof plant> };
  const eye = (x: number, z: number) => ({ x, y: heightAt(x, z) + 1.7, z });
  const toward = (from: { x: number; y: number; z: number }, x: number, y: number, z: number) => { const d = { x: x - from.x, y: y - from.y, z: z - from.z }, n = Math.hypot(d.x, d.y, d.z); return { x: d.x / n, y: d.y / n, z: d.z / n }; };
  const a = eye(0, 20);
  assert.equal(treeAlong(stand, a, toward(a, 0, heightAt(0, -20) + 1.5, -20)), 0);
  assert.equal(treeAlong(stand, a, { x: 0, y: 1, z: 0 }), null);
  const under = eye(3, -20);
  assert.equal(treeAlong(stand, under, { x: 1, y: 0.2, z: 0 }), null);
});

test("the ground's mesh has few triangles where it lies even, is nowhere farther from its heights than asked, and has no crack", () => {
  const n = 129, bend = (x: number, z: number) => (Math.hypot(x - 40, z - 70) < 30 ? 1.4 * Math.cos((Math.hypot(x - 40, z - 70) / 30) * (Math.PI / 2)) ** 2 : 0) + 0.02 * x;
  const heights = Float32Array.from({ length: n * n }, (_, k) => bend(k % n, Math.floor(k / n))), off = 0.03;
  const { corners, triangles } = evenMesh(heights, n, () => off);
  assert.ok(triangles.length / 3 < (n - 1) ** 2 * 2 * 0.2, `${triangles.length / 3} triangles`);
  assert.equal(new Set(corners).size, corners.length);
  let covered = 0, worst = 0;
  const edges = new Map<string, number>();
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((i) => corners[triangles[t + i]]), at = (k: number) => [k % n, Math.floor(k / n), heights[k]] as const;
    const [ax, az, ay] = at(a), [bx, bz, by] = at(b), [cx, cz, cy] = at(c), twice = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    // (Seen from above each turns the same way.)
    assert.ok(twice < 0, "a triangle faces down");
    covered -= twice / 2;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
    for (let z = Math.min(az, bz, cz); z <= Math.max(az, bz, cz); z++) for (let x = Math.min(ax, bx, cx); x <= Math.max(ax, bx, cx); x++) {
      const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / twice, v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / twice, w = 1 - u - v;
      if (u >= 0 && v >= 0 && w >= 0) worst = Math.max(worst, Math.abs(u * ay + v * by + w * cy - heights[z * n + x]));
    }
  }
  assert.equal(covered, (n - 1) ** 2);
  assert.ok(worst < off * 2, `${worst.toFixed(3)} m off`);
  // (An edge inside has a triangle on each side, the same two corners both ways: with a corner in its middle on one side it would be a crack.)
  for (const [edge, times] of edges) {
    const [p, q] = edge.split(">").map(Number), rim = (k: number) => [k % n === 0, k % n === n - 1, k < n, k >= n * (n - 1)];
    assert.equal(times, 1);
    if (!rim(p).some((r, i) => r && rim(q)[i])) assert.ok(edges.has(`${q}>${p}`), `a crack at ${p % n}, ${Math.floor(p / n)}`);
  }
  assert.throws(() => evenMesh(heights, 100, () => 1), /2\^k \+ 1/);
});
