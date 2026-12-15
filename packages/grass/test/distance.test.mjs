// Plain-number tests for the switchable distance techniques (src/distance.ts).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  DEFAULT_DISTANCE,
  frustumPlanesPad,
  hexTileWeights,
  inFrustumSphere,
  plantReach,
  PLANT_REACH_LUCK,
  isHorizonOccluded,
  resolveDistance,
} from "../src/distance.ts";

test("resolveDistance handles undefined, boolean, and partial overrides", () => {
  assert.deepEqual(resolveDistance(undefined), DEFAULT_DISTANCE);
  assert.deepEqual(resolveDistance(true), DEFAULT_DISTANCE);
  assert.deepEqual(resolveDistance(false), {
    frustumCull: false,
    horizonCull: false,
    grazingLod: false,
    horizonLod: false,
    hexGround: false,
    windSheen: false,
  });
  const custom = resolveDistance({ horizonLod: false, hexGround: false });
  assert.equal(custom.frustumCull, true);
  assert.equal(custom.horizonCull, true);
  assert.equal(custom.grazingLod, true);
  assert.equal(custom.horizonLod, false);
  assert.equal(custom.hexGround, false);
  assert.equal(custom.windSheen, true);
  const compat = resolveDistance({ clumpCards: false });
  assert.equal(compat.horizonLod, false);
});

test("inFrustumSphere never false-negatives against THREE.Frustum", () => {
  const projView = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const sphere = new THREE.Sphere();

  const cameras = [];
  for (const [fov, aspect, yaw, pitch, roll] of [
    [50, 1.6, 0.3, -0.2, 0],
    [35, 0.8, -1.7, -0.8, 0.15],
    [75, 2.1, 2.4, 0.25, -0.1],
  ]) {
    const cam = new THREE.PerspectiveCamera(fov, aspect, 0.05, 300);
    cam.position.set(12, 3.5, -8);
    cam.rotation.set(pitch, yaw, roll, "YXZ");
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    cameras.push(cam);
  }
  const ortho = new THREE.OrthographicCamera(-20, 20, 15, -15, 0.1, 120);
  ortho.position.set(-5, 25, 10);
  ortho.lookAt(0, 0, 0);
  ortho.updateProjectionMatrix();
  ortho.updateMatrixWorld();
  cameras.push(ortho);

  for (const cam of cameras) {
    projView.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projView);
    const [padX, padY] = frustumPlanesPad(projView.elements);

    let rejected = 0;
    let total = 0;
    for (let x = -60; x <= 60; x += 10) {
      for (let y = -4; y <= 12; y += 8) {
        for (let z = -60; z <= 60; z += 10) {
          const radius = 0.6;
          sphere.set(new THREE.Vector3(x, y, z), radius);
          const threeSays = frustum.intersectsSphere(sphere);
          const ours = inFrustumSphere(projView.elements, x, y, z, radius, padX, padY);
          if (threeSays) {
            assert.ok(ours, `false negative at (${x}, ${y}, ${z})`);
          }
          if (!ours) rejected++;
          total++;
        }
      }
    }
    assert.ok(rejected > total * 0.2, `expected frustum to reject off-screen spheres, rejected ${rejected}/${total}`);
  }
});

test("isHorizonOccluded keeps flat ground and ridge crests while culling behind hills", () => {
  const flat = () => 0;
  assert.equal(isHorizonOccluded(flat, 30, 0, 0, 0.4, 0, 1.7, 0), false);

  // Ridge of height 6 m along x = 20
  const ridge = (x) => 6 * Math.exp(-Math.pow((x - 20) / 5, 2));
  // Camera at x = 0, eye height 1.7 m looking toward +x:
  // Point on ridge crest (x = 20) is visible
  assert.equal(isHorizonOccluded(ridge, 20, ridge(20), 0, 0.3, 0, 1.7, 0), false);
  // Point in valley behind ridge (x = 45, ground ~0) is occluded by the 6 m ridge
  assert.equal(isHorizonOccluded(ridge, 45, ridge(45), 0, 0.3, 0, 1.7, 0), true);
  // Close point (< 4 m) is never occluded
  assert.equal(isHorizonOccluded(ridge, 3, ridge(3), 0, 0.3, 0, 1.7, 0), false);

  // Low camera (eye = 0.35 m) looking across a 0.8 m roll 4 m ahead (t ≈ 0.90)
  // occludes short turf behind the roll even when the valley floor is higher than camY - 0.05
  const roll = (x) => (x < 8 ? 0.8 * Math.exp(-Math.pow((x - 4) / 1.8, 2)) : 0.32);
  assert.equal(isHorizonOccluded(roll, 40, roll(40), 0, 0.02, 0, 0.35, 0, 0.16), true);
});

