// The ground's shaders as WGSL, built against a stubbed WebGPU backend (no GPU): what `groundShade` binds
// in a host's ground shader, and what the wild ground's meso-scale turf is gated by.
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { positionWorld, vec2, vec4 } from "three/tsl";
import { GRASSES, STARTER_SPECIES, type Species, cloneSpecies, createGrass, heightGrid, mixedMap, speciesMap } from "../src/index.ts";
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

test("mixedMap groundShade compiles with O(1) colony loop, single mix resolution, and 4 texture bindings", () => {
  const compileMixedGround = (memberCount: number) => {
    const sp = cloneSpecies([
      GRASSES.bentGreen,
      GRASSES.ryeFairway,
      GRASSES.redFescueRough,
      GRASSES.sheepsFescue,
      GRASSES.commonBent,
      GRASSES.yorkshireFog,
      GRASSES.sweetVernal,
      GRASSES.wavyHairGrass,
    ]);
    const members = [
      { species: 3, share: 0.22, patchSize: 1.5 },
      { species: 4, share: 0.18, patchSize: 2.0 },
      { species: 5, share: 0.15, patchSize: 2.5 },
      { species: 6, share: 0.12, patchSize: 1.2 },
      { species: 7, share: 0.08, patchSize: 1.8 },
    ].slice(0, memberCount);
    const ids = new Uint8Array(N * N).map((_, i) => i % 3);
    const map = mixedMap(speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, 8), [{ species: 2, members }]);
    const grass = createGrass({ height: heightGrid(terrain), map, species: sp });
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(grass.groundShade(vec2(positionWorld.x, positionWorld.z)), 1);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    const scene = new THREE.Scene();
    scene.add(mesh);
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      fragmentShader: string;
      build(): void;
    };
    b.scene = scene;
    b.camera = new THREE.PerspectiveCamera();
    b.material = material;
    b.context.material = material;
    b.build();
    grass.dispose();
    return b.fragmentShader;
  };
  const wgsl1 = compileMixedGround(1);
  const wgsl5 = compileMixedGround(5);
  assert.deepEqual(bindings(wgsl1), GROUND_SHADE_BINDINGS);
  assert.deepEqual(bindings(wgsl5), GROUND_SHADE_BINDINGS);
  // (And the marched relief's: down the pile and toward the sun, for each of the ground picture's two copies; and
  // the species' patches' three sizes of colony, each a loop over its four squares (0.2.5: written out before),
  // the three sizes themselves one loop (0.2.7); and, since 0.2.7, the strains' 3x3 cells, the sun's five steps
  // through the canopy and the sky's four sides, each a loop and not written out.)
  const RELIEF_LOOPS = 4;
  const PATCH_LOOPS = 2;
  const SHADE_LOOPS = ["strainCell", "sunStep", "skySide"];
  const LOOPS = 2 + RELIEF_LOOPS + PATCH_LOOPS + SHADE_LOOPS.length;
  assert.equal((wgsl1.match(/\bfor\s*\(/g) ?? []).length, LOOPS, "expected 1 member loop + 1 colony 3x3 loop + the relief's + the patches' + the shade's");
  assert.equal((wgsl5.match(/\bfor\s*\(/g) ?? []).length, LOOPS, "5-member mix must not unroll extra colony loops");
  for (const name of ["colonySize", "colonySquare", ...SHADE_LOOPS]) assert.match(wgsl5, new RegExp(`for \\( var ${name} :`), `the ${name} loop`);
  assert.equal((wgsl5.match(/\bexp\(/g) ?? []).length, (wgsl1.match(/\bexp\(/g) ?? []).length, "exp count must not scale with mix member count");
  assert.equal((wgsl5.match(/\bcos\(/g) ?? []).length, (wgsl1.match(/\bcos\(/g) ?? []).length, "cos count must not scale with mix member count");

  const fnMatch = wgsl5.match(/\bfn\s+grassInColony\s*\([\s\S]*?\n\}/);
  assert.ok(fnMatch, "grassInColony compiles as a standalone WGSL function");
  const fnBody = fnMatch[0];
  assert.equal((fnBody.match(/nodeUniform/g) ?? []).length, 0, "grassInColony must not access member uniform arrays directly");
  assert.equal((fnBody.match(/\bexp\(/g) ?? []).length, 1, "grassInColony materializes reach once");
  assert.equal((fnBody.match(/\bfor\s*\(/g) ?? []).length, 1, "grassInColony has a single 9-cell loop");
  const mainPart = wgsl5.slice(wgsl5.indexOf("fn main("));
  assert.equal((mainPart.match(/\bgrassInColony\s*\(/g) ?? []).length, 1, "lookup resolves mix colonies once");
});

test("heightCap species compile cleanly across all field layers without duplicating height samples", () => {
  const cappedSpecies = cloneSpecies([GRASSES.ryeFirstCut, GRASSES.redFescueRough]).map((s) => ({ ...s, heightCap: true }));
  const ids = new Uint8Array(N * N).map((_, i) => i % cappedSpecies.length);
  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, cappedSpecies.length),
    species: cappedSpecies,
  });
  grass.setThings([{ x: 0, y: 0.04, z: 0, radius: 0.021335, keepSeen: 0.5 }]);
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const cam = new THREE.PerspectiveCamera();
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
      assert.equal((b.vertexShader.match(/textureSampleLevel\(/g) ?? []).length, 4);
    }
  });
  grass.dispose();
});

// Each layer's vertex shader, pinned below 100 KB: 0.2.2's near layers were 2.1 MB and its others 1.3 MB, which a
// phone took 13-33 s to compile each. What lies in the grass (`setThings`) and the rings of a leaf are walked by
// loops in the shader, not written out by JavaScript loops once for each slot and ring.
const MOST_VERTEX_BYTES = 100_000;

test("each grass layer's vertex shader is under 100 KB, with the things' and the rings' code in loops", () => {
  const species = cloneSpecies(Object.values(GRASSES).slice(0, 8));
  const ids = new Uint8Array(N * N).map((_, i) => i % species.length);
  const grass = createGrass({ height: heightGrid(terrain), map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length), species });
  grass.setThings([{ x: 0, y: 0.076, z: 0, radius: 0.021335, keepSeen: 0.5 }]);
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const cam = new THREE.PerspectiveCamera();
  const sizes: Record<string, number> = {};
  grass.object.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name.startsWith("grass-")) return;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; build(): void };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    sizes[mesh.name] = b.vertexShader.length;
    if (mesh.name === "grass-Near0") {
      assert.match(b.vertexShader, /for \( var thing : i32 = 0; thing < 4;/, "the things are walked by a loop");
      assert.match(b.vertexShader, /for \( var ring : i32 = 0;/, "the leaf's rings are walked by a loop");
      assert.match(b.vertexShader, /\bfn grassSpine ?\(/, "a point of the leaf is a function of the shader's own");
    }
  });
  assert.ok(sizes["grass-Near0"] && sizes["grass-Peak"], `the layers were built: ${JSON.stringify(sizes)}`);
  for (const [name, bytes] of Object.entries(sizes)) assert.ok(bytes < MOST_VERTEX_BYTES, `${name}'s vertex shader is ${bytes} bytes`);
  grass.dispose();
});

