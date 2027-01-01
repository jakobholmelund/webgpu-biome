// Where hills and woods stand before the sky no clouds need be drawn: found in the depth of the scene as it was last drawn.
//
// Sky that comes out from behind a tree has to be there at once. So a tile of 16 dots counts as hidden only when neither it nor any beside it
// has shown sky for 16 frames; and it is not left alone but drawn every sixteenth frame, and keeps its light in between.

import type * as THREE from "three/webgpu";
import { GPU_BUF, GPU_TEX } from "../gpu.ts";

export const TILE = 16, FRAMES = 16;

export const hiddenWgsl = (many: boolean) => /* wgsl */ `
/** tiles: how many there are. part: which dots of each to look at this time, 0 to 1. empty: the depth where nothing stands. picture: its size in dots, of which the last tiles may have only some. */
struct Ask { tiles: vec2<u32>, part: vec2<f32>, empty: f32, frame: u32, picture: vec2<f32>, };
@group(0) @binding(0) var<uniform> ask: Ask;
@group(0) @binding(1) var<storage, read_write> seen: array<u32>;
@group(0) @binding(2) var depth: ${many ? "texture_depth_multisampled_2d" : "texture_depth_2d"};
@group(0) @binding(3) var hidden: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn look(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= ask.tiles)) { return; }
  let size = vec2<f32>(textureDimensions(depth));
  let one = size * ${TILE}.0 / ask.picture;
  for (var i = 0; i < 64; i++) {
    let at = (vec2<f32>(id.xy) + (vec2<f32>(f32(i % 8), f32(i / 8)) + ask.part) / 8.0) * one;
    if (textureLoad(depth, vec2<i32>(min(at, size - 1.0)), 0) == ask.empty) { seen[id.y * ask.tiles.x + id.x] = ask.frame; return; }
  }
}

@compute @workgroup_size(8, 8, 1)
fn mark(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= ask.tiles)) { return; }
  var last = 0u;
  for (var i = 0; i < 9; i++) {
    let at = vec2<u32>(clamp(vec2<i32>(id.xy) + vec2<i32>(i % 3 - 1, i / 3 - 1), vec2<i32>(0), vec2<i32>(ask.tiles) - 1));
    last = max(last, seen[at.y * ask.tiles.x + at.x]);
  }
  // (Every tile has its own turn in sixteen: else they would all be dear in the same frame.)
  let turn = (id.x * 7u + id.y * 3u + ask.frame) % ${FRAMES}u == 0u;
  textureStore(hidden, id.xy, vec4<f32>(select(0.0, 1.0, last + ${FRAMES}u < ask.frame && !turn)));
}
`;

export class Hidden {
  /** 1 where a tile is hidden. One dot, 0, until there is a depth. */
  view: GPUTextureView;
  private readonly none: GPUTexture;
  private readonly ask: GPUBuffer;
  private readonly pipes = new Map<boolean, GPUComputePipeline[]>();
  private readonly building = new Map<boolean, Promise<void>>();
  private map: GPUTexture | null = null;
  private seen: GPUBuffer | null = null;
  private groups: { of: GPUTexture; two: GPUBindGroup[] } | null = null;
  private tiles = [0, 0];
  private picture = [1, 1];
  private frame = 0;

  private readonly device: GPUDevice;

