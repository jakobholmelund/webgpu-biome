import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three/webgpu";
import { texture, vec4 } from "three/tsl";
import {
  CLEAR_DAY,
  computeSunDirection,
  createSky,
  extraHazePerKm,
} from "../src/index.ts";
import { ATMOS_LUT_WGSL, atmosLutWgsl, steppedSun, sunStepKey } from "../src/air/luts.ts";
import { EXTRA_LONG } from "../src/forms/kind.ts";
import { DOMES_ANYWHERE_WGSL, DOMES_GATHER_WGSL } from "../src/sky/anywhere.ts";
import { DOMES_FORM } from "../src/forms/domes.ts";
import { DOMES_RAYMARCH_WGSL, DOMES_RESOLVE_WGSL } from "../src/sky/march.ts";
import { RAIN_AND_FLASH_WGSL } from "../src/sky/rain.ts";
import { AT, NUM } from "../src/sky/numbers.ts";
import { SHADE_MIPS_WGSL } from "../src/sky/shademips.ts";
import { SHAFTS_WGSL, computeShaftsCpu } from "../src/sky/shafts.ts";
import { LOW_WAY_WGSL, lowSunWayFor, lowSunWayMiddle } from "../src/sky/sunway.ts";
import { card } from "./card.ts";

/** Checks WGSL text for reserved words used as identifiers, inverted smoothstep(a, b, x) with literal a > b, and binding caps. */
function checkWgsl(name: string, code: string, strictNew = true) {
  const bare = code.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  if (strictNew) {
    assert.ok(!code.includes("`"), `${name}: contains backtick`);
    const ss = /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g;
    for (const m of bare.matchAll(ss)) {
      const a = Number(m[1]), b = Number(m[2]);
      assert.ok(a <= b, `${name}: inverted WGSL smoothstep(${a}, ${b}, ...)`);
    }
  } else {
    assert.ok(!bare.includes("`"), `${name}: contains backtick outside comments`);
  }
  assert.ok(!/\b(?:let|var|fn)\s+(?:from|set)\b/.test(bare), `${name}: declares WGSL reserved word 'from' or 'set'`);
  assert.ok(!/\(\s*(?:from|set)\s*:/.test(bare), `${name}: uses WGSL reserved word 'from' or 'set' as parameter`);
  const texCount = (bare.match(/\bvar\s+\w+\s*:\s*texture_(?:2d|3d|depth_2d|depth_multisampled_2d|multisampled_2d)/g) ?? []).length;
  const storCount = (bare.match(/\bvar<storage\b/g) ?? []).length;
  assert.ok(texCount <= 16, `${name}: ${texCount} sampled textures exceeds 16`);
  assert.ok(storCount <= 8, `${name}: ${storCount} storage buffers exceeds 8`);
}

function asyncCard() {
  const base = card();
  const blocking: string[] = [];
  const dev = base.device as unknown as Record<string, unknown>;
  const origR = dev.createRenderPipeline as (d: { label?: string; fragment: { entryPoint: string } }) => unknown;
  const origC = dev.createComputePipeline as (d: { label?: string; compute: { entryPoint: string } }) => unknown;
  dev.createRenderPipeline = (d: { label?: string; fragment: { entryPoint: string } }) => { blocking.push(`r:${d.label ?? d.fragment.entryPoint}`); return origR(d); };
  dev.createComputePipeline = (d: { label?: string; compute: { entryPoint: string } }) => { blocking.push(`c:${d.label ?? d.compute.entryPoint}`); return origC(d); };
  dev.createRenderPipelineAsync = async (d: { label?: string; fragment: { entryPoint: string } }) => { await Promise.resolve(); return origR(d); };
  dev.createComputePipelineAsync = async (d: { label?: string; compute: { entryPoint: string } }) => { await Promise.resolve(); return origC(d); };
  const renderer = {
    ...base.renderer,
    xr: { isPresenting: false },
    init: async () => {},
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(960, 540),
  } as unknown as THREE.WebGPURenderer;
  const lastExtra = () => [...base.frames].reverse().find((f) => f.length === EXTRA_LONG * 4);
  return { ...base, blocking, renderer, lastExtra };
}

test("Package 3: atmosphere LUT WGSL variants & 4-decimal low-sun stepping", () => {
  checkWgsl("ATMOS_LUT_WGSL", ATMOS_LUT_WGSL);
  checkWgsl("atmosLutWgsl(false)", atmosLutWgsl(false));
  checkWgsl("atmosLutWgsl(true)", atmosLutWgsl(true));

  const sLow1 = computeSunDirection(0.5, 180);
  const sLow2 = computeSunDirection(0.52, 180);
  assert.notEqual(sunStepKey(sLow1), sunStepKey(sLow2), "low sun should step finely (4 decimals)");
  const qLow = steppedSun(sLow1);
  assert.ok(Math.abs(Math.hypot(qLow[0], qLow[1], qLow[2]) - 1) < 1e-6, "steppedSun stays unit length");

  const sHigh1 = computeSunDirection(25, 180);
  const sHigh2 = computeSunDirection(25.01, 180);
  assert.equal(sunStepKey(sHigh1), sunStepKey(sHigh2), "high sun uses 3-decimal stepping");
});

test("Package 4: lowSunWayFor covers ground to cloud top smoothly across -3..6.6 deg", () => {
  checkWgsl("LOW_WAY_WGSL", LOW_WAY_WGSL, false);
  let prevMix = 0;
  for (let deg = 4.0; deg >= 2.0; deg -= 0.05) {
    const sun = computeSunDirection(deg, 180);
    const way = lowSunWayFor(sun, 1800, 2700, false, true);
    assert.ok(way.mix >= prevMix - 1e-9, `mix should increase monotonically as sun sets (${deg} deg)`);
    assert.ok(way.mix - prevMix < 0.09, `mix step too sharp at ${deg} deg`);
    prevMix = way.mix;
  }
  assert.equal(lowSunWayFor(computeSunDirection(3.6, 180), 1800, 2700, false, true).mix, 0);
  assert.equal(lowSunWayFor(computeSunDirection(2.4, 180), 1800, 2700, false, true).mix, 1);
  assert.equal(lowSunWayFor(computeSunDirection(6.0, 180), 1800, 2700, true, false).active, true);
  assert.equal(lowSunWayFor(computeSunDirection(9.0, 180), 1800, 2700, true, false).active, false);

  for (const deg of [-3, -1, 0, 2, 5, 6.6]) {
    const sun = computeSunDirection(deg, 180);
    const way = lowSunWayFor(sun, 1800, 2700, true, true);
    const R = 6371000;
    for (const s of [-way.reach, 0, way.reach]) {
      for (const alt of [0, 1800, 4500]) {
        const h0 = alt - s * way.sunTan - (s * s) / (2 * R);
        const v = (h0 - way.rowMin) / way.rowSpan;
        assert.ok(v >= -0.02 && v <= 1.02, `alt=${alt} at s=${s} deg=${deg} out of volume: v=${v}`);
      }
    }
  }

  const way = lowSunWayFor(computeSunDirection(2, 180), 1800, 2700, true, true);
  const c0 = lowSunWayMiddle(way, [100, 50]);
  const c1 = lowSunWayMiddle(way, [105, 52]);
  assert.deepEqual(c0, c1, "small sub-texel motion should snap to the same volume center");
});

test("Package 5: crepuscular shafts CPU walk accuracy (no-cloud, closed, and 24x2 vs 4000 steps)", () => {
  checkWgsl("SHADE_MIPS_WGSL", SHADE_MIPS_WGSL);
  checkWgsl("SHAFTS_WGSL", SHAFTS_WGSL);

  const rd = computeSunDirection(12, 172);
  const sun = computeSunDirection(27, 180);

  const open = computeShaftsCpu({ rd, sun, dA: 8000, visibilityAt: () => 1 });
  assert.ok(Math.abs(open.rhoA - 1) < 1e-3, `no-cloud rhoA=${open.rhoA}`);
  assert.ok(Math.abs(open.rhoB - 1) < 1e-3, `no-cloud rhoB=${open.rhoB}`);

  const shut = computeShaftsCpu({ rd, sun, dA: 12000, visibilityAt: () => 0.15 });
  assert.ok(shut.rhoA > 0.15 && shut.rhoA < 0.7, `closed cover rhoA=${shut.rhoA}`);
  assert.ok(shut.rhoB > shut.rhoA && shut.rhoB < 1.0, `rhoB (${shut.rhoB}) > rhoA (${shut.rhoA})`);

  for (const [elev, rdElev] of [[27, 10], [9, 6], [5, 4]] as const) {
    const s = computeSunDirection(elev, 180);
    const r = computeSunDirection(rdElev, 174);
    const pattern = (t: number, h: number) => {
      if (h > 4500) return 1;
      const band = Math.sin(t * 0.0014 + 0.7) + 0.5 * Math.cos(t * 0.0029);
      return band > 0.1 ? 0.95 : 0.08;
    };
    const truth = computeShaftsCpu({ rd: r, sun: s, hazeKm: 0.15, steps: 4000, looksPerStep: 1, dA: 9000, visibilityAt: pattern });
    const fast = computeShaftsCpu({ rd: r, sun: s, hazeKm: 0.15, steps: 24, looksPerStep: 2, dA: 9000, visibilityAt: pattern });
    assert.ok(Math.abs(fast.rhoA - truth.rhoA) < 0.03, `elev=${elev}: rhoA fast=${fast.rhoA.toFixed(4)} vs truth=${truth.rhoA.toFixed(4)}`);
    assert.ok(Math.abs(fast.rhoB - truth.rhoB) < 0.03, `elev=${elev}: rhoB fast=${fast.rhoB.toFixed(4)} vs truth=${truth.rhoB.toFixed(4)}`);
  }
});

test("Package 6: march/resolve/anywhere WGSL caps and visibility haze extinction", () => {
  checkWgsl("DOMES_RAYMARCH_WGSL", DOMES_RAYMARCH_WGSL, false);
  checkWgsl("DOMES_RESOLVE_WGSL", DOMES_RESOLVE_WGSL, true);
  checkWgsl("DOMES_ANYWHERE_WGSL(1)", DOMES_ANYWHERE_WGSL(1), false);
  checkWgsl("DOMES_ANYWHERE_WGSL(4)", DOMES_ANYWHERE_WGSL(4), false);
  checkWgsl("DOMES_GATHER_WGSL(1)", DOMES_GATHER_WGSL(1), true);
  checkWgsl("DOMES_GATHER_WGSL(4)", DOMES_GATHER_WGSL(4), true);

  const h5 = extraHazePerKm(CLEAR_DAY, 5000);
  const h20 = extraHazePerKm(CLEAR_DAY, 20000);
  const hInf = extraHazePerKm(CLEAR_DAY, 1e9);
  assert.ok(h5 > 0.7 && h5 < 0.8, `5 km haze/km=${h5}`);
  assert.ok(h20 > 0.15 && h20 < 0.21, `20 km haze/km=${h20}`);
  assert.equal(hInf, 0, "huge visibility should clamp extra haze to 0");
  assert.ok(h5 > h20, "shorter visibility must add stronger haze");
});

test("Package 8: createSky with shafts/night/visibility/anywhere has 0 blocking pipelines, default slots stay zero, 0 leaks across resizes", async () => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 10000);
  cam.position.set(0, 14, 0);
  cam.lookAt(0, 14, -100);
  cam.updateMatrixWorld(true);

  // 1. Default day sky: AT.shafts=0, AT.haze=0, AT.duskW=0, AT.lowWayMix=0
  {
    const c = asyncCard();
    const sky = createSky(c.renderer);
    await sky.ready;
    sky.update(cam, { time: 0 });
    assert.deepEqual(c.blocking, [], "default createSky must use async pipelines");
    const last = c.lastExtra()!;
    assert.equal(last[AT.shafts], 0);
    assert.equal(last[AT.haze], 0);
    assert.equal(last[AT.hazeGiven], 0);
    assert.equal(last[AT.duskW], 0);
    assert.equal(last[AT.lowWayMix], 0);
    sky.dispose();
    assert.deepEqual(sky.gpuCounts(), { buffers: 0, textures: 0 });
    assert.equal(c.resources.size, 0, `leaked: ${[...c.resources].map((r) => (r as { label?: string }).label)}`);
  }

  // 2. Shafts + night + visibility: 0 blocking pipelines, proper slots populated, 0 leaks
  {
    const c = asyncCard();
    const sky = createSky(c.renderer, { shafts: true, night: true });
    await sky.ready;
    sky.update(cam, { time: 1, sun: { elevation: 2, azimuth: 180 }, visibility: 5000 });
    assert.deepEqual(c.blocking, [], "shafts+night createSky must use async pipelines");
    const last = c.lastExtra()!;
    assert.equal(last[AT.shafts], 1);
    assert.equal(last[AT.hazeGiven], 1);
    assert.ok(last[AT.haze] > 0.7);
    assert.equal(last[AT.duskW], 1);
    assert.equal(last[AT.lowWayOn], 1);
    assert.equal(last[AT.lowWayMix], 1);
    sky.dispose();
    assert.deepEqual(sky.gpuCounts(), { buffers: 0, textures: 0 });
    assert.equal(c.resources.size, 0, `leaked: ${[...c.resources].map((r) => (r as { label?: string }).label)}`);
  }

  // 3. Anywhere + shafts + haze: multiple resizes with zero double-destroy and zero leaks
  {
    const c = asyncCard();
    const sky = createSky(c.renderer, { anywhere: true, shafts: true });
    await sky.ready;
    const depthTex = new THREE.DepthTexture(640, 360);
    const overNode = sky.over(vec4(0.5, 0.5, 0.5, 1), texture(depthTex) as unknown as THREE.TextureNode, { camera: cam, haze: true });
    const backend = (c.renderer as unknown as { backend: { get(t: object): { texture?: object } } }).backend;
    const sizes = [[640, 360], [800, 450], [1024, 576], [640, 360]];
    for (let i = 0; i < sizes.length; i++) {
      const [w, h] = sizes[i];
      const fakeDepth = { width: w, height: h, sampleCount: 1, createView: () => ({}) };
      (c.renderer as unknown as { initTexture(t: object): void }).initTexture(depthTex);
      Object.assign(backend.get(depthTex), { texture: fakeDepth });
      sky.update(cam, { time: i * 0.5, visibility: 8000 });
      overNode.updateBefore({ renderer: c.renderer } as unknown as THREE.NodeFrame);
    }
    assert.deepEqual(c.blocking, [], "anywhere+shafts+haze must use async pipelines");
    sky.dispose();
    assert.deepEqual(sky.gpuCounts(), { buffers: 0, textures: 0 });
    assert.equal(c.resources.size, 0, `leaked: ${[...c.resources].map((r) => (r as { label?: string }).label)}`);
  }
});

