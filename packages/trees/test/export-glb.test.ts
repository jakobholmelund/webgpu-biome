// A tree as a `.glb`: that the file is sound (every number a reader takes from it is there and in its range), that each
// level keeps to its triangles and is still the tree, and that what cannot be exported says so.
import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { type Drawing, drawCell } from "../src/export/draw.ts";
import { readGlb } from "../src/export/glb.ts";
import { bleed, holdCover, shrink } from "../src/export/picture.ts";
import { simplify } from "../src/export/simplify.ts";
import { exportTreeGlb } from "../src/export/treeGlb.ts";
import { type Pixels } from "../src/mips.ts";
import { TWIG_DIM } from "../src/scans.ts";
import { ALL_SPECIES } from "../src/species.ts";

const named = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

/** A stand-in for the photographs: a leaf on every part of its sheet, a grain up the bark. */
const picture = (color: readonly number[], hole: boolean): Pixels => {
  const S = 32, data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) data.set([...color.map((c) => c + (x % 4) * 6), hole && x % 8 === 0 ? 0 : 255], (y * S + x) * 4);
  return { data, width: S, height: S };
};
const pictures = {
  bark: async () => ({ albedo: picture([110, 100, 90], false), normal: picture([124, 124, 128], false) }),
  leaves: async () => ({ albedo: picture([70, 120, 40], true), normal: picture([124, 124, 0], false) }),
};
/** (A picture's size and kind are all that is looked at here.) */
const encode = async (p: Pixels, kind: string) => ({ mimeType: kind === "cutout" ? ("image/png" as const) : ("image/jpeg" as const), bytes: Uint8Array.of(p.width >> 8, p.width & 255, p.height >> 8, p.height & 255, 7) });
const small = { pictures, encode, leafTexture: 256, barkTexture: 32 };

const birch = named("Silver birch");
// (Its first level has room for a card to a spray: with fewer triangles it is drawn as whole boughs, as the next one is.)
const tree = growCambiumTree(birch, { height: 9, crownRadius: 2.6, crownBase: 1.8, trunkRadius: 0.11 }, 5, undefined, { targetWoodNodes: 500 });
const out = await exportTreeGlb(tree, birch, { ...small, levels: [{ triangles: 14_000, cards: 3, thinnest: 0.004, coverage: 0.5 }, { triangles: 3_000, thinnest: 0.02, coverage: 0.2 }, { triangles: 700, thinnest: 0.03, wood: 0.3, coverage: 0.06 }, { triangles: 8, leaves: "billboard", coverage: 0.01 }] });

const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as Record<number, number>, WIDE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>;

