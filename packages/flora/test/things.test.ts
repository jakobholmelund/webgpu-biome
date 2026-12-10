import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  ALL_FLORA_SPECIES,
  FLORA_TRAIL_UP_DRY_S,
  FLORA_TRAIL_UP_WET_S,
  createFlora,
  evalFloraThingResponseCpu,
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

test("evalFloraThingResponseCpu parts around spheres, crushes flat footprints, clears keepSeen corridor, and keeps rigid archetypes stiff", () => {
  const push = evalFloraThingResponseCpu({
    plantX: 0.35,
    plantY: 0,
    plantZ: 0,
    plantRadius: 0.4,
    plantHeight: 0.7,
    archetype: "rosette",
    things: [{ x: 0, y: 0.1, z: 0, radius: 0.25, clear: 0.4 }],
  });
  assert.ok(push.bendX > 0.2, `expected +X parting bend away from ball, got ${push.bendX}`);
  assert.ok(push.clearScale < 1, `expected clearScale depression inside clear radius, got ${push.clearScale}`);

  const flatFoot = evalFloraThingResponseCpu({
    plantX: 0.1,
    plantY: 0,
    plantZ: 0,
    plantRadius: 0.25,
    plantHeight: 0.6,
    archetype: "cushion",
    things: [{ x: 0, y: 0, z: 0, radius: 0.3, flat: true }],
  });
  assert.ok(flatFoot.yScale < 0.55, `flat foot should crush cushion height (${flatFoot.yScale})`);

  const sight = evalFloraThingResponseCpu({
    plantX: 0,
    plantY: 0,
    plantZ: 3,
    plantRadius: 0.3,
    plantHeight: 0.9,
    archetype: "forb",
    things: [{ x: 0, y: 0.12, z: 0, radius: 0.12, keepSeen: true }],
    camX: 0,
    camY: 1.5,
    camZ: 6,
  });
  assert.ok(sight.yScale < 0.95, `keepSeen corridor should trim tall foreground plants (${sight.yScale})`);

  for (const rigid of ["deadwood", "bracket", "epiphyte"] as const) {
    const res = evalFloraThingResponseCpu({
      plantX: 0,
      plantY: 0,
      plantZ: 0,
      plantRadius: 0.5,
      plantHeight: 0.8,
      archetype: rigid,
      things: [{ x: 0, y: 0, z: 0, radius: 0.5, flat: true, clear: 1 }],
      stir: { x: 0, z: 0, dx: 1, dz: 1 },
    });
    assert.deepEqual(res, { bendX: 0, bendZ: 0, yScale: 1, clearScale: 1 }, `${rigid} must stay rigid`);
  }
});

test("trail recovery slows when wet and Flora setThings/setTrail/setStir/moved compile valid WGSL", () => {
  const dryMid = evalFloraThingResponseCpu({
    plantX: 1,
    plantY: 0,
    plantZ: 0.05,
    plantRadius: 0.25,
    plantHeight: 0.6,
    archetype: "rosette",
    things: [],
    trail: [
      { x: 0, z: 0, radius: 0.2, at: 0 },
      { x: 1.5, z: 0, radius: 0.2, at: 0 },
    ],
    timeS: FLORA_TRAIL_UP_DRY_S * 0.9,
    wetness: 0,
  });
  const wetMid = evalFloraThingResponseCpu({
    plantX: 1,
    plantY: 0,
    plantZ: 0.05,
    plantRadius: 0.25,
    plantHeight: 0.6,
    archetype: "rosette",
    things: [],
    trail: [
      { x: 0, z: 0, radius: 0.2, at: 0 },
      { x: 1.5, z: 0, radius: 0.2, at: 0 },
    ],
    timeS: FLORA_TRAIL_UP_DRY_S * 0.9,
    wetness: 1,
  });
  assert.ok(wetMid.yScale < dryMid.yScale && FLORA_TRAIL_UP_WET_S > FLORA_TRAIL_UP_DRY_S);

  const renderer = makeMockRenderer();
  const flora = createFlora({ instances: packFlora([{ x: 0, z: 0, species: 0 }], ALL_FLORA_SPECIES), species: ALL_FLORA_SPECIES, scans: false });
  flora.setThings([{ x: 0.2, y: 0.1, z: 0, radius: 0.2, keepSeen: true }]);
  flora.setTrail([
    { x: 0, z: 0, radius: 0.1, at: 1 },
    { x: 1, z: 0, radius: 0.1, at: 2 },
  ]);
  flora.setStir({ x: 0, z: 0, dx: 0.6, dz: 0.2 });

  const scene = new THREE.Scene();
  scene.add(flora.object);
  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  for (const child of flora.object.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    const b = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as {
      scene: THREE.Scene;
      camera: THREE.Camera;
      material: THREE.Material;
      context: Record<string, unknown>;
      vertexShader: string;
      build(): void;
    };
    b.scene = scene;
    b.camera = cam;
    b.material = mesh.material as THREE.Material;
    b.context = { material: mesh.material };
    b.build();
    assert.ok(b.vertexShader.length > 500);
    assert.ok(Object.keys(mesh.geometry.attributes).length <= 8);
    assert.ok((b.vertexShader.match(/var<storage/g) || []).length <= 8);
  }

  flora.moved();
  flora.dispose();
});
