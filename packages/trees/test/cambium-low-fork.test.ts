import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { leafReachAndBase } from "../src/cambium.ts";
import { decodeCambiumDna, encodeCambiumDna, speciesToCambiumDna } from "../src/cambium/dna.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

/** A tree of `name` at a height, crown radius and crown base (m), its trunk as thick for its height as the species' own. */
const grow = (name: string, [height, crownRadius, crownBase]: readonly number[], seed: number, ideal = 0) => {
  const sp = species(name);
  return growCambiumTree(sp, { height, crownRadius, crownBase, trunkRadius: sp.trunkRadius * height / sp.height }, seed, undefined, { ideal });
};

/** Where the trunk first parts into two that are nearly as thick, how many heavy limbs leave near there, and what its leaves fill. */
const shape = (tree: ReturnType<typeof grow>) => {
  const s = tree.skeleton, t = tree.cambium!.twigs, kids: number[][] = Array.from({ length: s.count }, () => []);
  for (let i = 1; i < s.count; i++) kids[s.parent[i]]?.push(i);
  let at = 0, breast = 0;
  for (;;) {
    if (s.y[at] < 1.3) breast = s.radius[at];
    const next = kids[at].sort((p, q) => s.radius[q] - s.radius[p]);
    if (!next.length || (next.length > 1 && s.radius[next[1]] > 0.4 * s.radius[next[0]])) break;
    at = next[0];
  }
  const ends = new Float64Array(3 * t.count);
  let top = 0;
  for (let k = 0; k < t.count; k++) {
    const long = 0.9 * t.scale[k];
    ends.set([t.x[k] + long * t.dx[k], t.y[k] + long * t.dy[k], t.z[k] + long * t.dz[k]], 3 * k);
    top = Math.max(top, ends[3 * k + 1]);
  }
  return { fork: s.y[at], breast, top, ...leafReachAndBase(ends) };
};

test("a maple and a madrone asked for with a bare half still fork low, and keep the size asked for", () => {
  for (const [name, size] of [
    ["Bigleaf maple", [17.6, 4.5, 9.5]], ["Bigleaf maple", [23.6, 5.2, 11.7]],
    ["Pacific madrone", [17.3, 4.8, 8]], ["Pacific madrone", [16.5, 4.3, 6.7]],
  ] as const) for (const seed of [7, 42]) for (const ideal of [0, 1]) {
    const [height, radius, base] = size, got = shape(grow(name, size, seed, ideal)), label = `${name} ${size.join("/")} seed ${seed}${ideal ? " perfected" : ""}`;
    // The trunk went up as one pole to 0.38-0.54 of the height.
    assert.ok(got.fork < 0.3 * height, `${label}: forks at ${(got.fork / height).toFixed(2)} of its height`);
    assert.ok(got.base > base - 0.03 * height, `${label}: leaves from ${got.base.toFixed(1)} m, ${base} asked for`);
    assert.ok(Math.abs(got.top / height - 1) < 0.05, `${label}: ${got.top.toFixed(1)} m tall`);
    assert.ok(got.reach < 1.05 * radius && got.reach > (ideal ? 0.6 : 0.8) * radius, `${label}: reaches ${got.reach.toFixed(1)} m, ${radius} asked for`);
    const thick = species(name).trunkRadius * height / species(name).height;
    assert.ok(Math.abs(got.breast / thick - 1) < 0.1, `${label}: ${got.breast.toFixed(2)} m thick at breast height, ${thick.toFixed(2)} asked for`);
  }
});

test("a bigleaf maple's trunk ends in heavy limbs, none of them a mast", () => {
  const sp = species("Bigleaf maple");
  for (const seed of [7, 11, 23, 42]) {
    const s = grow(sp.name, [sp.height, sp.crownRadius, sp.crownBase], seed).skeleton;
    // The thickest wood that crosses each height, as a share of the trunk under the fork: a mast had 0.6 of it halfway up.
    const across = (y: number) => {
      const r: number[] = [];
      for (let i = 1; i < s.count; i++) if (s.y[i] >= y && s.y[s.parent[i]] < y) r.push(s.radius[i]);
      return r.sort((a, b) => b - a);
    };
    const trunk = across(0.12 * sp.height)[0], limbs = across(0.3 * sp.height).filter((r) => r > 0.25 * trunk);
    assert.ok(limbs.length >= 5, `seed ${seed}: ${limbs.length} heavy limbs at 0.3 of its height`);
    assert.ok(across(0.45 * sp.height)[0] < 0.45 * trunk, `seed ${seed}: wood of ${(across(0.45 * sp.height)[0] / trunk).toFixed(2)} of the trunk at 0.45 of its height`);
  }
});

