// The sky for the whole screen: scattered light, clouds marched through and gathered over the frames, and their shadow on the land.
// From Tripmosphere, an earlier project by the same author. Every shader stage keeps to 8 storage buffers and 16 textures.

import * as THREE from "three/webgpu";
import {
  abs,
  add,
  atan,
  clamp,
  div,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  ivec2,
  length,
  max,
  mix,
  mul,
  positionLocal,
  positionWorld,
  renderGroup,
  screenUV,
  select,
  smoothstep,
  sqrt,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type SkyAir, CLEAR_DAY, airKey } from "../air/air.ts";
import { ATMOS_CONSTANTS } from "../air/constants.ts";
import { ATMOS_LUT_WGSL } from "../air/luts.ts";
import { computeSunDirection } from "../air/sun.ts";
import { bakeDomesMap } from "../forms/domesMap.ts";
import { DOMES_LEAN, TOWERS_LEAN, leanOf } from "../forms/form.ts";
import { type CloudWeather, type Weather, type WeatherNow, createWeather } from "../weather/weather.ts";
import type { WeatherName } from "../weather/named.ts";
import { type FlashEvent, FlashLimiter, activeFlashAt, flashesBetween } from "../weather/flashes.ts";
import { FLASH_AT, createRainQuery } from "./rain.ts";
import { type CloudKind, EXTRA_LONG, FAIR, FAIR_ICE, GREY_AT, type IceSheet, KIND_AT, type MiddleSheet, NO_SHEET, ROWS_AT, SWELLS_AT, swellsOf, deepOf, liddedOf, greyNumbers, kindApart, kindNumbers, sheetNumbers } from "../forms/kind.ts";
import { type StormPlace, Storms } from "../forms/solids.ts";
import { Heaps } from "../forms/heaps.ts";
import { BAKE_NOISE_3D_WGSL } from "../forms/noise.ts";
import { BAKE_WEATHER_2D_WGSL } from "../forms/towers.ts";
import { GPU_BUF, GPU_STAGE, GPU_TEX } from "../gpu.ts";
import { clampRange } from "../num.ts";
import { CLOUD_RAYMARCH_WGSL, DOMES_RAYMARCH_WGSL, DOMES_RESOLVE_WGSL, TEMPORAL_RESOLVE_WGSL, getBayerOffset2x2 } from "./march.ts";
import { createBackground } from "./background.ts";
import { LEAST_BLUE, LEAST_GREY, SKY_HDR_GAIN } from "./measure.ts";
import { Hidden } from "./hidden.ts";
import { createLandShade } from "./landshade.ts";
import { createStormShade } from "./stormshade.ts";
import { type SkyMoment, SkyOver, type SkyShared, cameraOf, since, smoothly } from "./over.ts";
import { FLUID_PLUME_3D_WGSL } from "../forms/plumes.ts";
import { BEER_SHADOW_MAP_WGSL, FILTER_BEER_SHADOW_WGSL, computeBeerShadowBasis } from "./shadow.ts";
import { type SkyText, Variants, textFor } from "./variants.ts";
import { SUN_WAY_WGSL, WAY_SIZE, sunWayFor, sunWayMiddle } from "./sunway.ts";

type Vec3 = THREE.Node<"vec3">;

export { SKY_HDR_GAIN };
/** Metres a second, up there. */
const WIND = 14;
const NONE: readonly WeatherNow[] = [];

export interface VolumetricSkyOptions {
  /**
   * - "domes" (default): fair-weather clouds with a flat base and a round top, large and small, that change slowly.
   * - "towers": banks cut out of a slab of noise, tall and quick.
   */
  form?: "domes" | "towers";
  /** Steps along a ray through the clouds, 28 to 128 (default 64, with `anywhere` 96). Fewer cost less, and show grain at the clouds' edges. */
  steps?: number;
  /** Of the towers: wears away the small lumps between the banks, 0 (default: all of them stay) to 1. */
  tidy?: number;
  /**
   * For an eye that goes up among the clouds and over them, and for clouds round what stands in the scene (default: false, for an eye that
   * stays under them all). `mesh` is then only what is behind the clouds; they are put over the finished scene by `over`. Of the domes.
   */
  anywhere?: boolean;
}

/** What the sky is like at one frame. All but the time may be left out. */
export interface VolumetricSkyFrame {
  /** Seconds. The clouds drift and change with it. */
  time: number;
  /** Towards the sun (unit length). Without it, where the air has it (`sunElevationDeg`, `sunAzimuthDeg`). */
  sun?: readonly [number, number, number];
  /** Default `CLEAR_DAY`. */
  air?: SkyAir;
  /**
   * How cloudy it is, 0.05 to 0.95 (default 0.45). It is no share of the sky: of the domes 0.2 gives a few small ones, 0.5 covers a fifth
   * of the sky, 0.7 half of it, and from 0.8 on it is closed.
   */
  coverage?: number;
  /** Of the domes: the colour of the land round about (linear, 0 to 1), which lights them from below. With `anywhere` also that of the plain that `mesh` has under the horizon. The air's `groundAlbedo` where it is left out. */
  land?: readonly [number, number, number];
  /** Of the domes: how much of the sun they get, 1 (default) as much as the blue behind them is drawn with. More makes them glare, less gives them more form. */
  cloudLight?: number;
  /**
   * Of the domes: the weather. One that can change (`createWeather`) is asked for its numbers at `time`; a name or an object of your own stands
   * still, and another one in its place is a cut. What else the frame says about the clouds and the wind goes before it.
   */
  weather?: Weather | WeatherName | CloudWeather;
  /** Of the domes: what kind of cloud. */
  kind?: CloudKind;
  /** The thin sheets over them, for the domes: halfway up, and of ice. */
  middle?: MiddleSheet;
  ice?: IceSheet;
  /** Thunderclouds, 4 at most: where (metres, as the camera's place), how large (1), how far grown (0 to 1), and which `shape` (any number; without it the place says that). */
  storms?: readonly StormPlace[];
  /** Of the domes: lightning brightness and rate, 0 (off) to 1 (default). */
  flashes?: number;
  /** Of the domes: called when a deterministic lightning flash begins during normal playback (never dropped by the visual limiter; silent on pause, rewind, or leaps over 1 s). */
  onFlash?: (flash: FlashEvent) => void;
  /** How thick they are, about 1. */
  density?: number;
  /** Of the towers: 0 flat to 1 tall; how far their tops spread, 0 to 1; how torn their edges are, 0 to 1. */
  tall?: number;
  anvil?: number;
  torn?: number;
  /** Where the wind comes from, up there: degrees from +x towards +z. */
  windAngleDeg?: number;
  /** How fast it blows, metres a second (default 14). */
  windSpeed?: number;
  /** Another number, other clouds. */
  seed?: number;
  /** Where the eye is, in metres: x, height over the sea, z. Default: where the camera is. */
  eye?: readonly [number, number, number];
  /** How much of the sun still reaches the clouds, 1 (default) to 0: after it has set. Of the domes. */
  sunOnClouds?: number;
  /**
   * The scene's depth as it was last drawn, for the camera and the whole canvas (what `pass(scene, camera).getTexture("depth")` gives). Of the
   * domes, and not with `anywhere`: where hills and woods hide the sky, its clouds are then drawn only now and then, which is less work.
   * What the sky is seen through, a window say, must leave no depth (`depthWrite: false`).
   */
  depth?: THREE.Texture;
  /** Steps along a ray for this frame, in place of the sky's own. */
  steps?: number;
  /** Not with `anywhere`, where the clouds are as large as the scene they stand in. The height in dots of the sky's picture, where it need not be the canvas's: clouds are soft, and a smaller one costs less by its square. */
  pictureHeight?: number;
}

/** The picture of the sky as it was last drawn, and the eye it was drawn for. (With `anywhere` it is the clouds alone, of the first `over`: their light, and in its fourth number what comes through them.) */
export interface VolumetricSkyPicture {
  readonly hdrTex: THREE.Texture;
  readonly active: boolean;
  readonly forward: readonly [number, number, number];
  readonly right: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly tanHalfFov: number;
  readonly aspect: number;
  readonly coverage: number;
  readonly windOffsetXZ: readonly [number, number];
}

export interface VolumetricSky {
  /** Draws the sky behind everything else. Add it to the scene. */
  readonly mesh: THREE.Mesh;
  /** What `transmission` reads. Of the towers: the clouds seen from the sun, r depth of their front in km, g density, b optical depth, a thickness in km. (Of the domes its layout may change: ask `transmission`.) */
  readonly shadowMap: THREE.Texture;
  /** The light of the air alone in every direction (what `sampleSkyViewLutTsl` reads), and how much of the sun's comes through it. */
  readonly skyView: THREE.Texture;
  readonly transmittance: THREE.Texture;
  /**
   * For a material: how much of the sun comes through the clouds to a place, 0 to 1. All of it farther than some 20 km from the eye. The place is told
   * as `eye` is: where that is not the camera's own (and the sky not made with `anywhere`), add what lies between the two.
   */
  transmission(position: Vec3): THREE.Node<"float">;
  /**
   * For a material: how hard it rains at a place (0 to 1), matching the GPU rain curtains and `weather.rainAt`. Zero on `"towers"`.
   * The place is told as `eye` is: with `anywhere` it follows `eye` automatically.
   */
  rain(position: Vec3): THREE.Node<"float">;
  /**
   * The same on everything at once: from now on this light, the scene's sun, comes through the clouds to whatever it lights, with no change to
   * any material. Its own shadows stay as they are, and its colour and strength may change. Call it before the first frame is drawn with that
   * light: three.js looks only once. So another sky needs another light; after `dispose` this one shines as it did without clouds.
   */
  shade<L extends THREE.DirectionalLight>(light: L): L;
  /** For water, or a fog: the sky's colour in a direction, with its clouds where the eye sees them and open sky elsewhere. */
  color(direction: Vec3): Vec3;
  /** The same without any clouds: for a haze seen from high up, where the clouds stand beside the eye and not over the horizon. */
  air(direction: Vec3): Vec3;
  picture(): VolumetricSkyPicture;
  /**
   * With `anywhere`: the scene with the clouds before, round and behind what stands in it, for a `RenderPipeline`: the first step
   * after the scene's pass, in linear light, before bloom, anti-aliasing and tone mapping.
   * `color` and `depth` are what a `pass(scene, camera)` gives; `mesh` belongs in that scene. Each call is an eye of its own, with a
   * picture that grows clearer over its frames: call it once for each camera, and `dispose()` of what you no longer show.
   */
  over(color: THREE.Node<"vec4">, depth: THREE.TextureNode, options?: { /** What the scene was drawn with. Default: the camera of the pass that `depth` comes from. */ camera?: THREE.PerspectiveCamera }): SkyOver;
  /** Once a frame, before the scene is drawn. */
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, frame: VolumetricSkyFrame): void;
  gpuCounts(): { buffers: number; textures: number };
  dispose(): void;
}

