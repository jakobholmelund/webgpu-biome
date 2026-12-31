// One eye's clouds round one eye's scene (`anywhere: true`): its textures, its two passes, and the node that puts them over what was drawn.

import * as THREE from "three/webgpu";
import { abs, clamp, exp, float, floor, length, log, max, min, mix, select, sqrt, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { ATMOS_CONSTANTS } from "../air/constants.ts";
import { EXTRA_LONG, KIND_AT } from "../forms/kind.ts";
import { GPU_BUF, GPU_STAGE, GPU_TEX } from "../gpu.ts";
import { DOMES_ANYWHERE_WGSL, DOMES_GATHER_WGSL } from "./anywhere.ts";
import type { CarryPass } from "./carry.ts";
import { AT } from "./numbers.ts";
import { ShaftsPass } from "./shafts.ts";
import { type SkyText, Variants } from "./variants.ts";
import { getBayerOffset2x2 } from "./march.ts";
import { SKY_HDR_GAIN } from "./measure.ts";

/** What of the sky its last frame was drawn with: to know what has gone on since. */
export interface SkyMoment { eye: number[]; blown: number[]; seed: number; clouds: number[]; light: number[]; key: string; /** A change of weather is under way, so slow that eight frames of the past are as good as three. */ calm?: boolean }

/** Farther than this from one frame to the next is a leap, metres. */
const MOST_GONE_M = 400;
/** How far eye and clouds have gone from each other since then. After a leap, or under other clouds, the last picture is worth nothing; while the light or the clouds go over into others it is still something to begin with, but not for long. */
export function since(then: SkyMoment | null, now: SkyMoment) {
  if (!then) return { gone: [0, 0, 0], wind: [0, 0], leapt: true, changes: false };
  const gone = now.eye.map((v, i) => v - then.eye[i]), wind = now.blown.map((v, i) => v - then.blown[i]);
  const most = (a: number[], b: number[]) => a.reduce((much, v, i) => Math.max(much, Math.abs(v - b[i])), 0);
  const leapt = now.seed !== then.seed || Math.hypot(...gone) > MOST_GONE_M || Math.hypot(...wind) > MOST_GONE_M || most(now.clouds, then.clouds) > 0.05;
  return { gone, wind, leapt, changes: !leapt && (now.key !== then.key || most(now.clouds, then.clouds) > (now.calm ? 0.006 : 0.0005) || most(now.light, then.light) > 0.0015) };
}

/** What all views of a sky share. */
export interface SkyShared {
  device: GPUDevice;
  /** The frame's numbers, as the shaders have them, and what they were made of. The eye: of the camera that `update` was given. */
  uni: Float32Array; extra: Float32Array; moment: SkyMoment;
  /** What to add to a camera's place for its place under the clouds. */
  shift: readonly [number, number, number];
  /** By the march's binding numbers. */
  maps: Record<number, GPUBindingResource>;
  /** Pipelines, by the samples of the scene's depth. */
  pipes: Map<number, { march: Variants; marchLayout: GPUBindGroupLayout; gather: GPURenderPipeline }>;
  /** Carries history, picture and age across a resize without flashing dark. */
  carry?: CarryPass;
  /** Optional shafts helpers when `shafts: true`. */
  shafts?: {
    enabled: boolean;
    steps: number;
    div: number;
    multiIsNight: boolean;
    shadeMips: GPUTextureView;
    multi: GPUTextureView;
    defaultView: GPUTextureView;
    bgl?: GPUBindGroupLayout;
    pipe?: GPURenderPipeline | null;
    landParams(): { slide: readonly [number, number, number, number]; phase: readonly [number, number, number, number]; how: readonly [number, number, number, number] };
  };
  /** Which text the frame's rays need, and which a change of weather will need. */
  text: SkyText; coming: readonly SkyText[]; night: boolean;
  timed(pass: string): { timestampWrites: GPURenderPassTimestampWrites } | undefined;
  /** Optional PassClock hooks for timing `anywhere` view passes (`clouds`, `shafts`, `gathering`) on the primary view. */
  viewClock?: { begin(pixels: number): boolean; end(enc: GPUCommandEncoder): unknown; finish(slot: unknown): void };
  /** Accounts, so that the sky can say what it holds and give all of it back. */
  textures: GPUTexture[]; buffers: GPUBuffer[];
}

const smooth = (a: number, b: number, v: number) => THREE.MathUtils.smoothstep(v, a, b);

function pipeLayoutsFor(device: GPUDevice, samples: 1 | 4) {
  const F = GPU_STAGE.FRAGMENT;
  const buffer = (binding: number) => ({ binding, visibility: F, buffer: { type: "uniform" as const } }), sampler = (binding: number) => ({ binding, visibility: F, sampler: { type: "filtering" as const } });
  const map = (binding: number, viewDimension: "2d" | "3d" = "2d") => ({ binding, visibility: F, texture: { sampleType: "float" as const, viewDimension } });
  const depth = (binding: number) => ({ binding, visibility: F, texture: { sampleType: "depth" as const, multisampled: samples > 1 } });
  const pipe = (label: string, bound: GPUBindGroupLayout, formats: GPUTextureFormat[]) => {
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bound] });
    return (module: GPUShaderModule): GPURenderPipelineDescriptor => ({ label, layout, vertex: { module, entryPoint: "vsMain" }, fragment: { module, entryPoint: "fsMain", targets: formats.map((format) => ({ format })) }, primitive: { topology: "triangle-list" } });
  };
  const marchLayout = device.createBindGroupLayout({ entries: [buffer(0), buffer(1), map(2, "3d"), map(3, "3d"), map(4, "3d"), map(5), map(6), map(7), map(8, "3d"), sampler(9), sampler(10), sampler(11), buffer(12), map(13), depth(14), map(15, "3d"), map(16), map(17, "3d")] });
  const gatherLayout = device.createBindGroupLayout({ entries: [buffer(0), buffer(1), map(2), map(3), sampler(4), map(5), map(6), map(7), depth(8), sampler(9), map(10), map(11), buffer(12)] });
  const marchDesc = pipe("clouds anywhere, rays", marchLayout, ["rgba16float", "rgba16float"]);
  const gatherDesc = pipe("clouds anywhere, gathered", gatherLayout, ["rgba16float", "rgba16float", "rg16float"]);
  return { marchLayout, marchDesc, gatherDesc };
}

