import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumGrove, growCambiumTree, type GrownTree } from "../src/index.ts";

const willow = ALL_SPECIES.find((s) => s.name === "Weeping willow")!;
/** The willow at `scale` times its stored size, with its lowest leaves asked for at `base` of its height. */
const sized = (base: number, scale = 1) => ({
  height: willow.height * scale, crownRadius: willow.crownRadius * scale, crownBase: base * willow.height * scale, trunkRadius: willow.trunkRadius * scale,
});

/** How low the leaves hang, as a share of the height: the lowest fiftieth of the spray tips. */
function hem(tree: GrownTree, height: number): number {
  const twigs = tree.cambium!.twigs;
  const tips = Array.from({ length: twigs.count }, (_, i) => twigs.y[i] + 0.9 * twigs.scale[i] * twigs.dy[i]).sort((a, b) => a - b);
  return tips[Math.floor(0.02 * tips.length)] / height;
}

test("a weeping willow's curtain hangs to the crown base it is asked for", () => {
  // (Its hem was 0.20 to 0.22 of the height whatever was asked: 2.1 m and a share of the tree's own height.)
  for (const seed of [4, 19]) {
    const low = hem(growCambiumTree(willow, sized(0.1), seed), willow.height);
    const high = hem(growCambiumTree(willow, sized(0.3), seed), willow.height);
    assert.ok(Math.abs(low - 0.1) < 0.06, `seed ${seed}: asked to hang to 0.10 of its height, hangs to ${low}`);
    assert.ok(Math.abs(high - 0.3) < 0.06, `seed ${seed}: asked to hang to 0.30 of its height, hangs to ${high}`);
  }
});

test("a tall weeping willow's curtain still reaches towards its asked crown base", () => {
  // (Whips of a fixed length in metres ended a third of the way down a 22 m tree: 0.42 of its height asked for
  // 0.25, and 0.35 asked for 0.10. Their joints lengthen with the tree. A very low base on a very tall tree is
  // still not met: the tree's pieces and leaf sprays run out before its curtain is whole.)
  for (const scale of [1.5, 2]) {
    const height = willow.height * scale;
    const quarter = hem(growCambiumTree(willow, sized(0.25, scale), 4), height);
    assert.ok(Math.abs(quarter - 0.25) < 0.06, `${height} m, asked to hang to 0.25 of its height, hangs to ${quarter}`);
    const low = hem(growCambiumTree(willow, sized(0.1, scale), 4), height);
    assert.ok(low < 0.25, `${height} m, asked to hang to 0.10 of its height, hangs to ${low}`);
  }
});

test("a weeping willow in a grove hangs to its asked crown base as it does alone", () => {
  // (A grove's curtains ended at a browse line while the crown's width had been fitted on the tree with its hem.)
  const size = sized(0.3);
  const alone = hem(growCambiumTree(willow, size, 4), size.height);
  const [member] = growCambiumGrove([{ species: willow, size, x: 0, z: 0, seed: 4 }]);
  const inGrove = hem(member, size.height);
  assert.ok(Math.abs(inGrove - 0.3) < 0.06, `in a grove of one, asked to hang to 0.30 of its height, hangs to ${inGrove}`);
  assert.ok(Math.abs(inGrove - alone) < 0.04, `alone ${alone}, in a grove of one ${inGrove}`);
});

test("a weeping willow as stored keeps its curtain within the pieces a tree may have", () => {
  // (The whips may add pieces up to 9,200 in all, or 4,000 over the wood that carries them where that is more;
  // where they would run out, the wood in the best light is served first. The species as stored stays under it.)
  for (const seed of [4, 19, 41]) {
    const tree = growCambiumTree(willow, sized(willow.crownBase / willow.height), seed);
    assert.ok(tree.skeleton.count < 9000, `seed ${seed}: ${tree.skeleton.count} pieces`);
  }
});

test("a small perfected willow grows on a steep hill, where none of its billows clears the ground", () => {
  // (Its strands were lit by the nearest of no billows at all: the grower threw.)
  const height = 3, stand = { enclosure: 0, lopsided: 0, openX: 1, openZ: 0, canopy: 1, gap: 1, slopeX: 0.3, slopeZ: 0 };
  for (const seed of [3, 7]) {
    const t = growCambiumTree(willow, { height, crownBase: 0.1 * height, crownRadius: 0.4 * height, trunkRadius: 0.01 * height }, seed, stand, { ideal: 1 }).cambium!.twigs;
    assert.ok(t.count > 50, `seed ${seed}: ${t.count} sprays`);
    for (const a of [t.x, t.y, t.z, t.scale, t.sunVis4, t.lobeNx, t.lobeNy, t.lobeNz]) assert.ok(a.every(Number.isFinite), `seed ${seed}`);
  }
});
