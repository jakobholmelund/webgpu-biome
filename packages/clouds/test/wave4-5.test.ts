import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three/webgpu";
import { vec3 } from "three/tsl";
import {
  CLEAR_DAY,
  CloudsError,
  computeSunDirection,
  createSky,
  skyOf,
} from "../src/index.ts";
import { EXTRA_LONG } from "../src/forms/kind.ts";
import { AT } from "../src/sky/numbers.ts";
import {
  DOMES_ROUND_WGSL,
  ROUND_BLUR_WGSL,
  ROUND_IRRADIANCE_WGSL,
  dirToRoundUv,
  irradianceCpu,
  roughnessToRoundLevel,
  roundUvToDir,
} from "../src/sky/round.ts";
import { STAR_COUNT, STAR_LIST_BASE64 } from "../src/sky/starlist.ts";
import { bvToRgb, decodeStarList, encodeStarList, starDirection, starPsfSumCpu } from "../src/sky/stars.ts";
import { PassClock } from "../src/sky/clock.ts";
import { card } from "./card.ts";

function checkWgsl(name: string, code: string, strictNew = true) {
  const bare = code.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  if (strictNew) {
    assert.ok(!code.includes("`"), `${name}: contains backtick`);
    for (const m of bare.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)) {
      assert.ok(Number(m[1]) <= Number(m[2]), `${name}: inverted WGSL smoothstep(${m[1]}, ${m[2]}, ...)`);
    }
  }
  assert.ok(!/\b(?:let|var|fn)\s+(?:from|set)\b/.test(bare), `${name}: declares WGSL reserved word`);
  assert.ok(!/\(\s*(?:from|set)\s*:/.test(bare), `${name}: parameter uses WGSL reserved word`);
  const texCount = (bare.match(/\bvar\s+\w+\s*:\s*texture_(?:2d|3d|depth_2d|depth_multisampled_2d|multisampled_2d)/g) ?? []).length;
  const storCount = (bare.match(/\bvar<storage\b/g) ?? []).length;
  assert.ok(texCount <= 16, `${name}: ${texCount} sampled textures exceeds 16`);
  assert.ok(storCount <= 8, `${name}: ${storCount} storage buffers exceeds 8`);
}

function asyncCard(withTimestamps = false) {
  const base = card();
  const blocking: string[] = [];
  const dev = base.device as unknown as Record<string, unknown>;
  const origR = dev.createRenderPipeline as (d: { label?: string; fragment: { entryPoint: string } }) => unknown;
  const origC = dev.createComputePipeline as (d: { label?: string; compute: { entryPoint: string } }) => unknown;
  dev.createRenderPipeline = (d: { label?: string; fragment: { entryPoint: string } }) => { blocking.push(`r:${d.label ?? d.fragment.entryPoint}`); return origR(d); };
  dev.createComputePipeline = (d: { label?: string; compute: { entryPoint: string } }) => { blocking.push(`c:${d.label ?? d.compute.entryPoint}`); return origC(d); };
  dev.createRenderPipelineAsync = async (d: { label?: string; fragment: { entryPoint: string } }) => { await Promise.resolve(); return origR(d); };
  dev.createComputePipelineAsync = async (d: { label?: string; compute: { entryPoint: string } }) => { await Promise.resolve(); return origC(d); };
  // Support setScissorRect on render passes (used by RoundSky)
  const origEnc = dev.createCommandEncoder as () => Record<string, unknown>;
  dev.createCommandEncoder = () => {
    const enc = origEnc();
    const origBegin = enc.beginRenderPass as (d: unknown) => Record<string, unknown>;
    enc.beginRenderPass = (d: unknown) => ({ ...origBegin(d), setScissorRect() {} });
    enc.resolveQuerySet = () => {};
    enc.copyBufferToBuffer = () => {};
    return enc;
  };
  if (withTimestamps) {
    dev.features = { has: (name: string) => name === "timestamp-query" };
    dev.createQuerySet = () => {
      const qs = { label: "querySet", destroy: () => assert.ok(base.resources.delete(qs)) };
      base.resources.add(qs);
      return qs;
    };
    const origBuf = dev.createBuffer as (d: { label: string; size: number }) => Record<string, unknown>;
    dev.createBuffer = (d: { label: string; size: number }) => {
      const b = origBuf(d);
      b.mapAsync = async () => {};
      b.getMappedRange = () => {
        const arr = new BigInt64Array(32);
        // Simulate 0.5 ms per pass (500,000 ns)
        for (let i = 0; i < 16; i++) { arr[i * 2] = BigInt(i * 600_000); arr[i * 2 + 1] = BigInt(i * 600_000 + 500_000); }
        return arr.buffer;
      };
      b.unmap = () => {};
      return b;
    };
  }
  const renderer = {
    ...base.renderer,
    xr: { isPresenting: false },
    init: async () => {},
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(960, 540),
  } as unknown as THREE.WebGPURenderer;
  const lastExtra = () => [...base.frames].reverse().find((f) => f.length === EXTRA_LONG * 4);
  const lastUni = () => [...base.frames].reverse().find((f) => f.length === 64);
  return { ...base, blocking, renderer, lastExtra, lastUni };
}

