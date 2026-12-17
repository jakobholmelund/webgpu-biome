// Pipeline count, WGSL byte size, WebGPU resource limit, stand-in parity, half-precision,
// CPU memory release, and course reuse tests for `webgpu-rocks`.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float } from "three/tsl";
import {
  ALL_ROCK_SPECIES,
  ROCK_SPECIES,
  ROCK_STRIDE,
  courseRocks,
  createRocks,
  createRocksStandIn,
  packRocks,
} from "../src/index.ts";
import { ROCK_PASSES } from "../src/engine.ts";
import { fromHalf, halfAttribute, toHalf } from "../src/half.ts";

function makeMockRenderer() {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer() as THREE.WebGPURenderer & Record<string, unknown>;
  renderer._initialized = true;
  renderer.hasFeature = () => false;
  renderer._bindings = { getSharedBindGroup: (b: unknown) => b };
  const backend = renderer.backend as unknown as Record<string, unknown>;
  backend.renderer = renderer;
  backend.isWebGPUBackend = true;
  backend.hasFeature = () => false;
  backend.isStandardDerivatives = () => true;
  backend.getMaxAnisotropy = () => 1;
  renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);
  return renderer;
}

function computeWgsl(node: THREE.Node, renderer: THREE.WebGPURenderer): string {
  const b = new THREE.WGSLNodeBuilder(null as unknown as THREE.Object3D, renderer) as unknown as {
    compute: THREE.Node;
    computeShader: string;
    build(): void;
  };
  b.compute = node;
  b.build();
  return b.computeShader;
}

function meshWgsl(group: THREE.Group, renderer: THREE.WebGPURenderer): Map<string, { vert: string; frag: string; vAttrs: number; vStor: number; fStor: number; fTex: number }> {
  const scene = new THREE.Scene();
  scene.add(group);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  const out = new Map<string, { vert: string; frag: string; vAttrs: number; vStor: number; fStor: number; fTex: number }>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      fragmentShader: string;
      build(): void;
    };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    out.set(mesh.name, {
      vert: b.vertexShader,
      frag: b.fragmentShader,
      vAttrs: Object.keys(mesh.geometry.attributes).length,
      vStor: (b.vertexShader.match(/var<storage/g) || []).length,
      fStor: (b.fragmentShader.match(/var<storage/g) || []).length,
      fTex: (b.fragmentShader.match(/texture_2d/g) || []).length,
    });
  }
  return out;
}

test("rocks uses 2 unified compute passes and 2 render meshes within WebGPU limits", () => {
  const renderer = makeMockRenderer();
  const instances = packRocks(
    ALL_ROCK_SPECIES.map((s, i) => ({ x: i * 5, z: -15, species: s })),
    ALL_ROCK_SPECIES,
  );
  const rocks = createRocks({
    instances,
    species: ALL_ROCK_SPECIES,
    scans: false,
    world: { ground: (xz) => xz.x.mul(0.1), sun: () => float(0.85) },
  });

  const passes = (rocks as unknown as Record<symbol, () => Record<string, THREE.Node>>)[ROCK_PASSES]();
  assert.deepEqual(Object.keys(passes).sort(), ["cull", "reset"]);
  for (const [name, node] of Object.entries(passes)) {
    const wgsl = computeWgsl(node, renderer);
    const stor = (wgsl.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `${name} compute binds ${stor} storage buffers (> 8)`);
    assert.ok(wgsl.length < 40_000, `${name} WGSL size ${wgsl.length} too large`);
  }

  const vis = meshWgsl(rocks.object, renderer);
  assert.deepEqual([...vis.keys()], ["rocks-mesh"]);
  const dep = meshWgsl(rocks.depthGroup, renderer);
  assert.deepEqual([...dep.keys()], ["rocks-depth"]);

  for (const [name, info] of [...vis, ...dep]) {
    assert.ok(info.vAttrs <= 8, `${name} binds ${info.vAttrs} vertex attributes`);
    assert.ok(info.vStor <= 8 && info.fStor <= 8, `${name} exceeds 8 storage buffers`);
    assert.ok(info.fTex <= 16, `${name} exceeds 16 textures`);
  }
  rocks.dispose();
});

