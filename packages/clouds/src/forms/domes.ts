// Fair-weather clouds with a flat base and a round top, large and small, that change slowly.

import { SUN_SHARE_WGSL } from "../air/constants.ts";
import { NUM } from "../sky/numbers.ts";
import { type CloudForm, DOMES_LEAN, MOST_LEAN } from "./form.ts";
import { BASE, DEEP, ICE, KIND_WGSL, MIDDLE, ROWS, SWELLS } from "./kind.ts";
import { HASH_2D_WGSL } from "./noise.ts";
import { STORMS, STORM_SPAN_WGSL, solidsWgsl } from "./solids.ts";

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
  /** What kind of cloud it is (kind.ts), where that may change: the names of its numbers. Without it they are fair-weather clouds. */
  kind?: typeof KIND_WGSL;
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
const domesWgsl = (ask: DomesWiring, k = ask.kind) => /* wgsl */ `${ask.raised ? UNLIKE_WGSL : ""}
${k ? `/** Of a grey sky, at the place whose air was last asked for. x: how high its base lies there, y: how far its top does from the lid, z: a noise for shreds, w: how thin it is for the light, as a share of its height. */
var<private> shelf: vec4<f32> = vec4<f32>(0.0);
/** How far the place last asked for is that sheet's, 0 to 1, and not a tower's or a storm's that stands in it: those have a foot, a light and lumps of their own (solids.ts). */
var<private> sheeted: f32 = 1.0;
/** What of a height in it counts as cloud for the light. */
fn thinned() -> f32 { return select(1.0, mix(1.0, shelf.w, sheeted), ${k.shelves} > 0.0); }
/** How high the base lies there over the lowest there is, metres. */
fn risen() -> f32 { return select(0.0, shelf.x * sheeted, ${k.shelves} > 0.0); }
/** Whether the sky has such a sheet, 0 to 1: a kind may be on its way into another. And whether the place last asked for is in it. */
fn shelved() -> f32 { return smoothstep(0.0, 90.0, ${k.shelves}); }
fn asSheet() -> f32 { return select(0.0, shelved() * sheeted, ${k.shelves} > 0.0); }
` : ""}/** The weather over a place. x: how far inside a cloud it stands (under 0: beside it), y: how high the air carries it, z: a slow noise. */
fn airAt(xz: vec2<f32>) -> vec3<f32> {
  let boil = ${ask.boil};
  let uvA = (xz + ${ask.onMap}) * 0.000038;
  let a = textureSampleLevel(weatherTex, linWrapSampler, uvA, 0.0);
  let b = textureSampleLevel(weatherTex, linWrapSampler, uvA * 1.44 + vec2<f32>(0.37 + boil * 0.016, 0.11 - boil * 0.012), 0.0);
  // (From the second only its broad land: two fine ones over each other would leave gaps between them, whatever each is by itself.)
${k ? "" : `  let cover = ${ask.cover};\n`}  // (A sky that closes is a low lid: the more of it is cloud, the less of it is a tower.)
  let lift = smoothstep(0.2, 0.9, a.g * 0.7 + b.g * 0.3);
  let level = ${k?.level ?? "0.79 - 0.41 * cover - 0.2 * smoothstep(0.64, 0.86, cover)"};
  // (High only where the broad land carries it. One small hill that stood up by itself was a column with a skirt: smoke, not weather.)
  let broad = smoothstep(-0.06, 0.16, a.b * 0.7 + b.b * 0.3 - level);
  let reach = mix(${k?.low ?? "700.0"}, ${k?.high ?? "2300.0"}, lift * lift * broad) * mix(0.72, 1.0, broad)${k ? "" : " * mix(1.0, 0.55, smoothstep(0.55, 0.8, cover))"};${k ? `
  // (Rolls lie along the wind, bent by the broad land; the air takes them along their own length.)
  var bars = 0.0;
  if (${k.rolls} > 0.0) { bars = ${k.rolls} * cos(6.2832 * dot(xz + ${ask.onMap}, ${k.across}) / ${k.wave} + 9.0 * (a.b + b.b) + 3.0 * a.r) * (0.25 + 1.1 * smoothstep(0.3, 0.7, a.g * 0.5 + b.g * 0.3 + b.a * 0.2)); }` : ""}
${k ? `  // (Bellies some three kilometres wide, with smaller ones on them.)
  // (At the rim of a gap it hangs low and thick, or the gap would be torn wide open.)
  if (${k.shelves} > 0.0) {
    let whole = smoothstep(0.0, 0.2, a.r * 0.7 + b.b * 0.3 - level);
    let fine = a.r - a.b;
    let belly = smoothstep(0.27, 0.62, a.g * 0.5 + b.g * 0.38 + fine * 0.45 + 0.06 + bars * 1.5);
    shelf = vec4<f32>(${k.under} * shelved() + ${k.shelves} * (1.0 - belly) * whole, 0.0, a.a * 0.5 + b.r - b.b, 1.0);
    // (However thin, it stays a cloud. And most of that is how loose it is there: its top sinks but a little, or from above it would be all ravines.)
    let drop = min(${k.thins} * shelved() * whole * (1.0 - belly * smoothstep(0.1, 0.7, a.b * 0.6 + b.g * 0.4)), 0.96 * ${k.lid} - shelf.x - 100.0);
    shelf.y = -500.0 * (1.0 - exp(-max(drop, 0.0) / 500.0));
${ask.raised ? `    // (From above it is not a floor but cells two kilometres wide, each with a round top.)
    shelf.y -= min(0.3 * ${k.thins}, 280.0) * (1.0 - smoothstep(-0.16, 0.18, fine)) * aloft;
` : ""}    shelf.w = (${k.lid} - drop - shelf.x) / max(${k.lid} + shelf.y - shelf.x, 1.0);
  }
` : ""}  ${k ? `var inside = a.r * 0.7 + b.b * 0.3 - level${ask.raised ? " + unlike(xz, uvA)" : ""} + bars;
  // (Low ones under a high sheet are torn: their rim follows the fine fibres.)
  if (${SWELLS} > 0.0) { inside += ${SWELLS} * (a.a - 0.5) * 0.08; inside *= 1.0 + ${SWELLS}; }
  // (A closed sheet has no holes: a dip in the land is a thin place in it.)
  if (${k.shelves} > 0.0) { inside = mix(inside + (a.a - 0.5) * 0.11 * shelved(), max(inside, 0.15), smoothstep(0.2, 0.14, level) * shelved()); }
  return vec3<f32>(inside` : "return vec3<f32>(a.r * 0.7 + b.b * 0.3 - level"}, reach, b.b);
}

/** How high a cloud stands so far inside its rim: steep at the rim, round on top. */
fn domeTop(inside: f32, reach: f32) -> f32 {
  // (A small one is wider than it is high.)
  return reach * mix(${k?.small ?? "0.45"}, 1.0, smoothstep(0.02, ${k?.full ?? "0.16"}, inside)) * select(1.0 - exp(-${k?.round ?? "5.5"} * inside), ${k?.round ?? "5.5"} * inside, inside < 0.0);
}

${k ? `/** How steep the hill at the place last asked for is, metres up for each to the side. */
var<private> flank: f32 = 1.0;
` : ""}/** Metres to the cloud's skin before it has any lumps, over 0 inside. (The way up to the top is longer than the way out where it is steep.) */
fn domeDepth(high: f32, air: vec3<f32>) -> f32 {
${k ? `  let inside = max(air.x, 0.0);
  let falls = exp(-${k.round} * inside);
  if (${k.exact} + ${k.rolls} <= 0.0 && ${k.lid} >= 20000.0) {
    var gentle = air.y * ${k.round} * falls / 3600.0 * (1.0 + 1.2 * ${SWELLS});
    // (Out in the open a hill's flank is that of a small one.)
    if (${k.towers} + ${STORMS} > 0.0) { flank = gentle * mix(1.0, 0.55, smoothstep(0.0, -0.06, air.x)); }
    return (domeTop(air.x, air.y) - high) / sqrt(1.0 + gentle * gentle);
  }
  // (What a small one lacks in height makes the flanks of a large one steeper still.)
  let u = clamp((inside - 0.02) / (${k.full} - 0.02), 0.0, 1.0);
  let part = mix(1.0, mix(${k.small}, 1.0, u * u * (3.0 - 2.0 * u)), ${k.exact}) * ${k.round} * falls + ${k.exact} * (1.0 - ${k.small}) * 6.0 * u * (1.0 - u) / (${k.full} - 0.02) * (1.0 - falls);
  let steep = length(vec2<f32>(air.y * part * (1.0 + 0.35 * ${k.exact} + 0.4 * shelved() * smoothstep(0.14, 0.2, ${k.level})) / 3600.0, air.y * part * ${k.rolls} * 6.2832 / ${k.wave}));
  let hill = (domeTop(air.x, air.y) - high) / sqrt(1.0 + steep * steep);
  // (The lid bends the tops over, not the flanks: so it is still metres to the skin.)
  let under = select(${k.lid} - high, (${k.lid} + shelf.y - high) * mix(1.0, ${ask.raised ? "mix(0.94, 0.9, aloft)" : "0.94"}, shelved()), ${k.shelves} > 0.0);
  if (${k.towers} + ${STORMS} + ${k.shelves} > 0.0) { flank = select(steep, 0.0, under < hill); }
  let bends = max(${k.bend} - abs(hill - under), 0.0);
  return min(hill, under) - 0.25 * bends * bends / ${k.bend};` : `  let steep = air.y * 5.5 * exp(-5.5 * max(air.x, 0.0)) / 3600.0;
  return (domeTop(air.x, air.y) - high) / sqrt(1.0 + steep * steep);`}
}

${k ? solidsWgsl(ask.onMap) : ""}/** How far its lumps stand out and its folds go in, metres: a small cloud has small ones.${k ? " (A tower or a storm has its own, whatever sheet it stands in.)" : ""} */
fn domeLumps(air: vec3<f32>) -> f32 { return ${k ? `(${k.lumps}${ask.raised ? " + 130.0 * aloft * asSheet()" : ""} + select(0.0, max(330.0 - ${k.lumps}, 0.0) * (1.0 - sheeted), ${k.towers} + ${STORMS} > 0.0))` : "330.0"} * smoothstep(-0.02, 0.23, air.x)${k ? " * rough" : ""}; }

${k ? `/** What the bulges did to the skin of the place last asked for, metres. */
var<private> bulged: f32 = 0.0;
/** The great bulges of a tower (none but where there is height for them), metres out of its skin. */
fn domeBulge(at: vec3<f32>, air: vec3<f32>) -> f32 {
  if (${k.bulges} <= 0.0 || domeBulges(air) <= 0.0) { return 0.0; }
  let s = textureSampleLevel(shapeTex, linWrapSampler, at * 0.00012${phase(ask.raised, 0.00012)} + vec3<f32>(0.37, -${ask.boil} * 0.12, 0.61), 0.0);
  return (clamp((s.g * 0.75 + s.b * 0.25 - 0.24) * 2.1, 0.0, 1.0) * 1.6 - 0.8) * domeBulges(air);
}
fn domeBulges(air: vec3<f32>) -> f32 {
  if (${k.bulges} <= 0.0) { return 0.0; }
  return ${k.bulges} * smoothstep(0.1, 0.22, air.x) * smoothstep(1800.0, 3600.0, air.y);
}

` : ""}/** Where a point stands in the noises: they go with the wind, the tops a little faster. */
fn noisePlace(pos: vec3<f32>, high: f32) -> vec3<f32> {
${k ? `  if (${STORMS} > 0.0 && moored.z > 0.5) { return pos + vec3<f32>(moored.x, 1800.0 - ${BASE}, moored.y); }\n` : ""}  return pos + ${ask.inNoise};
}

/** x: metres inside the cloud's skin; y: its lumps there, 1 on a lump, 0 in a fold. */
fn domeBody(at: vec3<f32>, ${k ? "own" : "depth"}: f32, air: vec3<f32>) -> vec2<f32> {${k ? "\n  // (None stands out so far that it would come off.)\n  let great = max(domeBulge(at, air), -0.4 * domeBulges(air)) - max(-own - 0.25 * domeBulges(air), 0.0) * 2.0 * smoothstep(0.0, 300.0, domeBulges(air));\n  bulged = great;\n  let depth = own + great;" : ""}
  let s = textureSampleLevel(shapeTex, linWrapSampler, at * 0.00022${phase(ask.raised, 0.00022)} + vec3<f32>(0.0, -${ask.boil} * 0.22, 0.0), 0.0);
  let lumps = clamp((mix(s.b, s.g, smoothstep(0.03, 0.2, air.x)) * 0.8 + s.a * 0.2 - 0.24) * 2.1, 0.0, 1.0);
  // (A fold never goes through to the base, or there would be a hole in the cloud.)
  // (And a lump that stands out farther than it is fast would be a speck beside it: past a third of its height there is less and less of it.)
  let most = domeLumps(air);
  // (Measured as depth is, across the skin and not straight up: on a steep flank that is far less than its height.)
  let floor0 = domeDepth(${k ? "risen()" : "0.0"}, vec3<f32>(max(air.x, 0.0), air.yz));
  let out = max((lumps * 1.75 - 0.85) * most, -0.6 * ${k ? `select(floor0, max(floor0 - 230.0 * shelved(), min(floor0, 0.0) * (1.0 - shelved())), ${k.shelves} > 0.0)` : "floor0"}) - max(-depth - 0.3 * most, 0.0) * 2.0;
  return vec2<f32>(depth + out, ${k ? `select(lumps, mix(lumps, clamp(0.5 + great / max(domeBulges(air), 1.0) * 0.6, 0.0, 1.0), 0.6 * smoothstep(0.0, 300.0, domeBulges(air))), ${k.bulges} > 0.0)` : "lumps"});
}

/** How much of a cloud there is at all so near its rim. (A hill that only just comes up through the level would be a speck.) */
fn domeThere(air: vec3<f32>) -> f32 { let much = smoothstep(${ask.begins && k ? `${ask.begins[0]}, select(${ask.begins[1]}, mix(${ask.begins[1]}, 0.13, shelved()), ${k.shelves} > 0.0)` : (ask.begins ?? [0.015, 0.12]).join(", ")}, air.x); return much * much; }

/** The flat base: the air's level at which water comes out, almost the same everywhere. */
fn domeLevel(air: vec3<f32>, lumps: f32) -> f32 { ${k ? `
  // (And a wide belly has smaller ones on it.)
  let level = air.z * 50.0 + (1.0 - lumps) * (90.0 + 0.3 * ${k.shelves} * sheeted + 80.0 * ${SWELLS}) - ${k.hang} * (smoothstep(0.0, 0.3, air.x) - 1.0) + risen();
  // (Where a sheet is thin its folds go no farther into it: a hole a few metres wide would be a prick in it.)
  return select(level, mix(level, min(level, mix(${k.lid} + shelf.y, risen(), 0.72) + 2000.0 * (1.0 - sheeted)), shelved()), ${k.shelves} > 0.0);
}` : "return air.z * 50.0 + (1.0 - lumps) * 90.0; }"}
fn domeFoot(high: f32, air: vec3<f32>, lumps: f32) -> f32 {
  let level = domeLevel(air, lumps);
  return smoothstep(level, level + 50.0, high)${ask.grows ?? ""};
}

/** The cloud at a place. skin: metres inside it, under 0 outside. lumps: of its body, folds: with the small ones too, 1 on a lump and 0 in a fold. foot: its height as the base takes it. */
struct Dome { skin: f32, lumps: f32, folds: f32, foot: f32 };

/** Whether a lump could stand out so far. */
fn domeNear(air: vec3<f32>, depth: f32) -> bool { return depth > -${ask.sticks ?? 0.55} * domeLumps(air)${k ? " - 0.8 * domeBulges(air)" : ""}; }

${k ? `/** The lumps of the place last asked for: what they put on the skin, and how high they are there. */
var<private> lumped: vec2<f32>;
` : ""}fn domeAt(at: vec3<f32>, high: f32, air: vec3<f32>, depth: f32) -> Dome {
${k ? `  // (An anvil has none.)\n  if (${STORMS} > 0.0 && icy > 0.98) { bulged = 0.0; lumped = vec2<f32>(0.0, 0.5); return Dome(depth, 0.5, 0.5, high); }\n` : ""}  ${k ? "var" : "let"} body = domeBody(at, depth, air);
${k ? `  if (${STORMS} > 0.0) { body.y = mix(body.y, 0.5, icy); }\n  lumped = vec2<f32>(body.x - depth, body.y);\n` : ""}  return Dome(body.x, body.y, body.y, high);
}