test("Package 9: eye adaptation, sun->moon handoff at -5 deg, eye outside LUT keys, and eye:false", async () => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
  cam.position.set(0, 14, 0);
  cam.lookAt(0, 14, -100);
  cam.updateMatrixWorld(true);

  const c = asyncCard();
  const sky = createSky(c.renderer, { night: { stars: false } });
  await sky.ready;

  const moon = { toward: computeSunDirection(42, 30) };

  // Day (15 deg): eye = 1, moonShare = 0
  sky.update(cam, { time: 0, sun: computeSunDirection(15, 180), moon });
  let ex = c.lastExtra()!;
  assert.equal(ex[AT.eye], 1);
  assert.equal(ex[AT.moonShare], 0);
  assert.ok(ex[AT.moonSize] > 0.9);

  // Dusk (-2 deg): eye > 1, key light still sun (moonShare = 0)
  sky.update(cam, { time: 1, sun: computeSunDirection(-2, 180), moon });
  ex = c.lastExtra()!;
  const eyeAtNeg2 = ex[AT.eye];
  assert.ok(eyeAtNeg2 > 1.5, `eye at -2 deg should rise: ${eyeAtNeg2}`);
  assert.equal(ex[AT.moonShare], 0);
  assert.ok(Math.abs(ex[AT.eyeRatio] - eyeAtNeg2) < 1e-4, "eyeRatio tracks eyeNow / eyePrev");

  // Full moon night (-10 deg): key light switches to moon, trueSun stays at -10 deg
  const sunNeg10 = computeSunDirection(-10, 180);
  sky.update(cam, { time: 2, sun: sunNeg10, moon });
  ex = c.lastExtra()!;
  const uni = c.lastUni()!;
  assert.equal(ex[AT.moonShare], 1, "key light should hand off to moon below -5 deg");
  assert.ok(Math.abs(ex[AT.trueSun + 1] - sunNeg10[1]) < 1e-5, "trueSun stays true sun");
  assert.ok(uni[29] > 0.5, `uni.u[7].y should point toward moon (+42 deg): ${uni[29]}`);
  assert.ok(ex[AT.eye] > eyeAtNeg2, "eye keeps rising into darker night");

  // Holding sun steady at -4 deg: zero repeated LUT bakes (eye is outside LUT keys) and lightFollow = 0
  const sunNeg4 = computeSunDirection(-4, 180);
  sky.update(cam, { time: 3, sun: sunNeg4, moon });
  const bakesBefore = c.passes.filter((p) => p === "bakeSkyViewLUT").length;
  for (let i = 1; i <= 10; i++) sky.update(cam, { time: 3 + i * 0.016, sun: sunNeg4, moon });
  const bakesAfter = c.passes.filter((p) => p === "bakeSkyViewLUT").length;
  assert.equal(bakesAfter, bakesBefore, "steady dusk must perform zero redundant LUT bakes");
  assert.equal(c.lastExtra()![AT.lightFollow], 0, "steady dusk must keep lightFollow = 0");

  // True-clock motion at -4 deg (0.00417 deg/s, dt = 1/60 s): lightFollow must remain 0 so true-clock grain is untouched
  for (let i = 1; i <= 20; i++) {
    sky.update(cam, { time: 4 + i / 60, sun: computeSunDirection(-4 - (i / 60) * 0.00417, 180), moon });
  }
  assert.equal(c.lastExtra()![AT.lightFollow], 0, "true-clock -4 deg motion must keep lightFollow = 0");

  // Fast moving twilight sweep (0.1 deg/frame): lightFollow rises cleanly to eliminate 2x2 Bayer blocking
  sky.update(cam, { time: 4.5, sun: computeSunDirection(-3.0, 180), moon });
  sky.update(cam, { time: 4.52, sun: computeSunDirection(-3.1, 180), moon });
  assert.ok(c.lastExtra()![AT.lightFollow] > 0.5, `moving twilight should raise lightFollow, got ${c.lastExtra()![AT.lightFollow]}`);

  // night: { eye: false } disables eye gain & tint
  sky.update(cam, { time: 5, sun: sunNeg10, moon, night: { eye: false, stars: false } });
  ex = c.lastExtra()!;
  assert.equal(ex[AT.eye], 1);

  sky.dispose();
  assert.equal(c.resources.size, 0, `leaked resources: ${c.resources.size}`);
});

