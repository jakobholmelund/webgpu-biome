// No check starts a browser of its own: each takes a tab in the one they all share (tooling/browser.mjs).
// A Chrome that a script starts itself runs outside the limit, and without another one it draws as fast as it can.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// The launcher itself, and this file.
const OURS = ["tooling/browser-keeper.mjs", "tooling/browser.test.mjs", "tooling/one-browser.test.mjs"];
// From before the shared browser. Move one over when you work on it and take it off; never add one.
const NOT_YET = [
  "packages/biome/tools/flythrough-soak.mjs",
  "packages/biome/tools/photogrammetry-poc-capture.mjs",
  "packages/grass/tools/grounds.mjs",
  "packages/grass/tools/lie.mjs",
  "packages/trees/tools/calibrate-references.mjs",
  "packages/trees/tools/calibration/extract-photo-targets.mjs",
  "packages/trees/tools/cambium-loop.mjs",
  "packages/trees/tools/holes.mjs",
  "packages/trees/tools/loadmem.mjs",
];

test("no script starts a browser of its own", () => {
  const found = spawnSync(
    "git",
    ["grep", "-lE", "--untracked", "-e", "--remote-debugging-p|chromium\\.launch|puppeteer\\.launch|Google Chrome\\.app", "--", "*.mjs", "*.cjs", "*.js", "*.ts", "*.py", "*.sh"],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.ok(found.status === 0 || found.status === 1, found.stderr);
  const starters = found.stdout.split("\n").filter((f) => f && !OURS.includes(f));
  assert.deepEqual(starters.filter((f) => !NOT_YET.includes(f)), [], "open the page with openPage (tooling/browser.mjs)");
  assert.deepEqual(NOT_YET.filter((f) => !starters.includes(f)), [], "these no longer start a browser: take them off NOT_YET");
});
