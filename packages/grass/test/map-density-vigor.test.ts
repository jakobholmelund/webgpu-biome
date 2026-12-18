import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { clamp, float, positionWorld, sin, vec2, vec4 } from "three/tsl";
import { type MapSource, STARTER_SPECIES, cloneSpecies, createGrass, heightGrid, speciesMap } from "../src/index.ts";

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
  renderer.clear = () => {};
  renderer.copyTextureToTexture = () => {};
  return renderer;
}

const N = 9;
const terrain = { heights: new Float32Array(N * N), nx: N, nz: N, x0: -4, z0: -4, cell: 1 };

test("MapSource with optional density and vigor compiles all grass ground and compute shaders within WebGPU limits", () => {
  const renderer = makeMockRenderer();
  const capturedComputes: THREE.Node[] = [];
  renderer.compute = ((passes: THREE.Node | THREE.Node[]) => {
    for (const p of Array.isArray(passes) ? passes : [passes]) capturedComputes.push(p);
  }) as unknown as THREE.WebGPURenderer["compute"];
  renderer.render = (() => {}) as unknown as THREE.WebGPURenderer["render"];

  const species = cloneSpecies(STARTER_SPECIES.slice(0, 4));
  species[0].blooms = [{ flower: "buttercup", perM2: 12, cover: 0.4, site: 0, where: "drifts" }];
  const ids = new Uint8Array(N * N).map((_, i) => i % species.length);
  const baseMap = speciesMap({ ids, nx: N, nz: N, x0: -4, z0: -4, cell: 1 }, species.length);

  const continuousMap: MapSource = {
    bounds: baseMap.bounds,
    edgeReach: baseMap.edgeReach,
    sample(xz) {
      const s = baseMap.sample(xz);
      const density = clamp(float(0.5).add(sin(xz.x.mul(0.25)).mul(0.45)), float(0), float(1));
      const vigor = clamp(float(0.6).add(sin(xz.y.mul(0.3)).mul(0.35)), float(0), float(1));
      return { ...s, density, vigor };
    },
    dispose() {
      baseMap.dispose();
    },
  };

  const grass = createGrass({
    height: heightGrid(terrain),
    map: continuousMap,
    species,
  });

  // Compile groundColor fragment shader.
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.colorNode = vec4(grass.groundColor(vec2(positionWorld.x, positionWorld.z)), 1);
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  const scene = new THREE.Scene();
  scene.add(groundMesh);
  scene.add(grass.object);

  const cam = new THREE.PerspectiveCamera(50, 1.5, 0.1, 2000);
  cam.position.set(0, 2, 6);
  cam.lookAt(0, 0, 0);

  const gb = new THREE.WGSLNodeBuilder(groundMesh, renderer) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: THREE.Material;
    context: Record<string, unknown>;
    fragmentShader: string;
    build(): void;
  };
  gb.scene = scene;
  gb.camera = cam;
  gb.material = mat;
  gb.context.material = mat;
  gb.build();
  assert.ok(gb.fragmentShader.includes("sin("), "continuous density expression reaches ground shader");
  const gStor = (gb.fragmentShader.match(/var<storage/g) || []).length;
  const gTex = (gb.fragmentShader.match(/:\s*texture_\w+/g) || []).length;
  assert.ok(gStor <= 8, `ground fragment binds ${gStor} storage buffers (> 8 limit)`);
  assert.ok(gTex <= 16, `ground fragment binds ${gTex} textures (> 16 limit)`);

  // Trigger compute passes (blade placement + flower placement) and compile each to WGSL.
  grass.update(renderer, cam, 0.5);
  assert.ok(capturedComputes.length > 0, "grass.update queued compute passes");
  for (const [idx, comp] of [...new Set(capturedComputes)].entries()) {
    const cb = new THREE.WGSLNodeBuilder(null, renderer) as unknown as {
      compute: THREE.Node;
      computeShader: string;
      build(): void;
    };
    cb.compute = comp;
    cb.build();
    const stor = (cb.computeShader.match(/var<storage/g) || []).length;
    const tex = (cb.computeShader.match(/:\s*texture_\w+/g) || []).length;
    assert.ok(stor <= 8, `grass compute[${idx}] binds ${stor} storage buffers (> 8 limit)`);
    assert.ok(tex <= 16, `grass compute[${idx}] binds ${tex} textures (> 16 limit)`);
  }

  grass.dispose();
  mat.dispose();
  groundMesh.geometry.dispose();
});
