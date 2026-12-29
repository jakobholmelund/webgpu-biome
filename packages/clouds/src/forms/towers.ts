// Banks cut out of a slab of noise, tall and quick. From Tripmosphere, an earlier project by the same author.

import type { CloudForm } from "./form.ts";
import { HASH_2D_WGSL } from "./noise.ts";

/** The towers' map of the weather. r: how much cloud, g: how tall it grows, b and a: how the air bends both. `fields` works out the first two. */
const towersMapWgsl = (bend: { period: string; by: string }, fields: string) => /* wgsl */ `
@group(0) @binding(0) var weatherOut: texture_storage_2d<rgba8unorm, write>;

${HASH_2D_WGSL}
fn tileNoise2D(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * (3.0 - 2.0 * fp);
  let per = i32(period);
  let a = hash2Tile(ip, per);
  let b = hash2Tile(ip + vec2<i32>(1, 0), per);
  let c = hash2Tile(ip + vec2<i32>(0, 1), per);
  let d = hash2Tile(ip + vec2<i32>(1, 1), per);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn tileWorley2D(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let per = i32(period);
  var minD = 4.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let nb = vec2<i32>(dx, dy);
      let rnd = hash2Vec(ip + nb, per);
      let diff = vec2<f32>(nb) + rnd * 0.88 - fp;
      minD = min(minD, dot(diff, diff));
    }
  }
  return clamp(1.0 - sqrt(max(minD, 0.0)) * 0.92, 0.0, 1.0);
}

fn tileFbm2D(uv: vec2<f32>, basePeriod: f32, octaves: i32) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var norm = 0.0;
  var freq = basePeriod;
  for (var i = 0; i < 4; i++) {
    if (i >= octaves) { break; }
    sum += tileNoise2D(uv, freq) * amp;
    norm += amp;
    freq *= 2.0;
    amp *= 0.48;
  }
  return clamp(sum / max(norm, 1e-4), 0.0, 1.0);
}

@compute @workgroup_size(8, 8, 1)
fn bakeWeather2D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(weatherOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let wx = tileFbm2D(uv + vec2<f32>(0.13, 0.41), ${bend.period}, 3);
  let wy = tileFbm2D(uv + vec2<f32>(0.67, 0.29), ${bend.period}, 3);
  let warpedUv = fract(uv + (vec2<f32>(wx, wy) - 0.5) * ${bend.by});
  let macroBand = tileFbm2D(warpedUv, 3.0, 4);
  let ridgeBreak = tileFbm2D(fract(warpedUv * 1.5 + vec2<f32>(0.41, 0.23)), 4.0, 3);
${fields}
  textureStore(weatherOut, id.xy, vec4<f32>(covField, typeField, wx, wy));
}
`;

/** Of the full sky: broad streets of cloud, with open sky between them. */
export const BAKE_WEATHER_2D_WGSL = towersMapWgsl({ period: "3.0", by: "0.20" }, /* wgsl */ `  let deckMask = smoothstep(0.32, 0.72, tileFbm2D(warpedUv, 2.0, 3));
  let covRaw = clamp(macroBand * 0.58 + tileWorley2D(warpedUv, 3.0) * 0.28 + ridgeBreak * 0.18 - 0.04, 0.0, 1.0);
  let covField = clamp(mix(covRaw * 0.68, covRaw * 1.20, deckMask), 0.0, 1.0);
  let towerCluster = tileFbm2D(fract(uv * 2.0 + vec2<f32>(0.37, 0.19)), 3.0, 4);
  let towerPeaks = tileWorley2D(fract(warpedUv + vec2<f32>(0.52, 0.14)), 4.0);
  let typeField = clamp((towerCluster * 0.54 + towerPeaks * 0.50 - 0.04) * mix(0.4, 1.15, deckMask), 0.0, 1.0);`);