function pipesFor(shared: SkyShared, samples: 1 | 4) {
  const had = shared.pipes.get(samples);
  if (had) return had;
  const { device } = shared, { marchLayout, marchDesc, gatherDesc } = pipeLayoutsFor(device, samples);
  const made = {
    march: new Variants(device, DOMES_ANYWHERE_WGSL(samples), marchDesc), marchLayout,
    gather: device.createRenderPipeline(gatherDesc(device.createShaderModule({ label: "clouds anywhere, gathered", code: DOMES_GATHER_WGSL(samples) }))),
  };
  shared.pipes.set(samples, made);
  return made;
}

/** Builds `anywhere` march + gather pipelines asynchronously so `sky.ready` causes zero blocking compiles. */
export async function prepareAnywherePipes(shared: SkyShared, initial: SkyText = "fair", withAll = true, withNight = false): Promise<void> {
  const { device } = shared;
  await Promise.all(([1, 4] as const).map(async (samples) => {
    let made = shared.pipes.get(samples);
    if (!made) {
      const { marchLayout, marchDesc, gatherDesc } = pipeLayoutsFor(device, samples);
      const gatherMod = device.createShaderModule({ label: "clouds anywhere, gathered", code: DOMES_GATHER_WGSL(samples) });
      const gather = device.createRenderPipelineAsync
        ? await device.createRenderPipelineAsync(gatherDesc(gatherMod))
        : device.createRenderPipeline(gatherDesc(gatherMod));
      made = { march: new Variants(device, DOMES_ANYWHERE_WGSL(samples), marchDesc), marchLayout, gather };
      shared.pipes.set(samples, made);
    }
    await made.march.ready(initial);
    if (withNight) await made.march.ready(initial, true);
    if (withAll && initial !== "all") await made.march.ready("all");
  }));
}

/** How a camera's picture is laid out: the projection's two scales and its shift to the sides. */
type Lens = [number, number, number, number];
export interface ViewCamera { readonly projectionMatrix: THREE.Matrix4; readonly matrixWorld: THREE.Matrix4; near?: number; far?: number; fov?: number; aspect?: number; zoom?: number; filmOffset?: number; getFilmWidth?(): number }

/**
 * The lens without the shift of less than a dot that temporal anti-aliasing gives it, another one every frame: on a grid that trembles every
 * dot of the last picture would have to be found anew between four others, and what is fine would wear away while nothing moves.
 */
function lensOf(camera: ViewCamera, wide: number, high: number): Lens {
  const e = camera.projectionMatrix.elements, lens: Lens = [e[0], e[5], e[8], e[9]];
  if (camera.fov === undefined) return lens;
  const y = 1 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (camera.zoom ?? 1), x = y / (camera.aspect ?? wide / high);
  if (Math.abs(x / e[0] - 1) > 1e-4 || Math.abs(y / e[5] - 1) > 1e-4) return lens;
  const aside = camera.filmOffset ? (x * camera.filmOffset) / (camera.getFilmWidth?.() ?? 35) : 0;
  return Math.abs(e[8] - aside) * wide <= 2.01 && Math.abs(e[9]) * high <= 2.01 ? [e[0], e[5], aside, 0] : lens;
}

export interface ViewDepth { texture: GPUTexture; kind: "usual" | "reversed" | "logarithmic"; /** The part of it that the camera's picture fills: x, y from the top, width and height in dots. Default: all of it. */ part?: readonly [number, number, number, number] }

