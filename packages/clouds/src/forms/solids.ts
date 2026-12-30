// Clouds that stand higher than they are wide, and the thundercloud with its anvil: no hill of the map can be that. Their shapes are made once
// (heaps.ts): how far it is to the skin of heads upon heads and how open each place of it is, and an anvil's underside and top. Here they are set up in the sky, and
// joined to the low clouds about them without a seam. The noises that make a skin into a cloud are the body's.

import { BASE, KIND_WGSL } from "./kind.ts";

/** Metres from square to square; in each stands a group of towers, or none. */
const SQUARE_M = 9000;
/**
 * What is made of them. size: of the volume, in dots, x, up, z; first a storm's (256 by 128), then two groups of towers, then a second storm's, with two trunks. dot: how wide one is, metres; within: how far
 * a group reaches from the middle of its square. stormFrom: where the storm's part begins, before the wind and across it, from the foot of its trunk. The same for the anvils' maps, one for each storm.
 */
export const HEAPS = {
  size: [256, 96, 384], dot: 72, within: 4250,
  stormDot: 108, stormFrom: [-18800, -6912],
  anvil: [512, 512], anvilDot: 63, anvilFrom: [-12600, -16128],
} as const;
/** Of a full-grown storm of size 1: how high its anvil's top lies over the clouds' base, how wide its tower is. */
export const STORM = { top: 9500, tower: 3300 };
/** At most so many at once. */
export const MOST_STORMS = 4;
export const STORMS = "extra.e[26].z";
/** The volume that holds how much cloud lies between a place of a storm and the sun, in dots: before the wind, up, across it. One such for each storm. */
export const WAY_BOX = [96, 48, 64] as const;
/** The same for a group of towers; there are 16 of them, two groups turned eight ways each, before the storms'. And the whole volume for so many storms. */
export const TOWER_WAY = [32, 24, 32] as const, waysFor = (storms: number) => [WAY_BOX[0], WAY_BOX[1], 3 * TOWER_WAY[2] + WAY_BOX[2] * storms] as const;
/**
 * What tells one storm from another, `extra.e[40]` on, four numbers each: how far its trunk and its flank line are turned out of the wind (radians); how much wider than
 * long they are, below 0 the other way round, as in a mirror; how far its anvil spreads by itself (metres; below 0: it has the two trunks); how far the wind carries that.
 */
export const FACES_AT = 160;

const metres = (v: number) => v.toFixed(1);
/** No tower of a square stands higher over the base, lumps and all, metres. */
const MOST_TOWER = 6200;
/** The volume's last metres before the wind have nothing in them. */
const TRUNK_SPARE = 1500;
/** What of the storm's volume there is, metres from the foot of its trunk: before the wind, up, across it. */
const TRUNK_LOW = `vec3<f32>(${metres(HEAPS.stormFrom[0])}, 0.0, ${metres(HEAPS.stormFrom[1])})`;
const TRUNK_HIGH = `vec3<f32>(${metres(HEAPS.stormFrom[0] + 256 * HEAPS.stormDot)}, ${metres(96 * HEAPS.stormDot)}, ${metres(HEAPS.stormFrom[1] + 128 * HEAPS.stormDot)})`;

