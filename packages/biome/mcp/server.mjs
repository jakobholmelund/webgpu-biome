#!/usr/bin/env node
// Unified Nature Studio MCP Server (stdio transport).

import { createStdioDecoder } from "../../../tooling/studio/protocol.ts";
import { createBiomeStudio } from "./studio.ts";

const envUrls = process.env.BIOME_LAB_URL
  ? process.env.BIOME_LAB_URL.split(",").map((u) => u.trim()).filter(Boolean)
  : undefined;

const server = createBiomeStudio({ labUrls: envUrls });

const send = (obj) => {
  process.stdout.write(JSON.stringify(obj) + "\n");
};

const decode = createStdioDecoder(
  (msg) => {
    void server.handleMessage(msg).then((res) => {
      if (res) send(res);
    });
  },
  (err) => {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } });
  },
);

process.stdin.on("data", (chunk) => decode(chunk));
process.stdin.on("error", (err) => {
  process.stderr.write(`webgpu-biome-studio stdin error: ${err.message}\n`);
});
process.stdin.resume();
