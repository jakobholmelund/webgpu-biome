import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { ALL_SPECIES, TREE_STRIDE, createTrees, extractNearWoodTrianglesCpu } from "../src/index.ts";

function makeMockRenderer() {
  Object.defineProperty(globalThis, "navigator", { value: { gpu: {} }, configurable: true });
  (globalThis as Record<string, unknown>).document = { createElementNS: () => ({ style: {}, getContext: () => ({}) }) };
  const renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true }) as THREE.WebGPURenderer & Record<string, unknown>;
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
  renderer.clear = () => {};
  renderer.copyTextureToTexture = () => {};
  return renderer;
}

test("createTrees capacity and setTrees swap stands in-place with clean WGSL compilation", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const testSpecies = ALL_SPECIES.slice(0, 6);
  const seedTrees = testSpecies.map((_, i) => ({ x: i * 12, y: 0, z: -20, species: i }));
  const trees = createTrees({
    species: testSpecies,
    trees: seedTrees,
    capacity: 128,
    look: "real",
    scans: false,
  });

  assert.equal(trees.capacity, 128);
  assert.equal(trees.count, testSpecies.length);

  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 20000);
  cam.position.set(0, 10, 40);
  cam.lookAt(0, 0, -20);
  trees.update(renderer, cam, 1.0);

  // Check WGSL compute shader binding caps (<= 8 storage buffers, <= 16 sampled textures).
  for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
    const b = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    b.compute = comp;
    b.build();
    const stor = (b.computeShader.match(/var<storage/g) || []).length;
    const tex = (b.computeShader.match(/texture_(?:2d|3d|2d_array|depth)/g) || []).length;
    assert.ok(stor <= 8, `compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
    assert.ok(tex <= 16, `compute[${idx}] binds ${tex} textures (> 16 limit)`);
  }

  // Replace with 64 packed trees across different species/heights/leans/tints.
  const packed64 = new Float32Array(64 * TREE_STRIDE);
  const leans64 = new Float32Array(64 * 2);
  const tints64 = new Float32Array(64 * 3);
  for (let i = 0; i < 64; i++) {
    const o = i * TREE_STRIDE;
    const spIdx = (i * 3) % testSpecies.length;
    const sp = testSpecies[spIdx];
    packed64[o] = (i % 8) * 14 - 45;
    packed64[o + 1] = 0;
    packed64[o + 2] = Math.floor(i / 8) * 14 - 60;
    packed64[o + 3] = spIdx;
    packed64[o + 4] = sp.height * (0.7 + (i % 5) * 0.12);
    packed64[o + 5] = sp.crownRadius * 0.95;
    packed64[o + 6] = sp.crownBase;
    packed64[o + 7] = sp.trunkRadius;
    packed64[o + 8] = (i * 0.71) % (Math.PI * 2);
    packed64[o + 9] = 5000 + i * 17;
    leans64[i * 2] = 0.05;
    leans64[i * 2 + 1] = -0.04;
    tints64[i * 3] = 0.95;
    tints64[i * 3 + 1] = 1.02;
    tints64[i * 3 + 2] = 0.9;
  }

  trees.setTrees(packed64, { leans: leans64, tints: tints64 });
  assert.equal(trees.count, 64);
  assert.equal(trees.capacity, 128);
  capturedComputes.length = 0;
  trees.update(renderer, cam, 1.1);
  assert.ok(capturedComputes.length > 0, "update dispatches compute passes when count > 0");
  assert.ok(extractNearWoodTrianglesCpu(trees, 0).positions.length > 0);

  // Swap to 0 trees: hides meshes and avoids dispatches cleanly.
  trees.setTrees(new Float32Array(0));
  assert.equal(trees.count, 0);
  capturedComputes.length = 0;
  trees.update(renderer, cam, 1.2);
  assert.equal(capturedComputes.length, 0);
  for (const child of trees.object.children) {
    assert.equal(child.visible, false, "all tree meshes hidden when count === 0");
  }

  // Swap to > capacity (160 trees): clamps safely to capacity (128).
  const packed160 = new Float32Array(160 * TREE_STRIDE);
  for (let i = 0; i < 160; i++) {
    const o = i * TREE_STRIDE;
    const spIdx = i % testSpecies.length;
    const sp = testSpecies[spIdx];
    packed160[o] = i * 4;
    packed160[o + 2] = -30;
    packed160[o + 3] = spIdx;
    packed160[o + 4] = sp.height;
    packed160[o + 5] = sp.crownRadius;
    packed160[o + 6] = sp.crownBase;
    packed160[o + 7] = sp.trunkRadius;
    packed160[o + 9] = 9000 + i;
  }
  trees.setTrees(packed160);
  assert.equal(trees.count, 128);
  trees.update(renderer, cam, 1.3);
  trees.dispose();
});
