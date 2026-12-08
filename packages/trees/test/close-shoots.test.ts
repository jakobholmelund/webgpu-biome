import assert from "node:assert/strict";
import { test } from "node:test";
import { BLADE, NEEDLE, NEEDLE_ARC, SHOOT_WOOD, closeShoot, type ShootDetail } from "../src/closeShoots.ts";
import { Builder, SPRAY_FOOT, cardPieces } from "../src/geometry.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { growSeasonalTree } from "../src/seasonal.ts";
import { SCAN_LOOKS, type ScanLook, checkScanLook, nearCardHalf } from "../src/scans.ts";
import { NEAR_CARDS, SPRAY_COLS, drawCloseOrgans, type Sheet } from "../src/sprays.ts";

const root = [2, 3, 4];

function shoot(needles: boolean, seed = 4711, needlesPerFascicle?: ScanLook["needlesPerFascicle"], detail?: Partial<ShootDetail>) {
  const b = new Builder({ position: 3, aDab: 4, aNormal: 4, aOffset: 4, aTangent: 4, aLimb: 4 });
  b.begin();
  b.setNode(5);
  closeShoot(b, { needles, needlesPerFascicle, paired: false, length: 0.1, hang: 0, ...detail }, root, [1, 0, 0], [1, 0, 0], 0.2, [0, 1, 0], 2, seed);
  b.end();
  return b.done();
}

test("an invalid host fascicle count falls back to paired needles", () => {
  const invalid: Partial<ScanLook> = JSON.parse('{"needlesPerFascicle":0}');
  assert.match(checkScanLook(invalid).join(" "), /needlesPerFascicle/);
  assert.deepEqual(shoot(true, 817, invalid.needlesPerFascicle), shoot(true, 817, 2));
});

test("every organ on a close shoot shares one woody attachment through wind and LOD", () => {
  for (const needles of [false, true]) {
    const { attributes: a, index, vertexNodes } = shoot(needles);
    const points = a.position.array;
    const materials = new Set<number>();
    for (let i = 0; i < points.length / 3; i++) {
      assert.equal(vertexNodes![i], 5);
      assert.deepEqual(Array.from(a.aTangent.array.subarray(4 * i, 4 * i + 3)), root);
      assert.equal(a.aLimb.array[4 * i + 3], 2);
      if (a.aOffset.array[4 * i + 3] !== NEEDLE_ARC) assert.equal(a.aDab.array[4 * i + 2], 0);
      assert.equal(a.aDab.array[4 * i + 3], a.aDab.array[3]);
      const distance = Math.hypot(...root.map((r, k) => points[3 * i + k] - r));
      assert.ok(Number.isFinite(distance) && distance < 0.65);
      materials.add(a.aOffset.array[4 * i + 3]);
    }
    assert.deepEqual(materials, new Set(needles ? [SHOOT_WOOD, NEEDLE, NEEDLE_ARC] : [SHOOT_WOOD, BLADE]));
    assert.ok(index.every(i => i < points.length / 3));
    assert.ok(index.length / 3 <= (needles ? 825 : 200), "bounded triangles per shoot");
    assert.deepEqual(shoot(needles).attributes.position.array, points);
    assert.notDeepEqual(shoot(needles, 4712).attributes.position.array, points);
  }
});

test("close oak leaves occupy a branched sprig at each species' physical blade length", () => {
  const average = (p: Float32Array, i: number, j: number) => [0, 1, 2].map(k => (p[3 * i + k] + p[3 * j + k]) / 2);
  for (const name of ["Oak", "Red oak", "Coast live oak", "Holm oak"]) {
    const look = SCAN_LOOKS[name], length = look.leafCm / 100;
    const { attributes: a, index } = shoot(false, 147, undefined, {
      length, branched: { reach: nearCardHalf(look) * 1.44, perSpray: look.perSpray },
    });
    const p = a.position.array, tags = a.aOffset.array;
    const blades: number[] = [];
    let woodyAxis = -1;
    for (let i = 0; i < p.length / 3;) {
      if (tags[4 * i + 3] === SHOOT_WOOD) {
        woodyAxis++;
        blades.push(0);
        i += 9; // Three rings of three vertices.
      } else {
        assert.equal(tags[4 * i + 3], BLADE);
        const base = average(p, i, i + 1), tip = average(p, i + 3, i + 4);
        const span = Math.hypot(...tip.map((v, k) => v - base[k]));
        assert.ok(span > 0.55 * length && span < 1.6 * length, name);
        blades[woodyAxis]++;
        i += 5;
      }
    }
    assert.equal(blades.length, 3);
    assert.ok(blades.every(n => n >= 3));
    assert.ok(index.length / 3 < 260, name);
  }
});

