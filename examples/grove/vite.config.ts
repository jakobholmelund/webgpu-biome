import { defineConfig } from "vite";

export default defineConfig({
  // BASE lets the check serve the production build under a subdirectory, as a host site would.
  base: process.env.BASE ?? "./",
  // Vite's dev server would bundle these libraries away from the files they load beside themselves, so they are left as they are.
  // three.js is named, so that the page and the libraries get the same copy of it.
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-flora", "webgpu-rocks", "webgpu-stage", "webgpu-clouds", "webgpu-clusters"],
  },
  build: { target: "es2022" },
});
