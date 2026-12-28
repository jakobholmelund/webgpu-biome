import { defineConfig } from "vite";

export default defineConfig({
  // BASE lets the check serve the production build under a subdirectory, as a host site would.
  base: process.env.BASE ?? "./",
  // Vite's dev server would bundle webgpu-trees away from the files it loads beside itself, so it is left as it is.
  // three.js is named, so that the page and the library get the same copy of it.
  optimizeDeps: {
    include: ["three/webgpu", "three/tsl"],
    exclude: ["webgpu-trees"],
  },
  build: { target: "es2022" },
});