/** Rebuild the actual ends of every needle. The minor needles curve within a
 * four-cornered patch; x in needle radii gives the centreline at its ends. */
function needleEnds(geometry: ReturnType<typeof shoot>) {
  const a = geometry.attributes, pos = a.position.array, uv = a.aDab.array;
  const point = (i: number) => Array.from(pos.subarray(3 * i, 3 * i + 3));
  const ends: { base: number[]; tip: number[]; analytic: boolean }[] = [];
  for (let i = 0; i < pos.length / 3;) {
    const tag = a.aOffset.array[4 * i + 3];
    if (tag === NEEDLE) {
      ends.push({ base: point(i), tip: point(i + 5), analytic: false });
      i += 6;
    } else if (tag === NEEDLE_ARC) {
      const lo = uv[4 * i], hi = uv[4 * (i + 1)];
      const bow = uv[4 * i + 2];
      assert.ok(lo < 0 && hi > bow && bow > 0);
      const across = -lo / (hi - lo);
      const axis = (p: number) => point(p).map((v, k) => v + (point(p + 1)[k] - v) * across);
      ends.push({ base: axis(i), tip: axis(i + 2), analytic: true });
      i += 4;
    } else i++;
  }
  return ends;
}

test("close pine shoots have individual curved needles in species-sized fascicles", () => {
  for (const [name, count, maxTriangles] of [["Stone pine", 2, 825], ["Monterey pine", 3, 765],
    ["Torrey pine", 5, 735], ["Eastern white pine", 5, 735]] as const) {
    for (const seed of [7, 19, 37, 417, 4711]) {
      const g = shoot(true, seed, SCAN_LOOKS[name].needlesPerFascicle);
      const needles = needleEnds(g);
      assert.ok(needles.length >= 200 && needles.length <= 270);
      assert.equal(needles.length % count, 0);
      assert.ok(g.index.length / 3 <= maxTriangles);
      const sides = new Set<number>();
      for (let i = 0; i < needles.length; i++) {
        const { base, tip, analytic } = needles[i];
        assert.equal(analytic, i % count !== 0);
        const foot = needles[i - i % count].base;
        assert.ok(Math.hypot(...base.map((v, k) => v - foot[k])) < 2e-6);
        const [dx, dy, dz] = tip.map((v, k) => v - base[k]);
        const len = Math.hypot(dx, dy, dz);
        assert.ok(len > 0.03 && len < 0.17);
        sides.add(Math.floor((Math.atan2(dz, dy) + Math.PI) * 2 / Math.PI) % 4);
      }
      assert.ok(sides.size >= 3);
    }
  }
});

test("each pine bud joins the last twig ring and tapers above its papery scales", () => {
  const a = shoot(true).attributes, p = a.position.array, uv = a.aDab.array;
  let buds = 0;
  const ring: number[] = [];
  for (let i = 0; i < p.length / 3; i++) {
    if (a.aOffset.array[4 * i + 3] !== SHOOT_WOOD) continue;
    if (uv[4 * i] < 1) {
      ring.push(i);
      if (ring.length > 3) ring.shift();
    } else if (uv[4 * i + 1] === 0) {
      buds++;
      const d = [0, 1, 2].map(k => p[3 * i + k] - ring.reduce((sum, j) => sum + p[j * 3 + k] / 3, 0));
      assert.ok(Math.hypot(...d) < 1e-6);
      const length = Math.hypot(...[0, 1, 2].map(k => p[(i + 1) * 3 + k] - p[i * 3 + k]));
      assert.ok(length >= 0.006 && length < 0.024);
      for (let j = 2; j < 12; j++) assert.ok(uv[(i + j) * 4 + 1] < 1);
    }
  }
  assert.ok(buds >= 2 && buds <= 3);
});

