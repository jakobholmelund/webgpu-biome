// Every picture this package ships is credited in ASSETS.md: where it was made from, that it is AI-generated
// and dedicated to the public domain (CC0), and the whole prompt it was generated from. The release refuses
// to publish without ASSETS.md, and this keeps it true as pictures are added.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const md = readFileSync(new URL("../ASSETS.md", import.meta.url), "utf8");
const shipped = readdirSync(new URL("../src/assets/", import.meta.url)).filter((f) => f.endsWith(".avif"));

test("ASSETS.md names every shipped picture, says how it may be used, and gives every prompt", () => {
  assert.ok(shipped.length > 0);
  for (const f of shipped) assert.ok(md.includes(`\`${f}\``), `${f} is not credited in ASSETS.md`);
  assert.match(md, /AI-generated/);
  assert.match(md, /CC0 1\.0 Universal\]\(https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/\)/);
  // Each source named in the table has its prompt, in full, under Prompts.
  const sources = [...md.matchAll(/\| `raw\/[a-z_]+\.png` \| `([a-z_0-9]+)`/g)].map((m) => m[1]);
  assert.ok(sources.length > 0, "the table names its sources");
  const prompts = md.slice(md.indexOf("## Prompts"));
  for (const s of sources) assert.match(prompts, new RegExp(`- \`${s}\` \\([^)]*\\): "[^"]{200,}"`), `${s} has no whole prompt`);
  const herbs = new Set([...md.matchAll(/`raw\/(herb_[a-z_]+)\.jpg`/g)].map((m) => m[1]));
  assert.ok(herbs.size > 30, "the herbs' table names its sources");
  for (const s of herbs) assert.match(prompts, new RegExp(`- \`${s}\` \\([^)]*\\): "[^"]{200,}"`), `${s} has no whole prompt`);
});
