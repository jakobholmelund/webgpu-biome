// Fair-weather clouds with a flat base and a round top, large and small, that change slowly.

import { SUN_SHARE_WGSL } from "../air/constants.ts";
import { type CloudForm, DOMES_LEAN, MOST_LEAN } from "./form.ts";
import { HASH_2D_WGSL } from "./noise.ts";

/**
 * The weather of `clouds: "domes"`: a map of hills, on which a cloud stands wherever the land is over the day's level. So a cloud has a
 * middle and a rim, small ones stand among large ones, and its height follows from how far inside it one is.
 */
export const BAKE_DOMES_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var weatherOut: texture_storage_2d<rgba16float, write>;

${HASH_2D_WGSL}
fn slopes(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
  var sum = 0.0;
  for (var dy = 0; dy <= 1; dy++) {
    for (var dx = 0; dx <= 1; dx++) {
      let a = hash2Tile(ip + vec2<i32>(dx, dy), i32(period)) * 6.28318530718;
      let w = select(1.0 - u.x, u.x, dx == 1) * select(1.0 - u.y, u.y, dy == 1);
      sum += dot(vec2<f32>(cos(a), sin(a)), fp - vec2<f32>(f32(dx), f32(dy))) * w;
    }
  }
  return sum;
}

/** Round hills, one to a square and each its own size: 1 on the top of one, 0 from its foot on. */
fn hills(uv: vec2<f32>, period: f32) -> f32 {
  let p = uv * period;
  let ip = vec2<i32>(floor(p));
  var best = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let cell = ip + vec2<i32>(dx, dy);
      let wide = 0.35 + 0.6 * hash2Tile(cell + vec2<i32>(5, 3), i32(period));
      let off = (vec2<f32>(cell) + 0.15 + 0.7 * hash2Vec(cell, i32(period)) - p) / wide;
      let near = max(0.0, 1.0 - dot(off, off));
      best = 1.0 - (1.0 - best) * (1.0 - near * near);
    }
  }
  return best;
}

/** r: the hills. g: how high the air carries a cloud there. b: the broad land alone, as high as r on the whole. a: fine fibres, for the thin cloud high up. */
@compute @workgroup_size(8, 8, 1)
fn bakeDomes2D(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = textureDimensions(weatherOut);
  if (any(id.xy >= dims)) { return; }
  let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(dims);
  let at = uv + vec2<f32>(slopes(uv, 9.0), slopes(uv + vec2<f32>(0.31, 0.62), 9.0)) * 0.03;
  let broad = 0.26 + 0.5 * slopes(at, 3.0) + 0.30 * hills(at, 6.0);
  let land = broad + 0.22 * hills(at, 13.0) + 0.22 * slopes(at, 12.0) + 0.14 * slopes(at, 25.0) + 0.12 * hills(at, 29.0);
  let carries = 0.5 + 0.9 * slopes(uv, 5.0) + 0.5 * slopes(uv, 11.0);
  let bent = uv + vec2<f32>(slopes(uv, 6.0), slopes(uv + vec2<f32>(0.4, 0.1), 6.0)) * 0.05;
  let fibre = 0.5 + 0.7 * slopes(bent, 10.0) + 0.5 * slopes(bent, 23.0) + 0.36 * slopes(bent, 47.0) + 0.25 * slopes(bent, 97.0);
  textureStore(weatherOut, id.xy, clamp(vec4<f32>(land, carries, broad + 0.151, fibre), vec4<f32>(0.0), vec4<f32>(1.0)));
}
`;

/**
 * A hill that is steeper than it is wide would be a tower or a horn on a cloud, or a cone all by itself. So what stands out of the land
 * within some 350 m to each side is taken down: less of it the higher it is, so that every top stays round and none is cut flat. Once,
 * before the dips are filled.
 */
export const ROUND_DOMES_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var roundOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var before: texture_2d<f32>;
@group(0) @binding(2) var land: texture_2d<f32>;

/** The lowest of a texel's neighbours, or the highest: those at the corners a little less, for a round reach. */
fn around(id: vec2<u32>, sign: f32) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(before));
  let own = textureLoad(before, vec2<i32>(id), 0);
  var most = -9.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) { most = max(most, sign * textureLoad(before, (vec2<i32>(id) + vec2<i32>(x, y) + dims) % dims, 0).r - select(0.0, 0.006, x != 0 && y != 0)); }
  }
  return vec4<f32>(sign * most, own.gba);
}

@compute @workgroup_size(8, 8, 1)
fn lower(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(roundOut, id.xy, around(id.xy, -1.0)); }

@compute @workgroup_size(8, 8, 1)
fn widen(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(roundOut, id.xy, around(id.xy, 1.0)); }

@compute @workgroup_size(8, 8, 1)
fn cap(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = textureLoad(land, vec2<i32>(id.xy), 0);
  let out = max(own.r - textureLoad(before, vec2<i32>(id.xy), 0).r, 0.0);
  textureStore(roundOut, id.xy, vec4<f32>(own.r - out + out / (1.0 + out * 45.0), own.gba));
}
`;

/**
 * Hills that stand in a ring would be a cloud with a hole in it. So every closed dip in the land is filled, once, after the land is made:
 * all of it is raised by 0.12 and let down again from wherever there is a way out, a texel a turn. What has none stays filled up to its
 * lowest rim, or by 0.12 where it is deeper than that; every hill and every valley stands as it stood.
 */
