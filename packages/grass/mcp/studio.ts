// Unified `webgpu-grass` Nature & Sward Studio MCP server.
// Pure ES2022 + Web APIs + `../src/index.ts` (zero `node:*` imports) so strict
// `tsc --noEmit` and Node 22 native TS execution both stay dependency-free.

import {
  FLOWERS,
  GRASSES,
  type GrassMix,
  type GrassName,
  MAX_BLOOMS,
  MAX_SPECIES,
  type Species,
  checkSpecies,
  cloneSpecies,
  leafSeenShare,
  mixChances,
  mostCover,
  tuftHalfWidth,
} from "../src/index.ts";
import { type McpContentBlock, McpServer, type McpToolResult } from "./protocol.ts";

export interface GrassStudioOptions {
  labUrls?: string[];
  fetchImpl?: typeof fetch;
  writePresetFile?: (relativePath: string, jsonText: string) => Promise<string>;
  readReferenceImage?: (speciesName: string, view?: string) => Promise<{ mimeType: string; data: string; path: string } | null>;
}

const DEFAULT_LAB_URLS = ["http://localhost:5174", "http://localhost:5173", "http://localhost:5198", "http://localhost:5176"];

export const NATURAL_GRASS_KEYS: readonly GrassName[] = [
  "redFescueRough",
  "fescueInSeed",
  "hayMeadow",
  "marram",
  "sheepsFescue",
  "commonBent",
  "yorkshireFog",
  "sweetVernal",
  "wavyHairGrass",
  "creepingBent",
  "saltmarshRush",
  "softRush",
  "tuftedHairGrass",
  "purpleMoorGrass",
  "cottonGrass",
  "pendulousSedge",
  "crestedDogsTail",
  "lymeGrass",
];

export const CUT_TURF_KEYS: readonly GrassName[] = [
  "bentGreen",
  "bentCollar",
  "ryeFairway",
  "ryeFirstCut",
  "rough",
  "bermudaFairway",
  "bluegrassLawn",
  "poaGreen",
  "kikuyuFairway",
  "kikuyuRough",
  "fescueGreen",
  "fescueFairway",
];

export type StudioViewId = "clump" | "tuft" | "grazing" | "sward" | "ball-lie" | "stripes";

export const STUDIO_VIEWS: Record<StudioViewId, { label: string; kind: "natural" | "cutTurf"; purpose: string }> = {
  clump: {
    label: "One clump",
    kind: "natural",
    purpose: "Isolated multi-tuft clump on neutral soil mound; inspect tussock splay, droop, dead straw (`dry`), seedhead protrusion, and stem thickness.",
  },
  tuft: {
    label: "One tuft",
    kind: "natural",
    purpose: "Close single-tuft inspection of individual leaf widths, fold vs round `stem`, pointed tips, and tip/seed tint gradient.",
  },
  grazing: {
    label: "Grazing stand",
    kind: "natural",
    purpose: "Unmown single-species stand at ~1.25x sward height under low backlit raking sun (16 deg); inspects translucency, panicle haze, sheen, and blooms.",
  },
  sward: {
    label: "Standing sward",
    kind: "natural",
    purpose: "Standing 1.55 m view across an unmown stand; checks tussock spacing (`tussock`, `clumpScale`), ground visibility (`soil`, `groundDetail`), and near-to-tuft continuity.",
  },
  "ball-lie": {
    label: "Cut-turf ball lie",
    kind: "cutTurf",
    purpose: "Non-AI calibration shot with a 42.67 mm golf ball (`fov 36 deg`, `eye 22 cm`) for greens, fairways, and roughs.",
  },
  stripes: {
    label: "Mown stripes",
    kind: "cutTurf",
    purpose: "Elevated 4.5 m view with roller lay stripes and raking sun (`24 deg`) for cut-turf optical calibration.",
  },
};