const STORM_WGSL = /* wgsl */ `
/**
 * One storm. grown: how high it has come and how far its anvil has spread, 0 to 1 each. A young one is as broad as it is high; it begins as nothing, and a quarter grown it is a cloud of 4 km. turn: how its trunk stands to the wind, as cosine and
 * sine; broad: how much of its size it has along that and across it (below 0: mirrored); first: where its trunk lies in the volume, in dots; anvil: how far that spreads and is carried, metres.
 */
struct Storm { at: vec2<f32>, size: f32, tall: f32, spread: f32, wide: f32, turn: vec2<f32>, broad: vec2<f32>, first: f32, anvil: vec2<f32>, own: i32 };
fn stormOf(i: i32) -> Storm {
  let s = extra.e[28 + i];
  let face = extra.e[40 + i];
  let g = smoothstep(0.0, 0.65, s.w);
  let young = max(smoothstep(0.0, 0.25, s.w), 0.02);
  let wide = s.z * mix(0.52, 1.0, g) * young;
  return Storm(s.xy, s.z, mix(0.4, 1.0, g) * young, smoothstep(0.4, 1.0, s.w), wide, vec2<f32>(cos(face.x), sin(face.x)), wide * vec2<f32>(1.0 / sqrt(abs(face.y)), sqrt(abs(face.y)) * sign(face.y)), select(0.0, 256.0, face.z < 0.0), vec2<f32>(abs(face.z), face.w), i);
}
/** What lies so before the wind and across it, along the trunk's own two ways; and a place in the trunk's volume, before it is turned and mirrored, from one in the storm. */
fn turnedIn(s: Storm, v: vec2<f32>) -> vec2<f32> { return vec2<f32>(dot(v, s.turn), dot(v, vec2<f32>(-s.turn.y, s.turn.x))); }
/** 1, and less for one that has only begun: its lumps are small, and it runs into its neighbours over a shorter way. */
fn youngOf(s: Storm) -> f32 { return min(2.5 * s.tall, 1.0); }
struct Box { least: vec3<f32>, most: vec3<f32> };
/** Where its trunk and the towers before it are (along their own two ways, turnedIn), and where its anvil (before the wind and across it); both over the clouds' base. */
fn trunkBox(s: Storm) -> Box { let by = vec3<f32>(s.broad.x, s.tall, abs(s.broad.y)); return Box((${TRUNK_LOW} + vec3<f32>(500.0, -400.0, 300.0)) * by, (${TRUNK_HIGH} - vec3<f32>(${metres(TRUNK_SPARE)}, 0.0, 300.0)) * by); }
fn anvilBox(s: Storm) -> Box {
  let by = s.size * s.spread;
  let top = ${metres(STORM.top)} * s.tall;
  // (What spreads against the wind comes to a stand where the wind is as fast as it is.)
  let behind = select(s.anvil.x - s.anvil.y, s.anvil.x * s.anvil.x / (4.0 * max(s.anvil.y, 1.0)), s.anvil.y > 0.5 * s.anvil.x);
  let aside = s.anvil.x * 1.07 + 700.0;
  return Box(vec3<f32>(-(behind * 1.1 + 900.0) * by, top - 6400.0 * s.tall, -aside * by), vec3<f32>((s.anvil.y + aside) * by, top + 500.0, aside * by));
}`;

/** Where a ray from the eye goes in and out of the space that the storms take: x over y where it goes by them all. */
export const STORM_SPAN_WGSL = /* wgsl */ `${STORM_WGSL}
fn boxSpan(start: vec3<f32>, inv: vec3<f32>, box: Box) -> vec2<f32> {
  let a = (box.least - start) * inv;
  let b = (box.most - start) * inv;
  return vec2<f32>(max(max(min(a.x, b.x), min(a.y, b.y)), max(min(a.z, b.z), 0.0)), min(max(a.x, b.x), min(max(a.y, b.y), max(a.z, b.z))));
}
fn stormSpan(eyeHigh: f32, rd: vec3<f32>) -> vec2<f32> {
  var span = vec2<f32>(1.0e9, -1.0e9);
  let ahead = extra.e[27].xy;
  for (var i = 0; i < i32(${STORMS}); i++) {
    let s = stormOf(i);
    let o = extra.e[14].zw - s.at;
    let start = vec3<f32>(dot(o, ahead), eyeHigh - ${BASE}, dot(o, vec2<f32>(-ahead.y, ahead.x)));
    let way = vec3<f32>(dot(rd.xz, ahead), rd.y, dot(rd.xz, vec2<f32>(-ahead.y, ahead.x)));
    let inv = 1.0 / select(way, vec3<f32>(1.0e-6), abs(way) < vec3<f32>(1.0e-6));
    let turned = vec3<f32>(turnedIn(s, start.xz), start.y).xzy;
    let goes = vec3<f32>(turnedIn(s, way.xz), way.y).xzy;
    let trunk = boxSpan(turned, 1.0 / select(goes, vec3<f32>(1.0e-6), abs(goes) < vec3<f32>(1.0e-6)), trunkBox(s));
    if (trunk.y > trunk.x) { span = vec2<f32>(min(span.x, trunk.x), max(span.y, trunk.y)); }
    let anvil = boxSpan(start, inv, anvilBox(s));
    if (s.spread > 0.0 && anvil.y > anvil.x) { span = vec2<f32>(min(span.x, anvil.x), max(span.y, anvil.y)); }
  }
  return span;
}
`;

