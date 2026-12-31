// The clouds for an eye anywhere, under, among or above them, and round whatever stands in the scene: the shaders of `anywhere: true`.
//
// What is kept from frame to frame is the clouds alone, their light and what comes through them: the scene and the air behind are put to it
// at the end. Where something in the scene stands before the first cloud a ray could meet, the ray goes on as if it were not there: so what
// moves before the sky (leaves, a wing) does not spoil what has been gathered of the sky.

import { DOMES_ANYWHERE } from "../forms/domes.ts";
import { STORM_SPAN_WGSL } from "../forms/solids.ts";
import type { CloudForm } from "../forms/form.ts";
import { EXTRA_LONG, ICE, KIND_WGSL, MIDDLE } from "../forms/kind.ts";
import { SHAFTS_UPSAMPLE_WGSL, SUN_THROUGH_WGSL, rayHeadWgsl } from "./march.ts";
import { HAZE_TAU_WGSL, NUM } from "./numbers.ts";
import { RAIN_AND_FLASH_WGSL } from "./rain.ts";

const VIEW_WGSL = /* wgsl */ `
/**
 * One eye and its picture. lens: 1 / the projection's first two scales, and its shift to the sides. was: the same of a frame ago, not turned
 * over. deep: how a depth becomes metres (reach). gone: the eye's own way since the last frame; w: aloft.
 */
struct View { lens: vec4<f32>, was: vec4<f32>, deep: vec4<f32>, gone: vec4<f32>, };
@group(0) @binding(12) var<uniform> view: View;

const FAR: f32 = 1.0e9;

/** The way through a dot, with 1 along the view's axis. */
fn wayAt(place: vec2<f32>) -> vec3<f32> {
  let ndc = vec2<f32>(place.x / extra.e[0].x * 2.0 - 1.0, 1.0 - place.y / extra.e[0].y * 2.0);
  return uni.u[1].xyz + uni.u[2].xyz * ((ndc.x + view.lens.z) * view.lens.x) + uni.u[3].xyz * ((ndc.y + view.lens.w) * view.lens.y);
}

/** Where a ray from the eye goes through the height H, nearest first; FAR where it does not. (Heights as over() has them: the earth's bend as a parabola, good to some metres at 250 km, and to the centimetre near by.) */
fn through(h: f32, rd: vec3<f32>, H: f32) -> vec2<f32> {
  let a = max(1.0 - rd.y * rd.y, 1.0e-6) / (2.0 * 6371000.0);
  let c = h - H;
  let disc = rd.y * rd.y - 4.0 * a * c;
  if (disc < 0.0) { return vec2<f32>(FAR, FAR); }
  let q = -0.5 * (rd.y + select(-1.0, 1.0, rd.y >= 0.0) * sqrt(disc));
  let one = q / a;
  let two = select(c / q, 0.0, abs(q) < 1.0e-9);
  return vec2<f32>(min(one, two), max(one, two));
}

/** What of a ray lies in the clouds' layer. rise: where it comes up through the base again after it has gone out below. ground: where it ends on the land, or FAR. */
struct Cut { start: f32, end: f32, rise: f32, ground: f32 };
fn cutOf(h: f32, rd: vec3<f32>) -> Cut {
  let bot = through(h, rd, CLOUDS_BASE);
  let top = through(h, rd, CLOUDS_TOP);
  let land = through(h, rd, 0.0);
  var ground = FAR;
  if (rd.y < 0.0 && land.x < FAR) { ground = max(land.x, 0.0); }
  var cut = Cut(0.0, 0.0, 0.0, ground);
  if (h < CLOUDS_BASE) { cut.start = bot.y; cut.end = top.y; }
  else {
    if (h > CLOUDS_TOP) {
      if (top.x < FAR && top.x >= 0.0) { cut.start = top.x; }
    }
    if (h <= CLOUDS_TOP || cut.start > 0.0) { cut.end = top.y; }
    if (bot.x < FAR && bot.x > 0.0) {
      if (ground < FAR) { cut.end = bot.x; } else { cut.rise = bot.y; }
    }
  }
  // (A storm stands far out over the other clouds.)
  let storms = stormSpan(h, rd);
  if (storms.y > storms.x) { cut.start = select(min(cut.start, storms.x), storms.x, cut.end <= cut.start); cut.end = max(cut.end, storms.y); }
  cut.end = min(cut.end, ground);
  return cut;
}

/** Where on a ray the first cloud can be, for what stands in the scene: over the ice it is the ice, over the middle sheet that. */
fn entryOf(h: f32, rd: vec3<f32>, start: f32) -> f32 {
  var entry = start;
  if (h > ICE && rd.y < -0.03) { entry = min(entry, (ICE - h) / rd.y); }
  if (MIDDLE.x > 0.0 && h > MIDDLE.w && rd.y < 0.0) {
    let sheet = through(h, rd, MIDDLE.w);
    if (sheet.x < FAR) { entry = min(entry, sheet.x); }
  }
  return entry;
}

/** How far along a ray what the depth says stands, metres; FAR where nothing was drawn. */
fn reach(depth: f32, long: f32) -> f32 {
  let nothing = select(depth >= 1.0, depth <= 0.0, view.deep.z == 1.0);
  if (nothing) { return FAR; }
  if (view.deep.z == 2.0) { return view.deep.x * exp2(depth * view.deep.y) * long; }
  return view.deep.y / (depth + view.deep.x) * long;
}
/** The farthest thing in a dot. */
fn standsAt(px: vec2<i32>) -> f32 {
  let long = length(wayAt(vec2<f32>(px) + 0.5));
  var far = 0.0;
  for (var i = 0; i < SAMPLES; i++) { far = max(far, reach(textureLoad(depthTex, px, i), long)); }
  return far;
}

/** The air's own light in a direction. (From the ground nothing is seen of it below the horizon; matches dusk/night rolloff in march.ts and background.ts.) */
fn airLight(rd: vec3<f32>) -> vec3<f32> {
  let d = normalize(vec3<f32>(rd.x, mix(max(rd.y, 0.004), rd.y, view.gone.w), rd.z));
  let underFade = mix(1.0, mix(0.06, 1.0, exp(min(rd.y, 0.0) * 24.0)), max(${NUM.duskW}, ${NUM.moonShare}) * (1.0 - view.gone.w));
  return max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(d), 0.0).rgb, vec3<f32>(0.0)) * underFade;
}
`;

