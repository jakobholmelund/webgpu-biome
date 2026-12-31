// Sliced 360-degree equirectangular sky environment map (1024x512, 7 mip levels down to 16x8 cosine irradiance).
// Renders 4 upper + 4 lower rows per frame (~0.05 ms), builds 1 mip level/frame after completion, and cross-fades cleanly
// over 64 frames. Scales stored radiance by eyeNow / mapEye so dusk and night reflections never flash or underflow fp16.

import * as THREE from "three/webgpu";
import {
  acos, add, atan, clamp, div, float, fract, log2, max, mix, mul, normalWorld, smoothstep, texture, uniform, vec2,
} from "three/tsl";
import { DOMES_FORM } from "../forms/domes.ts";
import { BASE, DEEP, ICE, KIND_WGSL } from "../forms/kind.ts";
import { GPU_BUF, GPU_STAGE, GPU_TEX } from "../gpu.ts";
import { clampRange } from "../num.ts";
import { SKY_HDR_GAIN } from "./measure.ts";
import { rayHeadWgsl } from "./march.ts";
import { NUM } from "./numbers.ts";

export const ROUND_W = 1024;
export const ROUND_H = 512;
export const ROUND_LEVELS = 7; // 1024x512 .. 16x8
export const ROUND_SLICES = 64; // 4 upper + 4 lower rows per slice
const ROWS_PER_SLICE = (ROUND_H / 2) / ROUND_SLICES; // 4

/** Base angular sigma for mip level i (radians): s_i = 0.9 * (2*PI / 1024) * 2^i. */
export function roundMipSigma(level: number): number {
  return 0.9 * 0.006135923 * (1 << level);
}

/** Roughness [0..1] to equirectangular mip level [0..6] (GGX cone width matching level 6 = cosine irradiance at r = 1). */
export function roughnessToRoundLevel(roughness: number): number {
  const r = clampRange(roughness, 0, 1);
  const s = Math.max(Math.SQRT2 * r * r, 1e-4);
  const base = clampRange(Math.log2(s / (0.9 * 0.006135923)), 0, 5);
  const t = clampRange((r - 0.45) / 0.5, 0, 1);
  const hi = t * t * (3 - 2 * t);
  return base + (6 - base) * hi;
}

/** Direction to equirectangular UV: u = atan2(x, z)/(2*PI) + 0.5, v = acos(y)/PI. */
export function dirToRoundUv(d: readonly [number, number, number]): [number, number] {
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  const x = d[0] / len, y = clampRange(d[1] / len, -1, 1), z = d[2] / len;
  let u = Math.atan2(x, z) / (2 * Math.PI) + 0.5;
  u -= Math.floor(u);
  const v = Math.acos(y) / Math.PI;
  return [u, v];
}

/** Equirectangular UV back to unit direction. */
export function roundUvToDir(u: number, v: number): [number, number, number] {
  const phi = (u - 0.5) * 2 * Math.PI;
  const theta = v * Math.PI;
  const st = Math.sin(theta);
  return [st * Math.sin(phi), Math.cos(theta), st * Math.cos(phi)];
}

function replaceExact(src: string, target: string, replacement: string): string {
  if (!src.includes(target)) throw new Error(`webgpu-clouds: round shader anchor missing: ${target}`);
  return src.replace(target, replacement);
}

// Keep primary & mid detail octaves (< 26 km, < 14 km) for crisp cloud reflections while skipping sub-pixel < 7 km 3D fetches.
const ROUND_WALK_WGSL = /* @__PURE__ */ replaceExact(
  DOMES_FORM.walk,
  "dist / max(transmittance, 0.05)",
  "max(dist / max(transmittance, 0.05), 7000.0)",
);

/**
 * Compute shader for slicing the equirectangular environment map directly into storage mip 0 (or mip 1 on fast-clock).
 * Uses the exact same bindings as DOMES_RAYMARCH_WGSL (0..11, 15..17) plus binding 12 (RoundAsk uniform), 13 (dstTex),
 * and bindings 18..19 (shadeMipsTex, multiScatTex) for 12-step 1-look shafts when shafts are enabled (12 sampled textures <= 16).
 * Interleaves 4 upper + 4 lower rows across zenith-to-horizon each frame (balanced GPU load, zero horizon-band spikes, zero shimmer),
 * keeping soft sun glow (`sunGlow`) while omitting `sunFace` so DirectionalLight carries the sharp specular spike without doubling.
 */
