// The clouds' shadow on the land and on all that stands on it.
//
// The map lies level among the clouds and goes with them. So the wind and the sun only move where it is read: its dots stand still on the
// clouds, and what is drawn from them does not crawl. It has two parts: dots of 16 m for 4 km round the eye, of 96 m for 24 km. A sixteenth of
// both is made every frame, all of it from the clouds as they were at the first; then it goes over into the last one, over sixteen more.

import * as THREE from "three/webgpu";
import { abs, float, max, mix, renderGroup, smoothstep, texture, uniform } from "three/tsl";
import { DOMES_FINE_WGSL } from "../forms/domes.ts";
import { BASE, DEEP, EXTRA_LONG, ICE } from "../forms/kind.ts";
import { CLOUD_LIGHT_WGSL } from "../forms/form.ts";
import { GPU_BUF, GPU_TEX } from "../gpu.ts";
import { clampRange } from "../num.ts";

type Vec3 = THREE.Node<"vec3">;
type Num = THREE.Node<"float">;

const DOTS = 512, NEAR_M = 16, FAR_M = 96, TURNS = 16;
/** The height it lies at: little is as far off from it as the clouds' tops, which are where the sun moves it most. */
const PLANE_M = 2400;
/** A sun lower than this throws the shadow as if it stood there (6.6 degrees): else it would come from beyond the map. */
const LOWEST = 0.115;

const ASK_WGSL = /* wgsl */ `
/**
 * middle: the map's middle, from the eye of its first frame, as the air was then. slope: metres to the side for each metre up, to the sun. gone:
 * how far the middle has gone since the last map. cell: the middle's dot, of the far part and of the near. up: the sun's height. row: the first
 * to make. first: there is no last map.
 */
struct Ask { middle: vec2<f32>, slope: vec2<f32>, gone: vec2<f32>, cell: vec4<i32>, up: f32, row: u32, first: u32, };
const DOTS: i32 = ${DOTS};
/** A dot keeps its place on the clouds while the middle goes on: which one it is, counted from the middle. */
fn fromMiddle(id: vec2<i32>, cell: vec2<i32>) -> vec2<f32> { return vec2<f32>((id - cell + DOTS + DOTS / 2) % DOTS - DOTS / 2) + 0.5; }
`;