/** How much of a cloud there is, 0 to 1. rim: over how many metres its edge goes from nothing to all. (What stands far out of the body is thin.) */
fn domeMuch(c: Dome, high: f32, air: vec3<f32>, depth: f32, rim: f32) -> f32 {
  let edge = rim + 0.6 * max(-depth, 0.0);
  return smoothstep(0.0, mix(edge * 3.6, edge, smoothstep(80.0, 600.0, high)), c.skin) * domeFoot(c.foot, air, c.lumps) * domeThere(${ask.frays ? `vec3<f32>(air.x + ${ask.frays}, air.yz)` : "air"});
}
`;

/** From the clouds' base to over the highest of them. */
export const DOMES_DEEP_M = 2700;

/** The lumps of the cloud layer lean before the wind, for each metre up, as a share of the way it has blown (`leanOf` in form.ts says the rest). */
const lean = (blown: string) => `min(${DOMES_LEAN}, ${MOST_LEAN} / max(${blown}, 1.0))`;

const SKY_WIRING: DomesWiring = {
  kind: KIND_WGSL,
  cover: "uni.u[11].x", boil: "uni.u[13].w", onMap: "extra.e[14].zw + uni.u[14].xy * 55.0 + uni.u[13].xy",
  inNoise: `vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w) + vec3<f32>(uni.u[14].x, 0.0, uni.u[14].y) * 32.0
    + vec3<f32>(uni.u[13].x, 0.0, uni.u[13].y) + vec3<f32>(extra.e[8].x, 0.0, extra.e[8].y) * high + vec3<f32>(0.0, 1800.0 - ${BASE}, 0.0)`,
  // (A crisp rim, frayed by the small lumps; and the walk looks a little farther out, for those stand on the large ones.)
  begins: [0.02, 0.06], sticks: 0.68,
  frays: "(clamp(c.folds, -0.4, 1.4) - 0.7) * 0.05 * (1.0 + " + SWELLS + ")",
  // (Rising air gives up its water little by little: a cloud is thin mist at its foot, and whole some hundred metres up.)
  grows: " * mix(0.25, 1.0, smoothstep(0.0, " + KIND_WGSL.mist + ", high - level))",
};
const DOMES_WGSL = /* @__PURE__ */ domesWgsl(SKY_WIRING);

/** The same body, for the way to a low sun (sky/sunway.ts). */
export const DOMES_SUN_WAY_WGSL = STORM_SPAN_WGSL + DOMES_WGSL;

/** Metres over the clouds' base of a place `name`. (From the middle of the earth a height is only good to half a metre: too little for a cloud right before the eye.) */
const highOf = (raised: boolean, name: string) => (raised ? `over(${name})` : `length(${name}) - R_EARTH - ${BASE}`);

/** How much a metre of cloud holds back light that goes every way at once, and what the skin itself does, in the same measure.
 */
const SOAK_WGSL = /* wgsl */ `const SOAK: f32 = 0.0031;
const LEAVES: f32 = 0.32;
const OTHERS: f32 = SIGMA * 0.1;`;

/** Light that has come through a deep sheet of cloud: slate, whatever it was above. */
const GREYED_WGSL = /* wgsl */ `
fn greyed(c: vec3<f32>) -> vec3<f32> { return dot(c, vec3<f32>(0.3, 0.5, 0.2)) * vec3<f32>(0.92, 1.0, 1.1); }
/** (Under a low sun it keeps more of its colour.) */
fn slate(c: vec3<f32>, gloom: f32, up: f32) -> vec3<f32> { return mix(c, greyed(c), min(gloom * 1.6, 1.0) * mix(1.0, 0.65, smoothstep(0.0, 0.35, (c.r - c.b) / max(c.r, 1e-4)) * smoothstep(0.35, 0.08, up))); }
`;
/** The air under a closed grey sky: not blue and bright, for the sun does not come there, but as grey as what comes down through the clouds. */
const GLOOM_WGSL = (raised: boolean) => /* wgsl */ `${raised ? `
/** 1 for an eye under them, 0 for one over them. */
fn sunk(eyeHigh: f32) -> f32 { return 1.0 - smoothstep(0.0, 1.0, (eyeHigh - ${BASE}) / ${DEEP}); }` : ""}
fn airUnder(open: vec3<f32>, zenith: vec3<f32>, sunHere: vec3<f32>, eyeHigh: f32, rd: vec3<f32>) -> vec3<f32> {
  if (${KIND_WGSL.gloom} <= 0.0) { return open; }
  // (Along the horizon it is as light or dark as the clouds are thin or thick over there.)
  let out = rd.xz / max(length(rd.xz), 0.05);
  let here = extra.e[14].zw + uni.u[14].xy * 55.0 + uni.u[13].xy;
  let thick = textureSampleLevel(weatherTex, linWrapSampler, (out * 5500.0 + here) * 0.000038, 0.0).g * 0.55 + textureSampleLevel(weatherTex, linWrapSampler, (out * 10500.0 + here) * 0.000038, 0.0).b * 0.45;
  let tone = mix(1.45, 0.7, smoothstep(0.25, 0.72, thick));
  let shut = ${KIND_WGSL.shut};
  let isNight = uni.u[15].x;
  let down = (sunHere * ${SUN_SHARE_WGSL} * extra.e[10].w * ${ICE}.w * (1.0 - uni.u[15].z) * select(vec3<f32>(1.0), ${NUM.keyOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0) * select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0) * max(uni.u[7].y, 0.0) / PI + zenith * uni.u[9].w / 1.16) * (1.0 - shut) / (1.0 - extra.e[10].xyz * shut);
  return mix(open, greyed(down) * tone * mix(0.62, 0.42, ${KIND_WGSL.falls}), ${KIND_WGSL.gloom}${raised ? ` * sunk(eyeHigh)` : ""});
}
`;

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
fn farWayLow(xz: vec2<f32>, tall: f32, aheadM: f32) -> vec2<f32> {
  if (${NUM.lowWayOn} <= 0.5) { return vec2<f32>(0.0); }
  let heading = ${NUM.lowHeading};
  let at = xz + ${NUM.lowOffset};
  let reach = ${NUM.lowReach};
  let a = dot(at, vec2<f32>(-heading.y, heading.x));
  let s = dot(at, heading);
  let alt = tall + dot(xz, xz) / (2.0 * R_EARTH);
  let h0 = alt - s * ${NUM.lowSunTan} - (s * s) / (2.0 * R_EARTH);
  let sSample = s + aheadM * max(length(${NUM.lowSun}.xz), 0.1);
  let u = a / reach * 0.5 + 0.5;
  let v = (h0 - ${NUM.lowRowMin}) / max(${NUM.lowRowSpan}, 1.0);
  let w = sSample / reach * 0.5 + 0.5;
  let edge = max(max(abs(u * 2.0 - 1.0), abs(v * 2.0 - 1.0)), abs(w * 2.0 - 1.0));
  if (edge >= 1.0) { return vec2<f32>(0.0); }
  return textureSampleLevel(lowWayTex, linClampSampler, vec3<f32>(u, v, w), 0.0).rg * (1.0 - smoothstep(0.9, 0.99, edge));
}
fn farWay(xz: vec2<f32>, tall: f32) -> vec2<f32> {
  let lowMix = ${NUM.lowWayMix};
  var highWay = vec2<f32>(0.0);
  if (extra.e[19].w > 0.0 && lowMix < 1.0) {
    let sun = extra.e[17];
    let heading = extra.e[18].xy;
    let at = xz + extra.e[18].zw;
    let along = dot(at, heading);
    let place = vec2<f32>(dot(at, vec2<f32>(-heading.y, heading.x)) / extra.e[19].x, (tall * length(sun.xz) - along * sun.y - extra.e[19].z) / extra.e[19].y);
    let out = at + sun.xz * sun.w;
    let high = (tall + sun.y * sun.w + dot(out, out) / (2.0 * R_EARTH) - ${BASE}) / ${DEEP};
    let way = textureSampleLevel(sunWayTex, linClampSampler, vec3<f32>(place * 0.5 + 0.5, high), 0.0).rg * clamp((1.0 - high) * ${WAY_SLICES}.0, 0.0, 1.0);
    let edge = max(abs(place.x), abs(place.y));
    highWay = way * extra.e[19].w * (1.0 - smoothstep(0.9, 0.99, edge));
  }
  if (lowMix > 0.0) {
    return mix(highWay, farWayLow(xz, tall, extra.e[17].w), lowMix);
  }
  return highWay;
}`;

