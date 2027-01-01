// The yardstick's page: each view drawn by the sky as an app would see it, and by the slow way (reference.ts), and what is between them.
// tools/yardstick.mjs drives it. Nothing here is in the package.

import * as THREE from "three/webgpu";
import { texture, uv, vec2, vec3, vec4 } from "three/tsl";
import { CLEAR_DAY, SKY_HDR_GAIN, type VolumetricSkyFrame, createSky, createVolumetricSky, sunDirection } from "../src/index.ts";
import { getBayerOffset2x2 } from "../src/sky/march.ts";
import { SkyView } from "../src/sky/over.ts";
import { type SkyInsides, insidesOf } from "../src/sky/sky.ts";
import { createReference } from "./reference.ts";

export interface View {
  name: string; says: string; form?: "domes" | "towers";
  /** Degrees: how high the sun stands, and how far to the side of where the eye looks (0: before it, 180: behind it). */
  sun: number; side: number; pitch: number; cover: number;
  /** Metres over the sea. */
  eye?: number; time?: number; fov?: number;
  /** The land's colour, where it is not a fair day's. */
  land?: [number, number, number];
  density?: number;
}
/** Fixed: a change here makes every number written down before worthless. */
export const VIEWS: View[] = [
  { name: "side", says: "fair day, the sun to one side", sun: 45, side: 80, pitch: 16, cover: 0.42 },
  { name: "behind", says: "the sun behind you", sun: 35, side: 175, pitch: 16, cover: 0.45 },
  { name: "before", says: "the sun before you, in the picture", sun: 27, side: 8, pitch: 20, cover: 0.45 },
  { name: "noon", says: "the sun high", sun: 72, side: 60, pitch: 18, cover: 0.45 },
  { name: "low", says: "a low sun from the side", sun: 9, side: 95, pitch: 13, cover: 0.45 },
  { name: "dusk", says: "the sun just over the horizon, before you", sun: 3, side: 25, pitch: 11, cover: 0.45 },
  { name: "under", says: "looking up at the undersides", sun: 42, side: 70, pitch: 68, cover: 0.62 },
  { name: "broken", says: "half the sky covered", sun: 40, side: 60, pitch: 26, cover: 0.7 },
  { name: "horizon", says: "far clouds along the horizon", sun: 38, side: 120, pitch: 5, cover: 0.5, fov: 30 },
  { name: "towers", says: "the other form, towers", form: "towers", sun: 40, side: 60, pitch: 18, cover: 0.45 },
  { name: "among", says: "from among the clouds", sun: 35, side: 90, pitch: 0, cover: 0.55, eye: 2500 },
  { name: "above", says: "from above them", sun: 40, side: 70, pitch: -14, cover: 0.6, eye: 6000 },
];
/** More of them: other lands, a closed sky, a low sun behind. The light of the domes is fitted to all but "sand" and "far", which were kept back to try it on, and to the twelve but for "towers", "among" and "above". */
export const MORE: View[] = [
  { name: "snow", says: "undersides over snow", sun: 30, side: 100, pitch: 50, cover: 0.62, land: [0.8, 0.82, 0.86] },
  { name: "sand", says: "undersides over red sand", sun: 55, side: 40, pitch: 40, cover: 0.6, land: [0.5, 0.3, 0.16] },
  { name: "sea", says: "over a dark sea", sun: 50, side: 130, pitch: 45, cover: 0.62, land: [0.03, 0.05, 0.07] },
  { name: "closed", says: "a closed sky", sun: 45, side: 60, pitch: 35, cover: 0.85 },
  { name: "evening", says: "a low sun behind you", sun: 7, side: 170, pitch: 16, cover: 0.55 },
  { name: "closedsnow", says: "a closed sky over snow", sun: 45, side: 60, pitch: 35, cover: 0.85, land: [0.8, 0.82, 0.86] },
  { name: "thick", says: "very thick clouds under a high sun", sun: 75, side: 120, pitch: 25, cover: 0.55, density: 3 },
  { name: "far", says: "another place in the same sky", sun: 50, side: 110, pitch: 24, cover: 0.55, time: 4000 },
  { name: "lastlight", says: "many clouds, the sun almost down", sun: 5, side: 90, pitch: 12, cover: 0.62 },
];
/** For the sky for an eye anywhere alone (`--high`): from over the clouds and from inside them. None of these has been fitted to. */
export const HIGH: View[] = [
  { name: "lowabove", says: "their tops under a low sun", sun: 9, side: 80, pitch: -20, cover: 0.55, eye: 6000 },
  { name: "rows", says: "over rows of them, the sun almost down", sun: 5, side: 75, pitch: -14, cover: 0.62, eye: 5500 },
  { name: "lane", says: "between them under a low sun", sun: 8, side: 100, pitch: 2, cover: 0.6, eye: 2600 },
  { name: "flying", says: "from 11 km, as from an airliner", sun: 50, side: 120, pitch: -28, cover: 0.6, eye: 11000 },
  { name: "facing", says: "over them, towards the sun", sun: 25, side: 15, pitch: -22, cover: 0.6, eye: 5600 },
  { name: "down", says: "straight down on them", sun: 45, side: 60, pitch: -80, cover: 0.6, eye: 7000 },
  { name: "beside", says: "among them, looking up at a tower's side", sun: 40, side: 110, pitch: 14, cover: 0.6, eye: 2700, time: 900 },
  { name: "base", says: "at the clouds' own base, level, under a closed sky", sun: 45, side: 60, pitch: 6, cover: 0.8, eye: 1810 },
  { name: "climb", says: "up through the base, between clouds", sun: 45, side: 60, pitch: 4, cover: 0.55, eye: 1840 },
  { name: "inside", says: "in the middle of one", sun: 45, side: 60, pitch: 20, cover: 0.86, eye: 2300 },
];
/** The exact way has the whole sun; the sky draws with a share of it (SUN_SHARE_WGSL). */
const ALL_OF_IT = 1 / 0.54;
const ALL = [...VIEWS, ...MORE, ...HIGH];

