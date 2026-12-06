import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as THREE from "three/webgpu";
import { snapOrthoShadowCamera } from "../src/index.ts";

// The shadow camera's basis must stay put while a real sun climbs: Couch Golf's sun reaches
// ~80° (Riviera, Torrey Pines), and a 90° turn of the texel grid in one frame is visible.
// Rule (as in the game before the split): up = +Y unless |+Y × sun| < 0.01, i.e. the sun
// is within ~0.57° of the zenith, then up = -Z.

const Y = new THREE.Vector3(0, 1, 0);
const NEG_Z = new THREE.Vector3(0, 0, -1);
const CONE_RAD = Math.asin(0.01); // ≈ 0.573°

function sunAt(y: number, azimuth: number): THREE.Vector3 {
  const h = Math.sqrt(Math.max(0, 1 - y * y));
  return new THREE.Vector3(h * Math.cos(azimuth), y, h * Math.sin(azimuth));
}

function sunFromZenith(angleRad: number, azimuth: number): THREE.Vector3 {
  return sunAt(Math.cos(angleRad), azimuth);
}

/** Camera basis lookAt produces for a camera on the sun side looking back along -sun. */
function expectedBasis(sun: THREE.Vector3, up: THREE.Vector3) {
  const z = sun.clone().normalize();
  const x = new THREE.Vector3().crossVectors(up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return { x, y, z };
}

function placedBasis(sun: THREE.Vector3) {
  const camera = new THREE.OrthographicCamera(-24, 24, 24, -24, 2, 172);
  snapOrthoShadowCamera({
    camera,
    sunDir: sun,
    focus: new THREE.Vector3(37.3, 4.1, -12.9),
    halfExtent: 24,
    resolution: 1024,
    distance: 85,
  });
  const x = new THREE.Vector3();
  const y = new THREE.Vector3();
  const z = new THREE.Vector3();
  camera.matrixWorld.extractBasis(x, y, z);
  return { camera, x, y, z };
}

function assertClose(actual: THREE.Vector3, expected: THREE.Vector3, what: string): void {
  const d = actual.distanceTo(expected);
  assert.ok(d < 1e-6, `${what}: got ${actual.toArray()} expected ${expected.toArray()} (|Δ|=${d})`);
}

describe("snapOrthoShadowCamera basis", () => {
  const azimuths = [0, 0.7, 2.1, Math.PI, 4.4];
  const ys = [0.5, 0.7, 0.85, 0.9, 0.94, 0.95, 0.96, 0.965, 0.97, 0.98, 0.99, 0.995, 0.999, 0.9995, 0.9999];

  it("keeps up = +Y for sun y from 0.5 to 0.9999 (no flip above ~74°)", () => {
    for (const az of azimuths) {
      for (const y of ys) {
        const sun = sunAt(y, az);
        const want = expectedBasis(sun, Y);
        const got = placedBasis(sun);
        assert.deepEqual(got.camera.up.toArray(), [0, 1, 0], `up at y=${y} az=${az}`);
        assertClose(got.x, want.x, `right at y=${y} az=${az}`);
        assertClose(got.y, want.y, `up axis at y=${y} az=${az}`);
        assertClose(got.z, want.z, `back axis at y=${y} az=${az}`);
      }
    }
  });

  it("turns the texel grid smoothly through the old 0.96 threshold", () => {
    for (const az of azimuths) {
      const below = placedBasis(sunAt(0.9599, az));
      const above = placedBasis(sunAt(0.9601, az));
      assert.ok(below.x.dot(above.x) > 0.9999, `right axis jumped at az=${az}`);
      assert.ok(below.y.dot(above.y) > 0.9999, `up axis jumped at az=${az}`);
    }
  });

  it("switches to up = -Z only inside the 0.57° zenith cone", () => {
    for (const az of azimuths) {
      for (const deg of [0.6, 0.65, 0.8, 1, 2]) {
        const sun = sunFromZenith(THREE.MathUtils.degToRad(deg), az);
        const got = placedBasis(sun);
        assert.deepEqual(got.camera.up.toArray(), [0, 1, 0], `${deg}° from zenith az=${az}`);
        assertClose(got.x, expectedBasis(sun, Y).x, `right at ${deg}° az=${az}`);
      }
      for (const rad of [0, CONE_RAD * 0.25, CONE_RAD * 0.5, CONE_RAD * 0.99]) {
        const sun = sunFromZenith(rad, az);
        const got = placedBasis(sun);
        assert.deepEqual(got.camera.up.toArray(), [0, 0, -1], `${THREE.MathUtils.radToDeg(rad)}° from zenith az=${az}`);
        const want = expectedBasis(sun, NEG_Z);
        assertClose(got.x, want.x, `right inside cone az=${az}`);
        assertClose(got.y, want.y, `up axis inside cone az=${az}`);
        assert.ok(got.camera.matrixWorld.elements.every(Number.isFinite));
      }
    }
  });
});
