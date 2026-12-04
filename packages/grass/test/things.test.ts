// Plain-number tests for two-stage fine-blade sphere avoidance (src/things.ts).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BladeThingInput,
  bladeCrestY,
  bladePadRadius,
  evalBladeSpine,
  pointSegmentDist,
  ringPeakSin,
  segmentSphereEntry,
  softCapHeight,
  solveBladeThings,
  THING_EDGE_CLEAR_M,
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
  const touching: number[] = [];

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
      const deflected = Math.hypot(solved.leanX - input.leanX, solved.leanZ - input.leanZ) > 1e-6;
      if (deflected) deflectedCount++;
      if (solved.thingCut < 0.9999) trimmedCount++;

      if (solved.thingCut <= 1e-4) continue;

      const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ, solved.crestCap));
      const halfMax = bladePad - THING_EDGE_CLEAR_M;
      let leafClear = Infinity;
      for (let j = 0; j < pts.length - 1; j++) {
        const dSeg = pointSegmentDist(pts[j], pts[j + 1], input.spheres[0]);
        const surfaceClearance = dSeg - halfMax - ballRadius;
        leafClear = Math.min(leafClear, surfaceClearance);
        if (surfaceClearance < minEdgeClearance) minEdgeClearance = surfaceClearance;
        assert.ok(
          surfaceClearance > 0,
          `blade k=${k} (folded=${folded}, mown=${mown}, bladeTall=${bladeTall.toFixed(4)}) seg ${j} penetrated sphere: seg=${dSeg.toFixed(5)} half=${halfMax.toFixed(5)} r=${ballRadius}`,
        );
      }
      if (deflected || solved.thingCut < 0.9999) touching.push(leafClear);
    }
  }

  assert.equal(checked, 8000);
  assert.ok(deflectedCount > 100, `expected Stage 1 to lean blades against the sphere, got ${deflectedCount}`);
  assert.ok(trimmedCount > 5, `expected Stage 2 to trim the blades leaning against it cannot clear, got ${trimmedCount}`);
  assert.ok(minEdgeClearance > 0, `expected no blade edge inside the sphere, got ${minEdgeClearance}`);
  // (And the ones it moved touch it: no ring of empty air between the leaves and the ball.)
  touching.sort((a, b) => a - b);
  const median = touching[Math.floor(touching.length / 2)];
  console.log(`moved ${touching.length}: clearance median ${(median * 1000).toFixed(2)} mm, 90% under ${(touching[Math.floor(touching.length * 0.9)] * 1000).toFixed(2)} mm`);
  assert.ok(median < 0.0012, `expected blades moved by the sphere to touch it, median clearance ${median}`);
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
    const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ, solved.crestCap));
    const halfMax = bladePad - THING_EDGE_CLEAR_M;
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

test("softCapHeight is monotonic, C1-continuous at the knee, and strictly below ceiling", () => {
  const ceiling = 0.06;
  for (const spread of [0, 0.16, 0.5, 0.9]) {
    let prev = -1;
    for (let i = 0; i <= 300; i++) {
      const raw = (i / 150) * ceiling;
      const capped = softCapHeight(raw, ceiling, spread);
      assert.ok(capped >= prev - 1e-12, `non-monotonic at spread=${spread} raw=${raw}`);
      assert.ok(capped <= ceiling, `exceeded ceiling at spread=${spread} raw=${raw}: ${capped}`);
      if (raw <= ceiling * 1.25) assert.ok(capped < ceiling, `not strictly below ceiling at spread=${spread} raw=${raw}: ${capped}`);
      prev = capped;
    }
    const span = Math.min(0.1, Math.max(0.025, 0.16 * Math.max(spread, 0.15)));
    const knee = (1 - span) * ceiling;
    assert.ok(Math.abs(softCapHeight(knee - 1e-6, ceiling, spread) - softCapHeight(knee + 1e-6, ceiling, spread)) < 2e-5);
  }
});

