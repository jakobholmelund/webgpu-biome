// Deduplicate `three` and `three/*` across linked sibling packages (`webgpu-trees`, `webgpu-grass`)
// in Node 22 tests, matching `resolve: { dedupe: ["three"] }` in `vite.config.ts`.
import { registerHooks } from "node:module";

const biomeRoot = new URL("../package.json", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "three" || specifier.startsWith("three/")) {
      return nextResolve(specifier, { ...context, parentURL: biomeRoot });
    }
    return nextResolve(specifier, context);
  },
});
