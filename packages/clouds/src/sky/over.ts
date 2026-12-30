// One eye's clouds round one eye's scene (`anywhere: true`): its textures, its two passes, and the node that puts them over what was drawn.

import * as THREE from "three/webgpu";
import { float, max, texture, uv, vec4 } from "three/tsl";
import { EXTRA_LONG, KIND_AT } from "../forms/kind.ts";
import { GPU_BUF, GPU_STAGE, GPU_TEX } from "../gpu.ts";
import { DOMES_ANYWHERE_WGSL, DOMES_GATHER_WGSL } from "./anywhere.ts";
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
  /** Which text the frame's rays need, and which a change of weather will need. */
  text: SkyText; coming: readonly SkyText[];
  timed(pass: string): { timestampWrites: GPURenderPassTimestampWrites } | undefined;
  /** Accounts, so that the sky can say what it holds and give all of it back. */
  textures: GPUTexture[]; buffers: GPUBuffer[];
}

const smooth = (a: number, b: number, v: number) => THREE.MathUtils.smoothstep(v, a, b);

function pipesFor(shared: SkyShared, samples: 1 | 4) {
  const had = shared.pipes.get(samples);
  if (had) return had;
  const { device } = shared, F = GPU_STAGE.FRAGMENT;
  const buffer = (binding: number) => ({ binding, visibility: F, buffer: { type: "uniform" as const } }), sampler = (binding: number) => ({ binding, visibility: F, sampler: { type: "filtering" as const } });
  const map = (binding: number, viewDimension: "2d" | "3d" = "2d") => ({ binding, visibility: F, texture: { sampleType: "float" as const, viewDimension } });
  const depth = (binding: number) => ({ binding, visibility: F, texture: { sampleType: "depth" as const, multisampled: samples > 1 } });
  const pipe = (label: string, bound: GPUBindGroupLayout, formats: GPUTextureFormat[]) => {
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bound] });
    return (module: GPUShaderModule): GPURenderPipelineDescriptor => ({ label, layout, vertex: { module, entryPoint: "vsMain" }, fragment: { module, entryPoint: "fsMain", targets: formats.map((format) => ({ format })) }, primitive: { topology: "triangle-list" } });
  };
  const marchLayout = device.createBindGroupLayout({ entries: [buffer(0), buffer(1), map(2, "3d"), map(3, "3d"), map(4, "3d"), map(5), map(6), map(7), sampler(9), sampler(10), sampler(11), buffer(12), map(13), depth(14), map(15, "3d"), map(16), map(17, "3d")] });
  const gatherLayout = device.createBindGroupLayout({ entries: [buffer(0), buffer(1), map(2), map(3), sampler(4), map(5), map(6), map(7), depth(8), sampler(9), buffer(12)] });
  const gather = pipe("clouds anywhere, gathered", gatherLayout, ["rgba16float", "rgba16float", "rg16float"]);
  const made = {
    march: new Variants(device, DOMES_ANYWHERE_WGSL(samples), pipe("clouds anywhere, rays", marchLayout, ["rgba16float", "rgba16float"])), marchLayout,
    gather: device.createRenderPipeline(gather(device.createShaderModule({ label: "clouds anywhere, gathered", code: DOMES_GATHER_WGSL(samples) }))),
  };
  shared.pipes.set(samples, made);
  return made;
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
    const { device, maps } = this.shared, { width, height } = depth, samples = depth.sampleCount > 1 ? 4 : 1, pipes = pipesFor(this.shared, samples);
    const anew = !this.picture || this.picture.width !== width || this.picture.height !== height;
    if (anew) {
      this.drop();
      const size = [width, height], half = [Math.ceil(width / 2), Math.ceil(height / 2)];
      const make = (label: string, format: GPUTextureFormat, size: number[]) => { const t = device.createTexture({ label, size, format, usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING }); this.textures.push(t); this.shared.textures.push(t); return t; };
      this.fresh = make("clouds, rays", "rgba16float", half);
      this.picture = make("clouds, picture", "rgba16float", size);
      this.views = { fresh: this.fresh.createView(), far: make("clouds, far", "rgba16float", half).createView(), picture: this.picture.createView() };
      this.histories = [0, 1].map((i) => make(`clouds, history ${i}`, "rgba16float", size));
      this.kept = [0, 1].map((i) => ({ history: this.histories[i].createView(), age: make(`clouds, age ${i}`, "rg16float", size).createView() }));
      this.frames = 0;
      this.then = null;
    }
    if (anew || depth !== this.depth || maps !== this.maps) {
      this.depth = depth;
      this.maps = maps;
      const deep = depth.createView({ aspect: "depth-only" }), [uni, extra, eye] = this.buffers.map((b) => ({ buffer: b })), views = this.views!;
      const group = (layout: GPUBindGroupLayout, all: Record<number, GPUBindingResource>) => device.createBindGroup({ layout, entries: Object.entries(all).map(([binding, resource]) => ({ binding: Number(binding), resource })) });
      this.groups = {
        march: group(pipes.marchLayout, { 0: uni, 1: extra, 2: maps[2], 3: maps[3], 4: maps[4], 5: maps[5], 6: maps[6], 7: maps[7], 9: maps[9], 10: maps[10], 11: maps[11], 12: eye, 13: maps[13], 14: deep, 15: maps[15], 16: maps[16], 17: maps[17] }),
        // (By the picture it reads.)
        gather: this.kept.map((from) => group(pipes.gather.getBindGroupLayout(0), { 0: uni, 1: extra, 2: views.fresh, 3: from.history, 4: maps[10], 5: maps[7], 6: views.far, 7: from.age, 8: deep, 9: maps[11], 12: eye })),
      };
    }
    return anew;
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

    const march = pipes.march.pick(shared.text, shared.coming, leapt, now.calm !== undefined);
    uni.set(shared.uni); extra.set(shared.extra);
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
    const pass = (name: string, pipe: GPURenderPipeline, group: GPUBindGroup, targets: GPUTextureView[]) => {
      const draws = enc.beginRenderPass({ ...shared.timed(name), colorAttachments: targets.map((view) => ({ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } })) });
      draws.setPipeline(pipe); draws.setBindGroup(0, group); draws.draw(3); draws.end();
    };
    pass("clouds", march, this.groups!.march, [views.fresh, views.far]);
    pass("gathering", pipes.gather, this.groups!.gather[from], [to.history, views.picture, to.age]);
    device.queue.submit([enc.finish()]);
    this.was = { ahead: ahead.toArray(), right: right.toArray(), up: up.toArray(), lens };
    this.frames++;
    this.latest = 1 - from;
    return anew;
  }

  private forget<T extends { destroy(): void }>(things: T[], all: T[]) { for (const t of things) { const i = all.indexOf(t); if (i >= 0) all.splice(i, 1); t.destroy(); } }
  private drop() { this.forget(this.textures, this.shared.textures); this.textures = []; this.picture = this.fresh = null; this.groups = null; }
  dispose() { this.drop(); this.forget(this.buffers, this.shared.buffers); this.buffers.length = 0; }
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
}

