// Each ray's way through the clouds: half as wide and high as the picture, another quarter of its dots every frame. From Tripmosphere, an earlier project by the same author.

import { TILE } from "./hidden.ts";
import { DOMES_FORM } from "../forms/domes.ts";
import { CLOUD_LIGHT_WGSL, type CloudForm } from "../forms/form.ts";
import { EXTRA_LONG, KIND_WGSL } from "../forms/kind.ts";
import { TOWERS_FORM } from "../forms/towers.ts";
import { clamp01, clampRange } from "../num.ts";
import { HAZE_TAU_WGSL, NUM, SUN_AT_PLACE_WGSL, SUN_WIDE } from "./numbers.ts";
import { RAIN_AND_FLASH_WGSL } from "./rain.ts";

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

/** Domes sun glare + moon face: reads trueSun (never follows key light onto the moon), applies eyeGain*sunOver, and draws the procedural lunar disc. */
const DOMES_SUN_WGSL = /* wgsl */ `const RG_KM: f32 = 6371.0;
const RT_KM: f32 = 6471.0;
const SUN_R_RAD: f32 = ${SUN_WIDE};

fn transmittanceUV(rKm: f32, mu: f32) -> vec2<f32> {
  let r = clamp(rKm, RG_KM, RT_KM);
  let m = clamp(mu, -1.0, 1.0);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = sqrt(max(0.0, r * r - RG_KM * RG_KM));
  let disc = r * r * (m * m - 1.0) + RT_KM * RT_KM;
  let d = max(0.0, -r * m + sqrt(max(0.0, disc)));
  return vec2<f32>(clamp((d - (RT_KM - r)) / max(rho + H - (RT_KM - r), 1e-5), 0.0, 1.0), clamp(rho / max(H, 1e-5), 0.0, 1.0));
}

fn trueSunDir() -> vec3<f32> {
  let s = ${NUM.trueSun};
  return select(uni.u[7].xyz, s, dot(s, s) > 0.25);
}

fn sunSpectrum(night: vec3<f32>) -> vec3<f32> {
  let isNight = uni.u[15].x;
  let ts = trueSunDir();
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, ts.y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let sunMean = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
  let day = mix(vec3<f32>(1.0, 0.995, 0.985), mix(vec3<f32>(1.0), uni.u[8].xyz / sunMean, 0.62), lowSun);
  return select(day, night, isNight > 0.5);
}

fn sunGlare(rd: vec3<f32>, face: f32, glow: f32) -> vec3<f32> {
  let ts = trueSunDir();
  let upGate = select(1.0, smoothstep(-0.025, -0.004, ts.y), ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0);
  let much = (face * 3.8 + glow * 0.6) * extra.e[7].z * extra.e[9].x * smoothstep(-0.012, 0.015, rd.y) * upGate;
  if (much <= 0.0) { return vec3<f32>(0.0); }
  let eyeGain = select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
  let over = select(vec3<f32>(1.0), ${NUM.sunOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0);
  return sunSpectrum(vec3<f32>(0.72, 0.84, 1.0)) * over * (much * eyeGain) * textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(6371.12, max(ts.y, -0.01)), 0.0).rgb;
}

fn sunFace(rd: vec3<f32>, dotWide: f32) -> vec3<f32> {
  let soft = max(0.00036, dotWide * 0.6);
  return sunGlare(rd, 1.0 - smoothstep(0.00515 - soft, 0.00515 + soft, length(rd - trueSunDir())), 0.0);
}
fn sunGlow(rd: vec3<f32>) -> vec3<f32> { return sunGlare(rd, 0.0, pow(clamp(dot(rd, trueSunDir()), 1e-4, 1.0), 480.0) * 0.18); }
`;

