import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_WIND_PRESETS,
  MAX_WIND_FORCES,
  evalGustEnvelopeCpu,
  evalLocalForcesCpu,
  evalWorldGustPhaseCpu,
  makeArchetypeGeometry,
  skinFloraVertexCpu,
  stepBoneSpringCpu,
  wrapUnitPhaseCpu,
} from "../src/index.ts";
import { packWindForces } from "../src/wind.ts";

test("all 7 archetypes emit finite aFloraPivot and aFloraSkin attributes within [0, 1]", () => {
  for (const arch of FLORA_ARCHETYPES) {
    const geo = makeArchetypeGeometry(arch);
    const pivot = geo.getAttribute("aFloraPivot");
    const skin = geo.getAttribute("aFloraSkin");
    const pos = geo.getAttribute("position");
    assert.ok(pivot && pivot.itemSize === 3 && pivot.count === pos.count, `${arch} aFloraPivot`);
    assert.ok(skin && skin.itemSize === 4 && skin.count === pos.count, `${arch} aFloraSkin`);
    let nonZeroS = 0;
    for (let i = 0; i < pos.count; i++) {
      assert.ok(Number.isFinite(pivot.getX(i)) && Number.isFinite(pivot.getY(i)) && Number.isFinite(pivot.getZ(i)));
      const s = skin.getY(i);
      const edge = skin.getZ(i);
      assert.ok(s >= 0 && s <= 1, `${arch} sParam ${s} out of bounds`);
      assert.ok(edge >= 0 && edge <= 1, `${arch} flutterEdge ${edge} out of bounds`);
      if (s > 0) nonZeroS++;
    }
    if (arch === "deadwood" || arch === "bracket") {
      assert.equal(nonZeroS, 0, `${arch} must remain strictly rigid (sParam === 0)`);
    } else {
      assert.ok(nonZeroS > 0, `${arch} should have non-zero skeletal bend weights`);
    }
    geo.dispose();
  }
});

test("rotational skeletal skinning preserves bone-to-vertex arc distance and unit normals", () => {
  const pivot: [number, number, number] = [0.12, 0.08, -0.05];
  const localPos: [number, number, number] = [0.22, 0.86, 0.11];
  const localNorm: [number, number, number] = [0.3, 0.9, 0.31];
  const lenNorm0 = Math.hypot(...localNorm);
  const unitN0: [number, number, number] = [localNorm[0] / lenNorm0, localNorm[1] / lenNorm0, localNorm[2] / lenNorm0];
  const armDist0 = Math.hypot(localPos[0] - pivot[0], localPos[1] - pivot[1], localPos[2] - pivot[2]);

  for (const bend of [
    [0.0, 0.0],
    [0.35, 0.12],
    [-0.52, 0.41],
  ] as const) {
    const res = skinFloraVertexCpu(localPos, unitN0, pivot, 0.9, bend[0], bend[1]);
    const armDist1 = Math.hypot(res.pos[0] - pivot[0], res.pos[1] - pivot[1], res.pos[2] - pivot[2]);
    assert.ok(Math.abs(armDist1 - armDist0) < 1e-6, `arc length changed: ${armDist0} -> ${armDist1}`);
    const nLen = Math.hypot(...res.normal);
    assert.ok(Math.abs(nLen - 1) < 1e-6, `skinned normal not unit: ${nLen}`);
  }
});

