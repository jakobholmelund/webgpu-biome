// WebGPU renderer initialization (with reversed depth, adapter limits, and async pipeline hooks).

import * as THREE from "three/webgpu";
import { makePipelinesAsync } from "./pipelines.ts";

export const REVERSED_DEPTH =
  typeof location === "undefined" || !new URLSearchParams(location.search).has("plaindepth");

export interface WebGpuBoot {
  renderer: THREE.WebGPURenderer;
  device: GPUDevice;
  hasAtomicVec2uMinMax: boolean;
  hasSubgroups: boolean;
  backendLabel: string;
  /** Disposes the Three.js renderer and destroys the externally owned `GPUDevice` (`renderer.dispose()` alone skips `device.destroy()`). */
  dispose: () => void;
}

export interface WebGpuBootOptions {
  antialias?: boolean;
  alpha?: boolean;
  timestamps?: boolean;
  onDeviceLost?: (reason: string) => void;
  /**
   * Build render/compute pipelines asynchronously (default `true`): `makePipelinesAsync`
   * hooks three.js so draws inside `pipelinesOf(renderer).async(...)` skip objects whose
   * pipeline is still compiling instead of stalling the frame. If three.js's internals
   * don't match the hook, boot logs one `console.warn` and pipelines build synchronously.
   * Pass `false` to build every pipeline synchronously, as three.js does by default; then
   * the hook is never installed, nothing is logged, and `pipelinesOf(renderer)` is `null`.
   * The library never reads the URL for this — a host may map e.g. `?pipelines=sync` here.
   */
  asyncPipelines?: boolean;
}

const MAX_STORAGE_BUFFER_BINDING_BYTES = 1024 * 1024 * 1024; // 1 GiB
const MAX_BUFFER_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const MAX_STORAGE_BUFFERS_PER_STAGE = 10;

const DESIRED_DEVICE_FEATURES = [
  // Core & Three.js WebGPUBackend features (preserves compatibilityMode === false)
  "core-features-and-limits",
  "depth-clip-control",
  "depth32float-stencil8",
  "texture-compression-bc",
  "texture-compression-bc-sliced-3d",
  "texture-compression-etc2",
  "texture-compression-astc",
  "texture-compression-astc-sliced-3d",
  "timestamp-query",
  "indirect-first-instance",
  "shader-f16",
  "rg11b10ufloat-renderable",
  "bgra8unorm-storage",
  "float32-filterable",
  "float32-blendable",
  "clip-distances",
  "dual-source-blending",
  "subgroups",
  "texture-formats-tier1",
  "texture-formats-tier2",
  // 64-bit depth+visId compute atomics (Apple9 / Vulkan / D3D12 SM 6.6)
  "atomic-vec2u-min-max",
] as const;

/** Build the `GPUDeviceDescriptor` requested from `adapter`, clamped to adapter support. */
export function buildWebGpuDeviceDescriptor(adapter: GPUAdapter): GPUDeviceDescriptor {
  const adapterFeatures = adapter.features as ReadonlySet<string>;
  const requiredFeatures: string[] = [];
  for (const name of DESIRED_DEVICE_FEATURES) {
    if (adapterFeatures.has(name)) {
      requiredFeatures.push(name);
    }
  }

  const limits = adapter.limits;
  const requiredLimits: Record<string, number> = {};
  if (typeof limits.maxSampledTexturesPerShaderStage === "number") {
    requiredLimits.maxSampledTexturesPerShaderStage = limits.maxSampledTexturesPerShaderStage;
  }
  if (typeof limits.maxSamplersPerShaderStage === "number") {
    requiredLimits.maxSamplersPerShaderStage = limits.maxSamplersPerShaderStage;
  }
  if (typeof limits.maxStorageBuffersPerShaderStage === "number") {
    requiredLimits.maxStorageBuffersPerShaderStage = Math.min(
      limits.maxStorageBuffersPerShaderStage,
      MAX_STORAGE_BUFFERS_PER_STAGE,
    );
  }
  let maxBufferSize: number | undefined;
  if (typeof limits.maxBufferSize === "number") {
    maxBufferSize = Math.min(limits.maxBufferSize, MAX_BUFFER_BYTES);
    requiredLimits.maxBufferSize = maxBufferSize;
  }
  if (typeof limits.maxStorageBufferBindingSize === "number") {
    const cap = maxBufferSize !== undefined
      ? Math.min(MAX_STORAGE_BUFFER_BINDING_BYTES, maxBufferSize)
      : MAX_STORAGE_BUFFER_BINDING_BYTES;
    const clamped = Math.min(limits.maxStorageBufferBindingSize, cap);
    // WebGPU requires maxStorageBufferBindingSize to be a multiple of 4 bytes.
    requiredLimits.maxStorageBufferBindingSize = Math.floor(clamped / 4) * 4;
  }

  return {
    requiredFeatures: requiredFeatures as GPUFeatureName[],
    requiredLimits,
  };
}

