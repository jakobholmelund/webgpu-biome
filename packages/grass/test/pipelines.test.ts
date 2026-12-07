// How many pipelines a grass asks of the card, and how large they are. No GPU: the shaders are built to WGSL
// against a stubbed backend. The squares of a form share one compute pass, and the squares drawn alike share
// one shader, so that a phone's first load compiles a handful of pipelines and not three dozen: the squares'
// own numbers are rows of a uniform table, not numbers written into each square's copy of the code (0.2.5).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { GRASSES, STARTER_SPECIES, cloneSpecies, createGrass, heightGrid, speciesMap } from "../src/index.ts";
import { GRASS_PASSES, GRASS_PICTURES } from "../src/engine.ts";
import { positionWorld, vec2, vec4 } from "three/tsl";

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
renderer.getDrawingBufferSize = (v: THREE.Vector2) => v.set(1280, 720);

const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };
const GOLF = () => cloneSpecies([GRASSES.bentGreen, GRASSES.ryeFairway, GRASSES.ryeFirstCut, GRASSES.redFescueRough]);
const grassOf = (species: ReturnType<typeof GOLF>) => {
  const ids = new Uint8Array(N * N).map((_, i) => i % species.length);
  const grass = createGrass({ height: heightGrid(terrain), map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length), species });
  grass.setThings([{ x: 0, y: 0.076, z: 0, radius: 0.021335, keepSeen: 0.5 }]);
  return grass;
};

/** A compute pass's WGSL. */
function computeShader(node: THREE.Node): string {
  const b = new THREE.WGSLNodeBuilder(null as unknown as THREE.Object3D, renderer) as unknown as { compute: THREE.Node; computeShader: string; build(): void };
  b.compute = node;
  b.build();
  return b.computeShader;
}

/** Each drawn square's shaders as WGSL (vertex then fragment), by mesh name. */
function drawnShaders(grass: ReturnType<typeof createGrass>): Map<string, string> {
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const cam = new THREE.PerspectiveCamera();
  const out = new Map<string, string>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name.startsWith("grass-")) return;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    out.set(mesh.name, `${b.vertexShader}\n${b.fragmentShader}`);
  });
  return out;
}

// Bytes of WGSL a compute pass may come to (0.2.4: 170-197 KB each, and one for each square; 0.2.5: 36-92 KB;
// 0.2.7: 31-63 KB, the canopy's and the strains' and the colonies' cells loops and not written out).
const COMPUTE_MOST = { track: 10_000, reset: 2_000, sites: 36_000, fine: 70_000, tufts: 70_000 };

test("a grass has five compute passes, one for each form of square and not one for each square, each under its size", () => {
  for (const species of [STARTER_SPECIES, GOLF()]) {
    const grass = grassOf(species);
    const passes = (grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]();
    assert.deepEqual(Object.keys(passes).sort(), Object.keys(COMPUTE_MOST).sort());
    for (const [name, node] of Object.entries(passes)) {
      const bytes = computeShader(node).length;
      assert.ok(bytes < COMPUTE_MOST[name as keyof typeof COMPUTE_MOST], `${name}: ${bytes} bytes`);
    }
    grass.dispose();
  }
});

test("the squares drawn alike have the very same shaders: three for the leaves, two for the flowers", () => {
  const grass = grassOf(GOLF());
  const shaders = drawnShaders(grass);
  const same = (names: string[]) => {
    const present = names.filter((n) => shaders.has(`grass-${n}`));
    assert.ok(present.length >= 2, `${names.join(", ")}: ${present.length} drawn`);
    for (const n of present) assert.equal(shaders.get(`grass-${n}`), shaders.get(`grass-${present[0]}`), `${n} draws as ${present[0]} does`);
  };
  // (The nearest squares' leaves are folded; the other fine squares' are flat; far off they are tufts.)
  same(["Near0", "Near1", "Near2"]);
  same(["Peak", "Mid", "NearLie0", "Wide"]);
  same(["Far", "Horizon"]);
  assert.equal(new Set(shaders.values()).size, 5, [...shaders.keys()].join(", "));
  grass.dispose();
});