export const FILL_DOMES_2D_WGSL = /* wgsl */ `
@group(0) @binding(0) var filledOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(1) var land: texture_2d<f32>;
@group(0) @binding(2) var before: texture_2d<f32>;

@compute @workgroup_size(8, 8, 1)
fn raise(@builtin(global_invocation_id) id: vec3<u32>) {
  textureStore(filledOut, id.xy, textureLoad(land, vec2<i32>(id.xy), 0) + vec4<f32>(0.12, 0.0, 0.0, 0.0));
}

@compute @workgroup_size(8, 8, 1)
fn settle(@builtin(global_invocation_id) id: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(land));
  let own = textureLoad(land, vec2<i32>(id.xy), 0);
  var least = 9.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) { least = min(least, textureLoad(before, (vec2<i32>(id.xy) + vec2<i32>(x, y) + dims) % dims, 0).r); }
  }
  textureStore(filledOut, id.xy, vec4<f32>(max(own.r, least), own.gba));
}
`;

/** Where a mode keeps what the domes ask for, as WGSL. */
interface DomesWiring {
  /** How much of the sky they take, and how far their lumps have changed. */
  cover: string; boil: string;
  /** What to add to a place in the world for its place on the map (vec2), and in the noises (vec3; `high` is its height over the base). */
  onMap: string; inNoise: string;
  /** What to take of the cloud so many metres over its base (`high - level`): a factor. Without it a cloud is whole from there on. */
  grows?: string;
  /** How far inside its rim a cloud begins, and is whole, in the measure of `airAt`'s x. */
  begins?: [number, number];
  /** What to add to that for a cloud `c` whose rim is frayed. */
  frays?: string;
  /** How far out the walk looks for a lump, in the measure of `domeLumps` (0.55: as far as the large ones go). */
  sticks?: number;
  /** For an eye anywhere (sky/anywhere.ts): places are told from the eye's foot, x, metres over the sea, z. Needs `aloft`, 0 for an eye near the ground to 1. */
  raised?: boolean;
}

/** The phase a noise of that scale has at sea level, where places are told from the middle of the earth. (Whole turns are left out: the numbers of a shader have but seven digits.) */
const phase = (raised: boolean | undefined, scale: number) => (raised ? ` + vec3<f32>(0.0, ${((6371000 * scale) % 1).toFixed(6)}, 0.0)` : "");

/** From high up one sees over many copies of the map, 26 km wide each. So far off some of its hills rise and others sink, by a slow noise of its own; none moves. */
const UNLIKE_WGSL = /* wgsl */ `
fn unlike(xz: vec2<f32>, uvA: vec2<f32>) -> f32 {
  let much = aloft * smoothstep(30000.0, 80000.0, length(xz));
  if (much <= 0.0) { return 0.0; }
  let turned = vec2<f32>(uvA.x * 0.7961 - uvA.y * 0.6052, uvA.x * 0.6052 + uvA.y * 0.7961) / 4.3;
  return much * (0.9 * (textureSampleLevel(weatherTex, linWrapSampler, turned, 0.0).b - 0.545) - 0.018);
}
`;

/**
 * The domes' body, once for everything that asks for it: the pictures of both modes, the sun's way through them and the shadow they throw
 * on the land. All of it in metres over the clouds' base. Needs weatherTex, shapeTex and linWrapSampler.
 */
