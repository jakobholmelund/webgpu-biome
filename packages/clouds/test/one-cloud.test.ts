import assert from "node:assert/strict";
import test from "node:test";
import { SUN_SHARE_WGSL } from "../src/air/constants.ts";
import { ATMOS_LUT_WGSL } from "../src/air/luts.ts";
import { DOMES_FORM } from "../src/forms/domes.ts";
import { CLOUD_LIGHT_WGSL, DOMES_LEAN, MOST_LEAN, TOWERS_LEAN, leanOf } from "../src/forms/form.ts";
import { LAND_SHADE_WGSL } from "../src/sky/landshade.ts";
import { SUN_WAY_WGSL } from "../src/sky/sunway.ts";
import { TOWERS_FORM, TOWERS_SHADOW_WGSL } from "../src/forms/towers.ts";

const fn = (text: string, name: string) => { const from = text.indexOf(`fn ${name}(`); assert.ok(from >= 0, name); return text.slice(from, text.indexOf("\n}", from)); };

test("the eye, the sun's light and the shadow on the land ask for one cloud", () => {
  for (const other of [LAND_SHADE_WGSL, SUN_WAY_WGSL]) for (const name of ["domeMuch", "domeAt", "domeNear"]) assert.equal(fn(DOMES_FORM.body, name), fn(other, name), name);
  assert.match(DOMES_FORM.walk, /domeMuch\(/);
  for (const text of [fn(DOMES_FORM.body, "domeShade"), fn(DOMES_FORM.body, "cloudExact"), fn(LAND_SHADE_WGSL, "throughTo"), fn(SUN_WAY_WGSL, "walkToSun")]) { assert.match(text, /domeAt\(/); assert.match(text, /domeMuch\(/); };
  for (const name of ["heightGradient", "sampleWeather", "inCloudEnvelope"]) assert.equal(fn(TOWERS_FORM.body, name), fn(TOWERS_SHADOW_WGSL, name), name);
  assert.match(TOWERS_SHADOW_WGSL, /return sampleCloudDensity\(pos, 0\)/);
});

test("what a cloud takes of the light is written down in one place", () => {
  assert.match(CLOUD_LIGHT_WGSL, /SIGMA: f32 = 0\.085/);
  for (const text of [DOMES_FORM.body, DOMES_FORM.walk, TOWERS_FORM.body, TOWERS_FORM.walk, ...[LAND_SHADE_WGSL, SUN_WAY_WGSL].map((t) => t.replace(CLOUD_LIGHT_WGSL, "")), TOWERS_SHADOW_WGSL]) assert.doesNotMatch(text, /\b0\.085\b|\b0\.052\b|\b0\.046\b/);
});

test("clouds lean more by the minute, but never past the most", () => {
  for (const rate of [DOMES_LEAN, TOWERS_LEAN]) {
    assert.equal(leanOf(rate, 0), 0);
    assert.ok(leanOf(rate, 14 * 60) > 0 && leanOf(rate, 14 * 120) > leanOf(rate, 14 * 60));
    for (const hours of [1, 24, 1000]) assert.equal(leanOf(rate, 14 * 3600 * hours), MOST_LEAN);
  }
});

test("the clouds have the share of the sun that the blue is drawn with", () => {
  for (const text of [ATMOS_LUT_WGSL, DOMES_FORM.walk]) assert.ok(text.includes(SUN_SHARE_WGSL));
});
