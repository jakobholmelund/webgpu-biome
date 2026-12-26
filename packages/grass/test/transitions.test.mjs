// Plain-number tests for runtime transition borders & fine-to-tuft handoff matching (src/transitions.ts).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_TRANSITIONS,
  ROUGH_FADE,
  clampTransitions,
  groundUnderFar,
  leafSeenShare,
  leavesAtShare,
  resolveTransitions,
  turfShadowFocus,
  tuftHalfWidth,
  tuftWidth,
} from "../src/transitions.ts";

test("rough shifts the fade between patches without growing a second ring or extending a grid", () => {
  const { start, full, fine, mean, inner, slope } = ROUGH_FADE;
  const share = (away, range, r, g) => {
    const q = Math.min(1, away / (1.4 * range));
    const a = Math.max(0, Math.min(1, (away - start) / (full - start)));
    const drift = r * (1 - fine) + g * fine - mean;
    const t = q + q * (1 - q) * a * a * (3 - 2 * a) * (drift + inner - slope * q);
    return (1 - t * t) ** 2;
  };
  for (const range of [0.845, 1.69, 3.38, 6.4, 12.8]) {
    for (const [r, g] of [[0, 0], [1, 1], [0, 1], [1, 0]]) {
      assert.equal(share(0.25, range, r, g), leavesAtShare(0.25, range));
      let previous = 1;
      for (let i = 1; i <= 1500; i++) {
        const current = share(i * range / 1000, range, r, g);
        assert.ok(current <= previous && previous - current < 0.003);
        previous = current;
      }
      assert.equal(previous, 0);
    }
    // The mean patch keeps extra shoots in the overlap, paid for closer in.
    assert.ok(share(range, range, mean, mean) > leavesAtShare(range, range));
    assert.ok(share(0.5 * range, range, mean, mean) < leavesAtShare(0.5 * range, range));
    assert.ok(share(range, range, 0, 0) > share(range, range, 1, 1));
    let before = 0, after = 0;
    for (let i = 1; i <= 1400; i++) {
      const d = i * range / 1000;
      before += d * leavesAtShare(d, range);
      after += d * share(d, range, mean, mean);
    }
    assert.ok(Math.abs(after / before - 1) < 0.025);
  }
});

test("the shadow projection stays fixed at ball height and overhead, easing through the flight in both directions", () => {
  assert.equal(turfShadowFocus(0.055, 0.32, 0.4), 1);
  assert.equal(turfShadowFocus(0.13, 0.23, 0.4), 1);
  assert.equal(turfShadowFocus(0.13, 0.9, 0.4), 0);
  assert.equal(turfShadowFocus(0.5, 0.2, 0.4), 0);
  assert.equal(turfShadowFocus(0.13, 0.23, 0.1), 0);
  assert.ok(Math.abs(turfShadowFocus(0.13, 0.23, 0.235) - 0.5) < 1e-6);
  for (const sample of [x => turfShadowFocus(x, 0.25, 0.4), x => turfShadowFocus(0.1, x, 0.4)]) {
    let prev = 1;
    for (let i = 0; i <= 1000; i++) {
      const focus = sample(i / 1000);
      // One millimetre of rise or 0.001 of the down vector changes the
      // weight by less than half a percentage point.
      assert.ok(focus <= prev && prev - focus < 0.005);
      prev = focus;
    }
    assert.equal(prev, 0);
  }
});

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

  // With narrow tufts asked for (the horizon's own, or a host's), the half-width at 4 m matches broadened fine
  // fescue (~1.1 mm half-width) closely, and widens cleanly by 25 m.
  const narrow = { tuftWidthScale: 2.4, tuftMinWidth: 0.0022, tuftWidenMax: 2.2 };
  const halfAt4 = tuftHalfWidth(fescueWide * 0.5, 4, 8.96, 0.9, narrow);
  const halfAt25 = tuftHalfWidth(fescueWide * 0.5, 25, 8.96, 0.5, narrow);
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

test("by default, tufts are drawn as wide as before they were settings, so a thin-leaved rough is not a flat carpet", () => {
  // The constants they replaced: TUFT_BROAD 3.1, TUFT_LEAST_M 0.0055, TUFT_WIDEN_MOST 3; tufts from 1.5 m, at the
  // unseen leaves' full strength, their foot shaded as before (a game's links rough went flat under the narrower ones).
  assert.equal(DEFAULT_TRANSITIONS.tuftWidthScale, 3.1);
  assert.equal(DEFAULT_TRANSITIONS.tuftMinWidth, 0.0055);
  assert.equal(DEFAULT_TRANSITIONS.tuftWidenMax, 3);
  assert.equal(DEFAULT_TRANSITIONS.tuftMinDist, 1.5);
  assert.equal(DEFAULT_TRANSITIONS.unseenTufts, 1);
  assert.equal(DEFAULT_TRANSITIONS.tuftShadeMatch, 0);
  // The width as the old engine drew it: max(leaf * 3.1, 5.5 mm) * taper * (1 + 0.09 d) * min(1 / kept, 3).
  const old = (leaf, d, reach, kept) => Math.max(leaf * 3.1, 0.0055) * (0.55 + 0.45 * Math.min(1, d / reach)) * (1 + 0.09 * d) * Math.min(1 / kept, 3);
  for (const [leaf, d, kept] of [[0.0006, 4, 0.9], [0.0006, 12, 0.4], [0.0024, 3, 1], [0.0024, 30, 0.2]]) {
    assert.ok(Math.abs(tuftWidth(leaf, d, 8.96, kept) - old(leaf, d, 8.96, kept)) < 1e-12, `leaf ${leaf} at ${d} m`);
  }
  // A fescue's tuft (0.6 mm leaf) is held at the 5.5 mm least, not drawn at under half of it.
  assert.ok(tuftWidth(0.0006, 4, 8.96, 1) > 0.004);
});

test("the tufts are all drawn unless a host asks for fewer", () => {
  assert.equal(DEFAULT_TRANSITIONS.tuftShare, 1);
  assert.equal(resolveTransitions({ tuftShare: 0.5 }).tuftShare, 0.5);
  for (const [asked, got] of [[0, 0.15], [-1, 0.15], [2, 1], [Number.NaN, 1], [undefined, 1]]) assert.equal(resolveTransitions({ tuftShare: asked }).tuftShare, got);
});