const SKY_UV_WGSL = /* wgsl */ `
fn skyViewUV(rd: vec3<f32>) -> vec2<f32> {
  let elev = asin(clamp(rd.y, -1.0, 1.0));
  let signE = select(-1.0, 1.0, elev >= 0.0);
  let vRaw = 0.5 + 0.5 * signE * sqrt(max(0.0, abs(elev) / 1.5707963));
  let skyH = max(f32(textureDimensions(skyViewLutTex).y), 2.0);
  return vec2<f32>(fract(atan2(rd.x, rd.z) / 6.2831853 + 0.5), clamp((vRaw * (skyH - 1.0) + 0.5) / skyH, 0.5 / skyH, (skyH - 0.5) / skyH));
}
`;

const TRIANGLE_WGSL = /* wgsl */ `
@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(vid & 1u) * 4.0 - 1.0, f32(vid >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
`;

/** `samples`: of the scene's depth, 1 or 4. */
const depthWgsl = (binding: number, samples: number) => `@group(0) @binding(${binding}) var depthTex: ${samples > 1 ? "texture_depth_multisampled_2d" : "texture_depth_2d"};
const SAMPLES: i32 = ${samples};`;
/** (A single picture has levels where a multiple one has samples: only its first is asked for.) */
const viewWgsl = (form: CloudForm) => VIEW_WGSL.replaceAll("ICE", `${ICE}.x`).replaceAll("MIDDLE", MIDDLE).replaceAll("CLOUDS_TOP", `(${form.top})`).replaceAll("CLOUDS_BASE", form.base!);

