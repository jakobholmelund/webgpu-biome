import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDetail } from "webgpu-trees";
import {
  BIOME_PRESET_ALIASES,
  BIOME_QUALITY_PRESETS,
  biomeDetailForPreset,
  biomeQualityLevel,
  resolveBiomeDetail,
} from "../src/index.ts";
import { DEFAULT_ROCK_DETAIL, evalRockVertexWorld, evalRockVisibility, resolveRockDetail } from "webgpu-rocks";
import { DEFAULT_FLORA_DETAIL, evalFloraVisibility, resolveFloraDetail } from "webgpu-flora";

test("resolveFloraDetail clamps ranges and evalFloraVisibility thins monotonically", () => {
  const clamped = resolveFloraDetail({ rangeScale: 99, densityScale: -1, minScreenPx: 50, frustumCull: false });
  assert.equal(clamped.rangeScale, 3);
  assert.equal(clamped.densityScale, 0.05);
  assert.equal(clamped.minScreenPx, 6);
  assert.equal(clamped.frustumCull, false);

  const def = resolveFloraDetail();
  assert.deepEqual(def, DEFAULT_FLORA_DETAIL);

  // Off-cone plant culls when frustumCull=true and renders when frustumCull=false.
  assert.equal(
    evalFloraVisibility({ away: 12, maxRange: 60, height: 0.45, seasonScale: 1, seed: 17, inFrustum: false }).visible,
    false,
  );
  assert.equal(
    evalFloraVisibility({
      away: 12,
      maxRange: 60,
      height: 0.45,
      seasonScale: 1,
      seed: 17,
      inFrustum: false,
      detail: { frustumCull: false },
    }).visible,
    true,
  );

  // Too small in screen pixels culls cleanly.
  assert.equal(
    evalFloraVisibility({
      away: 120,
      maxRange: 200,
      height: 0.12,
      seasonScale: 1,
      seed: 17,
      detail: { minScreenPx: 2.0 },
      pxPerMetreAt1m: 800,
    }).visible,
    false,
  );

  // Density scaling keeps strictly monotonically non-decreasing subset across seeds.
  let keptQuarter = 0;
  let keptFull = 0;
  for (let s = 1; s <= 200; s++) {
    if (evalFloraVisibility({ away: 15, maxRange: 80, height: 0.5, seasonScale: 1, seed: s, detail: { densityScale: 0.25 } }).visible) {
      keptQuarter++;
    }
    if (evalFloraVisibility({ away: 15, maxRange: 80, height: 0.5, seasonScale: 1, seed: s, detail: { densityScale: 1 } }).visible) {
      keptFull++;
    }
  }
  assert.ok(keptQuarter > 20 && keptQuarter < 80, `Expected ~50/200 at densityScale 0.25, got ${keptQuarter}`);
  assert.equal(keptFull, 200);
});

test("resolveRockDetail and evalRockVisibility preserve visible/depth parity", () => {
  const def = resolveRockDetail();
  assert.deepEqual(def, DEFAULT_ROCK_DETAIL);

  const inst = { x: 10, y: 2, z: -8, height: 3.2, radius: 2.5, yaw: 0.8, seed: 42 };
  const halfRange = evalRockVisibility({ away: 120, maxRange: 200, height: inst.height, seed: inst.seed, detail: { rangeScale: 0.5 } });
  assert.equal(halfRange.visible, false);
  assert.equal(evalRockVertexWorld([0, 1, 0], inst, 0.35, 120, 200, { rangeScale: 0.5 }), null);

  const scaled = evalRockVisibility({ away: 92, maxRange: 100, height: inst.height, seed: inst.seed, detail: { rangeScale: 1 } });
  assert.equal(scaled.visible, true);
  assert.ok(scaled.scale > 0.6 && scaled.scale < 1);
  const wv = evalRockVertexWorld([0.5, 1, 0.2], inst, 0.35, 92, 100, { rangeScale: 1 });
  assert.ok(wv !== null && Number.isFinite(wv[0]) && Number.isFinite(wv[1]) && Number.isFinite(wv[2]));
});