const canvas = document.createElement("canvas"), renderer = new THREE.WebGPURenderer({ canvas, antialias: false });
await renderer.init();
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.AgXToneMapping;
const device = (renderer.backend as unknown as { device: GPUDevice }).device, faults: string[] = [];
device.addEventListener("uncapturederror", (e) => faults.push((e as GPUUncapturedErrorEvent).error.message));

/** `?anywhere`: the same views by the sky for an eye anywhere. */
const ANYWHERE = new URLSearchParams(location.search).has("anywhere");
const STEPS = 96, STEADY = 64;
function setUp(view: View, wide: number, high: number) {
  renderer.setSize(wide, high, false);
  const sky = createVolumetricSky({ form: view.form ?? "domes", steps: STEPS, anywhere: ANYWHERE }), camera = new THREE.PerspectiveCamera(view.fov ?? 58, wide / high, 0.5, 40000);
  camera.rotation.set(THREE.MathUtils.degToRad(view.pitch), 0, 0, "YXZ");
  const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - view.sun), THREE.MathUtils.degToRad(180 - view.side));
  const eye = [4000, view.eye ?? 14, -2500];
  let own: SkyView | null = null, empty: GPUTexture | null = null;
  const inside = (): SkyInsides => {
    const all = insidesOf.get(sky)!;
    return own ? { ...all, bindings: () => ({ ...all.shared!.maps, 0: { buffer: own!.buffers[0] }, 1: { buffer: own!.buffers[1] } }), picture: () => own!.picture!, fresh: () => own!.fresh! } : all;
  };
  /** Nothing stands before the clouds. */
  const look = () => {
    const { shared } = insidesOf.get(sky)!;
    if (!empty) {
      empty = device.createTexture({ size: [wide, high], format: "depth32float", usage: 0x10 | 0x4 });
      const enc = device.createCommandEncoder();
      enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: empty.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } }).end();
      device.queue.submit([enc.finish()]);
    }
    (own ??= new SkyView(shared!)).draw(camera, { texture: empty, kind: "usual" });
  };
  const frame = (more: Partial<VolumetricSkyFrame> = {}) => { draw(more); if (ANYWHERE) look(); };
  const draw = (more: Partial<VolumetricSkyFrame>) => sky.update(renderer, camera, { time: view.time ?? 60, sun: [sun.x, sun.y, sun.z], coverage: view.cover, density: view.density, cloudLight: ALL_OF_IT, air: view.land ? { ...CLEAR_DAY, groundAlbedo: view.land } : CLEAR_DAY, eye: eye as [number, number, number], ...more });
  return { sky, camera, frame, eye, inside, end: () => { sky.dispose(); empty?.destroy(); } };
}
const settled = (frame: () => void, frames = STEADY) => { for (let i = 0; i < frames; i++) frame(); return device.queue.onSubmittedWorkDone(); };