/** What the Khronos validator looks at first: every reference, length, alignment and range. Returns each primitive's arrays. */
function check(bytes: Uint8Array) {
  const { json, bin } = readGlb(bytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(dv.getUint32(4, true), 2, "glTF 2");
  assert.equal(dv.getUint32(8, true), bytes.length, "its length is written in it");
  assert.equal(bytes.length % 4, 0);
  assert.equal(json.buffers[0].byteLength, bin.length);
  for (const v of json.bufferViews) {
    assert.ok(v.byteOffset + v.byteLength <= bin.length, "a view ends inside the file");
    assert.equal(v.byteOffset % 4, 0, "a view starts on four bytes");
  }
  const arrayOf = (n: number): { a: Float32Array | Uint16Array | Uint32Array | Uint8Array; wide: number; accessor: any } => {
    const c = json.accessors[n], v = json.bufferViews[c.bufferView], wide = WIDE[c.type], length = c.count * wide;
    assert.ok(length * SIZE[c.componentType] <= v.byteLength, "an accessor fits its view");
    const own = bin.slice(v.byteOffset, v.byteOffset + length * SIZE[c.componentType]).buffer;
    const Kind = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[c.componentType as 5121]!;
    return { a: new Kind(own), wide, accessor: c };
  };
  for (const m of json.materials) for (const t of [m.pbrMetallicRoughness.baseColorTexture, m.pbrMetallicRoughness.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture]) if (t) {
    assert.ok(json.textures[t.index], "a material's texture is there");
    assert.ok(json.images[json.textures[t.index].source] && json.samplers[json.textures[t.index].sampler]);
  }
  for (const n of json.scenes[0].nodes) assert.ok(json.nodes[n]);
  const meshes = json.meshes.map((mesh: any) =>
    mesh.primitives.map((p: any) => {
      const got = Object.fromEntries(Object.entries(p.attributes as Record<string, number>).map(([k, n]) => [k, arrayOf(n)])), index = arrayOf(p.indices).a;
      const count = got.POSITION.accessor.count;
      for (const [k, g] of Object.entries(got)) {
        assert.equal(g.accessor.count, count, `${k} has as many as there are vertices`);
        assert.ok(g.a.every(Number.isFinite), `${k} is numbers`);
      }
      const { min, max } = got.POSITION.accessor;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      got.POSITION.a.forEach((x: number, i: number) => ((lo[i % 3] = Math.min(lo[i % 3], x)), (hi[i % 3] = Math.max(hi[i % 3], x))));
      assert.deepEqual([min, max], [lo, hi], "the box is the points'");
      for (let i = 0; i < count; i++) assert.ok(Math.abs(Math.hypot(got.NORMAL.a[i * 3], got.NORMAL.a[i * 3 + 1], got.NORMAL.a[i * 3 + 2]) - 1) < 1e-3, "a normal is one long");
      assert.equal(index.length % 3, 0);
      assert.ok(index.every((i: number) => i < count && i !== (p.indices.componentType === 5123 ? 65535 : -1)), "an index is a vertex");
      for (const k of ["TEXCOORD_1", "TEXCOORD_2", "COLOR_0"]) assert.equal(got[k].accessor.normalized, true, `${k} is a share`);
      assert.ok(json.materials[p.material]);
      return { ...got, index, name: json.materials[p.material].name as string, alphaMode: json.materials[p.material].alphaMode };
    }),
  );
  return { json, meshes };
}

test("each level is a sound file of its own, within its triangles, and still the tree", () => {
  const most = [14_000, 3_000, 700, 8];
  out.levels.forEach((level, i) => {
    const { json, meshes } = check(out.file(i));
    // (Light through its leaves is said in words a reader may leave out; nothing is asked of it that it may not know.)
    assert.deepEqual(json.extensionsUsed, ["KHR_materials_diffuse_transmission"]);
    assert.equal(json.extensionsRequired, undefined);
    for (const m of json.materials) assert.equal(!!m.extensions, !/Bark/.test(m.name), `${m.name}: a leaf lets light through, bark none`);
    assert.equal(json.nodes.length, 1);
    assert.equal(json.asset.extras.species, "Silver birch");
    const triangles = meshes[0].reduce((s: number, p: any) => s + p.index.length / 3, 0);
    assert.equal(triangles, level.triangles);
    assert.ok(triangles <= most[i] * 1.05 && triangles > most[i] * (i < 3 ? 0.4 : 0.9), `${level.name}: ${triangles}`);
    const top = Math.max(...meshes[0].map((p: any) => p.POSITION.accessor.max[1])), foot = Math.min(...meshes[0].map((p: any) => p.POSITION.accessor.min[1]));
    assert.ok(top > 8 && top < 10.2, `${level.name} is ${top.toFixed(1)} m high`);
    assert.ok(foot > -0.6 && foot < 0.3, `${level.name} stands at ${foot.toFixed(2)} m`);
  });
});

test("the two sides of a leaf lie a hair apart, so that neither shades the other", () => {
  for (const i of out.levels.keys()) {
    const cards = check(out.file(i)).meshes[0].filter((p: any) => /Leaves|Boughs|Billboard/.test(p.name));
    assert.ok(cards.length);
    // (A card is eight corners: its one side, then its other.)
    for (const { POSITION: { a } } of cards) for (let v = 0; v + 8 <= a.length / 3; v += 8) for (let c = 0; c < 4; c++) {
      const far = Math.hypot(...[0, 1, 2].map((k) => a[(v + c) * 3 + k] - a[(v + 4 + c) * 3 + k]));
      assert.ok(far > 0.0015 && far < 0.0025, `level ${i}: ${far}`);
    }
  }
});

test("a bush's sprigs, with leaves all round them, are not drawn as shelves; a tree's flat sprays lie as they grew", async () => {
  /** How much of its cards' area lies level, to 25 degrees. */
  const level = async (name: string, size: { height: number; crownRadius: number; crownBase: number; trunkRadius: number }) => {
    const s = named(name), grown = growCambiumTree(s, size, 1, undefined, { targetWoodNodes: 200 });
    const file = (await exportTreeGlb(grown, s, { ...small, levels: [{ triangles: 20_000, cards: 1 }] })).file(0);
    let flat = 0, all = 0;
    for (const { POSITION: { a: P }, index } of check(file).meshes[0].filter((p: any) => p.name === "Leaves")) for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
      const u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), v = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], area = Math.hypot(...n);
      all += area;
      if (Math.abs(n[1]) > 0.906 * area) flat += area;
    }
    return flat / all;
  };
  const elder = await level("Elder", { height: 3, crownRadius: 1.8, crownBase: 0.2, trunkRadius: 0.05 }), beech = await level("Beech", { height: 5, crownRadius: 2.6, crownBase: 0.6, trunkRadius: 0.1 });
  assert.ok(elder < 0.35, `an elder's ${elder.toFixed(2)}`);
  assert.ok(beech > 0.35, `a beech's ${beech.toFixed(2)}`);
});