const RAISED_WGSL = /* wgsl */ `
/** 0 for an eye near the ground, 1 for one well above it: with it goes all that is only for the ground, or only for the air. */
var<private> aloft: f32 = 0.0;
/** Of the point last lit: the depth of the cloud 150 m on towards the sun. */
var<private> outside: f32 = 0.0;
fn over(q: vec3<f32>) -> f32 { return q.y + dot(q.xz, q.xz) / (2.0 * R_EARTH) - ${BASE}; }
`;

const fineWgsl = (raised: boolean) => /* wgsl */ `/** The small lumps, for the eye. far: metres from it. (They are only for the skin: deep inside they would change nothing, and far off they are finer than the picture.) */
fn domeFine(coarse: Dome, at: vec3<f32>, high: f32, air: vec3<f32>, depth: f32, far: f32) -> Dome {
  var c = coarse;
  // (Where a large lump ends its skin is drawn in to a third, and small ones with it: they are given back what that takes from them.)
  if (${STORMS} > 0.0 && icy > 0.98) { return c; }
  let drawn = 1.0 + 1.5 * smoothstep(0.2, 0.4, -depth / max(domeLumps(air), 1.0));
  if (${STORMS} + ${KIND_WGSL.towers} > 0.0 && far >= 22000.0) { return c; }
  let over = high - risen();
  if (far >= 26000.0 || c.skin <= -130.0 * drawn || (c.skin >= 130.0 && over >= 420.0)) { return c; }
  let boil = vec3<f32>(0.0, -uni.u[13].w * 0.65, 0.0);
  let a = textureSampleLevel(detailTex, linWrapSampler, at * 0.00145${phase(raised, 0.00145)} + boil, 0.0);
  let small = a.r * 0.6 + a.g * 0.28 + a.b * 0.12 - 0.5;
  // (Round lumps above, torn shreds at the lower rim, each of a noise of its own: with one for both, turned inside out, they would undo
  // each other halfway up and leave a band as smooth as glass. At a thin rim they would come loose as drops.)
  let shreds = a.a * 0.5 + a.g * 0.32 + a.b * 0.18 - 0.5;
  let torn = 1.0 - smoothstep(60.0, 420.0, over);
  var holds = mix(0.35, 1.0, smoothstep(0.03, 0.12, air.x)) * drawn * rough;
  let near = 1.0 - smoothstep(16000.0, 26000.0, far);
  // (The bellies of a wide sheet are smooth; what is torn gathers in the folds between them.)
  var calm = 1.0;
  if (${KIND_WGSL.shelves} > 0.0) { calm = mix(1.0, mix(0.5, 1.0, smoothstep(0.1, 0.7, (shelf.x - ${KIND_WGSL.under}) / ${KIND_WGSL.shelves})), asSheet()); holds *= mix(1.0, 0.3, torn * asSheet() * smoothstep(0.06, 0.2, air.x)); }
  c.folds += small * 1.6 * near * calm;
  c.foot += small * 260.0 * near * calm;
  c.skin += mix(small * 200.0, -shreds * 300.0, torn) * holds * near;
  // (Where shapes are dear only near the skin, for they reach no farther than a hundred metres.)
  if (far < 14000.0 && (${STORMS} + ${KIND_WGSL.towers} <= 0.0 || abs(c.skin) < 120.0 || over < 260.0)) {
    // (The finer ones are drawn along by the turning air of the larger: shreds, not grains.)
    let curled = at + (a.wxy - 0.5) * vec3<f32>(90.0, 60.0, 90.0);
    let b = textureSampleLevel(detailTex, linWrapSampler, curled * 0.0047${phase(raised, 0.0047)} + boil * 2.0, 0.0);
    let fades = 1.0 - smoothstep(8000.0, 14000.0, far);
    let least = (b.r * 0.7 + b.g * 0.3 - 0.5) * fades;
    c.skin += mix(130.0 * least, -150.0 * (b.a * 0.5 + b.g * 0.3 + b.b * 0.2 - 0.5) * fades, torn) * holds;
    c.foot += least * 170.0 * calm;
    c.folds += least * 0.7 * calm;
    if (far < 7000.0 && (abs(c.skin) < 70.0 || over < 300.0)) {
      let e = textureSampleLevel(detailTex, linWrapSampler, (curled + (b.wxy - 0.5) * 24.0) * 0.0157${phase(raised, 0.0157)} + boil * 5.0, 0.0);
      let goes = 1.0 - smoothstep(3000.0, 7000.0, far);
      let finest = (e.r * 0.6 + e.g * 0.4 - 0.5) * goes;
      c.skin += mix(50.0 * finest, -70.0 * (e.a * 0.5 + e.g * 0.5 - 0.5) * goes, torn) * max(holds, 1.0);
      c.foot += finest * 80.0 * calm;
      c.folds += finest * 0.35 * calm;${raised ? CLOSE_WGSL : ""}
    }
  }
  return c;
}

`;
/**
 * Torn shreds under a rainy sky (pannus), which drift a little faster than it. x: how much of a cloud there is, y: how bright it is, against the light
 * that comes down there; 0 where there can be none for some way.
 */
const SHREDS_WGSL = /* wgsl */ `
fn shredAt(pos: vec3<f32>, high: f32, hung: vec4<f32>, far: f32) -> vec2<f32> {
  if (${KIND_WGSL.shreds} <= 0.0 || far > 16000.0) { return vec2<f32>(0.0); }
  let up = high / max(hung.x, 1.0);
  // (They come in troops, and thin out up to the base: none has a top or a foot that is cut.)
  let troop = (smoothstep(0.3, 0.75, hung.z) - 1.0 + ${KIND_WGSL.shreds}) * 0.8 - 0.75 * smoothstep(0.5, 0.95, up) - 0.5 * smoothstep(0.35, 0.0, up);
  if (troop <= -0.62) { return vec2<f32>(0.0); }
  let at = pos + vec3<f32>(extra.e[14].z, 0.0, extra.e[14].w) + vec3<f32>(uni.u[14].x, 0.0, uni.u[14].y) * 32.0 + vec3<f32>(uni.u[13].x, 0.0, uni.u[13].y) * 1.15;
  let s = textureSampleLevel(shapeTex, linWrapSampler, at * vec3<f32>(0.00023, 0.0006, 0.00036) + vec3<f32>(0.0, -uni.u[13].w * 0.5, 0.0), 0.0);
  var body = troop + (s.r * 0.6 + s.g * 0.25 + s.b * 0.15 - 0.5) * 1.5;
  if (body <= -0.3) { return vec2<f32>(0.0, 1.0); }
  // (Torn: drawn along by the turning air, and the more so the thinner it is.)
  let a = textureSampleLevel(detailTex, linWrapSampler, (at + (s.wxy - 0.5) * 220.0) * vec3<f32>(0.0013, 0.0019, 0.0013), 0.0);
  let b = textureSampleLevel(detailTex, linWrapSampler, (at + (a.wxy - 0.5) * 110.0) * 0.0052, 0.0);
  let rags = (a.r * 0.45 + a.a * 0.55 - 0.5) * 1.1 + (b.r * 0.5 + b.a * 0.5 - 0.5) * 0.6 * smoothstep(12000.0, 4000.0, far);
  body += rags * mix(1.0, 0.35, smoothstep(0.0, 0.5, body));
  let much = smoothstep(0.0, 0.62, body);
  // (Light comes down to them through the ceiling, more where that is thin, and is spent on its way through them.)
  let roof = mix(0.8, 1.45, clamp(1.25 * (1.0 - hung.w), 0.0, 1.0));
  return vec2<f32>(much * much * 0.3 * smoothstep(16000.0, 9000.0, far), roof * mix(0.95, 0.5, smoothstep(0.05, 0.75, body)) * mix(0.85, 1.15, up));
}
`;

/** The body with its larger small lumps, for the shadow on the land (sky/landshade.ts). */
export const DOMES_FINE_WGSL = STORM_SPAN_WGSL + DOMES_WGSL + /* @__PURE__ */ fineWgsl(false);

