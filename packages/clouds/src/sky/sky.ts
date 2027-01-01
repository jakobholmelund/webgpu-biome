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
import { type SkyAir, CLEAR_DAY, airKey, extraHazePerKm } from "../air/air.ts";
import { ATMOS_CONSTANTS } from "../air/constants.ts";
import { ATMOS_LUT_WGSL, atmosLutWgsl, steppedSun, sunStepKey } from "../air/luts.ts";
import { computeSunDirection } from "../air/sun.ts";
import { bakeDomesMap, bakeDomesMapAsync } from "../forms/domesMap.ts";
import { DOMES_LEAN, TOWERS_LEAN, leanOf } from "../forms/form.ts";
import { type CloudWeather, type Weather, type WeatherNow, createWeather, weatherOf } from "../weather/weather.ts";
import type { WeatherName } from "../weather/named.ts";
import { type FlashEvent, FlashLimiter, activeFlashAt, flashesBetween } from "../weather/flashes.ts";
import { FLASH_AT, createRainQuery } from "./rain.ts";
import { type CloudKind, EXTRA_LONG, FAIR, FAIR_ICE, GREY_AT, type IceSheet, KIND_AT, type MiddleSheet, NO_SHEET, ROWS_AT, SWELLS_AT, swellsOf, deepOf, liddedOf, greyNumbers, kindApart, kindNumbers, sheetNumbers } from "../forms/kind.ts";
import { type StormPlace, Storms } from "../forms/solids.ts";
import { Heaps } from "../forms/heaps.ts";
import { BAKE_NOISE_3D_WGSL } from "../forms/noise.ts";
import { BAKE_WEATHER_2D_WGSL } from "../forms/towers.ts";
import { GPU_BUF, GPU_STAGE, GPU_TEX } from "../gpu.ts";
import { NIGHT_GLOW, airLeaves, lightOf } from "../light.ts";
import { clampRange } from "../num.ts";
import { type AutoState, type QualityName, RUNGS, feedAuto, restAuto, rungOf, startAuto } from "../quality.ts";
import { CloudsError, inMilliseconds, says, teller, wayOf } from "../says.ts";
import { CarryPass } from "./carry.ts";
import { PassClock } from "./clock.ts";
import { CLOUD_RAYMARCH_WGSL, DOMES_RAYMARCH_WGSL, DOMES_RESOLVE_WGSL, TEMPORAL_RESOLVE_WGSL, getBayerOffset2x2 } from "./march.ts";
import { createBackground } from "./background.ts";
import { LEAST_BLUE, LEAST_GREY, SKY_HDR_GAIN } from "./measure.ts";
import { AT } from "./numbers.ts";
import { Hidden } from "./hidden.ts";
import { createLandShade } from "./landshade.ts";
import { createStormShade } from "./stormshade.ts";
import { type SkyMoment, SkyOver, type SkyShared, cameraOf, prepareAnywherePipes, since, smoothly } from "./over.ts";
import { type RoundRes, RoundSky, createRoundNodes } from "./round.ts";
import { ShadeMips } from "./shademips.ts";
import { ShaftsPass, compileShaftsPipeline, createShaftsLayout } from "./shafts.ts";
import type { StarFieldHandle } from "./stars.ts";
import { FLUID_PLUME_3D_WGSL } from "../forms/plumes.ts";
import { BEER_SHADOW_MAP_WGSL, FILTER_BEER_SHADOW_WGSL, computeBeerShadowBasis } from "./shadow.ts";
import { type SkyText, Variants, textFor } from "./variants.ts";
import { LOW_WAY_WGSL, type LowSunWay, SUN_WAY_WGSL, WAY_SIZE, lowSunWayFor, lowSunWayMiddle, sunWayFor, sunWayMiddle } from "./sunway.ts";

type Vec3 = THREE.Node<"vec3">;

export { SKY_HDR_GAIN };
/** Metres a second, up there. */
const WIND = 14;
const NONE: readonly WeatherNow[] = [];

/** A sun or moon direction: unit vector array, Vector3-like object, or `{ elevation, azimuth }` in degrees. */
export type SunInput =
  | readonly [number, number, number]
  | { readonly x: number; readonly y: number; readonly z: number }
  | { readonly elevation: number; readonly azimuth: number };

/** Options for dusk, night, moon, stars, and eye adaptation. */
export interface NightOptions {
  /** Moon rendering and moonlight key light (default true when `night` is enabled). */
  moon?: boolean | { toward?: SunInput; distance?: number; size?: number };
  /** Lazy-loaded real star catalog rendered at night (default true when `night` is enabled). */
  stars?: boolean | { readonly size?: number; readonly gain?: number };
  /** Optional town/city light glow added to ground bounce (linear RGB). */
  glow?: readonly [number, number, number];
  /** Automatic eye adaptation and night blue shift (default true; false if the app does its own exposure). */
  eye?: boolean;
}

/** Quality setting: named preset, `"auto"`, or explicit `{ height, steps }`. */
export type QualitySetting = QualityName | "auto" | { readonly height: number; readonly steps: number };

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
  /** Initial weather: a name, a `CloudWeather`, or a `Weather` controller. */
  weather?: Weather | WeatherName | CloudWeather;
  /** Crepuscular light shafts through cloud gaps (off by default to keep the daytime look unchanged). */
  shafts?: boolean;
  /** Sliced 360-degree environment map for reflections and ambient light (off by default). */
  reflections?: boolean;
  /** Dusk, twilight, moon, stars, and eye adaptation down to -18 degrees sun (off by default). */
  night?: boolean | NightOptions;
  /** Quality level or `"auto"` (default `"auto"` in `createSky`, `"high"` in `createVolumetricSky`). */
  quality?: QualitySetting;
  /** Target GPU frame time budget in ms for `"auto"` quality (default 4). */
  budget?: number;
  /** Progress callback (0 to 1) during async `sky.ready` startup. */
  onProgress?: (part: number) => void;
}
export type SkyOptions = VolumetricSkyOptions;

/** What the sky is like at one frame. All but the time may be left out. */
export interface VolumetricSkyFrame {
  /** Seconds. The clouds drift and change with it. */
  time: number;
  /** Towards the sun (unit length, Vector3, or `{ elevation, azimuth }` in degrees). Without it, where the air has it (`sunElevationDeg`, `sunAzimuthDeg`). */
  sun?: SunInput;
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
  /** Wind direction and speed up there: `from` in degrees from +x towards +z, `speed` in m/s (default 14). */
  wind?: { from?: number; speed?: number };
  /** Where the wind comes from, up there: degrees from +x towards +z. */
  windAngleDeg?: number;
  /** How fast it blows, metres a second (default 14). */
  windSpeed?: number;
  /** Meteorological visibility in metres (e.g. 40_000 for 40 km). Omitted: the air's own clarity. */
  visibility?: number;
  /** Moon position and distance (e.g. `skyOf(...).moon`) when `night` is enabled. */
  moon?: { toward: SunInput; distance?: number; size?: number };
  /** 3x3 column-major star rotation matrix (`skyOf(...).stars`) when stars are enabled. */
  stars?: readonly number[] | THREE.Matrix3;
  /** Per-frame override for `night` options. */
  night?: boolean | NightOptions;
  /** Per-frame toggle for crepuscular light shafts when `shafts: true` was passed to `createSky` (default true). */
  shafts?: boolean;
  /** Application-supplied frame load ratio (> 1 means late) for `"auto"` quality. */
  load?: number;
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
export type SkyFrame = VolumetricSkyFrame;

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
  /** Resolves with this sky once all async pipelines and startup bakes are ready; rejects with `CloudsError` on WebGPU failure. */
  readonly ready: Promise<VolumetricSky>;
  /** Non-null if startup failed. */
  readonly failed: Error | null;
  /** Weather controller when `weather` was provided to `createSky`, else null. */
  readonly weather: Weather | null;
  /** Active quality setting (`"low" | "medium" | "high" | "ultra" | "auto"` or `{ height, steps }`). */
  quality: QualitySetting;
  /** Latest GPU pass timings in ms (or null when timestamp queries are unavailable). */
  readonly timings: Record<string, number> | null;
  /** What `transmission` reads. Of the towers: the clouds seen from the sun, r depth of their front in km, g density, b optical depth, a thickness in km. (Of the domes its layout may change: ask `transmission`.) */
  readonly shadowMap: THREE.Texture;
  /** The light of the air alone in every direction (what `sampleSkyViewLutTsl` reads), and how much of the sun's comes through it. */
  readonly skyView: THREE.Texture;
  readonly transmittance: THREE.Texture;
  /** Three.js environment node (`scene.environmentNode = sky.environment`) from the sliced round sky map. */
  readonly environment: THREE.Node<"vec3">;
  /** Sky irradiance in a normal direction (`E = lastLevel * PI`). */
  ambient(normal: Vec3): Vec3;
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
  color(direction: Vec3, roughness?: number | THREE.Node<"float">): Vec3;
  /** The same without any clouds: for a haze seen from high up, where the clouds stand beside the eye and not over the horizon. */
  air(direction: Vec3): Vec3;
  picture(): VolumetricSkyPicture;
  /** Pre-builds pipelines and storm/tower shapes asynchronously for a coming weather without stalling a frame. */
  prepare(weather?: WeatherName | CloudWeather | Weather): Promise<void>;
  /**
   * With `anywhere`: the scene with the clouds before, round and behind what stands in it, for a `RenderPipeline`: the first step
   * after the scene's pass, in linear light, before bloom, anti-aliasing and tone mapping.
   * `color` and `depth` are what a `pass(scene, camera)` gives; `mesh` belongs in that scene. Each call is an eye of its own, with a
   * picture that grows clearer over its frames: call it once for each camera, and `dispose()` of what you no longer show.
   */
  over(color: THREE.Node<"vec4">, depth: THREE.TextureNode, options?: { /** What the scene was drawn with. Default: the camera of the pass that `depth` comes from. */ camera?: THREE.PerspectiveCamera; haze?: boolean | { from?: number } }): SkyOver;
  /** Once a frame, before the scene is drawn. */
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, frame: VolumetricSkyFrame): void;
  gpuCounts(): { buffers: number; textures: number };
  dispose(): void;
}

/** Modern sky interface returned by `createSky(renderer, options)`: `update(camera, frame)` omits the already-bound renderer. */
export interface Sky extends Omit<VolumetricSky, "update" | "ready"> {
  readonly ready: Promise<Sky>;
  update(camera: THREE.PerspectiveCamera, frame: SkyFrame): void;
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, frame: SkyFrame): void;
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
  /** Current 1024x512 sliced environment map texture (when `reflections: true`), for verification tools. */
  roundTexture?: () => GPUTexture | null;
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
  isWebGPUBackend?: boolean;
};

function resolveSun(input: SunInput): [number, number, number] {
  if (typeof input === "object" && input !== null && !Array.isArray(input) && "elevation" in input && "azimuth" in input) {
    const { elevation, azimuth } = input as { elevation: unknown; azimuth: unknown };
    if (typeof elevation !== "number" || !Number.isFinite(elevation) || typeof azimuth !== "number" || !Number.isFinite(azimuth)) {
      throw says.way("sun", input);
    }
    return computeSunDirection(elevation, azimuth);
  }
  return wayOf(input, "sun");
}

