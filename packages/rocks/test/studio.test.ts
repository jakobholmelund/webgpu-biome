// The rock studio (MCP) and the lab's controls: presets go through the package's validator before they reach
// a lab, a lab must say it is the rock lab, and the lab has a control for every setting the validator checks.

import assert from "node:assert/strict";
import { test } from "node:test";
import { uncoveredKeys } from "../../../tooling/studio/form.ts";
import { ROCK_FIELDS } from "../lab/fields.ts";
import { createRockStudio } from "../mcp/studio.ts";
import { ROCK_SPECIES, ROCK_SPECIES_RULES } from "../src/index.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** A fake set of labs: `projects` says what each URL serves; every request is recorded. */
function labs(projects: Record<string, string>) {
  const calls: { url: string; body: Record<string, unknown> | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, body });
    const base = Object.keys(projects).find((b) => url.startsWith(b));
    if (!base) throw new Error("connection refused");
    if (url.endsWith("/__mcp/status")) return Response.json({ ok: true, project: projects[base] });
    if (url.endsWith("/__mcp/push")) return Response.json({ ok: true, seq: 3 });
    if (url.endsWith("/__mcp/capture")) {
      const views = (body?.views as string[]) ?? [];
      return Response.json({ ok: true, species: "Granite erratic", scans: "scans loaded", shots: views.map((view) => ({ view, width: 768, height: 480, data: PNG })) });
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

const call = async (server: ReturnType<typeof createRockStudio>, name: string, args: Record<string, unknown> = {}) => {
  const res = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return res!.result as { content: { type: string; text?: string; data?: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
};

test("the lab has a control for every setting a rock preset has", () => {
  assert.deepEqual(uncoveredKeys(ROCK_SPECIES_RULES, ROCK_FIELDS), []);
});

test("the studio lists its tools and the shipped species", async () => {
  const server = createRockStudio({ fetchImpl: labs({}).fetchImpl });
  const list = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const names = (list!.result as { tools: { name: string }[] }).tools.map((t) => t.name);
  assert.deepEqual(names, ["list_rock_species", "get_rock_species", "validate_rock_preset", "preview_rock_preset", "capture_rock_views"]);
  const species = await call(server, "list_rock_species");
  assert.equal((species.structuredContent!.species as unknown[]).length, 14);
  const one = await call(server, "get_rock_species", { speciesId: "graniteErratic" });
  assert.deepEqual(one.structuredContent!.preset, ROCK_SPECIES.graniteErratic);
});

test("a preset is checked with parseRockSpecies, and a bad one never reaches the lab", async () => {
  const { calls, fetchImpl } = labs({ "http://lab": "webgpu-rocks" });
  const server = createRockStudio({ labUrls: ["http://lab"], fetchImpl });
  const ok = await call(server, "validate_rock_preset", { preset: { ...ROCK_SPECIES.graniteErratic, height: 2.2 } });
  assert.equal(ok.isError, undefined);
  const bad = await call(server, "validate_rock_preset", { preset: { ...ROCK_SPECIES.graniteErratic, embed: 3 } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text!, /embed is 3, outside 0 to 0\.9/);
  const refused = await call(server, "preview_rock_preset", { preset: { ...ROCK_SPECIES.graniteErratic, colour: "#000000" } });
  assert.equal(refused.isError, true);
  assert.equal(calls.length, 0, "nothing was sent to the lab");
});

test("a push goes only to a lab that says it is the rock lab", async () => {
  const { calls, fetchImpl } = labs({ "http://grass": "webgpu-grass", "http://rocks": "webgpu-rocks" });
  const server = createRockStudio({ labUrls: ["http://grass", "http://rocks"], fetchImpl });
  const res = await call(server, "preview_rock_preset", { preset: { ...ROCK_SPECIES.basaltColumnCrag, mossAffinity: 0.1 }, light: "backlit", ground: "slope" });
  assert.equal(res.isError, undefined, res.content[0].text);
  const pushes = calls.filter((c) => c.url.endsWith("/__mcp/push"));
  assert.equal(pushes.length, 1);
  assert.ok(pushes[0].url.startsWith("http://rocks"));
  assert.deepEqual(pushes[0].body, { species: [{ ...ROCK_SPECIES.basaltColumnCrag, mossAffinity: 0.1 }], light: "backlit", ground: "slope" });
  const none = await call(createRockStudio({ labUrls: ["http://grass"], fetchImpl }), "preview_rock_preset", { speciesId: "graniteErratic" });
  assert.equal(none.isError, true);
  assert.match(none.content[0].text!, /serves webgpu-grass, not webgpu-rocks/);
});

test("a capture returns the lab's pictures and, if asked, the reference plate", async () => {
  const { fetchImpl } = labs({ "http://rocks": "webgpu-rocks" });
  const server = createRockStudio({
    labUrls: ["http://rocks"],
    fetchImpl,
    readReferencePlate: async (id) => (id === "graniteErratic" ? { mimeType: "image/jpeg", data: PNG, path: "lab/references/granite-erratic.jpg" } : null),
  });
  const res = await call(server, "capture_rock_views", { speciesId: "graniteErratic", views: ["near", "telephoto", "sideways"], includeReference: true });
  assert.equal(res.isError, undefined, res.content[0].text);
  const images = res.content.filter((c) => c.type === "image");
  assert.equal(images.length, 3, "two views (an unknown one dropped) and the plate");
  assert.deepEqual((res.structuredContent!.views as { view: string }[]).map((v) => v.view), ["near", "telephoto"]);
});
