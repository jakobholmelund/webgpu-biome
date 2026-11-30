// Plain-number tests for runtime transition borders & fine-to-tuft handoff matching (src/transitions.ts).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_TRANSITIONS,
  clampTransitions,
  groundUnderFar,
  leafSeenShare,
  leavesAtShare,
  resolveTransitions,
  tuftHalfWidth,
} from "../src/transitions.ts";

test("resolveTransitions handles undefined, partial overrides, non-finite inputs, and clamping", () => {
  assert.deepEqual(resolveTransitions(undefined), DEFAULT_TRANSITIONS);
  const custom = resolveTransitions({
    reachScale: 2.5,
    tuftMinWidth: -1,
    horizonStart: Number.NaN,
    edgeBlendScale: 1.75,
  });
  assert.equal(custom.reachScale, 1.05);
  assert.equal(custom.tuftMinWidth, 0);
  assert.equal(custom.horizonStart, DEFAULT_TRANSITIONS.horizonStart);
  assert.equal(custom.edgeBlendScale, 1.75);

  const mutable = { ...DEFAULT_TRANSITIONS, falloffPower: 9, groundShadeLift: -2 };
  clampTransitions(mutable);
  assert.equal(mutable.falloffPower, 4);
  assert.equal(mutable.groundShadeLift, 0);
});

test("fine red fescue blades survive beyond 3.5 m at knee height and match tuft width at handoff", () => {
  const fescueWide = 0.00075; // 0.75 mm full width
  const pixel = 0.0007; // ~1440p 50 deg FOV
  // Under the new defaults (leafFadeStart 0.48, leafFadeEnd 0.14), 0.75 mm fescue is still strongly kept at 3.5 m
  const share35 = leafSeenShare(fescueWide, 3.5, pixel, 1);
  const share55 = leafSeenShare(fescueWide, 5.5, pixel, 1);
  assert.ok(share35 > 0.45, `expected > 45% fescue blades kept at 3.5 m, got ${share35}`);
  assert.ok(share55 > 0.04 && share55 < share35, `expected smooth drop through 5.5 m, got ${share55}`);

  // When leafPixels or leafFadeStart is 0, sub-pixel culling disables cleanly
  assert.equal(leafSeenShare(fescueWide, 20, pixel, 0), 1);
  assert.equal(leafSeenShare(fescueWide, 20, pixel, 1, 0, 0), 1);

  // Tuft half-width at 4 m matches broadened fine fescue (~1.1 mm half-width) closely, and widens cleanly by 25 m
  const halfAt4 = tuftHalfWidth(fescueWide * 0.5, 4, 8.96, 0.9);
  const halfAt25 = tuftHalfWidth(fescueWide * 0.5, 25, 8.96, 0.5);
  assert.ok(halfAt4 < 0.0014, `expected near-handoff tuft half-width < 1.4 mm, got ${halfAt4 * 1000} mm`);
  assert.ok(halfAt25 > halfAt4 * 1.4, `expected far tuft half-width to widen on distant hills (${halfAt4} -> ${halfAt25})`);
});

test("leavesAtShare and groundUnderFar obey endpoint and monotonicity invariants", () => {
  assert.equal(leavesAtShare(0, 6.4), 1);
  assert.equal(leavesAtShare(6.4 * 1.4, 6.4), 0);
  assert.ok(leavesAtShare(4, 6.4, 1, 1) > leavesAtShare(4, 6.4, 1, 2));
  assert.ok(leavesAtShare(4, 6.4, 0.7, 2) < leavesAtShare(4, 6.4, 1.0, 2));

  assert.equal(groundUnderFar(1, 0, 0.65), 0);
  assert.equal(groundUnderFar(0, 1, 0), 1);
  assert.equal(groundUnderFar(0, 1, 1), 1);
  assert.ok(groundUnderFar(0.5, 0, 0) < groundUnderFar(0.5, 0, 1));
});