/** The light of the air alone in a direction, from `skyView`, in the measure of `mesh` (which adds a little blue everywhere; `color` has it too). */
export function sampleSkyViewLutTsl(
  skyTexNode: THREE.TextureNode,
  dirNode: THREE.Node<"vec3">,
  /** Of the table's 108 rows only those from the first to the second. */
  rows?: readonly [THREE.Node<"float">, THREE.Node<"float">],
): THREE.Node<"vec3"> {
  const azim = atan(dirNode.x, dirNode.z);
  const u = fract(add(div(azim, float(Math.PI * 2)), float(0.5)));
  const horiz = max(float(1e-5), length(vec2(dirNode.x, dirNode.z)));
  const elev = atan(dirNode.y, horiz);
  const signE = select(elev.greaterThanEqual(float(0)), float(1), float(-1));
  const vRaw = add(float(0.5), mul(mul(float(0.5), signE), sqrt(div(abs(elev), float(Math.PI * 0.5)))));
  const at = rows ? (clamp(vRaw, rows[0].div(107), rows[1].div(107)) as unknown as typeof vRaw) : vRaw;
  const v = clamp(add(mul(at, float(107 / 108)), float(0.5 / 108)), float(0.005), float(0.995));
  const rawRgb = skyTexNode.sample(vec2(u, v)).level(float(0)).rgb;
  return mul(rawRgb, float(SKY_HDR_GAIN));
}

/** What only this package's own tools see of a sky: its numbers and maps on the graphics card, and a clock for its passes. */
export interface SkyInsides {
  readonly device: GPUDevice;
  readonly domes: boolean;
  /** As the shader that sends rays through the clouds has them, by number. */
  bindings(): Record<number, GPUBindingResource>;
  /** The picture as it was last drawn. */
  picture(): GPUTexture;
  /** What this frame's rays found: half as wide and high, a quarter of the picture's dots. */
  fresh(): GPUTexture;
  /** Of a sky for an eye anywhere: what its views share. */
  shared?: SkyShared;
  /** Asked before each pass, with its name: when to write down the time. */
  clock?: (pass: string) => { querySet: GPUQuerySet; beginningOfPassWriteIndex: number; endOfPassWriteIndex: number } | undefined;
}
/** Which sky a light has its shadow from. */
const shaded = new WeakMap<THREE.Light, VolumetricSky>();

/** Filled in with a sky's first `update`. */
export const insidesOf = new WeakMap<VolumetricSky, SkyInsides>();

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _drawSize = new THREE.Vector2();
const _eye = new THREE.Vector3();

type BackendAccess = {
  device?: GPUDevice;
};

