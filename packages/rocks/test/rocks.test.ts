import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { ALL_ROCK_SPECIES, ROCK_ARCHETYPES, ROCK_SCAN_IDS, ROCK_SPECIES, cliffFormForScanLayer, evalRockDistanceScale, evalRockVertexWorld, makeRockGeometry, type RockCliffForm } from "../src/index.ts";

test("all 14 ROCK_SPECIES have valid positive dimensions, embed fractions, and hex colors", () => {
  assert.equal(ALL_ROCK_SPECIES.length, 14);
  const hexRe = /^#[0-9a-f]{6}$/i;
  for (const sp of ALL_ROCK_SPECIES) {
    assert.ok(Number.isFinite(sp.height) && sp.height > 0, `${sp.id} height`);
    assert.ok(Number.isFinite(sp.radius) && sp.radius > 0, `${sp.id} radius`);
    assert.ok(sp.embed >= 0.15 && sp.embed <= 0.5, `${sp.id} embed (${sp.embed})`);
    assert.ok(sp.maxRange >= 80, `${sp.id} maxRange`);
    assert.match(sp.baseColor, hexRe, `${sp.id} baseColor`);
    assert.match(sp.veinColor, hexRe, `${sp.id} veinColor`);
    assert.match(sp.lichenColor, hexRe, `${sp.id} lichenColor`);
  }
});

test("all 4 rock archetype geometries have finite positions, embedded bases, unit normals, and valid indices", () => {
  assert.equal(ROCK_ARCHETYPES.length, 4);
  for (const arch of ROCK_ARCHETYPES) {
    const geo = makeRockGeometry(arch);
    const pos = geo.getAttribute("position");
    const norm = geo.getAttribute("normal");
    const uvAttr = geo.getAttribute("uv");
    const part = geo.getAttribute("aRockPart");
    const idx = geo.getIndex();

    assert.ok(pos && pos.count >= 42, `${arch} positions`);
    assert.ok(norm && norm.count === pos.count, `${arch} normals`);
    assert.ok(uvAttr && uvAttr.count === pos.count, `${arch} uvs`);
    assert.ok(part && part.count === pos.count, `${arch} aRockPart`);
    assert.ok(idx && idx.count >= 60, `${arch} indices`);

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(y) && Number.isFinite(pos.getZ(i)));
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
      assert.ok(Math.abs(nLen - 1) < 1e-4, `${arch} normal ${i} not unit: ${nLen}`);
    }
    assert.ok(minY < -0.15, `${arch} base should embed below y = 0 (minY=${minY})`);
    assert.ok(maxY > 0.35, `${arch} crest should rise above ground (maxY=${maxY})`);
    for (let i = 0; i < idx.count; i++) {
      const vi = idx.getX(i);
      assert.ok(vi >= 0 && vi < pos.count, `${arch} index out of range`);
    }
    geo.dispose();
  }
});

test("all 12 rock & moss .avif PBR scan files exist and every species has valid scanLayer/texScale", () => {
  const assetsDir = resolve(import.meta.dirname, "../src/assets");
  for (const id of ROCK_SCAN_IDS) {
    for (const kind of ["albedo", "normal"] as const) {
      const p = resolve(assetsDir, `${id}.${kind}.avif`);
      const st = statSync(p);
      assert.ok(st.size > 10_000, `${id}.${kind}.avif should exceed 10 KB, got ${st.size}`);
    }
  }
  for (const sp of ALL_ROCK_SPECIES) {
    assert.ok(Number.isInteger(sp.scanLayer) && sp.scanLayer >= 0 && sp.scanLayer <= 4, `${sp.id} scanLayer ${sp.scanLayer}`);
    assert.ok(Number.isFinite(sp.texScale) && sp.texScale > 0, `${sp.id} texScale ${sp.texScale}`);
  }
});

test("evalRockVertexWorld with only its required arguments returns finite coordinates (unbounded range scales by one)", () => {
  // PROJECT_REVIEW.md: the default maxRange = Infinity reached the fade as Infinity / Infinity and returned NaN.
  const sp = ROCK_SPECIES.graniteErratic;
  const inst = { x: 4, y: 1.5, z: -2, height: sp.height, radius: sp.radius, yaw: 0.7, seed: 123 };
  const world = evalRockVertexWorld([0.5, 0.8, -0.25], inst, sp.embed);
  assert.ok(world, "an unbounded range never culls");
  for (const v of world) assert.ok(Number.isFinite(v), `coordinate ${v} is finite`);
  // Scale one: the same as an in-range rock well inside a finite fade.
  assert.deepEqual(world, evalRockVertexWorld([0.5, 0.8, -0.25], inst, sp.embed, 0, 1000));
  assert.equal(evalRockDistanceScale(0, Infinity), 1);
  assert.equal(evalRockDistanceScale(1e9, Infinity), 1);
  // Finite ranges keep their fade: full size near, faded at the edge, culled beyond.
  assert.equal(evalRockDistanceScale(10, 100), 1);
  assert.ok(evalRockDistanceScale(95, 100) < 1 && evalRockDistanceScale(95, 100) > 0.6);
  assert.equal(evalRockDistanceScale(100, 100), 0);
});