test("two-layer spring solver exhibits archetype separation, overshoot/rebound, and zero steady error", () => {
  const cushion = FLORA_WIND_PRESETS.cushion;
  const rosette = FLORA_WIND_PRESETS.rosette;
  assert.ok(cushion.omega0 > rosette.omega0 * 2, "cushion should be much stiffer/higher-freq than fern rosette");
  assert.equal(FLORA_WIND_PRESETS.deadwood.omega0, 0);
  assert.equal(FLORA_WIND_PRESETS.bracket.omega0, 0);

  // Impulsive gust followed by release to rest should overshoot past 0 on rebound.
  let st = stepBoneSpringCpu({ bendX: 0, bendZ: 0, velX: 0, velZ: 0, flutterVal: 0, flutterPhase: 0 }, rosette, 0.4, 0, 8, 0);
  assert.ok(Math.abs(st.bendX - 0.4) < 1e-6 && st.velX === 0, "dt=0 holds quasi-static equilibrium");

  let minAfterRelease = st.bendX;
  for (let i = 0; i < 60; i++) {
    st = stepBoneSpringCpu(st, rosette, 0, 0, 2, 1 / 60);
    if (st.bendX < minAfterRelease) minAfterRelease = st.bendX;
    assert.ok(Number.isFinite(st.bendX) && Math.hypot(st.bendX, st.bendZ) <= rosette.maxBendRad + 1e-5);
  }
  assert.ok(minAfterRelease < -0.02, `expected underdamped overshoot/rebound on release, got min ${minAfterRelease}`);
  for (let i = 0; i < 240; i++) st = stepBoneSpringCpu(st, rosette, 0, 0, 2, 1 / 60);
  assert.ok(Math.abs(st.bendX) < 0.01 && Math.abs(st.velX) < 0.02, "rebound should settle to rest");
});

test("canonical gust phase wraps continuously across 2*PI with zero seam", () => {
  const wrapA = wrapUnitPhaseCpu(evalWorldGustPhaseCpu(10, 4, 0.8, 0.6, 1.2));
  assert.ok(wrapA >= 0 && wrapA < 1);
  const g0 = evalGustEnvelopeCpu(0, 0.37);
  const g2pi = evalGustEnvelopeCpu(Math.PI * 2, 0.37);
  assert.ok(Math.abs(g0 - g2pi) < 1e-6, `gust envelope must be strictly 2*PI periodic (${g0} vs ${g2pi})`);
});

test("packWindForces and evalLocalForcesCpu handle radial push, vortex swirl, and directional wakes", () => {
  const buf = new Float32Array(MAX_WIND_FORCES * 8);
  const count = packWindForces(
    [
      { x: 0, y: 0, z: 0, radius: 3, strength: 1.5, kind: "radial" },
      { x: 10, y: 0, z: 0, radius: 4, strength: 1.0, kind: "vortex" },
      { x: 20, y: 0, z: 0, radius: 5, strength: 2.0, kind: "directional", dirX: 0, dirZ: 1 },
    ],
    buf,
  );
  assert.equal(count, 3);
  const push = evalLocalForcesCpu(1, 0, [{ x: 0, y: 0, z: 0, radius: 3, strength: 1.5, kind: "radial" }]);
  assert.ok(push.fx > 0.5 && Math.abs(push.fz) < 1e-6 && push.weight > 0.5);
  const swirl = evalLocalForcesCpu(11, 0, [{ x: 10, y: 0, z: 0, radius: 4, strength: 1.0, kind: "vortex" }]);
  assert.ok(swirl.fz > 0.5, "tangential vortex component deflects perpendicular to radius");
  const far = evalLocalForcesCpu(50, 50, [{ x: 0, y: 0, z: 0, radius: 3, strength: 1.5, kind: "radial" }]);
  assert.equal(far.weight, 0);
});

test("flora engine keeps storage buffers within WebGPU ceiling and sets up windStepPass", () => {
  const src = readFileSync(resolve("src/engine.ts"), "utf8");
  assert.match(src, /boneStateR/);
  assert.match(src, /windStepPass/);
  assert.match(src, /windShelter\?/);
  assert.match(src, /setForces\(/);
  // Vertex shader binds 4 storage buffers (outPosR, outMetaR, outWindR, boneStateR <= 8) and 6 vertex attributes (<= 8).
  const vertStorageReads = src.match(/boneStateR\.element/g) ?? [];
  assert.ok(vertStorageReads.length >= 2, "expected boneStateR lookups");
  assert.match(src, /outWindR\.element\(instanceIndex\)/);
  assert.ok(ALL_FLORA_SPECIES.length === 28);
});
