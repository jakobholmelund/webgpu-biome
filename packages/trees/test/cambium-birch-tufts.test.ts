// No tuft of a silver birch's leaves by itself: a bare twig ran out level under the crown, at the height of a head, with a
// lone tuft at its end, and from a little way off the tuft floated over the grass.
//
//   node --test test/cambium-birch-tufts.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type GrownTree, type Stand, type TreeSize } from "../src/index.ts";
import { withoutLoneTufts } from "../src/cambium/loneTufts.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
const beside = (enclosure: number, lopsided: number, canopy: number, gap: number): Stand => ({ enclosure, lopsided, openX: 1, openZ: 0, canopy, gap });
const alone = beside(0, 0, 1, 1);
const TREES: { name: string; tree: GrownTree }[] = ([
  [8.717, 3.956, 1.731, 0.1181, 2031105948, 1, beside(0.393449529, 0.31975034, 1.15781225, -0.191007235)],
  [10.91, 4.11, 2.29, 0.107, 41, 1, alone], [9.2, 3.6, 2.6, 0.13, 42, 1, alone], [7.67, 2.9, 2.3, 0.1, 43, 1, alone], [7.96, 4, 1.76, 0.13, 44, 1, alone],
  [8.717, 3.956, 1.731, 0.1181, 45, 0, alone], [10.13, 4.1, 2.5, 0.14, 46, 0, alone], [11.8, 4.45, 2, 0.12, 47, 0, alone],
] as [number, number, number, number, number, number, Stand][]).map(([height, crownRadius, crownBase, trunkRadius, seed, ideal, stand]) => ({
  name: `${height} m, seed ${seed}`, tree: growCambiumTree(birch, { height, crownRadius, crownBase, trunkRadius } as TreeSize, seed, stand, { ideal }),
}));

/** The tufts of up to one spray in thirty on the end of a side twig of which two leaves in three have none of the rest of the crown within 20 cm in the picture, on the mean of twelve sides, with more than 30 cm of bare wood seen on the way to them. */
function tufts({ skeleton: s, cambium }: GrownTree): string[] {
  const t = cambium!.twigs, own: number[][] = Array.from({ length: s.count }, () => []), out: string[] = [];
  for (let k = 0; k < t.count; k++) own[t.nodeIndex[k]].push(k);
  // (All that a node bears, from the ends in.)
  const bears = own.map((v) => v.slice()), first = new Int32Array(s.count).fill(-1);
  for (let i = s.count - 1; i > 0; i--) {
    const p = s.parent[i];
    if (p < 0) continue;
    bears[p].push(...bears[i]);
    if (bears[i].length && (first[p] < 0 || bears[i].length > bears[first[p]].length)) first[p] = i;
  }
  const leaves: number[][] = [], whose: number[] = [];
  for (let k = 0; k < t.count; k++) for (const f of [0.1, 0.35, 0.6, 0.85]) { leaves.push([t.x[k] + f * t.scale[k] * t.dx[k], t.y[k] + f * t.scale[k] * t.dy[k], t.z[k] + f * t.scale[k] * t.dz[k]]); whose.push(k); }
  const pictures = Array.from({ length: 12 }, (_, v) => {
    const c = Math.cos((Math.PI * v) / 12), d = Math.sin((Math.PI * v) / 12), cells = new Map<number, number[]>(), flat = (p: number[]) => p[0] * c + p[2] * d, key = (u: number, y: number) => Math.floor(u / 0.2) * 4096 + Math.floor(y / 0.2);
    leaves.forEach((p, i) => { const k = key(flat(p), p[1]), cell = cells.get(k); if (cell) cell.push(i); else cells.set(k, [i]); });
    return (p: number[], within: number, but?: Set<number>): boolean => {
      const u = flat(p);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const i of cells.get(key(u + 0.2 * a, p[1] + 0.2 * b)) ?? []) if (!but?.has(whose[i]) && Math.hypot(flat(leaves[i]) - u, leaves[i][1] - p[1]) < within) return false;
      return true;
    };
  });
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i], n = bears[i].length;
    if (p < 0 || !s.order[i] || !n || n > t.count / 30 || (s.order[p] && bears[p].length === n)) continue;
    const mine = new Set(bears[i]), way: [number[], number][] = [];
    for (let j = i; j >= 0; j = own[j].length ? -1 : first[j]) {
      const q = s.parent[j], long = Math.hypot(s.x[j] - s.x[q], s.y[j] - s.y[q], s.z[j] - s.z[q]), parts = Math.ceil(long / 0.05);
      for (let e = 0; e < parts; e++) { const f = (e + 0.5) / parts; way.push([[s.x[q] + f * (s.x[j] - s.x[q]), s.y[q] + f * (s.y[j] - s.y[q]), s.z[q] + f * (s.z[j] - s.z[q])], long / parts]); }
    }
    let bare = 0, clear = 0;
    const its = leaves.filter((_, at) => mine.has(whose[at]));
    for (const picture of pictures) {
      for (const [at, long] of way) if (picture(at, 0.12)) bare += long / 12;
      clear += its.filter((at) => picture(at, 0.2, mine)).length / its.length / 12;
    }
    if (bare > 0.3 && clear > 0.65) out.push(`${n} of ${t.count} sprays ${s.y[i].toFixed(1)} m up, ${(100 * clear).toFixed(0)} % of them by themselves, on ${bare.toFixed(2)} m of bare twig`);
  }
  return out;
}

test("no tuft of a birch's leaves stands by itself at the end of a bare twig", () => {
  for (const { name, tree } of TREES) assert.deepEqual(tufts(tree), [], name);
});

test("a twig whose tuft went is gone too, and nothing is left to go", () => {
  for (const { name, tree } of TREES) {
    const { skeleton: s, cambium, grafts } = tree, t = cambium!.twigs, on = new Uint8Array(s.count);
    for (let k = 0; k < t.count; k++) on[t.nodeIndex[k]] = 1;
    for (let i = s.count - 1; i > 0; i--) if (on[i] && s.parent[i] >= 0) on[s.parent[i]] = 1;
    for (let i = 1; i < s.count; i++) assert.ok(on[i] || s.order[i] === 0 || tree.nodeState?.[i] === 2, `${name}: a bare twig ${s.y[i].toFixed(1)} m up`);
    for (let k = 0; k < grafts!.count; k++) assert.ok(grafts!.node[k] >= 0 && grafts!.node[k] < s.count);
    assert.equal(withoutLoneTufts(tree), tree, name);
  }
});