test("their low limbs go out nearly level to most sides", () => {
  for (const name of ["Bigleaf maple", "Pacific madrone"]) for (const seed of [7, 11, 23, 42]) {
    const sp = species(name), s = grow(name, [sp.height, sp.crownRadius, sp.crownBase], seed).skeleton, far = new Array(8).fill(0);
    // How far out, an eighth of the way round at a time, wood as thick as a wrist reaches in the lowest third. It did in 0 to 4 of the 8.
    for (let i = 0; i < s.count; i++) {
      if (s.y[i] > 0.36 * sp.height || s.radius[i] < 0.0012 * sp.height) continue;
      const side = Math.floor((Math.atan2(s.z[i], s.x[i]) / (2 * Math.PI) + 1) * 8) % 8;
      far[side] = Math.max(far[side], Math.hypot(s.x[i], s.z[i]) / sp.crownRadius);
    }
    assert.ok(far.filter((reach) => reach > 0.55).length >= 5, `${name} seed ${seed}: reaches ${far.map((reach) => reach.toFixed(2)).join(" ")}`);
  }
});

test("a madrone stands even: two limbs of like thickness, and as much crown on one side as on the other", () => {
  const sp = species("Pacific madrone");
  for (const seed of [7, 11, 23, 42]) {
    const tree = grow(sp.name, [sp.height, sp.crownRadius, sp.crownBase], seed), s = tree.skeleton, t = tree.cambium!.twigs, two: number[][] = Array.from({ length: s.count }, () => []);
    for (let i = 1; i < s.count; i++) two[s.parent[i]]?.push(s.radius[i]);
    // Where the trunk ends: the lowest place two limbs leave that are both over 0.3 of it. The lesser had 0.64 to 0.71 of the greater.
    const trunk = tree.size.trunkRadius, at = two.findIndex((r) => r.filter((w) => w > 0.3 * trunk).length > 1), [major, minor] = two[at].sort((a, b) => b - a);
    assert.ok(minor > 0.75 * major, `seed ${seed}: limbs of ${major.toFixed(2)} and ${minor.toFixed(2)} m`);
    let x = 0, z = 0;
    for (let k = 0; k < t.count; k++) [x, z] = [x + t.x[k] / t.count, z + t.z[k] / t.count];
    // (The middle of its leaves stood 0.20 to 0.24 of the crown's radius off its foot.)
    assert.ok(Math.hypot(x, z) < 0.12 * sp.crownRadius, `seed ${seed}: ${(Math.hypot(x, z) / sp.crownRadius).toFixed(2)} of its radius off centre`);
  }
});

test("a crown drawn up high has no level underside: its leaves begin higher at the rim than in the middle", () => {
  for (const [name, [height, radius, base]] of [["Bigleaf maple", [17.6, 4.5, 9.5]], ["Bigleaf maple", [23.6, 5.2, 11.7]], ["Pacific madrone", [17.3, 4.8, 8]]] as const) {
    let higher = 0;
    for (const seed of [7, 42]) {
      const t = grow(name, [height, radius, base], seed).cambium!.twigs;
      const lowest = (from: number, to: number) => {
        const y = Array.from({ length: t.count }, (_, k) => k).filter((k) => Math.hypot(t.x[k], t.z[k]) >= from * radius && Math.hypot(t.x[k], t.z[k]) < to * radius).map((k) => t.y[k]).sort((a, b) => a - b);
        return y[Math.floor(0.02 * y.length)];
      };
      higher += (lowest(0.7, 2) - lowest(0, 0.4)) / (height - base) / 2;
    }
    // (0 to 0.04 of the crown's height where they all began at one.)
    assert.ok(higher > 0.07, `${name} ${height} m: ${higher.toFixed(2)} of the crown's height higher`);
  }
});

test("only the two are planned this way, and their genes survive the code", () => {
  assert.deepEqual(ALL_SPECIES.filter((s) => s.dna && (decodeCambiumDna(s.dna).limbFan || decodeCambiumDna(s.dna).lowFork)).map((s) => s.name).sort(), ["Bigleaf maple", "Pacific madrone"]);
  const own = decodeCambiumDna(species("Oak").dna!);
  assert.equal(encodeCambiumDna({ ...own, limbFan: 0, lowFork: 0 }), encodeCambiumDna(own));
  const both = decodeCambiumDna(encodeCambiumDna({ ...own, limbFan: 0.4, lowFork: 0.6 }));
  assert.deepEqual([both.limbFan, both.lowFork], [0.4, 0.6]);
  // Asked for at its own crown base a tree has the fork it would have without the gene.
  const maple = species("Bigleaf maple"), size = { height: maple.height, crownRadius: maple.crownRadius, crownBase: maple.crownBase, trunkRadius: maple.trunkRadius };
  assert.ok(Math.abs(speciesToCambiumDna(maple, size).clearStemFraction! - decodeCambiumDna(maple.dna!).clearStemFraction!) < 0.02);
});
