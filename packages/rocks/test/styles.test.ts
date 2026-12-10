import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  ALL_ROCK_SPECIES,
  ROCK_LOOKS,
  ROCK_LOOK_STYLES,
  ROCK_PRESETS,
  ROCK_STRIDE,
  applyRockPreset,
  checkRockStyle,
  createRocks,
  createRocksStandIn,
  packRocks,
} from "../src/index.ts";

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

function renderWgsl(group: THREE.Group, renderer: THREE.WebGPURenderer): string {
  const scene = new THREE.Scene();
  scene.add(group);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  const mesh = group.children.find((c) => c.name === "rocks-mesh") as THREE.Mesh;
  const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: THREE.Material;
    context: Record<string, unknown>;
    fragmentShader: string;
    build(): void;
  };
  b.scene = scene;
  b.camera = cam;
  b.material = mesh.material as THREE.Material;
  b.context = { material: mesh.material };
  b.build();
  return b.fragmentShader;
}

test("all 4 rock look styles validate with checkRockStyle", () => {
  for (const look of ROCK_LOOKS) {
    assert.deepEqual(checkRockStyle(ROCK_LOOK_STYLES[look]), [], look);
  }
  const bad = { ...ROCK_LOOK_STYLES.real, steps: 2, bands: 0, warm: Number.NaN };
  assert.ok(checkRockStyle(bad).length >= 3);
});

test("createRocks defaults to real look, exposes mutable style, applies desktop/phone presets, and matches stand-in WGSL", async () => {
  const renderer = makeMockRenderer();
  const instances = packRocks([{ x: 0, z: 0, species: 0 }], ALL_ROCK_SPECIES);
  const rocks = createRocks({ instances, species: ALL_ROCK_SPECIES, scans: false, look: "painterly" });
  const standIn = await createRocksStandIn({ instances: new Float32Array(0), species: ALL_ROCK_SPECIES, scans: false, look: "painterly" });

  assert.equal(rocks.look, "painterly");
  assert.deepEqual(rocks.style, ROCK_LOOK_STYLES.painterly);
  assert.equal(renderWgsl(rocks.object, renderer), renderWgsl(standIn.object, renderer));

  rocks.style.steps = 0.8;
  rocks.style.bands = 2;
  applyRockPreset(rocks, ROCK_PRESETS.phone);
  assert.equal(rocks.detail.rangeScale, ROCK_PRESETS.phone.detail.rangeScale);
  assert.equal(rocks.detail.densityScale, ROCK_PRESETS.phone.detail.densityScale);
  assert.equal(rocks.detail.lodDistance, ROCK_PRESETS.phone.detail.lodDistance);

  applyRockPreset(rocks, ROCK_PRESETS.desktop);
  assert.equal(rocks.detail.rangeScale, 1);

  standIn.dispose();
  rocks.dispose();

  const defaultRocks = createRocks({ instances: new Float32Array(ROCK_STRIDE), species: ALL_ROCK_SPECIES, scans: false });
  assert.equal(defaultRocks.look, "real");
  defaultRocks.dispose();
});