export const LAND_SHADE_WGSL = /* wgsl */ `
struct Uniforms { u: array<vec4<f32>, 16>, };
struct ExtraUniforms { e: array<vec4<f32>, ${EXTRA_LONG}>, };
@group(0) @binding(0) var<uniform> uni: Uniforms;
@group(0) @binding(1) var<uniform> extra: ExtraUniforms;
@group(0) @binding(2) var shapeTex: texture_3d<f32>;
@group(0) @binding(3) var detailTex: texture_3d<f32>;
@group(0) @binding(4) var weatherTex: texture_2d<f32>;
@group(0) @binding(5) var linWrapSampler: sampler;
@group(0) @binding(6) var<uniform> ask: Ask;
@group(0) @binding(7) var made: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var heapTex: texture_3d<f32>;
@group(0) @binding(9) var stormWayTex: texture_3d<f32>;
@group(0) @binding(10) var anvilTex: texture_2d<f32>;
${ASK_WGSL}
const R_EARTH: f32 = 6371000.0;
${CLOUD_LIGHT_WGSL}
${DOMES_FINE_WGSL}

/** How much of the sun comes through to a place of the map. dot: how wide its dots are. */
fn throughTo(at: vec2<f32>, wide: f32, dice: f32) -> f32 {
  let near = wide < 50.0;
  // (Under a low sun a step up is a long one to the side.)
  let slice = min(${DEEP} / select(24.0, 36.0, near), max(ask.up * 190.0, 30.0));
  let rim = max(SOFT_RIM * select(1.0, 0.4, near), wide * 1.5);
  var way = 0.0;
  // From the base up: it is the thickest and the flattest, and what it stops need not be followed farther.
  var high = slice * dice;
  for (var i = 0; i < 90; i++) {
    if (high >= ${DEEP} || way > 300.0) { break; }
    let bend = dot(at, at) / (2.0 * R_EARTH);
    let xz = at + ask.slope * (high + ${BASE} - bend - ${PLANE_M}.0);
    let body = lowOf(airAt(xz), xz, high);
    let air = body.air;
    let depth = body.depth;
    let open = -depth - 0.68 * domeLumps(air) - 0.8 * domeBulges(air);
    if (open > 0.0) { high += max(slice, open * ask.up * 0.8); continue; }
    let place = noisePlace(vec3<f32>(xz.x, high + ${BASE} + R_EARTH, xz.y), high);
    var c = domeAt(place, high, air, depth);
    if (near) { c = domeFine(c, place, high, air, depth, 15000.0); }
    c.skin += max(rim - SOFT_RIM, 0.0) * 0.5;
    way += domeMuch(c, high, air, depth, rim) * body.much * uni.u[11].z * slice / ask.up;
    high += slice;
  }
  // (Droplets throw most of what they take on nearly the same way, and it is sun as before: only the rest of it is lost to the land.)
  let foot = at + ask.slope * (${BASE} - ${PLANE_M}.0);
  way += stormWay(foot, -800.0, normalize(vec3<f32>(ask.slope.x, 1.0, ask.slope.y))).y * uni.u[11].z;
  return exp(-way * SIGMA * SHADE * 0.6) * ${ICE}.w;
}

@compute @workgroup_size(8, 8, 1)
fn make(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = vec2<i32>(id.xy + vec2<u32>(0u, ask.row));
  // (Of every four dots each begins its steps at another height, always the same one: else their ends would be drawn on the land as lines.
  // What that leaves of a pattern goes in show(), which takes such four together.)
  let dice = (f32((own.x & 1) * 2 + ((own.x ^ own.y) & 1)) + 0.5) / 4.0;
  textureStore(made, own, vec4<f32>(
    throughTo(ask.middle + fromMiddle(own, ask.cell.zw) * ${NEAR_M}.0, ${NEAR_M}.0, dice),
    throughTo(ask.middle + fromMiddle(own, ask.cell.xy) * ${FAR_M}.0, ${FAR_M}.0, dice), 0.0, 1.0));
}
`;