/** The air between the eye and what is seen, for the clouds and the land alike. Needs `aloft`. */
export const HAZE_WGSL = /* wgsl */ `
/** How dense the air is on the whole between two heights, in km: 1 at sea level. */
fn dense(a: f32, b: f32) -> f32 {
  if (abs(a - b) < 0.05) { return exp(-(a + b) / 16.0); }
  return 8.0 * (exp(-a / 8.0) - exp(-b / 8.0)) / (b - a);
}
/** What comes through it from a place so many metres off and so high. (From the ground as it always was; from high up in its colours, for there one sees far enough through it.) */
fn clear(eyeHigh: f32, far: f32, high: f32) -> vec3<f32> {
  let there = max(high, 0.0) * 0.001;
  let much = far * HAZE * dense(eyeHigh * 0.001, there) / dense(0.0, there);
  return exp(-much * mix(vec3<f32>(1.0), vec3<f32>(0.42, 0.93, 2.19), aloft));
}
`;

function replaceExact(src: string, target: string, replacement: string): string {
  if (!src.includes(target)) throw new Error(`webgpu-clouds: anywhere shader anchor missing: ${target}`);
  return src.replace(target, replacement);
}

const anywhereWgsl = (form: CloudForm, samples: number) => /* wgsl */ `${rayHeadWgsl(form)}
@group(0) @binding(13) var groundViewTex: texture_2d<f32>;
${depthWgsl(14, samples)}
${viewWgsl(form)}${replaceExact(HAZE_WGSL, "HAZE", form.haze)}${TRIANGLE_WGSL}

/**
 * light: the clouds' own, and how much comes through them. far: how many km off what is seen there is; what it is, a cloud (1), the ice or
 * open sky (0), or something in the scene (-1); how many km off the first cloud begins; and w: min(sceneLim, far.x) in km for shafts dA.
 */
struct Found { @location(0) light: vec4<f32>, @location(1) far: vec4<f32>, };

@fragment
fn fsMain(@builtin(position) pos: vec4<f32>) -> Found {
  aloft = view.gone.w;
  let frameIdx = uni.u[0].w;
  let px = min(vec2<i32>(pos.xy) * 2 + vec2<i32>(extra.e[1].xy), vec2<i32>(extra.e[0].xy) - 1);
  let fullPix = vec2<f32>(px) + 0.5;
  let rd = normalize(wayAt(fullPix));
  let eyeHigh = extra.e[13].w;
  let cut = cutOf(eyeHigh, rd);
  let sceneLim = standsAt(px);
  var lim = sceneLim;
  if (lim <= entryOf(eyeHigh, rd, cut.start)) { lim = FAR; }

  let sunDir = uni.u[7].xyz;
  let isNight = uni.u[15].x;
  let sunIllum = extra.e[7].z;
  let solarSpectrum = sunSpectrum(vec3<f32>(0.68, 0.82, 1.0));
  let skyCol = airLight(rd);

  let tStart = cut.start;
  let tEnd = min(cut.end, lim);
  let maxSteps = clamp(i32(uni.u[14].w), 28, 128);
  let zenithFine = mix(38.0, 22.0, smoothstep(0.30, 0.80, abs(rd.y)));
  let initStep = mix(clamp(zenithFine + max(0.0, tStart - 2200.0) * 0.012, 16.0, 460.0), min(3.0 + 0.012 * tStart, 460.0), aloft);
  let jitter = fract(ignNoise(fullPix, 0.0) + floor(frameIdx * 0.25) * 0.61803399);
  var dist = tStart + initStep * jitter;

  var accumLight = vec3<f32>(0.0);
  var transmittance = 1.0;
  let cosTheta = dot(rd, sunDir);
  let tSunGround = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.05, max(sunDir.y, 0.01)), 0.0).rgb;
  let p0 = min(hgDrainePhase(cosTheta, 1.0) * (4.0 * PI), 9.0) + 0.24 * min(hgPhaseNorm(cosTheta, 0.88), 16.0);
  let p1 = min(hgDrainePhase(cosTheta, 0.5) * (4.0 * PI), 9.0);
  let zenithSkyCol = textureSampleLevel(groundViewTex, skyViewSampler, skyViewUV(vec3<f32>(0.0, 1.0, 0.0)), 0.0).rgb;
  let horizSkyCol = textureSampleLevel(groundViewTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(sunDir.x * 0.35, 0.055, sunDir.z * 0.35))), 0.0).rgb;

  let shadedAir = airUnder(skyCol, zenithSkyCol, solarSpectrum * sunIllum * tSunGround, eyeHigh, rd);

  var weightedDist = 0.0;
  var weightSum = 0.0;
  var front = FAR;
  // (From the ground the clouds go out just over the horizon, as they always did.)
  let horizVis = mix(smoothstep(${KIND_WGSL.fadeLow}, ${KIND_WGSL.fadeHigh}, rd.y) * mix(1.0, smoothstep(46000.0, 24000.0, tStart), ${form.grey}), 1.0, aloft);

  if (tEnd > tStart && horizVis > 0.0 && tStart <= mix(66000.0, 120000.0, aloft)) {
${form.walk}
  }

  accumLight = slate(accumLight, ${form.grey} * sunk(eyeHigh), sunDir.y);
  let avgDist = select(tStart, weightedDist / max(weightSum, 1e-4), weightSum > 1e-4);
  // (A grey sky does not end over the horizon in open air: what is seen there is the air in its shade.)
  let shutOff = select(0.0, ${form.grey} * (1.0 - horizVis), cut.ground >= FAR);
  if (${form.grey} > 0.0 && shutOff > 0.01) { front = min(front, cut.start); }
  // (Nor does a level way through the layer itself, long as it is, come out in the open.)
  let leaks = transmittance * horizVis * ${form.grey} * smoothstep(6000.0, 18000.0, tStart) * (1.0 - aloft)
    + transmittance * horizVis * min(1.6 * ${form.grey}, 1.0) * smoothstep(0.2, 0.14, ${KIND_WGSL.level}) * sunk(eyeHigh) * aloft * select(0.0, 1.0, cut.ground >= FAR);
  if (${form.grey} > 0.0 && leaks > 0.01) { front = min(front, cut.start); }
  var effTrans = mix(1.0, transmittance, horizVis) - shutOff - leaks;
  let thereHigh = eyeHigh + rd.y * avgDist + (1.0 - rd.y * rd.y) * avgDist * avgDist / (2.0 * R_EARTH);
  let greyHaze = select(exp(-avgDist * 0.00003 * ${form.grey} * (1.0 - aloft)), 1.0, ${NUM.hazeGiven} > 0.5);
  let aerial = clear(eyeHigh, avgDist, thereHigh) * greyHaze * exp(-hazeTau(eyeHigh * 0.001, thereHigh * 0.001, avgDist * 0.001));
  // The air's light before the cloud: of all there is that way, up to the open sky or to the land, the share that has come so far.
  var share = vec3<f32>(1.0) - aerial;
  if (cut.ground < FAR && aloft > 0.0) { share = mix(share, min(vec3<f32>(1.0), share / max(vec3<f32>(1.0) - clear(eyeHigh, cut.ground, 0.0), vec3<f32>(1e-4))), aloft); }
  var cloudLit = (accumLight * horizVis + shadedAir * (shutOff + leaks)) * aerial + shadedAir * share * (1.0 - effTrans);

${form.veil}

  let solid = weightSum > 0.03;
  var far = vec2<f32>(min(200.0, 9.2 / max(abs(rd.y), 0.03)), 0.0);
  if (iceFar > 0.0) { far.x = iceFar * 0.001; }
  if (cut.ground < FAR && eyeHigh < ${ICE}.x) { far = vec2<f32>(cut.ground * 0.001, -1.0); }
  if (lim < FAR) { far = vec2<f32>(lim * 0.001, -1.0); }
  if (midSeen > 0.12) { far = vec2<f32>(midFar * 0.001, 1.0); }
  if (solid) { far = vec2<f32>(avgDist * 0.001, 1.0); }
  if (cirrusTrans < 0.999) { front = min(front, select(FAR, iceFar, iceFar > 0.0)); }
  if (midSeen > 0.001) { front = min(front, midFar); }
  front = min(front, lim);
  let shaftFarKm = clamp(select(far.x, min(sceneLim * 0.001, far.x), sceneLim < FAR), 0.01, 1000.0);
  return Found(vec4<f32>(max(cloudLit * cirrusTrans + cirrusHdr, vec3<f32>(0.0)), effTrans * cirrusTrans), vec4<f32>(far, min(front * 0.001, 1000.0), shaftFarKm));
}
`;

