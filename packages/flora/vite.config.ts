import { resolve } from "node:path";
import { defineConfig } from "vite";
import { studioBridge } from "../../tooling/studio/bridge.ts";
import { checkFloraSpecies } from "./src/preset.ts";

// The flora lab is the only page: `pnpm dev` serves it (with the studio bridge the MCP server talks to),
// `pnpm build` makes a static copy in dist/. A pushed or captured `species` preset is read with the same
// `checkFloraSpecies` the lab's own import uses.
export default defineConfig({
  base: "./",
  plugins: [
    studioBridge({
      project: "webgpu-flora",
      channel: "flora",
      validate: (state) => (state.species === undefined ? null : checkFloraSpecies(state.species)),
    }),
  ],
  build: { rollupOptions: { input: { lab: resolve(import.meta.dirname, "lab/index.html") } }, target: "es2022" },
});
