import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna, encodeCambiumDna, growCambiumTree } from "../src/index.ts";

const RESCUED_16 = [
  "Plane",
  "Coast live oak",
  "California sycamore",
  "Aspen",
  "American sweetgum",
  "Weeping willow",
  "White willow",
  "European larch",
  "Leyland cypress",
  "Monterey pine",
  "Monterey cypress",
  "Stone pine",
  "Blackthorn",
  "Elder",
  "Gorse",
  "Scotch broom",
] as const;

test("Run 57: GENE_SCHEMA strictly 118 loci and simulate.ts stays zero-hack", () => {
  const dnaSrc = fs.readFileSync(new URL("../src/cambium/dna.ts", import.meta.url), "utf8");
  const m = dnaSrc.match(/const GENE_SCHEMA[^=]*=\s*\[([\s\S]*?)\n\];/);
  assert.ok(m, "GENE_SCHEMA table present");
  const keys = [...m[1].matchAll(/key:\s*"([^"]+)"/g)].map((x) => x[1]);
  assert.equal(keys.length, 118, `Expected strictly 118 GENE_SCHEMA loci, got ${keys.length}`);
  const simSrc = fs.readFileSync(new URL("../src/cambium/simulate.ts", import.meta.url), "utf8");
  assert.equal(/\bdna\.twigForm\b/.test(simSrc), false, "simulate.ts must not inspect dna.twigForm");
});

test("Run 57: all 52 non-palm species sit inside [0.98, 1.06]x matureHeight and round-trip canonically", () => {
  const nonPalm = ALL_SPECIES.filter((s) => s.architecture !== "palm");
  assert.equal(nonPalm.length, 52);
  for (const sp of nonPalm) {
    assert.ok(sp.dna, `Missing DNA for ${sp.name}`);
    const dec = decodeCambiumDna(sp.dna);
    assert.equal(encodeCambiumDna(dec), sp.dna, `${sp.name} CDNA1 round-trips canonically`);
    const pr = dec.matureHeight / sp.height;
    assert.ok(pr >= 0.975 && pr <= 1.065, `${sp.name} matureHeight ratio ${pr.toFixed(3)} outside [0.98, 1.06]`);
  }
});

test("Run 57: 16 rescued targets grow deterministically with valid skeletons & twigs", () => {
  for (const name of RESCUED_16) {
    const sp = ALL_SPECIES.find((s) => s.name === name);
    assert.ok(sp, `Unknown species ${name}`);
    const sz = { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
    const t1 = growCambiumTree(sp, sz, 123456);
    const t2 = growCambiumTree(sp, sz, 123456);
    assert.equal(t1.skeleton.count, t2.skeleton.count, `${name} deterministic node count`);
    assert.ok(t1.skeleton.count > 100, `${name} skeleton nodes > 100`);
    assert.ok(t1.cambium?.twigs && t1.cambium.twigs.count > 50, `${name} twigs > 50`);
  }
});

test("Run 57: Oak control keeps elbowRun=0, boughIrregularity=0, and grows deterministically", () => {
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;
  const dec = decodeCambiumDna(oak.dna!);
  assert.equal(dec.elbowRun, 0);
  assert.equal(dec.boughIrregularity ?? 0, 0);
  const sz = { height: oak.height, crownRadius: oak.crownRadius, crownBase: oak.crownBase, trunkRadius: oak.trunkRadius };
  const t1 = growCambiumTree(oak, sz, 123456);
  const t2 = growCambiumTree(oak, sz, 123456);
  assert.equal(t1.skeleton.count, t2.skeleton.count);
  assert.ok(t1.skeleton.count > 100);
});
