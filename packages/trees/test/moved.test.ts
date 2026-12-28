// What the warning about lost pictures adds when Vite's dev server has bundled the library (src/decode.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { movedByVite } from "../src/decode.ts";

test("a picture asked for from Vite's bundle folder says what to set, any other address nothing", () => {
  assert.match(movedByVite(new Error("http://localhost:5173/node_modules/.vite/deps/undefined: 404")), /optimizeDeps.*exclude: \["webgpu-biome", "webgpu-trees", .*"webgpu-clusters"\]/);
  assert.equal(movedByVite(new Error("https://example.com/assets/oak.albedo.avif: 404")), "");
});
