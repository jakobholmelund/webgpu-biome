// The culler sees a camera inside a moving rig exactly as it sees an unparented camera at the same world
// pose, and it uses the camera's effective projection, so zoom changes the view and the screen scale
// (PROJECT_REVIEW.md, "Flora and rocks in a host camera rig").

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { cameraCullView } from "../src/engine.ts";

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
const sameVec = (a: THREE.Vector3, b: THREE.Vector3, what: string) => {
  close(a.x, b.x, `${what}.x`);
  close(a.y, b.y, `${what}.y`);
  close(a.z, b.z, `${what}.z`);
};

function rigCamera() {
  // A player rig 140 m from the origin, turned and tilted, with the camera at the rig's origin.
  const rig = new THREE.Group();
  rig.position.set(140, 12, -85);
  rig.rotation.set(-0.2, 1.1, 0.05);
  const head = new THREE.Group();
  head.position.set(0, 1.7, 0);
  rig.add(head);
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 2000);
  head.add(camera);
  // Move the rig after the last render: the culler must not read stale parent matrices.
  rig.updateMatrixWorld(true);
  rig.position.x += 3;
  return { rig, camera };
}

function unparentedTwin(camera: THREE.PerspectiveCamera) {
  camera.updateWorldMatrix(true, false);
  const twin = camera.clone();
  camera.matrixWorld.decompose(twin.position, twin.quaternion, twin.scale);
  twin.updateMatrixWorld(true);
  return twin;
}

test("a camera at the origin of a moved rig culls from its world pose", () => {
  const { rig, camera } = rigCamera();
  assert.equal(camera.position.length(), 0, "the camera's own position is the rig origin");
  const expected = new THREE.Vector3(0, 1.7, 0).applyEuler(rig.rotation).add(rig.position);
  const fromRig = cameraCullView(camera, 1080);
  const fromTwin = cameraCullView(unparentedTwin(camera), 1080);
  sameVec(fromRig.position, fromTwin.position, "position");
  sameVec(fromRig.forward, fromTwin.forward, "forward");
  sameVec(fromRig.right, fromTwin.right, "right");
  sameVec(fromRig.up, fromTwin.up, "up");
  sameVec(fromRig.position, expected, "includes the rig's latest move");
  close(fromRig.tanHalfY, fromTwin.tanHalfY, "tanHalfY");
  close(fromRig.pxPerMetreAt1m, fromTwin.pxPerMetreAt1m, "pxPerMetreAt1m");
});

test("zoom narrows the view and raises the screen scale", () => {
  const { camera } = rigCamera();
  const wide = cameraCullView(camera, 1080);
  close(wide.tanHalfY, Math.tan(THREE.MathUtils.degToRad(27.5)), "zoom 1 matches the field of view");
  close(wide.tanHalfX, wide.tanHalfY * camera.aspect, "aspect");

  camera.zoom = 4;
  camera.updateProjectionMatrix();
  const zoomed = cameraCullView(camera, 1080);
  close(zoomed.tanHalfY, wide.tanHalfY / 4, "tanHalfY at zoom 4");
  close(zoomed.tanHalfX, wide.tanHalfX / 4, "tanHalfX at zoom 4");
  close(zoomed.pxPerMetreAt1m, wide.pxPerMetreAt1m * 4, "screen scale at zoom 4");
  // The same holds parented or not.
  const twin = cameraCullView(unparentedTwin(camera), 1080);
  close(zoomed.tanHalfY, twin.tanHalfY, "parented zoom");
});