/** The storm itself. Needs heapTex, anvilTex and linWrapSampler. */
const STORM_BODY_WGSL = /* wgsl */ `
/** The larger of two depths, rounded where they meet. */
fn joined(a: f32, b: f32, wide: f32) -> f32 { let m = max(wide - abs(a - b), 0.0) / wide; return max(a, b) + 0.25 * wide * m * m; }

/** How far it is from a place to what a box holds, which nowhere comes nearer than 400 m to its sides, or by of that: 0 within. */
fn outOf(p: vec3<f32>, box: Box, by: f32) -> f32 { let o = length(max(max(box.least - p, p - box.most), vec3<f32>(0.0))); return select(0.0, o + 400.0 * by, o > 0.0); }

/** How a group of towers is turned, by three bits: a place's x and z in it are what lies along xy and along zw. */
fn turnOf(pick: u32) -> vec4<f32> {
  let a = vec2<f32>(select(1.0, -1.0, (pick & 1u) == 1u), 0.0);
  let b = vec2<f32>(0.0, select(1.0, -1.0, (pick & 2u) == 2u));
  return select(vec4<f32>(a, b), vec4<f32>(b, a), (pick & 4u) == 4u);
}

/** depth: metres inside. much: how much of a cloud its anvil is there. stem: 1 in the trunk, 0 in the anvil. open: how open it is there, a half on a wall. thick: from the anvil's underside to its top, metres. */
struct Solid { depth: f32, much: f32, stem: f32, open: f32, thick: f32 };
/** p: before the wind, over the clouds' base, across the wind, from the foot of its trunk. */
fn stormSolid(s: Storm, p: vec3<f32>) -> Solid {
  // (Well beside a box it is enough to know how far off that is.)
  let turned = turnedIn(s, p.xz);
  var trunk = -outOf(vec3<f32>(turned.x, p.y, turned.y), trunkBox(s), youngOf(s));
  var open = 0.5;
  if (trunk > -1500.0) {
    let q = (vec3<f32>(turned.x, p.y, turned.y) / vec3<f32>(s.broad.x, s.tall, s.broad.y) - ${TRUNK_LOW}) / ${metres(HEAPS.stormDot)};
    let had = textureSampleLevel(heapTex, linWrapSampler, (clamp(q, vec3<f32>(0.5), vec3<f32>(255.5, 95.5, 127.5)) + vec3<f32>(0.0, 0.0, s.first)) / vec3<f32>(${HEAPS.size.map(metres).join(", ")}), 0.0).rg;
    let own = had.r * min(min(s.broad.x, abs(s.broad.y)), s.tall);
    open = had.g;
    trunk = select(min(own, trunk), own, trunk == 0.0);
  }
  if (s.spread <= 0.0) { return Solid(trunk, 1.0, 1.0, open, 0.0); }
  let plate = -outOf(p, anvilBox(s), min(2.5 * s.size * s.spread, 1.0));
  if (plate < -1000.0) { return Solid(max(trunk, plate), 1.0, 1.0, open, 0.0); }
  let by = max(s.size * s.spread, 0.02);
  let maps = f32(textureDimensions(anvilTex).y) / ${metres(HEAPS.anvil[1])};
  let own = textureSampleLevel(anvilTex, linWrapSampler, clamp((p.xz / by - vec2<f32>(${HEAPS.anvilFrom.map(metres).join(", ")})) / ${metres(HEAPS.anvilDot)}, vec2<f32>(0.5), vec2<f32>(${HEAPS.anvil.map((v) => metres(v - 0.5)).join(", ")})) / vec2<f32>(${HEAPS.anvil.map(metres).join(", ")}) * vec2<f32>(1.0, 1.0 / maps) + vec2<f32>(0.0, f32(s.own) / maps), 0.0);
  let deep = s.tall * mix(0.35, 1.0, s.spread);
  let under = ${metres(STORM.top)} * s.tall - p.y;
  // (Its underside is steep where it comes out of the trunk, and the steeper the less it has spread.)
  let steep = 1.3 * deep / by;
  let sheet = min(min(own.r * deep - under, under - own.g * deep) / sqrt(1.0 + steep * steep), select(plate, 1.0e6, plate == 0.0));
  let stem = smoothstep(-1300.0, 900.0, trunk - sheet);
  return Solid(joined(trunk, sheet, 1200.0), own.b * smoothstep(0.0, 0.15, s.spread), stem, mix(own.a, open, stem), max(own.r - own.g, 0.0) * deep);
}`;

const WAY_BOX_WGSL = /* wgsl */ `
/** What of a storm the volume of its way to the sun holds. */
fn wayBox(s: Storm) -> Box {
  let own = trunkBox(s);
  // (The trunk's stands askew in it.)
  let mid = 0.5 * (own.least.xz + own.most.xz);
  let half = 0.5 * (own.most.xz - own.least.xz);
  let at = vec2<f32>(mid.x * s.turn.x - mid.y * s.turn.y, mid.x * s.turn.y + mid.y * s.turn.x);
  let reach = vec2<f32>(half.x * s.turn.x + half.y * abs(s.turn.y), half.x * abs(s.turn.y) + half.y * s.turn.x);
  let b = anvilBox(s);
  return Box(min(vec3<f32>(at.x - reach.x, own.least.y, at.y - reach.y), b.least), max(vec3<f32>(at.x + reach.x, own.most.y, at.y + reach.y), b.most));
}`;

/** For the way to the sun through one storm (heaps.ts). */
export const STORM_SOLID_WGSL = STORM_WGSL + STORM_BODY_WGSL + WAY_BOX_WGSL;