/** Of the cloud layer: great heaps that hold together, small ones beside them, and wide gaps. */
export const LAYER_WEATHER_WGSL = towersMapWgsl({ period: "4.0", by: "0.16" }, /* wgsl */ `  let covField = clamp(macroBand * 0.62 + tileWorley2D(warpedUv, 4.0) * 0.26 + ridgeBreak * 0.18 - 0.06, 0.0, 1.0);
  let towerCluster = tileFbm2D(fract(uv * 2.0 + vec2<f32>(0.37, 0.19)), 4.0, 4);
  let towerPeaks = tileWorley2D(fract(warpedUv + vec2<f32>(0.52, 0.14)), 5.0);
  let typeField = clamp(towerCluster * 0.54 + towerPeaks * 0.50 - 0.05, 0.0, 1.0);`);

/** The same body, for the shadow. */
export const TOWERS_SHADOW_WGSL = /* wgsl */ `fn heightGradient(h: f32, cloudType: f32, anvilSpread: f32) -> f32 {
  let stratus = smoothstep(0.015, 0.11, h) * (1.0 - smoothstep(0.28, 0.50, h));
  let cumulus = smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.58, 0.88, h));
  let towerTop = mix(0.94, 1.0, anvilSpread);
  let tower = smoothstep(0.02, 0.10, h) * (1.0 - smoothstep(0.76, towerTop, h));
  let lowMid = mix(stratus, cumulus, clamp(cloudType * 2.0, 0.0, 1.0));
  return mix(lowMid, tower, clamp((cloudType - 0.45) * 1.82, 0.0, 1.0));
}

fn sampleWeather(xz: vec2<f32>) -> vec3<f32> {
  let coverage = uni.u[11].x;
  let cloudType = uni.u[11].y;
  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let worldXZ = xz + extra.e[14].zw;
  let uvA = (worldXZ + seedOff * 55.0 + windDir * windDist) * 0.000038;
  let wA = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let uvB = uvA * 1.44 + (wA.ba - 0.5) * 0.11 + vec2<f32>(boilPhase * 0.016, -boilPhase * 0.012);
  let wB = textureSampleLevel(weatherTex, linWrapSampler, uvB, 0.0);
  let rawCov = clamp(wA.r * 0.74 + wB.g * 0.32 - 0.06, 0.0, 1.0);
  let covLow = 0.58 - coverage * 0.52;
  let cov = smoothstep(covLow, min(0.98, covLow + 0.26), rawCov);
  let localType = clamp(cloudType * 0.74 + wB.r * 0.46 - 0.08, 0.0, 1.0);
  return vec3<f32>(cov, localType, rawCov);
}

fn sampleMacroDensityBSM(pos: vec3<f32>) -> f32 {
  let alt = length(pos) - R_EARTH;
  let h = clamp((alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
  if (h <= 0.001 || h >= 0.999) { return -1.0; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.005) { return -1.0; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  let bound = vGrad + weather.x * 0.92 - 0.91;
  if (bound <= 0.0) { return -1.0; }

  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let worldPos = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
  let pShifted = worldPos + vec3<f32>(seedOff.x, 0.0, seedOff.y) * 32.0 + vec3<f32>(windDir.x, 0.0, windDir.y) * (windDist * (1.0 + h * 0.24));
  let plume = textureSampleLevel(fluidTex, linWrapSampler, vec3<f32>(pShifted.x * 0.00024, clamp(h, 0.015, 0.985), pShifted.z * 0.00024), 0.0);
  let uvwShape = pShifted * 0.00022 + vec3<f32>(0.0, -boilPhase * 0.22, 0.0);
  let s = textureSampleLevel(shapeTex, linWrapSampler, uvwShape, 0.0);
  let lowWorley = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  let baseRaw = remap(s.r, -(1.0 - lowWorley) * 0.54, 1.0, 0.0, 1.0);
  let baseShape = clamp(baseRaw + (plume.r - 0.46) * 0.16, 0.0, 1.0) * vGrad;
  let cloud = remap(baseShape, 1.0 - weather.x * 0.90, 1.0, 0.0, 1.0);
  return clamp(cloud * uni.u[11].z * 0.78, 0.0, 1.0);
}
`;

