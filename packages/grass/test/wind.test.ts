import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  GUST_ADVECT_RATE,
  MAX_WIND_FORCES,
  evalGustEnvelopeCpu,
  evalGustLightCpu,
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

test("evalGustLightCpu is zero-mean at 0.45, silent when calm or mown, and reads under both low and high sun", () => {
  const base = { leanK: 1.0, windDirX: -1, windDirZ: 0, windSpeed: 6, sunX: 0.7, sunY: 0.22, sunZ: 0.67, viewX: 0, viewY: 0.2, viewZ: 1, sheen: 0.8 };
  assert.equal(evalGustLightCpu({ ...base, gust: 0.45 }), 0);
  assert.equal(evalGustLightCpu({ ...base, gust: 0.9, windSpeed: 0 }), 0);
  assert.equal(evalGustLightCpu({ ...base, gust: 0.9, leanK: 0 }), 0);
  assert.equal(evalGustLightCpu({ ...base, gust: 0.9, strength: 0 }), 0);
  const lowCrest = evalGustLightCpu({ ...base, gust: 0.95 });
  const lowTrough = evalGustLightCpu({ ...base, gust: 0.05 });
  assert.ok(lowCrest - lowTrough > 0.2, `low-sun gust swing (${lowCrest} vs ${lowTrough})`);
  const crossCrest = evalGustLightCpu({ ...base, windDirX: -0.67, windDirZ: 0.7, gust: 0.95 });
  const crossTrough = evalGustLightCpu({ ...base, windDirX: -0.67, windDirZ: 0.7, gust: 0.05 });
  assert.ok(crossCrest - crossTrough > 0.1, `cross-wind gust swing (${crossCrest} vs ${crossTrough})`);
  const highCrest = evalGustLightCpu({ ...base, sunX: 0.2, sunY: 0.95, sunZ: 0.2, gust: 0.95 });
  const highTrough = evalGustLightCpu({ ...base, sunX: 0.2, sunY: 0.95, sunZ: 0.2, gust: 0.05 });
  assert.ok(highCrest > 0.05 && highTrough < -0.05, `high-sun gust swing (${highCrest} vs ${highTrough})`);
  // Anti-solar view (`viewDir == -sunDir`) must stay finite (zero-length half-vector guard).
  const antiSolar = evalGustLightCpu({ ...base, viewX: -base.sunX, viewY: -base.sunY, viewZ: -base.sunZ, gust: 0.9 });
  assert.ok(Number.isFinite(antiSolar), `anti-solar gust light must be finite, got ${antiSolar}`);
});

test("grass engine wires windShelter, setForces, and uEffWind without touching groundShade", () => {
  const src = readFileSync(resolve("src/engine.ts"), "utf8");
  assert.match(src, /windShelter\?/);
  assert.match(src, /farCanopy = forHost \? float\(0\)/);
  assert.match(src, /farSun = farCanopy\.mul\(sunlit\)\.toConst\(\)/);
  assert.match(src, /uHostGround\.value = 1/);
  assert.match(src, /uGustLight\.value = .* \* uSunDirect\.value/);
  assert.match(src, /uGustLight\.mul\(gate\)/);
  assert.match(src, /uGustLight\.mul\(leafSun\)/);
  assert.match(src, /wildFarT = .*\.mul\(leafSun\)/);
  assert.match(src, /const lit = litUpCpu\(\)/);
  const windSrc = readFileSync(resolve("src/wind.ts"), "utf8");
  const gpuBlock = windSrc.slice(windSrc.indexOf("export const evalGustLightGpu"));
  assert.match(gpuBlock, /max\(length\(hRaw\)/);
  assert.doesNotMatch(gpuBlock, /\bpow\(/, "evalGustLightGpu should avoid transcendental pow() on hot pixel path");
  assert.match(src, /setForces\(/);
  assert.match(src, /uEffWind/);
});
