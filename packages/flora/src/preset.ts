// Reading a flora preset: a species (or a list of them) written as JSON by the lab, by an MCP client or by
// hand, checked setting by setting before `createFlora` is given it. The lab's import and the studio's MCP
// tools read presets through this, and nothing else.

import { FLORA_ARCHETYPES, FLORA_HABITS, type FloraSpecies, MAX_FLORA_SPECIES, SEASON_CODE } from "./species.ts";

/** What one setting must be. */
export type FloraSpeciesRule =
  | { kind: "text"; empty?: boolean }
  | { kind: "hex" }
  | { kind: "archetype" }
  | { kind: "season" }
  | { kind: "habit"; optional: true }
  | { kind: "number"; min: number; max: number; integer?: boolean };

const num = (min: number, max: number, integer = false): FloraSpeciesRule => ({ kind: "number", min, max, integer });

/**
 * Every setting a flora species has, and what it must be. A setting added to `FloraSpecies` must be added
 * here (the type says so), so a preset can never carry a setting this version does not check.
 */
export const FLORA_SPECIES_RULES: { readonly [K in keyof FloraSpecies]-?: FloraSpeciesRule } = {
  id: { kind: "text" },
  name: { kind: "text" },
  latin: { kind: "text", empty: true },
  archetype: { kind: "archetype" },
  season: { kind: "season" },
  height: num(0.005, 30),
  radius: num(0.005, 30),
  foliageColor: { kind: "hex" },
  baseColor: { kind: "hex" },
  accentColor: { kind: "hex" },
  accentShare: num(0, 1),
  parts: num(1, 32, true),
  arch: num(0, 1),
  pinnate: num(0, 2, true),
  stiffness: num(0, 1),
  maxRange: num(1, 2000),
  habit: { kind: "habit", optional: true },
};

const SEASONS = Object.keys(SEASON_CODE);

const describe = (v: unknown): string =>
  v === null ? "null" : Array.isArray(v) ? `a list of ${v.length}` : typeof v === "string" ? JSON.stringify(v.length > 24 ? `${v.slice(0, 24)}...` : v) : typeof v === "number" ? String(v) : typeof v;

/** Why `v` cannot be this setting, or null if it can. */
function problem(rule: FloraSpeciesRule, v: unknown): string | null {
  switch (rule.kind) {
    case "text":
      if (typeof v !== "string") return `is not text (got ${describe(v)})`;
      return v.trim() === "" && !rule.empty ? "is empty" : v.length > 120 ? "is longer than 120 characters" : null;
    case "hex":
      return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? null : `is not a hex colour like #3e4e2a (got ${describe(v)})`;
    case "archetype":
      return typeof v === "string" && (FLORA_ARCHETYPES as readonly string[]).includes(v) ? null : `is not one of ${FLORA_ARCHETYPES.join(", ")} (got ${describe(v)})`;
    case "season":
      return typeof v === "string" && SEASONS.includes(v) ? null : `is not one of ${SEASONS.join(", ")} (got ${describe(v)})`;
    case "habit":
      return typeof v === "string" && (FLORA_HABITS as readonly string[]).includes(v) ? null : `is not one of ${FLORA_HABITS.join(", ")} (got ${describe(v)})`;
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) return `is not a number (got ${describe(v)})`;
      if (rule.integer && !Number.isInteger(v)) return `is not a whole number (got ${v})`;
      return v < rule.min || v > rule.max ? `is ${v}, outside ${rule.min} to ${rule.max}` : null;
  }
}

export type FloraPresetResult = { species: FloraSpecies[]; error: null } | { species: null; error: string };

/**
 * Read a parsed flora preset: one species, or a list of up to `MAX_FLORA_SPECIES` with different ids. Every
 * setting but `habit` must be present and within its range (`FLORA_SPECIES_RULES`), and a setting this version does not
 * know is refused, so a misspelt one is not silently dropped. What comes back shares nothing with `value`.
 */
export function parseFloraSpecies(value: unknown): FloraPresetResult {
  const fail = (error: string): FloraPresetResult => ({ species: null, error });
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) return fail("not a species or a list of species");
  if (list.length > MAX_FLORA_SPECIES) return fail(`more than ${MAX_FLORA_SPECIES} species`);
  const out: FloraSpecies[] = [];
  const ids = new Set<string>();
  for (const [i, s] of list.entries()) {
    if (typeof s !== "object" || s === null || Array.isArray(s)) return fail(`species ${i} is not an object (got ${describe(s)})`);
    const row = s as Record<string, unknown>;
    const named = typeof row.name === "string" ? ` (${row.name})` : "";
    for (const key of Object.keys(row)) {
      if (!Object.hasOwn(FLORA_SPECIES_RULES, key)) return fail(`species ${i}${named}: "${key}" is not a flora species setting`);
    }
    const copy: Record<string, unknown> = {};
    for (const [key, rule] of Object.entries(FLORA_SPECIES_RULES) as [string, FloraSpeciesRule][]) {
      if ("optional" in rule && (!Object.hasOwn(row, key) || row[key] === undefined)) continue;
      if (!Object.hasOwn(row, key) || row[key] === undefined) return fail(`species ${i}${named}: ${key} is missing`);
      const why = problem(rule, row[key]);
      if (why) return fail(`species ${i}${named}: ${key} ${why}`);
      copy[key] = row[key];
    }
    const sp = copy as unknown as FloraSpecies;
    if (ids.has(sp.id)) return fail(`species ${i}${named}: id "${sp.id}" is used twice`);
    ids.add(sp.id);
    out.push(sp);
  }
  return { species: out, error: null };
}

/** Why `value` is not a flora preset this version can draw, or null if it is. (`parseFloraSpecies` reads it.) */
export function checkFloraSpecies(value: unknown): string | null {
  return parseFloraSpecies(value).error;
}
