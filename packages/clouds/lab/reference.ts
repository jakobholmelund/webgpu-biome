// The clouds as they would look if a graphics card had all the time in the world: light followed one path after another, from the eye
// through every droplet it meets to the sun, the sky or the land. It takes its cloud, its air and its eye from a sky that has just drawn
// a frame, so that the two pictures show the same thing and what is between them is the quick one's error.
//
// What is exact: the way of the light through the cloud, any number of times thrown about, with nothing taken away by the droplets.
// What is taken from the sky as it is: the cloud's shape at its finest, the sun's and the sky's own light, the haze before a cloud, and the
// thin cloud high up. (The sky's own light is held at 0.54 of what this sun would
// make, 0.18 by night, by the choice of src/air/luts.ts: how bright a cloud is against the blue is that choice as much as it is physics.)
// One liberty: throw by throw a droplet's narrow forward peak is drawn out, from some 3 degrees to some 9 at the fourth, when the sun is asked
// for, or single paths would be white dots. That spreads the glow of thin cloud close round the sun a little; everywhere else it is the same.

import { BASE, DEEP } from "../src/forms/kind.ts";
import { DOMES_ANYWHERE, DOMES_FORM } from "../src/forms/domes.ts";
import { TOWERS_FORM } from "../src/forms/towers.ts";
import { HAZE_WGSL } from "../src/sky/anywhere.ts";
import { rayHeadWgsl } from "../src/sky/march.ts";
import { HAZE_TAU_WGSL, NUM, SUN_WIDE } from "../src/sky/numbers.ts";
import type { SkyInsides } from "../src/sky/sky.ts";

/** A map of where there may be cloud at all: squares of 125 m, 64 km to every side of the eye. */
const GRID = 1024, CELL = 125;
/** What a droplet of 14 micrometres does with light: Jendersie and d'Eon (2023), "An Approximate Mie Scattering Function for Fog and Cloud Rendering". */
export const DROPLET = { gPeak: 0.9920, gBroad: 0.57571, alpha: 24.538, broad: 0.49128 } as const;
/** The peak as the sun's light is asked for: at the first throw, the second, the third, and from then on. */
export const PEAKS = [DROPLET.gPeak, 0.985, 0.97, 0.95] as const;
/** How many squares off a cloud is looked for. A square that has found none so far knows only that it is farther than that. */
const LOOKED = 24;

