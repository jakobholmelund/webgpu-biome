// The examples ask for the libraries as they are in this repository (tooling/examples-versions.mjs says why).

import assert from "node:assert/strict";
import { test } from "node:test";
import { staleRanges } from "./examples-versions.mjs";

test("every example asks for the present version of each library it uses", () => {
  const stale = staleRanges().map((r) => `${r.example}: ${r.library} ${r.asks}, now ${r.wants}`);
  assert.deepEqual(stale, [], "run `pnpm examples:versions --write`");
});
