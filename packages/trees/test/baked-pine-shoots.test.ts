import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { float } from "three/tsl";
import {
  ALL_SPECIES,
  createAtmosphere,
  createTrees,
  isBakedPineSpecies,
  scanLookOf,
} from "../src/index.ts";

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
  renderer.compute = () => {};
  renderer.render = () => {};
  return renderer;
}

const EXPECTED_PINES = [
  "Stone pine",
  "Aleppo pine",
  "Scots pine",
  "Monterey pine",
  "Torrey pine",
  "Canary Island pine",
  "Corsican pine",
  "Eastern white pine",
];

test("isBakedPineSpecies identifies the 8 pine tree species and excludes shrubs/broadleaves/conifer sprays/palms", () => {
  const matched = ALL_SPECIES.filter((sp) => isBakedPineSpecies(sp, scanLookOf(sp))).map((sp) => sp.name);
  assert.deepEqual(matched.sort(), [...EXPECTED_PINES].sort());
  for (const name of ["Gorse", "Oak", "Spruce", "Canary date palm", "Silver birch"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    assert.equal(isBakedPineSpecies(sp, scanLookOf(sp)), false, name);
  }
});

test("createTrees with bakedPineShoots covers all 8 pine species and mixed stands with zero leaked state", () => {
  const renderer = makeMockRenderer();
  const cam = new THREE.PerspectiveCamera(45, 1.5, 0.05, 500);
  cam.position.set(0, 7, 15);
  cam.lookAt(0, 7, 0);
  cam.updateMatrixWorld();

  // Disabled by default and in Classic.
  const stone = ALL_SPECIES.find((s) => s.name === "Stone pine")!;
  const classic = createTrees({
    trees: [{ x: 0, y: 0, z: 0, species: 0, seed: 17 }],
    species: [stone],
    look: "real",
    scans: false,
  });
  assert.equal(classic.bakedPineStats(), null);
  classic.dispose();

  // All 8 pines individually at approach distance.
  for (const name of EXPECTED_PINES) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const trees = createTrees({
      trees: [{ x: 0, y: 0, z: 0, species: 0, seed: 17, yaw: 0.4 }],
      species: [sp],
      growthModel: "seasonal",
      look: "real",
      scans: { bakedPineShoots: { cell: 128 } },
    });
    cam.position.set(0, sp.height * 0.65, sp.crownRadius + 4.5);
    cam.lookAt(0, sp.height * 0.65, 0);
    cam.updateMatrixWorld();
    trees.environment.sun.set(-0.6, 0.75, 0.3).normalize();
    trees.update(renderer, cam, 0.0);

    const s0 = trees.bakedPineStats();
    assert.ok(s0 !== null && s0.trees === 1 && s0.shoots > 0, `${name} should build shoots`);
    assert.ok(s0.activeClumps > 0 && s0.drawCalls > 0, `${name} should draw baked clumps up close`);

    // Wind stepping and dynamic sun update stay finite.
    trees.environment.wind.set(0.86, 0.51, 9);
    trees.environment.sun.set(0.5, 0.6, -0.5).normalize();
    trees.update(renderer, cam, 0.03);
    const sWind = trees.bakedPineStats()!;
    assert.ok(Number.isFinite(sWind.triangles) && sWind.triangles > 0, `${name} wind stats finite`);

    // Far distance culls all clumps to 0 draw calls.
    cam.position.set(0, 15, 250);
    cam.lookAt(0, 8, 0);
    cam.updateMatrixWorld();
    trees.update(renderer, cam, 0.06);
    const sFar = trees.bakedPineStats()!;
    assert.equal(sFar.activeClumps, 0, `${name} far camera should cull clumps`);
    assert.equal(sFar.drawCalls, 0, `${name} far camera should emit 0 draw calls`);

    trees.dispose();
  }

  // Mixed stand: Stone, Scots, Oak, Spruce, Gorse together.
  const mixSpecies = ["Stone pine", "Scots pine", "Oak", "Spruce", "Gorse"].map(
    (name) => ALL_SPECIES.find((s) => s.name === name)!,
  );
  const mixed = createTrees({
    trees: mixSpecies.map((_, i) => ({ x: (i - 2) * 12, y: 0, z: 0, species: i, seed: 11 + i })),
    species: mixSpecies,
    growthModel: "seasonal",
    look: "real",
    scans: { bakedPineShoots: { cell: 128 } },
  });
  cam.position.set(-18, 8, 12);
  cam.lookAt(-18, 8, 0);
  cam.updateMatrixWorld();
  mixed.update(renderer, cam, 0.0);
  const msBoth = mixed.bakedPineStats()!;
  assert.equal(msBoth.trees, 2, "only Stone + Scots pine participate in baked pine batching");
  assert.equal(msBoth.activeTrees, 2, "both close pines are active from between them");
  assert.ok(msBoth.drawCalls > 0 && msBoth.drawCalls <= 14, `2 active species <= 14 draw calls, got ${msBoth.drawCalls}`);

  // Facing outward from Stone pine (x=-24, crownRadius=11.5) away from Scots pine
  // (x=-12, crownRadius=9.2, lean + shoot margin to ~-22.3) keeps Scots behind x=-25.
  cam.position.set(-25, 10, 0);
  cam.lookAt(-37, 10, 0);
  cam.updateMatrixWorld();
  mixed.update(renderer, cam, 0.01);
  const msOne = mixed.bakedPineStats()!;
  assert.ok(msOne.activeTrees === 1 && msOne.drawCalls <= 7, `1 active species <= 7 draw calls, got ${msOne.drawCalls} (active=${msOne.activeTrees})`);

  mixed.show.leaves = false;
  mixed.update(renderer, cam, 0.02);
  const bakedGroup = mixed.object.getObjectByName("trees-baked-pines");
  assert.equal(bakedGroup?.visible, false, "show.leaves=false hides baked pines");

  mixed.show.leaves = true;
  mixed.setShadowPass(true);
  assert.equal(bakedGroup?.visible, false, "setShadowPass(true) hides baked pines so far/mid cards cast full canopy shadow");
  mixed.update(renderer, cam, 0.03);
  assert.equal(bakedGroup?.visible, false, "update during active shadow pass keeps baked pines hidden");
  mixed.setShadowPass(false);
  mixed.update(renderer, cam, 0.04);
  assert.equal(bakedGroup?.visible, true, "setShadowPass(false) restores baked pines visibility");

  mixed.dispose();
});