test("hexTileWeights produces continuous unit-sum weights and bounded norm", () => {
  for (let i = 0; i < 20; i++) {
    for (let j = 0; j < 20; j++) {
      const u = -3.7 + i * 0.37;
      const v = 1.1 + j * 0.41;
      const res = hexTileWeights(u, v);
      const sum = res.w[0] + res.w[1] + res.w[2];
      assert.ok(Math.abs(sum - 1) < 1e-6, `weights sum to ${sum}`);
      for (const w of res.w) assert.ok(w >= 0 && w <= 1, `weight out of range: ${w}`);
      const norm = Math.hypot(res.w[0], res.w[1], res.w[2]);
      assert.ok(res.normW >= 0.57735 - 1e-6 && res.normW <= 1.00001);
      assert.ok(Math.abs(norm / res.normW - 1) < 1e-5, `expected unit variance norm, got ${norm / res.normW}`);
    }
  }

  // Continuity across a triangle edge (fx == fy)
  const a = hexTileWeights(0.4999, 0.5);
  const b = hexTileWeights(0.5001, 0.5);
  // Dominant vertices v1=(0,0) and v3=(1,1) should match across the diagonal
  assert.ok(Math.abs(a.w[0] - b.w[0]) < 1e-3);
  assert.ok(Math.abs(a.w[2] - b.w[2]) < 1e-3);
});

test("plantReach bounds the tallest blade any plant of a species can grow, so leaning tips are never culled", async () => {
  const { GRASSES, MORE_TURF } = await import("../src/species.ts");
  // The compute pass's height factors at their most: plant luck and disorder 1.26, clump 1.25, seed stalk 1.2.
  assert.ok(Math.abs(PLANT_REACH_LUCK - 1.26 * 1.25 * 1.2) < 1e-12);
  for (const s of [...Object.values(GRASSES), ...Object.values(MORE_TURF ?? {})]) {
    const mown = s.tip === "cut" || s.tip === "square";
    const tallest = s.height * Math.max(1, s.patchTall ?? 1) * Math.max(1 + 0.5 * s.heightSpread, mown ? 1.8 : 0) * 1.26 * 1.25 * 1.2;
    assert.ok(plantReach(s) >= tallest - 1e-12, `${s.name}: reach ${plantReach(s)} under its tallest ${tallest}`);
    // The old cull allowed 1.25 of the mean height from half way up: it fell short for every species.
    assert.ok(plantReach(s) > s.height * 1.25, `${s.name}`);
  }
  // A mown leaf grows past the cut: up to 1.8 of the cut height.
  assert.ok(plantReach({ height: 0.01, heightSpread: 0.1, tip: "cut" }) >= 0.01 * 1.8 * PLANT_REACH_LUCK - 1e-12);
});

test("a plant just outside the picture whose seed stems lean into it is kept by a sphere of its reach round its root", () => {
  // Camera at the origin looking down -z; a tall rough plant 0.3 m beyond the left edge of the frustum, 10 m out.
  const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 1000);
  cam.updateMatrixWorld();
  const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
  const [padX, padY] = frustumPlanesPad(m);
  const halfW = Math.tan(THREE.MathUtils.degToRad(27.5)) * (16 / 9) * 10;
  const x = -halfW - 0.3;
  const s = { height: 0.5, heightSpread: 0.5 };
  assert.equal(inFrustumSphere(m, x, 0, -10, plantReach(s) + 0.06, padX, padY), true, "kept: its stems can reach into the picture");
  assert.equal(inFrustumSphere(m, x - 3, 0, -10, plantReach(s) + 0.06, padX, padY), false, "a plant well outside is still culled");
});

import { TILE, appendTiles, groundPlanes } from "../src/viewTiles.ts";

test("view tiles cover every potentially visible root, including steep slopes, roll, focus and clipped edges", () => {
  const count = 137, spacing = 0.0776, radius = 0.6;
  for (const [yaw, pitch, roll] of [[0, 0, 0], [1.4, -0.32, 0.3], [2.7, 0.43, -0.15], [0, -Math.PI / 2, 0], [-2, -1.02, 0]]) {
    const camera = new THREE.PerspectiveCamera(52, 1.6, 0.03, 1000);
    camera.position.set(-723.04, 8, 310.4);
    camera.rotation.set(pitch, yaw, roll, "YXZ");
    camera.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    const [padX, padY] = frustumPlanesPad(m);
    const { x: eyeX, z: eyeZ } = camera.position;
    const centerX = eyeX + 0.54, centerZ = eyeZ - 0.7, reach = 6;
    const planes = groundPlanes(m, padX, padY, radius);
    const runs = Array.from({ length: Math.ceil(count / TILE) ** 2 }, () => new THREE.Vector4());
    const n = appendTiles(runs, 0, 2, count, spacing, centerX, centerZ, { planes, eyeX, eyeZ, centerX, centerZ, reach });
    if (yaw === 0 && pitch === 0) assert.ok(n < runs.length, "reject some tiles behind the camera");
    const kept = new Uint8Array(count ** 2);
    for (const { x: layer, y: start, z: w, w: h } of runs.slice(0, n)) {
      assert.equal(layer, 2);
      assert.ok(start % count + w <= count && Math.floor(start / count) + h <= count);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) assert.equal(kept[start + j * count + i]++, 0);
    }
    const coord = (v, i, offset) => (Math.floor(v / spacing) - count / 2 + i + offset) * spacing;
    for (let cell = 0; cell < kept.length; cell++) {
      if (kept[cell]) continue;
      for (const f of [0, 0.5, 1]) {
        const x = coord(centerX, cell % count, f), z = coord(centerZ, Math.floor(cell / count), 1 - f);
        if (Math.hypot(x - centerX, z - centerZ) > reach) continue;
        assert.ok(Math.hypot(x - eyeX, z - eyeZ) >= 0.5);
        for (const y of [-80, 5, 7.9, 8, 9, 22, 100]) assert.ok(!inFrustumSphere(m, x, y, z, radius, padX, padY));
      }
    }
  }
});
