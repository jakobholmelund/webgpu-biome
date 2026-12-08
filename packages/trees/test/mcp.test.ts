// Botanical Studio MCP server, ScanLook validation, Preset round-trips, and stdio framing tests.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import {
  ALL_SPECIES,
  DEFAULT_DETAIL,
  DEFAULT_VARIANT_OPTIONS,
  LOOK_STYLES,
  SCAN_LOOKS,
  STARTER_SPECIES,
  checkScanLook,
  cloneSpecies,
} from "../src/index.ts";
import { readPreset } from "../lab/presets.ts";
import { createStdioDecoder } from "../../../tooling/studio/protocol.ts";
import { createTreeBridgeState } from "../lab/bridge-state.ts";
import { createBotanicalStudio } from "../mcp/studio.ts";

test("checkScanLook accepts all built-in SCAN_LOOKS and rejects invalid entries", () => {
  for (const [name, look] of Object.entries(SCAN_LOOKS)) {
    assert.deepEqual(checkScanLook(look), [], `${name} ScanLook failed validation`);
  }
  assert.ok(checkScanLook({ bark: "nonexistent-bark" }).length > 0);
  assert.ok(checkScanLook({ leaves: "nonexistent-leaves" }).length > 0);
  assert.ok(checkScanLook({ barkFoot: "not-a-hex" }).length > 0);
  assert.deepEqual(checkScanLook({ twigColor: "#b5a348" }), []);
  assert.ok(checkScanLook({ twigColor: "ochre" }).length > 0);
  assert.ok(checkScanLook({ upper: { set: "oak", from: 0.7, to: 0.3 } }).length > 0);
  assert.ok(checkScanLook({ cushion: "nonexistent-cushion" }).length > 0);
  assert.deepEqual(checkScanLook({ cushion: "drawn" }), []);
});

test("readPreset round-trips scanLooks and rejects invalid scanLooks", () => {
  const valid = readPreset({
    version: 1,
    look: "real",
    species: [cloneSpecies(STARTER_SPECIES[0])],
    scanLooks: { Oak: { bark: "oak", leaves: "oak", leafCm: 10, spray: "alternate" } },
    style: LOOK_STYLES.real,
    detail: DEFAULT_DETAIL,
    variants: DEFAULT_VARIANT_OPTIONS,
  });
  assert.notEqual(typeof valid, "string", `${valid}`);
  if (typeof valid !== "string") {
    assert.equal(valid.scanLooks?.Oak?.bark, "oak");
  }

  const bad = readPreset({
    version: 1,
    look: "real",
    species: [cloneSpecies(STARTER_SPECIES[0])],
    scanLooks: { Oak: { bark: "missingBarkSet" } },
    style: LOOK_STYLES.real,
    detail: DEFAULT_DETAIL,
    variants: DEFAULT_VARIANT_OPTIONS,
  });
  assert.equal(typeof bad, "string");
  assert.match(String(bad), /missingBarkSet/);
});

