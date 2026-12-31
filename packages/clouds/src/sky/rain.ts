// Rain curtains and lightning applied as a last pass after temporal history (DOMES_RESOLVE_WGSL and DOMES_GATHER_WGSL),
// plus the matching textureless TSL query for `sky.rain(position)`. Zero extra sampled textures.

import * as THREE from "three/webgpu";
import { clamp, dot, exp, float, max, renderGroup, smoothstep, uniform, vec2 } from "three/tsl";
import { FACES_AT } from "../forms/solids.ts";
import { STORM_SHAFTS } from "../weather/flashes.ts";
import { NUM } from "./numbers.ts";

/** First float index of lightning flash uniforms in `extra`: `extra.e[36..37]` (8 floats). */
export const FLASH_AT = 144;

const shaftVecs = STORM_SHAFTS.map(([x, z, r, w]) => `vec4<f32>(${x.toFixed(1)}, ${z.toFixed(1)}, ${r.toFixed(1)}, ${w.toFixed(2)})`).join(", ");

/**
 * Shared WGSL for rain curtains and lightning flashes.
 * Requires `uni`, `extra`, `skyViewLutTex`, `skyViewSampler`, and `skyViewUV`.
 * Uses zero reserved keywords and zero backticks inside comments.
 */
export const RAIN_AND_FLASH_WGSL = /* wgsl */ `
const RAIN_R_EARTH: f32 = 6371000.0;

fn rainHash(p: vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(0.1031, 0.1030));
  let r = q + dot(q, q.yx + 33.33);
  return fract((r.x + r.y) * r.x);
}

fn rainNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = rainHash(i);
  let b = rainHash(i + vec2<f32>(1.0, 0.0));
  let c = rainHash(i + vec2<f32>(0.0, 1.0));
  let d = rainHash(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn erfApprox(x: f32) -> f32 {
  let s = sign(x);
  let ax = abs(x);
  let t = 1.0 / (1.0 + 0.3275911 * ax);
  let y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-ax * ax);
  return s * y;
}

fn rainSpan(eyeHigh: f32, rd: vec3<f32>, maxDist: f32, baseH: f32) -> vec2<f32> {
  let a = max(1.0 - rd.y * rd.y, 1.0e-6) / (2.0 * RAIN_R_EARTH);
  var tGround = maxDist;
  if (rd.y < 0.0 && eyeHigh > 0.0) {
    let dg = rd.y * rd.y - 4.0 * a * eyeHigh;
    if (dg >= 0.0) {
      tGround = min(tGround, 2.0 * eyeHigh / (-rd.y + sqrt(dg)));
    }
  }
  if (eyeHigh < baseH) {
    let c = eyeHigh - baseH;
    let dt = max(rd.y * rd.y - 4.0 * a * c, 0.0);
    let q = -0.5 * (rd.y + select(-1.0, 1.0, rd.y >= 0.0) * sqrt(dt));
    let tTop = max(q / a, select(0.0, c / q, abs(q) > 1.0e-9));
    let tEnd = min(tGround, max(tTop, 0.0));
    return vec2<f32>(0.0, tEnd);
  }
  if (rd.y >= 0.0) { return vec2<f32>(1.0, 0.0); }
  let c = eyeHigh - baseH;
  let db = rd.y * rd.y - 4.0 * a * c;
  if (db < 0.0) { return vec2<f32>(1.0, 0.0); }
  let tBase = 2.0 * c / (-rd.y + sqrt(db));
  return vec2<f32>(tBase, tGround);
}

fn boltZig(u: f32, fSeed: f32) -> f32 {
  let s1 = u * 5.0 + fSeed * 0.37;
  let s2 = u * 11.0 + fSeed * 0.71;
  let s3 = u * 23.0 + fSeed * 1.13;
  let s4 = u * 43.0 + fSeed * 1.91;
  let k1 = mix(rainHash(vec2<f32>(floor(s1), fSeed)), rainHash(vec2<f32>(floor(s1) + 1.0, fSeed)), fract(s1)) - 0.5;
  let k2 = mix(rainHash(vec2<f32>(floor(s2), fSeed + 7.0)), rainHash(vec2<f32>(floor(s2) + 1.0, fSeed + 7.0)), fract(s2)) - 0.5;
  let k3 = mix(rainHash(vec2<f32>(floor(s3), fSeed + 19.0)), rainHash(vec2<f32>(floor(s3) + 1.0, fSeed + 19.0)), fract(s3)) - 0.5;
  let k4 = mix(rainHash(vec2<f32>(floor(s4), fSeed + 31.0)), rainHash(vec2<f32>(floor(s4) + 1.0, fSeed + 31.0)), fract(s4)) - 0.5;
  let taper = clamp(u * (1.0 - u) * 4.0, 0.0, 1.0);
  return (k1 * 420.0 + k2 * 210.0 + k3 * 95.0 + k4 * 45.0) * taper;
}

fn applyRainAndFlash(skyIn: vec4<f32>, rd: vec3<f32>, eyeHigh: f32, maxDist: f32, dotWide: f32, isScene: bool, rainLit: f32) -> vec4<f32> {
  let stormCount = i32(extra.e[26].z);
  let falls = extra.e[35].y;
  let flashBright = extra.e[36].w;
  if (stormCount <= 0 && falls <= 0.0 && flashBright <= 0.0) { return skyIn; }

  var rgb = skyIn.rgb;
  var alpha = skyIn.a;
  let baseH = extra.e[20].x;
  let span = rainSpan(eyeHigh, rd, maxDist, baseH + select(0.0, 260.0, stormCount > 0));

  if (span.y > span.x && (stormCount > 0 || falls > 0.0)) {
    let ahead = extra.e[27].xy;
    let level = max(length(rd.xz), 0.08);
    let anim = uni.u[0].z;
    var stormTau = 0.0;
    var stormFlash = 0.0;

    if (stormCount > 0) {
      let shafts = array<vec4<f32>, 3>(${shaftVecs});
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
          let foot = s.xy - extra.e[14].zw + (ahead * shaft.x + vec2<f32>(-ahead.y, ahead.x) * shaft.y * mirror) * wideScale;
          let first = clamp(dot(foot, rd.xz) / (level * level), span.x, span.y);
          let fallenRaw = baseH - (eyeHigh + rd.y * first + first * first / (2.0 * RAIN_R_EARTH));
          let fallen = clamp(fallenRaw, 0.0, 2000.0);
          let slanted = foot - ahead * (0.38 * fallen + 0.00022 * fallen * fallen);
          let tNear = dot(slanted, rd.xz) / (level * level);
          let aside = (slanted.x * rd.z - slanted.y * rd.x) / level;
          let wide = shaft.z * wideScale * (1.0 + 0.0002 * fallen);
          if (abs(aside) > wide * 2.6) { continue; }
          let wRay = max(wide / level, 1.0);
          if (span.y < tNear - wRay * 2.6 || span.x > tNear + wRay * 2.6) { continue; }
          let chord = 0.5 * (erfApprox((span.y - tNear) / wRay) - erfApprox((span.x - tNear) / wRay));
          let gauss = exp(-aside * aside / (wide * wide));
          let uStreak = (aside + 0.35 * fallen) / 1400.0 + f32(i * 3 + j) * 1.73;
          let vStreak = (fallen + anim * 14.0) / 2600.0 + f32(j) * 0.41;
          let streak = 0.58 + 0.46 * rainNoise(vec2<f32>(uStreak, vStreak)) + 0.24 * rainNoise(vec2<f32>(uStreak * 2.7 + 3.1, vStreak * 1.9));
          let topWave = (rainNoise(vec2<f32>(aside / 1800.0 + f32(j) * 1.3, f32(i) * 2.1 + 0.5)) - 0.5) * 180.0;
          let topFade = smoothstep(-220.0, 180.0, fallenRaw + topWave);
          let virga = 1.0 - (0.08 + 0.22 * f32(j)) * smoothstep(350.0, 1400.0, fallen);
          let contrib = shaft.w * 3.6 * chord * gauss * streak * topFade * virga * spreadFac;
          stormTau += contrib;
          if (flashBright > 0.0 && contrib > 0.01) {
            let toFlash = length(vec2<f32>(extra.e[36].x - extra.e[14].z, extra.e[36].z - extra.e[14].w) - slanted);
            stormFlash += contrib * exp(-toFlash / 2400.0) * streak;
          }
        }
      }
    }

    var steadyTau = 0.0;
    if (falls > 0.0) {
      let steadySpan = rainSpan(eyeHigh, rd, maxDist, baseH);
      let rEnd = min(steadySpan.y, 18000.0);
      let seg = max(rEnd - steadySpan.x, 0.0) / 3.0;
      let windTo = vec2<f32>(extra.e[25].w, -extra.e[25].z);
      for (var k = 0; k < 3; k++) {
        let tk = steadySpan.x + (f32(k) + 0.5) * seg;
        let fell = clamp(baseH - (eyeHigh + rd.y * tk), 0.0, 2000.0);
        let wp = rd.xz * tk + extra.e[14].zw - windTo * fell * 0.35;
        let n1 = rainNoise(vec2<f32>(dot(wp, vec2<f32>(windTo.y, -windTo.x)) / 3600.0, (fell + anim * 12.0) / 3200.0));
        let n2 = rainNoise(vec2<f32>(wp.x / 7200.0 + 2.3, wp.y / 7200.0 - 1.4));
        steadyTau += (0.45 + 0.65 * n1 + 0.35 * n2) * seg;
      }
      steadyTau *= 0.00018 * falls;
    }

    let rainTau = stormTau + steadyTau;
    if (rainTau > 0.001) {
      let zenithCol = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(vec3<f32>(0.0, 1.0, 0.0)), 0.0).rgb, vec3<f32>(0.0));
      let horizRd = normalize(vec3<f32>(rd.x, max(rd.y, 0.02), rd.z));
      let horizCol = max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(horizRd), 0.0).rgb, vec3<f32>(0.0));
      let zenithGrey = dot(zenithCol, vec3<f32>(0.3, 0.5, 0.2)) * vec3<f32>(0.92, 1.0, 1.1);
      let horizGrey = dot(horizCol, vec3<f32>(0.3, 0.5, 0.2)) * vec3<f32>(0.92, 1.0, 1.1);
      let sunBack = pow(clamp(dot(rd, uni.u[7].xyz), 0.0, 1.0), 6.0) * (1.0 - uni.u[15].z) * 0.22;
      let rainTrans = exp(-rainTau);
      let stormShare = stormTau / max(rainTau, 1.0e-5);
      let shaftOn = ${NUM.shafts};
      let rainShade = mix(1.0, mix(0.26, 0.62, rainLit), shaftOn);
      let sunBackShaded = sunBack * mix(1.0, rainLit * 0.35, shaftOn);
      let stormCol = zenithGrey * 0.36 + horizGrey * (0.22 * rainShade + sunBackShaded) + vec3<f32>(0.65, 0.80, 1.15) * flashBright * min(stormFlash * 0.14, 0.45);
      let steadyCol = mix(horizGrey * 0.72 * rainShade, zenithGrey * 0.58, 0.35);
      var rainCol = mix(steadyCol, stormCol, stormShare);
      if (rainLit > 0.001) {
        let sunDirR = uni.u[7].xyz;
        let cosR = dot(rd, sunDirR);
        let gR = 0.8;
        let g2R = gR * gR;
        let hgR = (1.0 - g2R) / max(pow(max(1.0 + g2R - 2.0 * gR * cosR, 1e-4), 1.5), 1e-4);
        let pRain = 0.5 * min(hgR, 5.0) + 0.5;
        let eyeGainR = select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
        let keyOverR = select(vec3<f32>(1.0), ${NUM.keyOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0);
        // Physical solar transmittance at ~1 km rain altitude (Chapman airmass, matches transLutTex without extra bindings).
        let sinSun = max(sunDirR.y, 0.0);
        let airmass = 1.0 / (sinSun + 0.15 * pow(max(sinSun * 57.29578 + 3.885, 0.5), -1.253));
        let tauR = vec3<f32>(5.802e-3, 13.558e-3, 33.1e-3) * (8.0 * exp(-1.0 / 8.0) * extra.e[7].x)
          + vec3<f32>((3.996e-3 + 4.40e-3) * 1.2 * exp(-1.0 / 1.2) * extra.e[7].y + max(${NUM.haze}, 0.0) * 1.2 * exp(-1.0 / 1.2))
          + vec3<f32>(0.650e-3, 1.881e-3, 0.085e-3) * (15.0 * extra.e[6].w);
        let tSunRain = exp(-tauR * airmass) * smoothstep(-0.02, 0.02, sunDirR.y);
        let sunMeanR = max(0.35, (uni.u[8].x + uni.u[8].y + uni.u[8].z) * 0.333333);
        let sunTintR = mix(vec3<f32>(1.0, 0.995, 0.985), uni.u[8].xyz / sunMeanR, 0.45);
        let sunHeldR = sunTintR * extra.e[7].z * 0.54 * extra.e[10].w * extra.e[33].w * (1.0 - uni.u[15].z) * keyOverR * eyeGainR;
        rainCol += sunHeldR * tSunRain * rainLit * pRain * (0.14 / 12.5663706);
      }
      rgb = rgb * rainTrans + rainCol * (1.0 - rainTrans);
      alpha = alpha * rainTrans;
    }
  }

  if (flashBright > 0.0) {
    let eyeRel = vec3<f32>(0.0, eyeHigh, 0.0);
    let flashPos = extra.e[36].xyz - vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w);
    let isGround = extra.e[37].x > 0.5;
    let fSeed = extra.e[37].y;
    let fRad = max(extra.e[37].z, 1500.0);
    let boltBase = extra.e[37].w;
    let tClosest = clamp(dot(flashPos - eyeRel, rd), 0.0, maxDist);
    let delta = eyeRel + rd * tClosest - flashPos;
    let aniso = length(delta * vec3<f32>(0.78, 1.35, 0.78));
    let glowUV = vec2<f32>(delta.x + delta.z, delta.y) / (fRad * 0.28) + vec2<f32>(fSeed * 0.37, fSeed * 0.71);
    let lobe = 0.45 + 0.55 * rainNoise(glowUV) + 0.35 * rainNoise(glowUV * 2.3 + vec2<f32>(4.1, 1.7));
    let skyLuma = dot(skyIn.rgb, vec3<f32>(0.25, 0.55, 0.2));
    let relief = mix(0.55, 1.35, smoothstep(0.02, 0.35, skyLuma));
    let core = exp(-(aniso * aniso) / (fRad * fRad * 0.18));
    let halo = exp(-aniso / (fRad * 0.55)) * 0.35;
    let cloudMask = mix(0.08, 1.0, smoothstep(0.05, 0.75, 1.0 - skyIn.a));
    let occ = select(1.0, 1.0 - smoothstep(maxDist * 0.85, maxDist, tClosest), isScene);
    rgb += vec3<f32>(0.70, 0.84, 1.25) * flashBright * (core * 1.45 + halo * 0.65) * lobe * relief * cloudMask * occ;

    if (isGround) {
      let flatLen = length(flashPos.xz);
      let hDir = select(normalize(-uni.u[1].xz), flashPos.xz / flatLen, flatLen > 1.0);
      let denom = dot(rd.xz, hDir);
      if (denom > 1.0e-4) {
        let tBolt = dot(flashPos.xz, hDir) / denom;
        if (tBolt > 30.0 && tBolt < maxDist) {
          let h = eyeHigh + rd.y * tBolt;
          if (h >= -50.0 && h <= boltBase + 260.0) {
            let lat = dot(rd.xz * tBolt - flashPos.xz, vec2<f32>(-hDir.y, hDir.x));
            let u = clamp(h / max(boltBase, 100.0), 0.0, 1.0);
            let zig = boltZig(u, fSeed);
            let wCore = max(tBolt * dotWide * 0.9, 12.0);
            let dMain = abs(lat - zig);
            var bolt = exp(-(dMain * dMain) / (wCore * wCore)) * 14.0 + exp(-dMain / (wCore * 6.0)) * 1.1;
            let df = (u - 0.95) / 0.08;
            let flare = exp(-df * df) * exp(-dMain / (wCore * 14.0)) * 1.8;
            bolt += flare;
            let uFork = 0.45 + 0.25 * fract(fSeed * 0.173);
            if (u < uFork) {
              let fSide = select(-1.0, 1.0, fract(fSeed * 0.317) > 0.5);
              let tFork = uFork - u;
              let forkLat = boltZig(uFork, fSeed) + fSide * (tFork * 1350.0) + boltZig(u * 1.4, fSeed + 41.0) * 0.45;
              let dFork = abs(lat - forkLat);
              let wFork = max(wCore * 0.65, 8.0);
              let forkFade = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(uFork - 0.06, uFork, u));
              bolt += (exp(-(dFork * dFork) / (wFork * wFork)) * 6.0 + exp(-dFork / (wFork * 4.0)) * 0.5) * forkFade;
            }
            let maskH = smoothstep(-50.0, 20.0, h) * (1.0 - smoothstep(boltBase - 40.0, boltBase + 260.0, h));
            rgb += vec3<f32>(0.85, 0.92, 1.0) * flashBright * bolt * maskH;
          }
        }
      }
    }
  }

  return vec4<f32>(max(rgb, vec3<f32>(0.0)), alpha);
}
`;

