// The flora studio's MCP tools: list the shipped species, read one as a starting preset, check a preset with
// the package's own validator (`parseFloraSpecies`, the same one the lab's import uses), show it in the open
// flora lab, and capture views of it. Pure Web APIs + the package + the shared studio transport.

import { McpServer, type McpContentBlock, type McpToolResult } from "../../../tooling/studio/protocol.ts";
import { postToLab } from "../../../tooling/studio/post.ts";
import { ALL_FLORA_SPECIES, HERB_FLORA_SPECIES, FLORA_SPECIES_RULES, MAX_FLORA_SPECIES, evalFloraSeason, parseFloraSpecies } from "../src/index.ts";

/** All that ship. */
const EVERY_SPECIES = [...ALL_FLORA_SPECIES, ...HERB_FLORA_SPECIES];

export interface FloraStudioOptions {
  labUrls?: string[];
  fetchImpl?: typeof fetch;
  /** The lab's reference plate for a species id, if it has one. */
  readReferencePlate?: (speciesId: string) => Promise<{ mimeType: string; data: string; path: string } | null>;
}

export const FLORA_LAB_URLS = ["http://localhost:5177", "http://127.0.0.1:5177"];
export const FLORA_VIEWS = ["plant", "patch", "seasons"] as const;
const LIGHTS = ["morning", "noon", "backlit", "overcast"];
const START = "Start it with `pnpm lab:flora` and keep /lab/ open in a WebGPU browser tab.";

const text = (t: string, structured?: Record<string, unknown>): McpToolResult => ({ content: [{ type: "text", text: t }], ...(structured ? { structuredContent: structured } : {}) });
const fail = (t: string): McpToolResult => ({ content: [{ type: "text", text: t }], isError: true });

const SCENE_PROPS = {
  view: { type: "string", enum: [...FLORA_VIEWS], description: "plant: one plant near; patch: a few metres of them; seasons: one plant on four days of its year" },
  light: { type: "string", enum: LIGHTS },
  day: { type: "number", minimum: 1, maximum: 365, description: "Day of the year (plant and patch views)" },
  wind: { type: "number", minimum: 0, maximum: 20, description: "m/s" },
  wetness: { type: "number", minimum: 0, maximum: 1 },
  snow: { type: "number", minimum: 0, maximum: 1 },
};

function sceneArgs(args: Record<string, unknown>): { body: Record<string, unknown> } | { error: string } {
  const body: Record<string, unknown> = {};
  if (args.preset !== undefined) {
    const read = parseFloraSpecies(args.preset);
    if (read.error !== null) return { error: `The preset is not valid: ${read.error}` };
    body.species = read.species;
  } else if (typeof args.speciesId === "string") {
    if (!EVERY_SPECIES.some((s) => s.id === args.speciesId)) return { error: `No shipped species "${args.speciesId}" (list_flora_species lists them).` };
    body.speciesId = args.speciesId;
  }
  for (const key of Object.keys(SCENE_PROPS)) if (args[key] !== undefined) body[key] = args[key];
  return { body };
}

