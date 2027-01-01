import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import * as clouds from "../src/index.ts";
import * as shaders from "../src/shaders.ts";

const SRC = join(import.meta.dirname, "../src"), files = readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith(".ts"));

test("the library stands on three.js alone", () => {
  assert.ok(files.length > 15);
  for (const f of files) for (const [, from] of readFileSync(join(SRC, f), "utf8").matchAll(/(?:from|import)\s*\(?"([^"]+)"/g)) assert.ok(/^\.|^three(\/|$)/.test(from), `${f} imports ${from}`);
});

test("both skies can be had, and every shader is a whole one", () => {
  for (const name of ["createVolumetricSky", "createCloudLayer", "computeSunDirection", "mixSkyAir"] as const) assert.equal(typeof clouds[name], "function");
  const round = ([1, 4] as const).flatMap((n) => [[`rays, ${n}`, shaders.DOMES_ANYWHERE_WGSL(n)], [`gathering, ${n}`, shaders.DOMES_GATHER_WGSL(n)]]);
  for (const [name, text] of [...Object.entries(shaders), ...round]) {
    if (typeof text !== "string") continue;
    const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    assert.doesNotMatch(code, /undefined|NaN|\[object|\$\{/, name);
    for (const [open, close] of ["{}", "()"]) assert.equal(code.split(open).length, code.split(close).length, `${name}: ${open} and ${close}`);
  }
});