const MOON_FACE_WGSL = /* wgsl */ `
fn moonAlbedo(n: vec3<f32>) -> f32 {
  // Ten procedural lunar maria spots in lunar-disc coordinates (x right, y up on the facing hemisphere).
  let p = n.xy;
  var dark = 0.0;
  dark += 0.34 * exp(-dot(p - vec2<f32>(-0.28,  0.18), p - vec2<f32>(-0.28,  0.18)) / 0.095);
  dark += 0.30 * exp(-dot(p - vec2<f32>(-0.42, -0.08), p - vec2<f32>(-0.42, -0.08)) / 0.080);
  dark += 0.28 * exp(-dot(p - vec2<f32>( 0.14,  0.22), p - vec2<f32>( 0.14,  0.22)) / 0.055);
  dark += 0.32 * exp(-dot(p - vec2<f32>( 0.36,  0.06), p - vec2<f32>( 0.36,  0.06)) / 0.050);
  dark += 0.26 * exp(-dot(p - vec2<f32>( 0.22, -0.14), p - vec2<f32>( 0.22, -0.14)) / 0.048);
  dark += 0.22 * exp(-dot(p - vec2<f32>( 0.56, -0.10), p - vec2<f32>( 0.56, -0.10)) / 0.025);
  dark += 0.25 * exp(-dot(p - vec2<f32>(-0.10, -0.26), p - vec2<f32>(-0.10, -0.26)) / 0.040);
  dark += 0.20 * exp(-dot(p - vec2<f32>(-0.18,  0.46), p - vec2<f32>(-0.18,  0.46)) / 0.032);
  dark += 0.18 * exp(-dot(p - vec2<f32>( 0.02,  0.02), p - vec2<f32>( 0.02,  0.02)) / 0.030);
  dark += 0.22 * exp(-dot(p - vec2<f32>(-0.52, -0.30), p - vec2<f32>(-0.52, -0.30)) / 0.035);
  let grain = 0.06 * sin(p.x * 17.0 + p.y * 11.0) * cos(p.x * 13.0 - p.y * 19.0);
  return clamp(1.0 - dark * 0.85 + grain, 0.42, 1.0);
}

fn moonFace(rd: vec3<f32>, eyeHigh: f32, dotWide: f32) -> vec3<f32> {
  let mSize = ${NUM.moonSize};
  if (mSize <= 0.0) { return vec3<f32>(0.0); }
  let moonDir = ${NUM.moonDir};
  if (dot(moonDir, moonDir) < 0.25 || moonDir.y < -0.04) { return vec3<f32>(0.0); }
  let rMoon = 0.00452 * mSize;
  let eyeGain = select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
  let rKm = RG_KM + max(0.05, eyeHigh * 0.001);
  let sHoriz = RG_KM / rKm;
  let horizEdge = -sqrt(max(1.0 - sHoriz * sHoriz, 0.0));
  let mSeen = smoothstep(-sHoriz * SUN_R_RAD, sHoriz * SUN_R_RAD, moonDir.y - horizEdge) * smoothstep(-0.012, 0.015, rd.y);
  if (mSeen <= 0.0) { return vec3<f32>(0.0); }
  let tMoon = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(rKm, max(moonDir.y, horizEdge)), 0.0).rgb * mSeen;
  let cosA = dot(rd, moonDir);
  var out = ${NUM.moonOver} * extra.e[7].z * eyeGain * tMoon * (pow(clamp(cosA, 0.0, 1.0), 320.0) * 1.4 + pow(clamp(cosA, 0.0, 1.0), 40.0) * 0.04);
  let dist = length(rd - moonDir);
  let aa = max(dotWide * 0.65, 0.00025);
  if (dist >= rMoon + aa * 2.0) { return out; }
  let refUp = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(moonDir.y) > 0.96);
  let mRight = normalize(cross(refUp, moonDir));
  let mUp = cross(moonDir, mRight);
  let off = vec2<f32>(dot(rd - moonDir, mRight), dot(rd - moonDir, mUp)) / rMoon;
  let r2 = dot(off, off);
  let edge = 1.0 - smoothstep(1.0 - aa / rMoon, 1.0 + aa / rMoon, sqrt(r2));
  if (edge <= 0.0) { return out; }
  let nz = sqrt(max(1.0 - r2, 0.0));
  let nWorld = normalize(-moonDir * nz + mRight * off.x + mUp * off.y);
  let ts = trueSunDir();
  let lit = smoothstep(-0.02, 0.15, dot(nWorld, ts));
  let albedo = moonAlbedo(vec3<f32>(off.x, off.y, nz));
  let eSun = extra.e[7].z;
  let tint = select(vec3<f32>(1.0), ${NUM.sunOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0);
  let face = (0.039 * eSun * albedo * lit + 0.0001 * 0.039 * eSun) * vec3<f32>(1.03, 1.0, 0.94) * tint * tMoon;
  let shown = (eyeGain * face) / (1.0 + eyeGain * 0.039 * eSun / 2.2);
  return out + shown * edge;
}
`;

/** What of the sun's face is seen through so much open sky: droplets spread it long before they hold its light back. extra.e[9].y: 1 where sheets of them lie before it, 0 on a fair day. */
export const SUN_THROUGH_WGSL = /* wgsl */ `fn sunThrough(open: f32) -> f32 { return open * mix(1.0, smoothstep(0.22, 0.94, open), extra.e[9].y); }
`;