/**
 * As `TEMPORAL_RESOLVE_WGSL`: a dot is made of rays of its own. New here is what stands in the scene. A dot only has to do with those about
 * it, and with what was there a frame ago, whose rays ended as far off as its own.
 */
const gatherWgsl = (form: CloudForm, samples: number) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${EXTRA_LONG}>, };
@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var currTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linClampSampler: sampler;
@group(0) @binding(5) var skyViewLutTex: texture_2d<f32>;
@group(0) @binding(6) var farTex: texture_2d<f32>;
@group(0) @binding(7) var ageTex: texture_2d<f32>;
${depthWgsl(8, samples)}
@group(0) @binding(9) var skyViewSampler: sampler;
@group(0) @binding(10) var shaftATex: texture_2d<f32>;
@group(0) @binding(11) var shaftBTex: texture_2d<f32>;
${SKY_UV_WGSL}${HAZE_TAU_WGSL}${SHAFTS_UPSAMPLE_WGSL}${RAIN_AND_FLASH_WGSL}${STORM_SPAN_WGSL}${viewWgsl(form)}${TRIANGLE_WGSL}
fn rgbToYcocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn ycocgToRgb(yc: vec3<f32>) -> vec3<f32> {
  let tmp = yc.x - yc.z;
  return max(vec3<f32>(tmp + yc.y, yc.x + yc.z, tmp - yc.y), vec3<f32>(0.0));
}

