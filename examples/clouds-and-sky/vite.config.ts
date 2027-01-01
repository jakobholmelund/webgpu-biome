import { defineConfig } from "vite";

export default defineConfig({
  // BASE lets the check serve the production build under a subdirectory, as a host site would.
  base: process.env.BASE ?? "./",
  resolve: { dedupe: ["three"] },
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-clouds"],
  },
  build: { target: "es2022" },
});