export const DOMES_ROUND_WGSL = /* wgsl */ `${rayHeadWgsl(DOMES_FORM)}
struct RoundAsk {
  params: vec4<f32>,     // x: eyeScale (buildEye/eyeNow), y: width, z: height, w: yStart (<0 => full map)
  slide: vec4<f32>,      // landShade slide
  phase: vec4<f32>,      // landShade phase
  how: vec4<f32>,        // landShade how
  shaftsInfo: vec4<f32>, // x: multiIsNight (0|1), y..w: 0
};
@group(0) @binding(12) var<uniform> roundAsk: RoundAsk;
@group(0) @binding(13) var dstTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(18) var shadeMipsTex: texture_2d<f32>;
@group(0) @binding(19) var multiScatTex: texture_2d<f32>;

struct RsMedium { scatR: vec3<f32>, scatM: vec3<f32>, ext: vec3<f32>, };
fn rsSampleMedium(altKm: f32) -> RsMedium {
  let h = max(0.0, altKm);
  let dR = exp(-h / 8.0) * extra.e[7].x;
  let dM = exp(-h / 1.2) * extra.e[7].y;
  let dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * extra.e[6].w;
  var m: RsMedium;
  m.scatR = vec3<f32>(5.802e-3, 13.558e-3, 33.1e-3) * dR;
  m.scatM = vec3<f32>(3.996e-3 * dM);
  let absM = vec3<f32>(4.40e-3 * dM);
  let absO = vec3<f32>(0.650e-3, 1.881e-3, 0.085e-3) * dO;
  m.ext = m.scatR + m.scatM + absM + absO;
  let hz = ${NUM.haze};
  if (hz > 0.0) {
    let thick = hz * exp(-h / 1.2);
    m.scatM += vec3<f32>(thick * 0.9);
    m.ext += vec3<f32>(thick);
  }
  return m;
}
fn rsRayleigh(c: f32) -> f32 { return (3.0 / (16.0 * PI)) * (1.0 + c * c); }
fn rsMie(c: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (3.0 / (8.0 * PI)) * (((1.0 - g2) * (1.0 + c * c)) / max(1e-5, (2.0 + g2) * pow(max(1e-5, 1.0 + g2 - 2.0 * g * c), 1.5)));
}
fn rsEarthSeen(rKm: f32, mu: f32) -> f32 {
  let s = RG_KM / max(rKm, RG_KM);
  let edge = -sqrt(max(1.0 - s * s, 0.0));
  return smoothstep(-s * SUN_WIDE, s * SUN_WIDE, mu - edge);
}
fn rsAway(q: vec2<f32>) -> f32 {
  let a = max(abs(q - roundAsk.how.zw), abs(q) - 144.0);
  return max(a.x, a.y);
}
fn rsLowLit(xz: vec2<f32>, tall: f32, meanLit: f32) -> f32 {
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
  return mix(exp(-way * 0.085 * 0.42 * 0.6), meanLit, smoothstep(0.88, 0.99, edge));
}
fn rsLit(p: vec3<f32>, high: f32, level: f32, meanShade: f32, meanLit: f32, lowFade: f32) -> f32 {
  let hasLow = ${NUM.lowWayOn} > 0.5;
  if (lowFade >= 0.999) {
    if (hasLow) { return rsLowLit(p.xz, p.y, meanLit); }
    return mix(meanLit, 1.0, smoothstep(${BASE}, ${BASE} + ${DEEP}, high));
  }
  let q = p.xz + extra.e[14].zw + roundAsk.slide.xy + roundAsk.slide.zw * (2400.0 - high);
  let lvl = clamp(level, 0.0, 5.0);
  let f = textureSampleLevel(shadeMipsTex, linWrapSampler, (q + roundAsk.phase.zw) / 49152.0, lvl);
  var shade = mix(f.b, f.a, roundAsk.how.x);
  let distQ = rsAway(q);
  let nearly = 1.0 - smoothstep(3110.0, 3850.0, distQ);
  if (nearly > 0.0 && lvl < 2.0) {
    let n = textureSampleLevel(shadeMipsTex, linWrapSampler, (q + roundAsk.phase.xy) / 8192.0, clamp(level + 2.585, 0.0, 5.0));
    shade = mix(shade, mix(n.r, n.g, roundAsk.how.x), nearly * (1.0 - lvl * 0.5));
  }
  shade = mix(shade, meanShade, smoothstep(20600.0, 23600.0, distQ));
  var v = 1.0 - shade * roundAsk.how.y;
  let inLayer = smoothstep(${BASE} - 200.0, ${BASE} + 200.0, high);
  if (hasLow) {
    let lowUse = max(lowFade, extra.e[19].w * inLayer);
    if (lowUse > 0.0) { v = mix(v, rsLowLit(p.xz, p.y, meanLit), lowUse); }
    return mix(v, 1.0, smoothstep(${BASE}, ${BASE} + ${DEEP}, high) * (1.0 - lowFade));
  }
  v = mix(v, meanLit, lowFade);
  return mix(v, 1.0, smoothstep(${BASE}, ${BASE} + ${DEEP}, high));
}
fn rsToShell(eyeHigh: f32, rd: vec3<f32>, targetHigh: f32) -> f32 {
  let ro = vec3<f32>(0.0, R_EARTH + eyeHigh, 0.0);
  let R = R_EARTH + targetHigh;
  let b = dot(ro, rd);
  let c = dot(ro, ro) - R * R;
  let disc = b * b - c;
  if (disc < 0.0) { return -1.0; }
  let sq = sqrt(max(disc, 0.0));
  let t0 = -b - sq;
  let t1 = -b + sq;
  return select(select(-1.0, t1, t1 > 0.0), t0, t0 > 0.0);
}
struct RoundRho { a: vec3<f32>, b: vec3<f32>, };
fn roundShafts(rd: vec3<f32>, dA: f32, eyeHigh: f32) -> RoundRho {
  let sun = uni.u[7].xyz;
  let cosT = dot(rd, sun);
  let phR = rsRayleigh(cosT);
  let phM = min(rsMie(cosT, 0.78), 3.4);
  let msFactor = extra.e[7].w;
  let isNightLut = roundAsk.shaftsInfo.x > 0.5;
  let duskMs = select(0.0, 1.0 - smoothstep(-0.0175, 0.1392, ${NUM.trueSun}.y), isNightLut);
  let msScale = mix(0.64, 1.0 / max(msFactor, 0.1), duskMs);
  let meanF = textureSampleLevel(shadeMipsTex, linWrapSampler, vec2<f32>(0.5), 8.0);
  let meanShade = mix(meanF.b, meanF.a, roundAsk.how.x);
  let meanLit = 1.0 - meanShade * roundAsk.how.y;
  let lowFade = 1.0 - smoothstep(0.115, 0.1392, sun.y);
  let tOutRaw = rsToShell(eyeHigh, rd, 100000.0);
  let out = select(120000.0, tOutRaw, tOutRaw > 0.0);
  let layerTop = ${BASE} + ${DEEP};
  let tTopRaw = rsToShell(eyeHigh, rd, layerTop);
  let top = clamp(select(out, tTopRaw, tTopRaw > 0.0 && eyeHigh < layerTop), 100.0, min(out, 120000.0));
  let k = length(rd.xz - roundAsk.slide.zw * rd.y);
  var T = vec3<f32>(1.0);
  var n = vec3<f32>(0.0);
  var m = vec3<f32>(0.0);
  var nA = vec3<f32>(0.0);
  var mA = vec3<f32>(0.0);
  var a = 0.0;
  for (var i = 0; i < 10; i++) {
    var b: f32;
    if (i < 8) {
      b = top * pow(f32(i + 1) / 8.0, 1.6);
    } else {
      let f = f32(i - 7) / 2.0;
      b = top + (out - top) * (f * f);
    }
    let dt = max(b - a, 1.0);
    let t = a + dt * 0.5;
    let high = max(eyeHigh + rd.y * t + (1.0 - rd.y * rd.y) * t * t / (2.0 * R_EARTH), 0.0);
    let altKm = high * 0.001;
    let med = rsSampleMedium(altKm);
    let rKm = RG_KM + altKm;
    let pMid = vec3<f32>(rd.x * t, eyeHigh + rd.y * t, rd.z * t);
    let mu = select(sun.y, (sun.y * (R_EARTH + pMid.y) + dot(sun.xz, pMid.xz)) / (rKm * 1000.0), isNightLut);
    let sEdge = -sqrt(max(1.0 - (RG_KM / max(rKm, RG_KM)) * (RG_KM / max(rKm, RG_KM)), 0.0));
    let tSun = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(rKm, max(mu, sEdge)), 0.0).rgb * select(1.0, rsEarthSeen(rKm, mu), isNightLut);
    let msU = select(mu * 0.5 + 0.5, 0.5 + 0.5 * sign(mu) * sqrt(abs(mu)), isNightLut);
    let psi = textureSampleLevel(multiScatTex, linClampSampler, vec2<f32>(msU, clamp(altKm / (RT_KM - RG_KM), 0.0, 1.0)), 0.0).rgb * (msFactor * select(1.0, 1.0 / 4096.0, isNightLut));
    var v = 1.0;
    if (i < 8) {
      let level = log2(clamp(dt * k * 0.5 / 192.0, 1.0 / 6.0, 32.0));
      v = rsLit(pMid, high, level, meanShade, meanLit, lowFade);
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
  return RoundRho(
    select(vec3<f32>(1.0), clamp(nA / max(mA, vec3<f32>(1e-9)), vec3<f32>(0.0), vec3<f32>(1.0)), mA.g > 1e-9),
    select(vec3<f32>(1.0), clamp(n / max(m, vec3<f32>(1e-9)), vec3<f32>(0.0), vec3<f32>(1.0)), m.g > 1e-9),
  );
}

fn evalRound(px: vec2<f32>, w: f32, h: f32, eyeScale: f32) -> vec4<f32> {
  let u = px.x / max(w, 1.0);
  let v = px.y / max(h, 1.0);
  let phi = (u - 0.5) * 2.0 * PI;
  let theta = clamp(v, 0.0005, 0.9995) * PI;
  let st = sin(theta);
  let rd = vec3<f32>(st * sin(phi), cos(theta), st * cos(phi));
  let obsAltM = extra.e[13].w;
  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let solarSpectrum = sunSpectrum(vec3<f32>(0.68, 0.82, 1.0));
  let tSunGround = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.05, max(sunDir.y, 0.01)), 0.0).rgb;
  let zenithSkyCol = textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(vec3<f32>(0.0, 1.0, 0.0)), 0.0).rgb;

  // Lower hemisphere: fast hazed land without cloud raymarching
  if (rd.y < 0.0) {
    let eyeGain = select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
    let duskW = ${NUM.duskW};
    let keyOver = select(vec3<f32>(1.0), ${NUM.keyOver}, duskW > 0.0 || ${NUM.moonShare} > 0.0);
    var skyMean = zenithSkyCol * 0.3;
    for (var i = 0; i < 4; i++) {
      let a = f32(i) * 1.5708 + 0.785;
      skyMean += textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(cos(a), 0.7, sin(a)))), 0.0).rgb * 0.175;
    }
    skyMean *= uni.u[9].w / 1.16;
    let sunHeld = solarSpectrum * sunIllum * (1.0 - uni.u[15].z) * 0.54 * extra.e[10].w * ${ICE}.w * keyOver * eyeGain;
    let shut = ${KIND_WGSL.shut};
    let landAlb = extra.e[10].xyz;
    let comes = (sunHeld * tSunGround * max(sunDir.y, 0.0) / PI + skyMean) * (1.0 - shut) / max(vec3<f32>(1.0) - landAlb * shut, vec3<f32>(0.05));
    let landCol = landAlb * comes + ${NUM.townGlow} * eyeGain;
    let eyeH = max(obsAltM, 2.0);
    let ny = -rd.y;
    let discG = ny * ny - (1.0 - ny * ny) * eyeH * (2.0 / R_EARTH);
    let farM = select(80000.0, min(2.0 * eyeH / max(ny + sqrt(max(discG, 0.0)), 1e-5), 80000.0), discG >= 0.0);
    let aerial = exp(-farM * 0.00002 - hazeTau(eyeH * 0.001, 0.0, farM * 0.001)) * smoothstep(0.0, 0.045, ny);
    let horizAir = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(rd.x, 0.004, rd.z))), 0.0).rgb, vec3<f32>(0.0));
    let lowerHdr = mix(horizAir, landCol, aerial);
    return vec4<f32>(max(lowerHdr, vec3<f32>(0.0)) * eyeScale, 1.0);
  }

  let skyRd = normalize(vec3<f32>(rd.x, max(rd.y, 0.004), rd.z));
  let skyCol = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(skyRd), 0.0).rgb, vec3<f32>(0.0));
  let sunDisc = sunGlow(rd);
  let ro = vec3<f32>(0.0, R_EARTH + obsAltM, 0.0);
  let horizSkyCol = textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(sunDir.x * 0.35, 0.055, sunDir.z * 0.35))), 0.0).rgb;
  let shutOff = ${DOMES_FORM.grey} * (1.0 - smoothstep(${DOMES_FORM.fades!.join(", ")}, rd.y));
  let shadedAir = airUnder(skyCol, zenithSkyCol, solarSpectrum * sunIllum * tSunGround, obsAltM, rd);

  let innerHit = intersectShell(ro, rd, R_EARTH + ${DOMES_FORM.base});
  let outerHit = intersectShell(ro, rd, R_EARTH + ${DOMES_FORM.top});
  var tStart = max(0.0, innerHit.y);
  var tEnd = min(68000.0, outerHit.y);
  let storms = stormSpan(obsAltM, rd);
  if (storms.y > storms.x) { tStart = select(min(tStart, storms.x), storms.x, tEnd <= tStart); tEnd = min(68000.0, max(tEnd, storms.y)); }

  let fullPix = px;
  let frameIdx = 0.0; // Fixed mid-step jitter -> zero spatial grain and zero temporal shimmer on mirror reflections across rounds
  let maxSteps = clamp(i32(uni.u[14].w), 24, 44);
  let zenithFine = mix(38.0, 22.0, smoothstep(0.30, 0.80, abs(rd.y)));
  let initStep = clamp(zenithFine + max(0.0, tStart - 2200.0) * 0.012, 16.0, 460.0);
  let jitter = 0.5;
  var dist = tStart + initStep * jitter;
  var accumLight = vec3<f32>(0.0);
  var transmittance = 1.0;
  let cosTheta = dot(rd, sunDir);
  let p0 = min(hgDrainePhase(cosTheta, 1.0) * (4.0 * PI), 9.0) + 0.24 * min(hgPhaseNorm(cosTheta, 0.88), 16.0);
  let p1 = min(hgDrainePhase(cosTheta, 0.5) * (4.0 * PI), 9.0);
  var weightedDist = 0.0;
  var weightSum = 0.0;
  var fineSteps: i32 = 0;

  if (tEnd > tStart + 1.0 && tStart <= 66000.0) {
${ROUND_WALK_WGSL}
  }

  accumLight = slate(accumLight, shutOff, sunDir.y);
  let avgDist = select(tStart, weightedDist / max(weightSum, 1e-4), weightSum > 1e-4);
  let horizVis = smoothstep(${DOMES_FORM.fades!.join(", ")}, rd.y) * mix(1.0, smoothstep(46000.0, 24000.0, tStart), ${DOMES_FORM.grey});
  let leaks = transmittance * shutOff * smoothstep(6000.0, 18000.0, tStart);
  var effTrans = mix(1.0 - shutOff, transmittance - leaks, horizVis);
  let aerialTrans = exp(-avgDist * ${DOMES_FORM.haze} * select(1.0 + 1.5 * ${DOMES_FORM.grey}, 1.0, ${NUM.hazeGiven} > 0.5) - hazeTau(obsAltM * 0.001, (obsAltM + rd.y * avgDist + (1.0 - rd.y * rd.y) * avgDist * avgDist / (2.0 * R_EARTH)) * 0.001, avgDist * 0.001));
  var cloudLit = mix(shadedAir * (1.0 - effTrans), accumLight * horizVis + shadedAir * (shutOff * (1.0 - horizVis) + leaks * horizVis), aerialTrans);

${DOMES_FORM.veil}

  // Sun disc omitted so DirectionalLight carries the sharp specular spike, while soft sun glow stays in the sky.
  var finalHdr = (skyCol * effTrans + sunDisc * effTrans + cloudLit) * cirrusTrans + cirrusHdr;
  let shaftOn = ${NUM.shafts};
  let gloom = ${KIND_WGSL.gloom};
  if (shaftOn > 0.0 && gloom < 0.999) {
    let solid = weightSum > 0.03;
    let dAM = select(select(9200.0 / max(rd.y, 0.03), avgDist, solid), midFar, !solid && midSeen > 0.12);
    let rho = roundShafts(rd, max(dAM, 50.0), obsAltM);
    let totalOpen = effTrans * cirrusTrans;
    let less = totalOpen * (vec3<f32>(1.0) - rho.b) + (1.0 - totalOpen) * (1.0 - aerialTrans) * (vec3<f32>(1.0) - rho.a);
    finalHdr = max(finalHdr - skyCol * (1.0 - gloom) * less * shaftOn, vec3<f32>(0.0));
  }
  return vec4<f32>(max(finalHdr, vec3<f32>(0.0)) * eyeScale, effTrans * cirrusTrans);
}

@compute @workgroup_size(32, 1, 1)
fn sliceRound(@builtin(global_invocation_id) id: vec3<u32>) {
  let w = u32(roundAsk.params.y);
  let h = u32(roundAsk.params.z);
  if (id.x >= w) { return; }
  let eyeScale = select(1.0, roundAsk.params.x, roundAsk.params.x > 0.0);
  var y: u32 = id.y;
  if (roundAsk.params.w >= 0.0) {
    let halfH = h / 2u;
    let sliceRows = ${ROWS_PER_SLICE}u;
    let isBot = id.y >= sliceRows;
    let localY = select(id.y, id.y - sliceRows, isBot);
    y = u32(roundAsk.params.w) + localY * ${ROUND_SLICES}u + select(0u, halfH, isBot);
  }
  if (y >= h) { return; }
  textureStore(dstTex, vec2<u32>(id.x, y), evalRound(vec2<f32>(f32(id.x) + 0.5, f32(y) + 0.5), f32(w), f32(h), eyeScale));
}
`;

