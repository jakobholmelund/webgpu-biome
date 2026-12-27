// The ground maker, without a browser: its pictures here are plain shapes, for what is tested is what it does with them.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { ALL_SPECIES } from "webgpu-trees";
import { FALLEN_LEAVES, GROUND_KINDS, GROUND_RECIPES, type GroundPicture, type GroundPictures, type GroundRecipe, type GroundScan, createGroundMaker, cutSheet, floorUnder, groundFromPhoto, groundGlb, groundMaps, groundTextures, layGrounds, makeGround, packLayer, pictureUrls, picturesOf, tileOf, zipOf } from "../src/index.ts";
import { MADE_BY } from "../lab/places/grounds.ts";

/** A sheet of three things to a row on nothing: ovals, each of a colour of its own. */
function sheet(rows = 3, size = 192): GroundPicture {
  const data = new Uint8Array(size * (size / 3) * rows * 4), cell = size / 3;
  for (let y = 0; y < cell * rows; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, c = Math.floor(x / cell), r = Math.floor(y / cell), u = (x - (c + 0.5) * cell) / (cell * 0.26), v = (y - (r + 0.5) * cell) / (cell * 0.42);
    data.set([60 + c * 50, 50 + r * 40, 40, u * u + v * v < 1 ? 255 : 0], i);
  }
  return { width: size, height: cell * rows, data };
}
const oval = cutSheet(sheet()), dozen = cutSheet(sheet(4)), face = tileOf({ width: 64, height: 64, data: Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => (i % 4 === 3 ? 255 : 110 + ((i * 37) % 50))) });
const picturesFor = (recipe: GroundRecipe): GroundPictures => { const w = picturesOf(recipe), of = <T>(ids: string[], v: T) => Object.fromEntries(ids.map((id) => [id, v])); return { leaves: of(w.leaves, oval), bits: of(w.bits, dozen), rocks: of(w.rocks, face) }; };
const make = (recipe: GroundRecipe, points = 96, seed = 1) => makeGround(recipe, picturesFor(recipe), { points, seed });
const recipes = Object.values(GROUND_RECIPES) as GroundRecipe[];
const PLAIN: GroundRecipe = { id: "plain", name: "Plain", size: 1, bed: { as: "soil", tone: "#665544", broad: 0.02, fine: 0.008 }, falls: [{ fall: "stones", cover: 0.2, size: [0.02, 0.08], round: 0.8, middle: [0.6, 0.9], least: [0.4, 0.6], tones: ["#998877"] }] };

test("a sheet of pictures is cut into its things, row by row", () => {
  assert.equal(oval.length, 9);
  // (Their mean colours tell which is which: redder to the right, greener further down.)
  for (let i = 0; i < 9; i++) {
    if (i % 3) assert.ok(oval[i].mean[0] > oval[i - 1].mean[0], `thing ${i} lies right of thing ${i - 1}`);
    if (i > 2) assert.ok(oval[i].mean[1] > oval[i - 3].mean[1], `thing ${i} lies under thing ${i - 3}`);
    assert.ok(Math.abs(oval[i].wide - 26 / 42) < 0.08, `thing ${i} is ${oval[i].wide} as wide as long`);
  }
});

