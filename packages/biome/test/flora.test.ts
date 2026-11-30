import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { ALL_SPECIES } from "webgpu-trees";
import { BARE_GROUND, type EcotoneRules, solveBiomeStrata } from "../src/ecotone.ts";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_SPECIES,
  FLORA_STRIDE,
  buildFloraCoverageMips,
  evalFloraSeason,
  floraCoverage,
  makeArchetypeGeometry,
} from "../src/flora/index.ts";
import { makePresetTerrain } from "../src/substrate.ts";

test("all 28 FLORA_SPECIES have valid positive dimensions and hex colors", () => {
  assert.equal(ALL_FLORA_SPECIES.length, 28);
  const hexRe = /^#[0-9a-f]{6}$/i;
  for (const sp of ALL_FLORA_SPECIES) {
    assert.ok(Number.isFinite(sp.height) && sp.height > 0, `${sp.id} height`);
    assert.ok(Number.isFinite(sp.radius) && sp.radius > 0, `${sp.id} radius`);
    assert.ok(sp.maxRange > 5, `${sp.id} maxRange`);
    assert.match(sp.foliageColor, hexRe, `${sp.id} foliageColor`);
    assert.match(sp.baseColor, hexRe, `${sp.id} baseColor`);
    assert.match(sp.accentColor, hexRe, `${sp.id} accentColor`);
  }
});

test("all 7 archetype geometries produce finite attributes, valid indices, and unit normals", () => {
  assert.equal(FLORA_ARCHETYPES.length, 7);
  for (const arch of FLORA_ARCHETYPES) {
    const geo = makeArchetypeGeometry(arch);
    const pos = geo.getAttribute("position");
    const norm = geo.getAttribute("normal");
    const uvAttr = geo.getAttribute("uv");
    const part = geo.getAttribute("aFloraPart");
    const idx = geo.getIndex();

    assert.ok(pos && pos.count >= 12, `${arch} positions`);
    assert.ok(norm && norm.count === pos.count, `${arch} normals`);
    assert.ok(uvAttr && uvAttr.count === pos.count, `${arch} uvs`);
    assert.ok(part && part.count === pos.count, `${arch} aFloraPart`);
    assert.ok(idx && idx.count >= 12, `${arch} indices`);

    for (let i = 0; i < pos.count; i++) {
      assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
      const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
      assert.ok(Math.abs(nLen - 1) < 1e-4, `${arch} normal ${i} not unit: ${nLen}`);
    }
    for (let i = 0; i < idx.count; i++) {
      const vi = idx.getX(i);
      assert.ok(vi >= 0 && vi < pos.count, `${arch} index out of range`);
    }
    geo.dispose();
  }
});

test("evalFloraSeason models evergreen, heather, deciduous, vernal, and autumnFungi", () => {
  assert.deepEqual(evalFloraSeason("evergreen", 15), { scale: 1, bloom: 1, autumn: 0 });

  const hAug = evalFloraSeason("heather", 225);
  const hJan = evalFloraSeason("heather", 15);
  assert.ok(hAug.bloom > 0.85, `August heather should peak, got ${hAug.bloom}`);
  assert.equal(hJan.bloom, 0);

  const dSum = evalFloraSeason("deciduous", 175);
  const dAut = evalFloraSeason("deciduous", 285);
  assert.equal(dSum.scale, 1);
  assert.ok(dAut.autumn > 0.85, `autumn russet turn should peak, got ${dAut.autumn}`);

  const vSpring = evalFloraSeason("vernal", 115);
  const vLate = evalFloraSeason("vernal", 195);
  const vWin = evalFloraSeason("vernal", 15);
  assert.ok(vSpring.bloom > 0.8 && vSpring.scale > 0.8);
  assert.ok(vLate.scale < 0.3 && vLate.bloom === 0);
  assert.equal(vWin.scale, 0);

  const fOct = evalFloraSeason("autumnFungi", 278);
  const fJan = evalFloraSeason("autumnFungi", 15);
  assert.ok(fOct.scale > 0.85);
  assert.equal(fJan.scale, 0);
});