/** As a page shows it: the sky's own measure, three.js's AgX, sRGB. */
const shown = (() => {
  const mat = new THREE.MeshBasicNodeMaterial({ depthTest: false }), scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const card = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  card.frustumCulled = false;
  mat.vertexNode = vec4(uv().mul(2).sub(1), 0, 1);
  scene.add(card);
  const flat = document.createElement("canvas"), pen = flat.getContext("2d", { willReadFrequently: true })!;
  return async (picture: Float32Array, wide: number, high: number) => {
    const map = new THREE.DataTexture(picture as Float32Array<ArrayBuffer>, wide, high, THREE.RGBAFormat, THREE.FloatType);
    map.needsUpdate = true;
    mat.colorNode = vec4(texture(map, vec2(uv().x, uv().y.oneMinus())).rgb.mul(SKY_HDR_GAIN).add(vec3(0.03, 0.06, 0.12)), 1);
    mat.needsUpdate = true;
    renderer.setSize(wide, high, false);
    renderer.render(scene, camera);
    flat.width = wide; flat.height = high;
    pen.drawImage(canvas, 0, 0);
    map.dispose();
    return { png: flat.toDataURL("image/png"), webp: flat.toDataURL("image/webp", 0.88), dots: pen.getImageData(0, 0, wide, high).data };
  };
})();
function diffWebp(a: Uint8ClampedArray, b: Uint8ClampedArray, wide: number, high: number, gain = 5): string {
  const c = document.createElement("canvas"); c.width = wide; c.height = high;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(wide, high);
  for (let i = 0; i < a.length; i += 4) {
    img.data[i] = Math.min(255, Math.abs(a[i] - b[i]) * gain);
    img.data[i + 1] = Math.min(255, Math.abs(a[i + 1] - b[i + 1]) * gain);
    img.data[i + 2] = Math.min(255, Math.abs(a[i + 2] - b[i + 2]) * gain);
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL("image/webp", 0.88);
}

/** Oklab (Ottosson 2020) of an sRGB colour: a step of 0.01 or so can just be seen, side by side. */
const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
function oklab(d: ArrayLike<number>, i: number, out: Float32Array) {
  const r = linear[d[i]], g = linear[d[i + 1]], b = linear[d[i + 2]];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s; out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s; out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}
const A = new Float32Array(3), B = new Float32Array(3);
/** The mean distance of two pictures as the eye sees it, times 100. `counts`: which dots do. */
function apart(a: ArrayLike<number>, b: ArrayLike<number>, counts?: Uint8Array) {
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) { if (counts && !counts[i / 4]) continue; oklab(a, i, A); oklab(b, i, B); sum += Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); n++; }
  return (sum / Math.max(n, 1)) * 100;
}
const stillAmong = (eye: number, up: number) => { const d = 63000, high = eye + up * d + (d * d) / (2 * 6371000) - 1800; for (let s = 5000; s <= d; s += 1000) if (up < 0 && eye + up * s + (s * s) / (2 * 6371000) < 0) return false; return up < 0 ? high > 0 : high < 2700; };
/** Bare land is the scene's to draw, not the sky's: every dot counts but those where one looks down on it with next to no cloud between. */
function sky(view: View, exact: Float32Array, wide: number, high: number) {
  const counts = new Uint8Array(wide * high).fill(1), t = Math.tan(THREE.MathUtils.degToRad((view.fov ?? 58) / 2)), p = THREE.MathUtils.degToRad(view.pitch), dip = Math.sqrt((2 * (view.eye ?? 14)) / 6371000);
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    const u = (1 - (2 * (y + 0.5)) / high) * t, r = (((x + 0.5) / wide) * 2 - 1) * t * (wide / high), up = (Math.sin(p) + u * Math.cos(p)) / Math.hypot(1, u, r);
    if (up < 0.002 - dip && exact[(y * wide + x) * 4 + 3] > 0.95) counts[y * wide + x] = 0;
    // (The exact way knows of no clouds beyond 63 km: from high up a ray that is still among them there says nothing.)
    if ((view.eye ?? 0) > 1500 && stillAmong(view.eye!, up)) counts[y * wide + x] = 0;
  }
  return counts;
}
const bright = (p: Float32Array, i: number) => 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
const packed = (p: Float32Array) => { const half = new Uint16Array(p.length); for (let i = 0; i < p.length; i++) half[i] = THREE.DataUtils.toHalfFloat(p[i]); let s = ""; const b = new Uint8Array(half.buffer); for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const unpacked = (s: string) => { const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), half = new Uint16Array(b.buffer); return Float32Array.from(half, (v) => THREE.DataUtils.fromHalfFloat(v)); };

