// Quantitative reference-image & render measurement checks (`src/referenceCalibration.ts`).
//
//   node --test test/referenceCalibration.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Pixels } from "../src/mips.ts";
import { compareProfiles, extractReferenceProfile, measureMacroView, suggestCalibrationPatch } from "../src/referenceCalibration.ts";
import { checkScanLook, scanLookOf } from "../src/scans.ts";
import { ALL_SPECIES, checkSpecies } from "../src/species.ts";

interface SyntheticTreeOpts {
  w?: number;
  h?: number;
  horizonFrac?: number;
  topY: number;
  crownBottomY: number;
  footY: number;
  halfW: number;
  trunkHalfW: number;
  leanShiftPx?: number;
  porosity?: number;
  perimeterWires?: boolean;
  sunLeafLum?: number;
  shadeLeafLum?: number;
  shadowTurfDarken?: number;
}

function makeSyntheticMacro(opts: SyntheticTreeOpts): Pixels {
  const w = opts.w ?? 256;
  const h = opts.h ?? 144;
  const horizonY = Math.round(h * (opts.horizonFrac ?? 0.66));
  const data = new Uint8Array(w * h * 4);
  const cxFoot = w * 0.5;
  const shift = opts.leanShiftPx ?? 0;

  for (let y = 0; y < h; y++) {
    const tSky = Math.min(1, y / Math.max(1, horizonY));
    const sr = Math.round(92 + (190 - 92) * tSky);
    const sg = Math.round(145 + (214 - 145) * tSky);
    const sb = Math.round(210 + (232 - 210) * tSky);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (y < horizonY) {
        data[i] = sr;
        data[i + 1] = sg;
        data[i + 2] = sb;
      } else {
        const dark = x > cxFoot + 6 && x < cxFoot + 6 + opts.halfW * 1.1 && y < horizonY + 14 ? (opts.shadowTurfDarken ?? 0.45) : 1.0;
        data[i] = Math.round(96 * dark);
        data[i + 1] = Math.round(140 * dark);
        data[i + 2] = Math.round(62 * dark);
      }
      data[i + 3] = 255;
    }
  }

  // Draw trunk from footY up to crownBottomY (leaning smoothly if leanShiftPx != 0).
  for (let y = opts.crownBottomY - 4; y <= opts.footY; y++) {
    const t = (opts.footY - y) / Math.max(1, opts.footY - opts.crownBottomY);
    const tcx = cxFoot + shift * Math.min(1, Math.max(0, t));
    for (let x = Math.round(tcx - opts.trunkHalfW); x <= Math.round(tcx + opts.trunkHalfW); x++) {
      if (x < 0 || x >= w || y < 0 || y >= h) continue;
      const i = (y * w + x) * 4;
      data[i] = 94;
      data[i + 1] = 82;
      data[i + 2] = 68;
    }
  }

  // Draw crown ellipse between topY and crownBottomY.
  const cy = (opts.topY + opts.crownBottomY) * 0.5;
  const ry = Math.max(2, (opts.crownBottomY - opts.topY) * 0.5);
  const cxCrown = cxFoot + shift;
  const porosity = opts.porosity ?? 0;
  for (let y = opts.topY; y <= opts.crownBottomY; y++) {
    const dy = (y - cy) / ry;
    if (Math.abs(dy) > 1) continue;
    const rowHalf = opts.halfW * Math.sqrt(Math.max(0, 1 - dy * dy));
    for (let x = Math.round(cxCrown - rowHalf); x <= Math.round(cxCrown + rowHalf); x++) {
      if (x < 0 || x >= w || y < 0 || y >= h) continue;
      const dx = (x - cxCrown) / Math.max(1, opts.halfW);
      if (porosity > 0 && ((x * 7 + y * 13) % 10) / 10 < porosity && dx * dx + dy * dy > 0.08) continue;
      const lit = x < cxCrown + 0.15 * opts.halfW && y < cy + 0.15 * ry;
      const lScale = lit ? (opts.sunLeafLum ?? 1.0) : (opts.shadeLeafLum ?? 0.35);
      const i = (y * w + x) * 4;
      data[i] = Math.round(78 * lScale);
      data[i + 1] = Math.round(118 * lScale);
      data[i + 2] = Math.round(44 * lScale);
    }
  }

  // Optional bare outer wood loops protruding outside upper crown rim.
  if (opts.perimeterWires) {
    for (let k = -2; k <= 5; k++) {
      const y = opts.topY + 4 + k * 2;
      for (const side of [-1, 1]) {
        const x0 = Math.round(cxCrown + side * (opts.halfW + 1));
        for (let dx = 0; dx < 5; dx++) {
          const x = x0 + side * dx;
          if (x < 0 || x >= w || y < 0 || y >= h) continue;
          const i = (y * w + x) * 4;
          data[i] = 58;
          data[i + 1] = 48;
          data[i + 2] = 40;
        }
      }
    }
  }

  return { data, width: w, height: h };
}

