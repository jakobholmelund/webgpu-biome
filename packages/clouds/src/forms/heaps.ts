// Heaps upon heaps: the shapes of the towers and of the thundercloud, made once on the graphics card and then only read.
//
// A great cloud is heads that carry heads. So each is some thousand balls, large ones that carry middle ones that carry small ones, and what is
// kept of them is how far it is to their skin, metre for metre, and how open a place is, in a volume (rg16float). An anvil is wide and thin and needs no volume: a map says how high its
// underside and its top lie and how much of a cloud there is. And because a storm shades itself for tens of kilometres, a third, small volume
// holds how much cloud lies between each place of a storm and the sun; it is made anew only when the sun or the storm is another.

import { GPU_BUF, GPU_TEX } from "../gpu.ts";
import { EXTRA_LONG } from "./kind.ts";
import { FACES_AT, HEAPS, STORMS, STORM_SOLID_WGSL, TOWER_WAY, WAY_BOX, waysFor } from "./solids.ts";

type Ball = [x: number, y: number, z: number, r: number];

/** Random numbers, the same ones each time. */
const diceOf = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
type Dice = ReturnType<typeof diceOf>;

/** Whether a ball is lost inside one of those. */
function buried([x, y, z, r]: Ball, all: readonly Ball[], but: Ball): boolean {
  // (By squares: this is asked a million times, in the frame that begins them.)
  for (const b of all) {
    const room = b[3] - r * 0.6;
    if (room > 0 && b !== but) { const dx = x - b[0], dy = y - b[1], dz = z - b[2]; if (dx * dx + dy * dy + dz * dz < room * room) return true; }
  }
  return false;
}

/** The heads that sit on each of `on`: spread evenly over it, each its own size, none on its underside and none smaller than `least`. */
function heads(dice: Dice, on: readonly Ball[], many: number, size: readonly [number, number], least: number, among: readonly Ball[]): Ball[] {
  const all: Ball[] = [];
  for (const b of on) {
    const turn = dice() * 6.283;
    for (let i = 0; i < many; i++) {
      const up = 1 - (1.35 * (i + dice())) / many, round = turn + i * 2.39996 + (dice() - 0.5) * 0.9, flat = Math.sqrt(Math.max(1 - up * up, 0));
      // (On the very top a broad one: a small one there would be a tip.)
      const r = b[3] * Math.max(size[0] + (size[1] - size[0]) * dice() ** 1.6, up > 0.72 ? 0.45 : 0);
      if (r < least) continue;
      const out = b[3] - r * ((up > 0.72 ? 0.5 : 0.25) + 0.35 * dice()), one: Ball = [b[0] + Math.cos(round) * flat * out, b[1] + up * out, b[2] + Math.sin(round) * flat * out, r];
      if (!buried(one, among, b)) all.push(one);
    }
  }
  return all;
}

/** One tower: a stack of balls that wanders as it rises, broad at its foot, narrower on its way up, and swells once more at its head. */
function tower(dice: Dice, x: number, z: number, high: number, wide: number, lean: readonly [number, number]): Ball[] {
  // (Never a single ball.)
  wide = Math.min(wide, high * 0.36);
  const all: Ball[] = [];
  let ox = 0, oz = 0;
  for (let y = wide * 0.3; ; ) {
    const t = Math.min(y / high, 1), swell = 1.16 - 0.66 * t + 0.2 * Math.exp(-(((t - 0.8) / 0.14) ** 2)), r = wide * swell * (0.86 + 0.28 * dice());
    const last = y + r >= high, at = last ? Math.max(high - r, r * 0.3) : y;
    all.push([x + ox + lean[0] * at, at, z + oz + lean[1] * at, r]);
    if (last) return all;
    ox += (dice() - 0.5) * wide * 0.55; oz += (dice() - 0.5) * wide * 0.55;
    y += r * (0.75 + 0.3 * dice());
  }
}

/** The towers of one square: a mountain of cloud, whose tops stand shoulder to shoulder, some high and some low, on one broad mass. */
function group(seed: number): Ball[] {
  const dice = diceOf(seed), along = dice() * 6.283, cx = Math.cos(along), cz = Math.sin(along), lean: [number, number] = [(dice() - 0.5) * 0.24, (dice() - 0.5) * 0.24];
  const at = (a: number, aside: number): [number, number] => [cx * a - cz * aside, cz * a + cx * aside], big: Ball[] = [], many = 5, chief = 1 + Math.floor(dice() * 3);
  // (All of it well within its square: what would stand out is moved in, a tower as a whole and each by its own way, or they would stand in a row along its side.)
  const put = (all: Ball[]) => {
    for (const i of [0, 2] as const) {
      const out = Math.max(...all.map((b) => Math.abs(b[i]) + b[3] * 1.6 - HEAPS.within));
      if (out > 0) { const by = Math.sign(all[0][i]) * out * (1 + 0.5 * dice()); for (const b of all) b[i] -= by; }
    }
    big.push(...all);
  };
  for (let i = 0; i < many; i++) {
    const far = Math.abs(i - chief), high = i === chief ? 4900 + dice() * 400 : (4300 - 850 * far) * (0.72 + 0.4 * dice());
    put(tower(dice, ...at((i / (many - 1) - 0.5) * 4700, (dice() - 0.5) * 1500), high, (i === chief ? 1350 : 1220 - 130 * far) * (0.9 + 0.2 * dice()), lean));
  }
  for (let i = 0; i < 6; i++) put(tower(dice, ...at((dice() - 0.5) * 5200, (i & 1 ? 1 : -1) * (1100 + 900 * dice())), 1300 + 2100 * dice() ** 1.4, 560 + 330 * dice(), lean));
  for (let i = 0; i < 22; i++) { const r = 420 + dice() * 600, [x, z] = at((dice() - 0.5) * 6800, (dice() - 0.5) * 4600); put([[x, r * (0.25 + 0.4 * dice()), z, r]]); }
  const middle = heads(dice, big, 12, [0.2, 0.6], 170, big), small = heads(dice, middle, 9, [0.24, 0.58], 95, [...big, ...middle]);
  return [...big, ...middle, ...small];
}

