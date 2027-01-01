import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: { dedupe: ["three"] },
  build: { rollupOptions: { input: { lab: resolve(import.meta.dirname, "lab/index.html"), play: resolve(import.meta.dirname, "lab/play.html") } }, target: "es2022" },
});
