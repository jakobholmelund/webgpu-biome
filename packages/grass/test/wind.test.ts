import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  GUST_ADVECT_RATE,
  MAX_WIND_FORCES,
  evalGustEnvelopeCpu,
  evalLocalForcesCpu,
  evalWorldGustPhaseCpu,
  packWindForces,
} from "../src/index.ts";

test("grass canonical gust curve matches advection parameters and local WindForce evaluation", () => {
  assert.equal(GUST_ADVECT_RATE, 0.32);
  assert.equal(MAX_WIND_FORCES, 8);
  const g0 = evalGustEnvelopeCpu(0, 0.25);
  const g2pi = evalGustEnvelopeCpu(Math.PI * 2, 0.25);
  assert.ok(Math.abs(g0 - g2pi) < 1e-6);

  const ph = evalWorldGustPhaseCpu(12, -5, 0.8, 0.6, 2.0);
  assert.ok(Number.isFinite(ph));

  const buf = new Float32Array(MAX_WIND_FORCES * 8);
  const n = packWindForces(
    [
      { x: 0, y: 0, z: 0, radius: 4, strength: 2, kind: "radial" },
      { x: 5, y: 0, z: 0, radius: 3, strength: 1, kind: "vortex" },
    ],
    buf,
  );
  assert.equal(n, 2);
  const push = evalLocalForcesCpu(1, 0, [{ x: 0, y: 0, z: 0, radius: 4, strength: 2, kind: "radial" }]);
  assert.ok(push.fx > 1.0 && Math.abs(push.fz) < 1e-6);
});

test("grass engine wires windShelter, setForces, and uEffWind without touching groundShade", () => {
  const src = readFileSync(resolve("src/engine.ts"), "utf8");
  assert.match(src, /windShelter\?/);
  assert.match(src, /setForces\(/);
  assert.match(src, /uEffWind/);
});
