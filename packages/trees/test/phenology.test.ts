import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { ALL_SPECIES, evalTreeSpeciesPhenology, isDeciduousTree } from "../src/index.ts";

test("isDeciduousTree separates broadleaves & European larch from evergreen conifers and palms", () => {
  const byName = new Map(ALL_SPECIES.map((s) => [s.name, s]));
  for (const name of ["Oak", "Beech", "Silver birch", "Black alder", "European larch", "Sugar maple"]) {
    const sp = byName.get(name);
    assert.ok(sp, `missing ${name}`);
    assert.equal(isDeciduousTree(sp), true, `${name} should be deciduous`);
  }
  for (const name of ["Scots pine", "Spruce", "Douglas fir", "Canary date palm", "Coast live oak", "Gorse"]) {
    const sp = byName.get(name);
    assert.ok(sp, `missing ${name}`);
    assert.equal(isDeciduousTree(sp), false, `${name} should remain evergreen`);
  }
});

test("evalTreeSpeciesPhenology preserves legacy colors when day === null and drives autumn gold & winter leaf-drop", () => {
  const byName = new Map(ALL_SPECIES.map((s) => [s.name, s]));
  for (const sp of ALL_SPECIES) {
    const legacy = evalTreeSpeciesPhenology(sp, null);
    const col = new THREE.Color(sp.leafColor);
    assert.equal(legacy.retention, 1);
    assert.equal(legacy.autumn, 0);
    assert.ok(Math.abs(legacy.color[0] - col.r) < 1e-4, `${sp.name} legacy red mismatch`);
    assert.ok(Math.abs(legacy.color[1] - col.g) < 1e-4, `${sp.name} legacy green mismatch`);
    assert.ok(Math.abs(legacy.color[2] - col.b) < 1e-4, `${sp.name} legacy blue mismatch`);
  }

  for (const name of ["Oak", "Beech", "European larch"]) {
    const sp = byName.get(name)!;
    const sum = evalTreeSpeciesPhenology(sp, 172);
    const aut = evalTreeSpeciesPhenology(sp, 282);
    const win = evalTreeSpeciesPhenology(sp, 15);
    assert.ok(sum.retention > 0.99, `${name} summer full leaf`);
    assert.ok(aut.autumn > 0.75, `${name} autumn senescence active (${aut.autumn})`);
    assert.ok(aut.color[0] > aut.color[2] * 2.5, `${name} autumn warm gold/copper shift`);
    assert.equal(win.retention, 0, `${name} bare in deep winter`);
  }

  for (const name of ["Scots pine", "Spruce", "Canary date palm"]) {
    const sp = byName.get(name)!;
    const win = evalTreeSpeciesPhenology(sp, 15);
    assert.equal(win.retention, 1, `${name} keeps needles/fronds in winter`);
    assert.equal(win.autumn, 0);
  }
});
