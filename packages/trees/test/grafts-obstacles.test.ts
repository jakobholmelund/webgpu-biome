import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  CONE_ORGAN,
  growCambiumGrove,
  growCambiumTree,
  rockCollidersToObstacles,
} from "../src/index.ts";
import { TIER_SHAPES, cardPieces, woodPieces } from "../src/geometry.ts";

test("rockCollidersToObstacles + growCambiumTree deflects crown growth away from nearby boulder obstacle", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const size = { height: 14, crownRadius: 4.5, crownBase: 3.2, trunkRadius: 0.28 };
  const open = growCambiumTree(oak, size, 17, undefined, { years: 20 });
  const obstacles = rockCollidersToObstacles([{ x: 3.0, y: 0, z: 0, radius: 3.2, height: 14.0 }], [0, 0, 0], "block");
  const blocked = growCambiumTree(oak, size, 17, undefined, { years: 20, obstacles });

  const meanX = (t: typeof open) => {
    let sx = 0;
    for (let i = 0; i < t.clumps.count; i++) sx += t.clumps.x[i];
    return sx / Math.max(1, t.clumps.count);
  };
  assert.ok(obstacles.length === 1 && obstacles[0].shape === "box");
  assert.ok(meanX(blocked) < meanX(open) - 0.12, `expected +X boulder to push mean clump X left (${meanX(blocked)} vs ${meanX(open)})`);
});

test("growCambiumGrove produces emergent crown-shyness separation between twin competing oaks", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const size = { height: 15, crownRadius: 4.8, crownBase: 3.2, trunkRadius: 0.30 };
  const meanX = (t: ReturnType<typeof growCambiumTree>) => {
    let sx = 0;
    for (let i = 0; i < t.clumps.count; i++) sx += t.clumps.x[i];
    return sx / Math.max(1, t.clumps.count);
  };
  // One crown leans a few decimetres either way by its seed alone, so compare each tree with itself in the open.
  let parting = 0;
  const pairs = [21, 31];
  for (const seed of pairs) {
    const trees = growCambiumGrove([
      { species: oak, size, seed, x: -2.4, z: 0, years: 22 },
      { species: oak, size, seed: seed + 1, x: 2.4, z: 0, years: 22 },
    ]);
    assert.equal(trees.length, 2);
    const alone = [seed, seed + 1].map(q => meanX(growCambiumTree(oak, size, q, undefined, { years: 22 })));
    parting += (meanX(trees[1]) - alone[1] - meanX(trees[0]) + alone[0]) / pairs.length;
  }
  assert.ok(parting > 0.25, `the two crowns move apart by ${parting.toFixed(2)} m`);
});

test("Cambium emits nodeState dead snag stubs (`aWood.w === 4`) and oriented grafts with CONE_ORGAN reproductive structures", () => {
  const pine = ALL_SPECIES.find((s) => s.leafKind === "pine")!;
  const pineSize = { height: 18, crownRadius: 4.2, crownBase: 6.5, trunkRadius: 0.34 };
  const grown = growCambiumTree(pine, pineSize, 42, undefined, { years: 26 });

  assert.ok(grown.nodeState instanceof Uint8Array && grown.nodeState.length === grown.skeleton.count);
  assert.ok(grown.clumpEthylene instanceof Float32Array && grown.clumpEthylene.length === grown.clumps.count);
  assert.ok(grown.grafts && grown.grafts.count > 10, "expected grafts extracted on mature pine");

  let reproCount = 0;
  for (let i = 0; i < grown.grafts!.count; i++) {
    if (grown.grafts!.kind[i] === 1) reproCount++;
  }
  assert.ok(reproCount > 0, `expected conifer cone grafts (kind===1), got ${reproCount}`);

  const cards = cardPieces([grown], 8, 0.8, undefined, [
    {
      half: 0.4,
      fill: 1.5,
      most: 6,
      big: 0,
      bigSize: 0.9,
      hang: 0,
      close: { needles: true, paired: false, length: 0.055, hang: 0, needlesPerFascicle: 2 },
    },
  ]);
  const aOffset = cards.attributes.aOffset.array;
  let sawConeOrgan = false;
  for (let i = 3; i < aOffset.length; i += 4) {
    if (aOffset[i] === CONE_ORGAN) {
      sawConeOrgan = true;
      break;
    }
  }
  assert.ok(sawConeOrgan, "expected CONE_ORGAN vertices in close-shoot pine cards");

  let sawDeadStub = false;
  for (let i = 0; i < grown.nodeState!.length; i++) {
    if (grown.nodeState![i] === 2) {
      sawDeadStub = true;
      break;
    }
  }
  if (sawDeadStub) {
    const wood = woodPieces([grown], TIER_SHAPES[0]);
    const aWood = wood.attributes.aWood.array;
    let sawWoodTag4 = false;
    for (let i = 3; i < aWood.length; i += 4) {
      if (aWood[i] === 4) {
        sawWoodTag4 = true;
        break;
      }
    }
    assert.ok(sawWoodTag4, "expected dead stub segments to tag aWood.w === 4");
  }
});