export const TOWERS_FORM: CloudForm = {
  top: "CLOUD_TOP",
  haze: "0.000046",
  disc: "",
  body: /* wgsl */ `fn heightGradient(h: f32, cloudType: f32, anvilSpread: f32) -> f32 {
  let stratus = smoothstep(0.015, 0.11, h) * (1.0 - smoothstep(0.28, 0.50, h));
  let cumulus = smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.58, 0.88, h));
  let tower = smoothstep(0.02, 0.10, h) * (1.0 - smoothstep(0.76, mix(0.94, 1.0, anvilSpread), h));
  let lowMid = mix(stratus, cumulus, clamp(cloudType * 2.0, 0.0, 1.0));
  return mix(lowMid, tower, clamp((cloudType - 0.45) * 1.82, 0.0, 1.0));
}

fn sampleWeather(xz: vec2<f32>) -> vec3<f32> {
  let coverage = uni.u[11].x;
  let cloudType = uni.u[11].y;
  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let worldXZ = xz + extra.e[14].zw;
  let uvA = (worldXZ + seedOff * 55.0 + windDir * windDist) * 0.000038;
  let wA = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let uvB = uvA * 1.44 + (wA.ba - 0.5) * 0.11 + vec2<f32>(boilPhase * 0.016, -boilPhase * 0.012);
  let wB = textureSampleLevel(weatherTex, linWrapSampler, uvB, 0.0);
  let rawCov = clamp(wA.r * 0.74 + wB.g * 0.32 - 0.06, 0.0, 1.0);
  let covLow = 0.58 - coverage * 0.52;
  let cov = smoothstep(covLow, min(0.98, covLow + 0.26), rawCov);
  let localType = clamp(cloudType * 0.74 + wB.r * 0.46 - 0.08, 0.0, 1.0);
  return vec3<f32>(cov, localType, rawCov);
}

fn inCloudEnvelope(pos: vec3<f32>) -> bool {
  let alt = length(pos) - R_EARTH;
  let h = (alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT);
  if (h <= 0.001 || h >= 0.999) { return false; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.004) { return false; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  return vGrad + weather.x * 0.92 - 0.91 > 0.0;
}

fn sampleCloudShadowDensity(pos: vec3<f32>) -> f32 {
  let alt = length(pos) - R_EARTH;
  let h = clamp((alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
  if (h <= 0.001 || h >= 0.999) { return 0.0; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.004) { return 0.0; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  if (vGrad + weather.x * 0.92 - 0.91 <= 0.0) { return 0.0; }

  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let densityScale = uni.u[11].z;

  let worldPos = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
  let pShifted = worldPos + vec3<f32>(seedOff.x, 0.0, seedOff.y) * 32.0 + vec3<f32>(windDir.x, 0.0, windDir.y) * (windDist * (1.0 + h * 0.24));
  let s = textureSampleLevel(shapeTex, linWrapSampler, pShifted * 0.00022 + vec3<f32>(0.0, -boilPhase * 0.22, 0.0), 0.0);
  let lowWorley = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  let baseRaw = remap(s.r, -(1.0 - lowWorley) * 0.54, 1.0, 0.0, 1.0);
  let baseShape = baseRaw * vGrad;
  let cloud = remap(baseShape, 1.0 - weather.x * 0.90, 1.0, 0.0, 1.0);
  return clamp(cloud * densityScale, 0.0, 1.0);
}

fn sampleCloudDensity(pos: vec3<f32>, detailMode: i32) -> f32 {
  let alt = length(pos) - R_EARTH;
  let h = clamp((alt - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
  if (h <= 0.001 || h >= 0.999) { return 0.0; }
  let weather = sampleWeather(pos.xz);
  if (weather.x <= 0.004) { return 0.0; }
  let vGrad = heightGradient(h, weather.y, uni.u[12].x);
  if (vGrad + weather.x * 0.92 - 0.91 <= 0.0) { return 0.0; }

  let windDir = uni.u[13].xy;
  let windDist = uni.u[13].z;
  let boilPhase = uni.u[13].w;
  let seedOff = uni.u[14].xy;
  let densityScale = uni.u[11].z;
  let erosionStr = uni.u[11].w;
  let fluidCap = clamp(uni.u[15].w, 0.0, 1.8);

  let worldPos = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
  let pShifted = worldPos + vec3<f32>(seedOff.x, 0.0, seedOff.y) * 32.0 + vec3<f32>(windDir.x, 0.0, windDir.y) * (windDist * (1.0 + h * 0.24));
  let plume = textureSampleLevel(fluidTex, linWrapSampler, vec3<f32>(pShifted.x * 0.00024, clamp(h, 0.015, 0.985), pShifted.z * 0.00024), 0.0);
  let plumeSwirl = (plume.b - 0.5) * 0.06 * fluidCap;
  let plumeLift = (plume.g - 0.45) * 0.05 * fluidCap;
  let uvwShape = pShifted * 0.00022 + vec3<f32>(plumeSwirl * 0.5, -boilPhase * 0.22 - plumeLift, -plumeSwirl * 0.5);
  let s = textureSampleLevel(shapeTex, linWrapSampler, uvwShape, 0.0);
  let lowWorley = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  let baseRaw = remap(s.r, -(1.0 - lowWorley) * 0.54, 1.0, 0.0, 1.0);
  let plumeMask = smoothstep(0.08, 0.38, baseRaw) * (1.0 - baseRaw * 0.55);
  let baseShape = clamp(baseRaw + (plume.r - 0.46) * 0.18 * fluidCap * plumeMask, 0.0, 1.0) * vGrad;
  var cloud = remap(baseShape, 1.0 - weather.x * 0.90, 1.0, 0.0, 1.0);
  // (Tidied: at the edge of a bank single peaks of the noise stand alone, as lumps. They are worn away, and what is left there is thin.)
  let bankEdge = uni.u[15].y * (1.0 - smoothstep(0.26, 0.6, weather.x));
  cloud = remap(cloud, bankEdge * 0.22, 1.0, 0.0, 1.0);
  if (cloud <= 0.002) { return 0.0; }

  if (detailMode >= 1) {
    let d1 = textureSampleLevel(detailTex, linWrapSampler, pShifted * 0.00145 + vec3<f32>(plumeSwirl * 0.65, -boilPhase * 0.65 - plumeLift, -plumeSwirl * 0.65), 0.0);
    let erode1 = 1.0 - (d1.r * 0.625 + d1.g * 0.25 + d1.b * 0.125);
    cloud = remap(cloud, erode1 * 0.52 * erosionStr * mix(0.86, 1.0, smoothstep(0.0, 0.45, h)), 1.0, 0.0, 1.0);
  }
  let baseSharp = smoothstep((1.0 - lowWorley) * 0.045, (1.0 - lowWorley) * 0.045 + 0.022, h);
  return clamp(cloud * baseSharp * densityScale * (1.0 - bankEdge * 0.6), 0.0, 1.0);
}
`,
  walk: /* wgsl */ `    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < 0.025) { break; }
      let stepNow = clamp((zenithFine + max(0.0, dist - 2200.0) * 0.013), 18.0, 760.0);
      let farFade = pow(1.0 - smoothstep(24000.0, 66000.0, dist), 2.5);
      if (farFade <= 0.001) { break; }
      let p = ro + rd * dist;
      if (fineSteps <= 0) {
        if (!inCloudEnvelope(p)) {
          dist += stepNow * 2.2;
          continue;
        }
        dist = max(tStart, dist - stepNow * 1.1);
        fineSteps = 4;
        continue;
      }
      let useDetail = select(0, 1, dist < 24000.0 && transmittance > 0.18);
      let d = sampleCloudDensity(p, useDetail) * farFade;
      if (d > 0.002) {
        fineSteps = 3;
        var tau = 0.0;
        var sd = 38.0;
        for (var ls = 0; ls < 3; ls++) {
          tau += sampleCloudShadowDensity(p + sunDir * sd) * sd * 0.052;
          sd *= 2.6;
        }
        let h = clamp((length(p) - R_EARTH - CLOUD_BOT) / (CLOUD_TOP - CLOUD_BOT), 0.0, 1.0);
        let directScatter = p0 * exp(-tau) + 0.52 * p1 * exp(-tau * 0.34);
        let sunRad = solarSpectrum * tSunGround * sunIllum * (directScatter + 0.07 * exp(-tau * 0.22)) * 0.27;
        let warmRimBoost = 1.0 + 0.38 * lowSun;
        let skyAmb = mix(horizSkyCol * 0.4 + zenithSkyCol, zenithSkyCol * 1.7, smoothstep(0.08, 0.72, h)) * uni.u[9].w * 1.35;
        let apricotBounce = mix(uni.u[10].xyz, vec3<f32>(1.68, 0.92, 0.44), 0.48)
          * (lowSun * (1.0 - smoothstep(0.02, 0.56, h)) * (0.34 + 0.48 * exp(-tau * 0.55)));
        let rad = sunRad * warmRimBoost + skyAmb + apricotBounce;
        let ext = d * 0.085;
        let stepTrans = exp(-ext * stepNow);
        let stepInt = (rad - rad * stepTrans) / max(ext, 1e-5);
        accumLight += transmittance * stepInt * ext;
        let w = transmittance * (1.0 - stepTrans);
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      } else {
        fineSteps = fineSteps - 1;
      }
      dist += stepNow;
    }
`,
  veil: /* wgsl */ `  // Zero-extra-binding high-altitude wispy cirrus veil (~9.2 km AGL) reusing weatherTex
  var cirrusHdr = vec3<f32>(0.0);
  var cirrusTrans = 1.0;
  if (rd.y > 0.025) {
    let tCirrus = 9200.0 / max(rd.y, 0.025);
    if (tCirrus < 140000.0) {
      let cPosXZ = ro.xz + rd.xz * tCirrus + extra.e[14].zw + uni.u[13].xy * (uni.u[13].z * 1.8);
      let cUv1 = cPosXZ * 0.000018;
      let cUv2 = cPosXZ * 0.000047 + vec2<f32>(0.37, -0.21);
      let cw1 = textureSampleLevel(weatherTex, linWrapSampler, cUv1, 0.0);
      let cw2 = textureSampleLevel(weatherTex, linWrapSampler, cUv2, 0.0);
      let streakUv = cUv1 * vec2<f32>(2.4, 0.58) + (cw1.ba - 0.5) * 0.35;
      let cwStreak = textureSampleLevel(weatherTex, linWrapSampler, streakUv, 0.0);
      let cirrusRaw = cwStreak.r * 0.55 + cw2.g * 0.45;
      let cirrusCov = clamp(0.28 + uni.u[11].x * 0.48, 0.0, 0.85);
      let cirrusMask = smoothstep(0.76 - cirrusCov * 0.36, 0.96 - cirrusCov * 0.14, cirrusRaw);
      let cHorizFade = smoothstep(0.025, 0.14, rd.y) * (1.0 - smoothstep(65000.0, 140000.0, tCirrus));
      let cDensity = cirrusMask * cHorizFade * 0.52 * effTrans;
      if (cDensity > 0.003) {
        let cScatter = solarSpectrum * tSunGround * (0.42 + 0.58 * p0 * 1.4) + horizSkyCol * 0.28;
        cirrusHdr = cScatter * cDensity * 0.82;
        cirrusTrans = 1.0 - cDensity * 0.62;
      }
    }
  }
`,
};

