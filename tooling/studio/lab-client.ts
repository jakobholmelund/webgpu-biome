// The studio transport's lab half: what a lab page calls to hear pushes and captures from its dev server's
// bridge (./bridge.ts). Browser-only; does nothing in a production build of the lab (no `import.meta.hot`).

export interface StudioShot {
  view: string;
  width: number;
  height: number;
  /** Base64 PNG, without the `data:` prefix. */
  data: string;
}

export interface StudioCaptureReply {
  ok: boolean;
  shots?: StudioShot[];
  error?: string;
  [key: string]: unknown;
}

export interface StudioClientOptions<State extends Record<string, unknown>> {
  /** The bridge's `channel` (`rocks`). */
  channel: string;
  /** Apply a pushed state (also called once at start with the last state pushed before the tab opened). */
  onPush(state: State, seq?: number): void | Promise<void>;
  /** Render the asked views and answer with PNGs. */
  onCapture(ask: State & { id: string; views?: string[]; maxPx?: number }): Promise<StudioCaptureReply>;
  /** Custom catch-up handler for GET `/__mcp/state` (for example biome's ordered command log). */
  onCatchUp?(body: Record<string, unknown>): void | Promise<void>;
}

export function connectStudio<State extends Record<string, unknown>>(hot: ViteHotContext | undefined, options: StudioClientOptions<State>): void {
  if (!hot) return;
  hot.on(`${options.channel}:mcp-push`, (raw) => {
    const msg = raw as { seq?: number; payload?: State } | undefined;
    if (msg?.payload) void options.onPush(msg.payload, msg.seq);
  });
  hot.on(`${options.channel}:mcp-capture`, (raw) => {
    const msg = raw as State & { id: string };
    void (async () => {
      let reply: StudioCaptureReply;
      try {
        reply = await options.onCapture(msg);
      } catch (err) {
        reply = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      await fetch(`/__mcp/capture-reply?id=${encodeURIComponent(msg.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(reply),
      });
    })();
  });
  void fetch("/__mcp/state")
    .then((r) => (r.ok ? r.json() : null))
    .then((res: Record<string, unknown> | null) => {
      if (!res) return;
      if (options.onCatchUp) void options.onCatchUp(res);
      else if (res.state) void options.onPush(res.state as State, typeof res.seq === "number" ? res.seq : undefined);
    })
    .catch(() => undefined);
}

/** A PNG of `canvas`, scaled to at most `maxPx` wide, as a studio shot. */
export function canvasShot(canvas: HTMLCanvasElement, view: string, maxPx = 768): StudioShot {
  const scale = Math.min(1, maxPx / Math.max(1, canvas.width));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(canvas.width * scale));
  out.height = Math.max(1, Math.round(canvas.height * scale));
  out.getContext("2d")!.drawImage(canvas, 0, 0, out.width, out.height);
  return { view, width: out.width, height: out.height, data: out.toDataURL("image/png").split(",")[1] ?? "" };
}

/** `import.meta.hot`, as far as this client uses it (so the file needs no Vite types of its own). */
export interface ViteHotContext {
  on(event: string, cb: (payload: unknown) => void): void;
}

/**
 * Let the page's other work run, without waiting for an animation frame: a tab out of view gets none, and
 * a studio capture must work there too. (A message is not throttled as a timer is in a background tab.)
 */
export function yieldToPage(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}
