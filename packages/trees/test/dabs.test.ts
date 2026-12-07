// The stylized look's brush marks (dabs.ts): drawn by arithmetic, the same texels every time. The hash is of the
// atlas as 0.5.3 drew it (with an object and an iterator a texel); drawn now from flat arrays, it must not move.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeDabAtlas } from "../src/dabs.ts";

test("the dabs' atlas is drawn texel for texel as it was", () => {
  const tex = makeDabAtlas();
  const data = (tex.image as { data: Uint8Array }).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  assert.equal(data.length, 256 * 256 * 4);
  assert.equal((h >>> 0).toString(16), "38e6061b");
});
