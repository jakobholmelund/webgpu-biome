import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three/webgpu";
import { bakeCloudBanks, BANK_LEVELS, BANK_SIZE } from "../src/clouds/banks.ts";
import { createCloudLayer } from "../src/index.ts";

test("bank lobes share a bounded field and clip at the weather volume", () => {
  const a = [0,3275,0,900,850] as const;
  const b = [700,3200,100,580,580] as const;
  const data = bakeCloudBanks([a,b]);
  assert.deepEqual(data,bakeCloudBanks([a,b]));
  const centre = (BANK_LEVELS/2*BANK_SIZE+BANK_SIZE/2)*BANK_SIZE+BANK_SIZE/2;
  assert.equal(data[centre],255);
  assert.ok(data[centre+5]>0);
  assert.equal(data[centre+30],0);
  assert.ok(bakeCloudBanks([[20000,2450,0,300,150]]).every(v=>v===0));
  assert.throws(()=>bakeCloudBanks([[0,0,0,-1,0]]),RangeError);
});

test("full first bake, interleaved updates, integrated wind, terrain upload and disposal", () => {
  const resources = new Set<object>();
  const frames: number[][] = [];
  const passes: string[] = [];
  let receivers: Float32Array | undefined;
  const resource = ({label}:{label:string}) => {
    const r = {label,createView:()=>({}),destroy:()=>assert.ok(resources.delete(r))};
    resources.add(r);
    return r;
  };
  const device = {
    createTexture:resource, createBuffer:resource,
    createSampler:()=>({}),createBindGroup:()=>({}),createShaderModule:()=>({}),
    createComputePipeline:({compute}:{compute:{entryPoint:string}})=>({entryPoint:compute.entryPoint,getBindGroupLayout:()=>({})}),
    createCommandEncoder:()=>({
      beginComputePass:()=>({
        setPipeline:(p:{entryPoint:string})=>passes.push(p.entryPoint),
        setBindGroup(){},dispatchWorkgroups(){},end(){},
      }),finish(){},
    }),
    queue:{ submit(){}, writeBuffer(b:{label:string},_offset:number,data:Float32Array) {
      if (b.label==="cloud receivers") receivers=data;
      else frames.push(Array.from(data));
    }},
  } as unknown as GPUDevice;
  const layer = createCloudLayer({device, origin:[100,50,130],extent:256,compact:true});
  layer.setTerrain((x,z)=>x+z);
  assert.equal(receivers?.[0],-24);
  assert.equal(receivers?.at(-1),484);
  const sun = new Vector3(-0.8,0.6,0);
  const wind = new Vector3(1,0,4);
  layer.update(1,sun,wind,0.25);
  assert.deepEqual(passes,["bakeShape3D","bakeDetail3D","bakeWeather2D","initFluid3D","sky","shadow"]);
  layer.update(1,sun,wind,0.25);
  assert.equal(frames.length,1);
  assert.equal(frames[0][3],1);
  for(let i=1;i<=16;i++) layer.update(1+i/16,sun,wind,0.25);
  assert.equal(new Set(frames.slice(1).map(v=>v[2])).size,16);
  assert.equal(frames[16][12],4);
  assert.ok(passes.includes("advectPlumes3D"));
  wind.set(0,1,2);
  layer.update(2.125,sun,wind,0.25);
  assert.deepEqual(frames[17].slice(12,14),[4,0.25]);
  layer.dispose();
  layer.dispose();
  layer.update(3,sun,wind,0.25);
  assert.equal(frames.length,18);
  assert.equal(resources.size,0);
});
