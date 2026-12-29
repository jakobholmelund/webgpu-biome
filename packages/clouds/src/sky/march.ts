// Each ray's way through the clouds: half as wide and high as the picture, another quarter of its dots every frame. From Tripmosphere, an earlier project by the same author.

import { DOMES_FORM } from "../forms/domes.ts";
import { CLOUD_LIGHT_WGSL, type CloudForm } from "../forms/form.ts";
import { TOWERS_FORM } from "../forms/towers.ts";
import { clamp01, clampRange } from "../num.ts";

/** The sun itself: its face, and the glow close round it. Needs the sky's numbers, transLutTex and linClampSampler. */
const SUN_WGSL = /* wgsl */ `const RG_KM: f32 = 6371.0;
const RT_KM: f32 = 6471.0;

fn transmittanceUV(rKm: f32, mu: f32) -> vec2<f32> {
  let r = clamp(rKm, RG_KM, RT_KM);
  let m = clamp(mu, -1.0, 1.0);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = sqrt(max(0.0, r * r - RG_KM * RG_KM));
  let disc = r * r * (m * m - 1.0) + RT_KM * RT_KM;
  let d = max(0.0, -r * m + sqrt(max(0.0, disc)));
  return vec2<f32>(clamp((d - (RT_KM - r)) / max(rho + H - (RT_KM - r), 1e-5), 0.0, 1.0), clamp(rho / max(H, 1e-5), 0.0, 1.0));
}

/** The sun's own colour as the clouds have it. (By night the light is the moon's.) */
fn sunSpectrum(night: vec3<f32>) -> vec3<f32> {
  let isNight = uni.u[15].x;
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, uni.u[7].y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let sunMean = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
  let day = mix(vec3<f32>(1.0, 0.995, 0.985), mix(vec3<f32>(1.0), uni.u[8].xyz / sunMean, 0.62), lowSun);
  return select(day, night, isNight > 0.5);
}

fn sunGlare(rd: vec3<f32>, face: f32, glow: f32) -> vec3<f32> {
  let much = (face * 3.8 + glow * 0.6) * extra.e[7].z * extra.e[9].x * smoothstep(-0.012, 0.015, rd.y);
  if (much <= 0.0) { return vec3<f32>(0.0); }
  return sunSpectrum(vec3<f32>(0.72, 0.84, 1.0)) * much * textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(6371.12, max(uni.u[7].y, -0.01)), 0.0).rgb;
}
/** The face alone, for the full-size picture: in the half-size one its edge would be steps. dotWide: how wide a dot of the picture is, as an angle. */
fn sunFace(rd: vec3<f32>, dotWide: f32) -> vec3<f32> {
  let soft = max(0.00036, dotWide * 0.6);
  return sunGlare(rd, 1.0 - smoothstep(0.00515 - soft, 0.00515 + soft, length(rd - uni.u[7].xyz)), 0.0);
}
fn sunGlow(rd: vec3<f32>) -> vec3<f32> { return sunGlare(rd, 0.0, pow(clamp(dot(rd, uni.u[7].xyz), 1e-4, 1.0), 480.0) * 0.18); }
`;

/** What everything that sends a ray through the clouds stands on: the sky's numbers and maps, the droplets, and the cloud itself. */
export const rayHeadWgsl = (form: CloudForm) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var detailTex: texture_3d<f32>;
@group(0) @binding(4) var fluidTex: texture_3d<f32>;
@group(0) @binding(5) var weatherTex: texture_2d<f32>;
@group(0) @binding(6) var transLutTex: texture_2d<f32>;
@group(0) @binding(7) var skyViewLutTex: texture_2d<f32>;
@group(0) @binding(8) var beerShadowTex: texture_2d<f32>;
@group(0) @binding(9) var linWrapSampler: sampler;
@group(0) @binding(10) var linClampSampler: sampler;
@group(0) @binding(11) var skyViewSampler: sampler;

const PI: f32 = 3.14159265359;
const R_EARTH: f32 = 6371000.0;
const CLOUD_BOT: f32 = 1800.0;
const CLOUD_TOP: f32 = 5400.0;
${CLOUD_LIGHT_WGSL}

fn remap(val: f32, lo: f32, hi: f32, outLo: f32, outHi: f32) -> f32 {
  return clamp(outLo + ((val - lo) / max(hi - lo, 1e-4)) * (outHi - outLo), outLo, outHi);
}

