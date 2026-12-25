import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, cookTrees, isSqueezedTrees, openCookedTrees, packCookedTrees, squeezeCookedTrees, unpackCookedTrees } from "../src/index.ts";

const species = [ALL_SPECIES.find((s) => s.name === "Douglas fir")!], { height, crownRadius, crownBase, trunkRadius } = species[0];
const pack = packCookedTrees(cookTrees({ growthModel: "cambium", look: "painterly", species, trees: [{ x: 0, y: 0, z: 0, species: 0, height: height * 0.4, crownRadius: crownRadius * 0.4, crownBase: crownBase * 0.4, trunkRadius: trunkRadius * 0.4 }] }, { includeGeometry: true }));

test("a squeezed pack opens to the same bytes, at under a third of the size", async () => {
  const small = await squeezeCookedTrees(pack);
  assert.ok(isSqueezedTrees(small) && !isSqueezedTrees(pack));
  assert.ok(small.byteLength < 0.33 * pack.byteLength, `${small.byteLength} of ${pack.byteLength}`);
  assert.ok(Buffer.from(await openCookedTrees(small)).equals(Buffer.from(pack)));
  // (From the middle of a larger buffer, as a file read in one piece with others is.)
  const held = new Uint8Array(small.byteLength + 7);
  held.set(small, 3);
  assert.ok(Buffer.from(await openCookedTrees(held.subarray(3, 3 + small.byteLength))).equals(Buffer.from(pack)));
  assert.equal(await squeezeCookedTrees(small).then((b) => b.byteLength), small.byteLength);
});

test("a plain pack opens as it is, and a broken one says so", async () => {
  assert.equal((await openCookedTrees(pack)).byteLength, pack.byteLength);
  const small = await squeezeCookedTrees(pack), broken = small.slice();
  broken[broken.length - 200] ^= 0xff;
  await assert.rejects(openCookedTrees(broken));
  await assert.rejects(openCookedTrees(small.subarray(0, small.length >> 1)));
  await assert.rejects(openCookedTrees(new Uint8Array(64)));
  assert.throws(() => unpackCookedTrees(small), /openCookedTrees/);
});
