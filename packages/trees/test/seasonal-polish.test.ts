import assert from "node:assert/strict";
import { test } from "node:test";
import { lifeStageSizes } from "../src/age.ts";
import { TIER_SHAPES, sheetPieces, woodPieces } from "../src/geometry.ts";
import { growTree } from "../src/grow.ts";
import { growSeasonalTree } from "../src/seasonal.ts";
import { auditBranchClearance } from "../src/seasonal/clearance.ts";
import { ALL_SPECIES } from "../src/species.ts";
import { OPEN_STAND } from "../src/stand.ts";
import type { Skeleton } from "../src/tree.ts";

const CROWN_PINES = ["Stone pine", "Aleppo pine", "Scots pine", "Monterey pine", "Torrey pine"] as const;
const WHORLED_PINES = ["Canary Island pine", "Corsican pine", "Eastern white pine"] as const;
const SHRUBS = ["Shrub", "Gorse", "Sea buckthorn", "Elder", "Scotch broom", "Blackthorn", "Grey willow"] as const;

function trunkRadiusAt(sk: Skeleton, height: number): number {
  let area = 0;
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.order[i] !== 0 || sk.order[p] !== 0) continue;
    const y0 = sk.y[p];
    const y1 = sk.y[i];
    if (y0 <= height && y1 >= height && y1 > y0 + 1e-6) {
      const t = (height - y0) / (y1 - y0);
      const r = sk.radius[p] + t * (sk.radius[i] - sk.radius[p]);
      area += r * r;
    }
  }
  return Math.sqrt(area);
}

function stemCount(sk: Skeleton): number {
  let n = 0;
  for (let i = 0; i < sk.count; i++) if (sk.parent[i] < 0) n++;
  return n;
}

test("conifer and pine saplings scale skeleton density, flushes, and clump budget smoothly with maturity", () => {
  for (const name of ["Spruce", "Douglas fir", "Stone pine", "Scots pine", "Oak", "Beech"]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const stages = lifeStageSizes(sp);
    const sapling = stages[0].size;
    const sapTree = growSeasonalTree(sp, sapling, 17, OPEN_STAND);
    const matureTree = growSeasonalTree(sp, sp, 17, OPEN_STAND);

    assert.ok(
      sapTree.skeleton.count < matureTree.skeleton.count * 0.78,
      `${name} sapling nodes (${sapTree.skeleton.count}) should stay well below mature (${matureTree.skeleton.count})`,
    );
    assert.ok(
      sapTree.clumps.count < matureTree.clumps.count,
      `${name} sapling clumps (${sapTree.clumps.count}) should be fewer than mature (${matureTree.clumps.count})`,
    );
    let maxY = 0;
    for (let i = 0; i < sapTree.skeleton.count; i++) maxY = Math.max(maxY, sapTree.skeleton.y[i]);
    assert.ok(maxY >= sapling.height * 0.85 && maxY <= sapling.height + 1e-4, `${name} sapling maxY=${maxY} vs target=${sapling.height}`);
    assert.equal(auditBranchClearance(sapTree, OPEN_STAND).pairs, 0, `${name} sapling should have 0 wood contacts`);

    if (sp.architecture === "conifer") {
      const sKind = sp.leafKind === "needle" ? 0 : 1;
      const sheets = sheetPieces([sapTree], [sKind], false);
      assert.ok(sheets.index.length > 0, `${name} sapling should produce sheets`);
    }
  }
});

test("all 8 pine species clear 3D contacts, preserve DBH, and enable joinedForks on crown pines only", () => {
  for (const name of [...CROWN_PINES, ...WHORLED_PINES]) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const isCrown = (CROWN_PINES as readonly string[]).includes(name);
    const opts = isCrown ? { pineBuds: "competing" as const, pineFoliage: "boughs" as const } : {};
    const tree = growSeasonalTree(sp, sp, 17, OPEN_STAND, opts);
    assert.equal(Boolean(tree.joinedForks), isCrown, `${name} joinedForks should be ${isCrown}`);
    assert.equal(auditBranchClearance(tree, OPEN_STAND).pairs, 0, `${name} should have 0 wood contacts`);
    const dbh = trunkRadiusAt(tree.skeleton, 1.3716);
    assert.ok(
      Math.abs(dbh - sp.trunkRadius) <= 0.004,
      `${name} DBH ${dbh.toFixed(4)} drifted from surveyed ${sp.trunkRadius}`,
    );
  }
});

test("Lombardy poplar resolves fastigiate 3D wood contacts while keeping its narrow columnar crown", () => {
  const sp = ALL_SPECIES.find((s) => s.name === "Lombardy poplar")!;
  for (const seed of [7, 17, 31]) {
    const tree = growSeasonalTree(sp, sp, seed, OPEN_STAND);
    const audit = auditBranchClearance(tree, OPEN_STAND);
    assert.ok(audit.pairs <= 15, `Lombardy poplar seed ${seed} contacts=${audit.pairs} > 15`);
    assert.equal(tree.joinedForks, true);
    let maxR = 0;
    for (let i = 0; i < tree.clumps.count; i++) {
      maxR = Math.max(maxR, Math.hypot(tree.clumps.x[i], tree.clumps.z[i]) + tree.clumps.radius[i]);
    }
    assert.ok(maxR <= sp.crownRadius + 0.05, `Lombardy poplar seed ${seed} maxR=${maxR.toFixed(2)} exceeded ${sp.crownRadius}`);
    assert.ok(maxR / sp.height < 0.25, `Lombardy poplar lost columnar ratio (${(maxR / sp.height).toFixed(3)})`);
  }
});

test("all 6 shrub species preserve multi-stem collars, 0 wood contacts, and valid wood/foliage geometry", () => {
  for (const name of SHRUBS) {
    const sp = ALL_SPECIES.find((s) => s.name === name)!;
    const classic = growTree(sp, sp, 17, OPEN_STAND);
    const seasonal = growSeasonalTree(sp, sp, 17, OPEN_STAND);
    assert.equal(stemCount(seasonal.skeleton), stemCount(classic.skeleton), `${name} stem count should match Classic`);
    assert.ok(stemCount(seasonal.skeleton) >= 2, `${name} should have >= 2 stems`);
    assert.equal(auditBranchClearance(seasonal, OPEN_STAND).pairs, 0, `${name} should have 0 wood contacts`);
    assert.ok(seasonal.clumps.count >= 40, `${name} should carry foliage clumps (${seasonal.clumps.count})`);
    const wood = woodPieces([seasonal], TIER_SHAPES[0], false, true);
    assert.ok(wood.index.length > 0, `${name} should build near wood geometry`);
  }
});
