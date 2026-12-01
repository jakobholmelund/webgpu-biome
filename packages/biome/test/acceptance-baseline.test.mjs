// Verifies that the recorded WebGPU acceptance baseline (docs/acceptance/baseline.json) and its 16 PNGs
// are present, well-formed (640x480), SHA-256 matched, and leak-free across all 5 packages.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const ACCEPTANCE_DIR = join(ROOT, "docs/acceptance");
const BASELINE_PATH = join(ACCEPTANCE_DIR, "baseline.json");

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function checkPng(filePath, expectedSha256, expectedW, expectedH) {
  assert.ok(existsSync(filePath), `missing PNG ${filePath}`);
  const buf = readFileSync(filePath);
  assert.ok(buf.length > 1000, `${filePath} looks empty (${buf.length} bytes)`);
  assert.ok(buf.subarray(0, 8).equals(PNG_SIG), `${filePath} is not a valid PNG`);
  const ihdrW = buf.readUInt32BE(16);
  const ihdrH = buf.readUInt32BE(20);
  assert.equal(ihdrW, expectedW, `${filePath} width`);
  assert.equal(ihdrH, expectedH, `${filePath} height`);
  const actualSha = createHash("sha256").update(buf).digest("hex");
  assert.equal(actualSha, expectedSha256, `${filePath} sha256 mismatch`);
}

test("docs/acceptance/baseline.json holds all demos, 6 biome recipes, 5 cycle checks, and valid PNGs", () => {
  assert.ok(existsSync(BASELINE_PATH), "docs/acceptance/baseline.json exists");
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));

  for (const key of ["trees", "grass", "rocks", "flora"]) {
    const entry = baseline.demos?.[key];
    assert.ok(entry, `missing demo ${key}`);
    checkPng(join(ACCEPTANCE_DIR, entry.file), entry.sha256, entry.width, entry.height);
    assert.equal(entry.width, 640);
    assert.equal(entry.height, 480);
  }

  for (const recipe of ["woodlandMeadow", "danishCoastalHeath", "montaneValley", "mediterraneanKarst", "borealTaiga", "palmLagoon"]) {
    const entry = baseline.biomes?.[recipe];
    assert.ok(entry, `missing biome ${recipe}`);
    assert.ok(entry.counts.trees > 0 && entry.counts.rocks > 0 && entry.counts.flora > 0, `${recipe} counts > 0`);
    for (const view of ["floor", "vista"]) {
      const v = entry.views?.[view];
      assert.ok(v, `missing view ${recipe}/${view}`);
      checkPng(join(ACCEPTANCE_DIR, v.file), v.sha256, v.width, v.height);
      assert.equal(v.width, 640);
      assert.equal(v.height, 480);
      assert.ok(v.gpuMeanMs > 0 && v.rafFps > 0, `${recipe}/${view} has measured timings`);
    }
  }

  for (const pkg of ["rocks", "flora", "trees", "grass", "biome"]) {
    const c = baseline.cycles?.[pkg];
    assert.ok(c, `missing cycle entry ${pkg}`);
    assert.ok(c.final.geometries <= c.warmup.geometries, `${pkg} leaked geometries: ${c.warmup.geometries} -> ${c.final.geometries}`);
    assert.ok(c.final.textures <= c.warmup.textures, `${pkg} leaked textures: ${c.warmup.textures} -> ${c.final.textures}`);
  }
});