  constructor(device: GPUDevice) {
    this.device = device;
    this.none = device.createTexture({ label: "clouds, nothing hidden", size: [1, 1], format: "rgba8unorm", usage: GPU_TEX.TEXTURE_BINDING });
    this.ask = device.createBuffer({ label: "clouds, hidden ask", size: 32, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
    this.view = this.none.createView();
  }

  /** For a picture of this size. */
  size(width: number, height: number) {
    this.map?.destroy();
    this.seen?.destroy();
    this.picture = [width, height];
    this.tiles = [Math.ceil(width / TILE), Math.ceil(height / TILE)];
    this.map = this.device.createTexture({ label: "clouds, hidden", size: this.tiles, format: "rgba8unorm", usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.STORAGE_BINDING });
    this.seen = this.device.createBuffer({ label: "clouds, sky last seen", size: this.tiles[0] * this.tiles[1] * 4, usage: GPU_BUF.STORAGE | GPU_BUF.COPY_DST });
    this.view = this.map.createView();
    this.groups = null;
    this.frame = 0;
  }

  private descriptors(many: boolean) {
    const module = this.device.createShaderModule({ label: "clouds, hidden", code: hiddenWgsl(many) });
    const entries = [
      { binding: 0, visibility: 4, buffer: { type: "uniform" as const } },
      { binding: 1, visibility: 4, buffer: { type: "storage" as const } },
      { binding: 2, visibility: 4, texture: { sampleType: "depth" as const, multisampled: many } },
      { binding: 3, visibility: 4, storageTexture: { access: "write-only" as const, format: "rgba8unorm" as const } },
    ];
    const layout = this.device.createPipelineLayout({ bindGroupLayouts: [this.device.createBindGroupLayout({ entries })] });
    return (["look", "mark"] as const).map((entryPoint) => ({ label: `clouds, hidden ${entryPoint}`, layout, compute: { module, entryPoint } }));
  }

  /** Builds both single-sample and multisampled pipelines asynchronously so depth hiding never stalls a frame. */
  async prepare(): Promise<void> {
    await Promise.all([false, true].map((many) => this.prepareKind(many)));
  }

  private prepareKind(many: boolean): Promise<void> {
    if (this.pipes.has(many)) return Promise.resolve();
    const existing = this.building.get(many);
    if (existing) return existing;
    const descs = this.descriptors(many);
    const job = typeof this.device.createComputePipelineAsync === "function"
      ? Promise.all(descs.map((d) => this.device.createComputePipelineAsync(d))).then((built) => { this.pipes.set(many, built); }, () => {})
      : Promise.resolve().then(() => { this.pipes.set(many, descs.map((d) => this.device.createComputePipeline(d))); });
    this.building.set(many, job);
    return job;
  }

  /** Looks where the sky is. Says whether the map may be gone by: not before it has looked for long enough. */
  update(renderer: THREE.WebGPURenderer, enc: GPUCommandEncoder, timed: (pass: string) => object | undefined, depth: THREE.Texture | undefined): boolean {
    const has = renderer.backend as unknown as { has(t: object): boolean; get(t: object): { texture?: GPUTexture } };
    const drawn = depth && has.has(depth) ? has.get(depth).texture : undefined;
    if (!drawn || !this.map || !this.seen) { this.frame = 0; return false; }
    const many = drawn.sampleCount > 1;
    if (!this.pipes.has(many)) {
      if (typeof this.device.createComputePipelineAsync === "function") {
        void this.prepareKind(many);
        return false;
      }
      this.pipes.set(many, this.descriptors(many).map((d) => this.device.createComputePipeline(d)));
    }
    const pipes = this.pipes.get(many)!;
    if (this.groups?.of !== drawn) {
      const entries = [{ buffer: this.ask }, { buffer: this.seen }, drawn.createView({ aspect: "depth-only" }), this.map.createView()].map((resource, binding) => ({ binding, resource }));
      this.groups = { of: drawn, two: pipes.map((p) => this.device.createBindGroup({ layout: p.getBindGroupLayout(0), entries })) };
    }
    // (The first count is past sixteen, so that a tile that never showed any sky is hidden, which the buffer has as 0.)
    if (this.frame === 0) { enc.clearBuffer(this.seen); this.frame = FRAMES * 2; }
    const n = ++this.frame, ask = new ArrayBuffer(32), whole = new Uint32Array(ask), parts = new Float32Array(ask);
    whole.set(this.tiles);
    parts.set([(n * 0.7548776662) % 1, (n * 0.5698402910) % 1, (renderer as unknown as { reversedDepthBuffer?: boolean }).reversedDepthBuffer ? 0 : 1], 2);
    whole[5] = n;
    parts.set(this.picture, 6);
    this.device.queue.writeBuffer(this.ask, 0, ask);
    const pass = enc.beginComputePass(timed("hidden") as GPUComputePassDescriptor);
    pipes.forEach((p, i) => { pass.setPipeline(p); pass.setBindGroup(0, this.groups!.two[i]); pass.dispatchWorkgroups(Math.ceil(this.tiles[0] / 8), Math.ceil(this.tiles[1] / 8), 1); });
    pass.end();
    return n > FRAMES * 3;
  }

  get counts() { return { buffers: 1 + (this.seen ? 1 : 0), textures: 1 + (this.map ? 1 : 0) }; }

  dispose() { for (const t of [this.none, this.map, this.seen, this.ask]) t?.destroy(); this.map = this.seen = this.groups = null; }
}
