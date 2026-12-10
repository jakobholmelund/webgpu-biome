import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  ALL_FLORA_SPECIES,
  FLORA_LOOKS,
  FLORA_LOOK_STYLES,
  FLORA_PRESETS,
  FLORA_STRIDE,
  applyFloraPreset,
  checkFloraStyle,
  createFlora,
  createFloraStandIn,
  packFlora,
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

function renderWgsl(group: THREE.Group, renderer: THREE.WebGPURenderer): Map<string, string> {
  const scene = new THREE.Scene();
  scene.add(group);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  const out = new Map<string, string>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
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
    out.set(mesh.name, b.fragmentShader);
  }
  return out;
}

test("all 4 flora look styles validate with checkFloraStyle", () => {
  for (const look of FLORA_LOOKS) {
    assert.deepEqual(checkFloraStyle(FLORA_LOOK_STYLES[look]), [], look);
  }
  const bad = { ...FLORA_LOOK_STYLES.real, wrap: -1, lobe: 2, bright: Number.NaN };
  assert.ok(checkFloraStyle(bad).length >= 3);
});

test("createFlora defaults to real look, exposes mutable style, applies desktop/phone presets, and matches stand-in WGSL", async () => {
  const renderer = makeMockRenderer();
  const instances = packFlora([{ x: 0, z: 0, species: 0 }], ALL_FLORA_SPECIES);
  const flora = createFlora({ instances, species: ALL_FLORA_SPECIES, scans: false, look: "sculpted" });
  const standIn = await createFloraStandIn({ instances: new Float32Array(0), species: ALL_FLORA_SPECIES, scans: false, look: "sculpted" });

  assert.equal(flora.look, "sculpted");
  assert.deepEqual(flora.style, FLORA_LOOK_STYLES.sculpted);
  const fWgsl = renderWgsl(flora.object, renderer);
  const sWgsl = renderWgsl(standIn.object, renderer);
  assert.equal(fWgsl.get("flora-cutout"), sWgsl.get("flora-cutout"));
  assert.equal(fWgsl.get("flora-solid"), sWgsl.get("flora-solid"));

  flora.style.lobe = 0.25;
  flora.style.steps = 0.7;
  applyFloraPreset(flora, FLORA_PRESETS.phone);
  assert.equal(flora.detail.rangeScale, FLORA_PRESETS.phone.detail.rangeScale);
  assert.equal(flora.detail.densityScale, FLORA_PRESETS.phone.detail.densityScale);
  assert.equal(flora.detail.lodDistance, FLORA_PRESETS.phone.detail.lodDistance);

  applyFloraPreset(flora, FLORA_PRESETS.desktop);
  assert.equal(flora.detail.rangeScale, 1);

  standIn.dispose();
  flora.dispose();

  const defaultFlora = createFlora({ instances: new Float32Array(FLORA_STRIDE), species: ALL_FLORA_SPECIES, scans: false });
  assert.equal(defaultFlora.look, "real");
  defaultFlora.dispose();
});