const domesWgsl = (ask: DomesWiring) => /* wgsl */ `${ask.raised ? UNLIKE_WGSL : ""}
/** The weather over a place. x: how far inside a cloud it stands (under 0: beside it), y: how high the air carries it, z: a slow noise. */
fn airAt(xz: vec2<f32>) -> vec3<f32> {
  let boil = ${ask.boil};
  let uvA = (xz + ${ask.onMap}) * 0.000038;
  let a = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let b = textureSampleLevel(weatherTex, linWrapSampler, uvA * 1.44 + vec2<f32>(0.37 + boil * 0.016, 0.11 - boil * 0.012), 0.0);
  // (From the second only its broad land: two fine ones over each other would leave gaps between them, whatever each is by itself.)
  let cover = ${ask.cover};
  // (A sky that closes is a low lid: the more of it is cloud, the less of it is a tower.)
  let lift = smoothstep(0.2, 0.9, a.g * 0.7 + b.g * 0.3);
  let level = 0.79 - 0.41 * cover - 0.2 * smoothstep(0.64, 0.86, cover);
  // (High only where the broad land carries it. One small hill that stood up by itself was a column with a skirt: smoke, not weather.)
  let broad = smoothstep(-0.06, 0.16, a.b * 0.7 + b.b * 0.3 - level);
  let reach = mix(700.0, 2300.0, lift * lift * broad) * mix(0.72, 1.0, broad) * mix(1.0, 0.55, smoothstep(0.55, 0.8, cover));
  return vec3<f32>(a.r * 0.7 + b.b * 0.3 - level${ask.raised ? " + unlike(xz, uvA)" : ""}, reach, b.b);
}

/** How high a cloud stands so far inside its rim: steep at the rim, round on top. */
fn domeTop(inside: f32, reach: f32) -> f32 {
  // (A small one is wider than it is high.)
  return reach * mix(0.45, 1.0, smoothstep(0.02, 0.16, inside)) * select(1.0 - exp(-5.5 * inside), 5.5 * inside, inside < 0.0);
}

/** Metres to the cloud's skin before it has any lumps, over 0 inside. (The way up to the top is longer than the way out where it is steep.) */
fn domeDepth(high: f32, air: vec3<f32>) -> f32 {
  let steep = air.y * 5.5 * exp(-5.5 * max(air.x, 0.0)) / 3600.0;
  return (domeTop(air.x, air.y) - high) / sqrt(1.0 + steep * steep);
}

/** How far its lumps stand out and its folds go in, metres: a small cloud has small ones. */
fn domeLumps(air: vec3<f32>) -> f32 { return 330.0 * smoothstep(-0.02, 0.23, air.x); }

/** Where a point stands in the noises: they go with the wind, the tops a little faster. */
fn noisePlace(pos: vec3<f32>, high: f32) -> vec3<f32> {
  return pos + ${ask.inNoise};
}

/** x: metres inside the cloud's skin; y: its lumps there, 1 on a lump, 0 in a fold. */
fn domeBody(at: vec3<f32>, depth: f32, air: vec3<f32>) -> vec2<f32> {
  let s = textureSampleLevel(shapeTex, linWrapSampler, at * 0.00022${phase(ask.raised, 0.00022)} + vec3<f32>(0.0, -${ask.boil} * 0.22, 0.0), 0.0);
  let lumps = clamp((mix(s.b, s.g, smoothstep(0.03, 0.2, air.x)) * 0.8 + s.a * 0.2 - 0.24) * 2.1, 0.0, 1.0);
  // (A fold never goes through to the base, or there would be a hole in the cloud.)
  // (And a lump that stands out farther than it is fast would be a speck beside it: past a third of its height there is less and less of it.)
  let most = domeLumps(air);
  // (Measured as depth is, across the skin and not straight up: on a steep flank that is far less than its height.)
  let floor0 = domeDepth(0.0, vec3<f32>(max(air.x, 0.0), air.yz));
  let out = max((lumps * 1.75 - 0.85) * most, -0.6 * floor0) - max(-depth - 0.3 * most, 0.0) * 2.0;
  return vec2<f32>(depth + out, lumps);
}

/** How much of a cloud there is at all so near its rim. (A hill that only just comes up through the level would be a speck.) */
fn domeThere(air: vec3<f32>) -> f32 { let much = smoothstep(${(ask.begins ?? [0.015, 0.12]).join(", ")}, air.x); return much * much; }

/** The flat base: the air's level at which water comes out, almost the same everywhere. */
fn domeLevel(air: vec3<f32>, lumps: f32) -> f32 { return air.z * 50.0 + (1.0 - lumps) * 90.0; }
fn domeFoot(high: f32, air: vec3<f32>, lumps: f32) -> f32 {
  let level = domeLevel(air, lumps);
  return smoothstep(level, level + 50.0, high)${ask.grows ?? ""};
}

/** The cloud at a place. skin: metres inside it, under 0 outside. lumps: of its body, folds: with the small ones too, 1 on a lump and 0 in a fold. foot: its height as the base takes it. */
struct Dome { skin: f32, lumps: f32, folds: f32, foot: f32 };

/** Whether a lump could stand out so far. */
fn domeNear(air: vec3<f32>, depth: f32) -> bool { return depth > -${ask.sticks ?? 0.55} * domeLumps(air); }

fn domeAt(at: vec3<f32>, high: f32, air: vec3<f32>, depth: f32) -> Dome {
  let body = domeBody(at, depth, air);
  return Dome(body.x, body.y, body.y, high);
}

/** How much of a cloud there is, 0 to 1. rim: over how many metres its edge goes from nothing to all. (What stands far out of the body is thin.) */
fn domeMuch(c: Dome, high: f32, air: vec3<f32>, depth: f32, rim: f32) -> f32 {
  let edge = rim + 0.6 * max(-depth, 0.0);
  return smoothstep(0.0, mix(edge * 3.6, edge, smoothstep(80.0, 600.0, high)), c.skin) * domeFoot(c.foot, air, c.lumps) * domeThere(${ask.frays ? `vec3<f32>(air.x + ${ask.frays}, air.yz)` : "air"});
}
`;

/** From the clouds' base to over the highest of them. */
export const DOMES_DEEP_M = 2700;
/** How high the thin cloud of ice lies. */
export const ICE_M = 9200;

/** The lumps of the cloud layer lean before the wind, for each metre up, as a share of the way it has blown (`leanOf` in form.ts says the rest). */
const lean = (blown: string) => `min(${DOMES_LEAN}, ${MOST_LEAN} / max(${blown}, 1.0))`;

const SKY_WIRING: DomesWiring = {
  cover: "uni.u[11].x", boil: "uni.u[13].w", onMap: "extra.e[14].zw + uni.u[14].xy * 55.0 + uni.u[13].xy",
  inNoise: `vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w) + vec3<f32>(uni.u[14].x, 0.0, uni.u[14].y) * 32.0
    + vec3<f32>(uni.u[13].x, 0.0, uni.u[13].y) + vec3<f32>(extra.e[8].x, 0.0, extra.e[8].y) * high`,
  // (A crisp rim, frayed by the small lumps; and the walk looks a little farther out, for those stand on the large ones.)
  begins: [0.02, 0.06], sticks: 0.68,
  frays: "(clamp(c.folds, -0.4, 1.4) - 0.7) * 0.05",
  // (Rising air gives up its water little by little: a cloud is thin mist at its foot, and whole some hundred metres up.)
  grows: " * mix(0.25, 1.0, smoothstep(0.0, 400.0, high - level))",
};
const DOMES_WGSL = domesWgsl(SKY_WIRING);

/** The same body, for the way to a low sun (sky/sunway.ts). */
export const DOMES_SUN_WAY_WGSL = DOMES_WGSL;

/** Metres over the clouds' base of a place `name`. (From the middle of the earth a height is only good to half a metre: too little for a cloud right before the eye.) */
const highOf = (raised: boolean, name: string) => (raised ? `over(${name})` : `length(${name}) - R_EARTH - CLOUD_BOT`);

/** How much of the land's light a closed sky throws back down to it. */
export const LAND_BACK = 0.46;

/** How much a metre of cloud holds back light that goes every way at once, and what the skin itself does, in the same measure.
 * BACK: how much of the land's light a closed sky throws back down to it; as much of the sun's it keeps from it. */