/** The lens of a picture of which the camera's is only a part, so that the camera's lies there. */
function widened([sx, sy, x, y]: Lens, [left, top, w, h]: readonly number[], wide: number, high: number): Lens {
  const a = w / wide, b = h / high;
  return [sx * a, sy * b, x * a - ((2 * left + w) / wide - 1), y * b - (1 - (2 * top + h) / high)];
}

/** The clouds of one eye, gathered over its frames. */
export class SkyView {
  /** Light, and how much of what stands behind comes through. */
  picture: GPUTexture | null = null;
  fresh: GPUTexture | null = null;
  /** Per-view quarter-res crepuscular shafts (when enabled). */
  shaftsPass: ShaftsPass | null = null;
  /** The gathered clouds, two in turn, also where something in the scene hides them; and which of them is this frame's. */
  histories: GPUTexture[] = [];
  latest = 0;
  readonly ahead = new THREE.Vector3(0, 0, -1);
  readonly right = new THREE.Vector3(1, 0, 0);
  readonly up = new THREE.Vector3(0, 1, 0);
  lens: Lens = [1, 1, 0, 0];
  /** For whoever only looks on (the package's tools). */
  uni = new Float32Array(64);
  extra = new Float32Array(EXTRA_LONG * 4);
  readonly buffers: GPUBuffer[] = [];
  private readonly own = new Float32Array(16);
  private textures: GPUTexture[] = [];
  private views: Record<"fresh" | "far" | "picture", GPUTextureView> | null = null;
  private kept: { history: GPUTextureView; age: GPUTextureView }[] = [];
  private groups: { march: GPUBindGroup; gather: GPUBindGroup[] } | null = null;
  private depth: GPUTexture | null = null;
  private maps: SkyShared["maps"] | null = null;
  private frames = 0;
  private carriedThisFrame = false;
  private then: SkyMoment | null = null;
  private was = { ahead: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], lens: [1, 1, 0, 0] as Lens };

  private readonly shared: SkyShared;

  constructor(shared: SkyShared) {
    this.shared = shared;
    for (const [label, size] of [["clouds, frame", 256], ["clouds, more", EXTRA_LONG * 16], ["clouds, eye", 64]] as const) this.buffers.push(shared.device.createBuffer({ label, size, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST }));
    shared.buffers.push(...this.buffers);
  }

  /** Whether the pictures have been made anew. */
  private fit(depth: GPUTexture): boolean {
    const { device, maps, carry } = this.shared, { width, height } = depth, samples = depth.sampleCount > 1 ? 4 : 1, pipes = pipesFor(this.shared, samples);
    const anew = !this.picture || this.picture.width !== width || this.picture.height !== height;
    this.carriedThisFrame = false;
    if (anew) {
      const had = this.picture && this.frames > 0 && this.kept.length === 2 && this.views && carry
        ? { width: this.picture.width, height: this.picture.height, history: this.kept[this.latest].history, picture: this.views.picture, age: this.kept[this.latest].age }
        : null;
      const oldTextures = this.textures;
      this.textures = [];
      const size = [width, height], half = [Math.ceil(width / 2), Math.ceil(height / 2)];
      const make = (label: string, format: GPUTextureFormat, size: number[]) => { const t = device.createTexture({ label, size, format, usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING }); this.textures.push(t); this.shared.textures.push(t); return t; };
      this.fresh = make("clouds, rays", "rgba16float", half);
      this.picture = make("clouds, picture", "rgba16float", size);
      this.views = { fresh: this.fresh.createView(), far: make("clouds, far", "rgba16float", half).createView(), picture: this.picture.createView() };
      this.histories = [0, 1].map((i) => make(`clouds, history ${i}`, "rgba16float", size));
      this.kept = [0, 1].map((i) => ({ history: this.histories[i].createView(), age: make(`clouds, age ${i}`, "rg16float", size).createView() }));
      let carried = false;
      if (had && carry) {
        const slot = this.frames % 2;
        const enc = device.createCommandEncoder({ label: "clouds anywhere, carry" });
        carried = carry.run(enc, had, { history: this.kept[slot].history, picture: this.views.picture, age: this.kept[slot].age }, this.shared.extra[AT.eyeRatio] || 1);
        if (carried) device.queue.submit([enc.finish()]);
      }
      this.forget(oldTextures, this.shared.textures);
      this.carriedThisFrame = carried;
      if (!carried) {
        this.frames = 0;
        this.then = null;
      }
    }
    let shaftsResized = false;
    if (this.shared.shafts?.enabled) {
      this.shaftsPass ??= new ShaftsPass(device, this.shared.textures, this.shared.buffers, this.shared.shafts.bgl ? { bgl: this.shared.shafts.bgl, pipe: this.shared.shafts.pipe ?? null } : undefined);
      shaftsResized = this.shaftsPass.fit(width, height, this.shared.shafts.div);
    }
    if (anew || shaftsResized || depth !== this.depth || maps !== this.maps) {
      this.depth = depth;
      this.maps = maps;
      const deep = depth.createView({ aspect: "depth-only" }), [uni, extra, eye] = this.buffers.map((b) => ({ buffer: b })), views = this.views!;
      const group = (layout: GPUBindGroupLayout, all: Record<number, GPUBindingResource>) => device.createBindGroup({ layout, entries: Object.entries(all).map(([binding, resource]) => ({ binding: Number(binding), resource })) });
      const shaftA = this.shaftsPass?.aView ?? this.shared.shafts?.defaultView ?? views.far;
      const shaftB = this.shaftsPass?.bView ?? this.shared.shafts?.defaultView ?? views.far;
      this.groups = {
        march: group(pipes.marchLayout, { 0: uni, 1: extra, 2: maps[2], 3: maps[3], 4: maps[4], 5: maps[5], 6: maps[6], 7: maps[7], 8: maps[8], 9: maps[9], 10: maps[10], 11: maps[11], 12: eye, 13: maps[13], 14: deep, 15: maps[15], 16: maps[16], 17: maps[17] }),
        // (By the picture it reads.)
        gather: this.kept.map((from) => group(pipes.gather.getBindGroupLayout(0), { 0: uni, 1: extra, 2: views.fresh, 3: from.history, 4: maps[10], 5: maps[7], 6: views.far, 7: from.age, 8: deep, 9: maps[11], 10: shaftA, 11: shaftB, 12: eye })),
      };
    }
    return anew || shaftsResized;
  }

  /** Draws this frame's clouds round what the depth holds. True: `picture` is another texture than before. */
  draw(camera: ViewCamera, depth: ViewDepth): boolean {
    const { shared } = this, { device } = shared, anew = this.fit(depth.texture), { width, height } = depth.texture, pipes = pipesFor(shared, depth.texture.sampleCount > 1 ? 4 : 1);
    const m = camera.matrixWorld.elements, p = camera.projectionMatrix.elements, { ahead, right, up, was, uni, extra, own } = this;
    right.set(m[0], m[1], m[2]).normalize(); up.set(m[4], m[5], m[6]).normalize(); ahead.set(-m[8], -m[9], -m[10]).normalize();
    const part = depth.part ?? [0, 0, width, height];
    this.lens = widened(lensOf(camera, part[2], part[3]), part, width, height);
    const eye = [m[12] + shared.shift[0], Math.max(0, m[13] + shared.shift[1]), m[14] + shared.shift[2]], now = { ...shared.moment, eye }, { gone, wind, leapt, changes } = since(this.then, now);
    this.then = now;

    const march = pipes.march.pick(shared.text, shared.coming, leapt, now.calm !== undefined, shared.night);
    uni.set(shared.uni); extra.set(shared.extra);
    // CarryPass already scaled carried history into eyeNow space; avoid applying eyeRatio a second time on the resize frame.
    if (this.carriedThisFrame) extra[AT.eyeRatio] = 1;
    uni.set([width, height], 0); uni[3] = this.frames;
    uni.set([ahead.x, ahead.y, ahead.z, 1 / this.lens[1], right.x, right.y, right.z, this.lens[1] / this.lens[0], up.x, up.y, up.z, leapt ? 1 : 0, ...was.ahead, 0, ...was.right, 0, ...was.up, pipes.march.room], 4);
    extra.set([width, height, Math.ceil(width / 2), Math.ceil(height / 2), ...getBayerOffset2x2(this.frames), this.frames], 0);
    // (The way to a low sun is kept from where the sky's own eye was.)
    extra[74] += eye[0] - extra[58]; extra[75] += eye[2] - extra[59];
    extra[55] = eye[1]; extra[58] = eye[0]; extra[59] = eye[2];
    extra.set([gone[0] + wind[0], gone[1], gone[2] + wind[1], changes ? 3 : 8, gone[0] + wind[0] * 1.8, gone[1], gone[2] + wind[1] * 1.8, 0], 60);
    const { near = 0.1, far = 2000 } = camera, lens = this.lens;
    own.set([1 / lens[0], 1 / lens[1], lens[2], lens[3], ...was.lens]);
    own.set(depth.kind === "logarithmic" ? [near, Math.log2(far / near), 2, 0] : [p[10], p[14], depth.kind === "reversed" ? 1 : 0, 0], 8);
    own.set([...gone, smooth(300, 1500, (eye[1] * 1800) / shared.extra[KIND_AT])], 12);
    [uni, extra, own].forEach((data, i) => device.queue.writeBuffer(this.buffers[i], 0, data.buffer as ArrayBuffer));

    const enc = device.createCommandEncoder({ label: "clouds anywhere" }), from = this.frames % 2, to = this.kept[1 - from], views = this.views!;
    shared.viewClock?.begin(width * height);
    const pass = (name: string, pipe: GPURenderPipeline, group: GPUBindGroup, targets: GPUTextureView[]) => {
      const draws = enc.beginRenderPass({ ...shared.timed(name), colorAttachments: targets.map((view) => ({ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } })) });
      draws.setPipeline(pipe); draws.setBindGroup(0, group); draws.draw(3); draws.end();
    };
    pass("clouds", march, this.groups!.march, [views.fresh, views.far]);
    if (shared.shafts?.enabled && this.shaftsPass && shared.extra[AT.shafts] > 0) {
      const lp = shared.shafts.landParams();
      this.shaftsPass.run(enc, {
        uni: this.buffers[0], extra: this.buffers[1],
        linClamp: shared.maps[10] as GPUSampler, linWrap: shared.maps[9] as GPUSampler,
        shadeMips: shared.shafts.shadeMips, trans: shared.maps[6] as GPUTextureView,
        multi: shared.shafts.multi, lowWay: shared.maps[8] as GPUTextureView, far: views.far,
      }, { ...lp, steps: shared.shafts.steps, multiIsNight: shared.shafts.multiIsNight, isAnywhere: true, lens: [1 / lens[0], 1 / lens[1], lens[2], lens[3]] }, shared.timed);
    }
    pass("gathering", pipes.gather, this.groups!.gather[from], [to.history, views.picture, to.age]);
    const clockSlot = shared.viewClock?.end(enc) ?? null;
    device.queue.submit([enc.finish()]);
    shared.viewClock?.finish(clockSlot);
    this.was = { ahead: ahead.toArray(), right: right.toArray(), up: up.toArray(), lens };
    this.frames++;
    this.latest = 1 - from;
    return anew;
  }

  private forget<T extends { destroy(): void }>(things: T[], all: T[]) { for (const t of things) { const i = all.indexOf(t); if (i >= 0) all.splice(i, 1); t.destroy(); } }
  private drop() { this.forget(this.textures, this.shared.textures); this.textures = []; this.picture = this.fresh = null; this.groups = null; }
  dispose() { this.shaftsPass?.dispose(); this.shaftsPass = null; this.drop(); this.forget(this.buffers, this.shared.buffers); this.buffers.length = 0; }
}

