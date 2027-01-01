// Pipeline count, WGSL byte size, WebGPU resource limit, stand-in parity, half-precision,
// CPU memory release, and course reuse tests for `webgpu-flora`.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float, vec3 } from "three/tsl";
import {
  ALL_FLORA_SPECIES,
  HERB_FLORA_SPECIES,
  FLORA_SPECIES,
  FLORA_STRIDE,
  courseFlora,
  createFlora,
  createFloraStandIn,
  packFlora,
} from "../src/index.ts";
import { FLORA_PASSES } from "../src/engine.ts";
import { fromHalf, halfAttribute, toHalf } from "../src/half.ts";
import {
  addCuppedBlossom,
  addQuad,
  clamp,
  clampInt,
  createBuilder,
  finalizeGeometry,
  hash01,
  jitter,
  pushVertex,
  qualityIndex,
  setVertexSkin,
} from "../src/meshBuilder.ts";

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

// (A set with a species that has a `habit` has the herbs' own two passes and one mesh besides; one without has neither.)
for (const herbs of [true, false]) test(`flora ${herbs ? "with herbs uses 5 compute passes and 3" : "uses 3 unified compute passes and 2"} render meshes within WebGPU limits`, () => {
  // (Every shipped species in one set: were they ever more than there is room for, `createFlora` would say so.)
  const all = herbs ? [...ALL_FLORA_SPECIES, ...HERB_FLORA_SPECIES] : ALL_FLORA_SPECIES.filter((s) => !s.habit);
  if (herbs) assert.deepEqual(all.map((s) => s.id).sort(), Object.keys(FLORA_SPECIES).sort());
  const renderer = makeMockRenderer();
  const instances = packFlora(
    all.map((s, i) => ({ x: i * 2, z: -10, species: s })),
    all,
  );
  const flora = createFlora({
    instances,
    species: all,
    scans: false,
    world: {
      height: () => ({ height: float(0), normal: vec3(0, 1, 0) }),
      sun: () => float(0.85),
    },
  });

  const passes = (flora as unknown as Record<symbol, () => Record<string, THREE.Node>>)[FLORA_PASSES]();
  assert.deepEqual(Object.keys(passes).sort(), herbs ? ["cull", "herbCull", "herbReset", "reset", "wind"] : ["cull", "reset", "wind"]);
  for (const [name, node] of Object.entries(passes)) {
    const wgsl = computeWgsl(node, renderer);
    const stor = (wgsl.match(/var<storage/g) || []).length;
    assert.ok(stor <= 8, `${name} compute binds ${stor} storage buffers (> 8)`);
    assert.ok(wgsl.length < 105_000, `${name} WGSL size ${wgsl.length} too large`);
  }

  const meshes = meshWgsl(flora.object, renderer);
  assert.deepEqual([...meshes.keys()].sort(), herbs ? ["flora-cutout", "flora-herbs", "flora-solid"] : ["flora-cutout", "flora-solid"]);
  for (const [name, info] of meshes) {
    assert.ok(info.vAttrs <= 8, `${name} binds ${info.vAttrs} vertex attributes`);
    assert.ok(info.vStor <= 8 && info.fStor <= 8, `${name} exceeds 8 storage buffers`);
    assert.ok(info.fTex <= 16, `${name} exceeds 16 textures`);
  }
  flora.dispose();
});

test("createFloraStandIn produces byte-identical render WGSL to a multi-species set", async () => {
  const renderer = makeMockRenderer();
  const species = ALL_FLORA_SPECIES;
  const instances = packFlora(
    species.flatMap((s, i) => Array.from({ length: 4 }, (_, k) => ({ x: i * 4 + k, z: -15, species: i, seed: 5 + k }))),
    species,
  );
  const opts = {
    instances,
    species,
    scans: false as const,
    world: {
      height: () => ({ height: float(0), normal: vec3(0, 1, 0) }),
      sun: () => float(0.85),
    },
  };
  const set = createFlora(opts);
  const stand = await createFloraStandIn(opts);

  const want = meshWgsl(set.object, renderer);
  const got = meshWgsl(stand.object, renderer);
  assert.deepEqual([...got.keys()].sort(), [...want.keys()].sort());
  for (const [k, info] of got) {
    assert.equal(info.vert, want.get(k)!.vert, `stand-in ${k} vertex WGSL differs`);
    assert.equal(info.frag, want.get(k)!.frag, `stand-in ${k} fragment WGSL differs`);
  }

  set.dispose();
  stand.dispose();
});

