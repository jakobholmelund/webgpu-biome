// A grass moved to another hole (`Grass.moved`) and the sources that move with it (`heightGrid`'s `set`,
// `speciesMap`'s `moveTo`, `fieldMap`'s `set`). No GPU: the shaders are built to WGSL against a stubbed backend.
// What moves is a source's numbers and textures, never its shaders' code: a grass made on one hole has the very
// shaders of one made on another, so a renderer that has compiled them once compiles nothing for the next hole.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { positionWorld, vec2, vec4 } from "three/tsl";
import { type FieldMap, type GrassMap, type HeightGrid, NO_GRASS, STARTER_SPECIES, createGrass, fieldMap, heightGrid, mixedMap, speciesMap } from "../src/index.ts";

Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
(globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
const renderer = new THREE.WebGPURenderer() as THREE.WebGPURenderer & Record<string, unknown>;
renderer._initialized = true;
renderer.hasFeature = () => false;
renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
{
  const backend = renderer.backend as unknown as Record<string, unknown>;
  backend.renderer = renderer;
  backend.isWebGPUBackend = true;
  backend.hasFeature = () => false;
  backend.isStandardDerivatives = () => true;
  backend.getMaxAnisotropy = () => 1;
}

const rows = STARTER_SPECIES.length;
/** Two holes: their ground and their maps, of other sizes and in other places. */
const grid = (n: number, x0: number, z0: number, lift: number): HeightGrid => ({ heights: new Float32Array(n * n).map((_, i) => lift + Math.sin(i * 0.37)), nx: n, nz: n, x0, z0, cell: 0.5 });
const plot = (n: number, x0: number, z0: number, shift: number): GrassMap => ({ ids: new Uint8Array(n * n).map((_, i) => ((i + shift) % 7 === 0 ? NO_GRASS : (i + shift) % rows)), nx: n, nz: n, x0, z0, cell: 0.25 });
const HOLE_A = { height: grid(13, -3, -3, 0), map: plot(24, -3, -3, 0) };
const HOLE_B = { height: grid(9, 4, -11, 2.5), map: plot(20, 4, -11, 3) };

const fields = (seed: number): FieldMap => {
  const tex = (k: number) => {
    const t = new THREE.DataTexture(new Uint8Array(16 * 16 * 4).map((_, i) => (i * (seed + k + 3)) & 255), 16, 16);
    t.needsUpdate = true;
    return t;
  };
  return { fields: [tex(0), tex(1)], species: [0, 1, 2, NO_GRASS, 1], x0: seed * 10, z0: -seed * 7, width: 40 + seed, depth: 30 + seed, edgePerLead: 4 + seed };
};

/**
 * A shader with three's helper functions (`fn tsl_...`, of one line or several) sorted: three may put the same
 * helpers in another order from one build to the next, for reasons of its own that have nothing to do with the hole.
 */
const helpersSorted = (code: string) => {
  const lines = code.split("\n");
  const rest: string[] = [];
  const helpers: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("fn tsl_")) {
      rest.push(lines[i]);
      continue;
    }
    // (To the line that closes it: its own, for a helper of one line.)
    let j = i;
    while (!/^\}\s*$/.test(lines[j]) && !/\}\s*$/.test(lines[i])) j++;
    helpers.push(lines.slice(i, j + 1).join("\n"));
    i = j;
  }
  return [...rest.filter((l) => l.trim() !== ""), ...helpers.sort()].join("\n");
};

/** Every shader of a grass, as WGSL: each layer's leaves (vertex and fragment), and a host's ground that asks `groundShade`. */
function shadersOf(grass: ReturnType<typeof createGrass>): string[] {
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const ground = new THREE.MeshBasicNodeMaterial();
  ground.colorNode = vec4(grass.groundShade(vec2(positionWorld.x, positionWorld.z)), 1);
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), ground);
  groundMesh.name = "ground";
  scene.add(groundMesh);
  const out: string[] = [];
  const cam = new THREE.PerspectiveCamera();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || (!mesh.name.startsWith("grass-") && mesh.name !== "ground")) return;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    out.push(`// ${mesh.name}\n${b.vertexShader}\n${b.fragmentShader}`);
  });
  return out;
}