test("createRocksStandIn produces byte-identical render WGSL to a multi-species set", async () => {
  const renderer = makeMockRenderer();
  const species = ALL_ROCK_SPECIES;
  const instances = packRocks(
    species.flatMap((s, i) => Array.from({ length: 6 }, (_, k) => ({ x: i * 12 + k * 2, z: -20, species: i, seed: 10 + k }))),
    species,
  );
  const opts = {
    instances,
    species,
    scans: false as const,
    world: { ground: (xz: THREE.Node<"vec2">) => xz.x.mul(0.1), sun: () => float(0.85) },
  };
  const set = createRocks(opts);
  const stand = await createRocksStandIn(opts);

  const wantVis = meshWgsl(set.object, renderer);
  const gotVis = meshWgsl(stand.object, renderer);
  assert.deepEqual([...gotVis.keys()], [...wantVis.keys()]);
  for (const [k, info] of gotVis) {
    assert.equal(info.vert, wantVis.get(k)!.vert, `stand-in ${k} vertex WGSL differs`);
    assert.equal(info.frag, wantVis.get(k)!.frag, `stand-in ${k} fragment WGSL differs`);
  }

  const wantDep = meshWgsl(set.depthGroup, renderer);
  const gotDep = meshWgsl(stand.depthGroup, renderer);
  assert.deepEqual([...gotDep.keys()], [...wantDep.keys()]);
  assert.equal(gotDep.get("rocks-depth")!.vert, wantDep.get("rocks-depth")!.vert);

  set.dispose();
  stand.dispose();
});

test("half-float vertex packing, freedOnceDrawn CPU release, courseRocks, showRocks, and setInstances", () => {
  assert.ok(Math.abs(fromHalf(toHalf(0.375)) - 0.375) < 1e-4);

  const h0 = packRocks([{ x: 0, z: 0, species: 0 }], [ROCK_SPECIES.graniteErratic]);
  const h1 = packRocks([{ x: 10, z: 2, species: 0 }, { x: 12, z: 4, species: 0 }], [ROCK_SPECIES.graniteErratic]);
  const course = courseRocks([h0, h1]);
  assert.equal(course.instances.length, 3 * ROCK_STRIDE);
  assert.deepEqual(Array.from(course.holes[0]), [0]);
  assert.deepEqual(Array.from(course.holes[1]), [1, 2]);

  const halfSet = createRocks({ instances: course.instances, species: [ROCK_SPECIES.graniteErratic], scans: false, capacity: 8 });
  const meshHalf = halfSet.object.children[0] as THREE.Mesh;
  assert.equal(meshHalf.geometry.getAttribute("position").array.constructor, Float32Array);
  assert.notEqual(meshHalf.geometry.getAttribute("normal").array.constructor, Float32Array);
  assert.equal(meshHalf.geometry.getIndex()!.array.constructor, Uint16Array);

  const matBefore = meshHalf.material;
  halfSet.showRocks(course.holes[1]);
  halfSet.setInstances(h1);
  assert.equal(halfSet.totalCount, 2);
  assert.equal(halfSet.counts.erratic, 2);
  halfSet.moved();
  assert.equal((halfSet.object.children[0] as THREE.Mesh).material, matBefore, "setInstances within capacity keeps material");

  // Simulate GPU upload & verify freedOnceDrawn releases CPU vertex/index arrays.
  const uploaded = new Set<object>(Object.values(meshHalf.geometry.attributes));
  uploaded.add(meshHalf.geometry.getIndex()!);
  meshHalf.onAfterRender(
    { backend: { has: (o: object) => uploaded.has(o) } } as unknown as THREE.WebGPURenderer,
    new THREE.Scene(),
    new THREE.PerspectiveCamera(),
    meshHalf.geometry,
    meshHalf.material as THREE.Material,
    null as unknown as THREE.Group,
  );
  assert.equal(meshHalf.geometry.getAttribute("position").array.length, 0);
  assert.equal(meshHalf.geometry.getIndex()!.array.length, 0);
  halfSet.dispose();

  const fullSet = createRocks({ instances: h0, species: [ROCK_SPECIES.graniteErratic], scans: false, vertices: "full" });
  const meshFull = fullSet.object.children[0] as THREE.Mesh;
  assert.equal(meshFull.geometry.getAttribute("normal").array.constructor, Float32Array);
  fullSet.dispose();
});

