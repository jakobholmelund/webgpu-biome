import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  DEFAULT_ATMOSPHERE,
  STARTER_SPECIES,
  checkAtmosphere,
  createAtmosphere,
  createTrees,
  evalAerialPerspective,
  evalSkyScattering,
} from "../src/index.ts";

test("checkAtmosphere validates defaults and rejects invalid values", () => {
  assert.deepEqual(checkAtmosphere(DEFAULT_ATMOSPHERE), []);
  assert.ok(checkAtmosphere({ ...DEFAULT_ATMOSPHERE, turbidity: 50 }).length > 0);
  assert.ok(checkAtmosphere({ ...DEFAULT_ATMOSPHERE, rayleigh: Number.NaN }).length > 0);
});

test("evalSkyScattering produces blue zenith at noon and warm horizon at sunset", () => {
  const noonSun: [number, number, number] = [0.2, 0.85, 0.48];
  const zenith = evalSkyScattering([0, 1, 0], noonSun);
  assert.ok(zenith[2] > zenith[1] && zenith[1] > zenith[0], `noon zenith should be blue-dominant: ${zenith}`);

  const sunsetSun: [number, number, number] = [0.996, 0.08, 0];
  const towardSunset = evalSkyScattering([0.99, 0.08, 0], sunsetSun);
  assert.ok(towardSunset[0] > towardSunset[2], `low-sun horizon should warm toward red: ${towardSunset}`);
});

test("evalAerialPerspective increases in-scattering with distance and decreases with altitude", () => {
  const sun: [number, number, number] = [0.4, 0.75, 0.52];
  const dark: [number, number, number] = [0.04, 0.06, 0.03];
  const c0 = evalAerialPerspective(dark, [0, 2, 0], [0, 2, 0], sun);
  assert.deepEqual(c0, dark);

  const cNear = evalAerialPerspective(dark, [0, 2, 0], [0, 2, -200], sun);
  const cFar = evalAerialPerspective(dark, [0, 2, 0], [0, 2, -2000], sun);
  assert.ok(cFar[2] > cNear[2] && cNear[2] > dark[2], "haze blue grows with distance");

  const cValley = evalAerialPerspective(dark, [0, 2, 0], [0, 2, -1200], sun);
  const cHigh = evalAerialPerspective(dark, [0, 800, 0], [0, 800, -1200], sun);
  assert.ok(cValley[2] > cHigh[2], "lower elevation has denser exponential haze");
});

test("createAtmosphere integrates cleanly with createTrees world.air and disables scene fog", () => {
  const atm = createAtmosphere();
  atm.update(new THREE.Vector3(0.4, 0.8, 0.3).normalize());
  const sky = atm.makeSkyMesh();
  assert.equal(sky.name, "atmosphere-sky");

  const made = createTrees({
    trees: [{ x: 0, y: 0, z: 0, species: 0 }],
    species: [STARTER_SPECIES[0]],
    scans: false,
    world: { air: atm.air },
  });
  made.object.traverse((o) => {
    const m = (o as { material?: { fog: boolean } }).material;
    if (m) assert.equal(m.fog, false);
  });
  made.dispose();
  (sky.material as THREE.Material).dispose();
  sky.geometry.dispose();
  atm.dispose();
});
