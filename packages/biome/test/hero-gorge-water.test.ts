import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HERO_GORGE_FLOW_RES,
  HERO_GORGE_SKYLINE_BINS,
  bakeHeroGorgeFlowField,
  buildGorgeSkylineTable,
  buildHeroGorgeRiverRibbon,
  getHeroGorgeRiverNetwork,
  planHeroGorgeRiverBoulders,
  solveHeroGorgeDemCpu,
} from "../src/index.ts";

describe("Pass 3: Hero Gorge Physical Whitewater River & Submerged Boulders", () => {
  it("builds continuous monotonic river ribbon geometry with lateral bank skirts", () => {
    const net = getHeroGorgeRiverNetwork();
    const rib = buildHeroGorgeRiverRibbon(net.main, 12, 2.4);
    assert.ok(rib.stats.vertexCount > 2000);
    assert.ok(rib.stats.triangleCount > 3000);
    assert.ok(rib.stats.maxWaterY > rib.stats.minWaterY + 50, "expected steep gorge vertical drop");
    const pos = rib.geometry.getAttribute("position").array as Float32Array;
    const cols = 13;
    for (let i = 1; i < net.main.length; i++) {
      assert.ok(pos[i * cols * 3 + 1] <= pos[(i - 1) * cols * 3 + 1] + 1e-4, "ribbon elevation must stay monotonic");
    }
    rib.geometry.dispose();
  });

  it("places mixed submerged & emergent 3D river boulders and bakes obstacle Froude/V-wake flow", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 8);
    const { boulders, packed } = planHeroGorgeRiverBoulders(dem, 202612, 430);
    assert.ok(boulders.length >= 250, `expected >= 250 boulders, got ${boulders.length}`);
    assert.equal(packed.length, boulders.length * 8);
    const subCount = boulders.filter((b) => b.submerged).length;
    assert.ok(subCount > 40 && subCount < boulders.length - 40, "expected both submerged & emergent boulders");

    const flow = bakeHeroGorgeFlowField(dem, boulders, 256);
    assert.equal(flow.data.length, 256 * 256 * 4);
    assert.ok(flow.maxFoam > 0.35, `expected aerated Froude rapids foam, got ${flow.maxFoam}`);
    assert.ok(flow.maxWake > 0.55, `expected boulder V-wakes/bow cushions, got ${flow.maxWake}`);
    assert.ok(HERO_GORGE_FLOW_RES === 512);

    const skyline = new Uint8Array(HERO_GORGE_SKYLINE_BINS * 4);
    buildGorgeSkylineTable(dem, -435, -465, 59.5, skyline);
    assert.ok(skyline.some((v, idx) => idx % 4 === 0 && v > 40), "expected steep basalt gorge wall silhouette");
  });
});
