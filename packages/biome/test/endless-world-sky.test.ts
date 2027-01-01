import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ATMOS_CONSTANTS,
  ATMOS_LUT_WGSL,
  BAKE_DOMES_2D_WGSL,
  BAKE_NOISE_3D_WGSL,
  BAKE_WEATHER_2D_WGSL,
  BEER_SHADOW_MAP_WGSL,
  CLOUD_FORMATIONS,
  CLOUD_RAYMARCH_WGSL,
  DOMES_RAYMARCH_WGSL,
  DOMES_RESOLVE_WGSL,
  LAND_SHADE_SHOW_WGSL,
  LAND_SHADE_WGSL,
  SUN_WAY_WGSL,
  FILL_DOMES_2D_WGSL,
  ROUND_DOMES_2D_WGSL,
  FILTER_BEER_SHADOW_WGSL,
  FLUID_PLUME_3D_WGSL,
  PROVINCE_IDS,
  SKY_PRESETS,
  TEMPORAL_RESOLVE_WGSL,
  agxTonemapRgb,
  computeBeerShadowBasis,
  computeSunDirection,
  createEndlessVolumetricSky,
  evaluateHGDraine,
  getBayerOffset2x2,
  projectToBeerShadow,
  selectBiomeCloudState,
  skyViewLutUv,
  transmittanceLutUv,
} from "../src/world/index.ts";

test("Tripmosphere sky & cloud WGSL shaders obey <= 8 storage & <= 16 texture limits", () => {
  const modules = [
    ["BAKE_NOISE_3D_WGSL", BAKE_NOISE_3D_WGSL],
    ["BAKE_WEATHER_2D_WGSL", BAKE_WEATHER_2D_WGSL],
    ["ATMOS_LUT_WGSL", ATMOS_LUT_WGSL],
    ["FLUID_PLUME_3D_WGSL", FLUID_PLUME_3D_WGSL],
    ["BEER_SHADOW_MAP_WGSL", BEER_SHADOW_MAP_WGSL],
    ["FILTER_BEER_SHADOW_WGSL", FILTER_BEER_SHADOW_WGSL],
    ["CLOUD_RAYMARCH_WGSL", CLOUD_RAYMARCH_WGSL],
    ["BAKE_DOMES_2D_WGSL", BAKE_DOMES_2D_WGSL],
    ["FILL_DOMES_2D_WGSL", FILL_DOMES_2D_WGSL],
    ["ROUND_DOMES_2D_WGSL", ROUND_DOMES_2D_WGSL],
    ["LAND_SHADE_WGSL", LAND_SHADE_WGSL],
    ["LAND_SHADE_SHOW_WGSL", LAND_SHADE_SHOW_WGSL],
    ["SUN_WAY_WGSL", SUN_WAY_WGSL],
    ["DOMES_RESOLVE_WGSL", DOMES_RESOLVE_WGSL],
    ["DOMES_RAYMARCH_WGSL", DOMES_RAYMARCH_WGSL],
    ["TEMPORAL_RESOLVE_WGSL", TEMPORAL_RESOLVE_WGSL],
  ] as const;

  for (const [name, code] of modules) {
    const stor = (code.match(/var<storage/g) || []).length;
    const tex = (code.match(/:\s*texture_(?:2d_array|2d|3d|depth_2d|storage_2d|storage_3d)/g) || []).length;
    assert.ok(stor <= 8, `${name} storage=${stor} (> 8)`);
    assert.ok(tex <= 16, `${name} textures=${tex} (> 16)`);
    const opens = (code.match(/\{/g) || []).length;
    const closes = (code.match(/\}/g) || []).length;
    assert.equal(opens, closes, `${name} must have balanced braces`);
  }
});

test("Hillaire LUT UVs, BeerShadowMap basis, HG-Draine phase, Bayer offsets, and AgX tonemap are finite and accurate", () => {
  assert.ok(Object.keys(SKY_PRESETS).length >= 7);
  assert.ok(Object.keys(CLOUD_FORMATIONS).length >= 7);

  const bayer = [getBayerOffset2x2(0), getBayerOffset2x2(1), getBayerOffset2x2(2), getBayerOffset2x2(3)];
  // (Each dot of a square once in four frames; the order is the library's own affair.)
  assert.deepEqual(bayer.map((b) => b.join()).sort(), ["0,0", "0,1", "1,0", "1,1"]);

  const [tu, tv] = transmittanceLutUv(ATMOS_CONSTANTS.R_EARTH_KM + 1.5, 0.25);
  assert.ok(tu >= 0 && tu <= 1 && tv >= 0 && tv <= 1);
  const [su, sv] = skyViewLutUv([0.3, 0.4, 0.86]);
  assert.ok(su >= 0 && su <= 1 && sv >= 0.5 && sv <= 1);

  const sun = computeSunDirection(18, 215);
  const basis = computeBeerShadowBasis(sun);
  const proj = projectToBeerShadow([0, ATMOS_CONSTANTS.R_EARTH_M + ATMOS_CONSTANTS.CLOUD_MID_M, 0], basis);
  assert.ok(Math.abs(proj.u - 0.5) < 1e-5 && Math.abs(proj.v - 0.5) < 1e-5);

  const fwdScatter = evaluateHGDraine(0.98, 14);
  const sideScatter = evaluateHGDraine(0.0, 14);
  assert.ok(fwdScatter > sideScatter * 5, "Mie forward diffraction peak must exceed side scattering");

  const [ar, ag, ab] = agxTonemapRgb(4.2, 3.1, 2.0);
  assert.ok(ar >= 0 && ar <= 1 && ag >= 0 && ag <= 1 && ab >= 0 && ab <= 1);
  assert.ok(ar > ab);
});

test("Biome-reactive weather presets cover all 9 provinces and EndlessVolumetricSky disposes cleanly", () => {
  for (const id of PROVINCE_IDS) {
    const mood = selectBiomeCloudState(id, 0.75, 0.65);
    assert.ok(mood.presetId in SKY_PRESETS);
    assert.ok(mood.formationId in CLOUD_FORMATIONS);
    assert.ok(mood.coverage >= 0.2 && mood.coverage <= 0.85);
    assert.ok(mood.valleyMist > 0);
  }
  assert.equal(selectBiomeCloudState("montaneLarchAlpine", 0.8, 0.6).formationId, "lenticular-waves");
  assert.equal(selectBiomeCloudState("atlanticCoastalHeath", 0.2, 0.7).formationId, "stratocumulus-sea");

  const sky = createEndlessVolumetricSky({ qualitySteps: 80 });
  try {
    assert.equal(sky.skyMesh.name, "endless-volumetric-sky");
    assert.equal(sky.skyMesh.renderOrder, -1000);
    const basis = sky.getBeerShadowBasis("golden-cumulus");
    assert.ok(basis.halfExtent === ATMOS_CONSTANTS.BSM_HALF_EXTENT_M);
    assert.deepEqual(sky.getGpuResourceCounts(), { buffers: 0, textures: 0 });
  } finally {
    sky.dispose();
  }
  assert.deepEqual(sky.getGpuResourceCounts(), { buffers: 0, textures: 0 });
});
