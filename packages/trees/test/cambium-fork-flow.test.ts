import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, decodeCambiumDna, encodeCambiumDna } from "../src/index.ts";
import { speciesToCambiumDna, type CambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";

type Plan = ReturnType<typeof planScaffold>;
const dnaOf = (name: string): CambiumDna => {
  const s = ALL_SPECIES.find((x) => x.name === name)!;
  return speciesToCambiumDna(s, { height: s.height, crownRadius: s.crownRadius, crownBase: s.crownBase, trunkRadius: s.trunkRadius });
};
const plan = (dna: CambiumDna, seed: number) => planScaffold(dna, seed, 0, 0, 0);
const SEEDS = [1, 3, 5, 7, 11, 13];

/** The sharpest turn (degrees) of every limb thicker than a fifth of the trunk, measured over 3.5 % of the height each way. */
function sharpestTurns(nodes: Plan, height: number): number[] {
  const kids: number[][] = nodes.map(() => []);
  nodes.forEach((n, i) => { if (i) kids[n.parent].push(i); });
  const thickest = (i: number) => kids[i].reduce((a, b) => (nodes[b].radius > nodes[a].radius ? b : a));
  let base = 0;
  while (kids[base].length && nodes[base].point[1] < 0.06 * height) base = thickest(base);
  const trunk = nodes[base].radius, reach = 0.035 * height, out: number[] = [];
  for (let i = 0; kids[i].length; i = thickest(i)) for (const limb of kids[i]) {
    if (limb === thickest(i) || nodes[limb].radius < 0.2 * trunk) continue;
    const line = [nodes[i].point, nodes[limb].point], run = [0];
    for (let q = limb; kids[q].length && nodes[thickest(q)].radius > 0.09 * trunk;) { q = thickest(q); line.push(nodes[q].point); }
    for (let j = 1; j < line.length; j++) run.push(run[j - 1] + Math.hypot(...line[j].map((v, k) => v - line[j - 1][k])));
    const at = (s: number) => {
      let j = 1;
      while (j < run.length - 1 && run[j] < s) j++;
      const t = (s - run[j - 1]) / Math.max(1e-9, run[j] - run[j - 1]);
      return line[j].map((v, k) => line[j - 1][k] + t * (v - line[j - 1][k]));
    };
    let worst = 0;
    for (let s = reach; s <= run[run.length - 1] - reach; s += reach / 8) {
      const [a, b, c] = [at(s - reach), at(s), at(s + reach)];
      const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - b[k]);
      const cos = u.reduce((sum, v, k) => sum + v * w[k], 0) / (Math.hypot(...u) * Math.hypot(...w));
      worst = Math.max(worst, Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI);
    }
    out.push(worst);
  }
  return out;
}

test("fork flow is optional: codes written before it read as 0 and stay as they were", () => {
  const { forkFlow: _, ...rest } = dnaOf("Oak");
  const old = encodeCambiumDna(rest as CambiumDna);
  assert.equal(decodeCambiumDna(old).forkFlow, 0);
  assert.equal(encodeCambiumDna(decodeCambiumDna(old)), old);
  assert.equal(encodeCambiumDna({ ...rest, forkFlow: NaN } as CambiumDna), old);
  assert.ok(Math.abs(decodeCambiumDna(encodeCambiumDna({ ...rest, forkFlow: 0.7 } as CambiumDna)).forkFlow! - 0.7) < 0.005);
  assert.equal(decodeCambiumDna(encodeCambiumDna({ ...rest, forkFlow: 4 } as CambiumDna)).forkFlow, 1);
});

test("fork flow takes the sharp turns out of the main limbs", () => {
  for (const name of ["Beech", "Ash", "Hornbeam", "Sugar maple"]) {
    const dna = dnaOf(name);
    const sharp = (forkFlow: number) => {
      const turns = SEEDS.flatMap((seed) => sharpestTurns(plan({ ...dna, forkFlow }, seed), dna.matureHeight));
      return turns.filter((t) => t > 40).length / turns.length;
    };
    const [before, after] = [sharp(0), sharp(0.7)];
    assert.ok(before > 0.2, `${name}: ${before.toFixed(2)} of the limbs turn over 40 degrees without it`);
    assert.ok(after < 0.08, `${name}: ${after.toFixed(2)} of the limbs still turn over 40 degrees`);
  }
});

test("fork flow bends limbs, and leaves the forks, the stem, the thickness and the size of the crown", () => {
  for (const name of ["Beech", "Ash"]) for (const seed of SEEDS) {
    // Without the later passes, which taper a limb by its length, and without side shoots, which grow where there is room.
    const dna = { ...dnaOf(name), branchBend: 0, fineBend: 0, scaffoldLoadResponse: 0, scaffoldSideBranching: 0, axisTaper: 0 };
    const [a, b] = [0, 0.7].map((forkFlow) => plan({ ...dna, forkFlow }, seed).filter((n) => !n.sideShoot));
    assert.equal(b.length, a.length);
    let reachA = 0, reachB = 0;
    b.forEach((n, i) => {
      assert.equal(n.parent, a[i].parent);
      assert.equal(n.radius, a[i].radius);
      assert.ok(n.point.every(Number.isFinite));
      if (!n.order) assert.deepEqual(n.point, a[i].point);
      reachA = Math.max(reachA, Math.hypot(a[i].point[0], a[i].point[2]));
      reachB = Math.max(reachB, Math.hypot(n.point[0], n.point[2]));
    });
    assert.ok(Math.abs(reachB / reachA - 1) < 0.12, `${name} ${seed}: reach ${reachA.toFixed(2)} became ${reachB.toFixed(2)}`);
    assert.deepEqual(plan({ ...dna, forkFlow: 0.7 }, seed), plan({ ...dna, forkFlow: 0.7 }, seed));
  }
});

test("saplings have no old limbs, so fork flow leaves them alone", () => {
  const dna = { ...dnaOf("Beech"), matureHeight: 1.6 };
  assert.deepEqual(plan({ ...dna, forkFlow: 1 }, 7), plan({ ...dna, forkFlow: 0 }, 7));
});

test("a limb that keeps its line does not hang between its forks", () => {
  // The load bends each run between two forks downwards. The more a limb is one line, the less it may do so.
  for (const name of ["Beech", "Red alder"]) {
    const bare = { ...dnaOf(name), scaffoldSideBranching: 0, terminalFan: 0, woodStiffness: 0, gnarl: 0 };
    const sag = (forkFlow: number) => {
      let sum = 0;
      for (const seed of [1, 2, 3]) {
        const free = plan({ ...bare, forkFlow, scaffoldLoadResponse: 0 }, seed), bent = plan({ ...bare, forkFlow, scaffoldLoadResponse: 1 }, seed);
        assert.equal(free.length, bent.length);
        free.forEach((n, i) => { sum += Math.max(0, n.point[1] - bent[i].point[1]); });
      }
      return sum;
    };
    const loose = sag(0), held = sag(0.7);
    assert.ok(held < 0.75 * loose, `${name}: ${(held / loose).toFixed(2)} of the sag is left`);
  }
});
