import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: {
    dedupe: ["three"],
    alias: [
      { find: /^webgpu-stage$/, replacement: resolve(import.meta.dirname, "../stage/src/index.ts") },
    ],
  },
  build: {
    rollupOptions: {
      input: {
        lab: resolve(import.meta.dirname, "lab/index.html"),
      },
    },
    target: "es2022",
  },
});
