// A plant as plain triangles and pictures (src/plain.ts): what a file of it holds.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_FLORA_SPECIES, HERB_FLORA_SPECIES, PLAIN_FLORA_SPECIES, type FloraSpecies, bestDayOf, bestSeedOf, plainPlant, plainPlantPictures } from "../src/index.ts";

const of = (id: string): FloraSpecies => PLAIN_FLORA_SPECIES.find((s) => s.id === id)!;
/** Leaves and stems, a cactus, a palm-like crown, what floats, and the smallest. */
const SOME = ["cowParsley", "saguaro", "heliconia", "waterLily", "dogRose", "horsetail", "gentian", "agave"].map(of);

/** The ferns, which wear a sheet of their own. */
const FERNS = ["ladyFern", "bracken", "swordFern", "royalFern", "hartstongueFern"].map(of);

test("every plant with a habit of its own, and every fern, comes at three distances, its foot on the ground", () => {
  assert.equal(PLAIN_FLORA_SPECIES.length, HERB_FLORA_SPECIES.length + 28);
  for (const s of [...SOME, ...FERNS]) {
    const p = plainPlant(s);
    assert.equal(p.levels.length, 3, s.id);
    let last = Infinity;
    for (const [i, l] of p.levels.entries()) {
      const n = l.position.length / 3, triangles = l.index.length / 3;
      assert.ok(triangles > 10 && triangles < last, `${s.id} ${i}: ${triangles} triangles, under ${last}`);
      last = triangles;
      for (const [name, a, each] of [["normal", l.normal, 3], ["uv", l.uv, 2], ["color", l.color, 3], ["sway", l.sway, 2], ["flutter", l.flutter, 2]] as const) assert.equal(a.length, n * each, `${s.id} ${name}`);
      for (const a of [l.position, l.normal, l.uv, l.color, l.sway, l.flutter]) assert.ok(a.every(Number.isFinite), `${s.id} ${i}: every number is one`);
      for (const a of [l.uv, l.color, l.sway, l.flutter]) assert.ok(a.every((x) => x >= 0 && x <= 1), `${s.id} ${i}: a share is 0..1`);
      assert.ok(l.index.every((v) => v < n));
      let low = Infinity, high = -Infinity;
      for (let v = 1; v < l.position.length; v += 3) { low = Math.min(low, l.position[v]); high = Math.max(high, l.position[v]); }
      // (A drooping leaf may dip its tip into the soil.)
      assert.ok(low > -0.2 * Math.max(0.3, high) && low < 0.1 * Math.max(0.3, high), `${s.id} ${i}: its foot is at ${low.toFixed(3)} m`);
      assert.ok(high > 0.6 * s.height && high < 1.9 * s.height + 0.12, `${s.id} ${i}: ${high.toFixed(2)} m tall, its kind ${s.height}`);
    }
  }
});

test("a triangle's front is the side its normals are on", () => {
  for (const s of [...SOME, ...FERNS]) for (const l of plainPlant(s).levels.slice(0, 2)) {
    let right = 0, wrong = 0;
    const at = (i: number) => [l.position[i * 3], l.position[i * 3 + 1], l.position[i * 3 + 2]];
    for (let t = 0; t < l.index.length; t += 3) {
      const [a, b, c] = [l.index[t], l.index[t + 1], l.index[t + 2]], A = at(a), B = at(b).map((x, k) => x - A[k]), C = at(c).map((x, k) => x - A[k]);
      const N = [B[1] * C[2] - B[2] * C[1], B[2] * C[0] - B[0] * C[2], B[0] * C[1] - B[1] * C[0]], long = Math.hypot(...N);
      if (long < 1e-12) continue;
      const facing = [a, b, c].reduce((sum, v) => sum + (N[0] * l.normal[v * 3] + N[1] * l.normal[v * 3 + 1] + N[2] * l.normal[v * 3 + 2]) / long, 0);
      // (A picture that stands for something round has normals square to it, near enough.)
      if (facing >= -0.02) right++; else wrong++;
    }
    assert.equal(wrong, 0, `${s.id}: ${wrong} of ${right + wrong} are turned inside out`);
  }
});

test("every corner of all of them has a direction to be lit from", () => {
  for (const species of PLAIN_FLORA_SPECIES) for (const seed of [1, 2]) for (const [tier, { normal }] of plainPlant(species, { seed }).levels.entries()) {
    let without = 0;
    for (let i = 0; i < normal.length; i += 3) if (!(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-3)) without++;
    assert.equal(without, 0, `${species.id}, seed ${seed}, shape ${tier}`);
  }
});