export function createFloraStudio(options: FloraStudioOptions = {}): McpServer {
  const labUrls = options.labUrls?.length ? options.labUrls : FLORA_LAB_URLS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const server = new McpServer({ name: "webgpu-flora-studio", version: "0.1.0", title: "WebGPU Flora Studio" });

  server.registerTool({
    name: "list_flora_species",
    title: "List flora species",
    description: "The shipped flora species: id, name, latin name, form (cushion, rosette, forb, fungi, deadwood, bracket, epiphyte), season mode and size. A species is a preset's starting point.",
    inputSchema: { type: "object", properties: {} },
    handler() {
      const rows = EVERY_SPECIES.map((s) => ({ id: s.id, name: s.name, latin: s.latin, archetype: s.archetype, season: s.season, height: s.height, radius: s.radius }));
      return text(rows.map((r) => `${r.id}: ${r.name} (${r.latin}; ${r.archetype}, ${r.season}, ${r.height} m)`).join("\n"), { species: rows });
    },
  });

  server.registerTool({
    name: "get_flora_species",
    title: "Read a flora species as a preset",
    description: "One shipped species, as the JSON preset the lab exports and validate_flora_preset reads.",
    inputSchema: { type: "object", properties: { speciesId: { type: "string" } }, required: ["speciesId"] },
    handler(args) {
      const sp = EVERY_SPECIES.find((s) => s.id === args.speciesId);
      if (!sp) return fail(`No shipped species "${String(args.speciesId)}".`);
      return text(JSON.stringify(sp, null, 2), { preset: { ...sp } });
    },
  });

  server.registerTool({
    name: "validate_flora_preset",
    title: "Check a flora preset",
    description: `Check a preset (one species object, or a list of up to ${MAX_FLORA_SPECIES} with different ids) with the package's own validator. Every setting is required and range-checked; unknown settings are refused. Settings: ${Object.keys(FLORA_SPECIES_RULES).join(", ")}. Also gives its growth, bloom and autumn turn through the year.`,
    inputSchema: { type: "object", properties: { preset: { description: "A FloraSpecies object or a list of them" } }, required: ["preset"] },
    handler(args) {
      const read = parseFloraSpecies(args.preset);
      if (read.error !== null) return fail(`Not valid: ${read.error}`);
      const year = read.species.map((s) => ({
        id: s.id,
        months: Array.from({ length: 12 }, (_, m) => {
          const e = evalFloraSeason(s.season, 15 + m * 30.4);
          return { growth: +e.scale.toFixed(2), bloom: +e.bloom.toFixed(2), autumn: +e.autumn.toFixed(2) };
        }),
      }));
      return text(`Valid: ${read.species.map((s) => s.name).join(", ")}.`, { species: read.species, year });
    },
  });

  server.registerTool({
    name: "preview_flora_preset",
    title: "Show a flora preset in the lab",
    description: "Show a preset (checked first) or a shipped species in the open flora lab, with the given view, light, day, wind and weather.",
    inputSchema: { type: "object", properties: { preset: {}, speciesId: { type: "string" }, ...SCENE_PROPS } },
    async handler(args) {
      const scene = sceneArgs(args);
      if ("error" in scene) return fail(scene.error);
      const res = await postToLab("webgpu-flora", labUrls, fetchImpl, "/__mcp/push", scene.body, START);
      if ("error" in res) return fail(res.error);
      return text(`Shown in the flora lab at ${res.url} (update ${String(res.data.seq ?? "?")}).`, res.data);
    },
  });

  server.registerTool({
    name: "capture_flora_views",
    title: "Capture flora lab views",
    description: "Render a preset or shipped species in the open flora lab and return PNGs of the asked views (plant, patch, seasons), optionally with the species' reference plate. The lab goes back to what it showed unless keepState.",
    inputSchema: {
      type: "object",
      properties: {
        preset: {},
        speciesId: { type: "string" },
        ...SCENE_PROPS,
        views: { type: "array", items: { type: "string", enum: [...FLORA_VIEWS] }, description: "Default plant and seasons" },
        maxPx: { type: "number", description: "Widest a picture is (default 768)" },
        keepState: { type: "boolean" },
        includeReference: { type: "boolean", description: "Also return the lab's reference plate for the species" },
      },
    },
    async handler(args) {
      const scene = sceneArgs(args);
      if ("error" in scene) return fail(scene.error);
      const views = Array.isArray(args.views) ? args.views.filter((v): v is string => (FLORA_VIEWS as readonly string[]).includes(String(v))) : ["plant", "seasons"];
      const res = await postToLab(
        "webgpu-flora",
        labUrls,
        fetchImpl,
        "/__mcp/capture",
        { ...scene.body, views, maxPx: typeof args.maxPx === "number" ? args.maxPx : 768, keepState: args.keepState === true },
        START,
      );
      if ("error" in res) return fail(res.error);
      if (!res.data.ok || !Array.isArray(res.data.shots)) return fail(`The lab could not capture: ${String(res.data.error ?? "no pictures came back")}`);
      const shots = res.data.shots as { view: string; width: number; height: number; data: string }[];
      const content: McpContentBlock[] = [{ type: "text", text: `${String(res.data.species ?? "Flora")} from ${res.url}, day ${String(res.data.day ?? "?")}: ${shots.map((s) => `${s.view} ${s.width}×${s.height}`).join(", ")} (${String(res.data.scans ?? "")}).` }];
      for (const s of shots) content.push({ type: "image", mimeType: "image/png", data: s.data });
      const id = typeof args.speciesId === "string" ? args.speciesId : (scene.body.species as { id: string }[] | undefined)?.[0]?.id;
      if (args.includeReference && id && options.readReferencePlate) {
        const plate = await options.readReferencePlate(id);
        if (plate) content.push({ type: "text", text: `Reference plate: ${plate.path}` }, { type: "image", mimeType: plate.mimeType, data: plate.data });
        else content.push({ type: "text", text: `No reference plate for "${id}".` });
      }
      return { content, structuredContent: { url: res.url, species: res.data.species ?? null, day: res.data.day ?? null, views: shots.map(({ view, width, height }) => ({ view, width, height })) } };
    },
  });

  return server;
}
