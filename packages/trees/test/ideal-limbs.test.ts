import assert from "node:assert/strict";
import test from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

/* The wood of a tree drawn to its ideal: few and sturdy limbs round a pine's stem with its leaves on them, limbs no more bent than they grew, and no step in how thick they are. */

const grow = (name: string, seed: number, ideal: number): GrownTree => {
  const s = ALL_SPECIES.find((a) => a.name === name)!, { height, crownRadius, crownBase, trunkRadius } = s;
  return growCambiumTree(s, { height, crownRadius, crownBase, trunkRadius }, seed, undefined, { ideal });
};

/** The tree's axes: its height, the thickest way on from each, how far wood reaches past it, and which are its stem's. */
function axes({ skeleton: s }: GrownTree) {
  const n = s.count, main = new Int32Array(n).fill(-1), reach = new Float64Array(n), stem = new Uint8Array(n);
  const gap = (a: number, b: number) => Math.hypot(s.x[a] - s.x[b], s.y[a] - s.y[b], s.z[a] - s.z[b]);
  let height = 0;
  for (let i = 0; i < n; i++) {
    const p = s.parent[i];
    height = Math.max(height, s.y[i]);
    if (p >= 0 && (main[p] < 0 || s.radius[i] > s.radius[main[p]])) main[p] = i;
  }
  for (let i = n - 1; i >= 0; i--) if (s.parent[i] >= 0) reach[s.parent[i]] = Math.max(reach[s.parent[i]], reach[i] + gap(i, s.parent[i]));
  for (let i = 0; i < n; i++) if (s.parent[i] < 0) for (let k = i; k >= 0; k = main[k]) stem[k] = 1;
  return { s, n, main, reach, stem, gap, height };
}

/** The limbs that leave the stem: how high, and how much their first metres rise for their length. */
function limbs(tree: GrownTree): { y: number; rise: number }[] {
  const { s, n, main, reach, stem, gap, height } = axes(tree), out: { y: number; rise: number }[] = [];
  for (let i = 0; i < n; i++) {
    const p = s.parent[i];
    if (p < 0 || stem[i] || !stem[p] || reach[i] + gap(i, p) < 0.04 * height) continue;
    let k = i;
    for (let l = gap(i, p); main[k] >= 0 && l < 0.06 * height; k = main[k]) l += gap(k, main[k]);
    out.push({ y: s.y[p] / height, rise: (s.y[k] - s.y[p]) / gap(p, k) });
  }
  return out.sort((a, b) => a.y - b.y);
}

/** How much longer the thick wood is than straight, over each 0.15 of the height along a limb (%, the mean). */
function bent(tree: GrownTree): number {
  const { s, n, main, gap, height } = axes(tree), thick = 0.06 * s.radius.reduce((a, r, i) => (s.parent[i] < 0 ? Math.max(a, r) : a), 0);
  let sum = 0, count = 0;
  for (let i = 0; i < n; i++) {
    const p = s.parent[i], way = p < 0 ? [] : [p];
    if (p >= 0 && main[p] === i) continue;
    for (let k = i; k >= 0 && s.radius[k] > thick; k = main[k]) way.push(k);
    for (let a = 0; a < way.length; a++) {
      let l = 0, b = a;
      while (b < way.length - 1 && l < 0.15 * height) l += gap(way[b], way[++b]);
      if (l < 0.1 * height) break;
      sum += 100 * (l / gap(way[a], way[b]) - 1);
      count++;
    }
  }
  return sum / count;
}

const SEEDS = [7, 11, 23], mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

