import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_SPECIES,
  FLORA_STRIDE,
  SEASON_CODE,
  buildFloraCoverageMips,
  evalFloraSeason,
  floraCoverage,
  makeArchetypeGeometry,
  makeTurfSuppressionGrid,
  scatterFlora,
  stampTurfSuppression,
} from "../src/index.ts";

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

test("evalFloraSeason models evergreen, heather, deciduous, vernal, autumnFungi (and herbaceous, below)", () => {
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

test("every season mode runs on through the new year without a jump", () => {
  for (const mode of Object.keys(SEASON_CODE) as (keyof typeof SEASON_CODE)[]) {
    const dec31 = evalFloraSeason(mode, 365);
    const jan1 = evalFloraSeason(mode, 1);
    for (const k of ["scale", "bloom", "autumn"] as const) assert.ok(Math.abs(dec31[k] - jan1[k]) < 0.02, `${mode} ${k}: ${dec31[k]} on Dec 31, ${jan1[k]} on Jan 1`);
  }
});

test("herbaceous ferns die back to the crown and lie brown until they unfurl again", () => {
  for (const id of ["ladyFern", "royalFern", "bracken"] as const) assert.equal(FLORA_SPECIES[id].season, "herbaceous", id);
  const winter = evalFloraSeason("herbaceous", 30);
  assert.ok(winter.scale < 0.15 && winter.autumn === 1, `January: dead fronds, low and brown (${JSON.stringify(winter)})`);
  const summer = evalFloraSeason("herbaceous", 200);
  assert.deepEqual(summer, { scale: 1, bloom: 0, autumn: 0 });
  const october = evalFloraSeason("herbaceous", 280);
  assert.ok(october.scale > 0.9 && october.autumn > 0.8, "October: still up, turned");
  const lateNov = evalFloraSeason("herbaceous", 330);
  assert.ok(lateNov.scale < 0.15, "collapsed by late November");
  // Bilberry, foxglove and cloudberry keep theirs: deciduous holds its winter size, the same either side of the year.
  assert.equal(evalFloraSeason("deciduous", 340).scale, evalFloraSeason("deciduous", 20).scale);
});

test("flora .avif scan atlases exist and buildFloraCoverageMips preserves cutout coverage", () => {
  const assetsDir = resolve(import.meta.dirname, "../src/assets");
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


test("scatterFlora's turf-suppression grid can be rebuilt from its packed rows and suppressesTurf flags", () => {
  const species = [FLORA_SPECIES.heather, FLORA_SPECIES.bluebell];
  const r = scatterFlora({
    x0: -20, z0: -15, width: 40, depth: 30, maxInstances: 2000, seed: 99, species,
    sampleAt: (x, z) => ({ x, z, height: 0, slopeDeg: 3, moisture: 0.4, soilPh: 0.3, fertility: 0.4, exposure: 0.6 + 0.01 * x, shelter: 0.2, litter: 0.3, coniferShare: 0, mycorrhiza: 0.4 }),
    rules: [
      { speciesIndex: 0, spacing: 0.7, colonyRadius: 4, suitability: (s) => s.exposure * 1.4, suppressesTurf: true },
      { speciesIndex: 1, spacing: 0.5, colonyRadius: 3, suitability: () => 0.6 },
    ],
  });
  assert.equal(r.suppressesTurf.length, r.count);
  let flagged = 0;
  const rebuilt = makeTurfSuppressionGrid(-20, -15, 40, 30);
  for (let i = 0; i < r.count; i++) {
    if (!r.suppressesTurf[i]) continue;
    flagged++;
    assert.equal(r.instances[i * FLORA_STRIDE + 3], 0, "only the heather rule suppresses turf");
    stampTurfSuppression(rebuilt, r.instances[i * FLORA_STRIDE], r.instances[i * FLORA_STRIDE + 2], r.instances[i * FLORA_STRIDE + 5]);
  }
  assert.ok(flagged > 20, `expected a heather colony core to suppress turf, got ${flagged}`);
  assert.deepEqual([rebuilt.nx, rebuilt.nz, rebuilt.cell], [r.gridNx, r.gridNz, r.gridCell]);
  assert.deepEqual(rebuilt.cells, r.turfSuppressGrid);
});