function between(quick: Float32Array, exact: Float32Array, counts: Uint8Array) {
  let light = 0, lean = 0, solid = 0, cover = 0, ours = 0, theirs = 0;
  const n = counts.reduce((sum, c) => sum + c, 0);
  for (let i = 0; i < quick.length; i += 4) {
    if (!counts[i / 4]) continue;
    cover += Math.abs(quick[i + 3] - exact[i + 3]); ours += 1 - quick[i + 3]; theirs += 1 - exact[i + 3];
    if (quick[i + 3] > 0.1 || exact[i + 3] > 0.1) continue;
    const stops = Math.log2(Math.max(bright(quick, i), 1e-3) / Math.max(bright(exact, i), 1e-3));
    light += stops * stops; lean += stops; solid++;
  }
  // (No thick cloud in both pictures: then there is nothing to say of its light.)
  const none = solid < n * 0.01;
  return { stops: none ? null : Math.sqrt(light / solid), lean: none ? null : lean / solid, solid: solid / n, cover: (cover / n) * 100, ours: ours / n, theirs: theirs / n };
}

/** Ways to go about under the clouds, up to one moment. `at`: seconds before it. */
interface Going { eye?: (at: number) => [number, number, number]; turn?: (at: number) => number; tilt?: (at: number) => number; still?: boolean }
const GOING: Record<string, Going> = {
  still: { still: true },
  wind: {},
  walk: { eye: (at) => [-2 * at, 0, 0] },
  fly: { eye: (at) => [-30 * at, 0, 60 * at] },
  turn: { turn: (at) => -40 * at },
  tilt: { tilt: (at) => -6.44 * at }, // (By a dot a frame, at 540 dots.)
};
/** The picture the gathering is after: every dot drawn by a ray of its own, `turns` times over with another start, and nothing taken from an earlier moment. */
async function truth(frame: (more?: Partial<VolumetricSkyFrame>) => void, inside: () => SkyInsides, more: Partial<VolumetricSkyFrame>, wide: number, high: number, turns = 64) {
  const sum = device.createBuffer({ size: wide * high * 16, usage: 0x80 | 0x4 }), back = device.createBuffer({ size: wide * high * 16, usage: 0x1 | 0x8 }), where = device.createBuffer({ size: 16, usage: 0x40 | 0x8 });
  const pipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: `
@group(0) @binding(0) var fresh: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> sum: array<vec4f>;
@group(0) @binding(2) var<uniform> off: vec4u;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = id.xy * 2u + off.xy;
  if (all(at < vec2u(${wide}u, ${high}u))) { sum[at.y * ${wide}u + at.x] += textureLoad(fresh, id.xy, 0); }
}` }) } });
  for (let i = 0; i < turns * 4; i++) {
    frame(more);
    device.queue.writeBuffer(where, 0, new Uint32Array([...getBayerOffset2x2(i), 0, 0]));
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: inside().fresh().createView() }, { binding: 1, resource: { buffer: sum } }, { binding: 2, resource: { buffer: where } }] }));
    pass.dispatchWorkgroups(Math.ceil(wide / 16), Math.ceil(high / 16));
    pass.end();
    device.queue.submit([enc.finish()]);
    if (i % 16 === 15) await device.queue.onSubmittedWorkDone();
  }
  if (ANYWHERE) {
    // (Rays of such a sky have the clouds alone: what stands behind is put to them as it is to the picture.)
    const map = device.createTexture({ size: [wide, high], format: "rgba32float", usage: 0x2 | 0x4 }), whole = await createReference(inside(), wide, high);
    const row = Math.ceil((wide * 16) / 256) * 256;
    if (row !== wide * 16) throw new Error("a width of 16 dots' measure, please");
    const read = device.createBuffer({ size: wide * high * 16, usage: 0x1 | 0x8 }), e2 = device.createCommandEncoder();
    e2.copyBufferToBuffer(sum, 0, read, 0, wide * high * 16);
    device.queue.submit([e2.finish()]);
    await read.mapAsync(1);
    const mean = new Float32Array(read.getMappedRange().slice(0)).map((v) => v / turns);
    device.queue.writeTexture({ texture: map }, mean, { bytesPerRow: row }, [wide, high]);
    const out = await whole.quick(map);
    whole.dispose(); map.destroy(); read.destroy(); sum.destroy(); back.destroy(); where.destroy();
    return out;
  }
  const enc = device.createCommandEncoder();
  enc.copyBufferToBuffer(sum, 0, back, 0, wide * high * 16);
  device.queue.submit([enc.finish()]);
  await back.mapAsync(1);
  const out = new Float32Array(back.getMappedRange().slice(0)).map((v) => v / turns);
  sum.destroy(); back.destroy(); where.destroy();
  return out;
}
/** Oklab's lightness of every dot. */
const lights = (d: ArrayLike<number>) => { const out = new Float32Array(d.length / 4); for (let i = 0; i < out.length; i++) { oklab(d, i * 4, A); out[i] = A[0]; } return out; };
/** What is finer than three dots: how far each dot stands out from its four neighbours. */
function fine(l: Float32Array, wide: number, high: number) {
  const out = new Float32Array(l.length);
  for (let y = 1; y < high - 1; y++) for (let x = 1; x < wide - 1; x++) { const i = y * wide + x; out[i] = l[i] - (l[i - 1] + l[i + 1] + l[i - wide] + l[i + wide]) / 4; }
  return out;
}
/** Of what is fine in the true picture, how much is in the other at the same place (grain that only looks like it adds nothing), and what stands there besides. */
function kept(drawn: Float32Array, real: Float32Array) {
  let both = 0, own = 0, rest = 0;
  for (let i = 0; i < real.length; i++) { both += drawn[i] * real[i]; own += real[i] * real[i]; }
  const share = both / own;
  for (let i = 0; i < real.length; i++) rest += (drawn[i] - share * real[i]) ** 2;
  return { sharp: share, grain: Math.sqrt(rest / own) };
}

