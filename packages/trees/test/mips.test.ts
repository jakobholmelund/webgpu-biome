import assert from "node:assert/strict";
import { test } from "node:test";
import { ALPHA_CUT, buildLeafArrayMips, coverageMips } from "../src/mips.ts";

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, 2.2));

function meanLinLuma(data: Uint8Array, size: number, layer: number, cut: number): number {
  const q = size * size;
  let sum = 0;
  let wSum = 0;
  for (let i = 0; i < q; i++) {
    const o = (layer * q + i) * 4;
    const a = data[o + 3] / 255;
    if (a < cut) continue;
    const y = 0.2126 * SRGB_TO_LIN[data[o]] + 0.7152 * SRGB_TO_LIN[data[o + 1]] + 0.0722 * SRGB_TO_LIN[data[o + 2]];
    sum += y * a;
    wSum += a;
  }
  return wSum > 0 ? sum / wSum : 0;
}

function coverAt(data: Uint8Array, size: number, layer: number, cut: number): number {
  const q = size * size;
  let hit = 0;
  for (let i = 0; i < q; i++) {
    if (data[(layer * q + i) * 4 + 3] / 255 >= cut) hit++;
  }
  return hit / q;
}

function meanBlossom(nrm: Uint8Array, alb: Uint8Array, size: number, layer: number, cut: number): number {
  const q = size * size;
  let sum = 0;
  let wSum = 0;
  for (let i = 0; i < q; i++) {
    const o = (layer * q + i) * 4;
    const a = alb[o + 3] / 255;
    if (a < cut) continue;
    sum += (nrm[o + 3] / 255) * a;
    wSum += a;
  }
  return wSum > 0 ? sum / wSum : 0;
}