test("a crag is a steep-sided block with a level crest, not a dome", () => {
  const g = makeRockGeometry("cliff");
  const p = g.attributes.position.array as Float32Array;
  const n = g.attributes.normal.array as Float32Array;
  // The crest along the crag: the highest point in each tenth of its length, over the middle eight tenths.
  const crest = new Array(11).fill(-Infinity);
  let mid = 0;
  let steep = 0;
  for (let i = 0; i < p.length; i += 3) {
    const bin = Math.round(((p[i] + 1.05) / 2.1) * 10);
    crest[bin] = Math.max(crest[bin], p[i + 1]);
    if (p[i + 1] > 0.1 && p[i + 1] < 0.8) {
      mid++;
      if (Math.abs(n[i + 1]) < 0.3) steep++;
    }
  }
  const inner = crest.slice(1, 10);
  assert.ok(Math.max(...inner) - Math.min(...inner) < 0.25, `crest ${inner.map((v) => v.toFixed(2)).join(" ")}`);
  assert.ok(Math.min(...inner) > 0.8, "the crest stays high along the crag");
  assert.ok(steep / mid > 0.5, `most of the mid-height surface is near-vertical (${(steep / mid).toFixed(2)})`);
});

test("rock geometry supports 3 variants per form, tier-1 low-poly LODs, and all 4 lithology cliff forms", () => {
  const cliffForms: RockCliffForm[] = ["bedded", "foliated", "columnar", "massive"];
  assert.equal(cliffFormForScanLayer(0), "massive");
  assert.equal(cliffFormForScanLayer(1), "foliated");
  assert.equal(cliffFormForScanLayer(2), "bedded");
  assert.equal(cliffFormForScanLayer(4), "columnar");

  for (const arch of ROCK_ARCHETYPES) {
    const hi = makeRockGeometry(arch, { variant: 0, tier: 0 });
    const lo = makeRockGeometry(arch, { variant: 0, tier: 1 });
    assert.ok((lo.index?.count ?? 0) < (hi.index?.count ?? 0) * 0.45, `${arch} tier 1 reduces triangles substantially`);
    const v0 = hi.getAttribute("position").array as Float32Array;
    const v1 = makeRockGeometry(arch, { variant: 1, tier: 0 }).getAttribute("position").array as Float32Array;
    const v2 = makeRockGeometry(arch, { variant: 2, tier: 0 }).getAttribute("position").array as Float32Array;
    let diff01 = 0;
    let diff12 = 0;
    for (let i = 0; i < Math.min(v0.length, v1.length, v2.length); i++) {
      diff01 += Math.abs(v0[i] - v1[i]);
      diff12 += Math.abs(v1[i] - v2[i]);
    }
    assert.ok(diff01 > 1, `${arch} variant 0 vs 1 differ`);
    assert.ok(diff12 > 1, `${arch} variant 1 vs 2 differ`);
  }

  for (const cliffForm of cliffForms) {
    const g = makeRockGeometry("cliff", { cliffForm, variant: 1, tier: 0 });
    const p = g.attributes.position.array as Float32Array;
    const n = g.attributes.normal.array as Float32Array;
    let maxY = -Infinity;
    let frontZ = 0;
    let rearZ = 0;
    for (let i = 0; i < p.length; i += 3) {
      assert.ok(Number.isFinite(p[i]) && Number.isFinite(p[i + 1]) && Number.isFinite(p[i + 2]));
      const nLen = Math.hypot(n[i], n[i + 1], n[i + 2]);
      assert.ok(Math.abs(nLen - 1) < 1e-4, `${cliffForm} unit normal`);
      if (p[i + 1] > maxY) maxY = p[i + 1];
      if (p[i + 2] > 0.2) frontZ++;
      if (p[i + 2] < -0.2) rearZ++;
    }
    assert.ok(maxY > 0.85, `${cliffForm} keeps crest height`);
    assert.ok(frontZ > 0 && rearZ > 0, `${cliffForm} spans front face and rear hillside skirt`);
  }
});
