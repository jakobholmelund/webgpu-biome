// Plants and rocks as `.glb` files (src/take): that what is written is what a reader of glTF 2.0 is told to expect.

import assert from "node:assert/strict";
import { test } from "node:test";
import { HERB_FLORA_SPECIES } from "webgpu-flora";
import { SCANNED, type ScannedAsset } from "webgpu-rocks/scanned";
import { inflate, readScannedMesh } from "../../rocks/src/scanned/mesh.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { plantGlb, rockGlb } from "../src/take/index.ts";

type Json = Record<string, any>;
const SIZES: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }, PARTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
/** Reads the file as a loader does, and holds it to the letter of the standard. */
function read(bytes: Uint8Array): Json {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = v.getUint32(12, true);
  assert.equal(v.getUint32(0, true), 0x46546c67); assert.equal(v.getUint32(4, true), 2); assert.equal(v.getUint32(8, true), bytes.length); assert.equal(v.getUint32(16, true), 0x4e4f534a);
  const json: Json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + n))), bin = bytes.subarray(28 + n);
  assert.equal(json.buffers[0].byteLength, bin.length);
  for (const w of json.bufferViews) { assert.equal(w.byteOffset % 4, 0); assert.ok(w.byteOffset + w.byteLength <= bin.length); }
  for (const a of json.accessors) {
    const w = json.bufferViews[a.bufferView];
    assert.equal(a.count * PARTS[a.type] * SIZES[a.componentType], w.byteLength, "an accessor fills its view");
  }
  for (const m of json.meshes) for (const p of m.primitives) {
    const count = json.accessors[p.attributes.POSITION].count;
    for (const k of Object.values(p.attributes) as number[]) assert.equal(json.accessors[k].count, count);
    assert.ok(json.materials[p.material]);
    assert.equal(json.accessors[p.indices].count % 3, 0);
  }
  for (const i of json.images) {
    const w = json.bufferViews[i.bufferView], start = bin.subarray(w.byteOffset, w.byteOffset + 4);
    assert.deepEqual([...start], i.mimeType === "image/png" ? [0x89, 0x50, 0x4e, 0x47] : [0xff, 0xd8, 0xff, 0xe0]);
  }
  for (const t of json.textures) assert.ok(json.images[t.source] && json.samplers[t.sampler]);
  assert.equal(json.extensionsRequired, undefined, "nothing is asked of a reader that it may not know");
  return json;
}

const leaf = async () => ({ colour: new Uint8Array(512 * 512 * 4).fill(200), bumps: new Uint8Array(256 * 256 * 4).fill(128) });
const stone = async (_: string, size: number) => new Uint8Array(size * size * 4).fill(140);

test("a plant's files: one material cut out at its leaves' edges, the numbers for a wind, light through its leaves", async () => {
  const species = HERB_FLORA_SPECIES.find((s) => s.id === "marshMarigold")!, taken = await plantGlb(species, { read: leaf, seed: 3 });
  assert.equal(taken.levels.length, 3);
  taken.levels.forEach((l, i) => {
    const json = read(taken.file(i)), [p] = json.meshes[0].primitives;
    assert.equal(json.nodes.length, 1);
    assert.equal(json.nodes[0].name, `marshMarigold_LOD${i}`);
    assert.deepEqual(Object.keys(p.attributes).sort(), ["COLOR_0", "NORMAL", "POSITION", "TEXCOORD_0", "TEXCOORD_1", "TEXCOORD_2"]);
    assert.equal(json.accessors[p.indices].count / 3, l.triangles);
    assert.equal(json.materials.length, 1);
    assert.equal(json.materials[0].alphaMode, "MASK");
    assert.equal(json.materials[0].pbrMetallicRoughness.metallicFactor, 0);
    assert.ok(json.materials[0].extensions.KHR_materials_diffuse_transmission.diffuseTransmissionFactor > 0);
    assert.equal(json.images.length, 3);
    assert.equal(json.asset.extras.species, "marshMarigold");
  });
  const all = read(taken.together());
  assert.deepEqual(all.nodes[0].extensions.MSFT_lod.ids, [1, 2]);
  assert.equal(all.meshes.length, 3);
  assert.throws(() => taken.file(3), /no level 3/);
});

test("a rock's files: opaque, with tangents of its own, and who scanned it", async () => {
  const asset = SCANNED.stoneRound as ScannedAsset, mesh = readScannedMesh(await inflate(readFileSync(fileURLToPath(asset.mesh))), asset);
  const taken = await rockGlb(asset, { name: "pebble", texture: 128, source: { mesh, read: stone } });
  assert.equal(taken.levels.length, 4);
  taken.levels.forEach((l, i) => {
    const json = read(taken.file(i)), [p] = json.meshes[0].primitives;
    assert.equal(json.nodes[0].name, `pebble_LOD${i}`);
    assert.deepEqual(Object.keys(p.attributes).sort(), ["NORMAL", "POSITION", "TANGENT", "TEXCOORD_0"]);
    assert.equal(json.accessors[p.indices].count / 3, l.triangles);
    assert.equal(json.materials[0].alphaMode, undefined);
    assert.equal(json.materials[0].extensions, undefined);
    assert.equal(json.asset.extras.credit, asset.credit);
  });
});