test("half-float vertex packing, freedOnceDrawn CPU release, courseFlora, showFlora, and setInstances", () => {
  assert.ok(Math.abs(fromHalf(toHalf(0.625)) - 0.625) < 1e-4);

  const h0 = packFlora([{ x: 0, z: 0, species: 0 }], [FLORA_SPECIES.ladyFern]);
  const h1 = packFlora([{ x: 3, z: 1, species: 0 }, { x: 5, z: 2, species: 0 }], [FLORA_SPECIES.ladyFern]);
  const course = courseFlora([h0, h1]);
  assert.equal(course.instances.length, 3 * FLORA_STRIDE);
  assert.deepEqual(Array.from(course.holes[0]), [0]);
  assert.deepEqual(Array.from(course.holes[1]), [1, 2]);

  const halfSet = createFlora({ instances: course.instances, species: [FLORA_SPECIES.ladyFern], scans: false, capacity: 8 });
  const meshCut = halfSet.object.children[0] as THREE.Mesh;
  assert.equal(meshCut.geometry.getAttribute("position").array.constructor, Float32Array);
  assert.notEqual(meshCut.geometry.getAttribute("normal").array.constructor, Float32Array);
  assert.equal(meshCut.geometry.getIndex()!.array.constructor, Uint16Array);

  const matBefore = meshCut.material;
  halfSet.showFlora(course.holes[1]);
  halfSet.setInstances(h1);
  assert.equal(halfSet.totalCount, 2);
  assert.equal(halfSet.counts.rosette, 2);
  halfSet.moved();
  assert.equal((halfSet.object.children[0] as THREE.Mesh).material, matBefore, "setInstances within capacity keeps material");

  const uploaded = new Set<object>(Object.values(meshCut.geometry.attributes));
  uploaded.add(meshCut.geometry.getIndex()!);
  meshCut.onAfterRender(
    { backend: { has: (o: object) => uploaded.has(o) } } as unknown as THREE.WebGPURenderer,
    new THREE.Scene(),
    new THREE.PerspectiveCamera(),
    meshCut.geometry,
    meshCut.material as THREE.Material,
    null as unknown as THREE.Group,
  );
  assert.equal(meshCut.geometry.getAttribute("position").array.length, 0);
  assert.equal(meshCut.geometry.getIndex()!.array.length, 0);
  halfSet.dispose();

  const fullSet = createFlora({ instances: h0, species: [FLORA_SPECIES.ladyFern], scans: false, vertices: "full" });
  const meshFull = fullSet.object.children[0] as THREE.Mesh;
  assert.equal(meshFull.geometry.getAttribute("normal").array.constructor, Float32Array);
  fullSet.dispose();
});