const SOAK_WGSL = /* wgsl */ `const SOAK: f32 = 0.0031;
const LEAVES: f32 = 0.32;
const OTHERS: f32 = SIGMA * 0.1;
const BACK: f32 = ${LAND_BACK};`;

/** How many heights the map of the way to a low sun has. */
export const WAY_SLICES = 48;

/** Right before the eye: lumps of 6 m and less. */
const CLOSE_WGSL = /* wgsl */ `
      if (far < 1400.0) {
        let g = textureSampleLevel(detailTex, linWrapSampler, (curled + (b.wxy - 0.5) * 24.0 + (e.wxy - 0.5) * 7.0) * 0.052 + boil * 14.0, 0.0);
        let close = (g.r * 0.55 + g.g * 0.45 - 0.5) * (1.0 - smoothstep(500.0, 1400.0, far));
        c.skin += close * mix(18.0, -24.0, torn);
        c.foot += close * 26.0;
        c.folds += close * 0.2;
      }`;

/**
 * What the clouds more than 2 km off take of a low sun's light on its way to a place (x and z from the eye, metres over the sea), in metres of
 * whole cloud: x all of them, y those with open air before them. Nothing under a high sun, and beyond the map. extra.e[17]: the way to the sun, and from how far off it counts; [18]: that way's
 * heading, and how far the eye, with the air that has gone by, is from the map's middle; [19]: how wide and high it is, by half, its middle, and how far to go by it.
 */
const FAR_WAY_WGSL = /* wgsl */ `
fn farWay(xz: vec2<f32>, tall: f32) -> vec2<f32> {
  if (extra.e[19].w <= 0.0) { return vec2<f32>(0.0); }
  let sun = extra.e[17];
  let heading = extra.e[18].xy;
  let at = xz + extra.e[18].zw;
  let along = dot(at, heading);
  let place = vec2<f32>(dot(at, vec2<f32>(-heading.y, heading.x)) / extra.e[19].x, (tall * length(sun.xz) - along * sun.y - extra.e[19].z) / extra.e[19].y);
  let out = at + sun.xz * sun.w;
  let high = (tall + sun.y * sun.w + dot(out, out) / (2.0 * R_EARTH) - CLOUD_BOT) / ${DOMES_DEEP_M}.0;
  let way = textureSampleLevel(sunWayTex, linClampSampler, vec3<f32>(place * 0.5 + 0.5, high), 0.0).rg * clamp((1.0 - high) * ${WAY_SLICES}.0, 0.0, 1.0);
  let edge = max(abs(place.x), abs(place.y));
  return way * extra.e[19].w * (1.0 - smoothstep(0.9, 0.99, edge));
}`;

const RAISED_WGSL = /* wgsl */ `
/** 0 for an eye near the ground, 1 for one well above it: with it goes all that is only for the ground, or only for the air. */
var<private> aloft: f32 = 0.0;
/** Of the point last lit: the depth of the cloud 150 m on towards the sun. */
var<private> outside: f32 = 0.0;
fn over(q: vec3<f32>) -> f32 { return q.y + dot(q.xz, q.xz) / (2.0 * R_EARTH) - CLOUD_BOT; }
`;

const fineWgsl = (raised: boolean) => /* wgsl */ `/** The small lumps, for the eye. far: metres from it. (They are only for the skin: deep inside they would change nothing, and far off they are finer than the picture.) */
fn domeFine(coarse: Dome, at: vec3<f32>, high: f32, air: vec3<f32>, depth: f32, far: f32) -> Dome {
  var c = coarse;
  // (Where a large lump ends its skin is drawn in to a third, and small ones with it: they are given back what that takes from them.)
  let drawn = 1.0 + 1.5 * smoothstep(0.2, 0.4, -depth / max(domeLumps(air), 1.0));
  if (far >= 26000.0 || c.skin <= -130.0 * drawn || (c.skin >= 130.0 && high >= 420.0)) { return c; }
  let boil = vec3<f32>(0.0, -uni.u[13].w * 0.65, 0.0);
  let a = textureSampleLevel(detailTex, linWrapSampler, at * 0.00145${phase(raised, 0.00145)} + boil, 0.0);
  let small = a.r * 0.6 + a.g * 0.28 + a.b * 0.12 - 0.5;
  // (Round lumps above, torn shreds at the lower rim, each of a noise of its own: with one for both, turned inside out, they would undo
  // each other halfway up and leave a band as smooth as glass. At a thin rim they would come loose as drops.)
  let shreds = a.a * 0.5 + a.g * 0.32 + a.b * 0.18 - 0.5;
  let torn = 1.0 - smoothstep(60.0, 420.0, high);
  let holds = mix(0.35, 1.0, smoothstep(0.03, 0.12, air.x)) * drawn;
  let near = 1.0 - smoothstep(16000.0, 26000.0, far);
  c.folds += small * 1.6 * near;
  c.foot += small * 260.0 * near;
  c.skin += mix(small * 200.0, -shreds * 300.0, torn) * holds * near;
  if (far < 14000.0) {
    // (The finer ones are drawn along by the turning air of the larger: shreds, not grains.)
    let curled = at + (a.wxy - 0.5) * vec3<f32>(90.0, 60.0, 90.0);
    let b = textureSampleLevel(detailTex, linWrapSampler, curled * 0.0047${phase(raised, 0.0047)} + boil * 2.0, 0.0);
    let fades = 1.0 - smoothstep(8000.0, 14000.0, far);
    let least = (b.r * 0.7 + b.g * 0.3 - 0.5) * fades;
    c.skin += mix(130.0 * least, -150.0 * (b.a * 0.5 + b.g * 0.3 + b.b * 0.2 - 0.5) * fades, torn) * holds;
    c.foot += least * 170.0;
    c.folds += least * 0.7;
    if (far < 7000.0 && (abs(c.skin) < 70.0 || high < 300.0)) {
      let e = textureSampleLevel(detailTex, linWrapSampler, (curled + (b.wxy - 0.5) * 24.0) * 0.0157${phase(raised, 0.0157)} + boil * 5.0, 0.0);
      let goes = 1.0 - smoothstep(3000.0, 7000.0, far);
      let finest = (e.r * 0.6 + e.g * 0.4 - 0.5) * goes;
      c.skin += mix(50.0 * finest, -70.0 * (e.a * 0.5 + e.g * 0.5 - 0.5) * goes, torn) * max(holds, 1.0);
      c.foot += finest * 80.0;
      c.folds += finest * 0.35;${raised ? CLOSE_WGSL : ""}
    }
  }
  return c;
}

`;
/** The body with its larger small lumps, for the shadow on the land (sky/landshade.ts). */
export const DOMES_FINE_WGSL = DOMES_WGSL + fineWgsl(false);