fn ignNoise(pix: vec2<f32>, frameIdx: f32) -> f32 {
  let m = vec2<f32>(pix.x + frameIdx * 5.588238, pix.y + frameIdx * 5.588238);
  return fract(52.9829189 * fract(dot(m, vec2<f32>(0.06711056, 0.00583715))));
}

fn skyViewUV(rd: vec3<f32>) -> vec2<f32> {
  let elev = asin(clamp(rd.y, -1.0, 1.0));
  let azim = atan2(rd.x, rd.z);
  let u = fract(azim / (2.0 * PI) + 0.5);
  let signE = select(-1.0, 1.0, elev >= 0.0);
  let vRaw = 0.5 + 0.5 * signE * sqrt(max(0.0, abs(elev) / (PI * 0.5)));
  let skyH = max(f32(textureDimensions(skyViewLutTex).y), 2.0);
  let v = clamp((vRaw * (skyH - 1.0) + 0.5) / skyH, 0.5 / skyH, (skyH - 0.5) / skyH);
  return vec2<f32>(u, v);
}

fn hgDrainePhase(cosTheta: f32, gScale: f32) -> f32 {
  let c = clamp(cosTheta, -1.0, 1.0);
  let gHG = clamp(0.86 * gScale, 0.0, 0.92);
  let gD = clamp(0.575 * gScale, 0.0, 0.88);
  let alphaD = mix(0.25, 4.2, clamp(gScale, 0.0, 1.0));
  let dHG = max(1e-5, 1.0 + gHG * gHG - 2.0 * gHG * c);
  let pHG = ((1.0 - gHG * gHG) / (4.0 * PI)) / pow(dHG, 1.5);
  let dD = max(1e-5, 1.0 + gD * gD - 2.0 * gD * c);
  let normD = 1.0 + alphaD * ((1.0 + 2.0 * gD * gD) / 3.0);
  let pD = (((1.0 - gD * gD) / (4.0 * PI)) / pow(dD, 1.5)) * ((1.0 + alphaD * c * c) / max(1e-5, normD));
  return mix(pHG, pD, 0.48);
}

fn hgPhaseNorm(cosTheta: f32, g: f32) -> f32 {
  let c = clamp(cosTheta, -1.0, 1.0);
  let g2 = g * g;
  return (1.0 - g2) / pow(max(1e-4, 1.0 + g2 - 2.0 * g * c), 1.5);
}

fn intersectShell(ro: vec3<f32>, rd: vec3<f32>, radius: f32) -> vec2<f32> {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2<f32>(-1.0, -1.0); }
  let sq = sqrt(max(disc, 0.0));
  return vec2<f32>(-b - sq, -b + sq);
}

${form.body}

${SUN_WGSL}`;

const cloudRaymarchWgsl = (form: CloudForm) => /* wgsl */ `${rayHeadWgsl(form)}
struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