/** The sun is no point: its shadows are soft, the more so the lower it stands. Then the map takes the last one's place. */
export const LAND_SHADE_SHOW_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> ask: Ask;
@group(0) @binding(1) var made: texture_2d<f32>;
@group(0) @binding(2) var before: texture_2d<f32>;
@group(0) @binding(3) var now: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var shown: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var linWrapSampler: sampler;
${ASK_WGSL}
@compute @workgroup_size(8, 8, 1)
fn show(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = vec2<i32>(id.xy);
  let long = max(length(ask.slope), 0.001);
  let heading = ask.slope / long;
  // (Whole dots along the shadow, and each time the corner between four of them, four times round: that wipes out what make() does in fours.)
  let along = heading * min(1.0 / ask.up, 4.0);
  var soft = vec2<f32>(0.0);
  for (var i = -1; i <= 1; i++) {
    for (var j = 0; j < 4; j++) {
      let at = vec2<f32>(own) + vec2<f32>(f32(j & 1), f32(j >> 1));
      let part = vec2<f32>(textureSampleLevel(made, linWrapSampler, (at + round(along * f32(i))) / f32(DOTS), 0.0).r, textureSampleLevel(made, linWrapSampler, (at + round(along * f32(i) * 0.35)) / f32(DOTS), 0.0).g);
      soft += part * f32(2 - abs(i)) / 16.0;
    }
  }
  // What the last map did not reach begins as it is now.
  let half = f32(DOTS) * 0.5 - 1.0;
  let far = fromMiddle(own, ask.cell.xy) + ask.gone / ${FAR_M}.0;
  let near = fromMiddle(own, ask.cell.zw) + ask.gone / ${NEAR_M}.0;
  let had = textureLoad(before, own, 0).rg;
  let last = select(vec2<f32>(select(soft.x, had.x, max(abs(near.x), abs(near.y)) < half), select(soft.y, had.y, max(abs(far.x), abs(far.y)) < half)), soft, ask.first == 1u);
  // (Kept is what the clouds take, not what they leave: a map that nobody has written is all noughts, and that has to be full sun.)
  textureStore(now, own, vec4<f32>(soft, 0.0, 1.0));
  textureStore(shown, own, 1.0 - vec4<f32>(last.x, soft.x, last.y, soft.y));
}
`;

/** What it needs of the sky it belongs to. */
interface Clouds { device: GPUDevice; heap: GPUTextureView; stormWay: GPUTextureView; shape: GPUTextureView; detail: GPUTextureView; weather: GPUTextureView; sampler: GPUSampler; textures: GPUTexture[]; buffers: GPUBuffer[]; timed(pass: string): object | undefined }
/** The clouds and the sun of a frame. sky: the numbers the shaders have. blown: how far the wind has carried them. */
interface Now { uni: Float32Array; extra: Float32Array; sun: readonly [number, number, number]; eye: readonly [number, number, number]; blown: readonly [number, number]; seed: number; cover: number; keySwitched?: boolean }

const modulo = (a: number, b: number) => ((a % b) + b) % b;

export function createLandShade() {
  const shown = new THREE.StorageTexture(DOTS, DOTS);
  shown.name = "clouds, shadow";
  shown.type = THREE.HalfFloatType;
  shown.minFilter = shown.magFilter = THREE.LinearFilter;
  shown.wrapS = shown.wrapT = THREE.RepeatWrapping;
  shown.generateMipmaps = false;
  // (All of it is the same for whatever is drawn in a frame. Only so does it reach a material that knows of no nodes, on a thing that never moves.)
  const map = texture(shown), shared = () => uniform(new THREE.Vector4()).setGroup(renderGroup);
  const uSlide = shared(), uPhase = shared(), uHow = shared();
  let remake: ((heap: GPUTextureView, stormWay: GPUTextureView) => GPUBindGroup) | null = null;
  let made: { make: GPUComputePipeline; show: GPUComputePipeline; groups: { make: GPUBindGroup; show: GPUBindGroup[] }; buffers: GPUBuffer[] } | null = null;
  let turn = 0, since = 0, flip = 0, last: [number, number] | null = null;
  let held: { ask: ArrayBuffer; middle: [number, number]; slope: [number, number]; seed: number } | null = null, on: [number, number] = [0, 0], cover = NaN;
  let shownGpu: GPUTexture | null = null;

  const place = (at: Vec3) => at.xz.add(uSlide.xy).add(uSlide.zw.mul(float(PLANE_M).sub(at.y))) as unknown as THREE.Node<"vec2">;
  // (From the eye, which goes on evenly, where the map's middle goes in leaps of a dot; and yet never past the map's own edge.)
  const away = (at: THREE.Node<"vec2">) => { const a = max(abs(at.sub(uHow.zw)), abs(at).sub(FAR_M * 1.5)); return max(a.x, a.y); };
  return {
    shown,
    /** How much of the sun comes to a place of the sky's: x and z as the eye's are, metres over the sea. (`beyond` the map it says nothing.) */
    through(at: Vec3): Num {
      const q = place(at).toVar() as unknown as THREE.Node<"vec2">, near = map.sample(q.add(uPhase.xy).div(DOTS * NEAR_M)).level(float(0)), far = map.sample(q.add(uPhase.zw).div(DOTS * FAR_M)).level(float(0));
      const shade = mix(mix(near.r, near.g, uHow.x), mix(far.b, far.a, uHow.x), smoothstep(DOTS * NEAR_M * 0.38, DOTS * NEAR_M * 0.47, away(q)));
      return float(1).sub(shade.mul(uHow.y)) as unknown as Num;
    },
    /** 0 well inside the map, 1 where it ends, some 24 km off. */
    beyond(at: Vec3): Num { return smoothstep(DOTS * FAR_M * 0.42, DOTS * FAR_M * 0.48, away(place(at))) as unknown as Num; },
    start(renderer: THREE.WebGPURenderer, clouds: Clouds) {
      const { device } = clouds;
      renderer.initTexture(shown);
      shownGpu = (renderer.backend as unknown as { get(t: THREE.Texture): { texture: GPUTexture } }).get(shown).texture;
      const own = shownGpu.createView();
      const image = (label: string) => { const t = device.createTexture({ label, size: [DOTS, DOTS], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }); clouds.textures.push(t); return t.createView(); };
      const raw = image("clouds, shadow raw"), kept = [image("clouds, shadow 0"), image("clouds, shadow 1")];
      const buffers = [["sky", 256], ["more", EXTRA_LONG * 16], ["ask", 64]].map(([label, size]) => device.createBuffer({ label: `clouds, shadow ${label}`, size: size as number, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST }));
      clouds.buffers.push(...buffers);
      const pipe = (label: string, code: string, entryPoint: string) => device.createComputePipeline({ label, layout: "auto", compute: { module: device.createShaderModule({ label, code }), entryPoint } });
      const make = pipe("clouds, shadow", LAND_SHADE_WGSL, "make"), show = pipe("clouds, shadow shown", LAND_SHADE_SHOW_WGSL, "show");
      const group = (p: GPUComputePipeline, all: GPUBindingResource[]) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: all.map((resource, binding) => ({ binding, resource })) });
      const [uni, extra, ask] = buffers.map((buffer) => ({ buffer }));
      remake = (heap, stormWay) => group(make, [uni, extra, clouds.shape, clouds.detail, clouds.weather, clouds.sampler, ask, raw, heap, stormWay]);
      made = { make, show, buffers, groups: {
        make: remake(clouds.heap, clouds.stormWay),
        show: [0, 1].map((i) => group(show, [ask, raw, kept[i], kept[1 - i], own, clouds.sampler])),
      } };
    },
    /** Async startup with non-blocking compute pipeline compilation. */
    async startAsync(renderer: THREE.WebGPURenderer, clouds: Clouds, cancelled?: () => boolean) {
      const { device } = clouds;
      const makePipe = async (label: string, code: string, entryPoint: string) => {
        const desc = { label, layout: "auto" as const, compute: { module: device.createShaderModule({ label, code }), entryPoint } };
        return device.createComputePipelineAsync ? await device.createComputePipelineAsync(desc) : device.createComputePipeline(desc);
      };
      const [make, show] = await Promise.all([makePipe("clouds, shadow", LAND_SHADE_WGSL, "make"), makePipe("clouds, shadow shown", LAND_SHADE_SHOW_WGSL, "show")]);
      if (cancelled?.()) return;
      renderer.initTexture(shown);
      shownGpu = (renderer.backend as unknown as { get(t: THREE.Texture): { texture: GPUTexture } }).get(shown).texture;
      const own = shownGpu.createView();
      const image = (label: string) => { const t = device.createTexture({ label, size: [DOTS, DOTS], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }); clouds.textures.push(t); return t.createView(); };
      const raw = image("clouds, shadow raw"), kept = [image("clouds, shadow 0"), image("clouds, shadow 1")];
      const buffers = [["sky", 256], ["more", EXTRA_LONG * 16], ["ask", 64]].map(([label, size]) => device.createBuffer({ label: `clouds, shadow ${label}`, size: size as number, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST }));
      clouds.buffers.push(...buffers);
      const group = (p: GPUComputePipeline, all: GPUBindingResource[]) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: all.map((resource, binding) => ({ binding, resource })) });
      const [uni, extra, ask] = buffers.map((buffer) => ({ buffer }));
      remake = (heap, stormWay) => group(make, [uni, extra, clouds.shape, clouds.detail, clouds.weather, clouds.sampler, ask, raw, heap, stormWay]);
      made = { make, show, buffers, groups: {
        make: remake(clouds.heap, clouds.stormWay),
        show: [0, 1].map((i) => group(show, [ask, raw, kept[i], kept[1 - i], own, clouds.sampler])),
      } };
    },
    /** The shapes of the towers and storms have come (heaps.ts): from now on it reads those, and begins anew. */
    heaps(heap: GPUTextureView, stormWay: GPUTextureView) { if (made && remake) made.groups.make = remake(heap, stormWay); held = null; },
    /** This frame's sixteenth, and where the map is read from now on. Returns true when `shown` was freshly updated. */
    update(device: GPUDevice, enc: GPUCommandEncoder, timed: Clouds["timed"], now: Now): boolean {
      if (!made) return false;
      const up = Math.max(now.sun[1], LOWEST), slope: [number, number] = [now.sun[0] / up, now.sun[2] / up];
      // (For the land that the eye sees: near the ground that is as high as the eye, but not for one that flies.)
      const t = clampRange((now.eye[1] - 600) / 1200, 0, 1), land = now.eye[1] * (1 - t * t * (3 - 2 * t));
      const under = [0, 1].map((i) => now.eye[i * 2] + now.blown[i] + slope[i] * (PLANE_M - land)), middle = under.map((m) => Math.round(m / FAR_M) * FAR_M) as [number, number];
      const leapt = Boolean(now.keySwitched) || !held || held.seed !== now.seed || Math.abs(now.cover - cover) > 0.05 || Math.hypot(slope[0] - held.slope[0], slope[1] - held.slope[1]) > 0.15 || Math.hypot(middle[0] - held.middle[0], middle[1] - held.middle[1]) > 1500;
      cover = now.cover;
      if (leapt) turn = 0;
      if (turn === 0) {
        const ask = new ArrayBuffer(64), f = new Float32Array(ask), i = new Int32Array(ask), was = last ?? middle;
        f.set([middle[0] - now.blown[0] - now.eye[0], middle[1] - now.blown[1] - now.eye[2], ...slope, middle[0] - was[0], middle[1] - was[1]]);
        i.set([...middle.map((m) => modulo(m / FAR_M, DOTS)), ...middle.map((m) => modulo(m / NEAR_M, DOTS))], 8);
        f[12] = up / Math.hypot(now.sun[0], up, now.sun[2]);
        i[14] = leapt ? 1 : 0;
        held = { ask, middle, slope, seed: now.seed };
        device.queue.writeBuffer(made.buffers[0], 0, now.uni.buffer as ArrayBuffer, now.uni.byteOffset, now.uni.byteLength);
        device.queue.writeBuffer(made.buffers[1], 0, now.extra.buffer as ArrayBuffer, now.extra.byteOffset, now.extra.byteLength);
      }
      const rows = DOTS / TURNS;
      new Uint32Array(held!.ask)[13] = leapt ? 0 : turn * rows;
      device.queue.writeBuffer(made.buffers[2], 0, held!.ask);
      const pass = (name: string, pipe: GPUComputePipeline, group: GPUBindGroup, high: number) => { const p = enc.beginComputePass(timed(name)); p.setPipeline(pipe); p.setBindGroup(0, group); p.dispatchWorkgroups(DOTS / 8, high / 8, 1); p.end(); };
      pass("shadow", made.make, made.groups.make, leapt ? DOTS : rows);
      since++;
      let refreshed = false;
      if (leapt || turn === TURNS - 1) {
        pass("shadow, shown", made.show, made.groups.show[flip], DOTS);
        flip = 1 - flip;
        last = on = held!.middle;
        since = 0;
        turn = 0;
        refreshed = true;
      } else turn++;
      uSlide.value.set(now.blown[0] - on[0], now.blown[1] - on[1], slope[0], slope[1]);
      uPhase.value.set(modulo(on[0], DOTS * NEAR_M), modulo(on[1], DOTS * NEAR_M), modulo(on[0], DOTS * FAR_M), modulo(on[1], DOTS * FAR_M));
      uHow.value.set(Math.min(since / TURNS, 1), 1, under[0] - on[0], under[1] - on[1]);
      return refreshed;
    },
    /** Raw shadow texture and mapping parameters for crepuscular shafts. */
    params() {
      return {
        gpuTex: shownGpu,
        slide: [uSlide.value.x, uSlide.value.y, uSlide.value.z, uSlide.value.w] as const,
        phase: [uPhase.value.x, uPhase.value.y, uPhase.value.z, uPhase.value.w] as const,
        how: [uHow.value.x, uHow.value.y, uHow.value.z, uHow.value.w] as const,
      };
    },
    /** Full sun from now on. `keep`: something may still be drawn with the map. */
    dispose(keep: boolean) { made = null; shownGpu = null; uHow.value.y = 0; if (!keep) shown.dispose(); },
  };
}