/** What the eye sees of them. `raised`: places are given from the eye's foot, x, metres over the sea, z; else from the middle of the earth. */
const domesBody = (raised: boolean) => /* wgsl */ `${raised ? RAISED_WGSL : ""}${STORM_SPAN_WGSL}${raised ? domesWgsl({ ...SKY_WIRING, raised }) : DOMES_WGSL}
${SOAK_WGSL}
${FAR_WAY_WGSL}
${fineWgsl(raised)}${GREYED_WGSL}${SHREDS_WGSL}${GLOOM_WGSL(raised)}${THIN_WGSL}/** Of the point last lit: what other clouds, with open air between, take of the sun's light, metres of whole cloud. */
var<private> others: f32 = 0.0;
/** The map's air over that point, without what stands there of towers and storms. */
var<private> bare: vec3<f32>;
/** And all that stands there. */
var<private> stands: Body;
/** How much of the sun's light is taken on its way in to a point: for the nearest look the weather is that of the point itself; a thin rim must not have the thick middle behind it as thin. */
fn domeShade(p: vec3<f32>, sunDir: vec3<f32>) -> f32 {${raised ? "\n  outside = stands.depth - 200.0;" : ""}
  let dear = ${STORMS} + ${KIND_WGSL.towers} > 0.0;
  let own = ${highOf(raised, "p")};
  // What storms take of it was gone through once for all.
  let storm = stormWay(p.xz, own, sunDir);
  if (${STORMS} > 0.0 && icy > 0.8) {
    // (An anvil's bulges shade each other: as in a tower, along the line to one look.)
    let to = p + sunDir * 420.0;
    let there = stormAt(to.xz, own + sunDir.y * 420.0);
    var near = 0.0;
    for (var i = 0; i < 4; i++) { let t = (f32(i) + 0.5) * 0.25; near += smoothstep(-60.0, 160.0, mix(stands.depth, there.x, t)) * mix(stands.much, there.y, t); }
    others = 0.0;${raised ? "\n    outside = mix(stands.depth, there.x, 0.36);" : ""}
    return (near * 150.0 + storm.x) * uni.u[11].z;
  }
  // (A low sun's light goes a long way through the ragged base. Three looks can all fall into its gaps, so for it the base is whole.)
  let level = 140.0 * (1.0 - smoothstep(0.1, 0.36, sunDir.y));
  // In a tower the first looks go along the line to the third, for its own heads are all there is so near by.
  let within = dear && heaped > 0;
  var h: InHeap;
  var on = 0.0;
  if (dear) {
    if (heaped == 2) { h = trunkIn(owner, p.xz, own); } else { h = towerIn(p.xz, own); }
    if (within) { let to = sunDir * 460.0; on = heapRead(h.on + vec3<f32>(dot(to.xz, h.x), to.y * h.up, dot(to.xz, h.z)), h).x; }
  }
  let near = lumped;
  var way = 0.0;
  // (Under a wide sheet the light has come from everywhere above: what counts is how thick it is upward, here and a little towards the sun.)
  // (Not at a rim, nor right under its top: there it has flanks and lumps like any other cloud, and is looked through as they are.)
  var slab = 0.0;
  var plain = 0.0;
  if (${KIND_WGSL.shelves} > 0.0) {
    // (Under a low sun there is no such thing as the sunny side of a gap: all its light comes in from above.)
    let steep = smoothstep(0.1, 0.35, sunDir.y);
    slab = asSheet() * smoothstep(1.8, 0.4, flank) * smoothstep(mix(-0.2, 0.1, steep), mix(-0.1, 0.24, steep), bare.x)
      * max(${raised ? `mix(smoothstep(20.0, 120.0, stands.depth), smoothstep(0.5, 2.0, stands.depth / max(${KIND_WGSL.lumps}, 1.0)), aloft)` : `smoothstep(min(20.0, 0.02 * ${KIND_WGSL.lid}), min(120.0, 0.12 * ${KIND_WGSL.lid}), stands.depth)`}, (1.0 - steep) * smoothstep(750.0, 450.0, own - shelf.x));
  }
  let hung = shelf;
  if (slab > 0.0) {
    let ahead = airAt(p.xz + sunDir.xz / max(length(sunDir.xz), 0.1) * min(500.0 * length(sunDir.xz) / max(sunDir.y, 0.2), 900.0));
    let there = domeDepth(max(own, shelf.x), ahead) * shelf.w;
    plain = (0.5 * stands.depth * hung.w + 0.5 * max(there, 0.0)) * 1.15;
    // (Of what is thin less is seen than there is: light comes through its folds. And light that finds a way round goes there, not through the thick.)
    plain = plain * clamp(pow(plain / (0.4 * ${KIND_WGSL.lid}), 0.6), 0.3, 1.9);
    // (Near a gap light comes in from the side as well, between the lumps: else the wall of one would be lit in upright stripes.)
    plain = plain * mix(mix(0.35, 1.5, near.y), 1.0, smoothstep(0.2, 0.45, bare.x)) + storm.y;
    shelf = hung;
    if (slab >= 1.0) { others = 0.0; return plain * uni.u[11].z; }
  }
  for (var i = 0; i < 3; i++) {
    let q = p + sunDir * array<f32, 3>(45.0, 150.0, 460.0)[i];
    let high = ${highOf(raised, "q")};
    var here = bare;
    var depth: f32;
    if (within) { here = stands.air; depth = mix(stands.depth, on, array<f32, 3>(0.1, 0.33, 1.0)[i]); }
    else {
      if (i >= 1) { here = airAt(q.xz); }
      depth = domeDepth(high, here);
    }${raised ? "\n    if (i == 1) { outside = depth; }" : ""}
    if (high > 0.0 && domeNear(here, depth)) {
      var c: Dome;
      // (In a tower only the middle look has lumps of its own: the first is so near by that they are the place's, for the third they are too small.)
      if (within && i != 1) { let t = 1.0 - 0.5 * f32(i); c = Dome(depth + near.x * t, mix(0.5, near.y, t), 0.5, high); }
      else { c = domeAt(noisePlace(q, high), high, here, depth); }
      c.foot += level;${raised ? "\n      // (With its lumps: what is seen of a cloud from close by is which way each of them is turned.)\n      if (i == 1) { outside = c.skin - near.x; }" : ""}
      way += domeMuch(c, high, here, depth, array<f32, 3>(60.0, 110.0, 320.0)[i]) * array<f32, 3>(90.0, 170.0, 420.0)[i];
    }
  }
  if (dear && heaped == 2) { others = 0.0; return mix(way + storm.x, plain, slab) * uni.u[11].z; }
  // And under a low sun all that lies beyond, on the long way out of the clouds.
  let far = farWay(p.xz, ${raised ? "p.y" : "p.y - R_EARTH"}) * uni.u[11].z;
  // Farther on only how thick the cloud is there on the whole: a lump more or less is no longer seen from here.
  var deep = 0.0;
  if (!within) {
    let q = p + sunDir * 1050.0;
    let high = ${highOf(raised, "q")};
    let here = airAt(q.xz);
    deep = domeDepth(high, here);
    way += 1875.0 * smoothstep(-500.0, 1400.0, deep) * domeThere(here) * smoothstep(-100.0, 200.0, high);
    // (Through a deep one, or a thick sheet, there is more of it still.)
    if (${KIND_WGSL.far} > 0.0 && deep > 0.0 && ${NUM.lowWayMix} < 1.0) { way += (1.0 - ${NUM.lowWayMix}) * ${KIND_WGSL.far} * max((min(domeTop(here.x, here.y), ${KIND_WGSL.lid}) - high) / max(sunDir.y, 0.1) - 2555.0, 0.0) * domeThere(here); }
  }
  // (Where this cloud has ended by then, all of it is other clouds.)
  others = mix(far.x, far.y, smoothstep(-200.0, 0.0, deep));
  if (dear) { let tower = towerWay(h, sunDir); way += storm.y + max(select(tower.y, tower.x, within) - far.x, 0.0); }
  others *= 1.0 - slab;
  if (${KIND_WGSL.shelves} > 0.0) { shelf = hung; }
  return mix(way * uni.u[11].z + far.x - others, plain * uni.u[11].z, slab);
}

fn cloudMaybe(pos: vec3<f32>, high: f32) -> bool {
  let body = bodyOf(airAt(pos.xz), pos.xz, high);
  return domeThere(vec3<f32>(body.air.x + 0.035, body.air.yz)) > 0.0 && domeNear(body.air, body.depth);
}

fn cloudExact(pos: vec3<f32>, high: f32) -> f32 {
  let body = bodyOf(airAt(pos.xz), pos.xz, high);
  let air = body.air;
  let depth = body.depth;
  if (high <= 0.0 || !domeNear(air, depth)) { return 0.0; }
  let at = noisePlace(pos, high);
  return domeMuch(domeFine(domeAt(at, high, air, depth), at, high, air, depth, 0.0), high, air, depth, ${raised ? "mix(8.0, 3.0, aloft)" : "8.0"}) * body.much * uni.u[11].z;
}
`;

