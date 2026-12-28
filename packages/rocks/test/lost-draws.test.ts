// The one warning about a device that cannot start an indirect draw past the head of its list (src/lostDraws.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { warnOfLostDraws } from "../src/lostDraws.ts";

const on = (...features: string[]) => ({ backend: { device: { features: new Set(features) } } });
const LATER = new Uint32Array([36, 0, 0, 0, 0, 36, 0, 0, 0, 12]), HEAD = new Uint32Array([36, 0, 0, 0, 0]);

test("a device without indirect-first-instance is told of once, and only when a draw starts later", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  warnOfLostDraws({}, LATER); // (no device yet, or WebGL)
  warnOfLostDraws(on("indirect-first-instance"), LATER);
  warnOfLostDraws(on(), HEAD);
  assert.equal(warn.mock.callCount(), 0);
  warnOfLostDraws(on("timestamp-query"), LATER);
  warnOfLostDraws(on("timestamp-query"), LATER);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /^webgpu-rocks: .*"indirect-first-instance".*requiredFeatures/);
});