/** What the eye sees of them. `raised`: places are given from the eye's foot, x, metres over the sea, z; else from the middle of the earth. */
const domesBody = (raised: boolean) => /* wgsl */ `${raised ? RAISED_WGSL : ""}${raised ? domesWgsl({ ...SKY_WIRING, raised }) : DOMES_WGSL}
${SOAK_WGSL}
${FAR_WAY_WGSL}
${fineWgsl(raised)}/** Of the point last lit: what other clouds, with open air between, take of the sun's light, metres of whole cloud. */
var<private> others: f32 = 0.0;
/** How much of the sun's light is taken on its way in to a point: for the nearest look the weather is that of the point itself; a thin rim must not have the thick middle behind it as thin. */
fn domeShade(p: vec3<f32>, sunDir: vec3<f32>, air: vec3<f32>) -> f32 {
  // (A low sun's light goes a long way through the ragged base. Three looks can all fall into its gaps, so for it the base is whole.)
  let level = 140.0 * (1.0 - smoothstep(0.1, 0.36, sunDir.y));
  var way = 0.0;
  for (var i = 0; i < 3; i++) {
    let q = p + sunDir * array<f32, 3>(45.0, 150.0, 460.0)[i];
    let high = ${highOf(raised, "q")};
    var here = air;
    if (i >= 1) { here = airAt(q.xz); }
    let depth = domeDepth(high, here);${raised ? "\n    if (i == 1) { outside = depth; }" : ""}
    if (high > 0.0 && domeNear(here, depth)) {
      var c = domeAt(noisePlace(q, high), high, here, depth);
      c.foot += level;
      way += domeMuch(c, high, here, depth, array<f32, 3>(60.0, 110.0, 320.0)[i]) * array<f32, 3>(90.0, 170.0, 420.0)[i];
    }
  }
  // Farther on only how thick the cloud is there on the whole: a lump more or less is no longer seen from here.
  let q = p + sunDir * 1050.0;
  let high = ${highOf(raised, "q")};
  let here = airAt(q.xz);
  let deep = domeDepth(high, here);
  way += 1875.0 * smoothstep(-500.0, 1400.0, deep) * domeThere(here) * smoothstep(-100.0, 200.0, high);
  // And under a low sun all that lies beyond, on the long way out of the clouds.
  let far = farWay(p.xz, ${raised ? "p.y" : "p.y - R_EARTH"}) * uni.u[11].z;
  // (Where this cloud has ended by then, all of it is other clouds.)
  others = mix(far.x, far.y, smoothstep(-200.0, 0.0, deep));
  return way * uni.u[11].z + far.x - others;
}

fn cloudMaybe(pos: vec3<f32>, high: f32) -> bool {
  let air = airAt(pos.xz);
  return domeThere(vec3<f32>(air.x + 0.035, air.yz)) > 0.0 && domeNear(air, domeDepth(high, air));
}

fn cloudExact(pos: vec3<f32>, high: f32) -> f32 {
  let air = airAt(pos.xz);
  let depth = domeDepth(high, air);
  if (high <= 0.0 || !domeNear(air, depth)) { return 0.0; }
  let at = noisePlace(pos, high);
  return domeMuch(domeFine(domeAt(at, high, air, depth), at, high, air, depth, 0.0), high, air, depth, ${raised ? "mix(8.0, 3.0, aloft)" : "8.0"}) * uni.u[11].z;
}
`;

/** The lights that come to the clouds, before the walk: all but how the sky's own is read. */
const lightsWgsl = (skyLight: string) => /* wgsl */ `    let sunLeft = 1.0 - uni.u[15].z;
    // (The sun as it is at the clouds' own height: a low one is far less red there than at sea.)
    let tSunHere = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 2.4, sunDir.y), 0.0).rgb;
    let sunHeld = solarSpectrum * sunIllum * sunLeft * ${SUN_SHARE_WGSL} * extra.e[10].w;
    let sunIn = sunHeld * tSunHere / (4.0 * PI);
${skyLight}    skyMean *= uni.u[9].w / 1.16;
    // The land under them: lit by what comes down between the clouds, and by what they throw back to it.
    let closed = smoothstep(0.2, 0.85, uni.u[11].x);
    let landMean = extra.e[10].xyz * (sunHeld * tSunGround * max(sunDir.y, 0.0) / PI + skyMean) * (1.0 - BACK * closed) / (1.0 - extra.e[10].xyz * BACK * closed);
`;

