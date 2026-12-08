// Botanical Studio MCP toolset & resources for `webgpu-trees`.
// Pure TypeScript over standard library + package modules (zero `node:*` imports so `tsc --noEmit`
// typechecks strictly without requiring `@types/node`).

import { lifeStageSizes } from "../src/age.ts";
import { DEFAULT_ATMOSPHERE } from "../src/atmosphere.ts";
import { DEFAULT_DETAIL, FAR_MODES } from "../src/engine.ts";
import { TIER_SHAPES, dabPieces, sheetPieces, woodPieces } from "../src/geometry.ts";
import { forkHeight, formOf, growTree, stemsAt } from "../src/grow.ts";
import { palmPieces } from "../src/palmGeometry.ts";
import {
  BARK_SETS,
  LEAF_SETS,
  SCAN_LOOKS,
  SPRAY_KINDS,
  type ScanLook,
  checkScanLook,
  scanLookOf,
} from "../src/scans.ts";
import { scatterTrees } from "../src/scatter.ts";
import {
  ALL_SPECIES,
  OPTIONAL_SPECIES_FIELDS,
  REGION_ROWS,
  STARTER_SPECIES,
  type Architecture,
  type TreeSpecies,
  checkSpecies,
  cloneSpecies,
} from "../src/species.ts";
import {
  LOCUS_NAMES,
  type LocusName,
  breedCohort,
  decodeDna,
  speciesToGenome,
} from "../src/genetics.ts";
import { standingOf, standsOf } from "../src/stand.ts";
import { LOOK_STYLES, TREE_LOOKS, type TreeLook } from "../src/styles.ts";
import { type GrownTree, type TreeSize } from "../src/tree.ts";
import { DEFAULT_VARIANT_OPTIONS, TREE_STRIDE } from "../src/variants.ts";
import { ARCHITECTURES, SHAPES, type Preset, readPreset, speciesProblem } from "../lab/presets.ts";
import {
  type CalibrationBounds,
  type ReferenceProfile,
  type ReferenceViewPixels,
  compareProfiles,
  extractReferenceProfile,
  suggestCalibrationPatch,
} from "../src/referenceCalibration.ts";
import { type McpContentBlock, McpServer, type McpToolResult } from "../../../tooling/studio/protocol.ts";
import { postToLab } from "../../../tooling/studio/post.ts";

export interface BotanicalStudioOptions {
  /** Candidate Vite dev server URLs for live `/lab/` sync & capture (default `5173..5175`). */
  labUrls?: string[];
  /** Custom fetch implementation for HTTP bridge tests. */
  fetchImpl?: typeof fetch;
  /** Host hook for saving `.json` preset files cleanly inside the repository. */
  writePresetFile?: (relPath: string, content: string) => Promise<string>;
}

const DEFAULT_LAB_URLS = ["http://localhost:5173", "http://localhost:5174", "http://localhost:5175"];

const ARCH_TEMPLATES: Record<Architecture, string> = {
  broadleaf: "Oak",
  conifer: "Spruce",
  palm: "Mexican fan palm",
  shrub: "Gorse",
};

function okText(text: string, structuredContent?: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function errText(text: string): McpToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

interface EncodedRgbaView {
  width: number;
  height: number;
  dataBase64: string;
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (typeof globalThis.atob === "function") {
    const bin = globalThis.atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "=") break;
    const val = alphabet.indexOf(ch);
    if (val < 0) continue;
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 255);
    }
  }
  return new Uint8Array(bytes);
}

function decodeRgbaViews(raw: unknown): ReferenceViewPixels | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: ReferenceViewPixels = {};
  let any = false;
  for (const key of ["tee", "fairway60", "under", "foot"] as const) {
    const item = src[key] as Partial<EncodedRgbaView> | undefined;
    if (!item || typeof item !== "object") continue;
    if (typeof item.width === "number" && typeof item.height === "number" && typeof item.dataBase64 === "string") {
      const data = decodeBase64Bytes(item.dataBase64);
      if (data.length >= item.width * item.height * 4) {
        out[key] = { width: item.width, height: item.height, data };
        any = true;
      }
    }
  }
  return any ? out : null;
}

/** 18-row side-on ASCII silhouette of foliage clumps & thick trunk/limb skeleton (seen along +x). */
function renderAsciiSilhouette(tree: GrownTree, rows = 18, cols = 38): string {
  const H = Math.max(tree.size.height, 0.5);
  const maxHalfW = Math.max(tree.size.crownRadius * 1.15, tree.size.trunkRadius * 4, 0.6);
  const grid = Array.from({ length: rows }, () => new Array<string>(cols).fill(" "));
  const plot = (x: number, y: number, ch: string) => {
    const col = Math.round(((x / (2 * maxHalfW)) + 0.5) * (cols - 1));
    const row = Math.round((1 - clamp(y / H, 0, 1)) * (rows - 1));
    if (row >= 0 && row < rows && col >= 0 && col < cols) {
      if (grid[row][col] === " " || ch === "|") grid[row][col] = ch;
    }
  };
  const cl = tree.clumps;
  for (let i = 0; i < cl.count; i++) {
    const rx = cl.radius[i] * 0.85;
    const x = cl.x[i];
    const y = cl.y[i];
    const ch = cl.depth[i] > 0.65 ? "*" : "#";
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx * dx + dy * dy <= 1) plot(x + dx * rx * 0.5, y + dy * rx * 0.45, ch);
      }
    }
  }
  const sk = tree.skeleton;
  for (let i = 0; i < sk.count; i++) {
    if (sk.order[i] === 0 && sk.radius[i] >= 0.03) plot(sk.x[i], sk.y[i], "|");
    else if (sk.order[i] === 1 && sk.radius[i] >= 0.04) plot(sk.x[i], sk.y[i], "/");
  }
  const lines = grid.map((r, ri) => {
    const m = (1 - ri / Math.max(1, rows - 1)) * H;
    const tag = ri === 0 || ri === rows - 1 || ri === Math.floor(rows / 2) ? `${m.toFixed(0).padStart(2)}m|` : "   |";
    return `${tag}${r.join("")}`;
  });
  lines.push(`    +${"-".repeat(cols)}`);
  return lines.join("\n");
}

