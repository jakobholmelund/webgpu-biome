import assert from "node:assert/strict";
import { test } from "node:test";
import { type FlowerMesh, PART, buildFlower, tepalOutline } from "../src/flowers/build.ts";
import { type FlowerCalendar, SOUTHERN_MAGNOLIA_CALENDAR } from "../src/flowers/calendar.ts";
import { SCAN_LOOKS, bloomShare } from "../src/scans.ts";
import { SOUTHERN_MAGNOLIA_FLOWER as FLOWER, SOUTHERN_MAGNOLIA_RANGES as RANGES } from "../src/flowers/description.ts";

/** A calendar's share on a day, as the library reads it. */
const shareInFlower = (flowering: FlowerCalendar, day: number) => bloomShare({ ...SCAN_LOOKS["Southern magnolia"], flowering }, day, 0.3);

const within = (v: number, [lo, hi]: readonly [number, number], what: string) => assert.ok(v >= lo && v <= hi, `${what} is ${v}, outside ${lo}-${hi}`);

const vertex = (m: FlowerMesh, i: number) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]] as const;

/** Vertex numbers of one part. */
const of = (m: FlowerMesh, part: number) => [...m.part.keys()].filter((i) => m.part[i] === part);

/** The greatest distance across the flower, seen from above. */
function across(m: FlowerMesh): number {
  const ids = of(m, PART.tepal);
  let d = 0;
  for (const i of ids) for (const j of ids) d = Math.max(d, Math.hypot(m.positions[i * 3] - m.positions[j * 3], m.positions[i * 3 + 2] - m.positions[j * 3 + 2]));
  return d;
}

test("the description lies inside the ranges its sources give", () => {
  within(FLOWER.tepals, RANGES.tepals, "tepals");
  assert.equal(FLOWER.tepals % FLOWER.tepalsPerWhorl, 0, "whole whorls");
  for (const v of FLOWER.tepalLength) within(v, RANGES.tepalLength, "tepal length");
  for (const v of FLOWER.tepalWidth) within(v, RANGES.tepalWidth, "tepal width");
  within(FLOWER.stamen.length, RANGES.stamenLength, "stamen length");
});

test("a tepal is obovate: widest once, past its middle", () => {
  const w = Array.from({ length: 101 }, (_, i) => tepalOutline(FLOWER, i / 100));
  const widest = w.indexOf(Math.max(...w)) / 100;
  assert.ok(widest > 0.5 && Math.abs(widest - FLOWER.tepalWidestAt) <= 0.01, `widest at ${widest}`);
  assert.ok(Math.abs(Math.max(...w) - 1) < 1e-3);
  for (let i = 1; i <= 100; i++) assert.ok(i / 100 <= widest ? w[i] >= w[i - 1] : w[i] <= w[i - 1], `one hump at ${i}`);
});

test("the mesh is sound at both details, over its opening and several seeds", () => {
  for (const detail of ["full", "reduced"] as const) {
    for (const openness of [0, 0.5, 1]) {
      for (const seed of [1, 2, 3]) {
        const m = buildFlower(FLOWER, { openness, seed, detail });
        const n = m.part.length;
        assert.equal(m.positions.length, n * 3);
        assert.equal(m.normals.length, n * 3);
        assert.equal(m.along.length, n);
        assert.ok(m.positions.every(Number.isFinite));
        for (let i = 0; i < n; i++) assert.ok(Math.abs(Math.hypot(m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]) - 1) < 1e-5, `normal ${i}`);
        let agree = 0;
        for (let t = 0; t < m.indices.length; t += 3) {
          const [i, j, k] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
          assert.ok(Math.max(i, j, k) < n);
          const [a, b, c] = [vertex(m, i), vertex(m, j), vertex(m, k)];
          const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
          const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          assert.ok(Math.hypot(...face) > 1e-6, `triangle ${t / 3} has area`);
          const dots = [i, j, k].map((q) => face[0] * m.normals[q * 3] + face[1] * m.normals[q * 3 + 1] + face[2] * m.normals[q * 3 + 2]);
          if (dots[0] + dots[1] + dots[2] > 0) agree++;
        }
        assert.ok(agree / (m.indices.length / 3) > 0.97, `${detail} ${openness}: normals on the front of ${agree} of ${m.indices.length / 3}`);
      }
    }
  }
});

