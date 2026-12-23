import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { decodeCambiumDna, encodeCambiumDna } from "../src/cambium/dna.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const withGenes = (name: string, genes: Record<string, number>) => {
  const sp = species(name);
  return { ...sp, dna: encodeCambiumDna({ ...decodeCambiumDna(sp.dna!), ...genes }) };
};
const sizeOf = (name: string) => {
  const sp = species(name);
  return { height: sp.height, crownRadius: sp.crownRadius, crownBase: sp.crownBase, trunkRadius: sp.trunkRadius };
};
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Each spray on a limb: how far along the limb it is borne (0 at the stem, 1 at the limb's farthest wood), its size and its rise. */
function spraysAlongLimbs(tree: ReturnType<typeof growCambiumTree>): { along: number; scale: number; rise: number }[] {
  const s = tree.skeleton, t = tree.cambium!.twigs;
  const from = (i: number) => Math.hypot(s.x[i] - s.x[s.limb[i]], s.y[i] - s.y[s.limb[i]], s.z[i] - s.z[s.limb[i]]);
  const reach = new Float64Array(s.count);
  for (let i = 0; i < s.count; i++) if (s.order[i] > 0) reach[s.limb[i]] = Math.max(reach[s.limb[i]], from(i));
  const out: { along: number; scale: number; rise: number }[] = [];
  for (let k = 0; k < t.count; k++) {
    const i = t.nodeIndex[k];
    // (Limbs of two metres and more: a short one at the top of the tree is all end.)
    if (s.order[i] > 0 && reach[s.limb[i]] >= 2) out.push({ along: from(i) / reach[s.limb[i]], scale: t.scale[k], rise: t.dy[k] });
  }
  return out;
}

test("the five conifers chosen blind taper their sprays, and no other species does", () => {
  const tapered = ALL_SPECIES.filter((s) => s.dna && (decodeCambiumDna(s.dna).sprayTaper ?? 0) > 0).map((s) => s.name).sort();
  assert.deepEqual(tapered, ["Douglas fir", "European larch", "Sitka spruce", "Spruce", "Western red cedar"]);
  for (const name of tapered) assert.equal(decodeCambiumDna(species(name).dna!).sprayTaper, 1, name);
});

test("a tapered bough ends in short, level sprays, and its older sprays are full and hang", () => {
  for (const name of ["Spruce", "Douglas fir"]) {
    for (const seed of [4, 19]) {
      const read = (tree: ReturnType<typeof growCambiumTree>) => {
        const sprays = spraysAlongLimbs(tree);
        const ends = sprays.filter((q) => q.along > 0.92), old = sprays.filter((q) => q.along < 0.4);
        assert.ok(ends.length > 30 && old.length > 30, `${name}, seed ${seed}: ${ends.length} sprays at the limbs' ends and ${old.length} near the stem`);
        return {
          size: median(ends.map((q) => q.scale)) / median(old.map((q) => q.scale)),
          endRise: median(ends.map((q) => q.rise)), oldRise: median(old.map((q) => q.rise)),
          steep: ends.filter((q) => Math.abs(q.rise) > 0.5).length / ends.length,
        };
      };
      const now = read(growCambiumTree(species(name), sizeOf(name), seed));
      const plain = read(growCambiumTree(withGenes(name, { sprayTaper: 0 }), sizeOf(name), seed));
      assert.ok(now.size < 0.5, `${name}, seed ${seed}: the sprays at a limb's end are ${now.size} of those near the stem`);
      assert.ok(plain.size > 0.75, `${name}, seed ${seed}: untapered, the sprays at a limb's end are ${plain.size} of those near the stem`);
      assert.ok(Math.abs(now.endRise) < 0.2 && now.steep < 0.1, `${name}, seed ${seed}: the end sprays rise ${now.endRise}, ${now.steep} of them steeply`);
      const hang = decodeCambiumDna(species(name).dna!).sprayHang;
      assert.ok(now.oldRise < plain.oldRise - 0.5 * hang, `${name}, seed ${seed}: the old sprays rise ${now.oldRise}, untapered ${plain.oldRise} (sprayHang ${hang})`);
      assert.ok(now.oldRise < now.endRise - 0.3 * hang, `${name}, seed ${seed}: the old sprays rise ${now.oldRise} and the end ones ${now.endRise}`);
    }
  }
});

test("the gene is read only on a whorled leader's boughs, and at zero a tree grows as it did without it", () => {
  const same = (a: ReturnType<typeof growCambiumTree>, b: ReturnType<typeof growCambiumTree>) => {
    const p = a.cambium!.twigs, q = b.cambium!.twigs;
    if (p.count !== q.count || a.skeleton.count !== b.skeleton.count) return false;
    for (const key of ["x", "y", "z", "dx", "dy", "dz", "scale"] as const) {
      for (let i = 0; i < p.count; i++) if (p[key][i] !== q[key][i]) return false;
    }
    return true;
  };
  // (An oak, and a pine's tufts on a whorled leader that is not one of the five: the gene is theirs to set later.)
  assert.ok(same(growCambiumTree(species("Oak"), sizeOf("Oak"), 7), growCambiumTree(withGenes("Oak", { sprayTaper: 1 }), sizeOf("Oak"), 7)), "an oak's sprays follow the gene");
  assert.ok(!same(growCambiumTree(species("White spruce"), sizeOf("White spruce"), 7), growCambiumTree(withGenes("White spruce", { sprayTaper: 1 }), sizeOf("White spruce"), 7)),
    "a white spruce's sprays do not follow the gene");
  const code = encodeCambiumDna({ ...decodeCambiumDna(species("Spruce").dna!), sprayTaper: 0.5 });
  assert.equal(decodeCambiumDna(code).sprayTaper, 0.5);
  assert.equal(decodeCambiumDna(encodeCambiumDna({ ...decodeCambiumDna(species("Oak").dna!) })).sprayTaper ?? 0, 0);
});
