#!/usr/bin/env node
// Flora Studio MCP server (stdio). Lets an MCP client list, check, show and capture flora presets in the
// open flora lab (`pnpm lab:flora`). FLORA_LAB_URL overrides where the lab is (comma-separated).

import { readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStdioDecoder } from "../../../tooling/studio/protocol.ts";
import { createFloraStudio } from "./studio.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PLATES = resolve(ROOT, "lab/references");

const server = createFloraStudio({
  labUrls: process.env.FLORA_LAB_URL ? process.env.FLORA_LAB_URL.split(",").map((u) => u.trim()).filter(Boolean) : undefined,
  readReferencePlate: async (id) => {
    const file = resolve(PLATES, `${id.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}.jpg`);
    if (!file.startsWith(PLATES + "/")) return null;
    try {
      return { mimeType: "image/jpeg", data: (await readFile(file)).toString("base64"), path: relative(ROOT, file) };
    } catch {
      return null;
    }
  },
});

const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const decode = createStdioDecoder(
  (msg) => void server.handleMessage(msg).then((res) => res && send(res)),
  (err) => send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } }),
);
process.stdin.on("data", (chunk) => decode(chunk));
process.stdin.on("error", (err) => process.stderr.write(`webgpu-flora-studio stdin error: ${err.message}\n`));
process.stdin.resume();
