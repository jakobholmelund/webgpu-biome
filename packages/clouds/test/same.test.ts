import assert from "node:assert/strict";
import test from "node:test";
import { checkLockedShaders } from "./same.ts";

test("locked shaders (games' layer, towers sky, base LUTs) keep their exact length and sha256", () => {
  const problems = checkLockedShaders();
  assert.deepEqual(problems, []);
});
