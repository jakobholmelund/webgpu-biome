// Unified `webgpu-biome` Nature Studio MCP toolset.
// Pure ES2022 + pure `.ts` imports (no `node:*` and no runtime import of `webgpu-grass`)
// so both `tsc --noEmit` and Node 22 native TS execution (`node mcp/server.mjs`, `node --test`) work cleanly.

import {
  ALL_SPECIES,
  FAR_MODES,
  OCCLUSION_MODES,
  TREE_LOOKS,
  TREE_STRIDE,
  type TreeSpecies,
  checkSpecies,
  cloneSpecies,
  growTree,
  lifeStageSizes,
} from "webgpu-trees";
import { DEFAULT_CLIMATE } from "../src/climate.ts";
import { BIOME_QUALITY_PRESETS } from "../src/detail.ts";
import { BARE_GROUND, type EcotoneRules } from "../src/ecotone.ts";
import { ALL_FLORA_SPECIES, FLORA_ARCHETYPES, FLORA_STRIDE } from "webgpu-flora";
import { BIOME_ECOLOGY_SPECS, type BiomeRecipeId, DEFAULT_SOLVE_SETTINGS, solveRecipeBiome } from "../src/recipe-specs.ts";
import { ALL_ROCK_SPECIES, ROCK_ARCHETYPES, ROCK_STRIDE } from "webgpu-rocks";
import { type BiomeSandbox, type BiomeSandboxSnapshot, type PlantStage, createBiomeSandbox } from "../src/sandbox.ts";
import { TERRAIN_SHAPES, type TerrainShape } from "../src/substrate.ts";
import { type McpContentBlock, McpServer, type McpToolResult } from "./protocol.ts";

export interface BiomeStudioOptions {
  labUrls?: string[];
  fetchImpl?: typeof fetch;
}

const DEFAULT_LAB_URLS = ["http://localhost:5175", "http://localhost:5176", "http://localhost:5199", "http://localhost:5173"];

function okText(text: string, structuredContent?: Record<string, unknown>): McpToolResult {
  return { content: [{ type: "text", text }], ...(structuredContent ? { structuredContent } : {}) };
}

function errText(text: string): McpToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function asciiTree(sp: TreeSpecies): string {
  const tree = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 1);
  const rows = 14;
  const cols = 32;
  const H = Math.max(tree.size.height, 0.5);
  const maxHalfW = Math.max(tree.size.crownRadius * 1.15, tree.size.trunkRadius * 4, 0.6);
  const grid = Array.from({ length: rows }, () => new Array<string>(cols).fill(" "));
  const plot = (x: number, y: number, ch: string) => {
    const col = Math.round(((x / (2 * maxHalfW)) + 0.5) * (cols - 1));
    const row = Math.round((1 - Math.min(1, Math.max(0, y / H))) * (rows - 1));
    if (row >= 0 && row < rows && col >= 0 && col < cols) {
      if (grid[row][col] === " " || ch === "|") grid[row][col] = ch;
    }
  };
  for (let i = 0; i < tree.clumps.count; i++) {
    plot(tree.clumps.x[i], tree.clumps.y[i], "#");
  }
  for (let i = 0; i < tree.skeleton.count; i++) {
    if (tree.skeleton.order[i] === 0) plot(tree.skeleton.x[i], tree.skeleton.y[i], "|");
  }
  return grid.map((r) => r.join("")).join("\n");
}

/** Whether the dev server at `base` is this project's lab bridge (another project's lab may answer first). */
async function isOwnLab(base: string, fetchImpl: typeof fetch, project: string): Promise<boolean | string> {
  const res = await fetchImpl(`${base}/__mcp/status`, { method: "GET" });
  if (!res.ok) return `HTTP ${res.status}`;
  const status = (await res.json()) as { project?: unknown };
  return status.project === project ? true : `serves ${typeof status.project === "string" ? status.project : "an unnamed project"}, not ${project}`;
}

