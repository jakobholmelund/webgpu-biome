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

test("keepSeen never lowers a blade below the sphere underside and leaves blades under the sight line untouched", () => {
  const r = 0.021335;
  const cY = 0.041335; // underside at 0.020 m in a 3 cm stand
  const cam = { camX: 0, camY: 0.28, camZ: 0.5 };

  // Foreground blade rising up through the sight line with keepSeen = 1: must be trimmed to the sight line, and never below underside (0.020 m).
  const blocking: BladeThingInput = {
    footX: 0,
    footY: 0,
    footZ: 0.035,
    tall: 0.055,
    bladeTall: 0.06,
    sink0: 0.004,
    leanX: 0,
    leanZ: -0.05,
    droop: 0.3,
    stem: 0,
    mown: 1,
    mownTopU: 0.92,
    ringYs: NEAR_RINGS,
    bladePad: 0.0032,
    spheres: [{ x: 0, y: cY, z: 0, r, keepSeen: 1 }],
    ...cam,
    jitter: 0.5,
  };
  const solvedBlocking = solveBladeThings(blocking);
  assert.ok(solvedBlocking.thingCut < 1, `expected foreground blocking blade to be trimmed, got ${solvedBlocking.thingCut}`);
  const tipBlocking = evalBladeSpine(blocking, solvedBlocking.thingCut, solvedBlocking.leanX, solvedBlocking.leanZ);
  assert.ok(
    tipBlocking.y >= cY - r - 1e-4,
    `blade cut below sphere underside: tip.y=${tipBlocking.y.toFixed(5)} < underY=${(cY - r).toFixed(5)}`,
  );

  // Even from a low eye where the sight ray drops slightly below cY - r at a horizontal offset, the underside floor holds.
  const lowEye: BladeThingInput = {
    ...blocking,
    tall: 0.032,
    bladeTall: 0.035,
    camX: 0,
    camY: 0.015,
    camZ: 0.5,
  };
  const solvedLow = solveBladeThings(lowEye);
  assert.ok(solvedLow.thingCut < 1, "expected low-eye foreground blade to be trimmed");
  const tipLow = evalBladeSpine(lowEye, solvedLow.thingCut, solvedLow.leanX, solvedLow.leanZ);
  assert.ok(
    tipLow.y >= cY - r - 1e-4,
    `low-eye blade cut below sphere underside: tip.y=${tipLow.y.toFixed(5)} < underY=${(cY - r).toFixed(5)}`,
  );

  // Foreground blade already below the sight line (2.2 cm tall, underside 2.0 cm, keepSeen = 0.5 -> sight line ~0.045 m): untouched.
  const alreadyUnder: BladeThingInput = {
    ...blocking,
    footZ: 0.06,
    tall: 0.022,
    bladeTall: 0.023,
    spheres: [{ x: 0, y: cY, z: 0, r, keepSeen: 0.5 }],
  };
  const solvedUnder = solveBladeThings(alreadyUnder);
  assert.equal(solvedUnder.thingCut, 1, "blade below sight line must stay untouched");

  // With keepSeen = 0, foreground blades outside the sphere skin are untouched.
  const keepZero: BladeThingInput = {
    ...blocking,
    footZ: 0.1,
    tall: 0.12,
    bladeTall: 0.13,
    spheres: [{ x: 0, y: 0.08, z: 0, r, keepSeen: 0 }],
  };
  assert.equal(solveBladeThings(keepZero).thingCut, 1);
});

test("Stage 2 + Stage 3 preserve zero sphere penetrations across keepSeen = 0..1 and eye angles 20..40 deg", () => {
  const rnd = makePrng(1337);
  const r = 0.021335;
  for (let k = 0; k < 4000; k++) {
    const standH = 0.03 + rnd() * 0.12;
    const cY = r + rnd() * (standH + 0.01);
    const angDeg = 20 + rnd() * 20;
    const camY = cY + 0.5 * Math.tan((angDeg * Math.PI) / 180);
    const keepSeen = [0, 0.25, 0.5, 0.75, 1][k % 5];
    const mown = rnd() < 0.5 ? 1 : 0;
    const tall = standH * (0.9 + rnd() * 0.25);
    const bladeTall = tall * (mown ? 1.05 + rnd() * 0.8 : 0.85 + rnd() * 0.6);
    const width = (0.0005 + rnd() * 0.0033) * 0.5;
    const bladePad = bladePadRadius(width, 1, Math.tan(0.5), true);
    const input: BladeThingInput = {
      footX: (rnd() - 0.5) * 0.18,
      footY: 0,
      footZ: (rnd() - 0.5) * 0.45,
      tall,
      bladeTall,
      sink0: 0.004,
      leanX: (rnd() - 0.5) * 0.8,
      leanZ: (rnd() - 0.5) * 0.8,
      droop: rnd() * 1.6,
      stem: 0,
      mown,
      mownTopU: 0.9,
      ringYs: NEAR_RINGS,
      bladePad,
      spheres: [{ x: 0, y: cY, z: 0, r, keepSeen }],
      camX: 0,
      camY,
      camZ: 0.5,
      jitter: rnd(),
    };
    const solved = solveBladeThings(input);
    if (solved.thingCut <= 1e-4) continue;
    const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ));
    const halfMax = bladePad - 0.0022;
    for (let j = 0; j < pts.length - 1; j++) {
      const dSeg = pointSegmentDist(pts[j], pts[j + 1], input.spheres[0]);
      assert.ok(dSeg - halfMax - r > 0, `k=${k} seg ${j} penetrated sphere with keepSeen=${keepSeen}`);
    }
  }
});

test("side-rooted blade arching into the keepSeen sight window is clipped on horizontal entry", () => {
  const r = 0.021335;
  const cY = 0.06;
  const sideEnter: BladeThingInput = {
    footX: 0.052,
    footY: 0,
    footZ: 0.06,
    tall: 0.12,
    bladeTall: 0.15,
    sink0: 0.004,
    leanX: -0.65,
    leanZ: 0,
    droop: 0.6,
    stem: 0,
    mown: 0,
    mownTopU: 1,
    ringYs: NEAR_RINGS,
    bladePad: 0.0028,
    spheres: [{ x: 0, y: cY, z: 0, r, keepSeen: 0.8 }],
    camX: 0,
    camY: 0.34,
    camZ: 0.5,
    jitter: 0.5,
  };
  const solvedEnter = solveBladeThings(sideEnter);
  assert.ok(solvedEnter.thingCut < 1, `expected side-entering arching blade to be trimmed, got ${solvedEnter.thingCut}`);

  const sideAway: BladeThingInput = { ...sideEnter, leanX: 0.65 };
  assert.equal(solveBladeThings(sideAway).thingCut, 1, "side blade leaning away from sight window must stay untouched");
});