/** What everything that sends a ray through the clouds stands on: the sky's numbers and maps, the droplets, and the cloud itself. */
export const rayHeadWgsl = (form: CloudForm) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${form.base ? EXTRA_LONG : 20}>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var detailTex: texture_3d<f32>;
@group(0) @binding(4) var ${form.volume ?? "fluidTex"}: texture_3d<f32>;
@group(0) @binding(5) var weatherTex: texture_2d<f32>;
@group(0) @binding(6) var transLutTex: texture_2d<f32>;
@group(0) @binding(7) var skyViewLutTex: texture_2d<f32>;
@group(0) @binding(8) var ${form.base ? "lowWayTex: texture_3d<f32>" : "beerShadowTex: texture_2d<f32>"};
@group(0) @binding(9) var linWrapSampler: sampler;
@group(0) @binding(10) var linClampSampler: sampler;
@group(0) @binding(11) var skyViewSampler: sampler;${form.spans ? `
@group(0) @binding(15) var heapTex: texture_3d<f32>;
@group(0) @binding(16) var anvilTex: texture_2d<f32>;
@group(0) @binding(17) var stormWayTex: texture_3d<f32>;` : ""}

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

${form.base ? DOMES_SUN_WGSL : SUN_WGSL}${form.base ? `\n${SUN_AT_PLACE_WGSL}\n${HAZE_TAU_WGSL}` : ""}`;

/** What is not looked at anew, for something stands before it: `far` says so (hidden.ts). */
const LEFT = "-3.0";

const cloudRaymarchWgsl = (form: CloudForm, hides = false) => /* wgsl */ `${rayHeadWgsl(form)}${hides ? `
@group(0) @binding(12) var hiddenTex: texture_2d<f32>;` : ""}
struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

/** light: with how much of the sky comes through. far: how many km off what is seen there is, and whether that is a cloud below the ice (1) or not (0). */
struct Found { @location(0) light: vec4<f32>, @location(1) far: vec2<f32>, };

@fragment
fn fsMain(in: VSOut) -> Found {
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
  let skyCol = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(skyRd), 0.0).rgb, vec3<f32>(0.0))${form.base ? ` * mix(1.0, mix(0.04, 1.0, exp(min(rd.y, 0.0) * 55.0)), max(${NUM.duskW}, ${NUM.moonShare}))` : ""};
  let sunDisc = sunGlow(rd);

${form.grey ? `  let shadedAir = airUnder(skyCol, textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(vec3<f32>(0.0, 1.0, 0.0)), 0.0).rgb,
    solarSpectrum * sunIllum * textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.05, max(sunDir.y, 0.01)), 0.0).rgb, 0.0, rd);
  let shutOff = ${form.grey};
` : ""}  if (rd.y <= ${form.fades?.[0] ?? "0.012"}) {
    return Found(${form.grey ? "vec4<f32>(mix(skyCol + sunDisc, shadedAir, shutOff), 1.0 - shutOff)" : "vec4<f32>(skyCol + sunDisc, 1.0)"}, vec2<f32>(60.0, 0.0));
  }

${hides ? `  if (extra.e[16].w > 0.5 && textureLoad(hiddenTex, vec2<i32>(fullPix) / ${TILE}, 0).r > 0.5) {
    // (Not where it comes in at the picture's edge: there is no light of before to keep.)
    let w = rd * 6000.0 + extra.e[15].xyz;
    let a = dot(w, uni.u[4].xyz);
    let n = vec2<f32>(dot(w, uni.u[5].xyz) / (uni.u[5].w * uni.u[4].w), dot(w, uni.u[6].xyz) / uni.u[4].w);
    if (a > 0.0 && max(abs(n.x), abs(n.y)) < a * 0.99) { return Found(vec4<f32>(0.0), vec2<f32>(${LEFT}, 0.0)); }
  }
` : ""}  let obsAltM = extra.e[13].w;
  let ro = vec3<f32>(0.0, R_EARTH + obsAltM, 0.0);
  let hitBot = intersectShell(ro, rd, R_EARTH + ${form.base ?? "CLOUD_BOT"});
  let hitTop = intersectShell(ro, rd, R_EARTH + ${form.top});
  let tStart = max(0.0, hitBot.y);
${form.spans ? "  let storms = stormSpan(obsAltM, rd);\n  let tEnd = min(68000.0, max(tStart + 1.0, max(hitTop.y, storms.y)));" : "  let tEnd = min(68000.0, max(tStart + 1.0, hitTop.y));"}

  let maxSteps = clamp(i32(uni.u[14].w), 28, 128);
  let zenithFine = mix(38.0, 22.0, smoothstep(0.30, 0.80, abs(rd.y)));
  let initStep = clamp(zenithFine + max(0.0, tStart - 2200.0) * 0.012, 16.0, 460.0);
  // (Another start each time this dot has its turn, and never the same few again: or the grain would stay.)
  let jitter = fract(ignNoise(fullPix, 0.0) + floor(frameIdx * 0.25) * 0.61803399);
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

