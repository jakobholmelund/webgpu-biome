import assert from "node:assert/strict";
import { test } from "node:test";
import { CUT_TURF_KEYS, NATURAL_GRASS_KEYS, STUDIO_VIEWS, createGrassStudio } from "../mcp/studio.ts";
import { FLOWERS } from "../src/index.ts";

test("Grass Studio MCP server handles initialize, guide, natural/cut listing, design, mix, and mocked capture", async () => {
  const pushedBodies: string[] = [];
  const fakePng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/__mcp/status")) {
      return new Response(JSON.stringify({ ok: true, project: "webgpu-grass", seq: 0 }), { status: 200 });
    }
    if (url.endsWith("/__mcp/push")) {
      pushedBodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ ok: true, seq: 1 }), { status: 200 });
    }
    if (url.endsWith("/__mcp/capture")) {
      return new Response(
        JSON.stringify({
          ok: true,
          shots: [
            { view: "clump", width: 768, height: 512, data: fakePng, species: "Yorkshire fog" },
            { view: "grazing", width: 768, height: 512, data: fakePng, species: "Yorkshire fog" },
            { view: "sward", width: 768, height: 512, data: fakePng, species: "Yorkshire fog" },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  let wrotePresetPath = "";
  const studio = createGrassStudio({
    labUrls: ["http://localhost:5198"],
    fetchImpl: mockFetch,
    writePresetFile: async (relPath, _json) => {
      wrotePresetPath = relPath;
      return relPath;
    },
    readReferenceImage: async (speciesName, view = "clump") => ({
      mimeType: "image/jpeg",
      data: fakePng,
      path: `lab/references/${speciesName.toLowerCase().replace(/\s+/g, "-")}-${view}.jpg`,
    }),
  });

  const init = await studio.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.ok(init && "result" in init && init.result);

  const list = await studio.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = ((list?.result as { tools: { name: string }[] }).tools ?? []).map((t) => t.name);
  assert.deepEqual(names, [
    "get_grass_guide",
    "list_grass_species",
    "design_grass",
    "update_grass_lab",
    "capture_grass_views",
    "compose_grass_mix",
  ]);

  const guide = await studio.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_grass_guide", arguments: {} } });
  const guideData = (guide?.result as { structuredContent: { naturalKeys: string[]; cutTurfKeys: string[]; flowers: unknown[]; studioViews: Record<string, unknown> } }).structuredContent;
  assert.equal(guideData.naturalKeys.length, NATURAL_GRASS_KEYS.length);
  assert.equal(guideData.cutTurfKeys.length, CUT_TURF_KEYS.length);
  assert.equal(guideData.flowers.length, Object.keys(FLOWERS).length);
  assert.equal(Object.keys(guideData.studioViews).length, Object.keys(STUDIO_VIEWS).length);

  const natList = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "list_grass_species", arguments: { category: "natural" } },
  });
  const natRows = (natList?.result as { structuredContent: { species: { category: string }[] } }).structuredContent.species;
  assert.equal(natRows.length, NATURAL_GRASS_KEYS.length);
  assert.ok(natRows.every((r) => r.category === "natural"));

  const design = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "design_grass",
      arguments: {
        baseSpecies: "yorkshireFog",
        saveKey: "meadowFog",
        overrides: { height: 0.42, dry: 0.16, seedTint: [1.5, 1.24, 1.26] },
        pushToLab: true,
        studioView: "grazing",
      },
    },
  });
  const designOut = (design?.result as { isError?: boolean; structuredContent: { diagnostics: { aspectRatio: number; warnings: string[] }; pushedUrl?: string } }).structuredContent;
  assert.ok(!(design?.result as { isError?: boolean }).isError);
  assert.ok(designOut.diagnostics.aspectRatio > 40);
  assert.equal(designOut.diagnostics.warnings.length, 0);
  assert.equal(designOut.pushedUrl, "http://localhost:5198");
  assert.equal(pushedBodies.length, 1);

  const invalidDesign = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "design_grass", arguments: { baseSpecies: "marram", overrides: { color: "not-hex" } } },
  });
  assert.equal((invalidDesign?.result as { isError?: boolean }).isError, true);

  const cap = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "capture_grass_views", arguments: { speciesKey: "yorkshireFog", includeReferences: true } },
  });
  const capContent = (cap?.result as { content: { type: string; data?: string }[]; structuredContent: { attachedRefs: string[] } });
  const imgs = capContent.content.filter((c) => c.type === "image");
  assert.equal(imgs.length, 6, "3 WebGPU captures + 3 matching reference cards");
  assert.equal(capContent.structuredContent.attachedRefs.length, 3);

  const mixRes = await studio.handleMessage({
    jsonrpc: "2.0",
    id: 8,
    method: "tools/call",
    params: {
      name: "compose_grass_mix",
      arguments: {
        baseSpecies: "hayMeadow",
        members: [
          { species: "yorkshireFog", share: 0.25, patchSize: 3.0 },
          { species: "sweetVernal", share: 0.18, patchSize: 2.5 },
        ],
        outputPath: "lab/presets/test-meadow.json",
      },
    },
  });
  const mixData = (mixRes?.result as { structuredContent: { breakdown: { coverShare: number }[]; writtenPath?: string } }).structuredContent;
  const totalShare = mixData.breakdown.reduce((acc, b) => acc + b.coverShare, 0);
  assert.ok(Math.abs(totalShare - 1) < 1e-3, `expected shares summing to ~1, got ${totalShare}`);
  assert.equal(wrotePresetPath, "lab/presets/test-meadow.json");
});

test("the studio pushes only to a lab that says it is webgpu-grass", async () => {
  const { createGrassStudio } = await import("../mcp/studio.ts");
  // Another project's lab answers first, on a port this client also tries (PROJECT_REVIEW.md).
  const labs: Record<string, { project: string; pushes: unknown[] }> = {
    "http://localhost:5601": { project: "webgpu-biome", pushes: [] },
    "http://localhost:5602": { project: "webgpu-grass", pushes: [] },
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
  const studio = createGrassStudio({ labUrls: Object.keys(labs), fetchImpl });
  await studio.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "update_grass_lab", arguments: { sceneId: "green" } } });
  assert.equal(labs["http://localhost:5601"].pushes.length, 0, "nothing reaches the other project's lab");
  assert.equal(labs["http://localhost:5602"].pushes.length, 1);
});