const yard = {
  names: VIEWS.filter((v) => !ANYWHERE || v.form !== "towers").map((v) => v.name), more: MORE.map((v) => v.name), high: HIGH.map((v) => v.name), views: ALL,
  /** The error of one view. `known`: the slow picture of an earlier run, where the clouds' shape has not changed since. */
  async measure(name: string, { wide = 640, high = 360, paths = 512, seconds: long = 120, known = "" } = {}) {
    const view = ALL.find((v) => v.name === name)!, { frame, inside, end } = setUp(view, wide, high);
    await settled(frame);
    const reference = await createReference(inside(), wide, high), quick = await reference.quick();
    let exact: Float32Array, grain = 0, seconds = 0, done = 0, counts: Uint8Array;
    if (known) { exact = unpacked(known); counts = sky(view, exact, wide, high); }
    else {
      const slow = await reference.light(paths, { seconds: long });
      exact = slow.picture; seconds = slow.seconds; done = slow.paths; counts = sky(view, exact, wide, high);
      const other = exact.map((v, i) => v + slow.grain[i]);
      grain = apart((await shown(exact, wide, high)).dots, (await shown(other, wide, high)).dots, counts);
    }
    const a = await shown(quick, wide, high), b = await shown(exact, wide, high);
    const cloudy = counts.map((c, i) => (c && Math.min(quick[i * 4 + 3], exact[i * 4 + 3]) < 0.95 ? 1 : 0));
    const out = { name, error: apart(a.dots, b.dots, counts), cloudy: apart(a.dots, b.dots, cloudy), grain, seconds, paths: done, ...between(quick, exact, counts), quick: a.png, exact: b.png, quickWebp: a.webp, exactWebp: b.webp, diffWebp: diffWebp(a.dots, b.dots, wide, high, 5), ...(known ? {} : { known: packed(exact) }), faults: faults.splice(0) };
    reference.dispose(); end();
    return out;
  },
  /** What each pass takes at 1920 by 1080, in ms: the middle of many frames, by the card's own clock. */
  async pace(name: string, { wide = 1920, high = 1080, frames = 96 } = {}) {
    const { sky, frame } = setUp(ALL.find((v) => v.name === name)!, wide, high);
    if (!device.features.has("timestamp-query")) return { name, passes: null };
    await settled(frame);
    const inside = insidesOf.get(sky)!, set = device.createQuerySet({ type: "timestamp", count: 32 }), took: Record<string, number[]> = {};
    const buf = device.createBuffer({ size: 256, usage: 0x200 | 0x4 }), back = device.createBuffer({ size: 256, usage: 0x1 | 0x8 });
    let time = 60;
    for (let i = 0; i < frames; i++) {
      const passes: string[] = [];
      inside.clock = (pass) => { passes.push(pass); return { querySet: set, beginningOfPassWriteIndex: passes.length * 2 - 2, endOfPassWriteIndex: passes.length * 2 - 1 }; };
      frame({ time: (time += 1 / 60) });
      const enc = device.createCommandEncoder();
      enc.resolveQuerySet(set, 0, passes.length * 2, buf, 0);
      enc.copyBufferToBuffer(buf, 0, back, 0, 256);
      device.queue.submit([enc.finish()]);
      await back.mapAsync(1);
      const at = new BigInt64Array(back.getMappedRange().slice(0));
      back.unmap();
      // (A pass is stamped as begun while the one before it still draws: only what comes after that one's end is its own.)
      let done = at[0];
      passes.forEach((p, k) => { const from = at[k * 2] > done ? at[k * 2] : done, to = at[k * 2 + 1]; (took[p] ??= []).push(to > from ? Number(to - from) / 1e6 : 0); if (to > done) done = to; });
    }
    inside.clock = undefined;
    set.destroy(); buf.destroy(); back.destroy(); sky.dispose();
    return { name, passes: Object.fromEntries(Object.entries(took).map(([p, ms]) => [p, { ms: ms.sort((x, y) => x - y)[ms.length >> 1], times: ms.length / frames }])), faults: faults.splice(0) };
  },
  /** After a cut to a place 9 km on: how many frames it takes to come within 0.3 of the settled picture. */
  async smear(name: string, { wide = 640, high = 360 } = {}) {
    const { sky, frame, eye } = setUp(ALL.find((v) => v.name === name)!, wide, high), there = [eye[0] + 9000, eye[1], eye[2] + 5000] as [number, number, number];
    const own = setUp(ALL.find((v) => v.name === name)!, wide, high);
    await settled(() => own.frame({ eye: there }));
    const reference = await createReference(insidesOf.get(own.sky)!, wide, high), steady: Uint8ClampedArray[] = [];
    // (A settled picture still trembles a little: that much is no smear.)
    for (let i = 0; i < 6; i++) { own.frame({ eye: there }); steady.push((await shown(await reference.quick(), wide, high)).dots); }
    let calm = 0;
    for (let i = 1; i < 6; i++) calm = Math.max(calm, apart(steady[0], steady[i]));
    await settled(() => frame());
    const seen = await createReference(insidesOf.get(sky)!, wide, high), curve: number[] = [];
    let lasts = 0;
    for (let i = 0; i < 48; i++) {
      frame({ eye: there });
      const d = apart((await shown(await seen.quick(), wide, high)).dots, steady[i % 6]);
      curve.push(Number(d.toFixed(2)));
      if (d > 0.3) lasts = i + 1;
    }
    reference.dispose(); seen.dispose(); sky.dispose(); own.sky.dispose();
    return { name, frames: lasts, first: curve[0], calm, curve, faults: faults.splice(0) };
  },
  /** What is left of the true picture when one goes about under it: how far off it is, how much of what is fine in it is there, the grain beside that, and how much it trembles. */
  async going(name: string, how: string, { wide = 960, high = 540, frames = 90 } = {}) {
    const view = ALL.find((v) => v.name === name)!, go = GOING[how], end = view.time ?? 60, run = setUp(view, wide, high), eye = run.eye as [number, number, number], { x: pitch, y: yaw } = run.camera.rotation;
    const at = (before: number, camera = run.camera) => {
      const e = go.eye?.(before) ?? [0, 0, 0];
      camera.rotation.set(pitch + THREE.MathUtils.degToRad(go.tilt?.(before) ?? 0), yaw + THREE.MathUtils.degToRad(go.turn?.(before) ?? 0), 0, "YXZ");
      return { time: go.still ? end : end - before, eye: [eye[0] + e[0], eye[1] + e[1], eye[2] + e[2]] as [number, number, number] };
    };
    const tail: Float32Array[] = [];
    let seen: Awaited<ReturnType<typeof createReference>> | null = null, last: Awaited<ReturnType<typeof shown>> | null = null;
    for (let i = frames - 1; i >= 0; i--) {
      run.frame(at(i / 60));
      if (i % 16 === 0) await device.queue.onSubmittedWorkDone();
      if (i < 3) { seen ??= await createReference(run.inside(), wide, high); last = await shown(await seen.quick(), wide, high); tail.unshift(lights(last.dots)); }
    }
    // The true pictures of the last three moments. (Each under a sky of its own, or the wind would have blown through all it was asked.)
    const real: Awaited<ReturnType<typeof shown>>[] = [];
    for (let i = 0; i < 3; i++) { const own = setUp(view, wide, high); real.push(await shown(await truth(own.frame, own.inside, at(i / 60, own.camera), wide, high), wide, high)); own.sky.dispose(); }
    // (Trembling: what a dot does against the mean of the frames before and after it, less what it does in truth.)
    const true3 = real.map((r) => lights(r.dots)), leaps = (l: Float32Array[], i: number) => l[1][i] - (l[0][i] + l[2][i]) / 2;
    let shake = 0;
    for (let i = 0; i < tail[0].length; i++) shake += Math.abs(leaps(tail, i) - leaps(true3, i));
    seen!.dispose(); run.sky.dispose();
    return { name, how, off: apart(last!.dots, real[0].dots), ...kept(fine(tail[0], wide, high), fine(true3[0], wide, high)), shake: (shake / tail[0].length) * 100, picture: last!.png, real: real[0].png, faults: faults.splice(0) };
  },
  /** GPU adapter and browser metadata for published yardstick reports. */
  async meta() {
    const adapter = await navigator.gpu?.requestAdapter();
    const info = adapter?.info;
    return {
      browser: navigator.userAgent,
      adapter: info ? { vendor: info.vendor || "", architecture: info.architecture || "", device: info.device || "", description: info.description || "" } : null,
      timestamps: device.features.has("timestamp-query"),
    };
  },
  /** Sunset hero picture (1600x900 WebP) and link-preview share card (1200x630 JPEG). */
  async heroAndShare() {
    const wide = 1600, high = 900;
    renderer.setSize(wide, high, false);
    const scene = new THREE.Scene();
    const sky = createSky(renderer, { shafts: true, night: true, reflections: true, quality: "high" });
    await sky.ready;
    scene.add(sky.mesh);
    const camera = new THREE.PerspectiveCamera(54, wide / high, 0.5, 40000);
    camera.position.set(0, 14, 0);
    camera.rotation.set(THREE.MathUtils.degToRad(10), 0, 0, "YXZ");
    const sun = sunDirection(4.5, 182);
    for (let i = 0; i < 36; i++) {
      sky.update(camera, { time: 60 + i / 30, sun, coverage: 0.56, visibility: 25000 });
      await renderer.renderAsync(scene, camera);
    }
    await device.queue.onSubmittedWorkDone();
    const flat = document.createElement("canvas");
    flat.width = wide; flat.height = high;
    const pen = flat.getContext("2d")!;
    pen.drawImage(canvas, 0, 0, wide, high);
    const heroWebp = flat.toDataURL("image/webp", 0.88);
    const share = document.createElement("canvas");
    share.width = 1200; share.height = 630;
    const sp = share.getContext("2d")!;
    const srcW = Math.round(high * (1200 / 630));
    sp.drawImage(flat, Math.round((wide - srcW) / 2), 0, srcW, high, 0, 0, 1200, 630);
    const shareJpg = share.toDataURL("image/jpeg", 0.88);
    sky.dispose();
    return { heroWebp, shareJpg, faults: faults.splice(0) };
  },
  /** Measures all four quality presets (`low`, `medium`, `high`, `ultra`) at 1920x1080 on `side` and `under` (ms, error vs exact when provided). */
  async qualities(exacts: Record<string, string> = {}) {
    const levels = ["low", "medium", "high", "ultra"] as const;
    const out: Record<string, Record<string, { ms: number; error: number | null; smear: number | null }>> = {};
    const hasTs = device.features.has("timestamp-query");
    const set = hasTs ? device.createQuerySet({ type: "timestamp", count: 32 }) : null;
    const buf = hasTs ? device.createBuffer({ size: 256, usage: 0x200 | 0x4 }) : null;
    const back = hasTs ? device.createBuffer({ size: 256, usage: 0x1 | 0x8 }) : null;
    for (const q of levels) {
      out[q] = {};
      for (const name of ["side", "under"] as const) {
        const view = ALL.find((v) => v.name === name)!;
        renderer.setSize(1920, 1080, false);
        const qSky = createSky(renderer, { quality: q });
        await qSky.ready;
        const camera = new THREE.PerspectiveCamera(view.fov ?? 58, 16 / 9, 0.5, 40000);
        camera.rotation.set(THREE.MathUtils.degToRad(view.pitch), 0, 0, "YXZ");
        const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - view.sun), THREE.MathUtils.degToRad(180 - view.side));
        const eye: [number, number, number] = [4000, view.eye ?? 14, -2500];
        const draw = (t: number, e: [number, number, number] = eye) =>
          qSky.update(camera, { time: t, sun: [sun.x, sun.y, sun.z], coverage: view.cover, cloudLight: ALL_OF_IT, air: CLEAR_DAY, eye: e });
        for (let i = 0; i < 40; i++) draw(60 + i / 60);
        await device.queue.onSubmittedWorkDone();
        let ms = 0;
        if (hasTs && set && buf && back) {
          const inside = insidesOf.get(qSky)!;
          const totals: number[] = [];
          for (let i = 0; i < 32; i++) {
            const passes: string[] = [];
            inside.clock = (p) => { passes.push(p); return { querySet: set, beginningOfPassWriteIndex: passes.length * 2 - 2, endOfPassWriteIndex: passes.length * 2 - 1 }; };
            draw(61 + i / 60);
            const enc = device.createCommandEncoder();
            enc.resolveQuerySet(set, 0, passes.length * 2, buf, 0);
            enc.copyBufferToBuffer(buf, 0, back, 0, 256);
            device.queue.submit([enc.finish()]);
            await back.mapAsync(1);
            const at = new BigInt64Array(back.getMappedRange().slice(0));
            back.unmap();
            let done = at[0], sum = 0;
            passes.forEach((_p, k) => { const from = at[k * 2] > done ? at[k * 2] : done, to = at[k * 2 + 1]; if (to > from) sum += Number(to - from) / 1e6; if (to > done) done = to; });
            totals.push(sum);
          }
          inside.clock = undefined;
          ms = totals.sort((x, y) => x - y)[totals.length >> 1];
        }
        let error: number | null = null;
        if (exacts[name]) {
          const exact = unpacked(exacts[name]);
          const ew = 640, eh = 360;
          renderer.setSize(ew, eh, false);
          const s2 = createSky(renderer, { quality: q });
          await s2.ready;
          const c2 = new THREE.PerspectiveCamera(view.fov ?? 58, ew / eh, 0.5, 40000);
          c2.rotation.set(THREE.MathUtils.degToRad(view.pitch), 0, 0, "YXZ");
          for (let i = 0; i < 48; i++) s2.update(c2, { time: 60, sun: [sun.x, sun.y, sun.z], coverage: view.cover, cloudLight: ALL_OF_IT, air: CLEAR_DAY, eye });
          await device.queue.onSubmittedWorkDone();
          const ref = await createReference(insidesOf.get(s2)!, ew, eh);
          const qPic = await ref.quick();
          const a = await shown(qPic, ew, eh);
          const b = await shown(exact, ew, eh);
          error = apart(a.dots, b.dots, sky(view, exact, ew, eh));
          ref.dispose();
          s2.dispose();
        }
        out[q][name] = { ms: +ms.toFixed(3), error: error !== null ? +error.toFixed(3) : null, smear: null };
        qSky.dispose();
      }
    }
    set?.destroy(); buf?.destroy(); back?.destroy();
    return { qualities: out, faults: faults.splice(0) };
  },
  /** Whether the slow way itself is right, by things that can be known without it. */
  async prove({ wide = 256, high = 144 } = {}) {
    const mean = (p: Float32Array, k = 0) => { let s = 0; for (let i = k; i < p.length; i += 4) s += p[i]; return s / (p.length / 4); };
    const out: Record<string, unknown> = {};
    for (const name of ["side", "broken", "towers"]) {
      const { sky, frame } = setUp(ALL.find((v) => v.name === name)!, wide, high);
      await settled(frame, 8);
      const reference = await createReference(insidesOf.get(sky)!, wide, high);
      const white = await reference.light(16, { trial: 1, most: 20000 });
      let worst = 0; for (let i = 0; i < white.picture.length; i += 4) worst = Math.max(worst, Math.abs(white.picture[i] - 1));
      const flown = (await reference.light(256, { trial: 2 })).picture, added = await reference.straight();
      let off = 0; for (let i = 0; i < flown.length; i += 4) off += Math.abs(flown[i] - added[i]);
      out[name] = { white: mean(white.picture), whiteWorst: worst, straightFlown: mean(flown), straightAdded: mean(added), straightApart: off / (flown.length / 4) };
      reference.dispose(); sky.dispose();
    }
    // A slab of 300 m, the sun over it: how much light comes out below, straight down. (tools/slab.mjs works out the same with other code.)
    const { sky, frame } = setUp({ name: "slab", says: "", sun: 89, side: 0, pitch: 89, cover: 0.5, fov: 4 }, wide, high);
    await settled(() => frame({ density: 1, sun: [0, 1, 0] }), 4);
    const reference = await createReference(insidesOf.get(sky)!, wide, high), through = await reference.light(128, { trial: 3, most: 20000 });
    out.slab = { below: mean(through.picture), grain: Math.abs(mean(through.grain)) };
    reference.dispose(); sky.dispose();
    return { ...out, faults: faults.splice(0) };
  },
};
export type Yard = typeof yard;
Object.assign(globalThis, { yard, ready: true });
