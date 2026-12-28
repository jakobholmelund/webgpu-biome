// The site at biome.graphics, on Cloudflare: files alone, no code that runs there. In this folder:
//   pnpm build:site                      builds it into dist-site/, and stops if a place could not open: its trees are made first (README.md, "The lab and the site, from a clone")
//   cf deploy ./dist-site --dry-run      says what would go up, and sends nothing
//   cf deploy ./dist-site                puts it on the web
// (`cf` 1.4 knows how to put up a built folder; 1.0.0-beta.13 does not yet: `pnpm add -g cf@latest`.)
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "biome-graphics",
    compatibilityDate: "2026-12-27",
    assets: { notFoundHandling: "404-page" },
    domains: ["biome.graphics"],
    workersDev: false,
    previewUrls: false,
  },
});
