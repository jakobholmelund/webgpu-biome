// How much of the sun the clouds take on its way to the ground: a map of them, seen from the sun. From Tripmosphere, an earlier project by the same author.

import { ATMOS_CONSTANTS } from "../air/constants.ts";
import { DOMES_SHADOW_WGSL } from "../forms/domes.ts";
import { CLOUD_LIGHT_WGSL } from "../forms/form.ts";
import { TOWERS_SHADOW_WGSL } from "../forms/towers.ts";

const beerShadowMapWgsl = (body: string) => /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, 20>, };

@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var fluidTex: texture_3d<f32>;
@group(0) @binding(4) var weatherTex: texture_2d<f32>;
@group(0) @binding(5) var linWrapSampler: sampler;
@group(0) @binding(6) var bsmOut: texture_storage_2d<rgba16float, write>;

const R_EARTH: f32 = 6371000.0;
const CLOUD_BOT: f32 = 1800.0;
const CLOUD_TOP: f32 = 5400.0;
${CLOUD_LIGHT_WGSL}

fn remap(val: f32, lo: f32, hi: f32, outLo: f32, outHi: f32) -> f32 {
  return clamp(outLo + ((val - lo) / max(hi - lo, 1e-4)) * (outHi - outLo), outLo, outHi);
}

fn intersectShell(ro: vec3<f32>, rd: vec3<f32>, radius: f32) -> vec2<f32> {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2<f32>(-1.0, -1.0); }
  let sq = sqrt(max(disc, 0.0));
  return vec2<f32>(-b - sq, -b + sq);
}

${body}