test("all levels in one file hang on the first", () => {
  const { json } = check(out.together());
  assert.deepEqual(json.scenes[0].nodes, [0]);
  assert.deepEqual(json.nodes[0].extensions.MSFT_lod.ids, [1, 2, 3]);
  assert.deepEqual(json.nodes[0].extras.MSFT_screencoverage, [0.5, 0.2, 0.06, 0.01]);
  assert.deepEqual(json.extensionsUsed, ["MSFT_lod", "KHR_materials_diffuse_transmission"]);
  assert.equal(json.extensionsRequired, undefined);
});

test("wood faces outward, its two barks meet in a cut-out skin, and only leaves flutter", () => {
  const { meshes } = check(out.file(0)), wood = meshes[0].filter((p: any) => p.name.startsWith("Bark"));
  assert.deepEqual(wood.map((p: any) => p.name).sort(), ["Bark", "BarkMeet", "BarkUpper"]);
  for (const p of meshes[0]) {
    const P = p.POSITION.a, N = p.NORMAL.a;
    let out = 0, area = 0;
    for (let t = 0; t < p.index.length; t += 3) {
      const [a, b, c] = [p.index[t] * 3, p.index[t + 1] * 3, p.index[t + 2] * 3];
      const u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), v = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], size = Math.hypot(...n);
      area += size;
      if (n[0] * N[a] + n[1] * N[a + 1] + n[2] * N[a + 2] > 0) out += size;
    }
    if (p.name !== "Leaves") assert.ok(out / area > 0.97, `${p.name}: ${(100 * out / area).toFixed(1)} % goes round the right way`);
    assert.equal(p.alphaMode, p.name === "Leaves" || p.name === "BarkMeet" ? "MASK" : undefined);
    const flutter = p.TEXCOORD_2.a.filter((_: number, i: number) => i % 2 === 1);
    if (p.name === "Leaves") assert.ok(flutter.some((x: number) => x === 0) && flutter.some((x: number) => x > 60000), "a leaf hangs still at its stalk and flutters at its tip");
    else assert.ok(flutter.every((x: number) => x === 0), "wood does not flutter");
    // The whole tree's sway is its height (wood's, its middle's: a ring of it moves as one).
    for (let i = 0; i < P.length / 3; i += 97) assert.ok(Math.abs(p.TEXCOORD_1.a[i * 2] / 65535 - Math.min(1, Math.max(0, P[i * 3 + 1] / tree.size.height))) < 0.03);
  }
});

