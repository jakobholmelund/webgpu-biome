// Whether this browser can draw what the site shows, and how that is said.

/** `none`: it has no WebGPU. `off`: it has, but gives no graphics card to draw with. */
export type NoGpu = "none" | "off";

/** What is told where the pages cannot be drawn. */
export const NO_GPU: Readonly<Record<NoGpu, string>> = {
  none: "Biome Graphics is drawn with WebGPU, which this browser does not have. A current Chrome on a computer has it.",
  off: "This browser has WebGPU but could not start it. Graphics acceleration may be off in its settings, or the graphics card is not supported.",
};

/** What keeps this browser from drawing, or null where nothing does. */
export async function noGpu(): Promise<NoGpu | null> {
  if (!("gpu" in navigator) || !navigator.gpu) return "none";
  return (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }).catch(() => null)) ? null : "off";
}