/** The same places' sky, from the table that is made for the eye's height. */
const SKY_LIGHT_WGSL = /* wgsl */ `    // The sky from above, all of it: overhead, and round about.
    var skyMean = zenithSkyCol * 0.3;
    for (var i = 0; i < 4; i++) {
      let round = f32(i) * 1.5708 + 0.785;
      skyMean += textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3<f32>(cos(round), 0.7, sin(round)))), 0.0).rgb * 0.175;
    }
`;

/** How bright a point of the cloud is: `rad`. faces: how far its skin is turned to the sun, as a factor. (The ground's views were fitted without: seen from there, what is lit by a low sun does face it.) */
const litWgsl = (faces = "") => /* wgsl */ `        // Light that has been thrown about many times soaks through a cloud as warmth does through a wall: how much of it is at a point is
        // how much cloud lies on the way to the side it can leave by, against how much there is on both sides. Three lights soak in: the
        // sun's, the sky's from above and the land's from below. The numbers are fitted to lab/reference.ts (fifteen views at once; two
        // more, never shown to the fit, came out as near).
        let way = domeShade(p, sunDir, air);
        let tau = way * SIGMA;
        let thick = SOAK * uni.u[11].z;
        let up = thick * max(depth, 0.0);
        let down = thick * 0.52 * max(c.foot - domeLevel(air, c.lumps), 0.0);
        let toSun = SOAK * way;
        // (What is thin holds none of it: light goes through before it has been thrown about.)
        let whole = thick * max(domeTop(air.x, air.y), 0.0);
        let holds = whole / (whole + 2.03);
        let first = 0.8 * p0 * exp(-tau * 0.38) + 0.246 * p1 * exp(-tau * 0.042);
        let soaked = (2.75 * max(sunDir.y, 0.0) + 1.2${faces}) * (down + LEAVES) / (toSun + down + 2.0 * LEAVES) + 0.67${faces} * exp(-toSun * 1.91);
        let both = up + down + 2.0 * LEAVES;
        let rad = sunIn * exp(-others * OTHERS) * (first + soaked * holds)
          + skyMean * 1.24 * (down + LEAVES) / both
          + landMean * 1.1 * (up + LEAVES) / both * mix(0.6, 1.0, smoothstep(0.1, 0.85, folds));
`;

export const DOMES_FORM: CloudForm = {
  volume: "sunWayTex",
  top: `CLOUD_BOT + ${DOMES_DEEP_M}.0`,
  haze: "0.00002",
  body: domesBody(false),
  walk: /* wgsl */ `${lightsWgsl(SKY_LIGHT_WGSL)}    var lastSkin = -1000.0;
    var lastDist = dist;
    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < 0.025) { break; }
      let farFade = 1.0 - smoothstep(38000.0, 66000.0, dist);
      if (farFade <= 0.001) { break; }
      // How far it is to the skin is known everywhere: long strides through open air, short ones where a cloud begins.
      let stride = clamp(zenithFine + max(0.0, dist - 2200.0) * 0.013, 18.0, 760.0);
      let p = ro + rd * dist;
      let high = length(p) - R_EARTH - CLOUD_BOT;
      let air = airAt(p.xz);
      let depth = domeDepth(high, air);
      let stick = 0.68 * domeLumps(air);
      if (high <= 0.0 || !domeNear(air, depth)) {
        lastSkin = min(depth, -1.0);
        lastDist = dist;
        let open = -depth - stick;
        dist += max(stride * 0.9, min(open, max(stride * 3.0, open * 0.8))) * (0.8 + 0.2 * fract(jitter + f32(s) * 0.618));
        continue;
      }
      let at = noisePlace(p, high);
      // (Seen through cloud, small lumps are lost as they are far off: the less light still comes through, the farther.)
      let c = domeFine(domeAt(at, high, air, depth), at, high, air, depth, dist / max(transmittance, 0.05));
      let skin = c.skin;
      let folds = c.folds;
      // Where a stride has gone in through the skin, go back to it: else the strides show on a wall as steps.
      if (lastSkin < 0.0 && skin > 25.0) {
        dist = mix(lastDist, dist, lastSkin / (lastSkin - skin)) + 20.0 * jitter;
        lastSkin = 1.0;
        continue;
      }
      lastSkin = skin;
      lastDist = dist;
      // (A near one has a crisp edge; far off, one finer than a step would flicker.)
      let d = domeMuch(c, high, air, depth, clamp(dist * 0.005, 8.0, 60.0)) * uni.u[11].z * farFade;
      let stepNow = stride * mix(0.42, 1.0, smoothstep(40.0, 260.0, abs(skin))) * (0.8 + 0.4 * fract(jitter + f32(s) * 0.618));
      if (d > 0.002) {
${litWgsl()}        let stepTrans = exp(-d * SIGMA * stepNow);
        accumLight += transmittance * rad * (1.0 - stepTrans);
        let w = transmittance * (1.0 - stepTrans);
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      }
      dist += stepNow;
    }`,
  // Thin cloud of ice, 9 km up: fibres drawn out long by the wind there, in fields with open sky between them.
  veil: /* wgsl */ `  var cirrusHdr = vec3<f32>(0.0);
  var cirrusTrans = 1.0;
  if (rd.y > 0.03) {
    let far = 9200.0 / rd.y;
    let place = (ro.xz + rd.xz * far + extra.e[14].zw + uni.u[14].xy * 90.0 + uni.u[13].xy * 1.8) * 0.00001;
    let along = extra.e[8].zw;
    let field = textureSampleLevel(weatherTex, linWrapSampler, place * 1.3, 0.0);
    let turned = vec2<f32>(dot(place, along), dot(place, vec2<f32>(-along.y, along.x)));
    let bent = turned + (field.bb - 0.5) * vec2<f32>(0.05, 0.07);
    let fibre = textureSampleLevel(weatherTex, linWrapSampler, bent * vec2<f32>(0.7, 5.0), 0.0).a * 0.62
      + textureSampleLevel(weatherTex, linWrapSampler, bent * vec2<f32>(1.3, 11.0) + 0.3, 0.0).a * 0.38;
    let patches = smoothstep(0.46, 0.86, field.b * 0.6 + field.a * 0.4 + 0.06);
    let thin = patches * smoothstep(0.36, 0.86, fibre) * smoothstep(0.03, 0.2, rd.y) * 0.42 * effTrans;
    cirrusHdr = (solarSpectrum * tSunGround * (1.0 - uni.u[15].z) * (0.42 + 0.58 * p0 * 1.4) + horizSkyCol * 1.5) * thin * 0.2;
    cirrusTrans = 1.0 - thin * 0.62;
  }`,
};

