// The light the air scatters, after Hillaire (2020): three small tables that everything else reads. From Tripmosphere, an earlier project by the same author.

import { clamp01, clampRange } from "../num.ts";
import { ATMOS_CONSTANTS } from "./constants.ts";

export const ATMOS_LUT_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var linClampSampler: sampler;
@group(0) @binding(3) var transLutIn: texture_2d<f32>;
@group(0) @binding(4) var multiScatIn: texture_2d<f32>;
@group(0) @binding(5) var lutOut: texture_storage_2d<rgba16float, write>;

const PI: f32 = 3.14159265359;
const RG_KM: f32 = 6371.0;
const RT_KM: f32 = 6471.0;
const RAYLEIGH_BASE: vec3<f32> = vec3<f32>(5.802e-3, 13.558e-3, 33.1e-3);
const MIE_SCAT_BASE: f32 = 3.996e-3;
const MIE_ABS_BASE: f32 = 4.40e-3;
const OZONE_BASE: vec3<f32> = vec3<f32>(0.650e-3, 1.881e-3, 0.085e-3);

struct MediumSample {
  scatR: vec3<f32>,
  scatM: vec3<f32>,
  ext: vec3<f32>,
};

fn sampleMedium(altKm: f32) -> MediumSample {
  let h = max(0.0, altKm);
  let rayScale = extra.e[7].x;
  let mieScale = extra.e[7].y;
  let ozScale = extra.e[6].w;
  let dR = exp(-h / 8.0) * rayScale;
  let dM = exp(-h / 1.2) * mieScale;
  let dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * ozScale;
  var m: MediumSample;
  m.scatR = RAYLEIGH_BASE * dR;
  m.scatM = vec3<f32>(MIE_SCAT_BASE * dM);
  let absM = vec3<f32>(MIE_ABS_BASE * dM);
  let absO = OZONE_BASE * dO;
  m.ext = m.scatR + m.scatM + absM + absO;
  return m;
}

fn raySphereIntersectNearest(ro: vec3<f32>, rd: vec3<f32>, radius: f32) -> f32 {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return -1.0; }
  let sq = sqrt(max(disc, 0.0));
  let t0 = -b - sq;
  let t1 = -b + sq;
  if (t0 >= 0.0) { return t0; }
  if (t1 >= 0.0) { return t1; }
  return -1.0;
}

fn rayleighPhase(cosTheta: f32) -> f32 {
  return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta);
}

fn mieCornetteShanksPhase(cosTheta: f32, g: f32) -> f32 {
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
  let dMin = RT_KM - r;
  let dMax = rho + H;
  return vec2<f32>(
    clamp((d - dMin) / max(dMax - dMin, 1e-5), 0.0, 1.0),
    clamp(rho / max(H, 1e-5), 0.0, 1.0)
  );
}