${form.grey ? "  accumLight = slate(accumLight, shutOff, sunDir.y);\n" : ""}  let avgDist = select(tStart, weightedDist / max(weightSum, 1e-4), weightSum > 1e-4);
  let horizVis = smoothstep(${form.fades?.join(", ") ?? "0.012, 0.068"}, rd.y)${form.grey ? ` * mix(1.0, smoothstep(46000.0, 24000.0, tStart), ${form.grey})` : ""};
${form.grey ? `  // (Nor does one see through it far off: what the walk has left open there is the same air.)
  let leaks = transmittance * shutOff * smoothstep(6000.0, 18000.0, tStart);
` : ""}  ${form.sheets ? "var" : "let"} effTrans = mix(${form.grey ? "1.0 - shutOff" : "1.0"}, transmittance${form.grey ? " - leaks" : ""}, horizVis);
  let aerialTrans = exp(-avgDist * ${form.haze}${form.grey ? ` * select(1.0 + 1.5 * ${form.grey}, 1.0, ${NUM.hazeGiven} > 0.5)` : ""}${form.base ? ` - hazeTau(obsAltM * 0.001, (obsAltM + rd.y * avgDist + (1.0 - rd.y * rd.y) * avgDist * avgDist / (2.0 * R_EARTH)) * 0.001, avgDist * 0.001)` : ""});
  ${form.sheets ? "var" : "let"} cloudLit = mix(${form.grey ? "shadedAir" : "skyCol"} * (1.0 - effTrans), accumLight * horizVis${form.grey ? " + shadedAir * (shutOff * (1.0 - horizVis) + leaks * horizVis)" : ""}, aerialTrans);

${form.veil}

  let finalHdr = (skyCol * effTrans + sunDisc * effTrans + cloudLit) * cirrusTrans + cirrusHdr;
  let solid = weightSum > 0.03;
  return Found(vec4<f32>(max(finalHdr, vec3<f32>(0.0)), effTrans * cirrusTrans), ${form.sheets ? "select(vec2<f32>(select(9.2 / max(rd.y, 0.03), avgDist * 0.001, solid), select(0.0, 1.0, solid)), vec2<f32>(midFar * 0.001, 1.0), !solid && midSeen > 0.12)" : "vec2<f32>(select(9.2 / max(rd.y, 0.03), avgDist * 0.001, solid), select(0.0, 1.0, solid))"});
}
`;

export const CLOUD_RAYMARCH_WGSL = /* @__PURE__ */ cloudRaymarchWgsl(TOWERS_FORM);
/** The same for `clouds: "domes"`. */
export const DOMES_RAYMARCH_WGSL = /* @__PURE__ */ cloudRaymarchWgsl(DOMES_FORM, true);

/** Bilateral 4-tap upsample of quarter-res shaftA (rhoA.rgb, dA km) guided by smooth full-res distance dKm. */
export const SHAFTS_UPSAMPLE_WGSL = /* wgsl */ `
fn smoothFarKm(scrUv: vec2<f32>, fallbackKm: f32) -> f32 {
  let dims = vec2<f32>(textureDimensions(farTex));
  let pos = scrUv * dims - 0.5;
  let base = vec2<i32>(floor(pos));
  let f = clamp(pos - vec2<f32>(base), vec2<f32>(0.0), vec2<f32>(1.0));
  let last = vec2<i32>(dims) - 1;
  let wantCloud = fallbackKm < 90.0;
  var sum = 0.0;
  var wSum = 0.0;
  for (var i = 0; i < 4; i++) {
    let ox = i & 1;
    let oy = i >> 1;
    let q = clamp(base + vec2<i32>(ox, oy), vec2<i32>(0), last);
    let d = textureLoad(farTex, q, 0);
    if (d.x <= 0.0) { continue; }
    let bw = select(1.0 - f.x, f.x, ox == 1) * select(1.0 - f.y, f.y, oy == 1);
    let matchW = select(1.0, select(0.05, 1.0, d.x < 90.0), wantCloud);
    let w = bw * matchW;
    sum += d.x * w;
    wSum += w;
  }
  return max(select(fallbackKm, sum / wSum, wSum > 1e-4), 0.05);
}

