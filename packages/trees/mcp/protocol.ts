// Zero-dependency Model Context Protocol (MCP) JSON-RPC server core & stdio framing.
// Pure ES2022 + DOM Web APIs (no `node:*` imports) so strict `tsc --noEmit` stays dependency-free.

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export type McpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface McpToolResult {
  content: McpContentBlock[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpToolDef {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<McpToolResult> | McpToolResult;
}

export interface McpResourceDef {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  read: () => Promise<string> | string;
}

export interface McpServerInfo {
  name: string;
  version: string;
  title?: string;
}

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

export class McpServer {
  private readonly info: McpServerInfo;
  private readonly tools = new Map<string, McpToolDef>();
  private readonly resources = new Map<string, McpResourceDef>();

  constructor(info: McpServerInfo) {
    this.info = info;
  }

  registerTool(tool: McpToolDef): void {
    this.tools.set(tool.name, tool);
  }

  registerResource(resource: McpResourceDef): void {
    this.resources.set(resource.uri, resource);
  }

  listTools(): Omit<McpToolDef, "handler">[] {
    return [...this.tools.values()].map(({ handler: _h, ...meta }) => meta);
  }

  listResources(): Omit<McpResourceDef, "read">[] {
    return [...this.resources.values()].map(({ read: _r, ...meta }) => meta);
  }

  async handleMessage(raw: unknown): Promise<JsonRpcResponse | null> {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } };
    }
    const req = raw as JsonRpcRequest;
    const hasId = req.id !== undefined && req.id !== null;
    const id = req.id ?? null;

    // Notifications (such as `notifications/initialized`) carry no `id` and expect no reply.
    if (!req.method || typeof req.method !== "string") {
      return hasId ? { jsonrpc: "2.0", id, error: { code: -32600, message: "Missing method" } } : null;
    }
    if (req.method.startsWith("notifications/") || !hasId) {
      return null;
    }

    const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
    const err = (code: number, message: string, data?: unknown): JsonRpcResponse => ({
      jsonrpc: "2.0",
      id,
      error: data !== undefined ? { code, message, data } : { code, message },
    });

    try {
      switch (req.method) {
        case "initialize": {
          const asked = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "";
          const protocolVersion = (SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : SUPPORTED_VERSIONS[0];
          return ok({
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
            },
            serverInfo: this.info,
          });
        }
        case "ping":
          return ok({});
        case "tools/list":
          return ok({ tools: this.listTools() });
        case "tools/call": {
          const name = typeof req.params?.name === "string" ? req.params.name : "";
          const tool = this.tools.get(name);
          if (!tool) return err(-32602, `Unknown tool: ${name}`);
          const args = typeof req.params?.arguments === "object" && req.params.arguments !== null && !Array.isArray(req.params.arguments)
            ? (req.params.arguments as Record<string, unknown>)
            : {};
          try {
            const res = await tool.handler(args);
            return ok(res);
          } catch (e) {
            return ok({
              content: [{ type: "text", text: `Error in ${name}: ${e instanceof Error ? e.message : String(e)}` }],
              isError: true,
            });
          }
        }
        case "resources/list":
          return ok({ resources: this.listResources() });
        case "resources/read": {
          const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
          const res = this.resources.get(uri);
          if (!res) return err(-32602, `Unknown resource: ${uri}`);
          const text = await res.read();
          return ok({ contents: [{ uri: res.uri, mimeType: res.mimeType, text }] });
        }
        default:
          return err(-32601, `Method not found: ${req.method}`);
      }
    } catch (e) {
      return err(-32603, e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * Decodes both standard newline-delimited JSON-RPC stdio frames and `Content-Length` framed messages
 * from raw byte chunks (`Uint8Array`).
 */
export function createStdioDecoder(onMessage: (msg: unknown) => void, onError?: (err: Error) => void): (chunk: Uint8Array) => void {
  const dec = new TextDecoder();
  let buf: Uint8Array = new Uint8Array(0);

  const append = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    if (a.length === 0) return b;
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  };

  const findHeaderEnd = (bytes: Uint8Array): number => {
    for (let i = 0; i + 3 < bytes.length; i++) {
      if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
    }
    return -1;
  };

  const emitRaw = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      onMessage(JSON.parse(trimmed));
    } catch (e) {
      onError?.(e instanceof Error ? e : new Error(String(e)));
    }
  };

  return (chunk: Uint8Array) => {
    buf = append(buf, chunk);
    for (;;) {
      if (buf.length === 0) break;
      const head = dec.decode(buf.subarray(0, Math.min(buf.length, 32)));
      if (/^Content-Length:/i.test(head)) {
        const end = findHeaderEnd(buf);
        if (end < 0) break;
        const header = dec.decode(buf.subarray(0, end));
        const m = /Content-Length:\s*(\d+)/i.exec(header);
        if (!m) {
          buf = buf.subarray(end + 4);
          continue;
        }
        const len = Number(m[1]);
        const bodyStart = end + 4;
        if (buf.length < bodyStart + len) break;
        const body = dec.decode(buf.subarray(bodyStart, bodyStart + len));
        buf = buf.subarray(bodyStart + len);
        emitRaw(body);
        continue;
      }
      const nl = buf.indexOf(10);
      if (nl < 0) break;
      const line = dec.decode(buf.subarray(0, nl));
      buf = buf.subarray(nl + 1);
      emitRaw(line);
    }
  };
}