/** A sky with clouds for the whole screen. It draws with the renderer's own device, from the first `update` on. */
export function createVolumetricSky(options: VolumetricSkyOptions = {}): VolumetricSky {
  const domes = options.form !== "towers", anywhere = options.anywhere === true;
  if (anywhere && !domes) throw new Error('webgpu-clouds: anywhere is for form "domes".');
  const placeholderHdr = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderHdr.minFilter = THREE.NearestFilter;
  placeholderHdr.magFilter = THREE.NearestFilter;
  placeholderHdr.generateMipmaps = false;
  placeholderHdr.needsUpdate = true;

  const placeholderReflHdr = new THREE.DataTexture(new Uint16Array([0, 0, 0, 15360]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  placeholderReflHdr.minFilter = THREE.LinearFilter;
  placeholderReflHdr.magFilter = THREE.LinearFilter;
  placeholderReflHdr.wrapS = THREE.ClampToEdgeWrapping;
  placeholderReflHdr.wrapT = THREE.ClampToEdgeWrapping;
  placeholderReflHdr.generateMipmaps = false;
  placeholderReflHdr.needsUpdate = true;

  const uSkySize = uniform(new THREE.Vector2(1, 1));
  const uSkyGain = uniform(SKY_HDR_GAIN);

  const skyGeo = new THREE.BufferGeometry();
  skyGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  skyGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);


  let disposed = false;
  let initialized = false;
  let initFailed = false;
  let device: GPUDevice | null = null;

  // GPU resource handles for clean tracking and disposal
  const buffers: GPUBuffer[] = [];
  const textures: GPUTexture[] = [];
  let uniformBuf: GPUBuffer | null = null;
  let extraBuf: GPUBuffer | null = null;
  let linWrapSampler: GPUSampler | null = null;
  let linClampSampler: GPUSampler | null = null;
  let skyViewSampler: GPUSampler | null = null;

  let shapeTex: GPUTexture | null = null;
  let detailTex: GPUTexture | null = null;
  let weatherTex: GPUTexture | null = null;
  let fluidTex: [GPUTexture, GPUTexture] | null = null;
  let transTex: GPUTexture | null = null;
  let multiTex: GPUTexture | null = null;
  let skyViewGpuTex: GPUTexture | null = null;
  /** The domes' way to a low sun: made, and where it lies. */
  let sunWay: { pipe: GPUComputePipeline; group: GPUBindGroup; groupFor(heap: GPUTextureView): GPUBindGroup } | null = null;
  let wayMade: { at: ReturnType<typeof sunWayFor>; key: string; from: [number, number] } | null = null;

  let currTex: GPUTexture | null = null;
  let historyTex: [GPUTexture, GPUTexture] | null = null;
  let currView: GPUTextureView | null = null;
  /** How far off what the rays found is, and of how many rays a dot of the gathered picture is made. */
  let farTex: GPUTexture | null = null;
  let farView: GPUTextureView | null = null;
  let ageTex: [GPUTexture, GPUTexture] | null = null;
  let ageViews: [GPUTextureView, GPUTextureView] | null = null;
  let historyViews: [GPUTextureView, GPUTextureView] | null = null;
  let pictureTex: GPUTexture | null = null;
  let pictureView: GPUTextureView | null = null;

  let fluidAdvectPipe: GPUComputePipeline | null = null;
  let fluidAdvectBgs: GPUBindGroup[] = [];
  let transPipe: GPUComputePipeline | null = null;
  let transBg: GPUBindGroup | null = null;
  let multiPipe: GPUComputePipeline | null = null;
  let multiBg: GPUBindGroup | null = null;
  let skyLutPipe: GPUComputePipeline | null = null;
  let skyLutBg: GPUBindGroup | null = null;
  let bsmPipe: GPUComputePipeline | null = null;
  let bsmBgs: GPUBindGroup[] = [];
  let bsmFilterPipe: GPUComputePipeline | null = null;
  let bsmFilterBg: GPUBindGroup | null = null;
  let rayPipe: GPURenderPipeline | null = null;
  let rayPipes: Variants | null = null;
  let text: SkyText = "fair";
  /** What a change of weather still needs of texts and shapes, from the moment it is known. */
  let coming: { of: readonly WeatherNow[]; texts: readonly SkyText[]; heaps: boolean } = { of: [], texts: [], heaps: false };
  let rayEntries: GPUBindGroupEntry[][] = [];
  let rayBgs: GPUBindGroup[] = [];
  let hidden: Hidden | null = null;
  /** The shapes of the towers and the storms, from the first frame on that has any. */
  let heaps: Heaps | null = null;
  let rayBgl: GPUBindGroupLayout | null = null;
  let taaPipe: GPURenderPipeline | null = null;
  let taaBgl: GPUBindGroupLayout | null = null;
  let taaBgs: [GPUBindGroup, GPUBindGroup] | null = null;

  // Of a sky for an eye anywhere: the light of the sky over the ground, which is what lights the clouds however high the eye is.
  let groundViewTex: GPUTexture | null = null;
  let groundBuf: GPUBuffer | null = null;
  let groundBg: GPUBindGroup | null = null;
  let groundExternal: THREE.ExternalTexture | null = null;
  let weatherExternal: THREE.ExternalTexture | null = null;
  let shared: SkyShared | null = null;
  let lastHeightKey = "";
  const overs = new Set<SkyOver>();

  let skyExternal: THREE.ExternalTexture | null = null;
  let transExternal: THREE.ExternalTexture | null = null;
  /** The same picture twice: dot by dot for the screen, smoothly for a mirror. */
  let screenExternal: THREE.ExternalTexture | null = null;
  let mirrorExternal: THREE.ExternalTexture | null = null;
  let activeReflHdrTex: THREE.Texture = placeholderReflHdr;
  let reflActive = false;
  let lastCoverage = 0.5;
  let lastWindOffX = 0;
  let lastWindOffZ = 0;
  let curBasis = {
    forward: [0, 0, -1] as [number, number, number],
    right: [1, 0, 0] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    tanHalfFov: 0.65,
    aspect: 1.77,
  };

  const skyViewOutTex = standIn();
  const transOutTex = standIn();
  // (Two maps that begin as the same one stay the same one in a shader of three.js.)
  const groundOutTex = standIn(), weatherOutTex = standIn();

  let fullW = 0;
  let fullH = 0;
  let halfW = 0;
  let halfH = 0;
  let frameIndex = 0;
  let pingIdx = 0;
  let fluidReadIdx = 0;
  let fluidSliceStart = 0;
  let lutBaked = false;
  let lastMediumKey = "";
  let prevBasis = { forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], tanHalfFov: 0.65, aspect: 1.77 };

  /** How far the wind has carried the clouds, metres. Added up, or a wind that turns would swing the whole sky round. */
  const blown = { x: 0, z: 0, at: Number.NaN, toX: 1, toZ: 0, speed: WIND, leanX: 1, leanZ: 0, fibreX: 1, fibreZ: 0 };
  const blow = (t: number, x: number, z: number, speed: number) => {
    // (One frame with a number that is none, from a weather report without a wind, is not to spoil all that come after.)
    if (!Number.isFinite(t)) return;
    if (!Number.isFinite(x)) [x, z] = [blown.toX, blown.toZ];
    if (!Number.isFinite(speed)) speed = blown.speed;
    // (The first frame, whatever its time, is as if the wind had always been so: then a time is a picture.)
    if (Number.isNaN(blown.at)) Object.assign(blown, { x: x * speed * t, z: z * speed * t, leanX: x, leanZ: z, fibreX: x, fibreZ: z });
    else {
      // (Back in time it is the wind of the frame one leaves that is undone.)
      const dt = t - blown.at, [bx, bz, by] = dt < 0 ? [blown.toX, blown.toZ, blown.speed] : [x, z, speed];
      blown.x += bx * by * dt; blown.z += bz * by * dt;
      // (Their tops turn after it, most of the way in twenty minutes.)
      const { leanX, leanZ } = blown, a = Math.atan2(leanX * z - leanZ * x, leanX * x + leanZ * z) * (1 - Math.exp(-Math.abs(dt) / 600));
      blown.leanX = leanX * Math.cos(a) - leanZ * Math.sin(a); blown.leanZ = leanX * Math.sin(a) + leanZ * Math.cos(a);
    }
    blown.at = t; blown.toX = x; blown.toZ = z; blown.speed = speed;
  };

  /** The still weathers, each looked through once. */
  let still: { of: WeatherName | CloudWeather; weather: Weather } | null = null;
  /** The weather of a frame, whether it is going over into another, and what it goes to. */
  const weatherAt = (of: VolumetricSkyFrame["weather"], time: number): { now: WeatherNow; weather: Weather; changes: boolean } | null => {
    if (of === undefined) return null;
    if (!domes) throw new Error('webgpu-clouds: weather is for form "domes".');
    if (typeof of !== "object" || !("at" in of)) {
      if (still?.of !== of) still = { of, weather: createWeather(of) };
      of = still.weather;
    }
    return { now: of.play(time), weather: of, changes: of.changes(time) };
  };

  /** The last frame's, to know what has gone on since. */
  let last: SkyMoment | null = null;

  const uniF32 = new Float32Array(64);
  const extraF32 = new Float32Array(EXTRA_LONG * 4), faces = new Storms();
  const ownSteps = options.steps ?? (anywhere ? 96 : 64);

  const ensureGpuInit = (dev: GPUDevice, renderer: THREE.WebGPURenderer) => {
    if (initialized || initFailed || disposed) return;
    initialized = true;
    device = dev;

    try {
      const shapeMod = dev.createShaderModule({ code: BAKE_NOISE_3D_WGSL });
      const atmosMod = dev.createShaderModule({ code: ATMOS_LUT_WGSL });
      const fluidMod = dev.createShaderModule({ code: FLUID_PLUME_3D_WGSL });
      const taaMod = dev.createShaderModule({ code: domes ? DOMES_RESOLVE_WGSL : TEMPORAL_RESOLVE_WGSL });

      uniformBuf = dev.createBuffer({ label: "sky-uni", size: 256, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
      extraBuf = dev.createBuffer({ label: "sky-extra", size: EXTRA_LONG * 16, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
      buffers.push(uniformBuf, extraBuf);

      linWrapSampler = dev.createSampler({ addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat", magFilter: "linear", minFilter: "linear" });
      linClampSampler = dev.createSampler({ addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge", magFilter: "linear", minFilter: "linear" });
      skyViewSampler = dev.createSampler({ addressModeU: "repeat", addressModeV: "clamp-to-edge", magFilter: "linear", minFilter: "linear" });

      shapeTex = dev.createTexture({ label: "sky-shape", size: [128, 128, 128], dimension: "3d", format: "rgba8unorm", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      detailTex = dev.createTexture({ label: "sky-detail", size: [64, 64, 64], dimension: "3d", format: "rgba8unorm", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      const enc = dev.createCommandEncoder({ label: "sky-init" });
      const hills = domes ? bakeDomesMap(dev, enc) : null;
      weatherTex = hills?.map ?? dev.createTexture({ label: "sky-weather", size: [512, 512], format: "rgba8unorm", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      fluidTex = [
        dev.createTexture({ label: "sky-fluid-0", size: [64, 64, 64], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }),
        dev.createTexture({ label: "sky-fluid-1", size: [64, 64, 64], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }),
      ];
      transTex = dev.createTexture({ label: "sky-trans", size: [256, 64], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      multiTex = dev.createTexture({ label: "sky-multi", size: [32, 32], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      skyViewGpuTex = dev.createTexture({ label: "sky-skyview", size: [192, 108], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      textures.push(shapeTex, detailTex, weatherTex, fluidTex[0], fluidTex[1], transTex, multiTex, skyViewGpuTex);

      const shapeView = shapeTex.createView({ dimension: "3d" });
      const detailView = detailTex.createView({ dimension: "3d" });
      const weatherView = weatherTex.createView();
      let wayView: GPUTextureView | null = null;
      const fluidViews = [fluidTex[0].createView({ dimension: "3d" }), fluidTex[1].createView({ dimension: "3d" })];
      const transView = transTex.createView();
      const multiView = multiTex.createView();
      const skyVView = skyViewGpuTex.createView();
      if (domes) {
        const wayTex = dev.createTexture({ label: "sky-sun-way", size: [...WAY_SIZE], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
        textures.push(wayTex);
        wayView = wayTex.createView();
        const pipe = dev.createComputePipeline({ label: "sky-sun-way", layout: "auto", compute: { module: dev.createShaderModule({ code: SUN_WAY_WGSL }), entryPoint: "walkToSun" } });
        heaps = new Heaps(dev, linWrapSampler, textures, { uni: uniformBuf, extra: extraBuf, buffers });
        const fixed = [{ buffer: uniformBuf! }, { buffer: extraBuf! }, shapeTex.createView(), weatherTex.createView(), linWrapSampler, wayView];
        sunWay = { pipe, groupFor: (heap) => dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [...fixed, heap].map((resource, binding) => ({ binding, resource })) }), group: null as unknown as GPUBindGroup };
        sunWay.group = sunWay.groupFor(heaps.heap);
      }

      skyExternal = new THREE.ExternalTexture(skyViewGpuTex);
      skyExternal.wrapS = THREE.RepeatWrapping;
      skyExternal.wrapT = THREE.ClampToEdgeWrapping;
      skyExternal.minFilter = THREE.LinearFilter;
      skyExternal.magFilter = THREE.LinearFilter;
      skyExternal.generateMipmaps = false;
      transExternal = new THREE.ExternalTexture(transTex);
      transExternal.wrapS = THREE.ClampToEdgeWrapping;
      transExternal.wrapT = THREE.ClampToEdgeWrapping;
      transExternal.minFilter = THREE.LinearFilter;
      transExternal.magFilter = THREE.LinearFilter;
      transExternal.generateMipmaps = false;

      // One-shot startup bake (3D shape/detail + 2D weather + initial fluid plumes)
      const bakeBgl = dev.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "3d" } }],
      });
      const shapePipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }), compute: { module: shapeMod, entryPoint: "bakeShape3D" } });
      const detailPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }), compute: { module: shapeMod, entryPoint: "bakeDetail3D" } });

      const fInitBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } },
        ],
      });
      const fInitPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [fInitBgl] }), compute: { module: fluidMod, entryPoint: "initFluid3D" } });

      for (const [pipe, view, wg] of [
        [shapePipe, shapeView, 32],
        [detailPipe, detailView, 16],
      ] as const) {
        const bg = dev.createBindGroup({ layout: bakeBgl, entries: [{ binding: 0, resource: view }] });
        const p = enc.beginComputePass();
        p.setPipeline(pipe);
        p.setBindGroup(0, bg);
        p.dispatchWorkgroups(wg, wg, wg);
        p.end();
      }
      if (!domes) {
        const pipe = dev.createComputePipeline({ layout: "auto", compute: { module: dev.createShaderModule({ code: BAKE_WEATHER_2D_WGSL }), entryPoint: "bakeWeather2D" } });
        const p = enc.beginComputePass();
        p.setPipeline(pipe);
        p.setBindGroup(0, dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: weatherView }] }));
        p.dispatchWorkgroups(64, 64, 1);
        p.end();
      }
      for (let i = 0; i < 2; i++) {
        const bg = dev.createBindGroup({
          layout: fInitBgl,
          entries: [
            { binding: 3, resource: shapeView },
            { binding: 4, resource: linWrapSampler },
            { binding: 5, resource: fluidViews[i] },
          ],
        });
        const p = enc.beginComputePass();
        p.setPipeline(fInitPipe);
        p.setBindGroup(0, bg);
        p.dispatchWorkgroups(16, 16, 16);
        p.end();
      }
      dev.queue.submit([enc.finish()]);
      for (const t of hills?.scratch ?? []) t.destroy();

      // What runs every frame
      const fAdvBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } },
        ],
      });
      fluidAdvectPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [fAdvBgl] }), compute: { module: fluidMod, entryPoint: "advectPlumes3D" } });
      fluidAdvectBgs = [0, 1].map((ri) =>
        dev.createBindGroup({
          layout: fAdvBgl,
          entries: [
            { binding: 0, resource: { buffer: uniformBuf! } },
            { binding: 1, resource: { buffer: extraBuf! } },
            { binding: 2, resource: fluidViews[ri] },
            { binding: 3, resource: shapeView },
            { binding: 4, resource: linWrapSampler! },
            { binding: 5, resource: fluidViews[1 - ri] },
          ],
        }),
      );

      const tBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      transPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [tBgl] }), compute: { module: atmosMod, entryPoint: "bakeTransmittanceLUT" } });
      transBg = dev.createBindGroup({ layout: tBgl, entries: [{ binding: 1, resource: { buffer: extraBuf } }, { binding: 5, resource: transView }] });

      const mBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      multiPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [mBgl] }), compute: { module: atmosMod, entryPoint: "bakeMultiScatteringLUT" } });
      multiBg = dev.createBindGroup({
        layout: mBgl,
        entries: [
          { binding: 1, resource: { buffer: extraBuf } },
          { binding: 2, resource: linClampSampler },
          { binding: 3, resource: transView },
          { binding: 5, resource: multiView },
        ],
      });

      const sBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      skyLutPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [sBgl] }), compute: { module: atmosMod, entryPoint: "bakeSkyViewLUT" } });
      skyLutBg = dev.createBindGroup({
        layout: sBgl,
        entries: [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: extraBuf } },
          { binding: 2, resource: linClampSampler },
          { binding: 3, resource: transView },
          { binding: 4, resource: multiView },
          { binding: 5, resource: skyVView },
        ],
      });

      if (anywhere) {
        groundViewTex = dev.createTexture({ label: "sky-skyview-ground", size: [192, 108], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
        groundBuf = dev.createBuffer({ label: "sky-extra-ground", size: EXTRA_LONG * 16, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
        textures.push(groundViewTex);
        buffers.push(groundBuf);
        groundBg = dev.createBindGroup({
          layout: sBgl,
          entries: [
            { binding: 0, resource: { buffer: uniformBuf } },
            { binding: 1, resource: { buffer: groundBuf } },
            { binding: 2, resource: linClampSampler },
            { binding: 3, resource: transView },
            { binding: 4, resource: multiView },
            { binding: 5, resource: groundViewTex.createView() },
          ],
        });
        groundExternal = smoothly(groundViewTex, THREE.RepeatWrapping);
        groundExternal.wrapT = THREE.ClampToEdgeWrapping;
        weatherExternal = smoothly(weatherTex, THREE.RepeatWrapping);
      }

      let bsmView: GPUTextureView | null = null;
      if (landShade) landShade.start(renderer, { device: dev, heap: heaps!.heap, stormWay: heaps!.way, shape: shapeView, detail: detailView, weather: weatherView, sampler: linWrapSampler, textures, buffers, timed });
      else {
        const bsmRawTex = dev.createTexture({ label: "sky-bsm-raw", size: [512, 512], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
        textures.push(bsmRawTex);
        const bsmRawView = bsmRawTex.createView();
        renderer.initTexture(towersShade);
        bsmView = (renderer.backend as unknown as { get(t: THREE.Texture): { texture: GPUTexture } }).get(towersShade).texture.createView();
        const bsmBgl = dev.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
            { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
            { binding: 2, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
            { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
            { binding: 4, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
            { binding: 5, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
            { binding: 6, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
          ],
        });
        bsmPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bsmBgl] }), compute: { module: dev.createShaderModule({ code: BEER_SHADOW_MAP_WGSL }), entryPoint: "bakeBeerShadowMap" } });
        bsmBgs = [0, 1].map((ri) =>
          dev.createBindGroup({
            layout: bsmBgl,
            entries: [
              { binding: 0, resource: { buffer: uniformBuf! } },
              { binding: 1, resource: { buffer: extraBuf! } },
              { binding: 2, resource: shapeView },
              { binding: 3, resource: fluidViews[ri] },
              { binding: 4, resource: weatherView },
              { binding: 5, resource: linWrapSampler! },
              { binding: 6, resource: bsmRawView },
            ],
          }),
        );

        const bfBgl = dev.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
            { binding: 1, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
          ],
        });
        bsmFilterPipe = dev.createComputePipeline({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bfBgl] }), compute: { module: dev.createShaderModule({ code: FILTER_BEER_SHADOW_WGSL }), entryPoint: "filterBeerShadowMap" } });
        bsmFilterBg = dev.createBindGroup({ layout: bfBgl, entries: [{ binding: 0, resource: bsmRawView }, { binding: 1, resource: bsmView }] });
      }

      if (anywhere) {
        shared = {
          device: dev, uni: uniF32, extra: extraF32, moment: { eye: [0, 0, 0], blown: [0, 0], seed: 0, clouds: [], light: [], key: "" }, shift: [0, 0, 0], pipes: new Map(), text: "fair", coming: [], timed, textures, buffers,
          maps: { 0: { buffer: uniformBuf }, 1: { buffer: extraBuf }, 2: shapeView, 3: detailView, 4: wayView!, 5: weatherView, 6: transView, 7: skyVView, 9: linWrapSampler, 10: linClampSampler, 11: skyViewSampler, 13: groundViewTex!.createView(), 15: heaps!.heap, 16: heaps!.anvil, 17: heaps!.way },
        };
        return;
      }

      rayBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 3, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 5, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 6, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 7, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 8, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 9, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 10, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 11, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          ...(domes ? [{ binding: 12, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const, viewDimension: "2d" as const } },
          { binding: 15, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const, viewDimension: "3d" as const } },
          { binding: 16, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const, viewDimension: "2d" as const } },
          { binding: 17, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const, viewDimension: "3d" as const } },
          ] : []),
        ],
      });
      const rayLayout = dev.createPipelineLayout({ bindGroupLayouts: [rayBgl] });
      const rays = (module: GPUShaderModule): GPURenderPipelineDescriptor => ({
        layout: rayLayout,
        vertex: { module, entryPoint: "vsMain" },
        fragment: { module, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rg16float" }] },
        primitive: { topology: "triangle-list" },
      });
      if (domes) rayPipes = new Variants(dev, DOMES_RAYMARCH_WGSL, rays);
      else rayPipe = dev.createRenderPipeline(rays(dev.createShaderModule({ code: CLOUD_RAYMARCH_WGSL })));
      rayEntries = [0, 1].map((ri) => [
        { binding: 0, resource: { buffer: uniformBuf! } },
        { binding: 1, resource: { buffer: extraBuf! } },
        { binding: 2, resource: shapeView },
        { binding: 3, resource: detailView },
        { binding: 4, resource: wayView ?? fluidViews[ri] },
        { binding: 5, resource: weatherView },
        { binding: 6, resource: transView },
        { binding: 7, resource: skyVView },
        // (No form reads it.)
        { binding: 8, resource: bsmView ?? transView },
        { binding: 9, resource: linWrapSampler! },
        { binding: 10, resource: linClampSampler! },
        { binding: 11, resource: skyViewSampler! },
        ...(heaps ? [{ binding: 15, resource: heaps.heap }, { binding: 16, resource: heaps.anvil }, { binding: 17, resource: heaps.way }] : []),
      ]);
      if (domes) hidden = new Hidden(dev);

      taaBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPU_STAGE.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 3, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 4, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 5, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 6, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 7, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" } },
          ...(domes ? [
            { binding: 8, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const } },
            { binding: 9, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" as const } },
          ] : []),
        ],
      });
      taaPipe = dev.createRenderPipeline({
        layout: dev.createPipelineLayout({ bindGroupLayouts: [taaBgl] }),
        vertex: { module: taaMod, entryPoint: "vsMain" },
        fragment: { module: taaMod, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rgba16float" }, { format: "r16float" }] },
        primitive: { topology: "triangle-list" },
      });
    } catch (error) {
      initFailed = true;
      console.warn("webgpu-clouds: the sky could not be set up", error);
    }
  };

  const groupRays = () => { rayBgs = rayEntries.map((entries) => device!.createBindGroup({ layout: rayBgl!, entries: hidden ? [...entries, { binding: 12, resource: hidden.view }] : entries })); };
  /** What reads the shapes of towers and storms is told where they are now. */
  const heaped = ({ heap, anvil, way }: Heaps) => {
    sunWay!.group = sunWay!.groupFor(heap);
    landShade!.heaps(heap, way);
    if (shared) shared.maps = { ...shared.maps, 15: heap, 16: anvil, 17: way };
    for (const entries of rayEntries) for (const e of entries) if (e.binding >= 15) e.resource = e.binding === 15 ? heap : e.binding === 16 ? anvil : way;
    if (rayBgs.length) groupRays();
  };
  const ensureRenderTargets = (w: number, h: number) => {
    if (!device || !taaBgl || !linClampSampler) return;
    if (currTex && fullW === w && fullH === h) return;

    const killTex = (t: GPUTexture | null) => {
      if (!t) return;
      const idx = textures.indexOf(t);
      if (idx >= 0) textures.splice(idx, 1);
      t.destroy();
    };
    killTex(currTex);
    killTex(farTex);
    ageTex?.forEach(killTex);
    if (historyTex) {
      killTex(historyTex[0]);
      killTex(historyTex[1]);
    }
    killTex(pictureTex);
    screenExternal?.dispose();
    mirrorExternal?.dispose();
    activeReflHdrTex = placeholderReflHdr;
    reflActive = false;

    fullW = Math.max(320, Math.round(w));
    fullH = Math.max(200, Math.round(h));
    halfW = Math.max(160, Math.ceil(fullW / 2));
    halfH = Math.max(100, Math.ceil(fullH / 2));

    currTex = device.createTexture({ label: "sky-curr", size: [halfW, halfH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING });
    historyTex = [
      device.createTexture({ label: "sky-hist-0", size: [fullW, fullH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING }),
      device.createTexture({ label: "sky-hist-1", size: [fullW, fullH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING }),
    ];
    pictureTex = device.createTexture({ label: "sky-picture", size: [fullW, fullH], format: "rgba16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING });
    farTex = device.createTexture({ label: "sky-far", size: [halfW, halfH], format: "rg16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING });
    ageTex = [0, 1].map((i) => device!.createTexture({ label: `sky-age-${i}`, size: [fullW, fullH], format: "r16float", usage: GPU_TEX.RENDER_ATTACHMENT | GPU_TEX.TEXTURE_BINDING })) as [GPUTexture, GPUTexture];
    textures.push(currTex, historyTex[0], historyTex[1], pictureTex, farTex, ...ageTex);
    farView = farTex.createView();
    hidden?.size(fullW, fullH);
    groupRays();
    ageViews = [ageTex[0].createView(), ageTex[1].createView()];
    pictureView = pictureTex.createView();
    currView = currTex.createView();
    historyViews = [historyTex[0].createView(), historyTex[1].createView()];
    screenExternal = new THREE.ExternalTexture(pictureTex);
    mirrorExternal = new THREE.ExternalTexture(pictureTex);
    mirrorExternal.wrapS = mirrorExternal.wrapT = THREE.ClampToEdgeWrapping;
    mirrorExternal.minFilter = mirrorExternal.magFilter = THREE.LinearFilter;
    mirrorExternal.generateMipmaps = false;

    taaBgs = [1, 0].map((from) => device!.createBindGroup({
      layout: taaBgl!,
      entries: [
        { binding: 0, resource: { buffer: uniformBuf! } },
        { binding: 1, resource: { buffer: extraBuf! } },
        { binding: 2, resource: currView! },
        { binding: 3, resource: historyViews![from] },
        { binding: 4, resource: linClampSampler! },
        { binding: 5, resource: transTex!.createView() },
        { binding: 6, resource: farView! },
        { binding: 7, resource: ageViews![from] },
        ...(domes ? [
          { binding: 8, resource: skyViewGpuTex!.createView() },
          { binding: 9, resource: skyViewSampler! },
        ] : []),
      ],
    })) as [GPUBindGroup, GPUBindGroup];
    frameIndex = 0;
  };

  // What the materials that ask the sky need of its picture and of its shadow.
  const seen = texture(placeholderReflHdr), open = texture(skyViewOutTex);
  const uAhead = uniform(new THREE.Vector3(0, 0, -1)), uRight = uniform(new THREE.Vector3(1, 0, 0)), uUp = uniform(new THREE.Vector3(0, 1, 0)), uLens = uniform(new THREE.Vector2(1, 1));
  // (What the shadow asks for is told as the same for all that is drawn in a frame, and its map is one texture from the first moment to the
  // last. Only so does it reach a material that knows of no nodes, on a thing that never moves.)
  const landShade = domes ? createLandShade() : null, stormShade = domes ? createStormShade() : null;
  const rainQuery = domes ? createRainQuery() : null;
  const flashLimiter = new FlashLimiter();
  let lastFlashTime = Number.NaN;
  const towersShade = new THREE.StorageTexture(512, 512);
  towersShade.name = "clouds, shadow";
  towersShade.type = THREE.HalfFloatType;
  towersShade.minFilter = towersShade.magFilter = THREE.LinearFilter;
  towersShade.generateMipmaps = false;
  const shade = texture(towersShade);
  const uEye = uniform(new THREE.Vector3()).setGroup(renderGroup), uAcross = uniform(new THREE.Vector4()).setGroup(renderGroup), uAlong = uniform(new THREE.Vector4()).setGroup(renderGroup);

  let insides: SkyInsides | null = null;
  function timed(pass: string) { const timestampWrites = insides?.clock?.(pass); return timestampWrites && { timestampWrites }; }
  /** The sun that comes through the clouds, as the map has it, and where the map ends: 0 well inside, 1 beyond. */
  const onShadow = (position: Vec3) => { const at = position.sub(uEye); return vec2(dot(at, uAcross.xyz).mul(uAcross.w), dot(at, uAlong.xyz).mul(uAlong.w)).add(0.5); };
  const shadeAt = landShade?.through ?? ((position: Vec3) => exp(shade.sample(onShadow(position)).level(float(0)).z.mul(-0.6)) as unknown as THREE.Node<"float">);
  const beyondShadow = landShade?.beyond ?? ((position: Vec3) => { const edge = abs(onShadow(position).sub(0.5)); return smoothstep(0.45, 0.5, max(edge.x, edge.y)) as unknown as THREE.Node<"float">; });
  const uOver = uniform(new THREE.Vector2(ATMOS_CONSTANTS.CLOUD_BOT_M, ATMOS_CONSTANTS.CLOUD_TOP_M)).setGroup(renderGroup);
  /** What a closed grey sky leaves of the sun beyond the map. */
  const uFar = uniform(1).setGroup(renderGroup);
  /** What the finished sky has everywhere. */
  const uLeast = uniform(new THREE.Vector3(...LEAST_BLUE)).setGroup(renderGroup);
  const transmission = (position: Vec3) => {
    const over = smoothstep(uOver.x, uOver.y, position.y);
    return mix(shadeAt(position), stormShade ? mix(stormShade.at(position.xz as unknown as THREE.Node<"vec2">), float(1), over) : float(1), max(beyondShadow(position), over)).mul(mix(mix(float(1), uFar, beyondShadow(position)), float(1), over)) as unknown as THREE.Node<"float">;
  };
  const through = anywhere ? texture(transOutTex) : null, ground = anywhere ? texture(groundOutTex) : null, weather = anywhere ? texture(weatherOutTex) : null, uAside = uniform(new THREE.Vector2()), uShift = uniform(new THREE.Vector3()).setGroup(renderGroup);
  const background = anywhere ? createBackground({
    geometry: skyGeo, transmittance: through!, weather: weather!, least: uLeast as unknown as Vec3, shade: shadeAt, beyond: beyondShadow, storms: stormShade!.at,
    air: (d, rows) => sampleSkyViewLutTsl(open, d, rows), groundAir: (d) => sampleSkyViewLutTsl(ground!, d),
  }) : null;
  const mesh = background?.mesh ?? buildSkyCompositeMesh(skyGeo, placeholderHdr, uSkySize, uSkyGain, uLeast);
  /** What draws with the shadow's map after this sky is gone, too. */
  const lights = new Set<THREE.Light>();
  const firstView = () => { const view = overs.values().next().value?.view; if (!view) throw new Error("webgpu-clouds: nothing has been drawn over yet"); return view; };
  const sky: VolumetricSky = {
    mesh,
    shadowMap: landShade?.shown ?? towersShade,
    get skyView() { return (skyExternal as unknown as THREE.Texture) ?? skyViewOutTex; },
    get transmittance() { return (transExternal as unknown as THREE.Texture) ?? transOutTex; },
    // (The scene's places are not the sky's where `eye` has moved the one under the other.)
    transmission: anywhere ? (position) => transmission(position.add(uShift) as unknown as Vec3) : transmission,
    rain: !domes
      ? () => float(0) as unknown as THREE.Node<"float">
      : anywhere
        ? (position) => rainQuery!.at(position.add(uShift) as unknown as Vec3)
        : (position) => rainQuery!.at(position),
    shade(light) {
      const known = light as THREE.DirectionalLight & { colorNode?: unknown };
      if (shaded.has(light)) { if (shaded.get(light) !== sky) console.warn("webgpu-clouds: this light has the shadow of another sky, and three.js keeps the first it was given: put a new light in its place."); return light; }
      // (three.js takes such a node in place of the light's colour and strength, which are therefore told again. Its types do not know of it.)
      const own = uniform(new THREE.Color()).setGroup(renderGroup).onRenderUpdate((_, self) => { self.value.copy(light.color).multiplyScalar(light.intensity); });
      known.colorNode = own.mul(transmission(positionWorld.add(uShift) as unknown as Vec3));
      shaded.set(light, sky);
      lights.add(light);
      const gone = () => { light.removeEventListener("dispose", gone); lights.delete(light); if (disposed && lights.size === 0) sky.shadowMap.dispose(); };
      light.addEventListener("dispose", gone);
      return light;
    },
    color(direction) {
      const far = dot(direction, uAhead), at = vec2(dot(direction, uRight), dot(direction, uUp)).div(max(far, 0.05)).div(uLens).sub(uAside);
      const uv = vec2(at.x.mul(0.5).add(0.5), float(0.5).sub(at.y.mul(0.5)));
      const inside = smoothstep(0.05, 0.12, far).mul(float(1).sub(smoothstep(0.92, 1, abs(at.x)))).mul(float(1).sub(smoothstep(0.92, 1, abs(at.y))));
      const air = sampleSkyViewLutTsl(open, vec3(direction.x, max(direction.y, 0.004), direction.z));
      const drawn = seen.sample(clamp(uv, 0, 1)).level(float(0)), light = drawn.rgb.mul(SKY_HDR_GAIN);
      return mix(air, background ? air.add(background.sunLight(direction).mul(max(drawn.a.sub(0.025), 0).div(0.975)).div(max(drawn.a, 1e-4))).mul(drawn.a).add(light) : light, inside).add(uLeast) as unknown as Vec3;
    },
    picture() {
      return {
        hdrTex: activeReflHdrTex,
        active: reflActive,
        forward: curBasis.forward,
        right: curBasis.right,
        up: curBasis.up,
        tanHalfFov: curBasis.tanHalfFov,
        aspect: curBasis.aspect,
        coverage: lastCoverage,
        windOffsetXZ: [lastWindOffX, lastWindOffZ],
      };
    },
    air(direction) { return sampleSkyViewLutTsl(open, vec3(direction.x, max(direction.y, 0.004), direction.z) as unknown as Vec3).add(uLeast) as unknown as Vec3; },
    over(color, depth, { camera } = {}) {
      if (!anywhere) throw new Error("webgpu-clouds: over() is for a sky made with anywhere: true.");
      const node: SkyOver = new SkyOver({
        shared: () => shared,
        least: uLeast as unknown as Vec3,
        drawn(by) {
          if (by !== overs.values().next().value || !by.view) return;
          const { ahead, right, up, lens } = by.view, map = by.mirrors[by.view.latest] as unknown as THREE.Texture;
          seen.value = activeReflHdrTex = map;
          reflActive = true;
          uAhead.value.copy(ahead); uRight.value.copy(right); uUp.value.copy(up); uLens.value.set(1 / lens[0], 1 / lens[1]); uAside.value.set(lens[2], lens[3]);
          curBasis = { forward: ahead.toArray(), right: right.toArray(), up: up.toArray(), tanHalfFov: 1 / lens[1], aspect: lens[1] / lens[0] };
        },
        ended(by) { const lent = by === overs.values().next().value; overs.delete(by); if (lent) { seen.value = activeReflHdrTex = placeholderReflHdr; reflActive = false; } },
      }, color, depth, camera ?? null);
      cameraOf(camera, depth, color); // (Says at once if there is none that will do.)
      overs.add(node);
      return node;
    },
    update(renderer, camera, frame) {
      if (disposed) return;
      const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device ?? null;
      if (!dev) return;
      ensureGpuInit(dev, renderer);
      if (initFailed || !device || !uniformBuf || !extraBuf) return;

      renderer.getDrawingBufferSize(_drawSize);
      const share = frame.pictureHeight && _drawSize.y ? frame.pictureHeight / _drawSize.y : 1;
      const dw = Math.max(320, Math.round((_drawSize.x || 1280) * share));
      const dh = Math.max(200, Math.round((_drawSize.y || 720) * share));
      if (!anywhere) {
        ensureRenderTargets(dw, dh);
        if (!currView || !historyViews || !taaBgs) return;
      } else if (!shared) return;
      if (!insides && shared) insidesOf.set(sky, (insides = { device, domes, shared, bindings: () => shared!.maps, picture: () => firstView().picture!, fresh: () => firstView().fresh! }));
      if (!insides) insidesOf.set(sky, (insides = { device, domes, bindings: () => Object.fromEntries(rayEntries[fluidReadIdx].map((e) => [e.binding, e.resource])), picture: () => pictureTex!, fresh: () => currTex! }));

      const told = weatherAt(frame.weather, frame.time), hour = frame.air ?? CLEAR_DAY, air = told ? weathered(hour, told.now.air) : hour;
      const { coverage = told?.now.coverage ?? 0.45, kind = told?.now.kind ?? FAIR, windAngleDeg = told?.now.wind.from ?? 245, windSpeed = told?.now.wind.speed ?? WIND } = frame;
      const sunDir = frame.sun ?? computeSunDirection(air.sunElevationDeg, air.sunAzimuthDeg);
      camera.updateWorldMatrix(true, false);
      const [eyeX, eyeY, eyeZ] = frame.eye ?? _eye.setFromMatrixPosition(camera.matrixWorld).toArray();
      // From the scene's places to the sky's.
      if (frame.eye) uShift.value.set(eyeX, eyeY, eyeZ).sub(_eye.setFromMatrixPosition(camera.matrixWorld)); else uShift.value.set(0, 0, 0);
      const bsmBasis = computeBeerShadowBasis(sunDir);

      const me = camera.matrixWorld.elements;
      _right.set(me[0], me[1], me[2]).normalize();
      _up.set(me[4], me[5], me[6]).normalize();
      _fwd.set(-me[8], -me[9], -me[10]).normalize();
      const tanHalfFov = Math.tan(((camera.fov * 0.5) * Math.PI) / 180);
      const aspect = camera.aspect || dw / dh;

      const t = frame.time;
      const windAng = (windAngleDeg * Math.PI) / 180;
      const windDirX = Math.cos(windAng);
      const windDirZ = Math.sin(windAng);
      blow(t, windDirX, windDirZ, windSpeed);
      // (What is drawn out along the wind keeps the one it came with.)
      const axis = told && frame.windAngleDeg === undefined ? (told.now.axis * Math.PI) / 180 : windAng, axisX = Math.cos(axis), axisZ = Math.sin(axis);
      const lean = leanOf(domes ? DOMES_LEAN : TOWERS_LEAN, t * WIND);
      const boilPhase = t * (domes ? 0.0045 : 0.038);
      const seed = frame.seed ?? 255;
      // How far eye and clouds have gone from each other since the last frame. After a leap, or under other clouds, the last picture is worth nothing;
      // while the light or the clouds go over into others it is still something to begin with, but not for long.
      const high = Math.max(0, eyeY);
      const clouds = [coverage, Math.log(told?.now.air.haze ?? 1) / 4, Math.log(told?.now.air.blue ?? 1) / 4, domes ? frame.density ?? kind.density : frame.density ?? 1.12, ...(domes ? kindApart(kind) : [frame.tall ?? 0.64, frame.torn ?? 0.82, frame.anvil ?? 0.18])];
      const light = [...sunDir, frame.sunOnClouds ?? 1, frame.cloudLight ?? 1, ...(frame.land ?? air.groundAlbedo), air.ambientLift], key = airKey(air);
      // (What the weather does to it comes in steps too small to be seen: the picture is not to begin anew at each.)
      const now: SkyMoment = { eye: [eyeX, high, eyeZ], blown: [blown.x, blown.z], seed, clouds, light, key: told ? airKey(hour) : key, calm: told?.changes }, { gone, wind, leapt, changes } = since(frameIndex === 0 ? null : last, now);
      last = now;

      uniF32[0] = dw;
      uniF32[1] = dh;
      uniF32[2] = t;
      uniF32[3] = frameIndex;
      uniF32[4] = _fwd.x;
      uniF32[5] = _fwd.y;
      uniF32[6] = _fwd.z;
      uniF32[7] = tanHalfFov;
      uniF32[8] = _right.x;
      uniF32[9] = _right.y;
      uniF32[10] = _right.z;
      uniF32[11] = aspect;
      uniF32[12] = _up.x;
      uniF32[13] = _up.y;
      uniF32[14] = _up.z;
      uniF32[15] = leapt ? 1 : 0;

      uniF32[16] = prevBasis.forward[0];
      uniF32[17] = prevBasis.forward[1];
      uniF32[18] = prevBasis.forward[2];
      uniF32[19] = prevBasis.tanHalfFov;
      uniF32[20] = prevBasis.right[0];
      uniF32[21] = prevBasis.right[1];
      uniF32[22] = prevBasis.right[2];
      uniF32[23] = prevBasis.aspect;
      uniF32[24] = prevBasis.up[0];
      uniF32[25] = prevBasis.up[1];
      uniF32[26] = prevBasis.up[2];
      uniF32[27] = 3;

      uniF32[28] = sunDir[0];
      uniF32[29] = sunDir[1];
      uniF32[30] = sunDir[2];
      uniF32[32] = air.sunColor[0];
      uniF32[33] = air.sunColor[1];
      uniF32[34] = air.sunColor[2];
      uniF32[39] = air.ambientLift;
      uniF32[40] = air.horizonTint[0];
      uniF32[41] = air.horizonTint[1];
      uniF32[42] = air.horizonTint[2];

      uniF32[44] = clampRange(coverage, 0.05, 0.95);
      uniF32[45] = frame.tall ?? 0.64;
      uniF32[46] = frame.density ?? kind.density;
      uniF32[47] = frame.torn ?? 0.82;
      uniF32[48] = frame.anvil ?? 0.18;
      uniF32[52] = blown.x;
      uniF32[53] = blown.z;
      uniF32[55] = boilPhase;
      uniF32[56] = ((seed * 37.13) % 400) - 200;
      uniF32[57] = ((seed * 73.91) % 400) - 200;
      uniF32[59] = frame.steps ?? ownSteps;
      uniF32[60] = air.isNight ? 1 : 0;
      uniF32[61] = options.tidy ?? 0;
      uniF32[62] = 1 - clampRange(frame.sunOnClouds ?? 1, 0, 1);
      uniF32[63] = 0.85;

      const ahead = told?.weather.ahead(t) ?? NONE;
      if (ahead !== coming.of) coming = { of: ahead, texts: [...new Set(ahead.map((w) => textFor(w.kind, w.middle, w.ice, w.storms.length)))], heaps: ahead.some((w) => w.kind.towers > 0 || w.storms.length > 0) };
      const { middle = told?.now.middle ?? NO_SHEET, ice = told?.now.ice ?? FAIR_ICE, storms = told?.now.storms ?? [] } = frame;
      extraF32.fill(0, FLASH_AT, FLASH_AT + 8);
      if (domes) {
        extraF32.set(kindNumbers(kind, uniF32[44], [axisX, axisZ]), KIND_AT);
        extraF32.set(sheetNumbers(middle, ice), 128);
        extraF32[ROWS_AT] = middle.rows ?? 0.5;
        extraF32[SWELLS_AT] = swellsOf(middle, uniF32[44]);
        extraF32.set(greyNumbers(kind, uniF32[44]), GREY_AT);
        uFar.value = 1 - 0.93 * Math.min(extraF32[GREY_AT + 4] * 1.6, 1);
        faces.put(extraF32, storms, told && storms.length && !frame.storms ? [-axisX, -axisZ] : [windDirX, windDirZ]);
        text = textFor(kind, middle, ice, storms.length);
        if (shared) { shared.text = text; shared.coming = coming.texts; }
        uOver.value.set(kind.base, kind.base + deepOf(kind));
        const flashLevel = clampRange(frame.flashes ?? 1, 0, 1);
        if (storms.length > 0 && flashLevel > 0) {
          if (frame.onFlash && Number.isFinite(lastFlashTime) && t > lastFlashTime && t - lastFlashTime <= 1.0) {
            for (const event of flashesBetween(lastFlashTime, t, storms, { seed, base: kind.base, flashes: flashLevel })) frame.onFlash(event);
          }
          const active = activeFlashAt(t, storms, { seed, base: kind.base, flashes: flashLevel });
          if (active && flashLimiter.allow(`${seed}:${active.slot}`)) {
            const st = storms[active.storm];
            const grown = st?.grown ?? 1;
            const g = THREE.MathUtils.smoothstep(grown, 0, 0.65);
            const young = Math.max(THREE.MathUtils.smoothstep(grown, 0, 0.25), 0.02);
            const tall = (0.4 + 0.6 * g) * young;
            const radius = 5500 * (st?.size ?? 1) * tall;
            extraF32.set([active.at[0], active.at[1], active.at[2], active.strength * active.envelope * flashLevel], FLASH_AT);
            extraF32.set([active.ground ? 1 : 0, active.seed, radius, kind.base], FLASH_AT + 4);
          }
        }
        lastFlashTime = t;
      }
      const rayOwn = rayPipes ? rayPipes.pick(text, coming.texts, leapt, !!told) : rayPipe;
      if (rayPipes) uniF32[27] = rayPipes.room;
      const [bayerX, bayerY] = getBayerOffset2x2(frameIndex);
      extraF32[0] = dw;
      extraF32[1] = dh;
      extraF32[2] = halfW;
      extraF32[3] = halfH;
      extraF32[4] = bayerX;
      extraF32[5] = bayerY;
      extraF32[6] = frameIndex;
      extraF32[7] = bsmBasis.zOffset;
      extraF32[8] = bsmBasis.right[0];
      extraF32[9] = bsmBasis.right[1];
      extraF32[10] = bsmBasis.right[2];
      extraF32[11] = bsmBasis.halfExtent;
      extraF32[12] = bsmBasis.up[0];
      extraF32[13] = bsmBasis.up[1];
      extraF32[14] = bsmBasis.up[2];
      extraF32[15] = bsmBasis.halfExtentV;
      extraF32[16] = bsmBasis.shadowDir[0];
      extraF32[17] = bsmBasis.shadowDir[1];
      extraF32[18] = bsmBasis.shadowDir[2];
      extraF32[19] = ATMOS_CONSTANTS.CLOUD_MID_M;
      extraF32[20] = fluidSliceStart;
      extraF32[21] = ATMOS_CONSTANTS.FLUID_SLICES_PER_FRAME;
      extraF32[22] = 0.04;
      extraF32[23] = 0.85;
      extraF32[24] = air.groundAlbedo[0];
      extraF32[25] = air.groundAlbedo[1];
      extraF32[26] = air.groundAlbedo[2];
      extraF32.set((frame.land ?? air.groundAlbedo).map((v) => clampRange(v, 0, 1)), 40);
      extraF32[43] = Math.max(0, frame.cloudLight ?? 1);
      extraF32[27] = air.ozoneScale;
      extraF32[28] = air.rayleighScale;
      extraF32[29] = air.mieScale;
      extraF32[30] = air.sunIlluminance;
      extraF32[31] = air.multiScatterFactor;
      extraF32[32] = blown.leanX * lean;
      extraF32[33] = blown.leanZ * lean;
      extraF32[34] = blown.fibreX;
      extraF32[35] = blown.fibreZ;
      // (The domes' sun is held over the horizon after it has set. Its face is not to be seen there.)
      extraF32[36] = domes ? THREE.MathUtils.smoothstep(1 - uniF32[62], 0.86, 0.97) : 1;
      // (How much of what lies before the sun spreads its light: then its face is not to be seen through it as through smoke.)
      if (domes) extraF32[37] = Math.min(Math.max(middle.cover * 3, extraF32[GREY_AT + 4] * 2, ice.veil * 2, storms.length > 0 ? 1 : 0), 1);
      extraF32[55] = high;
      if (domes) { const shut = Math.min(extraF32[GREY_AT + 4] * 1.6, 1) * (1 - THREE.MathUtils.smoothstep((high - kind.base) / deepOf(kind), 0, 1)); uLeast.value.fromArray(LEAST_BLUE.map((v, i) => v + (LEAST_GREY[i] - v) * shut)); }
      extraF32.set([gone[0] + wind[0], gone[1], gone[2] + wind[1], changes ? 3 : 8], 60);
      // (The ice is drawn at a fixed height over the eye.)
      extraF32.set([gone[0] + wind[0] * 1.8, 0, gone[2] + wind[1] * 1.8, 0], 64);
      extraF32[58] = eyeX;
      extraF32[59] = eyeZ;

      // The way to a low sun is walked anew when the sun or the clouds are others, else every 16th frame; between, it goes with the air.
      let walks = false;
      if (sunWay) {
        const at = sunWayFor(sunDir, kind.base, deepOf(kind)), wayKey = `${sunDir.map((v) => v.toFixed(3)).join()}:${seed}:${uniF32[44].toFixed(3)}:${kindApart(kind).map((v) => v.toFixed(2)).join()}`, from: [number, number] = [eyeX + blown.x, eyeZ + blown.z];
        walks = at.much > 0 && (!wayMade || wayMade.key !== wayKey || (frameIndex & 15) === 0 || Math.hypot(from[0] - wayMade.from[0], from[1] - wayMade.from[1]) > 2500);
        if (walks) wayMade = { at, key: wayKey, from: sunWayMiddle(at, from) };
        const lies = wayMade?.at ?? at;
        extraF32.set([...lies.sun, ...lies.heading, ...from.map((v, i) => v - (wayMade?.from[i] ?? v)), ...lies.lies.slice(0, 3), at.much], 68);
      }

      const enc = device.createCommandEncoder({ label: "sky-frame" });
      if (heaps && !heaps.ready && coming.heaps && frameIndex > 0 && kind.towers <= 0 && storms.length === 0) {
        // (Those of a weather to come, a slice a frame.)
        if (heaps.make(enc, false, Math.max(...coming.of.map((w) => w.storms.length)))) { heaped(heaps); wayMade = null; }
      } else if (heaps && (kind.towers > 0 || storms.length > 0)) {
        // (Until their shapes are there, so are none of them.)
        const come = heaps.make(enc, frameIndex === 0, storms.length);
        if (come) { heaped(heaps); wayMade = null; }
        if (!heaps.ready) extraF32[KIND_AT + 25] = extraF32[106] = 0;
        else heaps.shade(enc, extraF32, sunDir, extraF32[KIND_AT + 25], timed);
      }
      // (After a leap of the eye there is no light of before to keep.)
      extraF32[67] = hidden?.update(renderer, enc, timed, frame.depth) && uniF32[15] < 0.5 ? 1 : 0;

      device.queue.writeBuffer(uniformBuf, 0, uniF32.buffer);
      device.queue.writeBuffer(extraBuf, 0, extraF32.buffer);

      const medKey = `${airKey(air)}:${Math.round(eyeY / 25)}:${sunDir.map((v) => v.toFixed(3)).join()}`;
      const needLutBake = !lutBaked || medKey !== lastMediumKey;
      if (walks) {
        const p = enc.beginComputePass(timed("way to the sun"));
        p.setPipeline(sunWay!.pipe);
        p.setBindGroup(0, sunWay!.group);
        p.dispatchWorkgroups(WAY_SIZE[0] / 8, WAY_SIZE[1] / 8, 1);
        p.end();
      }
      stormShade?.update(extraF32.subarray(104, 176), sunDir);
      rainQuery?.update(extraF32);
      landShade?.update(device, enc, timed, { uni: uniF32, extra: extraF32, sun: sunDir, eye: [eyeX, eyeY, eyeZ], blown: [blown.x, blown.z], seed, cover: uniF32[44] });
      if (shared) {
        // The air and the clouds' shadow as they are for every eye; only the light round the eye changes as it climbs.
        shared.moment = now;
        shared.shift = [uShift.value.x, uShift.value.y, uShift.value.z];
        const airNow = `${key}:${sunDir.map((v) => v.toFixed(3)).join()}`, heightNow = String(Math.round(high / 10)), airNew = airNow !== lastMediumKey;
        const bake = (pipe: GPUComputePipeline, group: GPUBindGroup, x: number, y: number) => { const p = enc.beginComputePass(timed("air")); p.setPipeline(pipe); p.setBindGroup(0, group); p.dispatchWorkgroups(x, y, 1); p.end(); };
        if (airNew) {
          const low = extraF32.slice();
          low[55] = 0;
          device.queue.writeBuffer(groundBuf!, 0, low);
          bake(transPipe!, transBg!, 32, 8);
          bake(multiPipe!, multiBg!, 4, 4);
          bake(skyLutPipe!, groundBg!, 24, 14);
        }
        if (airNew || heightNow !== lastHeightKey) bake(skyLutPipe!, skyLutBg!, 24, 14);
        device.queue.submit([enc.finish()]);
        heaps?.tidy();
        [lastMediumKey, lastHeightKey] = [airNow, heightNow];
        open.value = skyExternal as unknown as THREE.Texture;
        through!.value = transExternal as unknown as THREE.Texture; ground!.value = groundExternal as unknown as THREE.Texture; weather!.value = weatherExternal as unknown as THREE.Texture;
        lastCoverage = uniF32[44];
        [lastWindOffX, lastWindOffZ] = [blown.x + uniF32[56] * 55, blown.z + uniF32[57] * 55];
        const lidded = liddedOf(kind), closing = THREE.MathUtils.smoothstep(uniF32[44], 0.64, 0.86);
        background!.update({
          shift: shared.shift, eyeHigh: high, dot: (2 * tanHalfFov) / (_drawSize.y || 720), sun: sunDir, air, land: [...extraF32.subarray(40, 43)], sunLeft: (1 - uniF32[62]) * extraF32[135], faceLeft: extraF32[36],
          level: extraF32[KIND_AT + 16], shut: 0.46 + (extraF32[KIND_AT + 17] - 0.46) * lidded, lid: closing + (1 - closing) * lidded, base: kind.base, boil: boilPhase, onMap: [lastWindOffX, lastWindOffZ],
        });
        frameIndex++;
        return;
      }
      if (needLutBake) {
        lastMediumKey = medKey;
        lutBaked = true;
        if (transPipe && transBg && multiPipe && multiBg) {
          const tp = enc.beginComputePass(timed("air"));
          tp.setPipeline(transPipe);
          tp.setBindGroup(0, transBg);
          tp.dispatchWorkgroups(32, 8, 1);
          tp.end();

          const mp = enc.beginComputePass(timed("air"));
          mp.setPipeline(multiPipe);
          mp.setBindGroup(0, multiBg);
          mp.dispatchWorkgroups(4, 4, 1);
          mp.end();
        }
        if (skyLutPipe && skyLutBg) {
          const sp = enc.beginComputePass(timed("air"));
          sp.setPipeline(skyLutPipe);
          sp.setBindGroup(0, skyLutBg);
          sp.dispatchWorkgroups(24, 14, 1);
          sp.end();
        }
      }

      // Rolling-slice 64^3 fluid thermal plumes + BSM
      if (fluidAdvectPipe && !domes) {
        const fp = enc.beginComputePass(timed("plumes"));
        fp.setPipeline(fluidAdvectPipe);
        fp.setBindGroup(0, fluidAdvectBgs[fluidReadIdx]);
        fp.dispatchWorkgroups(16, 16, ATMOS_CONSTANTS.FLUID_SLICES_PER_FRAME / 4);
        fp.end();
        fluidSliceStart = (fluidSliceStart + ATMOS_CONSTANTS.FLUID_SLICES_PER_FRAME) % ATMOS_CONSTANTS.FLUID_GRID_SIZE;
        if (fluidSliceStart === 0) fluidReadIdx = 1 - fluidReadIdx;
      }

      const cut = Math.hypot(eyeX - uEye.value.x, eyeZ - uEye.value.z) > 1000;
      if ((needLutBake || cut || (frameIndex & 15) === 0) && bsmPipe && bsmFilterPipe && bsmFilterBg) {
        // Where the map lies is told only with the map: it is made round the eye of this frame, and stays there until the next one.
        uEye.value.set(eyeX, ATMOS_CONSTANTS.CLOUD_MID_M, eyeZ);
        uAcross.value.set(...bsmBasis.right, 0.5 / bsmBasis.halfExtent);
        uAlong.value.set(...bsmBasis.up, 0.5 / bsmBasis.halfExtentV);
        const bp = enc.beginComputePass(timed("shadow"));
        bp.setPipeline(bsmPipe);
        bp.setBindGroup(0, bsmBgs[fluidReadIdx]);
        bp.dispatchWorkgroups(64, 64, 1);
        bp.end();

        const bfp = enc.beginComputePass(timed("shadow, softened"));
        bfp.setPipeline(bsmFilterPipe);
        bfp.setBindGroup(0, bsmFilterBg);
        bfp.dispatchWorkgroups(64, 64, 1);
        bfp.end();
      }

      if (rayOwn && currView) {
        const rp = enc.beginRenderPass({
          ...timed("clouds"),
          colorAttachments: [currView, farView!].map((view) => ({ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } })),
        });
        rp.setPipeline(rayOwn);
        rp.setBindGroup(0, rayBgs[fluidReadIdx]);
        rp.draw(3);
        rp.end();
      }

      const writeIdx = pingIdx;
      if (taaPipe && historyViews && taaBgs) {
        const tp = enc.beginRenderPass({
          ...timed("gathering"),
          colorAttachments: [historyViews[writeIdx], pictureView!, ageViews![writeIdx]].map((view) => ({ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } })),
        });
        tp.setPipeline(taaPipe);
        tp.setBindGroup(0, taaBgs[writeIdx]);
        tp.draw(3);
        tp.end();
      }

      device.queue.submit([enc.finish()]);
      heaps?.tidy();

      uSkySize.value.set(dw, dh);
      if (screenExternal && mesh.userData.texNode) (mesh.userData.texNode as THREE.TextureNode).value = screenExternal;
      activeReflHdrTex = (mirrorExternal as unknown as THREE.Texture) ?? placeholderReflHdr;
      reflActive = Boolean(mirrorExternal);
      curBasis = {
        forward: [_fwd.x, _fwd.y, _fwd.z],
        right: [_right.x, _right.y, _right.z],
        up: [_up.x, _up.y, _up.z],
        tanHalfFov,
        aspect,
      };
      seen.value = activeReflHdrTex;
      if (skyExternal) open.value = skyExternal as unknown as THREE.Texture;
      uAhead.value.copy(_fwd);
      uRight.value.copy(_right);
      uUp.value.copy(_up);
      uLens.value.set(tanHalfFov * aspect, tanHalfFov);
      lastCoverage = uniF32[44];
      lastWindOffX = blown.x + uniF32[56] * 55;
      lastWindOffZ = blown.z + uniF32[57] * 55;

      pingIdx = 1 - writeIdx;
      frameIndex++;
      prevBasis = {
        forward: [_fwd.x, _fwd.y, _fwd.z],
        right: [_right.x, _right.y, _right.z],
        up: [_up.x, _up.y, _up.z],
        tanHalfFov,
        aspect,
      };
    },
    gpuCounts() {
      if (disposed) return { buffers: 0, textures: 0 };
      const more = hidden?.counts ?? { buffers: 0, textures: 0 };
      return { buffers: buffers.length + more.buffers, textures: textures.length + more.textures };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const o of [...overs]) o.dispose();
      shared = null;
      groundExternal?.dispose();
      weatherExternal?.dispose();
      for (const b of buffers) b.destroy();
      for (const t of textures) t.destroy();
      buffers.length = 0;
      textures.length = 0;
      skyExternal?.dispose();
      transExternal?.dispose();
      screenExternal?.dispose();
      mirrorExternal?.dispose();
      skyExternal = null;
      transExternal = null;
      screenExternal = null;
      mirrorExternal = null;
      activeReflHdrTex = placeholderReflHdr;
      reflActive = false;
      skyGeo.dispose();
      (mesh.material as THREE.Material).dispose();
      placeholderHdr.dispose();
      placeholderReflHdr.dispose();
      landShade?.dispose(lights.size > 0);
      hidden?.dispose();
      heaps?.dispose();
      flashLimiter.reset();
      lastFlashTime = Number.NaN;
      // (Beyond its map there is full sun.)
      uEye.value.set(0, 1e9, 0);
      if (lights.size === 0) towersShade.dispose();
      skyViewOutTex.dispose();
      transOutTex.dispose();
      groundOutTex.dispose();
      weatherOutTex.dispose();
    },
  };
  return sky;
}

/** The hour's air as a weather has it. In steps of half a hundredth, for with each step all of the air's light is worked out anew. */
function weathered(air: SkyAir, change: WeatherNow["air"]): SkyAir {
  if (change.haze === 1 && change.blue === 1) return air;
  const stepped = (v: number) => Math.exp(Math.round(Math.log(v) * 200) / 200);
  return { ...air, mieScale: air.mieScale * stepped(change.haze), rayleighScale: air.rayleighScale * stepped(change.blue) };
}

/** One dot in place of a map that is not there yet. (Smooth, as the map will be: three.js settles when it builds a shader how that reads.) */
function standIn(): THREE.DataTexture {
  const one = new THREE.DataTexture(new Uint16Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  one.minFilter = one.magFilter = THREE.LinearFilter;
  return one;
}

function buildSkyCompositeMesh(
  geo: THREE.BufferGeometry,
  initialTex: THREE.Texture,
  uSkySize: THREE.UniformNode<"vec2", THREE.Vector2>,
  uSkyGain: THREE.UniformNode<"float", number>,
  uLeast: THREE.UniformNode<"vec3", THREE.Vector3>,
): THREE.Mesh {
  const texNode = texture(initialTex);
  const px = ivec2(clamp(floor(screenUV.mul(uSkySize)), vec2(0, 0), uSkySize.sub(1)));
  const hdr = textureLoad(texNode as unknown as THREE.Texture, px, int(0));
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.DoubleSide;
  mat.depthTest = false;
  mat.depthWrite = false;
  mat.toneMapped = true;
  mat.vertexNode = vec4(positionLocal.xy, 0.0, 1.0);
  // (A little blue at the least, also before the first frame is there.)
  mat.colorNode = add(mul(hdr.rgb, uSkyGain), uLeast);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "volumetric-sky";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.userData.texNode = texNode;
  return mesh;
}
