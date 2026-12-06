// WebGPU renderer initialization (with reversed depth, adapter limits, and async pipeline hooks).

import * as THREE from "three/webgpu";
import { makePipelinesAsync } from "./pipelines.ts";

export const REVERSED_DEPTH =
  typeof location === "undefined" || !new URLSearchParams(location.search).has("plaindepth");

export interface WebGpuBoot {
  renderer: THREE.WebGPURenderer;
  backendLabel: string;
  dispose: () => void;
}

export interface WebGpuBootOptions {
  antialias?: boolean;
  timestamps?: boolean;
  onDeviceLost?: (reason: string) => void;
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

  let renderer: THREE.WebGPURenderer | null = null;
  const giveUp = (why: unknown): null => {
    console.warn("[webgpu] not available here:", why);
    try {
      renderer?.dispose();
    } catch {
      // Ignore partial init dispose failures.
    }
    canvas.replaceWith(canvas.cloneNode(false));
    return null;
  };

  try {
    renderer = new THREE.WebGPURenderer({
      canvas,
      antialias: options.antialias ?? true,
      powerPreference: "high-performance",
      trackTimestamp: options.timestamps ?? false,
      reversedDepthBuffer: REVERSED_DEPTH,
      requiredLimits: {
        maxSampledTexturesPerShaderStage: adapter.limits.maxSampledTexturesPerShaderStage,
        maxSamplersPerShaderStage: adapter.limits.maxSamplersPerShaderStage,
      },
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

  makePipelinesAsync(renderer);

  const info = adapter.info;
  const chip = [info?.vendor, info?.architecture].filter(Boolean).join(" ");
  const backendLabel = chip ? `WebGPU · ${chip}` : "WebGPU";

  return {
    renderer,
    backendLabel,
    dispose: () => {
      renderer?.setAnimationLoop(null);
      renderer?.dispose();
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
