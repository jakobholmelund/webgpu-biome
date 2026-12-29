// Shrubs grown as a stool of shoots (`stoolShoots`), and the dense evergreen column of the Leyland cypress.
import assert from "node:assert/strict";
import { test } from "node:test";
import { growCambiumTree } from "../src/cambium.ts";
import { clampDna, decodeCambiumDna, encodeCambiumDna, speciesToCambiumDna } from "../src/cambium/dna.ts";
import { planScaffold } from "../src/cambium/scaffold.ts";
import { grownSizeOf } from "../src/sizes.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { GrownTree } from "../src/tree.ts";

const species = (name: string) => ALL_SPECIES.find((s) => s.name === name)!;
const grown = (name: string, height: number, crownRadius: number, seed: number): GrownTree => {
  const s = species(name), k = height / s.height;
  return growCambiumTree(s, { height, crownRadius, crownBase: s.crownBase * k, trunkRadius: s.trunkRadius * k }, seed);
};
/** How far the sprays reach in each of `bands` equal bands of the tree's height, and on how many of 8 bearings there are any. */
const outline = (t: GrownTree, height: number, bands: number) => {
  const reach = new Array<number>(bands).fill(0), sides = Array.from({ length: bands }, () => new Set<number>()), w = t.cambium!.twigs;
  for (let i = 0; i < w.count; i++) {
    const b = Math.min(bands - 1, Math.max(0, Math.floor((w.y[i] / height) * bands)));
    reach[b] = Math.max(reach[b], Math.hypot(w.x[i], w.z[i]));
    sides[b].add(Math.floor((Math.atan2(w.z[i], w.x[i]) / (2 * Math.PI) + 1) * 8) % 8);
  }
  return { reach, sides: sides.map((s) => s.size) };
};

test("stoolShoots survives its code, and is nothing where it is not written", () => {
  const dna = speciesToCambiumDna(species("Elder"));
  assert.ok(dna.stoolShoots! > 0);
  assert.equal(decodeCambiumDna(encodeCambiumDna(dna)).stoolShoots, dna.stoolShoots);
  assert.equal(speciesToCambiumDna(species("Oak")).stoolShoots ?? 0, 0);
  assert.equal(encodeCambiumDna(clampDna({ ...speciesToCambiumDna(species("Oak")), stoolShoots: 0 })), encodeCambiumDna(speciesToCambiumDna(species("Oak"))));
});

test("a tree of one stem is no stool, whatever the gene says", () => {
  const dna = speciesToCambiumDna(species("Oak"));
  assert.deepEqual(planScaffold({ ...dna, stoolShoots: 150 }, 7, 0, 0, 0), planScaffold(dna, 7, 0, 0, 0));
});

test("stooled shrubs are domes of many stems, clothed low, not boxes", () => {
  for (const [name, height, radius, stems] of [["Grey willow", 3.6, 2.9, 9], ["Grey willow", 1.8, 1.5, 9], ["Elder", 4.5, 3.2, 7], ["Gorse", 1.6, 1.16, 8], ["Scotch broom", 1.8, 0.95, 8], ["Shrub", 2.4, 1.6, 9], ["Sea buckthorn", 3.2, 2, 8], ["Blackthorn", 3.2, 2, 8]] as const) {
    const t = grown(name, height, radius, 3), sk = t.skeleton, size = grownSizeOf(t), at = `${name} ${height} m`;
    let foot = 0;
    for (let i = 0; i < sk.count; i++) {
      const p = sk.parent[i];
      if (p >= 0 && sk.y[p] <= 0.08 * height && sk.y[i] > 0.08 * height) foot++;
    }
    assert.ok(Math.abs(size.height / height - 1) < 0.08, `${at}: grew ${size.height.toFixed(2)} m tall`);
    assert.ok(Math.abs(size.crownRadius / radius - 1) < 0.15, `${at}: reaches ${size.crownRadius.toFixed(2)} m of ${radius}`);
    assert.ok(size.crownBase < 0.2 * height, `${at}: leaves from ${size.crownBase.toFixed(2)} m`);
    assert.ok(foot >= stems, `${at}: ${foot} stems cross a twelfth of its height`);
    const { reach, sides } = outline(t, height, 8), most = Math.max(...reach);
    assert.ok(reach[7] < 0.8 * most, `${at}: its top is ${(reach[7] / most).toFixed(2)} as wide as its middle`);
    assert.ok(sides[2] >= 6 && sides[4] >= 7, `${at}: leaves on ${sides} of 8 bearings`);
  }
});

test("a bush's stems thin without a step, and have no knuckles", () => {
  for (const s of ALL_SPECIES.filter((s) => s.architecture === "shrub")) for (const seed of [7, 11, 23]) {
    const sk = grown(s.name, s.height, s.crownRadius, seed).skeleton, foot = new Float64Array(sk.count), next = new Float64Array(sk.count);
    const way = (a: number, b: number) => [sk.x[b] - sk.x[a], sk.y[b] - sk.y[a], sk.z[b] - sk.z[a]];
    let steps = 0, knuckles = 0, thick = 0;
    for (let i = 0; i < sk.count; i++) {
      const p = sk.parent[i], g = p < 0 ? -1 : sk.parent[p];
      foot[i] = p < 0 ? sk.radius[i] : foot[p];
      if (p >= 0) next[p] += sk.radius[i] ** 2;
      if (g < 0 || sk.radius[p] < 0.35 * foot[p]) continue;
      const a = way(g, p), b = way(p, i), la = Math.hypot(...a), lb = Math.hypot(...b);
      if (Math.min(la, lb) < sk.radius[p] && sk.radius[i] > 0.8 * sk.radius[p] && a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < 0.64 * la * lb) knuckles++;
    }
    for (let i = 0; i < sk.count; i++) if (next[i] && sk.radius[i] > 0.45 * foot[i]) {
      thick++;
      if (next[i] < 0.33 * sk.radius[i] ** 2) steps++;
    }
    assert.ok(steps <= 2, `${s.name} ${seed}: at ${steps} of ${thick} places a stem ends as a stump, with a third of its wood going on from it`);
    assert.equal(knuckles, 0, `${s.name} ${seed}: ${knuckles} knuckles`);
  }
});

test("a Leyland cypress is clothed all round from the ground to its leader, young or grown", () => {
  for (const [height, radius, seed] of [[20, 3.2, 7], [20, 5, 4], [8, 1.6, 3]]) {
    const t = grown("Leyland cypress", height, radius, seed), sk = t.skeleton, at = `${height} m by ${radius}`;
    const { reach, sides } = outline(t, height, 12);
    for (let b = 0; b < 11; b++) assert.ok(sides[b] >= 7, `${at}: sprays on ${sides[b]} of 8 bearings in band ${b}`);
    assert.ok(reach[10] < 0.6 * Math.max(...reach), `${at}: tapers to its top`);
    let top = 0, leader = 0;
    for (let i = 0; i < sk.count; i++) {
      top = Math.max(top, sk.y[i]);
      if (sk.order[i] === 0) leader = Math.max(leader, sk.y[i]);
    }
    assert.ok(leader > 0.97 * top, `${at}: its leader ends at ${leader.toFixed(2)} of ${top.toFixed(2)} m`);
  }
});