export const ROUND_BLUR_WGSL = /* wgsl */ `
struct BlurAsk { sigmaAdd: f32, pad0: f32, pad1: f32, pad2: f32, };
@group(0) @binding(0) var<uniform> ask: BlurAsk;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var roundSampler: sampler;
@group(0) @binding(3) var dstTex: texture_storage_2d<rgba16float, write>;

const PI: f32 = 3.14159265359;
const GOLDEN: f32 = 2.39996322973;

fn uvToDir(u: f32, v: f32) -> vec3<f32> {
  let phi = (u - 0.5) * 2.0 * PI;
  let theta = clamp(v, 0.0005, 0.9995) * PI;
  let st = sin(theta);
  return vec3<f32>(st * sin(phi), cos(theta), st * cos(phi));
}

fn dirToUv(d: vec3<f32>) -> vec2<f32> {
  let u = fract(atan2(d.x, d.z) / (2.0 * PI) + 0.5);
  let v = clamp(acos(clamp(d.y, -1.0, 1.0)) / PI, 0.001, 0.999);
  return vec2<f32>(u, v);
}

@compute @workgroup_size(8, 8, 1)
fn blurLevel(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(dstTex);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let u = (f32(id.x) + 0.5) / f32(dims.x);
  let v = (f32(id.y) + 0.5) / f32(dims.y);
  let d = uvToDir(u, v);
  let refUp = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(d.y) > 0.96);
  let tRight = normalize(cross(refUp, d));
  let tUp = cross(d, tRight);
  var sum = vec3<f32>(0.0);
  for (var j = 0; j < 24; j++) {
    let f = (f32(j) + 0.5) / 24.0;
    let r = ask.sigmaAdd * sqrt(-2.0 * log(max(1.0 - f, 1e-5)));
    let a = f32(j) * GOLDEN;
    let sd = normalize(d + (tRight * cos(a) + tUp * sin(a)) * r);
    sum += textureSampleLevel(srcTex, roundSampler, dirToUv(sd), 0.0).rgb;
  }
  textureStore(dstTex, id.xy, vec4<f32>(sum * (1.0 / 24.0), 1.0));
}
`;