/** The lights that come to the clouds, before the walk: all but how the sky's own is read. */
const lightsWgsl = (skyLight: string, skyLut: string) => /* wgsl */ `    let sunLeft = 1.0 - uni.u[15].z;
    let duskW = ${NUM.duskW};
    let eyeGain = select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
    let keyOver = select(vec3<f32>(1.0), ${NUM.keyOver}, duskW > 0.0 || ${NUM.moonShare} > 0.0);
    // (The sun as it is at the clouds' own height: a low one is far less red there than at sea.)
    let tSunHere = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 2.4, sunDir.y), 0.0).rgb;
    let sunHeld = solarSpectrum * sunIllum * sunLeft * ${SUN_SHARE_WGSL} * extra.e[10].w * ${ICE}.w * keyOver * eyeGain;
    let sunIn = sunHeld * tSunHere / (4.0 * PI);
${skyLight}    if (duskW > 0.0) {
      let sunAz = atan2(sunDir.x, sunDir.z);
      var sky9 = vec3<f32>(0.0);
      for (var i = 0; i < 6; i++) {
        let a = sunAz + f32(i) * 1.04719755;
        sky9 += textureSampleLevel(${skyLut}, skyViewSampler, skyViewUV(vec3<f32>(0.97742 * sin(a), 0.21132, 0.97742 * cos(a))), 0.0).rgb * (1.0 / 12.0);
      }
      for (var i = 0; i < 3; i++) {
        let a = sunAz + (f32(i) * 2.0943951 + 0.52359878);
        sky9 += textureSampleLevel(${skyLut}, skyViewSampler, skyViewUV(vec3<f32>(0.61482 * sin(a), 0.78868, 0.61482 * cos(a))), 0.0).rgb * (1.0 / 6.0);
      }
      skyMean = mix(skyMean, sky9, duskW);
    }
    let skyFactor = mix(1.24, 0.82, duskW);
    skyMean *= uni.u[9].w / 1.16;
    // The land under them: lit by what comes down between the clouds, and by what they throw back to it.
    let shut = ${KIND_WGSL.shut};
    let comes = (sunHeld * tSunGround * max(sunDir.y, 0.0) / PI + skyMean) * (1.0 - shut) / (1.0 - extra.e[10].xyz * shut);
    let landMean = extra.e[10].xyz * comes + ${NUM.townGlow} * eyeGain;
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
const litWgsl = (raised: boolean, faces = "") => /* wgsl */ `        // Light that has been thrown about many times soaks through a cloud as warmth does through a wall: how much of it is at a point is
        // how much cloud lies on the way to the side it can leave by, against how much there is on both sides. Three lights soak in: the
        // sun's, the sky's from above and the land's from below. The numbers are fitted to lab/reference.ts (fifteen views at once; two
        // more, never shown to the fit, came out as near).
        let leaves = select(1.0, belowStorms(p.xz), ${STORMS} > 0.0);
        // (Bulges are shapes, not lumps: light knows how deep it is in them.)
        // (In an anvil, which is thin, metres of whole cloud.)
        // (A wide sheet is as thick as its lumps hang down: a belly is dark, a fold between two is light.)
        let hangs = mix(1.0, mix(0.4, 1.85, clamp(c.lumps * 0.75 + folds * 0.25, 0.0, 1.0)), max(asSheet(), 0.7 * ${SWELLS}));
        let inner = max(depth + bulged, 0.0) * select(1.0, mix(1.0, stands.much, icy), ${STORMS} > 0.0) * hangs * thinned();
        let way = domeShade(p, sunDir) * hangs;
        let tau = way * SIGMA;
        let thick = SOAK * uni.u[11].z;
        let up = thick * inner;
        let down = thick * 0.52 * max(mix(c.foot - domeLevel(air, c.lumps), min(c.foot - domeLevel(air, c.lumps), inner + 300.0), body.tall), 0.0);
        let toSun = SOAK * way;
        // (What is thin holds none of it: light goes through before it has been thrown about.)
        let whole = thick * clamp(domeTop(air.x, air.y), 0.0, ${KIND_WGSL.lid} + select(0.0, (shelf.y - shelf.x) * sheeted, ${KIND_WGSL.shelves} > 0.0)) * thinned();
        var holds = whole / (whole + ${KIND_WGSL.holds});
        // (A low cloud beside a tall one gets that one's light as well as the sun's, and shows its heads and folds as that does: else it would be a grey cut-out before it.)
        var relief = 1.0;
        if (${STORMS} + ${KIND_WGSL.towers} > 0.0 && heaped == 0) {
          let beside = besideTall(p.xz);
          holds = mix(holds, 1.0, 0.55 * beside);
          relief = mix(1.0, mix(0.72, 1.12, smoothstep(0.1, 0.9, mix(folds, c.lumps, 0.45))), beside);
        }
        // (A storm's foot is so dark that what it hangs down and draws in is most of what there is to see.)
        let under = select(1.0, mix(0.6, 1.45, smoothstep(0.2, 0.8, mix(folds, c.lumps, 0.5))), ${STORMS} > 0.0 && heaped == 2);
        let first = 0.8 * p0 * exp(-tau * 0.38) + 0.246 * p1 * exp(-tau * 0.042);
        let soaked = (2.75 * max(sunDir.y, 0.0) + 1.2${faces}) * (down + LEAVES) / (toSun + down + 2.0 * LEAVES) + 0.67${faces} * exp(-toSun * 1.91);
        let both = up + down + 2.0 * LEAVES;
        // (Of a tower it is known how open each place is: less light finds its way out of a fold between two heads, and less into it.)
        let folded = select(1.0, mix(0.42, 1.3, smoothstep(0.1, 0.78, opened)) * mix(0.78, 1.17, smoothstep(0.1, 0.9, mix(folds, c.lumps, 0.35))), ${STORMS} + ${KIND_WGSL.towers} > 0.0 && heaped > 0);
        var sunLocal = sunIn;
        if (duskW > 0.0) { sunLocal = sunHeld * sunAtPlace(${raised ? "p" : "vec3<f32>(p.x, p.y - R_EARTH, p.z)"}, 2.4, duskW) / (4.0 * PI); }
        let rad = sunLocal * exp(-others * OTHERS) * (first + soaked * holds * folded * relief)
          + skyMean * folded * mix(1.0, leaves, 0.6 * smoothstep(6000.0, 3000.0, high)) * skyFactor * (down + LEAVES) / both
          + landMean * leaves * 1.1 * (up + LEAVES) / both * mix(0.6, 1.0, smoothstep(0.1, 0.85, folds)) * under;
`;

function replaceExact(src: string, target: string, replacement: string): string {
  if (!src.includes(target)) throw new Error(`webgpu-clouds: shader anchor missing: ${target}`);
  return src.replace(target, replacement);
}

/** For an eye among them: with how far the skin is turned to the sun. */
const facedWgsl = /* @__PURE__ */ replaceExact(
  litWgsl(true, " * faces"),
  "        let tau = way * SIGMA;",
  "        let tau = way * SIGMA;\n        let faces = mix(1.0, clamp((depth - outside) / 115.0, 0.0, 1.2) * mix(0.74, 1.12, smoothstep(0.1, 0.8, folds)), aloft);",
);
/**
 * The light of towers and storms, after the walk. What a ray sees of a cloud lies close together, so two places stand for all of it: one for what is
 * seen first and one for what is seen through that. In the walk each ray would ask for light at a step of its own, and all the others beside it would wait.
 */
const afterWgsl = (raised: boolean) => /* wgsl */ `    if (${STORMS} + ${KIND_WGSL.towers} > 0.0) {
      // (So little light left: the rest of the way is taken to be as what was seen.)
      if (transmittance < 0.07) { let more = 1.0 + transmittance / max(seenAt.x + seenAt.z, 0.1); seenAt *= more; seenFolds *= more; transmittance = 0.0; }
      for (var i = 0; i < 2; i++) {
        let part = select(seenAt.xy, seenAt.zw, i == 1);
        if (part.x < 0.002) { continue; }
        // (A low cloud beside them is thin: were it lit as its middle is, its bright skin would be lost.)
        dist = part.y / part.x;
        if (i == 0) { dist = mix(dist, max(firstAt.x, dist - 400.0), select(0.4, 0.75, firstAt.y > 0.5)); }
        else if (firstAt.y > 0.5 && seenAt.x > 0.0) { let before0 = seenAt.y / seenAt.x; if (dist - before0 < 1500.0) { dist = mix(dist, before0, 0.4); } }
        ${raised ? "let p = vec3<f32>(rd.x * dist, eyeHigh + rd.y * dist, rd.z * dist);" : "let p = ro + rd * dist;"}
        let high = ${highOf(raised, "p")};
        gone = dist;
        bare = airUpTo(p.xz, high);
        let body = bodyOf(bare, p.xz, high);
        stands = body;
        let air = body.air;
        let depth = body.depth;
        let at = noisePlace(p, high);
        var c = domeAt(at, high, air, depth);
        // (For what is seen first the small folds count, on a head as on a small cloud beside it.)
        if (i == 0 && icy < 0.5) { c = domeFine(c, at, high, air, depth, dist); }
        // (A sheet is all folds: they are those that were seen.)
        let folds = mix(c.folds, select(seenFolds.x, seenFolds.y, i == 1) / part.x, asSheet());
${raised ? facedWgsl : litWgsl(false)}        accumLight += rad * part.x;
      }
    }`;

/**
 * The thin clouds over the others, each a sheet; only the heaps halfway up have some depth of their own. High up ice: fibres drawn out long by the wind there, in fields with open sky
 * between them, or an even veil with a ring about the sun. Halfway up a sheet of droplets, whole or in flocks (THIN_WGSL). `raised`: at their true
 * height, over the eye or under it, before the clouds where one looks down on both.
 */
const veilWgsl = (raised: boolean) => /* wgsl */ `  var cirrusHdr = vec3<f32>(0.0);
  var cirrusTrans = 1.0;
  var midFar = -1.0;
  var midSeen = 0.0;
  var midHdr = vec3<f32>(0.0);
  if (${MIDDLE}.x > 0.0) {
    midFar = sheetFar(${raised ? "eyeHigh" : "obsAltM"}, rd.y, ${MIDDLE}.w);
    // (What a cloud before it hides needs no look. A tower or an anvil can stand before it or behind it, wherever the eye is.)
    let hid = mix(effTrans, 1.0, smoothstep(0.9, 1.1, avgDist / midFar));
    if (midFar > 0.0 && midFar < ${raised ? "min(lim, 110000.0)" : "110000.0"} && hid > 0.004) {
      let midXZ = ${raised ? "" : "ro.xz + "}rd.xz * midFar;
      let mid = middleAt(midXZ, rd, midFar, sunDir, jitter);
      var midSun = mid.sun;
      var midAmb = 1.0;
      if (${STORMS} > 0.0) {
        midSun += stormWay(midXZ, ${MIDDLE}.w - ${BASE}, sunDir).y * uni.u[11].z * SIGMA * 0.45;
        midAmb = mix(1.0, belowStorms(midXZ), 0.55);
      }
      // (An eye that goes through it finds it thin out, not a wall at its nose.)
      let fades = (1.0 - smoothstep(60000.0, 110000.0, midFar)) * smoothstep(40.0, 500.0, midFar);
      midSeen = (1.0 - exp(-mid.deep)) * fades;
      let deep = mid.broad;
      let up = 1.0 / (1.0 + 0.11 * deep);
      var tMid = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + ${MIDDLE}.w * 0.001, sunDir.y), 0.0).rgb;
      if (${NUM.duskW} > 0.0) {
        tMid = sunAtPlace(vec3<f32>(midXZ.x, ${MIDDLE}.w - dot(midXZ, midXZ) / (2.0 * R_EARTH), midXZ.y), ${MIDDLE}.w * 0.001, ${NUM.duskW});
      }
      let midKey = select(vec3<f32>(1.0), ${NUM.keyOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0) * select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
      let sunHere = solarSpectrum * sunIllum * (1.0 - uni.u[15].z) * ${SUN_SHARE_WGSL} * extra.e[10].w * midKey * tMid / (4.0 * PI);
      // (From below it is what comes through, from above what is thrown back.)
      let over = select(up, 1.0 - 0.6 * up, rd.y < 0.0);
      // (Close to the sun what is thin burns out in its light.)
      let burns = min(hgPhaseNorm(cosTheta, 0.965), 90.0) * 0.32 * exp(-midSun * 0.6);
      let lit = (0.8 * p0 * exp(-midSun * 0.35) + burns + 0.246 * p1 * exp(-midSun * 0.07) + (2.75 * max(sunDir.y, 0.0) + 1.2) * over * 1.25 * deep / (deep + 2.0)) * mid.side;
      midHdr = (sunHere * lit + (zenithSkyCol * 0.65 + horizSkyCol * 0.35) * uni.u[9].w / 1.16 * mix(0.75, 1.0, over) * midAmb) * midSeen;
      ${raised ? replaceExact("let clearHere = clear(eyeHigh, midFar, ${MIDDLE}.w);\n      midHdr = midHdr * clearHere + skyCol * (vec3<f32>(1.0) - clearHere) * midSeen;", "${MIDDLE}", MIDDLE) : "midHdr = mix(skyCol * midSeen, midHdr, exp(-midFar * 0.00002));"}
      // (What lies before it is not dimmed by it, and what lies behind it is.)
      cloudLit *= 1.0 - midSeen * smoothstep(0.9, 1.1, avgDist / midFar);
      effTrans *= 1.0 - midSeen;
${raised ? `      if (rd.y < 0.0 && cut.ground < min(lim * 1.02, 70000.0)) { effTrans *= 1.0 - 0.45 * heapsShade(rd.xz * cut.ground, sunDir, cut.ground * 2.0 * uni.u[1].w / extra.e[0].y); }
` : ""}      midHdr *= hid;
      midSeen *= hid;
    }
  }