/** `onMap`: what to add to a place for its place on the map, which goes with the air. */
export const solidsWgsl = (onMap: string) => /* wgsl */ `
/** What stands at a place. air: as airAt has it. depth: metres inside its skin, before lumps. tall: 1 in a tower, out of which light finds its way sideways. much: how much of a cloud it is, for an anvil is thin. */
struct Body { air: vec3<f32>, depth: f32, tall: f32, much: f32 };
/** How lumpy the place last asked for is: 1, and next to nothing in an anvil, which is ice drawn out by the wind. */
var<private> rough: f32 = 1.0;
/** 1 where the place last asked for is in an anvil: so thin and even that nothing in it throws a shadow of its own. */
var<private> icy: f32 = 0.0;
/** z: 1 where the place last asked for is a storm's, which does not go with the air: xy is what to add to it for its place in the noises, so that the lumps stay on their cloud. */
var<private> moored: vec3<f32>;
/** The ray that is walked: its way, how far it has come, and from where to where on it there can be a storm. (All noughts where a place is asked for by itself.) */
var<private> going: vec3<f32>;
var<private> gone: f32 = 0.0;
var<private> stormy: vec2<f32> = vec2<f32>(-1.0e9, 1.0e9);
/** How far that ray can go on from the place last asked for without meeting anything, metres. Along a ray that is mostly far more than to the nearest cloud. */
var<private> opens: f32 = 0.0;
/** Whose heaps the place last asked for is in: 0 none's, 1 a tower's, 2 a storm's; and how open it is there. */
var<private> heaped: i32 = 0;
var<private> opened: f32 = 0.5;
/** Which storm's, if it is one's. */
var<private> owner: i32 = 0;
/** Where a place is in its part of the heaps' volume, in dots, and what of a way through the sky goes along that part's x and z; upright; how many metres its own are (0: there is no heap); where the part begins and how long it is; which way it is turned. */
struct InHeap { on: vec3<f32>, x: vec2<f32>, z: vec2<f32>, up: f32, metres: f32, first: vec3<f32>, long: f32, which: u32 };
fn heapRead(on: vec3<f32>, h: InHeap) -> vec2<f32> {
  return textureSampleLevel(heapTex, linWrapSampler, (clamp(on, vec3<f32>(0.5), vec3<f32>(h.long, 96.0, 128.0) - 0.5) + h.first) / vec3<f32>(${HEAPS.size.map(metres).join(", ")}), 0.0).rg * vec2<f32>(h.metres, 1.0);
}
${STORM_BODY_WGSL}${WAY_BOX_WGSL}

fn dice3(p: vec2<i32>, turn: u32) -> vec3<f32> {
  var h = (bitcast<u32>(p.x) * 73856093u) ^ (bitcast<u32>(p.y) * 19349663u) ^ (turn * 83492791u);
  h = (h ^ (h >> 16u)) * 0x45d9f3bu; h = (h ^ (h >> 16u)) * 0x45d9f3bu; h = h ^ (h >> 16u);
  return vec3<f32>(f32(h & 1023u), f32((h >> 10u) & 1023u), f32((h >> 20u) & 1023u)) / 1023.0;
}

/** The group of towers of the square a place is in. */
fn towerIn(xz: vec2<f32>, high: f32) -> InHeap {
  let on = (xz + ${onMap}) / ${SQUARE_M}.0;
  let cell = floor(on);
  let at = (on - cell - 0.5) * ${SQUARE_M}.0;
  let one = dice3(vec2<i32>(cell), 1u);
  // (More of them: each square has its own turn at which its towers begin to grow.)
  let grown = smoothstep(one.x * 0.85, one.x * 0.85 + 0.15, ${KIND_WGSL.towers});
  // (One of two groups, turned by quarters and mirrored.)
  // (They too begin as nothing.)
  let size = mix(0.62, 1.05, one.y) * mix(0.45, 1.0, grown) * max(smoothstep(0.0, 0.25, grown), 0.01);
  let pick = u32(one.z * 1023.0);
  let by = 1.0 / (size * ${metres(HEAPS.dot)});
  let turn = turnOf(pick) * by;
  return InHeap(vec3<f32>(dot(at, turn.xy) + 64.0, high * by, dot(at, turn.zw) + 64.0), turn.xy, turn.zw, by, select(0.0, size, grown > 0.0), vec3<f32>(f32((pick >> 3u) & 1u) * 128.0, 0.0, 128.0), 128.0, pick & 15u);
}
/** x: metres inside the towers of the square a place is in; outside never more than it is to those of the squares round about. y: how high they stand. */
fn towerAt(xz: vec2<f32>, high: f32) -> vec2<f32> {
  let at = (fract((xz + ${onMap}) / ${SQUARE_M}.0) - 0.5) * ${SQUARE_M}.0;
  let edge = ${SQUARE_M / 2}.0 - max(abs(at.x), abs(at.y)) + 500.0;
  // (Along the ray: to where it is 500 m inside the next square.)
  let next = (${SQUARE_M / 2 + 500}.0 - at * sign(going.xz)) / max(abs(going.xz), vec2<f32>(1.0e-5));
  let leap = select(min(next.x, next.y), edge, all(going.xz == vec2<f32>(0.0)));
  let h = towerIn(xz, high);
  if (h.metres <= 0.0) { opens = min(opens, leap); return vec2<f32>(-edge, 0.0); }
  var had = heapRead(h.on, h);
  // (Beside its part of the volume, which is small for a small one, it is as far again as to there.)
  let past = length(h.on - clamp(h.on, vec3<f32>(0.5, -1.0e6, 0.5), vec3<f32>(127.5, 95.5, 127.5))) / h.up;
  if (past > 0.0) { had.x = -length(vec2<f32>(had.x, past)); }
  opened = had.y;
  opens = min(opens, min(leap, -had.x - 180.0));
  return vec2<f32>(max(had.x, -edge), 5200.0 * h.metres);
}
/** What the towers of a square take of the sun's light on its way to a place in it, metres: but for the first 600, and all of it. */
fn towerWay(h: InHeap, sunDir: vec3<f32>) -> vec2<f32> {
  if (h.metres <= 0.0) { return vec2<f32>(0.0); }
  let whole = vec3<f32>(128.0, ${HEAPS.size[1]}.0, 128.0);
  let sunny = normalize(vec3<f32>(sunDir.x, max(sunDir.y, 0.035), sunDir.z));
  let way = vec3<f32>(dot(sunny.xz, h.x), sunny.y * h.up, dot(sunny.xz, h.z));
  let inv = 1.0 / select(way, vec3<f32>(1.0e-6), abs(way) < vec3<f32>(1.0e-6));
  let a = -h.on * inv;
  let b = (whole - h.on) * inv;
  let near = max(max(min(a.x, b.x), min(a.y, b.y)), max(min(a.z, b.z), 0.0));
  if (min(max(a.x, b.x), min(max(a.y, b.y), max(a.z, b.z))) <= near) { return vec2<f32>(0.0); }
  let size = vec3<f32>(${TOWER_WAY.map(metres).join(", ")});
  let on = clamp((h.on + way * near) / whole * size, vec3<f32>(0.5), size - 0.5) + size * vec3<f32>(f32(h.which % 3u), f32((h.which / 3u) % 2u), f32(h.which / 6u));
  let ways = textureSampleLevel(stormWayTex, linWrapSampler, on / vec3<f32>(textureDimensions(stormWayTex)), 0.0).rg * h.metres;
  return select(ways.gg, ways.rg, near <= 0.0);
}
/** A storm's trunk. */
fn trunkIn(i: i32, xz: vec2<f32>, high: f32) -> InHeap {
  let s = stormOf(i);
  let ahead = extra.e[27].xy;
  let o = xz + extra.e[14].zw - s.at;
  let by = 1.0 / (vec3<f32>(s.broad.x, s.tall, s.broad.y) * ${metres(HEAPS.stormDot)});
  // (Its own two ways, in the world.)
  let x = (ahead * s.turn.x + vec2<f32>(-ahead.y, ahead.x) * s.turn.y) * by.x;
  let z = (vec2<f32>(-ahead.y, ahead.x) * s.turn.x - ahead * s.turn.y) * by.z;
  return InHeap(vec3<f32>(dot(o, x), high * by.y, dot(o, z)) - ${TRUNK_LOW} / ${metres(HEAPS.stormDot)}, x, z, by.y, min(min(s.broad.x, abs(s.broad.y)), s.tall), vec3<f32>(0.0, 0.0, s.first), 256.0, 0u);
}

var<private> stormOpen: f32 = 0.5;
/** The trunk and the anvil of all storms. x: metres inside; y: how much of a cloud it is there; z: how high the top of what is there lies; w: 1 in the trunk, 0 in the anvil. */
fn stormAt(xz: vec2<f32>, high: f32) -> vec4<f32> {
  var found = vec4<f32>(-1.0e6, 1.0, 0.0, 1.0);
  let ahead = extra.e[27].xy;
  for (var i = 0; i < i32(${STORMS}); i++) {
    let s = stormOf(i);
    let o = xz + extra.e[14].zw - s.at;
    let p = vec3<f32>(dot(o, ahead), high, dot(o, vec2<f32>(-ahead.y, ahead.x)));
    let c = stormSolid(s, p);
    if (c.depth > found.x) { found = vec4<f32>(c.depth, mix(c.much, 1.0, c.stem), mix(300.0 + 4.5 * c.thick * c.much, ${metres(STORM.top)} * s.tall, c.stem), c.stem);
      stormOpen = c.open;
      owner = i;
      moored = vec3<f32>(extra.e[14].zw - s.at, 1.0);
    }
  }
  return found;
}

/** How near a place is to a storm's bright wall, or among towers: 0 to 1. */
fn besideTall(xz: vec2<f32>) -> f32 {
  var beside = smoothstep(0.0, 0.35, ${KIND_WGSL.towers});
  for (var i = 0; i < i32(${STORMS}); i++) {
    let s = stormOf(i);
    beside = max(beside, smoothstep(34000.0, 15000.0, length(xz + extra.e[14].zw - s.at)) * smoothstep(0.4, 0.8, s.tall) * smoothstep(0.0, 0.6, s.size));
  }
  return beside * (1.0 - asSheet());
}

/** What the storms over a place leave of the light that comes to its land, and so back up from there. */
fn belowStorms(xz: vec2<f32>) -> f32 {
  var below = 1.0;
  let ahead = extra.e[27].xy;
  for (var i = 0; i < i32(${STORMS}); i++) {
    let s = stormOf(i);
    let o = xz + extra.e[14].zw - s.at;
    let p = vec2<f32>(dot(o, ahead), dot(o, vec2<f32>(-ahead.y, ahead.x)));
    let oval = length((p / s.size - vec2<f32>(0.6 * s.anvil.y * s.spread, 0.0)) / (vec2<f32>(s.anvil.x + 0.4 * s.anvil.y, 0.95 * s.anvil.x) * max(s.spread, 0.1)));
    let foot = length(p) / (s.wide * ${metres(STORM.tower)});
    below = min(below, min(mix(1.0, 0.45, smoothstep(1.0, 0.7, oval) * s.spread), mix(1.0, 0.05, smoothstep(2.1, 0.8, foot))));
  }
  return below;
}

/**
 * The rain that falls out of the storms, before a ray's way through the clouds: how thick it is, for a ray that goes under their foot. It falls in a few shafts, each
 * thick in its middle and without a rim, that trail behind the storm the more the farther they have fallen; some do not come down to the land. eye: metres over the sea.
 */
fn rainBefore(eye: f32, rd: vec3<f32>, most: f32) -> f32 {
  var all = 0.0;
  let level = max(length(rd.xz), 0.02);
  let ahead = extra.e[27].xy;
  let shafts = array<vec4<f32>, 3>(vec4<f32>(300.0, -300.0, 2500.0, 1.8), vec4<f32>(-1700.0, 2300.0, 1300.0, 1.1), vec4<f32>(2600.0, -2300.0, 1500.0, 0.9));
  for (var i = 0; i < i32(${STORMS}); i++) {
    let s = stormOf(i);
    if (s.spread <= 0.0) { continue; }
    for (var j = 0; j < 3; j++) {
      let shaft = shafts[j];
      let foot = s.at - extra.e[14].zw + (ahead * shaft.x + vec2<f32>(-ahead.y, ahead.x) * shaft.y * sign(s.broad.y)) * s.wide;
      let first = dot(foot, rd.xz) / (level * level);
      let fallen = clamp(${BASE} - eye - rd.y * first - first * first / (2.0 * R_EARTH), -400.0, 1500.0);
      if (first <= -6000.0 || fallen <= -350.0) { continue; }
      let to = foot - ahead * (0.35 * fallen + 0.00025 * fallen * fallen);
      let near = dot(to, rd.xz) / (level * level);
      let aside = (to.x * rd.z - to.y * rd.x) / level;
      let wide = shaft.z * s.wide * (1.0 + 0.0002 * fallen);
      // (Streaks in it, now thick now thin, and none as straight as a post.)
      let streaks = textureSampleLevel(weatherTex, linWrapSampler, vec2<f32>((aside + 0.3 * fallen) / 15000.0 + f32(i * 3 + j) * 0.37, fallen / 21000.0 + f32(j) * 0.21), 0.0);
      let thick = 0.45 + 0.75 * smoothstep(0.25, 0.75, streaks.a) + 0.5 * smoothstep(0.3, 0.8, streaks.b);
      let lands = 1.0 - (0.25 + 0.3 * f32(j)) * smoothstep(100.0, 1000.0, fallen + 500.0 * (streaks.g - 0.5));
      all += shaft.w * thick * lands * exp(-aside * aside / (wide * wide)) * smoothstep(-0.6 * wide, 0.8 * wide, min(near, most)) * smoothstep(-350.0, 150.0, fallen) * smoothstep(0.0, 0.6, s.spread);
    }
  }
  return all;
}

/** How far a ray can go that is so many metres over all there is: for ever if it does not come down. */
fn overAll(more: f32) -> f32 { return select(more / max(-going.y, 1.0e-4), select(1.0e9, more, all(going == vec3<f32>(0.0))), going.y >= 0.0); }

/** How high the highest hill of the map stands, or the lid that cuts it off. */
fn highest() -> f32 { return min(${KIND_WGSL.high}, ${KIND_WGSL.lid}); }

/** The air of a place so high. (Well over the highest hill of the map there is nothing to ask it for.) */
fn airUpTo(xz: vec2<f32>, high: f32) -> vec3<f32> {
  if (${KIND_WGSL.towers} + ${STORMS} > 0.0 && high > highest() + 700.0) { return vec3<f32>(-1.0, highest(), 0.5); }
  return airAt(xz);
}

/** The map's cloud at a place, whose air is \`raw\`, with the towers. */
fn lowOf(raw: vec3<f32>, xz: vec2<f32>, high: f32) -> Body {
  var body = Body(raw, domeDepth(high, raw), 0.0, 1.0);
  rough = 1.0;
  if (${KIND_WGSL.towers} + ${STORMS} > 0.0) {
    sheeted = 1.0;
    // (The map's own measure is a little off now and then, that of the heaps is true.)
    if (raw.x == -1.0) { body.depth = highest() + 350.0 - high; opens = overAll(-body.depth); } else {
      // (What counts along a ray is how steep the hills are: one that rises leaves all but the steepest under it.)
      let over = -body.depth - 0.68 * domeLumps(raw);
      opens = max(max(0.8 * over, -select(2400.0, 900.0, ${KIND_WGSL.rolls} > 0.0) * raw.x - 100.0), min(0.85 * over * sqrt(1.0 + flank * flank) / max(1.4 * flank * length(going.xz) - going.y, 0.25), 1000.0) * select(0.0, 1.0, any(going != vec3<f32>(0.0))));
      // (Under a base that rises between its bellies it is open up to that.)
      if (${KIND_WGSL.shelves} > 0.0 && high < shelf.x - 150.0) { opens = max(opens, (shelf.x - 150.0 - high) / (max(going.y, 0.0) + 0.4) * smoothstep(0.1, 0.3, raw.x)); }
    }
  }
  heaped = 0;
  opened = 0.5;
  if (${KIND_WGSL.towers} > 0.0 && high > ${metres(MOST_TOWER)}) { let over = high - ${metres(MOST_TOWER - 300)}; body.depth = max(body.depth, -over - 700.0); opens = min(opens, overAll(over)); }
  else if (${KIND_WGSL.towers} > 0.0) {
    let found = towerAt(xz, high);
    let own = smoothstep(-300.0, 300.0, found.x - body.depth);
    heaped = select(0, 1, own > 0.5);
    sheeted = 1.0 - own;
    opened = mix(0.5, opened, own);
    // (Its foot is broad and flat as every cloud's, and its lumps are those of a large one.)
    let young = clamp(found.y / 1450.0, 0.0, 1.0);
    rough = mix(1.0, 0.6 * young, own);
    body = Body(vec3<f32>(max(raw.x, 0.24 * own), mix(raw.y, max(found.y, raw.y), own), raw.z), joined(body.depth, found.x, max(450.0 * young, 1.0)), own, 1.0);
    if (own > 0.5 && high < 900.0) { body.air.z += 0.55 * smoothstep(0.5, 1.0, own) * footOf(xz + ${onMap}) / 50.0; }
  }
  return body;
}

/** How much higher than elsewhere the foot of a tower or a storm is, metres: it hangs down here and there. (xz: goes with its cloud.) */
fn footOf(xz: vec2<f32>) -> f32 {
  let w = textureSampleLevel(weatherTex, linWrapSampler, xz * 0.00007 + vec2<f32>(0.43, 0.17), 0.0);
  return 400.0 * smoothstep(0.3, 0.95, w.r) + 180.0 * w.a;
}

/** All that stands there: with the storms too. */
fn bodyOf(raw: vec3<f32>, xz: vec2<f32>, high: f32) -> Body {
  var body = lowOf(raw, xz, high);
  icy = 0.0;
  if (${STORMS} > 0.0 && gone < stormy.x) { opens = min(opens, stormy.x - gone); moored = vec3<f32>(0.0); }
  else if (${STORMS} > 0.0 && gone > stormy.y) { moored = vec3<f32>(0.0); }
  else if (${STORMS} > 0.0) {
    var storm = stormAt(xz, high);
    // (In a grey deck it ends within that, whose own base goes on under it.)
    if (${KIND_WGSL.shelves} > 0.0) { storm.x = min(storm.x, high - mix(-2000.0, shelf.x + 160.0, shelved())); }
    opens = min(opens, -storm.x - 160.0);
    let own = smoothstep(-400.0, 400.0, storm.x - body.depth);
    if (own < 0.5) { moored = vec3<f32>(0.0); }
    if (own > 0.5) { heaped = 2; }
    opened = mix(opened, stormOpen, own);
    icy = own * (1.0 - storm.w);
    sheeted *= 1.0 - own;
    let young = youngOf(stormOf(owner));
    rough = mix(rough, 0.62 * storm.w * young, own);
    body = Body(vec3<f32>(max(body.air.x, mix(0.14, 0.26, storm.w) * own), mix(body.air.y, storm.z, own), body.air.z), joined(body.depth, storm.x, max(500.0 * young, 1.0)), max(body.tall, own), mix(1.0, storm.y, own));
    if (heaped == 2 && high < 1500.0) { let moor = xz + moored.xy;
      // (And out under its lower towers there is less of it. Little by little from a low cloud beside it, whose foot is where it was.)
      body.air.z += (footOf(moor) + 380.0 * smoothstep(4200.0, 10000.0, length(moor))) * smoothstep(0.5, 1.0, own) / 50.0; }
  }
  return body;
}

/**
 * What the storms take of the sun's light on its way to a place, metres of whole cloud: without the first 700 m, and all of it. It is read where the
 * way to the sun comes into the storm's space, so it holds for the land and for the clouds beside it too.
 */
fn stormWay(xz: vec2<f32>, high: f32, sunDir: vec3<f32>) -> vec2<f32> {
  if (${STORMS} <= 0.0) { return vec2<f32>(0.0); }
  let ahead = extra.e[27].xy;
  let way = normalize(vec3<f32>(dot(sunDir.xz, ahead), max(sunDir.y, 0.035), dot(sunDir.xz, vec2<f32>(-ahead.y, ahead.x))));
  let inv = 1.0 / select(way, vec3<f32>(1.0e-6), abs(way) < vec3<f32>(1.0e-6));
  var all = vec2<f32>(0.0);
  for (var i = 0; i < i32(${STORMS}); i++) {
    let s = stormOf(i);
    let o = xz + extra.e[14].zw - s.at;
    let p = vec3<f32>(dot(o, ahead), high, dot(o, vec2<f32>(-ahead.y, ahead.x)));
    let box = wayBox(s);
    let a = (box.least - p) * inv;
    let b = (box.most - p) * inv;
    let near = max(max(min(a.x, b.x), min(a.y, b.y)), max(min(a.z, b.z), 0.0));
    if (min(max(a.x, b.x), min(max(a.y, b.y), max(a.z, b.z))) <= near) { continue; }
    let size = vec3<f32>(${WAY_BOX.map(metres).join(", ")});
    let on = clamp((p + way * near - box.least) / (box.most - box.least) * size, vec3<f32>(0.5), size - 0.5) + vec3<f32>(0.0, 0.0, ${metres(3 * TOWER_WAY[2])} + f32(i) * size.z);
    let ways = textureSampleLevel(stormWayTex, linWrapSampler, on / vec3<f32>(textureDimensions(stormWayTex)), 0.0).rg;
    all += select(ways.gg, ways.rg, near <= 0.0);
  }
  return all;
}
`;