/** The same kind for the cloud layer (layer/march.ts): Cloud Sanctuary's fair-weather cumulus, and the banks a game has set up in it. */
export const TOWERS_LAYER_WGSL = /* wgsl */ `fn density(p: vec3f, fine: bool) -> f32 {
  let h = (p.y+dot(p.xz,p.xz)/(2.0*radius)-base)/(top-base);
  if (h<=0.0 || h>=1.0) { return 0.0; }
  let drift = p.xz + f.seed - f.wind*(1.0+h*0.22);
  let uv = drift * 0.000038;
  let a = textureSampleLevel(weatherTex,linWrapSampler,uv,0.0);
  let b = textureSampleLevel(weatherTex,linWrapSampler,uv*1.44+(a.ba-0.5)*0.11,0.0);
  let low = 0.58-clamp(0.30+f.cover*0.68,0.0,1.0)*0.52;
  let cover = smoothstep(low,low+0.26,a.r*0.74+b.g*0.32-0.06);
  let local = drift-f.seed;
  let r = length(local);
  var bank = 0.0;
  if (f.sculpt>0.0 && r<BANKS * 0.5) {
    let warp = (a.ba-0.5)*650.0;
    bank = textureSampleLevel(banks,linWrapSampler,vec3f((local+warp)/BANKS+0.5,clamp(h,0.02,0.98)),0.0).r;
    bank *= smoothstep(0.008,0.08,h)*(1.0-smoothstep(0.93,0.99,h));
  }
  // A clear report dissolves the arrangement, overcast fills its gaps.
  let visible = smoothstep(0.0,0.18,f.cover);
  let overcast = smoothstep(0.34,0.82,f.cover);
  bank *= visible;
  let clearing = select(1.0,smoothstep(f.clearing*0.76,f.clearing+1.0,r),f.clearing>0.0);
  let wild = cover*mix(clearing,1.0,overcast)*visible;
  if (max(wild,bank)<0.04) { return 0.0; }
  let ceiling = 0.42+0.52*b.r;
  let envelope = smoothstep(0.016,0.13,h)*(1.0-smoothstep(ceiling-0.38,ceiling,h));
  if (max(envelope,bank)<0.05) { return 0.0; }
  let thermal = textureSampleLevel(plume,linWrapSampler,vec3f(drift.x*0.00024,h,drift.y*0.00024),0.0);
  let pos = vec3f(drift.x,p.y-f.time*3.4,drift.y);
  let flow = (thermal.bgr-vec3f(0.5,0.45,0.46))*vec3f(0.035,-0.05,0.032);
  let s = textureSampleLevel(shapeTex,linWrapSampler,pos*vec3f(0.000208,0.000194,0.000208)+flow,0.0);
  let cell = dot(s.gba,vec3f(0.625,0.25,0.125));
  let lobes = (s.r+(1.0-cell)*0.54)/(1.0+(1.0-cell)*0.54);
  let threshold = 1.0-wild*0.87;
  var rho = ((lobes+(thermal.r-0.46)*0.16)*envelope-threshold)/max(0.04,1.0-threshold);
  let billow = bank*0.76 + (lobes-0.52)*1.56 + (thermal.r-0.45)*0.32 - 0.27;
  rho = max(rho,billow*smoothstep(0.09,0.29,bank));
  if (rho>0.0 && fine) {
    let d = textureSampleLevel(detailTex,linWrapSampler,pos*0.00064+flow,0.0);
    rho -= (1.0-dot(d.rgb,vec3f(0.65,0.25,0.10)))*0.35;
  }
  return max(0.0,rho-0.025);
}

// Optical depth along the light, with shorter steps near the lit edge.
fn lightAt(p: vec3f) -> f32 {
  let sun = f.sun;
  let tau = density(p+sun*95.0,false)*0.86 + density(p+sun*260.0,false)*1.38
          + density(p+sun*550.0,false)*2.2 + density(p+sun*1120.0,false)*3.2;
  return exp(-tau*0.99);
}
`;