/** What a node asks of its sky. */
export interface SkyForNodes {
  /** Null until the sky's first `update`, and after its end. */
  shared(): SkyShared | null;
  /** The node has drawn: the first of them lends its picture to `color()` and `picture()`. */
  drawn(node: SkyOver): void;
  ended(node: SkyOver): void;
  /** What the finished sky has everywhere (LEAST_BLUE). */
  least: THREE.Node<"vec3">;
  /** Open sky air light in direction `rd` (for scene haze in `over(..., { haze })`). */
  air?(direction: THREE.Node<"vec3">): THREE.Node<"vec3">;
}

type FromPass = { passNode?: { camera?: THREE.Camera; renderTarget?: THREE.RenderTarget } };
let toldXr = false;
const R_EARTH = ATMOS_CONSTANTS.R_EARTH_M;

/** What `sky.over()` gives: the scene with the clouds before, round and behind it. */
export class SkyOver extends THREE.Node<"vec4"> {
  view: SkyView | null = null;
  /** `view`'s picture for three.js. */
  external: THREE.ExternalTexture | null = null;
  /** Optional shaft textures for scene haze (`rhoA`) and background (`rhoB`). */
  shaftAExternal: THREE.ExternalTexture | null = null;
  shaftBExternal: THREE.ExternalTexture | null = null;
  /** The clouds as they are gathered, for what mirrors the sky: also those a tree hides from the eye. */
  mirrors: THREE.ExternalTexture[] = [];
  private readonly _empty: THREE.DataTexture;
  private readonly _one: THREE.DataTexture;
  private readonly _shown: THREE.TextureNode;
  private readonly _shaftA: THREE.TextureNode;
  private readonly _sky: SkyForNodes;
  private readonly _camera: THREE.Camera | null;
  private readonly _haze: boolean;
  private readonly _hazeFrom: number;
  private readonly _uDeep = uniform(new THREE.Vector4(-1, -0.2, 0, 0));
  private readonly _uAhead = uniform(new THREE.Vector3(0, 0, -1));
  private readonly _uRight = uniform(new THREE.Vector3(1, 0, 0));
  private readonly _uUp = uniform(new THREE.Vector3(0, 1, 0));
  private readonly _uLens = uniform(new THREE.Vector4(1, 1, 0, 0)); // 1/sx, 1/sy, ox, oy
  private readonly _uEye = uniform(new THREE.Vector3(0, 14, 0));
  private readonly _uHaze = uniform(new THREE.Vector4(0, 0, 0, 0)); // x: hz/km, y: aloft, z: shaftsOn, w: fromM
  private readonly _uShaftSize = uniform(new THREE.Vector2(1, 1));
  private readonly _uUnderFade = uniform(0);
  private _ended = false;
  readonly colorNode: THREE.Node<"vec4">;
  readonly depthNode: THREE.TextureNode;

