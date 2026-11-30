import { type IncomingMessage } from "node:http";
import { resolve } from "node:path";
import { type Plugin, defineConfig, searchForWorkspaceRoot } from "vite";

/**
 * Biome Studio MCP dev bridge: lets the unified MCP server push biome/climate/camera updates
 * live into the open `/lab/` browser tab and capture WebGPU PNG snapshots (`POST /__mcp/capture`).
 * Stripped cleanly from production builds (`apply: "serve"`).
 */
function biomeMcpBridge(): Plugin {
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
  let latestState: Record<string, unknown> | null = null;
  const pendingCaptures = new Map<string, { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>();

  return {
    name: "biome-mcp-bridge",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__mcp/status", (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, project: "webgpu-biome", seq }));
      });
      server.middlewares.use("/__mcp/state", (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, seq, state: latestState }));
      });
      server.middlewares.use("/__mcp/push", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST JSON expected");
          return;
        }
        try {
          const payload = await readJson(req);
          latestState = { ...(latestState ?? {}), ...payload };
          seq++;
          server.ws.send("biome:mcp-push", { seq, payload });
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
          const result = await new Promise((resolveCapture) => {
            const timer = setTimeout(() => {
              pendingCaptures.delete(id);
              resolveCapture({
                ok: false,
                error: "No active /lab/ browser tab responded within 7s. Run `pnpm dev` and keep `/lab/` open in a WebGPU browser tab.",
              });
            }, 7000);
            pendingCaptures.set(id, { resolve: resolveCapture, timer });
            server.ws.send("biome:mcp-capture", { id, ...ask });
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

// The lab is served at /lab/ in dev and emitted to dist/lab/index.html on build.
export default defineConfig({
  base: "./",
  plugins: [biomeMcpBridge()],
  resolve: {
    dedupe: ["three"],
  },
  optimizeDeps: {
    exclude: ["webgpu-trees", "webgpu-grass", "webgpu-rocks", "webgpu-flora"],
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
        lab: resolve(import.meta.dirname, "lab/index.html"),
        gallery: resolve(import.meta.dirname, "lab/gallery.html"),
      },
    },
    target: "es2022",
  },
});
