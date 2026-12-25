// The flora studio (MCP) and the lab's controls: presets go through the package's validator before they reach
// a lab, a lab must say it is the flora lab, and the lab has a control for every setting the validator checks.

import assert from "node:assert/strict";
import { test } from "node:test";
import { uncoveredKeys } from "../../../tooling/studio/form.ts";
import { FLORA_FIELDS, SEASON_DAYS } from "../lab/fields.ts";
import { createFloraStudio } from "../mcp/studio.ts";
import { ALL_FLORA_SPECIES, HERB_FLORA_SPECIES, FLORA_SPECIES, FLORA_SPECIES_RULES, SEASON_CODE, evalFloraSeason } from "../src/index.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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
      return Response.json({ ok: true, species: "Lady fern", day: 200, scans: "scans loaded", shots: views.map((view) => ({ view, width: 768, height: 480, data: PNG })) });
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

const call = async (server: ReturnType<typeof createFloraStudio>, name: string, args: Record<string, unknown> = {}) => {
  const res = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return res!.result as { content: { type: string; text?: string; data?: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
};

test("the lab has a control for every setting a flora preset has", () => {
  assert.deepEqual(uncoveredKeys(FLORA_SPECIES_RULES, FLORA_FIELDS), []);
});

test("the four days the seasons view shows are in order and show what their labels say", () => {
  for (const season of Object.keys(SEASON_CODE) as (keyof typeof SEASON_CODE)[]) {
    const days = SEASON_DAYS[season].map(([d]) => d);
    assert.deepEqual([...days].sort((a, b) => a - b), days, season);
  }
  const at = (s: keyof typeof SEASON_CODE, i: number) => evalFloraSeason(s, SEASON_DAYS[s][i][0]);
  assert.ok(at("heather", 2).bloom > 0.9 && at("heather", 0).bloom === 0 && at("heather", 3).bloom === 0, "heather: green, full bloom, over");
  assert.ok(at("autumnFungi", 0).scale === 0 && at("autumnFungi", 2).scale > 0.9, "fungi: none in April, a flush in September");
  assert.ok(at("vernal", 1).bloom > 0.9 && at("vernal", 3).scale < 0.3, "vernal: flowering in April, gone back by July");
  assert.ok(at("deciduous", 0).scale < 0.5 && at("deciduous", 3).autumn > 0.9, "deciduous: small before it unfurls, turned in October");
  assert.ok(at("herbaceous", 0).scale < 0.15 && at("herbaceous", 0).autumn === 1 && at("herbaceous", 2).scale === 1 && at("herbaceous", 3).autumn === 1, "herbaceous: dead fronds in March, up in July, dying back in October");
});

test("the studio lists its tools and the shipped species", async () => {
  const server = createFloraStudio({ fetchImpl: labs({}).fetchImpl });
  const list = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  const names = (list!.result as { tools: { name: string }[] }).tools.map((t) => t.name);
  assert.deepEqual(names, ["list_flora_species", "get_flora_species", "validate_flora_preset", "preview_flora_preset", "capture_flora_views"]);
  const species = await call(server, "list_flora_species");
  assert.equal((species.structuredContent!.species as unknown[]).length, ALL_FLORA_SPECIES.length + HERB_FLORA_SPECIES.length);
  const one = await call(server, "get_flora_species", { speciesId: "ladyFern" });
  assert.deepEqual(one.structuredContent!.preset, FLORA_SPECIES.ladyFern);
});

test("a preset is checked with parseFloraSpecies (with its year), and a bad one never reaches the lab", async () => {
  const { calls, fetchImpl } = labs({ "http://lab": "webgpu-flora" });
  const server = createFloraStudio({ labUrls: ["http://lab"], fetchImpl });
  const ok = await call(server, "validate_flora_preset", { preset: { ...FLORA_SPECIES.heather, accentShare: 0.4 } });
  assert.equal(ok.isError, undefined);
  const months = (ok.structuredContent!.year as { months: { bloom: number }[] }[])[0].months;
  assert.equal(months.length, 12);
  assert.ok(months[7].bloom > 0.9 && months[0].bloom === 0, "heather blooms in August, not January");
  const bad = await call(server, "validate_flora_preset", { preset: { ...FLORA_SPECIES.ladyFern, pinnate: 0.5 } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text!, /pinnate is not a whole number/);
  const refused = await call(server, "preview_flora_preset", { preset: { ...FLORA_SPECIES.ladyFern, season: "summer" } });
  assert.equal(refused.isError, true);
  assert.equal(calls.length, 0, "nothing was sent to the lab");
});

test("a push goes only to a lab that says it is the flora lab", async () => {
  const { calls, fetchImpl } = labs({ "http://rocks": "webgpu-rocks", "http://flora": "webgpu-flora" });
  const server = createFloraStudio({ labUrls: ["http://rocks", "http://flora"], fetchImpl });
  const res = await call(server, "preview_flora_preset", { preset: { ...FLORA_SPECIES.flyAgaric, accentColor: "#ffffff" }, view: "seasons", wind: 6 });
  assert.equal(res.isError, undefined, res.content[0].text);
  const pushes = calls.filter((c) => c.url.endsWith("/__mcp/push"));
  assert.equal(pushes.length, 1);
  assert.ok(pushes[0].url.startsWith("http://flora"));
  assert.deepEqual(pushes[0].body, { species: [{ ...FLORA_SPECIES.flyAgaric, accentColor: "#ffffff" }], view: "seasons", wind: 6 });
  const none = await call(createFloraStudio({ labUrls: ["http://rocks"], fetchImpl }), "preview_flora_preset", { speciesId: "ladyFern" });
  assert.equal(none.isError, true);
  assert.match(none.content[0].text!, /serves webgpu-rocks, not webgpu-flora/);
});

test("a capture returns the lab's pictures and, if asked, the reference plate", async () => {
  const { fetchImpl } = labs({ "http://flora": "webgpu-flora" });
  const server = createFloraStudio({
    labUrls: ["http://flora"],
    fetchImpl,
    readReferencePlate: async (id) => (id === "ladyFern" ? { mimeType: "image/jpeg", data: PNG, path: "lab/references/lady-fern.jpg" } : null),
  });
  const res = await call(server, "capture_flora_views", { speciesId: "ladyFern", views: ["plant", "seasons", "aerial"], includeReference: true });
  assert.equal(res.isError, undefined, res.content[0].text);
  assert.equal(res.content.filter((c) => c.type === "image").length, 3, "two views (an unknown one dropped) and the plate");
  assert.deepEqual((res.structuredContent!.views as { view: string }[]).map((v) => v.view), ["plant", "seasons"]);
});
