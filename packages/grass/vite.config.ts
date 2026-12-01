import { resolve } from "node:path";
import { defineConfig } from "vite";
import { studioBridge } from "../../tooling/studio/bridge.ts";
import { checkSpecies } from "./src/index.ts";

// The lab is the only page: `pnpm dev` serves it, `pnpm build` makes a static copy of it in dist/.
export default defineConfig({
  base: "./",
  plugins: [
    studioBridge({
      project: "webgpu-grass",
      channel: "grass",
      validate: (state) => (state.species === undefined ? null : checkSpecies([state.species])),
    }),
  ],
  build: { rollupOptions: { input: { lab: resolve(import.meta.dirname, "lab/index.html") } }, target: "es2022" },
});