test("setInstances capacity growth after freedOnceDrawn preserves shared geometries and shadow pass does not steal wind step", () => {
  const renderer = makeMockRenderer();
  const computeCalls: number[] = [];
  (renderer as unknown as { compute: (passes: unknown[]) => void }).compute = (passes: unknown[]) => {
    computeCalls.push(passes.length);
  };

  const plainConk = { ...FLORA_SPECIES.tinderConk, habit: undefined };
  const h0 = packFlora(
    [
      { x: 0, z: 0, species: 0 },
      { x: 2, z: 0, species: 1 },
    ],
    [FLORA_SPECIES.ladyFern, plainConk],
  );
  const set = createFlora({
    instances: h0,
    species: [FLORA_SPECIES.ladyFern, plainConk],
    scans: false,
    capacity: 2,
  });

  // Verify solid shader emitted both 26.0 (conk) and 24.0 (default) ring frequencies via TSL select().
  const wgslMap = meshWgsl(set.object, renderer);
  const solidFrag = wgslMap.get("flora-solid")!.frag;
  assert.ok(solidFrag.includes("26.0") && solidFrag.includes("24.0"), "isConk TSL select must emit both 26 and 24");

  const cutoutBefore = set.object.children[0] as THREE.Mesh;
  const solidBefore = set.object.children[1] as THREE.Mesh;
  const sharedCutGeo = cutoutBefore.geometry;
  const sharedSolGeo = solidBefore.geometry;
  let cutDisposed = 0;
  let solDisposed = 0;
  sharedCutGeo.addEventListener("dispose", () => { cutDisposed++; });
  sharedSolGeo.addEventListener("dispose", () => { solDisposed++; });

  const uploaded = new Set<object>([
    ...Object.values(sharedCutGeo.attributes),
    sharedCutGeo.getIndex()!,
  ]);
  cutoutBefore.onAfterRender(
    { backend: { has: (o: object) => uploaded.has(o) } } as unknown as THREE.WebGPURenderer,
    new THREE.Scene(),
    new THREE.PerspectiveCamera(),
    sharedCutGeo,
    cutoutBefore.material as THREE.Material,
    null as unknown as THREE.Group,
  );
  assert.equal(sharedCutGeo.getAttribute("position").array.length, 0);

  // Grow beyond capacity=2 after freedOnceDrawn stripped arrays.
  const larger = packFlora(
    Array.from({ length: 6 }, (_, i) => ({ x: i * 2, z: 0, species: i % 2 })),
    [FLORA_SPECIES.ladyFern, FLORA_SPECIES.tinderConk],
  );
  set.setInstances(larger);
  assert.equal(set.totalCount, 6);
  assert.equal(cutDisposed, 0);
  assert.equal(solDisposed, 0);
  assert.equal((set.object.children[0] as THREE.Mesh).geometry, sharedCutGeo);
  assert.equal((set.object.children[1] as THREE.Mesh).geometry, sharedSolGeo);

  // Shadow pass at t=1.5 must run only [reset, cull] (2 passes) and leave t=1.5 free for main pass [reset, cull, wind] (3 passes).
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 200);
  set.setShadowPass(true);
  set.update(renderer, cam, 1.5);
  set.setShadowPass(false);
  set.update(renderer, cam, 1.5);
  assert.deepEqual(computeCalls, [2, 3]);

  set.dispose();
  assert.equal(cutDisposed, 1);
  assert.equal(solDisposed, 1);

  set.showFlora([0]);
  set.showFlora(null);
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

test("meshBuilder exports construct valid BufferGeometry and preserve clamping modes", () => {
  assert.equal(qualityIndex("low"), 0);
  assert.equal(qualityIndex("medium"), 1);
  assert.equal(qualityIndex("high"), 2);
  assert.equal(qualityIndex("hero"), 3);
  assert.equal(clamp(1.5, 0, 1), 1);
  assert.equal(clampInt(2.6, 1, 5), 3);
  assert.ok(hash01(7) >= 0 && hash01(7) < 1);
  assert.ok(jitter(3, 5) >= -1 && jitter(3, 5) <= 1);

  const b = createBuilder(1, 1, "forb", 2, 0, "low");
  const v0 = pushVertex(b, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0);
  const v1 = pushVertex(b, 0, 0.1, 0, 0, 1, 0, 1, 1, 0, 0);
  setVertexSkin(b, v0, 0, 0, 0, 1, 1.12, -0.2, 2);
  setVertexSkin(b, v1, 0, 0, 0, 1, 1.12, -0.2, 2, false);
  assert.deepEqual(b.skins.slice(0, 4), [1, 1, 0, 1]);
  assert.deepEqual(b.skins.slice(4, 8), [1, 1.12, -0.2, 2]);

  addQuad(b, [-0.1, 0, 0], [0.1, 0, 0], [-0.1, 0.2, 0], [0.1, 0.2, 0], [0, 0, 1], 1, 0);
  addCuppedBlossom(b, 0, 0.2, 0, 0, 1, 0, 0.08, 0, 2, 0, 5);
  const geo = finalizeGeometry(b);
  assert.ok(geo.getAttribute("position").count > 6);
  assert.ok(geo.getAttribute("aFloraAo").count === geo.getAttribute("position").count);
  geo.dispose();
});