/**
 * Initialize `THREE.WebGPURenderer` on `canvas`, or return `null` (cloning `canvas` so
 * a caller with a WebGL2 fallback can still acquire a WebGL2 context).
 */
export async function initWebGpuRenderer(
  canvas: HTMLCanvasElement,
  options: WebGpuBootOptions = {},
): Promise<WebGpuBoot | null> {
  if (typeof navigator === "undefined" || !("gpu" in navigator)) return null;
  let adapter: GPUAdapter | null = null;
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  } catch {
    adapter = null;
  }
  if (!adapter) return null;

  let device: GPUDevice | null = null;
  let renderer: THREE.WebGPURenderer | null = null;
  const giveUp = (why: unknown): null => {
    console.warn("[webgpu] not available here:", why);
    try {
      renderer?.dispose();
    } catch {
      // Ignore partial init dispose failures.
    }
    try {
      device?.destroy();
    } catch {
      // Ignore partial device destroy failures.
    }
    canvas.replaceWith(canvas.cloneNode(false));
    return null;
  };

  try {
    device = await adapter.requestDevice(buildWebGpuDeviceDescriptor(adapter));
    renderer = new THREE.WebGPURenderer({
      canvas,
      device,
      antialias: options.antialias ?? true,
      ...(options.alpha !== undefined ? { alpha: options.alpha } : {}),
      powerPreference: "high-performance",
      trackTimestamp: options.timestamps ?? false,
      reversedDepthBuffer: REVERSED_DEPTH,
    } as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
    await renderer.init();
  } catch (err) {
    return giveUp(err);
  }

  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    return giveUp("three chose its WebGL2 backend");
  }

  const whenLost = renderer.onDeviceLost.bind(renderer);
  renderer.onDeviceLost = (info) => {
    whenLost(info);
    if (info.reason !== "destroyed") {
      options.onDeviceLost?.(`${info.api} device lost: ${info.message || info.reason || "no reason given"}`);
    }
  };

  if ((options.asyncPipelines ?? true) && !makePipelinesAsync(renderer)) {
    console.warn(
      "[webgpu] async pipeline building is off: this three.js build's renderer internals " +
        "(_pipelines.getForRender/getForCompute/isReady, backend.compute) don't match the hook, " +
        "so pipelines compile synchronously and may stall frames.",
    );
  }

  const deviceFeatures = device.features as ReadonlySet<string>;
  const hasAtomicVec2uMinMax = deviceFeatures.has("atomic-vec2u-min-max");
  const hasSubgroups = deviceFeatures.has("subgroups");

  const info = adapter.info;
  const chip = [info?.vendor, info?.architecture].filter(Boolean).join(" ");
  const backendLabel = chip ? `WebGPU · ${chip}` : "WebGPU";

  let disposed = false;
  return {
    renderer,
    device,
    hasAtomicVec2uMinMax,
    hasSubgroups,
    backendLabel,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      renderer?.setAnimationLoop(null);
      renderer?.dispose();
      // Three's WebGPUBackend skips device.destroy() when given an external device.
      device?.destroy();
    },
  };
}

/** Pure-WebGPU boot helper that throws if WebGPU is unavailable. */
export async function bootWebGpu(
  canvas: HTMLCanvasElement,
  options: WebGpuBootOptions = {},
): Promise<WebGpuBoot> {
  const boot = await initWebGpuRenderer(canvas, options);
  if (!boot) {
    throw new Error("WebGPU is not available in this browser.");
  }
  boot.renderer.setPixelRatio(Math.min(typeof devicePixelRatio === "number" ? devicePixelRatio : 1, 2));
  if (typeof innerWidth === "number" && innerWidth > 0 && innerHeight > 0) {
    boot.renderer.setSize(innerWidth, innerHeight, false);
  }
  return boot;
}
