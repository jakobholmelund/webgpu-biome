// For the tests: a graphics card made of nothing.

import assert from "node:assert/strict";

/** A graphics card that keeps account and draws nothing. */
export function card() {
  const resources = new Set<object>();
  const frames: number[][] = [];
  const passes: string[] = [];
  const ground: { receivers?: Float32Array } = {};
  const resource = ({label,size}:{label:string;size?:number|number[]}) => {
    const [width,height] = Array.isArray(size) ? size : [];
    const r = {label,width,height,createView:()=>({}),destroy:()=>assert.ok(resources.delete(r))};
    resources.add(r);
    return r;
  };
  const device = {
    createTexture:resource, createBuffer:resource,
    createSampler:()=>({}),createBindGroup:()=>({}),createShaderModule:()=>({}),createBindGroupLayout:()=>({}),createPipelineLayout:()=>({}),
    createComputePipeline:({compute}:{compute:{entryPoint:string}})=>({entryPoint:compute.entryPoint,getBindGroupLayout:()=>({})}),
    createRenderPipeline:({fragment}:{fragment:{entryPoint:string}})=>({entryPoint:fragment.entryPoint,getBindGroupLayout:()=>({})}),
    createCommandEncoder:()=>({
      beginRenderPass:()=>({setPipeline(){},setBindGroup(){},draw(){},end(){}}),
      beginComputePass:()=>({
        setPipeline:(p:{entryPoint:string})=>passes.push(p.entryPoint),
        setBindGroup(){},dispatchWorkgroups(){},end(){},
      }),copyTextureToTexture(){},copyBufferToTexture(){},clearBuffer(){},finish(){},
    }),
    queue:{ submit(){}, writeTexture(){}, writeBuffer(b:{label:string},_offset:number,data:Float32Array) {
      if (b.label==="cloud receivers") ground.receivers=data;
      else frames.push(data instanceof ArrayBuffer ? Array.from(new Float32Array(data)) : Array.from(data));
    }},
  } as unknown as GPUDevice;
  /** A renderer on it: what three.js knows of a texture is a texture of this card. */
  const own = new Map<object, object>();
  const backend = { device, has: (t: object) => own.has(t), get: (t: object) => own.get(t) ?? {} };
  const renderer = { backend, initTexture: (t: object) => void own.set(t, { texture: { sampleCount: 1, createView: () => ({}) } }) };
  return { device, resources, frames, passes, ground, renderer };
}
