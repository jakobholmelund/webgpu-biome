// What a set of trees holds on the page once the graphics card has its numbers: its meshes' attributes and indices
// let go of after a renderer drawing them made their buffers (each kept as an empty array of its kind, its count
// kept), its textures' texels after their upload, and its materials' nodes once disposed. The near wood a host asks
// of the page (`extractNearWoodTrianglesCpu`) is built again from the variants grown, as it was.
//
//   node --test test/memory.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { freedOnceUploaded } from "../src/engine.ts";
import { ALL_SPECIES, createTrees, extractNearWoodTrianglesCpu } from "../src/index.ts";

function made(look: "real" | "stylized" = "stylized") {
  const pick = ["broadleaf", "conifer", "palm"].map((a) => ALL_SPECIES.find((s) => s.architecture === a)!);
  return createTrees({
    trees: pick.flatMap((_, species) => [0, 1].map((k) => ({ x: species * 20 + k * 8, y: 0, z: 0, species, height: pick[species].height * (0.7 + 0.2 * k) }))),
    species: pick,
    look,
    scans: false,
  });
}

/** The meshes of a set, each once. */
function meshesOf(trees: ReturnType<typeof createTrees>): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  trees.object.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

const attributesOf = (g: THREE.BufferGeometry) => [...Object.values(g.attributes), ...(g.index ? [g.index] : [])] as THREE.BufferAttribute[];

test("a mesh's numbers are let go of once the renderer holds their buffers, and only those", () => {
  const trees = made();
  const meshes = meshesOf(trees).filter((m) => m.name.startsWith("trees-"));
  assert.ok(meshes.length > 4, "meshes made");
  const mesh = meshes.find((m) => attributesOf(m.geometry).length > 3)!;
  const all = attributesOf(mesh.geometry);
  const before = all.map((a) => ({ count: a.count, kind: a.array.constructor, length: a.array.length }));
  assert.ok(before.every((b) => b.length > 0), "numbers held until drawn");
  // (A renderer whose backend holds buffers of all but the first attribute: as three makes only those a shader reads.)
  const held = new Set<object>(all.slice(1));
  const renderer = { backend: { has: (o: object) => held.has(o) } } as unknown as THREE.WebGLRenderer;
  const draw = () => mesh.onAfterRender(renderer, new THREE.Scene(), new THREE.Camera(), mesh.geometry, mesh.material as THREE.Material, null as unknown as THREE.Group);
  draw();
  all.forEach((a, i) => {
    assert.equal(a.count, before[i].count, "its count stays");
    assert.equal(a.array.constructor, before[i].kind, "its kind stays (the vertex and index formats)");
    assert.equal(a.array.length, i === 0 ? before[i].length : 0, i === 0 ? "one with no buffer yet keeps its numbers" : "one with a buffer is let go of");
  });
  // (Once a shader reads it too, it goes the same way.)
  held.add(all[0]);
  draw();
  assert.equal(all[0].array.length, 0);
  // (And with nothing left to let go of, the mesh is drawn as it was.)
  const after = mesh.onAfterRender;
  draw();
  assert.equal(mesh.onAfterRender, after);
  trees.dispose();
});

test("a renderer with no such backend (WebGLRenderer) lets go of nothing", () => {
  const trees = made();
  const mesh = meshesOf(trees).find((m) => m.name.startsWith("trees-"))!;
  mesh.onAfterRender({} as THREE.WebGLRenderer, new THREE.Scene(), new THREE.Camera(), mesh.geometry, mesh.material as THREE.Material, null as unknown as THREE.Group);
  assert.ok(attributesOf(mesh.geometry).every((a) => a.array.length > 0));
  trees.dispose();
});

test("a texture's texels are let go of after its upload, its sizes kept; a cache's arrays are not touched", () => {
  // (As an atlas's texture is made (`atlasTexture`): its first level the image, its mips a cache's, shared.)
  const levels = [64, 32, 16].map((n) => ({ data: new Uint8Array(n * n * 4).fill(7), width: n, height: n }));
  const tex = new THREE.DataTexture(levels[0].data, 64, 64);
  tex.mipmaps = levels as unknown as typeof tex.mipmaps;
  freedOnceUploaded(tex);
  assert.equal(typeof tex.onUpdate, "function");
  tex.onUpdate!(tex);
  const img = tex.image as { width: number; height: number; depth: number; data: unknown };
  assert.deepEqual([img.width, img.height, img.depth, img.data], [64, 64, 1, null], "its sizes kept, its texels let go of");
  assert.deepEqual(
    tex.mipmaps.map((m) => [(m as { width: number }).width, (m as { data: unknown }).data]),
    [
      [64, null],
      [32, null],
      [16, null],
    ],
  );
  assert.equal(tex.onUpdate, null, "once");
  assert.ok(levels.every((l) => l.data.length === l.width * l.width * 4 && l.data[0] === 7), "the cache's mips untouched");
  // (One disposed before it was ever uploaded lets go too.)
  const never = freedOnceUploaded(new THREE.DataArrayTexture(new Uint8Array(4 * 4 * 4 * 2), 4, 4, 2));
  never.dispose();
  assert.equal((never.image as { data: unknown }).data, null);
  assert.equal((never.image as { depth: number }).depth, 2);
});

test("a disposed set's materials reach none of its nodes", () => {
  const trees = made();
  const materials = meshesOf(trees).map((m) => m.material as THREE.Material);
  assert.ok(materials.some((m) => Object.values(m).some((v) => (v as { isNode?: boolean } | null)?.isNode)), "nodes before");
  trees.dispose();
  for (const m of materials) assert.ok(!Object.values(m).some((v) => (v as { isNode?: boolean } | null)?.isNode), `${m.name}: none after`);
});

test("the near wood a host asks for is built again, as it was built", () => {
  const trees = made();
  // (The same tree asked twice, and the trees of every variant: each as many triangles, the same numbers again.)
  const first = trees.plan.placements.map((_, i) => extractNearWoodTrianglesCpu(trees, i));
  const again = trees.plan.placements.map((_, i) => extractNearWoodTrianglesCpu(trees, trees.plan.placements.length - 1 - i)).reverse();
  first.forEach((m, i) => {
    assert.ok(m.stemIndices.length > 0, `tree ${i}: triangles`);
    assert.deepEqual(m.positions, again[i].positions, `tree ${i}: the same again`);
    assert.deepEqual(m.footWeights, again[i].footWeights);
  });
  trees.dispose();
});