test("every picture a ground asks for is there: the ready ones, and the floor under every tree", () => {
  const floors = ALL_SPECIES.map((s) => floorUnder(s));
  assert.equal(recipes.length, 46);
  for (const r of [...recipes, ...floors]) {
    const urls = pictureUrls(r);
    for (const url of [...Object.values(urls.leaves!).flatMap((l) => [l.color, l.relief ?? l.color]), ...Object.values(urls.bits!), ...Object.values(urls.rocks!)]) assert.ok(existsSync(fileURLToPath(url)), `${r.id}: ${url}`);
    for (const f of r.falls) if (f.fall === "leaves") for (const id of f.of) assert.ok(id in FALLEN_LEAVES, `${r.id}: ${id} has a length and colours of its own`);
  }
  for (const [id, r] of Object.entries(GROUND_RECIPES)) assert.equal(r.id, id);
  // (The little pictures of them all lie in this order: `tools/scans/ground-cards.mjs` lays them, and the front page reads their names.)
  const laid = JSON.parse(readFileSync(new URL("../lab/assets/ground/cards.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.entries(laid.grounds), recipes.map((r) => [r.id, r.name]));
  assert.equal(laid.trees.length, ALL_SPECIES.length);
  assert.throws(() => pictureUrls({ ...PLAIN, falls: [{ fall: "leaves", of: ["nobody"], deep: 1 }] }), /no leaf picture is called nobody/);
  assert.equal(pictureUrls({ ...PLAIN, falls: [{ fall: "leaves", of: ["mine"], deep: 1 }] }, { leaves: { mine: { color: "/mine.png" } } }).leaves!.mine.color, "/mine.png");
});

test("the floor under a tree is of its own leaves, cones and needles", () => {
  const falls = (name: string | string[]) => floorUnder(name).falls;
  assert.ok(falls("Beech").some((f) => f.fall === "leaves" && f.of.includes("beech")));
  assert.ok(falls("Spruce").some((f) => f.fall === "needles") && falls("Spruce").some((f) => f.fall === "bits" && f.of === "cones"));
  assert.ok(!falls("Spruce").some((f) => f.fall === "leaves"));
  const both = falls(["Oak", "Scots pine"]);
  assert.ok(both.some((f) => f.fall === "leaves") && both.some((f) => f.fall === "needles"));
  assert.equal(floorUnder(["Oak", "Scots pine"]).name, "Under oak and Scots pine");
  assert.throws(() => floorUnder([]), /under no tree/);
});

test("every ready ground can be made: whole numbers, nothing out of its range, some relief", () => {
  for (const r of recipes) {
    const g = make(r, 64);
    assert.equal(g.n, 64); assert.equal(g.size, r.size);
    assert.ok(g.depth > 0.002 && g.depth < 0.4, `${r.id} is ${g.depth} m deep`);
    let least = 1, most = 0;
    for (const h of g.height) { least = Math.min(least, h); most = Math.max(most, h); }
    assert.ok(least >= 0 && most <= 1 && most - least > 0.5, `${r.id}: heights from ${least} to ${most}`);
    assert.ok(g.kind.every((k) => k < GROUND_KINDS.length), r.id);
    assert.ok(new Set(g.color).size > 12, `${r.id} is not of one colour`);
  }
});

test("the same recipe and seed give the same ground, another seed another", () => {
  const a = make(GROUND_RECIPES.oakFloor, 80, 7), b = make(GROUND_RECIPES.oakFloor, 80, 7), c = make(GROUND_RECIPES.oakFloor, 80, 8);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.color, c.color);
});

/** How far a ground's height steps over its two seams, for its steps elsewhere. */
function seams({ n, height }: GroundScan): number {
  let over = 0, all = 0;
  for (let i = 0; i < n; i++) over += Math.abs(height[i * n + n - 1] - height[i * n]) + Math.abs(height[(n - 1) * n + i] - height[i]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n - 1; x++) all += Math.abs(height[y * n + x] - height[y * n + x + 1]) + Math.abs(height[x * n + y] - height[(x + 1) * n + y]);
  return over / (2 * n) / (all / (2 * n * (n - 1)));
}
test("a ground meets itself at its edges", () => {
  for (const id of ["beechFloor", "riverBed", "cobbles", "duneSand", "crackedMud", "firstSnow"] as const) { const s = seams(make(GROUND_RECIPES[id], 128)); assert.ok(s < 1.6, `${id}: its seams step ${s.toFixed(2)} times as far as the rest`); }
});

test("asked for more, what lies there stays where it lies", () => {
  const some = (many: number): GroundRecipe => ({ ...PLAIN, falls: [{ fall: "bits", of: "nuts", many, long: [0.04, 0.06], high: 0.8, as: "fruit" }] });
  const few = make(some(20), 160), more = make(some(40), 160), fruit = GROUND_KINDS.indexOf("fruit");
  let had = 0, kept = 0, now = 0;
  for (let i = 0; i < few.kind.length; i++) { const f = few.kind[i] === fruit, m = more.kind[i] === fruit; if (f) had++; if (f && m) kept++; if (m) now++; }
  assert.ok(had > 200 && kept / had > 0.97, `${kept} of ${had} points still lie there`);
  assert.ok(now > had * 1.5, `${now} points of them, ${had} before`);
});

test("a small ground is the likeness of the large one", () => {
  // (Of large stones: a small one is a point or two.)
  const r: GroundRecipe = { ...PLAIN, falls: [{ fall: "stones", cover: 0.3, size: [0.12, 0.2], round: 0.8, middle: [0.6, 0.9], least: [0.4, 0.6], tones: ["#998877"] }] }, small = make(r, 64), large = make(r, 192), stone = GROUND_KINDS.indexOf("stone");
  let same = 0;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if ((small.kind[y * 64 + x] === stone) === (large.kind[(y * 3 + 1) * 192 + x * 3 + 1] === stone)) same++;
  assert.ok(same / 4096 > 0.85, `${same} of 4096 points agree`);
});

test("rain darkens a ground, water lies level, snow is white", () => {
  const mean = (g: GroundScan) => g.color.reduce((s, v) => s + v, 0) / g.color.length, dry = make(PLAIN), wet = make({ ...PLAIN, wet: 1 }), snow = make({ ...PLAIN, snow: 1 }), pool = make({ ...PLAIN, water: 0.4 });
  assert.ok(mean(wet) < mean(dry) * 0.85, `${mean(wet)} wet, ${mean(dry)} dry`);
  assert.ok(mean(snow) > 190, `${mean(snow)} under snow`);
  const water = GROUND_KINDS.indexOf("water"), under = [...pool.kind.keys()].filter((i) => pool.kind[i] === water), levels = under.map((i) => pool.height[i]).sort((a, b) => a - b);
  assert.ok(under.length > pool.kind.length * 0.25, `${under.length} points under water`);
  // (But for its shore, where a point is part water, part ground.)
  assert.ok(levels[Math.floor(levels.length * 0.85)] - levels[Math.floor(levels.length * 0.1)] < 0.01, "it is level");
});

test("a photograph becomes a ground that tiles, its light evened out", () => {
  const w = 240, h = 180, data = new Uint8Array(w * h * 4);
  // (Light comes from the left, and there are blots on it.)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (1.4 - x / w) * (0.6 + 0.35 * Math.sin(x * 0.7 + Math.sin(y * 0.4)) * Math.cos(y * 0.55)); data.set([120 * k, 95 * k, 70 * k, 255].map((v) => Math.min(255, v)), (y * w + x) * 4); }
  const g = groundFromPhoto({ width: w, height: h, data }, { points: 128, size: 0.8, even: 1 });
  assert.equal(g.n, 128); assert.equal(g.size, 0.8);
  assert.ok(seams(g) < 2, `its seams step ${seams(g).toFixed(2)} times as far as the rest`);
  const half = (from: number) => { let s = 0; for (let y = 0; y < 128; y++) for (let x = from; x < from + 64; x++) s += g.color[(y * 128 + x) * 3]; return s; };
  assert.ok(Math.abs(half(0) / half(64) - 1) < 0.12, `left ${half(0)}, right ${half(64)}`);
  assert.throws(() => groundFromPhoto({ width: 20, height: 20, data: new Uint8Array(1600) }), /too small/);
});

// Each ready ground in eight digits: its mean colour, and how its height spreads.
const LIKENESS = "7a613425 6e543524 b87b2c2a a98f372c 8c77372b 4e441d2f 78523120 6755291b 7862352d 9a733d2a b2956e1d 5f692431 6069232b 503e1a29 815b402d 5c43262c 77614936 5d4a382f a38b6e39 5a483349 a58b5b30 75713f2d 7376352d 716b5b35 827b7039 8b5a412c 6d6f4f2d dbd6cb33 40393226 aa5b3434 938d862b 928a7f2f 99846b28 807a7428 5f62682e 4f403b2e a7815f2d d0b08033 917f5b22 39363720 af9f7929 6f61273e 64573648 a8a1932d c0bdbb29 dfe1e32a";
test("the maker makes the grounds it made when the lab's places had theirs baked", () => {
  assert.equal(MADE_BY, 1);
  const byte = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  const now = recipes.map((r) => {
    const g = make(r, 64), P = 64 * 64, mean = (of: (i: number) => number) => { let sum = 0; for (let i = 0; i < P; i++) sum += of(i); return sum / P; }, middle = mean((i) => g.height[i]);
    return [0, 1, 2].map((k) => byte(mean((i) => g.color[i * 3 + k]))).join("") + byte(255 * Math.sqrt(mean((i) => (g.height[i] - middle) ** 2)));
  });
  const was = LIKENESS.split(" "), bytes = (t: string) => (t.match(/../g) ?? []).map((v) => Number.parseInt(v, 16));
  const other = recipes.filter((_, i) => { const a = bytes(now[i]), b = bytes(was[i] ?? ""); return a.length !== b.length || a.some((v, k) => Math.abs(v - b[k]) > 2); });
  assert.deepEqual(other.map((r) => r.id), [], `these come out otherwise than before. If that is meant, raise MADE_BY in lab/places/grounds.ts, bake the places' grounds again (tools/cook-grounds.mjs), and write here: ${now.join(" ")}`);
});

test("grounds lie in a texture array as the ready ones do, each its own width", () => {
  const a = make(PLAIN, 64), b = { ...make(PLAIN, 64, 2), size: 2 }, { albedo, normal } = packLayer(a);
  for (const i of [0, 1000, 4095]) { assert.deepEqual([...albedo.subarray(i * 4, i * 4 + 3)], [...a.color.subarray(i * 3, i * 3 + 3)]); assert.ok(Math.abs(albedo[i * 4 + 3] / 255 - (0.25 + 0.75 * a.height[i])) < 0.01); assert.equal(normal[i * 4 + 2], a.roughness[i]); }
  const both = layGrounds([a, b]);
  assert.equal(both.albedo.image.depth, 2); assert.equal(both.albedo.image.width, 64);
  // One packed before, and kept, lies as the made one does.
  const kept = layGrounds([packLayer(a), b]);
  assert.deepEqual(kept.albedo.image.data, both.albedo.image.data); assert.deepEqual(kept.normal.image.data, both.normal.image.data);
  both.dispose(); kept.dispose();
  assert.throws(() => layGrounds([a, make(PLAIN, 32)]), /64 and 32 points a side/);
  assert.throws(() => layGrounds([]), /no grounds/);
});

test("the maps are PNG files, the height of sixteen bits", async () => {
  const g = make(PLAIN, 48), files = await groundMaps(g, "plain");
  assert.deepEqual(files.map((f) => f.name), ["plain_color.png", "plain_normal.png", "plain_height.png", "plain_roughness.png", "plain_occlusion.png"]);
  const at = (bytes: Uint8Array) => { const v = new DataView(bytes.buffer, bytes.byteOffset); let o = 8, data = Buffer.alloc(0); while (o < bytes.length) { const long = v.getUint32(o), kind = String.fromCharCode(...bytes.subarray(o + 4, o + 8)); if (kind === "IDAT") data = Buffer.concat([data, bytes.subarray(o + 8, o + 8 + long)]); o += 12 + long; } return { width: v.getUint32(16), bits: bytes[24], colour: bytes[25], points: inflateSync(data) }; };
  const color = at(files[0].bytes), height = at(files[2].bytes);
  assert.deepEqual([color.width, color.bits, color.colour], [48, 8, 2]); assert.deepEqual([height.width, height.bits, height.colour], [48, 16, 0]);
  assert.equal(height.points.length, 48 * (1 + 96));
});

const crc = (bytes: Uint8Array) => { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
test("a .zip of them holds each file whole", () => {
  const files = [{ name: "a.txt", bytes: new TextEncoder().encode("moss") }, { name: "å/b.bin", bytes: Uint8Array.from({ length: 300 }, (_, i) => i & 255) }], zip = zipOf(files), v = new DataView(zip.buffer), end = zip.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50); assert.equal(v.getUint16(end + 10, true), 2);
  for (let i = 0, o = v.getUint32(end + 16, true); i < 2; i++) {
    const long = v.getUint16(o + 28, true), at = v.getUint32(o + 42, true), name = new TextDecoder().decode(zip.subarray(o + 46, o + 46 + long)), start = at + 30 + v.getUint16(at + 26, true), bytes = zip.subarray(start, start + v.getUint32(o + 24, true));
    assert.equal(name, files[i].name); assert.equal(v.getUint32(at, true), 0x04034b50); assert.deepEqual([...bytes], [...files[i].bytes]); assert.equal(v.getUint32(o + 16, true), crc(files[i].bytes));
    o += 46 + long;
  }
});

test("a slab of it as .glb is as wide as it is, and its edges meet", async () => {
  const g = make(PLAIN, 64), glb = await groundGlb(g, { relief: 32 }), v = new DataView(glb.buffer, glb.byteOffset), long = v.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + long)));
  assert.equal(v.getUint32(0, true), 0x46546c67); assert.equal(v.getUint32(8, true), glb.length);
  const p = json.accessors[json.meshes[0].primitives[0].attributes.POSITION], view = json.bufferViews[p.bufferView], from = 28 + long + (view.byteOffset ?? 0), xyz = (i: number) => [0, 1, 2].map((c) => v.getFloat32(from + (i * 3 + c) * 4, true));
  assert.equal(p.count, 33 * 33); assert.deepEqual([p.min[0], p.max[0], p.min[2], p.max[2]], [-0.5, 0.5, -0.5, 0.5]);
  assert.ok(p.max[1] - p.min[1] > g.depth * 0.4 && p.max[1] - p.min[1] <= g.depth, `${p.max[1] - p.min[1]} m of ${g.depth}`);
  for (let i = 0; i <= 32; i++) { assert.equal(xyz(i * 33)[1], xyz(i * 33 + 32)[1]); assert.equal(xyz(i)[1], xyz(32 * 33 + i)[1]); }
  const flat = await groundGlb(g, { relief: 0 });
  assert.ok(flat.length < glb.length);
});

