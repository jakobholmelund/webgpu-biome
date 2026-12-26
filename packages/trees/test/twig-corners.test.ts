// The order in which a plain twig's leaf names its corners, which its light depends on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTwigPrototypesLod, speciesToCambiumDna } from "../src/cambium/index.ts";
import { SCAN_LOOKS, leafSet } from "../src/scans.ts";
import { ALL_SPECIES } from "../src/species.ts";

test("every plain leaf is a, b, c, a, c, d: the engine lights it at the middle between its first corner and its third", () => {
  let leaves = 0;
  for (const s of ALL_SPECIES) for (const scans of [true, false]) {
    const dna = speciesToCambiumDna(s), look = SCAN_LOOKS[s.name];
    const options = { leafScaleCm: look?.leafCm ?? dna.leafScaleCm, tipRadiusM: dna.tipRadiusM, leafDroop: dna.leafDroop, leafSet: scans && look ? leafSet(look.leaves) ?? undefined : undefined };
    for (const lod of [1, 2] as const) for (const p of buildTwigPrototypesLod(dna.twigForm, lod, 3, options)) {
      const at = (i: number) => p.index[i], leaf = (i: number) => p.aLeafMeta[at(i) * 4] > 0.5;
      for (let i = 0; i < p.index.length; i += 6) {
        if (!leaf(i)) continue;
        leaves++;
        const [a, b, c, a2, c2, d] = [0, 1, 2, 3, 4, 5].map((k) => at(i + k));
        assert.ok(a === a2 && c === c2 && new Set([a, b, c, d]).size === 4, `${s.name}, tier ${lod}${scans ? "" : ", without photographs"}: ${[a, b, c, a2, c2, d]}`);
      }
    }
  }
  assert.ok(leaves > 5000, `${leaves} leaves`);
});
