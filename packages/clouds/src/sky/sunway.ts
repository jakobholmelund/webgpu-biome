// The clouds' long shadows on each other under a low sun: how much cloud lies on the way to it, from any place among them.
//
// At 5 degrees the light goes 30 km through the clouds' layer, far more than a ray can look at from every step it takes. So it is walked once
// for all, in a volume that stands along the sun's rays: a column of it is one ray, and its heights are how much of the ray is still to come.
// Nothing is smeared by it, and two clouds behind each other are two. A place reads it once, for all that is more than 2 km off; what is
// nearer the ray looks at itself (domeShade in forms/domes.ts).

import { DOMES_SUN_WAY_WGSL, WAY_SLICES } from "../forms/domes.ts";
import { BASE, DEEP, EXTRA_LONG } from "../forms/kind.ts";
import { CLOUD_LIGHT_WGSL } from "../forms/form.ts";
import { clampRange } from "../num.ts";
import { NUM } from "./numbers.ts";

/** Dots across the sun's rays, level and upright, and heights. */
export const WAY_SIZE = [128, 64, WAY_SLICES] as const;
/** How far it reaches to every side, metres. */
const WAY_REACH = 32000;
/** From how far off it counts: up to there a ray looks for itself. (Never less than one height of the map is long, or a cloud's lit side would be in its own shade.) */
const WAY_FROM = 2000;

export const SUN_WAY_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${EXTRA_LONG}>, };
@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var weatherTex: texture_2d<f32>;
@group(0) @binding(4) var linWrapSampler: sampler;
@group(0) @binding(6) var heapTex: texture_3d<f32>;
@group(0) @binding(7) var anvilTex: texture_2d<f32>;
@group(0) @binding(8) var stormWayTex: texture_3d<f32>;
@group(0) @binding(5) var wayOut: texture_storage_3d<rgba16float, write>;

const R_EARTH: f32 = 6371000.0;
const SLICES: i32 = ${WAY_SLICES};
${CLOUD_LIGHT_WGSL}
${DOMES_SUN_WAY_WGSL}

