// The ground's shaders as WGSL, built against a stubbed WebGPU backend (no GPU): what `groundShade` binds
// in a host's ground shader, and what the wild ground's meso-scale turf is gated by.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { positionWorld, vec2, vec4 } from "three/tsl";
import { GRASSES, STARTER_SPECIES, type Species, cloneSpecies, createGrass, heightGrid, speciesMap } from "../src/index.ts";
import { SPECIES_SLOTS } from "../src/species.ts";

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

const renderer = makeMockRenderer();
const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };

/** The fragment shader of a host's ground material whose colour is the grass's `which` at its place. */
function groundShader(species: readonly Species[], which: "groundShade" | "groundColor", hexGround: boolean): string {
  const rows = species.length;
  const ids = new Uint8Array(N * N).map((_, i) => i % rows);
  const grass = createGrass({ height: heightGrid(terrain), map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, rows), species, distance: { hexGround } });
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = vec4(grass[which](vec2(positionWorld.x, positionWorld.z)), 1);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  const scene = new THREE.Scene();
  scene.add(mesh);
  const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; fragmentShader: string; build(): void };
  b.scene = scene;
  b.camera = new THREE.PerspectiveCamera();
  b.material = material;
  b.context.material = material;
  b.build();
  grass.dispose();
  return b.fragmentShader;
}

const bindings = (wgsl: string) => ({ textures: (wgsl.match(/:\s*texture_\w+/g) ?? []).length, samplers: (wgsl.match(/:\s*sampler\b/g) ?? []).length });

// What `groundShade` costs a host's ground shader, pinned (README, "The ground under the grass"): the species map
// (one array texture, however many species), the grass's noise, the canopy's picture and the ground's pictures
// (one array texture). The distance hex-tiling reads the ground's pictures again, which is no binding more.
const GROUND_SHADE_BINDINGS = { textures: 4, samplers: 4 };

test("groundShade binds four textures and four samplers, with hexGround on or off and for 3 or 16 species", () => {
  const sixteen = cloneSpecies(Object.values(GRASSES).slice(0, 16));
  assert.equal(sixteen.length, 16);
  for (const species of [STARTER_SPECIES.slice(0, 3), sixteen]) {
    for (const hexGround of [true, false]) {
      const wgsl = groundShader(species, "groundShade", hexGround);
      assert.deepEqual(bindings(wgsl), GROUND_SHADE_BINDINGS, `${species.length} species, hexGround ${hexGround}`);
      // (The hex-tiling is in it, reading the ground's pictures by its own slopes: three taps to the six of the near relief.)
      assert.ok((wgsl.match(/textureSampleGrad\(/g) ?? []).length >= 9, "the ground's pictures are read for the relief and the hex-tiling");
    }
  }
});

test("the wild ground's meso-scale turf is left off where the species there is mown", () => {
  const wgsl = groundShader(STARTER_SPECIES, "groundColor", true);
  // (`mesoFade`: by distance, then by the species' mown signal, `mownRow`: its tip (slot 2, x) and its lay (slot 6, w).)
  const line = wgsl.split("\n").find((l) => l.includes("smoothstep( 8.0, 22.0,"));
  assert.ok(line, "the meso-scale fade is in the ground's shader");
  assert.ok(line.includes(`* ${SPECIES_SLOTS} ) + 2 ) ].x`), `the fade reads the species' tip: ${line.trim()}`);
  assert.ok(line.includes(`* ${SPECIES_SLOTS} ) + 6 ) ].w`), `the fade reads the species' lay: ${line.trim()}`);
  assert.match(line, /1\.0 - max\( step\( 0\.5,/, "the fade is taken away where the species is mown");

  assert.ok(line.includes("grassWild"), `the fade is scaled by look.wild: ${line.trim()}`);
});

test("all field leaf layers (Near folded, Peak/Mid flat, and Far tufts) compile cleanly to WGSL", () => {
  const rows = STARTER_SPECIES.length;
  const ids = new Uint8Array(N * N).map((_, i) => i % rows);
  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, rows),
    species: STARTER_SPECIES,
  });
  grass.setThings([{ x: 0, y: 0.076, z: 0, radius: 0.021335, keepSeen: 0.5 }]);
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const cam = new THREE.PerspectiveCamera();
  let compiledMeshes = 0;
  grass.object.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name.startsWith("grass-") || mesh.name.startsWith("grass-Bloom")) return;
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
    assert.ok(b.vertexShader.length > 100 && b.fragmentShader.length > 50, `${mesh.name} compiled WGSL`);
    if (mesh.name === "grass-Peak") {
      const texSamples = (b.vertexShader.match(/textureSampleLevel\(/g) ?? []).length;
      assert.equal(texSamples, 4, `expected exactly 4 textureSampleLevel calls (zero duplication) in grass-Peak vertex shader, got ${texSamples}`);
    }
    compiledMeshes++;
  });
  assert.ok(compiledMeshes >= 6, `expected >= 6 grass layer meshes, compiled ${compiledMeshes}`);
  grass.dispose();
});