// (With a bough for every mass that no limb reached these had 79 to 183 limbs, and up to 25 from one place on the stem. A spruce grows some 110 of its own, small ones between its whorls: it gets hardly any more.)
for (const [name, most] of [["Eastern white pine", 72], ["Corsican pine", 55], ["Canary Island pine", 75], ["Spruce", undefined]] as const) {
  test(`an ideal ${name} has few limbs, no star of them at one place on the stem, and its upper limbs do not droop`, () => {
    const high: number[] = [];
    for (const seed of SEEDS) {
      const all = limbs(grow(name, seed, 1));
      const limit = most ?? limbs(grow(name, seed, 0)).length + 5;
      assert.ok(all.length <= limit, `seed ${seed}: ${all.length} limbs, at most ${limit}`);
      for (const { y } of all) {
        const by = all.filter((l) => l.y >= y && l.y - y < 0.012).length;
        assert.ok(by <= 9, `seed ${seed}: ${by} limbs at ${y.toFixed(2)} of the height`);
      }
      high.push(mean(all.filter((l) => l.y > 0.6).map((l) => l.rise)));
    }
    // (They went down there, by up to 0.09 of their length.)
    assert.ok(mean(high) >= 0, `its upper limbs rise ${mean(high).toFixed(3)} of their length`);
  });
}

/*
 * A hemlock's limbs leave its stem singly (`limbScatter`), many and small as it grows, so its perfected tree is held to the
 * natural one of the same seed. They stand about level: whether the last wood of a short one goes up or down moves the mean
 * of a tree by 0.06, more than what is looked for, so it is taken over many trees. (It had 3.7 to 4.1 times the limbs, up to
 * 16 from one place, and they went down by 0.058 of their length over these seeds.)
 */
test("an ideal Western hemlock has the limbs it grew, no star of them at one place on the stem, and its upper limbs do not droop", () => {
  const high: number[] = [];
  for (let seed = 1; seed <= 24; seed++) {
    const all = limbs(grow("Western hemlock", seed, 1));
    if (seed % 4 === 3) {
      const grew = limbs(grow("Western hemlock", seed, 0)).length;
      assert.ok(all.length <= 1.1 * grew, `seed ${seed}: ${all.length} limbs, for ${grew} as it grew`);
    }
    for (const { y } of all) {
      const by = all.filter((l) => l.y >= y && l.y - y < 0.012).length;
      assert.ok(by <= 9, `seed ${seed}: ${by} limbs at ${y.toFixed(2)} of the height`);
    }
    high.push(mean(all.filter((l) => l.y > 0.6).map((l) => l.rise)));
  }
  assert.ok(mean(high) >= 0, `its upper limbs rise ${mean(high).toFixed(3)} of their length`);
});

// (A limb drawn to the dome or taut between its pads came out more bent than it grew: a Torrey pine's 3.7 % for 2.9.)
for (const name of ["Torrey pine", "Stone pine", "Bigleaf maple", "Hornbeam", "Southern magnolia", "Silver birch"]) {
  test(`an ideal ${name}'s limbs are no more bent than they grew`, () => {
    const [was, now] = [0, 1].map((ideal) => mean(SEEDS.map((seed) => bent(grow(name, seed, ideal)))));
    assert.ok(now <= was, `${now.toFixed(2)} % longer than straight, for ${was.toFixed(2)} % as it grew`);
  });
}

/** Of the leaves between the lowest whorl and 0.8 of the height, how many hang in the top 0.3 of the way from one whorl to the next (%). */
function underNext(tree: GrownTree): number {
  const { s, n, reach, stem, height } = axes(tree), whorls: number[] = [], t = tree.cambium!.twigs;
  const from = Array.from({ length: n }, (_, i) => i).filter((i) => s.parent[i] >= 0 && stem[s.parent[i]] && !stem[i] && reach[i] > 0.09 * height).map((i) => s.y[s.parent[i]]);
  for (const y of from.sort((a, b) => a - b)) if (!whorls.length || y - whorls[whorls.length - 1] > 0.4) whorls.push(y);
  let all = 0, under = 0;
  for (let i = 0; i < t.count; i++) {
    const next = whorls.findIndex((y) => y > t.y[i]);
    if (next < 1 || t.y[i] > 0.8 * height) continue;
    all++;
    if (whorls[next] - t.y[i] < 0.3 * (whorls[next] - whorls[next - 1])) under++;
  }
  return (100 * under) / all;
}