test("Stage 1 deflection never stands blades upright above unbent crest or capY across rough & first cut", () => {
  const rnd = makePrng(9001);
  const ballRadius = 0.021335;
  const cases = [
    { standH: 0.06, spread: 0.5, droop: 1.6, mown: 0, capY: 0.06 },
    { standH: 0.10, spread: 0.5, droop: 1.6, mown: 0, capY: 0.10 },
    { standH: 0.032, spread: 0.16, droop: 0.45, mown: 1, capY: 0.032 },
  ];
  for (const cfg of cases) {
    for (let k = 0; k < 1500; k++) {
      const tall = cfg.standH * (0.85 + rnd() * 0.15);
      const bladeTall = cfg.mown
        ? tall * (1.06 + rnd() * 0.85)
        : softCapHeight(tall * (0.82 + rnd() * 0.35), cfg.capY, cfg.spread) * (1.2 + rnd() * 0.8);
      const centerY = ballRadius + rnd() * Math.max(0.005, cfg.standH - ballRadius + 0.005);
      const distR = ballRadius * 0.86 + rnd() * (cfg.standH + ballRadius + 0.03);
      const ang = rnd() * Math.PI * 2;
      const leanMag = 0.25 + rnd() * 0.9;
      const leanAng = rnd() * Math.PI * 2;
      const input: BladeThingInput = {
        footX: Math.cos(ang) * distR,
        footY: 0,
        footZ: Math.sin(ang) * distR,
        tall,
        bladeTall,
        sink0: Math.min(0.004, bladeTall * 0.12),
        leanX: Math.cos(leanAng) * leanMag,
        leanZ: Math.sin(leanAng) * leanMag,
        droop: cfg.droop,
        stem: 0,
        mown: cfg.mown,
        mownTopU: 0.9,
        ringYs: NEAR_RINGS,
        bladePad: 0.003,
        capY: cfg.capY,
        spheres: [{ x: 0, y: centerY, z: 0, r: ballRadius }],
      };
      const unbentMaxY = Math.min(cfg.capY, bladeCrestY(input, input.leanX, input.leanZ));
      const solved = solveBladeThings(input);
      if (solved.thingCut <= 1e-4) continue;
      const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ, solved.crestCap));
      for (const pt of pts) {
        assert.ok(pt.y <= unbentMaxY + 1e-5, `blade rose above unbent crest: ${pt.y.toFixed(5)} > ${unbentMaxY.toFixed(5)}`);
        assert.ok(pt.y <= cfg.capY + 1e-5, `blade exceeded capY: ${pt.y.toFixed(5)} > ${cfg.capY.toFixed(5)}`);
      }
      const halfMax = input.bladePad - THING_EDGE_CLEAR_M;
      for (let j = 0; j < pts.length - 1; j++) {
        const dSeg = pointSegmentDist(pts[j], pts[j + 1], input.spheres[0]);
        assert.ok(dSeg - halfMax - ballRadius > 0, `sphere penetration k=${k} seg=${j}`);
      }
    }
  }
});

test("Stage 3 keepSeen in tall stands parts shoulder blades outward and keeps core sightline clear", () => {
  const r = 0.021335;
  for (const standH of [0.2, 0.45]) {
    const cY = r;
    const cam = { camX: 0, camY: 0.35, camZ: 0.8 };
    const shoulderBlade: BladeThingInput = {
      footX: 0.032,
      footY: 0,
      footZ: 0.18,
      tall: standH,
      bladeTall: standH * 1.15,
      sink0: 0.01,
      leanX: 0.02,
      leanZ: 0.1,
      droop: 1.1,
      stem: 0,
      mown: 0,
      mownTopU: 1,
      ringYs: NEAR_RINGS,
      bladePad: 0.0032,
      spheres: [{ x: 0, y: cY, z: 0, r, keepSeen: 0.7 }],
      ...cam,
      jitter: 0.5,
    };
    const unbentCrest = bladeCrestY(shoulderBlade, shoulderBlade.leanX, shoulderBlade.leanZ);
    const solvedShoulder = solveBladeThings(shoulderBlade);
    assert.ok(solvedShoulder.leanX - shoulderBlade.leanX > 0.15, `expected outward parting lean in +x, got ${solvedShoulder.leanX - shoulderBlade.leanX}`);
    for (const u of solvedShoulder.ringUs) {
      const pt = evalBladeSpine(shoulderBlade, u * solvedShoulder.thingCut, solvedShoulder.leanX, solvedShoulder.leanZ, solvedShoulder.crestCap);
      assert.ok(pt.y <= unbentCrest + 1e-5, `parted blade rose above unbent crest: ${pt.y.toFixed(5)} > ${unbentCrest.toFixed(5)}`);
    }

    const centerBlade: BladeThingInput = { ...shoulderBlade, footX: 0, leanX: 0, leanZ: 0 };
    const solvedCenter = solveBladeThings(centerBlade);
    const pts = solvedCenter.ringUs.map((u) => evalBladeSpine(centerBlade, u * solvedCenter.thingCut, solvedCenter.leanX, solvedCenter.leanZ, solvedCenter.crestCap));
    const wCoreMax = r + centerBlade.bladePad + 0.0035;
    for (const pt of pts) {
      if (Math.abs(pt.x) <= wCoreMax) {
        const sightYAtZ = cam.camY + ((pt.z - cam.camZ) * (cY + r * (1 - 2 * 0.7) - cam.camY)) / -cam.camZ;
        assert.ok(pt.y <= sightYAtZ + 0.005, `core segment blocked sightline at x=${pt.x.toFixed(4)}: y=${pt.y.toFixed(4)} > ${sightYAtZ.toFixed(4)}`);
      }
    }
  }
});

