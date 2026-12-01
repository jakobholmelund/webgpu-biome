#!/usr/bin/env node
// Grass Studio MCP Server (stdio transport).
// Connects Antigravity / Claude / Cursor to `webgpu-grass` species validation,
// botanical stand metrics, reference plates, and live `/lab/` WebGPU capture.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStdioDecoder } from "../../../tooling/studio/protocol.ts";
import { createGrassStudio } from "./studio.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REF_DIR = resolve(ROOT, "lab/references");

const envUrls = process.env.GRASS_LAB_URL
  ? process.env.GRASS_LAB_URL.split(",").map((u) => u.trim()).filter(Boolean)
  : undefined;

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const server = createGrassStudio({
  labUrls: envUrls,
  writePresetFile: async (relPath, content) => {
    const clean = relPath.trim();
    if (!clean || clean.startsWith("/") || clean.includes("\0")) {
      throw new Error("outputPath must be a relative .json path inside the repository");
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
  readReferenceImage: async (speciesName, view = "clump") => {
    try {
      const manifestRaw = await readFile(resolve(REF_DIR, "manifest.json"), "utf8");
      const manifest = JSON.parse(manifestRaw);
      const entry = manifest?.species?.[speciesName];
      const file = entry?.views?.[view]?.file;
      if (typeof file !== "string" || !file) return null;
      const abs = resolve(REF_DIR, file);
      if (!abs.startsWith(REF_DIR + "/")) return null;
      const buf = await readFile(abs);
      const ext = extname(abs).toLowerCase();
      return {
        mimeType: MIME_BY_EXT[ext] ?? "image/jpeg",
        data: buf.toString("base64"),
        path: relative(ROOT, abs),
      };
    } catch {
      return null;
    }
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
process.stdin.on("error", (err) => {
  process.stderr.write(`webgpu-grass-studio stdin error: ${err.message}\n`);
});
process.stdin.resume();
