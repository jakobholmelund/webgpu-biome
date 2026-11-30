import { execFileSync } from "node:child_process";
import { type IncomingMessage } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { type Plugin, defineConfig } from "vite";

/** The commit the files stand at, short, and "-dirty" if tracked files differ from it: what a gallery set is named by. */
function commit(): string {
  try {
    const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: import.meta.dirname, encoding: "utf8" }).trim() !== "";
    return head + (dirty ? "-dirty" : "");
  } catch {
    return "unknown";
  }
}

/**
 * For the gallery on the dev server: `GET /__gallery/commit` says the commit now (the files may have moved
 * on since the server started), and, when the server was started with GALLERY_OUT set to a folder,
 * `POST /__gallery/save?name=x.png` writes the body there, so a script can keep contact sheets without
 * a download. Nothing of this is in a build.
 */
function gallery(): Plugin {
  const out = process.env.GALLERY_OUT ? resolve(process.env.GALLERY_OUT) : null;
  return {
    name: "tree-gallery",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__gallery/commit", (_req, res) => {
        res.setHeader("content-type", "text/plain");
        res.end(commit());
      });
      server.middlewares.use("/__gallery/save", (req, res) => {
        const name = basename(new URL(req.url ?? "", "http://x").searchParams.get("name") ?? "");
        if (req.method !== "POST" || !out || !/^[\w.-]+\.(png|json)$/.test(name)) {
          res.statusCode = out ? 400 : 404;
          res.end(out ? "POST a .png or .json with ?name=" : "start the dev server with GALLERY_OUT=<folder> to save here");
          return;
        }
        const parts: Buffer[] = [];
        req.on("data", (c: Buffer) => parts.push(c));
        req.on("end", () => {
          mkdirSync(out, { recursive: true });
          const path = resolve(out, name);
          writeFileSync(path, Buffer.concat(parts));
          res.setHeader("content-type", "text/plain");
          res.end(path);
        });
      });
    },
  };
}

/**
 * Botanical Studio MCP dev bridge: lets an external MCP server push custom species/looks/scene updates
 * live into the open `/lab/` browser tab and request WebGPU PNG captures (`POST /__mcp/capture`).
 * Stripped cleanly from production builds (`apply: "serve"`).
 */
function mcpBridge(): Plugin {
  const readJson = (req: IncomingMessage): Promise<Record<string, unknown>> =>
    new Promise((ok, fail) => {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(parts).toString("utf8").trim();
        if (!raw) {
          ok({});
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          ok(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {});
        } catch (err) {
          fail(err);
        }
      });
      req.on("error", fail);
    });

  let seq = 0;
  let captureSeq = 0;
  const sessionSpecies = new Map<string, Record<string, unknown>>();
  const sessionScanLooks: Record<string, unknown> = {};
  let latestScene: Record<string, unknown> | null = null;
  const pendingCaptures = new Map<string, { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>();

  const snapshotState = () => {
    const upsertSpecies = [...sessionSpecies.values()];
    const hasLooks = Object.keys(sessionScanLooks).length > 0;
    if (!latestScene && upsertSpecies.length === 0 && !hasLooks) return null;
    return {
      ...(latestScene ?? {}),
      ...(upsertSpecies.length > 0 ? { upsertSpecies } : {}),
      ...(hasLooks ? { scanLooks: sessionScanLooks } : {}),
    };
  };

  return {
    name: "tree-mcp-bridge",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__mcp/status", (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, project: "webgpu-trees", seq, customSpecies: sessionSpecies.size }));
      });
      server.middlewares.use("/__mcp/state", (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, seq, state: snapshotState() }));
      });
      server.middlewares.use("/__mcp/push", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST JSON expected");
          return;
        }
        try {
          const payload = await readJson(req);
          if (Array.isArray(payload.upsertSpecies)) {
            for (const sp of payload.upsertSpecies) {
              if (typeof sp === "object" && sp !== null && typeof (sp as { name?: unknown }).name === "string") {
                sessionSpecies.set((sp as { name: string }).name, sp as Record<string, unknown>);
              }
            }
          }
          if (typeof payload.scanLooks === "object" && payload.scanLooks !== null && !Array.isArray(payload.scanLooks)) {
            Object.assign(sessionScanLooks, payload.scanLooks);
          }
          const rest = { ...payload };
          delete rest.upsertSpecies;
          delete rest.scanLooks;
          if (Object.keys(rest).length > 0) latestScene = { ...(latestScene ?? {}), ...rest };
          seq++;
          server.ws.send("trees:mcp-push", { seq, payload });
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ok: true, seq }));
        } catch (err) {
          res.statusCode = 400;
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
      server.middlewares.use("/__mcp/capture-reply", async (req, res) => {
        const id = new URL(req.url ?? "", "http://x").searchParams.get("id") ?? "";
        const pending = pendingCaptures.get(id);
        if (!pending) {
          res.statusCode = 404;
          res.end("no pending capture with this id");
          return;
        }
        clearTimeout(pending.timer);
        pendingCaptures.delete(id);
        try {
          const reply = await readJson(req);
          pending.resolve(reply);
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          pending.resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
          res.statusCode = 400;
          res.end("bad capture reply");
        }
      });
      server.middlewares.use("/__mcp/capture", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST JSON expected");
          return;
        }
        try {
          const ask = await readJson(req);
          const id = String(++captureSeq);
          const result = await new Promise((resolve) => {
            const timer = setTimeout(() => {
              pendingCaptures.delete(id);
              resolve({
                ok: false,
                error: "No active /lab/ browser tab responded within 7s. Run `pnpm dev` and keep `/lab/` open in a WebGPU browser tab for live captures.",
              });
            }, 7000);
            pendingCaptures.set(id, { resolve, timer });
            server.ws.send("trees:mcp-capture", { id, ...ask });
          });
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(result));
        } catch (err) {
          res.statusCode = 400;
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
    },
  };
}

// The lab and its gallery: `pnpm dev` serves them, `pnpm build` makes a static copy of them in dist/.
export default defineConfig({
  base: "./",
  define: { __COMMIT__: JSON.stringify(commit()) },
  plugins: [gallery(), mcpBridge()],
  build: {
    rollupOptions: { input: { lab: resolve(import.meta.dirname, "lab/index.html"), gallery: resolve(import.meta.dirname, "lab/gallery.html") } },
    target: "es2022",
  },
});