type Num = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Textureless TSL helper matching CPU `rainAt` and GPU storm rain shafts for `sky.rain(position)`. */
export function createRainQuery() {
  const falls = uniform(0).setGroup(renderGroup);
  const base = uniform(1800).setGroup(renderGroup);
  const many = uniform(0).setGroup(renderGroup);
  const windTo = uniform(new THREE.Vector2(1, 0)).setGroup(renderGroup);
  const places = [0, 1, 2, 3].map(() => uniform(new THREE.Vector4(0, 0, 1, 0)).setGroup(renderGroup));
  const signs = [0, 1, 2, 3].map(() => uniform(1).setGroup(renderGroup));

  const shaftOf = (xz: Vec2, fallen: Num, slant: Num, p: THREE.Node<"vec4">, mirror: Num) => {
    const across = vec2(windTo.y.negate(), windTo.x);
    const wideScale = p.z;
    const spreadFac = p.w;
    let sum = float(0) as unknown as Num;
    for (const [sx, sz, radius, weight] of STORM_SHAFTS) {
      const center = p.xy
        .add(windTo.mul(sx).add(across.mul(sz).mul(mirror)).mul(wideScale))
        .sub(windTo.mul(slant));
      const d = xz.sub(center);
      const wide = max(float(radius).mul(wideScale).mul(float(1).add(fallen.mul(0.0002))), float(1));
      sum = sum.add(exp(dot(d, d).negate().div(wide.mul(wide))).mul(weight).mul(spreadFac)) as unknown as Num;
    }
    return sum;
  };

  return {
    at(position: Vec3): Num {
      const y = position.y as unknown as Num;
      const xz = position.xz as unknown as Vec2;
      const vertical = smoothstep(base.add(100), base.sub(200), y) as unknown as Num;
      const fallen = clamp(base.sub(y), 0, 2000) as unknown as Num;
      const slant = fallen.mul(0.38).add(fallen.mul(fallen).mul(0.00022)) as unknown as Num;
      let stormSum = float(0) as unknown as Num;
      for (let i = 0; i < 4; i++) {
        stormSum = stormSum.add(shaftOf(xz, fallen, slant, places[i], signs[i])) as unknown as Num;
      }
      const combined = float(1).sub(float(1).sub(falls.mul(0.85)).mul(exp(stormSum.mul(-1.4))));
      return clamp(combined.mul(vertical), 0, 1) as unknown as Num;
    },
    update(extra: Float32Array) {
      base.value = extra[80];
      falls.value = Math.min(Math.max(extra[141], 0), 1);
      many.value = extra[106];
      windTo.value.set(extra[108], extra[109]);
      for (let i = 0; i < 4; i++) {
        const at = 112 + i * 4;
        const grown = extra[at + 3];
        const spread = smooth(0.4, 1.0, grown);
        const g = smooth(0, 0.65, grown);
        const young = Math.max(smooth(0, 0.25, grown), 0.02);
        const wideScale = extra[at + 2] * (0.52 + 0.48 * g) * young;
        places[i].value.set(extra[at], extra[at + 1], wideScale, i < many.value ? smooth(0, 0.6, spread) : 0);
        signs[i].value = extra[FACES_AT + i * 4 + 1] < 0 ? -1 : 1;
      }
    },
  };
}
