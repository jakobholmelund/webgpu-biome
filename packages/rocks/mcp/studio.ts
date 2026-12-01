// The rock studio's MCP tools: list the shipped species, read one as a starting preset, check a preset with
// the package's own validator (`parseRockSpecies`, the same one the lab's import uses), show it in the open
// rock lab, and capture views of it. Pure Web APIs + the package + the shared studio transport.

import { McpServer, type McpContentBlock, type McpToolResult } from "../../../tooling/studio/protocol.ts";
import { postToLab } from "../../../tooling/studio/post.ts";
import { ALL_ROCK_SPECIES, ROCK_SPECIES_RULES, parseRockSpecies } from "../src/index.ts";

export interface RockStudioOptions {
  labUrls?: string[];
  fetchImpl?: typeof fetch;
  /** The lab's reference plate for a species id, if it has one. */
  readReferencePlate?: (speciesId: string) => Promise<{ mimeType: string; data: string; path: string } | null>;
}

export const ROCK_LAB_URLS = ["http://localhost:5176", "http://127.0.0.1:5176"];
export const ROCK_VIEWS = ["near", "distant", "telephoto"] as const;
const LIGHTS = ["morning", "noon", "backlit", "overcast"];
const START = "Start it with `pnpm lab:rocks` and keep /lab/ open in a WebGPU browser tab.";

const text = (t: string, structured?: Record<string, unknown>): McpToolResult => ({ content: [{ type: "text", text: t }], ...(structured ? { structuredContent: structured } : {}) });
const fail = (t: string): McpToolResult => ({ content: [{ type: "text", text: t }], isError: true });

/** The settings a push or capture may carry, beyond the species. */
const SCENE_PROPS = {
  view: { type: "string", enum: [...ROCK_VIEWS] },
  light: { type: "string", enum: LIGHTS, description: "morning: low side sun; noon: high sun; backlit: low sun behind the stones; overcast" },
  ground: { type: "string", enum: ["flat", "slope"], description: "slope: rising 20° to the east, stones seated as scatterRocks seats them" },
  layout: { type: "string", enum: ["group", "single"] },
  wetness: { type: "number", minimum: 0, maximum: 1 },
  snow: { type: "number", minimum: 0, maximum: 1 },
  moss: { type: "number", minimum: 0, maximum: 2 },
  lichen: { type: "number", minimum: 0, maximum: 1 },
};

/** What to show: a preset (checked here first) or a species id; with the scene settings given. */
function sceneArgs(args: Record<string, unknown>): { body: Record<string, unknown> } | { error: string } {
  const body: Record<string, unknown> = {};
  if (args.preset !== undefined) {
    const read = parseRockSpecies(args.preset);
    if (read.error !== null) return { error: `The preset is not valid: ${read.error}` };
    body.species = read.species;
  } else if (typeof args.speciesId === "string") {
    if (!ALL_ROCK_SPECIES.some((s) => s.id === args.speciesId)) return { error: `No shipped species "${args.speciesId}" (list_rock_species lists them).` };
    body.speciesId = args.speciesId;
  }
  for (const key of Object.keys(SCENE_PROPS)) if (args[key] !== undefined) body[key] = args[key];
  return { body };
}

