import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { type Plugin, defineConfig, searchForWorkspaceRoot } from "vite";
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

/**
 * What is made beforehand (public/grove: baked trees and grounds) goes into a build under names that tell what is in
 * them, so that a visitor's copy may be kept for good, and in pieces that every host takes: Cloudflare's Workers serve no
 * file over 25 MiB. Of trees it takes the files without meshes (small/): the page builds those in a second or two, and
 * the way to it is less than half as long. It knows them all by `__MADE__` (lab/places/pack.ts); a dev server has them as
 * they lie.
 */
const PIECE = 16 * 2 ** 20;
function madeFiles(): Plugin {
  const from = resolve(import.meta.dirname, "public"), pieces = new Map<string, Buffer>();
  return {
    name: "biome-made-files",
    config(_, { command }) {
      if (command !== "build") return { define: { __MADE__: "{}" } };
      const made: Record<string, string[]> = {};
      for (const path of (readdirSync(from, { recursive: true }) as string[]).filter((p) => /\.(ctrees|grounds)$/.test(p) && !p.includes("small/")).sort()) {
        const small = resolve(from, path.replace(/([^/]+)$/, "small/$1")), file = readFileSync(existsSync(small) ? small : resolve(from, path)), name = path.split("/").at(-1)!.replace(/\.\w+$/, ""), hash = createHash("sha256").update(file).digest("base64url").slice(0, 8);
        const n = Math.ceil(file.length / PIECE);
        made[path] = Array.from({ length: n }, (_, i) => {
          const to = `assets/${name}-${hash}${n > 1 ? `.${i + 1}` : ""}${extname(path)}`;
          pieces.set(to, file.subarray(i * PIECE, (i + 1) * PIECE));
          return to;
        });
      }
      return { define: { __MADE__: JSON.stringify(made) }, build: { copyPublicDir: false } };
    },
    generateBundle() {
      for (const [fileName, source] of pieces) this.emitFile({ type: "asset", fileName, source });
    },
  };
}

/** The site's pages, beside this file; the lab's own lie in lab/. */
const page = (path: string) => resolve(import.meta.dirname, path);
const PAGES = { front: page("index.html"), grove: page("grove.html"), ground: page("ground.html"), studio: page("studio.html"), trees: page("trees.html"), flora: page("flora.html"), rocks: page("rocks.html") };
const LAB = {
  lab: page("lab/index.html"), gallery: page("lab/gallery.html"), redwood: page("lab/redwood.html"), flythrough: page("lab/flythrough.html"), photogrammetry: page("lab/photogrammetry.html"),
};

/**
 * What the site has beside its pages (`vite build --mode site`): how long a copy may be kept (Cloudflare reads `_headers`:
 * what lies in assets/ is called by what is in it), the pictures that a link to it is shown with, and its pages' list.
 */
function siteFiles(): Plugin {
  const shared = page("lab/assets/share");
  return {
    name: "biome-site-files",
    generateBundle() {
      const lay = (fileName: string, source: string | Buffer) => this.emitFile({ type: "asset", fileName, source });
      for (const name of readdirSync(shared)) lay(`share/${name}`, readFileSync(resolve(shared, name)));
      lay("_headers", ["/assets/*", "  Cache-Control: public, max-age=31536000, immutable", "/share/*", "  Cache-Control: public, max-age=86400", "/*", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: strict-origin-when-cross-origin", ""].join("\n"));
      lay("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
      lay("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.values(PAGES).map((p) => `  <url><loc>${SITE}${basename(p, ".html").replace("index", "")}</loc></url>`).join("\n")}\n</urlset>\n`);
    },
  };
}
const SITE = "https://biome.graphics/";

// The front page and its rooms lie beside this file; the lab is served at /lab/ in dev and emitted to dist/lab/index.html
// on build. `--mode site` builds the pages alone, as they are to lie on the web, into dist-site/.
export default defineConfig(({ mode }) => ({
  base: mode === "site" ? "/" : "./",
  plugins: [biomeStudioBridge(), madeFiles(), ...(mode === "site" ? [siteFiles()] : [])],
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
    ...(mode === "site" ? { outDir: "dist-site" } : {}),
    rollupOptions: { input: mode === "site" ? { ...PAGES, lost: page("404.html") } : { ...PAGES, ...LAB } },
    target: "es2022",
  },
}));