@compute @workgroup_size(8, 8, 1)
fn walkToSun(@builtin(global_invocation_id) id: vec3<u32>) {
  let place = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(textureDimensions(wayOut).xy) * 2.0 - 1.0;
  let sun = extra.e[17].xyz;
  let heading = extra.e[18].xy;
  let level = length(sun.xz);
  let aside = vec2<f32>(-heading.y, heading.x) * place.x * extra.e[19].x;
  // Over the eye's foot, so high the ray is; from there on it is told by how far it has gone (against the earth's bend: a parabola).
  let start = (place.y * extra.e[19].y + extra.e[19].z) / level + dot(aside, aside) / (2.0 * R_EARTH) - ${BASE};
  let bend = level * level / (2.0 * R_EARTH);
  let slice = ${DEEP} / f32(SLICES);
  let looks = clamp(i32(ceil(slice / sun.y / 350.0)), 1, 4);
  var way = 0.0;
  var last = 0.0;
  var open = 0.0;
  var others = 0.0;
  // From the top down, so that all there is over a height is known when one comes to it.
  for (var i = SLICES * looks; i >= 0; i--) {
    // (The heights are kept for the middle of a slice; half a slice of open air lies over the uppermost.)
    let high = (f32(i) / f32(looks) + 0.5) * slice;
    let c = start - high;
    let disc = sun.y * sun.y - 4.0 * bend * c;
    if (disc < 0.0) { way = 0.0; last = 0.0; others = 0.0; }
    else {
      let gone = -2.0 * c / (sun.y + sqrt(disc));
      let xz = aside + sun.xz * gone - extra.e[18].zw;
      let body = lowOf(airAt(xz), xz, high);
      let air = body.air;
      let depth = body.depth;
      let step = slice / f32(looks) / sqrt(disc);
      var much = 0.0;
      if (high < ${DEEP} && domeNear(air, depth)) {
        // (A rim as wide as a step, or the steps would show; moved out by half of what it is wider, or there would be less cloud.)
        var c = domeAt(noisePlace(vec3<f32>(xz.x, high + ${BASE} + R_EARTH, xz.y), high), high, air, depth);
        let rim = max(SOFT_RIM, step * 0.6);
        c.skin += (rim - SOFT_RIM) * 0.5;
        much = domeMuch(c, high, air, depth, rim);
      }
      if (i < SLICES * looks) { way += (much + last) * 0.5 * step; }
      // After so much open air it is another cloud: what comes through that one comes as light, and does not soak on into this.
      if (much > 0.02) { open = 0.0; } else { open += step; }
      if (open > 400.0) { others = way; }
      last = much;
    }
    if (i % looks == 0 && i < SLICES * looks) { textureStore(wayOut, vec3<i32>(vec2<i32>(id.xy), i / looks), vec4<f32>(min(way, 60000.0), min(others, 60000.0), 0.0, 1.0)); }
  }
}
`;

/**
 * The map's middle for an eye, which has gone so far through the air: by whole columns to the side, and forth by whole rows. So the rays always go
 * through the same places of the same clouds, however the eye and the wind go: else the light on them would come and go.
 */
export function sunWayMiddle(at: ReturnType<typeof sunWayFor>, from: readonly [number, number]): [number, number] {
  const [x, z] = at.heading, row = (2 * at.lies[1]) / WAY_SIZE[1] / at.sun[1], column = (2 * WAY_REACH) / WAY_SIZE[0];
  const along = Math.round((from[0] * x + from[1] * z) / row) * row, aside = Math.round((from[1] * x - from[0] * z) / column) * column;
  return [along * x - aside * z, along * z + aside * x];
}

/** Where the map lies for a sun: extra.e[17] to [19] of the frame it is made in. `much`: how far to go by it, 0 for a sun too high to need it (and then it need not be made). */
export function sunWayFor(sunDir: readonly [number, number, number], base = 1800, deep = 2700) {
  const t = clampRange((sunDir[1] - 0.34) / 0.08, 0, 1), much = 1 - t * t * (3 - 2 * t);
  // (A sun on the horizon would send its light level for ever.)
  // (And one far under it, by night, has no way of its own that would matter: any will do.)
  const flat = Math.hypot(sunDir[0], sunDir[2]), [x, z] = flat > 1e-6 ? [sunDir[0] / flat, sunDir[2] / flat] : [1, 0];
  const y = Math.max(sunDir[1], 0.035), wide = sunDir[1] < 0 ? 1 : Math.max(flat, 1e-6), long = Math.hypot(wide, y);
  const up = y / long, level = wide / long, drop = WAY_REACH ** 2 / (2 * 6371000);
  return {
    much, sun: [x * level, up, z * level, WAY_FROM], heading: [x, z],
    lies: [WAY_REACH, level * (deep + drop) / 2 + up * WAY_REACH, level * (base + (deep - drop) / 2), much],
  };
}

/**
 * Second sun-way volume for low and sub-horizon sun (< 3.5 deg for clouds, < 6.6 deg for crepuscular shafts).
 * Axes: x = aside a (-32..+32 km), y = curved-ray height intercept h0 (spanning from ground level 0 m up to cloud top),
 * z = distance s along the sun heading (-32..+32 km, marched from +32 km sunward down to -32 km).
 */
export const LOW_WAY_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${EXTRA_LONG}>, };
@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var weatherTex: texture_2d<f32>;
@group(0) @binding(4) var linWrapSampler: sampler;
@group(0) @binding(5) var wayOut: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var heapTex: texture_3d<f32>;
@group(0) @binding(7) var anvilTex: texture_2d<f32>;
@group(0) @binding(8) var stormWayTex: texture_3d<f32>;

const R_EARTH: f32 = 6371000.0;
const SLICES: i32 = ${WAY_SLICES};
${CLOUD_LIGHT_WGSL}
${DOMES_SUN_WAY_WGSL}

@compute @workgroup_size(8, 8, 1)
fn walkLowSun(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(wayOut);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let u = (f32(id.x) + 0.5) / f32(dims.x) * 2.0 - 1.0;
  let v = (f32(id.y) + 0.5) / f32(dims.y);
  let sun = ${NUM.lowSun};
  let heading = ${NUM.lowHeading};
  let offset = ${NUM.lowOffset};
  let reach = ${NUM.lowReach};
  let rowMin = ${NUM.lowRowMin};
  let rowSpan = ${NUM.lowRowSpan};
  let sunTan = ${NUM.lowSunTan};
  let aside = vec2<f32>(-heading.y, heading.x) * (u * reach);
  let h0 = rowMin + v * rowSpan;
  let cosSun = max(length(sun.xz), 0.1);
  let looks: i32 = 3;
  let totalSteps = SLICES * looks;
  let ds = (2.0 * reach) / f32(totalSteps);
  let stepLen = ds / cosSun;
  var way = 0.0;
  var last = 0.0;
  var open = 0.0;
  var others = 0.0;
  // Pre-march sunward past +reach (up to +128 km) so low-sun rays from sea level still cross the cloud layer above 1.8 km.
  let sCap = reach + 96000.0;
  let altStart = h0 + reach * sunTan + (reach * reach) / (2.0 * R_EARTH);
  let altCap = h0 + sCap * sunTan + (sCap * sCap) / (2.0 * R_EARTH);
  let sMinPt = clamp(-sunTan * R_EARTH, reach, sCap);
  let altMinPt = h0 + sMinPt * sunTan + (sMinPt * sMinPt) / (2.0 * R_EARTH);
  if (altMinPt < ${BASE} + ${DEEP} && max(altStart, altCap) > ${BASE}) {
    let discTop = sunTan * sunTan - 2.0 * (h0 - (${BASE} + ${DEEP})) / R_EARTH;
    let sTopRoot = (-sunTan + sqrt(max(discTop, 0.0))) * R_EARTH;
    let sHi = select(sCap, min(sCap, sTopRoot), altCap > ${BASE} + ${DEEP} && discTop > 0.0);
    let discBot = sunTan * sunTan - 2.0 * (h0 - ${BASE}) / R_EARTH;
    let sBotRoot = (-sunTan + sqrt(max(discBot, 0.0))) * R_EARTH;
    let sLo = select(reach, max(reach, sBotRoot), altStart < ${BASE} && sunTan >= 0.0 && discBot > 0.0);
    if (sHi > sLo + 100.0) {
      let preSteps = clamp(i32(ceil((sHi - sLo) / 900.0)), 1, 96);
      let dsPre = (sHi - sLo) / f32(preSteps);
      let preLen = dsPre / cosSun;
      for (var k = preSteps - 1; k >= 0; k--) {
        let sMid = sLo + (f32(k) + 0.5) * dsPre;
        let alt = h0 + sMid * sunTan + (sMid * sMid) / (2.0 * R_EARTH);
        let high = alt - ${BASE};
        var much = 0.0;
        if (high > 0.0 && high < ${DEEP}) {
          let xz = aside + heading * sMid - offset;
          let body = lowOf(airAt(xz), xz, high);
          let air = body.air;
          let depth = body.depth;
          if (domeNear(air, depth)) {
            var c = domeAt(noisePlace(vec3<f32>(xz.x, high + ${BASE} + R_EARTH, xz.y), high), high, air, depth);
            let rim = max(SOFT_RIM, preLen * 0.6);
            c.skin += (rim - SOFT_RIM) * 0.5;
            much = domeMuch(c, high, air, depth, rim);
          }
        }
        way += (much + last) * 0.5 * preLen;
        if (much > 0.02) { open = 0.0; } else { open += preLen; }
        if (open > 400.0) { others = way; }
        last = much;
      }
      if (sLo > reach + 400.0) { open += (sLo - reach) / cosSun; others = way; last = 0.0; }
    }
  }
  // Walk from sunward (+reach, slice SLICES-1) down to -reach (slice 0) so each slice stores cloud between its center and the sun.
  for (var i = totalSteps - 1; i >= 0; i--) {
    let sMid = -reach + (f32(i) + 0.5) * ds;
    let alt = h0 + sMid * sunTan + (sMid * sMid) / (2.0 * R_EARTH);
    let high = alt - ${BASE};
    var much = 0.0;
    if (high > 0.0 && high < ${DEEP}) {
      let xz = aside + heading * sMid - offset;
      let body = lowOf(airAt(xz), xz, high);
      let air = body.air;
      let depth = body.depth;
      if (domeNear(air, depth)) {
        var c = domeAt(noisePlace(vec3<f32>(xz.x, high + ${BASE} + R_EARTH, xz.y), high), high, air, depth);
        let rim = max(SOFT_RIM, stepLen * 0.6);
        c.skin += (rim - SOFT_RIM) * 0.5;
        much = domeMuch(c, high, air, depth, rim);
      }
    }
    way += (much + last) * 0.5 * stepLen;
    if (much > 0.02) { open = 0.0; } else { open += stepLen; }
    if (open > 400.0) { others = way; }
    last = much;
    if (i % looks == 1) {
      textureStore(wayOut, vec3<i32>(i32(id.x), i32(id.y), i / looks), vec4<f32>(min(way, 60000.0), min(others, 60000.0), 0.0, 1.0));
    }
  }
}
`;