fn sampleRhoA(uv: vec2<f32>, dKm: f32, fallbackB: vec3<f32>) -> vec3<f32> {
  let dims = vec2<f32>(textureDimensions(shaftATex));
  let pos = uv * dims - 0.5;
  let base = vec2<i32>(floor(pos));
  let f = clamp(pos - vec2<f32>(base), vec2<f32>(0.0), vec2<f32>(1.0));
  let last = vec2<i32>(dims) - 1;
  let dSafe = max(dKm, 0.05);
  var sum = vec3<f32>(0.0);
  var wSum = 0.0;
  var best = fallbackB;
  var bestDiff = 1e9;
  for (var i = 0; i < 4; i++) {
    let ox = i & 1;
    let oy = i >> 1;
    let q = clamp(base + vec2<i32>(ox, oy), vec2<i32>(0), last);
    let s = textureLoad(shaftATex, q, 0);
    let bw = select(1.0 - f.x, f.x, ox == 1) * select(1.0 - f.y, f.y, oy == 1);
    let diff = abs(log(max(s.a, 0.05) / dSafe));
    if (diff < bestDiff) { bestDiff = diff; best = s.rgb; }
    let w = bw / (0.02 + diff);
    sum += s.rgb * w;
    wSum += w;
  }
  return select(best, sum / wSum, wSum > 0.25);
}
`;

const resolveWgsl = (hides: boolean) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${hides ? EXTRA_LONG : 20}>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var currTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linClampSampler: sampler;
@group(0) @binding(5) var transLutTex: texture_2d<f32>;
@group(0) @binding(6) var farTex: texture_2d<f32>;
@group(0) @binding(7) var ageTex: texture_2d<f32>;${hides ? `
@group(0) @binding(8) var skyViewLutTex: texture_2d<f32>;
@group(0) @binding(9) var skyViewSampler: sampler;
@group(0) @binding(10) var shaftATex: texture_2d<f32>;
@group(0) @binding(11) var shaftBTex: texture_2d<f32>;` : ""}

${hides ? DOMES_SUN_WGSL : SUN_WGSL}${hides ? MOON_FACE_WGSL : ""}${hides ? `
fn skyViewUV(rd: vec3<f32>) -> vec2<f32> {
  let elev = asin(clamp(rd.y, -1.0, 1.0));
  let azim = atan2(rd.x, rd.z);
  let u = fract(azim / 6.2831853 + 0.5);
  let signE = select(-1.0, 1.0, elev >= 0.0);
  let vRaw = 0.5 + 0.5 * signE * sqrt(max(0.0, abs(elev) / 1.5707963));
  let skyH = max(f32(textureDimensions(skyViewLutTex).y), 2.0);
  let v = clamp((vRaw * (skyH - 1.0) + 0.5) / skyH, 0.5 / skyH, (skyH - 0.5) / skyH);
  return vec2<f32>(u, v);
}
${HAZE_TAU_WGSL}${SHAFTS_UPSAMPLE_WGSL}${RAIN_AND_FLASH_WGSL}` : ""}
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

${hides ? "// (A ray ends where 0.025 of what is behind still comes through: that is as good as nothing, but not of the sun's face.)\n" : ""}${hides ? SUN_THROUGH_WGSL : ""}/** history: what the next frame builds on, and age: of how many rays of its own a dot is made. picture: what is seen, with the sun's face put in where the clouds leave it. */
struct Out { @location(0) history: vec4<f32>, @location(1) picture: vec4<f32>, @location(2) age: f32, };
struct Gathered { sky: vec4<f32>, age: f32${hides ? ", far: f32" : ""} };

@fragment
fn fsMain(in: VSOut) -> Out {
  let uv = floor(in.pos.xy) + 0.5;
  let ndc = vec2<f32>(uv.x / extra.e[0].x * 2.0 - 1.0, 1.0 - uv.y / extra.e[0].y * 2.0);
  let rd = normalize(uni.u[1].xyz + uni.u[2].xyz * (ndc.x * uni.u[2].w * uni.u[1].w) + uni.u[3].xyz * (ndc.y * uni.u[1].w));
  let got = gathered(vec2<i32>(floor(in.pos.xy)), rd);
  let grain = fract(52.9829189 * fract(dot(uv + 5.588238 * f32(u32(extra.e[1].z) % 64u), vec2<f32>(0.06711056, 0.00583715))));
  let held = vec4<f32>(half(got.sky.r, grain), half(got.sky.g, grain), half(got.sky.b, grain), half(got.sky.a, grain));
  ${hides ? `let dotWide = 2.0 * uni.u[1].w / extra.e[0].y;
  var baseRgb = got.sky.rgb;
  let shaftOn = ${NUM.shafts};
  var rainLit = 0.0;
  if (shaftOn > 0.0) {
    let gloom = ${KIND_WGSL.gloom};
    if (gloom < 0.999) {
      let scrUv = uv / extra.e[0].xy;
      let shaftB = textureSampleLevel(shaftBTex, linClampSampler, scrUv, 0.0);
      let rhoB = shaftB.rgb;
      rainLit = shaftB.a * shaftOn;
      let dKm = smoothFarKm(scrUv, max(got.far, 0.05));
      let rhoA = sampleRhoA(scrUv, dKm, rhoB);
      let skyRd = normalize(vec3<f32>(rd.x, max(rd.y, 0.004), rd.z));
      let underFade = mix(1.0, mix(0.04, 1.0, exp(min(rd.y, 0.0) * 55.0)), max(${NUM.duskW}, ${NUM.moonShare}));
      let openAir = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(skyRd), 0.0).rgb, vec3<f32>(0.0)) * (1.0 - gloom) * underFade;
      let dM = dKm * 1000.0;
      let eyeHigh = extra.e[13].w;
      let thereHigh = eyeHigh + rd.y * dM + (1.0 - rd.y * rd.y) * dM * dM / (2.0 * 6371000.0);
      let greyHaze = select(1.0 + 1.5 * gloom, 1.0, ${NUM.hazeGiven} > 0.5);
      let Ta = exp(-dM * 0.00002 * greyHaze - hazeTau(eyeHigh * 0.001, thereHigh * 0.001, dKm));
      let less = got.sky.a * (vec3<f32>(1.0) - rhoB) + (1.0 - got.sky.a) * (1.0 - Ta) * (vec3<f32>(1.0) - rhoA);
      baseRgb = max(baseRgb - openAir * less * shaftOn, vec3<f32>(0.0));
    }
  }
  let pic = vec4<f32>(baseRgb + sunFace(rd, dotWide) * sunThrough(max(got.sky.a - 0.025, 0.0) / 0.975) + moonFace(rd, extra.e[13].w, dotWide) * got.sky.a, got.sky.a);
  return Out(held, applyRainAndFlash(pic, rd, extra.e[13].w, 60000.0, dotWide, false, rainLit), got.age);` : `return Out(held, vec4<f32>(got.sky.rgb + sunFace(rd, 2.0 * uni.u[1].w / extra.e[0].y) * got.sky.a, got.sky.a), got.age);`}
}

/**
 * A number as the picture can hold it (eleven digits, of ones and noughts), as often a little more as a little less. Left to the graphics
 * card it may always be less: then a picture that is made of the one before it grows darker with every frame.
 */
fn half(v: f32, grain: f32) -> f32 {
  if (v < 1e-4) { return max(v, 0.0); }
  let step = bitcast<f32>((bitcast<u32>(v) & 0x7f800000u) - (10u << 23u));
  return floor(v / step + grain) * step;
}

/** The last picture between its dots, by Catmull and Rom's curve: a plain mean of four would blur it a little more with every frame that moves. (A sharper one than theirs overshoots.) */
fn before(at: vec2<f32>) -> vec4<f32> {
  let size = extra.e[0].xy;
  let mid = floor(at - 0.5) + 0.5;
  let f = at - mid;
  let w0 = -0.5 * f * (1.0 - f) * (1.0 - f);
  let w1 = 1.0 + f * f * (1.5 * f - 2.5);
  let w3 = -0.5 * f * f * (1.0 - f);
  let w2 = 1.0 - w0 - w1 - w3;
  let w12 = w1 + w2;
  let a = (mid - 1.0) / size;
  let b = (mid + w2 / w12) / size;
  let c = (mid + 2.0) / size;
  // (Without the four corners, which weigh next to nothing.)
  let sum = textureSampleLevel(historyTex, linClampSampler, b, 0.0) * (w12.x * w12.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(a.x, b.y), 0.0) * (w0.x * w12.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(c.x, b.y), 0.0) * (w3.x * w12.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(b.x, a.y), 0.0) * (w12.x * w0.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(b.x, c.y), 0.0) * (w12.x * w3.y);
  return sum / (w12.x * w12.y + (w0.x + w3.x) * w12.y + w12.x * (w0.y + w3.y));
}

${hides ? `/** What stands behind something keeps its light, moved to where it is now; new rays soon take its place when it comes out. */
fn kept(px: vec2<i32>, rd: vec3<f32>) -> Gathered {
  let size = extra.e[0].xy;
  let was = rd * 6000.0 + extra.e[15].xyz;
  let ahead = max(dot(was, uni.u[4].xyz), 1e-3);
  let ndc = vec2<f32>(dot(was, uni.u[5].xyz) / (ahead * uni.u[5].w * uni.u[4].w), dot(was, uni.u[6].xyz) / (ahead * uni.u[4].w));
  let at = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let age = textureLoad(ageTex, clamp(vec2<i32>(at * size), vec2<i32>(0, 0), vec2<i32>(size) - 1), 0).r;
  let eyeScale = select(1.0, ${NUM.eyeRatio}, ${NUM.eyeRatio} > 0.0);
  let histK = textureSampleLevel(historyTex, linClampSampler, at, 0.0);
  return Gathered(vec4<f32>(histK.rgb * eyeScale, histK.a), min(age, 2.0), 200.0);
}