test("Regression: walkLowSun centered slice alignment (<5% vs straight CPU march), smooth lowWayMix, no belowW horizon artifact, sunlit rainLit", () => {
  // 1. CPU mirror of walkLowSun centered slices + sunward pre-march (+32 km -> +128 km) vs fine straight march across 20 test points
  const R_EARTH = 6371000, BASE = 1800, DEEP = 2400, REACH = 32000, SLICES = 48, LOOKS = 3;
  const density = (s: number, h: number) => {
    const u = (h - BASE) / DEEP;
    if (u <= 0 || u >= 1) return 0;
    const bell = Math.sin(u * Math.PI);
    const wave = 0.5 + 0.5 * Math.sin(s * 0.00017 + 0.7) * Math.cos(s * 0.00009 - 0.3);
    return 0.0012 * bell * wave;
  };
  for (const deg of [2, 0, -1, -2]) {
    const sun = computeSunDirection(deg, 180);
    const lat = lowSunWayFor(sun, BASE, DEEP, true, true);
    const tanE = lat.sunTan;
    const invCos = 1 / Math.max(Math.hypot(sun[0], sun[2]), 0.1);
    const stepLen = (2 * REACH) / (SLICES * LOOKS);
    let maxRelErr = 0;
    for (let k = 0; k < 5; k++) {
      const h0 = lat.rowMin + ((k + 0.5) / 5) * lat.rowSpan;
      // Pre-march sunward from +32 km up to +128 km over the curved-ray cloud intersection
      let preSum = 0;
      const sCap = REACH + 96000;
      const disc = tanE * tanE - (2 / R_EARTH) * (h0 - (BASE + DEEP));
      if (disc > 0) {
        const sTop = Math.min(sCap, (-tanE + Math.sqrt(disc)) * R_EARTH);
        if (sTop > REACH) {
          let sStart = REACH;
          const discB = tanE * tanE - (2 / R_EARTH) * (h0 - BASE);
          if (h0 + REACH * tanE + (REACH * REACH) / (2 * R_EARTH) < BASE && discB > 0) {
            sStart = Math.max(REACH, (-tanE + Math.sqrt(discB)) * R_EARTH);
          }
          const preSpan = sTop - sStart;
          if (preSpan > 1) {
            const pStep = preSpan / 32;
            for (let pi = 0; pi < 32; pi++) {
              const sp = sStart + (pi + 0.5) * pStep;
              preSum += density(sp, h0 + sp * tanE + (sp * sp) / (2 * R_EARTH)) * pStep * invCos;
            }
          }
        }
      }
      // Walk slices with centered write (i % 3 == 1) matching walkLowSun WGSL
      const sliceVals = new Float64Array(SLICES);
      let acc = preSum;
      for (let i = 0; i < SLICES * LOOKS; i++) {
        const s = REACH - (i + 0.5) * stepLen;
        acc += density(s, h0 + s * tanE + (s * s) / (2 * R_EARTH)) * stepLen * invCos;
        if (i % LOOKS === 1) sliceVals[Math.floor(i / LOOKS)] = acc;
      }
      // Compare slice 24 (s ≈ 0) against fine 1000-step straight CPU integral from +128 km to slice center
      const targetS = REACH - (24 + 0.5) * ((2 * REACH) / SLICES);
      let exact = 0;
      const N = 1000;
      const ds = (sCap - targetS) / N;
      for (let j = 0; j < N; j++) {
        const sp = targetS + (j + 0.5) * ds;
        exact += density(sp, h0 + sp * tanE + (sp * sp) / (2 * R_EARTH)) * ds * invCos;
      }
      if (exact > 0.05) {
        const rel = Math.abs(sliceVals[24] - exact) / exact;
        if (rel > maxRelErr) maxRelErr = rel;
      }
    }
    assert.ok(maxRelErr < 0.05, `walkLowSun column error ${(maxRelErr * 100).toFixed(2)}% >= 5% at sun=${deg} deg`);
  }

  // 2. Shader structural locks for our fixes
  assert.ok(LOW_WAY_WGSL.includes("i % looks == 1"), "walkLowSun must write at slice midpoint (i % looks == 1)");
  assert.ok(!DOMES_FORM.body.includes("extra.e[44].w <= 0.5"), "domeShade must blend smoothly without hard 0.5 cutoff on lowWayMix");
  assert.ok(!DOMES_RESOLVE_WGSL.includes("belowW"), "DOMES_RESOLVE_WGSL must not unclamp skyRd.y below horizon");
  assert.ok(RAIN_AND_FLASH_WGSL.includes("rainLit: f32"), "applyRainAndFlash must accept rainLit");
  assert.ok(DOMES_RESOLVE_WGSL.includes("applyRainAndFlash(pic, rd, extra.e[13].w, 60000.0, dotWide, false, rainLit)"), "DOMES_RESOLVE_WGSL must pass rainLit");
  assert.ok(DOMES_GATHER_WGSL(1).includes("applyRainAndFlash(baseSample, rd, eyeHigh, min(there, cut.ground), dotWide, there < FAR, rainLit)"), "DOMES_GATHER_WGSL must pass rainLit");

  // 3. Anywhere foreground shafts distance (farTex.w), centered shafts farTex footprint, rain-density weighting, smoothFarKm, and below-horizon dusk/night rolloff
  assert.ok(DOMES_ANYWHERE_WGSL(1).includes("let sceneLim = standsAt(px);"), "anywhere march must capture foreground sceneLim before FAR override");
  assert.ok(DOMES_ANYWHERE_WGSL(1).includes("min(sceneLim * 0.001, far.x)"), "anywhere march must store foreground distance in farTex.w");
  assert.ok(SHAFTS_WGSL.includes("let f = select(fv.x, fv.w, ask.params.z > 0.5);"), "shafts must read foreground distance fv.w in anywhere mode");
  assert.ok(SHAFTS_WGSL.includes("floor(uv * vec2<f32>(farDims) - 0.5)"), "shafts must sample centered 2x2 half-res farTex footprint");
  assert.ok(SHAFTS_WGSL.includes("fn rainDensityAt("), "shafts must weight rainLit by actual rain density");
  assert.ok(DOMES_RESOLVE_WGSL.includes("smoothFarKm(") && DOMES_GATHER_WGSL(1).includes("smoothFarKm("), "resolve/gather must use smoothFarKm for shafts dKm");
  assert.ok(DOMES_GATHER_WGSL(1).includes(`max(${NUM.duskW}, ${NUM.moonShare}) * (1.0 - view.gone.w)`), "anywhere gather airLight must roll off below horizon at dusk/night");
});