test("no two triangles lie in one place: each would shade the other where light is followed ray by ray", () => {
  for (const species of [...SOME, ...FERNS]) for (const [tier, { position, index }] of plainPlant(species).levels.entries()) {
    const seen = new Set<string>();
    for (let t = 0; t < index.length; t += 3) {
      const key = [0, 1, 2].map((k) => [0, 1, 2].map((q) => Math.round(position[index[t + k] * 3 + q] * 2e4)).join()).sort().join(" ");
      assert.ok(!seen.has(key), `${species.id}, shape ${tier}: two at ${key}`);
      seen.add(key);
    }
  }
});

test("its pictures lie beside each other on one sheet, and each triangle keeps to its own", () => {
  for (const s of SOME) {
    const p = plainPlant(s), power = (x: number) => Number.isInteger(Math.log2(x));
    assert.ok(power(p.width) && power(p.height) && Math.max(p.width / p.height, p.height / p.width) <= 8, `${s.id}: ${p.width} x ${p.height}`);
    const taken = new Uint8Array((p.width / 4) * (p.height / 4));
    // (Where each picture lies, found from what the triangles read of it.)
    const l = p.levels[0], boxes: [number, number, number, number][] = [];
    for (let t = 0; t < l.index.length; t += 3) {
      const u = [0, 1, 2].map((k) => l.uv[l.index[t + k] * 2] * p.width), v = [0, 1, 2].map((k) => l.uv[l.index[t + k] * 2 + 1] * p.height);
      boxes.push([Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)]);
    }
    const starts = p.cells.map((c) => [c.x, c.y] as const);
    assert.equal(new Set(starts.map(String)).size, starts.length, `${s.id}: two pictures in one place`);
    for (const [x0, y0, x1, y1] of boxes) {
      const home = starts.filter(([x, y]) => x <= x0 + 0.01 && y <= y0 + 0.01).sort((a, b) => b[0] + b[1] - a[0] - a[1]);
      assert.ok(home.length, `${s.id}: a triangle reads outside every picture`);
      // (None reaches over the start of a picture to its right or under it.)
      const next = starts.some(([x, y]) => x > x0 + 0.01 && x < x1 - 0.01 && y > y0 + 0.01 && y < y1 - 0.01);
      assert.ok(!next, `${s.id}: a triangle runs into another picture`);
    }
    assert.ok(taken.length > 0);
  }
});

test("the same seed is the same plant, another one is another, and size and day are kept to", () => {
  const s = of("cowParsley"), a = plainPlant(s, { seed: 4 }), b = plainPlant(s, { seed: 4 }), c = plainPlant(s, { seed: 5 }), large = plainPlant(s, { seed: 4, size: 2 });
  assert.deepEqual(a.levels[0].position, b.levels[0].position);
  assert.notDeepEqual(a.levels[0].position, c.levels[0].position);
  for (let i = 0; i < 300; i++) assert.ok(Math.abs(large.levels[0].position[i] - 2 * a.levels[0].position[i]) < 1e-4);
  const best = bestDayOf(s), june = plainPlant(s, { day: best }), winter = plainPlant(s, { day: 330 });
  assert.equal(june.day, best);
  assert.ok(best > 100 && best < 260, `cow parsley is out on day ${best}`);
  assert.notDeepEqual(june.levels[0].color.slice(0, 600), winter.levels[0].color.slice(0, 600));
  const one = plainPlant(s, { bothSides: false }), two = plainPlant(s);
  // (Counted by itself, not as a share of the whole: how round the stems are has no say in it.)
  assert.ok((two.levels[0].index.length - one.levels[0].index.length) / 3 > 1000, "a leaf has a lower side of its own");
});

test("its photographs are laid on that sheet, cut out where the leaf ends", async () => {
  // (A leaf that fills the middle half of its cell.)
  const read = async () => {
    const colour = new Uint8Array(512 * 512 * 4), bumps = new Uint8Array(256 * 256 * 4).fill(128);
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const o = (y * 512 + x) * 4, on = x % 128 > 32 && x % 128 < 96; colour[o] = 60; colour[o + 1] = 120; colour[o + 2] = 30; colour[o + 3] = on ? 255 : 0; }
    return { colour, bumps };
  };
  const p = plainPlant(of("dogRose")), { color, normal, surface } = await plainPlantPictures(p, read as never);
  for (const k of [color, normal, surface]) { assert.equal(k.width, p.width); assert.equal(k.height, p.height); assert.equal(k.data.length, p.width * p.height * 4); }
  let clear = 0, full = 0;
  for (let i = 3; i < color.data.length; i += 4) if (color.data[i] < 40) clear++; else if (color.data[i] > 215) full++;
  assert.ok(clear > 0.1 * p.width * p.height && full > 0.1 * p.width * p.height, `${clear} clear, ${full} full`);
});

