import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES } from "../src/index.ts";
import { speciesToCambiumDna, type CambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";

/** The sharpest turn (degrees) of every stem, measured over 5 % of the height each way. */
function stemTurns(nodes: ReturnType<typeof planScaffold>, stems: number): number[] {
  const next = nodes.map((): number[] => []);
  nodes.forEach((n, i) => { if (i && !n.order) next[n.parent].push(i); });
  assert.equal(next[0].length, stems);
  const reach = 0.05 * Math.max(...nodes.map((n) => n.point[1]));
  return next[0].map((first) => {
    const line = [nodes[0].point], run = [0];
    for (let i: number | undefined = first; i !== undefined; i = next[i][0]) line.push(nodes[i].point);
    for (let j = 1; j < line.length; j++) run.push(run[j - 1] + Math.hypot(...line[j].map((v, k) => v - line[j - 1][k])));
    const at = (s: number) => {
      let j = 1;
      while (j < run.length - 1 && run[j] < s) j++;
      const t = (s - run[j - 1]) / Math.max(1e-9, run[j] - run[j - 1]);
      return line[j].map((v, k) => line[j - 1][k] + t * (v - line[j - 1][k]));
    };
    let worst = 0;
    for (let s = reach; s <= run[run.length - 1] - reach; s += reach / 6) {
      const [a, b, c] = [at(s - reach), at(s), at(s + reach)];
      const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - b[k]);
      const cos = u.reduce((sum, v, k) => sum + v * w[k], 0) / (Math.hypot(...u) * Math.hypot(...w));
      worst = Math.max(worst, Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI);
    }
    return worst;
  });
}

const plan = (dna: CambiumDna, seed: number, stems: number) => planScaffold(dna, seed, 0, 0, 0, 9600, stems);
const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;

test("the stems of a many-stemmed tree part in one line, not outward first and then straight up", () => {
  for (const name of ["Oak", "Hawthorn", "Coast live oak", "Hornbeam", "Stone pine", "Red alder"]) {
    const dna = speciesToCambiumDna(species(name));
    const turns = [1, 4, 5, 6, 19].flatMap((seed) => [2, 3].flatMap((stems) => stemTurns(plan(dna, seed, stems), stems))).sort((a, b) => a - b);
    assert.ok(turns[turns.length >> 1] < 20, `${name}: half the stems turn by ${turns[turns.length >> 1].toFixed(0)} degrees or more`);
    assert.ok(turns[turns.length - 1] < 30, `${name}: one stem turns by ${turns[turns.length - 1].toFixed(0)} degrees`);
  }
});

test("smoothing the limbs leaves every stem as planned", () => {
  for (const name of ["Red alder", "Aspen", "Norway maple"]) for (const seed of [4, 6, 9]) {
    const dna = speciesToCambiumDna(species(name));
    assert.ok(dna.forkFlow, `${name} smooths its limbs`);
    const stems = (flow: number) => plan({ ...dna, forkFlow: flow, scaffoldLoadResponse: 0 }, seed, 2).filter((n) => !n.order).map((n) => n.point);
    const as = stems(0), smooth = stems(dna.forkFlow);
    assert.equal(as.length, smooth.length);
    as.forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(v - smooth[i][k]) < 1e-9, `${name} ${seed}: a stem moved`)));
  }
});

test("on a tree taller than its crown the stems part from the foot, not from the crown base", () => {
  for (const name of ["Ash", "Oak", "Scots pine"]) for (const seed of [1, 2, 3]) {
    const s = species(name), k = 1.4;
    const nodes = plan(speciesToCambiumDna(s, { height: k * s.height, crownRadius: k * s.crownRadius, crownBase: k * s.crownBase, trunkRadius: s.trunkRadius }), seed, 3);
    const height = Math.max(...nodes.map((n) => n.point[1]));
    for (const first of nodes.keys()) {
      if (nodes[first].parent !== 0 || nodes[first].order) continue;
      const line = [first];
      for (let i = first; i >= 0;) { i = nodes.findIndex((n) => n.parent === i && !n.order); if (i >= 0) line.push(i); }
      const out = (h: number) => { const n = nodes[line.find((i) => nodes[i].point[1] >= h)!].point; return Math.hypot(n[0], n[2]) / n[1]; };
      assert.ok(out(0.1 * height) > 0.9 * out(0.4 * height), `${name} ${seed}: a stem leans ${out(0.1 * height).toFixed(2)} low down and ${out(0.4 * height).toFixed(2)} higher up`);
    }
  }
});