@compute @workgroup_size(8, 8, 1)
fn bakeTransmittanceLUT(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(lutOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let H = sqrt(max(0.0, RT_KM * RT_KM - RG_KM * RG_KM));
  let rho = H * uv.y;
  let r = sqrt(rho * rho + RG_KM * RG_KM);
  let dMin = RT_KM - r;
  let dMax = rho + H;
  let d = dMin + uv.x * (dMax - dMin);
  let mu = select(clamp((H * H - rho * rho - d * d) / max(2.0 * r * d, 1e-5), -1.0, 1.0), 1.0, d <= 1e-5);
  let ro = vec3<f32>(0.0, r, 0.0);
  let sinTheta = sqrt(max(0.0, 1.0 - mu * mu));
  let rd = vec3<f32>(sinTheta, mu, 0.0);
  let dt = d / 40.0;
  var optDepth = vec3<f32>(0.0);
  for (var i = 0; i < 40; i++) {
    let p = ro + rd * ((f32(i) + 0.5) * dt);
    optDepth += sampleMedium(length(p) - RG_KM).ext * dt;
  }
  textureStore(lutOut, id.xy, vec4<f32>(exp(-optDepth), 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn bakeMultiScatteringLUT(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(lutOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let sunCos = clamp(uv.x * 2.0 - 1.0, -1.0, 1.0);
  let sunSin = sqrt(max(0.0, 1.0 - sunCos * sunCos));
  let sunDir = vec3<f32>(sunSin, sunCos, 0.0);
  let altKm = clamp(uv.y, 0.0, 1.0) * (RT_KM - RG_KM);
  let ro = vec3<f32>(0.0, RG_KM + max(altKm, 0.05), 0.0);
  let groundAlbedo = extra.e[6].xyz;
  var lumTotal = vec3<f32>(0.0);
  var fmsTotal = vec3<f32>(0.0);
  let invSamples = 1.0 / 64.0;
  let goldenAngle = 2.399963229728653;

  for (var s = 0; s < 64; s++) {
    let z = 1.0 - (2.0 * (f32(s) + 0.5)) * invSamples;
    let rXY = sqrt(max(0.0, 1.0 - z * z));
    let phi = f32(s) * goldenAngle;
    let rd = vec3<f32>(cos(phi) * rXY, z, sin(phi) * rXY);
    let tGround = raySphereIntersectNearest(ro, rd, RG_KM);
    let tAtmos = raySphereIntersectNearest(ro, rd, RT_KM);
    let hitGround = tGround >= 0.0;
    let tMax = select(tAtmos, tGround, hitGround);
    if (tMax <= 0.0) { continue; }
    let dt = tMax / 18.0;
    var trans = vec3<f32>(1.0);
    var L = vec3<f32>(0.0);
    var fms = vec3<f32>(0.0);
    for (var i = 0; i < 18; i++) {
      let p = ro + rd * ((f32(i) + 0.35) * dt);
      let rP = length(p);
      let med = sampleMedium(rP - RG_KM);
      let stepTrans = exp(-med.ext * dt);
      let upP = p / max(rP, 1e-4);
      let sunMu = dot(upP, sunDir);
      let tSun = textureSampleLevel(transLutIn, linClampSampler, transmittanceUV(rP, sunMu), 0.0).rgb;
      let earthShadow = select(1.0, 0.0, raySphereIntersectNearest(p + upP * 0.01, sunDir, RG_KM) >= 0.0);
      let scat = med.scatR + med.scatM;
      let S = scat * tSun * earthShadow / (4.0 * PI);
      L += trans * ((S - S * stepTrans) / max(med.ext, vec3<f32>(1e-6)));
      fms += trans * ((scat - scat * stepTrans) / max(med.ext, vec3<f32>(1e-6)));
      trans *= stepTrans;
    }
    if (hitGround) {
      let upG = normalize(ro + rd * tGround);
      let ndl = max(0.0, dot(upG, sunDir));
      let tSunG = textureSampleLevel(transLutIn, linClampSampler, transmittanceUV(RG_KM + 0.01, ndl), 0.0).rgb;
      L += trans * tSunG * (groundAlbedo / PI) * ndl;
    }
    lumTotal += L * invSamples;
    fmsTotal += fms * invSamples;
  }
  let psiMs = lumTotal / max(vec3<f32>(0.05), vec3<f32>(1.0) - fmsTotal);
  textureStore(lutOut, id.xy, vec4<f32>(min(psiMs, vec3<f32>(6.0)), 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn bakeSkyViewLUT(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(lutOut);
  if (any(id.xy >= dims)) { return; }
  let u = (f32(id.x) + 0.5) / f32(dims.x);
  let v = f32(id.y) / max(f32(dims.y - 1u), 1.0);
  let azim = (u - 0.5) * 2.0 * PI;
  var elev = 0.0;
  if (v < 0.5) {
    let coord = 1.0 - 2.0 * v;
    elev = -coord * coord * (PI * 0.5);
  } else {
    let coord = 2.0 * v - 1.0;
    elev = coord * coord * (PI * 0.5);
  }
  let cosEl = cos(elev);
  let rd = vec3<f32>(cosEl * sin(azim), sin(elev), cosEl * cos(azim));
  let ro = vec3<f32>(0.0, RG_KM + max(0.12, extra.e[13].w * 0.001), 0.0);
  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let msFactor = extra.e[7].w;
  let presetWarmth = clamp((uni.u[10].x - uni.u[10].z) * 0.65, 0.0, 1.0);
  let lowSun = (1.0 - smoothstep(0.16, 0.46, sunDir.y)) * (1.0 - step(0.5, isNight)) * presetWarmth;
  let sunMean = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
  let sunTintNorm = uni.u[8].xyz / sunMean;
  let daySpectrum = mix(
    vec3<f32>(1.0, 0.995, 0.985),
    mix(vec3<f32>(1.0), sunTintNorm, 0.46),
    lowSun * (1.0 - smoothstep(0.05, 0.58, max(0.0, rd.y))),
  );
  let solarSpectrum = select(daySpectrum, vec3<f32>(0.52, 0.68, 1.0), isNight > 0.5);
  let tGround = raySphereIntersectNearest(ro, rd, RG_KM);
  let tAtmos = raySphereIntersectNearest(ro, rd, RT_KM);
  let tMax = select(tAtmos, min(tGround, tAtmos), tGround >= 0.0);
  if (tMax <= 0.0) {
    textureStore(lutOut, id.xy, vec4<f32>(0.0, 0.0, 0.0, 1.0));
    return;
  }
  let cosTheta = dot(rd, sunDir);
  let phaseR = rayleighPhase(cosTheta);
  let phaseM = min(mieCornetteShanksPhase(cosTheta, 0.78), 3.4);
  var trans = vec3<f32>(1.0);
  var accum = vec3<f32>(0.0);
  var prevT = 0.0;
  for (var i = 0; i < 32; i++) {
    let fNext = f32(i + 1) / 32.0;
    let tNext = tMax * (fNext * fNext);
    let dt = max(tNext - prevT, 1e-4);
    let tMid = prevT + dt * 0.5;
    prevT = tNext;
    let p = ro + rd * tMid;
    let rP = length(p);
    let altKm = max(0.0, rP - RG_KM);
    let med = sampleMedium(altKm);
    let stepTrans = exp(-med.ext * dt);
    let upP = p / max(rP, 1e-4);
    let sunMu = dot(upP, sunDir);
    let tSun = textureSampleLevel(transLutIn, linClampSampler, transmittanceUV(rP, sunMu), 0.0).rgb;
    let earthShadow = select(1.0, 0.0, raySphereIntersectNearest(p + upP * 0.01, sunDir, RG_KM) >= 0.0);
    let msUv = vec2<f32>(sunMu * 0.5 + 0.5, clamp(altKm / (RT_KM - RG_KM), 0.0, 1.0));
    let psiMs = textureSampleLevel(multiScatIn, linClampSampler, msUv, 0.0).rgb * msFactor;
    let singleScat = (med.scatR * phaseR + med.scatM * phaseM) * tSun * earthShadow;
    let multiScat = (med.scatR + med.scatM) * psiMs;
    let skyIllumScale = select(0.54, 0.18, isNight > 0.5);
    let S = (singleScat + multiScat * 0.64) * sunIllum * skyIllumScale * solarSpectrum;
    accum += trans * ((S - S * stepTrans) / max(med.ext, vec3<f32>(1e-6)));
    trans *= stepTrans;
  }
  if (lowSun > 0.001) {
    let sunH = normalize(vec2<f32>(sunDir.x, sunDir.z) + vec2<f32>(1e-5, 0.0));
    let rayH = normalize(vec2<f32>(rd.x, rd.z) + vec2<f32>(1e-5, 0.0));
    let azimWarm = 0.48 + 0.52 * smoothstep(-0.95, 0.95, dot(rayH, sunH));
    let horizBelt = exp(-max(0.0, rd.y) * 9.5) * smoothstep(-0.12, 0.015, rd.y);
    let apricotCol = mix(uni.u[10].xyz, vec3<f32>(1.65, 0.88, 0.38), 0.45);
    accum += apricotCol * (lowSun * azimWarm * horizBelt * sunIllum * 0.042);
  }
  if (isNight > 0.5) {
    accum += vec3<f32>(0.003, 0.007, 0.020) * (0.55 + 0.45 * clamp(rd.y, 0.0, 1.0));
  }
  textureStore(lutOut, id.xy, vec4<f32>(max(accum, vec3<f32>(0.0)), 1.0));
}
`;

/** Where a table keeps a height and a direction: the shaders' own sums, for tests and tools. */

export function transmittanceLutUv(radiusKm: number, cosZenith: number): [number, number] {
  const Rg = ATMOS_CONSTANTS.R_EARTH_KM;
  const Rt = ATMOS_CONSTANTS.R_ATMOS_KM;
  const r = clampRange(radiusKm, Rg, Rt);
  const mu = clampRange(cosZenith, -1, 1);
  const H = Math.sqrt(Math.max(0, Rt * Rt - Rg * Rg));
  const rho = Math.sqrt(Math.max(0, r * r - Rg * Rg));
  const disc = r * r * (mu * mu - 1) + Rt * Rt;
  const d = Math.max(0, -r * mu + Math.sqrt(Math.max(0, disc)));
  const dMin = Rt - r;
  const dMax = rho + H;
  return [clamp01((d - dMin) / Math.max(dMax - dMin, 1e-5)), clamp01(rho / Math.max(H, 1e-5))];
}

export function skyViewLutUv(dir: readonly [number, number, number]): [number, number] {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const nx = dir[0] / len;
  const ny = clampRange(dir[1] / len, -1, 1);
  const nz = dir[2] / len;
  const elev = Math.asin(ny);
  const azim = Math.atan2(nx, nz);
  const u = clamp01(azim / (2 * Math.PI) + 0.5);
  const signE = elev >= 0 ? 1 : -1;
  const v = clamp01(0.5 + 0.5 * signE * Math.sqrt(Math.abs(elev) / (Math.PI * 0.5)));
  return [u, v];
}