type Kind = "domes" | "towers" | "anywhere";
/** What a sky for an eye anywhere has besides: the ground's table of the sky, and the air before a cloud. */
const ANYWHERE_WGSL = /* wgsl */ `
@group(0) @binding(25) var groundViewTex: texture_2d<f32>;
struct Cut { ground: f32 };
${HAZE_WGSL.replace("HAZE", DOMES_ANYWHERE.haze)}
fn rise() { aloft = smoothstep(300.0, 1500.0, extra.e[13].w * 1800.0 / ${BASE}); }
fn openAir(w: vec3f) -> vec3f { return max(textureSampleLevel(skyViewLutTex, skyViewSampler, skyViewUV(normalize(vec3f(w.x, mix(max(w.y, 0.004), w.y, aloft), w.z))), 0.0).rgb, vec3f(0.0)); }
/** Of all the air's light that way, what comes from before a place. */
fn airBefore(w: vec3f, seen: vec3f, ground: f32) -> vec3f {
  var share = vec3f(1.0) - seen;
  if (ground < NONE && aloft > 0.0) { share = mix(share, min(vec3f(1.0), share / max(vec3f(1.0) - clear(extra.e[13].w, ground, 0.0), vec3f(1e-4))), aloft); }
  return openAir(w) * share;
}
/** What stands behind the clouds: open sky, or land of one brightness (it is not the clouds', but both pictures need the same). */
fn behind(w: vec3f) -> vec3f {
  let ground = toGround(vec3f(0.0, extra.e[13].w, 0.0), w);
  if (ground >= NONE) { return openAir(w); }
  return openAir(w) + extra.e[10].xyz * 0.9 * clear(extra.e[13].w, ground, 0.0) * aloft;
}
`;
const referenceWgsl = (kind: Kind) => {
  const base = kind === "towers" ? "CLOUD_BOT" : BASE;
  const deep = kind === "towers" ? "(CLOUD_TOP - CLOUD_BOT)" : DEEP;
  return /* wgsl */ `${rayHeadWgsl(form(kind))}
struct Ask { size: vec2u, row: u32, rows: u32, seed: u32, turn: u32, most: u32, trial: u32 };
@group(0) @binding(20) var<uniform> ask: Ask;
@group(0) @binding(21) var<storage, read_write> sums: array<vec4f>;
@group(0) @binding(22) var<storage, read_write> grid: array<vec2f>;
@group(0) @binding(23) var<storage, read_write> turned: array<vec2f>;
@group(0) @binding(24) var pictureTex: texture_2d<f32>;

const GRID: i32 = ${GRID};
const CELL: f32 = ${CELL}.0;
const EDGE: f32 = ${(GRID / 2 - 2) * CELL}.0;
const NONE: f32 = 1.0e9;
const SLAB: f32 = 300.0;

var<private> dice: u32;
fn roll() -> f32 {
  dice = dice * 747796405u + 2891336453u;
  let w = ((dice >> ((dice >> 28u) + 4u)) ^ dice) * 277803737u;
  return f32((w >> 22u) ^ w) * 2.3283064e-10;
}

/** Height over the clouds' base of a place given from the eye's foot: x, metres over the sea, z. */
${kind === "anywhere" ? ANYWHERE_WGSL : `fn over(l: vec3f) -> f32 { return l.y + dot(l.xz, l.xz) / (2.0 * R_EARTH) - ${base}; }\nfn rise() {}`}
fn solid(l: vec3f, high: f32) -> f32 {
  if (ask.trial == 3u) { return select(0.0, 1.0, high > 0.0 && high < SLAB); }
  if (high <= 0.0 || high >= ${deep}) { return 0.0; }
  return cloudExact(l${kind === "anywhere" ? "" : " + vec3f(0.0, R_EARTH, 0.0)"}, high);
}

// ------------------------------------------------------------------ where there may be cloud
@compute @workgroup_size(8, 8)
fn gridFill(@builtin(global_invocation_id) id: vec3u) {
  rise();
  var top = -1.0;
  for (var i = 0; i < 9; i++) {
    let at = (vec2f(id.xy) - f32(GRID / 2) + (vec2f(f32(i % 3), f32(i / 3)) + 0.5) / 3.0) * CELL;
    for (var h = ${deep}; h > top; h -= 75.0) {
      let high = max(h, 5.0);
      let y = high + ${base} - dot(at, at) / (2.0 * R_EARTH);
      if (cloudMaybe(vec3f(at.x, y${kind === "anywhere" ? "" : " + R_EARTH"}, at.y), high)) { top = high; break; }
    }
  }
  if (ask.trial == 3u) { top = SLAB; }
  grid[id.y * u32(GRID) + id.x] = vec2f(select(${LOOKED + 1}.0, 0.0, top > 0.0), top);
}
/** One turn: a square is one farther from cloud than its nearest neighbour, and as high as the highest beside it (the first two turns). */
@compute @workgroup_size(8, 8)
fn gridSpread(@builtin(global_invocation_id) id: vec3u) {
  let own = vec2i(id.xy);
  var best = grid[own.y * GRID + own.x];
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(own + vec2i(x, y), vec2i(0), vec2i(GRID - 1));
    let there = grid[q.y * GRID + q.x];
    best = vec2f(min(best.x, there.x + 1.0), max(best.y, select(-1.0, there.y, ask.turn < 2u)));
  } }
  turned[id.y * u32(GRID) + id.x] = best;
}

// ------------------------------------------------------------------ flying through the cloud
/** Metres to the next droplet that is hit, or NONE where the way leaves the clouds (or reaches \`far\`) first. */
fn fly(o: vec3f, w: vec3f, far: f32) -> f32 {
  let most = ${"SIGMA"} * uni.u[11].z;
  var t = 0.0;
  for (var i = 0; i < 6000; i++) {
    if (t >= far) { return NONE; }
    let l = o + w * t;
    if (abs(l.x) > EDGE || abs(l.z) > EDGE) { return NONE; }
    let high = over(l);
    let slope = w.y + dot(l.xz, w.xz) / R_EARTH;
    let bend = dot(w.xz, w.xz) / (2.0 * R_EARTH);
    if (high < 0.0) {
      // Up to the base: the way there bends a little, for the earth does.
      if (slope <= 0.0 && bend * 1.0e5 + slope <= 0.0) { return NONE; }
      let root = sqrt(max(slope * slope - 4.0 * bend * high, 0.0));
      t += max(2.0 * -high / max(slope + root, 1.0e-6), 0.5);
      continue;
    }
    if (high > ${deep}) {
      let disc = slope * slope - 4.0 * bend * (high - ${deep});
      if (slope >= 0.0 || disc < 0.0) { return NONE; }
      t += max(2.0 * (high - ${deep}) / (-slope + sqrt(disc)), 0.5);
      continue;
    }
    let cell = vec2i(floor(l.xz / CELL)) + GRID / 2;
    let g = grid[cell.y * GRID + cell.x];
    // (Squares counted from one that has cloud; the nearest two are walked, for the map was made of samples.)
    if (g.x > 2.5) { t += (g.x - 2.0) * CELL; continue; }
    if (high > g.y + 160.0) { t += min(high - g.y - 150.0, CELL); continue; }
    t += -log(1.0 - roll() * 0.99999994) / most;
    if (t >= far) { return NONE; }
    let q = o + w * t;
    if (roll() * uni.u[11].z < solid(q, over(q))) { return t; }
  }
  return NONE;
}

// ------------------------------------------------------------------ what a droplet does with light
fn henyey(c: f32, g: f32) -> f32 { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * c, 1.0e-9), 1.5)); }
const G_BROAD: f32 = ${DROPLET.gBroad};
const ALPHA: f32 = ${DROPLET.alpha.toFixed(4)};
const BROAD: f32 = ${DROPLET.broad};
fn droplet(c: f32, peak: f32) -> f32 {
  let broad = henyey(c, G_BROAD) * (1.0 + ALPHA * c * c) / (1.0 + ALPHA * (1.0 + 2.0 * G_BROAD * G_BROAD) / 3.0);
  return mix(henyey(c, peak), broad, BROAD);
}
fn henyeyRoll(g: f32) -> f32 {
  let s = (1.0 - g * g) / (1.0 - g + 2.0 * g * roll());
  return clamp((1.0 + g * g - s * s) / (2.0 * g), -1.0, 1.0);
}
fn thrown(w: vec3f) -> vec3f {
  var c = 0.0;
  if (roll() < BROAD) {
    for (var i = 0; i < 64; i++) { c = henyeyRoll(G_BROAD); if (roll() * (1.0 + ALPHA) < 1.0 + ALPHA * c * c) { break; } }
  } else { c = henyeyRoll(${DROPLET.gPeak}); }
  return turnedBy(w, c);
}
fn turnedBy(w: vec3f, c: f32) -> vec3f {
  let s = sqrt(max(1.0 - c * c, 0.0));
  let round = roll() * 2.0 * PI;
  let a = normalize(cross(w, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(w.y) < 0.9)));
  return normalize(w * c + (a * cos(round) + cross(w, a) * sin(round)) * s);
}

// ------------------------------------------------------------------ the light that comes in
${kind === "towers" ? HAZE_TAU_WGSL : ""}
struct RefMedium { scatR: vec3f, scatM: vec3f, ext: vec3f };
fn refSampleMedium(altKm: f32) -> RefMedium {
  let h = max(0.0, altKm);
  let dR = exp(-h / 8.0) * extra.e[7].x;
  let dM = exp(-h / 1.2) * extra.e[7].y;
  let dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * extra.e[6].w;
  var m: RefMedium;
  m.scatR = vec3f(5.802e-3, 13.558e-3, 33.1e-3) * dR;
  m.scatM = vec3f(3.996e-3 * dM);
  let absM = vec3f(4.40e-3 * dM);
  let absO = vec3f(0.650e-3, 1.881e-3, 0.085e-3) * dO;
  let hz = ${NUM.haze};
  if (hz > 0.0) {
    let thick = hz * exp(-h / 1.2);
    m.scatM += vec3f(thick * 0.9);
    m.ext = m.scatR + m.scatM + absM + absO + vec3f(thick * 0.1);
  } else {
    m.ext = m.scatR + m.scatM + absM + absO;
  }
  return m;
}
fn refRayleighPhase(cosTheta: f32) -> f32 { return (3.0 / (16.0 * PI)) * (1.0 + cosTheta * cosTheta); }
fn refMiePhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let num = (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  let denom = max(1e-5, (2.0 + g2) * pow(max(1e-5, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
  return (3.0 / (8.0 * PI)) * (num / denom);
}
fn outOfAir(o: vec3f, w: vec3f) -> f32 {
  let ro = vec3f(o.x, R_EARTH + o.y, o.z) * 0.001;
  let b = dot(ro, w);
  let c = dot(ro, ro) - RT_KM * RT_KM;
  let disc = b * b - c;
  if (disc < 0.0) { return NONE; }
  return max(-b + sqrt(max(disc, 0.0)), 0.0) * 1000.0;
}
fn throughAir(o0: vec3f, p: vec3f) -> vec3f {
  let seg = p - o0;
  let distKm = length(seg) * 0.001;
  if (distKm <= 1e-5) { return vec3f(1.0); }
  let dt = distKm / 16.0;
  var tau = vec3f(0.0);
  for (var i = 0; i < 16; i++) {
    let q = o0 + seg * ((f32(i) + 0.5) / 16.0);
    let altKm = max(q.y + dot(q.xz, q.xz) / (2.0 * R_EARTH), 0.0) * 0.001;
    tau += refSampleMedium(altKm).ext * dt;
  }
  return exp(-tau);
}
fn thrownIso() -> vec3f {
  let z = 1.0 - 2.0 * roll();
  let r = sqrt(max(1.0 - z * z, 0.0));
  let phi = roll() * 2.0 * PI;
  return vec3f(r * cos(phi), z, r * sin(phi));
}
fn sunColour() -> vec3f { return sunSpectrum(vec3f(0.68, 0.82, 1.0)); }
fn sunAt(l: vec3f) -> vec3f {
  if (ask.trial == 3u) { return vec3f(1.0); }
  let up = normalize(vec3f(l.x, R_EARTH + l.y, l.z));
  let km = RG_KM + max(l.y + dot(l.xz, l.xz) / (2.0 * R_EARTH), 0.0) * 0.001;
  let mu = dot(up, uni.u[7].xyz);
  let s = RG_KM / max(km, RG_KM);
  let edge = -sqrt(max(1.0 - s * s, 0.0));
  let seen = smoothstep(-s * ${SUN_WIDE}, s * ${SUN_WIDE}, mu - edge);
  let eyeGain = select(1.0, ${NUM.eye}, ${NUM.eye} > 0.0);
  let keyMult = ${kind === "towers" ? "vec3f(1.0)" : `select(vec3f(1.0), ${NUM.keyOver}, ${NUM.duskW} > 0.0 || ${NUM.moonShare} > 0.0)`};
  return textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(km, max(mu, edge)), 0.0).rgb * seen * sunColour() * extra.e[7].z * (1.0 - uni.u[15].z) * keyMult * eyeGain;
}
fn skyAt(w: vec3f) -> vec3f {
  if (ask.trial == 1u) { return vec3f(1.0); }
  if (ask.trial == 3u) { return vec3f(0.0); }
  return max(textureSampleLevel(${kind === "anywhere" ? "groundViewTex" : "skyViewLutTex"}, skyViewSampler, skyViewUV(normalize(vec3f(w.x, max(w.y, 0.004), w.z))), 0.0).rgb, vec3f(0.0));
}
fn toGround(o: vec3f, w: vec3f) -> f32 {
  let a = dot(w.xz, w.xz) / (2.0 * R_EARTH);
  let b = w.y + dot(o.xz, w.xz) / R_EARTH;
  let c = o.y + dot(o.xz, o.xz) / (2.0 * R_EARTH);
  let disc = b * b - 4.0 * a * c;
  if (b >= 0.0 || disc < 0.0) { return NONE; }
  return 2.0 * max(c, 0.0) / (-b + sqrt(disc));
}

/** Light along one way from the eye. w: 1 where the way met no droplet at first. */
fn follow(o0: vec3f, w0: vec3f) -> vec4f {
  var o = o0;
  var w = w0;
  var keeps = vec3f(1.0);
  var light = vec3f(0.0);
  var first = -1.0;
  var throws = 0u;
  let sun = uni.u[7].xyz;
  let sunOn = select(1.0, 0.0, ask.trial == 1u);
  for (var i = 0u; i < ask.most; i++) {
    let ground = toGround(o, w);
    let t = fly(o, w, ground);
    if (t < NONE) {
      if (first < 0.0 && i == 0u) { first = t; if (ask.trial == 2u) { return vec4f(0.0); } }
      o += w * t;
      throws++;
      if (sunOn > 0.0) {
        let sunGround = toGround(o, sun);
        if (sunGround >= NONE && fly(o, sun, NONE) >= NONE) { light += keeps * sunAt(o) * droplet(dot(w, sun), array<f32, 4>(${PEAKS.join(", ")})[min(throws, 4u) - 1u]); }
      }
      w = thrown(w);
      continue;
    }
    if (ask.trial == 2u) { return vec4f(1.0); }
${kind === "anywhere" ? "    if (i == 0u && ask.trial == 0u) { return vec4f(behind(w0), 1.0); }\n" : ""}    if (ground < NONE) {
      o += w * ground;
      o.y += 0.5;
      if (ask.trial == 3u) { break; }
      keeps *= select(extra.e[10].xyz, vec3f(1.0), ask.trial == 1u);
      let up = normalize(vec3f(o.x, R_EARTH, o.z));
      if (sunOn > 0.0 && dot(up, sun) > 0.0 && fly(o, sun, NONE) >= NONE) { light += keeps * sunAt(o) * dot(up, sun) / PI; }
      w = turnedBy(up, sqrt(roll()));
      continue;
    }
    light += keeps * skyAt(w);
    break;
  }
  if (first < 0.0) { return vec4f(light, 1.0); }
  if (ask.trial != 0u) { return vec4f(light, 0.0); }
${kind === "anywhere" ? `  let there = o0 + w0 * first;
  let thereHigh = over(there) + ${BASE};
  let seen = clear(o0.y, first, thereHigh) * exp(-hazeTau(o0.y * 0.001, thereHigh * 0.001, first * 0.001));
  return vec4f(light * seen + airBefore(w0, seen, toGround(o0, w0)), 0.0);` : `  let there = o0 + w0 * first;
  let hTau = hazeTau(o0.y * 0.001, (over(there) + ${base}) * 0.001, first * 0.001);
  return vec4f(mix(skyAt(w0), light, exp(-first * ${form(kind).haze} - hTau)), 0.0);`}
}

fn wayOf(uv: vec2f) -> vec3f {
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return normalize(uni.u[1].xyz + uni.u[2].xyz * (ndc.x * uni.u[2].w * uni.u[1].w) + uni.u[3].xyz * (ndc.y * uni.u[1].w));
}

@compute @workgroup_size(8, 4)
fn paths(@builtin(global_invocation_id) id: vec3u) {
  let px = vec2u(id.x, id.y + ask.row);
  if (px.x >= ask.size.x || px.y >= ask.size.y || id.y >= ask.rows) { return; }
  rise();
  dice = (px.y * ask.size.x + px.x) * 1664525u + ask.turn * 22695477u + ask.seed * 1103515245u + 12345u;
  for (var i = 0; i < 3; i++) { _ = roll(); }
  let rd = wayOf((vec2f(px) + vec2f(roll(), roll())) / vec2f(ask.size));
  let o0 = vec3f(0.0, extra.e[13].w, 0.0);
  var out = vec4f(0.0);
  if (ask.trial >= 4u) {
    let sun = uni.u[7].xyz;
    let far = min(toGround(o0, rd), outOfAir(o0, rd));
    let u = roll();
    let t = far * u * u;
    let per = 2.0 * sqrt(t * far) * 0.001;
    let p = o0 + rd * t;
    let altKm = max(p.y + dot(p.xz, p.xz) / (2.0 * R_EARTH), 0.0) * 0.001;
    let med = refSampleMedium(altKm);
    let cosT = dot(rd, sun);
    let scatPhased = med.scatR * refRayleighPhase(cosT) + med.scatM * min(refMiePhase(cosT, 0.78), 3.4);
    let sunGround = toGround(p, sun);
    let lit = select(0.0, 1.0, ask.trial == 5u || (sunGround >= NONE && fly(p, sun, NONE) >= NONE));
    let tr = throughAir(o0, p);
    let share = select(0.54, 0.18, uni.u[15].x > 0.5);
    var got = tr * per * scatPhased * sunAt(p) * share * lit;
    if (ask.trial == 6u) {
      let thatWay = thrownIso();
      got += tr * per * (med.scatR + med.scatM) * (follow(p, thatWay).rgb - skyAt(thatWay)) / (4.0 * PI);
    }
    out = vec4f(max(got, vec3f(0.0)), 1.0);
  } else {
  let got = follow(o0, rd);
  out = got;
  if (ask.trial == 0u) {
    let ro = vec3f(0.0, R_EARTH + extra.e[13].w, 0.0);
    var effTrans = got.a;
    var cloudLit = got.rgb;
    let solarSpectrum = sunColour();
    let sunDir = uni.u[7].xyz;
    let cosTheta = dot(rd, sunDir);
    let tSunGround = textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(RG_KM + 0.05, max(sunDir.y, 0.01)), 0.0).rgb;
    let p0 = min(hgDrainePhase(cosTheta, 1.0) * (4.0 * PI), 9.0) + 0.24 * min(hgPhaseNorm(cosTheta, 0.88), 16.0);
    let p1 = min(hgDrainePhase(cosTheta, 0.5) * (4.0 * PI), 9.0);
    let sunIllum = extra.e[7].z;
    let isNight = uni.u[15].x;
    let eyeHigh = extra.e[13].w;
    let obsAltM = eyeHigh;
    let lim = NONE;
    let jitter = roll();
    let avgDist = 1.0e9;
    let skyCol = skyAt(rd);
    let zenithSkyCol = skyAt(vec3f(0.0, 1.0, 0.0));
    let horizSkyCol = textureSampleLevel(${kind === "anywhere" ? "groundViewTex" : "skyViewLutTex"}, skyViewSampler, skyViewUV(normalize(vec3<f32>(uni.u[7].x * 0.35, 0.055, uni.u[7].z * 0.35))), 0.0).rgb;
    let sunDisc = (sunFace(rd, 0.0) + sunGlow(rd)) * select(0.0, 1.0, toGround(vec3f(0.0, extra.e[13].w, 0.0), rd) >= NONE && ${NUM.moonShare} < 0.5);
${kind === "anywhere" ? "    let cut = Cut(toGround(vec3f(0.0, eyeHigh, 0.0), rd));\n" : ""}${form(kind).veil}
    out = vec4f((cloudLit + sunDisc * effTrans) * cirrusTrans + cirrusHdr, effTrans * cirrusTrans);
  }
  }
  // Two halves, so that the picture's own grain can be told.
  sums[(px.y * ask.size.x + px.x) * 2u + (ask.turn & 1u)] += out;
}

/** The share of light that comes straight through, worked out by adding up the cloud every 4 m: what \`fly\` is held against. */
@compute @workgroup_size(8, 4)
fn straight(@builtin(global_invocation_id) id: vec3u) {
  let px = vec2u(id.x, id.y + ask.row);
  if (px.x >= ask.size.x || px.y >= ask.size.y || id.y >= ask.rows) { return; }
  rise();
  let w = wayOf((vec2f(px) + 0.5) / vec2f(ask.size));
  let o = vec3f(0.0, extra.e[13].w, 0.0);
  var tau = 0.0;
  if (w.y > 0.02 || (o.y > ${base} + ${deep} && w.y < -0.1)) {
    var t = select(max(${base} - o.y, 0.0) / (w.y + 0.02), (${base} + ${deep} - o.y) / w.y, w.y < 0.0);
    for (var i = 0; i < 40000; i++) {
      let l = o + w * t;
      let high = over(l);
      if ((high > ${deep} && w.y > 0.0) || (high < 0.0 && w.y < 0.0) || max(abs(l.x), abs(l.z)) > EDGE || tau > 12.0) { break; }
      tau += solid(l, high) * ${"SIGMA"} * 4.0;
      t += 4.0;
    }
  }
  sums[(px.y * ask.size.x + px.x) * 2u] = vec4f(exp(-tau));
}

/** The quick picture, as numbers. */
@compute @workgroup_size(8, 4)
fn take(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ask.size.x || id.y >= ask.size.y) { return; }
  var out = textureLoad(pictureTex, vec2i(id.xy), 0);
${kind === "anywhere" ? `  // (Of such a sky the picture has the clouds alone.)
  rise();
  let w = wayOf((vec2f(id.xy) + 0.5) / vec2f(ask.size));
  let sun = (sunFace(w, 0.0) + sunGlow(w)) * select(0.0, 1.0, toGround(vec3f(0.0, extra.e[13].w, 0.0), w) >= NONE && ${NUM.moonShare} < 0.5);
  out = vec4f(out.rgb + (behind(w) + sun) * out.a, out.a);` : ""}
  sums[(id.y * ask.size.x + id.x) * 2u] = out;
}
`;
};
const form = (kind: Kind) => ({ domes: DOMES_FORM, towers: TOWERS_FORM, anywhere: DOMES_ANYWHERE })[kind];

