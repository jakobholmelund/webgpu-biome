import * as THREE from "three/webgpu";
import { asin, atan, cameraPosition, clamp, float, mix, normalize, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { BAKE_NOISE_3D_WGSL } from "../forms/noise.ts";
import { LAYER_PLUMES_WGSL } from "../forms/plumes.ts";
import { LAYER_WEATHER_WGSL } from "../forms/towers.ts";
import { BANK_LEVELS, BANK_SIZE, bakeCloudBanks, type CloudBillow } from "./banks.ts";
import { bakeDomesMap } from "../forms/domesMap.ts";
import { LAYER_MARCH_WGSL } from "./march.ts";
import { computeSunDirection } from "../air/sun.ts";
import { says, wayOf } from "../says.ts";

// WebGPU flag values, also usable by hosts without ambient WebGPU globals.
const GPUBufferUsage = { COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
const GPUTextureUsage = { TEXTURE_BINDING: 4, STORAGE_BINDING: 8, COPY_DST: 2 };

export interface CloudLayerFrame {
  /** Seconds. The clouds drift and change with it. */
  time: number;
  /** Direction toward the sun: `[x, y, z]`, `Vector3`, or `{ elevation, azimuth }` in degrees. */
  sun: readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number } | { readonly elevation: number; readonly azimuth: number };
  /** Wind direction and speed up there: `from` in degrees from +x towards +z (default 245), `speed` in m/s (default 14); or a `Vector3(toX, toZ, speed)`. */
  wind?: { readonly from?: number; readonly speed?: number } | THREE.Vector3;
  /** How cloudy it is, 0 to 1 (default 0.4). */
  coverage?: number;
}

export interface CloudLayerOptions {
  /** WebGPU device. Optional when `renderer` is supplied. */
  device?: GPUDevice;
  /** Three.js WebGPU renderer (used to obtain `device` when `device` is omitted). */
  renderer?: THREE.WebGPURenderer;
  /**
   * - "towers" (or "banks", default): banks cut out of a slab of noise, tall and quick.
   * - "domes": fair-weather clouds with a flat base and a round top, large and small, that change slowly.
   */
  form?: "towers" | "banks" | "domes";
  /** Centre of the directional cache in world metres. */
  origin: readonly [number,number,number];
  /** Side of the receiver map in metres. */
  extent?: number;
  /** Offset into the weather volume in metres. */
  offset?: readonly [number,number];
  /** Optional sculpted banks inside the procedural cloud layer. */
  billows?: readonly CloudBillow[];
  /** Radius around the origin where the banks replace the natural weather. */
  clearing?: number;
  compact?: boolean;
}

export function createCloudLayer(options: CloudLayerOptions) {
  const {origin,extent = 3072,offset = [0,0],compact} = options;
  const form: "towers" | "domes" = options.form === "domes" ? "domes" : "towers";
  const device = options.device ?? (options.renderer?.backend as unknown as { device?: GPUDevice } | undefined)?.device;
  if (!device) throw says.noWebgpu();
  const width = compact ? 1536 : 2560, rows = width/4;
  const side = 128, height = rows+side;
  const buffers: GPUBuffer[] = [], textures: GPUTexture[] = [];
  const buffer = (label:string,size:number,usage:number) => {
    const result = device.createBuffer({label,size,usage:usage|GPUBufferUsage.COPY_DST});
    buffers.push(result);
    return result;
  };
  const image = (label:string,w:number,h=w,depth=1,format:GPUTextureFormat="rgba8unorm") => {
    const gpu = device.createTexture({ label, format, size:[w,h,depth], dimension:depth>1?"3d":"2d",
      usage:(format==="r8unorm" ? GPUTextureUsage.COPY_DST : GPUTextureUsage.STORAGE_BINDING)|GPUTextureUsage.TEXTURE_BINDING });
    textures.push(gpu);
    return gpu;
  };
  const frame = buffer("cloud weather",80,GPUBufferUsage.UNIFORM);
  const ground = buffer("cloud receivers",side*side*4,GPUBufferUsage.STORAGE);
  const atlas = image("cloud light and ground transmission",width,height);
  const shape = image("cloud lobes",96,96,96).createView();
  const detail = image("cloud erosion",48,48,48).createView();
  // The domes' map takes some sixty small passes, once: it is made here, and not in the first frame.
  const hills = form==="domes" ? device.createCommandEncoder({label:"cloud hills"}) : null;
  const map = hills && bakeDomesMap(device,hills);
  if (hills && map) {
    device.queue.submit([hills.finish()]);
    for (const t of map.scratch) t.destroy();
    textures.push(map.map);
  }
  const weather = (map?.map ?? image("cloud weather cells",256)).createView();
  const banks = options.billows?.length ? options.billows : null;
  const mask = banks
    ? image("cloud banks",BANK_SIZE,BANK_SIZE,BANK_LEVELS,"r8unorm")
    : image("empty cloud banks",2,2,2,"r8unorm");
  if (banks) device.queue.writeTexture({texture:mask},bakeCloudBanks(banks),
    {bytesPerRow:BANK_SIZE,rowsPerImage:BANK_SIZE},[BANK_SIZE,BANK_SIZE,BANK_LEVELS]);
  // (Only the towers have warm air rising through them.)
  const fluids = map ? [] : [0,1].map(i=>image("thermal plume "+i,32,32,32,"rgba16float").createView());
  const wrap = device.createSampler({addressModeU:"repeat",addressModeV:"repeat",addressModeW:"repeat",
    minFilter:"linear",magFilter:"linear"});
  const ext = new THREE.ExternalTexture(atlas);
  ext.generateMipmaps = false;
  ext.wrapS = THREE.RepeatWrapping;
  ext.minFilter = ext.magFilter = THREE.LinearFilter;
  const module = (label:string,code:string) => device.createShaderModule({label,code});
  const noise = module("Tripmosphere Perlin-Worley",BAKE_NOISE_3D_WGSL);
  const plumes = map ? null : module("Tripmosphere thermal plumes",LAYER_PLUMES_WGSL);
  const march = module("Cumulus",LAYER_MARCH_WGSL[form]);
  const kernel = (shader:GPUShaderModule,entryPoint:string,...sets:(GPUBindingResource|null)[][]) => {
    const pipeline = device.createComputePipeline({label:entryPoint,layout:"auto",compute:{module:shader,entryPoint}});
    const groups = sets.map(resources=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:resources.flatMap((resource,binding)=>resource?[{binding,resource}]:[])}));
    return (pass:GPUComputePassEncoder, x:number, y=x, z=1, read=0) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,groups[read]);
      pass.dispatchWorkgroups(x,y,z);
    };
  };
  const shapeBake = kernel(noise,"bakeShape3D",[shape]);
  const detailBake = kernel(noise,"bakeDetail3D",[detail]);
  const weatherBake = map ? null : kernel(module("Cloud cover",LAYER_WEATHER_WGSL),"bakeWeather2D",[weather]);
  const seed = plumes && kernel(plumes,"initFluid3D",[null,null,shape,wrap,fluids[0]]);
  const evolve = plumes && kernel(plumes,"advectPlumes3D",...fluids.map((src,i)=>[{buffer:frame},src,shape,wrap,fluids[1-i]]));
  const views = (plumes ? fluids : [null]).map(src=>[{buffer:frame},weather,shape,detail,src,wrap,atlas.createView(),mask.createView()]);
  const sky = kernel(march,"sky",...views);
  const shadow = kernel(march,"shadow",...views.map(set=>[...set,{buffer:ground}]));
  const anchor = vec3(...origin);
  // Direction relative to the moving layer, for paint and other detail.
  const travel = uniform(new THREE.Vector3());
  const weatherDirection = (direction:THREE.Node<"vec3">) => normalize(direction.add(
    cameraPosition.sub(anchor).sub(travel).mul(direction.y.max(0).div(2700))));
  const sample = (direction:THREE.Node<"vec3">) => {
    const read = (ray:THREE.Node<"vec3">) => {
      const u = atan(ray.z,ray.x).mul(1/(2*Math.PI)).add(0.5);
      const v = asin(clamp(ray.y,0,1)).mul(2/Math.PI*rows);
      return texture(ext,vec2(u,clamp(v,0.5,rows-0.5).div(height))).level(float(0));
    };
    // Use the inverse distance of visible cloud to reproject small camera translations.
    const approximate = direction.y.max(0).div(2700);
    const hit = read(normalize(direction.add(cameraPosition.sub(anchor).mul(approximate))));
    const distanceInv = mix(approximate,hit.a.div(1500),smoothstep(0.25,0.90,hit.r).mul(0.62));
    return read(normalize(direction.add(cameraPosition.sub(anchor).mul(distanceInv))));
  };
  const transmission = (xz:THREE.Node<"vec2">) => {
    const uv = xz.sub(anchor.xz).div(extent).add(0.5);
    const px = clamp(uv.mul(side),0.5,side-0.5).add(vec2(0,rows));
    const value = texture(ext,px.div(vec2(width,height))).level(float(0)).r;
    const edge = uv.sub(0.5).abs();
    return mix(value,float(1),smoothstep(0.45,0.5,edge.x.max(edge.y)));
  };
  let started = false, disposed = false, read = 0, phase = 0;
  let time = 0, last = NaN, dx = 0, dz = 0, plumeTime = 0;
  const data = new Float32Array(20);
  data[16] = Math.max(0, options.clearing ?? 0);
  data[17] = banks ? 1 : 0;
  data.set([...origin,extent],8);
  data.set(offset,14);
  const step = (tSec:number,sun:THREE.Vector3,wind:THREE.Vector3,cover:number) => {
      if (disposed || tSec===last) return;
      const dt = Number.isFinite(last) ? Math.max(0,Math.min(0.15,tSec-last)) : 0;
      last=tSec;
      time+=dt;
      // Integrated travel keeps clouds continuous when a weather report changes.
      dx+=wind.x*wind.z*dt;
      dz+=wind.y*wind.z*dt;
      travel.value.set(dx,0,dz);
      const stride = started ? 4 : 1;
      data.set([time,time-plumeTime,phase,stride,sun.x,sun.y,sun.z,cover]);
      data[12]=dx; data[13]=dz;
      device.queue.writeBuffer(frame,0,data);
      const encoder = device.createCommandEncoder({label:"cumulus update"});
      const pass = encoder.beginComputePass();
      if (!started) {
        shapeBake(pass,24,24,24);
        detailBake(pass,12,12,12);
        weatherBake?.(pass,32);
        seed?.(pass,8,8,8);
      } else if (evolve && time-plumeTime >= 0.075) {
        evolve(pass,8,8,8,read);
        plumeTime=time;
        read=1-read;
      }
      sky(pass,Math.ceil(width/(8*stride)),Math.ceil(rows/(8*stride)),1,read);
      if (phase%4===0) shadow(pass,side/8,side/8,1,read);
      pass.end();
      device.queue.submit([encoder.finish()]);
      phase = (phase+1)%16;
      started=true;
    };
  const scratchSun = new THREE.Vector3(), scratchWind = new THREE.Vector3();
  function update(frame: CloudLayerFrame): void;
  function update(tSec: number, sun: THREE.Vector3, wind: THREE.Vector3, cover: number): void;
  function update(first: number | CloudLayerFrame, sun?: THREE.Vector3, wind?: THREE.Vector3, cover?: number): void {
    if (typeof first === "number") { step(first, sun!, wind!, cover!); return; }
    const s = first.sun;
    const sunArr = typeof s === "object" && s !== null && !Array.isArray(s) && "elevation" in s && "azimuth" in s
      ? computeSunDirection(s.elevation, s.azimuth)
      : wayOf(s, "sun");
    scratchSun.set(sunArr[0], sunArr[1], sunArr[2]);
    const w = first.wind;
    if (w && typeof (w as THREE.Vector3).isVector3 === "boolean" && (w as THREE.Vector3).isVector3) {
      scratchWind.copy(w as THREE.Vector3);
    } else {
      const fromRad = (((w as { from?: number } | undefined)?.from ?? 245) * Math.PI) / 180;
      const speed = (w as { speed?: number } | undefined)?.speed ?? 14;
      scratchWind.set(-Math.cos(fromRad), -Math.sin(fromRad), speed);
    }
    step(first.time, scratchSun, scratchWind, first.coverage ?? 0.4);
  }
  return {
    sample, transmission, weatherDirection,
    setTerrain(heightAt: (x:number,z:number)=>number) {
      const map = new Float32Array(side*side);
      for (let j=0;j<side;j++) for (let i=0;i<side;i++) {
        map[j*side+i] = heightAt(origin[0]+((i+0.5)/side-0.5)*extent,origin[2]+((j+0.5)/side-0.5)*extent);
      }
      device.queue.writeBuffer(ground,0,map);
    },
    update,
    dispose() {
      if (disposed) return;
      disposed=true;
      ext.dispose();
      for (const tex of textures) tex.destroy();
      for (const buf of buffers) buf.destroy();
    },
  };
}
export type CloudLayer = ReturnType<typeof createCloudLayer>;