/** Each has a face of its own: where it first stood says which, or `shape`, any number. */
export interface StormPlace { x: number; z: number; size?: number; grown?: number; shape?: number }

/** So many numbers from one, 0 to 1. */
const diceOf = (seed: number, many: number) => Array.from({ length: many }, (_, i) => { let h = Math.imul((seed | 0) + i * 7919, 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h ^= h >>> 16; return (h >>> 0) / 4294967296; });
/** What tells it from others, as the shaders have it (FACES_AT). */
export function faceOf(shape: number): [number, number, number, number] {
  const [a, b, c, d, e, f] = diceOf(Math.round(shape * 1000) + 17, 6), wide = 10300 + 2200 * c;
  return [(a - 0.5) * 1.5, (0.82 + 0.6 * b * b) * (d < 0.5 ? -1 : 1), wide * (e < 0.4 ? -1 : 1), Math.min(wide * (0.27 + 0.3 * f), 18300 - wide)];
}

/** The storms of a sky. One keeps its face for as long as it is there, wherever it goes. */
export class Storms {
  private known: { x: number; z: number; shape: number }[] = [];
  /** Their numbers in a frame. `wind`: where to it blows up there. */
  put(extra: Float32Array, storms: readonly StormPlace[], wind: readonly [number, number]) {
    const all = storms.slice(0, MOST_STORMS), before = this.known;
    extra[106] = all.length;
    extra.set(wind, 108);
    this.known = all.map(({ x, z, shape }) => {
      // (The nearest of those that were there a frame ago, if it can be that one.)
      const was = before.reduce<{ x: number; z: number; shape: number } | null>((best, b) => (Math.hypot(b.x - x, b.z - z) < (best ? Math.hypot(best.x - x, best.z - z) : 2000) ? b : best), null);
      return { x, z, shape: shape ?? was?.shape ?? Math.round(x / 500) * 31 + Math.round(z / 500) * 57 };
    });
    all.forEach((s, i) => { extra.set([s.x, s.z, s.size ?? 1, s.grown ?? 1], 112 + i * 4); extra.set(faceOf(this.known[i].shape), FACES_AT + i * 4); });
  }
}