test("its textures take another ground of as many points in their place", () => {
  const a = make(PLAIN, 32), t = groundTextures(a), row = (y: number) => [...t.color.image.data!.subarray(y * 32 * 4, y * 32 * 4 + 3)];
  assert.deepEqual(row(0), [...a.color.subarray(31 * 32 * 3, 31 * 32 * 3 + 3)], "a texture's first row is its picture's last");
  const b = { ...make(PLAIN, 32, 5), size: 3 }, before = t.color.version;
  t.set(b);
  assert.equal(t.size.value, 3); assert.ok(t.color.version > before); assert.deepEqual(row(31), [...b.color.subarray(0, 3)]);
  assert.throws(() => t.set(make(PLAIN, 64)), /do not go into textures of 32/);
  t.dispose();
});

test("a maker makes them in their turn, and lets go of what is no longer wanted", async () => {
  // (No workers here: it makes them itself, a step at a time.)
  const bare: GroundRecipe = { ...PLAIN, falls: [{ fall: "stones", cover: 0.2, size: [0.02, 0.08], round: 0.8, middle: [0.6, 0.9], least: [0.4, 0.6], tones: ["#998877"] }] }, maker = createGroundMaker(), told: number[] = [];
  const first = await maker.make(bare, { points: 64, seed: 3, onProgress: (k) => told.push(k) });
  assert.deepEqual(first, make(bare, 64, 3));
  assert.ok(told.length > 2 && told.at(-1) === 1 && told.every((k, i) => !i || k >= told[i - 1]), `told ${told}`);
  const stop = new AbortController(), dropped = maker.make(bare, { points: 64, signal: stop.signal }), next = maker.make(bare, { points: 48 });
  stop.abort();
  await assert.rejects(dropped, { name: "AbortError" });
  assert.equal((await next).n, 48);
  const never = maker.make(bare, { points: 64 }), nor = maker.make(bare, { points: 64 });
  maker.dispose();
  const late = new Promise((_, no) => setTimeout(() => no(new Error("it is still waiting")), 3000).unref());
  await Promise.all([never, nor].map((p) => assert.rejects(Promise.race([p, late]), /disposed/)));
  await assert.rejects(maker.make(bare), /disposed/);
});

test("the page has every ready ground on a shelf once, a name for all that falls, and a slider's nought is none of it", async () => {
  const { EXTRAS, SHELVES, moreOf, nameOf } = await import("../lab/ground/words.ts"), on = SHELVES.flatMap(([, ids]) => ids);
  assert.deepEqual([...on].sort(), Object.keys(GROUND_RECIPES).sort());
  for (const f of [...recipes.flatMap((r) => r.falls), ...EXTRAS.flatMap(([, things]) => things.map(([, f]) => f))]) {
    assert.match(nameOf(f), /^[A-Z][a-z ]+$/, `${f.fall} is called ${nameOf(f)}`);
    assert.equal(moreOf(f, 0), null); assert.deepEqual(moreOf(f, 1), f);
  }
  for (const [name, f] of EXTRAS.flatMap(([, things]) => things)) assert.doesNotThrow(() => pictureUrls({ ...PLAIN, falls: [f] }), name);
});