${raised ? `  let iceFar = select(-1.0, (${ICE}.x - eyeHigh) / rd.y, abs(rd.y) > 0.03);
  if (iceFar > 0.0 && iceFar < lim) {
    let far = iceFar;` : `  if (rd.y > 0.03) {
    let far = ${ICE}.x / rd.y;`}
    let place = (${raised ? "" : "ro.xz + "}rd.xz * far + extra.e[14].zw + uni.u[14].xy * 90.0 + uni.u[13].xy * 1.8) * 0.00001;
    let along = extra.e[8].zw;
    let field = textureSampleLevel(weatherTex, linWrapSampler, place * 1.3, 0.0);
    let turned = vec2<f32>(dot(place, along), dot(place, vec2<f32>(-along.y, along.x)));
    let bent = turned + (field.bb - 0.5) * vec2<f32>(0.05, 0.07);
    let fibre = textureSampleLevel(weatherTex, linWrapSampler, bent * vec2<f32>(0.7, 5.0), 0.0).a * 0.62
      + textureSampleLevel(weatherTex, linWrapSampler, bent * vec2<f32>(1.3, 11.0) + 0.3, 0.0).a * 0.38;
    let patches = smoothstep(0.46, 0.86, field.b * 0.6 + field.a * 0.4 + 0.06);
    let amount = patches * smoothstep(0.36, 0.86, fibre) * ${ICE}.y + ${ICE}.z * (0.75 + 0.9 * fibre + 0.4 * field.b);
    let thin = min(amount, 2.0) * ${raised ? `smoothstep(0.03, 0.2, abs(rd.y)) * mix(1.0, smoothstep(0.0, 1500.0, abs(${ICE}.x - eyeHigh)), aloft) * 0.42 * select(effTrans, 1.0, eyeHigh > ${ICE}.x)` : "smoothstep(0.03, 0.2, rd.y) * 0.42 * effTrans"};
    // (Light bent by small prisms of ice: a ring 22 degrees from the sun, sharp and reddish within.)
    let ring = (acos(clamp(cosTheta, -1.0, 1.0)) - vec3<f32>(0.3785, 0.3835, 0.389)) * 57.3;
    let halo = ${ICE}.z * smoothstep(vec3<f32>(-0.35), vec3<f32>(0.35), ring) * exp(-max(ring, vec3<f32>(0.0)) * 0.6) * 2.6;
    var iceSun = tSunGround;
    if (${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0) {
      let iceXZ = ${raised ? "" : "ro.xz + "}rd.xz * far;
      let iceY = ${ICE}.x - dot(iceXZ, iceXZ) / (2.0 * R_EARTH);
      let iceHere = sunAtPlace(vec3<f32>(iceXZ.x, iceY, iceXZ.y), ${ICE}.x * 0.001, ${NUM.duskW});
      iceSun = mix(tSunGround, iceHere, ${NUM.duskW}) * select(vec3<f32>(1.0), ${NUM.keyOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0) * select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
    }
    cirrusHdr = (solarSpectrum * iceSun * (1.0 - uni.u[15].z) * (0.42 + 0.58 * p0 * 1.4 + halo) + horizSkyCol * 1.5) * thin * 0.2;
    cirrusTrans = 1.0 - thin * 0.62;
  }
  // (Together, for they lie over each other and not over the clouds.)
  cirrusHdr = select(midHdr * cirrusTrans + cirrusHdr, midHdr + cirrusHdr, ${raised ? "eyeHigh" : "obsAltM"} < ${MIDDLE}.w);`;

/** Where the ray meets a sheet so high over the sea, and what of the middle one is there. */
const THIN_WGSL = /* wgsl */ `
fn sheetFar(eye: f32, rise: f32, high: f32) -> f32 {
  let under = rise * rise + 2.0 * (high - eye) / R_EARTH;
  if (under < 0.0) { return -1.0; }
  return (select(-1.0, 1.0, high > eye) * sqrt(under) - rise) * R_EARTH;
}
/** A place in the noises, turned against all their axes: so a level cut through them shows nothing twice. */
fn aslant(p: vec3<f32>) -> vec3<f32> {
  return p.x * vec3<f32>(0.3804, 0.6828, -0.6238) + p.y * vec3<f32>(-0.4529, 0.7256, 0.5180) + p.z * vec3<f32>(0.8063, 0.0855, 0.5852);
}
/** Four random numbers of a lane. */
fn laneDice(one: f32) -> vec4<f32> { return fract(sin(vec4<f32>(one * 12.9898 + 0.31, one * 78.233 + 1.7, one * 37.719 + 2.9, one * 4.898 + 5.3)) * vec4<f32>(437.585, 219.127, 341.313, 517.731)); }
/**
 * How much cloud there is a little inside (over 0) or outside a heap's skin: ever more, without an end, so that no heap is flat within.
 * told: 1 where heaps are seen one by one; the less, the more it is the mean of heaps and lanes.
 */
fn heapMuch(x: f32, told: f32) -> f32 {
  let sharp = mix(9.0, 22.0, told * told);
  let much = log(1.0 + exp(clamp(x, -1.0, 2.0) * sharp)) * 5.0 / sharp;
  return much * sqrt(much) / (1.0 + 0.55 * much);
}
/** Where they stand. x: how much is added to the cells there, y: how far a clear lane has taken them away, z: how close they stand on the whole, w: how thick they are. blurred: how wide a dot of the picture is on the sheet. */
fn heapsAt(at: vec2<f32>, wide: vec4<f32>, slow: vec4<f32>, broad: vec4<f32>, blurred: f32) -> vec4<f32> {
  let along = extra.e[8].zw;
  let u = dot(at, along);
  let v = along.x * at.y - along.y * at.x;
  // (Where they stand closest there is still a seam between any two, but under a sky that closes.)
  let most = 0.09 + 0.5 * smoothstep(0.75, 1.0, ${MIDDLE}.x);
  let close = (${MIDDLE}.x - 0.62) * 0.5 + (wide.b * 0.65 + slow.b * 0.35 - 0.45) * 0.45 + broad.r * 0.28 + broad.g * 0.08;
  // Now and then a long clear lane: they lie some 13 km apart, a good third of them open, each for a part of its way and now wide, now narrow.
  let way = u * 0.8 - v * 0.6;
  let strand = (u * 0.6 + v * 0.8 + 900.0 * sin(way * 0.00021 + 1.4 * sin(way * 0.00008)) + broad.r * 1000.0 + broad.b * 500.0) / 13000.0;
  let lane = laneDice(floor(strand));
  let apart = abs(fract(strand) - 0.3 - 0.4 * lane.x) * 13000.0;
  let open = (270.0 + 330.0 * lane.y) * (0.95 + 0.4 * sin(way * 0.0011 + lane.w * 40.0) + broad.g * 0.8);
  let soft = blurred / open;
  let gone = (1.0 - smoothstep(0.55 - 0.5 * soft, 1.35 + soft, apart / open)) / (1.0 + soft) * step(0.6, lane.z) * smoothstep(-0.3, 0.4, sin(way * 0.00013 + lane.w * 6.0));
  let much = close - max(close - most * 0.4, 0.0) * max(close - most * 0.4, 0.0) / (max(close - most * 0.4, 0.0) + most * 0.6) - 0.4 * gone;
  let fields = 0.16 + 0.95 * smoothstep(0.3, 0.72, slow.a * 0.6 + slow.g * 0.4 + broad.g * 0.5);
  return vec4<f32>(much, gone, close, fields);
}
fn onSheet(xz: vec2<f32>) -> vec2<f32> { return xz + extra.e[14].zw + uni.u[14].xy * 70.0 + uni.u[13].xy * 1.35; }
/** What the heaps between a place on the land and the sun take of its light, 0 to 1: seen from above it says how high they float. dotWide: how wide a dot of the picture is there, metres. */
fn heapsShade(xz: vec2<f32>, sunDir: vec3<f32>, dotWide: f32) -> f32 {
  let seen = 1.0 - smoothstep(60.0, 160.0, dotWide);
  if (seen <= 0.0 || ${MIDDLE}.z <= 0.0) { return 0.0; }
  let at = onSheet(xz + sunDir.xz / max(sunDir.y, 0.2) * ${MIDDLE}.w);
  let wide = textureSampleLevel(weatherTex, linWrapSampler, at * 0.0000195 + 0.27, 0.0);
  let slow = textureSampleLevel(weatherTex, linWrapSampler, at.yx * 0.000071 + 0.6, 0.0);
  let broad = textureSampleLevel(shapeTex, linWrapSampler, aslant(vec3<f32>(at.x, 0.0, at.y)) * 0.00021, 0.0) - 0.48;
  let stand = heapsAt(at, wide, slow, broad, 60.0);
  let bent = vec3<f32>(broad.r * 270.0, slow.b * 700.0 + wide.b * 2400.0 + broad.g * 350.0, broad.b * 270.0);
  let c = textureSampleLevel(detailTex, linWrapSampler, aslant(vec3<f32>(at.x, 90.0, at.y) + bent) * 0.00145, 0.0) - 0.48;
  return (1.0 - exp(-heapMuch(c.r * 0.6 + c.g * 0.15 + stand.x, 0.4) * ${MIDDLE}.y * stand.w * 0.8)) * seen * ${MIDDLE}.z * smoothstep(0.05, 0.3, sunDir.y);
}
/**
 * The middle sheet along a ray. Flocks are heaps cut out of a volume of round cells, some 170 m apart and 145 m high, with threads torn off their
 * rims; a few looks through them give their sides and close the lanes at a slant. Wide fields say how close they stand and how thick they are.
 * What is finer than a dot of the picture, or than the looks lie apart, gives way to its mean. dist: how far off, metres. jitter: 0 to 1.
 * deep: its optical depth. sun: how much of it lies between there and the sun. broad: how deep it is thereabouts, straight through. side: how much
 * light its sides get, about 1.
 */
struct Middle { deep: f32, sun: f32, broad: f32, side: f32 };
fn middleAt(xz: vec2<f32>, rd: vec3<f32>, dist: f32, sunDir: vec3<f32>, jitter: f32) -> Middle {
  let at = onSheet(xz);
  let along = extra.e[8].zw;
  let slope = 1.0 / max(abs(rd.y), 0.12);
  let dotWide = dist * 2.0 * uni.u[1].w / extra.e[0].y;
  let wide = textureSampleLevel(weatherTex, linWrapSampler, at * 0.0000195 + 0.27, 0.0);
  let slow = textureSampleLevel(weatherTex, linWrapSampler, at.yx * 0.000071 + 0.6, 0.0);
  let broad = textureSampleLevel(shapeTex, linWrapSampler, aslant(vec3<f32>(at.x, 0.0, at.y)) * 0.00021, 0.0) - 0.48;

  // The rows' lines wind: two sets of them, each where the other is not.
  let u = dot(at, along);
  let v = along.x * at.y - along.y * at.x;
  let rows = smoothstep(0.42, 0.88, slow.b + ${ROWS} - 0.5 + broad.a * 0.5) * (1.0 - 0.7 * smoothstep(14.0, 40.0, dotWide));
  let windA = u + 900.0 * sin(v * 0.00043 + 0.8 * sin(u * 0.00021)) + 170.0 * sin(v * 0.0013 + u * 0.0006) + broad.r * 200.0;
  let windB = u * 0.62 + v * 0.78 + 700.0 * sin((u - v) * 0.0004) + broad.g * 200.0;

  let stand = heapsAt(at, wide, slow, broad, dotWide * slope);
  let much = stand.x;
  let gone = stand.y;
  let close = stand.z;
  let fields = stand.w;

  var even = 0.0;
  if (${MIDDLE}.z < 1.0) {
    // (An even sheet: broad soft folds, a little longer along the wind, thick here and thin there.)
    let folds = textureSampleLevel(shapeTex, linWrapSampler, aslant(vec3<f32>(u * 0.55 + broad.r * 500.0, wide.g * 9000.0, v + broad.b * 500.0)) * 0.000085, 0.0);
    let near = textureSampleLevel(shapeTex, linWrapSampler, aslant(vec3<f32>(u * 0.7 + folds.r * 900.0, slow.b * 1500.0, v + folds.b * 900.0)) * 0.00052, 0.0) - 0.48;
    let level = mix(0.95, 0.12, ${MIDDLE}.x);
    let folded = wide.b * 0.55 + folds.r * 0.35 + slow.a * 0.1 + broad.r * 0.16 + broad.a * 0.05;
    // (Waves run through it here and there, broken and never two alike.)
    let waves = cos(windA * 0.0085 + near.r * 3.0) * smoothstep(0.45, 0.75, slow.b * 0.6 + wide.a * 0.4 + broad.a * 0.4);
    let fine = 1.0 - smoothstep(150.0, 500.0, dotWide * slope);
    let relief = (near.r * 0.9 + near.g * 0.5) * fine + waves * 0.16 * (1.0 - smoothstep(60.0, 240.0, dotWide * slope)) + broad.r * 0.8;
    even = smoothstep(level - 0.08, level + 0.3, folded + relief * 0.12) * exp((folds.r * 0.6 + slow.g * 0.4 - 0.5) * 3.4 + relief * 1.5 - 0.35) * ${MIDDLE}.y;
    if (${MIDDLE}.z <= 0.0) { return Middle(even * slope, even * 0.6 / max(sunDir.y, 0.12), even, 1.0); }
  }
  // (The flatter one looks through it, the more looks: else what lies between them would be grain. Where no heap can be told from the next, one.)
  const TALL = 145.0;
  var many = i32(clamp(slope * 1.2 + select(1.4, 3.6, rd.y < 0.0), 3.0, select(4.0, 6.0, rd.y < 0.0)));
  let part = TALL * slope / f32(many);
  let blur = max(max(dotWide * 1.6, part * 0.8), dotWide * slope * 0.35);
  let cells = 1.0 - smoothstep(48.0, 175.0, blur);
  if (cells <= 0.0) { many = 1; }
  let small = 1.0 - smoothstep(12.0, 48.0, max(dotWide * slope * 0.9, part * 0.4));
  let lumps = 1.0 - smoothstep(30.0, 95.0, blur);
  let other = smoothstep(0.42, 0.58, slow.g);
  let toSun = sunDir * 95.0;
  let sunLong = min(1.0 / max(sunDir.y, 0.12), 1.8);
  let mid = vec3<f32>(at.x, 0.5 * TALL, at.y);
  var fine = vec4<f32>(0.0);
  if (small > 0.0) { fine = textureSampleLevel(shapeTex, linWrapSampler, aslant(mid) * 0.0052 + 0.3, 0.0) - 0.48; }
  // (Without its lumps: droplets that dry up go in threads, not in balls.)
  let threads = (fine.r - 0.645 * fine.g) * 1.8 - fine.b * 0.1;
  // (Bent and lifted through the volume in long waves, which repeats every 700 m.)
  let bent = vec3<f32>(broad.r * 270.0, slow.b * 700.0 + wide.b * 2400.0 + broad.g * 350.0, broad.b * 270.0);
  let torn = bent + vec3<f32>(threads, fine.r - fine.a, fine.b - fine.g) * 60.0 * small;
  var s = vec4<f32>(0.0);
  if (cells > 0.0) { s = textureSampleLevel(detailTex, linWrapSampler, aslant(mid + torn + toSun) * 0.00145, 0.0) - 0.48; }
  // (Here they are large, there small, and in places a thin veil lies between them.)
  let small2 = smoothstep(0.3, 0.7, slow.g * 0.55 + wide.g * 0.45 + broad.b * 0.5) * lumps * 0.75 * (1.0 - rows);
  let sizes = vec2<f32>(mix(0.74, 0.42, small2), mix(0.12, 0.42, small2));
  let veil = select(0.3, 0.12, rd.y < 0.0) * (1.0 - 0.7 * rows) * smoothstep(0.02, 0.3, broad.b * 0.6 - broad.g * 0.5 + close * 0.6 + 0.06);
  let past = heapMuch((s.r * sizes.x + s.g * sizes.y + s.b * 0.15 * lumps) * cells + much - 0.03, cells);
  let thick = ${MIDDLE}.y * fields;
  let each = select(1.0, 1.7, rd.y < 0.0) * thick * exp(threads * 3.0 * small) * slope / f32(many);
  var deep = 0.0;
  var left = 1.0;
  var all = 0.0;
  var sun = 0.0;
  var tall = 0.0;
  for (var i = 0; i < many; i++) {
    let t = select((f32(i) + jitter) / f32(many), 0.5, many == 1);
    let up = select(select(1.0 - t, t, rd.y > 0.0), 0.74, many == 1);
    let p = vec3<f32>(at.x, 0.0, at.y) + vec3<f32>(rd.x * slope * (t - 0.5), up, rd.z * slope * (t - 0.5)) * TALL;
    let q = p + torn;
    var c = vec4<f32>(0.0);
    if (cells > 0.0) { c = textureSampleLevel(detailTex, linWrapSampler, aslant(q) * 0.00145, 0.0) - 0.48; }
    var line = 0.0;
    if (rows * cells > 0.0) {
      let turn = dot(p.xz - at, along);
      let turnB = turn * 0.62 + (along.x * (p.z - at.y) - along.y * (p.x - at.x)) * 0.78;
      line = mix(cos((windA + turn + c.r * 150.0) * 6.2832 / 300.0), cos((windB + turnB + c.r * 150.0) * 6.2832 / 270.0), other) * rows * cells * 0.11;
    }
    let dome = 0.95 * (up - 0.45) * (up - 0.45) - 0.03;
    let own = (c.r * sizes.x * mix(1.0, 0.8, rows) + c.g * sizes.y + c.b * 0.15 * lumps + line) * cells + threads * 0.12 * small;
    let body = heapMuch(own + much - dome, cells) + veil * smoothstep(0.0, 0.3, up) * (1.0 - gone);
    let one = body * each;
    let stays = exp(-one);
    let w = left * (1.0 - stays);
    left *= stays;
    deep += one;
    all += body;
    tall += up * w;
    sun += (0.4 * body + 0.6 * past) * thick * sunLong * mix(1.0 - up, 0.6, 0.3) * w;
  }
  // (Much of what a thick heap keeps from the sun's side comes to its middle all the same, thrown from droplet to droplet.)
  sun = sun / max(1.0 - left, 1e-4);
  tall = tall / max(1.0 - left, 1e-4);
  sun = sun / (1.0 + 0.45 * sun);
  // (A heap is bright on the side it turns to the sun, and in its own shade on the other.)
  let turned = clamp(all / f32(many) - past, -1.2, 1.2) * length(sunDir.xz) * cells;
  var light = (0.34 + 1.12 * exp(-sun * 0.95)) * exp(turned * 0.7);
  // (From above one sees their tops in the sun, and between them down into the shade.)
  if (rd.y < 0.0) { light *= exp(turned * 0.5) * mix(1.0, mix(0.55, 1.2, smoothstep(0.35, 0.8, tall)), cells); }
  if (${MIDDLE}.z < 1.0) {
    let z = ${MIDDLE}.z;
    return Middle(mix(even * slope, deep, z), mix(even * 0.6 / max(sunDir.y, 0.12), sun * 0.6, z), mix(even, thick * 1.8, z), mix(1.0, light, z));
  }
  return Middle(deep, sun * 0.6, thick * 1.8, light);
}
`;

export const DOMES_FORM: CloudForm = {
  volume: "sunWayTex",
  base: BASE, top: `${BASE} + ${DEEP}`, fades: [KIND_WGSL.fadeLow, KIND_WGSL.fadeHigh],
  spans: true, sheets: true, grey: KIND_WGSL.gloom,
  haze: "0.00002",
  body: domesBody(false),
  walk: /* wgsl */ `${lightsWgsl(SKY_LIGHT_WGSL, "skyViewLutTex")}    if (${STORMS} + ${KIND_WGSL.towers} > 0.0) { going = rd; }
    if (${STORMS} > 0.0) { stormy = storms; }
    var lastSkin = -1000.0;
    var lastDist = dist;
    // (For what is dear: weight, and weight times way, of what is seen first and of what is seen through that; where the ray was last in a cloud.)
    var seenAt = vec4<f32>(0.0);
    var inCloud = 0.0;
    // (Where it met the first cloud, and whether that is a low one, 0 or 1.)
    var firstAt = vec2<f32>(0.0);
    var seenFolds = vec2<f32>(0.0);
    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < select(0.025, 0.07, ${STORMS} + ${KIND_WGSL.towers} > 0.0)) { break; }
      let farFade = 1.0 - smoothstep(38000.0, 66000.0, dist);
      if (farFade <= 0.001) { break; }
      // How far it is to the skin is known everywhere: long strides through open air, short ones where a cloud begins.
      // (A sheet without flanks can do with longer ones.)
      let stride = clamp(zenithFine + max(0.0, dist - 2200.0) * 0.013, 18.0, 760.0) * mix(1.0, 1.15 + 0.15 * smoothstep(1000.0, 500.0, ${KIND_WGSL.lid}), shelved());
      let p = ro + rd * dist;
      let high = length(p) - R_EARTH - ${BASE};
      gone = dist;
      bare = airUpTo(p.xz, high);
      let body = bodyOf(bare, p.xz, high);
      stands = body;
      let air = body.air;
      let depth = body.depth;
      // Under a base that rises between its bellies there is nothing but shreds: on to where it can be.
      if (${KIND_WGSL.shelves} > 0.0 && high > 0.0 && high < risen() - 150.0) {
        lastSkin = 1.0;
        lastDist = dist;
        let gap = max(select((shelf.x - 150.0 - high) / (max(rd.y, 0.0) + 0.4) * smoothstep(0.1, 0.3, air.x), opens, ${STORMS} + ${KIND_WGSL.towers} > 0.0), stride * 1.5);
        let torn = shredAt(p, high, shelf, dist);
        if (torn.x > 0.002) {
          let far = stride * 0.8;
          let took = exp(-torn.x * SIGMA * far);
          accumLight += transmittance * torn.y * greyed(comes) * (1.0 - took) * select(1.0, mix(0.2, 1.0, belowStorms(p.xz)), ${STORMS} > 0.0);
          weightedDist += dist * transmittance * (1.0 - took);
          weightSum += transmittance * (1.0 - took);
          transmittance *= took;
          dist += far;
        } else { dist += select(gap, stride * 1.3, torn.y > 0.0); }
        continue;
      }
      let stick = 0.68 * domeLumps(air) + 0.8 * domeBulges(air);
      if (high <= 0.0 || !domeNear(air, depth)) {
        lastSkin = min(depth, -1.0);
        lastDist = dist;
        if (${STORMS} + ${KIND_WGSL.towers} > 0.0) { dist += max(stride * 0.9, opens) * (0.9 + 0.1 * fract(jitter + f32(s) * 0.618)); continue; }
        let open = -depth - stick;
        dist += max(stride * 0.9, min(open, max(stride * 3.0, open * 0.8))) * (0.8 + 0.2 * fract(jitter + f32(s) * 0.618));
        continue;
      }
      let at = noisePlace(p, high);
      // (Seen through cloud, small lumps are lost as they are far off: the less light still comes through, the farther.)
      let body0 = domeAt(at, high, air, depth);
      if (${KIND_WGSL.shelves} > 0.0) {
        // (Well under the level at which water comes out in a fold of the base there is nothing to look at closely.)
        let lacks = (domeLevel(air, body0.lumps) - high - 130.0) / (max(rd.y, 0.0) + 0.4);
        if (lacks > stride * 0.7) { lastSkin = 1.0; lastDist = dist; dist += max(min(lacks, 260.0) * 0.8, stride * 0.7) * (0.85 + 0.3 * fract(jitter + f32(s) * 0.618)); continue; }
      }
      let c = domeFine(body0, at, high, air, depth, dist / max(transmittance, 0.05));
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
      let d = domeMuch(c, high, air, depth, clamp(dist * 0.005, 8.0, 60.0)) * body.much * uni.u[11].z * farFade;
      // (A thin sheet is all skin: it is gone through as a thick one is.)
      var stepNow = stride * mix(mix(0.42, 0.42 + 0.3 * smoothstep(1000.0, 500.0, ${KIND_WGSL.lid}), shelved()), 1.0, smoothstep(40.0, 260.0, abs(skin))) * (0.8 + 0.4 * fract(jitter + f32(s) * 0.618));
      if (${STORMS} + ${KIND_WGSL.towers} > 0.0) {
        // (On by what is missing to the skin; under the level at which water comes out by what is missing to that; and faster where it is thick, and all light is alike.)
        stepNow = max(stepNow * mix(1.0, 1.7, smoothstep(150.0, 500.0, skin)) * (1.0 + 1.6 * icy), -0.55 * skin);
        // (Not so far under a base that rises and falls: the next belly may hang lower.)
        if (d <= 0.002 && skin > 0.0) { stepNow = max(stepNow, min(0.9 * (domeLevel(air, c.lumps) - c.foot) / max(rd.y, 0.05), mix(1.0e9, 260.0, shelved()))); }
      }
      if (d > 0.002) {
        var stepTrans = exp(-d * SIGMA * stepNow);
        let w = transmittance * (1.0 - stepTrans);
        // (Deep in a wide sheet all is as bright as here: what is left of the ray ends in that.)
        if (${KIND_WGSL.shelves} > 0.0 && d > 0.25 && transmittance * stepTrans < 0.26 * asSheet()) { stepTrans = 0.0; }
        if (${STORMS} + ${KIND_WGSL.towers} > 0.0) {
          // (Behind open air it is another cloud, and has its light from its own place.)
          let gap = dist - inCloud > 500.0;
          let gives = transmittance * (1.0 - stepTrans);
          if (seenAt.x < 0.3 && seenAt.z <= 0.0 && (seenAt.x <= 0.0 || !gap)) { seenAt += vec4<f32>(gives, gives * dist, 0.0, 0.0); seenFolds.x += gives * folds; }
          else if (seenAt.z <= 0.0 || !gap) { seenAt += vec4<f32>(0.0, 0.0, gives, gives * dist); seenFolds.y += gives * folds; }
          else { let more = 1.0 + gives / seenAt.z; seenAt.w *= more; seenFolds.y *= more; seenAt.z += gives; }
          if (firstAt.x <= 0.0) { firstAt = vec2<f32>(dist, select(0.0, 1.0, heaped == 0)); }
          inCloud = select(inCloud, dist, seenAt.z <= 0.0 || !gap);
        } else {
${litWgsl(false)}          accumLight += transmittance * rad * (1.0 - stepTrans);
        }
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      }
      dist += stepNow;
    }
