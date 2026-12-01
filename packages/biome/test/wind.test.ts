import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import {
  evalGustEnvelopeCpu as floraGustEnvelope,
  evalLocalForcesCpu as floraLocalForces,
  evalWorldGustPhaseCpu as floraGustPhase,
} from "webgpu-flora";
import {
  evalGustEnvelopeCpu as grassGustEnvelope,
  evalLocalForcesCpu as grassLocalForces,
  evalWorldGustPhaseCpu as grassGustPhase,
} from "webgpu-grass";
import {
  evalGustEnvelopeCpu as treesGustEnvelope,
  evalLocalForcesCpu as treesLocalForces,
  evalWorldGustPhaseCpu as treesGustPhase,
} from "webgpu-trees";
import { type WindForce, evalUnderstoryWindShelterCpu } from "../src/index.ts";

test("advected gust spectrum and local force field are bit-identical across flora, trees, and grass", () => {
  for (const [x, z, dx, dz, gp, seed] of [
    [0, 0, 1, 0, 0, 0],
    [14.3, -22.7, 0.8, 0.6, 4.15, 0.37],
    [-41.2, 19.5, -0.45, 0.89, 19.8, 0.81],
  ] as const) {
    const pFlora = floraGustPhase(x, z, dx, dz, gp);
    const pTrees = treesGustPhase(x, z, dx, dz, gp);
    const pGrass = grassGustPhase(x, z, dx, dz, gp);
    assert.ok(Math.abs(pFlora - pTrees) < 1e-12 && Math.abs(pFlora - pGrass) < 1e-12, "phase mismatch");

    const gFlora = floraGustEnvelope(pFlora, seed);
    const gTrees = treesGustEnvelope(pTrees, seed);
    const gGrass = grassGustEnvelope(pGrass, seed);
    assert.ok(Math.abs(gFlora - gTrees) < 1e-12 && Math.abs(gFlora - gGrass) < 1e-12, "gust envelope mismatch");
  }

  const forces: WindForce[] = [
    { x: 2, y: 0, z: -3, radius: 5, strength: 1.5, kind: "radial" },
    { x: 4, y: 0, z: -1, radius: 4, strength: 1.1, kind: "vortex" },
    { x: 0, y: 0, z: 0, radius: 6, strength: 0.9, kind: "directional", dirX: 0.6, dirZ: 0.8 },
  ];
  const fF = floraLocalForces(1.5, -1.5, forces);
  const fT = treesLocalForces(1.5, -1.5, forces);
  const fG = grassLocalForces(1.5, -1.5, forces);
  assert.ok(Math.abs(fF.fx - fT.fx) < 1e-12 && Math.abs(fF.fx - fG.fx) < 1e-12);
  assert.ok(Math.abs(fF.fz - fT.fz) < 1e-12 && Math.abs(fF.fz - fG.fz) < 1e-12);
});

test("biome wind shelter monotonically attenuates understory wind with canopy closure and leeward slope", () => {
  const openFlat = evalUnderstoryWindShelterCpu({
    canopyShelter: 0,
    slopeNormalX: 0,
    slopeNormalZ: 0,
    windDirX: 1,
    windDirZ: 0,
  });
  const closedFlat = evalUnderstoryWindShelterCpu({
    canopyShelter: 1,
    slopeNormalX: 0,
    slopeNormalZ: 0,
    windDirX: 1,
    windDirZ: 0,
  });
  assert.equal(openFlat, 1.0);
  assert.ok(closedFlat < 0.35 && closedFlat >= 0.22, `closed canopy shelter expected ~0.32, got ${closedFlat}`);

  const leeward = evalUnderstoryWindShelterCpu({
    canopyShelter: 0,
    slopeNormalX: 0.55,
    slopeNormalZ: 0,
    windDirX: 1,
    windDirZ: 0,
  });
  const windward = evalUnderstoryWindShelterCpu({
    canopyShelter: 0,
    slopeNormalX: -0.55,
    slopeNormalZ: 0,
    windDirX: 1,
    windDirZ: 0,
  });
  assert.ok(leeward < windward && leeward < 0.6, `leeward ${leeward} should be sheltered relative to windward ${windward}`);

  void THREE;
});