/** What stands where in a thundercloud, metres. trunks: x, z, how wide, how high. heads: what the rising air throws up through the lid. steps: towers beside them; heaps: how their line swings aside as it goes out. */
interface Plan { trunks: [number, number, number, number][]; heads: Ball[]; steps: [number, number, number, number][]; swings: number; heaps: number }
const PLANS: Plan[] = [
  { trunks: [[0, 0, 2700, 8600], [-900, 1700, 1900, 8600], [900, -1600, 2050, 8600]],
    heads: [[300, 8700, 0, 1000], [-1000, 8600, 1200, 700], [1700, 8500, -900, 760], [-1300, 8450, -900, 600], [1500, 8500, 1300, 560]],
    steps: [[-3300, -1100, 7700, 1300], [-4700, 700, 6100, 1350], [-6300, -500, 4500, 1200], [-1300, 3700, 5700, 1200], [1900, -3700, 4700, 1250], [2700, 3300, 3300, 1100], [-2700, -3500, 4000, 1050]], swings: 420, heaps: 5 },
  // Two trunks: the older one before the wind, the younger, not yet as high, where new air comes in.
  { trunks: [[1000, -1300, 2350, 8600], [1900, -2500, 1700, 8600], [300, -300, 1700, 8400], [-4700, 2300, 1850, 7900], [-5500, 1500, 1450, 7300]],
    heads: [[1100, 8650, -1300, 980], [2300, 8500, -2200, 660], [200, 8500, -600, 640], [-4600, 8000, 2200, 950], [-5700, 7300, 1500, 760]],
    steps: [[-2000, 600, 6500, 1600], [-2500, -1500, 3400, 1150], [-7500, 3000, 5200, 1250], [-7300, 400, 3700, 1150], [3900, -3900, 3900, 1100], [2700, 1700, 3000, 1100], [-3900, 4300, 3300, 950], [-9000, 1500, 3300, 1000]], swings: -700, heaps: 5 },
];
/** The thundercloud without its anvil. x: before the wind up there. In front of its trunk, where the wind comes from, new towers rise in steps, and beyond them lower ones, in heaps with open air between, reach far out. */
function storm(seed: number, plan: Plan): Ball[] {
  const dice = diceOf(seed), big: Ball[] = [], lean: [number, number] = [0.12, 0];
  for (const [x, z, wide, high] of plan.trunks) {
    for (let y = 700; y < high; y += wide * 0.55) {
      const t = y / high, r = wide * (1.12 - 0.85 * t * (1 - t)) * (0.88 + 0.24 * dice());
      big.push([x + 0.1 * y + (dice() - 0.5) * 900, Math.min(y, high + 300 - r * 0.8), z + (dice() - 0.5) * 900, r]);
    }
  }
  big.push(...plan.heads.map((b): Ball => [...b]));
  for (const [x, z, high, wide] of plan.steps) big.push(...tower(dice, x, z, high * (0.92 + 0.16 * dice()), wide, lean));
  for (let i = 0; i < plan.heaps; i++) {
    const x = -8300 - 2050 * i, z = plan.swings * i + (dice() - 0.5) * 1900, wide = 1250 - 160 * i;
    for (let j = 0; j < 4 - (i >> 1); j++) big.push(...tower(dice, x + (dice() - 0.5) * 2100, z + (dice() - 0.5) * 3000, (3500 - 560 * i) * (j ? 0.3 + 0.55 * dice() : 0.85 + 0.2 * dice()), wide * (0.65 + 0.45 * dice()), lean));
    for (let j = 0; j < 10; j++) { const r = (820 - 90 * i) * (0.5 + 0.7 * dice()); big.push([x + (dice() - 0.5) * 3300, r * 0.3, z + (dice() - 0.5) * 5200, r]); }
  }
  // A broad skirt of low heaps about its foot, thick ones and close to it: a thin one far out would be a tongue.
  for (let i = 0; i < 64; i++) {
    const a = dice() * 6.283, out = Math.sqrt(dice()), far = 2700 + (2500 - 900 * Math.cos(a)) * out, r = (1150 - 420 * out) * (0.62 + 0.6 * dice());
    big.push([Math.cos(a) * far * 1.1 - 900, r * (0.3 + 0.45 * dice()), Math.sin(a) * far, r]);
  }
  // (And no open sky between that and the trunk, for an eye under it.)
  for (let i = 0; i < 15; i++) {
    const a = i * 2.39996, far = 1500 + 3300 * Math.sqrt((i + 0.5) / 15), r = 950 + 450 * dice();
    big.push([Math.cos(a) * far - 500, r * (0.55 + 0.3 * dice()), Math.sin(a) * far, r]);
  }
  // (With the heads on them all within the volume, whose side would cut them off: what would stand out is moved in, each by its own way.)
  for (const b of big) {
    const aside = -HEAPS.stormFrom[1] - 450 - b[3] * 1.9, first = HEAPS.stormFrom[0] + 700 + b[3] * 1.9, out = Math.abs(b[2]) - aside;
    if (out > 0) b[2] = Math.sign(b[2]) * (aside - 0.6 * out);
    if (b[0] < first) b[0] = first + 0.6 * (first - b[0]);
  }
  const middle = heads(dice, big, 11, [0.2, 0.55], 250, big), small = heads(dice, middle, 7, [0.26, 0.58], 150, [...big, ...middle]);
  return [...big, ...middle, ...small];
}

/** So many balls at most in one of them, for the list a square of the volume makes of those that matter to it. */
const MOST = 4000;
const byNumber = (balls: Ball[]) => balls.slice(0, MOST);