type FromPass = { passNode?: { camera?: THREE.Camera; renderTarget?: THREE.RenderTarget } };
let toldXr = false;

/** What `sky.over()` gives: the scene with the clouds before, round and behind it. */
export class SkyOver extends THREE.Node<"vec4"> {
  view: SkyView | null = null;
  /** `view`'s picture for three.js. */
  external: THREE.ExternalTexture | null = null;
  /** The clouds as they are gathered, for what mirrors the sky: also those a tree hides from the eye. */
  mirrors: THREE.ExternalTexture[] = [];
  private readonly _empty: THREE.DataTexture;
  private readonly _shown: THREE.TextureNode;
  private readonly _sky: SkyForNodes;
  private readonly _camera: THREE.Camera | null;
  private _ended = false;
  readonly colorNode: THREE.Node<"vec4">;
  readonly depthNode: THREE.TextureNode;

  constructor(sky: SkyForNodes, color: THREE.Node<"vec4">, depth: THREE.TextureNode, camera: THREE.Camera | null) {
    super("vec4");
    this._sky = sky;
    this._camera = camera;
    this.colorNode = color;
    this.depthNode = depth;
    // (Once a frame, however many passes ask for it: a second time would be another moment.)
    this.updateBeforeType = THREE.NodeUpdateType.FRAME;
    this._empty = new THREE.DataTexture(new Uint16Array([0, 0, 0, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this._empty.minFilter = this._empty.magFilter = THREE.LinearFilter;
    this._empty.needsUpdate = true;
    this._shown = texture(this._empty);
  }

  override setup(builder: THREE.NodeBuilder) {
    // (Built first, so that the scene's pass has been drawn when this one's turn comes.)
    (this.depthNode as unknown as { build(b: THREE.NodeBuilder): void }).build(builder);
    (this.colorNode as unknown as { build(b: THREE.NodeBuilder): void }).build(builder);
    const cloud = this._shown.sample(uv()).level(float(0)), scene = this.colorNode as unknown as THREE.Node<"vec4">, comes = cloud.a;
    return vec4(scene.rgb.mul(comes).add(cloud.rgb.mul(SKY_HDR_GAIN)).add(this._sky.least.mul(float(1).sub(comes))), max(scene.a, float(1).sub(comes))) as unknown as THREE.Node;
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
    if (this.view.draw(camera as unknown as ViewCamera, { texture: deep, part, kind: reversedDepthBuffer ? "reversed" : logarithmicDepthBuffer ? "logarithmic" : "usual" })) {
      this.forgetMaps();
      this.external = smoothly(this.view.picture!);
      this.mirrors = this.view.histories.map((map) => smoothly(map));
    }
    this._shown.value = this.external!;
    this._sky.drawn(this);
    return undefined;
  }

  override dispose() {
    if (this._ended) return;
    this._ended = true;
    this._shown.value = this._empty;
    this.view?.dispose();
    this.forgetMaps();
    this.view = null;
    this._empty.dispose();
    this._sky.ended(this);
    super.dispose();
  }
  private forgetMaps() { this.external?.dispose(); for (const m of this.mirrors) m.dispose(); this.external = null; this.mirrors = []; }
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
