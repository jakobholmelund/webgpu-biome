import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";
import { decodeCambiumDna, encodeCambiumDna, speciesToCambiumDna } from "../src/cambium/dna.ts";
import { stemShare, type StemKind } from "../src/cambium/stemTaper.ts";
import { breastHeight } from "../src/grow.ts";

/** Whose stems thin as measured ones, by which kind's curves, and how thick a limb may be beside its stem. */
const TAPERED: Record<string, { kind: StemKind; limb: number }> = {
  "Scots pine": { kind: "pine", limb: 0.6 }, "Silver birch": { kind: "birch", limb: 0.6 }, Spruce: { kind: "spruce", limb: 0.4 },
};
const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
/**
 * A tree in a stand (a narrow crown high up) or in the open, 1.6 cm thick at breast height for each metre it is tall. Its
 * limbs as thick as they grew: a species that weighs them (`limbWood`) does that after its stem is thinned, and is looked
 * at in test/cambium-age-habit.test.ts.
 */
const grow = (name: string, height: number, stand: boolean, ideal: number, seed: number, stemTaper?: number, sp = species(name)) => {
  const k = height / sp.height;
  const crown = stand ? { crownRadius: 0.13 * height, crownBase: 0.55 * height } : { crownRadius: sp.crownRadius * k, crownBase: sp.crownBase * k };
  return growCambiumTree(sp, { height, trunkRadius: 0.008 * height, ...crown }, seed, undefined, { ideal, dna: { limbWood: 0, ...(stemTaper === undefined ? {} : { stemTaper }) } });
};
type Skeleton = ReturnType<typeof grow>["skeleton"];

/** The stem's nodes from the ground up: its own, not the leaders it forks into. */
const stemOf = (s: Skeleton): number[] => Array.from({ length: s.count }, (_, i) => i).filter((i) => s.order[i] === 0);
/** Its radius at a height. */
const at = (s: Skeleton, stem: number[], h: number): number => {
  const i = stem.findIndex((n) => s.y[n] >= h - 1e-5), a = stem[Math.max(0, i - 1)], b = stem[i];
  return s.y[b] > s.y[a] ? s.radius[a] + ((h - s.y[a]) / (s.y[b] - s.y[a])) * (s.radius[b] - s.radius[a]) : s.radius[b];
};

test("the curves are the mean of the published ones, and thin all the way up", () => {
  for (const [kind, D, H, want] of [
    ["pine", 32, 18.5, [0.861, 0.788, 0.669, 0.484, 0.203]], ["birch", 30, 20, [0.851, 0.782, 0.626, 0.409, 0.125]], ["spruce", 40, 21, [0.881, 0.815, 0.659, 0.442, 0.177]],
  ] as [StemKind, number, number, number[]][])
    [0.2, 0.3, 0.5, 0.7, 0.9].forEach((z, k) => assert.ok(Math.abs(stemShare(kind, D, H, z, 1.3 / H) - want[k]) < 0.01, `${kind} at ${z}: ${stemShare(kind, D, H, z, 1.3 / H)}`));
  for (const kind of ["pine", "birch", "spruce"] as const) for (const H of [3, 6, 12, 20, 30]) for (const slender of [0.8, 1.6, 3.5]) {
    const from = Math.min(0.1, 1.3 / H);
    let before = 1;
    for (let z = from; z < 1; z += 0.01) {
      const now = stemShare(kind, slender * H, H, z, from);
      assert.ok(now <= before + 1e-9 && before - now < 0.04, `${kind} ${H} m, ${slender} cm a metre, at ${z}: ${before} to ${now}`);
      before = now;
    }
  }
});