/** The heaps that are made: where each lies in the volume, how wide its dots are, over how many metres two balls run into each other, and how far they are bent out of round. */
const PLACES = [
  ...[11, 5].map((seed, i) => ({ balls: () => byNumber(storm(seed, PLANS[i])), at: [0, i * 256], dots: [256, 128], dot: HEAPS.stormDot, from: HEAPS.stormFrom, soft: 55, bent: 190 })),
  ...[3, 8].map((seed, i) => ({ balls: () => byNumber(group(seed)), at: [i * 128, 128], dots: [128, 128], dot: HEAPS.dot, from: [-64 * HEAPS.dot, -64 * HEAPS.dot], soft: 32, bent: 130 })),
];

const HEAPS_WGSL = /* wgsl */ `
/** first: which slice; its size in dots. start: the place of the heap's first dot, metres; w: how wide a dot is. more: how far they are bent out of round; how many balls; over how many metres they run together. */
struct Ask { first: vec4<u32>, start: vec4<f32>, more: vec4<f32> };
@group(0) @binding(0) var<uniform> ask: Ask;
@group(0) @binding(1) var<storage, read> balls: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> depths: array<f32>;
@group(0) @binding(3) var<storage, read_write> made: array<u32>;

var<workgroup> best: atomic<i32>;
var<workgroup> many: atomic<u32>;
var<workgroup> near: array<u32, ${MOST}>;

fn hash(p: vec3<i32>) -> vec3<f32> {
  var n = bitcast<u32>(p.x) * 374761393u + bitcast<u32>(p.y) * 668265263u + bitcast<u32>(p.z) * 1440662683u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  n = n ^ (n >> 16u);
  return vec3<f32>((vec3<u32>(n) >> vec3<u32>(0u, 10u, 20u)) & vec3<u32>(1023u)) / 511.5 - 1.0;
}
fn wander(p: vec3<f32>) -> vec3<f32> {
  let i = vec3<i32>(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  var sum = vec3<f32>(0.0);
  for (var c = 0; c < 8; c++) {
    let o = vec3<i32>(c & 1, (c >> 1) & 1, c >> 2);
    let w = select(1.0 - u, u, o == vec3<i32>(1));
    sum += hash(i + o) * w.x * w.y * w.z;
  }
  return sum;
}

fn depthAt(at: vec3<f32>, count: u32, about: f32) -> f32 {
  // (Bent a little, large and small: no head is a ball.)
  let p = at + ask.more.x * (wander(at / (7.0 * ask.more.x)) + 0.38 * wander(at / (2.4 * ask.more.x) + 31.0));
  var sum = 0.0;
  for (var i = 0u; i < count; i++) {
    let b = balls[near[i]];
    sum += exp(clamp((b.w - length(p - b.xyz) - about) / ask.more.z, -60.0, 60.0));
  }
  let depth = about + ask.more.z * log(max(sum, 1.0e-26));
  return depth * select(1.0, 0.86, depth < 0.0);
}

/** Eight dots each way at once. Only the balls whose skin can be the nearest one in there are looked at dot by dot. */
@compute @workgroup_size(4, 8, 8)
fn heap(@builtin(workgroup_id) tile: vec3<u32>, @builtin(local_invocation_id) id: vec3<u32>, @builtin(local_invocation_index) index: u32) {
  let dot = ask.start.w;
  let first = ask.start.xyz + vec3<f32>(tile + vec3<u32>(0u, 0u, ask.first.x * 2u)) * 8.0 * dot;
  let middle = first + 4.0 * dot;
  let reach = 6.93 * dot + 1.7 * ask.more.x;
  let all = u32(ask.more.y);
  if (index == 0u) { atomicStore(&best, -2000000); }
  workgroupBarrier();
  for (var i = index; i < all; i += 256u) { let b = balls[i]; atomicMax(&best, i32(floor(b.w - length(middle - b.xyz)))); }
  workgroupBarrier();
  let about = f32(atomicLoad(&best));
  for (var i = index; i < all; i += 256u) {
    let b = balls[i];
    if (b.w - length(middle - b.xyz) > about - 2.0 * reach - 7.0 * ask.more.z) { near[atomicAdd(&many, 1u)] = i; }
  }
  workgroupBarrier();
  let count = atomicLoad(&many);
  let own = first + (vec3<f32>(vec3<u32>(id.x * 2u, id.yz)) + 0.5) * dot;
  let place = tile * 8u + vec3<u32>(id.x * 2u, id.y, id.z + ask.first.x * 16u);
  let to = place.x + (place.y + place.z * ${HEAPS.size[1]}u) * ask.first.y;
  depths[to] = depthAt(own, count, about);
  depths[to + 1u] = depthAt(own + vec3<f32>(dot, 0.0, 0.0), count, about);
}

fn known(p: vec3<i32>) -> f32 {
  let size = vec3<i32>(i32(ask.first.y), ${HEAPS.size[1]}, i32(ask.first.z));
  let q = clamp(p, vec3<i32>(0), size - 1);
  return depths[u32(q.x + (q.y + q.z * size.y) * size.x)];
}
/** How open a place is to the sky and to what is round about it: a half on a wall, more on a head, little in a fold between two. */
fn openAt(p: vec3<i32>) -> f32 {
  let own = clamp(known(p), 0.0, 500.0);
  var sum = 0.0;
  for (var i = 0; i < 9; i++) {
    var way = vec3<f32>(0.0, 1.0, 0.0);
    if (i > 0) { let a = f32(i) * 0.7854; let up = select(0.05, 0.75, (i & 1) == 1); way = normalize(vec3<f32>(cos(a), up, sin(a))); }
    var open = 1.0;
    for (var j = 0; j < 3; j++) {
      let t = array<f32, 3>(330.0, 850.0, 2000.0)[j];
      let d = known(p + vec3<i32>(round(way * t / ask.start.w)));
      open = min(open, clamp(0.5 - 0.62 * (d - own) / t, 0.0, 1.0) + 0.12 * f32(j));
    }
    sum += open * select(1.0, 1.6, i == 0);
  }
  return clamp(sum / 9.6, 0.0, 1.0);
}
/** Both together, two dots to a number each. */
@compute @workgroup_size(4, 8, 8)
fn opened(@builtin(global_invocation_id) id: vec3<u32>) {
  let p = vec3<i32>(vec3<u32>(id.x, id.y, id.z + ask.first.x * 16u));
  made[id.x + (id.y + id.z * ${HEAPS.size[1]}u) * ask.first.y] = pack2x16float(vec2<f32>(known(p), openAt(p)));
}
`;