export interface LowSunWay {
  /** Blend factor into clouds (0 above 3.5 deg, 1 below 2.5 deg). */
  mix: number;
  /** True when the low-sun volume should be baked (for clouds < 4 deg or shafts < 7.5 deg). */
  active: boolean;
  sun: [number, number, number];
  heading: [number, number];
  reach: number;
  rowMin: number;
  rowSpan: number;
  sunTan: number;
}

/** Snaps the low-sun volume's middle to whole texels so clouds do not crawl as eye and wind move. */
export function lowSunWayMiddle(at: LowSunWay, from: readonly [number, number]): [number, number] {
  const [x, z] = at.heading;
  const col = (2 * at.reach) / WAY_SIZE[0];
  const slice = (2 * at.reach) / WAY_SIZE[2];
  const along = Math.round((from[0] * x + from[1] * z) / slice) * slice;
  const aside = Math.round((from[1] * x - from[0] * z) / col) * col;
  return [along * x - aside * z, along * z + aside * x];
}

const smooth01 = (a: number, b: number, v: number) => {
  const t = clampRange((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Geometry of the low-sun volume (reaches down to ground level 0 m for shafts, and covers cloud top for negative sun). */
export function lowSunWayFor(sunDir: readonly [number, number, number], base = 1800, deep = 2700, forShafts = false, forNight = false): LowSunWay {
  const elevDeg = (Math.asin(clampRange(sunDir[1], -1, 1)) * 180) / Math.PI;
  const mix = forNight ? 1 - smooth01(2.5, 3.5, elevDeg) : 0;
  const active = (forNight && elevDeg < 4.5 && elevDeg > -6.0) || (forShafts && elevDeg < 7.5 && elevDeg > -6.0);
  const flat = Math.hypot(sunDir[0], sunDir[2]);
  const [hx, hz] = flat > 1e-6 ? [sunDir[0] / flat, sunDir[2] / flat] : [1, 0];
  const sunTan = clampRange(sunDir[1] / Math.max(flat, 0.01), -0.18, 0.25);
  const drop = (WAY_REACH * WAY_REACH) / (2 * 6371000);
  const rowMin = -WAY_REACH * Math.abs(sunTan) - drop - 200;
  const rowMax = base + deep + WAY_REACH * Math.abs(sunTan) + 200;
  const len = Math.hypot(1, sunTan);
  return {
    mix,
    active,
    sun: [hx / len, sunTan / len, hz / len],
    heading: [hx, hz],
    reach: WAY_REACH,
    rowMin,
    rowSpan: Math.max(rowMax - rowMin, 1000),
    sunTan,
  };
}