@fragment
fn fsMain(in: VSOut) -> @location(0) vec4<f32> {
  let fullRes = extra.e[0].xy;
  let bayerOff = extra.e[1].xy;
  let frameIdx = uni.u[0].w;
  let tilePix = floor(in.pos.xy);
  let fullPix = tilePix * 2.0 + bayerOff + vec2<f32>(0.5, 0.5);
  let uv = clamp(fullPix / fullRes, vec2<f32>(0.0), vec2<f32>(1.0));
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);

  let forward = uni.u[1].xyz;
  let tanHalfFov = uni.u[1].w;
  let right = uni.u[2].xyz;
  let aspect = uni.u[2].w;
  let up = uni.u[3].xyz;
  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, sunDir.y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let solarSpectrum = sunSpectrum(vec3<f32>(0.68, 0.82, 1.0));

  let rd = normalize(forward + right * (ndc.x * aspect * tanHalfFov) + up * (ndc.y * tanHalfFov));
  let skyRd = normalize(vec3<f32>(rd.x, max(rd.y, 0.004), rd.z));
  let skyCol = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(skyRd), 0.0).rgb, vec3<f32>(0.0));
  let sunDisc = sunGlow(rd);

  if (rd.y <= 0.012) {
    return vec4<f32>(skyCol + sunDisc, 1.0);
  }

  let obsAltM = extra.e[13].w;
  let ro = vec3<f32>(0.0, R_EARTH + obsAltM, 0.0);
  let hitBot = intersectShell(ro, rd, R_EARTH + CLOUD_BOT);
  let hitTop = intersectShell(ro, rd, R_EARTH + ${form.top});
  let tStart = max(0.0, hitBot.y);
  let tEnd = min(68000.0, max(tStart + 1.0, hitTop.y));

  let maxSteps = clamp(i32(uni.u[14].w), 28, 128);
  let zenithFine = mix(38.0, 22.0, smoothstep(0.30, 0.80, abs(rd.y)));
  let initStep = clamp(zenithFine + max(0.0, tStart - 2200.0) * 0.012, 16.0, 460.0);
  let jitter = ignNoise(fullPix, frameIdx % 8.0);
  var dist = tStart + initStep * jitter;

  var accumLight = vec3<f32>(0.0);
  var transmittance = 1.0;
  let cosTheta = dot(rd, sunDir);
  let tSunGround = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.05, max(sunDir.y, 0.01)), 0.0).rgb;
  let p0 = min(hgDrainePhase(cosTheta, 1.0) * (4.0 * PI), 9.0) + 0.24 * min(hgPhaseNorm(cosTheta, 0.88), 16.0);
  let p1 = min(hgDrainePhase(cosTheta, 0.5) * (4.0 * PI), 9.0);
  let zenithSkyCol = textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(vec3<f32>(0.0, 1.0, 0.0)), 0.0).rgb;
  let horizSkyCol = textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(sunDir.x * 0.35, 0.055, sunDir.z * 0.35))), 0.0).rgb;

  var weightedDist = 0.0;
  var weightSum = 0.0;
  var fineSteps: i32 = 0;

  if (tEnd > tStart + 1.0 && tStart <= 66000.0) {
${form.walk}
  }

  let avgDist = select(tStart, weightedDist / max(weightSum, 1e-4), weightSum > 1e-4);
  let horizVis = smoothstep(0.012, 0.068, rd.y);
  let effTrans = mix(1.0, transmittance, horizVis);
  let aerialTrans = exp(-avgDist * ${form.haze});
  let cloudLit = mix(skyCol * (1.0 - effTrans), accumLight * horizVis, aerialTrans);

