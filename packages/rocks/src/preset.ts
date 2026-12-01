// Reading a rock preset: a species (or a list of them) written as JSON by the lab, by an MCP client or by
// hand, checked setting by setting before `createRocks` is given it. The lab's import and the studio's MCP
// tools read presets through this, and nothing else.

import { MAX_ROCK_SPECIES, ROCK_ARCHETYPES, type RockSpecies } from "./species.ts";

/** How many lithology layers a species' `scanLayer` may name (granite, slate/schist, sandstone, limestone, basalt). */
export const ROCK_LITHOLOGY_LAYERS = 5;

/** What one setting must be. */
export type RockSpeciesRule =
  | { kind: "text"; empty?: boolean }
  | { kind: "hex" }
  | { kind: "archetype" }
  | { kind: "number"; min: number; max: number; integer?: boolean };

const num = (min: number, max: number, integer = false): RockSpeciesRule => ({ kind: "number", min, max, integer });

/**
 * Every setting a rock species has, and what it must be. A setting added to `RockSpecies` must be added here
 * (the type says so), so a preset can never carry a setting this version does not check.
 */
export const ROCK_SPECIES_RULES: { readonly [K in keyof RockSpecies]-?: RockSpeciesRule } = {
  id: { kind: "text" },
  name: { kind: "text" },
  archetype: { kind: "archetype" },
  height: num(0.02, 60),
  radius: num(0.02, 60),
  embed: num(0, 0.9),
  strataFreq: num(0, 20),
  strataTilt: num(-2, 2),
  roughness: num(0, 1),
  mossAffinity: num(0, 1),
  lichenAffinity: num(0, 1),
  maxRange: num(1, 5000),
  baseColor: { kind: "hex" },
  veinColor: { kind: "hex" },
  lichenColor: { kind: "hex" },
  scanLayer: num(0, ROCK_LITHOLOGY_LAYERS - 1, true),
  texScale: num(0.01, 10),
};

const describe = (v: unknown): string =>
  v === null ? "null" : Array.isArray(v) ? `a list of ${v.length}` : typeof v === "string" ? JSON.stringify(v.length > 24 ? `${v.slice(0, 24)}...` : v) : typeof v === "number" ? String(v) : typeof v;

/** Why `v` cannot be this setting, or null if it can. */
function problem(rule: RockSpeciesRule, v: unknown): string | null {
  switch (rule.kind) {
    case "text":
      if (typeof v !== "string") return `is not text (got ${describe(v)})`;
      return v.trim() === "" && !rule.empty ? "is empty" : v.length > 120 ? "is longer than 120 characters" : null;
    case "hex":
      return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? null : `is not a hex colour like #6d6a65 (got ${describe(v)})`;
    case "archetype":
      return typeof v === "string" && (ROCK_ARCHETYPES as readonly string[]).includes(v) ? null : `is not one of ${ROCK_ARCHETYPES.join(", ")} (got ${describe(v)})`;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) return `is not a number (got ${describe(v)})`;
      if (rule.integer && !Number.isInteger(v)) return `is not a whole number (got ${v})`;
      return v < rule.min || v > rule.max ? `is ${v}, outside ${rule.min} to ${rule.max}` : null;
  }
}

export type RockPresetResult = { species: RockSpecies[]; error: null } | { species: null; error: string };

/**
 * Read a parsed rock preset: one species, or a list of up to `MAX_ROCK_SPECIES` with different ids. Every
 * setting must be present and within its range (`ROCK_SPECIES_RULES`), and a setting this version does not
 * know is refused, so a misspelt one is not silently dropped. What comes back shares nothing with `value`.
 */
export function parseRockSpecies(value: unknown): RockPresetResult {
  const fail = (error: string): RockPresetResult => ({ species: null, error });
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) return fail("not a species or a list of species");
  if (list.length > MAX_ROCK_SPECIES) return fail(`more than ${MAX_ROCK_SPECIES} species`);
  const out: RockSpecies[] = [];
  const ids = new Set<string>();
  for (const [i, s] of list.entries()) {
    if (typeof s !== "object" || s === null || Array.isArray(s)) return fail(`species ${i} is not an object (got ${describe(s)})`);
    const row = s as Record<string, unknown>;
    const named = typeof row.name === "string" ? ` (${row.name})` : "";
    for (const key of Object.keys(row)) {
      if (!Object.hasOwn(ROCK_SPECIES_RULES, key)) return fail(`species ${i}${named}: "${key}" is not a rock species setting`);
    }
    const copy: Record<string, unknown> = {};
    for (const [key, rule] of Object.entries(ROCK_SPECIES_RULES) as [string, RockSpeciesRule][]) {
      if (!Object.hasOwn(row, key) || row[key] === undefined) return fail(`species ${i}${named}: ${key} is missing`);
      const why = problem(rule, row[key]);
      if (why) return fail(`species ${i}${named}: ${key} ${why}`);
      copy[key] = row[key];
    }
    const sp = copy as unknown as RockSpecies;
    if (ids.has(sp.id)) return fail(`species ${i}${named}: id "${sp.id}" is used twice`);
    ids.add(sp.id);
    out.push(sp);
  }
  return { species: out, error: null };
}

/** Why `value` is not a rock preset this version can draw, or null if it is. (`parseRockSpecies` reads it.) */
export function checkRockSpecies(value: unknown): string | null {
  return parseRockSpecies(value).error;
}