test("a grass made on one hole has the very shaders of one made on another: the holes' numbers are uniforms", () => {
  const onA = createGrass({ height: heightGrid(HOLE_A.height), map: speciesMap(HOLE_A.map, rows), species: STARTER_SPECIES });
  const onB = createGrass({ height: heightGrid(HOLE_B.height), map: speciesMap(HOLE_B.map, rows), species: STARTER_SPECIES });
  const a = shadersOf(onA);
  const b = shadersOf(onB);
  assert.ok(a.length >= 7, `the leaves' layers and the ground: ${a.length} shaders`);
  assert.equal(b.length, a.length);
  a.forEach((code, i) => assert.equal(b[i], code, `shader ${code.split("\n")[0]} is the same on both holes`));
  // (And a host's own fields: two holes' textures and places, one shader.)
  const viaFieldsA = createGrass({ height: heightGrid(HOLE_A.height), map: mixedMap(fieldMap(fields(1)), [{ species: 1, members: [{ species: 2, share: 0.2, patchSize: 1 }] }]), species: STARTER_SPECIES });
  const viaFieldsB = createGrass({ height: heightGrid(HOLE_B.height), map: mixedMap(fieldMap(fields(2)), [{ species: 1, members: [{ species: 2, share: 0.2, patchSize: 1 }] }]), species: STARTER_SPECIES });
  const fa = shadersOf(viaFieldsA);
  const fb = shadersOf(viaFieldsB);
  fa.forEach((code, i) => assert.equal(helpersSorted(fb[i]), helpersSorted(code), `fieldMap shader ${code.split("\n")[0]} is the same on both holes`));
  for (const g of [onA, onB, viaFieldsA, viaFieldsB]) g.dispose();
});

test("moved: the sources say where the new hole is, and the grass's shaders are what they were", () => {
  const height = heightGrid(HOLE_A.height);
  const map = speciesMap(HOLE_A.map, rows);
  const grass = createGrass({ height, map, species: STARTER_SPECIES });
  const before = shadersOf(grass);
  height.set(HOLE_B.height);
  map.moveTo(HOLE_B.map);
  assert.deepEqual(map.bounds, { x0: 4, z0: -11, x1: 4 + 20 * 0.25, z1: -11 + 20 * 0.25 });
  // (The CPU's heights are the new hole's, as the shaders' are.)
  assert.equal(height.heightAt!(4, -11), HOLE_B.height.heights[0]);
  grass.setTrail([{ x: 0, z: 0, radius: 0.04, at: 1 }]);
  grass.moved({ species: STARTER_SPECIES.map((s) => ({ ...s, color: "#557733" })) });
  assert.deepEqual(shadersOf(grass), before);
  grass.dispose();
});

test("a mixed map says where its source now is", () => {
  const source = fieldMap(fields(1));
  const mixed = mixedMap(source, [{ species: 1, members: [{ species: 2, share: 0.2, patchSize: 1 }] }]);
  assert.deepEqual(mixed.bounds, { x0: 10, z0: -7, x1: 51, z1: 24 });
  source.set(fields(2));
  assert.deepEqual(mixed.bounds, { x0: 20, z0: -14, x1: 62, z1: 18 });
});