// (Its leaves stood in even tiers, and 41 to 49 % of them hung there on thin branches of their own.)
for (const name of ["Eastern white pine", "Corsican pine", "Canary Island pine"]) {
  test(`an ideal ${name}'s leaves lie on the limbs of its whorls, with air under the next`, () => {
    const under = mean(SEEDS.map((seed) => underNext(grow(name, seed, 1))));
    assert.ok(under < 30, `${under.toFixed(1)} % of its leaves hang under the next whorl`);
  });
}

/** Where thick wood is half as thick within 0.03 of the height. */
function steps(tree: GrownTree): number {
  const { s, n, main, gap, height } = axes(tree), thick = 0.12 * s.radius.reduce((a, r, i) => (s.parent[i] < 0 ? Math.max(a, r) : a), 0);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (s.radius[i] < thick) continue;
    let k = i;
    for (let l = 0; main[k] >= 0 && l < 0.03 * height; k = main[k]) l += gap(k, main[k]);
    if (s.radius[k] < 0.5 * s.radius[i]) count++;
  }
  return count;
}

// (A limb drawn taut drew its thick end in, and got thin over a shorter way than it grew: these had 27, 18 and 13 such places on three trees.)
for (const [name, most] of [["Aspen", 14], ["Southern magnolia", 14], ["Small-leaved lime", 11]] as const) {
  test(`an ideal ${name}'s limbs do not halve at once`, () => {
    const all = SEEDS.map((seed) => steps(grow(name, seed, 1)));
    assert.ok(all.reduce((a, b) => a + b, 0) <= most, `${all.join(", ")} places`);
  });
}

/** Where wood turns back by over 110 degrees, or goes 1.6 times the straight way, within 0.2 of the height. What hangs is no such place. */
function hooks(tree: GrownTree): number {
  const { s, n, main, stem, gap, height } = axes(tree);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const p = s.parent[i], way: number[] = [];
    if (p >= 0 && main[p] === i) continue;
    for (let q = p, l = 0; q >= 0 && l < 0.1 * height; l += s.parent[q] >= 0 ? gap(q, s.parent[q]) : 0, q = stem[q] ? -1 : s.parent[q]) way.unshift(q);
    const first = way.length;
    for (let k = i; k >= 0; k = main[k]) way.push(k);
    const at = [0];
    for (let k = 1; k < way.length; k++) at.push(at[k - 1] + gap(way[k - 1], way[k]));
    if (at[at.length - 1] - (first ? at[first - 1] : 0) < 0.06 * height) continue;
    // Which way the wood runs over the next metres from a place, or over the last.
    const run = (k: number, by: number): number[] => {
      let q = k;
      while (way[q + by] !== undefined && Math.abs(at[q] - at[k]) < 0.03 * height) q += by;
      const [a, b] = by > 0 ? [way[k], way[q]] : [way[q], way[k]], l = gap(a, b) || 1;
      return [(s.x[b] - s.x[a]) / l, (s.y[b] - s.y[a]) / l, (s.z[b] - s.z[a]) / l];
    };
    for (let k = 0; k < way.length - 2; k++) {
      const on = run(k, 1);
      for (let q = Math.max(k + 1, first); q < way.length && at[q] - at[k] <= 0.2 * height && s.radius[way[q]] >= 0.0025; q++) {
        const back = run(q, -1);
        if (at[q] - at[k] < 0.05 * height || (s.radius[way[q]] < 0.02 && (back[1] < -0.6 || run(q, 1)[1] < -0.75))) continue;
        if (on[0] * back[0] + on[1] * back[1] + on[2] * back[2] > Math.cos((110 * Math.PI) / 180) && at[q] - at[k] < 1.6 * gap(way[k], way[q])) continue;
        count++;
        k = q;
        break;
      }
    }
  }
  return count;
}

// (Branches wandered to where its new strands hang, from wood that lay over or outside them: 25 hooks on three trees.)
test("an ideal Weeping willow's branches rise to its curtain and arch once", () => {
  const all = SEEDS.map((seed) => hooks(grow("Weeping willow", seed, 1)));
  assert.ok(all.reduce((a, b) => a + b, 0) <= 15, `${all.join(", ")} hooks`);
});