test("a thin branch has its own tree's bark, a little darker, or its species' own colour: no near black for all", async () => {
  // (By the colours over the bark's picture, which say how much of it a point has: 1, all.)
  const darkest = (file: Uint8Array, bark: RegExp) => {
    const { json, meshes } = check(file), wood = meshes[0].filter((p: any) => bark.test(p.name)), least = [1, 1, 1];
    assert.ok(wood.length, json.materials.map((m: any) => m.name).join());
    for (const { COLOR_0: { a, wide } } of wood) for (let i = 0; i < a.length; i += wide) for (let k = 0; k < 3; k++) least[k] = Math.min(least[k], a[i + k] / (a instanceof Uint8Array ? 255 : a instanceof Uint16Array ? 65535 : 1));
    return least;
  };
  const oak = named("Oak"), grown = growCambiumTree(oak, { height: 7, crownRadius: 3, crownBase: 1.4, trunkRadius: 0.12 }, 5, undefined, { targetWoodNodes: 400 });
  // (With triangles enough for its thinnest wood: a smaller file leaves that out first.)
  const own = darkest((await exportTreeGlb(grown, oak, { ...small, levels: [{ triangles: 14_000, cards: 3, thinnest: 0.004 }] })).file(0), /Bark/);
  own.forEach((c) => assert.ok(Math.abs(c - TWIG_DIM) < 0.03, `an oak's ${own.map((x) => x.toFixed(2))}`));
  // (A birch's thin branches are dark purple brown under its white.)
  const dark = darkest(out.file(0), /Bark/);
  assert.ok(dark[1] < 0.5 && dark[1] < dark[0], `a birch's ${dark.map((x) => x.toFixed(2))}`);
});

test("leaves as triangles, for a film", async () => {
  const film = await exportTreeGlb(tree, birch, { ...small, levels: [{ triangles: 60_000, leaves: "mesh", thinnest: 0 }] });
  const { meshes } = check(film.file());
  assert.equal(film.levels[0].name, birch.name);
  assert.ok(film.levels[0].triangles > 20_000 && film.levels[0].triangles < 63_000, String(film.levels[0].triangles));
  assert.ok(meshes[0].some((p: any) => p.name === "Leaf"));
});

test("a palm, and a tree without its sprays, say why they cannot be exported", async () => {
  await assert.rejects(exportTreeGlb({ ...tree, palm: {} } as never, birch, small), /palm/);
  await assert.rejects(exportTreeGlb({ ...tree, cambium: undefined }, birch, small), /not grown by Cambium/);
});

test("fewer triangles keep a tube a tube", () => {
  // A tube 4 m long and 20 cm thick of 24 sides and 40 rings, a little bent.
  const position: number[] = [], index: number[] = [], S = 24, R = 40;
  for (let r = 0; r <= R; r++) for (let s = 0; s < S; s++) position.push(0.1 * Math.cos((s / S) * 2 * Math.PI) + 0.1 * Math.sin((r / R) * 3), (4 * r) / R, 0.1 * Math.sin((s / S) * 2 * Math.PI));
  for (let r = 0; r < R; r++) for (let s = 0; s < S; s++) {
    const a = r * S + s, b = r * S + ((s + 1) % S);
    index.push(a, a + S, b, b, a + S, b + S);
  }
  const P = Float32Array.from(position), few = simplify(P, Uint32Array.from(index), 120);
  assert.ok(few.length / 3 <= 120 && few.length / 3 > 100);
  const used = [...new Set(few)], ys = used.map((i) => P[i * 3 + 1]);
  assert.equal(Math.min(...ys), 0);
  assert.equal(Math.max(...ys), 4);
  // Held to a hundredth of its width, it stops before it is as few as asked.
  const held = simplify(P, Uint32Array.from(index), 10, new Float32Array(P.length / 3).fill(0.001));
  assert.ok(held.length / 3 > 60, String(held.length / 3));
});