/** history: what the next frame builds on. picture: what is seen, with 1 for what comes through where the scene stands before all clouds. age: of how many rays of its own a dot is made, and how many km off they ended. */
struct Out { @location(0) history: vec4<f32>, @location(1) picture: vec4<f32>, @location(2) age: vec2<f32>, };
struct Gathered { sky: vec4<f32>, age: f32, front: f32, far: f32 };

fn gDense(a: f32, b: f32) -> f32 {
  if (abs(a - b) < 0.05) { return exp(-(a + b) / 16.0); }
  return 8.0 * (exp(-a / 8.0) - exp(-b / 8.0)) / (b - a);
}
fn gClear(eyeHigh: f32, farM: f32, highM: f32, aloft: f32) -> vec3<f32> {
  let there = max(highM, 0.0) * 0.001;
  let much = farM * 0.00002 * gDense(eyeHigh * 0.001, there) / max(gDense(0.0, there), 1e-4);
  return exp(-much * mix(vec3<f32>(1.0), vec3<f32>(0.42, 0.93, 2.19), aloft));
}

@fragment
fn fsMain(@builtin(position) pos: vec4<f32>) -> Out {
  let px = vec2<i32>(pos.xy);
  let way = wayAt(pos.xy);
  let long = length(way);
  let rd = way / long;
  let eyeHigh = extra.e[13].w;
  let cut = cutOf(eyeHigh, rd);
  let entry = entryOf(eyeHigh, rd, cut.start);
  let dotWide = 2.0 * view.lens.y / extra.e[0].y;
  var lim = standsAt(px);
  if (lim <= entry) { lim = FAR; }
  let got = gathered(px, rd, lim, entry);
  // In anywhere mode the cloud picture holds clouds only (sky behind is in background.ts, scene haze in over.ts):
  // apply shafts to the clouds' own aerial in-scattering share post-history using smooth 3x3 distance got.far.
  var cloudOut = got.sky;
  let shaftOn = ${NUM.shafts};
  var rainLit = 0.0;
  if (shaftOn > 0.0 && ${KIND_WGSL.gloom} < 0.999) {
    let scrUv = pos.xy / extra.e[0].xy;
    let shaftB = textureSampleLevel(shaftBTex, linClampSampler, scrUv, 0.0);
    let rhoB = shaftB.rgb;
    rainLit = shaftB.a * shaftOn;
    let dKm = smoothFarKm(scrUv, max(got.far, 0.05));
    let rhoA = sampleRhoA(scrUv, dKm, rhoB);
    let openAir = airLight(rd) * (1.0 - ${KIND_WGSL.gloom});
    let dM = dKm * 1000.0;
    let thereHigh = eyeHigh + rd.y * dM + (1.0 - rd.y * rd.y) * dM * dM / (2.0 * 6371000.0);
    let greyHaze = select(exp(-dM * 0.00003 * ${KIND_WGSL.gloom} * (1.0 - view.gone.w)), 1.0, ${NUM.hazeGiven} > 0.5);
    let Ta = gClear(eyeHigh, dM, thereHigh, view.gone.w) * greyHaze * exp(-hazeTau(eyeHigh * 0.001, thereHigh * 0.001, dKm));
    let less = (1.0 - cloudOut.a) * (vec3<f32>(1.0) - Ta) * (vec3<f32>(1.0) - rhoA);
    cloudOut = vec4<f32>(max(cloudOut.rgb - openAir * less * shaftOn, vec3<f32>(0.0)), cloudOut.a);
  }
  // (Along an edge every sample of the scene's says for itself whether it stands before the clouds.)
  var seen = vec4<f32>(0.0);
  for (var i = 0; i < SAMPLES; i++) {
    let there = reach(textureLoad(depthTex, px, i), long);
    let baseSample = select(cloudOut, vec4<f32>(0.0, 0.0, 0.0, 1.0), there <= max(entry, got.front));
    seen += applyRainAndFlash(baseSample, rd, eyeHigh, min(there, cut.ground), dotWide, there < FAR, rainLit);
  }
  let grain = fract(52.9829189 * fract(dot(pos.xy + 5.588238 * f32(u32(extra.e[1].z) % 64u), vec2<f32>(0.06711056, 0.00583715))));
  let held = vec4<f32>(half(got.sky.r, grain), half(got.sky.g, grain), half(got.sky.b, grain), half(got.sky.a, grain));
  // (A ray ends where 0.025 of what is behind still comes through: that is as good as nothing, but not of the sun's face.)
  let ts = select(uni.u[7].xyz, ${NUM.trueSun}, dot(${NUM.trueSun}, ${NUM.trueSun}) > 0.25);
  if (length(rd - ts) < 0.0065) { seen.a = sunThrough(max(seen.a / f32(SAMPLES) - 0.025, 0.0) / 0.975) * f32(SAMPLES); }
  return Out(held, seen / f32(SAMPLES), vec2<f32>(got.age, min(lim * 0.001, 1000.0)));
}