@compute @workgroup_size(8, 8, 1)
fn bakeBeerShadowMap(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(bsmOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let bsmRight = extra.e[2].xyz;
  let halfExtentU = extra.e[2].w;
  let bsmUp = extra.e[3].xyz;
  let halfExtentV = extra.e[3].w;
  let shadowDir = extra.e[4].xyz;
  let cloudMid = extra.e[4].w;
  let zOffset = extra.e[1].w;

  let bsmOrigin = vec3<f32>(0.0, R_EARTH + cloudMid, 0.0);
  let planePos = bsmOrigin + bsmRight * ((uv.x * 2.0 - 1.0) * halfExtentU) + bsmUp * ((uv.y * 2.0 - 1.0) * halfExtentV);
  let ro = planePos + shadowDir * zOffset;
  let rd = -shadowDir;
  let hitTop = intersectShell(ro, rd, R_EARTH + CLOUD_TOP);
  if (hitTop.y <= 0.0) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }
  let hitBot = intersectShell(ro, rd, R_EARTH + CLOUD_BOT);
  let tEnter = max(0.0, hitTop.x);
  var tExit = hitTop.y;
  if (hitBot.x > tEnter) { tExit = min(tExit, hitBot.x); }
  tExit = min(tExit, tEnter + 42000.0);
  if (tExit <= tEnter + 10.0) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }

  let baseStep = clamp((tExit - tEnter) / 28.0, 220.0, 620.0);
  var frontM = 1000000.0;
  var backM = tEnter;
  var opticalDepth = 0.0;
  var t = tEnter;
  for (var i = 0; i < 28; i++) {
    if (t >= tExit || opticalDepth > 18.0) { break; }
    let d = sampleMacroDensityBSM(ro + rd * t);
    if (d < 0.0) {
      t += baseStep * 2.0;
      continue;
    }
    if (d > 0.004) {
      if (frontM > 900000.0) { frontM = t; }
      backM = t;
      opticalDepth += d * baseStep * SIGMA * SHADE;
    }
    t += baseStep;
  }
  if (opticalDepth <= 1e-4 || frontM > 900000.0) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }
  let frontKm = clamp(frontM * 0.001, 0.0, 200.0);
  let thickKm = clamp(max(backM - frontM, 350.0) * 0.001, 0.35, 60.0);
  let totalTau = clamp(opticalDepth, 0.0, 160.0);
  textureStore(bsmOut, id.xy, vec4<f32>(frontKm, clamp(totalTau / thickKm, 0.0, 160.0), totalTau, thickKm));
}
`;

export const BEER_SHADOW_MAP_WGSL = beerShadowMapWgsl(TOWERS_SHADOW_WGSL);
/** The same for `clouds: "domes"`. */
export const DOMES_SHADOW_MAP_WGSL = beerShadowMapWgsl(DOMES_SHADOW_WGSL);

export const FILTER_BEER_SHADOW_WGSL = /* wgsl */ `
@group(0) @binding(0) var bsmIn: texture_2d<f32>;
@group(0) @binding(1) var bsmOut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn filterBeerShadowMap(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(bsmOut);
  if (any(id.xy >= dims)) { return; }
  let maxC = vec2<i32>(dims) - vec2<i32>(1, 1);
  let center = vec2<i32>(id.xy);
  var blurTau = 0.0;
  var frontAcc = 0.0;
  var thickAcc = 0.0;
  var hitW = 0.0;
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let w = select(1.0, 2.0, ox == 0) * select(1.0, 2.0, oy == 0) / 16.0;
      let s = textureLoad(bsmIn, clamp(center + vec2<i32>(ox, oy), vec2<i32>(0, 0), maxC), 0);
      blurTau += s.z * w;
      if (s.z > 1e-4 && s.x < 500.0) {
        frontAcc += s.x * w;
        thickAcc += s.w * w;
        hitW += w;
      }
    }
  }
  if (hitW <= 1e-4 || blurTau <= 1e-4) {
    textureStore(bsmOut, id.xy, vec4<f32>(1000.0, 0.0, 0.0, 1.0));
    return;
  }
  let frontKm = clamp(frontAcc / hitW, 0.0, 200.0);
  let thickKm = clamp(thickAcc / hitW, 0.35, 60.0);
  textureStore(bsmOut, id.xy, vec4<f32>(frontKm, clamp(blurTau / thickKm, 0.0, 160.0), clamp(blurTau, 0.0, 160.0), thickKm));
}
`;

export interface BeerShadowBasis {
  shadowDir: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  origin: [number, number, number];
  halfExtent: number;
  halfExtentV: number;
  zOffset: number;
}

export function computeBeerShadowBasis(sunDir: readonly [number, number, number]): BeerShadowBasis {
  const clampedY = Math.max(sunDir[1], 0.115);
  const sLen = Math.hypot(sunDir[0], clampedY, sunDir[2]) || 1;
  const shadowDir: [number, number, number] = [sunDir[0] / sLen, clampedY / sLen, sunDir[2] / sLen];
  const refUp = Math.abs(shadowDir[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
  const rx = refUp[1] * shadowDir[2] - refUp[2] * shadowDir[1];
  const ry = refUp[2] * shadowDir[0] - refUp[0] * shadowDir[2];
  const rz = refUp[0] * shadowDir[1] - refUp[1] * shadowDir[0];
  const rLen = Math.hypot(rx, ry, rz) || 1;
  const right: [number, number, number] = [rx / rLen, ry / rLen, rz / rLen];

  const ux = shadowDir[1] * right[2] - shadowDir[2] * right[1];
  const uy = shadowDir[2] * right[0] - shadowDir[0] * right[2];
  const uz = shadowDir[0] * right[1] - shadowDir[1] * right[0];
  const uLen = Math.hypot(ux, uy, uz) || 1;
  const up: [number, number, number] = [ux / uLen, uy / uLen, uz / uLen];

  const halfExtent = ATMOS_CONSTANTS.BSM_HALF_EXTENT_M;
  const halfExtentV = Math.max(6000, halfExtent * (0.26 + 0.74 * shadowDir[1]));
  const zOffset = Math.max(
    ATMOS_CONSTANTS.BSM_Z_OFFSET_M,
    Math.ceil((6800 - ATMOS_CONSTANTS.CLOUD_MID_M + halfExtentV + 2500) / shadowDir[1]),
  );

  return {
    shadowDir,
    right,
    up,
    origin: [0, ATMOS_CONSTANTS.R_EARTH_M + ATMOS_CONSTANTS.CLOUD_MID_M, 0],
    halfExtent,
    halfExtentV,
    zOffset,
  };
}

export function projectToBeerShadow(
  pos: readonly [number, number, number],
  basis: BeerShadowBasis,
): { u: number; v: number; depthKm: number } {
  const rx = pos[0] - basis.origin[0];
  const ry = pos[1] - basis.origin[1];
  const rz = pos[2] - basis.origin[2];
  const projR = rx * basis.right[0] + ry * basis.right[1] + rz * basis.right[2];
  const projU = rx * basis.up[0] + ry * basis.up[1] + rz * basis.up[2];
  const projS = rx * basis.shadowDir[0] + ry * basis.shadowDir[1] + rz * basis.shadowDir[2];
  return {
    u: projR / (2 * basis.halfExtent) + 0.5,
    v: projU / (2 * basis.halfExtentV) + 0.5,
    depthKm: (basis.zOffset - projS) * 0.001,
  };
}