/** Compact SVG side profile (`x` vs `y`) showing trunk/scaffolds and foliage envelope. */
function renderSvgSilhouette(tree: GrownTree, name: string): string {
  const W = 280;
  const H = 220;
  const pad = 16;
  const spanY = Math.max(tree.size.height, 1);
  const spanX = Math.max(tree.size.crownRadius * 2.4, spanY * 0.8, 2);
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const cx = W / 2;
  const gy = H - pad;
  const toX = (x: number) => (cx + x * scale).toFixed(1);
  const toY = (y: number) => (gy - y * scale).toFixed(1);

  const circles: string[] = [];
  const cl = tree.clumps;
  const stride = Math.max(1, Math.ceil(cl.count / 180));
  for (let i = 0; i < cl.count; i += stride) {
    const r = Math.max(1.2, cl.radius[i] * 0.72 * scale);
    const op = (0.35 + 0.35 * (1 - cl.depth[i])).toFixed(2);
    circles.push(`<circle cx="${toX(cl.x[i])}" cy="${toY(cl.y[i])}" r="${r.toFixed(1)}" fill="#4c6f35" fill-opacity="${op}"/>`);
  }

  const wood: string[] = [];
  const sk = tree.skeleton;
  for (let i = 1; i < sk.count; i++) {
    const p = sk.parent[i];
    if (p < 0 || sk.order[i] > 1 || sk.radius[i] < 0.025) continue;
    const sw = Math.max(0.8, Math.min(8, sk.radius[i] * 2 * scale)).toFixed(1);
    wood.push(`<line x1="${toX(sk.x[p])}" y1="${toY(sk.y[p])}" x2="${toX(sk.x[i])}" y2="${toY(sk.y[i])}" stroke="#5b493c" stroke-width="${sw}" stroke-linecap="round"/>`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><title>${name}</title><line x1="8" y1="${gy}" x2="${W - 8}" y2="${gy}" stroke="#7d9458" stroke-width="1.5"/>${wood.join("")}${circles.join("")}</svg>`;
}

interface TreeMetrics {
  seed: number;
  actualHeightM: number;
  actualCrownRadiusM: number;
  lowestLeafM: number;
  trunkFootRadiusM: number;
  stemCount: number;
  forkHeightM: number | null;
  skeletonNodes: number;
  clumpCount: number;
  meanClumpRadiusM: number;
  leafAreaM2: number;
  nearCards: number;
  nearWoodVerts: number;
  nearWoodTris: number;
  nearSheetTris: number;
  nearFrondTris: number;
  midCards: number;
  farCards: number;
}

function measureTree(sp: TreeSpecies, seed: number): { grown: GrownTree; metrics: TreeMetrics } {
  const size: TreeSize = {
    height: sp.height,
    crownRadius: sp.crownRadius,
    crownBase: sp.crownBase,
    trunkRadius: sp.trunkRadius,
  };
  const grown = growTree(sp, size, seed);
  const sk = grown.skeleton;
  const cl = grown.clumps;
  let actualH = 0;
  let actualR = 0;
  let lowLeaf = Infinity;
  let sumClumpR = 0;
  for (let i = 0; i < sk.count; i++) {
    actualH = Math.max(actualH, sk.y[i]);
    actualR = Math.max(actualR, Math.hypot(sk.x[i], sk.z[i]));
  }
  for (let i = 0; i < cl.count; i++) {
    actualH = Math.max(actualH, cl.y[i] + cl.radius[i] * 0.7);
    actualR = Math.max(actualR, Math.hypot(cl.x[i], cl.z[i]) + cl.radius[i] * 0.85);
    lowLeaf = Math.min(lowLeaf, cl.y[i] - cl.radius[i] * 0.7);
    sumClumpR += cl.radius[i];
  }
  const form = formOf(sp, seed);
  const isPalm = !!grown.palm;
  const isSheet = !isPalm && sp.architecture === "conifer" && sp.leafKind === "needle";
  const d0 = dabPieces([grown], TIER_SHAPES[0], "leaves", [isPalm]).ranges[0];
  const s0 = dabPieces([grown], TIER_SHAPES[0], "stroke").ranges[0];
  const w0 = woodPieces([grown], TIER_SHAPES[0]);
  const w0r = w0.ranges[0];
  const p0 = palmPieces([grown], 0).ranges[0];
  const sh0 = isSheet ? sheetPieces([grown], [0]).ranges[0] : null;
  const d1 = dabPieces([grown], TIER_SHAPES[1], "leaves", [isPalm]).ranges[0];
  const d2 = dabPieces([grown], TIER_SHAPES[2], "leaves", [isPalm]).ranges[0];
  const s2 = dabPieces([grown], TIER_SHAPES[2], "stroke").ranges[0];

  return {
    grown,
    metrics: {
      seed,
      actualHeightM: Number(actualH.toFixed(2)),
      actualCrownRadiusM: Number(actualR.toFixed(2)),
      lowestLeafM: Number((Number.isFinite(lowLeaf) ? lowLeaf : size.crownBase).toFixed(2)),
      trunkFootRadiusM: Number(sk.radius[0].toFixed(3)),
      stemCount: Math.max(form.stems, sp.stems, stemsAt(grown, 0.05).length),
      forkHeightM: form.stems > 1 && !form.clump ? Number(forkHeight(sp, size, form).toFixed(2)) : null,
      skeletonNodes: sk.count,
      clumpCount: cl.count,
      meanClumpRadiusM: Number((cl.count > 0 ? sumClumpR / cl.count : 0).toFixed(2)),
      leafAreaM2: Number((grown.leafArea ?? 0).toFixed(1)),
      nearCards: Math.round((d0.indexCount + s0.indexCount) / 6),
      nearWoodVerts: Math.round(w0.attributes.position.array.length / 3),
      nearWoodTris: Math.round(w0r.indexCount / 3),
      nearSheetTris: sh0 ? Math.round(sh0.indexCount / 3) : 0,
      nearFrondTris: Math.round(p0.indexCount / 3),
      midCards: Math.round(d1.indexCount / 6),
      farCards: Math.round((d2.indexCount + s2.indexCount) / 6),
    },
  };
}

function buildGuideText(topic: string): string {
  const sections: string[] = [];
  if (topic === "all" || topic === "species") {
    sections.push(`# TreeSpecies Authoring Guide

Every tree is a declarative \`TreeSpecies\` row validated by \`checkSpecies\`. Always pair with a \`ScanLook\` for photoreal bark & leaves in \`Real\` mode.

## Core Geometry & Form Fields
- \`architecture\`: ${ARCHITECTURES.join(" | ")}
- \`shape\`: ${SHAPES.join(" | ")}
- \`height\` (m), \`crownRadius\` (m), \`crownBase\` (m, < height), \`trunkRadius\` (m at breast height)
- \`foliageDepth\` (0..1 shell vs interior leaves), \`openness\` (0..1 solid vs see-through sky gaps)
- \`crownPeak\` (0..0.95 widest height fraction), \`crownRound\` (0.8..8 superellipse: 1 cone, 2 ellipse, 3..5 flat umbrella/table), \`lobes\` (0..1)
- \`stems\` (1 for trees; 4..14 for shrubs), \`leader\` (0..1 decurrent vs excurrent), \`scaffolds\` (0..12)
- \`branchAngle\` (deg), \`branchAngleSpread\` (deg), \`bend\` (-1 droop .. +1 ascend), \`crooked\` (0..1), \`branchiness\` (0..1)
- Optional limb curvature: \`limbAngle: [topDeg, baseDeg]\`, \`limbCurve\` (-180..180), \`limbCurveBack\` (-180..180), \`zigzag\` (0..60), \`zigzagRun\` (0..5 m), \`phyllotaxis\` ("spiral" | "opposite" | "distichous")
- Trunk character: \`buttress\` (0..1 flare + Tier-0 radiating surface roots), \`lean\` (0..35 deg), \`boleStubs\` (0..1), \`fork\` (0..1 of crownBase), \`forkShare\`, \`forkStems\` (1..4), \`forkStemsMost\`, \`forkSplits\` (0..3 V-fork recursion), \`stemShare\` (coppice clump share)
- Habit accents: \`pads\` (0..1 flat foliage shelves), \`clusters\` (0..1 outer pom-pom bunches), \`canopyLift\` (0..1 clear bowl under umbrella), \`sprayHang\` (0..1 conifer shoot hang), \`weep\` (0..1 willow whips)
- Foliage & colour: \`leafKind\` ("broad" | "narrow" | "needle" | "small" | "frond" | "pine"), \`clumpSize\` (m), \`clumpSpread\` (0..1), \`leafColor\` (#rrggbb), \`barkColor\` (#rrggbb), \`barkPale\` (0..1), \`throughTint\` ([r,g,b] ~ [0.85,1.0,0.45]), \`stiffness\` (0..1)
- Palms: \`palmLeaf\` ("feather" | "fan"), \`pruning\` ("natural" | "skirt" | "skinned" | "pineapple"), \`plumose\` (0..1), \`skirt\` (0..1), \`frondWidth\`, \`fanDroop\`, \`deadColor\` (#rrggbb)
- Optional metadata: \`latin\`, \`regions\` (${REGION_ROWS.join(", ")}), \`crownRatio: [min, max]\`, \`baseRatio: [min, max]\`, \`heightRange: [typical, max]\`
- GPU Budget rule of thumb: keep \`nearCards <= 520\` at specimen/course sizes (\`clumpSize\` controls clump density).
- Optional fields (${Object.keys(OPTIONAL_SPECIES_FIELDS).length} total): may be omitted cleanly.`);
  }
  if (topic === "all" || topic === "scans") {
    sections.push(`# ScanLook Texture Sets (Real Look)

## Bark Sets (\`bark\`, \`upper.set\`)
${BARK_SETS.map((b) => `- \`${b.id}\` (${b.tileCm[0]}×${b.tileCm[1]} cm${b.origin ? `, ${b.origin}` : ""})`).join("\n")}

## Leaf Sprite Sets (\`leaves\`, \`cushion\`, \`cushionFar\`)
${LEAF_SETS.map((l) => `- \`${l.id}\` (${l.lengthCm} cm, ${l.sprites.length} sprites${l.origin ? `, ${l.origin}` : ""})`).join("\n")}

## Spray Layouts (\`spray\`)
- ${SPRAY_KINDS.join(", ")}
- Key knobs: \`barkScale\`, \`barkFoot\`, \`upper: { set, from, to, scale?, color? }\`, \`leafCm\`, \`leafWidth\`, \`leafBend\`, \`hang\`, \`perSpray\`, \`needleCm\`, \`brush\`, \`cushion\`, \`tuftPicture\`, \`flowers\`.`);
  }
  if (topic === "all" || topic === "examples") {
    sections.push(`# Quick Recipe Starting Points
- **Cliff/Wind Pine**: clone \`"Scots pine"\`, tune \`lean: 12\`, \`pads: 0.75\`, \`crownRound: 3.0\`, \`buttress: 0.55\`, \`scanLook: { bark: "corsicanPine", leaves: "whitePine", leafCm: 28, spray: "tufts", needleCm: 11, cushion: "scotsPineClump" }\`
- **Flat Savanna Umbrella**: base \`"Monterey cypress"\` or \`"Stone pine"\`, \`crownRound: 4.5\`, \`crownPeak: 0.75\`, \`canopyLift: 0.85\`, \`pads: 0.9\`, \`leafKind: "small"\`, \`scanLook: { bark: "oak", leaves: "hawthorn", leafCm: 4, spray: "alternate" }\`
- **Rainforest Buttress Giant**: base \`"Oak"\`, \`height: 36\`, \`crownRadius: 15\`, \`crownBase: 18\`, \`buttress: 0.95\`, \`clusters: 0.4\`, \`scanLook: { bark: "redAlder", barkFoot: "#4e463b", leaves: "maple", leafCm: 18, spray: "alternate" }\``);
  }
  return sections.join("\n\n");
}