test("the built sizes are the described ones, in millimetres", () => {
  // Every tepal of the full form: its midrib's length and its greatest width, against its whorl's (seeded to 5 %).
  const m = buildFlower(FLOWER, { openness: 1 });
  const ids = of(m, PART.tepal);
  const cols = 5;
  const rows = ids.length / FLOWER.tepals / cols;
  assert.ok(Number.isInteger(rows));
  for (let k = 0; k < FLOWER.tepals; k++) {
    const at = (r: number, c: number) => vertex(m, ids[(k * rows + r) * cols + c]);
    let long = 0;
    let wide = 0;
    for (let r = 0; r < rows; r++) {
      if (r > 0) long += Math.hypot(...at(r, 2).map((v, i) => v - at(r - 1, 2)[i]));
      wide = Math.max(wide, Math.hypot(...at(r, 0).map((v, i) => v - at(r, 4)[i])));
    }
    const whorl = Math.floor(k / FLOWER.tepalsPerWhorl);
    assert.ok(Math.abs(long / FLOWER.tepalLength[whorl] - 1) < 0.06, `tepal ${k} is ${long.toFixed(1)} mm long`);
    assert.ok(Math.abs(wide / FLOWER.tepalWidth[whorl] - 1) < 0.07, `tepal ${k} is ${wide.toFixed(1)} mm wide`);
  }
  for (const seed of [1, 2, 3, 4]) within(across(buildFlower(FLOWER, { openness: 1, seed })), RANGES.openDiameter, "open flower");
  // (The cone's own tip is the point on the flower's axis; the styles round it curl up a little past it.)
  const cone = Math.max(...of(m, PART.cone).filter((i) => Math.hypot(m.positions[i * 3], m.positions[i * 3 + 2]) < 1e-6).map((i) => m.positions[i * 3 + 1]));
  assert.ok(Math.abs(cone - (FLOWER.receptacle.height + FLOWER.cone.height)) < 0.01, `cone's top at ${cone} mm`);
});

test("it opens from a cup to a saucer, wider at every step", () => {
  const widths = [0, 0.25, 0.5, 0.75, 1].map((openness) => across(buildFlower(FLOWER, { openness })));
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] > widths[i - 1], widths.map((w) => w.toFixed(0)).join(" "));
});

test("the same seed builds the same flower, another seed another", () => {
  assert.deepEqual(buildFlower(FLOWER, { seed: 5 }), buildFlower(FLOWER, { seed: 5 }));
  assert.notDeepEqual(buildFlower(FLOWER, { seed: 5 }).positions, buildFlower(FLOWER, { seed: 6 }).positions);
});

/** Which square millimetres the flower covers, seen along an axis (`h`, `v` the axes of the picture). */
function silhouette(m: FlowerMesh, h: 0 | 2, v: 1 | 2): Set<number> {
  const seen = new Set<number>();
  for (let t = 0; t < m.indices.length; t += 3) {
    if (m.part[m.indices[t]] === PART.stalk) continue;
    const p = [0, 1, 2].map((q) => [m.positions[m.indices[t + q] * 3 + h], m.positions[m.indices[t + q] * 3 + v]]);
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])];
    for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) {
        const edge = (a: number[], b: number[]) => ((b[0] - a[0]) * (y + 0.5 - a[1]) - (x + 0.5 - a[0]) * (b[1] - a[1])) / area;
        if (edge(p[0], p[1]) >= 0 && edge(p[1], p[2]) >= 0 && edge(p[2], p[0]) >= 0) seen.add((y + 500) * 1000 + x + 500);
      }
    }
  }
  return seen;
}