/** The sky's light on the clouds is the ground's table's: that of a high eye is dark, for most of the air is under it. */
const GROUND_LIGHT_WGSL = SKY_LIGHT_WGSL.replaceAll("skyViewLutTex", "groundViewTex");

/** The same clouds for an eye anywhere: under, among or above them (sky/anywhere.ts). */
export const DOMES_ANYWHERE: CloudForm = {
  volume: DOMES_FORM.volume,
  top: DOMES_FORM.top,
  haze: DOMES_FORM.haze,
  body: domesBody(true),
  walk: /* wgsl */ `${lightsWgsl(GROUND_LIGHT_WGSL)}    // (An eye in a cloud has not come in through its skin just now.)
    var lastSkin = select(-1000.0, 1.0, tStart == 0.0);
    var lastDist = dist;
    // (Cloud right at the eye counts from the eye on, not from the first look.)
    var before = select(0.0, dist, tStart == 0.0);
    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < 0.025) { break; }
      let farFade = 1.0 - smoothstep(mix(38000.0, 60000.0, aloft), mix(66000.0, 120000.0, aloft), dist);
      if (farFade <= 0.001) { break; }
      // (Among them a ray can go level for a hundred kilometres: its strides grow with the way and, a little, with their number.)
      let stride = mix(clamp(zenithFine + max(0.0, dist - 2200.0) * 0.013, 18.0, 760.0), min(3.0 + 0.02 * dist, 900.0) * (1.0 + 2.0 * pow(f32(s) / f32(maxSteps), 3.0)), aloft);
      let p = vec3<f32>(rd.x * dist, eyeHigh + rd.y * dist, rd.z * dist);
      let high = over(p);
      if (high <= 0.0 && dist < cut.rise) {
        // Down through the base and out below it: on to where the ray comes up into the clouds again, if it does.
        before = 0.0;
        lastSkin = -1.0;
        dist = cut.rise + stride * jitter;
        lastDist = dist;
        continue;
      }
      let air = airAt(p.xz);
      let depth = domeDepth(high, air);
      let stick = 0.68 * domeLumps(air);
      let dice = fract(jitter + f32(s) * 0.618);
      if (high <= 0.0 || !domeNear(air, depth)) {
        before = 0.0;
        lastSkin = min(depth, -1.0);
        lastDist = dist;
        dist += clamp(-depth - stick, stride * 0.9, mix(stride * 3.0, 1.0e9, aloft)) * mix(0.8 + 0.4 * dice, 0.8 + 0.2 * dice, aloft);
        continue;
      }
      let at = noisePlace(p, high);
      let c = domeFine(domeAt(at, high, air, depth), at, high, air, depth, dist / max(transmittance, 0.05));
      let skin = c.skin;
      let folds = c.folds;
      if (lastSkin < 0.0 && skin > mix(25.0, min(25.0, stride), aloft)) {
        dist = mix(lastDist, dist, lastSkin / (lastSkin - skin)) + mix(20.0, min(20.0, stride), aloft) * jitter;
        lastSkin = 1.0;
        continue;
      }
      lastSkin = skin;
      lastDist = dist;
      // (A softer rim far off takes nothing from the cloud: it is moved out by half of what it is wider. From above most of a cloud is rim.)
      let rim = clamp(dist * mix(0.005, 0.002, aloft), mix(8.0, 3.0, aloft), mix(60.0, 30.0, aloft));
      var seen = c;
      seen.skin += (rim - 3.0) * 0.5 * aloft * mix(3.6, 1.0, smoothstep(80.0, 600.0, high));
      let d = domeMuch(seen, high, air, depth, rim) * uni.u[11].z * farFade;
      // (Along a wall of cloud its skin says how far one can go: in short steps the walk would end beside it.)
      var stepNow = max(stride * mix(0.42, 1.0, smoothstep(40.0, 260.0, abs(skin))), -skin * 0.5 * aloft) * (0.8 + 0.4 * dice);
      // (Under the level at which water comes out there is nothing yet: on by what is missing to it, or a level way along the base would end in open sky.)
      if (d <= 0.002 && skin > 0.0) { stepNow = max(stepNow, 2.0 * (domeLevel(air, c.lumps) - c.foot) * aloft * (0.8 + 0.4 * dice)); }
      if (d > 0.002) {
        // (In the mist at a cloud's foot how thick it is says how far one can go. A rim is as thin, but must not be leapt over.)
        stepNow = max(stepNow, aloft * smoothstep(60.0, 160.0, skin) * min(0.08 / (d * SIGMA), min(12.0 + 0.12 * dist, 15.0 / max(abs(rd.y), 0.01))));
        front = min(front, dist - before);
${litWgsl(" * faces").replace("        let tau = way * SIGMA;", "        let tau = way * SIGMA;\n        let faces = mix(1.0, clamp((depth - outside) / 67.5, 0.0, 1.0), aloft);")}        // (It ends where the scene stands, to the metre.)
        let stepTrans = exp(-d * SIGMA * (min(stepNow, tEnd - dist) + before));
        accumLight += transmittance * rad * (1.0 - stepTrans);
        let w = transmittance * (1.0 - stepTrans);
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      }
      before = 0.0;
      dist += stepNow;
    }`,
  // The same ice at its true height: over the eye or under it, before the clouds where one looks down on both.
  veil: DOMES_FORM.veil
    .replace("  if (rd.y > 0.03) {\n    let far = 9200.0 / rd.y;", `  let iceFar = select(-1.0, (${ICE_M}.0 - eyeHigh) / rd.y, abs(rd.y) > 0.03);
  if (iceFar > 0.0 && iceFar < lim) {
    let far = iceFar;`)
    .replace("ro.xz + rd.xz", "rd.xz")
    .replace("smoothstep(0.03, 0.2, rd.y) * 0.42 * effTrans", `smoothstep(0.03, 0.2, abs(rd.y)) * mix(1.0, smoothstep(0.0, 1500.0, abs(${ICE_M}.0 - eyeHigh)), aloft) * 0.42 * select(effTrans, 1.0, eyeHigh > ${ICE_M}.0)`),
};

