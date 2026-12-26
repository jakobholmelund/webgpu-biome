import { resolve } from "node:path";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import { studioBridge } from "../../tooling/studio/bridge.ts";
import { createBridgeState } from "./lab/bridge-state.ts";

/**
 * Biome Studio MCP dev bridge: lets the unified MCP server push biome/climate/camera updates
 * live into the open `/lab/` browser tab, persist stand snapshots, and capture WebGPU PNGs.
 * Stripped cleanly from production builds (`apply: "serve"`).
 */
function biomeStudioBridge() {
  const bridge = createBridgeState();
  return studioBridge({
    project: "webgpu-biome",
    channel: "biome",
    stateStore: {
      status: () => ({ seq: bridge.view().seq }),
      view: () => ({ ...bridge.view() }),
      push: (payload) => {
        const pushed = bridge.push(payload);
        return { seq: pushed.seq, broadcast: pushed.message, reply: { duplicate: pushed.duplicate } };
      },
    },
    postRoutes: {
      "/__mcp/snapshot": (report) => ({
        kept: bridge.snapshot({
          seq: Number(report.seq),
          recipe: typeof report.recipe === "string" ? report.recipe : null,
          snapshot: report.snapshot,
        }),
      }),
    },
  });
}

// The lab is served at /lab/ in dev and emitted to dist/lab/index.html on build.
export default defineConfig({
  base: "./",
  plugins: [biomeStudioBridge()],
  resolve: {
    dedupe: ["three"],
  },
  optimizeDeps: {
    exclude: ["webgpu-stage", "webgpu-clusters", "webgpu-trees", "webgpu-grass", "webgpu-rocks", "webgpu-flora"],
  },
  worker: {
    format: "es",
  },
  server: {
    fs: {
      // The pnpm workspace root: webgpu-trees and webgpu-grass resolve through workspace links to
      // packages/trees and packages/grass, whose modules and assets are served from there.
      allow: [searchForWorkspaceRoot(import.meta.dirname)],
    },
  },
  build: {
    rollupOptions: {
      input: {
        front: resolve(import.meta.dirname, "index.html"),
        lab: resolve(import.meta.dirname, "lab/index.html"),
        gallery: resolve(import.meta.dirname, "lab/gallery.html"),
        grove: resolve(import.meta.dirname, "lab/grove.html"),
        ground: resolve(import.meta.dirname, "lab/ground.html"),
        studio: resolve(import.meta.dirname, "lab/studio.html"),
        redwood: resolve(import.meta.dirname, "lab/redwood.html"),
        flythrough: resolve(import.meta.dirname, "lab/flythrough.html"),
        photogrammetry: resolve(import.meta.dirname, "lab/photogrammetry.html"),
      },
    },
    target: "es2022",
  },
});