export function createBotanicalStudio(options: BotanicalStudioOptions = {}): McpServer {
  const server = new McpServer({
    name: "webgpu-trees-studio",
    title: "WebGPU Trees — Botanical Studio MCP",
    version: "0.1.0",
  });

  const labUrls = options.labUrls && options.labUrls.length > 0 ? options.labUrls : DEFAULT_LAB_URLS;
  const doFetch: typeof fetch | undefined =
    options.fetchImpl ?? (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);

  const customSpecies = new Map<string, TreeSpecies>();
  const customLooks = new Map<string, Partial<ScanLook>>();

  const findSpecies = (name: string): TreeSpecies | undefined => {
    const q = name.trim().toLowerCase();
    for (const sp of customSpecies.values()) {
      if (sp.name.toLowerCase() === q) return sp;
    }
    return ALL_SPECIES.find((s) => s.name.toLowerCase() === q);
  };

  const allSpeciesList = (): TreeSpecies[] => {
    const map = new Map<string, TreeSpecies>();
    for (const s of ALL_SPECIES) map.set(s.name.toLowerCase(), cloneSpecies(s));
    for (const s of customSpecies.values()) map.set(s.name.toLowerCase(), cloneSpecies(s));
    return [...map.values()];
  };

  const lookForSpecies = (sp: TreeSpecies): ScanLook => {
    const ov = customLooks.get(sp.name) ?? customLooks.get(sp.name.toLowerCase());
    return scanLookOf(sp, ov ? { [sp.name]: ov } : undefined);
  };

  const START = "Run `pnpm lab:trees` and keep `/lab/` open in a WebGPU browser tab.";

  const pushPayloadToLab = async (payload: Record<string, unknown>): Promise<{ pushed: boolean; url?: string; seq?: number; note?: string }> => {
    if (!doFetch) {
      return { pushed: false, note: `No webgpu-trees lab answered on ${labUrls.join(", ")}. ${START}` };
    }
    const res = await postToLab("webgpu-trees", labUrls, doFetch, "/__mcp/push", payload, START);
    if ("error" in res) return { pushed: false, note: res.error };
    return {
      pushed: Boolean(res.data.ok),
      url: res.url,
      seq: typeof res.data.seq === "number" ? res.data.seq : undefined,
    };
  };

  // ---- Resources ----

  server.registerResource({
    uri: "trees://guide/botanical-schema",
    name: "Botanical Schema & Authoring Guide",
    description: "Complete guide to authoring TreeSpecies and ScanLook parameters in webgpu-trees",
    mimeType: "text/markdown",
    read: () => buildGuideText("all"),
  });

  server.registerResource({
    uri: "trees://catalog/scans",
    name: "Bark & Leaf Texture Catalog",
    description: "JSON catalog of all built-in bark sets, leaf sprite sheets, and spray modes",
    mimeType: "application/json",
    read: () => JSON.stringify({ barkSets: BARK_SETS, leafSets: LEAF_SETS, sprayKinds: SPRAY_KINDS }, null, 2),
  });

  server.registerResource({
    uri: "trees://catalog/species",
    name: "Species Catalog",
    description: "Compact summary of all built-in and session-designed species",
    mimeType: "application/json",
    read: () =>
      JSON.stringify(
        allSpeciesList().map((s) => ({
          name: s.name,
          latin: s.latin ?? null,
          architecture: s.architecture,
          height: s.height,
          crownRadius: s.crownRadius,
          crownBase: s.crownBase,
          shape: s.shape,
          leafKind: s.leafKind,
          regions: s.regions ?? [],
          custom: customSpecies.has(s.name),
        })),
        null,
        2,
      ),
  });

  // ---- Tools ----

  server.registerTool({
    name: "get_botanical_guide",
    description:
      "Read the TreeSpecies & ScanLook authoring manual, valid bark/leaf texture sets, spray layouts, and starter recipes before designing a new tree.",
    inputSchema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          enum: ["all", "species", "scans", "examples"],
          description: "Which section of the guide to return (default: all).",
        },
      },
    },
    handler: (args) => {
      const topic = typeof args.topic === "string" ? args.topic : "all";
      return okText(buildGuideText(topic));
    },
  });

  server.registerTool({
    name: "list_species",
    description:
      "Search and inspect existing species (built-in + custom designed in this session). Pass exact `name` for full TreeSpecies + ScanLook JSON, or filter by architecture/region/leafKind/query.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Exact species name to inspect in full (returns TreeSpecies + ScanLook)." },
        query: { type: "string", description: "Case-insensitive substring filter on name or latin name." },
        architecture: { type: "string", enum: ARCHITECTURES },
        region: { type: "string", enum: REGION_ROWS },
        leafKind: { type: "string", enum: ["broad", "narrow", "needle", "small", "frond", "pine"] },
      },
    },
    handler: (args) => {
      if (typeof args.name === "string" && args.name.trim()) {
        const sp = findSpecies(args.name);
        if (!sp) return errText(`Species "${args.name}" not found.`);
        const look = lookForSpecies(sp);
        return okText(JSON.stringify({ species: sp, scanLook: look }, null, 2), { species: sp, scanLook: look });
      }
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const arch = typeof args.architecture === "string" ? args.architecture : null;
      const reg = typeof args.region === "string" ? args.region : null;
      const lk = typeof args.leafKind === "string" ? args.leafKind : null;
      const rows = allSpeciesList()
        .filter((s) => {
          if (arch && s.architecture !== arch) return false;
          if (reg && !(s.regions ?? []).includes(reg as TreeSpecies["regions"] extends (infer R)[] | undefined ? R : never)) return false;
          if (lk && s.leafKind !== lk) return false;
          if (q && !`${s.name} ${s.latin ?? ""}`.toLowerCase().includes(q)) return false;
          return true;
        })
        .map((s) => ({
          name: s.name,
          latin: s.latin,
          architecture: s.architecture,
          shape: s.shape,
          height: s.height,
          crownRadius: s.crownRadius,
          crownBase: s.crownBase,
          leafKind: s.leafKind,
          bark: lookForSpecies(s).bark,
          leaves: lookForSpecies(s).leaves,
          custom: customSpecies.has(s.name),
        }));
      return okText(JSON.stringify({ count: rows.length, species: rows }, null, 2), { count: rows.length, species: rows });
    },
  });

  server.registerTool({
    name: "design_tree",
    description:
      "Create or tune a procedural tree species (`TreeSpecies` + optional realistic `ScanLook` bark/leaf styling), validate geometry and GPU budgets in ~20ms across seeds + life stages, return ASCII/SVG silhouettes + metrics, and push live to an open `/lab/` WebGPU tab.",
    inputSchema: {
      type: "object",
      required: ["species"],
      properties: {
        baseSpecies: {
          type: "string",
          description: "Optional existing species name to clone & modify (defaults to the best template for `species.architecture`).",
        },
        species: {
          type: "object",
          required: ["name"],
          description: "TreeSpecies fields (at minimum `name` when cloning `baseSpecies`; full/partial botanical fields otherwise).",
        },
        scanLook: {
          type: "object",
          description: "Optional partial or full `ScanLook` pairing (bark set, upper bark transition, leaf sprite sheet, leafCm, needleCm, spray mode, flowers).",
        },
        seeds: {
          type: "array",
          items: { type: "number" },
          description: "Seeds to grow & measure (default [1, 2, 77]).",
        },
        pushToLab: {
          type: "boolean",
          description: "Hot-push this species into a running `/lab/` browser tab (default true).",
        },
        labView: {
          type: "object",
          description: "Optional `/lab/` camera & environment overrides when pushing (look, scene, studioView, bare, hour, windSpeed, day, aerial).",
        },
      },
    },
    handler: async (args) => {
      const rawPatch = args.species;
      if (typeof rawPatch !== "object" || rawPatch === null || Array.isArray(rawPatch)) {
        return errText("`species` must be an object with at least a `name` string.");
      }
      const patch = rawPatch as Partial<TreeSpecies> & { name?: unknown };
      if (typeof patch.name !== "string" || patch.name.trim() === "") {
        return errText("`species.name` must be a non-empty string.");
      }
      const targetArch = (patch.architecture ?? "broadleaf") as Architecture;
      const baseName =
        typeof args.baseSpecies === "string" && args.baseSpecies.trim()
          ? args.baseSpecies
          : findSpecies(patch.name)?.name ?? ARCH_TEMPLATES[ARCHITECTURES.includes(targetArch) ? targetArch : "broadleaf"];
      const base = findSpecies(baseName);
      if (!base) {
        return errText(`baseSpecies "${baseName}" not found.`);
      }

      const merged: TreeSpecies = cloneSpecies({
        ...cloneSpecies(base),
        ...patch,
        name: patch.name.trim(),
      } as TreeSpecies);

      const jsonRound = JSON.parse(JSON.stringify(merged)) as unknown;
      const presetIssue = speciesProblem(jsonRound, 0);
      if (presetIssue) return errText(`Invalid TreeSpecies: ${presetIssue}`);
      const checkIssues = checkSpecies(merged);
      if (checkIssues.length > 0) return errText(`Invalid TreeSpecies: ${checkIssues.join("; ")}`);

      let nextLook: Partial<ScanLook> | undefined;
      if (args.scanLook !== undefined) {
        if (typeof args.scanLook !== "object" || args.scanLook === null || Array.isArray(args.scanLook)) {
          return errText("`scanLook` must be an object.");
        }
        nextLook = {
          ...(SCAN_LOOKS[base.name] ?? customLooks.get(base.name) ?? {}),
          ...(args.scanLook as Partial<ScanLook>),
        };
        const lookIssues = checkScanLook(nextLook);
        if (lookIssues.length > 0) return errText(`Invalid ScanLook: ${lookIssues.join("; ")}`);
      } else if (customLooks.has(merged.name)) {
        nextLook = customLooks.get(merged.name);
      } else if (SCAN_LOOKS[base.name] && !SCAN_LOOKS[merged.name]) {
        nextLook = structuredClone(SCAN_LOOKS[base.name]);
      }

      const seeds = Array.isArray(args.seeds) && args.seeds.length > 0
        ? args.seeds.map((n) => Math.trunc(Number(n) || 1)).slice(0, 5)
        : [1, 2, 77];
      const measured = seeds.map((s) => measureTree(merged, s));
      const stages = lifeStageSizes(merged).map((st) => ({
        stage: st.label,
        heightM: Number(st.size.height.toFixed(2)),
        crownRadiusM: Number(st.size.crownRadius.toFixed(2)),
        crownBaseM: Number(st.size.crownBase.toFixed(2)),
        trunkRadiusM: Number(st.size.trunkRadius.toFixed(3)),
      }));

      customSpecies.set(merged.name, merged);
      if (nextLook) customLooks.set(merged.name, structuredClone(nextLook));

      const ascii = renderAsciiSilhouette(measured[0].grown);
      const svg = renderSvgSilhouette(measured[0].grown, merged.name);
      const budgetWarning =
        measured.some((m) => m.metrics.nearCards > 520)
          ? `Warning: nearCards (${Math.max(...measured.map((m) => m.metrics.nearCards))}) exceeds typical 520-card budget; consider increasing \`clumpSize\` slightly.`
          : null;

      let sync: { pushed: boolean; url?: string; seq?: number; note?: string } = { pushed: false };
      if (args.pushToLab !== false) {
        const view = typeof args.labView === "object" && args.labView !== null && !Array.isArray(args.labView)
          ? (args.labView as Record<string, unknown>)
          : {};
        const payload: Record<string, unknown> = {
          upsertSpecies: [merged],
          selectSpecies: merged.name,
          scene: typeof view.scene === "string" ? view.scene : "one",
          look: typeof view.look === "string" ? view.look : nextLook ? "real" : undefined,
          ...(nextLook ? { scanLooks: { [merged.name]: nextLook } } : {}),
          ...view,
        };
        if (payload.look === undefined) delete payload.look;
        sync = await pushPayloadToLab(payload);
      }

      const summary = [
        `Designed **${merged.name}**${merged.latin ? ` (*${merged.latin}*)` : ""} — ${merged.architecture}, ${merged.shape}, ${merged.height}m tall (base ${merged.crownBase}m, r ${merged.crownRadius}m, trunk r ${merged.trunkRadius}m).`,
        sync.pushed
          ? `Live /lab/ updated at ${sync.url}/lab/ (seq ${sync.seq}).`
          : sync.note ?? "Live /lab/ push skipped.",
        budgetWarning ?? `GPU budget OK: ${measured[0].metrics.nearCards} near cards, ${measured[0].metrics.nearWoodVerts} wood verts.`,
        "",
        "Side silhouette (+x vs y):",
        "```",
        ascii,
        "```",
      ].join("\n");

      return okText(summary, {
        species: merged,
        scanLook: lookForSpecies(merged),
        metrics: measured.map((m) => m.metrics),
        lifeStages: stages,
        sync,
        svg,
      });
    },
  });

  server.registerTool({
    name: "update_lab_scene",
    description:
      "Update the open `/lab/` WebGPU viewport: choose species, scene (`one`, `ages`, `specimen`, `grove`, `woodland`, `hills`, `course`), studio camera view (`tee`, `60m`, `under`, `foot`, `trunk`, `ages`), look (`real`, `painterly`, `sculpted`, `stylized`), time of day, wind, season day, and aerial haze.",
    inputSchema: {
      type: "object",
      properties: {
        selectSpecies: { type: "string" },
        scene: { type: "string", enum: ["one", "ages", "specimen", "grove", "woodland", "hills", "course"] },
        studioView: { type: "string", enum: ["tee", "60m", "under", "foot", "trunk", "ages"] },
        look: { type: "string", enum: TREE_LOOKS },
        growthModel: { type: "string", enum: ["classic", "seasonal", "cambium"], description: "Tree growth algorithm (`classic`, `seasonal`, or `cambium`)." },
        distance: { type: "string", enum: ["close", "near", "mid", "far", "vista"] },
        bare: { type: "boolean", description: "Hide leaves to inspect winter branching structure." },
        hour: { type: "number", description: "Sun hour 4..20." },
        windSpeed: { type: "number", description: "Wind speed 0..20 m/s." },
        day: { type: "number", description: "Day of year 0..366 (0 disables seasonality)." },
        aerial: { type: "boolean", description: "Enable physical sky + aerial perspective." },
        farMode: { type: "string", enum: FAR_MODES },
      },
    },
    handler: async (args) => {
      const payload: Record<string, unknown> = { ...args };
      if (typeof args.selectSpecies === "string") {
        const sp = findSpecies(args.selectSpecies);
        if (!sp) return errText(`Species "${args.selectSpecies}" not found.`);
        payload.selectSpecies = sp.name;
        if (customSpecies.has(sp.name)) payload.upsertSpecies = [sp];
        const ov = customLooks.get(sp.name);
        if (ov) payload.scanLooks = { [sp.name]: ov };
      }
      const sync = await pushPayloadToLab(payload);
      if (!sync.pushed) return errText(sync.note ?? "Failed to update /lab/.");
      return okText(`Updated /lab/ at ${sync.url}/lab/ (seq ${sync.seq}).`, sync);
    },
  });

  server.registerTool({
    name: "capture_lab_views",
    description:
      "Capture real WebGPU PNG screenshots (`tee`, `60m`, `under`, `foot`, `trunk`, `ages`, `bare-tee`, `current`) from an open `/lab/` browser tab so you can inspect bark, foliage, roots, and silhouette visually.",
    inputSchema: {
      type: "object",
      properties: {
        speciesName: { type: "string", description: "Optional species to frame before capturing." },
        look: { type: "string", enum: TREE_LOOKS, description: "Optional look override during capture (e.g. `real`)." },
        growthModel: { type: "string", enum: ["classic", "seasonal", "cambium"], description: "Optional tree growth model (`classic`, `seasonal`, or `cambium`) during capture." },
        views: {
          type: "array",
          items: { type: "string", enum: ["tee", "60m", "under", "foot", "trunk", "ages", "bare-tee", "current"] },
          description: "Camera angles to render (default `[\"tee\", \"foot\"]`).",
        },
        maxPx: { type: "number", description: "Max width/height in pixels for returned PNGs (256..1024, default 720)." },
      },
    },
    handler: async (args) => {
      if (!doFetch) return errText(`No webgpu-trees lab answered on ${labUrls.join(", ")}. ${START}`);
      const askPayload: Record<string, unknown> = {};
      if (typeof args.speciesName === "string" && args.speciesName.trim()) {
        const sp = findSpecies(args.speciesName);
        if (!sp) return errText(`Species "${args.speciesName}" not found.`);
        askPayload.selectSpecies = sp.name;
        if (customSpecies.has(sp.name)) askPayload.upsertSpecies = [sp];
        const ov = customLooks.get(sp.name);
        if (ov) askPayload.scanLooks = { [sp.name]: ov };
      }
      if (typeof args.look === "string") askPayload.look = args.look;
      if (args.growthModel === "classic" || args.growthModel === "seasonal" || args.growthModel === "cambium") askPayload.growthModel = args.growthModel;

      const body = {
        views: Array.isArray(args.views) && args.views.length > 0 ? args.views : ["tee", "foot"],
        ...(typeof args.maxPx === "number" ? { maxPx: args.maxPx } : {}),
        ...(Object.keys(askPayload).length > 0 ? { payload: askPayload } : {}),
      };

      const res = await postToLab("webgpu-trees", labUrls, doFetch, "/__mcp/capture", body, START);
      if ("error" in res) return errText(res.error);
      const reply = res.data as {
        ok?: boolean;
        error?: string;
        shots?: { view: string; width: number; height: number; data: string }[];
      };
      if (!reply.ok || !Array.isArray(reply.shots) || reply.shots.length === 0) {
        return errText(reply.error ?? "No screenshots returned from `/lab/`. Ensure `/lab/` is open in a WebGPU browser tab.");
      }
      const content: McpContentBlock[] = [
        {
          type: "text",
          text: `Captured ${reply.shots.length} WebGPU view(s) from ${res.url}/lab/: ${reply.shots.map((s) => `${s.view} (${s.width}×${s.height})`).join(", ")}.`,
        },
        ...reply.shots.map((s) => ({ type: "image" as const, mimeType: "image/png", data: s.data })),
      ];
      return { content };
    },
  });

  server.registerTool({
    name: "compose_stand",
    description:
      "Compose a multi-species ecological stand/biome mix using `scatterTrees` + `standsOf`, computing stand competition (open/edge/interior counts) and optionally syncing the species mix into `/lab/`.",
    inputSchema: {
      type: "object",
      required: ["speciesMix"],
      properties: {
        speciesMix: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["name"],
            properties: {
              name: { type: "string" },
              weight: { type: "number" },
              scaleRange: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
            },
          },
        },
        width: { type: "number", description: "Stand width in metres (default 140)." },
        depth: { type: "number", description: "Stand depth in metres (default 140)." },
        spacing: { type: "number", description: "Grid spacing in metres (default 12)." },
        seed: { type: "number", description: "Scatter seed (default 42)." },
        look: { type: "string", enum: TREE_LOOKS },
        aerial: { type: "boolean" },
        pushToLab: { type: "boolean" },
      },
    },
    handler: async (args) => {
      const mix = Array.isArray(args.speciesMix) ? args.speciesMix : [];
      if (mix.length === 0) return errText("`speciesMix` must contain at least one species entry.");
      const list = allSpeciesList();
      const biomes: { species: number; weight: number; scaleRange?: [number, number] }[] = [];
      const customInMix: TreeSpecies[] = [];
      const looksInMix: Record<string, Partial<ScanLook>> = {};

      for (const item of mix) {
        if (typeof item !== "object" || item === null) return errText("Invalid item in `speciesMix`.");
        const rec = item as { name?: unknown; weight?: unknown; scaleRange?: unknown };
        if (typeof rec.name !== "string") return errText("Each `speciesMix` item needs `name`.");
        const mixName = rec.name.toLowerCase();
        const idx = list.findIndex((s) => s.name.toLowerCase() === mixName);
        if (idx < 0) return errText(`Species "${rec.name}" not found.`);
        const sp = list[idx];
        if (customSpecies.has(sp.name)) customInMix.push(sp);
        const ov = customLooks.get(sp.name);
        if (ov) looksInMix[sp.name] = ov;
        const w = typeof rec.weight === "number" && Number.isFinite(rec.weight) && rec.weight > 0 ? rec.weight : 1;
        const sr =
          Array.isArray(rec.scaleRange) && rec.scaleRange.length === 2
            ? ([Number(rec.scaleRange[0]), Number(rec.scaleRange[1])] as [number, number])
            : undefined;
        biomes.push({ species: idx, weight: w, ...(sr ? { scaleRange: sr } : {}) });
      }

      const width = clamp(Number(args.width ?? 140) || 140, 20, 1200);
      const depth = clamp(Number(args.depth ?? 140) || 140, 20, 1200);
      const spacing = clamp(Number(args.spacing ?? 12) || 12, 3, 60);
      const seed = Math.trunc(Number(args.seed ?? 42) || 42);

      const packed = scatterTrees({
        x0: -width / 2,
        z0: -depth / 2,
        width,
        depth,
        spacing,
        seed,
        biomes,
        species: list,
      });

      const count = Math.floor(packed.length / TREE_STRIDE);
      const xs = new Float64Array(count);
      const zs = new Float64Array(count);
      const sizes: TreeSize[] = [];
      const perSpecies: Record<string, number> = {};
      for (let i = 0; i < count; i++) {
        const o = i * TREE_STRIDE;
        xs[i] = packed[o];
        zs[i] = packed[o + 2];
        const sp = list[Math.round(packed[o + 3])] ?? list[0];
        perSpecies[sp.name] = (perSpecies[sp.name] ?? 0) + 1;
        sizes.push({
          height: Number.isFinite(packed[o + 4]) ? packed[o + 4] : sp.height,
          crownRadius: Number.isFinite(packed[o + 5]) ? packed[o + 5] : sp.crownRadius,
          crownBase: Number.isFinite(packed[o + 6]) ? packed[o + 6] : sp.crownBase,
          trunkRadius: Number.isFinite(packed[o + 7]) ? packed[o + 7] : sp.trunkRadius,
        });
      }
      const stands = standsOf(xs, zs, sizes);
      const standing = { open: 0, edge: 0, interior: 0 };
      for (const st of stands) standing[standingOf(st)]++;

      let sync: { pushed: boolean; url?: string; seq?: number; note?: string } = { pushed: false };
      if (args.pushToLab !== false) {
        const payload: Record<string, unknown> = {
          scene: "grove",
          ...(customInMix.length > 0 ? { upsertSpecies: customInMix } : {}),
          ...(Object.keys(looksInMix).length > 0 ? { scanLooks: looksInMix } : {}),
          ...(typeof args.look === "string" ? { look: args.look } : {}),
          ...(typeof args.aerial === "boolean" ? { aerial: args.aerial } : {}),
          selectSpecies: list[biomes[0].species].name,
        };
        sync = await pushPayloadToLab(payload);
      }

      return okText(
        `Composed ${count}-tree stand (${width}×${depth}m @ ${spacing}m spacing): open ${standing.open}, edge ${standing.edge}, interior ${standing.interior}. Species: ${Object.entries(perSpecies).map(([k, v]) => `${k} (${v})`).join(", ")}.`,
        { count, perSpecies, standing, sync },
      );
    },
  });

  server.registerTool({
    name: "export_preset",
    description:
      "Build and validate a complete `/lab/` Preset v1 JSON (preserving custom species and `ScanLook` definitions) and optionally write it to a relative `.json` path inside the repository.",
    inputSchema: {
      type: "object",
      properties: {
        speciesNames: {
          type: "array",
          items: { type: "string" },
          description: "Species names to include (defaults to custom session species + starters).",
        },
        look: { type: "string", enum: TREE_LOOKS },
        aerial: { type: "boolean" },
        outputPath: {
          type: "string",
          description: "Optional relative path ending in `.json` (e.g. `lab/presets/my-pine.json`) to save the preset.",
        },
      },
    },
    handler: async (args) => {
      const look = (typeof args.look === "string" && TREE_LOOKS.includes(args.look as TreeLook)
        ? args.look
        : "real") as TreeLook;
      let selected: TreeSpecies[];
      if (Array.isArray(args.speciesNames) && args.speciesNames.length > 0) {
        selected = [];
        for (const n of args.speciesNames) {
          const sp = findSpecies(String(n));
          if (!sp) return errText(`Species "${String(n)}" not found.`);
          selected.push(cloneSpecies(sp));
        }
      } else {
        const seen = new Set<string>();
        selected = [];
        for (const s of [...customSpecies.values(), ...STARTER_SPECIES]) {
          if (seen.has(s.name)) continue;
          seen.add(s.name);
          selected.push(cloneSpecies(s));
        }
      }
      const scanLooks: Record<string, Partial<ScanLook>> = {};
      for (const s of selected) {
        const ov = customLooks.get(s.name);
        if (ov) scanLooks[s.name] = structuredClone(ov);
      }
      const raw: Preset = {
        version: 1,
        look,
        species: selected,
        ...(Object.keys(scanLooks).length > 0 ? { scanLooks } : {}),
        style: { ...LOOK_STYLES[look] },
        detail: { ...DEFAULT_DETAIL },
        variants: { ...DEFAULT_VARIANT_OPTIONS },
        aerial: typeof args.aerial === "boolean" ? args.aerial : false,
        atmosphere: { ...DEFAULT_ATMOSPHERE },
        impostors: { grid: 8, cell: 32 },
      };
      const verified = readPreset(raw);
      if (typeof verified === "string") return errText(`Preset validation failed: ${verified}`);
      const json = JSON.stringify(verified, null, 2);
      let savedTo: string | null = null;
      if (typeof args.outputPath === "string" && args.outputPath.trim()) {
        if (!options.writePresetFile) return errText("File writing is not enabled in this runtime.");
        savedTo = await options.writePresetFile(args.outputPath.trim(), json);
      }
      return okText(
        savedTo ? `Saved validated preset (${selected.length} species) to \`${savedTo}\`.` : json,
        { savedTo, preset: verified },
      );
    },
  });

  server.registerTool({
    name: "breed_trees",
    title: "Breed Hybrid Tree Cultivars",
    description: "Breeds a cohort of offspring trees via linked-locus diploid crossover and mutation from species names or `DNA1-...` codes, returning cultivar stats, DNA strings, and optional live Nursery push.",
    inputSchema: {
      type: "object",
      properties: {
        parents: {
          type: "array",
          items: { type: "string" },
          description: "1 to 4 parent species names (e.g. ['Oak', 'Weeping willow']) or DNA1-... codes",
        },
        count: { type: "number", description: "Cohort size 1..16 (default 12)" },
        mutationRate: { type: "number", description: "0..1 (default 0.24)" },
        mutationStrength: { type: "number", description: "0..0.5 (default 0.14)" },
        lockedLoci: {
          type: "array",
          items: { type: "string", enum: [...LOCUS_NAMES] },
          description: "Optional loci to inherit unchanged from the first parent",
        },
        seed: { type: "number" },
        registerOffspring: { type: "boolean", description: "Register offspring in session customSpecies (default true)" },
        pushToLab: { type: "boolean", description: "Push nursery cohort live to `/lab/` Nursery scene" },
      },
      required: ["parents"],
    },
    handler: async (args) => {
      const rawParents = Array.isArray(args.parents) ? args.parents : [];
      if (rawParents.length === 0) return errText("Provide at least 1 parent species name or DNA1-... code.");
      const parentGenomes = [];
      for (const p of rawParents.slice(0, 4)) {
        const s = String(p).trim();
        if (s.startsWith("DNA1-")) {
          parentGenomes.push(decodeDna(s));
        } else {
          const sp = findSpecies(s);
          if (!sp) return errText(`Unknown parent species "${s}".`);
          parentGenomes.push(speciesToGenome(sp));
        }
      }

      const count = typeof args.count === "number" && Number.isFinite(args.count) ? clamp(Math.round(args.count), 1, 16) : 12;
      const mutationRate = typeof args.mutationRate === "number" && Number.isFinite(args.mutationRate) ? clamp(args.mutationRate, 0, 1) : 0.24;
      const mutationStrength = typeof args.mutationStrength === "number" && Number.isFinite(args.mutationStrength) ? clamp(args.mutationStrength, 0, 0.5) : 0.14;
      const lockedLoci = Array.isArray(args.lockedLoci)
        ? (args.lockedLoci.filter((l) => (LOCUS_NAMES as readonly string[]).includes(String(l))) as LocusName[])
        : [];
      const seed = typeof args.seed === "number" && Number.isFinite(args.seed) ? Math.trunc(args.seed) : undefined;

      const cohort = breedCohort(parentGenomes, { count, mutationRate, mutationStrength, lockedLoci, seed });
      const registerOff = args.registerOffspring !== false;
      if (registerOff) {
        for (let i = 0; i < cohort.species.length; i++) {
          const sp = cohort.species[i];
          customSpecies.set(sp.name.toLowerCase(), cloneSpecies(sp));
          const lk = cohort.scanLooks[sp.name];
          if (lk) customLooks.set(sp.name, lk);
        }
      }

      let sync: { pushed: boolean; url?: string; seq?: number; note?: string } = { pushed: false };
      if (args.pushToLab) {
        sync = await pushPayloadToLab({
          scene: "nursery",
          upsertSpecies: cohort.species,
          scanLooks: cohort.scanLooks,
          nurseryDnaCodes: cohort.dnaCodes,
        });
      }

      const offspring = cohort.species.map((sp, i) => ({
        index: i + 1,
        name: sp.name,
        dna: cohort.dnaCodes[i],
        architecture: sp.architecture,
        height: sp.height,
        crownRadius: sp.crownRadius,
        leafKind: sp.leafKind,
        leafColor: sp.leafColor,
      }));
      const topMetrics = measureTree(cohort.species[0], 1);
      const secondIdx = offspring.length > 1 ? 1 : 0;
      const previewAscii = renderAsciiSilhouette(measureTree(cohort.species[secondIdx], 1).grown, 14, 32);

      return okText(
        `Bred Generation ${cohort.generation} cohort (${offspring.length} cultivars): #1 ${offspring[0].dna}\n\n#1 ${cohort.species[0].name} (${cohort.species[0].height}m):\n${renderAsciiSilhouette(topMetrics.grown, 14, 32)}\n\n#${secondIdx + 1}:\n${previewAscii}`,
        { generation: cohort.generation, offspring, sync },
      );
    },
  });

  server.registerTool({
    name: "calibrate_species",
    title: "Calibrate Species Against Reference Profile",
    description:
      "Compares a species' rendered metrics against a target 4-view reference profile (or base64 RGBA views), proposes bounded TreeSpecies + ScanLook patches, validates them, optionally saves them into the studio session, and pushes live to `/lab/`.",
    inputSchema: {
      type: "object",
      required: ["speciesName"],
      properties: {
        speciesName: { type: "string", description: "Target built-in or custom species name." },
        referenceProfile: { type: "object", description: "Target ReferenceProfile extracted from reference photographs." },
        renderedProfile: { type: "object", description: "Optional rendered ReferenceProfile from live WebGPU views." },
        referenceViews: {
          type: "object",
          description: "Optional raw RGBA8 base64 views `{ tee?, fairway60?, under?, foot? }` (`{ width, height, dataBase64 }`).",
        },
        renderedViews: {
          type: "object",
          description: "Optional raw rendered RGBA8 base64 views `{ tee?, fairway60?, under?, foot? }`.",
        },
        bounds: { type: "object", description: "Optional CalibrationBounds clamping constraints." },
        apply: { type: "boolean", description: "Store calibrated species + look in session customSpecies/customLooks (default true)." },
        pushToLab: { type: "boolean", description: "Push calibrated species live to open `/lab/` viewer (default false)." },
      },
    },
    handler: async (args) => {
      const spName = typeof args.speciesName === "string" ? args.speciesName.trim() : "";
      const sp = spName ? findSpecies(spName) : undefined;
      if (!sp) return errText(`Species "${spName}" not found.`);

      const refViews = decodeRgbaViews(args.referenceViews);
      const refProf = refViews
        ? extractReferenceProfile(refViews)
        : typeof args.referenceProfile === "object" && args.referenceProfile !== null && !Array.isArray(args.referenceProfile)
          ? (args.referenceProfile as ReferenceProfile)
          : null;
      if (!refProf) {
        return errText("Provide either `referenceProfile` or `referenceViews` (`{ tee?, fairway60?, under?, foot? }`).");
      }

      const rendViews = decodeRgbaViews(args.renderedViews);
      const rendProf = rendViews
        ? extractReferenceProfile(rendViews)
        : typeof args.renderedProfile === "object" && args.renderedProfile !== null && !Array.isArray(args.renderedProfile)
          ? (args.renderedProfile as ReferenceProfile)
          : undefined;

      const look = lookForSpecies(sp);
      const bounds =
        typeof args.bounds === "object" && args.bounds !== null && !Array.isArray(args.bounds)
          ? (args.bounds as CalibrationBounds)
          : undefined;

      const comparison = rendProf ? compareProfiles(refProf, rendProf) : null;
      const suggestion = suggestCalibrationPatch(sp, look, refProf, rendProf, bounds);

      const calibratedSpecies = cloneSpecies({ ...cloneSpecies(sp), ...suggestion.speciesPatch } as TreeSpecies);
      const calibratedLook: ScanLook = { ...look, ...suggestion.scanLookPatch };

      const presetIssue = speciesProblem(JSON.parse(JSON.stringify(calibratedSpecies)) as unknown, 0);
      if (presetIssue) return errText(`Calibrated TreeSpecies invalid: ${presetIssue}`);
      const checkIssues = checkSpecies(calibratedSpecies);
      if (checkIssues.length > 0) return errText(`Calibrated TreeSpecies failed checkSpecies: ${checkIssues.join("; ")}`);
      const lookIssues = checkScanLook(calibratedLook);
      if (lookIssues.length > 0) return errText(`Calibrated ScanLook invalid: ${lookIssues.join("; ")}`);

      const { grown, metrics } = measureTree(calibratedSpecies, 1);
      if (args.apply !== false) {
        customSpecies.set(calibratedSpecies.name, calibratedSpecies);
        customLooks.set(calibratedSpecies.name, structuredClone(calibratedLook));
      }

      let sync: { pushed: boolean; url?: string; seq?: number; note?: string } = { pushed: false };
      if (args.pushToLab === true) {
        sync = await pushPayloadToLab({
          upsertSpecies: [calibratedSpecies],
          selectSpecies: calibratedSpecies.name,
          scene: "one",
          look: "real",
          scanLooks: { [calibratedSpecies.name]: calibratedLook },
        });
      }

      const summary = [
        `Calibrated ${calibratedSpecies.name}${comparison ? ` (score ${comparison.score.toFixed(2)}, issues: ${comparison.issues.join("; ") || "none"})` : ""}:`,
        suggestion.notes.length ? suggestion.notes.map((n) => `- ${n}`).join("\n") : "- No bounded patch needed.",
        "",
        renderAsciiSilhouette(grown),
      ].join("\n");

      return okText(summary, {
        speciesName: calibratedSpecies.name,
        comparison,
        suggestion,
        calibratedSpecies,
        calibratedLook,
        metrics,
        sync,
      });
    },
  });

  return server;
}