  constructor(sky: SkyForNodes, color: THREE.Node<"vec4">, depth: THREE.TextureNode, camera: THREE.Camera | null, haze?: boolean | { from?: number }) {
    super("vec4");
    this._sky = sky;
    this._camera = camera;
    this._haze = Boolean(haze);
    this._hazeFrom = typeof haze === "object" && haze !== null && typeof haze.from === "number" ? Math.max(0, haze.from) : 0;
    this.colorNode = color;
    this.depthNode = depth;
    // (Once a frame, however many passes ask for it: a second time would be another moment.)
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this._empty = new THREE.DataTexture(new Uint16Array([0, 0, 0, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this._empty.minFilter = this._empty.magFilter = THREE.LinearFilter;
    this._empty.needsUpdate = true;
    this._one = new THREE.DataTexture(new Uint16Array([15360, 15360, 15360, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this._one.minFilter = this._one.magFilter = THREE.LinearFilter;
    this._one.needsUpdate = true;
    this._shown = texture(this._empty);
    this._shaftA = texture(this._one);
  }

  override setup(builder: THREE.NodeBuilder) {
    // (Built first, so that the scene's pass has been drawn when this one's turn comes.)
    (this.depthNode as unknown as { build(b: THREE.NodeBuilder): void }).build(builder);
    (this.colorNode as unknown as { build(b: THREE.NodeBuilder): void }).build(builder);
    const cloud = this._shown.sample(uv()).level(float(0)), scene = this.colorNode as unknown as THREE.Node<"vec4">, comes = cloud.a;
    if (!this._haze || !this._sky.air) {
      return vec4(scene.rgb.mul(comes).add(cloud.rgb.mul(SKY_HDR_GAIN)).add(this._sky.least.mul(float(1).sub(comes))), max(scene.a, float(1).sub(comes))) as unknown as THREE.Node;
    }
    // Scene haze using the exact same transmittance (`clear` + `hazeTau`) as clouds at the same distance and height.
    // Uses our own scene-camera uniforms (never cameraWorldMatrix/cameraPosition, which belong to PostProcessing's quad camera).
    const scr = uv();
    const ndcX = scr.x.mul(2).sub(1), ndcY = float(1).sub(scr.y.mul(2));
    const way = this._uAhead.add(this._uRight.mul(ndcX.add(this._uLens.z).mul(this._uLens.x))).add(this._uUp.mul(ndcY.add(this._uLens.w).mul(this._uLens.y)));
    const wayLen = length(way);
    const rd = way.div(wayLen) as unknown as THREE.Node<"vec3">;
    const rawDepth = this.depthNode.sample(scr).level(float(0)).r;
    const isRev = this._uDeep.z.greaterThan(0.5).and(this._uDeep.z.lessThan(1.5));
    const isLog = this._uDeep.z.greaterThan(1.5);
    const hit = select(isRev, rawDepth.greaterThan(1e-6), rawDepth.lessThan(0.999999));
    const linDepth = select(isLog, this._uDeep.x.mul(exp(rawDepth.mul(this._uDeep.y).mul(Math.LN2))), this._uDeep.y.div(rawDepth.add(this._uDeep.x))).mul(wayLen);
    const far = max(linDepth.sub(this._uHaze.w), 0);
    const eyeHigh = max(this._uEye.y, 0);
    const thereHigh = max(eyeHigh.add(rd.y.mul(linDepth)).add(float(1).sub(rd.y.mul(rd.y)).mul(linDepth).mul(linDepth).div(2 * R_EARTH)), 0);
    const aKm = eyeHigh.mul(0.001), bKm = thereHigh.mul(0.001), farKm = far.mul(0.001);
    const dense = (ha: THREE.Node<"float">, hb: THREE.Node<"float">) =>
      select(abs(ha.sub(hb)).lessThan(0.05), exp(ha.add(hb).div(-16)), float(8).mul(exp(ha.div(-8)).sub(exp(hb.div(-8)))).div(hb.sub(ha)));
    const much = far.mul(0.00002).mul(dense(aKm, bKm)).div(max(dense(float(0), bKm), 1e-4));
    const hzMean = select(abs(aKm.sub(bKm)).lessThan(0.02), exp(aKm.add(bKm).div(-2.4)), float(1.2).mul(exp(aKm.div(-1.2)).sub(exp(bKm.div(-1.2)))).div(bKm.sub(aKm)));
    const hzTau = this._uHaze.x.mul(hzMean).mul(farKm);
    const Th = exp(much.negate().mul(mix(vec3(1), vec3(0.42, 0.93, 2.19), this._uHaze.y)).sub(hzTau));
    // Normalize share against clear(ground) when aloft and looking down at terrain (matches anywhere.ts & HAZE A2)
    const rdy = rd.y;
    const aG = float(1).sub(rdy.mul(rdy)).div(2 * R_EARTH);
    const discG = max(rdy.mul(rdy).sub(aG.mul(eyeHigh).mul(4)), 0);
    const tGround = select(rdy.lessThan(0).and(eyeHigh.greaterThan(0)), eyeHigh.mul(2).div(max(rdy.negate().add(sqrt(discG)), 1e-5)), float(1e9));
    const groundFar = max(tGround.sub(this._uHaze.w), 0);
    const gMuch = groundFar.mul(0.00002).mul(dense(aKm, float(0)));
    const gHzMean = select(abs(aKm).lessThan(0.02), exp(aKm.div(-2.4)), float(1.2).mul(float(1).sub(exp(aKm.div(-1.2)))).div(max(aKm, 1e-4)));
    const ThGround = exp(gMuch.negate().mul(mix(vec3(1), vec3(0.42, 0.93, 2.19), this._uHaze.y)).sub(this._uHaze.x.mul(gHzMean).mul(groundFar.mul(0.001))));
    const rawShare = vec3(1).sub(Th);
    const hitGroundRay = tGround.lessThan(1e8).and(this._uHaze.y.greaterThan(0));
    const share = select(hitGroundRay, mix(rawShare, min(vec3(1), rawShare.div(max(vec3(1).sub(ThGround), 1e-4))), this._uHaze.y), rawShare);
    // 4-tap depth-aware bilateral upsample of quarter-res shaftA (prevents halos on hill silhouettes, HAZE B5).
    // Matches shaftA.a against true eye-to-surface distance (linDepth * 0.001, matching sceneLim in anywhere.ts even when `from > 0`).
    const sDims = this._uShaftSize;
    const sPos = scr.mul(sDims).sub(0.5);
    const sBase = floor(sPos);
    const sFrac = clamp(sPos.sub(sBase), 0, 1);
    const dSafe = max(linDepth.mul(0.001), 0.05);
    const tap = (ox: number, oy: number) => {
      const uvTap = clamp(sBase.add(vec2(ox, oy)).add(0.5).div(sDims), 0, 1);
      const s = this._shaftA.sample(uvTap).level(float(0));
      const bw = (ox ? sFrac.x : float(1).sub(sFrac.x)).mul(oy ? sFrac.y : float(1).sub(sFrac.y));
      const diff = abs(log(max(s.a, 0.05).div(dSafe)));
      const w = bw.div(float(0.02).add(diff));
      return { rgb: s.rgb, w, diff };
    };
    const t00 = tap(0, 0), t10 = tap(1, 0), t01 = tap(0, 1), t11 = tap(1, 1);
    const wSum = t00.w.add(t10.w).add(t01.w).add(t11.w);
    const biRho = t00.rgb.mul(t00.w).add(t10.rgb.mul(t10.w)).add(t01.rgb.mul(t01.w)).add(t11.rgb.mul(t11.w)).div(max(wSum, 1e-4));
    // When all 4 weights are tiny (sharp depth silhouette), pick the closest-distance tap ("likest for a thing", HAZE B5).
    const b01d = min(t00.diff, t10.diff), b01c = select(t00.diff.lessThanEqual(t10.diff), t00.rgb, t10.rgb);
    const b23d = min(t01.diff, t11.diff), b23c = select(t01.diff.lessThanEqual(t11.diff), t01.rgb, t11.rgb);
    const bestRgb = select(b01d.lessThanEqual(b23d), b01c, b23c);
    const rhoA = mix(vec3(1), select(wSum.greaterThan(0.25), biRho, bestRgb), this._uHaze.z);
    const airRd = vec3(rd.x, mix(max(rd.y, 0.004), rd.y, this._uHaze.y), rd.z) as unknown as THREE.Node<"vec3">;
    const underFade = mix(float(1), mix(float(0.06), float(1), exp(min(rd.y, float(0)).mul(24))), this._uUnderFade.mul(float(1).sub(this._uHaze.y)));
    const airCol = this._sky.air(airRd).mul(underFade);
    // Include least * share so distant objects at Th -> 0 blend seamlessly into background.mesh (airCol + least).
    const hazed = select(hit, scene.rgb.mul(Th).add(airCol.mul(share).mul(rhoA)).add(this._sky.least.mul(share)), scene.rgb);
    return vec4(hazed.mul(comes).add(cloud.rgb.mul(SKY_HDR_GAIN)).add(this._sky.least.mul(float(1).sub(comes))), max(scene.a, float(1).sub(comes))) as unknown as THREE.Node;
  }

  override updateBefore(frame: THREE.NodeFrame): boolean | undefined {
    if (this._ended) return false;
    const shared = this._sky.shared(), renderer = frame.renderer as unknown as THREE.WebGPURenderer;
    if (!shared || !renderer) return false;
    if (renderer.xr.isPresenting) {
      if (!toldXr) console.warn("webgpu-clouds: sky.over() draws for one eye at a time and leaves the scene as it is in a headset.");
      toldXr = true;
      this._shown.value = this._empty;
      return undefined;
    }
    const deep = (renderer.backend as unknown as { get(t: THREE.Texture): { texture?: GPUTexture } }).get(this.depthNode.value).texture;
    if (!deep) return false;
    const { reversedDepthBuffer, logarithmicDepthBuffer } = renderer as unknown as Record<string, boolean>;
    this.view ??= new SkyView(shared);
    // (A pass may be told to fill only a part of its picture, and may get another camera.)
    const { x, y, z, w } = (this.depthNode as FromPass).passNode?.renderTarget?.viewport ?? new THREE.Vector4(0, 0, 0, 0);
    const part = z > 0 && w > 0 ? ([x, y, z, w] as const) : undefined, camera = this._camera ?? cameraOf(this.depthNode, this.colorNode);
    const kind = reversedDepthBuffer ? "reversed" : logarithmicDepthBuffer ? "logarithmic" : "usual";
    if (this.view.draw(camera as unknown as ViewCamera, { texture: deep, part, kind })) {
      this.forgetMaps();
      this.external = smoothly(this.view.picture!);
      this.mirrors = this.view.histories.map((map) => smoothly(map));
      if (this.view.shaftsPass?.aTex && this.view.shaftsPass?.bTex) {
        this.shaftAExternal = smoothly(this.view.shaftsPass.aTex);
        this.shaftBExternal = smoothly(this.view.shaftsPass.bTex);
      }
    }
    if (this._haze) {
      const vc = camera as unknown as ViewCamera, p = vc.projectionMatrix.elements, near = vc.near ?? 0.1, far = vc.far ?? 2000;
      if (kind === "logarithmic") this._uDeep.value.set(near, Math.log2(far / near), 2, 0);
      else this._uDeep.value.set(p[10], p[14], kind === "reversed" ? 1 : 0, 0);
      const lens = this.view.lens;
      this._uAhead.value.copy(this.view.ahead);
      this._uRight.value.copy(this.view.right);
      this._uUp.value.copy(this.view.up);
      this._uLens.value.set(1 / lens[0], 1 / lens[1], lens[2], lens[3]);
      const me = vc.matrixWorld.elements;
      const eyeY = Math.max(0, me[13] + shared.shift[1]);
      this._uEye.value.set(me[12] + shared.shift[0], eyeY, me[14] + shared.shift[2]);
      const aloft = smooth(300, 1500, (eyeY * 1800) / shared.extra[KIND_AT]);
      this._uHaze.value.set(shared.extra[AT.haze], aloft, shared.extra[AT.shafts], this._hazeFrom);
      this._uUnderFade.value = Math.max(shared.extra[AT.duskW], shared.extra[AT.moonShare]);
      this._shaftA.value = (this.shaftAExternal as unknown as THREE.Texture) ?? this._one;
      this._uShaftSize.value.set(this.view.shaftsPass?.width ?? 1, this.view.shaftsPass?.height ?? 1);
    }
    this._shown.value = this.external!;
    this._sky.drawn(this);
    return undefined;
  }

  override dispose() {
    if (this._ended) return;
    this._ended = true;
    this._shown.value = this._empty;
    this._shaftA.value = this._one;
    this.view?.dispose();
    this.forgetMaps();
    this.view = null;
    this._empty.dispose();
    this._one.dispose();
    this._sky.ended(this);
    super.dispose();
  }
  private forgetMaps() {
    this.external?.dispose();
    this.shaftAExternal?.dispose();
    this.shaftBExternal?.dispose();
    for (const m of this.mirrors) m.dispose();
    this.external = this.shaftAExternal = this.shaftBExternal = null;
    this.mirrors = [];
  }
}

/** A map of our own as three.js reads one, between its dots. */
export function smoothly(map: GPUTexture, wrap: THREE.Wrapping = THREE.ClampToEdgeWrapping): THREE.ExternalTexture {
  const t = new THREE.ExternalTexture(map);
  t.wrapS = t.wrapT = wrap;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}

/** The camera a pass was drawn with. */
export function cameraOf(...nodes: unknown[]): THREE.Camera {
  for (const node of nodes) {
    const camera = (node as FromPass | undefined)?.passNode?.camera ?? ((node as THREE.Camera | undefined)?.isCamera ? (node as THREE.Camera) : null);
    if ((camera as THREE.OrthographicCamera | null)?.isOrthographicCamera) throw new Error("webgpu-clouds: over() needs a perspective camera: an orthographic one has no eye to look from.");
    if (camera) return camera;
  }
  throw new Error("webgpu-clouds: over() needs the camera the scene was drawn with: over(color, depth, { camera }). (It finds it by itself where color or depth come from a pass().)");
}