export const ROUND_IRRADIANCE_WGSL = /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>; // level 4 (64x32)
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba16float, write>; // level 6 (16x8)

const PI: f32 = 3.14159265359;

@compute @workgroup_size(8, 8, 1)
fn irradianceLevel(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(dstTex);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let u = (f32(id.x) + 0.5) / f32(dims.x);
  let v = (f32(id.y) + 0.5) / f32(dims.y);
  let phiN = (u - 0.5) * 2.0 * PI;
  let thetaN = clamp(v, 0.001, 0.999) * PI;
  let stN = sin(thetaN);
  let n = vec3<f32>(stN * sin(phiN), cos(thetaN), stN * cos(phiN));

  let sDims = textureDimensions(srcTex);
  var sum = vec3<f32>(0.0);
  var wSum = 0.0;
  for (var sy: u32 = 0u; sy < sDims.y; sy++) {
    let theta = (f32(sy) + 0.5) / f32(sDims.y) * PI;
    let st = sin(theta);
    let ct = cos(theta);
    for (var sx: u32 = 0u; sx < sDims.x; sx++) {
      let phi = ((f32(sx) + 0.5) / f32(sDims.x) - 0.5) * 2.0 * PI;
      let d = vec3<f32>(st * sin(phi), ct, st * cos(phi));
      let nd = max(dot(n, d), 0.0);
      if (nd > 0.0) {
        let w = nd * st;
        sum += textureLoad(srcTex, vec2<i32>(i32(sx), i32(sy)), 0).rgb * w;
        wSum += w;
      }
    }
  }
  textureStore(dstTex, id.xy, vec4<f32>(sum / max(wSum, 1e-6), 1.0));
}
`;

/** Pure CPU cosine-weighted irradiance (E / PI) from an equirectangular RGBA float array, for unit tests. */
export function irradianceCpu(data: Float32Array, width: number, height: number, normal: readonly [number, number, number]): [number, number, number] {
  const nl = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const nx = normal[0] / nl, ny = normal[1] / nl, nz = normal[2] / nl;
  let r = 0, g = 0, b = 0, wSum = 0;
  for (let y = 0; y < height; y++) {
    const theta = ((y + 0.5) / height) * Math.PI;
    const st = Math.sin(theta), ct = Math.cos(theta);
    for (let x = 0; x < width; x++) {
      const phi = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const nd = Math.max(nx * st * Math.sin(phi) + ny * ct + nz * st * Math.cos(phi), 0);
      if (nd <= 0) continue;
      const w = nd * st;
      const idx = (y * width + x) * 4;
      r += data[idx] * w; g += data[idx + 1] * w; b += data[idx + 2] * w;
      wSum += w;
    }
  }
  const inv = wSum > 0 ? 1 / wSum : 0;
  return [r * inv, g * inv, b * inv];
}

type Vec3 = THREE.Node<"vec3">;
type Num = THREE.Node<"float">;

/** Three.js r187 `scene.environmentNode` wrapper reading our equirectangular round sky map. */
export class RoundAbout extends THREE.Node<"vec3"> {
  private readonly sampleFn: (dir: Vec3, roughness: Num) => Vec3;
  constructor(sampleFn: (dir: Vec3, roughness: Num) => Vec3) {
    super("vec3");
    this.sampleFn = sampleFn;
  }
  override setup(builder: THREE.NodeBuilder) {
    const ctx = builder.context as {
      getUV?: (n: THREE.Node, b: THREE.NodeBuilder) => Vec3;
      getTextureLevel?: (n: THREE.Node) => Num;
    };
    const dir = ctx.getUV ? ctx.getUV(this, builder) : (normalWorld as unknown as Vec3);
    const rough = ctx.getTextureLevel ? ctx.getTextureLevel(this) : (float(0) as unknown as Num);
    return this.sampleFn(dir, rough) as unknown as THREE.Node;
  }
}

export interface RoundRes {
  uni: GPUBuffer;
  extra: GPUBuffer;
  shape: GPUTextureView;
  detail: GPUTextureView;
  sunWay: GPUTextureView;
  weather: GPUTextureView;
  trans: GPUTextureView;
  skyView: GPUTextureView;
  lowWay: GPUTextureView;
  linWrap: GPUSampler;
  linClamp: GPUSampler;
  skySampler: GPUSampler;
  heap: GPUTextureView;
  anvil: GPUTextureView;
  stormWay: GPUTextureView;
  shadeMips: GPUTextureView;
  multi: GPUTextureView;
}

export interface RoundNodes {
  readonly prevNode: THREE.TextureNode;
  readonly currNode: THREE.TextureNode;
  readonly uBlend: THREE.UniformNode<"float", number>;
  readonly uScalePrev: THREE.UniformNode<"float", number>;
  readonly uScaleCurr: THREE.UniformNode<"float", number>;
  readonly uReady: THREE.UniformNode<"float", number>;
  readonly fallbackTex: THREE.DataTexture;
  readonly environmentNode: RoundAbout;
  sampleAround(dir: Vec3, roughness: Num): Vec3;
  sampleAmbient(normal: Vec3): Vec3;
  dispose(): void;
}

/** Creates TSL sampling nodes synchronously before GPU init so `sky.environment`, `sky.ambient`, and `sky.color` are valid immediately. */
export function createRoundNodes(airFallback: (d: Vec3) => Vec3): RoundNodes {
  const fallbackTex = new THREE.DataTexture(new Uint16Array([0, 0, 0, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  fallbackTex.minFilter = fallbackTex.magFilter = THREE.LinearFilter;
  fallbackTex.needsUpdate = true;
  const prevNode = texture(fallbackTex);
  const currNode = texture(fallbackTex);
  const uBlend = uniform(1);
  const uScalePrev = uniform(1);
  const uScaleCurr = uniform(1);
  const uReady = uniform(0);

  const sampleAround = (dir: Vec3, roughness: Num): Vec3 => {
    const azim = atan(dir.x, dir.z);
    const u = fract(add(div(azim, float(Math.PI * 2)), float(0.5)));
    const v = clamp(div(acos(clamp(dir.y, -1, 1)), float(Math.PI)), float(0.5 / ROUND_H), float((ROUND_H - 0.5) / ROUND_H));
    const r = clamp(roughness, 0, 1);
    const s = max(mul(mul(r, r), float(Math.SQRT2)), float(1e-4));
    const baseLvl = clamp(log2(div(s, float(0.9 * 0.006135923))), 0, 5);
    const hi = smoothstep(float(0.45), float(0.95), r);
    const lvl = mix(baseLvl, float(6), hi);
    const p = prevNode.sample(vec2(u, v)).level(lvl).rgb.mul(uScalePrev);
    const c = currNode.sample(vec2(u, v)).level(lvl).rgb.mul(uScaleCurr);
    const mapped = mix(p, c, uBlend).mul(SKY_HDR_GAIN);
    return mix(airFallback(dir), mapped, uReady) as unknown as Vec3;
  };

  const sampleAmbient = (normal: Vec3): Vec3 => {
    const azim = atan(normal.x, normal.z);
    const u = fract(add(div(azim, float(Math.PI * 2)), float(0.5)));
    const v = clamp(div(acos(clamp(normal.y, -1, 1)), float(Math.PI)), float(0.5 / ROUND_H), float((ROUND_H - 0.5) / ROUND_H));
    const p = prevNode.sample(vec2(u, v)).level(float(6)).rgb.mul(uScalePrev);
    const c = currNode.sample(vec2(u, v)).level(float(6)).rgb.mul(uScaleCurr);
    const mapped = mix(p, c, uBlend).mul(SKY_HDR_GAIN * Math.PI);
    return mix(airFallback(normal).mul(Math.PI), mapped, uReady) as unknown as Vec3;
  };

  const environmentNode = new RoundAbout((dir, rough) => sampleAround(dir, rough));

  return {
    prevNode, currNode, uBlend, uScalePrev, uScaleCurr, uReady, fallbackTex, environmentNode,
    sampleAround, sampleAmbient,
    dispose() { fallbackTex.dispose(); },
  };
}

export class RoundSky {
  private readonly device: GPUDevice;
  private readonly maps: GPUTexture[] = [];
  private readonly mipViews: GPUTextureView[][] = [];
  private readonly fullViews: GPUTextureView[] = [];
  private readonly externals: THREE.ExternalTexture[] = [];
  private readonly nodes: RoundNodes;

  private readonly roundBgl: GPUBindGroupLayout;
  private readonly blurBgl: GPUBindGroupLayout;
  private readonly irrBgl: GPUBindGroupLayout;
  private readonly roundSampler: GPUSampler;
  private readonly askBuf: GPUBuffer;
  private readonly askF32 = new Float32Array(20);
  private readonly blurBufs: GPUBuffer[] = [];
  private readonly blurGroups: GPUBindGroup[][] = [];
  private readonly irrGroups: GPUBindGroup[] = [];

  private roundPipe: GPUComputePipeline | null = null;
  private blurPipe: GPUComputePipeline | null = null;
  private irrPipe: GPUComputePipeline | null = null;
  private pending: Promise<void> | null = null;
  private readonly roundBgs = new Map<string, GPUBindGroup>();
  private lastHeap: GPUTextureView | null = null;
  private lastSkyView: GPUTextureView | null = null;

  private prevSlot = 0;
  private currSlot = 1;
  private buildSlot = 2;
  private readonly mapEye = [1, 1, 1];
  private buildEye = 1;
  private sliceIdx = 0;
  private mipStep = -1; // -1: slicing, 1..6: building mip levels
  private fadeFrame = ROUND_SLICES;
  private fadeLen = ROUND_SLICES;
  private hasInitial = false;
  private fastStreak = 0;
  private fastCooldown = 0;
  private lastSun: [number, number, number] | null = null;
  private lastTime = Number.NaN;
  private lastLeapKey = "";
  private readonly texturesRef: GPUTexture[];
  private readonly buffersRef: GPUBuffer[];

  readonly environmentNode: RoundAbout;

  constructor(device: GPUDevice, textures: GPUTexture[], buffers: GPUBuffer[], nodes: RoundNodes) {
    this.device = device;
    this.texturesRef = textures;
    this.buffersRef = buffers;
    this.nodes = nodes;
    this.environmentNode = nodes.environmentNode;

    this.roundSampler = device.createSampler({
      addressModeU: "repeat",
      addressModeV: "clamp-to-edge",
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
    });

    for (let s = 0; s < 3; s++) {
      const tex = device.createTexture({
        label: `clouds, round ${s}`,
        size: [ROUND_W, ROUND_H],
        mipLevelCount: ROUND_LEVELS,
        format: "rgba16float",
        usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.STORAGE_BINDING,
      });
      textures.push(tex);
      this.maps.push(tex);
      this.fullViews.push(tex.createView());
      this.mipViews.push(Array.from({ length: ROUND_LEVELS }, (_, lvl) => tex.createView({ baseMipLevel: lvl, mipLevelCount: 1 })));
      const ext = new THREE.ExternalTexture(tex);
      ext.wrapS = THREE.RepeatWrapping;
      ext.wrapT = THREE.ClampToEdgeWrapping;
      ext.minFilter = THREE.LinearMipmapLinearFilter;
      ext.magFilter = THREE.LinearFilter;
      ext.generateMipmaps = false;
      this.externals.push(ext);
    }

    this.askBuf = device.createBuffer({ label: "clouds, round ask", size: 80, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
    buffers.push(this.askBuf);

    // Pre-create per-mip Gaussian sigma uniform buffers (levels 1..5)
    for (let lvl = 1; lvl <= 5; lvl++) {
      const sPrev = roundMipSigma(lvl - 1);
      const sCur = roundMipSigma(lvl);
      const add = Math.sqrt(Math.max(sCur * sCur - sPrev * sPrev, 1e-8));
      const b = device.createBuffer({ label: `clouds, round blur ${lvl}`, size: 16, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
      device.queue.writeBuffer(b, 0, new Float32Array([add, 0, 0, 0]).buffer);
      buffers.push(b);
      this.blurBufs.push(b);
    }

    const C = GPU_STAGE.COMPUTE;
    this.roundBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: { type: "uniform" } },
        { binding: 1, visibility: C, buffer: { type: "uniform" } },
        { binding: 2, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 3, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 4, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 5, visibility: C, texture: { sampleType: "float", viewDimension: "2d" } },
        { binding: 6, visibility: C, texture: { sampleType: "float", viewDimension: "2d" } },
        { binding: 7, visibility: C, texture: { sampleType: "float", viewDimension: "2d" } },
        { binding: 8, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 9, visibility: C, sampler: { type: "filtering" } },
        { binding: 10, visibility: C, sampler: { type: "filtering" } },
        { binding: 11, visibility: C, sampler: { type: "filtering" } },
        { binding: 12, visibility: C, buffer: { type: "uniform" } },
        { binding: 13, visibility: C, storageTexture: { access: "write-only", format: "rgba16float" } },
        { binding: 15, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 16, visibility: C, texture: { sampleType: "float", viewDimension: "2d" } },
        { binding: 17, visibility: C, texture: { sampleType: "float", viewDimension: "3d" } },
        { binding: 18, visibility: C, texture: { sampleType: "float", viewDimension: "2d" } },
        { binding: 19, visibility: C, texture: { sampleType: "float", viewDimension: "2d" } },
      ],
    });
    this.blurBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: { type: "uniform" } },
        { binding: 1, visibility: C, texture: { sampleType: "float" } },
        { binding: 2, visibility: C, sampler: { type: "filtering" } },
        { binding: 3, visibility: C, storageTexture: { access: "write-only", format: "rgba16float" } },
      ],
    });
    this.irrBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, texture: { sampleType: "float" } },
        { binding: 1, visibility: C, storageTexture: { access: "write-only", format: "rgba16float" } },
      ],
    });

    for (let s = 0; s < 3; s++) {
      this.blurGroups.push(
        Array.from({ length: 5 }, (_, idx) => {
          const lvl = idx + 1;
          return device.createBindGroup({
            layout: this.blurBgl,
            entries: [
              { binding: 0, resource: { buffer: this.blurBufs[idx] } },
              { binding: 1, resource: this.mipViews[s][lvl - 1] },
              { binding: 2, resource: this.roundSampler },
              { binding: 3, resource: this.mipViews[s][lvl] },
            ],
          });
        }),
      );
      this.irrGroups.push(
        device.createBindGroup({
          layout: this.irrBgl,
          entries: [
            { binding: 0, resource: this.mipViews[s][4] },
            { binding: 1, resource: this.mipViews[s][6] },
          ],
        }),
      );
    }

    // Nodes are already wired via `nodes` passed to constructor.
  }

  private async compileAll(): Promise<void> {
    const dev = this.device;
    const roundMod = dev.createShaderModule({ label: "clouds, round", code: DOMES_ROUND_WGSL });
    const blurMod = dev.createShaderModule({ label: "clouds, round blur", code: ROUND_BLUR_WGSL });
    const irrMod = dev.createShaderModule({ label: "clouds, round irradiance", code: ROUND_IRRADIANCE_WGSL });
    const rDesc: GPUComputePipelineDescriptor = {
      label: "clouds, round",
      layout: dev.createPipelineLayout({ bindGroupLayouts: [this.roundBgl] }),
      compute: { module: roundMod, entryPoint: "sliceRound" },
    };
    const bDesc: GPUComputePipelineDescriptor = {
      label: "clouds, round blur",
      layout: dev.createPipelineLayout({ bindGroupLayouts: [this.blurBgl] }),
      compute: { module: blurMod, entryPoint: "blurLevel" },
    };
    const iDesc: GPUComputePipelineDescriptor = {
      label: "clouds, round irradiance",
      layout: dev.createPipelineLayout({ bindGroupLayouts: [this.irrBgl] }),
      compute: { module: irrMod, entryPoint: "irradianceLevel" },
    };
    const mkC = async (d: GPUComputePipelineDescriptor) =>
      typeof dev.createComputePipelineAsync === "function" ? await dev.createComputePipelineAsync(d) : dev.createComputePipeline(d);
    const [rp, bp, ip] = await Promise.all([mkC(rDesc), mkC(bDesc), mkC(iDesc)]);
    this.roundPipe = rp;
    this.blurPipe = bp;
    this.irrPipe = ip;
  }

  async prepare(): Promise<void> {
    if (this.roundPipe && this.blurPipe && this.irrPipe) return;
    this.pending ??= this.compileAll().catch(() => {});
    await this.pending;
  }

  private getRoundBg(res: RoundRes, slot: number, mip: number): GPUBindGroup {
    if (this.lastHeap !== res.heap || this.lastSkyView !== res.skyView) {
      this.roundBgs.clear();
      this.lastHeap = res.heap;
      this.lastSkyView = res.skyView;
    }
    const key = `${slot}:${mip}`;
    let bg = this.roundBgs.get(key);
    if (!bg) {
      bg = this.device.createBindGroup({
        layout: this.roundBgl,
        entries: [
          { binding: 0, resource: { buffer: res.uni } },
          { binding: 1, resource: { buffer: res.extra } },
          { binding: 2, resource: res.shape },
          { binding: 3, resource: res.detail },
          { binding: 4, resource: res.sunWay },
          { binding: 5, resource: res.weather },
          { binding: 6, resource: res.trans },
          { binding: 7, resource: res.skyView },
          { binding: 8, resource: res.lowWay },
          { binding: 9, resource: res.linWrap },
          { binding: 10, resource: res.linClamp },
          { binding: 11, resource: res.skySampler },
          { binding: 12, resource: { buffer: this.askBuf } },
          { binding: 13, resource: this.mipViews[slot][mip] },
          { binding: 15, resource: res.heap },
          { binding: 16, resource: res.anvil },
          { binding: 17, resource: res.stormWay },
          { binding: 18, resource: res.shadeMips },
          { binding: 19, resource: res.multi },
        ],
      });
      this.roundBgs.set(key, bg);
    }
    return bg;
  }

  private drawRange(enc: GPUCommandEncoder, res: RoundRes, slot: number, mip: number, rows: number, w: number, h: number, timed?: (p: string) => object | undefined) {
    const pass = enc.beginComputePass(timed?.("round") as GPUComputePassDescriptor | undefined);
    pass.setPipeline(this.roundPipe!);
    pass.setBindGroup(0, this.getRoundBg(res, slot, mip));
    const dispatchRows = rows < h ? rows * 2 : h;
    pass.dispatchWorkgroups(Math.ceil(w / 32), dispatchRows, 1);
    pass.end();
  }

  private dispatchMip(enc: GPUCommandEncoder, slot: number, lvl: number, timed?: (p: string) => object | undefined) {
    const w = ROUND_W >> lvl, h = ROUND_H >> lvl;
    const pass = enc.beginComputePass(timed?.("round, mips") as GPUComputePassDescriptor | undefined);
    if (lvl < 6) {
      pass.setPipeline(this.blurPipe!);
      pass.setBindGroup(0, this.blurGroups[slot][lvl - 1]);
    } else {
      pass.setPipeline(this.irrPipe!);
      pass.setBindGroup(0, this.irrGroups[slot]);
    }
    pass.dispatchWorkgroups(Math.max(1, Math.ceil(w / 8)), Math.max(1, Math.ceil(h / 8)), 1);
    pass.end();
  }

  private swapIn(slot: number, fadeFrames: number, eyeNow: number) {
    const oldPrev = this.prevSlot;
    this.prevSlot = this.currSlot;
    this.currSlot = slot;
    this.buildSlot = oldPrev;
    this.fadeLen = Math.max(1, fadeFrames);
    this.fadeFrame = this.hasInitial ? 0 : this.fadeLen;
    this.hasInitial = true;
    this.nodes.prevNode.value = this.externals[this.prevSlot] as unknown as THREE.Texture;
    this.nodes.currNode.value = this.externals[this.currSlot] as unknown as THREE.Texture;
    this.nodes.uReady.value = 1;
    this.updateScales(eyeNow);
  }

  private updateScales(eyeNow: number) {
    this.nodes.uBlend.value = Math.min(this.fadeFrame / Math.max(this.fadeLen, 1), 1);
    this.nodes.uScalePrev.value = this.mapEye[this.prevSlot] > 0 ? eyeNow / this.mapEye[this.prevSlot] : 1;
    this.nodes.uScaleCurr.value = this.mapEye[this.currSlot] > 0 ? eyeNow / this.mapEye[this.currSlot] : 1;
  }

  /** Advances the sliced environment map by one frame. */
  step(
    enc: GPUCommandEncoder,
    res: RoundRes,
    info: {
      sun: readonly [number, number, number];
      seed: number;
      coverage: number;
      eye: readonly [number, number, number];
      time: number;
      eyeNow: number;
      leapt: boolean;
      shafts?: {
        slide: readonly [number, number, number, number];
        phase: readonly [number, number, number, number];
        how: readonly [number, number, number, number];
        multiIsNight: boolean;
      };
    },
    timed?: (p: string) => object | undefined,
  ): void {
    if (!this.roundPipe || !this.blurPipe || !this.irrPipe) {
      if (typeof this.device.createRenderPipelineAsync === "function") {
        void this.prepare();
        return;
      }
      // Synchronous fallback for non-async devices
      void this.compileAll();
      if (!this.roundPipe) return;
    }

    if (info.shafts) {
      this.askF32.set(info.shafts.slide, 4);
      this.askF32.set(info.shafts.phase, 8);
      this.askF32.set(info.shafts.how, 12);
      this.askF32.set([info.shafts.multiIsNight ? 1 : 0, 0, 0, 0], 16);
    } else {
      this.askF32.fill(0, 4, 20);
    }

    // Detect fast time-lapse (plan.md §1.19): sun moving > 0.15 deg/frame or time jumping > 5 s/frame across 3 consecutive frames
    const sunMove = this.lastSun ? Math.hypot(info.sun[0] - this.lastSun[0], info.sun[1] - this.lastSun[1], info.sun[2] - this.lastSun[2]) : 0;
    const dt = Number.isFinite(this.lastTime) ? Math.abs(info.time - this.lastTime) : 0;
    if (sunMove > 0.0026 || dt > 5) this.fastStreak = Math.min(this.fastStreak + 1, 10);
    else this.fastStreak = Math.max(this.fastStreak - 1, 0);
    const fastClock = this.fastStreak >= 3;
    this.lastSun = [info.sun[0], info.sun[1], info.sun[2]];
    this.lastTime = info.time;

    const leapKey = `${info.seed}:${Math.round(info.coverage * 10)}:${Math.round(info.eye[0] / 1500)}:${Math.round(info.eye[2] / 1500)}`;
    const hardLeap = !this.hasInitial || info.leapt || (this.lastLeapKey !== "" && this.lastLeapKey !== leapKey) || sunMove > 0.08;
    this.lastLeapKey = leapKey;

    if (this.fadeFrame < this.fadeLen) this.fadeFrame++;

    // Fast time-lapse or hard leap: render a coarse 512x256 whole map (mip 1) + mips 2..6 (and copy/upsample mip 0 or sample from mip 1)
    if (hardLeap || (fastClock && this.fastCooldown <= 0)) {
      const slot = this.buildSlot;
      this.mapEye[slot] = info.eyeNow;
      if (!this.hasInitial) {
        this.askF32.set([1, ROUND_W, ROUND_H, -1]);
        this.device.queue.writeBuffer(this.askBuf, 0, this.askF32.buffer);
        this.drawRange(enc, res, slot, 0, ROUND_H, ROUND_W, ROUND_H, timed);
        for (let lvl = 1; lvl < ROUND_LEVELS; lvl++) this.dispatchMip(enc, slot, lvl, timed);
        this.mapEye[this.prevSlot] = this.mapEye[this.currSlot] = info.eyeNow;
        this.swapIn(slot, 1, info.eyeNow);
        this.nodes.prevNode.value = this.externals[this.currSlot] as unknown as THREE.Texture;
      } else {
        this.askF32.set([1, ROUND_W / 2, ROUND_H / 2, -1]);
        this.device.queue.writeBuffer(this.askBuf, 0, this.askF32.buffer);
        this.drawRange(enc, res, slot, 1, ROUND_H / 2, ROUND_W / 2, ROUND_H / 2, timed);
        for (let lvl = 2; lvl < ROUND_LEVELS; lvl++) this.dispatchMip(enc, slot, lvl, timed);
        // Upsample mip 1 -> mip 0 cleanly using blurPipe with tiny sigma so roughness=0 reflections stay valid too
        const upPass = enc.beginComputePass(timed?.("round, mips") as GPUComputePassDescriptor | undefined);
        upPass.setPipeline(this.blurPipe!);
        upPass.setBindGroup(
          0,
          this.device.createBindGroup({
            layout: this.blurBgl,
            entries: [
              { binding: 0, resource: { buffer: this.blurBufs[0] } },
              { binding: 1, resource: this.mipViews[slot][1] },
              { binding: 2, resource: this.roundSampler },
              { binding: 3, resource: this.mipViews[slot][0] },
            ],
          }),
        );
        upPass.dispatchWorkgroups(ROUND_W / 8, ROUND_H / 8, 1);
        upPass.end();
        this.swapIn(slot, fastClock ? 8 : 12, info.eyeNow);
      }
      this.sliceIdx = 0;
      this.mipStep = -1;
      this.fastCooldown = 7;
      return;
    }

    if (fastClock) {
      this.fastCooldown--;
      this.updateScales(info.eyeNow);
      return;
    }

    // Normal calm slicing: 4 interleaved upper + 4 lower rows per frame for 64 frames, then 1 mip level per frame for 6 frames, then swap
    if (this.mipStep < 0) {
      if (this.sliceIdx === 0) this.buildEye = info.eyeNow;
      const eyeScale = info.eyeNow > 0 ? this.buildEye / info.eyeNow : 1;
      this.askF32.set([eyeScale, ROUND_W, ROUND_H, this.sliceIdx]);
      this.device.queue.writeBuffer(this.askBuf, 0, this.askF32.buffer);
      this.drawRange(enc, res, this.buildSlot, 0, ROWS_PER_SLICE, ROUND_W, ROUND_H, timed);
      this.sliceIdx++;
      if (this.sliceIdx >= ROUND_SLICES) {
        this.sliceIdx = 0;
        this.mipStep = 1;
        this.mapEye[this.buildSlot] = this.buildEye;
      }
    } else {
      this.dispatchMip(enc, this.buildSlot, this.mipStep, timed);
      this.mipStep++;
      if (this.mipStep >= ROUND_LEVELS) {
        this.mipStep = -1;
        this.swapIn(this.buildSlot, ROUND_SLICES, info.eyeNow);
        return;
      }
    }
    this.updateScales(info.eyeNow);
  }

  /** Samples the cross-faded equirectangular environment map at a given direction and roughness [0..1]. */
  sampleAround(dir: Vec3, roughness: Num): Vec3 { return this.nodes.sampleAround(dir, roughness); }

  /** Cosine irradiance E = level6(normal) * PI. */
  sampleAmbient(normal: Vec3): Vec3 { return this.nodes.sampleAmbient(normal); }

  /** Returns the current GPU texture (for verification tests). */
  currentTexture(): GPUTexture { return this.maps[this.currSlot]; }

  dispose() {
    this.roundBgs.clear();
    for (const ext of this.externals) ext.dispose();
    this.externals.length = 0;
    this.nodes.uReady.value = 0;
    this.nodes.prevNode.value = this.nodes.fallbackTex;
    this.nodes.currNode.value = this.nodes.fallbackTex;
    for (const t of this.maps) {
      const i = this.texturesRef.indexOf(t);
      if (i >= 0) this.texturesRef.splice(i, 1);
      t.destroy();
    }
    this.maps.length = 0;
    for (const b of [this.askBuf, ...this.blurBufs]) {
      const i = this.buffersRef.indexOf(b);
      if (i >= 0) this.buffersRef.splice(i, 1);
      b.destroy();
    }
    this.blurBufs.length = 0;
  }
}
