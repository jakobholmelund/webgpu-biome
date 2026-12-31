// Checks that every frozen shader text (the games' layer and the towers sky) keeps its exact hash,
// and reports any change against `.yardstick/s4/head` when present.

import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import * as now from "../src/shaders.ts";
import { DOMES_LAYER_WGSL } from "../src/forms/domes.ts";

export const LOCKED_SHADERS: Readonly<Record<string, { length: number; sha256: string }>> = Object.freeze({
  DOMES_LAYER_WGSL: { length: 7903, sha256: "ed09ca47303cff6b" },
  ATMOS_LUT_WGSL: { length: 9778, sha256: "2a47a327cdf507b0" },
  CLOUD_RAYMARCH_WGSL: { length: 16643, sha256: "24a61c58ce70d1d6" },
  TEMPORAL_RESOLVE_WGSL: { length: 9442, sha256: "e6d2843ae6e35c4f" },
  BEER_SHADOW_MAP_WGSL: { length: 7247, sha256: "f5512c1bac8cb03c" },
  FILTER_BEER_SHADOW_WGSL: { length: 1236, sha256: "df1812aba3c02475" },
  BAKE_NOISE_3D_WGSL: { length: 3438, sha256: "b4c1a654e7479c32" },
  BAKE_WEATHER_2D_WGSL: { length: 3236, sha256: "3c1863b148f0ffc1" },
  FLUID_PLUME_3D_WGSL: { length: 5973, sha256: "17a0e57abb2524f4" },
});

export function shaderHash(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex").slice(0, 16);
}

export function checkLockedShaders(): string[] {
  const all: Record<string, unknown> = { ...now, DOMES_LAYER_WGSL };
  const problems: string[] = [];
  for (const [name, expected] of Object.entries(LOCKED_SHADERS)) {
    const code = all[name];
    if (typeof code !== "string") {
      problems.push(`${name}: missing export`);
      continue;
    }
    const hash = shaderHash(code);
    if (code.length !== expected.length || hash !== expected.sha256) {
      problems.push(`${name}: expected len=${expected.length} sha256=${expected.sha256}, got len=${code.length} sha256=${hash}`);
    }
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkLockedShaders();
  if (problems.length) {
    for (const p of problems) console.error("CHANGED:", p);
    process.exit(1);
  }
  const headPath = resolve(import.meta.dirname, "../.yardstick/s4/head/src/shaders.ts");
  if (existsSync(headPath)) {
    const was = (await import(headPath)) as Record<string, unknown>;
    let changed = 0;
    for (const [k, v] of Object.entries(was)) {
      if (typeof v === "string" && v !== (now as Record<string, unknown>)[k]) changed++;
    }
    console.log(`locked shaders OK (${Object.keys(LOCKED_SHADERS).length}/${Object.keys(LOCKED_SHADERS).length}); vs s4/head: ${changed} CHANGED`);
  } else {
    console.log(`locked shaders OK (${Object.keys(LOCKED_SHADERS).length}/${Object.keys(LOCKED_SHADERS).length})`);
  }
}
