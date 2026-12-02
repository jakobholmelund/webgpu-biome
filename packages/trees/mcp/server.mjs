#!/usr/bin/env node
// Botanical Studio MCP Server (stdio transport).
// Connects Antigravity / Claude / Cursor to `webgpu-trees` headless botanical growth, cost analysis,
// presets, and live `/lab/` WebGPU visualization & snapshot capture.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStdioDecoder } from "../../../tooling/studio/protocol.ts";
import { createBotanicalStudio } from "./studio.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const envUrls = process.env.TREES_LAB_URL
  ? process.env.TREES_LAB_URL.split(",").map((u) => u.trim()).filter(Boolean)
  : undefined;

const server = createBotanicalStudio({
  labUrls: envUrls,
  writePresetFile: async (relPath, content) => {
    const clean = relPath.trim();
    if (!clean || clean.startsWith("/") || clean.includes("\0")) {
      throw new Error("outputPath must be a relative path inside the repository (e.g. lab/presets/my-tree.json)");
    }
    const target = resolve(ROOT, clean);
    const rel = relative(ROOT, target);
    if (rel.startsWith("..") || !rel.endsWith(".json")) {
      throw new Error("outputPath must stay inside the repository and end with .json");
    }
    const top = rel.split(/[\\/]/)[0];
    if (["src", "node_modules", ".git", "dist"].includes(top)) {
      throw new Error(`Refusing to write preset inside protected folder "${top}/"`);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
    return rel;
  },
});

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
process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));
process.stdin.on("error", (err) => {
  process.stderr.write(`webgpu-trees-studio stdin error: ${err.message}\n`);
});
process.stdin.resume();
