// Crepuscular light shafts: quarter-resolution ratio rho(D) of shaded to unshaded atmospheric in-scattering.
// No random jitter -> calm without temporal history; past any shadow map edge blends to overall mean shade, never full sun.
// Under low sun (< 6.6 deg) switches smoothly to the ground-reaching low-sun volume (binding 8).

import { BASE, DEEP, EXTRA_LONG, KIND_WGSL } from "../forms/kind.ts";
import { GPU_BUF, GPU_STAGE, GPU_TEX } from "../gpu.ts";
import { STORM_SHAFTS } from "../weather/flashes.ts";
import { NUM, SUN_WIDE } from "./numbers.ts";

const SHAFT_RAIN_VECS = STORM_SHAFTS.map(([x, z, r, w]) => `vec4<f32>(${x.toFixed(1)}, ${z.toFixed(1)}, ${r.toFixed(1)}, ${w.toFixed(2)})`).join(", ");

export const SHAFTS_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${EXTRA_LONG}>, };
struct ShaftsAsk {
  slide: vec4<f32>,
  phase: vec4<f32>,
  how: vec4<f32>,
  params: vec4<f32>,   // x: steps (16..32), y: multiIsNight (0|1), z: isAnywhere (0|1), w: 0
  lens: vec4<f32>,     // anywhere: (1/sx, 1/sy, ox, oy)
};

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var<uniform> ask: ShaftsAsk;
@group(0) @binding(3) var linClampSampler: sampler;
@group(0) @binding(4) var linWrapSampler: sampler;
@group(0) @binding(5) var shadeMipsTex: texture_2d<f32>;
@group(0) @binding(6) var transLutTex: texture_2d<f32>;
@group(0) @binding(7) var multiScatTex: texture_2d<f32>;
@group(0) @binding(8) var lowWayTex: texture_3d<f32>;
@group(0) @binding(9) var farTex: texture_2d<f32>;

const PI: f32 = 3.14159265359;
const R_EARTH: f32 = 6371000.0;
const RG_KM: f32 = 6371.0;
const RT_KM: f32 = 6471.0;
const SUN_WIDE: f32 = ${SUN_WIDE};
const RAYLEIGH_BASE: vec3<f32> = vec3<f32>(5.802e-3, 13.558e-3, 33.1e-3);
const MIE_SCAT_BASE: f32 = 3.996e-3;
const MIE_ABS_BASE: f32 = 4.40e-3;
const OZONE_BASE: vec3<f32> = vec3<f32>(0.650e-3, 1.881e-3, 0.085e-3);

struct MediumSample { scatR: vec3<f32>, scatM: vec3<f32>, ext: vec3<f32>, };

fn sampleMedium(altKm: f32) -> MediumSample {
  let h = max(0.0, altKm);
  let dR = exp(-h / 8.0) * extra.e[7].x;
  let dM = exp(-h / 1.2) * extra.e[7].y;
  let dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * extra.e[6].w;
  var m: MediumSample;
  m.scatR = RAYLEIGH_BASE * dR;
  m.scatM = vec3<f32>(MIE_SCAT_BASE * dM);
  let absM = vec3<f32>(MIE_ABS_BASE * dM);
  let absO = OZONE_BASE * dO;
  m.ext = m.scatR + m.scatM + absM + absO;
  let hz = ${NUM.haze};
  if (hz > 0.0) {
    let thick = hz * exp(-h / 1.2);
    m.scatM += vec3<f32>(thick * 0.9);
    m.ext += vec3<f32>(thick);
  }
  return m;
}