test("a lupin's colour takes the place of the blue in its pictures, and their white stays white", async () => {
  // (The left half of the sheet blue petal, the right half white.)
  const read = async () => {
    const colour = new Uint8Array(512 * 512 * 4).fill(255), bumps = new Uint8Array(256 * 256 * 4).fill(128);
    for (let y = 0; y < 512; y++) for (let x = 0; x < 256; x++) colour.fill(0, (y * 512 + x) * 4, (y * 512 + x) * 4 + 2);
    return { colour, bumps };
  };
  const p = plainPlant(of("lupinPink")), { color } = await plainPlantPictures(p, read as never);
  let petals = 0, marks = 0;
  for (const c of p.cells.filter((c) => c.petal)) {
    const o = ((c.y + (c.cell.h >> 1)) * p.width + c.x + (c.cell.w >> 1)) * 4, [r, g, b] = color.data.slice(o, o + 3);
    if (c.cell.x + c.cell.w <= 256) { petals++; assert.ok(r > g + 20 && r > b, `a pink petal: ${r} ${g} ${b}`); }
    else { marks++; assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 24, `a white mark: ${r} ${g} ${b}`); }
  }
  assert.ok(petals && marks, `${petals} of petal, ${marks} of white`);
  assert.ok(plainPlant(of("foxglove")).cells.every((c) => !c.petal), "another plant's colour lies over the whole of its pictures");
});

test("a fern wears its own sheet: green in summer, its withered half once its year is over, and its stalks a patch where nothing lies", async () => {
  const S = 1024, colour = new Uint8Array(S * S * 4).fill(100), bumps = new Uint8Array(S * S * 4).fill(128);
  const withered = (s: FloraSpecies, day: number) => {
    const { levels: [l], fern } = plainPlant(s, { day }), across = s.pinnate === 2 ? 1 : 0;
    let dead = 0, blade = 0;
    for (let v = 0; v < l.uv.length; v += 2) { if (l.uv[v] < fern!.patch.size / S && l.uv[v + 1] < fern!.patch.size / S) continue; blade++; if (l.uv[v + across] >= 0.5) dead++; }
    return dead / blade;
  };
  for (const s of FERNS) {
    const p = plainPlant(s), summer = withered(s, 180);
    assert.equal(p.day, 180);
    assert.ok(summer < 0.4, `${s.id}: ${summer.toFixed(2)} of it is withered at midsummer`);
    if (s.season === "herbaceous") assert.ok(withered(s, 288) > summer + 0.3, `${s.id}: it turns in autumn`);
    const { color, normal } = await plainPlantPictures(p, async (sheet) => { assert.equal(sheet, `fern_${p.fern!.sheet}`); return { colour, bumps }; });
    assert.deepEqual([color.width, color.height, normal.width], [S, S, S]);
    assert.deepEqual([...color.data.slice(0, 4)], [255, 255, 255, 255], "the stalks' patch is plain and whole");
    assert.equal(color.data[(500 * S + 500) * 4 + 3], 100, "elsewhere the sheet's own cover");
  }
});

test("the seed it is shown from bears what the kind is known by", () => {
  // (Of the flag's and the reedmace's plants the first has leaves alone.)
  for (const id of ["yellowFlag", "reedmace"]) {
    const s = of(id), best = bestSeedOf(s), day = bestDayOf(s);
    assert.ok(best > 1 && best <= 6, `${id}: ${best}`);
    assert.ok(plainPlant(s, { seed: best, day }).levels[0].index.length > plainPlant(s, { seed: 1, day }).levels[0].index.length);
  }
  assert.equal(bestSeedOf(of("lavender")), 1);
});

test("a plant the library draws in its own way only is refused by name", () => {
  assert.equal(ALL_FLORA_SPECIES.filter((s) => !PLAIN_FLORA_SPECIES.includes(s)).length, 0);
  const custom: FloraSpecies = { ...ALL_FLORA_SPECIES[0], id: "customNonHabit", archetype: "fungi", habit: undefined };
  assert.throws(() => plainPlant(custom), /customNonHabit/);
});
