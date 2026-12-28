import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HERO_GORGE_NARROWS,
  HERO_GORGE_CHAPTERS,
  buildHeroGorgeCliffAssemblies,
  createHeroGorgeFlightController,
  planHeroGorgeForest,
  solveHeroGorgeDemCpu,
} from "../src/index.ts";

describe("Pass 5: Hero Gorge C2 Closed Wingsuit Loop", () => {
  it("builds a closed C2 loop >= 3.1 km visiting all 5 chapters inside arena bounds", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 4);
    const ctrl = createHeroGorgeFlightController(() => dem, HERO_GORGE_CHAPTERS[0]);
    assert.ok(ctrl.totalLengthM >= 3100, `loop too short: ${ctrl.totalLengthM} m`);

    const first = ctrl.stations[0];
    const last = ctrl.stations[ctrl.stations.length - 1];
    const seamDist = Math.hypot(first.x - last.x, first.z - last.z);
    const avgStep = ctrl.totalLengthM / ctrl.stations.length;
    assert.ok(seamDist < avgStep * 1.5, `loop wrap seam too large: ${seamDist} vs ${avgStep}`);

    for (const st of ctrl.stations) {
      assert.ok(Math.abs(st.x) <= 1065 && Math.abs(st.z) <= 1065, `station out of bounds: (${st.x}, ${st.z})`);
      assert.ok(Number.isFinite(st.tx) && Number.isFinite(st.tz) && Number.isFinite(st.curvature));
    }

    for (const ch of HERO_GORGE_CHAPTERS) {
      const s = ctrl.chapterArcS[ch.id];
      const st = ctrl.sampleLoop(s);
      const d = Math.hypot(st.x - ch.anchorX, st.z - ch.anchorZ);
      assert.ok(d < 85, `chapter ${ch.id} too far from spline: ${d.toFixed(1)} m`);
    }
  });

  it("flies the entire loop at 60 Hz with bounded AGL, roll, zero NaNs, and smooth angular rates", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 4);
    const ctrl = createHeroGorgeFlightController(() => dem, HERO_GORGE_CHAPTERS[0]);
    ctrl.setSpeed(30);
    const dt = 1 / 60;
    const totalSteps = Math.ceil(((ctrl.totalLengthM + 200) / 30) * 60);

    const visited = new Set<string>();
    let prevHeading = ctrl.state.headingRad;
    let maxHeadingRate = 0;

    for (let i = 0; i < totalSteps; i++) {
      ctrl.step(dt, false);
      const s = ctrl.state;
      assert.ok(Number.isFinite(s.worldX) && Number.isFinite(s.worldY) && Number.isFinite(s.worldZ));
      assert.ok(Number.isFinite(s.headingRad) && Number.isFinite(s.pitchRad) && Number.isFinite(s.rollRad));
      assert.ok(s.aglM >= 6.0 && s.aglM <= 48.0, `AGL out of range at step ${i}: ${s.aglM.toFixed(2)} m`);
      assert.ok(Math.abs(s.rollRad) <= 0.32, `roll exceeded clamp: ${s.rollRad.toFixed(3)}`);

      let dh = s.headingRad - prevHeading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      const hRate = Math.abs(dh / dt);
      if (hRate > maxHeadingRate) maxHeadingRate = hRate;
      prevHeading = s.headingRad;

      for (const ch of HERO_GORGE_CHAPTERS) {
        if (Math.hypot(s.worldX - ch.anchorX, s.worldZ - ch.anchorZ) < 120) {
          visited.add(ch.id);
        }
      }
    }

    assert.equal(visited.size, HERO_GORGE_CHAPTERS.length, `missed chapters: ${[...visited].join(", ")}`);
    assert.ok(ctrl.state.distanceFlownM >= ctrl.totalLengthM * 0.96, `distance too short: ${ctrl.state.distanceFlownM}`);
    assert.ok(maxHeadingRate < 2.2, `heading rate spike: ${maxHeadingRate.toFixed(2)} rad/s`);
  });

  it("persists manual mode after user input and preserves aglOverride when paused", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 4);
    const ctrl = createHeroGorgeFlightController(() => dem, HERO_GORGE_CHAPTERS[0]);
    ctrl.jumpToChapter("gorgeRimOverlook", 38);
    ctrl.step(1 / 60, true);
    assert.equal(ctrl.state.aglM, 38);

    ctrl.setManualInput({ yawRate: 0.4, active: false });
    ctrl.step(1 / 60, false);
    assert.equal(ctrl.state.autopilotEnabled, false);
    ctrl.setManualInput({});
    for (let i = 0; i < 300; i++) ctrl.step(1 / 60, false);
    assert.equal(ctrl.state.autopilotEnabled, false, "manual mode must never auto-snap back to autopilot");

    ctrl.setAutopilot(true);
    assert.equal(ctrl.state.autopilotEnabled, true);
  });

  it("keeps 0 tree/cliff collisions across all 1,024 stations and passes low through the narrows", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 4);
    const ctrl = createHeroGorgeFlightController(() => dem, HERO_GORGE_CHAPTERS[0]);
    const forest = planHeroGorgeForest(dem, 202612);
    const cliffs = buildHeroGorgeCliffAssemblies(dem, 202612, 2200);

    for (const bias of [0.25, 0.75]) {
      let minNarrowsDist = Infinity;
      let narrowsPassY = 0;
      for (const st of ctrl.stations) {
        const floorY = Math.max(dem.sampleHeight(st.x, st.z), dem.sampleWaterY(st.x, st.z));
        const camY = floorY + st.targetAglLow + (st.targetAglHigh - st.targetAglLow) * bias;

        const narrowsD = Math.hypot(st.x - HERO_GORGE_NARROWS.x, st.z - HERO_GORGE_NARROWS.z);
        if (narrowsD < minNarrowsDist) {
          minNarrowsDist = narrowsD;
          narrowsPassY = camY;
        }

        for (let i = 0; i < forest.treeInstances.length; i++) {
          const t = forest.treeInstances[i];
          const dxz = Math.hypot(st.x - t.x, st.z - t.z);
          const cr = t.crownRadius ?? 5;
          const th = t.height ?? 25;
          if (dxz < cr + 1.5 && camY < t.y + th + 1.0) {
            assert.fail(
              `tree collision (bias=${bias}) at s=${st.s.toFixed(0)} (${st.x.toFixed(1)}, ${st.z.toFixed(1)}), camY=${camY.toFixed(1)}, tree=(${t.x.toFixed(1)}, ${t.z.toFixed(1)}, top=${(t.y + th).toFixed(1)}, r=${cr.toFixed(1)})`,
            );
          }
        }

        for (let i = 0; i < cliffs.length; i++) {
          const c = cliffs[i];
          const sx = c.scale ? c.scale[0] : 10;
          const sz = c.scale ? c.scale[2] : 10;
          const rad = Math.max(sx, sz) * 0.5;
          if (Math.hypot(st.x - c.x, st.z - c.z) < rad + 1.0) {
            assert.fail(
              `cliff collision (bias=${bias}) at s=${st.s.toFixed(0)} (${st.x.toFixed(1)}, ${st.z.toFixed(1)}), cliff=(${c.x.toFixed(1)}, ${c.z.toFixed(1)}, r=${rad.toFixed(1)})`,
            );
          }
        }
      }
      const narrowsWaterY = dem.sampleWaterY(HERO_GORGE_NARROWS.x, HERO_GORGE_NARROWS.z);
      assert.ok(minNarrowsDist < 10.0, `loop missed the narrows: minDist=${minNarrowsDist.toFixed(2)} m`);
      assert.ok(
        narrowsPassY < narrowsWaterY + 16.5,
        `loop flew too high at the narrows (bias=${bias}): camY=${narrowsPassY.toFixed(2)} vs waterY=${narrowsWaterY.toFixed(2)}`,
      );
    }
  });
});