function okText(text: string, structuredContent?: Record<string, unknown>): McpToolResult {
  return { content: [{ type: "text", text }], ...(structuredContent ? { structuredContent } : {}) };
}

function errText(text: string): McpToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function categoryOf(key: string): "natural" | "cutTurf" | "custom" {
  if ((NATURAL_GRASS_KEYS as readonly string[]).includes(key)) return "natural";
  if ((CUT_TURF_KEYS as readonly string[]).includes(key)) return "cutTurf";
  return "custom";
}

function speciesDiagnostics(sp: Species, key?: string) {
  // 50 deg vertical FOV at 720 px tall => ~0.001295 rad/px.
  const pixelRad = (2 * Math.tan((25 * Math.PI) / 180)) / 720;
  const fineSeenAt3m = Number(leafSeenShare(sp.width, 3, pixelRad, 1).toFixed(3));
  const fineSeenAt6m = Number(leafSeenShare(sp.width, 6, pixelRad, 1).toFixed(3));
  const tuftWidthMm = Number((tuftHalfWidth(sp.width * 0.5, 4, 3, 0.25) * 2000).toFixed(2));
  const warnings: string[] = [];

  if (key && categoryOf(key) === "natural") {
    if (sp.tip !== "point") warnings.push(`natural grass "${sp.name}" uses tip="${sp.tip}" instead of "point"`);
    if (sp.lay > 0.05) warnings.push(`natural grass "${sp.name}" has lay=${sp.lay} > 0 (roller flattening)`);
    if (sp.cutTip > 0.05) warnings.push(`natural grass "${sp.name}" has cutTip=${sp.cutTip} > 0`);
    if (sp.height >= 0.05 && !sp.tufted) warnings.push(`tall natural grass "${sp.name}" (${sp.height} m) should set tufted=true`);
  }
  if (sp.height <= 0.025 && sp.seedHead > 0.35) {
    warnings.push(`short cut turf (${(sp.height * 1000).toFixed(1)} mm) has high seedHead=${sp.seedHead}`);
  }
  if ((sp.blooms?.length ?? 0) > MAX_BLOOMS) {
    warnings.push(`blooms exceed MAX_BLOOMS (${MAX_BLOOMS})`);
  }

  return {
    aspectRatio: Number((sp.height / Math.max(1e-4, sp.width)).toFixed(1)),
    fineSeenAt3m,
    fineSeenAt6m,
    tuftWidthMm,
    warnings,
  };
}

function asciiTussock(sp: Species): string {
  const rows = 10;
  const cols = 30;
  const grid = Array.from({ length: rows }, () => new Array<string>(cols).fill(" "));
  const mid = Math.floor(cols / 2);
  const spreadCols = Math.min(13, Math.max(4, Math.round(4 + sp.splay * 5 + sp.droop * 2)));
  const stemCount = Math.min(11, Math.max(5, Math.round(5 + sp.density * 3)));
  const seedOn = sp.seedHead > 0.2 && sp.seedShare > 0.1;

  for (let i = 0; i < stemCount; i++) {
    const frac = stemCount === 1 ? 0 : (i / (stemCount - 1)) * 2 - 1;
    const seedRow = seedOn && i % 2 === 1 ? 0 : Math.min(rows - 3, Math.round(sp.heightSpread * 2.5 * ((i * 7) % 3) * 0.5));
    for (let r = rows - 1; r >= seedRow; r--) {
      const t = (rows - 1 - r) / Math.max(1, rows - 1 - seedRow);
      const lean = Math.round(frac * spreadCols * Math.pow(t, 1 + sp.droop * 0.35));
      const c = Math.max(0, Math.min(cols - 1, mid + lean));
      let ch = frac < -0.2 ? "\\" : frac > 0.2 ? "/" : "|";
      if (r === seedRow && seedOn && i % 2 === 1) ch = "*";
      else if (r === seedRow && sp.flower > 0.15 && sp.stem > 0.5 && i % 3 === 0) ch = "o";
      grid[r][c] = ch;
    }
  }
  return grid.map((r) => r.join("")).join("\n");
}

