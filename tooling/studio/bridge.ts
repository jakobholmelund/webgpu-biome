// The studio transport's dev-server half: a Vite plugin that lets an MCP studio (or any script) reach a
// library's lab tab. Used by all five labs (trees, grass, rocks, flora, biome).
//
//   GET  /__mcp/status          { ok, project, seq, ... }: which library's lab this is, so a studio never
//                               pushes to another project's lab answering on the same port
//   GET  /__mcp/state           the last pushed state (or command-log view), for a tab opened/reloaded after
//   POST /__mcp/push            merge a state into the open tab(s); refused (400) if `validate` objects
//   POST /__mcp/capture         ask the open tab to render views and answer with PNGs (30 s timeout)
//   POST /__mcp/capture-reply   the tab's answer to a capture (?id=)
//
// The lab listens with `connectStudio` (./lab-client.ts). Stripped from production builds (`apply: "serve"`).

import type { IncomingMessage } from "node:http";
import type { Plugin } from "vite";

export interface StudioPushResult {
  seq: number;
  /** Sent on `${channel}:mcp-push` when non-null (null skips broadcasting, e.g. a duplicate commandId). */
  broadcast: { seq: number; payload: Record<string, unknown> } | null;
  /** Extra fields merged into the `POST /__mcp/push` JSON reply (`{ ok: true, seq, ...reply }`). */
  reply?: Record<string, unknown>;
}

export interface StudioStateStore {
  /** Fields merged into `GET /__mcp/status` alongside `{ ok: true, project }`. */
  status(): Record<string, unknown> & { seq: number };
  /** Fields merged into `GET /__mcp/state` alongside `{ ok: true }`. */
  view(): Record<string, unknown>;
  /** Record a validated push payload. */
  push(payload: Record<string, unknown>): StudioPushResult;
}

export interface StudioBridgeOptions {
  /** The library's package name, reported by /__mcp/status (`webgpu-rocks`). */
  project: string;
  /** Prefix of the HMR events the lab listens for (`rocks` → `rocks:mcp-push`, `rocks:mcp-capture`). */
  channel: string;
  /** Why a pushed or captured state cannot be applied (for example an invalid species preset), or null. */
  validate?: (state: Record<string, unknown>) => string | null;
  /** Custom state/command store (default: shallow-merged latest state). */
  stateStore?: StudioStateStore;
  /** Extra POST JSON routes (e.g. `"/__mcp/snapshot"` in biome), returning fields merged into `{ ok: true }`. */
  postRoutes?: Record<string, (body: Record<string, unknown>) => Record<string, unknown>>;
  /** Milliseconds a capture waits for the tab (default 30000: scans load, and a tab out of view is slow). */
  captureTimeoutMs?: number;
}

export function defaultStateStore(): StudioStateStore {
  let seq = 0;
  let latestState: Record<string, unknown> | null = null;
  return {
    status: () => ({ seq }),
    view: () => ({ seq, state: latestState }),
    push(payload) {
      latestState = { ...(latestState ?? {}), ...payload };
      seq++;
      return { seq, broadcast: { seq, payload } };
    },
  };
}

const readJson = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((ok, fail) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(parts).toString("utf8").trim();
      if (!raw) return ok({});
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) ok(parsed as Record<string, unknown>);
        else fail(new Error("expected a JSON object"));
      } catch (err) {
        fail(err);
      }
    });
    req.on("error", fail);
  });

export function studioBridge(options: StudioBridgeOptions): Plugin {
  const { project, channel } = options;
  const timeout = options.captureTimeoutMs ?? 30000;
  const store = options.stateStore ?? defaultStateStore();
  let captureSeq = 0;
  const pending = new Map<string, { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>();

  return {
    name: `${channel}-studio-bridge`,
    apply: "serve",
    configureServer(server) {
      const json = (res: import("node:http").ServerResponse, body: unknown, status = 200) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(body));
      };
      server.middlewares.use("/__mcp/status", (_req, res) => json(res, { ok: true, project, ...store.status() }));
      server.middlewares.use("/__mcp/state", (_req, res) => json(res, { ok: true, ...store.view() }));
      server.middlewares.use("/__mcp/push", async (req, res) => {
        if (req.method !== "POST") return json(res, { ok: false, error: "POST a JSON object" }, 405);
        try {
          const payload = await readJson(req);
          const why = options.validate?.(payload) ?? null;
          if (why) return json(res, { ok: false, error: why }, 400);
          const pushed = store.push(payload);
          if (pushed.broadcast) server.ws.send(`${channel}:mcp-push`, pushed.broadcast);
          json(res, { ok: true, seq: pushed.seq, ...(pushed.reply ?? {}) });
        } catch (err) {
          json(res, { ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
        }
      });
      for (const [route, handle] of Object.entries(options.postRoutes ?? {})) {
        server.middlewares.use(route, async (req, res) => {
          if (req.method !== "POST") return json(res, { ok: false, error: "POST a JSON object" }, 405);
          try {
            const body = await readJson(req);
            json(res, { ok: true, ...handle(body) });
          } catch (err) {
            json(res, { ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
          }
        });
      }
      server.middlewares.use("/__mcp/capture-reply", async (req, res) => {
        const id = new URL(req.url ?? "", "http://x").searchParams.get("id") ?? "";
        const wait = pending.get(id);
        if (!wait) return json(res, { ok: false, error: "no capture is waiting with this id" }, 404);
        clearTimeout(wait.timer);
        pending.delete(id);
        try {
          wait.resolve(await readJson(req));
          json(res, { ok: true });
        } catch (err) {
          wait.resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
          json(res, { ok: false, error: "bad capture reply" }, 400);
        }
      });
      server.middlewares.use("/__mcp/capture", async (req, res) => {
        if (req.method !== "POST") return json(res, { ok: false, error: "POST a JSON object" }, 405);
        try {
          const ask = await readJson(req);
          const why = options.validate?.(ask) ?? null;
          if (why) return json(res, { ok: false, error: why }, 400);
          const id = String(++captureSeq);
          const result = await new Promise((resolve) => {
            const timer = setTimeout(() => {
              pending.delete(id);
              resolve({ ok: false, error: `No ${project} lab tab answered within ${timeout / 1000} s. Start the lab and keep /lab/ open in a WebGPU browser tab.` });
            }, timeout);
            pending.set(id, { resolve, timer });
            server.ws.send(`${channel}:mcp-capture`, { id, ...ask });
          });
          json(res, result);
        } catch (err) {
          json(res, { ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
        }
      });
    },
  };
}