test("the squares drawn alike are drawn with one material, so the renderer builds each shader's code once", () => {
  // (three knows a built shader by the nodes it was built from, not by its code: squares with a material each
  // were a build each, of the same code, some 80 ms apiece on a phone at every load.)
  const grass = grassOf(GOLF());
  const materialOf = new Map<string, THREE.Material>();
  grass.object.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.name.startsWith("grass-")) materialOf.set(mesh.name.slice(6), mesh.material as THREE.Material);
  });
  const kinds = [["Near0", "Near1", "Near2"], ["Peak", "Mid", "NearLie0", "Wide"], ["Far", "Horizon"]];
  for (const names of kinds) {
    const present = names.filter((n) => materialOf.has(n));
    assert.ok(present.length >= 2, `${names.join(", ")}: ${present.length} drawn`);
    for (const n of present) assert.equal(materialOf.get(n), materialOf.get(present[0]), `${n} is drawn with ${present[0]}'s material`);
  }
  assert.equal(new Set(kinds.flat().filter((n) => materialOf.has(n)).map((n) => materialOf.get(n))).size, 3);
  grass.dispose();
});

/** A mesh's shaders as WGSL. */
function meshShaders(mesh: THREE.Mesh): { vertex: string; fragment: string } {
  const scene = new THREE.Scene();
  scene.add(mesh);
  const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
  b.scene = scene;
  b.camera = new THREE.PerspectiveCamera();
  b.material = mesh.material as THREE.Material;
  b.context.material = mesh.material;
  b.build();
  return { vertex: b.vertexShader, fragment: b.fragmentShader };
}

test("the ground's shading and pictures are under their sizes (0.2.7: loops, and the leaf not written out once for each branch)", () => {
  // (0.2.6, these four species: the shading's share of a host's ground 81 KB, the bake's leaves' vertex shader
  // 64 KB and the far tufts' 71 KB; 0.2.7: 63, 43 and 48.)
  const grass = grassOf(GOLF());
  const plain = (node: THREE.Node) => {
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = node;
    return meshShaders(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material)).fragment.length;
  };
  const shading = plain(vec4(grass.groundShade(vec2(positionWorld.x, positionWorld.z)), 1)) - plain(vec4(0.5, 0.5, 0.5, 1));
  assert.ok(shading < 70_000, `groundShade: ${shading} bytes`);
  const pictures = (grass as unknown as Record<symbol, () => { bake: THREE.Mesh }>)[GRASS_PICTURES]();
  const bake = meshShaders(pictures.bake).vertex.length;
  assert.ok(bake < 50_000, `bake's vertex shader: ${bake} bytes`);
  const far = drawnShaders(grass).get("grass-Far")!.length;
  assert.ok(far < 58_000, `far tufts' shaders: ${far} bytes`);
  grass.dispose();
});

test("prepare asks the renderer for the five compute pipelines with nothing run, once, and not after dispose", async () => {
  const asked: THREE.Node[][] = [];
  const fake = { compileComputeAsync: async (nodes: THREE.Node[]) => void asked.push(nodes) } as unknown as THREE.WebGPURenderer;
  const grass = grassOf(GOLF());
  const passes = Object.values((grass as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]());
  await grass.prepare(fake);
  await grass.prepare(fake);
  assert.equal(asked.length, 1, "made once for a renderer");
  assert.deepEqual(new Set(asked[0]), new Set(passes));
  grass.dispose();
  await grass.prepare({ compileComputeAsync: async () => assert.fail("prepared after dispose") } as unknown as THREE.WebGPURenderer);

  // (Disposed while the renderer was still making them: they are let go of again as it ends.)
  const later = grassOf(GOLF());
  const laterPasses = Object.values((later as unknown as Record<symbol, () => Record<string, THREE.Node>>)[GRASS_PASSES]());
  const disposals = new Map<THREE.Node, number>();
  for (const n of laterPasses) n.addEventListener("dispose", () => disposals.set(n, (disposals.get(n) ?? 0) + 1));
  let finish = () => {};
  const slow = { compileComputeAsync: () => new Promise<void>((done) => (finish = done)) } as unknown as THREE.WebGPURenderer;
  const making = later.prepare(slow);
  later.dispose();
  for (const n of laterPasses) assert.equal(disposals.get(n), 1);
  finish();
  await making;
  for (const n of laterPasses) assert.equal(disposals.get(n), 2, "disposed again once made");
});