test("buildLeafArrayMips preserves linear luminance, alpha coverage, and normal/blossom masks across mips 1..4", () => {
  const S = 256;
  const L = 2;
  const cut = 0.22;
  const alb = new Uint8Array(S * S * 4 * L);
  const nrm = new Uint8Array(S * S * 4 * L);

  // Layer 0: sparse narrow needles (~25% cover) with soft anti-aliased edges, varied greens, and blossom=200.
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      const cx = (x + Math.floor(y / 16) * 3) % 16;
      const cy = y % 16;
      const d = Math.abs(cx - 7.5 + Math.sin(y * 0.17 + Math.floor(x / 16) * 1.1) * 2.1);
      const halfW = 1.9 + 0.9 * Math.sin(x * 0.053 + y * 0.037) * Math.cos(x * 0.029 - y * 0.041);
      const a = cy < 15 ? Math.max(0, Math.min(1, halfW - d)) : 0;
      if (a > 0.01) {
        const bright = ((x + y) & 1) === 0;
        alb[o] = bright ? 130 : 28;
        alb[o + 1] = bright ? 175 : 46;
        alb[o + 2] = bright ? 95 : 22;
        alb[o + 3] = Math.round(a * 255);
        nrm[o] = 128;
        nrm[o + 1] = 160;
        nrm[o + 2] = 220;
        nrm[o + 3] = 200;
      } else {
        alb[o] = 0;
        alb[o + 1] = 0;
        alb[o + 2] = 0;
        alb[o + 3] = 0;
        nrm[o] = 128;
        nrm[o + 1] = 128;
        nrm[o + 2] = 255;
        nrm[o + 3] = 0;
      }
    }
  }

  // Layer 1: broad leaves (~48% cover) with non-periodic varied radius, soft anti-aliased edges, high-contrast greens, and blossom=0.
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = (S * S + y * S + x) * 4;
      const cellX = Math.floor(x / 16);
      const cellY = Math.floor(y / 16);
      const jitterX = Math.sin(cellX * 2.17 + cellY * 1.73) * 1.6;
      const jitterY = Math.cos(cellX * 1.31 + cellY * 2.49) * 1.6;
      const gx = x % 16;
      const gy = y % 16;
      const rad = 6.2 + 0.9 * Math.sin(cellX * 1.9 - cellY * 1.4) + 0.45 * Math.cos(x * 0.19 + y * 0.11);
      const a = Math.max(0, Math.min(1, rad - Math.hypot(gx - 7.5 + jitterX, gy - 7.5 + jitterY) + 0.65));
      if (a > 0.01) {
        const shade = ((x >> 1) + (y >> 1)) & 1;
        alb[o] = shade ? 155 : 40;
        alb[o + 1] = shade ? 190 : 62;
        alb[o + 2] = shade ? 78 : 24;
        alb[o + 3] = Math.round(a * 255);
        nrm[o] = 140;
        nrm[o + 1] = 132;
        nrm[o + 2] = 210;
        nrm[o + 3] = 0;
      } else {
        alb[o] = 0;
        alb[o + 1] = 0;
        alb[o + 2] = 0;
        alb[o + 3] = 0;
        nrm[o] = 128;
        nrm[o + 1] = 128;
        nrm[o + 2] = 255;
        nrm[o + 3] = 0;
      }
    }
  }

  const mips = buildLeafArrayMips(alb, nrm, S, L, cut);
  assert.equal(mips.albedo.length, 9);
  assert.equal(mips.normal.length, 9);
  assert.equal(mips.albedo[0].data, alb, "mip 0 references source albedo directly");
  assert.equal(mips.normal[0].data, nrm, "mip 0 references source normal directly");

  for (let l = 0; l < L; l++) {
    const baseLuma = meanLinLuma(alb, S, l, cut);
    const baseCov = coverAt(alb, S, l, cut);
    const baseBlossom = meanBlossom(nrm, alb, S, l, cut);
    for (let lvl = 1; lvl <= 4; lvl++) {
      const a = mips.albedo[lvl];
      const n = mips.normal[lvl];
      const luma = meanLinLuma(a.data, a.width, l, cut);
      const cov = coverAt(a.data, a.width, l, cut);
      const bl = meanBlossom(n.data, a.data, n.width, l, cut);
      const relLuma = Math.abs(luma - baseLuma) / baseLuma;
      const absCov = Math.abs(cov - baseCov);
      assert.ok(relLuma <= 0.015, `layer ${l} mip ${lvl}: luma ${luma.toFixed(4)} vs ${baseLuma.toFixed(4)} (rel ${(relLuma * 100).toFixed(2)}%)`);
      assert.ok(absCov <= 0.02, `layer ${l} mip ${lvl}: cov ${cov.toFixed(4)} vs ${baseCov.toFixed(4)} (abs ${(absCov * 100).toFixed(2)}%)`);
      assert.ok(Math.abs(bl - baseBlossom) <= 0.02, `layer ${l} mip ${lvl}: blossom ${bl.toFixed(4)} vs ${baseBlossom.toFixed(4)}`);
    }
  }
});

test("coverageMips averages RGB in linear light weighted by alpha and preserves coverage", () => {
  const S = 16;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      const on = (x + y) % 2 === 0;
      // Alternating dark/bright covered pixels and transparent black pixels.
      if (on) {
        // Alternate bright (220) and dark (20) inside every 2x2 block.
        const hi = (x & 1) === 0;
        data[o] = hi ? 220 : 20;
        data[o + 1] = hi ? 220 : 20;
        data[o + 2] = hi ? 220 : 20;
        data[o + 3] = 255;
      } else {
        data[o] = 0;
        data[o + 1] = 0;
        data[o + 2] = 0;
        data[o + 3] = 0;
      }
    }
  }
  const levels = coverageMips({ width: S, height: S, data }, S, ALPHA_CUT, 0);
  const expectedLin = (SRGB_TO_LIN[220] + SRGB_TO_LIN[20]) * 0.5;
  const m1 = levels[1];
  const gotLin = SRGB_TO_LIN[m1.data[0]];
  assert.ok(Math.abs(gotLin - expectedLin) <= 0.015, `expected linear ${expectedLin.toFixed(4)}, got ${gotLin.toFixed(4)}`);
  const cov1 = coverAt(m1.data, m1.width, 0, ALPHA_CUT);
  assert.ok(Math.abs(cov1 - 0.5) <= 0.05 || cov1 >= 0.5, `expected >= 0.5 coverage, got ${cov1.toFixed(3)}`);
});