test("bakedPineShoots supports weather snow/wetness, chromatic tints, sun/shade tints, and shadow-pass WGSL within WebGPU limits", () => {
  const renderer = makeMockRenderer();
  const mixSpecies = ["Stone pine", "Torrey pine", "Corsican pine", "Oak", "Spruce"].map(
    (name) => ALL_SPECIES.find((s) => s.name === name)!,
  );
  const cam = new THREE.PerspectiveCamera(45, 1.5, 0.1, 2000);
  cam.position.set(0, 8, 16);
  cam.lookAt(0, 8, 0);
  cam.updateMatrixWorld();

  for (const withAir of [false, true]) {
    const atm = withAir ? createAtmosphere() : null;
    const t = createTrees({
      trees: mixSpecies.map((_, i) => ({ x: (i - 2) * 10, y: 0, z: 0, species: i, seed: 17 })),
      species: mixSpecies,
      growthModel: "seasonal",
      look: "real",
      tints: new Float32Array([0.82, 0.96, 1.12, 1.15, 0.92, 0.78, 0.95, 1.02, 0.90, 1, 1, 1, 1, 1, 1]),
      scans: { bakedPineShoots: { cell: 128 } },
      world: atm ? { air: atm.air, ground: (xz) => xz.x.mul(0.1), sun: () => float(0.85) } : undefined,
    });
    const scene = new THREE.Scene();
    if (!withAir) scene.fog = new THREE.Fog(0xb9cfe0, 100, 700);
    scene.add(t.object);
    t.environment.snow = 0.85;
    t.environment.wetness = 0.5;
    t.environment.sunTint.set(1.08, 0.78, 0.54);
    t.environment.shadeTint.set(0.32, 0.42, 0.62);
    t.update(renderer, cam, 0.0);

    const visited: THREE.Mesh[] = [];
    t.object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh && !child.name.includes("impostor")) {
        visited.push(child as THREE.Mesh);
      }
    });
    assert.ok(visited.some((m) => m.name.startsWith("trees-baked-pine-near-")));
    assert.ok(visited.some((m) => m.name.startsWith("trees-baked-pine-cards-")));
    assert.ok(visited.some((m) => m.name.startsWith("trees-baked-pine-sticks-")));

    for (const mesh of visited) {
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
      const vAttrs = Object.keys(mesh.geometry.attributes).length;
      assert.ok(vAttrs <= 8, `(air=${withAir}) ${mesh.name} binds ${vAttrs} vertex attributes (> 8)`);
      const vStor = (b.vertexShader.match(/var<storage/g) || []).length;
      const fStor = (b.fragmentShader.match(/var<storage/g) || []).length;
      assert.ok(vStor <= 8, `(air=${withAir}) ${mesh.name} vertex binds ${vStor} storage buffers (> 8)`);
      assert.ok(fStor <= 8, `(air=${withAir}) ${mesh.name} fragment binds ${fStor} storage buffers (> 8)`);
      if (mesh.name.startsWith("trees-baked-pine-near-")) {
        assert.match(b.vertexShader, /vBakedTreeTint/, "near pine shoots pass chromatic per-tree tint");
      }
    }

    t.dispose();
    atm?.dispose();
  }
});