test("only the broadleaf shoot reserves an atlas cell for its four blades", () => {
  const n = 128, width = SPRAY_COLS * n;
  for (const name of ["Stone pine", "Oak"]) {
    const out = { data: new Uint8Array(width * n * 4), width, height: n };
    drawCloseOrgans(out, 0, n, undefined, SCAN_LOOKS[name]);
    const left = (NEAR_CARDS - 1) * n;
    const counts = Array(4).fill(0);
    for (let y = 0; y < n; y++) for (let x = 0; x < width; x++) {
      const alpha = out.data[(width * y + x) * 4 + 3];
      if (!alpha) continue;
      assert.ok(x >= left && x < left + n);
      const tile = Number(x >= left + n / 2) + 2 * Number(y >= n / 2);
      if (alpha >= 64) counts[tile]++;
    }
    for (const count of counts) {
      if (name === "Stone pine") assert.equal(count, 0);
      else assert.ok(count > 100 && count < 0.8 * (n / 2) ** 2);
    }
  }
});

test("only sprites at an actual replacement shoot yield at arm's length", () => {
  const sp = ALL_SPECIES.find(s => s.name === "Stone pine")!;
  const tree = growSeasonalTree(sp, sp, 37);
  const length = 0.14;
  const fixed = { half: 0.3, fill: 0.9, most: 28, big: 2, bigSize: 1.2, hang: 0, rise: 0.8,
    close: { length, needles: true, paired: false, hang: 0 } };
  const { attributes: a } = cardPieces([tree], 5, 0.8, undefined, [fixed]);
  const attachments = new Map<string, Float32Array>();
  const fading = new Map<string, number[]>();
  let untouched = 0;
  for (let i = 0; i < a.position.array.length / 3; i++) {
    const tag = a.aOffset.array[4 * i + 3];
    const tangent = a.aTangent.array.subarray(4 * i, 4 * i + 3);
    if (tag < 0) attachments.set(tangent.join(","), tangent);
    if (tag === 0.25) untouched++;
    if (tag !== 0.375) continue;
    const half = a.aDab.array[4 * i + 2];
    const foot = [0, 1, 2].map(k => a.position.array[3 * i + k] - tangent[k] * SPRAY_FOOT * half);
    fading.set(foot.join(","), foot);
  }
  assert.ok(untouched > 0 && fading.size > 0 && attachments.size > 0);
  const roots = [...attachments.values()];
  for (const p of fading.values()) {
    assert.ok(roots.some(q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= 1.25 * length + 1e-5));
  }
});

test("the close lamina preserves measured variation in transmission at constant pigment", () => {
  const n = 256, size = 32;
  const albedo = { width: size, height: size, data: new Uint8Array(size * size * 4) };
  const normal = { ...albedo, data: new Uint8Array(albedo.data.length) };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    albedo.data.set([80, 140, 65, 255], i);
    normal.data.set([128, 128, x < size / 2 ? 35 : 205, 255], i);
  }
  const sheet: Sheet = { albedo, normal, set: { id: "measurement", size: [size, size], lengthCm: 11, tone: false,
    meanLinear: [0.08, 0.26, 0.05], sprites: [{ x: 0, y: 0, w: size, h: size, base: [16, 31], tip: [16, 0], size: 1 }] } };
  const width = n * SPRAY_COLS;
  const out = { width, height: n, data: new Uint8Array(width * n * 4) };
  drawCloseOrgans(out, 0, n, sheet, SCAN_LOOKS.Oak);
  const center = (n / 4 * width + (NEAR_CARDS - 1) * n + n / 4) * 4;
  const left = center - 18 * 4, right = center + 18 * 4;
  assert.equal(out.data[left + 3], 255);
  assert.equal(out.data[right + 3], 255);
  assert.equal(out.data[left], out.data[right]);
  assert.ok(Math.abs(out.data[left + 2] - out.data[right + 2]) > 40);
});

test("the thick oak midrib transmits less sky than the surrounding blade", () => {
  const n = 256, width = SPRAY_COLS * n;
  const out = { data: new Uint8Array(width * n * 4), width, height: n };
  drawCloseOrgans(out, 0, n, undefined, SCAN_LOOKS.Oak);
  const left = (NEAR_CARDS - 1) * n;
  for (let tile = 0; tile < 4; tile++) {
    const x = left + (tile % 2) * n / 2 + n / 4, y = Math.floor(tile / 2) * n / 2 + n / 4;
    const mid = (y * width + x) * 4;
    const side = mid + 12 * 4;
    assert.ok(out.data[mid + 3] > 200 && out.data[side + 3] > 200);
    assert.ok(out.data[side + 2] - out.data[mid + 2] > 65);
  }
});