test("MCP protocol + Botanical Studio tools validate, grow, capture, compose stands, and export presets", async () => {
  const pushes: unknown[] = [];
  const fakePngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/__mcp/status") {
      return jsonRes({ ok: true, project: "webgpu-trees", seq: pushes.length });
    }
    if (url.pathname === "/__mcp/push") {
      pushes.push(JSON.parse(String(init?.body ?? "{}")));
      return jsonRes({ ok: true, seq: pushes.length });
    }
    if (url.pathname === "/__mcp/capture") {
      return jsonRes({ ok: true, shots: [{ view: "tee", width: 640, height: 360, data: fakePngBase64 }] });
    }
    return jsonRes({}, 404);
  }) as typeof fetch;

  {
    const written: { path: string; content: string }[] = [];
    const studio = createBotanicalStudio({
      labUrls: ["http://127.0.0.1:5173"],
      fetchImpl: mockFetch,
      writePresetFile: async (path, content) => {
        written.push({ path, content });
        return path;
      },
    });

    const init = await studio.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    assert.equal((init?.result as { protocolVersion: string }).protocolVersion, "2025-03-26");

    const note = await studio.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" });
    assert.equal(note, null);

    const listRes = await studio.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const toolNames = ((listRes?.result as { tools: { name: string }[] }).tools).map((t) => t.name);
    assert.ok(toolNames.includes("design_tree"));
    assert.ok(toolNames.includes("capture_lab_views"));
    assert.ok(toolNames.includes("calibrate_species"));

    const resRead = await studio.handleMessage({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "trees://catalog/scans" } });
    assert.match((resRead?.result as { contents: { text: string }[] }).contents[0].text, /corsicanPine/);

    const designed = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "design_tree",
        arguments: {
          baseSpecies: "Scots pine",
          species: {
            name: "Japanese black pine",
            latin: "Pinus thunbergii",
            height: 14,
            crownRadius: 6.5,
            crownBase: 5,
            lean: 10,
            pads: 0.75,
          },
          scanLook: {
            bark: "corsicanPine",
            leaves: "whitePine",
            leafCm: 28,
            spray: "tufts",
            needleCm: 11,
            cushion: "scotsPineClump",
          },
          seeds: [1, 2],
        },
      },
    });
    const dResult = designed?.result as { isError?: boolean; structuredContent?: { svg: string; metrics: { nearCards: number }[] } };
    assert.ok(!dResult.isError);
    assert.equal(dResult.structuredContent?.metrics.length, 2);
    assert.ok((dResult.structuredContent?.metrics[0].nearCards ?? 0) > 10);
    assert.match(dResult.structuredContent?.svg ?? "", /^<svg /);
    assert.equal(pushes.length, 1);

    const cap = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "capture_lab_views", arguments: { speciesName: "Japanese black pine", growthModel: "seasonal", views: ["tee"] } },
    });
    const capContent = (cap?.result as { content: { type: string; mimeType?: string; data?: string }[] }).content;
    assert.equal(capContent[1].type, "image");
    assert.equal(capContent[1].mimeType, "image/png");
    assert.equal(capContent[1].data, fakePngBase64);

    const upd = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 50,
      method: "tools/call",
      params: { name: "update_lab_scene", arguments: { selectSpecies: "Corsican pine", growthModel: "seasonal" } },
    });
    assert.ok(!(upd?.result as { isError?: boolean }).isError);
    assert.equal((pushes[pushes.length - 1] as { growthModel?: string }).growthModel, "seasonal");

    const updCambium = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 51,
      method: "tools/call",
      params: { name: "update_lab_scene", arguments: { selectSpecies: "Oak", growthModel: "cambium" } },
    });
    assert.ok(!(updCambium?.result as { isError?: boolean }).isError);
    assert.equal((pushes[pushes.length - 1] as { growthModel?: string }).growthModel, "cambium");

    const stand = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "compose_stand",
        arguments: {
          speciesMix: [{ name: "Japanese black pine", weight: 1 }, { name: "Corsican pine", weight: 2 }],
          width: 90,
          depth: 90,
          spacing: 15,
        },
      },
    });
    const standData = (stand?.result as { structuredContent?: { count: number; perSpecies: Record<string, number> } }).structuredContent;
    assert.ok((standData?.count ?? 0) > 10);
    assert.ok(standData?.perSpecies["Corsican pine"]);

    const exp = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "export_preset",
        arguments: { speciesNames: ["Japanese black pine"], outputPath: "lab/presets/test-pine.json" },
      },
    });
    assert.ok(!(exp?.result as { isError?: boolean }).isError);
    assert.equal(written.length, 1);
    const parsedPreset = readPreset(JSON.parse(written[0].content));
    assert.notEqual(typeof parsedPreset, "string");

    const cal = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "calibrate_species",
        arguments: {
          speciesName: "Plane",
          referenceProfile: {
            macroView: "fairway60",
            rOverH: 0.88,
            baseOverH: 0.16,
            crownPeak: 0.36,
            crownRound: 2.3,
            skyPorosity: 0.22,
            meanGapSpanNorm: 0.04,
            trunkGirthOverH: 0.044,
            trunkLeanDeg: 2,
            lowForkOverH: 0.19,
            perimeterWireShare: 0.04,
            canopyContrastRatio: 4.1,
            groundShadowContrast: 3.8,
            foliageSunHex: "#82a238",
            foliageShadeHex: "#2d451c",
            lowerBarkHex: "#9b8c74",
            upperBarkHex: "#c9bea4",
            viewsUsed: ["tee", "fairway60", "under", "foot"],
          },
          renderedProfile: {
            macroView: "fairway60",
            rOverH: 0.56,
            baseOverH: 0.16,
            crownPeak: 0.34,
            crownRound: 2.2,
            skyPorosity: 0.12,
            meanGapSpanNorm: 0.02,
            trunkGirthOverH: 0.04,
            trunkLeanDeg: 1,
            lowForkOverH: 0.18,
            perimeterWireShare: 0.02,
            canopyContrastRatio: 2.4,
            groundShadowContrast: 2.8,
            foliageSunHex: "#6f8d38",
            foliageShadeHex: "#283c1a",
            lowerBarkHex: "#7d7260",
            upperBarkHex: "#b8ac92",
            viewsUsed: ["tee", "fairway60", "under", "foot"],
          },
        },
      },
    });
    const calRes = cal?.result as {
      isError?: boolean;
      structuredContent?: {
        suggestion: { speciesPatch: { crownRadius?: number } };
        calibratedSpecies: { name: string; crownRadius: number };
      };
    };
    assert.ok(!calRes.isError);
    assert.ok((calRes.structuredContent?.suggestion.speciesPatch.crownRadius ?? 0) > 12);
    const listed = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "list_species", arguments: { query: "Plane" } },
    });
    const listedData = (listed?.result as { structuredContent?: { species: { name: string; custom: boolean; crownRadius: number }[] } }).structuredContent;
    const updatedPlane = listedData?.species.find((s) => s.name === "Plane");
    assert.ok(updatedPlane?.custom);
    assert.equal(updatedPlane?.crownRadius, calRes.structuredContent?.calibratedSpecies.crownRadius);
  }
});

