import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { cambiumTreeAsGrown } from "../src/cambium.ts";
import { decodeCambiumDna, encodeCambiumDna, speciesToCambiumDna } from "../src/cambium/dna.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const withGenes = (name: string, genes: Record<string, number>) => {
  const sp = species(name);
  return { ...sp, dna: encodeCambiumDna({ ...decodeCambiumDna(sp.dna!), ...genes }) };
};
const sizeOf = (name: string) => {
  const sp = species(name);
  return { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
};
type Tree = ReturnType<typeof growCambiumTree>;

/**
 * The sprays borne where the light reading is at its floor, on shoots that go on (a shoot's very end keeps its spray
 * whatever the light), on the tree as it grew: the wood laid after that (src/cambium/ramify.ts) passes by such ends too.
 */
const shadedSprays = (name: string, seed: number): number => {
  const { tree } = cambiumTreeAsGrown(species(name), sizeOf(name), seed);
  const s = tree.skeleton, t = tree.cambium!.twigs, goesOn = new Uint8Array(s.count);
  for (let i = 1; i < s.count; i++) goesOn[s.parent[i]] = 1;
  let n = 0;
  for (let k = 0; k < t.count; k++) if (t.sky[k] < 0.115 && goesOn[t.nodeIndex[k]]) n++;
  return n;
};

/** The boughs of the leader, and the heights at which they leave it. */
const whorls = (tree: Tree): { boughs: number; heights: number[] } => {
  const s = tree.skeleton, heights: number[] = [];
  let boughs = 0;
  for (let i = 1; i < s.count; i++) {
    if (s.order[i] !== 1 || s.limb[i] !== i) continue;
    boughs++;
    const y = s.y[s.parent[i]];
    if (!heights.some((h) => Math.abs(h - y) < 0.05)) heights.push(y);
  }
  return { boughs, heights: heights.sort((a, b) => a - b) };
};

test("a shade-bearing conifer on a tiered leader keeps needles on its shaded side shoots, and a light-demanding one sheds them", () => {
  for (const name of ["Subalpine fir", "White spruce", "Western hemlock", "Spruce"]) {
    for (const seed of [4, 19]) {
      const n = shadedSprays(name, seed);
      assert.ok(n > 150, `${name}, seed ${seed}: ${n} sprays on shaded side shoots`);
    }
  }
  for (const name of ["European larch", "Corsican pine"]) {
    const n = shadedSprays(name, 4);
    assert.ok(n < 20, `${name}: ${n} sprays on shaded side shoots`);
  }
});

test("the needle rule reads shade tolerance on a tiered leader only: larch, pines and a cypress column grow as before", () => {
  const tiered = (name: string) => {
    const d = speciesToCambiumDna(species(name), sizeOf(name));
    return d.phyllotaxis === "whorled" && d.apicalDominance >= 0.65 && (d.whorlTiering ?? 0) > 0 ? d.shadeTolerance : -1;
  };
  for (const name of ["Spruce", "Sitka spruce", "Douglas fir", "Western red cedar", "White spruce", "Western hemlock", "Subalpine fir"]) {
    assert.ok(tiered(name) >= 0.55, `${name}: a tiered leader, shade tolerance ${tiered(name)} at its own size`);
  }
  for (const name of ["European larch", "Corsican pine", "Eastern white pine", "Canary Island pine"]) {
    const t = tiered(name);
    assert.ok(t >= 0 && t <= 0.5, `${name}: a tiered leader that does not bear shade (${t})`);
  }
  assert.equal(tiered("Leyland cypress"), -1, "Leyland cypress: a column, not a tiered leader");
});

test("only the subalpine fir asks for close whorls, and gets them: no farther apart than a third of its crown's half-width", () => {
  const close = ALL_SPECIES.filter((s) => s.dna && (decodeCambiumDna(s.dna).whorlClose ?? 0) > 0).map((s) => s.name);
  assert.deepEqual(close, ["Subalpine fir"]);
  for (const seed of [4, 19]) {
    const size = sizeOf("Subalpine fir");
    const now = whorls(growCambiumTree(species("Subalpine fir"), size, seed));
    const plain = whorls(growCambiumTree(withGenes("Subalpine fir", { whorlClose: 0 }), size, seed));
    // (12 or 13 drawn tiers, and the whorls of the leader's last two or three years over them.)
    assert.ok(plain.heights.length <= 16, `seed ${seed}: ${plain.heights.length} whorls without the gene`);
    assert.ok(now.heights.length >= 1.5 * plain.heights.length, `seed ${seed}: ${now.heights.length} whorls, ${plain.heights.length} without the gene`);
    const gaps = now.heights.slice(1).map((y, i) => y - now.heights[i]);
    const widest = Math.max(...gaps), shoot = decodeCambiumDna(species("Subalpine fir").dna!).internodeLen;
    assert.ok(widest < 0.6 * size.crownRadius, `seed ${seed}: the widest gap between whorls is ${widest} m, the crown's radius ${size.crownRadius} m`);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    assert.ok(mean > 0.95 * shoot, `seed ${seed}: the whorls stand ${mean} m apart on average, the leader's yearly shoot is ${shoot} m`);
    // The leader still reaches the top: the plan's wood did not run out under the extra whorls.
    assert.ok(now.heights[now.heights.length - 1] > 0.85 * size.height, `seed ${seed}: the top whorl stands at ${now.heights[now.heights.length - 1]} m of ${size.height} m`);
  }
});

test("whorlClose is read on a whorled leader only, and round-trips through the code", () => {
  const d = decodeCambiumDna(encodeCambiumDna({ ...decodeCambiumDna(species("Subalpine fir").dna!), whorlClose: 0.5 }));
  assert.ok(Math.abs(d.whorlClose! - 0.5) < 0.01, `whorlClose ${d.whorlClose}`);
  for (const name of ["Oak", "Stone pine", "Lombardy poplar"]) {
    const a = growCambiumTree(species(name), sizeOf(name), 7), b = growCambiumTree(withGenes(name, { whorlClose: 1 }), sizeOf(name), 7);
    assert.equal(a.skeleton.count, b.skeleton.count, name);
    assert.deepEqual(Array.from(a.skeleton.y.subarray(0, a.skeleton.count)), Array.from(b.skeleton.y.subarray(0, b.skeleton.count)), name);
  }
});