fn rayleighPhase(cosTheta: f32) -> f32 { return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta); }
fn miePhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let num = (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  let denom = max(1e-5, (2.0 + g2) * pow(max(1e-5, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  return (3.0 / (8.0 * PI)) * (num / denom);
}

fn transmittanceUV(rKm: f32, mu: f32) -> vec2<f32> {
  let r = clamp(rKm, RG_KM, RT_KM);
  let m = clamp(mu, -1.0, 1.0);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = sqrt(max(0.0, r * r - RG_KM * RG_KM));
  let disc = r * r * (m * m - 1.0) + RT_KM * RT_KM;
  let d = max(0.0, -r * m + sqrt(max(0.0, disc)));
  return vec2<f32>(clamp((d - (RT_KM - r)) / max(rho + H - (RT_KM - r), 1e-5), 0.0, 1.0), clamp(rho / max(H, 1e-5), 0.0, 1.0));
}

fn earthSeen(rKm: f32, mu: f32) -> f32 {
  let s = RG_KM / max(rKm, RG_KM);
  let edge = -sqrt(max(1.0 - s * s, 0.0));
  return smoothstep(-s * SUN_WIDE, s * SUN_WIDE, mu - edge);
}

fn away(q: vec2<f32>) -> f32 {
  let a = max(abs(q - ask.how.zw), abs(q) - 144.0);
  return max(a.x, a.y);
}

fn lowSunLit(xz: vec2<f32>, tall: f32, meanLit: f32) -> f32 {
  let heading = ${NUM.lowHeading};
  let at = xz + ${NUM.lowOffset};
  let reach = ${NUM.lowReach};
  let a = dot(at, vec2<f32>(-heading.y, heading.x));
  let s = dot(at, heading);
  let alt = tall + dot(xz, xz) / (2.0 * R_EARTH);
  let h0 = alt - s * ${NUM.lowSunTan} - (s * s) / (2.0 * R_EARTH);
  let u = a / reach * 0.5 + 0.5;
  let v = (h0 - ${NUM.lowRowMin}) / max(${NUM.lowRowSpan}, 1.0);
  let w = s / reach * 0.5 + 0.5;
  let edge = max(max(abs(u * 2.0 - 1.0), abs(v * 2.0 - 1.0)), abs(w * 2.0 - 1.0));
  if (edge >= 1.0) { return meanLit; }
  let way = textureSampleLevel(lowWayTex, linClampSampler, vec3<f32>(u, v, w), 0.0).r * uni.u[11].z;
  let volLit = exp(-way * 0.085 * 0.42 * 0.6);
  return mix(volLit, meanLit, smoothstep(0.88, 0.99, edge));
}

fn lit(p: vec3<f32>, high: f32, level: f32, meanShade: f32, meanLit: f32, lowFade: f32) -> f32 {
  let hasLow = ${NUM.lowWayOn} > 0.5;
  if (lowFade >= 0.999) {
    if (hasLow) { return lowSunLit(p.xz, p.y, meanLit); }
    return mix(meanLit, 1.0, smoothstep(${BASE}, ${BASE} + ${DEEP}, high));
  }
  let q = p.xz + extra.e[14].zw + ask.slide.xy + ask.slide.zw * (2400.0 - high);
  let lvl = clamp(level, 0.0, 5.0);
  let f = textureSampleLevel(shadeMipsTex, linWrapSampler, (q + ask.phase.zw) / 49152.0, lvl);
  var shade = mix(f.b, f.a, ask.how.x);
  let distQ = away(q);
  let nearly = 1.0 - smoothstep(3110.0, 3850.0, distQ);
  if (nearly > 0.0 && lvl < 2.0) {
    let n = textureSampleLevel(shadeMipsTex, linWrapSampler, (q + ask.phase.xy) / 8192.0, clamp(level + 2.585, 0.0, 5.0));
    shade = mix(shade, mix(n.r, n.g, ask.how.x), nearly * (1.0 - lvl * 0.5));
  }
  // Past the shadow map edge: overall mean shade, never full sun.
  shade = mix(shade, meanShade, smoothstep(20600.0, 23600.0, distQ));
  var v = 1.0 - shade * ask.how.y;
  let inLayer = smoothstep(${BASE} - 200.0, ${BASE} + 200.0, high);
  if (hasLow) {
    let lowUse = max(lowFade, extra.e[19].w * inLayer);
    if (lowUse > 0.0) {
      let lv = lowSunLit(p.xz, p.y, meanLit);
      v = mix(v, lv, lowUse);
    }
    return mix(v, 1.0, smoothstep(${BASE}, ${BASE} + ${DEEP}, high) * (1.0 - lowFade));
  }
  // Without low-sun volume: fade gracefully to mean shade from 8 deg down to 6.6 deg.
  v = mix(v, meanLit, lowFade);
  return mix(v, 1.0, smoothstep(${BASE}, ${BASE} + ${DEEP}, high));
}

fn rainDensityAt(xz: vec2<f32>, high: f32, baseH: f32, stormCount: i32, falls: f32) -> f32 {
  var dens = 0.0;
  if (falls > 0.0 && high < baseH) {
    dens += falls * 0.35 * (1.0 - smoothstep(baseH - 250.0, baseH, high));
  }
  if (stormCount > 0 && high < baseH + 260.0) {
    let ahead = extra.e[27].xy;
    let fallen = clamp(baseH - high, 0.0, 2000.0);
    let slant = ahead * (0.38 * fallen + 0.00022 * fallen * fallen);
    let shafts = array<vec4<f32>, 3>(${SHAFT_RAIN_VECS});
    let topFade = smoothstep(-220.0, 180.0, baseH - high);
    for (var i = 0; i < stormCount; i++) {
      let s = extra.e[28 + i];
      let spread = smoothstep(0.4, 1.0, s.w);
      if (spread <= 0.0) { continue; }
      let face = extra.e[40 + i];
      let g = smoothstep(0.0, 0.65, s.w);
      let young = max(smoothstep(0.0, 0.25, s.w), 0.02);
      let wideScale = s.z * mix(0.52, 1.0, g) * young;
      let mirror = select(1.0, -1.0, face.y < 0.0);
      let spreadFac = smoothstep(0.0, 0.6, spread);
      for (var j = 0; j < 3; j++) {
        let shaft = shafts[j];
        let foot = s.xy - extra.e[14].zw + (ahead * shaft.x + vec2<f32>(-ahead.y, ahead.x) * shaft.y * mirror) * wideScale - slant;
        let wide = max(shaft.z * wideScale * (1.0 + 0.0002 * fallen), 1.0);
        let d = xz - foot;
        let r2 = dot(d, d) / (wide * wide);
        if (r2 < 6.5) {
          let virga = 1.0 - (0.08 + 0.22 * f32(j)) * smoothstep(350.0, 1400.0, fallen);
          dens += shaft.w * spreadFac * topFade * virga * exp(-r2);
        }
      }
    }
  }
  return dens;
}

fn toShell(eyeHigh: f32, rd: vec3<f32>, targetHigh: f32) -> f32 {
  let ro = vec3<f32>(0.0, R_EARTH + eyeHigh, 0.0);
  let R = R_EARTH + targetHigh;
  let b = dot(ro, rd);
  let c = dot(ro, ro) - R * R;
  let disc = b * b - c;
  if (disc < 0.0) { return -1.0; }
  let sq = sqrt(max(disc, 0.0));
  let t0 = -b - sq;
  let t1 = -b + sq;
  if (t0 > 0.0) { return t0; }
  if (t1 > 0.0) { return t1; }
  return -1.0;
}

struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };
@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

struct ShaftOut {
  @location(0) a: vec4<f32>,  // rhoA.rgb, dA (km)
  @location(1) b: vec4<f32>,  // rhoB.rgb, rainLit
};

@fragment
fn fsMain(in: VSOut) -> ShaftOut {
  let uv = clamp(in.uv, vec2<f32>(0.0), vec2<f32>(1.0));
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  var rd: vec3<f32>;
  if (ask.params.z > 0.5) {
    rd = normalize(uni.u[1].xyz + uni.u[2].xyz * ((ndc.x + ask.lens.z) * ask.lens.x) + uni.u[3].xyz * ((ndc.y + ask.lens.w) * ask.lens.y));
  } else {
    rd = normalize(uni.u[1].xyz + uni.u[2].xyz * (ndc.x * uni.u[2].w * uni.u[1].w) + uni.u[3].xyz * (ndc.y * uni.u[1].w));
  }
  let farDims = vec2<i32>(textureDimensions(farTex));
  // Centered 2x2 half-res footprint matching quarter-res texel center uv = (qpx + 0.5) / qDims.
  let fc = vec2<i32>(floor(uv * vec2<f32>(farDims) - 0.5));
  // Nearest distance across the 2x2 half-res footprint (avoids leaking sky distance onto a foreground cloud/hill).
  // In anywhere mode farTex.w stores min(sceneLim, far.x) so foreground geometry stops rhoA at its true distance.
  var dAKm = 1000.0;
  for (var oy = 0; oy <= 1; oy++) {
    for (var ox = 0; ox <= 1; ox++) {
      let q = clamp(fc + vec2<i32>(ox, oy), vec2<i32>(0), farDims - 1);
      let fv = textureLoad(farTex, q, 0);
      let f = select(fv.x, fv.w, ask.params.z > 0.5);
      if (f > 0.0) { dAKm = min(dAKm, f); }
    }
  }
  if (dAKm >= 999.0) { dAKm = 200.0; }
  let dA = dAKm * 1000.0;

  let gloom = ${KIND_WGSL.gloom};
  if (gloom >= 0.999) {
    return ShaftOut(vec4<f32>(1.0, 1.0, 1.0, dAKm), vec4<f32>(1.0, 1.0, 1.0, 0.0));
  }

  let eyeHigh = extra.e[13].w;
  let sun = uni.u[7].xyz;
  let cosTheta = dot(rd, sun);
  let phR = rayleighPhase(cosTheta);
  let phM = min(miePhase(cosTheta, 0.78), 3.4);
  let msFactor = extra.e[7].w;
  let isNightLut = ask.params.y > 0.5;
  let duskMs = select(0.0, 1.0 - smoothstep(-0.0175, 0.1392, ${NUM.trueSun}.y), isNightLut);
  let msScale = mix(0.64, 1.0 / max(msFactor, 0.1), duskMs);

  let meanF = textureSampleLevel(shadeMipsTex, linWrapSampler, vec2<f32>(0.5), 8.0);
  let meanShade = mix(meanF.b, meanF.a, ask.how.x);
  let meanLit = 1.0 - meanShade * ask.how.y;
  let lowFade = 1.0 - smoothstep(0.115, 0.1392, sun.y);
  let singleLook = lowFade >= 0.999 && ${NUM.lowWayOn} > 0.5;

  let tGround = select(1.0e9, toShell(eyeHigh, rd, 0.0), rd.y < 0.0 && eyeHigh > 0.0);
  let tOutRaw = toShell(eyeHigh, rd, 100000.0);
  let out = min(select(120000.0, tOutRaw, tOutRaw > 0.0), select(1.0e9, tGround, tGround > 0.0));
  let layerTop = ${BASE} + ${DEEP};
  let tTopRaw = toShell(eyeHigh, rd, layerTop);
  let top = clamp(select(out, tTopRaw, tTopRaw > 0.0 && eyeHigh < layerTop), 100.0, min(out, 120000.0));

  let steps = clamp(i32(ask.params.x), 12, 32);
  let k = length(rd.xz - ask.slide.zw * rd.y);
  var T = vec3<f32>(1.0);
  var n = vec3<f32>(0.0);
  var m = vec3<f32>(0.0);
  var nA = vec3<f32>(0.0);
  var mA = vec3<f32>(0.0);
  var a = 0.0;
  var rainV = 0.0;
  var rainW = 0.0;
  let stormCount = i32(extra.e[26].z);
  let falls = extra.e[35].y;
  let hasRain = stormCount > 0 || falls > 0.0;
  let rainTop = ${BASE} + select(0.0, 260.0, stormCount > 0);

  let totalSteps = steps + 4;
  for (var i = 0; i < totalSteps; i++) {
    var b: f32;
    if (i < steps) {
      b = top * pow(f32(i + 1) / f32(steps), 1.6);
    } else {
      let f = f32(i - steps + 1) / 4.0;
      b = top + (out - top) * (f * f);
    }
    let dt = max(b - a, 1.0);
    let t = a + dt * 0.5;
    let high = max(eyeHigh + rd.y * t + (1.0 - rd.y * rd.y) * t * t / (2.0 * R_EARTH), 0.0);
    let altKm = high * 0.001;
    let med = sampleMedium(altKm);
    let rKm = RG_KM + altKm;
    let pMid = vec3<f32>(rd.x * t, eyeHigh + rd.y * t, rd.z * t);
    let mu = select(sun.y, (sun.y * (R_EARTH + pMid.y) + dot(sun.xz, pMid.xz)) / (rKm * 1000.0), isNightLut);
    let sEdge = -sqrt(max(1.0 - (RG_KM / max(rKm, RG_KM)) * (RG_KM / max(rKm, RG_KM)), 0.0));
    let tSun = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(rKm, max(mu, sEdge)), 0.0).rgb * select(1.0, earthSeen(rKm, mu), isNightLut);
    let msU = select(mu * 0.5 + 0.5, 0.5 + 0.5 * sign(mu) * sqrt(abs(mu)), isNightLut);
    let psi = textureSampleLevel(multiScatTex, linClampSampler, vec2<f32>(msU, clamp(altKm / (RT_KM - RG_KM), 0.0, 1.0)), 0.0).rgb * (msFactor * select(1.0, 1.0 / 4096.0, isNightLut));

    var v = 1.0;
    if (i < steps) {
      if (singleLook) {
        v = lowSunLit(pMid.xz, pMid.y, meanLit);
      } else {
        let level = log2(clamp(dt * k * 0.5 / 192.0, 1.0 / 6.0, 32.0));
        let t1 = a + dt * 0.25;
        let t2 = a + dt * 0.75;
        let h1 = max(eyeHigh + rd.y * t1 + (1.0 - rd.y * rd.y) * t1 * t1 / (2.0 * R_EARTH), 0.0);
        let h2 = max(eyeHigh + rd.y * t2 + (1.0 - rd.y * rd.y) * t2 * t2 / (2.0 * R_EARTH), 0.0);
        let p1 = vec3<f32>(rd.x * t1, eyeHigh + rd.y * t1, rd.z * t1);
        let p2 = vec3<f32>(rd.x * t2, eyeHigh + rd.y * t2, rd.z * t2);
        v = 0.5 * (lit(p1, h1, level, meanShade, meanLit, lowFade) + lit(p2, h2, level, meanShade, meanLit, lowFade));
      }
      if (hasRain && high < rainTop) {
        let rDens = rainDensityAt(pMid.xz, high, ${BASE}, stormCount, falls);
        if (rDens > 0.001) {
          let rw = T.g * rDens * dt * 0.001;
          rainV += rw * v;
          rainW += rw;
        }
      }
    }

    let one = (med.scatR * phR + med.scatM * phM) * tSun;
    let many = (med.scatR + med.scatM) * psi * msScale;
    let st = exp(-med.ext * (dt * 0.001));
    let w = T * (vec3<f32>(1.0) - st) / max(med.ext, vec3<f32>(1e-6));
    let part = clamp((dA - a) / dt, 0.0, 1.0);
    n += w * (one * v + many);
    m += w * (one + many);
    nA += w * part * (one * v + many);
    mA += w * part * (one + many);
    T *= st;
    a = b;
  }
  let rhoA = select(vec3<f32>(1.0), clamp(nA / max(mA, vec3<f32>(1e-9)), vec3<f32>(0.0), vec3<f32>(1.0)), mA.g > 1e-9);
  let rhoB = select(vec3<f32>(1.0), clamp(n / max(m, vec3<f32>(1e-9)), vec3<f32>(0.0), vec3<f32>(1.0)), m.g > 1e-9);
  let rainLit = select(0.0, clamp(rainV / max(rainW, 1e-6), 0.0, 1.0), rainW > 1e-6);
  return ShaftOut(vec4<f32>(rhoA, dAKm), vec4<f32>(rhoB, rainLit));
}
`;

export interface ShaftsParams {
  slide: readonly [number, number, number, number];
  phase: readonly [number, number, number, number];
  how: readonly [number, number, number, number];
  steps?: number;
  multiIsNight?: boolean;
  isAnywhere?: boolean;
  lens?: readonly [number, number, number, number];
}

export function createShaftsLayout(device: GPUDevice): GPUBindGroupLayout {
  const F = GPU_STAGE.FRAGMENT;
  return device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: "uniform" } },
      { binding: 1, visibility: F, buffer: { type: "uniform" } },
      { binding: 2, visibility: F, buffer: { type: "uniform" } },
      { binding: 3, visibility: F, sampler: { type: "filtering" } },
      { binding: 4, visibility: F, sampler: { type: "filtering" } },
      { binding: 5, visibility: F, texture: { sampleType: "float" } },
      { binding: 6, visibility: F, texture: { sampleType: "float" } },
      { binding: 7, visibility: F, texture: { sampleType: "float" } },
      { binding: 8, visibility: F, texture: { sampleType: "float", viewDimension: "3d" } },
      { binding: 9, visibility: F, texture: { sampleType: "float" } },
    ],
  });
}

export async function compileShaftsPipeline(device: GPUDevice, bgl: GPUBindGroupLayout): Promise<GPURenderPipeline> {
  const module = device.createShaderModule({ label: "clouds, shafts", code: SHAFTS_WGSL });
  const desc: GPURenderPipelineDescriptor = {
    label: "clouds, shafts",
    layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    vertex: { module, entryPoint: "vsMain" },
    fragment: { module, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] },
    primitive: { topology: "triangle-list" },
  };
  return typeof device.createRenderPipelineAsync === "function"
    ? await device.createRenderPipelineAsync(desc)
    : device.createRenderPipeline(desc);
}

export class ShaftsPass {
  aTex: GPUTexture | null = null;
  bTex: GPUTexture | null = null;
  aView: GPUTextureView;
  bView: GPUTextureView;
  width = 1;
  height = 1;
  private readonly device: GPUDevice;
  private readonly textures: GPUTexture[];
  private readonly buffers: GPUBuffer[];
  private readonly bgl: GPUBindGroupLayout;
  private readonly askBuf: GPUBuffer;
  private readonly askF32 = new Float32Array(20);
  private readonly fallback: GPUTexture;
  private pipe: GPURenderPipeline | null = null;
  private pending: Promise<GPURenderPipeline | null> | null = null;

  constructor(device: GPUDevice, textures: GPUTexture[], buffers: GPUBuffer[], shared?: { bgl: GPUBindGroupLayout; pipe: GPURenderPipeline | null }) {
    this.device = device;
    this.textures = textures;
    this.buffers = buffers;
    this.fallback = device.createTexture({ label: "clouds, shafts default", size: [1, 1], format: "rgba16float", usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST });
    // Default (1, 1, 1, 200) in fp16 -> rho = 1 everywhere when shafts are off or not yet drawn
    device.queue.writeTexture({ texture: this.fallback }, new Uint16Array([0x3c00, 0x3c00, 0x3c00, 0x5a40]), { bytesPerRow: 8 }, [1, 1]);
    textures.push(this.fallback);
    this.aView = this.bView = this.fallback.createView();
    this.askBuf = device.createBuffer({ label: "clouds, shafts ask", size: 80, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
    buffers.push(this.askBuf);
    this.bgl = shared?.bgl ?? createShaftsLayout(device);
    this.pipe = shared?.pipe ?? null;
  }

  private descriptor(): GPURenderPipelineDescriptor {
    const module = this.device.createShaderModule({ label: "clouds, shafts", code: SHAFTS_WGSL });
    return {
      label: "clouds, shafts",
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bgl] }),
      vertex: { module, entryPoint: "vsMain" },
      fragment: { module, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] },
      primitive: { topology: "triangle-list" },
    };
  }

  async prepare(): Promise<void> {
    if (this.pipe) return;
    if (!this.pending) {
      this.pending = typeof this.device.createRenderPipelineAsync === "function"
        ? this.device.createRenderPipelineAsync(this.descriptor()).then((p) => (this.pipe = p), () => null)
        : Promise.resolve((this.pipe = this.device.createRenderPipeline(this.descriptor())));
    }
    await this.pending;
  }

  /** Ensures quarter-res (or quality-scaled) output targets exist. Returns true if textures were reallocated. */
  fit(fullW: number, fullH: number, div = 4): boolean {
    const w = Math.max(80, Math.ceil(fullW / div));
    const h = Math.max(50, Math.ceil(fullH / div));
    if (this.aTex && this.width === w && this.height === h) return false;
    const drop = (t: GPUTexture | null) => {
      if (!t) return;
      const i = this.textures.indexOf(t);
      if (i >= 0) this.textures.splice(i, 1);
      t.destroy();
    };
    drop(this.aTex);
    drop(this.bTex);
    this.width = w;
    this.height = h;
    this.aTex = this.device.createTexture({ label: "clouds, shafts A", size: [w, h], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING });
    this.bTex = this.device.createTexture({ label: "clouds, shafts B", size: [w, h], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING });
    this.textures.push(this.aTex, this.bTex);
    this.aView = this.aTex.createView();
    this.bView = this.bTex.createView();
    return true;
  }

  run(
    enc: GPUCommandEncoder,
    res: {
      uni: GPUBuffer;
      extra: GPUBuffer;
      linClamp: GPUSampler;
      linWrap: GPUSampler;
      shadeMips: GPUTextureView;
      trans: GPUTextureView;
      multi: GPUTextureView;
      lowWay: GPUTextureView;
      far: GPUTextureView;
    },
    params: ShaftsParams,
    timed?: (pass: string) => object | undefined,
  ): boolean {
    if (!this.aTex || !this.bTex) return false;
    if (!this.pipe) {
      // Clear targets to (1, 1, 1, 200) while async pipeline compiles so nothing reads zeroed (black) shafts.
      const clearPass = enc.beginRenderPass({
        colorAttachments: [
          { view: this.aView, loadOp: "clear", storeOp: "store", clearValue: { r: 1, g: 1, b: 1, a: 200 } },
          { view: this.bView, loadOp: "clear", storeOp: "store", clearValue: { r: 1, g: 1, b: 1, a: 1 } },
        ],
      });
      clearPass.end();
      if (typeof this.device.createRenderPipelineAsync === "function") {
        void this.prepare();
        return false;
      }
      this.pipe = this.device.createRenderPipeline(this.descriptor());
    }
    this.askF32.set(params.slide, 0);
    this.askF32.set(params.phase, 4);
    this.askF32.set(params.how, 8);
    this.askF32.set([params.steps ?? 24, params.multiIsNight ? 1 : 0, params.isAnywhere ? 1 : 0, 0], 12);
    this.askF32.set(params.lens ?? [1, 1, 0, 0], 16);
    this.device.queue.writeBuffer(this.askBuf, 0, this.askF32.buffer);
    const bg = this.device.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: res.uni } },
        { binding: 1, resource: { buffer: res.extra } },
        { binding: 2, resource: { buffer: this.askBuf } },
        { binding: 3, resource: res.linClamp },
        { binding: 4, resource: res.linWrap },
        { binding: 5, resource: res.shadeMips },
        { binding: 6, resource: res.trans },
        { binding: 7, resource: res.multi },
        { binding: 8, resource: res.lowWay },
        { binding: 9, resource: res.far },
      ],
    });
    const pass = enc.beginRenderPass({
      ...(timed?.("shafts") as object | undefined),
      colorAttachments: [this.aView, this.bView].map((view) => ({ view, loadOp: "clear", storeOp: "store", clearValue: { r: 1, g: 1, b: 1, a: 1 } })),
    });
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
    return true;
  }

  dispose() {
    const dropTex = (t: GPUTexture | null) => {
      if (!t) return;
      const i = this.textures.indexOf(t);
      if (i >= 0) this.textures.splice(i, 1);
      t.destroy();
    };
    dropTex(this.aTex);
    dropTex(this.bTex);
    dropTex(this.fallback);
    this.aTex = this.bTex = null;
    const bi = this.buffers.indexOf(this.askBuf);
    if (bi >= 0) this.buffers.splice(bi, 1);
    this.askBuf.destroy();
  }
}

/**
 * Pure CPU reference mirror of the shafts walk for unit tests (verifies no-cloud rho=1, closed-cover rho=mean,
 * and 24x2 step error against 4000-step ground truth).
 */
export function computeShaftsCpu(opts: {
  rd: readonly [number, number, number];
  sun: readonly [number, number, number];
  eyeHigh?: number;
  base?: number;
  deep?: number;
  hazeKm?: number;
  steps?: number;
  looksPerStep?: 1 | 2;
  dA?: number;
  psiConst?: number;
  visibilityAt: (tMetres: number, highMetres: number, stepMetres: number) => number;
}): { rhoA: number; rhoB: number } {
  const { rd, sun, eyeHigh = 14, base = 1800, deep = 2700, hazeKm = 0, steps = 24, looksPerStep = 2, dA = 1e9, psiConst = 0.04, visibilityAt } = opts;
  const R = 6371000;
  const cosT = rd[0] * sun[0] + rd[1] * sun[1] + rd[2] * sun[2];
  const phR = (3 / (16 * Math.PI)) * (1 + cosT * cosT);
  const g = 0.78, g2 = g * g;
  const phM = Math.min((3 / (8 * Math.PI)) * (((1 - g2) * (1 + cosT * cosT)) / ((2 + g2) * Math.max(1e-5, 1 + g2 - 2 * g * cosT) ** 1.5)), 3.4);
  const toShell = (H: number) => {
    const b = (R + eyeHigh) * rd[1];
    const c = (R + eyeHigh) ** 2 - (R + H) ** 2;
    const disc = b * b - c;
    if (disc < 0) return -1;
    const sq = Math.sqrt(disc);
    const t0 = -b - sq, t1 = -b + sq;
    return t0 > 0 ? t0 : t1 > 0 ? t1 : -1;
  };
  const tOut = toShell(100000);
  const out = tOut > 0 ? tOut : 120000;
  const tTop = toShell(base + deep);
  const top = Math.min(Math.max(tTop > 0 && eyeHigh < base + deep ? tTop : out, 100), Math.min(out, 120000));
  let T = 1, n = 0, m = 0, nA = 0, mA = 0, a = 0;
  const total = steps + 4;
  for (let i = 0; i < total; i++) {
    const b = i < steps ? top * ((i + 1) / steps) ** 1.6 : top + (out - top) * ((i - steps + 1) / 4) ** 2;
    const dt = Math.max(b - a, 1);
    const t = a + dt * 0.5;
    const high = Math.max(eyeHigh + rd[1] * t + (1 - rd[1] * rd[1]) * t * t / (2 * R), 0);
    const altKm = high * 0.001;
    const scatR = 13.558e-3 * 1.46 * Math.exp(-altKm / 8);
    const scatM = (3.996e-3 * 0.34 + hazeKm * 0.9) * Math.exp(-altKm / 1.2);
    const absM = (4.40e-3 * 0.34 + hazeKm * 0.1) * Math.exp(-altKm / 1.2);
    const absO = 1.881e-3 * 1.55 * Math.max(0, 1 - Math.abs(altKm - 25) / 15);
    const ext = scatR + scatM + absM + absO;
    // Simple Chapman-like solar transmittance along sun.y for green
    const tSun = Math.exp(-ext * 8 / Math.max(sun[1], 0.05));
    let v = 1;
    if (i < steps) {
      if (looksPerStep === 2) {
        const t1 = a + dt * 0.25, t2 = a + dt * 0.75;
        const h1 = Math.max(eyeHigh + rd[1] * t1 + (1 - rd[1] * rd[1]) * t1 * t1 / (2 * R), 0);
        const h2 = Math.max(eyeHigh + rd[1] * t2 + (1 - rd[1] * rd[1]) * t2 * t2 / (2 * R), 0);
        v = 0.5 * (visibilityAt(t1, h1, dt) + visibilityAt(t2, h2, dt));
      } else {
        v = visibilityAt(t, high, dt);
      }
    }
    const one = (scatR * phR + scatM * phM) * tSun;
    const many = (scatR + scatM) * psiConst * 0.544;
    const st = Math.exp(-ext * dt * 0.001);
    const w = (T * (1 - st)) / Math.max(ext, 1e-6);
    const part = Math.min(Math.max((dA - a) / dt, 0), 1);
    n += w * (one * v + many);
    m += w * (one + many);
    nA += w * part * (one * v + many);
    mA += w * part * (one + many);
    T *= st;
    a = b;
  }
  return { rhoA: mA > 1e-9 ? nA / mA : 1, rhoB: m > 1e-9 ? n / m : 1 };
}
