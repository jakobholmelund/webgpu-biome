// What a tree far off is drawn with when a host asks for less (`sparseTwigs`, `midBark`, `temporal`): fewer leaves that cover as much, and
// the thick limbs of its plainer wood. All of it is made at load from a pack's own twigs and wood, so an old pack has it too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cornersOfPieces, thickWood } from "../src/cambium/farWood.ts";
import { type TwigPrototype, buildTwigPrototypesLod, speciesToCambiumDna } from "../src/cambium/index.ts";
import { type ShootBank, fewShoots, sparseShoots } from "../src/cambium/sparse.ts";
import { ALL_SPECIES, cloneSpecies, cookTrees, createTrees } from "../src/index.ts";
import { SCAN_LOOKS, leafSet } from "../src/scans.ts";

const ROW = 12;
const species = ALL_SPECIES.filter((s) => s.architecture !== "palm");

/** Every species' twigs of one step, each in a slot as long as the longest, as the engine's bank keeps them. */
function bank(lod: 1 | 2): ShootBank {
  const made: TwigPrototype[][] = species.map((s) => {
    const dna = speciesToCambiumDna(s), look = SCAN_LOOKS[s.name];
    return buildTwigPrototypesLod(dna.twigForm, lod, 3, { leafScaleCm: look?.leafCm ?? dna.leafScaleCm, tipRadiusM: dna.tipRadiusMm * 0.001, leafDroop: dna.leafDroop, leafSet: look ? leafSet(look.leaves) ?? undefined : undefined });
  });
  const slot = Math.max(...made.flat().map((p) => p.index.length)), verts = new Float32Array(made.length * 3 * slot * ROW);
  made.forEach((three, si) => three.forEach((p, v) => {
    for (let k = 0; k < slot; k++) {
      const c = p.index[Math.min(k, p.index.length - 1)], at = ((si * 3 + v) * slot + k) * ROW;
      verts.set([p.position[c * 3], p.position[c * 3 + 1], p.position[c * 3 + 2], p.uv[c * 2], p.normal[c * 3], p.normal[c * 3 + 1], p.normal[c * 3 + 2], p.uv[c * 2 + 1], ...p.aLeafMeta.subarray(c * 4, c * 4 + 4)], at);
    }
  }));
  return { verts, from: (si) => si * 3 * slot, formOf: species.map(() => 0), slots: [slot], shapes: 3 };
}

const corner = (P: Float32Array, k: number) => [P[k * ROW], P[k * ROW + 1], P[k * ROW + 2]];
const area = (P: Float32Array, k: number) => [[0, 1, 2], [3, 4, 5]].reduce((sum, t) => {
  const [a, b, c] = t.map((j) => corner(P, k + j)), u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]);
  return sum + Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
}, 0);
/** The leaves of a shape: where each begins and its area; not its wood, nor what fills its slot up. */
const leaves = (P: Float32Array, from: number, slot: number) => {
  const out: { k: number; area: number }[] = [];
  for (let k = from; k + 5 < from + slot; k += 6) if (P[k * ROW + 8] >= 0.5 && area(P, k) > 1e-9) out.push({ k, area: area(P, k) });
  return out;
};
const sum = (list: { area: number }[]) => list.reduce((s, l) => s + l.area, 0);