test("Package 10: real star catalog completeness, license attribution, 5 constellations, anti-flicker, lazy import", () => {
  assert.ok(STAR_COUNT >= 2850 && STAR_COUNT <= 2950, `STAR_COUNT=${STAR_COUNT} outside 2850..2950`);
  const srcText = readFileSync(resolve(import.meta.dirname, "../src/sky/starlist.ts"), "utf8");
  assert.ok(srcText.includes("ESA/Gaia/DPAC"), "must include ESA/Gaia/DPAC attribution");
  assert.ok(srcText.includes("Wikidata") && srcText.includes("CC0"), "must include Wikidata CC0 attribution");

  // Verify sky.ts never statically imports starlist.ts (keeps main bundle unchanged when stars unused)
  const skySrc = readFileSync(resolve(import.meta.dirname, "../src/sky/sky.ts"), "utf8");
  assert.ok(!/from\s+["']\.\/starlist/.test(skySrc), "sky.ts must not import starlist.ts");
  assert.ok(!/^import\s+\{[^}]*\}\s+from\s+["']\.\/stars/m.test(skySrc), "sky.ts must only type-import or dynamically import stars.ts");

  const stars = decodeStarList(STAR_LIST_BASE64);
  assert.equal(stars.length, STAR_COUNT);

  // Round-trip encode/decode accuracy
  const sample = stars.slice(0, 20);
  const re = decodeStarList(encodeStarList(sample));
  for (let i = 0; i < sample.length; i++) {
    assert.ok(Math.abs(re[i].raDeg - sample[i].raDeg) < 0.03);
    assert.ok(Math.abs(re[i].decDeg - sample[i].decDeg) < 0.03);
    assert.ok(Math.abs(re[i].mag - sample[i].mag) < 0.07);
    assert.ok(Math.abs(re[i].bv - sample[i].bv) < 0.05);
  }

  // 5 constellations at London winter midnight (Orion, Ursa Major, Cassiopeia) and Sydney winter midnight (Crux, Scorpius)
  const london = skyOf({ date: Date.UTC(2025, 0, 15, 22, 0, 0), latitude: 51.5, longitude: 0 });
  const sydney = skyOf({ date: Date.UTC(2025, 5, 15, 12, 0, 0), latitude: -33.87, longitude: 151.21 });

  const findNearest = (raDeg: number, decDeg: number) => {
    const [tx, ty, tz] = starDirection(raDeg, decDeg);
    let best = stars[0], bestCos = -2;
    for (const s of stars) {
      const [x, y, z] = starDirection(s.raDeg, s.decDeg);
      const d = tx * x + ty * y + tz * z;
      if (d > bestCos) { bestCos = d; best = s; }
    }
    return { star: best, sepDeg: (Math.acos(Math.min(1, Math.max(-1, bestCos))) * 180) / Math.PI };
  };

  // Polaris due North at London latitude ~51.5 deg
  const pol = findNearest(37.95, 89.26);
  assert.ok(pol.sepDeg < 0.1, `Polaris sep=${pol.sepDeg}`);
  const polDir = starDirection(pol.star.raDeg, pol.star.decDeg, london.stars);
  const polAlt = (Math.asin(polDir[1]) * 180) / Math.PI;
  assert.ok(Math.abs(polAlt - 51.5) < 1.2 && polDir[2] < -0.5, `Polaris should stand due North near 51.5 deg: alt=${polAlt}`);

  // Orion (Betelgeuse, Rigel, Alnilam), Ursa Major (Dubhe, Alioth), Cassiopeia (Schedar, Caph) above London horizon
  for (const [name, ra, dec] of [
    ["Betelgeuse", 88.79, 7.41], ["Rigel", 78.63, -8.20], ["Alnilam", 84.05, -1.20],
    ["Dubhe", 165.93, 61.75], ["Alioth", 193.51, 55.96],
    ["Schedar", 10.13, 56.54], ["Caph", 2.29, 59.15],
  ] as const) {
    const f = findNearest(ra, dec);
    assert.ok(f.sepDeg < 0.1, `${name} missing (sep=${f.sepDeg})`);
    const d = starDirection(f.star.raDeg, f.star.decDeg, london.stars);
    assert.ok(d[1] > 0.1, `${name} should be above London winter horizon: y=${d[1]}`);
  }

  // Crux (Acrux, Mimosa, Gacrux) & Scorpius (Antares, Shaula) above Sydney winter horizon
  for (const [name, ra, dec] of [
    ["Acrux", 186.65, -63.10], ["Mimosa", 191.93, -59.69], ["Gacrux", 187.79, -57.11],
    ["Antares", 247.35, -26.43], ["Shaula", 263.40, -37.10],
  ] as const) {
    const f = findNearest(ra, dec);
    assert.ok(f.sepDeg < 0.1, `${name} missing (sep=${f.sepDeg})`);
    const d = starDirection(f.star.raDeg, f.star.decDeg, sydney.stars);
    assert.ok(d[1] > 0.2, `${name} should be high over Sydney winter night: y=${d[1]}`);
  }

  // All 100 brightest naked-eye stars present within 0.15 deg and 0.9 mag (including Alsephina, Gamma Velorum, and Sheratan)
  const brightest100: readonly [string, number, number, number][] = [
    ["Sirius", 101.29, -16.72, -1.46], ["Canopus", 95.99, -52.70, -0.74], ["Alpha Cen", 219.90, -60.83, -0.27],
    ["Arcturus", 213.92, 19.18, -0.05], ["Vega", 279.23, 38.78, 0.03], ["Capella", 79.17, 46.00, 0.08],
    ["Rigel", 78.63, -8.20, 0.13], ["Procyon", 114.83, 5.22, 0.34], ["Achernar", 24.43, -57.24, 0.46],
    ["Betelgeuse", 88.79, 7.41, 0.50], ["Hadar", 210.96, -60.37, 0.61], ["Altair", 297.70, 8.87, 0.76],
    ["Acrux", 186.65, -63.10, 0.76], ["Aldebaran", 68.98, 16.51, 0.86], ["Antares", 247.35, -26.43, 0.96],
    ["Spica", 201.30, -11.16, 0.97], ["Pollux", 116.33, 28.03, 1.14], ["Fomalhaut", 344.41, -29.62, 1.16],
    ["Deneb", 310.36, 45.28, 1.25], ["Mimosa", 191.93, -59.69, 1.25], ["Regulus", 152.09, 11.97, 1.39],
    ["Adhara", 104.66, -28.97, 1.50], ["Castor", 113.65, 31.89, 1.58], ["Shaula", 263.40, -37.10, 1.62],
    ["Gacrux", 187.79, -57.11, 1.63], ["Bellatrix", 81.28, 6.35, 1.64], ["Elnath", 81.57, 28.61, 1.65],
    ["Miaplacidus", 138.30, -69.72, 1.69], ["Alnilam", 84.05, -1.20, 1.69], ["Alnair", 332.06, -46.96, 1.74],
    ["Alnitak", 85.19, -1.94, 1.77], ["Alioth", 193.51, 55.96, 1.77], ["Dubhe", 165.93, 61.75, 1.79],
    ["Mirfak", 51.08, 49.86, 1.79], ["Kaus Australis", 276.04, -34.38, 1.85], ["Gamma Velorum", 122.38, -47.34, 1.83],
    ["Wezen", 107.10, -26.39, 1.84], ["Sargas", 264.33, -43.00, 1.87], ["Avior", 125.63, -59.51, 1.86],
    ["Alkaid", 206.89, 49.31, 1.86], ["Atria", 252.17, -69.03, 1.91], ["Menkalinan", 89.88, 44.95, 1.90],
    ["Peacock", 306.41, -56.74, 1.94], ["Alhena", 99.43, 16.40, 1.92], ["Alsephina", 131.18, -54.71, 1.96],
    ["Alphard", 141.90, -8.66, 1.98], ["Mirzam", 95.67, -17.96, 1.98], ["Polaris", 37.95, 89.26, 1.98],
    ["Algieba", 154.99, 19.84, 2.01], ["Hamal", 31.79, 23.46, 2.01], ["Diphda", 10.90, -17.99, 2.04],
    ["Nunki", 283.82, -26.30, 2.05], ["Mirach", 17.43, 35.62, 2.05], ["Menkent", 211.67, -36.37, 2.06],
    ["Alpheratz", 2.10, 29.09, 2.06], ["Saiph", 86.94, -9.67, 2.06], ["Kochab", 222.68, 74.16, 2.08],
    ["Rasalhague", 263.73, 12.56, 2.08], ["Almach", 30.97, 42.33, 2.10], ["Tiaki", 340.66, -46.88, 2.11],
    ["Algol", 47.04, 40.96, 2.12], ["Denebola", 177.26, 14.57, 2.14], ["Muhlifain", 190.38, -48.96, 2.17],
    ["Sadr", 305.56, 40.26, 2.20], ["Suhail", 137.00, -43.43, 2.21], ["Alphecca", 233.67, 26.71, 2.22],
    ["Mintaka", 83.00, -0.30, 2.23], ["Eltanin", 269.15, 51.49, 2.23], ["Schedar", 10.13, 56.54, 2.23],
    ["Mizar", 200.98, 54.93, 2.23], ["Naos", 120.90, -40.00, 2.25], ["Aspidiske", 139.27, -59.28, 2.25],
    ["Caph", 2.29, 59.15, 2.27], ["Larawag", 252.54, -34.29, 2.29], ["Epsilon Cen", 204.97, -53.47, 2.30],
    ["Alpha Lup", 220.48, -47.39, 2.30], ["Dschubba", 240.08, -22.62, 2.32], ["Eta Cen", 218.88, -42.16, 2.33],
    ["Merak", 165.46, 56.38, 2.37], ["Izar", 221.25, 27.07, 2.37], ["Enif", 326.05, 9.88, 2.38],
    ["Ankaa", 6.57, -42.31, 2.39], ["Kappa Sco", 265.62, -39.03, 2.41], ["Scheat", 345.94, 28.08, 2.42],
    ["Sabik", 257.59, -15.72, 2.43], ["Phecda", 178.46, 53.69, 2.44], ["Alderamin", 319.64, 62.59, 2.44],
    ["Aludra", 111.02, -29.30, 2.45], ["Gienah Cyg", 311.55, 33.97, 2.46], ["Navi", 14.18, 60.72, 2.47],
    ["Markab", 346.19, 15.21, 2.49], ["Markeb", 140.53, -55.01, 2.50], ["Menkar", 45.57, 4.09, 2.53],
    ["Zeta Cen", 208.88, -47.29, 2.55], ["Zosma", 168.53, 20.52, 2.56], ["Acrab", 241.36, -19.81, 2.56],
    ["Zeta Oph", 249.29, -10.57, 2.56], ["Arneb", 83.18, -17.82, 2.58], ["Sheratan", 28.66, 20.81, 2.65],
    ["Phact", 84.91, -34.07, 2.64],
  ];
  for (const [name, ra, dec, v] of brightest100) {
    const f = findNearest(ra, dec);
    assert.ok(f.sepDeg < 0.15, `${name} missing (sep=${f.sepDeg.toFixed(3)})`);
    assert.ok(Math.abs(f.star.mag - v) < 0.9, `${name} mag=${f.star.mag.toFixed(2)} vs expected ${v}`);
  }

  // B-V color sanity: unit luminance, blue vs red
  for (const bv of [-0.3, 0.0, 0.65, 1.2, 1.85]) {
    const [r, g, b] = bvToRgb(bv);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    assert.ok(Math.abs(lum - 1) < 1e-4, `bv=${bv} lum=${lum}`);
  }
  const rigelCol = bvToRgb(-0.03);
  const betelCol = bvToRgb(1.85);
  assert.ok(rigelCol[2] > rigelCol[0], "blue supergiant should have B > R");
  assert.ok(betelCol[0] > betelCol[2] * 2, "red supergiant should have R >> B");

  // Anti-flicker PSF flux invariance across slow sub-pixel pan (< 5% variation)
  for (const sigma of [0.6, 0.8]) {
    let minS = Infinity, maxS = -Infinity;
    for (let i = 0; i < 100; i++) {
      const s = starPsfSumCpu(10 + i * 0.037, 10 + i * 0.023, sigma);
      if (s < minS) minS = s;
      if (s > maxS) maxS = s;
    }
    const relSpread = (maxS - minS) / ((maxS + minS) * 0.5);
    assert.ok(relSpread < 0.05, `sigma=${sigma} PSF spread ${(relSpread * 100).toFixed(2)}% exceeds 5%`);
  }
});

test("Package 11 & 12: round environment map WGSL, UV/roughness/irradiance math, and full lifecycle", async () => {
  checkWgsl("DOMES_ROUND_WGSL", DOMES_ROUND_WGSL, false);
  checkWgsl("ROUND_BLUR_WGSL", ROUND_BLUR_WGSL, true);
  checkWgsl("ROUND_IRRADIANCE_WGSL", ROUND_IRRADIANCE_WGSL, true);

  // UV <-> dir round-trip
  for (const d of [[0, 1, 0], [0, -1, 0], [1, 0, 0], [0, 0, 1], [0.4, 0.7, -0.5831], [-0.8, -0.2, 0.5657]] as const) {
    const len = Math.hypot(d[0], d[1], d[2]);
    const n: [number, number, number] = [d[0] / len, d[1] / len, d[2] / len];
    const [u, v] = dirToRoundUv(n);
    const back = roundUvToDir(u, v);
    assert.ok(Math.hypot(back[0] - n[0], back[1] - n[1], back[2] - n[2]) < 1e-5, `round-trip failed for ${n}`);
  }

  // Roughness -> mip level monotonic from 0 to 6
  let prev = -1;
  for (let r = 0; r <= 1.001; r += 0.1) {
    const lvl = roughnessToRoundLevel(r);
    assert.ok(lvl >= prev - 1e-9, `non-monotonic level at r=${r}`);
    prev = lvl;
  }
  assert.equal(roughnessToRoundLevel(0), 0);
  assert.equal(roughnessToRoundLevel(1), 6);

  // Cosine irradiance CPU quadrature accuracy (<= 1% vs exact analytical integrals)
  const W = 64, H = 32;
  const white = new Float32Array(W * H * 4);
  const cosSky = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const ct = Math.cos(((y + 0.5) / H) * Math.PI);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      white[i] = white[i + 1] = white[i + 2] = white[i + 3] = 1;
      cosSky[i] = cosSky[i + 1] = cosSky[i + 2] = Math.max(ct, 0);
      cosSky[i + 3] = 1;
    }
  }
  const irrWhite = irradianceCpu(white, W, H, [0, 1, 0]);
  assert.ok(Math.abs(irrWhite[0] - 1) < 1e-5, `white irradiance=${irrWhite[0]}`);
  const irrCos = irradianceCpu(cosSky, W, H, [0, 1, 0]);
  // Exact integral of max(cos t, 0)^2 sin t dOmega / PI = 2/3
  assert.ok(Math.abs(irrCos[0] - 2 / 3) < 0.005, `cosine sky irradiance=${irrCos[0]} vs 2/3`);

  // Full createSky with reflections:true + shafts:true + night:true (including lazy stars): 0 blocking pipelines, 75 sliced frames, 0 leaks
  assert.ok(DOMES_ROUND_WGSL.includes("fn roundShafts("), "DOMES_ROUND_WGSL must integrate shafts");
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
  cam.position.set(0, 14, 0);
  cam.lookAt(0, 14, -100);
  cam.updateMatrixWorld(true);
  const c = asyncCard();
  const sky = createSky(c.renderer, { reflections: true, shafts: true, night: true });
  await sky.ready;
  assert.ok(sky.environment, "sky.environment exists");
  assert.ok(sky.ambient(vec3(0, 1, 0) as unknown as THREE.Node<"vec3">), "sky.ambient builds TSL");
  assert.ok(sky.color(vec3(0, 0.5, -0.866) as unknown as THREE.Node<"vec3">, 0.25), "sky.color(dir, roughness) builds TSL");
  assert.ok(sky.mesh.children.some((ch) => ch.name === "volumetric-stars"), "stars mesh attached to sky.mesh");
  for (let f = 0; f < 75; f++) {
    sky.update(cam, { time: f * 0.05, sun: computeSunDirection(f < 35 ? 10 : -8, 180), air: CLEAR_DAY });
  }
  assert.deepEqual(c.blocking, [], "reflections+shafts+night must compile 0 blocking pipelines");
  sky.dispose();
  assert.equal(c.resources.size, 0, `leaked resources: ${c.resources.size}`);
});

test("Package 14: PassClock non-blocking ring, quality presets, smooth step sliding, and auto load response", async () => {
  // 1. PassClock with timestamp-query feature
  const c = asyncCard(true);
  const clock = new PassClock(c.device);
  assert.equal(clock.supported, true);
  assert.equal(clock.timings(), null);
  const enc = c.device.createCommandEncoder();
  assert.equal(clock.beginFrame("fair:D", 960 * 540), true);
  assert.ok(clock.mark("clouds"));
  assert.ok(clock.mark("gathering"));
  const slot = clock.endFrame(enc);
  assert.ok(slot);
  clock.scheduleRead(slot, 1.0);
  await Promise.resolve();
  const t = clock.timings();
  assert.ok(t && Math.abs(t.clouds - 0.5) < 0.01 && Math.abs(t.gathering - 0.5) < 0.01, `timings=${JSON.stringify(t)}`);
  const drained = clock.drain();
  assert.equal(drained.length, 1);
  assert.ok(Math.abs(drained[0].totalMs - 1.0) < 0.02);
  clock.dispose();
  assert.equal(c.resources.size, 0, "PassClock.dispose must free all querySets & buffers");

  // 2. Quality validation, smooth step sliding, and auto load downgrade/upgrade
  const c2 = asyncCard(true);
  const sky = createSky(c2.renderer, { quality: "auto", budget: 4 });
  await sky.ready;
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
  cam.position.set(0, 14, 0);
  cam.lookAt(0, 14, -100);
  cam.updateMatrixWorld(true);

  assert.throws(() => { sky.quality = "bogus" as "high"; }, CloudsError);

  // Switch quality to low -> steps slide down gradually by 1/frame (from 64 toward 40)
  sky.quality = "low";
  sky.update(cam, { time: 0 });
  const s1 = c2.lastUni()![59];
  sky.update(cam, { time: 0.016 });
  const s2 = c2.lastUni()![59];
  assert.equal(s1 - s2, 1, `steps should slide by 1/frame: ${s1} -> ${s2}`);

  sky.dispose();
  assert.equal(c2.resources.size, 0, `leaked resources: ${c2.resources.size}`);
});

test("Regression: PassClock two-encoder anywhere merge, dynamic night guard, continuous nightLuts across 12 deg, and no-timestamp fallback", async () => {
  // 1. PassClock two-encoder anywhere merging (beginFrame with sub=true + beginView)
  {
    const c = asyncCard(true);
    const clock = new PassClock(c.device);
    const enc1 = c.device.createCommandEncoder();
    assert.equal(clock.beginFrame("fair:D", 640 * 360, true), true);
    assert.ok(clock.mark("shadow"));
    const s1 = clock.endFrame(enc1);
    assert.ok(s1);
    clock.scheduleRead(s1, 1.0);

    const enc2 = c.device.createCommandEncoder();
    assert.equal(clock.beginView(640 * 360), true);
    assert.ok(clock.mark("clouds"));
    assert.ok(clock.mark("gathering"));
    const s2 = clock.endFrame(enc2);
    assert.ok(s2);
    clock.scheduleRead(s2, 1.0);
    await Promise.resolve();
    const timings = clock.timings();
    assert.ok(timings && timings.shadow > 0 && timings.clouds > 0 && timings.gathering > 0, `anywhere timings=${JSON.stringify(timings)}`);
    const drained = clock.drain();
    assert.equal(drained.length, 1);
    assert.ok(Math.abs(drained[0].totalMs - 1.5) < 0.05, `merged totalMs=${drained[0].totalMs}`);
    clock.dispose();
    assert.equal(c.resources.size, 0);
  }

  // 2. Dynamic night: true toggle before nightLuts finishes compiling must keep eye=1 and duskW=0 until ready
  {
    const c = asyncCard(false);
    const releases: (() => void)[] = [];
    const dev = c.device as unknown as { createComputePipelineAsync: (d: { label?: string }) => Promise<unknown> };
    const origAsync = dev.createComputePipelineAsync;
    dev.createComputePipelineAsync = async (d: { label?: string }) => {
      if (d.label?.includes("night")) await new Promise<void>((r) => { releases.push(r); });
      return origAsync(d);
    };
    const sky = createSky(c.renderer, { night: false });
    await sky.ready;
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
    cam.position.set(0, 14, 0);
    cam.lookAt(0, 14, -100);
    cam.updateMatrixWorld();

    sky.update(cam, { time: 0, sun: computeSunDirection(-5, 180), night: true });
    const pendingExtra = c.lastExtra()!;
    assert.equal(pendingExtra[AT.eye], 1, "eye must stay 1 while nightLuts is still compiling");
    assert.equal(pendingExtra[AT.duskW], 0, "duskW must stay 0 while nightLuts is still compiling");

    for (const r of releases) r();
    await new Promise((r) => setTimeout(r, 5));
    sky.update(cam, { time: 0.1, sun: computeSunDirection(-5, 180), night: true });
    const readyExtra = c.lastExtra()!;
    assert.ok(readyExtra[AT.eye] > 10, `eye should activate once nightLuts ready, got ${readyExtra[AT.eye]}`);
    assert.equal(readyExtra[AT.duskW], 1, "duskW should activate once nightLuts ready");
    sky.dispose();
    assert.equal(c.resources.size, 0);
  }

  // 3. Daytime pale moon works above 12 deg when night: true (continuous nightLuts across 12 deg)
  {
    const c = asyncCard(false);
    const sky = createSky(c.renderer, { night: true });
    await sky.ready;
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
    cam.position.set(0, 14, 0);
    cam.lookAt(0, 14, -100);
    cam.updateMatrixWorld();
    sky.update(cam, { time: 0, sun: computeSunDirection(25, 110), moon: { toward: computeSunDirection(24, 180) } });
    const e = c.lastExtra()!;
    assert.equal(e[AT.eye], 1, "eye stays 1 by day");
    assert.equal(e[AT.duskW], 0, "duskW stays 0 by day");
    assert.equal(e[AT.nightGlow], 0, "nightGlow stays 0 by day");
    assert.ok(e[AT.moonOver] > 0, `daytime pale moonOver should be > 0, got ${e[AT.moonOver]}`);
    sky.dispose();
    assert.equal(c.resources.size, 0);
  }

  // 4. No-timestamp late-frame fallback: steps down when >10% frames late, steps back up & gives up if not helped after 4s
  {
    const origNow = performance.now.bind(performance);
    let fakeMs = 1000;
    performance.now = () => fakeMs;
    try {
      const c = asyncCard(false);
      const sky = createSky(c.renderer, { quality: "auto", budget: 4 });
      await sky.ready;
      const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
      cam.position.set(0, 14, 0);
      cam.lookAt(0, 14, -100);
      cam.updateMatrixWorld();
      // 122 frames where 20% are late (40 ms vs 16 ms median) -> should step down from high (64) to medium (52)
      for (let i = 0; i < 122; i++) {
        fakeMs += i % 5 === 0 ? 40 : 16;
        sky.update(cam, { time: i * 0.016 });
      }
      // Step sliding moves 1/frame toward 52 -> after 2 frames, steps must be < 64
      fakeMs += 16; sky.update(cam, { time: 2.0 });
      fakeMs += 16; sky.update(cam, { time: 2.016 });
      const droppedSteps = c.lastUni()![59];
      assert.ok(droppedSteps < 64, `no-timestamp fallback should lower steps from 64, got ${droppedSteps}`);

      // Continue same 20% late frames for > 4s (clouds were NOT the bottleneck) -> must step back up toward 64 and give up!
      for (let i = 0; i < 260; i++) {
        fakeMs += i % 5 === 0 ? 40 : 16;
        sky.update(cam, { time: 2.1 + i * 0.016 });
      }
      const recoveredSteps = c.lastUni()![59];
      assert.equal(recoveredSteps, 64, `no-timestamp fallback must restore steps=64 and give up, got ${recoveredSteps}`);
      sky.dispose();
      assert.equal(c.resources.size, 0);
    } finally {
      performance.now = origNow;
    }
  }

  // 5. PassClock variantKey separates shafts active/inactive, and frame.load drives auto even when timestamps exist
  {
    const origNow = performance.now.bind(performance);
    let fakeMs = 5000;
    performance.now = () => fakeMs;
    try {
      const c = asyncCard(true);
      const sky = createSky(c.renderer, { quality: "auto", budget: 4, shafts: true });
      await sky.ready;
      const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
      cam.position.set(0, 14, 0);
      cam.lookAt(0, 14, -100);
      cam.updateMatrixWorld();

      // Drive heavy load (1.8x budget) for 7 s -> auto steps down despite PassClock returning 0.5 ms stamps
      for (let i = 0; i < 70; i++) {
        fakeMs += 105;
        sky.update(cam, { time: i * 0.1, load: 1.8 });
        await Promise.resolve();
      }
      const lowSteps = c.lastUni()![59];
      assert.ok(lowSteps < 64, `frame.load=1.8 should step down auto quality even with timestamp-query, got steps=${lowSteps}`);

      // Release load (0.4x budget) for 25 s (past 10s FIRST_WAIT + 10s LOOK_BACK) -> auto recovers back to 64
      for (let i = 0; i < 240; i++) {
        fakeMs += 105;
        sky.update(cam, { time: 7 + i * 0.1, load: 0.4 });
        await Promise.resolve();
      }
      const recSteps = c.lastUni()![59];
      assert.equal(recSteps, 64, `frame.load=0.4 should recover auto quality back to 64, got steps=${recSteps}`);

      // Intermittent frame.load: switch back to omitting load while PassClock has a 1-frame-older sample -> no reset
      fakeMs += 105;
      sky.update(cam, { time: 31.1, load: 1.8 });
      fakeMs += 16;
      sky.update(cam, { time: 31.12 });
      await Promise.resolve();
      fakeMs += 16;
      sky.update(cam, { time: 31.14 });
      assert.equal(c.lastUni()![59], 64, "intermittent load omission must not destabilize auto quality");
      sky.dispose();
      assert.equal(c.resources.size, 0);
    } finally {
      performance.now = origNow;
    }
  }

  // 6. Dusk resize carry() must NOT double-multiply eyeRatio in resolve
  {
    const c = asyncCard(false);
    const sky = createSky(c.renderer, { night: true });
    await sky.ready;
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
    cam.position.set(0, 14, 0);
    cam.lookAt(0, 14, -100);
    cam.updateMatrixWorld();
    sky.update(cam, { time: 0, sun: computeSunDirection(-2.0, 180), pictureHeight: 360 });
    // Resize while eye increases (~1.85x): CarryPass scales history by eyeRatio, so resolve must receive eyeRatio = 1
    sky.update(cam, { time: 0.016, sun: computeSunDirection(-3.2, 180), pictureHeight: 320 });
    assert.equal(c.lastExtra()![AT.eyeRatio], 1, "carried resize frame must set resolve eyeRatio = 1 to avoid double-scaling");
    // Next frame without resize applies eyeRatio normally (> 1.1)
    sky.update(cam, { time: 0.032, sun: computeSunDirection(-4.0, 180), pictureHeight: 320 });
    assert.ok(c.lastExtra()![AT.eyeRatio] > 1.2, `non-resize dusk frame must apply eyeRatio normally, got ${c.lastExtra()![AT.eyeRatio]}`);
    sky.dispose();
    assert.equal(c.resources.size, 0);
  }

  // 7. PassClock sequential watermark for TBDR overlapping render passes (Apple Silicon Metal):
  //    vertex-start timestamps coincide at T0 while fragment-end timestamps advance sequentially.
  //    Must attribute exclusive incremental ms to shafts & gathering and NOT inflate slowness when clouds get heavier.
  {
    const c = asyncCard(true);
    let stamps: bigint[] = [];
    const dev = c.device as unknown as {
      createBuffer: (d: { label: string; size: number }) => { getMappedRange?: (off?: number, len?: number) => ArrayBuffer };
    };
    const origBuf = dev.createBuffer.bind(dev);
    dev.createBuffer = (d) => {
      const b = origBuf(d);
      b.getMappedRange = () => {
        const arr = new BigInt64Array(32);
        for (let i = 0; i < stamps.length; i++) arr[i] = stamps[i];
        return arr.buffer;
      };
      return b;
    };
    const clock = new PassClock(c.device);
    const px = 1920 * 1080;

    // Frame A (fair sky): clouds=1.2ms, shafts=0.25ms, gathering=0.30ms (all vertex-starts at T0 = 10_000_000ns)
    stamps = [
      10_000_000n, 11_200_000n, // clouds:    +1.20 ms
      10_000_000n, 11_450_000n, // shafts:    +0.25 ms incremental (1.45 ms raw!)
      10_000_000n, 11_750_000n, // gathering: +0.30 ms incremental (1.75 ms raw!)
    ];
    let enc = c.device.createCommandEncoder();
    assert.equal(clock.beginFrame("fair:D:S", px), true);
    clock.mark("clouds"); clock.mark("shafts"); clock.mark("gathering");
    let slot = clock.endFrame(enc);
    clock.scheduleRead(slot, 1.0);
    await Promise.resolve();
    const tA = clock.timings()!;
    assert.ok(Math.abs(tA.clouds - 1.2) < 0.01, `TBDR clouds ms=${tA.clouds}`);
    assert.ok(Math.abs(tA.shafts - 0.25) < 0.01, `TBDR shafts ms=${tA.shafts}`);
    assert.ok(Math.abs(tA.gathering - 0.3) < 0.01, `TBDR gathering ms=${tA.gathering}`);
    const sA = clock.drain();
    assert.equal(sA.length, 1);
    assert.ok(Math.abs(sA[0].totalMs - 1.75) < 0.02, `totalMs=${sA[0].totalMs}`);
    assert.ok(Math.abs(sA[0].slow - 1.0) < 0.02, `baseline slow=${sA[0].slow}`);

    // Skip 3 unmeasured frames to hit the 4th frame slot
    clock.beginFrame("fair:D:S", px); clock.beginFrame("fair:D:S", px); clock.beginFrame("fair:D:S", px);

    // Frame B (heavy storm on slow GPU): clouds=8.0ms, shafts=0.25ms, gathering=0.30ms
    stamps = [
      20_000_000n, 28_000_000n, // clouds:    +8.00 ms
      20_000_000n, 28_250_000n, // shafts:    +0.25 ms incremental (8.25 ms raw!)
      20_000_000n, 28_550_000n, // gathering: +0.30 ms incremental (8.55 ms raw!)
    ];
    enc = c.device.createCommandEncoder();
    assert.equal(clock.beginFrame("fair:D:S", px), true);
    clock.mark("clouds"); clock.mark("shafts"); clock.mark("gathering");
    slot = clock.endFrame(enc);
    clock.scheduleRead(slot, 2.0);
    await Promise.resolve();
    const tB = clock.timings()!;
    assert.ok(Math.abs(tB.clouds - 8.0) < 0.01, `TBDR storm clouds ms=${tB.clouds}`);
    assert.ok(Math.abs(tB.shafts - 0.25) < 0.01, `TBDR storm shafts ms=${tB.shafts}`);
    assert.ok(Math.abs(tB.gathering - 0.3) < 0.01, `TBDR storm gathering ms=${tB.gathering}`);
    const sB = clock.drain();
    assert.equal(sB.length, 1);
    assert.ok(Math.abs(sB[0].totalMs - 8.55) < 0.02, `storm totalMs=${sB[0].totalMs}`);
    // Crucial: slowness must remain ~1.0 (NOT ~4.9x!), so quality:auto genuinely sees 8.55ms > 4ms budget!
    assert.ok(Math.abs(sB[0].slow - 1.0) < 0.02, `storm slowness must stay ~1.0, got ${sB[0].slow}`);
    clock.dispose();
    assert.equal(c.resources.size, 0);
  }

  // 8. Star field depth occlusion & optional gain: stars test against far plane depth (standard & reversed depth), never write depth, and support opt-in gain defaulting to 1.
  {
    const starsSrc = readFileSync(resolve(import.meta.dirname, "../src/sky/stars.ts"), "utf8");
    const skySrc = readFileSync(resolve(import.meta.dirname, "../src/sky/sky.ts"), "utf8");
    assert.match(starsSrc, /depthTest:\s*true/);
    assert.match(starsSrc, /depthFunc:\s*THREE\.LessEqualDepth/);
    assert.match(starsSrc, /depthWrite:\s*false/);
    assert.match(starsSrc, /uFarZ/);
    assert.match(skySrc, /readonly gain\?: number/);
    assert.match(skySrc, /starGainOf\(nightOpt\)/);
  }
});