test("measureMacroView separates broad domes from narrow crowns, porosity, trunk lean, and perimeter wires", () => {
  const broad = measureMacroView(
    makeSyntheticMacro({
      topY: 22,
      crownBottomY: 96,
      footY: 112,
      halfW: 54,
      trunkHalfW: 3.5,
      porosity: 0,
      shadowTurfDarken: 0.35,
    }),
  );
  const narrow = measureMacroView(
    makeSyntheticMacro({
      topY: 18,
      crownBottomY: 82,
      footY: 116,
      halfW: 19,
      trunkHalfW: 2.0,
      leanShiftPx: 8,
      porosity: 0.4,
      perimeterWires: true,
      sunLeafLum: 0.85,
      shadeLeafLum: 0.65,
      shadowTurfDarken: 0.85,
    }),
  );

  assert.ok(broad.rOverH > 0.5 && broad.rOverH < 0.72, `broad r/H ${broad.rOverH.toFixed(3)}`);
  assert.ok(narrow.rOverH > 0.16 && narrow.rOverH < 0.34, `narrow r/H ${narrow.rOverH.toFixed(3)}`);
  assert.ok(narrow.baseOverH > broad.baseOverH + 0.12, `base/H ${narrow.baseOverH.toFixed(2)} vs ${broad.baseOverH.toFixed(2)}`);
  assert.ok(narrow.skyPorosity > broad.skyPorosity + 0.15, `porosity ${narrow.skyPorosity.toFixed(2)} vs ${broad.skyPorosity.toFixed(2)}`);
  assert.ok(narrow.trunkLeanDeg >= 6, `lean ${narrow.trunkLeanDeg.toFixed(1)} deg`);
  assert.ok(narrow.perimeterWireShare > broad.perimeterWireShare + 0.015, `wire ${narrow.perimeterWireShare.toFixed(3)} vs ${broad.perimeterWireShare.toFixed(3)}`);
  assert.ok(broad.canopyContrastRatio > narrow.canopyContrastRatio, `contrast ${broad.canopyContrastRatio.toFixed(2)} vs ${narrow.canopyContrastRatio.toFixed(2)}`);
  assert.ok(broad.groundShadowContrast > narrow.groundShadowContrast + 0.4, `shadow ${broad.groundShadowContrast.toFixed(2)}x vs ${narrow.groundShadowContrast.toFixed(2)}x`);
});

test("extractReferenceProfile + compareProfiles + suggestCalibrationPatch yield valid schema updates", () => {
  const refImg = makeSyntheticMacro({ topY: 22, crownBottomY: 96, footY: 114, halfW: 60, trunkHalfW: 4, porosity: 0.12 });
  const renImg = makeSyntheticMacro({ topY: 22, crownBottomY: 82, footY: 114, halfW: 28, trunkHalfW: 2, porosity: 0.45, perimeterWires: true });
  const refProf = extractReferenceProfile({ fairway60: refImg, tee: refImg });
  const renProf = extractReferenceProfile({ fairway60: renImg, tee: renImg });
  const cmp = compareProfiles(refProf, renProf);
  assert.ok(cmp.score < 0.85, `expected low score for mismatched trees, got ${cmp.score}`);
  assert.ok(cmp.issues.some((s) => s.includes("narrow")));

  const plane = ALL_SPECIES.find((s) => s.name === "Plane")!;
  const planeLook = scanLookOf(plane);
  const { speciesPatch, scanLookPatch } = suggestCalibrationPatch(plane, planeLook, refProf, renProf, {
    heightRange: plane.heightRange,
    crownRatio: plane.crownRatio,
    allowForkShare: true,
    allowZigzagRun: false,
  });
  assert.ok((speciesPatch.crownRadius ?? plane.crownRadius) > plane.crownRadius);
  assert.deepEqual(checkSpecies({ ...plane, ...speciesPatch }), []);
  assert.deepEqual(checkScanLook({ ...planeLook, ...scanLookPatch }), []);
});
