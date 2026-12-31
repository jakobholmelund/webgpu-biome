// Carries the gathered clouds, picture and age across a resize or quality change without dropping history or flashing dark.

import { GPU_BUF, GPU_STAGE } from "../gpu.ts";

/** Fullscreen triangle that resamples old history & picture with Catmull-Rom (scaled by eyeRatio) and caps age to 4. */
export const carryWgsl = (ageRg: boolean) => /* wgsl */ `
struct CarryAsk { oldSize: vec2<f32>, eyeRatio: f32, pad: f32 };
@group(0) @binding(0) var<uniform> ask: CarryAsk;
@group(0) @binding(1) var linClampSampler: sampler;
@group(0) @binding(2) var oldHistoryTex: texture_2d<f32>;
@group(0) @binding(3) var oldPictureTex: texture_2d<f32>;
@group(0) @binding(4) var oldAgeTex: texture_2d<f32>;

struct VSOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, };
@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

fn catmull(tex: texture_2d<f32>, uv: vec2<f32>, size: vec2<f32>) -> vec4<f32> {
  let at = uv * size;
  let mid = floor(at - 0.5) + 0.5;
  let f = at - mid;
  let w0 = -0.5 * f * (1.0 - f) * (1.0 - f);
  let w1 = 1.0 + f * f * (1.5 * f - 2.5);
  let w3 = -0.5 * f * f * (1.0 - f);
  let w2 = 1.0 - w0 - w1 - w3;
  let w12 = w1 + w2;
  let a = (mid - 1.0) / size;
  let b = (mid + w2 / w12) / size;
  let c = (mid + 2.0) / size;
  let sum = textureSampleLevel(tex, linClampSampler, b, 0.0) * (w12.x * w12.y)
    + textureSampleLevel(tex, linClampSampler, vec2<f32>(a.x, b.y), 0.0) * (w0.x * w12.y)
    + textureSampleLevel(tex, linClampSampler, vec2<f32>(c.x, b.y), 0.0) * (w3.x * w12.y)
    + textureSampleLevel(tex, linClampSampler, vec2<f32>(b.x, a.y), 0.0) * (w12.x * w0.y)
    + textureSampleLevel(tex, linClampSampler, vec2<f32>(b.x, c.y), 0.0) * (w12.x * w3.y);
  let den = w12.x * w12.y + (w0.x + w3.x) * w12.y + w12.x * (w0.y + w3.y);
  return max(sum / max(den, 1e-5), vec4<f32>(0.0));
}

struct Out {
  @location(0) history: vec4<f32>,
  @location(1) picture: vec4<f32>,
  @location(2) age: ${ageRg ? "vec2<f32>" : "f32"},
};

@fragment
fn fsMain(in: VSOut) -> Out {
  let uv = clamp(in.uv, vec2<f32>(0.0), vec2<f32>(1.0));
  let h = catmull(oldHistoryTex, uv, ask.oldSize);
  let p = catmull(oldPictureTex, uv, ask.oldSize);
  let oldPx = clamp(vec2<i32>(floor(uv * ask.oldSize)), vec2<i32>(0), vec2<i32>(ask.oldSize) - 1);
  let a = textureLoad(oldAgeTex, oldPx, 0);
  let ratio = select(1.0, ask.eyeRatio, ask.eyeRatio > 0.0);
  return Out(
    vec4<f32>(h.rgb * ratio, clamp(h.a, 0.0, 1.0)),
    vec4<f32>(p.rgb * ratio, clamp(p.a, 0.0, 1.0)),
    ${ageRg ? "vec2<f32>(min(a.x, 4.0), a.y)" : "min(a.x, 4.0)"},
  );
}
`;

export class CarryPass {
  private readonly device: GPUDevice;
  private readonly sampler: GPUSampler;
  private readonly ageRg: boolean;
  private readonly bgl: GPUBindGroupLayout;
  private readonly askBuf: GPUBuffer;
  private readonly askF32 = new Float32Array(4);
  private pipe: GPURenderPipeline | null = null;
  private pending: Promise<GPURenderPipeline | null> | null = null;

  constructor(device: GPUDevice, sampler: GPUSampler, ageRg: boolean, buffers: GPUBuffer[]) {
    this.device = device;
    this.sampler = sampler;
    this.ageRg = ageRg;
    const F = GPU_STAGE.FRAGMENT;
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F, buffer: { type: "uniform" } },
        { binding: 1, visibility: F, sampler: { type: "filtering" } },
        { binding: 2, visibility: F, texture: { sampleType: "float" } },
        { binding: 3, visibility: F, texture: { sampleType: "float" } },
        { binding: 4, visibility: F, texture: { sampleType: "float" } },
      ],
    });
    this.askBuf = device.createBuffer({ label: "clouds, carry ask", size: 16, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
    buffers.push(this.askBuf);
  }

  private descriptor(): GPURenderPipelineDescriptor {
    const mod = this.device.createShaderModule({ label: "clouds, carry", code: carryWgsl(this.ageRg) });
    return {
      label: "clouds, carry",
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bgl] }),
      vertex: { module: mod, entryPoint: "vsMain" },
      fragment: { module: mod, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rgba16float" }, { format: this.ageRg ? "rg16float" : "r16float" }] },
      primitive: { topology: "triangle-list" },
    };
  }

  async prepare(): Promise<void> {
    if (this.pipe) return;
    if (!this.pending) {
      this.pending = typeof this.device.createRenderPipelineAsync === "function"
        ? this.device.createRenderPipelineAsync(this.descriptor()).then((p) => (this.pipe = p), () => null)
        : Promise.resolve((this.pipe = this.device.createRenderPipeline(this.descriptor())));
    }
    await this.pending;
  }

  /** Copies old history/picture/age into new targets. Returns true if carried, false if pipeline was not ready. */
  run(
    enc: GPUCommandEncoder,
    src: { width: number; height: number; history: GPUTextureView; picture: GPUTextureView; age: GPUTextureView },
    dst: { history: GPUTextureView; picture: GPUTextureView; age: GPUTextureView },
    eyeRatio = 1,
  ): boolean {
    if (!this.pipe) {
      if (typeof this.device.createRenderPipelineAsync === "function") { void this.prepare(); return false; }
      this.pipe = this.device.createRenderPipeline(this.descriptor());
    }
    this.askF32.set([src.width, src.height, eyeRatio, 0]);
    this.device.queue.writeBuffer(this.askBuf, 0, this.askF32.buffer);
    const bg = this.device.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: this.askBuf } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: src.history },
        { binding: 3, resource: src.picture },
        { binding: 4, resource: src.age },
      ],
    });
    const pass = enc.beginRenderPass({
      colorAttachments: [dst.history, dst.picture, dst.age].map((view) => ({ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } })),
    });
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
    return true;
  }
}