const ANVIL_WGSL = /* wgsl */ `
/** face: how far it spreads by itself, how far the wind carries that, metres; which of the storms it is; a number of its own. */
@group(0) @binding(0) var<uniform> face: vec4<f32>;
@group(0) @binding(1) var anvilOut: texture_storage_2d<rgba16float, write>;

fn hash(p: vec2<i32>) -> f32 {
  var n = bitcast<u32>(p.x) * 374761393u + bitcast<u32>(p.y) * 668265263u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return f32((n ^ (n >> 16u)) & 0xffffu) / 65535.0;
}
/** A noise that comes round again after \`round\` of them: 0 to 1. */
fn wave(p: vec2<f32>, round: i32) -> f32 {
  let i = vec2<i32>(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let x = vec2<i32>((i.x % round + round) % round, ((i.x + 1) % round + round) % round);
  return mix(mix(hash(vec2<i32>(x.x, i.y)), hash(vec2<i32>(x.y, i.y)), u.x), mix(hash(vec2<i32>(x.x, i.y + 1)), hash(vec2<i32>(x.y, i.y + 1)), u.x), u.y);
}
/** Bags of cloud that hang down, each round. */
fn bags(p: vec2<f32>) -> f32 {
  let i = vec2<i32>(floor(p));
  var most = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let c = i + vec2<i32>(x, y);
      let d = vec2<f32>(c) + 0.2 + 0.6 * vec2<f32>(hash(c + 71), hash(c - 37)) - p;
      most = max(most, (0.5 + 0.5 * hash(c + 13)) * sqrt(max(1.0 - dot(d, d) * 2.1, 0.0)));
    }
  }
  return most;
}

/**
 * r: how far its underside lies under the storm's top, g: how far its own top does, metres (beyond its rim the first is the less). b: how much of a cloud it is.
 * a: how much of the light finds its way there, as a heap's openness has it: its fibres and folds.
 * It is ice that streams out from over the tower, slower the farther it is, while the wind carries all of it. So what is of one age lies on a circle that has grown and gone
 * before the wind, and each fibre is what once went out one way: it leaves the tower straight and bends round into the wind.
 */
@compute @workgroup_size(8, 8, 1)
fn anvil(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = face.w;
  let p = vec2<f32>(${HEAPS.anvilFrom.map((v) => v.toFixed(1)).join(", ")}) + (vec2<f32>(id.xy) + 0.5) * ${HEAPS.anvilDot.toFixed(1)};
  // (It does not go quite straight: it swings to and fro.)
  let swing = vec2<f32>(wave(p / 5200.0 + own + 60.0, 9973), wave(p / 5200.0 + own + 90.0, 9973)) - 0.5;
  let d = p - vec2<f32>(500.0, 0.0) + swing * 1100.0 * smoothstep(1500.0, 8000.0, length(p));
  let far = max(length(d), 1.0);
  // Its age here, 1 at the rim: the first time that the circle comes by.
  let b = 2.0 * d.x * face.y + face.x * face.x;
  let under = b * b - 4.0 * face.y * face.y * far * far;
  let age = 2.0 * far * far / max(b + sqrt(max(under, 0.0)), 1.0);
  let out = d - vec2<f32>(face.y * age, 0.0);
  let long = max(length(out), 1.0);
  // (And no fibre is as straight as its neighbour.)
  let turn = atan2(out.y, out.x) / 6.2831853 + 0.5 + 0.010 * (wave(p / 1900.0 + own + 30.0, 9973) - 0.5) + 0.004 * (wave(p / 700.0 + own + 44.0, 9973) - 0.5);
  let lee = smoothstep(-0.6, 0.9, out.x / long);
  let q0 = sqrt(age);
  // (Farther to one side than to the other.)
  let lobes = 0.27 * wave(vec2<f32>(turn * 5.0, own + 0.5), 5) + 0.16 * wave(vec2<f32>(turn * 14.0, own + 3.5), 14);
  let tufts = 0.09 * wave(vec2<f32>(turn * 37.0, own + 5.5), 37);
  let reach = 0.76 + (lobes + tufts) * 0.62;
  let q = q0 / reach;
  // (Metres to the rim: how fast the circle grows there, against the wind and before it.)
  let speed = (2.0 * face.y * out.x + face.x * face.x) / (2.0 * long);
  var edge = (reach * reach - age) * speed;
  if (under < 0.0 || speed <= 0.0) { edge = min(edge, -0.5 * (2.0 * face.y * far - b) / max(face.y, 1.0)); }
  // Fibres, finer and finer, all along the way it streams; at the rim each ends where it will.
  let along = q0 * face.x;
  let fine = wave(vec2<f32>(turn * 97.0, along / 5200.0 + own), 97) * 0.34 + wave(vec2<f32>(turn * 223.0, along / 3300.0 + 7.0), 223) * 0.36 + wave(vec2<f32>(turn * 487.0, along / 2100.0 + 3.0), 487) * 0.3;
  let broad = wave(vec2<f32>(turn * 19.0, along / 5200.0 + own + 11.0), 19);
  // (In some places in long threads, in others hardly at all.)
  let loose = wave(p / 3100.0 + own + 70.0, 9973);
  let ends = mix(450.0, 1500.0, lee) * (0.1 + 2.2 * loose * loose + 0.5 * broad * broad);
  let thread = smoothstep(0.2, 0.8, fine);
  let frayed = smoothstep(0.0, mix(400.0, 1500.0, lee) * (0.4 + 1.2 * loose), edge - ends * (1.0 - thread));
  let inner = clamp(1.0 - q, 0.0, 1.0);
  // It swells and sinks: in round bulges near the tower, more and more drawn out along its way.
  let round1 = bags(p / 2600.0 + own + 20.0) - 0.4;
  let round2 = bags(p / 1050.0 + own + 55.0) - 0.4;
  let round3 = bags(p / 430.0 + own + 5.0) - 0.4;
  let flutes = wave(vec2<f32>(turn * 43.0, along / 6200.0 + own + 21.0), 43) - 0.5;
  let slow = wave(p / 6100.0 + own + 12.0, 9973) - 0.5;
  let within = smoothstep(0.0, 3200.0, edge);
  let boils = smoothstep(0.62, 0.3, q + 0.35 * slow);
  // (Ice is far thinner than droplets are: the sun comes through a kilometre of it, and against the sun a broad rim burns white.)
  let body = pow(smoothstep(0.03, mix(0.5, 0.72, lee), inner + 0.10 * (thread - 0.5) + 0.12 * (broad - 0.5)), 2.0);
  let much = frayed * mix(mix(0.055, 0.036, lee) * mix(0.5, 1.5, thread) * mix(0.16, 1.0, smoothstep(0.0, mix(1200.0, 5200.0, lee) * (0.5 + loose), edge)), 0.42 + 0.4 * boils, body);
  // Its top is a low dome that the towers' heads break through; at the rim it is thin.
  let sag = 260.0 + 1500.0 * pow(min(q, 1.3), 2.3) + 560.0 * slow * smoothstep(0.2, 0.9, q);
  let hangs = bags(p / 1000.0 + own + 9.0) * 0.65 + bags(p / 520.0 + own) * 0.35;
  let bagged = hangs * 330.0 * smoothstep(0.06, 0.25, inner) * smoothstep(0.75, 0.5, inner) * smoothstep(0.4, 0.65, wave(p / 4300.0 + own + 40.0, 9973));
  // Its underside rises from the tower in one line, steep at first and then ever less.
  let neck = length(d * vec2<f32>(mix(1.0, 0.82, smoothstep(-1000.0, 3000.0, d.x)), 1.0));
  let lens = 1250.0 * pow(inner, 0.8) * (1.0 + 0.7 * slow) + 6400.0 * exp(-neck / 3500.0);
  // (No blunt end anywhere: it thins out to its rim.)
  let deep = min(lens, 1.05 * max(edge, 0.0)) + 160.0 * smoothstep(0.0, 1500.0, edge) + bagged + within * (330.0 * round1 + 170.0 * round2 + 190.0 * flutes + 110.0 * (fine - 0.5)) * smoothstep(0.02, 0.3, inner);
  let crisp = mix(1.0, mix(0.9, 0.2, lee), smoothstep(0.35, 0.7, q)) * smoothstep(0.0, 1300.0, edge) * (0.3 + 1.4 * wave(p / 2900.0 + own + 33.0, 9973));
  let top = min(sag, 3400.0) - crisp * (380.0 * round1 + 330.0 * round2 + 170.0 * round3) - within * (130.0 * (fine - 0.5) + 200.0 * lee * flutes);
  let beyond = max(-edge, 0.0) * 0.6;
  // What is seen of the light on its fibres and in its folds: the finer, the farther out.
  let folds = 0.36 * (fine - 0.5) * mix(0.5, 1.0, smoothstep(0.15, 0.6, q)) + 0.22 * flutes + 0.2 * (broad - 0.5) + 0.22 * round2 * smoothstep(0.9, 0.4, q);
  textureStore(anvilOut, id.xy + vec2<u32>(0u, u32(face.z) * ${HEAPS.anvil[1]}u), vec4<f32>(top + max(deep, 60.0) - beyond, top + beyond, much, clamp(0.72 + folds, 0.1, 1.0)));
}
`;