${afterWgsl(false)}`,
  veil: veilWgsl(false),
};

/** The sky's light on the clouds is the ground's table's: that of a high eye is dark, for most of the air is under it. */
const GROUND_LIGHT_WGSL = /* @__PURE__ */ SKY_LIGHT_WGSL.replaceAll("skyViewLutTex", "groundViewTex");

/** The same clouds for an eye anywhere: under, among or above them (sky/anywhere.ts). */
export const DOMES_ANYWHERE: CloudForm = {
  grey: KIND_WGSL.gloom,
  volume: DOMES_FORM.volume,
  base: DOMES_FORM.base,
  top: DOMES_FORM.top,
  spans: true,
  haze: DOMES_FORM.haze,
  body: domesBody(true),
  walk: /* wgsl */ `${lightsWgsl(GROUND_LIGHT_WGSL, "groundViewTex")}    // (An eye in a cloud has not come in through its skin just now.)
    if (${STORMS} + ${KIND_WGSL.towers} > 0.0) { going = rd; }
    if (${STORMS} > 0.0) { stormy = stormSpan(eyeHigh, rd); }
    var lastSkin = select(-1000.0, 1.0, tStart == 0.0);
    var lastDist = dist;
    // (For what is dear: weight, and weight times way, of what is seen first and of what is seen through that; where the ray was last in a cloud.)
    var seenAt = vec4<f32>(0.0);
    var inCloud = 0.0;
    // (Where it met the first cloud, and whether that is a low one, 0 or 1.)
    var firstAt = vec2<f32>(0.0);
    var seenFolds = vec2<f32>(0.0);
    // (Cloud right at the eye counts from the eye on, not from the first look.)
    var before = select(0.0, dist, tStart == 0.0);
    for (var s = 0; s < 128; s++) {
      if (s >= maxSteps || dist > tEnd || transmittance < select(0.025, 0.07, ${STORMS} + ${KIND_WGSL.towers} > 0.0)) { break; }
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
      gone = dist;
      bare = airUpTo(p.xz, high);
      let body = bodyOf(bare, p.xz, high);
      stands = body;
      let air = body.air;
      let depth = body.depth;
      // Under a base that rises between its bellies there is nothing but shreds: on to where it can be.
      if (${KIND_WGSL.shelves} > 0.0 && high > 0.0 && high < risen() - 150.0) {
        lastSkin = 1.0;
        lastDist = dist;
        before = 0.0;
        let gap = max(select((shelf.x - 150.0 - high) / (max(rd.y, 0.0) + 0.4) * smoothstep(0.1, 0.3, air.x), opens, ${STORMS} + ${KIND_WGSL.towers} > 0.0), max(stride * 1.5, 30.0));
        let torn = shredAt(p, high, shelf, dist);
        if (torn.x > 0.002) {
          let far = max(stride * 0.8, 12.0);
          front = min(front, dist);
          let took = exp(-torn.x * SIGMA * far);
          accumLight += transmittance * torn.y * greyed(comes) * (1.0 - took) * select(1.0, mix(0.2, 1.0, belowStorms(p.xz)), ${STORMS} > 0.0);
          weightedDist += dist * transmittance * (1.0 - took);
          weightSum += transmittance * (1.0 - took);
          transmittance *= took;
          dist += far;
        } else { dist += select(gap, stride * 1.3, torn.y > 0.0); }
        continue;
      }
      let stick = 0.68 * domeLumps(air) + 0.8 * domeBulges(air);
      let dice = fract(jitter + f32(s) * 0.618);
      if (high <= 0.0 || !domeNear(air, depth)) {
        before = 0.0;
        lastSkin = min(depth, -1.0);
        lastDist = dist;
        if (${STORMS} + ${KIND_WGSL.towers} > 0.0) { dist += max(stride * 0.9, opens) * (0.9 + 0.1 * dice); continue; }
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
      let d = domeMuch(seen, high, air, depth, rim) * body.much * uni.u[11].z * farFade;
      // (Along a wall of cloud its skin says how far one can go: in short steps the walk would end beside it.)
      var stepNow = max(stride * mix(0.42, 1.0, smoothstep(40.0, 260.0, abs(skin))), -skin * 0.5 * aloft / (1.0 + domeBulges(air) / 400.0)) * (0.8 + 0.4 * dice);
      if (${STORMS} + ${KIND_WGSL.towers} > 0.0) {
        stepNow = max(stepNow * mix(1.0, 1.7, smoothstep(150.0, 500.0, skin)) * (1.0 + 1.6 * icy), -0.55 * skin);
      }
      // (Under the level at which water comes out there is nothing yet: on by what is missing to it, or a level way along the base would end in open sky.)
      if (d <= 0.002 && skin > 0.0) { stepNow = max(stepNow, mix(2.0, 0.9, shelved()) * (domeLevel(air, c.lumps) - c.foot) * aloft * (0.8 + 0.4 * dice)); }
      if (d > 0.002) {
        // (In the mist at a cloud's foot how thick it is says how far one can go. A rim is as thin, but must not be leapt over.)
        stepNow = max(stepNow, aloft * smoothstep(60.0, 160.0, skin) * min(mix(0.08, 0.22, shelved()) / (d * SIGMA), min(12.0 + 0.12 * dist, 15.0 / max(abs(rd.y), 0.01))));
        front = min(front, dist - before);
        // (It ends where the scene stands, to the metre.)
        var stepTrans = exp(-d * SIGMA * (min(stepNow, tEnd - dist) + before));
        let w = transmittance * (1.0 - stepTrans);
        // (Deep in a wide sheet all is as bright as here: what is left of the ray ends in that.)
        if (${KIND_WGSL.shelves} > 0.0 && d > 0.25 && transmittance * stepTrans < 0.26 * asSheet()) { stepTrans = 0.0; }
        if (${STORMS} + ${KIND_WGSL.towers} > 0.0) {
          // (Behind open air it is another cloud, and has its light from its own place.)
          let gap = dist - inCloud > 500.0;
          let gives = transmittance * (1.0 - stepTrans);
          if (seenAt.x < 0.3 && seenAt.z <= 0.0 && (seenAt.x <= 0.0 || !gap)) { seenAt += vec4<f32>(gives, gives * dist, 0.0, 0.0); seenFolds.x += gives * folds; }
          else if (seenAt.z <= 0.0 || !gap) { seenAt += vec4<f32>(0.0, 0.0, gives, gives * dist); seenFolds.y += gives * folds; }
          else { let more = 1.0 + gives / seenAt.z; seenAt.w *= more; seenFolds.y *= more; seenAt.z += gives; }
          if (firstAt.x <= 0.0) { firstAt = vec2<f32>(dist, select(0.0, 1.0, heaped == 0)); }
          inCloud = select(inCloud, dist, seenAt.z <= 0.0 || !gap);
        } else {
${facedWgsl}          accumLight += transmittance * rad * (1.0 - stepTrans);
        }
        weightedDist += dist * w;
        weightSum += w;
        transmittance *= stepTrans;
      }
      before = 0.0;
      dist += stepNow;
    }
${afterWgsl(true)}`,
  veil: veilWgsl(true),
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