/** What a dot begins with: its own ray, or of those round about it what was looked at (one that was left out is black). */
fn start(px: vec2<i32>, tile: vec2<i32>, most: vec2<i32>, turn: vec2<i32>, own: bool) -> vec4<f32> {
  if (own || extra.e[16].w < 0.5) {
    return textureSampleLevel(currTex, linClampSampler, clamp((vec2<f32>(px - turn) * 0.5 + 0.5) / extra.e[0].zw, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  }
  let at = vec2<f32>(px - turn) * 0.5;
  let low = vec2<i32>(floor(at));
  var sum = vec4<f32>(0.0);
  var many = 0.0;
  for (var i = 0; i < 4; i++) {
    let one = low + vec2<i32>(i & 1, i >> 1);
    let q = clamp(one, vec2<i32>(0, 0), most);
    let w = (1.0 - abs(at.x - f32(one.x))) * (1.0 - abs(at.y - f32(one.y))) * step(-2.0, textureLoad(farTex, q, 0).x);
    sum += textureLoad(currTex, q, 0) * w;
    many += w;
  }
  if (many <= 0.0) { return textureLoad(currTex, tile, 0); }
  return sum / many;
}

` : ""}/**
 * Of each four dots one has had a ray this frame. Only that one takes anything new; the others keep what they had, moved to where it is now:
 * so a dot is made of rays of its own and nothing is ever smoothed over its neighbours, but where there is no past yet.
 */
fn gathered(px: vec2<i32>, rd: vec3<f32>) -> Gathered {
  let size = extra.e[0].xy;
  let most = vec2<i32>(extra.e[0].zw) - vec2<i32>(1, 1);
  let turn = vec2<i32>(extra.e[1].xy);
  let own = all((px & vec2<i32>(1, 1)) == turn);
  let tile = clamp(px / 2, vec2<i32>(0, 0), most);
${hides ? `  let begun = Gathered(start(px, tile, most, turn, own), select(0.25, 1.0, own), max(textureLoad(farTex, tile, 0).x, 0.05));
` : `  var fresh = textureLoad(currTex, tile, 0);
  if (!own) {
    fresh = textureSampleLevel(currTex, linClampSampler, clamp((vec2<f32>(px - turn) * 0.5 + 0.5) / extra.e[0].zw, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  }
  let begun = Gathered(fresh, select(0.25, 1.0, own));
`}  if (uni.u[3].w > 0.5) { return begun; }${hides ? `
  // Well under the horizon there is only air, which has no grain.
  if (rd.y < 0.002 - 12.0 * uni.u[1].w / size.y) { return begun; }` : ""}

  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var least = vec4<f32>(1e9);
  var greatest = vec4<f32>(-1e9);
  // (Round about, the nearest cloud: a rim goes with the cloud and not with the sky behind it.)
  var far = textureLoad(farTex, tile, 0).xy;
${hides ? `  if (far.x < -2.0) { return kept(px, rd); }
  var many = 0.0;
` : ""}  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let at = clamp(tile + vec2<i32>(ox, oy), vec2<i32>(0, 0), most);
      let s = textureLoad(currTex, at, 0);
      let y = vec4<f32>(rgbToYcocg(s.rgb), s.a);
${hides ? `      // (What was not looked at counts for nothing.)
      let d = textureLoad(farTex, at, 0).xy;
      let is = step(-2.0, d.x);
      many += is;
      m1 += y.xyz * is;
      m2 += y.xyz * y.xyz * is;
      least = min(least, y + (1.0 - is) * 1e9);
      greatest = max(greatest, y - (1.0 - is) * 1e9);
      if (is > 0.0 && (d.y > far.y || (d.y == far.y && d.x < far.x))) { far = d; }` : `      m1 += y.xyz;
      m2 += y.xyz * y.xyz;
      least = min(least, y);
      greatest = max(greatest, y);
      let d = textureLoad(farTex, at, 0).xy;
      if (d.y > far.y || (d.y == far.y && d.x < far.x)) { far = d; }`}
    }
  }

  // Where that was a frame ago: the eye has gone on, and the wind has carried the cloud (and the ice above it farther).
  let was = rd * far.x * 1000.0 + select(extra.e[16].xyz, extra.e[15].xyz, far.y > 0.5);
  let ahead = dot(was, uni.u[4].xyz);
  if (ahead <= 0.0) { return begun; }
  let ndc = vec2<f32>(dot(was, uni.u[5].xyz) / (ahead * uni.u[5].w * uni.u[4].w), dot(was, uni.u[6].xyz) / (ahead * uni.u[4].w));
  let at = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * size;
  if (any(at < vec2<f32>(0.0)) || any(at > size)) { return begun; }
  let moved = length(at - (vec2<f32>(px) + 0.5));
  // (What moves is worn by it: the faster, the sooner new rays have to take its place.)
  ${hides ? `let follow = ${NUM.lightFollow};
  var age = min(textureLoad(ageTex, clamp(vec2<i32>(at), vec2<i32>(0, 0), vec2<i32>(size) - 1), 0).r, min(mix(extra.e[15].w, 2.0, follow), mix(8.0, 4.0, smoothstep(0.1, 1.0, moved))));` : "var age = min(textureLoad(ageTex, clamp(vec2<i32>(at), vec2<i32>(0, 0), vec2<i32>(size) - 1), 0).r, min(extra.e[15].w, mix(8.0, 4.0, smoothstep(0.1, 1.0, moved))));"}

  let mean = m1 / ${hides ? "many" : "9.0"};
  let spread = sqrt(max(vec3<f32>(0.0), m2 / ${hides ? "many" : "9.0"} - mean * mean));
  // What is far from all there is round about now cannot be right any more. (Standing still there is little to go wrong, and what is finer than the rays lie apart may stand out.)
  let room = mix(uni.u[6].w, 1.0, smoothstep(0.5, 6.0, moved));
  let past = before(at);
  let old = rgbToYcocg(max(past.rgb${hides ? ` * select(1.0, ${NUM.eyeRatio}, ${NUM.eyeRatio} > 0.0)` : ""}, vec3<f32>(0.0)));
  ${hides ? `let loTile = min(least.xyz, mean - spread * 1.5) - spread * room;
  let hiTile = max(greatest.xyz, mean + spread * 1.5) + spread * room;
  var lo = loTile;
  var hi = hiTile;
  if (follow > 0.0) {
    let yBegun = rgbToYcocg(begun.sky.rgb);
    let rad = max(max(greatest.xyz - mean, mean - least.xyz), spread * 1.5) + spread * room;
    lo = mix(loTile, yBegun - rad, follow);
    hi = mix(hiTile, yBegun + rad, follow);
  }
  let kept = clamp(old, lo, hi);` : "let kept = clamp(old, min(least.xyz, mean - spread * 1.5) - spread * room, max(greatest.xyz, mean + spread * 1.5) + spread * room);"}
  let open = greatest.w - least.w;
  let through = clamp(past.a, max(least.w - open * room * 0.5, 0.0), min(greatest.w + open * room * 0.5, 1.0));
  let off = length(old - kept) / max(mean.x, 1e-3);
  age *= 1.0 - 0.75 * smoothstep(0.02, 0.25, off);
  let hist = vec4<f32>(ycocgToRgb(kept), through);
  ${hides ? `let followW = follow * 0.65;
  if (age < 0.5) { return Gathered(mix(hist, begun.sky, select(mix(0.5, 0.9, follow), 0.9, own)), select(0.25, 1.0, own), far.x); }
  if (!own) {
    let outCol = select(hist, mix(hist, begun.sky, followW), follow > 0.0);
    return Gathered(outCol, age * mix(1.0, 0.97, smoothstep(0.1, 1.0, moved)), far.x);
  }
  return Gathered(mix(hist, begun.sky, max(1.0 / (age + 1.0), followW)), age + 1.0, far.x);` : `if (age < 0.5) { return Gathered(mix(hist, fresh, select(0.5, 0.9, own)), select(0.25, 1.0, own)); }
  if (!own) { return Gathered(hist, age * mix(1.0, 0.97, smoothstep(0.1, 1.0, moved))); }
  return Gathered(mix(hist, fresh, 1.0 / (age + 1.0)), age + 1.0);`}
}
`;

export const TEMPORAL_RESOLVE_WGSL = /* @__PURE__ */ resolveWgsl(false);
/** The same for `clouds: "domes"`. */
export const DOMES_RESOLVE_WGSL = /* @__PURE__ */ resolveWgsl(true);

/** Every way to go through the four dots of a square, one after the other. */
const TURNS = [0, 1, 2, 3].flatMap((a) => [0, 1, 2, 3].flatMap((b) => [0, 1, 2, 3].flatMap((c) => (new Set([a, b, c]).size === 3 ? [[a, b, c, 6 - a - b - c]] : []))));
/**
 * Which quarter of the picture's dots a frame draws: each of them once in four frames, and never for long in the same order. In step with
 * a fixed one a picture that moves by a dot a frame, a slow tilt, would show the same half of its dots each time and never draw the rest.
 */
export function getBayerOffset2x2(frameIndex: number): [number, number] {
  const frame = Math.max(0, Math.floor(frameIndex));
  let n = frame >>> 2;
  n = Math.imul(n ^ 61 ^ (n >>> 16), 9); n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15;
  const at = TURNS[(n >>> 0) % 24][frame & 3];
  return [at & 1, at >> 1];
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