${form.veil}

  let finalHdr = (skyCol * effTrans + sunDisc * effTrans + cloudLit) * cirrusTrans + cirrusHdr;
  return vec4<f32>(max(finalHdr, vec3<f32>(0.0)), effTrans * cirrusTrans);
}
`;

export const CLOUD_RAYMARCH_WGSL = cloudRaymarchWgsl(TOWERS_FORM);
/** The same for `clouds: "domes"`. */
export const DOMES_RAYMARCH_WGSL = cloudRaymarchWgsl(DOMES_FORM);

export const TEMPORAL_RESOLVE_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var currTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linClampSampler: sampler;
@group(0) @binding(5) var transLutTex: texture_2d<f32>;

${SUN_WGSL}
struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

fn rgbToYcocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn ycocgToRgb(yc: vec3<f32>) -> vec3<f32> {
  let tmp = yc.x - yc.z;
  return max(vec3<f32>(tmp + yc.y, yc.x + yc.z, tmp - yc.y), vec3<f32>(0.0));
}

/** history: what the next frame builds on. picture: what is seen, with the sun's face put in where the clouds leave it. */
struct Out { @location(0) history: vec4<f32>, @location(1) picture: vec4<f32>, };

@fragment
fn fsMain(in: VSOut) -> Out {
  let uv = floor(in.pos.xy) + 0.5;
  let ndc = vec2<f32>(uv.x / extra.e[0].x * 2.0 - 1.0, 1.0 - uv.y / extra.e[0].y * 2.0);
  let rd = normalize(uni.u[1].xyz + uni.u[2].xyz * (ndc.x * uni.u[2].w * uni.u[1].w) + uni.u[3].xyz * (ndc.y * uni.u[1].w));
  let sky = gathered(in);
  return Out(sky, vec4<f32>(sky.rgb + sunFace(rd, 2.0 * uni.u[1].w / extra.e[0].y) * sky.a, sky.a));
}

fn gathered(in: VSOut) -> vec4<f32> {
  let fullDims = extra.e[0].xy;
  let halfDims = extra.e[0].zw;
  let bayerX = i32(extra.e[1].x);
  let bayerY = i32(extra.e[1].y);
  let framesSinceReset = extra.e[1].z;

  let fullPix = vec2<i32>(floor(in.pos.xy));
  let uv = (vec2<f32>(fullPix) + 0.5) / fullDims;
  let isCurrentSample = ((fullPix.x & 1) == bayerX) && ((fullPix.y & 1) == bayerY);
  let tileCoord = clamp(fullPix / vec2<i32>(2, 2), vec2<i32>(0, 0), vec2<i32>(halfDims) - vec2<i32>(1, 1));
  let currExact = textureLoad(currTex, tileCoord, 0);
  let subUv = clamp(((vec2<f32>(fullPix) - vec2<f32>(f32(bayerX), f32(bayerY))) * 0.5 + 0.5) / halfDims, vec2<f32>(0.0), vec2<f32>(1.0));
  let currInterp = textureSampleLevel(currTex, linClampSampler, subUv, 0.0);
  let freshColor = select(currInterp.rgb, currExact.rgb, isCurrentSample);
  let freshVis = select(currInterp.a, currExact.a, isCurrentSample);

  if (uni.u[3].w > 0.5 || framesSinceReset < 0.5) {
    return vec4<f32>(freshColor, freshVis);
  }

  let maxTile = vec2<i32>(halfDims) - vec2<i32>(1, 1);
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var visMin = 1.0;
  var visMax = 0.0;
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let s = textureLoad(currTex, clamp(tileCoord + vec2<i32>(ox, oy), vec2<i32>(0, 0), maxTile), 0);
      let y = rgbToYcocg(s.rgb);
      m1 += y;
      m2 += y * y;
      visMin = min(visMin, s.a);
      visMax = max(visMax, s.a);
    }
  }

  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let rd = normalize(uni.u[1].xyz + uni.u[2].xyz * (ndc.x * uni.u[2].w * uni.u[1].w) + uni.u[3].xyz * (ndc.y * uni.u[1].w));
  let pz = dot(rd, uni.u[4].xyz);
  if (pz <= 0.05) { return vec4<f32>(freshColor, freshVis); }
  let prevNdcX = dot(rd, uni.u[5].xyz) / (pz * uni.u[5].w * uni.u[4].w);
  let prevNdcY = dot(rd, uni.u[6].xyz) / (pz * uni.u[4].w);
  let prevUv = vec2<f32>(prevNdcX * 0.5 + 0.5, 0.5 - prevNdcY * 0.5);
  if (any(prevUv < vec2<f32>(0.0)) || any(prevUv > vec2<f32>(1.0))) { return vec4<f32>(freshColor, freshVis); }

  let mu = m1 / 9.0;
  let sigma = sqrt(max(vec3<f32>(0.0), m2 / 9.0 - mu * mu));
  let rad = select(1.85, 1.45, isCurrentSample);
  let hist = textureSampleLevel(historyTex, linClampSampler, prevUv, 0.0);
  let histClamped = ycocgToRgb(clamp(rgbToYcocg(hist.rgb), mu - sigma * rad, mu + sigma * rad));
  let blend = select(uni.u[6].w, 0.65, isCurrentSample);
  return vec4<f32>(mix(freshColor, histClamped, blend), clamp(mix(freshVis, hist.a, blend), visMin, visMax));
}
`;

/** Which quarter of the picture's dots a frame draws. */

export function getBayerOffset2x2(frameIndex: number): [number, number] {
  const idx = ((Math.floor(frameIndex) % 4) + 4) % 4;
  if (idx === 0) return [0, 0];
  if (idx === 1) return [1, 1];
  if (idx === 2) return [1, 0];
  return [0, 1];
}

/** How a droplet throws light about (the shaders' own sum, for tests and tools). */

export function evaluateHGDraine(cosTheta: number, dropletDiameterUm = 14): number {
  const d = clampRange(dropletDiameterUm, 5, 50);
  const c = clampRange(cosTheta, -1, 1);
  const gHG = Math.exp(-0.0990567 / (d - 1.67154));
  const gD = Math.exp(-2.20679 / (d + 3.91029) - 0.428934);
  const alphaD = Math.exp(3.62489 - 8.29288 / (d + 5.52825));
  const wD = clamp01(Math.exp(-0.599085 / (d - 0.641583) - 0.665888));

  const denomHG = Math.max(1e-5, 1 + gHG * gHG - 2 * gHG * c);
  const hg = ((1 - gHG * gHG) / (4 * Math.PI)) / Math.pow(denomHG, 1.5);
  const denomD = Math.max(1e-5, 1 + gD * gD - 2 * gD * c);
  const draineNorm = 1 + alphaD * ((1 + 2 * gD * gD) / 3);
  const draine = (((1 - gD * gD) / (4 * Math.PI)) / Math.pow(denomD, 1.5)) * ((1 + alphaD * c * c) / Math.max(1e-5, draineNorm));
  return Math.max(0, wD * draine + (1 - wD) * hg);
}