const WAY_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${EXTRA_LONG}>, };
@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var heapTex: texture_3d<f32>;
@group(0) @binding(3) var anvilTex: texture_2d<f32>;
@group(0) @binding(4) var linWrapSampler: sampler;
@group(0) @binding(5) var wayOut: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var<uniform> which: vec4<u32>;
${STORM_SOLID_WGSL}

/** r: metres of whole cloud between a place and the sun, but for the first 700 m; g: all of them. */
@compute @workgroup_size(4, 4, 4)
fn wayOfStorm(@builtin(global_invocation_id) id: vec3<u32>) {
  let s = stormOf(i32(which.x));
  let box = wayBox(s);
  let size = vec3<f32>(${WAY_BOX.join(".0, ")}.0);
  let p = mix(box.least, box.most, (vec3<f32>(id) + 0.5) / size);
  let ahead = extra.e[27].xy;
  let sun = uni.u[7].xyz;
  let way = normalize(vec3<f32>(dot(sun.xz, ahead), max(sun.y, 0.035), dot(sun.xz, vec2<f32>(-ahead.y, ahead.x))));
  let inv = 1.0 / select(way, vec3<f32>(1.0e-6), abs(way) < vec3<f32>(1.0e-6));
  let ends = max((box.least - p) * inv, (box.most - p) * inv);
  let out = min(ends.x, min(ends.y, ends.z));
  var all = 0.0;
  var far = 0.0;
  var t = 0.0;
  for (var i = 0; i < 40 && t < out; i++) {
    let step = min(110.0 + 0.09 * t, out - t);
    let at = p + way * (t + 0.5 * step);
    let c = stormSolid(s, at);
    let much = mix(c.much, 1.0, c.stem) * smoothstep(-80.0, 220.0, c.depth) * step;
    all += much;
    far += much * smoothstep(400.0, 900.0, t + 0.5 * step);
    t += step;
  }
  textureStore(wayOut, vec3<u32>(id.x, id.y, id.z + ${3 * TOWER_WAY[2]}u + which.x * ${WAY_BOX[2]}u), vec4<f32>(min(far, 60000.0), min(all, 60000.0), 0.0, 1.0));
}

