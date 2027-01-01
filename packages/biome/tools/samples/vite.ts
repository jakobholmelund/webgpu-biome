import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: [
      "webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-flora",
      "webgpu-rocks", "webgpu-stage", "webgpu-clouds", "webgpu-clusters",
    ],
  },
});
