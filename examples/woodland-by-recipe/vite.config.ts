import { defineConfig } from "vite";

export default defineConfig({
  // BASE lets the check serve the production build under a subdirectory, as a host site would.
  base: process.env.BASE ?? "./",
  // Biome's libraries find their pictures with `new URL("./assets/…", import.meta.url)`. Vite's dev-time
  // dependency pre-bundling would move the modules away from their assets, so serve them as they are.
  optimizeDeps: { exclude: ["webgpu-biome", "webgpu-trees", "webgpu-grass", "webgpu-rocks", "webgpu-flora"] },
  build: { target: "es2022" },
});