test("stdio framing handles both newline JSON and Content-Length headers, and server.mjs runs end-to-end", async () => {
  const seen: unknown[] = [];
  const dec = createStdioDecoder((m) => seen.push(m));
  const msgA = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
  const msgB = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" });
  dec(new TextEncoder().encode(`Content-Length: ${Buffer.byteLength(msgA)}\r\n\r\n${msgA}${msgB}\n`));
  assert.equal(seen.length, 2);

  const child = spawn(process.execPath, ["mcp/server.mjs"], { stdio: ["pipe", "pipe", "pipe"] });
  const lines: string[] = [];
  let reply: Record<string, unknown>;
  try {
    reply = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("mcp/server.mjs timed out")), 25000);
      let buf = "";
      child.stdout.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        const parts = buf.split("\n");
        buf = parts.pop() ?? "";
        lines.push(...parts.filter(Boolean));
        if (lines.length >= 2) {
          clearTimeout(timer);
          resolve(JSON.parse(lines[1]) as Record<string, unknown>);
        }
      });
      let errOut = "";
      child.stderr.on("data", (chunk: Buffer) => {
        errOut += chunk.toString("utf8");
      });
      child.on("exit", (code) => {
        if (lines.length < 2) {
          clearTimeout(timer);
          reject(new Error(`mcp/server.mjs exited (${code}): ${errOut}`));
        }
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }) + "\n");
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_species", arguments: { architecture: "palm" } } }) + "\n");
    });
  } finally {
    child.stdin.end();
    child.kill("SIGKILL");
  }
  const res = reply.result as { structuredContent?: { count: number } };
  assert.equal(res.structuredContent?.count, ALL_SPECIES.filter((s) => s.architecture === "palm").length);
});

test("the studio pushes only to a lab that says it is webgpu-trees", async () => {
  const { createBotanicalStudio } = await import("../mcp/studio.ts");
  // Another project's lab answers first, on a port this client also tries (PROJECT_REVIEW.md).
  const labs: Record<string, { project: string; pushes: unknown[] }> = {
    "http://localhost:5601": { project: "webgpu-biome", pushes: [] },
    "http://localhost:5602": { project: "webgpu-trees", pushes: [] },
  };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const lab = labs[url.origin];
    if (!lab) throw new Error(`connection refused: ${url.origin}`);
    if (url.pathname === "/__mcp/status") return new Response(JSON.stringify({ ok: true, project: lab.project, seq: 0 }));
    if (url.pathname === "/__mcp/push") {
      lab.pushes.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true, seq: lab.pushes.length }));
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const studio = createBotanicalStudio({ labUrls: Object.keys(labs), fetchImpl });
  await studio.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "update_lab_scene", arguments: { scene: "grove" } } });
  assert.equal(labs["http://localhost:5601"].pushes.length, 0, "nothing reaches the other project's lab");
  assert.equal(labs["http://localhost:5602"].pushes.length, 1);
});

test("createTreeBridgeState accumulates custom species and scanLooks across pushes", () => {
  const store = createTreeBridgeState();
  assert.equal(store.view().state, null);
  store.push({ upsertSpecies: [{ name: "Pine A" }], scanLooks: { "Pine A": { bark: "oak" } }, look: "real" });
  store.push({ upsertSpecies: [{ name: "Pine B" }], scanLooks: { "Pine B": { bark: "pine" } }, scene: "one" });
  assert.deepEqual(store.status(), { seq: 2, customSpecies: 2 });
  assert.deepEqual(store.view(), {
    seq: 2,
    state: {
      look: "real",
      scene: "one",
      upsertSpecies: [{ name: "Pine A" }, { name: "Pine B" }],
      scanLooks: { "Pine A": { bark: "oak" }, "Pine B": { bark: "pine" } },
    },
  });
});