for (const [name, lod, make, share] of [["sparse", 1, sparseShoots, 0.5], ["few", 2, fewShoots, 0.3]] as const) {
  test(`the ${name} twigs have about ${share * 10} leaves in ten of the ones they are made from, and their area, on every species`, () => {
    const from = bank(lod), out = make(from), slot = from.slots[0], room = out.slots[0];
    assert.ok(room % 6 === 0 && room < slot * (share + 0.15), `${room} corners a shape of ${slot}`);
    species.forEach((s, si) => {
      for (let v = 0; v < 3; v++) {
        const before = leaves(from.verts, from.from(si)! + v * slot, slot), after = leaves(out.verts, out.from[si] + v * room, room);
        if (!before.length) continue;
        const got = after.length / before.length;
        assert.ok(after.length >= Math.min(before.length, 2) && Math.abs(got - share) <= Math.max(0.1, 1.5 / before.length), `${s.name}: ${after.length} of ${before.length}`);
        const kept = sum(after) / sum(before);
        assert.ok(kept > (name === "few" ? 0.99 : 0.75) && kept < (name === "few" ? 1.01 : 1.3), `${s.name}: ${kept.toFixed(2)} of the area`);
        // (a, b, c, a, c, d: a leaf is lit at the middle between its first corner and its third.)
        for (const { k } of after) assert.ok([0, 1, 2].every((i) => corner(out.verts, k)[i] === corner(out.verts, k + 3)[i] && corner(out.verts, k + 2)[i] === corner(out.verts, k + 4)[i]), s.name);
        // (What is left of the slot is no triangle at all.)
        for (let k = after.length * 6; k + 5 < room; k += 6) assert.equal(area(out.verts, out.from[si] + v * room + k), 0);
      }
    });
    assert.ok(out.verts.every(Number.isFinite));
  });
}

const planted = ["Silver birch", "Scots pine"].map((n) => cloneSpecies(ALL_SPECIES.find((s) => s.name === n)!));
const trees = planted.map((s, i) => ({ x: i * 20, y: 0, z: 0, species: i, height: s.height * 0.6, seed: 7 + i }));
const options = { species: planted, trees, growthModel: "cambium", look: "real" } as const;
const cooked = cookTrees(options);

test("a far tree's wood is the thick part of its plainer wood: whole triangles of it, the trunk to the ground among them", () => {
  const wood = cornersOfPieces(cooked.geometry!.woodSets[1]), far = thickWood(wood, 0.006), all = thickWood(wood, 0);
  assert.deepEqual(all.index, Uint32Array.from(wood.ranges.flatMap((r) => [...Array.from(wood.index as Uint32Array).slice(r.firstIndex, r.firstIndex + r.indexCount)])));
  wood.ranges.forEach((r, v) => {
    const kept = far.ranges[v], heights: number[] = [];
    assert.ok(kept.indexCount % 3 === 0 && kept.indexCount > 0 && kept.indexCount < r.indexCount * 0.7, `${planted[v].name}: ${kept.indexCount / 3} of ${r.indexCount / 3} triangles`);
    assert.equal(kept.baseVertex, r.baseVertex);
    const own = new Set(Array.from(wood.index).slice(r.firstIndex, r.firstIndex + r.indexCount));
    for (let k = kept.firstIndex; k < kept.firstIndex + kept.indexCount; k++) { assert.ok(own.has(far.index[k])); heights.push(cooked.geometry!.woodSets[1].attributes.position.array[(far.index[k] + r.baseVertex) * 3 + 1]); }
    assert.ok(Math.min(...heights) < 0.3 && Math.max(...heights) > trees[v].height * 0.4, `${planted[v].name}: from ${Math.min(...heights).toFixed(2)} m to ${Math.max(...heights).toFixed(2)} m`);
  });
});

test("a host asks for each of the three on its own, and one that does not has what it had", () => {
  const names = (more: object) => {
    const made = createTrees({ ...options, cooked, ...more }), list: string[] = [];
    made.object.traverse((o) => { if (o.name) list.push(o.name); });
    const far = made.pieces.map((p) => p.wood);
    made.dispose();
    return { list: list.sort(), far };
  };
  const plain = names({}), bark = names({ midBark: true }), all = names({ midBark: true, sparseTwigs: true, temporal: true });
  assert.deepEqual(names({ temporal: true }), plain);
  assert.equal(plain.far[2], 0);
  assert.ok(bark.far[2] > 0 && bark.far[2] < bark.far[1]);
  assert.ok(bark.list.includes("trees-wood-2") && !plain.list.includes("trees-wood-2"));
  assert.ok(plain.list.includes("trees-strokes-2") && !bark.list.includes("trees-strokes-2"));
  const twigs = (list: string[]) => list.filter((n) => n.startsWith("trees-cambium-twig-"));
  assert.deepEqual(twigs(all.list).filter((n) => !/-l[34]$/.test(n)), twigs(plain.list));
  assert.equal(twigs(all.list).length, twigs(plain.list).length + 2 * 2);
});
