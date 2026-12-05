// Plain-number tests for the presets (src/presets.ts).
//
//   pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TRANSITIONS, resolveTransitions } from "../src/transitions.ts";
import { GRASS_PRESETS, applyPreset } from "../src/presets.ts";

const aGrass = () => ({ look: { amount: 1, leafShadows: true, wet: 0.3 }, transitions: resolveTransitions({ horizonEnd: 60 }) });

test("the phone preset draws half the plants, no leaf shadows, a shorter reach, and marches the ground", () => {
  const g = aGrass();
  applyPreset(g, GRASS_PRESETS.phone);
  assert.equal(g.look.amount, 0.5);
  assert.equal(g.look.leafShadows, false);
  assert.equal(g.transitions.reachScale, 0.8);
  assert.equal(g.transitions.groundMarch, 16);
  assert.equal(g.transitions.groundShadow, 0);
  // (What it does not set is left as it was.)
  assert.equal(g.look.wet, 0.3);
  assert.equal(g.transitions.horizonEnd, 60);
});

test("the desktop preset draws everything and marches the ground with its shadows; back from the phone's", () => {
  const g = aGrass();
  applyPreset(g, GRASS_PRESETS.phone);
  applyPreset(g, GRASS_PRESETS.desktop);
  assert.equal(g.look.amount, 1);
  assert.equal(g.look.leafShadows, true);
  assert.equal(g.transitions.reachScale, DEFAULT_TRANSITIONS.reachScale);
  assert.equal(g.transitions.groundMarch, 24);
  assert.equal(g.transitions.groundShadow, 1);
});

test("a preset's numbers are clamped as the grass's own are", () => {
  const g = aGrass();
  applyPreset(g, { look: { amount: 0 }, transitions: { groundMarch: 500, reachScale: Number.NaN } });
  assert.equal(g.look.amount, 0.05);
  assert.equal(g.transitions.groundMarch, 48);
  assert.equal(g.transitions.reachScale, DEFAULT_TRANSITIONS.reachScale);
});

test("the march is off by default, so a grass looks as it did until a host asks for it", () => {
  assert.equal(DEFAULT_TRANSITIONS.groundMarch, 0);
  assert.equal(DEFAULT_TRANSITIONS.groundShadow, 0);
  assert.equal(DEFAULT_TRANSITIONS.groundGraze, 0.3);
});