function makeSkyInternal(boundRenderer: THREE.WebGPURenderer | null, options: VolumetricSkyOptions = {}): Sky {
  const domes = options.form !== "towers", anywhere = options.anywhere === true;
  if (anywhere && !domes) throw new Error('webgpu-clouds: anywhere is for form "domes".');
  if (options.quality !== undefined && typeof options.quality === "string") rungOf(options.quality);
  if (options.budget !== undefined && !(typeof options.budget === "number" && options.budget > 0 && options.budget < Infinity)) {
    throw says.budget(options.budget);
  }
  const initialWeather: Weather | null = options.weather === undefined
    ? null
    : typeof options.weather === "object" && "at" in options.weather
      ? options.weather
      : createWeather(options.weather);
  const ownedWeather = initialWeather;
  const tell = teller((msg) => console.warn(msg));
  let qualitySetting: QualitySetting = options.quality ?? (boundRenderer && options.steps === undefined ? "auto" : "high");
  let autoState: AutoState = startAuto({ budget: options.budget ?? 4 });
  const initialRung = typeof qualitySetting === "string" ? rungOf(qualitySetting) : 4;
  let activeSteps = options.steps ?? (typeof qualitySetting === "object" ? clampRange(Math.round(qualitySetting.steps), 24, 128) : (anywhere ? RUNGS[initialRung].anywhere : RUNGS[initialRung].steps));
  let activeHeight = typeof qualitySetting === "object" ? clampRange(qualitySetting.height, 0.25, 1) : RUNGS[initialRung].height;
  let lastHeightChange = -Infinity;
  let prevCanvasW = 0;
  let prevCanvasH = 0;
  let activeShaftsDiv = 4;
  let activeShaftsSteps = 24;
  let passClock: PassClock | null = null;
  // No-timestamp fallback state (use-and-show.md §5 & package-7-report.md): steps down if >10% of 120 frames are late,
  // and steps back up & gives up if late share does not drop by a third within 4 s.
  let noStampDts: number[] = [];
  let noStampCheckAt = Number.NaN;
  let noStampPrevLate = -1;
  let noStampGaveUp = false;
  const resetNoStamp = () => { noStampDts = []; noStampCheckAt = Number.NaN; noStampPrevLate = -1; };
  let failedError: Error | null = null;
  let resolveReady!: (s: Sky) => void;
  let rejectReady!: (e: Error) => void;
  const readyPromise = new Promise<Sky>((res, rej) => { resolveReady = res; rejectReady = rej; });
  let readySettled = false;
  let readyDone = !boundRenderer;
  const finishReady = (s: Sky) => { if (!readySettled) { readySettled = true; resolveReady(s); } };
  const failReady = (e: Error) => {
    failedError = e;
    initFailed = true;
    if (!readySettled) { readySettled = true; rejectReady(e); }
  };
  let carryPass: CarryPass | null = null;
  let lastWallTime = Number.NaN;
  let lastSimTime = Number.NaN;
  let noSceneUpdates = 0;
  let lastEyeRatio = 1;
  let prevEye = 1;
  let prevMoonKey = 0;
  let prevSunDir: [number, number, number] | null = null;
  let prevLux = 0;
  let prevCloudSunLum = -1;
  let prevKeyOver: [number, number, number] = [1, 1, 1];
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
  /** Second low-sun volume reaching ground level (binding 8, for clouds < 3.5 deg and shafts < 6.6 deg). */
  let lowWay: { pipe: GPUComputePipeline; group: GPUBindGroup; groupFor(heap: GPUTextureView, anvil: GPUTextureView, stormWay: GPUTextureView): GPUBindGroup; view: GPUTextureView } | null = null;
  let lowWayMade: { at: LowSunWay; key: string; from: [number, number] } | null = null;
  let lowWayDummyView: GPUTextureView | null = null;
  /** Crepuscular shafts (opt-in via `shafts: true`) and shadow mip chain. */
  let shadeMips: ShadeMips | null = null;
  let shaftsPass: ShaftsPass | null = null;
  let defaultShaftView: GPUTextureView | null = null;
  let shadeMipsDirty = true;
  /** Night LUT pipelines (compiled lazily below 20 deg sun, switched in below 12 deg). */
  let nightLuts: { trans: GPUComputePipeline; multi: GPUComputePipeline; sky: GPUComputePipeline } | null = null;
  let nightLutsPending: Promise<void> | null = null;
  let usingNightLuts = false;
  let tBglRef: GPUBindGroupLayout | null = null;
  let mBglRef: GPUBindGroupLayout | null = null;
  let sBglRef: GPUBindGroupLayout | null = null;
  const shaftsOpt = Boolean(options.shafts && domes);
  const reflectionsOpt = Boolean(options.reflections && domes);
  const nightAllowed = Boolean(options.night && domes);
  let roundSky: RoundSky | null = null;
  let roundStaticRes: Omit<RoundRes, "skyView" | "heap" | "anvil" | "stormWay"> | null = null;
  let starField: StarFieldHandle | null = null;
  let starsLoading: Promise<void> | null = null;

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
  const seen = texture(placeholderReflHdr), open = texture(skyViewOutTex), transNode = texture(transOutTex);
  const roundNodes = createRoundNodes((d) => sampleSkyViewLutTsl(open, vec3(d.x, max(d.y, 0.004), d.z) as unknown as Vec3));
  let starParent: THREE.Object3D | null = null;
  const starsWanted = (n: boolean | NightOptions | undefined) => Boolean(domes && n && !(typeof n === "object" && n.stars === false));
  const starSigmaOf = (n: boolean | NightOptions | undefined) =>
    typeof n === "object" && n !== null && typeof n.stars === "object" && n.stars !== null && typeof n.stars.size === "number" ? n.stars.size : 0.6;
  const starGainOf = (n: boolean | NightOptions | undefined) =>
    typeof n === "object" && n !== null && typeof n.stars === "object" && n.stars !== null && typeof n.stars.gain === "number" && Number.isFinite(n.stars.gain) && n.stars.gain > 0 ? n.stars.gain : 1;
  const ensureStars = (n: boolean | NightOptions | undefined): Promise<void> => {
    if (starField || starsLoading || disposed || !starsWanted(n)) return starsLoading ?? Promise.resolve();
    const sigmaPx = starSigmaOf(n);
    starsLoading = import("./stars.ts")
      .then(({ createStarField }) => createStarField({ transmittance: transNode, picture: anywhere ? undefined : seen, anywhere, sigmaPx }))
      .then((sf) => {
        if (disposed) { sf.dispose(); return; }
        starField = sf;
        starParent?.add(sf.mesh);
      })
      .catch(() => {});
    return starsLoading;
  };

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
  const blown = { x: 0, z: 0, way: 0, at: Number.NaN, toX: 1, toZ: 0, speed: WIND, leanX: 1, leanZ: 0, fibreX: 1, fibreZ: 0 };
  const blow = (t: number, x: number, z: number, speed: number) => {
    // (One frame with a number that is none, from a weather report without a wind, is not to spoil all that come after.)
    if (!Number.isFinite(t)) return;
    if (!Number.isFinite(x)) [x, z] = [blown.toX, blown.toZ];
    if (!Number.isFinite(speed)) speed = blown.speed;
    // (The first frame, whatever its time, is as if the wind had always been so: then a time is a picture.)
    if (Number.isNaN(blown.at)) Object.assign(blown, { x: x * speed * t, z: z * speed * t, way: speed * t, leanX: x, leanZ: z, fibreX: x, fibreZ: z });
    else {
      // (Back in time it is the wind of the frame one leaves that is undone.)
      const dt = t - blown.at, [bx, bz, by] = dt < 0 ? [blown.toX, blown.toZ, blown.speed] : [x, z, speed];
      blown.x += bx * by * dt; blown.z += bz * by * dt; blown.way += by * dt;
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

  const ensureNightLuts = (): Promise<void> => {
    if (nightLuts || !device || !tBglRef || !mBglRef || !sBglRef) return nightLutsPending ?? Promise.resolve();
    if (nightLutsPending) return nightLutsPending;
    const dev = device;
    const mod = dev.createShaderModule({ label: "clouds, night luts", code: atmosLutWgsl(true) });
    const mk = async (layout: GPUBindGroupLayout, entryPoint: string) => {
      const desc: GPUComputePipelineDescriptor = { label: `clouds, night ${entryPoint}`, layout: dev.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: mod, entryPoint } };
      return typeof dev.createComputePipelineAsync === "function" ? await dev.createComputePipelineAsync(desc) : dev.createComputePipeline(desc);
    };
    if (typeof dev.createComputePipelineAsync === "function") {
      nightLutsPending = Promise.all([mk(tBglRef, "bakeTransmittanceLUT"), mk(mBglRef, "bakeMultiScatteringLUT"), mk(sBglRef, "bakeSkyViewLUT")])
        .then(([trans, multi, skyP]) => { if (!disposed) nightLuts = { trans, multi, sky: skyP }; }, () => {});
      return nightLutsPending;
    }
    nightLuts = {
      trans: dev.createComputePipeline({ label: "clouds, night trans", layout: dev.createPipelineLayout({ bindGroupLayouts: [tBglRef] }), compute: { module: mod, entryPoint: "bakeTransmittanceLUT" } }),
      multi: dev.createComputePipeline({ label: "clouds, night multi", layout: dev.createPipelineLayout({ bindGroupLayouts: [mBglRef] }), compute: { module: mod, entryPoint: "bakeMultiScatteringLUT" } }),
      sky: dev.createComputePipeline({ label: "clouds, night sky", layout: dev.createPipelineLayout({ bindGroupLayouts: [sBglRef] }), compute: { module: mod, entryPoint: "bakeSkyViewLUT" } }),
    };
    return Promise.resolve();
  };

  const ensureGpuInit = (dev: GPUDevice, renderer: THREE.WebGPURenderer) => {
    if (initialized || initFailed || disposed) return;
    initialized = true;
    device = dev;

    try {
      const shapeMod = dev.createShaderModule({ code: BAKE_NOISE_3D_WGSL });
      const atmosMod = dev.createShaderModule({ code: domes ? atmosLutWgsl(false) : ATMOS_LUT_WGSL });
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
        const lowTex = dev.createTexture({
          label: "sky-low-sun-way",
          size: shaftsOpt || nightAllowed ? [...WAY_SIZE] : [1, 1, 1],
          dimension: "3d",
          format: "rgba16float",
          usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING,
        });
        textures.push(lowTex);
        lowWayDummyView = lowTex.createView();
        if (shaftsOpt || nightAllowed) {
          const lowPipe = dev.createComputePipeline({ label: "sky-low-sun-way", layout: "auto", compute: { module: dev.createShaderModule({ code: LOW_WAY_WGSL }), entryPoint: "walkLowSun" } });
          const lowGroupFor = (heap: GPUTextureView, _anvil: GPUTextureView, _stormWay: GPUTextureView) =>
            dev.createBindGroup({ layout: lowPipe.getBindGroupLayout(0), entries: [{ buffer: uniformBuf! }, { buffer: extraBuf! }, shapeView, weatherView, linWrapSampler!, lowWayDummyView!, heap].map((resource, binding) => ({ binding, resource })) });
          lowWay = { pipe: lowPipe, groupFor: lowGroupFor, group: lowGroupFor(heaps.heap, heaps.anvil, heaps.way), view: lowWayDummyView };
        }
        const defShaft = dev.createTexture({ label: "sky-shafts-default", size: [1, 1], format: "rgba16float", usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST });
        dev.queue.writeTexture({ texture: defShaft }, new Uint16Array([0x3c00, 0x3c00, 0x3c00, 0x5a40]), { bytesPerRow: 8 }, [1, 1]);
        textures.push(defShaft);
        defaultShaftView = defShaft.createView();
        if (shaftsOpt) {
          shadeMips = new ShadeMips(dev, textures);
          if (!anywhere) shaftsPass = new ShaftsPass(dev, textures, buffers);
        }
        if (reflectionsOpt) {
          roundSky = new RoundSky(dev, textures, buffers, roundNodes);
          roundStaticRes = {
            uni: uniformBuf!, extra: extraBuf!, shape: shapeView, detail: detailView, sunWay: wayView,
            weather: weatherView, trans: transView, lowWay: lowWayDummyView!,
            linWrap: linWrapSampler!, linClamp: linClampSampler!, skySampler: skyViewSampler!,
            shadeMips: shadeMips?.view ?? defaultShaftView!, multi: multiView,
          };
          void roundSky.prepare();
        }
        passClock = new PassClock(dev);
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
      tBglRef = tBgl;
      mBglRef = mBgl;
      sBglRef = sBgl;
      if (domes && nightAllowed) void ensureNightLuts();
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
        carryPass = new CarryPass(dev, linClampSampler, true, buffers);
        shared = {
          device: dev, uni: uniF32, extra: extraF32, moment: { eye: [0, 0, 0], blown: [0, 0], seed: 0, clouds: [], light: [], key: "" }, shift: [0, 0, 0], pipes: new Map(), carry: carryPass, text: "fair", coming: [], night: false, timed, textures, buffers,
          viewClock: {
            begin: (px) => Boolean(!insides?.clock && passClock?.beginView(px)),
            end: (e) => passClock?.endFrame(e) ?? null,
            finish: (slot) => { passClock?.scheduleRead(slot as never, typeof performance !== "undefined" ? performance.now() / 1000 : 0); },
          },
          shafts: {
            enabled: shaftsOpt, steps: 24, div: 4, multiIsNight: false,
            shadeMips: shadeMips?.view ?? defaultShaftView!,
            multi: multiView, defaultView: defaultShaftView!,
            landParams: () => landShade!.params(),
          },
          maps: { 0: { buffer: uniformBuf }, 1: { buffer: extraBuf }, 2: shapeView, 3: detailView, 4: wayView!, 5: weatherView, 6: transView, 7: skyVView, 8: lowWayDummyView!, 9: linWrapSampler, 10: linClampSampler, 11: skyViewSampler, 13: groundViewTex!.createView(), 15: heaps!.heap, 16: heaps!.anvil, 17: heaps!.way },
        };
        finishReady(sky);
        return;
      }

      carryPass = new CarryPass(dev, linClampSampler, false, buffers);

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
          { binding: 8, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: domes ? "3d" : "2d" } },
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
        { binding: 8, resource: domes ? lowWayDummyView! : (bsmView ?? transView) },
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
            { binding: 10, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const } },
            { binding: 11, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const } },
          ] : []),
        ],
      });
      taaPipe = dev.createRenderPipeline({
        layout: dev.createPipelineLayout({ bindGroupLayouts: [taaBgl] }),
        vertex: { module: taaMod, entryPoint: "vsMain" },
        fragment: { module: taaMod, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rgba16float" }, { format: "r16float" }] },
        primitive: { topology: "triangle-list" },
      });
      finishReady(sky);
    } catch (error) {
      failReady(error instanceof Error ? error : new Error(String(error)));
      console.warn("webgpu-clouds: the sky could not be set up", error);
    }
  };

  /** Non-blocking async initialization used by `createSky(renderer, options)`: zero synchronous pipeline compiles and chunked bakes. */
  const initAsync = async (renderer: THREE.WebGPURenderer) => {
    if (initialized || initFailed || disposed) return;
    initialized = true;
    const progress = (p: number) => { if (!disposed) options.onProgress?.(p); };
    const makeCompute = async (desc: GPUComputePipelineDescriptor) =>
      typeof device!.createComputePipelineAsync === "function" ? await device!.createComputePipelineAsync(desc) : device!.createComputePipeline(desc);
    const makeRender = async (desc: GPURenderPipelineDescriptor) =>
      typeof device!.createRenderPipelineAsync === "function" ? await device!.createRenderPipelineAsync(desc) : device!.createRenderPipeline(desc);
    try {
      progress(0);
      if (typeof renderer.init === "function") await renderer.init();
      if (disposed) return;
      const backend = renderer.backend as unknown as BackendAccess | undefined;
      const dev = backend?.device ?? null;
      if (!dev) {
        const err = says.noWebgpu();
        failReady(err);
        return;
      }
      if ((dev as unknown as { limits?: { maxStorageBuffersPerShaderStage?: number } }).limits?.maxStorageBuffersPerShaderStage !== undefined &&
          (dev as unknown as { limits: { maxStorageBuffersPerShaderStage: number } }).limits.maxStorageBuffersPerShaderStage < 4) {
        failReady(says.compatibility());
        return;
      }
      device = dev;
      const lostPromise = (dev as unknown as { lost?: Promise<unknown> }).lost;
      lostPromise?.then(() => { if (!disposed) tell(says.lost()); }, () => {});

      const shapeMod = dev.createShaderModule({ code: BAKE_NOISE_3D_WGSL });
      const atmosMod = dev.createShaderModule({ code: domes ? atmosLutWgsl(false) : ATMOS_LUT_WGSL });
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
      fluidTex = [
        dev.createTexture({ label: "sky-fluid-0", size: [64, 64, 64], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }),
        dev.createTexture({ label: "sky-fluid-1", size: [64, 64, 64], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING }),
      ];
      transTex = dev.createTexture({ label: "sky-trans", size: [256, 64], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      multiTex = dev.createTexture({ label: "sky-multi", size: [32, 32], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      skyViewGpuTex = dev.createTexture({ label: "sky-skyview", size: [192, 108], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
      textures.push(shapeTex, detailTex, fluidTex[0], fluidTex[1], transTex, multiTex, skyViewGpuTex);

      const bakeBgl = dev.createBindGroupLayout({
        entries: [{ binding: 0, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "3d" } }],
      });
      const fInitBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "3d" } },
          { binding: 4, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "3d" } },
        ],
      });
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
      const tBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
        ],
      });
      const mBgl = dev.createBindGroupLayout({
        entries: [
          { binding: 1, visibility: GPU_STAGE.COMPUTE, buffer: { type: "uniform" } },
          { binding: 2, visibility: GPU_STAGE.COMPUTE, sampler: { type: "filtering" } },
          { binding: 3, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
          { binding: 5, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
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

      tBglRef = tBgl;
      mBglRef = mBgl;
      sBglRef = sBgl;
      const [shapePipe, detailPipe, fInitPipe, fAdvPipe, tPipe, mPipe, sPipe, sunWayPipe, lowWayPipe] = await Promise.all([
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }), compute: { module: shapeMod, entryPoint: "bakeShape3D" } }),
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }), compute: { module: shapeMod, entryPoint: "bakeDetail3D" } }),
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [fInitBgl] }), compute: { module: fluidMod, entryPoint: "initFluid3D" } }),
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [fAdvBgl] }), compute: { module: fluidMod, entryPoint: "advectPlumes3D" } }),
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [tBgl] }), compute: { module: atmosMod, entryPoint: "bakeTransmittanceLUT" } }),
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [mBgl] }), compute: { module: atmosMod, entryPoint: "bakeMultiScatteringLUT" } }),
        makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [sBgl] }), compute: { module: atmosMod, entryPoint: "bakeSkyViewLUT" } }),
        domes ? makeCompute({ label: "sky-sun-way", layout: "auto", compute: { module: dev.createShaderModule({ code: SUN_WAY_WGSL }), entryPoint: "walkToSun" } }) : Promise.resolve(null),
        domes && (shaftsOpt || nightAllowed) ? makeCompute({ label: "sky-low-sun-way", layout: "auto", compute: { module: dev.createShaderModule({ code: LOW_WAY_WGSL }), entryPoint: "walkLowSun" } }) : Promise.resolve(null),
      ]);
      if (disposed) return;
      progress(0.25);

      const shapeView = shapeTex.createView({ dimension: "3d" });
      const detailView = detailTex.createView({ dimension: "3d" });
      const fluidViews = [fluidTex[0].createView({ dimension: "3d" }), fluidTex[1].createView({ dimension: "3d" })];
      const transView = transTex.createView();
      const multiView = multiTex.createView();
      const skyVView = skyViewGpuTex.createView();

      // Chunked startup bakes so each submit finishes quickly without stalling the browser
      const submitOne = async (fn: (enc: GPUCommandEncoder) => void) => {
        const enc = dev.createCommandEncoder({ label: "sky-init-step" });
        fn(enc);
        dev.queue.submit([enc.finish()]);
        if (dev.queue.onSubmittedWorkDone) await dev.queue.onSubmittedWorkDone();
      };
      await submitOne((enc) => {
        const p = enc.beginComputePass();
        p.setPipeline(shapePipe);
        p.setBindGroup(0, dev.createBindGroup({ layout: bakeBgl, entries: [{ binding: 0, resource: shapeView }] }));
        p.dispatchWorkgroups(32, 32, 32);
        p.end();
      });
      if (disposed) return;
      await submitOne((enc) => {
        const p = enc.beginComputePass();
        p.setPipeline(detailPipe);
        p.setBindGroup(0, dev.createBindGroup({ layout: bakeBgl, entries: [{ binding: 0, resource: detailView }] }));
        p.dispatchWorkgroups(16, 16, 16);
        p.end();
      });
      if (disposed) return;
      progress(0.45);

      if (domes) {
        const map = await bakeDomesMapAsync(dev, () => disposed);
        if (disposed || !map) return;
        weatherTex = map;
      } else {
        weatherTex = dev.createTexture({ label: "sky-weather", size: [512, 512], format: "rgba8unorm", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
        const weatherPipe = await makeCompute({ layout: "auto", compute: { module: dev.createShaderModule({ code: BAKE_WEATHER_2D_WGSL }), entryPoint: "bakeWeather2D" } });
        if (disposed) { weatherTex.destroy(); weatherTex = null; return; }
        await submitOne((enc) => {
          const p = enc.beginComputePass();
          p.setPipeline(weatherPipe);
          p.setBindGroup(0, dev.createBindGroup({ layout: weatherPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: weatherTex!.createView() }] }));
          p.dispatchWorkgroups(64, 64, 1);
          p.end();
        });
      }
      if (disposed) { weatherTex?.destroy(); weatherTex = null; return; }
      textures.push(weatherTex);
      const weatherView = weatherTex.createView();
      progress(0.6);

      await submitOne((enc) => {
        for (let i = 0; i < 2; i++) {
          const bg = dev.createBindGroup({
            layout: fInitBgl,
            entries: [{ binding: 3, resource: shapeView }, { binding: 4, resource: linWrapSampler! }, { binding: 5, resource: fluidViews[i] }],
          });
          const p = enc.beginComputePass();
          p.setPipeline(fInitPipe);
          p.setBindGroup(0, bg);
          p.dispatchWorkgroups(16, 16, 16);
          p.end();
        }
      });
      if (disposed) return;

      let wayView: GPUTextureView | null = null;
      if (domes && sunWayPipe) {
        const wayTex = dev.createTexture({ label: "sky-sun-way", size: [...WAY_SIZE], dimension: "3d", format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
        textures.push(wayTex);
        wayView = wayTex.createView();
        heaps = new Heaps(dev, linWrapSampler, textures, { uni: uniformBuf, extra: extraBuf, buffers });
        const fixed = [{ buffer: uniformBuf }, { buffer: extraBuf }, shapeView, weatherView, linWrapSampler, wayView];
        sunWay = { pipe: sunWayPipe, groupFor: (heap) => dev.createBindGroup({ layout: sunWayPipe.getBindGroupLayout(0), entries: [...fixed, heap].map((resource, binding) => ({ binding, resource })) }), group: null as unknown as GPUBindGroup };
        sunWay.group = sunWay.groupFor(heaps.heap);
        const lowTex = dev.createTexture({
          label: "sky-low-sun-way",
          size: shaftsOpt || nightAllowed ? [...WAY_SIZE] : [1, 1, 1],
          dimension: "3d",
          format: "rgba16float",
          usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING,
        });
        textures.push(lowTex);
        lowWayDummyView = lowTex.createView();
        if (lowWayPipe) {
          const lowGroupFor = (heap: GPUTextureView, _anvil: GPUTextureView, _stormWay: GPUTextureView) =>
            dev.createBindGroup({ layout: lowWayPipe.getBindGroupLayout(0), entries: [{ buffer: uniformBuf! }, { buffer: extraBuf! }, shapeView, weatherView, linWrapSampler!, lowWayDummyView!, heap].map((resource, binding) => ({ binding, resource })) });
          lowWay = { pipe: lowWayPipe, groupFor: lowGroupFor, group: lowGroupFor(heaps.heap, heaps.anvil, heaps.way), view: lowWayDummyView };
        }
        const defShaft = dev.createTexture({ label: "sky-shafts-default", size: [1, 1], format: "rgba16float", usage: GPU_TEX.TEXTURE_BINDING | GPU_TEX.COPY_DST });
        dev.queue.writeTexture({ texture: defShaft }, new Uint16Array([0x3c00, 0x3c00, 0x3c00, 0x5a40]), { bytesPerRow: 8 }, [1, 1]);
        textures.push(defShaft);
        defaultShaftView = defShaft.createView();
        if (shaftsOpt) {
          shadeMips = new ShadeMips(dev, textures);
          if (!anywhere) shaftsPass = new ShaftsPass(dev, textures, buffers);
        }
        if (reflectionsOpt) {
          roundSky = new RoundSky(dev, textures, buffers, roundNodes);
          roundStaticRes = {
            uni: uniformBuf, extra: extraBuf, shape: shapeView, detail: detailView, sunWay: wayView,
            weather: weatherView, trans: transView, lowWay: lowWayDummyView!,
            linWrap: linWrapSampler, linClamp: linClampSampler, skySampler: skyViewSampler,
            shadeMips: shadeMips?.view ?? defaultShaftView!, multi: multiView,
          };
        }
        passClock = new PassClock(dev);
      }

      skyExternal = new THREE.ExternalTexture(skyViewGpuTex);
      skyExternal.wrapS = THREE.RepeatWrapping;
      skyExternal.wrapT = THREE.ClampToEdgeWrapping;
      skyExternal.minFilter = skyExternal.magFilter = THREE.LinearFilter;
      skyExternal.generateMipmaps = false;
      transExternal = new THREE.ExternalTexture(transTex);
      transExternal.wrapS = transExternal.wrapT = THREE.ClampToEdgeWrapping;
      transExternal.minFilter = transExternal.magFilter = THREE.LinearFilter;
      transExternal.generateMipmaps = false;

      fluidAdvectPipe = fAdvPipe;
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
      transPipe = tPipe;
      transBg = dev.createBindGroup({ layout: tBgl, entries: [{ binding: 1, resource: { buffer: extraBuf } }, { binding: 5, resource: transView }] });
      multiPipe = mPipe;
      multiBg = dev.createBindGroup({ layout: mBgl, entries: [{ binding: 1, resource: { buffer: extraBuf } }, { binding: 2, resource: linClampSampler }, { binding: 3, resource: transView }, { binding: 5, resource: multiView }] });
      skyLutPipe = sPipe;
      skyLutBg = dev.createBindGroup({ layout: sBgl, entries: [{ binding: 0, resource: { buffer: uniformBuf } }, { binding: 1, resource: { buffer: extraBuf } }, { binding: 2, resource: linClampSampler }, { binding: 3, resource: transView }, { binding: 4, resource: multiView }, { binding: 5, resource: skyVView }] });

      if (anywhere) {
        groundViewTex = dev.createTexture({ label: "sky-skyview-ground", size: [192, 108], format: "rgba16float", usage: GPU_TEX.STORAGE_BINDING | GPU_TEX.TEXTURE_BINDING });
        groundBuf = dev.createBuffer({ label: "sky-extra-ground", size: EXTRA_LONG * 16, usage: GPU_BUF.UNIFORM | GPU_BUF.COPY_DST });
        textures.push(groundViewTex);
        buffers.push(groundBuf);
        groundBg = dev.createBindGroup({
          layout: sBgl,
          entries: [{ binding: 0, resource: { buffer: uniformBuf } }, { binding: 1, resource: { buffer: groundBuf } }, { binding: 2, resource: linClampSampler }, { binding: 3, resource: transView }, { binding: 4, resource: multiView }, { binding: 5, resource: groundViewTex.createView() }],
        });
        groundExternal = smoothly(groundViewTex, THREE.RepeatWrapping);
        groundExternal.wrapT = THREE.ClampToEdgeWrapping;
        weatherExternal = smoothly(weatherTex, THREE.RepeatWrapping);
      }

      let bsmView: GPUTextureView | null = null;
      if (landShade) {
        await landShade.startAsync(renderer, { device: dev, heap: heaps!.heap, stormWay: heaps!.way, shape: shapeView, detail: detailView, weather: weatherView, sampler: linWrapSampler, textures, buffers, timed }, () => disposed);
        if (disposed) return;
      } else {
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
        const bfBgl = dev.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPU_STAGE.COMPUTE, texture: { sampleType: "float", viewDimension: "2d" } },
            { binding: 1, visibility: GPU_STAGE.COMPUTE, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d" } },
          ],
        });
        [bsmPipe, bsmFilterPipe] = await Promise.all([
          makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bsmBgl] }), compute: { module: dev.createShaderModule({ code: BEER_SHADOW_MAP_WGSL }), entryPoint: "bakeBeerShadowMap" } }),
          makeCompute({ layout: dev.createPipelineLayout({ bindGroupLayouts: [bfBgl] }), compute: { module: dev.createShaderModule({ code: FILTER_BEER_SHADOW_WGSL }), entryPoint: "filterBeerShadowMap" } }),
        ]);
        if (disposed) return;
        bsmBgs = [0, 1].map((ri) =>
          dev.createBindGroup({
            layout: bsmBgl,
            entries: [{ binding: 0, resource: { buffer: uniformBuf! } }, { binding: 1, resource: { buffer: extraBuf! } }, { binding: 2, resource: shapeView }, { binding: 3, resource: fluidViews[ri] }, { binding: 4, resource: weatherView }, { binding: 5, resource: linWrapSampler! }, { binding: 6, resource: bsmRawView }],
          }),
        );
        bsmFilterBg = dev.createBindGroup({ layout: bfBgl, entries: [{ binding: 0, resource: bsmRawView }, { binding: 1, resource: bsmView }] });
      }
      progress(0.75);

      const firstNow = initialWeather?.at(0);
      const firstText: SkyText = firstNow ? textFor(firstNow.kind, firstNow.middle, firstNow.ice, firstNow.storms.length) : "fair";
      const wantAllNow = Boolean(options.weather && typeof options.weather === "object" && "at" in options.weather);

      if (anywhere) {
        carryPass = new CarryPass(dev, linClampSampler, true, buffers);
        const shaftsBgl = shaftsOpt ? createShaftsLayout(dev) : undefined;
        shared = {
          device: dev, uni: uniF32, extra: extraF32, moment: { eye: [0, 0, 0], blown: [0, 0], seed: 0, clouds: [], light: [], key: "" }, shift: [0, 0, 0], pipes: new Map(), carry: carryPass, text: firstText, coming: [], night: false, timed, textures, buffers,
          viewClock: {
            begin: (px) => Boolean(!insides?.clock && passClock?.beginView(px)),
            end: (e) => passClock?.endFrame(e) ?? null,
            finish: (slot) => { passClock?.scheduleRead(slot as never, typeof performance !== "undefined" ? performance.now() / 1000 : 0); },
          },
          shafts: {
            enabled: shaftsOpt, steps: 24, div: 4, multiIsNight: false,
            shadeMips: shadeMips?.view ?? defaultShaftView!,
            multi: multiView, defaultView: defaultShaftView!,
            bgl: shaftsBgl, pipe: null,
            landParams: () => landShade!.params(),
          },
          maps: { 0: { buffer: uniformBuf }, 1: { buffer: extraBuf }, 2: shapeView, 3: detailView, 4: wayView!, 5: weatherView, 6: transView, 7: skyVView, 8: lowWayDummyView!, 9: linWrapSampler, 10: linClampSampler, 11: skyViewSampler, 13: groundViewTex!.createView(), 15: heaps!.heap, 16: heaps!.anvil, 17: heaps!.way },
        };
        const builtShaftsPipe = shaftsBgl ? compileShaftsPipeline(dev, shaftsBgl).then((p) => { if (shared?.shafts) shared.shafts.pipe = p; }) : Promise.resolve();
        await Promise.all([carryPass.prepare(), prepareAnywherePipes(shared, firstText, wantAllNow, nightAllowed), nightAllowed ? ensureNightLuts() : Promise.resolve(), shadeMips ? shadeMips.prepare() : Promise.resolve(), builtShaftsPipe, roundSky ? roundSky.prepare() : Promise.resolve(), starsWanted(options.night) ? ensureStars(options.night) : Promise.resolve()]);
        if (disposed) return;
        if (heaps && firstNow && (firstNow.kind.towers > 0 || firstNow.storms.length > 0)) {
          if (await heaps.prepare(Math.max(firstNow.storms.length, 1)) && !disposed) heaped(heaps);
        }
        if (disposed) return;
        readyDone = true;
        progress(1);
        finishReady(sky);
        if (!wantAllNow) for (const p of shared.pipes.values()) p.march.preload("all");
        return;
      }

      carryPass = new CarryPass(dev, linClampSampler, false, buffers);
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
          { binding: 8, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float", viewDimension: domes ? "3d" : "2d" } },
          { binding: 9, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 10, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          { binding: 11, visibility: GPU_STAGE.FRAGMENT, sampler: { type: "filtering" } },
          ...(domes ? [
            { binding: 12, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const, viewDimension: "2d" as const } },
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
      rayEntries = [0, 1].map((ri) => [
        { binding: 0, resource: { buffer: uniformBuf! } },
        { binding: 1, resource: { buffer: extraBuf! } },
        { binding: 2, resource: shapeView },
        { binding: 3, resource: detailView },
        { binding: 4, resource: wayView ?? fluidViews[ri] },
        { binding: 5, resource: weatherView },
        { binding: 6, resource: transView },
        { binding: 7, resource: skyVView },
        { binding: 8, resource: domes ? lowWayDummyView! : (bsmView ?? transView) },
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
            { binding: 10, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const } },
            { binding: 11, visibility: GPU_STAGE.FRAGMENT, texture: { sampleType: "float" as const } },
          ] : []),
        ],
      });
      const taaDesc: GPURenderPipelineDescriptor = {
        layout: dev.createPipelineLayout({ bindGroupLayouts: [taaBgl] }),
        vertex: { module: taaMod, entryPoint: "vsMain" },
        fragment: { module: taaMod, entryPoint: "fsMain", targets: [{ format: "rgba16float" }, { format: "rgba16float" }, { format: "r16float" }] },
        primitive: { topology: "triangle-list" },
      };
      const builtTaa = makeRender(taaDesc);
      const builtRay = rayPipes ? rayPipes.ready(firstText) : makeRender(rays(dev.createShaderModule({ code: CLOUD_RAYMARCH_WGSL })));
      const builtNightRay = rayPipes && nightAllowed ? rayPipes.ready(firstText, true) : Promise.resolve(null);
      const builtAll = rayPipes && wantAllNow && firstText !== "all" ? rayPipes.ready("all") : Promise.resolve(null);
      const [tp, rp] = await Promise.all([builtTaa, builtRay, builtNightRay, builtAll, nightAllowed ? ensureNightLuts() : Promise.resolve(), carryPass.prepare(), hidden ? hidden.prepare() : Promise.resolve(), shadeMips ? shadeMips.prepare() : Promise.resolve(), shaftsPass ? shaftsPass.prepare() : Promise.resolve(), roundSky ? roundSky.prepare() : Promise.resolve(), starsWanted(options.night) ? ensureStars(options.night) : Promise.resolve()]);
      if (disposed) return;
      taaPipe = tp;
      if (!rayPipes) rayPipe = rp;
      if (heaps && firstNow && (firstNow.kind.towers > 0 || firstNow.storms.length > 0)) {
        if (await heaps.prepare(Math.max(firstNow.storms.length, 1)) && !disposed) heaped(heaps);
      }
      if (disposed) return;
      readyDone = true;
      progress(1);
      finishReady(sky);
      if (rayPipes && !wantAllNow) rayPipes.preload("all");
    } catch (error) {
      if (disposed) return;
      const err = error instanceof CloudsError ? error : error instanceof Error ? error : new Error(String(error));
      failReady(err);
    }
  };

  const groupRays = () => { rayBgs = rayEntries.map((entries) => device!.createBindGroup({ layout: rayBgl!, entries: hidden ? [...entries, { binding: 12, resource: hidden.view }] : entries })); };
  /** What reads the shapes of towers and storms is told where they are now. */
  const heaped = ({ heap, anvil, way }: Heaps) => {
    sunWay!.group = sunWay!.groupFor(heap);
    if (lowWay) lowWay.group = lowWay.groupFor(heap, anvil, way);
    landShade!.heaps(heap, way);
    if (shared) shared.maps = { ...shared.maps, 15: heap, 16: anvil, 17: way };
    for (const entries of rayEntries) for (const e of entries) if (e.binding >= 15) e.resource = e.binding === 15 ? heap : e.binding === 16 ? anvil : way;
    if (rayBgs.length) groupRays();
  };
  const ensureRenderTargets = (w: number, h: number, eyeRatio = 1, shaftsDiv = 4): boolean => {
    if (!device || !taaBgl || !linClampSampler) return false;
    const nextW = Math.max(320, Math.round(w));
    const nextH = Math.max(200, Math.round(h));
    if (currTex && fullW === nextW && fullH === nextH) {
      if (shaftsPass && shaftsPass.fit(fullW, fullH, shaftsDiv) && historyViews && ageViews && currView && farView) {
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
              { binding: 10, resource: shaftsPass?.aView ?? defaultShaftView! },
              { binding: 11, resource: shaftsPass?.bView ?? defaultShaftView! },
            ] : []),
          ],
        })) as [GPUBindGroup, GPUBindGroup];
      }
      return false;
    }

    const killTex = (t: GPUTexture | null) => {
      if (!t) return;
      const idx = textures.indexOf(t);
      if (idx >= 0) textures.splice(idx, 1);
      t.destroy();
    };
    const prevIdx = 1 - pingIdx;
    const hadCarry = Boolean(currTex && frameIndex > 0 && historyViews && pictureView && ageViews && carryPass);
    const oldSrc = hadCarry ? { width: fullW, height: fullH, history: historyViews![prevIdx], picture: pictureView!, age: ageViews![prevIdx] } : null;
    const oldCurr = currTex, oldFar = farTex, oldAge = ageTex, oldHistory = historyTex, oldPicture = pictureTex;

    screenExternal?.dispose();
    mirrorExternal?.dispose();
    activeReflHdrTex = placeholderReflHdr;
    reflActive = false;

    fullW = nextW;
    fullH = nextH;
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

    let carried = false;
    if (oldSrc && carryPass) {
      const enc = device.createCommandEncoder({ label: "sky-carry" });
      carried = carryPass.run(enc, oldSrc, { history: historyViews[prevIdx], picture: pictureView, age: ageViews[prevIdx] }, eyeRatio);
      if (carried) device.queue.submit([enc.finish()]);
    }
    killTex(oldCurr);
    killTex(oldFar);
    oldAge?.forEach(killTex);
    if (oldHistory) {
      killTex(oldHistory[0]);
      killTex(oldHistory[1]);
    }
    killTex(oldPicture);

    if (shaftsPass) shaftsPass.fit(fullW, fullH, shaftsDiv);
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
          { binding: 10, resource: shaftsPass?.aView ?? defaultShaftView! },
          { binding: 11, resource: shaftsPass?.bView ?? defaultShaftView! },
        ] : []),
      ],
    })) as [GPUBindGroup, GPUBindGroup];
    if (!carried) frameIndex = 0;
    return carried;
  };

  // What the materials that ask the sky need of its picture and of its shadow.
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
  function timed(pass: string) { const timestampWrites = insides?.clock?.(pass) ?? passClock?.mark(pass); return timestampWrites && { timestampWrites }; }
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
  const through = anywhere ? transNode : null, ground = anywhere ? texture(groundOutTex) : null, weather = anywhere ? texture(weatherOutTex) : null, uAside = uniform(new THREE.Vector2()), uShift = uniform(new THREE.Vector3()).setGroup(renderGroup);
  const shaftBOutTex = new THREE.DataTexture(new Uint16Array([0x3c00, 0x3c00, 0x3c00, 0x3c00]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  shaftBOutTex.minFilter = shaftBOutTex.magFilter = THREE.LinearFilter;
  shaftBOutTex.needsUpdate = true;
  const shaftBNode = anywhere ? texture(shaftBOutTex) : undefined;
  const background = anywhere ? createBackground({
    geometry: skyGeo, transmittance: through!, weather: weather!, least: uLeast as unknown as Vec3, shade: shadeAt, beyond: beyondShadow, storms: stormShade!.at,
    air: (d, rows) => sampleSkyViewLutTsl(open, d, rows), groundAir: (d) => sampleSkyViewLutTsl(ground!, d), shaftB: shaftBNode,
  }) : null;
  const mesh = background?.mesh ?? buildSkyCompositeMesh(skyGeo, placeholderHdr, uSkySize, uSkyGain, uLeast);
  starParent = mesh;
  /** What draws with the shadow's map after this sky is gone, too. */
  const lights = new Set<THREE.Light>();
  const firstView = () => { const view = overs.values().next().value?.view; if (!view) throw new Error("webgpu-clouds: nothing has been drawn over yet"); return view; };
  const sky: Sky = {
    mesh,
    ready: readyPromise,
    get failed() { return failedError; },
    get weather() { return ownedWeather; },
    get quality() { return qualitySetting; },
    set quality(next: QualitySetting) {
      if (typeof next === "string") rungOf(next);
      qualitySetting = next;
      autoState = restAuto(autoState);
      resetNoStamp();
      noStampGaveUp = false;
      lastHeightChange = -Infinity;
    },
    get timings() { return passClock?.timings() ?? null; },
    shadowMap: landShade?.shown ?? towersShade,
    get skyView() { return (skyExternal as unknown as THREE.Texture) ?? skyViewOutTex; },
    get transmittance() { return (transExternal as unknown as THREE.Texture) ?? transOutTex; },
    get environment() { return roundNodes.environmentNode as unknown as Vec3; },
    ambient(normal) { return roundNodes.sampleAmbient(normal); },
    async prepare(next?: WeatherName | CloudWeather | Weather) {
      if (disposed) return;
      if (boundRenderer) await readyPromise;
      if (disposed || !device) return;
      const target = next === undefined
        ? null
        : typeof next === "object" && "at" in next
          ? next.at(0)
          : weatherOf(next);
      const wantText: SkyText = target ? textFor(target.kind, target.middle, target.ice, target.storms.length) : "all";
      const jobs: Promise<unknown>[] = [];
      if (rayPipes) jobs.push(rayPipes.ready(wantText));
      if (shared) for (const p of shared.pipes.values()) jobs.push(p.march.ready(wantText));
      const needHeaps = !target || target.kind.towers > 0 || target.storms.length > 0;
      if (heaps && needHeaps) {
        jobs.push(heaps.prepare(Math.max(target?.storms.length ?? 1, 1)).then((changed) => { if (changed && !disposed) { heaped(heaps!); wayMade = null; } }));
      }
      await Promise.all(jobs);
    },
    // (The scene's places are not the sky's where `eye` has moved the one under the other.)
    transmission: anywhere ? (position) => transmission(position.add(uShift) as unknown as Vec3) : transmission,
    rain: !domes
      ? () => float(0) as unknown as THREE.Node<"float">
      : anywhere
        ? (position) => rainQuery!.at(position.add(uShift) as unknown as Vec3)
        : (position) => rainQuery!.at(position),
    shade(light) {
      const known = light as THREE.DirectionalLight & { colorNode?: unknown };
      if (shaded.has(light)) { if (shaded.get(light) !== sky) tell(says.shadeTwice()); return light; }
      if (boundRenderer !== null && frameIndex > 0 && light.parent !== null) tell(says.shadeLate());
      // (three.js takes such a node in place of the light's colour and strength, which are therefore told again. Its types do not know of it.)
      const own = uniform(new THREE.Color()).setGroup(renderGroup).onRenderUpdate((_, self) => { self.value.copy(light.color).multiplyScalar(light.intensity); });
      known.colorNode = own.mul(transmission(positionWorld.add(uShift) as unknown as Vec3));
      shaded.set(light, sky);
      lights.add(light);
      const gone = () => { light.removeEventListener("dispose", gone); lights.delete(light); if (disposed && lights.size === 0) sky.shadowMap.dispose(); };
      light.addEventListener("dispose", gone);
      return light;
    },
    color(direction, roughness = 0) {
      const rNode = typeof roughness === "number" ? float(roughness) : roughness;
      const far = dot(direction, uAhead), at = vec2(dot(direction, uRight), dot(direction, uUp)).div(max(far, 0.05)).div(uLens).sub(uAside);
      const uv = vec2(at.x.mul(0.5).add(0.5), float(0.5).sub(at.y.mul(0.5)));
      const inside = smoothstep(0.05, 0.12, far).mul(float(1).sub(smoothstep(0.92, 1, abs(at.x)))).mul(float(1).sub(smoothstep(0.92, 1, abs(at.y))));
      const sharp = float(1).sub(smoothstep(0.02, 0.18, rNode));
      const outside = roundNodes.sampleAround(direction, rNode as unknown as THREE.Node<"float">);
      const air = sampleSkyViewLutTsl(open, vec3(direction.x, max(direction.y, 0.004), direction.z));
      const drawn = seen.sample(clamp(uv, 0, 1)).level(float(0)), light = drawn.rgb.mul(SKY_HDR_GAIN);
      const inView = background ? air.add(background.sunLight(direction).mul(max(drawn.a.sub(0.025), 0).div(0.975)).div(max(drawn.a, 1e-4))).mul(drawn.a).add(light) : light;
      return mix(outside, inView, inside.mul(sharp)).add(uLeast) as unknown as Vec3;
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
    over(color, depth, { camera, haze } = {}) {
      if (!anywhere) throw says.over();
      const node: SkyOver = new SkyOver({
        shared: () => shared,
        least: uLeast as unknown as Vec3,
        air: (d) => sampleSkyViewLutTsl(open, d) as unknown as Vec3,
        drawn(by) {
          if (by !== overs.values().next().value || !by.view) return;
          const { ahead, right, up, lens } = by.view, map = by.mirrors[by.view.latest] as unknown as THREE.Texture;
          seen.value = activeReflHdrTex = map;
          if (shaftBNode && by.shaftBExternal) shaftBNode.value = by.shaftBExternal as unknown as THREE.Texture;
          reflActive = true;
          uAhead.value.copy(ahead); uRight.value.copy(right); uUp.value.copy(up); uLens.value.set(1 / lens[0], 1 / lens[1]); uAside.value.set(lens[2], lens[3]);
          curBasis = { forward: ahead.toArray(), right: right.toArray(), up: up.toArray(), tanHalfFov: 1 / lens[1], aspect: lens[1] / lens[0] };
        },
        ended(by) { const lent = by === overs.values().next().value; overs.delete(by); if (lent) { seen.value = activeReflHdrTex = placeholderReflHdr; if (shaftBNode) shaftBNode.value = shaftBOutTex; reflActive = false; } },
      }, color, depth, camera ?? null, haze);
      cameraOf(camera, depth, color); // (Says at once if there is none that will do.)
      overs.add(node);
      return node;
    },
    update(first: THREE.WebGPURenderer | THREE.PerspectiveCamera, second: THREE.PerspectiveCamera | VolumetricSkyFrame, third?: VolumetricSkyFrame) {
      if (disposed) { tell(says.disposed()); return; }
      const twoArg = boundRenderer !== null && third === undefined;
      const renderer = (twoArg ? boundRenderer! : first) as THREE.WebGPURenderer;
      const camera = (twoArg ? first : second) as THREE.PerspectiveCamera;
      const frame = (twoArg ? second : third!) as VolumetricSkyFrame;
      if (!readyDone) return;
      if (boundRenderer !== null && !anywhere) {
        if (mesh.parent !== null) noSceneUpdates = 0;
        else if (++noSceneUpdates === 120) tell(says.noScene());
      }
      if ((camera as unknown as { isOrthographicCamera?: boolean })?.isOrthographicCamera) throw says.camera();
      if (boundRenderer !== null && (typeof frame.time !== "number" || !Number.isFinite(frame.time))) throw says.time(frame.time);
      const wallNow = typeof performance !== "undefined" ? performance.now() / 1000 : Number.NaN;
      const wallDt = Number.isFinite(lastWallTime) && Number.isFinite(wallNow) ? wallNow - lastWallTime : Number.NaN;
      if (Number.isFinite(wallDt) && Number.isFinite(lastSimTime) && wallDt >= 0.004 && wallDt < 0.5 && inMilliseconds(frame.time - lastSimTime, wallDt)) {
        tell(says.milliseconds());
      }
      if (Number.isFinite(frame.time)) { lastWallTime = wallNow; lastSimTime = frame.time; }
      const dev = (renderer.backend as unknown as BackendAccess | undefined)?.device ?? null;
      if (!dev) return;
      ensureGpuInit(dev, renderer);
      if (initFailed || !device || !uniformBuf || !extraBuf) return;

      const told = weatherAt(frame.weather ?? ownedWeather ?? undefined, frame.time), hour = frame.air ?? CLEAR_DAY, air = told ? weathered(hour, told.now.air) : hour;
      const nightOpt = frame.night ?? options.night;
      if (nightOpt && hour.isNight) throw says.nightTwice();
      const visInput = frame.visibility ?? air.visibility;
      if (visInput !== undefined && !(typeof visInput === "number" && visInput > 0 && Number.isFinite(visInput))) throw says.visibility(visInput);
      const { coverage = told?.now.coverage ?? 0.45, kind = told?.now.kind ?? FAIR } = frame;
      const windAngleDeg = frame.wind?.from ?? frame.windAngleDeg ?? told?.now.wind.from ?? 245;
      const windSpeed = frame.wind?.speed ?? frame.windSpeed ?? told?.now.wind.speed ?? WIND;
      const sunDir = frame.sun !== undefined ? resolveSun(frame.sun) : computeSunDirection(air.sunElevationDeg, air.sunAzimuthDeg);
      const moonDir = frame.moon ? wayOf(frame.moon.toward, "moon.toward") : null;
      const moonSize = frame.moon ? (frame.moon.size ?? 1) * (frame.moon.distance && frame.moon.distance > 0 ? 384400 / frame.moon.distance : 1) : 0;
      camera.updateWorldMatrix(true, false);
      const [eyeX, eyeY, eyeZ] = frame.eye ?? _eye.setFromMatrixPosition(camera.matrixWorld).toArray();
      const high = Math.max(0, eyeY);
      const sunElevDeg = (Math.asin(clampRange(sunDir[1], -1, 1)) * 180) / Math.PI;
      const eyeEnabled = typeof nightOpt === "object" && nightOpt !== null && nightOpt.eye === false ? false : true;
      const townGlow: readonly [number, number, number] = typeof nightOpt === "object" && nightOpt !== null && nightOpt.glow ? nightOpt.glow : [0, 0, 0];
      const wantNightLuts = Boolean(domes && nightOpt && nightLuts);
      const nightLight = wantNightLuts
        ? lightOf({
            sun: steppedSun(sunDir),
            moon: moonDir ? { toward: steppedSun(moonDir), distance: frame.moon?.distance } : undefined,
            air,
            height: high,
            eye: eyeEnabled,
          })
        : null;
      const nightReady = Boolean(nightLuts && (!rayPipes || rayPipes.has(text, true)) && (!shared || [...shared.pipes.values()].every((p) => p.march.has(text, true))));
      const allowMoonKey = Boolean(nightLight && nightLight.moon > 0 && nightReady);
      const keyDir: [number, number, number] = allowMoonKey && moonDir ? moonDir : sunDir;
      const eyeNow = nightLight ? nightLight.eye : 1;
      const eyeRatio = prevEye > 0 && Number.isFinite(eyeNow / prevEye) ? eyeNow / prevEye : 1;
      lastEyeRatio = eyeRatio;
      const moonKeyNow = allowMoonKey ? 1 : 0;
      const keySwitched = moonKeyNow !== prevMoonKey;
      prevMoonKey = moonKeyNow;
      prevEye = eyeNow;
      if (keySwitched) { wayMade = null; lowWayMade = null; }
      let lightFollow = 0;
      if (domes && wantNightLuts && nightLight) {
        const cloudSun = airLeaves(air, 2400, sunDir[1]);
        const cloudSunLum = 0.2126 * cloudSun[0] + 0.7152 * cloudSun[1] + 0.0722 * cloudSun[2];
        if (prevSunDir !== null && prevLux > 0) {
          const dLux = Math.abs(Math.log(Math.max(nightLight.lux, 1e-6) / Math.max(prevLux, 1e-6)));
          const dCloud = cloudSunLum > 1e-4 && prevCloudSunLum > 1e-4
            ? Math.abs(Math.log(cloudSunLum / prevCloudSunLum))
            : Math.abs(cloudSunLum - prevCloudSunLum) > 1e-3 ? 0.1 : 0;
          const dSun = Math.hypot(sunDir[0] - prevSunDir[0], sunDir[1] - prevSunDir[1], sunDir[2] - prevSunDir[2]) * 12;
          const dKey = Math.max(
            Math.abs(nightLight.over[0] - prevKeyOver[0]),
            Math.abs(nightLight.over[1] - prevKeyOver[1]),
            Math.abs(nightLight.over[2] - prevKeyOver[2]),
          ) * 4;
          const lightDelta = Math.max(dLux, dCloud, dSun, dKey);
          lightFollow = THREE.MathUtils.smoothstep(lightDelta, 0.008, 0.06);
        }
        prevSunDir = [sunDir[0], sunDir[1], sunDir[2]];
        prevLux = nightLight.lux;
        prevCloudSunLum = cloudSunLum;
        prevKeyOver = [nightLight.over[0], nightLight.over[1], nightLight.over[2]];
      } else {
        prevSunDir = null;
        prevLux = 0;
        prevCloudSunLum = -1;
      }

      renderer.getDrawingBufferSize(_drawSize);
      const canvasW = _drawSize.x || 1280, canvasH = _drawSize.y || 720;
      if (prevCanvasW > 0 && (canvasW !== prevCanvasW || canvasH !== prevCanvasH)) { autoState = restAuto(autoState); resetNoStamp(); }
      prevCanvasW = canvasW; prevCanvasH = canvasH;

      // Drain non-blocking GPU timestamp samples and optional app load hint for `"auto"` quality
      const hasLoad = frame.load !== undefined && Number.isFinite(frame.load) && frame.load > 0;
      if (passClock) {
        const samples = passClock.drain();
        if (qualitySetting === "auto" && !hasLoad) {
          for (const sample of samples) {
            // Skip readback samples stamped before the latest `frame.load` reading so intermittent load switching never triggers a spurious reset.
            if (autoState.last !== null && sample.timeSec <= autoState.last) continue;
            autoState = feedAuto(autoState, { time: sample.timeSec, ms: sample.totalMs, slow: sample.slow });
          }
        }
      }
      if (qualitySetting === "auto" && hasLoad) {
        const nowSec = Number.isFinite(wallNow) ? wallNow : frame.time;
        autoState = feedAuto(autoState, { time: nowSec, ms: autoState.budget * frame.load!, slow: 1 });
      } else if (qualitySetting === "auto" && (!passClock || !passClock.supported) && !noStampGaveUp && Number.isFinite(wallDt)) {
        if (wallDt > 0.5) {
          resetNoStamp();
        } else if (wallDt >= 0.002) {
          noStampDts.push(wallDt);
          if (noStampDts.length > 120) noStampDts.shift();
          const checkDue = Number.isFinite(noStampCheckAt) ? wallNow >= noStampCheckAt && noStampDts.length >= 24 : noStampDts.length >= 120;
          if (checkDue) {
            const sorted = [...noStampDts].sort((a, b) => a - b);
            const med = sorted[Math.floor(sorted.length * 0.5)] || 1 / 60;
            const lateLimit = Math.max(1.5 * med, 1 / 50);
            const lateShare = noStampDts.filter((d) => d > lateLimit).length / noStampDts.length;
            if (noStampPrevLate >= 0) {
              if (lateShare > noStampPrevLate * (2 / 3)) {
                autoState = { ...restAuto(autoState), rung: Math.min(4, autoState.rung + 1) };
                noStampGaveUp = true;
              } else if (lateShare > 0.1 && autoState.rung > 0) {
                autoState = { ...restAuto(autoState), rung: autoState.rung - 1 };
                noStampPrevLate = lateShare;
                noStampCheckAt = wallNow + 4;
              } else {
                noStampPrevLate = -1;
                noStampCheckAt = Number.NaN;
              }
            } else if (lateShare > 0.1 && autoState.rung > 0) {
              autoState = { ...restAuto(autoState), rung: autoState.rung - 1 };
              noStampPrevLate = lateShare;
              noStampCheckAt = wallNow + 4;
            }
            noStampDts = [];
          }
        }
      }
      const effectiveRung = qualitySetting === "auto" ? autoState.rung : typeof qualitySetting === "string" ? rungOf(qualitySetting) : 4;
      const rung = RUNGS[effectiveRung];
      const targetSteps = options.steps !== undefined && qualitySetting !== "auto"
        ? options.steps
        : typeof qualitySetting === "object"
          ? clampRange(Math.round(qualitySetting.steps), 24, 128)
          : (anywhere ? rung.anywhere : rung.steps);
      if (activeSteps < targetSteps) activeSteps = Math.min(targetSteps, activeSteps + 1);
      else if (activeSteps > targetSteps) activeSteps = Math.max(targetSteps, activeSteps - 1);
      const targetHeight = typeof qualitySetting === "object" ? clampRange(qualitySetting.height, 0.25, 1) : rung.height;
      if (targetHeight !== activeHeight && (qualitySetting !== "auto" || !Number.isFinite(wallNow) || wallNow - lastHeightChange >= 4)) {
        activeHeight = targetHeight;
        lastHeightChange = Number.isFinite(wallNow) ? wallNow : 0;
      }
      activeShaftsDiv = effectiveRung <= 1 ? 6 : effectiveRung <= 3 ? 5 : effectiveRung === 4 ? 4 : 3;
      activeShaftsSteps = effectiveRung <= 1 ? 16 : effectiveRung <= 3 ? 20 : effectiveRung === 4 ? 24 : 28;
      if (shared?.shafts) { shared.shafts.div = activeShaftsDiv; shared.shafts.steps = activeShaftsSteps; }

      const share = frame.pictureHeight && _drawSize.y ? frame.pictureHeight / _drawSize.y : activeHeight;
      const dw = Math.max(320, Math.round(canvasW * share));
      const dh = Math.max(200, Math.round(canvasH * share));
      let carriedThisFrame = false;
      if (!anywhere) {
        carriedThisFrame = ensureRenderTargets(dw, dh, lastEyeRatio, activeShaftsDiv);
        if (!currView || !historyViews || !taaBgs) return;
      } else if (!shared) return;
      if (!insides && shared) insidesOf.set(sky, (insides = { device, domes, shared, bindings: () => shared!.maps, picture: () => firstView().picture!, fresh: () => firstView().fresh!, roundTexture: () => roundSky?.currentTexture() ?? null }));
      if (!insides) insidesOf.set(sky, (insides = { device, domes, bindings: () => Object.fromEntries(rayEntries[fluidReadIdx].map((e) => [e.binding, e.resource])), picture: () => pictureTex!, fresh: () => currTex!, roundTexture: () => roundSky?.currentTexture() ?? null }));

      // From the scene's places to the sky's.
      if (frame.eye) uShift.value.set(eyeX, eyeY, eyeZ).sub(_eye.setFromMatrixPosition(camera.matrixWorld)); else uShift.value.set(0, 0, 0);
      const bsmBasis = computeBeerShadowBasis(keyDir);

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
      const axis = told && frame.windAngleDeg === undefined && frame.wind?.from === undefined ? (told.now.axis * Math.PI) / 180 : windAng, axisX = Math.cos(axis), axisZ = Math.sin(axis);
      const lean = leanOf(domes ? DOMES_LEAN : TOWERS_LEAN, blown.way);
      const boilPhase = t * (domes ? 0.0045 : 0.038);
      const seed = frame.seed ?? 255;
      // How far eye and clouds have gone from each other since the last frame. After a leap, or under other clouds, the last picture is worth nothing;
      // while the light or the clouds go over into others it is still something to begin with, but not for long.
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

      uniF32[28] = keyDir[0];
      uniF32[29] = keyDir[1];
      uniF32[30] = keyDir[2];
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
      uniF32[59] = frame.steps ?? activeSteps;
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
      const useNightText = Boolean(domes && nightOpt && sunElevDeg < 12);
      if (domes && nightOpt) {
        if (!nightLuts) void ensureNightLuts();
        if (sunElevDeg < 20) {
          rayPipes?.preload(text, true);
          if (shared) for (const p of shared.pipes.values()) p.march.preload(text, true);
        }
      }
      if (shared) { shared.text = text; shared.coming = coming.texts; shared.night = useNightText; }
      const rayOwn = rayPipes ? rayPipes.pick(text, coming.texts, leapt, !!told, useNightText) : rayPipe;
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
      if (domes) extraF32[AT.sunSpread] = Math.min(Math.max(middle.cover * 3, extraF32[GREY_AT + 4] * 2, ice.veil * 2, storms.length > 0 ? 1 : 0), 1);
      const shaftsOn = shaftsOpt && frame.shafts !== false;
      if (domes) {
        const hz = visInput !== undefined ? extraHazePerKm(air, visInput) : 0;
        const duskW = wantNightLuts ? 1 - THREE.MathUtils.smoothstep(sunElevDeg, 6, 12) : 0;
        if (wantNightLuts !== usingNightLuts) {
          usingNightLuts = wantNightLuts;
          lutBaked = false;
          lastMediumKey = "";
          if (shared?.shafts) shared.shafts.multiIsNight = usingNightLuts;
        }
        extraF32[AT.haze] = hz;
        extraF32[AT.eye] = eyeNow;
        // CarryPass already scaled carried history into eyeNow space on resize frames; avoid double-multiplying in resolve.
        extraF32[AT.eyeRatio] = carriedThisFrame ? 1 : eyeRatio;
        extraF32.set(sunDir, AT.trueSun);
        extraF32[AT.moonShare] = moonKeyNow;
        extraF32.set(nightLight ? nightLight.over : [1, 1, 1], AT.keyOver);
        extraF32[AT.nightGlow] = wantNightLuts && sunElevDeg < 10 ? NIGHT_GLOW : 0;
        extraF32.set(moonDir ?? [0, -1, 0], AT.moonDir);
        extraF32[AT.shafts] = shaftsOn && extraF32[GREY_AT + 4] < 0.999 ? 1 : 0;
        extraF32[AT.hazeGiven] = visInput !== undefined ? 1 : 0;
        extraF32[AT.lightFollow] = lightFollow;
        extraF32.set(nightLight ? nightLight.sunOver : [1, 1, 1], AT.sunOver);
        extraF32[AT.duskW] = duskW;
        extraF32.set(nightLight ? nightLight.moonOver : [0, 0, 0], AT.moonOver);
        extraF32[AT.moonSize] = moonSize;
        extraF32.set(townGlow, AT.townGlow);
        extraF32[AT.lowWayMix] = 0;
        extraF32[AT.lowWayOn] = 0;
      }
      extraF32[55] = high;
      if (domes) {
        const shut = Math.min(extraF32[GREY_AT + 4] * 1.6, 1) * (1 - THREE.MathUtils.smoothstep((high - kind.base) / deepOf(kind), 0, 1));
        const leastFade = nightOpt ? 0.02 + 0.98 * THREE.MathUtils.smoothstep(sunElevDeg, -8, 0) : 1;
        uLeast.value.fromArray(LEAST_BLUE.map((v, i) => (v + (LEAST_GREY[i] - v) * shut) * leastFade));
      }
      extraF32.set([gone[0] + wind[0], gone[1], gone[2] + wind[1], changes ? 3 : 8], 60);
      // (The ice is drawn at a fixed height over the eye.)
      extraF32.set([gone[0] + wind[0] * 1.8, 0, gone[2] + wind[1] * 1.8, 0], 64);
      extraF32[58] = eyeX;
      extraF32[59] = eyeZ;

      // The way to a low sun is walked anew when the sun or the clouds are others, else every 16th frame; between, it goes with the air.
      let walks = false;
      let walksLow = false;
      if (sunWay) {
        const at = sunWayFor(keyDir, kind.base, deepOf(kind)), wayKey = `${sunStepKey(keyDir)}:${seed}:${uniF32[44].toFixed(3)}:${kindApart(kind).map((v) => v.toFixed(2)).join()}`, from: [number, number] = [eyeX + blown.x, eyeZ + blown.z];
        walks = at.much > 0 && (!wayMade || wayMade.key !== wayKey || (frameIndex & 15) === 0 || Math.hypot(from[0] - wayMade.from[0], from[1] - wayMade.from[1]) > 2500);
        if (walks) wayMade = { at, key: wayKey, from: sunWayMiddle(at, from) };
        const lies = wayMade?.at ?? at;
        extraF32.set([...lies.sun, ...lies.heading, ...from.map((v, i) => v - (wayMade?.from[i] ?? v)), ...lies.lies.slice(0, 3), at.much], 68);
        if (lowWay) {
          const lat = lowSunWayFor(keyDir, kind.base, deepOf(kind), shaftsOn, Boolean(nightOpt));
          walksLow = lat.active && (!lowWayMade || lowWayMade.key !== wayKey || (frameIndex & 15) === 0 || Math.hypot(from[0] - lowWayMade.from[0], from[1] - lowWayMade.from[1]) > 2500);
          if (walksLow) lowWayMade = { at: lat, key: wayKey, from: lowSunWayMiddle(lat, from) };
          const ll = lowWayMade?.at ?? lat;
          extraF32[AT.lowWayMix] = lat.mix;
          extraF32.set(ll.sun, AT.lowSun);
          extraF32[AT.lowRowMin] = ll.rowMin;
          extraF32.set(ll.heading, AT.lowHeading);
          extraF32.set([from[0] - (lowWayMade?.from[0] ?? from[0]), from[1] - (lowWayMade?.from[1] ?? from[1])], AT.lowOffset);
          extraF32[AT.lowReach] = ll.reach;
          extraF32[AT.lowRowSpan] = ll.rowSpan;
          extraF32[AT.lowSunTan] = ll.sunTan;
          extraF32[AT.lowWayOn] = lat.active ? 1 : 0;
        }
      }

      const enc = device.createCommandEncoder({ label: "sky-frame" });
      if (!insides?.clock) passClock?.beginFrame(`${text}:${useNightText ? "N" : "D"}:${extraF32[AT.shafts] > 0 ? "S" : "s"}`, dw * dh, Boolean(shared));
      if (heaps && !heaps.ready && coming.heaps && frameIndex > 0 && kind.towers <= 0 && storms.length === 0) {
        // (Those of a weather to come, a slice a frame.)
        if (heaps.make(enc, false, Math.max(...coming.of.map((w) => w.storms.length)))) { heaped(heaps); wayMade = lowWayMade = null; }
      } else if (heaps && (kind.towers > 0 || storms.length > 0)) {
        // (Until their shapes are there, so are none of them.)
        const come = heaps.make(enc, frameIndex === 0, storms.length);
        if (come) { heaped(heaps); wayMade = lowWayMade = null; }
        if (!heaps.ready) extraF32[KIND_AT + 25] = extraF32[106] = 0;
        else heaps.shade(enc, extraF32, keyDir, extraF32[KIND_AT + 25], timed);
      }
      // (After a leap of the eye there is no light of before to keep.)
      extraF32[67] = hidden?.update(renderer, enc, timed, frame.depth) && uniF32[15] < 0.5 ? 1 : 0;

      device.queue.writeBuffer(uniformBuf, 0, uniF32.buffer);
      device.queue.writeBuffer(extraBuf, 0, extraF32.buffer);

      const visKey = visInput !== undefined ? `:${(1000 / Math.max(visInput, 1)).toFixed(4)}` : "";
      const moonKey = nightOpt && moonDir && moonDir[1] > -0.05 && sunElevDeg < -2 ? `:${sunStepKey(moonDir)}` : "";
      const nightFlag = usingNightLuts ? (eyeEnabled ? "NE" : "Ne") : "D";
      const medKey = `${airKey(air)}${visKey}:${Math.round(eyeY / 25)}:${sunStepKey(sunDir)}${moonKey}:${nightFlag}`;
      const needLutBake = !lutBaked || medKey !== lastMediumKey;
      const activeTransPipe = usingNightLuts && nightLuts ? nightLuts.trans : transPipe;
      const activeMultiPipe = usingNightLuts && nightLuts ? nightLuts.multi : multiPipe;
      const activeSkyLutPipe = usingNightLuts && nightLuts ? nightLuts.sky : skyLutPipe;
      if (walks) {
        const p = enc.beginComputePass(timed("way to the sun"));
        p.setPipeline(sunWay!.pipe);
        p.setBindGroup(0, sunWay!.group);
        p.dispatchWorkgroups(WAY_SIZE[0] / 8, WAY_SIZE[1] / 8, 1);
        p.end();
      }
      if (walksLow && lowWay) {
        const p = enc.beginComputePass(timed("way to the low sun"));
        p.setPipeline(lowWay.pipe);
        p.setBindGroup(0, lowWay.group);
        p.dispatchWorkgroups(WAY_SIZE[0] / 8, WAY_SIZE[1] / 8, 1);
        p.end();
      }
      stormShade?.update(extraF32.subarray(104, 176), keyDir);
      rainQuery?.update(extraF32);
      const shadeRefreshed = landShade?.update(device, enc, timed, { uni: uniF32, extra: extraF32, sun: keyDir, eye: [eyeX, eyeY, eyeZ], blown: [blown.x, blown.z], seed, cover: uniF32[44], keySwitched }) ?? false;
      if (shadeMips && landShade && (shadeRefreshed || shadeMipsDirty)) {
        const gpuTex = landShade.params().gpuTex;
        if (gpuTex) { shadeMips.update(enc, gpuTex, timed); shadeMipsDirty = false; }
      }
      if (shared) {
        // The air and the clouds' shadow as they are for every eye; only the light round the eye changes as it climbs.
        shared.moment = now;
        shared.shift = [uShift.value.x, uShift.value.y, uShift.value.z];
        const airNow = `${key}${visKey}:${sunStepKey(sunDir)}${moonKey}:${nightFlag}`, heightNow = String(Math.round(high / 10)), airNew = airNow !== lastMediumKey;
        const bake = (pipe: GPUComputePipeline, group: GPUBindGroup, x: number, y: number) => { const p = enc.beginComputePass(timed("air")); p.setPipeline(pipe); p.setBindGroup(0, group); p.dispatchWorkgroups(x, y, 1); p.end(); };
        if (airNew) {
          const low = extraF32.slice();
          low[55] = 0;
          device.queue.writeBuffer(groundBuf!, 0, low);
          bake(activeTransPipe!, transBg!, 32, 8);
          bake(activeMultiPipe!, multiBg!, 4, 4);
          bake(activeSkyLutPipe!, groundBg!, 24, 14);
        }
        if (airNew || heightNow !== lastHeightKey) bake(activeSkyLutPipe!, skyLutBg!, 24, 14);
        if (roundSky && roundStaticRes && heaps) {
          const lp = landShade && extraF32[AT.shafts] > 0 ? landShade.params() : null;
          roundSky.step(enc, { ...roundStaticRes, skyView: groundViewTex!.createView(), heap: heaps.heap, anvil: heaps.anvil, stormWay: heaps.way }, {
            sun: sunDir, seed, coverage: uniF32[44], eye: [eyeX, high, eyeZ], time: t, eyeNow, leapt: leapt || keySwitched,
            shafts: lp ? { slide: lp.slide, phase: lp.phase, how: lp.how, multiIsNight: usingNightLuts } : undefined,
          }, timed);
        }
        const clockSlotA = passClock?.endFrame(enc) ?? null;
        device.queue.submit([enc.finish()]);
        passClock?.scheduleRead(clockSlotA, Number.isFinite(wallNow) ? wallNow : t);
        heaps?.tidy();
        [lastMediumKey, lastHeightKey] = [airNow, heightNow];
        open.value = skyExternal as unknown as THREE.Texture;
        through!.value = transExternal as unknown as THREE.Texture; ground!.value = groundExternal as unknown as THREE.Texture; weather!.value = weatherExternal as unknown as THREE.Texture;
        if (starsWanted(nightOpt)) {
          if (!starField) void ensureStars(nightOpt);
          const turnArr = frame.stars ? (Array.isArray(frame.stars) ? frame.stars : (frame.stars as THREE.Matrix3).elements) : undefined;
          starField?.update({ turn: turnArr, time: t, eye: eyeNow, eSun: air.sunIlluminance * starGainOf(nightOpt), eyeHighM: high, sunOver: nightLight?.sunOver ?? [1, 1, 1], width: canvasW, height: canvasH, tanHalfFov, sigmaPx: starSigmaOf(nightOpt), sunElevDeg, farZ: renderer.reversedDepthBuffer ? 0 : 1 });
        } else if (starField) {
          starField.mesh.visible = false;
        }
        lastCoverage = uniF32[44];
        [lastWindOffX, lastWindOffZ] = [blown.x + uniF32[56] * 55, blown.z + uniF32[57] * 55];
        const lidded = liddedOf(kind), closing = THREE.MathUtils.smoothstep(uniF32[44], 0.64, 0.86);
        background!.update({
          shift: shared.shift, eyeHigh: high, dot: (2 * tanHalfFov) / (_drawSize.y || 720), sun: sunDir, air, land: [...extraF32.subarray(40, 43)], sunLeft: (1 - uniF32[62]) * extraF32[135], faceLeft: extraF32[36],
          level: extraF32[KIND_AT + 16], shut: 0.46 + (extraF32[KIND_AT + 17] - 0.46) * lidded, lid: closing + (1 - closing) * lidded, base: kind.base, boil: boilPhase, onMap: [lastWindOffX, lastWindOffZ],
          haze: extraF32[AT.haze], shafts: extraF32[AT.shafts],
          eye: eyeNow, sunOver: nightLight?.sunOver, moonDir: moonDir ?? undefined, moonSize, moonOver: nightLight?.moonOver, nightOn: Boolean(nightOpt),
          duskW: extraF32[AT.duskW], moonShare: extraF32[AT.moonShare],
        });
        frameIndex++;
        return;
      }
      if (needLutBake) {
        lastMediumKey = medKey;
        lutBaked = true;
        if (activeTransPipe && transBg && activeMultiPipe && multiBg) {
          const tp = enc.beginComputePass(timed("air"));
          tp.setPipeline(activeTransPipe);
          tp.setBindGroup(0, transBg);
          tp.dispatchWorkgroups(32, 8, 1);
          tp.end();

          const mp = enc.beginComputePass(timed("air"));
          mp.setPipeline(activeMultiPipe);
          mp.setBindGroup(0, multiBg);
          mp.dispatchWorkgroups(4, 4, 1);
          mp.end();
        }
        if (activeSkyLutPipe && skyLutBg) {
          const sp = enc.beginComputePass(timed("air"));
          sp.setPipeline(activeSkyLutPipe);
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

      if (shaftsPass && shadeMips && landShade && extraF32[AT.shafts] > 0 && extraF32[GREY_AT + 4] < 0.999) {
        const lp = landShade.params();
        shaftsPass.run(enc, {
          uni: uniformBuf, extra: extraBuf,
          linClamp: linClampSampler!, linWrap: linWrapSampler!,
          shadeMips: shadeMips.view, trans: transTex!.createView(), multi: multiTex!.createView(),
          lowWay: lowWayDummyView!, far: farView!,
        }, { ...lp, steps: activeShaftsSteps, multiIsNight: usingNightLuts, isAnywhere: false }, timed);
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

      if (roundSky && roundStaticRes && heaps) {
        const lp = landShade && extraF32[AT.shafts] > 0 ? landShade.params() : null;
        roundSky.step(enc, { ...roundStaticRes, skyView: skyViewGpuTex!.createView(), heap: heaps.heap, anvil: heaps.anvil, stormWay: heaps.way }, {
          sun: sunDir, seed, coverage: uniF32[44], eye: [eyeX, high, eyeZ], time: t, eyeNow, leapt: leapt || keySwitched,
          shafts: lp ? { slide: lp.slide, phase: lp.phase, how: lp.how, multiIsNight: usingNightLuts } : undefined,
        }, timed);
      }

      const clockSlotG = passClock?.endFrame(enc) ?? null;
      device.queue.submit([enc.finish()]);
      passClock?.scheduleRead(clockSlotG, Number.isFinite(wallNow) ? wallNow : t);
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
      if (transExternal) transNode.value = transExternal as unknown as THREE.Texture;
      if (starsWanted(nightOpt)) {
        if (!starField) void ensureStars(nightOpt);
        const turnArr = frame.stars ? (Array.isArray(frame.stars) ? frame.stars : (frame.stars as THREE.Matrix3).elements) : undefined;
        starField?.update({ turn: turnArr, time: t, eye: eyeNow, eSun: air.sunIlluminance * starGainOf(nightOpt), eyeHighM: high, sunOver: nightLight?.sunOver ?? [1, 1, 1], width: canvasW, height: canvasH, tanHalfFov, sigmaPx: starSigmaOf(nightOpt), sunElevDeg, farZ: renderer.reversedDepthBuffer ? 0 : 1 });
      } else if (starField) {
        starField.mesh.visible = false;
      }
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
      passClock?.dispose();
      passClock = null;
      roundSky?.dispose();
      roundSky = null;
      roundNodes.dispose();
      if (starField) { mesh.remove(starField.mesh); starField.dispose(); starField = null; }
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
      shaftBOutTex.dispose();
      finishReady(sky);
    },
  };
  if (boundRenderer) void initAsync(boundRenderer);
  return sky;
}

/** Modern sky entry point: starts non-blocking pipeline compilation and startup bakes immediately; `await sky.ready` when ready. */
export function createSky(renderer: THREE.WebGPURenderer, options: SkyOptions = {}): Sky {
  return makeSkyInternal(renderer, options);
}

/** A sky with clouds for the whole screen. It draws with the renderer's own device, from the first `update` on. */
export function createVolumetricSky(options: VolumetricSkyOptions = {}): VolumetricSky {
  return makeSkyInternal(null, options) as unknown as VolumetricSky;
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