/** The same body for the cloud layer (layer/march.ts), with the banks a game has set up in it. */
export const DOMES_LAYER_WGSL = /* wgsl */ `${domesWgsl({
  cover: "f.cover", boil: "(f.time * 0.0045)", onMap: "f.seed - f.wind",
  inNoise: `vec3f(f.seed.x, 0.0, f.seed.y) - vec3f(f.wind.x, 0.0, f.wind.y) * (1.0 + high * ${lean("length(f.wind)")})`,
})}
/** x: how much of a cloud there is at a point, 0 to 1. y: its lumps there. soft: 0 for its true skin, or by how many metres it is blurred. */
fn domesAt(p: vec3f, soft: f32) -> vec2f {
  let high = p.y + dot(p.xz, p.xz) / (2.0 * radius) - base;
  if (high <= 0.0 || high >= top - base) { return vec2f(0.0); }
  var air = airAt(p.xz);
  let local = p.xz - f.wind * (1.0 + high * ${lean("length(f.wind)")});
  let away = length(local);
  // (A clear report takes them all away: at none, the level is over every hill.)
  let visible = smoothstep(0.0, 0.12, f.cover);
  let clearing = select(1.0, smoothstep(f.clearing * 0.76, f.clearing + 1.0, away), f.clearing > 0.0);
  air.x -= 0.5 * (1.0 - visible * mix(clearing, 1.0, smoothstep(0.34, 0.82, f.cover)));
  var depth = domeDepth(high, air);
  if (f.sculpt > 0.0 && away < BANKS * 0.5) {
    // A bank is a cloud like the others, with its own body: 1 deep inside, a half on its skin.
    let bank = textureSampleLevel(banks, linWrapSampler, vec3f(local / BANKS + 0.5, clamp(high / (top - base), 0.02, 0.98)), 0.0).r * visible;
    let own = (bank - 0.5) * 760.0;
    if (own > depth && bank > 0.02) {
      depth = own;
      air = vec3f(max(air.x, 0.03 + 0.24 * bank), 2300.0, air.z);
    }
  }
  if (depth <= -0.55 * domeLumps(air) - soft) { return vec2f(0.0); }
  let at = noisePlace(vec3f(p.x, high, p.z), high);
  let body = domeBody(at, depth, air);
  var skin = body.x;
  var folds = body.y;
  let far = length(p);
  if (soft == 0.0 && abs(skin) < 130.0) {
    let a = textureSampleLevel(detailTex, linWrapSampler, at * 0.00145 - vec3f(0.0, f.time * 0.0029, 0.0), 0.0);
    let small = a.r * 0.6 + a.g * 0.28 + a.b * 0.12 - 0.5;
    skin += mix(small * 200.0, -small * 300.0, 1.0 - smoothstep(60.0, 420.0, high)) * mix(0.35, 1.0, smoothstep(0.03, 0.12, air.x)) * (1.0 - smoothstep(16000.0, 26000.0, far));
    folds += small * 1.2;
  }
  // (No crisper than the shells lie apart, or they show on a wall as steps.)
  let edge = clamp(far * 0.02, 30.0, 220.0);
  return vec2f(smoothstep(-soft, max(edge, soft), skin) * domeFoot(high, air, body.y) * domeThere(air), folds);
}

fn density(p: vec3f, fine: bool) -> f32 { return domesAt(p, select(40.0, 0.0, fine)).x; }

/**
 * How much of the sun comes in to a point: what the cloud towards it leaves, and what has gone round about. The farther a sample, the
 * softer: with a hard one, a line runs over a cloud's flat foot where the way to the sun just misses its top.
 */
fn lightAt(p: vec3f) -> f32 {
  let folds = domesAt(p, 0.0).y;
  let near = domesAt(p + f.sun * 45.0, 25.0).x * 90.0 + domesAt(p + f.sun * 150.0, 80.0).x * 170.0;
  let tau = (near + domesAt(p + f.sun * 420.0, 230.0).x * 420.0) * 0.011 + 0.7 * (1.0 - smoothstep(0.2, 0.75, folds));
  let above = (near + (domesAt(p + vec3f(f.sun.x * 260.0, 420.0, f.sun.z * 260.0), 300.0).x + domesAt(p + vec3f(f.sun.x * 520.0, 1000.0, f.sun.z * 520.0), 420.0).x) * 520.0) * 0.0019;
  return exp(-tau) * 0.8 + exp(-above) * (0.13 + 0.17 * smoothstep(0.1, 0.85, folds));
}
`;