async function postToLab(
  labUrls: string[],
  fetchImpl: typeof fetch,
  endpoint: "/__mcp/push" | "/__mcp/capture",
  body: Record<string, unknown>,
): Promise<{ url: string; data: Record<string, unknown> } | { error: string }> {
  const errors: string[] = [];
  for (const base of labUrls) {
    const clean = base.replace(/\/+$/, "");
    try {
      // Another project's lab may answer on one of these ports: send only to the grass lab's bridge.
      const status = await fetchImpl(`${clean}/__mcp/status`, { method: "GET" });
      const project = status.ok ? ((await status.json()) as { project?: unknown }).project : undefined;
      if (project !== "webgpu-grass") {
        errors.push(`${clean}: ${status.ok ? `serves ${typeof project === "string" ? project : "an unnamed project"}, not webgpu-grass` : `HTTP ${status.status}`}`);
        continue;
      }
      const res = await fetchImpl(`${clean}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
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
  return { error: `Could not reach the webgpu-grass lab (${errors.join("; ")}). Start \`pnpm lab:grass\` and open /lab/.` };
}

export function createGrassStudio(options: GrassStudioOptions = {}): McpServer {
  const labUrls = options.labUrls && options.labUrls.length > 0 ? options.labUrls : DEFAULT_LAB_URLS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sessionSpecies = new Map<string, Species>();

  const findSpeciesEntry = (keyOrName: string): { key: string; species: Species } | null => {
    if (keyOrName in GRASSES) {
      const k = keyOrName as GrassName;
      return { key: k, species: cloneSpecies([GRASSES[k]])[0] };
    }
    const lower = keyOrName.toLowerCase();
    for (const [k, s] of sessionSpecies.entries()) {
      if (k.toLowerCase() === lower || s.name.toLowerCase() === lower) {
        return { key: k, species: cloneSpecies([s])[0] };
      }
    }
    for (const [k, s] of Object.entries(GRASSES)) {
      if (k.toLowerCase() === lower || s.name.toLowerCase() === lower) {
        return { key: k, species: cloneSpecies([s])[0] };
      }
    }
    return null;
  };

  const server = new McpServer({
    name: "webgpu-grass-studio",
    version: "0.1.0",
    title: "WebGPU Grass & Sward Studio",
  });

  server.registerTool({
    name: "get_grass_guide",
    title: "Get Botanical Grass Studio Guide",
    description:
      "Returns Species & Flower field semantics, natural grass vs cut turf separation, studio views, and AI reference prompt guidance for natural grasses.",
    inputSchema: { type: "object", properties: {} },
    handler() {
      const guide = {
        naturalKeys: [...NATURAL_GRASS_KEYS],
        cutTurfKeys: [...CUT_TURF_KEYS],
        studioViews: STUDIO_VIEWS,
        flowers: Object.entries(FLOWERS).map(([id, f]) => ({
          id,
          name: f.name,
          form: f.form ?? "disc",
          stemM: f.stem,
          petalColor: f.petalColor,
          light: f.light ?? 0.3,
        })),
        critiqueWorkflow: {
          naturalGrass:
            "Generate a neutral studio clump plate + low-angle grazing sunlight photo for unmown natural grasses/rushes, then compare against capture_grass_views(['clump','grazing','sward']).",
          cutTurf:
            "Avoid generative images for 3-15 mm greens/fairways (models draw lawn-length blades). Use capture_grass_views(['ball-lie','stripes']) with measured widths and lie instead.",
          promptTemplate:
            "Botanical studio plate: isolated <Species> (<Latin>) grass tussock/clump on a small mound of dark soil against a clean neutral pale sky-blue studio backdrop, side profile at 35 degrees, natural daylight showing blade width, arch, dead straw base, and seed panicles.",
        },
        ranges: {
          height: "0.003..1.1 m (natural grasses/rushes typically 0.16..0.90 m)",
          heightSpread: "0..1 (natural 0.45..0.90)",
          width: "0.0004..0.012 m (4 mm = 0.004)",
          splay: "0..2 (natural 0.35..1.2)",
          droop: "0..2 (0 = stiff rush, 1.3 = drooping bent)",
          seedHead: "0..1 (1 = stalked panicle standing 1.2x over blades)",
          tussock: "0 (closed sward) .. 1 (distinct spaced tussocks with bare soil/litter between)",
        },
      };
      return okText(
        `webgpu-grass guide: ${NATURAL_GRASS_KEYS.length} natural grasses/rushes, ${CUT_TURF_KEYS.length} cut-turf stands, ${Object.keys(FLOWERS).length} flower forms, ${Object.keys(STUDIO_VIEWS).length} studio views.`,
        guide,
      );
    },
  });

  server.registerTool({
    name: "list_grass_species",
    title: "List or Inspect Grass Species",
    description: "Lists GRASSES & session-designed species filtered by category (`natural`, `cutTurf`, `all`) or inspects one species in full.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["all", "natural", "cutTurf"] },
        query: { type: "string" },
        speciesKey: { type: "string", description: "Optional exact key or species name to inspect in detail" },
      },
    },
    handler(args) {
      if (typeof args.speciesKey === "string" && args.speciesKey.trim()) {
        const hit = findSpeciesEntry(args.speciesKey.trim());
        if (!hit) return errText(`Unknown grass species "${args.speciesKey}".`);
        const diag = speciesDiagnostics(hit.species, hit.key);
        return okText(
          `${hit.key} (${hit.species.name}, ${categoryOf(hit.key)}): height ${(hit.species.height * 100).toFixed(1)} cm, width ${(hit.species.width * 1000).toFixed(2)} mm\n\n${asciiTussock(hit.species)}`,
          { key: hit.key, category: categoryOf(hit.key), species: hit.species, diagnostics: diag },
        );
      }

      const category = args.category === "natural" || args.category === "cutTurf" ? args.category : "all";
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const allEntries: [string, Species][] = [
        ...Object.entries(GRASSES),
        ...[...sessionSpecies.entries()].filter(([k]) => !(k in GRASSES)),
      ];
      const rows = allEntries
        .map(([key, sp]) => ({
          key,
          name: sp.name,
          category: categoryOf(key),
          heightCm: Number((sp.height * 100).toFixed(1)),
          widthMm: Number((sp.width * 1000).toFixed(2)),
          seedHead: sp.seedHead,
          tussock: sp.tussock,
          stem: sp.stem,
          color: sp.color,
        }))
        .filter((r) => (category === "all" || r.category === category) && (!q || r.key.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)));

      return okText(`Found ${rows.length} grass species (${category}).`, { species: rows });
    },
  });

  server.registerTool({
    name: "design_grass",
    title: "Validate & Preview Grass Species",
    description:
      "Clones a baseSpecies (`yorkshireFog`, `marram`, `wavyHairGrass`, etc.), applies overrides, validates with checkSpecies, prints botanical metrics + ASCII tussock silhouette, and optionally pushes live to /lab/.",
    inputSchema: {
      type: "object",
      properties: {
        baseSpecies: { type: "string", description: "Existing GRASSES key (e.g. 'yorkshireFog', 'marram') or species name" },
        saveKey: { type: "string", description: "Optional session key under which to store this designed species" },
        overrides: { type: "object", description: "Partial Species overrides (height, width, splay, droop, seedHead, seedTint, dry, etc.)" },
        pushToLab: { type: "boolean" },
        studioView: { type: "string", enum: Object.keys(STUDIO_VIEWS) },
      },
      required: ["baseSpecies"],
    },
    async handler(args) {
      const baseQuery = typeof args.baseSpecies === "string" ? args.baseSpecies.trim() : "";
      const found = findSpeciesEntry(baseQuery);
      if (!found) return errText(`Unknown baseSpecies "${baseQuery}".`);

      const merged = cloneSpecies([found.species])[0];
      if (typeof args.overrides === "object" && args.overrides !== null && !Array.isArray(args.overrides)) {
        Object.assign(merged, args.overrides);
      }
      const err = checkSpecies([merged]);
      if (err) return errText(`Invalid Species: ${err}`);

      const saveKey =
        typeof args.saveKey === "string" && args.saveKey.trim() ? args.saveKey.trim() : found.key;
      sessionSpecies.set(saveKey, cloneSpecies([merged])[0]);

      const diag = speciesDiagnostics(merged, saveKey);
      let pushedUrl: string | undefined;
      if (args.pushToLab) {
        const res = await postToLab(labUrls, fetchImpl, "/__mcp/push", {
          speciesKey: found.key,
          species: merged,
          ...(typeof args.studioView === "string" ? { studioView: args.studioView } : { studioView: "clump" }),
        });
        if ("error" in res) return errText(res.error);
        pushedUrl = res.url;
      }

      const warnText = diag.warnings.length > 0 ? `\nWarnings: ${diag.warnings.join("; ")}` : "";
      return okText(
        `${merged.name} (${saveKey}): ${(merged.height * 100).toFixed(1)} cm tall, ${(merged.width * 1000).toFixed(2)} mm wide, aspect ${diag.aspectRatio}:1, fine@3m ${diag.fineSeenAt3m}, tuft ${diag.tuftWidthMm} mm.${pushedUrl ? ` Pushed live to ${pushedUrl}.` : ""}${warnText}\n\n${asciiTussock(merged)}`,
        {
          key: saveKey,
          species: merged,
          diagnostics: diag,
          ...(pushedUrl ? { pushedUrl } : {}),
        },
      );
    },
  });

  server.registerTool({
    name: "update_grass_lab",
    title: "Push State to Grass Lab",
    description:
      "Updates the live `/lab/` WebGPU viewer (speciesKey, custom species object, studioView, sceneId, sun, wind, style, distance, transitions, showPhoto).",
    inputSchema: {
      type: "object",
      properties: {
        speciesKey: { type: "string" },
        species: { type: "object" },
        studioView: { type: "string", enum: Object.keys(STUDIO_VIEWS) },
        sceneId: { type: "string" },
        sun: { type: "array", items: { type: "number" }, description: "[azimuthDeg, elevationDeg]" },
        wind: { type: "array", items: { type: "number" }, description: "[headingDeg, speedMs]" },
        style: { type: "object" },
        distance: { type: "object" },
        transitions: { type: "object" },
        showPhoto: { type: "boolean" },
      },
    },
    async handler(args) {
      const payload: Record<string, unknown> = { ...args };
      if (typeof args.speciesKey === "string" && !args.species) {
        const hit = findSpeciesEntry(args.speciesKey);
        if (hit) payload.species = hit.species;
      }
      const res = await postToLab(labUrls, fetchImpl, "/__mcp/push", payload);
      if ("error" in res) return errText(res.error);
      return okText(`Pushed update to ${res.url} (seq ${res.data.seq ?? "?"}).`, res.data);
    },
  });

  server.registerTool({
    name: "capture_grass_views",
    title: "Capture Live Grass Studio Views",
    description:
      "Captures multi-angle WebGPU PNG views (`clump`, `tuft`, `grazing`, `sward`, `ball-lie`, `stripes`) from `/lab/`, optionally bundled with local studio reference images for visual critique.",
    inputSchema: {
      type: "object",
      properties: {
        speciesKey: { type: "string" },
        species: { type: "object" },
        views: {
          type: "array",
          items: { type: "string", enum: Object.keys(STUDIO_VIEWS) },
          description: "Defaults to ['clump', 'grazing', 'sward'] for natural grasses",
        },
        maxPx: { type: "number", description: "Max width in pixels (default 768)" },
        includeReferences: { type: "boolean", description: "Also attach matching reference plates from lab/references/ when available" },
        keepState: { type: "boolean", description: "Keep the last captured view active in `/lab/` afterward" },
      },
    },
    async handler(args) {
      let resolvedSpecies: Species | undefined;
      let resolvedName: string | undefined;
      if (typeof args.species === "object" && args.species !== null && !Array.isArray(args.species)) {
        const err = checkSpecies([args.species]);
        if (err) return errText(`Invalid species: ${err}`);
        resolvedSpecies = cloneSpecies([args.species as Species])[0];
        resolvedName = resolvedSpecies.name;
      } else if (typeof args.speciesKey === "string" && args.speciesKey.trim()) {
        const hit = findSpeciesEntry(args.speciesKey.trim());
        if (!hit) return errText(`Unknown speciesKey "${args.speciesKey}".`);
        resolvedSpecies = hit.species;
        resolvedName = hit.species.name;
      }

      const views = Array.isArray(args.views) && args.views.length > 0 ? args.views.filter((v): v is string => typeof v === "string") : ["clump", "grazing", "sward"];
      const res = await postToLab(labUrls, fetchImpl, "/__mcp/capture", {
        ...(typeof args.speciesKey === "string" ? { speciesKey: args.speciesKey } : {}),
        ...(resolvedSpecies ? { species: resolvedSpecies } : {}),
        views,
        maxPx: typeof args.maxPx === "number" ? args.maxPx : 768,
        keepState: args.keepState === true,
      });
      if ("error" in res) return errText(res.error);
      if (!res.data.ok || !Array.isArray(res.data.shots)) {
        return errText(`Capture failed: ${String(res.data.error ?? "unknown error")}`);
      }

      const shots = res.data.shots as { view: string; width: number; height: number; data: string; species?: string }[];
      const targetName = resolvedName ?? shots[0]?.species;
      const content: McpContentBlock[] = [
        {
          type: "text",
          text: `Captured ${shots.length} WebGPU grass view(s) from ${res.url}: ${shots.map((s) => `${s.view} (${s.width}x${s.height})`).join(", ")}.`,
        },
      ];
      for (const s of shots) {
        content.push({ type: "image", mimeType: "image/png", data: s.data });
      }

      const attachedRefs: string[] = [];
      if (args.includeReferences && options.readReferenceImage && targetName) {
        for (const v of views) {
          const refImg = await options.readReferenceImage(targetName, v);
          if (refImg) {
            content.push({ type: "text", text: `Reference card for ${targetName} (${v}): ${refImg.path}` });
            content.push({ type: "image", mimeType: refImg.mimeType, data: refImg.data });
            attachedRefs.push(refImg.path);
          }
        }
      }

      return {
        content,
        structuredContent: {
          url: res.url,
          species: targetName ?? null,
          views: shots.map((s) => ({ view: s.view, width: s.width, height: s.height })),
          attachedRefs,
        },
      };
    },
  });

  server.registerTool({
    name: "compose_grass_mix",
    title: "Compose Multi-Species Sward Mix",
    description:
      "Validates a GrassMix across GRASSES/session species, computes exact cover shares via mixChances & mostCover, and optionally writes a validated lab Preset JSON.",
    inputSchema: {
      type: "object",
      properties: {
        baseSpecies: { type: "string", description: "Main host species key (default 'yorkshireFog')" },
        members: {
          type: "array",
          items: {
            type: "object",
            properties: {
              species: { type: "string" },
              share: { type: "number" },
              patchSize: { type: "number" },
              seed: { type: "number" },
            },
            required: ["species", "share", "patchSize"],
          },
        },
        outputPath: { type: "string", description: "Optional repo-relative .json path to write a lab preset" },
      },
      required: ["members"],
    },
    async handler(args) {
      const baseKey = typeof args.baseSpecies === "string" && args.baseSpecies.trim() ? args.baseSpecies.trim() : "yorkshireFog";
      const baseHit = findSpeciesEntry(baseKey);
      if (!baseHit) return errText(`Unknown baseSpecies "${baseKey}".`);

      const list: Species[] = [baseHit.species];
      const keyByRow: string[] = [baseHit.key];
      const membersRaw = Array.isArray(args.members) ? (args.members as Record<string, unknown>[]) : [];
      const mixMembers: GrassMix["members"] = [];

      for (const m of membersRaw) {
        const mKey = typeof m.species === "string" ? m.species.trim() : "";
        const hit = findSpeciesEntry(mKey);
        if (!hit) return errText(`Unknown member species "${mKey}".`);
        let rowIdx = keyByRow.indexOf(hit.key);
        if (rowIdx < 0) {
          if (list.length >= MAX_SPECIES) return errText(`Mix exceeds MAX_SPECIES (${MAX_SPECIES}).`);
          rowIdx = list.length;
          list.push(hit.species);
          keyByRow.push(hit.key);
        }
        mixMembers.push({
          species: rowIdx,
          share: Number(m.share ?? 0),
          patchSize: Number(m.patchSize ?? 3),
          ...(typeof m.seed === "number" ? { seed: m.seed } : {}),
        });
      }

      const mix: GrassMix = { species: 0, members: mixMembers };
      const chances = mixChances(mix);
      const err = checkSpecies(list);
      if (err) return errText(`Invalid species in mix: ${err}`);

      let usedShare = 0;
      const memberShares = new Array<number>(list.length).fill(0);
      const memberChances = new Array<number>(list.length).fill(0);
      const maxRemainingAt = mix.members.map((m, j) => Number(mostCover(j, m.patchSize).toFixed(4)));
      for (let j = 0; j < mix.members.length; j++) {
        const m = mix.members[j];
        usedShare += m.share;
        memberShares[m.species] += m.share;
        memberChances[m.species] = chances[j];
      }
      memberShares[0] = Math.max(0, 1 - usedShare);

      const breakdown = list.map((sp, i) => ({
        row: i,
        key: keyByRow[i] ?? `row-${i}`,
        name: sp.name,
        coverShare: Number(memberShares[i].toFixed(4)),
        colonyChance: i === 0 ? 1 : Number(memberChances[i].toFixed(4)),
      }));
      const dominant = breakdown.reduce((best, cur) => (cur.coverShare > best.coverShare ? cur : best), breakdown[0]);

      let writtenPath: string | undefined;
      if (typeof args.outputPath === "string" && args.outputPath.trim()) {
        if (!options.writePresetFile) return errText("Preset writing is disabled in this studio instance.");
        const presetJson = JSON.stringify(
          {
            version: 1,
            species: list,
            mix,
            style: { broad: 0, flat: 0 },
            look: { clumpSize: 0.85, macro: 0.3, edgeWobble: 0.03, groundShade: 1 },
          },
          null,
          2,
        );
        writtenPath = await options.writePresetFile(args.outputPath.trim(), presetJson);
      }

      return okText(
        `Composed mix (${list.length} species): ${breakdown.map((b) => `${b.name} ${(b.coverShare * 100).toFixed(1)}%`).join(", ")}${writtenPath ? `. Saved ${writtenPath}.` : ""}`,
        {
          mix,
          chances: chances.map((c) => Number(c.toFixed(4))),
          mostCoverBySlot: maxRemainingAt,
          dominant: { key: dominant.key, name: dominant.name, coverShare: dominant.coverShare },
          breakdown,
          ...(writtenPath ? { writtenPath } : {}),
        },
      );
    },
  });

  return server;
}