export interface Reference {
  /** Light, and how much of the sky is seen: four numbers a dot, row by row from the top. */
  picture: Float32Array;
  /** The picture's own grain: half the difference of its two halves. */
  grain: Float32Array;
  paths: number;
  seconds: number;
}
/** 1: a white sky and white land, where every dot must be 1. 2: how much comes straight through. 3: a plain slab of cloud 300 m thick under a sun of 1. 4: air with clouds shading the sun. 5: air without clouds. 6: air with clouds shading and throwing light. */
export type Trial = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Follows light through the clouds of a sky that has just drawn a frame of `width` by `height`. */
export async function createReference(inside: SkyInsides, width: number, height: number) {
  const { device } = inside, module = device.createShaderModule({ code: referenceWgsl(inside.shared ? "anywhere" : inside.domes ? "domes" : "towers") });
  const faults = (await module.getCompilationInfo()).messages.filter((m) => m.type === "error");
  if (faults.length) throw new Error(faults.slice(0, 4).map((m) => `${m.lineNum}: ${m.message}`).join("\n"));
  const made: { destroy(): void }[] = [], buffer = (size: number, usage: number) => { const b = device.createBuffer({ size, usage }); made.push(b); return b; };
  const STORAGE = 0x80, COPY_SRC = 0x4, COPY_DST = 0x8, UNIFORM = 0x40, MAP_READ = 0x1, bytes = width * height * 32;
  const sums = buffer(bytes, STORAGE | COPY_SRC | COPY_DST), grids = [0, 1].map(() => buffer(GRID * GRID * 8, STORAGE)), ask = buffer(32, UNIFORM | COPY_DST), back = buffer(bytes, MAP_READ | COPY_DST);
  const pipes = new Map<string, GPUComputePipeline>();
  const pipe = async (entryPoint: string) => { if (!pipes.has(entryPoint)) pipes.set(entryPoint, await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } })); return pipes.get(entryPoint)!; };
  /** What each step asks for: with `layout: "auto"` a group may hold nothing else. */
  const wants: Record<string, number[]> = inside.domes
    ? { gridFill: [0, 1, 5, 9, 15, 16, 20, 22], gridSpread: [20, 22, 23], paths: [0, 1, 2, 3, 5, 6, 7, 9, 10, 11, 15, 16, 17, 20, 21, 22], straight: [0, 1, 2, 3, 5, 9, 15, 16, 20, 21], take: [20, 21, 24] }
    : { gridFill: [0, 1, 5, 9, 20, 22], gridSpread: [20, 22, 23], paths: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 20, 21, 22], straight: [0, 1, 2, 3, 4, 5, 9, 20, 21], take: [20, 21, 24] };
  if (inside.shared) { wants.paths.push(25); wants.take = [0, 1, 6, 7, 10, 11, 20, 21, 24]; }
  const run = async (step: string, numbers: { row?: number; rows?: number; seed?: number; turn?: number; most?: number; trial?: Trial; picture?: GPUTexture }, groups: [number, number], from = 0) => {
    const p = await pipe(step), all: Record<number, GPUBindingResource> = {
      ...inside.bindings(), 20: { buffer: ask }, 21: { buffer: sums }, 22: { buffer: grids[from] }, 23: { buffer: grids[1 - from] }, 24: (numbers.picture ?? inside.picture()).createView(),
    };
    if (inside.shared) all[25] = inside.shared.maps[13];
    device.queue.writeBuffer(ask, 0, new Uint32Array([width, height, numbers.row ?? 0, numbers.rows ?? height, numbers.seed ?? 1, numbers.turn ?? 0, numbers.most ?? 1, numbers.trial ?? 0]));
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(p);
    pass.setBindGroup(0, device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: wants[step].map((binding) => ({ binding, resource: all[binding] })) }));
    pass.dispatchWorkgroups(...groups);
    pass.end();
    device.queue.submit([enc.finish()]);
  };
  const read = async () => {
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(sums, 0, back, 0, bytes);
    device.queue.submit([enc.finish()]);
    await back.mapAsync(1);
    const out = new Float32Array(back.getMappedRange().slice(0));
    back.unmap();
    return out;
  };
  const empty = () => { const enc = device.createCommandEncoder(); enc.clearBuffer(sums); device.queue.submit([enc.finish()]); };
  const wide = Math.ceil(width / 8);

  return {
    /** So many paths for every dot (fewer where `seconds` are over), handed to the card in strips of some 25 ms, so that the machine stays free for others. */
    async light(asked: number, { trial = 0 as Trial, most = 3000, seed = 1, seconds = 120 } = {}): Promise<Reference> {
      const t0 = performance.now();
      empty();
      await run("gridFill", { trial }, [GRID / 8, GRID / 8]);
      for (let turn = 0; turn < LOOKED; turn++) await run("gridSpread", { turn }, [GRID / 8, GRID / 8], turn % 2);
      let rows = 8, paths = 0;
      for (; paths < asked && (paths % 2 || paths < 8 || performance.now() - t0 < seconds * 1000); paths++) for (let row = 0; row < height; ) {
        const t = performance.now(), now = Math.min(rows, height - row);
        await run("paths", { row, rows: now, turn: paths, most, trial, seed }, [wide, Math.ceil(now / 4)]);
        await device.queue.onSubmittedWorkDone();
        row += now;
        const took = performance.now() - t;
        rows = Math.min(height, Math.max(4, Math.round((rows * Math.min(2, Math.max(0.5, 25 / took))) / 4) * 4));
      }
      const both = await read(), picture = new Float32Array(width * height * 4), grain = new Float32Array(width * height * 4), half = paths / 2;
      for (let i = 0; i < width * height; i++) for (let k = 0; k < 4; k++) {
        const a = both[i * 8 + k] / half, b = both[i * 8 + 4 + k] / half;
        picture[i * 4 + k] = (a + b) / 2;
        grain[i * 4 + k] = (a - b) / 2;
      }
      return { picture, grain, paths, seconds: (performance.now() - t0) / 1000 };
    },
    async straight(trial: Trial = 0): Promise<Float32Array> {
      empty();
      for (let row = 0; row < height; row += 20) { await run("straight", { row, rows: 20, trial }, [wide, 5]); await device.queue.onSubmittedWorkDone(); }
      return (await read()).filter((_, i) => i % 8 < 4);
    },
    /** `picture`: another than the one last drawn. */
    async quick(picture?: GPUTexture): Promise<Float32Array> {
      empty();
      await run("take", { picture }, [wide, Math.ceil(height / 4)]);
      return (await read()).filter((_, i) => i % 8 < 4);
    },
    dispose() { for (const m of made) m.destroy(); },
  };
}
