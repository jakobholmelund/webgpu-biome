import assert from "node:assert/strict";
import test from "node:test";
import { AT, EXTRA_LONG, EXTRA_SLOTS, HAZE_TAU_WGSL, NUM, SUN_AT_PLACE_WGSL } from "../src/sky/numbers.ts";
import { FLASH_AT } from "../src/sky/rain.ts";
import { FACES_AT } from "../src/forms/solids.ts";
import { GREY_AT, KIND_AT, ROWS_AT, SWELLS_AT } from "../src/forms/kind.ts";

test("extra uniform table has zero overlapping float slots and fits inside EXTRA_LONG", () => {
  const owner = new Map<number, string>();
  for (const [name, [start, end]] of Object.entries(EXTRA_SLOTS)) {
    assert.ok(start >= 0 && end > start, `${name}: invalid range [${start}, ${end})`);
    assert.ok(end <= EXTRA_LONG * 4, `${name}: exceeds EXTRA_LONG*4 (${EXTRA_LONG * 4})`);
    for (let i = start; i < end; i++) {
      assert.equal(owner.get(i), undefined, `slot ${i} (e[${Math.floor(i / 4)}].${"xyzw"[i % 4]}) collides between ${owner.get(i)} and ${name}`);
      owner.set(i, name);
    }
  }
  // Verify Step 6 locked slots stay at their exact indices
  assert.equal(AT.sunSpread, 37);
  assert.equal(KIND_AT, 80);
  assert.equal(GREY_AT, 136);
  assert.equal(ROWS_AT, 142);
  assert.equal(SWELLS_AT, 143);
  assert.equal(FLASH_AT, 144);
  assert.equal(FACES_AT, 160);
});

test("NUM WGSL expressions match AT float indices", () => {
  for (const [key, expr] of Object.entries(NUM)) {
    const idx = AT[key as keyof typeof AT];
    const m = /^extra\.e\[(\d+)\]\.([xyzw]+)$/.exec(expr);
    assert.ok(m, `${key}: unexpected WGSL expression ${expr}`);
    const row = Number(m[1]), comp = "xyzw".indexOf(m[2][0]);
    assert.equal(row * 4 + comp, idx, `${key}: WGSL ${expr} != AT.${key} (${idx})`);
  }
});

test("SUN_AT_PLACE_WGSL and HAZE_TAU_WGSL avoid WGSL reserved words and backticks", () => {
  for (const [name, code] of [["SUN_AT_PLACE_WGSL", SUN_AT_PLACE_WGSL], ["HAZE_TAU_WGSL", HAZE_TAU_WGSL]]) {
    assert.doesNotMatch(code, /`/, `${name}: no backticks`);
    assert.doesNotMatch(code, /\b(let|var)\s+(from|set)\b/, `${name}: no reserved WGSL keywords`);
  }
});