/** The outline tolerance: how much of the full form's silhouette the reduced form may miss or add. */
const OUTLINE_TOLERANCE = 0.1;

test(`the reduced form is under 15 % of the triangles and keeps the outline to ${OUTLINE_TOLERANCE * 100} %`, (t) => {
  let worst = 0;
  for (const openness of [0, 0.35, 0.7, 1]) {
    for (const seed of [1, 2, 3]) {
      const full = buildFlower(FLOWER, { openness, seed });
      const reduced = buildFlower(FLOWER, { openness, seed, detail: "reduced" });
      assert.ok(reduced.indices.length < full.indices.length * 0.15);
      for (const [h, v] of [[0, 2], [0, 1], [2, 1]] as const) {
        const [a, b] = [silhouette(full, h, v), silhouette(reduced, h, v)];
        const differ = [...a].filter((c) => !b.has(c)).length + [...b].filter((c) => !a.has(c)).length;
        worst = Math.max(worst, differ / a.size);
      }
    }
  }
  t.diagnostic(`worst silhouette difference ${(worst * 100).toFixed(1)} %`);
  assert.ok(worst <= OUTLINE_TOLERANCE, `${(worst * 100).toFixed(1)} %`);
});

test("the calendar: nothing in winter, full in late May and June, few in summer, no jump at the new year", () => {
  const share = (day: number) => shareInFlower(SOUTHERN_MAGNOLIA_CALENDAR, day);
  for (const day of [1, 45, 90, 260, 300, 365]) assert.equal(share(day), 0, `day ${day}`);
  for (const day of [135, 150, 172]) assert.equal(share(day), 1, `day ${day}`);
  assert.ok(share(115) > 0 && share(115) < 1, "April has begun");
  assert.ok(share(215) > 0 && share(215) < 0.2, "August has a few");
  SOUTHERN_MAGNOLIA_CALENDAR.forEach(([day, s], i, all) => {
    within(day, [1, 365], "day");
    within(s, [0, 1], "share");
    assert.ok(i === 0 || day > all[i - 1][0], "days in order");
    assert.ok(Math.abs(share(day) - s) < 1e-9, "a mark is met on its day");
  });
  // A year that flowers across the new year shows the ring closes: December runs on into January.
  const winter: FlowerCalendar = [[20, 0], [340, 0], [360, 1]];
  for (const calendar of [SOUTHERN_MAGNOLIA_CALENDAR, winter]) {
    // (Eased, so steepest halfway between two days: pi / 2 times the even slope, one in twenty at the most here.)
    let step = 0;
    for (let day = 1; day <= 730; day++) step = Math.max(step, Math.abs(shareInFlower(calendar, day + 1) - shareInFlower(calendar, day)));
    assert.ok(step <= (0.05 * Math.PI) / 2 + 1e-3, `steps by ${step} at most`);
    for (const day of [1, 100.5, 364]) assert.ok(Math.abs(shareInFlower(calendar, day + 365.25) - shareInFlower(calendar, day)) < 1e-9, "a year on, the same");
  }
  assert.ok(shareInFlower(winter, 365) > shareInFlower(winter, 1) && shareInFlower(winter, 1) > 0.5);
});

test("the farthest form is 18 triangles, and as much of it is seen from above as of the reduced form", () => {
  for (const openness of [0, 0.5, 1]) {
    const [reduced, bowl] = (["reduced", "bowl"] as const).map((detail) => buildFlower(FLOWER, { openness, detail }));
    assert.equal(bowl.indices.length / 3, 18);
    const ratio = silhouette(bowl, 0, 2).size / silhouette(reduced, 0, 2).size;
    assert.ok(Math.abs(ratio - 1) < 0.1, `${ratio.toFixed(2)} of it at ${openness}`);
  }
});