test("biomeDetailForPreset and resolveBiomeDetail validate all presets and nested overrides", () => {
  for (const preset of BIOME_QUALITY_PRESETS) {
    const d = biomeDetailForPreset(preset);
    assert.equal(d.preset, preset);
    assert.deepEqual(checkDetail(d.trees), []);
    assert.ok(d.grass.amount > 0 && d.grass.amount <= 1);
  }

  const base = biomeDetailForPreset("balanced");
  const patched = resolveBiomeDetail(base, {
    trees: { farMode: "splat", nearPx: 300, farPx: 400, impostorPx: 380, occlusion: "off" },
    grass: { amount: 0.4, distance: { horizonLod: false }, transitions: { reachScale: 0.6 } },
    flora: { rangeScale: 0.8, frustumCull: false },
    rocks: { depthPrepass: false },
  });
  assert.equal(patched.preset, "custom");
  assert.deepEqual(checkDetail(patched.trees), []);
  assert.ok(patched.trees.impostorPx <= patched.trees.farPx * 0.8);
  assert.equal(patched.trees.occlusion, "off");
  assert.equal(patched.grass.amount, 0.4);
  assert.equal(patched.grass.distance.horizonLod, false);
  assert.equal(patched.grass.transitions.reachScale, 0.6);
  assert.equal(patched.flora.frustumCull, false);
  assert.equal(patched.rocks.depthPrepass, false);

  // Mutual exclusion across pipeline modes (`modes.*` and legacy nested overrides)
  const pomMode = resolveBiomeDetail(biomeDetailForPreset("balanced"), { modes: { terrain: "standard+pom" } });
  assert.equal(pomMode.modes.terrain, "standard+pom");
  assert.equal(pomMode.cbt.enabled, false);
  assert.equal(pomMode.post.groundPom, true);

  const cbtLegacy = resolveBiomeDetail(pomMode, { cbt: { enabled: true } });
  assert.equal(cbtLegacy.modes.terrain, "cbt");
  assert.equal(cbtLegacy.cbt.enabled, true);
  assert.equal(cbtLegacy.post.groundPom, false);

  const pomLegacy = resolveBiomeDetail(cbtLegacy, { post: { groundPom: true } });
  assert.equal(pomLegacy.modes.terrain, "standard+pom");
  assert.equal(pomLegacy.cbt.enabled, false);
  assert.equal(pomLegacy.post.groundPom, true);

  const postModes = resolveBiomeDetail(biomeDetailForPreset("ultra"), { modes: { rocks: "instanced", shadows: "baked", post: "filmic" } });
  assert.equal(postModes.modes.rocks, "instanced");
  assert.equal(postModes.clusters.enabled, false);
  assert.equal(postModes.modes.shadows, "baked");
  assert.equal(postModes.post.nearShadows, false);
  assert.equal(postModes.modes.post, "filmic");
  assert.equal(postModes.post.enabled, true);
  assert.equal(postModes.post.ao, false);
  assert.equal(postModes.post.godRays, 0);

  const noPost = resolveBiomeDetail(postModes, { modes: { post: "none" } });
  assert.equal(noPost.modes.post, "none");
  assert.equal(noPost.post.enabled, false);

  const fast = biomeDetailForPreset("fast");
  assert.equal(fast.trees.farMode, "hybrid");
  assert.ok(fast.trees.impostorPx <= 64);
  assert.equal(resolveBiomeDetail(biomeDetailForPreset("balanced"), fast).preset, "fast");
  assert.equal(resolveBiomeDetail(biomeDetailForPreset("balanced"), { preset: "fast", trees: { farMode: "splat" } }).preset, "custom");
});

test("the four levels go from dear to cheap in everything they set, and the two old names still mean what they did", () => {
  assert.deepEqual([...BIOME_QUALITY_PRESETS], ["ultra", "high", "medium", "low"]);
  const all = BIOME_QUALITY_PRESETS.map((name) => biomeDetailForPreset(name));
  const falls = (what: string, of: (d: (typeof all)[number]) => number) => all.slice(1).forEach((d, i) => assert.ok(of(d) <= of(all[i]), `${what}: ${d.preset} has more than ${all[i].preset}`));
  falls("grass", (d) => d.grass.amount);
  falls("the grass's reach", (d) => d.grass.transitions.reachScale);
  falls("tufts", (d) => d.grass.transitions.tuftShare);
  falls("the plants' reach", (d) => d.flora.rangeScale);
  falls("plants", (d) => d.flora.densityScale);
  falls("the rocks' reach", (d) => d.rocks.rangeScale);
  falls("the twigs' reach", (d) => d.trees.twigReach);
  falls("the trees' reach", (d) => d.trees.range);
  falls("near trees", (d) => -d.trees.nearPx);
  falls("mid trees", (d) => -d.trees.farPx);
  falls("the ground's edges", (d) => (d.cbt.enabled ? 1 / d.cbt.targetEdgePx : 0));
  falls("the shadow's pages", (d) => (d.vsm.enabled ? d.vsm.maxDirtyPagesPerFrame : 0));
  falls("motes", (d) => d.post.particles);

  for (const [old, level] of Object.entries(BIOME_PRESET_ALIASES) as [keyof typeof BIOME_PRESET_ALIASES, "high" | "low"][]) {
    const { preset, ...body } = biomeDetailForPreset(old), { preset: name, ...same } = biomeDetailForPreset(level);
    assert.deepEqual([preset, name], [old, level]);
    assert.deepEqual(body, same);
    assert.equal(biomeQualityLevel(old), level);
    // (A host that keeps the old name gets it back, also through a change and back.)
    assert.equal(resolveBiomeDetail(undefined, old).preset, old);
    assert.equal(resolveBiomeDetail(undefined, { preset: old }).preset, old);
    const changed = resolveBiomeDetail(biomeDetailForPreset(old), { grass: { amount: 0.3 } });
    assert.equal(changed.preset, "custom");
    assert.equal(resolveBiomeDetail(biomeDetailForPreset(old), { grass: { amount: body.grass.amount } }).preset, old);
  }
  assert.equal(resolveBiomeDetail().preset, "high");
  for (const word of ["custom", "best", "", "toString", undefined, null, 3]) assert.equal(biomeQualityLevel(word), undefined);
  assert.equal(resolveBiomeDetail(undefined, "best" as "low").preset, "high");
});
