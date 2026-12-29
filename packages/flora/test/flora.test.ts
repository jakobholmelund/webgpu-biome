import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  ALL_FLORA_SPECIES,
  FLORA_ARCHETYPES,
  FLORA_QUALITY_TIERS,
  FLORA_SCAN_CELL_IDS,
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

test("all 64 per-cell flora .avif scan files exist under budget and buildFloraCoverageMips preserves cutout coverage", () => {
  const assetsDir = resolve(import.meta.dirname, "../src/assets");
  let totalBytes = 0;
  for (const id of FLORA_SCAN_CELL_IDS) {
    for (const kind of ["albedo", "normal"] as const) {
      const st = statSync(resolve(assetsDir, `${id}.${kind}.avif`));
      assert.ok(st.size > 1_500, `${id}.${kind}.avif should exceed 1.5 KB, got ${st.size}`);
      totalBytes += st.size;
    }
  }
  assert.ok(totalBytes < 1_800_000, `total 64-file .avif bundle ${totalBytes} B should stay under 1.8 MB`);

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

test("all 7 flora archetypes support seeded variants, form shapes, and low-poly tier-1 LODs", () => {
  for (const arch of FLORA_ARCHETYPES) {
    const hi0 = makeArchetypeGeometry(arch, { variant: 0, tier: 0, form: 0 });
    const hi1 = makeArchetypeGeometry(arch, { variant: 1, tier: 0, form: 0 });
    const lo = makeArchetypeGeometry(arch, { variant: 0, tier: 1, form: 0 });
    assert.ok((lo.getIndex()?.count ?? 0) < (hi0.getIndex()?.count ?? 0) * 0.45, `${arch} tier 1 reduces triangles substantially`);
    const p0 = hi0.getAttribute("position").array as Float32Array;
    const p1 = hi1.getAttribute("position").array as Float32Array;
    let diff = 0;
    for (let i = 0; i < Math.min(p0.length, p1.length); i++) diff += Math.abs(p0[i] - p1[i]);
    assert.ok(diff > 0.5, `${arch} variant 0 vs 1 differ`);
    const loNorm = lo.getAttribute("normal");
    for (let i = 0; i < loNorm.count; i++) {
      const nLen = Math.hypot(loNorm.getX(i), loNorm.getY(i), loNorm.getZ(i));
      assert.ok(Math.abs(nLen - 1) < 1e-4, `${arch} tier 1 unit normal`);
    }
    hi0.dispose();
    hi1.dispose();
    lo.dispose();
  }

  for (const [arch, forms] of [
    ["cushion", [0]],
    ["rosette", [0, 1, 2, 3, 4, 5]],
    ["forb", [0]],
    ["fungi", [0, 1, 2, 3]],
    ["deadwood", [0]],
    ["bracket", [0, 1, 2]],
    ["epiphyte", [0, 1]],
  ] as const) {
    const posArrays: Float32Array[] = [];
    for (const form of forms) {
      const hi = makeArchetypeGeometry(arch, { variant: 0, tier: 0, form });
      const lo = makeArchetypeGeometry(arch, { variant: 0, tier: 1, form });
      const hiIdx = hi.getIndex()!;
      const loIdx = lo.getIndex()!;
      assert.ok(hi.getAttribute("position").count < 65536, `${arch} form ${form} uint16 range`);
      assert.ok(loIdx.count < hiIdx.count * 0.45, `${arch} form ${form} tier 1 reduces triangles substantially`);
      for (const geo of [hi, lo]) {
        const pos = geo.getAttribute("position");
        const norm = geo.getAttribute("normal");
        const idx = geo.getIndex()!;
        for (let i = 0; i < pos.count; i++) {
          assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
          const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
          assert.ok(Math.abs(nLen - 1) < 1e-4, `${arch} form ${form} unit normal`);
        }
        for (let i = 0; i < idx.count; i++) {
          const vi = idx.getX(i);
          assert.ok(vi >= 0 && vi < pos.count, `${arch} form ${form} index out of range`);
        }
      }
      posArrays.push(hi.getAttribute("position").array as Float32Array);
      hi.dispose();
      lo.dispose();
    }
    for (let i = 0; i < posArrays.length; i++) {
      for (let j = i + 1; j < posArrays.length; j++) {
        let fDiff = 0;
        for (let k = 0; k < Math.min(posArrays[i].length, posArrays[j].length); k++) {
          fDiff += Math.abs(posArrays[i][k] - posArrays[j][k]);
        }
        assert.ok(fDiff > 1 || posArrays[i].length !== posArrays[j].length, `${arch} form ${forms[i]} vs ${forms[j]} differ`);
      }
    }
  }
});

test("all 4 quality tiers scale triangles monotonically and bake valid aFloraAo + bent normals", () => {
  const formSpecs = [
    ["cushion", [0]],
    ["rosette", [0, 1, 2, 3, 4, 5]],
    ["forb", [0]],
    ["fungi", [0, 1, 2, 3]],
    ["deadwood", [0]],
    ["bracket", [0, 1, 2]],
    ["epiphyte", [0, 1]],
  ] as const;
  const tierSums: number[] = [];
  for (const q of FLORA_QUALITY_TIERS) {
    let sumTris = 0;
    for (const [arch, forms] of formSpecs) {
      for (const form of forms) {
        const g0 = makeArchetypeGeometry(arch, { variant: 0, tier: 0, form, quality: q });
        const g1 = makeArchetypeGeometry(arch, { variant: 0, tier: 1, form, quality: q });
        const t0 = (g0.getIndex()?.count ?? 0) / 3;
        const t1 = (g1.getIndex()?.count ?? 0) / 3;
        assert.ok(t1 < t0 * 0.45, `${q} ${arch}:${form} tier1 (${t1}) >= 45% of tier0 (${t0})`);
        assert.ok(g0.getAttribute("position").count < 65536, `${q} ${arch}:${form} uint16 range`);
        const ao = g0.getAttribute("aFloraAo");
        assert.ok(ao && ao.itemSize === 4 && ao.count === g0.getAttribute("position").count, `${q} ${arch}:${form} missing aFloraAo`);
        for (let i = 0; i < ao.count; i++) {
          const v = ao.getX(i);
          const bx = ao.getY(i);
          const by = ao.getZ(i);
          const bz = ao.getW(i);
          assert.ok(Number.isFinite(v) && v >= 0.05 && v <= 1.0001, `${q} ${arch}:${form} skyAo ${v}`);
          const bLen = Math.hypot(bx, by, bz);
          assert.ok(Math.abs(bLen - 1) < 1e-3, `${q} ${arch}:${form} bent normal not unit: ${bLen}`);
        }
        sumTris += t0;
        g0.dispose();
        g1.dispose();
      }
    }
    tierSums.push(sumTris);
  }
  for (let i = 1; i < tierSums.length; i++) {
    assert.ok(
      tierSums[i] > tierSums[i - 1],
      `expected ${FLORA_QUALITY_TIERS[i]} (${tierSums[i]}) > ${FLORA_QUALITY_TIERS[i - 1]} (${tierSums[i - 1]})`,
    );
  }
});

test("a kind keeps to its colonies, and stands between them only as evenly as its rule says", () => {
  const species = [FLORA_SPECIES.oxeyeDaisy], sampleAt = (x: number, z: number) => ({ x, z, height: 0, slopeDeg: 0, moisture: 0.5, soilPh: 0.6, fertility: 0.5, exposure: 0.5, shelter: 0, litter: 0, coniferShare: 0, mycorrhiza: 0 });
  // How many squares of 2 m have none, in a meadow of 40 m.
  const bare = (even?: number) => {
    const { instances, count } = scatterFlora({ x0: 0, z0: 0, width: 40, depth: 40, maxInstances: 20000, species, rules: [{ speciesIndex: 0, spacing: 0.45, colonyRadius: 3.4, suitability: () => 1, ...(even !== undefined && { even: () => even }) }], sampleAt }), seen = new Set<number>();
    for (let k = 0; k < count; k++) seen.add(Math.floor(instances[k * FLORA_STRIDE] / 2) + 20 * Math.floor(instances[k * FLORA_STRIDE + 2] / 2));
    return { empty: 400 - seen.size, count };
  };
  const asIs = bare(), none = bare(0), some = bare(0.4), all = bare(1);
  assert.deepEqual(none, asIs);
  assert.ok(asIs.empty > 20 && some.empty === 0 && all.empty === 0, `${asIs.empty}, ${some.empty}, ${all.empty}`);
  assert.ok(asIs.count < some.count && some.count < all.count);
});