test("ringPeakSin lets heavily drooping capped blades reach discrete ring crest up to heightCap", () => {
  const capY = 0.1;
  for (const ringYs of [PEAK_RINGS, NEAR_RINGS]) {
    for (const leanMag of [0.95, 1.15, 1.35]) {
      const droop = 1.4;
      const bend0 = Math.min(2.6, leanMag * (1.6 + droop * 0.4));
      const archLiftCap = bend0 / Math.max(ringPeakSin(bend0, ringYs), 1e-4);
      const targetCrest = softCapHeight(capY * 1.05, capY, 0.5);
      const bladeTall = targetCrest * archLiftCap;
      const input: BladeThingInput = {
        footX: 0.5,
        footY: 0,
        footZ: 0.5,
        tall: capY,
        bladeTall,
        sink0: 0,
        leanX: leanMag,
        leanZ: 0,
        droop,
        stem: 0,
        mown: 0,
        mownTopU: 0.9,
        ringYs,
        bladePad: 0.003,
        capY,
        spheres: [],
      };
      const peakY = Math.max(...ringYs.map((u) => evalBladeSpine(input, u, leanMag, 0).y));
      assert.ok(Math.abs(peakY - targetCrest) < 1e-5, `ringYs=${ringYs.length} lean=${leanMag}: peakY=${peakY.toFixed(5)} != target=${targetCrest.toFixed(5)}`);
      assert.ok(peakY < capY, `peakY=${peakY.toFixed(5)} must stay below capY=${capY}`);
    }
  }
});

test("distant drooping cheek blades keep upper canopy height while steering clear of a buried ball", () => {
  const r = 0.021335;
  const capY = 0.1;
  const droop = 1.4;
  const ringYs = NEAR_RINGS;
  const targetCrest = softCapHeight(capY * 1.03, capY, 0.5);
  const leanX = 1.05;
  const leanZ = 0.25;
  const bend0 = Math.min(2.6, Math.hypot(leanX, leanZ) * (1.6 + droop * 0.4));
  const bladeTall = (targetCrest * bend0) / Math.max(ringPeakSin(bend0, ringYs), 1e-4);
  const input: BladeThingInput = {
    footX: -0.055,
    footY: 0,
    footZ: 0.012,
    tall: capY,
    bladeTall,
    sink0: 0.004,
    leanX,
    leanZ,
    droop,
    stem: 0,
    mown: 0,
    mownTopU: 0.9,
    ringYs,
    bladePad: 0.0028,
    capY,
    spheres: [{ x: 0, y: capY - r - 0.002, z: 0, r }],
  };
  const solved = solveBladeThings(input);
  const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ, solved.crestCap));
  const peakY = Math.max(...pts.map((p) => p.y));
  assert.ok(peakY >= targetCrest * 0.85, `cheek blade collapsed: ${peakY.toFixed(5)} < ${(targetCrest * 0.85).toFixed(5)}`);
  assert.ok(peakY <= capY + 1e-5);
});