test("solveBiomeStrata scatters undergrowth deterministically and suppresses turf under heather cushions", () => {
  const substrate = makePresetTerrain("coastal-dunes", 120, 2);
  const rules: EcotoneRules = {
    treeSpacing: 9,
    maxTrees: 80,
    rockSlopeDeg: 30,
    maxCanopyShelterForGrass: 0.7,
    maxLitterForGrass: 0.75,
    overstory: [
      { speciesName: "Scots pine", weight: 1.5, role: "canopy", niche: { elevation: [2, 16], maxSlopeDeg: 28 } },
    ],
    flora: [
      { speciesId: FLORA_SPECIES.heather.id, spacing: 1.2, colonyRadius: 6, weight: 1.4, suppressesTurf: true, niche: { maxSlopeDeg: 28 } },
      { speciesId: FLORA_SPECIES.bracken.id, spacing: 2.0, colonyRadius: 4, weight: 1.1, niche: { maxSlopeDeg: 28 } },
      { speciesId: FLORA_SPECIES.flyAgaric.id, spacing: 3.0, colonyRadius: 3, weight: 1.0, minMycorrhiza: 0.25, niche: { maxSlopeDeg: 24 } },
    ],
    epiphytes: [
      { speciesId: FLORA_SPECIES.climbingIvy.id, hostSpecies: ["Scots pine"], attachment: "trunk-vine", chance: 1.0 },
      { speciesId: FLORA_SPECIES.tinderConk.id, hostSpecies: ["Scots pine"], attachment: "trunk-shelf", chance: 1.0 },
      { speciesId: FLORA_SPECIES.beardLichen.id, hostSpecies: ["Scots pine"], attachment: "bough-curtain", chance: 1.0 },
    ],
    turf: [
      { row: 0, weight: 1.2, niche: { maxSlopeDeg: 30 } },
    ],
  };

  const a = solveBiomeStrata({ substrate, rules, treeSpecies: ALL_SPECIES, mapCell: 1, canopyCell: 2, seed: 77 });
  const b = solveBiomeStrata({ substrate, rules, treeSpecies: ALL_SPECIES, mapCell: 1, canopyCell: 2, seed: 77 });

  assert.ok(a.floraCount > 50, `expected > 50 flora instances, got ${a.floraCount}`);
  assert.equal(a.flora.length, a.floraCount * FLORA_STRIDE);
  assert.deepEqual(a.flora, b.flora);

  // Confirm Stage 2.6 host-tree epiphytes (climbingIvy, tinderConk, beardLichen) attached cleanly.
  const epiphyteIndices = new Set([
    ALL_FLORA_SPECIES.findIndex((s) => s.id === "climbingIvy"),
    ALL_FLORA_SPECIES.findIndex((s) => s.id === "tinderConk"),
    ALL_FLORA_SPECIES.findIndex((s) => s.id === "beardLichen"),
  ]);
  let epiphyteCount = 0;
  for (let i = 0; i < a.floraCount; i++) {
    if (epiphyteIndices.has(Math.round(a.flora[i * FLORA_STRIDE + 3]))) epiphyteCount++;
  }
  assert.ok(epiphyteCount > 0, `expected attached epiphytes on Scots pine hosts, got ${epiphyteCount}`);

  // Confirm turf suppression stamped BARE_GROUND under dense heather cushions.
  let bareCount = 0;
  for (let k = 0; k < a.grassMap.ids.length; k++) {
    if (a.grassMap.ids[k] === BARE_GROUND) bareCount++;
  }
  assert.ok(bareCount > 0, "heather suppressesTurf should stamp BARE_GROUND cells");
});

test("flora .avif scan atlases exist and buildFloraCoverageMips preserves cutout coverage", () => {
  const assetsDir = resolve(import.meta.dirname, "../src/flora/assets");
  for (const file of ["flora.albedo.avif", "flora.normal.avif"]) {
    const st = statSync(resolve(assetsDir, file));
    assert.ok(st.size > 50_000, `${file} should exceed 50 KB, got ${st.size}`);
  }

  // Synthetic 512x256 (4x2 grid of 128x128 cells): thin branching stems in cell 0, opaque in cell 7.
  const cell = 128;
  const W = cell * 4;
  const H = cell * 2;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const col = Math.floor(x / cell);
      const row = Math.floor(y / cell);
      const idx = row * 4 + col;
      const lx = x % cell;
      const ly = y % cell;
      const o = (y * W + x) * 4;
      data[o] = 90;
      data[o + 1] = 140;
      data[o + 2] = 60;
      if (idx === 7) {
        data[o + 3] = 255;
      } else {
        const stem = Math.abs(lx - 64) <= 2 || Math.abs(lx - ly) <= 2;
        data[o + 3] = stem ? 255 : 0;
      }
    }
  }
  const mips = buildFloraCoverageMips({ data, width: W, height: H }, cell, 0.5, [0.1, 0.05, 0.04, 0.05, 0.05, 0.08, 0, 0]);
  assert.ok(mips.length >= 4);
  const alphaPlane = (rgba: Uint8Array): Float32Array => {
    const a = new Float32Array(rgba.length / 4);
    for (let i = 0; i < a.length; i++) a[i] = rgba[i * 4 + 3] / 255;
    return a;
  };
  const baseCov = floraCoverage(alphaPlane(mips[0].data), mips[0].width, mips[0].height, cell, 0.5);
  for (let l = 1; l <= 3; l++) {
    const s = cell >> l;
    const covs = floraCoverage(alphaPlane(mips[l].data), mips[l].width, mips[l].height, s, 0.5);
    assert.ok(
      Math.abs(covs[0] - baseCov[0]) <= 0.12 && covs[0] > 0.04,
      `mip ${l} cell 0 coverage ${covs[0].toFixed(3)} drifted from base ${baseCov[0].toFixed(3)}`,
    );
  }
  const mip2Cov = floraCoverage(alphaPlane(mips[2].data), mips[2].width, mips[2].height, cell >> 2, 0.5);
  assert.equal(mip2Cov[7], 1);
});

test("all 28 flora species have valid reference plates in lab/references/flora/", () => {
  const refsDir = resolve(import.meta.dirname, "../lab/references/flora");
  const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  for (const sp of ALL_FLORA_SPECIES) {
    const p = resolve(refsDir, `${kebab(sp.id)}.jpg`);
    const st = statSync(p);
    assert.ok(st.size > 15_000, `${p} should exceed 15 KB, got ${st.size}`);
  }
});