for (const [name, { kind, limb }] of Object.entries(TAPERED)) test(`${name}: its stem thins as measured ones, its limbs give way, and all else stays`, () => {
  const sizes = [6, 12, 20, 30], seeds = [7, 11, 23, 42];
  for (let k = 0; k < 8; k++) {
    const height = sizes[k % 4], stand = k < 4, ideal = (k + (k >> 2)) % 2, seed = seeds[(k + 1) % 4], what = `${name} ${height} m, ${stand ? "stand" : "open"}, ideal ${ideal}, seed ${seed}`;
    const was = grow(name, height, stand, ideal, seed, 0).skeleton, tree = grow(name, height, stand, ideal, seed), s = tree.skeleton, stem = stemOf(s), breast = breastHeight(tree.size);
    for (const key of ["x", "y", "z", "parent", "order"] as const) assert.deepEqual(s[key], was[key], `${what}: ${key} moved`);
    // Up to breast height it is the stem it was, and it is as thick there as asked.
    for (const i of stem) if (s.y[i] <= breast + 1e-5) assert.equal(s.radius[i], was.radius[i], `${what}: the butt changed at ${s.y[i]} m`);
    assert.ok(Math.abs(at(s, stem, breast) / tree.size.trunkRadius - 1) < 0.002, `${what}: ${at(s, stem, breast)} at breast height`);
    // Above it, the curve, with no step.
    const last = stem[stem.length - 1], foot = at(s, stem, breast), share = (h: number) => stemShare(kind, 200 * foot, height, h / height, breast / height);
    for (const z of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
      if (z * height > s.y[last] - 0.05 * height) break;
      const got = at(s, stem, z * height) / foot;
      assert.ok(Math.abs(got - share(z * height)) < 0.03, `${what}: ${got} of its foot at ${z}, measured ${share(z * height)}`);
    }
    for (let i = 1; i < stem.length; i++) if (s.y[stem[i - 1]] > breast && s.y[stem[i]] < s.y[last] - 0.05 * height)
      assert.ok(s.radius[stem[i - 1]] - s.radius[stem[i]] < foot * (share(s.y[stem[i - 1]]) - share(s.y[stem[i]]) + 0.012), `${what}: a step at ${s.y[stem[i]]} m`);
    // Its limbs, and the leaders it ends in.
    const ends = new Uint8Array(s.count).fill(1);
    for (let i = 1; i < s.count; i++) {
      const p = s.parent[i];
      if (p < 0) continue;
      ends[p] = 0;
      assert.ok(s.radius[i] <= s.radius[p] + 1e-6, `${what}: thicker than what carries it at ${s.y[i]} m`);
      assert.ok(s.order[i] === 0 || s.radius[i] <= was.radius[i] * 1.0001 || s.y[p] >= s.y[last], `${what}: a limb got thicker at ${s.y[i]} m`);
      if (s.order[p] === 0 && s.order[i] > 0 && p !== last && s.radius[i] > 0.005) assert.ok(s.radius[i] <= (limb + 0.01) * s.radius[p], `${what}: a limb ${s.radius[i] / s.radius[p]} of its stem at ${s.y[i]} m`);
    }
    // No twig is thinner than it was.
    for (let i = 1; i < s.count; i++) if (ends[i] && was.radius[i] < 0.0033) assert.ok(s.radius[i] >= was.radius[i] - 1e-7, `${what}: a twig of ${was.radius[i]} is ${s.radius[i]}`);
  }
});

test("a stem's leaders have its cross section between them", () => {
  // (A birch bears its limbs on one leader to the tip. Without that habit, and in the dome that went with it, its stem ends in several.)
  const birch = species("Silver birch"), forked = { ...birch, dna: encodeCambiumDna({ ...decodeCambiumDna(birch.dna!), weepHeight: 0, leaderLimbs: 0, crownDomeTaper: 0.44, boughIrregularity: 0.46 }) };
  for (const [name, seed] of [["Scots pine", 7], ["Scots pine", 23], ["Silver birch", 11]] as const) {
    const s = grow(name, 18.5, false, 0, seed, undefined, name === birch.name ? forked : undefined).skeleton, stem = stemOf(s), last = stem[stem.length - 1];
    let area = 0, arms = 0;
    for (let i = 1; i < s.count; i++) if (s.parent[i] === last) { area += s.radius[i] ** 2; arms++; }
    assert.ok(arms > 1 && area <= 1.001 * s.radius[last] ** 2 && area > 0.5 * s.radius[last] ** 2, `${name} seed ${seed}: ${arms} arms with ${area / s.radius[last] ** 2} of the stem`);
  }
});

test("a sapling keeps the stem it grew, and one between them goes over into the curve", () => {
  const half = (height: number, stemTaper?: number) => { const s = grow("Silver birch", height, true, 0, 7, stemTaper).skeleton; return at(s, stemOf(s), 0.5 * height); };
  assert.equal(half(2), half(2, 0));
  const ratio = (height: number) => half(height) / half(height, 0);
  assert.ok(ratio(3.5) < 0.98 && ratio(5) < ratio(3.5) - 0.03, `${ratio(3.5)} at 3.5 m, ${ratio(5)} at 5 m`);
});

test("only the three species' stems are tapered", () => {
  assert.deepEqual(ALL_SPECIES.filter((sp) => speciesToCambiumDna(sp).stemTaper).map((sp) => sp.name).sort(), Object.keys(TAPERED).sort());
});
