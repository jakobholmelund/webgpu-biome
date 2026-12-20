import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HERO_GORGE_CHAPTERS,
  HERO_GORGE_EROSION_WGSL,
  HERO_GORGE_NO_WATER_Y,
  bakeHeroGorgeMacroShadow,
  buildHeroGorgeCliffAssemblies,
  getHeroGorgeRiverNetwork,
  solveHeroGorgeDemCpu,
} from "../src/world/heroGorgeTerrain.ts";

describe("Pass 1: Hero Gorge Terrain, Hydrology & 3D Cliff Assemblies", () => {
  it("main river and tributary descend strictly monotonically downstream", () => {
    const net = getHeroGorgeRiverNetwork();
    assert.ok(net.mainLengthM > 2800, `expected main river > 2.8 km, got ${net.mainLengthM}`);
    assert.ok(net.tribLengthM > 500, `expected tributary > 500 m, got ${net.tribLengthM}`);
    for (let i = 1; i < net.main.length; i++) {
      assert.ok(
        net.main[i].waterY < net.main[i - 1].waterY,
        `main river climbed at segment ${i}: ${net.main[i - 1].waterY} -> ${net.main[i].waterY}`,
      );
    }
    for (let i = 1; i < net.tributary.length; i++) {
      assert.ok(
        net.tributary[i].waterY < net.tributary[i - 1].waterY,
        `tributary climbed at segment ${i}: ${net.tributary[i - 1].waterY} -> ${net.tributary[i].waterY}`,
      );
    }
  });

  it("carves deep river channels, emerald plunge pool, and saddle overlook with valid normals", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 8);
    assert.equal(dem.res, 256);
    assert.equal(dem.height.length, 256 * 256);

    // Emerald plunge pool around (+312, -235) should have deep submerged bed
    const poolBed = dem.sampleHeight(312, -235);
    const poolWater = dem.sampleWaterY(312, -235);
    assert.ok(poolWater > HERO_GORGE_NO_WATER_Y + 500, "plunge pool must be flagged wet");
    assert.ok(poolWater - poolBed >= 2.2, `expected plunge pool depth >= 2.2 m, got ${poolWater - poolBed}`);

    // Chapter 5 overlook should sit cleanly elevated above Chapter 2 river nave
    const ch5 = HERO_GORGE_CHAPTERS[4];
    const saddleH = dem.sampleHeight(ch5.anchorX, ch5.anchorZ);
    assert.ok(saddleH > 95 && saddleH < 165, `expected saddle overlook 95..165 m, got ${saddleH}`);

    // Verify all normals unit length & finite
    for (let i = 0; i < dem.normals.length; i += 97 * 3) {
      const len = Math.hypot(dem.normals[i], dem.normals[i + 1], dem.normals[i + 2]);
      assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 1e-3, `bad normal length ${len}`);
    }
  });

  it("packs overlapping basalt/crag cliff assemblies seated into steep slopes", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 6);
    const cliffs = buildHeroGorgeCliffAssemblies(dem, 202612, 2200);
    assert.ok(cliffs.length >= 1200, `expected >= 1200 cliff assemblies, got ${cliffs.length}`);
    for (const c of cliffs) {
      assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z));
      assert.ok(c.scale && c.scale[0] > 0 && c.scale[1] > 0 && c.scale[2] > 0);
      assert.ok(c.meshId === 0 || c.meshId === 1 || c.meshId === 3, `unexpected cliff meshId ${c.meshId}`);
      const gY = dem.sampleHeight(c.x, c.z);
      assert.ok(c.y <= gY + 8, `cliff seated too high above ground: y=${c.y} vs gY=${gY}`);
    }
  });

  it("erosion WGSL respects WebGPU storage & texture caps", () => {
    const storageMatches = HERO_GORGE_EROSION_WGSL.match(/var<storage,/g) ?? [];
    const texMatches = HERO_GORGE_EROSION_WGSL.match(/texture_2d<|texture_storage_2d</g) ?? [];
    assert.ok(storageMatches.length <= 8, `storage buffers ${storageMatches.length} > 8`);
    assert.ok(texMatches.length <= 16, `textures ${texMatches.length} > 16`);
  });

  it("bakeHeroGorgeMacroShadow captures canyon-wall shadows, 3D ceiling, and directional tree shadows", () => {
    const dem = solveHeroGorgeDemCpu(202612, 256, 4);
    const res = 256;
    const sunDir: [number, number, number] = [-0.55, 0.24, -0.80]; // low grazing sun
    // Place one synthetic emergent tree on an open bench at (-400, -400)
    const tx = -400;
    const tz = -400;
    const ty = dem.sampleHeight(tx, tz);
    const fakeTree = new Float32Array([tx, ty, tz, 0, 42, 12, 6, 0.8, 0, 0]);
    const data = bakeHeroGorgeMacroShadow(dem, fakeTree, sunDir, res);
    assert.equal(data.length, res * res * 4);

    let minG = 255;
    let maxG = 0;
    let maxB = 0;
    let minR = 255;
    for (let i = 0; i < res * res; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      if (r < minR) minR = r;
      if (g < minG) minG = g;
      if (g > maxG) maxG = g;
      if (b > maxB) maxB = b;
    }
    assert.ok(minG < 80, `expected deep canyon-wall shadow (G < 80), got minG=${minG}`);
    assert.ok(maxG > 230, `expected sunlit crests (G > 230), got maxG=${maxG}`);
    assert.ok(maxB > 25, `expected non-zero 3D shadow ceiling (B > 25), got maxB=${maxB}`);
    assert.ok(minR < 200, `expected projected directional tree shadow (R < 200), got minR=${minR}`);
  });
});