test("mown rim blades leaning into a resting ball stand at full height against it, touching it", () => {
  const r = 0.021335;
  const capY = 0.035;
  // A ball with 59% of it above the top of a 3.5 cm capped rough, and blades rooted round its front leaning in.
  const ball = { x: 0, y: capY + (0.59 * 2 - 1) * r, z: 0, r };
  let checked = 0;
  for (const footD of [0.0235, 0.026, 0.03]) {
    for (const leanIn of [0.2, 0.45, 0.7]) {
      const input: BladeThingInput = {
        footX: footD,
        footY: 0,
        footZ: 0.002,
        tall: capY,
        bladeTall: 0.045,
        sink0: 0.003,
        leanX: -leanIn,
        leanZ: 0.05,
        droop: 0.7,
        stem: 0,
        mown: 1,
        mownTopU: 0.9,
        ringYs: NEAR_RINGS,
        bladePad: 0.0015,
        capY,
        spheres: [ball],
      };
      const unbentPeak = Math.max(...NEAR_RINGS.map((u) => evalBladeSpine(input, u, input.leanX, input.leanZ, capY).y));
      const solved = solveBladeThings(input);
      const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ, solved.crestCap));
      const peakY = Math.max(...pts.map((p) => p.y));
      let clear = Infinity;
      for (let j = 0; j < pts.length - 1; j++) clear = Math.min(clear, pointSegmentDist(pts[j], pts[j + 1], ball) - r - (input.bladePad - THING_EDGE_CLEAR_M));
      if (Math.hypot(solved.leanX - input.leanX, solved.leanZ - input.leanZ) < 1e-6 && solved.thingCut > 0.9999) continue;
      checked++;
      assert.ok(clear > 0, `foot ${footD} lean ${leanIn}: blade inside the ball (${clear})`);
      assert.ok(clear < 0.0015, `foot ${footD} lean ${leanIn}: blade stands ${(clear * 1000).toFixed(2)} mm off the ball, not against it`);
      assert.ok(peakY > unbentPeak * 0.9, `foot ${footD} lean ${leanIn}: blade laid down to ${peakY.toFixed(4)} from ${unbentPeak.toFixed(4)}`);
      assert.ok(peakY <= capY + 1e-5);
    }
  }
  assert.ok(checked >= 4, `expected the ball to move most of these blades, moved ${checked}`);
});

test("blades rooted under a resting ball are pressed down and out, not cut away", () => {
  const r = 0.021335;
  const capY = 0.035;
  const ball = { x: 0, y: capY + (0.59 * 2 - 1) * r, z: 0, r };
  for (const footD of [0.004, 0.012, 0.019]) {
    for (const ang of [0, 2.1, 4.2]) {
      const fx = Math.cos(ang) * footD;
      const fz = Math.sin(ang) * footD;
      // (Its plant is held under the ball's underside, as `amongThings` holds it, and it leans as it grew.)
      const tall = Math.max(0, ball.y - Math.sqrt(r * r - footD * footD) - 0.002);
      const input: BladeThingInput = {
        footX: fx,
        footY: 0,
        footZ: fz,
        tall,
        bladeTall: tall * 1.25,
        sink0: 0.002,
        leanX: Math.cos(ang + 2.6) * 0.4,
        leanZ: Math.sin(ang + 2.6) * 0.4,
        droop: 0.7,
        stem: 0,
        mown: 0,
        mownTopU: 0.76,
        ringYs: NEAR_RINGS,
        bladePad: 0.0015,
        capY,
        spheres: [ball],
      };
      const solved = solveBladeThings(input);
      const outward = (solved.leanX * fx + solved.leanZ * fz) / footD;
      const outward0 = (input.leanX * fx + input.leanZ * fz) / footD;
      assert.ok(outward > outward0 + 0.2, `foot ${footD} at ${ang}: not pressed outward (${outward0.toFixed(2)} -> ${outward.toFixed(2)})`);
      assert.ok(solved.thingCut > 0.5, `foot ${footD} at ${ang}: cut to ${solved.thingCut.toFixed(2)} instead of pressed out`);
      const pts = solved.ringUs.map((u) => evalBladeSpine(input, u * solved.thingCut, solved.leanX, solved.leanZ, solved.crestCap));
      const crest0 = Math.max(...NEAR_RINGS.map((u) => evalBladeSpine(input, u, input.leanX, input.leanZ, capY).y));
      for (const p of pts) assert.ok(p.y <= crest0 + 1e-5, `foot ${footD}: pressed blade rose to ${p.y.toFixed(4)}, over its own ${crest0.toFixed(4)}`);
      for (let j = 0; j < pts.length - 1; j++) assert.ok(pointSegmentDist(pts[j], pts[j + 1], ball) > r, `foot ${footD}: inside the ball`);
    }
  }
});
