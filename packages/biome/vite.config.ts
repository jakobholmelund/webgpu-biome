import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { type Plugin, defineConfig, searchForWorkspaceRoot } from "vite";
import { studioBridge } from "../../tooling/studio/bridge.ts";
import { createBridgeState } from "./lab/bridge-state.ts";
import { PLACE_NAMES } from "./lab/places/names.ts";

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
 * they lie. They are not in Git: a build without them says what makes them, and goes on.
 */
const PIECE = 16 * 2 ** 20;
/** What the studio has on its shelves (tools/cook-cards.mjs). */
const CARDS = JSON.parse(readFileSync(page("lab/assets/studio/cards.json"), "utf8")) as Record<"tree" | "rock", { id: string; name: string }[]>;
/** What a page cannot do without, or opens slower without, and what makes it (in this folder). */
const MADE: readonly { files: readonly string[]; by: string; without: string }[] = [
  { files: ["grove/trees.ctrees"], by: "node tools/cook-grove.mjs", without: "the grove cannot open" },
  { files: ["grove/jungle.ctrees"], by: "node tools/cook-grove.mjs --place jungle", without: "the jungle cannot open" },
  { files: ["grove/lake.ctrees"], by: "node tools/cook-grove.mjs --place lake", without: "the lake cannot open" },
  { files: CARDS.tree.map(({ id }) => `grove/studio/${id.replace(/\W+/g, "_")}.ctrees`), by: "node tools/cook-grove.mjs --place studio", without: "the studio grows these trees itself, which takes longer" },
  { files: ["desert", "jungle", "lake"].map((p) => `grove/${p}.grounds`), by: "node --import ./test/dedupe-three.mjs tools/cook-grounds.mjs", without: "these places make their grounds as they open, which takes longer" },
];
function madeFiles(): Plugin {
  const pieces = new Map<string, Buffer>();
  let from = "";
  return {
    name: "biome-made-files",
    config({ publicDir }, { command }) {
      if (command !== "build") return { define: { __MADE__: "{}" } };
      from = resolve(import.meta.dirname, publicDir || "public");
      const made: Record<string, string[]> = {};
      const there = existsSync(from) ? (readdirSync(from, { recursive: true }) as string[]).map((p) => p.replaceAll("\\", "/")) : [];
      for (const path of there.filter((p) => /\.(ctrees|grounds)$/.test(p) && !p.includes("small/")).sort()) {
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
    configResolved({ command, logger }) {
      if (command !== "build") return;
      const lacks = MADE.map((m) => ({ ...m, files: m.files.filter((f) => !existsSync(resolve(from, f))) })).filter((m) => m.files.length);
      if (!lacks.length) return;
      logger.warn([
        "", `Some files that are made beforehand are not in ${from}. The build goes on without them. To make them, in ${import.meta.dirname}:`,
        ...lacks.map(({ files, by, without }) => `  ${by}\n      ${files.length > 3 ? `${files.length} files` : files.join(", ")}: without ${files.length > 1 ? "them" : "it"} ${without}`), "",
      ].join("\n"));
    },
    generateBundle() {
      for (const [fileName, source] of pieces) this.emitFile({ type: "asset", fileName, source });
    },
  };
}

/** The site's pages, beside this file; the lab's own lie in lab/. */
function page(path: string): string { return resolve(import.meta.dirname, path); }
const PAGES = { front: page("index.html"), grove: page("grove.html"), ground: page("ground.html"), studio: page("studio.html"), trees: page("trees.html"), flora: page("flora.html"), rocks: page("rocks.html"), credits: page("credits.html") };
const LAB = {
  lab: page("lab/index.html"), gallery: page("lab/gallery.html"), redwood: page("lab/redwood.html"), flythrough: page("lab/flythrough.html"), photogrammetry: page("lab/photogrammetry.html"),
};

const plain = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
/** The photo scans, as the libraries' own lists have them (trees' SOURCES.md, rocks' ASSETS.md): rows for credits.html. */
function scanRows(): string {
  const rows: [name: string, address: string, by: string, use: string][] = [];
  let what = "";
  for (const line of readFileSync(page("../trees/assets/SOURCES.md"), "utf8").split("\n")) {
    if (line.startsWith("## ")) what = line.slice(3).trim();
    const cells = line.split("|").map((c) => c.trim()), link = cells[4]?.match(/^\[(?:ambientCG|Poly Haven): ([^\]]+)\]\((https:\/\/[^)]+)\)/);
    if (!link || (what !== "Bark" && what !== "Leaves") || !cells[6].startsWith("[CC0 1.0")) continue;
    const site = cells[4].startsWith("[ambientCG") ? "ambientCG" : "Poly Haven", by = cells[5].replace(/ \(.*/, "");
    rows.push([link[1], link[2], by === site ? site : `${by}, ${site}`, `${what}: ${cells[3].startsWith("a host's") ? "no tree of the library's now" : cells[3]}`]);
  }
  const trees = rows.length;
  for (const [, thing, name, id] of readFileSync(page("../rocks/ASSETS.md"), "utf8").matchAll(/^\| `(\w+)` \| "([^"]+)" \(`(\w+)`\) \|$/gm)) rows.push([name, `https://polyhaven.com/a/${id}`, "Poly Haven", `Rocks and dead wood: ${CARDS.rock.find(({ id }) => id === thing)?.name ?? thing}`]);
  if (!trees || rows.length === trees) throw new Error("credits.html: the lists of scans in ../trees/assets/SOURCES.md or ../rocks/ASSETS.md are written otherwise than scanRows (vite.config.ts) reads them");
  return rows.map(([name, address, by, use]) => `<tr><td><a href="${plain(address)}">${plain(name)}</a></td><td>${plain(by)}</td><td>${plain(use)}</td></tr>`).join("\n            ");
}
/**
 * The package's `sideEffects: false` is said of the library. A page of the lab does all its work as it is read: one that
 * another module fetches (lab/enter.ts) would be left empty.
 */
function wholePages(): Plugin {
  const lab = `${page("lab").replaceAll("\\", "/")}/`;
  return { name: "biome-whole-pages", apply: "build", transform: (code, id) => (id.startsWith(lab) && /\.ts$/.test(id) ? { code, map: null, moduleSideEffects: true } : null) };
}
/** What the pages take from files of their own: code that is type-checked as it is printed (tools/samples), and the scans' list. */
function pageParts(): Plugin {
  return {
    name: "biome-page-parts",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => html
        .replace(/<!-- sample (\w+) -->/g, (_, name: string) => plain(readFileSync(page(`tools/samples/${name}.ts`), "utf8").trimEnd()))
        .replace("<!-- scans -->", () => scanRows()),
    },
  };
}

