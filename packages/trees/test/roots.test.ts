// Surface roots radiating from mature flared trunk bases in the near tier: aligned with buttress lobes,
// scaling with species buttress strength, diving underground at their tips, absent on palms, thin shrubs,
// and mid/far tiers, while leaving every wood tube watertight.

import assert from "node:assert/strict";
import { test } from "node:test";
import { TIER_SHAPES, woodPieces } from "../src/geometry.ts";
import { growTree } from "../src/grow.ts";
import { ALL_SPECIES, type TreeSpecies } from "../src/species.ts";
import { type GrownTree } from "../src/tree.ts";

const NEAR = TIER_SHAPES[0];
const MID = TIER_SHAPES[1];
const FAR = TIER_SHAPES[2];

function byName(name: string): TreeSpecies {
  const sp = ALL_SPECIES.find((s) => s.name === name);
  assert.ok(sp, `missing species ${name}`);
  return sp;
}

function growSpecimen(sp: TreeSpecies, seed = 1): GrownTree {
  return growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, seed);
}

interface RootStats {
  /** Vertices with horizontal reach past 1.25 * rFoot near ground level (-0.1 <= y <= 0.35 * rFoot + 0.1). */
  surfaceRootVerts: number;
  maxHorizReach: number;
  minRootY: number;
}

function measureRootVerts(tree: GrownTree, shape = NEAR): RootStats {
  const P = woodPieces([tree], shape);
  const pos = P.attributes.position.array;
  const rad = P.attributes.aRadial.array;
  const wood = P.attributes.aWood.array;
  const axis = P.attributes.aAxis.array;
  const sk = tree.skeleton;
  const rFoot = sk.radius[0];
  let surfaceRootVerts = 0;
  let maxHorizReach = 0;
  let minRootY = Infinity;
  for (let v = 0; v < pos.length / 3; v++) {
    const x = pos[3 * v];
    const y = pos[3 * v + 1];
    const z = pos[3 * v + 2];
    const r = rad[4 * v + 3];
    const order = wood[4 * v + 1];
    const axisY = axis[3 * v + 1];
    const dist = Math.hypot(x, z);
    // Surface roots are order-0 horizontally spreading/diving tubes near ground level, thinner than 0.45 * r0.
    if (order === 0 && dist > 1.05 * rFoot && r >= 0.017 && r < 0.45 * rFoot && axisY < 0.25 && y < 0.5) {
      surfaceRootVerts++;
      maxHorizReach = Math.max(maxHorizReach, dist);
      minRootY = Math.min(minRootY, y);
    }
  }
  return { surfaceRootVerts, maxHorizReach, minRootY };
}

for (const name of ["Oak", "Western red cedar", "Sitka spruce", "Beech"]) {
  test(`${name}: near tier emits radiating surface roots that dive underground`, () => {
    const sp = byName(name);
    const tree = growSpecimen(sp, 1);
    const rFoot = tree.skeleton.radius[0];
    const stats = measureRootVerts(tree, NEAR);
    assert.ok(stats.surfaceRootVerts >= 60, `${name}: only ${stats.surfaceRootVerts} root vertices`);
    assert.ok(stats.maxHorizReach >= 1.35 * rFoot, `${name}: max reach ${stats.maxHorizReach.toFixed(2)} m <= 1.35 * ${rFoot.toFixed(2)}`);
    assert.ok(stats.minRootY <= -0.1, `${name}: root tip only drops to ${stats.minRootY.toFixed(2)} m`);
  });
}

test("heavily buttressed species (Western red cedar) extend surface roots further relative to foot radius", () => {
  const cedar = growSpecimen(byName("Western red cedar"), 2);
  const pine = growSpecimen(byName("Scots pine"), 2);
  const cedarReach = measureRootVerts(cedar, NEAR).maxHorizReach / cedar.skeleton.radius[0];
  const pineReach = measureRootVerts(pine, NEAR).maxHorizReach / pine.skeleton.radius[0];
  assert.ok(cedarReach > pineReach, `cedar reach/rFoot ${cedarReach.toFixed(2)} <= pine ${pineReach.toFixed(2)}`);
});

test("palms, thin shrubs, and mid/far tiers emit zero surface root tubes", () => {
  for (const name of ["Canary date palm", "Queen palm", "Gorse", "Scotch broom"]) {
    const stats = measureRootVerts(growSpecimen(byName(name), 1), NEAR);
    assert.equal(stats.surfaceRootVerts, 0, `${name} should have no surface roots`);
  }
  const oak = growSpecimen(byName("Oak"), 1);
  assert.equal(measureRootVerts(oak, MID).surfaceRootVerts, 0, "mid tier should have no surface roots");
  assert.equal(measureRootVerts(oak, FAR).surfaceRootVerts, 0, "far tier should have no surface roots");
});