export function createRockStudio(options: RockStudioOptions = {}): McpServer {
  const labUrls = options.labUrls?.length ? options.labUrls : ROCK_LAB_URLS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const server = new McpServer({ name: "webgpu-rocks-studio", version: "0.1.0", title: "WebGPU Rock Studio" });

  server.registerTool({
    name: "list_rock_species",
    title: "List rock species",
    description: "The shipped rock species: id, name, form (erratic, cliff, talus, cobble), size and lithology. A species is a preset's starting point.",
    inputSchema: { type: "object", properties: {} },
    handler() {
      const rows = ALL_ROCK_SPECIES.map((s) => ({ id: s.id, name: s.name, archetype: s.archetype, height: s.height, radius: s.radius, scanLayer: s.scanLayer }));
      return text(rows.map((r) => `${r.id}: ${r.name} (${r.archetype}, ${r.height} m tall, ${r.radius} m radius)`).join("\n"), { species: rows });
    },
  });

  server.registerTool({
    name: "get_rock_species",
    title: "Read a rock species as a preset",
    description: "One shipped species, as the JSON preset the lab exports and validate_rock_preset reads.",
    inputSchema: { type: "object", properties: { speciesId: { type: "string" } }, required: ["speciesId"] },
    handler(args) {
      const sp = ALL_ROCK_SPECIES.find((s) => s.id === args.speciesId);
      if (!sp) return fail(`No shipped species "${String(args.speciesId)}".`);
      return text(JSON.stringify(sp, null, 2), { preset: { ...sp } });
    },
  });

  server.registerTool({
    name: "validate_rock_preset",
    title: "Check a rock preset",
    description: `Check a preset (one species object, or a list of up to 16 with different ids) with the package's own validator. Every setting is required and range-checked; unknown settings are refused. Settings: ${Object.keys(ROCK_SPECIES_RULES).join(", ")}.`,
    inputSchema: { type: "object", properties: { preset: { description: "A RockSpecies object or a list of them" } }, required: ["preset"] },
    handler(args) {
      const read = parseRockSpecies(args.preset);
      if (read.error !== null) return fail(`Not valid: ${read.error}`);
      return text(`Valid: ${read.species.map((s) => s.name).join(", ")}.`, { species: read.species });
    },
  });

  server.registerTool({
    name: "preview_rock_preset",
    title: "Show a rock preset in the lab",
    description: "Show a preset (checked first) or a shipped species in the open rock lab, with the given view, light, ground, layout and weather.",
    inputSchema: { type: "object", properties: { preset: {}, speciesId: { type: "string" }, ...SCENE_PROPS } },
    async handler(args) {
      const scene = sceneArgs(args);
      if ("error" in scene) return fail(scene.error);
      const res = await postToLab("webgpu-rocks", labUrls, fetchImpl, "/__mcp/push", scene.body, START);
      if ("error" in res) return fail(res.error);
      return text(`Shown in the rock lab at ${res.url} (update ${String(res.data.seq ?? "?")}).`, res.data);
    },
  });

  server.registerTool({
    name: "capture_rock_views",
    title: "Capture rock lab views",
    description: "Render a preset or shipped species in the open rock lab and return PNGs of the asked views (near, distant, telephoto), optionally with the species' reference plate. The lab goes back to what it showed unless keepState.",
    inputSchema: {
      type: "object",
      properties: {
        preset: {},
        speciesId: { type: "string" },
        ...SCENE_PROPS,
        views: { type: "array", items: { type: "string", enum: [...ROCK_VIEWS] }, description: "Default near and distant" },
        maxPx: { type: "number", description: "Widest a picture is (default 768)" },
        keepState: { type: "boolean" },
        includeReference: { type: "boolean", description: "Also return the lab's reference plate for the species" },
      },
    },
    async handler(args) {
      const scene = sceneArgs(args);
      if ("error" in scene) return fail(scene.error);
      const views = Array.isArray(args.views) ? args.views.filter((v): v is string => (ROCK_VIEWS as readonly string[]).includes(String(v))) : ["near", "distant"];
      const res = await postToLab(
        "webgpu-rocks",
        labUrls,
        fetchImpl,
        "/__mcp/capture",
        { ...scene.body, views, maxPx: typeof args.maxPx === "number" ? args.maxPx : 768, keepState: args.keepState === true },
        START,
      );
      if ("error" in res) return fail(res.error);
      if (!res.data.ok || !Array.isArray(res.data.shots)) return fail(`The lab could not capture: ${String(res.data.error ?? "no pictures came back")}`);
      const shots = res.data.shots as { view: string; width: number; height: number; data: string }[];
      const content: McpContentBlock[] = [{ type: "text", text: `${String(res.data.species ?? "Rocks")} from ${res.url}: ${shots.map((s) => `${s.view} ${s.width}×${s.height}`).join(", ")} (${String(res.data.scans ?? "")}).` }];
      for (const s of shots) content.push({ type: "image", mimeType: "image/png", data: s.data });
      const id = typeof args.speciesId === "string" ? args.speciesId : (scene.body.species as { id: string }[] | undefined)?.[0]?.id;
      if (args.includeReference && id && options.readReferencePlate) {
        const plate = await options.readReferencePlate(id);
        if (plate) content.push({ type: "text", text: `Reference plate: ${plate.path}` }, { type: "image", mimeType: plate.mimeType, data: plate.data });
        else content.push({ type: "text", text: `No reference plate for "${id}".` });
      }
      return { content, structuredContent: { url: res.url, species: res.data.species ?? null, views: shots.map(({ view, width, height }) => ({ view, width, height })) } };
    },
  });

  return server;
}