/**
 * What the site has beside its pages (`vite build --mode site`): how long a copy may be kept (Cloudflare reads `_headers`:
 * what lies in assets/ is called by what is in it), the pictures that a link to it is shown with, its icons, its pages'
 * list, and an address for each of the places. Pages are called without their ending, as the host serves them.
 */
function siteFiles(): Plugin {
  const shared = page("lab/assets/share"), PLACE_PAGES = Object.entries(PLACE_NAMES).filter(([id]) => id !== "grove");
  const names = [...Object.values(PAGES).map((p) => basename(p, ".html").replace("index", "")), ...PLACE_PAGES.map(([id]) => id)];
  let say = (_: string) => {};
  return {
    name: "biome-site-files",
    configResolved({ logger }) { say = (text) => logger.info(text); },
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const own = html.match(/property="og:url" content="([^"]+)"/)?.[1];
        // (A page that asks not to be found has nothing to say of itself.)
        const more = own ? [
          `<link rel="canonical" href="${own}" />`, `<meta property="og:type" content="website" />`, `<meta property="og:site_name" content="Biome" />`,
          `<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`,
        ] : [];
        return html
          .replace(/href="\.\/grove\.html\?place=(\w+)"/g, 'href="./$1"')
          .replace(/href="\.\/(\w+)\.html(?=[#"])/g, 'href="./$1')
          .replace("</head>", `${[...more, `<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`].map((l) => `  ${l}\n  `).join("")}</head>`);
      },
    },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const lay = (fileName: string, source: string | Buffer) => this.emitFile({ type: "asset", fileName, source });
        for (const name of readdirSync(shared)) lay(`share/${name}`, readFileSync(resolve(shared, name)));
        for (const name of ["favicon.ico", "apple-touch-icon.png"]) lay(name, readFileSync(page(`lab/assets/front/${name}`)));
        lay("_headers", ["/assets/*", "  Cache-Control: public, max-age=31536000, immutable", "/share/*", "  Cache-Control: public, max-age=86400", "/*", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: strict-origin-when-cross-origin", ""].join("\n"));
        lay("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
        lay("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${names.map((n) => `  <url><loc>${SITE}${n}</loc></url>`).join("\n")}\n</urlset>\n`);

        const text = (file: (typeof bundle)[string]) => (file.type === "chunk" ? file.code : /\.(js|css|html|json|svg)$/.test(file.fileName) ? String(typeof file.source === "string" ? file.source : Buffer.from(file.source)) : "");
        // The places' own pages: the grove's, with another name and picture to it.
        const grove = bundle["grove.html"];
        if (!grove) throw new Error("the site has no grove.html to make the places' pages from");
        for (const [id, { name, title, says, alt }] of PLACE_PAGES) {
          const set = (html: string, from: RegExp, to: string) => { if (!from.test(html)) throw new Error(`grove.html has no ${from}`); return html.replace(from, () => to); };
          const meta = (html: string, key: string, value: string) => set(html, new RegExp(`(?<=(?:name|property)="${key}" content=")[^"]*`), plain(value));
          let html = set(set(set(text(grove), /<html lang="en"/, `<html lang="en" data-place="${id}"`), /<title>[^<]*/, `<title>${plain(name)} · Biome`), /(?<=rel="canonical" href=")[^"]*/, SITE + id);
          for (const [key, value] of [["description", says], ["og:title", title], ["og:description", says], ["og:url", SITE + id], ["og:image", `${SITE}share/${id}.jpg`], ["og:image:alt", alt]]) html = meta(html, key, value);
          lay(`${id}.html`, html);
        }
        // The libraries name more pictures than these pages show: what no page, script or style names stays at home.
        const words = Object.values(bundle).map(text).join("\n"), left = Object.values(bundle).filter((f) => f.type === "asset" && f.fileName.startsWith("assets/") && !text(f) && !words.includes(basename(f.fileName)));
        for (const { fileName } of left) delete bundle[fileName];
        if (left.length) say(`${left.length} files that nothing on the site asks for are left out`);
      },
    },
  };
}
const SITE = "https://biome.graphics/";

// The front page and its rooms lie beside this file; the lab is served at /lab/ in dev and emitted to dist/lab/index.html
// on build. `--mode site` builds the pages alone, as they are to lie on the web, into dist-site/.
export default defineConfig(({ mode }) => ({
  base: mode === "site" ? "/" : "./",
  plugins: [biomeStudioBridge(), madeFiles(), pageParts(), wholePages(), ...(mode === "site" ? [siteFiles()] : [])],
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
    // (The licences of the code that is built in, three.js's among them, go with it.)
    ...(mode === "site" ? { outDir: "dist-site", license: { fileName: "licences.txt" } } : {}),
    rollupOptions: { input: mode === "site" ? { ...PAGES, lost: page("404.html") } : { ...PAGES, ...LAB } },
    target: "es2022",
  },
}));
