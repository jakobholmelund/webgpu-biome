import { defineConfig } from "vite";

export default defineConfig({
  // BASE lets the check serve the production build under a subdirectory, as a host site would.
  base: process.env.BASE ?? "./",
  // webgpu-rocks finds its scan pictures with `new URL("./assets/…", import.meta.url)`. Vite's dev-time
  // dependency pre-bundling would move the module away from its assets, so serve it as it is.
  optimizeDeps: { exclude: ["webgpu-rocks"] },
  build: { target: "es2022" },
});