test("setInstances capacity growth after freedOnceDrawn preserves shared geometry and disposed guards are safe", () => {
  const h0 = packRocks([{ x: 0, z: 0, species: 0 }], [ROCK_SPECIES.graniteErratic]);
  const set = createRocks({ instances: h0, species: [ROCK_SPECIES.graniteErratic], scans: false, capacity: 2 });
  const visBefore = set.object.children[0] as THREE.Mesh;
  const depBefore = set.depthGroup.children[0] as THREE.Mesh;
  const sharedVisGeo = visBefore.geometry;
  const sharedDepGeo = depBefore.geometry;

  let visGeoDisposed = 0;
  let depGeoDisposed = 0;
  sharedVisGeo.addEventListener("dispose", () => { visGeoDisposed++; });
  sharedDepGeo.addEventListener("dispose", () => { depGeoDisposed++; });

  const uploaded = new Set<object>(Object.values(sharedVisGeo.attributes));
  uploaded.add(sharedVisGeo.getIndex()!);
  visBefore.onAfterRender(
    { backend: { has: (o: object) => uploaded.has(o) } } as unknown as THREE.WebGPURenderer,
    new THREE.Scene(),
    new THREE.PerspectiveCamera(),
    sharedVisGeo,
    visBefore.material as THREE.Material,
    null as unknown as THREE.Group,
  );
  assert.equal(sharedVisGeo.getAttribute("position").array.length, 0);

  // Grow beyond initial capacity=2 after CPU arrays were stripped by freedOnceDrawn.
  const larger = packRocks(
    Array.from({ length: 6 }, (_, i) => ({ x: i * 3, z: 0, species: 0 })),
    [ROCK_SPECIES.graniteErratic],
  );
  set.setInstances(larger);
  assert.equal(set.totalCount, 6);
  assert.equal(visGeoDisposed, 0, "shared vis geometry must stay alive across capacity growth");
  assert.equal(depGeoDisposed, 0, "shared depth geometry must stay alive across capacity growth");
  assert.equal((set.object.children[0] as THREE.Mesh).geometry, sharedVisGeo);
  assert.equal((set.depthGroup.children[0] as THREE.Mesh).geometry, sharedDepGeo);

  set.dispose();
  assert.equal(visGeoDisposed, 1);
  assert.equal(depGeoDisposed, 1);

  // Post-dispose no-op guards
  set.showRocks([0]);
  set.showRocks(null);
  set.moved();
});

test("halfAttribute packs 3-component attributes directly into 4-wide half-float storage with zero padding", () => {
  const src3 = new Float32Array([0.5, -1.25, 3.75, -0.125, 2.5, 0.25]);
  const attr3 = halfAttribute(src3, 3);
  assert.equal(attr3.itemSize, 4);
  assert.equal(attr3.count, 2);
  assert.equal(attr3.array.length, 8);
  const arr3 = attr3.array as unknown as ArrayLike<number>;
  const decode = (v: number) => (arr3 instanceof Uint16Array ? fromHalf(v) : v);
  assert.ok(Math.abs(decode(arr3[0]) - 0.5) < 1e-4);
  assert.ok(Math.abs(decode(arr3[1]) - (-1.25)) < 1e-4);
  assert.ok(Math.abs(decode(arr3[2]) - 3.75) < 1e-4);
  assert.equal(decode(arr3[3]), 0);
  assert.ok(Math.abs(decode(arr3[4]) - (-0.125)) < 1e-4);
  assert.ok(Math.abs(decode(arr3[5]) - 2.5) < 1e-4);
  assert.ok(Math.abs(decode(arr3[6]) - 0.25) < 1e-4);
  assert.equal(decode(arr3[7]), 0);

  const src2 = new Float32Array([0.25, 0.75, 1.5, -0.5]);
  const attr2 = halfAttribute(src2, 2);
  assert.equal(attr2.itemSize, 2);
  assert.equal(attr2.count, 2);
  assert.equal(attr2.array.length, 4);
});
