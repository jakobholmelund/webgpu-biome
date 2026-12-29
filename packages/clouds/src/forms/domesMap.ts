import { GPU_TEX } from "../gpu.ts";
import { BAKE_DOMES_2D_WGSL, FILL_DOMES_2D_WGSL, ROUND_DOMES_2D_WGSL } from "./domes.ts";

const SIDE = 512, GROUPS = SIDE / 8;
/** Texels (some 50 m each) that a horn is worn down over, and turns until every dip is filled: after 50 nothing moves any more. */
const REACH = 7, TURNS = 50;

/**
 * The domes' map of the weather, made once: hills, then the horns on them taken down, then the closed dips filled. (A hill of 0.25 is a
 * whole cloud: in the 256 steps of a common texture its flanks would be terraces.) `scratch` may go once the encoder is handed in.
 */
export function bakeDomesMap(device: GPUDevice, enc: GPUCommandEncoder): { map: GPUTexture; scratch: GPUTexture[] } {
  const image = (label: string, more: number) => device.createTexture({ label, size: [SIDE, SIDE], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING | more });
  const map = image("cloud hills", GPU_TEX.COPY_DST), scratch = [0, 1].map((i) => image(`cloud hills, turn ${i}`, GPU_TEX.COPY_SRC));
  const land = map.createView(), views = scratch.map((t) => t.createView());
  const steps = (code: string, ...names: string[]) => {
    const module = device.createShaderModule({ code });
    return names.map((entryPoint) => {
      const pipeline = device.createComputePipeline({ label: entryPoint, layout: "auto", compute: { module, entryPoint } }), layout = pipeline.getBindGroupLayout(0);
      return (pass: GPUComputePassEncoder, ...to: GPUTextureView[]) => {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({ layout, entries: to.map((resource, binding) => ({ binding, resource })) }));
        pass.dispatchWorkgroups(GROUPS, GROUPS, 1);
      };
    });
  };
  const [bake] = steps(BAKE_DOMES_2D_WGSL, "bakeDomes2D"), [lower, widen, cap] = steps(ROUND_DOMES_2D_WGSL, "lower", "widen", "cap"), [raise, settle] = steps(FILL_DOMES_2D_WGSL, "raise", "settle");
  const keep = () => enc.copyTextureToTexture({ texture: scratch[0] }, { texture: map }, [SIDE, SIDE]);

  let pass = enc.beginComputePass();
  bake(pass, land);
  for (let turn = 0; turn < REACH * 2; turn++) (turn < REACH ? lower : widen)(pass, views[turn % 2], turn ? views[1 - (turn % 2)] : land);
  cap(pass, views[0], views[1], land);
  pass.end();
  keep();
  pass = enc.beginComputePass();
  raise(pass, views[0], land);
  for (let turn = 0; turn < TURNS; turn++) settle(pass, views[1 - (turn % 2)], land, views[turn % 2]);
  pass.end();
  keep();
  return { map, scratch };
}