${SUN_THROUGH_WGSL}/** (march.ts says why.) */
fn half(v: f32, grain: f32) -> f32 {
  if (v < 1e-4) { return max(v, 0.0); }
  let step = bitcast<f32>((bitcast<u32>(v) & 0x7f800000u) - (10u << 23u));
  return floor(v / step + grain) * step;
}

/** The last picture between its dots, by Catmull and Rom's curve. */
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
  let sum = textureSampleLevel(historyTex, linClampSampler, b, 0.0) * (w12.x * w12.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(a.x, b.y), 0.0) * (w0.x * w12.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(c.x, b.y), 0.0) * (w3.x * w12.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(b.x, a.y), 0.0) * (w12.x * w0.y)
    + textureSampleLevel(historyTex, linClampSampler, vec2<f32>(b.x, c.y), 0.0) * (w12.x * w3.y);
  return sum / (w12.x * w12.y + (w0.x + w3.x) * w12.y + w12.x * (w0.y + w3.y));
}

/** Whether two rays ended equally far off, as 1 / metres. more: how much farther apart they may be, where the thing itself leans away. */
fn alike(a: f32, b: f32, more: f32) -> bool { return abs(a - b) <= 0.12 * max(a, b) + 1.0e-6 + more; }

fn gathered(px: vec2<i32>, rd: vec3<f32>, lim: f32, entry: f32) -> Gathered {
  let size = extra.e[0].xy;
  let last = vec2<i32>(size) - 1;
  let most = vec2<i32>(extra.e[0].zw) - 1;
  let turn = vec2<i32>(extra.e[1].xy);
  let own = all((px & vec2<i32>(1, 1)) == turn);
  let tile = clamp(px / 2, vec2<i32>(0, 0), most);
  let air = airLight(rd);
  let inv = 1.0 / lim;
  // (How fast what stands here leans away: on a plane 1 / metres goes evenly from dot to dot.)
  var lean = vec2<f32>(0.0);
  if (lim < FAR) {
    for (var i = 0; i < 2; i++) {
      let step = select(vec2<i32>(0, 1), vec2<i32>(1, 0), i == 0);
      lean[i] = min(abs(1.0 / standsAt(min(px + step, last)) - inv), abs(1.0 / standsAt(max(px - step, vec2<i32>(0, 0))) - inv));
    }
  }

  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var least = vec4<f32>(1e9);
  var greatest = vec4<f32>(-1e9);
  var count = 0.0;
  var sum = vec4<f32>(0.0);
  var weight = 0.0;
  var likest = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  var apart = 1e9;
  var front = FAR;
  // (Round about, the nearest cloud: a rim goes with the cloud and not with the sky behind it.)
  var far = vec2<f32>(lim * 0.001, -1.0);
  if (lim >= FAR) { far = vec2<f32>(200.0, -2.0); }
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let at = clamp(tile + vec2<i32>(ox, oy), vec2<i32>(0, 0), most);
      let mate = min(at * 2 + turn, last);
      let s = textureLoad(currTex, at, 0);
      let d = textureLoad(farTex, at, 0);
      front = min(front, select(d.z * 1000.0, FAR, d.z >= 999.0));
      var there = standsAt(mate);
      if (there <= entry) { there = FAR; }
      let off = abs(vec2<f32>(mate - px));
      let differs = abs(1.0 / there - inv);
      if (differs < apart) { apart = differs; likest = s; }
      if (!alike(1.0 / there, inv, 1.5 * dot2(lean, off))) { continue; }
      let y = vec4<f32>(rgbToYcocg(s.rgb + air * s.a), s.a);
      m1 += y.xyz;
      m2 += y.xyz * y.xyz;
      least = min(least, y);
      greatest = max(greatest, y);
      count += 1.0;
      let w = max(2.0 - off.x, 0.0) * max(2.0 - off.y, 0.0);
      sum += s * w;
      weight += w;
      if (d.y > far.y || (d.y == far.y && d.x < far.x)) { far = d.xy; }
    }
  }
  // Nothing round about has a cloud as near as this stands: then there is none before it.
  if (lim <= front) { return Gathered(vec4<f32>(0.0, 0.0, 0.0, 1.0), 1.0, front, far.x); }
  var fresh = likest;
  if (own) { fresh = textureLoad(currTex, tile, 0); } else if (weight > 0.0) { fresh = sum / weight; }
  let begun = Gathered(fresh, select(0.25, 1.0, own), front, far.x);
  if (uni.u[3].w > 0.5) { return begun; }

  // Where that was a frame ago: the eye has gone on, and the wind has carried the cloud (and the ice above it farther).
  var travel = view.gone.xyz;
  if (far.y > 0.5) { travel = extra.e[15].xyz; } else if (far.y > -0.5) { travel = extra.e[16].xyz; }
  let was = rd * far.x * 1000.0 + travel;
  let ahead = dot(was, uni.u[4].xyz);
  if (ahead <= 0.0) { return begun; }
  let ndc = vec2<f32>(dot(was, uni.u[5].xyz) / ahead * view.was.x - view.was.z, dot(was, uni.u[6].xyz) / ahead * view.was.y - view.was.w);
  let at = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * size;
  if (any(at < vec2<f32>(0.0)) || any(at > size)) { return begun; }
  let moved = length(at - (vec2<f32>(px) + 0.5));

  // Of the four dots it lay between, those whose rays ended where this one would have.
  var then = 0.0;
  if (lim < FAR) { then = 1.0 / length(rd * lim + view.gone.xyz); }
  let mid = floor(at - 0.5);
  let f = at - 0.5 - mid;
  var kin = 0.0;
  var held = vec4<f32>(0.0);
  var aged = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2<i32>(i & 1, i >> 1);
    let q = clamp(vec2<i32>(mid) + o, vec2<i32>(0, 0), last);
    let w = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
    let a = textureLoad(ageTex, q, 0).xy;
    // (Or as far off as it is now: a cockpit, or a plane that is followed, goes along with the eye.)
    let stored = select(0.001 / max(a.y, 1e-6), 0.0, a.y >= 999.0);
    let more = dot2(lean, vec2<f32>(1.5, 1.5));
    if (w <= 0.0 || !(alike(stored, then, more) || alike(stored, inv, more))) { continue; }
    kin += w;
    held += textureLoad(historyTex, q, 0) * w;
    aged = max(aged, a.x);
  }
  if (kin < 0.05) { return begun; }
  var past = held / kin;
  if (kin > 0.999) { past = max(before(at), vec4<f32>(0.0)); }
  let eyeScale = select(1.0, ${NUM.eyeRatio}, ${NUM.eyeRatio} > 0.0);
  past = vec4<f32>(past.rgb * eyeScale, past.a);
  let follow = ${NUM.lightFollow};
  var age = min(aged, min(mix(extra.e[15].w, 2.0, follow), mix(8.0, 4.0, smoothstep(0.1, 1.0, moved))));

  var hist = past;
  if (count > 0.0) {
    // (Held to what there is now with the air behind it, as it is seen: a wisp before a bright sky is little, by itself it would be all.)
    let mean = m1 / count;
    let spread = sqrt(max(vec3<f32>(0.0), m2 / count - mean * mean));
    let room = mix(uni.u[6].w, 1.0, smoothstep(0.5, 6.0, moved)) + select(0.0, 1.0, count < 4.0);
    let old = rgbToYcocg(past.rgb + air * past.a);
    let loTile = min(least.xyz, mean - spread * 1.5) - spread * room;
    let hiTile = max(greatest.xyz, mean + spread * 1.5) + spread * room;
    var lo = loTile;
    var hi = hiTile;
    if (follow > 0.0) {
      let yFresh = rgbToYcocg(fresh.rgb + air * fresh.a);
      let rad = max(max(greatest.xyz - mean, mean - least.xyz), spread * 1.5) + spread * room;
      lo = mix(loTile, yFresh - rad, follow);
      hi = mix(hiTile, yFresh + rad, follow);
    }
    let kept = clamp(old, lo, hi);
    let open = greatest.w - least.w;
    let comes = clamp(past.a, max(least.w - open * room * 0.5, 0.0), min(greatest.w + open * room * 0.5, 1.0));
    let off = length(old - kept) / max(mean.x, 1e-3);
    age *= 1.0 - 0.75 * smoothstep(0.02, 0.25, off);
    hist = vec4<f32>(max(ycocgToRgb(kept) - air * comes, vec3<f32>(0.0)), comes);
  }
  let followW = follow * 0.65;
  if (age < 0.5) { return Gathered(mix(hist, fresh, select(mix(0.5, 0.9, follow), 0.9, own)), select(0.25, 1.0, own), front, far.x); }
  if (!own) {
    let outCol = select(hist, mix(hist, fresh, followW), follow > 0.0);
    return Gathered(outCol, age * mix(1.0, 0.97, smoothstep(0.1, 1.0, moved)), front, far.x);
  }
  return Gathered(mix(hist, fresh, max(1.0 / (age + 1.0), followW)), age + 1.0, front, far.x);
}
fn dot2(a: vec2<f32>, b: vec2<f32>) -> f32 { return a.x * b.x + a.y * b.y; }
`;

/** The rays, and what is gathered of them, for a scene whose depth has 1 or 4 samples a dot. */
export const DOMES_ANYWHERE_WGSL = (samples: 1 | 4) => anywhereWgsl(DOMES_ANYWHERE, samples);
export const DOMES_GATHER_WGSL = (samples: 1 | 4) => gatherWgsl(DOMES_ANYWHERE, samples);