async function postToLab(
  labUrls: string[],
  fetchImpl: typeof fetch,
  endpoint: "/__mcp/push" | "/__mcp/capture",
  body: Record<string, unknown>,
): Promise<{ url: string; data: Record<string, unknown> } | { error: string }> {
  const errors: string[] = [];
  // One id for this command across every port tried, so the bridge applies it once.
  const isCommand = endpoint === "/__mcp/push" && (body.sandboxActions !== undefined || body.importSnapshot !== undefined);
  const payload = isCommand && typeof body.commandId !== "string" ? { ...body, commandId: crypto.randomUUID() } : body;
  for (const base of labUrls) {
    const clean = base.replace(/\/+$/, "");
    try {
      const own = await isOwnLab(clean, fetchImpl, "webgpu-biome");
      if (own !== true) {
        errors.push(`${clean}: ${own}`);
        continue;
      }
      const res = await fetchImpl(`${clean}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        errors.push(`${clean}: HTTP ${res.status}`);
        continue;
      }
      const data = (await res.json()) as Record<string, unknown>;
      return { url: clean, data };
    } catch (e) {
      errors.push(`${clean}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { error: `Could not reach the webgpu-biome lab (${errors.join("; ")}). Start \`pnpm lab:biome\` and open /lab/.` };
}

export function createBiomeStudio(options: BiomeStudioOptions = {}): McpServer {
  const labUrls = options.labUrls && options.labUrls.length > 0 ? options.labUrls : DEFAULT_LAB_URLS;
  const fetchImpl = options.fetchImpl ?? fetch;

  const server = new McpServer({
    name: "webgpu-biome-studio",
    version: "0.2.0",
    title: "WebGPU Biome & Nature Studio",
  });

  const sandboxes = new Map<string, BiomeSandbox>();
  const getSandbox = (recipeId: BiomeRecipeId): BiomeSandbox => {
    const existing = sandboxes.get(recipeId);
    if (existing) return existing;
    const rec = BIOME_ECOLOGY_SPECS[recipeId];
    const { grid, solved, phenology } = solveRecipeBiome(rec);
    const sb = createBiomeSandbox({
      baseSubstrate: grid,
      rules: rec.rules,
      initialSolved: solved,
      treeSpecies: ALL_SPECIES,
      foliageRetention: phenology.foliageRetention,
      mapCell: DEFAULT_SOLVE_SETTINGS.mapCell,
      canopyCell: DEFAULT_SOLVE_SETTINGS.canopyCell,
      seed: DEFAULT_SOLVE_SETTINGS.seed,
    });
    sandboxes.set(recipeId, sb);
    return sb;
  };

  server.registerTool({
    name: "get_biome_guide",
    title: "Get Biome & Species Guide",
    description: "Lists built-in BiomeRecipes, all 52 tree species, all 28 flora/epiphyte species, all 14 rock lithologies, and climate/niche defaults.",
    inputSchema: { type: "object", properties: {} },
    handler() {
      const guide = {
        recipes: Object.values(BIOME_ECOLOGY_SPECS).map((r) => ({
          id: r.id,
          title: r.title,
          terrain: r.terrain,
          defaultSide: r.defaultSide,
          defaultDay: r.climate.day ?? DEFAULT_CLIMATE.day,
          defaultHour: r.climate.hour ?? DEFAULT_CLIMATE.hour,
        })),
        treeLooks: TREE_LOOKS,
        qualityPresets: BIOME_QUALITY_PRESETS,
        treeFarModes: FAR_MODES,
        treeOcclusionModes: OCCLUSION_MODES,
        treeSpecies: ALL_SPECIES.map((s) => ({ name: s.name, latin: s.latin, architecture: s.architecture, leafKind: s.leafKind, height: s.height })),
        floraArchetypes: FLORA_ARCHETYPES,
        floraSpecies: ALL_FLORA_SPECIES.map((f) => ({ id: f.id, name: f.name, archetype: f.archetype, season: f.season, height: f.height })),
        rockArchetypes: ROCK_ARCHETYPES,
        rockSpecies: ALL_ROCK_SPECIES.map((rk) => ({ id: rk.id, name: rk.name, archetype: rk.archetype, height: rk.height, radius: rk.radius })),
        defaultClimate: DEFAULT_CLIMATE,
        solveSettings: DEFAULT_SOLVE_SETTINGS,
      };
      return okText(
        `webgpu-biome guide: ${guide.recipes.length} recipes, ${guide.rockSpecies.length} rock lithologies, ${guide.treeSpecies.length} tree species, ${guide.floraSpecies.length} flora/epiphyte species.`,
        guide,
      );
    },
  });

  server.registerTool({
    name: "inspect_biome",
    title: "Inspect Solved Biome",
    description: "Solves terrain hydrology, overstory trees, canopy feedback, flora, epiphytes, and turf shares using the canonical lab ecology & solve grid.",
    inputSchema: {
      type: "object",
      properties: {
        recipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
        side: { type: "number", description: "Plot side length in metres (default recipe.defaultSide, i.e. 320)" },
        day: { type: "number", description: "Day of year 1..365" },
        seed: { type: "number" },
      },
    },
    handler(args) {
      const recipeId = (
        typeof args.recipe === "string" && args.recipe in BIOME_ECOLOGY_SPECS ? args.recipe : "woodlandMeadow"
      ) as BiomeRecipeId;
      const rec = BIOME_ECOLOGY_SPECS[recipeId];
      const side =
        typeof args.side === "number" && Number.isFinite(args.side)
          ? Math.max(60, Math.min(500, args.side))
          : rec.defaultSide;
      const day =
        typeof args.day === "number" && Number.isFinite(args.day)
          ? args.day
          : rec.climate.day ?? DEFAULT_CLIMATE.day;
      const seed =
        typeof args.seed === "number" && Number.isFinite(args.seed)
          ? args.seed
          : DEFAULT_SOLVE_SETTINGS.seed;

      const { solved, phenology } = solveRecipeBiome(rec, { side, day, seed });

      const rockCounts: Record<string, number> = {};
      for (let i = 0; i < solved.rockCount; i++) {
        const sp = ALL_ROCK_SPECIES[Math.round(solved.rocks[i * ROCK_STRIDE + 3])];
        if (sp) rockCounts[sp.id] = (rockCounts[sp.id] ?? 0) + 1;
      }

      const treeCounts: Record<string, number> = {};
      for (let i = 0; i < solved.treeCount; i++) {
        const sp = ALL_SPECIES[Math.round(solved.trees[i * TREE_STRIDE + 3])];
        if (sp) treeCounts[sp.name] = (treeCounts[sp.name] ?? 0) + 1;
      }

      const floraCounts: Record<string, number> = {};
      for (let i = 0; i < solved.floraCount; i++) {
        const sp = ALL_FLORA_SPECIES[Math.round(solved.flora[i * FLORA_STRIDE + 3])];
        if (sp) floraCounts[sp.id] = (floraCounts[sp.id] ?? 0) + 1;
      }

      let bareGroundCells = 0;
      const totalGrassCells = solved.grassMap.ids.length;
      for (let k = 0; k < totalGrassCells; k++) if (solved.grassMap.ids[k] === BARE_GROUND) bareGroundCells++;
      const bareShare = totalGrassCells > 0 ? bareGroundCells / totalGrassCells : 0;

      const summary = {
        recipe: rec.id,
        side,
        day,
        seed,
        phenology,
        rockCount: solved.rockCount,
        treeCount: solved.treeCount,
        groundFloraCount: solved.groundFloraCount,
        epiphyteCount: solved.epiphyteCount,
        floraCount: solved.floraCount,
        meanShelter: Number(solved.meanShelter.toFixed(4)),
        bareGroundCells,
        totalGrassCells,
        bareGroundShare: Number(bareShare.toFixed(4)),
        rockCounts,
        treeCounts,
        floraCounts,
      };
      return okText(
        `${rec.title} (${side} m, day ${day}): ${solved.rockCount} rocks, ${solved.treeCount} trees, ${solved.floraCount} flora/epiphytes (${solved.groundFloraCount} ground + ${solved.epiphyteCount} epiphytes), mean shelter ${(solved.meanShelter * 100).toFixed(1)}%, bare/forest-floor ${(bareShare * 100).toFixed(2)}%.`,
        summary,
      );
    },
  });

  server.registerTool({
    name: "design_tree_for_biome",
    title: "Validate & Grow Tree Species",
    description: "Validates a TreeSpecies (cloned from a baseSpecies with optional overrides), grows it, and returns metrics + ASCII silhouette.",
    inputSchema: {
      type: "object",
      properties: {
        baseSpecies: { type: "string", description: "Existing species name (e.g. Oak, Scots pine)" },
        overrides: { type: "object", description: "Partial TreeSpecies overrides" },
      },
      required: ["baseSpecies"],
    },
    handler(args) {
      const baseName = typeof args.baseSpecies === "string" ? args.baseSpecies : "Oak";
      const found = ALL_SPECIES.find((s) => s.name.toLowerCase() === baseName.toLowerCase());
      if (!found) return errText(`Unknown baseSpecies "${baseName}".`);
      const merged = cloneSpecies(found);
      if (typeof args.overrides === "object" && args.overrides !== null && !Array.isArray(args.overrides)) {
        Object.assign(merged, args.overrides);
      }
      const errs = checkSpecies(merged);
      if (errs.length > 0) return errText(`Invalid TreeSpecies: ${errs.join("; ")}`);
      const g = growTree(merged, { height: merged.height, crownRadius: merged.crownRadius, crownBase: merged.crownBase, trunkRadius: merged.trunkRadius }, 1);
      const stages = lifeStageSizes(merged).map((st) => ({ key: st.key, height: Number(st.size.height.toFixed(2)), crownRadius: Number(st.size.crownRadius.toFixed(2)) }));
      return okText(`${merged.name}: ${g.clumps.count} clumps, ${g.skeleton.count} skeleton nodes\n\n${asciiTree(merged)}`, {
        species: merged,
        clumps: g.clumps.count,
        skeletonNodes: g.skeleton.count,
        stages,
      });
    },
  });

  server.registerTool({
    name: "update_biome_lab",
    title: "Push State to Biome Lab",
    description: "Updates the open `/lab/` WebGPU Biome session (studio mode, specimen species, recipe, look, view, camera pose, climate, occlusion, flora/rock layers).",
    inputSchema: {
      type: "object",
      properties: {
        studio: { type: "string", enum: ["biome", "flora", "rocks"], description: "Switch between full Ecosystem, Flora Studio, or Rock Studio" },
        studioSpecies: { type: "string", description: "Flora species ID or Rock lithology ID when in Flora/Rock Studio" },
        studioView: { type: "string", description: "Studio camera stop (specimen, grazing, crown, far, outcrop, cleavage, cliffWall, shoreline)" },
        recipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
        look: { type: "string", enum: [...TREE_LOOKS] },
        view: { type: "string", enum: ["vista", "edge", "under", "floor"] },
        pose: { type: "array", items: { type: "number" }, description: "[x, z, eyeHeight, yaw, pitch]" },
        hour: { type: "number" },
        day: { type: "number" },
        windSpeed: { type: "number" },
        wetness: { type: "number" },
        snow: { type: "number" },
        drought: { type: "number" },
        cloudCover: { type: "number" },
        lichen: { type: "number" },
        occlusion: { type: "string", enum: ["depth", "canopy", "off"] },
        quality: { type: "string", enum: [...BIOME_QUALITY_PRESETS] },
        detail: { type: "object", description: "Nested BiomeDetailPatch (trees, grass, flora, rocks)" },
        floraShow: { type: "object" },
        rockShow: { type: "object" },
      },
    },
    async handler(args) {
      const res = await postToLab(labUrls, fetchImpl, "/__mcp/push", args);
      if ("error" in res) return errText(res.error);
      return okText(`Pushed biome update to ${res.url} (seq ${res.data.seq ?? "?"}).`, res.data);
    },
  });

  server.registerTool({
    name: "compose_biome",
    title: "Compose & Validate Custom Biome",
    description: "Validates a custom multi-stratum ecosystem (terrain, waterLevel, overstory trees, rocks, flora, epiphytes, climate), solves placement headlessly, and optionally pushes it live to `/lab/`.",
    inputSchema: {
      type: "object",
      properties: {
        baseRecipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
        title: { type: "string" },
        terrain: { type: "string", enum: [...TERRAIN_SHAPES] },
        side: { type: "number" },
        waterLevel: { type: ["number", "null"], description: "Water surface elevation in metres, or null to disable water" },
        overstory: { type: "array", items: { type: "object" } },
        rocks: { type: "array", items: { type: "object" } },
        flora: { type: "array", items: { type: "object" } },
        epiphytes: { type: "array", items: { type: "object" } },
        climate: { type: "object" },
        quality: { type: "string", enum: [...BIOME_QUALITY_PRESETS] },
        farMode: { type: "string", enum: [...FAR_MODES] },
        pushToLab: { type: "boolean" },
      },
    },
    async handler(args) {
      const baseId = (
        typeof args.baseRecipe === "string" && args.baseRecipe in BIOME_ECOLOGY_SPECS ? args.baseRecipe : "woodlandMeadow"
      ) as BiomeRecipeId;
      const base = BIOME_ECOLOGY_SPECS[baseId];
      const terrain = typeof args.terrain === "string" && (TERRAIN_SHAPES as readonly string[]).includes(args.terrain)
        ? (args.terrain as TerrainShape)
        : base.terrain;
      const side =
        typeof args.side === "number" && Number.isFinite(args.side)
          ? Math.max(80, Math.min(480, args.side))
          : base.defaultSide;
      const waterLevel = args.waterLevel === null ? undefined : typeof args.waterLevel === "number" ? args.waterLevel : base.rules.waterLevel;

      const treeNames = new Set(ALL_SPECIES.map((s) => s.name));
      const rockIds = new Set(ALL_ROCK_SPECIES.map((r) => r.id));
      const floraIds = new Set(ALL_FLORA_SPECIES.map((f) => f.id));

      const overstory = Array.isArray(args.overstory) ? (args.overstory as EcotoneRules["overstory"]) : base.rules.overstory;
      for (const og of overstory) {
        if (!treeNames.has(og.speciesName)) return errText(`Unknown tree species "${og.speciesName}" in overstory.`);
      }
      const rocks = Array.isArray(args.rocks) ? (args.rocks as NonNullable<EcotoneRules["rocks"]>) : (base.rules.rocks ?? []);
      for (const rg of rocks) {
        if (!rockIds.has(rg.speciesId)) return errText(`Unknown rock lithology "${rg.speciesId}" in rocks.`);
      }
      const flora = Array.isArray(args.flora) ? (args.flora as NonNullable<EcotoneRules["flora"]>) : (base.rules.flora ?? []);
      for (const fg of flora) {
        if (!floraIds.has(fg.speciesId)) return errText(`Unknown flora species "${fg.speciesId}" in flora.`);
      }
      const epiphytes = Array.isArray(args.epiphytes) ? (args.epiphytes as NonNullable<EcotoneRules["epiphytes"]>) : (base.rules.epiphytes ?? []);
      for (const eg of epiphytes) {
        if (!floraIds.has(eg.speciesId)) return errText(`Unknown epiphyte species "${eg.speciesId}" in epiphytes.`);
      }

      const composedRules: EcotoneRules = {
        ...base.rules,
        waterLevel,
        overstory,
        rocks,
        flora,
        epiphytes,
      };
      const day = typeof (args.climate as Record<string, unknown> | undefined)?.day === "number"
        ? ((args.climate as Record<string, unknown>).day as number)
        : base.climate.day ?? DEFAULT_CLIMATE.day;
      const { solved } = solveRecipeBiome(
        { ...base, terrain },
        { side, day, seed: DEFAULT_SOLVE_SETTINGS.seed, rules: composedRules },
      );

      const title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : `Composed ${base.title}`;
      const customSpec = {
        baseRecipe: base.id,
        title,
        terrain,
        water: waterLevel === undefined ? null : {
          level: waterLevel,
          shallowColor: [0.05, 0.28, 0.25] as const,
          deepColor: [0.015, 0.08, 0.14] as const,
          clarity: 2.2,
          ripple: 0.45,
        },
        rules: composedRules,
        climate: typeof args.climate === "object" && args.climate !== null ? (args.climate as Record<string, unknown>) : undefined,
      };

      let pushedUrl: string | undefined;
      if (args.pushToLab) {
        const pushBody: Record<string, unknown> = { customSpec };
        if (typeof args.quality === "string") pushBody.quality = args.quality;
        if (typeof args.farMode === "string") pushBody.detail = { trees: { farMode: args.farMode } };
        const res = await postToLab(labUrls, fetchImpl, "/__mcp/push", pushBody);
        if ("error" in res) return errText(res.error);
        pushedUrl = res.url;
      }

      return okText(
        `Composed "${title}" (${terrain}, ${side} m): ${solved.rockCount} rocks, ${solved.treeCount} trees, ${solved.floraCount} flora/epiphytes.${pushedUrl ? ` Pushed live to ${pushedUrl}.` : ""}`,
        {
          title,
          terrain,
          side,
          waterLevel: waterLevel ?? null,
          rockCount: solved.rockCount,
          treeCount: solved.treeCount,
          floraCount: solved.floraCount,
          groundFloraCount: solved.groundFloraCount,
          epiphyteCount: solved.epiphyteCount,
          meanShelter: Number(solved.meanShelter.toFixed(4)),
          ...(pushedUrl ? { pushedUrl } : {}),
          customSpec,
        },
      );
    },
  });

  server.registerTool({
    name: "capture_biome_views",
    title: "Capture Live Biome WebGPU Views",
    description: "Captures live WebGPU PNG snapshots (`vista`, `edge`, `under`, `floor`) from the open `/lab/` session for visual inspection.",
    inputSchema: {
      type: "object",
      properties: {
        views: { type: "array", items: { type: "string" }, description: "View names (default ['vista', 'under', 'floor'])" },
        maxPx: { type: "number", description: "Max image dimension in pixels (default 800)" },
        payload: { type: "object", description: "Optional biome/climate state to apply before capturing" },
      },
    },
    async handler(args) {
      const res = await postToLab(labUrls, fetchImpl, "/__mcp/capture", {
        views: Array.isArray(args.views) ? args.views : ["vista", "under", "floor"],
        maxPx: typeof args.maxPx === "number" ? args.maxPx : 800,
        ...(typeof args.payload === "object" && args.payload !== null ? { payload: args.payload } : {}),
      });
      if ("error" in res) return errText(res.error);
      if (!res.data.ok || !Array.isArray(res.data.shots)) {
        return errText(`Capture failed: ${String(res.data.error ?? "unknown error")}`);
      }
      const shots = res.data.shots as { view: string; width: number; height: number; data: string }[];
      const content: McpContentBlock[] = [
        {
          type: "text",
          text: `Captured ${shots.length} view(s) from ${res.url}: ${shots.map((s) => `${s.view} (${s.width}x${s.height})`).join(", ")}.`,
        },
      ];
      for (const s of shots) {
        content.push({ type: "image", mimeType: "image/png", data: s.data });
      }
      return { content, structuredContent: { url: res.url, count: shots.length } };
    },
  });

  server.registerTool({
    name: "edit_biome_stand",
    title: "Edit Living Biome Stand",
    description: "Plant trees or flora, inoculate mycorrhiza, coppice or fell trees, or reset the living sandbox stand, optionally pushing live to `/lab/`.",
    inputSchema: {
      type: "object",
      properties: {
        recipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
        action: {
          type: "string",
          enum: ["plantTree", "plantFlora", "inoculateMycorrhiza", "coppiceTree", "fellTree", "reset"],
        },
        x: { type: "number" },
        z: { type: "number" },
        species: { type: "string", description: "Tree species name for plantTree" },
        dna: { type: "string", description: "Optional DNA1-... cultivar code from webgpu-trees" },
        stage: { type: "string", enum: ["sapling", "young", "mid", "mature"] },
        speciesId: { type: "string", description: "Flora species id for plantFlora" },
        count: { type: "number" },
        radius: { type: "number" },
        pushToLab: { type: "boolean" },
      },
      required: ["action"],
    },
    async handler(args) {
      const recipeId = (
        typeof args.recipe === "string" && args.recipe in BIOME_ECOLOGY_SPECS ? args.recipe : "woodlandMeadow"
      ) as BiomeRecipeId;
      const sb = getSandbox(recipeId);
      const action = String(args.action);
      const x = typeof args.x === "number" && Number.isFinite(args.x) ? args.x : 0;
      const z = typeof args.z === "number" && Number.isFinite(args.z) ? args.z : 0;
      const radius = typeof args.radius === "number" && Number.isFinite(args.radius) ? args.radius : undefined;
      const stage = (
        typeof args.stage === "string" && ["sapling", "young", "mid", "mature"].includes(args.stage) ? args.stage : undefined
      ) as PlantStage | undefined;

      let res;
      if (action === "plantTree") {
        res = sb.plantTree({
          x,
          z,
          species: typeof args.species === "string" ? args.species : undefined,
          dna: typeof args.dna === "string" ? args.dna : undefined,
          stage,
        });
      } else if (action === "plantFlora") {
        res = sb.plantFlora({
          x,
          z,
          speciesId: typeof args.speciesId === "string" ? args.speciesId : "foxglove",
          count: typeof args.count === "number" ? args.count : undefined,
        });
      } else if (action === "inoculateMycorrhiza") {
        res = sb.inoculateMycorrhiza({ x, z, radius });
      } else if (action === "coppiceTree") {
        res = sb.coppiceTree({ x, z, radius });
      } else if (action === "fellTree") {
        res = sb.fellTree({ x, z, radius });
      } else if (action === "reset") {
        res = sb.reset();
      } else {
        return errText(`Unsupported action "${action}".`);
      }

      if (!res.ok) return errText(res.note);

      if (args.pushToLab) {
        const pushRes = await postToLab(labUrls, fetchImpl, "/__mcp/push", {
          recipe: recipeId,
          sandboxActions: [
            {
              action,
              x,
              z,
              ...(typeof args.species === "string" ? { species: args.species } : {}),
              ...(typeof args.dna === "string" ? { dna: args.dna } : {}),
              ...(stage ? { stage } : {}),
              ...(typeof args.speciesId === "string" ? { speciesId: args.speciesId } : {}),
              ...(typeof args.count === "number" ? { count: args.count } : {}),
              ...(radius !== undefined ? { radius } : {}),
            },
          ],
        });
        if ("error" in pushRes) return errText(pushRes.error);
      }

      return okText(res.note, {
        recipe: recipeId,
        ...res,
        meanShelter: Number(res.meanShelter.toFixed(4)),
      });
    },
  });

  server.registerTool({
    name: "step_biome_succession",
    title: "Advance Ecological Succession",
    description: "Advances tree growth, pioneer gap recruitment, and shade-tolerant understorey succession by N years.",
    inputSchema: {
      type: "object",
      properties: {
        recipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
        years: { type: "number", description: "Years to advance (1..100)" },
        pushToLab: { type: "boolean" },
      },
    },
    async handler(args) {
      const recipeId = (
        typeof args.recipe === "string" && args.recipe in BIOME_ECOLOGY_SPECS ? args.recipe : "woodlandMeadow"
      ) as BiomeRecipeId;
      const years = typeof args.years === "number" && Number.isFinite(args.years) ? args.years : 5;
      const sb = getSandbox(recipeId);
      const res = sb.stepSuccession(years);

      if (args.pushToLab) {
        const pushRes = await postToLab(labUrls, fetchImpl, "/__mcp/push", {
          recipe: recipeId,
          sandboxActions: [{ action: "stepSuccession", years }],
        });
        if ("error" in pushRes) return errText(pushRes.error);
      }

      return okText(res.note, {
        recipe: recipeId,
        ...res,
        meanShelter: Number(res.meanShelter.toFixed(4)),
      });
    },
  });

  server.registerTool({
    name: "export_biome_snapshot",
    title: "Export Living Stand Snapshot",
    description: "Exports the full deterministic BiomeSandboxSnapshot JSON (trees with DNA & generation, bred cultivars, manual flora, mycorrhiza patches) for save/restore.",
    inputSchema: {
      type: "object",
      properties: {
        recipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
      },
    },
    handler(args) {
      const recipeId = (
        typeof args.recipe === "string" && args.recipe in BIOME_ECOLOGY_SPECS ? args.recipe : "woodlandMeadow"
      ) as BiomeRecipeId;
      const sb = getSandbox(recipeId);
      const snapshot = sb.exportSnapshot(recipeId);
      return okText(
        `Exported snapshot for "${recipeId}" (yr ${snapshot.year}, ${snapshot.trees.length} trees, F${sb.maxGeneration}, ${sb.wildHybridCount} wild hybrids).`,
        {
          recipe: recipeId,
          maxGeneration: sb.maxGeneration,
          wildHybridCount: sb.wildHybridCount,
          snapshot,
        },
      );
    },
  });

  server.registerTool({
    name: "import_biome_snapshot",
    title: "Import Living Stand Snapshot",
    description: "Restores a saved BiomeSandboxSnapshot JSON into the headless sandbox (and optionally pushes live to `/lab/`).",
    inputSchema: {
      type: "object",
      properties: {
        recipe: { type: "string", enum: Object.keys(BIOME_ECOLOGY_SPECS) },
        snapshot: { type: "object", description: "Saved BiomeSandboxSnapshot (version 1)" },
        pushToLab: { type: "boolean" },
      },
      required: ["snapshot"],
    },
    async handler(args) {
      const snap = args.snapshot as BiomeSandboxSnapshot;
      const recipeId = (
        typeof args.recipe === "string" && args.recipe in BIOME_ECOLOGY_SPECS
          ? args.recipe
          : typeof snap?.recipeId === "string" && snap.recipeId in BIOME_ECOLOGY_SPECS
            ? snap.recipeId
            : "woodlandMeadow"
      ) as BiomeRecipeId;
      const sb = getSandbox(recipeId);
      const res = sb.importSnapshot(snap);
      if (!res.ok) return errText(res.note);

      if (args.pushToLab) {
        const pushRes = await postToLab(labUrls, fetchImpl, "/__mcp/push", {
          recipe: recipeId,
          importSnapshot: snap,
        });
        if ("error" in pushRes) return errText(pushRes.error);
      }

      return okText(res.note, {
        recipe: recipeId,
        ...res,
        meanShelter: Number(res.meanShelter.toFixed(4)),
      });
    },
  });

  return server;
}