test("persistent tile-cached farStreaks compiles cleanly to WGSL within storage limits", () => {
  const rows = STARTER_SPECIES.length;
  const ids = new Uint8Array(N * N).map((_, i) => i % rows);
  const grass = createGrass({
    height: heightGrid(terrain),
    map: speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, rows),
    species: STARTER_SPECIES,
    livingFields: { canopy: true, farStreaks: true },
  });
  const scene = new THREE.Scene();
  scene.add(grass.object);
  const cam = new THREE.PerspectiveCamera();
  let streaksCompiled = false;
  grass.object.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || mesh.name !== "grass-Streaks") return;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; vertexShader: string; fragmentShader: string; build(): void };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context.material = mesh.material;
    b.build();
    assert.ok(b.vertexShader.length > 200 && b.vertexShader.length < MOST_VERTEX_BYTES, `grass-Streaks vertex WGSL size ${b.vertexShader.length}`);
    assert.ok(b.fragmentShader.length > 50, "grass-Streaks fragment WGSL compiled");
    const storageCount = (b.vertexShader.match(/var<storage,/g) ?? []).length;
    assert.ok(storageCount <= 8, `grass-Streaks vertex storage buffers ${storageCount} <= 8`);
    streaksCompiled = true;
  });
  assert.ok(streaksCompiled, "grass-Streaks mesh was present and compiled");
  grass.dispose();
});
