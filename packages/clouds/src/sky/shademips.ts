// 9-level mip chain (256x256 down to 1x1) of the land shadow map for crepuscular light shafts.
// Dots of the shadow map stand still in the air and 512 is a power of two, so mip levels do not swim as eye and wind move.
// Level 0 = 32 m/dot near, 192 m/dot far; level 8 (1x1) = overall mean cloud shade across the sky.

import { GPU_STAGE, GPU_TEX } from "../gpu.ts";

export const SHADE_MIPS_SIZE = 256;
export const SHADE_MIPS_LEVELS = 9;

export const SHADE_MIPS_WGSL = /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn downsample(@builtin(global_invocation_id) id: vec3<u32>) {
  let dstDims = textureDimensions(dstTex);
  if (any(id.xy >= dstDims)) { return; }
  let srcDims = vec2<i32>(textureDimensions(srcTex));
  let base = vec2<i32>(id.xy) * 2;
  let a = textureLoad(srcTex, clamp(base, vec2<i32>(0), srcDims - 1), 0);
  let b = textureLoad(srcTex, clamp(base + vec2<i32>(1, 0), vec2<i32>(0), srcDims - 1), 0);
  let c = textureLoad(srcTex, clamp(base + vec2<i32>(0, 1), vec2<i32>(0), srcDims - 1), 0);
  let d = textureLoad(srcTex, clamp(base + vec2<i32>(1, 1), vec2<i32>(0), srcDims - 1), 0);
  textureStore(dstTex, id.xy, (a + b + c + d) * 0.25);
}
`;

export class ShadeMips {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  private readonly device: GPUDevice;
  private readonly bgl: GPUBindGroupLayout;
  private readonly levelViews: GPUTextureView[];
  private pipe: GPUComputePipeline | null = null;
  private pending: Promise<GPUComputePipeline | null> | null = null;
  private srcRef: GPUTexture | null = null;
  private groups: GPUBindGroup[] = [];

  constructor(device: GPUDevice, textures: GPUTexture[]) {
    this.device = device;
    this.texture = device.createTexture({
      label: "clouds, shadow mips",
      size: [SHADE_MIPS_SIZE, SHADE_MIPS_SIZE],
      mipLevelCount: SHADE_MIPS_LEVELS,
      format: "rgba16float",
      usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.STORAGE_BINDING,
    });
    textures.push(this.texture);
    this.view = this.texture.createView();
    this.levelViews = Array.from({ length: SHADE_MIPS_LEVELS }, (_, level) =>
      this.texture.createView({ baseMipLevel: level, mipLevelCount: 1 }),
    );
    this.bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float" } },
        { binding: 1, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float" } },
      ],
    });
  }

  private descriptor(): GPUComputePipelineDescriptor {
    const module = this.device.createShaderModule({ label: "clouds, shadow mips", code: SHADE_MIPS_WGSL });
    return {
      label: "clouds, shadow mips",
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bgl] }),
      compute: { module, entryPoint: "downsample" },
    };
  }

  async prepare(): Promise<void> {
    if (this.pipe) return;
    if (!this.pending) {
      this.pending = typeof this.device.createComputePipelineAsync === "function"
        ? this.device.createComputePipelineAsync(this.descriptor()).then((p) => (this.pipe = p), () => null)
        : Promise.resolve((this.pipe = this.device.createComputePipeline(this.descriptor())));
    }
    await this.pending;
  }

  /** Rebuilds all 9 mip levels from `shownTex` (512x512). Call whenever `landShade` finishes a cycle or leaps. */
  update(enc: GPUCommandEncoder, shownTex: GPUTexture, timed?: (pass: string) => object | undefined): void {
    if (!this.pipe) {
      if (typeof this.device.createComputePipelineAsync === "function") {
        void this.prepare();
        return;
      }
      this.pipe = this.device.createComputePipeline(this.descriptor());
    }
    if (this.srcRef !== shownTex) {
      this.srcRef = shownTex;
      const srcView = shownTex.createView({ baseMipLevel: 0, mipLevelCount: 1 });
      this.groups = Array.from({ length: SHADE_MIPS_LEVELS }, (_, level) =>
        this.device.createBindGroup({
          layout: this.bgl,
          entries: [
            { binding: 0, resource: level === 0 ? srcView : this.levelViews[level - 1] },
            { binding: 1, resource: this.levelViews[level] },
          ],
        }),
      );
    }
    const pass = enc.beginComputePass(timed?.("shadow, mips") as GPUComputePassDescriptor | undefined);
    pass.setPipeline(this.pipe);
    for (let level = 0; level < SHADE_MIPS_LEVELS; level++) {
      const size = SHADE_MIPS_SIZE >> level;
      pass.setBindGroup(0, this.groups[level]);
      pass.dispatchWorkgroups(Math.max(1, Math.ceil(size / 8)), Math.max(1, Math.ceil(size / 8)), 1);
    }
    pass.end();
  }
}