/** The same for a group of towers, turned one of eight ways. */
@compute @workgroup_size(4, 4, 4)
fn wayOfTower(@builtin(global_invocation_id) id: vec3<u32>) {
  let v = which.x;
  let size = vec3<f32>(${TOWER_WAY.join(".0, ")}.0);
  let whole = vec3<f32>(128.0, ${HEAPS.size[1]}.0, 128.0);
  var p = (vec3<f32>(id) + 0.5) / size * whole;
  let sun = uni.u[7].xyz;
  let turn = turnOf(v);
  let sunny = normalize(vec3<f32>(sun.x, max(sun.y, 0.035), sun.z));
  let way = vec3<f32>(dot(sunny.xz, turn.xy), sunny.y, dot(sunny.xz, turn.zw)) / ${HEAPS.dot}.0;
  var all = 0.0;
  var far = 0.0;
  var t = 0.0;
  for (var i = 0; i < 32; i++) {
    let step = 90.0 + 0.09 * t;
    let at = p + way * (t + 0.5 * step);
    if (any(at < vec3<f32>(0.0)) || any(at > whole)) { break; }
    let much = smoothstep(-60.0, 160.0, textureSampleLevel(heapTex, linWrapSampler, (clamp(at, vec3<f32>(0.5), whole - 0.5) + vec3<f32>(f32(v >> 3u) * 128.0, 0.0, 128.0)) / vec3<f32>(${HEAPS.size.map((n) => n.toFixed(1)).join(", ")}), 0.0).r) * step;
    all += much;
    far += much * smoothstep(400.0, 900.0, t + 0.5 * step);
    t += step;
  }
  textureStore(wayOut, id + vec3<u32>((v % 3u) * ${TOWER_WAY[0]}u, ((v / 3u) % 2u) * ${TOWER_WAY[1]}u, (v / 6u) * ${TOWER_WAY[2]}u), vec4<f32>(far, all, 0.0, 1.0));
}
`;

type Job = { pipe: GPUComputePipeline; groups: GPUBindGroup[] };

/** What a sky has of all this, from the first time it needs it. */
export class Heaps {
  /** One dot each, until they are made. */
  heap: GPUTextureView; anvil: GPUTextureView; way: GPUTextureView;
  /** Whether they can be read: until then a sky has neither towers nor storms. */
  ready = false;
  private readonly device: GPUDevice;
  private readonly sampler: GPUSampler;
  private readonly textures: GPUTexture[];
  private jobs: ((enc: GPUCommandEncoder) => void)[] | null = null;
  private spent: (GPUBuffer | GPUTexture)[] = [];
  /** For how many storms there is room, the maps that hold them, and what makes those. */
  private room = 0;
  private maps: GPUTexture[] = [];
  private pipes: { anvil: GPUComputePipeline; storm: GPUComputePipeline; tower: GPUComputePipeline; which: GPUBuffer[]; faces: GPUBuffer[] } | null = null;
  private anvilOf: Job | null = null; private wayOf: Job | null = null; private towersOf: Job | null = null;
  private anvilKeys: string[] = []; private wayKeys: string[] = [];
  /** The sun the towers' ways were last made for, and how many of them have it. */
  private towersKey = ""; private towersDone = 0;
  private preparing: Promise<boolean> | null = null;
  private disposed = false;
  private needsBind = false;
  private readonly bound: { uni: GPUBuffer; extra: GPUBuffer; buffers: GPUBuffer[] };

  constructor(device: GPUDevice, sampler: GPUSampler, textures: GPUTexture[], bound: { uni: GPUBuffer; extra: GPUBuffer; buffers: GPUBuffer[] }) {
    this.device = device; this.sampler = sampler; this.textures = textures; this.bound = bound;
    const one = (label: string, dimension: "2d" | "3d") => { const t = device.createTexture({ label, size: [1, 1, 1], dimension, format: "rgba16float", usage: GPU_TEX.TEXTURE_BINDING }); textures.push(t); return t.createView(); };
    this.heap = this.way = one("clouds, no heaps yet", "3d");
    this.anvil = one("clouds, no anvil yet", "2d");
  }

  private image(label: string, size: readonly number[], dimension: "2d" | "3d", format: GPUTextureFormat, usage: number) { const t = this.device.createTexture({ label, size: [...size], dimension, format, usage: GPU_TEX.TEXTURE_BINDING | usage }); this.textures.push(t); return t; }
  private filled(label: string, data: ArrayBuffer, usage: number, keep: (GPUBuffer | GPUTexture)[]) { const b = this.device.createBuffer({ label, size: data.byteLength, usage: usage | GPU_BUF.COPY_DST }); this.device.queue.writeBuffer(b, 0, data); keep.push(b); return b; }
  private group(p: GPUComputePipeline, all: readonly (readonly [number, GPUBindingResource])[]) { return this.device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: all.map(([binding, resource]) => ({ binding, resource })) }); }

  /** The balls and the pipelines; then so many slices of the volume, each of which is one job. */
  private begin(storms: number, prebuilt?: { heaped: GPUComputePipeline; opened: GPUComputePipeline; anvil: GPUComputePipeline; storm: GPUComputePipeline; tower: GPUComputePipeline }) {
    const { device } = this, made: ((enc: GPUCommandEncoder) => void)[] = [], [X, Y, Z] = HEAPS.size, SLICE = 16;
    const heap = this.image("clouds, heaps", [X, Y, Z], "3d", "rg16float", GPU_TEX.COPY_DST);
    const pipe = (code: string, entryPoint: string) => device.createComputePipeline({ label: `clouds, ${entryPoint}`, layout: "auto", compute: { module: device.createShaderModule({ label: `clouds, ${entryPoint}`, code }), entryPoint } });
    const run = (enc: GPUCommandEncoder, p: GPUComputePipeline, g: GPUBindGroup, size: readonly [number, number, number]) => { const pass = enc.beginComputePass(); pass.setPipeline(p); pass.setBindGroup(0, g); pass.dispatchWorkgroups(...size); pass.end(); };

    const heaped = prebuilt?.heaped ?? pipe(HEAPS_WGSL, "heap"), opened = prebuilt?.opened ?? pipe(HEAPS_WGSL, "opened"), buffer = (label: string, size: number, usage: number) => { const b = device.createBuffer({ label, size, usage: GPU_BUF.STORAGE | usage }); this.spent.push(b); return b; };
    const depths = buffer("clouds, how deep in the heaps", X * Y * 128 * 4, 0), out = buffer("clouds, a slice of heaps", X * Y * SLICE * 4, GPU_BUF.COPY_SRC);
    for (const place of PLACES) {
      let balls: GPUBuffer | null = null, count = 0;
      const asks: GPUBuffer[] = [], [W, D] = place.dots, size = [W / 8, Y / 8, SLICE / 8] as const;
      for (let n = 0; n < D / SLICE; n++) made.push((enc) => {
        if (!balls) { const all = place.balls(); count = all.length; balls = this.filled("clouds, balls", new Float32Array(all.flat()).buffer, GPU_BUF.STORAGE, this.spent); }
        const ask = new ArrayBuffer(48);
        new Uint32Array(ask).set([n, W, D, 0]);
        new Float32Array(ask).set([place.from[0], 0, place.from[1], place.dot, place.bent, count, place.soft, 0], 4);
        asks.push(this.filled("clouds, which slice", ask, GPU_BUF.UNIFORM, this.spent));
        run(enc, heaped, this.group(heaped, [asks[n], balls, depths].map((b, binding) => [binding, { buffer: b }] as const)), size);
      });
      for (let n = 0; n < D / SLICE; n++) made.push((enc) => {
        run(enc, opened, this.group(opened, [[0, { buffer: asks[n] }], [2, { buffer: depths }], [3, { buffer: out }]]), [W / 4, Y / 8, SLICE / 8]);
        enc.copyBufferToTexture({ buffer: out, bytesPerRow: W * 4, rowsPerImage: Y }, { texture: heap, origin: [place.at[0], 0, place.at[1] + n * SLICE] }, [W, Y, SLICE]);
      });
    }
    made.push(() => {
      this.heap = heap.createView();
      const kept: GPUBuffer[] = [], which = Array.from({ length: 16 }, (_, i) => this.filled("clouds, which way", new Uint32Array([i, 0, 0, 0]).buffer, GPU_BUF.UNIFORM, kept)), faces = [0, 1, 2, 3].map(() => this.filled("clouds, which anvil", new ArrayBuffer(16), GPU_BUF.UNIFORM, kept));
      this.bound.buffers.push(...kept);
      this.pipes = { anvil: prebuilt?.anvil ?? pipe(ANVIL_WGSL, "anvil"), storm: prebuilt?.storm ?? pipe(WAY_WGSL, "wayOfStorm"), tower: prebuilt?.tower ?? pipe(WAY_WGSL, "wayOfTower"), which, faces };
      this.makeRoom(storms);
    });
    return made;
  }

  /** Builds all heap pipelines asynchronously and bakes slices in short submits so the page never stalls. */
  async prepare(storms = 1): Promise<boolean> {
    if (this.disposed) return false;
    if (this.ready) {
      if (Math.min(storms, 4) <= this.room) return false;
      this.makeRoom(storms);
      this.tidy();
      return true;
    }
    if (this.preparing) {
      await this.preparing;
      if (this.disposed) return false;
      if (Math.min(storms, 4) > this.room) { this.makeRoom(storms); this.tidy(); return true; }
      return false;
    }
    const run = async (): Promise<boolean> => {
      const { device } = this;
      const makePipe = async (code: string, entryPoint: string) => {
        const desc = { label: `clouds, ${entryPoint}`, layout: "auto" as const, compute: { module: device.createShaderModule({ label: `clouds, ${entryPoint}`, code }), entryPoint } };
        return device.createComputePipelineAsync ? await device.createComputePipelineAsync(desc) : device.createComputePipeline(desc);
      };
      const [heaped, opened, anvil, storm, tower] = await Promise.all([
        makePipe(HEAPS_WGSL, "heap"), makePipe(HEAPS_WGSL, "opened"), makePipe(ANVIL_WGSL, "anvil"), makePipe(WAY_WGSL, "wayOfStorm"), makePipe(WAY_WGSL, "wayOfTower"),
      ]);
      if (this.disposed) return false;
      if (!this.ready && !this.jobs) this.jobs = this.begin(storms, { heaped, opened, anvil, storm, tower });
      const BATCH = 4;
      while (this.jobs && this.jobs.length > 0) {
        if (this.disposed) return false;
        const enc = device.createCommandEncoder({ label: "clouds, heaps prepare" });
        for (let i = 0; i < BATCH && this.jobs.length > 0; i++) this.jobs.shift()!(enc);
        device.queue.submit([enc.finish()]);
        if (device.queue.onSubmittedWorkDone) await device.queue.onSubmittedWorkDone();
      }
      if (this.disposed) return false;
      this.jobs = null;
      if (Math.min(storms, 4) > this.room) this.makeRoom(storms);
      this.ready = true;
      this.needsBind = true;
      this.tidy();
      return true;
    };
    this.preparing = run();
    try { return await this.preparing; } finally { this.preparing = null; }
  }

  /** Room for so many storms: an anvil's map and a way to the sun for each. What was there before is drawn anew. */
  private makeRoom(storms: number) {
    const { anvil, storm, tower, which, faces } = this.pipes!, room = (this.room = storms > 2 ? 4 : Math.max(storms, 1));
    for (const t of this.maps) { this.spent.push(t); this.textures.splice(this.textures.indexOf(t), 1); }
    const flat = this.image("clouds, anvils", [HEAPS.anvil[0], HEAPS.anvil[1] * room], "2d", "rgba16float", GPU_TEX.STORAGE_BINDING), ways = this.image("clouds, way through a storm", waysFor(room), "3d", "rgba16float", GPU_TEX.STORAGE_BINDING);
    this.maps = [flat, ways];
    this.anvil = flat.createView(); this.way = ways.createView();
    const all = [{ buffer: this.bound.uni }, { buffer: this.bound.extra }, this.heap, this.anvil, this.sampler, this.way], through = (pipe: GPUComputePipeline, uses: readonly number[], many: number): Job => ({ pipe, groups: which.slice(0, many).map((b) => this.group(pipe, [...uses.map((i) => [i, all[i]] as const), [6, { buffer: b }]])) });
    this.anvilOf = { pipe: anvil, groups: faces.slice(0, room).map((b) => this.group(anvil, [[0, { buffer: b }], [1, this.anvil]])) };
    this.wayOf = through(storm, [0, 1, 2, 3, 4, 5], room);
    this.towersOf = through(tower, [0, 2, 4, 5], 16);
    this.anvilKeys = []; this.wayKeys = []; this.towersKey = ""; this.towersDone = 0;
  }

  /**
   * Once a frame in which there are towers or storms. The first picture of a sky waits for all of them (`now`), later ones are made a slice a frame.
   * True where they have just come to be there, or moved to where there is more room: then whatever reads them needs new groups.
   */
  make(enc: GPUCommandEncoder, now: boolean, storms: number): boolean {
    if (this.ready) {
      const grow = Math.min(storms, 4) > this.room;
      if (grow) this.makeRoom(storms);
      if (grow || this.needsBind) { this.needsBind = false; return true; }
      return false;
    }
    if (this.preparing) return false;
    if (!this.pipes && !now && typeof this.device.createComputePipelineAsync === "function") {
      void this.prepare(storms);
      return false;
    }
    this.jobs ??= this.begin(storms);
    if (now) for (const job of this.jobs.splice(0)) job(enc); else this.jobs.shift()?.(enc);
    if (this.jobs.length) return false;
    this.jobs = null;
    if (Math.min(storms, 4) > this.room) this.makeRoom(storms);
    this.needsBind = false;
    return (this.ready = true);
  }
  /** After the frame's work is handed in: what was only needed to make them. */
  tidy() { if (this.ready && this.spent.length) { for (const b of this.spent) b.destroy(); this.spent = []; } }

  /** How much cloud lies between each place of a storm, or of a group of towers, and the sun, where that is not what it was: one storm and one group a frame, but all of them at first. A storm that has just come gets its anvil too. */
  shade(enc: GPUCommandEncoder, extra: Float32Array, sun: readonly number[], towers: number, timed: (pass: string) => object | undefined) {
    if (!this.wayOf || !this.towersOf || !this.anvilOf) return;
    const at = Number(/\[(\d+)\]/.exec(STORMS)![1]) * 4 + 2, first = this.wayKeys.length === 0, light = sun.map((v) => v.toFixed(3)).join();
    let pass: GPUComputePassEncoder | null = null, one = false;
    const go = (of: Job, i: number, size: readonly number[], by: readonly number[] = [4, 4, 4]) => {
      pass ??= enc.beginComputePass(timed("way through a storm"));
      pass.setPipeline(of.pipe); pass.setBindGroup(0, of.groups[i]); pass.dispatchWorkgroups(size[0] / by[0], size[1] / by[1], size[2] / by[2]);
    };
    for (let i = 0; i < extra[at]; i++) {
      const own = extra.subarray(at + 6 + i * 4, at + 10 + i * 4), face = extra.subarray(FACES_AT + i * 4, FACES_AT + 4 + i * 4), looks = face.join();
      const anew = this.anvilKeys[i] !== looks;
      if (anew) {
        this.anvilKeys[i] = looks;
        this.device.queue.writeBuffer(this.pipes!.faces[i], 0, new Float32Array([Math.abs(face[2]), face[3], i, Math.round(Math.abs(face[0] * 700 + face[3])) % 251]));
        go(this.anvilOf, i, [...HEAPS.anvil, 1], [8, 8, 1]);
      }
      const key = [light, looks, ...[extra[at + 2], extra[at + 3], own[2], own[3]].map((v) => v.toFixed(3))].join();
      if (this.wayKeys[i] === key || (one && !first && !anew)) continue;
      this.wayKeys[i] = key;
      go(this.wayOf, i, WAY_BOX);
      one = true;
    }
    if (towers > 0) {
      const none = this.towersKey === "";
      // (A sun that goes on while they are made is met the next time round.)
      if (this.towersDone >= 16 && this.towersKey !== light) this.towersDone = 0;
      if (this.towersDone === 0) this.towersKey = light;
      for (let n = none ? 16 : 1; n > 0 && this.towersDone < 16; n--) go(this.towersOf, this.towersDone++, TOWER_WAY);
    }
    (pass as GPUComputePassEncoder | null)?.end();
  }
  dispose() { this.disposed = true; for (const b of this.spent) b.destroy(); this.spent = []; this.jobs = null; this.anvilOf = this.wayOf = this.towersOf = null; }
}
