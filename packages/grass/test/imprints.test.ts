import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { positionWorld, vec4 } from "three/tsl";
import { MAX_IMPRINTS, createImprints } from "../src/imprints.ts";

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

function sampleWgsl(imprints: ReturnType<typeof createImprints>): string {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.colorNode = imprints.sample(positionWorld.xz);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  const scene = new THREE.Scene();
  scene.add(mesh);
  const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
    scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material; context: Record<string, unknown>; fragmentShader: string; build(): void;
  };
  b.scene = scene;
  b.camera = new THREE.PerspectiveCamera();
  b.material = mat;
  b.context.material = mat;
  b.build();
  mesh.geometry.dispose();
  mat.dispose();
  return b.fragmentShader;
}

test("imprints gate pressure, edge, wipe, and bare by reached = step(0, rawAge) so future stroke segments do not render prematurely", () => {
  const imprints = createImprints();
  const wgsl = sampleWgsl(imprints);
  assert.match(wgsl, /step\(\s*0\.0\s*,/, "gates unreached stroke portions with step(0.0, rawAge)");
  assert.match(wgsl, /max\(\s*0\.0\s*,/, "clamps age to >= 0");
});

test("imprints shared backing array updates at offset without allocating its own uniformArray", () => {
  const offset = 8;
  const values = Array.from({ length: offset + MAX_IMPRINTS * 3 }, () => new THREE.Vector4());
  const imprints = createImprints({ values, offset, row: () => vec4(0) as unknown as THREE.Node<"vec4"> });
  // Future stroke is skipped before `at`, active after `at`, and expires after duration + spring.
  imprints.set([
    { x: 1, z: 2, dx: 0.5, dz: 0, radius: 0.04, at: 5, duration: 1, pressure: 0.8, damage: 0 },
    { x: 3, z: 4, dx: 0, dz: 0.4, radius: 0.05, at: 2, duration: 0.5, pressure: 0.6, damage: 0.9 },
  ]);
  imprints.update(1, 0, true);
  assert.equal(values[offset].x, 0, "before any stroke starts, shared array stays untouched");
  imprints.update(3, 0, true);
  assert.equal(values[offset].x, 3, "started damaged stroke writes to shared offset");
  assert.equal(values[offset + 2].x, 1, "age = time - at");
  assert.equal(values[offset + 3].x, 0, "future stroke (at=5) not written at t=3");
  imprints.update(5.2, 0, true);
  assert.equal(values[offset].x, 1, "first stroke starts at t=5");
  assert.equal(values[offset + 3].x, 3, "damaged stroke persists");
  // After duration (1) + dry spring (1.1), undamaged stroke expires; damaged stroke stays.
  imprints.update(10, 0, true);
  assert.equal(values[offset].x, 3, "damaged stroke persists past expiry");
  assert.equal(values[offset + 2].x, 8);
});
