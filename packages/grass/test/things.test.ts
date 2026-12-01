// Plain-number tests for two-stage fine-blade sphere avoidance (src/things.ts).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BladeThingInput,
  bladePadRadius,
  evalBladeSpine,
  pointSegmentDist,
  segmentSphereEntry,
  solveBladeThings,
} from "../src/things.ts";

function makePrng(seed = 0x517cc1b7) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NEAR_RINGS = [0, 0.19, 0.38, 0.57, 0.76, 1];
const PEAK_RINGS = [0, 0.34, 0.76, 1];

test("segmentSphereEntry finds exact first entry and handles inside/miss cases", () => {
  const c = { x: 0, y: 0, z: 0, r: 1 };
  assert.equal(segmentSphereEntry({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 2 }, c, 1), 0);
  const hit = segmentSphereEntry({ x: 0, y: 0, z: -2 }, { x: 0, y: 0, z: 2 }, c, 1);
  assert.ok(hit > 0.245 && hit <= 0.25, `expected ~0.24875, got ${hit}`);
  assert.equal(segmentSphereEntry({ x: 0, y: 0, z: -2 }, { x: 0, y: 0, z: -1.1 }, c, 1), 1);
  assert.equal(segmentSphereEntry({ x: 2, y: 0, z: -2 }, { x: 2, y: 0, z: 2 }, c, 1), 1);
});

test("no fine blade segment enters any spherical thing across stands 3 cm to 25 cm and ball heights r..12 cm", () => {
  const rnd = makePrng(42);
  const ballRadius = 0.021335;
  let checked = 0;
  let trimmedCount = 0;
  let deflectedCount = 0;
  let minEdgeClearance = Infinity;

  for (const ringYs of [PEAK_RINGS, NEAR_RINGS]) {
    const folded = ringYs.length === 6;
    for (let k = 0; k < 4000; k++) {
      const standH = 0.03 + rnd() * 0.22;
      const mown = rnd() < 0.35 ? 1 : 0;
      const stem = mown ? 0 : rnd() < 0.15 ? 1 : 0;
      const tall = standH * (0.75 + rnd() * 0.45);
      const bladeTall = mown
        ? tall * (0.85 + rnd() * 0.95)
        : tall * (0.55 + rnd() * 0.95) * (rnd() < 0.2 ? 1.2 : 1);
      const sink0 = Math.min(0.03, bladeTall * 0.4);
      const width = (0.0004 + rnd() * 0.0025) * 0.5;
      const hasSeed = !mown && !stem && rnd() < 0.2;
      const bladePad = bladePadRadius(width, hasSeed ? 1.9 : 1, Math.tan(0.5), folded);

      const centerY = ballRadius + rnd() * (0.12 - ballRadius);
      const distR = rnd() * (bladeTall + ballRadius + 0.06);
      const ang = rnd() * Math.PI * 2;
      const footX = Math.cos(ang) * distR;
      const footZ = Math.sin(ang) * distR;

      const windMag = rnd() * 1.4;
      const windAng = rnd() * Math.PI * 2;
      const ownMag = rnd() * 0.55;
      const ownAng = rnd() * Math.PI * 2;
      const leanX = Math.cos(windAng) * windMag + Math.cos(ownAng) * ownMag;
      const leanZ = Math.sin(windAng) * windMag + Math.sin(ownAng) * ownMag;

      const input: BladeThingInput = {
        footX,
        footY: 0,
        footZ,
        tall,
        bladeTall,
        sink0,
        leanX,
        leanZ,
        droop: rnd() * 1.6,
        stem,
        mown,
        mownTopU: mown ? 0.88 + rnd() * 0.1 : ringYs[ringYs.length - 2],
        ringYs,
        bladePad,
        spheres: [{ x: 0, y: centerY, z: 0, r: ballRadius }],
      };

      const solved = solveBladeThings(input);
      checked++;
      if (Math.hypot(solved.leanX - input.leanX, solved.leanZ - input.leanZ) > 1e-6) deflectedCount++;
      if (solved.thingCut < 0.9999) trimmedCount++;

      if (solved.thingCut <= 1e-4) continue;

      const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ));
      const halfMax = bladePad - 0.0022;
      for (let j = 0; j < pts.length - 1; j++) {
        const dSeg = pointSegmentDist(pts[j], pts[j + 1], input.spheres[0]);
        const surfaceClearance = dSeg - halfMax - ballRadius;
        if (surfaceClearance < minEdgeClearance) minEdgeClearance = surfaceClearance;
        assert.ok(
          surfaceClearance > 0,
          `blade k=${k} (folded=${folded}, mown=${mown}, bladeTall=${bladeTall.toFixed(4)}) seg ${j} penetrated sphere: seg=${dSeg.toFixed(5)} half=${halfMax.toFixed(5)} r=${ballRadius}`,
        );
      }
    }
  }

  assert.equal(checked, 8000);
  assert.ok(deflectedCount > 100, `expected Stage 1 to deflect glancing blades, got ${deflectedCount}`);
  assert.ok(trimmedCount > 100, `expected Stage 2 to trim blocking blades, got ${trimmedCount}`);
  assert.ok(minEdgeClearance > 0.001, `expected >1mm minimum surface clearance, got ${minEdgeClearance}`);
});

test("blades clear of spheres remain bit-for-bit untouched", () => {
  const input: BladeThingInput = {
    footX: 0.35,
    footY: 0,
    footZ: 0.12,
    tall: 0.1,
    bladeTall: 0.14,
    sink0: 0.03,
    leanX: 0.4,
    leanZ: -0.2,
    droop: 1.2,
    stem: 0,
    mown: 0,
    mownTopU: 0.76,
    ringYs: NEAR_RINGS,
    bladePad: 0.0032,
    spheres: [{ x: 0, y: 0.076335, z: 0, r: 0.021335 }],
  };
  const solved = solveBladeThings(input);
  assert.equal(solved.leanX, input.leanX);
  assert.equal(solved.leanZ, input.leanZ);
  assert.equal(solved.thingCut, 1);
});

test("blades rooted near a sphere that lean away or miss cleanly remain untouched", () => {
  for (const [footX, footZ, leanX, leanZ] of [
    [0.055, 0, 0.5, 0],
    [0.055, 0.04, 0, 0.45],
    [-0.08, -0.05, -0.3, -0.4],
  ]) {
    const input: BladeThingInput = {
      footX,
      footY: 0,
      footZ,
      tall: 0.064,
      bladeTall: 0.085,
      sink0: 0.025,
      leanX,
      leanZ,
      droop: 0.7,
      stem: 0,
      mown: 1,
      mownTopU: 0.9,
      ringYs: NEAR_RINGS,
      bladePad: 0.0036,
      spheres: [{ x: 0, y: 0.061335, z: 0, r: 0.021335 }],
    };
    const solved = solveBladeThings(input);
    assert.equal(solved.thingCut, 1);
    assert.equal(solved.leanX, input.leanX);
    assert.equal(solved.leanZ, input.leanZ);
  }
});