test("thin leaves stay on at a distance, and from near by nothing is changed", () => {
  // Needles two dots wide and twelve long, close together in some places and far apart in others.
  const S = 256, cut = 0.5, p: Pixels = { data: new Uint8Array(S * S * 4), width: S, height: S };
  let dice = 1;
  const roll = () => ((dice = Math.imul(dice ^ (dice >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32;
  for (let n = 0; n < 700; n++) {
    const x = Math.floor(roll() * (S - 2)), y = Math.floor(roll() * (S - 12));
    if (roll() > 0.15 + 0.85 * Math.sin(x / 21) ** 2 * Math.sin(y / 17) ** 2) continue;
    for (let j = 0; j < 12; j++) for (let i = 0; i < 2; i++) p.data.set([90, 140, 40, 255], ((y + j) * S + x + i) * 4);
  }
  const held = holdCover(p, cut);
  const stands = (q: Pixels) => { let n = 0; for (let i = 3; i < q.data.length; i += 4) if (q.data[i] >= cut * 255) n++; return n / (q.width * q.height); };
  const share = stands(p);
  assert.ok(share > 0.05 && share < 0.2, String(share));
  for (let i = 0; i < S * S; i++) {
    assert.equal(held.data[i * 4 + 3] >= cut * 255, p.data[i * 4 + 3] >= cut * 255, "the same dots are cut away");
    for (let k = 0; k < 3; k++) assert.equal(held.data[i * 4 + k], p.data[i * 4 + k]);
  }
  assert.ok(stands(shrink(p, 32, 32)) < share / 3, `as it was, hardly any is left at an eighth: ${stands(shrink(p, 32, 32))} of ${share}`);
  let mean = 0;
  for (const size of [128, 64, 32, 16, 8]) mean += Math.log2(Math.max(stands(shrink(held, size, size)), 1 / size / size) / share) / 5;
  assert.ok(Math.abs(mean) < 0.5, `held, there is as much over the smaller sizes as there was: ${(2 ** mean).toFixed(2)} times`);
  // Nothing in it, or nothing cut out of it: as it is.
  const empty: Pixels = { data: new Uint8Array(16 * 16 * 4), width: 16, height: 16 }, full: Pixels = { data: new Uint8Array(16 * 16 * 4).fill(255), width: 16, height: 16 };
  assert.deepEqual(holdCover(empty, cut).data, empty.data);
  assert.deepEqual(holdCover(full, cut).data, full.data);
});

test("a drawing shows what is nearest, cuts out its holes, and its edges run on in colour", () => {
  const view = { right: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1] } as const, S = 16;
  const square = (z: number, rgb: readonly number[], open?: Drawing["open"]): Drawing => ({
    position: Float32Array.of(0, 0, z, 1, 0, z, 1, 1, z, 0, 1, z), index: [0, 1, 2, 0, 2, 3], ...(open ? { open } : {}),
    shade: (_t, _b, _c, color, normal) => (color.set(rgb), normal.set([0, 0, 1])),
  });
  const color: Pixels = { data: new Uint8Array(S * S * 4), width: S, height: S }, normal: Pixels = { data: new Uint8Array(S * S * 4), width: S, height: S };
  // (The nearer is there in its first triangle only: below the diagonal.)
  const share = drawCell(view as never, [0, 0, 1, 1], [square(0, [1, 0, 0]), square(1, [0, 1, 0], (t) => t === 0)], color, normal, 0, 0, 8, 8);
  assert.ok(Math.abs(share - 1) < 0.02);
  const at = (x: number, y: number) => [...color.data.subarray((y * S + x) * 4, (y * S + x) * 4 + 4)];
  assert.deepEqual(at(6, 6), [0, 255, 0, 255], "below the diagonal, the nearer");
  assert.deepEqual(at(1, 1), [255, 0, 0, 255], "above it, the one behind");
  assert.equal(at(12, 12)[3], 0);
  bleed(color);
  assert.ok(at(8, 6)[1] > 100 && at(8, 6)[3] === 0, "past its edge its colour runs on, and there is nothing there");
});
