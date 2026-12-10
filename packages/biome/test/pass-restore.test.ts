// A reflection or shadow pass that throws leaves the host's render target, scene visibility, and detail
// settings as they were (PROJECT_REVIEW.md: scope temporary pass state so a failed pass restores the host's
// state). Biome also reads the camera's world pose, so a camera inside a moved rig gets the same passes as
// an unparented camera at the same place (the camera-rig finding).

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { BIOME_ECOLOGY_SPECS, type Biome, createBiome, solveRecipeBiome } from "../src/index.ts";

const pre = solveRecipeBiome(BIOME_ECOLOGY_SPECS.palmLagoon, { side: 120, seed: 1337 });

/** Enough of a WebGPURenderer for biome's CPU-side frame logic. `render` throws on the call numbered `failAt`. */
function stubRenderer(failAt = Infinity) {
  const hostTarget = { name: "host target" };
  let current: unknown = hostTarget;
  const renders: unknown[] = [];
  const base: Record<string, unknown> = {
    reversedDepthBuffer: true,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
    getRenderTarget: () => current,
    setRenderTarget: (t: unknown) => {
      current = t;
    },
    render: () => {
      renders.push(current);
      if (renders.length === failAt) throw new Error("device lost");
    },
  };
  const renderer = new Proxy(base, { get: (o, k) => (k in o ? o[k as string] : () => undefined) });
  return { renderer: renderer as unknown as THREE.WebGPURenderer, hostTarget, current: () => current, renders };
}

function lagoon(): Biome {
  const biome = createBiome({
    recipe: "palmLagoon",
    preSolved: { baseGrid: pre.grid, solved: pre.solved },
    detail: { modes: { post: "cinematic" } },
    scans: false,
  });
  new THREE.Scene().add(biome.object);
  return biome;
}

/** Where a camera sits 6 m above the lagoon's water, 40 m back from its centre, looking at it. */
function overWater(biome: Biome) {
  const w = biome.water!;
  const c = w.bounds.getCenter(new THREE.Vector3());
  return { at: new THREE.Vector3(c.x, w.level + 6, c.z + 40), look: new THREE.Vector3(c.x, w.level, c.z) };
}

function camera() {
  return new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 3000);
}

function hostState(biome: Biome) {
  return {
    trees: { ...biome.trees.detail },
    rocks: { ...biome.rocks.detail },
    grass: biome.grass.object.visible,
    flora: biome.flora.object.visible,
    water: biome.water!.mesh.visible,
  };
}

test("a reflection pass that throws restores the render target, visibility, and detail settings", () => {
  const biome = lagoon();
  try {
    assert.ok(biome.water?.hasSurface, "Palm Lagoon has water");
    const before = hostState(biome);
    const stub = stubRenderer(1);
    const cam = camera();
    const { at, look } = overWater(biome);
    cam.position.copy(at);
    cam.lookAt(look);
    assert.throws(() => biome.update(stub.renderer, cam, 1), /device lost/);
    assert.equal(stub.renders.length, 1);
    assert.notEqual(stub.renders[0], stub.hostTarget, "the reflection pass rendered into its own target");
    assert.equal(stub.current(), stub.hostTarget, "the host's render target is current again");
    assert.deepEqual(hostState(biome), before);
  } finally {
    biome.dispose();
  }
});

test("a shadow pass that throws restores the render target, visibility, and detail settings", () => {
  const biome = lagoon();
  try {
    biome.setDetail({ post: { planarReflections: false } });
    const before = hostState(biome);
    const stub = stubRenderer(1);
    const cam = camera();
    const { at, look } = overWater(biome);
    cam.position.copy(at);
    cam.lookAt(look);
    assert.throws(() => biome.update(stub.renderer, cam, 1), /device lost/);
    assert.notEqual(stub.renders[0], stub.hostTarget, "the shadow pass rendered into its own target");
    assert.equal(stub.current(), stub.hostTarget, "the host's render target is current again");
    assert.deepEqual(hostState(biome), before);
    // The next frame renders normally.
    const ok = stubRenderer();
    biome.update(ok.renderer, cam, 2);
    assert.equal(ok.current(), ok.hostTarget);
  } finally {
    biome.dispose();
  }
});

test("a camera inside a moved rig gets the same reflection as an unparented camera at the same pose", () => {
  const reflectionView = (place: (biome: Biome) => THREE.PerspectiveCamera) => {
    const biome = lagoon();
    try {
      const water = biome.water!;
      const seen: number[][] = [];
      const setReflection = water.setReflection.bind(water);
      water.setReflection = (tex, vp, on) => {
        if (on) seen.push([...vp.elements]);
        setReflection(tex, vp, on);
      };
      const stub = stubRenderer();
      biome.update(stub.renderer, place(biome), 1);
      assert.equal(seen.length, 1, "one reflection pass");
      return seen[0];
    } finally {
      biome.dispose();
    }
  };
  const plain = reflectionView((biome) => {
    const cam = camera();
    const { at, look } = overWater(biome);
    cam.position.copy(at);
    cam.lookAt(look);
    return cam;
  });
  const rigged = reflectionView((biome) => {
    // The camera sits at its rig's origin; the rig was moved after its matrices were last updated.
    const { at, look } = overWater(biome);
    const rig = new THREE.Group();
    const cam = camera();
    rig.add(cam);
    rig.updateMatrixWorld(true);
    rig.position.copy(at);
    rig.lookAt(look);
    rig.rotateY(Math.PI); // Object3D.lookAt points +Z at the target; a camera looks down -Z.
    return cam;
  });
  for (let i = 0; i < 16; i++) assert.ok(Math.abs(rigged[i] - plain[i]) < 1e-6, `reflection view-projection [${i}]: ${rigged[i]} vs ${plain[i]}`);
});

test("the reflection camera keeps the host camera's zoom", () => {
  const projectionY = (zoom: number) => {
    const biome = lagoon();
    try {
      const water = biome.water!;
      let vpY = 0;
      const setReflection = water.setReflection.bind(water);
      water.setReflection = (tex, vp, on) => {
        // Row 2 of the view-projection: its length is the vertical projection scale.
        if (on) vpY = Math.hypot(vp.elements[1], vp.elements[5], vp.elements[9]);
        setReflection(tex, vp, on);
      };
      const cam = camera();
      const { at, look } = overWater(biome);
      cam.position.copy(at);
      cam.lookAt(look);
      cam.zoom = zoom;
      cam.updateProjectionMatrix();
      biome.update(stubRenderer().renderer, cam, 1);
      return vpY;
    } finally {
      biome.dispose();
    }
  };
  const ratio = projectionY(3) / projectionY(1);
  assert.ok(Math.abs(ratio - 3) < 1e-6, `zoom 3 scales the reflection's projection by ${ratio}`);
});
