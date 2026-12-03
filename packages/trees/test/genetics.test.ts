import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALL_SPECIES,
  LOCUS_NAMES,
  breedCohort,
  checkSpecies,
  crossoverGenomes,
  decodeDna,
  encodeDna,
  genomeToScanLook,
  genomeToSpecies,
  growTree,
  mutateGenome,
  speciesToGenome,
} from "../src/index.ts";
import { createBotanicalStudio } from "../mcp/studio.ts";

describe("Arboretum DNA & evolutionary genetics", () => {
  it("roundtrips all 52 ALL_SPECIES through speciesToGenome -> genomeToSpecies cleanly", () => {
    for (const sp of ALL_SPECIES) {
      const g = speciesToGenome(sp, 101);
      const out = genomeToSpecies(g, sp.name);
      assert.deepEqual(checkSpecies(out), [], `${sp.name} failed checkSpecies`);
      assert.equal(out.architecture, sp.architecture);
      assert.equal(out.shootFlushes ?? "single", sp.shootFlushes ?? "single");
      assert.ok(Math.abs(out.height - sp.height) / sp.height < 0.06, `${sp.name} height drift ${out.height} vs ${sp.height}`);
      const grown = growTree(out, { height: out.height, crownRadius: out.crownRadius, crownBase: out.crownBase, trunkRadius: out.trunkRadius }, 1);
      assert.ok(grown.skeleton.count > 0 && grown.clumps.count > 0, `${sp.name} failed growTree`);
    }
  });

  it("encodes and decodes DNA1-... strings accurately and rejects corrupted checksums", () => {
    for (let i = 0; i < Math.min(20, ALL_SPECIES.length); i++) {
      const sp = ALL_SPECIES[i];
      const g = speciesToGenome(sp, 77 + i);
      const code = encodeDna(g);
      assert.ok(code.startsWith("DNA1-") && code.length > 40, `unexpected DNA string: ${code}`);
      const dec = decodeDna(code);
      assert.equal(dec.architecture.architecture, g.architecture.architecture);
      assert.equal(dec.crown.shape, g.crown.shape);
      assert.equal(dec.foliageBark.leafKind, g.foliageBark.leafKind);
      assert.equal(dec.phenologyVigour.shootFlushes, g.phenologyVigour.shootFlushes);
      assert.ok(Math.abs(dec.crown.height[0] - g.crown.height[0]) <= 1 / 255 + 1e-6);

      // Corrupt both a middle char and the final char and confirm decodeDna throws on both.
      const midIdx = Math.floor(code.length / 2);
      const midFlipped = `${code.slice(0, midIdx)}${code[midIdx] === "A" ? "B" : "A"}${code.slice(midIdx + 1)}`;
      assert.throws(() => decodeDna(midFlipped), /checksum|Invalid|padding/i);
      const last = code[code.length - 1];
      const flipped = `${code.slice(0, -1)}${last === "A" ? "B" : "A"}`;
      assert.throws(() => decodeDna(flipped), /checksum|Invalid|padding/i);
    }
  });

  it("inherits the pine flush habit and reads earlier DNA with a single growing flush", () => {
    const aleppo = ALL_SPECIES.find(sp => sp.name === "Aleppo pine")!;
    const multiple = speciesToGenome(aleppo);
    const earlier = speciesToGenome(aleppo);
    delete earlier.phenologyVigour.shootFlushes;
    assert.equal(genomeToSpecies(decodeDna(encodeDna(multiple))).shootFlushes, "multiple");
    assert.equal(decodeDna(encodeDna(earlier)).phenologyVigour.shootFlushes, "single");
    for (const [mother, father] of [[earlier, multiple], [multiple, earlier]]) {
      const habits = new Set(Array.from({ length: 20 }, (_, seed) =>
        crossoverGenomes(mother, father, { seed }).phenologyVigour.shootFlushes ?? "single"));
      assert.deepEqual(habits, new Set(["single", "multiple"]));
    }
  });

  it("1,000-offspring fuzz test passes checkSpecies & 150 cross-architecture hybrids grow valid trees", () => {
    let checked = 0;
    let grownCount = 0;
    const genomes = ALL_SPECIES.map((s, i) => speciesToGenome(s, 300 + i));

    for (let p = 0; p < 100; p++) {
      const gA = genomes[(p * 7) % genomes.length];
      const gB = genomes[(p * 13 + 5) % genomes.length];
      for (let k = 0; k < 10; k++) {
        const cross = crossoverGenomes(gA, gB, { seed: p * 31 + k + 1 });
        const mut = mutateGenome(cross, { rate: 0.3, strength: 0.2, seed: p * 53 + k + 7 });
        const sp = genomeToSpecies(mut, `Fuzz #${checked}`);
        const errs = checkSpecies(sp);
        assert.deepEqual(errs, [], `Fuzz #${checked} invalid: ${errs.join("; ")}`);
        const lk = genomeToScanLook(mut);
        assert.ok(Boolean(lk.bark && lk.leaves && lk.spray));
        checked++;
        if (checked % 7 === 0) {
          const grown = growTree(sp, { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius }, 1);
          assert.ok(grown.skeleton.count > 0 && grown.clumps.count > 0, `Fuzz #${checked} failed to grow`);
          grownCount++;
        }
      }
    }
    assert.equal(checked, 1000);
    assert.ok(grownCount >= 140);
  });

  it("honors lockedLoci strictly and transmits continuous traits like weep heritability", () => {
    const oak = speciesToGenome(ALL_SPECIES.find((s) => s.name === "Oak")!, 11);
    const willow = speciesToGenome(ALL_SPECIES.find((s) => s.name === "Weeping willow")!, 22);
    const pine = speciesToGenome(ALL_SPECIES.find((s) => s.name === "Scots pine")!, 33);

    for (let s = 1; s <= 10; s++) {
      const child = mutateGenome(
        crossoverGenomes(oak, willow, { seed: s * 17, lockedLoci: ["crown", "foliageBark"] }),
        { rate: 0.95, strength: 0.4, seed: s * 29, lockedLoci: ["crown", "foliageBark"] },
      );
      assert.deepEqual(child.crown, oak.crown);
      assert.deepEqual(child.foliageBark, oak.foliageBark);
    }

    const weepingCross = breedCohort([willow, willow], { count: 8, mutationRate: 0.1, seed: 55 });
    const uprightCross = breedCohort([pine, pine], { count: 8, mutationRate: 0.1, seed: 55 });
    const meanWeep = (list: typeof weepingCross.species) => list.reduce((a, sp) => a + (sp.weep ?? 0), 0) / list.length;
    assert.ok(meanWeep(weepingCross.species) > meanWeep(uprightCross.species) + 0.4);
    assert.equal(LOCUS_NAMES.length, 5);
  });

  it("Botanical Studio breed_trees tool breeds from names and chained DNA1-... codes", async () => {
    const studio = createBotanicalStudio();
    const res1 = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 101,
      method: "tools/call",
      params: {
        name: "breed_trees",
        arguments: { parents: ["Oak", "Weeping willow"], count: 6, mutationRate: 0.2, pushToLab: false, seed: 42 },
      },
    });
    const out1 = (res1?.result as { isError?: boolean; structuredContent?: { generation: number; offspring: { dna: string }[] } })!;
    assert.equal(out1.isError ?? false, false);
    assert.equal(out1.structuredContent?.offspring.length, 6);
    const d0 = out1.structuredContent!.offspring[0].dna;
    const d1 = out1.structuredContent!.offspring[1].dna;
    assert.ok(d0.startsWith("DNA1-") && d1.startsWith("DNA1-"));

    const res2 = await studio.handleMessage({
      jsonrpc: "2.0",
      id: 102,
      method: "tools/call",
      params: {
        name: "breed_trees",
        arguments: { parents: [d0, d1], count: 4, lockedLoci: ["architecture"], pushToLab: false, seed: 99 },
      },
    });
    const out2 = (res2?.result as { isError?: boolean; structuredContent?: { generation: number; offspring: unknown[] } })!;
    assert.equal(out2.isError ?? false, false);
    assert.equal(out2.structuredContent?.offspring.length, 4);
    assert.ok(out2.structuredContent!.generation > out1.structuredContent!.generation);
  });
});