test("a source refuses a hole it cannot read with the same shaders", () => {
  const height = heightGrid(HOLE_B.height);
  assert.throws(() => height.set(HOLE_A.height), /room for 81/);
  // (Given room, it takes the larger grid.)
  heightGrid(HOLE_B.height, 13 * 13).set(HOLE_A.height);
  const map = speciesMap(HOLE_A.map, rows);
  assert.throws(() => map.moveTo({ ...HOLE_B.map, cell: 0.5 }), /cells of 0.5 m/);
  const fm = fieldMap(fields(1));
  assert.throws(() => fm.set({ ...fields(2), fields: fields(2).fields.slice(0, 1), species: [0, 1, 2] }), /1 textures/);
  assert.throws(() => fm.set({ ...fields(2), species: [0, 1, 2, NO_GRASS, 0] }), /species/);
});

test("moved refuses a map that has bounds now and had none when the grass was made", () => {
  let bounds: { x0: number; z0: number; x1: number; z1: number } | undefined;
  const inner = speciesMap(HOLE_A.map, rows);
  const map = { sample: inner.sample, dispose: inner.dispose, get bounds() { return bounds; } };
  const grass = createGrass({ height: heightGrid(HOLE_A.height), map, species: STARTER_SPECIES });
  bounds = { x0: 0, z0: 0, x1: 1, z1: 1 };
  assert.throws(() => grass.moved(), /has bounds now, and had none/);
  bounds = undefined;
  grass.moved();
  grass.dispose();
});

/** The texture nodes a graph reads, found by walking its children. */
function textureNodesOf(root: THREE.Node): THREE.TextureNode[] {
  const seen = new Set<THREE.Node>();
  const found: THREE.TextureNode[] = [];
  const walk = (n: THREE.Node) => {
    if (seen.has(n)) return;
    seen.add(n);
    if ((n as THREE.TextureNode).isTextureNode) found.push(n as THREE.TextureNode);
    for (const c of (n as unknown as { getChildren(): Iterable<THREE.Node> }).getChildren()) walk(c);
  };
  walk(root);
  return found;
}

test("a subcell cut shifts the field without enlarging the map or affecting later paint", () => {
  const ids = Uint8Array.from({ length: 48 }, (_, i) => Number(i % 12 >= 6));
  const grid = { ids, nx: 12, nz: 4, x0: -3, z0: 10, cell: 0.5 };
  const sm = speciesMap(grid, 2);
  const node = textureNodesOf(sm.sample(vec2(0, 11)).species as unknown as THREE.Node)[0];
  const texture = node.value as THREE.DataArrayTexture;
  const green = () => (texture.image.data as Uint8Array)[4 * (12 + 5)];
  const initial = green();
  let reads = 0;
  sm.moveTo({ ...grid, surfaceAt(x, z) {
    reads++;
    assert.ok(x > -0.5 && x < 0.5 && z > 10 && z < 12);
    return Number(x >= 0.125);
  } });
  assert.ok(reads > 0);
  assert.ok(green() > initial);
  assert.equal(node.value, texture);
  sm.set(ids);
  assert.equal(green(), initial);
  sm.dispose();
});

test("every lookup a source made, for any material, reads the hole the source was last put on, and none is kept by the source", () => {
  const xz = vec2(positionWorld.x, positionWorld.z);
  const fm = fieldMap(fields(1));
  const looks = [fm.sample(xz).species, fm.sample(xz).species].flatMap((n) => textureNodesOf(n as unknown as THREE.Node));
  assert.ok(looks.length >= 4);
  const next = fields(2);
  fm.set(next);
  for (const t of looks) assert.ok(next.fields.includes(t.value as THREE.DataTexture), "a lookup made before set reads the new hole's textures");
  // (Each lookup refers to one node per texture, which holds the texture: the source keeps no list of lookups.)
  assert.equal(new Set(looks.map((t) => t.getBase())).size, next.fields.length);
  const sm = speciesMap(HOLE_A.map, rows);
  const smLooks = textureNodesOf(sm.sample(xz).species as unknown as THREE.Node);
  sm.moveTo(plot(31, 4, -11, 3));
  const moved = new Set(smLooks.map((t) => t.value));
  assert.equal(moved.size, 1);
  assert.equal((smLooks[0].value as THREE.DataArrayTexture).image.width, 31);
});
