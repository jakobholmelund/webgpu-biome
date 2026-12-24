import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LITHOLOGY_IDS,
  type MacroWorldConfig,
  queryHydrologyForBounds,
  sampleHydrologyAt,
  sampleMacroField,
  solveBasinHydrology,
} from "../src/world/index.ts";
import { LruTileCache } from "../src/world/scheduler.ts";

const CONFIG: MacroWorldConfig = {
  seed: 202612,
  ecoregionScaleM: 3000,
  maxReliefM: 240,
  seaCoverage: 0.26,
  windHeadingDeg: 255,
};

test("sampleMacroField and solveBasinHydrology are bit-identical and deterministic across calls", () => {
  const pts: [number, number][] = [
    [-4231.5, 1982.25],
    [0, 0],
    [12840.75, -7311.5],
  ];
  for (const [x, z] of pts) {
    const a = sampleMacroField(x, z, CONFIG);
    const b = sampleMacroField(x, z, CONFIG);
    assert.deepEqual(a, b);
  }
  const b1 = solveBasinHydrology(1, -1, CONFIG);
  const b2 = solveBasinHydrology(1, -1, CONFIG);
  assert.deepEqual(b1, b2);
});

test("orographic rain shadow produces wetter windward slopes and drier leeward valleys", () => {
  let windwardCount = 0;
  let leewardCount = 0;
  let windwardSumP = 0;
  let leewardSumP = 0;

  for (let z = -8000; z <= 8000; z += 400) {
    for (let x = -8000; x <= 8000; x += 400) {
      const s = sampleMacroField(x, z, CONFIG);
      if (s.baseElevationM <= 5) continue;
      if (s.orographicDelta > 0.08) {
        windwardCount++;
        windwardSumP += s.precipitation;
      } else if (s.orographicDelta < -0.08) {
        leewardCount++;
        leewardSumP += s.precipitation;
      }
    }
  }

  assert.ok(windwardCount > 10, `expected windward sites > 10, got ${windwardCount}`);
  assert.ok(leewardCount > 10, `expected leeward sites > 10, got ${leewardCount}`);
  const meanWindward = windwardSumP / windwardCount;
  const meanLeeward = leewardSumP / leewardCount;
  assert.ok(
    meanWindward > meanLeeward + 0.08,
    `expected windward precip (${meanWindward.toFixed(3)}) > leeward (${meanLeeward.toFixed(3)})`,
  );
});

test("4x4 basin river skeletons enforce 100% strict downhill monotonicity and Strahler order >= 3", () => {
  let totalSegments = 0;
  let maxOrder = 0;
  let totalLakes = 0;

  for (let bz = -2; bz < 2; bz++) {
    for (let bx = -2; bx < 2; bx++) {
      const basin = solveBasinHydrology(bx, bz, CONFIG);
      totalLakes += basin.lakes.length;
      for (const seg of basin.segments) {
        totalSegments++;
        assert.ok(seg.y0 > seg.y1, `segment ${seg.id} must flow strictly downhill: y0=${seg.y0}, y1=${seg.y1}`);
        assert.ok(Number.isFinite(seg.widthM) && seg.widthM >= 2.0, `invalid widthM=${seg.widthM}`);
        assert.ok(Number.isFinite(seg.depthM) && seg.depthM > 0.4, `invalid depthM=${seg.depthM}`);
        const dirLen = Math.hypot(seg.flowDirX, seg.flowDirZ);
        assert.ok(Math.abs(dirLen - 1) < 1e-6, `flowDir must be unit length, got ${dirLen}`);
        if (seg.order > maxOrder) maxOrder = seg.order;
      }
    }
  }

  assert.ok(totalSegments > 150, `expected > 150 river segments across 16 basins, got ${totalSegments}`);
  assert.ok(maxOrder >= 3, `expected Strahler order >= 3, got ${maxOrder}`);
  assert.ok(totalLakes >= 0);
});

test("adjacent 1,024 m tiles agree identically along shared boundaries", () => {
  const cache = new LruTileCache<ReturnType<typeof solveBasinHydrology>>(64);
  const hydroWest = queryHydrologyForBounds(0, 0, 1024, 1024, CONFIG, cache);
  const hydroEast = queryHydrologyForBounds(1024, 0, 2048, 1024, CONFIG, cache);

  for (let z = 0; z <= 1024; z += 32) {
    const a = sampleHydrologyAt(1024, z, hydroWest);
    const b = sampleHydrologyAt(1024, z, hydroEast);
    assert.equal(a.distToRiverM, b.distToRiverM, `river distance mismatch at z=${z}`);
    assert.equal(a.riverWaterY, b.riverWaterY, `riverWaterY mismatch at z=${z}`);
    assert.equal(a.order, b.order, `order mismatch at z=${z}`);
    assert.equal(a.inLake, b.inLake, `inLake mismatch at z=${z}`);
  }
});

test("24 km x 24 km sweep spans ocean/coast/inland, broad temperature/precip gradients, and diverse lithologies", () => {
  let minC = Infinity;
  let maxC = -Infinity;
  let minT = Infinity;
  let maxT = -Infinity;
  let minP = Infinity;
  let maxP = -Infinity;
  const seenLith = new Set<string>();

  for (let z = -12000; z <= 12000; z += 600) {
    for (let x = -12000; x <= 12000; x += 600) {
      const s = sampleMacroField(x, z, CONFIG);
      if (s.continentalness < minC) minC = s.continentalness;
      if (s.continentalness > maxC) maxC = s.continentalness;
      if (s.tempC < minT) minT = s.tempC;
      if (s.tempC > maxT) maxT = s.tempC;
      if (s.precipitation < minP) minP = s.precipitation;
      if (s.precipitation > maxP) maxP = s.precipitation;
      seenLith.add(s.lithology);
    }
  }

  assert.ok(minC < 0.28 && maxC > 0.65, `continentalness range [${minC.toFixed(2)}, ${maxC.toFixed(2)}] too narrow`);
  assert.ok(maxT - minT > 12, `temperature span ${(maxT - minT).toFixed(1)} C too narrow`);
  assert.ok(maxP - minP > 0.35, `precipitation span ${(maxP - minP).toFixed(2)} too narrow`);
  assert.ok(
    seenLith.size >= 4 && seenLith.size <= LITHOLOGY_IDS.length,
    `expected >= 4 lithologies across 24 km sweep, saw ${[...seenLith].join(", ")}`,
  );
});
